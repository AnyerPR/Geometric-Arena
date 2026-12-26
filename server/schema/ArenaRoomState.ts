import { Encoder, schema, t, type SchemaType } from '@colyseus/schema';
import { ARENA_CONFIG } from '../../shared/config/ArenaConfig';
import { INITIAL_EVOLUTION_ID } from '../../shared/config/EvolutionConfig';
import { calculateRequiredXpForLevel } from '../../shared/config/ExperienceConfig';
import { PLAYER_BASE_CONFIG } from '../../shared/config/PlayerConfig';
import { SAFE_ZONE_CONFIG } from '../../shared/config/SafeZoneConfig';
import { PILOT_BASE_MAX_HP } from '../../shared/config/SpaceStationConfig';
import { BASE_WEAPON_HEAT_CONFIG } from '../../shared/config/WeaponHeatConfig';
import { MAX_ROOM_PLAYERS } from '../../shared/protocol/GameProtocol';

if (Encoder.BUFFER_SIZE < 64 * 1024) {
  Encoder.BUFFER_SIZE = 64 * 1024;
}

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

    // Etapa 4.3 — Enfermería (inventario médico personal, cápsula activa y protocolo de emergencia preparado)
    medkitsCount: t.uint8().default(1),
    activeMedicalPodId: t.string().default(''),
    emergencyProtocolId: t.string().default('STANDARD_TRIAGE'),

    // Etapa 4.3 — Arsenal (equipamiento personal del piloto, munición configurada y perfiles guardados)
    unlockedPilotEquipmentCsv: t
      .string()
      .default('PULSE_CARBINE,ENERGY_SWORD,AEGIS_KINETIC_VEST,TACTICAL_SCANNER'),
    equippedWeaponId: t.string().default('PULSE_CARBINE'),
    equippedShieldId: t.string().default('AEGIS_KINETIC_VEST'),
    equippedUtilityId: t.string().default('TACTICAL_SCANNER'),
    configuredAmmoType: t.string().default('STANDARD_CELL'),
    configuredAmmoReserve: t.uint16().default(120),
    activeLoadoutSlotId: t.string().default('ALPHA'),
    savedLoadoutProfilesJson: t.string().default(''),

    // Etapa 4.4 — Laboratorio y Operaciones (muestras personales, investigaciones individuales y progreso de misiones)
    availableLabSamplesCsv: t
      .string()
      .default('SMP-POLY-SQUARE,SMP-ANOM-FLUX'),
    analyzedLabSamplesCsv: t.string().default(''),
    activeResearchId: t.string().default(''),
    activeResearchProgressPct: t.uint8().default(0),
    completedResearchIdsCsv: t.string().default(''),
    activeIndividualMissionIdsCsv: t.string().default(''),
    individualMissionProgressJson: t.string().default('{}'),
    claimedMissionRewardIdsCsv: t.string().default(''),

    // Etapa 5.1 — Combate Terrestre de Pilotos (dos ranuras, munición en cargador, energía/stamina, combos, bloqueo, parada, esquiva e incapacitación)
    equippedMeleeId: t.string().default('ENERGY_SWORD'),
    activePilotWeaponSlot: t.string().default('SLOT_1'),
    pilotMagAmmo: t.uint16().default(24),
    pilotReloadRemainingMs: t.uint16().default(0),
    pilotStamina: t.uint8().default(100),
    pilotAnimState: t.string().default('IDLE'),
    pilotActiveAttackId: t.string().default(''),
    pilotComboStep: t.uint8().default(0),
    pilotComboWindowRemainingMs: t.uint16().default(0),
    pilotAttackCooldownRemainingMs: t.uint16().default(0),
    pilotDodgeRemainingMs: t.uint16().default(0),
    pilotDodgeCooldownRemainingMs: t.uint16().default(0),
    pilotIsBlocking: t.boolean().default(false),
    pilotIncapacitated: t.boolean().default(false),
    pilotRecoveryRemainingMs: t.uint16().default(0),

    // Combate de Nave: Ataque Láser Cuerpo a Cuerpo y Lanzadores Tácticos (Granadas/Minas Aturdidoras)
    shipMeleeCooldownRemainingMs: t.uint16().default(0),
    stunGrenadeCharges: t.uint8().default(2),
    stunGrenadeMaxCharges: t.uint8().default(2),
    stunGrenadeRechargeRemainingMs: t.uint16().default(0),
    stunMineCharges: t.uint8().default(2),
    stunMineMaxCharges: t.uint8().default(2),
    stunMineRechargeRemainingMs: t.uint16().default(0),
    activeStunMinesCount: t.uint8().default(0),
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

    // Habilidad especial de evolución [ESPACIO] (tanque inicial incluye Impulso Cinético)
    abilityStatus: t.string().default('READY'),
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
 * Estado sincronizado de cada meteorito destructible del espacio exterior.
 */
