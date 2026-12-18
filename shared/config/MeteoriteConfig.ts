/**
 * Configuración compartida y pura (100% libre de Phaser y DOM) para los meteoritos
 * destructibles del espacio exterior en TODOS los modos de Geometric Arena:
 *  - SUPERVIVENCIA (ArenaScene) -> suelta Piezas y Módulos (+ XP)
 *  - HISTORIA / AEGIS-HEX OFFLINE y ONLINE COOP (ServerWorldSimulation) -> suelta Módulos y Piezas (+ XP)
 *  - PVP ONLINE y PVP CONTRA CPU (PvpMatchEngine) -> suelta Créditos tácticos, Piezas de Munición y Módulos de Escudo
 */

export type MeteoriteTier = 'BIG' | 'MED' | 'SMALL' | 'TINY';
export type MeteoriteColor = 'BROWN' | 'GREY';
export type MeteoriteGameMode = 'SURVIVAL' | 'STATION_COOP' | 'PVP';

export type MeteoriteVariantKey =
  | 'meteorBrown_big1'
  | 'meteorBrown_big2'
  | 'meteorBrown_big3'
  | 'meteorBrown_big4'
  | 'meteorBrown_med1'
  | 'meteorBrown_med3'
  | 'meteorBrown_small1'
  | 'meteorBrown_small2'
  | 'meteorBrown_tiny1'
  | 'meteorBrown_tiny2'
  | 'meteorGrey_big1'
  | 'meteorGrey_big2'
  | 'meteorGrey_big3'
  | 'meteorGrey_big4'
  | 'meteorGrey_med1'
  | 'meteorGrey_med2'
  | 'meteorGrey_small1'
  | 'meteorGrey_small2'
  | 'meteorGrey_tiny1'
  | 'meteorGrey_tiny2';

export interface MeteoriteVariantSpec {
  readonly variantKey: MeteoriteVariantKey;
  readonly textureKey: string;
  readonly assetPath: string;
  readonly color: MeteoriteColor;
  readonly tier: MeteoriteTier;
  readonly widthPx: number;
  readonly heightPx: number;
}

