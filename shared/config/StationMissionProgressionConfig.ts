/**
 * ETAPA 5.4 — CATÁLOGO DE MISIONES, OPERACIONES, RANGOS DE REPUTACIÓN,
 * CONTRATOS RENOVABLES Y RECOMPENSAS DE LA ESTACIÓN ORBITAL AEGIS-HEX
 *
 * Módulo 100 % puro (sin Phaser ni DOM) compartido entre cliente y servidor Colyseus.
 * También define los contratos tipados listos para persistencia futura en Firestore
 * sin inventar integraciones no configuradas.
 */

import type { LabSampleId, StationRoomId } from './SpaceStationConfig';
import type { AnyGroundEnemyClassId, InvasionIntensity } from './StationInvasionConfig';

// ──────────────────────────────────────────────────────────────────────────────
// TIPOS BASE DE MISIONES, OPERACIONES, CONTRATOS Y REPUTACIÓN
// ──────────────────────────────────────────────────────────────────────────────

export type MissionCategory = 'INDIVIDUAL' | 'COOPERATIVE' | 'SPECIAL';

export type MissionDifficulty = 'STANDARD' | 'TACTICAL' | 'VETERAN' | 'ELITE';

export type MissionLifecycleState =
  | 'LOCKED'
  | 'AVAILABLE'
  | 'ACTIVE'
  | 'COMPLETED'
  | 'CLAIMED';

export type StationFacilityId =
  | 'HANGAR'
  | 'OPERATIONS'
  | 'REACTOR'
  | 'ARSENAL'
  | 'INFIRMARY'
  | 'WORKSHOP'
  | 'LABORATORY'
  | 'COMMUNICATIONS'
  | 'SECURITY';

export type MissionObjectiveEventType =
  | 'ELIMINATE_INVADERS'
  | 'ELIMINATE_ENEMY_CLASS'
  | 'ELIMINATE_SPECIAL_UNITS'
  | 'DISARM_SABOTAGE_DEVICE'
  | 'REPAIR_DAMAGED_SYSTEM'
  | 'RECOVER_COMPROMISED_TERMINAL'
  | 'COMPLETE_LAB_ANALYSIS'
  | 'CONTRIBUTE_COOP_SCIENCE'
  | 'EXPLORE_STATION_SECTORS'
  | 'TRAIN_HOLO_DRONES'
  | 'DEFEND_REACTOR_SEC'
  | 'DEFEND_OPERATIONS_SEC'
  | 'RECOVER_COMMUNICATIONS'
  | 'DEFEND_ARSENAL'
  | 'CLEAR_INVASION_WAVE'
  | 'KEEP_STATION_OPERATIONAL'
  | 'COMPLETE_COOP_OPERATION'
  | 'SURVIVE_HIGH_INTENSITY_INVASION'
  | 'COMPLETE_WITHOUT_FACILITY_LOSS'
  | 'INVESTIGATE_ANOMALY'
  | 'RECOVER_RESEARCH_SAMPLE'
  | 'USE_HANGAR_SERVICE'
  | 'USE_INFIRMARY_CARE'
  | 'USE_WORKSHOP_SERVICE'
  | 'USE_SECURITY_SYSTEM'
  | 'INSPECT_REACTOR'
  | 'STABILIZE_REACTOR'
  | 'KEEP_HANGAR_EXITS_OPEN';

export interface MissionObjectiveSpec {
  readonly id: string;
  readonly eventType: MissionObjectiveEventType;
  readonly description: string;
  readonly targetCount: number;
  readonly enemyClasses?: readonly AnyGroundEnemyClassId[];
  readonly minIntensity?: InvasionIntensity;
  readonly roomId?: StationRoomId;
}

export interface MissionRewardSpec {
  readonly parts: number;
  readonly modules: number;
  readonly stationXp: number;
  readonly reputation: number;
  readonly sampleId?: LabSampleId;
  readonly cosmeticId?: AegisCosmeticUnlockId;
  readonly badgeId?: AegisBadgeId;
  readonly titleId?: AegisTitleId;
  readonly visualDesignId?: AegisVisualDesignId;
  readonly profileUnlockId?: AegisProfileUnlockId;
}

export interface MissionActivationConditions {
  readonly minRankIndex: number; // 1..7
  readonly requiredMissionIds?: readonly string[];
  readonly requiresInvasionOrAlert?: boolean;
}

export interface StationMissionDefinition {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly description: string;
  readonly category: MissionCategory;
  readonly difficulty: MissionDifficulty;
  readonly facilityId: StationFacilityId;
  readonly activationConditions: MissionActivationConditions;
  readonly objectives: readonly MissionObjectiveSpec[];
  readonly rewards: MissionRewardSpec;
  readonly minCoopParticipationActions?: number;
}

// ──────────────────────────────────────────────────────────────────────────────
// RANGOS DE REPUTACIÓN DE AEGIS-HEX (INDEPENDIENTES DEL NIVEL DE NAVE)
// ──────────────────────────────────────────────────────────────────────────────

export type AegisRankId =
  | 'RECRUIT'
  | 'OPERATOR'
  | 'SPECIALIST'
  | 'VETERAN'
  | 'ELITE'
  | 'COMMANDER'
  | 'AEGIS_GUARDIAN';

export interface AegisRankSpec {
  readonly rankIndex: number; // 1..7
  readonly id: AegisRankId;
  readonly name: string;
  readonly minReputation: number;
  readonly accentHex: string;
  readonly unlockBadgeId: AegisBadgeId;
  readonly unlockTitleId: AegisTitleId;
  readonly unlockCosmeticId?: AegisCosmeticUnlockId;
  readonly unlockVisualDesignId?: AegisVisualDesignId;
  readonly unlockProfileId?: AegisProfileUnlockId;
  readonly perkSummary: string;
}

export type AegisCosmeticUnlockId =
  | 'COSM_HEX_TRIM_CYAN'
  | 'COSM_AEGIS_CHEVRON_GOLD'
  | 'COSM_PRISM_EMBLEM_VIOLET'
  | 'COSM_GUARDIAN_HALO_EMERALD';

export type AegisBadgeId =
  | 'BADGE_RECRUIT_HEX'
  | 'BADGE_OPERATOR_WING'
  | 'BADGE_SPECIALIST_CORE'
  | 'BADGE_VETERAN_SHIELD'
  | 'BADGE_ELITE_STAR'
  | 'BADGE_COMMANDER_CROWN'
  | 'BADGE_GUARDIAN_AEGIS'
  | 'BADGE_SABOTAGE_HUNTER'
  | 'BADGE_FLAWLESS_DEFENDER';

export type AegisTitleId =
  | 'TITLE_RECLUTA'
  | 'TITLE_OPERADOR_ORBITAL'
  | 'TITLE_ESPECIALISTA_HEX'
  | 'TITLE_VETERANO_ESTACION'
  | 'TITLE_ELITE_TACTICA'
  | 'TITLE_COMANDANTE_AEGIS'
  | 'TITLE_GUARDIAN_AEGIS'
  | 'TITLE_ROMPE_SILENCIO';

export type AegisVisualDesignId =
  | 'DESIGN_ARMOR_COBALT_GEO'
  | 'DESIGN_WEAPON_PLASMA_LATTICE'
  | 'DESIGN_ARMOR_OBSIDIAN_HEX'
  | 'DESIGN_WEAPON_AEGIS_GOLD';

export type AegisProfileUnlockId =
  | 'PROFILE_UNLOCK_TACTICAL_B'
  | 'PROFILE_UNLOCK_SIEGE_C'
  | 'PROFILE_UNLOCK_GUARDIAN_PRO';

export interface AegisUnlockItemSpec {
  readonly id: string;
  readonly kind: 'COSMETIC' | 'BADGE' | 'TITLE' | 'VISUAL_DESIGN' | 'PROFILE_UNLOCK';
  readonly name: string;
  readonly description: string;
  readonly accentHex: string;
}

