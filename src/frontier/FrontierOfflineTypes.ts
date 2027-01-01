/**
 * GEOMETRIC ARENA: FRONTIER — Offline World Persistence Data Model, Validation & Deterministic Helpers
 *
 * Strictly scoped to Frontier Offline local persistence (IndexedDB).
 * Zero dependencies on Firebase, Firestore, server Coop persistence, or legacy Arena/PvP/Medieval schemas.
 *
 * Data contracts mirror `server/frontier/world/ProceduralWorldGenerator.ts` & `DeterministicRng.ts`
 * (generatorVersion: `frontier-gen-v2.0.0`, presets: COMPACT/STANDARD/VAST/MAX_SAFE,
 * PersistentChunkOverlay limits: 192 KiB / 128 markers / 128 overrides / 64 attributes)
 * while remaining 100% browser- and Node-compatible (no `node:crypto` or `Buffer`).
 */

import { sha256 } from '@noble/hashes/sha2.js';

// ============================================================================
// Constants & Presets (aligned with Frontier Core)
// ============================================================================

export const FRONTIER_OFFLINE_DB_NAME = 'geometric_arena_frontier_offline' as const;
export const FRONTIER_OFFLINE_DB_VERSION = 2 as const;
export const FRONTIER_OFFLINE_WORLD_SCHEMA_VERSION = 2 as const;
export const FRONTIER_OFFLINE_GENERATOR_VERSION = 'frontier-gen-v2.0.0' as const;

export const FRONTIER_OFFLINE_LIMITS = {
  CHUNK_SIZE_PX: 1600,
  SECTOR_SIZE_PX: 800,
  MAX_WORLD_NAME_LENGTH: 80,
  MAX_SEED_LENGTH: 256,
  MAX_DISCOVERED_CHUNKS: 50_000,
  MAX_STRUCTURES_PER_WORLD: 4_096,
  MAX_CHUNK_OVERLAY_BYTES: 192 * 1024,
  MAX_CHUNK_OVERLAY_MARKERS: 128,
  MAX_CHUNK_OVERLAY_FEATURE_OVERRIDES: 128,
  MAX_CHUNK_OVERLAY_CUSTOM_ATTRIBUTES: 64,
} as const;

export type FrontierWorldPreset = 'COMPACT' | 'STANDARD' | 'VAST' | 'MAX_SAFE';

export interface FrontierWorldBounds {
  readonly preset: FrontierWorldPreset;
  readonly label: string;
  readonly radiusChunks: number;
  readonly minChunkIndex: number;
  readonly maxChunkIndex: number;
  readonly chunksPerAxis: number;
  readonly totalChunks: number;
  readonly halfExtentPx: number;
  readonly totalExtentPx: number;
}

export const FRONTIER_OFFLINE_PRESET_BOUNDS: Readonly<
  Record<FrontierWorldPreset, FrontierWorldBounds>
> = Object.freeze({
  COMPACT: Object.freeze({
    preset: 'COMPACT',
    label: 'Compacto (17×17 chunks)',
    radiusChunks: 8,
    minChunkIndex: -8,
    maxChunkIndex: 8,
    chunksPerAxis: 17,
    totalChunks: 17 * 17,
    halfExtentPx: 8 * 1600 + 800,
    totalExtentPx: 17 * 1600,
  }),
  STANDARD: Object.freeze({
    preset: 'STANDARD',
    label: 'Estándar (65×65 chunks)',
    radiusChunks: 32,
    minChunkIndex: -32,
    maxChunkIndex: 32,
    chunksPerAxis: 65,
    totalChunks: 65 * 65,
    halfExtentPx: 32 * 1600 + 800,
    totalExtentPx: 65 * 1600,
  }),
  VAST: Object.freeze({
    preset: 'VAST',
    label: 'Vasto (257×257 chunks)',
    radiusChunks: 128,
    minChunkIndex: -128,
    maxChunkIndex: 128,
    chunksPerAxis: 257,
    totalChunks: 257 * 257,
    halfExtentPx: 128 * 1600 + 800,
    totalExtentPx: 257 * 1600,
  }),
  MAX_SAFE: Object.freeze({
    preset: 'MAX_SAFE',
    label: 'Máximo Seguro (1025×1025 chunks)',
    radiusChunks: 512,
    minChunkIndex: -512,
    maxChunkIndex: 512,
    chunksPerAxis: 1025,
    totalChunks: 1_050_625,
    halfExtentPx: 820_000,
    totalExtentPx: 1_640_000,
  }),
});

export const DEFAULT_FRONTIER_OFFLINE_PRESET: FrontierWorldPreset = 'STANDARD';

export const FRONTIER_WORLD_PRESETS: readonly FrontierWorldPreset[] = Object.freeze([
  'COMPACT',
  'STANDARD',
  'VAST',
  'MAX_SAFE',
]);

// ============================================================================
// Domain Entities (World, Colony, Resources, Structures, Persistent Chunks)
// ============================================================================

export type FrontierColonyStatus = 'OPERATIONAL' | 'DAMAGED' | 'CRITICAL' | 'DEFEATED';

export type FrontierEnemyArchetype = 'SCOUT_DRONE' | 'RAIDER_CORVETTE' | 'SIEGE_CRUISER';

export type FrontierEnemyState = 'APPROACHING' | 'ATTACKING';

export type FrontierWavePhase = 'PREP' | 'ACTIVE' | 'DEFEATED';

export type FrontierTurretAmmoResourceKey = 'alloy' | 'minerals' | null;

export type FrontierTurretBlockReason =
  | 'NO_POWER'
  | 'DISCONNECTED'
  | 'DAMAGED'
  | 'NO_AMMO'
  | 'NO_ENERGY'
  | 'NO_TARGET';

export interface FrontierEnemyRecord {
  enemyId: string;
  archetype: FrontierEnemyArchetype;
  name: string;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  speedPxPerSec: number;
  attackDamage: number;
  attackRangePx: number;
  attackCooldownMs: number;
  attackCooldownRemainingMs: number;
  /** Target structureId or `'colony_core'`, or null when scanning. */
  targetStructureId: string | null;
  state: FrontierEnemyState;
  waveNumber: number;
  spawnedAtSimMs: number;
}

export interface FrontierThreatConfig {
  enabled: boolean;
  /** Preparation duration before wave 1 begins (simulation ms). */
  prepDurationMs: number;
  /** Cooldown between cleared waves (simulation ms). */
  waveIntervalMs: number;
  /** Hard cap on simultaneously active enemies. */
  maxSimultaneousEnemies: number;
  /** Enemies spawned on wave 1. */
  baseWaveEnemyCount: number;
  /** Additional enemies added per subsequent wave. */
  enemiesPerWaveIncrement: number;
  /** Maximum total enemies spawned in a single wave. */
  maxEnemiesPerWave: number;
  /** Minimum spawn radius around colony core (px). */
  spawnMinRadiusPx: number;
  /** Maximum spawn radius around colony core (px). */
  spawnMaxRadiusPx: number;
  /** Colony energy reserve consumed per turret shot. */
  turretEnergyPerShot: number;
  /** Optional resource key consumed per turret shot (null disables material ammo cost). */
  turretAmmoResourceKey: FrontierTurretAmmoResourceKey;
  /** Material units consumed per turret shot when turretAmmoResourceKey !== null. */
  turretAmmoCostPerShot: number;
  /** Whether colony core reaching 0 HP triggers DEFEATED state. */
  defeatOnCoreZero: boolean;
}

export interface FrontierColonyThreatState {
  phase: FrontierWavePhase;
  waveNumber: number;
  nextWaveAtSimMs: number;
  activeWaveStartedAtSimMs: number | null;
  remainingToSpawnInWave: number;
  spawnCooldownRemainingMs: number;
  totalEnemiesDefeated: number;
  totalStructuresLost: number;
  totalRepairsCompleted: number;
  defeatTriggered: boolean;
  defeatAtSimMs: number | null;
  enemyCounter: number;
  enemies: FrontierEnemyRecord[];
  config: FrontierThreatConfig;
  offlinePolicy: 'PAUSED_WHILE_OFFLINE';
}

export type FrontierColonyEnergyGridStatus =
  | 'SURPLUS'
  | 'BALANCED'
  | 'DEFICIT'
  | 'DEPLETED'
  | 'OFFLINE';

export interface FrontierColonyEnergyState {
  energyReserve: number;
  energyReserveCapacity: number;
  energyProducedPerSec: number;
  energyConsumedPerSec: number;
  energyNetPerSec: number;
  gridStatus: FrontierColonyEnergyGridStatus;
  generatorCount: number;
  activeGeneratorCount: number;
  connectedFacilityCount: number;
  disconnectedFacilityCount: number;
  unpoweredFacilityCount: number;
  damagedStructureCount: number;
  connectedStructureIds: string[];
  disconnectedStructureIds: string[];
  /** Monotonic accumulated active simulation time in ms (never advances while offline). */
  simulationClockMs: number;
  /** Wall-clock timestamp of last active simulation tick (telemetry only; no offline catch-up). */
  lastSimulationTickAtMs: number;
  offlinePolicy: 'PAUSED_WHILE_OFFLINE';
}

export interface FrontierColonyState {
  colonyName: string;
  corePosition: { x: number; y: number };
  coreChunkKey: string;
  coreHp: number;
  coreMaxHp: number;
  coreShield: number;
  coreMaxShield: number;
  coreLevel: number;
  powerCapacity: number;
  powerUsed: number;
  status: FrontierColonyStatus;
  /** Stage 4 deterministic energy grid state (backwards-compatible optional on older saves). */
  energyGrid?: FrontierColonyEnergyState;
  /** Stage 5 deterministic threat, wave, and defense state (backwards-compatible optional). */
  threatState?: FrontierColonyThreatState;
}

export interface FrontierResourcesState {
  alloy: number;
  energy: number;
  crystal: number;
  minerals: number;
  biomass: number;
  custom?: Record<string, number>;
}

export type FrontierStructureCategory =
  | 'PLATFORMS'
  | 'STRUCTURES'
  | 'FACILITIES'
  | 'DEFENSE';

export type FrontierStructureLayer =
  | 'PLATFORM'
  | 'STRUCTURE'
  | 'FACILITY'
  | 'DEFENSE';

export type FrontierStructureBuildState =
  | 'CONSTRUCTED'
  | 'OPERATIONAL'
  | 'OFFLINE';

export type FrontierStructureOperationalState =
  | 'ACTIVE'
  | 'NO_POWER'
  | 'DISCONNECTED'
  | 'DAMAGED';

export type FrontierStructurePlacementMode = 'CELL' | 'EDGE' | 'CORNER';

export type FrontierWallEdgeSide = 'NORTH' | 'SOUTH' | 'EAST' | 'WEST';

export type FrontierDoorState = 'OPEN' | 'CLOSED';

export interface FrontierStructureStorageState {
  capacity: number;
  items: Record<string, number>;
}

export interface FrontierStructureWorkstationState {
  totalCrafted: number;
  lastCraftedRecipeId?: string;
  lastCraftedAtMs?: number;
}

export interface FrontierStructureTurretState {
  cooldownRemainingMs: number;
  lastFiredSimMs: number | null;
  totalShotsFired: number;
  totalKills: number;
  currentTargetEnemyId: string | null;
  lastShotBlockReason?: FrontierTurretBlockReason | null;
}

export type FrontierStructureKind =
  | 'MODULAR_FLOOR'
  | 'REINFORCED_PLATFORM'
  | 'WALL_SEGMENT'
  | 'GATE_DOOR'
  | 'MODULAR_CORNER'
  | 'COLONY_CORE'
  | 'GENERATOR'
  | 'STORAGE_DEPOT'
  | 'WORKSTATION'
  | 'TURRET'
  // Stage 6 Tier 2-5 additive progression structures
  | 'SOLAR_CAPACITOR'
  | 'ARMORED_WALL'
  | 'HEAVY_TURRET'
  | 'CORE_SHIELD_PYLON'
  // Legacy Stage 1 kinds preserved for backwards compatibility
  | 'EXTRACTOR'
  | 'SOLAR_ARRAY'
  | 'RELAY_BEACON';

export interface FrontierStructureRecord {
  structureId: string;
  kind: FrontierStructureKind;
  name: string;
  chunkKey: string;
  cx: number;
  cy: number;
  localX: number;
  localY: number;
  hp: number;
  maxHp: number;
  level: number;
  builtAtMs: number;
  updatedAtMs: number;
  // Stage 3 modular construction fields (backwards-compatible optional on Stage 1 records)
  category?: FrontierStructureCategory;
  layer?: FrontierStructureLayer;
  rotationDeg?: 0 | 90 | 180 | 270;
  footprintCells?: { width: number; height: number };
  gridX?: number;
  gridY?: number;
  worldX?: number;
  worldY?: number;
  buildState?: FrontierStructureBuildState;
  linkedCoreId?: string | null;
  costPaid?: Partial<
    Pick<FrontierResourcesState, 'alloy' | 'energy' | 'crystal' | 'minerals' | 'biomass'>
  >;
  // Stage 4 colony energy, storage & workstation state (backwards-compatible optional)
  operationalState?: FrontierStructureOperationalState;
  storage?: FrontierStructureStorageState;
  workstation?: FrontierStructureWorkstationState;
  // Perimeter wall / edge placement & interactive gate state (backwards-compatible optional)
  placementMode?: FrontierStructurePlacementMode;
  edgeSide?: FrontierWallEdgeSide;
  edgeKey?: string;
  doorState?: FrontierDoorState;
  // Stage 5 structural integrity, repair & turret combat state (backwards-compatible optional)
  armor?: number;
  lastRepairedAtMs?: number;
  turret?: FrontierStructureTurretState;
}

export interface FrontierOfflinePlayerState {
  x: number;
  y: number;
  currentChunkKey: string;
  hp: number;
  maxHp: number;
}

export type TerrainFeatureOverrideStatus = 'INTACT' | 'ALTERED' | 'CLEARED';

export interface TerrainFeatureOverride {
  featureId: string;
  status: TerrainFeatureOverrideStatus;
  alterationTag?: string;
  updatedAtMs: number;
  updatedBy?: string;
}

export interface PersistentTerrainMarker {
  markerId: string;
  kind: string;
  localX: number;
  localY: number;
  metadata?: Record<string, string | number | boolean>;
  updatedAtMs: number;
  updatedBy?: string;
}

export interface PersistentChunkOverlay {
  chunkKey: string;
  cx: number;
  cy: number;
  overlayVersion: number;
  lastModifiedAtMs: number;
  lastModifiedWorldRevision: number;
  removedFeatureIds: string[];
  featureOverrides: Record<string, TerrainFeatureOverride>;
  persistentMarkers: Record<string, PersistentTerrainMarker>;
  customAttributes: Record<string, string | number | boolean>;
}

