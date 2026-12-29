import type { SpaceBlockObstacle } from '../math/SolidBlockPhysics';
import type { MovementStatsConfig } from '../types/SimulationTypes';

/**
 * CONFIGURACIÓN COMPARTIDA DEL MODO PVP 1 VS 1 (ONLINE Y CONTRA CPU) — GEOMETRIC ARENA
 *
 * Reglas invariables:
 *  - Exclusivamente 2 participantes por partida (1 vs 1).
 *  - Duración máxima oficial: 2 minutos 30 segundos (150 000 ms).
 *  - Victoria inmediata al alcanzar 10 eliminaciones (`PVP_TARGET_KILLS = 10`).
 *  - Si termina el tiempo, gana quien tenga más eliminaciones; igualados = empate.
 *  - Tras cada eliminación (antes de las 10), pausa sincronizada de 15 s (`PVP_KILL_PAUSE_DURATION_MS`)
 *    con ambos jugadores en zonas seguras opuestas, acceso a la tienda táctica y botón LISTO para
 *    reanudar de inmediato si ambos confirman antes del límite.
 *  - Recompensas competitivas exclusivas de PVP ONLINE:
 *      - Ganador: +1 punto de victoria, +100 Estelas
 *      - Perdedor: +0 puntos de victoria, +40 Estelas
 *      - Empate: +0 puntos de victoria, +20 Estelas para cada jugador
 */

export const PVP_ROOM_NAME = 'pvp_1v1' as const;
export const PVP_MAX_PLAYERS = 2 as const;

/** Eliminaciones necesarias para ganar inmediatamente la partida. */
export const PVP_TARGET_KILLS = 10 as const;

/** Duración máxima de combate de la partida PvP 1v1: 2 minutos y 30 segundos. */
export const PVP_MATCH_DURATION_MS = 150_000 as const;

/** Duración exacta del lobby de preparación compartida antes del combate (15 s). */
export const PVP_PREP_LOBBY_DURATION_MS = 15_000 as const;

/** Cuenta atrás breve inicial cuando ambos jugadores están listos. */
export const PVP_PREMATCH_COUNTDOWN_MS = 3_000 as const;

/** Pausa máxima tras cada eliminación para zonas seguras + tienda táctica (15 s, reanudable antes si ambos están listos). */
export const PVP_KILL_PAUSE_DURATION_MS = 15_000 as const;

/** Tiempo de reaparición heredado (mantenido para compatibilidad de constantes). */
export const PVP_RESPAWN_DELAY_MS = 2_000 as const;

/** Escudo breve al reanudar ronda o reaparecer. */
export const PVP_SPAWN_SHIELD_MS = 1_400 as const;

/** Tiempo exacto de detonación de las balas pegadizas tras adherirse (1.0 s). */
export const PVP_STICKY_DETONATION_MS = 1_000 as const;

/** Frecuencia autoritativa de simulación PvP (30 Hz) y envío de parches sincronizado (30 Hz). */
export const PVP_SIMULATION_TICK_HZ = 30 as const;
export const PVP_FIXED_TICK_MS = 1000 / PVP_SIMULATION_TICK_HZ;
export const PVP_PATCH_RATE_MS = 33 as const;

export type PvpPhase =
  | 'MATCHMAKING'
  | 'PREPARING'
  | 'COUNTDOWN'
  | 'IN_GAME'
  | 'ROUND_PAUSE'
  | 'FINISHED';

export type PvpMatchOutcome = 'NONE' | 'WIN' | 'DRAW';
export type PvpPlayerOutcome = 'WIN' | 'LOSS' | 'DRAW';

export type PvpAmmoType = 'NORMAL' | 'RICOCHET' | 'AREA' | 'STICKY';
export type PvpTankId = 'STANDARD' | 'VANGUARD' | 'STRIKER' | 'AEGIS';
export type PvpShopCategory = 'TANK' | 'UPGRADE' | 'ABILITY' | 'AMMO';

export type PvpShopItemId =
  | 'TANK_VANGUARD'
  | 'TANK_STRIKER'
  | 'TANK_AEGIS'
  | 'UPG_HULL'
  | 'UPG_MOBILITY'
  | 'UPG_DAMAGE'
  | 'UPG_FIRE_RATE'
  | 'UPG_SHIELD'
  | 'ABL_PARRY'
  | 'ABL_LASER'
  | 'ABL_COOLDOWN'
  | 'ABL_SHIELD_EFF'
  | 'AMMO_RICOCHET'
  | 'AMMO_AREA'
  | 'AMMO_STICKY';

export interface PvpRewardGrant {
  readonly outcome: PvpPlayerOutcome;
  readonly victoryPoints: number;
  readonly estelas: number;
}

export const PVP_REWARDS: Readonly<Record<PvpPlayerOutcome, PvpRewardGrant>> = {
  WIN: {
    outcome: 'WIN',
    victoryPoints: 1,
    estelas: 100,
  },
  LOSS: {
    outcome: 'LOSS',
    victoryPoints: 0,
    estelas: 40,
  },
  DRAW: {
    outcome: 'DRAW',
    victoryPoints: 0,
    estelas: 20,
  },
};

export interface PvpArenaBlockSpec extends SpaceBlockObstacle {
  readonly shape: 'SQUARE' | 'PENTAGON' | 'TRIANGLE';
  readonly fillHex: number;
  readonly strokeHex: number;
}

