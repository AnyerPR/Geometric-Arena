/**
 * GEOMETRIC ARENA: FRONTIER — Phase 2 Extensible Procedural Biome Registry
 *
 * Defines the spatial biome architecture and 5 built-in Frontier biomes:
 *   1. DEEP_SPACE      — Espacio profundo
 *   2. ASTEROID_FIELD  — Campos de asteroides
 *   3. MINERAL_REGION  — Regiones minerales
 *   4. NEBULA          — Nebulosas
 *   5. HAZARD_REGION   — Regiones peligrosas
 *
 * Strict Phase 2 boundary:
 * - Biome resolution depends EXCLUSIVELY on (worldSeed, cx, cy) and registered
 *   biome definitions. Zero dependency on player position or chunk load order.
 * - Contains ONLY structural/environmental properties — zero gameplay systems
 *   (no mining, extraction, enemies, combat, turrets, missions, or rewards).
 */

import { createHash } from 'node:crypto';
import { fbm2D, hashCoordsU32, type NormalizedSeedMaterial } from './DeterministicRng.ts';

export type BuiltInBiomeId =
  | 'DEEP_SPACE'
  | 'ASTEROID_FIELD'
  | 'MINERAL_REGION'
  | 'NEBULA'
  | 'HAZARD_REGION';

export type BiomeId = BuiltInBiomeId | (string & {});

export type BiomeFeatureArchetype =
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

export interface BiomeEnvironmentalProfile {
  readonly ambientVisibility: number;
  readonly dustDensity: number;
  readonly hazardIntensity: number;
  readonly structuralDensity: number;
  readonly mineralSignature: number;
  readonly accentColorHex: string;
}

export interface ChunkEnvironmentNoiseSample {
  /** Macro structural matter density in [0, 1]. */
  readonly density: number;
  /** Macro energy / thermal / radiation field in [0, 1]. */
  readonly energy: number;
  /** Macro mineral / geological signature in [0, 1]. */
  readonly richness: number;
  /** Euclidean distance in chunks from world origin (0, 0). */
  readonly distanceFromOriginChunks: number;
}

export interface BiomeSelectionRule {
  /** Higher priority rules are evaluated first; ties break deterministically by id. */
  readonly priority: number;
  readonly minDensity?: number;
  readonly maxDensity?: number;
  readonly minEnergy?: number;
  readonly maxEnergy?: number;
  readonly minRichness?: number;
  readonly maxRichness?: number;
  readonly minDistanceChunks?: number;
  readonly maxDistanceChunks?: number;
}

export interface BiomeDefinition {
  readonly id: BiomeId;
  readonly displayName: string;
  readonly description: string;
  readonly version: number;
  readonly environment: Readonly<BiomeEnvironmentalProfile>;
  readonly featureArchetypes: readonly BiomeFeatureArchetype[];
  readonly featureCountRange: readonly [number, number];
  readonly selection: Readonly<BiomeSelectionRule>;
}

export interface BiomeSampleResult {
  readonly biome: Readonly<BiomeDefinition>;
  readonly regionId: string;
  readonly noiseSample: Readonly<ChunkEnvironmentNoiseSample>;
}

const NOISE_SALT_DENSITY = 0x13579bdf;
const NOISE_SALT_ENERGY = 0x2468ace0;
const NOISE_SALT_RICHNESS = 0x55aa33cc;
const NOISE_SALT_REGION = 0x71c3e9a5;

/**
 * Macro scale controls coherent multi-chunk biome expanses while still ensuring
 * full biome diversity inside COMPACT (17x17) as well as VAST (257x257) and MAX_SAFE.
 */
const BIOME_MACRO_FREQUENCY = 0.16;
const MACRO_REGION_SPAN_CHUNKS = 8;

