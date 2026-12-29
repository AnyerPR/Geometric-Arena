import {
  FRONTIER_WORLD_CONSTANTS,
  FatalNoProgressError,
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
  type ExternalManifestPartEntry,
  type FrontierPartPayload,
  type FrontierWorldHeader,
  type IFirestoreDatabase,
  type ITransaction,
  type MonotonicClock,
  type WalIntentRecord,
  type WalSpillMode,
  type WorldPreset,
} from '../types.ts';
import { FrontierLedger } from './FrontierLedger.ts';
import { FrontierTransactionRunner } from './FrontierTransactionRunner.ts';
import {
  WalKeyBuilder,
  computeSha256Hex,
  decodeGzipJson,
  encodeGzipJson,
  extractHttpStatusCode,
  isValidMultipartPartKey,
  isWalNotFoundError,
  validateFrontierPartPayload,
  type IWalStorageClient,
} from './WalStorageClient.ts';

/**
 * Rev2.9 Immutable preloaded part bundle verified inside the Firestore transaction
 * before staging ANY mutation (eliminates external-read vs in-tx index race).
 */
export interface LoadedPartBundle {
  readonly manifestId: string;
  readonly manifestSha256: string;
  readonly partIndex: number;
  readonly partCount: number;
  readonly partSha256: string;
  readonly expectedWorldRevisionBefore: number;
  readonly payload: FrontierPartPayload;
}

export interface MultipartRecoveryHooks {
  onBeforePartTx?: (partIndex: number, loadedPart: LoadedPartBundle) => Promise<void> | void;
  onAfterPartCommitted?: (partIndex: number) => Promise<void> | void;
  onBeforeFinalizeTx?: () => Promise<void> | void;
}

const MAX_RELOADS_PER_MANIFEST = 3;

export function computeCanonicalManifestSha256(
  manifest: Omit<ExternalManifestFile, 'manifestSha256'>
): string {
  return computeSha256Hex(JSON.stringify(manifest));
}

function stagePayloadMutations(tx: ITransaction, worldId: string, payload: FrontierPartPayload): void {
  for (const s of payload.sectorMutations) {
    tx.set(FrontierPaths.sector(worldId, s.sectorKey), s.data, { merge: true });
  }
  for (const p of payload.playerMutations) {
    tx.set(FrontierPaths.player(worldId, p.uid), p.data, { merge: true });
  }
  if (payload.chunkMutations) {
    for (const c of payload.chunkMutations) {
      // C2: Authoritative full-document replacement matches LIVE flush semantics and
      // prevents Firestore recursive deep-merge from resurrecting deleted markers/attributes.
      tx.set(FrontierPaths.chunk(worldId, c.chunkKey), c.data, { merge: false });
    }
  }
}

/**
 * MultipartRecoveryService (Rev2.8 + Rev2.9).
 *
 * Guarantees:
 * - Zero infinite loops: every iteration either advances `nextPartIndex` atomically (apply or
 *   5-proof reconciliation), reloads a stale preloaded part (<= 3 times), finalizes, or quarantines.
 * - Zero external I/O inside Firestore transactions.
 * - All Firestore reads strictly precede writes inside every transaction.
 * - No `partKeys[]` array stored in `system/active_manifest` (fixed <= 1.2 KiB doc, max 16 parts).
 * - `finalizeManifestToRecoveringTx` ALWAYS leaves `worldState = 'RECOVERING'` so the
 *   transactional RecoveryBarrierService owns the READY transition.
 */
export class MultipartRecoveryService {
  private readonly db: IFirestoreDatabase;
  private readonly txRunner: FrontierTransactionRunner;
  private readonly walStorage: IWalStorageClient;
  private readonly clock: MonotonicClock;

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

