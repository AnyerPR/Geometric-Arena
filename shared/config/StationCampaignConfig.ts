/**
 * CAMPAÑA ONLINE COOPERATIVA DE AEGIS-HEX — CONFIGURACIÓN COMPARTIDA POR FASES
 *
 * 100% libre de Phaser y código de navegador: fuente única de verdad para:
 *  - ServerCampaignSystem (autoridad Colyseus)
 *  - ServerGroundEnemySystem / ServerInvasionSystem (integración de objetivos, accesos y seguridad del Hangar)
 *  - OnlineArenaScene & CampaignHudOverlay (cliente Phaser / React)
 *
 * Diseñada de forma declarativa para añadir futuras fases de campaña sin rehacer el sistema.
 */

import { type GroundEnemyClassId } from './GroundEnemyConfig';
import { type AxisAlignedRect } from './SpaceStationConfig';
import { type EnemyArchetypeId } from '../types/SimulationTypes';

// ============================================================================
// TIPOS BASE DEL SISTEMA DE MISIONES POR FASES (EXTENSIBLE)
// ============================================================================

export type CampaignPhaseStatus = 'LOCKED' | 'ACTIVE' | 'COMPLETED';

export type CampaignPhaseId =
  | 'PHASE_1_HANGAR_KEY'
  | 'PHASE_2_LIBERATE_HANGAR'
  | 'PHASE_3_ACCESS_DEFENSE';

export type CampaignAccessPointKind =
  | 'SECURITY_DOOR'
  | 'HULL_BREACH'
  | 'INFILTRATION_DUCT';

export type CampaignAccessPointState =
  | 'INTACT'
  | 'DAMAGED'
  | 'BROKEN'
  | 'REPAIRING'
  | 'UPGRADED';

export interface CampaignObjectiveSpec {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly targetCount: number;
}

export interface CampaignRewardSpec {
  readonly xp: number;
  readonly parts: number;
  readonly modules: number;
  readonly reputation: number;
  readonly label: string;
}

export interface CampaignPhaseDefinition {
  readonly id: CampaignPhaseId;
  readonly order: number;
  readonly name: string;
  readonly shortTitle: string;
  readonly description: string;
  readonly requiredObjectives: readonly CampaignObjectiveSpec[];
  readonly completionCondition: string;
  readonly rewards: CampaignRewardSpec;
  readonly nextPhaseId: CampaignPhaseId | null;
}

export interface CampaignPhaseSnapshot {
  readonly id: CampaignPhaseId;
  readonly order: number;
  readonly name: string;
  readonly shortTitle: string;
  readonly description: string;
  readonly status: CampaignPhaseStatus;
  readonly objectiveTitle: string;
  readonly progressCurrent: number;
  readonly progressTarget: number;
  readonly completedAtMs: number;
  readonly rewardLabel: string;
}

export interface CampaignKeyItemSnapshot {
  readonly id: 'KEY_HANGAR_MAIN';
  readonly name: string;
  readonly granted: boolean;
  readonly grantedAtMs: number;
  readonly grantedBySessionId: string;
  readonly unlockedDoorIds: readonly string[];
}

export interface CampaignAccessPointSpec {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly kind: CampaignAccessPointKind;
  readonly sectorLabel: string;
  readonly x: number;
  readonly y: number;
  readonly interactRadiusPx: number;
  readonly baseMaxIntegrity: number;
  readonly upgradeIntegrityBonus: number;
  readonly maxUpgradeLevel: number;
  readonly repairDurationMs: number;
  readonly repairPartsCost: number;
  readonly repairModulesCost: number;
  readonly upgradePartsCost: number;
  readonly upgradeModulesCost: number;
  /** Si es puerta de seguridad interior, ID exacto en STATION_INTERIOR_DOORS. */
  readonly doorId?: string;
  /** Si es brecha o conducto del casco, punto de infiltración vinculado y apertura física real. */
  readonly breachPointId?: string;
  readonly hullOpeningRect?: AxisAlignedRect;
  readonly exteriorApproachX: number;
  readonly exteriorApproachY: number;
  readonly interiorEntryX: number;
  readonly interiorEntryY: number;
  readonly entryAngleRad: number;
  readonly patrolRoute: ReadonlyArray<{ readonly x: number; readonly y: number }>;
}

export const CAMPAIGN_ACCESS_MIN_LEVEL = 1;
export const CAMPAIGN_ACCESS_MAX_LEVEL = 50;

