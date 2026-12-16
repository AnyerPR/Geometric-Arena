import {
  clamp,
  distanceBetween,
} from '../../shared/math/GeometryMath';
import {
  normalizeAngleRad,
  shortestAngleDeltaRad,
} from '../../shared/math/PlayerPhysicsMath';
import {
  getAutoOpenedDoorIdsForPilots,
  isPointInsideAnyBreachPassage,
  isPointInsideGroundCombatBounds,
  isPointInsideStationHull,
  isSegmentIntersectingSolidBlocks,
  resolvePilotStationCollisions,
} from '../../shared/math/StationCollisionMath';
import {
  resolveEntityAgainstSpaceBlocks,
  type SpaceBlockObstacle,
} from '../../shared/math/SolidBlockPhysics';
import { POLYGON_ARCHETYPES } from '../../shared/config/PolygonConfig';
import { type PolygonType } from '../../shared/types/SimulationTypes';
import {
  getPilotAmmoCombatModifierById,
  getPilotComboStepSpec,
  getPilotFirearmCombatSpecById,
  getPilotMeleeWeaponById,
  getPilotUnarmedAttackById,
  parseTrainingTargetsStateCsv,
  PILOT_MOVEMENT_COMBAT_CONFIG,
  serializeTrainingTargetsStateCsv,
  STATION_TRAINING_TARGETS_CATALOG,
  type PilotAnimStateId,
  type PilotAttackInputKind,
  type PilotWeaponSlotId,
  type TrainingTargetRuntimeSnapshot,
} from '../../shared/config/PilotCombatConfig';
import {
  type AxisAlignedRect,
  DEFAULT_UNLOCKED_PILOT_EQUIPMENT_IDS,
  PILOT_RADIUS_PX,
  STATION_INTERIOR_DOORS,
  STATION_INTERIOR_SOLID_BLOCKS,
  STATION_MEDICAL_PODS,
  STATION_PILOT_CONFIG,
  STATION_SOUTH_MAGNETIC_SHIELD,
  STATION_WALLS,
} from '../../shared/config/SpaceStationConfig';
import {
  type OnlineActionFeedbackPayload,
  type OnlineCombatEventInput,
  type Phase1PlayerInputPayload,
  type PilotCombatActionPayload,
} from '../../shared/protocol/GameProtocol';
import {
  ArenaRoomState,
  getInitialProtectionRemainingMs,
  PlayerSchema,
  ProjectileSchema,
} from '../schema/ArenaRoomState';
import {
  isSegmentBlockedByGroundBarrier,
  type ServerGroundEnemySystem,
} from './ServerGroundEnemySystem';

export interface PilotCombatRuntimeState {
  staminaPrecise: number;
  staminaRegenDelayRemainingMs: number;
  dodgeDirX: number;
  dodgeDirY: number;
  dodgeEvasionRemainingMs: number;
  hitFlashRemainingMs: number;
  guardBreakRemainingMs: number;
  wasPrimaryFireHeldLastTick: boolean;
  wasSecondaryFireHeldLastTick: boolean;
}

export interface PilotProjectileMeta {
  id: string;
  ownerSessionId: string;
  damage: number;
  knockbackPx: number;
  maxRangePx: number;
  traveledPx: number;
  weaponId: string;
  ammoType: string;
}

export interface ServerPilotCombatHooks {
  onCombatEvent: (event: OnlineCombatEventInput) => void;
  onActionFeedback: (
    sessionId: string,
    payload: OnlineActionFeedbackPayload
  ) => void;
  onTrainingTargetHit?: (
    state: ArenaRoomState,
    attackerSessionId: string
  ) => void;
}

interface TrainingTargetServerRuntime extends TrainingTargetRuntimeSnapshot {
  anchorX: number;
  anchorY: number;
  radiusPx: number;
  pulseDamage: number;
  pulseRangePx: number;
  maxDisplacementPx: number;
  respawnRemainingMs: number;
  stunRemainingMs: number;
}

function splitCsvSet(csv: string): Set<string> {
  if (!csv || !csv.trim()) return new Set<string>();
  return new Set(
    csv
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
}

/**
 * Checks whether the straight segment between (x1, y1) and (x2, y2) is blocked
 * by any solid interior station wall, closed door, or South Magnetic Shield.
 */
export function isSegmentBlockedByStationObstacle(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  openDoorIds: ReadonlySet<string>,
  openBreachPassages?: readonly AxisAlignedRect[]
): boolean {
  // Comprobación continua exacta contra bloques sólidos interiores (cero tunelización)
  if (isSegmentIntersectingSolidBlocks(x1, y1, x2, y2, 0)) {
    return true;
  }

  const hasBreaches =
    openBreachPassages !== undefined && openBreachPassages.length > 0;
  const dist = distanceBetween(x1, y1, x2, y2);
  const steps = Math.max(2, Math.ceil(dist / 10));
  const shieldRect = STATION_SOUTH_MAGNETIC_SHIELD.leafRect;

  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    const px = x1 + (x2 - x1) * t;
    const py = y1 + (y2 - y1) * t;

    const inOpenBreach =
      hasBreaches && isPointInsideAnyBreachPassage(px, py, openBreachPassages, 0);

    for (let wIdx = 0; wIdx < STATION_WALLS.length; wIdx += 1) {
      const wall = STATION_WALLS[wIdx];
      if (inOpenBreach && wall.kind === 'OUTER_HULL') {
        continue;
      }
      const rect = wall.rect;
      if (
        px >= rect.minX &&
        px <= rect.maxX &&
        py >= rect.minY &&
        py <= rect.maxY
      ) {
        return true;
      }
    }

    for (let dIdx = 0; dIdx < STATION_INTERIOR_DOORS.length; dIdx += 1) {
      const door = STATION_INTERIOR_DOORS[dIdx];
      if (openDoorIds.has(door.id)) continue;
      const rect = door.leafRect;
      if (
        px >= rect.minX &&
        px <= rect.maxX &&
        py >= rect.minY &&
        py <= rect.maxY
      ) {
        return true;
      }
    }

    if (
      px >= shieldRect.minX &&
      px <= shieldRect.maxX &&
      py >= shieldRect.minY &&
      py <= shieldRect.maxY
    ) {
      return true;
    }

    for (let bIdx = 0; bIdx < STATION_INTERIOR_SOLID_BLOCKS.length; bIdx += 1) {
      const block = STATION_INTERIOR_SOLID_BLOCKS[bIdx];
      if (!block.blocksProjectiles) continue;
      const rect = block.rect;
      if (
        px >= rect.minX &&
        px <= rect.maxX &&
        py >= rect.minY &&
        py <= rect.maxY
      ) {
        return true;
      }
    }
  }
  return false;
}

export function pointToSegmentDistanceSq2D(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq <= 1e-6) {
    const dx = px - ax;
    const dy = py - ay;
    return dx * dx + dy * dy;
  }
  const t = clamp(((px - ax) * abx + (py - ay) * aby) / lenSq, 0, 1);
  const cx = ax + abx * t;
  const cy = ay + aby * t;
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy;
}

export class ServerPilotCombatSystem {
  private readonly hooks: ServerPilotCombatHooks;
  private readonly runtimeBySession = new Map<string, PilotCombatRuntimeState>();
  private readonly trainingTargets = new Map<string, TrainingTargetServerRuntime>();
  private readonly pilotProjectiles = new Map<string, PilotProjectileMeta>();
  private nextPilotProjSeq = 1;
  private groundEnemySystem: ServerGroundEnemySystem | null = null;

  constructor(hooks: ServerPilotCombatHooks) {
    this.hooks = hooks;
    this.resetTrainingTargets();
  }

  public attachGroundEnemySystem(system: ServerGroundEnemySystem): void {
    this.groundEnemySystem = system;
  }

  public resetTrainingTargets(state?: ArenaRoomState): void {
    this.trainingTargets.clear();
    for (const cfg of STATION_TRAINING_TARGETS_CATALOG) {
      this.trainingTargets.set(cfg.id, {
        id: cfg.id,
        label: cfg.label,
        x: cfg.defaultX,
        y: cfg.defaultY,
        anchorX: cfg.defaultX,
        anchorY: cfg.defaultY,
        radiusPx: cfg.radiusPx,
        hp: cfg.maxHp,
        currentHp: cfg.maxHp,
        maxHp: cfg.maxHp,
        pulseDamage: cfg.pulseDamage,
        pulseRangePx: cfg.pulseRangePx,
        maxDisplacementPx: cfg.maxDisplacementFromAnchorPx,
        status: 'ACTIVE',
        lastHitAtMs: 0,
        respawnRemainingMs: 0,
        stunRemainingMs: 0,
      });
    }
    if (state) {
      this.syncTrainingTargetsToSchema(state);
    }
  }

  public syncTrainingTargetsToSchema(state: ArenaRoomState): void {
    const list: TrainingTargetRuntimeSnapshot[] = [];
    for (const cfg of STATION_TRAINING_TARGETS_CATALOG) {
      const rt = this.trainingTargets.get(cfg.id);
      if (rt) {
        rt.currentHp = rt.hp;
        list.push(rt);
      }
    }
    state.stationSystems.trainingTargetsStateCsv =
      serializeTrainingTargetsStateCsv(list);
  }

  public getTrainingTargetsSnapshot(
    state?: ArenaRoomState
  ): TrainingTargetRuntimeSnapshot[] {
    if (this.trainingTargets.size === 0 && state) {
      return parseTrainingTargetsStateCsv(
        state.stationSystems.trainingTargetsStateCsv
      );
    }
    return Array.from(this.trainingTargets.values()).map((t) => ({
      id: t.id,
      label: t.label,
      x: t.x,
      y: t.y,
      hp: t.hp,
      currentHp: t.hp,
      maxHp: t.maxHp,
      status: t.status,
      lastHitAtMs: t.lastHitAtMs,
      respawnRemainingMs: t.respawnRemainingMs,
    }));
  }

