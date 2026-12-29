/**
 * ARENA MEDIEVAL — CONFIGURACIÓN COMPARTIDA, DOMINIO DE ARMAS (NV. 1–25),
 * MOVESET DE 3 ATAQUES POR ARMA, RECOMPENSAS Y PROTOCOLO DE RED
 *
 * Módulo 100% puro (sin dependencias de Phaser ni DOM) compartido entre cliente React/Phaser,
 * simulador de entrenamiento local y servidor autoritativo Colyseus/Express.
 */

export const MEDIEVAL_ROOM_NAME = 'medieval_arena_pvp' as const;

export const MEDIEVAL_MAX_PLAYERS = 2;
export const MEDIEVAL_TARGET_KILLS = 5; // 5 rondas para victoria en duelos con celebración entre rondas
export const MEDIEVAL_MATCH_DURATION_MS = 210_000; // 03:30 min
export const MEDIEVAL_PREP_LOBBY_DURATION_MS = 15_000; // 15 s de lobby de preparación 1v1
export const MEDIEVAL_PREMATCH_COUNTDOWN_MS = 3_000;
export const MEDIEVAL_ROUND_CELEBRATION_MS = 1_650; // ~1.65s de celebración/KO entre rondas
export const MEDIEVAL_ROUND_COUNTDOWN_MS = 2_400; // Cuenta regresiva previa a cada nueva ronda
export const MEDIEVAL_RESPAWN_DELAY_MS = 2_400;
export const MEDIEVAL_SPAWN_PROTECTION_MS = 1_200;
export const MEDIEVAL_FIXED_TICK_MS = 1000 / 30;
export const MEDIEVAL_PATCH_RATE_MS = 33;

// Dimensiones del Coliseo Medieval (mundo + elipse interior de combate)
export const MEDIEVAL_ARENA_WIDTH = 1600;
export const MEDIEVAL_ARENA_HEIGHT = 1120;
export const MEDIEVAL_COLISEUM_CENTER_X = MEDIEVAL_ARENA_WIDTH / 2; // 800
export const MEDIEVAL_COLISEUM_CENTER_Y = MEDIEVAL_ARENA_HEIGHT / 2; // 560
export const MEDIEVAL_COMBAT_RX = 560; // Semieje X del suelo de combate
export const MEDIEVAL_COMBAT_RY = 370; // Semieje Y del suelo de combate

export const MEDIEVAL_GLADIATOR_RADIUS = 24;
export const MEDIEVAL_BASE_MOVE_SPEED = 248; // px/s
export const MEDIEVAL_BLOCKING_MOVE_MULTIPLIER = 0.56;
export const MEDIEVAL_ATTACKING_MOVE_MULTIPLIER = 0.62;
export const MEDIEVAL_STAGGER_MOVE_MULTIPLIER = 0.62;
export const MEDIEVAL_KNOCKBACK_DECAY_PER_SEC = 9.5;

// Esquiva / Dodge táctico
export const MEDIEVAL_DODGE_STAMINA_COST = 20;
export const MEDIEVAL_DODGE_COOLDOWN_MS = 850;
export const MEDIEVAL_DODGE_INVULN_MS = 240;
export const MEDIEVAL_DODGE_IMPULSE_SPEED = 460;

// Combos encadenados en ataque normal
export const MEDIEVAL_COMBO_WINDOW_MS = 950;
export const MEDIEVAL_COMBO_DAMAGE_MULTIPLIERS: readonly [number, number, number] = [
  1.0,
  1.08,
  1.16,
];

// Defensa / Escudo y resistencia unificada
export const MEDIEVAL_GUARD_MAX_STAMINA = 100;
export const MEDIEVAL_GUARD_DRAIN_PER_SEC = 16;
export const MEDIEVAL_GUARD_REGEN_PER_SEC = 26;
export const MEDIEVAL_GUARD_REGEN_DELAY_MS = 580;
export const MEDIEVAL_GUARD_BLOCK_HALF_ANGLE_RAD = (78 * Math.PI) / 180;
export const MEDIEVAL_GUARD_BLOCK_DAMAGE_REDUCTION = 0.55; // 55% menos daño al bloquear de frente
export const MEDIEVAL_GUARD_BREAK_STUN_MS = 950;
export const MEDIEVAL_GUARD_MIN_STAMINA_TO_RAISE = 12;

// Red y seguridad de entradas (mismo rigor anti-deriva que PVP Online)
export const MEDIEVAL_NETWORK_CONFIG = {
  inputSendIntervalMs: 33,
  inputIdleKeepaliveMs: 120,
  stopConfirmDelayMs: 65,
  inputWatchdogTimeoutMs: 420,
  pingIntervalMs: 1500,
  reconnectionGraceSeconds: 15,
} as const;

// ============================================================================
// PROGRESIÓN INDEPENDIENTE DEL GLADIADOR Y LÍMITES DE ATRIBUTOS
// ============================================================================

export const MEDIEVAL_GLADIATOR_MAX_LEVEL = 30;
export const MEDIEVAL_ATTRIBUTE_POINTS_PER_LEVEL = 1;
export const MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE = 15;
export const MEDIEVAL_MIN_ATTACK_COOLDOWN_MS = 340; // Tope mínimo absoluto de cadencia

export const MEDIEVAL_BASE_HP = 240;
export const MEDIEVAL_HP_PER_VITALITY_POINT = 10; // Máx +150 HP (390 HP total)
export const MEDIEVAL_ATTACK_PCT_PER_POINT = 0.02; // +2.0% daño por punto (máx +30%)
export const MEDIEVAL_DEFENSE_PCT_PER_POINT = 0.016; // +1.6% reducción por punto (máx 24%)
export const MEDIEVAL_MAX_PASSIVE_DEFENSE_REDUCTION = 0.24;
export const MEDIEVAL_ATTACK_SPEED_PCT_PER_POINT = 0.015; // -1.5% cooldown por punto (máx -22.5%, sujeto a mínimo)

export type MedievalAttributeKey =
  | 'vitality'
  | 'attack'
  | 'defense'
  | 'attackSpeed';

export const MEDIEVAL_ATTRIBUTE_ORDER: readonly MedievalAttributeKey[] = [
  'vitality',
  'attack',
  'defense',
  'attackSpeed',
];

export interface MedievalAttributeSpec {
  readonly key: MedievalAttributeKey;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
  readonly perPointLabel: string;
  readonly maxPoints: number;
  readonly maxBonusLabel: string;
  readonly accentHex: string;
}

export const MEDIEVAL_ATTRIBUTE_SPECS: Readonly<
  Record<MedievalAttributeKey, MedievalAttributeSpec>
> = {
  vitality: {
    key: 'vitality',
    label: 'Vida',
    shortLabel: 'VIDA',
    description: 'Aumenta la salud máxima del gladiador en la arena medieval.',
    perPointLabel: `+${MEDIEVAL_HP_PER_VITALITY_POINT} HP`,
    maxPoints: MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE,
    maxBonusLabel: `+${MEDIEVAL_HP_PER_VITALITY_POINT * MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE} HP (máx. ${MEDIEVAL_BASE_HP + MEDIEVAL_HP_PER_VITALITY_POINT * MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE})`,
    accentHex: '#34d399',
  },
  attack: {
    key: 'attack',
    label: 'Ataque',
    shortLabel: 'ATAQUE',
    description: 'Incrementa moderadamente el daño infligido con armas medievales.',
    perPointLabel: '+2.0% daño',
    maxPoints: MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE,
    maxBonusLabel: '+30% daño máx.',
    accentHex: '#f87171',
  },
  defense: {
    key: 'defense',
    label: 'Defensa',
    shortLabel: 'DEFENSA',
    description: 'Reduce moderadamente el daño recibido sin volver al gladiador invulnerable.',
    perPointLabel: '+1.6% mitigación',
    maxPoints: MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE,
    maxBonusLabel: '24% mitigación máx.',
    accentHex: '#60a5fa',
  },
  attackSpeed: {
    key: 'attackSpeed',
    label: 'Velocidad de Ataque',
    shortLabel: 'VEL. ATAQUE',
    description: 'Reduce ligeramente el intervalo entre golpes respetando el tope mínimo de cadencia.',
    perPointLabel: '-1.5% enfriamiento',
    maxPoints: MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE,
    maxBonusLabel: '-22.5% (mín. 340 ms)',
    accentHex: '#fbbf24',
  },
};

export interface GladiatorAttributeAllocation {
  readonly vitality: number;
  readonly attack: number;
  readonly defense: number;
  readonly attackSpeed: number;
}

export type GladiatorColorId = 'RED' | 'GREEN' | 'PURPLE' | 'YELLOW';

export interface GladiatorColorSpec {
  readonly id: GladiatorColorId;
  readonly label: string;
  readonly hex: string;
  readonly number: number;
  readonly bodyAssetPath: string;
  readonly handAssetPath: string;
}

export const GLADIATOR_COLORS: readonly GladiatorColorSpec[] = [
  {
    id: 'RED',
    label: 'Legión Carmesí',
    hex: '#ef4444',
    number: 0xef4444,
    bodyAssetPath: '/assets/aistudio/red_character_5d6191f3.png',
    handAssetPath: '/assets/aistudio/red_hand_dc8da585.png',
  },
  {
    id: 'GREEN',
    label: 'Guardia Esmeralda',
    hex: '#22c55e',
    number: 0x22c55e,
    bodyAssetPath: '/assets/aistudio/green_character_7363e216.png',
    handAssetPath: '/assets/aistudio/green_hand_6ab66810.png',
  },
  {
    id: 'PURPLE',
    label: 'Orden Imperial',
    hex: '#a855f7',
    number: 0xa855f7,
    bodyAssetPath: '/assets/aistudio/purple_character_82957e70.png',
    handAssetPath: '/assets/aistudio/purple_hand_0c7893c1.png',
  },
  {
    id: 'YELLOW',
    label: 'Corona Solar',
    hex: '#eab308',
    number: 0xeab308,
    bodyAssetPath: '/assets/aistudio/yellow_character_dea727c1.png',
    handAssetPath: '/assets/aistudio/yellow_hand_02cea25e.png',
  },
];

export const GLADIATOR_COLOR_BY_ID: Readonly<
  Record<GladiatorColorId, GladiatorColorSpec>
> = Object.fromEntries(GLADIATOR_COLORS.map((c) => [c.id, c])) as Record<
  GladiatorColorId,
  GladiatorColorSpec
>;

export function isValidGladiatorColorId(raw: unknown): raw is GladiatorColorId {
  return (
    raw === 'RED' || raw === 'GREEN' || raw === 'PURPLE' || raw === 'YELLOW'
  );
}

// ============================================================================
// SISTEMA DE DOMINIO INDIVIDUAL DE ARMAS (NIVELES 1 A 25) Y HITOS
// ============================================================================

export const MEDIEVAL_WEAPON_MAX_LEVEL = 25;
export const MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL = 5;
export const MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL = 12;
export const MEDIEVAL_EFFICIENCY_MASTERY_LEVEL = 18;
export const MEDIEVAL_SUPREME_MASTERY_LEVEL = 25;

export const MEDIEVAL_WEAPON_BASE_UPGRADE_STEP_GOLD = 10;
export const MEDIEVAL_WEAPON_BASE_UPGRADE_STEP_ESTELAS =
  MEDIEVAL_WEAPON_BASE_UPGRADE_STEP_GOLD;

export interface WeaponLevelMilestone {
  readonly level: number;
  readonly title: string;
  readonly description: string;
}

export const MEDIEVAL_WEAPON_MILESTONES: readonly WeaponLevelMilestone[] = [
  {
    level: 1,
    title: 'Ataque Normal',
    description: 'Disponible desde el nivel 1 con combos de hasta 3 golpes.',
  },
  {
    level: MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL,
    title: 'Ataque Fuerte',
    description: 'Desbloquea el ataque fuerte propio del arma (mayor impacto y presión de escudo).',
  },
  {
    level: MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL,
    title: 'Habilidad Especial',
    description: 'Desbloquea la habilidad especial única con recarga y efecto distintivo.',
  },
  {
    level: MEDIEVAL_EFFICIENCY_MASTERY_LEVEL,
    title: 'Maestría de Eficiencia',
    description: '-10% coste de resistencia en ataques y -10% recarga de la habilidad especial.',
  },
  {
    level: MEDIEVAL_SUPREME_MASTERY_LEVEL,
    title: 'Maestría Suprema',
    description: '+12% potencia adicional en la habilidad especial y destello dorado de arma maestra.',
  },
];

