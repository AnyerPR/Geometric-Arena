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
  clampCircleWithinRect,
  distanceBetween,
  enforceOutsideCircularBoundary,
  rotateTo,
} from '../../shared/math/GeometryMath';
import { normalizeAngleRad } from '../../shared/math/PlayerPhysicsMath';
import {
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
  type ServerPlayerProgression,
} from './ServerPlayerProgression';

interface PolygonMotionState {
  vx: number;
  vy: number;
  rotationSpeedRadPerSec: number;
  radius: number;
}

interface EnemyPatrolState {
  archetypeId: EnemyArchetypeId;
  targetX: number;
  targetY: number;
  moveSpeed: number;
  radius: number;
  retargetAtMs: number;
}

/**
 * Simulación autoritativa ligera del mundo compartido (polígonos y enemigos patrullando)
 * ejecutada exclusivamente en el servidor Colyseus (100% libre de Phaser).
 * En Fase 1 mantiene el mundo visible y consistente para todos los clientes conectados
 * sin activar todavía combate, proyectiles ni daño multijugador.
 */
export class ServerWorldSimulation {
  private readonly polygonMotion = new Map<string, PolygonMotionState>();
  private readonly enemyPatrol = new Map<string, EnemyPatrolState>();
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

  public stepWorld(state: ArenaRoomState, deltaMs: number): void {
    if (!this.initialized || deltaMs <= 0) {
      return;
    }

    const dtSec = Math.min(deltaMs, 250) / 1000;
    this.elapsedMs += deltaMs;

    this.stepPolygons(state, dtSec);
    this.stepEnemies(state, dtSec);
  }

