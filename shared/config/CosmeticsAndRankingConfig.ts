/**
 * CATÁLOGO COMPARTIDO DE TIENDA DEL MENÚ (SKINS, ESTELAS LÁSER, TÍTULOS Y EMBLEMAS),
 * LOGROS DE PERFIL Y SISTEMA DE RANKING GLOBAL — GEOMETRIC ARENA
 *
 * Módulo puro sin dependencias de Phaser ni DOM, compartido por cliente y servidor.
 */

import type { AccountProgressDocument } from './AccountSchemaConfig';

export type CosmeticShopCategory = 'SKIN' | 'TRAIL' | 'TITLE' | 'BADGE';

export interface ShipSkinPaletteOverride {
  readonly primaryColor: number;
  readonly strokeColor: number;
  readonly coreColor: number;
  readonly barrelFillColor: number;
  readonly barrelStrokeColor: number;
  readonly barrelMuzzleColor: number;
}

export type ShipThrusterStyle =
  | 'STANDARD_ION'
  | 'SOLAR_FLARE'
  | 'CRIMSON_AFTERBURNER'
  | 'COBALT_SLIPSTREAM'
  | 'EMERALD_PULSE'
  | 'AMETHYST_RIFT'
  | 'FROST_CRYO'
  | 'OBSIDIAN_APEX';

export type ShipAuraStyle =
  | 'NONE'
  | 'SOLAR_RING'
  | 'CRIMSON_SPARKS'
  | 'COBALT_HEX'
  | 'EMERALD_CIRCUIT'
  | 'AMETHYST_ORBIT'
  | 'FROST_CRYSTAL'
  | 'OBSIDIAN_CROWN';

export type LaserTrailVfxStyle =
  | 'CYAN_PULSE'
  | 'SOLAR_BEAM'
  | 'CRIMSON_PLASMA'
  | 'VOID_LANCE'
  | 'PRISM_BEAM';

export interface ShipSkinGameplaySpec {
  readonly bonusMaxHp: number;
  readonly passiveName: string;
  readonly passiveSummary: string;
  readonly speedBonusRatio?: number;
  readonly shieldBonus?: number;
  readonly heatReductionRatio?: number;
  readonly fireRateBonusRatio?: number;
  readonly projectileSpeedBonusRatio?: number;
  readonly thrusterStyle: ShipThrusterStyle;
  readonly auraStyle: ShipAuraStyle;
  readonly thrusterColorHex: string;
  readonly thrusterColorNumber: number;
}

export interface LaserTrailGameplaySpec {
  readonly damageBonusRatio: number;
  readonly passiveName: string;
  readonly passiveSummary: string;
  readonly fireRateDeltaRatio?: number;
  readonly heatReductionRatio?: number;
  readonly projectileSpeedBonusRatio?: number;
  readonly vfxStyle: LaserTrailVfxStyle;
  readonly impactColorHex: string;
  readonly impactColorNumber: number;
}

/**
 * Topes competitivos duros (anti pay-to-win) aplicados por servidor y cliente
 * al combinar Skin de Nave + Estela Láser. Las opciones gratuitas permanecen competitivas.
 */
export const COSMETIC_LOADOUT_BALANCE_CAPS = {
  maxBonusHp: 12,
  maxDamageBonusRatio: 0.06,
  minDamageBonusRatio: 0,
  maxSpeedBonusRatio: 0.04,
  maxHeatReductionRatio: 0.12,
  maxProjectileSpeedBonusRatio: 0.08,
  maxFireRateBonusRatio: 0.04,
  minFireRateBonusRatio: -0.04,
  maxShieldBonus: 8,
} as const;

export interface CosmeticShopItemSpec {
  readonly id: string;
  readonly category: CosmeticShopCategory;
  readonly name: string;
  readonly description: string;
  readonly priceEstelas: number;
  readonly rarity: 'ESTÁNDAR' | 'RARO' | 'ÉPICO' | 'LEGENDARIO';
  readonly accentHex: string;
  readonly accentNumber: number;
  readonly skinPalette?: ShipSkinPaletteOverride;
  readonly skinGameplay?: ShipSkinGameplaySpec;
  readonly trailColorNumber?: number;
  readonly trailColorHex?: string;
  readonly trailGameplay?: LaserTrailGameplaySpec;
  readonly badgeIconName?: 'SHIELD' | 'ATTACK_CROSSHAIR' | 'STAR' | 'ENERGY' | 'ATTACK_COMBAT';
  readonly badgeTone?: 'emerald' | 'cyan' | 'amber' | 'rose';
  readonly isDefaultFree?: boolean;
}

export const DEFAULT_SKIN_ID = 'SKIN_DEFAULT' as const;
export const DEFAULT_TRAIL_ID = 'TRAIL_DEFAULT' as const;
export const DEFAULT_TITLE_ID = 'TITLE_RECLUTA' as const;
export const DEFAULT_BADGE_ID = 'BADGE_RECRUIT' as const;