/**
 * Fórmula centralizada del coste en Monedas de Oro para subir un arma del nivel `currentLevel`
 * al nivel `currentLevel + 1`.
 *
 * Para el arma básica (`costMultiplier = 1.0`):
 *  - Nv. 1 -> 2: 10 Monedas de Oro  (incremento base 10)
 *  - Nv. 2 -> 3: 30 Monedas de Oro  (+20)
 *  - Nv. 3 -> 4: 70 Monedas de Oro  (+40)
 *  - Nv. 4 -> 5: 150 Monedas de Oro (+80)
 *  - Nv. L -> L+1: 10 * (2^L - 1)
 *
 * Para otras armas se aplica un multiplicador individual suave (1.00–1.35)
 * para evitar progresiones desproporcionadas.
 */
export function calculateWeaponUpgradeCostGold(
  weaponId: MedievalWeaponId,
  currentLevel: number
): number {
  const safeLevel = Math.max(1, Math.floor(currentLevel));
  if (safeLevel >= MEDIEVAL_WEAPON_MAX_LEVEL) return 0;
  const spec = getMedievalWeaponSpec(weaponId);
  const baseSequenceCost =
    MEDIEVAL_WEAPON_BASE_UPGRADE_STEP_GOLD * (Math.pow(2, safeLevel) - 1);
  return Math.round(baseSequenceCost * spec.upgradeCostMultiplier);
}

/** Alias de compatibilidad hacia `calculateWeaponUpgradeCostGold`. */
export const calculateWeaponUpgradeCostEstelas = calculateWeaponUpgradeCostGold;

/**
 * Experiencia de arma necesaria para habilitar la mejora de `currentLevel` -> `currentLevel + 1`.
 * La mejora nunca es automática: la XP se acumula y se conserva hasta pagar Monedas de Oro.
 */
export function calculateWeaponXpForNextLevel(currentLevel: number): number {
  const safeLevel = Math.max(1, Math.floor(currentLevel));
  if (safeLevel >= MEDIEVAL_WEAPON_MAX_LEVEL) return 0;
  const delta = safeLevel - 1;
  return Math.round(60 + delta * 35 + Math.pow(delta, 1.35) * 10);
}

// ============================================================================
// CATÁLOGO DE ARMAS MEDIEVALES (3 ATAQUES ÚNICOS + PROGRESIÓN DE IDENTIDAD)
// ============================================================================

export type MedievalWeaponId =
  | 'SPEAR_BASIC'
  | 'SWORD_IRON'
  | 'DAGGER_GLADIATOR'
  | 'BATTLE_AXE'
  | 'WAR_MACE'
  | 'GREATSWORD'
  | 'ROYAL_HALBERD'
  | 'HUNTER_BOW';

export type MedievalAttackStyle =
  | 'THRUST'
  | 'SLASH'
  | 'JAB'
  | 'CLEAVE'
  | 'SMASH'
  | 'SWEEP'
  | 'RANGED';

export type MedievalAttackKind = 'NORMAL' | 'HEAVY' | 'SPECIAL';

export interface MedievalWeaponMoveSpec {
  readonly kind: MedievalAttackKind;
  readonly name: string;
  readonly description: string;
  readonly unlockLevel: number;
  readonly damageMultiplier: number;
  readonly reachBonusPx: number;
  readonly arcDegOverride?: number;
  readonly windupMs: number;
  readonly activeMs: number;
  readonly recoveryMs: number;
  readonly cooldownMs: number; // Para SPECIAL es recarga independiente; para NORMAL/HEAVY cooldown del ataque
  readonly staminaCost: number;
  readonly guardDamageMultiplier: number;
  readonly knockbackMultiplier: number;
  readonly lungeForce: number;
  readonly recoilForce?: number; // Retroceso físico aplicado al atacante al conectar un ataque fuerte cuerpo a cuerpo
  readonly pulseCount: number; // Número de pulsos de impacto independientes durante ACTIVE (combos/ráfagas)
  readonly staggerMs: number;
  readonly vfxColorHex: string;
  readonly vfxColorNumber: number;
  // Propiedades opcionales para armas a distancia (Arco y Flecha)
  readonly projectileSpeedPxPerSec?: number;
  readonly projectileCount?: number;
  readonly projectileSpreadDeg?: number;
  readonly projectileRadiusPx?: number;
  readonly maxPierceTargets?: number;
  readonly shieldPierceDamageRatio?: number;
}

// ============================================================================
// SISTEMA DE CARGA PROGRESIVA Y BALANCE DEL ARCO DE CAZADOR
// ============================================================================

export type MedievalBowChargeTier = 'QUICK' | 'MEDIUM' | 'FULL';
export type MedievalBowChargeAction = 'START' | 'RELEASE' | 'CANCEL';

export const MEDIEVAL_BOW_CHARGE_CONFIG = {
  /** 0 .. 319 ms -> Carga rápida (QUICK) */
  quickMaxMs: 320,
  /** 320 .. 779 ms -> Carga media (MEDIUM) */
  mediumMaxMs: 780,
  /** >= 780 ms -> Carga completa (FULL), potencia estrictamente acotada al 100% */
  fullChargeMs: 780,
  /** Límite duro de retención: al alcanzar 2.2 s el servidor libera automáticamente el disparo */
  maxHoldMs: 2200,
  /** A partir de 1.15 s manteniendo tensión máxima aumenta el desgaste de resistencia */
  overholdThresholdMs: 1150,
  /** Drenaje de resistencia por segundo al tensar el arco */
  chargeStaminaDrainPerSec: 7.5,
  /** Drenaje de resistencia por segundo si se retiene demasiado tiempo al máximo */
  overholdStaminaDrainPerSec: 15,
  /** Velocidad de desplazamiento reducida al tensar (arquero vulnerable de cerca) */
  chargingMoveSpeedMultiplier: 0.56,
  /** Penalización si el arquero recibe un golpe sin bloquear mientras carga */
  interruptStaggerMs: 220,
  interruptCooldownMs: 260,
  /** Penalización a quemarropa (<105 px): fuerte a media/larga distancia, vulnerable de cerca */
  closeRangePenaltyDistPx: 105,
  closeRangeDamageMultiplier: 0.78,
  /** Un escudo frontal bloquea el 80% del daño de flechas normales / salva (solo 20% residual) */
  normalArrowShieldDamageRatio: 0.2,
  /** Escalado decreciente por impacto múltiple de la misma Salva de Tres Flechas */
  volleyMultiHitMultipliers: [1.0, 0.7, 0.5] as readonly number[],
  /** Parámetros de los 3 estados de carga */
  tiers: {
    QUICK: {
      label: 'Carga rápida',
      shortLabel: 'RÁPIDA',
      minDamageMultiplier: 0.72,
      maxDamageMultiplier: 0.94,
      minSpeedPxPerSec: 650,
      maxSpeedPxPerSec: 770,
      minReachFactor: 0.64,
      maxReachFactor: 0.82,
      minGuardDamageMultiplier: 0.75,
      maxGuardDamageMultiplier: 0.96,
      minKnockbackMultiplier: 0.65,
      maxKnockbackMultiplier: 0.86,
      spreadJitterRad: 0.045,
      staggerMs: 0,
      colorHex: '#fef3c7',
      colorNumber: 0xfef3c7,
    },
    MEDIUM: {
      label: 'Carga media',
      shortLabel: 'MEDIA',
      minDamageMultiplier: 0.96,
      maxDamageMultiplier: 1.24,
      minSpeedPxPerSec: 780,
      maxSpeedPxPerSec: 915,
      minReachFactor: 0.84,
      maxReachFactor: 1.04,
      minGuardDamageMultiplier: 0.98,
      maxGuardDamageMultiplier: 1.22,
      minKnockbackMultiplier: 0.88,
      maxKnockbackMultiplier: 1.12,
      spreadJitterRad: 0.018,
      staggerMs: 0,
      colorHex: '#fbbf24',
      colorNumber: 0xfbbf24,
    },
    FULL: {
      label: 'Carga completa',
      shortLabel: 'COMPLETA',
      damageMultiplier: 1.38,
      speedPxPerSec: 980,
      reachFactor: 1.12,
      guardDamageMultiplier: 1.35,
      knockbackMultiplier: 1.25,
      spreadJitterRad: 0,
      staggerMs: 130,
      colorHex: '#a3e635',
      colorNumber: 0xa3e635,
    },
  },
} as const;

export function getBowChargeTierFromMs(chargeMs: number): MedievalBowChargeTier {
  const safe = Number.isFinite(chargeMs) ? Math.max(0, chargeMs) : 0;
  if (safe >= MEDIEVAL_BOW_CHARGE_CONFIG.fullChargeMs) return 'FULL';
  if (safe >= MEDIEVAL_BOW_CHARGE_CONFIG.quickMaxMs) return 'MEDIUM';
  return 'QUICK';
}

export function getBowChargeRatio(chargeMs: number): number {
  const safe = Number.isFinite(chargeMs) ? Math.max(0, chargeMs) : 0;
  return Math.max(
    0,
    Math.min(1, safe / Math.max(1, MEDIEVAL_BOW_CHARGE_CONFIG.fullChargeMs))
  );
}

export interface ComputedBowChargeShot {
  readonly tier: MedievalBowChargeTier;
  readonly chargeRatio: number;
  readonly effectiveChargeMs: number;
  readonly damageMultiplier: number;
  readonly speedPxPerSec: number;
  readonly reachPx: number;
  readonly guardDamageMultiplier: number;
  readonly knockbackMultiplier: number;
  readonly spreadJitterRad: number;
  readonly staggerMs: number;
}

/**
 * Fórmula autoritativa única del disparo normal cargado del Arco de Cazador.
 * Estrictamente acotada al tope `fullChargeMs` (780 ms): mantener pulsado más tiempo
 * nunca acumula potencia, velocidad ni alcance infinitos.
 */
export function computeBowNormalChargeShot(
  chargeMs: number,
  baseReachPx: number
): ComputedBowChargeShot {
  const cfg = MEDIEVAL_BOW_CHARGE_CONFIG;
  const safeMs = Number.isFinite(chargeMs) ? Math.max(0, chargeMs) : 0;
  const effectiveChargeMs = Math.min(cfg.fullChargeMs, safeMs);
  const chargeRatio = getBowChargeRatio(effectiveChargeMs);
  const tier = getBowChargeTierFromMs(effectiveChargeMs);

  if (tier === 'FULL') {
    const tSpec = cfg.tiers.FULL;
    return {
      tier: 'FULL',
      chargeRatio: 1,
      effectiveChargeMs: cfg.fullChargeMs,
      damageMultiplier: tSpec.damageMultiplier,
      speedPxPerSec: tSpec.speedPxPerSec,
      reachPx: Math.round(baseReachPx * tSpec.reachFactor),
      guardDamageMultiplier: tSpec.guardDamageMultiplier,
      knockbackMultiplier: tSpec.knockbackMultiplier,
      spreadJitterRad: tSpec.spreadJitterRad,
      staggerMs: tSpec.staggerMs,
    };
  }

  if (tier === 'MEDIUM') {
    const tSpec = cfg.tiers.MEDIUM;
    const localT = Math.max(
      0,
      Math.min(
        1,
        (effectiveChargeMs - cfg.quickMaxMs) /
          Math.max(1, cfg.fullChargeMs - cfg.quickMaxMs)
      )
    );
    const lerp = (a: number, b: number) => a + (b - a) * localT;
    return {
      tier: 'MEDIUM',
      chargeRatio,
      effectiveChargeMs,
      damageMultiplier:
        Math.round(lerp(tSpec.minDamageMultiplier, tSpec.maxDamageMultiplier) * 1000) /
        1000,
      speedPxPerSec: Math.round(
        lerp(tSpec.minSpeedPxPerSec, tSpec.maxSpeedPxPerSec)
      ),
      reachPx: Math.round(
        baseReachPx * lerp(tSpec.minReachFactor, tSpec.maxReachFactor)
      ),
      guardDamageMultiplier:
        Math.round(
          lerp(tSpec.minGuardDamageMultiplier, tSpec.maxGuardDamageMultiplier) * 1000
        ) / 1000,
      knockbackMultiplier:
        Math.round(
          lerp(tSpec.minKnockbackMultiplier, tSpec.maxKnockbackMultiplier) * 1000
        ) / 1000,
      spreadJitterRad: tSpec.spreadJitterRad * (1 - localT * 0.55),
      staggerMs: tSpec.staggerMs,
    };
  }

  const tSpec = cfg.tiers.QUICK;
  const localT = Math.max(
    0,
    Math.min(1, effectiveChargeMs / Math.max(1, cfg.quickMaxMs))
  );
  const lerp = (a: number, b: number) => a + (b - a) * localT;
  return {
    tier: 'QUICK',
    chargeRatio,
    effectiveChargeMs,
    damageMultiplier:
      Math.round(lerp(tSpec.minDamageMultiplier, tSpec.maxDamageMultiplier) * 1000) /
      1000,
    speedPxPerSec: Math.round(
      lerp(tSpec.minSpeedPxPerSec, tSpec.maxSpeedPxPerSec)
    ),
    reachPx: Math.round(
      baseReachPx * lerp(tSpec.minReachFactor, tSpec.maxReachFactor)
    ),
    guardDamageMultiplier:
      Math.round(
        lerp(tSpec.minGuardDamageMultiplier, tSpec.maxGuardDamageMultiplier) * 1000
      ) / 1000,
    knockbackMultiplier:
      Math.round(
        lerp(tSpec.minKnockbackMultiplier, tSpec.maxKnockbackMultiplier) * 1000
      ) / 1000,
    spreadJitterRad: tSpec.spreadJitterRad * (1 - localT * 0.35),
    staggerMs: tSpec.staggerMs,
  };
}

