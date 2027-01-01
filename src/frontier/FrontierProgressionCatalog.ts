/**
 * GEOMETRIC ARENA: FRONTIER — Stage 6 Colony Progression, Missions & Additive Unlocks Catalog
 *
 * Pure, immutable, DOM/Phaser-independent catalog shared across `FrontierColonyProgression`,
 * `OfflineFrontierRoom`, `FrontierOfflineSessionView`, and Node verification suites.
 *
 * Design guarantees:
 * - All 10 Stage 1-5 blueprints and 4 Stage 4 workstation recipes remain unlocked from Rank 1.
 * - Colony Ranks 2..5 grant additive Tier 2-5 blueprints, workstation recipes, and Colony Core perks.
 * - Colony Rank is linked 1:1 with `world.colony.coreLevel` (no duplicate rank concept).
 * - Every mission objective and rank requirement is verifiable against authoritative state.
 * - Rewards are calibrated to Stage 2-5 mining/build economy without breaking resource balance.
 */

import type {
  FrontierMissionCategory,
  FrontierMissionKind,
} from './FrontierOfflineTypes';

export type FrontierUnlockKind = 'BLUEPRINT' | 'RECIPE' | 'PERK';

export type FrontierColonyPerkId =
  | 'CORE_HULL_REINFORCEMENT_1'
  | 'CORE_HULL_REINFORCEMENT_2'
  | 'CORE_RESERVE_EXPANSION'
  | 'CITADEL_CORE_OVERDRIVE';

export interface FrontierUnlockSpec {
  readonly id: string;
  readonly kind: FrontierUnlockKind;
  readonly requiredRank: number;
  readonly name: string;
  readonly shortDescription: string;
}

export interface FrontierMissionReward {
  readonly minerals?: number;
  readonly alloy?: number;
  readonly crystal?: number;
  readonly biomass?: number;
  readonly custom?: Readonly<Record<string, number>>;
}

export type FrontierObjectiveMetric =
  // Exploration (deterministic world state)
  | { readonly type: 'DISCOVERED_CHUNKS' }
  | { readonly type: 'DISCOVERED_BIOMES' }
  // Mining (authoritative cumulative stats)
  | { readonly type: 'MINED_RESOURCE'; readonly resourceKind: 'minerals' | 'alloy' | 'crystal' | 'ANY' }
  | { readonly type: 'ASTEROIDS_DEPLETED' }
  // Construction & Infrastructure (live presence verified against real structures & power grid)
  | { readonly type: 'LIVE_ACTIVE_STRUCTURES'; readonly kinds: readonly string[] }
  | { readonly type: 'LIVE_PRESENT_STRUCTURES'; readonly kinds: readonly string[] }
  | { readonly type: 'GRID_SURPLUS_ACTIVE' }
  // Crafting (authoritative cumulative stats)
  | { readonly type: 'CRAFTED_RECIPE'; readonly recipeId: string }
  | { readonly type: 'CRAFTED_TOTAL' }
  // Survival & Combat (authoritative deduplicated counters)
  | { readonly type: 'WAVES_CLEARED' }
  | { readonly type: 'ENEMIES_DEFEATED' }
  // Maintenance (authoritative repair counter)
  | { readonly type: 'REPAIRS_COMPLETED' };

export interface FrontierMissionObjectiveSpec {
  readonly id: string;
  readonly label: string;
  readonly target: number;
  readonly metric: FrontierObjectiveMetric;
}

export interface FrontierMissionSpec {
  readonly id: string;
  readonly kind: FrontierMissionKind;
  readonly category: FrontierMissionCategory;
  readonly minRank: number;
  readonly prerequisiteMissionIds: readonly string[];
  readonly title: string;
  readonly description: string;
  readonly objectives: readonly FrontierMissionObjectiveSpec[];
  readonly reward: FrontierMissionReward;
}

export interface FrontierRankRequirementSpec {
  readonly id: string;
  readonly label: string;
  readonly kind:
    | 'MISSION_COMPLETED'
    | 'DISCOVERED_CHUNKS'
    | 'LIVE_ACTIVE_STRUCTURES'
    | 'LIVE_PRESENT_STRUCTURES'
    | 'WAVES_CLEARED'
    | 'ENEMIES_DEFEATED'
    | 'REPAIRS_COMPLETED';
  readonly missionId?: string;
  readonly structureKinds?: readonly string[];
  readonly target: number;
}