  /**
   * Helper for uploading parts first and the atomic manifest barrier LAST.
   */
  async uploadMultipartManifest(params: {
    worldId: string;
    manifestId: string;
    leaseEpoch: number;
    baseWorldRevision: number;
    spillMode: WalSpillMode;
    parts: FrontierPartPayload[];
  }): Promise<{ manifestWalKey: string; manifest: ExternalManifestFile }> {
    if (
      params.parts.length < 2 ||
      params.parts.length > FRONTIER_WORLD_CONSTANTS.MAX_PARTS_PER_MANIFEST
    ) {
      throw new Error(
        `Invalid multipart part count ${params.parts.length} (must be 2..${FRONTIER_WORLD_CONSTANTS.MAX_PARTS_PER_MANIFEST})`
      );
    }

    const partEntries: ExternalManifestPartEntry[] = [];
    for (let i = 0; i < params.parts.length; i++) {
      const partPayload = params.parts[i];
      const totalDocs =
        partPayload.sectorMutations.length +
        partPayload.playerMutations.length +
        (partPayload.chunkMutations?.length ?? 0);
      if (totalDocs > FRONTIER_WORLD_CONSTANTS.MAX_PART_DOCS) {
        throw new Error(`Part ${i} exceeds MAX_PART_DOCS (${totalDocs} > ${FRONTIER_WORLD_CONSTANTS.MAX_PART_DOCS})`);
      }
      const { compressed, sha256 } = encodeGzipJson(partPayload);
      if (compressed.byteLength > FRONTIER_WORLD_CONSTANTS.MAX_PART_BYTES) {
        throw new Error(`Part ${i} exceeds MAX_PART_BYTES (${compressed.byteLength})`);
      }
      const key = WalKeyBuilder.manifestPart(params.worldId, params.manifestId, i);
      await this.walStorage.putObject(key, compressed, 'application/gzip', {
        commitOpId: FrontierPaths.multipartPartOpId(params.manifestId, i),
        worldId: params.worldId,
        leaseEpoch: String(params.leaseEpoch),
        baseWorldRevision: String(params.baseWorldRevision + i),
        payloadSha256: sha256,
        spillMode: params.spillMode,
      });
      partEntries.push({
        partIndex: i,
        key,
        sha256,
        bytes: compressed.byteLength,
      });
    }

    const bodyWithoutHash: Omit<ExternalManifestFile, 'manifestSha256'> = {
      manifestId: params.manifestId,
      worldId: params.worldId,
      leaseEpoch: params.leaseEpoch,
      baseWorldRevision: params.baseWorldRevision,
      partCount: params.parts.length,
      parts: partEntries,
      spillMode: params.spillMode,
    };
    const manifestSha256 = computeCanonicalManifestSha256(bodyWithoutHash);
    const manifest: ExternalManifestFile = {
      ...bodyWithoutHash,
      manifestSha256,
    };

    const manifestWalKey = WalKeyBuilder.manifestPending(
      params.worldId,
      params.leaseEpoch,
      params.baseWorldRevision,
      params.manifestId
    );
    const manifestBuf = Buffer.from(JSON.stringify(manifest), 'utf8');
    await this.walStorage.putObject(manifestWalKey, manifestBuf, 'application/json', {
      commitOpId: params.manifestId,
      worldId: params.worldId,
      leaseEpoch: String(params.leaseEpoch),
      baseWorldRevision: String(params.baseWorldRevision),
      payloadSha256: manifestSha256,
      spillMode: params.spillMode,
    });

    return { manifestWalKey, manifest };
  }

  async resumeInterruptedManifestIfAny(
    worldId: string,
    lease: ActiveLeaseHandle,
    hooks?: MultipartRecoveryHooks
  ): Promise<{ resumed: boolean }> {
    const snap = await this.db.getDoc<ActiveManifestDoc>(FrontierPaths.activeManifest(worldId));
    if (!snap.exists) return { resumed: false };
    const ctrl = snap.data()!;
    if (ctrl.manifestState === 'FINALIZED') return { resumed: false };
    if (ctrl.manifestState === 'QUARANTINED') {
      throw new WorldQuarantinedError(worldId, ctrl.quarantineReason ?? 'MANIFEST_QUARANTINED');
    }
    await this.applyMultipartManifest(worldId, ctrl.manifestWalKey, lease, hooks);
    return { resumed: true };
  }

