/**
 * GEOMETRIC ARENA: FRONTIER — OfflineFrontierRoom (Local World Session, Exploration, Mining & Auto-Save Controller)
 *
 * Single authoritative session controller shared by `FrontierScene` (Phaser) and headless tests:
 * - Loads/creates worlds by `worldId` from `FrontierOfflinePersistence` (IndexedDB).
 * - Deterministically composes procedural chunks + persisted `PersistentChunkOverlay` with bounded LRU cache (<= 80 chunks).
 * - Tracks ship position & chunk discovery without per-frame IndexedDB writes.
 * - Executes progressive Shift-mining with strict range check, depletion guard, energy consumption,
 *   and pulse deduplication so rewards are NEVER duplicated.
 * - Debounced auto-save + single-flight write lock + dirty retention on error + confirmed `flushAndClose()`.
 */

import {
  FrontierOfflinePersistence,
  defaultFrontierOfflinePersistence,
} from './FrontierOfflinePersistence';
import {
  FRONTIER_OFFLINE_LIMITS,
  FrontierOfflinePersistenceError,
  applyOfflineChunkOverlayDelta,
  cloneOfflineWorldBundle,
  deriveOfflineSeedMaterial,
  formatChunkKey,
  getOfflineWorldBounds,
  hasPersistentOverlayModifications,
  isChunkWithinOfflineBounds,
  isValidLocalChunkOffset,
  parseChunkKeyStrict,
  sampleOfflineChunkBiome,
  worldPxToOfflineChunkCoord,
  type ChunkOverlayDelta,
  type CreateOfflineWorldInput,
  type FrontierColonyEnergyState,
  type FrontierColonyState,
  type FrontierDoorState,
  type FrontierOfflineWorldBundle,
  type FrontierOfflineWorldDocument,
  type FrontierResourcesState,
  type FrontierStructureKind,
  type FrontierStructureLayer,
  type FrontierStructurePlacementMode,
  type FrontierStructureRecord,
  type FrontierWallEdgeSide,
  type NormalizedOfflineSeedMaterial,
  type OfflineChunkBiomePreview,
  type PersistentChunkOverlay,
  type SaveOfflineWorldResult,
} from './FrontierOfflineTypes';
import {
  FRONTIER_MINING_CONFIG,
  asteroidRemainingAttrKey,
  evaluateAsteroidMiningRange,
  generateOfflineComposedChunk,
  type MineableResourceKind,
  type OfflineAsteroidNode,
  type OfflineComposedChunk,
} from './FrontierOfflineWorldGenerator';
import {
  FRONTIER_EXPLORATION_CONFIG,
  evaluatePoiInteractRange,
  poiStateAttrKey,
  type FrontierPoiRewardBundle,
  type OfflinePoiNode,
} from './FrontierPoiSystem';
import {
  FRONTIER_BUILD_CONFIG,
  canLayersOverlapOnSameCell,
  computeCanonicalEdgeGeometry,
  edgeSideLabelEs,
  formatGridCellKey,
  getFrontierBuildBlueprint,
  hasEnoughResourcesForCost,
  isPlatformKind,
  normalizeBuildRotation,
  resolveTargetPlatformCorner,
  resolveTargetPlatformEdge,
  snapWorldToBuildGrid,
  type BuildRotationDeg,
  type CanonicalEdgeGeometry,
  type FrontierBuildBlueprint,
  type FrontierModularBlueprintId,
} from './FrontierBuildCatalog';
import {
  FRONTIER_PHYSICS_CONFIG,
  collectFrontierSolidColliders,
  findSafeInitialSpawnPosition,
  resolveCircleMovementCollisions,
  type CircleMovementCollisionResult,
  type FrontierSolidCollider,
} from './FrontierCollisionPhysics';
import {
  FRONTIER_COLONY_CONFIG,
  FRONTIER_RESOURCE_DISPLAY_LABELS,
  advanceColonyEnergySimulation,
  applyColonyPowerGridEvaluation,
  computeColonyStorageSummary,
  createInitialColonyEnergyState,
  createInitialDepotStorageState,
  ensureDepotStorageState,
  evaluateColonyPowerGrid,
  getDepotRemainingCapacity,
  getDepotUsedUnits,
  getFrontierWorkstationRecipe,
  getShipResourceAmount,
  getStructurePowerProfile,
  hasResourcesForWorkstationRecipe,
  isStorableResourceKey,
  resolveStructureWorldPosition,
  setShipResourceAmount,
  type ColonyStorageSummary,
  type FrontierStorableResourceKey,
  type FrontierWorkstationRecipe,
} from './FrontierColonyEconomy';
import {
  ENEMY_MOTION_STEP_MS,
  ENEMY_MOTION_SUBSTEPS_PER_QUANTUM,
  FRONTIER_DEFENSE_CONFIG,
  advanceColonyDefenseTick,
  advanceColonyEnemyKinematicsStep,
  applyDamageToTarget,
  clearEnemyNavigationCache,
  computeWaveEnemyCount,
  createDefaultThreatConfig,
  createEnemyForWave,
  deductResourcesForCost,
  ensureColonyThreatState,
  getEnemyVisualTransform,
  getStructureArmor,
  hasResourcesForCost,
  notifyEnemyHitVisual,
  previewTargetRepair,
  syncColonyHealthStatus,
  type ApplyDamageResult,
  type DefenseTickResult,
  type EnemyVisualTransform,
  type FrontierCombatVisualEvent,
  type RepairPreview,
} from './FrontierColonyDefense';
import type {
  FrontierColonyProgressionState,
  FrontierColonyThreatState,
  FrontierEnemyArchetype,
  FrontierEnemyRecord,
  FrontierThreatConfig,
} from './FrontierOfflineTypes';
import type { FrontierResourceCost } from './FrontierBuildCatalog';
import {
  FRONTIER_PROGRESSION_CONFIG,
  getRequiredRankForBlueprint,
  getRequiredRankForRecipe,
} from './FrontierProgressionCatalog';
import {
  acceptColonyMission,
  claimColonyMissionReward,
  ensureColonyProgressionState,
  getProgressionSnapshotCopy,
  isBlueprintUnlockedForWorld,
  isRecipeUnlockedForWorld,
  promoteColonyRank as promoteColonyRankCore,
  recordColonyProgressionEvent,
  setColonyMissionTracked,
  type AcceptMissionResult,
  type ClaimMissionRewardResult,
  type ColonyRankPromotionStatus,
  type FrontierProgressionEvent,
  type FrontierProgressionNotification,
  type PromoteColonyRankResult,
} from './FrontierColonyProgression';

export type OfflineSaveStatus = 'SAVED' | 'DIRTY' | 'SAVING' | 'ERROR';

export type MiningRejectionReason =
  | 'SESSION_CLOSED'
  | 'NO_TARGET_IN_RANGE'
  | 'ASTEROID_NOT_FOUND'
  | 'OUT_OF_RANGE'
  | 'ASTEROID_DEPLETED'
  | 'INSUFFICIENT_ENERGY'
  | 'DUPLICATE_PULSE';

export interface MiningPulseResult {
  readonly accepted: boolean;
  readonly reason?: MiningRejectionReason;
  readonly asteroidId: string | null;
  readonly chunkKey: string | null;
  readonly resourceKind: MineableResourceKind | null;
  readonly extractedAmount: number;
  readonly energyConsumed: number;
  readonly remainingYield: number;
  readonly depleted: boolean;
}

export interface MiningTargetScanResult {
  /** Best valid mineable asteroid currently within mining range. */
  readonly target: OfflineAsteroidNode | null;
  readonly surfaceDistancePx: number | null;
  /** Closest depleted asteroid inside mining range (used to show clear feedback if no live target). */
  readonly nearestDepletedInRange: OfflineAsteroidNode | null;
  /** Closest live asteroid outside mining range (used for distance guidance). */
  readonly nearestOutOfRange: {
    readonly asteroid: OfflineAsteroidNode;
    readonly surfaceDistancePx: number;
  } | null;
}

export type MiningStepStatus =
  | 'IDLE'
  | 'MINING'
  | 'EXTRACTED'
  | 'NO_TARGET_IN_RANGE'
  | 'OUT_OF_RANGE'
  | 'ASTEROID_DEPLETED'
  | 'INSUFFICIENT_ENERGY';

export interface MiningStepResult {
  readonly status: MiningStepStatus;
  readonly isMiningActive: boolean;
  readonly target: OfflineAsteroidNode | null;
  readonly surfaceDistancePx: number | null;
  readonly progressRatio: number;
  readonly feedbackMessage: string | null;
  readonly pulseResult: MiningPulseResult | null;
}

export interface ColonyRechargeResult {
  readonly accepted: boolean;
  readonly reason?: 'OUT_OF_COLONY_RANGE' | 'ALREADY_FULL';
  readonly restoredAmount: number;
  readonly energyAfter: number;
}

export interface OfflineFrontierRoomOptions {
  readonly persistence?: FrontierOfflinePersistence;
  /** Debounce interval for auto-save in ms (default 1500ms; never every frame). */
  readonly autoSaveDebounceMs?: number;
  readonly nowMs?: () => number;
}

export interface OfflineFrontierRoomSnapshot {
  readonly world: FrontierOfflineWorldDocument;
  readonly modifiedChunks: Record<string, PersistentChunkOverlay>;
  readonly saveStatus: OfflineSaveStatus;
  readonly isDirty: boolean;
  readonly isSaving: boolean;
  readonly isClosed: boolean;
  readonly simulationPaused: boolean;
  readonly lastSavedRevision: number;
  readonly lastSavedAtMs: number;
  readonly pendingDirtyChunkCount: number;
  readonly lastErrorMessage: string | null;
  readonly lastErrorCode: string | null;
}

export interface BuildOfflineStructureInput {
  readonly structureId?: string;
  readonly kind: FrontierStructureKind;
  readonly name: string;
  readonly cx: number;
  readonly cy: number;
  readonly localX: number;
  readonly localY: number;
  readonly maxHp?: number;
  readonly cost?: Partial<
    Pick<FrontierResourcesState, 'alloy' | 'energy' | 'crystal' | 'minerals' | 'biomass'>
  >;
}

export type BuildPlacementRejectionReason =
  | 'SESSION_CLOSED'
  | 'UNKNOWN_BLUEPRINT'
  | 'BLUEPRINT_LOCKED'
  | 'UNIQUE_CORE_EXISTS'
  | 'DUPLICATE_REQUEST'
  | 'INVALID_COORDINATES'
  | 'OUT_OF_WORLD_BOUNDS'
  | 'OUT_OF_BUILD_RANGE'
  | 'REQUIRES_PLATFORM_EDGE'
  | 'OVERLAPS_COLONY_CORE'
  | 'OVERLAPS_ASTEROID'
  | 'OVERLAPS_STRUCTURE'
  | 'STRUCTURE_LIMIT_REACHED'
  | 'INSUFFICIENT_RESOURCES';

export interface ModularPlacementInput {
  readonly blueprintId: FrontierModularBlueprintId;
  readonly worldX: number;
  readonly worldY: number;
  readonly rotationDeg?: number;
  /** Optional explicit cardinal border side (NORTH/SOUTH/EAST/WEST) for EDGE blueprints. */
  readonly edgeSide?: FrontierWallEdgeSide;
  /** When true, prefers explicit rotationDeg cardinal side over magnetic nearest-border snapping. */
  readonly preferManualRotation?: boolean;
  /** Optional idempotency token preventing duplicate construction on rapid double-click. */
  readonly placementRequestId?: string;
}

export interface ModularPlacementPreview {
  readonly valid: boolean;
  readonly reason?: BuildPlacementRejectionReason;
  readonly message: string;
  readonly blueprint: FrontierBuildBlueprint | null;
  readonly placementMode: FrontierStructurePlacementMode;
  readonly gridX: number;
  readonly gridY: number;
  readonly worldX: number;
  readonly worldY: number;
  readonly cx: number;
  readonly cy: number;
  readonly chunkKey: string;
  readonly localX: number;
  readonly localY: number;
  readonly rotationDeg: BuildRotationDeg;
  readonly edgeSide?: FrontierWallEdgeSide;
  readonly edgeKey?: string;
  readonly replacesStructureId?: string | null;
  readonly distanceFromShipPx: number;
  readonly affordable: boolean;
  readonly linkedToCore: boolean;
}

export interface PlaceModularStructureResult {
  readonly accepted: boolean;
  readonly reason?: BuildPlacementRejectionReason;
  readonly message: string;
  readonly structure: FrontierStructureRecord | null;
  readonly replacedStructureId?: string | null;
  readonly preview: ModularPlacementPreview;
}

export interface ToggleGateDoorResult {
  readonly accepted: boolean;
  readonly reason?: 'SESSION_CLOSED' | 'NOT_FOUND' | 'NOT_A_GATE' | 'GATE_DAMAGED';
  readonly message: string;
  readonly structureId: string;
  readonly doorState: FrontierDoorState | null;
}

export type StorageTransferDirection = 'SHIP_TO_DEPOT' | 'DEPOT_TO_SHIP';

export type StorageTransferRejectionReason =
  | 'SESSION_CLOSED'
  | 'DUPLICATE_TRANSFER_REQUEST'
  | 'DEPOT_NOT_FOUND'
  | 'INVALID_RESOURCE'
  | 'INVALID_AMOUNT'
  | 'DEPOT_DAMAGED'
  | 'INSUFFICIENT_RESOURCES'
  | 'INSUFFICIENT_STORAGE_SPACE';

export interface StorageTransferInput {
  readonly depotId: string;
  readonly resourceKey: FrontierStorableResourceKey;
  readonly amount: number;
  readonly direction: StorageTransferDirection;
  readonly transferRequestId?: string;
}

export interface StorageTransferResult {
  readonly accepted: boolean;
  readonly reason?: StorageTransferRejectionReason;
  readonly message: string;
  readonly depotId: string;
  readonly resourceKey: FrontierStorableResourceKey;
  readonly movedAmount: number;
  readonly shipAmountAfter: number;
  readonly depotAmountAfter: number;
  readonly depotUsedAfter: number;
  readonly depotCapacity: number;
}

export type WorkstationCraftRejectionReason =
  | 'SESSION_CLOSED'
  | 'DUPLICATE_CRAFT_REQUEST'
  | 'UNKNOWN_RECIPE'
  | 'RECIPE_LOCKED'
  | 'NO_WORKSTATION'
  | 'WORKSTATION_DISCONNECTED'
  | 'WORKSTATION_NO_POWER'
  | 'WORKSTATION_DAMAGED'
  | 'INSUFFICIENT_RESOURCES'
  | 'INSUFFICIENT_ENERGY';

export interface WorkstationCraftInput {
  readonly recipeId: string;
  readonly workstationId?: string;
  readonly craftRequestId?: string;
}

export interface WorkstationCraftResult {
  readonly accepted: boolean;
  readonly reason?: WorkstationCraftRejectionReason;
  readonly message: string;
  readonly recipe: FrontierWorkstationRecipe | null;
  readonly workstationId: string | null;
  readonly outputKey: FrontierStorableResourceKey | null;
  readonly outputAmount: number;
  readonly energySpent: number;
  readonly energyReserveAfter: number;
}

export interface ColonySimulationStepReport {
  readonly ticksExecuted: number;
  readonly advancedMs: number;
  readonly motionSubstepsExecuted: number;
  readonly motionInterpolationAlpha: number;
  readonly paused: boolean;
  readonly energyState: FrontierColonyEnergyState;
  readonly gridStatusChanged: boolean;
  readonly threatState: FrontierColonyThreatState;
  readonly turretShotsCount: number;
  readonly enemyAttacksCount: number;
  readonly spawnedEnemyIds: string[];
  readonly defeatedEnemyIds: string[];
  readonly destroyedStructureIds: string[];
  readonly waveStarted: number | null;
  readonly waveCleared: number | null;
  readonly defeatTriggered: boolean;
}

export type StructureRepairRejectionReason =
  | 'SESSION_CLOSED'
  | 'DUPLICATE_REPAIR_REQUEST'
  | 'NOT_FOUND'
  | 'ALREADY_FULL_HP'
  | 'INSUFFICIENT_RESOURCES';

export interface StructureRepairInput {
  readonly targetId: string;
  readonly repairRequestId?: string;
}

export interface StructureRepairResult {
  readonly accepted: boolean;
  readonly reason?: StructureRepairRejectionReason;
  readonly message: string;
  readonly targetId: string;
  readonly isCore: boolean;
  readonly hpBefore: number;
  readonly hpAfter: number;
  readonly maxHp: number;
  readonly costPaid: FrontierResourceCost;
}

export interface CoreRecoveryResult {
  readonly accepted: boolean;
  readonly reason?: 'SESSION_CLOSED' | 'NOT_DEFEATED' | 'DUPLICATE_REPAIR_REQUEST';
  readonly message: string;
  readonly coreHpAfter: number;
  readonly coreMaxHp: number;
  readonly costPaid: FrontierResourceCost;
  readonly emergencyProtocolUsed: boolean;
}

export interface SpawnThreatEnemyInput {
  readonly archetype?: FrontierEnemyArchetype;
  readonly x?: number;
  readonly y?: number;
  readonly hp?: number;
  readonly waveNumber?: number;
}

export interface SpawnThreatEnemyResult {
  readonly accepted: boolean;
  readonly reason?: 'SESSION_CLOSED' | 'MAX_ENEMIES_REACHED' | 'COLONY_DEFEATED';
  readonly message: string;
  readonly enemy: FrontierEnemyRecord | null;
}

export type ScannerPulseRejectionReason =
  | 'SESSION_CLOSED'
  | 'COOLDOWN_ACTIVE'
  | 'INSUFFICIENT_ENERGY';

export interface ScannerPulseResult {
  readonly accepted: boolean;
  readonly reason?: ScannerPulseRejectionReason;
  readonly message: string;
  readonly originX: number;
  readonly originY: number;
  readonly radiusPx: number;
  readonly energyConsumed: number;
  readonly energyAfter: number;
  readonly cooldownRemainingMs: number;
  readonly newlyDiscoveredChunkKeys: readonly string[];
  readonly newlyScannedPois: readonly OfflinePoiNode[];
  readonly detectedPois: readonly OfflinePoiNode[];
  readonly nearestUnclaimedPoi: OfflinePoiNode | null;
  readonly richDepositCount: number;
}

export type PoiInteractRejectionReason =
  | 'SESSION_CLOSED'
  | 'DUPLICATE_CLAIM_REQUEST'
  | 'POI_NOT_FOUND'
  | 'OUT_OF_RANGE'
  | 'ALREADY_CLAIMED';

export interface PoiInteractResult {
  readonly accepted: boolean;
  readonly reason?: PoiInteractRejectionReason;
  readonly message: string;
  readonly poi: OfflinePoiNode | null;
  readonly rewardGranted: FrontierPoiRewardBundle | null;
  readonly newlyRevealedChunkKeys: readonly string[];
  readonly newlyScannedPois: readonly OfflinePoiNode[];
  readonly energyAfter: number;
}

export interface SectorMapChunkEntry {
  readonly chunkKey: string;
  readonly cx: number;
  readonly cy: number;
  readonly originX: number;
  readonly originY: number;
  readonly centerX: number;
  readonly centerY: number;
  readonly sizePx: number;
  readonly biome: OfflineChunkBiomePreview;
  readonly pois: readonly OfflinePoiNode[];
  readonly liveAsteroidCount: number;
  readonly totalAsteroidCount: number;
  readonly hasStructures: boolean;
}

export interface SectorMapOverview {
  readonly worldName: string;
  readonly preset: FrontierOfflineWorldDocument['preset'];
  readonly bounds: ReturnType<typeof getOfflineWorldBounds>;
  readonly chunkSizePx: number;
  readonly colonyCoreX: number;
  readonly colonyCoreY: number;
  readonly playerX: number;
  readonly playerY: number;
  readonly playerChunkKey: string;
  readonly discoveredChunks: readonly SectorMapChunkEntry[];
  readonly discoveredPois: readonly OfflinePoiNode[];
  readonly totalDiscoveredChunks: number;
  readonly scannedPoiCount: number;
  readonly claimedPoiCount: number;
  readonly unclaimedPoiCount: number;
  readonly biomeCounts: Readonly<Record<string, number>>;
}

export type OfflineRoomListener = (snapshot: OfflineFrontierRoomSnapshot) => void;

