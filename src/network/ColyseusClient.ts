import { Client, CloseCode, type Room } from '@colyseus/sdk';
import {
  OfflineStationRoom,
  type OfflineStationRoomOptions,
  type SessionRoomTransportLike,
} from '../offline/OfflineStationRoom';
import { defaultOfflineProgressStore } from '../offline/OfflineProgressStore';
import { ARENA_CONFIG } from '../../shared/config/ArenaConfig';
import { INITIAL_EVOLUTION_ID } from '../../shared/config/EvolutionConfig';
import { calculateRequiredXpForLevel } from '../../shared/config/ExperienceConfig';
import { PLAYER_BASE_CONFIG } from '../../shared/config/PlayerConfig';
import { SAFE_ZONE_CONFIG } from '../../shared/config/SafeZoneConfig';
import {
  SURVIVAL_ORBS_BY_KIND,
  type SurvivalDropKind,
  type SurvivalHudSnapshot,
  type SurvivalOrbKind,
  type SurvivalWavePhase,
} from '../../shared/config/SurvivalConfig';
import {
  DEFAULT_AVAILABLE_LAB_SAMPLE_IDS,
  DEFAULT_UNLOCKED_PILOT_EQUIPMENT_IDS,
  getShipCalibrationProfileById,
  isValidCoopResearchProjectId,
  isValidHostOperationDirectiveId,
  isValidLabSampleId,
  isValidMedicalEmergencyProtocolId,
  isValidMedicalPodId,
  isValidPilotActiveWeaponSlot,
  isValidPilotAmmoTypeId,
  isValidPilotAnimState,
  isValidPilotLoadoutProfileSlotId,
  isValidPilotMeleeId,
  isValidPilotShieldId,
  isValidPilotUtilityId,
  isValidPilotWeaponId,
  isValidResearchNodeId,
  isValidSecurityTurretId,
  isValidStationAnomalySignalId,
  isValidStationMissionId,
  isValidStationScanSectorId,
  parseTrainingTargetsStateCsv,
  PILOT_BASE_MAX_HP,
  PILOT_MOVEMENT_COMBAT_CONFIG,
  STATION_COOP_PROJECTS_CATALOG,
  STATION_INTERIOR_TURRETS,
  STATION_MEDICAL_PODS,
  STATION_MISSIONS_CATALOG,
  STATION_REACTOR_CONFIG,
  STATION_SECURITY_CAMERAS,
  type CommsHistoryEventEntry,
  type CoopResearchProjectId,
  type HostOperationDirectiveId,
  type LabDiscoveryLogEntry,
  type LabSampleId,
  type MedicalEmergencyProtocolId,
  type MedicalPodId,
  type MedicalPodStatus,
  type OperationsHistoryEntry,
  type PilotActiveWeaponSlot,
  type PilotAmmoTypeId,
  type PilotAnimState,
  type PilotEquipmentItemId,
  type PilotLoadoutProfileSlotId,
  type PilotMeleeId,
  type PilotSavedLoadoutProfile,
  type PilotShieldId,
  type PilotUtilityId,
  type PilotWeaponId,
  type ReactorCircuitId,
  type ReactorCircuitLevel,
  type ReactorOperationalMode,
  type ResearchNodeId,
  type SecurityAlarmLevel,
  type SecurityCameraId,
  type SecurityDoorControlMode,
  type SecurityEventLogEntry,
  type SecurityTurretId,
  type SecurityTurretState,
  type ShipCalibrationProfileId,
  type StationAlertEntry,
  type StationAnomalySignalId,
  type StationMissionId,
  type StationMissionStatus,
  type StationScanSectorId,
  type TrainingTargetRuntimeSnapshot,
} from '../../shared/config/SpaceStationConfig';
import {
  parseGroundBarriersStateCsv,
  type GroundBarrierRuntimeSnapshot,
  type GroundEnemyAIState,
  type GroundEnemyAnimState,
} from '../../shared/config/GroundEnemyConfig';
import {
  type AnyGroundEnemyClassId,
  type ExtendedGroundEnemyTelegraphKind,
  type InvasionBreachSnapshot,
  type InvasionDamagedSystemSnapshot,
  type InvasionHistoryEntry,
  type InvasionIntensity,
  type InvasionObjectiveSnapshot,
  type InvasionPhase,
  type InvasionPlayerParticipationSnapshot,
  type InvasionSabotageDeviceSnapshot,
  type InvasionSabotageSnapshot,
} from '../../shared/config/StationInvasionConfig';
import { BASE_WEAPON_HEAT_CONFIG } from '../../shared/config/WeaponHeatConfig';
import {
  computeServerContractCycleInfo,
  hydratePlayerProgressionFromWire,
  type AegisPersistenceMode,
  type CompactPlayerProgressionWire,
  type CoopContributionSummaryEntry,
  type PlayerProgressionSummarySnapshot,
  type RoomOperationRuntimeSnapshot,
} from '../../shared/config/StationMissionProgressionConfig';
import {
  CAMPAIGN_ID_ACT_1,
  INITIAL_CAMPAIGN_HUD_STATE,
  type CampaignAccessPointSnapshot,
  type CampaignBannerSnapshot,
  type CampaignDropshipSnapshot,
  type CampaignHudStateSnapshot,
  type CampaignPhaseId,
  type CampaignPhaseSnapshot,
} from '../../shared/config/StationCampaignConfig';
import {
  ARENA_ROOM_NAME,
  buildColyseusEndpointsFromUrl,
  DEFAULT_PRODUCTION_COLYSEUS_URL,
  isValidRoomCode,
  MAX_ROOM_PLAYERS,
  normalizeRoomCode,
  PHASE1_MESSAGE_TYPES,
  resolveColyseusEndpointsForContext,
  sanitizePlayerName,
  type ArsenalActionPayload,
  type CampaignActionPayload,
  type CommunicationsActionPayload,
  type EmbarkResultPayload,
  type EvolutionResultPayload,
  type InfirmaryActionPayload,
  type InvasionActionPayload,
  type LaboratoryActionPayload,
  type MissionProgressionActionPayload,
  type OnlineActionFeedbackPayload,
  type OnlineCombatEventPayload,
  type OnlineRoomPhase,
  type ShipCombatActionPayload,
  type OperationsActionPayload,
  type Phase1PlayerInputPayload,
  type PilotCombatActionPayload,
  type PlayerControlMode,
  type PlayerToggleEmbarkPayload,
  type ReactorControlActionType,
  type RoomErrorPayload,
  type RoomResolveResponse,
  type SecuritySetDoorPayload,
  type SecuritySetSystemPayload,
} from '../../shared/protocol/GameProtocol';
import {
  type AuxiliarySkillSlotKey,
  type AuxiliarySlotStatus,
  type EnemyAIState,
  type EnemyArchetypeId,
  type ParryStatus,
  type PolygonType,
  type ProjectileShapeType,
  type SelectableEvolutionBranch,
  type SpecialAbilityStatus,
  type WeaponHeatStatus,
} from '../../shared/types/SimulationTypes';

export type OnlineConnectionState =
  | 'IDLE'
  | 'CONNECTING'
  | 'CONNECTED'
  | 'RECONNECTING'
  | 'DISCONNECTED'
  | 'ERROR';

export interface OnlinePlayerSnapshot {
  readonly sessionId: string;
  readonly playerId: string;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly hullRotation: number;
  readonly aimAngle: number;
  readonly colorHex: string;
  readonly colorIndex: number;
  readonly isHost: boolean;
  readonly connected: boolean;
  readonly lastProcessedSeq: number;
  readonly joinedAtOrder: number;
  readonly combatBlocked: boolean;

  // Salud y reaparición cooperativa
  readonly currentHp: number;
  readonly maxHp: number;
  readonly isDefeated: boolean;
  readonly respawnRemainingMs: number;
  readonly initialProtectionRemainingMs: number;
  readonly lastDamageTaken: number;
  readonly lastDamageSourceName: string | null;
  readonly damageSeq: number;

  // Nivel y experiencia
  readonly level: number;
  readonly currentLevelXp: number;
  readonly xpRequiredForNextLevel: number;
  readonly totalXpAccumulated: number;
  readonly polygonsDestroyed: number;
  readonly enemiesDefeated: number;

  // Árbol de evoluciones (13 tanques)
  readonly selectedBranch: SelectableEvolutionBranch | null;
  readonly currentEvolutionId: string;
  readonly unlockedEvolutionIds: readonly string[];
  readonly hasAvailableEvolution: boolean;

  // Calor del arma y sobrecalentamiento
  readonly weaponHeatTemp: number;
  readonly weaponHeatMax: number;
  readonly weaponHeatStatus: WeaponHeatStatus;
  readonly weaponHeatOverheated: boolean;
  readonly weaponHeatOverheatCount: number;
  readonly shotsFiredCount: number;

  // Parry [E]
  readonly parryStatus: ParryStatus;
  readonly parryWindowRemainingMs: number;
  readonly parryCooldownRemainingMs: number;
  readonly parryPerfectCount: number;

  // Habilidad especial [ESPACIO]
  readonly abilityStatus: SpecialAbilityStatus;
  readonly abilityActiveRemainingMs: number;
  readonly abilityCooldownRemainingMs: number;
  readonly abilityShieldCurrent: number;
  readonly abilityShieldMax: number;
  readonly abilityActivationsCount: number;
  readonly effectiveSpeedMultiplier: number;
  readonly effectiveFireRateMultiplier: number;

  // Recursos, estaciones y habilidades auxiliares [1]/[2]
  readonly modules: number;
  readonly parts: number;
  readonly totalModulesEarned: number;
  readonly totalPartsEarned: number;
  readonly totalModulesSpent: number;
  readonly totalPartsSpent: number;
  readonly repairsPerformedCount: number;
  readonly totalHpRepaired: number;
  readonly purchasedSkillIds: readonly string[];
  readonly collectedBossSkillIds: readonly string[];
  readonly isSlot2Unlocked: boolean;
  readonly slot1SkillId: string | null;
  readonly slot1Status: AuxiliarySlotStatus;
  readonly slot1ActiveRemainingMs: number;
  readonly slot1CooldownRemainingMs: number;
  readonly slot2SkillId: string | null;
  readonly slot2Status: AuxiliarySlotStatus;
  readonly slot2ActiveRemainingMs: number;
  readonly slot2CooldownRemainingMs: number;
  readonly activeAuxSpeedMultiplier: number;
  readonly activeTemporalDamageReductionPct: number;

  // Estación Orbital Aegis-Hex: modo nave/piloto, bahía asignada y salud independiente
  readonly controlMode: PlayerControlMode;
  readonly assignedBayIndex: number;
  readonly isShipDocked: boolean;
  readonly shipCurrentHp: number;
  readonly shipMaxHp: number;
  readonly pilotCurrentHp: number;
  readonly pilotMaxHp: number;
  readonly shipX: number;
  readonly shipY: number;
  readonly shipRotation: number;
  readonly calibrationProfileId: ShipCalibrationProfileId;

  // Etapa 4.3 — Enfermería y Arsenal (inventario médico y perfil personal del piloto)
  readonly medkitsCount: number;
  readonly activeMedicalPodId: MedicalPodId | null;
  readonly emergencyProtocolId: MedicalEmergencyProtocolId;
  readonly unlockedPilotEquipmentIds: readonly PilotEquipmentItemId[];
  readonly equippedWeaponId: PilotWeaponId | '';
  readonly equippedShieldId: PilotShieldId;
  readonly equippedUtilityId: PilotUtilityId;
  readonly configuredAmmoType: PilotAmmoTypeId;
  readonly configuredAmmoReserve: number;
  readonly activeLoadoutSlotId: PilotLoadoutProfileSlotId;
  readonly savedLoadoutProfiles: Partial<
    Record<PilotLoadoutProfileSlotId, PilotSavedLoadoutProfile>
  >;

  // Etapa 4.4 — Laboratorio y Misiones Individuales del Centro de Operaciones
  readonly availableLabSampleIds: readonly LabSampleId[];
  readonly analyzedLabSampleIds: readonly LabSampleId[];
  readonly activeResearchId: ResearchNodeId | null;
  readonly activeResearchProgressPct: number;
  readonly completedResearchIds: readonly ResearchNodeId[];
  readonly activeIndividualMissionIds: readonly StationMissionId[];
  readonly individualMissionProgressById: Readonly<Record<string, number>>;
  readonly claimedMissionRewardIds: readonly StationMissionId[];

  // Etapa 5.1 — Combate Terrestre de Pilotos
  readonly equippedMeleeId: PilotMeleeId | '';
  readonly activePilotWeaponSlot: PilotActiveWeaponSlot;
  readonly pilotMagAmmo: number;
  readonly pilotReloadRemainingMs: number;
  readonly pilotStamina: number;
  readonly pilotMaxStamina: number;
  readonly pilotAnimState: PilotAnimState;
  readonly pilotActiveAttackId: string;
  readonly pilotComboStep: number;
  readonly pilotComboWindowRemainingMs: number;
  readonly pilotAttackCooldownRemainingMs: number;
  readonly pilotDodgeRemainingMs: number;
  readonly pilotDodgeCooldownRemainingMs: number;
  readonly pilotIsBlocking: boolean;
  readonly pilotIncapacitated: boolean;
  readonly pilotRecoveryRemainingMs: number;
  readonly shipMeleeCooldownRemainingMs: number;
  readonly stunGrenadeCharges: number;
  readonly stunGrenadeMaxCharges: number;
  readonly stunGrenadeRechargeRemainingMs: number;
  readonly stunMineCharges: number;
  readonly stunMineMaxCharges: number;
  readonly stunMineRechargeRemainingMs: number;
  readonly activeStunMinesCount: number;
}

export interface OnlineMedicalPodSnapshot {
  readonly id: MedicalPodId;
  readonly status: MedicalPodStatus;
  readonly occupantSessionId: string | null;
}

export interface OnlinePolygonSnapshot {
  readonly id: string;
  readonly polygonType: PolygonType;
  readonly x: number;
  readonly y: number;
  readonly rotation: number;
  readonly hp: number;
  readonly maxHp: number;
}

export interface OnlineMeteoriteSnapshot {
  readonly id: string;
  readonly variantKey: string;
  readonly tier: 'BIG' | 'MED' | 'SMALL' | 'TINY';
  readonly color: 'BROWN' | 'GREY';
  readonly x: number;
  readonly y: number;
  readonly rotation: number;
  readonly radius: number;
  readonly hp: number;
  readonly maxHp: number;
}

export interface OnlineEnemySnapshot {
  readonly id: string;
  readonly archetypeId: EnemyArchetypeId;
  readonly x: number;
  readonly y: number;
  readonly hullRotation: number;
  readonly aimAngle: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly aiState: EnemyAIState;
  readonly telegraphActive: boolean;
  readonly telegraphProgress: number;
  readonly telegraphRangePx: number;
  readonly stunRemainingMs: number;
  readonly stunTotalMs: number;
  readonly slowRemainingMs: number;
}

export interface OnlineGroundEnemySnapshot {
  readonly id: string;
  readonly classId: AnyGroundEnemyClassId;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly facingAngle: number;
  readonly aimAngle: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly shieldHp: number;
  readonly aiState: GroundEnemyAIState;
  readonly animState: GroundEnemyAnimState;
  readonly weaponId: string;
  readonly magAmmo: number;
  readonly maxMagAmmo: number;
  readonly telegraphActive: boolean;
  readonly telegraphKind: ExtendedGroundEnemyTelegraphKind;
  readonly telegraphProgress: number;
  readonly telegraphAngle: number;
  readonly telegraphRangePx: number;
  readonly hasDefensiveBuff: boolean;
  readonly isInvasionUnit: boolean;
  readonly stunRemainingMs?: number;
  readonly stunTotalMs?: number;
  readonly slowRemainingMs?: number;
}

export interface OnlineTacticalDeployableSnapshot {
  readonly id: string;
  readonly kind: 'STUN_GRENADE' | 'STUN_MINE';
  readonly ownerSessionId: string;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly blastRadiusPx: number;
  readonly triggerRadiusPx: number;
  readonly armed: boolean;
  readonly remainingMs: number;
  readonly maxLifetimeMs: number;
}

export interface OnlineInvasionSnapshot {
  readonly invasionId: string;
  readonly phase: InvasionPhase;
  readonly intensity: InvasionIntensity;
  readonly threatLevel: number;
  readonly phaseRemainingMs: number;
  readonly nextInvasionCooldownMs: number;
  readonly activeSectorId: string;
  readonly activeSectorLabel: string;
  readonly invadersSpawnedTotal: number;
  readonly invadersRemaining: number;
  readonly invadersDefeated: number;
  readonly breaches: readonly InvasionBreachSnapshot[];
  readonly sabotages: readonly InvasionSabotageSnapshot[];
  readonly damagedSystems: readonly InvasionDamagedSystemSnapshot[];
  readonly objectives: readonly InvasionObjectiveSnapshot[];
  readonly sabotageDevices: readonly InvasionSabotageDeviceSnapshot[];
  readonly participation: readonly InvasionPlayerParticipationSnapshot[];
  readonly history: readonly InvasionHistoryEntry[];
  readonly lightingBlackoutActive: boolean;
  readonly commsBlackoutActive: boolean;
  readonly medicalSupportDegraded: boolean;
  readonly securityBarriersCompromised: boolean;
}

export interface OnlineMissionProgressionSnapshot {
  readonly serverClockMs: number;
  readonly dailyCycleId: string;
  readonly dailyResetsInMs: number;
  readonly weeklyCycleId: string;
  readonly weeklyResetsInMs: number;
  readonly persistenceMode: AegisPersistenceMode;
  readonly activeOperationId: string;
  readonly activeOperation: RoomOperationRuntimeSnapshot | null;
  readonly completedOperationsCount: number;
  readonly coopContributions: readonly CoopContributionSummaryEntry[];
  readonly playersByPlayerId: Readonly<
    Record<string, PlayerProgressionSummarySnapshot>
  >;
}

export interface OnlineProjectileSnapshot {
  readonly id: string;
  readonly ownerSessionId: string;
  readonly faction: 'PLAYER' | 'ENEMY' | 'PILOT' | 'GROUND_ENEMY';
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly radius: number;
  readonly colorHex: string;
  readonly shape: ProjectileShapeType;
  readonly trailLength: number;
  readonly isDevastator: boolean;
}

export interface OnlineCoopMissionSnapshot {
  readonly status: StationMissionStatus;
  readonly progress: number;
}

