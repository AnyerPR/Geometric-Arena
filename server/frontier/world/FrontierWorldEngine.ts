/**
 * GEOMETRIC ARENA: FRONTIER — Phase 2.1 Hardened Persistent World Engine (`FrontierWorldEngine`)
 *
 * Hardened against all REV 4.0 findings:
 * - C1: Explicit `walSpilledDrainRequired` state after `EMERGENCY_QUOTA_SPILL` forbidding LIVE
 *       commits until recovery drains pending WAL; verifies lease fencing before every WAL PUT;
 *       maintains contiguous `baseWorldRevision` & `lastModifiedWorldRevision` across 2+ spills;
 *       freezes new mutations (`WAL_DRAIN_REQUIRED`) once drain is required.
 * - C3: Eliminates dangling `.finally()` on `hydrateChunkByKey` so transient Firestore read
 *       failures never emit `UnhandledPromiseRejection`; cleans `inFlightLoads` in internal `finally`.
 * - H1: Pre-checks backpressure and validates/builds the full overlay BEFORE calling
 *       `chunkManager.markChunkDirty` so invalid deltas never leave wedged dirty chunks.
 * - H2: Internal mutex serializes `flushDirtyChunks`; pre-reads authoritative `worldRevision` and
 *       verifies exact match inside `stageWrites` before staging writes so `expectedOpMeta` never
 *       drifts and never triggers false `APPLIED_INCONSISTENT` quarantine.
 * - H3: Strict `openWorld` & `createWorld` guards rejecting `QUARANTINED` / non-`READY` worlds,
 *       unsupported `generatorVersion`, `schemaVersion` mismatch, `biomeConfigFingerprint` drift,
 *       and `header.preset !== meta.preset`.
 * - H4: Zero phantom chunks in `FrontierChunkManager` vs `loadedChunks`: rolls back newly-reserved
 *       clean chunks on hydration failure and returns `null` if a chunk is evicted mid-hydration.
 * - H5: Enforces byte-aware batch partitioning (`<= MAX_PART_DOCS`, `<= 2 MiB` batch budget,
 *       `<= MAX_TX_PAYLOAD_BYTES`, `<= MAX_PART_BYTES`) in both LIVE and WAL flush paths.
 * - L2: Passes `validBaseFeatureIds` from `baseTerrain.features` to `applyChunkOverlayDelta`.
 *
 * Strict Phase 2/2.1 invariants:
 * - ZERO direct Firestore writes outside `FrontierTransactionRunner.runProtectedTx`.
 * - ZERO second WAL/lease/ledger infrastructure.
 * - ZERO gameplay mechanics (no mining, crafting, building, turrets, enemies, combat, or missions).
 */

import { randomBytes } from 'node:crypto';
import {
  ChunkOverlayLimitError,
  FRONTIER_WORLD_CONSTANTS,
  FrontierPaths,
  LeaseLostError,
  MIB_BYTES,
  QuotaExhaustedFastFailError,
  SystemMonotonicClock,
  WalDrainRequiredError,
  WorldOpenRejectedError,
  type ActiveLeaseHandle,
  type ChunkMutation,
  type FrontierPartPayload,
  type FrontierWorldHeader,
  type IFirestoreDatabase,
  type MonotonicClock,
  type WorldPreset,
} from '../types.ts';
import {
  FrontierChunkManager,
  chunkKey,
  type ChunkAccountingSnapshot,
  type ChunkCoord,
  type MovementPreflightDecision,
  type WorldBoundsConfig,
  type WorldPositionFloat64,
} from '../chunks/FrontierChunkManager.ts';
import type { MemoryPressureState } from '../memory/ContainerMemoryMonitor.ts';
import {
  FrontierLedger,
  type ExpectedAppliedOpMeta,
} from '../persistence/FrontierLedger.ts';
import { FrontierTransactionRunner } from '../persistence/FrontierTransactionRunner.ts';
import {
  WalKeyBuilder,
  assertSafeFrontierId,
  computeSha256Hex,
  encodeGzipJson,
  validateFrontierPartPayload,
  type IWalStorageClient,
} from '../persistence/WalStorageClient.ts';
import { deriveSeedMaterial, type WorldSeedInput } from './DeterministicRng.ts';
import {
  BiomeRegistry,
  createDefaultBiomeRegistry,
} from './BiomeRegistry.ts';
import {
  DEFAULT_FRONTIER_WORLD_PRESET,
  FRONTIER_GENERATOR_VERSION,
  FRONTIER_WORLD_META_SCHEMA_VERSION,
  OutOfWorldBoundsError,
  ProceduralWorldGenerator,
  applyChunkOverlayDelta,
  assertOverlayWithinLimits,
  clonePersistentOverlay,
  composeChunkWithOverlay,
  getWorldBoundsForPreset,
  isChunkCoordWithinBounds,
  isGlobalPositionWithinBounds,
  isSupportedGeneratorVersion,
  parsePersistedChunkOverlay,
  resolveGlobalToLocal,
  resolveLocalToGlobal,
  type ChunkOverlayDelta,
  type ComposedWorldChunk,
  type PersistentChunkOverlay,
  type ResolvedWorldCoordinate,
  type WorldMetaDocument,
} from './ProceduralWorldGenerator.ts';

export interface FrontierWorldEngineDeps {
  readonly db: IFirestoreDatabase;
  readonly txRunner: FrontierTransactionRunner;
  readonly walStorage?: IWalStorageClient;
  readonly clock?: MonotonicClock;
  readonly biomeRegistry?: BiomeRegistry;
}

export interface CreateFrontierWorldOptions {
  readonly worldName: string;
  readonly seed: WorldSeedInput;
  readonly preset?: WorldPreset;
  readonly generatorVersion?: string;
}

export interface ModifyChunkTerrainResult {
  readonly accepted: boolean;
  readonly reason?: string;
  readonly chunk?: ComposedWorldChunk;
}

export interface FlushDirtyChunksOptions {
  /** Max dirty chunks persisted per protected Firestore transaction (clamped to <= MAX_PART_DOCS). */
  readonly maxChunksPerBatch?: number;
  /** Max cumulative serialized chunk-overlay JSON bytes per batch (clamped to <= 2 MiB safe budget). */
  readonly maxBatchPayloadBytes?: number;
  /** Allow automatic fallback to Phase 1 emergency WAL spill on QuotaExhaustedFastFailError. */
  readonly allowEmergencyWalSpill?: boolean;
}

export interface FlushDirtyChunksResult {
  readonly flushedChunkKeys: string[];
  readonly commitOpIds: string[];
  readonly flushedViaWalKeys: string[];
  readonly remainingDirtyCount: number;
  readonly worldRevisionAfter: number;
  readonly walSpilledDrainRequired: boolean;
}

export interface WorldEngineRuntimeStats {
  readonly worldId: string;
  readonly worldName: string;
  readonly seed: string;
  readonly preset: WorldPreset;
  readonly radiusChunks: number;
  readonly totalPossibleChunks: number;
  readonly hydratedChunkCount: number;
  readonly inFlightLoadCount: number;
  readonly dirtyOverlayCount: number;
  readonly walSpilledDrainRequired: boolean;
  readonly estimatedResidentBytes: number;
  readonly accounting: ChunkAccountingSnapshot;
}

