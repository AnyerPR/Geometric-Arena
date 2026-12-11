import {
  clamp,
  distanceBetween,
} from '../../shared/math/GeometryMath';
import {
  normalizeAngleRad,
  shortestAngleDeltaRad,
} from '../../shared/math/PlayerPhysicsMath';
import {
  isPointInsideStationHull,
  resolvePilotStationCollisions,
} from '../../shared/math/StationCollisionMath';
import {
  computeScaledGroundEnemyMaxHp,
  getGroundEnemyClassSpec,
  GROUND_ENEMY_AI_CONFIG,
  GROUND_PROTECTED_HANGAR_RECT,
  isPointInGroundProtectedZone,
  serializeGroundBarriersStateCsv,
  STATION_GROUND_ENEMY_SPAWN_SLOTS,
  type GroundBarrierRuntimeSnapshot,
  type GroundEnemyAIState,
  type GroundEnemyAnimState,
  type GroundEnemyClassId,
  type GroundEnemyClassSpec,
  type GroundEnemySpawnSlotSpec,
} from '../../shared/config/GroundEnemyConfig';
import {
  getAnyGroundEnemyClassSpec,
  type AnyGroundEnemyClassId,
  type InvasionUnitClassSpec,
} from '../../shared/config/StationInvasionConfig';
import {
  STATION_INTERIOR_DOORS,
  STATION_INTERIOR_TURRETS,
  STATION_TERMINALS,
  type StationTerminalId,
} from '../../shared/config/SpaceStationConfig';
import {
  type OnlineCombatEventInput,
} from '../../shared/protocol/GameProtocol';
import {
  ArenaRoomState,
  GroundEnemySchema,
  PlayerSchema,
  ProjectileSchema,
} from '../schema/ArenaRoomState';
import {
  isSegmentBlockedByStationObstacle,
  type ServerPilotCombatSystem,
} from './ServerPilotCombatSystem';

export interface GroundEnemyAttackCycleState {
  phase: 'NONE' | 'STARTUP' | 'ACTIVE' | 'RECOVERY';
  elapsedMs: number;
  startupMs: number;
  activeWindowMs: number;
  recoveryMs: number;
  lockedAimAngleRad: number;
  damageAppliedInWindow: boolean;
  burstShotsFired: number;
  nextBurstShotAtElapsedMs: number;
  comboStep: number;
}

export interface GroundEnemyServerRuntime {
  id: string;
  slot: GroundEnemySpawnSlotSpec;
  spec: InvasionUnitClassSpec;
  aiState: GroundEnemyAIState;
  animState: GroundEnemyAnimState;
  targetSessionId: string;
  lastKnownTargetX: number;
  lastKnownTargetY: number;
  hasLastKnownTarget: boolean;
  investigateRemainingMs: number;
  patrolWaypointIndex: number;
  guardPauseRemainingMs: number;
  attackCooldownRemainingMs: number;
  reloadRemainingMs: number;
  stunRemainingMs: number;
  hitFlashRemainingMs: number;
  retreatRemainingMs: number;
  dodgeCooldownRemainingMs: number;
  dodgeActiveRemainingMs: number;
  dodgeVelX: number;
  dodgeVelY: number;
  barrierCooldownRemainingMs: number;
  buffCooldownRemainingMs: number;
  defensiveBuffRemainingMs: number;
  respawnRemainingMs: number;
  stuckTimerMs: number;
  lastProgressX: number;
  lastProgressY: number;
  strafeSign: 1 | -1;
  attackCycle: GroundEnemyAttackCycleState;
  // Etapa 5.3 — Invasiones y unidades especiales (Saboteador / Demolición)
  isInvasionUnit: boolean;
  invasionId: string;
  hpMultiplier: number;
  damageMultiplier: number;
  assignedTerminalId?: StationTerminalId;
  assignedDoorId?: string;
  specialChannelElapsedMs: number;
  specialCooldownRemainingMs: number;
}

export interface GroundEnemyProjectileMeta {
  id: string;
  ownerEnemyId: string;
  sourceName: string;
  weaponId: string;
  damage: number;
  knockbackPx: number;
  maxRangePx: number;
  traveledPx: number;
}

export interface ServerGroundEnemyHooks {
  onCombatEvent: (event: OnlineCombatEventInput) => void;
  onEnemyDefeatedReward?: (
    attacker: PlayerSchema,
    enemySpec: InvasionUnitClassSpec,
    enemyName: string,
    x: number,
    y: number
  ) => void;
  onGroundEnemyDefeated?: (
    state: ArenaRoomState,
    enemy: GroundEnemySchema,
    attacker: PlayerSchema | undefined,
    isInvasionUnit: boolean
  ) => void;
  onSaboteurCompletedSabotage?: (
    state: ArenaRoomState,
    enemy: GroundEnemySchema,
    terminalId: StationTerminalId
  ) => void;
  onDemolitionDamagedDoor?: (
    state: ArenaRoomState,
    enemy: GroundEnemySchema,
    doorId: string,
    damage: number
  ) => void;
}

/**
 * Comprueba si un piloto se encuentra dentro de una zona protegida frente a enemigos terrestres:
 *  - Modo nave (`controlMode !== 'PILOT'`) o jugador derrotado / incapacitado
 *  - Dentro del Hangar Principal (`HANGAR_MAIN`, bahías B-1..B-8 y pasarela)
 *  - Ocupando una cápsula médica activa en Enfermería
 */
export function isPilotInGroundProtectedZone(
  player: PlayerSchema
): boolean {
  if (
    !player.connected ||
    player.isDefeated ||
    player.controlMode !== 'PILOT'
  ) {
    return true;
  }
  if (
    player.economy.activeMedicalPodId &&
    player.economy.activeMedicalPodId.trim().length > 0
  ) {
    return true;
  }
  return isPointInGroundProtectedZone(player.x, player.y);
}

/**
 * Comprueba si el segmento (x1, y1) -> (x2, y2) intersecta una barrera energética activa.
 */
export function isSegmentBlockedByGroundBarrier(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  barriers: Iterable<GroundBarrierRuntimeSnapshot>
): GroundBarrierRuntimeSnapshot | null {
  const dist = distanceBetween(x1, y1, x2, y2);
  const steps = Math.max(2, Math.ceil(dist / 8));
  for (const barrier of barriers) {
    if (barrier.hp <= 0 || barrier.remainingMs <= 0) continue;
    const cosA = Math.cos(-barrier.angleRad);
    const sinA = Math.sin(-barrier.angleRad);
    const halfThick = Math.max(8, barrier.thicknessPx * 0.65);
    const halfWidth = Math.max(16, barrier.widthPx * 0.55);

    for (let i = 1; i <= steps; i += 1) {
      const t = i / steps;
      const px = x1 + (x2 - x1) * t;
      const py = y1 + (y2 - y1) * t;
      const dx = px - barrier.x;
      const dy = py - barrier.y;
      const localX = dx * cosA - dy * sinA;
      const localY = dx * sinA + dy * cosA;
      if (
        Math.abs(localX) <= halfThick &&
        Math.abs(localY) <= halfWidth
      ) {
        return barrier;
      }
    }
  }
  return null;
}

export class ServerGroundEnemySystem {
  private readonly hooks: ServerGroundEnemyHooks;
  private readonly enemies = new Map<string, GroundEnemyServerRuntime>();
  private readonly barriers = new Map<string, GroundBarrierRuntimeSnapshot>();
  private readonly enemyProjectiles = new Map<string, GroundEnemyProjectileMeta>();
  private readonly turretCooldownById = new Map<string, number>();
  private nextProjSeq = 1;
  private nextBarrierSeq = 1;
  private lastScaledPlayerCount = 1;

  constructor(hooks: ServerGroundEnemyHooks) {
    this.hooks = hooks;
  }

  public getEnemyRuntimes(): ReadonlyMap<string, GroundEnemyServerRuntime> {
    return this.enemies;
  }

  public getBarriers(): ReadonlyMap<string, GroundBarrierRuntimeSnapshot> {
    return this.barriers;
  }

  public clear(state?: ArenaRoomState): void {
    this.enemies.clear();
    this.barriers.clear();
    this.enemyProjectiles.clear();
    this.turretCooldownById.clear();
    if (state) {
      state.groundEnemies.clear();
      state.stationSystems.groundBarriersStateCsv = '';
    }
  }

  /**
   * Inicializa o reinicia la dotación de enemigos terrestres de Aegis-Hex.
   */
  public initializeStationGroundEnemies(
    state: ArenaRoomState,
    customSlots?: readonly GroundEnemySpawnSlotSpec[]
  ): void {
    this.clear(state);
    if (!state.stationLayoutActive) {
      return;
    }

    const playerCount = Math.max(1, this.countConnectedPlayers(state));
    this.lastScaledPlayerCount = playerCount;
    const slots = customSlots ?? STATION_GROUND_ENEMY_SPAWN_SLOTS;

    slots.forEach((slot, index) => {
      this.spawnGroundEnemyFromSlot(state, slot, playerCount, index);
    });
  }

  public spawnGroundEnemyFromSlot(
    state: ArenaRoomState,
    slot: GroundEnemySpawnSlotSpec,
    connectedPlayerCount: number = 1,
    staggerIndex: number = 0
  ): GroundEnemySchema {
    const spec = getAnyGroundEnemyClassSpec(slot.classId);
    const scaledMaxHp = computeScaledGroundEnemyMaxHp(
      spec.baseMaxHp,
      connectedPlayerCount
    );

    const schemaEnemy = new GroundEnemySchema();
    schemaEnemy.id = slot.id;
    schemaEnemy.classId = slot.classId;
    schemaEnemy.name = slot.name;
    schemaEnemy.x = slot.spawnX;
    schemaEnemy.y = slot.spawnY;
    schemaEnemy.vx = 0;
    schemaEnemy.vy = 0;
    schemaEnemy.facingAngle = slot.guardAngleRad;
    schemaEnemy.aimAngle = slot.guardAngleRad;
    schemaEnemy.hp = scaledMaxHp;
    schemaEnemy.maxHp = scaledMaxHp;
    schemaEnemy.shieldHp = 0;
    schemaEnemy.aiState = 'PATROL';
    schemaEnemy.animState = 'IDLE';
    schemaEnemy.weaponId = spec.weapon.id;
    schemaEnemy.magAmmo = spec.weapon.magSize;
    schemaEnemy.maxMagAmmo = spec.weapon.magSize;
    schemaEnemy.telegraphActive = false;
    schemaEnemy.telegraphKind = 'NONE';
    schemaEnemy.telegraphProgress = 0;
    schemaEnemy.telegraphAngle = slot.guardAngleRad;
    schemaEnemy.telegraphRangePx = spec.weapon.rangePx;
    schemaEnemy.hasDefensiveBuff = false;
    schemaEnemy.isInvasionUnit = false;

    state.groundEnemies.set(slot.id, schemaEnemy);

    const runtime: GroundEnemyServerRuntime = {
      id: slot.id,
      slot,
      spec,
      aiState: 'PATROL',
      animState: 'IDLE',
      targetSessionId: '',
      lastKnownTargetX: slot.spawnX,
      lastKnownTargetY: slot.spawnY,
      hasLastKnownTarget: false,
      investigateRemainingMs: 0,
      patrolWaypointIndex: 0,
      guardPauseRemainingMs: 0,
      // Pequeño desfase inicial para que varios enemigos no ataquen en el mismo milisegundo
      attackCooldownRemainingMs: (staggerIndex % 4) * 140,
      reloadRemainingMs: 0,
      stunRemainingMs: 0,
      hitFlashRemainingMs: 0,
      retreatRemainingMs: 0,
      dodgeCooldownRemainingMs: 900,
      dodgeActiveRemainingMs: 0,
      dodgeVelX: 0,
      dodgeVelY: 0,
      barrierCooldownRemainingMs: 1200,
      buffCooldownRemainingMs: 800,
      defensiveBuffRemainingMs: 0,
      respawnRemainingMs: 0,
      stuckTimerMs: 0,
      lastProgressX: slot.spawnX,
      lastProgressY: slot.spawnY,
      strafeSign: staggerIndex % 2 === 0 ? 1 : -1,
      attackCycle: {
        phase: 'NONE',
        elapsedMs: 0,
        startupMs: spec.weapon.startupMs,
        activeWindowMs: spec.weapon.activeWindowMs,
        recoveryMs: spec.weapon.recoveryMs,
        lockedAimAngleRad: slot.guardAngleRad,
        damageAppliedInWindow: false,
        burstShotsFired: 0,
        nextBurstShotAtElapsedMs: 0,
        comboStep: 0,
      },
      isInvasionUnit: false,
      invasionId: '',
      hpMultiplier: 1,
      damageMultiplier: 1,
      specialChannelElapsedMs: 0,
      specialCooldownRemainingMs: 0,
    };

    this.enemies.set(slot.id, runtime);
    return schemaEnemy;
  }