export interface CampaignAccessPointLevelStats {
  readonly level: number;
  readonly maxLevel: number;
  readonly upgradeLevel: number;
  readonly maxUpgradeLevel: number;
  readonly maxIntegrity: number;
  readonly damageResistancePct: number;
  readonly containmentRating: number;
  readonly repairPartsCost: number;
  readonly repairModulesCost: number;
  readonly upgradePartsCost: number;
  readonly upgradeModulesCost: number;
}

/**
 * Calcula de forma determinista la durabilidad, resistencia, capacidad de contención
 * y costes de reparación/mejora de un acceso de la estación para cualquier nivel 1..50.
 */
export function computeAccessPointStatsForLevel(
  spec: CampaignAccessPointSpec,
  rawLevel: number
): CampaignAccessPointLevelStats {
  const level = Math.max(
    CAMPAIGN_ACCESS_MIN_LEVEL,
    Math.min(CAMPAIGN_ACCESS_MAX_LEVEL, Math.floor(rawLevel))
  );
  const upgradeSteps = level - CAMPAIGN_ACCESS_MIN_LEVEL;
  const maxUpgradeSteps = CAMPAIGN_ACCESS_MAX_LEVEL - CAMPAIGN_ACCESS_MIN_LEVEL;
  const perLevelHpBonus = Math.max(40, Math.round(spec.upgradeIntegrityBonus * 0.6));
  const maxIntegrity = Math.round(spec.baseMaxIntegrity + upgradeSteps * perLevelHpBonus);
  const damageResistancePct =
    upgradeSteps === 0
      ? 0
      : Math.min(78, Math.round((upgradeSteps / maxUpgradeSteps) * 78 * 10) / 10);
  const containmentRating =
    Math.round((1 + (upgradeSteps / maxUpgradeSteps) * 3.5) * 100) / 100;
  const repairPartsCost = Math.round(spec.repairPartsCost + upgradeSteps * 1.5);
  const repairModulesCost = Math.round(spec.repairModulesCost + upgradeSteps * 1.0);
  const atMaxLevel = level >= CAMPAIGN_ACCESS_MAX_LEVEL;
  const upgradePartsCost = atMaxLevel
    ? 0
    : Math.round(spec.upgradePartsCost + upgradeSteps * 6);
  const upgradeModulesCost = atMaxLevel
    ? 0
    : Math.round(spec.upgradeModulesCost + upgradeSteps * 4);

  return {
    level,
    maxLevel: CAMPAIGN_ACCESS_MAX_LEVEL,
    upgradeLevel: upgradeSteps,
    maxUpgradeLevel: maxUpgradeSteps,
    maxIntegrity,
    damageResistancePct,
    containmentRating,
    repairPartsCost,
    repairModulesCost,
    upgradePartsCost,
    upgradeModulesCost,
  };
}

export interface CampaignAccessPointSnapshot {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly kind: CampaignAccessPointKind;
  readonly sectorLabel: string;
  readonly state: CampaignAccessPointState;
  readonly level: number;
  readonly maxLevel: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly integrity: number;
  readonly maxIntegrity: number;
  readonly integrityPct: number;
  readonly upgradeLevel: number;
  readonly maxUpgradeLevel: number;
  readonly damageResistancePct: number;
  readonly containmentRating: number;
  readonly isLocked: boolean;
  readonly allowsEnemyEntry: boolean;
  readonly entryGeometry: AxisAlignedRect;
  readonly repairProgressPct: number;
  readonly underAttack: boolean;
  readonly lastAttackedAtMs: number;
  readonly attackerCount: number;
  readonly x: number;
  readonly y: number;
  readonly repairPartsCost: number;
  readonly repairModulesCost: number;
  readonly upgradePartsCost: number;
  readonly upgradeModulesCost: number;
}

export interface CampaignBannerSnapshot {
  readonly seq: number;
  readonly kind: 'KEY_OBTAINED' | 'PHASE_COMPLETED' | 'ACCESS_ALERT' | 'PHASE_STARTED';
  readonly kicker: string;
  readonly title: string;
  readonly subtitle: string;
  readonly rewardText?: string;
  readonly createdAtMs: number;
}

export type CampaignDropshipState =
  | 'APPROACHING'
  | 'POSITIONING'
  | 'OPENING_HATCH'
  | 'DEPLOYING'
  | 'RETREATING'
  | 'DESTROYED';

