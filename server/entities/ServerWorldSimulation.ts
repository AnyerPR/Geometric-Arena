import { ARENA_CONFIG } from '../../shared/config/ArenaConfig';
import {
  ACTIVE_ENEMY_ARCHETYPE_IDS,
  ENEMY_ARCHETYPES,
  ENEMY_SPAWNER_CONFIG,
} from '../../shared/config/EnemyConfig';
import {
  POLYGON_ARCHETYPES,
  POLYGON_SPAWNER_CONFIG,
} from '../../shared/config/PolygonConfig';
import { SAFE_ZONE_CONFIG } from '../../shared/config/SafeZoneConfig';
import {
  STATION_PILOT_CONFIG,
} from '../../shared/config/SpaceStationConfig';
import {
  clamp,
  clampCircleWithinRect,
  distanceBetween,
  enforceOutsideCircularBoundary,
  isPointInsideCircle,
  rotateTo,
} from '../../shared/math/GeometryMath';
import { normalizeAngleRad } from '../../shared/math/PlayerPhysicsMath';
import {
  isCircleExcludedFromStationHull,
  isPointInsideStationHull,
  isSegmentIntersectingStationHull,
  repelCircleFromStationHull,
  signedDistanceToStationHull,
} from '../../shared/math/StationCollisionMath';
import {
  type EnemyAIState,
  type EnemyArchetypeConfigSpec,
  type EnemyArchetypeId,
  type PolygonType,
} from '../../shared/types/SimulationTypes';
import {
  type ArenaRoomState,
  EnemySchema,
  type PlayerSchema,
  PolygonSchema,
} from '../schema/ArenaRoomState';
import {
  getEvolutionDefinition,
  isPlayerProtectedFromExteriorThreat,
  type ServerPlayerProgression,
} from './ServerPlayerProgression';

interface PolygonMotionState {
  vx: number;
  vy: number;
  rotationSpeedRadPerSec: number;
  radius: number;
}

interface EnemyAIStateRuntime {
  archetypeId: EnemyArchetypeId;
  aiState: EnemyAIState;
  targetSessionId: string | null;
  vx: number;
  vy: number;
  patrolTargetX: number;
  patrolTargetY: number;
  patrolAssignedAtMs: number;
  patrolTimeoutMs: number;
  strafeDirection: 1 | -1;
  nextStrafeSwitchMs: number;
  lastStuckCheckMs: number;
  lastStuckPosX: number;
  lastStuckPosY: number;
  lastFireAtMs: number;
  burstShotsRemaining: number;
  nextBurstShotAtMs: number;
  telegraphStartedAtMs: number | null;
  phaseSeed: number;
  radius: number;
}

function colorNumToHex(color: number): string {
  return `#${(color & 0xffffff).toString(16).padStart(6, '0')}`;
}

function shortestAngleDiff(from: number, to: number): number {
  let diff = (to - from) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

function pointToSegmentDistanceSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const apx = px - ax;
  const apy = py - ay;
  const abLenSq = abx * abx + aby * aby;
  if (abLenSq <= 0.000001) {
    return apx * apx + apy * apy;
  }
  const t = clamp((apx * abx + apy * aby) / abLenSq, 0, 1);
  const closestX = ax + abx * t;
  const closestY = ay + aby * t;
  const dx = px - closestX;
  const dy = py - closestY;
  return dx * dx + dy * dy;
}

function getWorldDimensions(state: ArenaRoomState): {
  worldWidth: number;
  worldHeight: number;
  safeCenterX: number;
  safeCenterY: number;
  safeRadius: number;
} {
  return {
    worldWidth: state.worldWidth || ARENA_CONFIG.worldWidth,
    worldHeight: state.worldHeight || ARENA_CONFIG.worldHeight,
    safeCenterX: state.safeZoneCenterX || SAFE_ZONE_CONFIG.centerX,
    safeCenterY: state.safeZoneCenterY || SAFE_ZONE_CONFIG.centerY,
    safeRadius: state.safeZoneRadius || SAFE_ZONE_CONFIG.radiusPx,
  };
}

function isExteriorPointExcluded(
  state: ArenaRoomState,
  x: number,
  y: number,
  entityRadius: number,
  minSafeDistFromCenter: number,
  hullExtraBufferPx: number
): boolean {
  const { safeCenterX, safeCenterY } = getWorldDimensions(state);
  const distCenter = distanceBetween(x, y, safeCenterX, safeCenterY);
  if (distCenter < minSafeDistFromCenter + entityRadius) {
    return true;
  }
  if (
    state.stationLayoutActive &&
    isCircleExcludedFromStationHull(x, y, entityRadius, hullExtraBufferPx)
  ) {
    return true;
  }
  return false;
}

function enforceExteriorEntityBoundaries(
  state: ArenaRoomState,
  x: number,
  y: number,
  entityRadius: number,
  safeZoneMarginPx: number,
  hullMarginPx: number
): {
  clamped: boolean;
  position: { x: number; y: number };
  outwardNormal: { x: number; y: number };
} {
  const { safeCenterX, safeCenterY, safeRadius } = getWorldDimensions(state);
  let curX = x;
  let curY = y;
  let clamped = false;
  let outwardNormal = { x: 1, y: 0 };

  const safeRes = enforceOutsideCircularBoundary(
    { x: curX, y: curY },
    entityRadius,
    safeCenterX,
    safeCenterY,
    safeRadius,
    safeZoneMarginPx
  );
  if (safeRes.clamped) {
    curX = safeRes.position.x;
    curY = safeRes.position.y;
    clamped = true;
    outwardNormal = safeRes.outwardNormal;
  }

  if (state.stationLayoutActive) {
    const hullRes = repelCircleFromStationHull(
      { x: curX, y: curY },
      entityRadius,
      hullMarginPx
    );
    if (hullRes.clamped) {
      curX = hullRes.position.x;
      curY = hullRes.position.y;
      clamped = true;
      outwardNormal = hullRes.outwardNormal;
    }
  }

  return {
    clamped,
    position: { x: curX, y: curY },
    outwardNormal,
  };
}

/**
 * Simulación autoritativa del mundo compartido (polígonos, IA enemiga completa de los 5 arquetipos,
 * disparos enemigos, proyectiles, protección de Zona Segura y combate cooperativo)
 * ejecutada exclusivamente en el servidor Colyseus (100% libre de Phaser y DOM).
 */
export class ServerWorldSimulation {
  private readonly polygonMotion = new Map<string, PolygonMotionState>();
  private readonly enemyAI = new Map<string, EnemyAIStateRuntime>();
  private initialized: boolean = false;
  private elapsedMs: number = 0;
  private polygonSeqCounter: number = 0;
  private enemySeqCounter: number = 0;

  public initializeWorldOnce(state: ArenaRoomState): void {
    if (this.initialized) {
      return;
    }
    this.initialized = true;
    this.spawnInitialPolygons(state);
    this.spawnInitialEnemies(state);
  }

  /**
   * Marca la simulación como inicializada sin generar entidades aleatorias
   * (útil para pruebas deterministas del motor de simulación).
   */
  public markInitializedForCustomWorld(): void {
    this.initialized = true;
  }

  /**
   * Genera un enemigo autoritativo de un arquetipo concreto en una posición dada.
   */
  public spawnEnemyForSimulation(
    state: ArenaRoomState,
    archetypeId: EnemyArchetypeId,
    x: number,
    y: number,
    initialAngle?: number
  ): EnemySchema {
    this.initialized = true;
    const spec = ENEMY_ARCHETYPES[archetypeId] ?? ENEMY_ARCHETYPES.SENTINEL_SCOUT;
    const padding = ENEMY_SPAWNER_CONFIG.mapPaddingPx;
    const { worldWidth, worldHeight, safeRadius } = getWorldDimensions(state);
    const minSafeDist = safeRadius + SAFE_ZONE_CONFIG.enemyRepelMarginPx;

    const clampedBounds = clampCircleWithinRect(
      x,
      y,
      spec.radius + 24,
      worldWidth,
      worldHeight
    );
    const exclusion = enforceExteriorEntityBoundaries(
      state,
      clampedBounds.x,
      clampedBounds.y,
      spec.radius,
      SAFE_ZONE_CONFIG.enemyRepelMarginPx,
      STATION_PILOT_CONFIG.enemyHullRepelMarginPx
    );

    const finalX = exclusion.position.x;
    const finalY = exclusion.position.y;
    const angle = normalizeAngleRad(
      initialAngle !== undefined ? initialAngle : Math.random() * Math.PI * 2
    );

    this.enemySeqCounter += 1;
    const id = `enemy-${this.enemySeqCounter}`;

    const enemy = new EnemySchema();
    enemy.id = id;
    enemy.archetypeId = spec.id;
    enemy.x = Math.round(finalX * 10) / 10;
    enemy.y = Math.round(finalY * 10) / 10;
    enemy.hullRotation = Math.round(angle * 1000) / 1000;
    enemy.aimAngle = Math.round(angle * 1000) / 1000;
    enemy.hp = spec.maxHealth;
    enemy.maxHp = spec.maxHealth;
    enemy.aiState = 'PATROL';
    enemy.telegraphActive = false;
    enemy.telegraphProgress = 0;
    enemy.telegraphRangePx = spec.weapon.fireRangePx;
    state.enemies.set(id, enemy);

    const patrolTarget = this.pickPatrolPointNear(
      state,
      finalX,
      finalY,
      padding,
      minSafeDist + 70,
      spec.radius
    );
    this.enemyAI.set(id, {
      archetypeId: spec.id,
      aiState: 'PATROL',
      targetSessionId: null,
      vx: 0,
      vy: 0,
      patrolTargetX: patrolTarget.x,
      patrolTargetY: patrolTarget.y,
      patrolAssignedAtMs: this.elapsedMs,
      patrolTimeoutMs: 5500 + Math.random() * 4500,
      strafeDirection: Math.random() < 0.5 ? -1 : 1,
      nextStrafeSwitchMs: this.elapsedMs + 1500 + Math.random() * 1400,
      lastStuckCheckMs: this.elapsedMs,
      lastStuckPosX: finalX,
      lastStuckPosY: finalY,
      lastFireAtMs: this.elapsedMs - 4000,
      burstShotsRemaining: 0,
      nextBurstShotAtMs: 0,
      telegraphStartedAtMs: null,
      phaseSeed: this.enemySeqCounter * 1.73,
      radius: spec.radius,
    });

    return enemy;
  }

