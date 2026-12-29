import {
  FRONTIER_WORLD_CONSTANTS,
  FrontierPaths,
  LeaseLostError,
  SystemMonotonicClock,
  WalPayloadValidationError,
  WalTransientError,
  WorldQuarantinedError,
  type ActiveLeaseHandle,
  type ActiveManifestDoc,
  type AppliedOpRecord,
  type ExternalManifestFile,
  type FrontierPartPayload,
  type FrontierWorldHeader,
  type IFirestoreDatabase,
  type MonotonicClock,
  type WalIntentRecord,
  type WorldPreset,
} from '../types.ts';
import { FrontierLedger } from './FrontierLedger.ts';
import { FrontierTransactionRunner } from './FrontierTransactionRunner.ts';
import {
  MultipartRecoveryService,
  computeCanonicalManifestSha256,
  type MultipartRecoveryHooks,
} from './MultipartRecoveryService.ts';
import { WalIntentQueue } from './WalIntentQueue.ts';
import {
  WalKeyBuilder,
  decodeGzipJson,
  extractHttpStatusCode,
  isWalNotFoundError,
  validateFrontierPartPayload,
  type IWalStorageClient,
} from './WalStorageClient.ts';

export interface RecoveryBarrierResult {
  readonly status: 'READY';
  readonly leaseEpoch: number;
  readonly recoveryGeneration: number;
  readonly appliedSingleOps: number;
  readonly appliedManifests: number;
  readonly fencedLateObjects: number;
  readonly cancelledStaleIntents: number;
}

/**
 * RecoveryBarrierService (Rev2.8 + Rev2.9).
 *
 * Eliminates the `LIST -> READY` race by enforcing a transactional barrier over:
 * - `(leaseEpoch, sealedEpoch, recoveryGeneration)`
 * - durable `wal_ops` queue + atomic `worldRef.pendingWalCount === 0`
 * - `activeManifestId === null` and `active_manifest.manifestState ∉ {IN_PROGRESS, PARTS_COMPLETED}`
 * - reconciliation of R2 objects without Firestore `wal_ops` (ingests valid EMERGENCY_QUOTA_SPILL,
 *   fences unconfirmed/late old-epoch PUTs to `late_fenced/`).
 */
export class RecoveryBarrierService {
  private readonly db: IFirestoreDatabase;
  private readonly txRunner: FrontierTransactionRunner;
  private readonly walStorage: IWalStorageClient;
  private readonly intentQueue: WalIntentQueue;
  private readonly multipartService: MultipartRecoveryService;
  private readonly clock: MonotonicClock;

  constructor(
    db: IFirestoreDatabase,
    txRunner: FrontierTransactionRunner,
    walStorage: IWalStorageClient,
    intentQueue: WalIntentQueue,
    multipartService: MultipartRecoveryService,
    clock: MonotonicClock = SystemMonotonicClock
  ) {
    this.db = db;
    this.txRunner = txRunner;
    this.walStorage = walStorage;
    this.intentQueue = intentQueue;
    this.multipartService = multipartService;
    this.clock = clock;
  }

  private assertLocalLeaseFenced(lease: ActiveLeaseHandle, context: string): void {
    if (lease.isLost() || this.clock.nowNs() >= lease.localFenceDeadlineNs) {
      lease.markLostAndFreeze(`LOCAL_FENCE_EXCEEDED_BEFORE_WAL_IO:${context}`);
      throw new LeaseLostError(`Local lease fence exceeded before ${context}`);
    }
  }