  /**
   * Etapa 5.3 — Despliega una unidad invasora autoritativa (6 clases base + Saboteador / Demolición)
   * desde un punto de brecha válido, sin reaparición automática y con validaciones de zona protegida.
   */
  public spawnInvasionGroundEnemy(
    state: ArenaRoomState,
    options: {
      readonly id: string;
      readonly invasionId: string;
      readonly classId: AnyGroundEnemyClassId;
      readonly name: string;
      readonly spawnX: number;
      readonly spawnY: number;
      readonly entryAngleRad: number;
      readonly patrolWaypoints: readonly { readonly x: number; readonly y: number }[];
      readonly hpMultiplier: number;
      readonly damageMultiplier: number;
      readonly assignedTerminalId?: StationTerminalId;
      readonly assignedDoorId?: string;
    }
  ): GroundEnemySchema | null {
    if (this.enemies.has(options.id) || state.groundEnemies.has(options.id)) {
      return null;
    }
    if (
      !isPointInsideStationHull(options.spawnX, options.spawnY) ||
      isPointInGroundProtectedZone(options.spawnX, options.spawnY)
    ) {
      return null;
    }

    const spec = getAnyGroundEnemyClassSpec(options.classId);
    const scaledMaxHp = Math.max(
      35,
      Math.round(spec.baseMaxHp * Math.max(0.75, Math.min(2.2, options.hpMultiplier)))
    );

    const schemaEnemy = new GroundEnemySchema();
    schemaEnemy.id = options.id;
    schemaEnemy.classId = options.classId;
    schemaEnemy.name = options.name;
    schemaEnemy.x = Math.round(options.spawnX * 100) / 100;
    schemaEnemy.y = Math.round(options.spawnY * 100) / 100;
    schemaEnemy.vx = 0;
    schemaEnemy.vy = 0;
    schemaEnemy.facingAngle = options.entryAngleRad;
    schemaEnemy.aimAngle = options.entryAngleRad;
    schemaEnemy.hp = scaledMaxHp;
    schemaEnemy.maxHp = scaledMaxHp;
    schemaEnemy.shieldHp = 0;
    schemaEnemy.aiState = 'PATROL';
    schemaEnemy.animState = 'RUN';
    schemaEnemy.weaponId = spec.weapon.id;
    schemaEnemy.magAmmo = spec.weapon.magSize;
    schemaEnemy.maxMagAmmo = spec.weapon.magSize;
    schemaEnemy.telegraphActive = false;
    schemaEnemy.telegraphKind = 'NONE';
    schemaEnemy.telegraphProgress = 0;
    schemaEnemy.telegraphAngle = options.entryAngleRad;
    schemaEnemy.telegraphRangePx = spec.weapon.rangePx;
    schemaEnemy.hasDefensiveBuff = false;
    schemaEnemy.isInvasionUnit = true;

    state.groundEnemies.set(options.id, schemaEnemy);

    const slot: GroundEnemySpawnSlotSpec = {
      id: options.id,
      classId:
        options.classId === 'SABOTEUR' || options.classId === 'DEMOLITION'
          ? 'RIFLEMAN'
          : options.classId,
      name: options.name,
      sectorLabel: 'Invasión',
      spawnX: options.spawnX,
      spawnY: options.spawnY,
      guardAngleRad: options.entryAngleRad,
      patrolWaypoints: options.patrolWaypoints,
      coverPoints: options.patrolWaypoints.slice(0, 2),
    };

    const runtime: GroundEnemyServerRuntime = {
      id: options.id,
      slot,
      spec,
      aiState: 'PATROL',
      animState: 'RUN',
      targetSessionId: '',
      lastKnownTargetX: options.spawnX,
      lastKnownTargetY: options.spawnY,
      hasLastKnownTarget: false,
      investigateRemainingMs: 0,
      patrolWaypointIndex: 0,
      guardPauseRemainingMs: 0,
      attackCooldownRemainingMs: 250,
      reloadRemainingMs: 0,
      stunRemainingMs: 0,
      hitFlashRemainingMs: 0,
      retreatRemainingMs: 0,
      dodgeCooldownRemainingMs: 900,
      dodgeActiveRemainingMs: 0,
      dodgeVelX: 0,
      dodgeVelY: 0,
      barrierCooldownRemainingMs: 1400,
      buffCooldownRemainingMs: 900,
      defensiveBuffRemainingMs: 0,
      respawnRemainingMs: -1,
      stuckTimerMs: 0,
      lastProgressX: options.spawnX,
      lastProgressY: options.spawnY,
      strafeSign: this.enemies.size % 2 === 0 ? 1 : -1,
      attackCycle: {
        phase: 'NONE',
        elapsedMs: 0,
        startupMs: spec.weapon.startupMs,
        activeWindowMs: spec.weapon.activeWindowMs,
        recoveryMs: spec.weapon.recoveryMs,
        lockedAimAngleRad: options.entryAngleRad,
        damageAppliedInWindow: false,
        burstShotsFired: 0,
        nextBurstShotAtElapsedMs: 0,
        comboStep: 0,
      },
      isInvasionUnit: true,
      invasionId: options.invasionId,
      hpMultiplier: options.hpMultiplier,
      damageMultiplier: options.damageMultiplier,
      assignedTerminalId: options.assignedTerminalId,
      assignedDoorId: options.assignedDoorId,
      specialChannelElapsedMs: 0,
      specialCooldownRemainingMs: 1200,
    };

    this.enemies.set(options.id, runtime);
    return schemaEnemy;
  }

  public getActiveInvasionEnemyCount(state: ArenaRoomState): number {
    let count = 0;
    this.enemies.forEach((rt) => {
      if (!rt.isInvasionUnit) return;
      const schemaEnemy = state.groundEnemies.get(rt.id);
      if (schemaEnemy && schemaEnemy.hp > 0) {
        count += 1;
      }
    });
    return count;
  }

  public removeAllInvasionEnemies(state: ArenaRoomState): void {
    const toRemove: string[] = [];
    this.enemies.forEach((rt, id) => {
      if (rt.isInvasionUnit) {
        toRemove.push(id);
      }
    });
    for (const id of toRemove) {
      this.enemies.delete(id);
      state.groundEnemies.delete(id);
    }
  }

  /**
   * Devuelve las posiciones de los enemigos terrestres vivos para apertura automática
   * de puertas interiores estándar no bloqueadas (`LOCKED`).
   */
  public getActiveGroundEnemyPositions(
    state: ArenaRoomState
  ): Array<{ x: number; y: number }> {
    const positions: Array<{ x: number; y: number }> = [];
    state.groundEnemies.forEach((enemy) => {
      if (enemy.hp > 0) {
        positions.push({ x: enemy.x, y: enemy.y });
      }
    });
    return positions;
  }

  /**
   * Notifica un evento sonoro (p. ej. disparo de arma de fuego del piloto) para que
   * enemigos cercanos dentro de `hearingRangePx` pasen a `INVESTIGATE`.
   */
  public notifySoundEvent(
    state: ArenaRoomState,
    soundX: number,
    soundY: number,
    loudnessMultiplier: number = 1
  ): void {
    if (isPointInGroundProtectedZone(soundX, soundY)) {
      return;
    }
    this.enemies.forEach((rt) => {
      const schemaEnemy = state.groundEnemies.get(rt.id);
      if (!schemaEnemy || schemaEnemy.hp <= 0) return;
      if (
        rt.aiState !== 'PATROL' &&
        rt.aiState !== 'GUARD' &&
        rt.aiState !== 'INVESTIGATE'
      ) {
        return;
      }
      const dist = distanceBetween(schemaEnemy.x, schemaEnemy.y, soundX, soundY);
      if (dist <= rt.spec.hearingRangePx * loudnessMultiplier) {
        rt.lastKnownTargetX = soundX;
        rt.lastKnownTargetY = soundY;
        rt.hasLastKnownTarget = true;
        rt.investigateRemainingMs = GROUND_ENEMY_AI_CONFIG.investigateDurationMs;
        this.transitionAIState(rt, schemaEnemy, 'INVESTIGATE');
      }
    });
  }

  /**
   * Paso principal de simulación autoritativa (20 Hz) de enemigos terrestres,
   * barreras de ingeniero, proyectiles terrestres y torretas interiores de seguridad.
   */
  public stepGroundEnemies(
    state: ArenaRoomState,
    pilotCombatSystem: ServerPilotCombatSystem,
    deltaTimeMs: number,
    openDoorIds: ReadonlySet<string>
  ): void {
    if (!state.stationLayoutActive) {
      return;
    }

    if (this.enemies.size === 0) {
      this.initializeStationGroundEnemies(state);
    }

    // 1. Escalado dinámico suave de salud máxima si cambia el número de jugadores conectados
    const connectedPlayers = Math.max(1, this.countConnectedPlayers(state));
    if (connectedPlayers !== this.lastScaledPlayerCount) {
      this.rescaleEnemiesForPlayerCount(state, connectedPlayers);
      this.lastScaledPlayerCount = connectedPlayers;
    }

    // 2. Actualizar barreras temporales de Ingenieros de Apoyo
    this.stepEngineerBarriers(state, deltaTimeMs);

    // 3. Actualizar cada enemigo terrestre y su máquina de estados IA (10 estados)
    const activeAttackersByTarget = new Map<string, number>();

    this.enemies.forEach((rt) => {
      const enemy = state.groundEnemies.get(rt.id);
      if (!enemy) return;

      // Si fue derrotado, procesar temporizador de reaparición controlada (solo unidades base, no invasoras)
      if (enemy.hp <= 0) {
        enemy.animState = 'DEATH';
        enemy.telegraphActive = false;
        enemy.vx = 0;
        enemy.vy = 0;
        if (rt.isInvasionUnit) {
          return;
        }
        if (rt.respawnRemainingMs > deltaTimeMs) {
          rt.respawnRemainingMs -= deltaTimeMs;
        } else if (rt.respawnRemainingMs > 0) {
          this.respawnGroundEnemy(state, rt, enemy, connectedPlayers);
        }
        return;
      }

      this.stepSingleGroundEnemy(
        state,
        rt,
        enemy,
        pilotCombatSystem,
        deltaTimeMs,
        openDoorIds,
        activeAttackersByTarget
      );
    });

    // 4. Actualizar proyectiles disparados por enemigos terrestres
    this.stepGroundEnemyProjectiles(
      state,
      pilotCombatSystem,
      deltaTimeMs,
      openDoorIds
    );

    // 5. Torretas interiores de Seguridad (Etapa 4.2 -> Etapa 5.2: atacan enemigos terrestres si están ARMED)
    this.stepInteriorSecurityTurretsAgainstGroundEnemies(
      state,
      deltaTimeMs,
      openDoorIds
    );
  }

