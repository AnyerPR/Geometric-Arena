/**
 * ETAPA 5.3 — SISTEMA DE INVASIONES, EMERGENCIAS Y DEFENSA DE AEGIS-HEX
 *
 * Configuración compartida autoritativa (100% libre de Phaser y DOM) para:
 *  - Fases dinámicas de invasión (ALERTA -> PREPARACIÓN -> BRECHA -> INVASIÓN -> CONTENCIÓN -> RECUPERACIÓN -> COMPLETADA)
 *  - Intensidades configurables por el anfitrión (LOW, NORMAL, HIGH, EXTREME)
 *  - 8 puntos válidos de infiltración / brecha en accesos perimetrales de Aegis-Hex
 *  - 2 unidades especiales de invasión (SABOTEUR y DEMOLITION) compatibles con las 6 clases de la Etapa 5.2
 *  - 8 tipos de sabotajes y emergencias temporales con consecuencias reales y recuperación garantizada
 *  - 7 tipos de objetivos cooperativos de defensa
 *  - Daños temporales y costes de reparación (Piezas y Módulos) para puertas, terminales, cámaras, torretas, comunicaciones y reactor
 *  - Escalado dinámico equilibrado (priorizando variedad táctica antes que inflar HP/daño)
 */

import {
  getGroundEnemyClassSpec,
  GROUND_ENEMY_CLASSES,
  type GroundEnemyClassId,
  type GroundEnemyClassSpec,
} from './GroundEnemyConfig';
import {
  type AxisAlignedRect,
  type StationCorridorId,
  type StationRoomId,
  type StationTerminalId,
} from './SpaceStationConfig';

export type InvasionPhase =
  | 'STANDBY'
  | 'ALERT'
  | 'PREPARATION'
  | 'BREACH'
  | 'INVASION'
  | 'CONTAINMENT'
  | 'RECOVERY'
  | 'COMPLETED';

export const INVASION_PHASE_ORDER: readonly InvasionPhase[] = [
  'STANDBY',
  'ALERT',
  'PREPARATION',
  'BREACH',
  'INVASION',
  'CONTAINMENT',
  'RECOVERY',
  'COMPLETED',
];

export const INVASION_PHASE_LABELS: Readonly<Record<InvasionPhase, string>> = {
  STANDBY: 'EN ESPERA',
  ALERT: 'ALERTA',
  PREPARATION: 'PREPARACIÓN',
  BREACH: 'BRECHA',
  INVASION: 'INVASIÓN',
  CONTAINMENT: 'CONTENCIÓN',
  RECOVERY: 'RECUPERACIÓN',
  COMPLETED: 'COMPLETADA',
};

export type InvasionIntensity = 'LOW' | 'NORMAL' | 'HIGH' | 'EXTREME';

export interface InvasionIntensitySpec {
  readonly id: InvasionIntensity;
  readonly label: string;
  readonly description: string;
  readonly cooldownMinMs: number;
  readonly cooldownMaxMs: number;
  readonly alertDurationMs: number;
  readonly preparationDurationMs: number;
  readonly breachWarningDurationMs: number;
  readonly maxActiveDurationMs: number;
  readonly recoveryDurationMs: number;
  readonly completedBannerMs: number;
  readonly baseBreachPoints: number;
  readonly baseWaveCount: number;
  readonly baseInvadersPerWave: number;
  readonly maxConcurrentInvaders: number;
  readonly sabotageIntervalMs: number;
  readonly maxSimultaneousSabotages: number;
  readonly hpMultiplier: number;
  readonly damageMultiplier: number;
  readonly rewardXp: number;
  readonly rewardModules: number;
  readonly rewardParts: number;
}

export const INVASION_INTENSITY_CONFIG: Readonly<
  Record<InvasionIntensity, InvasionIntensitySpec>
> = {
  LOW: {
    id: 'LOW',
    label: 'Baja (Exploración)',
    description: 'Incursiones breves, sabotajes aislados y tiempos amplios de recuperación.',
    cooldownMinMs: 75000,
    cooldownMaxMs: 110000,
    alertDurationMs: 6500,
    preparationDurationMs: 8000,
    breachWarningDurationMs: 5000,
    maxActiveDurationMs: 95000,
    recoveryDurationMs: 14000,
    completedBannerMs: 6500,
    baseBreachPoints: 1,
    baseWaveCount: 1,
    baseInvadersPerWave: 3,
    maxConcurrentInvaders: 5,
    sabotageIntervalMs: 28000,
    maxSimultaneousSabotages: 1,
    hpMultiplier: 0.9,
    damageMultiplier: 0.85,
    rewardXp: 110,
    rewardModules: 10,
    rewardParts: 16,
  },
  NORMAL: {
    id: 'NORMAL',
    label: 'Normal (Estándar)',
    description: 'Asaltos tácticos equilibrados con sabotajes coordinados y objetivos cooperativos.',
    cooldownMinMs: 55000,
    cooldownMaxMs: 85000,
    alertDurationMs: 5500,
    preparationDurationMs: 7000,
    breachWarningDurationMs: 4500,
    maxActiveDurationMs: 115000,
    recoveryDurationMs: 15000,
    completedBannerMs: 6500,
    baseBreachPoints: 2,
    baseWaveCount: 2,
    baseInvadersPerWave: 4,
    maxConcurrentInvaders: 7,
    sabotageIntervalMs: 21000,
    maxSimultaneousSabotages: 2,
    hpMultiplier: 1.0,
    damageMultiplier: 1.0,
    rewardXp: 165,
    rewardModules: 16,
    rewardParts: 24,
  },
  HIGH: {
    id: 'HIGH',
    label: 'Alta (Asedio)',
    description: 'Múltiples brechas activas, unidades especiales de Sabotaje y Demolición frecuentes.',
    cooldownMinMs: 42000,
    cooldownMaxMs: 65000,
    alertDurationMs: 4800,
    preparationDurationMs: 6000,
    breachWarningDurationMs: 4000,
    maxActiveDurationMs: 130000,
    recoveryDurationMs: 16000,
    completedBannerMs: 6500,
    baseBreachPoints: 2,
    baseWaveCount: 2,
    baseInvadersPerWave: 5,
    maxConcurrentInvaders: 9,
    sabotageIntervalMs: 16000,
    maxSimultaneousSabotages: 3,
    hpMultiplier: 1.12,
    damageMultiplier: 1.1,
    rewardXp: 230,
    rewardModules: 22,
    rewardParts: 34,
  },
  EXTREME: {
    id: 'EXTREME',
    label: 'Extrema (Protocolo Omega)',
    description: 'Invasión multisectorial intensa con escuadras combinadas y múltiples emergencias.',
    cooldownMinMs: 32000,
    cooldownMaxMs: 50000,
    alertDurationMs: 4200,
    preparationDurationMs: 5500,
    breachWarningDurationMs: 3500,
    maxActiveDurationMs: 145000,
    recoveryDurationMs: 18000,
    completedBannerMs: 7000,
    baseBreachPoints: 3,
    baseWaveCount: 3,
    baseInvadersPerWave: 5,
    maxConcurrentInvaders: 11,
    sabotageIntervalMs: 12500,
    maxSimultaneousSabotages: 3,
    hpMultiplier: 1.22,
    damageMultiplier: 1.18,
    rewardXp: 320,
    rewardModules: 30,
    rewardParts: 46,
  },
};