  async applyMultipartManifest(
    worldId: string,
    manifestWalKey: string,
    lease: ActiveLeaseHandle,
    hooks?: MultipartRecoveryHooks
  ): Promise<{ finalized: true; manifestId: string; expectedWorldRevision: number }> {
    // 1. Download & verify external manifest + HEAD-check all parts BEFORE touching Firestore.
    // B2: Avoid downloading all N parts twice (verify existence & byte cap via HEAD here,
    // then download + verify SHA-256 + decode + validate each part ONCE in loadVerifiedPartBundle).
    // A2: Transient ACCESS_OR_NETWORK_ERROR fails transiently without quarantining the world.
    const worldHeaderSnap = await this.db.getDoc<FrontierWorldHeader>(
      FrontierPaths.worldHeader(worldId)
    );
    const worldPreset: WorldPreset | undefined = worldHeaderSnap.exists
      ? worldHeaderSnap.data()?.preset
      : undefined;

    const manifest = await this.downloadAndVerifyExternalManifest(worldId, manifestWalKey, lease);
    const sha256HexRe = /^[a-f0-9]{64}$/i;
    for (let i = 0; i < manifest.partCount; i++) {
      const partMeta = manifest.parts[i];
      if (!partMeta || partMeta.partIndex !== i) {
        await this.quarantineWorldAndManifest(worldId, manifest.manifestId, manifestWalKey, manifest.manifestSha256, `INVALID_PART_ORDER_${i}`, lease);
        throw new WorldQuarantinedError(worldId, `INVALID_PART_ORDER_${i}`);
      }
      // REV4.1-F2: Strictly confine every part key to `parts/{worldId}/{manifestId}/` and require valid SHA-256 hex
      if (!isValidMultipartPartKey(worldId, manifest.manifestId, partMeta.key)) {
        const reason = `INVALID_PART_KEY_SCOPE_${i}:${String(partMeta.key)}`;
        await this.quarantineWorldAndManifest(worldId, manifest.manifestId, manifestWalKey, manifest.manifestSha256, reason, lease);
        throw new WorldQuarantinedError(worldId, reason);
      }
      if (typeof partMeta.sha256 !== 'string' || !sha256HexRe.test(partMeta.sha256)) {
        const reason = `INVALID_PART_SHA256_FORMAT_${i}`;
        await this.quarantineWorldAndManifest(worldId, manifest.manifestId, manifestWalKey, manifest.manifestSha256, reason, lease);
        throw new WorldQuarantinedError(worldId, reason);
      }
      const head = await this.walStorage.headObject(partMeta.key);
      if (head.status === 'ACCESS_OR_NETWORK_ERROR') {
        throw new WalTransientError(
          `Transient HEAD failure checking multipart part ${i} (${partMeta.key})`,
          head.statusCode,
          head.error
        );
      }
      if (head.status === 'NOT_FOUND') {
        await this.quarantineWorldAndManifest(worldId, manifest.manifestId, manifestWalKey, manifest.manifestSha256, `MISSING_PART_${i}`, lease);
        throw new WorldQuarantinedError(worldId, `MISSING_PART_${i}`);
      }
      if (head.sizeBytes > FRONTIER_WORLD_CONSTANTS.MAX_PART_BYTES) {
        await this.quarantineWorldAndManifest(worldId, manifest.manifestId, manifestWalKey, manifest.manifestSha256, `PART_EXCEEDS_MAX_BYTES_${i}`, lease);
        throw new WorldQuarantinedError(worldId, `PART_EXCEEDS_MAX_BYTES_${i}`);
      }
    }

    // 2. Bounded loop over parts (mathematically impossible to loop infinitely)
    let prevObservedIdx = -1;
    let reloadCount = 0;
    let forceIdxHint: number | null = null;
    let reachedFinalizableState = false;

    for (let iter = 0; iter <= manifest.partCount + MAX_RELOADS_PER_MANIFEST; iter++) {
      const preCtrlSnap = await this.db.getDoc<ActiveManifestDoc>(FrontierPaths.activeManifest(worldId));
      if (preCtrlSnap.exists) {
        const preCtrl = preCtrlSnap.data()!;
        if (preCtrl.manifestState === 'QUARANTINED') {
          throw new WorldQuarantinedError(worldId, preCtrl.quarantineReason ?? 'MANIFEST_QUARANTINED');
        }
        if (preCtrl.manifestState === 'FINALIZED' && preCtrl.activeManifestId === manifest.manifestId) {
          reachedFinalizableState = true;
          break;
        }
      }

      const idxHint =
        forceIdxHint !== null
          ? forceIdxHint
          : preCtrlSnap.exists && preCtrlSnap.data()!.activeManifestId === manifest.manifestId
            ? preCtrlSnap.data()!.nextPartIndex
            : 0;
      forceIdxHint = null;

      let loadedPart: LoadedPartBundle | null = null;
      if (idxHint < manifest.partCount) {
        loadedPart = await this.loadVerifiedPartBundle(
          worldId,
          manifest,
          manifestWalKey,
          idxHint,
          lease,
          worldPreset
        );
        await hooks?.onBeforePartTx?.(idxHint, loadedPart);
      }

      const txOutcome = await this.txRunner.runProtectedTx(
        lease,
        {
          allowedWorldStates: ['RECOVERING', 'REPLAYING_MULTIPART'],
          requireRecoveryGen: true,
        },
        {
          readAndValidate: async (tx, worldSnap) => {
            const manifestSnap = await tx.get<ActiveManifestDoc>(FrontierPaths.activeManifest(worldId));
            const w = worldSnap.data()!;

            if (w.worldState === 'QUARANTINED') {
              throw new WorldQuarantinedError(worldId, w.quarantineReason ?? 'WORLD_QUARANTINED');
            }

            if (manifestSnap.exists) {
              const ctrl = manifestSnap.data()!;
              if (ctrl.manifestState === 'QUARANTINED') {
                throw new WorldQuarantinedError(worldId, ctrl.quarantineReason ?? 'MANIFEST_QUARANTINED');
              }
              if (ctrl.activeManifestId === manifest.manifestId && ctrl.manifestState === 'FINALIZED') {
                return { mode: 'ALREADY_FINALIZED' as const, manifestSnap, idx: manifest.partCount };
              }
              if (
                ctrl.activeManifestId !== manifest.manifestId &&
                (ctrl.manifestState === 'IN_PROGRESS' || ctrl.manifestState === 'PARTS_COMPLETED')
              ) {
                return { mode: 'CONFLICTING_MANIFEST' as const, manifestSnap, idx: 0 };
              }
              if (
                ctrl.activeManifestId === manifest.manifestId &&
                (ctrl.manifestSha256 !== manifest.manifestSha256 || ctrl.partCount !== manifest.partCount)
              ) {
                return { mode: 'MANIFEST_METADATA_CORRUPT' as const, manifestSnap, idx: ctrl.nextPartIndex };
              }
            } else if (w.activeManifestId !== null && w.activeManifestId !== manifest.manifestId) {
              return { mode: 'CONFLICTING_MANIFEST' as const, manifestSnap, idx: 0 };
            }

            const idx =
              manifestSnap.exists && manifestSnap.data()!.activeManifestId === manifest.manifestId
                ? manifestSnap.data()!.nextPartIndex
                : 0;

            if (idx === manifest.partCount) {
              return { mode: 'READY_TO_FINALIZE' as const, manifestSnap, idx };
            }

            // Rev2.9: Verify preloaded part matches EXACTLY the index read inside transaction
            if (
              !loadedPart ||
              loadedPart.manifestId !== manifest.manifestId ||
              loadedPart.partIndex !== idx ||
              loadedPart.partCount !== manifest.partCount ||
              loadedPart.manifestSha256 !== manifest.manifestSha256 ||
              loadedPart.partSha256 !== manifest.parts[idx].sha256
            ) {
              return { mode: 'STALE_PRELOADED_PART' as const, manifestSnap, idx };
            }

            const opId = FrontierPaths.multipartPartOpId(manifest.manifestId, idx);
            const nextOpId =
              idx + 1 < manifest.partCount
                ? FrontierPaths.multipartPartOpId(manifest.manifestId, idx + 1)
                : null;

            const opSnap = await tx.get<AppliedOpRecord>(FrontierPaths.appliedOp(worldId, opId));
            const nextOpSnap = nextOpId
              ? await tx.get<AppliedOpRecord>(FrontierPaths.appliedOp(worldId, nextOpId))
              : null;

            // If ledger already exists for `idx`, read all prior parts 0..idx-1 BEFORE writing
            const priorPaths: string[] = [];
            if (opSnap.exists && idx > 0) {
              for (let j = 0; j < idx; j++) {
                priorPaths.push(
                  FrontierPaths.appliedOp(worldId, FrontierPaths.multipartPartOpId(manifest.manifestId, j))
                );
              }
            }
            const priorSnaps =
              priorPaths.length > 0 ? await tx.getAll<AppliedOpRecord>(...priorPaths) : [];

            return {
              mode: 'PROCESS_PART' as const,
              manifestSnap,
              idx,
              opId,
              opSnap,
              nextOpSnap,
              priorSnaps,
              loadedPart,
            };
          },
          stageWrites: (tx, ctx, worldSnap) => {
            if (ctx.mode === 'ALREADY_FINALIZED') {
              return { status: 'ALREADY_FINALIZED' as const, nextPartIndex: manifest.partCount };
            }
            if (ctx.mode === 'READY_TO_FINALIZE') {
              return { status: 'READY_TO_FINALIZE' as const, nextPartIndex: manifest.partCount };
            }
            if (ctx.mode === 'STALE_PRELOADED_PART') {
              // Zero writes staged; caller discards stale payload and reloads ctx.idx
              return { status: 'STALE_PRELOADED_PART' as const, nextPartIndex: ctx.idx };
            }
            if (ctx.mode === 'CONFLICTING_MANIFEST' || ctx.mode === 'MANIFEST_METADATA_CORRUPT') {
              const reason = `${ctx.mode}_AT_${ctx.idx}`;
              tx.update(FrontierPaths.worldHeader(worldId), {
                worldState: 'QUARANTINED',
                quarantineReason: reason,
              });
              tx.set(
                FrontierPaths.activeManifest(worldId),
                {
                  activeManifestId: manifest.manifestId,
                  manifestWalKey,
                  manifestSha256: manifest.manifestSha256,
                  manifestState: 'QUARANTINED',
                  quarantineReason: reason,
                },
                { merge: true }
              );
              return { status: 'QUARANTINED' as const, nextPartIndex: ctx.idx, reason };
            }

            const w = worldSnap.data()!;
            const serverReadMs = worldSnap.readTime.toMillis();
            const idx = ctx.idx;
            const partMeta = manifest.parts[idx];

            // RAMA A: applied_ops already exists for `idx` -> 5-proof atomic reconciliation OR QUARANTINED
            if (ctx.opSnap.exists) {
              const op = ctx.opSnap.data()!;
              const expectedMeta = {
                commitOpId: ctx.opId,
                manifestId: manifest.manifestId,
                partIndex: idx,
                partCount: manifest.partCount,
                payloadSha256: partMeta.sha256,
                worldRevisionBefore: manifest.baseWorldRevision + idx,
                worldRevisionAfter: manifest.baseWorldRevision + idx + 1,
                currentLeaseEpoch: lease.epoch,
              };
              const metaCheck = FrontierLedger.validateMetadataMatch(op, expectedMeta);
              const worldRevMatches = w.worldRevision === manifest.baseWorldRevision + idx + 1;
              const noFutureSkip = ctx.nextOpSnap === null || !ctx.nextOpSnap.exists;
              const priorSequentialOk = ctx.priorSnaps.every((ps, j) => {
                if (!ps.exists) return false;
                const pd = ps.data()!;
                return (
                  pd.manifestId === manifest.manifestId &&
                  pd.partIndex === j &&
                  pd.partCount === manifest.partCount &&
                  pd.payloadSha256 === manifest.parts[j].sha256 &&
                  pd.worldRevisionBefore === manifest.baseWorldRevision + j &&
                  pd.worldRevisionAfter === manifest.baseWorldRevision + j + 1 &&
                  pd.applicationResult === 'APPLIED_OK'
                );
              });

              if (!metaCheck.ok || !worldRevMatches || !noFutureSkip || !priorSequentialOk) {
                const reason = `RECONCILE_PROOF_FAILED_PART_${idx}:${!metaCheck.ok ? metaCheck.reason : !worldRevMatches ? `worldRev=${w.worldRevision}` : !noFutureSkip ? 'FUTURE_PART_EXISTS' : 'PRIOR_PART_MISSING'}`;
                tx.update(FrontierPaths.worldHeader(worldId), {
                  worldState: 'QUARANTINED',
                  quarantineReason: reason,
                });
                tx.set(
                  FrontierPaths.activeManifest(worldId),
                  {
                    activeManifestId: manifest.manifestId,
                    manifestWalKey,
                    manifestSha256: manifest.manifestSha256,
                    manifestState: 'QUARANTINED',
                    quarantineReason: reason,
                  },
                  { merge: true }
                );
                return { status: 'QUARANTINED' as const, nextPartIndex: idx, reason };
              }

              // Atomic pointer repair WITHOUT re-applying mutations
              const repairedNextIdx = idx + 1;
              const repairedState =
                repairedNextIdx === manifest.partCount ? 'PARTS_COMPLETED' : 'IN_PROGRESS';
              const repairedDoc: ActiveManifestDoc = {
                activeManifestId: manifest.manifestId,
                manifestWalKey,
                manifestSha256: manifest.manifestSha256,
                manifestState: repairedState,
                partCount: manifest.partCount,
                baseWorldRevision: manifest.baseWorldRevision,
                expectedWorldRevision: manifest.baseWorldRevision + manifest.partCount,
                nextPartIndex: repairedNextIdx,
                lastAppliedPartIndex: idx,
                startedAtReadTimeMs:
                  ctx.manifestSnap.exists &&
                  ctx.manifestSnap.data()!.activeManifestId === manifest.manifestId
                    ? ctx.manifestSnap.data()!.startedAtReadTimeMs
                    : serverReadMs,
                completedAtMs: null,
                quarantineReason: null,
              };
              tx.set(
                FrontierPaths.activeManifest(worldId),
                repairedDoc as unknown as Record<string, unknown>
              );
              tx.update(FrontierPaths.worldHeader(worldId), {
                worldState: 'REPLAYING_MULTIPART',
                activeManifestId: manifest.manifestId,
                leaseExpiresAtServerMs: serverReadMs + lease.activeTtlMs,
              });
              return {
                status: 'RECONCILED_ADVANCE' as const,
                nextPartIndex: repairedNextIdx,
                newState: repairedState,
              };
            }

            // RAMA B: Future part exists without current part OR revision mismatch -> QUARANTINED
            if (
              (ctx.nextOpSnap !== null && ctx.nextOpSnap.exists) ||
              w.worldRevision !== ctx.loadedPart.expectedWorldRevisionBefore
            ) {
              const reason =
                ctx.nextOpSnap !== null && ctx.nextOpSnap.exists
                  ? `OUT_OF_ORDER_FUTURE_PART_${idx + 1}`
                  : `REV_MISMATCH_PART_${idx}(actual=${w.worldRevision},expected=${ctx.loadedPart.expectedWorldRevisionBefore})`;
              tx.update(FrontierPaths.worldHeader(worldId), {
                worldState: 'QUARANTINED',
                quarantineReason: reason,
              });
              tx.set(
                FrontierPaths.activeManifest(worldId),
                {
                  activeManifestId: manifest.manifestId,
                  manifestWalKey,
                  manifestSha256: manifest.manifestSha256,
                  manifestState: 'QUARANTINED',
                  quarantineReason: reason,
                },
                { merge: true }
              );
              return { status: 'QUARANTINED' as const, nextPartIndex: idx, reason };
            }

            // RAMA C: Atomic part application + applied_ops creation + nextPartIndex advance
            stagePayloadMutations(tx, worldId, ctx.loadedPart.payload);

            const ledgerRecord = FrontierLedger.buildRecord({
              commitOpId: ctx.opId,
              manifestId: manifest.manifestId,
              partIndex: idx,
              partCount: manifest.partCount,
              payloadSha256: partMeta.sha256,
              worldRevisionBefore: manifest.baseWorldRevision + idx,
              worldRevisionAfter: manifest.baseWorldRevision + idx + 1,
              leaseEpoch: lease.epoch,
              source: 'MULTIPART_PART',
              appliedAtReadTimeMs: serverReadMs,
              walKey: partMeta.key,
            });
            tx.create(
              FrontierPaths.appliedOp(worldId, ctx.opId),
              ledgerRecord as unknown as Record<string, unknown>
            );

            const nextPartIndex = idx + 1;
            const newState = nextPartIndex === manifest.partCount ? 'PARTS_COMPLETED' : 'IN_PROGRESS';
            const manifestDoc: ActiveManifestDoc = {
              activeManifestId: manifest.manifestId,
              manifestWalKey,
              manifestSha256: manifest.manifestSha256,
              manifestState: newState,
              partCount: manifest.partCount,
              baseWorldRevision: manifest.baseWorldRevision,
              expectedWorldRevision: manifest.baseWorldRevision + manifest.partCount,
              nextPartIndex,
              lastAppliedPartIndex: idx,
              startedAtReadTimeMs:
                idx === 0 || !ctx.manifestSnap.exists
                  ? serverReadMs
                  : ctx.manifestSnap.data()!.startedAtReadTimeMs,
              completedAtMs: null,
              quarantineReason: null,
            };
            tx.set(
              FrontierPaths.activeManifest(worldId),
              manifestDoc as unknown as Record<string, unknown>
            );
            tx.update(FrontierPaths.worldHeader(worldId), {
              worldState: 'REPLAYING_MULTIPART',
              activeManifestId: manifest.manifestId,
              worldRevision: manifest.baseWorldRevision + nextPartIndex,
              lastCommitOpId: ctx.opId,
              leaseExpiresAtServerMs: serverReadMs + lease.activeTtlMs,
            });
            return { status: 'APPLIED' as const, nextPartIndex, newState };
          },
        },
        loadedPart
          ? {
              commitOpId: FrontierPaths.multipartPartOpId(manifest.manifestId, loadedPart.partIndex),
              manifestId: manifest.manifestId,
              partIndex: loadedPart.partIndex,
              partCount: manifest.partCount,
              payloadSha256: loadedPart.partSha256,
              worldRevisionBefore: loadedPart.expectedWorldRevisionBefore,
              worldRevisionAfter: loadedPart.expectedWorldRevisionBefore + 1,
              currentLeaseEpoch: lease.epoch,
            }
          : undefined
      );

      if (txOutcome.status === 'RECONCILED_ALREADY_APPLIED') {
        // Post-commit ambiguous response was reconciled via applied_ops; next iteration verifies pointer
        if (loadedPart) {
          await hooks?.onAfterPartCommitted?.(loadedPart.partIndex);
        }
        continue;
      }

      const res = txOutcome.result;
      if (res.status === 'QUARANTINED') {
        throw new WorldQuarantinedError(worldId, res.reason);
      }
      if (res.status === 'STALE_PRELOADED_PART') {
        reloadCount += 1;
        if (reloadCount > MAX_RELOADS_PER_MANIFEST) {
          throw new FatalNoProgressError(worldId, res.nextPartIndex);
        }
        forceIdxHint = res.nextPartIndex;
        continue;
      }
      if (res.status === 'ALREADY_FINALIZED' || res.status === 'READY_TO_FINALIZE') {
        reachedFinalizableState = true;
        break;
      }

      // Hard anti-loop assertion: nextPartIndex MUST strictly advance
      if (res.nextPartIndex <= prevObservedIdx) {
        throw new FatalNoProgressError(worldId, res.nextPartIndex);
      }
      prevObservedIdx = res.nextPartIndex;

      if (loadedPart) {
        await hooks?.onAfterPartCommitted?.(loadedPart.partIndex);
      }

      if (res.newState === 'PARTS_COMPLETED') {
        reachedFinalizableState = true;
        break;
      }
    }

    // C3: Never proceed to finalization or R2 cleanup if loop ended without reaching finalizable state
    if (!reachedFinalizableState) {
      throw new FatalNoProgressError(worldId, prevObservedIdx);
    }

    // 3. Atomic durable finalization (ALWAYS returns worldState to 'RECOVERING', NEVER 'READY')
    await hooks?.onBeforeFinalizeTx?.();
    await this.finalizeManifestToRecoveringTx(worldId, manifest, manifestWalKey, lease);

    // 4. Ordered cleanup in R2/GCS ONLY after durable finalization succeeded: manifest barrier FIRST, then parts
    await this.deleteManifestThenParts(manifestWalKey, manifest.parts, lease);

    return {
      finalized: true,
      manifestId: manifest.manifestId,
      expectedWorldRevision: manifest.baseWorldRevision + manifest.partCount,
    };
  }