  private stepSingleGroundEnemy(
    state: ArenaRoomState,
    rt: GroundEnemyServerRuntime,
    enemy: GroundEnemySchema,
    pilotCombatSystem: ServerPilotCombatSystem,
    deltaTimeMs: number,
    openDoorIds: ReadonlySet<string>,
    activeAttackersByTarget: Map<string, number>
  ): void {
    const dtSec = deltaTimeMs / 1000;

    // Decrementar temporizadores generales
    if (rt.attackCooldownRemainingMs > 0) {
      rt.attackCooldownRemainingMs = Math.max(
        0,
        rt.attackCooldownRemainingMs - deltaTimeMs
      );
    }
    if (rt.hitFlashRemainingMs > 0) {
      rt.hitFlashRemainingMs = Math.max(0, rt.hitFlashRemainingMs - deltaTimeMs);
    }
    if (rt.retreatRemainingMs > 0) {
      rt.retreatRemainingMs = Math.max(0, rt.retreatRemainingMs - deltaTimeMs);
    }
    if (rt.dodgeCooldownRemainingMs > 0) {
      rt.dodgeCooldownRemainingMs = Math.max(
        0,
        rt.dodgeCooldownRemainingMs - deltaTimeMs
      );
    }
    if (rt.barrierCooldownRemainingMs > 0) {
      rt.barrierCooldownRemainingMs = Math.max(
        0,
        rt.barrierCooldownRemainingMs - deltaTimeMs
      );
    }
    if (rt.buffCooldownRemainingMs > 0) {
      rt.buffCooldownRemainingMs = Math.max(
        0,
        rt.buffCooldownRemainingMs - deltaTimeMs
      );
    }
    if (rt.defensiveBuffRemainingMs > 0) {
      rt.defensiveBuffRemainingMs = Math.max(
        0,
        rt.defensiveBuffRemainingMs - deltaTimeMs
      );
      if (rt.defensiveBuffRemainingMs <= 0) {
        enemy.hasDefensiveBuff = false;
        enemy.shieldHp = 0;
      }
    }

    // 1. Estado STUNNED (aturdido por parada perfecta [E] o golpe pesado/patada)
    if (rt.stunRemainingMs > 0) {
      rt.stunRemainingMs = Math.max(0, rt.stunRemainingMs - deltaTimeMs);
      this.cancelActiveAttackCycle(rt, enemy);
      this.transitionAIState(rt, enemy, 'STUNNED');
      enemy.animState = 'STUNNED';
      enemy.vx = 0;
      enemy.vy = 0;
      if (rt.stunRemainingMs <= 0) {
        this.transitionAIState(rt, enemy, 'PATROL');
      }
      return;
    }

    // 2. Esquiva táctica activa (Asaltante)
    if (rt.dodgeActiveRemainingMs > 0) {
      rt.dodgeActiveRemainingMs = Math.max(
        0,
        rt.dodgeActiveRemainingMs - deltaTimeMs
      );
      this.moveEnemyWithCollisions(
        enemy,
        rt.dodgeVelX,
        rt.dodgeVelY,
        dtSec,
        openDoorIds,
        rt
      );
      enemy.animState = 'RUN';
      return;
    }

    // 3. Si un ciclo de ataque está activo (STARTUP / ACTIVE / RECOVERY), procesarlo
    if (rt.attackCycle.phase !== 'NONE') {
      this.stepActiveAttackCycle(
        state,
        rt,
        enemy,
        pilotCombatSystem,
        deltaTimeMs,
        openDoorIds
      );
      return;
    }

    // 4. Estado RELOAD (recargando arma de fuego)
    if (rt.reloadRemainingMs > 0) {
      rt.reloadRemainingMs = Math.max(0, rt.reloadRemainingMs - deltaTimeMs);
      this.transitionAIState(rt, enemy, 'RELOAD');
      enemy.animState = 'RELOAD';
      enemy.telegraphActive = false;
      enemy.vx = 0;
      enemy.vy = 0;
      if (rt.reloadRemainingMs <= 0) {
        enemy.magAmmo = rt.spec.weapon.magSize;
        this.transitionAIState(rt, enemy, 'COMBAT');
      }
      return;
    }

    // Si es arma de fuego y se quedó sin munición en cargador, iniciar RELOAD
    if (
      rt.spec.weapon.kind === 'FIREARM' &&
      rt.spec.weapon.magSize > 0 &&
      enemy.magAmmo <= 0
    ) {
      rt.reloadRemainingMs = rt.spec.weapon.reloadTimeMs;
      this.transitionAIState(rt, enemy, 'RELOAD');
      enemy.animState = 'RELOAD';
      enemy.vx = 0;
      enemy.vy = 0;
      return;
    }

    // Decrementar enfriamiento de habilidad especial de invasión (Saboteador / Demolición)
    if (rt.specialCooldownRemainingMs > 0) {
      rt.specialCooldownRemainingMs = Math.max(
        0,
        rt.specialCooldownRemainingMs - deltaTimeMs
      );
    }

    // 5. Selección de objetivo válido (pilotos a pie fuera de zonas protegidas)
    const targetInfo = this.selectBestPilotTarget(
      state,
      rt,
      enemy,
      openDoorIds
    );

    // 5b. Comportamiento dedicado del Saboteador (Etapa 5.3)
    if (rt.spec.id === 'SABOTEUR') {
      if (
        this.stepSaboteurBehavior(
          state,
          rt,
          enemy,
          targetInfo,
          deltaTimeMs,
          dtSec,
          openDoorIds
        )
      ) {
        return;
      }
    }

    // 5c. Comportamiento dedicado de la Unidad de Demolición (Etapa 5.3)
    if (rt.spec.id === 'DEMOLITION') {
      if (
        this.stepDemolitionBehavior(
          state,
          rt,
          enemy,
          pilotCombatSystem,
          targetInfo,
          deltaTimeMs,
          dtSec,
          openDoorIds
        )
      ) {
        return;
      }
    }

    // 6. Habilidades tácticas del Ingeniero de Apoyo (SUPPORT_ENGINEER)
    if (rt.spec.id === 'SUPPORT_ENGINEER') {
      if (this.tryExecuteSupportEngineerAbilities(state, rt, enemy, targetInfo, openDoorIds)) {
        return;
      }
    }

    // 7. Si no hay piloto visible en este tick: evaluar INVESTIGATE, GUARD o PATROL
    if (!targetInfo) {
      if (rt.hasLastKnownTarget && rt.investigateRemainingMs > 0) {
        rt.investigateRemainingMs = Math.max(
          0,
          rt.investigateRemainingMs - deltaTimeMs
        );
        this.transitionAIState(rt, enemy, 'INVESTIGATE');
        const distToLast = distanceBetween(
          enemy.x,
          enemy.y,
          rt.lastKnownTargetX,
          rt.lastKnownTargetY
        );
        if (distToLast > 26) {
          this.steerEnemyTowards(
            enemy,
            rt,
            rt.lastKnownTargetX,
            rt.lastKnownTargetY,
            rt.spec.walkSpeedPxPerSec,
            dtSec,
            openDoorIds
          );
          enemy.animState = rt.hitFlashRemainingMs > 0 ? 'HIT' : 'WALK';
        } else {
          rt.hasLastKnownTarget = false;
          rt.guardPauseRemainingMs = 1400;
          this.transitionAIState(rt, enemy, 'GUARD');
          enemy.animState = rt.hitFlashRemainingMs > 0 ? 'HIT' : 'IDLE';
          enemy.vx = 0;
          enemy.vy = 0;
        }
        return;
      }

      if (rt.guardPauseRemainingMs > 0) {
        rt.guardPauseRemainingMs = Math.max(
          0,
          rt.guardPauseRemainingMs - deltaTimeMs
        );
        this.transitionAIState(rt, enemy, 'GUARD');
        enemy.vx = 0;
        enemy.vy = 0;
        enemy.animState = rt.hitFlashRemainingMs > 0 ? 'HIT' : 'IDLE';
        return;
      }

      this.stepPatrolBehavior(enemy, rt, dtSec, openDoorIds);
      return;
    }

    // Hay un piloto objetivo detectado y con línea de visión (o muy cercano rastreado)
    const { player: targetPlayer, distancePx, hasLineOfSight, angleToTarget } =
      targetInfo;
    rt.targetSessionId = targetPlayer.sessionId;
    rt.lastKnownTargetX = targetPlayer.x;
    rt.lastKnownTargetY = targetPlayer.y;
    rt.hasLastKnownTarget = true;
    rt.investigateRemainingMs = GROUND_ENEMY_AI_CONFIG.investigateDurationMs;

    enemy.aimAngle = angleToTarget;
    enemy.facingAngle = angleToTarget;

    // 8. Comprobar si debe buscar cobertura (SEEK_COVER) por baja salud
    const hpRatio = enemy.hp / Math.max(1, enemy.maxHp);
    if (
      rt.spec.seekCoverHpRatio > 0 &&
      hpRatio <= rt.spec.seekCoverHpRatio &&
      rt.slot.coverPoints.length > 0
    ) {
      const coverPt = this.selectBestCoverPoint(rt, targetPlayer);
      const distCover = distanceBetween(enemy.x, enemy.y, coverPt.x, coverPt.y);
      if (distCover > 28) {
        this.transitionAIState(rt, enemy, 'SEEK_COVER');
        this.steerEnemyTowards(
          enemy,
          rt,
          coverPt.x,
          coverPt.y,
          rt.spec.runSpeedPxPerSec,
          dtSec,
          openDoorIds
        );
        enemy.animState = rt.hitFlashRemainingMs > 0 ? 'HIT' : 'RUN';
        return;
      }
    }

    // 9. Comprobar si debe retroceder / reposicionarse (RETREAT)
    // - Escopetero retrocede tras disparar (`retreatRemainingMs > 0`)
    // - Francotirador, Tirador e Ingeniero retroceden si el piloto se acerca por debajo de `retreatTriggerRangePx`
    const shouldRetreatByProximity =
      rt.spec.retreatTriggerRangePx > 0 &&
      rt.spec.id !== 'SHOTGUNNER' &&
      distancePx < rt.spec.retreatTriggerRangePx;

    if (rt.retreatRemainingMs > 0 || shouldRetreatByProximity) {
      this.transitionAIState(rt, enemy, 'RETREAT');
      const awayX = enemy.x - Math.cos(angleToTarget) * 140;
      const awayY = enemy.y - Math.sin(angleToTarget) * 140;
      this.steerEnemyTowards(
        enemy,
        rt,
        awayX,
        awayY,
        rt.spec.runSpeedPxPerSec,
        dtSec,
        openDoorIds
      );
      enemy.aimAngle = angleToTarget;
      enemy.facingAngle = angleToTarget;
      enemy.animState = rt.hitFlashRemainingMs > 0 ? 'HIT' : 'RUN';
      return;
    }

    // 10. Esquiva ocasional del Asaltante cuando se aproxima bajo la mira del piloto
    if (
      rt.spec.canTacticalDodge &&
      rt.dodgeCooldownRemainingMs <= 0 &&
      distancePx > 68 &&
      distancePx < 240 &&
      hasLineOfSight
    ) {
      const pilotAimToEnemy = Math.atan2(
        enemy.y - targetPlayer.y,
        enemy.x - targetPlayer.x
      );
      const pilotAimDiff = Math.abs(
        shortestAngleDeltaRad(targetPlayer.aimAngle, pilotAimToEnemy)
      );
      if (pilotAimDiff <= 0.35) {
        this.triggerTacticalDodge(rt, angleToTarget);
        return;
      }
    }

    // 11. Evaluar distancia óptima según clase: CHASE -> APPROACH -> COMBAT
    if (!hasLineOfSight || distancePx > rt.spec.preferredMaxRangePx + 95) {
      this.transitionAIState(rt, enemy, 'CHASE');
      this.steerEnemyTowards(
        enemy,
        rt,
        targetPlayer.x,
        targetPlayer.y,
        rt.spec.runSpeedPxPerSec,
        dtSec,
        openDoorIds
      );
      enemy.animState = rt.hitFlashRemainingMs > 0 ? 'HIT' : 'RUN';
      return;
    }

    if (distancePx > rt.spec.preferredMaxRangePx) {
      this.transitionAIState(rt, enemy, 'APPROACH');
      this.steerEnemyTowards(
        enemy,
        rt,
        targetPlayer.x,
        targetPlayer.y,
        rt.spec.runSpeedPxPerSec,
        dtSec,
        openDoorIds
      );
      enemy.animState = rt.hitFlashRemainingMs > 0 ? 'HIT' : 'RUN';
      return;
    }

    // Dentro de la distancia de combate (`preferredMinRangePx..preferredMaxRangePx`) con línea de visión
    this.transitionAIState(rt, enemy, 'COMBAT');

    // Control de coordinación de atacantes simultáneos por objetivo
    const currentAttackers =
      activeAttackersByTarget.get(targetPlayer.sessionId) ?? 0;
    const canStartAttack =
      rt.attackCooldownRemainingMs <= 0 &&
      currentAttackers < GROUND_ENEMY_AI_CONFIG.maxSimulAttackersPerTarget;

    if (canStartAttack) {
      activeAttackersByTarget.set(
        targetPlayer.sessionId,
        currentAttackers + 1
      );
      this.beginAttackCycle(state, rt, enemy, angleToTarget);
      return;
    }

    // Mientras espera ventana de ataque en COMBAT: ligero desplazamiento lateral (strafe) o apuntado
    if (rt.spec.weapon.kind === 'FIREARM') {
      const perpAngle = angleToTarget + (Math.PI / 2) * rt.strafeSign;
      const strafeTargetX = enemy.x + Math.cos(perpAngle) * 45;
      const strafeTargetY = enemy.y + Math.sin(perpAngle) * 45;
      this.steerEnemyTowards(
        enemy,
        rt,
        strafeTargetX,
        strafeTargetY,
        rt.spec.walkSpeedPxPerSec * 0.55,
        dtSec,
        openDoorIds
      );
      enemy.aimAngle = angleToTarget;
      enemy.facingAngle = angleToTarget;
      enemy.animState = rt.hitFlashRemainingMs > 0 ? 'HIT' : 'AIM';
    } else {
      enemy.vx = 0;
      enemy.vy = 0;
      enemy.animState = rt.hitFlashRemainingMs > 0 ? 'HIT' : 'IDLE';
    }
  }

