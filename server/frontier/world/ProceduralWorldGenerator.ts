/**
 * GEOMETRIC ARENA: FRONTIER — Phase 2.1 Procedural World Generator & Overlay Composer
 *
 * Hardened against REV 4.0 findings:
 * - H3: Explicit supported generator version registry (`SUPPORTED_FRONTIER_GENERATOR_VERSIONS`).
 * - H5: Strict serialized byte limit (`MAX_CHUNK_OVERLAY_BYTES = 192 KiB`) and cardinality caps
 *       on markers, overrides, removedFeatureIds, and customAttributes.
 * - M1: Interior chunks enforce half-open local bounds `[0, 1600)`. Exact `1600` is permitted
 *       ONLY on the closed positive world outer boundary (`cx === maxChunkIndex` / `cy === maxChunkIndex`).
 * - M2: Renamed chunk-level `sectorKey` -> `centerSectorKey` to eliminate semantic ambiguity
 *       between 1600px chunks and 800px sectors.
 * - M3: Calibrated `estimateComposedChunkBytes` with conservative V8 object overhead.
 * - M4: Strict `parsePersistedChunkOverlay` validating chunk identity, deduplicating
 *       `removedFeatureIds`, checking finite/bounded marker coordinates, and rejecting corrupt docs.
 * - L2: Validates `featureOverrides.featureId` against `baseTerrain.features` unless explicitly
 *       opted out for future schema migration contracts.
 *
 * Strict Phase 2/2.1 boundary:
 * - Zero gameplay logic (no mining, crafting, turrets, combat, enemies, missions).
 */

import { createHash } from 'node:crypto';
import {
  ChunkOverlayLimitError,
  FRONTIER_WORLD_CONSTANTS,
  WorldOpenRejectedError,
  type WorldPreset,
} from '../types.ts';
import {
  chunkKey,
  worldPxToChunkCoord,
  worldPxToSectorKey,
  WORLD_PRESET_BOUNDS,
  type ChunkCoord,
  type WorldBoundsConfig,
  type WorldPositionFloat64,
} from '../chunks/FrontierChunkManager.ts';
import {
  createMulberry32,
  deriveSeedMaterial,
  hashCoordsU32,
  type NormalizedSeedMaterial,
} from './DeterministicRng.ts';
import {
  BiomeRegistry,
  createDefaultBiomeRegistry,
  type BiomeEnvironmentalProfile,
  type BiomeFeatureArchetype,
  type BiomeId,
  type ChunkEnvironmentNoiseSample,
} from './BiomeRegistry.ts';

export const FRONTIER_GENERATOR_VERSION = 'frontier-gen-v2.0.0' as const;
export const SUPPORTED_FRONTIER_GENERATOR_VERSIONS: readonly string[] = Object.freeze([
  FRONTIER_GENERATOR_VERSION,
]);
export const FRONTIER_WORLD_META_SCHEMA_VERSION = 2 as const;
export const DEFAULT_FRONTIER_WORLD_PRESET: WorldPreset = 'VAST';

const FEATURE_SALT = 0x4a7f2c91;
const SUBSECTOR_SALT = 0x6b3d8e17;

export function isSupportedGeneratorVersion(version: string): boolean {
  return SUPPORTED_FRONTIER_GENERATOR_VERSIONS.includes(version);
}

export class OutOfWorldBoundsError extends Error {
  public readonly code = 'FRONTIER_OUT_OF_WORLD_BOUNDS' as const;

  constructor(message: string) {
    super(message);
    this.name = 'OutOfWorldBoundsError';
  }
}

export interface WorldMetaDocument {
  readonly worldId: string;
  readonly worldName: string;
  readonly seed: string;
  readonly seedHashHex: string;
  readonly preset: WorldPreset;
  readonly radiusChunks: number;
  readonly chunkSizePx: number;
  readonly sectorSizePx: number;
  readonly totalChunks: number;
  readonly generatorVersion: string;
  readonly biomeConfigFingerprint: string;
  readonly createdAtReadTimeMs: number;
  readonly schemaVersion: typeof FRONTIER_WORLD_META_SCHEMA_VERSION;
}

export interface ResolvedWorldCoordinate {
  readonly globalX: number;
  readonly globalY: number;
  readonly cx: number;
  readonly cy: number;
  readonly chunkKey: string;
  /** Exact 800x800 sector containing this specific global point (globalX, globalY). */
  readonly sectorKey: string;
  readonly chunkOriginX: number;
  readonly chunkOriginY: number;
  readonly localX: number;
  readonly localY: number;
}

export interface ProceduralTerrainFeature {
  readonly featureId: string;
  readonly archetype: BiomeFeatureArchetype;
  readonly localX: number;
  readonly localY: number;
  readonly globalX: number;
  readonly globalY: number;
  readonly radiusPx: number;
  readonly rotationRad: number;
  readonly scale: number;
  readonly variant: number;
}