  async finalizeManifestToRecoveringTx(
    worldId: string,
    manifest: ExternalManifestFile,
    manifestWalKey: string,
    lease: ActiveLeaseHandle
  ): Promise<void> {
    const finalOpId = FrontierPaths.multipartFinalOpId(manifest.manifestId);
    const expectedRev = manifest.baseWorldRevision + manifest.partCount;
    const expectedFinalOpMeta = {
      commitOpId: finalOpId,
      manifestId: manifest.manifestId,
      partIndex: manifest.partCount,
      partCount: manifest.partCount,
      payloadSha256: manifest.manifestSha256,
      worldRevisionBefore: expectedRev,
      worldRevisionAfter: expectedRev,
      currentLeaseEpoch: lease.epoch,
    };

    const outcome = await this.txRunner.runProtectedTx(
      lease,
      {
        allowedWorldStates: ['RECOVERING', 'REPLAYING_MULTIPART'],
        requireRecoveryGen: true,
      },
      {
        readAndValidate: async (tx) => {
          const manifestSnap = await tx.get<ActiveManifestDoc>(FrontierPaths.activeManifest(worldId));
          const walIntentSnap = await tx.get<WalIntentRecord>(
            FrontierPaths.walOp(worldId, manifest.manifestId)
          );
          const finalOpSnap = await tx.get<AppliedOpRecord>(
            FrontierPaths.appliedOp(worldId, finalOpId)
          );
          return { manifestSnap, walIntentSnap, finalOpSnap };
        },
        stageWrites: (tx, ctx, worldSnap) => {
          const w = worldSnap.data()!;
          const serverReadMs = worldSnap.readTime.toMillis();

          if (
            ctx.manifestSnap.exists &&
            ctx.manifestSnap.data()!.activeManifestId === manifest.manifestId &&
            ctx.manifestSnap.data()!.manifestState === 'FINALIZED'
          ) {
            return { alreadyFinalized: true };
          }

          if (!ctx.manifestSnap.exists) {
            throw new WorldQuarantinedError(worldId, 'FINALIZE_WITHOUT_ACTIVE_MANIFEST');
          }
          const ctrl = ctx.manifestSnap.data()!;
          if (
            ctrl.activeManifestId !== manifest.manifestId ||
            ctrl.manifestState !== 'PARTS_COMPLETED' ||
            ctrl.nextPartIndex !== manifest.partCount ||
            w.worldRevision !== expectedRev
          ) {
            const reason = `FINALIZE_PRECONDITION_FAILED(state=${ctrl.manifestState},next=${ctrl.nextPartIndex}/${manifest.partCount},rev=${w.worldRevision}/${expectedRev})`;
            tx.update(FrontierPaths.worldHeader(worldId), {
              worldState: 'QUARANTINED',
              quarantineReason: reason,
            });
            tx.update(FrontierPaths.activeManifest(worldId), {
              manifestState: 'QUARANTINED',
              quarantineReason: reason,
            });
            return { quarantined: true, reason };
          }

          if (!ctx.finalOpSnap.exists) {
            const finalRecord = FrontierLedger.buildRecord({
              commitOpId: finalOpId,
              manifestId: manifest.manifestId,
              partIndex: manifest.partCount,
              partCount: manifest.partCount,
              payloadSha256: manifest.manifestSha256,
              worldRevisionBefore: expectedRev,
              worldRevisionAfter: expectedRev,
              leaseEpoch: lease.epoch,
              source: 'MULTIPART_FINAL',
              appliedAtReadTimeMs: serverReadMs,
              walKey: manifestWalKey,
            });
            tx.create(
              FrontierPaths.appliedOp(worldId, finalOpId),
              finalRecord as unknown as Record<string, unknown>
            );
          }

          tx.update(FrontierPaths.activeManifest(worldId), {
            manifestState: 'FINALIZED',
            completedAtMs: serverReadMs,
          });

          let pendingDelta = 0;
          if (ctx.walIntentSnap.exists) {
            const intent = ctx.walIntentSnap.data()!;
            if (intent.status === 'WAL_READY' || intent.status === 'UPLOAD_PENDING') {
              pendingDelta = -1;
            }
            tx.update(FrontierPaths.walOp(worldId, manifest.manifestId), {
              status: 'APPLIED',
              updatedAtMs: serverReadMs,
            });
          }

          // ALWAYS leaves worldState = 'RECOVERING' (RecoveryBarrierService decides READY)
          tx.update(FrontierPaths.worldHeader(worldId), {
            activeManifestId: null,
            worldState: 'RECOVERING',
            pendingWalCount: Math.max(0, w.pendingWalCount + pendingDelta),
            leaseExpiresAtServerMs: serverReadMs + lease.activeTtlMs,
          });

          return { finalized: true as const };
        },
      },
      expectedFinalOpMeta
    );

    // C3: Explicitly inspect finalization outcome — if quarantined, throw immediately
    // so callers NEVER delete manifest/parts from R2 or return finalized: true!
    if (outcome.status === 'COMMITTED' && 'quarantined' in outcome.result && outcome.result.quarantined) {
      throw new WorldQuarantinedError(worldId, outcome.result.reason);
    }
  }

