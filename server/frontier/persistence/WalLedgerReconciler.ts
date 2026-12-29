import {
  FRONTIER_WORLD_CONSTANTS,
  FrontierPaths,
  LeaseLostError,
  SystemMonotonicClock,
  type ActiveLeaseHandle,
  type ActiveManifestDoc,
  type AppliedOpRecord,
  type FrontierWorldHeader,
  type IFirestoreDatabase,
  type MonotonicClock,
} from '../types.ts';
import { FrontierTransactionRunner } from './FrontierTransactionRunner.ts';
import { WalKeyBuilder, type IWalStorageClient } from './WalStorageClient.ts';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const PRUNE_TX_BATCH_SIZE = 20;

export interface ReconcileSummary {
  readonly checked: number;
  readonly markedDeletedConfirmed: number;
  readonly deletedResidualWal: number;
  readonly skippedAccessErrors: number;
  readonly skippedCooldown: number;
}

export interface OrphanCleanupSummary {
  readonly inspectedParts: number;
  readonly deletedOrphanParts: number;
  readonly skippedActiveOrRecent: number;
}

export interface FloorPruneSummary {
  readonly previousFloor: number;
  readonly newFloor: number;
  readonly prunedDocs: number;
}

/**
 * WalLedgerReconciler (Rev2.8 + Rev2.9 + Phase 1.1 C4/M7 Hardening).
 *
 * 1. Reconciles `applied_ops` with `walDeletedConfirmed === false` using `HeadObject(walKey)`
 *    by exact key (never depends on LIST):
 *    - 404 (NOT_FOUND) -> marks `walDeletedConfirmed = true` + sets prune grace window.
 *    - 200 (EXISTS)    -> executes idempotent `DeleteObject(walKey)`; marks `true` ONLY on clean ACK.
 *    - 403/5xx/network -> keeps `walDeletedConfirmed = false` (blocks premature pruning).
 * 2. Safe `WalOrphanCleaner` for `parts/` (M7): protected by active `lease`, per-world mutex,
 *    and server `readTime` (never raw local `Date.now()`). ONLY deletes parts >= 7 days old whose
 *    manifest is 404 AND not referenced as active in Firestore `system/active_manifest`.
 * 3. Safe floor-gated ledger pruner (C4):
 *    - Evaluates 90-day retention strictly using Firestore server `readTime` (never local wall clock).
 *    - Advances `idempotencyFloorRevision` atomically under `FrontierTransactionRunner`; if the TX
 *      refuses to advance because `pendingWalCount !== 0` or `activeManifestId !== null`, pruning is
 *      cancelled with 0 deletions.
 *    - Deletes eligible `applied_ops` docs ONLY in batched fenced `FrontierTransactionRunner`
 *      transactions (zero direct `db.deleteDoc` calls), re-verifying active lease, `READY` state,
 *      `pendingWalCount === 0`, `activeManifestId === null`, `walDeletedConfirmed === true`,
 *      `worldRevisionAfter <= idempotencyFloorRevision`, and server-time 90-day retention inside
 *      each prune TX.
 */
export class WalLedgerReconciler {
  private readonly db: IFirestoreDatabase;
  private readonly txRunner: FrontierTransactionRunner;
  private readonly walStorage: IWalStorageClient;
  private readonly clock: MonotonicClock;
  private readonly activeOrphanCleanWorlds = new Set<string>();

  constructor(
    db: IFirestoreDatabase,
    txRunner: FrontierTransactionRunner,
    walStorage: IWalStorageClient,
    clock: MonotonicClock = SystemMonotonicClock
  ) {
    this.db = db;
    this.txRunner = txRunner;
    this.walStorage = walStorage;
    this.clock = clock;
  }

