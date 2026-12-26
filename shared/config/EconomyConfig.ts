import { SAFE_ZONE_CONFIG } from './SafeZoneConfig';
import {
  AuxiliarySkillCatalogItemSpec,
  BossArchetypeId,
  EnemyArchetypeId,
  PolygonType,
  ProjectileConfigSpec,
  RepairStationOptionsConfigSpec,
  ResourceCostSpec,
  SafeZoneStationKind,
  SafeZoneStationPlacementSpec,
} from '../types/SimulationTypes';

/**
 * Recompensas de recursos por destruir polígonos.
 * Los polígonos entregan principalmente Piezas (parts).
 */
export const POLYGON_RESOURCE_REWARDS: Readonly<
  Record<PolygonType, ResourceCostSpec>
> = {
  SQUARE: {
    parts: 3,
    modules: 0,
  },
  TRIANGLE: {
    parts: 6,
    modules: 0,
  },
  PENTAGON: {
    parts: 16,
    modules: 1,
  },
};

/**
 * Recompensas de recursos por derrotar tanques enemigos IA.
 * Los enemigos entregan principalmente Módulos (modules) junto con piezas secundarias de chasis.
 */
export const ENEMY_RESOURCE_REWARDS: Readonly<
  Record<EnemyArchetypeId, ResourceCostSpec>
> = {
  SENTINEL_SCOUT: {
    modules: 2,
    parts: 1,
  },
  INTERCEPTOR_VELOZ: {
    modules: 3,
    parts: 2,
  },
  VANGUARD_STRIKER: {
    modules: 4,
    parts: 2,
  },
  FRANCOTIRADOR: {
    modules: 5,
    parts: 3,
  },
  COLOSO_BLINDADO: {
    modules: 8,
    parts: 4,
  },
  APEX_BOSS: {
    modules: 30,
    parts: 45,
  },
};

/**
 * Recompensas de recursos por derrotar Jefes de Familia.
 * Los jefes entregan cantidades considerablemente mayores de ambos recursos (Módulos y Piezas).
 */
export const BOSS_RESOURCE_REWARDS: Readonly<
  Record<BossArchetypeId, ResourceCostSpec>
> = {
  MOTHERSHIP_CRIMSON: {
    modules: 30,
    parts: 45,
  },
  DESTROYER_SOLAR: {
    modules: 36,
    parts: 55,
  },
  PREDATOR_VORTEX: {
    modules: 34,
    parts: 50,
  },
  TITAN_SIEGE: {
    modules: 46,
    parts: 72,
  },
  EYE_VOID: {
    modules: 40,
    parts: 60,
  },
};

/**
 * Configuración de la Estación de Reparación en la Zona Segura:
 * - Reparación Parcial: restaura 35% de la vida máxima (o hasta completar si falta menos).
 * - Reparación Completa: restaura el 100% de la vida faltante.
 * Ambas opciones requieren tanto Módulos como Piezas y se descuentan antes de aplicar la curación.
 */
export const REPAIR_STATION_OPTIONS_CONFIG: RepairStationOptionsConfigSpec = {
  partialHealPercentOfMaxHp: 0.35,
  partialRepairCost: {
    parts: 12,
    modules: 2,
  },
  fullRepairCost: {
    parts: 26,
    modules: 5,
  },
};

/**
 * Ubicación y apariencia geométrica diferenciada de las tres instalaciones permanentes
 * situadas estrictamente dentro de los límites de la Zona Segura (radio 340 px).
 */
export const SAFE_ZONE_STATIONS_CONFIG: Readonly<
  Record<SafeZoneStationKind, SafeZoneStationPlacementSpec>