  /**
   * Actualiza la deriva y rotación de polígonos del mundo (10 Hz).
   */
  public stepWorld(state: ArenaRoomState, deltaMs: number): void {
    if (!this.initialized || deltaMs <= 0) {
      return;
    }

    const dtSec = Math.min(deltaMs, 250) / 1000;
    this.stepPolygons(state, dtSec);
  }

  /**
   * Simula la IA autoritativa de todos los tanques enemigos a 20 Hz:
   * detección de jugadores fuera de Zona Segura, transiciones PATROL/CHASE/COMBAT,
   * perfiles diferenciados por arquetipo, apuntado predictivo, telegrafía del Francotirador,
   * ráfagas del Interceptor, doble cañón del Asaltante Solar y respeto estricto de Zona Segura.
   */
  public stepEnemiesAI(
    state: ArenaRoomState,
    progression: ServerPlayerProgression,
    deltaMs: number
  ): void {
    if (!this.initialized || deltaMs <= 0) {
      return;
    }

    const clampedDeltaMs = Math.min(deltaMs, 120);
    const dtSec = clampedDeltaMs / 1000;
    this.elapsedMs += clampedDeltaMs;

    const { worldWidth, worldHeight, safeCenterX, safeCenterY, safeRadius } =
      getWorldDimensions(state);
    const padding = ENEMY_SPAWNER_CONFIG.mapPaddingPx;
    const minSafeDist = safeRadius + SAFE_ZONE_CONFIG.enemyRepelMarginPx;

    // Recopilar jugadores válidos una sola vez por tick
    const activePlayers: PlayerSchema[] = [];
    state.players.forEach((player) => {
      if (player.connected && !player.isDefeated) {
        activePlayers.push(player);
      }
    });

    // Instantánea de posiciones enemigas para separación suave entre enemigos
    const enemyEntries: Array<{ id: string; enemy: EnemySchema; ai: EnemyAIStateRuntime }> = [];
    state.enemies.forEach((enemy, id) => {
      const ai = this.enemyAI.get(id);
      if (ai) {
        enemyEntries.push({ id, enemy, ai });
      }
    });

    for (const { id, enemy, ai } of enemyEntries) {
      const spec =
        ENEMY_ARCHETYPES[ai.archetypeId] ?? ENEMY_ARCHETYPES.SENTINEL_SCOUT;

      // 1. Selección autoritativa de objetivo fuera de Zona Segura / casco de estación
      const target = this.selectTargetPlayer(
        state,
        enemy,
        ai,
        spec,
        activePlayers
      );

      let distToTarget = Number.POSITIVE_INFINITY;
      if (target) {
        distToTarget = distanceBetween(enemy.x, enemy.y, target.x, target.y);
      }

      // 2. Transición de máquina de estados PATROL <-> CHASE <-> COMBAT
      if (!target) {
        ai.aiState = 'PATROL';
        ai.targetSessionId = null;
        this.clearEnemyTelegraphAndBurst(enemy, ai);
      } else {
        ai.targetSessionId = target.sessionId;
        if (distToTarget <= spec.weapon.fireRangePx) {
          ai.aiState = 'COMBAT';
        } else {
          ai.aiState = 'CHASE';
          this.clearEnemyTelegraphAndBurst(enemy, ai);
        }
      }
      enemy.aiState = ai.aiState;

      // 3. Vector de dirección deseado según estado y arquetipo
      let desiredVx = 0;
      let desiredVy = 0;

      if (ai.aiState === 'PATROL' || !target) {
        const patrolMove = this.computePatrolVelocity(
          state,
          enemy,
          ai,
          spec,
          padding,
          minSafeDist
        );
        desiredVx = patrolMove.vx;
        desiredVy = patrolMove.vy;
      } else if (ai.aiState === 'CHASE') {
        const chaseMove = this.computeChaseVelocity(
          enemy,
          ai,
          spec,
          target,
          distToTarget
        );
        desiredVx = chaseMove.vx;
        desiredVy = chaseMove.vy;
      } else {
        const combatMove = this.computeCombatVelocity(
          enemy,
          ai,
          spec,
          target,
          distToTarget
        );
        desiredVx = combatMove.vx;
        desiredVy = combatMove.vy;
      }

      // 4. Separación suave entre enemigos para evitar apilamiento
      let sepX = 0;
      let sepY = 0;
      for (const other of enemyEntries) {
        if (other.id === id) continue;
        const dx = enemy.x - other.enemy.x;
        const dy = enemy.y - other.enemy.y;
        const dist = Math.hypot(dx, dy);
        const minSep = ai.radius + other.ai.radius + 26;
        if (dist > 0.001 && dist < minSep) {
          const push = (minSep - dist) / minSep;
          sepX += (dx / dist) * push * 135;
          sepY += (dy / dist) * push * 135;
        }
      }
      desiredVx += sepX;
      desiredVy += sepY;

      // 5. Repulsión proactiva del perímetro de Zona Segura y del casco rectangular STATION_HULL_RECT
      const dxZone = enemy.x - safeCenterX;
      const dyZone = enemy.y - safeCenterY;
      const distZone = Math.hypot(dxZone, dyZone);
      const bufferZoneDist =
        safeRadius +
        spec.radius +
        SAFE_ZONE_CONFIG.enemyRepelMarginPx +
        38;
      if (distZone < bufferZoneDist) {
        const nx = distZone > 0.001 ? dxZone / distZone : 1;
        const ny = distZone > 0.001 ? dyZone / distZone : 0;
        const inwardDot = desiredVx * nx + desiredVy * ny;
        if (inwardDot < 0) {
          desiredVx -= inwardDot * nx;
          desiredVy -= inwardDot * ny;
        }
        const repelStrength =
          ((bufferZoneDist - distZone) / Math.max(1, bufferZoneDist)) * 220;
        desiredVx += nx * repelStrength;
        desiredVy += ny * repelStrength;
      }

      if (state.stationLayoutActive) {
        const hullBuffer =
          spec.radius + STATION_PILOT_CONFIG.enemyHullRepelMarginPx + 42;
        const hullDist = signedDistanceToStationHull(enemy.x, enemy.y);
        if (hullDist < hullBuffer) {
          const hullRepel = repelCircleFromStationHull(
            { x: enemy.x, y: enemy.y },
            spec.radius,
            STATION_PILOT_CONFIG.enemyHullRepelMarginPx + 42
          );
          const nx = hullRepel.outwardNormal.x;
          const ny = hullRepel.outwardNormal.y;
          const inwardDot = desiredVx * nx + desiredVy * ny;
          if (inwardDot < 0) {
            desiredVx -= inwardDot * nx;
            desiredVy -= inwardDot * ny;
          }
          const repelStrength =
            ((hullBuffer - Math.max(0, hullDist)) / Math.max(1, hullBuffer)) *
            240;
          desiredVx += nx * repelStrength;
          desiredVy += ny * repelStrength;
        }
      }

      // Limitar velocidad máxima según estado
      const maxSpeed =
        ai.aiState === 'PATROL'
          ? spec.patrolSpeed
          : ai.telegraphStartedAtMs !== null
            ? spec.moveSpeed * 0.42
            : spec.moveSpeed;
      const desiredMag = Math.hypot(desiredVx, desiredVy);
      if (desiredMag > maxSpeed && desiredMag > 0.001) {
        desiredVx = (desiredVx / desiredMag) * maxSpeed;
        desiredVy = (desiredVy / desiredMag) * maxSpeed;
      }

      // Inercia suave del chasis
      const accelBlend = Math.min(1, dtSec * 8.5);
      ai.vx += (desiredVx - ai.vx) * accelBlend;
      ai.vy += (desiredVy - ai.vy) * accelBlend;

      let nextX = enemy.x + ai.vx * dtSec;
      let nextY = enemy.y + ai.vy * dtSec;

      // Límites de arena
      const bounds = clampCircleWithinRect(
        nextX,
        nextY,
        spec.radius + 24,
        worldWidth,
        worldHeight,
        ai.vx,
        ai.vy
      );
      nextX = bounds.x;
      nextY = bounds.y;
      ai.vx = bounds.vx;
      ai.vy = bounds.vy;

      // Exclusión dura de Zona Segura + casco rectangular STATION_HULL_RECT (4 caras y 4 esquinas)
      const exclusion = enforceExteriorEntityBoundaries(
        state,
        nextX,
        nextY,
        spec.radius,
        SAFE_ZONE_CONFIG.enemyRepelMarginPx,
        STATION_PILOT_CONFIG.enemyHullRepelMarginPx
      );
      if (exclusion.clamped) {
        nextX = exclusion.position.x;
        nextY = exclusion.position.y;
        const inward =
          ai.vx * exclusion.outwardNormal.x + ai.vy * exclusion.outwardNormal.y;
        if (inward < 0) {
          ai.vx -= inward * exclusion.outwardNormal.x;
          ai.vy -= inward * exclusion.outwardNormal.y;
        }
        if (ai.aiState === 'PATROL') {
          const diverted = this.pickPatrolPointNear(
            state,
            nextX,
            nextY,
            padding,
            minSafeDist + 90,
            spec.radius
          );
          ai.patrolTargetX = diverted.x;
          ai.patrolTargetY = diverted.y;
          ai.patrolAssignedAtMs = this.elapsedMs;
        }
      }

      enemy.x = Math.round(nextX * 10) / 10;
      enemy.y = Math.round(nextY * 10) / 10;

      // 6. Orientación de chasis y apuntado predictivo de torreta
      const speedNow = Math.hypot(ai.vx, ai.vy);
      const hullTurnStep = Math.max(0.08, spec.turnLerp * 38 * dtSec);
      const aimTurnStep = Math.max(0.1, spec.turnLerp * 60 * dtSec);

      let targetAimAngle = enemy.hullRotation;
      if (target && ai.aiState !== 'PATROL') {
        const updatedDist = distanceBetween(enemy.x, enemy.y, target.x, target.y);
        const projSpeed = Math.max(200, spec.weapon.projectileSpec.speed);
        const leadWeight =
          spec.behaviorProfile === 'SNIPER_KITE'
            ? 0.45
            : spec.behaviorProfile === 'AGGRESSIVE_FLANKER'
              ? 0.32
              : 0.35;
        const leadTimeSec = clamp((updatedDist / projSpeed) * leadWeight, 0, 0.42);
        const predictedX = target.x + target.vx * leadTimeSec;
        const predictedY = target.y + target.vy * leadTimeSec;
        targetAimAngle = Math.atan2(predictedY - enemy.y, predictedX - enemy.x);

        const hullDesired =
          speedNow > 18 ? Math.atan2(ai.vy, ai.vx) : targetAimAngle;
        enemy.hullRotation =
          Math.round(
            normalizeAngleRad(
              rotateTo(enemy.hullRotation, hullDesired, hullTurnStep)
            ) * 1000
          ) / 1000;
        enemy.aimAngle =
          Math.round(
            normalizeAngleRad(
              rotateTo(enemy.aimAngle, targetAimAngle, aimTurnStep)
            ) * 1000
          ) / 1000;

        // 7. Ciclo autoritativo de disparo / ráfaga / telegrafía
        if (ai.aiState === 'COMBAT') {
          this.stepEnemyWeapon(
            state,
            progression,
            enemy,
            ai,
            spec,
            target,
            updatedDist,
            targetAimAngle
          );
        }
      } else {
        if (speedNow > 12) {
          const moveAngle = Math.atan2(ai.vy, ai.vx);
          enemy.hullRotation =
            Math.round(
              normalizeAngleRad(
                rotateTo(enemy.hullRotation, moveAngle, hullTurnStep)
              ) * 1000
            ) / 1000;
          const scanSweep = normalizeAngleRad(
            moveAngle + Math.sin(this.elapsedMs * 0.0012 + ai.phaseSeed) * 0.4
          );
          enemy.aimAngle =
            Math.round(
              normalizeAngleRad(
                rotateTo(enemy.aimAngle, scanSweep, aimTurnStep * 0.65)
              ) * 1000
            ) / 1000;
        }
      }
    }
  }