  private async downloadAndVerifyExternalManifest(
    worldId: string,
    manifestWalKey: string,
    lease: ActiveLeaseHandle
  ): Promise<ExternalManifestFile> {
    // A2: Separate storage transport errors (transient -> do NOT quarantine) from
    // confirmed NOT_FOUND or JSON/schema/SHA corruption (real corruption -> QUARANTINED).
    let rawBody: Buffer;
    try {
      const obj = await this.walStorage.getObject(manifestWalKey);
      rawBody = obj.body;
    } catch (err) {
      if (isWalNotFoundError(err)) {
        await this.quarantineWorldAndManifest(
          worldId,
          'UNKNOWN',
          manifestWalKey,
          '',
          'MANIFEST_NOT_FOUND',
          lease
        );
        throw new WorldQuarantinedError(worldId, 'MANIFEST_NOT_FOUND');
      }
      throw new WalTransientError(
        `Transient WAL GET failure downloading manifest ${manifestWalKey}`,
        extractHttpStatusCode(err),
        err
      );
    }

    let manifest: ExternalManifestFile;
    try {
      manifest = JSON.parse(rawBody.toString('utf8')) as ExternalManifestFile;
    } catch {
      await this.quarantineWorldAndManifest(
        worldId,
        'UNKNOWN',
        manifestWalKey,
        '',
        'MANIFEST_JSON_CORRUPT',
        lease
      );
      throw new WorldQuarantinedError(worldId, 'MANIFEST_JSON_CORRUPT');
    }

    if (
      !manifest ||
      typeof manifest !== 'object' ||
      !Array.isArray(manifest.parts) ||
      typeof manifest.manifestSha256 !== 'string'
    ) {
      await this.quarantineWorldAndManifest(
        worldId,
        manifest?.manifestId ?? 'UNKNOWN',
        manifestWalKey,
        manifest?.manifestSha256 ?? '',
        'MANIFEST_SCHEMA_INVALID',
        lease
      );
      throw new WorldQuarantinedError(worldId, 'MANIFEST_SCHEMA_INVALID');
    }

    const { manifestSha256, ...rest } = manifest;
    const expectedSha = computeCanonicalManifestSha256(rest);
    if (
      manifest.worldId !== worldId ||
      manifest.partCount < 2 ||
      manifest.partCount > FRONTIER_WORLD_CONSTANTS.MAX_PARTS_PER_MANIFEST ||
      manifest.parts.length !== manifest.partCount ||
      manifestSha256 !== expectedSha
    ) {
      await this.quarantineWorldAndManifest(
        worldId,
        manifest.manifestId ?? 'UNKNOWN',
        manifestWalKey,
        manifestSha256 ?? '',
        'MANIFEST_SHA256_OR_SCHEMA_INVALID',
        lease
      );
      throw new WorldQuarantinedError(worldId, 'MANIFEST_SHA256_OR_SCHEMA_INVALID');
    }

    return manifest;
  }

