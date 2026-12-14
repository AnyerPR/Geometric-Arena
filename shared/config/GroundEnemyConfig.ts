/**
 * ETAPA 5.2 — SISTEMA DE COMBATE TERRESTRE E IA AVANZADA DE ENEMIGOS (Aegis-Hex)
 *
 * Configuración compartida (servidor Colyseus + cliente Phaser/React) para:
 *  - Las 6 clases de enemigos terrestres:
 *      A. ASSAULTER (Asaltante — Espada de energía / cuchillas dobles, CQC, combos cortos y esquiva)
 *      B. RIFLEMAN (Tirador — Rifle de energía, distancia media, ráfagas de 3 disparos, cobertura y recarga)
 *      C. SHOTGUNNER (Escopetero — Escopeta de dispersión energética, se acerca, dispara y retrocede)
 *      D. HEAVY (Pesado — Martillo de impacto, alta salud/resistencia, telegrafía visible antes del golpe)
 *      E. SNIPER (Francotirador — Rifle de precisión, larga distancia, láser de advertencia, reposicionamiento)
 *      F. SUPPORT_ENGINEER (Ingeniero de apoyo — Pistola de energía, barrera temporal y mejora defensiva limitada)
 *  - Los 10 estados de la máquina de IA autoritativa
 *  - Estados de animación y telegrafía visual
 *  - Escalado multijugador equilibrado
 *  - Nodos de patrulla, cobertura y validación de zonas protegidas
 */

import {
  type AxisAlignedRect,
  STATION_ROOM_BY_ID,
} from './SpaceStationConfig';

export type GroundEnemyClassId =
  | 'ASSAULTER'
  | 'RIFLEMAN'
  | 'SHOTGUNNER'
  | 'HEAVY'
  | 'SNIPER'
  | 'SUPPORT_ENGINEER';

export type GroundEnemyAIState =
  | 'PATROL'
  | 'INVESTIGATE'
  | 'CHASE'
  | 'APPROACH'
  | 'COMBAT'
  | 'RETREAT'
  | 'SEEK_COVER'
  | 'RELOAD'
  | 'GUARD'
  | 'STUNNED';

export type GroundEnemyAnimState =
  | 'IDLE'
  | 'WALK'
  | 'RUN'
  | 'AIM'
  | 'PREPARE'
  | 'ATTACK'
  | 'RELOAD'
  | 'HIT'
  | 'STUNNED'
  | 'DEATH';

export const GROUND_ENEMY_AI_STATES: readonly GroundEnemyAIState[] = [
  'PATROL',
  'INVESTIGATE',
  'CHASE',
  'APPROACH',
  'COMBAT',
  'RETREAT',
  'SEEK_COVER',
  'RELOAD',
  'GUARD',
  'STUNNED',
];

export const GROUND_ENEMY_ANIM_STATES: readonly GroundEnemyAnimState[] = [
  'IDLE',
  'WALK',
  'RUN',
  'AIM',
  'PREPARE',
  'ATTACK',
  'RELOAD',
  'HIT',
  'STUNNED',
  'DEATH',
];

export type GroundEnemyWeaponKind = 'MELEE' | 'FIREARM';

export type GroundEnemyTelegraphKind =
  | 'NONE'
  | 'MELEE_SLASH'
  | 'HEAVY_SLAM'
  | 'SNIPER_LASER'
  | 'BARRIER_DEPLOY';

export interface GroundEnemyWeaponSpec {
  readonly id: string;
  readonly name: string;
  readonly kind: GroundEnemyWeaponKind;
  readonly damage: number;
  readonly rangePx: number;
  /** Apertura angular total en grados para golpes cuerpo a cuerpo o dispersión de perdigones. */
  readonly arcDeg: number;
  readonly startupMs: number;
  readonly activeWindowMs: number;
  readonly recoveryMs: number;
  readonly cooldownMs: number;
  readonly knockbackPx: number;
  // Propiedades de armas de fuego
  readonly magSize: number;
  readonly reloadTimeMs: number;
  readonly projectileSpeedPxPerSec: number;
  readonly projectileRadiusPx: number;
  readonly projectileCount: number;
  readonly spreadDeg: number;
  readonly burstCount: number;
  readonly burstIntervalMs: number;
  readonly accuracyJitterDeg: number;
  readonly colorHex: string;
}