  /**
   * Simula proyectiles autoritativos (aliados y enemigos), intersección continua contra
   * Zona Segura, polígonos, enemigos y jugadores (con soporte de Parry Perfecto y sin fuego amigo),
   * más daño por contacto fuera de Zona Segura.
   */
  public stepProjectilesAndCombat(
    state: ArenaRoomState,
    progression: ServerPlayerProgression,
    deltaMs: number
  ): void {
    if (!this.initialized || deltaMs <= 0) return;
    const dtSec = Math.min(deltaMs, 120) / 1000;

    const { worldWidth, worldHeight, safeCenterX, safeCenterY, safeRadius } =
      getWorldDimensions(state);
    const toRemoveProjectiles: string[] = [];

    state.projectiles.forEach((proj, projId) => {
      if (proj.faction === 'PILOT') {
        return;
      }
      const rt = progression.getProjectileRuntime(projId);
      if (!rt || rt.consumed) {
        toRemoveProjectiles.push(projId);
        return;
      }

      rt.remainingLifetimeMs -= deltaMs;
      if (rt.remainingLifetimeMs <= 0) {
        toRemoveProjectiles.push(projId);
        return;
      }

      const prevX = proj.x;
      const prevY = proj.y;
      const nextX = prevX + proj.vx * dtSec;
      const nextY = prevY + proj.vy * dtSec;
      if (
        nextX < 0 ||
        nextX > worldWidth ||
        nextY < 0 ||
        nextY > worldHeight
      ) {
        toRemoveProjectiles.push(projId);
        return;
      }

      proj.x = Math.round(nextX * 10) / 10;
      proj.y = Math.round(nextY * 10) / 10;

      // RAMA A: Proyectiles ENEMIGOS exteriores -> bloqueados por casco STATION_HULL_RECT o Zona Segura, o impactan jugadores
      if (rt.faction === 'ENEMY') {
        if (
          state.stationLayoutActive &&
          isSegmentIntersectingStationHull(prevX, prevY, nextX, nextY, rt.radius)
        ) {
          rt.consumed = true;
          progression.emitCombatEvent({
            kind: 'STATION_HULL_INTERCEPTED',
            sessionId: '',
            enemyId: rt.ownerSessionId,
            x: proj.x,
            y: proj.y,
            radiusPx: rt.radius + 6,
            colorHex: '#38bdf8',
          });
          toRemoveProjectiles.push(projId);
          return;
        }

        const safeShieldRadius = safeRadius + rt.radius;
        if (
          pointToSegmentDistanceSq(
            safeCenterX,
            safeCenterY,
            prevX,
            prevY,
            nextX,
            nextY
          ) <=
          safeShieldRadius * safeShieldRadius
        ) {
          rt.consumed = true;
          progression.emitCombatEvent({
            kind: 'SAFE_ZONE_INTERCEPTED',
            sessionId: '',
            enemyId: rt.ownerSessionId,
            x: proj.x,
            y: proj.y,
            radiusPx: rt.radius + 6,
            colorHex: '#34d399',
          });
          toRemoveProjectiles.push(projId);
          return;
        }

        let resolvedAgainstPlayer = false;
        state.players.forEach((player) => {
          if (resolvedAgainstPlayer || rt.consumed) return;
          if (!player.connected || player.isDefeated) return;
          if (isPlayerProtectedFromExteriorThreat(state, player)) return;

          const evo = getEvolutionDefinition(player.currentEvolutionId);
          const hitRadius = evo.hull.radius + rt.radius;
          const distSq = pointToSegmentDistanceSq(
            player.x,
            player.y,
            prevX,
            prevY,
            nextX,
            nextY
          );
          if (distSq > hitRadius * hitRadius) {
            return;
          }

          resolvedAgainstPlayer = true;

          // Parry Perfecto [E]: refleja el proyectil enemigo en lugar de recibir daño
          if (player.parryStatus === 'WINDOW_ACTIVE') {
            progression.reflectEnemyProjectileWithParry(state, player, proj, rt);
            return;
          }

          // Impacto único garantizado: marcar consumido y eliminar proyectil de inmediato
          rt.consumed = true;
          progression.applyDamageToPlayer(
            state,
            player,
            rt.damage,
            rt.sourceName
          );
          progression.emitCombatEvent({
            kind: 'PROJECTILE_IMPACT',
            sessionId: player.sessionId,
            enemyId: rt.ownerSessionId,
            x: proj.x,
            y: proj.y,
            radiusPx: rt.radius,
            amount: rt.damage,
            colorHex: proj.colorHex,
            targetKind: 'PLAYER',
          });
          toRemoveProjectiles.push(projId);
        });
        return;
      }

      // RAMA B: Proyectiles de JUGADORES (o reflejados con Parry) -> bloqueados por casco exterior, o impactan polígonos y enemigos
      if (
        state.stationLayoutActive &&
        isSegmentIntersectingStationHull(prevX, prevY, nextX, nextY, rt.radius)
      ) {
        rt.consumed = true;
        progression.emitCombatEvent({
          kind: 'STATION_HULL_INTERCEPTED',
          sessionId: rt.ownerSessionId,
          x: proj.x,
          y: proj.y,
          radiusPx: rt.radius + 4,
          colorHex: '#38bdf8',
        });
        toRemoveProjectiles.push(projId);
        return;
      }

      const owner = state.players.get(rt.ownerSessionId);
      let hit = false;
      let hitTargetKind: 'POLYGON' | 'ENEMY' = 'POLYGON';

      // Colisión contra polígonos
      state.polygons.forEach((poly, polyId) => {
        if (hit || rt.consumed) return;
        const motion = this.polygonMotion.get(polyId);
        const polyRadius = motion?.radius ?? 22;
        const hitRadius = rt.radius + polyRadius;
        if (
          pointToSegmentDistanceSq(
            poly.x,
            poly.y,
            prevX,
            prevY,
            nextX,
            nextY
          ) <=
          hitRadius * hitRadius
        ) {
          hit = true;
          rt.consumed = true;
          hitTargetKind = 'POLYGON';
          this.damagePolygon(state, polyId, poly, rt.damage, owner, progression);
        }
      });

      // Colisión contra enemigos IA
      if (!hit && !rt.consumed) {
        state.enemies.forEach((enemy, enemyId) => {
          if (hit || rt.consumed) return;
          const ai = this.enemyAI.get(enemyId);
          const enemyRadius = ai?.radius ?? 24;
          const hitRadius = rt.radius + enemyRadius;
          if (
            pointToSegmentDistanceSq(
              enemy.x,
              enemy.y,
              prevX,
              prevY,
              nextX,
              nextY
            ) <=
            hitRadius * hitRadius
          ) {
            hit = true;
            rt.consumed = true;
            hitTargetKind = 'ENEMY';
            this.damageEnemy(
              state,
              enemyId,
              enemy,
              rt.damage,
              owner,
              progression
            );
          }
        });
      }

      if (hit) {
        progression.emitCombatEvent({
          kind: 'PROJECTILE_IMPACT',
          sessionId: rt.ownerSessionId,
          x: proj.x,
          y: proj.y,
          radiusPx: rt.radius,
          amount: rt.damage,
          colorHex: proj.colorHex,
          targetKind: hitTargetKind,
        });

        if (rt.explosionRadius > 0 && rt.splashDamage > 0 && owner) {
          progression.emitCombatEvent({
            kind: 'DEVASTATOR_BLAST',
            sessionId: rt.ownerSessionId,
            x: proj.x,
            y: proj.y,
            radiusPx: rt.explosionRadius,
            colorHex: proj.colorHex,
          });
          this.applySplashDamage(
            state,
            proj.x,
            proj.y,
            rt.explosionRadius,
            rt.splashDamage,
            owner,
            progression
          );
        }
        toRemoveProjectiles.push(projId);
      }
    });

    for (const id of toRemoveProjectiles) {
      progression.removeProjectile(state, id);
    }

    // 2. Daño por contacto de enemigos y polígonos a jugadores fuera de Zona Segura / casco estación
    state.players.forEach((player) => {
      if (!player.connected || player.isDefeated) return;
      if (isPlayerProtectedFromExteriorThreat(state, player)) return;
      if (!progression.canTakeContactDamage(player.sessionId)) return;

      const evo = getEvolutionDefinition(player.currentEvolutionId);
      const playerRadius = evo.hull.radius;

      // Comprobar enemigos primero
      let tookHit = false;
      state.enemies.forEach((enemy, enemyId) => {
        if (tookHit) return;
        const ai = this.enemyAI.get(enemyId);
        const enemySpec =
          ENEMY_ARCHETYPES[enemy.archetypeId as EnemyArchetypeId] ??
          ENEMY_ARCHETYPES.SENTINEL_SCOUT;
        const dist = distanceBetween(player.x, player.y, enemy.x, enemy.y);
        if (dist <= playerRadius + (ai?.radius ?? enemySpec.radius)) {
          tookHit = true;
          progression.markContactDamageCooldown(
            player.sessionId,
            enemySpec.contactCooldownMs
          );
          progression.applyDamageToPlayer(
            state,
            player,
            enemySpec.contactDamage,
            enemySpec.displayName
          );
        }
      });

      if (tookHit) return;

      // Comprobar polígonos
      state.polygons.forEach((poly, polyId) => {
        if (tookHit) return;
        const motion = this.polygonMotion.get(polyId);
        const polySpec =
          POLYGON_ARCHETYPES[poly.polygonType as PolygonType] ??
          POLYGON_ARCHETYPES.SQUARE;
        const dist = distanceBetween(player.x, player.y, poly.x, poly.y);
        if (dist <= playerRadius + (motion?.radius ?? polySpec.radius)) {
          tookHit = true;
          progression.markContactDamageCooldown(
            player.sessionId,
            polySpec.contactCooldownMs
          );
          progression.applyDamageToPlayer(
            state,
            player,
            polySpec.contactDamage,
            polySpec.displayName
          );
        }
      });
    });
  }