  private beginAttackCycle(
    state: ArenaRoomState,
    rt: GroundEnemyServerRuntime,
    enemy: GroundEnemySchema,
    aimAngleRad: number
  ): void {
    const w = rt.spec.weapon;
    rt.attackCycle.phase = 'STARTUP';
    rt.attackCycle.elapsedMs = 0;
    rt.attackCycle.startupMs = w.startupMs;
    rt.attackCycle.activeWindowMs = w.activeWindowMs;
    rt.attackCycle.recoveryMs = w.recoveryMs;
    rt.attackCycle.lockedAimAngleRad = aimAngleRad;
    rt.attackCycle.damageAppliedInWindow = false;
    rt.attackCycle.burstShotsFired = 0;
    rt.attackCycle.nextBurstShotAtElapsedMs = 0;

    enemy.vx = 0;
    enemy.vy = 0;
    enemy.aimAngle = aimAngleRad;
    enemy.facingAngle = aimAngleRad;

    if (
      rt.spec.telegraphKind === 'HEAVY_SLAM' ||
      rt.spec.telegraphKind === 'SNIPER_LASER' ||
      rt.spec.telegraphKind === 'MELEE_SLASH'
    ) {
      enemy.telegraphActive = true;
      enemy.telegraphKind = rt.spec.telegraphKind;
      enemy.telegraphProgress = 0.05;
      enemy.telegraphAngle = aimAngleRad;
      enemy.telegraphRangePx = w.rangePx;

      if (
        rt.spec.telegraphKind === 'HEAVY_SLAM' ||
        rt.spec.telegraphKind === 'SNIPER_LASER'
      ) {
        this.hooks.onCombatEvent({
          kind: 'GROUND_ENEMY_ATTACK_TELEGRAPH',
          sessionId: '',
          enemyId: enemy.id,
          x: enemy.x,
          y: enemy.y,
          angleRad: aimAngleRad,
          radiusPx: w.rangePx,
          colorHex: w.colorHex,
          weaponId: w.id,
          label:
            rt.spec.id === 'SNIPER'
              ? '¡LÁSER DE FRANCOTIRADOR!'
              : '¡IMPACTO PESADO INMINENTE!',
        });
      }
    }

    enemy.animState = rt.spec.id === 'SNIPER' ? 'AIM' : 'PREPARE';
  }

  private stepActiveAttackCycle(
    state: ArenaRoomState,
    rt: GroundEnemyServerRuntime,
    enemy: GroundEnemySchema,
    pilotCombatSystem: ServerPilotCombatSystem,
    deltaTimeMs: number,
    openDoorIds: ReadonlySet<string>
  ): void {
    const cycle = rt.attackCycle;
    const w = rt.spec.weapon;
    cycle.elapsedMs += deltaTimeMs;

    // Fase 1: STARTUP (preparación / telegrafía antes del golpe o disparo)
    if (cycle.phase === 'STARTUP') {
      // Francotirador sigue suavemente al objetivo durante la primera mitad del apuntado
      if (rt.spec.id === 'SNIPER' && rt.targetSessionId) {
        const target = state.players.get(rt.targetSessionId);
        if (
          target &&
          !isPilotInGroundProtectedZone(target) &&
          cycle.elapsedMs < cycle.startupMs * 0.65
        ) {
          const desiredAngle = Math.atan2(
            target.y - enemy.y,
            target.x - enemy.x
          );
          cycle.lockedAimAngleRad = desiredAngle;
          enemy.aimAngle = desiredAngle;
          enemy.facingAngle = desiredAngle;
          enemy.telegraphAngle = desiredAngle;
        }
      }

      const progress = clamp(
        cycle.elapsedMs / Math.max(1, cycle.startupMs),
        0,
        1
      );
      enemy.telegraphProgress = Math.round(progress * 100) / 100;
      enemy.animState = rt.spec.id === 'SNIPER' ? 'AIM' : 'PREPARE';

      if (cycle.elapsedMs >= cycle.startupMs) {
        cycle.phase = 'ACTIVE';
        cycle.elapsedMs = 0;
        enemy.telegraphActive = false;
        enemy.telegraphProgress = 1;
        enemy.animState = 'ATTACK';
      }
      return;
    }

    // Fase 2: ACTIVE (ventana de impacto cuerpo a cuerpo o ráfaga de disparo)
    if (cycle.phase === 'ACTIVE') {
      enemy.animState = 'ATTACK';
      if (w.kind === 'MELEE') {
        if (!cycle.damageAppliedInWindow) {
          cycle.damageAppliedInWindow = true;
          this.executeEnemyMeleeImpact(
            state,
            rt,
            enemy,
            pilotCombatSystem,
            openDoorIds
          );
        }
      } else {
        // Arma de fuego: disparo único o ráfaga controlada (`burstCount`)
        while (
          cycle.burstShotsFired < w.burstCount &&
          cycle.elapsedMs >= cycle.nextBurstShotAtElapsedMs &&
          enemy.magAmmo > 0
        ) {
          cycle.burstShotsFired += 1;
          cycle.nextBurstShotAtElapsedMs += w.burstIntervalMs;
          this.fireEnemyWeaponShot(state, rt, enemy, openDoorIds);
        }
      }

      if (cycle.elapsedMs >= cycle.activeWindowMs) {
        cycle.phase = 'RECOVERY';
        cycle.elapsedMs = 0;
      }
      return;
    }

    // Fase 3: RECOVERY (recuperación posterior al ataque)
    if (cycle.phase === 'RECOVERY') {
      enemy.telegraphActive = false;
      if (cycle.elapsedMs >= cycle.recoveryMs) {
        // Comprobar si el Asaltante encadena un combo corto de 2 golpes
        if (
          rt.spec.maxComboSteps > 1 &&
          cycle.comboStep + 1 < rt.spec.maxComboSteps &&
          rt.targetSessionId
        ) {
          const target = state.players.get(rt.targetSessionId);
          if (
            target &&
            !isPilotInGroundProtectedZone(target) &&
            distanceBetween(enemy.x, enemy.y, target.x, target.y) <=
              w.rangePx + 18
          ) {
            cycle.comboStep += 1;
            const nextAngle = Math.atan2(
              target.y - enemy.y,
              target.x - enemy.x
            );
            this.beginAttackCycle(state, rt, enemy, nextAngle);
            rt.attackCycle.comboStep = cycle.comboStep;
            rt.attackCycle.startupMs = Math.round(w.startupMs * 0.75);
            return;
          }
        }

        cycle.phase = 'NONE';
        cycle.comboStep = 0;
        rt.attackCooldownRemainingMs = w.cooldownMs;

        // El Escopetero retrocede tras disparar para reposicionarse
        if (rt.spec.id === 'SHOTGUNNER') {
          rt.retreatRemainingMs =
            GROUND_ENEMY_AI_CONFIG.shotgunPostFireRetreatMs;
          this.transitionAIState(rt, enemy, 'RETREAT');
        }
      }
    }
  }