export const MeteoriteSchema = schema(
  {
    id: t.string().default(''),
    variantKey: t.string().default('meteorBrown_med1'),
    tier: t.string().default('MED'),
    color: t.string().default('BROWN'),
    x: t.number().default(0),
    y: t.number().default(0),
    rotation: t.number().default(0),
    radius: t.uint8().default(23),
    hp: t.uint16().default(70),
    maxHp: t.uint16().default(70),
  },
  'MeteoriteSchema'
);

export type MeteoriteSchema = SchemaType<typeof MeteoriteSchema>;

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
    stunRemainingMs: t.uint16().default(0),
    stunTotalMs: t.uint16().default(0),
    slowRemainingMs: t.uint16().default(0),
  },
  'EnemySchema'
);

export type EnemySchema = SchemaType<typeof EnemySchema>;

/**
 * Etapa 5.2 — Estado sincronizado de cada enemigo terrestre IA dentro de Aegis-Hex.
 */
export const GroundEnemySchema = schema(
  {
    id: t.string().default(''),
    classId: t.string().default('RIFLEMAN'),
    name: t.string().default('Enemigo Terrestre'),
    x: t.number().default(0),
    y: t.number().default(0),
    vx: t.number().default(0),
    vy: t.number().default(0),
    facingAngle: t.number().default(0),
    aimAngle: t.number().default(0),
    hp: t.uint16().default(100),
    maxHp: t.uint16().default(100),
    shieldHp: t.uint16().default(0),
    aiState: t.string().default('PATROL'),
    animState: t.string().default('IDLE'),
    weaponId: t.string().default('ENEMY_PULSE_RIFLE'),
    magAmmo: t.uint8().default(0),
    maxMagAmmo: t.uint8().default(0),
    telegraphActive: t.boolean().default(false),
    telegraphKind: t.string().default('NONE'),
    telegraphProgress: t.number().default(0),
    telegraphAngle: t.number().default(0),
    telegraphRangePx: t.uint16().default(0),
    hasDefensiveBuff: t.boolean().default(false),
    isInvasionUnit: t.boolean().default(false),
    stunRemainingMs: t.uint16().default(0),
    stunTotalMs: t.uint16().default(0),
    slowRemainingMs: t.uint16().default(0),
  },
  'GroundEnemySchema'
);

export type GroundEnemySchema = SchemaType<typeof GroundEnemySchema>;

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
 * Estado sincronizado de lanzadores tácticos activos en el mundo (Granadas y Minas Aturdidoras).
 */
export const TacticalDeployableSchema = schema(
  {
    id: t.string().default(''),
    kind: t.string().default('STUN_GRENADE'),
    ownerSessionId: t.string().default(''),
    x: t.number().default(0),
    y: t.number().default(0),
    vx: t.number().default(0),
    vy: t.number().default(0),
    blastRadiusPx: t.uint16().default(168),
    triggerRadiusPx: t.uint16().default(94),
    armed: t.boolean().default(false),
    remainingMs: t.uint16().default(0),
    maxLifetimeMs: t.uint16().default(1000),
  },
  'TacticalDeployableSchema'
);

export type TacticalDeployableSchema = SchemaType<typeof TacticalDeployableSchema>;