export interface GroundEnemyClassSpec {
  readonly id: GroundEnemyClassId;
  readonly name: string;
  readonly shortLabel: string;
  readonly roleSummary: string;
  readonly baseMaxHp: number;
  readonly radiusPx: number;
  readonly walkSpeedPxPerSec: number;
  readonly runSpeedPxPerSec: number;
  readonly knockbackResistance: number;
  readonly visionRangePx: number;
  readonly visionFovDeg: number;
  readonly hearingRangePx: number;
  readonly preferredMinRangePx: number;
  readonly preferredMaxRangePx: number;
  readonly retreatTriggerRangePx: number;
  readonly seekCoverHpRatio: number;
  readonly canTacticalDodge: boolean;
  readonly tacticalDodgeCooldownMs: number;
  readonly maxComboSteps: number;
  readonly telegraphKind: GroundEnemyTelegraphKind;
  readonly weapon: GroundEnemyWeaponSpec;
  readonly primaryColorHex: string;
  readonly accentColorHex: string;
  readonly xpReward: number;
  readonly modulesReward: number;
  readonly partsReward: number;
}

export const GROUND_ENEMY_CLASSES: Readonly<
  Record<GroundEnemyClassId, GroundEnemyClassSpec>
> = {
  ASSAULTER: {
    id: 'ASSAULTER',
    name: 'Asaltante CQC',
    shortLabel: 'ASALTANTE',
    roleSummary:
      'Especialista cuerpo a cuerpo con hoja de energía, esquiva lateral y combos cortos.',
    baseMaxHp: 110,
    radiusPx: 16,
    walkSpeedPxPerSec: 155,
    runSpeedPxPerSec: 228,
    knockbackResistance: 0.15,
    visionRangePx: 440,
    visionFovDeg: 150,
    hearingRangePx: 360,
    preferredMinRangePx: 0,
    preferredMaxRangePx: 58,
    retreatTriggerRangePx: 0,
    seekCoverHpRatio: 0.18,
    canTacticalDodge: true,
    tacticalDodgeCooldownMs: 3200,
    maxComboSteps: 2,
    telegraphKind: 'MELEE_SLASH',
    weapon: {
      id: 'ENEMY_ENERGY_BLADE',
      name: 'Cuchillas de Energía',
      kind: 'MELEE',
      damage: 14,
      rangePx: 66,
      arcDeg: 100,
      startupMs: 210,
      activeWindowMs: 140,
      recoveryMs: 260,
      cooldownMs: 620,
      knockbackPx: 26,
      magSize: 0,
      reloadTimeMs: 0,
      projectileSpeedPxPerSec: 0,
      projectileRadiusPx: 0,
      projectileCount: 0,
      spreadDeg: 0,
      burstCount: 1,
      burstIntervalMs: 0,
      accuracyJitterDeg: 0,
      colorHex: '#f43f5e',
    },
    primaryColorHex: '#e11d48',
    accentColorHex: '#fda4af',
    xpReward: 42,
    modulesReward: 4,
    partsReward: 3,
  },

  RIFLEMAN: {
    id: 'RIFLEMAN',
    name: 'Tirador Táctico',
    shortLabel: 'TIRADOR',
    roleSummary:
      'Mantiene distancia media, dispara ráfagas controladas de rifle de energía, busca cobertura y recarga.',
    baseMaxHp: 105,
    radiusPx: 16,
    walkSpeedPxPerSec: 142,
    runSpeedPxPerSec: 195,
    knockbackResistance: 0.1,
    visionRangePx: 480,
    visionFovDeg: 145,
    hearingRangePx: 400,
    preferredMinRangePx: 165,
    preferredMaxRangePx: 370,
    retreatTriggerRangePx: 115,
    seekCoverHpRatio: 0.35,
    canTacticalDodge: false,
    tacticalDodgeCooldownMs: 0,
    maxComboSteps: 1,
    telegraphKind: 'NONE',
    weapon: {
      id: 'ENEMY_PULSE_RIFLE',
      name: 'Rifle de Energía',
      kind: 'FIREARM',
      damage: 9,
      rangePx: 450,
      arcDeg: 14,
      startupMs: 180,
      activeWindowMs: 280,
      recoveryMs: 220,
      cooldownMs: 1150,
      knockbackPx: 12,
      magSize: 9,
      reloadTimeMs: 1700,
      projectileSpeedPxPerSec: 690,
      projectileRadiusPx: 4,
      projectileCount: 1,
      spreadDeg: 3,
      burstCount: 3,
      burstIntervalMs: 115,
      accuracyJitterDeg: 3.5,
      colorHex: '#38bdf8',
    },
    primaryColorHex: '#0284c7',
    accentColorHex: '#7dd3fc',
    xpReward: 45,
    modulesReward: 4,
    partsReward: 3,
  },

  SHOTGUNNER: {
    id: 'SHOTGUNNER',
    name: 'Escopetero de Brecha',
    shortLabel: 'ESCOPETERO',
    roleSummary:
      'Se aproxima antes de disparar su escopeta de energía de alto daño corto y retrocede tras disparar para reposicionarse.',
    baseMaxHp: 125,
    radiusPx: 17,
    walkSpeedPxPerSec: 150,
    runSpeedPxPerSec: 212,
    knockbackResistance: 0.22,
    visionRangePx: 430,
    visionFovDeg: 145,
    hearingRangePx: 370,
    preferredMinRangePx: 85,
    preferredMaxRangePx: 185,
    retreatTriggerRangePx: 150,
    seekCoverHpRatio: 0.25,
    canTacticalDodge: false,
    tacticalDodgeCooldownMs: 0,
    maxComboSteps: 1,
    telegraphKind: 'NONE',
    weapon: {
      id: 'ENEMY_SCATTER_SHOTGUN',
      name: 'Escopeta de Dispersión',
      kind: 'FIREARM',
      damage: 6,
      rangePx: 235,
      arcDeg: 26,
      startupMs: 230,
      activeWindowMs: 110,
      recoveryMs: 320,
      cooldownMs: 1350,
      knockbackPx: 22,
      magSize: 4,
      reloadTimeMs: 1900,
      projectileSpeedPxPerSec: 620,
      projectileRadiusPx: 4,
      projectileCount: 5,
      spreadDeg: 24,
      burstCount: 1,
      burstIntervalMs: 0,
      accuracyJitterDeg: 2.5,
      colorHex: '#f97316',
    },
    primaryColorHex: '#ea580c',
    accentColorHex: '#fdba74',
    xpReward: 50,
    modulesReward: 5,
    partsReward: 4,
  },

  HEAVY: {
    id: 'HEAVY',
    name: 'Demolición Pesado',
    shortLabel: 'PESADO',
    roleSummary:
      'Blindaje pesado y martillo de impacto con preparación y señal visual clara antes del golpe.',
    baseMaxHp: 230,
    radiusPx: 20,
    walkSpeedPxPerSec: 115,
    runSpeedPxPerSec: 152,
    knockbackResistance: 0.68,
    visionRangePx: 420,
    visionFovDeg: 140,
    hearingRangePx: 360,
    preferredMinRangePx: 0,
    preferredMaxRangePx: 74,
    retreatTriggerRangePx: 0,
    seekCoverHpRatio: 0,
    canTacticalDodge: false,
    tacticalDodgeCooldownMs: 0,
    maxComboSteps: 1,
    telegraphKind: 'HEAVY_SLAM',
    weapon: {
      id: 'ENEMY_IMPACT_HAMMER',
      name: 'Martillo de Impacto',
      kind: 'MELEE',
      damage: 32,
      rangePx: 84,
      arcDeg: 120,
      startupMs: 650,
      activeWindowMs: 170,
      recoveryMs: 520,
      cooldownMs: 1450,
      knockbackPx: 64,
      magSize: 0,
      reloadTimeMs: 0,
      projectileSpeedPxPerSec: 0,
      projectileRadiusPx: 0,
      projectileCount: 0,
      spreadDeg: 0,
      burstCount: 1,
      burstIntervalMs: 0,
      accuracyJitterDeg: 0,
      colorHex: '#f59e0b',
    },
    primaryColorHex: '#d97706',
    accentColorHex: '#fde68a',
    xpReward: 70,
    modulesReward: 7,
    partsReward: 5,
  },

  SNIPER: {
    id: 'SNIPER',
    name: 'Francotirador Óptico',
    shortLabel: 'FRANCOTIRADOR',
    roleSummary:
      'Mantiene larga distancia, apunta mostrando línea láser de advertencia antes de disparar y se reposiciona si el piloto se acerca.',
    baseMaxHp: 90,
    radiusPx: 15,
    walkSpeedPxPerSec: 145,
    runSpeedPxPerSec: 205,
    knockbackResistance: 0.05,
    visionRangePx: 640,
    visionFovDeg: 135,
    hearingRangePx: 420,
    preferredMinRangePx: 270,
    preferredMaxRangePx: 590,
    retreatTriggerRangePx: 215,
    seekCoverHpRatio: 0.35,
    canTacticalDodge: false,
    tacticalDodgeCooldownMs: 0,
    maxComboSteps: 1,
    telegraphKind: 'SNIPER_LASER',
    weapon: {
      id: 'ENEMY_PRECISION_LANCE',
      name: 'Rifle de Precisión',
      kind: 'FIREARM',
      damage: 28,
      rangePx: 640,
      arcDeg: 8,
      startupMs: 820,
      activeWindowMs: 110,
      recoveryMs: 360,
      cooldownMs: 1750,
      knockbackPx: 30,
      magSize: 3,
      reloadTimeMs: 2100,
      projectileSpeedPxPerSec: 1120,
      projectileRadiusPx: 5,
      projectileCount: 1,
      spreadDeg: 0,
      burstCount: 1,
      burstIntervalMs: 0,
      accuracyJitterDeg: 0.6,
      colorHex: '#a855f7',
    },
    primaryColorHex: '#9333ea',
    accentColorHex: '#e9d5ff',
    xpReward: 55,
    modulesReward: 5,
    partsReward: 4,
  },

  SUPPORT_ENGINEER: {
    id: 'SUPPORT_ENGINEER',
    name: 'Ingeniero de Apoyo',
    shortLabel: 'INGENIERO',
    roleSummary:
      'Arma ligera de energía, despliega barreras protectoras temporales y aplica escudo defensivo limitado a aliados cercanos.',
    baseMaxHp: 115,
    radiusPx: 16,
    walkSpeedPxPerSec: 145,
    runSpeedPxPerSec: 196,
    knockbackResistance: 0.15,
    visionRangePx: 470,
    visionFovDeg: 150,
    hearingRangePx: 400,
    preferredMinRangePx: 170,
    preferredMaxRangePx: 350,
    retreatTriggerRangePx: 130,
    seekCoverHpRatio: 0.4,
    canTacticalDodge: false,
    tacticalDodgeCooldownMs: 0,
    maxComboSteps: 1,
    telegraphKind: 'BARRIER_DEPLOY',
    weapon: {
      id: 'ENEMY_SIDEARM_PISTOL',
      name: 'Pistola de Energía',
      kind: 'FIREARM',
      damage: 10,
      rangePx: 390,
      arcDeg: 12,
      startupMs: 160,
      activeWindowMs: 110,
      recoveryMs: 210,
      cooldownMs: 920,
      knockbackPx: 10,
      magSize: 8,
      reloadTimeMs: 1500,
      projectileSpeedPxPerSec: 660,
      projectileRadiusPx: 4,
      projectileCount: 1,
      spreadDeg: 2,
      burstCount: 1,
      burstIntervalMs: 0,
      accuracyJitterDeg: 2.8,
      colorHex: '#2dd4bf',
    },
    primaryColorHex: '#0d9488',
    accentColorHex: '#99f6e4',
    xpReward: 55,
    modulesReward: 6,
    partsReward: 5,
  },
};

