/**
 * GEOMETRIC ARENA: FRONTIER — Deterministic Offline Procedural Chunk & Asteroid Generator
 *
 * Pure browser + Node TypeScript module aligned with `server/frontier/world/ProceduralWorldGenerator.ts`
 * and `BiomeRegistry.ts` (`frontier-gen-v2.0.0`, 1600px chunks centered at (0,0), exact Mulberry32 PRNG,
 * exact `hashCoordsU32`, exact `FEATURE_SALT = 0x4a7f2c91`, and `PersistentChunkOverlay` composition).
 *
 * Responsibilities:
 * - Deterministically generates procedural chunk features and mineable asteroids purely from
 *   `(seedMaterial, cx, cy, bounds)`.
 * - Composes generated asteroids with persisted `PersistentChunkOverlay` so partial extraction
 *   and depleted states ALWAYS override base procedural generation.
 * - Defines pure mining constants & range/depletion calculations shared between `OfflineFrontierRoom`
 *   and `FrontierScene` (single source of truth; zero parallel engine).
 */

import {
  FRONTIER_OFFLINE_LIMITS,
  formatChunkKey,
  isChunkWithinOfflineBounds,
  sampleOfflineChunkBiome,
  type FrontierWorldBounds,
  type NormalizedOfflineSeedMaterial,
  type OfflineBiomeId,
  type OfflineChunkBiomePreview,
  type PersistentChunkOverlay,
} from './FrontierOfflineTypes';
import { generateChunkPois, type OfflinePoiNode } from './FrontierPoiSystem';

// ============================================================================
// Mining & Exploration Constants (Single Source of Truth)
// ============================================================================

export const FRONTIER_MINING_CONFIG = {
  /** Max surface clearance distance from ship center to asteroid outer rim in px. */
  MINING_RANGE_PX: 230,
  /** Hold duration per progressive extraction pulse in ms. */
  EXTRACTION_PULSE_MS: 450,
  /** Material units extracted per completed pulse (clamped to remainingYield). */
  YIELD_PER_PULSE: 6,
  /** World energy consumed per completed extraction pulse. */
  ENERGY_COST_PER_PULSE: 4,
  /** Radius around Colony Core (0,0) where ship can recharge energy. */
  COLONY_RECHARGE_RADIUS_PX: 280,
  /** Maximum energy reachable via Colony Core recharge. */
  COLONY_MAX_RECHARGE_ENERGY: 200,
  /** Energy restored per recharge tick at Colony Core. */
  COLONY_RECHARGE_AMOUNT: 40,
  /** Max procedural chunks cached in memory at once (matches SOFT_CAP_CHUNKS = 80). */
  MAX_CACHED_CHUNKS: 80,
} as const;

export type MineableResourceKind = 'minerals' | 'alloy' | 'crystal';

export type AsteroidSizeTier = 'BIG' | 'MED' | 'SMALL';

export type ProceduralLandmarkArchetype =
  | 'VOID_MONOLITH'
  | 'STARLIGHT_RIFT'
  | 'NEBULA_CLOUD'
  | 'ION_FILAMENT'
  | 'RADIATION_POCKET'
  | 'GRAVITY_WELL_MARKER';

export interface OfflineAsteroidNode {
  readonly asteroidId: string;
  readonly chunkKey: string;
  readonly cx: number;
  readonly cy: number;
  readonly localX: number;
  readonly localY: number;
  readonly globalX: number;
  readonly globalY: number;
  readonly radiusPx: number;
  readonly rotationRad: number;
  readonly scale: number;
  readonly variantIndex: number;
  readonly tier: AsteroidSizeTier;
  readonly resourceKind: MineableResourceKind;
  readonly displayName: string;
  readonly accentColorHex: string;
  readonly maxYield: number;
  readonly remainingYield: number;
  readonly depleted: boolean;
}

export interface OfflineProceduralLandmark {
  readonly featureId: string;
  readonly archetype: ProceduralLandmarkArchetype;
  readonly localX: number;
  readonly localY: number;
  readonly globalX: number;
  readonly globalY: number;
  readonly radiusPx: number;
  readonly rotationRad: number;
  readonly accentColorHex: string;
}