interface DirtyBatchEntry {
  readonly key: string;
  readonly overlaySnapshot: PersistentChunkOverlay;
  readonly versionSnapshot: number;
  readonly serializedBytes: number;
}

const DEFAULT_FLUSH_BATCH_SIZE = FRONTIER_WORLD_CONSTANTS.MAX_PART_DOCS; // 24
/** Conservative uncompressed per-batch budget leaving headroom for envelope/ledger under 2.5 MiB / 3 MiB caps. */
const SAFE_FLUSH_BATCH_PAYLOAD_BYTES = 2 * MIB_BYTES;
const MAX_REVISION_SYNC_RETRIES = 3;

function parseChunkKey(key: string): ChunkCoord {
  const parts = key.split(',');
  if (parts.length !== 2) {
    throw new Error(`Invalid Frontier chunkKey format: "${key}"`);
  }
  const cx = Number(parts[0]);
  const cy = Number(parts[1]);
  if (!Number.isInteger(cx) || !Number.isInteger(cy)) {
    throw new Error(`Non-integer coordinates in chunkKey: "${key}"`);
  }
  return { cx, cy };
}

export class FrontierWorldEngine {
  public readonly meta: Readonly<WorldMetaDocument>;
  public readonly bounds: WorldBoundsConfig;
  public readonly generator: ProceduralWorldGenerator;
  public readonly chunkManager: FrontierChunkManager;

  private readonly deps: FrontierWorldEngineDeps;
  private readonly clock: MonotonicClock;

  /** Hydrated composed chunks kept strictly synchronized with FrontierChunkManager. */
  private readonly loadedChunks = new Map<string, ComposedWorldChunk>();
  /** Uncommitted persistent overlays protected against eviction until durable ACK. */
  private readonly dirtyOverlays = new Map<string, PersistentChunkOverlay>();
  /** Single-flight deduplication map preventing concurrent duplicate loads/races. */
  private readonly inFlightLoads = new Map<string, Promise<ComposedWorldChunk | null>>();

  /** H2: Internal mutex serializing all `flushDirtyChunks` executions on this engine instance. */
  private flushMutex: Promise<void> = Promise.resolve();

  /** C1: Once an emergency quota WAL spill occurs, LIVE commits & new mutations are forbidden until drained. */
  private walSpilledDrainRequired = false;
  private walChainNextRevision: number | null = null;

  private lastKnownWorldRevision: number;
  private flushSequence = 0;

  private constructor(
    deps: FrontierWorldEngineDeps,
    meta: Readonly<WorldMetaDocument>,
    initialWorldRevision: number
  ) {
    this.deps = deps;
    this.clock = deps.clock ?? SystemMonotonicClock;
    this.meta = Object.freeze({ ...meta });
    this.bounds = getWorldBoundsForPreset(meta.preset);
    this.lastKnownWorldRevision = initialWorldRevision;

    this.generator = new ProceduralWorldGenerator({
      worldId: meta.worldId,
      seed: meta.seed,
      preset: meta.preset,
      generatorVersion: meta.generatorVersion,
      biomeRegistry: deps.biomeRegistry ?? createDefaultBiomeRegistry(),
    });

    this.chunkManager = new FrontierChunkManager(meta.preset, this.clock, {
      onCleanChunksEvicted: (evictedKeys) => {
        for (const key of evictedKeys) {
          // Defensive safety invariant: never drop a dirty overlay on clean eviction
          if (!this.dirtyOverlays.has(key)) {
            this.loadedChunks.delete(key);
          }
        }
      },
    });
  }

  /**
   * Creates a brand-new persistent Frontier world with a unique deterministic seed
   * and persists its immutable world metadata strictly inside `FrontierTransactionRunner`.
   *
   * H3: Validates supported `generatorVersion`, `header.preset === preset`, and metadata integrity.
   */
  public static async createWorld(
    deps: FrontierWorldEngineDeps,
    lease: ActiveLeaseHandle,
    options: CreateFrontierWorldOptions
  ): Promise<FrontierWorldEngine> {
    assertSafeFrontierId('worldId', lease.worldId);
    const worldName = options.worldName.trim();
    if (worldName.length === 0 || worldName.length > 120) {
      throw new Error('worldName must be between 1 and 120 non-whitespace characters');
    }

    const preset: WorldPreset = options.preset ?? DEFAULT_FRONTIER_WORLD_PRESET;
    const bounds = getWorldBoundsForPreset(preset);
    const seedMaterial = deriveSeedMaterial(options.seed);
    const generatorVersion = options.generatorVersion ?? FRONTIER_GENERATOR_VERSION;

    if (!isSupportedGeneratorVersion(generatorVersion)) {
      throw new WorldOpenRejectedError(
        'UNSUPPORTED_GENERATOR_VERSION',
        `Unsupported Frontier generatorVersion "${generatorVersion}" for world "${lease.worldId}"`
      );
    }

    const biomeRegistry = deps.biomeRegistry ?? createDefaultBiomeRegistry();
    const biomeConfigFingerprint = biomeRegistry.getConfigFingerprint();

    const outcome = await deps.txRunner.runProtectedTx(
      lease,
      {
        allowedWorldStates: ['READY', 'RECOVERING'],
        requireRecoveryGen: false,
      },
      {
        readAndValidate: async (tx, worldSnap) => {
          const existingMetaSnap = await tx.get<WorldMetaDocument>(
            FrontierPaths.worldMeta(lease.worldId)
          );
          return {
            existingMetaSnap,
            worldHeader: worldSnap.data()!,
            serverReadMs: worldSnap.readTime.toMillis(),
          };
        },
        stageWrites: (tx, ctx) => {
          // H3: World header preset MUST match the requested preset (no silent dimension drift)
          if (ctx.worldHeader.preset !== preset) {
            throw new WorldOpenRejectedError(
              'PRESET_MISMATCH',
              `Frontier world "${lease.worldId}" header preset (${ctx.worldHeader.preset}) does not match requested preset (${preset})`
            );
          }

          if (ctx.existingMetaSnap.exists) {
            const existing = ctx.existingMetaSnap.data()!;
            if (
              existing.seedHashHex === seedMaterial.seedHashHex &&
              existing.preset === preset &&
              existing.generatorVersion === generatorVersion &&
              existing.biomeConfigFingerprint === biomeConfigFingerprint &&
              existing.schemaVersion === FRONTIER_WORLD_META_SCHEMA_VERSION
            ) {
              return {
                meta: existing,
                worldRevision: ctx.worldHeader.worldRevision,
              };
            }
            throw new Error(
              `Frontier world "${lease.worldId}" already has persisted metadata with conflicting identity`
            );
          }

          const metaDoc: WorldMetaDocument = {
            worldId: lease.worldId,
            worldName,
            seed: seedMaterial.canonicalSeed,
            seedHashHex: seedMaterial.seedHashHex,
            preset,
            radiusChunks: bounds.radiusChunks,
            chunkSizePx: FRONTIER_WORLD_CONSTANTS.CHUNK_SIZE_PX,
            sectorSizePx: FRONTIER_WORLD_CONSTANTS.SECTOR_SIZE_PX,
            totalChunks: bounds.totalChunks,
            generatorVersion,
            biomeConfigFingerprint,
            createdAtReadTimeMs: ctx.serverReadMs,
            schemaVersion: FRONTIER_WORLD_META_SCHEMA_VERSION,
          };

          tx.create(
            FrontierPaths.worldMeta(lease.worldId),
            metaDoc as unknown as Record<string, unknown>
          );

          return {
            meta: metaDoc,
            worldRevision: ctx.worldHeader.worldRevision,
          };
        },
      }
    );

    if (outcome.status !== 'COMMITTED') {
      throw new Error(`Unexpected transaction outcome creating Frontier world ${lease.worldId}`);
    }

    return new FrontierWorldEngine(deps, outcome.result.meta, outcome.result.worldRevision);
  }