  async completeRecoveryToReady(
    worldId: string,
    lease: ActiveLeaseHandle,
    hooks?: { multipartHooks?: MultipartRecoveryHooks; onBeforeReadyTx?: () => Promise<void> | void }
  ): Promise<RecoveryBarrierResult> {
    let appliedSingleOps = 0;
    let appliedManifests = 0;
    let fencedLateObjects = 0;
    let cancelledStaleIntents = 0;

    for (let pass = 0; pass < 64; pass++) {
      // Step 1: Resolve any interrupted multipart manifest first
      const resumed = await this.multipartService.resumeInterruptedManifestIfAny(
        worldId,
        lease,
        hooks?.multipartHooks
      );
      if (resumed.resumed) {
        appliedManifests += 1;
      }

      // Step 2: Reconcile R2 pending/ objects against applied_ops and wal_ops
      const headerSnap = await this.db.getDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(worldId));
      if (!headerSnap.exists) {
        throw new Error(`World ${worldId} not found during recovery`);
      }
      const header = headerSnap.data()!;
      if (header.worldState === 'QUARANTINED') {
        throw new WorldQuarantinedError(worldId, header.quarantineReason ?? 'WORLD_QUARANTINED');
      }

      const pendingObjects = await this.walStorage.listPrefix(WalKeyBuilder.pendingPrefix(worldId));
      for (const obj of pendingObjects) {
        const isManifest = obj.key.endsWith('.manifest.json');
        const head = await this.walStorage.headObject(obj.key);
        // C5: Confirmed NOT_FOUND may be skipped; ANY access/network/403/5xx/timeout error MUST
        // abort recovery and keep RECOVERING so an EMERGENCY_QUOTA_SPILL is NEVER skipped!
        if (head.status === 'NOT_FOUND') continue;
        if (head.status === 'ACCESS_OR_NETWORK_ERROR') {
          throw new WalTransientError(
            `Transient HEAD failure while scanning pending WAL ${obj.key}`,
            head.statusCode,
            head.error
          );
        }

        const parsedKeyMeta = this.parseKeyEpochAndRevFallback(obj.key);
        const commitOpId = head.metadata.commitOpId ?? this.extractFallbackIdFromKey(obj.key);
        const rawEpoch =
          head.metadata.leaseEpoch !== undefined ? Number(head.metadata.leaseEpoch) : parsedKeyMeta.leaseEpoch;
        const objEpoch = Number.isInteger(rawEpoch) && rawEpoch >= 0 ? rawEpoch : -1;
        const rawBaseRev =
          head.metadata.baseWorldRevision !== undefined
            ? Number(head.metadata.baseWorldRevision)
            : parsedKeyMeta.baseWorldRevision;
        const objBaseRev = Number.isInteger(rawBaseRev) && rawBaseRev >= 0 ? rawBaseRev : -1;
        const objSpillMode = head.metadata.spillMode ?? 'INTENT_BACKED';
        const objSha256 = head.metadata.payloadSha256 ?? '';

        // 2a. Already in applied_ops? Verify actual cryptographic SHA-256 match BEFORE deleting residual (B6 + N3)
        const ledgerCheckId = isManifest ? FrontierPaths.multipartFinalOpId(commitOpId) : commitOpId;
        const ledgerSnap = await this.db.getDoc<AppliedOpRecord>(
          FrontierPaths.appliedOp(worldId, ledgerCheckId)
        );
        if (ledgerSnap.exists) {
          const ledgerRec = ledgerSnap.data()!;
          let downloadedBody: Buffer;
          let downloadedRawSha: string;
          try {
            const downloaded = await this.walStorage.getObject(obj.key);
            downloadedBody = downloaded.body;
            downloadedRawSha = downloaded.sha256;
          } catch (err) {
            if (isWalNotFoundError(err)) continue;
            throw new WalTransientError(
              `Transient WAL GET failure verifying applied residual ${obj.key}`,
              extractHttpStatusCode(err),
              err
            );
          }

          let shaMatched = false;
          let mismatchTag = 'RESIDUAL_SHA_MISMATCH';
          if (isManifest) {
            // N3: Compute canonical manifest SHA-256 (JSON without `manifestSha256`) identically to
            // MultipartRecoveryService so missing/present S3 metadata never causes false positives or bypasses.
            try {
              const parsed = JSON.parse(downloadedBody.toString('utf8')) as Partial<ExternalManifestFile>;
              if (
                parsed &&
                typeof parsed === 'object' &&
                typeof parsed.manifestSha256 === 'string' &&
                Array.isArray(parsed.parts)
              ) {
                const { manifestSha256: embeddedSha, ...rest } = parsed as ExternalManifestFile;
                const canonicalSha = computeCanonicalManifestSha256(rest);
                const metaConsistent = !objSha256 || objSha256 === canonicalSha;
                shaMatched =
                  canonicalSha === embeddedSha &&
                  canonicalSha === ledgerRec.payloadSha256 &&
                  metaConsistent;
              }
            } catch {
              shaMatched = false;
            }
            mismatchTag = 'RESIDUAL_MANIFEST_SHA_MISMATCH';
          } else {
            const metaConsistent = !objSha256 || objSha256 === downloadedRawSha;
            shaMatched = downloadedRawSha === ledgerRec.payloadSha256 && metaConsistent;
          }

          if (!shaMatched) {
            const reason = `RESIDUAL_WAL_SHA256_CONFLICT:${ledgerCheckId}`;
            await this.quarantineWorldAndIntentAtomically(worldId, lease, commitOpId, reason);
            try {
              this.assertLocalLeaseFenced(lease, 'move_quarantine_residual');
              await this.moveObjectToPrefix(worldId, obj.key, Math.max(0, objEpoch), 'quarantine', mismatchTag);
            } catch {
              // World is already durably QUARANTINED; preserve original object in pending/ if move fails
            }
            throw new WorldQuarantinedError(worldId, reason);
          }
          this.assertLocalLeaseFenced(lease, 'delete_applied_residual');
          await this.walStorage.deleteObject(obj.key);
          continue;
        }

        // 2b. Check wal_ops intent
        const intent = await this.intentQueue.getIntent(worldId, commitOpId);
        if (intent) {
          if (intent.status === 'UPLOAD_PENDING' && intent.leaseEpoch <= lease.sealedEpoch) {
            // Never marked WAL_READY -> client never received durable ACK -> cancel & fence
            this.assertLocalLeaseFenced(lease, 'move_late_fenced_upload_pending');
            await this.moveObjectToPrefix(worldId, obj.key, Math.max(0, objEpoch), 'late_fenced');
            await this.intentQueue.resolveIntentNonApplied(
              lease,
              commitOpId,
              'CANCELLED',
              'UNCONFIRMED_UPLOAD_PENDING_OLD_EPOCH'
            );
            fencedLateObjects += 1;
            cancelledStaleIntents += 1;
          } else if (
            (intent.status === 'APPLIED' || intent.status === 'CANCELLED') &&
            intent.walKey === obj.key
          ) {
            this.assertLocalLeaseFenced(lease, 'delete_resolved_intent_residual');
            await this.walStorage.deleteObject(obj.key);
          }
          // WAL_READY will be drained in Step 4
          continue;
        }

        // 2c. R2 object exists WITHOUT a Firestore wal_ops record
        if (objEpoch < 0) {
          const reason = `PENDING_WAL_INVALID_EPOCH:${commitOpId}(raw=${head.metadata.leaseEpoch ?? 'MISSING'})`;
          await this.quarantineWorldAndIntentAtomically(worldId, lease, commitOpId, reason);
          try {
            this.assertLocalLeaseFenced(lease, 'move_quarantine_invalid_epoch');
            await this.moveObjectToPrefix(worldId, obj.key, 0, 'quarantine', 'INVALID_EPOCH');
          } catch {
            // World already durably QUARANTINED
          }
          throw new WorldQuarantinedError(worldId, reason);
        }

        if (objEpoch > lease.epoch) {
          lease.markLostAndFreeze(`NEWER_EPOCH_WAL_OBSERVED(objEpoch=${objEpoch},leaseEpoch=${lease.epoch})`);
          throw new LeaseLostError(
            `Observed WAL object from newer epoch ${objEpoch} while holding epoch ${lease.epoch}`
          );
        }

        if (objEpoch === lease.epoch) {
          // REV4.1-F4: NEVER fence a current-epoch unrecorded object (emergency or non-emergency);
          // pause in RECOVERING until its intent settles or epoch rolls over.
          throw new WalTransientError(
            `Recovery paused in RECOVERING: unrecorded current-epoch WAL object (${obj.key}, mode=${objSpillMode}) cannot be safely fenced`
          );
        }

        if (objSpillMode === 'EMERGENCY_QUOTA_SPILL' && objEpoch <= lease.sealedEpoch) {
          if (!Number.isInteger(objBaseRev) || objBaseRev < 0) {
            const reason = `EMERGENCY_SPILL_INVALID_BASE_REV:${commitOpId}(raw=${head.metadata.baseWorldRevision ?? 'MISSING'})`;
            await this.quarantineWorldAndIntentAtomically(worldId, lease, commitOpId, reason);
            try {
              this.assertLocalLeaseFenced(lease, 'move_quarantine_invalid_rev');
              await this.moveObjectToPrefix(worldId, obj.key, objEpoch, 'quarantine', 'EMERGENCY_INVALID_REV');
            } catch {
              // World already durably QUARANTINED; forensic object remains preserved
            }
            throw new WorldQuarantinedError(worldId, reason);
          }

          if (objBaseRev < header.idempotencyFloorRevision) {
            // Strictly below committed idempotency floor (already superseded and pruned window) -> fence safely
            this.assertLocalLeaseFenced(lease, 'move_late_fenced_below_floor');
            await this.moveObjectToPrefix(worldId, obj.key, objEpoch, 'late_fenced');
            fencedLateObjects += 1;
          } else if (objBaseRev < header.worldRevision) {
            // N4: Unapplied historical EMERGENCY_QUOTA_SPILL with objBaseRev in [floor, worldRevision)
            // and absent from applied_ops & wal_ops. Cannot safely discard (risk of lost op) nor apply
            // out-of-order onto a higher worldRevision -> quarantine atomically & preserve forensic object.
            const reason = `EMERGENCY_SPILL_UNAPPLIED_HISTORICAL_REV_CONFLICT:${commitOpId}(objBaseRev=${objBaseRev},worldRev=${header.worldRevision},floor=${header.idempotencyFloorRevision},objEpoch=${objEpoch})`;
            await this.quarantineWorldAndIntentAtomically(worldId, lease, commitOpId, reason);
            try {
              this.assertLocalLeaseFenced(lease, 'move_quarantine_rev_conflict');
              await this.moveObjectToPrefix(worldId, obj.key, objEpoch, 'quarantine', 'EMERGENCY_REV_CONFLICT');
            } catch {
              // World already durably QUARANTINED; forensic object remains preserved
            }
            throw new WorldQuarantinedError(worldId, reason);
          } else {
            // objBaseRev >= header.worldRevision -> ingest as WAL_READY for ordered replay in Step 4
            await this.intentQueue.ingestEmergencySpillAsReady(lease, {
              commitOpId,
              source: isManifest ? 'WAL_MULTIPART' : 'EMERGENCY_INGEST',
              originalLeaseEpoch: objEpoch,
              payloadSha256: objSha256,
              walKey: obj.key,
              baseWorldRevision: objBaseRev,
            });
          }
        } else {
          // Late/obsolete/unregistered non-emergency PUT from old epoch (objEpoch <= sealedEpoch) -> fence without mutating world
          this.assertLocalLeaseFenced(lease, 'move_late_fenced_old_epoch');
          await this.moveObjectToPrefix(worldId, obj.key, objEpoch, 'late_fenced');
          fencedLateObjects += 1;
        }
      }

      // Step 3: Cancel stale UPLOAD_PENDING intents from old epochs whose R2 object never landed
      const uploadPendingIntents = await this.intentQueue.queryByStatus(worldId, 'UPLOAD_PENDING');
      let hasCurrentEpochUploadPending = false;
      for (const stale of uploadPendingIntents) {
        if (stale.leaseEpoch <= lease.sealedEpoch) {
          const head = await this.walStorage.headObject(stale.walKey);
          if (head.status === 'ACCESS_OR_NETWORK_ERROR') {
            throw new WalTransientError(
              `Transient HEAD failure checking stale UPLOAD_PENDING ${stale.walKey}`,
              head.statusCode,
              head.error
            );
          }
          if (head.status === 'EXISTS') {
            this.assertLocalLeaseFenced(lease, 'move_late_fenced_stale_upload_pending');
            await this.moveObjectToPrefix(worldId, stale.walKey, stale.leaseEpoch, 'late_fenced');
            fencedLateObjects += 1;
          }
          await this.intentQueue.resolveIntentNonApplied(
            lease,
            stale.commitOpId,
            'CANCELLED',
            'STALE_UPLOAD_PENDING_AFTER_TAKEOVER'
          );
          cancelledStaleIntents += 1;
        } else {
          hasCurrentEpochUploadPending = true;
        }
      }

      // Step 4: Drain all WAL_READY intents in strict (baseWorldRevision, sequence) order
      const readyIntents = await this.intentQueue.queryByStatus(worldId, 'WAL_READY');
      if (readyIntents.length > 0) {
        for (const intent of readyIntents) {
          if (intent.source === 'WAL_MULTIPART') {
            await this.multipartService.applyMultipartManifest(
              worldId,
              intent.walKey,
              lease,
              hooks?.multipartHooks
            );
            appliedManifests += 1;
          } else {
            await this.applySingleWalIntent(worldId, intent, lease, header.preset);
            appliedSingleOps += 1;
          }
        }
        // Re-evaluate full barrier after draining
        continue;
      }

      // M2: Avoid tight-looping 64 passes when non-drainable current-epoch UPLOAD_PENDING intents remain
      if (hasCurrentEpochUploadPending) {
        throw new WalTransientError(
          `Recovery paused in RECOVERING: active UPLOAD_PENDING intent(s) from current epoch ${lease.epoch} cannot be drained yet`
        );
      }

      // Step 5: Atomic transactional READY barrier
      await hooks?.onBeforeReadyTx?.();
      const readyOutcome = await this.txRunner.runProtectedTx(
        lease,
        {
          allowedWorldStates: ['RECOVERING'],
          requireRecoveryGen: true,
        },
        {
          readAndValidate: async (tx) => {
            const manifestSnap = await tx.get<ActiveManifestDoc>(FrontierPaths.activeManifest(worldId));
            return { manifestSnap };
          },
          stageWrites: (tx, ctx, worldSnap) => {
            const w = worldSnap.data()!;
            const serverReadMs = worldSnap.readTime.toMillis();

            if (w.worldState !== 'RECOVERING' || w.recoveryGeneration !== lease.recoveryGeneration) {
              return { opened: false as const, reason: 'STATE_OR_GEN_CHANGED' };
            }
            // M2: Explicitly reject QUARANTINED active_manifest even if header was out of sync
            if (ctx.manifestSnap.exists && ctx.manifestSnap.data()!.manifestState === 'QUARANTINED') {
              throw new WorldQuarantinedError(
                worldId,
                ctx.manifestSnap.data()!.quarantineReason ?? 'ACTIVE_MANIFEST_QUARANTINED'
              );
            }
            if (
              w.activeManifestId !== null ||
              (ctx.manifestSnap.exists &&
                (ctx.manifestSnap.data()!.manifestState === 'IN_PROGRESS' ||
                  ctx.manifestSnap.data()!.manifestState === 'PARTS_COMPLETED'))
            ) {
              return { opened: false as const, reason: 'ACTIVE_MANIFEST_PRESENT' };
            }
            if (w.pendingWalCount !== 0) {
              return { opened: false as const, reason: `PENDING_WAL_NONZERO(${w.pendingWalCount})` };
            }

            tx.update(FrontierPaths.worldHeader(worldId), {
              worldState: 'READY',
              readyAtEpoch: lease.epoch,
              minAcceptableWalEpoch: lease.epoch,
              leaseExpiresAtServerMs: serverReadMs + lease.activeTtlMs,
            });
            return { opened: true as const };
          },
        }
      );

      if (readyOutcome.status === 'COMMITTED' && readyOutcome.result.opened) {
        return {
          status: 'READY',
          leaseEpoch: lease.epoch,
          recoveryGeneration: lease.recoveryGeneration,
          appliedSingleOps,
          appliedManifests,
          fencedLateObjects,
          cancelledStaleIntents,
        };
      }
    }