export interface OnlineStationSystemsSnapshot {
  readonly shieldsLevel: ReactorCircuitLevel;
  readonly commsLevel: ReactorCircuitLevel;
  readonly supportLevel: ReactorCircuitLevel;
  readonly defenseLevel: ReactorCircuitLevel;
  readonly reactorCapacityMw: number;
  readonly reactorConsumptionMw: number;
  readonly reactorReserveMw: number;
  readonly reactorTemperatureC: number;
  readonly reactorStatus: ReactorOperationalMode;
  readonly overdriveRemainingMs: number;
  readonly overdriveCooldownMs: number;
  readonly safeModeRemainingMs: number;
  readonly freeStabilizeCooldownMs: number;
  readonly forcedOpenDoorIds: readonly string[];
  readonly lockedDoorIds: readonly string[];
  readonly activeCameraIds: readonly SecurityCameraId[];
  readonly turretStatesById: Readonly<Record<SecurityTurretId, SecurityTurretState>>;
  readonly securityAlarmLevel: SecurityAlarmLevel;
  readonly securityLogs: readonly SecurityEventLogEntry[];
  readonly medicalPodsById: Readonly<
    Record<MedicalPodId, OnlineMedicalPodSnapshot>
  >;

  // Etapa 4.4 — Laboratorio, Comunicaciones y Centro de Operaciones (estado compartido de sala)
  readonly coopProjectsProgressById: Readonly<
    Record<CoopResearchProjectId, number>
  >;
  readonly labDiscoveryHistory: readonly LabDiscoveryLogEntry[];
  readonly commsScanBoostRemainingMs: number;
  readonly commsSectorScanCooldownMs: number;
  readonly commsAnomalyScanCooldownMs: number;
  readonly lastScannedSectorId: StationScanSectorId | null;
  readonly decodedAnomalyIds: readonly StationAnomalySignalId[];
  readonly commsHistory: readonly CommsHistoryEventEntry[];
  readonly stationAlerts: readonly StationAlertEntry[];
  readonly coopMissionsById: Readonly<
    Record<StationMissionId, OnlineCoopMissionSnapshot>
  >;
  readonly activeHostDirectiveId: HostOperationDirectiveId;
  readonly operationsHistory: readonly OperationsHistoryEntry[];

  // Etapa 5.1 — Objetivos Holográficos de Entrenamiento en el Arsenal
  readonly trainingTargetsStateCsv: string;
  readonly trainingTargets: readonly TrainingTargetRuntimeSnapshot[];

  // Etapa 5.2 — Barreras Energéticas Temporales de Ingenieros de Apoyo
  readonly groundBarriersStateCsv: string;
  readonly groundBarriers: readonly GroundBarrierRuntimeSnapshot[];
}

export interface OnlineSurvivalDropSnapshot {
  readonly id: string;
  readonly kind: SurvivalDropKind;
  readonly x: number;
  readonly y: number;
  readonly parts: number;
  readonly modules: number;
  readonly orbKind: SurvivalOrbKind | null;
  readonly label: string;
  readonly colorHex: string;
  readonly remainingMs: number;
}

export interface OnlinePlayerMecaLoadoutSnapshot {
  readonly sessionId: string;
  readonly active: boolean;
  readonly presetId: string;
  readonly presetName: string;
  readonly chassisId: string;
  readonly slotsCsv: string;
  readonly collisionRadiusPx: number;
  readonly auxShieldCurrent: number;
  readonly auxShieldMax: number;
  readonly armorDrPct: number;
  readonly revision: number;
}

export interface OnlineMecaSubsystemSnapshot {
  readonly id: string;
  readonly ownerSessionId: string;
  readonly kind: 'AUTO_TURRET' | 'ORBITAL_DRONE' | 'HOMING_MISSILE';
  readonly componentId: string;
  readonly x: number;
  readonly y: number;
  readonly angleRad: number;
  readonly colorHex: string;
  readonly orbitIndex: number;
  readonly isActive: boolean;
}

export interface OnlineSessionSnapshot {
  readonly connectionState: OnlineConnectionState;
  readonly roomCode: string;
  readonly roomId: string;
  readonly phase: OnlineRoomPhase;
  readonly localSessionId: string;
  readonly hostSessionId: string;
  readonly isLocalHost: boolean;
  readonly maxPlayers: number;
  readonly worldWidth: number;
  readonly worldHeight: number;
  readonly safeZoneCenterX: number;
  readonly safeZoneCenterY: number;
  readonly safeZoneRadius: number;
  readonly stationLayoutActive: boolean;
  readonly stationSystems: OnlineStationSystemsSnapshot;
  readonly invasion: OnlineInvasionSnapshot;
  readonly missionsProgression: OnlineMissionProgressionSnapshot;
  readonly campaign: CampaignHudStateSnapshot;
  readonly survival: SurvivalHudSnapshot | null;
  readonly survivalDrops: readonly OnlineSurvivalDropSnapshot[];
  readonly playerOrbsBySession: Readonly<
    Record<
      string,
      readonly {
        readonly kind: SurvivalOrbKind;
        readonly polarity: 'POSITIVE' | 'NEGATIVE';
        readonly remainingMs: number;
        readonly durationMs: number;
      }[]
    >
  >;
  readonly playerCosmeticsBySession: Readonly<
    Record<string, { readonly skinId: string; readonly trailId: string }>
  >;
  readonly playerMecaLoadoutsBySession: Readonly<
    Record<string, OnlinePlayerMecaLoadoutSnapshot>
  >;
  readonly mecaSubsystems: readonly OnlineMecaSubsystemSnapshot[];
  readonly players: readonly OnlinePlayerSnapshot[];
  readonly polygons: readonly OnlinePolygonSnapshot[];
  readonly meteorites: readonly OnlineMeteoriteSnapshot[];
  readonly enemies: readonly OnlineEnemySnapshot[];
  readonly groundEnemies: readonly OnlineGroundEnemySnapshot[];
  readonly projectiles: readonly OnlineProjectileSnapshot[];
  readonly tacticalDeployables: readonly OnlineTacticalDeployableSnapshot[];
  readonly errorMessage: string | null;
  readonly noticeMessage: string | null;
  readonly isLocalOffline: boolean;
  readonly serverEndpointLabel: string;
}

interface RawColyseusPlayerEconomyState {
  modules?: number;
  parts?: number;
  totalModulesEarned?: number;
  totalPartsEarned?: number;
  totalModulesSpent?: number;
  totalPartsSpent?: number;
  repairsPerformedCount?: number;
  totalHpRepaired?: number;
  purchasedSkillIdsCsv?: string;
  collectedBossSkillIdsCsv?: string;
  isSlot2Unlocked?: boolean;
  slot1SkillId?: string;
  slot1Status?: string;
  slot1ActiveRemainingMs?: number;
  slot1CooldownRemainingMs?: number;
  slot2SkillId?: string;
  slot2Status?: string;
  slot2ActiveRemainingMs?: number;
  slot2CooldownRemainingMs?: number;
  activeAuxSpeedMultiplier?: number;
  activeTemporalDamageReductionPct?: number;
  medkitsCount?: number;
  activeMedicalPodId?: string;
  emergencyProtocolId?: string;
  unlockedPilotEquipmentCsv?: string;
  equippedWeaponId?: string;
  equippedShieldId?: string;
  equippedUtilityId?: string;
  configuredAmmoType?: string;
  configuredAmmoReserve?: number;
  activeLoadoutSlotId?: string;
  savedLoadoutProfilesJson?: string;
  availableLabSamplesCsv?: string;
  analyzedLabSamplesCsv?: string;
  activeResearchId?: string;
  activeResearchProgressPct?: number;
  completedResearchIdsCsv?: string;
  activeIndividualMissionIdsCsv?: string;
  individualMissionProgressJson?: string;
  claimedMissionRewardIdsCsv?: string;
  equippedMeleeId?: string;
  activePilotWeaponSlot?: string;
  pilotMagAmmo?: number;
  pilotReloadRemainingMs?: number;
  pilotStamina?: number;
  pilotAnimState?: string;
  pilotActiveAttackId?: string;
  pilotComboStep?: number;
  pilotComboWindowRemainingMs?: number;
  pilotAttackCooldownRemainingMs?: number;
  pilotDodgeRemainingMs?: number;
  pilotDodgeCooldownRemainingMs?: number;
  pilotIsBlocking?: boolean;
  pilotIncapacitated?: boolean;
  pilotRecoveryRemainingMs?: number;
  shipMeleeCooldownRemainingMs?: number;
  stunGrenadeCharges?: number;
  stunGrenadeMaxCharges?: number;
  stunGrenadeRechargeRemainingMs?: number;
  stunMineCharges?: number;
  stunMineMaxCharges?: number;
  stunMineRechargeRemainingMs?: number;
  activeStunMinesCount?: number;
}

interface RawColyseusPlayerState {
  sessionId?: string;
  playerId?: string;
  name?: string;
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  hullRotation?: number;
  aimAngle?: number;
  colorHex?: string;
  colorIndex?: number;
  isHost?: boolean;
  connected?: boolean;
  lastProcessedSeq?: number;
  joinedAtOrder?: number;
  combatBlocked?: boolean;

  currentHp?: number;
  maxHp?: number;
  isDefeated?: boolean;
  respawnRemainingMs?: number;
  initialProtectionRemainingMs?: number;
  lastDamageTaken?: number;
  lastDamageSourceName?: string;
  damageSeq?: number;

  level?: number;
  currentLevelXp?: number;
  xpRequiredForNextLevel?: number;
  totalXpAccumulated?: number;
  polygonsDestroyed?: number;
  enemiesDefeated?: number;

  selectedBranch?: string;
  currentEvolutionId?: string;
  unlockedEvolutionIdsCsv?: string;
  hasAvailableEvolution?: boolean;

  weaponHeatTemp?: number;
  weaponHeatMax?: number;
  weaponHeatStatus?: string;
  weaponHeatOverheated?: boolean;
  weaponHeatOverheatCount?: number;
  shotsFiredCount?: number;

  parryStatus?: string;
  parryWindowRemainingMs?: number;
  parryCooldownRemainingMs?: number;
  parryPerfectCount?: number;

  abilityStatus?: string;
  abilityActiveRemainingMs?: number;
  abilityCooldownRemainingMs?: number;
  abilityShieldCurrent?: number;
  abilityShieldMax?: number;
  abilityActivationsCount?: number;
  effectiveSpeedMultiplier?: number;
  effectiveFireRateMultiplier?: number;

  controlMode?: string;
  assignedBayIndex?: number;
  isShipDocked?: boolean;
  shipCurrentHp?: number;
  shipMaxHp?: number;
  pilotCurrentHp?: number;
  pilotMaxHp?: number;
  shipX?: number;
  shipY?: number;
  shipRotation?: number;
  calibrationProfileId?: string;

  economy?: RawColyseusPlayerEconomyState;
}

interface RawColyseusPolygonState {
  id?: string;
  polygonType?: string;
  x?: number;
  y?: number;
  rotation?: number;
  hp?: number;
  maxHp?: number;
}

interface RawColyseusEnemyState {
  id?: string;
  archetypeId?: string;
  x?: number;
  y?: number;
  hullRotation?: number;
  aimAngle?: number;
  hp?: number;
  maxHp?: number;
  aiState?: string;
  telegraphActive?: boolean;
  telegraphProgress?: number;
  telegraphRangePx?: number;
  stunRemainingMs?: number;
  stunTotalMs?: number;
  slowRemainingMs?: number;
}

interface RawColyseusGroundEnemyState {
  id?: string;
  classId?: string;
  name?: string;
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  facingAngle?: number;
  aimAngle?: number;
  hp?: number;
  maxHp?: number;
  shieldHp?: number;
  aiState?: string;
  animState?: string;
  weaponId?: string;
  magAmmo?: number;
  maxMagAmmo?: number;
  telegraphActive?: boolean;
  telegraphKind?: string;
  telegraphProgress?: number;
  telegraphAngle?: number;
  telegraphRangePx?: number;
  hasDefensiveBuff?: boolean;
  isInvasionUnit?: boolean;
  stunRemainingMs?: number;
  stunTotalMs?: number;
  slowRemainingMs?: number;
}

interface RawColyseusMeteoriteState {
  id?: string;
  variantKey?: string;
  tier?: string;
  color?: string;
  x?: number;
  y?: number;
  rotation?: number;
  radius?: number;
  hp?: number;
  maxHp?: number;
}

interface RawColyseusTacticalDeployableState {
  id?: string;
  kind?: string;
  ownerSessionId?: string;
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  blastRadiusPx?: number;
  triggerRadiusPx?: number;
  armed?: boolean;
  remainingMs?: number;
  maxLifetimeMs?: number;
}

interface RawColyseusProjectileState {
  id?: string;
  ownerSessionId?: string;
  faction?: string;
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  radius?: number;
  colorHex?: string;
  shape?: string;
  trailLength?: number;
  isDevastator?: boolean;
}

interface RawColyseusStationSystemsState {
  shieldsLevel?: number;
  commsLevel?: number;
  supportLevel?: number;
  defenseLevel?: number;
  reactorCapacityMw?: number;
  reactorConsumptionMw?: number;
  reactorReserveMw?: number;
  reactorTemperatureC?: number;
  reactorStatus?: string;
  overdriveRemainingMs?: number;
  overdriveCooldownMs?: number;
  safeModeRemainingMs?: number;
  freeStabilizeCooldownMs?: number;
  forcedOpenDoorsCsv?: string;
  lockedDoorsCsv?: string;
  activeCamerasCsv?: string;
  turretStatesCsv?: string;
  securityAlarmLevel?: string;
  securityLogsJson?: string;
  medicalPodsCsv?: string;
  coopProjectsProgressCsv?: string;
  labDiscoveryHistoryJson?: string;
  commsScanBoostRemainingMs?: number;
  commsSectorScanCooldownMs?: number;
  commsAnomalyScanCooldownMs?: number;
  lastScannedSectorId?: string;
  decodedAnomalyIdsCsv?: string;
  commsHistoryJson?: string;
  stationAlertsJson?: string;
  coopMissionsStateCsv?: string;
  activeHostDirectiveId?: string;
  operationsHistoryJson?: string;
  trainingTargetsStateCsv?: string;
  groundBarriersStateCsv?: string;
}

interface RawColyseusInvasionState {
  invasionId?: string;
  phase?: string;
  intensity?: string;
  threatLevel?: number;
  phaseRemainingMs?: number;
  nextInvasionCooldownMs?: number;
  activeSectorId?: string;
  activeSectorLabel?: string;
  invadersSpawnedTotal?: number;
  invadersRemaining?: number;
  invadersDefeated?: number;
  breachesJson?: string;
  sabotagesJson?: string;
  damagedSystemsJson?: string;
  objectivesJson?: string;
  sabotageDevicesJson?: string;
  participationJson?: string;
  invasionHistoryJson?: string;
  lightingBlackoutActive?: boolean;
  commsBlackoutActive?: boolean;
  medicalSupportDegraded?: boolean;
  securityBarriersCompromised?: boolean;
}

interface RawColyseusMissionsProgressionState {
  serverClockMs?: number;
  dailyCycleId?: string;
  dailyResetsInMs?: number;
  weeklyCycleId?: string;
  weeklyResetsInMs?: number;
  persistenceMode?: string;
  activeOperationId?: string;
  activeOperationJson?: string;
  completedOperationsCount?: number;
  coopContributionsJson?: string;
  roomContractsJson?: string;
  playersProgressionJson?: string;
}

interface RawColyseusCampaignState {
  active?: boolean;
  campaignId?: string;
  currentPhaseId?: string;
  currentPhaseOrder?: number;
  keyMissionCompleted?: boolean;
  hangarCleared?: boolean;
  hangarRespawnDisabled?: boolean;
  hangarKeyGranted?: boolean;
  hangarDoorUnlocked?: boolean;
  hangarLiberated?: boolean;
  phaseProgressCurrent?: number;
  phaseProgressTarget?: number;
  phasesJson?: string;
  accessPointsJson?: string;
  dropshipsJson?: string;
  lastEventBannerJson?: string;
}

interface RawColyseusArenaState {
  roomCode?: string;
  phase?: string;
  hostSessionId?: string;
  maxPlayers?: number;
  worldWidth?: number;
  worldHeight?: number;
  safeZoneCenterX?: number;
  safeZoneCenterY?: number;
  safeZoneRadius?: number;
  stationLayoutActive?: boolean;
  stationSystems?: RawColyseusStationSystemsState;
  invasion?: RawColyseusInvasionState;
  missionsProgression?: RawColyseusMissionsProgressionState;
  campaign?: RawColyseusCampaignState;
  survivalWave?: {
    active?: boolean;
    matchId?: string;
    waveNumber?: number;
    phase?: string;
    scalingTier?: number;
    enemyHpMultiplier?: number;
    enemyDamageMultiplier?: number;
    enemiesRemaining?: number;
    totalEnemies?: number;
    transitionRemainingMs?: number;
    bossActive?: boolean;
    wavesCompleted?: number;
    enemiesDefeated?: number;
    bossesDefeated?: number;
    dropsCollected?: number;
    orbsCollected?: number;
    score?: number;
    bannerTitle?: string;
    bannerSubtitle?: string;
    bannerTone?: string;
    playerOrbsJson?: string;
    playerCosmeticsJson?: string;
  };
  survivalDrops?: {
    forEach: (
      cb: (
        value: {
          id?: string;
          kind?: string;
          x?: number;
          y?: number;
          parts?: number;
          modules?: number;
          orbKind?: string;
          label?: string;
          colorHex?: string;
          remainingMs?: number;
        },
        key: string
      ) => void
    ) => void;
    size?: number;
  };
  players?: {
    forEach: (cb: (value: RawColyseusPlayerState, key: string) => void) => void;
    size?: number;
  };
  polygons?: {
    forEach: (cb: (value: RawColyseusPolygonState, key: string) => void) => void;
    size?: number;
  };
  meteorites?: {
    forEach: (cb: (value: RawColyseusMeteoriteState, key: string) => void) => void;
    size?: number;
  };
  enemies?: {
    forEach: (cb: (value: RawColyseusEnemyState, key: string) => void) => void;
    size?: number;
  };
  groundEnemies?: {
    forEach: (
      cb: (value: RawColyseusGroundEnemyState, key: string) => void
    ) => void;
    size?: number;
  };
  projectiles?: {
    forEach: (
      cb: (value: RawColyseusProjectileState, key: string) => void
    ) => void;
    size?: number;
  };
  tacticalDeployables?: {
    forEach: (
      cb: (value: RawColyseusTacticalDeployableState, key: string) => void
    ) => void;
    size?: number;
  };
  initialProtectionBySessionId?: {
    get?: (key: string) => number | undefined;
  };
  playerMecaLoadouts?: {
    forEach: (
      cb: (
        value: {
          sessionId?: string;
          active?: boolean;
          presetId?: string;
          presetName?: string;
          chassisId?: string;
          slotsCsv?: string;
          collisionRadiusPx?: number;
          auxShieldCurrent?: number;
          auxShieldMax?: number;
          armorDrPct?: number;
          revision?: number;
        },
        key: string
      ) => void
    ) => void;
    size?: number;
  };
  mecaSubsystems?: {
    forEach: (
      cb: (
        value: {
          id?: string;
          ownerSessionId?: string;
          kind?: string;
          componentId?: string;
          x?: number;
          y?: number;
          angleRad?: number;
          colorHex?: string;
          orbitIndex?: number;
          isActive?: boolean;
        },
        key: string
      ) => void
    ) => void;
    size?: number;
  };
}