export function isValidInvasionIntensity(
  value: unknown
): value is InvasionIntensity {
  return (
    value === 'LOW' ||
    value === 'NORMAL' ||
    value === 'HIGH' ||
    value === 'EXTREME'
  );
}

// ============================================================================
// UNIDADES ESPECIALES DE INVASIÓN (ETAPA 5.3)
// ============================================================================

export type InvasionSpecialUnitClassId = 'SABOTEUR' | 'DEMOLITION';

export type AnyGroundEnemyClassId =
  | GroundEnemyClassId
  | InvasionSpecialUnitClassId;

export type ExtendedGroundEnemyTelegraphKind =
  | GroundEnemyClassSpec['telegraphKind']
  | 'SABOTAGE_CHANNEL'
  | 'DEMOLITION_CHARGE';

export interface InvasionUnitClassSpec
  extends Omit<GroundEnemyClassSpec, 'id' | 'telegraphKind'> {
  readonly id: AnyGroundEnemyClassId;
  readonly telegraphKind: ExtendedGroundEnemyTelegraphKind;
  readonly isSpecialInvasionUnit?: boolean;
  readonly sabotageChannelMs?: number;
  readonly demolitionChargeMs?: number;
  readonly demolitionBlastRadiusPx?: number;
  readonly demolitionDoorDamage?: number;
}

export const INVASION_SPECIAL_UNIT_CLASSES: Readonly<
  Record<InvasionSpecialUnitClassId, InvasionUnitClassSpec>
> = {
  SABOTEUR: {
    id: 'SABOTEUR',
    name: 'Saboteador Infiltrado',
    shortLabel: 'SABOTEADOR',
    roleSummary:
      'Se dirige a instalaciones y terminales clave para deshabilitarlas temporalmente; retrocede o responde con fuego ligero al ser descubierto.',
    baseMaxHp: 105,
    radiusPx: 15,
    walkSpeedPxPerSec: 175,
    runSpeedPxPerSec: 236,
    knockbackResistance: 0.1,
    visionRangePx: 410,
    visionFovDeg: 150,
    hearingRangePx: 380,
    preferredMinRangePx: 145,
    preferredMaxRangePx: 290,
    retreatTriggerRangePx: 135,
    seekCoverHpRatio: 0.45,
    canTacticalDodge: true,
    tacticalDodgeCooldownMs: 3600,
    maxComboSteps: 1,
    telegraphKind: 'SABOTAGE_CHANNEL',
    isSpecialInvasionUnit: true,
    sabotageChannelMs: 2200,
    weapon: {
      id: 'ENEMY_SABOTEUR_PISTOL',
      name: 'Pistola Disruptora',
      kind: 'FIREARM',
      damage: 8,
      rangePx: 330,
      arcDeg: 12,
      startupMs: 160,
      activeWindowMs: 120,
      recoveryMs: 220,
      cooldownMs: 920,
      knockbackPx: 10,
      magSize: 8,
      reloadTimeMs: 1450,
      projectileSpeedPxPerSec: 680,
      projectileRadiusPx: 4,
      projectileCount: 1,
      spreadDeg: 2,
      burstCount: 2,
      burstIntervalMs: 110,
      accuracyJitterDeg: 2.4,
      colorHex: '#eab308',
    },
    primaryColorHex: '#ca8a04',
    accentColorHex: '#fef08a',
    xpReward: 62,
    modulesReward: 6,
    partsReward: 6,
  },
  DEMOLITION: {
    id: 'DEMOLITION',
    name: 'Unidad de Demolición',
    shortLabel: 'DEMOLICIÓN',
    roleSummary:
      'Ataca compuertas interiores y puntos vulnerables con cargas telegrafiadas; no puede destruir permanentemente la estación.',
    baseMaxHp: 215,
    radiusPx: 20,
    walkSpeedPxPerSec: 118,
    runSpeedPxPerSec: 156,
    knockbackResistance: 0.58,
    visionRangePx: 410,
    visionFovDeg: 140,
    hearingRangePx: 360,
    preferredMinRangePx: 0,
    preferredMaxRangePx: 92,
    retreatTriggerRangePx: 0,
    seekCoverHpRatio: 0,
    canTacticalDodge: false,
    tacticalDodgeCooldownMs: 0,
    maxComboSteps: 1,
    telegraphKind: 'DEMOLITION_CHARGE',
    isSpecialInvasionUnit: true,
    demolitionChargeMs: 1450,
    demolitionBlastRadiusPx: 115,
    demolitionDoorDamage: 45,
    weapon: {
      id: 'ENEMY_BREACH_CHARGE',
      name: 'Carga de Brecha Táctica',
      kind: 'MELEE',
      damage: 26,
      rangePx: 98,
      arcDeg: 180,
      startupMs: 950,
      activeWindowMs: 160,
      recoveryMs: 560,
      cooldownMs: 1650,
      knockbackPx: 54,
      magSize: 0,
      reloadTimeMs: 0,
      projectileSpeedPxPerSec: 0,
      projectileRadiusPx: 0,
      projectileCount: 0,
      spreadDeg: 0,
      burstCount: 1,
      burstIntervalMs: 0,
      accuracyJitterDeg: 0,
      colorHex: '#fb7185',
    },
    primaryColorHex: '#be123c',
    accentColorHex: '#fda4af',
    xpReward: 78,
    modulesReward: 8,
    partsReward: 8,
  },
};