  /**
   * Aplica empuje radial y opcionalmente daño a polígonos y enemigos cercanos
   * (usado por Parry Perfecto [E] y Descarga EMP [1]/[2]).
   */
  public pushAndDamageEntitiesNear(
    state: ArenaRoomState,
    centerX: number,
    centerY: number,
    radiusPx: number,
    pushForce: number,
    damage: number,
    attacker: PlayerSchema,
    progression: ServerPlayerProgression
  ): void {
    const { worldWidth, worldHeight } = getWorldDimensions(state);
    const pushDistance = Math.min(180, Math.max(48, pushForce * 0.32));

    state.polygons.forEach((poly, id) => {
      const dist = distanceBetween(centerX, centerY, poly.x, poly.y);
      if (dist > radiusPx || dist <= 0.001) return;
      const motion = this.polygonMotion.get(id);
      const polyRadius = motion?.radius ?? 24;
      const nx = (poly.x - centerX) / dist;
      const ny = (poly.y - centerY) / dist;
      const pushed = clampCircleWithinRect(
        poly.x + nx * pushDistance,
        poly.y + ny * pushDistance,
        40,
        worldWidth,
        worldHeight
      );
      const exclusion = enforceExteriorEntityBoundaries(
        state,
        pushed.x,
        pushed.y,
        polyRadius,
        24,
        24
      );
      poly.x = Math.round(exclusion.position.x * 10) / 10;
      poly.y = Math.round(exclusion.position.y * 10) / 10;
      if (damage > 0) {
        this.damagePolygon(state, id, poly, damage, attacker, progression);
      }
    });

    state.enemies.forEach((enemy, id) => {
      const dist = distanceBetween(centerX, centerY, enemy.x, enemy.y);
      if (dist > radiusPx || dist <= 0.001) return;
      const ai = this.enemyAI.get(id);
      const radius = ai?.radius ?? 26;
      const nx = (enemy.x - centerX) / dist;
      const ny = (enemy.y - centerY) / dist;
      const pushed = clampCircleWithinRect(
        enemy.x + nx * pushDistance,
        enemy.y + ny * pushDistance,
        radius + 24,
        worldWidth,
        worldHeight
      );
      const exclusion = enforceExteriorEntityBoundaries(
        state,
        pushed.x,
        pushed.y,
        radius,
        SAFE_ZONE_CONFIG.enemyRepelMarginPx,
        STATION_PILOT_CONFIG.enemyHullRepelMarginPx
      );
      enemy.x = Math.round(exclusion.position.x * 10) / 10;
      enemy.y = Math.round(exclusion.position.y * 10) / 10;
      if (damage > 0) {
        this.damageEnemy(state, id, enemy, damage, attacker, progression);
      }
    });
  }