export const METEORITE_VARIANTS: readonly MeteoriteVariantSpec[] = [
  {
    variantKey: 'meteorBrown_big1',
    textureKey: 'meteor-brown-big1',
    assetPath: 'assets/aistudio/meteorBrown_big1_1ec7a519.png',
    color: 'BROWN',
    tier: 'BIG',
    widthPx: 101,
    heightPx: 84,
  },
  {
    variantKey: 'meteorBrown_big2',
    textureKey: 'meteor-brown-big2',
    assetPath: 'assets/aistudio/meteorBrown_big2_5f991be6.png',
    color: 'BROWN',
    tier: 'BIG',
    widthPx: 120,
    heightPx: 98,
  },
  {
    variantKey: 'meteorBrown_big3',
    textureKey: 'meteor-brown-big3',
    assetPath: 'assets/aistudio/meteorBrown_big3_429a67b6.png',
    color: 'BROWN',
    tier: 'BIG',
    widthPx: 89,
    heightPx: 82,
  },
  {
    variantKey: 'meteorBrown_big4',
    textureKey: 'meteor-brown-big4',
    assetPath: 'assets/aistudio/meteorBrown_big4_f98c6257.png',
    color: 'BROWN',
    tier: 'BIG',
    widthPx: 98,
    heightPx: 96,
  },
  {
    variantKey: 'meteorBrown_med1',
    textureKey: 'meteor-brown-med1',
    assetPath: 'assets/aistudio/meteorBrown_med1_1ed498b7.png',
    color: 'BROWN',
    tier: 'MED',
    widthPx: 43,
    heightPx: 43,
  },
  {
    variantKey: 'meteorBrown_med3',
    textureKey: 'meteor-brown-med3',
    assetPath: 'assets/aistudio/meteorBrown_med3_b36318f9.png',
    color: 'BROWN',
    tier: 'MED',
    widthPx: 45,
    heightPx: 40,
  },
  {
    variantKey: 'meteorBrown_small1',
    textureKey: 'meteor-brown-small1',
    assetPath: 'assets/aistudio/meteorBrown_small1_4c3e98ec.png',
    color: 'BROWN',
    tier: 'SMALL',
    widthPx: 28,
    heightPx: 28,
  },
  {
    variantKey: 'meteorBrown_small2',
    textureKey: 'meteor-brown-small2',
    assetPath: 'assets/aistudio/meteorBrown_small2_f32e9f10.png',
    color: 'BROWN',
    tier: 'SMALL',
    widthPx: 29,
    heightPx: 26,
  },
  {
    variantKey: 'meteorBrown_tiny1',
    textureKey: 'meteor-brown-tiny1',
    assetPath: 'assets/aistudio/meteorBrown_tiny1_4f555ee0.png',
    color: 'BROWN',
    tier: 'TINY',
    widthPx: 18,
    heightPx: 18,
  },
  {
    variantKey: 'meteorBrown_tiny2',
    textureKey: 'meteor-brown-tiny2',
    assetPath: 'assets/aistudio/meteorBrown_tiny2_c17b0071.png',
    color: 'BROWN',
    tier: 'TINY',
    widthPx: 16,
    heightPx: 15,
  },
  {
    variantKey: 'meteorGrey_big1',
    textureKey: 'meteor-grey-big1',
    assetPath: 'assets/aistudio/meteorGrey_big1_a5d3d87a.png',
    color: 'GREY',
    tier: 'BIG',
    widthPx: 101,
    heightPx: 84,
  },
  {
    variantKey: 'meteorGrey_big2',
    textureKey: 'meteor-grey-big2',
    assetPath: 'assets/aistudio/meteorGrey_big2_893e15eb.png',
    color: 'GREY',
    tier: 'BIG',
    widthPx: 120,
    heightPx: 98,
  },
  {
    variantKey: 'meteorGrey_big3',
    textureKey: 'meteor-grey-big3',
    assetPath: 'assets/aistudio/meteorGrey_big3_562c4e10.png',
    color: 'GREY',
    tier: 'BIG',
    widthPx: 89,
    heightPx: 82,
  },
  {
    variantKey: 'meteorGrey_big4',
    textureKey: 'meteor-grey-big4',
    assetPath: 'assets/aistudio/meteorGrey_big4_2a554ef1.png',
    color: 'GREY',
    tier: 'BIG',
    widthPx: 98,
    heightPx: 96,
  },
  {
    variantKey: 'meteorGrey_med1',
    textureKey: 'meteor-grey-med1',
    assetPath: 'assets/aistudio/meteorGrey_med1_e3f16177.png',
    color: 'GREY',
    tier: 'MED',
    widthPx: 43,
    heightPx: 43,
  },
  {
    variantKey: 'meteorGrey_med2',
    textureKey: 'meteor-grey-med2',
    assetPath: 'assets/aistudio/meteorGrey_med2_88d2c1b8.png',
    color: 'GREY',
    tier: 'MED',
    widthPx: 45,
    heightPx: 40,
  },
  {
    variantKey: 'meteorGrey_small1',
    textureKey: 'meteor-grey-small1',
    assetPath: 'assets/aistudio/meteorGrey_small1_3295d6a9.png',
    color: 'GREY',
    tier: 'SMALL',
    widthPx: 28,
    heightPx: 28,
  },
  {
    variantKey: 'meteorGrey_small2',
    textureKey: 'meteor-grey-small2',
    assetPath: 'assets/aistudio/meteorGrey_small2_453d0b19.png',
    color: 'GREY',
    tier: 'SMALL',
    widthPx: 29,
    heightPx: 26,
  },
  {
    variantKey: 'meteorGrey_tiny1',
    textureKey: 'meteor-grey-tiny1',
    assetPath: 'assets/aistudio/meteorGrey_tiny1_1a832fd2.png',
    color: 'GREY',
    tier: 'TINY',
    widthPx: 18,
    heightPx: 18,
  },
  {
    variantKey: 'meteorGrey_tiny2',
    textureKey: 'meteor-grey-tiny2',
    assetPath: 'assets/aistudio/meteorGrey_tiny2_b989f980.png',
    color: 'GREY',
    tier: 'TINY',
    widthPx: 16,
    heightPx: 15,
  },
];