  /**
   * Simula proyectiles autoritativos de jugadores, impactos contra polígonos y enemigos
   * (sin fuego amigo), recompensas de XP/recursos, reaparición y daño por contacto fuera de Zona Segura.
   */
  public stepProjectilesAndCombat(
    state: ArenaRoomState,
    progression: ServerPlayerProgression,
    deltaMs: number
  ): void {
    if (!this.initialized || deltaMs <= 0) return;
    const dtSec = Math.min(deltaMs, 120) / 1000;

    // 1. Avanzar proyectiles aliados y detectar impactos contra polígonos/enemigos
    const toRemoveProjectiles: string[] = [];

    state.projectiles.forEach((proj, projId) => {
      const rt = progression.getProjectileRuntime(projId);
      if (!rt) {
        toRemoveProjectiles.push(projId);
        return;
      }

      rt.remainingLifetimeMs -= deltaMs;
      if (rt.remainingLifetimeMs <= 0) {
        toRemoveProjectiles.push(projId);
        return;
      }

      const nextX = proj.x + proj.vx * dtSec;
      const nextY = proj.y + proj.vy * dtSec;
      if (
        nextX < 0 ||
        nextX > ARENA_CONFIG.worldWidth ||
        nextY < 0 ||
        nextY > ARENA_CONFIG.worldHeight
      ) {
        toRemoveProjectiles.push(projId);
        return;
      }

      proj.x = Math.round(nextX * 10) / 10;
      proj.y = Math.round(nextY * 10) / 10;

      const owner = state.players.get(rt.ownerSessionId);
      let hit = false;
      let hitTargetKind: 'POLYGON' | 'ENEMY' = 'POLYGON';

      // Colisión contra polígonos
      state.polygons.forEach((poly, polyId) => {
        if (hit) return;
        const motion = this.polygonMotion.get(polyId);
        const polyRadius = motion?.radius ?? 22;
        if (
          distanceBetween(proj.x, proj.y, poly.x, poly.y) <=
          rt.radius + polyRadius
        ) {
          hit = true;
          hitTargetKind = 'POLYGON';
          this.damagePolygon(state, polyId, poly, rt.damage, owner, progression);
        }
      });

      // Colisión contra enemigos IA
      if (!hit) {
        state.enemies.forEach((enemy, enemyId) => {
          if (hit) return;
          const patrol = this.enemyPatrol.get(enemyId);
          const enemyRadius = patrol?.radius ?? 24;
          if (
            distanceBetween(proj.x, proj.y, enemy.x, enemy.y) <=
            rt.radius + enemyRadius
          ) {
            hit = true;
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

    // 2. Daño por contacto de enemigos y polígonos a jugadores fuera de Zona Segura
    state.players.forEach((player) => {
      if (!player.connected || player.isDefeated) return;
      if (!progression.canTakeContactDamage(player.sessionId)) return;

      const evo = getEvolutionDefinition(player.currentEvolutionId);
      const playerRadius = evo.hull.radius;

      // Comprobar enemigos primero
      let tookHit = false;
      state.enemies.forEach((enemy, enemyId) => {
        if (tookHit) return;
        const patrol = this.enemyPatrol.get(enemyId);
        const enemySpec =
          ENEMY_ARCHETYPES[enemy.archetypeId as EnemyArchetypeId] ??
          ENEMY_ARCHETYPES.SENTINEL_SCOUT;
        const dist = distanceBetween(player.x, player.y, enemy.x, enemy.y);
        if (dist <= playerRadius + (patrol?.radius ?? enemySpec.radius)) {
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
    const pushDistance = Math.min(180, Math.max(48, pushForce * 0.32));

    state.polygons.forEach((poly, id) => {
      const dist = distanceBetween(centerX, centerY, poly.x, poly.y);
      if (dist > radiusPx || dist <= 0.001) return;
      const nx = (poly.x - centerX) / dist;
      const ny = (poly.y - centerY) / dist;
      const pushed = clampCircleWithinRect(
        poly.x + nx * pushDistance,
        poly.y + ny * pushDistance,
        40,
        ARENA_CONFIG.worldWidth,
        ARENA_CONFIG.worldHeight
      );
      poly.x = Math.round(pushed.x * 10) / 10;
      poly.y = Math.round(pushed.y * 10) / 10;
      if (damage > 0) {
        this.damagePolygon(state, id, poly, damage, attacker, progression);
      }
    });

    state.enemies.forEach((enemy, id) => {
      const dist = distanceBetween(centerX, centerY, enemy.x, enemy.y);
      if (dist > radiusPx || dist <= 0.001) return;
      const nx = (enemy.x - centerX) / dist;
      const ny = (enemy.y - centerY) / dist;
      const pushed = clampCircleWithinRect(
        enemy.x + nx * pushDistance,
        enemy.y + ny * pushDistance,
        60,
        ARENA_CONFIG.worldWidth,
        ARENA_CONFIG.worldHeight
      );
      enemy.x = Math.round(pushed.x * 10) / 10;
      enemy.y = Math.round(pushed.y * 10) / 10;
      if (damage > 0) {
        this.damageEnemy(state, id, enemy, damage, attacker, progression);
      }
    });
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
      colorHex: `#${(prevSpec.strokeColor & 0xffffff).toString(16).padStart(6, '0')}`,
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
    const pos = this.findSafeWorldPosition(
      POLYGON_SPAWNER_CONFIG.mapPaddingPx,
      SAFE_ZONE_CONFIG.radiusPx + 95,
      spec.radius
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
    if (nextHp > 0) return;

    const deathX = enemy.x;
    const deathY = enemy.y;

    progression.emitCombatEvent({
      kind: 'ENEMY_DESTROYED',
      sessionId: attacker?.sessionId ?? '',
      x: deathX,
      y: deathY,
      archetypeId: spec.id,
      radiusPx: spec.radius,
      amount: spec.xpReward,
      colorHex: `#${(spec.strokeColor & 0xffffff).toString(16).padStart(6, '0')}`,
      label: spec.displayName,
    });

    if (attacker) {
      progression.awardEnemyDefeat(attacker, spec.id);
    }

    // Eliminar la entidad destruida y generar reemplazo del mismo arquetipo con ID fresco
    state.enemies.delete(enemyId);
    this.enemyPatrol.delete(enemyId);

    const pos = this.findSafeWorldPosition(
      ENEMY_SPAWNER_CONFIG.mapPaddingPx,
      SAFE_ZONE_CONFIG.radiusPx + SAFE_ZONE_CONFIG.enemySpawnBufferPx,
      spec.radius
    );
    this.enemySeqCounter += 1;
    const nextId = `enemy-${this.enemySeqCounter}`;
    const initialAngle = normalizeAngleRad(Math.random() * Math.PI * 2);

    const nextEnemy = new EnemySchema();
    nextEnemy.id = nextId;
    nextEnemy.archetypeId = spec.id;
    nextEnemy.x = Math.round(pos.x * 10) / 10;
    nextEnemy.y = Math.round(pos.y * 10) / 10;
    nextEnemy.hullRotation = Math.round(initialAngle * 1000) / 1000;
    nextEnemy.aimAngle = Math.round(initialAngle * 1000) / 1000;
    nextEnemy.hp = spec.maxHealth;
    nextEnemy.maxHp = spec.maxHealth;
    state.enemies.set(nextId, nextEnemy);

    const target = this.pickPatrolPointNear(
      pos.x,
      pos.y,
      ENEMY_SPAWNER_CONFIG.mapPaddingPx,
      SAFE_ZONE_CONFIG.radiusPx + SAFE_ZONE_CONFIG.enemySpawnBufferPx,
      spec.radius
    );
    this.enemyPatrol.set(nextId, {
      archetypeId: spec.id,
      targetX: target.x,
      targetY: target.y,
      moveSpeed: Math.max(45, spec.moveSpeed * 0.52),
      radius: spec.radius,
      retargetAtMs: this.elapsedMs + 5000 + Math.random() * 5500,
    });
  }

  public clear(): void {
    this.polygonMotion.clear();
    this.enemyPatrol.clear();
    this.initialized = false;
    this.elapsedMs = 0;
    this.polygonSeqCounter = 0;
    this.enemySeqCounter = 0;
  }

  private spawnInitialPolygons(state: ArenaRoomState): void {
    const count = POLYGON_SPAWNER_CONFIG.initialCount;
    const padding = POLYGON_SPAWNER_CONFIG.mapPaddingPx;
    const minSafeDist = SAFE_ZONE_CONFIG.radiusPx + 95;

    for (let i = 1; i <= count; i++) {
      const polygonType = this.pickWeightedPolygonType();
      const spec = POLYGON_ARCHETYPES[polygonType];
      const pos = this.findSafeWorldPosition(padding, minSafeDist, spec.radius);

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
    const minSafeDist =
      SAFE_ZONE_CONFIG.radiusPx + SAFE_ZONE_CONFIG.enemySpawnBufferPx;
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
        zoneIndex,
        padding,
        minSafeDist,
        spec.radius,
        placedPositions
      );
      placedPositions.push(pos);

      this.enemySeqCounter += 1;
      const id = `enemy-${this.enemySeqCounter}`;
      const initialAngle = normalizeAngleRad(Math.random() * Math.PI * 2);

      const enemy = new EnemySchema();
      enemy.id = id;
      enemy.archetypeId = archetypeId;
      enemy.x = Math.round(pos.x * 10) / 10;
      enemy.y = Math.round(pos.y * 10) / 10;
      enemy.hullRotation = Math.round(initialAngle * 1000) / 1000;
      enemy.aimAngle = Math.round(initialAngle * 1000) / 1000;
      enemy.hp = spec.maxHealth;
      enemy.maxHp = spec.maxHealth;

      state.enemies.set(id, enemy);

      const patrolTarget = this.pickPatrolPointNear(
        pos.x,
        pos.y,
        padding,
        minSafeDist,
        spec.radius
      );
      this.enemyPatrol.set(id, {
        archetypeId,
        targetX: patrolTarget.x,
        targetY: patrolTarget.y,
        moveSpeed: Math.max(45, spec.moveSpeed * 0.52),
        radius: spec.radius,
        retargetAtMs: 4500 + Math.random() * 5000,
      });
    }
  }

  private stepPolygons(state: ArenaRoomState, dtSec: number): void {
    state.polygons.forEach((poly, id) => {
      const motion = this.polygonMotion.get(id);
      if (!motion) return;

      let nextX = poly.x + motion.vx * dtSec;
      let nextY = poly.y + motion.vy * dtSec;

      const bounds = clampCircleWithinRect(
        nextX,
        nextY,
        motion.radius + 16,
        ARENA_CONFIG.worldWidth,
        ARENA_CONFIG.worldHeight,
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

      const exclusion = enforceOutsideCircularBoundary(
        { x: nextX, y: nextY },
        motion.radius,
        SAFE_ZONE_CONFIG.centerX,
        SAFE_ZONE_CONFIG.centerY,
        SAFE_ZONE_CONFIG.radiusPx,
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

  private stepEnemies(state: ArenaRoomState, dtSec: number): void {
    const padding = ENEMY_SPAWNER_CONFIG.mapPaddingPx;
    const minSafeDist =
      SAFE_ZONE_CONFIG.radiusPx + SAFE_ZONE_CONFIG.enemyRepelMarginPx;

    state.enemies.forEach((enemy, id) => {
      const patrol = this.enemyPatrol.get(id);
      if (!patrol) return;

      const dx = patrol.targetX - enemy.x;
      const dy = patrol.targetY - enemy.y;
      const dist = Math.hypot(dx, dy);

      if (dist < 48 || this.elapsedMs >= patrol.retargetAtMs) {
        const nextTarget = this.pickPatrolPointNear(
          enemy.x,
          enemy.y,
          padding,
          minSafeDist + 60,
          patrol.radius
        );
        patrol.targetX = nextTarget.x;
        patrol.targetY = nextTarget.y;
        patrol.retargetAtMs = this.elapsedMs + 5000 + Math.random() * 5500;
      }

      const dirX = patrol.targetX - enemy.x;
      const dirY = patrol.targetY - enemy.y;
      const dirLen = Math.hypot(dirX, dirY);
      const stepDist = Math.min(dirLen, patrol.moveSpeed * dtSec);

      let nextX = enemy.x;
      let nextY = enemy.y;
      let targetAngle = enemy.hullRotation;

      if (dirLen > 1) {
        nextX += (dirX / dirLen) * stepDist;
        nextY += (dirY / dirLen) * stepDist;
        targetAngle = Math.atan2(dirY, dirX);
      }

      const bounds = clampCircleWithinRect(
        nextX,
        nextY,
        patrol.radius + 24,
        ARENA_CONFIG.worldWidth,
        ARENA_CONFIG.worldHeight
      );
      nextX = bounds.x;
      nextY = bounds.y;

      const exclusion = enforceOutsideCircularBoundary(
        { x: nextX, y: nextY },
        patrol.radius,
        SAFE_ZONE_CONFIG.centerX,
        SAFE_ZONE_CONFIG.centerY,
        SAFE_ZONE_CONFIG.radiusPx,
        SAFE_ZONE_CONFIG.enemyRepelMarginPx
      );
      if (exclusion.clamped) {
        nextX = exclusion.position.x;
        nextY = exclusion.position.y;
        const diverted = this.pickPatrolPointNear(
          nextX,
          nextY,
          padding,
          minSafeDist + 90,
          patrol.radius
        );
        patrol.targetX = diverted.x;
        patrol.targetY = diverted.y;
      }

      const nextHull = normalizeAngleRad(
        rotateTo(enemy.hullRotation, targetAngle, 1.8 * dtSec)
      );
      const aimSweepTarget = normalizeAngleRad(
        targetAngle + Math.sin(this.elapsedMs * 0.001 + enemy.x * 0.01) * 0.45
      );
      const nextAim = normalizeAngleRad(
        rotateTo(enemy.aimAngle, aimSweepTarget, 2.2 * dtSec)
      );

      enemy.x = Math.round(nextX * 10) / 10;
      enemy.y = Math.round(nextY * 10) / 10;
      enemy.hullRotation = Math.round(nextHull * 1000) / 1000;
      enemy.aimAngle = Math.round(nextAim * 1000) / 1000;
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
    padding: number,
    minSafeDistFromCenter: number,
    entityRadius: number
  ): { x: number; y: number } {
    const minX = padding + entityRadius;
    const maxX = ARENA_CONFIG.worldWidth - padding - entityRadius;
    const minY = padding + entityRadius;
    const maxY = ARENA_CONFIG.worldHeight - padding - entityRadius;

    for (let attempt = 0; attempt < 36; attempt++) {
      const x = minX + Math.random() * (maxX - minX);
      const y = minY + Math.random() * (maxY - minY);
      const distCenter = distanceBetween(
        x,
        y,
        SAFE_ZONE_CONFIG.centerX,
        SAFE_ZONE_CONFIG.centerY
      );
      if (distCenter >= minSafeDistFromCenter + entityRadius) {
        return { x, y };
      }
    }

    const angle = Math.random() * Math.PI * 2;
    const fallbackDist = minSafeDistFromCenter + entityRadius + 160;
    return {
      x: SAFE_ZONE_CONFIG.centerX + Math.cos(angle) * fallbackDist,
      y: SAFE_ZONE_CONFIG.centerY + Math.sin(angle) * fallbackDist,
    };
  }

  private findEnemySpawnPosition(
    zoneIndex: number,
    padding: number,
    minSafeDistFromCenter: number,
    entityRadius: number,
    existing: readonly { x: number; y: number }[]
  ): { x: number; y: number } {
    const divisions = ENEMY_SPAWNER_CONFIG.zoneGridDivisions;
    const usableW = ARENA_CONFIG.worldWidth - padding * 2;
    const usableH = ARENA_CONFIG.worldHeight - padding * 2;
    const cellW = usableW / divisions;
    const cellH = usableH / divisions;
    const col = zoneIndex % divisions;
    const row = Math.floor(zoneIndex / divisions) % divisions;

    const minSpacing = ENEMY_SPAWNER_CONFIG.minDistanceBetweenEnemiesPx;

    for (let attempt = 0; attempt < 30; attempt++) {
      const useCell = attempt < 18;
      const x = useCell
        ? padding + col * cellW + Math.random() * cellW
        : padding + Math.random() * usableW;
      const y = useCell
        ? padding + row * cellH + Math.random() * cellH
        : padding + Math.random() * usableH;

      const distCenter = distanceBetween(
        x,
        y,
        SAFE_ZONE_CONFIG.centerX,
        SAFE_ZONE_CONFIG.centerY
      );
      if (distCenter < minSafeDistFromCenter + entityRadius) {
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
      padding,
      minSafeDistFromCenter + 80,
      entityRadius
    );
  }

  private pickPatrolPointNear(
    originX: number,
    originY: number,
    padding: number,
    minSafeDistFromCenter: number,
    entityRadius: number
  ): { x: number; y: number } {
    for (let attempt = 0; attempt < 16; attempt++) {
      const angle = Math.random() * Math.PI * 2;
      const dist = 240 + Math.random() * 440;
      const clamped = clampCircleWithinRect(
        originX + Math.cos(angle) * dist,
        originY + Math.sin(angle) * dist,
        padding + entityRadius,
        ARENA_CONFIG.worldWidth,
        ARENA_CONFIG.worldHeight
      );
      const distCenter = distanceBetween(
        clamped.x,
        clamped.y,
        SAFE_ZONE_CONFIG.centerX,
        SAFE_ZONE_CONFIG.centerY
      );
      if (distCenter >= minSafeDistFromCenter + entityRadius) {
        return { x: clamped.x, y: clamped.y };
      }
    }

    return this.findSafeWorldPosition(
      padding,
      minSafeDistFromCenter,
      entityRadius
    );
  }
}