export interface CampaignDropshipSnapshot {
  readonly id: string;
  readonly enemyId: string;
  readonly name: string;
  readonly targetAccessPointId: string;
  readonly targetAccessCode: string;
  readonly state: CampaignDropshipState;
  readonly x: number;
  readonly y: number;
  readonly hullRotation: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly hatchOpenProgress: number;
  readonly troopsTotal: number;
  readonly troopsDeployed: number;
  readonly linkedEnemyIds: readonly string[];
  readonly destroyedBeforeDisembark: boolean;
  readonly dockX: number;
  readonly dockY: number;
}

export interface CampaignHudStateSnapshot {
  readonly active: boolean;
  readonly campaignId: string;
  readonly currentPhaseId: CampaignPhaseId;
  readonly currentPhaseOrder: number;
  readonly keyMissionCompleted: boolean;
  readonly hangarCleared: boolean;
  readonly hangarRespawnDisabled: boolean;
  readonly hangarKeyGranted: boolean;
  readonly hangarDoorUnlocked: boolean;
  readonly hangarLiberated: boolean;
  readonly phaseProgressCurrent: number;
  readonly phaseProgressTarget: number;
  readonly phases: readonly CampaignPhaseSnapshot[];
  readonly accessPoints: readonly CampaignAccessPointSnapshot[];
  readonly dropships: readonly CampaignDropshipSnapshot[];
  readonly lastBanner: CampaignBannerSnapshot | null;
}

// ============================================================================
// CONSTANTES DE CAMPAÑA — ACTO I: LIBERACIÓN DEL HANGAR
// ============================================================================

export const CAMPAIGN_ID_ACT_1 = 'AEGIS_CAMPAIGN_ACT_1';

export const CAMPAIGN_HANGAR_KEY_ID = 'KEY_HANGAR_MAIN' as const;
export const CAMPAIGN_HANGAR_KEY_NAME = 'Llave de acceso al hangar';

/** Puerta principal de acceso desde la Avenida Central-Sur hacia el Hangar Principal. */
export const CAMPAIGN_PRIMARY_HANGAR_DOOR_ID = 'D-HAN-C';

/** Todas las puertas interiores que conectan con HANGAR_MAIN y permanecen selladas sin la llave. */
export const CAMPAIGN_HANGAR_DOOR_IDS: readonly string[] = [
  'D-HAN-C',
  'D-ARS-S',
  'D-TAL-S',
  'D-HAN-O',
  'D-HAN-E',
];

export const CAMPAIGN_PHASE_1_REQUIRED_KILLS = 3;

/**
 * 8 puntos de aparición iniciales en el ESPACIO EXTERIOR cerca de Aegis-Hex (al sur del
 * Escudo Magnético Sur, Y: 4520..4700, X: 2860..3540), orientados al norte (-PI/2) hacia la estación.
 * Todos los jugadores comienzan pilotando su propia nave en estas coordenadas exteriores.
 */
export const CAMPAIGN_EXTERIOR_SHIP_SPAWN_POINTS: ReadonlyArray<{
  readonly x: number;
  readonly y: number;
  readonly angleRad: number;
}> = [
  { x: 3200, y: 4540, angleRad: -Math.PI / 2 },
  { x: 3040, y: 4560, angleRad: -Math.PI / 2 },
  { x: 3360, y: 4560, angleRad: -Math.PI / 2 },
  { x: 2880, y: 4610, angleRad: -Math.PI / 2 },
  { x: 3520, y: 4610, angleRad: -Math.PI / 2 },
  { x: 3200, y: 4690, angleRad: -Math.PI / 2 },
  { x: 3020, y: 4700, angleRad: -Math.PI / 2 },
  { x: 3380, y: 4700, angleRad: -Math.PI / 2 },
];

export function getCampaignExteriorShipSpawn(slotIndex: number): {
  x: number;
  y: number;
  initialAngle: number;
} {
  const safeIdx =
    ((Math.floor(slotIndex) % CAMPAIGN_EXTERIOR_SHIP_SPAWN_POINTS.length) +
      CAMPAIGN_EXTERIOR_SHIP_SPAWN_POINTS.length) %
    CAMPAIGN_EXTERIOR_SHIP_SPAWN_POINTS.length;
  const pt = CAMPAIGN_EXTERIOR_SHIP_SPAWN_POINTS[safeIdx];
  return { x: pt.x, y: pt.y, initialAngle: pt.angleRad };
}

/**
 * Especificación de los 3 enemigos espaciales de Fase 1 en el espacio exterior frente a Aegis-Hex.
 */
export interface CampaignSpaceEnemySpawnSpec {
  readonly id: string;
  readonly archetypeId: EnemyArchetypeId;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly initialAngle: number;
}