export interface MedievalWeaponLevelGrowthSpec {
  readonly identitySummary: string;
  readonly damageMaxBonusPct: number; // +14% .. +22% en Nv.25
  readonly cooldownMaxReductionPct: number; // -6% .. -13% en Nv.25 (respetando tope 340 ms)
  readonly reachMaxBonusPx: number; // +5 .. +14 px en Nv.25
  readonly staminaCostMaxReductionPct: number; // -12% .. -24% en Nv.25
  readonly guardDamageMaxBonusPct: number; // +10% .. +26% en Nv.25
  readonly recoveryMaxReductionPct: number; // -9% .. -18% en Nv.25
  readonly specialPowerMaxBonusPct: number; // +16% .. +24% en Nv.25
}

export interface MedievalWeaponSpec {
  readonly id: MedievalWeaponId;
  readonly name: string;
  readonly subtitle: string;
  readonly description: string;
  readonly traitLabel: string;
  readonly priceGold: number;
  readonly priceEstelas: number;
  readonly upgradeCostMultiplier: number;
  readonly isStarterFree: boolean;
  readonly rarity: 'INICIAL' | 'COMÚN' | 'RARO' | 'ÉPICO' | 'LEGENDARIO';
  readonly accentHex: string;
  readonly tintColor: number;
  readonly assetPath: string;
  readonly textureKey: string;
  readonly shieldAssetPath: string;
  readonly attackStyle: MedievalAttackStyle;
  readonly baseDamage: number;
  readonly reachPx: number;
  readonly arcDeg: number;
  readonly baseCooldownMs: number;
  readonly minCooldownMs: number;
  readonly windupMs: number;
  readonly activeMs: number;
  readonly recoveryMs: number;
  readonly normalStaminaCost: number;
  readonly knockbackSpeed: number;
  readonly guardDamage: number;
  readonly moveSpeedMultiplier: number;
  readonly staggerOnHitMs: number;
  readonly spriteScale: number;
  readonly growth: MedievalWeaponLevelGrowthSpec;
  readonly moves: {
    readonly NORMAL: MedievalWeaponMoveSpec;
    readonly HEAVY: MedievalWeaponMoveSpec;
    readonly SPECIAL: MedievalWeaponMoveSpec;
  };
}

export const DEFAULT_MEDIEVAL_WEAPON_ID: MedievalWeaponId = 'SPEAR_BASIC';