export const PVP_ARENA_WIDTH = 2200 as const;
export const PVP_ARENA_HEIGHT = 1600 as const;

export const PVP_PLAYER_MAX_HP = 120 as const;
export const PVP_PLAYER_BASE_SHIELD = 30 as const;
export const PVP_PLAYER_RADIUS = 24 as const;
export const PVP_AIM_TURN_LERP = 0.34 as const;

export const PVP_MOVEMENT_STATS: MovementStatsConfig = {
  maxSpeed: 335,
  acceleration: 1420,
  drag: 820,
  hullTurnLerp: 0.22,
};

export const PVP_COMBAT_CONFIG = {
  projectileSpeed: 790,
  projectileDamage: 24,
  projectileRadius: 7,
  projectileLifetimeMs: 1750,
  fireCooldownMs: 220,
  muzzleOffsetPx: 30,
  dashCooldownMs: 2600,
  dashImpulseSpeed: 780,
  /** Duración del impulso sostenido del dash (SHIFT) para un desplazamiento notorio sin atravesar bloques. */
  dashBurstDurationMs: 190,
  maxActiveProjectilesPerPlayer: 10,
  shieldRegenDelayMs: 3600,
  baseShieldRegenPerSec: 8,
} as const;

/**
 * Configuración del Láser de Combate Cuerpo a Cuerpo + Parry de precisión.
 */
export const PVP_LASER_PARRY_CONFIG = {
  /** Alcance base del haz láser cuerpo a cuerpo (px). */
  baseReachPx: 84,
  /** Incremento de alcance por nivel de la mejora ABL_LASER (px). */
  reachBonusPerTierPx: 12,
  /** Semi-ángulo del arco de barrido láser / parry (rad). */
  baseArcHalfAngleRad: 0.50,
  /** Duración visual y de golpe activo del láser (ms). */
  activeDurationMs: 220,
  /** Ventana exacta de parry desde la activación (ms). Activar antes o después no desvía. */
  baseParryWindowMs: 195,
  /** Daño cuerpo a cuerpo base del láser. */
  baseMeleeDamage: 34,
  /** Enfriamiento base ágil para permitir reacciones rápidas sin abuso (ms). */
  baseCooldownMs: 850,
  /** Multiplicador de velocidad al devolver un proyectil desviado. */
  deflectedSpeedMultiplier: 1.25,
  /** Multiplicador de daño base al devolver un proyectil desviado. */
  deflectedDamageMultiplier: 1.18,
} as const;

export type PvpTankAbilityKind =
  | 'KINETIC_IMPULSE'
  | 'DEVASTATOR_CANNON'
  | 'KINETIC_OVERDRIVE'
  | 'ENERGY_SHIELD';

export interface PvpTankAbilitySpec {
  readonly kind: PvpTankAbilityKind;
  readonly name: string;
  readonly shortLabel: string;
  readonly description: string;
  readonly durationMs: number;
  readonly cooldownMs: number;
  readonly accentHex: number;
  readonly speedMultiplier?: number;
  readonly fireRateMultiplier?: number;
  readonly impulseSpeedPxPerSec?: number;
  readonly impulseBurstMs?: number;
  readonly knockbackForcePxPerSec?: number;
  readonly collisionDamage?: number;
  readonly shieldCapacity?: number;
  readonly devastatorDamage?: number;
  readonly devastatorSpeed?: number;
  readonly devastatorRadius?: number;
  readonly devastatorBlastRadius?: number;
  readonly devastatorLifetimeMs?: number;
  readonly devastatorRecoilPxPerSec?: number;
}

/**
 * Habilidades especiales de tanque activables con [ESPACIO] en PvP,
 * fieles a cada chasis de los demás modos de Geometric Arena.
 */
export const PVP_TANK_ABILITIES: Readonly<Record<PvpTankId, PvpTankAbilitySpec>> = {
  STANDARD: {
    kind: 'KINETIC_IMPULSE',
    name: 'Impulso Cinético',
    shortLabel: 'Impulso',
    description:
      'Aceleración cinética direccional (+38% vel. durante 1.6s) con onda de choque que empuja y daña al rival cercano.',
    durationMs: 1600,
    cooldownMs: 5500,
    accentHex: 0x38bdf8,
    speedMultiplier: 1.38,
    impulseSpeedPxPerSec: 650,
    impulseBurstMs: 260,
    knockbackForcePxPerSec: 480,
    collisionDamage: 22,
  },
  VANGUARD: {
    kind: 'DEVASTATOR_CANNON',
    name: 'Cañón Devastador',
    shortLabel: 'Devastador',
    description:
      'Carga durante 0.55s y dispara un proyectil de plasma pesado (58 DMG + explosión radial de 125 px).',
    durationMs: 550,
    cooldownMs: 7500,
    accentHex: 0xc084fc,
    devastatorDamage: 58,
    devastatorSpeed: 960,
    devastatorRadius: 15,
    devastatorBlastRadius: 125,
    devastatorLifetimeMs: 1850,
    devastatorRecoilPxPerSec: 155,
  },
  STRIKER: {
    kind: 'KINETIC_OVERDRIVE',
    name: 'Sobrecarga Cinética',
    shortLabel: 'Sobrecarga',
    description:
      'Aumenta la velocidad máxima (+32%) y la cadencia de disparo (x1.55) durante 3.4s.',
    durationMs: 3400,
    cooldownMs: 8000,
    accentHex: 0x22d3ee,
    speedMultiplier: 1.32,
    fireRateMultiplier: 1.55,
  },
  AEGIS: {
    kind: 'ENERGY_SHIELD',
    name: 'Escudo de Energía',
    shortLabel: 'Escudo',
    description:
      'Despliega un domo octogonal durante 4.2s que absorbe hasta 80 HP de daño entrante.',
    durationMs: 4200,
    cooldownMs: 8500,
    accentHex: 0x34d399,
    shieldCapacity: 80,
  },
};