  private async loadVerifiedPartBundle(
    worldId: string,
    manifest: ExternalManifestFile,
    manifestWalKey: string,
    partIndex: number,
    lease: ActiveLeaseHandle,
    worldPreset?: WorldPreset
  ): Promise<LoadedPartBundle> {
    const partMeta = manifest.parts[partIndex];
    let obj;
    try {
      obj = await this.walStorage.getObject(partMeta.key);
    } catch (err) {
      if (isWalNotFoundError(err)) {
        await this.quarantineWorldAndManifest(
          worldId,
          manifest.manifestId,
          manifestWalKey,
          manifest.manifestSha256,
          `MISSING_PART_${partIndex}`,
          lease
        );
        throw new WorldQuarantinedError(worldId, `MISSING_PART_${partIndex}`);
      }
      throw new WalTransientError(
        `Transient WAL GET failure downloading part ${partIndex} (${partMeta.key})`,
        extractHttpStatusCode(err),
        err
      );
    }

    try {
      if (obj.body.byteLength > FRONTIER_WORLD_CONSTANTS.MAX_PART_BYTES) {
        throw new WalPayloadValidationError(
          `Part ${partIndex} compressed size ${obj.body.byteLength} exceeds MAX_PART_BYTES`
        );
      }
      const rawDecoded = decodeGzipJson<unknown>(
        obj.body,
        partMeta.sha256,
        FRONTIER_WORLD_CONSTANTS.MAX_TX_PAYLOAD_BYTES
      );
      const payload = validateFrontierPartPayload(rawDecoded, {
        worldId,
        commitOpId: FrontierPaths.multipartPartOpId(manifest.manifestId, partIndex),
        manifestId: manifest.manifestId,
        partIndex,
        partCount: manifest.partCount,
        baseWorldRevision: manifest.baseWorldRevision + partIndex,
        maxDocs: FRONTIER_WORLD_CONSTANTS.MAX_PART_DOCS,
        maxCompressedBytes: FRONTIER_WORLD_CONSTANTS.MAX_PART_BYTES,
        actualCompressedBytes: obj.body.byteLength,
        worldPreset,
      });

      return {
        manifestId: manifest.manifestId,
        manifestSha256: manifest.manifestSha256,
        partIndex,
        partCount: manifest.partCount,
        partSha256: obj.sha256,
        expectedWorldRevisionBefore: manifest.baseWorldRevision + partIndex,
        payload,
      };
    } catch (err) {
      const reason = `CORRUPT_OR_INVALID_PART_${partIndex}:${err instanceof Error ? err.message : String(err)}`;
      await this.quarantineWorldAndManifest(
        worldId,
        manifest.manifestId,
        manifestWalKey,
        manifest.manifestSha256,
        reason,
        lease
      );
      throw new WorldQuarantinedError(worldId, reason);
    }
  }