export const METEORITE_VARIANT_BY_KEY: Readonly<
  Record<MeteoriteVariantKey, MeteoriteVariantSpec>
> = Object.fromEntries(
  METEORITE_VARIANTS.map((v) => [v.variantKey, v])
) as Record<MeteoriteVariantKey, MeteoriteVariantSpec>;

export interface MeteoriteTierStats {
  readonly tier: MeteoriteTier;
  readonly displayName: string;
  readonly radiusPx: number;
  readonly displayScale: number;
  readonly survivalMaxHp: number;
  readonly stationCoopMaxHp: number;
  readonly pvpMaxHp: number;
  readonly contactDamage: number;
  readonly selfContactDamage: number;
  readonly driftSpeedMinPx: number;
  readonly driftSpeedMaxPx: number;
  readonly rotSpeedMaxRad: number;
  readonly splitIntoTier: MeteoriteTier | null;
  readonly splitCount: number;
}

export const METEORITE_CONTACT_COOLDOWN_MS = 480;
export const METEORITE_CONTACT_KNOCKBACK_IMPULSE = 215;
export const METEORITE_PLAYER_OBSTACLE_SHARE = 0.28;

export const METEORITE_TIER_STATS: Readonly<
  Record<MeteoriteTier, MeteoriteTierStats>
> = {
  BIG: {
    tier: 'BIG',
    displayName: 'Meteorito Colosal',
    radiusPx: 42,
    displayScale: 0.92,
    survivalMaxHp: 135,
    stationCoopMaxHp: 145,
    pvpMaxHp: 78,
    contactDamage: 16,
    selfContactDamage: 18,
    driftSpeedMinPx: 14,
    driftSpeedMaxPx: 30,
    rotSpeedMaxRad: 0.55,
    splitIntoTier: 'SMALL',
    splitCount: 2,
  },
  MED: {
    tier: 'MED',
    displayName: 'Meteorito Orbital',
    radiusPx: 23,
    displayScale: 1.08,
    survivalMaxHp: 68,
    stationCoopMaxHp: 74,
    pvpMaxHp: 44,
    contactDamage: 11,
    selfContactDamage: 14,
    driftSpeedMinPx: 22,
    driftSpeedMaxPx: 42,
    rotSpeedMaxRad: 0.85,
    splitIntoTier: null,
    splitCount: 0,
  },
  SMALL: {
    tier: 'SMALL',
    displayName: 'Fragmento Espacial',
    radiusPx: 16,
    displayScale: 1.15,
    survivalMaxHp: 34,
    stationCoopMaxHp: 38,
    pvpMaxHp: 24,
    contactDamage: 7,
    selfContactDamage: 10,
    driftSpeedMinPx: 30,
    driftSpeedMaxPx: 54,
    rotSpeedMaxRad: 1.2,
    splitIntoTier: null,
    splitCount: 0,
  },
  TINY: {
    tier: 'TINY',
    displayName: 'Guijarro Cósmico',
    radiusPx: 11,
    displayScale: 1.25,
    survivalMaxHp: 18,
    stationCoopMaxHp: 20,
    pvpMaxHp: 14,
    contactDamage: 4,
    selfContactDamage: 8,
    driftSpeedMinPx: 36,
    driftSpeedMaxPx: 66,
    rotSpeedMaxRad: 1.65,
    splitIntoTier: null,
    splitCount: 0,
  },
};