export interface ChunkSubSectorSample {
  readonly quadrant: 0 | 1 | 2 | 3;
  readonly localCenterX: number;
  readonly localCenterY: number;
  readonly structuralDensity: number;
  readonly hazardLevel: number;
  readonly mineralSignature: number;
}

/**
 * Immutable procedural terrain generated purely from (seed, generatorVersion, cx, cy).
 * Never persisted to Firestore; recomputed deterministically whenever a chunk is loaded.
 */
export interface ProceduralChunkTerrain {
  readonly worldId: string;
  readonly chunkKey: string;
  readonly cx: number;
  readonly cy: number;
  /**
   * M2: Identifies ONLY the 800x800 sector containing the center of this 1600x1600 chunk
   * `(cx * 1600, cy * 1600)`. A single 1600x1600 chunk overlaps multiple 800x800 sectors;
   * use `resolveGlobalToLocal(pos).sectorKey` for point-exact sector resolution.
   */
  readonly centerSectorKey: string;
  readonly originX: number;
  readonly originY: number;
  readonly sizePx: number;
  readonly generatorVersion: string;
  readonly biomeId: BiomeId;
  readonly biomeDisplayName: string;
  readonly regionId: string;
  readonly noiseSample: Readonly<ChunkEnvironmentNoiseSample>;
  readonly environment: Readonly<BiomeEnvironmentalProfile>;
  readonly subSectors: readonly Readonly<ChunkSubSectorSample>[];
  readonly features: readonly Readonly<ProceduralTerrainFeature>[];
  readonly terrainFingerprintSha256: string;
}

export type TerrainFeatureOverrideStatus = 'INTACT' | 'ALTERED' | 'CLEARED';

export interface TerrainFeatureOverride {
  readonly featureId: string;
  readonly status: TerrainFeatureOverrideStatus;
  readonly alterationTag?: string;
  readonly updatedAtMs: number;
  readonly updatedBy?: string;
}

export interface PersistentTerrainMarker {
  readonly markerId: string;
  readonly kind: string;
  readonly localX: number;
  readonly localY: number;
  readonly metadata?: Record<string, string | number | boolean>;
  readonly updatedAtMs: number;
  readonly updatedBy?: string;
}

/**
 * Persistent terrain modifications stored in Firestore / WAL for a single chunk.
 * Strictly separated from ProceduralChunkTerrain so procedural generation NEVER
 * overwrites saved world modifications.
 */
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
  /** Override or clear existing procedural terrain features by deterministic featureId. */
  featureOverrides?: Array<{
    featureId: string;
    status: TerrainFeatureOverrideStatus;
    alterationTag?: string;
  }>;
  /** Remove previously stored feature overrides by featureId (also clears from removedFeatureIds). */
  removeFeatureOverrideIds?: string[];
  /** Add or update persistent spatial markers inside the chunk (local coordinates). */
  upsertMarkers?: Array<{
    markerId: string;
    kind: string;
    localX: number;
    localY: number;
    metadata?: Record<string, string | number | boolean>;
  }>;
  /** Remove persistent spatial markers by id. */
  removeMarkerIds?: string[];
  /** Set or update scalar chunk terrain attributes (pass null to delete key). */
  setAttributes?: Record<string, string | number | boolean | null>;
}

/**
 * Runtime view of a loaded chunk: immutable procedural base + persistent overlay.
 */
export interface ComposedWorldChunk {
  readonly chunkKey: string;
  readonly cx: number;
  readonly cy: number;
  /** M2: Sector containing the center of this chunk (see ProceduralChunkTerrain.centerSectorKey). */
  readonly centerSectorKey: string;
  readonly baseTerrain: Readonly<ProceduralChunkTerrain>;
  readonly overlay: PersistentChunkOverlay | null;
  readonly effectiveFeatures: readonly Readonly<ProceduralTerrainFeature>[];
  readonly hasPersistentModifications: boolean;
  readonly estimatedBytes: number;
}

// ============================================================================
// Bounds Validation & Coordinate Resolution (M1 Hardened)
// ============================================================================

export function getWorldBoundsForPreset(preset: WorldPreset): WorldBoundsConfig {
  const bounds = WORLD_PRESET_BOUNDS[preset];
  if (!bounds) {
    throw new Error(`Unknown Frontier world preset: ${String(preset)}`);
  }
  return bounds;
}