  /**
   * Reopens an existing persistent Frontier world after closing or restarting the server,
   * preserving its exact identity, seed, preset, and generator version without loading the full map.
   *
   * H3 Strict Guards:
   * - Rejects `QUARANTINED` or non-`READY` worlds (`WorldOpenRejectedError`).
   * - Validates `schemaVersion`, `SUPPORTED_FRONTIER_GENERATOR_VERSIONS`, `biomeConfigFingerprint`,
   *   `header.preset === meta.preset`, seed hash, and dimensional constants.
   * - Never silently alters terrain/biomes or executes automatic migrations.
   */
  public static async openWorld(
    deps: FrontierWorldEngineDeps,
    worldId: string
  ): Promise<FrontierWorldEngine> {
    assertSafeFrontierId('worldId', worldId);

    const [headerSnap, metaSnap] = await Promise.all([
      deps.db.getDoc<FrontierWorldHeader>(FrontierPaths.worldHeader(worldId)),
      deps.db.getDoc<WorldMetaDocument>(FrontierPaths.worldMeta(worldId)),
    ]);

    if (!headerSnap.exists || !headerSnap.data()) {
      throw new Error(`Frontier world header not found for "${worldId}"`);
    }
    if (!metaSnap.exists || !metaSnap.data()) {
      throw new Error(`Frontier world metadata not found for "${worldId}"`);
    }

    const header = headerSnap.data()!;
    const meta = metaSnap.data()!;

    // H3-1: World MUST be in READY state (never open QUARANTINED, RECOVERING, or REPLAYING_MULTIPART)
    if (header.worldState === 'QUARANTINED') {
      throw new WorldOpenRejectedError(
        'WORLD_QUARANTINED',
        `Cannot open Frontier world "${worldId}": worldState is QUARANTINED (${header.quarantineReason ?? 'unspecified'})`
      );
    }
    if (header.worldState !== 'READY') {
      throw new WorldOpenRejectedError(
        'WORLD_NOT_READY',
        `Cannot open Frontier world "${worldId}": worldState is ${header.worldState} (expected READY)`
      );
    }
    if (header.pendingWalCount !== 0 || header.activeManifestId !== null) {
      throw new WorldOpenRejectedError(
        'WORLD_NOT_READY',
        `Cannot open Frontier world "${worldId}": pending recovery work remains (pendingWalCount=${header.pendingWalCount}, activeManifestId=${String(header.activeManifestId)})`
      );
    }

    // H3-2: World identity & schema version
    if (meta.worldId !== worldId) {
      throw new WorldOpenRejectedError(
        'METADATA_CORRUPT',
        `World metadata mismatch: expected "${worldId}", got "${meta.worldId}"`
      );
    }
    if (meta.schemaVersion !== FRONTIER_WORLD_META_SCHEMA_VERSION) {
      throw new WorldOpenRejectedError(
        'SCHEMA_VERSION_MISMATCH',
        `World "${worldId}" schemaVersion ${String(meta.schemaVersion)} is not supported (expected ${FRONTIER_WORLD_META_SCHEMA_VERSION})`
      );
    }

    // H3-3: Supported generator version
    if (
      typeof meta.generatorVersion !== 'string' ||
      !isSupportedGeneratorVersion(meta.generatorVersion)
    ) {
      throw new WorldOpenRejectedError(
        'UNSUPPORTED_GENERATOR_VERSION',
        `World "${worldId}" uses unsupported generatorVersion "${String(meta.generatorVersion)}"`
      );
    }

    // H3-4: Header preset MUST equal metadata preset
    if (header.preset !== meta.preset) {
      throw new WorldOpenRejectedError(
        'PRESET_MISMATCH',
        `World "${worldId}" preset mismatch between header (${header.preset}) and world_meta (${meta.preset})`
      );
    }

    // H3-5: Seed hash & preset bounds integrity
    const derived = deriveSeedMaterial(meta.seed);
    if (derived.seedHashHex !== meta.seedHashHex) {
      throw new WorldOpenRejectedError(
        'METADATA_CORRUPT',
        `Corrupted world_meta seedHashHex for world "${worldId}"`
      );
    }
    const expectedBounds = getWorldBoundsForPreset(meta.preset);
    if (
      meta.radiusChunks !== expectedBounds.radiusChunks ||
      meta.totalChunks !== expectedBounds.totalChunks ||
      meta.chunkSizePx !== FRONTIER_WORLD_CONSTANTS.CHUNK_SIZE_PX ||
      meta.sectorSizePx !== FRONTIER_WORLD_CONSTANTS.SECTOR_SIZE_PX
    ) {
      throw new WorldOpenRejectedError(
        'METADATA_CORRUPT',
        `World "${worldId}" preset ${meta.preset} geometry mismatch in world_meta`
      );
    }

    // H3-6: Biome registry fingerprint MUST match persisted fingerprint (prevents silent biome/terrain drift)
    const biomeRegistry = deps.biomeRegistry ?? createDefaultBiomeRegistry();
    const currentFingerprint = biomeRegistry.getConfigFingerprint();
    if (meta.biomeConfigFingerprint !== currentFingerprint) {
      throw new WorldOpenRejectedError(
        'BIOME_CONFIG_MISMATCH',
        `World "${worldId}" biomeConfigFingerprint mismatch (persisted=${meta.biomeConfigFingerprint}, runtime=${currentFingerprint})`
      );
    }

    return new FrontierWorldEngine(deps, meta, header.worldRevision);
  }

  public isWalDrainRequired(): boolean {
    return this.walSpilledDrainRequired;
  }

  // ============================================================================
  // Coordinate Resolution & Bounds Inspection
  // ============================================================================

  public isWithinBounds(pos: WorldPositionFloat64): boolean {
    return isGlobalPositionWithinBounds(pos, this.bounds);
  }

  public isChunkWithinBounds(cx: number, cy: number): boolean {
    return isChunkCoordWithinBounds(cx, cy, this.bounds);
  }

  public resolveGlobalToLocal(pos: WorldPositionFloat64): ResolvedWorldCoordinate {
    return resolveGlobalToLocal(pos, this.bounds);
  }