export interface MeteoriteLootRollResult {
  readonly modules: number;
  readonly parts: number;
  readonly xp: number;
  readonly pvpCredits: number;
  readonly pvpShieldRestore: number;
  readonly pvpBonusAmmoType: 'RICOCHET' | 'AREA' | 'STICKY' | null;
  readonly pvpBonusAmmoAmount: number;
  readonly label: string;
  readonly dropKind: 'MODULES' | 'PARTS' | 'MIXED' | 'PVP_MODULE' | 'PVP_PARTS';
}

export const METEORITE_SPAWN_LIMITS = {
  SURVIVAL: {
    targetCount: 26,
    maxCountWithSplits: 34,
    respawnIntervalMs: 3200,
    safeZoneClearancePx: 170,
  },
  STATION_COOP: {
    targetCount: 24,
    maxCountWithSplits: 32,
    respawnIntervalMs: 3600,
    safeZoneClearancePx: 200,
    stationHullClearancePx: 220,
  },
  PVP: {
    targetCount: 7,
    maxCountWithSplits: 9,
    respawnIntervalMs: 6500,
    safeZoneClearancePx: 110,
    blockClearancePx: 44,
  },
} as const;

export function pickRandomMeteoriteTier(
  mode: MeteoriteGameMode,
  rng: () => number = Math.random
): MeteoriteTier {
  const roll = rng();
  if (mode === 'PVP') {
    if (roll < 0.22) return 'BIG';
    if (roll < 0.56) return 'MED';
    if (roll < 0.84) return 'SMALL';
    return 'TINY';
  }
  if (roll < 0.24) return 'BIG';
  if (roll < 0.56) return 'MED';
  if (roll < 0.82) return 'SMALL';
  return 'TINY';
}

export function pickMeteoriteVariant(
  tier: MeteoriteTier,
  color?: MeteoriteColor,
  rng: () => number = Math.random
): MeteoriteVariantSpec {
  const targetColor: MeteoriteColor =
    color ?? (rng() < 0.5 ? 'BROWN' : 'GREY');
  const pool = METEORITE_VARIANTS.filter(
    (v) => v.tier === tier && v.color === targetColor
  );
  if (pool.length === 0) {
    return METEORITE_VARIANTS[0];
  }
  const idx = Math.floor(rng() * pool.length) % pool.length;
  return pool[idx];
}

export function getMeteoriteMaxHp(
  tier: MeteoriteTier,
  mode: MeteoriteGameMode
): number {
  const stats = METEORITE_TIER_STATS[tier] ?? METEORITE_TIER_STATS.MED;
  if (mode === 'PVP') return stats.pvpMaxHp;
  if (mode === 'STATION_COOP') return stats.stationCoopMaxHp;
  return stats.survivalMaxHp;
}

/**
 * Calcula las recompensas (módulos o piezas) que suelta un meteorito al ser destruido,
 * adaptadas a las reglas y economía de cada modo de juego.
 *  - SURVIVAL: suelta Piezas y/o Módulos + XP (marrones priorizan Piezas, grises priorizan Módulos).
 *  - STATION_COOP (Aegis-Hex Offline & Online Coop): suelta Módulos y Piezas + XP para la estación.
 *  - PVP (Online & CPU): suelta Créditos tácticos + Módulo de Escudo (grises) o Piezas de Munición (marrones).
 */
