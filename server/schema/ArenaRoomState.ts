import { schema, t, type SchemaType } from '@colyseus/schema';
import { ARENA_CONFIG } from '../../shared/config/ArenaConfig';
import { INITIAL_EVOLUTION_ID } from '../../shared/config/EvolutionConfig';
import { calculateRequiredXpForLevel } from '../../shared/config/ExperienceConfig';
import { PLAYER_BASE_CONFIG } from '../../shared/config/PlayerConfig';
import { SAFE_ZONE_CONFIG } from '../../shared/config/SafeZoneConfig';
import { PILOT_BASE_MAX_HP } from '../../shared/config/SpaceStationConfig';
import { BASE_WEAPON_HEAT_CONFIG } from '../../shared/config/WeaponHeatConfig';
import { MAX_ROOM_PLAYERS } from '../../shared/protocol/GameProtocol';

const INITIAL_LEVEL_XP_REQ = calculateRequiredXpForLevel(1);

/**
 * Sub-esquema de economía, estaciones de Zona Segura y ranuras auxiliares [1]/[2].
 * Separado de PlayerSchema para respetar holgadamente el límite de 63 campos por Schema en Colyseus.
 */
export const PlayerEconomySchema = schema(
  {
    modules: t.uint32().default(0),
    parts: t.uint32().default(0),
    totalModulesEarned: t.uint32().default(0),
    totalPartsEarned: t.uint32().default(0),
    totalModulesSpent: t.uint32().default(0),
    totalPartsSpent: t.uint32().default(0),
    repairsPerformedCount: t.uint16().default(0),
    totalHpRepaired: t.uint32().default(0),
    purchasedSkillIdsCsv: t.string().default(''),
    collectedBossSkillIdsCsv: t.string().default(''),
    isSlot2Unlocked: t.boolean().default(false),
    slot1SkillId: t.string().default(''),
    slot1Status: t.string().default('EMPTY'),
    slot1ActiveRemainingMs: t.uint16().default(0),
    slot1CooldownRemainingMs: t.uint16().default(0),
    slot2SkillId: t.string().default(''),
    slot2Status: t.string().default('LOCKED'),
    slot2ActiveRemainingMs: t.uint16().default(0),
    slot2CooldownRemainingMs: t.uint16().default(0),
    activeAuxSpeedMultiplier: t.number().default(1),
    activeTemporalDamageReductionPct: t.uint8().default(0),
  },
  'PlayerEconomySchema'
);

export type PlayerEconomySchema = SchemaType<typeof PlayerEconomySchema>;

/**
 * Estado sincronizado y autoritativo de cada jugador conectado en la sala Colyseus.
 * Incluye transformada cinemática, salud/daño/reaparición, progresión (nivel/XP/evoluciones),
 * calor de arma, Parry [E], habilidad de evolución [ESPACIO] y sub-esquema de economía/auxiliares.
 */
