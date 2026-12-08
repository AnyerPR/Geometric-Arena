import {
  AUXILIARY_SKILL_CATALOG,
  ENEMY_RESOURCE_REWARDS,
  findAuxiliarySkillById,
  POLYGON_RESOURCE_REWARDS,
  REPAIR_STATION_OPTIONS_CONFIG,
  SAFE_ZONE_STATIONS_CONFIG,
} from '../../shared/config/EconomyConfig';
import { ENEMY_ARCHETYPES } from '../../shared/config/EnemyConfig';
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
  getHangarBayByIndex,
  getShipCalibrationProfileById,
  HANGAR_BAYS,
  isValidReactorCircuitId,
  isValidReactorCircuitLevel,
  isValidSecurityAlarmLevel,
  isValidSecurityCameraId,
  isValidSecurityTurretId,
  isValidShipCalibrationProfileId,
  PASSIVE_BAY_REPAIR_PERCENT_PER_SEC,
  PILOT_BASE_MAX_HP,
  REACTOR_CIRCUITS,
  STATION_INTERIOR_DOORS,
  STATION_INTERIOR_TURRETS,
  STATION_QUICK_REPAIR_OPTIONS_CONFIG,
  STATION_REACTOR_CONFIG,
  STATION_SECURITY_CAMERAS,
  STATION_SECURITY_CONFIG,
  STATION_TERMINALS,
  type ReactorCircuitId,
  type ReactorCircuitLevel,
  type SecurityAlarmLevel,
  type SecurityCameraId,
  type SecurityDoorControlMode,
  type SecurityEventLogEntry,
  type SecurityTurretId,
  type SecurityTurretState,
  type ShipCalibrationProfileId,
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
  ONLINE_COOP_RULES,
  type EvolutionResultPayload,
  type OnlineActionFeedbackPayload,
  type OnlineCombatEventInput,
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
  type PlayerSchema,
  ProjectileSchema,
} from '../schema/ArenaRoomState';
import {
  computeHangarBaySpawnPosition,
  computeSafeZoneSpawnPosition,
} from './ServerPlayerSimulation';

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
  devastatorChargePending: boolean;
  parryBannerRemainingMs: number;
  lastKilledEnemyArchetype: EnemyArchetypeId | null;
  sameArchetypeKillStreak: number;
  shipHpPrecise: number;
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

  constructor(hooks: ServerProgressionHooks) {
    this.hooks = hooks;
  }

  public registerPlayer(player: PlayerSchema): void {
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
    syncActiveHealthToHud(player);

    this.runtimeBySession.set(player.sessionId, {
      fireCooldownRemainingMs: 0,
      contactDamageCooldownMs: 0,
      devastatorChargePending: false,
      parryBannerRemainingMs: 0,
      lastKilledEnemyArchetype: null,
      sameArchetypeKillStreak: 0,
      shipHpPrecise: player.shipCurrentHp,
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

  public removePlayer(sessionId: string, state?: ArenaRoomState): void {
    this.runtimeBySession.delete(sessionId);
    if (state) {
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
    this.projectileCounter = 0;
  }

  public getProjectileRuntime(id: string): ServerProjectileRuntime | undefined {
    return this.projectileRuntime.get(id);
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
  }

  public awardEnemyDefeat(
    player: PlayerSchema,
    archetypeId: EnemyArchetypeId
  ): void {
    const spec =
      ENEMY_ARCHETYPES[archetypeId] ?? ENEMY_ARCHETYPES.SENTINEL_SCOUT;
    const reward = ENEMY_RESOURCE_REWARDS[archetypeId];
    player.enemiesDefeated += 1;
    this.grantXp(player, spec.xpReward);
    if (reward) {
      this.grantResources(
        player,
        reward.modules,
        reward.parts,
        spec.displayName
      );
    }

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
    evolutionId: string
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

    // Escalar vida máxima de la nave sumando la diferencia positiva (igual que offline)
    const hpDelta = Math.max(0, targetDef.maxHealth - prevShipMaxHp);
    player.shipMaxHp = targetDef.maxHealth;
    player.shipCurrentHp = Math.min(
      player.shipMaxHp,
      (player.shipCurrentHp || player.currentHp) + hpDelta
    );
    const evoRt = this.runtimeBySession.get(player.sessionId);
    if (evoRt) {
      evoRt.shipHpPrecise = player.shipCurrentHp;
    }
    syncActiveHealthToHud(player);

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
    player: PlayerSchema
  ): void {
    const rt = this.runtimeBySession.get(player.sessionId);
    if (!rt) return;

    if (
      player.isDefeated ||
      player.combatBlocked ||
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
        message: 'Sin habilidad activa: evoluciona en Nivel 5.',
      });
      return;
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

    if (ability.kind === 'KINETIC_OVERDRIVE') {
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
      abilityKind: ability.kind,
      branch: evo.branch,
      colorHex: colorNumToHex(evo.hull.strokeColor),
      label: ability.name,
    });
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
      player.controlMode === 'PILOT'
    ) {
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
    if (!state.stationLayoutActive || state.phase !== 'IN_GAME' || player.isDefeated) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'No es posible realinear la nave en este momento.',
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
  }

  public setReactorCircuitLevel(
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
    }
  ): boolean {
    if (player.isDefeated || rawDamage <= 0) return false;

    const damageOrigin = options?.damageOrigin ?? 'EXTERIOR';
    if (
      damageOrigin === 'EXTERIOR' &&
      !options?.bypassSafeZone &&
      isPlayerProtectedFromExteriorThreat(state, player)
    ) {
      return false;
    }

    const rt = this.runtimeBySession.get(player.sessionId);
    const isPilotMode = player.controlMode === 'PILOT';

    // En modo NAVE: Parry Perfecto [E], Blindaje Temporal y Escudo de Energía [ESPACIO]
    let effectiveDamage = rawDamage;
    if (!isPilotMode) {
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

      if (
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
    }

    const appliedDamage = Math.max(1, Math.round(effectiveDamage));
    if (isPilotMode) {
      player.pilotCurrentHp = Math.max(0, player.pilotCurrentHp - appliedDamage);
    } else {
      player.shipCurrentHp = Math.max(0, player.shipCurrentHp - appliedDamage);
      if (rt) {
        rt.shipHpPrecise = player.shipCurrentHp;
      }
    }
    syncActiveHealthToHud(player);
    player.lastDamageTaken = appliedDamage;
    player.lastDamageSourceName = sourceName;
    player.damageSeq += 1;

    this.hooks.onCombatEvent({
      kind: 'PLAYER_DAMAGED',
      sessionId: player.sessionId,
      x: player.x,
      y: player.y,
      amount: appliedDamage,
      label: sourceName,
    });

    const activeHpRemaining = isPilotMode
      ? player.pilotCurrentHp
      : player.shipCurrentHp;
    if (activeHpRemaining <= 0) {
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

    // 1. Reaparición cooperativa automática (5s conservando nivel, XP, evolución y recursos)
    if (player.isDefeated) {
      if (player.respawnRemainingMs > deltaMs) {
        player.respawnRemainingMs = Math.max(
          0,
          Math.round(player.respawnRemainingMs - deltaMs)
        );
      } else {
        player.isDefeated = false;
        player.respawnRemainingMs = 0;
        player.controlMode = 'SHIP';
        player.isShipDocked = false;
        player.shipCurrentHp = player.shipMaxHp;
        player.pilotCurrentHp = player.pilotMaxHp;
        rt.shipHpPrecise = player.shipCurrentHp;
        syncActiveHealthToHud(player);
        const spawn = state.stationLayoutActive
          ? computeHangarBaySpawnPosition(player.assignedBayIndex)
          : computeSafeZoneSpawnPosition(
              player.joinedAtOrder,
              Math.max(1, state.players.size),
              72
            );
        player.x = spawn.x;
        player.y = spawn.y;
        player.shipX = spawn.x;
        player.shipY = spawn.y;
        player.hullRotation = spawn.initialAngle;
        player.aimAngle = spawn.initialAngle;
        player.shipRotation = spawn.initialAngle;
        player.vx = 0;
        player.vy = 0;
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

    const evo = getEvolutionDefinition(player.currentEvolutionId);
    const thermal = resolveThermalConfigForEvolution(
      evo.branch,
      evo.requiredLevel
    );

    // 2. Disparo primario autoritativo (solo en modo SHIP, bloqueado en Zona Segura / casco estación / Árbol / sobrecalentado)
    let firedThisTick = false;
    if (
      player.controlMode === 'SHIP' &&
      isPrimaryFirePressed &&
      player.connected &&
      !player.combatBlocked &&
      !player.weaponHeatOverheated &&
      rt.fireCooldownRemainingMs <= 0
    ) {
      if (!isPlayerProtectedFromExteriorThreat(state, player)) {
        firedThisTick = true;
        this.executePrimaryFire(state, player, evo, thermal, rt);
      }
    }

    // 3. Enfriamiento continuo del arma y cálculo de estado térmico
    if (!firedThisTick && player.weaponHeatTemp > 0) {
      const coolAmount = thermal.coolingRatePerSecond * dtSec;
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

    // 4. Temporizador de Parry [E]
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

    // 5. Temporizador de Habilidad Especial [ESPACIO]
    const primaryAbility = evo.specialAbilities[0];
    if (primaryAbility) {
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

    player.economy.activeAuxSpeedMultiplier = speedMult;
    player.economy.activeTemporalDamageReductionPct = dmgRedPct;
  }

  private executePrimaryFire(
    state: ArenaRoomState,
    player: PlayerSchema,
    evo: EvolutionDefinitionSpec,
    thermal: ReturnType<typeof resolveThermalConfigForEvolution>,
    rt: PlayerCombatRuntime
  ): void {
    const mounts = evo.weaponLoadout.mounts;
    const baseCooldown = mounts[0]?.cooldownMs ?? 290;
    const fireRateMult = Math.max(0.5, player.effectiveFireRateMultiplier || 1);
    rt.fireCooldownRemainingMs = Math.max(85, Math.round(baseCooldown / fireRateMult));

    const projSpec = evo.weaponLoadout.projectileSpec;
    const cosA = Math.cos(player.aimAngle);
    const sinA = Math.sin(player.aimAngle);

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
        projSpec.speed,
        projSpec.radius,
        projSpec.damage,
        projSpec.lifetimeMs,
        colorNumToHex(projSpec.strokeColor),
        false,
        projSpec.explosionRadius ?? 0,
        projSpec.splashDamage ?? 0,
        projSpec.shape,
        projSpec.trailLength
      );
    }

    player.shotsFiredCount += 1;

    // 1 acción de disparo = 1 suma de calor (independiente del número de cañones)
    const nextTemp = Math.min(
      thermal.maxTemperature,
      Math.round((player.weaponHeatTemp + thermal.heatPerShotAction) * 100) / 100
    );
    player.weaponHeatTemp = nextTemp;

    this.hooks.onCombatEvent({
      kind: 'SHOT_FIRED',
      sessionId: player.sessionId,
      x: player.x,
      y: player.y,
      angleRad: player.aimAngle,
      branch: evo.branch,
      colorHex: colorNumToHex(projSpec.strokeColor),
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
    angleRad: number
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
      damage: spec.damage,
      radius: spec.radius,
      explosionRadius: spec.explosionRadius ?? 0,
      splashDamage: spec.splashDamage ?? 0,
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