  public resolveLocalToGlobal(
    cx: number,
    cy: number,
    localX: number,
    localY: number
  ): WorldPositionFloat64 {
    return resolveLocalToGlobal(cx, cy, localX, localY, this.bounds);
  }

  // ============================================================================
  // Dynamic On-Demand Chunk Loading, Concurrency Deduplication & Unloading
  // ============================================================================

  /**
   * Returns an already-loaded composed chunk from RAM without triggering I/O.
   */
  public getLoadedChunk(cx: number, cy: number): ComposedWorldChunk | undefined {
    return this.loadedChunks.get(chunkKey(cx, cy));
  }

  public getLoadedChunkByKey(key: string): ComposedWorldChunk | undefined {
    return this.loadedChunks.get(key);
  }

  /**
   * Requests a single clean P2 chunk on demand.
   * - Throws `OutOfWorldBoundsError` for out-of-bounds coordinates.
   * - Returns `null` if `FrontierChunkManager` refuses admission OR if the chunk was evicted
   *   while hydration was in flight (H4).
   * - Rolls back clean reservation if hydration fails, leaving ZERO phantom chunks (H4).
   * - Deduplicates concurrent calls via single-flight map without unhandled rejections (C3).
   */
  public async requestCleanChunkLoad(cx: number, cy: number): Promise<ComposedWorldChunk | null> {
    if (!this.isChunkWithinBounds(cx, cy)) {
      throw new OutOfWorldBoundsError(
        `Chunk (${cx}, ${cy}) is outside world "${this.meta.worldId}" preset ${this.meta.preset} ` +
          `bounds [${this.bounds.minChunkIndex}..${this.bounds.maxChunkIndex}]`
      );
    }

    const key = chunkKey(cx, cy);
    const cached = this.loadedChunks.get(key);
    if (cached && this.chunkManager.hasLoadedChunk(key)) {
      return cached;
    }

    let newlyReserved = false;
    if (!this.chunkManager.hasLoadedChunk(key)) {
      const added = this.chunkManager.tryPreloadCleanP2([{ cx, cy }]);
      if (added.length === 0 && !this.chunkManager.hasLoadedChunk(key)) {
        return null;
      }
      newlyReserved = added.includes(key);
    }

    try {
      return await this.hydrateChunkByKey(key);
    } catch (err) {
      if (newlyReserved) {
        this.chunkManager.rollbackFailedAdmission({
          newlyReservedCleanKeys: [key],
        });
      }
      throw err;
    }
  }

  /**
   * Preloads a batch of clean P2 chunks inside strict world bounds.
   * Rejects the entire call with `OutOfWorldBoundsError` if any coordinate is out of bounds.
   * Rolls back newly-reserved unhydrated clean chunks on failure (H4).
   */
  public async preloadCleanP2Region(
    coords: readonly ChunkCoord[]
  ): Promise<ComposedWorldChunk[]> {
    for (const c of coords) {
      if (!this.isChunkWithinBounds(c.cx, c.cy)) {
        throw new OutOfWorldBoundsError(
          `Preload chunk (${c.cx}, ${c.cy}) is outside preset ${this.meta.preset} ` +
            `bounds [${this.bounds.minChunkIndex}..${this.bounds.maxChunkIndex}]`
        );
      }
    }

    const addedKeys = this.chunkManager.tryPreloadCleanP2(coords);
    const targetKeys = new Set<string>(addedKeys);
    for (const c of coords) {
      const k = chunkKey(c.cx, c.cy);
      if (this.chunkManager.hasLoadedChunk(k)) {
        targetKeys.add(k);
      }
    }

    try {
      return await this.hydrateManyKeys([...targetKeys]);
    } catch (err) {
      if (addedKeys.length > 0) {
        this.chunkManager.rollbackFailedAdmission({
          newlyReservedCleanKeys: addedKeys,
        });
      }
      throw err;
    }
  }

  /**
   * Pins the colony P1 region atomically via `FrontierChunkManager` and hydrates all P1 chunks.
   * Rolls back P1 pins and newly-reserved clean chunks on hydration failure (H4).
   */
  public async setColonyP1Region(
    coords: readonly ChunkCoord[]
  ): Promise<ComposedWorldChunk[]> {
    for (const c of coords) {
      if (!this.isChunkWithinBounds(c.cx, c.cy)) {
        throw new OutOfWorldBoundsError(
          `Colony P1 chunk (${c.cx}, ${c.cy}) is outside preset ${this.meta.preset} bounds`
        );
      }
    }

    const prevP1Coords = this.chunkManager.getColonyP1Coords();
    const prevLoadedSet = new Set(this.chunkManager.getLoadedChunkKeys());
    this.chunkManager.setColonyP1Chunks(coords);

    const keys = coords.map((c) => chunkKey(c.cx, c.cy));
    const newlyReserved = keys.filter((k) => !prevLoadedSet.has(k));

    try {
      return await this.hydrateManyKeys(keys);
    } catch (err) {
      this.chunkManager.rollbackFailedAdmission({
        restoreColonyP1Coords: prevP1Coords,
        newlyReservedCleanKeys: newlyReserved,
      });
      throw err;
    }
  }

  /**
   * Admits a player (up to 4 Coop players) and dynamically hydrates their visible 5x3 P0 region.
   * Rolls back player admission & newly-reserved clean chunks on hydration failure (H4).
   */
  public async addPlayerAndLoadRegion(
    playerId: string,
    spawnPos: WorldPositionFloat64
  ): Promise<{ decision: MovementPreflightDecision; visibleChunks: ComposedWorldChunk[] }> {
    const prevPos = this.chunkManager.getPlayerPosition(playerId);
    const decision = this.chunkManager.addPlayer(playerId, spawnPos);
    if (!decision.allowed) {
      return { decision, visibleChunks: [] };
    }

    const visibleKeys = this.chunkManager.computeVisibleP0Keys(spawnPos);
    try {
      const visibleChunks = await this.hydrateManyKeys(visibleKeys);
      return { decision, visibleChunks };
    } catch (err) {
      this.chunkManager.rollbackFailedAdmission({
        playerIdToRemove: prevPos ? undefined : playerId,
        restorePlayerPositions: prevPos ? new Map([[playerId, prevPos]]) : undefined,
        newlyReservedCleanKeys: decision.loadedNewChunks,
      });
      throw err;
    }
  }