export interface ChunkOverlayDelta {
  featureOverrides?: Array<{
    featureId: string;
    status: TerrainFeatureOverrideStatus;
    alterationTag?: string;
  }>;
  removeFeatureOverrideIds?: string[];
  upsertMarkers?: Array<{
    markerId: string;
    kind: string;
    localX: number;
    localY: number;
    metadata?: Record<string, string | number | boolean>;
  }>;
  removeMarkerIds?: string[];
  setAttributes?: Record<string, string | number | boolean | null>;
}

// ============================================================================
// Stage 6: Offline Colony Progression, Missions & Unlocks (Schema-Compatible)
// ============================================================================

export type FrontierMissionCategory =
  | 'EXPLORATION'
  | 'MINING'
  | 'CONSTRUCTION'
  | 'CRAFTING'
  | 'SURVIVAL'
  | 'MAINTENANCE';

export type FrontierMissionKind = 'MAIN' | 'CONTRACT';

export type FrontierMissionStatus =
  | 'LOCKED'
  | 'AVAILABLE'
  | 'ACTIVE'
  | 'COMPLETED'
  | 'CLAIMED';

export interface FrontierProgressionStats {
  totalChunksDiscovered: number;
  discoveredBiomes: OfflineBiomeId[];
  totalResourcesMined: {
    minerals: number;
    alloy: number;
    crystal: number;
  };
  totalAsteroidsDepleted: number;
  totalStructuresBuiltByKind: Record<string, number>;
  totalRecipesCrafted: number;
  totalRecipesCraftedById: Record<string, number>;
  totalEnemiesDefeated: number;
  totalWavesCleared: number;
  highestWaveCleared: number;
  clearedWaveNumbers: number[];
  totalRepairsCompleted: number;
}

export interface FrontierMissionProgressRecord {
  missionId: string;
  status: FrontierMissionStatus;
  objectiveProgress: Record<string, number>;
  acceptedAtSimMs: number | null;
  completedAtSimMs: number | null;
  claimedAtSimMs: number | null;
}

export interface FrontierColonyProgressionState {
  progressionVersion: 1;
  /** Synchronized strictly with `colony.coreLevel` (1..5). */
  colonyRank: number;
  /** Up to 3 active/completed mission IDs pinned to the compact HUD tracker. */
  trackedMissionIds: string[];
  missions: Record<string, FrontierMissionProgressRecord>;
  unlockedBlueprintIds: string[];
  unlockedRecipeIds: string[];
  unlockedPerkIds: string[];
  /** Immutable ledger of granted reward keys (`mission:<id>` or `rank:<n>`) to guarantee single delivery. */
  claimedRewardIds: string[];
  /** Bounded deduplication ledger for discrete progression events. */
  processedEventKeys: string[];
  stats: FrontierProgressionStats;
  lastEvaluatedSimMs: number;
}

/**
 * Primary world record stored in the `worlds` IndexedDB object store.
 * Unmodified procedural terrain is NEVER persisted here; only modified chunk overlays
 * are stored separately in the `world_chunks` object store keyed by `[worldId, chunkKey]`.
 */
export interface FrontierOfflineWorldDocument {
  worldId: string;
  name: string;
  seed: string;
  seedHashHex: string;
  preset: FrontierWorldPreset;
  generatorVersion: string;
  schemaVersion: typeof FRONTIER_OFFLINE_WORLD_SCHEMA_VERSION;
  worldRevision: number;
  createdAtMs: number;
  updatedAtMs: number;
  lastPlayedAtMs: number;
  colony: FrontierColonyState;
  resources: FrontierResourcesState;
  structures: Record<string, FrontierStructureRecord>;
  discoveredChunkKeys: string[];
  modifiedChunkCount: number;
  playerState: FrontierOfflinePlayerState;
  /** Stage 6 persistent progression, missions & unlocks (backwards-compatible optional on Stage 1-5 worlds). */
  progression?: FrontierColonyProgressionState;
}

/**
 * Normalized modified chunk record stored in `world_chunks` IndexedDB object store.
 */
export interface FrontierOfflineChunkRecord {
  worldId: string;
  chunkKey: string;
  overlay: PersistentChunkOverlay;
}

export interface FrontierOfflineWorldBundle {
  world: FrontierOfflineWorldDocument;
  modifiedChunks: Record<string, PersistentChunkOverlay>;
}

export interface FrontierOfflineWorldSummary {
  readonly worldId: string;
  readonly name: string;
  readonly seed: string;
  readonly preset: FrontierWorldPreset;
  readonly worldRevision: number;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
  readonly lastPlayedAtMs: number;
  readonly colonyName: string;
  readonly colonyLevel: number;
  readonly colonyStatus: FrontierColonyStatus;
  readonly structureCount: number;
  readonly discoveredChunkCount: number;
  readonly modifiedChunkCount: number;
  readonly completedMissionCount: number;
  readonly resources: Readonly<FrontierResourcesState>;
}

export interface FrontierCorruptWorldNotice {
  readonly worldId: string;
  readonly reason: string;
}

export interface ListOfflineWorldsResult {
  readonly worlds: FrontierOfflineWorldSummary[];
  readonly corruptWorlds: FrontierCorruptWorldNotice[];
}

export interface CreateOfflineWorldInput {
  readonly worldId?: string;
  readonly name: string;
  readonly seed?: string | number;
  readonly preset?: FrontierWorldPreset;
  readonly colonyName?: string;
  readonly initialResources?: Partial<FrontierResourcesState>;
}

export interface SaveOfflineWorldOptions {
  /** If provided, transaction verifies stored worldRevision === expectedPreviousRevision before writing. */
  readonly expectedPreviousRevision?: number;
  /** Incremental list of chunk keys whose overlays were created/updated since last save. */
  readonly dirtyChunkKeys?: readonly string[];
  /** Incremental list of chunk keys whose overlays were cleared/removed since last save. */
  readonly deletedChunkKeys?: readonly string[];
  /** When true (default when dirtyChunkKeys omitted), reconciles `world_chunks` to exactly `bundle.modifiedChunks`. */
  readonly syncAllModifiedChunks?: boolean;
}

export interface SaveOfflineWorldResult {
  readonly worldId: string;
  readonly savedRevision: number;
  readonly updatedAtMs: number;
  readonly writtenChunkKeys: string[];
  readonly deletedChunkKeys: string[];
  readonly modifiedChunkCount: number;
}

// ============================================================================
// Error Hierarchy (Sanitized & Typed)
// ============================================================================

export type FrontierOfflinePersistenceErrorCode =
  | 'IDB_UNAVAILABLE'
  | 'IDB_BLOCKED'
  | 'IDB_OPEN_FAILED'
  | 'IDB_QUOTA_EXCEEDED'
  | 'IDB_TX_FAILED'
  | 'WORLD_NOT_FOUND'
  | 'WORLD_CORRUPT'
  | 'CHUNK_CORRUPT'
  | 'STALE_WORLD_REVISION'
  | 'VALIDATION_ERROR'
  | 'SCHEMA_MIGRATION_ERROR';

export class FrontierOfflinePersistenceError extends Error {
  public readonly code: FrontierOfflinePersistenceErrorCode;
  public readonly userMessage: string;
  public readonly recoverable: boolean;

  constructor(
    code: FrontierOfflinePersistenceErrorCode,
    message: string,
    userMessage: string,
    recoverable: boolean = true
  ) {
    super(message);
    this.name = 'FrontierOfflinePersistenceError';
    this.code = code;
    this.userMessage = userMessage;
    this.recoverable = recoverable;
  }
}

export class StaleWorldRevisionError extends FrontierOfflinePersistenceError {
  public readonly worldId: string;
  public readonly storedRevision: number;
  public readonly attemptedRevision: number;

  constructor(worldId: string, storedRevision: number, attemptedRevision: number) {
    super(
      'STALE_WORLD_REVISION',
      `Stale write rejected for world "${worldId}": stored revision ${storedRevision} >= attempted revision ${attemptedRevision}`,
      'Se bloqueó un guardado antiguo porque existe una versión más reciente de este mundo.',
      true
    );
    this.name = 'StaleWorldRevisionError';
    this.worldId = worldId;
    this.storedRevision = storedRevision;
    this.attemptedRevision = attemptedRevision;
  }
}

// ============================================================================
// Deterministic Seed & Lightweight Biome Helpers (Matches Server Frontier Core)
// ============================================================================

const SEED_DOMAIN_SEPARATOR = 'geometric-arena:frontier:world-seed:v2:';
const textEncoder = new TextEncoder();

export interface NormalizedOfflineSeedMaterial {
  readonly canonicalSeed: string;
  readonly seedHashHex: string;
  readonly lanes: readonly [number, number, number, number];
}

function bytesToHexLower(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

export function utf8ByteLength(value: string): number {
  return textEncoder.encode(value).byteLength;
}

export function normalizeOfflineWorldSeed(raw: string | number): string {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) {
      throw new FrontierOfflinePersistenceError(
        'VALIDATION_ERROR',
        `Invalid numeric world seed: ${String(raw)}`,
        'La semilla del mundo debe ser un texto o número válido.'
      );
    }
    return Object.is(raw, -0) ? '0' : String(raw);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      throw new FrontierOfflinePersistenceError(
        'VALIDATION_ERROR',
        'World seed must be non-empty',
        'La semilla del mundo no puede estar vacía.'
      );
    }
    if (trimmed.length > FRONTIER_OFFLINE_LIMITS.MAX_SEED_LENGTH) {
      throw new FrontierOfflinePersistenceError(
        'VALIDATION_ERROR',
        `World seed exceeds max length (${FRONTIER_OFFLINE_LIMITS.MAX_SEED_LENGTH})`,
        'La semilla supera la longitud máxima permitida.'
      );
    }
    return trimmed;
  }
  throw new FrontierOfflinePersistenceError(
    'VALIDATION_ERROR',
    'World seed must be string or finite number',
    'La semilla del mundo debe ser un texto o número válido.'
  );
}

/**
 * Byte-for-byte identical to `server/frontier/world/DeterministicRng.ts#deriveSeedMaterial`.
 */
export function deriveOfflineSeedMaterial(raw: string | number): NormalizedOfflineSeedMaterial {
  const canonicalSeed = normalizeOfflineWorldSeed(raw);
  const digest = sha256(textEncoder.encode(`${SEED_DOMAIN_SEPARATOR}${canonicalSeed}`));
  const lanes: readonly [number, number, number, number] = Object.freeze([
    readUint32BE(digest, 0),
    readUint32BE(digest, 4),
    readUint32BE(digest, 8),
    readUint32BE(digest, 12),
  ]);
  return Object.freeze({
    canonicalSeed,
    seedHashHex: bytesToHexLower(digest),
    lanes,
  });
}

export function generateRandomOfflineSeed(): string {
  const bytes = new Uint8Array(6);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    const fallback = Date.now();
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = ((fallback >>> (i * 5)) ^ ((i + 1) * 73)) & 0xff;
    }
  }
  return `FR-${bytesToHexLower(bytes).toUpperCase()}`;
}

export function generateOfflineWorldId(nowMs: number = Date.now()): string {
  const bytes = new Uint8Array(6);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return `frw_${Math.max(0, Math.floor(nowMs)).toString(36)}_${bytesToHexLower(bytes)}`;
}

// Deterministic biome sampler matching `server/frontier/world/BiomeRegistry.ts`
export type OfflineBiomeId =
  | 'DEEP_SPACE'
  | 'ASTEROID_FIELD'
  | 'MINERAL_REGION'
  | 'NEBULA'
  | 'HAZARD_REGION';

export interface OfflineChunkBiomePreview {
  readonly biomeId: OfflineBiomeId;
  readonly displayName: string;
  readonly accentColorHex: string;
  readonly density: number;
  readonly energy: number;
  readonly richness: number;
}

function fmix32(h: number): number {
  let x = h >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b) >>> 0;
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35) >>> 0;
  x ^= x >>> 16;
  return x >>> 0;
}

function hashCoordsU32(
  lanes: readonly [number, number, number, number],
  ix: number,
  iy: number,
  salt: number
): number {
  const x = (ix | 0) >>> 0;
  const y = (iy | 0) >>> 0;
  const s = (salt | 0) >>> 0;
  let h = (lanes[0] ^ s) >>> 0;
  h = Math.imul((h ^ Math.imul(x, 0x9e3779b1)) >>> 0, 0x85ebca6b) >>> 0;
  h = ((h ^ lanes[1]) + Math.imul(y, 0xc2b2ae35)) >>> 0;
  h = Math.imul((h ^ (h >>> 15)) >>> 0, 0x27d4eb2d) >>> 0;
  h = (h ^ lanes[2] ^ Math.imul(x ^ y, 0x165667b1)) >>> 0;
  h = (h + lanes[3] + Math.imul(s, 0x2c1b3c6d)) >>> 0;
  return fmix32(h);
}

function valueNoise2D(
  lanes: readonly [number, number, number, number],
  x: number,
  y: number,
  salt: number
): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = x0 + 1;
  const y1 = y0 + 1;
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const tx = fade(x - x0);
  const ty = fade(y - y0);
  const u = (ix: number, iy: number) => (hashCoordsU32(lanes, ix, iy, salt) >>> 0) / 4294967296;
  const nx0 = u(x0, y0) + (u(x1, y0) - u(x0, y0)) * tx;
  const nx1 = u(x0, y1) + (u(x1, y1) - u(x0, y1)) * tx;
  return nx0 + (nx1 - nx0) * ty;
}