  public computeOpenDoorsForState(state: ArenaRoomState): Set<string> {
    const pilotPositions: { x: number; y: number }[] = [];
    state.players.forEach((p) => {
      if (p.connected && !p.isDefeated && p.controlMode === 'PILOT') {
        pilotPositions.push({ x: p.x, y: p.y });
      }
    });
    return getAutoOpenedDoorIdsForPilots(
      pilotPositions,
      STATION_PILOT_CONFIG.doorProximityOpenRadiusPx,
      splitCsvSet(state.stationSystems.forcedOpenDoorsCsv),
      splitCsvSet(state.stationSystems.lockedDoorsCsv)
    );
  }

  public initPlayer(player: PlayerSchema): void {
    const firearmSpec = getPilotFirearmCombatSpecById(
      player.economy.equippedWeaponId
    );
    player.economy.pilotMagAmmo = firearmSpec
      ? firearmSpec.magazineCapacity
      : 0;
    player.economy.pilotReloadRemainingMs = 0;
    player.economy.pilotStamina = PILOT_MOVEMENT_COMBAT_CONFIG.maxStamina;
    player.economy.pilotAnimState = 'IDLE';
    player.economy.pilotActiveAttackId = '';
    player.economy.pilotComboStep = 0;
    player.economy.pilotComboWindowRemainingMs = 0;
    player.economy.pilotAttackCooldownRemainingMs = 0;
    player.economy.pilotDodgeRemainingMs = 0;
    player.economy.pilotDodgeCooldownRemainingMs = 0;
    player.economy.pilotIsBlocking = false;
    player.economy.pilotIncapacitated = false;
    player.economy.pilotRecoveryRemainingMs = 0;
    if (player.economy.equippedMeleeId === undefined) {
      player.economy.equippedMeleeId = 'ENERGY_SWORD';
    }
    if (!player.economy.activePilotWeaponSlot) {
      player.economy.activePilotWeaponSlot = 'SLOT_1';
    }

    this.runtimeBySession.set(player.sessionId, {
      staminaPrecise: PILOT_MOVEMENT_COMBAT_CONFIG.maxStamina,
      staminaRegenDelayRemainingMs: 0,
      dodgeDirX: 1,
      dodgeDirY: 0,
      dodgeEvasionRemainingMs: 0,
      hitFlashRemainingMs: 0,
      guardBreakRemainingMs: 0,
      wasPrimaryFireHeldLastTick: false,
      wasSecondaryFireHeldLastTick: false,
    });
  }

  public removePlayer(sessionId: string): void {
    this.runtimeBySession.delete(sessionId);
  }

  private getOrCreateRuntime(player: PlayerSchema): PilotCombatRuntimeState {
    let rt = this.runtimeBySession.get(player.sessionId);
    if (!rt) {
      this.initPlayer(player);
      rt = this.runtimeBySession.get(player.sessionId)!;
    }
    if (Math.abs(rt.staminaPrecise - player.economy.pilotStamina) > 1.5) {
      rt.staminaPrecise = clamp(
        player.economy.pilotStamina,
        0,
        PILOT_MOVEMENT_COMBAT_CONFIG.maxStamina
      );
    }
    return rt;
  }

  public isEquipmentUnlocked(player: PlayerSchema, itemId: string): boolean {
    if (!itemId) return false;
    if (
      (DEFAULT_UNLOCKED_PILOT_EQUIPMENT_IDS as readonly string[]).includes(
        itemId
      )
    ) {
      return true;
    }
    const unlocked = splitCsvSet(player.economy.unlockedPilotEquipmentCsv);
    return unlocked.has(itemId);
  }

  private consumeStamina(
    player: PlayerSchema,
    rt: PilotCombatRuntimeState,
    amount: number
  ): void {
    rt.staminaPrecise = clamp(
      rt.staminaPrecise - amount,
      0,
      PILOT_MOVEMENT_COMBAT_CONFIG.maxStamina
    );
    player.economy.pilotStamina = Math.round(rt.staminaPrecise);
    rt.staminaRegenDelayRemainingMs =
      PILOT_MOVEMENT_COMBAT_CONFIG.staminaRegenDelayMs;
  }