export interface ResolvedColyseusEndpoints {
  readonly httpBaseUrl: string;
  readonly wsEndpoint: string;
  readonly label: string;
}

const INITIAL_LEVEL_XP_REQ = calculateRequiredXpForLevel(1);

function parseCsvIds(raw: string | undefined, fallback: readonly string[] = []): string[] {
  if (!raw || raw.trim().length === 0) {
    return [...fallback];
  }
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function parseBranch(raw: string | undefined): SelectableEvolutionBranch | null {
  if (raw === 'ASSAULT' || raw === 'ARTILLERY' || raw === 'DEFENSE') {
    return raw;
  }
  return null;
}

function parseHeatStatus(raw: string | undefined): WeaponHeatStatus {
  if (raw === 'COLD' || raw === 'WARM' || raw === 'CRITICAL' || raw === 'OVERHEATED') {
    return raw;
  }
  return 'COLD';
}

function parseParryStatus(raw: string | undefined): ParryStatus {
  if (
    raw === 'READY' ||
    raw === 'WINDOW_ACTIVE' ||
    raw === 'PERFECT_TRIGGERED' ||
    raw === 'COOLDOWN'
  ) {
    return raw;
  }
  return 'READY';
}

function parseAbilityStatus(raw: string | undefined): SpecialAbilityStatus {
  if (
    raw === 'LOCKED' ||
    raw === 'READY' ||
    raw === 'ACTIVE' ||
    raw === 'COOLDOWN'
  ) {
    return raw;
  }
  return 'READY';
}

function parseAuxSlotStatus(
  raw: string | undefined,
  fallback: AuxiliarySlotStatus
): AuxiliarySlotStatus {
  if (
    raw === 'LOCKED' ||
    raw === 'EMPTY' ||
    raw === 'READY' ||
    raw === 'ACTIVE' ||
    raw === 'COOLDOWN'
  ) {
    return raw;
  }
  return fallback;
}

export {
  buildColyseusEndpointsFromUrl,
  DEFAULT_PRODUCTION_COLYSEUS_URL,
};

/**
 * Resuelve la URL HTTP y WebSocket del servidor Colyseus a partir de VITE_COLYSEUS_URL.
 * Si el juego se ejecuta en un alojamiento estático como GitHub Pages (*.github.io)
 * sin VITE_COLYSEUS_URL inyectado, utiliza automáticamente el servidor de producción en Render.
 */
export function resolveColyseusEndpoints(): ResolvedColyseusEndpoints {
  const metaEnv =
    typeof import.meta !== 'undefined'
      ? (import.meta as unknown as { env?: Record<string, unknown> }).env
      : undefined;
  const configuredUrl =
    metaEnv && typeof metaEnv.VITE_COLYSEUS_URL === 'string'
      ? metaEnv.VITE_COLYSEUS_URL.trim()
      : '';

  const browserWindow = (
    globalThis as unknown as {
      window?: { location?: { hostname?: string; origin?: string } };
    }
  ).window;

  return resolveColyseusEndpointsForContext({
    configuredUrl,
    hostname: browserWindow?.location?.hostname,
    origin: browserWindow?.location?.origin,
  });
}

function parseCircuitLevel(raw: number | undefined, fallback: ReactorCircuitLevel = 2): ReactorCircuitLevel {
  if (typeof raw !== 'number') return fallback;
  if (raw <= 1) return 1;
  if (raw === 2) return 2;
  if (raw === 3) return 3;
  return 4;
}

function parseReactorStatus(raw: string | undefined): ReactorOperationalMode {
  if (
    raw === 'NOMINAL' ||
    raw === 'ELEVATED' ||
    raw === 'CRITICAL' ||
    raw === 'SAFE_MODE' ||
    raw === 'OVERDRIVE'
  ) {
    return raw;
  }
  return 'NOMINAL';
}

function parseAlarmLevel(raw: string | undefined): SecurityAlarmLevel {
  if (raw === 'NORMAL' || raw === 'ADVISORY' || raw === 'RED_ALERT') {
    return raw;
  }
  return 'NORMAL';
}

function createDefaultCoopProjectsProgress(): Record<CoopResearchProjectId, number> {
  const map = {} as Record<CoopResearchProjectId, number>;
  for (const proj of STATION_COOP_PROJECTS_CATALOG) {
    map[proj.id] = 0;
  }
  return map;
}

function createDefaultCoopMissionsById(): Record<
  StationMissionId,
  OnlineCoopMissionSnapshot
> {
  const map = {} as Record<StationMissionId, OnlineCoopMissionSnapshot>;
  for (const mission of STATION_MISSIONS_CATALOG) {
    if (mission.scope === 'COOPERATIVE') {
      map[mission.id] = { status: 'AVAILABLE', progress: 0 };
    }
  }
  return map;
}

export function createInitialStationSystemsSnapshot(): OnlineStationSystemsSnapshot {
  const defaultTurrets: Record<SecurityTurretId, SecurityTurretState> = {
    'TUR-1': 'STANDBY',
    'TUR-2': 'STANDBY',
    'TUR-3': 'STANDBY',
    'TUR-4': 'STANDBY',
  };
  const defaultPods: Record<MedicalPodId, OnlineMedicalPodSnapshot> = {
    'MED-1': { id: 'MED-1', status: 'AVAILABLE', occupantSessionId: null },
    'MED-2': { id: 'MED-2', status: 'AVAILABLE', occupantSessionId: null },
    'MED-3': { id: 'MED-3', status: 'AVAILABLE', occupantSessionId: null },
    'MED-4': { id: 'MED-4', status: 'AVAILABLE', occupantSessionId: null },
  };
  return {
    shieldsLevel: 2,
    commsLevel: 2,
    supportLevel: 2,
    defenseLevel: 2,
    reactorCapacityMw: STATION_REACTOR_CONFIG.baseCapacityMw,
    reactorConsumptionMw: 100,
    reactorReserveMw: 60,
    reactorTemperatureC: STATION_REACTOR_CONFIG.ambientTemperatureC,
    reactorStatus: 'NOMINAL',
    overdriveRemainingMs: 0,
    overdriveCooldownMs: 0,
    safeModeRemainingMs: 0,
    freeStabilizeCooldownMs: 0,
    forcedOpenDoorIds: [],
    lockedDoorIds: [],
    activeCameraIds: STATION_SECURITY_CAMERAS.map((c) => c.id),
    turretStatesById: defaultTurrets,
    securityAlarmLevel: 'NORMAL',
    securityLogs: [],
    medicalPodsById: defaultPods,
    coopProjectsProgressById: createDefaultCoopProjectsProgress(),
    labDiscoveryHistory: [],
    commsScanBoostRemainingMs: 0,
    commsSectorScanCooldownMs: 0,
    commsAnomalyScanCooldownMs: 0,
    lastScannedSectorId: null,
    decodedAnomalyIds: [],
    commsHistory: [],
    stationAlerts: [],
    coopMissionsById: createDefaultCoopMissionsById(),
    activeHostDirectiveId: 'DIR_STANDARD_READINESS',
    operationsHistory: [],
    trainingTargetsStateCsv: '',
    trainingTargets: parseTrainingTargetsStateCsv(''),
    groundBarriersStateCsv: '',
    groundBarriers: [],
  };
}

const JSON_ARRAY_MEMO_MAX = 48;
const jsonArrayMemoCache = new Map<string, unknown[]>();
const EMPTY_ARRAY_FROZEN: never[] = [];

function parseJsonArraySafe<T>(raw: string | undefined): T[] {
  if (typeof raw !== 'string' || raw.length === 0 || raw === '[]') {
    return EMPTY_ARRAY_FROZEN as T[];
  }
  const cached = jsonArrayMemoCache.get(raw);
  if (cached !== undefined) {
    return cached as T[];
  }
  try {
    const parsed = JSON.parse(raw);
    const result = Array.isArray(parsed) ? (parsed as T[]) : [];
    if (jsonArrayMemoCache.size >= JSON_ARRAY_MEMO_MAX) {
      const oldestKey = jsonArrayMemoCache.keys().next().value;
      if (typeof oldestKey === 'string') {
        jsonArrayMemoCache.delete(oldestKey);
      }
    }
    jsonArrayMemoCache.set(raw, result);
    return result;
  } catch {
    return EMPTY_ARRAY_FROZEN as T[];
  }
}

const JSON_OBJECT_MEMO_MAX = 48;
const jsonObjectMemoCache = new Map<string, Record<string, unknown>>();
const EMPTY_OBJECT_FROZEN: Record<string, never> = {};

function parseJsonObjectSafe<T extends Record<string, unknown>>(
  raw: string | undefined
): T {
  if (typeof raw !== 'string' || raw.length === 0 || raw === '{}') {
    return EMPTY_OBJECT_FROZEN as unknown as T;
  }
  const cached = jsonObjectMemoCache.get(raw);
  if (cached !== undefined) {
    return cached as T;
  }
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      if (jsonObjectMemoCache.size >= JSON_OBJECT_MEMO_MAX) {
        const oldestKey = jsonObjectMemoCache.keys().next().value;
        if (typeof oldestKey === 'string') {
          jsonObjectMemoCache.delete(oldestKey);
        }
      }
      jsonObjectMemoCache.set(raw, parsed as Record<string, unknown>);
      return parsed as T;
    }
  } catch {
    // ignore malformed JSON
  }
  return EMPTY_OBJECT_FROZEN as unknown as T;
}

let lastActiveOpRawJson = '';
let lastActiveOpParsed: RoomOperationRuntimeSnapshot | null = null;
let lastPlayersProgCacheKey = '';
let lastPlayersProgHydrated: Record<string, PlayerProgressionSummarySnapshot> = {};
let lastCampaignBannerRawJson = '';
let lastCampaignBannerParsed: CampaignBannerSnapshot | null = null;

function parseCampaignPhaseId(raw: string | undefined): CampaignPhaseId {
  if (
    raw === 'PHASE_1_HANGAR_KEY' ||
    raw === 'PHASE_2_LIBERATE_HANGAR' ||
    raw === 'PHASE_3_ACCESS_DEFENSE'
  ) {
    return raw;
  }
  return 'PHASE_1_HANGAR_KEY';
}

let lastStationSystemsCacheKey = '';
let lastStationSystemsSnapshot: OnlineStationSystemsSnapshot | null = null;
let lastInvasionCacheKey = '';
let lastInvasionSnapshot: OnlineInvasionSnapshot | null = null;
let lastMissionProgCacheKey = '';
let lastMissionProgSnapshot: OnlineMissionProgressionSnapshot | null = null;
let lastCampaignCacheKey = '';
let lastCampaignSnapshot: CampaignHudStateSnapshot | null = null;

function extractStationSystemsSnapshot(
  rawState: RawColyseusArenaState | undefined
): OnlineStationSystemsSnapshot {
  const raw = rawState?.stationSystems;
  if (!raw) {
    return createInitialStationSystemsSnapshot();
  }

  const cacheKey = `${raw.shieldsLevel}|${raw.commsLevel}|${raw.supportLevel}|${raw.defenseLevel}|${raw.reactorCapacityMw}|${raw.reactorConsumptionMw}|${raw.reactorReserveMw}|${raw.reactorTemperatureC}|${raw.reactorStatus}|${raw.overdriveRemainingMs}|${raw.overdriveCooldownMs}|${raw.safeModeRemainingMs}|${raw.freeStabilizeCooldownMs}|${raw.forcedOpenDoorsCsv}|${raw.lockedDoorsCsv}|${raw.activeCamerasCsv}|${raw.turretStatesCsv}|${raw.securityAlarmLevel}|${raw.securityLogsJson}|${raw.medicalPodsCsv}|${raw.coopProjectsProgressCsv}|${raw.labDiscoveryHistoryJson}|${raw.commsScanBoostRemainingMs}|${raw.commsSectorScanCooldownMs}|${raw.commsAnomalyScanCooldownMs}|${raw.lastScannedSectorId}|${raw.decodedAnomalyIdsCsv}|${raw.commsHistoryJson}|${raw.stationAlertsJson}|${raw.coopMissionsStateCsv}|${raw.activeHostDirectiveId}|${raw.operationsHistoryJson}|${raw.trainingTargetsStateCsv}|${raw.groundBarriersStateCsv}`;
  if (lastStationSystemsSnapshot && cacheKey === lastStationSystemsCacheKey) {
    return lastStationSystemsSnapshot;
  }

  const turretStatesById: Record<SecurityTurretId, SecurityTurretState> = {
    'TUR-1': 'STANDBY',
    'TUR-2': 'STANDBY',
    'TUR-3': 'STANDBY',
    'TUR-4': 'STANDBY',
  };
  for (const turret of STATION_INTERIOR_TURRETS) {
    turretStatesById[turret.id] = turret.defaultState;
  }
  for (const entry of parseCsvIds(raw.turretStatesCsv)) {
    const [idRaw, stateRaw] = entry.split(':');
    if (
      isValidSecurityTurretId(idRaw) &&
      (stateRaw === 'STANDBY' || stateRaw === 'ARMED' || stateRaw === 'OFFLINE')
    ) {
      turretStatesById[idRaw] = stateRaw;
    }
  }

  const medicalPodsById: Record<MedicalPodId, OnlineMedicalPodSnapshot> = {
    'MED-1': { id: 'MED-1', status: 'AVAILABLE', occupantSessionId: null },
    'MED-2': { id: 'MED-2', status: 'AVAILABLE', occupantSessionId: null },
    'MED-3': { id: 'MED-3', status: 'AVAILABLE', occupantSessionId: null },
    'MED-4': { id: 'MED-4', status: 'AVAILABLE', occupantSessionId: null },
  };
  for (const pod of STATION_MEDICAL_PODS) {
    medicalPodsById[pod.id] = {
      id: pod.id,
      status: 'AVAILABLE',
      occupantSessionId: null,
    };
  }
  for (const entry of parseCsvIds(raw.medicalPodsCsv)) {
    const parts = entry.split(':');
    const idRaw = parts[0];
    const statusRaw = parts[1];
    const occRaw = parts[2] ?? '';
    if (
      isValidMedicalPodId(idRaw) &&
      (statusRaw === 'AVAILABLE' ||
        statusRaw === 'OCCUPIED' ||
        statusRaw === 'OUT_OF_SERVICE')
    ) {
      medicalPodsById[idRaw] = {
        id: idRaw,
        status: statusRaw,
        occupantSessionId:
          statusRaw === 'OCCUPIED' && occRaw.length > 0 ? occRaw : null,
      };
    }
  }

  const securityLogs = parseJsonArraySafe<SecurityEventLogEntry>(
    raw.securityLogsJson
  );

  const defaultCameraIds = STATION_SECURITY_CAMERAS.map((c) => c.id);
  const rawCameras =
    typeof raw.activeCamerasCsv === 'string'
      ? parseCsvIds(raw.activeCamerasCsv)
      : defaultCameraIds;
  const activeCameraIds = rawCameras.filter((id): id is SecurityCameraId =>
    STATION_SECURITY_CAMERAS.some((c) => c.id === id)
  );

  const coopProjectsProgressById = createDefaultCoopProjectsProgress();
  for (const entry of parseCsvIds(raw.coopProjectsProgressCsv)) {
    const [idRaw, valRaw] = entry.split(':');
    const num = Number(valRaw);
    if (
      isValidCoopResearchProjectId(idRaw) &&
      Number.isFinite(num) &&
      num >= 0
    ) {
      coopProjectsProgressById[idRaw] = Math.round(num);
    }
  }

  const coopMissionsById = createDefaultCoopMissionsById();
  for (const entry of parseCsvIds(raw.coopMissionsStateCsv)) {
    const [idRaw, statusRaw, progRaw] = entry.split(':');
    const prog = Number(progRaw);
    if (
      isValidStationMissionId(idRaw) &&
      (statusRaw === 'AVAILABLE' ||
        statusRaw === 'ACTIVE' ||
        statusRaw === 'COMPLETED')
    ) {
      coopMissionsById[idRaw] = {
        status: statusRaw,
        progress: Number.isFinite(prog) && prog >= 0 ? Math.round(prog) : 0,
      };
    }
  }

  const decodedAnomalyIds = parseCsvIds(raw.decodedAnomalyIdsCsv).filter(
    (id): id is StationAnomalySignalId => isValidStationAnomalySignalId(id)
  );

  const result: OnlineStationSystemsSnapshot = {
    shieldsLevel: parseCircuitLevel(raw.shieldsLevel, 2),
    commsLevel: parseCircuitLevel(raw.commsLevel, 2),
    supportLevel: parseCircuitLevel(raw.supportLevel, 2),
    defenseLevel: parseCircuitLevel(raw.defenseLevel, 2),
    reactorCapacityMw:
      typeof raw.reactorCapacityMw === 'number'
        ? raw.reactorCapacityMw
        : STATION_REACTOR_CONFIG.baseCapacityMw,
    reactorConsumptionMw:
      typeof raw.reactorConsumptionMw === 'number'
        ? raw.reactorConsumptionMw
        : 100,
    reactorReserveMw:
      typeof raw.reactorReserveMw === 'number' ? raw.reactorReserveMw : 60,
    reactorTemperatureC:
      typeof raw.reactorTemperatureC === 'number'
        ? raw.reactorTemperatureC
        : STATION_REACTOR_CONFIG.ambientTemperatureC,
    reactorStatus: parseReactorStatus(raw.reactorStatus),
    overdriveRemainingMs:
      typeof raw.overdriveRemainingMs === 'number' ? raw.overdriveRemainingMs : 0,
    overdriveCooldownMs:
      typeof raw.overdriveCooldownMs === 'number' ? raw.overdriveCooldownMs : 0,
    safeModeRemainingMs:
      typeof raw.safeModeRemainingMs === 'number' ? raw.safeModeRemainingMs : 0,
    freeStabilizeCooldownMs:
      typeof raw.freeStabilizeCooldownMs === 'number'
        ? raw.freeStabilizeCooldownMs
        : 0,
    forcedOpenDoorIds: parseCsvIds(raw.forcedOpenDoorsCsv),
    lockedDoorIds: parseCsvIds(raw.lockedDoorsCsv),
    activeCameraIds,
    turretStatesById,
    securityAlarmLevel: parseAlarmLevel(raw.securityAlarmLevel),
    securityLogs,
    medicalPodsById,
    coopProjectsProgressById,
    labDiscoveryHistory: parseJsonArraySafe<LabDiscoveryLogEntry>(
      raw.labDiscoveryHistoryJson
    ),
    commsScanBoostRemainingMs:
      typeof raw.commsScanBoostRemainingMs === 'number'
        ? raw.commsScanBoostRemainingMs
        : 0,
    commsSectorScanCooldownMs:
      typeof raw.commsSectorScanCooldownMs === 'number'
        ? raw.commsSectorScanCooldownMs
        : 0,
    commsAnomalyScanCooldownMs:
      typeof raw.commsAnomalyScanCooldownMs === 'number'
        ? raw.commsAnomalyScanCooldownMs
        : 0,
    lastScannedSectorId: isValidStationScanSectorId(raw.lastScannedSectorId)
      ? raw.lastScannedSectorId
      : null,
    decodedAnomalyIds,
    commsHistory: parseJsonArraySafe<CommsHistoryEventEntry>(
      raw.commsHistoryJson
    ),
    stationAlerts: parseJsonArraySafe<StationAlertEntry>(
      raw.stationAlertsJson
    ),
    coopMissionsById,
    activeHostDirectiveId: isValidHostOperationDirectiveId(
      raw.activeHostDirectiveId
    )
      ? raw.activeHostDirectiveId
      : 'DIR_STANDARD_READINESS',
    operationsHistory: parseJsonArraySafe<OperationsHistoryEntry>(
      raw.operationsHistoryJson
    ),
    trainingTargetsStateCsv:
      typeof raw.trainingTargetsStateCsv === 'string'
        ? raw.trainingTargetsStateCsv
        : '',
    trainingTargets: parseTrainingTargetsStateCsv(
      typeof raw.trainingTargetsStateCsv === 'string'
        ? raw.trainingTargetsStateCsv
        : ''
    ),
    groundBarriersStateCsv:
      typeof raw.groundBarriersStateCsv === 'string'
        ? raw.groundBarriersStateCsv
        : '',
    groundBarriers: parseGroundBarriersStateCsv(
      typeof raw.groundBarriersStateCsv === 'string'
        ? raw.groundBarriersStateCsv
        : ''
    ),
  };
  lastStationSystemsCacheKey = cacheKey;
  lastStationSystemsSnapshot = result;
  return result;
}