export const GROUND_ENEMY_CLASS_LIST: readonly GroundEnemyClassSpec[] =
  Object.values(GROUND_ENEMY_CLASSES);

export function getGroundEnemyClassSpec(
  classId: string
): GroundEnemyClassSpec {
  if (classId in GROUND_ENEMY_CLASSES) {
    return GROUND_ENEMY_CLASSES[classId as GroundEnemyClassId];
  }
  return GROUND_ENEMY_CLASSES.RIFLEMAN;
}

/**
 * Parámetros autoritativos para habilidades del Ingeniero de Apoyo y reglas globales de IA.
 * - No cura indefinidamente (solo aplica un escudo temporal finito con enfriamiento).
 * - No genera enemigos adicionales.
 * - Máximo 1 barrera activa por ingeniero.
 */
export const GROUND_ENEMY_AI_CONFIG = {
  stunDurationOnParryMs: 1850,
  hitReactionDurationMs: 220,
  investigateDurationMs: 4500,
  shotgunPostFireRetreatMs: 1350,
  multiplayerHpBonusPerExtraPlayer: 0.12,
  multiplayerMaxHpBonusRatio: 0.48,
  defaultRespawnDelayMs: 16000,
  maxSimulAttackersPerTarget: 3,
  engineerBarrier: {
    hp: 110,
    durationMs: 6500,
    cooldownMs: 11000,
    widthPx: 68,
    thicknessPx: 14,
    deployDistancePx: 52,
  },
  engineerBuff: {
    shieldAmountHp: 32,
    damageReductionRatio: 0.25,
    durationMs: 5500,
    cooldownMs: 9500,
    rangePx: 260,
  },
} as const;