export interface OfflineComposedChunk {
  readonly chunkKey: string;
  readonly cx: number;
  readonly cy: number;
  readonly originX: number;
  readonly originY: number;
  readonly sizePx: number;
  readonly biome: OfflineChunkBiomePreview;
  readonly asteroids: readonly OfflineAsteroidNode[];
  readonly landmarks: readonly OfflineProceduralLandmark[];
  readonly pois: readonly OfflinePoiNode[];
  readonly hasPersistentModifications: boolean;
}

export const ASTEROID_REMAINING_ATTR_PREFIX = 'ast_rem:' as const;

export function asteroidRemainingAttrKey(asteroidId: string): string {
  return `${ASTEROID_REMAINING_ATTR_PREFIX}${asteroidId}`;
}

// ============================================================================
// Exact Deterministic Hashing & Mulberry32 PRNG (Matches Server Frontier Core)
// ============================================================================

const FEATURE_SALT = 0x4a7f2c91;
const ORBITAL_DEPOSIT_SALT = 0x5c3e91a7;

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

interface DeterministicPrng {
  nextU32(): number;
  nextFloat(): number;
  nextRange(min: number, max: number): number;
  nextInt(minInclusive: number, maxInclusive: number): number;
}

function createMulberry32(seedU32: number): DeterministicPrng {
  let state = seedU32 >>> 0;
  const nextU32 = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };
  const nextFloat = (): number => (nextU32() >>> 0) / 4294967296;
  const nextRange = (min: number, max: number): number =>
    max <= min ? min : min + nextFloat() * (max - min);
  const nextInt = (minInclusive: number, maxInclusive: number): number => {
    const lo = Math.ceil(minInclusive);
    const hi = Math.floor(maxInclusive);
    if (hi <= lo) return lo;
    return lo + Math.floor(nextFloat() * (hi - lo + 1));
  };
  return { nextU32, nextFloat, nextRange, nextInt };
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

type BuiltInFeatureArchetype =
  | 'VOID_MONOLITH'
  | 'STARLIGHT_RIFT'
  | 'ASTEROID_CLUSTER'
  | 'DEBRIS_BELT'
  | 'MINERAL_FORMATION'
  | 'CRYSTAL_VEIN_OUTCROP'
  | 'NEBULA_CLOUD'
  | 'ION_FILAMENT'
  | 'RADIATION_POCKET'
  | 'GRAVITY_WELL_MARKER';

const BIOME_FEATURE_SPECS: Readonly<
  Record<
    OfflineBiomeId,
    {
      readonly archetypes: readonly BuiltInFeatureArchetype[];
      readonly countRange: readonly [number, number];
    }
  >
> = Object.freeze({
  HAZARD_REGION: {
    archetypes: ['RADIATION_POCKET', 'GRAVITY_WELL_MARKER', 'DEBRIS_BELT'],
    countRange: [4, 7],
  },
  MINERAL_REGION: {
    archetypes: ['MINERAL_FORMATION', 'CRYSTAL_VEIN_OUTCROP', 'ASTEROID_CLUSTER'],
    countRange: [5, 8],
  },
  NEBULA: {
    archetypes: ['NEBULA_CLOUD', 'ION_FILAMENT', 'STARLIGHT_RIFT'],
    countRange: [4, 7],
  },
  ASTEROID_FIELD: {
    archetypes: ['ASTEROID_CLUSTER', 'DEBRIS_BELT', 'MINERAL_FORMATION'],
    countRange: [6, 10],
  },
  DEEP_SPACE: {
    archetypes: ['VOID_MONOLITH', 'STARLIGHT_RIFT'],
    countRange: [1, 3],
  },
});