export function getAnyGroundEnemyClassSpec(
  classId: string
): InvasionUnitClassSpec {
  if (classId in INVASION_SPECIAL_UNIT_CLASSES) {
    return INVASION_SPECIAL_UNIT_CLASSES[classId as InvasionSpecialUnitClassId];
  }
  if (classId in GROUND_ENEMY_CLASSES) {
    return GROUND_ENEMY_CLASSES[classId as GroundEnemyClassId];
  }
  return getGroundEnemyClassSpec(classId);
}

export function isSpecialInvasionUnitClass(
  classId: string
): classId is InvasionSpecialUnitClassId {
  return classId === 'SABOTEUR' || classId === 'DEMOLITION';
}

// ============================================================================
// PUNTOS VÁLIDOS DE INFILTRACIÓN / BRECHA EN AEGIS-HEX
// ============================================================================

export type InvasionDeploymentRole =
  | 'EXTERIOR_HOLD'
  | 'BREACH_INFILTRATOR'
  | 'SPECIAL_FLANKER';

export interface StationInfiltrationPointSpec {
  readonly id: string;
  readonly code: string;
  readonly label: string;
  readonly sectorId: StationCorridorId;
  readonly targetRoomId: StationRoomId;
  readonly targetTerminalId: StationTerminalId;
  readonly linkedDoorId: string;
  /** Coordenadas de la brecha en el borde interior del casco (para UI, alertas y sellado). */
  readonly breachX: number;
  readonly breachY: number;
  /** Umbral interior transitable inmediatamente después de cruzar la brecha abierta. */
  readonly spawnX: number;
  readonly spawnY: number;
  /** Punto principal de despliegue exterior fuera del casco de Aegis-Hex. */
  readonly exteriorStagingX: number;
  readonly exteriorStagingY: number;
  /** Punto exterior alineado con el eje central de la abertura de brecha para cruzar limpiamente. */
  readonly exteriorEntryX: number;
  readonly exteriorEntryY: number;
  /** Posiciones tácticas exteriores de presión/cobertura para unidades que sostienen el cerco fuera. */
  readonly exteriorHoldPoints: readonly { readonly x: number; readonly y: number }[];
  /** Pasaje físico temporal que se habilita en el casco exterior cuando la brecha está OPEN. */
  readonly hullOpeningRect: AxisAlignedRect;
  readonly entryAngleRad: number;
  /** Ruta interior alineada 100% con corredores abiertos (sin atravesar muros sólidos). */
  readonly patrolRoute: readonly { readonly x: number; readonly y: number }[];
}

/**
 * 8 puntos de brecha reales y transitables en el perímetro exterior de Aegis-Hex.
 * Cada punto define:
 *  - Zona de despliegue y presión EXTERIOR fuera de STATION_HULL_RECT
 *  - Pasaje físico temporal (`hullOpeningRect`) a través del casco exterior cuando la brecha abre
 *  - Umbral interior (`spawnX, spawnY`) en pasillos perimetrales (fuera de HANGAR_MAIN)
 *  - Ruta interior por corredores abiertos hacia salas, instalaciones y zonas de combate
 */
