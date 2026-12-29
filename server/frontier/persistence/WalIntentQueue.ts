import {
  FrontierPaths,
  WalPayloadValidationError,
  type ActiveLeaseHandle,
  type FrontierWorldState,
  type IFirestoreDatabase,
  type WalIntentRecord,
  type WalIntentSource,
  type WalIntentStatus,
} from '../types.ts';
import { FrontierTransactionRunner } from './FrontierTransactionRunner.ts';

export interface RegisterIntentInput {
  readonly commitOpId: string;
  readonly source: WalIntentSource;
  readonly payloadSha256: string;
  readonly walKey: string;
  readonly baseWorldRevision: number;
  readonly allowedWorldStates?: readonly FrontierWorldState[];
  readonly requireRecoveryGen?: boolean;
}

/**
 * WalIntentQueue (Rev2.8 + Rev2.9).
 *
 * Manages durable WAL intentions in `frontier_worlds/{worldId}/wal_ops/{commitOpId}`
 * and maintains `worldRef.pendingWalCount` atomically.
 *
 * COST RULE: Live healthy flushes do NOT touch `wal_ops` (0 extra Firestore writes on happy path).
 */
export class WalIntentQueue {
  private readonly db: IFirestoreDatabase;
  private readonly txRunner: FrontierTransactionRunner;

  constructor(db: IFirestoreDatabase, txRunner: FrontierTransactionRunner) {
    this.db = db;
    this.txRunner = txRunner;
  }

  /**
   * Step 1 of 8-step intent protocol: register UPLOAD_PENDING atomically under valid lease.
   */
  async registerUploadPending(
    lease: ActiveLeaseHandle,
    input: RegisterIntentInput
  ): Promise<WalIntentRecord> {
    const allowedStates = input.allowedWorldStates ?? ['READY'];
    const requireRecoveryGen = input.requireRecoveryGen ?? false;

    const outcome = await this.txRunner.runProtectedTx(
      lease,
      {
        allowedWorldStates: allowedStates,
        requireRecoveryGen,
      },
      {
        readAndValidate: async (tx, worldSnap) => {
          const existing = await tx.get<WalIntentRecord>(
            FrontierPaths.walOp(lease.worldId, input.commitOpId)
          );
          return { existing, worldHeader: worldSnap.data()!, serverReadMs: worldSnap.readTime.toMillis() };
        },
        stageWrites: (tx, ctx) => {
          if (ctx.existing.exists) {
            const existing = ctx.existing.data()!;
            if (
              existing.payloadSha256 !== input.payloadSha256 ||
              existing.walKey !== input.walKey
            ) {
              throw new WalPayloadValidationError(
                `Idempotent WAL intent mismatch for ${input.commitOpId} (sha/walKey conflict)`
              );
            }
            return existing;
          }
          const nextSeq = ctx.worldHeader.lastWalSequence + 1;
          const record: WalIntentRecord = {
            commitOpId: input.commitOpId,
            worldId: lease.worldId,
            leaseEpoch: lease.epoch,
            recoveryGeneration: lease.recoveryGeneration,
            source: input.source,
            sequence: nextSeq,
            payloadSha256: input.payloadSha256,
            walKey: input.walKey,
            baseWorldRevision: input.baseWorldRevision,
            status: 'UPLOAD_PENDING',
            createdAtMs: ctx.serverReadMs,
            updatedAtMs: ctx.serverReadMs,
            reason: null,
          };
          tx.create(
            FrontierPaths.walOp(lease.worldId, input.commitOpId),
            record as unknown as Record<string, unknown>
          );
          tx.update(FrontierPaths.worldHeader(lease.worldId), {
            lastWalSequence: nextSeq,
            pendingWalCount: ctx.worldHeader.pendingWalCount + 1,
          });
          return record;
        },
      }
    );

    if (outcome.status !== 'COMMITTED') {
      throw new Error(`Unexpected reconciliation state while registering intent ${input.commitOpId}`);
    }
    return outcome.result;
  }

  /**
   * Step 4 of 8-step intent protocol: mark UPLOAD_PENDING -> WAL_READY after R2/GCS PUT verification.
   * Only AFTER this succeeds may durable WAL ACK be surfaced for intent-backed operations.
   */
  async markWalReady(
    lease: ActiveLeaseHandle,
    commitOpId: string,
    allowedStates: readonly FrontierWorldState[] = ['READY', 'RECOVERING']
  ): Promise<void> {
    await this.txRunner.runProtectedTx(
      lease,
      {
        allowedWorldStates: allowedStates,
        requireRecoveryGen: !allowedStates.includes('READY'),
      },
      {
        readAndValidate: async (tx, worldSnap) => {
          const intentSnap = await tx.get<WalIntentRecord>(FrontierPaths.walOp(lease.worldId, commitOpId));
          return { intentSnap, serverReadMs: worldSnap.readTime.toMillis() };
        },
        stageWrites: (tx, ctx) => {
          if (!ctx.intentSnap.exists) {
            throw new Error(`Cannot mark WAL_READY: intent ${commitOpId} missing`);
          }
          const cur = ctx.intentSnap.data()!;
          if (cur.status === 'WAL_READY' || cur.status === 'APPLIED') {
            return;
          }
          if (cur.status !== 'UPLOAD_PENDING') {
            throw new Error(`Cannot transition intent ${commitOpId} from ${cur.status} to WAL_READY`);
          }
          tx.update(FrontierPaths.walOp(lease.worldId, commitOpId), {
            status: 'WAL_READY',
            updatedAtMs: ctx.serverReadMs,
          });
        },
      }
    );
  }

