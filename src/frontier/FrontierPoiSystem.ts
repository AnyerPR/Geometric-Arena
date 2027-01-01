/**
 * GEOMETRIC ARENA: FRONTIER — Stage 7.2 Deep Exploration: POIs, Scanner & Sector Map
 *
 * Pure deterministic TypeScript module (browser + Node compatible, zero DOM/Phaser deps).
 *
 * Design guarantees:
 * - Uses an independent PRNG salt (`POI_SECTOR_SALT = 0x71b3e429`) so Stage 1–6
 *   procedural asteroid and landmark streams (`FEATURE_SALT`, `ORBITAL_DEPOSIT_SALT`)
 *   remain 100% byte-for-byte unchanged.
 * - Persists POI discovery & claim state strictly inside existing `PersistentChunkOverlay`
 *   (`customAttributes` + `featureOverrides`) — zero IndexedDB schema version bump needed,
 *   100% backward-compatible with all Stage 1–6 saved worlds.
 */

import {
  FRONTIER_OFFLINE_LIMITS,
  formatChunkKey,
  isChunkWithinOfflineBounds,
  type FrontierWorldBounds,
  type NormalizedOfflineSeedMaterial,
  type OfflineBiomeId,
  type OfflineChunkBiomePreview,
  type PersistentChunkOverlay,
} from './FrontierOfflineTypes';

// ============================================================================
// Exploration, Scanner & POI Constants (Single Source of Truth)
// ============================================================================

export const FRONTIER_EXPLORATION_CONFIG = {
  /** Radius swept by an active Ship Scanner pulse (px). */
  SCANNER_RADIUS_PX: 2600,
  /** Ship energy consumed per active Scanner pulse. */
  SCANNER_ENERGY_COST: 10,
  /** Cooldown between consecutive active Scanner pulses (ms). */
  SCANNER_COOLDOWN_MS: 4000,
  /** Passive close-flyby distance that auto-discovers an unscanned POI (px). */
  POI_AUTO_DISCOVER_RADIUS_PX: 380,
  /** Maximum ship-to-POI interaction range (px). */
  POI_INTERACT_RADIUS_PX: 220,
  /** Chunk radius revealed around an activated ANCIENT_BEACON (1 -> 3×3 neighborhood). */
  BEACON_REVEAL_RADIUS_CHUNKS: 1,
  /** Distance threshold at which an active navigation waypoint is considered reached (px). */
  WAYPOINT_ARRIVAL_RADIUS_PX: 130,
} as const;

export type FrontierPoiArchetype =
  | 'DERELICT_HULL'
  | 'ANCIENT_BEACON'
  | 'RESOURCE_CACHE'
  | 'ENERGY_ANOMALY';

export const FRONTIER_POI_ARCHETYPES: readonly FrontierPoiArchetype[] = Object.freeze([
  'DERELICT_HULL',
  'ANCIENT_BEACON',
  'RESOURCE_CACHE',
  'ENERGY_ANOMALY',
]);

export type FrontierPoiStatus = 'UNSCANNED' | 'SCANNED' | 'CLAIMED';

export interface FrontierPoiRewardBundle {
  readonly minerals?: number;
  readonly alloy?: number;
  readonly crystal?: number;
  readonly biomass?: number;
  readonly energy?: number;
  readonly custom?: Readonly<Record<string, number>>;
}

export interface FrontierPoiArchetypeMeta {
  readonly archetype: FrontierPoiArchetype;
  readonly displayName: string;
  readonly shortSubtitle: string;
  readonly actionLabel: string;
  readonly accentColorHex: string;
  readonly radiusPx: number;
  readonly revealsSurroundingChunks: boolean;
}

export const FRONTIER_POI_ARCHETYPE_META: Readonly<
  Record<FrontierPoiArchetype, FrontierPoiArchetypeMeta>