export const STATION_INFILTRATION_POINTS: readonly StationInfiltrationPointSpec[] =
  [
    {
      id: 'BREACH-EXP-NO',
      code: 'EXP-NO',
      label: 'Mamparo EXP-NO (Perimetral Noroeste)',
      sectorId: 'PERIMETER_NW',
      targetRoomId: 'REACTOR',
      targetTerminalId: 'REACTOR_CONSOLE',
      linkedDoorId: 'D-REC-N',
      breachX: 2046,
      breachY: 2180,
      spawnX: 2115,
      spawnY: 2180,
      exteriorStagingX: 1865,
      exteriorStagingY: 2180,
      exteriorEntryX: 1965,
      exteriorEntryY: 2180,
      exteriorHoldPoints: [
        { x: 1835, y: 2130 },
        { x: 1815, y: 2245 },
        { x: 1905, y: 2180 },
      ],
      hullOpeningRect: { minX: 1964, maxX: 2060, minY: 2134, maxY: 2226 },
      entryAngleRad: 0,
      patrolRoute: [
        { x: 2480, y: 2180 },
        { x: 2815, y: 2180 },
        { x: 2815, y: 2620 },
        { x: 2815, y: 3160 },
        { x: 3120, y: 3220 },
      ],
    },
    {
      id: 'BREACH-EXP-NE',
      code: 'EXP-NE',
      label: 'Mamparo EXP-NE (Perimetral Noreste)',
      sectorId: 'PERIMETER_NE',
      targetRoomId: 'LABORATORY',
      targetTerminalId: 'LABORATORY_CONSOLE',
      linkedDoorId: 'D-LAB-N',
      breachX: 4354,
      breachY: 2180,
      spawnX: 4285,
      spawnY: 2180,
      exteriorStagingX: 4535,
      exteriorStagingY: 2180,
      exteriorEntryX: 4435,
      exteriorEntryY: 2180,
      exteriorHoldPoints: [
        { x: 4565, y: 2130 },
        { x: 4585, y: 2245 },
        { x: 4495, y: 2180 },
      ],
      hullOpeningRect: { minX: 4340, maxX: 4436, minY: 2134, maxY: 2226 },
      entryAngleRad: Math.PI,
      patrolRoute: [
        { x: 3920, y: 2180 },
        { x: 3585, y: 2180 },
        { x: 3585, y: 2620 },
        { x: 3585, y: 3160 },
        { x: 3280, y: 3220 },
      ],
    },
    {
      id: 'BREACH-EXP-SO',
      code: 'EXP-SO',
      label: 'Mamparo EXP-SO (Pasillo Oeste Sur)',
      sectorId: 'PERIMETER_WEST',
      targetRoomId: 'ARSENAL',
      targetTerminalId: 'ARSENAL_CONSOLE',
      linkedDoorId: 'D-ARS-O',
      breachX: 2046,
      breachY: 3955,
      spawnX: 2110,
      spawnY: 3955,
      exteriorStagingX: 1865,
      exteriorStagingY: 3955,
      exteriorEntryX: 1965,
      exteriorEntryY: 3955,
      exteriorHoldPoints: [
        { x: 1825, y: 3890 },
        { x: 1840, y: 4020 },
        { x: 1905, y: 3955 },
      ],
      hullOpeningRect: { minX: 1964, maxX: 2060, minY: 3910, maxY: 4002 },
      entryAngleRad: 0,
      patrolRoute: [
        { x: 2110, y: 3555 },
        { x: 2110, y: 3270 },
        { x: 2480, y: 3270 },
        { x: 2950, y: 3270 },
      ],
    },
    {
      id: 'BREACH-EXP-SE',
      code: 'EXP-SE',
      label: 'Mamparo EXP-SE (Pasillo Este Sur)',
      sectorId: 'PERIMETER_EAST',
      targetRoomId: 'WORKSHOP',
      targetTerminalId: 'WORKSHOP_CONSOLE',
      linkedDoorId: 'D-TAL-E',
      breachX: 4354,
      breachY: 3955,
      spawnX: 4290,
      spawnY: 3955,
      exteriorStagingX: 4535,
      exteriorStagingY: 3955,
      exteriorEntryX: 4435,
      exteriorEntryY: 3955,
      exteriorHoldPoints: [
        { x: 4575, y: 3890 },
        { x: 4560, y: 4020 },
        { x: 4495, y: 3955 },
      ],
      hullOpeningRect: { minX: 4340, maxX: 4436, minY: 3910, maxY: 4002 },
      entryAngleRad: Math.PI,
      patrolRoute: [
        { x: 4290, y: 3555 },
        { x: 4290, y: 3270 },
        { x: 3920, y: 3270 },
        { x: 3450, y: 3270 },
      ],
    },
    {
      id: 'BREACH-PERIM-W',
      code: 'ACC-O',
      label: 'Compuerta Perimetral Oeste (Seguridad)',
      sectorId: 'PERIMETER_WEST',
      targetRoomId: 'SECURITY',
      targetTerminalId: 'SECURITY_CONSOLE',
      linkedDoorId: 'D-SEG-O',
      breachX: 2046,
      breachY: 2960,
      spawnX: 2115,
      spawnY: 2960,
      exteriorStagingX: 1865,
      exteriorStagingY: 2960,
      exteriorEntryX: 1965,
      exteriorEntryY: 2960,
      exteriorHoldPoints: [
        { x: 1820, y: 2885 },
        { x: 1820, y: 3040 },
        { x: 1905, y: 2960 },
      ],
      hullOpeningRect: { minX: 1964, maxX: 2060, minY: 2914, maxY: 3006 },
      entryAngleRad: 0,
      patrolRoute: [
        { x: 2115, y: 3270 },
        { x: 2520, y: 3270 },
        { x: 2815, y: 3220 },
        { x: 2815, y: 2880 },
      ],
    },
    {
      id: 'BREACH-PERIM-E',
      code: 'ACC-E',
      label: 'Compuerta Perimetral Este (Enfermería)',
      sectorId: 'PERIMETER_EAST',
      targetRoomId: 'INFIRMARY',
      targetTerminalId: 'INFIRMARY_CONSOLE',
      linkedDoorId: 'D-ENF-E',
      breachX: 4354,
      breachY: 2960,
      spawnX: 4285,
      spawnY: 2960,
      exteriorStagingX: 4535,
      exteriorStagingY: 2960,
      exteriorEntryX: 4435,
      exteriorEntryY: 2960,
      exteriorHoldPoints: [
        { x: 4580, y: 2885 },
        { x: 4580, y: 3040 },
        { x: 4495, y: 2960 },
      ],
      hullOpeningRect: { minX: 4340, maxX: 4436, minY: 2914, maxY: 3006 },
      entryAngleRad: Math.PI,
      patrolRoute: [
        { x: 4285, y: 3270 },
        { x: 3880, y: 3270 },
        { x: 3585, y: 3220 },
        { x: 3585, y: 2880 },
      ],
    },
    {
      id: 'BREACH-COM-NW',
      code: 'ACC-NO',
      label: 'Conducto Norte-Oeste (Comunicaciones)',
      sectorId: 'PERIMETER_NW',
      targetRoomId: 'COMMUNICATIONS',
      targetTerminalId: 'COMMUNICATIONS_CONSOLE',
      linkedDoorId: 'D-COM-O',
      breachX: 2770,
      breachY: 2145,
      spawnX: 2770,
      spawnY: 2190,
      exteriorStagingX: 2770,
      exteriorStagingY: 1945,
      exteriorEntryX: 2770,
      exteriorEntryY: 2060,
      exteriorHoldPoints: [
        { x: 2685, y: 1915 },
        { x: 2845, y: 1915 },
        { x: 2770, y: 1985 },
      ],
      hullOpeningRect: { minX: 2724, maxX: 2816, minY: 2064, maxY: 2160 },
      entryAngleRad: Math.PI / 2,
      patrolRoute: [
        { x: 2815, y: 2240 },
        { x: 2815, y: 2550 },
        { x: 2815, y: 2880 },
        { x: 2815, y: 3160 },
      ],
    },
    {
      id: 'BREACH-COM-NE',
      code: 'ACC-NE',
      label: 'Conducto Norte-Este (Comunicaciones)',
      sectorId: 'PERIMETER_NE',
      targetRoomId: 'COMMUNICATIONS',
      targetTerminalId: 'COMMUNICATIONS_CONSOLE',
      linkedDoorId: 'D-COM-E',
      breachX: 3630,
      breachY: 2145,
      spawnX: 3630,
      spawnY: 2190,
      exteriorStagingX: 3630,
      exteriorStagingY: 1945,
      exteriorEntryX: 3630,
      exteriorEntryY: 2060,
      exteriorHoldPoints: [
        { x: 3555, y: 1915 },
        { x: 3715, y: 1915 },
        { x: 3630, y: 1985 },
      ],
      hullOpeningRect: { minX: 3584, maxX: 3676, minY: 2064, maxY: 2160 },
      entryAngleRad: Math.PI / 2,
      patrolRoute: [
        { x: 3585, y: 2240 },
        { x: 3585, y: 2550 },
        { x: 3585, y: 2880 },
        { x: 3585, y: 3160 },
      ],
    },
  ];