  /**
   * Resuelve los temporizadores, ataques, bloqueo, parada, esquiva y estado de animación
   * del piloto en cada tick autoritativo del servidor.
   */
  public stepPilotCombatTick(
    state: ArenaRoomState,
    player: PlayerSchema,
    input: Phase1PlayerInputPayload | undefined,
    deltaTimeMs: number,
    openDoorIds?: ReadonlySet<string>
  ): void {
    if (player.controlMode !== 'PILOT' || player.isDefeated) {
      return;
    }
    if (getInitialProtectionRemainingMs(state, player.sessionId) > 0) {
      player.vx = 0;
      player.vy = 0;
      player.economy.pilotIsBlocking = false;
      player.economy.pilotAnimState = 'IDLE';
      return;
    }

    const rt = this.getOrCreateRuntime(player);
    const dtSec = deltaTimeMs / 1000;
    const activeOpenDoors =
      openDoorIds ?? this.computeOpenDoorsForState(state);

    // 1. Incapacitated recovery timer
    if (player.economy.pilotIncapacitated) {
      player.vx = 0;
      player.vy = 0;
      player.economy.pilotIsBlocking = false;
      player.economy.pilotDodgeRemainingMs = 0;
      player.economy.pilotReloadRemainingMs = 0;
      player.economy.pilotComboStep = 0;
      player.economy.pilotComboWindowRemainingMs = 0;
      player.economy.pilotAnimState = 'INCAPACITATED';

      if (player.economy.pilotRecoveryRemainingMs > deltaTimeMs) {
        player.economy.pilotRecoveryRemainingMs -= deltaTimeMs;
      } else {
        this.reviveIncapacitatedPilot(state, player, 'AUTO_TRIAGE');
      }
      return;
    }

    // 2. Step cooldowns & windows
    if (rt.staminaRegenDelayRemainingMs > 0) {
      rt.staminaRegenDelayRemainingMs = Math.max(
        0,
        rt.staminaRegenDelayRemainingMs - deltaTimeMs
      );
    }
    if (rt.dodgeEvasionRemainingMs > 0) {
      rt.dodgeEvasionRemainingMs = Math.max(
        0,
        rt.dodgeEvasionRemainingMs - deltaTimeMs
      );
    }
    if (rt.hitFlashRemainingMs > 0) {
      rt.hitFlashRemainingMs = Math.max(0, rt.hitFlashRemainingMs - deltaTimeMs);
    }
    if (rt.guardBreakRemainingMs > 0) {
      rt.guardBreakRemainingMs = Math.max(
        0,
        rt.guardBreakRemainingMs - deltaTimeMs
      );
    }

    if (player.economy.pilotAttackCooldownRemainingMs > 0) {
      player.economy.pilotAttackCooldownRemainingMs = Math.max(
        0,
        player.economy.pilotAttackCooldownRemainingMs - deltaTimeMs
      );
      if (player.economy.pilotAttackCooldownRemainingMs === 0) {
        player.economy.pilotActiveAttackId = '';
      }
    }

    if (player.economy.pilotComboWindowRemainingMs > 0) {
      player.economy.pilotComboWindowRemainingMs = Math.max(
        0,
        player.economy.pilotComboWindowRemainingMs - deltaTimeMs
      );
      if (player.economy.pilotComboWindowRemainingMs === 0) {
        player.economy.pilotComboStep = 0;
      }
    }

    if (player.economy.pilotDodgeCooldownRemainingMs > 0) {
      player.economy.pilotDodgeCooldownRemainingMs = Math.max(
        0,
        player.economy.pilotDodgeCooldownRemainingMs - deltaTimeMs
      );
    }

    // Parry window & cooldown for Pilot mode
    if (player.parryStatus === 'WINDOW_ACTIVE') {
      if (player.parryWindowRemainingMs > deltaTimeMs) {
        player.parryWindowRemainingMs -= deltaTimeMs;
      } else {
        player.parryWindowRemainingMs = 0;
        player.parryStatus = 'COOLDOWN';
        player.parryCooldownRemainingMs =
          PILOT_MOVEMENT_COMBAT_CONFIG.parryFailCooldownMs;
        this.hooks.onCombatEvent({
          kind: 'PILOT_PARRY_FAIL',
          sessionId: player.sessionId,
          x: player.x,
          y: player.y,
        });
      }
    } else if (
      player.parryStatus === 'COOLDOWN' ||
      player.parryStatus === 'PERFECT_TRIGGERED'
    ) {
      if (player.parryCooldownRemainingMs > deltaTimeMs) {
        player.parryCooldownRemainingMs -= deltaTimeMs;
      } else {
        player.parryCooldownRemainingMs = 0;
        player.parryStatus = 'READY';
      }
    }

    // Firearm Reload timer
    if (player.economy.pilotReloadRemainingMs > 0) {
      if (player.economy.pilotReloadRemainingMs > deltaTimeMs) {
        player.economy.pilotReloadRemainingMs -= deltaTimeMs;
      } else {
        player.economy.pilotReloadRemainingMs = 0;
        this.completeFirearmReload(player);
      }
    }

    // 3. Process continuous input triggers if provided
    const rawMoveX = input?.moveX ?? 0;
    const rawMoveY = input?.moveY ?? 0;
    if (input && Number.isFinite(input.aimAngle)) {
      player.aimAngle = normalizeAngleRad(input.aimAngle);
    }

    if (input?.isDodgeJustPressed) {
      this.tryActivateDodge(state, player, rawMoveX, rawMoveY, activeOpenDoors);
    }
    if (input?.isReloadJustPressed) {
      this.tryStartReload(player);
    }

    if (input && input.isSecondaryFirePressed !== undefined) {
      if (input.isSecondaryFirePressed && !rt.wasSecondaryFireHeldLastTick) {
        this.trySetBlockState(player, true);
      } else if (
        !input.isSecondaryFirePressed &&
        rt.wasSecondaryFireHeldLastTick
      ) {
        this.trySetBlockState(player, false);
      }
      rt.wasSecondaryFireHeldLastTick = Boolean(input.isSecondaryFirePressed);
    }

    // Active Block stamina drain
    if (player.economy.pilotIsBlocking) {
      if (
        player.economy.pilotDodgeRemainingMs > 0 ||
        player.parryStatus === 'WINDOW_ACTIVE' ||
        rt.guardBreakRemainingMs > 0
      ) {
        player.economy.pilotIsBlocking = false;
      } else {
        const drain =
          PILOT_MOVEMENT_COMBAT_CONFIG.blockStaminaDrainPerSec * dtSec;
        this.consumeStamina(player, rt, drain);
        if (rt.staminaPrecise <= 0.5) {
          player.economy.pilotIsBlocking = false;
          rt.guardBreakRemainingMs =
            PILOT_MOVEMENT_COMBAT_CONFIG.blockGuardBreakRecoveryMs;
        }
      }
    } else if (
      rt.staminaRegenDelayRemainingMs <= 0 &&
      player.economy.pilotDodgeRemainingMs === 0
    ) {
      let regenRate = PILOT_MOVEMENT_COMBAT_CONFIG.staminaRegenPerSec;
      if (player.economy.equippedShieldId === 'HARMONIC_DEFLECTOR') {
        regenRate *= 1.15;
      }
      rt.staminaPrecise = clamp(
        rt.staminaPrecise + regenRate * dtSec,
        0,
        PILOT_MOVEMENT_COMBAT_CONFIG.maxStamina
      );
      player.economy.pilotStamina = Math.round(rt.staminaPrecise);
    }

    // 4. Dodge displacement with wall/door collision resolution
    if (player.economy.pilotDodgeRemainingMs > 0) {
      const activeDodgeMs = Math.min(
        deltaTimeMs,
        player.economy.pilotDodgeRemainingMs
      );
      player.economy.pilotDodgeRemainingMs = Math.max(
        0,
        player.economy.pilotDodgeRemainingMs - deltaTimeMs
      );
      const dodgeDistSec = activeDodgeMs / 1000;
      const dodgeVx =
        rt.dodgeDirX * PILOT_MOVEMENT_COMBAT_CONFIG.dodgeSpeedPxPerSec;
      const dodgeVy =
        rt.dodgeDirY * PILOT_MOVEMENT_COMBAT_CONFIG.dodgeSpeedPxPerSec;
      const targetX = player.x + dodgeVx * dodgeDistSec;
      const targetY = player.y + dodgeVy * dodgeDistSec;
      const resolved = resolvePilotStationCollisions(
        player.x,
        player.y,
        targetX,
        targetY,
        PILOT_RADIUS_PX,
        activeOpenDoors,
        dodgeVx,
        dodgeVy
      );
      let finalX = resolved.x;
      let finalY = resolved.y;
      let finalVx = resolved.vx;
      let finalVy = resolved.vy;
      if (
        state.polygons.size > 0 &&
        (!state.stationLayoutActive || !isPointInsideStationHull(finalX, finalY))
      ) {
        const spaceBlocks: SpaceBlockObstacle[] = [];
        state.polygons.forEach((poly) => {
          if (poly.hp > 0) {
            const polySpec =
              POLYGON_ARCHETYPES[poly.polygonType as PolygonType] ??
              POLYGON_ARCHETYPES.SQUARE;
            spaceBlocks.push({
              id: poly.id,
              x: poly.x,
              y: poly.y,
              radius: polySpec.radius,
            });
          }
        });
        if (spaceBlocks.length > 0) {
          const blockRes = resolveEntityAgainstSpaceBlocks(
            player.x,
            player.y,
            finalX,
            finalY,
            PILOT_RADIUS_PX,
            finalVx,
            finalVy,
            spaceBlocks,
            0,
            0
          );
          finalX = blockRes.x;
          finalY = blockRes.y;
          finalVx = blockRes.vx;
          finalVy = blockRes.vy;
        }
      }
      player.x = Math.round(finalX * 100) / 100;
      player.y = Math.round(finalY * 100) / 100;
      player.vx = Math.round(finalVx * 100) / 100;
      player.vy = Math.round(finalVy * 100) / 100;
      player.hullRotation =
        Math.round(
          normalizeAngleRad(Math.atan2(rt.dodgeDirY, rt.dodgeDirX)) * 10000
        ) / 10000;
    }

    // 5. Handle heavy attack / kick from one-shot input flags (primary attacks are triggered via PILOT_COMBAT_ACTION)
    if (input && !player.combatBlocked) {
      if (input.isKickJustPressed) {
        this.tryExecuteAttack(state, player, 'KICK', activeOpenDoors);
      } else if (input.isHeavyAttackJustPressed) {
        this.tryExecuteAttack(state, player, 'HEAVY', activeOpenDoors);
      }
      rt.wasPrimaryFireHeldLastTick = Boolean(input.isPrimaryFirePressed);
    } else if (input) {
      rt.wasPrimaryFireHeldLastTick = false;
    }

    // 6. Update procedural animation state
    player.economy.pilotAnimState = this.computePilotAnimState(player, rt);
  }

  public computePilotAnimState(
    player: PlayerSchema,
    rtInput?: PilotCombatRuntimeState
  ): PilotAnimStateId {
    const rt = rtInput ?? this.getOrCreateRuntime(player);
    if (player.economy.pilotIncapacitated) return 'INCAPACITATED';
    if (rt.hitFlashRemainingMs > 0) return 'HIT';
    if (player.economy.pilotDodgeRemainingMs > 0) return 'DODGE';
    if (player.parryStatus === 'WINDOW_ACTIVE') return 'PARRY';
    if (player.economy.pilotIsBlocking) return 'BLOCK';
    if (player.economy.pilotAttackCooldownRemainingMs > 0) return 'ATTACK';
    const speed = Math.hypot(player.vx, player.vy);
    if (speed > 155) return 'RUN';
    if (speed > 12) return 'WALK';
    return 'IDLE';
  }

  /**
   * Procesa acciones discretas de combate del piloto (PILOT_COMBAT_ACTION).
   */
  public handlePilotCombatAction(
    state: ArenaRoomState,
    player: PlayerSchema,
    payload: PilotCombatActionPayload,
    openDoorIds?: ReadonlySet<string>
  ): boolean {
    if (
      player.isDefeated ||
      player.controlMode !== 'PILOT' ||
      getInitialProtectionRemainingMs(state, player.sessionId) > 0
    ) {
      return false;
    }

    const activeOpenDoors =
      openDoorIds ?? this.computeOpenDoorsForState(state);

    if (payload.aimAngle !== undefined && Number.isFinite(payload.aimAngle)) {
      player.aimAngle = normalizeAngleRad(payload.aimAngle);
    }

    if (payload.action === 'REVIVE_INCAPACITATED') {
      return this.tryReviveSelfOrAlly(state, player, payload.targetId);
    }

    if (payload.action === 'TRIGGER_TRAINING_PULSE') {
      return this.triggerTrainingPulseAgainstPilot(
        state,
        player,
        payload.targetId,
        payload.aimAngle
      );
    }

    if (player.economy.pilotIncapacitated) {
      return false;
    }

    switch (payload.action) {
      case 'SWITCH_SLOT':
        return this.trySwitchSlot(
          player,
          payload.slotId ?? payload.slot ?? 'SLOT_1'
        );
      case 'START_BLOCK':
        return this.trySetBlockState(player, true);
      case 'STOP_BLOCK':
        return this.trySetBlockState(player, false);
      case 'PARRY':
        return this.tryActivateParry(player);
      case 'DODGE':
        return this.tryActivateDodge(
          state,
          player,
          payload.moveX ?? Math.cos(player.aimAngle),
          payload.moveY ?? Math.sin(player.aimAngle),
          activeOpenDoors
        );
      case 'RELOAD':
        return this.tryStartReload(player);
      case 'ATTACK_LIGHT':
        return this.tryExecuteAttack(state, player, 'LIGHT', activeOpenDoors);
      case 'ATTACK_HEAVY':
        return this.tryExecuteAttack(state, player, 'HEAVY', activeOpenDoors);
      case 'ATTACK_KICK':
        return this.tryExecuteAttack(state, player, 'KICK', activeOpenDoors);
      default:
        return false;
    }
  }

  public trySwitchSlot(
    player: PlayerSchema,
    targetSlot: PilotWeaponSlotId
  ): boolean {
    if (player.economy.pilotIncapacitated) return false;
    if (player.economy.pilotDodgeRemainingMs > 0) return false;

    // Solo permitir cambiar a ranuras con equipamiento desbloqueado y equipado (UNARMED siempre permitido)
    if (targetSlot === 'SLOT_1') {
      const firearmId = player.economy.equippedWeaponId;
      if (
        !firearmId ||
        !getPilotFirearmCombatSpecById(firearmId) ||
        !this.isEquipmentUnlocked(player, firearmId)
      ) {
        return false;
      }
    } else if (targetSlot === 'SLOT_2') {
      const meleeId = player.economy.equippedMeleeId;
      if (
        !meleeId ||
        !getPilotMeleeWeaponById(meleeId) ||
        !this.isEquipmentUnlocked(player, meleeId)
      ) {
        return false;
      }
    }

    const currentSlot = player.economy.activePilotWeaponSlot as PilotWeaponSlotId;
    if (currentSlot === targetSlot) {
      return true;
    }

    player.economy.activePilotWeaponSlot = targetSlot;
    player.economy.pilotIsBlocking = false;
    player.economy.pilotReloadRemainingMs = 0;
    player.economy.pilotComboStep = 0;
    player.economy.pilotComboWindowRemainingMs = 0;
    player.economy.pilotAttackCooldownRemainingMs = Math.max(
      player.economy.pilotAttackCooldownRemainingMs,
      PILOT_MOVEMENT_COMBAT_CONFIG.slotSwitchTransitionMs
    );
    return true;
  }