export const COSMETIC_SHOP_CATALOG: readonly CosmeticShopItemSpec[] = [
  // --- SKINS DE CHASIS (ONLINE, PVP Y SUPERVIVENCIA) ---
  {
    id: DEFAULT_SKIN_ID,
    category: 'SKIN',
    name: 'Chasis Clásico',
    description: 'Acabado táctico original de cada evolución geométrica con estabilizador equilibrado.',
    priceEstelas: 0,
    rarity: 'ESTÁNDAR',
    accentHex: '#34d399',
    accentNumber: 0x34d399,
    isDefaultFree: true,
    skinGameplay: {
      bonusMaxHp: 6,
      passiveName: 'Estabilizador Clásico',
      passiveSummary: '+6 HP · -5% calentamiento del cañón',
      heatReductionRatio: 0.05,
      thrusterStyle: 'STANDARD_ION',
      auraStyle: 'NONE',
      thrusterColorHex: '#38bdf8',
      thrusterColorNumber: 0x38bdf8,
    },
  },
  {
    id: 'SKIN_SOLAR_APEX',
    category: 'SKIN',
    name: 'Ápex Solar',
    description: 'Blindaje dorado fotovoltaico con propulsores solares y halo térmico radiante.',
    priceEstelas: 120,
    rarity: 'RARO',
    accentHex: '#facc15',
    accentNumber: 0xfacc15,
    skinPalette: {
      primaryColor: 0xb45309,
      strokeColor: 0xfde047,
      coreColor: 0xfef9c3,
      barrelFillColor: 0x451a03,
      barrelStrokeColor: 0xfbbf24,
      barrelMuzzleColor: 0xfef08a,
    },
    skinGameplay: {
      bonusMaxHp: 8,
      passiveName: 'Disipación Fotovoltaica',
      passiveSummary: '+8 HP · -7% generación de calor',
      heatReductionRatio: 0.07,
      thrusterStyle: 'SOLAR_FLARE',
      auraStyle: 'SOLAR_RING',
      thrusterColorHex: '#facc15',
      thrusterColorNumber: 0xfacc15,
    },
  },
  {
    id: 'SKIN_CRIMSON_VORTEX',
    category: 'SKIN',
    name: 'Vórtice Carmesí',
    description: 'Placas de obsidiana y aristas rubí con postquemadores de empuje táctico.',
    priceEstelas: 180,
    rarity: 'RARO',
    accentHex: '#fb7185',
    accentNumber: 0xfb7185,
    skinPalette: {
      primaryColor: 0x881337,
      strokeColor: 0xfb7185,
      coreColor: 0xfecdd3,
      barrelFillColor: 0x4c0519,
      barrelStrokeColor: 0xf43f5e,
      barrelMuzzleColor: 0xfda4af,
    },
    skinGameplay: {
      bonusMaxHp: 6,
      passiveName: 'Postquemador Rubí',
      passiveSummary: '+6 HP · +3.5% velocidad de desplazamiento',
      speedBonusRatio: 0.035,
      thrusterStyle: 'CRIMSON_AFTERBURNER',
      auraStyle: 'CRIMSON_SPARKS',
      thrusterColorHex: '#fb7185',
      thrusterColorNumber: 0xfb7185,
    },
  },
  {
    id: 'SKIN_COBALT_PHANTOM',
    category: 'SKIN',
    name: 'Espectro Cobalto',
    description: 'Chasis azul zafiro de baja firma térmica con estela de deslizamiento iónico.',
    priceEstelas: 220,
    rarity: 'RARO',
    accentHex: '#60a5fa',
    accentNumber: 0x60a5fa,
    skinPalette: {
      primaryColor: 0x1d4ed8,
      strokeColor: 0x60a5fa,
      coreColor: 0xdbeafe,
      barrelFillColor: 0x172554,
      barrelStrokeColor: 0x38bdf8,
      barrelMuzzleColor: 0xbae6fd,
    },
    skinGameplay: {
      bonusMaxHp: 7,
      passiveName: 'Acelerador Cobalto',
      passiveSummary: '+7 HP · +5% velocidad de proyectil',
      projectileSpeedBonusRatio: 0.05,
      thrusterStyle: 'COBALT_SLIPSTREAM',
      auraStyle: 'COBALT_HEX',
      thrusterColorHex: '#60a5fa',
      thrusterColorNumber: 0x60a5fa,
    },
  },
  {
    id: 'SKIN_EMERALD_CYBER',
    category: 'SKIN',
    name: 'Mamba Esmeralda',
    description: 'Aleación táctica verde jade con circuitos energéticos de ciclo rápido.',
    priceEstelas: 260,
    rarity: 'ÉPICO',
    accentHex: '#34d399',
    accentNumber: 0x34d399,
    skinPalette: {
      primaryColor: 0x047857,
      strokeColor: 0x34d399,
      coreColor: 0xd1fae5,
      barrelFillColor: 0x022c22,
      barrelStrokeColor: 0x10b981,
      barrelMuzzleColor: 0x6ee7b7,
    },
    skinGameplay: {
      bonusMaxHp: 7,
      passiveName: 'Circuito de Cadencia',
      passiveSummary: '+7 HP · +3% cadencia de disparo',
      fireRateBonusRatio: 0.03,
      thrusterStyle: 'EMERALD_PULSE',
      auraStyle: 'EMERALD_CIRCUIT',
      thrusterColorHex: '#34d399',
      thrusterColorNumber: 0x34d399,
    },
  },
  {
    id: 'SKIN_AMETHYST_NOVA',
    category: 'SKIN',
    name: 'Nova Amatista',
    description: 'Cobertura cristalina violeta de reactor cuántico con halo orbital.',
    priceEstelas: 340,
    rarity: 'ÉPICO',
    accentHex: '#c084fc',
    accentNumber: 0xc084fc,
    skinPalette: {
      primaryColor: 0x6d28d9,
      strokeColor: 0xc084fc,
      coreColor: 0xf5d0fe,
      barrelFillColor: 0x2e1065,
      barrelStrokeColor: 0xa855f7,
      barrelMuzzleColor: 0xe879f9,
    },
    skinGameplay: {
      bonusMaxHp: 8,
      passiveName: 'Resonancia Cuántica',
      passiveSummary: '+8 HP · +6 escudo máximo en PVP / +4% vel. proyectil',
      shieldBonus: 6,
      projectileSpeedBonusRatio: 0.04,
      thrusterStyle: 'AMETHYST_RIFT',
      auraStyle: 'AMETHYST_ORBIT',
      thrusterColorHex: '#c084fc',
      thrusterColorNumber: 0xc084fc,
    },
  },
  {
    id: 'SKIN_FROST_TITAN',
    category: 'SKIN',
    name: 'Titán Glacial',
    description: 'Casco platino ártico con refrigeración criogénica y aura cristalina.',
    priceEstelas: 420,
    rarity: 'ÉPICO',
    accentHex: '#67e8f9',
    accentNumber: 0x67e8f9,
    skinPalette: {
      primaryColor: 0x94a3b8,
      strokeColor: 0x67e8f9,
      coreColor: 0xffffff,
      barrelFillColor: 0x1e293b,
      barrelStrokeColor: 0x22d3ee,
      barrelMuzzleColor: 0xcffafe,
    },
    skinGameplay: {
      bonusMaxHp: 10,
      passiveName: 'Núcleo Criogénico',
      passiveSummary: '+10 HP · -8% calor del cañón',
      heatReductionRatio: 0.08,
      thrusterStyle: 'FROST_CRYO',
      auraStyle: 'FROST_CRYSTAL',
      thrusterColorHex: '#67e8f9',
      thrusterColorNumber: 0x67e8f9,
    },
  },
  {
    id: 'SKIN_OBSIDIAN_CROWN',
    category: 'SKIN',
    name: 'Corona Obsidiana',
    description: 'Edición legendaria carbono-oro con blindaje reforzado y corona energética.',
    priceEstelas: 600,
    rarity: 'LEGENDARIO',
    accentHex: '#f59e0b',
    accentNumber: 0xf59e0b,
    skinPalette: {
      primaryColor: 0x18181b,
      strokeColor: 0xf59e0b,
      coreColor: 0xfef08a,
      barrelFillColor: 0x09090b,
      barrelStrokeColor: 0xfbbf24,
      barrelMuzzleColor: 0xfde047,
    },
    skinGameplay: {
      bonusMaxHp: 10,
      passiveName: 'Égida de Carbono',
      passiveSummary: '+10 HP · +8 escudo máximo PVP / +2% velocidad',
      shieldBonus: 8,
      speedBonusRatio: 0.02,
      thrusterStyle: 'OBSIDIAN_APEX',
      auraStyle: 'OBSIDIAN_CROWN',
      thrusterColorHex: '#f59e0b',
      thrusterColorNumber: 0xf59e0b,
    },
  },

  // --- ESTELAS DE LÁSER Y PROPULSIÓN (ONLINE, PVP Y SUPERVIVENCIA) ---
  {
    id: DEFAULT_TRAIL_ID,
    category: 'TRAIL',
    name: 'Pulso Cian Estándar',
    description: 'Haz láser y destellos cinéticos en espectro cian reglamentario con equilibrio térmico.',
    priceEstelas: 0,
    rarity: 'ESTÁNDAR',
    accentHex: '#22d3ee',
    accentNumber: 0x22d3ee,
    trailColorHex: '#22d3ee',
    trailColorNumber: 0x22d3ee,
    isDefaultFree: true,
    trailGameplay: {
      damageBonusRatio: 0.03,
      passiveName: 'Enfoque Reglamentario',
      passiveSummary: '+3% daño · -4% calor por disparo',
      heatReductionRatio: 0.04,
      vfxStyle: 'CYAN_PULSE',
      impactColorHex: '#67e8f9',
      impactColorNumber: 0x67e8f9,
    },
  },
  {
    id: 'TRAIL_PLASMA_GOLD',
    category: 'TRAIL',
    name: 'Filo Solar Dorado',
    description: 'Haz dorado de plasma con chispas incandescentes y ráfaga ágil.',
    priceEstelas: 150,
    rarity: 'RARO',
    accentHex: '#facc15',
    accentNumber: 0xfacc15,
    trailColorHex: '#facc15',
    trailColorNumber: 0xfacc15,
    trailGameplay: {
      damageBonusRatio: 0.035,
      passiveName: 'Descarga Solar',
      passiveSummary: '+3.5% daño · +2.5% cadencia de disparo',
      fireRateDeltaRatio: 0.025,
      vfxStyle: 'SOLAR_BEAM',
      impactColorHex: '#fef08a',
      impactColorNumber: 0xfef08a,
    },
  },
  {
    id: 'TRAIL_CRIMSON_ARC',
    category: 'TRAIL',
    name: 'Arco Carmesí',
    description: 'Plasma de alto calibre con impacto intenso y leve ajuste de cadencia.',
    priceEstelas: 200,
    rarity: 'RARO',
    accentHex: '#f43f5e',
    accentNumber: 0xf43f5e,
    trailColorHex: '#f43f5e',
    trailColorNumber: 0xf43f5e,
    trailGameplay: {
      damageBonusRatio: 0.06,
      passiveName: 'Impacto Pesado',
      passiveSummary: '+6% daño · -3% cadencia (compensación equilibrada)',
      fireRateDeltaRatio: -0.03,
      vfxStyle: 'CRIMSON_PLASMA',
      impactColorHex: '#fda4af',
      impactColorNumber: 0xfda4af,
    },
  },
  {
    id: 'TRAIL_VOID_VIOLET',
    category: 'TRAIL',
    name: 'Rayo del Vacío',
    description: 'Descarga espectral violeta de alta velocidad con trazado de plasma veloz.',
    priceEstelas: 280,
    rarity: 'ÉPICO',
    accentHex: '#c084fc',
    accentNumber: 0xc084fc,
    trailColorHex: '#c084fc',
    trailColorNumber: 0xc084fc,
    trailGameplay: {
      damageBonusRatio: 0.04,
      passiveName: 'Aceleración Espectral',
      passiveSummary: '+4% daño · +6% velocidad de proyectil',
      projectileSpeedBonusRatio: 0.06,
      vfxStyle: 'VOID_LANCE',
      impactColorHex: '#e9d5ff',
      impactColorNumber: 0xe9d5ff,
    },
  },
  {
    id: 'TRAIL_PRISM_EMERALD',
    category: 'TRAIL',
    name: 'Hiper-Esmeralda',
    description: 'Haz de espectro esmeralda de alta eficiencia térmica y destello prismático.',
    priceEstelas: 360,
    rarity: 'LEGENDARIO',
    accentHex: '#34d399',
    accentNumber: 0x34d399,
    trailColorHex: '#34d399',
    trailColorNumber: 0x34d399,
    trailGameplay: {
      damageBonusRatio: 0.035,
      passiveName: 'Prisma Frío',
      passiveSummary: '+3.5% daño · -9% calentamiento por disparo',
      heatReductionRatio: 0.09,
      vfxStyle: 'PRISM_BEAM',
      impactColorHex: '#a7f3d0',
      impactColorNumber: 0xa7f3d0,
    },
  },

  // --- TÍTULOS DE PERFIL Y RANKING ---
  {
    id: DEFAULT_TITLE_ID,
    category: 'TITLE',
    name: 'Recluta Estelar',
    description: 'Título inicial asignado a todo piloto de Geometric Arena.',
    priceEstelas: 0,
    rarity: 'ESTÁNDAR',
    accentHex: '#94a3b8',
    accentNumber: 0x94a3b8,
    isDefaultFree: true,
  },
  {
    id: 'TITLE_CAZADOR_ESTELAR',
    category: 'TITLE',
    name: 'Cazador Estelar',
    description: 'Muestra tu especialidad en demolición de polígonos y patrullas.',
    priceEstelas: 100,
    rarity: 'RARO',
    accentHex: '#38bdf8',
    accentNumber: 0x38bdf8,
  },
  {
    id: 'TITLE_MAESTRO_PARRY',
    category: 'TITLE',
    name: 'Maestro del Parry',
    description: 'Para pilotos capaces de devolver cualquier ataque enemigo con el láser.',
    priceEstelas: 180,
    rarity: 'RARO',
    accentHex: '#facc15',
    accentNumber: 0xfacc15,
  },
  {
    id: 'TITLE_COMANDANTE_APEX',
    category: 'TITLE',
    name: 'Comandante Apex',
    description: 'Distintivo de élite visible junto a tu nombre en el Ranking Global.',
    priceEstelas: 260,
    rarity: 'ÉPICO',
    accentHex: '#c084fc',
    accentNumber: 0xc084fc,
  },
  {
    id: 'TITLE_LEYENDA_GEOMETRICA',
    category: 'TITLE',
    name: 'Leyenda Geométrica',
    description: 'El máximo honor de la Arena, reservado a los veteranos indiscutibles.',
    priceEstelas: 450,
    rarity: 'LEGENDARIO',
    accentHex: '#f59e0b',
    accentNumber: 0xf59e0b,
  },

  // --- EMBLEMAS DE PERFIL Y RANKING ---
  {
    id: DEFAULT_BADGE_ID,
    category: 'BADGE',
    name: 'Escudo Aegis',
    description: 'Emblema estándar de la estación Aegis-Hex.',
    priceEstelas: 0,
    rarity: 'ESTÁNDAR',
    accentHex: '#34d399',
    accentNumber: 0x34d399,
    badgeIconName: 'SHIELD',
    badgeTone: 'emerald',
    isDefaultFree: true,
  },
  {
    id: 'BADGE_CROSSHAIR',
    category: 'BADGE',
    name: 'Mira de Precisión',
    description: 'Insignia de artillería táctica para tu perfil y tabla de ranking.',
    priceEstelas: 120,
    rarity: 'RARO',
    accentHex: '#38bdf8',
    accentNumber: 0x38bdf8,
    badgeIconName: 'ATTACK_CROSSHAIR',
    badgeTone: 'cyan',
  },
  {
    id: 'BADGE_VETERAN_STAR',
    category: 'BADGE',
    name: 'Estrella Veterana',
    description: 'Condecoración dorada por servicio sobresaliente en la Arena.',
    priceEstelas: 200,
    rarity: 'ÉPICO',
    accentHex: '#f59e0b',
    accentNumber: 0xf59e0b,
    badgeIconName: 'STAR',
    badgeTone: 'amber',
  },
  {
    id: 'BADGE_ENERGY_CORE',
    category: 'BADGE',
    name: 'Núcleo Cuántico',
    description: 'Insignia energética de alta frecuencia para veteranos Online y Offline.',
    priceEstelas: 280,
    rarity: 'ÉPICO',
    accentHex: '#22d3ee',
    accentNumber: 0x22d3ee,
    badgeIconName: 'ENERGY',
    badgeTone: 'cyan',
  },
  {
    id: 'BADGE_DUELIST_CROWN',
    category: 'BADGE',
    name: 'Emblema de Duelista',
    description: 'Símbolo competitivo de los campeones del modo PVP 1 vs 1.',
    priceEstelas: 400,
    rarity: 'LEGENDARIO',
    accentHex: '#fb7185',
    accentNumber: 0xfb7185,
    badgeIconName: 'ATTACK_COMBAT',
    badgeTone: 'rose',
  },
];