export const STATION_INFILTRATION_POINT_BY_ID: Readonly<
  Record<string, StationInfiltrationPointSpec>
> = STATION_INFILTRATION_POINTS.reduce(
  (acc, pt) => {
    acc[pt.id] = pt;
    return acc;
  },
  {} as Record<string, StationInfiltrationPointSpec>
);

// ============================================================================
// 8 TIPOS DE SABOTAJES Y EMERGENCIAS TEMPORALES
// ============================================================================

export type SabotageEmergencyType =
  | 'REACTOR_PARTIAL_FAILURE'
  | 'COMMS_BLACKOUT'
  | 'DOORS_LOCKED'
  | 'CAMERAS_DISABLED'
  | 'TURRETS_OFFLINE'
  | 'LIGHTING_BLACKOUT'
  | 'SECURITY_BARRIERS_COMPROMISED'
  | 'MEDICAL_SUPPORT_FAILURE';

export const SABOTAGE_EMERGENCY_TYPES: readonly SabotageEmergencyType[] = [
  'REACTOR_PARTIAL_FAILURE',
  'COMMS_BLACKOUT',
  'DOORS_LOCKED',
  'CAMERAS_DISABLED',
  'TURRETS_OFFLINE',
  'LIGHTING_BLACKOUT',
  'SECURITY_BARRIERS_COMPROMISED',
  'MEDICAL_SUPPORT_FAILURE',
];

export interface SabotageEmergencySpec {
  readonly type: SabotageEmergencyType;
  readonly name: string;
  readonly shortLabel: string;
  readonly severity: 'WARNING' | 'CRITICAL';
  readonly affectedRoomId: StationRoomId;
  readonly resolutionTerminalId: StationTerminalId;
  readonly defaultDurationMs: number;
  readonly repairCost: { readonly parts: number; readonly modules: number };
  readonly audioProfile: 'REACTOR' | 'COMMS' | 'SECURITY' | 'POWER' | 'MEDICAL';
  readonly description: string;
}

export const SABOTAGE_EMERGENCY_CATALOG: Readonly<
  Record<SabotageEmergencyType, SabotageEmergencySpec>