export const CAMPAIGN_PHASE_1_SPACE_ENEMY_SPECS: readonly CampaignSpaceEnemySpawnSpec[] = [
  {
    id: 'CAMP-P1-SPACE-1',
    archetypeId: 'SENTINEL_SCOUT',
    name: 'Centinela de Bloqueo Sur-Oeste',
    x: 2820,
    y: 4920,
    initialAngle: -Math.PI / 2,
  },
  {
    id: 'CAMP-P1-SPACE-2',
    archetypeId: 'VANGUARD_STRIKER',
    name: 'Asaltante de Bloqueo Central',
    x: 3200,
    y: 5040,
    initialAngle: -Math.PI / 2,
  },
  {
    id: 'CAMP-P1-SPACE-3',
    archetypeId: 'INTERCEPTOR_VELOZ',
    name: 'Interceptor de Bloqueo Sur-Este',
    x: 3580,
    y: 4920,
    initialAngle: -Math.PI / 2,
  },
];

/**
 * Puntos de referencia interiores fuera del Hangar (conservados por compatibilidad de rutas).
 */
export const CAMPAIGN_OUTSIDE_HANGAR_SPAWN_POINTS: ReadonlyArray<{
  readonly x: number;
  readonly y: number;
  readonly angleRad: number;
}> = [
  { x: 3200, y: 3210, angleRad: Math.PI / 2 },
  { x: 3110, y: 3210, angleRad: Math.PI / 2 },
  { x: 3290, y: 3210, angleRad: Math.PI / 2 },
  { x: 3200, y: 3295, angleRad: Math.PI / 2 },
  { x: 3030, y: 3250, angleRad: 0 },
  { x: 3370, y: 3250, angleRad: Math.PI },
  { x: 3110, y: 3295, angleRad: Math.PI / 2 },
  { x: 3290, y: 3295, angleRad: Math.PI / 2 },
];

export function getCampaignOutsideHangarSpawn(slotIndex: number): {
  x: number;
  y: number;
  initialAngle: number;
} {
  const safeIdx =
    ((Math.floor(slotIndex) % CAMPAIGN_OUTSIDE_HANGAR_SPAWN_POINTS.length) +
      CAMPAIGN_OUTSIDE_HANGAR_SPAWN_POINTS.length) %
    CAMPAIGN_OUTSIDE_HANGAR_SPAWN_POINTS.length;
  const pt = CAMPAIGN_OUTSIDE_HANGAR_SPAWN_POINTS[safeIdx];
  return { x: pt.x, y: pt.y, initialAngle: pt.angleRad };
}

/**
 * Patrulla inicial desplegada en pasillos interiores fuera del Hangar al iniciar la Fase 1,
 * garantizando objetivos terrestres accesibles para conseguir las 3 bajas válidas de la llave.
 */
export interface CampaignEnemySpawnSpec {
  readonly id: string;
  readonly classId: GroundEnemyClassId;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly facingAngleRad: number;
  readonly patrolWaypoints: ReadonlyArray<{ readonly x: number; readonly y: number }>;
}

export const CAMPAIGN_PHASE_1_PATROL_SPECS: readonly CampaignEnemySpawnSpec[] = [
  {
    id: 'CAMP-P1-GUARD-W',
    classId: 'RIFLEMAN',
    name: 'Centinela de Bloqueo Oeste',
    x: 2815,
    y: 2860,
    facingAngleRad: Math.PI / 2,
    patrolWaypoints: [
      { x: 2815, y: 2860 },
      { x: 2815, y: 3040 },
      { x: 2815, y: 2660 },
    ],
  },
  {
    id: 'CAMP-P1-GUARD-E',
    classId: 'ASSAULTER',
    name: 'Explorador de Bloqueo Este',
    x: 3585,
    y: 2860,
    facingAngleRad: Math.PI / 2,
    patrolWaypoints: [
      { x: 3585, y: 2860 },
      { x: 3585, y: 3040 },
      { x: 3585, y: 2660 },
    ],
  },
];

/**
 * Fuerza finita y controlada de intrusos dentro de HANGAR_MAIN para la Fase 2 ("Liberar el Hangar").
 * Posiciones 100% válidas en pasarela peatonal y flancos del Hangar, sin reaparición infinita.
 */