  /**
   * Resuelve el impacto cinético de `Impulso Cinético` (vanguard-hex-mk1):
   *  - Desplaza de forma controlada a enemigos ligeros y polígonos respetando límites, Zona Segura y casco.
   *  - Enemigos pesados (`COLOSO_BLINDADO`, `SOVEREIGN_CORE`) resisten el desplazamiento y NO salen despedidos.
   */
  public applyKineticImpulseCollisionSweep(
    state: ArenaRoomState,
    player: PlayerSchema,
    dirX: number,
    dirY: number,
    knockbackForcePxPerSec: number,
    collisionDamage: number,
    alreadyHitIds: Set<string>,
    progression: ServerPlayerProgression
  ): void {
    if (player.controlMode !== 'SHIP' || player.isDefeated) return;
    if (isPlayerProtectedFromExteriorThreat(state, player)) return;

    const { worldWidth, worldHeight } = getWorldDimensions(state);
    const evo = getEvolutionDefinition(player.currentEvolutionId);
    const shipRadius = evo.hull.radius;
    const pushDistance = Math.min(125, Math.max(52, knockbackForcePxPerSec * 0.2));

    // Polígonos cercanos en la trayectoria del impulso
    state.polygons.forEach((poly, id) => {
      if (alreadyHitIds.has(id)) return;
      const motion = this.polygonMotion.get(id);
      const polyRadius = motion?.radius ?? 22;
      const dist = distanceBetween(player.x, player.y, poly.x, poly.y);
      if (dist > shipRadius + polyRadius + 16) return;

      alreadyHitIds.add(id);
      const pushed = clampCircleWithinRect(
        poly.x + dirX * pushDistance,
        poly.y + dirY * pushDistance,
        40,
        worldWidth,
        worldHeight
      );
      const exclusion = enforceExteriorEntityBoundaries(
        state,
        pushed.x,
        pushed.y,
        polyRadius,
        24,
        24
      );
      poly.x = Math.round(exclusion.position.x * 10) / 10;
      poly.y = Math.round(exclusion.position.y * 10) / 10;
      if (collisionDamage > 0) {
        this.damagePolygon(state, id, poly, collisionDamage, player, progression);
      }
    });

    // Enemigos IA: ligeros desplazados de forma controlada; pesados resisten el empuje
    state.enemies.forEach((enemy, id) => {
      if (alreadyHitIds.has(id)) return;
      const ai = this.enemyAI.get(id);
      const radius = ai?.radius ?? 26;
      const dist = distanceBetween(player.x, player.y, enemy.x, enemy.y);
      if (dist > shipRadius + radius + 18) return;

      alreadyHitIds.add(id);
      const isHeavyEnemy =
        enemy.archetypeId === 'COLOSO_BLINDADO' ||
        enemy.archetypeId === 'SOVEREIGN_CORE';

      if (!isHeavyEnemy) {
        const pushed = clampCircleWithinRect(
          enemy.x + dirX * pushDistance,
          enemy.y + dirY * pushDistance,
          radius + 24,
          worldWidth,
          worldHeight
        );
        const exclusion = enforceExteriorEntityBoundaries(
          state,
          pushed.x,
          pushed.y,
          radius,
          SAFE_ZONE_CONFIG.enemyRepelMarginPx,
          STATION_PILOT_CONFIG.enemyHullRepelMarginPx
        );
        enemy.x = Math.round(exclusion.position.x * 10) / 10;
        enemy.y = Math.round(exclusion.position.y * 10) / 10;
        if (ai) {
          ai.vx = dirX * Math.min(320, knockbackForcePxPerSec * 0.6);
          ai.vy = dirY * Math.min(320, knockbackForcePxPerSec * 0.6);
        }
      }

      if (collisionDamage > 0) {
        this.damageEnemy(
          state,
          id,
          enemy,
          isHeavyEnemy ? Math.max(4, Math.round(collisionDamage * 0.5)) : collisionDamage,
          player,
          progression
        );
      }

      progression.emitCombatEvent({
        kind: 'PROJECTILE_IMPACT',
        sessionId: player.sessionId,
        enemyId: id,
        x: enemy.x,
        y: enemy.y,
        radiusPx: isHeavyEnemy ? 16 : 24,
        amount: collisionDamage,
        colorHex: isHeavyEnemy ? '#94a3b8' : '#38bdf8',
        targetKind: 'ENEMY',
        label: isHeavyEnemy ? 'RESISTENCIA PESADA' : 'IMPULSO CINÉTICO',
      });
    });
  }

  public clear(): void {
    this.polygonMotion.clear();
    this.enemyAI.clear();
    this.initialized = false;
    this.elapsedMs = 0;
    this.polygonSeqCounter = 0;
    this.enemySeqCounter = 0;
  }

  private selectTargetPlayer(
    state: ArenaRoomState,
    enemy: EnemySchema,
    ai: EnemyAIStateRuntime,
    spec: EnemyArchetypeConfigSpec,
    activePlayers: readonly PlayerSchema[]
  ): PlayerSchema | null {
    let bestTarget: PlayerSchema | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    let currentTarget: PlayerSchema | null = null;
    let currentTargetDist = Number.POSITIVE_INFINITY;

    for (const player of activePlayers) {
      // Los jugadores protegidos dentro del casco de la estación o Zona Segura nunca son objetivos exteriores
      if (isPlayerProtectedFromExteriorThreat(state, player)) {
        continue;
      }

      const dist = distanceBetween(enemy.x, enemy.y, player.x, player.y);
      const isCurrent =
        ai.targetSessionId === player.sessionId && ai.aiState !== 'PATROL';
      const maxRange = isCurrent ? spec.loseAggroRadiusPx : spec.detectionRadiusPx;
      if (dist > maxRange) {
        continue;
      }

      if (isCurrent) {
        currentTarget = player;
        currentTargetDist = dist;
      }
      if (dist < bestDist) {
        bestDist = dist;
        bestTarget = player;
      }
    }

    // Histéresis de objetivo: mantiene el foco actual salvo que otro aliado esté significativamente más cerca
    if (currentTarget && bestTarget && currentTarget !== bestTarget) {
      if (bestDist + 140 >= currentTargetDist) {
        return currentTarget;
      }
    }

    return bestTarget ?? currentTarget;
  }

  private clearEnemyTelegraphAndBurst(
    enemy: EnemySchema,
    ai: EnemyAIStateRuntime
  ): void {
    ai.telegraphStartedAtMs = null;
    ai.burstShotsRemaining = 0;
    if (enemy.telegraphActive) {
      enemy.telegraphActive = false;
    }
    if (enemy.telegraphProgress !== 0) {
      enemy.telegraphProgress = 0;
    }
  }

  private computePatrolVelocity(
    state: ArenaRoomState,
    enemy: EnemySchema,
    ai: EnemyAIStateRuntime,
    spec: EnemyArchetypeConfigSpec,
    padding: number,
    minSafeDist: number
  ): { vx: number; vy: number } {
    const dx = ai.patrolTargetX - enemy.x;
    const dy = ai.patrolTargetY - enemy.y;
    const dist = Math.hypot(dx, dy);

    let isStuck = false;
    if (this.elapsedMs - ai.lastStuckCheckMs >= 1200) {
      const moved = distanceBetween(
        enemy.x,
        enemy.y,
        ai.lastStuckPosX,
        ai.lastStuckPosY
      );
      if (moved < 12) {
        isStuck = true;
      }
      ai.lastStuckCheckMs = this.elapsedMs;
      ai.lastStuckPosX = enemy.x;
      ai.lastStuckPosY = enemy.y;
    }

    if (
      dist < 48 ||
      this.elapsedMs - ai.patrolAssignedAtMs >= ai.patrolTimeoutMs ||
      isStuck
    ) {
      const nextTarget = this.pickPatrolPointNear(
        state,
        enemy.x,
        enemy.y,
        padding,
        minSafeDist + 70,
        spec.radius
      );
      ai.patrolTargetX = nextTarget.x;
      ai.patrolTargetY = nextTarget.y;
      ai.patrolAssignedAtMs = this.elapsedMs;
      ai.patrolTimeoutMs = 5000 + Math.random() * 5500;
    }

    const dirX = ai.patrolTargetX - enemy.x;
    const dirY = ai.patrolTargetY - enemy.y;
    const dirLen = Math.hypot(dirX, dirY);
    if (dirLen <= 1) {
      return { vx: 0, vy: 0 };
    }

    return {
      vx: (dirX / dirLen) * spec.patrolSpeed,
      vy: (dirY / dirLen) * spec.patrolSpeed,
    };
  }