> = {
  REPAIR_STATION: {
    kind: 'REPAIR_STATION',
    displayName: 'Estación de Reparación',
    subtitle: 'Bahía Octogonal de Mantenimiento de Chasis',
    x: SAFE_ZONE_CONFIG.centerX - 155,
    y: SAFE_ZONE_CONFIG.centerY - 65,
    structureRadiusPx: 38,
    interactionRadiusPx: 88,
    primaryColor: 0x064e3b,
    strokeColor: 0x34d399,
    accentColor: 0x6ee7b7,
    glowColor: 0x10b981,
  },
  SKILL_MACHINE: {
    kind: 'SKILL_MACHINE',
    displayName: 'Máquina de Habilidades',
    subtitle: 'Terminal Hexagonal de Módulos Tácticos [1] y [2]',
    x: SAFE_ZONE_CONFIG.centerX + 155,
    y: SAFE_ZONE_CONFIG.centerY - 65,
    structureRadiusPx: 38,
    interactionRadiusPx: 88,
    primaryColor: 0x2e1065,
    strokeColor: 0xc084fc,
    accentColor: 0xfbbf24,
    glowColor: 0xa855f7,
  },
  INVENTORY_STATION: {
    kind: 'INVENTORY_STATION',
    displayName: 'Inventario',
    subtitle: 'Bóveda de Habilidades Únicas de Jefes [1] y [2]',
    x: SAFE_ZONE_CONFIG.centerX,
    y: SAFE_ZONE_CONFIG.centerY + 148,
    structureRadiusPx: 38,
    interactionRadiusPx: 88,
    primaryColor: 0x451a03,
    strokeColor: 0xf59e0b,
    accentColor: 0xfef08a,
    glowColor: 0xd97706,
  },
  MECA_CONSTRUCTOR: {
    kind: 'MECA_CONSTRUCTOR',
    displayName: 'Constructor MECA',
    subtitle: 'Bahía de Ensamblaje Modular de Chasis y Componentes',
    x: SAFE_ZONE_CONFIG.centerX,
    y: SAFE_ZONE_CONFIG.centerY - 178,
    structureRadiusPx: 38,
    interactionRadiusPx: 88,
    primaryColor: 0x082f49,
    strokeColor: 0x22d3ee,
    accentColor: 0x67e8f9,
    glowColor: 0x06b6d4,
  },
};

/**
 * Catálogo de las cuatro habilidades auxiliares reales disponibles en la Máquina de Habilidades (Fase 2).
 * Cada habilidad posee efectos reales adaptados por rama de evolución, duración, cooldown individual,
 * animación geométrica reconocible y activación mediante las teclas [1] y [2], sin sustituir
 * ni interferir con la habilidad original de evolución [ESPACIO] ni el Parry [E].
 */