export function getPvpTankAbilitySpec(tankId: PvpTankId): PvpTankAbilitySpec {
  return PVP_TANK_ABILITIES[tankId] ?? PVP_TANK_ABILITIES.STANDARD;
}

/**
 * Economía temporal exclusiva de cada partida PvP (nunca toca Estelas permanentes).
 */
export const PVP_ECONOMY_CONFIG = {
  startingCredits: 130,
  killBonusCredits: 105,
  roundStipendCredits: 75,
  parryBonusCredits: 25,
} as const;

export interface PvpSafeZoneSpec {
  readonly slotIndex: 0 | 1;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly spawnX: number;
  readonly spawnY: number;
  readonly spawnAngle: number;
  readonly label: string;
}

/**
 * Zonas seguras en extremos opuestos de la arena usadas durante la pausa de 7 segundos.
 */
export const PVP_SAFE_ZONES: readonly [PvpSafeZoneSpec, PvpSafeZoneSpec] = [
  {
    slotIndex: 0,
    x: 40,
    y: PVP_ARENA_HEIGHT / 2 - 220,
    width: 240,
    height: 440,
    spawnX: 160,
    spawnY: PVP_ARENA_HEIGHT / 2,
    spawnAngle: 0,
    label: 'ZONA SEGURA OESTE',
  },
  {
    slotIndex: 1,
    x: PVP_ARENA_WIDTH - 280,
    y: PVP_ARENA_HEIGHT / 2 - 220,
    width: 240,
    height: 440,
    spawnX: PVP_ARENA_WIDTH - 160,
    spawnY: PVP_ARENA_HEIGHT / 2,
    spawnAngle: Math.PI,
    label: 'ZONA SEGURA ESTE',
  },
];

export function isPointInPvpSafeZone(x: number, y: number): boolean {
  for (const z of PVP_SAFE_ZONES) {
    if (x >= z.x && x <= z.x + z.width && y >= z.y && y <= z.y + z.height) {
      return true;
    }
  }
  return false;
}

export interface PvpAmmoConfig {
  readonly id: PvpAmmoType;
  readonly name: string;
  readonly shortLabel: string;
  readonly description: string;
  readonly hotkey: '1' | '2' | '3' | '4';
  readonly infinite: boolean;
  readonly price: number;
  readonly packAmount: number;
  readonly maxReserve: number;
  readonly damage: number;
  readonly speed: number;
  readonly radius: number;
  readonly lifetimeMs: number;
  readonly fireCooldownMs: number;
  readonly maxBounces: number;
  readonly explosionRadius: number;
  readonly minFalloffRatio: number;
  readonly stickyFuseMs: number;
  readonly stickySplashRadius: number;
  readonly colorHex: number;
  readonly glowHex: number;
}

export const PVP_AMMO_ORDER: readonly PvpAmmoType[] = [
  'NORMAL',
  'RICOCHET',
  'AREA',
  'STICKY',
];

/**
 * Cicla entre los tipos de munición disponibles (Normal siempre disponible + especiales con stock > 0).
 * Usado por la rueda del ratón en PVP ONLINE y PVP CONTRA CPU.
 */
export function cycleAvailablePvpAmmo(
  current: PvpAmmoType,
  reserves: Readonly<{ RICOCHET: number; AREA: number; STICKY: number }>,
  direction: 1 | -1
): PvpAmmoType {
  const available: PvpAmmoType[] = ['NORMAL'];
  if (reserves.RICOCHET > 0) available.push('RICOCHET');
  if (reserves.AREA > 0) available.push('AREA');
  if (reserves.STICKY > 0) available.push('STICKY');

  if (available.length <= 1) {
    return 'NORMAL';
  }
  const idx = available.indexOf(current);
  const startIdx = idx >= 0 ? idx : 0;
  const nextIdx = (startIdx + direction + available.length) % available.length;
  return available[nextIdx];
}