  private computeChaseVelocity(
    enemy: EnemySchema,
    ai: EnemyAIStateRuntime,
    spec: EnemyArchetypeConfigSpec,
    target: PlayerSchema,
    distToTarget: number
  ): { vx: number; vy: number } {
    if (distToTarget <= 0.001) {
      return { vx: 0, vy: 0 };
    }

    const toTargetX = (target.x - enemy.x) / distToTarget;
    const toTargetY = (target.y - enemy.y) / distToTarget;

    if (spec.behaviorProfile === 'AGGRESSIVE_FLANKER') {
      // Interceptor Veloz: zig-zag evasivo al acercarse
      const perpX = -toTargetY;
      const perpY = toTargetX;
      const weave = Math.sin(this.elapsedMs * 0.0055 + ai.phaseSeed) * 0.42;
      const rawX = toTargetX + perpX * weave;
      const rawY = toTargetY + perpY * weave;
      const len = Math.hypot(rawX, rawY) || 1;
      return {
        vx: (rawX / len) * spec.moveSpeed,
        vy: (rawY / len) * spec.moveSpeed,
      };
    }

    return {
      vx: toTargetX * spec.moveSpeed,
      vy: toTargetY * spec.moveSpeed,
    };
  }

  private computeCombatVelocity(
    enemy: EnemySchema,
    ai: EnemyAIStateRuntime,
    spec: EnemyArchetypeConfigSpec,
    target: PlayerSchema,
    distToTarget: number
  ): { vx: number; vy: number } {
    if (distToTarget <= 0.001) {
      return { vx: 0, vy: 0 };
    }

    const toTargetX = (target.x - enemy.x) / distToTarget;
    const toTargetY = (target.y - enemy.y) / distToTarget;
    const perpX = -toTargetY * ai.strafeDirection;
    const perpY = toTargetX * ai.strafeDirection;

    // Cambio periódico de sentido de flanqueo diferenciado por arquetipo
    if (this.elapsedMs >= ai.nextStrafeSwitchMs) {
      ai.strafeDirection = ai.strafeDirection === 1 ? -1 : 1;
      const switchInterval =
        spec.behaviorProfile === 'AGGRESSIVE_FLANKER'
          ? 900 + Math.random() * 750
          : spec.behaviorProfile === 'HEAVY_ADVANCE'
            ? 2600 + Math.random() * 1600
            : spec.behaviorProfile === 'SNIPER_KITE'
              ? 1600 + Math.random() * 1200
              : 1800 + Math.random() * 1600;
      ai.nextStrafeSwitchMs = this.elapsedMs + switchInterval;
    }

    const ideal = spec.weapon.idealCombatDistancePx;
    const minDist = spec.weapon.minCombatDistancePx;
    let radialFactor = 0;
    let strafeFactor = 0.68;

    switch (spec.behaviorProfile) {
      case 'AGGRESSIVE_FLANKER':
        if (distToTarget > ideal + 30) radialFactor = 0.95;
        else if (distToTarget < minDist) radialFactor = -0.55;
        else radialFactor = 0.12;
        strafeFactor = 1.0;
        break;
      case 'HEAVY_ADVANCE':
        if (distToTarget > ideal + 20) radialFactor = 0.92;
        else if (distToTarget < minDist) radialFactor = -0.25;
        else radialFactor = 0.25;
        strafeFactor = 0.28;
        break;
      case 'SNIPER_KITE':
        if (distToTarget < minDist) radialFactor = -1.15;
        else if (distToTarget < ideal - 50) radialFactor = -0.55;
        else if (distToTarget > ideal + 95) radialFactor = 0.55;
        else radialFactor = 0;
        strafeFactor = 0.52;
        break;
      case 'STANDARD':
      default:
        if (distToTarget > ideal + 45) radialFactor = 0.65;
        else if (distToTarget < minDist) radialFactor = -0.72;
        else radialFactor = 0;
        strafeFactor = 0.68;
        break;
    }

    const rawX = toTargetX * radialFactor + perpX * strafeFactor;
    const rawY = toTargetY * radialFactor + perpY * strafeFactor;
    const len = Math.hypot(rawX, rawY);
    if (len <= 0.001) {
      return { vx: 0, vy: 0 };
    }

    const speedScale = ai.telegraphStartedAtMs !== null ? 0.42 : 1;
    const speed = spec.moveSpeed * speedScale;
    return {
      vx: (rawX / len) * speed,
      vy: (rawY / len) * speed,
    };
  }

  private stepEnemyWeapon(
    state: ArenaRoomState,
    progression: ServerPlayerProgression,
    enemy: EnemySchema,
    ai: EnemyAIStateRuntime,
    spec: EnemyArchetypeConfigSpec,
    target: PlayerSchema,
    distToTarget: number,
    targetAimAngle: number
  ): void {
    // Verificación redundante: jamás disparar desde el exterior contra jugadores protegidos o derrotados
    if (
      target.isDefeated ||
      !target.connected ||
      isPlayerProtectedFromExteriorThreat(state, target)
    ) {
      this.clearEnemyTelegraphAndBurst(enemy, ai);
      return;
    }

    const weapon = spec.weapon;
    if (distToTarget > weapon.fireRangePx) {
      this.clearEnemyTelegraphAndBurst(enemy, ai);
      return;
    }

    const telegraphDuration = weapon.telegraphDurationMs ?? 0;

    // A) Telegrafía láser activa (Francotirador)
    if (ai.telegraphStartedAtMs !== null && telegraphDuration > 0) {
      const elapsed = this.elapsedMs - ai.telegraphStartedAtMs;
      const progress = clamp(elapsed / telegraphDuration, 0, 1);
      enemy.telegraphActive = true;
      enemy.telegraphProgress = Math.round(progress * 100) / 100;
      enemy.telegraphRangePx = Math.round(
        Math.min(weapon.fireRangePx, distToTarget + 90)
      );

      if (elapsed >= telegraphDuration) {
        this.fireEnemyVolley(state, progression, enemy, spec);
        ai.telegraphStartedAtMs = null;
        enemy.telegraphActive = false;
        enemy.telegraphProgress = 0;
        ai.lastFireAtMs = this.elapsedMs;
      }
      return;
    }

    // B) Ráfaga en curso (Interceptor Veloz: 3 disparos rápidos cada 145 ms)
    if (ai.burstShotsRemaining > 0) {
      if (this.elapsedMs >= ai.nextBurstShotAtMs) {
        this.fireEnemyVolley(state, progression, enemy, spec);
        ai.burstShotsRemaining -= 1;
        ai.nextBurstShotAtMs = this.elapsedMs + (weapon.burstIntervalMs ?? 145);
        if (ai.burstShotsRemaining <= 0) {
          ai.lastFireAtMs = this.elapsedMs;
        }
      }
      return;
    }

    // C) Evaluar cooldown y alineación de torreta para iniciar disparo / ráfaga / telegrafía
    const cooldownMs = weapon.mounts[0]?.cooldownMs ?? 1200;
    if (this.elapsedMs - ai.lastFireAtMs < cooldownMs) {
      return;
    }

    const angleError = Math.abs(shortestAngleDiff(enemy.aimAngle, targetAimAngle));
    if (angleError > weapon.aimToleranceRad) {
      return;
    }

    if (telegraphDuration > 0) {
      ai.telegraphStartedAtMs = this.elapsedMs;
      enemy.telegraphActive = true;
      enemy.telegraphProgress = 0;
      enemy.telegraphRangePx = Math.round(
        Math.min(weapon.fireRangePx, distToTarget + 90)
      );
      return;
    }

    const burstCount = weapon.burstCount ?? 1;
    this.fireEnemyVolley(state, progression, enemy, spec);
    ai.lastFireAtMs = this.elapsedMs;
    if (burstCount > 1) {
      ai.burstShotsRemaining = burstCount - 1;
      ai.nextBurstShotAtMs = this.elapsedMs + (weapon.burstIntervalMs ?? 145);
    }
  }

  private fireEnemyVolley(
    state: ArenaRoomState,
    progression: ServerPlayerProgression,
    enemy: EnemySchema,
    spec: EnemyArchetypeConfigSpec
  ): void {
    const cosA = Math.cos(enemy.aimAngle);
    const sinA = Math.sin(enemy.aimAngle);
    let spawnedCount = 0;

    for (const mount of spec.weapon.mounts) {
      const muzzleLocalX = mount.offsetX + mount.length * 0.8;
      const muzzleLocalY = mount.offsetY;
      const spawnX = enemy.x + muzzleLocalX * cosA - muzzleLocalY * sinA;
      const spawnY = enemy.y + muzzleLocalX * sinA + muzzleLocalY * cosA;
      const shotAngle = normalizeAngleRad(enemy.aimAngle + mount.angleOffsetRad);

      // Protección extra: no generar proyectiles enemigos dentro de Zona Segura ni dentro del casco STATION_HULL_RECT
      const { safeCenterX, safeCenterY, safeRadius } = getWorldDimensions(state);
      if (
        isPointInsideCircle(
          spawnX,
          spawnY,
          safeCenterX,
          safeCenterY,
          safeRadius + spec.weapon.projectileSpec.radius
        ) ||
        (state.stationLayoutActive &&
          isPointInsideStationHull(
            spawnX,
            spawnY,
            spec.weapon.projectileSpec.radius
          ))
      ) {
        continue;
      }

      const id = progression.spawnEnemyProjectile(
        state,
        enemy.id,
        spec,
        spawnX,
        spawnY,
        shotAngle
      );
      if (id) {
        spawnedCount += 1;
      }
    }

    if (spawnedCount > 0) {
      progression.emitCombatEvent({
        kind: 'ENEMY_SHOT_FIRED',
        sessionId: '',
        enemyId: enemy.id,
        archetypeId: spec.id,
        x: enemy.x,
        y: enemy.y,
        angleRad: enemy.aimAngle,
        colorHex: colorNumToHex(spec.weapon.projectileSpec.strokeColor),
      });
    }
  }