export const AUXILIARY_SKILL_CATALOG: readonly AuxiliarySkillCatalogItemSpec[] = [
  {
    id: 'aux-kinetic-pulse',
    kind: 'KINETIC_PULSE',
    name: 'Impulso Cinético',
    iconSymbol: '⚡',
    categoryLabel: 'Movilidad Vectorial',
    description:
      'Aumenta temporalmente la velocidad máxima y aceleración del tanque con propulsores vectoriales auxiliares. Adaptado a tu rama.',
    cost: {
      parts: 14,
      modules: 4,
    },
    requiredLevel: 1,
    durationMs: 3200,
    cooldownMs: 9500,
    accentColorHex: '#22d3ee',
    branchScaling: {
      speedMultiplierByBranch: {
        BASE: 1.35,
        ASSAULT: 1.24,
        ARTILLERY: 1.42,
        DEFENSE: 1.38,
      },
    },
  },
  {
    id: 'aux-regenerative-field',
    kind: 'REGENERATIVE_FIELD',
    name: 'Campo Regenerativo',
    iconSymbol: '✚',
    categoryLabel: 'Soporte Biométrico',
    description:
      'Despliega una matriz nanorreparadora que recupera vida gradualmente en 8 pulsos durante 4s, escalada a la vida máxima de tu rama.',
    cost: {
      parts: 20,
      modules: 6,
    },
    requiredLevel: 1,
    durationMs: 4000,
    cooldownMs: 13000,
    accentColorHex: '#34d399',
    branchScaling: {
      totalHealFractionByBranch: {
        BASE: 0.32,
        ASSAULT: 0.3,
        ARTILLERY: 0.28,
        DEFENSE: 0.24,
      },
    },
  },
  {
    id: 'aux-emp-discharge',
    kind: 'EMP_DISCHARGE',
    name: 'Descarga Electromagnética',
    iconSymbol: '◈',
    categoryLabel: 'Pulso de Control',
    description:
      'Emite una onda electromagnética radial que daña y empuja enemigos y polígonos cercanos fuera de tu perímetro.',
    cost: {
      parts: 26,
      modules: 8,
    },
    requiredLevel: 1,
    durationMs: 650,
    cooldownMs: 11000,
    accentColorHex: '#c084fc',
    branchScaling: {
      empDamageByBranch: {
        BASE: 28,
        ASSAULT: 32,
        ARTILLERY: 40,
        DEFENSE: 25,
      },
      empRadiusPxByBranch: {
        BASE: 225,
        ASSAULT: 215,
        ARTILLERY: 245,
        DEFENSE: 270,
      },
      empPushForceByBranch: {
        BASE: 350,
        ASSAULT: 330,
        ARTILLERY: 410,
        DEFENSE: 450,
      },
    },
  },
  {
    id: 'aux-temporal-armor',
    kind: 'TEMPORAL_ARMOR',
    name: 'Blindaje Temporal',
    iconSymbol: '⬡',
    categoryLabel: 'Defensa Estructural',
    description:
      'Polariza placas hexagonales orbitales que reducen temporalmente el daño externo recibido sin interferir con tu escudo.',
    cost: {
      parts: 32,
      modules: 10,
    },
    requiredLevel: 1,
    durationMs: 4500,
    cooldownMs: 14000,
    accentColorHex: '#fbbf24',
    branchScaling: {
      damageReductionByBranch: {
        BASE: 0.45,
        ASSAULT: 0.42,
        ARTILLERY: 0.48,
        DEFENSE: 0.35,
      },
    },
  },
];

/**
 * Probabilidad baja al derrotar a un Jefe de obtener UNA de sus 2 habilidades únicas (nunca ambas juntas):
 * - 18% si el jugador todavía no posee ninguna de las 2 habilidades del jefe (9% cada una, excluyentes).
 * - 11% si ya posee 1 de las 2 y puede obtener la restante.
 */
export const BOSS_UNIQUE_SKILL_DROP_CHANCE_FRESH = 0.18;
export const BOSS_UNIQUE_SKILL_DROP_CHANCE_REMAINING = 0.11;

/**
 * Proyectiles propios del jugador generados por las Habilidades Únicas de Jefes.
 */
export const BOSS_SKILL_PROJECTILE_SPECS: Readonly<
  Record<
    | 'CRIMSON_RADIAL'
    | 'CRIMSON_SWARM'
    | 'SOLAR_SALVO'
    | 'SOLAR_SUPERNOVA'
    | 'VORTEX_BLADE'
    | 'TITAN_SHRAPNEL'
    | 'VOID_LANCE'
    | 'VOID_CONVERGENCE',
    ProjectileConfigSpec
  >