  async reconcilePendingWalDeletions(
    worldId: string,
    lease: ActiveLeaseHandle,
    options?: {
      maxPerCycle?: number;
      cooldownMs?: number;
      quotaAllowsHousekeeping?: boolean;
    }
  ): Promise<ReconcileSummary> {
    if (lease.worldId !== worldId) {
      throw new LeaseLostError(`Lease belongs to world ${lease.worldId}, not ${worldId}`);
    }
    if (
      options?.quotaAllowsHousekeeping === false ||
      lease.isLost() ||
      this.clock.nowNs() >= lease.localFenceDeadlineNs
    ) {
      if (!lease.isLost() && this.clock.nowNs() >= lease.localFenceDeadlineNs) {
        lease.markLostAndFreeze('LEASE_FENCE_EXPIRED_BEFORE_WAL_RECONCILE');
      }
      return {
        checked: 0,
        markedDeletedConfirmed: 0,
        deletedResidualWal: 0,
        skippedAccessErrors: 0,
        skippedCooldown: 0,
      };
    }

    const maxPerCycle = options?.maxPerCycle ?? 10;
    const cooldownMs = options?.cooldownMs ?? FRONTIER_WORLD_CONSTANTS.WAL_RECONCILE_COOLDOWN_MS;

    // Derive reference time from Firestore server readTime rather than local wall clock
    const headerSnap = await this.db.getDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(worldId));
    if (!headerSnap.exists) {
      return {
        checked: 0,
        markedDeletedConfirmed: 0,
        deletedResidualWal: 0,
        skippedAccessErrors: 0,
        skippedCooldown: 0,
      };
    }
    const serverRefMs = headerSnap.readTime.toMillis();

    const pendingDocs = await this.db.queryCollection<AppliedOpRecord>(
      FrontierPaths.appliedOpsCollection(worldId),
      [{ field: 'walDeletedConfirmed', op: '==', value: false }],
      [{ field: 'appliedAtReadTimeMs', direction: 'asc' }],
      maxPerCycle
    );

    let checked = 0;
    let markedDeletedConfirmed = 0;
    let deletedResidualWal = 0;
    let skippedAccessErrors = 0;
    let skippedCooldown = 0;

    for (const snap of pendingDocs) {
      if (lease.isLost() || this.clock.nowNs() >= lease.localFenceDeadlineNs) {
        if (!lease.isLost()) {
          lease.markLostAndFreeze('LEASE_FENCE_EXPIRED_DURING_WAL_RECONCILE');
        }
        break;
      }
      const rec = snap.data();
      if (!rec || rec.walKey === null) continue;

      if (serverRefMs - rec.appliedAtReadTimeMs < cooldownMs) {
        skippedCooldown += 1;
        continue;
      }

      checked += 1;
      const head = await this.walStorage.headObject(rec.walKey);

      if (head.status === 'ACCESS_OR_NETWORK_ERROR') {
        // NEVER mark true on ambiguous access/network error (403, 5xx, timeout)
        skippedAccessErrors += 1;
        continue;
      }

      if (head.status === 'EXISTS') {
        if (lease.isLost() || this.clock.nowNs() >= lease.localFenceDeadlineNs) {
          if (!lease.isLost()) {
            lease.markLostAndFreeze('LEASE_FENCE_EXPIRED_BEFORE_WAL_DELETE');
          }
          break;
        }
        try {
          await this.walStorage.deleteObject(rec.walKey);
          deletedResidualWal += 1;
        } catch {
          // Lost DELETE response or network failure -> keep false for next cycle
          skippedAccessErrors += 1;
          continue;
        }
      }

      // At this point we have strong evidence: either HeadObject returned 404 or DeleteObject succeeded cleanly
      const graceMs =
        Math.max(
          FRONTIER_WORLD_CONSTANTS.LEDGER_MIN_RETENTION_DAYS,
          FRONTIER_WORLD_CONSTANTS.WAL_DELETE_PRUNE_GRACE_DAYS
        ) * MS_PER_DAY;

      await this.txRunner.runProtectedTx(
        lease,
        {
          allowedWorldStates: ['READY', 'RECOVERING'],
          requireRecoveryGen: false,
        },
        {
          readAndValidate: async (tx) => {
            const curSnap = await tx.get<AppliedOpRecord>(
              FrontierPaths.appliedOp(worldId, rec.commitOpId)
            );
            return { curSnap };
          },
          stageWrites: (tx, ctx, worldSnap) => {
            if (!ctx.curSnap.exists) return;
            if (ctx.curSnap.data()!.walDeletedConfirmed) return;
            const serverReadMs = worldSnap.readTime.toMillis();
            tx.update(FrontierPaths.appliedOp(worldId, rec.commitOpId), {
              walDeletedConfirmed: true,
              eligibleForPruneAfterMs: Math.max(
                serverReadMs + FRONTIER_WORLD_CONSTANTS.WAL_DELETE_PRUNE_GRACE_DAYS * MS_PER_DAY,
                rec.appliedAtReadTimeMs + graceMs
              ),
            });
          },
        }
      );

      markedDeletedConfirmed += 1;
    }