  private applySplashDamage(
    state: ArenaRoomState,
    centerX: number,
    centerY: number,
    explosionRadius: number,
    splashDamage: number,
    owner: PlayerSchema,
    progression: ServerPlayerProgression
  ): void {
    state.polygons.forEach((poly, id) => {
      if (distanceBetween(centerX, centerY, poly.x, poly.y) <= explosionRadius) {
        this.damagePolygon(state, id, poly, splashDamage, owner, progression);
      }
    });
    state.enemies.forEach((enemy, id) => {
      if (distanceBetween(centerX, centerY, enemy.x, enemy.y) <= explosionRadius) {
        this.damageEnemy(state, id, enemy, splashDamage, owner, progression);
      }
    });
  }

  private damagePolygon(
    state: ArenaRoomState,
    polyId: string,
    poly: PolygonSchema,
    damage: number,
    attacker: PlayerSchema | undefined,
    progression: ServerPlayerProgression
  ): void {
    const nextHp = Math.max(0, poly.hp - Math.max(1, Math.round(damage)));
    poly.hp = nextHp;
    if (nextHp > 0) return;

    const prevType = (poly.polygonType as PolygonType) || 'SQUARE';
    const prevSpec = POLYGON_ARCHETYPES[prevType] ?? POLYGON_ARCHETYPES.SQUARE;
    const deathX = poly.x;
    const deathY = poly.y;

    progression.emitCombatEvent({
      kind: 'POLYGON_DESTROYED',
      sessionId: attacker?.sessionId ?? '',
      x: deathX,
      y: deathY,
      polygonType: prevType,
      radiusPx: prevSpec.radius,
      amount: prevSpec.xpReward,
      colorHex: colorNumToHex(prevSpec.strokeColor),
      label: prevSpec.displayName,
    });

    if (attacker) {
      progression.awardPolygonDestruction(attacker, prevType);
    }

    // Eliminar la entidad destruida y crear reemplazo con ID nuevo para evitar teletransporte visual
    state.polygons.delete(polyId);
    this.polygonMotion.delete(polyId);

    const nextType = this.pickWeightedPolygonType();
    const spec = POLYGON_ARCHETYPES[nextType];
    const { safeRadius } = getWorldDimensions(state);
    const pos = this.findSafeWorldPosition(
      state,
      POLYGON_SPAWNER_CONFIG.mapPaddingPx,
      safeRadius + 95,
      spec.radius,
      STATION_PILOT_CONFIG.polygonSpawnExclusionBufferPx
    );
    this.polygonSeqCounter += 1;
    const nextId = `poly-${this.polygonSeqCounter}`;
    const nextPoly = new PolygonSchema();
    nextPoly.id = nextId;
    nextPoly.polygonType = nextType;
    nextPoly.x = Math.round(pos.x * 10) / 10;
    nextPoly.y = Math.round(pos.y * 10) / 10;
    nextPoly.rotation = Math.round(Math.random() * Math.PI * 2 * 1000) / 1000;
    nextPoly.hp = spec.maxHealth;
    nextPoly.maxHp = spec.maxHealth;
    state.polygons.set(nextId, nextPoly);

    const driftAngle = Math.random() * Math.PI * 2;
    const driftSpeed = spec.driftSpeed * 0.65;
    const rotDir = Math.random() < 0.5 ? -1 : 1;
    this.polygonMotion.set(nextId, {
      vx: Math.cos(driftAngle) * driftSpeed,
      vy: Math.sin(driftAngle) * driftSpeed,
      rotationSpeedRadPerSec: spec.rotationSpeedRadPerSec * rotDir,
      radius: spec.radius,
    });
  }

  private damageEnemy(
    state: ArenaRoomState,
    enemyId: string,
    enemy: EnemySchema,
    damage: number,
    attacker: PlayerSchema | undefined,
    progression: ServerPlayerProgression
  ): void {
    const spec =
      ENEMY_ARCHETYPES[enemy.archetypeId as EnemyArchetypeId] ??
      ENEMY_ARCHETYPES.SENTINEL_SCOUT;
    const reduced = Math.max(
      1,
      Math.round(damage * (1 - (spec.armorDamageReduction ?? 0)))
    );
    const nextHp = Math.max(0, enemy.hp - reduced);
    enemy.hp = nextHp;

    // Si recibe fuego desde fuera de Zona Segura / casco estación, el enemigo alerta su foco hacia el atacante
    if (
      nextHp > 0 &&
      attacker &&
      attacker.connected &&
      !attacker.isDefeated &&
      !isPlayerProtectedFromExteriorThreat(state, attacker)
    ) {
      const ai = this.enemyAI.get(enemyId);
      if (ai && ai.aiState === 'PATROL') {
        const dist = distanceBetween(enemy.x, enemy.y, attacker.x, attacker.y);
        if (dist <= spec.loseAggroRadiusPx) {
          ai.targetSessionId = attacker.sessionId;
          ai.aiState =
            dist <= spec.weapon.fireRangePx ? 'COMBAT' : 'CHASE';
          enemy.aiState = ai.aiState;
        }
      }
      return;
    }

    if (nextHp > 0) return;

    const deathX = enemy.x;
    const deathY = enemy.y;

    progression.emitCombatEvent({
      kind: 'ENEMY_DESTROYED',
      sessionId: attacker?.sessionId ?? '',
      enemyId,
      x: deathX,
      y: deathY,
      archetypeId: spec.id,
      radiusPx: spec.radius,
      amount: spec.xpReward,
      colorHex: colorNumToHex(spec.strokeColor),
      label: spec.displayName,
    });

    if (attacker) {
      progression.awardEnemyDefeat(attacker, spec.id);
    }

    // Eliminar la entidad destruida y generar reemplazo del mismo arquetipo con ID fresco
    state.enemies.delete(enemyId);
    this.enemyAI.delete(enemyId);

    const { safeRadius } = getWorldDimensions(state);
    const pos = this.findSafeWorldPosition(
      state,
      ENEMY_SPAWNER_CONFIG.mapPaddingPx,
      safeRadius + SAFE_ZONE_CONFIG.enemySpawnBufferPx,
      spec.radius,
      STATION_PILOT_CONFIG.enemySpawnExclusionBufferPx
    );
    this.spawnEnemyForSimulation(state, spec.id, pos.x, pos.y);
  }

  private spawnInitialPolygons(state: ArenaRoomState): void {
    const count = POLYGON_SPAWNER_CONFIG.initialCount;
    const padding = POLYGON_SPAWNER_CONFIG.mapPaddingPx;
    const { safeRadius } = getWorldDimensions(state);
    const minSafeDist = safeRadius + 95;

    for (let i = 1; i <= count; i++) {
      const polygonType = this.pickWeightedPolygonType();
      const spec = POLYGON_ARCHETYPES[polygonType];
      const pos = this.findSafeWorldPosition(
        state,
        padding,
        minSafeDist,
        spec.radius,
        STATION_PILOT_CONFIG.polygonSpawnExclusionBufferPx
      );

      this.polygonSeqCounter += 1;
      const id = `poly-${this.polygonSeqCounter}`;
      const poly = new PolygonSchema();
      poly.id = id;
      poly.polygonType = polygonType;
      poly.x = Math.round(pos.x * 10) / 10;
      poly.y = Math.round(pos.y * 10) / 10;
      poly.rotation = Math.round(Math.random() * Math.PI * 2 * 1000) / 1000;
      poly.hp = spec.maxHealth;
      poly.maxHp = spec.maxHealth;

      state.polygons.set(id, poly);

      const driftAngle = Math.random() * Math.PI * 2;
      const driftSpeed = spec.driftSpeed * 0.65;
      const rotDir = Math.random() < 0.5 ? -1 : 1;
      this.polygonMotion.set(id, {
        vx: Math.cos(driftAngle) * driftSpeed,
        vy: Math.sin(driftAngle) * driftSpeed,
        rotationSpeedRadPerSec: spec.rotationSpeedRadPerSec * rotDir,
        radius: spec.radius,
      });
    }
  }