    throw new Error(`RecoveryBarrierService exceeded max passes on world ${worldId}`);
  }

  /**
   * Applies a single WAL_READY intent atomically (verifies integrity -> floor -> ledger -> revision).
   *
   * C2 + A4:
   * - Transient storage/network errors (403/429/5xx/timeout) throw `WalTransientError`:
   *   ZERO quarantine moves, ZERO pendingWalCount decrements, world stays RECOVERING.
   * - Confirmed corruption (missing WAL object for WAL_READY, SHA-256 mismatch, corrupt gzip/JSON,
   *   cross-world payload or exceeded doc/size limits) atomically quarantines BOTH the world and
   *   the intent inside a protected transaction and throws `WorldQuarantinedError`.
   */
  async applySingleWalIntent(
    worldId: string,
    intent: WalIntentRecord,
    lease: ActiveLeaseHandle,
    worldPreset?: WorldPreset
  ): Promise<void> {
    let resolvedPreset = worldPreset;
    if (resolvedPreset === undefined) {
      const hSnap = await this.db.getDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(worldId));
      resolvedPreset = hSnap.exists ? hSnap.data()?.preset : undefined;
    }
    let rawObj;
    try {
      rawObj = await this.walStorage.getObject(intent.walKey);
    } catch (err) {
      if (isWalNotFoundError(err)) {
        const reason = `WAL_READY_OBJECT_MISSING:${intent.commitOpId}`;
        await this.quarantineWorldAndIntentAtomically(worldId, lease, intent.commitOpId, reason);
        throw new WorldQuarantinedError(worldId, reason);
      }
      // C2: Transient error -> NEVER move to quarantine, NEVER decrement pendingWalCount, NEVER open READY!
      throw new WalTransientError(
        `Transient WAL GET failure for intent ${intent.commitOpId} (${intent.walKey})`,
        extractHttpStatusCode(err),
        err
      );
    }

    let payload: FrontierPartPayload;
    const verifiedSha256 = rawObj.sha256;
    try {
      if (rawObj.body.byteLength > FRONTIER_WORLD_CONSTANTS.MAX_TX_PAYLOAD_BYTES) {
        throw new WalPayloadValidationError(
          `Single WAL compressed size ${rawObj.body.byteLength} exceeds MAX_TX_PAYLOAD_BYTES`
        );
      }
      if (intent.payloadSha256 && verifiedSha256 !== intent.payloadSha256) {
        throw new WalPayloadValidationError(
          `Single WAL SHA-256 mismatch (expected=${intent.payloadSha256}, actual=${verifiedSha256})`
        );
      }
      const rawDecoded = decodeGzipJson<unknown>(
        rawObj.body,
        verifiedSha256,
        FRONTIER_WORLD_CONSTANTS.MAX_TX_PAYLOAD_BYTES
      );
      payload = validateFrontierPartPayload(rawDecoded, {
        worldId,
        commitOpId: intent.commitOpId,
        manifestId: null,
        partIndex: null,
        partCount: null,
        baseWorldRevision: intent.baseWorldRevision,
        maxDocs: FRONTIER_WORLD_CONSTANTS.MAX_TX_DOCS,
        maxCompressedBytes: FRONTIER_WORLD_CONSTANTS.MAX_TX_PAYLOAD_BYTES,
        actualCompressedBytes: rawObj.body.byteLength,
        worldPreset: resolvedPreset,
      });
    } catch (err) {
      const reason = `WAL_PAYLOAD_OR_SHA_CORRUPT:${intent.commitOpId}:${err instanceof Error ? err.message : String(err)}`;
      await this.quarantineWorldAndIntentAtomically(worldId, lease, intent.commitOpId, reason);
      try {
        this.assertLocalLeaseFenced(lease, 'move_quarantine_corrupt_single');
        await this.moveObjectToPrefix(worldId, intent.walKey, intent.leaseEpoch, 'quarantine', 'WAL_CORRUPT');
      } catch {
        // World is already durably QUARANTINED in Firestore; preserve error propagation
      }
      throw new WorldQuarantinedError(worldId, reason);
    }

    const expectedOpMeta = {
      commitOpId: intent.commitOpId,
      manifestId: null,
      partIndex: null,
      partCount: null,
      payloadSha256: verifiedSha256,
      worldRevisionBefore: intent.baseWorldRevision,
      worldRevisionAfter: intent.baseWorldRevision + 1,
      currentLeaseEpoch: lease.epoch,
    };

    const txOutcome = await this.txRunner.runProtectedTx(
      lease,
      {
        allowedWorldStates: ['RECOVERING'],
        requireRecoveryGen: true,
      },
      {
        readAndValidate: async (tx) => {
          const appliedSnap = await tx.get<AppliedOpRecord>(
            FrontierPaths.appliedOp(worldId, intent.commitOpId)
          );
          const intentSnap = await tx.get<WalIntentRecord>(
            FrontierPaths.walOp(worldId, intent.commitOpId)
          );
          return { appliedSnap, intentSnap };
        },
        stageWrites: (tx, ctx, worldSnap) => {
          const w = worldSnap.data()!;
          const serverReadMs = worldSnap.readTime.toMillis();
          const stillCounted =
            ctx.intentSnap.exists &&
            (ctx.intentSnap.data()!.status === 'WAL_READY' ||
              ctx.intentSnap.data()!.status === 'UPLOAD_PENDING');

          // 1. Check ledger FIRST (never quarantine an already-applied op)
          if (ctx.appliedSnap.exists) {
            const check = FrontierLedger.validateMetadataMatch(ctx.appliedSnap.data()!, expectedOpMeta);
            if (!check.ok) {
              tx.update(FrontierPaths.worldHeader(worldId), {
                worldState: 'QUARANTINED',
                quarantineReason: `LEDGER_CONFLICT_${intent.commitOpId}:${check.reason}`,
              });
              if (ctx.intentSnap.exists) {
                tx.update(FrontierPaths.walOp(worldId, intent.commitOpId), {
                  status: 'QUARANTINED',
                  reason: check.reason,
                  updatedAtMs: serverReadMs,
                });
              }
              return { status: 'QUARANTINED' as const, reason: check.reason };
            }

            if (ctx.intentSnap.exists) {
              tx.update(FrontierPaths.walOp(worldId, intent.commitOpId), {
                status: 'APPLIED',
                updatedAtMs: serverReadMs,
              });
            }
            if (stillCounted) {
              tx.update(FrontierPaths.worldHeader(worldId), {
                pendingWalCount: Math.max(0, w.pendingWalCount - 1),
              });
            }
            return { status: 'ALREADY_APPLIED' as const };
          }

          // 2. Hard monotonic floor check (Layer 1 deduplication)
          if (FrontierLedger.isBelowIdempotencyFloor(intent.baseWorldRevision, w.idempotencyFloorRevision)) {
            if (ctx.intentSnap.exists) {
              tx.update(FrontierPaths.walOp(worldId, intent.commitOpId), {
                status: 'CANCELLED',
                reason: 'STALE_BELOW_IDEMPOTENCY_FLOOR',
                updatedAtMs: serverReadMs,
              });
            }
            if (stillCounted) {
              tx.update(FrontierPaths.worldHeader(worldId), {
                pendingWalCount: Math.max(0, w.pendingWalCount - 1),
              });
            }
            return { status: 'STALE_BELOW_FLOOR' as const };
          }

          // 3. Revision sequence check
          if (intent.baseWorldRevision !== w.worldRevision) {
            const reason = `SINGLE_WAL_REV_MISMATCH(intentBase=${intent.baseWorldRevision},worldRev=${w.worldRevision})`;
            if (ctx.intentSnap.exists) {
              tx.update(FrontierPaths.walOp(worldId, intent.commitOpId), {
                status: 'QUARANTINED',
                reason,
                updatedAtMs: serverReadMs,
              });
            }
            tx.update(FrontierPaths.worldHeader(worldId), {
              pendingWalCount: Math.max(0, w.pendingWalCount - (stillCounted ? 1 : 0)),
              worldState: 'QUARANTINED',
              quarantineReason: reason,
            });
            return { status: 'QUARANTINED' as const, reason };
          }

          // 4. Apply mutations + ledger + mark APPLIED + decrement pendingWalCount atomically
          for (const s of payload.sectorMutations) {
            tx.set(FrontierPaths.sector(worldId, s.sectorKey), s.data, { merge: true });
          }
          for (const p of payload.playerMutations) {
            tx.set(FrontierPaths.player(worldId, p.uid), p.data, { merge: true });
          }
          for (const c of payload.chunkMutations ?? []) {
            // C2: Authoritative full-document replacement matches LIVE flush semantics and
            // prevents Firestore recursive deep-merge from resurrecting deleted markers/attributes.
            tx.set(FrontierPaths.chunk(worldId, c.chunkKey), c.data, { merge: false });
          }

          const ledgerRecord = FrontierLedger.buildRecord({
            commitOpId: intent.commitOpId,
            manifestId: null,
            partIndex: null,
            partCount: null,
            payloadSha256: verifiedSha256,
            worldRevisionBefore: intent.baseWorldRevision,
            worldRevisionAfter: intent.baseWorldRevision + 1,
            leaseEpoch: lease.epoch,
            source: 'WAL_REPLAY',
            appliedAtReadTimeMs: serverReadMs,
            walKey: intent.walKey,
          });
          tx.create(
            FrontierPaths.appliedOp(worldId, intent.commitOpId),
            ledgerRecord as unknown as Record<string, unknown>
          );

          if (ctx.intentSnap.exists) {
            tx.update(FrontierPaths.walOp(worldId, intent.commitOpId), {
              status: 'APPLIED',
              updatedAtMs: serverReadMs,
            });
          }

          tx.update(FrontierPaths.worldHeader(worldId), {
            worldRevision: intent.baseWorldRevision + 1,
            lastCommitOpId: intent.commitOpId,
            pendingWalCount: Math.max(0, w.pendingWalCount - (stillCounted ? 1 : 0)),
            leaseExpiresAtServerMs: serverReadMs + lease.activeTtlMs,
          });

          return { status: 'APPLIED' as const };
        },
      },
      expectedOpMeta
    );

    if (txOutcome.status === 'COMMITTED' && txOutcome.result.status === 'QUARANTINED') {
      try {
        this.assertLocalLeaseFenced(lease, 'move_quarantine_tx_quarantined');
        await this.moveObjectToPrefix(
          worldId,
          intent.walKey,
          intent.leaseEpoch,
          'quarantine',
          txOutcome.result.reason
        );
      } catch {
        // REV4.1-F4: World is already durably QUARANTINED in Firestore; never mask WorldQuarantinedError
      }
      throw new WorldQuarantinedError(worldId, txOutcome.result.reason);
    }

    if (txOutcome.status === 'COMMITTED' && txOutcome.result.status === 'STALE_BELOW_FLOOR') {
      this.assertLocalLeaseFenced(lease, 'move_late_fenced_stale_below_floor');
      await this.moveObjectToPrefix(worldId, intent.walKey, intent.leaseEpoch, 'late_fenced');
      return;
    }

    // Confirmed applied (either fresh commit or reconciled already-applied) -> delete WAL object
    try {
      this.assertLocalLeaseFenced(lease, 'delete_applied_single_wal');
      await this.walStorage.deleteObject(intent.walKey);
    } catch {
      // WalLedgerReconciler will safely confirm deletion via HeadObject
    }
  }

  private parseKeyEpochAndRevFallback(key: string): {
    leaseEpoch: number;
    baseWorldRevision: number;
  } {
    const fileName = key.split('/').pop() ?? key;
    const match = /^e(\d+)_r(\d+)_/.exec(fileName);
    if (!match) {
      return { leaseEpoch: -1, baseWorldRevision: -1 };
    }
    return {
      leaseEpoch: Number(match[1]),
      baseWorldRevision: Number(match[2]),
    };
  }

  private extractFallbackIdFromKey(key: string): string {
    const fileName = key.split('/').pop() ?? key;
    return fileName
      .replace(/^e\d+_r\d+_/, '')
      .replace(/\.wal\.json\.gz$/, '')
      .replace(/\.manifest\.json$/, '');
  }

  private async quarantineWorldAndIntentAtomically(
    worldId: string,
    lease: ActiveLeaseHandle,
    commitOpId: string,
    reason: string
  ): Promise<void> {
    await this.txRunner.runProtectedTx(
      lease,
      {
        allowedWorldStates: ['RECOVERING', 'REPLAYING_MULTIPART'],
        requireRecoveryGen: true,
      },
      {
        readAndValidate: async (tx) => {
          const intentSnap = await tx.get<WalIntentRecord>(FrontierPaths.walOp(worldId, commitOpId));
          return { intentSnap };
        },
        stageWrites: (tx, ctx, worldSnap) => {
          const serverReadMs = worldSnap.readTime.toMillis();
          if (ctx.intentSnap.exists) {
            tx.update(FrontierPaths.walOp(worldId, commitOpId), {
              status: 'QUARANTINED',
              reason,
              updatedAtMs: serverReadMs,
            });
          }
          tx.update(FrontierPaths.worldHeader(worldId), {
            worldState: 'QUARANTINED',
            quarantineReason: reason,
          });
        },
      }
    );
  }

  private async moveObjectToPrefix(
    worldId: string,
    sourceKey: string,
    leaseEpoch: number,
    destType: 'quarantine' | 'late_fenced',
    reason = 'FENCED'
  ): Promise<void> {
    const fileName = sourceKey.split('/').pop() ?? 'unknown';
    const ts = this.clock.nowWallMs();
    const destKey =
      destType === 'quarantine'
        ? WalKeyBuilder.quarantine(worldId, ts, reason, fileName)
        : WalKeyBuilder.lateFenced(worldId, ts, leaseEpoch, fileName);
    await this.walStorage.copyObject(sourceKey, destKey);
    const copied = await this.walStorage.headObject(destKey);
    if (copied.status === 'EXISTS') {
      await this.walStorage.deleteObject(sourceKey);
    }
  }
}
