import {
  resolveValidatedLoadoutBonuses,
  type ValidatedCosmeticLoadoutBonuses,
} from '../../shared/config/CosmeticsAndRankingConfig';
import {
  AUXILIARY_SKILL_CATALOG,
  ENEMY_RESOURCE_REWARDS,
  findAuxiliarySkillById,
  POLYGON_RESOURCE_REWARDS,
  REPAIR_STATION_OPTIONS_CONFIG,
  SAFE_ZONE_STATIONS_CONFIG,
} from '../../shared/config/EconomyConfig';
import { ENEMY_ARCHETYPES } from '../../shared/config/EnemyConfig';
import type { ServerSurvivalEngine } from './ServerSurvivalEngine';
import {
  EVOLUTION_DEFINITIONS,
  INITIAL_EVOLUTION_ID,
} from '../../shared/config/EvolutionConfig';
import {
  calculateRequiredXpForLevel,
  EXPERIENCE_CONFIG,
} from '../../shared/config/ExperienceConfig';
import { PARRY_DEFAULT_CONFIG } from '../../shared/config/ParryConfig';
import { POLYGON_ARCHETYPES } from '../../shared/config/PolygonConfig';
import { SAFE_ZONE_CONFIG } from '../../shared/config/SafeZoneConfig';
import {
  computeReactorCoolingRatePerSecC,
  computeReactorHeatGenerationPerSecC,
  computeReactorTotalConsumptionMw,
  DEFAULT_UNLOCKED_PILOT_EQUIPMENT_IDS,
  findPilotEquipmentById,
  getHangarBayByIndex,
  getShipCalibrationProfileById,
  getStationSolidBlockById,
  HANGAR_BAYS,
  isPointInsideInfirmaryRoom,
  isValidMedicalEmergencyProtocolId,
  isValidMedicalPodId,
  isValidPilotAmmoTypeId,
  isValidPilotEquipmentItemId,
  isValidPilotLoadoutProfileSlotId,
  isValidPilotMeleeId,
  isValidPilotShieldId,
  isValidPilotUtilityId,
  isValidPilotWeaponId,
  isValidReactorCircuitId,
  isValidReactorCircuitLevel,
  isValidSecurityAlarmLevel,
  isValidSecurityCameraId,
  isValidSecurityTurretId,
  isValidShipCalibrationProfileId,
  MEDICAL_EMERGENCY_PROTOCOLS,
  PASSIVE_BAY_REPAIR_PERCENT_PER_SEC,
  PILOT_AMMO_TYPES_CATALOG,
  PILOT_BASE_MAX_HP,
  PILOT_EQUIPMENT_CATALOG,
  PILOT_LOADOUT_PROFILE_SLOTS,
  getPilotFirearmCombatSpecById,
  REACTOR_CIRCUITS,
  STATION_INFIRMARY_CONFIG,
  STATION_INTERIOR_DOORS,
  STATION_INTERIOR_TURRETS,
  STATION_MEDICAL_PODS,
  STATION_QUICK_REPAIR_OPTIONS_CONFIG,
  STATION_REACTOR_CONFIG,
  STATION_SECURITY_CAMERAS,
  STATION_SECURITY_CONFIG,
  STATION_TERMINALS,
  type MedicalEmergencyProtocolId,
  type MedicalPodId,
  type MedicalPodStatus,
  type PilotAmmoTypeId,
  type PilotEquipmentItemId,
  type PilotLoadoutProfileSlotId,
  type PilotMeleeId,
  type PilotSavedLoadoutProfile,
  type PilotShieldId,
  type PilotUtilityId,
  type PilotWeaponId,
  type ReactorCircuitId,
  type ReactorCircuitLevel,
  type SecurityAlarmLevel,
  type SecurityCameraId,
  type SecurityDoorControlMode,
  type SecurityEventLogEntry,
  type SecurityTurretId,
  type SecurityTurretState,
  type ShipCalibrationProfileId,
  type LabSampleId,
  type StationTerminalId,
} from '../../shared/config/SpaceStationConfig';
import { resolveThermalConfigForEvolution } from '../../shared/config/WeaponHeatConfig';
import {
  distanceBetween,
  isPointInsideCircle,
} from '../../shared/math/GeometryMath';
import {
  canLockDoorWhilePreservingEvacuation,
  computePassiveBayRepairHp,
  isPilotNearAssignedBay,
  isPointInsideStationHull,
  isShipInDisembarkRangeOfBay,
} from '../../shared/math/StationCollisionMath';
import {
  type ArsenalActionPayload,
  type CampaignActionPayload,
  type CommunicationsActionPayload,
  type InfirmaryActionPayload,
  type InvasionActionPayload,
  type LaboratoryActionPayload,
  type MissionProgressionActionPayload,
  ONLINE_COOP_RULES,
  ONLINE_INITIAL_ENTRY_PROTECTION_MS,
  type EvolutionResultPayload,
  type OnlineActionFeedbackPayload,
  type OnlineCombatEventInput,
  type OperationsActionPayload,
  type Phase1PlayerInputPayload,
  type PilotCombatActionPayload,
  type ReactorControlActionType,
} from '../../shared/protocol/GameProtocol';
import {
  type AuxiliarySkillSlotKey,
  type EnemyArchetypeConfigSpec,
  type EnemyArchetypeId,
  type EvolutionBranch,
  type EvolutionDefinitionSpec,
  type PolygonType,
  type ProjectileShapeType,
  type SelectableEvolutionBranch,
} from '../../shared/types/SimulationTypes';
import {
  type ArenaRoomState,
  getInitialProtectionRemainingMs,
  type PlayerSchema,
  ProjectileSchema,
  setInitialProtectionRemainingMs,
} from '../schema/ArenaRoomState';
import {
  computeHangarBaySpawnPosition,
  computeSafeZoneSpawnPosition,
} from './ServerPlayerSimulation';
import { ServerStage44Systems } from './ServerStage44Systems';
import { ServerPilotCombatSystem } from './ServerPilotCombatSystem';
import { ServerGroundEnemySystem } from './ServerGroundEnemySystem';
import { ServerInvasionSystem } from './ServerInvasionSystem';
import { ServerMissionProgressionSystem } from './ServerMissionProgressionSystem';
import { ServerCampaignSystem } from './ServerCampaignSystem';
import {
  CAMPAIGN_EXTERIOR_SHIP_SPAWN_POINTS,
  getCampaignExteriorShipSpawn,
} from '../../shared/config/StationCampaignConfig';
import type { AnyGroundEnemyClassId } from '../../shared/config/StationInvasionConfig';
import { NEUTRAL_COSMETIC_MODIFIERS } from '../../shared/meca/MecaStatResolver';
import type { MecaCosmeticModifiersInput } from '../../shared/meca/MecaTypes';
import type { ServerMecaCombatSystem } from './ServerMecaCombatSystem';

const EVOLUTION_BY_ID = new Map<string, EvolutionDefinitionSpec>(
  EVOLUTION_DEFINITIONS.map((def) => [def.id, def])
);

const BASE_EVOLUTION =
  EVOLUTION_BY_ID.get(INITIAL_EVOLUTION_ID) ?? EVOLUTION_DEFINITIONS[0];

export interface ServerProjectileRuntime {
  readonly id: string;
  faction: 'PLAYER' | 'ENEMY';
  ownerSessionId: string;
  sourceName: string;
  damage: number;
  readonly radius: number;
  readonly explosionRadius: number;
  readonly splashDamage: number;
  remainingLifetimeMs: number;
  consumed: boolean;
}

interface PlayerAuxSlotRuntime {
  activeDurationMs: number;
  cooldownDurationMs: number;
  healRemainingTotal: number;
  healTickAccumulatorMs: number;
}

interface PlayerCombatRuntime {
  fireCooldownRemainingMs: number;
  contactDamageCooldownMs: number;
  contactCooldownBySourceId: Map<string, number>;
  devastatorChargePending: boolean;
  parryBannerRemainingMs: number;
  lastKilledEnemyArchetype: EnemyArchetypeId | null;
  sameArchetypeKillStreak: number;
  shipHpPrecise: number;
  pilotHpPrecise: number;
  // Impulso Cinético (tanque inicial vanguard-hex-mk1)
  kineticBurstRemainingMs: number;
  kineticBurstDirX: number;
  kineticBurstDirY: number;
  kineticBurstSpeedPxPerSec: number;
  kineticKnockbackForcePxPerSec: number;
  kineticCollisionDamage: number;
  kineticHitEntityIds: Set<string>;
  hasGrantedInitialEntryProtection: boolean;
  initialProtectionRemainingPreciseMs: number;
  mecaClockMs: number;
  slot1: PlayerAuxSlotRuntime;
  slot2: PlayerAuxSlotRuntime;
}

export interface ServerProgressionHooks {
  readonly onActionFeedback: (
    sessionId: string,
    payload: OnlineActionFeedbackPayload
  ) => void;
  readonly onCombatEvent: (payload: OnlineCombatEventInput) => void;
  readonly onPushEntitiesNear?: (
    state: ArenaRoomState,
    centerX: number,
    centerY: number,
    radiusPx: number,
    pushForce: number,
    damage: number,
    attacker: PlayerSchema
  ) => void;
}