  /**
   * Ejecuta el impacto autoritativo cuerpo a cuerpo de un enemigo terrestre (Asaltante o Pesado),
   * respetando alcance, ángulo de impacto, línea de visión (paredes/puertas) y zonas protegidas,
   * y permitiendo esquiva, bloqueo frontal y parada (`[E]`) del piloto.
   */
  private executeEnemyMeleeImpact(
    state: ArenaRoomState,
    rt: GroundEnemyServerRuntime,
    enemy: GroundEnemySchema,
    pilotCombatSystem: ServerPilotCombatSystem,
    openDoorIds: ReadonlySet<string>
  ): void {
    const w = rt.spec.weapon;
    const attackAngle = rt.attackCycle.lockedAimAngleRad;
    const halfArcRad = ((w.arcDeg * 0.5) * Math.PI) / 180;

    this.hooks.onCombatEvent({
      kind: 'GROUND_ENEMY_MELEE_SWING',
      sessionId: '',
      enemyId: enemy.id,
      x: enemy.x,
      y: enemy.y,
      angleRad: attackAngle,
      radiusPx: w.rangePx,
      colorHex: w.colorHex,
      weaponId: w.id,
      label: w.name,
    });

    state.players.forEach((player) => {
      if (isPilotInGroundProtectedZone(player)) {
        return;
      }

      const dist = distanceBetween(enemy.x, enemy.y, player.x, player.y);
      if (dist > w.rangePx + 16) {
        return;
      }

      const angleToPilot = Math.atan2(player.y - enemy.y, player.x - enemy.x);
      const angleDiff = Math.abs(
        shortestAngleDeltaRad(attackAngle, angleToPilot)
      );
      if (dist > 22 && angleDiff > halfArcRad) {
        return;
      }

      if (
        isSegmentBlockedByStationObstacle(
          enemy.x,
          enemy.y,
          player.x,
          player.y,
          openDoorIds
        )
      ) {
        return;
      }

      const scaledMeleeDamage = Math.max(
        1,
        Math.round(w.damage * (rt.damageMultiplier || 1))
      );
      const dmgResult = pilotCombatSystem.applyAuthoritativeDamageToPilot(
        state,
        player,
        scaledMeleeDamage,
        `${enemy.name} (${w.name})`,
        { x: enemy.x, y: enemy.y },
        enemy.id
      );

      // Si el piloto ejecutó una Parada Perfecta [E], el enemigo queda aturdido (STUNNED)
      if (dmgResult.parried) {
        this.stunGroundEnemy(
          state,
          rt,
          enemy,
          GROUND_ENEMY_AI_CONFIG.stunDurationOnParryMs,
          player.sessionId
        );
        return;
      }

      // Empuje físico (knockback) si el golpe impactó
      if (dmgResult.applied && w.knockbackPx > 0) {
        const kbFactor = dmgResult.blocked ? 0.35 : 1;
        const targetX =
          player.x + Math.cos(angleToPilot) * w.knockbackPx * kbFactor;
        const targetY =
          player.y + Math.sin(angleToPilot) * w.knockbackPx * kbFactor;
        const resolved = resolvePilotStationCollisions(
          player.x,
          player.y,
          targetX,
          targetY,
          16,
          openDoorIds,
          player.vx,
          player.vy
        );
        player.x = Math.round(resolved.x * 100) / 100;
        player.y = Math.round(resolved.y * 100) / 100;
      }
    });
  }

  /**
   * Dispara un proyectil (o abanico de perdigones para Escopetero) desde el arma de fuego del enemigo.
   */
  private fireEnemyWeaponShot(
    state: ArenaRoomState,
    rt: GroundEnemyServerRuntime,
    enemy: GroundEnemySchema,
    openDoorIds: ReadonlySet<string>
  ): void {
    const w = rt.spec.weapon;
    if (enemy.magAmmo <= 0) return;

    enemy.magAmmo = Math.max(0, enemy.magAmmo - 1);
    const baseAngle = rt.attackCycle.lockedAimAngleRad;
    const muzzleDist = rt.spec.radiusPx + 8;
    const spawnX = enemy.x + Math.cos(baseAngle) * muzzleDist;
    const spawnY = enemy.y + Math.sin(baseAngle) * muzzleDist;

    if (
      !isPointInsideStationHull(spawnX, spawnY) ||
      isSegmentBlockedByStationObstacle(
        enemy.x,
        enemy.y,
        spawnX,
        spawnY,
        openDoorIds
      )
    ) {
      return;
    }

    const count = Math.max(1, w.projectileCount);
    const totalSpreadRad = (w.spreadDeg * Math.PI) / 180;
    const jitterMaxRad = (w.accuracyJitterDeg * Math.PI) / 180;

    for (let i = 0; i < count; i += 1) {
      let offsetRad = 0;
      if (count > 1) {
        const fraction = i / (count - 1) - 0.5;
        offsetRad = fraction * totalSpreadRad;
      }
      // Determinismo suave basado en contador de proyectiles
      const jitterSign = (this.nextProjSeq + i) % 2 === 0 ? 1 : -1;
      const jitterRad =
        jitterSign *
        (((this.nextProjSeq * 37 + i * 13) % 100) / 100) *
        jitterMaxRad;
      const shotAngle = normalizeAngleRad(baseAngle + offsetRad + jitterRad);

      const projId = `geproj-${this.nextProjSeq++}`;
      const schemaProj = new ProjectileSchema();
      schemaProj.id = projId;
      schemaProj.ownerSessionId = enemy.id;
      schemaProj.faction = 'GROUND_ENEMY';
      schemaProj.x = Math.round(spawnX * 10) / 10;
      schemaProj.y = Math.round(spawnY * 10) / 10;
      schemaProj.vx =
        Math.round(Math.cos(shotAngle) * w.projectileSpeedPxPerSec * 10) / 10;
      schemaProj.vy =
        Math.round(Math.sin(shotAngle) * w.projectileSpeedPxPerSec * 10) / 10;
      schemaProj.radius = w.projectileRadiusPx;
      schemaProj.colorHex = w.colorHex;
      schemaProj.shape = rt.spec.id === 'SNIPER' ? 'DIAMOND' : 'CIRCLE';
      schemaProj.trailLength = rt.spec.id === 'SNIPER' ? 28 : 14;
      schemaProj.isDevastator = false;

      state.projectiles.set(projId, schemaProj);
      this.enemyProjectiles.set(projId, {
        id: projId,
        ownerEnemyId: enemy.id,
        sourceName: `${enemy.name} (${w.name})`,
        weaponId: w.id,
        damage: Math.max(1, Math.round(w.damage * (rt.damageMultiplier || 1))),
        knockbackPx: w.knockbackPx,
        maxRangePx: w.rangePx,
        traveledPx: 0,
      });
    }

    this.hooks.onCombatEvent({
      kind: 'GROUND_ENEMY_SHOT_FIRED',
      sessionId: '',
      enemyId: enemy.id,
      x: spawnX,
      y: spawnY,
      angleRad: baseAngle,
      colorHex: w.colorHex,
      weaponId: w.id,
      label: w.name,
    });
  }

  /**
   * Simula el avance de los proyectiles disparados por enemigos terrestres:
   *  - Colisionan con paredes, puertas cerradas y el límite de zonas protegidas
   *  - NO causan fuego amigo a otros enemigos terrestres
   *  - Impactan contra pilotos a pie fuera de zonas protegidas respetando Dodge, Block y Parry [E]
   */
  private stepGroundEnemyProjectiles(
    state: ArenaRoomState,
    pilotCombatSystem: ServerPilotCombatSystem,
    deltaTimeMs: number,
    openDoorIds: ReadonlySet<string>
  ): void {
    if (this.enemyProjectiles.size === 0) return;

    const dtSec = deltaTimeMs / 1000;
    const toRemove: string[] = [];

    this.enemyProjectiles.forEach((meta, projId) => {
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

      // No permitir que proyectiles enemigos entren en zonas protegidas ni atraviesen paredes/puertas cerradas
      if (
        !isPointInsideStationHull(nextX, nextY) ||
        isPointInGroundProtectedZone(nextX, nextY) ||
        isSegmentBlockedByStationObstacle(
          prevX,
          prevY,
          nextX,
          nextY,
          openDoorIds
        )
      ) {
        this.hooks.onCombatEvent({
          kind: 'PROJECTILE_IMPACT',
          sessionId: '',
          enemyId: meta.ownerEnemyId,
          x: prevX,
          y: prevY,
          colorHex: proj.colorHex,
        });
        toRemove.push(projId);
        return;
      }

      proj.x = nextX;
      proj.y = nextY;

      let hitPilot = false;
      state.players.forEach((player) => {
        if (hitPilot || isPilotInGroundProtectedZone(player)) {
          return;
        }
        const dist = distanceBetween(proj.x, proj.y, player.x, player.y);
        if (dist <= 16 + proj.radius) {
          hitPilot = true;
          const shooterEnemy = state.groundEnemies.get(meta.ownerEnemyId);
          const shooterRt = this.enemies.get(meta.ownerEnemyId);
          const originPos = shooterEnemy
            ? { x: shooterEnemy.x, y: shooterEnemy.y }
            : { x: prevX, y: prevY };

          const dmgResult = pilotCombatSystem.applyAuthoritativeDamageToPilot(
            state,
            player,
            meta.damage,
            meta.sourceName,
            originPos,
            meta.ownerEnemyId
          );

          // Si el piloto hace Parada [E] a corta distancia frente al tirador, lo aturde
          if (
            dmgResult.parried &&
            shooterEnemy &&
            shooterRt &&
            distanceBetween(player.x, player.y, shooterEnemy.x, shooterEnemy.y) <=
              160
          ) {
            this.stunGroundEnemy(
              state,
              shooterRt,
              shooterEnemy,
              GROUND_ENEMY_AI_CONFIG.stunDurationOnParryMs,
              player.sessionId
            );
          }
        }
      });

      if (hitPilot || meta.traveledPx >= meta.maxRangePx) {
        toRemove.push(projId);
      }
    });

    for (const projId of toRemove) {
      this.enemyProjectiles.delete(projId);
      state.projectiles.delete(projId);
    }
  }