export function computeScaledGroundEnemyMaxHp(
  baseMaxHp: number,
  connectedPlayerCount: number
): number {
  const extraPlayers = Math.max(0, connectedPlayerCount - 1);
  const bonusRatio = Math.min(
    GROUND_ENEMY_AI_CONFIG.multiplayerMaxHpBonusRatio,
    extraPlayers * GROUND_ENEMY_AI_CONFIG.multiplayerHpBonusPerExtraPlayer
  );
  return Math.round(baseMaxHp * (1 + bonusRatio));
}

export interface GroundEnemySpawnSlotSpec {
  readonly id: string;
  readonly classId: GroundEnemyClassId;
  readonly name: string;
  readonly sectorLabel: string;
  readonly deploymentZone?: 'EXTERIOR' | 'INTERIOR';
  readonly spawnX: number;
  readonly spawnY: number;
  readonly guardAngleRad: number;
  readonly patrolWaypoints: readonly { readonly x: number; readonly y: number }[];
  readonly coverPoints: readonly { readonly x: number; readonly y: number }[];
}

/**
 * Despliegue táctico base equilibrado de las 6 clases en torno a Aegis-Hex:
 *  - 4 unidades en el perímetro EXTERIOR presionando el casco (Oeste, Noroeste, Norte y Este)
 *  - 2 unidades de vanguardia ya infiltradas en pasillos centrales (nunca en salas cerradas,
 *    ni en la zona protegida del Hangar Principal ni en las cápsulas médicas).
 * De este modo siempre existe mayoría exterior antes y durante las invasiones.
 */