export const COSMETIC_SHOP_ITEMS_BY_ID: Readonly<Record<string, CosmeticShopItemSpec>> =
  Object.fromEntries(COSMETIC_SHOP_CATALOG.map((item) => [item.id, item]));

export const SHIP_SKINS_BY_ID: Readonly<Record<string, CosmeticShopItemSpec>> =
  Object.fromEntries(
    COSMETIC_SHOP_CATALOG.filter((item) => item.category === 'SKIN').map(
      (item) => [item.id, item]
    )
  );

export function getCosmeticShopItem(itemId: string | null | undefined): CosmeticShopItemSpec | null {
  if (!itemId) return null;
  return COSMETIC_SHOP_ITEMS_BY_ID[itemId] ?? null;
}

export function getSkinPaletteOverride(
  skinId: string | null | undefined
): ShipSkinPaletteOverride | null {
  const item = getCosmeticShopItem(skinId);
  if (!item || item.category !== 'SKIN' || !item.skinPalette) {
    return null;
  }
  return item.skinPalette;
}

export function getTrailAccentColorNumber(trailId: string | null | undefined): number {
  const item = getCosmeticShopItem(trailId);
  if (!item || item.category !== 'TRAIL' || typeof item.trailColorNumber !== 'number') {
    return 0x22d3ee;
  }
  return item.trailColorNumber;
}