export const MEDIEVAL_WEAPONS_CATALOG: readonly MedievalWeaponSpec[] = [
  {
    id: 'SPEAR_BASIC',
    name: 'Lanza Básica',
    subtitle: 'Arma Inicial de Gladiador',
    description:
      'Lanza equilibrada de alcance medio-largo y estocada precisa. Competitiva en manos expertas para mantener distancia.',
    traitLabel: 'Estocada precisa · Control de distancia',
    priceGold: 0,
    priceEstelas: 0,
    upgradeCostMultiplier: 1.0,
    isStarterFree: true,
    rarity: 'INICIAL',
    accentHex: '#d6d3d1',
    tintColor: 0xe7e5e4,
    assetPath: '/assets/aistudio/weapon_spear_e9fe0e7a.png',
    textureKey: 'med-weapon-spear',
    shieldAssetPath: '/assets/aistudio/shield_curved_85c236db.png',
    attackStyle: 'THRUST',
    baseDamage: 26,
    reachPx: 104,
    arcDeg: 46,
    baseCooldownMs: 580,
    minCooldownMs: 420,
    windupMs: 110,
    activeMs: 120,
    recoveryMs: 145,
    normalStaminaCost: 8,
    knockbackSpeed: 160,
    guardDamage: 22,
    moveSpeedMultiplier: 1.0,
    staggerOnHitMs: 0,
    spriteScale: 1.12,
    growth: {
      identitySummary: 'Alcance, control de distancia y eficiencia de resistencia',
      damageMaxBonusPct: 0.15,
      cooldownMaxReductionPct: 0.09,
      reachMaxBonusPx: 14,
      staminaCostMaxReductionPct: 0.18,
      guardDamageMaxBonusPct: 0.12,
      recoveryMaxReductionPct: 0.12,
      specialPowerMaxBonusPct: 0.18,
    },
    moves: {
      NORMAL: {
        kind: 'NORMAL',
        name: 'Estocada de Guardia',
        description: 'Estocada lineal precisa con paso táctico hacia adelante y combo de 3 tiempos.',
        unlockLevel: 1,
        damageMultiplier: 1.0,
        reachBonusPx: 0,
        windupMs: 110,
        activeMs: 120,
        recoveryMs: 145,
        cooldownMs: 580,
        staminaCost: 8,
        guardDamageMultiplier: 1.0,
        knockbackMultiplier: 1.0,
        lungeForce: 115,
        pulseCount: 1,
        staggerMs: 0,
        vfxColorHex: '#fef3c7',
        vfxColorNumber: 0xfef3c7,
      },
      HEAVY: {
        kind: 'HEAVY',
        name: 'Estocada Perforante',
        description: 'Preparación firme seguida de una estocada potente de largo alcance que presiona escudos.',
        unlockLevel: MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL,
        damageMultiplier: 1.52,
        reachBonusPx: 32,
        arcDegOverride: 38,
        windupMs: 220,
        activeMs: 145,
        recoveryMs: 255,
        cooldownMs: 920,
        staminaCost: 20,
        guardDamageMultiplier: 1.65,
        knockbackMultiplier: 3.4,
        lungeForce: 265,
        recoilForce: 135,
        pulseCount: 1,
        staggerMs: 180,
        vfxColorHex: '#fbbf24',
        vfxColorNumber: 0xfbbf24,
      },
      SPECIAL: {
        kind: 'SPECIAL',
        name: 'Embestida del Legado',
        description: 'Carga veloz con doble impacto de lanza que perfora espacio y repele al rival.',
        unlockLevel: MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL,
        damageMultiplier: 0.96, // x2 pulsos = 1.92x total si conecta ambos
        reachBonusPx: 26,
        arcDegOverride: 54,
        windupMs: 180,
        activeMs: 290,
        recoveryMs: 270,
        cooldownMs: 6500,
        staminaCost: 30,
        guardDamageMultiplier: 1.25,
        knockbackMultiplier: 1.55,
        lungeForce: 430,
        pulseCount: 2,
        staggerMs: 320,
        vfxColorHex: '#38bdf8',
        vfxColorNumber: 0x38bdf8,
      },
    },
  },
  {
    id: 'SWORD_IRON',
    name: 'Espada de Acero',
    subtitle: 'Hoja Versátil de Arena',
    description:
      'Tajo horizontal amplio con recuperación ágil. Menor alcance que la lanza, pero excelente para duelos cerrados.',
    traitLabel: 'Tajo amplio 104° · Equilibrio total',
    priceGold: 650,
    priceEstelas: 650,
    upgradeCostMultiplier: 1.05,
    isStarterFree: false,
    rarity: 'COMÚN',
    accentHex: '#93c5fd',
    tintColor: 0xdbeafe,
    assetPath: '/assets/aistudio/weapon_sword_10a9ebf2.png',
    textureKey: 'med-weapon-sword',
    shieldAssetPath: '/assets/aistudio/shield_curved_85c236db.png',
    attackStyle: 'SLASH',
    baseDamage: 25,
    reachPx: 82,
    arcDeg: 104,
    baseCooldownMs: 510,
    minCooldownMs: 375,
    windupMs: 95,
    activeMs: 115,
    recoveryMs: 125,
    normalStaminaCost: 7,
    knockbackSpeed: 135,
    guardDamage: 20,
    moveSpeedMultiplier: 1.03,
    staggerOnHitMs: 0,
    spriteScale: 1.0,
    growth: {
      identitySummary: 'Equilibrio entre velocidad, daño y recuperación',
      damageMaxBonusPct: 0.18,
      cooldownMaxReductionPct: 0.11,
      reachMaxBonusPx: 8,
      staminaCostMaxReductionPct: 0.16,
      guardDamageMaxBonusPct: 0.15,
      recoveryMaxReductionPct: 0.14,
      specialPowerMaxBonusPct: 0.18,
    },
    moves: {
      NORMAL: {
        kind: 'NORMAL',
        name: 'Tajo de Arena',
        description: 'Corte diagonal ágil con excelente arco para encadenar combos.',
        unlockLevel: 1,
        damageMultiplier: 1.0,
        reachBonusPx: 0,
        windupMs: 95,
        activeMs: 115,
        recoveryMs: 125,
        cooldownMs: 510,
        staminaCost: 7,
        guardDamageMultiplier: 1.0,
        knockbackMultiplier: 1.0,
        lungeForce: 75,
        pulseCount: 1,
        staggerMs: 0,
        vfxColorHex: '#dbeafe',
        vfxColorNumber: 0xdbeafe,
      },
      HEAVY: {
        kind: 'HEAVY',
        name: 'Corte Pesado',
        description: 'Tajo profundo en arco amplio (132°) que castiga aperturas con fuerte retroceso.',
        unlockLevel: MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL,
        damageMultiplier: 1.56,
        reachBonusPx: 14,
        arcDegOverride: 132,
        windupMs: 215,
        activeMs: 145,
        recoveryMs: 235,
        cooldownMs: 880,
        staminaCost: 20,
        guardDamageMultiplier: 1.55,
        knockbackMultiplier: 3.6,
        lungeForce: 165,
        recoilForce: 130,
        pulseCount: 1,
        staggerMs: 160,
        vfxColorHex: '#60a5fa',
        vfxColorNumber: 0x60a5fa,
      },
      SPECIAL: {
        kind: 'SPECIAL',
        name: 'Secuencia de Tres Filos',
        description: 'Encadena tres cortes rápidos consecutivos mientras avanza sobre el objetivo.',
        unlockLevel: MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL,
        damageMultiplier: 0.72, // x3 pulsos = 2.16x si conecta los 3
        reachBonusPx: 12,
        arcDegOverride: 128,
        windupMs: 155,
        activeMs: 345,
        recoveryMs: 250,
        cooldownMs: 6000,
        staminaCost: 30,
        guardDamageMultiplier: 0.95,
        knockbackMultiplier: 0.95,
        lungeForce: 260,
        pulseCount: 3,
        staggerMs: 220,
        vfxColorHex: '#93c5fd',
        vfxColorNumber: 0x93c5fd,
      },
    },
  },
  {
    id: 'DAGGER_GLADIATOR',
    name: 'Daga de Gladiador',
    subtitle: 'Hoja Ligera de Presión',
    description:
      'Cadencia veloz y movilidad superior para acosar de cerca. Exige entrar en corto alcance y sacrifica daño por golpe.',
    traitLabel: '+7% movilidad · Velocidad y recuperación',
    priceGold: 850,
    priceEstelas: 850,
    upgradeCostMultiplier: 1.1,
    isStarterFree: false,
    rarity: 'RARO',
    accentHex: '#6ee7b7',
    tintColor: 0xd1fae5,
    assetPath: '/assets/aistudio/weapon_dagger_bfce3f9b.png',
    textureKey: 'med-weapon-dagger',
    shieldAssetPath: '/assets/aistudio/shield_curved_85c236db.png',
    attackStyle: 'JAB',
    baseDamage: 18,
    reachPx: 64,
    arcDeg: 68,
    baseCooldownMs: 395,
    minCooldownMs: MEDIEVAL_MIN_ATTACK_COOLDOWN_MS,
    windupMs: 65,
    activeMs: 90,
    recoveryMs: 95,
    normalStaminaCost: 5,
    knockbackSpeed: 90,
    guardDamage: 14,
    moveSpeedMultiplier: 1.07,
    staggerOnHitMs: 0,
    spriteScale: 0.88,
    growth: {
      identitySummary: 'Velocidad de ataque, recuperación ultrarrápida y bajo consumo',
      damageMaxBonusPct: 0.15,
      cooldownMaxReductionPct: 0.13,
      reachMaxBonusPx: 5,
      staminaCostMaxReductionPct: 0.24,
      guardDamageMaxBonusPct: 0.1,
      recoveryMaxReductionPct: 0.18,
      specialPowerMaxBonusPct: 0.2,
    },
    moves: {
      NORMAL: {
        kind: 'NORMAL',
        name: 'Punzón Veloz',
        description: 'Ataque rapidísimo con consumo mínimo de resistencia ideal para presionar.',
        unlockLevel: 1,
        damageMultiplier: 1.0,
        reachBonusPx: 0,
        windupMs: 65,
        activeMs: 90,
        recoveryMs: 95,
        cooldownMs: 395,
        staminaCost: 5,
        guardDamageMultiplier: 1.0,
        knockbackMultiplier: 1.0,
        lungeForce: 85,
        pulseCount: 1,
        staggerMs: 0,
        vfxColorHex: '#a7f3d0',
        vfxColorNumber: 0xa7f3d0,
      },
      HEAVY: {
        kind: 'HEAVY',
        name: 'Ataque Doble Rápido',
        description: 'Avance ágil con dos tajos cruzados en rápida sucesión.',
        unlockLevel: MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL,
        damageMultiplier: 0.92, // x2 pulsos = 1.84x
        reachBonusPx: 14,
        arcDegOverride: 88,
        windupMs: 145,
        activeMs: 195,
        recoveryMs: 185,
        cooldownMs: 740,
        staminaCost: 17,
        guardDamageMultiplier: 1.15,
        knockbackMultiplier: 2.75,
        lungeForce: 225,
        recoilForce: 115,
        pulseCount: 2,
        staggerMs: 120,
        vfxColorHex: '#34d399',
        vfxColorNumber: 0x34d399,
      },
      SPECIAL: {
        kind: 'SPECIAL',
        name: 'Ráfaga Carmesí',
        description: 'Desata cuatro estocadas frenéticas en corto alcance con gran impulso ofensivo.',
        unlockLevel: MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL,
        damageMultiplier: 0.64, // x4 pulsos = 2.56x si conecta toda la ráfaga
        reachBonusPx: 16,
        arcDegOverride: 96,
        windupMs: 125,
        activeMs: 360,
        recoveryMs: 215,
        cooldownMs: 5500,
        staminaCost: 26,
        guardDamageMultiplier: 0.85,
        knockbackMultiplier: 0.75,
        lungeForce: 300,
        pulseCount: 4,
        staggerMs: 160,
        vfxColorHex: '#10b981',
        vfxColorNumber: 0x10b981,
      },
    },
  },
  {
    id: 'BATTLE_AXE',
    name: 'Hacha de Combate',
    subtitle: 'Doble Filo Rompe-Escudos',
    description:
      'Golpe contundente que castiga severamente la guardia enemiga. Su preparación y recuperación dejan ventanas de contraataque.',
    traitLabel: 'Alto daño · Rompe-defensas',
    priceGold: 1250,
    priceEstelas: 1250,
    upgradeCostMultiplier: 1.15,
    isStarterFree: false,
    rarity: 'RARO',
    accentHex: '#fca5a5',
    tintColor: 0xfecaca,
    assetPath: '/assets/aistudio/weapon_axe_double_9519e13d.png',
    textureKey: 'med-weapon-axe-double',
    shieldAssetPath: '/assets/aistudio/shield_straight_461f37c4.png',
    attackStyle: 'CLEAVE',
    baseDamage: 34,
    reachPx: 86,
    arcDeg: 96,
    baseCooldownMs: 740,
    minCooldownMs: 530,
    windupMs: 165,
    activeMs: 130,
    recoveryMs: 215,
    normalStaminaCost: 10,
    knockbackSpeed: 210,
    guardDamage: 38,
    moveSpeedMultiplier: 0.96,
    staggerOnHitMs: 0,
    spriteScale: 1.08,
    growth: {
      identitySummary: 'Daño bruto y capacidad superior para quebrar escudos',
      damageMaxBonusPct: 0.21,
      cooldownMaxReductionPct: 0.07,
      reachMaxBonusPx: 7,
      staminaCostMaxReductionPct: 0.14,
      guardDamageMaxBonusPct: 0.25,
      recoveryMaxReductionPct: 0.1,
      specialPowerMaxBonusPct: 0.2,
    },
    moves: {
      NORMAL: {
        kind: 'NORMAL',
        name: 'Hachazo de Doble Filo',
        description: 'Corte pesado que desgasta rápidamente la guardia enemiga.',
        unlockLevel: 1,
        damageMultiplier: 1.0,
        reachBonusPx: 0,
        windupMs: 165,
        activeMs: 130,
        recoveryMs: 215,
        cooldownMs: 740,
        staminaCost: 10,
        guardDamageMultiplier: 1.0,
        knockbackMultiplier: 1.0,
        lungeForce: 75,
        pulseCount: 1,
        staggerMs: 0,
        vfxColorHex: '#fecaca',
        vfxColorNumber: 0xfecaca,
      },
      HEAVY: {
        kind: 'HEAVY',
        name: 'Golpe Descendente',
        description: 'Eleva el hacha y descarga un impacto vertical que aplasta escudos (2.1x daño a guardia).',
        unlockLevel: MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL,
        damageMultiplier: 1.62,
        reachBonusPx: 14,
        arcDegOverride: 78,
        windupMs: 270,
        activeMs: 150,
        recoveryMs: 295,
        cooldownMs: 1080,
        staminaCost: 24,
        guardDamageMultiplier: 2.1,
        knockbackMultiplier: 3.65,
        lungeForce: 155,
        recoilForce: 185,
        pulseCount: 1,
        staggerMs: 280,
        vfxColorHex: '#f87171',
        vfxColorNumber: 0xf87171,
      },
      SPECIAL: {
        kind: 'SPECIAL',
        name: 'Golpe Demoledor',
        description: 'Salto ofensivo con hendidura de 210° que destroza guardias y aturde al rival.',
        unlockLevel: MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL,
        damageMultiplier: 1.92,
        reachBonusPx: 22,
        arcDegOverride: 210,
        windupMs: 255,
        activeMs: 175,
        recoveryMs: 320,
        cooldownMs: 7500,
        staminaCost: 34,
        guardDamageMultiplier: 2.55,
        knockbackMultiplier: 1.65,
        lungeForce: 250,
        pulseCount: 1,
        staggerMs: 520,
        vfxColorHex: '#ef4444',
        vfxColorNumber: 0xef4444,
      },
    },
  },
  {
    id: 'WAR_MACE',
    name: 'Maza de Guerra',
    subtitle: 'Martillo de Impacto Sísmico',
    description:
      'Impacto demoledor con fuerte empuje, gran presión sobre escudos y breve aturdimiento de movimiento al conectar.',
    traitLabel: 'Empuje máximo · Presión sobre escudos',
    priceGold: 1650,
    priceEstelas: 1650,
    upgradeCostMultiplier: 1.2,
    isStarterFree: false,
    rarity: 'ÉPICO',
    accentHex: '#fcd34d',
    tintColor: 0xfef3c7,
    assetPath: '/assets/aistudio/weapon_hammer_a01eeee2.png',
    textureKey: 'med-weapon-hammer',
    shieldAssetPath: '/assets/aistudio/shield_straight_461f37c4.png',
    attackStyle: 'SMASH',
    baseDamage: 36,
    reachPx: 78,
    arcDeg: 88,
    baseCooldownMs: 790,
    minCooldownMs: 560,
    windupMs: 180,
    activeMs: 125,
    recoveryMs: 230,
    normalStaminaCost: 11,
    knockbackSpeed: 265,
    guardDamage: 42,
    moveSpeedMultiplier: 0.95,
    staggerOnHitMs: 420,
    spriteScale: 1.08,
    growth: {
      identitySummary: 'Impacto contundente, presión máxima a escudos y desestabilización',
      damageMaxBonusPct: 0.19,
      cooldownMaxReductionPct: 0.07,
      reachMaxBonusPx: 6,
      staminaCostMaxReductionPct: 0.14,
      guardDamageMaxBonusPct: 0.26,
      recoveryMaxReductionPct: 0.1,
      specialPowerMaxBonusPct: 0.24,
    },
    moves: {
      NORMAL: {
        kind: 'NORMAL',
        name: 'Impacto Férreo',
        description: 'Golpe contundente que empuja y ralentiza brevemente al oponente.',
        unlockLevel: 1,
        damageMultiplier: 1.0,
        reachBonusPx: 0,
        windupMs: 180,
        activeMs: 125,
        recoveryMs: 230,
        cooldownMs: 790,
        staminaCost: 11,
        guardDamageMultiplier: 1.0,
        knockbackMultiplier: 1.0,
        lungeForce: 70,
        pulseCount: 1,
        staggerMs: 420,
        vfxColorHex: '#fde68a',
        vfxColorNumber: 0xfde68a,
      },
      HEAVY: {
        kind: 'HEAVY',
        name: 'Rompe-Escudos',
        description: 'Descarga directa de maza con presión extrema sobre escudos (2.4x guardia) y fuerte empuje.',
        unlockLevel: MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL,
        damageMultiplier: 1.54,
        reachBonusPx: 14,
        arcDegOverride: 92,
        windupMs: 280,
        activeMs: 145,
        recoveryMs: 300,
        cooldownMs: 1120,
        staminaCost: 24,
        guardDamageMultiplier: 2.4,
        knockbackMultiplier: 3.8,
        lungeForce: 150,
        recoilForce: 205,
        pulseCount: 1,
        staggerMs: 620,
        vfxColorHex: '#f59e0b',
        vfxColorNumber: 0xf59e0b,
      },
      SPECIAL: {
        kind: 'SPECIAL',
        name: 'Impacto Sísmico',
        description: 'Golpea el suelo del coliseo liberando una onda de 360° que desestabiliza gravemente al rival.',
        unlockLevel: MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL,
        damageMultiplier: 1.75,
        reachBonusPx: 40,
        arcDegOverride: 360,
        windupMs: 265,
        activeMs: 185,
        recoveryMs: 325,
        cooldownMs: 7500,
        staminaCost: 35,
        guardDamageMultiplier: 2.3,
        knockbackMultiplier: 1.55,
        lungeForce: 95,
        pulseCount: 1,
        staggerMs: 850,
        vfxColorHex: '#fbbf24',
        vfxColorNumber: 0xfbbf24,
      },
    },
  },
  {
    id: 'GREATSWORD',
    name: 'Espada Pesada',
    subtitle: 'Mandoble de Barrido Amplio',
    description:
      'Hoja monumental de enorme arco y daño por golpe. Su peso reduce la velocidad de desplazamiento y exige precisión en el tiempo.',
    traitLabel: 'Barrido 122° · Potencia máxima',
    priceGold: 2200,
    priceEstelas: 2200,
    upgradeCostMultiplier: 1.28,
    isStarterFree: false,
    rarity: 'ÉPICO',
    accentHex: '#c4b5fd',
    tintColor: 0xede9fe,
    assetPath: '/assets/aistudio/weapon_longsword_5d435288.png',
    textureKey: 'med-weapon-longsword',
    shieldAssetPath: '/assets/aistudio/shield_straight_461f37c4.png',
    attackStyle: 'SWEEP',
    baseDamage: 39,
    reachPx: 108,
    arcDeg: 122,
    baseCooldownMs: 880,
    minCooldownMs: 620,
    windupMs: 210,
    activeMs: 145,
    recoveryMs: 265,
    normalStaminaCost: 11,
    knockbackSpeed: 235,
    guardDamage: 36,
    moveSpeedMultiplier: 0.92,
    staggerOnHitMs: 180,
    spriteScale: 1.18,
    growth: {
      identitySummary: 'Daño máximo por golpe y potencia devastadora en barridos',
      damageMaxBonusPct: 0.22,
      cooldownMaxReductionPct: 0.06,
      reachMaxBonusPx: 10,
      staminaCostMaxReductionPct: 0.12,
      guardDamageMaxBonusPct: 0.2,
      recoveryMaxReductionPct: 0.09,
      specialPowerMaxBonusPct: 0.22,
    },
    moves: {
      NORMAL: {
        kind: 'NORMAL',
        name: 'Barrido de Mandoble',
        description: 'Tajo monumental de gran arco que castiga cualquier mala posición.',
        unlockLevel: 1,
        damageMultiplier: 1.0,
        reachBonusPx: 0,
        windupMs: 210,
        activeMs: 145,
        recoveryMs: 265,
        cooldownMs: 880,
        staminaCost: 11,
        guardDamageMultiplier: 1.0,
        knockbackMultiplier: 1.0,
        lungeForce: 80,
        pulseCount: 1,
        staggerMs: 180,
        vfxColorHex: '#ddd6fe',
        vfxColorNumber: 0xddd6fe,
      },
      HEAVY: {
        kind: 'HEAVY',
        name: 'Corte Amplio',
        description: 'Barrido colosal de 165° con mayor alcance y enorme daño concentrado.',
        unlockLevel: MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL,
        damageMultiplier: 1.64,
        reachBonusPx: 18,
        arcDegOverride: 165,
        windupMs: 295,
        activeMs: 165,
        recoveryMs: 325,
        cooldownMs: 1200,
        staminaCost: 26,
        guardDamageMultiplier: 1.8,
        knockbackMultiplier: 3.7,
        lungeForce: 155,
        recoilForce: 195,
        pulseCount: 1,
        staggerMs: 320,
        vfxColorHex: '#a78bfa',
        vfxColorNumber: 0xa78bfa,
      },
      SPECIAL: {
        kind: 'SPECIAL',
        name: 'Juicio del Coliseo',
        description: 'Carga imponente seguida de un corte soberano de 220° con potencia máxima.',
        unlockLevel: MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL,
        damageMultiplier: 2.02,
        reachBonusPx: 24,
        arcDegOverride: 220,
        windupMs: 285,
        activeMs: 190,
        recoveryMs: 350,
        cooldownMs: 8000,
        staminaCost: 36,
        guardDamageMultiplier: 2.2,
        knockbackMultiplier: 1.65,
        lungeForce: 270,
        pulseCount: 1,
        staggerMs: 540,
        vfxColorHex: '#c084fc',
        vfxColorNumber: 0xc084fc,
      },
    },
  },
  {
    id: 'ROYAL_HALBERD',
    name: 'Alabarda Real',
    subtitle: 'Asta Imperial del Coliseo',
    description:
      'El mayor alcance cuerpo a cuerpo de la arena. Controla el espacio desde lejos, pero sufre recuperación pesada si el rival acorta distancia.',
    traitLabel: 'Alcance máximo 122 px · Control del espacio',
    priceGold: 2600,
    priceEstelas: 2600,
    upgradeCostMultiplier: 1.35,
    isStarterFree: false,
    rarity: 'LEGENDARIO',
    accentHex: '#f59e0b',
    tintColor: 0xfde68a,
    assetPath: '/assets/aistudio/weapon_pole_dcef42bd.png',
    textureKey: 'med-weapon-pole',
    shieldAssetPath: '/assets/aistudio/shield_curved_85c236db.png',
    attackStyle: 'THRUST',
    baseDamage: 32,
    reachPx: 122,
    arcDeg: 56,
    baseCooldownMs: 760,
    minCooldownMs: 540,
    windupMs: 175,
    activeMs: 135,
    recoveryMs: 225,
    normalStaminaCost: 10,
    knockbackSpeed: 195,
    guardDamage: 28,
    moveSpeedMultiplier: 0.94,
    staggerOnHitMs: 0,
    spriteScale: 1.24,
    growth: {
      identitySummary: 'Alcance supremo y control de zona con barridos imperiales',
      damageMaxBonusPct: 0.17,
      cooldownMaxReductionPct: 0.08,
      reachMaxBonusPx: 14,
      staminaCostMaxReductionPct: 0.16,
      guardDamageMaxBonusPct: 0.18,
      recoveryMaxReductionPct: 0.11,
      specialPowerMaxBonusPct: 0.2,
    },
    moves: {
      NORMAL: {
        kind: 'NORMAL',
        name: 'Pica Imperial',
        description: 'Estocada de asta larga que mantiene a raya al oponente desde gran distancia.',
        unlockLevel: 1,
        damageMultiplier: 1.0,
        reachBonusPx: 0,
        windupMs: 175,
        activeMs: 135,
        recoveryMs: 225,
        cooldownMs: 760,
        staminaCost: 10,
        guardDamageMultiplier: 1.0,
        knockbackMultiplier: 1.0,
        lungeForce: 110,
        pulseCount: 1,
        staggerMs: 0,
        vfxColorHex: '#fde68a',
        vfxColorNumber: 0xfde68a,
      },
      HEAVY: {
        kind: 'HEAVY',
        name: 'Barrido de Gran Alcance',
        description: 'Gira el asta en un barrido horizontal de 140° a distancia extendida para barrer la zona.',
        unlockLevel: MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL,
        damageMultiplier: 1.5,
        reachBonusPx: 14,
        arcDegOverride: 140,
        windupMs: 255,
        activeMs: 160,
        recoveryMs: 285,
        cooldownMs: 1060,
        staminaCost: 23,
        guardDamageMultiplier: 1.7,
        knockbackMultiplier: 3.55,
        lungeForce: 140,
        recoilForce: 165,
        pulseCount: 1,
        staggerMs: 240,
        vfxColorHex: '#fbbf24',
        vfxColorNumber: 0xfbbf24,
      },
      SPECIAL: {
        kind: 'SPECIAL',
        name: 'Torbellino Real',
        description: 'Barrido imperial de 360° en dos giros continuos que domina todo el entorno cercano.',
        unlockLevel: MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL,
        damageMultiplier: 0.96, // x2 pulsos = 1.92x en 360°
        reachBonusPx: 16,
        arcDegOverride: 360,
        windupMs: 225,
        activeMs: 320,
        recoveryMs: 300,
        cooldownMs: 7500,
        staminaCost: 34,
        guardDamageMultiplier: 1.35,
        knockbackMultiplier: 1.5,
        lungeForce: 130,
        pulseCount: 2,
        staggerMs: 320,
        vfxColorHex: '#f59e0b',
        vfxColorNumber: 0xf59e0b,
      },
    },
  },
  {
    id: 'HUNTER_BOW',
    name: 'Arco de Cazador',
    subtitle: 'Arco Recurvo de Precisión',
    description:
      'Arma táctica a distancia con tensión progresiva (carga rápida, media y completa). Letal a media y larga distancia, pero vulnerable al acoso cuerpo a cuerpo.',
    traitLabel: 'Carga progresiva · Perforante Nv.5 · Salva x3 Nv.12',
    priceGold: 1450,
    priceEstelas: 1450,
    upgradeCostMultiplier: 1.18,
    isStarterFree: false,
    rarity: 'RARO',
    accentHex: '#bef264',
    tintColor: 0xecfccb,
    assetPath: '/assets/aistudio/weapon_bow_arrow_5dfe0bd8.png',
    textureKey: 'med-weapon-bow-arrow',
    shieldAssetPath: '/assets/aistudio/shield_curved_85c236db.png',
    attackStyle: 'RANGED',
    baseDamage: 22,
    reachPx: 430,
    arcDeg: 28,
    baseCooldownMs: 650,
    minCooldownMs: 470,
    windupMs: 55,
    activeMs: 85,
    recoveryMs: 185,
    normalStaminaCost: 8,
    knockbackSpeed: 115,
    guardDamage: 18,
    moveSpeedMultiplier: 1.03,
    staggerOnHitMs: 0,
    spriteScale: 1.04,
    growth: {
      identitySummary: 'Tensión de flecha, alcance controlado y precisión letal',
      damageMaxBonusPct: 0.17,
      cooldownMaxReductionPct: 0.09,
      reachMaxBonusPx: 60,
      staminaCostMaxReductionPct: 0.16,
      guardDamageMaxBonusPct: 0.16,
      recoveryMaxReductionPct: 0.12,
      specialPowerMaxBonusPct: 0.18,
    },
    moves: {
      NORMAL: {
        kind: 'NORMAL',
        name: 'Disparo Tensado',
        description:
          'Mantén pulsado para cargar la flecha (rápida, media o completa) y suelta para disparar con mayor potencia, alcance y precisión.',
        unlockLevel: 1,
        damageMultiplier: 1.0,
        reachBonusPx: 0,
        windupMs: 55,
        activeMs: 85,
        recoveryMs: 185,
        cooldownMs: 650,
        staminaCost: 8,
        guardDamageMultiplier: 1.0,
        knockbackMultiplier: 1.0,
        lungeForce: -20,
        pulseCount: 1,
        staggerMs: 0,
        vfxColorHex: '#d9f99d',
        vfxColorNumber: 0xd9f99d,
        projectileSpeedPxPerSec: 760,
        projectileCount: 1,
        projectileSpreadDeg: 0,
        projectileRadiusPx: 9,
        maxPierceTargets: 1,
      },
      HEAVY: {
        kind: 'HEAVY',
        name: 'Disparo Perforante',
        description:
          'Flecha de alta velocidad capaz de atravesar objetivos (límite 2) y penetrar parcialmente escudos frontales con gran presión de guardia. Los pilares sólidos la detienen.',
        unlockLevel: MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL,
        damageMultiplier: 1.56,
        reachBonusPx: 105,
        arcDegOverride: 16,
        windupMs: 280,
        activeMs: 105,
        recoveryMs: 265,
        cooldownMs: 1040,
        staminaCost: 24,
        guardDamageMultiplier: 1.85,
        knockbackMultiplier: 3.6,
        lungeForce: -185,
        pulseCount: 1,
        staggerMs: 220,
        vfxColorHex: '#a3e635',
        vfxColorNumber: 0xa3e635,
        projectileSpeedPxPerSec: 1020,
        projectileCount: 1,
        projectileSpreadDeg: 0,
        projectileRadiusPx: 11,
        maxPierceTargets: 2,
        shieldPierceDamageRatio: 0.48,
      },
      SPECIAL: {
        kind: 'SPECIAL',
        name: 'Salva de Tres Flechas',
        description:
          'Retrocede tácticamente y dispara 3 flechas independientes en abanico con ángulo controlado para cubrir toda la trayectoria.',
        unlockLevel: MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL,
        damageMultiplier: 0.76, // 3 flechas con escalado equilibrado (100% / 70% / 50% al mismo objetivo)
        reachBonusPx: 55,
        arcDegOverride: 28,
        windupMs: 220,
        activeMs: 115,
        recoveryMs: 275,
        cooldownMs: 7200,
        staminaCost: 32,
        guardDamageMultiplier: 1.0,
        knockbackMultiplier: 1.0,
        lungeForce: -115,
        pulseCount: 1,
        staggerMs: 200,
        vfxColorHex: '#84cc16',
        vfxColorNumber: 0x84cc16,
        projectileSpeedPxPerSec: 850,
        projectileCount: 3,
        projectileSpreadDeg: 22,
        projectileRadiusPx: 9,
        maxPierceTargets: 1,
      },
    },
  },
];

