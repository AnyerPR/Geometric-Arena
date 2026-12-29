/**
 * GEOMETRIC ARENA: FRONTIER — Phase 2 Deterministic RNG & Spatial Noise
 *
 * Pure, order-independent, platform-stable deterministic hashing, PRNG,
 * and continuous 2D noise primitives.
 *
 * Guarantees:
 * - Zero usage of Math.random(), Date.now(), or process-local state.
 * - Identical outputs for identical (seed, coordinates, salt) regardless of
 *   chunk load order, player positions, or process restarts.
 */

import { createHash } from 'node:crypto';

export type WorldSeedInput = string | number;

export interface NormalizedSeedMaterial {
  readonly canonicalSeed: string;
  readonly seedHashHex: string;
  readonly lanes: readonly [number, number, number, number];
}

export interface DeterministicPrng {
  nextU32(): number;
  /** Uniform float in [0, 1). */
  nextFloat(): number;
  /** Uniform float in [min, max). */
  nextRange(min: number, max: number): number;
  /** Uniform integer in [minInclusive, maxInclusive]. */
  nextInt(minInclusive: number, maxInclusive: number): number;
}

const SEED_DOMAIN_SEPARATOR = 'geometric-arena:frontier:world-seed:v2:';

/**
 * Normalizes and validates a user/world seed into a canonical non-empty string.
 */
export function normalizeWorldSeed(raw: WorldSeedInput): string {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) {
      throw new Error(`Invalid numeric world seed: ${String(raw)}`);
    }
    return Object.is(raw, -0) ? '0' : String(raw);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      throw new Error('World seed must be a non-empty string or finite number');
    }
    if (trimmed.length > 256) {
      throw new Error('World seed exceeds maximum allowed length (256 chars)');
    }
    return trimmed;
  }
  throw new Error('World seed must be a string or finite number');
}

/**
 * Derives 128-bit (4 x uint32) deterministic seed material via SHA-256.
 */
export function deriveSeedMaterial(raw: WorldSeedInput): NormalizedSeedMaterial {
  const canonicalSeed = normalizeWorldSeed(raw);
  const digest = createHash('sha256')
    .update(`${SEED_DOMAIN_SEPARATOR}${canonicalSeed}`, 'utf8')
    .digest();

  const lanes: readonly [number, number, number, number] = Object.freeze([
    digest.readUInt32BE(0),
    digest.readUInt32BE(4),
    digest.readUInt32BE(8),
    digest.readUInt32BE(12),
  ]);

  return Object.freeze({
    canonicalSeed,
    seedHashHex: digest.toString('hex'),
    lanes,
  });
}

/**
 * 32-bit unsigned integer avalanche finalizer (MurmurHash3 / fmix32).
 */
export function fmix32(h: number): number {
  let x = h >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b) >>> 0;
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35) >>> 0;
  x ^= x >>> 16;
  return x >>> 0;
}

/**
 * Order-independent deterministic 32-bit hash for integer 2D coordinates + salt.
 * Handles negative coordinates cleanly via two's-complement uint32 coercion.
 */
export function hashCoordsU32(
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

/**
 * Maps a 32-bit unsigned integer into [0, 1).
 */
export function u32ToUnitFloat(u: number): number {
  return (u >>> 0) / 4294967296;
}

/**
 * Fast, deterministic Mulberry32 PRNG seeded with a 32-bit integer.
 */
export function createMulberry32(seedU32: number): DeterministicPrng {
  let state = seedU32 >>> 0;

  const nextU32 = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };

  const nextFloat = (): number => u32ToUnitFloat(nextU32());

  const nextRange = (min: number, max: number): number => {
    if (max <= min) return min;
    return min + nextFloat() * (max - min);
  };

  const nextInt = (minInclusive: number, maxInclusive: number): number => {
    const lo = Math.ceil(minInclusive);
    const hi = Math.floor(maxInclusive);
    if (hi <= lo) return lo;
    const span = hi - lo + 1;
    return lo + Math.floor(nextFloat() * span);
  };

  return { nextU32, nextFloat, nextRange, nextInt };
}

function quinticFade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Continuous 2D deterministic lattice value noise in [0, 1].
 */
export function valueNoise2D(
  lanes: readonly [number, number, number, number],
  x: number,
  y: number,
  salt: number
): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = x0 + 1;
  const y1 = y0 + 1;

  const tx = quinticFade(x - x0);
  const ty = quinticFade(y - y0);

  const v00 = u32ToUnitFloat(hashCoordsU32(lanes, x0, y0, salt));
  const v10 = u32ToUnitFloat(hashCoordsU32(lanes, x1, y0, salt));
  const v01 = u32ToUnitFloat(hashCoordsU32(lanes, x0, y1, salt));
  const v11 = u32ToUnitFloat(hashCoordsU32(lanes, x1, y1, salt));

  const nx0 = lerp(v00, v10, tx);
  const nx1 = lerp(v01, v11, tx);
  return lerp(nx0, nx1, ty);
}

/**
 * Deterministic 2D Fractal Brownian Motion (fBm) normalized to [0, 1].
 */
export function fbm2D(
  lanes: readonly [number, number, number, number],
  x: number,
  y: number,
  options: {
    octaves: number;
    persistence: number;
    lacunarity: number;
    salt: number;
  }
): number {
  let amplitude = 1;
  let frequency = 1;
  let sum = 0;
  let maxAmplitude = 0;

  for (let i = 0; i < options.octaves; i++) {
    const sample = valueNoise2D(
      lanes,
      x * frequency,
      y * frequency,
      (options.salt + Math.imul(i + 1, 0x9e37)) >>> 0
    );
    sum += sample * amplitude;
    maxAmplitude += amplitude;
    amplitude *= options.persistence;
    frequency *= options.lacunarity;
  }

  return maxAmplitude > 0 ? sum / maxAmplitude : 0.5;
}