  /**
   * Habilidades tácticas del Ingeniero de Apoyo (`SUPPORT_ENGINEER`):
   *  1. Despliega una barrera energética temporal frente a sí mismo/aliados cuando hay un piloto hostil en combate.
   *  2. Aplica una mejora defensiva limitada (escudo temporal finito + reducción de daño) a un aliado cercano.
   *  - Nunca cura de forma infinita ni genera enemigos adicionales.
   */
  private tryExecuteSupportEngineerAbilities(
    state: ArenaRoomState,
    rt: GroundEnemyServerRuntime,
    enemy: GroundEnemySchema,
    targetInfo: {
      player: PlayerSchema;
      distancePx: number;
      hasLineOfSight: boolean;
      angleToTarget: number;
    } | null,
    openDoorIds: ReadonlySet<string>
  ): boolean {
    if (!targetInfo) return false;

    // A. Mejora defensiva limitada a un aliado cercano (o a sí mismo si no hay otro aliado sin buff)
    if (rt.buffCooldownRemainingMs <= 0) {
      let bestAllyRt: GroundEnemyServerRuntime | null = null;
      let bestAllySchema: GroundEnemySchema | null = null;

      this.enemies.forEach((candidateRt) => {
        const candidateSchema = state.groundEnemies.get(candidateRt.id);
        if (
          !candidateSchema ||
          candidateSchema.hp <= 0 ||
          candidateSchema.hasDefensiveBuff
        ) {
          return;
        }
        const dist = distanceBetween(
          enemy.x,
          enemy.y,
          candidateSchema.x,
          candidateSchema.y
        );
        if (dist <= GROUND_ENEMY_AI_CONFIG.engineerBuff.rangePx) {
          if (
            !bestAllySchema ||
            candidateRt.id !== rt.id
          ) {
            bestAllyRt = candidateRt;
            bestAllySchema = candidateSchema;
          }
        }
      });

      if (bestAllyRt && bestAllySchema) {
        const allyRt: GroundEnemyServerRuntime = bestAllyRt;
        const allySchema: GroundEnemySchema = bestAllySchema;
        rt.buffCooldownRemainingMs =
          GROUND_ENEMY_AI_CONFIG.engineerBuff.cooldownMs;
        allyRt.defensiveBuffRemainingMs =
          GROUND_ENEMY_AI_CONFIG.engineerBuff.durationMs;
        allySchema.hasDefensiveBuff = true;
        allySchema.shieldHp =
          GROUND_ENEMY_AI_CONFIG.engineerBuff.shieldAmountHp;

        this.hooks.onCombatEvent({
          kind: 'GROUND_ENEMY_BUFF_APPLIED',
          sessionId: '',
          enemyId: allySchema.id,
          x: allySchema.x,
          y: allySchema.y,
          amount: GROUND_ENEMY_AI_CONFIG.engineerBuff.shieldAmountHp,
          colorHex: '#2dd4bf',
          label: `ESCUDO TÁCTICO +${GROUND_ENEMY_AI_CONFIG.engineerBuff.shieldAmountHp}`,
        });
      }
    }

    // B. Desplegar barrera protectora temporal si no tiene una activa y el enfriamiento terminó
    if (rt.barrierCooldownRemainingMs <= 0 && targetInfo.hasLineOfSight) {
      let hasActiveBarrier = false;
      this.barriers.forEach((b) => {
        if (b.ownerEnemyId === enemy.id && b.hp > 0 && b.remainingMs > 0) {
          hasActiveBarrier = true;
        }
      });

      if (!hasActiveBarrier) {
        const deployDist =
          GROUND_ENEMY_AI_CONFIG.engineerBarrier.deployDistancePx;
        const bx =
          enemy.x + Math.cos(targetInfo.angleToTarget) * deployDist;
        const by =
          enemy.y + Math.sin(targetInfo.angleToTarget) * deployDist;

        if (
          isPointInsideStationHull(bx, by) &&
          !isPointInGroundProtectedZone(bx, by) &&
          !isSegmentBlockedByStationObstacle(
            enemy.x,
            enemy.y,
            bx,
            by,
            openDoorIds
          )
        ) {
          rt.barrierCooldownRemainingMs =
            GROUND_ENEMY_AI_CONFIG.engineerBarrier.cooldownMs;
          const barrierId = `GBR-${this.nextBarrierSeq++}`;
          const snapshot: GroundBarrierRuntimeSnapshot = {
            id: barrierId,
            ownerEnemyId: enemy.id,
            x: bx,
            y: by,
            angleRad: targetInfo.angleToTarget,
            widthPx: GROUND_ENEMY_AI_CONFIG.engineerBarrier.widthPx,
            thicknessPx: GROUND_ENEMY_AI_CONFIG.engineerBarrier.thicknessPx,
            hp: GROUND_ENEMY_AI_CONFIG.engineerBarrier.hp,
            maxHp: GROUND_ENEMY_AI_CONFIG.engineerBarrier.hp,
            remainingMs: GROUND_ENEMY_AI_CONFIG.engineerBarrier.durationMs,
          };
          this.barriers.set(barrierId, snapshot);
          this.syncBarriersToSchema(state);

          this.hooks.onCombatEvent({
            kind: 'GROUND_ENEMY_BARRIER_DEPLOYED',
            sessionId: '',
            enemyId: enemy.id,
            x: bx,
            y: by,
            angleRad: targetInfo.angleToTarget,
            radiusPx: snapshot.widthPx,
            colorHex: '#2dd4bf',
            label: 'BARRERA ENERGÉTICA DESPLEGADA',
          });
          return true;
        }
      }
    }

    return false;
  }

  public damageEngineerBarrier(
    state: ArenaRoomState,
    barrierId: string,
    damage: number,
    attackerSessionId: string
  ): boolean {
    const existing = this.barriers.get(barrierId);
    if (!existing || existing.hp <= 0) return false;

    const applied = Math.max(1, Math.round(damage));
    const nextHp = Math.max(0, existing.hp - applied);
    if (nextHp <= 0) {
      this.barriers.delete(barrierId);
    } else {
      this.barriers.set(barrierId, {
        ...existing,
        hp: nextHp,
      });
    }
    this.syncBarriersToSchema(state);

    this.hooks.onCombatEvent({
      kind: 'GROUND_ENEMY_HIT',
      sessionId: attackerSessionId,
      enemyId: barrierId,
      x: existing.x,
      y: existing.y,
      amount: applied,
      targetKind: 'GROUND_BARRIER',
      colorHex: '#2dd4bf',
      label: nextHp <= 0 ? 'BARRERA DESTRUIDA' : `BARRERA -${applied}`,
    });
    return true;
  }

  private stepEngineerBarriers(
    state: ArenaRoomState,
    deltaTimeMs: number
  ): void {
    if (this.barriers.size === 0) return;
    let changed = false;
    const toDelete: string[] = [];

    this.barriers.forEach((b, id) => {
      const nextRem = b.remainingMs - deltaTimeMs;
      if (nextRem <= 0 || b.hp <= 0) {
        toDelete.push(id);
        changed = true;
      } else {
        this.barriers.set(id, {
          ...b,
          remainingMs: nextRem,
        });
        changed = true;
      }
    });

    for (const id of toDelete) {
      this.barriers.delete(id);
    }
    if (changed) {
      this.syncBarriersToSchema(state);
    }
  }

  private syncBarriersToSchema(state: ArenaRoomState): void {
    state.stationSystems.groundBarriersStateCsv =
      serializeGroundBarriersStateCsv(Array.from(this.barriers.values()));
  }

  /**
   * Aplica daño autoritativo de un piloto (arma de fuego, arma cuerpo a cuerpo o ataque sin armas)
   * o de una torreta de seguridad contra un enemigo terrestre.
   */
  public applyDamageToGroundEnemy(
    state: ArenaRoomState,
    enemyId: string,
    rawDamage: number,
    attackerSessionId: string,
    hitAngleRad: number,
    knockbackPx: number,
    interruptPower: number,
    weaponId: string,
    openDoorIds: ReadonlySet<string>
  ): { applied: boolean; defeated: boolean; finalDamage: number } {
    const rt = this.enemies.get(enemyId);
    const enemy = state.groundEnemies.get(enemyId);
    if (!rt || !enemy || enemy.hp <= 0 || rawDamage <= 0) {
      return { applied: false, defeated: false, finalDamage: 0 };
    }

    let effectiveDamage = rawDamage;
    if (enemy.hasDefensiveBuff) {
      effectiveDamage = Math.max(
        1,
        Math.round(
          rawDamage *
            (1 - GROUND_ENEMY_AI_CONFIG.engineerBuff.damageReductionRatio)
        )
      );
    }

    let remainingDamage = Math.max(1, Math.round(effectiveDamage));
    if (enemy.shieldHp > 0) {
      const absorbed = Math.min(enemy.shieldHp, remainingDamage);
      enemy.shieldHp -= absorbed;
      remainingDamage -= absorbed;
      if (enemy.shieldHp <= 0) {
        enemy.hasDefensiveBuff = false;
        rt.defensiveBuffRemainingMs = 0;
      }
    }

    if (remainingDamage > 0) {
      enemy.hp = Math.max(0, enemy.hp - remainingDamage);
    }

    const totalApplied = Math.max(1, Math.round(effectiveDamage));
    rt.hitFlashRemainingMs = GROUND_ENEMY_AI_CONFIG.hitReactionDurationMs;

    // Alertar al enemigo hacia el atacante si estaba en PATROL / GUARD / INVESTIGATE
    const attacker = attackerSessionId
      ? state.players.get(attackerSessionId)
      : undefined;
    if (attacker && !isPilotInGroundProtectedZone(attacker)) {
      rt.targetSessionId = attacker.sessionId;
      rt.lastKnownTargetX = attacker.x;
      rt.lastKnownTargetY = attacker.y;
      rt.hasLastKnownTarget = true;
      rt.investigateRemainingMs = GROUND_ENEMY_AI_CONFIG.investigateDurationMs;
      if (
        rt.aiState === 'PATROL' ||
        rt.aiState === 'GUARD' ||
        rt.aiState === 'INVESTIGATE'
      ) {
        this.transitionAIState(rt, enemy, 'CHASE');
      }
    }

    // Empuje físico (respetando resistencia al retroceso de la clase, p. ej. Pesado)
    if (knockbackPx > 0 && enemy.hp > 0) {
      const effectiveKb =
        knockbackPx * Math.max(0.1, 1 - rt.spec.knockbackResistance);
      const nextX = enemy.x + Math.cos(hitAngleRad) * effectiveKb;
      const nextY = enemy.y + Math.sin(hitAngleRad) * effectiveKb;
      this.applyValidatedEnemyPosition(enemy, nextX, nextY, openDoorIds);
    }

    this.hooks.onCombatEvent({
      kind: 'GROUND_ENEMY_HIT',
      sessionId: attackerSessionId,
      enemyId: enemy.id,
      x: enemy.x,
      y: enemy.y,
      amount: totalApplied,
      targetKind: 'GROUND_ENEMY',
      weaponId,
      colorHex: rt.spec.accentColorHex,
      label: `${enemy.name} -${totalApplied}`,
    });

    if (enemy.hp <= 0) {
      this.cancelActiveAttackCycle(rt, enemy);
      enemy.animState = 'DEATH';
      enemy.vx = 0;
      enemy.vy = 0;
      rt.respawnRemainingMs = rt.isInvasionUnit
        ? -1
        : GROUND_ENEMY_AI_CONFIG.defaultRespawnDelayMs;

      if (attacker && this.hooks.onEnemyDefeatedReward) {
        this.hooks.onEnemyDefeatedReward(
          attacker,
          rt.spec,
          enemy.name,
          enemy.x,
          enemy.y
        );
      }

      this.hooks.onGroundEnemyDefeated?.(
        state,
        enemy,
        attacker,
        rt.isInvasionUnit
      );

      this.hooks.onCombatEvent({
        kind: 'GROUND_ENEMY_DEFEATED',
        sessionId: attackerSessionId,
        enemyId: enemy.id,
        x: enemy.x,
        y: enemy.y,
        amount: rt.spec.xpReward,
        targetKind: 'GROUND_ENEMY',
        colorHex: rt.spec.primaryColorHex,
        label: `${enemy.name} DERROTADO`,
      });

      return { applied: true, defeated: true, finalDamage: totalApplied };
    }

    // Si el ataque del piloto tiene alto poder de interrupción (patada, golpe pesado, maza)
    if (
      interruptPower >= 2 &&
      (rt.spec.id !== 'HEAVY' || interruptPower >= 3)
    ) {
      this.stunGroundEnemy(
        state,
        rt,
        enemy,
        750 + interruptPower * 220,
        attackerSessionId
      );
    } else if (rt.attackCycle.phase === 'NONE') {
      enemy.animState = 'HIT';
    }

    return { applied: true, defeated: false, finalDamage: totalApplied };
  }

