/**
 * Configuración y lógica pura compartida (100% libre de Phaser y DOM) para la renovación
 * del modo Supervivencia (Offline y Online autoritativo).
 *
 * Incluye:
 *  - Sistema de oleadas consecutivas con transición breve y composición escalonada.
 *  - Escalado progresivo cada 3 oleadas completadas (solo vida y daño enemigo, con topes).
 *  - Drops físicos en el suelo (sin recolección automática) con TTL central y radio de recogida.
 *  - 7 Orbes temporales (4 positivos, 3 negativos) con reglas deterministas de refresco,
 *    prioridad, expiración y limpieza al salir de la partida.
 */

import type { BossArchetypeId, EnemyArchetypeId } from '../types/SimulationTypes';

// ============================================================================
// 1. CONSTANTES CENTRALES DE OLEADAS Y ESCALADO
// ============================================================================

export const SURVIVAL_WAVE_TRANSITION_MS = 3800;
export const SURVIVAL_WAVE_INITIAL_DELAY_MS = 1600;

/**
 * Escalado progresivo cada 3 oleadas completadas:
 *  - Oleadas 1-3  -> tier 0 (1.00x HP, 1.00x Daño)
 *  - Oleadas 4-6  -> tier 1 (1.18x HP, 1.12x Daño)
 *  - Oleadas 7-9  -> tier 2 (1.36x HP, 1.24x Daño)
 *  - Oleadas 10-12 -> tier 3 (1.54x HP, 1.36x Daño)
 *  ... acotado por topes superiores equilibrados; velocidad intacta (1.0x).
 */
export const SURVIVAL_SCALING_CONFIG = {
  wavesPerScalingStep: 3,
  hpBonusPerStep: 0.18,
  damageBonusPerStep: 0.12,
  maxHpMultiplier: 3.2,
  maxDamageMultiplier: 2.3,
  speedMultiplierFixed: 1.0,
} as const;

export interface SurvivalWaveScalingResult {
  readonly waveNumber: number;
  readonly scalingTier: number;
  readonly enemyHpMultiplier: number;
  readonly enemyDamageMultiplier: number;
  readonly enemySpeedMultiplier: number;
  readonly steppedUpThisWave: boolean;
}

export function computeSurvivalWaveScaling(
  waveNumber: number
): SurvivalWaveScalingResult {
  const safeWave = Math.max(1, Math.floor(Number.isFinite(waveNumber) ? waveNumber : 1));
  const tier = Math.floor((safeWave - 1) / SURVIVAL_SCALING_CONFIG.wavesPerScalingStep);
  const rawHp = 1 + tier * SURVIVAL_SCALING_CONFIG.hpBonusPerStep;
  const rawDmg = 1 + tier * SURVIVAL_SCALING_CONFIG.damageBonusPerStep;

  const enemyHpMultiplier = Number(
    Math.min(SURVIVAL_SCALING_CONFIG.maxHpMultiplier, rawHp).toFixed(3)
  );
  const enemyDamageMultiplier = Number(
    Math.min(SURVIVAL_SCALING_CONFIG.maxDamageMultiplier, rawDmg).toFixed(3)
  );
  const steppedUpThisWave =
    safeWave > 1 && (safeWave - 1) % SURVIVAL_SCALING_CONFIG.wavesPerScalingStep === 0;

  return {
    waveNumber: safeWave,
    scalingTier: tier,
    enemyHpMultiplier,
    enemyDamageMultiplier,
    enemySpeedMultiplier: SURVIVAL_SCALING_CONFIG.speedMultiplierFixed,
    steppedUpThisWave,
  };
}

export interface SurvivalWaveComposition {
  readonly waveNumber: number;
  readonly totalEnemies: number;
  readonly maxSimultaneousEnemies: number;
  readonly spawnIntervalMs: number;
  readonly archetypePool: readonly EnemyArchetypeId[];
  readonly bossArchetypeId: BossArchetypeId | null;
  readonly waveClearBonusParts: number;
  readonly waveClearBonusModules: number;
  readonly waveClearBonusXp: number;
  readonly scaling: SurvivalWaveScalingResult;
}