export const MEDIEVAL_WEAPON_IDS: readonly MedievalWeaponId[] =
  MEDIEVAL_WEAPONS_CATALOG.map((w) => w.id);

export const MEDIEVAL_WEAPONS_BY_ID: Readonly<
  Record<MedievalWeaponId, MedievalWeaponSpec>
> = Object.fromEntries(
  MEDIEVAL_WEAPONS_CATALOG.map((w) => [w.id, w])
) as Record<MedievalWeaponId, MedievalWeaponSpec>;

export function isValidMedievalWeaponId(raw: unknown): raw is MedievalWeaponId {
  return typeof raw === 'string' && raw in MEDIEVAL_WEAPONS_BY_ID;
}

export function getMedievalWeaponSpec(
  weaponId: string | null | undefined
): MedievalWeaponSpec {
  if (weaponId && isValidMedievalWeaponId(weaponId)) {
    return MEDIEVAL_WEAPONS_BY_ID[weaponId];
  }
  return MEDIEVAL_WEAPONS_BY_ID[DEFAULT_MEDIEVAL_WEAPON_ID];
}

// ============================================================================
// PERFIL PERSISTENTE DE DOMINIO POR ARMA + GLADIADOR POR CUENTA
// ============================================================================

export interface MedievalWeaponMasteryEntry {
  readonly level: number; // 1 .. 25
  readonly xp: number; // XP acumulada hacia la siguiente mejora (se conserva aunque exceda el umbral)
  readonly totalXp: number;
  readonly upgradesPurchased: number;
  readonly unlockedHeavyAttack: boolean; // true a partir de nivel 5
  readonly unlockedSpecialSkill: boolean; // true a partir de nivel 12
  readonly killsWithWeapon: number;
  readonly matchesWithWeapon: number;
}

