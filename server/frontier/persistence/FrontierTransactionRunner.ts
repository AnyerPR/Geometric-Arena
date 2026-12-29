import { AsyncLocalStorage } from 'node:async_hooks';
import {
  ExternalIoInsideTxError,
  FrontierPaths,
  LEASE_PROFILES,
  LeaseLostError,
  QuotaExhaustedFastFailError,
  SystemMonotonicClock,
  TransactionTimeoutError,
  WorldQuarantinedError,
  type ActiveLeaseHandle,
  type FrontierWorldHeader,
  type FrontierWorldState,
  type IDocumentSnapshot,
  type IFirestoreDatabase,
  type ITransaction,
  type MonotonicClock,
} from '../types.ts';
import { FrontierLedger, type ExpectedAppliedOpMeta } from './FrontierLedger.ts';

const txContextStorage = new AsyncLocalStorage<{ readonly inTx: true; readonly worldId: string }>();

/**
 * Runtime guard invoked by external I/O clients (e.g. WalStorageClient) to prove
 * zero external I/O is ever performed inside a Firestore transaction callback.
 */
export function assertNotInsideFirestoreTx(operationName: string): void {
  const store = txContextStorage.getStore();
  if (store?.inTx) {
    throw new ExternalIoInsideTxError(operationName);
  }
}

export interface TransactionGuardSpec {
  readonly allowedWorldStates: readonly FrontierWorldState[];
  readonly requireRecoveryGen: boolean;
}

export interface ProtectedTxHandlers<TReadCtx, TResult> {
  readAndValidate(tx: ITransaction, worldSnap: IDocumentSnapshot<FrontierWorldHeader>): Promise<TReadCtx>;
  stageWrites(tx: ITransaction, ctx: TReadCtx, worldSnap: IDocumentSnapshot<FrontierWorldHeader>): TResult;
}

export type ProtectedTxOutcome<TResult> =
  | { readonly status: 'COMMITTED'; readonly result: TResult; readonly attempts: number }
  | { readonly status: 'RECONCILED_ALREADY_APPLIED'; readonly commitOpId: string; readonly attempts: number };

const NS_PER_MS = 1_000_000n;
const MIN_REMAINING_AFTER_BACKOFF_MS = 2_000;
const OP_DEADLINE_BUFFER_BEFORE_FENCE_MS = 3_000;

function extractNumericGrpcCode(err: unknown): number | undefined {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === 'number') return code;
  }
  return undefined;
}

function isResourceExhaustedError(err: unknown): boolean {
  return extractNumericGrpcCode(err) === 8;
}

function isAmbiguousPostCommitError(err: unknown): boolean {
  if (err instanceof TransactionTimeoutError) {
    return err.ambiguousAfterStageWrites;
  }
  const code = extractNumericGrpcCode(err);
  if (code === 4 /* DEADLINE_EXCEEDED */ || code === 14 /* UNAVAILABLE */ || code === 2 /* UNKNOWN */) {
    return true;
  }
  if (err instanceof Error && /ECONNRESET|ETIMEDOUT|socket hang up|network/i.test(err.message)) {
    return true;
  }
  return false;
}

function isTransientRetryableError(err: unknown): boolean {
  if (err instanceof TransactionTimeoutError) {
    // Only retryable before stageWrites OR after ledger reconciliation confirmed NOT_APPLIED
    return true;
  }
  const code = extractNumericGrpcCode(err);
  return code === 10 /* ABORTED */ || code === 409 || code === 14 /* UNAVAILABLE */ || code === 4 /* DEADLINE_EXCEEDED */;
}