const SURVIVAL_BOSS_ROTATION: readonly BossArchetypeId[] = [
  'MOTHERSHIP_CRIMSON',
  'PREDATOR_VORTEX',
  'TITAN_SIEGE',
  'DESTROYER_SOLAR',
  'EYE_VOID',
];

const WAVE_ARCHETYPE_TIERS: readonly (readonly EnemyArchetypeId[])[] = [
  ['SENTINEL_SCOUT', 'INTERCEPTOR_VELOZ'],
  ['SENTINEL_SCOUT', 'INTERCEPTOR_VELOZ', 'VANGUARD_STRIKER'],
  ['SENTINEL_SCOUT', 'INTERCEPTOR_VELOZ', 'VANGUARD_STRIKER', 'COLOSO_BLINDADO'],
  [
    'SENTINEL_SCOUT',
    'INTERCEPTOR_VELOZ',
    'VANGUARD_STRIKER',
    'COLOSO_BLINDADO',
    'FRANCOTIRADOR',
  ],
];

export function buildSurvivalWaveComposition(
  waveNumber: number,
  playerCount: number = 1
): SurvivalWaveComposition {
  const safeWave = Math.max(1, Math.floor(waveNumber));
  const safePlayers = Math.max(1, Math.min(8, Math.floor(playerCount)));
  const scaling = computeSurvivalWaveScaling(safeWave);

  // Cantidad controlada por oleada (sin spam incontrolable; leve ajuste por jugadores en coop)
  const baseCount = Math.min(26, 5 + Math.floor((safeWave - 1) * 1.6));
  const coopExtra = safePlayers > 1 ? Math.min(10, (safePlayers - 1) * 2) : 0;
  const totalEnemies = baseCount + coopExtra;

  const maxSimultaneousEnemies = Math.min(
    14,
    Math.max(4, Math.min(totalEnemies, 5 + Math.floor(safeWave / 2) + Math.floor((safePlayers - 1) / 2)))
  );

  const spawnIntervalMs = Math.max(700, 1450 - safeWave * 35);

  const poolIndex = Math.min(
    WAVE_ARCHETYPE_TIERS.length - 1,
    Math.floor((safeWave - 1) / 2)
  );
  const archetypePool = WAVE_ARCHETYPE_TIERS[poolIndex];

  // Cada 3 oleadas aparece un Jefe de oleada como cierre épico del bloque
  const isBossWave = safeWave % SURVIVAL_SCALING_CONFIG.wavesPerScalingStep === 0;
  const bossIndex = Math.floor(safeWave / SURVIVAL_SCALING_CONFIG.wavesPerScalingStep) - 1;
  const bossArchetypeId = isBossWave
    ? SURVIVAL_BOSS_ROTATION[bossIndex % SURVIVAL_BOSS_ROTATION.length]
    : null;

  return {
    waveNumber: safeWave,
    totalEnemies,
    maxSimultaneousEnemies,
    spawnIntervalMs,
    archetypePool,
    bossArchetypeId,
    waveClearBonusParts: 18 + safeWave * 6,
    waveClearBonusModules: Math.min(6, 1 + Math.floor(safeWave / 3)),
    waveClearBonusXp: 35 + safeWave * 12,
    scaling,
  };
}

// ============================================================================
// 2. DROPS FÍSICOS EN EL MUNDO (SIN RECOLECCIÓN AUTOMÁTICA)
// ============================================================================

export type SurvivalDropKind =
  | 'PARTS'
  | 'MODULES'
  | 'RESOURCE_BUNDLE'
  | 'BOSS_CORE'
  | 'ORB';