export const STATION_GROUND_ENEMY_SPAWN_SLOTS: readonly GroundEnemySpawnSlotSpec[] =
  [
    {
      id: 'GE-ASSAULT-1',
      classId: 'ASSAULTER',
      name: 'Asaltante Khora',
      sectorLabel: 'Rotonda Central (Vanguardia)',
      deploymentZone: 'INTERIOR',
      spawnX: 3040,
      spawnY: 3220,
      guardAngleRad: Math.PI / 2,
      patrolWaypoints: [
        { x: 2940, y: 3220 },
        { x: 3200, y: 3220 },
        { x: 3440, y: 3220 },
        { x: 3200, y: 3150 },
      ],
      coverPoints: [
        { x: 2820, y: 3140 },
        { x: 3580, y: 3140 },
      ],
    },
    {
      id: 'GE-RIFLE-1',
      classId: 'RIFLEMAN',
      name: 'Tirador Vex',
      sectorLabel: 'Perímetro Exterior Oeste',
      deploymentZone: 'EXTERIOR',
      spawnX: 1860,
      spawnY: 2960,
      guardAngleRad: 0,
      patrolWaypoints: [
        { x: 1860, y: 2740 },
        { x: 1860, y: 2960 },
        { x: 1860, y: 3180 },
        { x: 1810, y: 2960 },
      ],
      coverPoints: [
        { x: 1765, y: 2840 },
        { x: 1765, y: 3080 },
      ],
    },
    {
      id: 'GE-SHOTGUN-1',
      classId: 'SHOTGUNNER',
      name: 'Escopetero Krag',
      sectorLabel: 'Corredor Transversal Oeste (Vanguardia)',
      deploymentZone: 'INTERIOR',
      spawnX: 2510,
      spawnY: 3270,
      guardAngleRad: 0,
      patrolWaypoints: [
        { x: 2340, y: 3270 },
        { x: 2660, y: 3270 },
        { x: 2810, y: 3220 },
      ],
      coverPoints: [
        { x: 2300, y: 3230 },
        { x: 2680, y: 3310 },
      ],
    },
    {
      id: 'GE-HEAVY-1',
      classId: 'HEAVY',
      name: 'Pesado Torv',
      sectorLabel: 'Perímetro Exterior Noroeste',
      deploymentZone: 'EXTERIOR',
      spawnX: 1855,
      spawnY: 2220,
      guardAngleRad: 0,
      patrolWaypoints: [
        { x: 1855, y: 2140 },
        { x: 1855, y: 2420 },
        { x: 1810, y: 2260 },
      ],
      coverPoints: [
        { x: 1765, y: 2160 },
        { x: 1765, y: 2380 },
      ],
    },
    {
      id: 'GE-SNIPER-1',
      classId: 'SNIPER',
      name: 'Francotirador Nyx',
      sectorLabel: 'Perímetro Exterior Norte',
      deploymentZone: 'EXTERIOR',
      spawnX: 3630,
      spawnY: 1935,
      guardAngleRad: Math.PI / 2,
      patrolWaypoints: [
        { x: 3530, y: 1935 },
        { x: 3740, y: 1935 },
        { x: 3630, y: 1885 },
      ],
      coverPoints: [
        { x: 3520, y: 1855 },
        { x: 3760, y: 1855 },
      ],
    },
    {
      id: 'GE-ENGINEER-1',
      classId: 'SUPPORT_ENGINEER',
      name: 'Ingeniero Solis',
      sectorLabel: 'Perímetro Exterior Este',
      deploymentZone: 'EXTERIOR',
      spawnX: 4540,
      spawnY: 2960,
      guardAngleRad: Math.PI,
      patrolWaypoints: [
        { x: 4540, y: 2740 },
        { x: 4540, y: 2960 },
        { x: 4540, y: 3180 },
        { x: 4590, y: 2960 },
      ],
      coverPoints: [
        { x: 4635, y: 2840 },
        { x: 4635, y: 3080 },
      ],
    },
  ];