function classifyAsteroidArchetype(archetype: BuiltInFeatureArchetype): {
  resourceKind: MineableResourceKind;
  displayName: string;
  accentColorHex: string;
  baseYieldMultiplier: number;
} | null {
  switch (archetype) {
    case 'ASTEROID_CLUSTER':
      return {
        resourceKind: 'minerals',
        displayName: 'Asteroide Mineral',
        accentColorHex: '#f59e0b',
        baseYieldMultiplier: 1.0,
      };
    case 'MINERAL_FORMATION':
      return {
        resourceKind: 'minerals',
        displayName: 'Formación Mineral',
        accentColorHex: '#fbbf24',
        baseYieldMultiplier: 1.25,
      };
    case 'CRYSTAL_VEIN_OUTCROP':
      return {
        resourceKind: 'crystal',
        displayName: 'Veta Cristalina',
        accentColorHex: '#d946ef',
        baseYieldMultiplier: 1.1,
      };
    case 'DEBRIS_BELT':
      return {
        resourceKind: 'alloy',
        displayName: 'Asteroide Metálico',
        accentColorHex: '#38bdf8',
        baseYieldMultiplier: 1.05,
      };
    default:
      return null;
  }
}

function resolveTierFromRadius(radiusPx: number): AsteroidSizeTier {
  if (radiusPx >= 48) return 'BIG';
  if (radiusPx >= 32) return 'MED';
  return 'SMALL';
}

function computeMaxYield(tier: AsteroidSizeTier, multiplier: number): number {
  const base = tier === 'BIG' ? 36 : tier === 'MED' ? 24 : 18;
  return Math.max(12, Math.round((base * multiplier) / 6) * 6);
}

function resolveOverlayAsteroidState(
  asteroidId: string,
  maxYield: number,
  overlay: PersistentChunkOverlay | null
): { remainingYield: number; depleted: boolean } {
  if (!overlay) {
    return { remainingYield: maxYield, depleted: false };
  }
  const removed = overlay.removedFeatureIds.includes(asteroidId);
  const override = overlay.featureOverrides[asteroidId];
  if (removed || override?.status === 'CLEARED') {
    return { remainingYield: 0, depleted: true };
  }

  const attrVal = overlay.customAttributes[asteroidRemainingAttrKey(asteroidId)];
  if (typeof attrVal === 'number' && Number.isFinite(attrVal)) {
    const clamped = Math.max(0, Math.min(maxYield, Math.floor(attrVal)));
    return { remainingYield: clamped, depleted: clamped <= 0 };
  }

  return { remainingYield: maxYield, depleted: false };
}

/**
 * Generates an immutable procedural chunk composed with its optional `PersistentChunkOverlay`.
 * Clean chunks are never persisted; depleted/partially mined asteroids ALWAYS reflect overlay state.
 */