export const CAMPAIGN_HANGAR_INTRUDER_SPECS: readonly CampaignEnemySpawnSpec[] = [
  {
    id: 'CAMP-HAN-1',
    classId: 'ASSAULTER',
    name: 'Incursor del Hangar Alfa',
    x: 2830,
    y: 3828,
    facingAngleRad: -Math.PI / 2,
    patrolWaypoints: [
      { x: 2830, y: 3828 },
      { x: 3020, y: 3828 },
      { x: 2690, y: 3835 },
    ],
  },
  {
    id: 'CAMP-HAN-2',
    classId: 'RIFLEMAN',
    name: 'Tirador de Compuerta Sur',
    x: 3200,
    y: 3845,
    facingAngleRad: -Math.PI / 2,
    patrolWaypoints: [
      { x: 3200, y: 3845 },
      { x: 3080, y: 3845 },
      { x: 3320, y: 3845 },
    ],
  },
  {
    id: 'CAMP-HAN-3',
    classId: 'SHOTGUNNER',
    name: 'Escopetero de Bahía Este',
    x: 3570,
    y: 3828,
    facingAngleRad: -Math.PI / 2,
    patrolWaypoints: [
      { x: 3570, y: 3828 },
      { x: 3380, y: 3828 },
      { x: 3710, y: 3835 },
    ],
  },
  {
    id: 'CAMP-HAN-4',
    classId: 'HEAVY',
    name: 'Acorazado Ocupante del Hangar',
    x: 3200,
    y: 3985,
    facingAngleRad: -Math.PI / 2,
    patrolWaypoints: [
      { x: 3200, y: 3985 },
      { x: 3090, y: 3985 },
      { x: 3310, y: 3985 },
    ],
  },
  {
    id: 'CAMP-HAN-5',
    classId: 'SUPPORT_ENGINEER',
    name: 'Ingeniero Hostil del Hangar',
    x: 2960,
    y: 3965,
    facingAngleRad: -Math.PI / 2,
    patrolWaypoints: [
      { x: 2960, y: 3965 },
      { x: 3060, y: 3930 },
      { x: 2880, y: 3930 },
    ],
  },
];

// ============================================================================
// CATÁLOGO DECLARATIVO DE FASES DE CAMPAÑA
// ============================================================================

export const CAMPAIGN_PHASE_DEFINITIONS: readonly CampaignPhaseDefinition[] = [
  {
    id: 'PHASE_1_HANGAR_KEY',
    order: 1,
    name: 'Acceso al Hangar',
    shortTitle: 'Fase 1 · Llave del Hangar',
    description:
      'El Escudo Magnético del Hangar está sellado. Derrota a 3 enemigos en el espacio exterior con tu nave para obtener la llave de acceso.',
    requiredObjectives: [
      {
        id: 'OBJ_DEFEAT_3_SPACE_ENEMIES',
        title: 'Consigue la llave del hangar',
        description:
          'Derrota a 3 enemigos en el espacio exterior pilotando tu nave para desbloquear el Hangar.',
        targetCount: CAMPAIGN_PHASE_1_REQUIRED_KILLS,
      },
    ],
    completionCondition: '3 bajas espaciales válidas confirmadas por el servidor.',
    rewards: {
      xp: 90,
      parts: 20,
      modules: 12,
      reputation: 35,
      label: '+90 XP · +20 Pzs · +12 Mód · Llave del Hangar',
    },
    nextPhaseId: 'PHASE_2_LIBERATE_HANGAR',
  },
  {
    id: 'PHASE_2_LIBERATE_HANGAR',
    order: 2,
    name: 'Liberar el Hangar',
    shortTitle: 'Fase 2 · Liberar el Hangar',
    description:
      'Entra al Hangar Principal con tu nave, desembarca en tu bahía [F] y elimina a los 5 invasores que ocupan el interior.',
    requiredObjectives: [
      {
        id: 'OBJ_ELIMINATE_HANGAR_INTRUDERS',
        title: 'Entra al Hangar y elimina a los 5 invasores',
        description:
          'Atraviesa el Escudo Sur con tu nave, desembarca a pie y neutraliza a los 5 invasores del Hangar.',
        targetCount: CAMPAIGN_HANGAR_INTRUDER_SPECS.length,
      },
    ],
    completionCondition:
      'Todos los 5 invasores del Hangar eliminados y verificados por el servidor.',
    rewards: {
      xp: 180,
      parts: 45,
      modules: 28,
      reputation: 75,
      label: '+180 XP · +45 Pzs · +28 Mód · Hangar Asegurado',
    },
    nextPhaseId: 'PHASE_3_ACCESS_DEFENSE',
  },
  {
    id: 'PHASE_3_ACCESS_DEFENSE',
    order: 3,
    name: 'Defensa de Aegis-Hex',
    shortTitle: 'Fase 3 · Naves de Asalto y Accesos',
    description:
      'Naves de transporte enemigas llegan desde el espacio exterior hacia las aberturas de Aegis-Hex. Destrúyelas antes del desembarque y repara o mejora los accesos.',
    requiredObjectives: [
      {
        id: 'OBJ_SECURE_ACCESS_POINTS',
        title: 'Intercepta naves de asalto y defiende los accesos',
        description:
          'Destruye las naves enemigas antes de que desembarquen tropas y refuerza las brechas, conductos y puertas.',
        targetCount: 6,
      },
    ],
    completionCondition:
      'Defensa cooperativa activa contra naves de desembarque enemigas y protección de accesos.',
    rewards: {
      xp: 240,
      parts: 60,
      modules: 40,
      reputation: 110,
      label: '+240 XP · +60 Pzs · +40 Mód · Perímetro Fortificado',
    },
    nextPhaseId: null,
  },
];