export const AEGIS_UNLOCK_CATALOG: readonly AegisUnlockItemSpec[] = [
  {
    id: 'COSM_HEX_TRIM_CYAN',
    kind: 'COSMETIC',
    name: 'Ribete Hexagonal Cian',
    description: 'Contorno geométrico de trazado orbital para el uniforme del piloto.',
    accentHex: '#38bdf8',
  },
  {
    id: 'COSM_AEGIS_CHEVRON_GOLD',
    kind: 'COSMETIC',
    name: 'Galón Aegis Dorado',
    description: 'Marcador táctico geométrico de defensa de perímetro.',
    accentHex: '#f59e0b',
  },
  {
    id: 'COSM_PRISM_EMBLEM_VIOLET',
    kind: 'COSMETIC',
    name: 'Emblema Prisma Violeta',
    description: 'Distintivo científico del Laboratorio y Comunicaciones.',
    accentHex: '#a78bfa',
  },
  {
    id: 'COSM_GUARDIAN_HALO_EMERALD',
    kind: 'COSMETIC',
    name: 'Aureola Guardián Esmeralda',
    description: 'Sello geométrico reservado a defensores de rango superior.',
    accentHex: '#10b981',
  },
  {
    id: 'BADGE_RECRUIT_HEX',
    kind: 'BADGE',
    name: 'Insignia Recluta',
    description: 'Acreditación inicial de la estación Aegis-Hex.',
    accentHex: '#94a3b8',
  },
  {
    id: 'BADGE_OPERATOR_WING',
    kind: 'BADGE',
    name: 'Insignia Operador',
    description: 'Servicio verificado en operaciones interiores.',
    accentHex: '#38bdf8',
  },
  {
    id: 'BADGE_SPECIALIST_CORE',
    kind: 'BADGE',
    name: 'Insignia Especialista',
    description: 'Dominio técnico en sistemas críticos de Aegis-Hex.',
    accentHex: '#22d3ee',
  },
  {
    id: 'BADGE_VETERAN_SHIELD',
    kind: 'BADGE',
    name: 'Escudo de Veterano',
    description: 'Resistencia probada en múltiples contenciones.',
    accentHex: '#6366f1',
  },
  {
    id: 'BADGE_ELITE_STAR',
    kind: 'BADGE',
    name: 'Estrella de Élite',
    description: 'Excelencia táctica ante amenazas especiales.',
    accentHex: '#a855f7',
  },
  {
    id: 'BADGE_COMMANDER_CROWN',
    kind: 'BADGE',
    name: 'Sello de Comandante',
    description: 'Liderazgo cooperativo en defensa orbital.',
    accentHex: '#f59e0b',
  },
  {
    id: 'BADGE_GUARDIAN_AEGIS',
    kind: 'BADGE',
    name: 'Égida Suprema',
    description: 'Máxima distinción honorífica de Aegis-Hex.',
    accentHex: '#10b981',
  },
  {
    id: 'BADGE_SABOTAGE_HUNTER',
    kind: 'BADGE',
    name: 'Cazador de Saboteadores',
    description: 'Neutralización verificada de unidades especiales.',
    accentHex: '#f43f5e',
  },
  {
    id: 'BADGE_FLAWLESS_DEFENDER',
    kind: 'BADGE',
    name: 'Defensa Sin Bajas',
    description: 'Operación completada sin pérdida de instalaciones.',
    accentHex: '#34d399',
  },
  {
    id: 'TITLE_RECLUTA',
    kind: 'TITLE',
    name: 'Recluta de Aegis',
    description: 'Título base de servicio orbital.',
    accentHex: '#94a3b8',
  },
  {
    id: 'TITLE_OPERADOR_ORBITAL',
    kind: 'TITLE',
    name: 'Operador Orbital',
    description: 'Otorgado al alcanzar el rango Operador.',
    accentHex: '#38bdf8',
  },
  {
    id: 'TITLE_ESPECIALISTA_HEX',
    kind: 'TITLE',
    name: 'Especialista Hex',
    description: 'Otorgado al alcanzar el rango Especialista.',
    accentHex: '#22d3ee',
  },
  {
    id: 'TITLE_VETERANO_ESTACION',
    kind: 'TITLE',
    name: 'Veterano de la Estación',
    description: 'Otorgado al alcanzar el rango Veterano.',
    accentHex: '#6366f1',
  },
  {
    id: 'TITLE_ELITE_TACTICA',
    kind: 'TITLE',
    name: 'Élite Táctica',
    description: 'Otorgado al alcanzar el rango Élite.',
    accentHex: '#a855f7',
  },
  {
    id: 'TITLE_COMANDANTE_AEGIS',
    kind: 'TITLE',
    name: 'Comandante de Aegis',
    description: 'Otorgado al alcanzar el rango Comandante.',
    accentHex: '#f59e0b',
  },
  {
    id: 'TITLE_GUARDIAN_AEGIS',
    kind: 'TITLE',
    name: 'Guardián de Aegis',
    description: 'Título supremo de la estación Aegis-Hex.',
    accentHex: '#10b981',
  },
  {
    id: 'TITLE_ROMPE_SILENCIO',
    kind: 'TITLE',
    name: 'Rompe Silencio',
    description: 'Recompensa de la Operación Silencio Roto.',
    accentHex: '#818cf8',
  },
  {
    id: 'DESIGN_ARMOR_COBALT_GEO',
    kind: 'VISUAL_DESIGN',
    name: 'Armadura Cobalto Geométrico',
    description: 'Acabado visual cobalto de alta visibilidad para piloto.',
    accentHex: '#3b82f6',
  },
  {
    id: 'DESIGN_WEAPON_PLASMA_LATTICE',
    kind: 'VISUAL_DESIGN',
    name: 'Reticulado de Plasma',
    description: 'Diseño visual de arma con líneas de energía cian.',
    accentHex: '#06b6d4',
  },
  {
    id: 'DESIGN_ARMOR_OBSIDIAN_HEX',
    kind: 'VISUAL_DESIGN',
    name: 'Armadura Obsidiana Hex',
    description: 'Diseño visual táctico de operaciones de alta intensidad.',
    accentHex: '#a855f7',
  },
  {
    id: 'DESIGN_WEAPON_AEGIS_GOLD',
    kind: 'VISUAL_DESIGN',
    name: 'Acabado Aegis Dorado',
    description: 'Diseño visual ceremonial de arma de Guardián.',
    accentHex: '#fbbf24',
  },
  {
    id: 'PROFILE_UNLOCK_TACTICAL_B',
    kind: 'PROFILE_UNLOCK',
    name: 'Configuración Táctica B+',
    description: 'Preajuste de despliegue rápido verificado por Operaciones.',
    accentHex: '#38bdf8',
  },
  {
    id: 'PROFILE_UNLOCK_SIEGE_C',
    kind: 'PROFILE_UNLOCK',
    name: 'Configuración Asedio C+',
    description: 'Preajuste optimizado para contención de brechas.',
    accentHex: '#f59e0b',
  },
  {
    id: 'PROFILE_UNLOCK_GUARDIAN_PRO',
    kind: 'PROFILE_UNLOCK',
    name: 'Doctrina Guardián Aegis',
    description: 'Configuración élite de coordinación de escuadra.',
    accentHex: '#10b981',
  },
];

export const AEGIS_UNLOCK_BY_ID: Readonly<Record<string, AegisUnlockItemSpec>> =
  Object.fromEntries(AEGIS_UNLOCK_CATALOG.map((u) => [u.id, u]));

export const AEGIS_REPUTATION_RANKS: readonly AegisRankSpec[] = [
  {
    rankIndex: 1,
    id: 'RECRUIT',
    name: 'Recluta',
    minReputation: 0,
    accentHex: '#94a3b8',
    unlockBadgeId: 'BADGE_RECRUIT_HEX',
    unlockTitleId: 'TITLE_RECLUTA',
    perkSummary: 'Acceso a misiones estándar, contratos diarios y operaciones iniciales.',
  },
  {
    rankIndex: 2,
    id: 'OPERATOR',
    name: 'Operador',
    minReputation: 120,
    accentHex: '#38bdf8',
    unlockBadgeId: 'BADGE_OPERATOR_WING',
    unlockTitleId: 'TITLE_OPERADOR_ORBITAL',
    unlockCosmeticId: 'COSM_HEX_TRIM_CYAN',
    unlockProfileId: 'PROFILE_UNLOCK_TACTICAL_B',
    perkSummary: 'Desbloquea misiones especiales de contención, anomalías y ribete cian.',
  },
  {
    rankIndex: 3,
    id: 'SPECIALIST',
    name: 'Especialista',
    minReputation: 300,
    accentHex: '#22d3ee',
    unlockBadgeId: 'BADGE_SPECIALIST_CORE',
    unlockTitleId: 'TITLE_ESPECIALISTA_HEX',
    unlockVisualDesignId: 'DESIGN_WEAPON_PLASMA_LATTICE',
    perkSummary: 'Desbloquea diseño visual Reticulado de Plasma y contratos tácticos.',
  },
  {
    rankIndex: 4,
    id: 'VETERAN',
    name: 'Veterano',
    minReputation: 550,
    accentHex: '#6366f1',
    unlockBadgeId: 'BADGE_VETERAN_SHIELD',
    unlockTitleId: 'TITLE_VETERANO_ESTACION',
    unlockCosmeticId: 'COSM_AEGIS_CHEVRON_GOLD',
    unlockVisualDesignId: 'DESIGN_ARMOR_COBALT_GEO',
    perkSummary: 'Desbloquea Galón Aegis Dorado y Armadura Cobalto Geométrico.',
  },
  {
    rankIndex: 5,
    id: 'ELITE',
    name: 'Élite',
    minReputation: 900,
    accentHex: '#a855f7',
    unlockBadgeId: 'BADGE_ELITE_STAR',
    unlockTitleId: 'TITLE_ELITE_TACTICA',
    unlockVisualDesignId: 'DESIGN_ARMOR_OBSIDIAN_HEX',
    unlockProfileId: 'PROFILE_UNLOCK_SIEGE_C',
    perkSummary: 'Desbloquea Armadura Obsidiana Hex y configuración Asedio C+.',
  },
  {
    rankIndex: 6,
    id: 'COMMANDER',
    name: 'Comandante',
    minReputation: 1350,
    accentHex: '#f59e0b',
    unlockBadgeId: 'BADGE_COMMANDER_CROWN',
    unlockTitleId: 'TITLE_COMANDANTE_AEGIS',
    unlockCosmeticId: 'COSM_PRISM_EMBLEM_VIOLET',
    perkSummary: 'Desbloquea Sello de Comandante y Emblema Prisma Violeta.',
  },
  {
    rankIndex: 7,
    id: 'AEGIS_GUARDIAN',
    name: 'Guardián de Aegis',
    minReputation: 1900,
    accentHex: '#10b981',
    unlockBadgeId: 'BADGE_GUARDIAN_AEGIS',
    unlockTitleId: 'TITLE_GUARDIAN_AEGIS',
    unlockCosmeticId: 'COSM_GUARDIAN_HALO_EMERALD',
    unlockVisualDesignId: 'DESIGN_WEAPON_AEGIS_GOLD',
    unlockProfileId: 'PROFILE_UNLOCK_GUARDIAN_PRO',
    perkSummary: 'Máximo rango de Aegis-Hex: Aureola Esmeralda y Acabado Aegis Dorado.',
  },
];

export function resolveAegisRankForReputation(reputation: number): {
  currentRank: AegisRankSpec;
  nextRank: AegisRankSpec | null;
  progressPct: number;
  reputationToNext: number;
} {
  const safeRep = Math.max(0, Math.floor(reputation));
  let currentRank = AEGIS_REPUTATION_RANKS[0];
  for (const rank of AEGIS_REPUTATION_RANKS) {
    if (safeRep >= rank.minReputation) {
      currentRank = rank;
    }
  }
  const nextRank =
    AEGIS_REPUTATION_RANKS.find((r) => r.rankIndex === currentRank.rankIndex + 1) ??
    null;
  if (!nextRank) {
    return {
      currentRank,
      nextRank: null,
      progressPct: 100,
      reputationToNext: 0,
    };
  }
  const span = Math.max(1, nextRank.minReputation - currentRank.minReputation);
  const gained = Math.max(0, safeRep - currentRank.minReputation);
  return {
    currentRank,
    nextRank,
    progressPct: Math.min(100, Math.round((gained / span) * 100)),
    reputationToNext: Math.max(0, nextRank.minReputation - safeRep),
  };
}