/**
 * FrontierTransactionRunner (Rev2.8 + Rev2.9 + Rev3.1 C1/A3/M8 hardening).
 *
 * Enforces:
 * 1. Always invokes Firestore with `{ maxAttempts: 1 }` and effective `timeoutMs`.
 * 2. Total operation budget `opDeadlineNs` strictly below `localFenceDeadlineNs`.
 * 3. Monotonic Check #1 at callback start (before reads).
 * 4. Centralized `assertValidLeaseAndStateInTx` checking ALL 6 fields AND server-side
 *    expiration margin (`serverReadMs + txCommitSafetyMarginMs < leaseExpiresAtServerMs`).
 * 5. Monotonic Check #2 immediately before staging any writes.
 * 6. Fast-fail on RESOURCE_EXHAUSTED (0 ms sleep, 0 Firestore retries -> WAL diversion).
 * 7. Post-backoff monotonic guard (T15: zero writes after autofencing).
 * 8. Strict reconciliation via `applied_ops` on ambiguous post-commit errors & post-stageWrites
 *    timeouts: distinguishes `LEASE_SUPERSEDED` (stops silently without touching Firestore) from
 *    `APPLIED_INCONSISTENT` (quarantines ONLY via lease-fenced transaction; zero direct `db.updateDoc`).
 */
export class FrontierTransactionRunner {
  private readonly db: IFirestoreDatabase;
  private readonly clock: MonotonicClock;

  constructor(db: IFirestoreDatabase, clock: MonotonicClock = SystemMonotonicClock) {
    this.db = db;
    this.clock = clock;
  }

  /**
   * Centralized Rev2.9 + Mandatory Lease Precaution validation.
   * No protected write path can bypass this check.
   */
  static assertValidLeaseAndStateInTx(
    worldSnap: IDocumentSnapshot<FrontierWorldHeader>,
    lease: ActiveLeaseHandle,
    guardSpec: TransactionGuardSpec
  ): FrontierWorldHeader {
    if (!worldSnap.exists) {
      throw new LeaseLostError('WORLD_NOT_FOUND');
    }
    const w = worldSnap.data();
    if (!w) {
      throw new LeaseLostError('WORLD_HEADER_EMPTY');
    }

    // 1. Identity fencing: leaseEpoch, hostInstanceId, roomId
    if (
      w.leaseEpoch !== lease.epoch ||
      w.hostInstanceId !== lease.hostInstanceId ||
      w.roomId !== lease.roomId
    ) {
      throw new LeaseLostError(
        `LEASE_IDENTITY_MISMATCH(dbEpoch=${w.leaseEpoch},localEpoch=${lease.epoch},dbHost=${w.hostInstanceId})`
      );
    }

    // 2. Server-side expiration WITH commit duration safety margin!
    // CRITICAL PRECAUTION: worldSnap.readTime is READ time, NOT COMMIT time.
    const serverReadMs = worldSnap.readTime.toMillis();
    if (w.leaseReleased) {
      throw new LeaseLostError('LEASE_ALREADY_RELEASED');
    }
    if (serverReadMs + lease.txCommitSafetyMarginMs >= w.leaseExpiresAtServerMs) {
      throw new LeaseLostError(
        `LEASE_SERVER_MARGIN_EXCEEDED(readMs=${serverReadMs},marginMs=${lease.txCommitSafetyMarginMs},expiresMs=${w.leaseExpiresAtServerMs})`
      );
    }

    // 3. Expected worldState
    if (!guardSpec.allowedWorldStates.includes(w.worldState)) {
      throw new LeaseLostError(
        `UNEXPECTED_WORLD_STATE(actual=${w.worldState},allowed=${guardSpec.allowedWorldStates.join('|')})`
      );
    }

    // 4. Recovery generation when operating in RECOVERING / REPLAYING_MULTIPART
    if (guardSpec.requireRecoveryGen && w.recoveryGeneration !== lease.recoveryGeneration) {
      throw new LeaseLostError(
        `RECOVERY_GENERATION_MISMATCH(dbGen=${w.recoveryGeneration},localGen=${lease.recoveryGeneration})`
      );
    }

    return w;
  }

