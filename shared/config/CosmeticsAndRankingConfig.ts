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
  readonly trailColorNumber?: number;
  readonly trailColorHex?: string;
  readonly badgeIconName?: 'SHIELD' | 'ATTACK_CROSSHAIR' | 'STAR' | 'ENERGY' | 'ATTACK_COMBAT';
  readonly badgeTone?: 'emerald' | 'cyan' | 'amber' | 'rose';
  readonly isDefaultFree?: boolean;
}

export const DEFAULT_SKIN_ID = 'SKIN_DEFAULT' as const;
export const DEFAULT_TRAIL_ID = 'TRAIL_DEFAULT' as const;
export const DEFAULT_TITLE_ID = 'TITLE_RECLUTA' as const;
export const DEFAULT_BADGE_ID = 'BADGE_RECRUIT' as const;

export const COSMETIC_SHOP_CATALOG: readonly CosmeticShopItemSpec[] = [
  // --- SKINS DE CHASIS (ONLINE Y OFFLINE) ---
  {
    id: DEFAULT_SKIN_ID,
    category: 'SKIN',
    name: 'Aegis Estándar',
    description: 'Acabado táctico original de cada evolución geométrica.',
    priceEstelas: 0,
    rarity: 'ESTÁNDAR',
    accentHex: '#34d399',
    accentNumber: 0x34d399,
    isDefaultFree: true,
  },
  {
    id: 'SKIN_SOLAR_APEX',
    category: 'SKIN',
    name: 'Ápex Solar',
    description: 'Blindaje dorado fotovoltaico con núcleo incandescente visible en Online y Offline.',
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
  },
  {
    id: 'SKIN_CRIMSON_VORTEX',
    category: 'SKIN',
    name: 'Vórtice Carmesí',
    description: 'Placas de obsidiana y aristas rubí de alta temperatura para combate cercano.',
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
  },
  {
    id: 'SKIN_COBALT_PHANTOM',
    category: 'SKIN',
    name: 'Espectro Cobalto',
    description: 'Chasis azul zafiro de baja firma térmica con ribetes de plasma gélido.',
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
  },
  {
    id: 'SKIN_EMERALD_CYBER',
    category: 'SKIN',
    name: 'Mamba Esmeralda',
    description: 'Aleación táctica verde jade con circuitos energéticos de sobrecarga.',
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
  },
  {
    id: 'SKIN_AMETHYST_NOVA',
    category: 'SKIN',
    name: 'Nova Amatista',
    description: 'Cobertura cristalina violeta de reactor cuántico con filamentos magenta.',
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
  },
  {
    id: 'SKIN_FROST_TITAN',
    category: 'SKIN',
    name: 'Titán Glacial',
    description: 'Casco platino ártico con acabados criogénicos cian de alta visibilidad.',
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
  },
  {
    id: 'SKIN_OBSIDIAN_CROWN',
    category: 'SKIN',
    name: 'Corona Obsidiana',
    description: 'Edición legendaria carbono-oro para los comandantes más temidos de la arena.',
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
  },

  // --- ESTELAS DE LÁSER Y PROPULSIÓN (ONLINE Y OFFLINE) ---
  {
    id: DEFAULT_TRAIL_ID,
    category: 'TRAIL',
    name: 'Pulso Cian Estándar',
    description: 'Haz láser y destellos cinéticos en espectro cian reglamentario.',
    priceEstelas: 0,
    rarity: 'ESTÁNDAR',
    accentHex: '#22d3ee',
    accentNumber: 0x22d3ee,
    trailColorHex: '#22d3ee',
    trailColorNumber: 0x22d3ee,
    isDefaultFree: true,
  },
  {
    id: 'TRAIL_PLASMA_GOLD',
    category: 'TRAIL',
    name: 'Filo Solar Dorado',
    description: 'Tiñe el corte láser y los impulsos de tu nave con energía dorada intensa.',
    priceEstelas: 150,
    rarity: 'RARO',
    accentHex: '#facc15',
    accentNumber: 0xfacc15,
    trailColorHex: '#facc15',
    trailColorNumber: 0xfacc15,
  },
  {
    id: 'TRAIL_CRIMSON_ARC',
    category: 'TRAIL',
    name: 'Arco Carmesí',
    description: 'Corte láser rojo plasma y estelas de dash carmesí en todos los modos.',
    priceEstelas: 200,
    rarity: 'RARO',
    accentHex: '#f43f5e',
    accentNumber: 0xf43f5e,
    trailColorHex: '#f43f5e',
    trailColorNumber: 0xf43f5e,
  },
  {
    id: 'TRAIL_VOID_VIOLET',
    category: 'TRAIL',
    name: 'Rayo del Vacío',
    description: 'Descarga espectral violeta para láser, desvíos y estelas de impulso.',
    priceEstelas: 280,
    rarity: 'ÉPICO',
    accentHex: '#c084fc',
    accentNumber: 0xc084fc,
    trailColorHex: '#c084fc',
    trailColorNumber: 0xc084fc,
  },
  {
    id: 'TRAIL_PRISM_EMERALD',
    category: 'TRAIL',
    name: 'Hiper-Esmeralda',
    description: 'Láser de espectro esmeralda de alta densidad con estela radiante.',
    priceEstelas: 360,
    rarity: 'LEGENDARIO',
    accentHex: '#34d399',
    accentNumber: 0x34d399,
    trailColorHex: '#34d399',
    trailColorNumber: 0x34d399,
  },

  // --- TÍTULOS DE PERFIL Y RANKING ---
  {
    id: DEFAULT_TITLE_ID,
    category: 'TITLE',
    name: 'Recluta Aegis',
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

// ============================================================================
// SISTEMA DE LOGROS (ACHIEVEMENTS)
// ============================================================================

export type AchievementCategory = 'COMBATE' | 'PROGRESO' | 'PVP' | 'COLECCIÓN';

export interface AchievementDefinition {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly category: AchievementCategory;
  readonly targetValue: number;
  readonly rewardEstelas: number;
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
  readonly rewardEstelas: number;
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
    title: 'Defensor de Aegis-Hex',
    description: 'Derrota 100 enemigos acumulados en defensa de la estación y la arena.',
    category: 'COMBATE',
    targetValue: 100,
    rewardEstelas: 160,
    getCurrentValue: (m) => m.totalEnemiesDefeated,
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

  const computedLevel = Math.max(
    1,
    progress.ship.level,
    progress.stats.soloBestLevel,
    1 +
      Math.floor(
        (progress.ship.totalXpAccumulated +
          progress.station.stationXp +
          progress.pvp.wins * 400 +
          progress.pvp.kills * 45) /
          500
      )
  );

  return {
    level: Math.min(100, computedLevel),
    totalXp: progress.ship.totalXpAccumulated + progress.station.stationXp,
    soloBestLevel: Math.max(1, progress.stats.soloBestLevel),
    soloBestScore: Math.max(0, progress.stats.soloBestScore),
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
      rewardEstelas: def.rewardEstelas,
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