// ──────────────────────────────────────────────────────────────────────────────
// CATÁLOGO DE MISIONES (INDIVIDUALES, COOPERATIVAS Y ESPECIALES)
// ──────────────────────────────────────────────────────────────────────────────

export const STATION_MISSION_CATALOG: readonly StationMissionDefinition[] = [
  // ── A. MISIONES INDIVIDUALES (10) ──
  {
    id: 'M54_IND_PURGE_INVADERS',
    code: 'IND-01',
    name: 'Contención de Invasores',
    description: 'Elimina enemigos terrestres que hayan penetrado el casco de Aegis-Hex.',
    category: 'INDIVIDUAL',
    difficulty: 'STANDARD',
    facilityId: 'SECURITY',
    activationConditions: { minRankIndex: 1 },
    objectives: [
      {
        id: 'obj_ind_purge_1',
        eventType: 'ELIMINATE_INVADERS',
        description: 'Eliminar 4 invasores terrestres',
        targetCount: 4,
      },
    ],
    rewards: { parts: 40, modules: 2, stationXp: 80, reputation: 45 },
  },
  {
    id: 'M54_IND_CLASS_HUNTER',
    code: 'IND-02',
    name: 'Caza de Clases Hostiles',
    description: 'Derrota unidades especializadas (Asaltante, Francotirador o Pesado) en combate a pie.',
    category: 'INDIVIDUAL',
    difficulty: 'TACTICAL',
    facilityId: 'ARSENAL',
    activationConditions: { minRankIndex: 1 },
    objectives: [
      {
        id: 'obj_ind_class_1',
        eventType: 'ELIMINATE_ENEMY_CLASS',
        description: 'Derrotar 2 Asaltantes, Francotiradores o Pesados',
        targetCount: 2,
        enemyClasses: ['ASSAULTER', 'SNIPER', 'HEAVY'],
      },
    ],
    rewards: {
      parts: 55,
      modules: 3,
      stationXp: 110,
      reputation: 60,
      visualDesignId: 'DESIGN_WEAPON_PLASMA_LATTICE',
    },
  },
  {
    id: 'M54_IND_DISARM_SABOTAGE',
    code: 'IND-03',
    name: 'Desactivación Quirúrgica',
    description: 'Localiza y desactiva un dispositivo de sabotaje enemigo antes de su detonación.',
    category: 'INDIVIDUAL',
    difficulty: 'TACTICAL',
    facilityId: 'SECURITY',
    activationConditions: { minRankIndex: 1 },
    objectives: [
      {
        id: 'obj_ind_disarm_1',
        eventType: 'DISARM_SABOTAGE_DEVICE',
        description: 'Desactivar 1 dispositivo de sabotaje',
        targetCount: 1,
      },
    ],
    rewards: { parts: 50, modules: 3, stationXp: 105, reputation: 65 },
  },
  {
    id: 'M54_IND_REPAIR_FACILITIES',
    code: 'IND-04',
    name: 'Ingeniería de Emergencia',
    description: 'Repara sistemas dañados de la estación o realiza ajustes técnicos en Taller.',
    category: 'INDIVIDUAL',
    difficulty: 'STANDARD',
    facilityId: 'WORKSHOP',
    activationConditions: { minRankIndex: 1 },
    objectives: [
      {
        id: 'obj_ind_repair_1',
        eventType: 'REPAIR_DAMAGED_SYSTEM',
        description: 'Reparar 2 sistemas dañados o calibrar en Taller',
        targetCount: 2,
      },
    ],
    rewards: { parts: 45, modules: 2, stationXp: 90, reputation: 50 },
  },
  {
    id: 'M54_IND_RECOVER_TERMINAL',
    code: 'IND-05',
    name: 'Recuperación de Terminales',
    description: 'Restaura una terminal o subsistema comprometido por sabotaje enemigo.',
    category: 'INDIVIDUAL',
    difficulty: 'TACTICAL',
    facilityId: 'OPERATIONS',
    activationConditions: { minRankIndex: 1 },
    objectives: [
      {
        id: 'obj_ind_terminal_1',
        eventType: 'RECOVER_COMPROMISED_TERMINAL',
        description: 'Recuperar 1 terminal o sabotaje de sala',
        targetCount: 1,
      },
    ],
    rewards: { parts: 50, modules: 3, stationXp: 100, reputation: 60 },
  },
  {
    id: 'M54_IND_LAB_ANALYSIS',
    code: 'IND-06',
    name: 'Análisis de Laboratorio',
    description: 'Completa el análisis de una muestra científica o un ciclo de investigación en Laboratorio.',
    category: 'INDIVIDUAL',
    difficulty: 'STANDARD',
    facilityId: 'LABORATORY',
    activationConditions: { minRankIndex: 1 },
    objectives: [
      {
        id: 'obj_ind_lab_1',
        eventType: 'COMPLETE_LAB_ANALYSIS',
        description: 'Completar 1 análisis o investigación en Laboratorio',
        targetCount: 1,
      },
    ],
    rewards: {
      parts: 35,
      modules: 2,
      stationXp: 85,
      reputation: 50,
      sampleId: 'SMP-ANOM-FLUX',
    },
  },
  {
    id: 'M54_IND_EXPLORE_SECTORS',
    code: 'IND-07',
    name: 'Patrulla de Sectores de Aegis-Hex',
    description: 'Recorre a pie al menos 5 salas distintas de la estación para verificar perímetros.',
    category: 'INDIVIDUAL',
    difficulty: 'STANDARD',
    facilityId: 'HANGAR',
    activationConditions: { minRankIndex: 1 },
    objectives: [
      {
        id: 'obj_ind_explore_1',
        eventType: 'EXPLORE_STATION_SECTORS',
        description: 'Explorar 5 sectores distintos de la estación a pie',
        targetCount: 5,
      },
    ],
    rewards: {
      parts: 40,
      modules: 2,
      stationXp: 75,
      reputation: 45,
      cosmeticId: 'COSM_HEX_TRIM_CYAN',
    },
  },
  {
    id: 'M54_IND_HOLO_TRAINING',
    code: 'IND-08',
    name: 'Entrenamiento Holográfico',
    description: 'Impacta o neutraliza drones holográficos de combate en la zona de práctica del Arsenal.',
    category: 'INDIVIDUAL',
    difficulty: 'STANDARD',
    facilityId: 'ARSENAL',
    activationConditions: { minRankIndex: 1 },
    objectives: [
      {
        id: 'obj_ind_holo_1',
        eventType: 'TRAIN_HOLO_DRONES',
        description: 'Registrar 3 impactos válidos en drones holográficos',
        targetCount: 3,
      },
    ],
    rewards: { parts: 30, modules: 1, stationXp: 70, reputation: 40 },
  },
  {
    id: 'M54_IND_HANGAR_LOGISTICS',
    code: 'IND-09',
    name: 'Protocolo de Hangar Sur',
    description: 'Ejecuta un servicio verificado en el Hangar (reparación rápida o realineación de bahía).',
    category: 'INDIVIDUAL',
    difficulty: 'STANDARD',
    facilityId: 'HANGAR',
    activationConditions: { minRankIndex: 1 },
    objectives: [
      {
        id: 'obj_ind_hangar_1',
        eventType: 'USE_HANGAR_SERVICE',
        description: 'Completar 1 servicio verificado de Hangar',
        targetCount: 1,
      },
    ],
    rewards: { parts: 35, modules: 1, stationXp: 65, reputation: 40 },
  },
  {
    id: 'M54_IND_INFIRMARY_CARE',
    code: 'IND-10',
    name: 'Protocolo Médico de Campo',
    description: 'Utiliza una cápsula médica, botiquín o suministro clínico en Enfermería.',
    category: 'INDIVIDUAL',
    difficulty: 'STANDARD',
    facilityId: 'INFIRMARY',
    activationConditions: { minRankIndex: 1 },
    objectives: [
      {
        id: 'obj_ind_infirmary_1',
        eventType: 'USE_INFIRMARY_CARE',
        description: 'Realizar 1 procedimiento médico verificado en Enfermería',
        targetCount: 1,
      },
    ],
    rewards: { parts: 30, modules: 2, stationXp: 65, reputation: 40 },
  },

  // ── B. MISIONES COOPERATIVAS (8) ──
  {
    id: 'M54_COOP_DEFEND_REACTOR',
    code: 'COOP-01',
    name: 'Escudo del Reactor',
    description: 'Defiende la sala del Reactor durante 15 segundos o estabiliza el núcleo bajo amenaza.',
    category: 'COOPERATIVE',
    difficulty: 'TACTICAL',
    facilityId: 'REACTOR',
    activationConditions: { minRankIndex: 1 },
    objectives: [
      {
        id: 'obj_coop_reactor_1',
        eventType: 'DEFEND_REACTOR_SEC',
        description: 'Defender el Reactor (15 s o estabilización verificada)',
        targetCount: 15,
        roomId: 'REACTOR',
      },
    ],
    rewards: { parts: 70, modules: 4, stationXp: 140, reputation: 85 },
    minCoopParticipationActions: 1,
  },
  {
    id: 'M54_COOP_PROTECT_OPS',
    code: 'COOP-02',
    name: 'Bastión de Operaciones',
    description: 'Protege el Centro de Operaciones frente a incursiones o coordina la defensa.',
    category: 'COOPERATIVE',
    difficulty: 'TACTICAL',
    facilityId: 'OPERATIONS',
    activationConditions: { minRankIndex: 1 },
    objectives: [
      {
        id: 'obj_coop_ops_1',
        eventType: 'DEFEND_OPERATIONS_SEC',
        description: 'Proteger el Centro de Operaciones (15 s o defensa activa)',
        targetCount: 15,
        roomId: 'OPERATIONS_CENTER',
      },
    ],
    rewards: { parts: 75, modules: 4, stationXp: 145, reputation: 90 },
    minCoopParticipationActions: 1,
  },
  {
    id: 'M54_COOP_RECOVER_COMMS',
    code: 'COOP-03',
    name: 'Recuperación de Comunicaciones',
    description: 'Restaura los enlaces de Comunicaciones o realiza 2 escaneos tácticos de sector.',
    category: 'COOPERATIVE',
    difficulty: 'TACTICAL',
    facilityId: 'COMMUNICATIONS',
    activationConditions: { minRankIndex: 1 },
    objectives: [
      {
        id: 'obj_coop_comms_1',
        eventType: 'RECOVER_COMMUNICATIONS',
        description: 'Recuperar Comunicaciones o completar 2 escaneos tácticos',
        targetCount: 2,
        roomId: 'COMMUNICATIONS',
      },
    ],
    rewards: { parts: 65, modules: 4, stationXp: 130, reputation: 80 },
    minCoopParticipationActions: 1,
  },
  {
    id: 'M54_COOP_DEFEND_ARSENAL',
    code: 'COOP-04',
    name: 'Perímetro del Arsenal',
    description: 'Mantén operativo el Arsenal neutralizando amenazas terrestres o reabasteciendo defensas.',
    category: 'COOPERATIVE',
    difficulty: 'TACTICAL',
    facilityId: 'ARSENAL',
    activationConditions: { minRankIndex: 1 },
    objectives: [
      {
        id: 'obj_coop_arsenal_1',
        eventType: 'DEFEND_ARSENAL',
        description: 'Registrar 3 acciones de defensa o bajas en soporte al Arsenal',
        targetCount: 3,
        roomId: 'ARSENAL',
      },
    ],
    rewards: { parts: 70, modules: 3, stationXp: 135, reputation: 80 },
    minCoopParticipationActions: 1,
  },
  {
    id: 'M54_COOP_CLEAR_WAVE',
    code: 'COOP-05',
    name: 'Oleada Neutralizada',
    description: 'Elimina una oleada completa de invasores en defensa cooperativa de la estación.',
    category: 'COOPERATIVE',
    difficulty: 'VETERAN',
    facilityId: 'SECURITY',
    activationConditions: { minRankIndex: 1 },
    objectives: [
      {
        id: 'obj_coop_wave_1',
        eventType: 'CLEAR_INVASION_WAVE',
        description: 'Neutralizar 1 oleada de invasión',
        targetCount: 1,
      },
    ],
    rewards: { parts: 85, modules: 5, stationXp: 170, reputation: 105 },
    minCoopParticipationActions: 1,
  },
  {
    id: 'M54_COOP_MULTI_DISARM',
    code: 'COOP-06',
    name: 'Desmantelamiento Coordinado',
    description: 'Desactiva múltiples dispositivos de sabotaje repartidos por la estación.',
    category: 'COOPERATIVE',
    difficulty: 'VETERAN',
    facilityId: 'SECURITY',
    activationConditions: { minRankIndex: 1 },
    objectives: [
      {
        id: 'obj_coop_disarm_1',
        eventType: 'DISARM_SABOTAGE_DEVICE',
        description: 'Desactivar 2 dispositivos de sabotaje en equipo',
        targetCount: 2,
      },
    ],
    rewards: { parts: 90, modules: 5, stationXp: 175, reputation: 110 },
    minCoopParticipationActions: 1,
  },
  {
    id: 'M54_COOP_KEEP_OPERATIONAL',
    code: 'COOP-07',
    name: 'Estación Operativa',
    description: 'Completa una invasión manteniendo operativos los sistemas críticos de Aegis-Hex.',
    category: 'COOPERATIVE',
    difficulty: 'VETERAN',
    facilityId: 'OPERATIONS',
    activationConditions: { minRankIndex: 1 },
    objectives: [
      {
        id: 'obj_coop_operational_1',
        eventType: 'KEEP_STATION_OPERATIONAL',
        description: 'Completar 1 invasión con la estación operativa',
        targetCount: 1,
      },
    ],
    rewards: { parts: 95, modules: 6, stationXp: 190, reputation: 120 },
    minCoopParticipationActions: 1,
  },
  {
    id: 'M54_COOP_MULTIPLAYER_OP',
    code: 'COOP-08',
    name: 'Operación Conjunta Aegis',
    description: 'Completa cualquier operación multifase con participación verificada de la escuadra.',
    category: 'COOPERATIVE',
    difficulty: 'ELITE',
    facilityId: 'OPERATIONS',
    activationConditions: { minRankIndex: 1 },
    objectives: [
      {
        id: 'obj_coop_op_1',
        eventType: 'COMPLETE_COOP_OPERATION',
        description: 'Completar 1 operación cooperativa de Aegis-Hex',
        targetCount: 1,
      },
    ],
    rewards: {
      parts: 115,
      modules: 7,
      stationXp: 230,
      reputation: 145,
      cosmeticId: 'COSM_AEGIS_CHEVRON_GOLD',
    },
    minCoopParticipationActions: 1,
  },

  // ── C. MISIONES ESPECIALES (6) ──
  {
    id: 'M54_SPEC_DEFEAT_SPECIALS',
    code: 'ESP-01',
    name: 'Cazador de Unidades Especiales',
    description: 'Derrota unidades especiales de invasión (Saboteador o Demolición).',
    category: 'SPECIAL',
    difficulty: 'VETERAN',
    facilityId: 'SECURITY',
    activationConditions: { minRankIndex: 1 },
    objectives: [
      {
        id: 'obj_spec_specials_1',
        eventType: 'ELIMINATE_SPECIAL_UNITS',
        description: 'Derrotar 2 unidades especiales (Saboteador / Demolición)',
        targetCount: 2,
        enemyClasses: ['SABOTEUR', 'DEMOLITION'],
      },
    ],
    rewards: {
      parts: 100,
      modules: 6,
      stationXp: 200,
      reputation: 130,
      badgeId: 'BADGE_SABOTAGE_HUNTER',
    },
  },
  {
    id: 'M54_SPEC_HIGH_INTENSITY',
    code: 'ESP-02',
    name: 'Tormenta de Alta Intensidad',
    description: 'Sobrevive y completa una invasión de intensidad ALTA o EXTREMA.',
    category: 'SPECIAL',
    difficulty: 'ELITE',
    facilityId: 'OPERATIONS',
    activationConditions: { minRankIndex: 2 },
    objectives: [
      {
        id: 'obj_spec_high_1',
        eventType: 'SURVIVE_HIGH_INTENSITY_INVASION',
        description: 'Completar 1 invasión de intensidad ALTA o EXTREMA',
        targetCount: 1,
        minIntensity: 'HIGH',
      },
    ],
    rewards: {
      parts: 140,
      modules: 8,
      stationXp: 280,
      reputation: 175,
      visualDesignId: 'DESIGN_ARMOR_OBSIDIAN_HEX',
    },
  },
  {
    id: 'M54_SPEC_ZERO_LOSS',
    code: 'ESP-03',
    name: 'Defensa Impecable',
    description: 'Completa una invasión sin perder instalaciones ni dejar sistemas críticos dañados.',
    category: 'SPECIAL',
    difficulty: 'ELITE',
    facilityId: 'REACTOR',
    activationConditions: { minRankIndex: 2 },
    objectives: [
      {
        id: 'obj_spec_zeroloss_1',
        eventType: 'COMPLETE_WITHOUT_FACILITY_LOSS',
        description: 'Completar 1 invasión sin pérdida de instalaciones',
        targetCount: 1,
      },
    ],
    rewards: {
      parts: 130,
      modules: 8,
      stationXp: 260,
      reputation: 165,
      badgeId: 'BADGE_FLAWLESS_DEFENDER',
    },
  },
  {
    id: 'M54_SPEC_INVESTIGATE_ANOMALIES',
    code: 'ESP-04',
    name: 'Investigación de Anomalías',
    description: 'Descifra 2 señales anómalas detectadas en la terminal de Comunicaciones.',
    category: 'SPECIAL',
    difficulty: 'TACTICAL',
    facilityId: 'COMMUNICATIONS',
    activationConditions: { minRankIndex: 1 },
    objectives: [
      {
        id: 'obj_spec_anom_1',
        eventType: 'INVESTIGATE_ANOMALY',
        description: 'Investigar 2 anomalías en Comunicaciones',
        targetCount: 2,
      },
    ],
    rewards: {
      parts: 75,
      modules: 4,
      stationXp: 150,
      reputation: 95,
      cosmeticId: 'COSM_PRISM_EMBLEM_VIOLET',
    },
  },
  {
    id: 'M54_SPEC_RECOVER_SAMPLES',
    code: 'ESP-05',
    name: 'Recuperación de Muestras Científicas',
    description: 'Sintetiza o analiza 2 muestras de investigación en el Laboratorio orbital.',
    category: 'SPECIAL',
    difficulty: 'TACTICAL',
    facilityId: 'LABORATORY',
    activationConditions: { minRankIndex: 1 },
    objectives: [
      {
        id: 'obj_spec_samples_1',
        eventType: 'RECOVER_RESEARCH_SAMPLE',
        description: 'Recuperar o analizar 2 muestras científicas',
        targetCount: 2,
      },
    ],
    rewards: {
      parts: 70,
      modules: 5,
      stationXp: 145,
      reputation: 90,
      sampleId: 'SMP-ENM-STRIKER',
    },
  },
  {
    id: 'M54_SPEC_COOP_SCIENCE',
    code: 'ESP-06',
    name: 'Ciencia Cooperativa Orbital',
    description: 'Aporta 2 contribuciones verificadas a proyectos científicos cooperativos del Laboratorio.',
    category: 'SPECIAL',
    difficulty: 'VETERAN',
    facilityId: 'LABORATORY',
    activationConditions: { minRankIndex: 2 },
    objectives: [
      {
        id: 'obj_spec_coopsci_1',
        eventType: 'CONTRIBUTE_COOP_SCIENCE',
        description: 'Aportar 2 contribuciones a proyectos científicos cooperativos',
        targetCount: 2,
      },
    ],
    rewards: {
      parts: 95,
      modules: 6,
      stationXp: 210,
      reputation: 135,
      sampleId: 'SMP-ANOM-VOID',
    },
  },
];