  /**
   * Ingests a valid EMERGENCY_QUOTA_SPILL object discovered in R2/GCS during RECOVERING
   * directly into `wal_ops` as WAL_READY, incrementing `pendingWalCount` atomically.
   */
  async ingestEmergencySpillAsReady(
    lease: ActiveLeaseHandle,
    input: {
      commitOpId: string;
      source: WalIntentSource;
      originalLeaseEpoch: number;
      payloadSha256: string;
      walKey: string;
      baseWorldRevision: number;
    }
  ): Promise<WalIntentRecord> {
    const outcome = await this.txRunner.runProtectedTx(
      lease,
      {
        allowedWorldStates: ['RECOVERING'],
        requireRecoveryGen: true,
      },
      {
        readAndValidate: async (tx, worldSnap) => {
          const existing = await tx.get<WalIntentRecord>(
            FrontierPaths.walOp(lease.worldId, input.commitOpId)
          );
          return { existing, worldHeader: worldSnap.data()!, serverReadMs: worldSnap.readTime.toMillis() };
        },
        stageWrites: (tx, ctx) => {
          if (ctx.existing.exists) {
            const existing = ctx.existing.data()!;
            if (
              existing.payloadSha256 !== input.payloadSha256 ||
              existing.walKey !== input.walKey
            ) {
              throw new WalPayloadValidationError(
                `Idempotent emergency WAL intent mismatch for ${input.commitOpId} (sha/walKey conflict)`
              );
            }
            return existing;
          }
          const nextSeq = ctx.worldHeader.lastWalSequence + 1;
          const record: WalIntentRecord = {
            commitOpId: input.commitOpId,
            worldId: lease.worldId,
            leaseEpoch: input.originalLeaseEpoch,
            recoveryGeneration: lease.recoveryGeneration,
            source: input.source,
            sequence: nextSeq,
            payloadSha256: input.payloadSha256,
            walKey: input.walKey,
            baseWorldRevision: input.baseWorldRevision,
            status: 'WAL_READY',
            createdAtMs: ctx.serverReadMs,
            updatedAtMs: ctx.serverReadMs,
            reason: 'INGESTED_EMERGENCY_SPILL',
          };
          tx.create(
            FrontierPaths.walOp(lease.worldId, input.commitOpId),
            record as unknown as Record<string, unknown>
          );
          tx.update(FrontierPaths.worldHeader(lease.worldId), {
            lastWalSequence: nextSeq,
            pendingWalCount: ctx.worldHeader.pendingWalCount + 1,
          });
          return record;
        },
      }
    );
    if (outcome.status !== 'COMMITTED') {
      throw new Error(`Unexpected state ingesting emergency spill ${input.commitOpId}`);
    }
    return outcome.result;
  }

  /**
   * Cancels or quarantines an intent (e.g., stale UPLOAD_PENDING from sealedEpoch <= E),
   * decrementing `pendingWalCount` atomically if it was still active.
   */
  async resolveIntentNonApplied(
    lease: ActiveLeaseHandle,
    commitOpId: string,
    terminalStatus: 'CANCELLED' | 'QUARANTINED',
    reason: string
  ): Promise<void> {
    await this.txRunner.runProtectedTx(
      lease,
      {
        allowedWorldStates: ['RECOVERING', 'REPLAYING_MULTIPART'],
        requireRecoveryGen: true,
      },
      {
        readAndValidate: async (tx, worldSnap) => {
          const intentSnap = await tx.get<WalIntentRecord>(FrontierPaths.walOp(lease.worldId, commitOpId));
          return { intentSnap, worldHeader: worldSnap.data()!, serverReadMs: worldSnap.readTime.toMillis() };
        },
        stageWrites: (tx, ctx) => {
          if (!ctx.intentSnap.exists) return;
          const cur = ctx.intentSnap.data()!;
          const wasCounting = cur.status === 'UPLOAD_PENDING' || cur.status === 'WAL_READY';
          if (!wasCounting) return;

          tx.update(FrontierPaths.walOp(lease.worldId, commitOpId), {
            status: terminalStatus,
            reason,
            updatedAtMs: ctx.serverReadMs,
          });
          tx.update(FrontierPaths.worldHeader(lease.worldId), {
            pendingWalCount: Math.max(0, ctx.worldHeader.pendingWalCount - 1),
          });
        },
      }
    );
  }

  async getIntent(worldId: string, commitOpId: string): Promise<WalIntentRecord | null> {
    const snap = await this.db.getDoc<WalIntentRecord>(FrontierPaths.walOp(worldId, commitOpId));
    return snap.exists ? snap.data() ?? null : null;
  }

  async queryByStatus(worldId: string, status: WalIntentStatus): Promise<WalIntentRecord[]> {
    const snaps = await this.db.queryCollection<WalIntentRecord>(
      FrontierPaths.walOpsCollection(worldId),
      [{ field: 'status', op: '==', value: status }],
      [
        { field: 'baseWorldRevision', direction: 'asc' },
        { field: 'sequence', direction: 'asc' },
      ]
    );
    return snaps.map((s) => s.data()!).filter(Boolean);
  }
}