function fbm2D(
  lanes: readonly [number, number, number, number],
  x: number,
  y: number,
  salt: number
): number {
  let amp = 1;
  let freq = 1;
  let sum = 0;
  let maxAmp = 0;
  for (let i = 0; i < 3; i++) {
    sum += valueNoise2D(lanes, x * freq, y * freq, (salt + Math.imul(i + 1, 0x9e37)) >>> 0) * amp;
    maxAmp += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return maxAmp > 0 ? sum / maxAmp : 0.5;
}

export function sampleOfflineChunkBiome(
  seedMaterial: NormalizedOfflineSeedMaterial,
  cx: number,
  cy: number
): OfflineChunkBiomePreview {
  const round4 = (n: number) => Math.round(n * 10000) / 10000;
  const sx = cx * 0.16;
  const sy = cy * 0.16;
  const density = round4(fbm2D(seedMaterial.lanes, sx, sy, 0x13579bdf));
  const energy = round4(fbm2D(seedMaterial.lanes, sx + 37.25, sy - 19.75, 0x2468ace0));
  const richness = round4(fbm2D(seedMaterial.lanes, sx - 83.5, sy + 51.125, 0x55aa33cc));
  const dist = round4(Math.hypot(cx, cy));

  if (energy >= 0.6 && dist >= 2) {
    return {
      biomeId: 'HAZARD_REGION',
      displayName: 'Región peligrosa',
      accentColorHex: '#ef4444',
      density,
      energy,
      richness,
    };
  }
  if (richness >= 0.57 && density >= 0.46) {
    return {
      biomeId: 'MINERAL_REGION',
      displayName: 'Región mineral',
      accentColorHex: '#f59e0b',
      density,
      energy,
      richness,
    };
  }
  if (energy >= 0.52 && density <= 0.54) {
    return {
      biomeId: 'NEBULA',
      displayName: 'Nebulosa',
      accentColorHex: '#a855f7',
      density,
      energy,
      richness,
    };
  }
  if (density >= 0.53) {
    return {
      biomeId: 'ASTEROID_FIELD',
      displayName: 'Campo de asteroides',
      accentColorHex: '#94a3b8',
      density,
      energy,
      richness,
    };
  }
  return {
    biomeId: 'DEEP_SPACE',
    displayName: 'Espacio profundo',
    accentColorHex: '#38bdf8',
    density,
    energy,
    richness,
  };
}

// ============================================================================
// Coordinate, Bounds, Cloning & Validation Utilities
// ============================================================================

const SAFE_WORLD_ID_PATTERN = /^[a-zA-Z0-9_-]{3,96}$/;
const VALID_STRUCTURE_KINDS: ReadonlySet<string> = new Set<FrontierStructureKind>([
  'MODULAR_FLOOR',
  'REINFORCED_PLATFORM',
  'WALL_SEGMENT',
  'GATE_DOOR',
  'MODULAR_CORNER',
  'COLONY_CORE',
  'GENERATOR',
  'STORAGE_DEPOT',
  'WORKSTATION',
  'TURRET',
  'SOLAR_CAPACITOR',
  'ARMORED_WALL',
  'HEAVY_TURRET',
  'CORE_SHIELD_PYLON',
  'EXTRACTOR',
  'SOLAR_ARRAY',
  'RELAY_BEACON',
]);

const VALID_STRUCTURE_CATEGORIES: ReadonlySet<string> = new Set<FrontierStructureCategory>([
  'PLATFORMS',
  'STRUCTURES',
  'FACILITIES',
  'DEFENSE',
]);

const VALID_STRUCTURE_LAYERS: ReadonlySet<string> = new Set<FrontierStructureLayer>([
  'PLATFORM',
  'STRUCTURE',
  'FACILITY',
  'DEFENSE',
]);

const VALID_STRUCTURE_BUILD_STATES: ReadonlySet<string> = new Set<FrontierStructureBuildState>([
  'CONSTRUCTED',
  'OPERATIONAL',
  'OFFLINE',
]);

const VALID_STRUCTURE_OPERATIONAL_STATES: ReadonlySet<string> =
  new Set<FrontierStructureOperationalState>([
    'ACTIVE',
    'NO_POWER',
    'DISCONNECTED',
    'DAMAGED',
  ]);

const VALID_COLONY_GRID_STATUSES: ReadonlySet<string> = new Set<FrontierColonyEnergyGridStatus>([
  'SURPLUS',
  'BALANCED',
  'DEFICIT',
  'DEPLETED',
  'OFFLINE',
]);

const VALID_STRUCTURE_PLACEMENT_MODES: ReadonlySet<string> =
  new Set<FrontierStructurePlacementMode>(['CELL', 'EDGE', 'CORNER']);

const VALID_WALL_EDGE_SIDES: ReadonlySet<string> = new Set<FrontierWallEdgeSide>([
  'NORTH',
  'SOUTH',
  'EAST',
  'WEST',
]);

const VALID_DOOR_STATES: ReadonlySet<string> = new Set<FrontierDoorState>(['OPEN', 'CLOSED']);

const VALID_MISSION_STATUSES: ReadonlySet<string> = new Set<FrontierMissionStatus>([
  'LOCKED',
  'AVAILABLE',
  'ACTIVE',
  'COMPLETED',
  'CLAIMED',
]);

const VALID_OFFLINE_BIOME_IDS: ReadonlySet<string> = new Set<OfflineBiomeId>([
  'DEEP_SPACE',
  'ASTEROID_FIELD',
  'MINERAL_REGION',
  'NEBULA',
  'HAZARD_REGION',
]);

export function formatChunkKey(cx: number, cy: number): string {
  return `${cx},${cy}`;
}

export function parseChunkKeyStrict(key: string): { cx: number; cy: number } {
  if (typeof key !== 'string') {
    throw new FrontierOfflinePersistenceError(
      'VALIDATION_ERROR',
      'chunkKey must be a string',
      'Coordenada de chunk inválida.'
    );
  }
  const parts = key.split(',');
  if (parts.length !== 2 || parts[0].trim() === '' || parts[1].trim() === '') {
    throw new FrontierOfflinePersistenceError(
      'VALIDATION_ERROR',
      `Invalid chunkKey format: "${key}"`,
      'Formato de coordenada de chunk inválido.'
    );
  }
  const cx = Number(parts[0]);
  const cy = Number(parts[1]);
  if (!Number.isInteger(cx) || !Number.isInteger(cy) || `${cx},${cy}` !== key) {
    throw new FrontierOfflinePersistenceError(
      'VALIDATION_ERROR',
      `Non-canonical chunkKey coordinates: "${key}"`,
      'Coordenadas de chunk no válidas.'
    );
  }
  return { cx, cy };
}

export function isValidWorldPreset(value: unknown): value is FrontierWorldPreset {
  return (
    value === 'COMPACT' ||
    value === 'STANDARD' ||
    value === 'VAST' ||
    value === 'MAX_SAFE'
  );
}

export function getOfflineWorldBounds(preset: FrontierWorldPreset): FrontierWorldBounds {
  const bounds = FRONTIER_OFFLINE_PRESET_BOUNDS[preset];
  if (!bounds) {
    throw new FrontierOfflinePersistenceError(
      'VALIDATION_ERROR',
      `Unknown Frontier preset: ${String(preset)}`,
      'Tamaño de mundo no válido.'
    );
  }
  return bounds;
}

export function isChunkWithinOfflineBounds(
  cx: number,
  cy: number,
  bounds: FrontierWorldBounds
): boolean {
  return (
    Number.isInteger(cx) &&
    Number.isInteger(cy) &&
    cx >= bounds.minChunkIndex &&
    cx <= bounds.maxChunkIndex &&
    cy >= bounds.minChunkIndex &&
    cy <= bounds.maxChunkIndex
  );
}

export function isValidLocalChunkOffset(
  localOffset: number,
  chunkIndex: number,
  bounds: FrontierWorldBounds
): boolean {
  if (!Number.isFinite(localOffset) || localOffset < 0) return false;
  if (chunkIndex === bounds.maxChunkIndex) {
    return localOffset <= FRONTIER_OFFLINE_LIMITS.CHUNK_SIZE_PX;
  }
  return localOffset < FRONTIER_OFFLINE_LIMITS.CHUNK_SIZE_PX;
}

export function worldPxToOfflineChunkCoord(
  x: number,
  y: number,
  bounds: FrontierWorldBounds
): { cx: number; cy: number } {
  const size = FRONTIER_OFFLINE_LIMITS.CHUNK_SIZE_PX;
  let cx = Math.floor((x + size / 2) / size);
  let cy = Math.floor((y + size / 2) / size);
  if (x === bounds.halfExtentPx) cx = bounds.maxChunkIndex;
  if (y === bounds.halfExtentPx) cy = bounds.maxChunkIndex;
  cx = Math.max(bounds.minChunkIndex, Math.min(bounds.maxChunkIndex, cx));
  cy = Math.max(bounds.minChunkIndex, Math.min(bounds.maxChunkIndex, cy));
  return { cx, cy };
}

export function assertValidOfflineWorldId(worldId: unknown): string {
  if (typeof worldId !== 'string' || !SAFE_WORLD_ID_PATTERN.test(worldId)) {
    throw new FrontierOfflinePersistenceError(
      'VALIDATION_ERROR',
      `Invalid worldId "${String(worldId)}"`,
      'Identificador de mundo no válido.'
    );
  }
  return worldId;
}

export function hasPersistentOverlayModifications(
  overlay: PersistentChunkOverlay | null | undefined
): boolean {
  if (!overlay) return false;
  return (
    overlay.removedFeatureIds.length > 0 ||
    Object.keys(overlay.featureOverrides).length > 0 ||
    Object.keys(overlay.persistentMarkers).length > 0 ||
    Object.keys(overlay.customAttributes).length > 0
  );
}

export function clonePersistentChunkOverlay(
  overlay: PersistentChunkOverlay
): PersistentChunkOverlay {
  const featureOverrides: Record<string, TerrainFeatureOverride> = {};
  for (const [k, v] of Object.entries(overlay.featureOverrides)) {
    featureOverrides[k] = { ...v };
  }
  const persistentMarkers: Record<string, PersistentTerrainMarker> = {};
  for (const [k, v] of Object.entries(overlay.persistentMarkers)) {
    persistentMarkers[k] = {
      ...v,
      metadata: v.metadata ? { ...v.metadata } : undefined,
    };
  }
  return {
    chunkKey: overlay.chunkKey,
    cx: overlay.cx,
    cy: overlay.cy,
    overlayVersion: overlay.overlayVersion,
    lastModifiedAtMs: overlay.lastModifiedAtMs,
    lastModifiedWorldRevision: overlay.lastModifiedWorldRevision,
    removedFeatureIds: [...overlay.removedFeatureIds],
    featureOverrides,
    persistentMarkers,
    customAttributes: { ...overlay.customAttributes },
  };
}

export function cloneOfflineWorldDocument(
  world: FrontierOfflineWorldDocument
): FrontierOfflineWorldDocument {
  const structures: Record<string, FrontierStructureRecord> = {};
  for (const [id, st] of Object.entries(world.structures)) {
    structures[id] = {
      ...st,
      footprintCells: st.footprintCells ? { ...st.footprintCells } : undefined,
      costPaid: st.costPaid ? { ...st.costPaid } : undefined,
      storage: st.storage
        ? {
            capacity: st.storage.capacity,
            items: { ...st.storage.items },
          }
        : undefined,
      workstation: st.workstation ? { ...st.workstation } : undefined,
      turret: st.turret ? { ...st.turret } : undefined,
    };
  }
  return {
    ...world,
    colony: {
      ...world.colony,
      corePosition: { ...world.colony.corePosition },
      energyGrid: world.colony.energyGrid
        ? {
            ...world.colony.energyGrid,
            connectedStructureIds: [...world.colony.energyGrid.connectedStructureIds],
            disconnectedStructureIds: [...world.colony.energyGrid.disconnectedStructureIds],
          }
        : undefined,
      threatState: world.colony.threatState
        ? {
            ...world.colony.threatState,
            config: { ...world.colony.threatState.config },
            enemies: world.colony.threatState.enemies.map((e) => ({ ...e })),
          }
        : undefined,
    },
    resources: {
      ...world.resources,
      custom: world.resources.custom ? { ...world.resources.custom } : undefined,
    },
    structures,
    discoveredChunkKeys: [...world.discoveredChunkKeys],
    playerState: { ...world.playerState },
    progression: world.progression ? cloneColonyProgressionState(world.progression) : undefined,
  };
}

export function cloneColonyProgressionState(
  progression: FrontierColonyProgressionState
): FrontierColonyProgressionState {
  const missions: Record<string, FrontierMissionProgressRecord> = {};
  for (const [mid, rec] of Object.entries(progression.missions)) {
    missions[mid] = {
      missionId: rec.missionId,
      status: rec.status,
      objectiveProgress: { ...rec.objectiveProgress },
      acceptedAtSimMs: rec.acceptedAtSimMs,
      completedAtSimMs: rec.completedAtSimMs,
      claimedAtSimMs: rec.claimedAtSimMs,
    };
  }
  return {
    progressionVersion: 1,
    colonyRank: progression.colonyRank,
    trackedMissionIds: [...progression.trackedMissionIds],
    missions,
    unlockedBlueprintIds: [...progression.unlockedBlueprintIds],
    unlockedRecipeIds: [...progression.unlockedRecipeIds],
    unlockedPerkIds: [...progression.unlockedPerkIds],
    claimedRewardIds: [...progression.claimedRewardIds],
    processedEventKeys: [...progression.processedEventKeys],
    stats: {
      totalChunksDiscovered: progression.stats.totalChunksDiscovered,
      discoveredBiomes: [...progression.stats.discoveredBiomes],
      totalResourcesMined: { ...progression.stats.totalResourcesMined },
      totalAsteroidsDepleted: progression.stats.totalAsteroidsDepleted,
      totalStructuresBuiltByKind: { ...progression.stats.totalStructuresBuiltByKind },
      totalRecipesCrafted: progression.stats.totalRecipesCrafted,
      totalRecipesCraftedById: { ...progression.stats.totalRecipesCraftedById },
      totalEnemiesDefeated: progression.stats.totalEnemiesDefeated,
      totalWavesCleared: progression.stats.totalWavesCleared,
      highestWaveCleared: progression.stats.highestWaveCleared,
      clearedWaveNumbers: [...progression.stats.clearedWaveNumbers],
      totalRepairsCompleted: progression.stats.totalRepairsCompleted,
    },
    lastEvaluatedSimMs: progression.lastEvaluatedSimMs,
  };
}

export function cloneOfflineWorldBundle(
  bundle: FrontierOfflineWorldBundle
): FrontierOfflineWorldBundle {
  const modifiedChunks: Record<string, PersistentChunkOverlay> = {};
  for (const [k, ov] of Object.entries(bundle.modifiedChunks)) {
    modifiedChunks[k] = clonePersistentChunkOverlay(ov);
  }
  return {
    world: cloneOfflineWorldDocument(bundle.world),
    modifiedChunks,
  };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateScalarAttr(
  key: string,
  value: unknown,
  errorCode: 'VALIDATION_ERROR' | 'CHUNK_CORRUPT'
): string | number | boolean {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new FrontierOfflinePersistenceError(
        errorCode,
        `Non-finite scalar attribute "${key}"`,
        'Los datos del chunk contienen valores numéricos inválidos.'
      );
    }
    return value;
  }
  if (typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }
  throw new FrontierOfflinePersistenceError(
    errorCode,
    `Unsupported scalar attribute type for "${key}": ${typeof value}`,
    'Los datos del chunk contienen atributos incompatibles.'
  );
}