  public trySetBlockState(player: PlayerSchema, enable: boolean): boolean {
    const rt = this.getOrCreateRuntime(player);
    if (!enable) {
      player.economy.pilotIsBlocking = false;
      player.economy.pilotAnimState = this.computePilotAnimState(player, rt);
      return true;
    }

    if (
      player.economy.pilotIncapacitated ||
      player.economy.pilotDodgeRemainingMs > 0 ||
      player.parryStatus === 'WINDOW_ACTIVE' ||
      rt.guardBreakRemainingMs > 0 ||
      rt.staminaPrecise < PILOT_MOVEMENT_COMBAT_CONFIG.blockMinStaminaToStart
    ) {
      return false;
    }

    const slot = player.economy.activePilotWeaponSlot as PilotWeaponSlotId;
    if (slot === 'SLOT_2' && player.economy.equippedMeleeId) {
      const meleeSpec = getPilotMeleeWeaponById(player.economy.equippedMeleeId);
      if (meleeSpec && !meleeSpec.canBlock) {
        return false;
      }
    }

    player.economy.pilotIsBlocking = true;
    player.economy.pilotReloadRemainingMs = 0;
    player.economy.pilotAnimState = 'BLOCK';
    return true;
  }

  public tryActivateParry(player: PlayerSchema): boolean {
    const rt = this.getOrCreateRuntime(player);
    if (
      player.controlMode !== 'PILOT' ||
      player.economy.pilotIncapacitated ||
      player.economy.pilotDodgeRemainingMs > 0 ||
      player.parryStatus !== 'READY' ||
      rt.guardBreakRemainingMs > 0 ||
      rt.staminaPrecise < PILOT_MOVEMENT_COMBAT_CONFIG.parryStaminaCost
    ) {
      return false;
    }

    let parryBonusMs = 0;
    const slot = player.economy.activePilotWeaponSlot as PilotWeaponSlotId;
    if (slot === 'SLOT_2' && player.economy.equippedMeleeId) {
      const meleeSpec = getPilotMeleeWeaponById(player.economy.equippedMeleeId);
      if (meleeSpec) {
        if (!meleeSpec.canParry) {
          this.hooks.onActionFeedback(player.sessionId, {
            scope: 'PARRY',
            accepted: false,
            message: `${meleeSpec.name} es demasiado pesado para ejecutar Parada [E]. Usa Bloqueo o Esquiva.`,
          });
          return false;
        }
        parryBonusMs += meleeSpec.parryWindowBonusMs;
      }
    }

    if (player.economy.equippedShieldId === 'HARMONIC_DEFLECTOR') {
      parryBonusMs += 30;
    }

    this.consumeStamina(
      player,
      rt,
      PILOT_MOVEMENT_COMBAT_CONFIG.parryStaminaCost
    );
    player.economy.pilotIsBlocking = false;
    player.economy.pilotReloadRemainingMs = 0;
    player.parryStatus = 'WINDOW_ACTIVE';
    player.parryWindowRemainingMs =
      PILOT_MOVEMENT_COMBAT_CONFIG.parryActiveWindowMs + parryBonusMs;
    player.parryCooldownRemainingMs = 0;
    player.economy.pilotAnimState = 'PARRY';

    this.hooks.onCombatEvent({
      kind: 'PARRY_ACTIVATED',
      sessionId: player.sessionId,
      x: player.x,
      y: player.y,
    });
    return true;
  }

  public tryActivateDodge(
    state: ArenaRoomState,
    player: PlayerSchema,
    rawDirX: number,
    rawDirY: number,
    openDoorIds?: ReadonlySet<string>
  ): boolean {
    const rt = this.getOrCreateRuntime(player);
    if (
      player.controlMode !== 'PILOT' ||
      player.economy.pilotIncapacitated ||
      player.economy.pilotDodgeRemainingMs > 0 ||
      player.economy.pilotDodgeCooldownRemainingMs > 0
    ) {
      return false;
    }

    let staminaCost = PILOT_MOVEMENT_COMBAT_CONFIG.dodgeStaminaCost;
    if (player.economy.equippedUtilityId === 'MAG_GRAPPLE_HARNESS') {
      staminaCost = Math.max(14, Math.round(staminaCost * 0.82));
    }

    if (rt.staminaPrecise < staminaCost) {
      return false;
    }

    let dirX = rawDirX;
    let dirY = rawDirY;
    const mag = Math.hypot(dirX, dirY);
    if (mag > 0.01) {
      dirX /= mag;
      dirY /= mag;
    } else if (Math.hypot(player.vx, player.vy) > 5) {
      const vMag = Math.hypot(player.vx, player.vy);
      dirX = player.vx / vMag;
      dirY = player.vy / vMag;
    } else {
      dirX = Math.cos(player.aimAngle);
      dirY = Math.sin(player.aimAngle);
    }

    this.consumeStamina(player, rt, staminaCost);
    rt.dodgeDirX = dirX;
    rt.dodgeDirY = dirY;
    rt.dodgeEvasionRemainingMs =
      PILOT_MOVEMENT_COMBAT_CONFIG.dodgeEvasionWindowMs;

    player.economy.pilotIsBlocking = false;
    if (player.parryStatus === 'WINDOW_ACTIVE') {
      player.parryStatus = 'COOLDOWN';
      player.parryWindowRemainingMs = 0;
      player.parryCooldownRemainingMs =
        PILOT_MOVEMENT_COMBAT_CONFIG.parryFailCooldownMs;
    }
    player.economy.pilotComboStep = 0;
    player.economy.pilotComboWindowRemainingMs = 0;
    player.economy.pilotReloadRemainingMs = 0;
    player.economy.pilotDodgeRemainingMs =
      PILOT_MOVEMENT_COMBAT_CONFIG.dodgeDurationMs;
    player.economy.pilotDodgeCooldownRemainingMs =
      PILOT_MOVEMENT_COMBAT_CONFIG.dodgeCooldownMs;
    player.economy.pilotAnimState = 'DODGE';

    const activeOpenDoors =
      openDoorIds ?? this.computeOpenDoorsForState(state);
    const immediateStepPx = 30;
    const dodgeVx = dirX * PILOT_MOVEMENT_COMBAT_CONFIG.dodgeSpeedPxPerSec;
    const dodgeVy = dirY * PILOT_MOVEMENT_COMBAT_CONFIG.dodgeSpeedPxPerSec;
    const resolved = resolvePilotStationCollisions(
      player.x,
      player.y,
      player.x + dirX * immediateStepPx,
      player.y + dirY * immediateStepPx,
      PILOT_RADIUS_PX,
      activeOpenDoors,
      dodgeVx,
      dodgeVy
    );
    player.x = Math.round(resolved.x * 100) / 100;
    player.y = Math.round(resolved.y * 100) / 100;
    player.vx = Math.round(resolved.vx * 100) / 100;
    player.vy = Math.round(resolved.vy * 100) / 100;

    this.hooks.onCombatEvent({
      kind: 'PILOT_DODGE',
      sessionId: player.sessionId,
      x: player.x,
      y: player.y,
      angleRad: Math.atan2(dirY, dirX),
    });

    return true;
  }

  public tryStartReload(player: PlayerSchema): boolean {
    if (
      player.controlMode !== 'PILOT' ||
      player.economy.pilotIncapacitated ||
      player.economy.pilotReloadRemainingMs > 0 ||
      player.economy.pilotDodgeRemainingMs > 0
    ) {
      return false;
    }

    const firearmSpec = getPilotFirearmCombatSpecById(
      player.economy.equippedWeaponId
    );
    if (!firearmSpec || !this.isEquipmentUnlocked(player, firearmSpec.id)) {
      return false;
    }

    if (player.economy.pilotMagAmmo >= firearmSpec.magazineCapacity) {
      return false;
    }
    if (player.economy.configuredAmmoReserve <= 0) {
      return false;
    }

    player.economy.pilotIsBlocking = false;
    player.economy.pilotReloadRemainingMs = firearmSpec.reloadDurationMs;
    return true;
  }

  private completeFirearmReload(player: PlayerSchema): void {
    const firearmSpec = getPilotFirearmCombatSpecById(
      player.economy.equippedWeaponId
    );
    if (!firearmSpec) return;

    const needed = Math.max(
      0,
      firearmSpec.magazineCapacity - player.economy.pilotMagAmmo
    );
    const available = Math.max(0, player.economy.configuredAmmoReserve);
    const loaded = Math.min(needed, available);
    if (loaded > 0) {
      player.economy.pilotMagAmmo += loaded;
      player.economy.configuredAmmoReserve -= loaded;
    }
  }