  async runProtectedTx<TReadCtx, TResult>(
    lease: ActiveLeaseHandle,
    guardSpec: TransactionGuardSpec,
    handlers: ProtectedTxHandlers<TReadCtx, TResult>,
    expectedOpMeta?: ExpectedAppliedOpMeta
  ): Promise<ProtectedTxOutcome<TResult>> {
    if (lease.isLost()) {
      throw new LeaseLostError(lease.lostReason ?? 'ALREADY_LOST');
    }

    const profile = LEASE_PROFILES[lease.activeMode];
    const startNs = this.clock.nowNs();
    const maxOpEndNs = startNs + BigInt(lease.opMaxDurationMs) * NS_PER_MS;
    const fenceWithBufferNs =
      lease.localFenceDeadlineNs - BigInt(OP_DEADLINE_BUFFER_BEFORE_FENCE_MS) * NS_PER_MS;
    const opDeadlineNs = maxOpEndNs < fenceWithBufferNs ? maxOpEndNs : fenceWithBufferNs;

    const backoffSchedule = profile.backoffScheduleMs;
    const maxAttempts = backoffSchedule.length + 1;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const nowPreNs = this.clock.nowNs();
      if (nowPreNs >= opDeadlineNs || nowPreNs >= lease.localFenceDeadlineNs || lease.isLost()) {
        lease.markLostAndFreeze('PRE_ATTEMPT_SELF_FENCE_EXCEEDED');
        throw new LeaseLostError('PRE_ATTEMPT_SELF_FENCE_EXCEEDED');
      }

      const remainingOpMs = Number((opDeadlineNs - nowPreNs) / NS_PER_MS);
      if (remainingOpMs <= 0) {
        lease.markLostAndFreeze('ZERO_OP_BUDGET_BEFORE_ATTEMPT');
        throw new LeaseLostError('ZERO_OP_BUDGET_BEFORE_ATTEMPT');
      }

      try {
        const result = await txContextStorage.run(
          { inTx: true, worldId: lease.worldId },
          () =>
            this.db.runSingleAttemptTransaction(
              async (tx) => {
                // CHECK MONOTÓNICO #1: start of callback before any read
                const cbStartNs = this.clock.nowNs();
                if (cbStartNs >= opDeadlineNs || cbStartNs >= lease.localFenceDeadlineNs || lease.isLost()) {
                  throw new LeaseLostError('CALLBACK_ENTRY_SELF_FENCE_EXCEEDED');
                }

                const worldSnap = await tx.get<FrontierWorldHeader>(FrontierPaths.worldHeader(lease.worldId));
                FrontierTransactionRunner.assertValidLeaseAndStateInTx(worldSnap, lease, guardSpec);

                const readCtx = await handlers.readAndValidate(tx, worldSnap);

                // CHECK MONOTÓNICO #2: immediately before staging ANY write
                const preWriteNs = this.clock.nowNs();
                if (preWriteNs >= opDeadlineNs || preWriteNs >= lease.localFenceDeadlineNs || lease.isLost()) {
                  throw new LeaseLostError('PRE_WRITE_SELF_FENCE_EXCEEDED');
                }

                return handlers.stageWrites(tx, readCtx, worldSnap);
              },
              { timeoutMs: remainingOpMs }
            )
        );

        // Post-commit local fence sanity check: if commit returned AFTER local fence expired,
        // freeze simulation immediately so no subsequent speculative ticks continue on this lease.
        if (this.clock.nowNs() >= lease.localFenceDeadlineNs) {
          lease.markLostAndFreeze('POST_COMMIT_SELF_FENCE_CROSSED');
        }

        return { status: 'COMMITTED', result, attempts: attempt + 1 };
      } catch (err) {
        if (err instanceof LeaseLostError) {
          lease.markLostAndFreeze(err.detail);
          throw err;
        }

        if (err instanceof WorldQuarantinedError || err instanceof ExternalIoInsideTxError) {
          throw err;
        }

        // Fast-fail on RESOURCE_EXHAUSTED (0 sleep, 0 retries -> caller diverts to WAL)
        if (isResourceExhaustedError(err)) {
          if (this.clock.nowNs() >= lease.localFenceDeadlineNs) {
            lease.markLostAndFreeze('RESOURCE_EXHAUSTED_PAST_FENCE');
            throw new LeaseLostError('RESOURCE_EXHAUSTED_PAST_FENCE');
          }
          throw new QuotaExhaustedFastFailError(err);
        }

        // A3: If a timeout occurred AFTER stageWrites without expectedOpMeta to reconcile,
        // NEVER assume NOT_APPLIED and NEVER blindly retry.
        if (err instanceof TransactionTimeoutError && err.ambiguousAfterStageWrites && !expectedOpMeta) {
          if (this.clock.nowNs() >= lease.localFenceDeadlineNs) {
            lease.markLostAndFreeze('TX_TIMEOUT_POST_STAGE_PAST_FENCE');
          }
          throw err;
        }

        // Ambiguous post-commit error (or post-stageWrites timeout) -> reconcile strictly via applied_ops
        if (expectedOpMeta && isAmbiguousPostCommitError(err)) {
          const recon = await FrontierLedger.reconcileAmbiguousCommit(
            this.db,
            lease.worldId,
            expectedOpMeta
          );
          if (recon.status === 'ALREADY_APPLIED_VALID') {
            // M8: Check local monotonic fence before returning reconciled success
            if (this.clock.nowNs() >= lease.localFenceDeadlineNs) {
              lease.markLostAndFreeze('POST_RECONCILE_SELF_FENCE_CROSSED');
            }
            return {
              status: 'RECONCILED_ALREADY_APPLIED',
              commitOpId: expectedOpMeta.commitOpId,
              attempts: attempt + 1,
            };
          }
          if (recon.status === 'LEASE_SUPERSEDED') {
            // C1: A newer host owns the world; stop immediately WITHOUT touching Firestore!
            lease.markLostAndFreeze(`LEASE_SUPERSEDED_IN_LEDGER:${recon.reason}`);
            throw new LeaseLostError(`LEASE_SUPERSEDED_IN_LEDGER:${recon.reason}`);
          }
          if (recon.status === 'APPLIED_INCONSISTENT') {
            // C1 + REV4.1-F3: Quarantine ONLY via lease-fenced transaction (NEVER unfenced db.updateDoc!),
            // and NEVER report WorldQuarantinedError unless quarantine actually committed durably.
            const quarantineOutcome = await this.quarantineWorldFenced(
              lease,
              guardSpec,
              `LEDGER_INCONSISTENT_RECONCILE:${expectedOpMeta.commitOpId}:${recon.reason}`
            );
            if (quarantineOutcome.status === 'LEASE_LOST') {
              throw new LeaseLostError(`QUARANTINE_ABORTED_LEASE_LOST:${recon.reason}`);
            }
            if (quarantineOutcome.status === 'UNREACHABLE') {
              throw quarantineOutcome.error;
            }
            throw new WorldQuarantinedError(lease.worldId, recon.reason);
          }
          if (recon.status === 'STILL_AMBIGUOUS') {
            // Never assume NOT_APPLIED and never blindly repeat with a new ID
            if (this.clock.nowNs() >= lease.localFenceDeadlineNs) {
              lease.markLostAndFreeze('STILL_AMBIGUOUS_PAST_FENCE');
            }
            throw err;
          }
          // recon.status === 'NOT_APPLIED' -> safe to fall through to bounded retry with SAME commitOpId
        }

        if (!isTransientRetryableError(err) || attempt >= backoffSchedule.length) {
          if (this.clock.nowNs() >= lease.localFenceDeadlineNs) {
            lease.markLostAndFreeze('TX_FAILED_PAST_FENCE');
          }
          throw err;
        }

        const waitMs = backoffSchedule[attempt];
        const minBudgetNeededNs = BigInt(waitMs + MIN_REMAINING_AFTER_BACKOFF_MS) * NS_PER_MS;
        if (this.clock.nowNs() + minBudgetNeededNs >= opDeadlineNs) {
          lease.markLostAndFreeze('BACKOFF_WOULD_EXCEED_DEADLINE');
          throw new LeaseLostError('BACKOFF_WOULD_EXCEED_DEADLINE');
        }

        await this.clock.sleepMs(waitMs);

        // Post-backoff monotonic guard (T15: even if timer/GC overran deadline, ZERO writes can follow)
        const postBackoffNs = this.clock.nowNs();
        if (postBackoffNs >= opDeadlineNs || postBackoffNs >= lease.localFenceDeadlineNs || lease.isLost()) {
          lease.markLostAndFreeze('POST_BACKOFF_SELF_FENCE_EXCEEDED');
          throw new LeaseLostError('POST_BACKOFF_SELF_FENCE_EXCEEDED');
        }
      }
    }