const POSITION_CHECKPOINT_DISTANCE_PX = 180;
const POSITION_CHECKPOINT_MIN_INTERVAL_MS = 2000;
const ENERGY_CHECKPOINT_DELTA = 2;
const ENERGY_CHECKPOINT_INTERVAL_MS = 5000;
const MAX_TRACKED_PULSE_IDS = 256;
const MAX_TRACKED_BUILD_REQUEST_IDS = 256;
const MAX_TRACKED_COLONY_REQUEST_IDS = 256;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export class OfflineFrontierRoom {
  private readonly persistence: FrontierOfflinePersistence;
  private readonly autoSaveDebounceMs: number;
  private readonly nowMs: () => number;
  private readonly seedMaterial: NormalizedOfflineSeedMaterial;
  private readonly listeners = new Set<OfflineRoomListener>();

  private bundle: FrontierOfflineWorldBundle;
  private lastSavedRevision: number;
  private lastSavedAtMs: number;
  private isDirty = false;
  private isSaving = false;
  private isClosed = false;
  private pendingFollowUpSave = false;
  private lastErrorMessage: string | null = null;
  private lastErrorCode: string | null = null;

  // Tracked ship position checkpoint so flight never triggers per-frame saves
  private lastPersistedShipX: number;
  private lastPersistedShipY: number;
  private lastPositionMarkMs = 0;

  // Bounded LRU cache of generated composed chunks (<= FRONTIER_MINING_CONFIG.MAX_CACHED_CHUNKS)
  private readonly chunkCache = new Map<string, OfflineComposedChunk>();

  // Progressive mining state & anti-duplication pulse registry
  private activeMiningAsteroidId: string | null = null;
  private miningAccumulatorMs = 0;
  private miningPulseSeq = 0;
  private readonly appliedPulseIds = new Set<string>();
  private readonly appliedPulseIdOrder: string[] = [];

  // Anti-duplication registry for modular construction requests (double-click guard)
  private readonly appliedBuildRequestIds = new Set<string>();
  private readonly appliedBuildRequestIdOrder: string[] = [];

  // Stage 4/5: deterministic colony simulation (250ms quanta) + synchronized 60 Hz continuous enemy kinematics
  private motionAccumulatorMs = 0;
  private motionSubstepCounter = 0;
  private simulationPaused = false;
  private lastPersistedEnergyReserve = 0;
  private lastPersistedSimClockMs = 0;
  private readonly appliedTransferRequestIds = new Set<string>();
  private readonly appliedTransferRequestIdOrder: string[] = [];
  private readonly appliedCraftRequestIds = new Set<string>();
  private readonly appliedCraftRequestIdOrder: string[] = [];

  // Stage 5: defense repair deduplication & bounded combat visual event queue
  private readonly appliedRepairRequestIds = new Set<string>();
  private readonly appliedRepairRequestIdOrder: string[] = [];
  private pendingCombatEvents: FrontierCombatVisualEvent[] = [];

  // Stage 6: progression reward/promotion deduplication & discrete notification queue
  private readonly appliedClaimRequestIds = new Set<string>();
  private readonly appliedClaimRequestIdOrder: string[] = [];
  private readonly appliedPromoteRequestIds = new Set<string>();
  private readonly appliedPromoteRequestIdOrder: string[] = [];
  private pendingProgressionNotifications: FrontierProgressionNotification[] = [];

  // Stage 7.2: ship scanner cooldown & idempotent POI claim registry
  private lastScannerPulseAtMs = Number.NEGATIVE_INFINITY;
  private readonly appliedPoiClaimRequestIds = new Set<string>();
  private readonly appliedPoiClaimRequestIdOrder: string[] = [];

  private readonly dirtyChunkKeys = new Set<string>();
  private readonly deletedChunkKeys = new Set<string>();
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private activeSavePromise: Promise<SaveOfflineWorldResult | null> | null = null;
  private structureCounter = 0;

  private constructor(
    initialBundle: FrontierOfflineWorldBundle,
    options?: OfflineFrontierRoomOptions
  ) {
    this.persistence = options?.persistence ?? defaultFrontierOfflinePersistence;
    this.autoSaveDebounceMs = Math.max(0, options?.autoSaveDebounceMs ?? 1500);
    this.nowMs = options?.nowMs ?? (() => Date.now());
    this.bundle = cloneOfflineWorldBundle(initialBundle);
    this.seedMaterial = deriveOfflineSeedMaterial(this.bundle.world.seed);
    this.lastSavedRevision = this.bundle.world.worldRevision;
    this.lastSavedAtMs = this.bundle.world.updatedAtMs;
    this.lastPersistedShipX = this.bundle.world.playerState.x;
    this.lastPersistedShipY = this.bundle.world.playerState.y;

    // Recompute live power grid topology, threat state & honest progression backfill in memory on load
    // (policy: PAUSED_WHILE_OFFLINE — zero offline catch-up production or combat, zero unintended dirty mark).
    ensureColonyThreatState(this.bundle.world);
    this.recomputeColonyPowerGridInMemory();
    ensureColonyProgressionState(this.bundle.world, this.seedMaterial);
    const eg = this.bundle.world.colony.energyGrid!;
    this.lastPersistedEnergyReserve = eg.energyReserve;
    this.lastPersistedSimClockMs = eg.simulationClockMs;
  }

  public static async createNew(
    input: CreateOfflineWorldInput,
    options?: OfflineFrontierRoomOptions
  ): Promise<OfflineFrontierRoom> {
    const persistence = options?.persistence ?? defaultFrontierOfflinePersistence;
    const created = await persistence.createWorld(input);
    return new OfflineFrontierRoom(created, options);
  }

  public static async openExisting(
    worldId: string,
    options?: OfflineFrontierRoomOptions
  ): Promise<OfflineFrontierRoom> {
    const persistence = options?.persistence ?? defaultFrontierOfflinePersistence;
    const loaded = await persistence.loadWorld(worldId);
    return new OfflineFrontierRoom(loaded, options);
  }

  public get worldId(): string {
    return this.bundle.world.worldId;
  }

  public getBounds() {
    return getOfflineWorldBounds(this.bundle.world.preset);
  }

  public getSnapshot(): OfflineFrontierRoomSnapshot {
    const cloned = cloneOfflineWorldBundle(this.bundle);
    let saveStatus: OfflineSaveStatus = 'SAVED';
    if (this.isSaving) {
      saveStatus = 'SAVING';
    } else if (this.lastErrorMessage !== null) {
      saveStatus = 'ERROR';
    } else if (this.isDirty) {
      saveStatus = 'DIRTY';
    }

    return {
      world: cloned.world,
      modifiedChunks: cloned.modifiedChunks,
      saveStatus,
      isDirty: this.isDirty,
      isSaving: this.isSaving,
      isClosed: this.isClosed,
      simulationPaused: this.simulationPaused,
      lastSavedRevision: this.lastSavedRevision,
      lastSavedAtMs: this.lastSavedAtMs,
      pendingDirtyChunkCount: this.dirtyChunkKeys.size + this.deletedChunkKeys.size,
      lastErrorMessage: this.lastErrorMessage,
      lastErrorCode: this.lastErrorCode,
    };
  }

  public subscribe(listener: OfflineRoomListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  private assertOpen(): void {
    if (this.isClosed) {
      throw new FrontierOfflinePersistenceError(
        'VALIDATION_ERROR',
        `OfflineFrontierRoom for "${this.worldId}" is closed`,
        'La sesión del mundo ya fue cerrada.'
      );
    }
  }

  // ============================================================================
  // Procedural Chunk Composition & Bounded LRU Cache
  // ============================================================================

  /**
   * Deterministically previews biome & environmental values for any chunk coordinate
   * directly from the world seed (never saves clean chunks to IndexedDB).
   */
  public previewChunkBiome(cx: number, cy: number): OfflineChunkBiomePreview {
    const bounds = getOfflineWorldBounds(this.bundle.world.preset);
    if (!isChunkWithinOfflineBounds(cx, cy, bounds)) {
      throw new FrontierOfflinePersistenceError(
        'VALIDATION_ERROR',
        `Chunk (${cx},${cy}) outside preset ${bounds.preset} bounds`,
        'Coordenadas de chunk fuera de los límites del mundo.'
      );
    }
    return sampleOfflineChunkBiome(this.seedMaterial, cx, cy);
  }

  /**
   * Returns a composed procedural chunk (base terrain + persisted overlay), cached in a bounded
   * LRU map (max 80 chunks) so memory stays bounded regardless of world preset size.
   */
  public getComposedChunk(cx: number, cy: number): OfflineComposedChunk {
    const bounds = getOfflineWorldBounds(this.bundle.world.preset);
    if (!isChunkWithinOfflineBounds(cx, cy, bounds)) {
      throw new FrontierOfflinePersistenceError(
        'VALIDATION_ERROR',
        `Chunk (${cx},${cy}) outside preset ${bounds.preset} bounds`,
        'Coordenadas de chunk fuera de los límites del mundo.'
      );
    }

    const key = formatChunkKey(cx, cy);
    const cached = this.chunkCache.get(key);
    if (cached) {
      // Refresh LRU recency
      this.chunkCache.delete(key);
      this.chunkCache.set(key, cached);
      return cached;
    }

    const overlay = this.bundle.modifiedChunks[key] ?? null;
    const composed = generateOfflineComposedChunk({
      seedMaterial: this.seedMaterial,
      cx,
      cy,
      bounds,
      overlay,
    });

    this.chunkCache.set(key, composed);
    if (this.chunkCache.size > FRONTIER_MINING_CONFIG.MAX_CACHED_CHUNKS) {
      const oldestKey = this.chunkCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.chunkCache.delete(oldestKey);
      }
    }
    return composed;
  }

  public getCachedChunkCount(): number {
    return this.chunkCache.size;
  }

  /**
   * Returns all in-bounds composed chunks in a square radius around `(x, y)` (default 3x3 window).
   */
  public getVisibleChunksAround(
    x: number,
    y: number,
    radiusChunks: number = 1
  ): OfflineComposedChunk[] {
    const bounds = getOfflineWorldBounds(this.bundle.world.preset);
    const center = worldPxToOfflineChunkCoord(x, y, bounds);
    const r = Math.max(0, Math.min(2, Math.floor(radiusChunks)));
    const chunks: OfflineComposedChunk[] = [];

    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const cx = center.cx + dx;
        const cy = center.cy + dy;
        if (isChunkWithinOfflineBounds(cx, cy, bounds)) {
          chunks.push(this.getComposedChunk(cx, cy));
        }
      }
    }
    return chunks;
  }

  private invalidateChunkCache(key: string): void {
    this.chunkCache.delete(key);
  }

  private markWorldMutated(): void {
    const now = this.nowMs();
    this.bundle.world.worldRevision += 1;
    this.bundle.world.updatedAtMs = Math.max(this.bundle.world.updatedAtMs, now);
    this.bundle.world.lastPlayedAtMs = Math.max(this.bundle.world.lastPlayedAtMs, now);
    this.bundle.world.modifiedChunkCount = Object.keys(this.bundle.modifiedChunks).length;
    this.isDirty = true;
    this.scheduleDebouncedSave();
    this.emit();
  }

  private scheduleDebouncedSave(): void {
    if (this.isClosed) return;
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.autoSaveDebounceMs === 0) {
      void this.saveNow().catch(() => {
        // Error state already captured on snapshot for UI/retry
      });
      return;
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      if (!this.isClosed && this.isDirty) {
        void this.saveNow().catch(() => {
          // Error state already captured on snapshot for UI/retry
        });
      }
    }, this.autoSaveDebounceMs);
  }

  // ============================================================================
  // Exploration, Ship Position Sync & Colony Energy Recharge
  // ============================================================================

  /**
   * High-frequency ship position update designed for 60 FPS Phaser flight:
   * - Updates in-memory `playerState` every call with zero IndexedDB spam.
   * - Automatically discovers newly entered chunks and schedules debounced save.
   * - Checkpoints significant movement (>= 180px every >= 2000ms) for debounced save.
   * - Final exact position is always committed during `flushAndClose()`.
   */
  public syncShipPosition(x: number, y: number): {
    readonly x: number;
    readonly y: number;
    readonly chunkKey: string;
    readonly newlyDiscoveredChunk: boolean;
  } {
    this.assertOpen();
    const bounds = getOfflineWorldBounds(this.bundle.world.preset);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw new FrontierOfflinePersistenceError(
        'VALIDATION_ERROR',
        'Player position must be finite',
        'Posición del piloto inválida.'
      );
    }

    const clampedX = round2(Math.max(-bounds.halfExtentPx, Math.min(bounds.halfExtentPx, x)));
    const clampedY = round2(Math.max(-bounds.halfExtentPx, Math.min(bounds.halfExtentPx, y)));
    const coord = worldPxToOfflineChunkCoord(clampedX, clampedY, bounds);
    const key = formatChunkKey(coord.cx, coord.cy);

    this.bundle.world.playerState.x = clampedX;
    this.bundle.world.playerState.y = clampedY;
    this.bundle.world.playerState.currentChunkKey = key;

    let newlyDiscoveredChunk = false;
    if (!this.bundle.world.discoveredChunkKeys.includes(key)) {
      this.bundle.world.discoveredChunkKeys = [
        ...this.bundle.world.discoveredChunkKeys,
        key,
      ].sort();
      newlyDiscoveredChunk = true;
      const biome = sampleOfflineChunkBiome(this.seedMaterial, coord.cx, coord.cy);
      this.emitProgressionEvent({
        type: 'CHUNK_DISCOVERED',
        chunkKey: key,
        biomeId: biome.biomeId,
      });
    }

    const now = this.nowMs();
    const distFromCheckpoint = Math.hypot(
      clampedX - this.lastPersistedShipX,
      clampedY - this.lastPersistedShipY
    );
    const shouldCheckpointPosition =
      newlyDiscoveredChunk ||
      (distFromCheckpoint >= POSITION_CHECKPOINT_DISTANCE_PX &&
        now - this.lastPositionMarkMs >= POSITION_CHECKPOINT_MIN_INTERVAL_MS);

    if (shouldCheckpointPosition) {
      this.lastPositionMarkMs = now;
      this.markWorldMutated();
    }

    return {
      x: clampedX,
      y: clampedY,
      chunkKey: key,
      newlyDiscoveredChunk,
    };
  }

  public isNearColonyCore(): boolean {
    const core = this.bundle.world.colony.corePosition;
    const p = this.bundle.world.playerState;
    return (
      Math.hypot(p.x - core.x, p.y - core.y) <= FRONTIER_MINING_CONFIG.COLONY_RECHARGE_RADIUS_PX
    );
  }

  public rechargeEnergyAtColony(): ColonyRechargeResult {
    this.assertOpen();
    if (!this.isNearColonyCore()) {
      return {
        accepted: false,
        reason: 'OUT_OF_COLONY_RANGE',
        restoredAmount: 0,
        energyAfter: this.bundle.world.resources.energy,
      };
    }

    const maxEnergy = Math.max(
      FRONTIER_MINING_CONFIG.COLONY_MAX_RECHARGE_ENERGY,
      this.bundle.world.colony.powerCapacity * 2
    );
    const current = this.bundle.world.resources.energy;
    const player = this.bundle.world.playerState;
    const needsHullRepair = player.hp < player.maxHp;
    if (current >= maxEnergy && !needsHullRepair) {
      return {
        accepted: false,
        reason: 'ALREADY_FULL',
        restoredAmount: 0,
        energyAfter: current,
      };
    }

    const next = Math.min(maxEnergy, round2(current + FRONTIER_MINING_CONFIG.COLONY_RECHARGE_AMOUNT));
    const restoredAmount = round2(next - current);
    this.bundle.world.resources.energy = next;
    if (needsHullRepair) {
      player.hp = player.maxHp;
    }
    this.markWorldMutated();

    return {
      accepted: true,
      restoredAmount,
      energyAfter: next,
    };
  }

  // ============================================================================
  // Stage 7.2: Deep Exploration — Active Ship Scanner, POIs & Sector Map
  // ============================================================================

  private recordAppliedPoiClaimRequestId(requestId: string): void {
    this.appliedPoiClaimRequestIds.add(requestId);
    this.appliedPoiClaimRequestIdOrder.push(requestId);
    if (this.appliedPoiClaimRequestIdOrder.length > MAX_TRACKED_COLONY_REQUEST_IDS) {
      const oldest = this.appliedPoiClaimRequestIdOrder.shift();
      if (oldest !== undefined) {
        this.appliedPoiClaimRequestIds.delete(oldest);
      }
    }
  }

  private discoverChunkKeyInMemory(cx: number, cy: number): boolean {
    const key = formatChunkKey(cx, cy);
    if (this.bundle.world.discoveredChunkKeys.includes(key)) {
      return false;
    }
    this.bundle.world.discoveredChunkKeys = [
      ...this.bundle.world.discoveredChunkKeys,
      key,
    ].sort();
    const biome = sampleOfflineChunkBiome(this.seedMaterial, cx, cy);
    this.emitProgressionEvent({
      type: 'CHUNK_DISCOVERED',
      chunkKey: key,
      biomeId: biome.biomeId,
    });
    return true;
  }

  private markPoiScannedInMemory(poi: OfflinePoiNode): OfflinePoiNode | null {
    if (poi.status !== 'UNSCANNED') {
      return null;
    }
    const bounds = getOfflineWorldBounds(this.bundle.world.preset);
    const existingOverlay = this.bundle.modifiedChunks[poi.chunkKey] ?? null;
    const nextRevision = this.bundle.world.worldRevision + 1;
    const updatedOverlay = applyOfflineChunkOverlayDelta({
      existing: existingOverlay,
      cx: poi.cx,
      cy: poi.cy,
      bounds,
      delta: {
        setAttributes: {
          [poiStateAttrKey(poi.poiId)]: 'SCANNED',
        },
      },
      timestampMs: this.nowMs(),
      worldRevision: nextRevision,
      actorId: 'offline-scanner',
    });
    this.bundle.modifiedChunks[poi.chunkKey] = updatedOverlay;
    this.dirtyChunkKeys.add(poi.chunkKey);
    this.deletedChunkKeys.delete(poi.chunkKey);
    this.invalidateChunkCache(poi.chunkKey);
    return this.findPoiById(poi.poiId);
  }

  public getScannerCooldownRemainingMs(): number {
    if (!Number.isFinite(this.lastScannerPulseAtMs)) {
      return 0;
    }
    const elapsed = this.nowMs() - this.lastScannerPulseAtMs;
    return Math.max(0, Math.ceil(FRONTIER_EXPLORATION_CONFIG.SCANNER_COOLDOWN_MS - elapsed));
  }

  public findPoiById(poiId: string): OfflinePoiNode | null {
    const sepIdx = poiId.indexOf(':');
    if (sepIdx <= 0) return null;
    const key = poiId.slice(0, sepIdx);
    let coord: { cx: number; cy: number };
    try {
      coord = parseChunkKeyStrict(key);
    } catch {
      return null;
    }
    const bounds = getOfflineWorldBounds(this.bundle.world.preset);
    if (!isChunkWithinOfflineBounds(coord.cx, coord.cy, bounds)) {
      return null;
    }
    const chunk = this.getComposedChunk(coord.cx, coord.cy);
    return chunk.pois.find((p) => p.poiId === poiId) ?? null;
  }

  /**
   * Finds the closest unclaimed POI within interaction range of the player's ship.
   */
  public findNearestInteractablePoi(maxRangePx?: number): {
    readonly poi: OfflinePoiNode;
    readonly surfaceDistancePx: number;
  } | null {
    const ship = this.bundle.world.playerState;
    const effectiveRange = maxRangePx ?? FRONTIER_EXPLORATION_CONFIG.POI_INTERACT_RADIUS_PX;
    const visibleChunks = this.getVisibleChunksAround(ship.x, ship.y, 1);

    let best: { poi: OfflinePoiNode; surfaceDistancePx: number } | null = null;
    for (const chunk of visibleChunks) {
      for (const poi of chunk.pois) {
        if (poi.status === 'CLAIMED') continue;
        const evalRange = evaluatePoiInteractRange(ship.x, ship.y, poi, effectiveRange);
        if (!evalRange.inRange) continue;
        if (best === null || evalRange.surfaceDistancePx < best.surfaceDistancePx) {
          best = {
            poi,
            surfaceDistancePx: round2(evalRange.surfaceDistancePx),
          };
        }
      }
    }
    return best;
  }

  /**
   * Passive close-flyby discovery: transitions nearby UNSCANNED POIs within
   * `POI_AUTO_DISCOVER_RADIUS_PX` to SCANNED and persists them in their chunk overlay.
   */
  public autoDiscoverNearbyPois(): readonly OfflinePoiNode[] {
    if (this.isClosed) return [];
    const ship = this.bundle.world.playerState;
    const radius = FRONTIER_EXPLORATION_CONFIG.POI_AUTO_DISCOVER_RADIUS_PX;
    const visibleChunks = this.getVisibleChunksAround(ship.x, ship.y, 1);
    const newlyScanned: OfflinePoiNode[] = [];

    for (const chunk of visibleChunks) {
      for (const poi of chunk.pois) {
        if (poi.status !== 'UNSCANNED') continue;
        const dist = Math.hypot(poi.globalX - ship.x, poi.globalY - ship.y);
        if (dist <= radius) {
          this.discoverChunkKeyInMemory(poi.cx, poi.cy);
          const updated = this.markPoiScannedInMemory(poi);
          if (updated) {
            newlyScanned.push(updated);
          }
        }
      }
    }

    if (newlyScanned.length > 0) {
      this.markWorldMutated();
    }
    return newlyScanned;
  }

  /**
   * Executes an active long-range Ship Scanner pulse (`SCANNER_RADIUS_PX`, costs `SCANNER_ENERGY_COST`).
   * Discovers intersecting chunks and marks any unscanned POIs within sweep range as SCANNED.
   */
  public runScannerPulse(): ScannerPulseResult {
    const ship = this.bundle.world.playerState;
    const radiusPx = FRONTIER_EXPLORATION_CONFIG.SCANNER_RADIUS_PX;

    if (this.isClosed) {
      return {
        accepted: false,
        reason: 'SESSION_CLOSED',
        message: 'La sesión está cerrada.',
        originX: ship.x,
        originY: ship.y,
        radiusPx,
        energyConsumed: 0,
        energyAfter: this.bundle.world.resources.energy,
        cooldownRemainingMs: 0,
        newlyDiscoveredChunkKeys: [],
        newlyScannedPois: [],
        detectedPois: [],
        nearestUnclaimedPoi: null,
        richDepositCount: 0,
      };
    }

    const cooldownRemainingMs = this.getScannerCooldownRemainingMs();
    if (cooldownRemainingMs > 0) {
      return {
        accepted: false,
        reason: 'COOLDOWN_ACTIVE',
        message: `Escáner recargando (${(cooldownRemainingMs / 1000).toFixed(1)} s).`,
        originX: ship.x,
        originY: ship.y,
        radiusPx,
        energyConsumed: 0,
        energyAfter: this.bundle.world.resources.energy,
        cooldownRemainingMs,
        newlyDiscoveredChunkKeys: [],
        newlyScannedPois: [],
        detectedPois: [],
        nearestUnclaimedPoi: null,
        richDepositCount: 0,
      };
    }

    const energyCost = FRONTIER_EXPLORATION_CONFIG.SCANNER_ENERGY_COST;
    if (this.bundle.world.resources.energy < energyCost) {
      return {
        accepted: false,
        reason: 'INSUFFICIENT_ENERGY',
        message: `Energía insuficiente para el escáner (requiere ${energyCost} E).`,
        originX: ship.x,
        originY: ship.y,
        radiusPx,
        energyConsumed: 0,
        energyAfter: this.bundle.world.resources.energy,
        cooldownRemainingMs: 0,
        newlyDiscoveredChunkKeys: [],
        newlyScannedPois: [],
        detectedPois: [],
        nearestUnclaimedPoi: null,
        richDepositCount: 0,
      };
    }

    this.bundle.world.resources.energy = Math.max(
      0,
      round2(this.bundle.world.resources.energy - energyCost)
    );
    this.lastScannerPulseAtMs = this.nowMs();

    const bounds = getOfflineWorldBounds(this.bundle.world.preset);
    const sizePx = FRONTIER_OFFLINE_LIMITS.CHUNK_SIZE_PX;
    const halfChunk = sizePx / 2;
    const minCx = Math.max(
      bounds.minChunkIndex,
      Math.floor((ship.x - radiusPx + halfChunk) / sizePx)
    );
    const maxCx = Math.min(
      bounds.maxChunkIndex,
      Math.floor((ship.x + radiusPx + halfChunk) / sizePx)
    );
    const minCy = Math.max(
      bounds.minChunkIndex,
      Math.floor((ship.y - radiusPx + halfChunk) / sizePx)
    );
    const maxCy = Math.min(
      bounds.maxChunkIndex,
      Math.floor((ship.y + radiusPx + halfChunk) / sizePx)
    );

    const newlyDiscoveredChunkKeys: string[] = [];
    const newlyScannedPois: OfflinePoiNode[] = [];
    const detectedPois: OfflinePoiNode[] = [];
    let richDepositCount = 0;

    for (let cy = minCy; cy <= maxCy; cy++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        if (!isChunkWithinOfflineBounds(cx, cy, bounds)) continue;
        const originX = cx * sizePx - halfChunk;
        const originY = cy * sizePx - halfChunk;
        // Exact circle-AABB intersection check
        const closestX = Math.max(originX, Math.min(ship.x, originX + sizePx));
        const closestY = Math.max(originY, Math.min(ship.y, originY + sizePx));
        if (Math.hypot(closestX - ship.x, closestY - ship.y) > radiusPx) {
          continue;
        }

        const key = formatChunkKey(cx, cy);
        if (this.discoverChunkKeyInMemory(cx, cy)) {
          newlyDiscoveredChunkKeys.push(key);
        }

        const composed = this.getComposedChunk(cx, cy);
        for (const ast of composed.asteroids) {
          if (
            !ast.depleted &&
            ast.remainingYield > 0 &&
            Math.hypot(ast.globalX - ship.x, ast.globalY - ship.y) <= radiusPx
          ) {
            richDepositCount += 1;
          }
        }

        for (const poi of composed.pois) {
          if (Math.hypot(poi.globalX - ship.x, poi.globalY - ship.y) > radiusPx) {
            continue;
          }
          if (poi.status === 'UNSCANNED') {
            const updated = this.markPoiScannedInMemory(poi);
            if (updated) {
              newlyScannedPois.push(updated);
              detectedPois.push(updated);
            }
          } else {
            detectedPois.push(poi);
          }
        }
      }
    }

    let nearestUnclaimedPoi: OfflinePoiNode | null = null;
    let nearestDist = Number.POSITIVE_INFINITY;
    for (const poi of detectedPois) {
      if (poi.status === 'CLAIMED') continue;
      const d = Math.hypot(poi.globalX - ship.x, poi.globalY - ship.y);
      if (d < nearestDist) {
        nearestDist = d;
        nearestUnclaimedPoi = poi;
      }
    }

    this.markWorldMutated();

    const unclaimedCount = detectedPois.filter((p) => p.status !== 'CLAIMED').length;
    let message: string;
    if (newlyScannedPois.length > 0 && newlyDiscoveredChunkKeys.length > 0) {
      message = `Escáner: ${newlyScannedPois.length} señal${newlyScannedPois.length === 1 ? '' : 'es'} nueva${newlyScannedPois.length === 1 ? '' : 's'} y ${newlyDiscoveredChunkKeys.length} sector${newlyDiscoveredChunkKeys.length === 1 ? '' : 'es'} cartografiado${newlyDiscoveredChunkKeys.length === 1 ? '' : 's'}.`;
    } else if (newlyScannedPois.length > 0) {
      message = `Escáner: ${newlyScannedPois.length} punto${newlyScannedPois.length === 1 ? '' : 's'} de interés detectado${newlyScannedPois.length === 1 ? '' : 's'}.`;
    } else if (unclaimedCount > 0) {
      message = `Escáner: ${unclaimedCount} señal${unclaimedCount === 1 ? '' : 'es'} activa${unclaimedCount === 1 ? '' : 's'} y ${richDepositCount} vetas en rango.`;
    } else if (newlyDiscoveredChunkKeys.length > 0) {
      message = `Escáner: ${newlyDiscoveredChunkKeys.length} nuevo${newlyDiscoveredChunkKeys.length === 1 ? '' : 's'} sector${newlyDiscoveredChunkKeys.length === 1 ? '' : 'es'} registrado${newlyDiscoveredChunkKeys.length === 1 ? '' : 's'}.`;
    } else {
      message = `Escáner completo: ${richDepositCount} vetas activas en el sector.`;
    }

    return {
      accepted: true,
      message,
      originX: ship.x,
      originY: ship.y,
      radiusPx,
      energyConsumed: energyCost,
      energyAfter: this.bundle.world.resources.energy,
      cooldownRemainingMs: FRONTIER_EXPLORATION_CONFIG.SCANNER_COOLDOWN_MS,
      newlyDiscoveredChunkKeys,
      newlyScannedPois,
      detectedPois,
      nearestUnclaimedPoi,
      richDepositCount,
    };
  }

  /**
   * Authoritatively interacts with / claims a Point of Interest within `POI_INTERACT_RADIUS_PX`.
   * Atomic & idempotent: persists `CLEARED` + `poi_st:<poiId> = 'CLAIMED'` in chunk overlay so
   * rewards can NEVER be granted twice across reloads or double-triggers.
   */
  public interactWithPoi(
    poiId: string,
    options?: {
      readonly claimRequestId?: string;
      readonly maxRangePx?: number;
    }
  ): PoiInteractResult {
    if (this.isClosed) {
      return {
        accepted: false,
        reason: 'SESSION_CLOSED',
        message: 'La sesión está cerrada.',
        poi: null,
        rewardGranted: null,
        newlyRevealedChunkKeys: [],
        newlyScannedPois: [],
        energyAfter: this.bundle.world.resources.energy,
      };
    }

    if (
      options?.claimRequestId !== undefined &&
      this.appliedPoiClaimRequestIds.has(options.claimRequestId)
    ) {
      return {
        accepted: false,
        reason: 'DUPLICATE_CLAIM_REQUEST',
        message: 'Esta interacción ya fue procesada.',
        poi: this.findPoiById(poiId),
        rewardGranted: null,
        newlyRevealedChunkKeys: [],
        newlyScannedPois: [],
        energyAfter: this.bundle.world.resources.energy,
      };
    }

    const poi = this.findPoiById(poiId);
    if (!poi) {
      return {
        accepted: false,
        reason: 'POI_NOT_FOUND',
        message: 'No se encontró el punto de interés.',
        poi: null,
        rewardGranted: null,
        newlyRevealedChunkKeys: [],
        newlyScannedPois: [],
        energyAfter: this.bundle.world.resources.energy,
      };
    }

    if (poi.status === 'CLAIMED') {
      return {
        accepted: false,
        reason: 'ALREADY_CLAIMED',
        message: `${poi.displayName} ya fue explorado y reclamado.`,
        poi,
        rewardGranted: null,
        newlyRevealedChunkKeys: [],
        newlyScannedPois: [],
        energyAfter: this.bundle.world.resources.energy,
      };
    }

    const ship = this.bundle.world.playerState;
    const range = evaluatePoiInteractRange(ship.x, ship.y, poi, options?.maxRangePx);
    if (!range.inRange) {
      return {
        accepted: false,
        reason: 'OUT_OF_RANGE',
        message: `Acércate más a ${poi.displayName} (${Math.round(range.surfaceDistancePx)} px).`,
        poi,
        rewardGranted: null,
        newlyRevealedChunkKeys: [],
        newlyScannedPois: [],
        energyAfter: this.bundle.world.resources.energy,
      };
    }

    if (options?.claimRequestId !== undefined) {
      this.recordAppliedPoiClaimRequestId(options.claimRequestId);
    }

    const bounds = getOfflineWorldBounds(this.bundle.world.preset);
    const existingOverlay = this.bundle.modifiedChunks[poi.chunkKey] ?? null;
    const nextRevision = this.bundle.world.worldRevision + 1;
    const updatedOverlay = applyOfflineChunkOverlayDelta({
      existing: existingOverlay,
      cx: poi.cx,
      cy: poi.cy,
      bounds,
      delta: {
        featureOverrides: [
          {
            featureId: poi.poiId,
            status: 'CLEARED',
            alterationTag: 'poi_claimed',
          },
        ],
        setAttributes: {
          [poiStateAttrKey(poi.poiId)]: 'CLAIMED',
        },
      },
      timestampMs: this.nowMs(),
      worldRevision: nextRevision,
      actorId: 'offline-explorer',
    });

    this.bundle.modifiedChunks[poi.chunkKey] = updatedOverlay;
    this.dirtyChunkKeys.add(poi.chunkKey);
    this.deletedChunkKeys.delete(poi.chunkKey);
    this.invalidateChunkCache(poi.chunkKey);
    this.discoverChunkKeyInMemory(poi.cx, poi.cy);

    // Grant resources atomically
    const r = poi.reward;
    if (r.minerals && r.minerals > 0) {
      this.bundle.world.resources.minerals = round2(
        this.bundle.world.resources.minerals + r.minerals
      );
    }
    if (r.alloy && r.alloy > 0) {
      this.bundle.world.resources.alloy = round2(this.bundle.world.resources.alloy + r.alloy);
    }
    if (r.crystal && r.crystal > 0) {
      this.bundle.world.resources.crystal = round2(this.bundle.world.resources.crystal + r.crystal);
    }
    if (r.biomass && r.biomass > 0) {
      this.bundle.world.resources.biomass = round2(this.bundle.world.resources.biomass + r.biomass);
    }
    if (r.energy && r.energy > 0) {
      const maxEnergyCap = Math.max(
        FRONTIER_MINING_CONFIG.COLONY_MAX_RECHARGE_ENERGY,
        this.bundle.world.colony.powerCapacity * 2,
        this.bundle.world.resources.energy
      );
      this.bundle.world.resources.energy = Math.min(
        maxEnergyCap,
        round2(this.bundle.world.resources.energy + r.energy)
      );
    }
    if (r.custom) {
      if (!this.bundle.world.resources.custom) {
        this.bundle.world.resources.custom = {};
      }
      const customBag = this.bundle.world.resources.custom;
      for (const [k, qty] of Object.entries(r.custom)) {
        if (typeof qty === 'number' && qty > 0) {
          customBag[k] = round2((customBag[k] ?? 0) + qty);
        }
      }
    }

    // ANCIENT_BEACON reveals surrounding 3x3 chunks & pings POIs inside those sectors
    const newlyRevealedChunkKeys: string[] = [];
    const newlyScannedPois: OfflinePoiNode[] = [];
    if (poi.revealsSurroundingChunks) {
      const revealR = FRONTIER_EXPLORATION_CONFIG.BEACON_REVEAL_RADIUS_CHUNKS;
      for (let dy = -revealR; dy <= revealR; dy++) {
        for (let dx = -revealR; dx <= revealR; dx++) {
          const ncx = poi.cx + dx;
          const ncy = poi.cy + dy;
          if (!isChunkWithinOfflineBounds(ncx, ncy, bounds)) continue;
          const nKey = formatChunkKey(ncx, ncy);
          if (this.discoverChunkKeyInMemory(ncx, ncy)) {
            newlyRevealedChunkKeys.push(nKey);
          }
          const neighborChunk = this.getComposedChunk(ncx, ncy);
          for (const nPoi of neighborChunk.pois) {
            if (nPoi.poiId === poi.poiId || nPoi.status !== 'UNSCANNED') continue;
            const scanned = this.markPoiScannedInMemory(nPoi);
            if (scanned) {
              newlyScannedPois.push(scanned);
            }
          }
        }
      }
    }

    this.markWorldMutated();
    const updatedPoi = this.findPoiById(poi.poiId) ?? { ...poi, status: 'CLAIMED' as const };

    const extraNote =
      poi.revealsSurroundingChunks &&
      (newlyRevealedChunkKeys.length > 0 || newlyScannedPois.length > 0)
        ? ` · Cartografiados ${newlyRevealedChunkKeys.length} sectores y ${newlyScannedPois.length} señales.`
        : '';

    return {
      accepted: true,
      message: `${poi.displayName} completado${extraNote}`,
      poi: updatedPoi,
      rewardGranted: poi.reward,
      newlyRevealedChunkKeys,
      newlyScannedPois,
      energyAfter: this.bundle.world.resources.energy,
    };
  }

  /**
   * Pure read-only Sector Map overview composed from discovered chunks & persisted overlays.
   * Does not evict active local chunks from LRU cache and never marks the world dirty.
   */
  public getSectorMapOverview(): SectorMapOverview {
    const bounds = getOfflineWorldBounds(this.bundle.world.preset);
    const sizePx = FRONTIER_OFFLINE_LIMITS.CHUNK_SIZE_PX;
    const structureChunkKeys = new Set<string>(['0,0']);
    for (const st of Object.values(this.bundle.world.structures)) {
      structureChunkKeys.add(st.chunkKey);
    }

    const discoveredChunks: SectorMapChunkEntry[] = [];
    const discoveredPois: OfflinePoiNode[] = [];
    const biomeCounts: Record<string, number> = {};
    let scannedPoiCount = 0;
    let claimedPoiCount = 0;
    let unclaimedPoiCount = 0;

    for (const key of this.bundle.world.discoveredChunkKeys) {
      let coord: { cx: number; cy: number };
      try {
        coord = parseChunkKeyStrict(key);
      } catch {
        continue;
      }
      if (!isChunkWithinOfflineBounds(coord.cx, coord.cy, bounds)) {
        continue;
      }

      const cached = this.chunkCache.get(key);
      const composed =
        cached ??
        generateOfflineComposedChunk({
          seedMaterial: this.seedMaterial,
          cx: coord.cx,
          cy: coord.cy,
          bounds,
          overlay: this.bundle.modifiedChunks[key] ?? null,
        });

      biomeCounts[composed.biome.biomeId] = (biomeCounts[composed.biome.biomeId] ?? 0) + 1;
      const visiblePois = composed.pois.filter((p) => p.status !== 'UNSCANNED');
      for (const poi of visiblePois) {
        discoveredPois.push(poi);
        scannedPoiCount += 1;
        if (poi.status === 'CLAIMED') {
          claimedPoiCount += 1;
        } else {
          unclaimedPoiCount += 1;
        }
      }

      let liveAsteroidCount = 0;
      for (const a of composed.asteroids) {
        if (!a.depleted && a.remainingYield > 0) liveAsteroidCount += 1;
      }

      discoveredChunks.push({
        chunkKey: composed.chunkKey,
        cx: composed.cx,
        cy: composed.cy,
        originX: composed.originX,
        originY: composed.originY,
        centerX: composed.originX + composed.sizePx / 2,
        centerY: composed.originY + composed.sizePx / 2,
        sizePx: composed.sizePx,
        biome: composed.biome,
        pois: visiblePois,
        liveAsteroidCount,
        totalAsteroidCount: composed.asteroids.length,
        hasStructures: structureChunkKeys.has(composed.chunkKey),
      });
    }

    return {
      worldName: this.bundle.world.name,
      preset: this.bundle.world.preset,
      bounds,
      chunkSizePx: sizePx,
      colonyCoreX: this.bundle.world.colony.corePosition.x,
      colonyCoreY: this.bundle.world.colony.corePosition.y,
      playerX: this.bundle.world.playerState.x,
      playerY: this.bundle.world.playerState.y,
      playerChunkKey: this.bundle.world.playerState.currentChunkKey,
      discoveredChunks,
      discoveredPois,
      totalDiscoveredChunks: discoveredChunks.length,
      scannedPoiCount,
      claimedPoiCount,
      unclaimedPoiCount,
      biomeCounts,
    };
  }

  // ============================================================================
  // Authoritative Asteroid Detection & Progressive Shift-Mining
  // ============================================================================

  /**
   * Resolves an asteroid node by its deterministic `asteroidId` (`"cx,cy:..."`).
   */
  public findAsteroidById(asteroidId: string): OfflineAsteroidNode | null {
    const sepIdx = asteroidId.indexOf(':');
    if (sepIdx <= 0) return null;
    const key = asteroidId.slice(0, sepIdx);
    let coord: { cx: number; cy: number };
    try {
      coord = parseChunkKeyStrict(key);
    } catch {
      return null;
    }
    const bounds = getOfflineWorldBounds(this.bundle.world.preset);
    if (!isChunkWithinOfflineBounds(coord.cx, coord.cy, bounds)) {
      return null;
    }
    const chunk = this.getComposedChunk(coord.cx, coord.cy);
    return chunk.asteroids.find((a) => a.asteroidId === asteroidId) ?? null;
  }

  /**
   * Scans visible chunks around the ship for the best valid mineable asteroid in range.
   * Optionally prefers asteroids close to `aimWorldPos` when multiple are within range.
   */
  public scanMiningTargets(options?: {
    readonly aimWorldX?: number;
    readonly aimWorldY?: number;
    readonly maxRangePx?: number;
  }): MiningTargetScanResult {
    const ship = this.bundle.world.playerState;
    const maxRangePx = options?.maxRangePx ?? FRONTIER_MINING_CONFIG.MINING_RANGE_PX;
    const visibleChunks = this.getVisibleChunksAround(ship.x, ship.y, 1);

    let bestLive: OfflineAsteroidNode | null = null;
    let bestLiveScore = Number.POSITIVE_INFINITY;
    let bestLiveDist: number | null = null;

    let nearestDepleted: OfflineAsteroidNode | null = null;
    let nearestDepletedDist = Number.POSITIVE_INFINITY;

    let nearestOutOfRange: { asteroid: OfflineAsteroidNode; surfaceDistancePx: number } | null =
      null;

    for (const chunk of visibleChunks) {
      for (const ast of chunk.asteroids) {
        const range = evaluateAsteroidMiningRange(ship.x, ship.y, ast, maxRangePx);

        if (range.inRange) {
          if (ast.depleted || ast.remainingYield <= 0) {
            if (range.surfaceDistancePx < nearestDepletedDist) {
              nearestDepletedDist = range.surfaceDistancePx;
              nearestDepleted = ast;
            }
            continue;
          }

          let score = range.surfaceDistancePx;
          if (
            options?.aimWorldX !== undefined &&
            options?.aimWorldY !== undefined &&
            Number.isFinite(options.aimWorldX) &&
            Number.isFinite(options.aimWorldY)
          ) {
            const aimDist = Math.hypot(
              ast.globalX - options.aimWorldX,
              ast.globalY - options.aimWorldY
            );
            score = range.surfaceDistancePx * 0.55 + aimDist * 0.45;
          }

          if (score < bestLiveScore) {
            bestLiveScore = score;
            bestLive = ast;
            bestLiveDist = round2(range.surfaceDistancePx);
          }
        } else if (!ast.depleted && ast.remainingYield > 0) {
          if (
            nearestOutOfRange === null ||
            range.surfaceDistancePx < nearestOutOfRange.surfaceDistancePx
          ) {
            nearestOutOfRange = {
              asteroid: ast,
              surfaceDistancePx: round2(range.surfaceDistancePx),
            };
          }
        }
      }
    }

    return {
      target: bestLive,
      surfaceDistancePx: bestLiveDist,
      nearestDepletedInRange: nearestDepleted,
      nearestOutOfRange,
    };
  }

  private recordAppliedPulseId(pulseId: string): void {
    this.appliedPulseIds.add(pulseId);
    this.appliedPulseIdOrder.push(pulseId);
    if (this.appliedPulseIdOrder.length > MAX_TRACKED_PULSE_IDS) {
      const oldest = this.appliedPulseIdOrder.shift();
      if (oldest !== undefined) {
        this.appliedPulseIds.delete(oldest);
      }
    }
  }

  /**
   * Authoritative single extraction pulse on a specific asteroid.
   * Enforces range, depletion, energy, and anti-duplication (`pulseId`) strictly before mutating state.
   */
  public extractMiningPulse(input: {
    readonly asteroidId: string;
    readonly pulseId?: string;
    readonly maxRangePx?: number;
  }): MiningPulseResult {
    if (this.isClosed) {
      return {
        accepted: false,
        reason: 'SESSION_CLOSED',
        asteroidId: input.asteroidId,
        chunkKey: null,
        resourceKind: null,
        extractedAmount: 0,
        energyConsumed: 0,
        remainingYield: 0,
        depleted: false,
      };
    }

    if (input.pulseId !== undefined && this.appliedPulseIds.has(input.pulseId)) {
      return {
        accepted: false,
        reason: 'DUPLICATE_PULSE',
        asteroidId: input.asteroidId,
        chunkKey: null,
        resourceKind: null,
        extractedAmount: 0,
        energyConsumed: 0,
        remainingYield: 0,
        depleted: false,
      };
    }

    const asteroid = this.findAsteroidById(input.asteroidId);
    if (!asteroid) {
      return {
        accepted: false,
        reason: 'ASTEROID_NOT_FOUND',
        asteroidId: input.asteroidId,
        chunkKey: null,
        resourceKind: null,
        extractedAmount: 0,
        energyConsumed: 0,
        remainingYield: 0,
        depleted: false,
      };
    }

    const ship = this.bundle.world.playerState;
    const range = evaluateAsteroidMiningRange(
      ship.x,
      ship.y,
      asteroid,
      input.maxRangePx ?? FRONTIER_MINING_CONFIG.MINING_RANGE_PX
    );
    if (!range.inRange) {
      return {
        accepted: false,
        reason: 'OUT_OF_RANGE',
        asteroidId: asteroid.asteroidId,
        chunkKey: asteroid.chunkKey,
        resourceKind: asteroid.resourceKind,
        extractedAmount: 0,
        energyConsumed: 0,
        remainingYield: asteroid.remainingYield,
        depleted: asteroid.depleted,
      };
    }

    if (asteroid.depleted || asteroid.remainingYield <= 0) {
      return {
        accepted: false,
        reason: 'ASTEROID_DEPLETED',
        asteroidId: asteroid.asteroidId,
        chunkKey: asteroid.chunkKey,
        resourceKind: asteroid.resourceKind,
        extractedAmount: 0,
        energyConsumed: 0,
        remainingYield: 0,
        depleted: true,
      };
    }

    const energyCost = FRONTIER_MINING_CONFIG.ENERGY_COST_PER_PULSE;
    if (this.bundle.world.resources.energy < energyCost) {
      return {
        accepted: false,
        reason: 'INSUFFICIENT_ENERGY',
        asteroidId: asteroid.asteroidId,
        chunkKey: asteroid.chunkKey,
        resourceKind: asteroid.resourceKind,
        extractedAmount: 0,
        energyConsumed: 0,
        remainingYield: asteroid.remainingYield,
        depleted: false,
      };
    }

    const extractedAmount = Math.min(FRONTIER_MINING_CONFIG.YIELD_PER_PULSE, asteroid.remainingYield);
    const remainingAfter = Math.max(0, asteroid.remainingYield - extractedAmount);
    const depletedAfter = remainingAfter === 0;

    if (input.pulseId !== undefined) {
      this.recordAppliedPulseId(input.pulseId);
    }

    // Apply persistent chunk overlay update FIRST (strictly validated)
    const bounds = getOfflineWorldBounds(this.bundle.world.preset);
    const existingOverlay = this.bundle.modifiedChunks[asteroid.chunkKey] ?? null;
    const nextRevision = this.bundle.world.worldRevision + 1;
    const updatedOverlay = applyOfflineChunkOverlayDelta({
      existing: existingOverlay,
      cx: asteroid.cx,
      cy: asteroid.cy,
      bounds,
      delta: {
        featureOverrides: [
          {
            featureId: asteroid.asteroidId,
            status: depletedAfter ? 'CLEARED' : 'ALTERED',
            alterationTag: depletedAfter ? 'depleted' : `rem:${remainingAfter}`,
          },
        ],
        setAttributes: {
          [asteroidRemainingAttrKey(asteroid.asteroidId)]: remainingAfter,
        },
      },
      timestampMs: this.nowMs(),
      worldRevision: nextRevision,
      actorId: 'offline-miner',
    });

    // Commit overlay, consumed energy, extracted resources & discovery atomically in memory
    this.bundle.modifiedChunks[asteroid.chunkKey] = updatedOverlay;
    this.dirtyChunkKeys.add(asteroid.chunkKey);
    this.deletedChunkKeys.delete(asteroid.chunkKey);
    this.invalidateChunkCache(asteroid.chunkKey);

    if (!this.bundle.world.discoveredChunkKeys.includes(asteroid.chunkKey)) {
      this.bundle.world.discoveredChunkKeys = [
        ...this.bundle.world.discoveredChunkKeys,
        asteroid.chunkKey,
      ].sort();
    }

    this.bundle.world.resources.energy = Math.max(
      0,
      round2(this.bundle.world.resources.energy - energyCost)
    );
    this.bundle.world.resources[asteroid.resourceKind] = round2(
      this.bundle.world.resources[asteroid.resourceKind] + extractedAmount
    );

    this.emitProgressionEvent({
      type: 'RESOURCE_MINED',
      resourceKind: asteroid.resourceKind,
      amount: extractedAmount,
      asteroidId: asteroid.asteroidId,
      depleted: depletedAfter,
      eventKey: input.pulseId !== undefined ? `mine_pulse:${input.pulseId}` : undefined,
    });

    this.markWorldMutated();

    return {
      accepted: true,
      asteroidId: asteroid.asteroidId,
      chunkKey: asteroid.chunkKey,
      resourceKind: asteroid.resourceKind,
      extractedAmount,
      energyConsumed: energyCost,
      remainingYield: remainingAfter,
      depleted: depletedAfter,
    };
  }

  /**
   * Frame-safe progressive mining stepper called while player holds Shift.
   * Caps frame delta to <= 100ms and executes at most 1 pulse per step to prevent
   * multi-event or lag-spike reward duplication.
   */
  public stepMining(input: {
    readonly deltaMs: number;
    readonly isShiftHeld: boolean;
    readonly aimWorldX?: number;
    readonly aimWorldY?: number;
    readonly preferredAsteroidId?: string;
  }): MiningStepResult {
    const scan = this.scanMiningTargets({
      aimWorldX: input.aimWorldX,
      aimWorldY: input.aimWorldY,
    });

    if (!input.isShiftHeld || this.isClosed) {
      this.activeMiningAsteroidId = null;
      this.miningAccumulatorMs = 0;
      return {
        status: 'IDLE',
        isMiningActive: false,
        target: scan.target,
        surfaceDistancePx: scan.surfaceDistancePx,
        progressRatio: 0,
        feedbackMessage:
          scan.target === null
            ? scan.nearestDepletedInRange
              ? 'Asteroide cercano agotado — explora para encontrar otro depósito.'
              : 'Sin asteroide válido en rango — acércate a un asteroide y mantén SHIFT.'
            : null,
        pulseResult: null,
      };
    }

    // Resolve target: explicit preferredAsteroidId if supplied, otherwise scanned in-range target
    let target: OfflineAsteroidNode | null = null;
    let targetDistPx: number | null = null;

    if (input.preferredAsteroidId) {
      const explicit = this.findAsteroidById(input.preferredAsteroidId);
      if (explicit) {
        const range = evaluateAsteroidMiningRange(
          this.bundle.world.playerState.x,
          this.bundle.world.playerState.y,
          explicit
        );
        if (!range.inRange) {
          this.activeMiningAsteroidId = null;
          this.miningAccumulatorMs = 0;
          return {
            status: 'OUT_OF_RANGE',
            isMiningActive: false,
            target: explicit,
            surfaceDistancePx: round2(range.surfaceDistancePx),
            progressRatio: 0,
            feedbackMessage: 'Asteroide objetivo fuera de rango de minería.',
            pulseResult: null,
          };
        }
        if (explicit.depleted || explicit.remainingYield <= 0) {
          this.activeMiningAsteroidId = null;
          this.miningAccumulatorMs = 0;
          return {
            status: 'ASTEROID_DEPLETED',
            isMiningActive: false,
            target: explicit,
            surfaceDistancePx: round2(range.surfaceDistancePx),
            progressRatio: 0,
            feedbackMessage: 'Este asteroide ya está agotado.',
            pulseResult: null,
          };
        }
        target = explicit;
        targetDistPx = round2(range.surfaceDistancePx);
      }
    } else {
      target = scan.target;
      targetDistPx = scan.surfaceDistancePx;
    }

    if (!target) {
      this.activeMiningAsteroidId = null;
      this.miningAccumulatorMs = 0;
      if (scan.nearestDepletedInRange) {
        return {
          status: 'ASTEROID_DEPLETED',
          isMiningActive: false,
          target: scan.nearestDepletedInRange,
          surfaceDistancePx: round2(
            evaluateAsteroidMiningRange(
              this.bundle.world.playerState.x,
              this.bundle.world.playerState.y,
              scan.nearestDepletedInRange
            ).surfaceDistancePx
          ),
          progressRatio: 0,
          feedbackMessage: 'El asteroide en rango está agotado.',
          pulseResult: null,
        };
      }
      return {
        status: 'NO_TARGET_IN_RANGE',
        isMiningActive: false,
        target: null,
        surfaceDistancePx: null,
        progressRatio: 0,
        feedbackMessage: 'No hay ningún asteroide válido dentro del rango de minería.',
        pulseResult: null,
      };
    }

    if (this.bundle.world.resources.energy < FRONTIER_MINING_CONFIG.ENERGY_COST_PER_PULSE) {
      this.activeMiningAsteroidId = null;
      this.miningAccumulatorMs = 0;
      return {
        status: 'INSUFFICIENT_ENERGY',
        isMiningActive: false,
        target,
        surfaceDistancePx: targetDistPx,
        progressRatio: 0,
        feedbackMessage: 'Energía insuficiente para minar. Regresa al Núcleo de Colonia (0,0) para recargar.',
        pulseResult: null,
      };
    }

    if (this.activeMiningAsteroidId !== target.asteroidId) {
      this.activeMiningAsteroidId = target.asteroidId;
      this.miningAccumulatorMs = 0;
    }

    const safeDeltaMs = Number.isFinite(input.deltaMs)
      ? Math.max(0, Math.min(100, input.deltaMs))
      : 0;
    this.miningAccumulatorMs += safeDeltaMs;

    if (this.miningAccumulatorMs >= FRONTIER_MINING_CONFIG.EXTRACTION_PULSE_MS) {
      this.miningAccumulatorMs = Math.max(
        0,
        this.miningAccumulatorMs - FRONTIER_MINING_CONFIG.EXTRACTION_PULSE_MS
      );
      this.miningPulseSeq += 1;
      const pulseId = `${this.worldId}:${target.asteroidId}:p${this.miningPulseSeq}`;
      const pulseResult = this.extractMiningPulse({
        asteroidId: target.asteroidId,
        pulseId,
      });

      const refreshedTarget = this.findAsteroidById(target.asteroidId);
      if (pulseResult.depleted) {
        this.activeMiningAsteroidId = null;
        this.miningAccumulatorMs = 0;
      }

      return {
        status: pulseResult.accepted ? 'EXTRACTED' : 'NO_TARGET_IN_RANGE',
        isMiningActive: pulseResult.accepted && !pulseResult.depleted,
        target: refreshedTarget,
        surfaceDistancePx: targetDistPx,
        progressRatio: pulseResult.depleted
          ? 0
          : Math.min(1, this.miningAccumulatorMs / FRONTIER_MINING_CONFIG.EXTRACTION_PULSE_MS),
        feedbackMessage: pulseResult.accepted
          ? pulseResult.depleted
            ? `Asteroide agotado (+${pulseResult.extractedAmount} extraídos).`
            : `Extrayendo +${pulseResult.extractedAmount} (${pulseResult.remainingYield} restantes)`
          : 'No se pudo completar la extracción.',
        pulseResult,
      };
    }

    return {
      status: 'MINING',
      isMiningActive: true,
      target,
      surfaceDistancePx: targetDistPx,
      progressRatio: Math.min(
        1,
        this.miningAccumulatorMs / FRONTIER_MINING_CONFIG.EXTRACTION_PULSE_MS
      ),
      feedbackMessage: `Minando ${target.displayName}...`,
      pulseResult: null,
    };
  }

  // ============================================================================
  // Domain World Mutations
  // ============================================================================

  public renameWorld(newName: string): void {
    this.assertOpen();
    const trimmed = newName.trim();
    if (trimmed.length === 0 || trimmed.length > 80) {
      throw new FrontierOfflinePersistenceError(
        'VALIDATION_ERROR',
        'World name must be 1..80 characters',
        'El nombre del mundo debe tener entre 1 y 80 caracteres.'
      );
    }
    this.bundle.world.name = trimmed;
    this.markWorldMutated();
  }

  public addResources(
    delta: Partial<
      Pick<FrontierResourcesState, 'alloy' | 'energy' | 'crystal' | 'minerals' | 'biomass'>
    >
  ): void {
    this.assertOpen();
    const res = this.bundle.world.resources;
    const apply = (cur: number, change: number | undefined): number => {
      if (change === undefined) return cur;
      if (!Number.isFinite(change)) {
        throw new FrontierOfflinePersistenceError(
          'VALIDATION_ERROR',
          'Resource delta must be finite',
          'Cantidad de recurso inválida.'
        );
      }
      return Math.max(0, round2(cur + change));
    };

    res.alloy = apply(res.alloy, delta.alloy);
    res.energy = apply(res.energy, delta.energy);
    res.crystal = apply(res.crystal, delta.crystal);
    res.minerals = apply(res.minerals, delta.minerals);
    res.biomass = apply(res.biomass, delta.biomass);
    this.markWorldMutated();
  }

  public setCustomResource(key: string, amount: number): void {
    this.assertOpen();
    const cleanKey = key.trim();
    if (cleanKey.length === 0 || !Number.isFinite(amount) || amount < 0) {
      throw new FrontierOfflinePersistenceError(
        'VALIDATION_ERROR',
        `Invalid custom resource "${key}": ${amount}`,
        'Recurso personalizado inválido.'
      );
    }
    if (!this.bundle.world.resources.custom) {
      this.bundle.world.resources.custom = {};
    }
    this.bundle.world.resources.custom[cleanKey] = amount;
    this.markWorldMutated();
  }

  public updateColony(
    patch: Partial<
      Pick<
        FrontierColonyState,
        | 'colonyName'
        | 'coreHp'
        | 'coreMaxHp'
        | 'coreShield'
        | 'coreMaxShield'
        | 'coreLevel'
        | 'powerCapacity'
        | 'powerUsed'
        | 'status'
      >
    >
  ): void {
    this.assertOpen();
    const colony = this.bundle.world.colony;
    if (patch.colonyName !== undefined) {
      const trimmed = patch.colonyName.trim();
      if (trimmed.length === 0) {
        throw new FrontierOfflinePersistenceError(
          'VALIDATION_ERROR',
          'colonyName must be non-empty',
          'El nombre de la colonia no puede estar vacío.'
        );
      }
      colony.colonyName = trimmed.slice(0, 64);
    }
    if (patch.coreMaxHp !== undefined && Number.isFinite(patch.coreMaxHp) && patch.coreMaxHp >= 1) {
      colony.coreMaxHp = patch.coreMaxHp;
    }
    if (patch.coreHp !== undefined && Number.isFinite(patch.coreHp)) {
      colony.coreHp = Math.max(0, Math.min(colony.coreMaxHp, patch.coreHp));
    }
    if (
      patch.coreMaxShield !== undefined &&
      Number.isFinite(patch.coreMaxShield) &&
      patch.coreMaxShield >= 0
    ) {
      colony.coreMaxShield = patch.coreMaxShield;
    }
    if (patch.coreShield !== undefined && Number.isFinite(patch.coreShield)) {
      colony.coreShield = Math.max(0, Math.min(colony.coreMaxShield, patch.coreShield));
    }
    if (
      patch.coreLevel !== undefined &&
      Number.isInteger(patch.coreLevel) &&
      patch.coreLevel >= 1
    ) {
      colony.coreLevel = patch.coreLevel;
      if (this.bundle.world.progression) {
        this.bundle.world.progression.colonyRank = Math.min(
          FRONTIER_PROGRESSION_CONFIG.MAX_COLONY_RANK,
          Math.max(1, patch.coreLevel)
        );
      }
    }
    if (
      patch.powerCapacity !== undefined &&
      Number.isFinite(patch.powerCapacity) &&
      patch.powerCapacity >= 0
    ) {
      colony.powerCapacity = patch.powerCapacity;
    }
    if (patch.powerUsed !== undefined && Number.isFinite(patch.powerUsed) && patch.powerUsed >= 0) {
      colony.powerUsed = patch.powerUsed;
    }
    if (patch.status !== undefined) {
      colony.status = patch.status;
    } else {
      const ratio = colony.coreHp / Math.max(1, colony.coreMaxHp);
      colony.status = ratio <= 0.25 ? 'CRITICAL' : ratio < 0.75 ? 'DAMAGED' : 'OPERATIONAL';
    }
    this.recomputeColonyPowerGridInMemory();
    this.markWorldMutated();
  }

  public buildStructure(input: BuildOfflineStructureInput): FrontierStructureRecord {
    this.assertOpen();
    const bounds = getOfflineWorldBounds(this.bundle.world.preset);
    if (!isChunkWithinOfflineBounds(input.cx, input.cy, bounds)) {
      throw new FrontierOfflinePersistenceError(
        'VALIDATION_ERROR',
        `Structure chunk (${input.cx},${input.cy}) outside bounds`,
        'No se puede construir fuera de los límites del mundo.'
      );
    }
    if (
      !isValidLocalChunkOffset(input.localX, input.cx, bounds) ||
      !isValidLocalChunkOffset(input.localY, input.cy, bounds)
    ) {
      throw new FrontierOfflinePersistenceError(
        'VALIDATION_ERROR',
        `Structure local coords (${input.localX},${input.localY}) outside chunk`,
        'Las coordenadas de construcción están fuera del chunk.'
      );
    }

    const res = this.bundle.world.resources;
    const cost = input.cost;
    if (cost) {
      const keys = ['alloy', 'energy', 'crystal', 'minerals', 'biomass'] as const;
      for (const k of keys) {
        const needed = cost[k] ?? 0;
        if (needed < 0 || !Number.isFinite(needed)) {
          throw new FrontierOfflinePersistenceError(
            'VALIDATION_ERROR',
            `Invalid structure cost for ${k}`,
            'Coste de construcción inválido.'
          );
        }
        if (res[k] < needed) {
          throw new FrontierOfflinePersistenceError(
            'VALIDATION_ERROR',
            `Insufficient ${k} to build ${input.name}`,
            `Recursos insuficientes (${k}) para construir ${input.name}.`
          );
        }
      }
      for (const k of keys) {
        const needed = cost[k] ?? 0;
        if (needed > 0) {
          res[k] = round2(res[k] - needed);
        }
      }
    }

    const now = this.nowMs();
    this.structureCounter += 1;
    const structureId =
      input.structureId?.trim() || `st_${now.toString(36)}_${this.structureCounter}`;
    const key = formatChunkKey(input.cx, input.cy);
    const maxHp = Math.max(1, input.maxHp ?? 250);

    const record: FrontierStructureRecord = {
      structureId,
      kind: input.kind,
      name: input.name.trim().slice(0, 64) || input.kind,
      chunkKey: key,
      cx: input.cx,
      cy: input.cy,
      localX: input.localX,
      localY: input.localY,
      hp: maxHp,
      maxHp,
      level: 1,
      builtAtMs: now,
      updatedAtMs: now,
    };

    this.bundle.world.structures[structureId] = record;
    if (!this.bundle.world.discoveredChunkKeys.includes(key)) {
      this.bundle.world.discoveredChunkKeys = [
        ...this.bundle.world.discoveredChunkKeys,
        key,
      ].sort();
    }
    if (input.kind === 'SOLAR_ARRAY') {
      this.bundle.world.colony.powerCapacity += 25;
    } else if (input.kind === 'GENERATOR') {
      this.bundle.world.colony.powerCapacity += 35;
    } else {
      this.bundle.world.colony.powerUsed += 10;
    }

    if (input.kind === 'STORAGE_DEPOT') {
      record.storage = createInitialDepotStorageState();
    } else if (input.kind === 'WORKSTATION') {
      record.workstation = { totalCrafted: 0 };
    }

    this.recomputeColonyPowerGridInMemory();
    this.markWorldMutated();
    return { ...this.bundle.world.structures[structureId] };
  }

  private recordAppliedBuildRequestId(requestId: string): void {
    this.appliedBuildRequestIds.add(requestId);
    this.appliedBuildRequestIdOrder.push(requestId);
    if (this.appliedBuildRequestIdOrder.length > MAX_TRACKED_BUILD_REQUEST_IDS) {
      const oldest = this.appliedBuildRequestIdOrder.shift();
      if (oldest !== undefined) {
        this.appliedBuildRequestIds.delete(oldest);
      }
    }
  }

  private resolveExistingStructureGridAndLayer(st: FrontierStructureRecord): {
    gridX: number;
    gridY: number;
    layer: FrontierStructureLayer;
  } {
    const chunkSize = FRONTIER_OFFLINE_LIMITS.CHUNK_SIZE_PX;
    const worldX = st.worldX ?? st.cx * chunkSize - chunkSize / 2 + st.localX;
    const worldY = st.worldY ?? st.cy * chunkSize - chunkSize / 2 + st.localY;
    const snapped = snapWorldToBuildGrid(worldX, worldY);
    const gridX = st.gridX ?? snapped.gridX;
    const gridY = st.gridY ?? snapped.gridY;

    let layer: FrontierStructureLayer = st.layer ?? 'STRUCTURE';
    if (!st.layer) {
      if (st.kind === 'MODULAR_FLOOR' || st.kind === 'REINFORCED_PLATFORM') {
        layer = 'PLATFORM';
      } else if (
        st.kind === 'TURRET' ||
        st.kind === 'HEAVY_TURRET' ||
        st.kind === 'CORE_SHIELD_PYLON'
      ) {
        layer = 'DEFENSE';
      } else if (
        st.kind === 'GENERATOR' ||
        st.kind === 'SOLAR_CAPACITOR' ||
        st.kind === 'STORAGE_DEPOT' ||
        st.kind === 'WORKSTATION' ||
        st.kind === 'COLONY_CORE' ||
        st.kind === 'EXTRACTOR' ||
        st.kind === 'SOLAR_ARRAY' ||
        st.kind === 'RELAY_BEACON'
      ) {
        layer = 'FACILITY';
      }
    }
    return { gridX, gridY, layer };
  }

  private collectConstructedPlatformCells(): Set<string> {
    const cells = new Set<string>();
    for (const st of Object.values(this.bundle.world.structures)) {
      if (isPlatformKind(st.kind)) {
        const info = this.resolveExistingStructureGridAndLayer(st);
        cells.add(formatGridCellKey(info.gridX, info.gridY));
      }
    }
    return cells;
  }

  private resolveExistingStructureEdgeKey(st: FrontierStructureRecord): string | null {
    if (st.edgeKey) return st.edgeKey;
    if (st.placementMode === 'EDGE' && st.edgeSide && st.gridX !== undefined && st.gridY !== undefined) {
      return computeCanonicalEdgeGeometry(st.gridX, st.gridY, st.edgeSide).edgeKey;
    }
    return null;
  }

  /**
   * Pure read-only validation of a modular structure placement:
   * - `CELL` blueprints (platforms, facilities, turrets) snap to the 80px cell grid.
   * - `EDGE` blueprints (`WALL_SEGMENT`, `GATE_DOOR`) anchor strictly to borders of constructed platforms,
   *   with canonical shared-edge deduplication and atomic `WALL_SEGMENT` -> `GATE_DOOR` replacement.
   * - `CORNER` blueprints (`MODULAR_CORNER`) anchor strictly to vertices of constructed platforms.
   * Never mutates resources, revision, or dirty flags (safe to call on mouse move or cancel).
   */
  public previewModularPlacement(input: ModularPlacementInput): ModularPlacementPreview {
    const blueprint = getFrontierBuildBlueprint(input.blueprintId);
    const placementMode: FrontierStructurePlacementMode = blueprint?.placementMode ?? 'CELL';
    const rawX = Number.isFinite(input.worldX) ? input.worldX : 0;
    const rawY = Number.isFinite(input.worldY) ? input.worldY : 0;
    const bounds = getOfflineWorldBounds(this.bundle.world.preset);
    const ship = this.bundle.world.playerState;
    const corePos = this.bundle.world.colony.corePosition;

    const platformCells =
      placementMode === 'EDGE' || placementMode === 'CORNER'
        ? this.collectConstructedPlatformCells()
        : null;

    let targetGridX = 0;
    let targetGridY = 0;
    let targetWorldX = 0;
    let targetWorldY = 0;
    let rotationDeg: BuildRotationDeg =
      blueprint && blueprint.rotatable ? normalizeBuildRotation(input.rotationDeg) : 0;
    let edgeSide: FrontierWallEdgeSide | undefined;
    let edgeKey: string | undefined;
    let hasPlatformAnchor = true;

    if (placementMode === 'EDGE' && platformCells) {
      const resolved = resolveTargetPlatformEdge({
        worldX: rawX,
        worldY: rawY,
        platformCells,
        explicitEdgeSide: input.edgeSide,
        rotationDeg: input.rotationDeg,
        preferManualRotation: input.preferManualRotation,
      });
      targetGridX = resolved.edge.anchorGridX;
      targetGridY = resolved.edge.anchorGridY;
      targetWorldX = resolved.edge.worldX;
      targetWorldY = resolved.edge.worldY;
      rotationDeg = resolved.edge.rotationDeg;
      edgeSide = resolved.edge.side;
      edgeKey = resolved.edge.edgeKey;
      hasPlatformAnchor = resolved.hasPlatformAnchor;
    } else if (placementMode === 'CORNER' && platformCells) {
      const resolved = resolveTargetPlatformCorner({
        worldX: rawX,
        worldY: rawY,
        platformCells,
      });
      targetGridX = resolved.corner.anchorGridX;
      targetGridY = resolved.corner.anchorGridY;
      targetWorldX = resolved.corner.worldX;
      targetWorldY = resolved.corner.worldY;
      edgeKey = resolved.corner.cornerKey;
      hasPlatformAnchor = resolved.hasPlatformAnchor;
    } else {
      const snapped = snapWorldToBuildGrid(rawX, rawY);
      targetGridX = snapped.gridX;
      targetGridY = snapped.gridY;
      targetWorldX = snapped.worldX;
      targetWorldY = snapped.worldY;
    }

    const distanceFromShipPx = round2(Math.hypot(targetWorldX - ship.x, targetWorldY - ship.y));
    const distToCorePx = Math.hypot(targetWorldX - corePos.x, targetWorldY - corePos.y);

    const canConnectToGrid = (() => {
      if (!blueprint?.linksToColonyCore || this.bundle.world.colony.coreHp <= 0) {
        return false;
      }
      if (distToCorePx <= FRONTIER_COLONY_CONFIG.CORE_DIRECT_GRID_RADIUS_PX) {
        return true;
      }
      const connectedIds = new Set(this.bundle.world.colony.energyGrid?.connectedStructureIds ?? []);
      for (const existing of Object.values(this.bundle.world.structures)) {
        if (!connectedIds.has(existing.structureId) || existing.hp <= 0) continue;
        if (!getStructurePowerProfile(existing.kind).relaysPower) continue;
        const pos = resolveStructureWorldPosition(existing);
        if (Math.hypot(targetWorldX - pos.x, targetWorldY - pos.y) <= FRONTIER_COLONY_CONFIG.RELAY_GRID_RADIUS_PX) {
          return true;
        }
      }
      return false;
    })();

    const makeResult = (
      valid: boolean,
      message: string,
      reason?: BuildPlacementRejectionReason,
      coords?: { cx: number; cy: number; chunkKey: string; localX: number; localY: number },
      affordable: boolean = blueprint
        ? hasEnoughResourcesForCost(this.bundle.world.resources, blueprint.cost)
        : false,
      replacesStructureId: string | null = null
    ): ModularPlacementPreview => ({
      valid,
      reason,
      message,
      blueprint,
      placementMode,
      gridX: targetGridX,
      gridY: targetGridY,
      worldX: targetWorldX,
      worldY: targetWorldY,
      cx: coords?.cx ?? 0,
      cy: coords?.cy ?? 0,
      chunkKey: coords?.chunkKey ?? '0,0',
      localX: coords?.localX ?? 800,
      localY: coords?.localY ?? 800,
      rotationDeg,
      edgeSide,
      edgeKey,
      replacesStructureId,
      distanceFromShipPx,
      affordable,
      linkedToCore: canConnectToGrid,
    });

    if (this.isClosed) {
      return makeResult(false, 'La sesión está cerrada.', 'SESSION_CLOSED');
    }
    if (!blueprint) {
      return makeResult(false, 'Módulo de construcción desconocido.', 'UNKNOWN_BLUEPRINT', undefined, false);
    }
    if (!isBlueprintUnlockedForWorld(this.bundle.world, blueprint.id)) {
      const reqRank = getRequiredRankForBlueprint(blueprint.id);
      return makeResult(
        false,
        `Plano bloqueado: requiere Rango de Colonia ${reqRank}.`,
        'BLUEPRINT_LOCKED'
      );
    }
    if (!Number.isFinite(input.worldX) || !Number.isFinite(input.worldY)) {
      return makeResult(false, 'Coordenadas de colocación inválidas.', 'INVALID_COORDINATES');
    }
    if (blueprint.isUniqueCore) {
      return makeResult(
        false,
        'El Núcleo de colonia es único y ya está operativo en (0,0).',
        'UNIQUE_CORE_EXISTS'
      );
    }
    if (
      input.placementRequestId !== undefined &&
      this.appliedBuildRequestIds.has(input.placementRequestId)
    ) {
      return makeResult(false, 'Solicitud de construcción duplicada ignorada.', 'DUPLICATE_REQUEST');
    }

    const halfCell = FRONTIER_BUILD_CONFIG.GRID_CELL_PX / 2;
    const boundMargin = placementMode === 'CELL' ? halfCell : FRONTIER_BUILD_CONFIG.WALL_EDGE_THICKNESS_PX;
    if (
      targetWorldX - boundMargin < -bounds.halfExtentPx ||
      targetWorldX + boundMargin > bounds.halfExtentPx ||
      targetWorldY - boundMargin < -bounds.halfExtentPx ||
      targetWorldY + boundMargin > bounds.halfExtentPx
    ) {
      return makeResult(false, 'Posición fuera de los límites del mundo.', 'OUT_OF_WORLD_BOUNDS');
    }

    const chunkCoord = worldPxToOfflineChunkCoord(targetWorldX, targetWorldY, bounds);
    if (!isChunkWithinOfflineBounds(chunkCoord.cx, chunkCoord.cy, bounds)) {
      return makeResult(false, 'Chunk fuera de los límites del mundo.', 'OUT_OF_WORLD_BOUNDS');
    }
    const chunkSize = FRONTIER_OFFLINE_LIMITS.CHUNK_SIZE_PX;
    const chunkOriginX = chunkCoord.cx * chunkSize - chunkSize / 2;
    const chunkOriginY = chunkCoord.cy * chunkSize - chunkSize / 2;
    const localX = round2(targetWorldX - chunkOriginX);
    const localY = round2(targetWorldY - chunkOriginY);
    const resolvedCoords = {
      cx: chunkCoord.cx,
      cy: chunkCoord.cy,
      chunkKey: formatChunkKey(chunkCoord.cx, chunkCoord.cy),
      localX,
      localY,
    };

    if (
      !isValidLocalChunkOffset(localX, chunkCoord.cx, bounds) ||
      !isValidLocalChunkOffset(localY, chunkCoord.cy, bounds)
    ) {
      return makeResult(
        false,
        'Coordenadas locales fuera de los límites del chunk.',
        'OUT_OF_WORLD_BOUNDS',
        resolvedCoords
      );
    }

    if (distanceFromShipPx > FRONTIER_BUILD_CONFIG.MAX_BUILD_RANGE_FROM_SHIP_PX) {
      return makeResult(
        false,
        `Fuera de rango de construcción (${Math.round(distanceFromShipPx)}/${FRONTIER_BUILD_CONFIG.MAX_BUILD_RANGE_FROM_SHIP_PX} px).`,
        'OUT_OF_BUILD_RANGE',
        resolvedCoords
      );
    }

    // Strict platform-border anchor requirement for EDGE walls/gates and CORNER bastions (zero floating walls)
    if ((placementMode === 'EDGE' || placementMode === 'CORNER') && !hasPlatformAnchor) {
      return makeResult(
        false,
        placementMode === 'CORNER'
          ? 'Requiere el vértice de una plataforma construida.'
          : 'Coloca primero una plataforma: los muros y compuertas solo se anclan en bordes de plataforma.',
        'REQUIRES_PLATFORM_EDGE',
        resolvedCoords
      );
    }

    const coreExclusion =
      placementMode === 'CELL'
        ? FRONTIER_BUILD_CONFIG.COLONY_CORE_EXCLUSION_RADIUS_PX
        : FRONTIER_PHYSICS_CONFIG.COLONY_CORE_SOLID_RADIUS_PX;
    if (distToCorePx < coreExclusion) {
      return makeResult(
        false,
        'Espacio reservado por el Núcleo de colonia en (0,0).',
        'OVERLAPS_COLONY_CORE',
        resolvedCoords
      );
    }

    // Check asteroid collision in nearby chunks
    const nearbyChunks = this.getVisibleChunksAround(targetWorldX, targetWorldY, 1);
    for (const chunk of nearbyChunks) {
      for (const ast of chunk.asteroids) {
        const minClearance =
          placementMode === 'CELL'
            ? ast.radiusPx + halfCell * 0.72 + FRONTIER_BUILD_CONFIG.ASTEROID_CLEARANCE_PADDING_PX
            : ast.radiusPx +
              FRONTIER_BUILD_CONFIG.WALL_EDGE_THICKNESS_PX * 0.6 +
              FRONTIER_BUILD_CONFIG.ASTEROID_CLEARANCE_PADDING_PX;
        if (Math.hypot(ast.globalX - targetWorldX, ast.globalY - targetWorldY) < minClearance) {
          return makeResult(
            false,
            'Bloqueado por un asteroide en esta posición.',
            'OVERLAPS_ASTEROID',
            resolvedCoords
          );
        }
      }
    }

    const existingList = Object.values(this.bundle.world.structures);
    let replacesStructureId: string | null = null;

    if (placementMode === 'EDGE' && edgeKey) {
      for (const existing of existingList) {
        const existingEdgeKey = this.resolveExistingStructureEdgeKey(existing);
        if (existingEdgeKey === edgeKey) {
          if (
            blueprint.kind === 'GATE_DOOR' &&
            (existing.kind === 'WALL_SEGMENT' || existing.kind === 'ARMORED_WALL')
          ) {
            replacesStructureId = existing.structureId;
            break;
          }
          return makeResult(
            false,
            `Este borde ya está ocupado por ${existing.name}.`,
            'OVERLAPS_STRUCTURE',
            resolvedCoords
          );
        }
      }
    } else if (placementMode === 'CORNER' && edgeKey) {
      for (const existing of existingList) {
        if (existing.placementMode === 'CORNER' && existing.edgeKey === edgeKey) {
          return makeResult(
            false,
            `Este vértice ya tiene ${existing.name}.`,
            'OVERLAPS_STRUCTURE',
            resolvedCoords
          );
        }
      }
    } else {
      // CELL blueprints coexist cleanly with EDGE walls and CORNER bastions on the same platform perimeter
      for (const existing of existingList) {
        if (existing.placementMode === 'EDGE' || existing.placementMode === 'CORNER') {
          continue;
        }
        const info = this.resolveExistingStructureGridAndLayer(existing);
        if (info.gridX === targetGridX && info.gridY === targetGridY) {
          if (!canLayersOverlapOnSameCell(blueprint.layer, info.layer)) {
            return makeResult(
              false,
              blueprint.layer === 'PLATFORM'
                ? 'Ya existe una plataforma en esta casilla.'
                : `Casilla ocupada por ${existing.name}.`,
              'OVERLAPS_STRUCTURE',
              resolvedCoords
            );
          }
        }
      }
    }

    if (
      replacesStructureId === null &&
      existingList.length >= FRONTIER_OFFLINE_LIMITS.MAX_STRUCTURES_PER_WORLD
    ) {
      return makeResult(
        false,
        'Límite máximo de estructuras alcanzado en este mundo.',
        'STRUCTURE_LIMIT_REACHED',
        resolvedCoords
      );
    }

    const affordable = hasEnoughResourcesForCost(this.bundle.world.resources, blueprint.cost);
    if (!affordable) {
      return makeResult(
        false,
        'Materiales insuficientes para construir este módulo.',
        'INSUFFICIENT_RESOURCES',
        resolvedCoords,
        false,
        replacesStructureId
      );
    }

    const validMessage =
      replacesStructureId !== null && edgeSide
        ? `Sustituye muro en borde ${edgeSideLabelEs(edgeSide)} · (${targetGridX}, ${targetGridY})`
        : placementMode === 'EDGE' && edgeSide
          ? `Borde ${edgeSideLabelEs(edgeSide)} válido · (${targetGridX}, ${targetGridY})`
          : placementMode === 'CORNER'
            ? `Vértice de plataforma válido · (${targetGridX}, ${targetGridY})`
            : `Posición válida · (${targetGridX}, ${targetGridY})${blueprint.rotatable ? ` · ${rotationDeg}°` : ''}`;

    return makeResult(
      true,
      validMessage,
      undefined,
      resolvedCoords,
      true,
      replacesStructureId
    );
  }

  /**
   * Authoritative atomic placement of a modular colony structure.
   * Validates platform borders, range, overlap, unique Colony Core, duplicate request ID, and resources
   * before deducting materials, atomically replacing walls with gates when applicable, and persisting
   * via the existing revision/debounced IndexedDB pipeline.
   */
  public placeModularStructure(input: ModularPlacementInput): PlaceModularStructureResult {
    const preview = this.previewModularPlacement(input);
    if (!preview.valid || !preview.blueprint) {
      return {
        accepted: false,
        reason: preview.reason ?? 'INVALID_COORDINATES',
        message: preview.message,
        structure: null,
        replacedStructureId: null,
        preview,
      };
    }

    const bp = preview.blueprint;
    const res = this.bundle.world.resources;
    const keys = ['alloy', 'energy', 'crystal', 'minerals', 'biomass'] as const;

    // Atomic check & deduct (never allows negative values)
    for (const k of keys) {
      const needed = bp.cost[k] ?? 0;
      if (needed < 0 || !Number.isFinite(needed) || res[k] < needed) {
        return {
          accepted: false,
          reason: 'INSUFFICIENT_RESOURCES',
          message: 'Materiales insuficientes para construir este módulo.',
          structure: null,
          replacedStructureId: null,
          preview: { ...preview, valid: false, reason: 'INSUFFICIENT_RESOURCES', affordable: false },
        };
      }
    }

    const costPaid: Partial<
      Pick<FrontierResourcesState, 'alloy' | 'energy' | 'crystal' | 'minerals' | 'biomass'>
    > = {};
    for (const k of keys) {
      const needed = bp.cost[k] ?? 0;
      if (needed > 0) {
        res[k] = Math.max(0, round2(res[k] - needed));
        costPaid[k] = needed;
      }
    }

    if (input.placementRequestId !== undefined) {
      this.recordAppliedBuildRequestId(input.placementRequestId);
    }

    let replacedStructureId: string | null = null;
    if (preview.replacesStructureId && this.bundle.world.structures[preview.replacesStructureId]) {
      const replaced = this.bundle.world.structures[preview.replacesStructureId];
      if (
        (replaced.kind === 'WALL_SEGMENT' || replaced.kind === 'ARMORED_WALL') &&
        bp.kind === 'GATE_DOOR'
      ) {
        delete this.bundle.world.structures[preview.replacesStructureId];
        replacedStructureId = preview.replacesStructureId;
      }
    }

    const now = this.nowMs();
    this.structureCounter += 1;
    const structureId = `mod_${bp.id.toLowerCase()}_${now.toString(36)}_${this.structureCounter}`;

    const record: FrontierStructureRecord = {
      structureId,
      kind: bp.kind,
      name: bp.name,
      chunkKey: preview.chunkKey,
      cx: preview.cx,
      cy: preview.cy,
      localX: preview.localX,
      localY: preview.localY,
      hp: bp.maxHp,
      maxHp: bp.maxHp,
      level: 1,
      builtAtMs: now,
      updatedAtMs: now,
      category: bp.category,
      layer: bp.layer,
      rotationDeg: preview.rotationDeg,
      footprintCells: { ...bp.footprintCells },
      gridX: preview.gridX,
      gridY: preview.gridY,
      worldX: preview.worldX,
      worldY: preview.worldY,
      buildState: bp.defaultBuildState,
      linkedCoreId: preview.linkedToCore ? 'colony_core' : null,
      costPaid,
      storage: bp.kind === 'STORAGE_DEPOT' ? createInitialDepotStorageState() : undefined,
      workstation: bp.kind === 'WORKSTATION' ? { totalCrafted: 0 } : undefined,
      placementMode: preview.placementMode,
      edgeSide: preview.edgeSide,
      edgeKey: preview.edgeKey,
      doorState: bp.kind === 'GATE_DOOR' ? 'CLOSED' : undefined,
      armor: getStructureArmor(bp.kind),
      turret:
        bp.kind === 'TURRET' || bp.kind === 'HEAVY_TURRET'
          ? {
              cooldownRemainingMs: 0,
              lastFiredSimMs: null,
              totalShotsFired: 0,
              totalKills: 0,
              currentTargetEnemyId: null,
              lastShotBlockReason: null,
            }
          : undefined,
    };

    this.bundle.world.structures[structureId] = record;
    if (!this.bundle.world.discoveredChunkKeys.includes(preview.chunkKey)) {
      this.bundle.world.discoveredChunkKeys = [
        ...this.bundle.world.discoveredChunkKeys,
        preview.chunkKey,
      ].sort();
    }

    if (bp.powerCapacityDelta > 0) {
      this.bundle.world.colony.powerCapacity += bp.powerCapacityDelta;
    }
    if (bp.powerUsedDelta > 0) {
      this.bundle.world.colony.powerUsed += bp.powerUsedDelta;
    }

    this.recomputeColonyPowerGridInMemory();
    this.emitProgressionEvent({
      type: 'STRUCTURE_BUILT',
      structureId,
      kind: bp.kind,
      linkedToCore: preview.linkedToCore,
    });
    this.markWorldMutated();

    const finalRecord = this.bundle.world.structures[structureId];
    const builtMsg =
      replacedStructureId !== null && preview.edgeSide
        ? `${bp.name} instalada sustituyendo muro en borde ${edgeSideLabelEs(preview.edgeSide)}.`
        : preview.placementMode === 'EDGE' && preview.edgeSide
          ? `${bp.name} construida en borde ${edgeSideLabelEs(preview.edgeSide)} (${preview.gridX}, ${preview.gridY}).`
          : preview.placementMode === 'CORNER'
            ? `${bp.name} construida en vértice (${preview.gridX}, ${preview.gridY}).`
            : `${bp.name} construido en (${preview.gridX}, ${preview.gridY}).`;

    return {
      accepted: true,
      message: builtMsg,
      structure: {
        ...finalRecord,
        footprintCells: finalRecord.footprintCells ? { ...finalRecord.footprintCells } : undefined,
        costPaid: finalRecord.costPaid ? { ...finalRecord.costPaid } : undefined,
        storage: finalRecord.storage
          ? { capacity: finalRecord.storage.capacity, items: { ...finalRecord.storage.items } }
          : undefined,
        workstation: finalRecord.workstation ? { ...finalRecord.workstation } : undefined,
        turret: finalRecord.turret ? { ...finalRecord.turret } : undefined,
      },
      replacedStructureId,
      preview,
    };
  }

  /**
   * Toggles (or explicitly sets) the OPEN / CLOSED state of a constructed `GATE_DOOR`
   * (including legacy Stage 3/4 gates). Persists via the standard revision/IndexedDB pipeline.
   */
  public toggleGateDoor(
    structureId: string,
    desiredState?: FrontierDoorState
  ): ToggleGateDoorResult {
    if (this.isClosed) {
      return {
        accepted: false,
        reason: 'SESSION_CLOSED',
        message: 'La sesión está cerrada.',
        structureId,
        doorState: null,
      };
    }
    const st = this.bundle.world.structures[structureId];
    if (!st) {
      return {
        accepted: false,
        reason: 'NOT_FOUND',
        message: 'Compuerta no encontrada.',
        structureId,
        doorState: null,
      };
    }
    if (st.kind !== 'GATE_DOOR') {
      return {
        accepted: false,
        reason: 'NOT_A_GATE',
        message: 'Esta estructura no es una compuerta.',
        structureId,
        doorState: null,
      };
    }
    if (st.hp <= 0 || st.operationalState === 'DAMAGED') {
      return {
        accepted: false,
        reason: 'GATE_DAMAGED',
        message: 'La compuerta está averiada.',
        structureId,
        doorState: st.doorState ?? 'CLOSED',
      };
    }

    const current: FrontierDoorState = st.doorState ?? 'CLOSED';
    const nextState: FrontierDoorState =
      desiredState ?? (current === 'OPEN' ? 'CLOSED' : 'OPEN');

    st.doorState = nextState;
    st.updatedAtMs = this.nowMs();
    this.markWorldMutated();

    return {
      accepted: true,
      message: nextState === 'OPEN' ? 'Compuerta abierta.' : 'Compuerta cerrada.',
      structureId,
      doorState: nextState,
    };
  }

  /**
   * Finds the nearest `GATE_DOOR` within `maxRangePx` of `(x, y)` for `[E]` interaction / HUD button.
   */
  public findNearestGateDoor(
    x: number,
    y: number,
    maxRangePx: number = 140
  ): { readonly structure: FrontierStructureRecord; readonly distancePx: number } | null {
    let best: { structure: FrontierStructureRecord; distancePx: number } | null = null;
    for (const st of Object.values(this.bundle.world.structures)) {
      if (st.kind !== 'GATE_DOOR' || st.hp <= 0) continue;
      const pos = resolveStructureWorldPosition(st);
      const dist = Math.hypot(pos.x - x, pos.y - y);
      if (dist <= maxRangePx && (!best || dist < best.distancePx)) {
        best = { structure: { ...st }, distancePx: round2(dist) };
      }
    }
    return best;
  }

  /**
   * Returns all unique constructed platform borders near `(centerX, centerY)` along with any
   * currently occupying edge structure kind, used by `FrontierScene` to highlight valid build borders.
   */
  public getValidPlatformEdgesNear(
    centerX: number,
    centerY: number,
    maxDistancePx: number = FRONTIER_BUILD_CONFIG.MAX_BUILD_RANGE_FROM_SHIP_PX
  ): Array<{
    readonly edge: CanonicalEdgeGeometry;
    readonly occupiedKind: FrontierStructureKind | null;
  }> {
    const occupiedByEdgeKey = new Map<string, FrontierStructureKind>();
    for (const st of Object.values(this.bundle.world.structures)) {
      const key = this.resolveExistingStructureEdgeKey(st);
      if (key) {
        occupiedByEdgeKey.set(key, st.kind);
      }
    }

    const sides: readonly FrontierWallEdgeSide[] = ['NORTH', 'EAST', 'SOUTH', 'WEST'];
    const seen = new Set<string>();
    const results: Array<{
      readonly edge: CanonicalEdgeGeometry;
      readonly occupiedKind: FrontierStructureKind | null;
    }> = [];

    for (const st of Object.values(this.bundle.world.structures)) {
      if (!isPlatformKind(st.kind)) continue;
      const info = this.resolveExistingStructureGridAndLayer(st);
      for (const side of sides) {
        const edge = computeCanonicalEdgeGeometry(info.gridX, info.gridY, side);
        if (seen.has(edge.edgeKey)) continue;
        seen.add(edge.edgeKey);
        if (Math.hypot(edge.worldX - centerX, edge.worldY - centerY) <= maxDistancePx + 40) {
          results.push({
            edge,
            occupiedKind: occupiedByEdgeKey.get(edge.edgeKey) ?? null,
          });
        }
      }
    }
    return results;
  }

  /**
   * Collects all physical 2D solid colliders around `(centerX, centerY)` for the ship solver.
   */
  public getSolidColliders(options?: {
    readonly centerX?: number;
    readonly centerY?: number;
    readonly queryRadiusPx?: number;
    readonly includeAsteroids?: boolean;
  }): FrontierSolidCollider[] {
    const centerX = options?.centerX ?? this.bundle.world.playerState.x;
    const centerY = options?.centerY ?? this.bundle.world.playerState.y;
    const queryRadiusPx = options?.queryRadiusPx ?? 360;
    const includeAsteroids = options?.includeAsteroids ?? true;

    let asteroids: OfflineAsteroidNode[] | undefined;
    if (includeAsteroids) {
      const chunks = this.getVisibleChunksAround(centerX, centerY, 1);
      asteroids = [];
      for (const ch of chunks) {
        for (const ast of ch.asteroids) {
          asteroids.push(ast);
        }
      }
    }

    return collectFrontierSolidColliders({
      world: this.bundle.world,
      centerX,
      centerY,
      queryRadiusPx,
      asteroids,
    });
  }

  /**
   * Executes one anti-tunneling sub-stepped 2D collision resolution step for the player ship.
   */
  public resolveShipPhysicsStep(input: {
    readonly prevX: number;
    readonly prevY: number;
    readonly targetX: number;
    readonly targetY: number;
    readonly vx?: number;
    readonly vy?: number;
    readonly radius?: number;
    readonly includeAsteroids?: boolean;
  }): CircleMovementCollisionResult {
    const radius = input.radius ?? FRONTIER_PHYSICS_CONFIG.SHIP_COLLISION_RADIUS_PX;
    const midX = (input.prevX + input.targetX) / 2;
    const midY = (input.prevY + input.targetY) / 2;
    const travel = Math.hypot(input.targetX - input.prevX, input.targetY - input.prevY);
    const colliders = this.getSolidColliders({
      centerX: midX,
      centerY: midY,
      queryRadiusPx: Math.max(260, travel + radius + 160),
      includeAsteroids: input.includeAsteroids ?? true,
    });

    return resolveCircleMovementCollisions({
      prevX: input.prevX,
      prevY: input.prevY,
      targetX: input.targetX,
      targetY: input.targetY,
      radius,
      vx: input.vx,
      vy: input.vy,
      colliders,
      worldHalfExtentPx: this.getBounds().halfExtentPx,
    });
  }

  /**
   * Guarantees a safe non-overlapping spawn position outside the solid Colony Core and structures.
   */
  public findSafeSpawnPosition(
    x: number,
    y: number,
    radius: number = FRONTIER_PHYSICS_CONFIG.SHIP_COLLISION_RADIUS_PX
  ): { readonly x: number; readonly y: number; readonly adjusted: boolean } {
    const colliders = this.getSolidColliders({
      centerX: x,
      centerY: y,
      queryRadiusPx: 420,
      includeAsteroids: true,
    });
    return findSafeInitialSpawnPosition({
      x,
      y,
      radius,
      colliders,
      worldHalfExtentPx: this.getBounds().halfExtentPx,
    });
  }

  public removeStructure(structureId: string): boolean {
    this.assertOpen();
    const existing = this.bundle.world.structures[structureId];
    if (!existing) return false;

    // Resource safety: return any stored items inside a dismantled STORAGE_DEPOT back to ship inventory
    if (existing.kind === 'STORAGE_DEPOT' && existing.storage) {
      for (const [key, qty] of Object.entries(existing.storage.items)) {
        if (isStorableResourceKey(key) && typeof qty === 'number' && Number.isFinite(qty) && qty > 0) {
          const currentShip = getShipResourceAmount(this.bundle.world.resources, key);
          setShipResourceAmount(this.bundle.world.resources, key, currentShip + qty);
        }
      }
    }

    delete this.bundle.world.structures[structureId];

    const bp = existing.layer !== undefined ? getFrontierBuildBlueprint(existing.kind) : null;
    if (bp) {
      if (bp.powerCapacityDelta > 0) {
        this.bundle.world.colony.powerCapacity = Math.max(
          50,
          this.bundle.world.colony.powerCapacity - bp.powerCapacityDelta
        );
      }
      if (bp.powerUsedDelta > 0) {
        this.bundle.world.colony.powerUsed = Math.max(
          0,
          this.bundle.world.colony.powerUsed - bp.powerUsedDelta
        );
      }
    } else if (existing.kind === 'SOLAR_ARRAY') {
      this.bundle.world.colony.powerCapacity = Math.max(
        50,
        this.bundle.world.colony.powerCapacity - 25
      );
    } else if (existing.kind === 'GENERATOR') {
      this.bundle.world.colony.powerCapacity = Math.max(
        50,
        this.bundle.world.colony.powerCapacity - 35
      );
    } else {
      this.bundle.world.colony.powerUsed = Math.max(0, this.bundle.world.colony.powerUsed - 10);
    }

    this.recomputeColonyPowerGridInMemory();
    this.emitProgressionEvent({ type: 'WORLD_STATE_SYNC' });
    this.markWorldMutated();
    return true;
  }

  // ============================================================================
  // Stage 4: Colony Energy Simulation, Power Grid, Storage Depots & Workstation
  // ============================================================================

  private recordBoundedRequestId(
    set: Set<string>,
    order: string[],
    requestId: string
  ): void {
    set.add(requestId);
    order.push(requestId);
    if (order.length > MAX_TRACKED_COLONY_REQUEST_IDS) {
      const oldest = order.shift();
      if (oldest !== undefined) {
        set.delete(oldest);
      }
    }
  }

  private recomputeColonyPowerGridInMemory(): void {
    if (!this.bundle.world.colony.energyGrid) {
      this.bundle.world.colony.energyGrid = createInitialColonyEnergyState(
        this.bundle.world.updatedAtMs
      );
    }
    const evaluation = evaluateColonyPowerGrid(this.bundle.world);
    applyColonyPowerGridEvaluation(this.bundle.world, evaluation);
  }

  public getColonyEnergyState(): FrontierColonyEnergyState {
    if (!this.bundle.world.colony.energyGrid) {
      this.recomputeColonyPowerGridInMemory();
    }
    const eg = this.bundle.world.colony.energyGrid!;
    return {
      ...eg,
      connectedStructureIds: [...eg.connectedStructureIds],
      disconnectedStructureIds: [...eg.disconnectedStructureIds],
    };
  }

  public getColonyStorageSummary(): ColonyStorageSummary {
    return computeColonyStorageSummary(this.bundle.world.structures);
  }

  public isSimulationPaused(): boolean {
    return this.simulationPaused;
  }

  public setSimulationPaused(paused: boolean): void {
    if (this.simulationPaused === paused) return;
    this.simulationPaused = paused;
    this.emit();
  }

  /**
   * Updates structure HP (e.g. marking damaged at 0 HP or repairing > 0) and recomputes
   * the colony power network immediately.
   */
  public setStructureHp(structureId: string, nextHp: number): boolean {
    this.assertOpen();
    const st = this.bundle.world.structures[structureId];
    if (!st || !Number.isFinite(nextHp)) return false;
    st.hp = Math.max(0, Math.min(st.maxHp, round2(nextHp)));
    st.updatedAtMs = this.nowMs();
    this.recomputeColonyPowerGridInMemory();
    this.markWorldMutated();
    return true;
  }

  /**
   * Updates the player ship's hull HP clamped cleanly to `[0, maxHp]`.
   */
  public setPlayerHp(nextHp: number): number {
    this.assertOpen();
    if (!Number.isFinite(nextHp)) return this.bundle.world.playerState.hp;
    const clamped = Math.max(0, Math.min(this.bundle.world.playerState.maxHp, round2(nextHp)));
    this.bundle.world.playerState.hp = clamped;
    this.markWorldMutated();
    return clamped;
  }

  /**
   * Directly sets colony energy reserve (clamped to `[0, energyReserveCapacity]`) and
   * recomputes power states. Useful for controlled testing or emergency transfers.
   */
  public setColonyEnergyReserve(nextReserve: number): FrontierColonyEnergyState {
    this.assertOpen();
    if (!Number.isFinite(nextReserve)) {
      throw new FrontierOfflinePersistenceError(
        'VALIDATION_ERROR',
        'Colony energy reserve must be finite',
        'Valor de reserva energética inválido.'
      );
    }
    const evaluation = evaluateColonyPowerGrid(this.bundle.world, {
      overrideReserve: Math.max(0, round2(nextReserve)),
    });
    applyColonyPowerGridEvaluation(this.bundle.world, evaluation);
    this.markWorldMutated();
    return this.getColonyEnergyState();
  }

  /**
   * Returns current sub-frame visual interpolation alpha in `[0, 1)` between the previous
   * and current 60 Hz collision-resolved enemy transforms (for smooth 120/144 Hz rendering).
   */
  public getMotionInterpolationAlpha(): number {
    return Math.max(0, Math.min(1, this.motionAccumulatorMs / ENEMY_MOTION_STEP_MS));
  }

  /**
   * Returns the smoothly interpolated visual transform `(x, y, headingRad, speedRatio, hitFlashRatio)`
   * for a live enemy in this Offline world.
   */
  public getEnemyVisualTransform(
    enemyId: string,
    alpha?: number
  ): EnemyVisualTransform | null {
    const ts = this.bundle.world.colony.threatState;
    if (!ts) return null;
    const enemy = ts.enemies.find((e) => e.enemyId === enemyId);
    if (!enemy) return null;
    const fallbackTarget =
      enemy.targetStructureId === 'player'
        ? { x: this.bundle.world.playerState.x, y: this.bundle.world.playerState.y }
        : { x: this.bundle.world.colony.corePosition.x, y: this.bundle.world.colony.corePosition.y };
    return getEnemyVisualTransform(
      this.worldId,
      enemy,
      alpha ?? this.getMotionInterpolationAlpha(),
      fallbackTarget
    );
  }

  /**
   * Advances deterministic colony simulation with separated high-frequency kinematics & fixed strategic quanta:
   * - Continuous enemy kinematics run at exact 60 Hz (`16.6667 ms`, 15 substeps per 250ms quantum).
   * - Economy, energy, waves, strategic AI/pathfinding, attacks & turrets run at exact 4 Hz (`250 ms` quanta).
   * - Bit-for-bit FPS-independent (`120x16.6667ms === 2x1000ms` execute identical 120 motion substeps & 8 sim ticks).
   * - Strictly paused while `simulationPaused === true` or session closed (`PAUSED_WHILE_OFFLINE`).
   * - Never spams IndexedDB or React snapshots on 60 Hz motion-only frames (checkpoints on 250ms milestones).
   */
  public stepColonySimulation(deltaMs: number): ColonySimulationStepReport {
    if (this.isClosed || this.simulationPaused) {
      return {
        ticksExecuted: 0,
        advancedMs: 0,
        motionSubstepsExecuted: 0,
        motionInterpolationAlpha: this.getMotionInterpolationAlpha(),
        paused: true,
        energyState: this.getColonyEnergyState(),
        gridStatusChanged: false,
        threatState: this.getThreatState(),
        turretShotsCount: 0,
        enemyAttacksCount: 0,
        spawnedEnemyIds: [],
        defeatedEnemyIds: [],
        destroyedStructureIds: [],
        waveStarted: null,
        waveCleared: null,
        defeatTriggered: false,
      };
    }

    const safeDelta = Number.isFinite(deltaMs)
      ? Math.max(0, Math.min(FRONTIER_COLONY_CONFIG.MAX_STEP_DELTA_MS, deltaMs))
      : 0;
    const quantum = FRONTIER_COLONY_CONFIG.SIM_QUANTUM_MS;
    const totalMotionAccum = Math.max(0, this.motionAccumulatorMs) + safeDelta;
    const motionSubsteps = Math.floor((totalMotionAccum + 1e-6) / ENEMY_MOTION_STEP_MS);
    this.motionAccumulatorMs = Math.max(
      0,
      totalMotionAccum - motionSubsteps * ENEMY_MOTION_STEP_MS
    );

    let ticks = 0;
    let gridStatusChanged = false;
    let totalTurretShots = 0;
    let totalEnemyAttacks = 0;
    const spawnedEnemyIds: string[] = [];
    const defeatedEnemyIds: string[] = [];
    const destroyedStructureIds: string[] = [];
    let waveStarted: number | null = null;
    let waveCleared: number | null = null;
    let defeatTriggered = false;
    let defenseSignificantChange = false;

    const now = this.nowMs();
    for (let m = 0; m < motionSubsteps; m++) {
      const currentSimClockMs = this.bundle.world.colony.energyGrid?.simulationClockMs ?? 0;
      advanceColonyEnemyKinematicsStep({
        world: this.bundle.world,
        simClockMs: currentSimClockMs,
        stepMs: ENEMY_MOTION_STEP_MS,
      });

      this.motionSubstepCounter += 1;
      if (this.motionSubstepCounter >= ENEMY_MOTION_SUBSTEPS_PER_QUANTUM) {
        this.motionSubstepCounter = 0;
        ticks += 1;

        const energyStep = advanceColonyEnergySimulation({
          world: this.bundle.world,
          deltaMs: quantum,
          accumulatorMs: 0,
          nowMs: now,
        });
        if (energyStep.gridStatusChanged) {
          gridStatusChanged = true;
        }

        const simClockMs = this.bundle.world.colony.energyGrid?.simulationClockMs ?? 0;
        const defenseTick: DefenseTickResult = advanceColonyDefenseTick({
          world: this.bundle.world,
          simClockMs,
          nowMs: now,
          tickMs: quantum,
          skipMotionInTick: true,
        });

        if (defenseTick.events.length > 0) {
          this.pendingCombatEvents.push(...defenseTick.events);
          if (this.pendingCombatEvents.length > 128) {
            this.pendingCombatEvents = this.pendingCombatEvents.slice(-128);
          }
        }
        totalTurretShots += defenseTick.turretShotsCount;
        totalEnemyAttacks += defenseTick.enemyAttacksCount;
        if (defenseTick.spawnedEnemyIds.length > 0) {
          spawnedEnemyIds.push(...defenseTick.spawnedEnemyIds);
        }
        if (defenseTick.defeatedEnemyIds.length > 0) {
          defeatedEnemyIds.push(...defenseTick.defeatedEnemyIds);
          if (
            this.emitProgressionEvent({
              type: 'ENEMIES_DEFEATED',
              enemyIds: defenseTick.defeatedEnemyIds,
            })
          ) {
            defenseSignificantChange = true;
          }
        }
        if (defenseTick.destroyedStructureIds.length > 0) {
          destroyedStructureIds.push(...defenseTick.destroyedStructureIds);
          this.emitProgressionEvent({ type: 'WORLD_STATE_SYNC' });
        }
        if (defenseTick.waveStarted !== null) {
          waveStarted = defenseTick.waveStarted;
        }
        if (defenseTick.waveCleared !== null) {
          waveCleared = defenseTick.waveCleared;
          if (
            this.emitProgressionEvent({
              type: 'WAVE_CLEARED',
              waveNumber: defenseTick.waveCleared,
            })
          ) {
            defenseSignificantChange = true;
          }
        }
        if (defenseTick.defeatTriggered) {
          defeatTriggered = true;
        }
        if (defenseTick.stateChangedSignificantly) {
          defenseSignificantChange = true;
        }
        if (energyStep.gridStatusChanged) {
          if (this.emitProgressionEvent({ type: 'WORLD_STATE_SYNC' })) {
            defenseSignificantChange = true;
          }
        }
      }
    }

    if (ticks > 0) {
      const eg = this.bundle.world.colony.energyGrid!;
      const reserveDelta = Math.abs(eg.energyReserve - this.lastPersistedEnergyReserve);
      const clockDelta = eg.simulationClockMs - this.lastPersistedSimClockMs;
      if (
        gridStatusChanged ||
        defenseSignificantChange ||
        reserveDelta >= ENERGY_CHECKPOINT_DELTA ||
        clockDelta >= ENERGY_CHECKPOINT_INTERVAL_MS
      ) {
        this.markWorldMutated();
      } else {
        this.emit();
      }
    }

    return {
      ticksExecuted: ticks,
      advancedMs: ticks * quantum,
      motionSubstepsExecuted: motionSubsteps,
      motionInterpolationAlpha: this.getMotionInterpolationAlpha(),
      paused: false,
      energyState: this.getColonyEnergyState(),
      gridStatusChanged,
      threatState: this.getThreatState(),
      turretShotsCount: totalTurretShots,
      enemyAttacksCount: totalEnemyAttacks,
      spawnedEnemyIds,
      defeatedEnemyIds,
      destroyedStructureIds,
      waveStarted,
      waveCleared,
      defeatTriggered,
    };
  }

  // ============================================================================
  // Stage 5: Threat Waves, Structural Integrity, Turret Combat & Repair APIs
  // ============================================================================

  public getThreatState(): FrontierColonyThreatState {
    const ts = ensureColonyThreatState(this.bundle.world);
    return {
      ...ts,
      config: { ...ts.config },
      enemies: ts.enemies.map((e) => ({ ...e })),
    };
  }

  public drainCombatEvents(): FrontierCombatVisualEvent[] {
    if (this.pendingCombatEvents.length === 0) return [];
    const out = this.pendingCombatEvents;
    this.pendingCombatEvents = [];
    return out;
  }

  public configureThreatSettings(
    patch: Partial<FrontierThreatConfig>
  ): FrontierColonyThreatState {
    this.assertOpen();
    const ts = ensureColonyThreatState(this.bundle.world);
    const nextConfig = createDefaultThreatConfig({
      ...ts.config,
      ...patch,
    });
    const prevPrep = ts.config.prepDurationMs;
    ts.config = nextConfig;
    const simClockMs = this.bundle.world.colony.energyGrid?.simulationClockMs ?? 0;
    if (
      ts.phase === 'PREP' &&
      ts.waveNumber === 0 &&
      patch.prepDurationMs !== undefined &&
      patch.prepDurationMs !== prevPrep
    ) {
      ts.nextWaveAtSimMs = round2(simClockMs + nextConfig.prepDurationMs);
    }
    this.markWorldMutated();
    return this.getThreatState();
  }

  public triggerNextWaveNow(): {
    readonly accepted: boolean;
    readonly waveNumber: number;
    readonly message: string;
  } {
    if (this.isClosed) {
      return { accepted: false, waveNumber: 0, message: 'La sesión está cerrada.' };
    }
    const ts = ensureColonyThreatState(this.bundle.world);
    if (ts.defeatTriggered && ts.config.defeatOnCoreZero) {
      return {
        accepted: false,
        waveNumber: ts.waveNumber,
        message: 'La colonia está derrotada. Recupera el Núcleo antes de iniciar una oleada.',
      };
    }
    if (ts.phase === 'ACTIVE') {
      return {
        accepted: false,
        waveNumber: ts.waveNumber,
        message: `La oleada ${ts.waveNumber} ya está en curso.`,
      };
    }

    const simClockMs = this.bundle.world.colony.energyGrid?.simulationClockMs ?? 0;
    ts.config.enabled = true;
    ts.waveNumber += 1;
    ts.phase = 'ACTIVE';
    ts.activeWaveStartedAtSimMs = simClockMs;
    ts.remainingToSpawnInWave = computeWaveEnemyCount(ts.waveNumber, ts.config);
    ts.spawnCooldownRemainingMs = 0;

    // Spawn first vanguard immediately while respecting maxSimultaneousEnemies
    if (ts.remainingToSpawnInWave > 0 && ts.enemies.length < ts.config.maxSimultaneousEnemies) {
      const firstEnemy = createEnemyForWave({
        world: this.bundle.world,
        threat: ts,
        waveNumber: ts.waveNumber,
        simClockMs,
      });
      ts.enemies.push(firstEnemy);
      ts.remainingToSpawnInWave -= 1;
      ts.spawnCooldownRemainingMs = FRONTIER_DEFENSE_CONFIG.SPAWN_STAGGER_INTERVAL_MS;
    }

    this.markWorldMutated();
    return {
      accepted: true,
      waveNumber: ts.waveNumber,
      message: `Oleada ${ts.waveNumber} iniciada: hostiles detectados en el perímetro.`,
    };
  }

  public spawnThreatEnemy(input?: SpawnThreatEnemyInput): SpawnThreatEnemyResult {
    if (this.isClosed) {
      return {
        accepted: false,
        reason: 'SESSION_CLOSED',
        message: 'La sesión está cerrada.',
        enemy: null,
      };
    }
    const ts = ensureColonyThreatState(this.bundle.world);
    if (ts.defeatTriggered && ts.config.defeatOnCoreZero) {
      return {
        accepted: false,
        reason: 'COLONY_DEFEATED',
        message: 'No se pueden generar hostiles mientras la colonia está derrotada.',
        enemy: null,
      };
    }
    if (ts.enemies.length >= ts.config.maxSimultaneousEnemies) {
      return {
        accepted: false,
        reason: 'MAX_ENEMIES_REACHED',
        message: `Límite máximo de enemigos simultáneos alcanzado (${ts.config.maxSimultaneousEnemies}).`,
        enemy: null,
      };
    }
    const simClockMs = this.bundle.world.colony.energyGrid?.simulationClockMs ?? 0;
    const waveNumber = Math.max(1, input?.waveNumber ?? Math.max(1, ts.waveNumber));
    const enemy = createEnemyForWave({
      world: this.bundle.world,
      threat: ts,
      waveNumber,
      simClockMs,
      archetype: input?.archetype,
      overridePosition:
        input?.x !== undefined && input?.y !== undefined ? { x: input.x, y: input.y } : undefined,
      overrideHp: input?.hp,
    });
    ts.enemies.push(enemy);
    this.markWorldMutated();
    return {
      accepted: true,
      message: `${enemy.name} detectado en el sector.`,
      enemy: { ...enemy },
    };
  }

  public applyStructureDamage(targetId: string, rawDamage: number): ApplyDamageResult {
    this.assertOpen();
    const simClockMs = this.bundle.world.colony.energyGrid?.simulationClockMs ?? 0;
    const targetKindBefore =
      targetId === 'colony_core'
        ? ('COLONY_CORE' as const)
        : (this.bundle.world.structures[targetId]?.kind ?? null);
    const targetPosBefore =
      targetId === 'colony_core'
        ? { ...this.bundle.world.colony.corePosition }
        : this.bundle.world.structures[targetId]
          ? resolveStructureWorldPosition(this.bundle.world.structures[targetId])
          : null;

    const result = applyDamageToTarget({
      world: this.bundle.world,
      targetId,
      rawDamage,
      nowMs: this.nowMs(),
      simClockMs,
    });
    if (result.valid) {
      if (result.destroyed && !result.isCore && targetKindBefore && targetPosBefore) {
        this.pendingCombatEvents.push({
          type: 'STRUCTURE_DESTROYED',
          structureId: targetId,
          kind: targetKindBefore,
          x: targetPosBefore.x,
          y: targetPosBefore.y,
          salvagedItems: result.salvagedItems,
          simClockMs,
        });
      }
      this.markWorldMutated();
    }
    return result;
  }

  public damageEnemy(
    enemyId: string,
    damage: number
  ): {
    readonly valid: boolean;
    readonly enemyId: string;
    readonly hpAfter: number;
    readonly killed: boolean;
  } {
    this.assertOpen();
    if (!Number.isFinite(damage) || damage <= 0) {
      return { valid: false, enemyId, hpAfter: 0, killed: false };
    }
    const ts = ensureColonyThreatState(this.bundle.world);
    const idx = ts.enemies.findIndex((e) => e.enemyId === enemyId);
    if (idx < 0) {
      return { valid: false, enemyId, hpAfter: 0, killed: false };
    }
    const enemy = ts.enemies[idx];
    enemy.hp = Math.max(0, round2(enemy.hp - damage));
    const killed = enemy.hp <= 0;
    if (!killed) {
      notifyEnemyHitVisual(this.worldId, enemyId, 150);
    }
    if (killed) {
      ts.enemies.splice(idx, 1);
      ts.totalEnemiesDefeated += 1;
      this.emitProgressionEvent({
        type: 'ENEMIES_DEFEATED',
        enemyIds: [enemyId],
      });
      if (ts.phase === 'ACTIVE' && ts.remainingToSpawnInWave === 0 && ts.enemies.length === 0) {
        const clearedWaveNumber = ts.waveNumber;
        const simClockMs = this.bundle.world.colony.energyGrid?.simulationClockMs ?? 0;
        ts.phase = 'PREP';
        ts.activeWaveStartedAtSimMs = null;
        ts.nextWaveAtSimMs = round2(simClockMs + ts.config.waveIntervalMs);
        if (clearedWaveNumber >= 1) {
          this.emitProgressionEvent({
            type: 'WAVE_CLEARED',
            waveNumber: clearedWaveNumber,
          });
        }
      }
    }
    this.markWorldMutated();
    return { valid: true, enemyId, hpAfter: enemy.hp, killed };
  }

  public previewStructureRepair(targetId: string): RepairPreview {
    if (this.isClosed) {
      return {
        valid: false,
        targetId,
        targetName: targetId === 'colony_core' ? this.bundle.world.colony.colonyName : targetId,
        isCore: targetId === 'colony_core',
        currentHp: 0,
        maxHp: 0,
        missingHp: 0,
        cost: {},
        affordable: false,
        reason: 'SESSION_CLOSED',
        message: 'La sesión está cerrada.',
      };
    }
    return previewTargetRepair(this.bundle.world, targetId);
  }

  public repairStructure(input: StructureRepairInput): StructureRepairResult {
    const isCore = input.targetId === 'colony_core';
    const fail = (
      reason: StructureRepairRejectionReason,
      message: string,
      hp = 0,
      maxHp = 0
    ): StructureRepairResult => ({
      accepted: false,
      reason,
      message,
      targetId: input.targetId,
      isCore,
      hpBefore: hp,
      hpAfter: hp,
      maxHp,
      costPaid: {},
    });

    if (this.isClosed) {
      return fail('SESSION_CLOSED', 'La sesión está cerrada.');
    }
    if (
      input.repairRequestId !== undefined &&
      this.appliedRepairRequestIds.has(input.repairRequestId)
    ) {
      return fail('DUPLICATE_REPAIR_REQUEST', 'Solicitud de reparación duplicada ignorada.');
    }

    const preview = previewTargetRepair(this.bundle.world, input.targetId);
    if (!preview.valid) {
      return fail(
        (preview.reason as StructureRepairRejectionReason) ?? 'INSUFFICIENT_RESOURCES',
        preview.message,
        preview.currentHp,
        preview.maxHp
      );
    }

    if (input.repairRequestId !== undefined) {
      this.recordBoundedRequestId(
        this.appliedRepairRequestIds,
        this.appliedRepairRequestIdOrder,
        input.repairRequestId
      );
    }

    deductResourcesForCost(this.bundle.world.resources, preview.cost);
    const now = this.nowMs();
    const ts = ensureColonyThreatState(this.bundle.world);

    if (isCore) {
      this.bundle.world.colony.coreHp = this.bundle.world.colony.coreMaxHp;
      if (ts.defeatTriggered) {
        ts.defeatTriggered = false;
        ts.defeatAtSimMs = null;
        ts.phase = 'PREP';
        const simClockMs = this.bundle.world.colony.energyGrid?.simulationClockMs ?? 0;
        ts.nextWaveAtSimMs = round2(simClockMs + ts.config.waveIntervalMs);
      }
      syncColonyHealthStatus(this.bundle.world);
    } else {
      const st = this.bundle.world.structures[input.targetId]!;
      st.hp = st.maxHp;
      st.lastRepairedAtMs = now;
      st.updatedAtMs = now;
    }

    ts.totalRepairsCompleted += 1;
    this.recomputeColonyPowerGridInMemory();
    this.emitProgressionEvent({
      type: 'STRUCTURE_REPAIRED',
      targetId: input.targetId,
      isCore,
      hpRestored: Math.max(1, round2(preview.maxHp - preview.currentHp)),
      eventKey: input.repairRequestId !== undefined ? `repair:${input.repairRequestId}` : undefined,
    });
    this.markWorldMutated();

    return {
      accepted: true,
      message: isCore
        ? `Núcleo de Colonia reparado al 100% (${this.bundle.world.colony.coreMaxHp} HP).`
        : `${preview.targetName} reparado al 100% (${preview.maxHp} HP).`,
      targetId: input.targetId,
      isCore,
      hpBefore: preview.currentHp,
      hpAfter: preview.maxHp,
      maxHp: preview.maxHp,
      costPaid: { ...preview.cost },
    };
  }

  /**
   * Non-destructive recovery from Colony Core DEFEATED state.
   * Preserves the saved world, all surviving structures, and resources, clears active raiders,
   * restores Core to 50% HP, and returns to PREP phase.
   */
  public recoverColonyCore(input?: { repairRequestId?: string }): CoreRecoveryResult {
    if (this.isClosed) {
      return {
        accepted: false,
        reason: 'SESSION_CLOSED',
        message: 'La sesión está cerrada.',
        coreHpAfter: this.bundle.world.colony.coreHp,
        coreMaxHp: this.bundle.world.colony.coreMaxHp,
        costPaid: {},
        emergencyProtocolUsed: false,
      };
    }
    if (
      input?.repairRequestId !== undefined &&
      this.appliedRepairRequestIds.has(input.repairRequestId)
    ) {
      return {
        accepted: false,
        reason: 'DUPLICATE_REPAIR_REQUEST',
        message: 'Solicitud de recuperación duplicada ignorada.',
        coreHpAfter: this.bundle.world.colony.coreHp,
        coreMaxHp: this.bundle.world.colony.coreMaxHp,
        costPaid: {},
        emergencyProtocolUsed: false,
      };
    }
    const ts = ensureColonyThreatState(this.bundle.world);
    if (!ts.defeatTriggered && this.bundle.world.colony.coreHp > 0) {
      return {
        accepted: false,
        reason: 'NOT_DEFEATED',
        message: 'El Núcleo de Colonia sigue operativo.',
        coreHpAfter: this.bundle.world.colony.coreHp,
        coreMaxHp: this.bundle.world.colony.coreMaxHp,
        costPaid: {},
        emergencyProtocolUsed: false,
      };
    }

    if (input?.repairRequestId !== undefined) {
      this.recordBoundedRequestId(
        this.appliedRepairRequestIds,
        this.appliedRepairRequestIdOrder,
        input.repairRequestId
      );
    }

    const baseCost = FRONTIER_DEFENSE_CONFIG.CORE_RECOVERY_COST;
    let costPaid: FrontierResourceCost = {};
    let emergencyProtocolUsed = false;

    if (hasResourcesForCost(this.bundle.world.resources, baseCost)) {
      deductResourcesForCost(this.bundle.world.resources, baseCost);
      costPaid = { ...baseCost };
    } else {
      // Emergency reboot protocol ensures a saved world is NEVER permanently softlocked
      emergencyProtocolUsed = true;
    }

    const restoredHp = Math.max(
      1,
      Math.round(this.bundle.world.colony.coreMaxHp * FRONTIER_DEFENSE_CONFIG.CORE_RECOVERY_HP_FRACTION)
    );
    const simClockMs = this.bundle.world.colony.energyGrid?.simulationClockMs ?? 0;

    this.bundle.world.colony.coreHp = restoredHp;
    ts.defeatTriggered = false;
    ts.defeatAtSimMs = null;
    ts.enemies = [];
    ts.remainingToSpawnInWave = 0;
    ts.phase = 'PREP';
    ts.activeWaveStartedAtSimMs = null;
    ts.nextWaveAtSimMs = round2(simClockMs + ts.config.prepDurationMs);
    ts.totalRepairsCompleted += 1;

    syncColonyHealthStatus(this.bundle.world);
    this.recomputeColonyPowerGridInMemory();
    this.emitProgressionEvent({
      type: 'STRUCTURE_REPAIRED',
      targetId: 'colony_core',
      isCore: true,
      hpRestored: restoredHp,
      eventKey: input?.repairRequestId !== undefined ? `recover:${input.repairRequestId}` : undefined,
    });
    this.markWorldMutated();

    return {
      accepted: true,
      message: emergencyProtocolUsed
        ? `Protocolo de emergencia completado: Núcleo reiniciado al 50% (${restoredHp} HP). Mundo intacto.`
        : `Núcleo de Colonia recuperado al 50% (${restoredHp} HP). Perímetro despejado.`,
      coreHpAfter: restoredHp,
      coreMaxHp: this.bundle.world.colony.coreMaxHp,
      costPaid,
      emergencyProtocolUsed,
    };
  }

  /**
   * Atomically transfers resources between ship inventory and a constructed STORAGE_DEPOT.
   * Enforces strict capacity bounds, non-negative quantities, resource conservation invariant,
   * and optional `transferRequestId` deduplication.
   */
  public transferStorageResource(input: StorageTransferInput): StorageTransferResult {
    const emptyResult = (
      reason: StorageTransferRejectionReason,
      message: string,
      depot?: FrontierStructureRecord
    ): StorageTransferResult => {
      const stg = depot?.storage;
      return {
        accepted: false,
        reason,
        message,
        depotId: input.depotId,
        resourceKey: input.resourceKey,
        movedAmount: 0,
        shipAmountAfter: isStorableResourceKey(input.resourceKey)
          ? getShipResourceAmount(this.bundle.world.resources, input.resourceKey)
          : 0,
        depotAmountAfter: stg?.items[input.resourceKey] ?? 0,
        depotUsedAfter: getDepotUsedUnits(stg),
        depotCapacity: stg?.capacity ?? FRONTIER_COLONY_CONFIG.STORAGE_DEPOT_CAPACITY,
      };
    };

    if (this.isClosed) {
      return emptyResult('SESSION_CLOSED', 'La sesión está cerrada.');
    }
    if (
      input.transferRequestId !== undefined &&
      this.appliedTransferRequestIds.has(input.transferRequestId)
    ) {
      return emptyResult(
        'DUPLICATE_TRANSFER_REQUEST',
        'Transferencia duplicada ignorada.'
      );
    }
    if (!isStorableResourceKey(input.resourceKey)) {
      return emptyResult('INVALID_RESOURCE', 'Tipo de material no compatible con almacenes.');
    }
    if (!Number.isFinite(input.amount) || input.amount <= 0) {
      return emptyResult('INVALID_AMOUNT', 'La cantidad a transferir debe ser mayor que 0.');
    }
    const depot = this.bundle.world.structures[input.depotId];
    if (!depot || depot.kind !== 'STORAGE_DEPOT') {
      return emptyResult('DEPOT_NOT_FOUND', 'Almacén no encontrado en esta colonia.');
    }
    if (depot.hp <= 0 || depot.operationalState === 'DAMAGED') {
      return emptyResult(
        'DEPOT_DAMAGED',
        'El almacén está averiado y no puede procesar transferencias.',
        depot
      );
    }

    const storage = ensureDepotStorageState(depot);
    const amount = round2(input.amount);
    const shipBefore = getShipResourceAmount(this.bundle.world.resources, input.resourceKey);
    const depotBefore = storage.items[input.resourceKey] ?? 0;
    const totalBefore = round2(shipBefore + depotBefore);
    const label = FRONTIER_RESOURCE_DISPLAY_LABELS[input.resourceKey];

    let nextShip = shipBefore;
    let nextDepot = depotBefore;

    if (input.direction === 'SHIP_TO_DEPOT') {
      if (shipBefore < amount) {
        return emptyResult(
          'INSUFFICIENT_RESOURCES',
          `No tienes suficiente ${label} en la nave (disponible: ${shipBefore}).`,
          depot
        );
      }
      const remainingSpace = getDepotRemainingCapacity(storage);
      if (amount > remainingSpace) {
        return emptyResult(
          'INSUFFICIENT_STORAGE_SPACE',
          remainingSpace <= 0
            ? 'Almacén lleno: no queda espacio disponible.'
            : `Espacio insuficiente en el almacén (libre: ${remainingSpace} u).`,
          depot
        );
      }
      nextShip = round2(shipBefore - amount);
      nextDepot = round2(depotBefore + amount);
    } else {
      if (depotBefore < amount) {
        return emptyResult(
          'INSUFFICIENT_RESOURCES',
          `No hay suficiente ${label} en el almacén (disponible: ${depotBefore}).`,
          depot
        );
      }
      nextShip = round2(shipBefore + amount);
      nextDepot = round2(depotBefore - amount);
    }

    // Strict conservation & non-negativity guard before mutating state
    if (nextShip < 0 || nextDepot < 0 || Math.abs(round2(nextShip + nextDepot) - totalBefore) > 0.001) {
      return emptyResult(
        'INVALID_AMOUNT',
        'Transferencia abortada por protección de integridad de inventario.',
        depot
      );
    }

    if (input.transferRequestId !== undefined) {
      this.recordBoundedRequestId(
        this.appliedTransferRequestIds,
        this.appliedTransferRequestIdOrder,
        input.transferRequestId
      );
    }

    // Atomic commit
    setShipResourceAmount(this.bundle.world.resources, input.resourceKey, nextShip);
    if (nextDepot <= 0) {
      delete storage.items[input.resourceKey];
    } else {
      storage.items[input.resourceKey] = nextDepot;
    }
    depot.updatedAtMs = this.nowMs();
    this.markWorldMutated();

    return {
      accepted: true,
      message:
        input.direction === 'SHIP_TO_DEPOT'
          ? `Almacenados ${amount} de ${label} en ${depot.name}.`
          : `Retirados ${amount} de ${label} hacia la nave.`,
      depotId: depot.structureId,
      resourceKey: input.resourceKey,
      movedAmount: amount,
      shipAmountAfter: nextShip,
      depotAmountAfter: nextDepot,
      depotUsedAfter: getDepotUsedUnits(storage),
      depotCapacity: storage.capacity,
    };
  }

  /**
   * Atomically crafts a recipe at an active, connected, powered WORKSTATION.
   * Validates operational status, materials, colony energy reserve, and `craftRequestId` deduplication.
   */
  public craftAtWorkstation(input: WorkstationCraftInput): WorkstationCraftResult {
    const reserveNow = this.getColonyEnergyState().energyReserve;
    const reject = (
      reason: WorkstationCraftRejectionReason,
      message: string,
      recipe: FrontierWorkstationRecipe | null = null,
      workstationId: string | null = null
    ): WorkstationCraftResult => ({
      accepted: false,
      reason,
      message,
      recipe,
      workstationId,
      outputKey: recipe?.outputKey ?? null,
      outputAmount: 0,
      energySpent: 0,
      energyReserveAfter: reserveNow,
    });

    if (this.isClosed) {
      return reject('SESSION_CLOSED', 'La sesión está cerrada.');
    }
    if (
      input.craftRequestId !== undefined &&
      this.appliedCraftRequestIds.has(input.craftRequestId)
    ) {
      return reject('DUPLICATE_CRAFT_REQUEST', 'Fabricación duplicada ignorada.');
    }

    const recipe = getFrontierWorkstationRecipe(input.recipeId);
    if (!recipe) {
      return reject('UNKNOWN_RECIPE', 'Receta de fabricación desconocida.');
    }
    if (!isRecipeUnlockedForWorld(this.bundle.world, recipe.id)) {
      const reqRank = getRequiredRankForRecipe(recipe.id);
      return reject(
        'RECIPE_LOCKED',
        `Receta bloqueada: requiere Rango de Colonia ${reqRank}.`,
        recipe
      );
    }

    // Ensure topology & operational states are up-to-date before checking workstation status
    this.recomputeColonyPowerGridInMemory();

    const allWorkstations = Object.values(this.bundle.world.structures).filter(
      (s) => s.kind === 'WORKSTATION'
    );
    if (allWorkstations.length === 0) {
      return reject(
        'NO_WORKSTATION',
        'Construye una Estación de trabajo conectada a la red para fabricar.',
        recipe
      );
    }

    let station: FrontierStructureRecord | undefined;
    if (input.workstationId) {
      station = allWorkstations.find((s) => s.structureId === input.workstationId);
      if (!station) {
        return reject('NO_WORKSTATION', 'La Estación de trabajo indicada no existe.', recipe);
      }
    } else {
      station =
        allWorkstations.find((s) => s.operationalState === 'ACTIVE') ??
        allWorkstations.find((s) => s.operationalState === 'NO_POWER') ??
        allWorkstations.find((s) => s.operationalState === 'DISCONNECTED') ??
        allWorkstations[0];
    }

    if (station.hp <= 0 || station.operationalState === 'DAMAGED') {
      return reject(
        'WORKSTATION_DAMAGED',
        'La Estación de trabajo está averiada.',
        recipe,
        station.structureId
      );
    }
    if (station.operationalState === 'DISCONNECTED') {
      return reject(
        'WORKSTATION_DISCONNECTED',
        'La Estación de trabajo está desconectada de la red eléctrica de la colonia.',
        recipe,
        station.structureId
      );
    }
    if (station.operationalState === 'NO_POWER') {
      return reject(
        'WORKSTATION_NO_POWER',
        'Sin energía eléctrica en la colonia para operar la Estación de trabajo.',
        recipe,
        station.structureId
      );
    }

    if (!hasResourcesForWorkstationRecipe(this.bundle.world.resources, recipe)) {
      return reject(
        'INSUFFICIENT_RESOURCES',
        `Materiales insuficientes para fabricar ${recipe.name}.`,
        recipe,
        station.structureId
      );
    }

    const energyGrid = this.bundle.world.colony.energyGrid!;
    if (energyGrid.energyReserve < recipe.energyCost) {
      return reject(
        'INSUFFICIENT_ENERGY',
        `Reserva energética insuficiente (${energyGrid.energyReserve}/${recipe.energyCost} E).`,
        recipe,
        station.structureId
      );
    }

    if (input.craftRequestId !== undefined) {
      this.recordBoundedRequestId(
        this.appliedCraftRequestIds,
        this.appliedCraftRequestIdOrder,
        input.craftRequestId
      );
    }

    // Atomic deduction of materials + colony energy reserve + output credit
    for (const [k, needed] of Object.entries(recipe.inputs)) {
      if (!needed || needed <= 0 || !isStorableResourceKey(k)) continue;
      const cur = getShipResourceAmount(this.bundle.world.resources, k);
      setShipResourceAmount(this.bundle.world.resources, k, Math.max(0, round2(cur - needed)));
    }

    const nextReserve = Math.max(0, round2(energyGrid.energyReserve - recipe.energyCost));
    const curOutput = getShipResourceAmount(this.bundle.world.resources, recipe.outputKey);
    setShipResourceAmount(
      this.bundle.world.resources,
      recipe.outputKey,
      round2(curOutput + recipe.outputAmount)
    );

    const now = this.nowMs();
    station.workstation = {
      totalCrafted: (station.workstation?.totalCrafted ?? 0) + 1,
      lastCraftedRecipeId: recipe.id,
      lastCraftedAtMs: now,
    };
    station.updatedAtMs = now;

    const evalAfter = evaluateColonyPowerGrid(this.bundle.world, {
      overrideReserve: nextReserve,
      lastSimulationTickAtMs: now,
    });
    applyColonyPowerGridEvaluation(this.bundle.world, evalAfter);

    this.emitProgressionEvent({
      type: 'RECIPE_CRAFTED',
      recipeId: recipe.id,
      outputKey: recipe.outputKey,
      outputAmount: recipe.outputAmount,
      eventKey: input.craftRequestId !== undefined ? `craft:${input.craftRequestId}` : undefined,
    });

    this.markWorldMutated();

    const outputLabel = FRONTIER_RESOURCE_DISPLAY_LABELS[recipe.outputKey];
    return {
      accepted: true,
      message: `Fabricado +${recipe.outputAmount} ${outputLabel} (-${recipe.energyCost} E).`,
      recipe,
      workstationId: station.structureId,
      outputKey: recipe.outputKey,
      outputAmount: recipe.outputAmount,
      energySpent: recipe.energyCost,
      energyReserveAfter: evalAfter.energyState.energyReserve,
    };
  }

  /**
   * Marks a chunk as discovered without saving its deterministic clean terrain to `world_chunks`.
   */
  public discoverChunk(cx: number, cy: number): boolean {
    this.assertOpen();
    const bounds = getOfflineWorldBounds(this.bundle.world.preset);
    if (!isChunkWithinOfflineBounds(cx, cy, bounds)) {
      throw new FrontierOfflinePersistenceError(
        'VALIDATION_ERROR',
        `Chunk (${cx},${cy}) outside preset ${bounds.preset} bounds`,
        'Coordenadas de chunk fuera de los límites del mundo.'
      );
    }
    const key = formatChunkKey(cx, cy);
    if (this.bundle.world.discoveredChunkKeys.includes(key)) {
      return false;
    }
    this.bundle.world.discoveredChunkKeys = [...this.bundle.world.discoveredChunkKeys, key].sort();
    const biome = sampleOfflineChunkBiome(this.seedMaterial, cx, cy);
    this.emitProgressionEvent({
      type: 'CHUNK_DISCOVERED',
      chunkKey: key,
      biomeId: biome.biomeId,
    });
    this.markWorldMutated();
    return true;
  }

  // ============================================================================
  // Stage 6: Authoritative Colony Progression, Missions, Rewards & Rank Unlocks
  // ============================================================================

  private pushProgressionNotifications(
    notifications: readonly FrontierProgressionNotification[]
  ): void {
    if (notifications.length === 0) return;
    this.pendingProgressionNotifications.push(...notifications);
    const maxNotifs = FRONTIER_PROGRESSION_CONFIG.MAX_PENDING_NOTIFICATIONS;
    if (this.pendingProgressionNotifications.length > maxNotifs) {
      this.pendingProgressionNotifications = this.pendingProgressionNotifications.slice(-maxNotifs);
    }
  }

  private emitProgressionEvent(event: FrontierProgressionEvent): boolean {
    const res = recordColonyProgressionEvent({
      world: this.bundle.world,
      seedMaterial: this.seedMaterial,
      event,
    });
    this.pushProgressionNotifications(res.notifications);
    return res.changed;
  }

  public getProgressionState(): FrontierColonyProgressionState {
    return getProgressionSnapshotCopy(this.bundle.world, this.seedMaterial).state;
  }

  public getProgressionOverview(): {
    readonly state: FrontierColonyProgressionState;
    readonly rankStatus: ColonyRankPromotionStatus;
    readonly claimableMissionCount: number;
    readonly activeMissionCount: number;
    readonly completedMissionCount: number;
  } {
    return getProgressionSnapshotCopy(this.bundle.world, this.seedMaterial);
  }

  public isBlueprintUnlocked(blueprintId: string): boolean {
    ensureColonyProgressionState(this.bundle.world, this.seedMaterial);
    return isBlueprintUnlockedForWorld(this.bundle.world, blueprintId);
  }

  public isRecipeUnlocked(recipeId: string): boolean {
    ensureColonyProgressionState(this.bundle.world, this.seedMaterial);
    return isRecipeUnlockedForWorld(this.bundle.world, recipeId);
  }

  public acceptMission(missionId: string): AcceptMissionResult {
    if (this.isClosed) {
      return {
        accepted: false,
        reason: 'SESSION_CLOSED',
        message: 'La sesión está cerrada.',
        missionId,
        notifications: [],
      };
    }
    const res = acceptColonyMission({
      world: this.bundle.world,
      seedMaterial: this.seedMaterial,
      missionId,
    });
    if (res.accepted) {
      this.pushProgressionNotifications(res.notifications);
      this.markWorldMutated();
    }
    return res;
  }

  public setMissionTracked(
    missionId: string,
    tracked: boolean
  ): { readonly accepted: boolean; readonly trackedMissionIds: string[]; readonly message: string } {
    this.assertOpen();
    const res = setColonyMissionTracked({
      world: this.bundle.world,
      seedMaterial: this.seedMaterial,
      missionId,
      tracked,
    });
    if (res.accepted) {
      this.markWorldMutated();
    }
    return res;
  }

  public claimMissionReward(
    missionId: string,
    options?: { readonly claimRequestId?: string }
  ): ClaimMissionRewardResult {
    if (this.isClosed) {
      return {
        accepted: false,
        reason: 'SESSION_CLOSED',
        message: 'La sesión está cerrada.',
        missionId,
        rewardGranted: null,
        notifications: [],
      };
    }
    if (
      options?.claimRequestId !== undefined &&
      this.appliedClaimRequestIds.has(options.claimRequestId)
    ) {
      return {
        accepted: false,
        reason: 'DUPLICATE_CLAIM_REQUEST',
        message: 'Reclamo de recompensa duplicado ignorado.',
        missionId,
        rewardGranted: null,
        notifications: [],
      };
    }

    const res = claimColonyMissionReward({
      world: this.bundle.world,
      seedMaterial: this.seedMaterial,
      missionId,
    });

    if (res.accepted) {
      if (options?.claimRequestId !== undefined) {
        this.recordBoundedRequestId(
          this.appliedClaimRequestIds,
          this.appliedClaimRequestIdOrder,
          options.claimRequestId
        );
      }
      this.pushProgressionNotifications(res.notifications);
      this.markWorldMutated();
    }
    return res;
  }

  public promoteColonyRank(options?: {
    readonly promoteRequestId?: string;
  }): PromoteColonyRankResult {
    const currentRank = this.bundle.world.progression?.colonyRank ?? this.bundle.world.colony.coreLevel;
    if (this.isClosed) {
      return {
        accepted: false,
        reason: 'SESSION_CLOSED',
        message: 'La sesión está cerrada.',
        previousRank: currentRank,
        newRank: currentRank,
        unlockedBlueprintIds: [],
        unlockedRecipeIds: [],
        unlockedPerkIds: [],
        notifications: [],
      };
    }
    if (
      options?.promoteRequestId !== undefined &&
      this.appliedPromoteRequestIds.has(options.promoteRequestId)
    ) {
      return {
        accepted: false,
        reason: 'DUPLICATE_PROMOTE_REQUEST',
        message: 'Solicitud de ascenso de rango duplicada ignorada.',
        previousRank: currentRank,
        newRank: currentRank,
        unlockedBlueprintIds: [],
        unlockedRecipeIds: [],
        unlockedPerkIds: [],
        notifications: [],
      };
    }

    const res = promoteColonyRankCore({
      world: this.bundle.world,
      seedMaterial: this.seedMaterial,
    });

    if (res.accepted) {
      if (options?.promoteRequestId !== undefined) {
        this.recordBoundedRequestId(
          this.appliedPromoteRequestIds,
          this.appliedPromoteRequestIdOrder,
          options.promoteRequestId
        );
      }
      this.recomputeColonyPowerGridInMemory();
      syncColonyHealthStatus(this.bundle.world);
      this.pushProgressionNotifications(res.notifications);
      this.markWorldMutated();
    }
    return res;
  }

  public drainProgressionNotifications(): FrontierProgressionNotification[] {
    if (this.pendingProgressionNotifications.length === 0) return [];
    const out = this.pendingProgressionNotifications;
    this.pendingProgressionNotifications = [];
    return out;
  }

  public movePlayer(x: number, y: number): void {
    this.assertOpen();
    const bounds = getOfflineWorldBounds(this.bundle.world.preset);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw new FrontierOfflinePersistenceError(
        'VALIDATION_ERROR',
        'Player position must be finite',
        'Posición del piloto inválida.'
      );
    }
    const clampedX = round2(Math.max(-bounds.halfExtentPx, Math.min(bounds.halfExtentPx, x)));
    const clampedY = round2(Math.max(-bounds.halfExtentPx, Math.min(bounds.halfExtentPx, y)));
    const coord = worldPxToOfflineChunkCoord(clampedX, clampedY, bounds);
    const key = formatChunkKey(coord.cx, coord.cy);

    this.bundle.world.playerState.x = clampedX;
    this.bundle.world.playerState.y = clampedY;
    this.bundle.world.playerState.currentChunkKey = key;
    if (!this.bundle.world.discoveredChunkKeys.includes(key)) {
      this.bundle.world.discoveredChunkKeys = [
        ...this.bundle.world.discoveredChunkKeys,
        key,
      ].sort();
    }
    this.markWorldMutated();
  }

  /**
   * Applies persistent terrain overlay changes to a specific chunk and queues ONLY that
   * modified chunk overlay for IndexedDB persistence.
   */
  public modifyChunkOverlay(
    cx: number,
    cy: number,
    delta: ChunkOverlayDelta,
    actorId: string = 'offline-player'
  ): PersistentChunkOverlay | null {
    this.assertOpen();
    const bounds = getOfflineWorldBounds(this.bundle.world.preset);
    const key = formatChunkKey(cx, cy);
    const existing = this.bundle.modifiedChunks[key] ?? null;
    const nextRevision = this.bundle.world.worldRevision + 1;

    const updated = applyOfflineChunkOverlayDelta({
      existing,
      cx,
      cy,
      bounds,
      delta,
      timestampMs: this.nowMs(),
      worldRevision: nextRevision,
      actorId,
    });

    if (!this.bundle.world.discoveredChunkKeys.includes(key)) {
      this.bundle.world.discoveredChunkKeys = [
        ...this.bundle.world.discoveredChunkKeys,
        key,
      ].sort();
    }

    if (hasPersistentOverlayModifications(updated)) {
      this.bundle.modifiedChunks[key] = updated;
      this.dirtyChunkKeys.add(key);
      this.deletedChunkKeys.delete(key);
    } else {
      delete this.bundle.modifiedChunks[key];
      this.dirtyChunkKeys.delete(key);
      this.deletedChunkKeys.add(key);
    }
    this.invalidateChunkCache(key);

    this.markWorldMutated();
    return this.bundle.modifiedChunks[key] ?? null;
  }

  public clearChunkOverlay(cx: number, cy: number): boolean {
    this.assertOpen();
    const key = formatChunkKey(cx, cy);
    if (!(key in this.bundle.modifiedChunks)) {
      return false;
    }
    delete this.bundle.modifiedChunks[key];
    this.dirtyChunkKeys.delete(key);
    this.deletedChunkKeys.add(key);
    this.invalidateChunkCache(key);
    this.markWorldMutated();
    return true;
  }

  // ============================================================================
  // Transactional Save Serialization, Retry & Safe Exit
  // ============================================================================

  /**
   * Immediately persists pending changes via IndexedDB.
   * Serializes concurrent calls (single-flight lock): if mutations occur while a save is
   * in flight, schedules a follow-up save with the latest revision.
   * NEVER clears dirty state until IndexedDB confirms `tx.oncomplete`.
   */
  public async saveNow(): Promise<SaveOfflineWorldResult | null> {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }

    if (this.activeSavePromise) {
      this.pendingFollowUpSave = true;
      await this.activeSavePromise.catch(() => null);
      if (!this.isDirty) {
        return null;
      }
      return this.saveNow();
    }

    // If ship moved or energy simulation advanced since last persisted checkpoint, include it on explicit save
    const egNow = this.bundle.world.colony.energyGrid;
    const hasUnpersistedSimulation =
      egNow !== undefined &&
      (egNow.simulationClockMs !== this.lastPersistedSimClockMs ||
        Math.abs(egNow.energyReserve - this.lastPersistedEnergyReserve) >= 0.01);

    if (
      !this.isDirty &&
      (hasUnpersistedSimulation ||
        Math.abs(this.bundle.world.playerState.x - this.lastPersistedShipX) >= 1 ||
        Math.abs(this.bundle.world.playerState.y - this.lastPersistedShipY) >= 1)
    ) {
      this.bundle.world.worldRevision += 1;
      this.bundle.world.updatedAtMs = Math.max(this.bundle.world.updatedAtMs, this.nowMs());
      this.bundle.world.lastPlayedAtMs = Math.max(
        this.bundle.world.lastPlayedAtMs,
        this.bundle.world.updatedAtMs
      );
      this.isDirty = true;
    }

    if (!this.isDirty) {
      return null;
    }

    const executeSave = async (): Promise<SaveOfflineWorldResult | null> => {
      let lastResult: SaveOfflineWorldResult | null = null;

      while (this.isDirty) {
        this.pendingFollowUpSave = false;
        this.isSaving = true;
        this.emit();

        const snapshotBundle = cloneOfflineWorldBundle(this.bundle);
        const attemptedRevision = snapshotBundle.world.worldRevision;
        const attemptedShipX = snapshotBundle.world.playerState.x;
        const attemptedShipY = snapshotBundle.world.playerState.y;
        const attemptedEnergyReserve =
          snapshotBundle.world.colony.energyGrid?.energyReserve ?? this.lastPersistedEnergyReserve;
        const attemptedSimClockMs =
          snapshotBundle.world.colony.energyGrid?.simulationClockMs ?? this.lastPersistedSimClockMs;
        const attemptedDirtyChunks = Array.from(this.dirtyChunkKeys);
        const attemptedDeletedChunks = Array.from(this.deletedChunkKeys);

        try {
          const result = await this.persistence.saveWorld(snapshotBundle, {
            expectedPreviousRevision: this.lastSavedRevision,
            dirtyChunkKeys: attemptedDirtyChunks,
            deletedChunkKeys: attemptedDeletedChunks,
          });

          this.lastSavedRevision = result.savedRevision;
          this.lastSavedAtMs = result.updatedAtMs;
          this.lastPersistedShipX = attemptedShipX;
          this.lastPersistedShipY = attemptedShipY;
          this.lastPersistedEnergyReserve = attemptedEnergyReserve;
          this.lastPersistedSimClockMs = attemptedSimClockMs;
          this.lastErrorMessage = null;
          this.lastErrorCode = null;

          if (this.bundle.world.worldRevision === attemptedRevision) {
            this.isDirty = false;
            for (const k of attemptedDirtyChunks) {
              this.dirtyChunkKeys.delete(k);
            }
            for (const k of attemptedDeletedChunks) {
              this.deletedChunkKeys.delete(k);
            }
          }

          lastResult = result;
          this.isSaving = false;
          this.emit();

          if (!this.isDirty && !this.pendingFollowUpSave) {
            break;
          }
        } catch (err) {
          this.isSaving = false;
          if (err instanceof FrontierOfflinePersistenceError) {
            this.lastErrorMessage = err.userMessage;
            this.lastErrorCode = err.code;
          } else {
            this.lastErrorMessage =
              'Error inesperado al guardar el mundo en el almacenamiento local.';
            this.lastErrorCode = 'IDB_TX_FAILED';
          }
          this.emit();
          throw err;
        }
      }

      return lastResult;
    };

    const runPromise = executeSave().finally(() => {
      if (this.activeSavePromise === runPromise) {
        this.activeSavePromise = null;
      }
    });

    this.activeSavePromise = runPromise;
    return runPromise;
  }

  /**
   * Flushes all pending changes (including final ship coordinates) to IndexedDB and closes
   * the Offline session cleanly.
   */
  public async flushAndClose(): Promise<SaveOfflineWorldResult | null> {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }

    const result = await this.saveNow();
    clearEnemyNavigationCache(this.worldId);
    this.activeMiningAsteroidId = null;
    this.miningAccumulatorMs = 0;
    this.motionAccumulatorMs = 0;
    this.motionSubstepCounter = 0;
    this.isClosed = true;
    this.emit();
    return result;
  }

  public forceCloseWithoutSave(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    clearEnemyNavigationCache(this.worldId);
    this.activeMiningAsteroidId = null;
    this.miningAccumulatorMs = 0;
    this.motionAccumulatorMs = 0;
    this.motionSubstepCounter = 0;
    this.isClosed = true;
    this.emit();
  }
}