  private spawnInitialEnemies(state: ArenaRoomState): void {
    const count = ENEMY_SPAWNER_CONFIG.initialCount;
    const padding = ENEMY_SPAWNER_CONFIG.mapPaddingPx;
    const { safeRadius } = getWorldDimensions(state);
    const minSafeDist = safeRadius + SAFE_ZONE_CONFIG.enemySpawnBufferPx;
    const totalZones =
      ENEMY_SPAWNER_CONFIG.zoneGridDivisions *
      ENEMY_SPAWNER_CONFIG.zoneGridDivisions;

    const placedPositions: Array<{ x: number; y: number }> = [];

    for (let i = 0; i < count; i++) {
      const archetypeId =
        i < ACTIVE_ENEMY_ARCHETYPE_IDS.length
          ? ACTIVE_ENEMY_ARCHETYPE_IDS[i]
          : this.pickWeightedEnemyArchetype();
      const spec = ENEMY_ARCHETYPES[archetypeId];
      const zoneIndex = (i * 2) % totalZones;
      const pos = this.findEnemySpawnPosition(
        state,
        zoneIndex,
        padding,
        minSafeDist,
        spec.radius,
        placedPositions
      );
      placedPositions.push(pos);
      this.spawnEnemyForSimulation(state, archetypeId, pos.x, pos.y);
    }
  }

  private stepPolygons(state: ArenaRoomState, dtSec: number): void {
    const { worldWidth, worldHeight } = getWorldDimensions(state);
    state.polygons.forEach((poly, id) => {
      const motion = this.polygonMotion.get(id);
      if (!motion) return;

      let nextX = poly.x + motion.vx * dtSec;
      let nextY = poly.y + motion.vy * dtSec;

      const bounds = clampCircleWithinRect(
        nextX,
        nextY,
        motion.radius + 16,
        worldWidth,
        worldHeight,
        motion.vx,
        motion.vy
      );

      if (bounds.clampedXAxis) {
        motion.vx = -motion.vx;
      }
      if (bounds.clampedYAxis) {
        motion.vy = -motion.vy;
      }
      nextX = bounds.x;
      nextY = bounds.y;

      const exclusion = enforceExteriorEntityBoundaries(
        state,
        nextX,
        nextY,
        motion.radius,
        24,
        24
      );
      if (exclusion.clamped) {
        nextX = exclusion.position.x;
        nextY = exclusion.position.y;
        const speed = Math.hypot(motion.vx, motion.vy) || 16;
        motion.vx = exclusion.outwardNormal.x * speed;
        motion.vy = exclusion.outwardNormal.y * speed;
      }

      poly.x = Math.round(nextX * 10) / 10;
      poly.y = Math.round(nextY * 10) / 10;
      poly.rotation =
        Math.round(
          normalizeAngleRad(poly.rotation + motion.rotationSpeedRadPerSec * dtSec) *
            1000
        ) / 1000;
    });
  }

  private pickWeightedPolygonType(): PolygonType {
    const types: PolygonType[] = ['SQUARE', 'TRIANGLE', 'PENTAGON'];
    const totalWeight = types.reduce(
      (acc, type) => acc + POLYGON_ARCHETYPES[type].spawnWeight,
      0
    );
    let roll = Math.random() * totalWeight;
    for (const type of types) {
      roll -= POLYGON_ARCHETYPES[type].spawnWeight;
      if (roll <= 0) return type;
    }
    return 'SQUARE';
  }

  private pickWeightedEnemyArchetype(): EnemyArchetypeId {
    const totalWeight = ACTIVE_ENEMY_ARCHETYPE_IDS.reduce(
      (acc, id) => acc + ENEMY_ARCHETYPES[id].spawnWeight,
      0
    );
    let roll = Math.random() * totalWeight;
    for (const id of ACTIVE_ENEMY_ARCHETYPE_IDS) {
      roll -= ENEMY_ARCHETYPES[id].spawnWeight;
      if (roll <= 0) return id;
    }
    return ACTIVE_ENEMY_ARCHETYPE_IDS[0];
  }

  private findSafeWorldPosition(
    state: ArenaRoomState,
    padding: number,
    minSafeDistFromCenter: number,
    entityRadius: number,
    hullExtraBufferPx: number = STATION_PILOT_CONFIG.polygonSpawnExclusionBufferPx
  ): { x: number; y: number } {
    const { worldWidth, worldHeight, safeCenterX, safeCenterY } =
      getWorldDimensions(state);
    const minX = padding + entityRadius;
    const maxX = worldWidth - padding - entityRadius;
    const minY = padding + entityRadius;
    const maxY = worldHeight - padding - entityRadius;

    for (let attempt = 0; attempt < 48; attempt++) {
      const x = minX + Math.random() * (maxX - minX);
      const y = minY + Math.random() * (maxY - minY);
      if (
        !isExteriorPointExcluded(
          state,
          x,
          y,
          entityRadius,
          minSafeDistFromCenter,
          hullExtraBufferPx
        )
      ) {
        return { x, y };
      }
    }

    const angle = Math.random() * Math.PI * 2;
    const hullFallbackMin = state.stationLayoutActive ? 1850 + hullExtraBufferPx : 0;
    const fallbackDist =
      Math.max(minSafeDistFromCenter, hullFallbackMin) + entityRadius + 160;
    const clamped = clampCircleWithinRect(
      safeCenterX + Math.cos(angle) * fallbackDist,
      safeCenterY + Math.sin(angle) * fallbackDist,
      padding + entityRadius,
      worldWidth,
      worldHeight
    );
    const finalRes = enforceExteriorEntityBoundaries(
      state,
      clamped.x,
      clamped.y,
      entityRadius,
      minSafeDistFromCenter,
      hullExtraBufferPx
    );
    return finalRes.position;
  }

  private findEnemySpawnPosition(
    state: ArenaRoomState,
    zoneIndex: number,
    padding: number,
    minSafeDistFromCenter: number,
    entityRadius: number,
    existing: readonly { x: number; y: number }[]
  ): { x: number; y: number } {
    const { worldWidth, worldHeight } = getWorldDimensions(state);
    const divisions = ENEMY_SPAWNER_CONFIG.zoneGridDivisions;
    const usableW = worldWidth - padding * 2;
    const usableH = worldHeight - padding * 2;
    const cellW = usableW / divisions;
    const cellH = usableH / divisions;
    const col = zoneIndex % divisions;
    const row = Math.floor(zoneIndex / divisions) % divisions;

    const minSpacing = ENEMY_SPAWNER_CONFIG.minDistanceBetweenEnemiesPx;

    for (let attempt = 0; attempt < 36; attempt++) {
      const useCell = attempt < 18;
      const x = useCell
        ? padding + col * cellW + Math.random() * cellW
        : padding + Math.random() * usableW;
      const y = useCell
        ? padding + row * cellH + Math.random() * cellH
        : padding + Math.random() * usableH;

      if (
        isExteriorPointExcluded(
          state,
          x,
          y,
          entityRadius,
          minSafeDistFromCenter,
          STATION_PILOT_CONFIG.enemySpawnExclusionBufferPx
        )
      ) {
        continue;
      }

      const tooCloseToOther = existing.some(
        (other) => distanceBetween(x, y, other.x, other.y) < minSpacing
      );
      if (!tooCloseToOther) {
        return { x, y };
      }
    }

    return this.findSafeWorldPosition(
      state,
      padding,
      minSafeDistFromCenter + 80,
      entityRadius,
      STATION_PILOT_CONFIG.enemySpawnExclusionBufferPx
    );
  }

  private pickPatrolPointNear(
    state: ArenaRoomState,
    originX: number,
    originY: number,
    padding: number,
    minSafeDistFromCenter: number,
    entityRadius: number
  ): { x: number; y: number } {
    const { worldWidth, worldHeight } = getWorldDimensions(state);
    for (let attempt = 0; attempt < 20; attempt++) {
      const angle = Math.random() * Math.PI * 2;
      const dist = 240 + Math.random() * 440;
      const clamped = clampCircleWithinRect(
        originX + Math.cos(angle) * dist,
        originY + Math.sin(angle) * dist,
        padding + entityRadius,
        worldWidth,
        worldHeight
      );
      if (
        !isExteriorPointExcluded(
          state,
          clamped.x,
          clamped.y,
          entityRadius,
          minSafeDistFromCenter,
          STATION_PILOT_CONFIG.enemyHullRepelMarginPx + 60
        )
      ) {
        return { x: clamped.x, y: clamped.y };
      }
    }

    return this.findSafeWorldPosition(
      state,
      padding,
      minSafeDistFromCenter,
      entityRadius,
      STATION_PILOT_CONFIG.enemyHullRepelMarginPx + 60
    );
  }
}