/**
 * Sub-esquema autoritativo de los sistemas de la Estación Orbital Aegis-Hex (Etapa 4.2, 4.3, 4.4, 5.1 y 5.2).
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

    // Etapa 4.3 — Enfermería: 4 cápsulas médicas (POD_ID:STATUS:OCCUPANT_SESSION_ID)
    medicalPodsCsv: t
      .string()
      .default(
        'MED-1:AVAILABLE:,MED-2:AVAILABLE:,MED-3:AVAILABLE:,MED-4:AVAILABLE:'
      ),

    // Etapa 4.4 — Laboratorio (proyectos cooperativos de sala e historial de descubrimientos)
    coopProjectsProgressCsv: t
      .string()
      .default(
        'COOP-PROJ-SHIELD-HARMONICS:0,COOP-PROJ-DEEP-ARRAY:0,COOP-PROJ-BIO-ARCHIVE:0'
      ),
    labDiscoveryHistoryJson: t.string().default('[]'),

    // Etapa 4.4 — Comunicaciones (escaneos, anomalías, alertas y mensajes tácticos)
    commsScanBoostRemainingMs: t.uint16().default(0),
    commsSectorScanCooldownMs: t.uint16().default(0),
    commsAnomalyScanCooldownMs: t.uint16().default(0),
    lastScannedSectorId: t.string().default(''),
    decodedAnomalyIdsCsv: t.string().default(''),
    commsHistoryJson: t.string().default('[]'),
    stationAlertsJson: t.string().default('[]'),

    // Etapa 4.4 — Centro de Operaciones (misiones cooperativas de sala, directiva del anfitrión e historial operativo)
    coopMissionsStateCsv: t
      .string()
      .default(
        'MIS-COOP-PERIMETER-SWEEP:AVAILABLE:0,MIS-COOP-HOST-AEGIS-PROTOCOL:AVAILABLE:0,MIS-COOP-HOST-UNIFIED-SYNTHESIS:AVAILABLE:0'
      ),
    activeHostDirectiveId: t.string().default('DIR_STANDARD_READINESS'),
    operationsHistoryJson: t.string().default('[]'),

    // Etapa 5.1 — Objetivos de Entrenamiento Controlados del Arsenal (id|x|y|hp|maxHp|status)
    trainingTargetsStateCsv: t
      .string()
      .default(
        'HOLO-DRONE-1|2335|3440|180|180|ACTIVE;HOLO-DRONE-2|2480|3425|260|260|ACTIVE;HOLO-DRONE-3|2625|3440|200|200|ACTIVE'
      ),

    // Etapa 5.2 — Barreras temporales desplegadas por Ingenieros de Apoyo
    groundBarriersStateCsv: t.string().default(''),
  },
  'StationSystemsSchema'
);

export type StationSystemsSchema = SchemaType<typeof StationSystemsSchema>;

/**
 * Sub-esquema autoritativo de Invasiones, Emergencias y Defensa de Aegis-Hex (Etapa 5.3).
 * Separado de ArenaRoomState y StationSystemsSchema para respetar holgadamente el límite de 63 campos.
 */
export const StationInvasionSchema = schema(
  {
    invasionId: t.string().default(''),
    phase: t.string().default('STANDBY'),
    intensity: t.string().default('NORMAL'),
    threatLevel: t.uint8().default(0),
    phaseRemainingMs: t.uint32().default(0),
    nextInvasionCooldownMs: t.uint32().default(65000),
    activeSectorId: t.string().default(''),
    activeSectorLabel: t.string().default('Estación en Calma'),
    invadersSpawnedTotal: t.uint16().default(0),
    invadersRemaining: t.uint16().default(0),
    invadersDefeated: t.uint16().default(0),
    lightingBlackoutActive: t.boolean().default(false),
    commsBlackoutActive: t.boolean().default(false),
    medicalSupportDegraded: t.boolean().default(false),
    securityBarriersCompromised: t.boolean().default(false),
    breachesJson: t.string().default('[]'),
    sabotagesJson: t.string().default('[]'),
    damagedSystemsJson: t.string().default('[]'),
    objectivesJson: t.string().default('[]'),
    sabotageDevicesJson: t.string().default('[]'),
    participationJson: t.string().default('[]'),
    invasionHistoryJson: t.string().default('[]'),
  },
  'StationInvasionSchema'
);

export type StationInvasionSchema = SchemaType<typeof StationInvasionSchema>;