export function getTrailAccentColorHex(trailId: string | null | undefined): string {
  const item = getCosmeticShopItem(trailId);
  if (!item || item.category !== 'TRAIL' || !item.trailColorHex) {
    return '#22d3ee';
  }
  return item.trailColorHex;
}

export interface ValidatedCosmeticLoadoutBonuses {
  readonly skinId: string;
  readonly trailId: string;
  readonly bonusMaxHp: number;
  readonly damageMultiplier: number;
  readonly speedMultiplier: number;
  readonly heatMultiplier: number;
  readonly fireRateMultiplier: number;
  readonly projectileSpeedMultiplier: number;
  readonly bonusShield: number;
  readonly thrusterStyle: ShipThrusterStyle;
  readonly auraStyle: ShipAuraStyle;
  readonly thrusterColorNumber: number;
  readonly thrusterColorHex: string;
  readonly trailVfxStyle: LaserTrailVfxStyle;
  readonly trailColorNumber: number;
  readonly trailColorHex: string;
  readonly impactColorNumber: number;
  readonly impactColorHex: string;
  readonly skinPassiveName: string;
  readonly trailPassiveName: string;
}

/**
 * Resuelve y acota de forma determinista y autoritativa (cliente + servidor) las bonificaciones
 * combinadas de Skin de Nave y Estela Láser, validando propiedad cuando se proveen listas.
 * Garantiza que jamás se superen los topes competitivos `COSMETIC_LOADOUT_BALANCE_CAPS`.
 */
export interface ResolveCosmeticLoadoutRequest {
  readonly skinId?: string | null;
  readonly trailId?: string | null;
  readonly unlockedSkinIds?: readonly string[];
  readonly unlockedLaserTrailIds?: readonly string[];
  readonly ownedSkinIds?: readonly string[];
  readonly ownedTrailIds?: readonly string[];
}