export const BUILT_IN_BIOMES: readonly BiomeDefinition[] = Object.freeze([
  Object.freeze({
    id: 'HAZARD_REGION',
    displayName: 'Regiones peligrosas',
    description:
      'Sectores de alta inestabilidad espacial, bolsas de radiación y anomalías gravitatorias.',
    version: 1,
    environment: Object.freeze({
      ambientVisibility: 0.45,
      dustDensity: 0.55,
      hazardIntensity: 0.9,
      structuralDensity: 0.52,
      mineralSignature: 0.42,
      accentColorHex: '#ef4444',
    }),
    featureArchetypes: Object.freeze(['RADIATION_POCKET', 'GRAVITY_WELL_MARKER', 'DEBRIS_BELT'] as const),
    featureCountRange: Object.freeze([4, 7] as const),
    selection: Object.freeze({
      priority: 50,
      minEnergy: 0.6,
      minDistanceChunks: 2,
    }),
  }),
  Object.freeze({
    id: 'MINERAL_REGION',
    displayName: 'Regiones minerales',
    description:
      'Formaciones densas con alta firma geológica y afloramientos cristalinos persistentes.',
    version: 1,
    environment: Object.freeze({
      ambientVisibility: 0.72,
      dustDensity: 0.38,
      hazardIntensity: 0.28,
      structuralDensity: 0.74,
      mineralSignature: 0.92,
      accentColorHex: '#f59e0b',
    }),
    featureArchetypes: Object.freeze([
      'MINERAL_FORMATION',
      'CRYSTAL_VEIN_OUTCROP',
      'ASTEROID_CLUSTER',
    ] as const),
    featureCountRange: Object.freeze([5, 8] as const),
    selection: Object.freeze({
      priority: 40,
      minRichness: 0.57,
      minDensity: 0.46,
    }),
  }),
  Object.freeze({
    id: 'NEBULA',
    displayName: 'Nebulosas',
    description:
      'Nubes interestelares densas con filamentos ionizados y visibilidad ambiental reducida.',
    version: 1,
    environment: Object.freeze({
      ambientVisibility: 0.35,
      dustDensity: 0.88,
      hazardIntensity: 0.35,
      structuralDensity: 0.4,
      mineralSignature: 0.48,
      accentColorHex: '#a855f7',
    }),
    featureArchetypes: Object.freeze(['NEBULA_CLOUD', 'ION_FILAMENT', 'STARLIGHT_RIFT'] as const),
    featureCountRange: Object.freeze([4, 7] as const),
    selection: Object.freeze({
      priority: 30,
      minEnergy: 0.52,
      maxDensity: 0.54,
    }),
  }),
  Object.freeze({
    id: 'ASTEROID_FIELD',
    displayName: 'Campos de asteroides',
    description:
      'Cinturones rocosos y cúmulos densos de asteroides con estructura sólida navegable.',
    version: 1,
    environment: Object.freeze({
      ambientVisibility: 0.78,
      dustDensity: 0.44,
      hazardIntensity: 0.22,
      structuralDensity: 0.85,
      mineralSignature: 0.58,
      accentColorHex: '#64748b',
    }),
    featureArchetypes: Object.freeze(['ASTEROID_CLUSTER', 'DEBRIS_BELT', 'MINERAL_FORMATION'] as const),
    featureCountRange: Object.freeze([6, 10] as const),
    selection: Object.freeze({
      priority: 20,
      minDensity: 0.53,
    }),
  }),
  Object.freeze({
    id: 'DEEP_SPACE',
    displayName: 'Espacio profundo',
    description:
      'Extensiones abiertas de vacío interestelar con alta visibilidad y estructuras aisladas.',
    version: 1,
    environment: Object.freeze({
      ambientVisibility: 0.96,
      dustDensity: 0.1,
      hazardIntensity: 0.05,
      structuralDensity: 0.18,
      mineralSignature: 0.15,
      accentColorHex: '#38bdf8',
    }),
    featureArchetypes: Object.freeze(['VOID_MONOLITH', 'STARLIGHT_RIFT'] as const),
    featureCountRange: Object.freeze([1, 3] as const),
    selection: Object.freeze({
      priority: 0,
    }),
  }),
]);