/**
 * Zonas protegidas interiores donde los enemigos terrestres NO pueden entrar ni atacar a pilotos:
 *  - El Hangar Principal (bahías B-1..B-8 y pasarela de embarque, Y >= 3750 en X: 2220..4180)
 *  - Pilotos dentro de una cápsula médica activa en Enfermería
 *  - Pilotos en modo nave (`controlMode === 'SHIP'`)
 */
export const GROUND_PROTECTED_HANGAR_RECT: AxisAlignedRect =
  STATION_ROOM_BY_ID.HANGAR_MAIN.bounds;

export function isPointInGroundProtectedZone(x: number, y: number): boolean {
  return (
    x >= GROUND_PROTECTED_HANGAR_RECT.minX - 18 &&
    x <= GROUND_PROTECTED_HANGAR_RECT.maxX + 18 &&
    y >= GROUND_PROTECTED_HANGAR_RECT.minY - 18 &&
    y <= GROUND_PROTECTED_HANGAR_RECT.maxY + 18
  );
}

export interface GroundBarrierRuntimeSnapshot {
  readonly id: string;
  readonly ownerEnemyId: string;
  readonly x: number;
  readonly y: number;
  readonly angleRad: number;
  readonly widthPx: number;
  readonly thicknessPx: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly remainingMs: number;
}

/**
 * Serialización compacta de barreras temporales desplegadas por Ingenieros de Apoyo:
 * `id|ownerId|x|y|angleRad|widthPx|thicknessPx|hp|maxHp|remainingMs;...`
 */
export function serializeGroundBarriersStateCsv(
  barriers: readonly GroundBarrierRuntimeSnapshot[]
): string {
  return barriers
    .map(
      (b) =>
        `${b.id}|${b.ownerEnemyId}|${Math.round(b.x)}|${Math.round(b.y)}|${b.angleRad.toFixed(2)}|${Math.round(b.widthPx)}|${Math.round(b.thicknessPx)}|${Math.max(0, Math.round(b.hp))}|${Math.round(b.maxHp)}|${Math.max(0, Math.round(b.remainingMs))}`
    )
    .join(';');
}

export function parseGroundBarriersStateCsv(
  csv: string
): GroundBarrierRuntimeSnapshot[] {
  if (!csv || !csv.trim()) return [];
  const items: GroundBarrierRuntimeSnapshot[] = [];
  for (const part of csv.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const [
      id,
      ownerEnemyId,
      xStr,
      yStr,
      angleStr,
      wStr,
      tStr,
      hpStr,
      maxHpStr,
      remStr,
    ] = trimmed.split('|');
    if (!id || !ownerEnemyId) continue;
    items.push({
      id,
      ownerEnemyId,
      x: Number(xStr) || 0,
      y: Number(yStr) || 0,
      angleRad: Number(angleStr) || 0,
      widthPx: Number(wStr) || 68,
      thicknessPx: Number(tStr) || 14,
      hp: Number(hpStr) || 0,
      maxHp: Number(maxHpStr) || 110,
      remainingMs: Number(remStr) || 0,
    });
  }
  return items;
}