> = {
  CRIMSON_RADIAL: {
    id: 'player-boss-crimson-radial',
    shape: 'HEXAGON',
    speed: 560,
    radius: 8,
    damage: 34,
    lifetimeMs: 1150,
    primaryColor: 0xf43f5e,
    strokeColor: 0xfda4af,
    coreColor: 0xffe4e6,
    strokeWidth: 2.2,
    trailLength: 20,
  },
  CRIMSON_SWARM: {
    id: 'player-boss-crimson-swarm',
    shape: 'DIAMOND',
    speed: 650,
    radius: 8,
    damage: 36,
    lifetimeMs: 1100,
    primaryColor: 0xe11d48,
    strokeColor: 0xfb7185,
    coreColor: 0xfff1f2,
    strokeWidth: 2.2,
    trailLength: 24,
  },
  SOLAR_SALVO: {
    id: 'player-boss-solar-salvo',
    shape: 'HEXAGON',
    speed: 620,
    radius: 9,
    damage: 34,
    lifetimeMs: 1150,
    primaryColor: 0xf97316,
    strokeColor: 0xfef08a,
    coreColor: 0xffffff,
    strokeWidth: 2.4,
    trailLength: 24,
    explosionRadius: 68,
    splashDamage: 16,
  },
  SOLAR_SUPERNOVA: {
    id: 'player-boss-solar-supernova',
    shape: 'HEXAGON',
    speed: 470,
    radius: 17,
    damage: 92,
    lifetimeMs: 1500,
    primaryColor: 0xea580c,
    strokeColor: 0xfef08a,
    coreColor: 0xffffff,
    strokeWidth: 3.2,
    trailLength: 36,
    explosionRadius: 155,
    splashDamage: 52,
  },
  VORTEX_BLADE: {
    id: 'player-boss-vortex-blade',
    shape: 'BOLT',
    speed: 740,
    radius: 7,
    damage: 28,
    lifetimeMs: 920,
    primaryColor: 0xfacc15,
    strokeColor: 0xfef9c3,
    coreColor: 0xffffff,
    strokeWidth: 2,
    trailLength: 28,
  },
  TITAN_SHRAPNEL: {
    id: 'player-boss-titan-shrapnel',
    shape: 'DIAMOND',
    speed: 520,
    radius: 8,
    damage: 30,
    lifetimeMs: 850,
    primaryColor: 0xef4444,
    strokeColor: 0xfca5a5,
    coreColor: 0xfef2f2,
    strokeWidth: 2.2,
    trailLength: 18,
  },
  VOID_LANCE: {
    id: 'player-boss-void-lance',
    shape: 'BOLT',
    speed: 1160,
    radius: 11,
    damage: 115,
    lifetimeMs: 1200,
    primaryColor: 0xa855f7,
    strokeColor: 0xf5d0fe,
    coreColor: 0xffffff,
    strokeWidth: 3,
    trailLength: 52,
    explosionRadius: 72,
    splashDamage: 38,
  },
  VOID_CONVERGENCE: {
    id: 'player-boss-void-convergence',
    shape: 'BOLT',
    speed: 880,
    radius: 8,
    damage: 36,
    lifetimeMs: 1150,
    primaryColor: 0x9333ea,
    strokeColor: 0xe9d5ff,
    coreColor: 0xffffff,
    strokeWidth: 2.4,
    trailLength: 36,
  },
};

/**
 * Catálogo de las 10 Habilidades Únicas de Jefes (2 características por cada jefe, jamás dropeadas juntas).
 * Se guardan en la estación Inventario dentro de la Zona Segura y pueden equiparse en Tecla [1] o Tecla [2].
 */