  /**
   * Ejecuta un ataque autoritativo del piloto según su ranura activa (SLOT_1, SLOT_2 o UNARMED)
   * y el tipo de entrada (LIGHT, HEAVY o KICK).
   */
  public tryExecuteAttack(
    state: ArenaRoomState,
    player: PlayerSchema,
    inputKind: PilotAttackInputKind,
    openDoorIds?: ReadonlySet<string>
  ): boolean {
    const rt = this.getOrCreateRuntime(player);
    if (
      player.controlMode !== 'PILOT' ||
      player.isDefeated ||
      player.combatBlocked ||
      player.economy.pilotIncapacitated ||
      player.economy.pilotDodgeRemainingMs > 0 ||
      player.parryStatus === 'WINDOW_ACTIVE' ||
      player.economy.pilotAttackCooldownRemainingMs > 0
    ) {
      return false;
    }

    const activeOpenDoors =
      openDoorIds ?? this.computeOpenDoorsForState(state);

    player.economy.pilotIsBlocking = false;

    if (inputKind === 'KICK') {
      return this.executeUnarmedAttack(
        state,
        player,
        rt,
        'UNARMED_KICK',
        activeOpenDoors
      );
    }

    const slot = (player.economy.activePilotWeaponSlot ||
      'SLOT_1') as PilotWeaponSlotId;

    if (slot === 'SLOT_1') {
      const weaponId = player.economy.equippedWeaponId;
      const firearmSpec = getPilotFirearmCombatSpecById(weaponId);
      if (firearmSpec && this.isEquipmentUnlocked(player, firearmSpec.id)) {
        if (inputKind === 'HEAVY') {
          return this.executeUnarmedAttack(
            state,
            player,
            rt,
            'UNARMED_HEAVY_STRIKE',
            activeOpenDoors
          );
        }
        return this.executeFirearmShot(
          state,
          player,
          firearmSpec.id,
          activeOpenDoors
        );
      }
      return this.executeUnarmedAttack(
        state,
        player,
        rt,
        inputKind === 'HEAVY' ? 'UNARMED_HEAVY_STRIKE' : 'UNARMED_LIGHT_PUNCH',
        activeOpenDoors
      );
    }

    if (slot === 'SLOT_2') {
      const meleeId = player.economy.equippedMeleeId;
      const meleeSpec = getPilotMeleeWeaponById(meleeId);
      if (meleeSpec && this.isEquipmentUnlocked(player, meleeSpec.id)) {
        return this.executeMeleeWeaponAttack(
          state,
          player,
          rt,
          meleeSpec.id,
          inputKind === 'HEAVY' ? 'HEAVY' : 'LIGHT',
          activeOpenDoors
        );
      }
      return this.executeUnarmedAttack(
        state,
        player,
        rt,
        inputKind === 'HEAVY' ? 'UNARMED_HEAVY_STRIKE' : 'UNARMED_LIGHT_PUNCH',
        activeOpenDoors
      );
    }

    return this.executeUnarmedAttack(
      state,
      player,
      rt,
      inputKind === 'HEAVY' ? 'UNARMED_HEAVY_STRIKE' : 'UNARMED_LIGHT_PUNCH',
      activeOpenDoors
    );
  }

  private executeUnarmedAttack(
    state: ArenaRoomState,
    player: PlayerSchema,
    rt: PilotCombatRuntimeState,
    attackId: 'UNARMED_LIGHT_PUNCH' | 'UNARMED_HEAVY_STRIKE' | 'UNARMED_KICK',
    openDoorIds: ReadonlySet<string>
  ): boolean {
    const attackCfg = getPilotUnarmedAttackById(attackId);
    if (rt.staminaPrecise < attackCfg.staminaCost) {
      return false;
    }

    this.consumeStamina(player, rt, attackCfg.staminaCost);
    player.economy.pilotReloadRemainingMs = 0;

    let nextComboStep = 1;
    if (
      player.economy.pilotComboWindowRemainingMs > 0 &&
      player.economy.pilotComboStep > 0 &&
      player.economy.pilotComboStep <
        PILOT_MOVEMENT_COMBAT_CONFIG.comboMaxChainStep
    ) {
      nextComboStep = player.economy.pilotComboStep + 1;
    }

    const stepSpec = getPilotComboStepSpec(nextComboStep);
    const isHeavyFinisher =
      stepSpec.isHeavyFinisher || attackId === 'UNARMED_HEAVY_STRIKE';
    const finalDamage = Math.round(attackCfg.damage * stepSpec.damageMultiplier);
    const finalRange = Math.round(attackCfg.rangePx * stepSpec.rangeMultiplier);
    const finalKnockback = Math.round(
      attackCfg.knockbackPx * stepSpec.knockbackMultiplier
    );
    const finalInterrupt = isHeavyFinisher
      ? Math.max(3, attackCfg.interruptPower + 2)
      : attackCfg.interruptPower;
    const finalCooldownMs = isHeavyFinisher
      ? Math.round(attackCfg.cooldownMs * 1.32)
      : attackCfg.cooldownMs;

    player.economy.pilotComboStep = nextComboStep;
    player.economy.pilotComboWindowRemainingMs =
      nextComboStep >= PILOT_MOVEMENT_COMBAT_CONFIG.comboMaxChainStep
        ? 0
        : PILOT_MOVEMENT_COMBAT_CONFIG.comboChainWindowMs;
    player.economy.pilotActiveAttackId = isHeavyFinisher
      ? `${attackCfg.id}_FINISHER`
      : attackCfg.id;
    player.economy.pilotAttackCooldownRemainingMs = finalCooldownMs;
    player.economy.pilotAnimState = 'ATTACK';

    this.applyDirectionalCloseRangeHit(
      state,
      player,
      finalDamage,
      finalRange,
      attackCfg.hitArcRad,
      finalKnockback,
      finalInterrupt,
      attackCfg.id,
      openDoorIds,
      true,
      isHeavyFinisher
    );

    this.hooks.onCombatEvent({
      kind: 'PILOT_ATTACK_UNARMED',
      sessionId: player.sessionId,
      x: player.x,
      y: player.y,
      angleRad: player.aimAngle,
      radiusPx: finalRange,
      amount: finalDamage,
      weaponId: attackCfg.id,
      comboStep: nextComboStep,
      isHeavyFinisher,
      isMeleeHit: true,
      label: isHeavyFinisher
        ? `GOLPE FUERTE (Combo ${nextComboStep}/4)`
        : `${attackCfg.name} (${nextComboStep}/4)`,
    });

    return true;
  }

  private executeMeleeWeaponAttack(
    state: ArenaRoomState,
    player: PlayerSchema,
    rt: PilotCombatRuntimeState,
    meleeId: string,
    mode: 'LIGHT' | 'HEAVY',
    openDoorIds: ReadonlySet<string>
  ): boolean {
    const meleeSpec = getPilotMeleeWeaponById(meleeId);
    if (!meleeSpec) return false;

    const energyCost =
      mode === 'HEAVY'
        ? meleeSpec.heavyEnergyCost
        : meleeSpec.lightEnergyCost;
    if (rt.staminaPrecise < energyCost) {
      return false;
    }

    this.consumeStamina(player, rt, energyCost);
    player.economy.pilotReloadRemainingMs = 0;

    let nextComboStep = 1;
    if (
      player.economy.pilotComboWindowRemainingMs > 0 &&
      player.economy.pilotComboStep > 0 &&
      player.economy.pilotComboStep <
        PILOT_MOVEMENT_COMBAT_CONFIG.comboMaxChainStep
    ) {
      nextComboStep = player.economy.pilotComboStep + 1;
    }

    const stepSpec = getPilotComboStepSpec(nextComboStep);
    const isHeavyFinisher = stepSpec.isHeavyFinisher || mode === 'HEAVY';
    const baseDamage =
      mode === 'HEAVY' ? meleeSpec.heavyDamage : meleeSpec.lightDamage;
    const finalDamage = Math.round(
      baseDamage *
        (mode === 'HEAVY' && stepSpec.isHeavyFinisher
          ? 1.35
          : stepSpec.damageMultiplier)
    );
    const finalRange = Math.round(meleeSpec.rangePx * stepSpec.rangeMultiplier);
    const cooldownMs = isHeavyFinisher
      ? Math.max(meleeSpec.lightCooldownMs, Math.round(meleeSpec.heavyCooldownMs * 0.92))
      : meleeSpec.lightCooldownMs;
    const knockbackPx = Math.round(
      meleeSpec.knockbackPx *
        (isHeavyFinisher ? Math.max(1.65, stepSpec.knockbackMultiplier) : stepSpec.knockbackMultiplier)
    );
    const interruptPower = isHeavyFinisher
      ? meleeSpec.interruptPower + 2
      : meleeSpec.interruptPower;

    player.economy.pilotComboStep = nextComboStep;
    player.economy.pilotComboWindowRemainingMs =
      nextComboStep >= PILOT_MOVEMENT_COMBAT_CONFIG.comboMaxChainStep
        ? 0
        : PILOT_MOVEMENT_COMBAT_CONFIG.comboChainWindowMs;
    player.economy.pilotActiveAttackId = isHeavyFinisher
      ? `${meleeSpec.id}_FINISHER`
      : `${meleeSpec.id}_${mode}`;
    player.economy.pilotAttackCooldownRemainingMs = cooldownMs;
    player.economy.pilotAnimState = 'ATTACK';

    this.applyDirectionalCloseRangeHit(
      state,
      player,
      finalDamage,
      finalRange,
      meleeSpec.impactArcRad,
      knockbackPx,
      interruptPower,
      meleeSpec.id,
      openDoorIds,
      true,
      isHeavyFinisher
    );

    this.hooks.onCombatEvent({
      kind: 'PILOT_MELEE_SWING',
      sessionId: player.sessionId,
      x: player.x,
      y: player.y,
      angleRad: player.aimAngle,
      radiusPx: finalRange,
      amount: finalDamage,
      colorHex: isHeavyFinisher ? '#fbbf24' : meleeSpec.bladeColorHex,
      weaponId: meleeSpec.id,
      comboStep: nextComboStep,
      isHeavyFinisher,
      isMeleeHit: true,
      label: isHeavyFinisher
        ? `${meleeSpec.name} · GOLPE FUERTE (${nextComboStep}/4)`
        : `${meleeSpec.name} (${nextComboStep}/4)`,
    });

    return true;
  }