const VALID_INVASION_PHASES: ReadonlySet<string> = new Set([
  'STANDBY',
  'ALERT',
  'PREPARATION',
  'BREACH',
  'INVASION',
  'CONTAINMENT',
  'RECOVERY',
  'COMPLETED',
]);

const VALID_INVASION_INTENSITIES: ReadonlySet<string> = new Set([
  'LOW',
  'NORMAL',
  'HIGH',
  'EXTREME',
]);

export function createInitialInvasionSnapshot(): OnlineInvasionSnapshot {
  return {
    invasionId: '',
    phase: 'STANDBY',
    intensity: 'NORMAL',
    threatLevel: 0,
    phaseRemainingMs: 0,
    nextInvasionCooldownMs: 0,
    activeSectorId: '',
    activeSectorLabel: 'Estación en Calma',
    invadersSpawnedTotal: 0,
    invadersRemaining: 0,
    invadersDefeated: 0,
    breaches: [],
    sabotages: [],
    damagedSystems: [],
    objectives: [],
    sabotageDevices: [],
    participation: [],
    history: [],
    lightingBlackoutActive: false,
    commsBlackoutActive: false,
    medicalSupportDegraded: false,
    securityBarriersCompromised: false,
  };
}

function extractInvasionSnapshot(
  rawState: RawColyseusArenaState | undefined
): OnlineInvasionSnapshot {
  const raw = rawState?.invasion;
  if (!raw) {
    return createInitialInvasionSnapshot();
  }
  const cacheKey = `${raw.invasionId}|${raw.phase}|${raw.intensity}|${raw.threatLevel}|${raw.phaseRemainingMs}|${raw.nextInvasionCooldownMs}|${raw.activeSectorId}|${raw.invadersSpawnedTotal}|${raw.invadersRemaining}|${raw.invadersDefeated}|${raw.breachesJson}|${raw.sabotagesJson}|${raw.damagedSystemsJson}|${raw.objectivesJson}|${raw.sabotageDevicesJson}|${raw.participationJson}|${raw.invasionHistoryJson}|${raw.lightingBlackoutActive}|${raw.commsBlackoutActive}|${raw.medicalSupportDegraded}|${raw.securityBarriersCompromised}`;
  if (lastInvasionSnapshot && cacheKey === lastInvasionCacheKey) {
    return lastInvasionSnapshot;
  }
  const phase: InvasionPhase =
    raw.phase && VALID_INVASION_PHASES.has(raw.phase)
      ? (raw.phase as InvasionPhase)
      : 'STANDBY';
  const intensity: InvasionIntensity =
    raw.intensity && VALID_INVASION_INTENSITIES.has(raw.intensity)
      ? (raw.intensity as InvasionIntensity)
      : 'NORMAL';

  const result: OnlineInvasionSnapshot = {
    invasionId: typeof raw.invasionId === 'string' ? raw.invasionId : '',
    phase,
    intensity,
    threatLevel:
      typeof raw.threatLevel === 'number'
        ? Math.max(0, Math.min(100, Math.round(raw.threatLevel)))
        : 0,
    phaseRemainingMs:
      typeof raw.phaseRemainingMs === 'number'
        ? Math.max(0, raw.phaseRemainingMs)
        : 0,
    nextInvasionCooldownMs:
      typeof raw.nextInvasionCooldownMs === 'number'
        ? Math.max(0, raw.nextInvasionCooldownMs)
        : 0,
    activeSectorId:
      typeof raw.activeSectorId === 'string' ? raw.activeSectorId : '',
    activeSectorLabel:
      typeof raw.activeSectorLabel === 'string' ? raw.activeSectorLabel : '',
    invadersSpawnedTotal:
      typeof raw.invadersSpawnedTotal === 'number'
        ? Math.max(0, raw.invadersSpawnedTotal)
        : 0,
    invadersRemaining:
      typeof raw.invadersRemaining === 'number'
        ? Math.max(0, raw.invadersRemaining)
        : 0,
    invadersDefeated:
      typeof raw.invadersDefeated === 'number'
        ? Math.max(0, raw.invadersDefeated)
        : 0,
    breaches: parseJsonArraySafe<InvasionBreachSnapshot>(raw.breachesJson),
    sabotages: parseJsonArraySafe<InvasionSabotageSnapshot>(raw.sabotagesJson),
    damagedSystems: parseJsonArraySafe<InvasionDamagedSystemSnapshot>(
      raw.damagedSystemsJson
    ),
    objectives: parseJsonArraySafe<InvasionObjectiveSnapshot>(
      raw.objectivesJson
    ),
    sabotageDevices: parseJsonArraySafe<InvasionSabotageDeviceSnapshot>(
      raw.sabotageDevicesJson
    ),
    participation: parseJsonArraySafe<InvasionPlayerParticipationSnapshot>(
      raw.participationJson
    ),
    history: parseJsonArraySafe<InvasionHistoryEntry>(raw.invasionHistoryJson),
    lightingBlackoutActive: Boolean(raw.lightingBlackoutActive),
    commsBlackoutActive: Boolean(raw.commsBlackoutActive),
    medicalSupportDegraded: Boolean(raw.medicalSupportDegraded),
    securityBarriersCompromised: Boolean(raw.securityBarriersCompromised),
  };
  lastInvasionCacheKey = cacheKey;
  lastInvasionSnapshot = result;
  return result;
}

export function createInitialMissionProgressionSnapshot(): OnlineMissionProgressionSnapshot {
  return {
    serverClockMs: 0,
    dailyCycleId: 'DAY-0',
    dailyResetsInMs: 86400000,
    weeklyCycleId: 'WEEK-0',
    weeklyResetsInMs: 604800000,
    persistenceMode: 'SESSION_MEMORY_ONLY',
    activeOperationId: '',
    activeOperation: null,
    completedOperationsCount: 0,
    coopContributions: [],
    playersByPlayerId: {},
  };
}

function extractMissionProgressionSnapshot(
  rawState: RawColyseusArenaState | undefined
): OnlineMissionProgressionSnapshot {
  const raw = rawState?.missionsProgression;
  if (!raw) {
    return createInitialMissionProgressionSnapshot();
  }

  const missionCacheKey = `${raw.dailyCycleId}|${raw.weeklyCycleId}|${raw.persistenceMode}|${raw.activeOperationId}|${raw.activeOperationJson}|${raw.completedOperationsCount}|${raw.coopContributionsJson}|${raw.playersProgressionJson}|${rawState?.invasion?.phase}`;
  if (lastMissionProgSnapshot && missionCacheKey === lastMissionProgCacheKey) {
    return lastMissionProgSnapshot;
  }

  let activeOperation: RoomOperationRuntimeSnapshot | null = null;
  if (typeof raw.activeOperationJson === 'string' && raw.activeOperationJson !== 'null') {
    if (raw.activeOperationJson === lastActiveOpRawJson) {
      activeOperation = lastActiveOpParsed;
    } else {
      try {
        const parsed = JSON.parse(raw.activeOperationJson);
        if (parsed && typeof parsed === 'object') {
          activeOperation = parsed as RoomOperationRuntimeSnapshot;
        }
      } catch {
        activeOperation = null;
      }
      lastActiveOpRawJson = raw.activeOperationJson;
      lastActiveOpParsed = activeOperation;
    }
  } else {
    lastActiveOpRawJson = '';
    lastActiveOpParsed = null;
  }

  const serverClockMs =
    typeof raw.serverClockMs === 'number' && raw.serverClockMs > 0
      ? raw.serverClockMs
      : Date.now();
  const invPhase = rawState?.invasion?.phase;
  const emergencyActive =
    invPhase === 'ALERT' ||
    invPhase === 'PREPARATION' ||
    invPhase === 'BREACH' ||
    invPhase === 'INVASION' ||
    invPhase === 'CONTAINMENT' ||
    invPhase === 'RECOVERY';

  let playersByPlayerId: Record<string, PlayerProgressionSummarySnapshot> = {};
  if (typeof raw.playersProgressionJson === 'string' && raw.playersProgressionJson.length > 0) {
    const dailyId = typeof raw.dailyCycleId === 'string' ? raw.dailyCycleId : 'DAY-0';
    const weeklyId = typeof raw.weeklyCycleId === 'string' ? raw.weeklyCycleId : 'WEEK-0';
    const cacheKey = `${dailyId}|${weeklyId}|${emergencyActive ? 1 : 0}|${raw.playersProgressionJson}`;
    if (cacheKey === lastPlayersProgCacheKey) {
      playersByPlayerId = lastPlayersProgHydrated;
    } else {
      const cycleInfo = computeServerContractCycleInfo(serverClockMs);
      try {
        const parsed = JSON.parse(raw.playersProgressionJson);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const hydrated: Record<string, PlayerProgressionSummarySnapshot> = {};
          for (const [pid, rawEntry] of Object.entries(parsed)) {
            if (rawEntry && typeof rawEntry === 'object') {
              hydrated[pid] = hydratePlayerProgressionFromWire(
                rawEntry as
                  | CompactPlayerProgressionWire
                  | PlayerProgressionSummarySnapshot,
                cycleInfo,
                emergencyActive
              );
            }
          }
          playersByPlayerId = hydrated;
        }
      } catch {
        // ignore malformed JSON
      }
      lastPlayersProgCacheKey = cacheKey;
      lastPlayersProgHydrated = playersByPlayerId;
    }
  }

  const result: OnlineMissionProgressionSnapshot = {
    serverClockMs:
      typeof raw.serverClockMs === 'number' ? raw.serverClockMs : 0,
    dailyCycleId:
      typeof raw.dailyCycleId === 'string' ? raw.dailyCycleId : 'DAY-0',
    dailyResetsInMs:
      typeof raw.dailyResetsInMs === 'number'
        ? Math.max(0, raw.dailyResetsInMs)
        : 86400000,
    weeklyCycleId:
      typeof raw.weeklyCycleId === 'string' ? raw.weeklyCycleId : 'WEEK-0',
    weeklyResetsInMs:
      typeof raw.weeklyResetsInMs === 'number'
        ? Math.max(0, raw.weeklyResetsInMs)
        : 604800000,
    persistenceMode:
      raw.persistenceMode === 'FIRESTORE_ACTIVE'
        ? 'FIRESTORE_ACTIVE'
        : 'SESSION_MEMORY_ONLY',
    activeOperationId:
      typeof raw.activeOperationId === 'string' ? raw.activeOperationId : '',
    activeOperation,
    completedOperationsCount:
      typeof raw.completedOperationsCount === 'number'
        ? Math.max(0, raw.completedOperationsCount)
        : 0,
    coopContributions: parseJsonArraySafe<CoopContributionSummaryEntry>(
      raw.coopContributionsJson
    ),
    playersByPlayerId,
  };
  lastMissionProgCacheKey = missionCacheKey;
  lastMissionProgSnapshot = result;
  return result;
}

function extractCampaignSnapshot(
  rawState: RawColyseusArenaState | undefined
): CampaignHudStateSnapshot {
  const raw = rawState?.campaign;
  if (!raw) {
    return INITIAL_CAMPAIGN_HUD_STATE;
  }

  const campaignCacheKey = `${raw.active}|${raw.campaignId}|${raw.currentPhaseId}|${raw.currentPhaseOrder}|${raw.keyMissionCompleted}|${raw.hangarCleared}|${raw.hangarRespawnDisabled}|${raw.hangarKeyGranted}|${raw.hangarDoorUnlocked}|${raw.hangarLiberated}|${raw.phaseProgressCurrent}|${raw.phaseProgressTarget}|${raw.phasesJson}|${raw.accessPointsJson}|${raw.dropshipsJson}|${raw.lastEventBannerJson}`;
  if (lastCampaignSnapshot && campaignCacheKey === lastCampaignCacheKey) {
    return lastCampaignSnapshot;
  }

  let lastBanner: CampaignBannerSnapshot | null = null;
  if (
    typeof raw.lastEventBannerJson === 'string' &&
    raw.lastEventBannerJson.length > 0 &&
    raw.lastEventBannerJson !== 'null'
  ) {
    if (raw.lastEventBannerJson === lastCampaignBannerRawJson) {
      lastBanner = lastCampaignBannerParsed;
    } else {
      try {
        const parsed = JSON.parse(raw.lastEventBannerJson);
        if (parsed && typeof parsed === 'object') {
          lastBanner = parsed as CampaignBannerSnapshot;
        }
      } catch {
        lastBanner = null;
      }
      lastCampaignBannerRawJson = raw.lastEventBannerJson;
      lastCampaignBannerParsed = lastBanner;
    }
  } else {
    lastCampaignBannerRawJson = '';
    lastCampaignBannerParsed = null;
  }

  const result: CampaignHudStateSnapshot = {
    active: Boolean(raw.active),
    campaignId:
      typeof raw.campaignId === 'string' && raw.campaignId.length > 0
        ? raw.campaignId
        : CAMPAIGN_ID_ACT_1,
    currentPhaseId: parseCampaignPhaseId(raw.currentPhaseId),
    currentPhaseOrder:
      typeof raw.currentPhaseOrder === 'number' && raw.currentPhaseOrder >= 1
        ? raw.currentPhaseOrder
        : 1,
    keyMissionCompleted: Boolean(raw.keyMissionCompleted),
    hangarCleared: Boolean(raw.hangarCleared),
    hangarRespawnDisabled: Boolean(raw.hangarRespawnDisabled),
    hangarKeyGranted: Boolean(raw.hangarKeyGranted),
    hangarDoorUnlocked: Boolean(raw.hangarDoorUnlocked),
    hangarLiberated: Boolean(raw.hangarLiberated),
    phaseProgressCurrent:
      typeof raw.phaseProgressCurrent === 'number'
        ? Math.max(0, Math.round(raw.phaseProgressCurrent))
        : 0,
    phaseProgressTarget:
      typeof raw.phaseProgressTarget === 'number' && raw.phaseProgressTarget >= 1
        ? Math.round(raw.phaseProgressTarget)
        : 3,
    phases: parseJsonArraySafe<CampaignPhaseSnapshot>(raw.phasesJson),
    accessPoints: parseJsonArraySafe<CampaignAccessPointSnapshot>(
      raw.accessPointsJson
    ),
    dropships: parseJsonArraySafe<CampaignDropshipSnapshot>(raw.dropshipsJson),
    lastBanner,
  };
  lastCampaignCacheKey = campaignCacheKey;
  lastCampaignSnapshot = result;
  return result;
}

function createInitialSnapshot(): OnlineSessionSnapshot {
  const endpoints = resolveColyseusEndpoints();
  return {
    connectionState: 'IDLE',
    roomCode: '',
    roomId: '',
    phase: 'WAITING',
    localSessionId: '',
    hostSessionId: '',
    isLocalHost: false,
    maxPlayers: MAX_ROOM_PLAYERS,
    worldWidth: ARENA_CONFIG.worldWidth,
    worldHeight: ARENA_CONFIG.worldHeight,
    safeZoneCenterX: SAFE_ZONE_CONFIG.centerX,
    safeZoneCenterY: SAFE_ZONE_CONFIG.centerY,
    safeZoneRadius: SAFE_ZONE_CONFIG.radiusPx,
    stationLayoutActive: false,
    stationSystems: createInitialStationSystemsSnapshot(),
    invasion: createInitialInvasionSnapshot(),
    missionsProgression: createInitialMissionProgressionSnapshot(),
    campaign: INITIAL_CAMPAIGN_HUD_STATE,
    survival: null,
    survivalDrops: [],
    playerOrbsBySession: {},
    playerCosmeticsBySession: {},
    playerMecaLoadoutsBySession: {},
    mecaSubsystems: [],
    players: [],
    polygons: [],
    meteorites: [],
    enemies: [],
    groundEnemies: [],
    projectiles: [],
    tacticalDeployables: [],
    errorMessage: null,
    noticeMessage: null,
    isLocalOffline: false,
    serverEndpointLabel: endpoints.label,
  };
}