export interface FrontierColonyRankSpec {
  readonly rank: number;
  readonly title: string;
  readonly subtitle: string;
  readonly requirements: readonly FrontierRankRequirementSpec[];
  readonly unlockBlueprintIds: readonly string[];
  readonly unlockRecipeIds: readonly string[];
  readonly unlockPerkIds: readonly FrontierColonyPerkId[];
  readonly coreMaxHpBonus: number;
  readonly coreMaxShieldBonus: number;
  readonly energyReserveCapacityBonus: number;
}

export const FRONTIER_PROGRESSION_CONFIG = Object.freeze({
  MIN_COLONY_RANK: 1,
  MAX_COLONY_RANK: 5,
  MAX_ACTIVE_CONTRACTS: 3,
  MAX_TRACKED_MISSIONS: 3,
  MAX_PROCESSED_EVENT_KEYS: 512,
  MAX_PENDING_NOTIFICATIONS: 32,
});

export const FRONTIER_MISSION_CATEGORY_LABELS: Readonly<Record<FrontierMissionCategory, string>> =
  Object.freeze({
    EXPLORATION: 'Exploración',
    MINING: 'Minería',
    CONSTRUCTION: 'Construcción',
    CRAFTING: 'Fabricación',
    SURVIVAL: 'Supervivencia',
    MAINTENANCE: 'Mantenimiento',
  });

export const FRONTIER_UNLOCK_SPECS: readonly FrontierUnlockSpec[] = Object.freeze([
  // Rank 2 unlocks
  {
    id: 'SOLAR_CAPACITOR',
    kind: 'BLUEPRINT',
    requiredRank: 2,
    name: 'Condensador solar',
    shortDescription: 'Banco fotovoltaico modular (+3.5 E/s y +140 de reserva eléctrica).',
  },
  {
    id: 'CRAFT_REPAIR_KIT_CELL',
    kind: 'RECIPE',
    requiredRank: 2,
    name: 'Celda de reparación',
    shortDescription: 'Receta de taller para ensamblar celdas de reparación industrial.',
  },
  {
    id: 'CORE_HULL_REINFORCEMENT_1',
    kind: 'PERK',
    requiredRank: 2,
    name: 'Refuerzo de casco I',
    shortDescription: 'Aumenta permanentemente la integridad máxima del Núcleo en +150 HP.',
  },

  // Rank 3 unlocks
  {
    id: 'ARMORED_WALL',
    kind: 'BLUEPRINT',
    requiredRank: 3,
    name: 'Muro blindado',
    shortDescription: 'Segmento perimetral reforzado sobre borde de plataforma (640 HP, blindaje 5).',
  },
  {
    id: 'CRAFT_ALLOY_CONCENTRATE',
    kind: 'RECIPE',
    requiredRank: 3,
    name: 'Aleación concentrada',
    shortDescription: 'Refinado de alto rendimiento: convierte mineral y cristal en +24 de aleación.',
  },
  {
    id: 'CORE_HULL_REINFORCEMENT_2',
    kind: 'PERK',
    requiredRank: 3,
    name: 'Refuerzo de casco II',
    shortDescription: 'Aumenta permanentemente la integridad máxima del Núcleo en +200 HP.',
  },

  // Rank 4 unlocks
  {
    id: 'HEAVY_TURRET',
    kind: 'BLUEPRINT',
    requiredRank: 4,
    name: 'Torreta pesada',
    shortDescription: 'Cañón defensivo de largo alcance (460 px, 46 daño/disparo, blindaje 3).',
  },
  {
    id: 'CRAFT_SHIELD_MATRIX_CELL',
    kind: 'RECIPE',
    requiredRank: 4,
    name: 'Matriz de escudo',
    shortDescription: 'Componente avanzado de defensa energética para bastiones.',
  },
  {
    id: 'CORE_RESERVE_EXPANSION',
    kind: 'PERK',
    requiredRank: 4,
    name: 'Expansión de reserva del Núcleo',
    shortDescription: 'Añade +100 a la capacidad eléctrica del Núcleo y +250 HP máximos.',
  },

  // Rank 5 unlocks
  {
    id: 'CORE_SHIELD_PYLON',
    kind: 'BLUEPRINT',
    requiredRank: 5,
    name: 'Pilón de escudo del Núcleo',
    shortDescription: 'Regenera escudo del Núcleo (+4/s) mientras la red eléctrica está activa.',
  },
  {
    id: 'CITADEL_CORE_OVERDRIVE',
    kind: 'PERK',
    requiredRank: 5,
    name: 'Sobrecarga de Ciudadela',
    shortDescription: 'Refuerza el Núcleo al máximo nivel (+400 HP máx. y +200 escudo máx.).',
  },
]);