export const PlayerSchema = schema(
  {
    sessionId: t.string().default(''),
    playerId: t.string().default(''),
    name: t.string().default('Piloto'),
    x: t.number().default(SAFE_ZONE_CONFIG.centerX),
    y: t.number().default(SAFE_ZONE_CONFIG.centerY),
    vx: t.number().default(0),
    vy: t.number().default(0),
    hullRotation: t.number().default(0),
    aimAngle: t.number().default(0),
    colorHex: t.string().default('#38bdf8'),
    colorIndex: t.uint8().default(0),
    isHost: t.boolean().default(false),
    connected: t.boolean().default(true),
    lastProcessedSeq: t.uint32().default(0),
    joinedAtOrder: t.uint16().default(0),
    combatBlocked: t.boolean().default(false),

    // Salud, estados de daño y reaparición cooperativa en Zona Segura
    currentHp: t.uint16().default(PLAYER_BASE_CONFIG.maxHealth),
    maxHp: t.uint16().default(PLAYER_BASE_CONFIG.maxHealth),
    isDefeated: t.boolean().default(false),
    respawnRemainingMs: t.uint16().default(0),
    lastDamageTaken: t.uint16().default(0),
    lastDamageSourceName: t.string().default(''),
    damageSeq: t.uint32().default(0),

    // Nivel, experiencia y progreso hacia el siguiente nivel
    level: t.uint16().default(1),
    currentLevelXp: t.uint32().default(0),
    xpRequiredForNextLevel: t.uint32().default(INITIAL_LEVEL_XP_REQ),
    totalXpAccumulated: t.uint32().default(0),
    polygonsDestroyed: t.uint32().default(0),
    enemiesDefeated: t.uint32().default(0),

    // Árbol de evoluciones (13 tanques, rama excluyente fijada en Nv.5)
    selectedBranch: t.string().default(''),
    currentEvolutionId: t.string().default(INITIAL_EVOLUTION_ID),
    unlockedEvolutionIdsCsv: t.string().default(INITIAL_EVOLUTION_ID),
    hasAvailableEvolution: t.boolean().default(false),

    // Calor del arma y sobrecalentamiento
    weaponHeatTemp: t.number().default(0),
    weaponHeatMax: t.uint16().default(BASE_WEAPON_HEAT_CONFIG.maxTemperature),
    weaponHeatStatus: t.string().default('COLD'),
    weaponHeatOverheated: t.boolean().default(false),
    weaponHeatOverheatCount: t.uint16().default(0),
    shotsFiredCount: t.uint32().default(0),

    // Parry [E]
    parryStatus: t.string().default('READY'),
    parryWindowRemainingMs: t.uint16().default(0),
    parryCooldownRemainingMs: t.uint16().default(0),
    parryPerfectCount: t.uint16().default(0),

    // Habilidad especial de evolución [ESPACIO]
    abilityStatus: t.string().default('LOCKED'),
    abilityActiveRemainingMs: t.uint16().default(0),
    abilityCooldownRemainingMs: t.uint16().default(0),
    abilityShieldCurrent: t.uint16().default(0),
    abilityShieldMax: t.uint16().default(0),
    abilityActivationsCount: t.uint16().default(0),
    effectiveSpeedMultiplier: t.number().default(1),
    effectiveFireRateMultiplier: t.number().default(1),

    // Estación Orbital Aegis-Hex: modo de control, bahía asignada y salud independiente nave/piloto
    controlMode: t.string().default('SHIP'),
    assignedBayIndex: t.uint8().default(0),
    isShipDocked: t.boolean().default(false),
    shipCurrentHp: t.uint16().default(PLAYER_BASE_CONFIG.maxHealth),
    shipMaxHp: t.uint16().default(PLAYER_BASE_CONFIG.maxHealth),
    pilotCurrentHp: t.uint16().default(PILOT_BASE_MAX_HP),
    pilotMaxHp: t.uint16().default(PILOT_BASE_MAX_HP),
    shipX: t.number().default(SAFE_ZONE_CONFIG.centerX),
    shipY: t.number().default(SAFE_ZONE_CONFIG.centerY),
    shipRotation: t.number().default(0),
    calibrationProfileId: t.string().default('STANDARD'),

    // Sub-esquema de Recursos, Estaciones y Habilidades Auxiliares [1] y [2]
    economy: PlayerEconomySchema,
  },
  'PlayerSchema'
);

export type PlayerSchema = SchemaType<typeof PlayerSchema>;

/**
 * Estado sincronizado de cada polígono geométrico del mundo compartido.
 */
export const PolygonSchema = schema(
  {
    id: t.string().default(''),
    polygonType: t.string().default('SQUARE'),
    x: t.number().default(0),
    y: t.number().default(0),
    rotation: t.number().default(0),
    hp: t.uint16().default(50),
    maxHp: t.uint16().default(50),
  },
  'PolygonSchema'
);

export type PolygonSchema = SchemaType<typeof PolygonSchema>;

/**
 * Estado sincronizado de cada tanque enemigo IA del mundo compartido.
 */
export const EnemySchema = schema(
  {
    id: t.string().default(''),
    archetypeId: t.string().default('SENTINEL_SCOUT'),
    x: t.number().default(0),
    y: t.number().default(0),
    hullRotation: t.number().default(0),
    aimAngle: t.number().default(0),
    hp: t.uint16().default(80),
    maxHp: t.uint16().default(80),
    aiState: t.string().default('PATROL'),
    telegraphActive: t.boolean().default(false),
    telegraphProgress: t.number().default(0),
    telegraphRangePx: t.uint16().default(560),
  },
  'EnemySchema'
);