> = {
  REACTOR_PARTIAL_FAILURE: {
    type: 'REACTOR_PARTIAL_FAILURE',
    name: 'Fallo Parcial del Reactor',
    shortLabel: 'FALLO REACTOR',
    severity: 'CRITICAL',
    affectedRoomId: 'REACTOR',
    resolutionTerminalId: 'REACTOR_CONSOLE',
    defaultDurationMs: 32000,
    repairCost: { parts: 6, modules: 2 },
    audioProfile: 'REACTOR',
    description:
      'El núcleo sufre sobrecarga térmica temporal y reducción de reserva. Estabiliza en Reactor o repara desde Operaciones.',
  },
  COMMS_BLACKOUT: {
    type: 'COMMS_BLACKOUT',
    name: 'Interferencia en Comunicaciones',
    shortLabel: 'INTERFERENCIA COMS',
    severity: 'WARNING',
    affectedRoomId: 'COMMUNICATIONS',
    resolutionTerminalId: 'COMMUNICATIONS_CONSOLE',
    defaultDurationMs: 30000,
    repairCost: { parts: 5, modules: 1 },
    audioProfile: 'COMMS',
    description:
      'Señales hostiles bloquean temporalmente el escáner orbital y los avisos tácticos hasta recalibrar Comunicaciones.',
  },
  DOORS_LOCKED: {
    type: 'DOORS_LOCKED',
    name: 'Bloqueo de Compuertas Interiores',
    shortLabel: 'COMPUERTAS BLOQUEADAS',
    severity: 'WARNING',
    affectedRoomId: 'SECURITY',
    resolutionTerminalId: 'SECURITY_CONSOLE',
    defaultDurationMs: 26000,
    repairCost: { parts: 4, modules: 1 },
    audioProfile: 'SECURITY',
    description:
      'Compuertas secundarias trabadas por sabotaje. Siempre se preservan al menos 2 salidas transitables del Hangar.',
  },
  CAMERAS_DISABLED: {
    type: 'CAMERAS_DISABLED',
    name: 'Cámaras de Vigilancia Desactivadas',
    shortLabel: 'CÁMARAS OFFLINE',
    severity: 'WARNING',
    affectedRoomId: 'SECURITY',
    resolutionTerminalId: 'SECURITY_CONSOLE',
    defaultDurationMs: 28000,
    repairCost: { parts: 4, modules: 1 },
    audioProfile: 'SECURITY',
    description:
      'Múltiples sectores pierden cobertura óptica temporalmente. Restablece las cámaras en Seguridad o Operaciones.',
  },
  TURRETS_OFFLINE: {
    type: 'TURRETS_OFFLINE',
    name: 'Torretas Interiores Fuera de Línea',
    shortLabel: 'TORRETAS OFFLINE',
    severity: 'CRITICAL',
    affectedRoomId: 'SECURITY',
    resolutionTerminalId: 'SECURITY_CONSOLE',
    defaultDurationMs: 30000,
    repairCost: { parts: 6, modules: 2 },
    audioProfile: 'SECURITY',
    description:
      'Las torretas defensivas interiores entran en fallo temporal y dejan de abrir fuego hasta reactivarse.',
  },
  LIGHTING_BLACKOUT: {
    type: 'LIGHTING_BLACKOUT',
    name: 'Apagón Parcial de Iluminación',
    shortLabel: 'APAGÓN PARCIAL',
    severity: 'WARNING',
    affectedRoomId: 'REACTOR',
    resolutionTerminalId: 'REACTOR_CONSOLE',
    defaultDurationMs: 28000,
    repairCost: { parts: 4, modules: 1 },
    audioProfile: 'POWER',
    description:
      'Caída de tensión en corredores con iluminación de emergencia roja. Restablece energía o espera recuperación.',
  },
  SECURITY_BARRIERS_COMPROMISED: {
    type: 'SECURITY_BARRIERS_COMPROMISED',
    name: 'Barreras de Seguridad Comprometidas',
    shortLabel: 'BARRERAS COMPROMETIDAS',
    severity: 'CRITICAL',
    affectedRoomId: 'OPERATIONS_CENTER',
    resolutionTerminalId: 'OPERATIONS_CONSOLE',
    defaultDurationMs: 30000,
    repairCost: { parts: 6, modules: 2 },
    audioProfile: 'SECURITY',
    description:
      'Los sellos perimetrales internos se debilitan, acelerando la intrusión hasta restaurar la red de seguridad.',
  },
  MEDICAL_SUPPORT_FAILURE: {
    type: 'MEDICAL_SUPPORT_FAILURE',
    name: 'Fallo Temporal de Soporte Médico',
    shortLabel: 'SOPORTE MÉDICO LIMITADO',
    severity: 'WARNING',
    affectedRoomId: 'INFIRMARY',
    resolutionTerminalId: 'INFIRMARY_CONSOLE',
    defaultDurationMs: 28000,
    repairCost: { parts: 5, modules: 1 },
    audioProfile: 'MEDICAL',
    description:
      'Dos cápsulas médicas pasan temporalmente a mantenimiento; la recuperación de pilotos incapacitados sigue garantizada.',
  },
};

export function isValidSabotageEmergencyType(
  value: unknown
): value is SabotageEmergencyType {
  return (
    typeof value === 'string' &&
    Object.prototype.hasOwnProperty.call(SABOTAGE_EMERGENCY_CATALOG, value)
  );
}

// ============================================================================
// 7 TIPOS DE OBJETIVOS COOPERATIVOS DE DEFENSA
// ============================================================================

export type InvasionObjectiveType =
  | 'ELIMINATE_INVADERS'
  | 'DEFEND_REACTOR'
  | 'PROTECT_OPERATIONS'
  | 'RESTORE_COMMUNICATIONS'
  | 'SECURE_ARSENAL'
  | 'REPAIR_DAMAGED_ACCESS'
  | 'DISARM_SABOTAGE_DEVICE';

export interface InvasionObjectiveTemplateSpec {
  readonly type: InvasionObjectiveType;
  readonly title: string;
  readonly description: string;
  readonly targetRoomId?: StationRoomId;
  readonly targetTerminalId?: StationTerminalId;
  readonly defaultTargetValue: number;
  readonly rewardXp: number;
  readonly rewardParts: number;
  readonly rewardModules: number;
}

export const INVASION_OBJECTIVE_TEMPLATES: Readonly<
  Record<InvasionObjectiveType, InvasionObjectiveTemplateSpec>