function splitCsv(csv: string): string[] {
  if (!csv) return [];
  return csv
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function joinCsv(values: Iterable<string>): string {
  return Array.from(new Set(values)).join(',');
}

function colorNumToHex(color: number): string {
  return `#${(color & 0xffffff).toString(16).padStart(6, '0')}`;
}

export function getEvolutionDefinition(
  evolutionId: string
): EvolutionDefinitionSpec {
  return EVOLUTION_BY_ID.get(evolutionId) ?? BASE_EVOLUTION;
}

/**
 * Mantiene `currentHp` y `maxHp` compatibles con el HUD actual reflejando la entidad activa
 * (`PILOT` o `SHIP`) sin mezclar las barras de salud independientes de nave y piloto.
 */
export function syncActiveHealthToHud(player: PlayerSchema): void {
  if (player.controlMode === 'PILOT') {
    const pilotMax = Math.max(1, player.pilotMaxHp || PILOT_BASE_MAX_HP);
    player.pilotMaxHp = pilotMax;
    player.pilotCurrentHp = Math.min(pilotMax, Math.max(0, player.pilotCurrentHp));
    player.maxHp = player.pilotMaxHp;
    player.currentHp = player.pilotCurrentHp;
  } else {
    const shipMax = Math.max(1, player.shipMaxHp || player.maxHp || BASE_EVOLUTION.maxHealth);
    player.shipMaxHp = shipMax;
    player.shipCurrentHp = Math.min(shipMax, Math.max(0, player.shipCurrentHp));
    player.maxHp = player.shipMaxHp;
    player.currentHp = player.shipCurrentHp;
  }
}

/**
 * Determina si un jugador está protegido frente a amenazas EXTERIORES
 * (separando físicamente `STATION_HULL_RECT` de las reglas de `SAFE_ZONE_CONFIG`
 * y dejando preparada la vía independiente para futuras invasiones interiores).
 */
export function isPlayerProtectedFromExteriorThreat(
  state: ArenaRoomState,
  player: PlayerSchema
): boolean {
  if (
    state.stationLayoutActive &&
    (player.controlMode === 'PILOT' ||
      isPointInsideStationHull(player.x, player.y))
  ) {
    return true;
  }

  const safeCenterX = state.safeZoneCenterX || SAFE_ZONE_CONFIG.centerX;
  const safeCenterY = state.safeZoneCenterY || SAFE_ZONE_CONFIG.centerY;
  const safeRadius = state.safeZoneRadius || SAFE_ZONE_CONFIG.radiusPx;
  return isPointInsideCircle(
    player.x,
    player.y,
    safeCenterX,
    safeCenterY,
    safeRadius
  );
}

export function getPlayerEvolutionBranch(player: PlayerSchema): EvolutionBranch {
  if (
    player.selectedBranch === 'ASSAULT' ||
    player.selectedBranch === 'ARTILLERY' ||
    player.selectedBranch === 'DEFENSE'
  ) {
    return player.selectedBranch;
  }
  return 'BASE';
}

export function computeAvailableEvolutionIdsForPlayer(
  player: PlayerSchema
): string[] {
  const unlocked = new Set(splitCsv(player.unlockedEvolutionIdsCsv));
  const selectedBranch =
    player.selectedBranch === 'ASSAULT' ||
    player.selectedBranch === 'ARTILLERY' ||
    player.selectedBranch === 'DEFENSE'
      ? (player.selectedBranch as SelectableEvolutionBranch)
      : null;

  const candidates = EVOLUTION_DEFINITIONS.filter((def) => {
    if (def.branch === 'BASE') return false;
    if (def.previousEvolutionId !== player.currentEvolutionId) return false;
    if (def.requiredLevel > player.level) return false;
    if (unlocked.has(def.id)) return false;
    if (selectedBranch !== null && def.branch !== selectedBranch) return false;
    return true;
  });

  if (candidates.length === 0) return [];
  const minRequired = Math.min(...candidates.map((c) => c.requiredLevel));
  return candidates
    .filter((c) => c.requiredLevel === minRequired)
    .map((c) => c.id);
}

/**
 * Gestor autoritativo en el servidor de la progresión, vida/daño, calor de arma,
 * Parry [E], Habilidades de Evolución [ESPACIO], Habilidades Auxiliares [1]/[2],
 * Estaciones de Zona Segura y proyectiles aliados.
 * 100% libre de Phaser y DOM.
 */
export class ServerPlayerProgression {
  private readonly runtimeBySession = new Map<string, PlayerCombatRuntime>();
  private readonly projectileRuntime = new Map<string, ServerProjectileRuntime>();
  private readonly doorLockRemainingMsByDoorId = new Map<string, number>();
  private readonly hooks: ServerProgressionHooks;
  private projectileCounter: number = 0;
  private securityLogCounter: number = 0;
  private reactorTempPrecise: number = STATION_REACTOR_CONFIG.ambientTemperatureC;

  private readonly manualOutOfServicePodIds = new Set<MedicalPodId>();
  private readonly stage44Systems: ServerStage44Systems;
  public readonly pilotCombatSystem: ServerPilotCombatSystem;
  public readonly groundEnemySystem: ServerGroundEnemySystem;
  public readonly invasionSystem: ServerInvasionSystem;
  public readonly missionProgressionSystem: ServerMissionProgressionSystem;
  public readonly campaignSystem: ServerCampaignSystem;

  constructor(hooks: ServerProgressionHooks) {
    this.hooks = hooks;
    this.missionProgressionSystem = new ServerMissionProgressionSystem({
      isPlayerNearStationTerminal: (player, terminalId) =>
        this.isPlayerNearStationTerminal(player, terminalId),
      grantResources: (player, modules, parts, sourceLabel) =>
        this.grantResources(player, modules, parts, sourceLabel),
      onActionFeedback: (sessionId, payload) =>
        this.hooks.onActionFeedback(sessionId, payload),
      onCombatEvent: (payload) => this.hooks.onCombatEvent(payload),
    });
    this.stage44Systems = new ServerStage44Systems({
      isPlayerNearStationTerminal: (player, terminalId) =>
        this.isPlayerNearStationTerminal(player, terminalId),
      grantResources: (player, modules, parts, sourceLabel) =>
        this.grantResources(player, modules, parts, sourceLabel),
      onActionFeedback: (sessionId, payload) =>
        this.hooks.onActionFeedback(sessionId, payload),
      onCombatEvent: (payload) => this.hooks.onCombatEvent(payload),
    });
    this.pilotCombatSystem = new ServerPilotCombatSystem({
      onActionFeedback: (sessionId, payload) =>
        this.hooks.onActionFeedback(sessionId, payload),
      onCombatEvent: (payload) => this.hooks.onCombatEvent(payload),
      onTrainingTargetHit: (state, attackerSessionId) => {
        const attacker = state.players.get(attackerSessionId);
        if (attacker) {
          this.missionProgressionSystem.onHoloTrainingHit(state, attacker);
        }
      },
    });
    this.invasionSystem = new ServerInvasionSystem({
      isPlayerNearStationTerminal: (player, terminalId) =>
        this.isPlayerNearStationTerminal(player, terminalId),
      grantXp: (player, xp) => this.grantXp(player, xp),
      grantResources: (player, modules, parts, sourceLabel) =>
        this.grantResources(player, modules, parts, sourceLabel),
      onActionFeedback: (sessionId, payload) =>
        this.hooks.onActionFeedback(sessionId, payload),
      onCombatEvent: (payload) => this.hooks.onCombatEvent(payload),
      onSabotageDeviceDisarmed: (state, player) => {
        this.missionProgressionSystem.onSabotageDeviceDisarmed(state, player);
      },
      onSabotageResolvedByPlayer: (state, player, affectedRoomId) => {
        this.missionProgressionSystem.onSabotageResolved(
          state,
          player,
          affectedRoomId
        );
      },
      onDamagedSystemOrBreachRepaired: (state, player, targetKind) => {
        this.missionProgressionSystem.onDamagedSystemOrBreachRepaired(
          state,
          player,
          targetKind
        );
      },
      onInvasionWaveCleared: (state, participantPlayerIds) => {
        this.missionProgressionSystem.onInvasionWaveCleared(
          state,
          participantPlayerIds
        );
      },
      onInvasionCompleted: (
        state,
        intensity,
        facilitiesIntact,
        participantPlayerIds
      ) => {
        this.missionProgressionSystem.onInvasionCompleted(
          state,
          intensity,
          facilitiesIntact,
          participantPlayerIds
        );
      },
      shouldPauseAutomaticInvasions: () =>
        this.campaignSystem.shouldPauseAutomaticInvasions(),
    });
    this.groundEnemySystem = new ServerGroundEnemySystem({
      onCombatEvent: (payload) => this.hooks.onCombatEvent(payload),
      onEnemyDefeatedReward: (attacker, enemySpec, enemyName) => {
        attacker.enemiesDefeated += 1;
        this.grantXp(attacker, enemySpec.xpReward);
        this.grantResources(
          attacker,
          enemySpec.modulesReward,
          enemySpec.partsReward,
          enemyName
        );
      },
      onGroundEnemyDefeated: (
        state,
        enemy,
        attacker,
        isInvasionUnit,
        deathToken
      ) => {
        this.invasionSystem.onGroundEnemyDefeated(
          state,
          enemy,
          attacker,
          isInvasionUnit
        );
        if (attacker) {
          this.missionProgressionSystem.onGroundEnemyKilled(
            state,
            attacker,
            enemy.classId as AnyGroundEnemyClassId
          );
        }
        this.campaignSystem.onGroundEnemyDefeated(
          state,
          enemy,
          attacker,
          deathToken ?? `${enemy.id}:${Date.now()}`
        );
      },
      onSaboteurCompletedSabotage: (state, enemy, terminalId) => {
        this.invasionSystem.onSaboteurCompletedSabotage(
          state,
          enemy,
          terminalId
        );
      },
      onDemolitionDamagedDoor: (state, enemy, doorId, damage) => {
        this.invasionSystem.onDemolitionDamagedDoor(
          state,
          enemy,
          doorId,
          damage
        );
      },
    });
    this.campaignSystem = new ServerCampaignSystem(this.groundEnemySystem, {
      onCombatEvent: (payload) => this.hooks.onCombatEvent(payload),
      onActionFeedback: (sessionId, payload) =>
        this.hooks.onActionFeedback(sessionId, payload),
      isPlayerNearStationTerminal: (player, terminalId) =>
        this.isPlayerNearStationTerminal(player, terminalId),
      grantCampaignRewardToPlayer: (state, player, reward) => {
        if (reward.xp > 0) {
          this.grantXp(player, reward.xp);
        }
        if (reward.modules > 0 || reward.parts > 0) {
          this.grantResources(
            player,
            reward.modules,
            reward.parts,
            reward.label
          );
        }
        if (reward.reputation > 0) {
          this.missionProgressionSystem.grantCampaignReputation(
            state,
            player,
            reward.reputation
          );
        }
      },
    });
    this.groundEnemySystem.setCampaignAccessPointHooks(
      () => this.campaignSystem.getAttackableAccessPointsForAI(),
      (state, accessPointId, damage, attackerId) => {
        this.campaignSystem.damageAccessPoint(
          state,
          accessPointId,
          damage,
          attackerId
        );
      }
    );
    this.pilotCombatSystem.attachGroundEnemySystem(this.groundEnemySystem);
    this.invasionSystem.attachGroundEnemySystem(this.groundEnemySystem);
  }

  private survivalEngine: ServerSurvivalEngine | null = null;
  private mecaCombatSystem: ServerMecaCombatSystem | null = null;
  private readonly loadoutBonusesBySession = new Map<
    string,
    ValidatedCosmeticLoadoutBonuses
  >();

  public attachWorldSimulation(
    worldSim: import('./ServerCampaignSystem').CampaignWorldSimulationBridge
  ): void {
    this.campaignSystem.attachWorldSimulation(worldSim);
  }

  public attachSurvivalEngine(engine: ServerSurvivalEngine): void {
    this.survivalEngine = engine;
  }

  public attachMecaCombatSystem(system: ServerMecaCombatSystem): void {
    this.mecaCombatSystem = system;
  }

  public getCosmeticModifiersForMeca(
    sessionId: string
  ): MecaCosmeticModifiersInput {
    const loadout = this.loadoutBonusesBySession.get(sessionId);
    if (!loadout) return NEUTRAL_COSMETIC_MODIFIERS;
    return {
      bonusMaxHp: loadout.bonusMaxHp,
      speedMultiplier: loadout.speedMultiplier,
      fireRateMultiplier: loadout.fireRateMultiplier,
      damageMultiplier: loadout.damageMultiplier,
      heatMultiplier: loadout.heatMultiplier,
      projectileSpeedMultiplier: loadout.projectileSpeedMultiplier,
      bonusShield: 0,
    };
  }

  public getEffectiveShipCollisionRadiusPx(player: PlayerSchema): number {
    const evo = getEvolutionDefinition(player.currentEvolutionId);
    return (
      this.mecaCombatSystem?.getPlayerCollisionRadiusPx(
        player.sessionId,
        evo.hull.radius
      ) ?? evo.hull.radius
    );
  }

  public notifySurvivalEnemyDefeated(
    state: ArenaRoomState,
    archetypeId: EnemyArchetypeId,
    x: number,
    y: number,
    isWaveBoss: boolean,
    attackerSessionId?: string
  ): void {
    this.survivalEngine?.onEnemyDefeated(
      state,
      archetypeId,
      x,
      y,
      isWaveBoss,
      attackerSessionId
    );
  }

  public setPlayerCosmeticLoadout(
    player: PlayerSchema,
    skinId: string | null | undefined,
    trailId: string | null | undefined,
    ownership?: {
      readonly unlockedSkinIds?: readonly string[];
      readonly unlockedLaserTrailIds?: readonly string[];
    }
  ): ValidatedCosmeticLoadoutBonuses {
    const validated = resolveValidatedLoadoutBonuses({
      skinId,
      trailId,
      unlockedSkinIds: ownership?.unlockedSkinIds,
      unlockedLaserTrailIds: ownership?.unlockedLaserTrailIds,
    });
    const prevBonusHp =
      this.loadoutBonusesBySession.get(player.sessionId)?.bonusMaxHp ?? 0;
    this.loadoutBonusesBySession.set(player.sessionId, validated);

    // Recalcular HP máximo de nave desde evolución base + bonus validado (sin apilamiento)
    const evo = getEvolutionDefinition(player.currentEvolutionId);
    const targetShipMaxHp = evo.maxHealth + validated.bonusMaxHp;
    const hpDelta = Math.max(0, validated.bonusMaxHp - prevBonusHp);
    player.shipMaxHp = targetShipMaxHp;
    player.shipCurrentHp = Math.min(
      targetShipMaxHp,
      (player.shipCurrentHp || evo.maxHealth) + hpDelta
    );
    const rt = this.runtimeBySession.get(player.sessionId);
    if (rt) {
      rt.shipHpPrecise = player.shipCurrentHp;
    }
    syncActiveHealthToHud(player);
    this.recalculateActiveAuxBuffs(player);
    return validated;
  }

  public onSpaceEnemyDefeated(
    state: ArenaRoomState,
    enemy: import('../schema/ArenaRoomState').EnemySchema,
    attacker: PlayerSchema | undefined,
    deathToken: string
  ): void {
    this.campaignSystem.onSpaceEnemyDefeated(state, enemy, attacker, deathToken);
  }

  public registerPlayer(player: PlayerSchema, state?: ArenaRoomState): void {
    // Compatibilidad con arneses de prueba que fijan directamente maxHp/currentHp en modo SHIP
    if (player.controlMode !== 'PILOT') {
      if (player.maxHp > 0 && player.shipMaxHp !== player.maxHp) {
        player.shipMaxHp = player.maxHp;
      }
      if (player.shipCurrentHp !== player.currentHp) {
        player.shipCurrentHp = Math.min(player.shipMaxHp, player.currentHp);
      }
    }
    if (player.pilotMaxHp <= 0) {
      player.pilotMaxHp = PILOT_BASE_MAX_HP;
      player.pilotCurrentHp = PILOT_BASE_MAX_HP;
    }
    if (!player.economy.unlockedPilotEquipmentCsv) {
      player.economy.unlockedPilotEquipmentCsv = joinCsv(
        DEFAULT_UNLOCKED_PILOT_EQUIPMENT_IDS
      );
    } else {
      // Ensure default items (like ENERGY_SWORD) are present
      const existingUnlocked = new Set([
        ...DEFAULT_UNLOCKED_PILOT_EQUIPMENT_IDS,
        ...splitCsv(player.economy.unlockedPilotEquipmentCsv),
      ]);
      player.economy.unlockedPilotEquipmentCsv = joinCsv(existingUnlocked);
    }
    if (player.economy.equippedWeaponId === undefined) {
      player.economy.equippedWeaponId = 'PULSE_CARBINE';
    }
    if (player.economy.equippedMeleeId === undefined) {
      player.economy.equippedMeleeId = 'ENERGY_SWORD';
    }
    if (!player.economy.equippedShieldId) {
      player.economy.equippedShieldId = 'AEGIS_KINETIC_VEST';
    }
    if (!player.economy.equippedUtilityId) {
      player.economy.equippedUtilityId = 'TACTICAL_SCANNER';
    }
    if (!player.economy.configuredAmmoType) {
      player.economy.configuredAmmoType = 'STANDARD_CELL';
    }
    if (!player.economy.configuredAmmoReserve) {
      player.economy.configuredAmmoReserve = 120;
    }
    if (!player.economy.activeLoadoutSlotId) {
      player.economy.activeLoadoutSlotId = 'ALPHA';
    }
    if (!player.economy.emergencyProtocolId) {
      player.economy.emergencyProtocolId = 'STANDARD_TRIAGE';
    }
    this.stage44Systems.registerPlayer(player);
    this.pilotCombatSystem.initPlayer(player);
    if (state) {
      this.missionProgressionSystem.registerPlayer(state, player);
    }
    syncActiveHealthToHud(player);

    const evoOnRegister = getEvolutionDefinition(player.currentEvolutionId);
    if (
      evoOnRegister.specialAbilities.length > 0 &&
      player.abilityStatus === 'LOCKED'
    ) {
      player.abilityStatus = 'READY';
    }

    this.runtimeBySession.set(player.sessionId, {
      fireCooldownRemainingMs: 0,
      contactDamageCooldownMs: 0,
      contactCooldownBySourceId: new Map<string, number>(),
      devastatorChargePending: false,
      parryBannerRemainingMs: 0,
      lastKilledEnemyArchetype: null,
      sameArchetypeKillStreak: 0,
      shipHpPrecise: player.shipCurrentHp,
      pilotHpPrecise: player.pilotCurrentHp,
      kineticBurstRemainingMs: 0,
      kineticBurstDirX: 1,
      kineticBurstDirY: 0,
      kineticBurstSpeedPxPerSec: 0,
      kineticKnockbackForcePxPerSec: 0,
      kineticCollisionDamage: 0,
      kineticHitEntityIds: new Set<string>(),
      hasGrantedInitialEntryProtection: false,
      initialProtectionRemainingPreciseMs: 0,
      mecaClockMs: 0,
      slot1: {
        activeDurationMs: 0,
        cooldownDurationMs: 0,
        healRemainingTotal: 0,
        healTickAccumulatorMs: 0,
      },
      slot2: {
        activeDurationMs: 0,
        cooldownDurationMs: 0,
        healRemainingTotal: 0,
        healTickAccumulatorMs: 0,
      },
    });
    this.refreshEvolutionAvailability(player);
  }

  /**
   * Concede exactamente una vez por sesión la protección inicial autoritativa de 3 segundos
   * al entrar por primera vez en una partida Online activa.
   * Idempotente: nunca se reinicia al evolucionar, cambiar de modo, reaparecer o abrir menús.
   */
  public grantInitialEntryProtectionOnce(
    state: ArenaRoomState,
    player: PlayerSchema
  ): boolean {
    const rt = this.runtimeBySession.get(player.sessionId);
    if (!rt || rt.hasGrantedInitialEntryProtection) {
      return false;
    }
    rt.hasGrantedInitialEntryProtection = true;
    rt.initialProtectionRemainingPreciseMs = ONLINE_INITIAL_ENTRY_PROTECTION_MS;
    setInitialProtectionRemainingMs(
      state,
      player.sessionId,
      ONLINE_INITIAL_ENTRY_PROTECTION_MS
    );
    player.vx = 0;
    player.vy = 0;
    return true;
  }

  public isPlayerInitiallyProtected(
    sessionId: string,
    state?: ArenaRoomState
  ): boolean {
    const rt = this.runtimeBySession.get(sessionId);
    if (rt && rt.initialProtectionRemainingPreciseMs > 0) {
      return true;
    }
    return state ? getInitialProtectionRemainingMs(state, sessionId) > 0 : false;
  }

  /**
   * Calcula una posición de reaparición autoritativa tras morir que:
   * - Respeta estrictamente la fase actual de campaña:
   *   * Antes de conseguir la llave del Hangar: SIEMPRE en el espacio exterior pilotando la nave,
   *     fuera del casco de Aegis-Hex y alejado de enemigos, proyectiles, obstáculos y bordes.
   *   * Con el Hangar desbloqueado: respeta el progreso seleccionando una bahía segura y libre
   *     del Hangar (con fallback seguro al acceso exterior frente al escudo abierto si todas las
   *     bahías estuvieran ocupadas por enemigos encima).
   * - Nunca reaparece dentro de paredes, obstáculos ni encima de enemigos.
   */
  public computeAuthoritativeRespawnPosition(
    state: ArenaRoomState,
    player: PlayerSchema
  ): {
    x: number;
    y: number;
    initialAngle: number;
    zone: 'EXTERIOR_SHIP' | 'HANGAR_BAY' | 'SAFE_ZONE';
  } {
    if (!state.stationLayoutActive) {
      const safeSpawn = computeSafeZoneSpawnPosition(
        player.joinedAtOrder,
        Math.max(1, state.players.size),
        72
      );
      return { ...safeSpawn, zone: 'SAFE_ZONE' };
    }

    const worldWidth = state.worldWidth || 6400;
    const worldHeight = state.worldHeight || 6400;
    const edgeMargin = 160;
    const evo = getEvolutionDefinition(player.currentEvolutionId);
    const shipRadius = evo.hull.radius;
    const hullClearanceRadius = shipRadius + 48;

    const evaluateExteriorCandidate = (
      x: number,
      y: number
    ): { valid: boolean; clean: boolean; score: number } => {
      if (
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        x < edgeMargin ||
        x > worldWidth - edgeMargin ||
        y < edgeMargin ||
        y > worldHeight - edgeMargin
      ) {
        return { valid: false, clean: false, score: -Infinity };
      }
      if (isPointInsideStationHull(x, y, hullClearanceRadius)) {
        return { valid: false, clean: false, score: -Infinity };
      }

      let minEnemyDist = Number.POSITIVE_INFINITY;
      state.enemies.forEach((enemy) => {
        if (enemy.hp <= 0) return;
        const d = distanceBetween(x, y, enemy.x, enemy.y);
        if (d < minEnemyDist) minEnemyDist = d;
      });

      let minEnemyProjDist = Number.POSITIVE_INFINITY;
      state.projectiles.forEach((proj) => {
        if (proj.faction !== 'ENEMY') return;
        const d = distanceBetween(x, y, proj.x, proj.y);
        if (d < minEnemyProjDist) minEnemyProjDist = d;
      });

      let minPolyDist = Number.POSITIVE_INFINITY;
      state.polygons.forEach((poly) => {
        if (poly.hp <= 0) return;
        const d = distanceBetween(x, y, poly.x, poly.y);
        if (d < minPolyDist) minPolyDist = d;
      });

      let minOtherPlayerDist = Number.POSITIVE_INFINITY;
      state.players.forEach((other) => {
        if (
          other.sessionId === player.sessionId ||
          !other.connected ||
          other.isDefeated
        ) {
          return;
        }
        const d = distanceBetween(x, y, other.x, other.y);
        if (d < minOtherPlayerDist) minOtherPlayerDist = d;
      });

      const clean =
        minEnemyDist >= 260 &&
        minEnemyProjDist >= 180 &&
        minPolyDist >= 110 &&
        minOtherPlayerDist >= 110;
      const score = Math.min(
        minEnemyDist,
        minEnemyProjDist * 1.35,
        minPolyDist * 2.0,
        minOtherPlayerDist * 1.8
      );
      return { valid: true, clean, score };
    };

    const pickSafestExteriorSpawn = (): {
      x: number;
      y: number;
      initialAngle: number;
      zone: 'EXTERIOR_SHIP';
    } => {
      const preferredSlot = Math.max(0, player.assignedBayIndex);
      const candidates: Array<{ x: number; y: number; initialAngle: number }> = [];
      const seenKeys = new Set<string>();
      const pushCandidate = (x: number, y: number, initialAngle: number): void => {
        const key = `${Math.round(x)}:${Math.round(y)}`;
        if (seenKeys.has(key)) return;
        seenKeys.add(key);
        candidates.push({ x, y, initialAngle });
      };

      // 1. Punto exterior asignado del jugador y los demás puntos exteriores de campaña
      const primary = getCampaignExteriorShipSpawn(preferredSlot);
      pushCandidate(primary.x, primary.y, primary.initialAngle);
      for (let i = 0; i < CAMPAIGN_EXTERIOR_SHIP_SPAWN_POINTS.length; i++) {
        const pt = getCampaignExteriorShipSpawn(preferredSlot + i);
        pushCandidate(pt.x, pt.y, pt.initialAngle);
      }

      // 2. Anillo exterior adicional de respaldo (sur, suroeste, sureste, oeste, este)
      const fallbackRing: ReadonlyArray<{ x: number; y: number; angle: number }> = [
        { x: 2680, y: 4620, angle: -Math.PI / 2 },
        { x: 3720, y: 4620, angle: -Math.PI / 2 },
        { x: 2520, y: 4780, angle: -Math.PI / 2 },
        { x: 3880, y: 4780, angle: -Math.PI / 2 },
        { x: 3200, y: 4840, angle: -Math.PI / 2 },
        { x: 2420, y: 4460, angle: -Math.PI / 3 },
        { x: 3980, y: 4460, angle: (-2 * Math.PI) / 3 },
        { x: 1850, y: 3800, angle: 0 },
        { x: 4550, y: 3800, angle: Math.PI },
      ];
      for (const pt of fallbackRing) {
        pushCandidate(pt.x, pt.y, pt.angle);
      }

      let best = primary;
      let bestScore = -Infinity;
      for (const candidate of candidates) {
        const evalRes = evaluateExteriorCandidate(candidate.x, candidate.y);
        if (!evalRes.valid) continue;
        if (evalRes.clean) {
          return { ...candidate, zone: 'EXTERIOR_SHIP' };
        }
        if (evalRes.score > bestScore) {
          bestScore = evalRes.score;
          best = candidate;
        }
      }

      return { ...best, zone: 'EXTERIOR_SHIP' };
    };

    // FASE 1 (antes de conseguir la llave del Hangar): prohibido reaparecer dentro del Hangar.
    // Solo permitir reaparición en bahía del Hangar si la llave real fue concedida y el acceso está desbloqueado.
    const isHangarUnlockedByCampaign =
      this.campaignSystem.isHangarKeyGranted() &&
      this.campaignSystem.isHangarDoorUnlocked() &&
      !this.campaignSystem.isHangarShieldLockedForShips() &&
      Boolean(state.campaign?.hangarKeyGranted) &&
      Boolean(state.campaign?.hangarDoorUnlocked);

    if (!isHangarUnlockedByCampaign) {
      return pickSafestExteriorSpawn();
    }

    // FASE 2 / FASE 3 (Hangar desbloqueado): respetar el progreso de campaña
    // Buscar una bahía despejada dentro del Hangar empezando por la bahía asignada del jugador
    const evaluateHangarBay = (
      bayIndex: number
    ): {
      baySpawn: { x: number; y: number; initialAngle: number };
      clean: boolean;
      nonOverlapping: boolean;
      score: number;
    } => {
      const baySpawn = computeHangarBaySpawnPosition(bayIndex);
      let minGroundEnemyDist = Number.POSITIVE_INFINITY;
      state.groundEnemies.forEach((ge) => {
        if (ge.hp <= 0 || ge.aiState === 'DEAD') return;
        const d = distanceBetween(baySpawn.x, baySpawn.y, ge.x, ge.y);
        if (d < minGroundEnemyDist) minGroundEnemyDist = d;
      });

      let minOtherPlayerDist = Number.POSITIVE_INFINITY;
      state.players.forEach((other) => {
        if (
          other.sessionId === player.sessionId ||
          !other.connected ||
          other.isDefeated
        ) {
          return;
        }
        const d = distanceBetween(baySpawn.x, baySpawn.y, other.x, other.y);
        if (d < minOtherPlayerDist) minOtherPlayerDist = d;
      });

      let minEnemyProjDist = Number.POSITIVE_INFINITY;
      state.projectiles.forEach((proj) => {
        if (proj.faction !== 'ENEMY') return;
        const d = distanceBetween(baySpawn.x, baySpawn.y, proj.x, proj.y);
        if (d < minEnemyProjDist) minEnemyProjDist = d;
      });

      const clean =
        minGroundEnemyDist >= 165 &&
        minOtherPlayerDist >= 95 &&
        minEnemyProjDist >= 140;
      const nonOverlapping =
        minGroundEnemyDist >= 95 &&
        minOtherPlayerDist >= 64 &&
        minEnemyProjDist >= 80;
      const score = Math.min(
        minGroundEnemyDist,
        minOtherPlayerDist * 1.6,
        minEnemyProjDist * 1.4
      );
      return { baySpawn, clean, nonOverlapping, score };
    };

    const totalBays = HANGAR_BAYS.length;
    const preferredBay =
      ((Math.floor(player.assignedBayIndex) % totalBays) + totalBays) % totalBays;
    let bestFallbackBay: {
      baySpawn: { x: number; y: number; initialAngle: number };
      score: number;
    } | null = null;

    for (let offset = 0; offset < totalBays; offset++) {
      const bayIdx = (preferredBay + offset) % totalBays;
      const evalRes = evaluateHangarBay(bayIdx);
      if (evalRes.clean) {
        return { ...evalRes.baySpawn, zone: 'HANGAR_BAY' };
      }
      if (
        evalRes.nonOverlapping &&
        (!bestFallbackBay || evalRes.score > bestFallbackBay.score)
      ) {
        bestFallbackBay = {
          baySpawn: evalRes.baySpawn,
          score: evalRes.score,
        };
      }
    }

    if (bestFallbackBay) {
      return { ...bestFallbackBay.baySpawn, zone: 'HANGAR_BAY' };
    }

    // Si todas las bahías del Hangar estuvieran cubiertas por enemigos encima,
    // reaparecer en un punto exterior seguro frente al acceso abierto del Hangar
    return pickSafestExteriorSpawn();
  }

  public removePlayer(sessionId: string, state?: ArenaRoomState): void {
    const leavingPlayer = state?.players.get(sessionId);
    this.runtimeBySession.delete(sessionId);
    this.loadoutBonusesBySession.delete(sessionId);
    state?.initialProtectionBySessionId?.delete(sessionId);
    this.stage44Systems.removePlayer(sessionId);
    this.pilotCombatSystem.removePlayer(sessionId);
    if (state) {
      this.mecaCombatSystem?.removePlayer(state, sessionId);
      if (leavingPlayer) {
        this.missionProgressionSystem.onPlayerDisconnected(state, leavingPlayer);
      }
      this.invasionSystem.onPlayerDisconnected(state, sessionId);
      this.releasePlayerMedicalPod(state, sessionId);
      const toDelete: string[] = [];
      this.projectileRuntime.forEach((proj, id) => {
        if (proj.faction === 'PLAYER' && proj.ownerSessionId === sessionId) {
          toDelete.push(id);
        }
      });
      for (const id of toDelete) {
        this.projectileRuntime.delete(id);
        state.projectiles.delete(id);
      }
    }
  }

  public clear(): void {
    this.runtimeBySession.clear();
    this.projectileRuntime.clear();
    this.stage44Systems.clear();
    this.pilotCombatSystem.resetTrainingTargets();
    this.groundEnemySystem.clear();
    this.invasionSystem.clear();
    this.missionProgressionSystem.clear();
    this.mecaCombatSystem?.clear();
    this.projectileCounter = 0;
  }

  public getProjectileRuntime(id: string): ServerProjectileRuntime | undefined {
    return this.projectileRuntime.get(id);
  }

  public clearAllCombatProjectiles(state: ArenaRoomState): void {
    const ids = Array.from(this.projectileRuntime.keys());
    for (let i = 0; i < ids.length; i += 1) {
      const id = ids[i];
      this.projectileRuntime.delete(id);
      state.projectiles.delete(id);
    }
    state.projectiles.clear();
  }

  /**
   * Restablece estrictamente a un jugador al Nivel 1 base de Supervivencia Online
   * (sin arrastrar nivel, XP, evoluciones ni mejoras de cuenta o de una partida previa).
   */
  public resetPlayerToSurvivalLevelOne(
    state: ArenaRoomState,
    player: PlayerSchema,
    options?: { readonly grantSpawnProtection?: boolean }
  ): void {
    const loadoutBonusHp =
      this.loadoutBonusesBySession.get(player.sessionId)?.bonusMaxHp ?? 0;
    const baseShipMaxHp = BASE_EVOLUTION.maxHealth + loadoutBonusHp;
    const baseThermal = resolveThermalConfigForEvolution(
      BASE_EVOLUTION.branch,
      BASE_EVOLUTION.requiredLevel
    );

    player.level = 1;
    player.currentLevelXp = 0;
    player.xpRequiredForNextLevel = calculateRequiredXpForLevel(1);
    player.totalXpAccumulated = 0;
    player.polygonsDestroyed = 0;
    player.enemiesDefeated = 0;
    player.parryPerfectCount = 0;
    player.shotsFiredCount = 0;

    player.selectedBranch = '';
    player.currentEvolutionId = INITIAL_EVOLUTION_ID;
    player.unlockedEvolutionIdsCsv = INITIAL_EVOLUTION_ID;
    player.hasAvailableEvolution = false;
    player.calibrationProfileId = 'STANDARD';

    player.controlMode = 'SHIP';
    player.isShipDocked = false;
    player.isDefeated = false;
    player.respawnRemainingMs = 0;
    player.combatBlocked = false;
    player.vx = 0;
    player.vy = 0;

    player.shipMaxHp = baseShipMaxHp;
    player.shipCurrentHp = baseShipMaxHp;
    player.pilotMaxHp = PILOT_BASE_MAX_HP;
    player.pilotCurrentHp = PILOT_BASE_MAX_HP;
    player.lastDamageTaken = 0;
    player.lastDamageSourceName = '';

    player.weaponHeatTemp = 0;
    player.weaponHeatMax = baseThermal.maxTemperature;
    player.weaponHeatStatus = 'COLD';
    player.weaponHeatOverheated = false;
    player.weaponHeatOverheatCount = 0;

    player.parryStatus = 'READY';
    player.parryWindowRemainingMs = 0;
    player.parryCooldownRemainingMs = 0;

    player.abilityStatus =
      BASE_EVOLUTION.specialAbilities.length > 0 ? 'READY' : 'LOCKED';
    player.abilityActiveRemainingMs = 0;
    player.abilityCooldownRemainingMs = 0;
    player.abilityShieldCurrent = 0;
    player.abilityShieldMax = 0;

    player.effectiveSpeedMultiplier = 1;
    player.effectiveFireRateMultiplier = 1;

    if (player.economy) {
      player.economy.modules = 0;
      player.economy.parts = 0;
      player.economy.totalModulesEarned = 0;
      player.economy.totalPartsEarned = 0;
      player.economy.totalModulesSpent = 0;
      player.economy.totalPartsSpent = 0;
      player.economy.purchasedSkillIdsCsv = '';
      player.economy.collectedBossSkillIdsCsv = '';
      player.economy.isSlot2Unlocked = false;
      player.economy.slot1SkillId = '';
      player.economy.slot2SkillId = '';
      player.economy.slot1Status = 'EMPTY';
      player.economy.slot2Status = 'LOCKED';
      player.economy.slot1ActiveRemainingMs = 0;
      player.economy.slot1CooldownRemainingMs = 0;
      player.economy.slot2ActiveRemainingMs = 0;
      player.economy.slot2CooldownRemainingMs = 0;
      player.economy.activeAuxSpeedMultiplier = 1;
      player.economy.activeTemporalDamageReductionPct = 0;
      player.economy.pilotIncapacitated = false;
      player.economy.pilotRecoveryRemainingMs = 0;
      player.economy.pilotIsBlocking = false;
      player.economy.pilotDodgeRemainingMs = 0;
      player.economy.pilotAnimState = 'IDLE';
    }

    const rt = this.runtimeBySession.get(player.sessionId);
    if (rt) {
      rt.fireCooldownRemainingMs = 0;
      rt.contactDamageCooldownMs = 0;
      rt.contactCooldownBySourceId.clear();
      rt.devastatorChargePending = false;
      rt.parryBannerRemainingMs = 0;
      rt.lastKilledEnemyArchetype = null;
      rt.sameArchetypeKillStreak = 0;
      rt.shipHpPrecise = baseShipMaxHp;
      rt.pilotHpPrecise = PILOT_BASE_MAX_HP;
      rt.kineticBurstRemainingMs = 0;
      rt.kineticHitEntityIds.clear();
      rt.slot1.activeDurationMs = 0;
      rt.slot1.cooldownDurationMs = 0;
      rt.slot1.healRemainingTotal = 0;
      rt.slot1.healTickAccumulatorMs = 0;
      rt.slot2.activeDurationMs = 0;
      rt.slot2.cooldownDurationMs = 0;
      rt.slot2.healRemainingTotal = 0;
      rt.slot2.healTickAccumulatorMs = 0;

      if (options?.grantSpawnProtection) {
        rt.hasGrantedInitialEntryProtection = false;
        rt.initialProtectionRemainingPreciseMs = 0;
      }
    }

    if (this.mecaCombatSystem?.isPlayerMecaActive(player.sessionId)) {
      this.mecaCombatSystem.syncPlayerDynamicContext({
        state,
        player,
        cosmetics: this.getCosmeticModifiersForMeca(player.sessionId),
        grantMaxHpDeltaAsHeal: false,
      });
      player.shipCurrentHp = player.shipMaxHp;
      if (rt) {
        rt.shipHpPrecise = player.shipCurrentHp;
      }
      this.mecaCombatSystem.onPlayerRespawned(
        state,
        player,
        rt?.mecaClockMs ?? 0
      );
    }

    syncActiveHealthToHud(player);
    this.recalculateActiveAuxBuffs(player);
    this.refreshEvolutionAvailability(player);

    if (options?.grantSpawnProtection) {
      this.grantInitialEntryProtectionOnce(state, player);
    }
  }

  public removeProjectile(state: ArenaRoomState, id: string): void {
    this.projectileRuntime.delete(id);
    state.projectiles.delete(id);
  }

  public emitCombatEvent(payload: OnlineCombatEventInput): void {
    this.hooks.onCombatEvent(payload);
  }

  public refreshEvolutionAvailability(player: PlayerSchema): void {
    const available = computeAvailableEvolutionIdsForPlayer(player);
    player.hasAvailableEvolution = available.length > 0;
  }

  /**
   * Otorga experiencia autoritativa a un jugador, subiendo uno o varios niveles
   * sin perder experiencia sobrante ni pausar la partida al alcanzar hitos de evolución.
   */
  public grantXp(player: PlayerSchema, xpAmount: number): void {
    if (!Number.isFinite(xpAmount) || xpAmount <= 0) return;
    const gained = Math.round(xpAmount);
    if (gained <= 0) return;

    player.totalXpAccumulated += gained;
    let level = player.level;
    let xp = player.currentLevelXp + gained;
    let req = Math.max(1, calculateRequiredXpForLevel(level));

    while (level < EXPERIENCE_CONFIG.maxLevel && xp >= req) {
      xp -= req;
      level += 1;
      req = Math.max(1, calculateRequiredXpForLevel(level));
    }

    player.level = level;
    player.currentLevelXp = xp;
    player.xpRequiredForNextLevel = req;
    this.refreshEvolutionAvailability(player);
  }

  public grantResources(
    player: PlayerSchema,
    modules: number,
    parts: number,
    sourceLabel?: string
  ): void {
    const addMod = Math.max(0, Math.round(modules));
    const addParts = Math.max(0, Math.round(parts));
    if (addMod === 0 && addParts === 0) return;

    player.economy.modules += addMod;
    player.economy.parts += addParts;
    player.economy.totalModulesEarned += addMod;
    player.economy.totalPartsEarned += addParts;

    if (sourceLabel) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'RESOURCE',
        accepted: true,
        message: sourceLabel,
        modulesAdded: addMod,
        partsAdded: addParts,
        sourceLabel,
      });
    }
  }

  public awardPolygonDestruction(
    player: PlayerSchema,
    polygonType: PolygonType
  ): void {
    const spec = POLYGON_ARCHETYPES[polygonType] ?? POLYGON_ARCHETYPES.SQUARE;
    const reward = POLYGON_RESOURCE_REWARDS[polygonType];
    player.polygonsDestroyed += 1;
    this.grantXp(player, spec.xpReward);
    if (reward) {
      this.grantResources(
        player,
        reward.modules,
        reward.parts,
        spec.displayName
      );
    }
    this.stage44Systems.onPolygonDestroyedByPlayer(player, polygonType);
  }

  public awardEnemyDefeat(
    player: PlayerSchema,
    archetypeId: EnemyArchetypeId,
    skipAutoResourceReward = false
  ): void {
    const spec =
      ENEMY_ARCHETYPES[archetypeId] ?? ENEMY_ARCHETYPES.SENTINEL_SCOUT;
    const reward = ENEMY_RESOURCE_REWARDS[archetypeId];
    player.enemiesDefeated += 1;
    this.grantXp(player, spec.xpReward);
    if (reward && !skipAutoResourceReward) {
      this.grantResources(
        player,
        reward.modules,
        reward.parts,
        spec.displayName
      );
    }
    this.stage44Systems.onEnemyDefeatedByPlayer(player, archetypeId);

    // Misma regla que OFFLINE: 2 bajas consecutivas del mismo arquetipo -> DOUBLE_KILL
    const rt = this.runtimeBySession.get(player.sessionId);
    if (rt) {
      if (rt.lastKilledEnemyArchetype === archetypeId) {
        rt.sameArchetypeKillStreak += 1;
        if (rt.sameArchetypeKillStreak >= 2) {
          this.hooks.onCombatEvent({
            kind: 'DOUBLE_KILL',
            sessionId: player.sessionId,
            x: player.x,
            y: player.y,
            archetypeId,
            label: spec.displayName,
          });
          rt.sameArchetypeKillStreak = 0;
          rt.lastKilledEnemyArchetype = null;
        }
      } else {
        rt.lastKilledEnemyArchetype = archetypeId;
        rt.sameArchetypeKillStreak = 1;
      }
    }
  }

  /**
   * Valida y confirma manualmente una evolución en el servidor.
   * Garantiza exclusividad de rama, prerequisito secuencial, nivel suficiente y no-duplicados.
   */
  public selectEvolution(
    player: PlayerSchema,
    evolutionId: string,
    state?: ArenaRoomState
  ): EvolutionResultPayload {
    if (player.isDefeated) {
      return { accepted: false, evolutionId, reason: 'DEFEATED' };
    }

    const targetDef = EVOLUTION_BY_ID.get(evolutionId);
    if (!targetDef) {
      return { accepted: false, evolutionId, reason: 'NOT_FOUND' };
    }

    if (targetDef.branch === 'BASE') {
      return { accepted: false, evolutionId, reason: 'INVALID_TARGET' };
    }

    const unlocked = new Set(splitCsv(player.unlockedEvolutionIdsCsv));
    if (unlocked.has(targetDef.id)) {
      return { accepted: false, evolutionId, reason: 'ALREADY_UNLOCKED' };
    }

    if (
      player.selectedBranch !== '' &&
      targetDef.branch !== player.selectedBranch
    ) {
      return { accepted: false, evolutionId, reason: 'BRANCH_LOCKED' };
    }

    if (targetDef.previousEvolutionId !== player.currentEvolutionId) {
      return { accepted: false, evolutionId, reason: 'INVALID_PREREQUISITE' };
    }

    if (player.level < targetDef.requiredLevel) {
      return { accepted: false, evolutionId, reason: 'LEVEL_TOO_LOW' };
    }

    // Aplicar evolución autoritativamente
    if (player.selectedBranch === '') {
      player.selectedBranch = targetDef.branch;
    }

    const prevShipMaxHp = player.shipMaxHp || player.maxHp;
    player.currentEvolutionId = targetDef.id;
    unlocked.add(targetDef.id);
    player.unlockedEvolutionIdsCsv = joinCsv(unlocked);

    if (state && this.mecaCombatSystem?.isPlayerMecaActive(player.sessionId)) {
      this.mecaCombatSystem.syncPlayerDynamicContext({
        state,
        player,
        cosmetics: this.getCosmeticModifiersForMeca(player.sessionId),
        grantMaxHpDeltaAsHeal: true,
      });
      const evoRtMeca = this.runtimeBySession.get(player.sessionId);
      if (evoRtMeca) {
        evoRtMeca.shipHpPrecise = player.shipCurrentHp;
      }
      syncActiveHealthToHud(player);
    } else {
      // Escalar vida máxima de la nave sumando la diferencia positiva (incluyendo bonus validado de skin sin duplicación)
      const loadoutBonusHp =
        this.loadoutBonusesBySession.get(player.sessionId)?.bonusMaxHp ?? 0;
      const nextMaxHp = targetDef.maxHealth + loadoutBonusHp;
      const hpDelta = Math.max(0, nextMaxHp - prevShipMaxHp);
      player.shipMaxHp = nextMaxHp;
      player.shipCurrentHp = Math.min(
        player.shipMaxHp,
        (player.shipCurrentHp || player.currentHp) + hpDelta
      );
      const evoRt = this.runtimeBySession.get(player.sessionId);
      if (evoRt) {
        evoRt.shipHpPrecise = player.shipCurrentHp;
      }
      syncActiveHealthToHud(player);
    }

    // Actualizar perfil térmico
    const thermal = resolveThermalConfigForEvolution(
      targetDef.branch,
      targetDef.requiredLevel
    );
    player.weaponHeatMax = thermal.maxTemperature;

    // Equipar habilidad especial [ESPACIO] de la rama y desbloquear Ranura [2] en Nv.5+
    const primaryAbility = targetDef.specialAbilities[0];
    if (primaryAbility) {
      if (player.abilityStatus === 'LOCKED') {
        player.abilityStatus = 'READY';
        player.abilityActiveRemainingMs = 0;
        player.abilityCooldownRemainingMs = 0;
      }
      if (primaryAbility.kind === 'ENERGY_SHIELD') {
        player.abilityShieldMax = primaryAbility.shieldCapacity ?? 120;
      }
    }

    if (!player.economy.isSlot2Unlocked) {
      player.economy.isSlot2Unlocked = true;
      if (player.economy.slot2Status === 'LOCKED') {
        player.economy.slot2Status = player.economy.slot2SkillId ? 'READY' : 'EMPTY';
      }
    }

    this.refreshEvolutionAvailability(player);

    this.hooks.onCombatEvent({
      kind: 'EVOLUTION_CONFIRMED',
      sessionId: player.sessionId,
      x: player.x,
      y: player.y,
      evolutionId: targetDef.id,
      branch: targetDef.branch,
      colorHex: colorNumToHex(targetDef.hull.strokeColor),
      radiusPx: targetDef.hull.radius + 36,
      label: targetDef.name,
    });

    return {
      accepted: true,
      evolutionId: targetDef.id,
      evolutionName: targetDef.name,
    };
  }

  public activateParry(player: PlayerSchema): void {
    const rt = this.runtimeBySession.get(player.sessionId);
    if (!rt) return;

    if (
      player.isDefeated ||
      player.combatBlocked ||
      rt.initialProtectionRemainingPreciseMs > 0 ||
      player.controlMode === 'PILOT'
    ) {
      return;
    }

    if (player.parryStatus === 'WINDOW_ACTIVE') {
      this.hooks.onCombatEvent({
        kind: 'PARRY_FAILED',
        sessionId: player.sessionId,
        x: player.x,
        y: player.y,
      });
      return;
    }
    if (player.parryCooldownRemainingMs > 0 || player.parryStatus === 'COOLDOWN') {
      this.hooks.onCombatEvent({
        kind: 'PARRY_FAILED',
        sessionId: player.sessionId,
        x: player.x,
        y: player.y,
      });
      return;
    }

    player.parryStatus = 'WINDOW_ACTIVE';
    player.parryWindowRemainingMs = PARRY_DEFAULT_CONFIG.perfectWindowMs;
    player.parryCooldownRemainingMs = 0;
    rt.parryBannerRemainingMs = 0;

    this.hooks.onCombatEvent({
      kind: 'PARRY_ACTIVATED',
      sessionId: player.sessionId,
      x: player.x,
      y: player.y,
    });
  }

  public activateSpecialAbility(
    state: ArenaRoomState,
    player: PlayerSchema,
    movementHint?: { moveX: number; moveY: number }
  ): void {
    const rt = this.runtimeBySession.get(player.sessionId);
    if (!rt) return;

    if (
      player.isDefeated ||
      player.combatBlocked ||
      rt.initialProtectionRemainingPreciseMs > 0 ||
      getInitialProtectionRemainingMs(state, player.sessionId) > 0 ||
      player.controlMode === 'PILOT'
    ) {
      return;
    }

    const evo = getEvolutionDefinition(player.currentEvolutionId);
    const ability = evo.specialAbilities[0];
    if (!ability) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'ABILITY',
        accepted: false,
        message: 'Este chasis no dispone de habilidad activa.',
      });
      return;
    }

    if (player.abilityStatus === 'LOCKED') {
      player.abilityStatus = 'READY';
    }
    if (player.abilityStatus === 'ACTIVE') {
      return;
    }
    if (
      player.abilityStatus === 'COOLDOWN' ||
      player.abilityCooldownRemainingMs > 0
    ) {
      return;
    }

    player.abilityStatus = 'ACTIVE';
    player.abilityActiveRemainingMs = ability.durationMs;
    player.abilityCooldownRemainingMs = 0;
    player.abilityActivationsCount += 1;

    if (ability.kind === 'KINETIC_IMPULSE') {
      // Dirección real de movimiento (o velocidad actual / orientación válida del tanque si está detenido)
      let dirX = movementHint?.moveX ?? 0;
      let dirY = movementHint?.moveY ?? 0;
      const moveMag = Math.hypot(dirX, dirY);
      if (moveMag > 0.05) {
        dirX /= moveMag;
        dirY /= moveMag;
      } else {
        const velMag = Math.hypot(player.vx, player.vy);
        if (velMag > 12) {
          dirX = player.vx / velMag;
          dirY = player.vy / velMag;
        } else {
          const validAngle = Number.isFinite(player.hullRotation)
            ? player.hullRotation
            : Number.isFinite(player.aimAngle)
              ? player.aimAngle
              : 0;
          dirX = Math.cos(validAngle);
          dirY = Math.sin(validAngle);
        }
      }
      const normMag = Math.hypot(dirX, dirY);
      if (normMag < 0.001) {
        dirX = 1;
        dirY = 0;
      } else {
        dirX /= normMag;
        dirY /= normMag;
      }
      player.effectiveSpeedMultiplier = ability.speedMultiplier ?? 1.38;
      rt.kineticBurstRemainingMs = ability.impulseBurstMs ?? 280;
      rt.kineticBurstDirX = dirX;
      rt.kineticBurstDirY = dirY;
      rt.kineticBurstSpeedPxPerSec = ability.impulseSpeedPxPerSec ?? 620;
      rt.kineticKnockbackForcePxPerSec = ability.knockbackForcePxPerSec ?? 460;
      rt.kineticCollisionDamage = ability.collisionDamage ?? 12;
      rt.kineticHitEntityIds.clear();
    } else if (ability.kind === 'KINETIC_OVERDRIVE') {
      player.effectiveSpeedMultiplier = ability.speedMultiplier ?? 1.32;
      player.effectiveFireRateMultiplier = ability.fireRateMultiplier ?? 1.55;
    } else if (ability.kind === 'ENERGY_SHIELD') {
      const cap = ability.shieldCapacity ?? 120;
      player.abilityShieldMax = cap;
      player.abilityShieldCurrent = cap;
    } else if (ability.kind === 'DEVASTATOR_CANNON') {
      rt.devastatorChargePending = true;
      // Si la duración de carga es muy corta o instantánea, se dispara al terminar el temporizador
      if (ability.durationMs <= 0) {
        this.fireDevastatorProjectile(state, player, ability);
        rt.devastatorChargePending = false;
      }
    }

    this.hooks.onCombatEvent({
      kind: 'ABILITY_ACTIVATED',
      sessionId: player.sessionId,
      x: player.x,
      y: player.y,
      angleRad:
        ability.kind === 'KINETIC_IMPULSE'
          ? Math.atan2(rt.kineticBurstDirY, rt.kineticBurstDirX)
          : player.hullRotation,
      abilityKind: ability.kind,
      branch: evo.branch,
      colorHex: colorNumToHex(evo.hull.strokeColor),
      label: ability.name,
    });
  }

  public getActiveKineticImpulse(sessionId: string): {
    dirX: number;
    dirY: number;
    speedPxPerSec: number;
    knockbackForcePxPerSec: number;
    collisionDamage: number;
    hitEntityIds: Set<string>;
  } | null {
    const rt = this.runtimeBySession.get(sessionId);
    if (!rt || rt.kineticBurstRemainingMs <= 0) {
      return null;
    }
    return {
      dirX: rt.kineticBurstDirX,
      dirY: rt.kineticBurstDirY,
      speedPxPerSec: rt.kineticBurstSpeedPxPerSec,
      knockbackForcePxPerSec: rt.kineticKnockbackForcePxPerSec,
      collisionDamage: rt.kineticCollisionDamage,
      hitEntityIds: rt.kineticHitEntityIds,
    };
  }

  public activateAuxiliarySkill(
    state: ArenaRoomState,
    player: PlayerSchema,
    slotKey: AuxiliarySkillSlotKey
  ): void {
    const rt = this.runtimeBySession.get(player.sessionId);
    if (
      !rt ||
      player.isDefeated ||
      player.combatBlocked ||
      rt.initialProtectionRemainingPreciseMs > 0 ||
      getInitialProtectionRemainingMs(state, player.sessionId) > 0
    ) {
      return;
    }

    if (player.controlMode === 'PILOT') {
      this.pilotCombatSystem.trySwitchSlot(
        player,
        slotKey === 'SLOT_1' ? 'SLOT_1' : 'SLOT_2'
      );
      return;
    }

    if (slotKey === 'SLOT_2' && !player.economy.isSlot2Unlocked) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'AUX_SKILL',
        accepted: false,
        message: 'Ranura [2] bloqueada: evoluciona en Nivel 5 para desbloquearla.',
      });
      return;
    }

    const skillId =
      slotKey === 'SLOT_1' ? player.economy.slot1SkillId : player.economy.slot2SkillId;
    const status =
      slotKey === 'SLOT_1' ? player.economy.slot1Status : player.economy.slot2Status;

    if (!skillId) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'AUX_SKILL',
        accepted: false,
        message: `Ranura [${slotKey === 'SLOT_1' ? '1' : '2'}] vacía. Equipa una habilidad en Zona Segura.`,
      });
      return;
    }

    if (status === 'ACTIVE' || status === 'COOLDOWN') {
      return;
    }

    const skill = findAuxiliarySkillById(skillId);
    if (!skill) return;

    const branch = getPlayerEvolutionBranch(player);
    const slotRt = slotKey === 'SLOT_1' ? rt.slot1 : rt.slot2;
    slotRt.activeDurationMs = Math.max(250, skill.durationMs);
    slotRt.cooldownDurationMs = skill.cooldownMs;

    if (slotKey === 'SLOT_1') {
      player.economy.slot1Status = 'ACTIVE';
      player.economy.slot1ActiveRemainingMs = slotRt.activeDurationMs;
      player.economy.slot1CooldownRemainingMs = 0;
    } else {
      player.economy.slot2Status = 'ACTIVE';
      player.economy.slot2ActiveRemainingMs = slotRt.activeDurationMs;
      player.economy.slot2CooldownRemainingMs = 0;
    }

    if (skill.kind === 'KINETIC_PULSE') {
      const mult =
        skill.branchScaling.speedMultiplierByBranch?.[branch] ?? 1.35;
      player.economy.activeAuxSpeedMultiplier = Math.max(
        player.economy.activeAuxSpeedMultiplier,
        mult
      );
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'AUX_SKILL',
        accepted: true,
        message: `${skill.name} activo (+${Math.round((mult - 1) * 100)}% vel.)`,
      });
    } else if (skill.kind === 'REGENERATIVE_FIELD') {
      const frac =
        skill.branchScaling.totalHealFractionByBranch?.[branch] ?? 0.3;
      slotRt.healRemainingTotal = Math.max(
        10,
        Math.round(player.shipMaxHp * frac)
      );
      slotRt.healTickAccumulatorMs = 0;
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'AUX_SKILL',
        accepted: true,
        message: `${skill.name} activo (+${slotRt.healRemainingTotal} HP gradual)`,
      });
    } else if (skill.kind === 'EMP_DISCHARGE') {
      const empDmg = skill.branchScaling.empDamageByBranch?.[branch] ?? 28;
      const empRadius =
        skill.branchScaling.empRadiusPxByBranch?.[branch] ?? 225;
      const empPush =
        skill.branchScaling.empPushForceByBranch?.[branch] ?? 350;
      this.hooks.onPushEntitiesNear?.(
        state,
        player.x,
        player.y,
        empRadius,
        empPush,
        empDmg,
        player
      );
      this.hooks.onCombatEvent({
        kind: 'EMP_PULSE',
        sessionId: player.sessionId,
        x: player.x,
        y: player.y,
        radiusPx: empRadius,
      });
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'AUX_SKILL',
        accepted: true,
        message: `${skill.name} emitida (${empDmg} DMG · ${empRadius}px)`,
      });
    } else if (skill.kind === 'TEMPORAL_ARMOR') {
      const red =
        skill.branchScaling.damageReductionByBranch?.[branch] ?? 0.45;
      player.economy.activeTemporalDamageReductionPct = Math.max(
        player.economy.activeTemporalDamageReductionPct,
        Math.round(red * 100)
      );
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'AUX_SKILL',
        accepted: true,
        message: `${skill.name} activo (-${Math.round(red * 100)}% daño)`,
      });
    } else {
      // Habilidad única de jefe: ráfaga táctica dirigida usando el color de la habilidad
      const evo = getEvolutionDefinition(player.currentEvolutionId);
      const baseProj = evo.weaponLoadout.projectileSpec;
      const count = 5;
      const spread = 0.48;
      for (let i = 0; i < count; i++) {
        const offset = -spread / 2 + (spread * i) / (count - 1);
        const angle = player.aimAngle + offset;
        this.spawnPlayerProjectile(
          state,
          player,
          player.x + Math.cos(angle) * 28,
          player.y + Math.sin(angle) * 28,
          angle,
          Math.max(640, baseProj.speed * 1.15),
          Math.max(7, baseProj.radius + 1),
          Math.round(baseProj.damage * 1.35),
          1400,
          skill.accentColorHex,
          false,
          0,
          0,
          baseProj.shape,
          baseProj.trailLength
        );
      }
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'AUX_SKILL',
        accepted: true,
        message: `${skill.name} activada`,
      });
    }

    this.hooks.onCombatEvent({
      kind: 'AUX_SKILL_ACTIVATED',
      sessionId: player.sessionId,
      x: player.x,
      y: player.y,
      auxSkillKind: skill.kind,
      colorHex: skill.accentColorHex,
      radiusPx:
        skill.kind === 'EMP_DISCHARGE'
          ? (skill.branchScaling.empRadiusPxByBranch?.[branch] ?? 225)
          : 78,
      label: skill.name,
    });
  }

  public isPlayerNearStationTerminal(
    player: PlayerSchema,
    terminalId: StationTerminalId
  ): boolean {
    const terminal = STATION_TERMINALS[terminalId];
    if (!terminal) {
      return false;
    }
    const maxRadius =
      player.controlMode === 'SHIP'
        ? terminal.shipInteractionRadiusPx
        : terminal.interactionRadiusPx;
    const dist = distanceBetween(player.x, player.y, terminal.x, terminal.y);
    return dist <= maxRadius + 28;
  }

  public repairAtStation(
    player: PlayerSchema,
    mode: 'PARTIAL' | 'FULL',
    state?: ArenaRoomState
  ): void {
    if (player.isDefeated) return;

    let stationX = SAFE_ZONE_STATIONS_CONFIG.REPAIR_STATION.x;
    let stationY = SAFE_ZONE_STATIONS_CONFIG.REPAIR_STATION.y;
    let stationRadius = SAFE_ZONE_STATIONS_CONFIG.REPAIR_STATION.interactionRadiusPx;

    if (state?.stationLayoutActive) {
      const nearHangar = this.isPlayerNearStationTerminal(
        player,
        'HANGAR_CONSOLE'
      );
      const nearWorkshop = this.isPlayerNearStationTerminal(
        player,
        'WORKSHOP_CONSOLE'
      );
      if (!nearHangar && !nearWorkshop) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message:
            'Acércate a la Terminal del Hangar o del Taller para reparar tu nave.',
        });
        return;
      }
      const activeTerminal = nearWorkshop
        ? STATION_TERMINALS.WORKSHOP_CONSOLE
        : STATION_TERMINALS.HANGAR_CONSOLE;
      stationX = activeTerminal.x;
      stationY = activeTerminal.y;
      stationRadius = activeTerminal.interactionRadiusPx;
    } else {
      const station = SAFE_ZONE_STATIONS_CONFIG.REPAIR_STATION;
      const dist = distanceBetween(player.x, player.y, station.x, station.y);
      const inSafeZone = isPointInsideCircle(
        player.x,
        player.y,
        SAFE_ZONE_CONFIG.centerX,
        SAFE_ZONE_CONFIG.centerY,
        SAFE_ZONE_CONFIG.radiusPx + 24
      );
      if (!inSafeZone || dist > station.interactionRadiusPx + 75) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: 'Acércate a la Estación de Reparación en Zona Segura.',
        });
        return;
      }
    }

    if (player.shipCurrentHp >= player.shipMaxHp) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'Tu nave ya tiene el 100% de integridad estructural.',
      });
      return;
    }

    const optionSpec = STATION_QUICK_REPAIR_OPTIONS_CONFIG[mode];
    const cost = optionSpec
      ? optionSpec.cost
      : mode === 'PARTIAL'
        ? REPAIR_STATION_OPTIONS_CONFIG.partialRepairCost
        : REPAIR_STATION_OPTIONS_CONFIG.fullRepairCost;

    if (
      player.economy.modules < cost.modules ||
      player.economy.parts < cost.parts
    ) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: `Recursos insuficientes (requiere ${cost.modules} Mód. y ${cost.parts} Pzs.).`,
      });
      return;
    }

    const missingHp = player.shipMaxHp - player.shipCurrentHp;
    const healPct = optionSpec
      ? optionSpec.healPercentOfMaxHp
      : REPAIR_STATION_OPTIONS_CONFIG.partialHealPercentOfMaxHp;
    const healAmount =
      mode === 'PARTIAL'
        ? Math.min(
            missingHp,
            Math.max(1, Math.round(player.shipMaxHp * healPct))
          )
        : missingHp;

    player.economy.modules -= cost.modules;
    player.economy.parts -= cost.parts;
    player.economy.totalModulesSpent += cost.modules;
    player.economy.totalPartsSpent += cost.parts;
    player.shipCurrentHp = Math.min(
      player.shipMaxHp,
      player.shipCurrentHp + healAmount
    );
    const repairRt = this.runtimeBySession.get(player.sessionId);
    if (repairRt) {
      repairRt.shipHpPrecise = player.shipCurrentHp;
    }
    syncActiveHealthToHud(player);
    player.economy.repairsPerformedCount += 1;
    player.economy.totalHpRepaired += healAmount;

    this.hooks.onActionFeedback(player.sessionId, {
      scope: 'STATION',
      accepted: true,
      message: `Nave reparada (+${healAmount} HP · ${player.shipCurrentHp}/${player.shipMaxHp} HP).`,
    });

    this.hooks.onCombatEvent({
      kind: 'STATION_USED',
      sessionId: player.sessionId,
      x: stationX,
      y: stationY,
      stationKind: 'REPAIR_STATION',
      amount: healAmount,
      radiusPx: stationRadius,
      colorHex: '#34d399',
      label: `+${healAmount} HP REPARADO`,
    });
    if (state?.stationLayoutActive) {
      this.missionProgressionSystem.onFacilityAction(
        state,
        player,
        'HANGAR',
        'QUICK_REPAIR'
      );
    }
  }

  public buyAuxiliarySkill(
    player: PlayerSchema,
    skillId: string,
    state?: ArenaRoomState
  ): void {
    if (player.isDefeated) return;

    if (state?.stationLayoutActive) {
      if (!this.isPlayerNearStationTerminal(player, 'WORKSHOP_CONSOLE')) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message:
            'Acércate a la Terminal del Taller para adquirir módulos auxiliares.',
        });
        return;
      }
    }

    const skill = AUXILIARY_SKILL_CATALOG.find((item) => item.id === skillId);
    if (!skill) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'Habilidad no encontrada en el catálogo del Taller.',
      });
      return;
    }

    if (player.level < skill.requiredLevel) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: `Requiere Nivel ${skill.requiredLevel} para adquirir ${skill.name}.`,
      });
      return;
    }

    const purchased = new Set(splitCsv(player.economy.purchasedSkillIdsCsv));
    if (purchased.has(skill.id)) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: `${skill.name} ya está adquirida.`,
      });
      return;
    }

    if (
      player.economy.modules < skill.cost.modules ||
      player.economy.parts < skill.cost.parts
    ) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: `Recursos insuficientes para ${skill.name} (requiere ${skill.cost.modules} Mód. y ${skill.cost.parts} Pzs.).`,
      });
      return;
    }

    player.economy.modules -= skill.cost.modules;
    player.economy.parts -= skill.cost.parts;
    player.economy.totalModulesSpent += skill.cost.modules;
    player.economy.totalPartsSpent += skill.cost.parts;
    purchased.add(skill.id);
    player.economy.purchasedSkillIdsCsv = joinCsv(purchased);

    // Auto-equipar en la primera ranura libre y desbloqueada
    if (!player.economy.slot1SkillId) {
      player.economy.slot1SkillId = skill.id;
      player.economy.slot1Status = 'READY';
    } else if (player.economy.isSlot2Unlocked && !player.economy.slot2SkillId) {
      player.economy.slot2SkillId = skill.id;
      player.economy.slot2Status = 'READY';
    }

    this.hooks.onActionFeedback(player.sessionId, {
      scope: 'STATION',
      accepted: true,
      message: `${skill.name} adquirida y disponible para equipar.`,
    });

    const eventX = state?.stationLayoutActive
      ? STATION_TERMINALS.WORKSHOP_CONSOLE.x
      : SAFE_ZONE_STATIONS_CONFIG.SKILL_MACHINE.x;
    const eventY = state?.stationLayoutActive
      ? STATION_TERMINALS.WORKSHOP_CONSOLE.y
      : SAFE_ZONE_STATIONS_CONFIG.SKILL_MACHINE.y;
    const eventRadius = state?.stationLayoutActive
      ? STATION_TERMINALS.WORKSHOP_CONSOLE.interactionRadiusPx
      : SAFE_ZONE_STATIONS_CONFIG.SKILL_MACHINE.interactionRadiusPx;

    this.hooks.onCombatEvent({
      kind: 'STATION_USED',
      sessionId: player.sessionId,
      x: eventX,
      y: eventY,
      stationKind: 'SKILL_MACHINE',
      radiusPx: eventRadius,
      colorHex: skill.accentColorHex,
      label: skill.name,
    });
    if (state?.stationLayoutActive) {
      this.missionProgressionSystem.onFacilityAction(
        state,
        player,
        'WORKSHOP',
        'BUY_SKILL'
      );
    }
  }

  public equipAuxiliarySkill(
    player: PlayerSchema,
    slotKey: AuxiliarySkillSlotKey,
    skillId: string | null,
    state?: ArenaRoomState
  ): void {
    if (player.isDefeated) return;

    if (state?.stationLayoutActive) {
      if (!this.isPlayerNearStationTerminal(player, 'WORKSHOP_CONSOLE')) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message:
            'Acércate a la Terminal del Taller para configurar tus ranuras [1] y [2].',
        });
        return;
      }
    }

    if (slotKey === 'SLOT_2' && !player.economy.isSlot2Unlocked) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'Ranura [2] bloqueada hasta evolucionar en Nivel 5.',
      });
      return;
    }

    if (skillId === null) {
      if (slotKey === 'SLOT_1') {
        player.economy.slot1SkillId = '';
        player.economy.slot1Status = 'EMPTY';
        player.economy.slot1ActiveRemainingMs = 0;
        player.economy.slot1CooldownRemainingMs = 0;
      } else {
        player.economy.slot2SkillId = '';
        player.economy.slot2Status = 'EMPTY';
        player.economy.slot2ActiveRemainingMs = 0;
        player.economy.slot2CooldownRemainingMs = 0;
      }
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: `Ranura [${slotKey === 'SLOT_1' ? '1' : '2'}] liberada.`,
      });
      return;
    }

    const owned = new Set([
      ...splitCsv(player.economy.purchasedSkillIdsCsv),
      ...splitCsv(player.economy.collectedBossSkillIdsCsv),
    ]);
    if (!owned.has(skillId)) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'Debes adquirir o conseguir esta habilidad antes de equiparla.',
      });
      return;
    }

    // Evitar duplicar la misma habilidad en ambas ranuras
    if (slotKey === 'SLOT_1' && player.economy.slot2SkillId === skillId) {
      player.economy.slot2SkillId = '';
      player.economy.slot2Status = 'EMPTY';
    } else if (slotKey === 'SLOT_2' && player.economy.slot1SkillId === skillId) {
      player.economy.slot1SkillId = '';
      player.economy.slot1Status = 'EMPTY';
    }

    if (slotKey === 'SLOT_1') {
      player.economy.slot1SkillId = skillId;
      player.economy.slot1Status = 'READY';
      player.economy.slot1ActiveRemainingMs = 0;
      player.economy.slot1CooldownRemainingMs = 0;
    } else {
      player.economy.slot2SkillId = skillId;
      player.economy.slot2Status = 'READY';
      player.economy.slot2ActiveRemainingMs = 0;
      player.economy.slot2CooldownRemainingMs = 0;
    }

    const skillSpec = findAuxiliarySkillById(skillId);
    this.hooks.onActionFeedback(player.sessionId, {
      scope: 'STATION',
      accepted: true,
      message: `${skillSpec?.name ?? skillId} equipada en Ranura [${slotKey === 'SLOT_1' ? '1' : '2'}].`,
    });
  }

  /**
   * Realinea de forma segura la nave del jugador en su propia bahía asignada (Etapa 4.1 — Hangar).
   * Valida propiedad estricta de la bahía, proximidad a la Terminal del Hangar o a su bahía,
   * y velocidad segura cuando la nave está en modo vuelo dentro del Hangar.
   */
  public realignShipInBay(
    state: ArenaRoomState,
    player: PlayerSchema,
    bayOwnerByIndex: ReadonlyMap<number, string>,
    clearPlayerInput?: (sessionId: string) => void
  ): boolean {
    const ok = this.realignShipInBayInternal(
      state,
      player,
      bayOwnerByIndex,
      clearPlayerInput
    );
    if (ok) {
      this.missionProgressionSystem.onFacilityAction(
        state,
        player,
        'HANGAR',
        'REALIGN_BAY'
      );
    }
    return ok;
  }

  private realignShipInBayInternal(
    state: ArenaRoomState,
    player: PlayerSchema,
    bayOwnerByIndex: ReadonlyMap<number, string>,
    clearPlayerInput?: (sessionId: string) => void
  ): boolean {
    if (!state.stationLayoutActive || state.phase !== 'IN_GAME' || player.isDefeated) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'No es posible realinear la nave en este momento.',
      });
      return false;
    }

    if (
      !this.campaignSystem.isHangarKeyGranted() ||
      this.campaignSystem.isHangarShieldLockedForShips()
    ) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message:
          'El Hangar está bloqueado: consigue primero la llave derrotando a 3 enemigos en el espacio exterior.',
      });
      return false;
    }

    const bayIndex = player.assignedBayIndex;
    if (
      !Number.isInteger(bayIndex) ||
      bayIndex < 0 ||
      bayIndex >= HANGAR_BAYS.length ||
      bayOwnerByIndex.get(bayIndex) !== player.sessionId
    ) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'No tienes una bahía propia válida asignada en el Hangar.',
      });
      return false;
    }

    const bay = getHangarBayByIndex(bayIndex);
    const nearHangarConsole = this.isPlayerNearStationTerminal(
      player,
      'HANGAR_CONSOLE'
    );

    if (player.controlMode === 'PILOT') {
      const nearOwnBay = isPilotNearAssignedBay(player.x, player.y, bayIndex);
      if (!nearHangarConsole && !nearOwnBay) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `Acércate a la Terminal del Hangar o a tu bahía ${bay.code} para realinear la nave.`,
        });
        return false;
      }

      player.shipX = bay.shipX;
      player.shipY = bay.shipY;
      player.shipRotation = bay.shipRotationRad;
      player.isShipDocked = true;
    } else {
      const nearOwnBay = isShipInDisembarkRangeOfBay(
        player.x,
        player.y,
        bayIndex
      );
      if (!nearHangarConsole && !nearOwnBay) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `Aproxima tu nave a la bahía ${bay.code} o a la Terminal del Hangar para realinearla.`,
        });
        return false;
      }

      const speed = Math.hypot(player.vx, player.vy);
      if (speed > 120) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `Reduce la velocidad de tu nave antes de realinearla en ${bay.code}.`,
        });
        return false;
      }

      player.x = bay.shipX;
      player.y = bay.shipY;
      player.shipX = bay.shipX;
      player.shipY = bay.shipY;
      player.vx = 0;
      player.vy = 0;
      player.hullRotation = bay.shipRotationRad;
      player.aimAngle = bay.shipRotationRad;
      player.shipRotation = bay.shipRotationRad;
      clearPlayerInput?.(player.sessionId);
    }

    this.hooks.onActionFeedback(player.sessionId, {
      scope: 'STATION',
      accepted: true,
      message: `Nave realineada y centrada en la bahía ${bay.code}.`,
    });

    this.hooks.onCombatEvent({
      kind: 'STATION_USED',
      sessionId: player.sessionId,
      x: bay.shipX,
      y: bay.shipY,
      stationKind: 'REPAIR_STATION',
      radiusPx: bay.bayRadiusPx + 18,
      colorHex: '#38bdf8',
      label: `BAHÍA ${bay.code} ALINEADA`,
    });

    return true;
  }

  /**
   * Configura autoritativamente el perfil de calibración de diagnóstico de la nave en el Taller (Etapa 4.1).
   * No otorga ventajas de combate no previstas.
   */
  public setCalibrationProfile(
    state: ArenaRoomState,
    player: PlayerSchema,
    profileId: ShipCalibrationProfileId
  ): boolean {
    const ok = this.setCalibrationProfileInternal(state, player, profileId);
    if (ok) {
      this.missionProgressionSystem.onFacilityAction(
        state,
        player,
        'WORKSHOP',
        'SET_CALIBRATION'
      );
    }
    return ok;
  }

  private setCalibrationProfileInternal(
    state: ArenaRoomState,
    player: PlayerSchema,
    profileId: ShipCalibrationProfileId
  ): boolean {
    if (player.isDefeated) {
      return false;
    }

    if (state.stationLayoutActive) {
      if (!this.isPlayerNearStationTerminal(player, 'WORKSHOP_CONSOLE')) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message:
            'Acércate a la Terminal del Taller para calibrar los sistemas de tu nave.',
        });
        return false;
      }
    }

    if (!isValidShipCalibrationProfileId(profileId)) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'Perfil de calibración desconocido.',
      });
      return false;
    }

    const spec = getShipCalibrationProfileById(profileId);
    player.calibrationProfileId = spec.id;

    this.hooks.onActionFeedback(player.sessionId, {
      scope: 'STATION',
      accepted: true,
      message: `Perfil de calibración activo: ${spec.name} (${spec.code}).`,
    });

    const eventX = state.stationLayoutActive
      ? STATION_TERMINALS.WORKSHOP_CONSOLE.x
      : player.x;
    const eventY = state.stationLayoutActive
      ? STATION_TERMINALS.WORKSHOP_CONSOLE.y
      : player.y;

    this.hooks.onCombatEvent({
      kind: 'STATION_USED',
      sessionId: player.sessionId,
      x: eventX,
      y: eventY,
      stationKind: 'INVENTORY_STATION',
      radiusPx: 95,
      colorHex: spec.accentColorHex,
      label: `${spec.code} · ${spec.telemetryTag}`,
    });

    return true;
  }

  // ==========================================================================
  // ETAPA 4.2 — REACTOR Y SEGURIDAD DE AEGIS-HEX (AUTORIDAD SERVIDOR)
  // ==========================================================================

  private getClampedCircuitLevel(raw: number): ReactorCircuitLevel {
    if (raw <= 1) return 1;
    if (raw === 2) return 2;
    if (raw === 3) return 3;
    return 4;
  }

  private getReactorCircuitLevels(
    state: ArenaRoomState
  ): Record<ReactorCircuitId, ReactorCircuitLevel> {
    const sys = state.stationSystems;
    return {
      SHIELDS: this.getClampedCircuitLevel(sys.shieldsLevel),
      COMMUNICATIONS: this.getClampedCircuitLevel(sys.commsLevel),
      SUPPORT: this.getClampedCircuitLevel(sys.supportLevel),
      DEFENSE: this.getClampedCircuitLevel(sys.defenseLevel),
    };
  }

  private parseTurretStatesMap(
    csv: string
  ): Map<SecurityTurretId, SecurityTurretState> {
    const map = new Map<SecurityTurretId, SecurityTurretState>();
    for (const turret of STATION_INTERIOR_TURRETS) {
      map.set(turret.id, turret.defaultState);
    }
    for (const entry of splitCsv(csv)) {
      const [idRaw, stateRaw] = entry.split(':');
      if (
        isValidSecurityTurretId(idRaw) &&
        (stateRaw === 'STANDBY' || stateRaw === 'ARMED' || stateRaw === 'OFFLINE')
      ) {
        map.set(idRaw, stateRaw);
      }
    }
    return map;
  }

  private serializeTurretStatesMap(
    map: ReadonlyMap<SecurityTurretId, SecurityTurretState>
  ): string {
    return STATION_INTERIOR_TURRETS.map(
      (t) => `${t.id}:${map.get(t.id) ?? t.defaultState}`
    ).join(',');
  }

  public appendSecurityLog(
    state: ArenaRoomState,
    entry: Omit<SecurityEventLogEntry, 'id' | 'timestampMs'>
  ): void {
    const sys = state.stationSystems;
    let existing: SecurityEventLogEntry[] = [];
    try {
      const parsed = JSON.parse(sys.securityLogsJson || '[]');
      if (Array.isArray(parsed)) {
        existing = parsed;
      }
    } catch {
      existing = [];
    }

    this.securityLogCounter += 1;
    const nextEntry: SecurityEventLogEntry = {
      id: `slog-${this.securityLogCounter}`,
      timestampMs: Date.now(),
      ...entry,
    };
    const updated = [nextEntry, ...existing].slice(
      0,
      STATION_SECURITY_CONFIG.maxSecurityLogEntries
    );
    sys.securityLogsJson = JSON.stringify(updated);
  }

  /**
   * Recalcula capacidad, consumo, reserva y estado del Reactor garantizando que:
   * - Siempre exista una reserva mínima >= 20 MW (`minReserveMw`).
   * - Si termina OVERDRIVE o se entra en SAFE_MODE, los circuitos excedentes se reduzcan automáticamente
   *   para nunca dejar bloqueada la estación.
   * - Si el circuito de Defensa cae por debajo de nivel 2, las torretas TUR-3 y TUR-4 pasen a STANDBY.
   */
  public recalculateReactorPowerAndStatus(state: ArenaRoomState): void {
    const sys = state.stationSystems;
    const isOverdrive = sys.overdriveRemainingMs > 0;
    const isSafeMode = sys.reactorStatus === 'SAFE_MODE';

    sys.reactorCapacityMw = isOverdrive
      ? STATION_REACTOR_CONFIG.overdriveCapacityMw
      : STATION_REACTOR_CONFIG.baseCapacityMw;

    if (isSafeMode) {
      sys.shieldsLevel = 1;
      sys.commsLevel = 1;
      sys.supportLevel = 1;
      sys.defenseLevel = 1;
    }

    const levels = this.getReactorCircuitLevels(state);
    let consumption = computeReactorTotalConsumptionMw(levels);
    const maxAllowedConsumption =
      sys.reactorCapacityMw - STATION_REACTOR_CONFIG.minReserveMw;

    // Recorte automático seguro si termina OVERDRIVE con consumo > 140 MW
    const trimOrder: ReactorCircuitId[] = [
      'DEFENSE',
      'SUPPORT',
      'COMMUNICATIONS',
      'SHIELDS',
    ];
    let guard = 0;
    while (consumption > maxAllowedConsumption && guard < 16) {
      guard += 1;
      let trimmed = false;
      for (const cid of trimOrder) {
        if (levels[cid] > 1) {
          levels[cid] = (levels[cid] - 1) as ReactorCircuitLevel;
          trimmed = true;
          break;
        }
      }
      if (!trimmed) break;
      consumption = computeReactorTotalConsumptionMw(levels);
    }

    sys.shieldsLevel = levels.SHIELDS;
    sys.commsLevel = levels.COMMUNICATIONS;
    sys.supportLevel = levels.SUPPORT;
    sys.defenseLevel = levels.DEFENSE;
    sys.reactorConsumptionMw = consumption;
    sys.reactorReserveMw = Math.max(0, sys.reactorCapacityMw - consumption);

    // Sincronizar torretas que requieren Defensa >= 2
    if (sys.defenseLevel < 2) {
      const turretMap = this.parseTurretStatesMap(sys.turretStatesCsv);
      let changed = false;
      for (const turret of STATION_INTERIOR_TURRETS) {
        if (
          turret.requiresReactorDefenseLevel2 &&
          turretMap.get(turret.id) === 'ARMED'
        ) {
          turretMap.set(turret.id, 'STANDBY');
          changed = true;
        }
      }
      if (changed) {
        sys.turretStatesCsv = this.serializeTurretStatesMap(turretMap);
      }
    }

    // Estado operativo general
    if (isSafeMode) {
      sys.reactorStatus = 'SAFE_MODE';
    } else if (isOverdrive) {
      sys.reactorStatus = 'OVERDRIVE';
    } else if (
      sys.reactorTemperatureC >= STATION_REACTOR_CONFIG.criticalThresholdC
    ) {
      sys.reactorStatus = 'CRITICAL';
    } else if (
      sys.reactorTemperatureC >= STATION_REACTOR_CONFIG.elevatedThresholdC
    ) {
      sys.reactorStatus = 'ELEVATED';
    } else {
      sys.reactorStatus = 'NOMINAL';
    }
  }

  private enterReactorSafeMode(
    state: ArenaRoomState,
    actorName: string,
    reasonSummary: string
  ): void {
    const sys = state.stationSystems;
    const hadOverdrive = sys.overdriveRemainingMs > 0;
    sys.overdriveRemainingMs = 0;
    if (hadOverdrive) {
      sys.overdriveCooldownMs = STATION_REACTOR_CONFIG.overdriveCooldownMs;
    }
    sys.reactorStatus = 'SAFE_MODE';
    sys.safeModeRemainingMs = STATION_REACTOR_CONFIG.safeModeLockoutMs;
    sys.shieldsLevel = 1;
    sys.commsLevel = 1;
    sys.supportLevel = 1;
    sys.defenseLevel = 1;

    // Protocolo anti-encierro: en SAFE_MODE se desbloquean todas las puertas bloqueadas
    if (sys.lockedDoorsCsv) {
      sys.lockedDoorsCsv = '';
      this.doorLockRemainingMsByDoorId.clear();
    }

    this.recalculateReactorPowerAndStatus(state);
    this.appendSecurityLog(state, {
      actorName,
      category: 'REACTOR',
      targetId: 'SAFE_MODE',
      summary: reasonSummary,
    });
  }

  /**
   * Simulación autoritativa por tick del Reactor (temperatura, enfriamiento, OVERDRIVE, SAFE_MODE y recuperación)
   * y de Seguridad (desbloqueo automático por expiración de puertas bloqueadas).
   */
  public stepStationSystems(state: ArenaRoomState, deltaTimeMs: number): void {
    if (!state.stationLayoutActive || deltaTimeMs <= 0) {
      return;
    }

    const sys = state.stationSystems;
    if (
      Math.abs(this.reactorTempPrecise - sys.reactorTemperatureC) > 1.5
    ) {
      this.reactorTempPrecise = sys.reactorTemperatureC;
    }

    // 1. Temporizadores del Reactor
    if (sys.freeStabilizeCooldownMs > 0) {
      sys.freeStabilizeCooldownMs = Math.max(
        0,
        sys.freeStabilizeCooldownMs - deltaTimeMs
      );
    }
    if (sys.overdriveCooldownMs > 0) {
      sys.overdriveCooldownMs = Math.max(0, sys.overdriveCooldownMs - deltaTimeMs);
    }
    if (sys.overdriveRemainingMs > 0) {
      sys.overdriveRemainingMs = Math.max(
        0,
        sys.overdriveRemainingMs - deltaTimeMs
      );
      if (sys.overdriveRemainingMs === 0) {
        sys.overdriveCooldownMs = STATION_REACTOR_CONFIG.overdriveCooldownMs;
        this.recalculateReactorPowerAndStatus(state);
        this.appendSecurityLog(state, {
          actorName: 'SISTEMA REACTOR',
          category: 'REACTOR',
          targetId: 'OVERDRIVE',
          summary:
            'OVERDRIVE finalizado: capacidad restituida a 160 MW y reserva protegida.',
        });
      }
    }
    if (sys.safeModeRemainingMs > 0) {
      sys.safeModeRemainingMs = Math.max(0, sys.safeModeRemainingMs - deltaTimeMs);
    }

    // 2. Generación térmica, enfriamiento y recuperación automática
    const levels = this.getReactorCircuitLevels(state);
    const isOverdrive = sys.overdriveRemainingMs > 0;
    const isSafeMode = sys.reactorStatus === 'SAFE_MODE';

    const heatGenPerSec = isSafeMode
      ? 0
      : computeReactorHeatGenerationPerSecC(levels, isOverdrive);
    const coolingPerSec = computeReactorCoolingRatePerSecC(
      levels.SUPPORT,
      isSafeMode
    );
    const netRatePerSec = heatGenPerSec - coolingPerSec;
    const dtSec = deltaTimeMs / 1000;

    if (netRatePerSec > 0) {
      this.reactorTempPrecise = Math.min(
        STATION_REACTOR_CONFIG.maxTemperatureC,
        this.reactorTempPrecise + netRatePerSec * dtSec
      );
    } else if (netRatePerSec < 0) {
      const floorTemp =
        this.reactorTempPrecise < STATION_REACTOR_CONFIG.ambientTemperatureC
          ? this.reactorTempPrecise
          : STATION_REACTOR_CONFIG.ambientTemperatureC;
      this.reactorTempPrecise = Math.max(
        floorTemp,
        this.reactorTempPrecise + netRatePerSec * dtSec
      );
    }

    sys.reactorTemperatureC = Math.round(this.reactorTempPrecise * 10) / 10;

    // Si alcanza 100°C entra automáticamente en SAFE_MODE y desbloquea puertas
    if (
      !isSafeMode &&
      sys.reactorTemperatureC >= STATION_REACTOR_CONFIG.maxTemperatureC
    ) {
      this.enterReactorSafeMode(
        state,
        'PROTECCIÓN TÉRMICA',
        'Umbral de 100°C alcanzado: SAFE_MODE activado y puertas liberadas.'
      );
    } else if (
      sys.reactorStatus === 'SAFE_MODE' &&
      sys.safeModeRemainingMs <= 0 &&
      sys.reactorTemperatureC <= STATION_REACTOR_CONFIG.safeModeAutoRecoverTempC
    ) {
      // Recuperación automática garantizada cuando la temperatura baja a <= 48°C
      sys.reactorStatus = 'NOMINAL';
      this.recalculateReactorPowerAndStatus(state);
      this.appendSecurityLog(state, {
        actorName: 'SISTEMA REACTOR',
        category: 'REACTOR',
        targetId: 'NOMINAL',
        summary: `Recuperación térmica completada (${sys.reactorTemperatureC}°C): SAFE_MODE desactivado.`,
      });
    } else {
      this.recalculateReactorPowerAndStatus(state);
    }

    // 3. Expiración automática de bloqueos de puertas (máx 45 s para evitar bloqueos permanentes)
    const lockedList = splitCsv(sys.lockedDoorsCsv);
    if (lockedList.length > 0) {
      const remainingLocked: string[] = [];
      let expiredAny = false;
      for (const doorId of lockedList) {
        const prevRem =
          this.doorLockRemainingMsByDoorId.get(doorId) ??
          STATION_SECURITY_CONFIG.maxDoorLockDurationMs;
        const nextRem = prevRem - deltaTimeMs;
        if (nextRem <= 0) {
          this.doorLockRemainingMsByDoorId.delete(doorId);
          expiredAny = true;
          this.appendSecurityLog(state, {
            actorName: 'PROTOCOLO EVACUACIÓN',
            category: 'DOOR',
            targetId: doorId,
            summary: `Bloqueo temporal de ${doorId} expirado: puerta restituida a modo AUTO.`,
          });
        } else {
          this.doorLockRemainingMsByDoorId.set(doorId, nextRem);
          remainingLocked.push(doorId);
        }
      }
      if (expiredAny) {
        sys.lockedDoorsCsv = joinCsv(remainingLocked);
      }
    }

    // 4. Sincronización de las 4 cápsulas médicas y curación pasiva/activa en Enfermería (Etapa 4.3)
    this.stepInfirmarySystems(state, deltaTimeMs);

    // 5. Simulación de Laboratorio, Comunicaciones y Centro de Operaciones (Etapa 4.4)
    this.stage44Systems.stepStage44Systems(state, deltaTimeMs);
  }

  public setReactorCircuitLevel(
    state: ArenaRoomState,
    player: PlayerSchema,
    circuitId: ReactorCircuitId,
    level: ReactorCircuitLevel
  ): boolean {
    const ok = this.setReactorCircuitLevelInternal(
      state,
      player,
      circuitId,
      level
    );
    if (ok) {
      this.missionProgressionSystem.onFacilityAction(
        state,
        player,
        'REACTOR',
        `SET_CIRCUIT_${circuitId}`
      );
    }
    return ok;
  }

  private setReactorCircuitLevelInternal(
    state: ArenaRoomState,
    player: PlayerSchema,
    circuitId: ReactorCircuitId,
    level: ReactorCircuitLevel
  ): boolean {
    if (!state.stationLayoutActive || player.isDefeated) {
      return false;
    }

    if (!this.isPlayerNearStationTerminal(player, 'REACTOR_CONSOLE')) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message:
          'Acércate a la Terminal del Reactor para configurar los circuitos de energía.',
      });
      return false;
    }

    if (
      !isValidReactorCircuitId(circuitId) ||
      !isValidReactorCircuitLevel(level)
    ) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'Parámetros de circuito de reactor inválidos.',
      });
      return false;
    }

    const sys = state.stationSystems;
    if (sys.reactorStatus === 'SAFE_MODE') {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message:
          'Reactor en SAFE_MODE: usa Estabilización Gratuita o desactiva SAFE_MODE antes de elevar circuitos.',
      });
      return false;
    }

    const prospectiveLevels = this.getReactorCircuitLevels(state);
    prospectiveLevels[circuitId] = level;

    const capacity =
      sys.overdriveRemainingMs > 0
        ? STATION_REACTOR_CONFIG.overdriveCapacityMw
        : STATION_REACTOR_CONFIG.baseCapacityMw;
    const prospectiveConsumption =
      computeReactorTotalConsumptionMw(prospectiveLevels);
    const prospectiveReserve = capacity - prospectiveConsumption;

    if (prospectiveReserve < STATION_REACTOR_CONFIG.minReserveMw) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: `Reserva mínima protegida (${STATION_REACTOR_CONFIG.minReserveMw} MW): esta configuración dejaría solo ${prospectiveReserve} MW libres.`,
      });
      return false;
    }

    if (circuitId === 'SHIELDS') sys.shieldsLevel = level;
    else if (circuitId === 'COMMUNICATIONS') sys.commsLevel = level;
    else if (circuitId === 'SUPPORT') sys.supportLevel = level;
    else if (circuitId === 'DEFENSE') sys.defenseLevel = level;

    this.recalculateReactorPowerAndStatus(state);

    const spec = REACTOR_CIRCUITS.find((c) => c.id === circuitId);
    const label = spec?.name ?? circuitId;

    this.appendSecurityLog(state, {
      actorName: player.name,
      category: 'REACTOR',
      targetId: circuitId,
      summary: `${label} ajustado a Nivel ${level} (${sys.reactorConsumptionMw}/${sys.reactorCapacityMw} MW · Reserva ${sys.reactorReserveMw} MW).`,
    });

    this.hooks.onActionFeedback(player.sessionId, {
      scope: 'STATION',
      accepted: true,
      message: `${label} configurado en Nivel ${level} (Reserva: ${sys.reactorReserveMw} MW).`,
    });

    this.hooks.onCombatEvent({
      kind: 'STATION_USED',
      sessionId: player.sessionId,
      x: STATION_TERMINALS.REACTOR_CONSOLE.x,
      y: STATION_TERMINALS.REACTOR_CONSOLE.y,
      stationKind: 'REPAIR_STATION',
      radiusPx: 92,
      colorHex: spec?.accentColorHex ?? '#f59e0b',
      label: `${spec?.shortLabel ?? circuitId} NIVEL ${level}`,
    });

    return true;
  }

  public executeReactorAction(
    state: ArenaRoomState,
    player: PlayerSchema,
    action: ReactorControlActionType
  ): boolean {
    const ok = this.executeReactorActionInternal(state, player, action);
    if (ok) {
      this.missionProgressionSystem.onFacilityAction(
        state,
        player,
        'REACTOR',
        action
      );
    }
    return ok;
  }

  private executeReactorActionInternal(
    state: ArenaRoomState,
    player: PlayerSchema,
    action: ReactorControlActionType
  ): boolean {
    if (!state.stationLayoutActive || player.isDefeated) {
      return false;
    }

    if (!this.isPlayerNearStationTerminal(player, 'REACTOR_CONSOLE')) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message:
          'Acércate a la Terminal del Reactor para ejecutar maniobras del núcleo.',
      });
      return false;
    }

    const sys = state.stationSystems;

    if (action === 'STABILIZE_FREE') {
      if (sys.freeStabilizeCooldownMs > 0) {
        const remSec = Math.ceil(sys.freeStabilizeCooldownMs / 1000);
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `Ventilación de emergencia en recarga (${remSec}s).`,
        });
        return false;
      }

      const prevTemp = sys.reactorTemperatureC;
      this.reactorTempPrecise = Math.max(
        STATION_REACTOR_CONFIG.minTemperatureC,
        this.reactorTempPrecise - STATION_REACTOR_CONFIG.freeStabilizeTempDropC
      );
      sys.reactorTemperatureC = Math.round(this.reactorTempPrecise * 10) / 10;
      sys.freeStabilizeCooldownMs =
        STATION_REACTOR_CONFIG.freeStabilizeCooldownMs;

      if (
        sys.reactorStatus === 'SAFE_MODE' &&
        sys.reactorTemperatureC <=
          STATION_REACTOR_CONFIG.safeModeAutoRecoverTempC
      ) {
        sys.safeModeRemainingMs = 0;
        sys.reactorStatus = 'NOMINAL';
      }

      this.recalculateReactorPowerAndStatus(state);
      const drop = Math.max(
        0,
        Math.round((prevTemp - sys.reactorTemperatureC) * 10) / 10
      );

      this.appendSecurityLog(state, {
        actorName: player.name,
        category: 'REACTOR',
        targetId: 'STABILIZE_FREE',
        summary: `Estabilización de emergencia gratuita ejecutada (-${drop}°C -> ${sys.reactorTemperatureC}°C).`,
      });

      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: `Núcleo estabilizado gratuitamente (-${drop}°C · Temp. actual: ${sys.reactorTemperatureC}°C).`,
      });

      this.hooks.onCombatEvent({
        kind: 'STATION_USED',
        sessionId: player.sessionId,
        x: STATION_TERMINALS.REACTOR_CONSOLE.x,
        y: STATION_TERMINALS.REACTOR_CONSOLE.y,
        stationKind: 'REPAIR_STATION',
        radiusPx: 105,
        colorHex: '#38bdf8',
        label: `PURGA TÉRMICA -${drop}°C`,
      });
      return true;
    }

    if (action === 'COOLANT_FLUSH') {
      const cost = STATION_REACTOR_CONFIG.coolantFlushCost;
      if (
        player.economy.parts < cost.parts ||
        player.economy.modules < cost.modules
      ) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `Recursos insuficientes para Inyección Criogénica (${cost.parts} Pzs. + ${cost.modules} Mód.). Usa la Estabilización Gratuita (0 coste).`,
        });
        return false;
      }

      player.economy.parts -= cost.parts;
      player.economy.modules -= cost.modules;
      player.economy.totalPartsSpent += cost.parts;
      player.economy.totalModulesSpent += cost.modules;

      const prevTemp = sys.reactorTemperatureC;
      this.reactorTempPrecise = Math.max(
        STATION_REACTOR_CONFIG.minTemperatureC,
        this.reactorTempPrecise - STATION_REACTOR_CONFIG.coolantFlushTempDropC
      );
      sys.reactorTemperatureC = Math.round(this.reactorTempPrecise * 10) / 10;

      if (
        sys.reactorStatus === 'SAFE_MODE' &&
        sys.reactorTemperatureC <=
          STATION_REACTOR_CONFIG.safeModeAutoRecoverTempC
      ) {
        sys.safeModeRemainingMs = 0;
        sys.reactorStatus = 'NOMINAL';
      }

      this.recalculateReactorPowerAndStatus(state);
      const drop = Math.max(
        0,
        Math.round((prevTemp - sys.reactorTemperatureC) * 10) / 10
      );

      this.appendSecurityLog(state, {
        actorName: player.name,
        category: 'REACTOR',
        targetId: 'COOLANT_FLUSH',
        summary: `Inyección criogénica completada (-${drop}°C -> ${sys.reactorTemperatureC}°C).`,
      });

      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: `Inyección criogénica completada (-${drop}°C · Temp. actual: ${sys.reactorTemperatureC}°C).`,
      });

      this.hooks.onCombatEvent({
        kind: 'STATION_USED',
        sessionId: player.sessionId,
        x: STATION_TERMINALS.REACTOR_CONSOLE.x,
        y: STATION_TERMINALS.REACTOR_CONSOLE.y,
        stationKind: 'REPAIR_STATION',
        radiusPx: 115,
        colorHex: '#22d3ee',
        label: `CRIO-PURGA -${drop}°C`,
      });
      return true;
    }

    if (action === 'TOGGLE_SAFE_MODE') {
      if (sys.reactorStatus === 'SAFE_MODE') {
        if (
          sys.reactorTemperatureC > STATION_REACTOR_CONFIG.criticalThresholdC
        ) {
          this.hooks.onActionFeedback(player.sessionId, {
            scope: 'STATION',
            accepted: false,
            message: `Temperatura crítica (${sys.reactorTemperatureC}°C). Usa Estabilización Gratuita antes de salir de SAFE_MODE.`,
          });
          return false;
        }

        sys.safeModeRemainingMs = 0;
        sys.reactorStatus = 'NOMINAL';
        this.recalculateReactorPowerAndStatus(state);

        this.appendSecurityLog(state, {
          actorName: player.name,
          category: 'REACTOR',
          targetId: 'SAFE_MODE_OFF',
          summary: `SAFE_MODE desactivado manualmente a ${sys.reactorTemperatureC}°C. Reactor en operación normal.`,
        });

        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: true,
          message:
            'SAFE_MODE desactivado: los circuitos del Reactor vuelven a estar desbloqueados.',
        });
        return true;
      }

      this.enterReactorSafeMode(
        state,
        player.name,
        'SAFE_MODE activado manualmente: circuitos al mínimo (60 MW) y puertas desbloqueadas.'
      );
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message:
          'SAFE_MODE activado: consumo reducido a 60 MW, enfriamiento rápido activo y puertas liberadas.',
      });
      return true;
    }

    if (action === 'ACTIVATE_OVERDRIVE') {
      if (sys.reactorStatus === 'SAFE_MODE') {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: 'Desactiva SAFE_MODE antes de iniciar OVERDRIVE.',
        });
        return false;
      }
      if (sys.overdriveRemainingMs > 0) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: 'OVERDRIVE ya se encuentra activo.',
        });
        return false;
      }
      if (sys.overdriveCooldownMs > 0) {
        const remSec = Math.ceil(sys.overdriveCooldownMs / 1000);
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `OVERDRIVE en enfriamiento (${remSec}s).`,
        });
        return false;
      }
      if (
        sys.reactorTemperatureC >= STATION_REACTOR_CONFIG.criticalThresholdC
      ) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `Temperatura demasiado alta (${sys.reactorTemperatureC}°C) para iniciar OVERDRIVE. Estabiliza el núcleo primero.`,
        });
        return false;
      }

      sys.overdriveRemainingMs = STATION_REACTOR_CONFIG.overdriveDurationMs;
      this.recalculateReactorPowerAndStatus(state);

      this.appendSecurityLog(state, {
        actorName: player.name,
        category: 'REACTOR',
        targetId: 'OVERDRIVE',
        summary: `OVERDRIVE activado por ${Math.round(STATION_REACTOR_CONFIG.overdriveDurationMs / 1000)}s: capacidad elevada a ${STATION_REACTOR_CONFIG.overdriveCapacityMw} MW (+${STATION_REACTOR_CONFIG.overdriveExtraHeatPerSecC}°C/s).`,
      });

      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: `OVERDRIVE activo (${STATION_REACTOR_CONFIG.overdriveCapacityMw} MW disponibles durante ${Math.round(STATION_REACTOR_CONFIG.overdriveDurationMs / 1000)}s).`,
      });

      this.hooks.onCombatEvent({
        kind: 'STATION_USED',
        sessionId: player.sessionId,
        x: STATION_TERMINALS.REACTOR_CONSOLE.x,
        y: STATION_TERMINALS.REACTOR_CONSOLE.y,
        stationKind: 'REPAIR_STATION',
        radiusPx: 120,
        colorHex: '#f59e0b',
        label: `OVERDRIVE ${STATION_REACTOR_CONFIG.overdriveCapacityMw} MW`,
      });
      return true;
    }

    return false;
  }

  public setSecurityDoorMode(
    state: ArenaRoomState,
    player: PlayerSchema,
    payload: {
      doorId: string;
      mode: SecurityDoorControlMode | 'RESET_ALL_DOORS';
    }
  ): boolean {
    const ok = this.setSecurityDoorModeInternal(state, player, payload);
    if (ok) {
      this.missionProgressionSystem.onFacilityAction(
        state,
        player,
        'SECURITY',
        `DOOR_${payload.mode}`
      );
    }
    return ok;
  }

  private setSecurityDoorModeInternal(
    state: ArenaRoomState,
    player: PlayerSchema,
    payload: {
      doorId: string;
      mode: SecurityDoorControlMode | 'RESET_ALL_DOORS';
    }
  ): boolean {
    if (!state.stationLayoutActive || player.isDefeated) {
      return false;
    }

    if (!this.isPlayerNearStationTerminal(player, 'SECURITY_CONSOLE')) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message:
          'Acércate a la Terminal de Seguridad para controlar las compuertas interiores.',
      });
      return false;
    }

    const sys = state.stationSystems;

    if (payload.mode === 'RESET_ALL_DOORS') {
      sys.forcedOpenDoorsCsv = '';
      sys.lockedDoorsCsv = '';
      this.doorLockRemainingMsByDoorId.clear();

      this.appendSecurityLog(state, {
        actorName: player.name,
        category: 'DOOR',
        targetId: 'ALL_DOORS',
        summary:
          'Protocolo de restablecimiento general: las 30 puertas interiores vuelven a modo AUTO.',
      });

      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: 'Las 30 puertas interiores han sido restablecidas a modo AUTO.',
      });
      return true;
    }

    const doorSpec = STATION_INTERIOR_DOORS.find((d) => d.id === payload.doorId);
    if (!doorSpec) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'Identificador de puerta interior no encontrado.',
      });
      return false;
    }

    if (this.campaignSystem.isDoorLockedByCampaign(doorSpec.id)) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message:
          'Compuerta bloqueada por objetivo de campaña: requiere la llave del hangar.',
      });
      return false;
    }

    const forcedOpen = new Set(splitCsv(sys.forcedOpenDoorsCsv));
    const locked = new Set(splitCsv(sys.lockedDoorsCsv));

    if (payload.mode === 'AUTO') {
      forcedOpen.delete(doorSpec.id);
      locked.delete(doorSpec.id);
      this.doorLockRemainingMsByDoorId.delete(doorSpec.id);
    } else if (payload.mode === 'OPEN') {
      locked.delete(doorSpec.id);
      this.doorLockRemainingMsByDoorId.delete(doorSpec.id);
      forcedOpen.add(doorSpec.id);
    } else if (payload.mode === 'LOCKED') {
      if (sys.reactorStatus === 'SAFE_MODE') {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message:
            'No se permite bloquear compuertas mientras el Reactor está en SAFE_MODE.',
        });
        return false;
      }

      const evacCheck = canLockDoorWhilePreservingEvacuation(
        doorSpec.id,
        locked
      );
      if (!evacCheck.allowed) {
        this.appendSecurityLog(state, {
          actorName: player.name,
          category: 'DOOR',
          targetId: doorSpec.id,
          summary: `Bloqueo denegado en ${doorSpec.id}: ${evacCheck.reason ?? 'Ruta de evacuación protegida'}.`,
        });
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message:
            evacCheck.reason ??
            'No se puede bloquear esta puerta para preservar las rutas de evacuación.',
        });
        return false;
      }

      forcedOpen.delete(doorSpec.id);
      locked.add(doorSpec.id);
      this.doorLockRemainingMsByDoorId.set(
        doorSpec.id,
        STATION_SECURITY_CONFIG.maxDoorLockDurationMs
      );
    }

    sys.forcedOpenDoorsCsv = joinCsv(forcedOpen);
    sys.lockedDoorsCsv = joinCsv(locked);

    this.appendSecurityLog(state, {
      actorName: player.name,
      category: 'DOOR',
      targetId: doorSpec.id,
      summary: `Puerta ${doorSpec.id} (${doorSpec.connects[0]} ↔ ${doorSpec.connects[1]}) configurada en modo ${payload.mode}.`,
    });

    this.hooks.onActionFeedback(player.sessionId, {
      scope: 'STATION',
      accepted: true,
      message: `Compuerta ${doorSpec.id} establecida en modo ${payload.mode}.`,
    });

    return true;
  }

  public setSecuritySystemState(
    state: ArenaRoomState,
    player: PlayerSchema,
    payload: {
      systemKind: 'CAMERA' | 'TURRET' | 'ALARM';
      targetId?: SecurityCameraId | SecurityTurretId;
      cameraActive?: boolean;
      turretState?: SecurityTurretState;
      alarmLevel?: SecurityAlarmLevel;
    }
  ): boolean {
    const ok = this.setSecuritySystemStateInternal(state, player, payload);
    if (ok) {
      this.missionProgressionSystem.onFacilityAction(
        state,
        player,
        'SECURITY',
        payload.systemKind
      );
    }
    return ok;
  }

  private setSecuritySystemStateInternal(
    state: ArenaRoomState,
    player: PlayerSchema,
    payload: {
      systemKind: 'CAMERA' | 'TURRET' | 'ALARM';
      targetId?: SecurityCameraId | SecurityTurretId;
      cameraActive?: boolean;
      turretState?: SecurityTurretState;
      alarmLevel?: SecurityAlarmLevel;
    }
  ): boolean {
    if (!state.stationLayoutActive || player.isDefeated) {
      return false;
    }

    if (!this.isPlayerNearStationTerminal(player, 'SECURITY_CONSOLE')) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message:
          'Acércate a la Terminal de Seguridad para administrar cámaras, torretas y alarmas.',
      });
      return false;
    }

    const sys = state.stationSystems;

    if (payload.systemKind === 'CAMERA') {
      const camSpec = STATION_SECURITY_CAMERAS.find(
        (c) => c.id === payload.targetId
      );
      if (!camSpec || typeof payload.cameraActive !== 'boolean') {
        return false;
      }

      const activeCameras = new Set(splitCsv(sys.activeCamerasCsv));
      if (payload.cameraActive) {
        activeCameras.add(camSpec.id);
      } else {
        activeCameras.delete(camSpec.id);
      }
      sys.activeCamerasCsv = joinCsv(activeCameras);

      const statusLabel = payload.cameraActive ? 'ACTIVA' : 'EN ESPERA';
      this.appendSecurityLog(state, {
        actorName: player.name,
        category: 'CAMERA',
        targetId: camSpec.id,
        summary: `Cámara ${camSpec.code} (${camSpec.name}) -> ${statusLabel}.`,
      });

      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: `Cámara ${camSpec.code} ${statusLabel.toLowerCase()}.`,
      });
      return true;
    }

    if (payload.systemKind === 'TURRET') {
      const turretSpec = STATION_INTERIOR_TURRETS.find(
        (t) => t.id === payload.targetId
      );
      if (!turretSpec || !payload.turretState) {
        return false;
      }

      if (
        payload.turretState === 'ARMED' &&
        turretSpec.requiresReactorDefenseLevel2 &&
        sys.defenseLevel < 2
      ) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `La torreta ${turretSpec.code} requiere Circuito de Defensa Nivel >= 2 en el Reactor.`,
        });
        return false;
      }

      const turretMap = this.parseTurretStatesMap(sys.turretStatesCsv);
      turretMap.set(turretSpec.id, payload.turretState);
      sys.turretStatesCsv = this.serializeTurretStatesMap(turretMap);

      this.appendSecurityLog(state, {
        actorName: player.name,
        category: 'TURRET',
        targetId: turretSpec.id,
        summary: `Torreta ${turretSpec.code} (${turretSpec.name}) -> ${payload.turretState}.`,
      });

      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: `Torreta ${turretSpec.code} configurada en ${payload.turretState}.`,
      });
      return true;
    }

    if (payload.systemKind === 'ALARM') {
      if (!isValidSecurityAlarmLevel(payload.alarmLevel)) {
        return false;
      }
      sys.securityAlarmLevel = payload.alarmLevel;

      this.appendSecurityLog(state, {
        actorName: player.name,
        category: 'ALARM',
        targetId: payload.alarmLevel,
        summary: `Nivel de alerta general de la estación establecido en ${payload.alarmLevel}.`,
      });

      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: `Nivel de alarma actualizado a ${payload.alarmLevel}.`,
      });

      this.hooks.onCombatEvent({
        kind: 'STATION_USED',
        sessionId: player.sessionId,
        x: STATION_TERMINALS.SECURITY_CONSOLE.x,
        y: STATION_TERMINALS.SECURITY_CONSOLE.y,
        stationKind: 'INVENTORY_STATION',
        radiusPx: 110,
        colorHex:
          payload.alarmLevel === 'RED_ALERT'
            ? '#ef4444'
            : payload.alarmLevel === 'ADVISORY'
              ? '#f59e0b'
              : '#10b981',
        label: `ALERTA: ${payload.alarmLevel}`,
      });
      return true;
    }

    return false;
  }

  // ==========================================================================
  // ETAPA 4.3 — ENFERMERÍA (4 CÁPSULAS MÉDICAS, CURACIÓN Y BOTIQUINES) Y ARSENAL
  // ==========================================================================

  private parseMedicalPodsMap(
    csv: string
  ): Map<
    MedicalPodId,
    { status: MedicalPodStatus; occupantSessionId: string }
  > {
    const map = new Map<
      MedicalPodId,
      { status: MedicalPodStatus; occupantSessionId: string }
    >();
    for (const pod of STATION_MEDICAL_PODS) {
      map.set(pod.id, { status: 'AVAILABLE', occupantSessionId: '' });
    }
    for (const entry of splitCsv(csv)) {
      const parts = entry.split(':');
      const idRaw = parts[0];
      const statusRaw = parts[1];
      const occupantRaw = parts[2] ?? '';
      if (
        isValidMedicalPodId(idRaw) &&
        (statusRaw === 'AVAILABLE' ||
          statusRaw === 'OCCUPIED' ||
          statusRaw === 'OUT_OF_SERVICE')
      ) {
        map.set(idRaw, {
          status: statusRaw,
          occupantSessionId: statusRaw === 'OCCUPIED' ? occupantRaw : '',
        });
      }
    }
    return map;
  }

  private serializeMedicalPodsMap(
    map: ReadonlyMap<
      MedicalPodId,
      { status: MedicalPodStatus; occupantSessionId: string }
    >
  ): string {
    return STATION_MEDICAL_PODS.map((pod) => {
      const entry = map.get(pod.id) ?? {
        status: 'AVAILABLE',
        occupantSessionId: '',
      };
      const occ =
        entry.status === 'OCCUPIED' ? entry.occupantSessionId : '';
      return `${pod.id}:${entry.status}:${occ}`;
    }).join(',');
  }

  /**
   * Libera inmediatamente cualquier cápsula médica ocupada por `sessionId`
   * (al desconectarse, embarcar nave, salir de la sala de Enfermería o pulsar abandonar cápsula).
   */
  public releasePlayerMedicalPod(
    state: ArenaRoomState,
    sessionId: string
  ): boolean {
    const podsMap = this.parseMedicalPodsMap(
      state.stationSystems.medicalPodsCsv
    );
    let releasedAny = false;
    for (const pod of STATION_MEDICAL_PODS) {
      const entry = podsMap.get(pod.id);
      if (entry && entry.occupantSessionId === sessionId) {
        const needsSupport2 =
          pod.requiresReactorSupportLevel2 &&
          state.stationSystems.supportLevel < 2;
        const nextStatus: MedicalPodStatus =
          this.manualOutOfServicePodIds.has(pod.id) || needsSupport2
            ? 'OUT_OF_SERVICE'
            : 'AVAILABLE';
        podsMap.set(pod.id, {
          status: nextStatus,
          occupantSessionId: '',
        });
        releasedAny = true;
      }
    }

    const player = state.players.get(sessionId);
    if (player && player.economy.activeMedicalPodId) {
      player.economy.activeMedicalPodId = '';
      releasedAny = true;
    }

    if (releasedAny) {
      state.stationSystems.medicalPodsCsv =
        this.serializeMedicalPodsMap(podsMap);
    }
    return releasedAny;
  }

  /**
   * Actualiza por tick:
   *  - Disponibilidad de las 4 cápsulas médicas (liberando ocupantes desconectados o fuera de INFIRMARY,
   *    y sincronizando MED-4 con el nivel del circuito SUPPORT del Reactor).
   *  - Curación pasiva ambiental (+4 HP/s) para todo piloto dentro de la sala INFIRMARY.
   *  - Curación activa en cápsula (+18 HP/s base, +24 HP/s con Soporte Nv. >= 3) para el piloto que ocupa la cápsula.
   */
  public stepInfirmarySystems(
    state: ArenaRoomState,
    deltaTimeMs: number
  ): void {
    if (!state.stationLayoutActive || deltaTimeMs <= 0) {
      return;
    }

    const podsMap = this.parseMedicalPodsMap(
      state.stationSystems.medicalPodsCsv
    );
    let podsChanged = false;

    for (const pod of STATION_MEDICAL_PODS) {
      const entry = podsMap.get(pod.id) ?? {
        status: 'AVAILABLE' as MedicalPodStatus,
        occupantSessionId: '',
      };
      const powerInsufficient =
        pod.requiresReactorSupportLevel2 &&
        state.stationSystems.supportLevel < 2;
      const manuallyDisabled =
        this.manualOutOfServicePodIds.has(pod.id) ||
        this.invasionSystem.isMedicalPodSabotaged(pod.id);

      if (powerInsufficient || manuallyDisabled) {
        if (entry.occupantSessionId) {
          const prevOccupant = state.players.get(entry.occupantSessionId);
          if (
            prevOccupant &&
            prevOccupant.economy.activeMedicalPodId === pod.id
          ) {
            prevOccupant.economy.activeMedicalPodId = '';
          }
        }
        if (entry.status !== 'OUT_OF_SERVICE' || entry.occupantSessionId !== '') {
          podsMap.set(pod.id, {
            status: 'OUT_OF_SERVICE',
            occupantSessionId: '',
          });
          podsChanged = true;
        }
        continue;
      }

      if (entry.status === 'OUT_OF_SERVICE') {
        podsMap.set(pod.id, {
          status: 'AVAILABLE',
          occupantSessionId: '',
        });
        podsChanged = true;
        continue;
      }

      if (entry.status === 'OCCUPIED') {
        const occupant = state.players.get(entry.occupantSessionId);
        const occupantValid =
          Boolean(occupant) &&
          occupant!.connected &&
          !occupant!.isDefeated &&
          occupant!.controlMode === 'PILOT' &&
          isPointInsideInfirmaryRoom(occupant!.x, occupant!.y);

        if (!occupantValid) {
          if (
            occupant &&
            occupant.economy.activeMedicalPodId === pod.id
          ) {
            occupant.economy.activeMedicalPodId = '';
          }
          podsMap.set(pod.id, {
            status: 'AVAILABLE',
            occupantSessionId: '',
          });
          podsChanged = true;
        } else if (occupant!.economy.activeMedicalPodId !== pod.id) {
          occupant!.economy.activeMedicalPodId = pod.id;
        }
      }
    }

    if (podsChanged) {
      state.stationSystems.medicalPodsCsv =
        this.serializeMedicalPodsMap(podsMap);
    }

    const dtSec = deltaTimeMs / 1000;
    const supportBoost =
      state.stationSystems.supportLevel >= 3
        ? STATION_INFIRMARY_CONFIG.podSupportBoostHealHpPerSec
        : 0;

    state.players.forEach((player) => {
      if (
        !player.connected ||
        player.isDefeated ||
        player.controlMode !== 'PILOT'
      ) {
        if (player.economy.activeMedicalPodId) {
          this.releasePlayerMedicalPod(state, player.sessionId);
        }
        return;
      }

      const insideInfirmary = isPointInsideInfirmaryRoom(player.x, player.y);
      if (!insideInfirmary) {
        if (player.economy.activeMedicalPodId) {
          this.releasePlayerMedicalPod(state, player.sessionId);
        }
        return;
      }

      const rt = this.runtimeBySession.get(player.sessionId);
      if (
        rt &&
        Math.abs(rt.pilotHpPrecise - player.pilotCurrentHp) > 1.01
      ) {
        rt.pilotHpPrecise = player.pilotCurrentHp;
      }

      if (player.pilotCurrentHp >= player.pilotMaxHp) {
        if (rt) {
          rt.pilotHpPrecise = player.pilotMaxHp;
        }
        return;
      }

      const activePodId = player.economy.activeMedicalPodId as MedicalPodId | '';
      const podEntry = activePodId ? podsMap.get(activePodId) : undefined;
      const isOccupyingActivePod =
        Boolean(podEntry) &&
        podEntry!.status === 'OCCUPIED' &&
        podEntry!.occupantSessionId === player.sessionId;

      const healRatePerSec =
        STATION_INFIRMARY_CONFIG.roomPassiveHealHpPerSec +
        (isOccupyingActivePod
          ? STATION_INFIRMARY_CONFIG.podActiveHealHpPerSec + supportBoost
          : 0);

      const healDelta = healRatePerSec * dtSec;
      const baseHp = rt ? rt.pilotHpPrecise : player.pilotCurrentHp;
      const nextPrecise = Math.min(player.pilotMaxHp, baseHp + healDelta);
      if (rt) {
        rt.pilotHpPrecise = nextPrecise;
      }

      const prevIntHp = player.pilotCurrentHp;
      const nextIntHp = Math.min(player.pilotMaxHp, Math.round(nextPrecise));
      if (nextIntHp > prevIntHp) {
        player.pilotCurrentHp = nextIntHp;
        player.economy.totalHpRepaired += nextIntHp - prevIntHp;
        syncActiveHealthToHud(player);
      }
    });
  }

  public executeInfirmaryAction(
    state: ArenaRoomState,
    player: PlayerSchema,
    payload: InfirmaryActionPayload
  ): boolean {
    const ok = this.executeInfirmaryActionInternal(state, player, payload);
    if (ok) {
      this.missionProgressionSystem.onFacilityAction(
        state,
        player,
        'INFIRMARY',
        payload.action
      );
    }
    return ok;
  }

  private executeInfirmaryActionInternal(
    state: ArenaRoomState,
    player: PlayerSchema,
    payload: InfirmaryActionPayload
  ): boolean {
    if (!state.stationLayoutActive || player.isDefeated) {
      return false;
    }

    if (player.controlMode !== 'PILOT') {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message:
          'Debes desembarcar como piloto a pie para utilizar los servicios médicos de Enfermería.',
      });
      return false;
    }

    // Abandonar cápsula médica está permitido en cualquier momento sin bloqueo de distancia
    if (payload.action === 'LEAVE_POD') {
      const currentPodId = player.economy.activeMedicalPodId;
      if (!currentPodId) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: 'No te encuentras dentro de ninguna cápsula médica.',
        });
        return false;
      }
      this.releasePlayerMedicalPod(state, player.sessionId);
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: `Has salido de la cápsula médica ${currentPodId}.`,
      });
      return true;
    }

    // Usar un botiquín portátil del inventario personal del piloto
    if (payload.action === 'USE_MEDKIT') {
      if (player.economy.medkitsCount <= 0) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message:
            'No dispones de botiquines portátiles. Adquiere suministros en la Terminal de Enfermería.',
        });
        return false;
      }
      if (player.pilotCurrentHp >= player.pilotMaxHp) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: 'Tu salud personal de piloto ya está al 100%.',
        });
        return false;
      }

      player.economy.medkitsCount -= 1;
      const prevHp = player.pilotCurrentHp;
      const nextHp = Math.min(
        player.pilotMaxHp,
        prevHp + STATION_INFIRMARY_CONFIG.medkitHealAmountHp
      );
      const restored = nextHp - prevHp;
      player.pilotCurrentHp = nextHp;
      const rt = this.runtimeBySession.get(player.sessionId);
      if (rt) {
        rt.pilotHpPrecise = nextHp;
      }
      player.economy.repairsPerformedCount += 1;
      player.economy.totalHpRepaired += restored;
      syncActiveHealthToHud(player);

      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: `Botiquín aplicado: +${restored} HP restaurados (${player.pilotCurrentHp}/${player.pilotMaxHp} HP).`,
      });
      this.hooks.onCombatEvent({
        kind: 'STATION_USED',
        sessionId: player.sessionId,
        x: player.x,
        y: player.y,
        stationKind: 'REPAIR_STATION',
        radiusPx: 72,
        colorHex: '#34d399',
        label: `+${restored} HP BOTIQUÍN`,
      });
      return true;
    }

    // El resto de acciones de Enfermería requieren proximidad a INFIRMARY_CONSOLE
    if (!this.isPlayerNearStationTerminal(player, 'INFIRMARY_CONSOLE')) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message:
          'Acércate a la Terminal Clínica de Enfermería para gestionar cápsulas y suministros.',
      });
      return false;
    }

    const podsMap = this.parseMedicalPodsMap(
      state.stationSystems.medicalPodsCsv
    );

    if (payload.action === 'ENTER_POD') {
      const podSpec = STATION_MEDICAL_PODS.find((p) => p.id === payload.podId);
      if (!podSpec) {
        return false;
      }

      const podEntry = podsMap.get(podSpec.id) ?? {
        status: 'AVAILABLE' as MedicalPodStatus,
        occupantSessionId: '',
      };

      if (
        podEntry.status === 'OUT_OF_SERVICE' ||
        (podSpec.requiresReactorSupportLevel2 &&
          state.stationSystems.supportLevel < 2)
      ) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `La cápsula ${podSpec.code} está fuera de servicio (requiere Circuito de Soporte Nv. >= 2 o reactivación técnica).`,
        });
        return false;
      }

      if (
        podEntry.status === 'OCCUPIED' &&
        podEntry.occupantSessionId &&
        podEntry.occupantSessionId !== player.sessionId
      ) {
        const otherPlayer = state.players.get(podEntry.occupantSessionId);
        const occupantLabel = otherPlayer?.name ?? 'otro piloto';
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `La cápsula ${podSpec.code} ya está ocupada exclusivamente por ${occupantLabel}.`,
        });
        return false;
      }

      if (
        podEntry.status === 'OCCUPIED' &&
        podEntry.occupantSessionId === player.sessionId
      ) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: true,
          message: `Ya estás utilizando la cápsula ${podSpec.code}.`,
        });
        return true;
      }

      // Liberar cualquier cápsula previa que el mismo jugador estuviera ocupando
      for (const p of STATION_MEDICAL_PODS) {
        const existing = podsMap.get(p.id);
        if (existing && existing.occupantSessionId === player.sessionId) {
          podsMap.set(p.id, {
            status: 'AVAILABLE',
            occupantSessionId: '',
          });
        }
      }

      podsMap.set(podSpec.id, {
        status: 'OCCUPIED',
        occupantSessionId: player.sessionId,
      });
      state.stationSystems.medicalPodsCsv =
        this.serializeMedicalPodsMap(podsMap);

      player.economy.activeMedicalPodId = podSpec.id;
      player.x = podSpec.x;
      player.y = podSpec.y;
      player.vx = 0;
      player.vy = 0;

      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: `Has ingresado en ${podSpec.code} (${podSpec.name}). Regeneración biométrica activa.`,
      });
      this.hooks.onCombatEvent({
        kind: 'STATION_USED',
        sessionId: player.sessionId,
        x: podSpec.x,
        y: podSpec.y,
        stationKind: 'REPAIR_STATION',
        radiusPx: 84,
        colorHex: '#34d399',
        label: `${podSpec.code} ACTIVA`,
      });
      return true;
    }

    if (payload.action === 'SET_POD_SERVICE') {
      const podSpec = STATION_MEDICAL_PODS.find((p) => p.id === payload.podId);
      if (!podSpec || typeof payload.podInService !== 'boolean') {
        return false;
      }

      if (
        payload.podInService &&
        podSpec.requiresReactorSupportLevel2 &&
        state.stationSystems.supportLevel < 2
      ) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `No se puede habilitar ${podSpec.code} mientras el Circuito de Soporte del Reactor esté en Nivel 1.`,
        });
        return false;
      }

      const podEntry = podsMap.get(podSpec.id);
      if (
        !payload.podInService &&
        podEntry?.status === 'OCCUPIED' &&
        podEntry.occupantSessionId &&
        podEntry.occupantSessionId !== player.sessionId
      ) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `No se puede poner fuera de servicio ${podSpec.code} mientras está ocupada por otro piloto.`,
        });
        return false;
      }

      if (payload.podInService) {
        this.manualOutOfServicePodIds.delete(podSpec.id);
        podsMap.set(podSpec.id, {
          status: 'AVAILABLE',
          occupantSessionId: '',
        });
      } else {
        this.manualOutOfServicePodIds.add(podSpec.id);
        if (podEntry?.occupantSessionId === player.sessionId) {
          player.economy.activeMedicalPodId = '';
        }
        podsMap.set(podSpec.id, {
          status: 'OUT_OF_SERVICE',
          occupantSessionId: '',
        });
      }

      state.stationSystems.medicalPodsCsv =
        this.serializeMedicalPodsMap(podsMap);

      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: `${podSpec.code} configurada como ${payload.podInService ? 'DISPONIBLE' : 'FUERA DE SERVICIO'}.`,
      });
      return true;
    }

    if (payload.action === 'BUY_MEDKIT') {
      if (
        player.economy.medkitsCount >=
        STATION_INFIRMARY_CONFIG.maxPersonalMedkits
      ) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `Capacidad máxima de botiquines alcanzada (${STATION_INFIRMARY_CONFIG.maxPersonalMedkits}/${STATION_INFIRMARY_CONFIG.maxPersonalMedkits}).`,
        });
        return false;
      }

      const cost = STATION_INFIRMARY_CONFIG.medkitPurchaseCost;
      if (
        player.economy.parts < cost.parts ||
        player.economy.modules < cost.modules
      ) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `Recursos insuficientes para Botiquín Portátil (requiere ${cost.parts} Piezas y ${cost.modules} Módulo).`,
        });
        return false;
      }

      player.economy.parts -= cost.parts;
      player.economy.modules -= cost.modules;
      player.economy.totalPartsSpent += cost.parts;
      player.economy.totalModulesSpent += cost.modules;
      player.economy.medkitsCount += 1;

      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: `Botiquín Portátil adquirido (${player.economy.medkitsCount}/${STATION_INFIRMARY_CONFIG.maxPersonalMedkits} disponibles).`,
      });
      return true;
    }

    if (payload.action === 'APPLY_CLINICAL_SUPPLY') {
      if (player.pilotCurrentHp >= player.pilotMaxHp) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: 'La salud de tu piloto ya se encuentra al 100%.',
        });
        return false;
      }

      const cost = STATION_INFIRMARY_CONFIG.clinicalSupplyFullHealCost;
      if (
        player.economy.parts < cost.parts ||
        player.economy.modules < cost.modules
      ) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `Recursos insuficientes para Suministro Clínico Completo (requiere ${cost.parts} Piezas y ${cost.modules} Módulos).`,
        });
        return false;
      }

      player.economy.parts -= cost.parts;
      player.economy.modules -= cost.modules;
      player.economy.totalPartsSpent += cost.parts;
      player.economy.totalModulesSpent += cost.modules;

      const restored = player.pilotMaxHp - player.pilotCurrentHp;
      player.pilotCurrentHp = player.pilotMaxHp;
      const rt = this.runtimeBySession.get(player.sessionId);
      if (rt) {
        rt.pilotHpPrecise = player.pilotMaxHp;
      }
      player.economy.repairsPerformedCount += 1;
      player.economy.totalHpRepaired += restored;
      syncActiveHealthToHud(player);

      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: `Suministro Clínico Completo aplicado: salud del piloto restaurada al 100% (+${restored} HP).`,
      });
      this.hooks.onCombatEvent({
        kind: 'STATION_USED',
        sessionId: player.sessionId,
        x: STATION_TERMINALS.INFIRMARY_CONSOLE.x,
        y: STATION_TERMINALS.INFIRMARY_CONSOLE.y,
        stationKind: 'REPAIR_STATION',
        radiusPx: 96,
        colorHex: '#34d399',
        label: 'SALUD PILOTO 100%',
      });
      return true;
    }

    if (payload.action === 'SET_EMERGENCY_PROTOCOL') {
      if (!isValidMedicalEmergencyProtocolId(payload.emergencyProtocolId)) {
        return false;
      }
      const spec = MEDICAL_EMERGENCY_PROTOCOLS.find(
        (p) => p.id === payload.emergencyProtocolId
      );
      player.economy.emergencyProtocolId = payload.emergencyProtocolId;
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: `Protocolo de emergencia configurado en ${spec?.name ?? payload.emergencyProtocolId} (infraestructura preparada; respawn actual de naves sin cambios).`,
      });
      return true;
    }

    return false;
  }

  private parseSavedLoadoutProfiles(
    rawJson: string
  ): Partial<Record<PilotLoadoutProfileSlotId, PilotSavedLoadoutProfile>> {
    if (!rawJson) return {};
    try {
      const parsed = JSON.parse(rawJson);
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        return parsed as Partial<
          Record<PilotLoadoutProfileSlotId, PilotSavedLoadoutProfile>
        >;
      }
    } catch {
      // ignore malformed JSON
    }
    return {};
  }

  public executeArsenalAction(
    state: ArenaRoomState,
    player: PlayerSchema,
    payload: ArsenalActionPayload
  ): boolean {
    const ok = this.executeArsenalActionInternal(state, player, payload);
    if (ok) {
      this.missionProgressionSystem.onFacilityAction(
        state,
        player,
        'ARSENAL',
        payload.action
      );
    }
    return ok;
  }

  private executeArsenalActionInternal(
    state: ArenaRoomState,
    player: PlayerSchema,
    payload: ArsenalActionPayload
  ): boolean {
    if (!state.stationLayoutActive || player.isDefeated) {
      return false;
    }

    if (player.controlMode !== 'PILOT') {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message:
          'Debes desembarcar como piloto a pie para acceder a la Terminal del Arsenal.',
      });
      return false;
    }

    if (!this.isPlayerNearStationTerminal(player, 'ARSENAL_CONSOLE')) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message:
          'Acércate a la Terminal del Arsenal para configurar tu equipamiento personal.',
      });
      return false;
    }

    const unlockedSet = new Set<string>([
      ...DEFAULT_UNLOCKED_PILOT_EQUIPMENT_IDS,
      ...splitCsv(player.economy.unlockedPilotEquipmentCsv),
    ]);

    if (payload.action === 'UNLOCK_EQUIPMENT') {
      const itemSpec = findPilotEquipmentById(payload.itemId);
      if (!itemSpec) {
        return false;
      }

      if (unlockedSet.has(itemSpec.id)) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `El módulo personal ${itemSpec.name} ya está desbloqueado en tu inventario.`,
        });
        return false;
      }

      if (
        player.economy.parts < itemSpec.unlockCost.parts ||
        player.economy.modules < itemSpec.unlockCost.modules
      ) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `Recursos insuficientes para desbloquear ${itemSpec.name} (requiere ${itemSpec.unlockCost.parts} Piezas y ${itemSpec.unlockCost.modules} Módulos).`,
        });
        return false;
      }

      player.economy.parts -= itemSpec.unlockCost.parts;
      player.economy.modules -= itemSpec.unlockCost.modules;
      player.economy.totalPartsSpent += itemSpec.unlockCost.parts;
      player.economy.totalModulesSpent += itemSpec.unlockCost.modules;

      unlockedSet.add(itemSpec.id);
      player.economy.unlockedPilotEquipmentCsv = joinCsv(unlockedSet);

      if (itemSpec.category === 'WEAPON') {
        player.economy.equippedWeaponId = itemSpec.id;
        const firearmSpec = getPilotFirearmCombatSpecById(itemSpec.id);
        if (firearmSpec) {
          player.economy.pilotMagAmmo = firearmSpec.magazineCapacity;
          player.economy.pilotReloadRemainingMs = 0;
        }
      } else if (itemSpec.category === 'MELEE') {
        player.economy.equippedMeleeId = itemSpec.id;
      } else if (itemSpec.category === 'SHIELD') {
        player.economy.equippedShieldId = itemSpec.id;
      } else if (itemSpec.category === 'UTILITY') {
        player.economy.equippedUtilityId = itemSpec.id;
      }

      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: `${itemSpec.name} desbloqueado y equipado en tu perfil personal del piloto.`,
      });
      this.hooks.onCombatEvent({
        kind: 'STATION_USED',
        sessionId: player.sessionId,
        x: STATION_TERMINALS.ARSENAL_CONSOLE.x,
        y: STATION_TERMINALS.ARSENAL_CONSOLE.y,
        stationKind: 'SKILL_MACHINE',
        radiusPx: 92,
        colorHex: itemSpec.accentColorHex,
        label: `${itemSpec.code} EQUIPADO`,
      });
      return true;
    }

    if (payload.action === 'EQUIP_ITEM') {
      const itemSpec = findPilotEquipmentById(payload.itemId);
      if (!itemSpec) {
        return false;
      }

      if (!unlockedSet.has(itemSpec.id)) {
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: false,
          message: `Primero debes desbloquear ${itemSpec.name} con recursos antes de equiparlo.`,
        });
        return false;
      }

      if (itemSpec.category === 'WEAPON') {
        player.economy.equippedWeaponId = itemSpec.id;
        const firearmSpec = getPilotFirearmCombatSpecById(itemSpec.id);
        if (firearmSpec) {
          player.economy.pilotMagAmmo = firearmSpec.magazineCapacity;
          player.economy.pilotReloadRemainingMs = 0;
        }
      } else if (itemSpec.category === 'MELEE') {
        player.economy.equippedMeleeId = itemSpec.id;
      } else if (itemSpec.category === 'SHIELD') {
        player.economy.equippedShieldId = itemSpec.id;
      } else if (itemSpec.category === 'UTILITY') {
        player.economy.equippedUtilityId = itemSpec.id;
      }

      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: `${itemSpec.name} seleccionado en la categoría ${
          itemSpec.category === 'WEAPON'
            ? 'Ranura 1 (Armas de Fuego)'
            : itemSpec.category === 'MELEE'
              ? 'Ranura 2 (Cuerpo a Cuerpo)'
              : itemSpec.category === 'SHIELD'
                ? 'Escudos'
                : 'Utilidades'
        }.`,
      });
      return true;
    }

    if (payload.action === 'UNEQUIP_SLOT') {
      if (payload.category === 'WEAPON') {
        player.economy.equippedWeaponId = '';
        player.economy.pilotMagAmmo = 0;
        player.economy.pilotReloadRemainingMs = 0;
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: true,
          message: 'Ranura 1 (Arma de Fuego) vaciada. Combate sin armas activo para esta ranura.',
        });
        return true;
      }
      if (payload.category === 'MELEE') {
        player.economy.equippedMeleeId = '';
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: true,
          message: 'Ranura 2 (Arma Cuerpo a Cuerpo) vaciada. Combate sin armas activo para esta ranura.',
        });
        return true;
      }
      return false;
    }

    if (payload.action === 'REFILL_AMMO') {
      const ammoSpec =
        PILOT_AMMO_TYPES_CATALOG.find(
          (a) => a.id === player.economy.configuredAmmoType
        ) ?? PILOT_AMMO_TYPES_CATALOG[0];
      player.economy.configuredAmmoReserve = ammoSpec.maxReserveCount;
      const firearmSpec = getPilotFirearmCombatSpecById(
        player.economy.equippedWeaponId
      );
      if (firearmSpec) {
        player.economy.pilotMagAmmo = firearmSpec.magazineCapacity;
        player.economy.pilotReloadRemainingMs = 0;
      }
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: `Munición recargada al máximo en el Arsenal (${player.economy.pilotMagAmmo} en cargador + ${player.economy.configuredAmmoReserve} en reserva).`,
      });
      return true;
    }

    if (payload.action === 'CONFIGURE_AMMO') {
      if (!isValidPilotAmmoTypeId(payload.ammoType)) {
        return false;
      }
      const ammoSpec = PILOT_AMMO_TYPES_CATALOG.find(
        (a) => a.id === payload.ammoType
      );
      if (!ammoSpec) {
        return false;
      }
      const reserve =
        typeof payload.ammoReserve === 'number' &&
        Number.isFinite(payload.ammoReserve)
          ? Math.max(
              15,
              Math.min(ammoSpec.maxReserveCount, Math.round(payload.ammoReserve))
            )
          : ammoSpec.defaultReserveCount;

      player.economy.configuredAmmoType = ammoSpec.id;
      player.economy.configuredAmmoReserve = reserve;
      const firearmSpec = getPilotFirearmCombatSpecById(
        player.economy.equippedWeaponId
      );
      if (firearmSpec) {
        player.economy.pilotMagAmmo = firearmSpec.magazineCapacity;
        player.economy.pilotReloadRemainingMs = 0;
      }

      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: `Munición configurada: ${ammoSpec.name} (${reserve}/${ammoSpec.maxReserveCount} uds. en reserva).`,
      });
      return true;
    }

    if (payload.action === 'SAVE_PROFILE') {
      if (!isValidPilotLoadoutProfileSlotId(payload.profileSlotId)) {
        return false;
      }
      const slotMeta = PILOT_LOADOUT_PROFILE_SLOTS.find(
        (s) => s.id === payload.profileSlotId
      );
      const profiles = this.parseSavedLoadoutProfiles(
        player.economy.savedLoadoutProfilesJson
      );

      const weaponId: PilotWeaponId = isValidPilotWeaponId(
        player.economy.equippedWeaponId
      )
        ? player.economy.equippedWeaponId
        : 'PULSE_CARBINE';
      const meleeId: PilotMeleeId | undefined = isValidPilotMeleeId(
        player.economy.equippedMeleeId
      )
        ? player.economy.equippedMeleeId
        : undefined;
      const shieldId: PilotShieldId = isValidPilotShieldId(
        player.economy.equippedShieldId
      )
        ? player.economy.equippedShieldId
        : 'AEGIS_KINETIC_VEST';
      const utilityId: PilotUtilityId = isValidPilotUtilityId(
        player.economy.equippedUtilityId
      )
        ? player.economy.equippedUtilityId
        : 'TACTICAL_SCANNER';
      const ammoType: PilotAmmoTypeId = isValidPilotAmmoTypeId(
        player.economy.configuredAmmoType
      )
        ? player.economy.configuredAmmoType
        : 'STANDARD_CELL';

      profiles[payload.profileSlotId] = {
        slotId: payload.profileSlotId,
        label: slotMeta?.name ?? `Perfil ${payload.profileSlotId}`,
        weaponId,
        meleeId,
        shieldId,
        utilityId,
        ammoType,
        ammoReserve: player.economy.configuredAmmoReserve || 120,
      };

      player.economy.savedLoadoutProfilesJson = JSON.stringify(profiles);
      player.economy.activeLoadoutSlotId = payload.profileSlotId;

      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: `${slotMeta?.name ?? payload.profileSlotId} guardado con tu configuración personal actual (Ranura 1 + Ranura 2).`,
      });
      return true;
    }

    if (payload.action === 'LOAD_PROFILE') {
      if (!isValidPilotLoadoutProfileSlotId(payload.profileSlotId)) {
        return false;
      }
      const slotMeta = PILOT_LOADOUT_PROFILE_SLOTS.find(
        (s) => s.id === payload.profileSlotId
      );
      const profiles = this.parseSavedLoadoutProfiles(
        player.economy.savedLoadoutProfilesJson
      );
      const saved = profiles[payload.profileSlotId];

      if (!saved) {
        player.economy.activeLoadoutSlotId = payload.profileSlotId;
        this.hooks.onActionFeedback(player.sessionId, {
          scope: 'STATION',
          accepted: true,
          message: `Ranura ${slotMeta?.name ?? payload.profileSlotId} seleccionada (usa Guardar Perfil para registrar una combinación personalizada).`,
        });
        return true;
      }

      if (
        isValidPilotWeaponId(saved.weaponId) &&
        unlockedSet.has(saved.weaponId)
      ) {
        player.economy.equippedWeaponId = saved.weaponId;
        const firearmSpec = getPilotFirearmCombatSpecById(saved.weaponId);
        if (firearmSpec) {
          player.economy.pilotMagAmmo = firearmSpec.magazineCapacity;
          player.economy.pilotReloadRemainingMs = 0;
        }
      }
      if (
        saved.meleeId &&
        isValidPilotMeleeId(saved.meleeId) &&
        unlockedSet.has(saved.meleeId)
      ) {
        player.economy.equippedMeleeId = saved.meleeId;
      }
      if (
        isValidPilotShieldId(saved.shieldId) &&
        unlockedSet.has(saved.shieldId)
      ) {
        player.economy.equippedShieldId = saved.shieldId;
      }
      if (
        isValidPilotUtilityId(saved.utilityId) &&
        unlockedSet.has(saved.utilityId)
      ) {
        player.economy.equippedUtilityId = saved.utilityId;
      }
      if (isValidPilotAmmoTypeId(saved.ammoType)) {
        player.economy.configuredAmmoType = saved.ammoType;
      }
      if (
        typeof saved.ammoReserve === 'number' &&
        Number.isFinite(saved.ammoReserve)
      ) {
        player.economy.configuredAmmoReserve = Math.max(
          15,
          Math.min(180, Math.round(saved.ammoReserve))
        );
      }
      player.economy.activeLoadoutSlotId = payload.profileSlotId;

      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: `${saved.label} cargado en tu equipamiento personal del piloto.`,
      });
      return true;
    }

    return false;
  }

  // ==========================================================================
  // ETAPA 4.4 — LABORATORIO, COMUNICACIONES Y CENTRO DE OPERACIONES
  // ==========================================================================

  public unlockLabSampleForPlayer(
    player: PlayerSchema,
    sampleId: LabSampleId
  ): boolean {
    return this.stage44Systems.unlockSampleForPlayer(player, sampleId);
  }

  public executeLaboratoryAction(
    state: ArenaRoomState,
    player: PlayerSchema,
    payload: LaboratoryActionPayload
  ): boolean {
    const ok = this.stage44Systems.executeLaboratoryAction(
      state,
      player,
      payload
    );
    if (ok) {
      this.missionProgressionSystem.onFacilityAction(
        state,
        player,
        'LABORATORY',
        payload.action
      );
    }
    return ok;
  }

  public executeCommunicationsAction(
    state: ArenaRoomState,
    player: PlayerSchema,
    payload: CommunicationsActionPayload
  ): boolean {
    if (this.invasionSystem.isCommsBlackoutActive()) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message:
          'Interferencia activa en Comunicaciones: repara el sabotaje o espera la recuperación antes de escanear.',
      });
      return false;
    }
    const ok = this.stage44Systems.executeCommunicationsAction(
      state,
      player,
      payload
    );
    if (ok) {
      this.missionProgressionSystem.onFacilityAction(
        state,
        player,
        'COMMUNICATIONS',
        payload.action
      );
    }
    return ok;
  }

  public executeOperationsAction(
    state: ArenaRoomState,
    player: PlayerSchema,
    payload: OperationsActionPayload
  ): boolean {
    const ok = this.stage44Systems.executeOperationsAction(
      state,
      player,
      payload
    );
    if (ok) {
      this.missionProgressionSystem.onFacilityAction(
        state,
        player,
        'OPERATIONS',
        payload.action
      );
    }
    return ok;
  }

  public executeInvasionAction(
    state: ArenaRoomState,
    player: PlayerSchema,
    payload: InvasionActionPayload
  ): boolean {
    return this.invasionSystem.handleInvasionAction(state, player, payload);
  }

  public executeMissionProgressionAction(
    state: ArenaRoomState,
    player: PlayerSchema,
    payload: MissionProgressionActionPayload
  ): boolean {
    return this.missionProgressionSystem.executeAction(state, player, payload);
  }

  public executeCampaignAction(
    state: ArenaRoomState,
    player: PlayerSchema,
    payload: CampaignActionPayload
  ): boolean {
    return this.campaignSystem.handleCampaignAction(state, player, payload);
  }

  /**
   * Aplica daño autoritativo a un jugador separando:
   *  - Protección exterior (`STATION_HULL_RECT` + `SAFE_ZONE_CONFIG`) frente a futuras invasiones interiores (`INTERIOR_INVASION`).
   *  - Salud independiente de nave (`shipCurrentHp/shipMaxHp`) y piloto (`pilotCurrentHp/pilotMaxHp`).
   *  - Sincronización inmediata de `currentHp/maxHp` con la entidad activa para el HUD.
   */
  public applyDamageToPlayer(
    state: ArenaRoomState,
    player: PlayerSchema,
    rawDamage: number,
    sourceName: string,
    options?: {
      bypassSafeZone?: boolean;
      bypassParry?: boolean;
      damageOrigin?: 'EXTERIOR' | 'INTERIOR_INVASION' | 'SELF';
      attackOriginPos?: { x: number; y: number };
      attackerTargetId?: string;
    }
  ): boolean {
    if (
      player.isDefeated ||
      this.isPlayerInitiallyProtected(player.sessionId, state) ||
      rawDamage <= 0
    ) {
      return false;
    }

    const damageOrigin = options?.damageOrigin ?? 'EXTERIOR';
    const orbMods = this.survivalEngine?.getPlayerOrbModifiers(player.sessionId);
    if (orbMods?.invulnerable && damageOrigin !== 'SELF') {
      return false;
    }
    if (
      damageOrigin === 'EXTERIOR' &&
      !options?.bypassSafeZone &&
      isPlayerProtectedFromExteriorThreat(state, player)
    ) {
      return false;
    }

    const rt = this.runtimeBySession.get(player.sessionId);
    const isPilotMode = player.controlMode === 'PILOT';

    if (isPilotMode) {
      const outcome = this.pilotCombatSystem.applyAuthoritativeDamageToPilot(
        state,
        player,
        rawDamage,
        sourceName,
        options?.attackOriginPos,
        options?.attackerTargetId
      );
      if (rt) {
        rt.pilotHpPrecise = player.pilotCurrentHp;
      }
      return outcome.applied;
    }

    // En modo NAVE: Parry Perfecto [E], Blindaje Temporal y Escudo de Energía [ESPACIO]
    let effectiveDamage = rawDamage;
    if (!options?.bypassParry && player.parryStatus === 'WINDOW_ACTIVE') {
      player.parryStatus = 'PERFECT_TRIGGERED';
      player.parryWindowRemainingMs = 0;
      player.parryCooldownRemainingMs = PARRY_DEFAULT_CONFIG.cooldownMs;
      player.parryPerfectCount += 1;
      if (rt) {
        rt.parryBannerRemainingMs =
          PARRY_DEFAULT_CONFIG.perfectBannerDurationMs;
      }
      this.hooks.onPushEntitiesNear?.(
        state,
        player.x,
        player.y,
        PARRY_DEFAULT_CONFIG.shockwaveRadiusPx,
        PARRY_DEFAULT_CONFIG.shockwavePushForce,
        0,
        player
      );
      this.hooks.onCombatEvent({
        kind: 'PARRY_PERFECT',
        sessionId: player.sessionId,
        x: player.x,
        y: player.y,
        radiusPx: PARRY_DEFAULT_CONFIG.shockwaveRadiusPx,
      });
      return false;
    }

    const isMecaActive =
      this.mecaCombatSystem?.isPlayerMecaActive(player.sessionId) === true;
    const hadEnergyShieldActive =
      player.abilityStatus === 'ACTIVE' && player.abilityShieldCurrent > 0;

    if (
      !isMecaActive &&
      player.economy.activeTemporalDamageReductionPct > 0 &&
      !options?.bypassSafeZone
    ) {
      effectiveDamage = Math.max(
        1,
        Math.round(
          effectiveDamage *
            (1 - player.economy.activeTemporalDamageReductionPct / 100)
        )
      );
    }

    if (player.abilityShieldCurrent > 0 && !options?.bypassSafeZone) {
      const absorbed = Math.min(player.abilityShieldCurrent, effectiveDamage);
      player.abilityShieldCurrent -= absorbed;
      effectiveDamage -= absorbed;
      const shieldBroken = player.abilityShieldCurrent <= 0;
      if (shieldBroken && player.abilityStatus === 'ACTIVE') {
        const evo = getEvolutionDefinition(player.currentEvolutionId);
        const ability = evo.specialAbilities[0];
        if (ability?.kind === 'ENERGY_SHIELD') {
          player.abilityStatus = 'COOLDOWN';
          player.abilityActiveRemainingMs = 0;
          player.abilityCooldownRemainingMs = ability.cooldownMs;
        }
      }
      this.hooks.onCombatEvent({
        kind: 'SHIELD_ABSORB',
        sessionId: player.sessionId,
        x: player.x,
        y: player.y,
        amount: Math.round(absorbed),
        shieldBroken,
      });
      if (effectiveDamage <= 0) {
        return false;
      }
    }

    // MECA UNION Fase 6: mitigación autoritativa con tope global DR (0.55 base / 0.28 con Escudo [ESPACIO]) y escudo auxiliar
    if (isMecaActive && this.mecaCombatSystem && !options?.bypassSafeZone) {
      const mitigation = this.mecaCombatSystem.applyDefensiveMitigation({
        state,
        sessionId: player.sessionId,
        incomingDamage: effectiveDamage,
        isEnergyShieldActive: hadEnergyShieldActive,
        externalTemporalDr:
          (player.economy.activeTemporalDamageReductionPct || 0) / 100,
        currentTimeMs: rt?.mecaClockMs ?? 0,
      });
      if (mitigation.auxShieldAbsorbed > 0) {
        this.hooks.onCombatEvent({
          kind: 'SHIELD_ABSORB',
          sessionId: player.sessionId,
          x: player.x,
          y: player.y,
          amount: Math.round(mitigation.auxShieldAbsorbed),
          shieldBroken: mitigation.remainingAuxShield <= 0,
        });
      }
      if (mitigation.hpDamage <= 0) {
        return false;
      }
      effectiveDamage = mitigation.hpDamage;
    }

    const appliedDamage = Math.max(1, Math.round(effectiveDamage));
    player.shipCurrentHp = Math.max(0, player.shipCurrentHp - appliedDamage);
    if (rt) {
      rt.shipHpPrecise = player.shipCurrentHp;
    }
    syncActiveHealthToHud(player);
    player.lastDamageTaken = appliedDamage;
    player.lastDamageSourceName = sourceName;
    player.damageSeq += 1;

    this.survivalEngine?.notifyPlayerTookDamage(player.sessionId);

    this.hooks.onCombatEvent({
      kind: 'PLAYER_DAMAGED',
      sessionId: player.sessionId,
      x: player.x,
      y: player.y,
      amount: appliedDamage,
      label: sourceName,
    });

    if (player.shipCurrentHp <= 0) {
      this.survivalEngine?.clearPlayerTemporaryOrbs(state, player.sessionId);
      this.mecaCombatSystem?.onPlayerDefeated(state, player.sessionId);
      player.isDefeated = true;
      player.respawnRemainingMs = ONLINE_COOP_RULES.respawnDelayMs;
      player.vx = 0;
      player.vy = 0;
      player.weaponHeatOverheated = false;
      player.weaponHeatTemp = 0;
      player.weaponHeatStatus = 'COLD';
      player.effectiveSpeedMultiplier = 1;
      player.effectiveFireRateMultiplier = 1;
      player.economy.activeAuxSpeedMultiplier = 1;
      player.economy.activeTemporalDamageReductionPct = 0;
      player.abilityShieldCurrent = 0;
      if (rt) {
        rt.devastatorChargePending = false;
        rt.kineticBurstRemainingMs = 0;
        rt.kineticHitEntityIds.clear();
      }
      this.hooks.onCombatEvent({
        kind: 'PLAYER_DEFEATED',
        sessionId: player.sessionId,
        x: player.x,
        y: player.y,
        label: sourceName,
      });
    }

    return true;
  }

  /**
   * Refleja un proyectil enemigo cuando impacta a un jugador con Parry Perfecto [E] activo.
   * Convierte el proyectil en aliado (1.45x velocidad, 1.5x daño, estela dorada) y lanza onda de empuje.
   */
  public reflectEnemyProjectileWithParry(
    state: ArenaRoomState,
    player: PlayerSchema,
    proj: ProjectileSchema,
    rt: ServerProjectileRuntime
  ): void {
    const playerRt = this.runtimeBySession.get(player.sessionId);

    player.parryStatus = 'PERFECT_TRIGGERED';
    player.parryWindowRemainingMs = 0;
    player.parryCooldownRemainingMs = PARRY_DEFAULT_CONFIG.cooldownMs;
    player.parryPerfectCount += 1;
    if (playerRt) {
      playerRt.parryBannerRemainingMs = PARRY_DEFAULT_CONFIG.perfectBannerDurationMs;
    }

    const reflectedVx = -proj.vx * 1.45;
    const reflectedVy = -proj.vy * 1.45;
    const speed = Math.hypot(reflectedVx, reflectedVy) || 520;
    const nx = reflectedVx / speed;
    const ny = reflectedVy / speed;
    const evo = getEvolutionDefinition(player.currentEvolutionId);
    const pushOutDist = evo.hull.radius + rt.radius + 10;

    proj.x = Math.round((player.x + nx * pushOutDist) * 10) / 10;
    proj.y = Math.round((player.y + ny * pushOutDist) * 10) / 10;
    proj.vx = Math.round(reflectedVx * 10) / 10;
    proj.vy = Math.round(reflectedVy * 10) / 10;
    proj.faction = 'PLAYER';
    proj.ownerSessionId = player.sessionId;
    proj.colorHex = '#fef08a';

    rt.faction = 'PLAYER';
    rt.ownerSessionId = player.sessionId;
    rt.sourceName = player.name;
    rt.damage = Math.max(1, Math.round(rt.damage * 1.5));
    rt.remainingLifetimeMs = Math.max(rt.remainingLifetimeMs, 1200);
    rt.consumed = false;

    this.hooks.onPushEntitiesNear?.(
      state,
      player.x,
      player.y,
      PARRY_DEFAULT_CONFIG.shockwaveRadiusPx,
      PARRY_DEFAULT_CONFIG.shockwavePushForce,
      0,
      player
    );
    this.hooks.onCombatEvent({
      kind: 'PARRY_PERFECT',
      sessionId: player.sessionId,
      x: player.x,
      y: player.y,
      radiusPx: PARRY_DEFAULT_CONFIG.shockwaveRadiusPx,
    });
  }

  /**
   * Devuelve un proyectil enemigo cuando el jugador taimea bien el ataque de Corte Láser
   * de su nave dentro de la ventana activa (`SHIP_MELEE_CONFIG.deflectWindowMs`).
   */
  public deflectEnemyProjectileWithLaser(
    state: ArenaRoomState,
    player: PlayerSchema,
    proj: ProjectileSchema,
    rt: ServerProjectileRuntime,
    aimAngleRad: number
  ): void {
    const baseSpeed = Math.hypot(proj.vx, proj.vy) || 520;
    const boostedSpeed = baseSpeed * 1.35;
    const nx = Math.cos(aimAngleRad);
    const ny = Math.sin(aimAngleRad);
    const evo = getEvolutionDefinition(player.currentEvolutionId);
    const pushOutDist = Math.max(
      evo.hull.radius + rt.radius + 14,
      Math.hypot(proj.x - player.x, proj.y - player.y)
    );

    proj.x = Math.round((player.x + nx * pushOutDist) * 10) / 10;
    proj.y = Math.round((player.y + ny * pushOutDist) * 10) / 10;
    proj.vx = Math.round(nx * boostedSpeed * 10) / 10;
    proj.vy = Math.round(ny * boostedSpeed * 10) / 10;
    proj.faction = 'PLAYER';
    proj.ownerSessionId = player.sessionId;
    proj.colorHex = '#fef08a';

    rt.faction = 'PLAYER';
    rt.ownerSessionId = player.sessionId;
    rt.sourceName = `${player.name} (Láser)`;
    rt.damage = Math.max(1, Math.round(rt.damage * 1.45));
    rt.remainingLifetimeMs = Math.max(rt.remainingLifetimeMs, 1300);
    rt.consumed = false;

    player.parryPerfectCount += 1;
    const playerRt = this.runtimeBySession.get(player.sessionId);
    if (playerRt) {
      playerRt.parryBannerRemainingMs = 750;
    }

    this.hooks.onPushEntitiesNear?.(
      state,
      proj.x,
      proj.y,
      110,
      210,
      0,
      player
    );
    this.hooks.onCombatEvent({
      kind: 'PARRY_PERFECT',
      sessionId: player.sessionId,
      x: proj.x,
      y: proj.y,
      radiusPx: 118,
      colorHex: '#fef08a',
    });
  }

  /**
   * Aplica reparación pasiva gradual (+1.5 %/s de `shipMaxHp`) a una nave acoplada en bahía
   * usando el delta real del servidor y un acumulador de punto flotante sin pérdidas de redondeo.
   * Funciona incluso si el piloto camina por cualquier otra instalación de la estación.
   */
  public stepPassiveBayRepair(player: PlayerSchema, deltaMs: number): void {
    if (
      !player.isShipDocked ||
      player.isDefeated ||
      deltaMs <= 0 ||
      player.shipMaxHp <= 0
    ) {
      return;
    }

    const rt = this.runtimeBySession.get(player.sessionId);
    if (player.shipCurrentHp >= player.shipMaxHp) {
      if (rt) {
        rt.shipHpPrecise = player.shipMaxHp;
      }
      return;
    }

    let baseHp = player.shipCurrentHp;
    if (rt) {
      if (Math.abs(rt.shipHpPrecise - player.shipCurrentHp) >= 1) {
        rt.shipHpPrecise = player.shipCurrentHp;
      }
      baseHp = rt.shipHpPrecise;
    }

    const nextPreciseHp = computePassiveBayRepairHp(
      baseHp,
      player.shipMaxHp,
      deltaMs,
      PASSIVE_BAY_REPAIR_PERCENT_PER_SEC
    );

    if (rt) {
      rt.shipHpPrecise = nextPreciseHp;
    }

    const nextIntHp =
      nextPreciseHp >= player.shipMaxHp - 1e-6
        ? player.shipMaxHp
        : Math.min(player.shipMaxHp, Math.floor(nextPreciseHp + 1e-6));

    if (nextIntHp !== player.shipCurrentHp) {
      player.shipCurrentHp = nextIntHp;
      syncActiveHealthToHud(player);
    }
  }

  /**
   * Procesa todos los temporizadores por tick (20 Hz): reaparición, reparación pasiva en bahía,
   * disparo primario, enfriamiento térmico, Parry, Habilidad Especial y Ranuras Auxiliares [1]/[2].
   */
  public stepPlayerProgression(
    state: ArenaRoomState,
    player: PlayerSchema,
    deltaMs: number,
    isPrimaryFirePressed: boolean
  ): void {
    const rt = this.runtimeBySession.get(player.sessionId);
    if (!rt) return;

    const dtSec = deltaMs / 1000;
    rt.mecaClockMs += Math.max(0, deltaMs);

    // 0. Protección inicial autoritativa de 3s al entrar por primera vez en la partida Online
    if (rt.initialProtectionRemainingPreciseMs > 0) {
      rt.initialProtectionRemainingPreciseMs = Math.max(
        0,
        rt.initialProtectionRemainingPreciseMs - deltaMs
      );
      setInitialProtectionRemainingMs(
        state,
        player.sessionId,
        rt.initialProtectionRemainingPreciseMs
      );
    } else if (getInitialProtectionRemainingMs(state, player.sessionId) > 0) {
      setInitialProtectionRemainingMs(state, player.sessionId, 0);
    }
    const isInitiallyProtected = rt.initialProtectionRemainingPreciseMs > 0;
    if (isInitiallyProtected) {
      player.vx = 0;
      player.vy = 0;
    }

    // 1. Reaparición cooperativa automática (5s conservando nivel, XP, evolución, recursos y progreso de campaña)
    // En Supervivencia Online, si TODOS los jugadores de la sala han caído, se congela la reaparición individual
    // para que el reinicio global devuelva a todo el equipo simultáneamente a Oleada 1 · Nivel 1.
    if (player.isDefeated) {
      if (
        !state.stationLayoutActive &&
        this.survivalEngine?.isTeamWipeResetPending()
      ) {
        player.vx = 0;
        player.vy = 0;
        return;
      }
      if (player.respawnRemainingMs > deltaMs) {
        player.respawnRemainingMs = Math.max(
          0,
          Math.round(player.respawnRemainingMs - deltaMs)
        );
      } else {
        player.isDefeated = false;
        player.respawnRemainingMs = 0;
        // La reaparición tras morir NO otorga ni reinicia la protección inicial de entrada
        rt.initialProtectionRemainingPreciseMs = 0;
        setInitialProtectionRemainingMs(state, player.sessionId, 0);
        player.controlMode = 'SHIP';
        player.isShipDocked = false;
        player.shipCurrentHp = player.shipMaxHp;
        player.pilotCurrentHp = player.pilotMaxHp;
        if (player.economy) {
          player.economy.pilotIncapacitated = false;
          player.economy.pilotRecoveryRemainingMs = 0;
          player.economy.pilotIsBlocking = false;
          player.economy.pilotDodgeRemainingMs = 0;
          player.economy.pilotAnimState = 'IDLE';
        }
        rt.shipHpPrecise = player.shipCurrentHp;
        rt.pilotHpPrecise = player.pilotCurrentHp;
        syncActiveHealthToHud(player);
        const spawn = this.computeAuthoritativeRespawnPosition(state, player);
        player.x = spawn.x;
        player.y = spawn.y;
        player.shipX = spawn.x;
        player.shipY = spawn.y;
        player.hullRotation = spawn.initialAngle;
        player.aimAngle = spawn.initialAngle;
        player.shipRotation = spawn.initialAngle;
        player.vx = 0;
        player.vy = 0;
        this.mecaCombatSystem?.onPlayerRespawned(state, player, rt.mecaClockMs);
        this.hooks.onCombatEvent({
          kind: 'PLAYER_RESPAWNED',
          sessionId: player.sessionId,
          x: player.x,
          y: player.y,
        });
      }
      return;
    }

    // 1b. Reparación pasiva de la nave mientras está acoplada en bahía (+1.5 %/s)
    this.stepPassiveBayRepair(player, deltaMs);

    if (rt.fireCooldownRemainingMs > 0) {
      rt.fireCooldownRemainingMs = Math.max(
        0,
        rt.fireCooldownRemainingMs - deltaMs
      );
    }
    if (rt.contactDamageCooldownMs > 0) {
      rt.contactDamageCooldownMs = Math.max(
        0,
        rt.contactDamageCooldownMs - deltaMs
      );
    }
    if (rt.contactCooldownBySourceId.size > 0) {
      rt.contactCooldownBySourceId.forEach((remaining, sourceId) => {
        const next = remaining - deltaMs;
        if (next <= 0) {
          rt.contactCooldownBySourceId.delete(sourceId);
        } else {
          rt.contactCooldownBySourceId.set(sourceId, next);
        }
      });
    }

    this.recalculateActiveAuxBuffs(player);
    const evo = getEvolutionDefinition(player.currentEvolutionId);
    const thermal = resolveThermalConfigForEvolution(
      evo.branch,
      evo.requiredLevel
    );

    // 1c. MECA UNION Fase 6 — Sincronizar modificadores temporales (sin duplicar cosméticos) y regenerar escudo auxiliar
    const isMecaActive =
      !state.stationLayoutActive &&
      this.mecaCombatSystem?.isPlayerMecaActive(player.sessionId) === true;
    if (isMecaActive && this.mecaCombatSystem) {
      const orbMods = this.survivalEngine?.getPlayerOrbModifiers(player.sessionId);
      const loadout = this.loadoutBonusesBySession.get(player.sessionId);
      const cosmeticSpeed = loadout?.speedMultiplier ?? 1;
      const nonCosmeticAuxSpeed =
        cosmeticSpeed > 0
          ? (player.economy?.activeAuxSpeedMultiplier || 1) / cosmeticSpeed
          : 1;
      const temporalSpeed = Math.max(
        0.5,
        (player.effectiveSpeedMultiplier || 1) * nonCosmeticAuxSpeed
      );
      this.mecaCombatSystem.syncPlayerDynamicContext({
        state,
        player,
        cosmetics: this.getCosmeticModifiersForMeca(player.sessionId),
        temporal: {
          speedMultiplier: temporalSpeed,
          fireRateMultiplier:
            (player.effectiveFireRateMultiplier || 1) *
            (orbMods?.fireRateMultiplier ?? 1),
          damageMultiplier: orbMods?.damageMultiplier ?? 1,
          heatMultiplier: orbMods?.heatMultiplier ?? 1,
          energyShieldActive:
            player.abilityStatus === 'ACTIVE' && player.abilityShieldCurrent > 0,
        },
        grantMaxHpDeltaAsHeal: false,
      });
      this.mecaCombatSystem.stepAuxShieldRegen({
        state,
        player,
        deltaMs,
        currentTimeMs: rt.mecaClockMs,
      });
    }

    // 2. Disparo primario autoritativo (solo en modo SHIP, bloqueado en protección inicial / Zona Segura / casco estación / Árbol / sobrecalentado)
    let firedThisTick = false;
    const isMecaWeaponOverride =
      isMecaActive &&
      this.mecaCombatSystem?.isPlayerMecaWeaponOverrideActive(player.sessionId) ===
        true;

    if (
      player.controlMode === 'SHIP' &&
      isPrimaryFirePressed &&
      player.connected &&
      !player.combatBlocked &&
      !isInitiallyProtected &&
      !player.weaponHeatOverheated
    ) {
      if (!isPlayerProtectedFromExteriorThreat(state, player)) {
        if (isMecaWeaponOverride && this.mecaCombatSystem) {
          const activations = this.mecaCombatSystem.stepPrimaryMecaWeapons({
            player,
            isFirePressed: true,
            canFireThermally: !player.weaponHeatOverheated,
            currentTimeMs: rt.mecaClockMs,
          });
          if (activations.length > 0) {
            firedThisTick = true;
            this.executeMecaPrimaryActivations(
              state,
              player,
              evo,
              thermal,
              activations
            );
          }
        } else if (rt.fireCooldownRemainingMs <= 0) {
          firedThisTick = true;
          this.executePrimaryFire(state, player, evo, thermal, rt);
        }
      }
    }

    // 3. Enfriamiento continuo del arma y cálculo de estado térmico
    if (!firedThisTick && player.weaponHeatTemp > 0) {
      const mecaCoolingMult = isMecaActive
        ? this.mecaCombatSystem?.getPlayerCoolingMultiplier(player.sessionId) ?? 1
        : 1;
      const coolAmount = thermal.coolingRatePerSecond * mecaCoolingMult * dtSec;
      player.weaponHeatTemp = Math.max(
        0,
        Math.round((player.weaponHeatTemp - coolAmount) * 100) / 100
      );
      if (player.weaponHeatOverheated && player.weaponHeatTemp <= 0.01) {
        player.weaponHeatTemp = 0;
        player.weaponHeatOverheated = false;
      }
    }
    player.weaponHeatStatus = this.computeHeatStatus(
      player.weaponHeatTemp,
      player.weaponHeatOverheated,
      thermal.warmThreshold,
      thermal.criticalThreshold
    );

    // 4. Temporizador de Parry [E] (en modo SHIP; en modo PILOT lo gestiona pilotCombatSystem)
    if (player.controlMode !== 'PILOT') {
      if (player.parryStatus === 'WINDOW_ACTIVE') {
        if (player.parryWindowRemainingMs > deltaMs) {
          player.parryWindowRemainingMs = Math.round(
            player.parryWindowRemainingMs - deltaMs
          );
        } else {
          player.parryWindowRemainingMs = 0;
          player.parryStatus = 'COOLDOWN';
          player.parryCooldownRemainingMs = PARRY_DEFAULT_CONFIG.cooldownMs;
          this.hooks.onCombatEvent({
            kind: 'PARRY_FAILED',
            sessionId: player.sessionId,
            x: player.x,
            y: player.y,
            radiusPx: evo.hull.radius + 24,
          });
        }
      } else if (
        player.parryStatus === 'PERFECT_TRIGGERED' ||
        player.parryStatus === 'COOLDOWN'
      ) {
        if (rt.parryBannerRemainingMs > 0) {
          rt.parryBannerRemainingMs = Math.max(
            0,
            rt.parryBannerRemainingMs - deltaMs
          );
        }
        if (player.parryCooldownRemainingMs > deltaMs) {
          player.parryCooldownRemainingMs = Math.round(
            player.parryCooldownRemainingMs - deltaMs
          );
          if (
            player.parryStatus === 'PERFECT_TRIGGERED' &&
            rt.parryBannerRemainingMs <= 0
          ) {
            player.parryStatus = 'COOLDOWN';
          }
        } else {
          player.parryCooldownRemainingMs = 0;
          player.parryStatus = 'READY';
        }
      }
    }

    // 5. Temporizador de Habilidad Especial [ESPACIO]
    if (rt.kineticBurstRemainingMs > 0) {
      rt.kineticBurstRemainingMs = Math.max(
        0,
        rt.kineticBurstRemainingMs - deltaMs
      );
      if (rt.kineticBurstRemainingMs <= 0) {
        rt.kineticHitEntityIds.clear();
      }
    }

    const primaryAbility = evo.specialAbilities[0];
    if (primaryAbility) {
      if (player.abilityStatus === 'LOCKED') {
        player.abilityStatus = 'READY';
        player.abilityActiveRemainingMs = 0;
        player.abilityCooldownRemainingMs = 0;
      }
      if (player.abilityStatus === 'ACTIVE') {
        if (player.abilityActiveRemainingMs > deltaMs) {
          player.abilityActiveRemainingMs = Math.round(
            player.abilityActiveRemainingMs - deltaMs
          );
        } else {
          if (
            primaryAbility.kind === 'DEVASTATOR_CANNON' &&
            rt.devastatorChargePending
          ) {
            this.fireDevastatorProjectile(state, player, primaryAbility);
            rt.devastatorChargePending = false;
          }
          player.abilityActiveRemainingMs = 0;
          player.abilityStatus = 'COOLDOWN';
          player.abilityCooldownRemainingMs = primaryAbility.cooldownMs;
          player.effectiveSpeedMultiplier = 1;
          player.effectiveFireRateMultiplier = 1;
          player.abilityShieldCurrent = 0;
          rt.kineticBurstRemainingMs = 0;
          rt.kineticHitEntityIds.clear();
        }
      } else if (player.abilityStatus === 'COOLDOWN') {
        if (player.abilityCooldownRemainingMs > deltaMs) {
          player.abilityCooldownRemainingMs = Math.round(
            player.abilityCooldownRemainingMs - deltaMs
          );
        } else {
          player.abilityCooldownRemainingMs = 0;
          player.abilityStatus = 'READY';
        }
      }
    }

    // 6. Temporizadores de Habilidades Auxiliares [1] y [2]
    this.stepAuxSlot(player, rt.slot1, 'SLOT_1', deltaMs);
    this.stepAuxSlot(player, rt.slot2, 'SLOT_2', deltaMs);
  }

  public canTakeContactDamage(sessionId: string): boolean {
    const rt = this.runtimeBySession.get(sessionId);
    return Boolean(rt && rt.contactDamageCooldownMs <= 0);
  }

  public markContactDamageCooldown(sessionId: string, cooldownMs: number): void {
    const rt = this.runtimeBySession.get(sessionId);
    if (rt) {
      rt.contactDamageCooldownMs = cooldownMs;
    }
  }

  /**
   * Comprueba cooldown de daño por contacto independiente por fuente/bloque,
   * exactamente igual que `HealthSystem.tryApplyContactDamage` en Supervivencia.
   */
  public canTakeContactDamageFromSource(
    sessionId: string,
    sourceId: string
  ): boolean {
    const rt = this.runtimeBySession.get(sessionId);
    if (!rt) return false;
    return (rt.contactCooldownBySourceId.get(sourceId) ?? 0) <= 0;
  }

  public markContactDamageCooldownForSource(
    sessionId: string,
    sourceId: string,
    cooldownMs: number
  ): void {
    const rt = this.runtimeBySession.get(sessionId);
    if (rt && cooldownMs > 0) {
      rt.contactCooldownBySourceId.set(sourceId, cooldownMs);
    }
  }

  /**
   * Aplica daño por contacto de bloques sólidos interiores de Aegis-Hex tras haber resuelto
   * incondicionalmente la colisión física. Respeta cooldown por bloque (nunca daño infinito por frame)
   * y jamás interrumpe la separación física cuando el cooldown está activo.
   */
  public applySolidBlockContactDamage(
    state: ArenaRoomState,
    player: PlayerSchema,
    hitSolidBlockIds: readonly string[]
  ): boolean {
    if (
      !hitSolidBlockIds ||
      hitSolidBlockIds.length === 0 ||
      player.isDefeated ||
      this.isPlayerInitiallyProtected(player.sessionId, state)
    ) {
      return false;
    }

    let appliedAny = false;
    for (let i = 0; i < hitSolidBlockIds.length; i += 1) {
      const blockId = hitSolidBlockIds[i];
      const block = getStationSolidBlockById(blockId);
      if (!block || block.contactDamage <= 0) continue;
      if (!this.canTakeContactDamageFromSource(player.sessionId, block.id)) {
        continue;
      }

      const applied = this.applyDamageToPlayer(
        state,
        player,
        block.contactDamage,
        block.label,
        {
          damageOrigin: 'INTERIOR_INVASION',
          bypassSafeZone: true,
          bypassParry: true,
        }
      );
      if (applied) {
        this.markContactDamageCooldownForSource(
          player.sessionId,
          block.id,
          block.contactCooldownMs
        );
        appliedAny = true;
      }
    }
    return appliedAny;
  }

  private stepAuxSlot(
    player: PlayerSchema,
    slotRt: PlayerAuxSlotRuntime,
    slotKey: AuxiliarySkillSlotKey,
    deltaMs: number
  ): void {
    const status =
      slotKey === 'SLOT_1' ? player.economy.slot1Status : player.economy.slot2Status;
    const skillId =
      slotKey === 'SLOT_1' ? player.economy.slot1SkillId : player.economy.slot2SkillId;

    if (status === 'ACTIVE') {
      const remaining =
        slotKey === 'SLOT_1'
          ? player.economy.slot1ActiveRemainingMs
          : player.economy.slot2ActiveRemainingMs;

      // Curación periódica del Campo Regenerativo
      if (slotRt.healRemainingTotal > 0) {
        slotRt.healTickAccumulatorMs += deltaMs;
        if (slotRt.healTickAccumulatorMs >= 500) {
          slotRt.healTickAccumulatorMs -= 500;
          const pulseHeal = Math.min(
            slotRt.healRemainingTotal,
            Math.max(2, Math.ceil(slotRt.healRemainingTotal / Math.max(1, Math.ceil(remaining / 500))))
          );
          slotRt.healRemainingTotal = Math.max(
            0,
            slotRt.healRemainingTotal - pulseHeal
          );
          player.shipCurrentHp = Math.min(
            player.shipMaxHp,
            player.shipCurrentHp + pulseHeal
          );
          const healRt = this.runtimeBySession.get(player.sessionId);
          if (healRt) {
            healRt.shipHpPrecise = player.shipCurrentHp;
          }
          syncActiveHealthToHud(player);
        }
      }

      if (remaining > deltaMs) {
        const nextRem = Math.round(remaining - deltaMs);
        if (slotKey === 'SLOT_1') player.economy.slot1ActiveRemainingMs = nextRem;
        else player.economy.slot2ActiveRemainingMs = nextRem;
      } else {
        if (slotRt.healRemainingTotal > 0) {
          player.shipCurrentHp = Math.min(
            player.shipMaxHp,
            player.shipCurrentHp + slotRt.healRemainingTotal
          );
          const healRt = this.runtimeBySession.get(player.sessionId);
          if (healRt) {
            healRt.shipHpPrecise = player.shipCurrentHp;
          }
          syncActiveHealthToHud(player);
          slotRt.healRemainingTotal = 0;
        }
        const skill = skillId ? findAuxiliarySkillById(skillId) : undefined;
        const cd = skill?.cooldownMs ?? slotRt.cooldownDurationMs ?? 10000;
        if (slotKey === 'SLOT_1') {
          player.economy.slot1ActiveRemainingMs = 0;
          player.economy.slot1Status = 'COOLDOWN';
          player.economy.slot1CooldownRemainingMs = cd;
        } else {
          player.economy.slot2ActiveRemainingMs = 0;
          player.economy.slot2Status = 'COOLDOWN';
          player.economy.slot2CooldownRemainingMs = cd;
        }
        this.recalculateActiveAuxBuffs(player);
      }
    } else if (status === 'COOLDOWN') {
      const remaining =
        slotKey === 'SLOT_1'
          ? player.economy.slot1CooldownRemainingMs
          : player.economy.slot2CooldownRemainingMs;
      if (remaining > deltaMs) {
        const nextRem = Math.round(remaining - deltaMs);
        if (slotKey === 'SLOT_1') player.economy.slot1CooldownRemainingMs = nextRem;
        else player.economy.slot2CooldownRemainingMs = nextRem;
      } else {
        if (slotKey === 'SLOT_1') {
          player.economy.slot1CooldownRemainingMs = 0;
          player.economy.slot1Status = player.economy.slot1SkillId ? 'READY' : 'EMPTY';
        } else {
          player.economy.slot2CooldownRemainingMs = 0;
          player.economy.slot2Status = !player.economy.isSlot2Unlocked
            ? 'LOCKED'
            : player.economy.slot2SkillId
              ? 'READY'
              : 'EMPTY';
        }
      }
    }
  }

  private recalculateActiveAuxBuffs(player: PlayerSchema): void {
    const branch = getPlayerEvolutionBranch(player);
    let speedMult = 1;
    let dmgRedPct = 0;

    const activeSlots: Array<{ status: string; skillId: string }> = [
      { status: player.economy.slot1Status, skillId: player.economy.slot1SkillId },
      { status: player.economy.slot2Status, skillId: player.economy.slot2SkillId },
    ];

    for (const s of activeSlots) {
      if (s.status !== 'ACTIVE' || !s.skillId) continue;
      const skill = findAuxiliarySkillById(s.skillId);
      if (!skill) continue;
      if (skill.kind === 'KINETIC_PULSE') {
        speedMult = Math.max(
          speedMult,
          skill.branchScaling.speedMultiplierByBranch?.[branch] ?? 1.35
        );
      } else if (skill.kind === 'TEMPORAL_ARMOR') {
        dmgRedPct = Math.max(
          dmgRedPct,
          Math.round(
            (skill.branchScaling.damageReductionByBranch?.[branch] ?? 0.45) * 100
          )
        );
      }
    }

    const orbMods = this.survivalEngine?.getPlayerOrbModifiers(player.sessionId);
    const loadout = this.loadoutBonusesBySession.get(player.sessionId);
    const combinedSpeed =
      speedMult *
      (orbMods?.speedMultiplier ?? 1) *
      (loadout?.speedMultiplier ?? 1);
    player.economy.activeAuxSpeedMultiplier = Math.max(
      0.55,
      Math.min(1.85, Math.round(combinedSpeed * 1000) / 1000)
    );
    player.economy.activeTemporalDamageReductionPct = dmgRedPct;
  }

  private executePrimaryFire(
    state: ArenaRoomState,
    player: PlayerSchema,
    evo: EvolutionDefinitionSpec,
    thermal: ReturnType<typeof resolveThermalConfigForEvolution>,
    rt: PlayerCombatRuntime
  ): void {
    const orbMods = this.survivalEngine?.getPlayerOrbModifiers(player.sessionId);
    const loadout = this.loadoutBonusesBySession.get(player.sessionId);
    const mounts = evo.weaponLoadout.mounts;
    const baseCooldown = mounts[0]?.cooldownMs ?? 290;
    const fireRateMult = Math.max(
      0.45,
      (player.effectiveFireRateMultiplier || 1) *
        (orbMods?.fireRateMultiplier ?? 1) *
        (loadout?.fireRateMultiplier ?? 1)
    );
    rt.fireCooldownRemainingMs = Math.max(85, Math.round(baseCooldown / fireRateMult));

    const projSpec = evo.weaponLoadout.projectileSpec;
    const cosA = Math.cos(player.aimAngle);
    const sinA = Math.sin(player.aimAngle);
    const damageMult =
      (orbMods?.damageMultiplier ?? 1) * (loadout?.damageMultiplier ?? 1);
    const scaledDamage = Math.max(1, Math.round(projSpec.damage * damageMult));
    const scaledSplashDamage = projSpec.splashDamage
      ? Math.max(1, Math.round(projSpec.splashDamage * damageMult))
      : 0;
    const scaledSpeed = Math.round(
      projSpec.speed * (loadout?.projectileSpeedMultiplier ?? 1)
    );
    const scaledRadius = Math.min(
      26,
      Math.round(projSpec.radius * (orbMods?.projectileRadiusMultiplier ?? 1) * 10) /
        10
    );
    const projColorHex =
      (orbMods?.projectileRadiusMultiplier ?? 1) > 1.05
        ? '#34d399'
        : loadout && loadout.trailId !== 'TRAIL_DEFAULT'
          ? loadout.trailColorHex
          : colorNumToHex(projSpec.strokeColor);

    for (const mount of mounts) {
      const muzzleLocalX = mount.offsetX + mount.length * 0.75;
      const muzzleLocalY = mount.offsetY;
      const spawnX = player.x + muzzleLocalX * cosA - muzzleLocalY * sinA;
      const spawnY = player.y + muzzleLocalX * sinA + muzzleLocalY * cosA;
      const shotAngle = player.aimAngle + mount.angleOffsetRad;

      this.spawnPlayerProjectile(
        state,
        player,
        spawnX,
        spawnY,
        shotAngle,
        scaledSpeed,
        scaledRadius,
        scaledDamage,
        projSpec.lifetimeMs,
        projColorHex,
        false,
        projSpec.explosionRadius ?? 0,
        scaledSplashDamage,
        projSpec.shape,
        projSpec.trailLength
      );
    }

    player.shotsFiredCount += 1;

    // 1 acción de disparo = 1 suma de calor (0 con Orbe de Enfriamiento)
    const heatFactor =
      (orbMods?.heatMultiplier ?? 1) * (loadout?.heatMultiplier ?? 1);
    const nextTemp = Math.min(
      thermal.maxTemperature,
      Math.round((player.weaponHeatTemp + thermal.heatPerShotAction * heatFactor) * 100) / 100
    );
    player.weaponHeatTemp = nextTemp;

    this.hooks.onCombatEvent({
      kind: 'SHOT_FIRED',
      sessionId: player.sessionId,
      x: player.x,
      y: player.y,
      angleRad: player.aimAngle,
      branch: evo.branch,
      colorHex: projColorHex,
    });

    if (nextTemp >= thermal.maxTemperature) {
      player.weaponHeatOverheated = true;
      player.weaponHeatOverheatCount += 1;
      player.weaponHeatStatus = 'OVERHEATED';
      this.applyDamageToPlayer(
        state,
        player,
        thermal.overheatSelfDamage,
        'Sobrecarga Térmica',
        { bypassSafeZone: true, bypassParry: true, damageOrigin: 'SELF' }
      );
      this.hooks.onCombatEvent({
        kind: 'OVERHEAT_EXPLOSION',
        sessionId: player.sessionId,
        x: player.x + Math.cos(player.aimAngle) * (evo.hull.radius + 14),
        y: player.y + Math.sin(player.aimAngle) * (evo.hull.radius + 14),
        amount: thermal.overheatSelfDamage,
        radiusPx: 68,
      });
    }
  }

  /**
   * MECA UNION Fase 6 — Ejecuta activaciones autoritativas de cañones MECA:
   * - Respeta el daño exacto por proyectil (con acumulador fraccionario 1_000_000 y tope 106 %).
   * - Suma `heatPerFireEvent` UNA SOLA VEZ por activación de arma (sin multiplicar por proyectiles).
   */
  private executeMecaPrimaryActivations(
    state: ArenaRoomState,
    player: PlayerSchema,
    evo: EvolutionDefinitionSpec,
    thermal: ReturnType<typeof resolveThermalConfigForEvolution>,
    activations: readonly import('./ServerMecaCombatSystem').ServerMecaWeaponActivation[]
  ): void {
    const loadout = this.loadoutBonusesBySession.get(player.sessionId);
    const orbMods = this.survivalEngine?.getPlayerOrbModifiers(player.sessionId);

    for (const activation of activations) {
      if (player.weaponHeatOverheated || player.isDefeated) break;

      let shotColorHex = '#38bdf8';
      for (const proj of activation.projectiles) {
        const spec = proj.projectileSpec;
        const colorHex =
          (orbMods?.projectileRadiusMultiplier ?? 1) > 1.05
            ? '#34d399'
            : loadout && loadout.trailId !== 'TRAIL_DEFAULT'
              ? loadout.trailColorHex
              : colorNumToHex(spec.strokeColor);
        shotColorHex = colorHex;
        const splashDamage = spec.splashDamage
          ? Math.max(0, Math.round(spec.splashDamage))
          : 0;
        this.spawnPlayerProjectile(
          state,
          player,
          proj.muzzlePosition.x,
          proj.muzzlePosition.y,
          proj.directionAngleRad,
          spec.speed,
          spec.radius,
          proj.damage,
          spec.lifetimeMs,
          colorHex,
          false,
          spec.explosionRadius ?? 0,
          splashDamage,
          spec.shape,
          spec.trailLength
        );
      }

      player.shotsFiredCount += 1;

      // Calor único por activación del arma (ya incluye modificadores cosméticos/orbes en MecaStatResolver)
      const nextTemp = Math.min(
        thermal.maxTemperature,
        Math.round((player.weaponHeatTemp + activation.heatPerFireEvent) * 100) /
          100
      );
      player.weaponHeatTemp = nextTemp;

      this.hooks.onCombatEvent({
        kind: 'SHOT_FIRED',
        sessionId: player.sessionId,
        x: activation.muzzlePosition.x,
        y: activation.muzzlePosition.y,
        angleRad: player.aimAngle,
        branch: evo.branch,
        colorHex: shotColorHex,
        mecaComponentId: activation.componentId,
      });

      if (nextTemp >= thermal.maxTemperature) {
        player.weaponHeatOverheated = true;
        player.weaponHeatOverheatCount += 1;
        player.weaponHeatStatus = 'OVERHEATED';
        this.applyDamageToPlayer(
          state,
          player,
          thermal.overheatSelfDamage,
          'Sobrecarga Térmica',
          { bypassSafeZone: true, bypassParry: true, damageOrigin: 'SELF' }
        );
        this.hooks.onCombatEvent({
          kind: 'OVERHEAT_EXPLOSION',
          sessionId: player.sessionId,
          x: player.x + Math.cos(player.aimAngle) * (evo.hull.radius + 14),
          y: player.y + Math.sin(player.aimAngle) * (evo.hull.radius + 14),
          amount: thermal.overheatSelfDamage,
          radiusPx: 68,
        });
        break;
      }
    }
  }

  private fireDevastatorProjectile(
    state: ArenaRoomState,
    player: PlayerSchema,
    ability: EvolutionDefinitionSpec['specialAbilities'][number]
  ): void {
    const spec = ability.projectileSpec;
    if (!spec) return;

    const spawnX = player.x + Math.cos(player.aimAngle) * 34;
    const spawnY = player.y + Math.sin(player.aimAngle) * 34;
    this.spawnPlayerProjectile(
      state,
      player,
      spawnX,
      spawnY,
      player.aimAngle,
      spec.speed,
      spec.radius,
      spec.damage,
      spec.lifetimeMs,
      colorNumToHex(spec.strokeColor),
      true,
      spec.explosionRadius ?? 120,
      spec.splashDamage ?? Math.round(spec.damage * 0.6),
      spec.shape,
      spec.trailLength
    );
    this.hooks.onCombatEvent({
      kind: 'DEVASTATOR_BLAST',
      sessionId: player.sessionId,
      x: spawnX,
      y: spawnY,
      angleRad: player.aimAngle,
      radiusPx: spec.explosionRadius ?? 120,
    });
  }

  /**
   * Crea un proyectil enemigo autoritativo sincronizado con todos los clientes conectados.
   */
  public spawnEnemyProjectile(
    state: ArenaRoomState,
    enemyId: string,
    archetype: EnemyArchetypeConfigSpec,
    x: number,
    y: number,
    angleRad: number,
    damageMultiplier = 1
  ): string | null {
    // Tope amplio de proyectiles totales para proteger ancho de banda sin bloquear disparos enemigos
    if (this.projectileRuntime.size >= 220) {
      return null;
    }

    const spec = archetype.weapon.projectileSpec;
    this.projectileCounter += 1;
    const id = `eproj-${this.projectileCounter}`;
    const vx = Math.cos(angleRad) * spec.speed;
    const vy = Math.sin(angleRad) * spec.speed;
    const dmgScale = Math.max(0.5, damageMultiplier);

    const schemaProj = new ProjectileSchema();
    schemaProj.id = id;
    schemaProj.ownerSessionId = enemyId;
    schemaProj.faction = 'ENEMY';
    schemaProj.x = Math.round(x * 10) / 10;
    schemaProj.y = Math.round(y * 10) / 10;
    schemaProj.vx = Math.round(vx * 10) / 10;
    schemaProj.vy = Math.round(vy * 10) / 10;
    schemaProj.radius = Math.max(3, Math.min(30, Math.round(spec.radius)));
    schemaProj.colorHex = colorNumToHex(spec.primaryColor);
    schemaProj.shape = spec.shape;
    schemaProj.trailLength = Math.max(8, Math.min(255, Math.round(spec.trailLength)));
    schemaProj.isDevastator = false;

    state.projectiles.set(id, schemaProj);
    this.projectileRuntime.set(id, {
      id,
      faction: 'ENEMY',
      ownerSessionId: enemyId,
      sourceName: archetype.displayName,
      damage: Math.max(1, Math.round(spec.damage * dmgScale)),
      radius: spec.radius,
      explosionRadius: spec.explosionRadius ?? 0,
      splashDamage: spec.splashDamage
        ? Math.max(1, Math.round(spec.splashDamage * dmgScale))
        : 0,
      remainingLifetimeMs: spec.lifetimeMs,
      consumed: false,
    });
    return id;
  }

  private spawnPlayerProjectile(
    state: ArenaRoomState,
    player: PlayerSchema,
    x: number,
    y: number,
    angleRad: number,
    speed: number,
    radius: number,
    damage: number,
    lifetimeMs: number,
    colorHex: string,
    isDevastator: boolean,
    explosionRadius: number,
    splashDamage: number,
    shape: ProjectileShapeType = 'CIRCLE',
    trailLength: number = 16
  ): void {
    // Limitar proyectiles simultáneos por sala para proteger ancho de banda
    if (this.projectileRuntime.size >= 160) {
      return;
    }

    this.projectileCounter += 1;
    const id = `proj-${this.projectileCounter}`;
    const vx = Math.cos(angleRad) * speed;
    const vy = Math.sin(angleRad) * speed;

    const schemaProj = new ProjectileSchema();
    schemaProj.id = id;
    schemaProj.ownerSessionId = player.sessionId;
    schemaProj.faction = 'PLAYER';
    schemaProj.x = Math.round(x * 10) / 10;
    schemaProj.y = Math.round(y * 10) / 10;
    schemaProj.vx = Math.round(vx * 10) / 10;
    schemaProj.vy = Math.round(vy * 10) / 10;
    schemaProj.radius = Math.max(3, Math.min(30, Math.round(radius)));
    schemaProj.colorHex = colorHex;
    schemaProj.shape = shape;
    schemaProj.trailLength = Math.max(8, Math.min(255, Math.round(trailLength)));
    schemaProj.isDevastator = isDevastator;

    state.projectiles.set(id, schemaProj);
    this.projectileRuntime.set(id, {
      id,
      faction: 'PLAYER',
      ownerSessionId: player.sessionId,
      sourceName: player.name,
      damage,
      radius,
      explosionRadius,
      splashDamage,
      remainingLifetimeMs: lifetimeMs,
      consumed: false,
    });
  }

  private computeHeatStatus(
    temp: number,
    isOverheated: boolean,
    warmThreshold: number,
    criticalThreshold: number
  ): 'COLD' | 'WARM' | 'CRITICAL' | 'OVERHEATED' {
    if (isOverheated) return 'OVERHEATED';
    if (temp >= criticalThreshold) return 'CRITICAL';
    if (temp >= warmThreshold) return 'WARM';
    return 'COLD';
  }
}