export function resolveValidatedLoadoutBonuses(
  request: ResolveCosmeticLoadoutRequest
): ValidatedCosmeticLoadoutBonuses;
export function resolveValidatedLoadoutBonuses(
  requestedSkinId: string | null | undefined,
  requestedTrailId: string | null | undefined,
  ownership?: {
    readonly ownedSkinIds?: readonly string[];
    readonly ownedTrailIds?: readonly string[];
  }
): ValidatedCosmeticLoadoutBonuses;
export function resolveValidatedLoadoutBonuses(
  arg1: string | null | undefined | ResolveCosmeticLoadoutRequest,
  arg2?: string | null,
  arg3?: {
    readonly ownedSkinIds?: readonly string[];
    readonly ownedTrailIds?: readonly string[];
  }
): ValidatedCosmeticLoadoutBonuses {
  let requestedSkinId: string | null | undefined;
  let requestedTrailId: string | null | undefined;
  let ownedSkinIds: readonly string[] | undefined;
  let ownedTrailIds: readonly string[] | undefined;

  if (arg1 && typeof arg1 === 'object') {
    requestedSkinId = arg1.skinId;
    requestedTrailId = arg1.trailId;
    ownedSkinIds = arg1.unlockedSkinIds ?? arg1.ownedSkinIds;
    ownedTrailIds = arg1.unlockedLaserTrailIds ?? arg1.ownedTrailIds;
  } else {
    requestedSkinId = arg1;
    requestedTrailId = arg2;
    ownedSkinIds = arg3?.ownedSkinIds;
    ownedTrailIds = arg3?.ownedTrailIds;
  }

  const defaultSkin = COSMETIC_SHOP_ITEMS_BY_ID[DEFAULT_SKIN_ID];
  const defaultTrail = COSMETIC_SHOP_ITEMS_BY_ID[DEFAULT_TRAIL_ID];

  let resolvedSkin = getCosmeticShopItem(requestedSkinId);
  if (!resolvedSkin || resolvedSkin.category !== 'SKIN') {
    resolvedSkin = defaultSkin;
  } else if (
    ownedSkinIds &&
    !resolvedSkin.isDefaultFree &&
    !ownedSkinIds.includes(resolvedSkin.id)
  ) {
    resolvedSkin = defaultSkin;
  }

  let resolvedTrail = getCosmeticShopItem(requestedTrailId);
  if (!resolvedTrail || resolvedTrail.category !== 'TRAIL') {
    resolvedTrail = defaultTrail;
  } else if (
    ownedTrailIds &&
    !resolvedTrail.isDefaultFree &&
    !ownedTrailIds.includes(resolvedTrail.id)
  ) {
    resolvedTrail = defaultTrail;
  }

  const skinSpec = resolvedSkin.skinGameplay ?? defaultSkin.skinGameplay!;
  const trailSpec = resolvedTrail.trailGameplay ?? defaultTrail.trailGameplay!;

  const bonusMaxHp = Math.max(
    0,
    Math.min(COSMETIC_LOADOUT_BALANCE_CAPS.maxBonusHp, Math.round(skinSpec.bonusMaxHp))
  );
  const damageBonusRatio = Math.max(
    COSMETIC_LOADOUT_BALANCE_CAPS.minDamageBonusRatio,
    Math.min(
      COSMETIC_LOADOUT_BALANCE_CAPS.maxDamageBonusRatio,
      trailSpec.damageBonusRatio
    )
  );
  const speedBonusRatio = Math.max(
    0,
    Math.min(
      COSMETIC_LOADOUT_BALANCE_CAPS.maxSpeedBonusRatio,
      skinSpec.speedBonusRatio ?? 0
    )
  );
  const heatReductionRatio = Math.max(
    0,
    Math.min(
      COSMETIC_LOADOUT_BALANCE_CAPS.maxHeatReductionRatio,
      (skinSpec.heatReductionRatio ?? 0) + (trailSpec.heatReductionRatio ?? 0)
    )
  );
  const fireRateDeltaRatio = Math.max(
    COSMETIC_LOADOUT_BALANCE_CAPS.minFireRateBonusRatio,
    Math.min(
      COSMETIC_LOADOUT_BALANCE_CAPS.maxFireRateBonusRatio,
      (skinSpec.fireRateBonusRatio ?? 0) + (trailSpec.fireRateDeltaRatio ?? 0)
    )
  );
  const projectileSpeedBonusRatio = Math.max(
    0,
    Math.min(
      COSMETIC_LOADOUT_BALANCE_CAPS.maxProjectileSpeedBonusRatio,
      (skinSpec.projectileSpeedBonusRatio ?? 0) +
        (trailSpec.projectileSpeedBonusRatio ?? 0)
    )
  );
  const bonusShield = Math.max(
    0,
    Math.min(
      COSMETIC_LOADOUT_BALANCE_CAPS.maxShieldBonus,
      Math.round(skinSpec.shieldBonus ?? 0)
    )
  );

  return {
    skinId: resolvedSkin.id,
    trailId: resolvedTrail.id,
    bonusMaxHp,
    damageMultiplier: Number((1 + damageBonusRatio).toFixed(4)),
    speedMultiplier: Number((1 + speedBonusRatio).toFixed(4)),
    heatMultiplier: Number((1 - heatReductionRatio).toFixed(4)),
    fireRateMultiplier: Number((1 + fireRateDeltaRatio).toFixed(4)),
    projectileSpeedMultiplier: Number((1 + projectileSpeedBonusRatio).toFixed(4)),
    bonusShield,
    thrusterStyle: skinSpec.thrusterStyle,
    auraStyle: skinSpec.auraStyle,
    thrusterColorNumber: skinSpec.thrusterColorNumber,
    thrusterColorHex: skinSpec.thrusterColorHex,
    trailVfxStyle: trailSpec.vfxStyle,
    trailColorNumber: resolvedTrail.trailColorNumber ?? 0x22d3ee,
    trailColorHex: resolvedTrail.trailColorHex ?? '#22d3ee',
    impactColorNumber: trailSpec.impactColorNumber,
    impactColorHex: trailSpec.impactColorHex,
    skinPassiveName: skinSpec.passiveName,
    trailPassiveName: trailSpec.passiveName,
  };
}

// ============================================================================
// SISTEMA DE LOGROS (ACHIEVEMENTS)
// ============================================================================

export type AchievementCategory =
  | 'COMBATE'
  | 'SUPERVIVENCIA'
  | 'PROGRESO'
  | 'PVP'
  | 'ARENA MEDIEVAL'
  | 'COLECCIÓN';

export type AchievementRewardCurrency = 'ESTELAS' | 'GOLD_COINS';

export interface AchievementDefinition {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly category: AchievementCategory;
  readonly targetValue: number;
  readonly rewardEstelas: number;
  readonly rewardGoldCoins?: number;
  readonly rewardCurrency?: AchievementRewardCurrency;
  readonly getCurrentValue: (stats: PlayerProfileMetricsInput) => number;
}

export interface PlayerProfileMetricsInput {
  readonly level: number;
  readonly totalXp: number;
  readonly soloBestLevel: number;
  readonly soloBestScore: number;
  readonly totalPolygonsDestroyed: number;
  readonly totalEnemiesDefeated: number;
  readonly totalParries: number;
  readonly totalMatchesPlayed: number;
  readonly pvpWins: number;
  readonly pvpVictoryPoints: number;
  readonly pvpKills: number;
  readonly pvpMatchesPlayed: number;
  readonly missionsCompleted: number;
  readonly unlockedCosmeticsCount: number;
  readonly survivalBestWave: number;
  readonly survivalMaxScore: number;
  readonly survivalEnemiesDefeated: number;
  readonly survivalBossesDefeated: number;
  readonly survivalMatchesPlayed: number;
  readonly survivalDropsCollected: number;
  readonly survivalOrbsCollected: number;
  readonly survivalBestNoDamageWaves: number;
  readonly medievalMatchesPlayed: number;
  readonly medievalWins: number;
  readonly medievalKills: number;
  readonly medievalGladiatorLevel: number;
  readonly medievalOwnedWeaponsCount: number;
  readonly medievalMaxWeaponLevel: number;
}

export interface EvaluatedAchievement {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly category: AchievementCategory;
  readonly currentValue: number;
  readonly targetValue: number;
  readonly progressPercent: number;
  readonly unlocked: boolean;
  readonly claimed: boolean;
  readonly rewardCurrency: AchievementRewardCurrency;
  readonly rewardEstelas: number;
  readonly rewardGoldCoins: number;
}