export const PVP_AMMO_CONFIGS: Readonly<Record<PvpAmmoType, PvpAmmoConfig>> = {
  NORMAL: {
    id: 'NORMAL',
    name: 'Balas de Cañón Normales',
    shortLabel: 'Normal',
    description: 'Proyectiles estándar equilibrados con daño directo y reserva ilimitada.',
    hotkey: '1',
    infinite: true,
    price: 0,
    packAmount: 0,
    maxReserve: 0,
    damage: 24,
    speed: 790,
    radius: 7,
    lifetimeMs: 1750,
    fireCooldownMs: 220,
    maxBounces: 0,
    explosionRadius: 0,
    minFalloffRatio: 1,
    stickyFuseMs: 0,
    stickySplashRadius: 0,
    colorHex: 0x67e8f9,
    glowHex: 0x06b6d4,
  },
  RICOCHET: {
    id: 'RICOCHET',
    name: 'Balas de Rebote',
    shortLabel: 'Rebote',
    description:
      'Rebotan hasta 3 veces en bloques y paredes para golpear objetivos tras cobertura.',
    hotkey: '2',
    infinite: false,
    price: 65,
    packAmount: 14,
    maxReserve: 28,
    damage: 26,
    speed: 820,
    radius: 7,
    lifetimeMs: 2350,
    fireCooldownMs: 280,
    maxBounces: 3,
    explosionRadius: 0,
    minFalloffRatio: 1,
    stickyFuseMs: 0,
    stickySplashRadius: 0,
    colorHex: 0x34d399,
    glowHex: 0x10b981,
  },
  AREA: {
    id: 'AREA',
    name: 'Balas con Daño de Área',
    shortLabel: 'Área',
    description:
      'Detonan al impactar generando una onda expansiva cuyo daño depende de la cercanía.',
    hotkey: '3',
    infinite: false,
    price: 80,
    packAmount: 10,
    maxReserve: 20,
    damage: 34,
    speed: 650,
    radius: 9,
    lifetimeMs: 1650,
    fireCooldownMs: 420,
    maxBounces: 0,
    explosionRadius: 138,
    minFalloffRatio: 0.3,
    stickyFuseMs: 0,
    stickySplashRadius: 0,
    colorHex: 0xfb923c,
    glowHex: 0xf97316,
  },
  STICKY: {
    id: 'STICKY',
    name: 'Balas Pegadizas',
    shortLabel: 'Pegadiza',
    description:
      'Se adhieren a rivales o superficies y detonan exactamente 1.0 s después con aviso luminoso.',
    hotkey: '4',
    infinite: false,
    price: 85,
    packAmount: 8,
    maxReserve: 16,
    damage: 42,
    speed: 700,
    radius: 8,
    lifetimeMs: 1850,
    fireCooldownMs: 460,
    maxBounces: 0,
    explosionRadius: 0,
    minFalloffRatio: 0.35,
    stickyFuseMs: PVP_STICKY_DETONATION_MS,
    stickySplashRadius: 118,
    colorHex: 0xe879f9,
    glowHex: 0xc026d3,
  },
};

export interface PvpTankSpec {
  readonly id: PvpTankId;
  readonly name: string;
  readonly description: string;
  readonly bonusHp: number;
  readonly bonusShield: number;
  readonly speedMultiplier: number;
  readonly damageMultiplier: number;
  readonly fireRateMultiplier: number;
  readonly parryWindowBonusMs: number;
  readonly accentHex: number;
}

export const PVP_TANK_SPECS: Readonly<Record<PvpTankId, PvpTankSpec>> = {
  STANDARD: {
    id: 'STANDARD',
    name: 'Chasis Interceptor Mk.I',
    description: 'Vehículo estándar balanceado para duelos 1 vs 1.',
    bonusHp: 0,
    bonusShield: 0,
    speedMultiplier: 1,
    damageMultiplier: 1,
    fireRateMultiplier: 1,
    parryWindowBonusMs: 0,
    accentHex: 0x22d3ee,
  },
  VANGUARD: {
    id: 'VANGUARD',
    name: 'Tanque Vanguardia Pesado',
    description: '+40 Integridad, +25 Escudo y potencia de disparo superior.',
    bonusHp: 40,
    bonusShield: 25,
    speedMultiplier: 0.96,
    damageMultiplier: 1.08,
    fireRateMultiplier: 1,
    parryWindowBonusMs: 0,
    accentHex: 0x38bdf8,
  },
  STRIKER: {
    id: 'STRIKER',
    name: 'Tanque Asalto Vector',
    description: '+14% Velocidad y cadencia de disparo acelerada para presión constante.',
    bonusHp: 10,
    bonusShield: 10,
    speedMultiplier: 1.14,
    damageMultiplier: 1.04,
    fireRateMultiplier: 1.12,
    parryWindowBonusMs: 0,
    accentHex: 0x34d399,
  },
  AEGIS: {
    id: 'AEGIS',
    name: 'Tanque Bastión Aegis',
    description: '+50 Escudo energético y ventana de Parry ampliada (+45 ms).',
    bonusHp: 20,
    bonusShield: 50,
    speedMultiplier: 1.02,
    damageMultiplier: 1.02,
    fireRateMultiplier: 1.04,
    parryWindowBonusMs: 45,
    accentHex: 0xfbbf24,
  },
};

export interface PvpShopItemSpec {
  readonly id: PvpShopItemId;
  readonly category: PvpShopCategory;
  readonly name: string;
  readonly description: string;
  readonly price: number;
  readonly maxTier: number;
  readonly repeatable: boolean;
  readonly tankId?: PvpTankId;
  readonly ammoType?: PvpAmmoType;
}