export const SURVIVAL_DROP_CONFIG = {
  /** Tiempo de vida central y configurable de los drops físicos (18 segundos). */
  ttlMs: 18_000,
  /** Últimos ms en los que el drop parpadea antes de desaparecer. */
  despawnWarningMs: 4_000,
  /** Radio físico en el que el jugador debe entrar para recoger el drop. */
  pickupRadiusPx: 54,
  /** Radio visual base del drop en el mundo. */
  visualRadiusPx: 14,
  /** Máximo de drops físicos simultáneos para estabilidad y rendimiento. */
  maxActiveDrops: 48,
  /** Probabilidad base de que un enemigo normal suelte un Orbe adicional. */
  enemyOrbDropChance: 0.24,
  /** Probabilidad de que un Jefe suelte un Orbe garantizado. */
  bossOrbDropChance: 1.0,
} as const;

export interface SurvivalWorldDropData {
  readonly id: string;
  readonly kind: SurvivalDropKind;
  readonly x: number;
  readonly y: number;
  readonly parts: number;
  readonly modules: number;
  readonly orbKind: SurvivalOrbKind | null;
  readonly label: string;
  readonly colorHex: string;
  readonly createdAtMs: number;
  readonly expiresAtMs: number;
}

// ============================================================================
// 3. ORBES TEMPORALES (4 POSITIVOS + 3 NEGATIVOS)
// ============================================================================

export type SurvivalOrbKind =
  | 'COOLING'
  | 'INVULNERABILITY'
  | 'POWER'
  | 'MEGA_CANNON'
  | 'OVERLOAD'
  | 'HEAVY'
  | 'WEAKEN';

export type SurvivalOrbPolarity = 'POSITIVE' | 'NEGATIVE';

export interface SurvivalOrbDefinition {
  readonly kind: SurvivalOrbKind;
  readonly polarity: SurvivalOrbPolarity;
  readonly name: string;
  readonly shortLabel: string;
  readonly description: string;
  readonly durationMs: number;
  readonly maxDurationMs: number;
  readonly colorHex: string;
  readonly colorNumber: number;
  readonly accentHex: string;
  readonly dropWeight: number;
  readonly heatMultiplier?: number;
  readonly invulnerable?: boolean;
  readonly damageMultiplier?: number;
  readonly projectileRadiusMultiplier?: number;
  readonly fireRateMultiplier?: number;
  readonly speedMultiplier?: number;
}

export const SURVIVAL_ORBS_BY_KIND: Readonly<
  Record<SurvivalOrbKind, SurvivalOrbDefinition>