  public stunGroundEnemy(
    _state: ArenaRoomState,
    rt: GroundEnemyServerRuntime,
    enemy: GroundEnemySchema,
    durationMs: number,
    sourceSessionId: string = ''
  ): void {
    this.cancelActiveAttackCycle(rt, enemy);
    rt.stunRemainingMs = Math.max(rt.stunRemainingMs, durationMs);
    this.transitionAIState(rt, enemy, 'STUNNED');
    enemy.animState = 'STUNNED';
    enemy.vx = 0;
    enemy.vy = 0;

    this.hooks.onCombatEvent({
      kind: 'GROUND_ENEMY_STUNNED',
      sessionId: sourceSessionId,
      enemyId: enemy.id,
      x: enemy.x,
      y: enemy.y,
      colorHex: '#fbbf24',
      label: `${enemy.name} ATURDIDO`,
    });
  }

  private cancelActiveAttackCycle(
    rt: GroundEnemyServerRuntime,
    enemy: GroundEnemySchema
  ): void {
    rt.attackCycle.phase = 'NONE';
    rt.attackCycle.elapsedMs = 0;
    rt.attackCycle.comboStep = 0;
    enemy.telegraphActive = false;
    enemy.telegraphProgress = 0;
  }

  private triggerTacticalDodge(
    rt: GroundEnemyServerRuntime,
    angleToTarget: number
  ): void {
    rt.dodgeCooldownRemainingMs = rt.spec.tacticalDodgeCooldownMs;
    rt.dodgeActiveRemainingMs = 240;
    rt.strafeSign = rt.strafeSign === 1 ? -1 : 1;
    const dodgeAngle = angleToTarget + (Math.PI / 2) * rt.strafeSign;
    const dodgeSpeed = rt.spec.runSpeedPxPerSec * 1.65;
    rt.dodgeVelX = Math.cos(dodgeAngle) * dodgeSpeed;
    rt.dodgeVelY = Math.sin(dodgeAngle) * dodgeSpeed;
  }

  private selectBestPilotTarget(
    state: ArenaRoomState,
    rt: GroundEnemyServerRuntime,
    enemy: GroundEnemySchema,
    openDoorIds: ReadonlySet<string>
  ): {
    player: PlayerSchema;
    distancePx: number;
    hasLineOfSight: boolean;
    angleToTarget: number;
  } | null {
    let bestCandidate: {
      player: PlayerSchema;
      distancePx: number;
      hasLineOfSight: boolean;
      angleToTarget: number;
      score: number;
    } | null = null;

    state.players.forEach((player) => {
      if (isPilotInGroundProtectedZone(player)) {
        return;
      }
      if (player.economy.pilotIncapacitated) {
        return;
      }

      const dist = distanceBetween(enemy.x, enemy.y, player.x, player.y);
      const maxDetectDist =
        player.sessionId === rt.targetSessionId
          ? rt.spec.visionRangePx * 1.25
          : rt.spec.visionRangePx;
      if (dist > maxDetectDist) {
        return;
      }

      const angleToTarget = Math.atan2(player.y - enemy.y, player.x - enemy.x);
      const blockedByWallOrDoor = isSegmentBlockedByStationObstacle(
        enemy.x,
        enemy.y,
        player.x,
        player.y,
        openDoorIds
      );
      const hasLineOfSight = !blockedByWallOrDoor;

      if (!hasLineOfSight && player.sessionId !== rt.targetSessionId) {
        return;
      }

      // Puntuación de amenaza: prioriza línea de visión, cercanía y objetivo actual
      let score = 1000 - dist;
      if (hasLineOfSight) score += 300;
      if (player.sessionId === rt.targetSessionId) score += 120;

      if (!bestCandidate || score > bestCandidate.score) {
        bestCandidate = {
          player,
          distancePx: dist,
          hasLineOfSight,
          angleToTarget,
          score,
        };
      }
    });

    return bestCandidate;
  }

  private selectBestCoverPoint(
    rt: GroundEnemyServerRuntime,
    threatPlayer: PlayerSchema
  ): { x: number; y: number } {
    let bestPt = rt.slot.coverPoints[0] ?? {
      x: rt.slot.spawnX,
      y: rt.slot.spawnY,
    };
    let bestDistFromThreat = -1;
    for (const pt of rt.slot.coverPoints) {
      const dThreat = distanceBetween(
        pt.x,
        pt.y,
        threatPlayer.x,
        threatPlayer.y
      );
      if (dThreat > bestDistFromThreat) {
        bestDistFromThreat = dThreat;
        bestPt = pt;
      }
    }
    return bestPt;
  }

  private stepPatrolBehavior(
    enemy: GroundEnemySchema,
    rt: GroundEnemyServerRuntime,
    dtSec: number,
    openDoorIds: ReadonlySet<string>
  ): void {
    const waypoints = rt.slot.patrolWaypoints;
    if (waypoints.length === 0) {
      this.transitionAIState(rt, enemy, 'GUARD');
      enemy.animState = 'IDLE';
      enemy.vx = 0;
      enemy.vy = 0;
      return;
    }

    this.transitionAIState(rt, enemy, 'PATROL');
    const wp = waypoints[rt.patrolWaypointIndex % waypoints.length];
    const dist = distanceBetween(enemy.x, enemy.y, wp.x, wp.y);

    if (dist <= 20) {
      rt.patrolWaypointIndex = (rt.patrolWaypointIndex + 1) % waypoints.length;
      rt.guardPauseRemainingMs = 950;
      this.transitionAIState(rt, enemy, 'GUARD');
      enemy.animState = 'IDLE';
      enemy.vx = 0;
      enemy.vy = 0;
      return;
    }

    this.steerEnemyTowards(
      enemy,
      rt,
      wp.x,
      wp.y,
      rt.spec.walkSpeedPxPerSec,
      dtSec,
      openDoorIds
    );
    enemy.animState = rt.hitFlashRemainingMs > 0 ? 'HIT' : 'WALK';
  }

  private steerEnemyTowards(
    enemy: GroundEnemySchema,
    rt: GroundEnemyServerRuntime,
    targetX: number,
    targetY: number,
    speedPxPerSec: number,
    dtSec: number,
    openDoorIds: ReadonlySet<string>
  ): void {
    // Evitar nunca dirigir al enemigo dentro del Hangar protegido
    const safeTargetY = Math.min(
      targetY,
      GROUND_PROTECTED_HANGAR_RECT.minY - 26
    );
    const angle = Math.atan2(safeTargetY - enemy.y, targetX - enemy.x);
    let vx = Math.cos(angle) * speedPxPerSec;
    let vy = Math.sin(angle) * speedPxPerSec;

    // Detección de atasco contra pared o esquina -> deslizamiento lateral suave
    const movedSinceCheck = distanceBetween(
      enemy.x,
      enemy.y,
      rt.lastProgressX,
      rt.lastProgressY
    );
    if (movedSinceCheck < 3) {
      rt.stuckTimerMs += dtSec * 1000;
      if (rt.stuckTimerMs >= 300) {
        const slideAngle = angle + (Math.PI / 2) * rt.strafeSign;
        vx = Math.cos(slideAngle) * speedPxPerSec;
        vy = Math.sin(slideAngle) * speedPxPerSec;
        if (rt.stuckTimerMs >= 750) {
          rt.strafeSign = rt.strafeSign === 1 ? -1 : 1;
          rt.stuckTimerMs = 0;
        }
      }
    } else {
      rt.stuckTimerMs = 0;
      rt.lastProgressX = enemy.x;
      rt.lastProgressY = enemy.y;
    }

    enemy.facingAngle = angle;
    enemy.aimAngle = angle;
    this.moveEnemyWithCollisions(enemy, vx, vy, dtSec, openDoorIds, rt);
  }

  private moveEnemyWithCollisions(
    enemy: GroundEnemySchema,
    vx: number,
    vy: number,
    dtSec: number,
    openDoorIds: ReadonlySet<string>,
    rt: GroundEnemyServerRuntime
  ): void {
    const desiredX = enemy.x + vx * dtSec;
    const desiredY = enemy.y + vy * dtSec;
    this.applyValidatedEnemyPosition(
      enemy,
      desiredX,
      desiredY,
      openDoorIds,
      vx,
      vy,
      rt.spec.radiusPx
    );
  }

  private applyValidatedEnemyPosition(
    enemy: GroundEnemySchema,
    desiredX: number,
    desiredY: number,
    openDoorIds: ReadonlySet<string>,
    vx: number = 0,
    vy: number = 0,
    radiusPx: number = 16
  ): void {
    // Nunca permitir que el enemigo entre en el Hangar Principal protegido (Y >= 3750)
    const clampedDesiredY =
      desiredX >= GROUND_PROTECTED_HANGAR_RECT.minX - 24 &&
      desiredX <= GROUND_PROTECTED_HANGAR_RECT.maxX + 24
        ? Math.min(desiredY, GROUND_PROTECTED_HANGAR_RECT.minY - 22)
        : desiredY;

    const resolved = resolvePilotStationCollisions(
      enemy.x,
      enemy.y,
      desiredX,
      clampedDesiredY,
      radiusPx,
      openDoorIds,
      vx,
      vy
    );

    enemy.x = Math.round(resolved.x * 100) / 100;
    enemy.y = Math.round(resolved.y * 100) / 100;
    enemy.vx = Math.round(resolved.vx * 100) / 100;
    enemy.vy = Math.round(resolved.vy * 100) / 100;
  }

  private stepInteriorSecurityTurretsAgainstGroundEnemies(
    state: ArenaRoomState,
    deltaTimeMs: number,
    openDoorIds: ReadonlySet<string>
  ): void {
    const turretStateById = new Map<string, string>();
    for (const pair of (state.stationSystems.turretStatesCsv || '').split(',')) {
      const [id, st] = pair.split(':').map((s) => s.trim());
      if (id && st) turretStateById.set(id, st);
    }

    for (const turret of STATION_INTERIOR_TURRETS) {
      const cd = this.turretCooldownById.get(turret.id) ?? 0;
      if (cd > 0) {
        this.turretCooldownById.set(turret.id, Math.max(0, cd - deltaTimeMs));
        continue;
      }
      if (turretStateById.get(turret.id) !== 'ARMED') {
        continue;
      }

      let targetEnemy: GroundEnemySchema | null = null;
      let bestDist = turret.rangePx;

      state.groundEnemies.forEach((enemy) => {
        if (enemy.hp <= 0) return;
        const dist = distanceBetween(turret.x, turret.y, enemy.x, enemy.y);
        if (dist > bestDist) return;
        if (
          isSegmentBlockedByStationObstacle(
            turret.x,
            turret.y,
            enemy.x,
            enemy.y,
            openDoorIds
          )
        ) {
          return;
        }
        bestDist = dist;
        targetEnemy = enemy;
      });

      if (targetEnemy) {
        const hitEnemy = targetEnemy as GroundEnemySchema;
        this.turretCooldownById.set(turret.id, 950);
        const angle = Math.atan2(
          hitEnemy.y - turret.y,
          hitEnemy.x - turret.x
        );
        this.applyDamageToGroundEnemy(
          state,
          hitEnemy.id,
          12,
          '',
          angle,
          8,
          1,
          turret.id,
          openDoorIds
        );
      }
    }
  }