export function assertOfflineOverlayWithinLimits(
  overlay: PersistentChunkOverlay,
  errorCode: 'VALIDATION_ERROR' | 'CHUNK_CORRUPT' = 'VALIDATION_ERROR'
): number {
  if (Object.keys(overlay.persistentMarkers).length > FRONTIER_OFFLINE_LIMITS.MAX_CHUNK_OVERLAY_MARKERS) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Chunk ${overlay.chunkKey} exceeds max persistentMarkers (${FRONTIER_OFFLINE_LIMITS.MAX_CHUNK_OVERLAY_MARKERS})`,
      'El chunk supera el límite máximo de marcadores persistentes.'
    );
  }
  if (
    Object.keys(overlay.featureOverrides).length >
      FRONTIER_OFFLINE_LIMITS.MAX_CHUNK_OVERLAY_FEATURE_OVERRIDES ||
    overlay.removedFeatureIds.length > FRONTIER_OFFLINE_LIMITS.MAX_CHUNK_OVERLAY_FEATURE_OVERRIDES
  ) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Chunk ${overlay.chunkKey} exceeds max feature overrides`,
      'El chunk supera el límite máximo de modificaciones de terreno.'
    );
  }
  if (
    Object.keys(overlay.customAttributes).length >
    FRONTIER_OFFLINE_LIMITS.MAX_CHUNK_OVERLAY_CUSTOM_ATTRIBUTES
  ) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Chunk ${overlay.chunkKey} exceeds max customAttributes`,
      'El chunk supera el límite máximo de atributos personalizados.'
    );
  }

  let serialized: string;
  try {
    serialized = JSON.stringify(overlay);
  } catch {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Chunk ${overlay.chunkKey} overlay failed JSON serialization`,
      'No se pudieron serializar las modificaciones del chunk.'
    );
  }
  const bytes = utf8ByteLength(serialized);
  if (bytes > FRONTIER_OFFLINE_LIMITS.MAX_CHUNK_OVERLAY_BYTES) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Chunk ${overlay.chunkKey} overlay size (${bytes} bytes) exceeds 192 KiB limit`,
      'Las modificaciones del chunk superan el tamaño máximo permitido (192 KiB).'
    );
  }
  return bytes;
}

export function applyOfflineChunkOverlayDelta(options: {
  existing: PersistentChunkOverlay | null;
  cx: number;
  cy: number;
  bounds: FrontierWorldBounds;
  delta: ChunkOverlayDelta;
  timestampMs: number;
  worldRevision: number;
  actorId?: string;
}): PersistentChunkOverlay {
  if (!isChunkWithinOfflineBounds(options.cx, options.cy, options.bounds)) {
    throw new FrontierOfflinePersistenceError(
      'VALIDATION_ERROR',
      `Chunk (${options.cx},${options.cy}) outside bounds for preset ${options.bounds.preset}`,
      'El chunk está fuera de los límites de este mundo.'
    );
  }
  const key = formatChunkKey(options.cx, options.cy);
  const next: PersistentChunkOverlay = options.existing
    ? clonePersistentChunkOverlay(options.existing)
    : {
        chunkKey: key,
        cx: options.cx,
        cy: options.cy,
        overlayVersion: 0,
        lastModifiedAtMs: options.timestampMs,
        lastModifiedWorldRevision: options.worldRevision,
        removedFeatureIds: [],
        featureOverrides: {},
        persistentMarkers: {},
        customAttributes: {},
      };

  const removedSet = new Set<string>(next.removedFeatureIds);

  if (options.delta.featureOverrides) {
    for (const ov of options.delta.featureOverrides) {
      if (!ov.featureId || typeof ov.featureId !== 'string' || ov.featureId.trim().length === 0) {
        throw new FrontierOfflinePersistenceError(
          'VALIDATION_ERROR',
          'featureOverride.featureId must be non-empty',
          'Identificador de elemento de terreno inválido.'
        );
      }
      if (ov.status !== 'INTACT' && ov.status !== 'ALTERED' && ov.status !== 'CLEARED') {
        throw new FrontierOfflinePersistenceError(
          'VALIDATION_ERROR',
          `Invalid featureOverride.status: ${String(ov.status)}`,
          'Estado de modificación de terreno no válido.'
        );
      }
      next.featureOverrides[ov.featureId] = {
        featureId: ov.featureId,
        status: ov.status,
        alterationTag: ov.alterationTag,
        updatedAtMs: options.timestampMs,
        updatedBy: options.actorId,
      };
      if (ov.status === 'CLEARED') {
        removedSet.add(ov.featureId);
      } else {
        removedSet.delete(ov.featureId);
      }
    }
  }

  if (options.delta.removeFeatureOverrideIds) {
    for (const fid of options.delta.removeFeatureOverrideIds) {
      delete next.featureOverrides[fid];
      removedSet.delete(fid);
    }
  }

  if (options.delta.upsertMarkers) {
    for (const m of options.delta.upsertMarkers) {
      if (!m.markerId || typeof m.markerId !== 'string' || m.markerId.trim().length === 0) {
        throw new FrontierOfflinePersistenceError(
          'VALIDATION_ERROR',
          'markerId must be non-empty',
          'Identificador de marcador inválido.'
        );
      }
      if (!m.kind || typeof m.kind !== 'string' || m.kind.trim().length === 0) {
        throw new FrontierOfflinePersistenceError(
          'VALIDATION_ERROR',
          `marker "${m.markerId}" kind must be non-empty`,
          'Tipo de marcador inválido.'
        );
      }
      if (
        !isValidLocalChunkOffset(m.localX, options.cx, options.bounds) ||
        !isValidLocalChunkOffset(m.localY, options.cy, options.bounds)
      ) {
        throw new FrontierOfflinePersistenceError(
          'VALIDATION_ERROR',
          `Marker "${m.markerId}" local coords (${m.localX}, ${m.localY}) out of chunk bounds`,
          'Las coordenadas locales del marcador están fuera del chunk.'
        );
      }
      let cleanMeta: Record<string, string | number | boolean> | undefined;
      if (m.metadata !== undefined) {
        cleanMeta = {};
        for (const [mk, mv] of Object.entries(m.metadata)) {
          cleanMeta[mk] = validateScalarAttr(`marker.${m.markerId}.${mk}`, mv, 'VALIDATION_ERROR');
        }
      }
      next.persistentMarkers[m.markerId] = {
        markerId: m.markerId,
        kind: m.kind,
        localX: m.localX,
        localY: m.localY,
        metadata: cleanMeta,
        updatedAtMs: options.timestampMs,
        updatedBy: options.actorId,
      };
    }
  }

  if (options.delta.removeMarkerIds) {
    for (const id of options.delta.removeMarkerIds) {
      delete next.persistentMarkers[id];
    }
  }

  if (options.delta.setAttributes) {
    for (const [k, v] of Object.entries(options.delta.setAttributes)) {
      if (k.trim().length === 0) {
        throw new FrontierOfflinePersistenceError(
          'VALIDATION_ERROR',
          'customAttribute key must be non-empty',
          'Clave de atributo vacía.'
        );
      }
      if (v === null) {
        delete next.customAttributes[k];
      } else {
        next.customAttributes[k] = validateScalarAttr(k, v, 'VALIDATION_ERROR');
      }
    }
  }

  next.removedFeatureIds = Array.from(removedSet).sort();
  next.overlayVersion += 1;
  next.lastModifiedAtMs = options.timestampMs;
  next.lastModifiedWorldRevision = options.worldRevision;

  assertOfflineOverlayWithinLimits(next, 'VALIDATION_ERROR');
  return next;
}

export function validatePersistedChunkOverlay(
  raw: unknown,
  expectedChunkKey: string,
  bounds: FrontierWorldBounds,
  errorCode: 'VALIDATION_ERROR' | 'CHUNK_CORRUPT' = 'CHUNK_CORRUPT'
): PersistentChunkOverlay {
  if (!isPlainRecord(raw)) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Chunk overlay "${expectedChunkKey}" is not an object`,
      'Los datos guardados de un chunk están corruptos.'
    );
  }
  const { cx, cy } = parseChunkKeyStrict(expectedChunkKey);
  if (!isChunkWithinOfflineBounds(cx, cy, bounds)) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Chunk "${expectedChunkKey}" is outside bounds for preset ${bounds.preset}`,
      'Un chunk guardado excede los límites del mundo.'
    );
  }
  if (raw.chunkKey !== expectedChunkKey || raw.cx !== cx || raw.cy !== cy) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Chunk overlay identity mismatch at "${expectedChunkKey}"`,
      'Inconsistencia de coordenadas en un chunk guardado.'
    );
  }
  if (
    typeof raw.overlayVersion !== 'number' ||
    !Number.isInteger(raw.overlayVersion) ||
    raw.overlayVersion < 0
  ) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Invalid overlayVersion at "${expectedChunkKey}"`,
      'Versión de chunk corrupta.'
    );
  }
  if (typeof raw.lastModifiedAtMs !== 'number' || !Number.isFinite(raw.lastModifiedAtMs)) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Invalid lastModifiedAtMs at "${expectedChunkKey}"`,
      'Marca de tiempo de chunk corrupta.'
    );
  }
  if (
    typeof raw.lastModifiedWorldRevision !== 'number' ||
    !Number.isInteger(raw.lastModifiedWorldRevision) ||
    raw.lastModifiedWorldRevision < 0
  ) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Invalid lastModifiedWorldRevision at "${expectedChunkKey}"`,
      'Revisión de chunk corrupta.'
    );
  }

  const removedSet = new Set<string>();
  if (!Array.isArray(raw.removedFeatureIds)) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Invalid removedFeatureIds at "${expectedChunkKey}"`,
      'Lista de terreno despejado corrupta.'
    );
  }
  for (const item of raw.removedFeatureIds) {
    if (typeof item !== 'string' || item.trim().length === 0) {
      throw new FrontierOfflinePersistenceError(
        errorCode,
        `Invalid removedFeatureIds entry at "${expectedChunkKey}"`,
        'Entrada de terreno despejado corrupta.'
      );
    }
    removedSet.add(item);
  }

  if (!isPlainRecord(raw.featureOverrides)) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Invalid featureOverrides at "${expectedChunkKey}"`,
      'Modificaciones de terreno corruptas.'
    );
  }
  const featureOverrides: Record<string, TerrainFeatureOverride> = {};
  for (const [k, v] of Object.entries(raw.featureOverrides)) {
    if (!isPlainRecord(v)) {
      throw new FrontierOfflinePersistenceError(
        errorCode,
        `Invalid featureOverride "${k}" at "${expectedChunkKey}"`,
        'Modificación de terreno corrupta.'
      );
    }
    if (v.status !== 'INTACT' && v.status !== 'ALTERED' && v.status !== 'CLEARED') {
      throw new FrontierOfflinePersistenceError(
        errorCode,
        `Invalid featureOverride status "${String(v.status)}" at "${expectedChunkKey}"`,
        'Estado de modificación de terreno corrupto.'
      );
    }
    featureOverrides[k] = {
      featureId: typeof v.featureId === 'string' && v.featureId.length > 0 ? v.featureId : k,
      status: v.status,
      alterationTag: typeof v.alterationTag === 'string' ? v.alterationTag : undefined,
      updatedAtMs:
        typeof v.updatedAtMs === 'number' && Number.isFinite(v.updatedAtMs)
          ? v.updatedAtMs
          : raw.lastModifiedAtMs,
      updatedBy: typeof v.updatedBy === 'string' ? v.updatedBy : undefined,
    };
  }

  if (!isPlainRecord(raw.persistentMarkers)) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Invalid persistentMarkers at "${expectedChunkKey}"`,
      'Marcadores persistentes del chunk corruptos.'
    );
  }
  const persistentMarkers: Record<string, PersistentTerrainMarker> = {};
  for (const [k, v] of Object.entries(raw.persistentMarkers)) {
    if (!isPlainRecord(v)) {
      throw new FrontierOfflinePersistenceError(
        errorCode,
        `Invalid persistentMarker "${k}" at "${expectedChunkKey}"`,
        'Marcador persistente corrupto.'
      );
    }
    if (
      typeof v.kind !== 'string' ||
      v.kind.trim().length === 0 ||
      typeof v.localX !== 'number' ||
      typeof v.localY !== 'number' ||
      !isValidLocalChunkOffset(v.localX, cx, bounds) ||
      !isValidLocalChunkOffset(v.localY, cy, bounds)
    ) {
      throw new FrontierOfflinePersistenceError(
        errorCode,
        `Invalid marker "${k}" fields at "${expectedChunkKey}"`,
        'Coordenadas o tipo de marcador corruptos.'
      );
    }
    let metadata: Record<string, string | number | boolean> | undefined;
    if (v.metadata !== undefined) {
      if (!isPlainRecord(v.metadata)) {
        throw new FrontierOfflinePersistenceError(
          errorCode,
          `Invalid marker "${k}" metadata at "${expectedChunkKey}"`,
          'Metadatos de marcador corruptos.'
        );
      }
      metadata = {};
      for (const [mk, mv] of Object.entries(v.metadata)) {
        metadata[mk] = validateScalarAttr(`marker.${k}.${mk}`, mv, errorCode);
      }
    }
    persistentMarkers[k] = {
      markerId: typeof v.markerId === 'string' && v.markerId.length > 0 ? v.markerId : k,
      kind: v.kind,
      localX: v.localX,
      localY: v.localY,
      metadata,
      updatedAtMs:
        typeof v.updatedAtMs === 'number' && Number.isFinite(v.updatedAtMs)
          ? v.updatedAtMs
          : raw.lastModifiedAtMs,
      updatedBy: typeof v.updatedBy === 'string' ? v.updatedBy : undefined,
    };
  }

  if (!isPlainRecord(raw.customAttributes)) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Invalid customAttributes at "${expectedChunkKey}"`,
      'Atributos personalizados del chunk corruptos.'
    );
  }
  const customAttributes: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(raw.customAttributes)) {
    customAttributes[k] = validateScalarAttr(k, v, errorCode);
  }

  const parsed: PersistentChunkOverlay = {
    chunkKey: expectedChunkKey,
    cx,
    cy,
    overlayVersion: raw.overlayVersion,
    lastModifiedAtMs: raw.lastModifiedAtMs,
    lastModifiedWorldRevision: raw.lastModifiedWorldRevision,
    removedFeatureIds: Array.from(removedSet).sort(),
    featureOverrides,
    persistentMarkers,
    customAttributes,
  };

  assertOfflineOverlayWithinLimits(parsed, errorCode);
  return parsed;
}

function assertNonNegativeFinite(
  value: unknown,
  label: string,
  errorCode: 'VALIDATION_ERROR' | 'WORLD_CORRUPT'
): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Invalid non-negative number for ${label}: ${String(value)}`,
      'Los datos del mundo contienen valores numéricos no válidos.'
    );
  }
  return value;
}

/**
 * Strictly validates and returns a clean deep copy of a persisted `FrontierOfflineWorldDocument`.
 * Rejects corrupt, truncated, or structurally invalid records without affecting other worlds.
 */