export const FRONTIER_UNLOCK_SPEC_BY_ID: Readonly<Record<string, FrontierUnlockSpec>> =
  Object.freeze(Object.fromEntries(FRONTIER_UNLOCK_SPECS.map((u) => [u.id, u])));

export const FRONTIER_COLONY_RANKS: readonly FrontierColonyRankSpec[] = Object.freeze([
  {
    rank: 1,
    title: 'Puesto Avanzado',
    subtitle: 'Colonia inicial con todo el equipamiento base operativo.',
    requirements: [],
    unlockBlueprintIds: [],
    unlockRecipeIds: [],
    unlockPerkIds: [],
    coreMaxHpBonus: 0,
    coreMaxShieldBonus: 0,
    energyReserveCapacityBonus: 0,
  },
  {
    rank: 2,
    title: 'Base Operativa',
    subtitle: 'Establece reconocimiento inicial, extracción y red eléctrica industrial.',
    requirements: [
      {
        id: 'R2_M01',
        label: 'Completar misión "Reconocimiento inicial"',
        kind: 'MISSION_COMPLETED',
        missionId: 'M01_FIRST_SURVEY',
        target: 1,
      },
      {
        id: 'R2_M02',
        label: 'Completar misión "Red industrial en línea"',
        kind: 'MISSION_COMPLETED',
        missionId: 'M02_POWER_GRID_ONLINE',
        target: 1,
      },
      {
        id: 'R2_CHUNKS',
        label: 'Descubrir al menos 3 sectores (chunks)',
        kind: 'DISCOVERED_CHUNKS',
        target: 3,
      },
      {
        id: 'R2_GEN',
        label: 'Mantener 1 Generador conectado y activo',
        kind: 'LIVE_ACTIVE_STRUCTURES',
        structureKinds: ['GENERATOR', 'SOLAR_CAPACITOR'],
        target: 1,
      },
      {
        id: 'R2_WS',
        label: 'Mantener 1 Estación de trabajo activa',
        kind: 'LIVE_ACTIVE_STRUCTURES',
        structureKinds: ['WORKSTATION'],
        target: 1,
      },
    ],
    unlockBlueprintIds: ['SOLAR_CAPACITOR'],
    unlockRecipeIds: ['CRAFT_REPAIR_KIT_CELL'],
    unlockPerkIds: ['CORE_HULL_REINFORCEMENT_1'],
    coreMaxHpBonus: 150,
    coreMaxShieldBonus: 0,
    energyReserveCapacityBonus: 0,
  },
  {
    rank: 3,
    title: 'Colonia Fortificada',
    subtitle: 'Consolida fabricación, perímetro blindado y primera defensa ante oleadas.',
    requirements: [
      {
        id: 'R3_M03',
        label: 'Completar misión "Producción industrial"',
        kind: 'MISSION_COMPLETED',
        missionId: 'M03_INDUSTRIAL_CRAFT',
        target: 1,
      },
      {
        id: 'R3_M04',
        label: 'Completar misión "Perímetro defensivo"',
        kind: 'MISSION_COMPLETED',
        missionId: 'M04_PERIMETER_DEFENSE',
        target: 1,
      },
      {
        id: 'R3_M05',
        label: 'Completar misión "Primera oleada repelida"',
        kind: 'MISSION_COMPLETED',
        missionId: 'M05_FIRST_WAVE_SURVIVOR',
        target: 1,
      },
      {
        id: 'R3_WALLS',
        label: 'Disponer de al menos 4 muros perimetrales intactos',
        kind: 'LIVE_PRESENT_STRUCTURES',
        structureKinds: ['WALL_SEGMENT', 'ARMORED_WALL'],
        target: 4,
      },
      {
        id: 'R3_WAVES',
        label: 'Superar al menos 1 oleada completa',
        kind: 'WAVES_CLEARED',
        target: 1,
      },
    ],
    unlockBlueprintIds: ['ARMORED_WALL'],
    unlockRecipeIds: ['CRAFT_ALLOY_CONCENTRATE'],
    unlockPerkIds: ['CORE_HULL_REINFORCEMENT_2'],
    coreMaxHpBonus: 200,
    coreMaxShieldBonus: 0,
    energyReserveCapacityBonus: 0,
  },
  {
    rank: 4,
    title: 'Bastión Industrial',
    subtitle: 'Domina mantenimiento, exploración profunda y logística de almacenamiento.',
    requirements: [
      {
        id: 'R4_M06',
        label: 'Completar misión "Mantenimiento de campaña"',
        kind: 'MISSION_COMPLETED',
        missionId: 'M06_COLONY_MAINTENANCE',
        target: 1,
      },
      {
        id: 'R4_M07',
        label: 'Completar misión "Cartografía del sector"',
        kind: 'MISSION_COMPLETED',
        missionId: 'M07_DEEP_SECTOR_RECON',
        target: 1,
      },
      {
        id: 'R4_DEPOT',
        label: 'Mantener 1 Almacén conectado y activo',
        kind: 'LIVE_ACTIVE_STRUCTURES',
        structureKinds: ['STORAGE_DEPOT'],
        target: 1,
      },
      {
        id: 'R4_REPAIRS',
        label: 'Completar al menos 2 reparaciones válidas',
        kind: 'REPAIRS_COMPLETED',
        target: 2,
      },
    ],
    unlockBlueprintIds: ['HEAVY_TURRET'],
    unlockRecipeIds: ['CRAFT_SHIELD_MATRIX_CELL'],
    unlockPerkIds: ['CORE_RESERVE_EXPANSION'],
    coreMaxHpBonus: 250,
    coreMaxShieldBonus: 0,
    energyReserveCapacityBonus: 100,
  },
  {
    rank: 5,
    title: 'Ciudadela Fronteriza',
    subtitle: 'Resiste asedios prolongados y despliega defensa avanzada de escudo.',
    requirements: [
      {
        id: 'R5_M08',
        label: 'Completar misión "Resistencia de bastión"',
        kind: 'MISSION_COMPLETED',
        missionId: 'M08_BASTION_ENDURANCE',
        target: 1,
      },
      {
        id: 'R5_WAVES',
        label: 'Superar al menos 3 oleadas completas',
        kind: 'WAVES_CLEARED',
        target: 3,
      },
      {
        id: 'R5_KILLS',
        label: 'Derrotar al menos 10 enemigos hostiles',
        kind: 'ENEMIES_DEFEATED',
        target: 10,
      },
      {
        id: 'R5_TURRETS',
        label: 'Mantener al menos 2 Torretas activas',
        kind: 'LIVE_ACTIVE_STRUCTURES',
        structureKinds: ['TURRET', 'HEAVY_TURRET'],
        target: 2,
      },
    ],
    unlockBlueprintIds: ['CORE_SHIELD_PYLON'],
    unlockRecipeIds: [],
    unlockPerkIds: ['CITADEL_CORE_OVERDRIVE'],
    coreMaxHpBonus: 400,
    coreMaxShieldBonus: 200,
    energyReserveCapacityBonus: 0,
  },
]);