> = Object.freeze({
  DERELICT_HULL: Object.freeze({
    archetype: 'DERELICT_HULL',
    displayName: 'Pecio Espacial',
    shortSubtitle: 'Casco a la deriva con aleación recuperable',
    actionLabel: 'Recuperar restos',
    accentColorHex: '#fb923c',
    radiusPx: 42,
    revealsSurroundingChunks: false,
  }),
  ANCIENT_BEACON: Object.freeze({
    archetype: 'ANCIENT_BEACON',
    displayName: 'Baliza Antigua',
    shortSubtitle: 'Relé orbital que cartografía sectores vecinos',
    actionLabel: 'Activar baliza',
    accentColorHex: '#38bdf8',
    radiusPx: 38,
    revealsSurroundingChunks: true,
  }),
  RESOURCE_CACHE: Object.freeze({
    archetype: 'RESOURCE_CACHE',
    displayName: 'Cápsula de Suministros',
    shortSubtitle: 'Contenedor sellado con reservas minerales',
    actionLabel: 'Abrir cápsula',
    accentColorHex: '#34d399',
    radiusPx: 34,
    revealsSurroundingChunks: false,
  }),
  ENERGY_ANOMALY: Object.freeze({
    archetype: 'ENERGY_ANOMALY',
    displayName: 'Anomalía Energética',
    shortSubtitle: 'Vórtice cuántico rico en cristal y energía',
    actionLabel: 'Canalizar flujo',
    accentColorHex: '#c084fc',
    radiusPx: 44,
    revealsSurroundingChunks: false,
  }),
});

export interface OfflinePoiNode {
  readonly poiId: string;
  readonly archetype: FrontierPoiArchetype;
  readonly chunkKey: string;
  readonly cx: number;
  readonly cy: number;
  readonly localX: number;
  readonly localY: number;
  readonly globalX: number;
  readonly globalY: number;
  readonly radiusPx: number;
  readonly rotationRad: number;
  readonly displayName: string;
  readonly shortSubtitle: string;
  readonly actionLabel: string;
  readonly accentColorHex: string;
  readonly status: FrontierPoiStatus;
  readonly reward: FrontierPoiRewardBundle;
  readonly revealsSurroundingChunks: boolean;
}

export interface FrontierNavigationWaypoint {
  readonly id: string;
  readonly label: string;
  readonly worldX: number;
  readonly worldY: number;
  readonly chunkKey: string;
  readonly kind: 'POI' | 'CHUNK' | 'COLONY';
  readonly poiId?: string;
  readonly poiArchetype?: FrontierPoiArchetype;
  readonly accentColorHex: string;
}

export const POI_STATE_ATTR_PREFIX = 'poi_st:' as const;

export function poiStateAttrKey(poiId: string): string {
  return `${POI_STATE_ATTR_PREFIX}${poiId}`;
}

// ============================================================================
// Independent Deterministic PRNG (Never touches Stage 1–6 Asteroid Streams)
// ============================================================================

const POI_SECTOR_SALT = 0x71b3e429;

function fmix32(h: number): number {
  let x = h >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b) >>> 0;
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35) >>> 0;
  x ^= x >>> 16;
  return x >>> 0;
}