export function validateOfflineWorldDocument(
  raw: unknown,
  errorCode: 'VALIDATION_ERROR' | 'WORLD_CORRUPT' = 'WORLD_CORRUPT'
): FrontierOfflineWorldDocument {
  if (!isPlainRecord(raw)) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      'World document must be a plain object',
      'El registro del mundo está dañado o incompleto.'
    );
  }

  const worldId =
    typeof raw.worldId === 'string' && SAFE_WORLD_ID_PATTERN.test(raw.worldId)
      ? raw.worldId
      : (() => {
          throw new FrontierOfflinePersistenceError(
            errorCode,
            `Corrupt worldId: ${String(raw.worldId)}`,
            'Identificador de mundo corrupto.'
          );
        })();

  if (typeof raw.name !== 'string') {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Corrupt world name for ${worldId}`,
      'El nombre del mundo guardado está corrupto.'
    );
  }
  const name = raw.name.trim();
  if (name.length === 0 || name.length > FRONTIER_OFFLINE_LIMITS.MAX_WORLD_NAME_LENGTH) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Invalid world name length for ${worldId}`,
      'El nombre del mundo debe tener entre 1 y 80 caracteres.'
    );
  }

  if (typeof raw.seed !== 'string' || raw.seed.trim().length === 0) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Missing or corrupt seed for ${worldId}`,
      'La semilla del mundo guardado está corrupta.'
    );
  }
  const seedMaterial = deriveOfflineSeedMaterial(raw.seed);
  if (raw.seedHashHex !== seedMaterial.seedHashHex) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Seed hash mismatch for ${worldId}`,
      'La firma de integridad de la semilla no coincide.'
    );
  }

  if (!isValidWorldPreset(raw.preset)) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Invalid preset "${String(raw.preset)}" for ${worldId}`,
      'El formato de tamaño del mundo no es válido.'
    );
  }
  const bounds = getOfflineWorldBounds(raw.preset);

  if (raw.generatorVersion !== FRONTIER_OFFLINE_GENERATOR_VERSION) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Unsupported generatorVersion "${String(raw.generatorVersion)}" for ${worldId}`,
      'La versión del generador de este mundo no es compatible.'
    );
  }
  if (raw.schemaVersion !== FRONTIER_OFFLINE_WORLD_SCHEMA_VERSION) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Unsupported schemaVersion "${String(raw.schemaVersion)}" for ${worldId}`,
      'La versión de esquema del mundo no es compatible.'
    );
  }

  if (
    typeof raw.worldRevision !== 'number' ||
    !Number.isInteger(raw.worldRevision) ||
    raw.worldRevision < 1
  ) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Invalid worldRevision "${String(raw.worldRevision)}" for ${worldId}`,
      'La revisión del mundo está corrupta.'
    );
  }

  const createdAtMs = assertNonNegativeFinite(raw.createdAtMs, 'createdAtMs', errorCode);
  const updatedAtMs = assertNonNegativeFinite(raw.updatedAtMs, 'updatedAtMs', errorCode);
  const lastPlayedAtMs = assertNonNegativeFinite(raw.lastPlayedAtMs, 'lastPlayedAtMs', errorCode);

  // Colony validation
  if (!isPlainRecord(raw.colony) || !isPlainRecord(raw.colony.corePosition)) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Corrupt colony state for ${worldId}`,
      'El estado de la colonia y su núcleo está corrupto.'
    );
  }
  const colonyName =
    typeof raw.colony.colonyName === 'string' && raw.colony.colonyName.trim().length > 0
      ? raw.colony.colonyName.trim().slice(0, 64)
      : (() => {
          throw new FrontierOfflinePersistenceError(
            errorCode,
            `Corrupt colonyName for ${worldId}`,
            'El nombre de la colonia está corrupto.'
          );
        })();
  const coreX = raw.colony.corePosition.x;
  const coreY = raw.colony.corePosition.y;
  if (
    typeof coreX !== 'number' ||
    typeof coreY !== 'number' ||
    !Number.isFinite(coreX) ||
    !Number.isFinite(coreY) ||
    Math.abs(coreX) > bounds.halfExtentPx ||
    Math.abs(coreY) > bounds.halfExtentPx
  ) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Corrupt colony corePosition for ${worldId}`,
      'La posición del núcleo de colonia está fuera de límites.'
    );
  }
  const coreChunkKey =
    typeof raw.colony.coreChunkKey === 'string' ? raw.colony.coreChunkKey : '';
  const coreCoord = parseChunkKeyStrict(coreChunkKey);
  if (!isChunkWithinOfflineBounds(coreCoord.cx, coreCoord.cy, bounds)) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Colony coreChunkKey out of bounds for ${worldId}`,
      'El chunk del núcleo de colonia está fuera de límites.'
    );
  }
  const colonyStatus = raw.colony.status;
  if (
    colonyStatus !== 'OPERATIONAL' &&
    colonyStatus !== 'DAMAGED' &&
    colonyStatus !== 'CRITICAL' &&
    colonyStatus !== 'DEFEATED'
  ) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Invalid colony status for ${worldId}`,
      'El estado operativo de la colonia es inválido.'
    );
  }
  let energyGrid: FrontierColonyEnergyState | undefined;
  if (raw.colony.energyGrid !== undefined) {
    if (!isPlainRecord(raw.colony.energyGrid)) {
      throw new FrontierOfflinePersistenceError(
        errorCode,
        `Corrupt colony.energyGrid for ${worldId}`,
        'El estado energético de la colonia está corrupto.'
      );
    }
    const eg = raw.colony.energyGrid;
    if (typeof eg.gridStatus !== 'string' || !VALID_COLONY_GRID_STATUSES.has(eg.gridStatus)) {
      throw new FrontierOfflinePersistenceError(
        errorCode,
        `Invalid colony.energyGrid.gridStatus "${String(eg.gridStatus)}" for ${worldId}`,
        'El estado de la red eléctrica está corrupto.'
      );
    }
    if (
      typeof eg.energyNetPerSec !== 'number' ||
      !Number.isFinite(eg.energyNetPerSec) ||
      !Array.isArray(eg.connectedStructureIds) ||
      !Array.isArray(eg.disconnectedStructureIds)
    ) {
      throw new FrontierOfflinePersistenceError(
        errorCode,
        `Corrupt colony.energyGrid topology fields for ${worldId}`,
        'Los datos de la red eléctrica de la colonia están corruptos.'
      );
    }
    const connectedStructureIds = Array.from(
      new Set(
        eg.connectedStructureIds.filter(
          (id): id is string => typeof id === 'string' && id.trim().length > 0
        )
      )
    ).sort();
    const disconnectedStructureIds = Array.from(
      new Set(
        eg.disconnectedStructureIds.filter(
          (id): id is string => typeof id === 'string' && id.trim().length > 0
        )
      )
    ).sort();

    const reserveCapacity = assertNonNegativeFinite(
      eg.energyReserveCapacity,
      'colony.energyGrid.energyReserveCapacity',
      errorCode
    );
    const reserve = Math.min(
      reserveCapacity,
      assertNonNegativeFinite(eg.energyReserve, 'colony.energyGrid.energyReserve', errorCode)
    );

    energyGrid = {
      energyReserve: reserve,
      energyReserveCapacity: reserveCapacity,
      energyProducedPerSec: assertNonNegativeFinite(
        eg.energyProducedPerSec,
        'colony.energyGrid.energyProducedPerSec',
        errorCode
      ),
      energyConsumedPerSec: assertNonNegativeFinite(
        eg.energyConsumedPerSec,
        'colony.energyGrid.energyConsumedPerSec',
        errorCode
      ),
      energyNetPerSec: eg.energyNetPerSec,
      gridStatus: eg.gridStatus as FrontierColonyEnergyGridStatus,
      generatorCount: Math.floor(
        assertNonNegativeFinite(eg.generatorCount, 'colony.energyGrid.generatorCount', errorCode)
      ),
      activeGeneratorCount: Math.floor(
        assertNonNegativeFinite(
          eg.activeGeneratorCount,
          'colony.energyGrid.activeGeneratorCount',
          errorCode
        )
      ),
      connectedFacilityCount: Math.floor(
        assertNonNegativeFinite(
          eg.connectedFacilityCount,
          'colony.energyGrid.connectedFacilityCount',
          errorCode
        )
      ),
      disconnectedFacilityCount: Math.floor(
        assertNonNegativeFinite(
          eg.disconnectedFacilityCount,
          'colony.energyGrid.disconnectedFacilityCount',
          errorCode
        )
      ),
      unpoweredFacilityCount: Math.floor(
        assertNonNegativeFinite(
          eg.unpoweredFacilityCount,
          'colony.energyGrid.unpoweredFacilityCount',
          errorCode
        )
      ),
      damagedStructureCount: Math.floor(
        assertNonNegativeFinite(
          eg.damagedStructureCount,
          'colony.energyGrid.damagedStructureCount',
          errorCode
        )
      ),
      connectedStructureIds,
      disconnectedStructureIds,
      simulationClockMs: assertNonNegativeFinite(
        eg.simulationClockMs,
        'colony.energyGrid.simulationClockMs',
        errorCode
      ),
      lastSimulationTickAtMs: assertNonNegativeFinite(
        eg.lastSimulationTickAtMs,
        'colony.energyGrid.lastSimulationTickAtMs',
        errorCode
      ),
      offlinePolicy: 'PAUSED_WHILE_OFFLINE',
    };
  }

  let threatState: FrontierColonyThreatState | undefined;
  if (raw.colony.threatState !== undefined) {
    const ts = raw.colony.threatState;
    if (!isPlainRecord(ts) || !isPlainRecord(ts.config) || !Array.isArray(ts.enemies)) {
      throw new FrontierOfflinePersistenceError(
        errorCode,
        `Corrupt colony.threatState for ${worldId}`,
        'El estado de amenazas de la colonia está corrupto.'
      );
    }
    const validPhases = new Set<string>(['PREP', 'ACTIVE', 'DEFEATED']);
    if (typeof ts.phase !== 'string' || !validPhases.has(ts.phase)) {
      throw new FrontierOfflinePersistenceError(
        errorCode,
        `Invalid threatState.phase for ${worldId}`,
        'La fase de oleada de la colonia es inválida.'
      );
    }
    const cfg = ts.config;
    const ammoKey = cfg.turretAmmoResourceKey;
    if (ammoKey !== null && ammoKey !== 'alloy' && ammoKey !== 'minerals') {
      throw new FrontierOfflinePersistenceError(
        errorCode,
        `Invalid threatState.config.turretAmmoResourceKey for ${worldId}`,
        'Configuración de munición de torretas inválida.'
      );
    }
    const maxSimEnemies = Math.max(
      1,
      Math.min(
        32,
        Math.floor(
          assertNonNegativeFinite(
            cfg.maxSimultaneousEnemies,
            'colony.threatState.config.maxSimultaneousEnemies',
            errorCode
          )
        )
      )
    );
    if (ts.enemies.length > 32) {
      throw new FrontierOfflinePersistenceError(
        errorCode,
        `Too many enemies stored in threatState for ${worldId}`,
        'Demasiados enemigos activos guardados en la colonia.'
      );
    }
    const validArchetypes = new Set<string>(['SCOUT_DRONE', 'RAIDER_CORVETTE', 'SIEGE_CRUISER']);
    const validEnemyStates = new Set<string>(['APPROACHING', 'ATTACKING']);
    const enemies: FrontierEnemyRecord[] = [];
    for (const rawEnemy of ts.enemies) {
      if (!isPlainRecord(rawEnemy)) {
        throw new FrontierOfflinePersistenceError(
          errorCode,
          `Corrupt enemy record in threatState for ${worldId}`,
          'Un registro de enemigo está corrupto.'
        );
      }
      if (
        typeof rawEnemy.enemyId !== 'string' ||
        rawEnemy.enemyId.trim().length === 0 ||
        typeof rawEnemy.archetype !== 'string' ||
        !validArchetypes.has(rawEnemy.archetype) ||
        typeof rawEnemy.name !== 'string' ||
        rawEnemy.name.trim().length === 0 ||
        typeof rawEnemy.state !== 'string' ||
        !validEnemyStates.has(rawEnemy.state)
      ) {
        throw new FrontierOfflinePersistenceError(
          errorCode,
          `Invalid enemy fields in threatState for ${worldId}`,
          'Datos de enemigo inválidos.'
        );
      }
      if (
        typeof rawEnemy.x !== 'number' ||
        typeof rawEnemy.y !== 'number' ||
        !Number.isFinite(rawEnemy.x) ||
        !Number.isFinite(rawEnemy.y) ||
        Math.abs(rawEnemy.x) > bounds.halfExtentPx ||
        Math.abs(rawEnemy.y) > bounds.halfExtentPx
      ) {
        throw new FrontierOfflinePersistenceError(
          errorCode,
          `Enemy coordinates out of bounds for ${worldId}`,
          'Posición de enemigo fuera de los límites del mundo.'
        );
      }
      const enemyMaxHp = Math.max(
        1,
        assertNonNegativeFinite(rawEnemy.maxHp, 'enemy.maxHp', errorCode)
      );
      const enemyHp = Math.min(
        enemyMaxHp,
        assertNonNegativeFinite(rawEnemy.hp, 'enemy.hp', errorCode)
      );
      enemies.push({
        enemyId: rawEnemy.enemyId,
        archetype: rawEnemy.archetype as FrontierEnemyArchetype,
        name: rawEnemy.name.trim().slice(0, 64),
        x: rawEnemy.x,
        y: rawEnemy.y,
        hp: enemyHp,
        maxHp: enemyMaxHp,
        speedPxPerSec: Math.max(
          1,
          assertNonNegativeFinite(rawEnemy.speedPxPerSec, 'enemy.speedPxPerSec', errorCode)
        ),
        attackDamage: Math.max(
          1,
          assertNonNegativeFinite(rawEnemy.attackDamage, 'enemy.attackDamage', errorCode)
        ),
        attackRangePx: Math.max(
          10,
          assertNonNegativeFinite(rawEnemy.attackRangePx, 'enemy.attackRangePx', errorCode)
        ),
        attackCooldownMs: Math.max(
          250,
          assertNonNegativeFinite(rawEnemy.attackCooldownMs, 'enemy.attackCooldownMs', errorCode)
        ),
        attackCooldownRemainingMs: assertNonNegativeFinite(
          rawEnemy.attackCooldownRemainingMs,
          'enemy.attackCooldownRemainingMs',
          errorCode
        ),
        targetStructureId:
          typeof rawEnemy.targetStructureId === 'string' && rawEnemy.targetStructureId.length > 0
            ? rawEnemy.targetStructureId
            : null,
        state: rawEnemy.state as FrontierEnemyState,
        waveNumber: Math.max(
          1,
          Math.floor(assertNonNegativeFinite(rawEnemy.waveNumber, 'enemy.waveNumber', errorCode))
        ),
        spawnedAtSimMs: assertNonNegativeFinite(
          rawEnemy.spawnedAtSimMs,
          'enemy.spawnedAtSimMs',
          errorCode
        ),
      });
    }

    threatState = {
      phase: ts.phase as FrontierWavePhase,
      waveNumber: Math.floor(
        assertNonNegativeFinite(ts.waveNumber, 'colony.threatState.waveNumber', errorCode)
      ),
      nextWaveAtSimMs: assertNonNegativeFinite(
        ts.nextWaveAtSimMs,
        'colony.threatState.nextWaveAtSimMs',
        errorCode
      ),
      activeWaveStartedAtSimMs:
        ts.activeWaveStartedAtSimMs === null || ts.activeWaveStartedAtSimMs === undefined
          ? null
          : assertNonNegativeFinite(
              ts.activeWaveStartedAtSimMs,
              'colony.threatState.activeWaveStartedAtSimMs',
              errorCode
            ),
      remainingToSpawnInWave: Math.floor(
        assertNonNegativeFinite(
          ts.remainingToSpawnInWave,
          'colony.threatState.remainingToSpawnInWave',
          errorCode
        )
      ),
      spawnCooldownRemainingMs: assertNonNegativeFinite(
        ts.spawnCooldownRemainingMs,
        'colony.threatState.spawnCooldownRemainingMs',
        errorCode
      ),
      totalEnemiesDefeated: Math.floor(
        assertNonNegativeFinite(
          ts.totalEnemiesDefeated,
          'colony.threatState.totalEnemiesDefeated',
          errorCode
        )
      ),
      totalStructuresLost: Math.floor(
        assertNonNegativeFinite(
          ts.totalStructuresLost,
          'colony.threatState.totalStructuresLost',
          errorCode
        )
      ),
      totalRepairsCompleted: Math.floor(
        assertNonNegativeFinite(
          ts.totalRepairsCompleted,
          'colony.threatState.totalRepairsCompleted',
          errorCode
        )
      ),
      defeatTriggered: Boolean(ts.defeatTriggered),
      defeatAtSimMs:
        ts.defeatAtSimMs === null || ts.defeatAtSimMs === undefined
          ? null
          : assertNonNegativeFinite(ts.defeatAtSimMs, 'colony.threatState.defeatAtSimMs', errorCode),
      enemyCounter: Math.floor(
        assertNonNegativeFinite(ts.enemyCounter, 'colony.threatState.enemyCounter', errorCode)
      ),
      enemies,
      config: {
        enabled: Boolean(cfg.enabled),
        prepDurationMs: assertNonNegativeFinite(
          cfg.prepDurationMs,
          'colony.threatState.config.prepDurationMs',
          errorCode
        ),
        waveIntervalMs: Math.max(
          1000,
          assertNonNegativeFinite(
            cfg.waveIntervalMs,
            'colony.threatState.config.waveIntervalMs',
            errorCode
          )
        ),
        maxSimultaneousEnemies: maxSimEnemies,
        baseWaveEnemyCount: Math.max(
          1,
          Math.floor(
            assertNonNegativeFinite(
              cfg.baseWaveEnemyCount,
              'colony.threatState.config.baseWaveEnemyCount',
              errorCode
            )
          )
        ),
        enemiesPerWaveIncrement: Math.floor(
          assertNonNegativeFinite(
            cfg.enemiesPerWaveIncrement,
            'colony.threatState.config.enemiesPerWaveIncrement',
            errorCode
          )
        ),
        maxEnemiesPerWave: Math.max(
          1,
          Math.min(
            32,
            Math.floor(
              assertNonNegativeFinite(
                cfg.maxEnemiesPerWave,
                'colony.threatState.config.maxEnemiesPerWave',
                errorCode
              )
            )
          )
        ),
        spawnMinRadiusPx: Math.max(
          200,
          assertNonNegativeFinite(
            cfg.spawnMinRadiusPx,
            'colony.threatState.config.spawnMinRadiusPx',
            errorCode
          )
        ),
        spawnMaxRadiusPx: Math.max(
          250,
          assertNonNegativeFinite(
            cfg.spawnMaxRadiusPx,
            'colony.threatState.config.spawnMaxRadiusPx',
            errorCode
          )
        ),
        turretEnergyPerShot: assertNonNegativeFinite(
          cfg.turretEnergyPerShot,
          'colony.threatState.config.turretEnergyPerShot',
          errorCode
        ),
        turretAmmoResourceKey: ammoKey as FrontierTurretAmmoResourceKey,
        turretAmmoCostPerShot: assertNonNegativeFinite(
          cfg.turretAmmoCostPerShot,
          'colony.threatState.config.turretAmmoCostPerShot',
          errorCode
        ),
        defeatOnCoreZero: Boolean(cfg.defeatOnCoreZero),
      },
      offlinePolicy: 'PAUSED_WHILE_OFFLINE',
    };
  }

  const colony: FrontierColonyState = {
    colonyName,
    corePosition: { x: coreX, y: coreY },
    coreChunkKey,
    coreHp: assertNonNegativeFinite(raw.colony.coreHp, 'colony.coreHp', errorCode),
    coreMaxHp: Math.max(1, assertNonNegativeFinite(raw.colony.coreMaxHp, 'colony.coreMaxHp', errorCode)),
    coreShield: assertNonNegativeFinite(raw.colony.coreShield, 'colony.coreShield', errorCode),
    coreMaxShield: assertNonNegativeFinite(raw.colony.coreMaxShield, 'colony.coreMaxShield', errorCode),
    coreLevel: Math.max(
      1,
      Math.floor(assertNonNegativeFinite(raw.colony.coreLevel, 'colony.coreLevel', errorCode))
    ),
    powerCapacity: assertNonNegativeFinite(raw.colony.powerCapacity, 'colony.powerCapacity', errorCode),
    powerUsed: assertNonNegativeFinite(raw.colony.powerUsed, 'colony.powerUsed', errorCode),
    status: colonyStatus,
    energyGrid,
    threatState,
  };

  // Resources validation
  if (!isPlainRecord(raw.resources)) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Corrupt resources for ${worldId}`,
      'El inventario de recursos del mundo está corrupto.'
    );
  }
  let customResources: Record<string, number> | undefined;
  if (raw.resources.custom !== undefined) {
    if (!isPlainRecord(raw.resources.custom)) {
      throw new FrontierOfflinePersistenceError(
        errorCode,
        `Corrupt custom resources for ${worldId}`,
        'Los recursos personalizados están corruptos.'
      );
    }
    customResources = {};
    for (const [rk, rv] of Object.entries(raw.resources.custom)) {
      if (rk.trim().length === 0) {
        throw new FrontierOfflinePersistenceError(
          errorCode,
          `Empty custom resource key for ${worldId}`,
          'Clave de recurso personalizada inválida.'
        );
      }
      customResources[rk] = assertNonNegativeFinite(rv, `resources.custom.${rk}`, errorCode);
    }
  }
  const resources: FrontierResourcesState = {
    alloy: assertNonNegativeFinite(raw.resources.alloy, 'resources.alloy', errorCode),
    energy: assertNonNegativeFinite(raw.resources.energy, 'resources.energy', errorCode),
    crystal: assertNonNegativeFinite(raw.resources.crystal, 'resources.crystal', errorCode),
    minerals: assertNonNegativeFinite(raw.resources.minerals, 'resources.minerals', errorCode),
    biomass: assertNonNegativeFinite(raw.resources.biomass, 'resources.biomass', errorCode),
    custom: customResources,
  };

  // Structures validation
  if (!isPlainRecord(raw.structures)) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Corrupt structures map for ${worldId}`,
      'El registro de estructuras construidas está corrupto.'
    );
  }
  const structureEntries = Object.entries(raw.structures);
  if (structureEntries.length > FRONTIER_OFFLINE_LIMITS.MAX_STRUCTURES_PER_WORLD) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Too many structures in ${worldId}`,
      'El mundo supera el límite máximo de estructuras.'
    );
  }
  const structures: Record<string, FrontierStructureRecord> = {};
  for (const [id, stRaw] of structureEntries) {
    if (!isPlainRecord(stRaw)) {
      throw new FrontierOfflinePersistenceError(
        errorCode,
        `Corrupt structure "${id}" in ${worldId}`,
        'Una estructura guardada está corrupta.'
      );
    }
    if (
      typeof stRaw.structureId !== 'string' ||
      stRaw.structureId !== id ||
      typeof stRaw.kind !== 'string' ||
      !VALID_STRUCTURE_KINDS.has(stRaw.kind) ||
      typeof stRaw.name !== 'string' ||
      stRaw.name.trim().length === 0 ||
      typeof stRaw.chunkKey !== 'string'
    ) {
      throw new FrontierOfflinePersistenceError(
        errorCode,
        `Invalid structure fields for "${id}" in ${worldId}`,
        'Datos de estructura inválidos o corruptos.'
      );
    }
    const coord = parseChunkKeyStrict(stRaw.chunkKey);
    if (
      stRaw.cx !== coord.cx ||
      stRaw.cy !== coord.cy ||
      !isChunkWithinOfflineBounds(coord.cx, coord.cy, bounds) ||
      typeof stRaw.localX !== 'number' ||
      typeof stRaw.localY !== 'number' ||
      !isValidLocalChunkOffset(stRaw.localX, coord.cx, bounds) ||
      !isValidLocalChunkOffset(stRaw.localY, coord.cy, bounds)
    ) {
      throw new FrontierOfflinePersistenceError(
        errorCode,
        `Invalid structure coordinates for "${id}" in ${worldId}`,
        'Coordenadas de estructura fuera de límites.'
      );
    }
    const kind = stRaw.kind as FrontierStructureKind;
    const chunkSize = FRONTIER_OFFLINE_LIMITS.CHUNK_SIZE_PX;
    const derivedWorldX = Math.round((coord.cx * chunkSize - chunkSize / 2 + stRaw.localX) * 100) / 100;
    const derivedWorldY = Math.round((coord.cy * chunkSize - chunkSize / 2 + stRaw.localY) * 100) / 100;

    let rotationDeg: 0 | 90 | 180 | 270 | undefined;
    if (stRaw.rotationDeg !== undefined) {
      if (
        stRaw.rotationDeg !== 0 &&
        stRaw.rotationDeg !== 90 &&
        stRaw.rotationDeg !== 180 &&
        stRaw.rotationDeg !== 270
      ) {
        throw new FrontierOfflinePersistenceError(
          errorCode,
          `Invalid structure rotationDeg "${String(stRaw.rotationDeg)}" for "${id}" in ${worldId}`,
          'Rotación de estructura corrupta.'
        );
      }
      rotationDeg = stRaw.rotationDeg;
    }

    let category: FrontierStructureCategory | undefined;
    if (stRaw.category !== undefined) {
      if (typeof stRaw.category !== 'string' || !VALID_STRUCTURE_CATEGORIES.has(stRaw.category)) {
        throw new FrontierOfflinePersistenceError(
          errorCode,
          `Invalid structure category "${String(stRaw.category)}" for "${id}" in ${worldId}`,
          'Categoría de estructura corrupta.'
        );
      }
      category = stRaw.category as FrontierStructureCategory;
    }

    let layer: FrontierStructureLayer | undefined;
    if (stRaw.layer !== undefined) {
      if (typeof stRaw.layer !== 'string' || !VALID_STRUCTURE_LAYERS.has(stRaw.layer)) {
        throw new FrontierOfflinePersistenceError(
          errorCode,
          `Invalid structure layer "${String(stRaw.layer)}" for "${id}" in ${worldId}`,
          'Capa de estructura corrupta.'
        );
      }
      layer = stRaw.layer as FrontierStructureLayer;
    }

    let buildState: FrontierStructureBuildState | undefined;
    if (stRaw.buildState !== undefined) {
      if (
        typeof stRaw.buildState !== 'string' ||
        !VALID_STRUCTURE_BUILD_STATES.has(stRaw.buildState)
      ) {
        throw new FrontierOfflinePersistenceError(
          errorCode,
          `Invalid structure buildState "${String(stRaw.buildState)}" for "${id}" in ${worldId}`,
          'Estado de construcción corrupto.'
        );
      }
      buildState = stRaw.buildState as FrontierStructureBuildState;
    }

    let footprintCells: { width: number; height: number } | undefined;
    if (stRaw.footprintCells !== undefined) {
      if (
        !isPlainRecord(stRaw.footprintCells) ||
        typeof stRaw.footprintCells.width !== 'number' ||
        typeof stRaw.footprintCells.height !== 'number' ||
        !Number.isInteger(stRaw.footprintCells.width) ||
        !Number.isInteger(stRaw.footprintCells.height) ||
        stRaw.footprintCells.width < 1 ||
        stRaw.footprintCells.height < 1 ||
        stRaw.footprintCells.width > 8 ||
        stRaw.footprintCells.height > 8
      ) {
        throw new FrontierOfflinePersistenceError(
          errorCode,
          `Invalid structure footprintCells for "${id}" in ${worldId}`,
          'Dimensiones de estructura corruptas.'
        );
      }
      footprintCells = {
        width: stRaw.footprintCells.width,
        height: stRaw.footprintCells.height,
      };
    }

    let gridX: number | undefined;
    let gridY: number | undefined;
    if (stRaw.gridX !== undefined || stRaw.gridY !== undefined) {
      if (
        typeof stRaw.gridX !== 'number' ||
        typeof stRaw.gridY !== 'number' ||
        !Number.isInteger(stRaw.gridX) ||
        !Number.isInteger(stRaw.gridY)
      ) {
        throw new FrontierOfflinePersistenceError(
          errorCode,
          `Invalid structure grid coords for "${id}" in ${worldId}`,
          'Coordenadas de cuadrícula de estructura corruptas.'
        );
      }
      gridX = stRaw.gridX;
      gridY = stRaw.gridY;
    }

    let worldX: number | undefined;
    let worldY: number | undefined;
    if (stRaw.worldX !== undefined || stRaw.worldY !== undefined) {
      if (
        typeof stRaw.worldX !== 'number' ||
        typeof stRaw.worldY !== 'number' ||
        !Number.isFinite(stRaw.worldX) ||
        !Number.isFinite(stRaw.worldY)
      ) {
        throw new FrontierOfflinePersistenceError(
          errorCode,
          `Invalid structure world coords for "${id}" in ${worldId}`,
          'Posición de mundo de estructura corrupta.'
        );
      }
      worldX = stRaw.worldX;
      worldY = stRaw.worldY;
    } else {
      worldX = derivedWorldX;
      worldY = derivedWorldY;
    }

    let linkedCoreId: string | null | undefined;
    if (stRaw.linkedCoreId !== undefined) {
      if (stRaw.linkedCoreId !== null && typeof stRaw.linkedCoreId !== 'string') {
        throw new FrontierOfflinePersistenceError(
          errorCode,
          `Invalid structure linkedCoreId for "${id}" in ${worldId}`,
          'Vínculo de estructura con el núcleo corrupto.'
        );
      }
      linkedCoreId = stRaw.linkedCoreId;
    }

    let costPaid:
      | Partial<Pick<FrontierResourcesState, 'alloy' | 'energy' | 'crystal' | 'minerals' | 'biomass'>>
      | undefined;
    if (stRaw.costPaid !== undefined) {
      if (!isPlainRecord(stRaw.costPaid)) {
        throw new FrontierOfflinePersistenceError(
          errorCode,
          `Invalid structure costPaid for "${id}" in ${worldId}`,
          'Coste de estructura corrupto.'
        );
      }
      costPaid = {};
      for (const rk of ['alloy', 'energy', 'crystal', 'minerals', 'biomass'] as const) {
        if (stRaw.costPaid[rk] !== undefined) {
          costPaid[rk] = assertNonNegativeFinite(
            stRaw.costPaid[rk],
            `structure.${id}.costPaid.${rk}`,
            errorCode
          );
        }
      }
    }

    let operationalState: FrontierStructureOperationalState | undefined;
    if (stRaw.operationalState !== undefined) {
      if (
        typeof stRaw.operationalState !== 'string' ||
        !VALID_STRUCTURE_OPERATIONAL_STATES.has(stRaw.operationalState)
      ) {
        throw new FrontierOfflinePersistenceError(
          errorCode,
          `Invalid structure operationalState "${String(stRaw.operationalState)}" for "${id}" in ${worldId}`,
          'Estado operativo de estructura corrupto.'
        );
      }
      operationalState = stRaw.operationalState as FrontierStructureOperationalState;
    }

    let storage: FrontierStructureStorageState | undefined;
    if (stRaw.storage !== undefined) {
      if (!isPlainRecord(stRaw.storage) || !isPlainRecord(stRaw.storage.items)) {
        throw new FrontierOfflinePersistenceError(
          errorCode,
          `Invalid structure storage for "${id}" in ${worldId}`,
          'El inventario del almacén está corrupto.'
        );
      }
      const capacity = Math.max(
        1,
        Math.floor(
          assertNonNegativeFinite(stRaw.storage.capacity, `structure.${id}.storage.capacity`, errorCode)
        )
      );
      const items: Record<string, number> = {};
      let usedTotal = 0;
      for (const [ik, iv] of Object.entries(stRaw.storage.items)) {
        if (ik.trim().length === 0) {
          throw new FrontierOfflinePersistenceError(
            errorCode,
            `Empty storage item key in "${id}"`,
            'Clave de material almacenado inválida.'
          );
        }
        const amt = assertNonNegativeFinite(iv, `structure.${id}.storage.items.${ik}`, errorCode);
        if (amt > 0) {
          items[ik] = amt;
          usedTotal += amt;
        }
      }
      if (usedTotal > capacity + 0.01) {
        throw new FrontierOfflinePersistenceError(
          errorCode,
          `Storage depot "${id}" used (${usedTotal}) exceeds capacity (${capacity})`,
          'Un almacén guardado excede su capacidad máxima.'
        );
      }
      storage = { capacity, items };
    }

    let workstation: FrontierStructureWorkstationState | undefined;
    if (stRaw.workstation !== undefined) {
      if (!isPlainRecord(stRaw.workstation)) {
        throw new FrontierOfflinePersistenceError(
          errorCode,
          `Invalid structure workstation state for "${id}" in ${worldId}`,
          'El estado de la estación de trabajo está corrupto.'
        );
      }
      const totalCrafted = Math.floor(
        assertNonNegativeFinite(
          stRaw.workstation.totalCrafted,
          `structure.${id}.workstation.totalCrafted`,
          errorCode
        )
      );
      const lastCraftedRecipeId =
        stRaw.workstation.lastCraftedRecipeId !== undefined
          ? typeof stRaw.workstation.lastCraftedRecipeId === 'string'
            ? stRaw.workstation.lastCraftedRecipeId
            : (() => {
                throw new FrontierOfflinePersistenceError(
                  errorCode,
                  `Invalid workstation lastCraftedRecipeId for "${id}"`,
                  'Registro de fabricación corrupto.'
                );
              })()
          : undefined;
      const lastCraftedAtMs =
        stRaw.workstation.lastCraftedAtMs !== undefined
          ? assertNonNegativeFinite(
              stRaw.workstation.lastCraftedAtMs,
              `structure.${id}.workstation.lastCraftedAtMs`,
              errorCode
            )
          : undefined;
      workstation = { totalCrafted, lastCraftedRecipeId, lastCraftedAtMs };
    }

    let placementMode: FrontierStructurePlacementMode | undefined;
    if (stRaw.placementMode !== undefined) {
      if (
        typeof stRaw.placementMode !== 'string' ||
        !VALID_STRUCTURE_PLACEMENT_MODES.has(stRaw.placementMode)
      ) {
        throw new FrontierOfflinePersistenceError(
          errorCode,
          `Invalid structure.${id}.placementMode in ${worldId}`,
          'Modo de colocación de estructura inválido.'
        );
      }
      placementMode = stRaw.placementMode as FrontierStructurePlacementMode;
    }

    let edgeSide: FrontierWallEdgeSide | undefined;
    if (stRaw.edgeSide !== undefined) {
      if (typeof stRaw.edgeSide !== 'string' || !VALID_WALL_EDGE_SIDES.has(stRaw.edgeSide)) {
        throw new FrontierOfflinePersistenceError(
          errorCode,
          `Invalid structure.${id}.edgeSide in ${worldId}`,
          'Orientación de borde de muro inválida.'
        );
      }
      edgeSide = stRaw.edgeSide as FrontierWallEdgeSide;
    }

    let edgeKey: string | undefined;
    if (stRaw.edgeKey !== undefined) {
      if (
        typeof stRaw.edgeKey !== 'string' ||
        stRaw.edgeKey.trim().length === 0 ||
        stRaw.edgeKey.length > 64
      ) {
        throw new FrontierOfflinePersistenceError(
          errorCode,
          `Invalid structure.${id}.edgeKey in ${worldId}`,
          'Clave de borde de estructura inválida.'
        );
      }
      edgeKey = stRaw.edgeKey.trim();
    }

    let doorState: FrontierDoorState | undefined;
    if (stRaw.doorState !== undefined) {
      if (typeof stRaw.doorState !== 'string' || !VALID_DOOR_STATES.has(stRaw.doorState)) {
        throw new FrontierOfflinePersistenceError(
          errorCode,
          `Invalid structure.${id}.doorState in ${worldId}`,
          'Estado de compuerta inválido.'
        );
      }
      doorState = stRaw.doorState as FrontierDoorState;
    }

    let armor: number | undefined;
    if (stRaw.armor !== undefined) {
      armor = assertNonNegativeFinite(stRaw.armor, `structure.${id}.armor`, errorCode);
    }

    let lastRepairedAtMs: number | undefined;
    if (stRaw.lastRepairedAtMs !== undefined) {
      lastRepairedAtMs = assertNonNegativeFinite(
        stRaw.lastRepairedAtMs,
        `structure.${id}.lastRepairedAtMs`,
        errorCode
      );
    }

    let turret: FrontierStructureTurretState | undefined;
    if (stRaw.turret !== undefined) {
      if (!isPlainRecord(stRaw.turret)) {
        throw new FrontierOfflinePersistenceError(
          errorCode,
          `Invalid structure turret state for "${id}" in ${worldId}`,
          'Estado de torreta corrupto.'
        );
      }
      const validReasons = new Set<string>([
        'NO_POWER',
        'DISCONNECTED',
        'DAMAGED',
        'NO_AMMO',
        'NO_ENERGY',
        'NO_TARGET',
      ]);
      const blockReason =
        stRaw.turret.lastShotBlockReason === null || stRaw.turret.lastShotBlockReason === undefined
          ? null
          : typeof stRaw.turret.lastShotBlockReason === 'string' &&
              validReasons.has(stRaw.turret.lastShotBlockReason)
            ? (stRaw.turret.lastShotBlockReason as FrontierTurretBlockReason)
            : null;
      turret = {
        cooldownRemainingMs: assertNonNegativeFinite(
          stRaw.turret.cooldownRemainingMs,
          `structure.${id}.turret.cooldownRemainingMs`,
          errorCode
        ),
        lastFiredSimMs:
          stRaw.turret.lastFiredSimMs === null || stRaw.turret.lastFiredSimMs === undefined
            ? null
            : assertNonNegativeFinite(
                stRaw.turret.lastFiredSimMs,
                `structure.${id}.turret.lastFiredSimMs`,
                errorCode
              ),
        totalShotsFired: Math.floor(
          assertNonNegativeFinite(
            stRaw.turret.totalShotsFired,
            `structure.${id}.turret.totalShotsFired`,
            errorCode
          )
        ),
        totalKills: Math.floor(
          assertNonNegativeFinite(
            stRaw.turret.totalKills,
            `structure.${id}.turret.totalKills`,
            errorCode
          )
        ),
        currentTargetEnemyId:
          typeof stRaw.turret.currentTargetEnemyId === 'string' &&
          stRaw.turret.currentTargetEnemyId.length > 0
            ? stRaw.turret.currentTargetEnemyId
            : null,
        lastShotBlockReason: blockReason,
      };
    }

    structures[id] = {
      structureId: id,
      kind,
      name: stRaw.name.trim().slice(0, 64),
      chunkKey: stRaw.chunkKey,
      cx: coord.cx,
      cy: coord.cy,
      localX: stRaw.localX,
      localY: stRaw.localY,
      hp: assertNonNegativeFinite(stRaw.hp, `structure.${id}.hp`, errorCode),
      maxHp: Math.max(1, assertNonNegativeFinite(stRaw.maxHp, `structure.${id}.maxHp`, errorCode)),
      level: Math.max(1, Math.floor(assertNonNegativeFinite(stRaw.level, `structure.${id}.level`, errorCode))),
      builtAtMs: assertNonNegativeFinite(stRaw.builtAtMs, `structure.${id}.builtAtMs`, errorCode),
      updatedAtMs: assertNonNegativeFinite(stRaw.updatedAtMs, `structure.${id}.updatedAtMs`, errorCode),
      category,
      layer,
      rotationDeg,
      footprintCells,
      gridX,
      gridY,
      worldX,
      worldY,
      buildState,
      linkedCoreId,
      costPaid,
      operationalState,
      storage,
      workstation,
      placementMode,
      edgeSide,
      edgeKey,
      doorState,
      armor,
      lastRepairedAtMs,
      turret,
    };
  }

  // Discovered chunk keys validation
  if (!Array.isArray(raw.discoveredChunkKeys)) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Corrupt discoveredChunkKeys for ${worldId}`,
      'La lista de chunks descubiertos está corrupta.'
    );
  }
  if (raw.discoveredChunkKeys.length > FRONTIER_OFFLINE_LIMITS.MAX_DISCOVERED_CHUNKS) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `discoveredChunkKeys exceeds max limit for ${worldId}`,
      'Demasiados chunks descubiertos registrados.'
    );
  }
  const discoveredSet = new Set<string>();
  for (const ck of raw.discoveredChunkKeys) {
    const coord = parseChunkKeyStrict(ck as string);
    if (!isChunkWithinOfflineBounds(coord.cx, coord.cy, bounds)) {
      throw new FrontierOfflinePersistenceError(
        errorCode,
        `Discovered chunk "${String(ck)}" out of bounds in ${worldId}`,
        'Un chunk descubierto está fuera de los límites del mundo.'
      );
    }
    discoveredSet.add(formatChunkKey(coord.cx, coord.cy));
  }

  const modifiedChunkCount = Math.floor(
    assertNonNegativeFinite(raw.modifiedChunkCount, 'modifiedChunkCount', errorCode)
  );

  // Player state validation
  if (!isPlainRecord(raw.playerState)) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Corrupt playerState for ${worldId}`,
      'El estado guardado del piloto está corrupto.'
    );
  }
  const px = raw.playerState.x;
  const py = raw.playerState.y;
  if (
    typeof px !== 'number' ||
    typeof py !== 'number' ||
    !Number.isFinite(px) ||
    !Number.isFinite(py) ||
    Math.abs(px) > bounds.halfExtentPx ||
    Math.abs(py) > bounds.halfExtentPx
  ) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Corrupt player position in ${worldId}`,
      'La posición guardada del piloto está fuera de límites.'
    );
  }
  const pChunk = parseChunkKeyStrict(raw.playerState.currentChunkKey as string);
  if (!isChunkWithinOfflineBounds(pChunk.cx, pChunk.cy, bounds)) {
    throw new FrontierOfflinePersistenceError(
      errorCode,
      `Player currentChunkKey out of bounds in ${worldId}`,
      'El chunk actual del piloto está fuera de límites.'
    );
  }
  const playerState: FrontierOfflinePlayerState = {
    x: px,
    y: py,
    currentChunkKey: formatChunkKey(pChunk.cx, pChunk.cy),
    hp: assertNonNegativeFinite(raw.playerState.hp, 'playerState.hp', errorCode),
    maxHp: Math.max(1, assertNonNegativeFinite(raw.playerState.maxHp, 'playerState.maxHp', errorCode)),
  };

  // Optional Stage 6 progression validation (backwards-compatible when undefined on Stage 1-5 worlds)
  let progression: FrontierColonyProgressionState | undefined;
  if (raw.progression !== undefined) {
    const p = raw.progression;
    if (
      !isPlainRecord(p) ||
      p.progressionVersion !== 1 ||
      !isPlainRecord(p.missions) ||
      !isPlainRecord(p.stats) ||
      !Array.isArray(p.trackedMissionIds) ||
      !Array.isArray(p.unlockedBlueprintIds) ||
      !Array.isArray(p.unlockedRecipeIds) ||
      !Array.isArray(p.unlockedPerkIds) ||
      !Array.isArray(p.claimedRewardIds) ||
      !Array.isArray(p.processedEventKeys)
    ) {
      throw new FrontierOfflinePersistenceError(
        errorCode,
        `Corrupt progression state for ${worldId}`,
        'El estado de progresión y misiones del mundo está corrupto.'
      );
    }

    const colonyRank = Math.floor(
      assertNonNegativeFinite(p.colonyRank, 'progression.colonyRank', errorCode)
    );
    if (colonyRank < 1 || colonyRank > 5) {
      throw new FrontierOfflinePersistenceError(
        errorCode,
        `Invalid progression.colonyRank (${String(p.colonyRank)}) for ${worldId}`,
        'El rango de colonia guardado es inválido.'
      );
    }

    const validateStringIdList = (
      arr: unknown[],
      fieldName: string,
      maxLen: number
    ): string[] => {
      if (arr.length > maxLen) {
        throw new FrontierOfflinePersistenceError(
          errorCode,
          `${fieldName} exceeds max length (${maxLen}) in ${worldId}`,
          'Los datos de progresión superan el tamaño máximo permitido.'
        );
      }
      const dedup = new Set<string>();
      for (const item of arr) {
        if (typeof item !== 'string' || item.trim().length === 0 || item.length > 96) {
          throw new FrontierOfflinePersistenceError(
            errorCode,
            `Invalid entry in ${fieldName} for ${worldId}`,
            'Registro de progresión inválido.'
          );
        }
        dedup.add(item.trim());
      }
      return Array.from(dedup);
    };

    const trackedMissionIds = validateStringIdList(
      p.trackedMissionIds,
      'progression.trackedMissionIds',
      8
    ).slice(0, 3);
    const unlockedBlueprintIds = validateStringIdList(
      p.unlockedBlueprintIds,
      'progression.unlockedBlueprintIds',
      64
    ).sort();
    const unlockedRecipeIds = validateStringIdList(
      p.unlockedRecipeIds,
      'progression.unlockedRecipeIds',
      64
    ).sort();
    const unlockedPerkIds = validateStringIdList(
      p.unlockedPerkIds,
      'progression.unlockedPerkIds',
      64
    ).sort();
    const claimedRewardIds = validateStringIdList(
      p.claimedRewardIds,
      'progression.claimedRewardIds',
      256
    ).sort();
    const processedEventKeys = validateStringIdList(
      p.processedEventKeys,
      'progression.processedEventKeys',
      512
    );

    const missionEntries = Object.entries(p.missions);
    if (missionEntries.length > 128) {
      throw new FrontierOfflinePersistenceError(
        errorCode,
        `Too many missions stored in ${worldId}`,
        'Demasiadas misiones guardadas en el mundo.'
      );
    }
    const missions: Record<string, FrontierMissionProgressRecord> = {};
    for (const [mid, mRaw] of missionEntries) {
      if (
        !isPlainRecord(mRaw) ||
        typeof mRaw.missionId !== 'string' ||
        mRaw.missionId !== mid ||
        typeof mRaw.status !== 'string' ||
        !VALID_MISSION_STATUSES.has(mRaw.status) ||
        !isPlainRecord(mRaw.objectiveProgress)
      ) {
        throw new FrontierOfflinePersistenceError(
          errorCode,
          `Corrupt mission record "${mid}" in ${worldId}`,
          'Un registro de misión guardado está corrupto.'
        );
      }
      const objectiveProgress: Record<string, number> = {};
      for (const [oid, oval] of Object.entries(mRaw.objectiveProgress)) {
        if (oid.trim().length === 0 || oid.length > 96) {
          throw new FrontierOfflinePersistenceError(
            errorCode,
            `Invalid objective key in mission "${mid}"`,
            'Clave de objetivo de misión corrupta.'
          );
        }
        objectiveProgress[oid] = assertNonNegativeFinite(
          oval,
          `progression.missions.${mid}.objectiveProgress.${oid}`,
          errorCode
        );
      }
      const optionalNonNeg = (val: unknown, label: string): number | null => {
        if (val === null || val === undefined) return null;
        return assertNonNegativeFinite(val, label, errorCode);
      };
      missions[mid] = {
        missionId: mid,
        status: mRaw.status as FrontierMissionStatus,
        objectiveProgress,
        acceptedAtSimMs: optionalNonNeg(
          mRaw.acceptedAtSimMs,
          `progression.missions.${mid}.acceptedAtSimMs`
        ),
        completedAtSimMs: optionalNonNeg(
          mRaw.completedAtSimMs,
          `progression.missions.${mid}.completedAtSimMs`
        ),
        claimedAtSimMs: optionalNonNeg(
          mRaw.claimedAtSimMs,
          `progression.missions.${mid}.claimedAtSimMs`
        ),
      };
    }

    const st = p.stats;
    if (
      !Array.isArray(st.discoveredBiomes) ||
      !isPlainRecord(st.totalResourcesMined) ||
      !isPlainRecord(st.totalStructuresBuiltByKind) ||
      !isPlainRecord(st.totalRecipesCraftedById) ||
      !Array.isArray(st.clearedWaveNumbers)
    ) {
      throw new FrontierOfflinePersistenceError(
        errorCode,
        `Corrupt progression.stats in ${worldId}`,
        'Las estadísticas de progresión están corruptas.'
      );
    }

    const biomeSet = new Set<OfflineBiomeId>();
    for (const b of st.discoveredBiomes) {
      if (typeof b !== 'string' || !VALID_OFFLINE_BIOME_IDS.has(b)) {
        throw new FrontierOfflinePersistenceError(
          errorCode,
          `Invalid biome "${String(b)}" in progression.stats.discoveredBiomes`,
          'Bioma registrado en progresión inválido.'
        );
      }
      biomeSet.add(b as OfflineBiomeId);
    }

    const validateCounterMap = (
      mapRaw: Record<string, unknown>,
      fieldName: string
    ): Record<string, number> => {
      const out: Record<string, number> = {};
      const entries = Object.entries(mapRaw);
      if (entries.length > 128) {
        throw new FrontierOfflinePersistenceError(
          errorCode,
          `${fieldName} exceeds max entries in ${worldId}`,
          'Contadores de progresión exceden el límite.'
        );
      }
      for (const [k, v] of entries) {
        if (k.trim().length === 0 || k.length > 96) {
          throw new FrontierOfflinePersistenceError(
            errorCode,
            `Invalid key in ${fieldName}`,
            'Clave de contador de progresión inválida.'
          );
        }
        out[k] = Math.floor(assertNonNegativeFinite(v, `${fieldName}.${k}`, errorCode));
      }
      return out;
    };

    const waveNumSet = new Set<number>();
    if (st.clearedWaveNumbers.length > 512) {
      throw new FrontierOfflinePersistenceError(
        errorCode,
        `clearedWaveNumbers exceeds max limit in ${worldId}`,
        'Historial de oleadas superadas corrupto.'
      );
    }
    for (const wn of st.clearedWaveNumbers) {
      const parsed = assertNonNegativeFinite(wn, 'progression.stats.clearedWaveNumbers', errorCode);
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new FrontierOfflinePersistenceError(
          errorCode,
          `Invalid clearedWaveNumber "${String(wn)}" in ${worldId}`,
          'Número de oleada superada inválido.'
        );
      }
      waveNumSet.add(parsed);
    }
    const clearedWaveNumbers = Array.from(waveNumSet).sort((a, b) => a - b);

    progression = {
      progressionVersion: 1,
      colonyRank,
      trackedMissionIds,
      missions,
      unlockedBlueprintIds,
      unlockedRecipeIds,
      unlockedPerkIds,
      claimedRewardIds,
      processedEventKeys,
      stats: {
        totalChunksDiscovered: Math.floor(
          assertNonNegativeFinite(
            st.totalChunksDiscovered,
            'progression.stats.totalChunksDiscovered',
            errorCode
          )
        ),
        discoveredBiomes: Array.from(biomeSet).sort() as OfflineBiomeId[],
        totalResourcesMined: {
          minerals: assertNonNegativeFinite(
            st.totalResourcesMined.minerals,
            'progression.stats.totalResourcesMined.minerals',
            errorCode
          ),
          alloy: assertNonNegativeFinite(
            st.totalResourcesMined.alloy,
            'progression.stats.totalResourcesMined.alloy',
            errorCode
          ),
          crystal: assertNonNegativeFinite(
            st.totalResourcesMined.crystal,
            'progression.stats.totalResourcesMined.crystal',
            errorCode
          ),
        },
        totalAsteroidsDepleted: Math.floor(
          assertNonNegativeFinite(
            st.totalAsteroidsDepleted,
            'progression.stats.totalAsteroidsDepleted',
            errorCode
          )
        ),
        totalStructuresBuiltByKind: validateCounterMap(
          st.totalStructuresBuiltByKind,
          'progression.stats.totalStructuresBuiltByKind'
        ),
        totalRecipesCrafted: Math.floor(
          assertNonNegativeFinite(
            st.totalRecipesCrafted,
            'progression.stats.totalRecipesCrafted',
            errorCode
          )
        ),
        totalRecipesCraftedById: validateCounterMap(
          st.totalRecipesCraftedById,
          'progression.stats.totalRecipesCraftedById'
        ),
        totalEnemiesDefeated: Math.floor(
          assertNonNegativeFinite(
            st.totalEnemiesDefeated,
            'progression.stats.totalEnemiesDefeated',
            errorCode
          )
        ),
        totalWavesCleared: Math.floor(
          assertNonNegativeFinite(
            st.totalWavesCleared,
            'progression.stats.totalWavesCleared',
            errorCode
          )
        ),
        highestWaveCleared: Math.floor(
          assertNonNegativeFinite(
            st.highestWaveCleared,
            'progression.stats.highestWaveCleared',
            errorCode
          )
        ),
        clearedWaveNumbers,
        totalRepairsCompleted: Math.floor(
          assertNonNegativeFinite(
            st.totalRepairsCompleted,
            'progression.stats.totalRepairsCompleted',
            errorCode
          )
        ),
      },
      lastEvaluatedSimMs: assertNonNegativeFinite(
        p.lastEvaluatedSimMs,
        'progression.lastEvaluatedSimMs',
        errorCode
      ),
    };
  }

  return {
    worldId,
    name,
    seed: seedMaterial.canonicalSeed,
    seedHashHex: seedMaterial.seedHashHex,
    preset: raw.preset,
    generatorVersion: FRONTIER_OFFLINE_GENERATOR_VERSION,
    schemaVersion: FRONTIER_OFFLINE_WORLD_SCHEMA_VERSION,
    worldRevision: raw.worldRevision,
    createdAtMs,
    updatedAtMs,
    lastPlayedAtMs,
    colony,
    resources,
    structures,
    discoveredChunkKeys: Array.from(discoveredSet).sort(),
    modifiedChunkCount,
    playerState,
    progression,
  };
}