export type MedievalWeaponMasteryMap = Readonly<
  Record<MedievalWeaponId, MedievalWeaponMasteryEntry>
>;

export function createInitialWeaponMasteryEntry(): MedievalWeaponMasteryEntry {
  return {
    level: 1,
    xp: 0,
    totalXp: 0,
    upgradesPurchased: 0,
    unlockedHeavyAttack: false,
    unlockedSpecialSkill: false,
    killsWithWeapon: 0,
    matchesWithWeapon: 0,
  };
}

export function createInitialWeaponMasteryMap(): MedievalWeaponMasteryMap {
  const map: Record<string, MedievalWeaponMasteryEntry> = {};
  for (const id of MEDIEVAL_WEAPON_IDS) {
    map[id] = createInitialWeaponMasteryEntry();
  }
  return map as MedievalWeaponMasteryMap;
}

export function normalizeWeaponMasteryEntry(
  raw: Partial<MedievalWeaponMasteryEntry> | null | undefined
): MedievalWeaponMasteryEntry {
  if (!raw || typeof raw !== 'object') {
    return createInitialWeaponMasteryEntry();
  }
  const level = toSafeInt(raw.level, 1, MEDIEVAL_WEAPON_MAX_LEVEL, 1);
  // Conserva experiencia acumulada incluso si supera el requisito mientras espera pago en Estelas
  const xp =
    level >= MEDIEVAL_WEAPON_MAX_LEVEL
      ? 0
      : toSafeInt(raw.xp, 0, 5_000_000, 0);
  const totalXp = toSafeInt(raw.totalXp, xp, 20_000_000, xp);
  const upgradesPurchased = Math.max(
    level - 1,
    toSafeInt(raw.upgradesPurchased, 0, MEDIEVAL_WEAPON_MAX_LEVEL - 1, level - 1)
  );
  return {
    level,
    xp,
    totalXp,
    upgradesPurchased,
    unlockedHeavyAttack: level >= MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL,
    unlockedSpecialSkill: level >= MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL,
    killsWithWeapon: toSafeInt(raw.killsWithWeapon, 0, 10_000_000, 0),
    matchesWithWeapon: toSafeInt(raw.matchesWithWeapon, 0, 10_000_000, 0),
  };
}

export function normalizeWeaponMasteryMap(
  raw: Partial<Record<string, Partial<MedievalWeaponMasteryEntry>>> | null | undefined
): MedievalWeaponMasteryMap {
  const map: Record<string, MedievalWeaponMasteryEntry> = {};
  for (const id of MEDIEVAL_WEAPON_IDS) {
    map[id] = normalizeWeaponMasteryEntry(raw?.[id]);
  }
  return map as MedievalWeaponMasteryMap;
}

export function getWeaponMasteryEntry(
  profile: AccountGladiatorProfile | null | undefined,
  weaponId: MedievalWeaponId
): MedievalWeaponMasteryEntry {
  return profile?.weaponMastery?.[weaponId] ?? createInitialWeaponMasteryEntry();
}

export function canWeaponUpgradeNow(
  entry: MedievalWeaponMasteryEntry
): boolean {
  if (entry.level >= MEDIEVAL_WEAPON_MAX_LEVEL) return false;
  const req = calculateWeaponXpForNextLevel(entry.level);
  return req > 0 && entry.xp >= req;
}

/**
 * Añade XP a un arma específica SIN subir nunca de nivel automáticamente.
 */
export function addWeaponMasteryXp(
  entry: MedievalWeaponMasteryEntry,
  xpGainRaw: number,
  killsDelta = 0,
  matchesDelta = 0
): MedievalWeaponMasteryEntry {
  const safeXp = Math.max(
    0,
    Math.floor(Number.isFinite(xpGainRaw) ? xpGainRaw : 0)
  );
  const safeKills = Math.max(0, Math.floor(killsDelta));
  const safeMatches = Math.max(0, Math.floor(matchesDelta));

  const nextXp =
    entry.level >= MEDIEVAL_WEAPON_MAX_LEVEL ? 0 : entry.xp + safeXp;

  return {
    ...entry,
    xp: nextXp,
    totalXp: entry.totalXp + safeXp,
    killsWithWeapon: entry.killsWithWeapon + safeKills,
    matchesWithWeapon: entry.matchesWithWeapon + safeMatches,
  };
}

export interface AccountGladiatorProfile {
  readonly name: string;
  readonly colorId: GladiatorColorId;
  readonly level: number;
  readonly xp: number;
  readonly totalXp: number;
  readonly availableAttributePoints: number;
  readonly attributes: GladiatorAttributeAllocation;
  readonly ownedWeaponIds: readonly MedievalWeaponId[];
  readonly equippedWeaponId: MedievalWeaponId;
  readonly weaponMastery: MedievalWeaponMasteryMap;
  readonly wins: number;
  readonly losses: number;
  readonly draws: number;
  readonly kills: number;
  readonly deaths: number;
  readonly matchesPlayed: number;
}

export function calculateGladiatorXpForNextLevel(level: number): number {
  const safeLevel = Math.max(
    1,
    Math.min(MEDIEVAL_GLADIATOR_MAX_LEVEL, Math.floor(level))
  );
  return 100 + (safeLevel - 1) * 45;
}

export function sanitizeGladiatorName(
  raw: unknown,
  fallback = 'Gladiador'
): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 18);
  return cleaned.length >= 2 ? cleaned : fallback;
}

export function createInitialGladiatorProfile(
  defaultName = 'Gladiador'
): AccountGladiatorProfile {
  return {
    name: sanitizeGladiatorName(defaultName, 'Gladiador'),
    colorId: 'RED',
    level: 1,
    xp: 0,
    totalXp: 0,
    availableAttributePoints: 0,
    attributes: {
      vitality: 0,
      attack: 0,
      defense: 0,
      attackSpeed: 0,
    },
    ownedWeaponIds: [DEFAULT_MEDIEVAL_WEAPON_ID],
    equippedWeaponId: DEFAULT_MEDIEVAL_WEAPON_ID,
    weaponMastery: createInitialWeaponMasteryMap(),
    wins: 0,
    losses: 0,
    draws: 0,
    kills: 0,
    deaths: 0,
    matchesPlayed: 0,
  };
}

function toSafeInt(
  val: unknown,
  min: number,
  max: number,
  fallback: number
): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(val)));
}

/**
 * Normaliza y valida estrictamente el perfil del gladiador y la maestría de las 7 armas
 * al leer/escribir desde Firestore o memoria.
 */
export function normalizeGladiatorProfile(
  raw: Partial<AccountGladiatorProfile> | null | undefined,
  fallbackName = 'Gladiador'
): AccountGladiatorProfile {
  const base = createInitialGladiatorProfile(fallbackName);
  if (!raw || typeof raw !== 'object') {
    return base;
  }

  const level = toSafeInt(raw.level, 1, MEDIEVAL_GLADIATOR_MAX_LEVEL, 1);
  const xpReq = calculateGladiatorXpForNextLevel(level);
  const xp =
    level >= MEDIEVAL_GLADIATOR_MAX_LEVEL
      ? 0
      : toSafeInt(raw.xp, 0, xpReq - 1, 0);
  const totalXp = toSafeInt(raw.totalXp, xp, 10_000_000, xp);

  const rawAttr = (raw.attributes ?? {}) as Partial<GladiatorAttributeAllocation>;
  let vitality = toSafeInt(rawAttr.vitality, 0, MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE, 0);
  let attack = toSafeInt(rawAttr.attack, 0, MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE, 0);
  let defense = toSafeInt(rawAttr.defense, 0, MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE, 0);
  let attackSpeed = toSafeInt(
    rawAttr.attackSpeed,
    0,
    MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE,
    0
  );

  // Garantizar consistencia matemática: puntos gastados <= puntos totales ganados por nivel
  const totalEarnedPoints = (level - 1) * MEDIEVAL_ATTRIBUTE_POINTS_PER_LEVEL;
  let spent = vitality + attack + defense + attackSpeed;
  if (spent > totalEarnedPoints) {
    let overflow = spent - totalEarnedPoints;
    const reduce = (v: number): number => {
      const cut = Math.min(v, overflow);
      overflow -= cut;
      return v - cut;
    };
    attackSpeed = reduce(attackSpeed);
    defense = reduce(defense);
    attack = reduce(attack);
    vitality = reduce(vitality);
    spent = vitality + attack + defense + attackSpeed;
  }

  const maxAvailable = Math.max(0, totalEarnedPoints - spent);
  const availableAttributePoints = toSafeInt(
    raw.availableAttributePoints,
    0,
    maxAvailable,
    maxAvailable
  );

  const ownedSet = new Set<MedievalWeaponId>([DEFAULT_MEDIEVAL_WEAPON_ID]);
  if (Array.isArray(raw.ownedWeaponIds)) {
    for (const id of raw.ownedWeaponIds) {
      if (isValidMedievalWeaponId(id)) {
        ownedSet.add(id);
      }
    }
  }
  const ownedWeaponIds = Array.from(ownedSet);
  const equippedWeaponId =
    isValidMedievalWeaponId(raw.equippedWeaponId) &&
    ownedSet.has(raw.equippedWeaponId)
      ? raw.equippedWeaponId
      : DEFAULT_MEDIEVAL_WEAPON_ID;

  return {
    name: sanitizeGladiatorName(raw.name, fallbackName),
    colorId: isValidGladiatorColorId(raw.colorId) ? raw.colorId : 'RED',
    level,
    xp,
    totalXp,
    availableAttributePoints,
    attributes: {
      vitality,
      attack,
      defense,
      attackSpeed,
    },
    ownedWeaponIds,
    equippedWeaponId,
    weaponMastery: normalizeWeaponMasteryMap(raw.weaponMastery),
    wins: toSafeInt(raw.wins, 0, 1_000_000, 0),
    losses: toSafeInt(raw.losses, 0, 1_000_000, 0),
    draws: toSafeInt(raw.draws, 0, 1_000_000, 0),
    kills: toSafeInt(raw.kills, 0, 10_000_000, 0),
    deaths: toSafeInt(raw.deaths, 0, 10_000_000, 0),
    matchesPlayed: toSafeInt(raw.matchesPlayed, 0, 1_000_000, 0),
  };
}