/**
 * Sub-esquema autoritativo de Misiones, Operaciones Multifase, Contratos y Reputación de Aegis-Hex (Etapa 5.4).
 * Separado de PlayerSchema (63/63) y StationSystemsSchema para mantener holgura de campos Colyseus.
 */
export const StationMissionsProgressionSchema = schema(
  {
    serverClockMs: t.number().default(0),
    dailyCycleId: t.string().default('DAY-0'),
    dailyResetsInMs: t.uint32().default(86400000),
    weeklyCycleId: t.string().default('WEEK-0'),
    weeklyResetsInMs: t.uint32().default(604800000),
    persistenceMode: t.string().default('SESSION_MEMORY_ONLY'),
    activeOperationId: t.string().default(''),
    activeOperationJson: t.string().default('null'),
    completedOperationsCount: t.uint16().default(0),
    coopContributionsJson: t.string().default('[]'),
    roomContractsJson: t.string().default('[]'),
    playersProgressionJson: t.string().default('{}'),
  },
  'StationMissionsProgressionSchema'
);

export type StationMissionsProgressionSchema = SchemaType<
  typeof StationMissionsProgressionSchema
>;

/**
 * Sub-esquema autoritativo de la Campaña Cooperativa por Fases y Puntos de Acceso de Aegis-Hex.
 * Separado de ArenaRoomState / PlayerSchema para respetar holgadamente el límite de 63 campos de Colyseus.
 */
export const StationCampaignSchema = schema(
  {
    active: t.boolean().default(false),
    campaignId: t.string().default('AEGIS_CAMPAIGN_ACT_1'),
    currentPhaseId: t.string().default('PHASE_1_HANGAR_KEY'),
    currentPhaseOrder: t.uint8().default(1),
    keyMissionCompleted: t.boolean().default(false),
    hangarCleared: t.boolean().default(false),
    hangarRespawnDisabled: t.boolean().default(false),
    hangarKeyGranted: t.boolean().default(false),
    hangarDoorUnlocked: t.boolean().default(false),
    hangarLiberated: t.boolean().default(false),
    phaseProgressCurrent: t.uint16().default(0),
    phaseProgressTarget: t.uint16().default(3),
    phasesJson: t.string().default('[]'),
    accessPointsJson: t.string().default('[]'),
    dropshipsJson: t.string().default('[]'),
    lastEventBannerJson: t.string().default(''),
  },
  'StationCampaignSchema'
);

export type StationCampaignSchema = SchemaType<typeof StationCampaignSchema>;

/**
 * Sub-esquema autoritativo de Drops Físicos de Supervivencia Online (piezas, módulos, orbes).
 * Creados, validados en recogida y expirados estrictamente en el servidor.
 */
export const SurvivalWorldDropSchema = schema(
  {
    id: t.string().default(''),
    kind: t.string().default('PARTS'),
    x: t.float32().default(0),
    y: t.float32().default(0),
    parts: t.uint16().default(0),
    modules: t.uint16().default(0),
    orbKind: t.string().default(''),
    label: t.string().default(''),
    colorHex: t.string().default('#fbbf24'),
    remainingMs: t.uint16().default(18000),
  },
  'SurvivalWorldDropSchema'
);

export type SurvivalWorldDropSchema = SchemaType<typeof SurvivalWorldDropSchema>;

/**
 * Sub-esquema autoritativo del estado de Oleadas, Orbes Activos y Cosméticos de Supervivencia Online.
 * Mantiene holgado el límite de 63 campos por esquema de Colyseus.
 */
export const SurvivalWaveSchema = schema(
  {
    active: t.boolean().default(false),
    matchId: t.string().default(''),
    waveNumber: t.uint16().default(1),
    phase: t.string().default('PREPARE'),
    scalingTier: t.uint16().default(0),
    enemyHpMultiplier: t.float32().default(1),
    enemyDamageMultiplier: t.float32().default(1),
    enemiesRemaining: t.uint16().default(0),
    totalEnemies: t.uint16().default(0),
    transitionRemainingMs: t.uint16().default(0),
    bossActive: t.boolean().default(false),
    wavesCompleted: t.uint16().default(0),
    score: t.uint32().default(0),
    enemiesDefeated: t.uint32().default(0),
    bossesDefeated: t.uint16().default(0),
    dropsCollected: t.uint32().default(0),
    orbsCollected: t.uint32().default(0),
    bannerTitle: t.string().default(''),
    bannerSubtitle: t.string().default(''),
    bannerTone: t.string().default('INFO'),
    playerOrbsJson: t.string().default('{}'),
    playerCosmeticsJson: t.string().default('{}'),
  },
  'SurvivalWaveSchema'
);