> = {
  // --- 4 ORBES POSITIVOS ---
  COOLING: {
    kind: 'COOLING',
    polarity: 'POSITIVE',
    name: 'Orbe de Refrigeración',
    shortLabel: 'REFRIG.',
    description: 'Elimina el calentamiento por disparo durante 9 s.',
    durationMs: 9_000,
    maxDurationMs: 12_000,
    colorHex: '#38bdf8',
    colorNumber: 0x38bdf8,
    accentHex: '#bae6fd',
    dropWeight: 18,
    heatMultiplier: 0,
  },
  INVULNERABILITY: {
    kind: 'INVULNERABILITY',
    polarity: 'POSITIVE',
    name: 'Orbe de Invulnerabilidad',
    shortLabel: 'INVULN.',
    description: 'Anula todo daño recibido durante 5.5 s.',
    durationMs: 5_500,
    maxDurationMs: 7_500,
    colorHex: '#fde047',
    colorNumber: 0xfde047,
    accentHex: '#fef9c3',
    dropWeight: 11,
    invulnerable: true,
  },
  POWER: {
    kind: 'POWER',
    polarity: 'POSITIVE',
    name: 'Orbe de Potencia',
    shortLabel: 'POTENCIA',
    description: '+35% daño de disparo durante 10 s.',
    durationMs: 10_000,
    maxDurationMs: 14_000,
    colorHex: '#fb923c',
    colorNumber: 0xfb923c,
    accentHex: '#fed7aa',
    dropWeight: 18,
    damageMultiplier: 1.35,
  },
  MEGA_CANNON: {
    kind: 'MEGA_CANNON',
    polarity: 'POSITIVE',
    name: 'Orbe de Megacañón',
    shortLabel: 'MEGACAÑÓN',
    description: 'Aumenta +60% el tamaño de las balas del cañón durante 10 s.',
    durationMs: 10_000,
    maxDurationMs: 14_000,
    colorHex: '#34d399',
    colorNumber: 0x34d399,
    accentHex: '#a7f3d0',
    dropWeight: 16,
    projectileRadiusMultiplier: 1.6,
  },

  // --- 3 ORBES NEGATIVOS ---
  OVERLOAD: {
    kind: 'OVERLOAD',
    polarity: 'NEGATIVE',
    name: 'Orbe de Sobrecarga',
    shortLabel: 'SOBRECARGA',
    description: 'Reduce -30% la velocidad de disparo durante 7 s.',
    durationMs: 7_000,
    maxDurationMs: 9_000,
    colorHex: '#f43f5e',
    colorNumber: 0xf43f5e,
    accentHex: '#fecdd3',
    dropWeight: 13,
    fireRateMultiplier: 0.7,
  },
  HEAVY: {
    kind: 'HEAVY',
    polarity: 'NEGATIVE',
    name: 'Orbe de Peso',
    shortLabel: 'PESO',
    description: 'Reduce -28% la velocidad de movimiento durante 7 s.',
    durationMs: 7_000,
    maxDurationMs: 9_000,
    colorHex: '#a855f7',
    colorNumber: 0xa855f7,
    accentHex: '#e9d5ff',
    dropWeight: 12,
    speedMultiplier: 0.72,
  },
  WEAKEN: {
    kind: 'WEAKEN',
    polarity: 'NEGATIVE',
    name: 'Orbe de Debilitamiento',
    shortLabel: 'DEBILITADO',
    description: 'Reduce -25% el daño de disparo durante 7 s.',
    durationMs: 7_000,
    maxDurationMs: 9_000,
    colorHex: '#94a3b8',
    colorNumber: 0x94a3b8,
    accentHex: '#cbd5e1',
    dropWeight: 12,
    damageMultiplier: 0.75,
  },
};

export const ALL_SURVIVAL_ORB_KINDS: readonly SurvivalOrbKind[] = [
  'COOLING',
  'INVULNERABILITY',
  'POWER',
  'MEGA_CANNON',
  'OVERLOAD',
  'HEAVY',
  'WEAKEN',
];

export const POSITIVE_SURVIVAL_ORB_KINDS: readonly SurvivalOrbKind[] = [
  'COOLING',
  'INVULNERABILITY',
  'POWER',
  'MEGA_CANNON',
];

export const NEGATIVE_SURVIVAL_ORB_KINDS: readonly SurvivalOrbKind[] = [
  'OVERLOAD',
  'HEAVY',
  'WEAKEN',
];

export interface ActiveSurvivalOrbEntry {
  readonly kind: SurvivalOrbKind;
  readonly polarity: SurvivalOrbPolarity;
  readonly startedAtMs: number;
  readonly expiresAtMs: number;
  readonly remainingMs: number;
  readonly durationMs: number;
}

export interface ResolvedSurvivalOrbModifiers {
  readonly heatMultiplier: number;
  readonly invulnerable: boolean;
  readonly damageMultiplier: number;
  readonly projectileRadiusMultiplier: number;
  readonly fireRateMultiplier: number;
  readonly speedMultiplier: number;
  readonly activeOrbs: readonly ActiveSurvivalOrbEntry[];
}

/**
 * Reglas de prioridad e incompatibilidad entre orbes:
 *  - POWER y WEAKEN son opuestos directos: recoger uno reemplaza limpiamente al otro.
 *  - Recoger el mismo orbe refresca y extiende de forma controlada hasta `maxDurationMs`
 *    (jamás apila multiplicadores ni duración infinita).
 */