export const CAMPAIGN_PHASE_BY_ID: Readonly<
  Record<CampaignPhaseId, CampaignPhaseDefinition>
> = CAMPAIGN_PHASE_DEFINITIONS.reduce(
  (acc, def) => {
    acc[def.id] = def;
    return acc;
  },
  {} as Record<CampaignPhaseId, CampaignPhaseDefinition>
);

// ============================================================================
// FASE 3 — CATÁLOGO DE PUNTOS DE ACCESO E INFILTRACIÓN (6 PUNTOS REALES)
// ============================================================================

export const CAMPAIGN_ACCESS_POINTS: readonly CampaignAccessPointSpec[] = [
  {
    id: 'AP-SEC-WEST',
    code: 'SEC-O',
    name: 'Puerta de Seguridad Oeste',
    kind: 'SECURITY_DOOR',
    sectorLabel: 'Seguridad · Perímetro Oeste',
    x: 2220,
    y: 2960,
    interactRadiusPx: 145,
    baseMaxIntegrity: 240,
    upgradeIntegrityBonus: 110,
    maxUpgradeLevel: CAMPAIGN_ACCESS_MAX_LEVEL,
    repairDurationMs: 2200,
    repairPartsCost: 12,
    repairModulesCost: 6,
    upgradePartsCost: 22,
    upgradeModulesCost: 14,
    doorId: 'D-SEG-O',
    exteriorApproachX: 2150,
    exteriorApproachY: 2960,
    interiorEntryX: 2285,
    interiorEntryY: 2960,
    entryAngleRad: 0,
    patrolRoute: [
      { x: 2480, y: 2960 },
      { x: 2480, y: 3260 },
      { x: 2815, y: 3220 },
    ],
  },
  {
    id: 'AP-SEC-EAST',
    code: 'SEC-E',
    name: 'Puerta de Seguridad Este',
    kind: 'SECURITY_DOOR',
    sectorLabel: 'Enfermería · Perímetro Este',
    x: 4180,
    y: 2960,
    interactRadiusPx: 145,
    baseMaxIntegrity: 240,
    upgradeIntegrityBonus: 110,
    maxUpgradeLevel: CAMPAIGN_ACCESS_MAX_LEVEL,
    repairDurationMs: 2200,
    repairPartsCost: 12,
    repairModulesCost: 6,
    upgradePartsCost: 22,
    upgradeModulesCost: 14,
    doorId: 'D-ENF-E',
    exteriorApproachX: 4250,
    exteriorApproachY: 2960,
    interiorEntryX: 4115,
    interiorEntryY: 2960,
    entryAngleRad: Math.PI,
    patrolRoute: [
      { x: 3920, y: 2960 },
      { x: 3920, y: 3260 },
      { x: 3585, y: 3220 },
    ],
  },
  {
    id: 'AP-BREACH-NW',
    code: 'BR-NO',
    name: 'Brecha del Casco Noroeste',
    kind: 'HULL_BREACH',
    sectorLabel: 'Mamparo EXP-NO · Casco Oeste',
    x: 2024,
    y: 2180,
    interactRadiusPx: 165,
    baseMaxIntegrity: 260,
    upgradeIntegrityBonus: 120,
    maxUpgradeLevel: CAMPAIGN_ACCESS_MAX_LEVEL,
    repairDurationMs: 2400,
    repairPartsCost: 14,
    repairModulesCost: 8,
    upgradePartsCost: 26,
    upgradeModulesCost: 16,
    breachPointId: 'BREACH-EXP-NO',
    hullOpeningRect: { minX: 1964, maxX: 2060, minY: 2134, maxY: 2226 },
    exteriorApproachX: 1935,
    exteriorApproachY: 2180,
    interiorEntryX: 2125,
    interiorEntryY: 2180,
    entryAngleRad: 0,
    patrolRoute: [
      { x: 2125, y: 2180 },
      { x: 2815, y: 2180 },
      { x: 2815, y: 2680 },
      { x: 2815, y: 3140 },
    ],
  },
  {
    id: 'AP-BREACH-NE',
    code: 'BR-NE',
    name: 'Brecha del Casco Noreste',
    kind: 'HULL_BREACH',
    sectorLabel: 'Mamparo EXP-NE · Casco Este',
    x: 4376,
    y: 2180,
    interactRadiusPx: 165,
    baseMaxIntegrity: 260,
    upgradeIntegrityBonus: 120,
    maxUpgradeLevel: CAMPAIGN_ACCESS_MAX_LEVEL,
    repairDurationMs: 2400,
    repairPartsCost: 14,
    repairModulesCost: 8,
    upgradePartsCost: 26,
    upgradeModulesCost: 16,
    breachPointId: 'BREACH-EXP-NE',
    hullOpeningRect: { minX: 4340, maxX: 4436, minY: 2134, maxY: 2226 },
    exteriorApproachX: 4465,
    exteriorApproachY: 2180,
    interiorEntryX: 4275,
    interiorEntryY: 2180,
    entryAngleRad: Math.PI,
    patrolRoute: [
      { x: 4275, y: 2180 },
      { x: 3585, y: 2180 },
      { x: 3585, y: 2680 },
      { x: 3585, y: 3140 },
    ],
  },
  {
    id: 'AP-DUCT-NW',
    code: 'CD-NO',
    name: 'Conducto de Infiltración Norte-Oeste',
    kind: 'INFILTRATION_DUCT',
    sectorLabel: 'Comunicaciones · Casco Norte',
    x: 2770,
    y: 2112,
    interactRadiusPx: 165,
    baseMaxIntegrity: 220,
    upgradeIntegrityBonus: 100,
    maxUpgradeLevel: CAMPAIGN_ACCESS_MAX_LEVEL,
    repairDurationMs: 2000,
    repairPartsCost: 10,
    repairModulesCost: 6,
    upgradePartsCost: 20,
    upgradeModulesCost: 12,
    breachPointId: 'BREACH-COM-NW',
    hullOpeningRect: { minX: 2724, maxX: 2816, minY: 2064, maxY: 2160 },
    exteriorApproachX: 2770,
    exteriorApproachY: 2030,
    interiorEntryX: 2770,
    interiorEntryY: 2195,
    entryAngleRad: Math.PI / 2,
    patrolRoute: [
      { x: 2815, y: 2240 },
      { x: 2815, y: 2640 },
      { x: 2815, y: 3120 },
    ],
  },
  {
    id: 'AP-DUCT-NE',
    code: 'CD-NE',
    name: 'Conducto de Infiltración Norte-Este',
    kind: 'INFILTRATION_DUCT',
    sectorLabel: 'Comunicaciones · Casco Norte',
    x: 3630,
    y: 2112,
    interactRadiusPx: 165,
    baseMaxIntegrity: 220,
    upgradeIntegrityBonus: 100,
    maxUpgradeLevel: CAMPAIGN_ACCESS_MAX_LEVEL,
    repairDurationMs: 2000,
    repairPartsCost: 10,
    repairModulesCost: 6,
    upgradePartsCost: 20,
    upgradeModulesCost: 12,
    breachPointId: 'BREACH-COM-NE',
    hullOpeningRect: { minX: 3584, maxX: 3676, minY: 2064, maxY: 2160 },
    exteriorApproachX: 3630,
    exteriorApproachY: 2030,
    interiorEntryX: 3630,
    interiorEntryY: 2195,
    entryAngleRad: Math.PI / 2,
    patrolRoute: [
      { x: 3585, y: 2240 },
      { x: 3585, y: 2640 },
      { x: 3585, y: 3120 },
    ],
  },
];