> = {
  ELIMINATE_INVADERS: {
    type: 'ELIMINATE_INVADERS',
    title: 'Neutralizar Escuadras Invasoras',
    description: 'Elimina a los invasores terrestres desplegados dentro de Aegis-Hex.',
    defaultTargetValue: 4,
    rewardXp: 70,
    rewardParts: 10,
    rewardModules: 5,
  },
  DEFEND_REACTOR: {
    type: 'DEFEND_REACTOR',
    title: 'Defender el Reactor',
    description: 'Mantén presencia defensiva y estabilidad en la sala del Reactor durante el intervalo crítico.',
    targetRoomId: 'REACTOR',
    targetTerminalId: 'REACTOR_CONSOLE',
    defaultTargetValue: 10,
    rewardXp: 85,
    rewardParts: 12,
    rewardModules: 6,
  },
  PROTECT_OPERATIONS: {
    type: 'PROTECT_OPERATIONS',
    title: 'Proteger el Centro de Operaciones',
    description: 'Asegura el Centro de Operaciones y mantiene operativo el mando de la estación.',
    targetRoomId: 'OPERATIONS_CENTER',
    targetTerminalId: 'OPERATIONS_CONSOLE',
    defaultTargetValue: 10,
    rewardXp: 85,
    rewardParts: 12,
    rewardModules: 6,
  },
  RESTORE_COMMUNICATIONS: {
    type: 'RESTORE_COMMUNICATIONS',
    title: 'Restablecer Comunicaciones',
    description: 'Repara el enlace de Comunicaciones o elimina la interferencia activa.',
    targetRoomId: 'COMMUNICATIONS',
    targetTerminalId: 'COMMUNICATIONS_CONSOLE',
    defaultTargetValue: 1,
    rewardXp: 75,
    rewardParts: 10,
    rewardModules: 5,
  },
  SECURE_ARSENAL: {
    type: 'SECURE_ARSENAL',
    title: 'Asegurar el Arsenal',
    description: 'Despeja y asegura la sala del Arsenal para mantener el reabastecimiento táctico.',
    targetRoomId: 'ARSENAL',
    targetTerminalId: 'ARSENAL_CONSOLE',
    defaultTargetValue: 8,
    rewardXp: 75,
    rewardParts: 10,
    rewardModules: 5,
  },
  REPAIR_DAMAGED_ACCESS: {
    type: 'REPAIR_DAMAGED_ACCESS',
    title: 'Reparar Accesos y Sistemas Dañados',
    description: 'Sella brechas abiertas o repara compuertas/terminales dañadas con Piezas y Módulos.',
    defaultTargetValue: 1,
    rewardXp: 80,
    rewardParts: 12,
    rewardModules: 6,
  },
  DISARM_SABOTAGE_DEVICE: {
    type: 'DISARM_SABOTAGE_DEVICE',
    title: 'Desactivar Dispositivos de Sabotaje',
    description: 'Acércate y desactiva los nodos de sabotaje plantados por los invasores.',
    defaultTargetValue: 1,
    rewardXp: 85,
    rewardParts: 12,
    rewardModules: 7,
  },
};

// ============================================================================
// DAÑOS TEMPORALES Y COSTES DE REPARACIÓN
// ============================================================================

export type DamagedSystemKind =
  | 'DOOR'
  | 'TERMINAL'
  | 'CAMERA'
  | 'TURRET'
  | 'COMMS'
  | 'REACTOR';

export interface InfrastructureRepairCostSpec {
  readonly kind: DamagedSystemKind;
  readonly label: string;
  readonly parts: number;
  readonly modules: number;
  readonly autoRecoverMs: number;
}

export const INFRASTRUCTURE_REPAIR_COSTS: Readonly<
  Record<DamagedSystemKind, InfrastructureRepairCostSpec>
> = {
  DOOR: {
    kind: 'DOOR',
    label: 'Compuerta Interior',
    parts: 4,
    modules: 1,
    autoRecoverMs: 32000,
  },
  TERMINAL: {
    kind: 'TERMINAL',
    label: 'Terminal de Instalación',
    parts: 5,
    modules: 2,
    autoRecoverMs: 30000,
  },
  CAMERA: {
    kind: 'CAMERA',
    label: 'Cámara de Seguridad',
    parts: 3,
    modules: 1,
    autoRecoverMs: 28000,
  },
  TURRET: {
    kind: 'TURRET',
    label: 'Torreta Defensiva',
    parts: 6,
    modules: 2,
    autoRecoverMs: 30000,
  },
  COMMS: {
    kind: 'COMMS',
    label: 'Enlace de Comunicaciones',
    parts: 5,
    modules: 1,
    autoRecoverMs: 30000,
  },
  REACTOR: {
    kind: 'REACTOR',
    label: 'Subsistema de Reactor',
    parts: 6,
    modules: 2,
    autoRecoverMs: 32000,
  },
};

export const BREACH_SEAL_REPAIR_COST = {
  parts: 5,
  modules: 1,
} as const;

export const INVASION_SAFETY_RULES = {
  minHangarPassableExits: 2,
  minSpawnDistanceFromPlayerPx: 230,
  sabotageDeviceDisarmRadiusPx: 145,
  breachRepairRadiusPx: 170,
  doorRepairRadiusPx: 165,
  maxActiveSabotageDevices: 3,
  failsafeStallRecoveryMs: 160000,
} as const;

// ============================================================================
// ESCALADO DINÁMICO EQUILIBRADO
// ============================================================================

export interface InvasionDifficultyInput {
  readonly connectedPlayerCount: number;
  readonly averagePlayerLevel: number;
  readonly intensity: InvasionIntensity;
  readonly elapsedInvasionMs: number;
  readonly damagedSystemsCount: number;
}

export interface InvasionDifficultyProfile {
  readonly breachCount: number;
  readonly waveCount: number;
  readonly invadersPerWave: number;
  readonly maxConcurrentInvaders: number;
  readonly hpMultiplier: number;
  readonly damageMultiplier: number;
  readonly specialUnitRatio: number;
  readonly sabotageIntervalMs: number;
  readonly compositionPool: readonly AnyGroundEnemyClassId[];
}

/**
 * Escala dificultad priorizando variedad y composición táctica de escuadras
 * antes de inflar excesivamente salud o daño.
 */