const OPPOSITE_ORB_PAIRS: Readonly<Partial<Record<SurvivalOrbKind, SurvivalOrbKind>>> = {
  POWER: 'WEAKEN',
  WEAKEN: 'POWER',
};

export function applySurvivalOrbPickup(
  currentOrbs: ReadonlyArray<{ kind: SurvivalOrbKind; startedAtMs: number; expiresAtMs: number }>,
  orbKind: SurvivalOrbKind,
  nowMs: number
): Array<{ kind: SurvivalOrbKind; startedAtMs: number; expiresAtMs: number }> {
  const def = SURVIVAL_ORBS_BY_KIND[orbKind];
  if (!def) {
    return currentOrbs.filter((entry) => entry.expiresAtMs > nowMs);
  }

  const oppositeKind = OPPOSITE_ORB_PAIRS[orbKind];
  const next: Array<{ kind: SurvivalOrbKind; startedAtMs: number; expiresAtMs: number }> = [];
  let updatedExisting = false;

  for (const entry of currentOrbs) {
    if (entry.expiresAtMs <= nowMs) continue;
    if (oppositeKind && entry.kind === oppositeKind) {
      // Reemplazo limpio de efecto opuesto
      continue;
    }
    if (entry.kind === orbKind) {
      const currentRemaining = Math.max(0, entry.expiresAtMs - nowMs);
      const nextDuration = Math.min(
        def.maxDurationMs,
        Math.max(def.durationMs, currentRemaining + Math.round(def.durationMs * 0.45))
      );
      next.push({
        kind: orbKind,
        startedAtMs: nowMs,
        expiresAtMs: nowMs + nextDuration,
      });
      updatedExisting = true;
    } else {
      next.push(entry);
    }
  }

  if (!updatedExisting) {
    next.push({
      kind: orbKind,
      startedAtMs: nowMs,
      expiresAtMs: nowMs + def.durationMs,
    });
  }

  return next;
}

export function pruneExpiredSurvivalOrbs(
  currentOrbs: ReadonlyArray<{ kind: SurvivalOrbKind; startedAtMs: number; expiresAtMs: number }>,
  nowMs: number
): Array<{ kind: SurvivalOrbKind; startedAtMs: number; expiresAtMs: number }> {
  return currentOrbs.filter((entry) => entry.expiresAtMs > nowMs);
}

export function resolveSurvivalOrbModifiers(
  currentOrbs: ReadonlyArray<{ kind: SurvivalOrbKind; startedAtMs: number; expiresAtMs: number }>,
  nowMs: number
): ResolvedSurvivalOrbModifiers {
  let heatMultiplier = 1;
  let invulnerable = false;
  let damageMultiplier = 1;
  let projectileRadiusMultiplier = 1;
  let fireRateMultiplier = 1;
  let speedMultiplier = 1;

  const activeOrbs: ActiveSurvivalOrbEntry[] = [];

  for (const entry of currentOrbs) {
    const remainingMs = entry.expiresAtMs - nowMs;
    if (remainingMs <= 0) continue;
    const def = SURVIVAL_ORBS_BY_KIND[entry.kind];
    if (!def) continue;

    if (def.heatMultiplier !== undefined) {
      heatMultiplier = Math.min(heatMultiplier, def.heatMultiplier);
    }
    if (def.invulnerable) {
      invulnerable = true;
    }
    if (def.damageMultiplier !== undefined) {
      damageMultiplier = def.damageMultiplier;
    }
    if (def.projectileRadiusMultiplier !== undefined) {
      projectileRadiusMultiplier = Math.max(
        projectileRadiusMultiplier,
        def.projectileRadiusMultiplier
      );
    }
    if (def.fireRateMultiplier !== undefined) {
      fireRateMultiplier = Math.min(fireRateMultiplier, def.fireRateMultiplier);
    }
    if (def.speedMultiplier !== undefined) {
      speedMultiplier = Math.min(speedMultiplier, def.speedMultiplier);
    }

    activeOrbs.push({
      kind: entry.kind,
      polarity: def.polarity,
      startedAtMs: entry.startedAtMs,
      expiresAtMs: entry.expiresAtMs,
      remainingMs: Math.max(0, Math.round(remainingMs)),
      durationMs: Math.max(1, entry.expiresAtMs - entry.startedAtMs),
    });
  }

  // Acotar multiplicadores finales dentro de márgenes seguros
  damageMultiplier = Math.max(0.55, Math.min(1.5, damageMultiplier));
  projectileRadiusMultiplier = Math.max(1.0, Math.min(1.75, projectileRadiusMultiplier));
  fireRateMultiplier = Math.max(0.55, Math.min(1.3, fireRateMultiplier));
  speedMultiplier = Math.max(0.6, Math.min(1.25, speedMultiplier));

  return {
    heatMultiplier,
    invulnerable,
    damageMultiplier,
    projectileRadiusMultiplier,
    fireRateMultiplier,
    speedMultiplier,
    activeOrbs,
  };
}