  /**
   * Processes simultaneous movement intents across players (round-robin authoritative preflight)
   * and hydrates newly admitted chunks with single-flight deduplication.
   * Rolls back player positions & newly-reserved clean chunks on hydration failure (H4).
   */
  public async processMovementTickAndSync(
    moves: ReadonlyMap<string, WorldPositionFloat64>
  ): Promise<{
    decisions: Map<string, MovementPreflightDecision>;
    hydratedNewChunks: ComposedWorldChunk[];
  }> {
    const prevPositions = new Map<string, WorldPositionFloat64>();
    for (const pid of moves.keys()) {
      const pos = this.chunkManager.getPlayerPosition(pid);
      if (pos) {
        prevPositions.set(pid, pos);
      }
    }

    const decisions = this.chunkManager.processMovementTick(moves);
    const newKeys = new Set<string>();
    for (const d of decisions.values()) {
      if (d.allowed) {
        for (const k of d.loadedNewChunks) {
          newKeys.add(k);
        }
      }
    }

    const keyList = [...newKeys];
    const settled = await Promise.allSettled(keyList.map((k) => this.hydrateChunkByKey(k)));
    const failedKeys = new Set<string>();
    const hydratedNewChunks: ComposedWorldChunk[] = [];
    let firstError: unknown = null;

    for (let i = 0; i < keyList.length; i++) {
      const outcome = settled[i];
      if (outcome.status === 'fulfilled') {
        if (outcome.value) {
          hydratedNewChunks.push(outcome.value);
        }
      } else {
        failedKeys.add(keyList[i]);
        if (firstError === null) {
          firstError = outcome.reason;
        }
      }
    }

    if (failedKeys.size > 0) {
      // REV4.1-F8: Roll back ONLY players whose admitted chunks failed hydration so unaffected
      // players who hydrated cleanly are not disrupted by another player's transient read error.
      const playersToRollback = new Map<string, WorldPositionFloat64>();
      const keysToRollback = new Set<string>(failedKeys);
      for (const [pid, decision] of decisions.entries()) {
        if (!decision.allowed) continue;
        const playerFailed = decision.loadedNewChunks.some((k) => failedKeys.has(k));
        if (playerFailed) {
          const prev = prevPositions.get(pid);
          if (prev) {
            playersToRollback.set(pid, prev);
          }
          for (const k of decision.loadedNewChunks) {
            keysToRollback.add(k);
          }
        }
      }

      this.chunkManager.rollbackFailedAdmission({
        restorePlayerPositions: playersToRollback,
        newlyReservedCleanKeys: [...keysToRollback],
      });
      throw firstError;
    }

    return { decisions, hydratedNewChunks };
  }

  public removePlayer(playerId: string): void {
    this.chunkManager.removePlayer(playerId);
  }

  public setContainerMemoryState(state: MemoryPressureState): void {
    this.chunkManager.setContainerMemoryState(state);
  }

  /**
   * Explicitly unloads a single CLEAN evictable chunk (P2 or P3 only).
   * Dirty, P0-pinned, and P1-pinned chunks are strictly protected and refused.
   */
  public unloadCleanChunk(
    cx: number,
    cy: number
  ): { unloaded: true } | { unloaded: false; reason: 'NOT_LOADED' | 'DIRTY_PROTECTED' | 'PINNED_P0_OR_P1' } {
    return this.unloadCleanChunkByKey(chunkKey(cx, cy));
  }

  public unloadCleanChunkByKey(
    key: string
  ): { unloaded: true } | { unloaded: false; reason: 'NOT_LOADED' | 'DIRTY_PROTECTED' | 'PINNED_P0_OR_P1' } {
    return this.chunkManager.unloadCleanChunk(key);
  }

  /**
   * Hydrates a batch of keys using `Promise.allSettled` so every in-flight promise settles cleanly
   * before propagating any error (preventing orphan rejections and partial-race rollbacks).
   */
  private async hydrateManyKeys(keys: readonly string[]): Promise<ComposedWorldChunk[]> {
    const uniqueKeys = [...new Set(keys)];
    if (uniqueKeys.length === 0) return [];

    const settled = await Promise.allSettled(uniqueKeys.map((k) => this.hydrateChunkByKey(k)));
    let firstError: unknown = null;
    const chunks: ComposedWorldChunk[] = [];

    for (const item of settled) {
      if (item.status === 'rejected') {
        if (firstError === null) firstError = item.reason;
      } else if (item.value !== null) {
        chunks.push(item.value);
      }
    }

    if (firstError !== null) {
      throw firstError;
    }
    return chunks;
  }

  /**
   * C3 & H4 Hardened Single-Flight Chunk Hydrator:
   * - Generates immutable base terrain + loads persisted overlay from Firestore.
   * - Cleans `inFlightLoads` inside an internal `try / finally` (ZERO dangling `.finally()` chain,
   *   so transient Firestore read failures NEVER emit `UnhandledPromiseRejection`).
   * - Returns `null` if the chunk was evicted while hydration was in flight (H4).
   */
  private hydrateChunkByKey(key: string): Promise<ComposedWorldChunk | null> {
    const existing = this.loadedChunks.get(key);
    if (existing && this.chunkManager.hasLoadedChunk(key)) {
      return Promise.resolve(existing);
    }

    const inFlight = this.inFlightLoads.get(key);
    if (inFlight) {
      return inFlight;
    }

    const { cx, cy } = parseChunkKey(key);
    if (!this.isChunkWithinBounds(cx, cy)) {
      return Promise.reject(
        new OutOfWorldBoundsError(
          `Chunk (${cx}, ${cy}) is outside preset ${this.meta.preset} bounds`
        )
      );
    }

    let loadPromise!: Promise<ComposedWorldChunk | null>;
    loadPromise = (async (): Promise<ComposedWorldChunk | null> => {
      // Yield once so `this.inFlightLoads.set(key, loadPromise)` executes before `finally`.
      await Promise.resolve();
      try {
        const baseTerrain = this.generator.generateChunk(cx, cy);

        // In-memory dirty overlay always wins if modified concurrently while hydrating
        let overlay: PersistentChunkOverlay | null = this.dirtyOverlays.get(key) ?? null;
        if (!overlay) {
          const snap = await this.deps.db.getDoc<Record<string, unknown>>(
            FrontierPaths.chunk(this.meta.worldId, key)
          );
          if (snap.exists) {
            overlay = parsePersistedChunkOverlay(snap.data(), key, cx, cy, this.bounds);
          }
          // Re-check dirtyOverlays in case a modification landed while awaiting Firestore read
          const concurrentDirty = this.dirtyOverlays.get(key);
          if (concurrentDirty) {
            overlay = concurrentDirty;
          }
        }

        const composed = composeChunkWithOverlay(baseTerrain, overlay);

        // H4: If chunk was evicted while hydration was in flight, do NOT store or return stale data
        if (!this.chunkManager.hasLoadedChunk(key)) {
          return null;
        }

        this.loadedChunks.set(key, composed);
        this.chunkManager.updateChunkEstimatedBytes(key, composed.estimatedBytes);
        return composed;
      } finally {
        if (this.inFlightLoads.get(key) === loadPromise) {
          this.inFlightLoads.delete(key);
        }
      }
    })();

    this.inFlightLoads.set(key, loadPromise);
    return loadPromise;
  }

  // ============================================================================
  // Persistent Terrain Modifications & Protected Flush (Phase 1 Persistence)
  // ============================================================================

