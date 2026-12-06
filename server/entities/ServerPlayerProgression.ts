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
import { resolveThermalConfigForEvolution } from '../../shared/config/WeaponHeatConfig';
import {
  distanceBetween,
  isPointInsideCircle,
} from '../../shared/math/GeometryMath';
import {
  ONLINE_COOP_RULES,
  type EvolutionResultPayload,
  type OnlineActionFeedbackPayload,
  type OnlineCombatEventInput,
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
import { computeSafeZoneSpawnPosition } from './ServerPlayerSimulation';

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
  private readonly hooks: ServerProgressionHooks;
  private projectileCounter: number = 0;

  constructor(hooks: ServerProgressionHooks) {
    this.hooks = hooks;
  }

  public registerPlayer(player: PlayerSchema): void {
    this.runtimeBySession.set(player.sessionId, {
      fireCooldownRemainingMs: 0,
      contactDamageCooldownMs: 0,
      devastatorChargePending: false,
      parryBannerRemainingMs: 0,
      lastKilledEnemyArchetype: null,
      sameArchetypeKillStreak: 0,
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

    const prevMaxHp = player.maxHp;
    player.currentEvolutionId = targetDef.id;
    unlocked.add(targetDef.id);
    player.unlockedEvolutionIdsCsv = joinCsv(unlocked);

    // Escalar vida máxima sumando la diferencia positiva (igual que offline)
    const hpDelta = Math.max(0, targetDef.maxHealth - prevMaxHp);
    player.maxHp = targetDef.maxHealth;
    player.currentHp = Math.min(player.maxHp, player.currentHp + hpDelta);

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

    if (player.isDefeated || player.combatBlocked) {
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

    if (player.isDefeated || player.combatBlocked) {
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
    if (!rt || player.isDefeated || player.combatBlocked) return;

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
      slotRt.healRemainingTotal = Math.max(10, Math.round(player.maxHp * frac));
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

  public repairAtStation(
    player: PlayerSchema,
    mode: 'PARTIAL' | 'FULL'
  ): void {
    if (player.isDefeated) return;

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

    if (player.currentHp >= player.maxHp) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'Tu tanque ya tiene el 100% de integridad.',
      });
      return;
    }

    const cost =
      mode === 'PARTIAL'
        ? REPAIR_STATION_OPTIONS_CONFIG.partialRepairCost
        : REPAIR_STATION_OPTIONS_CONFIG.fullRepairCost;

    if (player.economy.modules < cost.modules || player.economy.parts < cost.parts) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: `Recursos insuficientes (requiere ${cost.modules} Mód. y ${cost.parts} Pzs.).`,
      });
      return;
    }

    const missingHp = player.maxHp - player.currentHp;
    const healAmount =
      mode === 'PARTIAL'
        ? Math.min(
            missingHp,
            Math.max(
              1,
              Math.round(
                player.maxHp *
                  REPAIR_STATION_OPTIONS_CONFIG.partialHealPercentOfMaxHp
              )
            )
          )
        : missingHp;

    player.economy.modules -= cost.modules;
    player.economy.parts -= cost.parts;
    player.economy.totalModulesSpent += cost.modules;
    player.economy.totalPartsSpent += cost.parts;
    player.currentHp = Math.min(player.maxHp, player.currentHp + healAmount);
    player.economy.repairsPerformedCount += 1;
    player.economy.totalHpRepaired += healAmount;

    this.hooks.onActionFeedback(player.sessionId, {
      scope: 'STATION',
      accepted: true,
      message: `Chasis reparado (+${healAmount} HP · ${player.currentHp}/${player.maxHp} HP).`,
    });

    this.hooks.onCombatEvent({
      kind: 'STATION_USED',
      sessionId: player.sessionId,
      x: station.x,
      y: station.y,
      stationKind: 'REPAIR_STATION',
      amount: healAmount,
      radiusPx: station.interactionRadiusPx,
      colorHex: '#34d399',
      label: `+${healAmount} HP REPARADO`,
    });
  }

  public buyAuxiliarySkill(player: PlayerSchema, skillId: string): void {
    if (player.isDefeated) return;

    const skill = AUXILIARY_SKILL_CATALOG.find((item) => item.id === skillId);
    if (!skill) {
      this.hooks.onActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message: 'Habilidad no encontrada en la Máquina.',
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
        message: `Recursos insuficientes para ${skill.name}.`,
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

    const skillStation = SAFE_ZONE_STATIONS_CONFIG.SKILL_MACHINE;
    this.hooks.onCombatEvent({
      kind: 'STATION_USED',
      sessionId: player.sessionId,
      x: skillStation.x,
      y: skillStation.y,
      stationKind: 'SKILL_MACHINE',
      radiusPx: skillStation.interactionRadiusPx,
      colorHex: skill.accentColorHex,
      label: skill.name,
    });
  }

  public equipAuxiliarySkill(
    player: PlayerSchema,
    slotKey: AuxiliarySkillSlotKey,
    skillId: string | null
  ): void {
    if (player.isDefeated) return;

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
  }

  /**
   * Aplica daño autoritativo a un jugador respetando Zona Segura, Parry Perfecto,
   * Blindaje Temporal y Escudo de Energía. En 0 HP inicia reaparición en 5s en Zona Segura
   * conservando toda su progresión (ONLINE_COOP_RULES).
   */
  public applyDamageToPlayer(
    state: ArenaRoomState,
    player: PlayerSchema,
    rawDamage: number,
    sourceName: string,
    options?: { bypassSafeZone?: boolean; bypassParry?: boolean }
  ): boolean {
    if (player.isDefeated || rawDamage <= 0) return false;

    const inSafeZone = isPointInsideCircle(
      player.x,
      player.y,
      SAFE_ZONE_CONFIG.centerX,
      SAFE_ZONE_CONFIG.centerY,
      SAFE_ZONE_CONFIG.radiusPx
    );
    if (inSafeZone && !options?.bypassSafeZone) {
      return false;
    }

    const rt = this.runtimeBySession.get(player.sessionId);

    // Parry Perfecto [E] anula el daño externo y lanza onda de empuje
    if (!options?.bypassParry && player.parryStatus === 'WINDOW_ACTIVE') {
      player.parryStatus = 'PERFECT_TRIGGERED';
      player.parryWindowRemainingMs = 0;
      player.parryCooldownRemainingMs = PARRY_DEFAULT_CONFIG.cooldownMs;
      player.parryPerfectCount += 1;
      if (rt) {
        rt.parryBannerRemainingMs = PARRY_DEFAULT_CONFIG.perfectBannerDurationMs;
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

    // Reducción por Blindaje Temporal
    let effectiveDamage = rawDamage;
    if (player.economy.activeTemporalDamageReductionPct > 0 && !options?.bypassSafeZone) {
      effectiveDamage = Math.max(
        1,
        Math.round(
          effectiveDamage * (1 - player.economy.activeTemporalDamageReductionPct / 100)
        )
      );
    }

    // Absorción por Escudo de Energía [ESPACIO]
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

    const appliedDamage = Math.max(1, Math.round(effectiveDamage));
    player.currentHp = Math.max(0, player.currentHp - appliedDamage);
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

    if (player.currentHp <= 0) {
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
   * Procesa todos los temporizadores por tick (20 Hz): reaparición, disparo primario,
   * enfriamiento térmico, Parry, Habilidad Especial y Ranuras Auxiliares [1]/[2].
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

    // 1. Reaparición cooperativa automática en Zona Segura (5s conservando nivel, XP, evolución y recursos)
    if (player.isDefeated) {
      if (player.respawnRemainingMs > deltaMs) {
        player.respawnRemainingMs = Math.max(
          0,
          Math.round(player.respawnRemainingMs - deltaMs)
        );
      } else {
        player.isDefeated = false;
        player.respawnRemainingMs = 0;
        player.currentHp = player.maxHp;
        const spawn = computeSafeZoneSpawnPosition(
          player.joinedAtOrder,
          Math.max(1, state.players.size),
          72
        );
        player.x = spawn.x;
        player.y = spawn.y;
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

    // 2. Disparo primario autoritativo (bloqueado en Zona Segura, con Árbol abierto o sobrecalentado)
    let firedThisTick = false;
    if (
      isPrimaryFirePressed &&
      player.connected &&
      !player.combatBlocked &&
      !player.weaponHeatOverheated &&
      rt.fireCooldownRemainingMs <= 0
    ) {
      const inSafeZone = isPointInsideCircle(
        player.x,
        player.y,
        SAFE_ZONE_CONFIG.centerX,
        SAFE_ZONE_CONFIG.centerY,
        SAFE_ZONE_CONFIG.radiusPx
      );
      if (!inSafeZone) {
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
          player.currentHp = Math.min(player.maxHp, player.currentHp + pulseHeal);
        }
      }

      if (remaining > deltaMs) {
        const nextRem = Math.round(remaining - deltaMs);
        if (slotKey === 'SLOT_1') player.economy.slot1ActiveRemainingMs = nextRem;
        else player.economy.slot2ActiveRemainingMs = nextRem;
      } else {
        if (slotRt.healRemainingTotal > 0) {
          player.currentHp = Math.min(
            player.maxHp,
            player.currentHp + slotRt.healRemainingTotal
          );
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
        { bypassSafeZone: true, bypassParry: true }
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