export function generateOfflineComposedChunk(options: {
  seedMaterial: NormalizedOfflineSeedMaterial;
  cx: number;
  cy: number;
  bounds: FrontierWorldBounds;
  overlay: PersistentChunkOverlay | null;
}): OfflineComposedChunk {
  const { seedMaterial, cx, cy, bounds, overlay } = options;
  if (!isChunkWithinOfflineBounds(cx, cy, bounds)) {
    throw new Error(`Chunk (${cx},${cy}) outside preset ${bounds.preset} bounds`);
  }

  const key = formatChunkKey(cx, cy);
  const sizePx = FRONTIER_OFFLINE_LIMITS.CHUNK_SIZE_PX;
  const halfChunk = sizePx / 2;
  const originX = cx * sizePx - halfChunk;
  const originY = cy * sizePx - halfChunk;

  const biome = sampleOfflineChunkBiome(seedMaterial, cx, cy);
  const spec = BIOME_FEATURE_SPECS[biome.biomeId];

  const chunkPrng = createMulberry32(hashCoordsU32(seedMaterial.lanes, cx, cy, FEATURE_SALT));
  const [minFeatures, maxFeatures] = spec.countRange;
  const featureCount = chunkPrng.nextInt(minFeatures, maxFeatures);
  const marginPx = 72;
  const usableSpan = sizePx - marginPx * 2;

  const asteroids: OfflineAsteroidNode[] = [];
  const landmarks: OfflineProceduralLandmark[] = [];

  for (let i = 0; i < featureCount; i++) {
    const archetypeIndex = chunkPrng.nextInt(0, spec.archetypes.length - 1);
    const archetype = spec.archetypes[archetypeIndex];
    const localX = round3(marginPx + chunkPrng.nextFloat() * usableSpan);
    const localY = round3(marginPx + chunkPrng.nextFloat() * usableSpan);
    const rawRadius = round3(chunkPrng.nextRange(28, 135));
    const rotationRad = round3(chunkPrng.nextRange(0, Math.PI * 2));
    const scale = round3(chunkPrng.nextRange(0.75, 1.65));
    const variant = chunkPrng.nextInt(0, 7);
    const featureHash = hashCoordsU32(
      seedMaterial.lanes,
      (cx << 8) ^ i,
      (cy << 8) ^ variant,
      FEATURE_SALT ^ 0x5a5a5a5a
    )
      .toString(16)
      .padStart(8, '0');
    const featureId = `${key}:f${i}:${featureHash}`;

    const globalX = round3(originX + localX);
    const globalY = round3(originY + localY);

    const asteroidInfo = classifyAsteroidArchetype(archetype);
    if (asteroidInfo) {
      // Keep playable visual asteroid radius ergonomic (24..58px) and clear of Colony Core at (0,0)
      let adjustedLocalX = localX;
      let adjustedLocalY = localY;
      let adjustedGlobalX = globalX;
      let adjustedGlobalY = globalY;
      if (cx === 0 && cy === 0 && Math.hypot(adjustedGlobalX, adjustedGlobalY) < 220) {
        adjustedGlobalX = adjustedGlobalX >= 0 ? 290 : -290;
        adjustedGlobalY = adjustedGlobalY >= 0 ? 210 : -210;
        adjustedLocalX = round3(adjustedGlobalX - originX);
        adjustedLocalY = round3(adjustedGlobalY - originY);
      }

      const radiusPx = round3(Math.max(24, Math.min(58, 22 + (rawRadius - 28) * 0.34)));
      const tier = resolveTierFromRadius(radiusPx);
      const maxYield = computeMaxYield(tier, asteroidInfo.baseYieldMultiplier);
      const { remainingYield, depleted } = resolveOverlayAsteroidState(
        featureId,
        maxYield,
        overlay
      );

      asteroids.push({
        asteroidId: featureId,
        chunkKey: key,
        cx,
        cy,
        localX: adjustedLocalX,
        localY: adjustedLocalY,
        globalX: adjustedGlobalX,
        globalY: adjustedGlobalY,
        radiusPx,
        rotationRad,
        scale,
        variantIndex: variant,
        tier,
        resourceKind: asteroidInfo.resourceKind,
        displayName: asteroidInfo.displayName,
        accentColorHex: asteroidInfo.accentColorHex,
        maxYield,
        remainingYield,
        depleted,
      });
    } else {
      landmarks.push({
        featureId,
        archetype: archetype as ProceduralLandmarkArchetype,
        localX,
        localY,
        globalX,
        globalY,
        radiusPx: rawRadius,
        rotationRad,
        accentColorHex: biome.accentColorHex,
      });
    }
  }

  // Deterministic orbital asteroid guarantee: every chunk has at least 3 mineable asteroids
  // (e.g., in DEEP_SPACE or NEBULA, or origin chunk (0,0)) so exploration & mining always work
  // deterministically for ANY seed while still varying positions/types by seed & biome.
  const minMineableAsteroids = cx === 0 && cy === 0 ? 4 : 3;
  if (asteroids.length < minMineableAsteroids) {
    const extraCount = minMineableAsteroids - asteroids.length;
    const extraPrng = createMulberry32(
      hashCoordsU32(seedMaterial.lanes, cx, cy, ORBITAL_DEPOSIT_SALT)
    );
    const kindPool: ReadonlyArray<{
      resourceKind: MineableResourceKind;
      displayName: string;
      accentColorHex: string;
      mult: number;
    }> =
      biome.biomeId === 'NEBULA'
        ? [
            { resourceKind: 'crystal', displayName: 'Asteroide Cristalino', accentColorHex: '#d946ef', mult: 1.1 },
            { resourceKind: 'alloy', displayName: 'Asteroide Metálico', accentColorHex: '#38bdf8', mult: 1.0 },
            { resourceKind: 'minerals', displayName: 'Asteroide Mineral', accentColorHex: '#f59e0b', mult: 1.0 },
          ]
        : [
            { resourceKind: 'minerals', displayName: 'Asteroide Mineral', accentColorHex: '#f59e0b', mult: 1.0 },
            { resourceKind: 'alloy', displayName: 'Asteroide Metálico', accentColorHex: '#38bdf8', mult: 1.0 },
            { resourceKind: 'crystal', displayName: 'Veta Cristalina', accentColorHex: '#d946ef', mult: 1.05 },
          ];

    for (let j = 0; j < extraCount; j++) {
      const pick = kindPool[(extraPrng.nextInt(0, kindPool.length - 1) + j) % kindPool.length];
      let localX: number;
      let localY: number;

      if (cx === 0 && cy === 0) {
        // Place origin asteroids within comfortable exploration reach around Colony Core (280..620px)
        const angle = (Math.PI * 2 * j) / extraCount + extraPrng.nextRange(-0.28, 0.28);
        const dist = extraPrng.nextRange(270, 560);
        const gx = round3(Math.cos(angle) * dist);
        const gy = round3(Math.sin(angle) * dist);
        localX = round3(gx - originX);
        localY = round3(gy - originY);
      } else {
        localX = round3(120 + extraPrng.nextFloat() * (sizePx - 240));
        localY = round3(120 + extraPrng.nextFloat() * (sizePx - 240));
      }

      const globalX = round3(originX + localX);
      const globalY = round3(originY + localY);
      const radiusPx = round3(extraPrng.nextRange(28, 52));
      const rotationRad = round3(extraPrng.nextRange(0, Math.PI * 2));
      const variant = extraPrng.nextInt(0, 7);
      const extraHash = hashCoordsU32(
        seedMaterial.lanes,
        (cx << 8) ^ (j + 31),
        (cy << 8) ^ variant,
        ORBITAL_DEPOSIT_SALT ^ 0x33cc33cc
      )
        .toString(16)
        .padStart(8, '0');
      const asteroidId = `${key}:ast${j}:${extraHash}`;
      const tier = resolveTierFromRadius(radiusPx);
      const maxYield = computeMaxYield(tier, pick.mult);
      const { remainingYield, depleted } = resolveOverlayAsteroidState(
        asteroidId,
        maxYield,
        overlay
      );

      asteroids.push({
        asteroidId,
        chunkKey: key,
        cx,
        cy,
        localX,
        localY,
        globalX,
        globalY,
        radiusPx,
        rotationRad,
        scale: 1,
        variantIndex: variant,
        tier,
        resourceKind: pick.resourceKind,
        displayName: pick.displayName,
        accentColorHex: pick.accentColorHex,
        maxYield,
        remainingYield,
        depleted,
      });
    }
  }

  const pois = generateChunkPois({
    seedMaterial,
    cx,
    cy,
    bounds,
    biome,
    overlay,
  });

  return Object.freeze({
    chunkKey: key,
    cx,
    cy,
    originX,
    originY,
    sizePx,
    biome,
    asteroids: Object.freeze(asteroids),
    landmarks: Object.freeze(landmarks),
    pois,
    hasPersistentModifications: overlay !== null,
  });
}

/**
 * Computes edge-to-center mining distance from ship position to an asteroid.
 * Returns `{ centerDistancePx, surfaceDistancePx, inRange }`.
 */
export function evaluateAsteroidMiningRange(
  shipX: number,
  shipY: number,
  asteroid: Pick<OfflineAsteroidNode, 'globalX' | 'globalY' | 'radiusPx'>,
  maxRangePx: number = FRONTIER_MINING_CONFIG.MINING_RANGE_PX
): {
  readonly centerDistancePx: number;
  readonly surfaceDistancePx: number;
  readonly inRange: boolean;
} {
  const centerDistancePx = Math.hypot(asteroid.globalX - shipX, asteroid.globalY - shipY);
  const surfaceDistancePx = Math.max(0, centerDistancePx - asteroid.radiusPx);
  return {
    centerDistancePx,
    surfaceDistancePx,
    inRange: surfaceDistancePx <= maxRangePx,
  };
}