  /**
   * Applies a persistent terrain modification overlay to a loaded chunk.
   *
   * Hardening guarantees:
   * - C1: Rejects new mutations (`WAL_DRAIN_REQUIRED`) once emergency WAL spill drain is required.
   * - H1: Pre-checks backpressure and validates/builds the FULL overlay (M1 bounds, H5 192 KiB &
   *       cardinality limits, L2 base featureIds) BEFORE calling `chunkManager.markChunkDirty`.
   *       Invalid deltas throw without mutating any state or leaving orphaned dirty chunks.
   * - Never mutates `ProceduralChunkTerrain`; only updates `PersistentChunkOverlay`.
   */
  public modifyChunkTerrain(
    coordOrKey: ChunkCoord | string,
    actorId: string,
    delta: ChunkOverlayDelta
  ): ModifyChunkTerrainResult {
    // C1: Freeze new mutations once an emergency WAL spill requires recovery drain
    if (this.walSpilledDrainRequired) {
      return { accepted: false, reason: 'WAL_DRAIN_REQUIRED' };
    }

    const key = typeof coordOrKey === 'string' ? coordOrKey : chunkKey(coordOrKey.cx, coordOrKey.cy);
    const current = this.loadedChunks.get(key);
    if (!current || !this.chunkManager.hasLoadedChunk(key)) {
      return { accepted: false, reason: 'CHUNK_NOT_LOADED' };
    }

    // H1: Pure pre-check BEFORE running validation so backpressure returns cleanly without throwing
    const precheck = this.chunkManager.canMarkChunkDirty(key);
    if (!precheck.accepted) {
      return { accepted: false, reason: precheck.reason };
    }

    // L2: Collect valid procedural featureIds for this chunk
    const validBaseFeatureIds = new Set<string>(
      current.baseTerrain.features.map((f) => f.featureId)
    );

    // H1 + H5 + M1 + L2: Validate & compose ENTIRELY before touching FrontierChunkManager state
    const existingOverlay = this.dirtyOverlays.get(key) ?? current.overlay;
    const nextOverlay = applyChunkOverlayDelta({
      existing: existingOverlay,
      cx: current.cx,
      cy: current.cy,
      key,
      bounds: this.bounds,
      delta,
      timestampMs: this.clock.nowWallMs(),
      worldRevision: this.lastKnownWorldRevision,
      actorId,
      validBaseFeatureIds,
    });
    const recomposed = composeChunkWithOverlay(current.baseTerrain, nextOverlay);

    // Commit in-memory state only after all validations passed
    const markResult = this.chunkManager.markChunkDirty(key, actorId);
    if (!markResult.accepted) {
      return { accepted: false, reason: markResult.reason };
    }

    this.dirtyOverlays.set(key, nextOverlay);
    this.loadedChunks.set(key, recomposed);
    this.chunkManager.updateChunkEstimatedBytes(key, recomposed.estimatedBytes);

    return { accepted: true, chunk: recomposed };
  }

  /**
   * Persists all dirty chunk overlays durably via `FrontierTransactionRunner` + `FrontierLedger`
   * (with optional Phase 1 emergency WAL spill fallback on `QuotaExhaustedFastFailError`).
   *
   * H2: Strictly serialized through an internal async mutex so concurrent callers never
   * execute duplicate commits or corrupt revision sequences.
   */
  public async flushDirtyChunks(
    lease: ActiveLeaseHandle,
    options?: FlushDirtyChunksOptions
  ): Promise<FlushDirtyChunksResult> {
    const previous = this.flushMutex;
    let releaseMutex!: () => void;
    this.flushMutex = new Promise<void>((resolve) => {
      releaseMutex = resolve;
    });

    await previous;
    try {
      return await this.executeFlushDirtyChunksLocked(lease, options);
    } finally {
      releaseMutex();
    }
  }