export function computeInvasionDifficultyScaling(
  input: InvasionDifficultyInput
): InvasionDifficultyProfile {
  const cfg = INVASION_INTENSITY_CONFIG[input.intensity] ?? INVASION_INTENSITY_CONFIG.NORMAL;
  const players = Math.max(1, Math.min(8, Math.round(input.connectedPlayerCount)));
  const avgLevel = Math.max(1, Math.min(40, input.averagePlayerLevel));
  const extraPlayers = players - 1;

  // Variedad táctica crece primero con jugadores, nivel e intensidad
  const pool: AnyGroundEnemyClassId[] = ['ASSAULTER', 'RIFLEMAN', 'SHOTGUNNER'];
  if (players >= 2 || avgLevel >= 3 || input.intensity !== 'LOW') {
    pool.push('SABOTEUR', 'SUPPORT_ENGINEER');
  }
  if (players >= 3 || avgLevel >= 5 || input.intensity === 'HIGH' || input.intensity === 'EXTREME') {
    pool.push('HEAVY', 'SNIPER', 'DEMOLITION');
  }
  if (input.elapsedInvasionMs > 30000 && !pool.includes('DEMOLITION')) {
    pool.push('DEMOLITION');
  }

  const breachCount = Math.min(
    4,
    cfg.baseBreachPoints + (players >= 4 ? 1 : 0) + (players >= 7 ? 1 : 0)
  );
  const invadersPerWave = Math.min(
    10,
    cfg.baseInvadersPerWave + Math.floor(extraPlayers * 0.75)
  );
  const maxConcurrentInvaders = Math.min(
    14,
    cfg.maxConcurrentInvaders + Math.floor(extraPlayers * 0.9)
  );

  // Curva moderada de HP y daño (nunca explosiva)
  const levelFactor = Math.min(0.25, (avgLevel - 1) * 0.015);
  const playerHpFactor = Math.min(0.32, extraPlayers * 0.045);
  const damageMitigationIfStationDamaged =
    input.damagedSystemsCount >= 3 ? 0.94 : 1;

  const hpMultiplier =
    Math.round(cfg.hpMultiplier * (1 + playerHpFactor + levelFactor) * 100) / 100;
  const damageMultiplier =
    Math.round(
      cfg.damageMultiplier *
        (1 + Math.min(0.18, extraPlayers * 0.025)) *
        damageMitigationIfStationDamaged *
        100
    ) / 100;

  const specialUnitRatio = Math.min(
    0.45,
    0.2 + (input.intensity === 'HIGH' ? 0.08 : input.intensity === 'EXTREME' ? 0.14 : 0) +
      (players >= 4 ? 0.06 : 0)
  );

  const sabotageIntervalMs = Math.max(
    9500,
    Math.round(cfg.sabotageIntervalMs - extraPlayers * 750)
  );

  return {
    breachCount,
    waveCount: cfg.baseWaveCount,
    invadersPerWave,
    maxConcurrentInvaders,
    hpMultiplier,
    damageMultiplier,
    specialUnitRatio,
    sabotageIntervalMs,
    compositionPool: pool,
  };
}

// ============================================================================
// SNAPSHOTS SERIALIZABLES PARA SINCRONIZACIÓN COLYSEUS
// ============================================================================

export interface InvasionBreachSnapshot {
  readonly id: string;
  readonly pointId: string;
  readonly code: string;
  readonly label: string;
  readonly sectorId: StationCorridorId;
  readonly x: number;
  readonly y: number;
  readonly status: 'WARNING' | 'OPEN' | 'SEALED';
  readonly warningRemainingMs: number;
  readonly integrityPct: number;
  readonly spawnedCount: number;
}

export interface InvasionSabotageSnapshot {
  readonly id: string;
  readonly type: SabotageEmergencyType;
  readonly name: string;
  readonly severity: 'WARNING' | 'CRITICAL';
  readonly affectedRoomId: StationRoomId;
  readonly terminalId: StationTerminalId;
  readonly remainingMs: number;
  readonly maxDurationMs: number;
  readonly repairParts: number;
  readonly repairModules: number;
  readonly affectedTargetIds: readonly string[];
}

export interface InvasionDamagedSystemSnapshot {
  readonly id: string;
  readonly kind: DamagedSystemKind;
  readonly targetId: string;
  readonly label: string;
  readonly roomId: string;
  readonly x: number;
  readonly y: number;
  readonly integrityPct: number;
  readonly remainingAutoRecoverMs: number;
  readonly repairParts: number;
  readonly repairModules: number;
}

export interface InvasionObjectiveSnapshot {
  readonly id: string;
  readonly type: InvasionObjectiveType;
  readonly title: string;
  readonly description: string;
  readonly progress: number;
  readonly target: number;
  readonly completed: boolean;
  readonly targetRoomId?: string;
  readonly contributorsCount: number;
}

export interface InvasionSabotageDeviceSnapshot {
  readonly id: string;
  readonly sabotageType: SabotageEmergencyType;
  readonly label: string;
  readonly roomId: string;
  readonly x: number;
  readonly y: number;
  readonly disarmProgressPct: number;
  readonly remainingMs: number;
  readonly active: boolean;
}

export interface InvasionPlayerParticipationSnapshot {
  readonly sessionId: string;
  readonly playerId: string;
  readonly name: string;
  readonly invadersDefeated: number;
  readonly repairsCompleted: number;
  readonly sabotagesResolved: number;
  readonly objectivePoints: number;
  readonly rewardClaimed: boolean;
}

export interface InvasionHistoryEntry {
  readonly id: string;
  readonly invasionId: string;
  readonly phase: InvasionPhase;
  readonly intensity: InvasionIntensity;
  readonly outcome: 'DEFENDED' | 'RECOVERED' | 'ABORTED';
  readonly invadersDefeated: number;
  readonly objectivesCompleted: number;
  readonly timestampMs: number;
}

export function safeParseJsonArray<T>(raw: string | undefined | null): T[] {
  if (!raw || typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}