export function isChunkCoordWithinBounds(
  cx: number,
  cy: number,
  bounds: WorldBoundsConfig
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

export function isGlobalPositionWithinBounds(
  pos: WorldPositionFloat64,
  bounds: WorldBoundsConfig
): boolean {
  return (
    Number.isFinite(pos.x) &&
    Number.isFinite(pos.y) &&
    Math.abs(pos.x) <= bounds.halfExtentPx &&
    Math.abs(pos.y) <= bounds.halfExtentPx
  );
}

/**
 * M1: Enforces strict half-open `[0, chunkSizePx)` for interior chunks, allowing
 * exact `localOffset === chunkSizePx` ONLY on the positive closed outer boundary
 * (`chunkIndex === maxChunkIndex`) so round-trip `local -> global -> local` never
 * silently jumps into an adjacent chunk.
 */
export function isValidLocalOffsetForChunkAxis(
  localOffset: number,
  chunkIndex: number,
  maxChunkIndex: number,
  chunkSizePx: number = FRONTIER_WORLD_CONSTANTS.CHUNK_SIZE_PX
): boolean {
  if (!Number.isFinite(localOffset) || localOffset < 0) return false;
  if (chunkIndex === maxChunkIndex) {
    return localOffset <= chunkSizePx;
  }
  return localOffset < chunkSizePx;
}

/**
 * Resolves a global pixel coordinate into chunk coordinates, sector key, and
 * chunk-local pixel offset. Strictly rejects out-of-bounds or non-finite values.
 */
export function resolveGlobalToLocal(
  pos: WorldPositionFloat64,
  bounds: WorldBoundsConfig
): ResolvedWorldCoordinate {
  if (!isGlobalPositionWithinBounds(pos, bounds)) {
    throw new OutOfWorldBoundsError(
      `Global coordinate (${pos.x}, ${pos.y}) is outside preset ${bounds.preset} ` +
        `bounds [-${bounds.halfExtentPx}, +${bounds.halfExtentPx}]`
    );
  }

  const coord: ChunkCoord = worldPxToChunkCoord(pos.x, pos.y, bounds);
  if (!isChunkCoordWithinBounds(coord.cx, coord.cy, bounds)) {
    throw new OutOfWorldBoundsError(
      `Resolved chunk (${coord.cx}, ${coord.cy}) is outside preset ${bounds.preset} ` +
        `bounds [${bounds.minChunkIndex}..${bounds.maxChunkIndex}]`
    );
  }

  const chunkSizePx = FRONTIER_WORLD_CONSTANTS.CHUNK_SIZE_PX;
  const halfChunk = chunkSizePx / 2;
  const chunkOriginX = coord.cx * chunkSizePx - halfChunk;
  const chunkOriginY = coord.cy * chunkSizePx - halfChunk;

  return Object.freeze({
    globalX: pos.x,
    globalY: pos.y,
    cx: coord.cx,
    cy: coord.cy,
    chunkKey: chunkKey(coord.cx, coord.cy),
    sectorKey: worldPxToSectorKey(pos.x, pos.y),
    chunkOriginX,
    chunkOriginY,
    localX: pos.x - chunkOriginX,
    localY: pos.y - chunkOriginY,
  });
}

/**
 * Resolves a chunk coordinate + chunk-local pixel offset back to global pixel coordinates.
 * M1: Enforces `[0, 1600)` on interior chunks and `[0, 1600]` ONLY on max outer boundary axes.
 */
export function resolveLocalToGlobal(
  cx: number,
  cy: number,
  localX: number,
  localY: number,
  bounds: WorldBoundsConfig
): WorldPositionFloat64 {
  const chunkSizePx = FRONTIER_WORLD_CONSTANTS.CHUNK_SIZE_PX;
  if (!isChunkCoordWithinBounds(cx, cy, bounds)) {
    throw new OutOfWorldBoundsError(
      `Chunk (${cx}, ${cy}) is outside preset ${bounds.preset} bounds [${bounds.minChunkIndex}..${bounds.maxChunkIndex}]`
    );
  }
  if (
    !isValidLocalOffsetForChunkAxis(localX, cx, bounds.maxChunkIndex, chunkSizePx) ||
    !isValidLocalOffsetForChunkAxis(localY, cy, bounds.maxChunkIndex, chunkSizePx)
  ) {
    throw new OutOfWorldBoundsError(
      `Local offset (${localX}, ${localY}) outside valid chunk (${cx},${cy}) range ` +
        `(interior [0, ${chunkSizePx}), outer max boundary [0, ${chunkSizePx}])`
    );
  }

  const halfChunk = chunkSizePx / 2;
  const globalX = cx * chunkSizePx - halfChunk + localX;
  const globalY = cy * chunkSizePx - halfChunk + localY;

  if (!isGlobalPositionWithinBounds({ x: globalX, y: globalY }, bounds)) {
    throw new OutOfWorldBoundsError(
      `Resolved global position (${globalX}, ${globalY}) outside preset ${bounds.preset} bounds`
    );
  }

  return { x: globalX, y: globalY };
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

// ============================================================================
// Pure Procedural Chunk Generator
// ============================================================================

export class ProceduralWorldGenerator {
  public readonly worldId: string;
  public readonly seedMaterial: NormalizedSeedMaterial;
  public readonly bounds: WorldBoundsConfig;
  public readonly generatorVersion: string;
  public readonly biomeRegistry: BiomeRegistry;

  constructor(options: {
    worldId: string;
    seed: string | number;
    preset: WorldPreset;
    generatorVersion?: string;
    biomeRegistry?: BiomeRegistry;
  }) {
    const version = options.generatorVersion ?? FRONTIER_GENERATOR_VERSION;
    if (!isSupportedGeneratorVersion(version)) {
      throw new WorldOpenRejectedError(
        'UNSUPPORTED_GENERATOR_VERSION',
        `Unsupported Frontier generatorVersion "${version}" (supported: ${SUPPORTED_FRONTIER_GENERATOR_VERSIONS.join(', ')})`
      );
    }
    this.worldId = options.worldId;
    this.seedMaterial = deriveSeedMaterial(options.seed);
    this.bounds = getWorldBoundsForPreset(options.preset);
    this.generatorVersion = version;
    this.biomeRegistry = options.biomeRegistry ?? createDefaultBiomeRegistry();
  }

  /**
   * Pure deterministic chunk terrain generator.
   * Depends ONLY on (seedMaterial, bounds, generatorVersion, biomeRegistry, cx, cy).
   */
  public generateChunk(cx: number, cy: number): Readonly<ProceduralChunkTerrain> {
    if (!isChunkCoordWithinBounds(cx, cy, this.bounds)) {
      throw new OutOfWorldBoundsError(
        `Cannot generate chunk (${cx}, ${cy}): outside preset ${this.bounds.preset} ` +
          `range [${this.bounds.minChunkIndex}..${this.bounds.maxChunkIndex}]`
      );
    }

    const key = chunkKey(cx, cy);
    const sizePx = FRONTIER_WORLD_CONSTANTS.CHUNK_SIZE_PX;
    const halfChunk = sizePx / 2;
    const originX = cx * sizePx - halfChunk;
    const originY = cy * sizePx - halfChunk;
    const centerSectorKey = worldPxToSectorKey(cx * sizePx, cy * sizePx);

    const { biome, regionId, noiseSample } = this.biomeRegistry.sampleBiomeAtChunk(
      this.seedMaterial,
      cx,
      cy
    );

    // 2x2 sub-sector deterministic environmental samples
    const subSectors: Readonly<ChunkSubSectorSample>[] = [];
    for (let q = 0; q < 4; q++) {
      const qx = q % 2;
      const qy = Math.floor(q / 2);
      const qSeed = hashCoordsU32(
        this.seedMaterial.lanes,
        cx * 2 + qx,
        cy * 2 + qy,
        SUBSECTOR_SALT
      );
      const qRng = createMulberry32(qSeed);
      const jitterD = (qRng.nextFloat() - 0.5) * 0.14;
      const jitterH = (qRng.nextFloat() - 0.5) * 0.12;
      const jitterM = (qRng.nextFloat() - 0.5) * 0.14;

      subSectors.push(
        Object.freeze({
          quadrant: q as 0 | 1 | 2 | 3,
          localCenterX: (qx + 0.5) * (sizePx / 2),
          localCenterY: (qy + 0.5) * (sizePx / 2),
          structuralDensity: round3(clamp01(biome.environment.structuralDensity + jitterD)),
          hazardLevel: round3(clamp01(biome.environment.hazardIntensity + jitterH)),
          mineralSignature: round3(clamp01(biome.environment.mineralSignature + jitterM)),
        })
      );
    }

    // Deterministic structural terrain features inside chunk bounds
    const chunkPrng = createMulberry32(
      hashCoordsU32(this.seedMaterial.lanes, cx, cy, FEATURE_SALT)
    );
    const [minFeatures, maxFeatures] = biome.featureCountRange;
    const featureCount = chunkPrng.nextInt(minFeatures, maxFeatures);
    const marginPx = 72;
    const usableSpan = sizePx - marginPx * 2;
    const features: Readonly<ProceduralTerrainFeature>[] = [];

    for (let i = 0; i < featureCount; i++) {
      const archetypeIndex = chunkPrng.nextInt(0, biome.featureArchetypes.length - 1);
      const archetype = biome.featureArchetypes[archetypeIndex];
      const localX = round3(marginPx + chunkPrng.nextFloat() * usableSpan);
      const localY = round3(marginPx + chunkPrng.nextFloat() * usableSpan);
      const radiusPx = round3(chunkPrng.nextRange(28, 135));
      const rotationRad = round3(chunkPrng.nextRange(0, Math.PI * 2));
      const scale = round3(chunkPrng.nextRange(0.75, 1.65));
      const variant = chunkPrng.nextInt(0, 7);
      const featureHash = hashCoordsU32(
        this.seedMaterial.lanes,
        (cx << 8) ^ i,
        (cy << 8) ^ variant,
        FEATURE_SALT ^ 0x5a5a5a5a
      )
        .toString(16)
        .padStart(8, '0');

      features.push(
        Object.freeze({
          featureId: `${key}:f${i}:${featureHash}`,
          archetype,
          localX,
          localY,
          globalX: round3(originX + localX),
          globalY: round3(originY + localY),
          radiusPx,
          rotationRad,
          scale,
          variant,
        })
      );
    }

    const coreTerrain = {
      worldId: this.worldId,
      chunkKey: key,
      cx,
      cy,
      centerSectorKey,
      originX,
      originY,
      sizePx,
      generatorVersion: this.generatorVersion,
      biomeId: biome.id,
      biomeDisplayName: biome.displayName,
      regionId,
      noiseSample,
      environment: biome.environment,
      subSectors: Object.freeze(subSectors),
      features: Object.freeze(features),
    };

    const terrainFingerprintSha256 = createHash('sha256')
      .update(JSON.stringify(coreTerrain), 'utf8')
      .digest('hex');

    return Object.freeze({
      ...coreTerrain,
      terrainFingerprintSha256,
    });
  }
}

// ============================================================================
// Pure Overlay Mutation, Size/Cardinality Enforcement & Composition (H5/M1/M3/M4/L2)
// ============================================================================

export function clonePersistentOverlay(overlay: PersistentChunkOverlay): PersistentChunkOverlay {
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

function validateScalarAttributeValue(key: string, value: unknown): void {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error(`Attribute "${key}" must be a finite number (got ${String(value)})`);
    }
    return;
  }
  if (typeof value === 'string' || typeof value === 'boolean') {
    return;
  }
  throw new Error(`Attribute "${key}" has unsupported value type (${typeof value})`);
}

/**
 * H5: Enforces cardinality limits and serialized UTF-8 byte budget (`<= MAX_CHUNK_OVERLAY_BYTES = 192 KiB`).
 * Returns the exact serialized byte size.
 */
export function assertOverlayWithinLimits(overlay: PersistentChunkOverlay): number {
  const markerCount = Object.keys(overlay.persistentMarkers).length;
  if (markerCount > FRONTIER_WORLD_CONSTANTS.MAX_CHUNK_OVERLAY_MARKERS) {
    throw new ChunkOverlayLimitError(
      `Chunk ${overlay.chunkKey} exceeds max persistentMarkers (${markerCount} > ${FRONTIER_WORLD_CONSTANTS.MAX_CHUNK_OVERLAY_MARKERS})`
    );
  }

  const overrideCount = Object.keys(overlay.featureOverrides).length;
  if (overrideCount > FRONTIER_WORLD_CONSTANTS.MAX_CHUNK_OVERLAY_FEATURE_OVERRIDES) {
    throw new ChunkOverlayLimitError(
      `Chunk ${overlay.chunkKey} exceeds max featureOverrides (${overrideCount} > ${FRONTIER_WORLD_CONSTANTS.MAX_CHUNK_OVERLAY_FEATURE_OVERRIDES})`
    );
  }

  if (overlay.removedFeatureIds.length > FRONTIER_WORLD_CONSTANTS.MAX_CHUNK_OVERLAY_FEATURE_OVERRIDES) {
    throw new ChunkOverlayLimitError(
      `Chunk ${overlay.chunkKey} exceeds max removedFeatureIds (${overlay.removedFeatureIds.length} > ${FRONTIER_WORLD_CONSTANTS.MAX_CHUNK_OVERLAY_FEATURE_OVERRIDES})`
    );
  }

  const attrCount = Object.keys(overlay.customAttributes).length;
  if (attrCount > FRONTIER_WORLD_CONSTANTS.MAX_CHUNK_OVERLAY_CUSTOM_ATTRIBUTES) {
    throw new ChunkOverlayLimitError(
      `Chunk ${overlay.chunkKey} exceeds max customAttributes (${attrCount} > ${FRONTIER_WORLD_CONSTANTS.MAX_CHUNK_OVERLAY_CUSTOM_ATTRIBUTES})`
    );
  }

  let serialized: string;
  try {
    serialized = JSON.stringify(overlay);
  } catch (err) {
    throw new ChunkOverlayLimitError(
      `Chunk ${overlay.chunkKey} overlay failed JSON serialization: ${err instanceof Error ? err.message : String(err)}`
    );
  }
  const bytes = Buffer.byteLength(serialized, 'utf8');
  if (bytes > FRONTIER_WORLD_CONSTANTS.MAX_CHUNK_OVERLAY_BYTES) {
    throw new ChunkOverlayLimitError(
      `Chunk ${overlay.chunkKey} overlay serialized size (${bytes} bytes) exceeds limit (${FRONTIER_WORLD_CONSTANTS.MAX_CHUNK_OVERLAY_BYTES} bytes)`
    );
  }
  return bytes;
}

/**
 * Applies a structured ChunkOverlayDelta to produce a new validated PersistentChunkOverlay.
 * Pure & atomic: validates ALL inputs, bounds (M1), base feature IDs (L2), and byte/cardinality
 * limits (H5) on a clone so failures NEVER mutate existing state.
 */
export function applyChunkOverlayDelta(options: {
  existing: PersistentChunkOverlay | null;
  cx: number;
  cy: number;
  key: string;
  bounds: WorldBoundsConfig;
  delta: ChunkOverlayDelta;
  timestampMs: number;
  worldRevision: number;
  actorId?: string;
  /** L2: Base procedural feature IDs for strict validation against baseTerrain.features. */
  validBaseFeatureIds?: ReadonlySet<string>;
  /** Explicit opt-out for future schema migration contracts only. */
  allowUnknownFeatureIds?: boolean;
}): PersistentChunkOverlay {
  const chunkSizePx = FRONTIER_WORLD_CONSTANTS.CHUNK_SIZE_PX;
  const next: PersistentChunkOverlay = options.existing
    ? clonePersistentOverlay(options.existing)
    : {
        chunkKey: options.key,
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
        throw new Error('featureOverride.featureId must be non-empty');
      }
      if (ov.status !== 'INTACT' && ov.status !== 'ALTERED' && ov.status !== 'CLEARED') {
        throw new Error(`Invalid featureOverride.status: ${String(ov.status)}`);
      }
      if (
        options.validBaseFeatureIds &&
        !options.allowUnknownFeatureIds &&
        !options.validBaseFeatureIds.has(ov.featureId)
      ) {
        throw new Error(
          `featureOverride.featureId "${ov.featureId}" does not match any procedural feature in chunk ${options.key}`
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
        throw new Error('marker.markerId must be non-empty');
      }
      if (!m.kind || typeof m.kind !== 'string' || m.kind.trim().length === 0) {
        throw new Error(`marker "${m.markerId}" kind must be non-empty`);
      }
      // M1: Interior chunks enforce [0, 1600); exact 1600 allowed ONLY on max outer world edge
      if (
        !isValidLocalOffsetForChunkAxis(m.localX, options.cx, options.bounds.maxChunkIndex, chunkSizePx) ||
        !isValidLocalOffsetForChunkAxis(m.localY, options.cy, options.bounds.maxChunkIndex, chunkSizePx)
      ) {
        throw new OutOfWorldBoundsError(
          `Persistent marker "${m.markerId}" local coords (${m.localX}, ${m.localY}) ` +
            `outside valid chunk (${options.cx},${options.cy}) range`
        );
      }
      let cleanMeta: Record<string, string | number | boolean> | undefined;
      if (m.metadata !== undefined) {
        cleanMeta = {};
        for (const [mk, mv] of Object.entries(m.metadata)) {
          validateScalarAttributeValue(`marker.${m.markerId}.${mk}`, mv);
          cleanMeta[mk] = mv;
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
        throw new Error('customAttribute key must be non-empty');
      }
      if (v === null) {
        delete next.customAttributes[k];
      } else {
        validateScalarAttributeValue(k, v);
        next.customAttributes[k] = v;
      }
    }
  }

  next.removedFeatureIds = Array.from(removedSet).sort();
  next.overlayVersion += 1;
  next.lastModifiedAtMs = options.timestampMs;
  next.lastModifiedWorldRevision = options.worldRevision;

  // H5: Enforce strict cardinality and 192 KiB serialized size limit BEFORE returning
  assertOverlayWithinLimits(next);

  return next;
}

/**
 * M3: Conservative estimate of resident V8 heap footprint for a composed chunk.
 * Incorporates V8 hidden-class/object/string/closure overhead (~22-30 KiB per clean chunk
 * rather than naive JSON byte length), separated clearly from runtime `process.memoryUsage()`.
 */
export function estimateComposedChunkBytes(
  baseTerrain: Readonly<ProceduralChunkTerrain>,
  overlay: PersistentChunkOverlay | null
): number {
  const baseV8Overhead =
    16 * 1024 + baseTerrain.features.length * 1024 + baseTerrain.subSectors.length * 512;
  if (!overlay) return baseV8Overhead;
  const overlayJsonBytes = Buffer.byteLength(JSON.stringify(overlay), 'utf8');
  return baseV8Overhead + Math.max(1024, overlayJsonBytes * 3);
}

/**
 * Pure composition of immutable procedural base terrain with its optional persistent overlay.
 * Saved modifications ALWAYS take precedence over procedural base features.
 */
export function composeChunkWithOverlay(
  baseTerrain: Readonly<ProceduralChunkTerrain>,
  overlay: PersistentChunkOverlay | null
): ComposedWorldChunk {
  const removed = overlay ? new Set(overlay.removedFeatureIds) : null;
  const effectiveFeatures =
    removed && removed.size > 0
      ? Object.freeze(baseTerrain.features.filter((f) => !removed.has(f.featureId)))
      : baseTerrain.features;

  const hasPersistentModifications =
    overlay !== null &&
    (overlay.overlayVersion > 0 ||
      overlay.removedFeatureIds.length > 0 ||
      Object.keys(overlay.featureOverrides).length > 0 ||
      Object.keys(overlay.persistentMarkers).length > 0 ||
      Object.keys(overlay.customAttributes).length > 0);

  return Object.freeze({
    chunkKey: baseTerrain.chunkKey,
    cx: baseTerrain.cx,
    cy: baseTerrain.cy,
    centerSectorKey: baseTerrain.centerSectorKey,
    baseTerrain,
    overlay: overlay ? clonePersistentOverlay(overlay) : null,
    effectiveFeatures,
    hasPersistentModifications,
    estimatedBytes: estimateComposedChunkBytes(baseTerrain, overlay),
  });
}

/**
 * M4: Strictly validates and hydrates a persisted Firestore chunk overlay document.
 * Rejects corrupted metadata, chunkKey/cx/cy mismatches, out-of-bounds marker coordinates,
 * and deduplicates `removedFeatureIds`.
 */
export function parsePersistedChunkOverlay(
  raw: Record<string, unknown> | undefined,
  expectedKey: string,
  expectedCx: number,
  expectedCy: number,
  bounds: WorldBoundsConfig
): PersistentChunkOverlay | null {
  if (raw === undefined) return null;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error(`Corrupted persisted chunk overlay at ${expectedKey}: expected object`);
  }

  if (raw.chunkKey !== undefined && raw.chunkKey !== expectedKey) {
    throw new Error(
      `Corrupted persisted chunk overlay at ${expectedKey}: chunkKey mismatch (${String(raw.chunkKey)})`
    );
  }
  if (raw.cx !== undefined && raw.cx !== expectedCx) {
    throw new Error(
      `Corrupted persisted chunk overlay at ${expectedKey}: cx mismatch (${String(raw.cx)} !== ${expectedCx})`
    );
  }
  if (raw.cy !== undefined && raw.cy !== expectedCy) {
    throw new Error(
      `Corrupted persisted chunk overlay at ${expectedKey}: cy mismatch (${String(raw.cy)} !== ${expectedCy})`
    );
  }

  const overlayVersion = raw.overlayVersion ?? 0;
  if (typeof overlayVersion !== 'number' || !Number.isInteger(overlayVersion) || overlayVersion < 0) {
    throw new Error(`Corrupted overlayVersion at ${expectedKey}: ${String(overlayVersion)}`);
  }

  const lastModifiedAtMs = raw.lastModifiedAtMs ?? 0;
  if (typeof lastModifiedAtMs !== 'number' || !Number.isFinite(lastModifiedAtMs)) {
    throw new Error(`Corrupted lastModifiedAtMs at ${expectedKey}`);
  }

  const lastModifiedWorldRevision = raw.lastModifiedWorldRevision ?? 0;
  if (
    typeof lastModifiedWorldRevision !== 'number' ||
    !Number.isInteger(lastModifiedWorldRevision) ||
    lastModifiedWorldRevision < 0
  ) {
    throw new Error(`Corrupted lastModifiedWorldRevision at ${expectedKey}`);
  }

  // Deduplicate & validate removedFeatureIds
  const removedSet = new Set<string>();
  if (raw.removedFeatureIds !== undefined) {
    if (!Array.isArray(raw.removedFeatureIds)) {
      throw new Error(`Corrupted removedFeatureIds at ${expectedKey}: expected array`);
    }
    for (const item of raw.removedFeatureIds) {
      if (typeof item !== 'string' || item.trim().length === 0) {
        throw new Error(`Corrupted removedFeatureIds entry at ${expectedKey}`);
      }
      removedSet.add(item);
    }
  }

  const featureOverrides: Record<string, TerrainFeatureOverride> = {};
  if (raw.featureOverrides !== undefined) {
    if (typeof raw.featureOverrides !== 'object' || raw.featureOverrides === null || Array.isArray(raw.featureOverrides)) {
      throw new Error(`Corrupted featureOverrides at ${expectedKey}: expected map`);
    }
    for (const [k, v] of Object.entries(raw.featureOverrides as Record<string, unknown>)) {
      if (typeof v !== 'object' || v === null || Array.isArray(v)) {
        throw new Error(`Corrupted featureOverride entry "${k}" at ${expectedKey}`);
      }
      const rec = v as Record<string, unknown>;
      const status = rec.status;
      if (status !== 'INTACT' && status !== 'ALTERED' && status !== 'CLEARED') {
        throw new Error(`Corrupted featureOverride status for "${k}" at ${expectedKey}`);
      }
      featureOverrides[k] = {
        featureId: typeof rec.featureId === 'string' && rec.featureId.length > 0 ? rec.featureId : k,
        status,
        alterationTag: typeof rec.alterationTag === 'string' ? rec.alterationTag : undefined,
        updatedAtMs:
          typeof rec.updatedAtMs === 'number' && Number.isFinite(rec.updatedAtMs)
            ? rec.updatedAtMs
            : lastModifiedAtMs,
        updatedBy: typeof rec.updatedBy === 'string' ? rec.updatedBy : undefined,
      };
    }
  }

  const chunkSizePx = FRONTIER_WORLD_CONSTANTS.CHUNK_SIZE_PX;
  const persistentMarkers: Record<string, PersistentTerrainMarker> = {};
  if (raw.persistentMarkers !== undefined) {
    if (typeof raw.persistentMarkers !== 'object' || raw.persistentMarkers === null || Array.isArray(raw.persistentMarkers)) {
      throw new Error(`Corrupted persistentMarkers at ${expectedKey}: expected map`);
    }
    for (const [k, v] of Object.entries(raw.persistentMarkers as Record<string, unknown>)) {
      if (typeof v !== 'object' || v === null || Array.isArray(v)) {
        throw new Error(`Corrupted persistentMarker entry "${k}" at ${expectedKey}`);
      }
      const rec = v as Record<string, unknown>;
      if (
        typeof rec.kind !== 'string' ||
        rec.kind.trim().length === 0 ||
        typeof rec.localX !== 'number' ||
        typeof rec.localY !== 'number' ||
        !isValidLocalOffsetForChunkAxis(rec.localX, expectedCx, bounds.maxChunkIndex, chunkSizePx) ||
        !isValidLocalOffsetForChunkAxis(rec.localY, expectedCy, bounds.maxChunkIndex, chunkSizePx)
      ) {
        throw new Error(
          `Corrupted persistentMarker "${k}" coordinates or kind at ${expectedKey}`
        );
      }
      let metadata: Record<string, string | number | boolean> | undefined;
      if (rec.metadata !== undefined) {
        if (typeof rec.metadata !== 'object' || rec.metadata === null || Array.isArray(rec.metadata)) {
          throw new Error(`Corrupted persistentMarker "${k}" metadata at ${expectedKey}`);
        }
        metadata = {};
        for (const [mk, mv] of Object.entries(rec.metadata as Record<string, unknown>)) {
          validateScalarAttributeValue(`marker.${k}.${mk}`, mv);
          metadata[mk] = mv as string | number | boolean;
        }
      }
      persistentMarkers[k] = {
        markerId: typeof rec.markerId === 'string' && rec.markerId.length > 0 ? rec.markerId : k,
        kind: rec.kind,
        localX: rec.localX,
        localY: rec.localY,
        metadata,
        updatedAtMs:
          typeof rec.updatedAtMs === 'number' && Number.isFinite(rec.updatedAtMs)
            ? rec.updatedAtMs
            : lastModifiedAtMs,
        updatedBy: typeof rec.updatedBy === 'string' ? rec.updatedBy : undefined,
      };
    }
  }

  const customAttributes: Record<string, string | number | boolean> = {};
  if (raw.customAttributes !== undefined) {
    if (typeof raw.customAttributes !== 'object' || raw.customAttributes === null || Array.isArray(raw.customAttributes)) {
      throw new Error(`Corrupted customAttributes at ${expectedKey}: expected map`);
    }
    for (const [k, v] of Object.entries(raw.customAttributes as Record<string, unknown>)) {
      validateScalarAttributeValue(k, v);
      customAttributes[k] = v as string | number | boolean;
    }
  }

  const parsed: PersistentChunkOverlay = {
    chunkKey: expectedKey,
    cx: expectedCx,
    cy: expectedCy,
    overlayVersion,
    lastModifiedAtMs,
    lastModifiedWorldRevision,
    removedFeatureIds: Array.from(removedSet).sort(),
    featureOverrides,
    persistentMarkers,
    customAttributes,
  };

  assertOverlayWithinLimits(parsed);
  return parsed;
}