export const STATION_MISSION_BY_ID: Readonly<
  Record<string, StationMissionDefinition>
> = Object.fromEntries(STATION_MISSION_CATALOG.map((m) => [m.id, m]));

export function isValidStage54MissionId(value: unknown): value is string {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(STATION_MISSION_BY_ID, value);
}

// ──────────────────────────────────────────────────────────────────────────────
// OPERACIONES MULTIFASE (SECCIÓN 3)
// ──────────────────────────────────────────────────────────────────────────────

export type StationOperationId =
  | 'OP_AEGIS_SHIELD'
  | 'OP_STABLE_CORE'
  | 'OP_BROKEN_SILENCE'
  | 'OP_LAST_LINE';

export interface OperationPhaseSpec {
  readonly phaseIndex: number; // 1..4
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly objective: MissionObjectiveSpec;
  readonly phaseBonusReputation: number;
}

export interface StationOperationDefinition {
  readonly id: StationOperationId;
  readonly code: string;
  readonly name: string;
  readonly subtitle: string;
  readonly description: string;
  readonly difficulty: MissionDifficulty;
  readonly minRankIndex: number;
  readonly phases: readonly OperationPhaseSpec[];
  readonly finalRewards: MissionRewardSpec;
}

export const STATION_OPERATIONS_CATALOG: readonly StationOperationDefinition[] = [
  {
    id: 'OP_AEGIS_SHIELD',
    code: 'OP-01',
    name: 'Operación Escudo de Aegis',
    subtitle: 'Defensa del perímetro y accesos del Hangar',
    description:
      'Asegura los corredores internos, neutraliza invasores, repara accesos dañados y mantiene al menos dos salidas del Hangar operativas.',
    difficulty: 'TACTICAL',
    minRankIndex: 1,
    phases: [
      {
        phaseIndex: 1,
        id: 'op1_p1',
        name: 'Fase 1: Defensa del Perímetro',
        description: 'Activa o supervisa sistemas de Seguridad (cámaras, torretas o puertas) para asegurar el perímetro.',
        objective: {
          id: 'op1_obj1',
          eventType: 'USE_SECURITY_SYSTEM',
          description: 'Operar 1 sistema de Seguridad del perímetro',
          targetCount: 1,
        },
        phaseBonusReputation: 20,
      },
      {
        phaseIndex: 2,
        id: 'op1_p2',
        name: 'Fase 2: Purga de Invasores',
        description: 'Elimina los invasores detectados en las instalaciones.',
        objective: {
          id: 'op1_obj2',
          eventType: 'ELIMINATE_INVADERS',
          description: 'Eliminar 3 invasores en el interior',
          targetCount: 3,
        },
        phaseBonusReputation: 30,
      },
      {
        phaseIndex: 3,
        id: 'op1_p3',
        name: 'Fase 3: Reparación de Accesos',
        description: 'Repara una puerta, brecha o subsistema dañado para consolidar la defensa.',
        objective: {
          id: 'op1_obj3',
          eventType: 'REPAIR_DAMAGED_SYSTEM',
          description: 'Reparar 1 puerta o subsistema dañado',
          targetCount: 1,
        },
        phaseBonusReputation: 30,
      },
      {
        phaseIndex: 4,
        id: 'op1_p4',
        name: 'Fase 4: Corredores de Hangar Abiertos',
        description: 'Verifica y mantiene al menos dos salidas transitables del Hangar Principal.',
        objective: {
          id: 'op1_obj4',
          eventType: 'KEEP_HANGAR_EXITS_OPEN',
          description: 'Mantener >= 2 salidas del Hangar abiertas y verificadas',
          targetCount: 1,
        },
        phaseBonusReputation: 40,
      },
    ],
    finalRewards: {
      parts: 130,
      modules: 7,
      stationXp: 260,
      reputation: 150,
      cosmeticId: 'COSM_AEGIS_CHEVRON_GOLD',
    },
  },
  {
    id: 'OP_STABLE_CORE',
    code: 'OP-02',
    name: 'Operación Núcleo Estable',
    subtitle: 'Inspección, enfriamiento y defensa del Reactor',
    description:
      'Inspecciona el reactor, estabiliza su temperatura, repara circuitos comprometidos y defiende la sala frente a invasores.',
    difficulty: 'VETERAN',
    minRankIndex: 1,
    phases: [
      {
        phaseIndex: 1,
        id: 'op2_p1',
        name: 'Fase 1: Inspección del Reactor',
        description: 'Inspecciona y ajusta un circuito de energía en la consola del Reactor.',
        objective: {
          id: 'op2_obj1',
          eventType: 'INSPECT_REACTOR',
          description: 'Inspeccionar o ajustar 1 circuito del Reactor',
          targetCount: 1,
        },
        phaseBonusReputation: 20,
      },
      {
        phaseIndex: 2,
        id: 'op2_p2',
        name: 'Fase 2: Estabilización Térmica',
        description: 'Ejecuta una estabilización o purga térmica del Reactor.',
        objective: {
          id: 'op2_obj2',
          eventType: 'STABILIZE_REACTOR',
          description: 'Estabilizar la temperatura del Reactor',
          targetCount: 1,
        },
        phaseBonusReputation: 25,
      },
      {
        phaseIndex: 3,
        id: 'op2_p3',
        name: 'Fase 3: Reparación de Circuitos',
        description: 'Repara un circuito, terminal o sistema dañado de la estación.',
        objective: {
          id: 'op2_obj3',
          eventType: 'REPAIR_DAMAGED_SYSTEM',
          description: 'Reparar 1 circuito o sistema dañado',
          targetCount: 1,
        },
        phaseBonusReputation: 35,
      },
      {
        phaseIndex: 4,
        id: 'op2_p4',
        name: 'Fase 4: Defensa del Reactor',
        description: 'Defiende la sala del Reactor durante la incursión.',
        objective: {
          id: 'op2_obj4',
          eventType: 'DEFEND_REACTOR_SEC',
          description: 'Defender el Reactor (10 s o neutralizar amenaza)',
          targetCount: 10,
          roomId: 'REACTOR',
        },
        phaseBonusReputation: 45,
      },
    ],
    finalRewards: {
      parts: 150,
      modules: 8,
      stationXp: 300,
      reputation: 175,
      visualDesignId: 'DESIGN_ARMOR_COBALT_GEO',
    },
  },
  {
    id: 'OP_BROKEN_SILENCE',
    code: 'OP-03',
    name: 'Operación Silencio Roto',
    subtitle: 'Anomalías, enlaces orbitales y desactivación de sabotajes',
    description:
      'Investiga anomalías en Comunicaciones, restaura el enlace táctico, localiza interferencias enemigas y desactiva sabotajes activos.',
    difficulty: 'VETERAN',
    minRankIndex: 1,
    phases: [
      {
        phaseIndex: 1,
        id: 'op3_p1',
        name: 'Fase 1: Investigación de Anomalías',
        description: 'Descifra una señal anómala desde Comunicaciones.',
        objective: {
          id: 'op3_obj1',
          eventType: 'INVESTIGATE_ANOMALY',
          description: 'Investigar 1 anomalía orbital',
          targetCount: 1,
        },
        phaseBonusReputation: 25,
      },
      {
        phaseIndex: 2,
        id: 'op3_p2',
        name: 'Fase 2: Recuperación de Comunicaciones',
        description: 'Completa un escaneo de sector o restaura el nodo de Comunicaciones.',
        objective: {
          id: 'op3_obj2',
          eventType: 'RECOVER_COMMUNICATIONS',
          description: 'Restaurar Comunicaciones o escanear 1 sector',
          targetCount: 1,
        },
        phaseBonusReputation: 30,
      },
      {
        phaseIndex: 3,
        id: 'op3_p3',
        name: 'Fase 3: Localización de Interferencias',
        description: 'Rastrea dispositivos enemigos mediante Seguridad o recuperando una terminal.',
        objective: {
          id: 'op3_obj3',
          eventType: 'RECOVER_COMPROMISED_TERMINAL',
          description: 'Localizar/recuperar 1 foco de interferencia o sabotaje',
          targetCount: 1,
        },
        phaseBonusReputation: 35,
      },
      {
        phaseIndex: 4,
        id: 'op3_p4',
        name: 'Fase 4: Desactivación de Sabotajes',
        description: 'Desactiva un dispositivo de sabotaje activo en la estación.',
        objective: {
          id: 'op3_obj4',
          eventType: 'DISARM_SABOTAGE_DEVICE',
          description: 'Desactivar 1 dispositivo de sabotaje',
          targetCount: 1,
        },
        phaseBonusReputation: 45,
      },
    ],
    finalRewards: {
      parts: 160,
      modules: 9,
      stationXp: 320,
      reputation: 185,
      titleId: 'TITLE_ROMPE_SILENCIO',
    },
  },
  {
    id: 'OP_LAST_LINE',
    code: 'OP-04',
    name: 'Operación Última Línea',
    subtitle: 'Defensa total de Operaciones ante invasión de alta intensidad',
    description:
      'Defiende el Centro de Operaciones, abate unidades especiales enemigas, recupera instalaciones comprometidas y completa una invasión de alta intensidad.',
    difficulty: 'ELITE',
    minRankIndex: 2,
    phases: [
      {
        phaseIndex: 1,
        id: 'op4_p1',
        name: 'Fase 1: Defensa de Operaciones',
        description: 'Asegura el Centro de Operaciones durante el asedio.',
        objective: {
          id: 'op4_obj1',
          eventType: 'DEFEND_OPERATIONS_SEC',
          description: 'Defender el Centro de Operaciones (10 s o directiva activa)',
          targetCount: 10,
          roomId: 'OPERATIONS_CENTER',
        },
        phaseBonusReputation: 30,
      },
      {
        phaseIndex: 2,
        id: 'op4_p2',
        name: 'Fase 2: Unidades Especiales Neutralizadas',
        description: 'Elimina al menos una unidad especial (Saboteador o Demolición).',
        objective: {
          id: 'op4_obj2',
          eventType: 'ELIMINATE_SPECIAL_UNITS',
          description: 'Eliminar 1 unidad especial (Saboteador / Demolición)',
          targetCount: 1,
          enemyClasses: ['SABOTEUR', 'DEMOLITION'],
        },
        phaseBonusReputation: 40,
      },
      {
        phaseIndex: 3,
        id: 'op4_p3',
        name: 'Fase 3: Recuperación de Instalaciones',
        description: 'Repara o recupera una instalación comprometida.',
        objective: {
          id: 'op4_obj3',
          eventType: 'REPAIR_DAMAGED_SYSTEM',
          description: 'Recuperar 1 instalación comprometida',
          targetCount: 1,
        },
        phaseBonusReputation: 45,
      },
      {
        phaseIndex: 4,
        id: 'op4_p4',
        name: 'Fase 4: Contención de Alta Intensidad',
        description: 'Completa una invasión de intensidad ALTA o EXTREMA.',
        objective: {
          id: 'op4_obj4',
          eventType: 'SURVIVE_HIGH_INTENSITY_INVASION',
          description: 'Completar 1 invasión de intensidad ALTA o EXTREMA',
          targetCount: 1,
          minIntensity: 'HIGH',
        },
        phaseBonusReputation: 60,
      },
    ],
    finalRewards: {
      parts: 220,
      modules: 12,
      stationXp: 440,
      reputation: 250,
      visualDesignId: 'DESIGN_WEAPON_AEGIS_GOLD',
      profileUnlockId: 'PROFILE_UNLOCK_GUARDIAN_PRO',
    },
  },
];