export const BOSS_UNIQUE_SKILL_CATALOG: readonly AuxiliarySkillCatalogItemSpec[] =
  [
    // 1. NAVE NODRIZA CARMESÍ
    {
      id: 'boss-skill-crimson-radial',
      kind: 'BOSS_CRIMSON_RADIAL',
      name: 'Anillo Orbital Carmesí',
      iconSymbol: '✦',
      categoryLabel: 'Botín de Jefe · Carmesí',
      description:
        'Libera un anillo omnidireccional de 10 proyectiles carmesí de 360° idéntico al ataque orbital de la Nave Nodriza.',
      cost: { parts: 0, modules: 0 },
      requiredLevel: 1,
      durationMs: 450,
      cooldownMs: 10500,
      accentColorHex: '#fb7185',
      branchScaling: {},
      isBossUnique: true,
      sourceBossId: 'MOTHERSHIP_CRIMSON',
      sourceBossName: 'Nave Nodriza Carmesí',
    },
    {
      id: 'boss-skill-crimson-swarm',
      kind: 'BOSS_CRIMSON_SWARM',
      name: 'Enjambre Carmesí',
      iconSymbol: '❖',
      categoryLabel: 'Botín de Jefe · Carmesí',
      description:
        'Dispara una ráfaga en abanico cerrado de 5 drones de plasma carmesí veloces hacia tu mira.',
      cost: { parts: 0, modules: 0 },
      requiredLevel: 1,
      durationMs: 400,
      cooldownMs: 9500,
      accentColorHex: '#f43f5e',
      branchScaling: {},
      isBossUnique: true,
      sourceBossId: 'MOTHERSHIP_CRIMSON',
      sourceBossName: 'Nave Nodriza Carmesí',
    },

    // 2. DESTRUCTOR SOLAR
    {
      id: 'boss-skill-solar-salvo',
      kind: 'BOSS_SOLAR_SALVO',
      name: 'Salva Solar Incandescente',
      iconSymbol: '☀',
      categoryLabel: 'Botín de Jefe · Solar',
      description:
        'Descarga simultáneamente 5 proyectiles solares explosivos en abanico frontal como el Destructor Solar.',
      cost: { parts: 0, modules: 0 },
      requiredLevel: 1,
      durationMs: 450,
      cooldownMs: 10500,
      accentColorHex: '#fb923c',
      branchScaling: {},
      isBossUnique: true,
      sourceBossId: 'DESTROYER_SOLAR',
      sourceBossName: 'Destructor Solar',
    },
    {
      id: 'boss-skill-solar-supernova',
      kind: 'BOSS_SOLAR_SUPERNOVA',
      name: 'Núcleo Supernova Solar',
      iconSymbol: '✹',
      categoryLabel: 'Botín de Jefe · Solar',
      description:
        'Proyecta un obús masivo de fusión solar con enorme daño directo y detonación expansiva de 155 px.',
      cost: { parts: 0, modules: 0 },
      requiredLevel: 1,
      durationMs: 500,
      cooldownMs: 13000,
      accentColorHex: '#f97316',
      branchScaling: {},
      isBossUnique: true,
      sourceBossId: 'DESTROYER_SOLAR',
      sourceBossName: 'Destructor Solar',
    },

    // 3. DEPREDADOR VÓRTICE
    {
      id: 'boss-skill-vortex-lunge',
      kind: 'BOSS_VORTEX_LUNGE',
      name: 'Embestida Vórtice',
      iconSymbol: '➤',
      categoryLabel: 'Botín de Jefe · Vórtice',
      description:
        'Lanza una embestida hipercinética hacia el cursor con +45% velocidad temporal (2.4s) y 4 cuchillas laterales.',
      cost: { parts: 0, modules: 0 },
      requiredLevel: 1,
      durationMs: 2400,
      cooldownMs: 9000,
      accentColorHex: '#facc15',
      branchScaling: {
        speedMultiplierByBranch: {
          BASE: 1.45,
          ASSAULT: 1.4,
          ARTILLERY: 1.5,
          DEFENSE: 1.45,
        },
      },
      isBossUnique: true,
      sourceBossId: 'PREDATOR_VORTEX',
      sourceBossName: 'Depredador Vórtice',
    },
    {
      id: 'boss-skill-vortex-spiral',
      kind: 'BOSS_VORTEX_SPIRAL',
      name: 'Torbellino de Cuchillas',
      iconSymbol: '✧',
      categoryLabel: 'Botín de Jefe · Vórtice',
      description:
        'Desata 8 cuchillas cinéticas doradas de altísima velocidad en barrido depredador frontal y radial.',
      cost: { parts: 0, modules: 0 },
      requiredLevel: 1,
      durationMs: 450,
      cooldownMs: 10000,
      accentColorHex: '#fde047',
      branchScaling: {},
      isBossUnique: true,
      sourceBossId: 'PREDATOR_VORTEX',
      sourceBossName: 'Depredador Vórtice',
    },

    // 4. TITÁN DE ASEDIO
    {
      id: 'boss-skill-titan-quake',
      kind: 'BOSS_TITAN_QUAKE',
      name: 'Onda Sísmica del Titán',
      iconSymbol: '⬢',
      categoryLabel: 'Botín de Jefe · Titán',
      description:
        'Emite una onda sísmica devastadora de 310 px que daña y repele objetivos cercanos, seguida de 8 esquirlas.',
      cost: { parts: 0, modules: 0 },
      requiredLevel: 1,
      durationMs: 750,
      cooldownMs: 12000,
      accentColorHex: '#ef4444',
      branchScaling: {},
      isBossUnique: true,
      sourceBossId: 'TITAN_SIEGE',
      sourceBossName: 'Titán de Asedio',
    },
    {
      id: 'boss-skill-titan-fortress',
      kind: 'BOSS_TITAN_FORTRESS',
      name: 'Coraza del Titán',
      iconSymbol: '⛨',
      categoryLabel: 'Botín de Jefe · Titán',
      description:
        'Activa blindaje de fortaleza (-60% daño externo recibido durante 5.0s) y restaura +20% de vida máxima al instante.',
      cost: { parts: 0, modules: 0 },
      requiredLevel: 1,
      durationMs: 5000,
      cooldownMs: 15000,
      accentColorHex: '#f87171',
      branchScaling: {
        damageReductionByBranch: {
          BASE: 0.6,
          ASSAULT: 0.58,
          ARTILLERY: 0.62,
          DEFENSE: 0.55,
        },
      },
      isBossUnique: true,
      sourceBossId: 'TITAN_SIEGE',
      sourceBossName: 'Titán de Asedio',
    },

    // 5. OJO DEL VACÍO
    {
      id: 'boss-skill-void-lance',
      kind: 'BOSS_VOID_LANCE',
      name: 'Lanza del Vacío',
      iconSymbol: '⟐',
      categoryLabel: 'Botín de Jefe · Vacío',
      description:
        'Dispara una lanza abisal ultraveloz de precisión extrema con altísimo impacto y detonación cuántica.',
      cost: { parts: 0, modules: 0 },
      requiredLevel: 1,
      durationMs: 420,
      cooldownMs: 9500,
      accentColorHex: '#c084fc',
      branchScaling: {},
      isBossUnique: true,
      sourceBossId: 'EYE_VOID',
      sourceBossName: 'Ojo del Vacío',
    },
    {
      id: 'boss-skill-void-convergence',
      kind: 'BOSS_VOID_CONVERGENCE',
      name: 'Lanzas Convergentes',
      iconSymbol: '✴',
      categoryLabel: 'Botín de Jefe · Vacío',
      description:
        'Lanza 5 proyectiles cuánticos del vacío en abanico estrecho de alta velocidad hacia el cursor.',
      cost: { parts: 0, modules: 0 },
      requiredLevel: 1,
      durationMs: 450,
      cooldownMs: 11500,
      accentColorHex: '#d946ef',
      branchScaling: {},
      isBossUnique: true,
      sourceBossId: 'EYE_VOID',
      sourceBossName: 'Ojo del Vacío',
    },
  ];

export const ALL_EQUIPPABLE_AUXILIARY_SKILLS: readonly AuxiliarySkillCatalogItemSpec[] =
  [...AUXILIARY_SKILL_CATALOG, ...BOSS_UNIQUE_SKILL_CATALOG];

export function findAuxiliarySkillById(
  skillId: string | null | undefined
): AuxiliarySkillCatalogItemSpec | undefined {
  if (!skillId) return undefined;
  return ALL_EQUIPPABLE_AUXILIARY_SKILLS.find((item) => item.id === skillId);
}

export function getBossUniqueSkillsByBossId(
  bossId: BossArchetypeId
): readonly AuxiliarySkillCatalogItemSpec[] {
  return BOSS_UNIQUE_SKILL_CATALOG.filter(
    (item) => item.sourceBossId === bossId
  );
}