export const FRONTIER_COLONY_RANK_BY_NUMBER: Readonly<Record<number, FrontierColonyRankSpec>> =
  Object.freeze(Object.fromEntries(FRONTIER_COLONY_RANKS.map((r) => [r.rank, r])));

export function getColonyRankSpec(rank: number): FrontierColonyRankSpec | null {
  return FRONTIER_COLONY_RANK_BY_NUMBER[rank] ?? null;
}

export const FRONTIER_PROGRESSION_MISSIONS: readonly FrontierMissionSpec[] = Object.freeze([
  // ==================== MAIN MILESTONE MISSIONS (AUTO-ACTIVATED) ====================
  {
    id: 'M01_FIRST_SURVEY',
    kind: 'MAIN',
    category: 'EXPLORATION',
    minRank: 1,
    prerequisiteMissionIds: [],
    title: 'Reconocimiento inicial',
    description: 'Explora los sectores cercanos al Núcleo y extrae minerales de asteroides.',
    objectives: [
      {
        id: 'chunks_3',
        label: 'Descubrir 3 sectores (chunks)',
        target: 3,
        metric: { type: 'DISCOVERED_CHUNKS' },
      },
      {
        id: 'mine_minerals_24',
        label: 'Extraer 24 minerales de asteroides',
        target: 24,
        metric: { type: 'MINED_RESOURCE', resourceKind: 'minerals' },
      },
    ],
    reward: { minerals: 25, alloy: 15 },
  },
  {
    id: 'M02_POWER_GRID_ONLINE',
    kind: 'MAIN',
    category: 'CONSTRUCTION',
    minRank: 1,
    prerequisiteMissionIds: [],
    title: 'Red industrial en línea',
    description: 'Instala y conecta un generador y una estación de trabajo a la red del Núcleo.',
    objectives: [
      {
        id: 'active_gen_1',
        label: 'Tener 1 Generador conectado y activo',
        target: 1,
        metric: { type: 'LIVE_ACTIVE_STRUCTURES', kinds: ['GENERATOR', 'SOLAR_CAPACITOR'] },
      },
      {
        id: 'active_ws_1',
        label: 'Tener 1 Estación de trabajo activa',
        target: 1,
        metric: { type: 'LIVE_ACTIVE_STRUCTURES', kinds: ['WORKSTATION'] },
      },
    ],
    reward: { alloy: 25, crystal: 8 },
  },
  {
    id: 'M03_INDUSTRIAL_CRAFT',
    kind: 'MAIN',
    category: 'CRAFTING',
    minRank: 1,
    prerequisiteMissionIds: ['M02_POWER_GRID_ONLINE'],
    title: 'Producción industrial',
    description: 'Refina aleación y ensambla un marco estructural en tu Estación de trabajo.',
    objectives: [
      {
        id: 'craft_alloy_1',
        label: 'Refinar 1 lote de aleación',
        target: 1,
        metric: { type: 'CRAFTED_RECIPE', recipeId: 'REFINE_ALLOY_BATCH' },
      },
      {
        id: 'craft_frame_1',
        label: 'Fabricar 1 Marco estructural',
        target: 1,
        metric: { type: 'CRAFTED_RECIPE', recipeId: 'CRAFT_STRUCTURAL_FRAME' },
      },
    ],
    reward: { minerals: 30, alloy: 20 },
  },
  {
    id: 'M04_PERIMETER_DEFENSE',
    kind: 'MAIN',
    category: 'CONSTRUCTION',
    minRank: 2,
    prerequisiteMissionIds: ['M02_POWER_GRID_ONLINE'],
    title: 'Perímetro defensivo',
    description: 'Levanta un perímetro sobre plataformas y activa al menos una torreta defensiva.',
    objectives: [
      {
        id: 'walls_4',
        label: 'Tener 4 muros perimetrales intactos',
        target: 4,
        metric: { type: 'LIVE_PRESENT_STRUCTURES', kinds: ['WALL_SEGMENT', 'ARMORED_WALL'] },
      },
      {
        id: 'active_turret_1',
        label: 'Tener 1 Torreta conectada y activa',
        target: 1,
        metric: { type: 'LIVE_ACTIVE_STRUCTURES', kinds: ['TURRET', 'HEAVY_TURRET'] },
      },
    ],
    reward: { alloy: 35, minerals: 25, crystal: 6 },
  },
  {
    id: 'M05_FIRST_WAVE_SURVIVOR',
    kind: 'MAIN',
    category: 'SURVIVAL',
    minRank: 2,
    prerequisiteMissionIds: ['M04_PERIMETER_DEFENSE'],
    title: 'Primera oleada repelida',
    description: 'Defiende la colonia, elimina atacantes y sobrevive a una oleada completa.',
    objectives: [
      {
        id: 'waves_1',
        label: 'Superar 1 oleada completa',
        target: 1,
        metric: { type: 'WAVES_CLEARED' },
      },
      {
        id: 'kills_3',
        label: 'Derrotar 3 enemigos hostiles',
        target: 3,
        metric: { type: 'ENEMIES_DEFEATED' },
      },
    ],
    reward: { alloy: 40, crystal: 10 },
  },
  {
    id: 'M06_COLONY_MAINTENANCE',
    kind: 'MAIN',
    category: 'MAINTENANCE',
    minRank: 3,
    prerequisiteMissionIds: ['M05_FIRST_WAVE_SURVIVOR'],
    title: 'Mantenimiento de campaña',
    description: 'Mantén la colonia operativa realizando reparaciones y fabricando celdas de reparación.',
    objectives: [
      {
        id: 'repairs_2',
        label: 'Completar 2 reparaciones válidas',
        target: 2,
        metric: { type: 'REPAIRS_COMPLETED' },
      },
      {
        id: 'craft_repair_cell_1',
        label: 'Fabricar 1 Celda de reparación',
        target: 1,
        metric: { type: 'CRAFTED_RECIPE', recipeId: 'CRAFT_REPAIR_KIT_CELL' },
      },
    ],
    reward: { minerals: 40, alloy: 30 },
  },
  {
    id: 'M07_DEEP_SECTOR_RECON',
    kind: 'MAIN',
    category: 'EXPLORATION',
    minRank: 3,
    prerequisiteMissionIds: ['M01_FIRST_SURVEY'],
    title: 'Cartografía del sector',
    description: 'Expande el mapa estelar explorando más sectores y biomas distintos.',
    objectives: [
      {
        id: 'chunks_6',
        label: 'Descubrir 6 sectores (chunks)',
        target: 6,
        metric: { type: 'DISCOVERED_CHUNKS' },
      },
      {
        id: 'biomes_2',
        label: 'Explorar 2 biomas distintos',
        target: 2,
        metric: { type: 'DISCOVERED_BIOMES' },
      },
    ],
    reward: { crystal: 16, minerals: 35 },
  },
  {
    id: 'M08_BASTION_ENDURANCE',
    kind: 'MAIN',
    category: 'SURVIVAL',
    minRank: 4,
    prerequisiteMissionIds: ['M05_FIRST_WAVE_SURVIVOR'],
    title: 'Resistencia de bastión',
    description: 'Consolida las defensas de la colonia y resiste múltiples oleadas consecutivas.',
    objectives: [
      {
        id: 'waves_3',
        label: 'Superar 3 oleadas completas',
        target: 3,
        metric: { type: 'WAVES_CLEARED' },
      },
      {
        id: 'kills_10',
        label: 'Derrotar 10 enemigos hostiles',
        target: 10,
        metric: { type: 'ENEMIES_DEFEATED' },
      },
      {
        id: 'active_turrets_2',
        label: 'Mantener 2 Torretas activas',
        target: 2,
        metric: { type: 'LIVE_ACTIVE_STRUCTURES', kinds: ['TURRET', 'HEAVY_TURRET'] },
      },
    ],
    reward: { alloy: 55, crystal: 16 },
  },
  {
    id: 'M09_CITADEL_TRIAL',
    kind: 'MAIN',
    category: 'SURVIVAL',
    minRank: 5,
    prerequisiteMissionIds: ['M08_BASTION_ENDURANCE'],
    title: 'Prueba de la Ciudadela',
    description: 'Despliega defensa pesada y resiste hasta completar 5 oleadas de asedio.',
    objectives: [
      {
        id: 'waves_5',
        label: 'Superar 5 oleadas completas',
        target: 5,
        metric: { type: 'WAVES_CLEARED' },
      },
      {
        id: 'active_heavy_turret_1',
        label: 'Mantener 1 Torreta pesada activa',
        target: 1,
        metric: { type: 'LIVE_ACTIVE_STRUCTURES', kinds: ['HEAVY_TURRET'] },
      },
    ],
    reward: { alloy: 70, minerals: 60, crystal: 24 },
  },

  // ==================== OPTIONAL SECONDARY CONTRACTS (ACCEPTED MANUALLY) ====================
  {
    id: 'C01_ASTEROID_HARVEST',
    kind: 'CONTRACT',
    category: 'MINING',
    minRank: 1,
    prerequisiteMissionIds: [],
    title: 'Contrato: Cosecha minera',
    description: 'Extrae 60 unidades de materiales de asteroides y agota al menos un depósito completo.',
    objectives: [
      {
        id: 'mine_any_60',
        label: 'Extraer 60 unidades de asteroides',
        target: 60,
        metric: { type: 'MINED_RESOURCE', resourceKind: 'ANY' },
      },
      {
        id: 'deplete_1',
        label: 'Agotar 1 asteroide completo',
        target: 1,
        metric: { type: 'ASTEROIDS_DEPLETED' },
      },
    ],
    reward: { alloy: 24, crystal: 6 },
  },
  {
    id: 'C02_LOGISTICS_DEPOT',
    kind: 'CONTRACT',
    category: 'CONSTRUCTION',
    minRank: 1,
    prerequisiteMissionIds: [],
    title: 'Contrato: Logística y superávit',
    description: 'Conecta un almacén a la red y logra un balance energético en superávit.',
    objectives: [
      {
        id: 'active_depot_1',
        label: 'Tener 1 Almacén conectado y activo',
        target: 1,
        metric: { type: 'LIVE_ACTIVE_STRUCTURES', kinds: ['STORAGE_DEPOT'] },
      },
      {
        id: 'grid_surplus',
        label: 'Alcanzar superávit en la red eléctrica',
        target: 1,
        metric: { type: 'GRID_SURPLUS_ACTIVE' },
      },
    ],
    reward: { minerals: 30, alloy: 20 },
  },
  {
    id: 'C03_CRYSTAL_ENGINEERING',
    kind: 'CONTRACT',
    category: 'CRAFTING',
    minRank: 2,
    prerequisiteMissionIds: ['M02_POWER_GRID_ONLINE'],
    title: 'Contrato: Ingeniería de cristal',
    description: 'Extrae cristal espacial y ensambla un Núcleo conductor en la estación de trabajo.',
    objectives: [
      {
        id: 'mine_crystal_18',
        label: 'Extraer 18 unidades de cristal',
        target: 18,
        metric: { type: 'MINED_RESOURCE', resourceKind: 'crystal' },
      },
      {
        id: 'craft_conduit_1',
        label: 'Fabricar 1 Núcleo conductor',
        target: 1,
        metric: { type: 'CRAFTED_RECIPE', recipeId: 'CRAFT_POWER_CONDUIT' },
      },
    ],
    reward: { alloy: 35, crystal: 12 },
  },
  {
    id: 'C04_FIELD_ENGINEER',
    kind: 'CONTRACT',
    category: 'MAINTENANCE',
    minRank: 2,
    prerequisiteMissionIds: [],
    title: 'Contrato: Ingeniero de campo',
    description: 'Realiza reparaciones tras el combate y neutraliza amenazas hostiles.',
    objectives: [
      {
        id: 'repairs_3',
        label: 'Completar 3 reparaciones válidas',
        target: 3,
        metric: { type: 'REPAIRS_COMPLETED' },
      },
      {
        id: 'kills_5',
        label: 'Derrotar 5 enemigos hostiles',
        target: 5,
        metric: { type: 'ENEMIES_DEFEATED' },
      },
    ],
    reward: { minerals: 35, alloy: 25, crystal: 8 },
  },
]);

export const FRONTIER_PROGRESSION_MISSION_BY_ID: Readonly<Record<string, FrontierMissionSpec>> =
  Object.freeze(Object.fromEntries(FRONTIER_PROGRESSION_MISSIONS.map((m) => [m.id, m])));

export function getFrontierMissionSpec(missionId: string): FrontierMissionSpec | null {
  return FRONTIER_PROGRESSION_MISSION_BY_ID[missionId] ?? null;
}

/**
 * Returns the minimum Colony Rank required to use a blueprint, or `1` if base/unlocked by default.
 */
export function getRequiredRankForBlueprint(blueprintId: string): number {
  const spec = FRONTIER_UNLOCK_SPEC_BY_ID[blueprintId];
  return spec && spec.kind === 'BLUEPRINT' ? spec.requiredRank : 1;
}

/**
 * Returns the minimum Colony Rank required to craft a workstation recipe, or `1` if base/unlocked by default.
 */
export function getRequiredRankForRecipe(recipeId: string): number {
  const spec = FRONTIER_UNLOCK_SPEC_BY_ID[recipeId];
  return spec && spec.kind === 'RECIPE' ? spec.requiredRank : 1;
}