export const PVP_SHOP_CATALOG: readonly PvpShopItemSpec[] = [
  // 1. TANQUES (No acumulables; impide compra duplicada)
  {
    id: 'TANK_VANGUARD',
    category: 'TANK',
    name: 'Tanque Vanguardia',
    description: '+40 HP, +25 Escudo, +8% Daño de armas.',
    price: 150,
    maxTier: 1,
    repeatable: false,
    tankId: 'VANGUARD',
  },
  {
    id: 'TANK_STRIKER',
    category: 'TANK',
    name: 'Tanque Asalto Vector',
    description: '+14% Velocidad, +12% Cadencia, +10 HP/Escudo.',
    price: 150,
    maxTier: 1,
    repeatable: false,
    tankId: 'STRIKER',
  },
  {
    id: 'TANK_AEGIS',
    category: 'TANK',
    name: 'Tanque Bastión Aegis',
    description: '+50 Escudo, +20 HP y +45 ms de ventana de Parry.',
    price: 165,
    maxTier: 1,
    repeatable: false,
    tankId: 'AEGIS',
  },

  // 2. MEJORAS DE VEHÍCULO Y ARMAS
  {
    id: 'UPG_HULL',
    category: 'UPGRADE',
    name: 'Blindaje Reforzado',
    description: '+25 Integridad máxima por nivel (máx. 3).',
    price: 70,
    maxTier: 3,
    repeatable: false,
  },
  {
    id: 'UPG_MOBILITY',
    category: 'UPGRADE',
    name: 'Propulsores Tácticos',
    description: '+8% Velocidad y aceleración por nivel (máx. 3).',
    price: 65,
    maxTier: 3,
    repeatable: false,
  },
  {
    id: 'UPG_DAMAGE',
    category: 'UPGRADE',
    name: 'Núcleo Balístico',
    description: '+10% Daño en todos los proyectiles por nivel (máx. 3).',
    price: 85,
    maxTier: 3,
    repeatable: false,
  },
  {
    id: 'UPG_FIRE_RATE',
    category: 'UPGRADE',
    name: 'Cámara de Recarga Rápida',
    description: '+10% Velocidad de disparo por nivel (máx. 3).',
    price: 80,
    maxTier: 3,
    repeatable: false,
  },
  {
    id: 'UPG_SHIELD',
    category: 'UPGRADE',
    name: 'Generador de Escudo',
    description: '+25 Escudo protector máximo por nivel (máx. 3).',
    price: 75,
    maxTier: 3,
    repeatable: false,
  },

  // 3. HABILIDADES (PARRY, LÁSER, RECARGA, ESCUDO)
  {
    id: 'ABL_PARRY',
    category: 'ABILITY',
    name: 'Maestría de Parry',
    description: '+35 ms ventana de desvío y +18% potencia al reflejar proyectiles (máx. 2).',
    price: 90,
    maxTier: 2,
    repeatable: false,
  },
  {
    id: 'ABL_LASER',
    category: 'ABILITY',
    name: 'Filo Láser Sobrecargado',
    description: '+12 px alcance cuerpo a cuerpo y +12 daño del láser (máx. 2).',
    price: 85,
    maxTier: 2,
    repeatable: false,
  },
  {
    id: 'ABL_COOLDOWN',
    category: 'ABILITY',
    name: 'Condensador Táctico',
    description:
      '-14% tiempo de recarga en Láser/Parry, Dash (SHIFT) y Habilidad (ESPACIO) (máx. 2).',
    price: 85,
    maxTier: 2,
    repeatable: false,
  },
  {
    id: 'ABL_SHIELD_EFF',
    category: 'ABILITY',
    name: 'Regeneración de Escudo',
    description: '+55% velocidad de recarga de escudo y menor espera (máx. 2).',
    price: 80,
    maxTier: 2,
    repeatable: false,
  },

  // 4. MUNICIÓN ESPECIAL
  {
    id: 'AMMO_RICOCHET',
    category: 'AMMO',
    name: 'Balas de Rebote (+14)',
    description: 'Rebotan hasta 3 veces en bloques y paredes (máx. 28).',
    price: PVP_AMMO_CONFIGS.RICOCHET.price,
    maxTier: 99,
    repeatable: true,
    ammoType: 'RICOCHET',
  },
  {
    id: 'AMMO_AREA',
    category: 'AMMO',
    name: 'Balas de Área (+10)',
    description: 'Explosión expansiva con daño según distancia (máx. 20).',
    price: PVP_AMMO_CONFIGS.AREA.price,
    maxTier: 99,
    repeatable: true,
    ammoType: 'AREA',
  },
  {
    id: 'AMMO_STICKY',
    category: 'AMMO',
    name: 'Balas Pegadizas (+8)',
    description: 'Se adhieren y explotan tras 1.0 s exacto (máx. 16).',
    price: PVP_AMMO_CONFIGS.STICKY.price,
    maxTier: 99,
    repeatable: true,
    ammoType: 'STICKY',
  },
];

export const PVP_SHOP_ITEMS_BY_ID: Readonly<Record<PvpShopItemId, PvpShopItemSpec>> =
  PVP_SHOP_CATALOG.reduce(
    (acc, item) => {
      acc[item.id] = item;
      return acc;
    },
    {} as Record<PvpShopItemId, PvpShopItemSpec>
  );

export interface PvpUpgradeTiers {
  readonly hull: number;
  readonly mobility: number;
  readonly damage: number;
  readonly fireRate: number;
  readonly shield: number;
  readonly parry: number;
  readonly laser: number;
  readonly cooldown: number;
  readonly shieldEff: number;
}

export const INITIAL_PVP_UPGRADE_TIERS: PvpUpgradeTiers = {
  hull: 0,
  mobility: 0,
  damage: 0,
  fireRate: 0,
  shield: 0,
  parry: 0,
  laser: 0,
  cooldown: 0,
  shieldEff: 0,
};