export const STATION_OPERATION_BY_ID: Readonly<
  Record<StationOperationId, StationOperationDefinition>
> = {
  OP_AEGIS_SHIELD: STATION_OPERATIONS_CATALOG[0],
  OP_STABLE_CORE: STATION_OPERATIONS_CATALOG[1],
  OP_BROKEN_SILENCE: STATION_OPERATIONS_CATALOG[2],
  OP_LAST_LINE: STATION_OPERATIONS_CATALOG[3],
};

export function isValidStationOperationId(
  value: unknown
): value is StationOperationId {
  return (
    value === 'OP_AEGIS_SHIELD' ||
    value === 'OP_STABLE_CORE' ||
    value === 'OP_BROKEN_SILENCE' ||
    value === 'OP_LAST_LINE'
  );
}

// ──────────────────────────────────────────────────────────────────────────────
// CONTRATOS RENOVABLES (DIARIOS, SEMANALES, EMERGENCIA Y COOPERATIVOS)
// ──────────────────────────────────────────────────────────────────────────────

export type ContractKind = 'DAILY' | 'WEEKLY' | 'EMERGENCY' | 'COOPERATIVE';

export interface ContractTemplateSpec {
  readonly id: string;
  readonly kind: ContractKind;
  readonly name: string;
  readonly description: string;
  readonly facilityId: StationFacilityId;
  readonly objective: MissionObjectiveSpec;
  readonly rewards: MissionRewardSpec;
}