function extractSurvivalState(
  rawState: RawColyseusArenaState | undefined,
  localSessionId: string
): {
  readonly survival: SurvivalHudSnapshot | null;
  readonly survivalDrops: OnlineSurvivalDropSnapshot[];
  readonly playerOrbsBySession: Record<
    string,
    Array<{
      kind: SurvivalOrbKind;
      polarity: 'POSITIVE' | 'NEGATIVE';
      remainingMs: number;
      durationMs: number;
    }>
  >;
  readonly playerCosmeticsBySession: Record<
    string,
    { skinId: string; trailId: string }
  >;
} {
  const sw = rawState?.survivalWave;
  const drops: OnlineSurvivalDropSnapshot[] = [];
  if (
    rawState?.survivalDrops &&
    typeof rawState.survivalDrops.forEach === 'function'
  ) {
    rawState.survivalDrops.forEach((d, key) => {
      drops.push({
        id: d.id || key,
        kind: (d.kind as SurvivalDropKind) || 'PARTS',
        x: typeof d.x === 'number' ? d.x : 0,
        y: typeof d.y === 'number' ? d.y : 0,
        parts: typeof d.parts === 'number' ? d.parts : 0,
        modules: typeof d.modules === 'number' ? d.modules : 0,
        orbKind: d.orbKind ? (d.orbKind as SurvivalOrbKind) : null,
        label: d.label || '',
        colorHex: d.colorHex || '#fbbf24',
        remainingMs: typeof d.remainingMs === 'number' ? d.remainingMs : 0,
      });
    });
  }

  let playerOrbsBySession: Record<
    string,
    Array<{
      kind: SurvivalOrbKind;
      polarity: 'POSITIVE' | 'NEGATIVE';
      remainingMs: number;
      durationMs: number;
    }>
  > = {};
  let playerCosmeticsBySession: Record<
    string,
    { skinId: string; trailId: string }
  > = {};

  if (sw?.playerOrbsJson) {
    try {
      const parsed = JSON.parse(sw.playerOrbsJson);
      if (parsed && typeof parsed === 'object') {
        playerOrbsBySession = parsed;
      }
    } catch {
      // ignore malformed JSON
    }
  }
  if (sw?.playerCosmeticsJson) {
    try {
      const parsed = JSON.parse(sw.playerCosmeticsJson);
      if (parsed && typeof parsed === 'object') {
        playerCosmeticsBySession = parsed;
      }
    } catch {
      // ignore malformed JSON
    }
  }

  if (!sw || !sw.active) {
    return {
      survival: null,
      survivalDrops: drops,
      playerOrbsBySession,
      playerCosmeticsBySession,
    };
  }

  const nowMs = Date.now();
  const localOrbsRaw = playerOrbsBySession[localSessionId] ?? [];
  const activeOrbs = localOrbsRaw.map((o) => {
    const def = SURVIVAL_ORBS_BY_KIND[o.kind];
    const durationMs = Math.max(1, o.durationMs || def?.durationMs || 8000);
    const remainingMs = Math.max(0, Math.round(o.remainingMs));
    return {
      kind: o.kind,
      polarity: def?.polarity ?? o.polarity,
      startedAtMs: nowMs - Math.max(0, durationMs - remainingMs),
      expiresAtMs: nowMs + remainingMs,
      remainingMs,
      durationMs,
    };
  });

  const bannerTone: 'INFO' | 'SUCCESS' | 'WARNING' | 'BOSS' =
    sw.bannerTone === 'SUCCESS' ||
    sw.bannerTone === 'WARNING' ||
    sw.bannerTone === 'BOSS'
      ? sw.bannerTone
      : 'INFO';

  const survival: SurvivalHudSnapshot = {
    active: true,
    waveNumber: Math.max(1, Number(sw.waveNumber ?? 1)),
    phase: (sw.phase as SurvivalWavePhase) || 'PREPARE',
    scalingTier: Math.max(0, Number(sw.scalingTier ?? 0)),
    enemyHpMultiplier: Number(sw.enemyHpMultiplier ?? 1) || 1,
    enemyDamageMultiplier: Number(sw.enemyDamageMultiplier ?? 1) || 1,
    enemiesRemainingInWave: Math.max(0, Number(sw.enemiesRemaining ?? 0)),
    totalEnemiesInWave: Math.max(0, Number(sw.totalEnemies ?? 0)),
    transitionRemainingMs: Math.max(0, Number(sw.transitionRemainingMs ?? 0)),
    bossActiveInWave: Boolean(sw.bossActive),
    wavesCompleted: Math.max(0, Number(sw.wavesCompleted ?? 0)),
    enemiesDefeated: Math.max(0, Number(sw.enemiesDefeated ?? 0)),
    bossesDefeated: Math.max(0, Number(sw.bossesDefeated ?? 0)),
    dropsCollected: Math.max(0, Number(sw.dropsCollected ?? 0)),
    orbsCollected: Math.max(0, Number(sw.orbsCollected ?? 0)),
    activeDropCount: drops.length,
    noDamageWaves: 0,
    score: Math.max(0, Number(sw.score ?? 0)),
    activeOrbs,
    bannerTitle: sw.bannerTitle || null,
    bannerSubtitle: sw.bannerSubtitle || null,
    bannerTone,
  };

  return {
    survival,
    survivalDrops: drops,
    playerOrbsBySession,
    playerCosmeticsBySession,
  };
}

function extractPlayersList(
  rawState: RawColyseusArenaState | undefined
): OnlinePlayerSnapshot[] {
  const list: OnlinePlayerSnapshot[] = [];
  if (!rawState?.players || typeof rawState.players.forEach !== 'function') {
    return list;
  }

  rawState.players.forEach((player, key) => {
    const maxHp =
      typeof player.maxHp === 'number' && player.maxHp > 0
        ? player.maxHp
        : PLAYER_BASE_CONFIG.maxHealth;
    const currentHp =
      typeof player.currentHp === 'number' ? player.currentHp : maxHp;
    const level =
      typeof player.level === 'number' && player.level >= 1 ? player.level : 1;
    const xpReq =
      typeof player.xpRequiredForNextLevel === 'number' &&
      player.xpRequiredForNextLevel > 0
        ? player.xpRequiredForNextLevel
        : INITIAL_LEVEL_XP_REQ;

    list.push({
      sessionId: player.sessionId || key,
      playerId: player.playerId || key.slice(0, 6),
      name: player.name || 'Piloto',
      x: typeof player.x === 'number' ? player.x : 2100,
      y: typeof player.y === 'number' ? player.y : 2100,
      vx: typeof player.vx === 'number' ? player.vx : 0,
      vy: typeof player.vy === 'number' ? player.vy : 0,
      hullRotation:
        typeof player.hullRotation === 'number' ? player.hullRotation : 0,
      aimAngle: typeof player.aimAngle === 'number' ? player.aimAngle : 0,
      colorHex: player.colorHex || '#38bdf8',
      colorIndex: typeof player.colorIndex === 'number' ? player.colorIndex : 0,
      isHost: Boolean(player.isHost),
      connected: player.connected !== false,
      lastProcessedSeq:
        typeof player.lastProcessedSeq === 'number'
          ? player.lastProcessedSeq
          : 0,
      joinedAtOrder:
        typeof player.joinedAtOrder === 'number' ? player.joinedAtOrder : 0,
      combatBlocked: Boolean(player.combatBlocked),

      currentHp,
      maxHp,
      isDefeated: Boolean(player.isDefeated),
      respawnRemainingMs:
        typeof player.respawnRemainingMs === 'number'
          ? player.respawnRemainingMs
          : 0,
      initialProtectionRemainingMs: (() => {
        const sid = player.sessionId || key;
        const fromMap = rawState.initialProtectionBySessionId?.get?.(sid);
        if (typeof fromMap === 'number' && Number.isFinite(fromMap)) {
          return Math.max(0, fromMap);
        }
        return typeof player.initialProtectionRemainingMs === 'number'
          ? Math.max(0, player.initialProtectionRemainingMs)
          : 0;
      })(),
      lastDamageTaken:
        typeof player.lastDamageTaken === 'number' ? player.lastDamageTaken : 0,
      lastDamageSourceName:
        typeof player.lastDamageSourceName === 'string' &&
        player.lastDamageSourceName.length > 0
          ? player.lastDamageSourceName
          : null,
      damageSeq: typeof player.damageSeq === 'number' ? player.damageSeq : 0,

      level,
      currentLevelXp:
        typeof player.currentLevelXp === 'number' ? player.currentLevelXp : 0,
      xpRequiredForNextLevel: xpReq,
      totalXpAccumulated:
        typeof player.totalXpAccumulated === 'number'
          ? player.totalXpAccumulated
          : 0,
      polygonsDestroyed:
        typeof player.polygonsDestroyed === 'number'
          ? player.polygonsDestroyed
          : 0,
      enemiesDefeated:
        typeof player.enemiesDefeated === 'number' ? player.enemiesDefeated : 0,

      selectedBranch: parseBranch(player.selectedBranch),
      currentEvolutionId: player.currentEvolutionId || INITIAL_EVOLUTION_ID,
      unlockedEvolutionIds: parseCsvIds(player.unlockedEvolutionIdsCsv, [
        INITIAL_EVOLUTION_ID,
      ]),
      hasAvailableEvolution: Boolean(player.hasAvailableEvolution),

      weaponHeatTemp:
        typeof player.weaponHeatTemp === 'number' ? player.weaponHeatTemp : 0,
      weaponHeatMax:
        typeof player.weaponHeatMax === 'number' && player.weaponHeatMax > 0
          ? player.weaponHeatMax
          : BASE_WEAPON_HEAT_CONFIG.maxTemperature,
      weaponHeatStatus: parseHeatStatus(player.weaponHeatStatus),
      weaponHeatOverheated: Boolean(player.weaponHeatOverheated),
      weaponHeatOverheatCount:
        typeof player.weaponHeatOverheatCount === 'number'
          ? player.weaponHeatOverheatCount
          : 0,
      shotsFiredCount:
        typeof player.shotsFiredCount === 'number' ? player.shotsFiredCount : 0,

      parryStatus: parseParryStatus(player.parryStatus),
      parryWindowRemainingMs:
        typeof player.parryWindowRemainingMs === 'number'
          ? player.parryWindowRemainingMs
          : 0,
      parryCooldownRemainingMs:
        typeof player.parryCooldownRemainingMs === 'number'
          ? player.parryCooldownRemainingMs
          : 0,
      parryPerfectCount:
        typeof player.parryPerfectCount === 'number'
          ? player.parryPerfectCount
          : 0,

      abilityStatus: parseAbilityStatus(player.abilityStatus),
      abilityActiveRemainingMs:
        typeof player.abilityActiveRemainingMs === 'number'
          ? player.abilityActiveRemainingMs
          : 0,
      abilityCooldownRemainingMs:
        typeof player.abilityCooldownRemainingMs === 'number'
          ? player.abilityCooldownRemainingMs
          : 0,
      abilityShieldCurrent:
        typeof player.abilityShieldCurrent === 'number'
          ? player.abilityShieldCurrent
          : 0,
      abilityShieldMax:
        typeof player.abilityShieldMax === 'number'
          ? player.abilityShieldMax
          : 0,
      abilityActivationsCount:
        typeof player.abilityActivationsCount === 'number'
          ? player.abilityActivationsCount
          : 0,
      effectiveSpeedMultiplier:
        typeof player.effectiveSpeedMultiplier === 'number' &&
        player.effectiveSpeedMultiplier > 0
          ? player.effectiveSpeedMultiplier
          : 1,
      effectiveFireRateMultiplier:
        typeof player.effectiveFireRateMultiplier === 'number' &&
        player.effectiveFireRateMultiplier > 0
          ? player.effectiveFireRateMultiplier
          : 1,

      modules:
        typeof player.economy?.modules === 'number'
          ? player.economy.modules
          : 0,
      parts:
        typeof player.economy?.parts === 'number' ? player.economy.parts : 0,
      totalModulesEarned:
        typeof player.economy?.totalModulesEarned === 'number'
          ? player.economy.totalModulesEarned
          : 0,
      totalPartsEarned:
        typeof player.economy?.totalPartsEarned === 'number'
          ? player.economy.totalPartsEarned
          : 0,
      totalModulesSpent:
        typeof player.economy?.totalModulesSpent === 'number'
          ? player.economy.totalModulesSpent
          : 0,
      totalPartsSpent:
        typeof player.economy?.totalPartsSpent === 'number'
          ? player.economy.totalPartsSpent
          : 0,
      repairsPerformedCount:
        typeof player.economy?.repairsPerformedCount === 'number'
          ? player.economy.repairsPerformedCount
          : 0,
      totalHpRepaired:
        typeof player.economy?.totalHpRepaired === 'number'
          ? player.economy.totalHpRepaired
          : 0,
      purchasedSkillIds: parseCsvIds(player.economy?.purchasedSkillIdsCsv),
      collectedBossSkillIds: parseCsvIds(
        player.economy?.collectedBossSkillIdsCsv
      ),
      isSlot2Unlocked: Boolean(player.economy?.isSlot2Unlocked),
      slot1SkillId:
        typeof player.economy?.slot1SkillId === 'string' &&
        player.economy.slot1SkillId.length > 0
          ? player.economy.slot1SkillId
          : null,
      slot1Status: parseAuxSlotStatus(player.economy?.slot1Status, 'EMPTY'),
      slot1ActiveRemainingMs:
        typeof player.economy?.slot1ActiveRemainingMs === 'number'
          ? player.economy.slot1ActiveRemainingMs
          : 0,
      slot1CooldownRemainingMs:
        typeof player.economy?.slot1CooldownRemainingMs === 'number'
          ? player.economy.slot1CooldownRemainingMs
          : 0,
      slot2SkillId:
        typeof player.economy?.slot2SkillId === 'string' &&
        player.economy.slot2SkillId.length > 0
          ? player.economy.slot2SkillId
          : null,
      slot2Status: parseAuxSlotStatus(
        player.economy?.slot2Status,
        player.economy?.isSlot2Unlocked ? 'EMPTY' : 'LOCKED'
      ),
      slot2ActiveRemainingMs:
        typeof player.economy?.slot2ActiveRemainingMs === 'number'
          ? player.economy.slot2ActiveRemainingMs
          : 0,
      slot2CooldownRemainingMs:
        typeof player.economy?.slot2CooldownRemainingMs === 'number'
          ? player.economy.slot2CooldownRemainingMs
          : 0,
      activeAuxSpeedMultiplier:
        typeof player.economy?.activeAuxSpeedMultiplier === 'number' &&
        player.economy.activeAuxSpeedMultiplier > 0
          ? player.economy.activeAuxSpeedMultiplier
          : 1,
      activeTemporalDamageReductionPct:
        typeof player.economy?.activeTemporalDamageReductionPct === 'number'
          ? player.economy.activeTemporalDamageReductionPct
          : 0,

      controlMode: player.controlMode === 'PILOT' ? 'PILOT' : 'SHIP',
      assignedBayIndex:
        typeof player.assignedBayIndex === 'number' &&
        Number.isInteger(player.assignedBayIndex)
          ? player.assignedBayIndex
          : 0,
      isShipDocked: Boolean(player.isShipDocked),
      shipMaxHp:
        typeof player.shipMaxHp === 'number' && player.shipMaxHp > 0
          ? player.shipMaxHp
          : maxHp,
      shipCurrentHp:
        typeof player.shipCurrentHp === 'number'
          ? player.shipCurrentHp
          : currentHp,
      pilotMaxHp:
        typeof player.pilotMaxHp === 'number' && player.pilotMaxHp > 0
          ? player.pilotMaxHp
          : PILOT_BASE_MAX_HP,
      pilotCurrentHp:
        typeof player.pilotCurrentHp === 'number'
          ? player.pilotCurrentHp
          : PILOT_BASE_MAX_HP,
      shipX:
        typeof player.shipX === 'number'
          ? player.shipX
          : typeof player.x === 'number'
            ? player.x
            : SAFE_ZONE_CONFIG.centerX,
      shipY:
        typeof player.shipY === 'number'
          ? player.shipY
          : typeof player.y === 'number'
            ? player.y
            : SAFE_ZONE_CONFIG.centerY,
      shipRotation:
        typeof player.shipRotation === 'number'
          ? player.shipRotation
          : typeof player.hullRotation === 'number'
            ? player.hullRotation
            : 0,
      calibrationProfileId: getShipCalibrationProfileById(
        player.calibrationProfileId
      ).id,
      medkitsCount:
        typeof player.economy?.medkitsCount === 'number'
          ? player.economy.medkitsCount
          : 1,
      activeMedicalPodId: isValidMedicalPodId(
        player.economy?.activeMedicalPodId
      )
        ? player.economy.activeMedicalPodId
        : null,
      emergencyProtocolId: isValidMedicalEmergencyProtocolId(
        player.economy?.emergencyProtocolId
      )
        ? player.economy.emergencyProtocolId
        : 'STANDARD_TRIAGE',
      unlockedPilotEquipmentIds: parseCsvIds(
        player.economy?.unlockedPilotEquipmentCsv,
        DEFAULT_UNLOCKED_PILOT_EQUIPMENT_IDS
      ) as PilotEquipmentItemId[],
      equippedWeaponId: isValidPilotWeaponId(player.economy?.equippedWeaponId)
        ? player.economy.equippedWeaponId
        : player.economy?.equippedWeaponId === ''
          ? ''
          : 'PULSE_CARBINE',
      equippedShieldId: isValidPilotShieldId(player.economy?.equippedShieldId)
        ? player.economy.equippedShieldId
        : 'AEGIS_KINETIC_VEST',
      equippedUtilityId: isValidPilotUtilityId(
        player.economy?.equippedUtilityId
      )
        ? player.economy.equippedUtilityId
        : 'TACTICAL_SCANNER',
      configuredAmmoType: isValidPilotAmmoTypeId(
        player.economy?.configuredAmmoType
      )
        ? player.economy.configuredAmmoType
        : 'STANDARD_CELL',
      configuredAmmoReserve:
        typeof player.economy?.configuredAmmoReserve === 'number' &&
        player.economy.configuredAmmoReserve > 0
          ? player.economy.configuredAmmoReserve
          : 120,
      activeLoadoutSlotId: isValidPilotLoadoutProfileSlotId(
        player.economy?.activeLoadoutSlotId
      )
        ? player.economy.activeLoadoutSlotId
        : 'ALPHA',
      savedLoadoutProfiles: parseJsonObjectSafe<
        Partial<Record<PilotLoadoutProfileSlotId, PilotSavedLoadoutProfile>>
      >(player.economy?.savedLoadoutProfilesJson),
      availableLabSampleIds: parseCsvIds(
        player.economy?.availableLabSamplesCsv,
        DEFAULT_AVAILABLE_LAB_SAMPLE_IDS
      ).filter((id): id is LabSampleId => isValidLabSampleId(id)),
      analyzedLabSampleIds: parseCsvIds(
        player.economy?.analyzedLabSamplesCsv
      ).filter((id): id is LabSampleId => isValidLabSampleId(id)),
      activeResearchId: isValidResearchNodeId(player.economy?.activeResearchId)
        ? player.economy.activeResearchId
        : null,
      activeResearchProgressPct:
        typeof player.economy?.activeResearchProgressPct === 'number'
          ? Math.max(0, Math.min(100, player.economy.activeResearchProgressPct))
          : 0,
      completedResearchIds: parseCsvIds(
        player.economy?.completedResearchIdsCsv
      ).filter((id): id is ResearchNodeId => isValidResearchNodeId(id)),
      activeIndividualMissionIds: parseCsvIds(
        player.economy?.activeIndividualMissionIdsCsv
      ).filter((id): id is StationMissionId => isValidStationMissionId(id)),
      individualMissionProgressById: parseJsonObjectSafe<Record<string, number>>(
        player.economy?.individualMissionProgressJson
      ),
      claimedMissionRewardIds: parseCsvIds(
        player.economy?.claimedMissionRewardIdsCsv
      ).filter((id): id is StationMissionId => isValidStationMissionId(id)),
      equippedMeleeId: isValidPilotMeleeId(player.economy?.equippedMeleeId)
        ? player.economy.equippedMeleeId
        : player.economy?.equippedMeleeId === ''
          ? ''
          : 'ENERGY_SWORD',
      activePilotWeaponSlot: isValidPilotActiveWeaponSlot(
        player.economy?.activePilotWeaponSlot
      )
        ? player.economy!.activePilotWeaponSlot
        : 'SLOT_1',
      pilotMagAmmo:
        typeof player.economy?.pilotMagAmmo === 'number'
          ? Math.max(0, Math.round(player.economy.pilotMagAmmo))
          : 24,
      pilotReloadRemainingMs:
        typeof player.economy?.pilotReloadRemainingMs === 'number'
          ? Math.max(0, player.economy.pilotReloadRemainingMs)
          : 0,
      pilotStamina:
        typeof player.economy?.pilotStamina === 'number'
          ? Math.max(0, player.economy.pilotStamina)
          : PILOT_MOVEMENT_COMBAT_CONFIG.maxStamina,
      pilotMaxStamina: PILOT_MOVEMENT_COMBAT_CONFIG.maxStamina,
      pilotAnimState: isValidPilotAnimState(player.economy?.pilotAnimState)
        ? player.economy!.pilotAnimState
        : 'IDLE',
      pilotActiveAttackId:
        typeof player.economy?.pilotActiveAttackId === 'string'
          ? player.economy.pilotActiveAttackId
          : '',
      pilotComboStep:
        typeof player.economy?.pilotComboStep === 'number'
          ? Math.max(0, Math.min(3, player.economy.pilotComboStep))
          : 0,
      pilotComboWindowRemainingMs:
        typeof player.economy?.pilotComboWindowRemainingMs === 'number'
          ? Math.max(0, player.economy.pilotComboWindowRemainingMs)
          : 0,
      pilotAttackCooldownRemainingMs:
        typeof player.economy?.pilotAttackCooldownRemainingMs === 'number'
          ? Math.max(0, player.economy.pilotAttackCooldownRemainingMs)
          : 0,
      pilotDodgeRemainingMs:
        typeof player.economy?.pilotDodgeRemainingMs === 'number'
          ? Math.max(0, player.economy.pilotDodgeRemainingMs)
          : 0,
      pilotDodgeCooldownRemainingMs:
        typeof player.economy?.pilotDodgeCooldownRemainingMs === 'number'
          ? Math.max(0, player.economy.pilotDodgeCooldownRemainingMs)
          : 0,
      pilotIsBlocking: Boolean(player.economy?.pilotIsBlocking),
      pilotIncapacitated: Boolean(player.economy?.pilotIncapacitated),
      pilotRecoveryRemainingMs:
        typeof player.economy?.pilotRecoveryRemainingMs === 'number'
          ? Math.max(0, player.economy.pilotRecoveryRemainingMs)
          : 0,
      shipMeleeCooldownRemainingMs:
        typeof player.economy?.shipMeleeCooldownRemainingMs === 'number'
          ? Math.max(0, player.economy.shipMeleeCooldownRemainingMs)
          : 0,
      stunGrenadeCharges:
        typeof player.economy?.stunGrenadeCharges === 'number'
          ? Math.max(0, player.economy.stunGrenadeCharges)
          : 2,
      stunGrenadeMaxCharges:
        typeof player.economy?.stunGrenadeMaxCharges === 'number'
          ? Math.max(1, player.economy.stunGrenadeMaxCharges)
          : 2,
      stunGrenadeRechargeRemainingMs:
        typeof player.economy?.stunGrenadeRechargeRemainingMs === 'number'
          ? Math.max(0, player.economy.stunGrenadeRechargeRemainingMs)
          : 0,
      stunMineCharges:
        typeof player.economy?.stunMineCharges === 'number'
          ? Math.max(0, player.economy.stunMineCharges)
          : 2,
      stunMineMaxCharges:
        typeof player.economy?.stunMineMaxCharges === 'number'
          ? Math.max(1, player.economy.stunMineMaxCharges)
          : 2,
      stunMineRechargeRemainingMs:
        typeof player.economy?.stunMineRechargeRemainingMs === 'number'
          ? Math.max(0, player.economy.stunMineRechargeRemainingMs)
          : 0,
      activeStunMinesCount:
        typeof player.economy?.activeStunMinesCount === 'number'
          ? Math.max(0, player.economy.activeStunMinesCount)
          : 0,
    });
  });

  list.sort((a, b) => a.joinedAtOrder - b.joinedAtOrder);
  return list;
}