export interface PvpDerivedShipStats {
  readonly maxHp: number;
  readonly maxShield: number;
  readonly shieldRegenPerSec: number;
  readonly shieldRegenDelayMs: number;
  readonly movement: MovementStatsConfig;
  readonly damageMultiplier: number;
  readonly fireCooldownMultiplier: number;
  readonly laserReachPx: number;
  readonly laserMeleeDamage: number;
  readonly parryWindowMs: number;
  readonly parryDeflectDamageMultiplier: number;
  readonly laserCooldownMs: number;
  readonly dashCooldownMs: number;
  readonly abilityCooldownMs: number;
  readonly abilitySpec: PvpTankAbilitySpec;
}

/**
 * Calcula de forma pura y determinista las estadísticas derivadas de una nave PvP
 * a partir de su tanque equipado y niveles de mejoras aplicados.
 */
export function computePvpShipDerivedStats(
  tankId: PvpTankId,
  tiers: PvpUpgradeTiers
): PvpDerivedShipStats {
  const tank = PVP_TANK_SPECS[tankId] ?? PVP_TANK_SPECS.STANDARD;
  const abilitySpec = getPvpTankAbilitySpec(tankId);

  const speedMult = tank.speedMultiplier * (1 + tiers.mobility * 0.08);
  const damageMult = tank.damageMultiplier * (1 + tiers.damage * 0.1);
  const fireRateMult = tank.fireRateMultiplier * (1 + tiers.fireRate * 0.1);
  const cooldownMult = Math.max(0.68, 1 - tiers.cooldown * 0.14);

  return {
    maxHp: Math.round(PVP_PLAYER_MAX_HP + tank.bonusHp + tiers.hull * 25),
    maxShield: Math.round(PVP_PLAYER_BASE_SHIELD + tank.bonusShield + tiers.shield * 25),
    shieldRegenPerSec: PVP_COMBAT_CONFIG.baseShieldRegenPerSec * (1 + tiers.shieldEff * 0.55),
    shieldRegenDelayMs: Math.round(
      PVP_COMBAT_CONFIG.shieldRegenDelayMs * Math.max(0.6, 1 - tiers.shieldEff * 0.18)
    ),
    movement: {
      maxSpeed: Math.round(PVP_MOVEMENT_STATS.maxSpeed * speedMult),
      acceleration: Math.round(PVP_MOVEMENT_STATS.acceleration * speedMult),
      drag: PVP_MOVEMENT_STATS.drag,
      hullTurnLerp: PVP_MOVEMENT_STATS.hullTurnLerp,
    },
    damageMultiplier: damageMult,
    fireCooldownMultiplier: 1 / fireRateMult,
    laserReachPx:
      PVP_LASER_PARRY_CONFIG.baseReachPx +
      tiers.laser * PVP_LASER_PARRY_CONFIG.reachBonusPerTierPx,
    laserMeleeDamage: PVP_LASER_PARRY_CONFIG.baseMeleeDamage + tiers.laser * 12,
    parryWindowMs:
      PVP_LASER_PARRY_CONFIG.baseParryWindowMs +
      tank.parryWindowBonusMs +
      tiers.parry * 35,
    parryDeflectDamageMultiplier:
      PVP_LASER_PARRY_CONFIG.deflectedDamageMultiplier + tiers.parry * 0.18,
    laserCooldownMs: Math.round(PVP_LASER_PARRY_CONFIG.baseCooldownMs * cooldownMult),
    dashCooldownMs: Math.round(PVP_COMBAT_CONFIG.dashCooldownMs * cooldownMult),
    abilityCooldownMs: Math.round(abilitySpec.cooldownMs * cooldownMult),
    abilitySpec,
  };
}

export interface PvpSpawnPoint {
  readonly x: number;
  readonly y: number;
  readonly angle: number;
}

export const PVP_PRIMARY_SPAWN_POINTS: readonly [PvpSpawnPoint, PvpSpawnPoint] = [
  { x: 360, y: PVP_ARENA_HEIGHT / 2, angle: 0 },
  { x: PVP_ARENA_WIDTH - 360, y: PVP_ARENA_HEIGHT / 2, angle: Math.PI },
];

export const PVP_RESPAWN_CANDIDATES: readonly PvpSpawnPoint[] = [
  { x: 360, y: PVP_ARENA_HEIGHT / 2, angle: 0 },
  { x: PVP_ARENA_WIDTH - 360, y: PVP_ARENA_HEIGHT / 2, angle: Math.PI },
  { x: 420, y: 280, angle: Math.PI / 4 },
  { x: PVP_ARENA_WIDTH - 420, y: PVP_ARENA_HEIGHT - 280, angle: -Math.PI * 0.75 },
  { x: 420, y: PVP_ARENA_HEIGHT - 280, angle: -Math.PI / 4 },
  { x: PVP_ARENA_WIDTH - 420, y: 280, angle: Math.PI * 0.75 },
];

/**
 * Coberturas geométricas sólidas y simétricas para duelos 1 vs 1.
 * Utilizan exactamente el mismo motor físico sólido (`SolidBlockPhysics.ts`).
 */