function hashPoiCoordsU32(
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

function createMulberry32(seedU32: number): {
  nextFloat(): number;
  nextRange(min: number, max: number): number;
  nextInt(minInclusive: number, maxInclusive: number): number;
} {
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
  return { nextFloat, nextRange, nextInt };
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

const BIOME_POI_SPAWN_CHANCE: Readonly<Record<OfflineBiomeId, number>> = Object.freeze({
  NEBULA: 0.56,
  HAZARD_REGION: 0.58,
  MINERAL_REGION: 0.52,
  ASTEROID_FIELD: 0.42,
  DEEP_SPACE: 0.36,
});

const BIOME_POI_POOL: Readonly<Record<OfflineBiomeId, readonly FrontierPoiArchetype[]>> =
  Object.freeze({
    NEBULA: ['ENERGY_ANOMALY', 'ANCIENT_BEACON', 'ENERGY_ANOMALY', 'RESOURCE_CACHE'],
    HAZARD_REGION: ['DERELICT_HULL', 'ENERGY_ANOMALY', 'DERELICT_HULL', 'ANCIENT_BEACON'],
    MINERAL_REGION: ['RESOURCE_CACHE', 'DERELICT_HULL', 'ANCIENT_BEACON', 'RESOURCE_CACHE'],
    ASTEROID_FIELD: ['DERELICT_HULL', 'RESOURCE_CACHE', 'ANCIENT_BEACON', 'ENERGY_ANOMALY'],
    DEEP_SPACE: ['ANCIENT_BEACON', 'DERELICT_HULL', 'ENERGY_ANOMALY', 'RESOURCE_CACHE'],
  });

function computePoiRewards(
  archetype: FrontierPoiArchetype,
  chunkRingDist: number,
  biomeId: OfflineBiomeId,
  roll: number
): FrontierPoiRewardBundle {
  // Subtle ring scaling (clamped so late-game outer sectors feel rewarding without exploding economy)
  const tierMult = Math.min(2.0, 1 + Math.min(6, chunkRingDist) * 0.16);
  const scaleInt = (base: number) => Math.max(1, Math.round((base * tierMult) / 2) * 2);

  switch (archetype) {
    case 'DERELICT_HULL': {
      const custom: Record<string, number> = {};
      if (chunkRingDist >= 1 && roll >= 0.45) {
        custom.structural_frame = chunkRingDist >= 3 ? 2 : 1;
      }
      return Object.freeze({
        alloy: scaleInt(26),
        minerals: scaleInt(16),
        ...(Object.keys(custom).length > 0 ? { custom: Object.freeze(custom) } : {}),
      });
    }
    case 'ANCIENT_BEACON':
      return Object.freeze({
        crystal: scaleInt(14),
        energy: 40,
        alloy: scaleInt(10),
      });
    case 'RESOURCE_CACHE':
      return Object.freeze({
        minerals: scaleInt(30),
        alloy: scaleInt(22),
        crystal: scaleInt(10),
      });
    case 'ENERGY_ANOMALY': {
      const biomass = biomeId === 'NEBULA' || biomeId === 'DEEP_SPACE' ? scaleInt(12) : scaleInt(6);
      return Object.freeze({
        crystal: scaleInt(18),
        energy: 65,
        biomass,
      });
    }
  }
}

function resolvePoiOverlayStatus(
  poiId: string,
  overlay: PersistentChunkOverlay | null
): FrontierPoiStatus {
  if (!overlay) return 'UNSCANNED';
  if (
    overlay.removedFeatureIds.includes(poiId) ||
    overlay.featureOverrides[poiId]?.status === 'CLEARED'
  ) {
    return 'CLAIMED';
  }
  const attr = overlay.customAttributes[poiStateAttrKey(poiId)];
  if (attr === 'CLAIMED') return 'CLAIMED';
  if (attr === 'SCANNED') return 'SCANNED';
  return 'UNSCANNED';
}

/**
 * Deterministically generates Points of Interest for a single chunk and composes them
 * with any persisted `PersistentChunkOverlay`.
 */
export function generateChunkPois(options: {
  readonly seedMaterial: NormalizedOfflineSeedMaterial;
  readonly cx: number;
  readonly cy: number;
  readonly bounds: FrontierWorldBounds;
  readonly biome: OfflineChunkBiomePreview;
  readonly overlay: PersistentChunkOverlay | null;
}): readonly OfflinePoiNode[] {
  const { seedMaterial, cx, cy, bounds, biome, overlay } = options;
  if (!isChunkWithinOfflineBounds(cx, cy, bounds)) {
    return Object.freeze([]);
  }

  const key = formatChunkKey(cx, cy);
  const sizePx = FRONTIER_OFFLINE_LIMITS.CHUNK_SIZE_PX;
  const halfChunk = sizePx / 2;
  const originX = cx * sizePx - halfChunk;
  const originY = cy * sizePx - halfChunk;

  const prng = createMulberry32(hashPoiCoordsU32(seedMaterial.lanes, cx, cy, POI_SECTOR_SALT));
  const isOriginChunk = cx === 0 && cy === 0;
  const spawnRoll = prng.nextFloat();

  if (!isOriginChunk && spawnRoll > BIOME_POI_SPAWN_CHANCE[biome.biomeId]) {
    return Object.freeze([]);
  }

  let archetype: FrontierPoiArchetype;
  let localX: number;
  let localY: number;

  if (isOriginChunk) {
    // Guarantee an approachable starter POI in chunk (0,0) clear of the Colony Core safety zone
    archetype = prng.nextFloat() < 0.5 ? 'RESOURCE_CACHE' : 'ANCIENT_BEACON';
    const angle = prng.nextRange(0, Math.PI * 2);
    const dist = prng.nextRange(490, 640);
    const gx = round3(Math.cos(angle) * dist);
    const gy = round3(Math.sin(angle) * dist);
    localX = round3(gx - originX);
    localY = round3(gy - originY);
  } else {
    const pool = BIOME_POI_POOL[biome.biomeId];
    archetype = pool[prng.nextInt(0, pool.length - 1)];
    const margin = 210;
    localX = round3(margin + prng.nextFloat() * (sizePx - margin * 2));
    localY = round3(margin + prng.nextFloat() * (sizePx - margin * 2));
  }

  const globalX = round3(originX + localX);
  const globalY = round3(originY + localY);
  const rotationRad = round3(prng.nextRange(0, Math.PI * 2));
  const rewardRoll = prng.nextFloat();

  const poiHash = hashPoiCoordsU32(
    seedMaterial.lanes,
    (cx << 7) ^ 19,
    (cy << 7) ^ 37,
    POI_SECTOR_SALT ^ 0x2d9c5a11
  )
    .toString(16)
    .padStart(8, '0');
  const poiId = `${key}:poi0:${poiHash}`;

  const meta = FRONTIER_POI_ARCHETYPE_META[archetype];
  const ringDist = Math.round(Math.hypot(cx, cy));
  const reward = computePoiRewards(archetype, ringDist, biome.biomeId, rewardRoll);
  const status = resolvePoiOverlayStatus(poiId, overlay);

  return Object.freeze([
    Object.freeze({
      poiId,
      archetype,
      chunkKey: key,
      cx,
      cy,
      localX,
      localY,
      globalX,
      globalY,
      radiusPx: meta.radiusPx,
      rotationRad,
      displayName: meta.displayName,
      shortSubtitle: meta.shortSubtitle,
      actionLabel: meta.actionLabel,
      accentColorHex: meta.accentColorHex,
      status,
      reward,
      revealsSurroundingChunks: meta.revealsSurroundingChunks,
    }),
  ]);
}

export function evaluatePoiInteractRange(
  shipX: number,
  shipY: number,
  poi: Pick<OfflinePoiNode, 'globalX' | 'globalY' | 'radiusPx'>,
  maxRangePx: number = FRONTIER_EXPLORATION_CONFIG.POI_INTERACT_RADIUS_PX
): {
  readonly centerDistancePx: number;
  readonly surfaceDistancePx: number;
  readonly inRange: boolean;
} {
  const centerDistancePx = Math.hypot(poi.globalX - shipX, poi.globalY - shipY);
  const surfaceDistancePx = Math.max(0, centerDistancePx - poi.radiusPx);
  return {
    centerDistancePx,
    surfaceDistancePx,
    inRange: surfaceDistancePx <= maxRangePx,
  };
}