export const CONTRACT_TEMPLATES_CATALOG: readonly ContractTemplateSpec[] = [
  // DAILY POOL (6 templates -> 3 selected deterministically per UTC day)
  {
    id: 'CTR_DAILY_HOLO_DRILL',
    kind: 'DAILY',
    name: 'Práctica de Tiro Diaria',
    description: 'Completa 2 impactos verificados en drones holográficos del Arsenal.',
    facilityId: 'ARSENAL',
    objective: {
      id: 'ctr_daily_holo',
      eventType: 'TRAIN_HOLO_DRONES',
      description: 'Impactar 2 veces en drones holográficos',
      targetCount: 2,
    },
    rewards: { parts: 30, modules: 1, stationXp: 60, reputation: 35 },
  },
  {
    id: 'CTR_DAILY_SECTOR_SCAN',
    kind: 'DAILY',
    name: 'Barrido Diario de Comunicaciones',
    description: 'Realiza 1 escaneo táctico de sector desde Comunicaciones.',
    facilityId: 'COMMUNICATIONS',
    objective: {
      id: 'ctr_daily_scan',
      eventType: 'RECOVER_COMMUNICATIONS',
      description: 'Ejecutar 1 escaneo táctico de sector',
      targetCount: 1,
    },
    rewards: { parts: 30, modules: 2, stationXp: 65, reputation: 35 },
  },
  {
    id: 'CTR_DAILY_LAB_SAMPLE',
    kind: 'DAILY',
    name: 'Muestra Científica Diaria',
    description: 'Sintetiza o analiza 1 muestra en Laboratorio.',
    facilityId: 'LABORATORY',
    objective: {
      id: 'ctr_daily_lab',
      eventType: 'RECOVER_RESEARCH_SAMPLE',
      description: 'Procesar 1 muestra en Laboratorio',
      targetCount: 1,
    },
    rewards: { parts: 35, modules: 2, stationXp: 70, reputation: 40 },
  },
  {
    id: 'CTR_DAILY_PATROL',
    kind: 'DAILY',
    name: 'Ronda de Patrulla Interior',
    description: 'Recorre 4 sectores diferentes de Aegis-Hex a pie.',
    facilityId: 'HANGAR',
    objective: {
      id: 'ctr_daily_patrol',
      eventType: 'EXPLORE_STATION_SECTORS',
      description: 'Visitar 4 sectores de la estación',
      targetCount: 4,
    },
    rewards: { parts: 30, modules: 1, stationXp: 60, reputation: 35 },
  },
  {
    id: 'CTR_DAILY_REACTOR_CHECK',
    kind: 'DAILY',
    name: 'Revisión del Núcleo',
    description: 'Inspecciona o estabiliza los circuitos del Reactor.',
    facilityId: 'REACTOR',
    objective: {
      id: 'ctr_daily_reactor',
      eventType: 'INSPECT_REACTOR',
      description: 'Inspeccionar 1 circuito del Reactor',
      targetCount: 1,
    },
    rewards: { parts: 30, modules: 1, stationXp: 60, reputation: 35 },
  },
  {
    id: 'CTR_DAILY_SECURITY_CHECK',
    kind: 'DAILY',
    name: 'Verificación de Seguridad',
    description: 'Opera cámaras, torretas o puertas en el Centro de Seguridad.',
    facilityId: 'SECURITY',
    objective: {
      id: 'ctr_daily_sec',
      eventType: 'USE_SECURITY_SYSTEM',
      description: 'Realizar 1 acción en Seguridad',
      targetCount: 1,
    },
    rewards: { parts: 30, modules: 1, stationXp: 60, reputation: 35 },
  },

  // WEEKLY POOL (4 templates -> 2 selected deterministically per UTC week)
  {
    id: 'CTR_WEEKLY_PURGE',
    kind: 'WEEKLY',
    name: 'Contrato Semanal: Purga Orbital',
    description: 'Elimina 8 invasores terrestres durante incursiones en Aegis-Hex.',
    facilityId: 'SECURITY',
    objective: {
      id: 'ctr_wk_purge',
      eventType: 'ELIMINATE_INVADERS',
      description: 'Eliminar 8 invasores terrestres',
      targetCount: 8,
    },
    rewards: { parts: 120, modules: 7, stationXp: 250, reputation: 140 },
  },
  {
    id: 'CTR_WEEKLY_ENGINEERING',
    kind: 'WEEKLY',
    name: 'Contrato Semanal: Mantenimiento Total',
    description: 'Repara 4 sistemas dañados o servicios de Taller/Hangar.',
    facilityId: 'WORKSHOP',
    objective: {
      id: 'ctr_wk_eng',
      eventType: 'REPAIR_DAMAGED_SYSTEM',
      description: 'Completar 4 reparaciones de sistemas',
      targetCount: 4,
    },
    rewards: { parts: 110, modules: 6, stationXp: 220, reputation: 125 },
  },
  {
    id: 'CTR_WEEKLY_SCIENCE',
    kind: 'WEEKLY',
    name: 'Contrato Semanal: Avance Científico',
    description: 'Completa 3 análisis o investigaciones en el Laboratorio.',
    facilityId: 'LABORATORY',
    objective: {
      id: 'ctr_wk_sci',
      eventType: 'COMPLETE_LAB_ANALYSIS',
      description: 'Completar 3 análisis de Laboratorio',
      targetCount: 3,
    },
    rewards: { parts: 105, modules: 6, stationXp: 215, reputation: 120 },
  },
  {
    id: 'CTR_WEEKLY_OPERATIONS',
    kind: 'WEEKLY',
    name: 'Contrato Semanal: Defensa Operativa',
    description: 'Completa 2 invasiones manteniendo operativa la estación.',
    facilityId: 'OPERATIONS',
    objective: {
      id: 'ctr_wk_ops',
      eventType: 'KEEP_STATION_OPERATIONAL',
      description: 'Completar 2 invasiones operativas',
      targetCount: 2,
    },
    rewards: { parts: 135, modules: 8, stationXp: 270, reputation: 155 },
  },

  // EMERGENCY POOL (2 contracts tied to active alert/invasion events)
  {
    id: 'CTR_EMERG_DISARM',
    kind: 'EMERGENCY',
    name: 'Emergencia: Neutralizar Sabotaje',
    description: 'Desactiva un dispositivo de sabotaje activo durante la alerta en curso.',
    facilityId: 'SECURITY',
    objective: {
      id: 'ctr_em_disarm',
      eventType: 'DISARM_SABOTAGE_DEVICE',
      description: 'Desactivar 1 dispositivo de sabotaje',
      targetCount: 1,
    },
    rewards: { parts: 65, modules: 4, stationXp: 130, reputation: 80 },
  },
  {
    id: 'CTR_EMERG_REPEL',
    kind: 'EMERGENCY',
    name: 'Emergencia: Repeler Incursión',
    description: 'Elimina 3 invasores durante la emergencia activa en la estación.',
    facilityId: 'OPERATIONS',
    objective: {
      id: 'ctr_em_repel',
      eventType: 'ELIMINATE_INVADERS',
      description: 'Eliminar 3 invasores activos',
      targetCount: 3,
    },
    rewards: { parts: 60, modules: 3, stationXp: 120, reputation: 75 },
  },

  // COOPERATIVE CONTRACT POOL (2 room-shared contracts)
  {
    id: 'CTR_COOP_SQUAD_DEFENSE',
    kind: 'COOPERATIVE',
    name: 'Contrato Cooperativo: Escuadra Unida',
    description: 'Neutraliza 5 invasores entre los pilotos de la sala.',
    facilityId: 'OPERATIONS',
    objective: {
      id: 'ctr_coop_def',
      eventType: 'ELIMINATE_INVADERS',
      description: 'Eliminar 5 invasores en equipo',
      targetCount: 5,
    },
    rewards: { parts: 80, modules: 5, stationXp: 160, reputation: 100 },
  },
  {
    id: 'CTR_COOP_TECH_SUPPORT',
    kind: 'COOPERATIVE',
    name: 'Contrato Cooperativo: Soporte Técnico',
    description: 'Completa 2 reparaciones o contribuciones científicas en equipo.',
    facilityId: 'WORKSHOP',
    objective: {
      id: 'ctr_coop_tech',
      eventType: 'REPAIR_DAMAGED_SYSTEM',
      description: 'Realizar 2 reparaciones cooperativas',
      targetCount: 2,
    },
    rewards: { parts: 75, modules: 4, stationXp: 150, reputation: 95 },
  },
];