  private async executeFlushDirtyChunksLocked(
    lease: ActiveLeaseHandle,
    options?: FlushDirtyChunksOptions
  ): Promise<FlushDirtyChunksResult> {
    const maxDocsPerBatch = Math.max(
      1,
      Math.min(
        options?.maxChunksPerBatch ?? DEFAULT_FLUSH_BATCH_SIZE,
        FRONTIER_WORLD_CONSTANTS.MAX_PART_DOCS
      )
    );
    const maxBatchPayloadBytes = Math.max(
      FRONTIER_WORLD_CONSTANTS.MAX_CHUNK_OVERLAY_BYTES,
      Math.min(
        options?.maxBatchPayloadBytes ?? SAFE_FLUSH_BATCH_PAYLOAD_BYTES,
        SAFE_FLUSH_BATCH_PAYLOAD_BYTES
      )
    );
    const allowWalSpill = options?.allowEmergencyWalSpill ?? true;

    const prioritizedKeys = this.chunkManager.getDirtyChunkKeysPrioritized();
    const dirtyEntries: DirtyBatchEntry[] = [];
    for (const key of prioritizedKeys) {
      const overlay = this.dirtyOverlays.get(key);
      if (!overlay) continue;
      const snapshot = clonePersistentOverlay(overlay);
      const serializedBytes = assertOverlayWithinLimits(snapshot);
      dirtyEntries.push({
        key,
        overlaySnapshot: snapshot,
        versionSnapshot: overlay.overlayVersion,
        serializedBytes,
      });
    }

    // H5: Partition dirty chunks by BOTH document count (<= MAX_PART_DOCS) AND serialized byte budget
    const batches = this.partitionDirtyEntries(dirtyEntries, maxDocsPerBatch, maxBatchPayloadBytes);

    const flushedChunkKeys: string[] = [];
    const commitOpIds: string[] = [];
    const flushedViaWalKeys: string[] = [];

    for (const batchEntries of batches) {
      if (batchEntries.length === 0) continue;

      // C1: Once `walSpilledDrainRequired` is active, ALL LIVE commits are strictly forbidden!
      if (this.walSpilledDrainRequired) {
        if (!allowWalSpill || !this.deps.walStorage) {
          throw new WalDrainRequiredError(
            `World "${this.meta.worldId}" requires WAL recovery drain before any LIVE commit can proceed`
          );
        }
        this.flushSequence += 1;
        const commitOpId = this.buildCommitOpId(lease.epoch);
        const baseRev = this.walChainNextRevision ?? this.lastKnownWorldRevision;
        const walKey = await this.spillBatchToWal(lease, commitOpId, baseRev, batchEntries);
        flushedChunkKeys.push(...this.finalizeAcknowledgedBatch(batchEntries, baseRev + 1));
        commitOpIds.push(commitOpId);
        flushedViaWalKeys.push(walKey);
        continue;
      }

      // LIVE Firestore protected commit path (H2: authoritative revision pre-read + exact tx verification)
      let committed = false;
      for (let attempt = 0; attempt < MAX_REVISION_SYNC_RETRIES; attempt++) {
        this.flushSequence += 1;
        const commitOpId = this.buildCommitOpId(lease.epoch);

        let authoritativeBaseRev: number;
        try {
          const headerSnap = await this.deps.db.getDoc<FrontierWorldHeader>(
            FrontierPaths.worldHeader(this.meta.worldId)
          );
          if (!headerSnap.exists || !headerSnap.data()) {
            throw new Error(`Frontier world header not found for "${this.meta.worldId}"`);
          }
          authoritativeBaseRev = headerSnap.data()!.worldRevision;
        } catch (readErr) {
          if (readErr instanceof QuotaExhaustedFastFailError && allowWalSpill && this.deps.walStorage) {
            const baseRev = this.walChainNextRevision ?? this.lastKnownWorldRevision;
            const walKey = await this.spillBatchToWal(lease, commitOpId, baseRev, batchEntries);
            flushedChunkKeys.push(...this.finalizeAcknowledgedBatch(batchEntries, baseRev + 1));
            commitOpIds.push(commitOpId);
            flushedViaWalKeys.push(walKey);
            committed = true;
            break;
          }
          throw readErr;
        }

        const expectedAfterRev = authoritativeBaseRev + 1;
        const chunkMutations: ChunkMutation[] = batchEntries.map((entry) => ({
          chunkKey: entry.key,
          data: {
            ...entry.overlaySnapshot,
            lastModifiedWorldRevision: expectedAfterRev,
          } as unknown as Record<string, unknown>,
        }));

        // H5: Verify full serialized transaction payload fits safely under MAX_TX_PAYLOAD_BYTES
        const serializedTxBytes = Buffer.byteLength(JSON.stringify(chunkMutations), 'utf8');
        if (serializedTxBytes > FRONTIER_WORLD_CONSTANTS.MAX_TX_PAYLOAD_BYTES) {
          throw new ChunkOverlayLimitError(
            `Flush batch payload (${serializedTxBytes} bytes) exceeds MAX_TX_PAYLOAD_BYTES (${FRONTIER_WORLD_CONSTANTS.MAX_TX_PAYLOAD_BYTES} bytes)`
          );
        }

        const payloadSha256 = computeSha256Hex(Buffer.from(JSON.stringify(chunkMutations), 'utf8'));
        const expectedOpMeta: ExpectedAppliedOpMeta = {
          commitOpId,
          manifestId: null,
          partIndex: null,
          partCount: null,
          payloadSha256,
          worldRevisionBefore: authoritativeBaseRev,
          worldRevisionAfter: expectedAfterRev,
          currentLeaseEpoch: lease.epoch,
        };

        try {
          const outcome = await this.deps.txRunner.runProtectedTx(
            lease,
            {
              allowedWorldStates: ['READY'],
              requireRecoveryGen: false,
            },
            {
              readAndValidate: async (tx, worldSnap) => {
                const appliedSnap = await tx.get(
                  FrontierPaths.appliedOp(this.meta.worldId, commitOpId)
                );
                return {
                  alreadyApplied: appliedSnap.exists,
                  worldHeader: worldSnap.data()!,
                  serverReadMs: worldSnap.readTime.toMillis(),
                };
              },
              stageWrites: (tx, ctx) => {
                if (ctx.alreadyApplied) {
                  return {
                    status: 'COMMITTED_OK' as const,
                    worldRevisionAfter: ctx.worldHeader.worldRevision,
                  };
                }

                // H2: Abort write staging (0 writes) if another writer moved worldRevision between
                // pre-read and tx execution, so `expectedOpMeta` NEVER drifts from `applied_ops`!
                if (ctx.worldHeader.worldRevision !== authoritativeBaseRev) {
                  return {
                    status: 'REVISION_MOVED' as const,
                    worldRevisionAfter: ctx.worldHeader.worldRevision,
                  };
                }

                const nextRev = authoritativeBaseRev + 1;
                for (let i = 0; i < batchEntries.length; i++) {
                  const entry = batchEntries[i];
                  tx.set(
                    FrontierPaths.chunk(this.meta.worldId, entry.key),
                    chunkMutations[i].data,
                    { merge: false }
                  );
                }

                const ledgerRecord = FrontierLedger.buildRecord({
                  commitOpId,
                  manifestId: null,
                  partIndex: null,
                  partCount: null,
                  payloadSha256,
                  worldRevisionBefore: authoritativeBaseRev,
                  worldRevisionAfter: nextRev,
                  leaseEpoch: lease.epoch,
                  source: 'LIVE',
                  appliedAtReadTimeMs: ctx.serverReadMs,
                  walKey: null,
                });
                tx.create(
                  FrontierPaths.appliedOp(this.meta.worldId, commitOpId),
                  ledgerRecord as unknown as Record<string, unknown>
                );

                tx.update(FrontierPaths.worldHeader(this.meta.worldId), {
                  worldRevision: nextRev,
                  lastCommitOpId: commitOpId,
                  leaseExpiresAtServerMs: ctx.serverReadMs + lease.activeTtlMs,
                });

                return {
                  status: 'COMMITTED_OK' as const,
                  worldRevisionAfter: nextRev,
                };
              },
            },
            expectedOpMeta
          );

          if (outcome.status === 'COMMITTED' && outcome.result.status === 'REVISION_MOVED') {
            this.lastKnownWorldRevision = outcome.result.worldRevisionAfter;
            if (attempt === MAX_REVISION_SYNC_RETRIES - 1) {
              throw new Error(
                `Exceeded ${MAX_REVISION_SYNC_RETRIES} revision synchronization retries flushing world "${this.meta.worldId}"`
              );
            }
            continue;
          }

          this.lastKnownWorldRevision =
            outcome.status === 'COMMITTED' ? outcome.result.worldRevisionAfter : expectedAfterRev;

          const ackedKeys = this.finalizeAcknowledgedBatch(batchEntries, this.lastKnownWorldRevision);
          flushedChunkKeys.push(...ackedKeys);
          commitOpIds.push(commitOpId);
          committed = true;
          break;
        } catch (err) {
          if (err instanceof QuotaExhaustedFastFailError && allowWalSpill && this.deps.walStorage) {
            // C1: Spill using exact authoritativeBaseRev & same commitOpId, then lock out LIVE commits
            const walKey = await this.spillBatchToWal(
              lease,
              commitOpId,
              authoritativeBaseRev,
              batchEntries
            );
            flushedChunkKeys.push(
              ...this.finalizeAcknowledgedBatch(batchEntries, authoritativeBaseRev + 1)
            );
            commitOpIds.push(commitOpId);
            flushedViaWalKeys.push(walKey);
            committed = true;
            break;
          }
          throw err;
        }
      }

      if (!committed) {
        throw new Error(`Failed to commit dirty chunk batch for world "${this.meta.worldId}"`);
      }
    }

    return {
      flushedChunkKeys,
      commitOpIds,
      flushedViaWalKeys,
      remainingDirtyCount: this.chunkManager.getAccountingSnapshot().dirtyChunks,
      worldRevisionAfter: this.lastKnownWorldRevision,
      walSpilledDrainRequired: this.walSpilledDrainRequired,
    };
  }