/**
 * Aplica experiencia al gladiador en servidor y otorga exactamente +1 punto de atributo
 * por cada subida de nivel hasta `MEDIEVAL_GLADIATOR_MAX_LEVEL`.
 */
export function applyGladiatorXpGain(
  profile: AccountGladiatorProfile,
  xpGainRaw: number
): {
  readonly profile: AccountGladiatorProfile;
  readonly xpGranted: number;
  readonly levelsGained: number;
  readonly pointsGained: number;
} {
  const safeXp = Math.max(
    0,
    Math.floor(Number.isFinite(xpGainRaw) ? xpGainRaw : 0)
  );
  if (safeXp === 0) {
    return { profile, xpGranted: 0, levelsGained: 0, pointsGained: 0 };
  }

  let level = profile.level;
  let xp = profile.xp + safeXp;
  const totalXp = profile.totalXp + safeXp;
  let levelsGained = 0;

  while (level < MEDIEVAL_GLADIATOR_MAX_LEVEL) {
    const req = calculateGladiatorXpForNextLevel(level);
    if (xp < req) break;
    xp -= req;
    level += 1;
    levelsGained += 1;
  }

  if (level >= MEDIEVAL_GLADIATOR_MAX_LEVEL) {
    xp = 0;
  }

  const pointsGained = levelsGained * MEDIEVAL_ATTRIBUTE_POINTS_PER_LEVEL;

  return {
    profile: {
      ...profile,
      level,
      xp,
      totalXp,
      availableAttributePoints: profile.availableAttributePoints + pointsGained,
    },
    xpGranted: safeXp,
    levelsGained,
    pointsGained,
  };
}

// ============================================================================
// ESTADÍSTICAS ESCALADAS POR NIVEL DE ARMA (1..25) + ATRIBUTOS DE GLADIADOR
// ============================================================================

export interface WeaponScaledStats {
  readonly weaponId: MedievalWeaponId;
  readonly level: number;
  readonly damage: number;
  readonly reachPx: number;
  readonly arcDeg: number;
  readonly cooldownMs: number;
  readonly attacksPerSecond: number;
  readonly normalStaminaCost: number;
  readonly heavyStaminaCost: number;
  readonly specialStaminaCost: number;
  readonly guardDamage: number;
  readonly recoveryMs: number;
  readonly specialPowerMultiplier: number;
  readonly specialCooldownMs: number;
  readonly unlockedHeavyAttack: boolean;
  readonly unlockedSpecialSkill: boolean;
  readonly hasEfficiencyMastery: boolean;
  readonly hasSupremeMastery: boolean;
}

export function computeWeaponStatsAtLevel(
  weaponId: MedievalWeaponId,
  weaponLevel: number
): WeaponScaledStats {
  const spec = getMedievalWeaponSpec(weaponId);
  const lvl = toSafeInt(weaponLevel, 1, MEDIEVAL_WEAPON_MAX_LEVEL, 1);
  const t = (lvl - 1) / (MEDIEVAL_WEAPON_MAX_LEVEL - 1); // 0 en Nv.1 -> 1 en Nv.25

  const hasEfficiencyMastery = lvl >= MEDIEVAL_EFFICIENCY_MASTERY_LEVEL;
  const hasSupremeMastery = lvl >= MEDIEVAL_SUPREME_MASTERY_LEVEL;

  const damage = Math.max(
    1,
    Math.round(spec.baseDamage * (1 + spec.growth.damageMaxBonusPct * t))
  );
  const reachPx = Math.round(spec.reachPx + spec.growth.reachMaxBonusPx * t);
  const rawCooldown = Math.round(
    spec.baseCooldownMs * (1 - spec.growth.cooldownMaxReductionPct * t)
  );
  const cooldownFloor = Math.max(
    MEDIEVAL_MIN_ATTACK_COOLDOWN_MS,
    spec.minCooldownMs
  );
  const cooldownMs = Math.max(cooldownFloor, rawCooldown);
  const attacksPerSecond = Math.round((1000 / cooldownMs) * 100) / 100;

  const staminaReduction =
    spec.growth.staminaCostMaxReductionPct * t +
    (hasEfficiencyMastery ? 0.1 : 0);
  const staminaScale = Math.max(0.55, 1 - staminaReduction);

  const normalStaminaCost = Math.max(
    3,
    Math.round(spec.moves.NORMAL.staminaCost * staminaScale)
  );
  const heavyStaminaCost = Math.max(
    10,
    Math.round(spec.moves.HEAVY.staminaCost * staminaScale)
  );
  const specialStaminaCost = Math.max(
    16,
    Math.round(spec.moves.SPECIAL.staminaCost * staminaScale)
  );

  const guardDamage = Math.max(
    6,
    Math.round(spec.guardDamage * (1 + spec.growth.guardDamageMaxBonusPct * t))
  );
  const recoveryMs = Math.max(
    75,
    Math.round(spec.recoveryMs * (1 - spec.growth.recoveryMaxReductionPct * t))
  );
  const specialPowerMultiplier =
    Math.round(
      (1 +
        spec.growth.specialPowerMaxBonusPct * t +
        (hasSupremeMastery ? 0.12 : 0)) *
        100
    ) / 100;
  const specialCooldownMs = Math.max(
    3800,
    Math.round(
      spec.moves.SPECIAL.cooldownMs * (hasEfficiencyMastery ? 0.9 : 1.0)
    )
  );

  return {
    weaponId: spec.id,
    level: lvl,
    damage,
    reachPx,
    arcDeg: spec.arcDeg,
    cooldownMs,
    attacksPerSecond,
    normalStaminaCost,
    heavyStaminaCost,
    specialStaminaCost,
    guardDamage,
    recoveryMs,
    specialPowerMultiplier,
    specialCooldownMs,
    unlockedHeavyAttack: lvl >= MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL,
    unlockedSpecialSkill: lvl >= MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL,
    hasEfficiencyMastery,
    hasSupremeMastery,
  };
}

export interface GladiatorDerivedCombatStats {
  readonly maxHp: number;
  readonly damagePerHit: number;
  readonly attackMultiplier: number;
  readonly defenseReduction: number; // 0 .. 0.24
  readonly attackCooldownMs: number; // >= max(weapon.minCooldownMs, 340)
  readonly attacksPerSecond: number;
  readonly reachPx: number;
  readonly arcDeg: number;
  readonly moveSpeedPxPerSec: number;
  readonly recoveryMs: number;
  readonly windupMs: number;
  readonly activeMs: number;
  readonly guardDamage: number;
  readonly weaponLevel: number;
  readonly normalStaminaCost: number;
  readonly heavyStaminaCost: number;
  readonly specialStaminaCost: number;
  readonly specialPowerMultiplier: number;
  readonly specialCooldownMs: number;
}

export function computeGladiatorDerivedStats(
  attributes: GladiatorAttributeAllocation,
  weaponId: MedievalWeaponId,
  weaponLevel = 1
): GladiatorDerivedCombatStats {
  const weapon = getMedievalWeaponSpec(weaponId);
  const scaledWeapon = computeWeaponStatsAtLevel(weaponId, weaponLevel);

  const vit = toSafeInt(attributes.vitality, 0, MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE, 0);
  const atk = toSafeInt(attributes.attack, 0, MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE, 0);
  const def = toSafeInt(attributes.defense, 0, MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE, 0);
  const spd = toSafeInt(
    attributes.attackSpeed,
    0,
    MEDIEVAL_MAX_POINTS_PER_ATTRIBUTE,
    0
  );

  const maxHp = MEDIEVAL_BASE_HP + vit * MEDIEVAL_HP_PER_VITALITY_POINT;
  const attackMultiplier = 1 + atk * MEDIEVAL_ATTACK_PCT_PER_POINT;
  const damagePerHit = Math.max(
    1,
    Math.round(scaledWeapon.damage * attackMultiplier)
  );
  const defenseReduction = Math.min(
    MEDIEVAL_MAX_PASSIVE_DEFENSE_REDUCTION,
    def * MEDIEVAL_DEFENSE_PCT_PER_POINT
  );

  const rawCooldown = Math.round(
    scaledWeapon.cooldownMs * (1 - spd * MEDIEVAL_ATTACK_SPEED_PCT_PER_POINT)
  );
  const hardFloor = Math.max(
    MEDIEVAL_MIN_ATTACK_COOLDOWN_MS,
    weapon.minCooldownMs
  );
  const attackCooldownMs = Math.max(hardFloor, rawCooldown);

  const attacksPerSecond = Math.round((1000 / attackCooldownMs) * 100) / 100;
  const moveSpeedPxPerSec = Math.round(
    MEDIEVAL_BASE_MOVE_SPEED * weapon.moveSpeedMultiplier
  );

  return {
    maxHp,
    damagePerHit,
    attackMultiplier,
    defenseReduction,
    attackCooldownMs,
    attacksPerSecond,
    reachPx: scaledWeapon.reachPx,
    arcDeg: scaledWeapon.arcDeg,
    moveSpeedPxPerSec,
    recoveryMs: scaledWeapon.recoveryMs,
    windupMs: weapon.windupMs,
    activeMs: weapon.activeMs,
    guardDamage: scaledWeapon.guardDamage,
    weaponLevel: scaledWeapon.level,
    normalStaminaCost: scaledWeapon.normalStaminaCost,
    heavyStaminaCost: scaledWeapon.heavyStaminaCost,
    specialStaminaCost: scaledWeapon.specialStaminaCost,
    specialPowerMultiplier: scaledWeapon.specialPowerMultiplier,
    specialCooldownMs: scaledWeapon.specialCooldownMs,
  };
}

// ============================================================================
// OBSTÁCULOS Y PUNTOS DE APARICIÓN DEL COLISEO MEDIEVAL
// ============================================================================