export const PVP_ARENA_COVER_BLOCKS: readonly PvpArenaBlockSpec[] = [
  // Núcleo central simétrico (dos pilares desplazados verticalmente)
  {
    id: 'pvp_blk_center_n',
    shape: 'PENTAGON',
    x: PVP_ARENA_WIDTH / 2,
    y: PVP_ARENA_HEIGHT / 2 - 220,
    radius: 56,
    fillHex: 0x38bdf8,
    strokeHex: 0x7dd3fc,
  },
  {
    id: 'pvp_blk_center_s',
    shape: 'PENTAGON',
    x: PVP_ARENA_WIDTH / 2,
    y: PVP_ARENA_HEIGHT / 2 + 220,
    radius: 56,
    fillHex: 0x38bdf8,
    strokeHex: 0x7dd3fc,
  },
  // Escudos laterales oeste
  {
    id: 'pvp_blk_west_nw',
    shape: 'SQUARE',
    x: 680,
    y: 450,
    radius: 48,
    fillHex: 0x1e3a5f,
    strokeHex: 0x38bdf8,
  },
  {
    id: 'pvp_blk_west_sw',
    shape: 'SQUARE',
    x: 680,
    y: PVP_ARENA_HEIGHT - 450,
    radius: 48,
    fillHex: 0x1e3a5f,
    strokeHex: 0x38bdf8,
  },
  // Escudos laterales este (espejo exacto)
  {
    id: 'pvp_blk_east_ne',
    shape: 'SQUARE',
    x: PVP_ARENA_WIDTH - 680,
    y: 450,
    radius: 48,
    fillHex: 0x3f1d38,
    strokeHex: 0xf43f5e,
  },
  {
    id: 'pvp_blk_east_se',
    shape: 'SQUARE',
    x: PVP_ARENA_WIDTH - 680,
    y: PVP_ARENA_HEIGHT - 450,
    radius: 48,
    fillHex: 0x3f1d38,
    strokeHex: 0xf43f5e,
  },
  // Triángulos tácticos de flanco
  {
    id: 'pvp_blk_flank_n',
    shape: 'TRIANGLE',
    x: PVP_ARENA_WIDTH / 2,
    y: 230,
    radius: 40,
    fillHex: 0x312e81,
    strokeHex: 0x818cf8,
  },
  {
    id: 'pvp_blk_flank_s',
    shape: 'TRIANGLE',
    x: PVP_ARENA_WIDTH / 2,
    y: PVP_ARENA_HEIGHT - 230,
    radius: 40,
    fillHex: 0x312e81,
    strokeHex: 0x818cf8,
  },
];

export const PVP_CLIENT_MESSAGES = {
  INPUT: 'pvp_input',
  DASH: 'pvp_dash',
  LASER: 'pvp_laser',
  ABILITY: 'pvp_ability',
  SELECT_AMMO: 'pvp_select_ammo',
  SHOP_BUY: 'pvp_shop_buy',
  PAUSE_READY: 'pvp_pause_ready',
  PREP_UPDATE: 'pvp_prep_update',
  PREP_READY: 'pvp_prep_ready',
  PREP_SYNC: 'pvp_prep_sync',
  PING: 'pvp_ping',
} as const;

export const PVP_SERVER_MESSAGES = {
  COMBAT_EVENT: 'pvp_combat_event',
  MATCH_RESULT: 'pvp_match_result',
  SHOP_FEEDBACK: 'pvp_shop_feedback',
  PREP_LOBBY_STATE: 'pvp_prep_lobby_state',
  PONG: 'pvp_pong',
} as const;

/**
 * Parámetros de red y estabilidad para PVP ONLINE competitivo.
 * Mantiene los 30 Hz de simulación y las reglas competitivas intactas,
 * añadiendo protección contra entradas perdidas/atrasadas y reconexión segura.
 */
export const PVP_NETWORK_CONFIG = {
  /** Cadencia base de envío de input activo del cliente (30 Hz, alineado al tick). */
  inputSendIntervalMs: 33,
  /** Cadencia de latido cuando el tanque está quieto sin cambios (evita tráfico redundante). */
  inputIdleKeepaliveMs: 150,
  /** Confirmación redundante de parada (0,0) para evitar tanque atascado por pérdida puntual. */
  stopConfirmDelayMs: 45,
  /** Cuantización de ejes analógicos táctiles para evitar tormentas de 60-120 msg/s. */
  moveQuantizeStep: 0.02,
  /** Zona muerta de movimiento para garantizar parada limpia en 0. */
  moveDeadzone: 0.08,
  /** Tiempo máximo sin recibir input en PVP Online antes de frenar movimiento residual. */
  inputWatchdogTimeoutMs: 350,
  /** Ventana de gracia del servidor para reconexión automática ante microcortes (segundos). */
  reconnectionGraceSeconds: 8,
  /** Intervalo de sonda RTT/Jitter (ms). */
  pingIntervalMs: 1000,
} as const;

export interface PvpClientInputMessage {
  readonly seq: number;
  readonly moveX: number;
  readonly moveY: number;
  readonly aimAngle: number;
  readonly firing: boolean;
}

export interface PvpActionHintMessage {
  readonly seq?: number;
  readonly moveX?: number;
  readonly moveY?: number;
  readonly aimAngle?: number;
}

export interface PvpPingMessage {
  readonly clientTimeMs: number;
}

export interface PvpPongMessage {
  readonly clientTimeMs: number;
  readonly serverTimeMs: number;
  readonly serverTickHz: number;
  readonly staleInputsDiscarded: number;
  readonly inputTimeoutStops: number;
}