export const ACHIEVEMENTS_CATALOG: readonly AchievementDefinition[] = [
  {
    id: 'ACHV_FIRST_SORTIE',
    title: 'Primer Despliegue',
    description: 'Participa en tu primera partida en cualquier modo de Geometric Arena.',
    category: 'PROGRESO',
    targetValue: 1,
    rewardEstelas: 50,
    getCurrentValue: (m) => m.totalMatchesPlayed,
  },
  {
    id: 'ACHV_POLY_HUNTER',
    title: 'Cazador Geométrico',
    description: 'Destruye 50 polígonos geométricos entre modos Online y Offline.',
    category: 'COMBATE',
    targetValue: 50,
    rewardEstelas: 60,
    getCurrentValue: (m) => m.totalPolygonsDestroyed,
  },
  {
    id: 'ACHV_SWARM_SLAYER',
    title: 'Erradicador de Enjambres',
    description: 'Derrota 25 enemigos en Supervivencia, Offline o Cooperativo Online.',
    category: 'COMBATE',
    targetValue: 25,
    rewardEstelas: 75,
    getCurrentValue: (m) => m.totalEnemiesDefeated,
  },
  {
    id: 'ACHV_LEVEL_5',
    title: 'Ascenso Táctico',
    description: 'Alcanza el Nivel 5 de piloto.',
    category: 'PROGRESO',
    targetValue: 5,
    rewardEstelas: 70,
    getCurrentValue: (m) => m.level,
  },
  {
    id: 'ACHV_LEVEL_10',
    title: 'Veterano de la Arena',
    description: 'Alcanza el Nivel 10 de piloto.',
    category: 'PROGRESO',
    targetValue: 10,
    rewardEstelas: 120,
    getCurrentValue: (m) => m.level,
  },
  {
    id: 'ACHV_LEVEL_20',
    title: 'Comandante Apex',
    description: 'Alcanza el Nivel 20 de piloto.',
    category: 'PROGRESO',
    targetValue: 20,
    rewardEstelas: 200,
    getCurrentValue: (m) => m.level,
  },
  {
    id: 'ACHV_LASER_REFLEX',
    title: 'Reflejos de Láser',
    description: 'Devuelve 3 ataques enemigos taimeando el láser o el parry.',
    category: 'COMBATE',
    targetValue: 3,
    rewardEstelas: 90,
    getCurrentValue: (m) => m.totalParries,
  },
  {
    id: 'ACHV_PARRY_MASTER',
    title: 'Maestro del Parry',
    description: 'Completa 15 desvíos perfectos de proyectiles enemigos.',
    category: 'COMBATE',
    targetValue: 15,
    rewardEstelas: 180,
    getCurrentValue: (m) => m.totalParries,
  },
  {
    id: 'ACHV_PVP_FIRST_WIN',
    title: 'Primera Victoria PVP',
    description: 'Gana tu primer duelo competitivo 1 vs 1 en PVP Online.',
    category: 'PVP',
    targetValue: 1,
    rewardEstelas: 90,
    getCurrentValue: (m) => m.pvpWins,
  },
  {
    id: 'ACHV_PVP_DUELIST',
    title: 'Duelista Imparable',
    description: 'Acumula 5 victorias en PVP Online 1 vs 1.',
    category: 'PVP',
    targetValue: 5,
    rewardEstelas: 220,
    getCurrentValue: (m) => m.pvpWins,
  },
  {
    id: 'ACHV_STYLE_COLLECTOR',
    title: 'Coleccionista Estelar',
    description: 'Adquiere tu primera skin, estela, título o emblema en la Tienda del Menú.',
    category: 'COLECCIÓN',
    targetValue: 1,
    rewardEstelas: 60,
    getCurrentValue: (m) => m.unlockedCosmeticsCount,
  },
  {
    id: 'ACHV_AEGIS_DEFENDER',
    title: 'Defensor de la Arena',
    description: 'Derrota 100 enemigos acumulados en defensa de la arena espacial.',
    category: 'COMBATE',
    targetValue: 100,
    rewardEstelas: 160,
    getCurrentValue: (m) => m.totalEnemiesDefeated,
  },
  // --- LOGROS DE SUPERVIVENCIA (RECOMPENSAS EQUILIBRADAS DE ESTELAS) ---
  {
    id: 'ACHV_SURV_FIRST_WAVE',
    title: 'Primera Oleada',
    description: 'Completa la oleada 1 en el modo Supervivencia (Offline u Online).',
    category: 'SUPERVIVENCIA',
    targetValue: 1,
    rewardEstelas: 30,
    getCurrentValue: (m) => m.survivalBestWave,
  },
  {
    id: 'ACHV_SURV_SURVIVOR',
    title: 'Superviviente',
    description: 'Supera la oleada 5 en una partida de Supervivencia.',
    category: 'SUPERVIVENCIA',
    targetValue: 5,
    rewardEstelas: 60,
    getCurrentValue: (m) => m.survivalBestWave,
  },
  {
    id: 'ACHV_SURV_ENDURANCE',
    title: 'Resistencia',
    description: 'Alcanza la oleada 10 soportando el escalado progresivo de enemigos.',
    category: 'SUPERVIVENCIA',
    targetValue: 10,
    rewardEstelas: 120,
    getCurrentValue: (m) => m.survivalBestWave,
  },
  {
    id: 'ACHV_SURV_HUNTER',
    title: 'Cazador',
    description: 'Derrota 50 enemigos acumulados en el modo Supervivencia.',
    category: 'SUPERVIVENCIA',
    targetValue: 50,
    rewardEstelas: 55,
    getCurrentValue: (m) => m.survivalEnemiesDefeated,
  },
  {
    id: 'ACHV_SURV_BOSS_HUNTER',
    title: 'Cazador de Jefes',
    description: 'Derrota tu primer Jefe de oleada en Supervivencia.',
    category: 'SUPERVIVENCIA',
    targetValue: 1,
    rewardEstelas: 80,
    getCurrentValue: (m) => m.survivalBossesDefeated,
  },
  {
    id: 'ACHV_SURV_EXECUTIONER',
    title: 'Verdugo',
    description: 'Derrota 200 enemigos acumulados en Supervivencia.',
    category: 'SUPERVIVENCIA',
    targetValue: 200,
    rewardEstelas: 135,
    getCurrentValue: (m) => m.survivalEnemiesDefeated,
  },
  {
    id: 'ACHV_SURV_COLLECTOR',
    title: 'Coleccionista',
    description: 'Recoge 35 drops físicos de enemigos en el campo de batalla.',
    category: 'SUPERVIVENCIA',
    targetValue: 35,
    rewardEstelas: 65,
    getCurrentValue: (m) => m.survivalDropsCollected,
  },
  {
    id: 'ACHV_SURV_ORB_MASTER',
    title: 'Dominio de Orbes',
    description: 'Recoge 15 orbes temporales durante partidas de Supervivencia.',
    category: 'SUPERVIVENCIA',
    targetValue: 15,
    rewardEstelas: 75,
    getCurrentValue: (m) => m.survivalOrbsCollected,
  },
  {
    id: 'ACHV_SURV_UNTOUCHABLE',
    title: 'Intocable',
    description: 'Completa una oleada entera de Supervivencia sin recibir daño.',
    category: 'SUPERVIVENCIA',
    targetValue: 1,
    rewardEstelas: 95,
    getCurrentValue: (m) => m.survivalBestNoDamageWaves,
  },
  {
    id: 'ACHV_SURV_VETERAN',
    title: 'Veterano',
    description: 'Completa 10 partidas registradas en el modo Supervivencia.',
    category: 'SUPERVIVENCIA',
    targetValue: 10,
    rewardEstelas: 150,
    getCurrentValue: (m) => m.survivalMatchesPlayed,
  },
  // --- LOGROS DE ARENA MEDIEVAL (RECOMPENSAS EN MONEDAS DE ORO) ---
  {
    id: 'ACHV_MED_FIRST_DUEL',
    title: 'Bautismo del Coliseo',
    description: 'Completa tu primer combate oficial en Arena Medieval Online.',
    category: 'ARENA MEDIEVAL',
    targetValue: 1,
    rewardEstelas: 0,
    rewardGoldCoins: 50,
    rewardCurrency: 'GOLD_COINS',
    getCurrentValue: (m) => m.medievalMatchesPlayed,
  },
  {
    id: 'ACHV_MED_FIRST_WIN',
    title: 'Primera Sangre Imperial',
    description: 'Consigue tu primera victoria en un duelo 1 vs 1 de Arena Medieval.',
    category: 'ARENA MEDIEVAL',
    targetValue: 1,
    rewardEstelas: 0,
    rewardGoldCoins: 100,
    rewardCurrency: 'GOLD_COINS',
    getCurrentValue: (m) => m.medievalWins,
  },
  {
    id: 'ACHV_MED_GLADIATOR_VETERAN',
    title: 'Campeón del Coliseo',
    description: 'Acumula 5 victorias en combates oficiales de Arena Medieval.',
    category: 'ARENA MEDIEVAL',
    targetValue: 5,
    rewardEstelas: 0,
    rewardGoldCoins: 250,
    rewardCurrency: 'GOLD_COINS',
    getCurrentValue: (m) => m.medievalWins,
  },
  {
    id: 'ACHV_MED_SLAYER',
    title: 'Filo Implacable',
    description: 'Consigue 15 eliminaciones acumuladas en Arena Medieval.',
    category: 'ARENA MEDIEVAL',
    targetValue: 15,
    rewardEstelas: 0,
    rewardGoldCoins: 180,
    rewardCurrency: 'GOLD_COINS',
    getCurrentValue: (m) => m.medievalKills,
  },
  {
    id: 'ACHV_MED_LEVEL_5',
    title: 'Gladiador Forjado',
    description: 'Alcanza el Nivel 5 con tu Gladiador en Arena Medieval.',
    category: 'ARENA MEDIEVAL',
    targetValue: 5,
    rewardEstelas: 0,
    rewardGoldCoins: 150,
    rewardCurrency: 'GOLD_COINS',
    getCurrentValue: (m) => m.medievalGladiatorLevel,
  },
  {
    id: 'ACHV_MED_ARSENAL',
    title: 'Maestro de Armería',
    description: 'Posee 3 armas medievales distintas en tu arsenal de gladiador.',
    category: 'ARENA MEDIEVAL',
    targetValue: 3,
    rewardEstelas: 0,
    rewardGoldCoins: 200,
    rewardCurrency: 'GOLD_COINS',
    getCurrentValue: (m) => m.medievalOwnedWeaponsCount,
  },
  {
    id: 'ACHV_MED_WEAPON_HEAVY',
    title: 'Golpe Devastador',
    description: 'Mejora cualquier arma medieval hasta el Nivel 5 y desbloquea su Ataque Fuerte.',
    category: 'ARENA MEDIEVAL',
    targetValue: 5,
    rewardEstelas: 0,
    rewardGoldCoins: 160,
    rewardCurrency: 'GOLD_COINS',
    getCurrentValue: (m) => m.medievalMaxWeaponLevel,
  },
  {
    id: 'ACHV_MED_WEAPON_SPECIAL',
    title: 'Maestría Legendaria',
    description: 'Eleva cualquier arma medieval al Nivel 12 y domina su Habilidad Especial.',
    category: 'ARENA MEDIEVAL',
    targetValue: 12,
    rewardEstelas: 0,
    rewardGoldCoins: 350,
    rewardCurrency: 'GOLD_COINS',
    getCurrentValue: (m) => m.medievalMaxWeaponLevel,
  },
];