  private executeFirearmShot(
    state: ArenaRoomState,
    player: PlayerSchema,
    weaponId: 'PULSE_CARBINE' | 'ION_SCATTERGUN' | 'PRECISION_RAIL_PISTOL',
    openDoorIds: ReadonlySet<string>
  ): boolean {
    const firearmSpec = getPilotFirearmCombatSpecById(weaponId);
    if (!firearmSpec) return false;

    if (player.economy.pilotReloadRemainingMs > 0) {
      return false;
    }

    if (player.economy.pilotMagAmmo <= 0) {
      if (player.economy.configuredAmmoReserve > 0) {
        this.tryStartReload(player);
      }
      return false;
    }

    const ammoMod = getPilotAmmoCombatModifierById(
      player.economy.configuredAmmoType
    );

    player.economy.pilotMagAmmo = Math.max(0, player.economy.pilotMagAmmo - 1);
    player.economy.pilotActiveAttackId = `${firearmSpec.id}_SHOT`;
    player.economy.pilotAttackCooldownRemainingMs = firearmSpec.cooldownMs;
    player.economy.pilotComboStep = 0;
    player.economy.pilotComboWindowRemainingMs = 0;
    player.economy.pilotAnimState = 'ATTACK';

    if (
      player.economy.pilotMagAmmo === 0 &&
      player.economy.configuredAmmoReserve > 0
    ) {
      player.economy.pilotReloadRemainingMs = firearmSpec.reloadDurationMs;
    }

    const damagePerPellet = Math.max(
      1,
      Math.round(firearmSpec.baseDamage * ammoMod.damageMultiplier)
    );
    const projSpeed = Math.round(
      firearmSpec.projectileSpeedPxPerSec * ammoMod.projectileSpeedMultiplier
    );
    const effectiveSpread = firearmSpec.baseSpreadRad * ammoMod.spreadMultiplier;
    const muzzleDist = 18;
    const spawnX = player.x + Math.cos(player.aimAngle) * muzzleDist;
    const spawnY = player.y + Math.sin(player.aimAngle) * muzzleDist;

    for (let i = 0; i < firearmSpec.pelletCount; i += 1) {
      let angleOffset = 0;
      if (firearmSpec.pelletCount > 1) {
        const t =
          firearmSpec.pelletCount === 1
            ? 0
            : i / (firearmSpec.pelletCount - 1) - 0.5;
        angleOffset = t * effectiveSpread;
      } else if (effectiveSpread > 0) {
        const phase = ((this.nextPilotProjSeq % 5) - 2) / 2;
        angleOffset = phase * effectiveSpread * 0.5;
      }

      const shotAngle = normalizeAngleRad(player.aimAngle + angleOffset);
      const projId = `PILOT_BULLET_${this.nextPilotProjSeq++}`;
      const proj = new ProjectileSchema();
      proj.id = projId;
      proj.ownerSessionId = player.sessionId;
      proj.faction = 'PILOT';
      proj.x = spawnX;
      proj.y = spawnY;
      proj.vx = Math.cos(shotAngle) * projSpeed;
      proj.vy = Math.sin(shotAngle) * projSpeed;
      proj.radius = firearmSpec.projectileRadiusPx;
      proj.colorHex = ammoMod.colorHex || firearmSpec.muzzleColorHex;
      proj.shape =
        firearmSpec.id === 'PRECISION_RAIL_PISTOL' ? 'DIAMOND' : 'CIRCLE';
      proj.trailLength =
        firearmSpec.id === 'PRECISION_RAIL_PISTOL' ? 24 : 14;
      proj.isDevastator = false;

      state.projectiles.set(projId, proj);
      this.pilotProjectiles.set(projId, {
        id: projId,
        ownerSessionId: player.sessionId,
        damage: damagePerPellet,
        knockbackPx: 6 + ammoMod.knockbackBonusPx,
        maxRangePx: firearmSpec.rangePx,
        traveledPx: 0,
        weaponId: firearmSpec.id,
        ammoType: ammoMod.id,
      });
    }

    if (firearmSpec.recoilKickPx > 0) {
      const recoilTargetX =
        player.x - Math.cos(player.aimAngle) * firearmSpec.recoilKickPx;
      const recoilTargetY =
        player.y - Math.sin(player.aimAngle) * firearmSpec.recoilKickPx;
      const resolved = resolvePilotStationCollisions(
        player.x,
        player.y,
        recoilTargetX,
        recoilTargetY,
        PILOT_RADIUS_PX,
        openDoorIds,
        player.vx,
        player.vy
      );
      player.x = Math.round(resolved.x * 100) / 100;
      player.y = Math.round(resolved.y * 100) / 100;
    }

    this.hooks.onCombatEvent({
      kind: 'PILOT_SHOT_FIRED',
      sessionId: player.sessionId,
      x: spawnX,
      y: spawnY,
      angleRad: player.aimAngle,
      colorHex: ammoMod.colorHex || firearmSpec.muzzleColorHex,
      weaponId: firearmSpec.id,
      label: firearmSpec.name,
    });

    if (this.groundEnemySystem) {
      this.groundEnemySystem.notifySoundEvent(state, player.x, player.y, 1);
    }

    return true;
  }

  private applyDirectionalCloseRangeHit(
    state: ArenaRoomState,
    player: PlayerSchema,
    damage: number,
    rangePx: number,
    hitArcRad: number,
    knockbackPx: number,
    interruptPower: number,
    weaponId: string,
    openDoorIds: ReadonlySet<string>,
    isMeleeHit: boolean = true,
    isHeavyFinisher: boolean = false
  ): number {
    let hitsCount = 0;
    const halfArc = hitArcRad * 0.5;

    this.trainingTargets.forEach((target) => {
      if (target.status === 'RECONSTRUCTING' || target.hp <= 0) {
        return;
      }

      const dist = distanceBetween(player.x, player.y, target.x, target.y);
      const effectiveReach = rangePx + target.radiusPx;
      if (dist > effectiveReach) {
        return;
      }

      const angleToTarget = Math.atan2(
        target.y - player.y,
        target.x - player.x
      );
      const angleDiff = Math.abs(
        shortestAngleDeltaRad(player.aimAngle, angleToTarget)
      );
      if (dist > target.radiusPx + 14 && angleDiff > halfArc) {
        return;
      }

      if (
        isSegmentBlockedByStationObstacle(
          player.x,
          player.y,
          target.x,
          target.y,
          openDoorIds
        )
      ) {
        return;
      }

      this.damageTrainingTarget(
        state,
        target,
        player.sessionId,
        damage,
        angleToTarget,
        knockbackPx,
        interruptPower,
        weaponId,
        isMeleeHit,
        isHeavyFinisher
      );
      hitsCount += 1;
    });

    // Etapa 5.2 — Impactos cuerpo a cuerpo contra barreras e individuos de enemigos terrestres
    if (this.groundEnemySystem) {
      const groundSystem = this.groundEnemySystem;
      const barriers = Array.from(groundSystem.getBarriers().values());

      for (const barrier of barriers) {
        if (barrier.hp <= 0 || barrier.remainingMs <= 0) continue;
        const dist = distanceBetween(player.x, player.y, barrier.x, barrier.y);
        if (dist > rangePx + barrier.widthPx * 0.5) continue;
        const angleToBarrier = Math.atan2(
          barrier.y - player.y,
          barrier.x - player.x
        );
        const angleDiff = Math.abs(
          shortestAngleDeltaRad(player.aimAngle, angleToBarrier)
        );
        if (dist > 28 && angleDiff > halfArc) continue;
        if (
          isSegmentBlockedByStationObstacle(
            player.x,
            player.y,
            barrier.x,
            barrier.y,
            openDoorIds
          )
        ) {
          continue;
        }
        groundSystem.damageEngineerBarrier(
          state,
          barrier.id,
          damage,
          player.sessionId
        );
        hitsCount += 1;
      }

      state.groundEnemies.forEach((enemy) => {
        if (enemy.hp <= 0) return;
        const rt = groundSystem.getEnemyRuntimes().get(enemy.id);
        const enemyRadius = rt?.spec.radiusPx ?? 16;
        const dist = distanceBetween(player.x, player.y, enemy.x, enemy.y);
        if (dist > rangePx + enemyRadius) {
          return;
        }
        const angleToEnemy = Math.atan2(
          enemy.y - player.y,
          enemy.x - player.x
        );
        const angleDiff = Math.abs(
          shortestAngleDeltaRad(player.aimAngle, angleToEnemy)
        );
        if (dist > enemyRadius + 14 && angleDiff > halfArc) {
          return;
        }
        if (
          isSegmentBlockedByStationObstacle(
            player.x,
            player.y,
            enemy.x,
            enemy.y,
            openDoorIds
          )
        ) {
          return;
        }
        groundSystem.applyDamageToGroundEnemy(
          state,
          enemy.id,
          damage,
          player.sessionId,
          angleToEnemy,
          knockbackPx,
          interruptPower,
          weaponId,
          openDoorIds,
          isMeleeHit,
          isHeavyFinisher
        );
        hitsCount += 1;
      });
    }

    return hitsCount;
  }