export type SurvivalWaveSchema = SchemaType<typeof SurvivalWaveSchema>;

/**
 * MECA UNION (Fase 6) — Estado compacto y autoritativo del diseño MECA equipado por cada jugador.
 * Separado de `PlayerSchema` (63/63) y `PlayerEconomySchema` (63/63) para no exceder
 * el límite de 64 campos de Colyseus ni transmitir geometría completa por red.
 * Cada cliente reconstruye determinísticamente la geometría visual a partir de
 * `chassisId` + `slotsCsv` + `currentEvolutionId` usando el catálogo compartido.
 */
export const PlayerMecaLoadoutSchema = schema(
  {
    sessionId: t.string().default(''),
    active: t.boolean().default(false),
    presetId: t.string().default(''),
    presetName: t.string().default(''),
    chassisId: t.string().default(''),
    slotsCsv: t.string().default(''),
    collisionRadiusPx: t.uint8().default(24),
    auxShieldCurrent: t.uint16().default(0),
    auxShieldMax: t.uint16().default(0),
    armorDrPct: t.uint8().default(0),
    revision: t.uint16().default(0),
  },
  'PlayerMecaLoadoutSchema'
);

export type PlayerMecaLoadoutSchema = SchemaType<typeof PlayerMecaLoadoutSchema>;

/**
 * MECA UNION (Fase 6) — Entidad autónoma MECA simulada autoritativamente en servidor
 * (torretas automáticas, drones orbitales y misiles teledirigidos).
 */
export const MecaSubsystemEntitySchema = schema(
  {
    id: t.string().default(''),
    ownerSessionId: t.string().default(''),
    kind: t.string().default('AUTO_TURRET'),
    componentId: t.string().default(''),
    x: t.number().default(0),
    y: t.number().default(0),
    angleRad: t.number().default(0),
    colorHex: t.string().default('#34d399'),
    orbitIndex: t.uint8().default(0),
    isActive: t.boolean().default(true),
  },
  'MecaSubsystemEntitySchema'
);

export type MecaSubsystemEntitySchema = SchemaType<typeof MecaSubsystemEntitySchema>;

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
    invasion: StationInvasionSchema,
    missionsProgression: StationMissionsProgressionSchema,
    campaign: StationCampaignSchema,
    survivalWave: SurvivalWaveSchema,
    players: t.map(PlayerSchema),
    polygons: t.map(PolygonSchema),
    meteorites: t.map(MeteoriteSchema),
    enemies: t.map(EnemySchema),
    groundEnemies: t.map(GroundEnemySchema),
    projectiles: t.map(ProjectileSchema),
    tacticalDeployables: t.map(TacticalDeployableSchema),
    survivalDrops: t.map(SurvivalWorldDropSchema),
    initialProtectionBySessionId: t.map('uint16'),
    playerMecaLoadouts: t.map(PlayerMecaLoadoutSchema),
    mecaSubsystems: t.map(MecaSubsystemEntitySchema),
  },
  'ArenaRoomState'
);

export type ArenaRoomState = SchemaType<typeof ArenaRoomState>;

export function getInitialProtectionRemainingMs(
  state: ArenaRoomState | undefined | null,
  sessionId: string
): number {
  return state?.initialProtectionBySessionId?.get(sessionId) ?? 0;
}

export function setInitialProtectionRemainingMs(
  state: ArenaRoomState | undefined | null,
  sessionId: string,
  remainingMs: number
): void {
  if (!state?.initialProtectionBySessionId) return;
  const clamped = Math.max(0, Math.min(65535, Math.ceil(remainingMs)));
  if (clamped <= 0) {
    if (state.initialProtectionBySessionId.has(sessionId)) {
      state.initialProtectionBySessionId.set(sessionId, 0);
    }
  } else {
    state.initialProtectionBySessionId.set(sessionId, clamped);
  }
}