  /**
   * C1 + H5: Executes a strictly fenced emergency WAL spill PUT.
   * - Verifies `!lease.isLost()` AND `clock.nowNs() < lease.localFenceDeadlineNs` BEFORE writing.
   * - Serializes `lastModifiedWorldRevision = baseWorldRevision + 1` into every chunk overlay.
   * - Validates payload structure (`validateFrontierPartPayload`), uncompressed size (`<= MAX_TX_PAYLOAD_BYTES`),
   *   and compressed size (`<= MAX_PART_BYTES`).
   * - Activates `walSpilledDrainRequired = true` and advances `walChainNextRevision` ONLY after PUT resolves.
   */
  private async spillBatchToWal(
    lease: ActiveLeaseHandle,
    commitOpId: string,
    baseWorldRevision: number,
    batchEntries: readonly DirtyBatchEntry[]
  ): Promise<string> {
    if (!this.deps.walStorage) {
      throw new WalDrainRequiredError(
        `Cannot spill dirty batch to WAL for world "${this.meta.worldId}": walStorage not configured`
      );
    }

    // C1: Mandatory lease fencing BEFORE any WAL PUT
    if (lease.isLost() || this.clock.nowNs() >= lease.localFenceDeadlineNs) {
      if (!lease.isLost()) {
        lease.markLostAndFreeze('LEASE_FENCE_EXPIRED_BEFORE_WAL_SPILL');
      }
      throw new LeaseLostError(
        `Lease fence expired before WAL spill for world "${this.meta.worldId}" (epoch=${lease.epoch}): ` +
          `${lease.lostReason ?? 'LOCAL_FENCE_EXPIRED'}`
      );
    }

    const nextWorldRevision = baseWorldRevision + 1;
    const chunkMutations: ChunkMutation[] = batchEntries.map((entry) => ({
      chunkKey: entry.key,
      data: {
        ...entry.overlaySnapshot,
        lastModifiedWorldRevision: nextWorldRevision,
      } as unknown as Record<string, unknown>,
    }));

    const partPayload: FrontierPartPayload = {
      commitOpId,
      manifestId: null,
      partIndex: null,
      partCount: null,
      worldId: this.meta.worldId,
      leaseEpoch: lease.epoch,
      baseWorldRevision,
      spillMode: 'EMERGENCY_QUOTA_SPILL',
      sectorMutations: [],
      playerMutations: [],
      chunkMutations,
    };

    // M4 + H5: Validate payload schema & size bounds before writing to WAL
    const uncompressedBytes = Buffer.byteLength(JSON.stringify(partPayload), 'utf8');
    if (uncompressedBytes > FRONTIER_WORLD_CONSTANTS.MAX_TX_PAYLOAD_BYTES) {
      throw new ChunkOverlayLimitError(
        `WAL spill uncompressed payload (${uncompressedBytes} bytes) exceeds MAX_TX_PAYLOAD_BYTES (${FRONTIER_WORLD_CONSTANTS.MAX_TX_PAYLOAD_BYTES} bytes)`
      );
    }

    const { compressed, sha256: walSha } = encodeGzipJson(partPayload);
    if (compressed.byteLength > FRONTIER_WORLD_CONSTANTS.MAX_PART_BYTES) {
      throw new ChunkOverlayLimitError(
        `WAL spill compressed payload (${compressed.byteLength} bytes) exceeds MAX_PART_BYTES (${FRONTIER_WORLD_CONSTANTS.MAX_PART_BYTES} bytes)`
      );
    }

    validateFrontierPartPayload(partPayload, {
      worldId: this.meta.worldId,
      commitOpId,
      manifestId: null,
      partIndex: null,
      partCount: null,
      baseWorldRevision,
      maxDocs: FRONTIER_WORLD_CONSTANTS.MAX_PART_DOCS,
      maxCompressedBytes: FRONTIER_WORLD_CONSTANTS.MAX_PART_BYTES,
      actualCompressedBytes: compressed.byteLength,
      worldPreset: this.meta.preset,
    });

    const walKey = WalKeyBuilder.singlePending(
      this.meta.worldId,
      lease.epoch,
      baseWorldRevision,
      commitOpId
    );

    await this.deps.walStorage.putObject(walKey, compressed, 'application/gzip', {
      commitOpId,
      worldId: this.meta.worldId,
      leaseEpoch: String(lease.epoch),
      baseWorldRevision: String(baseWorldRevision),
      payloadSha256: walSha,
      spillMode: 'EMERGENCY_QUOTA_SPILL',
    });

    // Advance WAL drain state ONLY after durable WAL PUT confirmation
    this.walSpilledDrainRequired = true;
    this.walChainNextRevision = nextWorldRevision;
    this.lastKnownWorldRevision = nextWorldRevision;
    return walKey;
  }

  private buildCommitOpId(leaseEpoch: number): string {
    return `chunk_flush_e${leaseEpoch}_s${this.flushSequence}_${randomBytes(4).toString('hex')}`;
  }

  private partitionDirtyEntries(
    entries: readonly DirtyBatchEntry[],
    maxDocsPerBatch: number,
    maxBatchPayloadBytes: number
  ): DirtyBatchEntry[][] {
    const batches: DirtyBatchEntry[][] = [];
    let current: DirtyBatchEntry[] = [];
    let currentBytes = 0;

    for (const entry of entries) {
      const wouldExceedDocs = current.length >= maxDocsPerBatch;
      const wouldExceedBytes =
        current.length > 0 && currentBytes + entry.serializedBytes > maxBatchPayloadBytes;

      if (wouldExceedDocs || wouldExceedBytes) {
        batches.push(current);
        current = [];
        currentBytes = 0;
      }

      current.push(entry);
      currentBytes += entry.serializedBytes;
    }

    if (current.length > 0) {
      batches.push(current);
    }
    return batches;
  }

  /**
   * Clears dirty state ONLY for chunks whose `overlayVersion` did not advance while flushing,
   * and delegates durable ACK to `FrontierChunkManager`.
   */
  private finalizeAcknowledgedBatch(
    batchEntries: ReadonlyArray<DirtyBatchEntry>,
    persistedWorldRevision: number
  ): string[] {
    const cleanableKeys: string[] = [];
    for (const entry of batchEntries) {
      const liveDirty = this.dirtyOverlays.get(entry.key);
      if (liveDirty && liveDirty.overlayVersion === entry.versionSnapshot) {
        this.dirtyOverlays.delete(entry.key);
        const loaded = this.loadedChunks.get(entry.key);
        if (loaded) {
          const syncedOverlay: PersistentChunkOverlay = {
            ...entry.overlaySnapshot,
            lastModifiedWorldRevision: persistedWorldRevision,
          };
          const recomposed = composeChunkWithOverlay(loaded.baseTerrain, syncedOverlay);
          this.loadedChunks.set(entry.key, recomposed);
          this.chunkManager.updateChunkEstimatedBytes(entry.key, recomposed.estimatedBytes);
        }
        cleanableKeys.push(entry.key);
      }
    }

    if (cleanableKeys.length > 0) {
      this.chunkManager.acknowledgeChunksPersisted(cleanableKeys);
    }
    return cleanableKeys;
  }

  public getRuntimeStats(): WorldEngineRuntimeStats {
    return {
      worldId: this.meta.worldId,
      worldName: this.meta.worldName,
      seed: this.meta.seed,
      preset: this.meta.preset,
      radiusChunks: this.bounds.radiusChunks,
      totalPossibleChunks: this.bounds.totalChunks,
      hydratedChunkCount: this.loadedChunks.size,
      inFlightLoadCount: this.inFlightLoads.size,
      dirtyOverlayCount: this.dirtyOverlays.size,
      walSpilledDrainRequired: this.walSpilledDrainRequired,
      estimatedResidentBytes: this.chunkManager.getEstimatedResidentBytes(),
      accounting: this.chunkManager.getAccountingSnapshot(),
    };
  }
}