  private damageTrainingTarget(
    state: ArenaRoomState,
    target: TrainingTargetServerRuntime,
    attackerSessionId: string,
    damage: number,
    hitAngleRad: number,
    knockbackPx: number,
    interruptPower: number,
    weaponId: string,
    isMeleeHit: boolean = false,
    isHeavyFinisher: boolean = false
  ): void {
    const applied = Math.max(1, Math.round(damage));
    target.hp = Math.max(0, target.hp - applied);
    target.lastHitAtMs = Date.now();

    if (knockbackPx > 0) {
      const nextX = target.x + Math.cos(hitAngleRad) * knockbackPx;
      const nextY = target.y + Math.sin(hitAngleRad) * knockbackPx;
      const offsetFromAnchor = distanceBetween(
        target.anchorX,
        target.anchorY,
        nextX,
        nextY
      );
      if (offsetFromAnchor <= target.maxDisplacementPx) {
        target.x = nextX;
        target.y = nextY;
      } else {
        const ang = Math.atan2(nextY - target.anchorY, nextX - target.anchorX);
        target.x = target.anchorX + Math.cos(ang) * target.maxDisplacementPx;
        target.y = target.anchorY + Math.sin(ang) * target.maxDisplacementPx;
      }
    }

    if (target.hp <= 0) {
      target.status = 'RECONSTRUCTING';
      const cfg = STATION_TRAINING_TARGETS_CATALOG.find(
        (c) => c.id === target.id
      );
      target.respawnRemainingMs = cfg?.respawnDelayMs ?? 2500;
    } else if (interruptPower >= 2) {
      target.status = 'STUNNED';
      target.stunRemainingMs = 900 + interruptPower * 250;
    }

    this.syncTrainingTargetsToSchema(state);

    this.hooks.onCombatEvent({
      kind: 'TRAINING_TARGET_HIT',
      sessionId: attackerSessionId,
      enemyId: target.id,
      x: target.x,
      y: target.y,
      amount: applied,
      targetKind: 'TRAINING_TARGET',
      weaponId,
      isMeleeHit,
      isHeavyFinisher,
      label: `${target.id} -${applied} HP`,
    });
    this.hooks.onTrainingTargetHit?.(state, attackerSessionId);
  }

  /**
   * Actualiza los proyectiles disparados por armas de fuego de pilotos y los objetivos de entrenamiento.
   */
  public stepPilotProjectilesAndTrainingTargets(
    state: ArenaRoomState,
    deltaTimeMs: number,
    openDoorIds?: ReadonlySet<string>,
    openBreachPassages?: readonly AxisAlignedRect[]
  ): void {
    const dtSec = deltaTimeMs / 1000;

    // 1. Step training targets recovery / spring back to anchor
    let targetsDirty = false;
    this.trainingTargets.forEach((target) => {
      if (target.status === 'RECONSTRUCTING') {
        if (target.respawnRemainingMs > deltaTimeMs) {
          target.respawnRemainingMs -= deltaTimeMs;
        } else {
          target.respawnRemainingMs = 0;
          target.hp = target.maxHp;
          target.x = target.anchorX;
          target.y = target.anchorY;
          target.status = 'ACTIVE';
          targetsDirty = true;
        }
      } else {
        if (target.status === 'STUNNED') {
          if (target.stunRemainingMs > deltaTimeMs) {
            target.stunRemainingMs -= deltaTimeMs;
          } else {
            target.stunRemainingMs = 0;
            target.status = 'ACTIVE';
            targetsDirty = true;
          }
        }
        const distAnchor = distanceBetween(
          target.x,
          target.y,
          target.anchorX,
          target.anchorY
        );
        if (distAnchor > 1) {
          const pull = Math.min(distAnchor, 28 * dtSec);
          const ang = Math.atan2(
            target.anchorY - target.y,
            target.anchorX - target.x
          );
          target.x += Math.cos(ang) * pull;
          target.y += Math.sin(ang) * pull;
          targetsDirty = true;
        }
      }
    });

    if (targetsDirty) {
      this.syncTrainingTargetsToSchema(state);
    }

    // 2. Step PILOT faction projectiles
    if (this.pilotProjectiles.size === 0) {
      return;
    }

    const activeOpenDoors =
      openDoorIds ?? this.computeOpenDoorsForState(state);
    const activeOpenBreaches =
      openBreachPassages ?? this.groundEnemySystem?.getActiveOpenBreachPassages();

    const toRemove: string[] = [];
    this.pilotProjectiles.forEach((meta, projId) => {
      const proj = state.projectiles.get(projId);
      if (!proj) {
        toRemove.push(projId);
        return;
      }

      const prevX = proj.x;
      const prevY = proj.y;
      const nextX = prevX + proj.vx * dtSec;
      const nextY = prevY + proj.vy * dtSec;
      const stepDist = distanceBetween(prevX, prevY, nextX, nextY);
      meta.traveledPx += stepDist;

      // Check wall / closed door / station combat perimeter boundary collision
      if (
        !isPointInsideGroundCombatBounds(nextX, nextY) ||
        isSegmentBlockedByStationObstacle(
          prevX,
          prevY,
          nextX,
          nextY,
          activeOpenDoors,
          activeOpenBreaches
        )
      ) {
        this.hooks.onCombatEvent({
          kind: 'PROJECTILE_IMPACT',
          sessionId: meta.ownerSessionId,
          x: prevX,
          y: prevY,
          colorHex: proj.colorHex,
        });
        toRemove.push(projId);
        return;
      }

      // Etapa 5.2 — Impacto de proyectil de piloto contra barreras energéticas de Ingeniero de Apoyo
      if (this.groundEnemySystem) {
        const hitBarrier = isSegmentBlockedByGroundBarrier(
          prevX,
          prevY,
          nextX,
          nextY,
          this.groundEnemySystem.getBarriers().values()
        );
        if (hitBarrier) {
          this.groundEnemySystem.damageEngineerBarrier(
            state,
            hitBarrier.id,
            meta.damage,
            meta.ownerSessionId
          );
          toRemove.push(projId);
          return;
        }
      }

      proj.x = nextX;
      proj.y = nextY;

      let hitTarget = false;
      this.trainingTargets.forEach((target) => {
        if (hitTarget || target.status === 'RECONSTRUCTING' || target.hp <= 0) {
          return;
        }
        const hitRad = target.radiusPx + proj.radius;
        const distSq = pointToSegmentDistanceSq2D(
          target.x,
          target.y,
          prevX,
          prevY,
          nextX,
          nextY
        );
        if (distSq <= hitRad * hitRad) {
          hitTarget = true;
          const hitAngle = Math.atan2(proj.vy, proj.vx);
          this.damageTrainingTarget(
            state,
            target,
            meta.ownerSessionId,
            meta.damage,
            hitAngle,
            meta.knockbackPx,
            1,
            meta.weaponId
          );
        }
      });

      // Etapa 5.2 — Impacto continuo (swept) de proyectil de piloto contra enemigos terrestres
      if (!hitTarget && this.groundEnemySystem) {
        const groundSystem = this.groundEnemySystem;
        state.groundEnemies.forEach((enemy) => {
          if (hitTarget || enemy.hp <= 0) return;
          const rt = groundSystem.getEnemyRuntimes().get(enemy.id);
          const enemyRadius = rt?.spec.radiusPx ?? 16;
          const hitRad = enemyRadius + proj.radius;
          const distSq = pointToSegmentDistanceSq2D(
            enemy.x,
            enemy.y,
            prevX,
            prevY,
            nextX,
            nextY
          );
          if (distSq <= hitRad * hitRad) {
            hitTarget = true;
            const hitAngle = Math.atan2(proj.vy, proj.vx);
            groundSystem.applyDamageToGroundEnemy(
              state,
              enemy.id,
              meta.damage,
              meta.ownerSessionId,
              hitAngle,
              meta.knockbackPx,
              meta.weaponId === 'ARC_SCATTERGUN' ? 2 : 1,
              meta.weaponId,
              activeOpenDoors
            );
          }
        });
      }

      if (hitTarget || meta.traveledPx >= meta.maxRangePx) {
        toRemove.push(projId);
      }
    });

    for (const projId of toRemove) {
      this.pilotProjectiles.delete(projId);
      state.projectiles.delete(projId);
    }
  }