export const ACHIEVEMENTS_BY_ID: Readonly<Record<string, AchievementDefinition>> =
  Object.fromEntries(ACHIEVEMENTS_CATALOG.map((a) => [a.id, a]));

export function buildAchievementRewardKey(achievementId: string): string {
  return `achv:${achievementId}`;
}

export function extractProfileMetricsFromProgress(
  progress: AccountProgressDocument
): PlayerProfileMetricsInput {
  const paidCosmeticsCount =
    progress.station.unlockedCosmetics.filter((id) => {
      const item = COSMETIC_SHOP_ITEMS_BY_ID[id];
      return Boolean(item && !item.isDefaultFree);
    }).length +
    progress.station.unlockedVisualDesigns.filter((id) => {
      const item = COSMETIC_SHOP_ITEMS_BY_ID[id];
      return Boolean(item && !item.isDefaultFree);
    }).length +
    progress.station.unlockedTitles.filter((id) => {
      const item = COSMETIC_SHOP_ITEMS_BY_ID[id];
      return Boolean(item && !item.isDefaultFree);
    }).length +
    progress.station.unlockedBadges.filter((id) => {
      const item = COSMETIC_SHOP_ITEMS_BY_ID[id];
      return Boolean(item && !item.isDefaultFree);
    }).length;

  const survival = progress.survival ?? {
    maxScore: 0,
    bestWave: 0,
    totalWavesCompleted: 0,
    totalEnemiesDefeated: 0,
    totalBossesDefeated: 0,
    matchesPlayed: 0,
    bestIndividualScore: 0,
    bestRecordDateMs: 0,
    totalDropsCollected: 0,
    totalOrbsCollected: 0,
    bestNoDamageWaves: 0,
    recordedMatchIds: [],
  };

  const computedLevel = Math.max(
    1,
    progress.ship.level,
    progress.stats.soloBestLevel,
    1 +
      Math.floor(
        (progress.ship.totalXpAccumulated +
          progress.station.stationXp +
          progress.pvp.wins * 400 +
          progress.pvp.kills * 45 +
          survival.totalWavesCompleted * 70) /
          500
      )
  );

  const gladiator = progress.gladiator;
  const medievalOwnedWeaponsCount = Array.isArray(gladiator?.ownedWeaponIds)
    ? gladiator.ownedWeaponIds.length
    : 1;
  const medievalMaxWeaponLevel = gladiator?.weaponMastery
    ? Object.values(gladiator.weaponMastery).reduce(
        (maxLvl, entry) => Math.max(maxLvl, entry?.level ?? 1),
        1
      )
    : 1;

  return {
    level: Math.min(100, computedLevel),
    totalXp: progress.ship.totalXpAccumulated + progress.station.stationXp,
    soloBestLevel: Math.max(1, progress.stats.soloBestLevel),
    soloBestScore: Math.max(0, progress.stats.soloBestScore, survival.maxScore),
    totalPolygonsDestroyed:
      progress.stats.soloPolygonsDestroyed + progress.stats.onlinePolygonsDestroyed,
    totalEnemiesDefeated:
      progress.stats.soloEnemiesDefeated +
      progress.stats.onlineEnemiesDefeated +
      progress.stats.onlineGroundEnemiesDefeated,
    totalParries: progress.stats.onlineParryPerfectCount,
    totalMatchesPlayed:
      progress.stats.soloMatchesPlayed +
      progress.stats.onlineMatchesJoined +
      progress.pvp.matchesPlayed,
    pvpWins: progress.pvp.wins,
    pvpVictoryPoints: progress.pvp.victoryPoints,
    pvpKills: progress.pvp.kills,
    pvpMatchesPlayed: progress.pvp.matchesPlayed,
    missionsCompleted:
      progress.station.completedMissionsCount +
      progress.station.completedOperationsCount +
      progress.station.completedContractsCount,
    unlockedCosmeticsCount: paidCosmeticsCount,
    survivalBestWave: Math.max(0, survival.bestWave),
    survivalMaxScore: Math.max(0, survival.maxScore),
    survivalEnemiesDefeated: Math.max(0, survival.totalEnemiesDefeated),
    survivalBossesDefeated: Math.max(0, survival.totalBossesDefeated),
    survivalMatchesPlayed: Math.max(0, survival.matchesPlayed),
    survivalDropsCollected: Math.max(0, survival.totalDropsCollected),
    survivalOrbsCollected: Math.max(0, survival.totalOrbsCollected),
    survivalBestNoDamageWaves: Math.max(0, survival.bestNoDamageWaves),
    medievalMatchesPlayed: Math.max(0, gladiator?.matchesPlayed ?? 0),
    medievalWins: Math.max(0, gladiator?.wins ?? 0),
    medievalKills: Math.max(0, gladiator?.kills ?? 0),
    medievalGladiatorLevel: Math.max(1, gladiator?.level ?? 1),
    medievalOwnedWeaponsCount,
    medievalMaxWeaponLevel,
  };
}

