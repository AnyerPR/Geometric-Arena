import {
  FRONTIER_WORLD_CONSTANTS,
  FrontierPaths,
  type AppliedOpRecord,
  type AppliedOpSource,
  type IFirestoreDatabase,
  type PromotionTombstoneRecord,
} from '../types.ts';

export interface ExpectedAppliedOpMeta {
  readonly commitOpId: string;
  readonly manifestId: string | null;
  readonly partIndex: number | null;
  readonly partCount: number | null;
  readonly payloadSha256: string;
  readonly worldRevisionBefore: number;
  readonly worldRevisionAfter: number;
  readonly currentLeaseEpoch: number;
}

export type AmbiguousCommitReconciliationResult =
  | { readonly status: 'ALREADY_APPLIED_VALID'; readonly record: AppliedOpRecord }
  | { readonly status: 'NOT_APPLIED' }
  | { readonly status: 'LEASE_SUPERSEDED'; readonly record: AppliedOpRecord; readonly reason: string }
  | { readonly status: 'APPLIED_INCONSISTENT'; readonly record: AppliedOpRecord; readonly reason: string }
  | { readonly status: 'STILL_AMBIGUOUS'; readonly error: unknown };

export interface BuildAppliedOpInput {
  commitOpId: string;
  manifestId: string | null;
  partIndex: number | null;
  partCount: number | null;
  payloadSha256: string;
  worldRevisionBefore: number;
  worldRevisionAfter: number;
  leaseEpoch: number;
  source: AppliedOpSource;
  appliedAtReadTimeMs: number;
  walKey: string | null;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Applied Operations Ledger (Rev2.8 + Rev2.9 + Rev3.1 C1 hardening).
 *
 * Guarantees:
 * - Full metadata preservation (including leaseEpoch & applicationResult).
 * - Strict reconciliation distinguishing LEASE_SUPERSEDED (old host lost lease) from
 *   APPLIED_INCONSISTENT (true payload/revision corruption under active lease).
 * - 3-layer deduplication: idempotencyFloorRevision + applied_ops (>= 90 days) + permanent promotion_tombstones.
 */
export class FrontierLedger {
  static buildRecord(input: BuildAppliedOpInput): AppliedOpRecord {
    const isWalBacked = input.walKey !== null;
    const minRetentionMs = FRONTIER_WORLD_CONSTANTS.LEDGER_MIN_RETENTION_DAYS * MS_PER_DAY;
    return {
      commitOpId: input.commitOpId,
      manifestId: input.manifestId,
      partIndex: input.partIndex,
      partCount: input.partCount,
      payloadSha256: input.payloadSha256,
      worldRevisionBefore: input.worldRevisionBefore,
      worldRevisionAfter: input.worldRevisionAfter,
      leaseEpoch: input.leaseEpoch,
      applicationResult: 'APPLIED_OK',
      source: input.source,
      appliedAtReadTimeMs: input.appliedAtReadTimeMs,
      walKey: input.walKey,
      // CRITICAL: WAL-backed entries MUST stay false until DELETE in R2/GCS is confirmed.
      walDeletedConfirmed: !isWalBacked,
      eligibleForPruneAfterMs: isWalBacked ? null : input.appliedAtReadTimeMs + minRetentionMs,
    };
  }