  private async deleteManifestThenParts(
    manifestWalKey: string,
    parts: ExternalManifestPartEntry[],
    lease: ActiveLeaseHandle
  ): Promise<void> {
    if (lease.isLost() || this.clock.nowNs() >= lease.localFenceDeadlineNs) {
      lease.markLostAndFreeze('LOCAL_FENCE_EXCEEDED_BEFORE_MULTIPART_CLEANUP');
      throw new LeaseLostError('Local lease fence exceeded before multipart WAL cleanup');
    }
    try {
      await this.walStorage.deleteObject(manifestWalKey);
    } catch {
      // WalLedgerReconciler will reconcile via HeadObject
    }
    for (const part of parts) {
      if (lease.isLost() || this.clock.nowNs() >= lease.localFenceDeadlineNs) {
        // Manifest barrier is already finalized durably; stop R2 cleanup cleanly on fence expiry
        lease.markLostAndFreeze('LOCAL_FENCE_EXCEEDED_MID_MULTIPART_CLEANUP');
        return;
      }
      try {
        await this.walStorage.deleteObject(part.key);
      } catch {
        // WalLedgerReconciler / WalOrphanCleaner will reconcile safely
      }
    }
  }

  private async quarantineWorldAndManifest(
    worldId: string,
    manifestId: string,
    manifestWalKey: string,
    manifestSha256: string,
    reason: string,
    lease: ActiveLeaseHandle
  ): Promise<void> {
    // N1: Never swallow LeaseLostError, transient Firestore errors, or unconfirmed TX outcomes.
    // Callers may throw WorldQuarantinedError ONLY after this protected TX commits durably.
    const outcome = await this.txRunner.runProtectedTx(
      lease,
      {
        allowedWorldStates: ['RECOVERING', 'REPLAYING_MULTIPART'],
        requireRecoveryGen: true,
      },
      {
        readAndValidate: async () => ({}),
        stageWrites: (tx) => {
          tx.update(FrontierPaths.worldHeader(worldId), {
            worldState: 'QUARANTINED',
            quarantineReason: reason,
          });
          tx.set(
            FrontierPaths.activeManifest(worldId),
            {
              activeManifestId: manifestId,
              manifestWalKey,
              manifestSha256,
              manifestState: 'QUARANTINED',
              quarantineReason: reason,
            },
            { merge: true }
          );
          return { quarantined: true as const };
        },
      }
    );

    if (outcome.status !== 'COMMITTED' || !outcome.result.quarantined) {
      throw new Error(
        `Failed to confirm durable quarantine for world ${worldId} (manifest=${manifestId}, status=${outcome.status})`
      );
    }
  }
}