export function pickWeightedSurvivalOrbKind(
  rngValue: number = Math.random(),
  positiveOnly: boolean = false
): SurvivalOrbKind {
  const pool = positiveOnly ? POSITIVE_SURVIVAL_ORB_KINDS : ALL_SURVIVAL_ORB_KINDS;
  let totalWeight = 0;
  for (const kind of pool) {
    totalWeight += SURVIVAL_ORBS_BY_KIND[kind].dropWeight;
  }
  let roll = Math.max(0, Math.min(0.999999, rngValue)) * totalWeight;
  for (const kind of pool) {
    roll -= SURVIVAL_ORBS_BY_KIND[kind].dropWeight;
    if (roll <= 0) {
      return kind;
    }
  }
  return pool[0];
}

// ============================================================================
// 4. PUNTUACIÓN CONSISTENTE DE SUPERVIVENCIA
// ============================================================================

export function computeSurvivalMatchScore(input: {
  readonly wavesCompleted: number;
  readonly enemiesDefeated: number;
  readonly bossesDefeated: number;
  readonly dropsCollected: number;
  readonly orbsCollected: number;
}): number {
  const waves = Math.max(0, Math.floor(input.wavesCompleted));
  const enemies = Math.max(0, Math.floor(input.enemiesDefeated));
  const bosses = Math.max(0, Math.floor(input.bossesDefeated));
  const drops = Math.max(0, Math.floor(input.dropsCollected));
  const orbs = Math.max(0, Math.floor(input.orbsCollected));
  return waves * 250 + enemies * 35 + bosses * 400 + drops * 10 + orbs * 25;
}

// ============================================================================
// 5. SNAPSHOT DE TELEMETRÍA DE SUPERVIVENCIA (HUD)
// ============================================================================

export type SurvivalWavePhase = 'PREPARE' | 'COMBAT' | 'TRANSITION';

export interface SurvivalHudSnapshot {
  readonly active: boolean;
  readonly waveNumber: number;
  readonly phase: SurvivalWavePhase;
  readonly scalingTier: number;
  readonly enemyHpMultiplier: number;
  readonly enemyDamageMultiplier: number;
  readonly enemiesRemainingInWave: number;
  readonly totalEnemiesInWave: number;
  readonly transitionRemainingMs: number;
  readonly bossActiveInWave: boolean;
  readonly wavesCompleted: number;
  readonly score: number;
  readonly enemiesDefeated: number;
  readonly bossesDefeated: number;
  readonly dropsCollected: number;
  readonly orbsCollected: number;
  readonly noDamageWaves: number;
  readonly activeDropCount: number;
  readonly activeOrbs: readonly ActiveSurvivalOrbEntry[];
  readonly bannerTitle: string | null;
  readonly bannerSubtitle: string | null;
  readonly bannerTone: 'INFO' | 'SUCCESS' | 'WARNING' | 'BOSS';
}