  static validateMetadataMatch(
    record: AppliedOpRecord,
    expected: ExpectedAppliedOpMeta
  ): { ok: true } | { ok: false; leaseSuperseded: boolean; reason: string } {
    // C1: A newer leaseEpoch proves the local host lost the lease; NEVER treat as world corruption.
    if (record.leaseEpoch > expected.currentLeaseEpoch) {
      return {
        ok: false,
        leaseSuperseded: true,
        reason: `record leaseEpoch (${record.leaseEpoch}) exceeds currentLeaseEpoch (${expected.currentLeaseEpoch})`,
      };
    }
    if (record.commitOpId !== expected.commitOpId) {
      return {
        ok: false,
        leaseSuperseded: false,
        reason: `commitOpId mismatch (${record.commitOpId} !== ${expected.commitOpId})`,
      };
    }
    if (record.manifestId !== expected.manifestId) {
      return {
        ok: false,
        leaseSuperseded: false,
        reason: `manifestId mismatch (${String(record.manifestId)} !== ${String(expected.manifestId)})`,
      };
    }
    if (record.partIndex !== expected.partIndex) {
      return {
        ok: false,
        leaseSuperseded: false,
        reason: `partIndex mismatch (${String(record.partIndex)} !== ${String(expected.partIndex)})`,
      };
    }
    if (record.partCount !== expected.partCount) {
      return {
        ok: false,
        leaseSuperseded: false,
        reason: `partCount mismatch (${String(record.partCount)} !== ${String(expected.partCount)})`,
      };
    }
    if (record.payloadSha256 !== expected.payloadSha256) {
      return { ok: false, leaseSuperseded: false, reason: `payloadSha256 mismatch` };
    }
    if (record.worldRevisionBefore !== expected.worldRevisionBefore) {
      return {
        ok: false,
        leaseSuperseded: false,
        reason: `worldRevisionBefore mismatch (${record.worldRevisionBefore} !== ${expected.worldRevisionBefore})`,
      };
    }
    if (record.worldRevisionAfter !== expected.worldRevisionAfter) {
      return {
        ok: false,
        leaseSuperseded: false,
        reason: `worldRevisionAfter mismatch (${record.worldRevisionAfter} !== ${expected.worldRevisionAfter})`,
      };
    }
    if (record.applicationResult !== 'APPLIED_OK') {
      return {
        ok: false,
        leaseSuperseded: false,
        reason: `unexpected applicationResult (${String(record.applicationResult)})`,
      };
    }
    return { ok: true };
  }

  /**
   * Rev2.9 + Rev3.1 reconciliation for ambiguous commits (e.g. lost TCP response or timeout after stageWrites).
   */
  static async reconcileAmbiguousCommit(
    db: IFirestoreDatabase,
    worldId: string,
    expected: ExpectedAppliedOpMeta
  ): Promise<AmbiguousCommitReconciliationResult> {
    try {
      const snap = await db.getDoc<AppliedOpRecord>(FrontierPaths.appliedOp(worldId, expected.commitOpId));
      if (!snap.exists) {
        return { status: 'NOT_APPLIED' };
      }
      const record = snap.data();
      if (!record) {
        return {
          status: 'APPLIED_INCONSISTENT',
          record: {} as AppliedOpRecord,
          reason: 'applied_ops document existed without payload',
        };
      }
      const check = FrontierLedger.validateMetadataMatch(record, expected);
      if (check.ok) {
        return { status: 'ALREADY_APPLIED_VALID', record };
      }
      if (check.leaseSuperseded) {
        return { status: 'LEASE_SUPERSEDED', record, reason: check.reason };
      }
      return { status: 'APPLIED_INCONSISTENT', record, reason: check.reason };
    } catch (error) {
      return { status: 'STILL_AMBIGUOUS', error };
    }
  }

  /**
   * Monotonic floor rejection rule (Layer 1 deduplication):
   * Any operation whose baseWorldRevision is strictly below idempotencyFloorRevision
   * is unconditionally rejected as stale, even after old applied_ops docs are pruned.
   */
  static isBelowIdempotencyFloor(baseWorldRevision: number, idempotencyFloorRevision: number): boolean {
    return baseWorldRevision < idempotencyFloorRevision;
  }

  static buildPromotionTombstone(
    promotionId: string,
    worldId: string,
    sourceOfflineWorldId: string,
    appliedAtReadTimeMs: number,
    leaseEpoch: number,
    payloadSha256: string
  ): PromotionTombstoneRecord {
    return {
      promotionId,
      worldId,
      sourceOfflineWorldId,
      appliedAtReadTimeMs,
      leaseEpoch,
      payloadSha256,
    };
  }
}