export const CONTRACT_TEMPLATE_BY_ID: Readonly<
  Record<string, ContractTemplateSpec>
> = Object.fromEntries(CONTRACT_TEMPLATES_CATALOG.map((c) => [c.id, c]));

export const DAILY_CYCLE_MS = 24 * 60 * 60 * 1000;
export const WEEKLY_CYCLE_MS = 7 * 24 * 60 * 60 * 1000;

export interface ServerContractCycleInfo {
  readonly serverNowMs: number;
  readonly dailyCycleId: string;
  readonly dailyIndex: number;
  readonly dailyResetsInMs: number;
  readonly weeklyCycleId: string;
  readonly weeklyIndex: number;
  readonly weeklyResetsInMs: number;
}

export function computeServerContractCycleInfo(
  serverNowMs: number
): ServerContractCycleInfo {
  const safeNow = Math.max(0, Math.floor(serverNowMs));
  const dailyIndex = Math.floor(safeNow / DAILY_CYCLE_MS);
  const dailyResetsInMs = (dailyIndex + 1) * DAILY_CYCLE_MS - safeNow;
  const weeklyIndex = Math.floor(safeNow / WEEKLY_CYCLE_MS);
  const weeklyResetsInMs = (weeklyIndex + 1) * WEEKLY_CYCLE_MS - safeNow;
  return {
    serverNowMs: safeNow,
    dailyCycleId: `DAY-${dailyIndex}`,
    dailyIndex,
    dailyResetsInMs,
    weeklyCycleId: `WEEK-${weeklyIndex}`,
    weeklyIndex,
    weeklyResetsInMs,
  };
}

export function selectActiveContractsForCycle(
  cycleInfo: ServerContractCycleInfo,
  emergencyActive: boolean
): readonly ContractTemplateSpec[] {
  const dailyPool = CONTRACT_TEMPLATES_CATALOG.filter((c) => c.kind === 'DAILY');
  const weeklyPool = CONTRACT_TEMPLATES_CATALOG.filter((c) => c.kind === 'WEEKLY');
  const emergencyPool = CONTRACT_TEMPLATES_CATALOG.filter(
    (c) => c.kind === 'EMERGENCY'
  );
  const coopPool = CONTRACT_TEMPLATES_CATALOG.filter(
    (c) => c.kind === 'COOPERATIVE'
  );

  const selected: ContractTemplateSpec[] = [];
  const dailyStart = cycleInfo.dailyIndex % dailyPool.length;
  for (let i = 0; i < Math.min(3, dailyPool.length); i += 1) {
    selected.push(dailyPool[(dailyStart + i) % dailyPool.length]);
  }
  const weeklyStart = cycleInfo.weeklyIndex % weeklyPool.length;
  for (let i = 0; i < Math.min(2, weeklyPool.length); i += 1) {
    selected.push(weeklyPool[(weeklyStart + i) % weeklyPool.length]);
  }
  if (emergencyActive) {
    for (const em of emergencyPool) {
      selected.push(em);
    }
  }
  for (const cp of coopPool) {
    selected.push(cp);
  }
  return selected;
}

// ──────────────────────────────────────────────────────────────────────────────
// SNAPSHOTS SERIALIZABLES PARA COLYSEUS Y UI
// ──────────────────────────────────────────────────────────────────────────────

export interface ObjectiveProgressSnapshot {
  readonly id: string;
  readonly description: string;
  readonly current: number;
  readonly target: number;
  readonly completed: boolean;
}

export interface MissionRuntimeSnapshot {
  readonly missionId: string;
  readonly state: MissionLifecycleState;
  readonly objectives: readonly ObjectiveProgressSnapshot[];
  readonly progressPct: number;
  readonly tracked: boolean;
  readonly contributedActions: number;
  readonly contributorsCount: number;
  readonly claimedAtMs: number;
}

export interface OperationPhaseRuntimeSnapshot {
  readonly phaseIndex: number;
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly current: number;
  readonly target: number;
  readonly completed: boolean;
}

export interface RoomOperationRuntimeSnapshot {
  readonly operationId: StationOperationId;
  readonly instanceId: string;
  readonly name: string;
  readonly status: 'INACTIVE' | 'ACTIVE' | 'COMPLETED';
  readonly currentPhaseIndex: number; // 1..4
  readonly totalPhases: number;
  readonly startedByName: string;
  readonly startedAtMs: number;
  readonly completedAtMs: number;
  readonly phases: readonly OperationPhaseRuntimeSnapshot[];
  readonly participantContributions: Readonly<
    Record<
      string,
      {
        readonly playerId: string;
        readonly name: string;
        readonly contributionPoints: number;
        readonly rewardClaimed: boolean;
      }
    >
  >;
}

export interface ContractRuntimeSnapshot {
  readonly contractId: string;
  readonly cycleId: string;
  readonly kind: ContractKind;
  readonly name: string;
  readonly description: string;
  readonly facilityId: StationFacilityId;
  readonly state: 'AVAILABLE' | 'ACTIVE' | 'COMPLETED' | 'CLAIMED';
  readonly current: number;
  readonly target: number;
  readonly rewards: MissionRewardSpec;
  readonly resetsInMs: number;
  readonly contributedActions: number;
}

export interface MissionHistoryEntry {
  readonly id: string;
  readonly kind: 'MISSION' | 'OPERATION' | 'CONTRACT';
  readonly refId: string;
  readonly name: string;
  readonly completedAtMs: number;
  readonly reputationEarned: number;
  readonly partsEarned: number;
  readonly modulesEarned: number;
}

export interface PlayerProgressionSummarySnapshot {
  readonly playerId: string;
  readonly sessionId: string;
  readonly name: string;
  readonly reputation: number;
  readonly stationXp: number;
  readonly rankIndex: number;
  readonly rankId: AegisRankId;
  readonly rankName: string;
  readonly nextRankName: string | null;
  readonly rankProgressPct: number;
  readonly reputationToNext: number;
  readonly completedMissionsCount: number;
  readonly completedOperationsCount: number;
  readonly completedContractsCount: number;
  readonly trackedMissionId: string;
  readonly unlockedCosmetics: readonly string[];
  readonly unlockedBadges: readonly string[];
  readonly unlockedTitles: readonly string[];
  readonly unlockedVisualDesigns: readonly string[];
  readonly unlockedProfiles: readonly string[];
  readonly equippedCosmeticId: string;
  readonly equippedBadgeId: string;
  readonly equippedTitleId: string;
  readonly equippedVisualDesignId: string;
  readonly visitedRooms: readonly string[];
  readonly missions: readonly MissionRuntimeSnapshot[];
  readonly contracts: readonly ContractRuntimeSnapshot[];
  readonly history: readonly MissionHistoryEntry[];
}

export interface CoopContributionSummaryEntry {
  readonly playerId: string;
  readonly name: string;
  readonly missionActions: number;
  readonly operationPoints: number;
  readonly rankName: string;
}

/**
 * Formato compacto sobre el cable (Colyseus Schema) para evitar duplicar textos estáticos
 * del catálogo (24 misiones + contratos) por cada jugador conectado.
 * Se hidrata de forma 100 % determinista y sin pérdida en el cliente con `hydratePlayerProgressionFromWire`.
 */
export type CompactMissionWireTuple = readonly [
  missionId: string,
  state: MissionLifecycleState,
  objectiveCurrents: readonly number[],
  contributedActions: number,
  contributorsCount: number,
  claimedAtMs: number,
];

export type CompactContractWireTuple = readonly [
  contractId: string,
  cycleId: string,
  state: ContractRuntimeSnapshot['state'],
  current: number,
  contributedActions: number,
];

export interface CompactPlayerProgressionWire {
  readonly playerId: string;
  readonly sessionId: string;
  readonly name: string;
  readonly reputation: number;
  readonly stationXp: number;
  readonly completedMissionsCount: number;
  readonly completedOperationsCount: number;
  readonly completedContractsCount: number;
  readonly trackedMissionId: string;
  readonly unlockedCosmetics: readonly string[];
  readonly unlockedBadges: readonly string[];
  readonly unlockedTitles: readonly string[];
  readonly unlockedVisualDesigns: readonly string[];
  readonly unlockedProfiles: readonly string[];
  readonly equippedCosmeticId: string;
  readonly equippedBadgeId: string;
  readonly equippedTitleId: string;
  readonly equippedVisualDesignId: string;
  readonly visitedRooms: readonly string[];
  readonly m: readonly CompactMissionWireTuple[];
  readonly c: readonly CompactContractWireTuple[];
  readonly history: readonly MissionHistoryEntry[];
}