const VALID_POLYGON_TYPES: ReadonlySet<string> = new Set([
  'SQUARE',
  'TRIANGLE',
  'PENTAGON',
]);

function extractPolygonsList(
  rawState: RawColyseusArenaState | undefined
): OnlinePolygonSnapshot[] {
  const list: OnlinePolygonSnapshot[] = [];
  if (!rawState?.polygons || typeof rawState.polygons.forEach !== 'function') {
    return list;
  }

  rawState.polygons.forEach((poly, key) => {
    const rawType = poly.polygonType || 'SQUARE';
    const polygonType: PolygonType = VALID_POLYGON_TYPES.has(rawType)
      ? (rawType as PolygonType)
      : 'SQUARE';
    list.push({
      id: poly.id || key,
      polygonType,
      x: typeof poly.x === 'number' ? poly.x : 0,
      y: typeof poly.y === 'number' ? poly.y : 0,
      rotation: typeof poly.rotation === 'number' ? poly.rotation : 0,
      hp: typeof poly.hp === 'number' ? poly.hp : 50,
      maxHp: typeof poly.maxHp === 'number' ? poly.maxHp : 50,
    });
  });

  return list;
}

function extractMeteoritesList(
  rawState: RawColyseusArenaState | undefined
): OnlineMeteoriteSnapshot[] {
  const list: OnlineMeteoriteSnapshot[] = [];
  if (!rawState?.meteorites || typeof rawState.meteorites.forEach !== 'function') {
    return list;
  }

  rawState.meteorites.forEach((meteor, key) => {
    const rawTier = meteor.tier || 'MED';
    const tier: OnlineMeteoriteSnapshot['tier'] =
      rawTier === 'BIG' || rawTier === 'MED' || rawTier === 'SMALL' || rawTier === 'TINY'
        ? rawTier
        : 'MED';
    const color: OnlineMeteoriteSnapshot['color'] =
      meteor.color === 'GREY' ? 'GREY' : 'BROWN';
    list.push({
      id: meteor.id || key,
      variantKey: meteor.variantKey || 'meteorBrown_med1',
      tier,
      color,
      x: typeof meteor.x === 'number' ? meteor.x : 0,
      y: typeof meteor.y === 'number' ? meteor.y : 0,
      rotation: typeof meteor.rotation === 'number' ? meteor.rotation : 0,
      radius: typeof meteor.radius === 'number' ? meteor.radius : 23,
      hp: typeof meteor.hp === 'number' ? meteor.hp : 60,
      maxHp: typeof meteor.maxHp === 'number' ? meteor.maxHp : 60,
    });
  });

  return list;
}

const VALID_ENEMY_ARCHETYPES: ReadonlySet<string> = new Set([
  'SENTINEL_SCOUT',
  'VANGUARD_STRIKER',
  'INTERCEPTOR_VELOZ',
  'COLOSO_BLINDADO',
  'FRANCOTIRADOR',
  'APEX_BOSS',
]);

const VALID_PROJECTILE_SHAPES: ReadonlySet<string> = new Set([
  'CIRCLE',
  'DIAMOND',
  'HEXAGON',
  'BOLT',
]);

function parseEnemyAIState(raw: string | undefined): EnemyAIState {
  if (raw === 'CHASE' || raw === 'COMBAT') {
    return raw;
  }
  return 'PATROL';
}

function extractEnemiesList(
  rawState: RawColyseusArenaState | undefined
): OnlineEnemySnapshot[] {
  const list: OnlineEnemySnapshot[] = [];
  if (!rawState?.enemies || typeof rawState.enemies.forEach !== 'function') {
    return list;
  }

  rawState.enemies.forEach((enemy, key) => {
    const rawArch = enemy.archetypeId || 'SENTINEL_SCOUT';
    const archetypeId: EnemyArchetypeId = VALID_ENEMY_ARCHETYPES.has(rawArch)
      ? (rawArch as EnemyArchetypeId)
      : 'SENTINEL_SCOUT';
    list.push({
      id: enemy.id || key,
      archetypeId,
      x: typeof enemy.x === 'number' ? enemy.x : 0,
      y: typeof enemy.y === 'number' ? enemy.y : 0,
      hullRotation:
        typeof enemy.hullRotation === 'number' ? enemy.hullRotation : 0,
      aimAngle: typeof enemy.aimAngle === 'number' ? enemy.aimAngle : 0,
      hp: typeof enemy.hp === 'number' ? enemy.hp : 80,
      maxHp: typeof enemy.maxHp === 'number' ? enemy.maxHp : 80,
      aiState: parseEnemyAIState(enemy.aiState),
      telegraphActive: Boolean(enemy.telegraphActive),
      telegraphProgress:
        typeof enemy.telegraphProgress === 'number'
          ? enemy.telegraphProgress
          : 0,
      telegraphRangePx:
        typeof enemy.telegraphRangePx === 'number'
          ? enemy.telegraphRangePx
          : 560,
      stunRemainingMs:
        typeof enemy.stunRemainingMs === 'number'
          ? Math.max(0, enemy.stunRemainingMs)
          : 0,
      stunTotalMs:
        typeof enemy.stunTotalMs === 'number'
          ? Math.max(0, enemy.stunTotalMs)
          : 0,
      slowRemainingMs:
        typeof enemy.slowRemainingMs === 'number'
          ? Math.max(0, enemy.slowRemainingMs)
          : 0,
    });
  });

  return list;
}

const VALID_GROUND_ENEMY_CLASSES: ReadonlySet<string> = new Set([
  'ASSAULTER',
  'RIFLEMAN',
  'SHOTGUNNER',
  'HEAVY',
  'SNIPER',
  'SUPPORT_ENGINEER',
  'SABOTEUR',
  'DEMOLITION',
]);

const VALID_GROUND_ENEMY_AI_STATES: ReadonlySet<string> = new Set([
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
]);

const VALID_GROUND_ENEMY_ANIM_STATES: ReadonlySet<string> = new Set([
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
]);

const VALID_GROUND_ENEMY_TELEGRAPH_KINDS: ReadonlySet<string> = new Set([
  'NONE',
  'MELEE_SLASH',
  'HEAVY_SLAM',
  'SNIPER_LASER',
  'BARRIER_DEPLOY',
  'SABOTAGE_CHANNEL',
  'DEMOLITION_CHARGE',
]);

function extractGroundEnemiesList(
  rawState: RawColyseusArenaState | undefined
): OnlineGroundEnemySnapshot[] {
  const list: OnlineGroundEnemySnapshot[] = [];
  if (
    !rawState?.groundEnemies ||
    typeof rawState.groundEnemies.forEach !== 'function'
  ) {
    return list;
  }

  rawState.groundEnemies.forEach((enemy, key) => {
    const rawClass = enemy.classId || 'RIFLEMAN';
    const classId: AnyGroundEnemyClassId = VALID_GROUND_ENEMY_CLASSES.has(rawClass)
      ? (rawClass as AnyGroundEnemyClassId)
      : 'RIFLEMAN';
    const rawAi = enemy.aiState || 'PATROL';
    const aiState: GroundEnemyAIState = VALID_GROUND_ENEMY_AI_STATES.has(rawAi)
      ? (rawAi as GroundEnemyAIState)
      : 'PATROL';
    const rawAnim = enemy.animState || 'IDLE';
    const animState: GroundEnemyAnimState = VALID_GROUND_ENEMY_ANIM_STATES.has(
      rawAnim
    )
      ? (rawAnim as GroundEnemyAnimState)
      : 'IDLE';
    const rawTele = enemy.telegraphKind || 'NONE';
    const telegraphKind: ExtendedGroundEnemyTelegraphKind =
      VALID_GROUND_ENEMY_TELEGRAPH_KINDS.has(rawTele)
        ? (rawTele as ExtendedGroundEnemyTelegraphKind)
        : 'NONE';

    list.push({
      id: enemy.id || key,
      classId,
      name: enemy.name || 'Enemigo Terrestre',
      x: typeof enemy.x === 'number' ? enemy.x : 0,
      y: typeof enemy.y === 'number' ? enemy.y : 0,
      vx: typeof enemy.vx === 'number' ? enemy.vx : 0,
      vy: typeof enemy.vy === 'number' ? enemy.vy : 0,
      facingAngle:
        typeof enemy.facingAngle === 'number' ? enemy.facingAngle : 0,
      aimAngle: typeof enemy.aimAngle === 'number' ? enemy.aimAngle : 0,
      hp: typeof enemy.hp === 'number' ? enemy.hp : 100,
      maxHp: typeof enemy.maxHp === 'number' ? enemy.maxHp : 100,
      shieldHp: typeof enemy.shieldHp === 'number' ? enemy.shieldHp : 0,
      aiState,
      animState,
      weaponId: enemy.weaponId || 'ENEMY_PULSE_RIFLE',
      magAmmo: typeof enemy.magAmmo === 'number' ? enemy.magAmmo : 0,
      maxMagAmmo: typeof enemy.maxMagAmmo === 'number' ? enemy.maxMagAmmo : 0,
      telegraphActive: Boolean(enemy.telegraphActive),
      telegraphKind,
      telegraphProgress:
        typeof enemy.telegraphProgress === 'number'
          ? enemy.telegraphProgress
          : 0,
      telegraphAngle:
        typeof enemy.telegraphAngle === 'number' ? enemy.telegraphAngle : 0,
      telegraphRangePx:
        typeof enemy.telegraphRangePx === 'number'
          ? enemy.telegraphRangePx
          : 0,
      hasDefensiveBuff: Boolean(enemy.hasDefensiveBuff),
      isInvasionUnit: Boolean(enemy.isInvasionUnit),
      stunRemainingMs:
        typeof enemy.stunRemainingMs === 'number'
          ? Math.max(0, enemy.stunRemainingMs)
          : 0,
      stunTotalMs:
        typeof enemy.stunTotalMs === 'number'
          ? Math.max(0, enemy.stunTotalMs)
          : 0,
      slowRemainingMs:
        typeof enemy.slowRemainingMs === 'number'
          ? Math.max(0, enemy.slowRemainingMs)
          : 0,
    });
  });

  return list;
}

function extractTacticalDeployablesList(
  rawState: RawColyseusArenaState | undefined
): OnlineTacticalDeployableSnapshot[] {
  const list: OnlineTacticalDeployableSnapshot[] = [];
  if (
    !rawState?.tacticalDeployables ||
    typeof rawState.tacticalDeployables.forEach !== 'function'
  ) {
    return list;
  }
  rawState.tacticalDeployables.forEach((item, key) => {
    list.push({
      id: item.id || key,
      kind: item.kind === 'STUN_MINE' ? 'STUN_MINE' : 'STUN_GRENADE',
      ownerSessionId: item.ownerSessionId || '',
      x: typeof item.x === 'number' ? item.x : 0,
      y: typeof item.y === 'number' ? item.y : 0,
      vx: typeof item.vx === 'number' ? item.vx : 0,
      vy: typeof item.vy === 'number' ? item.vy : 0,
      blastRadiusPx:
        typeof item.blastRadiusPx === 'number' ? item.blastRadiusPx : 168,
      triggerRadiusPx:
        typeof item.triggerRadiusPx === 'number' ? item.triggerRadiusPx : 94,
      armed: Boolean(item.armed),
      remainingMs:
        typeof item.remainingMs === 'number' ? Math.max(0, item.remainingMs) : 0,
      maxLifetimeMs:
        typeof item.maxLifetimeMs === 'number'
          ? Math.max(1, item.maxLifetimeMs)
          : 1000,
    });
  });
  return list;
}

function extractPlayerMecaLoadoutsMap(
  rawState: RawColyseusArenaState | undefined
): Record<string, OnlinePlayerMecaLoadoutSnapshot> {
  const map: Record<string, OnlinePlayerMecaLoadoutSnapshot> = {};
  if (
    !rawState?.playerMecaLoadouts ||
    typeof rawState.playerMecaLoadouts.forEach !== 'function'
  ) {
    return map;
  }
  rawState.playerMecaLoadouts.forEach((entry, key) => {
    const sid = entry.sessionId || key;
    map[sid] = {
      sessionId: sid,
      active: Boolean(entry.active),
      presetId: entry.presetId || '',
      presetName: entry.presetName || '',
      chassisId: entry.chassisId || '',
      slotsCsv: entry.slotsCsv || '',
      collisionRadiusPx:
        typeof entry.collisionRadiusPx === 'number' && entry.collisionRadiusPx > 0
          ? entry.collisionRadiusPx
          : 24,
      auxShieldCurrent:
        typeof entry.auxShieldCurrent === 'number'
          ? Math.max(0, entry.auxShieldCurrent)
          : 0,
      auxShieldMax:
        typeof entry.auxShieldMax === 'number'
          ? Math.max(0, entry.auxShieldMax)
          : 0,
      armorDrPct:
        typeof entry.armorDrPct === 'number'
          ? Math.max(0, Math.min(100, entry.armorDrPct))
          : 0,
      revision: typeof entry.revision === 'number' ? entry.revision : 0,
    };
  });
  return map;
}

function extractMecaSubsystemsList(
  rawState: RawColyseusArenaState | undefined
): OnlineMecaSubsystemSnapshot[] {
  const list: OnlineMecaSubsystemSnapshot[] = [];
  if (
    !rawState?.mecaSubsystems ||
    typeof rawState.mecaSubsystems.forEach !== 'function'
  ) {
    return list;
  }
  rawState.mecaSubsystems.forEach((item, key) => {
    const kind: OnlineMecaSubsystemSnapshot['kind'] =
      item.kind === 'HOMING_MISSILE'
        ? 'HOMING_MISSILE'
        : item.kind === 'ORBITAL_DRONE'
          ? 'ORBITAL_DRONE'
          : 'AUTO_TURRET';
    list.push({
      id: item.id || key,
      ownerSessionId: item.ownerSessionId || '',
      kind,
      componentId: item.componentId || '',
      x: typeof item.x === 'number' ? item.x : 0,
      y: typeof item.y === 'number' ? item.y : 0,
      angleRad: typeof item.angleRad === 'number' ? item.angleRad : 0,
      colorHex: item.colorHex || '#34d399',
      orbitIndex: typeof item.orbitIndex === 'number' ? item.orbitIndex : 0,
      isActive: item.isActive !== false,
    });
  });
  return list;
}