function matchesSelectionRule(
  rule: Readonly<BiomeSelectionRule>,
  sample: Readonly<ChunkEnvironmentNoiseSample>
): boolean {
  if (rule.minDensity !== undefined && sample.density < rule.minDensity) return false;
  if (rule.maxDensity !== undefined && sample.density > rule.maxDensity) return false;
  if (rule.minEnergy !== undefined && sample.energy < rule.minEnergy) return false;
  if (rule.maxEnergy !== undefined && sample.energy > rule.maxEnergy) return false;
  if (rule.minRichness !== undefined && sample.richness < rule.minRichness) return false;
  if (rule.maxRichness !== undefined && sample.richness > rule.maxRichness) return false;
  if (
    rule.minDistanceChunks !== undefined &&
    sample.distanceFromOriginChunks < rule.minDistanceChunks
  ) {
    return false;
  }
  if (
    rule.maxDistanceChunks !== undefined &&
    sample.distanceFromOriginChunks > rule.maxDistanceChunks
  ) {
    return false;
  }
  return true;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

/**
 * Extensible registry of Frontier biomes. New biomes can be registered cleanly
 * without modifying the procedural world generator core.
 */
export class BiomeRegistry {
  private readonly biomes = new Map<BiomeId, Readonly<BiomeDefinition>>();
  private sortedCache: readonly Readonly<BiomeDefinition>[] | null = null;
  private fingerprintCache: string | null = null;
  private readonly fallbackBiomeId: BiomeId;

  constructor(initialBiomes: readonly BiomeDefinition[] = BUILT_IN_BIOMES, fallbackBiomeId: BiomeId = 'DEEP_SPACE') {
    this.fallbackBiomeId = fallbackBiomeId;
    for (const biome of initialBiomes) {
      this.register(biome);
    }
    if (!this.biomes.has(this.fallbackBiomeId)) {
      throw new Error(`Fallback biome "${this.fallbackBiomeId}" must be registered`);
    }
  }

  public register(definition: BiomeDefinition): void {
    if (!definition.id || definition.id.trim().length === 0) {
      throw new Error('Biome id must be non-empty');
    }
    if (definition.featureArchetypes.length === 0) {
      throw new Error(`Biome "${definition.id}" must declare at least one featureArchetype`);
    }
    const [minCount, maxCount] = definition.featureCountRange;
    if (!Number.isInteger(minCount) || !Number.isInteger(maxCount) || minCount < 0 || maxCount < minCount) {
      throw new Error(`Biome "${definition.id}" has invalid featureCountRange`);
    }

    const frozen: Readonly<BiomeDefinition> = Object.freeze({
      ...definition,
      environment: Object.freeze({ ...definition.environment }),
      featureArchetypes: Object.freeze([...definition.featureArchetypes]),
      featureCountRange: Object.freeze([minCount, maxCount] as const),
      selection: Object.freeze({ ...definition.selection }),
    });

    this.biomes.set(frozen.id, frozen);
    this.sortedCache = null;
    this.fingerprintCache = null;
  }

  public has(id: BiomeId): boolean {
    return this.biomes.has(id);
  }

  public get(id: BiomeId): Readonly<BiomeDefinition> | undefined {
    return this.biomes.get(id);
  }

  public list(): readonly Readonly<BiomeDefinition>[] {
    if (!this.sortedCache) {
      this.sortedCache = Object.freeze(
        Array.from(this.biomes.values()).sort((a, b) => {
          if (b.selection.priority !== a.selection.priority) {
            return b.selection.priority - a.selection.priority;
          }
          return a.id.localeCompare(b.id);
        })
      );
    }
    return this.sortedCache;
  }

  /**
   * Stable SHA-256 fingerprint of registered biome IDs, versions, selection rules,
   * feature archetypes, counts, and environmental profiles. Any change that could
   * alter procedural terrain or featureIds changes this fingerprint deterministically.
   */
  public getConfigFingerprint(): string {
    if (!this.fingerprintCache) {
      const canonical = this.list().map((b) => ({
        id: b.id,
        version: b.version,
        selection: b.selection,
        featureArchetypes: b.featureArchetypes,
        featureCountRange: b.featureCountRange,
        environment: b.environment,
      }));
      this.fingerprintCache = createHash('sha256')
        .update(JSON.stringify(canonical), 'utf8')
        .digest('hex')
        .slice(0, 16);
    }
    return this.fingerprintCache;
  }

  /**
   * Computes deterministic continuous macro noise and region id strictly from (seed, cx, cy).
   */
  public sampleChunkEnvironment(
    seed: NormalizedSeedMaterial,
    cx: number,
    cy: number
  ): { regionId: string; noiseSample: Readonly<ChunkEnvironmentNoiseSample> } {
    const sx = cx * BIOME_MACRO_FREQUENCY;
    const sy = cy * BIOME_MACRO_FREQUENCY;

    const density = round4(
      fbm2D(seed.lanes, sx, sy, {
        octaves: 3,
        persistence: 0.5,
        lacunarity: 2.0,
        salt: NOISE_SALT_DENSITY,
      })
    );
    const energy = round4(
      fbm2D(seed.lanes, sx + 37.25, sy - 19.75, {
        octaves: 3,
        persistence: 0.5,
        lacunarity: 2.0,
        salt: NOISE_SALT_ENERGY,
      })
    );
    const richness = round4(
      fbm2D(seed.lanes, sx - 83.5, sy + 51.125, {
        octaves: 3,
        persistence: 0.5,
        lacunarity: 2.0,
        salt: NOISE_SALT_RICHNESS,
      })
    );

    const distanceFromOriginChunks = round4(Math.hypot(cx, cy));

    const regionX = Math.floor(cx / MACRO_REGION_SPAN_CHUNKS);
    const regionY = Math.floor(cy / MACRO_REGION_SPAN_CHUNKS);
    const regionHash = hashCoordsU32(seed.lanes, regionX, regionY, NOISE_SALT_REGION)
      .toString(16)
      .padStart(8, '0');
    const regionId = `reg_${regionX}_${regionY}_${regionHash}`;

    return {
      regionId,
      noiseSample: Object.freeze({
        density,
        energy,
        richness,
        distanceFromOriginChunks,
      }),
    };
  }

  /**
   * Pure deterministic biome selection for chunk (cx, cy).
   * Guaranteed independent of player position and chunk loading order.
   */
  public sampleBiomeAtChunk(
    seed: NormalizedSeedMaterial,
    cx: number,
    cy: number
  ): BiomeSampleResult {
    const { regionId, noiseSample } = this.sampleChunkEnvironment(seed, cx, cy);
    const ordered = this.list();

    for (const biome of ordered) {
      if (matchesSelectionRule(biome.selection, noiseSample)) {
        return { biome, regionId, noiseSample };
      }
    }

    const fallback = this.biomes.get(this.fallbackBiomeId)!;
    return { biome: fallback, regionId, noiseSample };
  }
}

export function createDefaultBiomeRegistry(): BiomeRegistry {
  return new BiomeRegistry(BUILT_IN_BIOMES, 'DEEP_SPACE');
}