export function evaluateAchievements(
  metrics: PlayerProfileMetricsInput,
  claimedIds: ReadonlySet<string>
): EvaluatedAchievement[] {
  return ACHIEVEMENTS_CATALOG.map((def) => {
    const currentValue = Math.max(0, Math.floor(def.getCurrentValue(metrics)));
    const unlocked = currentValue >= def.targetValue;
    const progressPercent = Math.min(
      100,
      Math.round((currentValue / Math.max(1, def.targetValue)) * 100)
    );
    const claimed =
      claimedIds.has(def.id) || claimedIds.has(buildAchievementRewardKey(def.id));
    const rewardCurrency: AchievementRewardCurrency =
      def.rewardCurrency ?? 'ESTELAS';
    const rewardGoldCoins =
      rewardCurrency === 'GOLD_COINS' ? Math.max(0, def.rewardGoldCoins ?? 0) : 0;
    const rewardEstelas =
      rewardCurrency === 'ESTELAS' ? Math.max(0, def.rewardEstelas) : 0;
    return {
      id: def.id,
      title: def.title,
      description: def.description,
      category: def.category,
      currentValue,
      targetValue: def.targetValue,
      progressPercent,
      unlocked,
      claimed,
      rewardCurrency,
      rewardEstelas,
      rewardGoldCoins,
    };
  });
}

// ============================================================================
// SISTEMA DE RANKING GLOBAL
// ============================================================================

export type RankingCategory = 'GLOBAL' | 'PVP' | 'LEVEL';

export type RankingTierId =
  | 'BRONZE'
  | 'SILVER'
  | 'GOLD'
  | 'PLATINUM'
  | 'DIAMOND'
  | 'APEX';

export interface RankingTierSpec {
  readonly id: RankingTierId;
  readonly label: string;
  readonly minScore: number;
  readonly accentHex: string;
}

export const RANKING_TIERS: readonly RankingTierSpec[] = [
  { id: 'BRONZE', label: 'Bronce', minScore: 0, accentHex: '#d97706' },
  { id: 'SILVER', label: 'Plata', minScore: 300, accentHex: '#94a3b8' },
  { id: 'GOLD', label: 'Oro', minScore: 900, accentHex: '#facc15' },
  { id: 'PLATINUM', label: 'Platino', minScore: 1800, accentHex: '#22d3ee' },
  { id: 'DIAMOND', label: 'Diamante', minScore: 3200, accentHex: '#818cf8' },
  { id: 'APEX', label: 'Apex Legendario', minScore: 5500, accentHex: '#fb7185' },
];

export function resolveRankingTier(score: number): RankingTierSpec {
  let chosen = RANKING_TIERS[0];
  for (const tier of RANKING_TIERS) {
    if (score >= tier.minScore) {
      chosen = tier;
    }
  }
  return chosen;
}

export function computeRankingScore(metrics: PlayerProfileMetricsInput): number {
  return Math.max(
    0,
    Math.round(
      metrics.pvpVictoryPoints * 150 +
        metrics.pvpKills * 12 +
        metrics.level * 45 +
        Math.floor(metrics.soloBestScore / 150) +
        metrics.totalEnemiesDefeated * 3 +
        metrics.totalParries * 25 +
        metrics.missionsCompleted * 60
    )
  );
}

export interface RankingEntryDto {
  readonly position: number;
  readonly accountId: string;
  readonly username: string;
  readonly level: number;
  readonly rankingScore: number;
  readonly tierId: RankingTierId;
  readonly tierLabel: string;
  readonly tierAccentHex: string;
  readonly pvpVictoryPoints: number;
  readonly pvpWins: number;
  readonly pvpKills: number;
  readonly soloBestScore: number;
  readonly totalEnemiesDefeated: number;
  readonly totalParries: number;
  readonly equippedSkinId: string;
  readonly equippedTitleId: string;
  readonly equippedBadgeId: string;
  readonly achievementsUnlockedCount: number;
}

export interface RankingResponseDto {
  readonly ok: true;
  readonly category: RankingCategory;
  readonly totalPlayers: number;
  readonly entries: readonly RankingEntryDto[];
  readonly myRank: RankingEntryDto | null;
  readonly updatedAtMs: number;
}
