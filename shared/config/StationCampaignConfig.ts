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

export interface CampaignAccessPointSnapshot {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly kind: CampaignAccessPointKind;
  readonly sectorLabel: string;
  readonly state: CampaignAccessPointState;
  readonly integrity: number;
  readonly maxIntegrity: number;
  readonly integrityPct: number;
  readonly upgradeLevel: number;
  readonly maxUpgradeLevel: number;
  readonly damageResistancePct: number;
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

export interface CampaignHudStateSnapshot {
  readonly active: boolean;
  readonly campaignId: string;
  readonly currentPhaseId: CampaignPhaseId;
  readonly currentPhaseOrder: number;
  readonly hangarKeyGranted: boolean;
  readonly hangarDoorUnlocked: boolean;
  readonly hangarLiberated: boolean;
  readonly phaseProgressCurrent: number;
  readonly phaseProgressTarget: number;
  readonly phases: readonly CampaignPhaseSnapshot[];
  readonly accessPoints: readonly CampaignAccessPointSnapshot[];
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
 * 8 puntos de aparición válidos FUERA del Hangar (Rotonda Central y Avenida Central-Sur, Y: 3175..3305),
 * despejados de muros, puertas y zonas protegidas, orientados hacia las alas y la compuerta del Hangar.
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
      'El Hangar Principal está sellado. Elimina 3 enemigos terrestres en la estación para recuperar la llave autorizada.',
    requiredObjectives: [
      {
        id: 'OBJ_DEFEAT_3_GROUND_ENEMIES',
        title: 'Consigue la llave del hangar',
        description: 'Derrota a 3 enemigos terrestres para obtener la llave de acceso.',
        targetCount: CAMPAIGN_PHASE_1_REQUIRED_KILLS,
      },
    ],
    completionCondition: '3 bajas terrestres válidas confirmadas por el servidor.',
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
      'Abre la compuerta del Hangar con la llave y elimina por completo a la fuerza de intrusos que ocupa las bahías.',
    requiredObjectives: [
      {
        id: 'OBJ_ELIMINATE_HANGAR_INTRUDERS',
        title: 'Elimina a todos los intrusos del hangar',
        description: 'Neutraliza todas las amenazas asignadas dentro del Hangar Principal.',
        targetCount: CAMPAIGN_HANGAR_INTRUDER_SPECS.length,
      },
    ],
    completionCondition:
      'Todas las amenazas asignadas al Hangar eliminadas y verificadas por el servidor.',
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
    name: 'Puntos de Acceso e Infiltración',
    shortTitle: 'Fase 3 · Defensa de Accesos',
    description:
      'El Hangar está asegurado. Defiende, repara y mejora las puertas de seguridad, brechas del casco y conductos de Aegis-Hex.',
    requiredObjectives: [
      {
        id: 'OBJ_SECURE_ACCESS_POINTS',
        title: 'Defiende y refuerza los accesos de la estación',
        description:
          'Mantén sellados los puntos de acceso, repáralos si sufren daño y mejóralos con recursos.',
        targetCount: 6,
      },
    ],
    completionCondition:
      'Operación de defensa perimetral activa; prepara la estación para fases posteriores.',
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
    maxUpgradeLevel: 3,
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
    maxUpgradeLevel: 3,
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
    maxUpgradeLevel: 3,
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
    maxUpgradeLevel: 3,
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
    maxUpgradeLevel: 3,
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
    maxUpgradeLevel: 3,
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

export const INITIAL_CAMPAIGN_HUD_STATE: CampaignHudStateSnapshot = {
  active: false,
  campaignId: CAMPAIGN_ID_ACT_1,
  currentPhaseId: 'PHASE_1_HANGAR_KEY',
  currentPhaseOrder: 1,
  hangarKeyGranted: false,
  hangarDoorUnlocked: false,
  hangarLiberated: false,
  phaseProgressCurrent: 0,
  phaseProgressTarget: CAMPAIGN_PHASE_1_REQUIRED_KILLS,
  phases: [],
  accessPoints: [],
  lastBanner: null,
};