export const CAMPAIGN_ACCESS_POINT_BY_ID: Readonly<
  Record<string, CampaignAccessPointSpec>
> = CAMPAIGN_ACCESS_POINTS.reduce(
  (acc, ap) => {
    acc[ap.id] = ap;
    return acc;
  },
  {} as Record<string, CampaignAccessPointSpec>
);

export const CAMPAIGN_ACCESS_STATE_LABELS: Readonly<
  Record<CampaignAccessPointState, string>
> = {
  INTACT: 'INTACTO',
  DAMAGED: 'DAÑADO',
  BROKEN: 'ROTO',
  REPAIRING: 'EN REPARACIÓN',
  UPGRADED: 'MEJORADO',
};

export const CAMPAIGN_ACCESS_KIND_LABELS: Readonly<
  Record<CampaignAccessPointKind, string>
> = {
  SECURITY_DOOR: 'Puerta de Seguridad',
  HULL_BREACH: 'Brecha del Casco',
  INFILTRATION_DUCT: 'Conducto de Infiltración',
};

export function safeParseCampaignJson<T>(raw: string | undefined, fallback: T): T {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

// ============================================================================
// FASE 3 — NAVES ENEMIGAS DE TRANSPORTE / DESEMBARQUE DESDE EL ESPACIO EXTERIOR
// ============================================================================

export interface CampaignDropshipRouteSpec {
  readonly accessPointId: string;
  readonly spawnX: number;
  readonly spawnY: number;
  readonly dockX: number;
  readonly dockY: number;
  readonly dockAngleRad: number;
  readonly retreatX: number;
  readonly retreatY: number;
  readonly deployX: number;
  readonly deployY: number;
  readonly squadClasses: readonly GroundEnemyClassId[];
}

export const CAMPAIGN_DROPSHIP_CONFIG = {
  maxConcurrentDropships: 2,
  firstWaveDelayMs: 2500,
  waveIntervalMs: 22000,
  approachSpeedPxPerSec: 175,
  retreatSpeedPxPerSec: 230,
  positioningDurationMs: 1400,
  hatchOpenDurationMs: 1800,
  deployIntervalMs: 950,
  hatchCloseDurationMs: 700,
  destroyedRetentionMs: 5000,
  baseHp: 210,
  hullRadiusPx: 44,
} as const;

export const CAMPAIGN_DROPSHIP_ROUTES: readonly CampaignDropshipRouteSpec[] = [
  {
    accessPointId: 'AP-BREACH-NW',
    spawnX: 1120,
    spawnY: 2180,
    dockX: 1790,
    dockY: 2180,
    dockAngleRad: 0,
    retreatX: 920,
    retreatY: 2180,
    deployX: 1885,
    deployY: 2180,
    squadClasses: ['ASSAULTER', 'RIFLEMAN', 'HEAVY'],
  },
  {
    accessPointId: 'AP-BREACH-NE',
    spawnX: 5280,
    spawnY: 2180,
    dockX: 4610,
    dockY: 2180,
    dockAngleRad: Math.PI,
    retreatX: 5480,
    retreatY: 2180,
    deployX: 4515,
    deployY: 2180,
    squadClasses: ['SHOTGUNNER', 'ASSAULTER', 'RIFLEMAN'],
  },
  {
    accessPointId: 'AP-DUCT-NW',
    spawnX: 2770,
    spawnY: 1220,
    dockX: 2770,
    dockY: 1890,
    dockAngleRad: Math.PI / 2,
    retreatX: 2770,
    retreatY: 1020,
    deployX: 2770,
    deployY: 1990,
    squadClasses: ['ASSAULTER', 'RIFLEMAN'],
  },
  {
    accessPointId: 'AP-DUCT-NE',
    spawnX: 3630,
    spawnY: 1220,
    dockX: 3630,
    dockY: 1890,
    dockAngleRad: Math.PI / 2,
    retreatX: 3630,
    retreatY: 1020,
    deployX: 3630,
    deployY: 1990,
    squadClasses: ['SHOTGUNNER', 'SUPPORT_ENGINEER'],
  },
];

export const INITIAL_CAMPAIGN_HUD_STATE: CampaignHudStateSnapshot = {
  active: false,
  campaignId: CAMPAIGN_ID_ACT_1,
  currentPhaseId: 'PHASE_1_HANGAR_KEY',
  currentPhaseOrder: 1,
  keyMissionCompleted: false,
  hangarCleared: false,
  hangarRespawnDisabled: false,
  hangarKeyGranted: false,
  hangarDoorUnlocked: false,
  hangarLiberated: false,
  phaseProgressCurrent: 0,
  phaseProgressTarget: CAMPAIGN_PHASE_1_REQUIRED_KILLS,
  phases: [],
  accessPoints: [],
  dropships: [],
  lastBanner: null,
};