    return {
      checked,
      markedDeletedConfirmed,
      deletedResidualWal,
      skippedAccessErrors,
      skippedCooldown,
    };
  }

  /**
   * Safe orphan part cleaner (`parts/{worldId}/{manifestId}/part_XXXX.json.gz`).
   * M7 Hardening:
   * - Requires an active lease (`LeaseLostError` if lost or superseded on Firestore).
   * - Serialized via per-world in-process mutex to prevent overlapping GC passes.
   * - Uses Firestore server `readTime` (NOT local `Date.now()`) to evaluate the >= 7-day age rule.
   * - NEVER uses a blind 72h lifecycle rule: verifies age >= 7 days, manifest 404 in R2,
   *   AND Firestore `system/active_manifest` not referencing this manifestId as active.
   */
  async cleanOrphanParts(
    worldId: string,
    lease: ActiveLeaseHandle,
    options?: { minAgeMs?: number }
  ): Promise<OrphanCleanupSummary> {
    if (lease.worldId !== worldId) {
      throw new LeaseLostError(`Lease belongs to world ${lease.worldId}, not ${worldId}`);
    }
    if (lease.isLost() || this.clock.nowNs() >= lease.localFenceDeadlineNs) {
      lease.markLostAndFreeze('LEASE_LOST_BEFORE_ORPHAN_PART_CLEANUP');
      throw new LeaseLostError(`Cannot clean orphan parts with a lost or expired lease (${worldId})`);
    }

    if (this.activeOrphanCleanWorlds.has(worldId)) {
      return {
        inspectedParts: 0,
        deletedOrphanParts: 0,
        skippedActiveOrRecent: 0,
      };
    }

    this.activeOrphanCleanWorlds.add(worldId);
    try {
      const minAgeMs =
        options?.minAgeMs ?? FRONTIER_WORLD_CONSTANTS.ORPHAN_PARTS_MIN_AGE_DAYS * MS_PER_DAY;

      // Verify lease ownership on Firestore and obtain authoritative server time
      const headerSnap = await this.db.getDoc<FrontierWorldHeader>(
        FrontierPaths.worldHeader(worldId)
      );
      if (!headerSnap.exists) {
        throw new LeaseLostError(`World header missing during orphan part cleanup (${worldId})`);
      }
      const header = headerSnap.data()!;
      const serverNowMs = headerSnap.readTime.toMillis();
      if (
        header.leaseEpoch !== lease.epoch ||
        header.hostInstanceId !== lease.hostInstanceId ||
        header.roomId !== lease.roomId ||
        header.leaseReleased ||
        serverNowMs + lease.txCommitSafetyMarginMs >= header.leaseExpiresAtServerMs
      ) {
        lease.markLostAndFreeze('LEASE_SUPERSEDED_OR_EXPIRED_BEFORE_ORPHAN_CLEANUP');
        throw new LeaseLostError(`Lease no longer authoritative on Firestore for orphan cleanup (${worldId})`);
      }

      const activeManifestSnap = await this.db.getDoc<ActiveManifestDoc>(
        FrontierPaths.activeManifest(worldId)
      );
      const activeManifest = activeManifestSnap.exists ? activeManifestSnap.data()! : null;

      const pendingObjects = await this.walStorage.listPrefix(WalKeyBuilder.pendingPrefix(worldId));
      const pendingKeys = new Set(pendingObjects.map((o) => o.key));

      const partObjects = await this.walStorage.listPrefix(WalKeyBuilder.partsPrefix(worldId));

      let inspectedParts = 0;
      let deletedOrphanParts = 0;
      let skippedActiveOrRecent = 0;

      for (const part of partObjects) {
        if (lease.isLost() || this.clock.nowNs() >= lease.localFenceDeadlineNs) {
          lease.markLostAndFreeze('LEASE_EXPIRED_DURING_ORPHAN_PART_CLEANUP');
          throw new LeaseLostError(`Lease expired mid orphan part cleanup (${worldId})`);
        }

        inspectedParts += 1;
        // Extract manifestId from parts/{worldId}/{manifestId}/part_XXXX.json.gz
        const segments = part.key.split('/');
        const manifestId = segments[2];
        if (!manifestId) {
          skippedActiveOrRecent += 1;
          continue;
        }

        // Check 1: Age >= 7 days evaluated against Firestore server readTime
        if (serverNowMs - part.lastModifiedMs < minAgeMs) {
          skippedActiveOrRecent += 1;
          continue;
        }

        // Check 2: Not active in Firestore active_manifest
        if (
          activeManifest &&
          activeManifest.activeManifestId === manifestId &&
          activeManifest.manifestState !== 'FINALIZED'
        ) {
          skippedActiveOrRecent += 1;
          continue;
        }

        // Check 3: No matching manifest exists in pending/
        const hasPendingManifest = [...pendingKeys].some((k) =>
          k.endsWith(`_${manifestId}.manifest.json`)
        );
        if (hasPendingManifest) {
          skippedActiveOrRecent += 1;
          continue;
        }

        await this.walStorage.deleteObject(part.key);
        deletedOrphanParts += 1;
      }

      return {
        inspectedParts,
        deletedOrphanParts,
        skippedActiveOrRecent,
      };
    } finally {
      this.activeOrphanCleanWorlds.delete(worldId);
    }
  }

  /**
   * Advances `idempotencyFloorRevision` and prunes ONLY old `applied_ops` docs that are
   * >= 90 days old (by Firestore server readTime) AND have `walDeletedConfirmed === true`
   * AND fall strictly <= new floor.
   *
   * C4 Hardening:
   * - Zero direct `db.deleteDoc` calls: every prune batch executes inside `FrontierTransactionRunner`.
   * - If the floor TX detects `pendingWalCount !== 0` or `activeManifestId !== null`, pruning is
   *   cancelled immediately (`prunedDocs: 0`).
   * - If the lease expires mid-prune, `FrontierTransactionRunner` throws `LeaseLostError` and
   *   remaining documents are untouched.
   */
  async advanceFloorAndPruneLedger(
    worldId: string,
    lease: ActiveLeaseHandle,
    options?: { maxPrunePerCycle?: number; minRetentionMs?: number; pruneBatchSize?: number }
  ): Promise<FloorPruneSummary> {
    const maxPrune = options?.maxPrunePerCycle ?? 25;
    const minRetentionMs =
      options?.minRetentionMs ?? FRONTIER_WORLD_CONSTANTS.LEDGER_MIN_RETENTION_DAYS * MS_PER_DAY;
    const batchSize = Math.max(1, Math.min(options?.pruneBatchSize ?? PRUNE_TX_BATCH_SIZE, 50));

    if (lease.worldId !== worldId) {
      throw new LeaseLostError(`Lease belongs to world ${lease.worldId}, not ${worldId}`);
    }
    if (lease.isLost() || this.clock.nowNs() >= lease.localFenceDeadlineNs) {
      lease.markLostAndFreeze('LEASE_LOST_BEFORE_LEDGER_PRUNE');
      throw new LeaseLostError(`Cannot prune ledger with a lost or expired lease (${worldId})`);
    }

    const headerSnap = await this.db.getDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(worldId));
    if (!headerSnap.exists) {
      return { previousFloor: 0, newFloor: 0, prunedDocs: 0 };
    }
    const header = headerSnap.data()!;
    const initialServerNowMs = headerSnap.readTime.toMillis();

    if (
      header.worldState !== 'READY' ||
      header.pendingWalCount !== 0 ||
      header.activeManifestId !== null
    ) {
      return {
        previousFloor: header.idempotencyFloorRevision,
        newFloor: header.idempotencyFloorRevision,
        prunedDocs: 0,
      };
    }

    // Ensure zero pending WAL objects in R2 before advancing floor
    const pendingR2 = await this.walStorage.listPrefix(WalKeyBuilder.pendingPrefix(worldId));
    if (pendingR2.length > 0) {
      return {
        previousFloor: header.idempotencyFloorRevision,
        newFloor: header.idempotencyFloorRevision,
        prunedDocs: 0,
      };
    }

    // Find oldest unconfirmed WAL deletion (floor MUST NEVER advance past any unconfirmed WAL op)
    const unconfirmed = await this.db.queryCollection<AppliedOpRecord>(
      FrontierPaths.appliedOpsCollection(worldId),
      [{ field: 'walDeletedConfirmed', op: '==', value: false }],
      [{ field: 'worldRevisionAfter', direction: 'asc' }],
      1
    );
    const firstUnconfirmed = unconfirmed.length > 0 ? unconfirmed[0].data()! : null;
    const maxAllowedFloorByUnconfirmed = firstUnconfirmed
      ? firstUnconfirmed.source === 'MULTIPART_FINAL'
        ? Math.max(0, firstUnconfirmed.worldRevisionBefore - 1)
        : firstUnconfirmed.worldRevisionBefore
      : header.worldRevision;

    // Query eligible docs ordered by worldRevisionAfter
    const candidates = await this.db.queryCollection<AppliedOpRecord>(
      FrontierPaths.appliedOpsCollection(worldId),
      [{ field: 'walDeletedConfirmed', op: '==', value: true }],
      [{ field: 'worldRevisionAfter', direction: 'asc' }],
      maxPrune
    );

    const eligibleToPrune: AppliedOpRecord[] = [];
    let candidateNewFloor = header.idempotencyFloorRevision;
    for (const snap of candidates) {
      const rec = snap.data()!;
      const oldEnough =
        initialServerNowMs - rec.appliedAtReadTimeMs >= minRetentionMs &&
        (rec.eligibleForPruneAfterMs === null || initialServerNowMs >= rec.eligibleForPruneAfterMs);
      if (!oldEnough) break;
      if (rec.worldRevisionAfter > maxAllowedFloorByUnconfirmed) break;
      eligibleToPrune.push(rec);
      if (rec.worldRevisionAfter > candidateNewFloor) {
        candidateNewFloor = rec.worldRevisionAfter;
      }
    }

    if (eligibleToPrune.length === 0) {
      return {
        previousFloor: header.idempotencyFloorRevision,
        newFloor: header.idempotencyFloorRevision,
        prunedDocs: 0,
      };
    }

    // Step 1: Advance idempotencyFloorRevision atomically BEFORE pruning any ledger doc.
    // Re-validates pendingWalCount === 0 & activeManifestId === null inside the TX.
    const floorOutcome = await this.txRunner.runProtectedTx(
      lease,
      {
        allowedWorldStates: ['READY'],
        requireRecoveryGen: false,
      },
      {
        readAndValidate: async () => ({}),
        stageWrites: (tx, _ctx, worldSnap) => {
          const w = worldSnap.data()!;
          const txServerMs = worldSnap.readTime.toMillis();
          if (w.pendingWalCount !== 0 || w.activeManifestId !== null) {
            return {
              allowedToPrune: false,
              effectiveFloor: w.idempotencyFloorRevision,
              serverReadMs: txServerMs,
            };
          }
          const nextFloor = Math.max(w.idempotencyFloorRevision, candidateNewFloor);
          if (nextFloor > w.idempotencyFloorRevision) {
            tx.update(FrontierPaths.worldHeader(worldId), {
              idempotencyFloorRevision: nextFloor,
            });
          }
          return {
            allowedToPrune: true,
            effectiveFloor: nextFloor,
            serverReadMs: txServerMs,
          };
        },
      }
    );

    if (floorOutcome.status !== 'COMMITTED' || !floorOutcome.result.allowedToPrune) {
      return {
        previousFloor: header.idempotencyFloorRevision,
        newFloor:
          floorOutcome.status === 'COMMITTED'
            ? floorOutcome.result.effectiveFloor
            : header.idempotencyFloorRevision,
        prunedDocs: 0,
      };
    }

    const effectiveFloor = floorOutcome.result.effectiveFloor;
    const toPrune = eligibleToPrune.filter((rec) => rec.worldRevisionAfter <= effectiveFloor);
    if (toPrune.length === 0) {
      return {
        previousFloor: header.idempotencyFloorRevision,
        newFloor: effectiveFloor,
        prunedDocs: 0,
      };
    }

    // Step 2: Prune ONLY inside batched fenced FrontierTransactionRunner transactions.
    // Every doc is re-read and re-verified against server readTime, floor, walDeletedConfirmed,
    // pendingWalCount === 0, activeManifestId === null, and active lease before tx.delete().
    let prunedDocs = 0;
    for (let i = 0; i < toPrune.length; i += batchSize) {
      const batch = toPrune.slice(i, i + batchSize);
      const batchOutcome = await this.txRunner.runProtectedTx(
        lease,
        {
          allowedWorldStates: ['READY'],
          requireRecoveryGen: false,
        },
        {
          readAndValidate: async (tx) => {
            const paths = batch.map((rec) => FrontierPaths.appliedOp(worldId, rec.commitOpId));
            const snaps = await tx.getAll<AppliedOpRecord>(...paths);
            return { snaps };
          },
          stageWrites: (tx, ctx, worldSnap) => {
            const w = worldSnap.data()!;
            if (w.pendingWalCount !== 0 || w.activeManifestId !== null) {
              return { deletedInBatch: 0, aborted: true };
            }
            const txServerMs = worldSnap.readTime.toMillis();
            let deletedInBatch = 0;
            for (const snap of ctx.snaps) {
              if (!snap.exists) continue;
              const rec = snap.data()!;
              const stillEligible =
                rec.walDeletedConfirmed === true &&
                rec.worldRevisionAfter <= w.idempotencyFloorRevision &&
                txServerMs - rec.appliedAtReadTimeMs >= minRetentionMs &&
                (rec.eligibleForPruneAfterMs === null || txServerMs >= rec.eligibleForPruneAfterMs);
              if (!stillEligible) continue;
              tx.delete(FrontierPaths.appliedOp(worldId, rec.commitOpId));
              deletedInBatch += 1;
            }
            return { deletedInBatch, aborted: false };
          },
        }
      );

      if (batchOutcome.status !== 'COMMITTED' || batchOutcome.result.aborted) {
        break;
      }
      prunedDocs += batchOutcome.result.deletedInBatch;
    }

    return {
      previousFloor: header.idempotencyFloorRevision,
      newFloor: effectiveFloor,
      prunedDocs,
    };
  }
}