export function rollMeteoriteLoot(
  mode: MeteoriteGameMode,
  tier: MeteoriteTier,
  color: MeteoriteColor,
  rng: () => number = Math.random
): MeteoriteLootRollResult {
  if (mode === 'PVP') {
    const baseCredits =
      tier === 'BIG' ? 55 : tier === 'MED' ? 35 : tier === 'SMALL' ? 20 : 12;
    const isShieldModule = color === 'GREY';
    if (isShieldModule) {
      const shieldRestore =
        tier === 'BIG' ? 22 : tier === 'MED' ? 14 : tier === 'SMALL' ? 8 : 5;
      return {
        modules: 0,
        parts: 0,
        xp: 0,
        pvpCredits: baseCredits,
        pvpShieldRestore: shieldRestore,
        pvpBonusAmmoType: null,
        pvpBonusAmmoAmount: 0,
        label: `+${baseCredits} CR · MÓDULO +${shieldRestore} ESC`,
        dropKind: 'PVP_MODULE',
      };
    }

    const ammoTypes: readonly ('RICOCHET' | 'AREA' | 'STICKY')[] = [
      'RICOCHET',
      'AREA',
      'STICKY',
    ];
    const ammoType =
      tier === 'TINY'
        ? null
        : ammoTypes[Math.floor(rng() * ammoTypes.length) % ammoTypes.length];
    const ammoAmount =
      tier === 'BIG' ? 3 : tier === 'MED' ? 2 : tier === 'SMALL' ? 1 : 0;
    const ammoName =
      ammoType === 'RICOCHET'
        ? 'Rebote'
        : ammoType === 'AREA'
          ? 'Área'
          : ammoType === 'STICKY'
            ? 'Pegadiza'
            : '';

    return {
      modules: 0,
      parts: 0,
      xp: 0,
      pvpCredits: baseCredits,
      pvpShieldRestore: 0,
      pvpBonusAmmoType: ammoType,
      pvpBonusAmmoAmount: ammoAmount,
      label:
        ammoType && ammoAmount > 0
          ? `+${baseCredits} CR · PIEZAS +${ammoAmount} ${ammoName}`
          : `+${baseCredits} CR · PIEZAS`,
      dropKind: 'PVP_PARTS',
    };
  }

  // SURVIVAL y STATION_COOP: sueltan Módulos y/o Piezas + XP según tamaño y tipo de roca
  const isStationCoop = mode === 'STATION_COOP';
  let modules = 0;
  let parts = 0;
  let xp = 0;

  if (tier === 'BIG') {
    modules = color === 'GREY' ? (isStationCoop ? 3 : 2) : isStationCoop ? 2 : 1;
    parts = color === 'BROWN' ? (isStationCoop ? 6 : 5) : isStationCoop ? 4 : 3;
    xp = isStationCoop ? 65 : 55;
  } else if (tier === 'MED') {
    modules = color === 'GREY' ? (isStationCoop ? 2 : 1) : isStationCoop ? 1 : rng() < 0.65 ? 1 : 0;
    parts = color === 'BROWN' ? (isStationCoop ? 4 : 3) : isStationCoop ? 2 : 2;
    xp = isStationCoop ? 36 : 30;
  } else if (tier === 'SMALL') {
    if (color === 'GREY') {
      modules = 1;
      parts = isStationCoop ? 1 : rng() < 0.5 ? 1 : 0;
    } else {
      modules = isStationCoop && rng() < 0.45 ? 1 : 0;
      parts = 2;
    }
    xp = isStationCoop ? 20 : 16;
  } else {
    // TINY
    if (color === 'GREY' && rng() < 0.55) {
      modules = 1;
      parts = 0;
    } else {
      modules = 0;
      parts = 1;
    }
    xp = isStationCoop ? 10 : 8;
  }

  const dropKind: MeteoriteLootRollResult['dropKind'] =
    modules > 0 && parts > 0
      ? 'MIXED'
      : modules > 0
        ? 'MODULES'
        : 'PARTS';

  const tokens: string[] = [];
  if (modules > 0) tokens.push(`+${modules} Mód.`);
  if (parts > 0) tokens.push(`+${parts} Pzs.`);
  const label = tokens.join(' · ') || '+1 Pzs.';

  return {
    modules,
    parts,
    xp,
    pvpCredits: 0,
    pvpShieldRestore: 0,
    pvpBonusAmmoType: null,
    pvpBonusAmmoAmount: 0,
    label,
    dropKind,
  };
}