    lease.markLostAndFreeze('RETRY_LOOP_EXHAUSTED');
    throw new LeaseLostError('RETRY_LOOP_EXHAUSTED');
  }

  /**
   * C1 + REV4.1-F3: Strictly lease-fenced quarantine transaction.
   * Validates leaseEpoch, hostInstanceId, roomId, leaseReleased, serverReadMs + commit margin,
   * allowedWorldStates, and recoveryGeneration. If the host lost its lease, makes ZERO writes.
   * If Firestore is transiently unreachable, returns `{ status: 'UNREACHABLE', error }` so the
   * caller propagates the real error instead of falsely reporting a confirmed quarantine.
   */
  private async quarantineWorldFenced(
    lease: ActiveLeaseHandle,
    guardSpec: TransactionGuardSpec,
    reason: string
  ): Promise<
    | { readonly status: 'QUARANTINED' }
    | { readonly status: 'LEASE_LOST' }
    | { readonly status: 'UNREACHABLE'; readonly error: unknown }
  > {
    if (lease.isLost() || this.clock.nowNs() >= lease.localFenceDeadlineNs) {
      lease.markLostAndFreeze('QUARANTINE_SKIPPED_LOCAL_FENCE_EXCEEDED');
      return { status: 'LEASE_LOST' };
    }
    try {
      const remainingMs = Math.max(
        1,
        Math.min(
          lease.opMaxDurationMs,
          Number((lease.localFenceDeadlineNs - this.clock.nowNs()) / NS_PER_MS)
        )
      );
      await txContextStorage.run({ inTx: true, worldId: lease.worldId }, () =>
        this.db.runSingleAttemptTransaction(
          async (tx) => {
            if (this.clock.nowNs() >= lease.localFenceDeadlineNs || lease.isLost()) {
              throw new LeaseLostError('QUARANTINE_PRE_READ_FENCE_EXCEEDED');
            }
            const worldSnap = await tx.get<FrontierWorldHeader>(
              FrontierPaths.worldHeader(lease.worldId)
            );
            FrontierTransactionRunner.assertValidLeaseAndStateInTx(worldSnap, lease, guardSpec);
            if (this.clock.nowNs() >= lease.localFenceDeadlineNs || lease.isLost()) {
              throw new LeaseLostError('QUARANTINE_PRE_WRITE_FENCE_EXCEEDED');
            }
            tx.update(FrontierPaths.worldHeader(lease.worldId), {
              worldState: 'QUARANTINED',
              quarantineReason: reason,
            });
          },
          { timeoutMs: remainingMs }
        )
      );
      return { status: 'QUARANTINED' };
    } catch (err) {
      if (err instanceof LeaseLostError) {
        lease.markLostAndFreeze(err.detail);
        return { status: 'LEASE_LOST' };
      }
      return { status: 'UNREACHABLE', error: err };
    }
  }
}