  /**
   * Aplica daño autoritativo a un piloto a pie evaluando:
   * 1. Ventana de evasión durante Esquiva (Dodge)
   * 2. Ventana activa de Parada (Parry [E]) frontal
   * 3. Reducción de daño por Bloqueo frontal (sin proteger la espalda) y consumo de energía
   * 4. Interrupción de combo / recarga al recibir daño directo
   * 5. Estado de incapacitación temporal cuando pilotCurrentHp llega a 0 (sin muerte permanente ni pérdida de equipo)
   */
  public applyAuthoritativeDamageToPilot(
    state: ArenaRoomState,
    player: PlayerSchema,
    rawDamage: number,
    sourceName: string,
    attackOriginPos?: { x: number; y: number },
    attackerTargetId?: string
  ): {
    applied: boolean;
    evadedByDodge: boolean;
    parried: boolean;
    blocked: boolean;
    finalDamage: number;
    incapacitated: boolean;
  } {
    if (
      player.isDefeated ||
      getInitialProtectionRemainingMs(state, player.sessionId) > 0 ||
      player.controlMode !== 'PILOT' ||
      player.economy.pilotIncapacitated ||
      rawDamage <= 0
    ) {
      return {
        applied: false,
        evadedByDodge: false,
        parried: false,
        blocked: false,
        finalDamage: 0,
        incapacitated: player.economy.pilotIncapacitated,
      };
    }

    const rt = this.getOrCreateRuntime(player);

    if (
      player.economy.pilotDodgeRemainingMs > 0 ||
      rt.dodgeEvasionRemainingMs > 0
    ) {
      return {
        applied: false,
        evadedByDodge: true,
        parried: false,
        blocked: false,
        finalDamage: 0,
        incapacitated: false,
      };
    }

    const incomingAngleToSource = attackOriginPos
      ? Math.atan2(attackOriginPos.y - player.y, attackOriginPos.x - player.x)
      : player.aimAngle;
    const angleDiff = Math.abs(
      shortestAngleDeltaRad(player.aimAngle, incomingAngleToSource)
    );

    if (
      player.parryStatus === 'WINDOW_ACTIVE' &&
      angleDiff <= PILOT_MOVEMENT_COMBAT_CONFIG.parryHalfAngleRad
    ) {
      player.parryStatus = 'PERFECT_TRIGGERED';
      player.parryWindowRemainingMs = 0;
      player.parryCooldownRemainingMs =
        PILOT_MOVEMENT_COMBAT_CONFIG.parrySuccessCooldownMs;
      player.parryPerfectCount += 1;

      if (attackerTargetId) {
        const target = this.trainingTargets.get(attackerTargetId);
        if (target && target.status === 'ACTIVE') {
          target.status = 'STUNNED';
          target.stunRemainingMs =
            PILOT_MOVEMENT_COMBAT_CONFIG.parryCounterStunMs;
          this.syncTrainingTargetsToSchema(state);
        }
        if (this.groundEnemySystem) {
          const enemyRt = this.groundEnemySystem
            .getEnemyRuntimes()
            .get(attackerTargetId);
          const enemySchema = state.groundEnemies.get(attackerTargetId);
          if (enemyRt && enemySchema && enemySchema.hp > 0) {
            this.groundEnemySystem.stunGroundEnemy(
              state,
              enemyRt,
              enemySchema,
              PILOT_MOVEMENT_COMBAT_CONFIG.parryCounterStunMs,
              player.sessionId
            );
          }
        }
      }

      this.hooks.onCombatEvent({
        kind: 'PILOT_PARRY_SUCCESS',
        sessionId: player.sessionId,
        x: player.x,
        y: player.y,
        angleRad: incomingAngleToSource,
        label: '¡PARADA PERFECTA!',
      });

      return {
        applied: false,
        evadedByDodge: false,
        parried: true,
        blocked: false,
        finalDamage: 0,
        incapacitated: false,
      };
    }

    let effectiveDamage = rawDamage;
    let wasBlocked = false;
    if (
      player.economy.pilotIsBlocking &&
      rt.staminaPrecise > 0 &&
      angleDiff <= PILOT_MOVEMENT_COMBAT_CONFIG.blockHalfAngleRad
    ) {
      wasBlocked = true;
      let reductionPct =
        PILOT_MOVEMENT_COMBAT_CONFIG.blockBaseDamageReductionPct;

      if (player.economy.equippedShieldId === 'AEGIS_KINETIC_VEST') {
        reductionPct += 10;
      } else if (player.economy.equippedShieldId === 'HARMONIC_DEFLECTOR') {
        reductionPct += 14;
      } else if (player.economy.equippedShieldId === 'REACTIVE_BULWARK_SUIT') {
        reductionPct += 22;
      }

      if (
        player.economy.activePilotWeaponSlot === 'SLOT_2' &&
        player.economy.equippedMeleeId
      ) {
        const meleeSpec = getPilotMeleeWeaponById(
          player.economy.equippedMeleeId
        );
        if (meleeSpec && meleeSpec.canBlock) {
          reductionPct += meleeSpec.blockReductionBonusPct;
        }
      }

      reductionPct = clamp(reductionPct, 10, 90);
      const mitigated = rawDamage * (reductionPct / 100);
      effectiveDamage = Math.max(1, Math.round(rawDamage - mitigated));

      const staminaCost =
        mitigated *
        PILOT_MOVEMENT_COMBAT_CONFIG.blockStaminaCostPerDamagePoint;
      this.consumeStamina(player, rt, staminaCost);

      if (rt.staminaPrecise <= 0.5) {
        player.economy.pilotIsBlocking = false;
        rt.guardBreakRemainingMs =
          PILOT_MOVEMENT_COMBAT_CONFIG.blockGuardBreakRecoveryMs;
      }

      this.hooks.onCombatEvent({
        kind: 'PILOT_BLOCK_HIT',
        sessionId: player.sessionId,
        x: player.x,
        y: player.y,
        amount: effectiveDamage,
        angleRad: incomingAngleToSource,
        label: `BLOQUEO (-${Math.round(reductionPct)}%)`,
      });
    } else {
      player.economy.pilotComboStep = 0;
      player.economy.pilotComboWindowRemainingMs = 0;
      player.economy.pilotReloadRemainingMs = 0;
      rt.hitFlashRemainingMs = 240;
    }

    const appliedDamage = Math.max(1, Math.round(effectiveDamage));
    player.pilotCurrentHp = Math.max(0, player.pilotCurrentHp - appliedDamage);
    player.currentHp = player.pilotCurrentHp;
    player.maxHp = player.pilotMaxHp;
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

    let incapacitated = false;
    if (player.pilotCurrentHp <= 0) {
      incapacitated = true;
      player.economy.pilotIncapacitated = true;
      player.economy.pilotRecoveryRemainingMs =
        PILOT_MOVEMENT_COMBAT_CONFIG.incapacitatedRecoveryDurationMs;
      player.economy.pilotIsBlocking = false;
      player.economy.pilotDodgeRemainingMs = 0;
      player.economy.pilotReloadRemainingMs = 0;
      player.economy.pilotComboStep = 0;
      player.economy.pilotComboWindowRemainingMs = 0;
      player.economy.pilotAnimState = 'INCAPACITATED';
      player.vx = 0;
      player.vy = 0;

      this.hooks.onCombatEvent({
        kind: 'PILOT_INCAPACITATED',
        sessionId: player.sessionId,
        x: player.x,
        y: player.y,
        label: `PILOTO INCAPACITADO (${sourceName})`,
      });
    } else {
      player.economy.pilotAnimState = this.computePilotAnimState(player, rt);
    }

    return {
      applied: true,
      evadedByDodge: false,
      parried: false,
      blocked: wasBlocked,
      finalDamage: appliedDamage,
      incapacitated,
    };
  }

  public reviveIncapacitatedPilot(
    state: ArenaRoomState,
    player: PlayerSchema,
    reason: 'AUTO_TRIAGE' | 'ALLY_REVIVE' | 'INFIRMARY_POD'
  ): boolean {
    if (!player.economy.pilotIncapacitated && player.pilotCurrentHp > 0) {
      return false;
    }

    const rt = this.getOrCreateRuntime(player);
    let revivePct = PILOT_MOVEMENT_COMBAT_CONFIG.incapacitatedReviveHpPct;
    if (player.economy.emergencyProtocolId === 'RAPID_CLONE_BUFFER') {
      revivePct = 0.65;
    } else if (player.economy.emergencyProtocolId === 'CRYO_STASIS_LINK') {
      revivePct = 0.75;
      const pod = STATION_MEDICAL_PODS[0];
      if (pod && state.stationLayoutActive) {
        player.x = pod.x;
        player.y = pod.y;
      }
    }

    const revivedHp = Math.max(
      1,
      Math.min(player.pilotMaxHp, Math.round(player.pilotMaxHp * revivePct))
    );
    player.pilotCurrentHp = revivedHp;
    player.currentHp = player.pilotCurrentHp;
    player.maxHp = player.pilotMaxHp;
    player.economy.pilotIncapacitated = false;
    player.economy.pilotRecoveryRemainingMs = 0;
    rt.staminaPrecise = PILOT_MOVEMENT_COMBAT_CONFIG.maxStamina;
    player.economy.pilotStamina = PILOT_MOVEMENT_COMBAT_CONFIG.maxStamina;
    player.economy.pilotAnimState = 'IDLE';

    this.hooks.onCombatEvent({
      kind: 'PILOT_RECOVERED',
      sessionId: player.sessionId,
      x: player.x,
      y: player.y,
      amount: revivedHp,
      label:
        reason === 'ALLY_REVIVE'
          ? 'PILOTO REANIMADO POR ALIADO'
          : 'PILOTO RECUPERADO',
    });

    return true;
  }

  private tryReviveSelfOrAlly(
    state: ArenaRoomState,
    actor: PlayerSchema,
    targetSessionId?: string
  ): boolean {
    if (targetSessionId && targetSessionId !== actor.sessionId) {
      const target = state.players.get(targetSessionId);
      if (
        !target ||
        target.controlMode !== 'PILOT' ||
        !target.economy.pilotIncapacitated
      ) {
        return false;
      }
      const dist = distanceBetween(actor.x, actor.y, target.x, target.y);
      if (dist > 96) {
        return false;
      }
      return this.reviveIncapacitatedPilot(state, target, 'ALLY_REVIVE');
    }

    if (actor.economy.pilotIncapacitated) {
      return this.reviveIncapacitatedPilot(state, actor, 'AUTO_TRIAGE');
    }
    return false;
  }

  public triggerTrainingPulseAgainstPilot(
    state: ArenaRoomState,
    player: PlayerSchema,
    targetId?: string,
    overrideSourceAngleRad?: number
  ): boolean {
    const target =
      (targetId ? this.trainingTargets.get(targetId) : undefined) ??
      Array.from(this.trainingTargets.values())[0];
    if (!target || target.status !== 'ACTIVE') {
      return false;
    }

    const originPos =
      overrideSourceAngleRad !== undefined &&
      Number.isFinite(overrideSourceAngleRad)
        ? {
            x: player.x + Math.cos(overrideSourceAngleRad) * 48,
            y: player.y + Math.sin(overrideSourceAngleRad) * 48,
          }
        : { x: target.x, y: target.y };

    this.applyAuthoritativeDamageToPilot(
      state,
      player,
      target.pulseDamage,
      target.label,
      originPos,
      target.id
    );
    return true;
  }
}