export interface MedievalArenaObstacleSpec {
  readonly id: string;
  readonly kind: 'PILLAR' | 'BARRELS' | 'BRAZIER';
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

export const MEDIEVAL_ARENA_OBSTACLES: readonly MedievalArenaObstacleSpec[] = [
  { id: 'pillar-nw', kind: 'PILLAR', x: 545, y: 390, radius: 34 },
  { id: 'pillar-ne', kind: 'PILLAR', x: 1055, y: 390, radius: 34 },
  { id: 'pillar-sw', kind: 'PILLAR', x: 545, y: 730, radius: 34 },
  { id: 'pillar-se', kind: 'PILLAR', x: 1055, y: 730, radius: 34 },
];

export const MEDIEVAL_SPAWN_POINTS: readonly [
  { readonly x: number; readonly y: number; readonly aimAngle: number },
  { readonly x: number; readonly y: number; readonly aimAngle: number },
] = [
  { x: MEDIEVAL_COLISEUM_CENTER_X - 310, y: MEDIEVAL_COLISEUM_CENTER_Y, aimAngle: 0 },
  { x: MEDIEVAL_COLISEUM_CENTER_X + 310, y: MEDIEVAL_COLISEUM_CENTER_Y, aimAngle: Math.PI },
];

// ============================================================================
// NUEVO SISTEMA DE RECOMPENSAS DE ARENA MEDIEVAL (VICTORIA + XP GLADIADOR + XP ARMA)
// ============================================================================

export type MedievalMatchOutcome = 'WIN' | 'LOSS' | 'DRAW';

export const MEDIEVAL_VICTORY_BASE_GOLD = 20;
export const MEDIEVAL_VICTORY_BASE_ESTELAS = MEDIEVAL_VICTORY_BASE_GOLD;

/**
 * Fórmula oficial de Monedas de Oro por victoria en Arena Medieval:
 *  `20 + floor((nivelDelGladiadorAlInicio - 1) / 3)`
 *  - Niveles 1, 2, 3 -> 20 Monedas de Oro
 *  - Niveles 4, 5, 6 -> 21 Monedas de Oro
 *  - Niveles 7, 8, 9 -> 22 Monedas de Oro
 *  - Niveles 10, 11, 12 -> 23 Monedas de Oro ...
 *
 * Jugadores derrotados o empates NO reciben recompensa de victoria en Monedas de Oro (0).
 */
export function calculateMedievalVictoryGold(
  gladiatorLevelAtMatchStart: number
): number {
  const safeLevel = Math.max(
    1,
    Math.min(MEDIEVAL_GLADIATOR_MAX_LEVEL, Math.floor(gladiatorLevelAtMatchStart))
  );
  return MEDIEVAL_VICTORY_BASE_GOLD + Math.floor((safeLevel - 1) / 3);
}

export function calculateMedievalMatchGoldReward(
  outcome: MedievalMatchOutcome,
  gladiatorLevelAtMatchStart: number
): number {
  if (outcome !== 'WIN') return 0;
  return calculateMedievalVictoryGold(gladiatorLevelAtMatchStart);
}

/** Alias de compatibilidad hacia las funciones de Monedas de Oro de Arena Medieval. */
export const calculateMedievalVictoryEstelas = calculateMedievalVictoryGold;
export const calculateMedievalMatchEstelasReward = calculateMedievalMatchGoldReward;

export const MEDIEVAL_MATCH_REWARDS: Readonly<
  Record<
    MedievalMatchOutcome,
    {
      readonly goldCoins: number;
      readonly estelas: number;
      readonly baseXp: number;
      readonly xpPerKill: number;
      readonly weaponBaseXp: number;
    }
  >
> = {
  WIN: { goldCoins: MEDIEVAL_VICTORY_BASE_GOLD, estelas: 0, baseXp: 95, xpPerKill: 14, weaponBaseXp: 42 },
  LOSS: { goldCoins: 0, estelas: 0, baseXp: 55, xpPerKill: 12, weaponBaseXp: 18 },
  DRAW: { goldCoins: 0, estelas: 0, baseXp: 65, xpPerKill: 12, weaponBaseXp: 26 },
};

export function computeMedievalMatchXpReward(
  outcome: MedievalMatchOutcome,
  kills: number
): number {
  const spec = MEDIEVAL_MATCH_REWARDS[outcome];
  const safeKills = Math.max(0, Math.min(30, Math.floor(kills)));
  return spec.baseXp + safeKills * spec.xpPerKill;
}

export interface MedievalWeaponXpParticipationInput {
  readonly outcome: MedievalMatchOutcome;
  readonly kills: number;
  readonly hitsLanded: number;
  readonly blocksLanded: number;
  readonly damageDealt: number;
  readonly matchDurationMs: number;
  readonly reason: 'TIME_EXPIRED' | 'TARGET_KILLS_REACHED' | 'OPPONENT_LEFT';
  readonly repeatOpponentFactor?: number; // 1.0 normal, 0.5 / 0.15 en rematches repetidos
}

/**
 * Calcula la experiencia ganada por el arma usada en el combate medieval.
 * Exige participación real y penaliza desconexiones prematuras o farmeo entre cuentas.
 */
export function computeMedievalWeaponXpReward(
  input: MedievalWeaponXpParticipationInput
): number {
  const hits = Math.max(0, Math.floor(input.hitsLanded));
  const kills = Math.max(0, Math.min(30, Math.floor(input.kills)));
  const blocks = Math.max(0, Math.floor(input.blocksLanded));
  const dmg = Math.max(0, Math.floor(input.damageDealt));
  const durationMs = Math.max(0, Math.floor(input.matchDurationMs));

  const hasRealCombat = dmg >= 20 || hits >= 2 || kills >= 1;
  if (!hasRealCombat) return 0;

  // Bloqueo anti-farmeo por abandono inmediato sin combate real
  if (
    input.reason === 'OPPONENT_LEFT' &&
    durationMs < 10_000 &&
    hits < 3 &&
    kills < 1
  ) {
    return 0;
  }

  const base = MEDIEVAL_MATCH_REWARDS[input.outcome].weaponBaseXp;
  const participationBonus = Math.min(34, hits * 2 + kills * 6 + blocks * 2);
  const repeatFactor =
    typeof input.repeatOpponentFactor === 'number' &&
    Number.isFinite(input.repeatOpponentFactor)
      ? Math.max(0, Math.min(1, input.repeatOpponentFactor))
      : 1;

  return Math.max(0, Math.round((base + participationBonus) * repeatFactor));
}

// ============================================================================
// ENTRENAMIENTO MEDIEVAL (MODOS LOCALES Y DIFICULTADES DE IA)
// ============================================================================

export type MedievalTrainingSubMode =
  | 'FREE_PRACTICE'
  | 'VS_CPU'
  | 'CPU_VS_CPU';

export type MedievalCpuDifficulty = 'EASY' | 'NORMAL' | 'HARD';

export interface MedievalCpuDifficultySpec {
  readonly id: MedievalCpuDifficulty;
  readonly label: string;
  readonly description: string;
  readonly reactionIntervalMs: number;
  readonly blockReactionChance: number;
  readonly dodgeReactionChance: number;
  readonly heavyUseChance: number;
  readonly specialUseChance: number;
  readonly comboContinueChance: number;
  readonly punishRecoveryChance: number;
  readonly staminaReserveFloor: number;
  readonly aimJitterRad: number;
  readonly strafeWeight: number;
}

export const MEDIEVAL_CPU_DIFFICULTIES: Readonly<
  Record<MedievalCpuDifficulty, MedievalCpuDifficultySpec>
> = {
  EASY: {
    id: 'EASY',
    label: 'Fácil',
    description:
      'Reacciones más lentas, ataques menos frecuentes y comportamiento predecible para aprender distancias.',
    reactionIntervalMs: 380,
    blockReactionChance: 0.18,
    dodgeReactionChance: 0.08,
    heavyUseChance: 0.14,
    specialUseChance: 0.12,
    comboContinueChance: 0.22,
    punishRecoveryChance: 0.15,
    staminaReserveFloor: 10,
    aimJitterRad: 0.22,
    strafeWeight: 0.2,
  },
  NORMAL: {
    id: 'NORMAL',
    label: 'Normal',
    description:
      'Combina ataques y bloqueos, reacciona a tus movimientos y aprovecha aperturas claras.',
    reactionIntervalMs: 190,
    blockReactionChance: 0.52,
    dodgeReactionChance: 0.26,
    heavyUseChance: 0.34,
    specialUseChance: 0.42,
    comboContinueChance: 0.55,
    punishRecoveryChance: 0.48,
    staminaReserveFloor: 24,
    aimJitterRad: 0.09,
    strafeWeight: 0.55,
  },
  HARD: {
    id: 'HARD',
    label: 'Difícil',
    description:
      'Lectura precisa de distancia, combos efectivos, defensa reactiva, contraataques y gestión inteligente de resistencia.',
    reactionIntervalMs: 85,
    blockReactionChance: 0.78,
    dodgeReactionChance: 0.46,
    heavyUseChance: 0.46,
    specialUseChance: 0.68,
    comboContinueChance: 0.82,
    punishRecoveryChance: 0.85,
    staminaReserveFloor: 34,
    aimJitterRad: 0.025,
    strafeWeight: 0.82,
  },
};

export interface MedievalTrainingConfig {
  readonly subMode: MedievalTrainingSubMode;
  readonly playerWeaponId: MedievalWeaponId;
  readonly playerColorId: GladiatorColorId;
  readonly playerName: string;
  readonly cpu1WeaponId: MedievalWeaponId;
  readonly cpu1Difficulty: MedievalCpuDifficulty;
  readonly cpu2WeaponId: MedievalWeaponId;
  readonly cpu2Difficulty: MedievalCpuDifficulty;
  readonly allowSpecialSkills: boolean;
  readonly freePracticeDummyBehavior: 'PASSIVE' | 'GUARD' | 'LIGHT_SPAR';
}

// ============================================================================
// PROTOCOLO DE MENSAJES CLIENTE <-> SERVIDOR (ARENA MEDIEVAL)
// ============================================================================

export type MedievalPhase =
  | 'MATCHMAKING'
  | 'PREPARING'
  | 'COUNTDOWN'
  | 'IN_GAME'
  | 'ROUND_CELEBRATION'
  | 'FINISHED';

export type MedievalAttackPhase = 'IDLE' | 'WINDUP' | 'ACTIVE' | 'RECOVERY';

export const MEDIEVAL_CLIENT_MESSAGES = {
  INPUT: 'med_input',
  ATTACK: 'med_attack',
  DODGE: 'med_dodge',
  PREP_UPDATE: 'med_prep_update',
  PREP_READY: 'med_prep_ready',
  PREP_SYNC: 'med_prep_sync',
  PING: 'med_ping',
} as const;

export const MEDIEVAL_SERVER_MESSAGES = {
  COMBAT_EVENT: 'med_combat_event',
  MATCH_RESULT: 'med_match_result',
  PREP_LOBBY_STATE: 'med_prep_lobby_state',
  PONG: 'med_pong',
} as const;

export interface MedievalClientInputMessage {
  readonly seq: number;
  readonly moveX: number;
  readonly moveY: number;
  readonly aimAngle: number;
  readonly blocking: boolean;
  readonly attacking: boolean;
  readonly attackKind?: MedievalAttackKind;
  readonly dodge?: boolean;
  readonly chargingBow?: boolean;
}

export interface MedievalAttackHintMessage {
  readonly seq?: number;
  readonly aimAngle?: number;
  readonly kind?: MedievalAttackKind;
  /** Solo intención de carga para el Arco de Cazador; el servidor calcula siempre el tiempo y la potencia real */
  readonly chargeAction?: MedievalBowChargeAction;
}

export type MedievalCombatEventType =
  | 'ATTACK_SWING'
  | 'PROJECTILE_HIT_WALL'
  | 'BOW_CHARGE_INTERRUPTED'
  | 'HIT_LANDED'
  | 'HIT_BLOCKED'
  | 'GUARD_BROKEN'
  | 'DODGE_DASH'
  | 'ROUND_WON'
  | 'GLADIATOR_ELIMINATED'
  | 'GLADIATOR_RESPAWNED';

export interface MedievalCombatEventPayload {
  readonly type: MedievalCombatEventType;
  readonly x: number;
  readonly y: number;
  readonly angle?: number;
  readonly attackerSessionId?: string;
  readonly targetSessionId?: string;
  readonly weaponId?: MedievalWeaponId;
  readonly attackKind?: MedievalAttackKind;
  readonly chargeTier?: MedievalBowChargeTier;
  readonly pierced?: boolean;
  readonly comboStep?: number;
  readonly damage?: number;
  readonly blocked?: boolean;
  readonly attackId?: number;
  readonly roundNumber?: number;
  readonly winnerName?: string;
}

export interface MedievalPlayerMatchResult {
  readonly sessionId: string;
  readonly accountId: string;
  readonly isAuthenticated: boolean;
  readonly gladiatorName: string;
  readonly colorId: GladiatorColorId;
  readonly weaponId: MedievalWeaponId;
  readonly weaponLevel: number;
  readonly slotIndex: number;
  readonly kills: number;
  readonly deaths: number;
  readonly hitsLanded: number;
  readonly blocksLanded: number;
  readonly combosCompleted: number;
  readonly damageDealt: number;
  readonly outcome: MedievalMatchOutcome;
  readonly gladiatorLevelAtStart: number;
  readonly goldCoinsEarned: number;
  readonly estelasEarned: number;
  readonly xpEarned: number;
  readonly weaponXpEarned: number;
  readonly weaponCanUpgradeNow: boolean;
  readonly levelsGained: number;
  readonly newLevel: number;
  readonly availableAttributePoints: number;
  readonly persistedToAccount: boolean;
}

export interface MedievalMatchResultPayload {
  readonly matchId: string;
  readonly outcomeType: 'WIN' | 'DRAW';
  readonly winnerSessionId: string;
  readonly reason: 'TIME_EXPIRED' | 'TARGET_KILLS_REACHED' | 'OPPONENT_LEFT';
  readonly durationMs: number;
  readonly finishedAtMs: number;
  readonly isTraining?: boolean;
  readonly players: readonly MedievalPlayerMatchResult[];
}

export interface MedievalPongMessage {
  readonly clientTimeMs: number;
  readonly serverTimeMs: number;
  readonly serverTickHz: number;
  readonly staleInputsDiscarded: number;
  readonly inputTimeoutStops: number;
}