  private respawnGroundEnemy(
    state: ArenaRoomState,
    rt: GroundEnemyServerRuntime,
    enemy: GroundEnemySchema,
    connectedPlayerCount: number
  ): void {
    const scaledMaxHp = computeScaledGroundEnemyMaxHp(
      rt.spec.baseMaxHp,
      connectedPlayerCount
    );
    enemy.x = rt.slot.spawnX;
    enemy.y = rt.slot.spawnY;
    enemy.vx = 0;
    enemy.vy = 0;
    enemy.hp = scaledMaxHp;
    enemy.maxHp = scaledMaxHp;
    enemy.shieldHp = 0;
    enemy.hasDefensiveBuff = false;
    enemy.magAmmo = rt.spec.weapon.magSize;
    enemy.telegraphActive = false;
    enemy.telegraphProgress = 0;
    rt.respawnRemainingMs = 0;
    rt.reloadRemainingMs = 0;
    rt.stunRemainingMs = 0;
    rt.retreatRemainingMs = 0;
    rt.hasLastKnownTarget = false;
    rt.targetSessionId = '';
    this.transitionAIState(rt, enemy, 'PATROL');
    enemy.animState = 'IDLE';
  }

  private rescaleEnemiesForPlayerCount(
    state: ArenaRoomState,
    connectedPlayerCount: number
  ): void {
    this.enemies.forEach((rt) => {
      const enemy = state.groundEnemies.get(rt.id);
      if (!enemy || enemy.hp <= 0) return;
      const prevRatio = enemy.hp / Math.max(1, enemy.maxHp);
      const nextMax = computeScaledGroundEnemyMaxHp(
        rt.spec.baseMaxHp,
        connectedPlayerCount
      );
      enemy.maxHp = nextMax;
      enemy.hp = Math.max(1, Math.min(nextMax, Math.round(nextMax * prevRatio)));
    });
  }

  private countConnectedPlayers(state: ArenaRoomState): number {
    let count = 0;
    state.players.forEach((p) => {
      if (p.connected) count += 1;
    });
    return count;
  }

  /**
   * Etapa 5.3 — Comportamiento táctico del Saboteador (`SABOTEUR`):
   *  - Se desplaza hacia una terminal/instalación objetivo para deshabilitarla temporalmente.
   *  - Si es descubierto de cerca por un piloto o recibe daño, interrumpe el sabotaje y
   *    retrocede o combate con su pistola disruptora.
   */
  private stepSaboteurBehavior(
    state: ArenaRoomState,
    rt: GroundEnemyServerRuntime,
    enemy: GroundEnemySchema,
    targetInfo: {
      player: PlayerSchema;
      distancePx: number;
      hasLineOfSight: boolean;
      angleToTarget: number;
    } | null,
    deltaTimeMs: number,
    dtSec: number,
    openDoorIds: ReadonlySet<string>
  ): boolean {
    const discoveredClose =
      Boolean(targetInfo && targetInfo.hasLineOfSight && targetInfo.distancePx < 190) ||
      rt.hitFlashRemainingMs > 0;

    if (discoveredClose) {
      if (rt.specialChannelElapsedMs > 0) {
        rt.specialChannelElapsedMs = 0;
        enemy.telegraphActive = false;
        enemy.telegraphKind = 'NONE';
        enemy.telegraphProgress = 0;
      }
      // Dejar que el flujo de combate normal gestione RETREAT o COMBAT
      return false;
    }

    const terminalId: StationTerminalId =
      rt.assignedTerminalId && rt.assignedTerminalId !== 'HANGAR_CONSOLE'
        ? rt.assignedTerminalId
        : 'OPERATIONS_CONSOLE';
    const terminal = STATION_TERMINALS[terminalId];
    if (!terminal || rt.specialCooldownRemainingMs > 0) {
      return false;
    }

    const distToTerminal = distanceBetween(
      enemy.x,
      enemy.y,
      terminal.x,
      terminal.y
    );

    if (distToTerminal > 110) {
      rt.specialChannelElapsedMs = 0;
      enemy.telegraphActive = false;
      this.transitionAIState(rt, enemy, 'APPROACH');
      this.steerEnemyTowards(
        enemy,
        rt,
        terminal.x,
        terminal.y,
        rt.spec.runSpeedPxPerSec,
        dtSec,
        openDoorIds
      );
      enemy.animState = 'RUN';
      return true;
    }

    // Canalizando sabotaje sobre la terminal
    const channelDurationMs = rt.spec.sabotageChannelMs ?? 2200;
    rt.specialChannelElapsedMs += deltaTimeMs;
    const progress = clamp(rt.specialChannelElapsedMs / channelDurationMs, 0, 1);

    this.transitionAIState(rt, enemy, 'COMBAT');
    enemy.vx = 0;
    enemy.vy = 0;
    enemy.animState = 'PREPARE';
    enemy.facingAngle = Math.atan2(terminal.y - enemy.y, terminal.x - enemy.x);
    enemy.aimAngle = enemy.facingAngle;
    enemy.telegraphActive = true;
    enemy.telegraphKind = 'SABOTAGE_CHANNEL';
    enemy.telegraphProgress = Math.round(progress * 100) / 100;
    enemy.telegraphAngle = enemy.facingAngle;
    enemy.telegraphRangePx = 95;

    if (rt.specialChannelElapsedMs >= channelDurationMs) {
      rt.specialChannelElapsedMs = 0;
      rt.specialCooldownRemainingMs = 9500;
      enemy.telegraphActive = false;
      enemy.telegraphKind = 'NONE';
      enemy.telegraphProgress = 0;
      enemy.animState = 'ATTACK';

      this.hooks.onCombatEvent({
        kind: 'SABOTEUR_TERMINAL_HIT',
        sessionId: '',
        enemyId: enemy.id,
        x: terminal.x,
        y: terminal.y,
        radiusPx: 95,
        colorHex: '#eab308',
        label: `SABOTAJE EN ${terminal.shortLabel}`,
      });

      this.hooks.onSaboteurCompletedSabotage?.(state, enemy, terminalId);

      // Tras sabotear, retrocede brevemente para recolocarse
      rt.retreatRemainingMs = 1500;
      this.transitionAIState(rt, enemy, 'RETREAT');
    }

    return true;
  }

  /**
   * Etapa 5.3 — Comportamiento táctico de la Unidad de Demolición (`DEMOLITION`):
   *  - Se dirige a compuertas interiores y accesos vulnerables.
   *  - Telegrafía claramente una carga de demolición (`DEMOLITION_CHARGE`) antes de detonar.
   *  - Daña temporalmente compuertas y a pilotos cercanos no protegidos; jamás destruye la estación.
   */
  private stepDemolitionBehavior(
    state: ArenaRoomState,
    rt: GroundEnemyServerRuntime,
    enemy: GroundEnemySchema,
    pilotCombatSystem: ServerPilotCombatSystem,
    targetInfo: {
      player: PlayerSchema;
      distancePx: number;
      hasLineOfSight: boolean;
      angleToTarget: number;
    } | null,
    deltaTimeMs: number,
    dtSec: number,
    openDoorIds: ReadonlySet<string>
  ): boolean {
    // Si hay un piloto muy cerca (< 90 px) y no está ya cargando demolición, combate directo
    if (
      rt.specialChannelElapsedMs <= 0 &&
      targetInfo &&
      targetInfo.hasLineOfSight &&
      targetInfo.distancePx <= 90
    ) {
      return false;
    }

    const targetDoor =
      STATION_INTERIOR_DOORS.find(
        (d) =>
          d.id === rt.assignedDoorId &&
          !d.connects.includes('HANGAR_MAIN')
      ) ??
      STATION_INTERIOR_DOORS.find(
        (d) => !d.connects.includes('HANGAR_MAIN') && d.id === 'D-OPS-S'
      );

    if (!targetDoor || rt.specialCooldownRemainingMs > 0) {
      return false;
    }

    const distToDoor = distanceBetween(
      enemy.x,
      enemy.y,
      targetDoor.centerX,
      targetDoor.centerY
    );

    if (distToDoor > 110 && rt.specialChannelElapsedMs <= 0) {
      this.transitionAIState(rt, enemy, 'APPROACH');
      this.steerEnemyTowards(
        enemy,
        rt,
        targetDoor.centerX,
        targetDoor.centerY,
        rt.spec.walkSpeedPxPerSec,
        dtSec,
        openDoorIds
      );
      enemy.animState = 'WALK';
      return true;
    }

    const chargeMs = rt.spec.demolitionChargeMs ?? 1450;
    const blastRadius = rt.spec.demolitionBlastRadiusPx ?? 115;
    const doorDamage = rt.spec.demolitionDoorDamage ?? 45;

    if (rt.specialChannelElapsedMs === 0) {
      this.hooks.onCombatEvent({
        kind: 'GROUND_ENEMY_ATTACK_TELEGRAPH',
        sessionId: '',
        enemyId: enemy.id,
        x: enemy.x,
        y: enemy.y,
        angleRad: Math.atan2(
          targetDoor.centerY - enemy.y,
          targetDoor.centerX - enemy.x
        ),
        radiusPx: blastRadius,
        colorHex: '#fb7185',
        weaponId: rt.spec.weapon.id,
        label: '¡CARGA DE DEMOLICIÓN INMINENTE!',
      });
    }

    rt.specialChannelElapsedMs += deltaTimeMs;
    const progress = clamp(rt.specialChannelElapsedMs / chargeMs, 0, 1);

    this.transitionAIState(rt, enemy, 'COMBAT');
    enemy.vx = 0;
    enemy.vy = 0;
    enemy.animState = 'PREPARE';
    enemy.facingAngle = Math.atan2(
      targetDoor.centerY - enemy.y,
      targetDoor.centerX - enemy.x
    );
    enemy.aimAngle = enemy.facingAngle;
    enemy.telegraphActive = true;
    enemy.telegraphKind = 'DEMOLITION_CHARGE';
    enemy.telegraphProgress = Math.round(progress * 100) / 100;
    enemy.telegraphAngle = enemy.facingAngle;
    enemy.telegraphRangePx = blastRadius;

    if (rt.specialChannelElapsedMs >= chargeMs) {
      rt.specialChannelElapsedMs = 0;
      rt.specialCooldownRemainingMs = 8500;
      enemy.telegraphActive = false;
      enemy.telegraphKind = 'NONE';
      enemy.telegraphProgress = 0;
      enemy.animState = 'ATTACK';

      this.hooks.onCombatEvent({
        kind: 'DEMOLITION_CHARGE_BLAST',
        sessionId: '',
        enemyId: enemy.id,
        x: targetDoor.centerX,
        y: targetDoor.centerY,
        radiusPx: blastRadius,
        colorHex: '#fb7185',
        label: `CARGA DE DEMOLICIÓN EN ${targetDoor.id}`,
      });

      this.hooks.onDemolitionDamagedDoor?.(state, enemy, targetDoor.id, doorDamage);

      // Daño en área a pilotos cercanos no protegidos que no esquiven
      const blastDmg = Math.max(
        1,
        Math.round(rt.spec.weapon.damage * (rt.damageMultiplier || 1))
      );
      state.players.forEach((player) => {
        if (isPilotInGroundProtectedZone(player)) return;
        const d = distanceBetween(
          targetDoor.centerX,
          targetDoor.centerY,
          player.x,
          player.y
        );
        if (d <= blastRadius) {
          pilotCombatSystem.applyAuthoritativeDamageToPilot(
            state,
            player,
            blastDmg,
            `${enemy.name} (Carga de Demolición)`,
            { x: targetDoor.centerX, y: targetDoor.centerY },
            enemy.id
          );
        }
      });
    }

    return true;
  }

  private transitionAIState(
    rt: GroundEnemyServerRuntime,
    enemy: GroundEnemySchema,
    nextState: GroundEnemyAIState
  ): void {
    rt.aiState = nextState;
    enemy.aiState = nextState;
  }
}