export type EnemySchema = SchemaType<typeof EnemySchema>;

/**
 * Estado sincronizado de proyectiles autoritativos (jugadores aliados y enemigos IA).
 */
export const ProjectileSchema = schema(
  {
    id: t.string().default(''),
    ownerSessionId: t.string().default(''),
    faction: t.string().default('PLAYER'),
    x: t.number().default(0),
    y: t.number().default(0),
    vx: t.number().default(0),
    vy: t.number().default(0),
    radius: t.uint8().default(6),
    colorHex: t.string().default('#38bdf8'),
    shape: t.string().default('CIRCLE'),
    trailLength: t.uint8().default(16),
    isDevastator: t.boolean().default(false),
  },
  'ProjectileSchema'
);

export type ProjectileSchema = SchemaType<typeof ProjectileSchema>;

/**
 * Sub-esquema autoritativo de los sistemas de la Estación Orbital Aegis-Hex (Etapa 4.2: Reactor y Seguridad).
 * Separado de ArenaRoomState para mantener modularidad y respetar el límite de campos por Schema en Colyseus.
 */
export const StationSystemsSchema = schema(
  {
    // Reactor: 4 circuitos configurables (niveles 1..4), energía, temperatura y modos
    shieldsLevel: t.uint8().default(2),
    commsLevel: t.uint8().default(2),
    supportLevel: t.uint8().default(2),
    defenseLevel: t.uint8().default(2),
    reactorCapacityMw: t.uint16().default(160),
    reactorConsumptionMw: t.uint16().default(100),
    reactorReserveMw: t.uint16().default(60),
    reactorTemperatureC: t.number().default(32),
    reactorStatus: t.string().default('NOMINAL'),
    overdriveRemainingMs: t.uint16().default(0),
    overdriveCooldownMs: t.uint16().default(0),
    safeModeRemainingMs: t.uint16().default(0),
    freeStabilizeCooldownMs: t.uint16().default(0),

    // Seguridad: puertas interiores, 6 cámaras, 4 torretas interiores, nivel de alarma y registro de eventos
    forcedOpenDoorsCsv: t.string().default(''),
    lockedDoorsCsv: t.string().default(''),
    activeCamerasCsv: t.string().default('CAM-1,CAM-2,CAM-3,CAM-4,CAM-5,CAM-6'),
    turretStatesCsv: t
      .string()
      .default('TUR-1:STANDBY,TUR-2:STANDBY,TUR-3:STANDBY,TUR-4:STANDBY'),
    securityAlarmLevel: t.string().default('NORMAL'),
    securityLogsJson: t.string().default('[]'),
  },
  'StationSystemsSchema'
);

export type StationSystemsSchema = SchemaType<typeof StationSystemsSchema>;

/**
 * Estado autoritativo compartido de una sala cooperativa privada.
 */
export const ArenaRoomState = schema(
  {
    roomCode: t.string().default(''),
    phase: t.string().default('WAITING'),
    hostSessionId: t.string().default(''),
    maxPlayers: t.uint8().default(MAX_ROOM_PLAYERS),
    worldWidth: t.uint16().default(ARENA_CONFIG.worldWidth),
    worldHeight: t.uint16().default(ARENA_CONFIG.worldHeight),
    safeZoneCenterX: t.uint16().default(SAFE_ZONE_CONFIG.centerX),
    safeZoneCenterY: t.uint16().default(SAFE_ZONE_CONFIG.centerY),
    safeZoneRadius: t.uint16().default(SAFE_ZONE_CONFIG.radiusPx),
    stationLayoutActive: t.boolean().default(false),
    stationSystems: StationSystemsSchema,
    players: t.map(PlayerSchema),
    polygons: t.map(PolygonSchema),
    enemies: t.map(EnemySchema),
    projectiles: t.map(ProjectileSchema),
  },
  'ArenaRoomState'
);

export type ArenaRoomState = SchemaType<typeof ArenaRoomState>;