export function compactPlayerProgressionToWire(
  summary: PlayerProgressionSummarySnapshot
): CompactPlayerProgressionWire {
  const m: CompactMissionWireTuple[] = [];
  for (const ms of summary.missions) {
    const hasProgress =
      ms.state !== 'AVAILABLE' && ms.state !== 'LOCKED'
        ? true
        : ms.contributedActions > 0 ||
          ms.contributorsCount > 0 ||
          ms.claimedAtMs > 0 ||
          ms.objectives.some((o) => o.current > 0);
    if (!hasProgress) continue;
    m.push([
      ms.missionId,
      ms.state,
      ms.objectives.map((o) => o.current),
      ms.contributedActions,
      ms.contributorsCount,
      ms.claimedAtMs,
    ]);
  }

  const c: CompactContractWireTuple[] = [];
  for (const ctr of summary.contracts) {
    if (
      ctr.state === 'AVAILABLE' &&
      ctr.current === 0 &&
      ctr.contributedActions === 0
    ) {
      continue;
    }
    c.push([
      ctr.contractId,
      ctr.cycleId,
      ctr.state,
      ctr.current,
      ctr.contributedActions,
    ]);
  }

  return {
    playerId: summary.playerId,
    sessionId: summary.sessionId,
    name: summary.name,
    reputation: summary.reputation,
    stationXp: summary.stationXp,
    completedMissionsCount: summary.completedMissionsCount,
    completedOperationsCount: summary.completedOperationsCount,
    completedContractsCount: summary.completedContractsCount,
    trackedMissionId: summary.trackedMissionId,
    unlockedCosmetics: summary.unlockedCosmetics,
    unlockedBadges: summary.unlockedBadges,
    unlockedTitles: summary.unlockedTitles,
    unlockedVisualDesigns: summary.unlockedVisualDesigns,
    unlockedProfiles: summary.unlockedProfiles,
    equippedCosmeticId: summary.equippedCosmeticId,
    equippedBadgeId: summary.equippedBadgeId,
    equippedTitleId: summary.equippedTitleId,
    equippedVisualDesignId: summary.equippedVisualDesignId,
    visitedRooms: summary.visitedRooms,
    m,
    c,
    history: summary.history,
  };
}

export function hydratePlayerProgressionFromWire(
  wire: CompactPlayerProgressionWire | PlayerProgressionSummarySnapshot,
  cycleInfo: ServerContractCycleInfo,
  emergencyActive: boolean
): PlayerProgressionSummarySnapshot {
  // Retrocompatibilidad si ya llega un snapshot completo sin compactar
  if ('missions' in wire && Array.isArray(wire.missions)) {
    return wire;
  }

  const compact = wire as CompactPlayerProgressionWire;
  const rankInfo = resolveAegisRankForReputation(compact.reputation);
  const rankIndex = rankInfo.currentRank.rankIndex;

  const missionMap = new Map<string, CompactMissionWireTuple>();
  if (Array.isArray(compact.m)) {
    for (const tuple of compact.m) {
      if (Array.isArray(tuple) && tuple.length >= 6 && typeof tuple[0] === 'string') {
        missionMap.set(tuple[0], tuple as unknown as CompactMissionWireTuple);
      }
    }
  }

  const missions: MissionRuntimeSnapshot[] = STATION_MISSION_CATALOG.map(
    (def) => {
      const tuple = missionMap.get(def.id);
      const isLocked = rankIndex < def.activationConditions.minRankIndex;
      const mState: MissionLifecycleState = tuple
        ? tuple[1]
        : isLocked
          ? 'LOCKED'
          : 'AVAILABLE';
      const currents = tuple ? tuple[2] : [];
      const objectives: ObjectiveProgressSnapshot[] = def.objectives.map(
        (spec, idx) => {
          const cur =
            mState === 'CLAIMED'
              ? spec.targetCount
              : Math.min(spec.targetCount, Math.max(0, currents[idx] ?? 0));
          return {
            id: spec.id,
            description: spec.description,
            current: cur,
            target: spec.targetCount,
            completed: mState === 'CLAIMED' ? true : cur >= spec.targetCount,
          };
        }
      );
      const totalPct = objectives.reduce(
        (acc, o) => acc + Math.min(1, o.current / Math.max(1, o.target)),
        0
      );
      return {
        missionId: def.id,
        state: mState,
        objectives,
        progressPct: Math.round(
          (totalPct / Math.max(1, objectives.length)) * 100
        ),
        tracked: compact.trackedMissionId === def.id,
        contributedActions: tuple ? tuple[3] : 0,
        contributorsCount: tuple ? tuple[4] : 0,
        claimedAtMs: tuple ? tuple[5] : 0,
      };
    }
  );

  const contractMap = new Map<string, CompactContractWireTuple>();
  if (Array.isArray(compact.c)) {
    for (const tuple of compact.c) {
      if (Array.isArray(tuple) && tuple.length >= 5 && typeof tuple[0] === 'string') {
        contractMap.set(tuple[0], tuple as unknown as CompactContractWireTuple);
      }
    }
  }

  const activeTemplates = selectActiveContractsForCycle(
    cycleInfo,
    emergencyActive
  );
  const contracts: ContractRuntimeSnapshot[] = activeTemplates.map((tpl) => {
    const tuple = contractMap.get(tpl.id);
    const defaultCycleId =
      tpl.kind === 'DAILY'
        ? cycleInfo.dailyCycleId
        : tpl.kind === 'WEEKLY'
          ? cycleInfo.weeklyCycleId
          : tpl.kind === 'EMERGENCY'
            ? `EMERG-${cycleInfo.dailyCycleId}`
            : `COOP-${cycleInfo.dailyCycleId}`;
    const cState: ContractRuntimeSnapshot['state'] = tuple
      ? tuple[2]
      : tpl.kind === 'COOPERATIVE'
        ? 'ACTIVE'
        : 'AVAILABLE';
    const current =
      cState === 'CLAIMED'
        ? tpl.objective.targetCount
        : tuple
          ? Math.min(tpl.objective.targetCount, Math.max(0, tuple[3]))
          : 0;
    return {
      contractId: tpl.id,
      cycleId: tuple ? tuple[1] : defaultCycleId,
      kind: tpl.kind,
      name: tpl.name,
      description: tpl.description,
      facilityId: tpl.facilityId,
      state: cState,
      current,
      target: tpl.objective.targetCount,
      rewards: tpl.rewards,
      resetsInMs:
        tpl.kind === 'WEEKLY'
          ? cycleInfo.weeklyResetsInMs
          : cycleInfo.dailyResetsInMs,
      contributedActions: tuple ? tuple[4] : 0,
    };
  });

  return {
    playerId: wire.playerId,
    sessionId: wire.sessionId,
    name: wire.name,
    reputation: wire.reputation,
    stationXp: wire.stationXp,
    rankIndex: rankInfo.currentRank.rankIndex,
    rankId: rankInfo.currentRank.id,
    rankName: rankInfo.currentRank.name,
    nextRankName: rankInfo.nextRank?.name ?? null,
    rankProgressPct: rankInfo.progressPct,
    reputationToNext: rankInfo.reputationToNext,
    completedMissionsCount: wire.completedMissionsCount,
    completedOperationsCount: wire.completedOperationsCount,
    completedContractsCount: wire.completedContractsCount,
    trackedMissionId: wire.trackedMissionId,
    unlockedCosmetics: wire.unlockedCosmetics ?? [],
    unlockedBadges: wire.unlockedBadges ?? [],
    unlockedTitles: wire.unlockedTitles ?? [],
    unlockedVisualDesigns: wire.unlockedVisualDesigns ?? [],
    unlockedProfiles: wire.unlockedProfiles ?? [],
    equippedCosmeticId: wire.equippedCosmeticId ?? '',
    equippedBadgeId: wire.equippedBadgeId ?? '',
    equippedTitleId: wire.equippedTitleId ?? '',
    equippedVisualDesignId: wire.equippedVisualDesignId ?? '',
    visitedRooms: wire.visitedRooms ?? [],
    missions,
    contracts,
    history: wire.history ?? [],
  };
}

// ──────────────────────────────────────────────────────────────────────────────
// CONTRATO DE PERSISTENCIA LISTO PARA FIRESTORE (SIN SIMULAR CONEXIÓN)
// ──────────────────────────────────────────────────────────────────────────────

export type AegisPersistenceMode = 'SESSION_MEMORY_ONLY' | 'FIRESTORE_ACTIVE';

export interface AegisPlayerProgressionFirestoreDoc {
  readonly schemaVersion: 1;
  readonly playerId: string;
  readonly displayName: string;
  readonly updatedAtMs: number;
  readonly reputation: number;
  readonly stationXp: number;
  readonly rankId: AegisRankId;
  readonly claimedMissionIds: readonly string[];
  readonly claimedOperationInstanceIds: readonly string[];
  readonly claimedContractCycleKeys: readonly string[];
  readonly unlockedCosmetics: readonly string[];
  readonly unlockedBadges: readonly string[];
  readonly unlockedTitles: readonly string[];
  readonly unlockedVisualDesigns: readonly string[];
  readonly unlockedProfiles: readonly string[];
  readonly equippedCosmeticId: string;
  readonly equippedBadgeId: string;
  readonly equippedTitleId: string;
  readonly equippedVisualDesignId: string;
  readonly completedMissionsCount: number;
  readonly completedOperationsCount: number;
  readonly completedContractsCount: number;
  readonly history: readonly MissionHistoryEntry[];
}

export const AEGIS_PROGRESSION_PERSISTENCE_INFO = {
  mode: 'SESSION_MEMORY_ONLY' as AegisPersistenceMode,
  firestoreCollectionPath: 'aegis_hex_pilot_progression',
  note:
    'Progreso autoritativo mantenido en memoria de servidor durante la sesión (resiste reconexiones en sala). Persistencia permanente entre sesiones en Firebase/Firestore preparada por esquema y pendiente de configuración de credenciales del proyecto.',
} as const;

export const FACILITY_LABELS_ES: Readonly<Record<StationFacilityId, string>> = {
  HANGAR: 'Hangar',
  OPERATIONS: 'Centro de Operaciones',
  REACTOR: 'Reactor',
  ARSENAL: 'Arsenal',
  INFIRMARY: 'Enfermería',
  WORKSHOP: 'Taller',
  LABORATORY: 'Laboratorio',
  COMMUNICATIONS: 'Comunicaciones',
  SECURITY: 'Seguridad',
};

export const MISSION_CATEGORY_LABELS_ES: Readonly<
  Record<MissionCategory, string>
> = {
  INDIVIDUAL: 'Individual',
  COOPERATIVE: 'Cooperativa',
  SPECIAL: 'Especial',
};

export const MISSION_DIFFICULTY_LABELS_ES: Readonly<
  Record<MissionDifficulty, string>
> = {
  STANDARD: 'Estándar',
  TACTICAL: 'Táctica',
  VETERAN: 'Veterana',
  ELITE: 'Élite',
};