export interface PvpSelectAmmoMessage {
  readonly ammoType: PvpAmmoType;
}

export interface PvpShopBuyMessage {
  readonly itemId: PvpShopItemId;
}

export interface PvpShopPurchaseResult {
  readonly ok: boolean;
  readonly itemId: PvpShopItemId;
  readonly message: string;
  readonly remainingCredits: number;
}

export interface PvpCombatEventPayload {
  readonly kind:
    | 'SHOT'
    | 'HIT'
    | 'KILL'
    | 'RESPAWN'
    | 'DASH'
    | 'BLOCK_HIT'
    | 'LASER_SWING'
    | 'LASER_HIT'
    | 'PARRY_DEFLECT'
    | 'BOUNCE'
    | 'EXPLOSION'
    | 'STICKY_ATTACH'
    | 'STICKY_DETONATE'
    | 'ROUND_PAUSE_START'
    | 'ROUND_RESUME'
    | 'TEN_KILL_VICTORY'
    | 'ABILITY_ACTIVATE'
    | 'ABILITY_DEVASTATOR_SHOT'
    | 'ABILITY_KINETIC_HIT'
    | 'ABILITY_SHIELD_BREAK'
    | 'METEORITE_HIT'
    | 'METEORITE_DESTROYED';
  readonly x: number;
  readonly y: number;
  readonly actorSessionId: string;
  readonly targetSessionId?: string;
  readonly damage?: number;
  readonly angle?: number;
  readonly radius?: number;
  readonly reach?: number;
  readonly ammoType?: PvpAmmoType;
  readonly abilityKind?: PvpTankAbilityKind;
  readonly shieldAbsorbed?: number;
  readonly label?: string;
  readonly meteoriteColor?: 'BROWN' | 'GREY';
}

export interface PvpPlayerMatchResult {
  readonly sessionId: string;
  readonly accountId: string;
  readonly isAuthenticated: boolean;
  readonly name: string;
  readonly slotIndex: number;
  readonly kills: number;
  readonly deaths: number;
  readonly outcome: PvpPlayerOutcome;
  readonly estelasEarned: number;
  readonly victoryPointsEarned: number;
  readonly persistedToAccount: boolean;
  readonly totalEstelas: number | null;
  readonly totalVictoryPoints: number | null;
}

export interface PvpMatchResultPayload {
  readonly matchId: string;
  readonly outcomeType: 'WIN' | 'DRAW';
  readonly winnerSessionId: string;
  readonly reason: 'TIME_EXPIRED' | 'TARGET_KILLS_REACHED' | 'OPPONENT_LEFT';
  readonly durationMs: number;
  readonly finishedAtMs: number;
  readonly players: readonly PvpPlayerMatchResult[];
}

export interface PvpParticipantScore {
  readonly sessionId: string;
  readonly kills: number;
  readonly forfeited?: boolean;
}

/**
 * Resuelve de forma pura y determinista el resultado y las recompensas exactas
 * de ambos jugadores en una partida PvP 1 vs 1.
 */
export function resolvePvpRewardsForPair(
  playerA: PvpParticipantScore,
  playerB: PvpParticipantScore
): {
  readonly outcomeType: 'WIN' | 'DRAW';
  readonly winnerSessionId: string;
  readonly bySessionId: Readonly<Record<string, PvpRewardGrant>>;
} {
  // Si uno abandonó en pleno combate, el otro gana por abandono
  if (playerA.forfeited && !playerB.forfeited) {
    return {
      outcomeType: 'WIN',
      winnerSessionId: playerB.sessionId,
      bySessionId: {
        [playerA.sessionId]: PVP_REWARDS.LOSS,
        [playerB.sessionId]: PVP_REWARDS.WIN,
      },
    };
  }
  if (playerB.forfeited && !playerA.forfeited) {
    return {
      outcomeType: 'WIN',
      winnerSessionId: playerA.sessionId,
      bySessionId: {
        [playerA.sessionId]: PVP_REWARDS.WIN,
        [playerB.sessionId]: PVP_REWARDS.LOSS,
      },
    };
  }

  if (playerA.kills > playerB.kills) {
    return {
      outcomeType: 'WIN',
      winnerSessionId: playerA.sessionId,
      bySessionId: {
        [playerA.sessionId]: PVP_REWARDS.WIN,
        [playerB.sessionId]: PVP_REWARDS.LOSS,
      },
    };
  }

  if (playerB.kills > playerA.kills) {
    return {
      outcomeType: 'WIN',
      winnerSessionId: playerB.sessionId,
      bySessionId: {
        [playerA.sessionId]: PVP_REWARDS.LOSS,
        [playerB.sessionId]: PVP_REWARDS.WIN,
      },
    };
  }

  return {
    outcomeType: 'DRAW',
    winnerSessionId: '',
    bySessionId: {
      [playerA.sessionId]: PVP_REWARDS.DRAW,
      [playerB.sessionId]: PVP_REWARDS.DRAW,
    },
  };
}

/**
 * Formatea milisegundos restantes al formato exacto MM:SS (ej. 02:30).
 */
export function formatPvpCountdownMs(remainingMs: number): string {
  const clampedSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const minutes = Math.floor(clampedSec / 60);
  const seconds = clampedSec % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}