function extractProjectilesList(
  rawState: RawColyseusArenaState | undefined
): OnlineProjectileSnapshot[] {
  const list: OnlineProjectileSnapshot[] = [];
  if (
    !rawState?.projectiles ||
    typeof rawState.projectiles.forEach !== 'function'
  ) {
    return list;
  }

  rawState.projectiles.forEach((proj, key) => {
    const rawShape = proj.shape || 'CIRCLE';
    const shape: ProjectileShapeType = VALID_PROJECTILE_SHAPES.has(rawShape)
      ? (rawShape as ProjectileShapeType)
      : 'CIRCLE';
    list.push({
      id: proj.id || key,
      ownerSessionId: proj.ownerSessionId || '',
      faction:
        proj.faction === 'ENEMY'
          ? 'ENEMY'
          : proj.faction === 'PILOT'
            ? 'PILOT'
            : proj.faction === 'GROUND_ENEMY'
              ? 'GROUND_ENEMY'
              : 'PLAYER',
      x: typeof proj.x === 'number' ? proj.x : 0,
      y: typeof proj.y === 'number' ? proj.y : 0,
      vx: typeof proj.vx === 'number' ? proj.vx : 0,
      vy: typeof proj.vy === 'number' ? proj.vy : 0,
      radius: typeof proj.radius === 'number' ? proj.radius : 6,
      colorHex: proj.colorHex || '#38bdf8',
      shape,
      trailLength:
        typeof proj.trailLength === 'number' ? proj.trailLength : 16,
      isDevastator: Boolean(proj.isDevastator),
    });
  });

  return list;
}

function mapConnectionErrorToSpanish(
  error: unknown,
  endpointLabel?: string
): string {
  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : '';

  if (rawMessage.includes('AUTH_IMPERSONATION_BLOCKED')) {
    return 'El servidor rechazó un intento de suplantación de identidad. Inicia sesión con tu cuenta o accede como invitado.';
  }
  if (rawMessage.includes('AUTH_INVALID')) {
    return 'Tu sesión de cuenta expiró o no es válida. Vuelve a iniciar sesión e inténtalo de nuevo.';
  }
  if (
    rawMessage.includes('ROOM_FULL') ||
    rawMessage.includes('is full') ||
    rawMessage.includes('locked')
  ) {
    return `La sala está llena (${MAX_ROOM_PLAYERS}/${MAX_ROOM_PLAYERS} jugadores).`;
  }
  if (rawMessage.includes('MATCH_ALREADY_STARTED')) {
    return 'La partida ya está en curso.';
  }
  if (
    rawMessage.includes('not found') ||
    rawMessage.includes('ROOM_NOT_FOUND') ||
    rawMessage.includes('not available')
  ) {
    return 'No se encontró ninguna sala activa con ese código o la sala acaba de cerrarse.';
  }
  if (
    rawMessage.includes('Failed to fetch') ||
    rawMessage.includes('NetworkError') ||
    rawMessage.includes('Load failed') ||
    rawMessage.includes('ECONNREFUSED')
  ) {
    const targetInfo = endpointLabel ? ` (${endpointLabel})` : '';
    return `No se pudo conectar con el servidor multijugador${targetInfo}. Si el servidor en Render estaba inactivo, espera unos segundos mientras despierta y vuelve a intentarlo.`;
  }
  return rawMessage.trim().length > 0
    ? rawMessage
    : 'No se pudo conectar con el servidor multijugador.';
}

type SessionListener = (snapshot: OnlineSessionSnapshot) => void;
type EvolutionResultListener = (payload: EvolutionResultPayload) => void;
type ActionFeedbackListener = (payload: OnlineActionFeedbackPayload) => void;
type CombatEventListener = (payload: OnlineCombatEventPayload) => void;
type EmbarkResultListener = (payload: EmbarkResultPayload) => void;

export interface CreatePrivateRoomOptions {
  readonly stationMode?: boolean;
  readonly endpointOverride?: string;
  readonly accessToken?: string;
}

export interface JoinRoomOptions {
  readonly endpointOverride?: string;
  readonly accessToken?: string;
}

const MAX_COOP_INPUT_WS_BUFFERED_BYTES = 4096;
const EMPTY_GROUND_ENEMIES: readonly OnlineGroundEnemySnapshot[] = [];
const RECONNECT_BACKOFF_DELAYS_MS: readonly number[] = [650, 1300, 2400, 3800];

/**
 * Evita bufferbloat en redes móviles lentas: si la cola del WebSocket ya supera 4 KB,
 * descarta inputs continuos redundantes, pero NUNCA descarta un paquete explícito de parada.
 */
export function shouldDropContinuousCoopInputForBackpressure(
  payload: Phase1PlayerInputPayload,
  bufferedAmountBytes: number
): boolean {
  const isExplicitStop =
    payload.moveX === 0 &&
    payload.moveY === 0 &&
    !payload.isPrimaryFirePressed;
  if (isExplicitStop) return false;
  return bufferedAmountBytes > MAX_COOP_INPUT_WS_BUFFERED_BYTES;
}

function getCoopRoomWsBufferedAmount(
  room: SessionRoomTransportLike | null
): number {
  if (!room) return 0;
  try {
    const conn = (
      room as unknown as {
        connection?: {
          transport?: { ws?: { bufferedAmount?: number } };
          ws?: { bufferedAmount?: number };
        };
      }
    ).connection;
    const raw = conn?.transport?.ws?.bufferedAmount ?? conn?.ws?.bufferedAmount;
    return typeof raw === 'number' && Number.isFinite(raw) ? raw : 0;
  } catch {
    return 0;
  }
}

/**
 * Servicio cliente de Colyseus para el modo Multijugador Online Cooperativo.
 * Encapsula la creación/unión por código, sincronización de lobby/arena, Estación Orbital Aegis-Hex,
 * progresión autoritativa, evoluciones, habilidades, estaciones, reconexión automática móvil y combate.
 */
export class OnlineRoomService {
  private room: SessionRoomTransportLike | null = null;
  private activeClient: Client | null = null;
  private activeEndpointLabel = '';
  private lastReconnectionToken: string | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private connectionGeneration = 0;
  private snapshot: OnlineSessionSnapshot = createInitialSnapshot();
  private readonly listeners = new Set<SessionListener>();
  private readonly evolutionResultListeners = new Set<EvolutionResultListener>();
  private readonly actionFeedbackListeners = new Set<ActionFeedbackListener>();
  private readonly combatEventListeners = new Set<CombatEventListener>();
  private readonly embarkResultListeners = new Set<EmbarkResultListener>();
  private isIntentionalLeave = false;

  public getSnapshot(): OnlineSessionSnapshot {
    return this.snapshot;
  }

  public getActiveRoom(): Room | null {
    return this.snapshot.isLocalOffline ? null : (this.room as Room | null);
  }

  public isLocalOfflineActive(): boolean {
    return (
      this.snapshot.isLocalOffline &&
      this.room instanceof OfflineStationRoom &&
      this.snapshot.phase === 'IN_GAME'
    );
  }

  /**
   * Avanza la simulación local OFFLINE en lockstep síncrono con el bucle 60 FPS de Phaser
   * (sin setInterval 20 Hz, sin drift de predicción y sin red).
   */
  public stepLocalOfflineFrame(deltaMs: number): void {
    if (
      this.snapshot.isLocalOffline &&
      this.room instanceof OfflineStationRoom &&
      this.room.isFrameDriven()
    ) {
      this.room.stepTick(deltaMs);
    }
  }

  /**
   * Inicia el modo OFFLINE de Aegis-Hex 100% local en el navegador.
   * Reutiliza exactamente el mismo mapa, hangar, físicas, IA, campaña y
   * sistemas de estación que ONLINE sin realizar ninguna conexión de red
   * (sin Colyseus, sin Render, sin Firebase, sin Auth).
   */
  public async startOfflineStationSession(
    options?: OfflineStationRoomOptions
  ): Promise<OfflineStationRoom> {
    await this.leaveRoomInternal(true);

    const frameDriven =
      options?.manualStepOnly === true ? false : (options?.frameDriven ?? true);
    const offlineRoom = new OfflineStationRoom({
      ...options,
      frameDriven,
    });
    this.attachRoom(
      offlineRoom,
      'MODO OFFLINE (LOCAL)',
      'IN_GAME',
      'LOCAL',
      true
    );
    await offlineRoom.start();
    return offlineRoom;
  }

  /**
   * Borra exclusivamente el guardado local del modo OFFLINE de Aegis-Hex
   * sin tocar jamás el progreso ONLINE, cuentas ni Supervivencia clásica.
   */
  public async resetOfflineStationProgress(): Promise<void> {
    await defaultOfflineProgressStore.clearAll();
  }

  public subscribe(listener: SessionListener): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public subscribeEvolutionResult(
    listener: EvolutionResultListener
  ): () => void {
    this.evolutionResultListeners.add(listener);
    return () => {
      this.evolutionResultListeners.delete(listener);
    };
  }

  public subscribeActionFeedback(listener: ActionFeedbackListener): () => void {
    this.actionFeedbackListeners.add(listener);
    return () => {
      this.actionFeedbackListeners.delete(listener);
    };
  }

  public subscribeCombatEvent(listener: CombatEventListener): () => void {
    this.combatEventListeners.add(listener);
    return () => {
      this.combatEventListeners.delete(listener);
    };
  }

  public subscribeEmbarkResult(listener: EmbarkResultListener): () => void {
    this.embarkResultListeners.add(listener);
    return () => {
      this.embarkResultListeners.delete(listener);
    };
  }

  public clearFeedback(): void {
    if (this.snapshot.errorMessage || this.snapshot.noticeMessage) {
      this.updateSnapshot({ errorMessage: null, noticeMessage: null });
    }
  }

  public async createPrivateRoom(
    playerName: string,
    options?: CreatePrivateRoomOptions
  ): Promise<boolean> {
    await this.leaveRoomInternal(true);

    const endpoints = options?.endpointOverride
      ? buildColyseusEndpointsFromUrl(options.endpointOverride)
      : resolveColyseusEndpoints();
    const safeName = sanitizePlayerName(playerName, 1);
    const stationMode = options?.stationMode ?? false;

    this.updateSnapshot({
      connectionState: 'CONNECTING',
      errorMessage: null,
      noticeMessage: null,
      serverEndpointLabel: endpoints.label,
    });

    try {
      const client = new Client(endpoints.wsEndpoint);
      const createPayload: Record<string, unknown> = {
        name: safeName,
        stationMode,
      };
      if (options?.accessToken && options.accessToken.trim().length > 0) {
        createPayload.accessToken = options.accessToken.trim();
      }
      const room = await client.create(ARENA_ROOM_NAME, createPayload);
      this.activeClient = client;
      this.activeEndpointLabel = endpoints.label;
      this.attachRoom(room, endpoints.label);
      return true;
    } catch (error) {
      this.updateSnapshot({
        connectionState: 'ERROR',
        errorMessage: mapConnectionErrorToSpanish(error, endpoints.label),
      });
      return false;
    }
  }

  public async joinRoomByCode(
    rawRoomCode: string,
    playerName: string,
    options?: JoinRoomOptions
  ): Promise<boolean> {
    const normalizedCode = normalizeRoomCode(rawRoomCode);
    if (!isValidRoomCode(normalizedCode)) {
      this.updateSnapshot({
        connectionState: 'ERROR',
        errorMessage:
          'Código inválido. Introduce los 6 caracteres alfanuméricos de la sala.',
      });
      return false;
    }

    await this.leaveRoomInternal(true);

    let activeEndpoints = options?.endpointOverride
      ? buildColyseusEndpointsFromUrl(options.endpointOverride)
      : resolveColyseusEndpoints();
    const safeName = sanitizePlayerName(playerName, 2);

    this.updateSnapshot({
      connectionState: 'CONNECTING',
      errorMessage: null,
      noticeMessage: null,
      serverEndpointLabel: activeEndpoints.label,
    });

    const queryResolveEndpoint = async (
      targetEndpoints: ResolvedColyseusEndpoints
    ): Promise<Response> => {
      return fetch(
        `${targetEndpoints.httpBaseUrl}/api/rooms/resolve/${encodeURIComponent(normalizedCode)}`,
        {
          method: 'GET',
          headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
        }
      );
    };

    try {
      let resolveResponse = await queryResolveEndpoint(activeEndpoints);

      // Si el cliente se abrió desde un entorno distinto a Render (ej. AI Studio o caché sin variable)
      // y el servidor local devuelve 404, probar automáticamente en el servidor público de Render.
      const renderEndpoints = buildColyseusEndpointsFromUrl(
        DEFAULT_PRODUCTION_COLYSEUS_URL
      );
      if (
        resolveResponse.status === 404 &&
        activeEndpoints.httpBaseUrl !== renderEndpoints.httpBaseUrl
      ) {
        try {
          const fallbackResponse = await queryResolveEndpoint(renderEndpoints);
          if (fallbackResponse.ok || fallbackResponse.status === 409) {
            resolveResponse = fallbackResponse;
            activeEndpoints = renderEndpoints;
            this.updateSnapshot({
              serverEndpointLabel: activeEndpoints.label,
            });
          }
        } catch {
          // Conservar la respuesta original si el fallback tampoco está accesible
        }
      }

      if (!resolveResponse.ok) {
        let serverCode = '';
        let serverMessage = '';
        try {
          const errJson = (await resolveResponse.json()) as {
            code?: string;
            message?: string;
          };
          if (typeof errJson.code === 'string') {
            serverCode = errJson.code;
          }
          if (typeof errJson.message === 'string' && errJson.message.trim()) {
            serverMessage = errJson.message.trim();
          }
        } catch {
          // Respuesta no JSON (p. ej. 404 HTML o 502 Bad Gateway de proxy)
        }

        let finalErrorMessage: string;
        if (
          resolveResponse.status === 404 &&
          serverCode === 'ROOM_NOT_FOUND'
        ) {
          finalErrorMessage = `No existe ninguna sala activa con el código ${normalizedCode}. Verifica que los 6 caracteres sean correctos y que el anfitrión mantenga la sala abierta.`;
        } else if (resolveResponse.status === 404) {
          finalErrorMessage =
            serverMessage ||
            `No se encontró ninguna sala activa con el código ${normalizedCode} en ${activeEndpoints.label}.`;
        } else if (
          resolveResponse.status === 502 ||
          resolveResponse.status === 503 ||
          resolveResponse.status === 504
        ) {
          finalErrorMessage = `El servidor multijugador (${activeEndpoints.label}) está despertando o temporalmente ocupado. Espera unos segundos y vuelve a intentarlo.`;
        } else if (serverMessage) {
          finalErrorMessage = serverMessage;
        } else {
          finalErrorMessage = `No se pudo validar el código de sala (HTTP ${resolveResponse.status}).`;
        }

        this.updateSnapshot({
          connectionState: 'ERROR',
          errorMessage: finalErrorMessage,
        });
        return false;
      }

      const resolved = (await resolveResponse.json()) as RoomResolveResponse;
      if (!resolved.roomId) {
        this.updateSnapshot({
          connectionState: 'ERROR',
          errorMessage: 'Respuesta inválida del servidor al resolver la sala.',
        });
        return false;
      }

      const client = new Client(activeEndpoints.wsEndpoint);
      const joinPayload: Record<string, unknown> = { name: safeName };
      if (options?.accessToken && options.accessToken.trim().length > 0) {
        joinPayload.accessToken = options.accessToken.trim();
      }
      const room = await client.joinById(resolved.roomId, joinPayload);
      this.activeClient = client;
      this.activeEndpointLabel = activeEndpoints.label;
      this.attachRoom(
        room,
        activeEndpoints.label,
        resolved.phase,
        resolved.roomCode || normalizedCode
      );
      return true;
    } catch (error) {
      this.updateSnapshot({
        connectionState: 'ERROR',
        errorMessage: mapConnectionErrorToSpanish(error, activeEndpoints.label),
      });
      return false;
    }
  }

  public requestStartMatch(): void {
    if (!this.room) return;
    if (!this.snapshot.isLocalHost) {
      this.updateSnapshot({
        errorMessage: 'Solo el anfitrión de la sala puede iniciar la partida.',
      });
      return;
    }
    this.updateSnapshot({ errorMessage: null });
    this.room.send(PHASE1_MESSAGE_TYPES.START_MATCH, {});
  }

  public sendPlayerInput(payload: Phase1PlayerInputPayload): void {
    if (!this.room || this.snapshot.phase !== 'IN_GAME') {
      return;
    }
    if (!this.snapshot.isLocalOffline) {
      const buffered = getCoopRoomWsBufferedAmount(this.room);
      if (shouldDropContinuousCoopInputForBackpressure(payload, buffered)) {
        return;
      }
    }
    try {
      this.room.send(PHASE1_MESSAGE_TYPES.PLAYER_INPUT, payload);
    } catch {
      // Ignorar fallos transitorios si el socket acaba de cerrarse
    }
  }

  public selectEvolution(evolutionId: string): void {
    this.sendInGameMessage(PHASE1_MESSAGE_TYPES.SELECT_EVOLUTION, {
      evolutionId,
    });
  }

  public activateParry(): void {
    this.sendInGameMessage(PHASE1_MESSAGE_TYPES.ACTIVATE_PARRY, {});
  }

  public activateSpecialAbility(movementHint?: {
    moveX: number;
    moveY: number;
  }): void {
    const payload =
      movementHint &&
      Number.isFinite(movementHint.moveX) &&
      Number.isFinite(movementHint.moveY)
        ? {
            moveX: Math.max(-1, Math.min(1, movementHint.moveX)),
            moveY: Math.max(-1, Math.min(1, movementHint.moveY)),
          }
        : {};
    this.sendInGameMessage(PHASE1_MESSAGE_TYPES.ACTIVATE_ABILITY, payload);
  }

  public activateAuxiliarySkill(slotKey: AuxiliarySkillSlotKey): void {
    this.sendInGameMessage(PHASE1_MESSAGE_TYPES.ACTIVATE_AUX_SKILL, {
      slotKey,
    });
  }

  public requestStationRepair(mode: 'PARTIAL' | 'FULL'): void {
    this.sendInGameMessage(PHASE1_MESSAGE_TYPES.STATION_REPAIR, { mode });
  }

  public requestBuyAuxiliarySkill(skillId: string): void {
    this.sendInGameMessage(PHASE1_MESSAGE_TYPES.STATION_BUY_SKILL, { skillId });
  }

  public requestEquipAuxiliarySkill(
    slotKey: AuxiliarySkillSlotKey,
    skillId: string | null
  ): void {
    this.sendInGameMessage(PHASE1_MESSAGE_TYPES.EQUIP_AUX_SKILL, {
      slotKey,
      skillId,
    });
  }

  public setCombatBlocked(blocked: boolean): void {
    this.sendInGameMessage(PHASE1_MESSAGE_TYPES.SET_COMBAT_BLOCKED, {
      blocked,
    });
  }

  public requestToggleEmbark(
    action: PlayerToggleEmbarkPayload['action'] = 'TOGGLE'
  ): void {
    this.sendInGameMessage(PHASE1_MESSAGE_TYPES.PLAYER_TOGGLE_EMBARK, {
      action,
    });
  }