export function toOfflineWorldSummary(
  world: FrontierOfflineWorldDocument
): FrontierOfflineWorldSummary {
  let completedMissionCount = 0;
  if (world.progression) {
    for (const m of Object.values(world.progression.missions)) {
      if (m.status === 'COMPLETED' || m.status === 'CLAIMED') {
        completedMissionCount += 1;
      }
    }
  }
  return {
    worldId: world.worldId,
    name: world.name,
    seed: world.seed,
    preset: world.preset,
    worldRevision: world.worldRevision,
    createdAtMs: world.createdAtMs,
    updatedAtMs: world.updatedAtMs,
    lastPlayedAtMs: world.lastPlayedAtMs,
    colonyName: world.colony.colonyName,
    colonyLevel: world.colony.coreLevel,
    colonyStatus: world.colony.status,
    structureCount: Object.keys(world.structures).length,
    discoveredChunkCount: world.discoveredChunkKeys.length,
    modifiedChunkCount: world.modifiedChunkCount,
    completedMissionCount,
    resources: {
      ...world.resources,
      custom: world.resources.custom ? { ...world.resources.custom } : undefined,
    },
  };
}

export function createInitialOfflineWorldDocument(
  input: CreateOfflineWorldInput,
  nowMs: number
): FrontierOfflineWorldDocument {
  const worldId = input.worldId
    ? assertValidOfflineWorldId(input.worldId)
    : generateOfflineWorldId(nowMs);
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (name.length === 0 || name.length > FRONTIER_OFFLINE_LIMITS.MAX_WORLD_NAME_LENGTH) {
    throw new FrontierOfflinePersistenceError(
      'VALIDATION_ERROR',
      'World name must be 1..80 non-empty characters',
      'El nombre del mundo debe tener entre 1 y 80 caracteres.'
    );
  }

  const preset: FrontierWorldPreset = input.preset ?? DEFAULT_FRONTIER_OFFLINE_PRESET;
  if (!isValidWorldPreset(preset)) {
    throw new FrontierOfflinePersistenceError(
      'VALIDATION_ERROR',
      `Invalid preset: ${String(preset)}`,
      'Tamaño de mundo no válido.'
    );
  }

  const rawSeed =
    input.seed !== undefined && String(input.seed).trim().length > 0
      ? input.seed
      : generateRandomOfflineSeed();
  const seedMaterial = deriveOfflineSeedMaterial(rawSeed);
  const colonyName =
    typeof input.colonyName === 'string' && input.colonyName.trim().length > 0
      ? input.colonyName.trim().slice(0, 64)
      : `Colonia ${name.slice(0, 40)}`;

  const doc: FrontierOfflineWorldDocument = {
    worldId,
    name,
    seed: seedMaterial.canonicalSeed,
    seedHashHex: seedMaterial.seedHashHex,
    preset,
    generatorVersion: FRONTIER_OFFLINE_GENERATOR_VERSION,
    schemaVersion: FRONTIER_OFFLINE_WORLD_SCHEMA_VERSION,
    worldRevision: 1,
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
    lastPlayedAtMs: nowMs,
    colony: {
      colonyName,
      corePosition: { x: 0, y: 0 },
      coreChunkKey: '0,0',
      coreHp: 1000,
      coreMaxHp: 1000,
      coreShield: 400,
      coreMaxShield: 400,
      coreLevel: 1,
      powerCapacity: 100,
      powerUsed: 15,
      status: 'OPERATIONAL',
      energyGrid: {
        energyReserve: 80,
        energyReserveCapacity: 120,
        energyProducedPerSec: 2,
        energyConsumedPerSec: 1.5,
        energyNetPerSec: 0.5,
        gridStatus: 'SURPLUS',
        generatorCount: 0,
        activeGeneratorCount: 0,
        connectedFacilityCount: 0,
        disconnectedFacilityCount: 0,
        unpoweredFacilityCount: 0,
        damagedStructureCount: 0,
        connectedStructureIds: [],
        disconnectedStructureIds: [],
        simulationClockMs: 0,
        lastSimulationTickAtMs: nowMs,
        offlinePolicy: 'PAUSED_WHILE_OFFLINE',
      },
    },
    resources: {
      alloy: Math.max(0, input.initialResources?.alloy ?? 250),
      energy: Math.max(0, input.initialResources?.energy ?? 150),
      crystal: Math.max(0, input.initialResources?.crystal ?? 40),
      minerals: Math.max(0, input.initialResources?.minerals ?? 180),
      biomass: Math.max(0, input.initialResources?.biomass ?? 60),
      custom: input.initialResources?.custom ? { ...input.initialResources.custom } : undefined,
    },
    structures: {},
    discoveredChunkKeys: ['0,0'],
    modifiedChunkCount: 0,
    playerState: {
      x: 0,
      y: 0,
      currentChunkKey: '0,0',
      hp: 100,
      maxHp: 100,
    },
  };

  return validateOfflineWorldDocument(doc, 'VALIDATION_ERROR');
}