  public requestHangarRealignShip(): void {
    this.sendInGameMessage(PHASE1_MESSAGE_TYPES.HANGAR_REALIGN_SHIP, {
      confirm: true,
    });
  }

  public requestSetCalibrationProfile(
    profileId: ShipCalibrationProfileId
  ): void {
    this.sendInGameMessage(PHASE1_MESSAGE_TYPES.WORKSHOP_SET_CALIBRATION, {
      profileId,
    });
  }

  public requestSetReactorCircuit(
    circuitId: ReactorCircuitId,
    level: ReactorCircuitLevel
  ): void {
    this.sendInGameMessage(PHASE1_MESSAGE_TYPES.REACTOR_SET_CIRCUIT, {
      circuitId,
      level,
    });
  }

  public requestReactorAction(action: ReactorControlActionType): void {
    this.sendInGameMessage(PHASE1_MESSAGE_TYPES.REACTOR_ACTION, {
      action,
    });
  }

  public requestSetSecurityDoor(
    doorId: string,
    mode: SecurityDoorControlMode | 'RESET_ALL_DOORS'
  ): void {
    const payload: SecuritySetDoorPayload = { doorId, mode };
    this.sendInGameMessage(PHASE1_MESSAGE_TYPES.SECURITY_SET_DOOR, payload);
  }

  public requestSetSecuritySystem(payload: SecuritySetSystemPayload): void {
    this.sendInGameMessage(PHASE1_MESSAGE_TYPES.SECURITY_SET_SYSTEM, payload);
  }

  public requestInfirmaryAction(payload: InfirmaryActionPayload): void {
    this.sendInGameMessage(PHASE1_MESSAGE_TYPES.INFIRMARY_ACTION, payload);
  }

  public requestArsenalAction(payload: ArsenalActionPayload): void {
    this.sendInGameMessage(PHASE1_MESSAGE_TYPES.ARSENAL_ACTION, payload);
  }

  public requestLaboratoryAction(payload: LaboratoryActionPayload): void {
    this.sendInGameMessage(PHASE1_MESSAGE_TYPES.LABORATORY_ACTION, payload);
  }

  public requestCommunicationsAction(
    payload: CommunicationsActionPayload
  ): void {
    this.sendInGameMessage(PHASE1_MESSAGE_TYPES.COMMUNICATIONS_ACTION, payload);
  }

  public requestOperationsAction(payload: OperationsActionPayload): void {
    this.sendInGameMessage(PHASE1_MESSAGE_TYPES.OPERATIONS_ACTION, payload);
  }

  public requestPilotCombatAction(payload: PilotCombatActionPayload): void {
    this.sendInGameMessage(PHASE1_MESSAGE_TYPES.PILOT_COMBAT_ACTION, payload);
  }

  public sendPilotCombatAction(payload: PilotCombatActionPayload): void {
    this.requestPilotCombatAction(payload);
  }

  public requestShipCombatAction(payload: ShipCombatActionPayload): void {
    this.sendInGameMessage(PHASE1_MESSAGE_TYPES.SHIP_COMBAT_ACTION, payload);
  }

  public sendShipCombatAction(payload: ShipCombatActionPayload): void {
    this.requestShipCombatAction(payload);
  }

  public requestInvasionAction(payload: InvasionActionPayload): void {
    this.sendInGameMessage(PHASE1_MESSAGE_TYPES.INVASION_ACTION, payload);
  }

  public sendInvasionAction(payload: InvasionActionPayload): void {
    this.requestInvasionAction(payload);
  }

  public requestMissionProgressionAction(
    payload: MissionProgressionActionPayload
  ): void {
    this.sendInGameMessage(
      PHASE1_MESSAGE_TYPES.MISSION_PROGRESSION_ACTION,
      payload
    );
  }

  public sendMissionProgressionAction(
    payload: MissionProgressionActionPayload
  ): void {
    this.requestMissionProgressionAction(payload);
  }

  public requestCampaignAction(payload: CampaignActionPayload): void {
    this.sendInGameMessage(PHASE1_MESSAGE_TYPES.CAMPAIGN_ACTION, payload);
  }

  public sendCampaignAction(payload: CampaignActionPayload): void {
    this.requestCampaignAction(payload);
  }

  /**
   * MECA UNION Fase 6 — Envía al servidor autoritativo la intención de equipar
   * un diseño guardado (`presetId`) o regresar a Modo Clásico (`null`).
   * Funciona tanto en Sala de Espera (`WAITING`) como en partida activa (`IN_GAME`).
   */
  public requestEquipMecaPreset(presetId: string | null): boolean {
    if (!this.room) {
      return false;
    }
    try {
      this.room.send(PHASE1_MESSAGE_TYPES.MECA_EQUIP_PRESET, {
        presetId: presetId ?? null,
      });
      return true;
    } catch {
      return false;
    }
  }

  public async leaveRoom(): Promise<void> {
    await this.leaveRoomInternal(true);
    this.updateSnapshot({
      ...createInitialSnapshot(),
      connectionState: 'IDLE',
    });
  }

  private sendInGameMessage(type: string, payload: unknown): void {
    if (!this.room || this.snapshot.phase !== 'IN_GAME') {
      return;
    }
    try {
      this.room.send(type, payload);
    } catch {
      // Ignorar si la conexión acaba de cerrarse
    }
  }

  private clearPendingReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private async leaveRoomInternal(intentional: boolean): Promise<void> {
    this.connectionGeneration += 1;
    this.clearPendingReconnectTimer();
    this.reconnectAttempt = 0;
    if (intentional) {
      this.lastReconnectionToken = null;
      this.activeClient = null;
    }
    const active = this.room;
    this.room = null;
    if (!active) return;

    this.isIntentionalLeave = intentional;
    try {
      await active.leave(true);
    } catch {
      // Ignorar si ya estaba cerrada
    } finally {
      this.isIntentionalLeave = false;
    }
  }

  private scheduleTokenReconnect(generation: number): void {
    if (generation !== this.connectionGeneration || this.isIntentionalLeave) {
      return;
    }
    const client = this.activeClient;
    const token = this.lastReconnectionToken;
    if (!client || !token || this.reconnectAttempt >= RECONNECT_BACKOFF_DELAYS_MS.length) {
      this.lastReconnectionToken = null;
      this.updateSnapshot({
        ...createInitialSnapshot(),
        connectionState: 'DISCONNECTED',
        errorMessage:
          'Se perdió la conexión con la sala multijugador. Puedes crear o unirte de nuevo.',
      });
      return;
    }

    const delayMs = RECONNECT_BACKOFF_DELAYS_MS[this.reconnectAttempt];
    this.reconnectAttempt += 1;
    this.updateSnapshot({
      connectionState: 'RECONNECTING',
      errorMessage: null,
      noticeMessage: `Reconectando con la sala (intento ${this.reconnectAttempt}/${RECONNECT_BACKOFF_DELAYS_MS.length})...`,
    });

    this.clearPendingReconnectTimer();
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (generation !== this.connectionGeneration || this.isIntentionalLeave) {
        return;
      }
      void client
        .reconnect(token)
        .then((reconnectedRoom) => {
          if (generation !== this.connectionGeneration || this.isIntentionalLeave) {
            void reconnectedRoom.leave(true).catch(() => undefined);
            return;
          }
          this.reconnectAttempt = 0;
          this.attachRoom(
            reconnectedRoom,
            this.activeEndpointLabel || this.snapshot.serverEndpointLabel,
            this.snapshot.phase,
            this.snapshot.roomCode,
            false
          );
          this.updateSnapshot({
            connectionState: 'CONNECTED',
            errorMessage: null,
            noticeMessage: 'Conexión restablecida con la sala.',
          });
        })
        .catch(() => {
          if (generation !== this.connectionGeneration || this.isIntentionalLeave) {
            return;
          }
          this.scheduleTokenReconnect(generation);
        });
    }, delayMs);
  }

  private attachRoom(
    room: SessionRoomTransportLike,
    endpointLabel: string,
    initialPhase?: OnlineRoomPhase,
    initialRoomCode?: string,
    isLocalOffline = false
  ): void {
    const generation = ++this.connectionGeneration;
    this.clearPendingReconnectTimer();
    this.reconnectAttempt = 0;
    this.room = room;
    this.isIntentionalLeave = false;

    const roomWithReconnect = room as unknown as {
      reconnectionToken?: string;
      onDrop?: (cb: (code: number) => void) => void;
      onReconnect?: (cb: () => void) => void;
    };
    if (!isLocalOffline && typeof roomWithReconnect.reconnectionToken === 'string' && roomWithReconnect.reconnectionToken) {
      this.lastReconnectionToken = roomWithReconnect.reconnectionToken;
    }

    const syncFromRoomState = () => {
      if (this.room !== room) return;
      const rawState = room.state as RawColyseusArenaState | undefined;
      const stationLayoutActive = Boolean(rawState?.stationLayoutActive);
      const players = extractPlayersList(rawState);
      const polygons = extractPolygonsList(rawState);
      const meteorites = extractMeteoritesList(rawState);
      const enemies = extractEnemiesList(rawState);
      const projectiles = extractProjectilesList(rawState);
      const tacticalDeployables = extractTacticalDeployablesList(rawState);
      const playerMecaLoadoutsBySession = extractPlayerMecaLoadoutsMap(rawState);
      const mecaSubsystems = extractMecaSubsystemsList(rawState);
      // En Supervivencia Online (stationLayoutActive === false), evitar extraer y asignar
      // en cada parche 20Hz los árboles masivos de estación/invasión/campaña/enemigos terrestres.
      const groundEnemies = stationLayoutActive
        ? extractGroundEnemiesList(rawState)
        : EMPTY_GROUND_ENEMIES;
      const stationSystems = stationLayoutActive
        ? extractStationSystemsSnapshot(rawState)
        : this.snapshot.stationSystems;
      const invasion = stationLayoutActive
        ? extractInvasionSnapshot(rawState)
        : this.snapshot.invasion;
      const missionsProgression = stationLayoutActive
        ? extractMissionProgressionSnapshot(rawState)
        : this.snapshot.missionsProgression;
      const campaign = stationLayoutActive
        ? extractCampaignSnapshot(rawState)
        : this.snapshot.campaign;
      const extractedSurvival = extractSurvivalState(rawState, room.sessionId);
      const hostSessionId = rawState?.hostSessionId || '';
      const phase: OnlineRoomPhase =
        rawState?.phase === 'IN_GAME' ||
        (!rawState?.phase && initialPhase === 'IN_GAME')
          ? 'IN_GAME'
          : 'WAITING';

      this.updateSnapshot({
        connectionState: 'CONNECTED',
        roomCode:
          rawState?.roomCode || initialRoomCode || this.snapshot.roomCode,
        roomId: room.roomId,
        phase,
        localSessionId: room.sessionId,
        hostSessionId,
        isLocalHost:
          Boolean(room.sessionId) && hostSessionId === room.sessionId,
        maxPlayers:
          typeof rawState?.maxPlayers === 'number'
            ? rawState.maxPlayers
            : MAX_ROOM_PLAYERS,
        worldWidth:
          typeof rawState?.worldWidth === 'number' && rawState.worldWidth > 0
            ? rawState.worldWidth
            : ARENA_CONFIG.worldWidth,
        worldHeight:
          typeof rawState?.worldHeight === 'number' && rawState.worldHeight > 0
            ? rawState.worldHeight
            : ARENA_CONFIG.worldHeight,
        safeZoneCenterX:
          typeof rawState?.safeZoneCenterX === 'number'
            ? rawState.safeZoneCenterX
            : SAFE_ZONE_CONFIG.centerX,
        safeZoneCenterY:
          typeof rawState?.safeZoneCenterY === 'number'
            ? rawState.safeZoneCenterY
            : SAFE_ZONE_CONFIG.centerY,
        safeZoneRadius:
          typeof rawState?.safeZoneRadius === 'number' &&
          rawState.safeZoneRadius > 0
            ? rawState.safeZoneRadius
            : SAFE_ZONE_CONFIG.radiusPx,
        stationLayoutActive,
        stationSystems,
        invasion,
        missionsProgression,
        campaign,
        survival: extractedSurvival.survival,
        survivalDrops: extractedSurvival.survivalDrops,
        playerOrbsBySession: extractedSurvival.playerOrbsBySession,
        playerCosmeticsBySession: extractedSurvival.playerCosmeticsBySession,
        playerMecaLoadoutsBySession,
        mecaSubsystems,
        players,
        polygons,
        meteorites,
        enemies,
        groundEnemies,
        projectiles,
        tacticalDeployables,
        isLocalOffline,
        serverEndpointLabel: endpointLabel,
      });
    };

    let lastObservedPhase = '';
    let lastSyncAtMs = 0;
    let pendingCoalescedRafId: number | null = null;
    const browserGlobal = globalThis as unknown as {
      requestAnimationFrame?: (cb: () => void) => number;
      cancelAnimationFrame?: (id: number) => void;
    };
    const canCoalesceRaf =
      !isLocalOffline &&
      typeof browserGlobal.requestAnimationFrame === 'function';

    const flushStateSync = () => {
      pendingCoalescedRafId = null;
      lastSyncAtMs =
        typeof performance !== 'undefined' ? performance.now() : Date.now();
      syncFromRoomState();
    };

    room.onStateChange(() => {
      if (this.room !== room) return;
      const rawState = room.state as RawColyseusArenaState | undefined;
      const nextPhase = rawState?.phase ?? '';
      const phaseChanged = nextPhase !== lastObservedPhase;
      lastObservedPhase = nextPhase;

      if (!canCoalesceRaf || phaseChanged) {
        if (
          pendingCoalescedRafId !== null &&
          typeof browserGlobal.cancelAnimationFrame === 'function'
        ) {
          browserGlobal.cancelAnimationFrame(pendingCoalescedRafId);
          pendingCoalescedRafId = null;
        }
        flushStateSync();
        return;
      }

      const now =
        typeof performance !== 'undefined' ? performance.now() : Date.now();
      // Si acaba de sincronizarse en el mismo frame (< 14 ms), agrupar en el siguiente rAF
      // para evitar congelamientos en móviles tras ráfagas de parches acumulados por jitter
      if (now - lastSyncAtMs < 14) {
        if (
          pendingCoalescedRafId === null &&
          typeof browserGlobal.requestAnimationFrame === 'function'
        ) {
          pendingCoalescedRafId =
            browserGlobal.requestAnimationFrame(flushStateSync);
        }
        return;
      }

      flushStateSync();
    });

    room.onMessage(
      PHASE1_MESSAGE_TYPES.ROOM_ERROR,
      (payload: RoomErrorPayload) => {
        if (this.room !== room) return;
        this.updateSnapshot({
          errorMessage:
            payload?.message || 'Acción rechazada por el servidor de sala.',
        });
      }
    );

    room.onMessage(PHASE1_MESSAGE_TYPES.MATCH_STARTED, () => {
      if (this.room !== room) return;
      this.updateSnapshot({
        phase: 'IN_GAME',
        isLocalOffline,
        errorMessage: null,
        noticeMessage: isLocalOffline
          ? 'Partida OFFLINE en Aegis-Hex iniciada.'
          : 'Partida cooperativa iniciada.',
      });
    });

    room.onMessage(
      PHASE1_MESSAGE_TYPES.EVOLUTION_RESULT,
      (payload: EvolutionResultPayload) => {
        if (this.room !== room || !payload) return;
        this.evolutionResultListeners.forEach((listener) => listener(payload));
      }
    );

    room.onMessage(
      PHASE1_MESSAGE_TYPES.ACTION_FEEDBACK,
      (payload: OnlineActionFeedbackPayload) => {
        if (this.room !== room || !payload) return;
        this.actionFeedbackListeners.forEach((listener) => listener(payload));
      }
    );

    room.onMessage(
      PHASE1_MESSAGE_TYPES.COMBAT_EVENT,
      (payload: OnlineCombatEventPayload) => {
        if (this.room !== room || !payload) return;
        this.combatEventListeners.forEach((listener) => listener(payload));
      }
    );

    room.onMessage(
      PHASE1_MESSAGE_TYPES.EMBARK_RESULT,
      (payload: EmbarkResultPayload) => {
        if (this.room !== room || !payload) return;
        this.embarkResultListeners.forEach((listener) => listener(payload));
      }
    );

    roomWithReconnect.onDrop?.((_code) => {
      if (this.room !== room || this.isIntentionalLeave || isLocalOffline) return;
      this.updateSnapshot({
        connectionState: 'RECONNECTING',
        errorMessage: null,
        noticeMessage: 'Conexión móvil inestable. Reconectando automáticamente...',
      });
    });

    roomWithReconnect.onReconnect?.(() => {
      if (this.room !== room || this.isIntentionalLeave || isLocalOffline) return;
      if (
        typeof roomWithReconnect.reconnectionToken === 'string' &&
        roomWithReconnect.reconnectionToken
      ) {
        this.lastReconnectionToken = roomWithReconnect.reconnectionToken;
      }
      this.reconnectAttempt = 0;
      this.updateSnapshot({
        connectionState: 'CONNECTED',
        errorMessage: null,
        noticeMessage: 'Conexión restablecida con la sala.',
      });
      syncFromRoomState();
    });

    room.onError((_code, message) => {
      if (this.room !== room) return;
      this.updateSnapshot({
        errorMessage: message || 'Error de comunicación con la sala.',
      });
    });

    room.onLeave((code) => {
      if (this.room !== room) return;
      if (
        pendingCoalescedRafId !== null &&
        typeof browserGlobal.cancelAnimationFrame === 'function'
      ) {
        browserGlobal.cancelAnimationFrame(pendingCoalescedRafId);
        pendingCoalescedRafId = null;
      }
      this.room = null;

      if (this.isIntentionalLeave || code === CloseCode.CONSENTED) {
        this.lastReconnectionToken = null;
        this.updateSnapshot({
          ...createInitialSnapshot(),
          connectionState: 'IDLE',
        });
        return;
      }

      const canAutoReconnect =
        !isLocalOffline &&
        code !== 1000 &&
        this.snapshot.phase === 'IN_GAME' &&
        Boolean(this.lastReconnectionToken) &&
        Boolean(this.activeClient);

      if (canAutoReconnect) {
        this.scheduleTokenReconnect(generation);
        return;
      }

      this.lastReconnectionToken = null;
      this.updateSnapshot({
        ...createInitialSnapshot(),
        connectionState: 'DISCONNECTED',
        errorMessage:
          'Se perdió la conexión con la sala multijugador. Puedes crear o unirte de nuevo.',
      });
    });

    // Publicar estado inicial inmediatamente
    syncFromRoomState();
  }

  private updateSnapshot(partial: Partial<OnlineSessionSnapshot>): void {
    this.snapshot = {
      ...this.snapshot,
      ...partial,
    };
    this.listeners.forEach((listener) => {
      listener(this.snapshot);
    });
  }
}

export const onlineRoomService = new OnlineRoomService();
