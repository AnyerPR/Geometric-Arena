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
  canLaserDeflectIncomingProjectile,
  computeEffectiveStunEffect,
  SHIP_MELEE_CONFIG,
  TACTICAL_LAUNCHERS_CATALOG,
} from '../../shared/config/ShipCombatConfig';
import {
  type ShipCombatActionPayload,
} from '../../shared/protocol/GameProtocol';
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
  isSegmentIntersectingSolidBlocks,
  isSegmentIntersectingStationHull,
  repelCircleFromStationHull,
  resolveCircleAgainstSolidCircle,
  signedDistanceToStationHull,
  type SolidCircleObstacle,
} from '../../shared/math/StationCollisionMath';
import {
  checkProjectileAgainstSpaceBlocks,
  resolveEntityAgainstSpaceBlocks,
  SPACE_BLOCK_PHYSICS_CONSTANTS,
  type SpaceBlockImpactEvent,
} from '../../shared/math/SolidBlockPhysics';
import {
  type EnemyAIState,
  type EnemyArchetypeConfigSpec,
  type EnemyArchetypeId,
  type PolygonType,
} from '../../shared/types/SimulationTypes';
import {
  getMeteoriteMaxHp,
  METEORITE_CONTACT_COOLDOWN_MS,
  METEORITE_SPAWN_LIMITS,
  METEORITE_TIER_STATS,
  pickMeteoriteVariant,
  pickRandomMeteoriteTier,
  rollMeteoriteLoot,
  type MeteoriteColor,
  type MeteoriteTier,
} from '../../shared/config/MeteoriteConfig';
import {
  type ArenaRoomState,
  EnemySchema,
  getInitialProtectionRemainingMs,
  MeteoriteSchema,
  type PlayerSchema,
  PolygonSchema,
  TacticalDeployableSchema,
} from '../schema/ArenaRoomState';
import {
  getEvolutionDefinition,
  isPlayerProtectedFromExteriorThreat,
  type ServerPlayerProgression,
} from './ServerPlayerProgression';
import { isSegmentBlockedByStationObstacle } from './ServerPilotCombatSystem';

interface PolygonMotionState {
  vx: number;
  vy: number;
  rotationSpeedRadPerSec: number;
  radius: number;
}

interface MeteoriteMotionState {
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
  flankAngleOffset?: number;
  lastDamagedAtMs?: number;
  lastAttackerSessionId?: string | null;
  evadeUntilMs?: number;
  evadeDirX?: number;
  evadeDirY?: number;
  nextEvadeAllowedAtMs?: number;
  noAutoRespawn?: boolean;
  disableDefaultAI?: boolean;
  dropshipId?: string;
  damageMultiplier?: number;
  isWaveBoss?: boolean;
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
  private readonly meteoriteMotion = new Map<string, MeteoriteMotionState>();
  private readonly enemyAI = new Map<string, EnemyAIStateRuntime>();
  private readonly enemySlowMultiplierById = new Map<string, number>();
  private readonly shipLauncherFireCooldownBySession = new Map<string, number>();
  private readonly shipLaserDeflectWindowBySession = new Map<
    string,
    { remainingMs: number; aimAngle: number }
  >();
  private readonly deployableRuntimeById = new Map<
    string,
    {
      id: string;
      kind: 'STUN_GRENADE' | 'STUN_MINE';
      ownerSessionId: string;
      createdAtMs: number;
      armRemainingMs: number;
      fuseRemainingMs: number;
      lifetimeRemainingMs: number;
      traveledPx: number;
      maxThrowRangePx: number;
    }
  >();
  private initialized: boolean = false;
  private elapsedMs: number = 0;
  private polygonSeqCounter: number = 0;
  private meteoriteSeqCounter: number = 0;
  private meteoriteRespawnAccumulatorMs: number = 0;
  private enemySeqCounter: number = 0;
  private deployableSeqCounter: number = 0;

  public initializeWorldOnce(state: ArenaRoomState): void {
    if (this.initialized) {
      return;
    }
    this.initialized = true;
    this.spawnInitialPolygons(state);
    this.spawnInitialMeteorites(state);
    if (state.stationLayoutActive) {
      this.spawnInitialEnemies(state);
    }
  }

  /**
   * Genera un enemigo autoritativo para una oleada de Supervivencia Online,
   * escalando únicamente HP y daño según el tier cada 3 oleadas (velocidad sin cambios).
   */
  public spawnWaveEnemyForSurvival(
    state: ArenaRoomState,
    archetypeId: EnemyArchetypeId,
    hpMultiplier: number,
    damageMultiplier: number,
    isWaveBoss: boolean
  ): boolean {
    const spec = ENEMY_ARCHETYPES[archetypeId] ?? ENEMY_ARCHETYPES.SENTINEL_SCOUT;
    const { safeRadius } = getWorldDimensions(state);
    const pos = this.findSafeWorldPosition(
      state,
      ENEMY_SPAWNER_CONFIG.mapPaddingPx,
      safeRadius + SAFE_ZONE_CONFIG.enemySpawnBufferPx + 80,
      spec.radius + (isWaveBoss ? 14 : 0),
      STATION_PILOT_CONFIG.enemySpawnExclusionBufferPx
    );
    const enemy = this.spawnEnemyForSimulation(state, spec.id, pos.x, pos.y);
    const scaledMaxHp = Math.max(10, Math.round(spec.maxHealth * Math.max(0.5, hpMultiplier)));
    enemy.maxHp = scaledMaxHp;
    enemy.hp = scaledMaxHp;

    const ai = this.enemyAI.get(enemy.id);
    if (ai) {
      ai.noAutoRespawn = true;
      ai.damageMultiplier = Math.max(0.5, damageMultiplier);
      ai.isWaveBoss = isWaveBoss;
      if (isWaveBoss) {
        ai.radius = Math.round(spec.radius * 1.25);
      }
    }
    return true;
  }

  /**
   * Marca la simulación como inicializada sin generar entidades aleatorias
   * (útil para pruebas deterministas del motor de simulación).
   */
  public markInitializedForCustomWorld(): void {
    this.initialized = true;
  }

  /**
   * Crea un bloque espacial geométrico (Cuadrado/Triángulo/Pentágono) con su registro
   * de movimiento físico completo en `polygonMotion`.
   */
  public spawnPolygonForSimulation(
    state: ArenaRoomState,
    polygonType: PolygonType,
    x: number,
    y: number,
    options?: {
      id?: string;
      vx?: number;
      vy?: number;
      hp?: number;
      rotationSpeedRadPerSec?: number;
    }
  ): PolygonSchema {
    const spec = POLYGON_ARCHETYPES[polygonType] ?? POLYGON_ARCHETYPES.SQUARE;
    this.polygonSeqCounter += 1;
    const id = options?.id ?? `poly-${this.polygonSeqCounter}`;
    const poly = new PolygonSchema();
    poly.id = id;
    poly.polygonType = polygonType;
    poly.x = Math.round(x * 10) / 10;
    poly.y = Math.round(y * 10) / 10;
    poly.rotation = 0;
    poly.hp = options?.hp ?? spec.maxHealth;
    poly.maxHp = options?.hp ?? spec.maxHealth;
    state.polygons.set(id, poly);
    this.polygonMotion.set(id, {
      vx: options?.vx ?? 0,
      vy: options?.vy ?? 0,
      rotationSpeedRadPerSec:
        options?.rotationSpeedRadPerSec ?? spec.rotationSpeedRadPerSec,
      radius: spec.radius,
    });
    return poly;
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
      flankAngleOffset:
        ((this.enemySeqCounter % 5) - 2) * 0.24,
      lastDamagedAtMs: -10_000,
      lastAttackerSessionId: null,
      evadeUntilMs: 0,
      evadeDirX: 0,
      evadeDirY: 0,
      nextEvadeAllowedAtMs: 0,
    });

    return enemy;
  }

  /**
   * Genera una entidad espacial autoritativa de Campaña (enemigos de Fase 1 o naves de
   * desembarque de Fase 3) sin reaparición aleatoria automática al ser destruida.
   */
  public spawnCampaignSpaceEnemy(
    state: ArenaRoomState,
    options: {
      readonly id?: string;
      readonly archetypeId: EnemyArchetypeId;
      readonly x: number;
      readonly y: number;
      readonly initialAngle?: number;
      readonly customMaxHp?: number;
      readonly customRadius?: number;
      readonly disableDefaultAI?: boolean;
      readonly dropshipId?: string;
    }
  ): EnemySchema {
    this.initialized = true;
    const spec =
      ENEMY_ARCHETYPES[options.archetypeId] ?? ENEMY_ARCHETYPES.SENTINEL_SCOUT;
    const { worldWidth, worldHeight, safeRadius } = getWorldDimensions(state);
    const padding = ENEMY_SPAWNER_CONFIG.mapPaddingPx;
    const minSafeDist = safeRadius + SAFE_ZONE_CONFIG.enemyRepelMarginPx;
    const radius = options.customRadius ?? spec.radius;
    const maxHp = Math.max(1, Math.round(options.customMaxHp ?? spec.maxHealth));

    const clampedBounds = clampCircleWithinRect(
      options.x,
      options.y,
      radius + 20,
      worldWidth,
      worldHeight
    );
    let finalX = clampedBounds.x;
    let finalY = clampedBounds.y;
    if (!options.disableDefaultAI) {
      const exclusion = enforceExteriorEntityBoundaries(
        state,
        finalX,
        finalY,
        radius,
        SAFE_ZONE_CONFIG.enemyRepelMarginPx,
        STATION_PILOT_CONFIG.enemyHullRepelMarginPx
      );
      finalX = exclusion.position.x;
      finalY = exclusion.position.y;
    }

    const angle = normalizeAngleRad(options.initialAngle ?? -Math.PI / 2);
    let id = options.id;
    if (!id) {
      this.enemySeqCounter += 1;
      id = `enemy-camp-${this.enemySeqCounter}`;
    }

    const enemy = new EnemySchema();
    enemy.id = id;
    enemy.archetypeId = spec.id;
    enemy.x = Math.round(finalX * 10) / 10;
    enemy.y = Math.round(finalY * 10) / 10;
    enemy.hullRotation = Math.round(angle * 1000) / 1000;
    enemy.aimAngle = Math.round(angle * 1000) / 1000;
    enemy.hp = maxHp;
    enemy.maxHp = maxHp;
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
      radius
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
      radius,
      flankAngleOffset:
        ((this.enemySeqCounter % 5) - 2) * 0.24,
      lastDamagedAtMs: -10_000,
      lastAttackerSessionId: null,
      evadeUntilMs: 0,
      evadeDirX: 0,
      evadeDirY: 0,
      nextEvadeAllowedAtMs: 0,
      noAutoRespawn: true,
      disableDefaultAI: options.disableDefaultAI === true,
      dropshipId: options.dropshipId,
    });

    return enemy;
  }

  public removeCampaignSpaceEnemy(
    state: ArenaRoomState,
    enemyId: string
  ): void {
    state.enemies.delete(enemyId);
    this.enemyAI.delete(enemyId);
  }

  public damageEnemyForSimulation(
    state: ArenaRoomState,
    enemyId: string,
    damage: number,
    attacker: PlayerSchema | undefined,
    progression: ServerPlayerProgression
  ): boolean {
    const enemy = state.enemies.get(enemyId);
    if (!enemy) return false;
    if (damage <= 0) return true;
    this.damageEnemy(state, enemyId, enemy, damage, attacker, progression);
    return true;
  }

  /**
   * MECA UNION Fase 6 — Recopila candidatos de objetivo autoritativos del mundo
   * (enemigos, jefes de oleada, polígonos y meteoritos) para subsistemas MECA en servidor.
   */
  public collectMecaTargets(
    state: ArenaRoomState
  ): Array<{
    readonly id: string;
    readonly kind: 'ENEMY' | 'BOSS' | 'POLYGON' | 'METEORITE';
    readonly x: number;
    readonly y: number;
    readonly radius: number;
    readonly isInsideSafeZone: boolean;
  }> {
    const targets: Array<{
      readonly id: string;
      readonly kind: 'ENEMY' | 'BOSS' | 'POLYGON' | 'METEORITE';
      readonly x: number;
      readonly y: number;
      readonly radius: number;
      readonly isInsideSafeZone: boolean;
    }> = [];
    const safeCx = state.safeZoneCenterX || SAFE_ZONE_CONFIG.centerX;
    const safeCy = state.safeZoneCenterY || SAFE_ZONE_CONFIG.centerY;
    const safeR = state.safeZoneRadius || SAFE_ZONE_CONFIG.radiusPx;
    const safeRSq = safeR * safeR;

    const isInSafe = (x: number, y: number): boolean => {
      const dx = x - safeCx;
      const dy = y - safeCy;
      return dx * dx + dy * dy <= safeRSq;
    };

    state.enemies.forEach((enemy, enemyId) => {
      if (enemy.hp <= 0) return;
      const spec =
        ENEMY_ARCHETYPES[enemy.archetypeId as EnemyArchetypeId] ??
        ENEMY_ARCHETYPES.SENTINEL_SCOUT;
      const ai = this.enemyAI.get(enemyId);
      const isWaveBoss = Boolean(ai?.isWaveBoss);
      targets.push({
        id: enemyId,
        kind: isWaveBoss ? 'BOSS' : 'ENEMY',
        x: enemy.x,
        y: enemy.y,
        radius: ai?.radius ?? spec.radius,
        isInsideSafeZone: isInSafe(enemy.x, enemy.y),
      });
    });

    state.polygons.forEach((poly, polyId) => {
      if (poly.hp <= 0) return;
      const motion = this.polygonMotion.get(polyId);
      const spec =
        POLYGON_ARCHETYPES[poly.polygonType as PolygonType] ??
        POLYGON_ARCHETYPES.SQUARE;
      targets.push({
        id: polyId,
        kind: 'POLYGON',
        x: poly.x,
        y: poly.y,
        radius: motion?.radius ?? spec.radius,
        isInsideSafeZone: isInSafe(poly.x, poly.y),
      });
    });

    state.meteorites.forEach((meteor, meteorId) => {
      if (meteor.hp <= 0) return;
      const motion = this.meteoriteMotion.get(meteorId);
      targets.push({
        id: meteorId,
        kind: 'METEORITE',
        x: meteor.x,
        y: meteor.y,
        radius: motion?.radius ?? (meteor.radius || 22),
        isInsideSafeZone: isInSafe(meteor.x, meteor.y),
      });
    });

    return targets;
  }

  /**
   * MECA UNION Fase 6 — Aplica un impacto validado de subsistema autónomo MECA
   * reutilizando exactamente los pipelines de daño, XP, drops y oleadas existentes.
   */
  public applyAuthoritativeMecaSubsystemHit(
    state: ArenaRoomState,
    hit: {
      readonly ownerSessionId: string;
      readonly targetId: string;
      readonly targetKind: 'ENEMY' | 'BOSS' | 'POLYGON' | 'METEORITE';
      readonly damage: number;
    },
    progression: ServerPlayerProgression
  ): boolean {
    if (hit.damage <= 0) return false;
    const attacker = state.players.get(hit.ownerSessionId);
    if (!attacker || !attacker.connected || attacker.isDefeated) {
      return false;
    }

    if (hit.targetKind === 'ENEMY' || hit.targetKind === 'BOSS') {
      const enemy = state.enemies.get(hit.targetId);
      if (!enemy || enemy.hp <= 0) return false;
      this.damageEnemy(state, hit.targetId, enemy, hit.damage, attacker, progression);
      return true;
    }

    if (hit.targetKind === 'POLYGON') {
      const poly = state.polygons.get(hit.targetId);
      if (!poly || poly.hp <= 0) return false;
      this.damagePolygon(state, hit.targetId, poly, hit.damage, attacker, progression);
      return true;
    }

    if (hit.targetKind === 'METEORITE') {
      const meteor = state.meteorites.get(hit.targetId);
      if (!meteor || meteor.hp <= 0) return false;
      this.damageMeteorite(state, hit.targetId, meteor, hit.damage, attacker, progression);
      return true;
    }

    return false;
  }

  /**
   * Devuelve la lista actual de bloques/polígonos y meteoritos sólidos para resolución continua de colisiones.
   */
  public buildSolidPolygonObstacles(state: ArenaRoomState): SolidCircleObstacle[] {
    const obstacles: SolidCircleObstacle[] = [];
    state.polygons.forEach((poly, polyId) => {
      if (poly.hp <= 0) return;
      const motion = this.polygonMotion.get(polyId);
      const polySpec =
        POLYGON_ARCHETYPES[poly.polygonType as PolygonType] ??
        POLYGON_ARCHETYPES.SQUARE;
      obstacles.push({
        id: polyId,
        x: poly.x,
        y: poly.y,
        radius: motion?.radius ?? polySpec.radius,
      });
    });
    state.meteorites.forEach((meteor, meteorId) => {
      if (meteor.hp <= 0) return;
      const motion = this.meteoriteMotion.get(meteorId);
      obstacles.push({
        id: meteorId,
        x: meteor.x,
        y: meteor.y,
        radius: motion?.radius ?? (meteor.radius || 22),
      });
    });
    return obstacles;
  }

  /**
   * Aplica inmediatamente los efectos físicos y de daño por contacto de los bloques espaciales
   * y meteoritos impactados durante el barrido de movimiento de un jugador (idéntico a Supervivencia):
   *  - Empuja el bloque/meteorito (desplazamiento + impulso de velocidad).
   *  - Aplica daño por contacto al jugador respetando cooldown individual, Parry y Escudo.
   *  - En caso de meteorito, aplica también un daño moderado al propio meteorito.
   *  - Jamás interrumpe ni revierte la separación física sólida.
   */
  public applyPlayerSpaceBlockImpacts(
    state: ArenaRoomState,
    player: PlayerSchema,
    impacts: readonly SpaceBlockImpactEvent[],
    progression: ServerPlayerProgression
  ): void {
    if (!impacts || impacts.length === 0 || !player.connected || player.isDefeated) {
      return;
    }

    const { worldWidth, worldHeight } = getWorldDimensions(state);

    for (let i = 0; i < impacts.length; i += 1) {
      const impact = impacts[i];
      const poly = state.polygons.get(impact.blockId);
      if (poly && poly.hp > 0) {
        const motion = this.polygonMotion.get(impact.blockId);
        const polySpec =
          POLYGON_ARCHETYPES[poly.polygonType as PolygonType] ??
          POLYGON_ARCHETYPES.SQUARE;
        const polyRadius = motion?.radius ?? polySpec.radius;

        // 1. Separación física e impulso al bloque (idéntico a CollisionSystem de Supervivencia)
        if (impact.blockDeltaX !== 0 || impact.blockDeltaY !== 0) {
          const pushedPoly = clampCircleWithinRect(
            poly.x + impact.blockDeltaX,
            poly.y + impact.blockDeltaY,
            polyRadius + 16,
            worldWidth,
            worldHeight
          );
          const polyExclusion = enforceExteriorEntityBoundaries(
            state,
            pushedPoly.x,
            pushedPoly.y,
            polyRadius,
            24,
            24
          );
          poly.x = Math.round(polyExclusion.position.x * 10) / 10;
          poly.y = Math.round(polyExclusion.position.y * 10) / 10;
        }

        if (motion) {
          motion.vx = clamp(motion.vx + impact.blockImpulseVx, -220, 220);
          motion.vy = clamp(motion.vy + impact.blockImpulseVy, -220, 220);
        }

        // 2. Daño por contacto con cooldown independiente por bloque (nunca daño infinito)
        const canTakePolyContact =
          getInitialProtectionRemainingMs(state, player.sessionId) <= 0 &&
          !isPlayerProtectedFromExteriorThreat(state, player) &&
          progression.canTakeContactDamageFromSource(player.sessionId, impact.blockId);

        if (canTakePolyContact) {
          const applied = progression.applyDamageToPlayer(
            state,
            player,
            polySpec.contactDamage,
            polySpec.displayName
          );
          if (applied) {
            progression.markContactDamageCooldownForSource(
              player.sessionId,
              impact.blockId,
              polySpec.contactCooldownMs
            );
          }
        }
        continue;
      }

      // Colisión sólida contra meteoritos del espacio exterior: empuje + daño mutuo (jugador y meteorito)
      const meteor = state.meteorites.get(impact.blockId);
      if (!meteor || meteor.hp <= 0) continue;

      const meteorMotion = this.meteoriteMotion.get(impact.blockId);
      const tier = (meteor.tier as MeteoriteTier) || 'MED';
      const tierStats = METEORITE_TIER_STATS[tier] ?? METEORITE_TIER_STATS.MED;
      const meteorRadius = meteorMotion?.radius ?? (meteor.radius || tierStats.radiusPx);
      const limits = METEORITE_SPAWN_LIMITS.STATION_COOP;

      if (impact.blockDeltaX !== 0 || impact.blockDeltaY !== 0) {
        const pushedMeteor = clampCircleWithinRect(
          meteor.x + impact.blockDeltaX,
          meteor.y + impact.blockDeltaY,
          meteorRadius + 24,
          worldWidth,
          worldHeight
        );
        const meteorExcl = enforceExteriorEntityBoundaries(
          state,
          pushedMeteor.x,
          pushedMeteor.y,
          meteorRadius,
          limits.safeZoneClearancePx * 0.55,
          limits.stationHullClearancePx * 0.55
        );
        meteor.x = Math.round(meteorExcl.position.x * 10) / 10;
        meteor.y = Math.round(meteorExcl.position.y * 10) / 10;
      }

      if (meteorMotion) {
        meteorMotion.vx = clamp(meteorMotion.vx + impact.blockImpulseVx, -220, 220);
        meteorMotion.vy = clamp(meteorMotion.vy + impact.blockImpulseVy, -220, 220);
      }

      if (progression.canTakeContactDamageFromSource(player.sessionId, impact.blockId)) {
        progression.markContactDamageCooldownForSource(
          player.sessionId,
          impact.blockId,
          METEORITE_CONTACT_COOLDOWN_MS
        );

        const canHurtPlayer =
          getInitialProtectionRemainingMs(state, player.sessionId) <= 0 &&
          !isPlayerProtectedFromExteriorThreat(state, player);

        if (canHurtPlayer) {
          progression.applyDamageToPlayer(
            state,
            player,
            tierStats.contactDamage,
            tierStats.displayName
          );
        }

        const pushAngle = Math.atan2(-impact.normalY, -impact.normalX);
        const destroyed = this.damageMeteorite(
          state,
          impact.blockId,
          meteor,
          tierStats.selfContactDamage,
          player,
          progression,
          pushAngle
        );
        if (!destroyed) {
          progression.emitCombatEvent({
            kind: 'PROJECTILE_IMPACT',
            sessionId: player.sessionId,
            x: Math.round((meteor.x + impact.normalX * meteorRadius) * 10) / 10,
            y: Math.round((meteor.y + impact.normalY * meteorRadius) * 10) / 10,
            radiusPx: 9,
            amount: tierStats.selfContactDamage,
            colorHex: meteor.color === 'GREY' ? '#38bdf8' : '#f59e0b',
            targetKind: 'POLYGON',
          });
        }
      }
    }
  }

  /**
   * Pasada final tras la deriva de polígonos y meteoritos (`stepWorld`) para garantizar que ningún
   * obstáculo a la deriva termine el tick superpuesto sobre un jugador o enemigo estacionario.
   */
  public resolvePostDriftSolidBlockContacts(
    state: ArenaRoomState,
    progression: ServerPlayerProgression
  ): void {
    if (!this.initialized || (state.polygons.size === 0 && state.meteorites.size === 0)) {
      return;
    }

    const { worldWidth, worldHeight } = getWorldDimensions(state);
    const solidPolygons = this.buildSolidPolygonObstacles(state);
    if (solidPolygons.length === 0) return;

    // 1. Jugadores (nave o piloto expuesto fuera del casco) contra bloques espaciales
    state.players.forEach((player) => {
      if (!player.connected || player.isDefeated || player.isShipDocked) return;
      if (state.stationLayoutActive && isPointInsideStationHull(player.x, player.y)) {
        return;
      }
      const playerRadius =
        player.controlMode === 'PILOT'
          ? 16
          : getEvolutionDefinition(player.currentEvolutionId).hull.radius;

      const res = resolveEntityAgainstSpaceBlocks(
        player.x,
        player.y,
        player.x,
        player.y,
        playerRadius,
        player.vx,
        player.vy,
        solidPolygons,
        SPACE_BLOCK_PHYSICS_CONSTANTS.PLAYER_TO_BLOCK_OBSTACLE_SHARE,
        SPACE_BLOCK_PHYSICS_CONSTANTS.BLOCK_CONTACT_KNOCKBACK_IMPULSE
      );
      if (!res.collided) return;

      const clampedPlayer = clampCircleWithinRect(
        res.x,
        res.y,
        playerRadius + 10,
        worldWidth,
        worldHeight,
        res.vx,
        res.vy
      );
      player.x = Math.round(clampedPlayer.x * 100) / 100;
      player.y = Math.round(clampedPlayer.y * 100) / 100;
      player.vx = Math.round(clampedPlayer.vx * 100) / 100;
      player.vy = Math.round(clampedPlayer.vy * 100) / 100;
      if (player.controlMode === 'SHIP') {
        player.shipX = player.x;
        player.shipY = player.y;
      }
      this.applyPlayerSpaceBlockImpacts(state, player, res.impacts, progression);
    });

    // 2. Enemigos espaciales contra bloques espaciales
    state.enemies.forEach((enemy, enemyId) => {
      if (enemy.hp <= 0) return;
      const ai = this.enemyAI.get(enemyId);
      if (ai?.disableDefaultAI) return;
      const enemyRadius = ai?.radius ?? 26;

      const res = resolveEntityAgainstSpaceBlocks(
        enemy.x,
        enemy.y,
        enemy.x,
        enemy.y,
        enemyRadius,
        ai?.vx ?? 0,
        ai?.vy ?? 0,
        solidPolygons,
        SPACE_BLOCK_PHYSICS_CONSTANTS.ENEMY_TO_BLOCK_OBSTACLE_SHARE,
        0
      );
      if (!res.collided) return;

      enemy.x = Math.round(res.x * 10) / 10;
      enemy.y = Math.round(res.y * 10) / 10;
      if (ai) {
        ai.vx = res.vx;
        ai.vy = res.vy;
      }
      for (let i = 0; i < res.impacts.length; i += 1) {
        const impact = res.impacts[i];
        if (impact.blockDeltaX === 0 && impact.blockDeltaY === 0) continue;
        const poly = state.polygons.get(impact.blockId);
        if (poly && poly.hp > 0) {
          const motion = this.polygonMotion.get(impact.blockId);
          const polyRadius = motion?.radius ?? 24;
          const pushedPoly = clampCircleWithinRect(
            poly.x + impact.blockDeltaX,
            poly.y + impact.blockDeltaY,
            polyRadius + 16,
            worldWidth,
            worldHeight
          );
          const excl = enforceExteriorEntityBoundaries(
            state,
            pushedPoly.x,
            pushedPoly.y,
            polyRadius,
            24,
            24
          );
          poly.x = Math.round(excl.position.x * 10) / 10;
          poly.y = Math.round(excl.position.y * 10) / 10;
          continue;
        }
        const meteor = state.meteorites.get(impact.blockId);
        if (!meteor || meteor.hp <= 0) continue;
        const meteorMotion = this.meteoriteMotion.get(impact.blockId);
        const meteorRadius = meteorMotion?.radius ?? (meteor.radius || 22);
        const limits = METEORITE_SPAWN_LIMITS.STATION_COOP;
        const pushedMeteor = clampCircleWithinRect(
          meteor.x + impact.blockDeltaX,
          meteor.y + impact.blockDeltaY,
          meteorRadius + 24,
          worldWidth,
          worldHeight
        );
        const excl = enforceExteriorEntityBoundaries(
          state,
          pushedMeteor.x,
          pushedMeteor.y,
          meteorRadius,
          limits.safeZoneClearancePx * 0.55,
          limits.stationHullClearancePx * 0.55
        );
        meteor.x = Math.round(excl.position.x * 10) / 10;
        meteor.y = Math.round(excl.position.y * 10) / 10;
      }
    });
  }

  /**
   * Actualiza la deriva y rotación de polígonos del mundo.
   */
  public stepWorld(state: ArenaRoomState, deltaMs: number): void {
    if (!this.initialized || deltaMs <= 0) {
      return;
    }

    const clampedMs = Math.min(deltaMs, 250);
    const dtSec = clampedMs / 1000;
    this.stepPolygons(state, dtSec);
    this.stepMeteorites(state, dtSec, clampedMs);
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

    // Construir lista de bloques espaciales una sola vez por tick (eficiencia O(P) en lugar de O(E*P))
    const solidPolygons = this.buildSolidPolygonObstacles(state);

    // Recopilar proyectiles aliados activos una sola vez por tick para evasión táctica
    const playerProjectiles: Array<{
      readonly x: number;
      readonly y: number;
      readonly vx: number;
      readonly vy: number;
      readonly radius: number;
    }> = [];
    state.projectiles.forEach((proj) => {
      if (proj.faction === 'PLAYER') {
        playerProjectiles.push({
          x: proj.x,
          y: proj.y,
          vx: proj.vx,
          vy: proj.vy,
          radius: proj.radius,
        });
      }
    });

    for (const { id, enemy, ai } of enemyEntries) {
      if (ai.disableDefaultAI) {
        continue;
      }

      // 0. Estados tácticos de control (Aturdimiento / Ralentización por Granadas o Minas)
      if (enemy.slowRemainingMs > 0) {
        enemy.slowRemainingMs = Math.max(0, Math.round(enemy.slowRemainingMs - deltaMs));
        if (enemy.slowRemainingMs <= 0) {
          this.enemySlowMultiplierById.delete(id);
        }
      }
      if (enemy.stunRemainingMs > 0) {
        enemy.stunRemainingMs = Math.max(0, Math.round(enemy.stunRemainingMs - deltaMs));
        if (enemy.stunRemainingMs <= 0) {
          enemy.stunTotalMs = 0;
        }
        this.clearEnemyTelegraphAndBurst(enemy, ai);
        ai.vx *= Math.max(0, 1 - dtSec * 8);
        ai.vy *= Math.max(0, 1 - dtSec * 8);
        if (Math.hypot(ai.vx, ai.vy) > 4) {
          let nextX = enemy.x + ai.vx * dtSec;
          let nextY = enemy.y + ai.vy * dtSec;
          const clampedPos = clampCircleWithinRect(
            nextX,
            nextY,
            ai.radius + 24,
            worldWidth,
            worldHeight,
            ai.vx,
            ai.vy
          );
          const excl = enforceExteriorEntityBoundaries(
            state,
            clampedPos.x,
            clampedPos.y,
            ai.radius,
            SAFE_ZONE_CONFIG.enemyRepelMarginPx,
            STATION_PILOT_CONFIG.enemyHullRepelMarginPx
          );
          nextX = excl.position.x;
          nextY = excl.position.y;
          if (solidPolygons.length > 0) {
            const stunnedBlockRes = resolveEntityAgainstSpaceBlocks(
              enemy.x,
              enemy.y,
              nextX,
              nextY,
              ai.radius,
              ai.vx,
              ai.vy,
              solidPolygons,
              SPACE_BLOCK_PHYSICS_CONSTANTS.ENEMY_TO_BLOCK_OBSTACLE_SHARE,
              0
            );
            nextX = stunnedBlockRes.x;
            nextY = stunnedBlockRes.y;
            ai.vx = stunnedBlockRes.vx;
            ai.vy = stunnedBlockRes.vy;
          }
          enemy.x = Math.round(nextX * 10) / 10;
          enemy.y = Math.round(nextY * 10) / 10;
        }
        continue;
      }

      const spec =
        ENEMY_ARCHETYPES[ai.archetypeId] ?? ENEMY_ARCHETYPES.SENTINEL_SCOUT;

      // 1. Selección autoritativa de objetivo fuera de Zona Segura / casco de estación / protección inicial
      const target = this.selectTargetPlayer(
        state,
        progression,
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

      const hasLineOfSight =
        target !== null && ai.aiState === 'COMBAT'
          ? this.hasClearLineOfSightToTarget(
              enemy.x,
              enemy.y,
              target.x,
              target.y,
              solidPolygons
            )
          : true;

      // 3. Vector de dirección deseado según estado y arquetipo (con flanqueo y reposicionamiento por LOS)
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
          distToTarget,
          hasLineOfSight
        );
        desiredVx = combatMove.vx;
        desiredVy = combatMove.vy;
      }

      // 3b. Evasión táctica breve ante proyectiles entrantes o fuego recibido
      if (ai.aiState !== 'PATROL' && ai.telegraphStartedAtMs === null) {
        const evade = this.evaluateReactiveEvasion(
          enemy,
          ai,
          spec,
          target,
          playerProjectiles
        );
        if (evade.active) {
          // Priorizar el desplazamiento lateral evasivo sin que el strafe previo lo cancele
          desiredVx = desiredVx * 0.35 + evade.vx;
          desiredVy = desiredVy * 0.35 + evade.vy;
        }
      }

      // 3c. Navegación proactiva alrededor de obstáculos / bloques espaciales
      if (solidPolygons.length > 0) {
        const avoid = this.computeObstacleAvoidanceSteering(
          enemy.x,
          enemy.y,
          desiredVx,
          desiredVy,
          spec.radius,
          solidPolygons
        );
        desiredVx += avoid.vx;
        desiredVy += avoid.vy;
      }

      // 4. Separación táctica reforzada entre enemigos para rodear en abanico sin apilarse
      let sepX = 0;
      let sepY = 0;
      for (const other of enemyEntries) {
        if (other.id === id) continue;
        const dx = enemy.x - other.enemy.x;
        const dy = enemy.y - other.enemy.y;
        const dist = Math.hypot(dx, dy);
        const minSep = ai.radius + other.ai.radius + 38;
        if (dist > 0.001 && dist < minSep) {
          const push = (minSep - dist) / minSep;
          sepX += (dx / dist) * push * 180;
          sepY += (dy / dist) * push * 180;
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

      // Limitar velocidad máxima según estado y ralentización activa
      const slowMult =
        enemy.slowRemainingMs > 0
          ? (this.enemySlowMultiplierById.get(id) ?? 0.5)
          : 1;
      const maxSpeed =
        (ai.aiState === 'PATROL'
          ? spec.patrolSpeed
          : ai.telegraphStartedAtMs !== null
            ? spec.moveSpeed * 0.42
            : spec.moveSpeed) * slowMult;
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

      // Colisión física sólida unificada contra bloques/polígonos espaciales (evita atravesar o pasar por encima)
      if (solidPolygons.length > 0) {
        const sweptEnemy = resolveEntityAgainstSpaceBlocks(
          enemy.x,
          enemy.y,
          nextX,
          nextY,
          spec.radius,
          ai.vx,
          ai.vy,
          solidPolygons,
          SPACE_BLOCK_PHYSICS_CONSTANTS.ENEMY_TO_BLOCK_OBSTACLE_SHARE,
          SPACE_BLOCK_PHYSICS_CONSTANTS.BLOCK_CONTACT_KNOCKBACK_IMPULSE * 0.65
        );
        if (sweptEnemy.collided) {
          nextX = sweptEnemy.x;
          nextY = sweptEnemy.y;
          ai.vx = sweptEnemy.vx;
          ai.vy = sweptEnemy.vy;
          for (let k = 0; k < sweptEnemy.impacts.length; k += 1) {
            const impact = sweptEnemy.impacts[k];
            const poly = state.polygons.get(impact.blockId);
            if (!poly || poly.hp <= 0) continue;
            const motion = this.polygonMotion.get(impact.blockId);
            if (motion) {
              motion.vx = clamp(motion.vx + impact.blockImpulseVx, -200, 200);
              motion.vy = clamp(motion.vy + impact.blockImpulseVy, -200, 200);
            }
          }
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
        const baseLeadWeight =
          spec.behaviorProfile === 'SNIPER_KITE'
            ? 0.56
            : spec.behaviorProfile === 'AGGRESSIVE_FLANKER'
              ? 0.44
              : spec.behaviorProfile === 'HEAVY_ADVANCE'
                ? 0.38
                : 0.46;
        const waveTierBonus = !state.stationLayoutActive
          ? Math.min(0.1, Math.max(0, (state.survivalWave?.waveNumber ?? 1) - 1) * 0.015)
          : 0;
        const leadWeight = Math.min(0.64, baseLeadWeight + waveTierBonus);
        const leadTimeSec = clamp((updatedDist / projSpeed) * leadWeight, 0, 0.54);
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

        // 7. Ciclo autoritativo de disparo / ráfaga / telegrafía (solo si hay línea de tiro limpia)
        if (ai.aiState === 'COMBAT' && hasLineOfSight) {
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
        } else if (ai.aiState === 'COMBAT' && !hasLineOfSight) {
          this.clearEnemyTelegraphAndBurst(enemy, ai);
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
    const solidPolygonsForProj = this.buildSolidPolygonObstacles(state);
    const knownSolidBlockIds = new Set<string>(
      solidPolygonsForProj.map((b) => b.id)
    );
    const isSpaceBlockAlive = (blockId: string): boolean => {
      const poly = state.polygons.get(blockId);
      if (poly) return poly.hp > 0;
      const meteor = state.meteorites.get(blockId);
      return Boolean(meteor && meteor.hp > 0);
    };
    const ignoreDeadSpaceBlock = (blockId: string): boolean =>
      !isSpaceBlockAlive(blockId);

    // Procesar ventanas activas de desvío por Corte Láser (si se taimea bien) antes del impacto
    if (this.shipLaserDeflectWindowBySession.size > 0) {
      for (const [sessionId, win] of Array.from(
        this.shipLaserDeflectWindowBySession.entries()
      )) {
        const p = state.players.get(sessionId);
        if (
          !p ||
          p.isDefeated ||
          isPlayerProtectedFromExteriorThreat(state, p) ||
          p.controlMode !== 'SHIP'
        ) {
          this.shipLaserDeflectWindowBySession.delete(sessionId);
          continue;
        }
        this.processShipLaserDeflectionsForPlayer(state, p, win.aimAngle, progression);
        win.remainingMs -= deltaMs;
        if (win.remainingMs <= 0) {
          this.shipLaserDeflectWindowBySession.delete(sessionId);
        }
      }
    }

    state.projectiles.forEach((proj, projId) => {
      if (proj.faction === 'PILOT' || proj.faction === 'GROUND_ENEMY') {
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

      // RAMA A: Proyectiles ENEMIGOS exteriores -> bloqueados por bloques sólidos, casco STATION_HULL_RECT o Zona Segura, o impactan jugadores
      if (rt.faction === 'ENEMY') {
        if (
          state.stationLayoutActive &&
          (isSegmentIntersectingSolidBlocks(prevX, prevY, nextX, nextY, rt.radius) ||
            isSegmentIntersectingStationHull(prevX, prevY, nextX, nextY, rt.radius))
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

        // Colisión continua de proyectiles ENEMIGOS contra bloques sólidos y meteoritos del espacio
        // (detienen el proyectil y dañan el bloque/meteorito sin otorgar XP al jugador)
        const enemyBlockHit = checkProjectileAgainstSpaceBlocks(
          prevX,
          prevY,
          nextX,
          nextY,
          rt.radius,
          solidPolygonsForProj,
          ignoreDeadSpaceBlock
        );
        let resolvedEnemyBlock = false;
        if (enemyBlockHit) {
          const hitPoly = state.polygons.get(enemyBlockHit.blockId);
          const hitMeteor = hitPoly
            ? undefined
            : state.meteorites.get(enemyBlockHit.blockId);
          if ((hitPoly && hitPoly.hp > 0) || (hitMeteor && hitMeteor.hp > 0)) {
            resolvedEnemyBlock = true;
            rt.consumed = true;
            proj.x = Math.round(enemyBlockHit.hitX * 10) / 10;
            proj.y = Math.round(enemyBlockHit.hitY * 10) / 10;
            if (hitPoly && hitPoly.hp > 0) {
              this.damagePolygon(
                state,
                enemyBlockHit.blockId,
                hitPoly,
                rt.damage,
                undefined,
                progression
              );
            } else if (hitMeteor && hitMeteor.hp > 0) {
              const hitAngle = Math.atan2(nextY - prevY, nextX - prevX);
              this.damageMeteorite(
                state,
                enemyBlockHit.blockId,
                hitMeteor,
                rt.damage,
                undefined,
                progression,
                hitAngle
              );
            }
            progression.emitCombatEvent({
              kind: 'PROJECTILE_IMPACT',
              sessionId: '',
              enemyId: rt.ownerSessionId,
              x: enemyBlockHit.hitX,
              y: enemyBlockHit.hitY,
              radiusPx: rt.radius,
              amount: rt.damage,
              colorHex: proj.colorHex,
              targetKind: 'POLYGON',
            });
            toRemoveProjectiles.push(projId);
            return;
          }
        }

        // Comprobar meteoritos recién fragmentados en este mismo tick
        if (!resolvedEnemyBlock && !rt.consumed) {
          const freshMeteorites: SolidCircleObstacle[] = [];
          state.meteorites.forEach((meteor, meteorId) => {
            if (meteor.hp <= 0 || knownSolidBlockIds.has(meteorId)) return;
            const motion = this.meteoriteMotion.get(meteorId);
            freshMeteorites.push({
              id: meteorId,
              x: meteor.x,
              y: meteor.y,
              radius: motion?.radius ?? (meteor.radius || 22),
            });
          });
          if (freshMeteorites.length > 0) {
            const freshHit = checkProjectileAgainstSpaceBlocks(
              prevX,
              prevY,
              nextX,
              nextY,
              rt.radius,
              freshMeteorites,
              ignoreDeadSpaceBlock
            );
            if (freshHit) {
              const hitMeteor = state.meteorites.get(freshHit.blockId);
              if (hitMeteor && hitMeteor.hp > 0) {
                rt.consumed = true;
                proj.x = Math.round(freshHit.hitX * 10) / 10;
                proj.y = Math.round(freshHit.hitY * 10) / 10;
                const hitAngle = Math.atan2(nextY - prevY, nextX - prevX);
                this.damageMeteorite(
                  state,
                  freshHit.blockId,
                  hitMeteor,
                  rt.damage,
                  undefined,
                  progression,
                  hitAngle
                );
                progression.emitCombatEvent({
                  kind: 'PROJECTILE_IMPACT',
                  sessionId: '',
                  enemyId: rt.ownerSessionId,
                  x: freshHit.hitX,
                  y: freshHit.hitY,
                  radiusPx: rt.radius,
                  amount: rt.damage,
                  colorHex: proj.colorHex,
                  targetKind: 'POLYGON',
                });
                toRemoveProjectiles.push(projId);
                return;
              }
            }
          }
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

          // Protección inicial autoritativa (3s al entrar por primera vez): absorbe el impacto sin daño
          if (getInitialProtectionRemainingMs(state, player.sessionId) > 0) {
            rt.consumed = true;
            toRemoveProjectiles.push(projId);
            return;
          }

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

      // RAMA B: Proyectiles de JUGADORES (o reflejados con Parry) -> bloqueados por bloques sólidos interiores y casco exterior, o impactan polígonos y enemigos
      if (
        state.stationLayoutActive &&
        isSegmentIntersectingSolidBlocks(prevX, prevY, nextX, nextY, rt.radius)
      ) {
        rt.consumed = true;
        progression.emitCombatEvent({
          kind: 'PROJECTILE_IMPACT',
          sessionId: rt.ownerSessionId,
          x: proj.x,
          y: proj.y,
          radiusPx: rt.radius + 4,
          colorHex: '#94a3b8',
        });
        toRemoveProjectiles.push(projId);
        return;
      }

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

      // Colisión continua contra polígonos y meteoritos (ignora objetivos ya destruidos en este tick)
      const playerBlockHit = checkProjectileAgainstSpaceBlocks(
        prevX,
        prevY,
        nextX,
        nextY,
        rt.radius,
        solidPolygonsForProj,
        ignoreDeadSpaceBlock
      );
      if (playerBlockHit) {
        const hitPoly = state.polygons.get(playerBlockHit.blockId);
        if (hitPoly && hitPoly.hp > 0) {
          hit = true;
          rt.consumed = true;
          hitTargetKind = 'POLYGON';
          proj.x = Math.round(playerBlockHit.hitX * 10) / 10;
          proj.y = Math.round(playerBlockHit.hitY * 10) / 10;
          this.damagePolygon(
            state,
            playerBlockHit.blockId,
            hitPoly,
            rt.damage,
            owner,
            progression
          );
        } else {
          const hitMeteor = state.meteorites.get(playerBlockHit.blockId);
          if (hitMeteor && hitMeteor.hp > 0) {
            hit = true;
            rt.consumed = true;
            hitTargetKind = 'POLYGON';
            proj.x = Math.round(playerBlockHit.hitX * 10) / 10;
            proj.y = Math.round(playerBlockHit.hitY * 10) / 10;
            const hitAngle = Math.atan2(nextY - prevY, nextX - prevX);
            this.damageMeteorite(
              state,
              playerBlockHit.blockId,
              hitMeteor,
              rt.damage,
              owner,
              progression,
              hitAngle
            );
          }
        }
      }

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

      // Colisión contra meteoritos destructibles del espacio exterior
      if (!hit && !rt.consumed) {
        const hitAngle = Math.atan2(nextY - prevY, nextX - prevX);
        state.meteorites.forEach((meteor, meteorId) => {
          if (hit || rt.consumed || meteor.hp <= 0) return;
          const hitRadius = rt.radius + (meteor.radius || 22);
          if (
            pointToSegmentDistanceSq(
              meteor.x,
              meteor.y,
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
            this.damageMeteorite(
              state,
              meteorId,
              meteor,
              rt.damage,
              owner,
              progression,
              hitAngle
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

    // 2. Separación física sólida nave-polígono (siempre activa en exterior, incluso en cooldown/protección)
    //    + daño por contacto con control de frecuencia cuando corresponda
    state.players.forEach((player) => {
      if (!player.connected || player.isDefeated) return;
      if (player.controlMode !== 'SHIP' || player.isShipDocked) return;

      const evo = getEvolutionDefinition(player.currentEvolutionId);
      const playerRadius = evo.hull.radius;
      const canReceiveExteriorContactDamage =
        getInitialProtectionRemainingMs(state, player.sessionId) <= 0 &&
        !isPlayerProtectedFromExteriorThreat(state, player) &&
        progression.canTakeContactDamage(player.sessionId);

      // Comprobar daño de contacto con enemigos espaciales si está habilitado
      let tookHit = false;
      if (canReceiveExteriorContactDamage) {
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
            const scaledContactDmg = Math.max(
              1,
              Math.round(enemySpec.contactDamage * (ai?.damageMultiplier ?? 1))
            );
            progression.applyDamageToPlayer(
              state,
              player,
              scaledContactDmg,
              enemySpec.displayName
            );
          }
        });
      }

      // Separación física sólida residual + daño por contacto (respaldo si un polígono deriva sobre el jugador)
      if (solidPolygonsForProj.length > 0) {
        const blockRes = resolveEntityAgainstSpaceBlocks(
          player.x,
          player.y,
          player.x,
          player.y,
          playerRadius,
          player.vx,
          player.vy,
          solidPolygonsForProj,
          SPACE_BLOCK_PHYSICS_CONSTANTS.PLAYER_TO_BLOCK_OBSTACLE_SHARE,
          SPACE_BLOCK_PHYSICS_CONSTANTS.BLOCK_CONTACT_KNOCKBACK_IMPULSE
        );
        if (blockRes.collided) {
          const clampedPlayer = clampCircleWithinRect(
            blockRes.x,
            blockRes.y,
            playerRadius + 10,
            worldWidth,
            worldHeight,
            blockRes.vx,
            blockRes.vy
          );
          player.x = Math.round(clampedPlayer.x * 100) / 100;
          player.y = Math.round(clampedPlayer.y * 100) / 100;
          player.vx = Math.round(clampedPlayer.vx * 100) / 100;
          player.vy = Math.round(clampedPlayer.vy * 100) / 100;
          player.shipX = player.x;
          player.shipY = player.y;
          this.applyPlayerSpaceBlockImpacts(
            state,
            player,
            blockRes.impacts,
            progression
          );
        }
      }
    });

    // Asegurar separación física sólida entre naves enemigas espaciales y polígonos
    if (solidPolygonsForProj.length > 0) {
      state.enemies.forEach((enemy, enemyId) => {
        if (enemy.hp <= 0) return;
        const ai = this.enemyAI.get(enemyId);
        if (ai?.disableDefaultAI) return;
        const enemyRadius = ai?.radius ?? 26;
        const res = resolveEntityAgainstSpaceBlocks(
          enemy.x,
          enemy.y,
          enemy.x,
          enemy.y,
          enemyRadius,
          ai?.vx ?? 0,
          ai?.vy ?? 0,
          solidPolygonsForProj,
          SPACE_BLOCK_PHYSICS_CONSTANTS.ENEMY_TO_BLOCK_OBSTACLE_SHARE,
          0
        );
        if (!res.collided) return;
        enemy.x = Math.round(res.x * 10) / 10;
        enemy.y = Math.round(res.y * 10) / 10;
        if (ai) {
          ai.vx = res.vx;
          ai.vy = res.vy;
        }
      });
    }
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
      if (!ai?.disableDefaultAI) {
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
      }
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

    // Meteoritos cercanos en la trayectoria del impulso cinético
    const impulseAngle = Math.atan2(dirY, dirX);
    const meteorSnap: Array<{ id: string; meteor: MeteoriteSchema }> = [];
    state.meteorites.forEach((meteor, id) => {
      meteorSnap.push({ id, meteor });
    });
    for (const { id, meteor } of meteorSnap) {
      if (alreadyHitIds.has(id) || meteor.hp <= 0) continue;
      const mRadius = meteor.radius || 24;
      const dist = distanceBetween(player.x, player.y, meteor.x, meteor.y);
      if (dist > shipRadius + mRadius + 16) continue;
      alreadyHitIds.add(id);
      const pushed = clampCircleWithinRect(
        meteor.x + dirX * pushDistance * 0.7,
        meteor.y + dirY * pushDistance * 0.7,
        mRadius + 20,
        worldWidth,
        worldHeight
      );
      const exclusion = enforceExteriorEntityBoundaries(
        state,
        pushed.x,
        pushed.y,
        mRadius,
        METEORITE_SPAWN_LIMITS.STATION_COOP.safeZoneClearancePx * 0.5,
        METEORITE_SPAWN_LIMITS.STATION_COOP.stationHullClearancePx * 0.5
      );
      meteor.x = Math.round(exclusion.position.x * 10) / 10;
      meteor.y = Math.round(exclusion.position.y * 10) / 10;
      if (collisionDamage > 0) {
        this.damageMeteorite(
          state,
          id,
          meteor,
          collisionDamage,
          player,
          progression,
          impulseAngle
        );
      }
    }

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

  /**
   * Limpia todas las entidades de combate activas (enemigos, proyectiles, desplegables y ventanas láser)
   * durante un reinicio completo de Supervivencia Online (Oleada 1 · Nivel 1) sin destruir el mundo base.
   */
  public clearSurvivalCombatEntities(
    state: ArenaRoomState,
    progression: ServerPlayerProgression
  ): void {
    state.enemies.clear();
    this.enemyAI.clear();
    this.enemySlowMultiplierById.clear();
    this.shipLaserDeflectWindowBySession.clear();
    this.shipLauncherFireCooldownBySession.clear();
    this.deployableRuntimeById.clear();
    state.tacticalDeployables.clear();
    progression.clearAllCombatProjectiles(state);
  }

  public clear(): void {
    this.polygonMotion.clear();
    this.enemyAI.clear();
    this.enemySlowMultiplierById.clear();
    this.shipLauncherFireCooldownBySession.clear();
    this.deployableRuntimeById.clear();
    this.initialized = false;
    this.elapsedMs = 0;
    this.polygonSeqCounter = 0;
    this.enemySeqCounter = 0;
    this.deployableSeqCounter = 0;
  }

  /**
   * Procesa acciones autoritativas de combate de NAVE:
   * - MELEE_ATTACK (Clic izquierdo: Corte Láser cuerpo a cuerpo)
   * - LAUNCH_STUN_GRENADE (Granada Aturdidora táctica)
   * - DEPLOY_STUN_MINE (Mina Aturdidora de proximidad)
   */
  public handleShipCombatAction(
    state: ArenaRoomState,
    player: PlayerSchema,
    payload: ShipCombatActionPayload,
    progression: ServerPlayerProgression
  ): boolean {
    if (
      player.controlMode !== 'SHIP' ||
      player.isDefeated ||
      player.combatBlocked ||
      getInitialProtectionRemainingMs(state, player.sessionId) > 0 ||
      !player.economy
    ) {
      return false;
    }

    const aimAngle =
      payload.aimAngle !== undefined && Number.isFinite(payload.aimAngle)
        ? normalizeAngleRad(payload.aimAngle)
        : player.aimAngle;

    if (payload.action === 'MELEE_ATTACK') {
      return this.executeShipMeleeAttack(state, player, aimAngle, progression);
    }
    if (payload.action === 'LAUNCH_STUN_GRENADE') {
      return this.launchStunGrenade(
        state,
        player,
        aimAngle,
        payload.targetWorldX,
        payload.targetWorldY,
        progression
      );
    }
    if (payload.action === 'DEPLOY_STUN_MINE') {
      return this.deployStunMine(state, player, aimAngle, progression);
    }
    return false;
  }

  private isShipSegmentBlockedByWall(
    state: ArenaRoomState,
    ax: number,
    ay: number,
    bx: number,
    by: number
  ): boolean {
    if (!state.stationLayoutActive) {
      return false;
    }
    const startInside = isPointInsideStationHull(ax, ay, 0);
    const endInside = isPointInsideStationHull(bx, by, 0);
    if (!startInside && !endInside) {
      return isSegmentIntersectingStationHull(ax, ay, bx, by, 4);
    }
    if (startInside !== endInside) {
      return isSegmentIntersectingStationHull(ax, ay, bx, by, 2);
    }
    return isSegmentBlockedByStationObstacle(ax, ay, bx, by, new Set<string>());
  }

  private executeShipMeleeAttack(
    state: ArenaRoomState,
    player: PlayerSchema,
    aimAngle: number,
    progression: ServerPlayerProgression
  ): boolean {
    if (player.economy.shipMeleeCooldownRemainingMs > 0) {
      return false;
    }

    const cfg = SHIP_MELEE_CONFIG;
    player.aimAngle = aimAngle;
    player.economy.shipMeleeCooldownRemainingMs = cfg.cooldownMs;

    // Activar ventana exacta de desvío láser (debe taimearse con el proyectil entrante)
    this.shipLaserDeflectWindowBySession.set(player.sessionId, {
      remainingMs: cfg.deflectWindowMs,
      aimAngle,
    });

    const evo = getEvolutionDefinition(player.currentEvolutionId);
    const shipRadius = evo.hull.radius;
    const baseDamage = Math.round(cfg.damage * (1 + (player.level - 1) * 0.05));
    let hitCount = this.processShipLaserDeflectionsForPlayer(
      state,
      player,
      aimAngle,
      progression
    );

    // 1. Impacto contra enemigos espaciales exteriores
    const enemiesSnapshot: Array<{ id: string; enemy: EnemySchema }> = [];
    state.enemies.forEach((enemy, id) => {
      enemiesSnapshot.push({ id, enemy });
    });

    for (const { id, enemy } of enemiesSnapshot) {
      if (enemy.hp <= 0) continue;
      const ai = this.enemyAI.get(id);
      const enemyRadius = ai?.radius ?? 24;
      const dist = distanceBetween(player.x, player.y, enemy.x, enemy.y);
      if (dist > cfg.rangePx + enemyRadius + cfg.hitRadiusPaddingPx) {
        continue;
      }
      const angleToEnemy = Math.atan2(enemy.y - player.y, enemy.x - player.x);
      const angleDiff = Math.abs(shortestAngleDiff(aimAngle, angleToEnemy));
      if (dist > shipRadius + enemyRadius + 16 && angleDiff > cfg.arcHalfAngleRad) {
        continue;
      }
      if (this.isShipSegmentBlockedByWall(state, player.x, player.y, enemy.x, enemy.y)) {
        continue;
      }

      if (ai) {
        ai.vx += Math.cos(angleToEnemy) * cfg.knockbackSpeedPxPerSec;
        ai.vy += Math.sin(angleToEnemy) * cfg.knockbackSpeedPxPerSec;
      }
      this.damageEnemy(state, id, enemy, baseDamage, player, progression);
      progression.emitCombatEvent({
        kind: 'PROJECTILE_IMPACT',
        sessionId: player.sessionId,
        enemyId: id,
        x: enemy.x,
        y: enemy.y,
        radiusPx: 22,
        amount: baseDamage,
        colorHex: cfg.colorHex,
        targetKind: 'ENEMY',
        isMeleeHit: true,
      });
      hitCount += 1;
    }

    // 2. Impacto contra polígonos geométricos
    const polygonsSnapshot: Array<{ id: string; poly: PolygonSchema }> = [];
    state.polygons.forEach((poly, id) => {
      polygonsSnapshot.push({ id, poly });
    });

    for (const { id, poly } of polygonsSnapshot) {
      if (poly.hp <= 0) continue;
      const motion = this.polygonMotion.get(id);
      const polyRadius = motion?.radius ?? 22;
      const dist = distanceBetween(player.x, player.y, poly.x, poly.y);
      if (dist > cfg.rangePx + polyRadius + cfg.hitRadiusPaddingPx) {
        continue;
      }
      const angleToPoly = Math.atan2(poly.y - player.y, poly.x - player.x);
      const angleDiff = Math.abs(shortestAngleDiff(aimAngle, angleToPoly));
      if (dist > shipRadius + polyRadius + 14 && angleDiff > cfg.arcHalfAngleRad) {
        continue;
      }
      if (this.isShipSegmentBlockedByWall(state, player.x, player.y, poly.x, poly.y)) {
        continue;
      }
      const polyDmg = Math.round(baseDamage * cfg.polygonDamageMultiplier);
      this.damagePolygon(state, id, poly, polyDmg, player, progression);
      hitCount += 1;
    }

    // 2B. Impacto contra meteoritos del espacio exterior
    const meteoritesSnapshot: Array<{ id: string; meteor: MeteoriteSchema }> = [];
    state.meteorites.forEach((meteor, id) => {
      meteoritesSnapshot.push({ id, meteor });
    });

    for (const { id, meteor } of meteoritesSnapshot) {
      if (meteor.hp <= 0) continue;
      const meteorRadius = meteor.radius || 22;
      const dist = distanceBetween(player.x, player.y, meteor.x, meteor.y);
      if (dist > cfg.rangePx + meteorRadius + cfg.hitRadiusPaddingPx) {
        continue;
      }
      const angleToMeteor = Math.atan2(meteor.y - player.y, meteor.x - player.x);
      const angleDiff = Math.abs(shortestAngleDiff(aimAngle, angleToMeteor));
      if (dist > shipRadius + meteorRadius + 14 && angleDiff > cfg.arcHalfAngleRad) {
        continue;
      }
      if (this.isShipSegmentBlockedByWall(state, player.x, player.y, meteor.x, meteor.y)) {
        continue;
      }
      const meteorDmg = Math.round(baseDamage * cfg.polygonDamageMultiplier);
      this.damageMeteorite(
        state,
        id,
        meteor,
        meteorDmg,
        player,
        progression,
        angleToMeteor
      );
      hitCount += 1;
    }

    // 3. Impacto contra enemigos terrestres expuestos (sin atravesar muros sólidos)
    const groundEnemiesSnapshot: Array<{ id: string; x: number; y: number; hp: number }> = [];
    state.groundEnemies.forEach((ge, id) => {
      groundEnemiesSnapshot.push({ id, x: ge.x, y: ge.y, hp: ge.hp });
    });

    for (const ge of groundEnemiesSnapshot) {
      if (ge.hp <= 0) continue;
      const dist = distanceBetween(player.x, player.y, ge.x, ge.y);
      if (dist > cfg.rangePx + 14 + cfg.hitRadiusPaddingPx) continue;
      const angleToGe = Math.atan2(ge.y - player.y, ge.x - player.x);
      const angleDiff = Math.abs(shortestAngleDiff(aimAngle, angleToGe));
      if (dist > shipRadius + 16 && angleDiff > cfg.arcHalfAngleRad) continue;
      if (this.isShipSegmentBlockedByWall(state, player.x, player.y, ge.x, ge.y)) {
        continue;
      }
      progression.groundEnemySystem.applyDamageToGroundEnemy(
        state,
        ge.id,
        baseDamage,
        player.sessionId,
        angleToGe,
        24,
        2,
        cfg.id,
        new Set<string>(),
        true
      );
      hitCount += 1;
    }

    progression.emitCombatEvent({
      kind: 'SHIP_MELEE_SLASH',
      sessionId: player.sessionId,
      x: player.x,
      y: player.y,
      angleRad: aimAngle,
      radiusPx: cfg.rangePx,
      amount: hitCount,
      colorHex: cfg.colorHex,
      weaponId: cfg.id,
      isMeleeHit: true,
    });

    return true;
  }

  private processShipLaserDeflectionsForPlayer(
    state: ArenaRoomState,
    player: PlayerSchema,
    aimAngle: number,
    progression: ServerPlayerProgression
  ): number {
    if (player.isDefeated || isPlayerProtectedFromExteriorThreat(state, player)) {
      return 0;
    }
    const evo = getEvolutionDefinition(player.currentEvolutionId);
    const shipRadius = evo.hull.radius;
    let deflectedCount = 0;

    state.projectiles.forEach((proj, projId) => {
      if (proj.faction !== 'ENEMY') return;
      const rt = progression.getProjectileRuntime(projId);
      if (!rt || rt.consumed || rt.faction !== 'ENEMY') return;

      const canDeflect = canLaserDeflectIncomingProjectile({
        playerX: player.x,
        playerY: player.y,
        aimAngleRad: aimAngle,
        shipRadius,
        projX: proj.x,
        projY: proj.y,
        projVx: proj.vx,
        projVy: proj.vy,
        projRadius: rt.radius,
      });
      if (!canDeflect) return;
      if (this.isShipSegmentBlockedByWall(state, player.x, player.y, proj.x, proj.y)) {
        return;
      }

      progression.deflectEnemyProjectileWithLaser(
        state,
        player,
        proj,
        rt,
        aimAngle
      );
      deflectedCount += 1;
    });

    return deflectedCount;
  }

  private launchStunGrenade(
    state: ArenaRoomState,
    player: PlayerSchema,
    aimAngle: number,
    targetWorldX: number | undefined,
    targetWorldY: number | undefined,
    progression: ServerPlayerProgression
  ): boolean {
    const spec = TACTICAL_LAUNCHERS_CATALOG.STUN_GRENADE;
    const fireCd = this.shipLauncherFireCooldownBySession.get(player.sessionId) ?? 0;
    if (fireCd > 0 || player.economy.stunGrenadeCharges <= 0) {
      return false;
    }

    player.economy.stunGrenadeCharges = Math.max(
      0,
      player.economy.stunGrenadeCharges - 1
    );
    if (
      player.economy.stunGrenadeCharges < player.economy.stunGrenadeMaxCharges &&
      player.economy.stunGrenadeRechargeRemainingMs <= 0
    ) {
      player.economy.stunGrenadeRechargeRemainingMs = spec.rechargeMs;
    }
    this.shipLauncherFireCooldownBySession.set(
      player.sessionId,
      spec.fireCooldownMs
    );

    let throwRange = spec.maxThrowRangePx;
    if (
      targetWorldX !== undefined &&
      targetWorldY !== undefined &&
      Number.isFinite(targetWorldX) &&
      Number.isFinite(targetWorldY)
    ) {
      const requestedDist = distanceBetween(
        player.x,
        player.y,
        targetWorldX,
        targetWorldY
      );
      throwRange = clamp(requestedDist, 90, spec.maxThrowRangePx);
    }

    const deployId = `tact-gren-${++this.deployableSeqCounter}`;
    const spawnDist = 30;
    const startX = player.x + Math.cos(aimAngle) * spawnDist;
    const startY = player.y + Math.sin(aimAngle) * spawnDist;
    const vx = Math.cos(aimAngle) * spec.throwSpeedPxPerSec;
    const vy = Math.sin(aimAngle) * spec.throwSpeedPxPerSec;

    const schemaItem = new TacticalDeployableSchema();
    schemaItem.id = deployId;
    schemaItem.kind = 'STUN_GRENADE';
    schemaItem.ownerSessionId = player.sessionId;
    schemaItem.x = Math.round(startX * 10) / 10;
    schemaItem.y = Math.round(startY * 10) / 10;
    schemaItem.vx = Math.round(vx * 10) / 10;
    schemaItem.vy = Math.round(vy * 10) / 10;
    schemaItem.blastRadiusPx = spec.blastRadiusPx;
    schemaItem.triggerRadiusPx = spec.triggerRadiusPx;
    schemaItem.armed = true;
    schemaItem.remainingMs = spec.fuseMs;
    schemaItem.maxLifetimeMs = spec.fuseMs;
    state.tacticalDeployables.set(deployId, schemaItem);

    this.deployableRuntimeById.set(deployId, {
      id: deployId,
      kind: 'STUN_GRENADE',
      ownerSessionId: player.sessionId,
      createdAtMs: this.elapsedMs,
      armRemainingMs: 0,
      fuseRemainingMs: spec.fuseMs,
      lifetimeRemainingMs: spec.lifetimeMs,
      traveledPx: 0,
      maxThrowRangePx: throwRange,
    });

    progression.emitCombatEvent({
      kind: 'STUN_GRENADE_LAUNCHED',
      sessionId: player.sessionId,
      x: startX,
      y: startY,
      angleRad: aimAngle,
      radiusPx: spec.blastRadiusPx,
      colorHex: spec.colorHex,
      weaponId: spec.id,
    });
    return true;
  }

  private deployStunMine(
    state: ArenaRoomState,
    player: PlayerSchema,
    aimAngle: number,
    progression: ServerPlayerProgression
  ): boolean {
    const spec = TACTICAL_LAUNCHERS_CATALOG.STUN_MINE;
    const fireCd = this.shipLauncherFireCooldownBySession.get(player.sessionId) ?? 0;
    if (fireCd > 0 || player.economy.stunMineCharges <= 0) {
      return false;
    }

    // Limite de minas activas por jugador: reemplazar la más antigua si supera el tope
    const ownedMines: Array<{ id: string; createdAtMs: number }> = [];
    this.deployableRuntimeById.forEach((rt) => {
      if (rt.kind === 'STUN_MINE' && rt.ownerSessionId === player.sessionId) {
        ownedMines.push({ id: rt.id, createdAtMs: rt.createdAtMs });
      }
    });
    ownedMines.sort((a, b) => a.createdAtMs - b.createdAtMs);
    while (ownedMines.length >= spec.maxActivePerPlayer) {
      const oldest = ownedMines.shift();
      if (oldest) {
        state.tacticalDeployables.delete(oldest.id);
        this.deployableRuntimeById.delete(oldest.id);
      }
    }

    player.economy.stunMineCharges = Math.max(0, player.economy.stunMineCharges - 1);
    if (
      player.economy.stunMineCharges < player.economy.stunMineMaxCharges &&
      player.economy.stunMineRechargeRemainingMs <= 0
    ) {
      player.economy.stunMineRechargeRemainingMs = spec.rechargeMs;
    }
    this.shipLauncherFireCooldownBySession.set(
      player.sessionId,
      spec.fireCooldownMs
    );

    const deployId = `tact-mine-${++this.deployableSeqCounter}`;
    const dropX = player.x - Math.cos(aimAngle) * 34;
    const dropY = player.y - Math.sin(aimAngle) * 34;
    const { worldWidth, worldHeight } = getWorldDimensions(state);
    const clampedX = clamp(dropX, 40, worldWidth - 40);
    const clampedY = clamp(dropY, 40, worldHeight - 40);

    const schemaItem = new TacticalDeployableSchema();
    schemaItem.id = deployId;
    schemaItem.kind = 'STUN_MINE';
    schemaItem.ownerSessionId = player.sessionId;
    schemaItem.x = Math.round(clampedX * 10) / 10;
    schemaItem.y = Math.round(clampedY * 10) / 10;
    schemaItem.vx = 0;
    schemaItem.vy = 0;
    schemaItem.blastRadiusPx = spec.blastRadiusPx;
    schemaItem.triggerRadiusPx = spec.triggerRadiusPx;
    schemaItem.armed = false;
    schemaItem.remainingMs = spec.lifetimeMs;
    schemaItem.maxLifetimeMs = spec.lifetimeMs;
    state.tacticalDeployables.set(deployId, schemaItem);

    this.deployableRuntimeById.set(deployId, {
      id: deployId,
      kind: 'STUN_MINE',
      ownerSessionId: player.sessionId,
      createdAtMs: this.elapsedMs,
      armRemainingMs: spec.armDelayMs,
      fuseRemainingMs: 0,
      lifetimeRemainingMs: spec.lifetimeMs,
      traveledPx: 0,
      maxThrowRangePx: 0,
    });

    this.recountActiveMinesForPlayer(player);

    progression.emitCombatEvent({
      kind: 'STUN_MINE_DEPLOYED',
      sessionId: player.sessionId,
      x: clampedX,
      y: clampedY,
      radiusPx: spec.triggerRadiusPx,
      colorHex: spec.colorHex,
      weaponId: spec.id,
    });
    return true;
  }

  private recountActiveMinesForPlayer(player: PlayerSchema): void {
    let count = 0;
    this.deployableRuntimeById.forEach((rt) => {
      if (rt.kind === 'STUN_MINE' && rt.ownerSessionId === player.sessionId) {
        count += 1;
      }
    });
    player.economy.activeStunMinesCount = count;
  }

  public stepShipCombatTimersAndDeployables(
    state: ArenaRoomState,
    progression: ServerPlayerProgression,
    deltaMs: number
  ): void {
    if (deltaMs <= 0) return;
    const dtSec = Math.min(deltaMs, 120) / 1000;
    const { worldWidth, worldHeight } = getWorldDimensions(state);
    const grenadeSpec = TACTICAL_LAUNCHERS_CATALOG.STUN_GRENADE;
    const mineSpec = TACTICAL_LAUNCHERS_CATALOG.STUN_MINE;

    // 1. Cooldowns y recarga de cargas por jugador
    state.players.forEach((player) => {
      if (!player.economy) return;
      if (player.economy.shipMeleeCooldownRemainingMs > 0) {
        player.economy.shipMeleeCooldownRemainingMs = Math.max(
          0,
          Math.round(player.economy.shipMeleeCooldownRemainingMs - deltaMs)
        );
      }
      const fireCd = this.shipLauncherFireCooldownBySession.get(player.sessionId) ?? 0;
      if (fireCd > 0) {
        const nextCd = Math.max(0, fireCd - deltaMs);
        if (nextCd <= 0) {
          this.shipLauncherFireCooldownBySession.delete(player.sessionId);
        } else {
          this.shipLauncherFireCooldownBySession.set(player.sessionId, nextCd);
        }
      }

      if (player.economy.stunGrenadeCharges < player.economy.stunGrenadeMaxCharges) {
        const nextRec = player.economy.stunGrenadeRechargeRemainingMs - deltaMs;
        if (nextRec <= 0) {
          player.economy.stunGrenadeCharges += 1;
          player.economy.stunGrenadeRechargeRemainingMs =
            player.economy.stunGrenadeCharges < player.economy.stunGrenadeMaxCharges
              ? grenadeSpec.rechargeMs
              : 0;
        } else {
          player.economy.stunGrenadeRechargeRemainingMs = Math.round(nextRec);
        }
      } else {
        player.economy.stunGrenadeRechargeRemainingMs = 0;
      }

      if (player.economy.stunMineCharges < player.economy.stunMineMaxCharges) {
        const nextRec = player.economy.stunMineRechargeRemainingMs - deltaMs;
        if (nextRec <= 0) {
          player.economy.stunMineCharges += 1;
          player.economy.stunMineRechargeRemainingMs =
            player.economy.stunMineCharges < player.economy.stunMineMaxCharges
              ? mineSpec.rechargeMs
              : 0;
        } else {
          player.economy.stunMineRechargeRemainingMs = Math.round(nextRec);
        }
      } else {
        player.economy.stunMineRechargeRemainingMs = 0;
      }
    });

    // 2. Actualizar granadas aturdidoras y minas de proximidad activas
    const toRemove: string[] = [];
    state.tacticalDeployables.forEach((item, id) => {
      const rt = this.deployableRuntimeById.get(id);
      if (!rt) {
        toRemove.push(id);
        return;
      }

      if (rt.kind === 'STUN_GRENADE') {
        const prevX = item.x;
        const prevY = item.y;
        const stepX = item.vx * dtSec;
        const stepY = item.vy * dtSec;
        const stepDist = Math.hypot(stepX, stepY);
        const nextX = clamp(prevX + stepX, 20, worldWidth - 20);
        const nextY = clamp(prevY + stepY, 20, worldHeight - 20);
        rt.traveledPx += stepDist;
        rt.fuseRemainingMs -= deltaMs;

        const hitWall = this.isShipSegmentBlockedByWall(
          state,
          prevX,
          prevY,
          nextX,
          nextY
        );
        if (!hitWall) {
          item.x = Math.round(nextX * 10) / 10;
          item.y = Math.round(nextY * 10) / 10;
        }
        item.remainingMs = Math.max(0, Math.round(rt.fuseRemainingMs));

        // Detonación inmediata por impacto directo contra enemigo o pared o al completar alcance/mecha
        let directHit = false;
        state.enemies.forEach((enemy, enemyId) => {
          if (directHit || enemy.hp <= 0) return;
          const ai = this.enemyAI.get(enemyId);
          const rad = (ai?.radius ?? 24) + item.triggerRadiusPx;
          if (distanceBetween(item.x, item.y, enemy.x, enemy.y) <= rad) {
            directHit = true;
          }
        });
        if (!directHit) {
          state.groundEnemies.forEach((ge) => {
            if (directHit || ge.hp <= 0) return;
            if (
              distanceBetween(item.x, item.y, ge.x, ge.y) <=
                16 + item.triggerRadiusPx &&
              !this.isShipSegmentBlockedByWall(state, item.x, item.y, ge.x, ge.y)
            ) {
              directHit = true;
            }
          });
        }

        if (
          hitWall ||
          directHit ||
          rt.fuseRemainingMs <= 0 ||
          rt.traveledPx >= rt.maxThrowRangePx
        ) {
          this.detonateTacticalDeployable(state, item, progression);
          toRemove.push(id);
        }
        return;
      }

      // STUN_MINE: armado y disparo por proximidad
      rt.lifetimeRemainingMs -= deltaMs;
      item.remainingMs = Math.max(0, Math.round(rt.lifetimeRemainingMs));
      if (rt.lifetimeRemainingMs <= 0) {
        toRemove.push(id);
        return;
      }

      if (rt.armRemainingMs > 0) {
        rt.armRemainingMs = Math.max(0, rt.armRemainingMs - deltaMs);
        item.armed = rt.armRemainingMs <= 0;
        return;
      }
      item.armed = true;

      let triggered = false;
      state.enemies.forEach((enemy, enemyId) => {
        if (triggered || enemy.hp <= 0) return;
        const ai = this.enemyAI.get(enemyId);
        const triggerDist = item.triggerRadiusPx + (ai?.radius ?? 22);
        if (
          distanceBetween(item.x, item.y, enemy.x, enemy.y) <= triggerDist &&
          !this.isShipSegmentBlockedByWall(state, item.x, item.y, enemy.x, enemy.y)
        ) {
          triggered = true;
        }
      });

      if (!triggered) {
        state.groundEnemies.forEach((ge) => {
          if (triggered || ge.hp <= 0) return;
          if (
            distanceBetween(item.x, item.y, ge.x, ge.y) <=
              item.triggerRadiusPx + 18 &&
            !this.isShipSegmentBlockedByWall(state, item.x, item.y, ge.x, ge.y)
          ) {
            triggered = true;
          }
        });
      }

      if (triggered) {
        this.detonateTacticalDeployable(state, item, progression);
        toRemove.push(id);
      }
    });

    if (toRemove.length > 0) {
      for (const id of toRemove) {
        const rt = this.deployableRuntimeById.get(id);
        state.tacticalDeployables.delete(id);
        this.deployableRuntimeById.delete(id);
        if (rt && rt.kind === 'STUN_MINE') {
          const owner = state.players.get(rt.ownerSessionId);
          if (owner) {
            this.recountActiveMinesForPlayer(owner);
          }
        }
      }
    }
  }

  private detonateTacticalDeployable(
    state: ArenaRoomState,
    item: TacticalDeployableSchema,
    progression: ServerPlayerProgression
  ): void {
    const kind = item.kind === 'STUN_MINE' ? 'STUN_MINE' : 'STUN_GRENADE';
    const spec = TACTICAL_LAUNCHERS_CATALOG[kind];
    const owner = state.players.get(item.ownerSessionId);
    const blastRadius = spec.blastRadiusPx;
    let stunnedCount = 0;

    // 1. Afectar enemigos espaciales (respetando resistencia de pesados/jefes)
    const enemiesSnapshot: Array<{ id: string; enemy: EnemySchema }> = [];
    state.enemies.forEach((enemy, id) => {
      enemiesSnapshot.push({ id, enemy });
    });

    for (const { id, enemy } of enemiesSnapshot) {
      if (enemy.hp <= 0) continue;
      const ai = this.enemyAI.get(id);
      const dist = distanceBetween(item.x, item.y, enemy.x, enemy.y);
      if (dist > blastRadius + (ai?.radius ?? 24)) continue;
      if (this.isShipSegmentBlockedByWall(state, item.x, item.y, enemy.x, enemy.y)) {
        continue;
      }

      const effect = computeEffectiveStunEffect(
        spec.stunDurationMs,
        spec.slowDurationMs,
        spec.slowSpeedMultiplier,
        {
          archetypeId: enemy.archetypeId,
          maxHp: enemy.maxHp,
        }
      );

      this.damageEnemy(state, id, enemy, spec.directDamage, owner, progression);
      if (state.enemies.has(id) && enemy.hp > 0) {
        if (effect.effectiveStunMs > 0) {
          enemy.stunRemainingMs = Math.max(
            enemy.stunRemainingMs,
            effect.effectiveStunMs
          );
          enemy.stunTotalMs = Math.max(
            enemy.stunTotalMs,
            effect.effectiveStunMs
          );
        }
        if (effect.effectiveSlowMs > 0) {
          enemy.slowRemainingMs = Math.max(
            enemy.slowRemainingMs,
            effect.effectiveSlowMs
          );
          this.enemySlowMultiplierById.set(id, effect.effectiveSlowMultiplier);
        }
        if (ai) {
          this.clearEnemyTelegraphAndBurst(enemy, ai);
        }
        stunnedCount += 1;
        progression.emitCombatEvent({
          kind: 'ENEMY_STUNNED',
          sessionId: item.ownerSessionId,
          enemyId: id,
          x: enemy.x,
          y: enemy.y,
          stunDurationMs: effect.effectiveStunMs,
          colorHex: spec.colorHex,
          label:
            effect.resistanceTier === 'HEAVY'
              ? 'ATURDIDO (RESIST.)'
              : 'ATURDIDO',
        });
      }
    }

    // 2. Afectar enemigos terrestres expuestos (respetando muros y resistencias)
    const groundSnapshot: Array<{ id: string; x: number; y: number; hp: number }> = [];
    state.groundEnemies.forEach((ge, id) => {
      groundSnapshot.push({ id, x: ge.x, y: ge.y, hp: ge.hp });
    });

    for (const ge of groundSnapshot) {
      if (ge.hp <= 0) continue;
      const dist = distanceBetween(item.x, item.y, ge.x, ge.y);
      if (dist > blastRadius + 18) continue;
      if (this.isShipSegmentBlockedByWall(state, item.x, item.y, ge.x, ge.y)) {
        continue;
      }
      const applied = progression.groundEnemySystem.applyTacticalStunAndSlow(
        state,
        ge.id,
        spec.directDamage,
        spec.stunDurationMs,
        spec.slowDurationMs,
        spec.slowSpeedMultiplier,
        item.ownerSessionId,
        spec.id
      );
      if (applied) {
        stunnedCount += 1;
      }
    }

    progression.emitCombatEvent({
      kind:
        kind === 'STUN_MINE' ? 'STUN_MINE_DETONATED' : 'STUN_GRENADE_DETONATED',
      sessionId: item.ownerSessionId,
      x: item.x,
      y: item.y,
      radiusPx: blastRadius,
      amount: stunnedCount,
      colorHex: spec.colorHex,
      weaponId: spec.id,
    });
  }

  private selectTargetPlayer(
    state: ArenaRoomState,
    progression: ServerPlayerProgression,
    enemy: EnemySchema,
    ai: EnemyAIStateRuntime,
    spec: EnemyArchetypeConfigSpec,
    activePlayers: readonly PlayerSchema[]
  ): PlayerSchema | null {
    const isSurvivalArena = !state.stationLayoutActive;
    let bestTarget: PlayerSchema | null = null;
    let bestScore = Number.POSITIVE_INFINITY;
    let currentTarget: PlayerSchema | null = null;
    let currentTargetScore = Number.POSITIVE_INFINITY;

    const recentAttackerActive =
      Boolean(ai.lastAttackerSessionId) &&
      this.elapsedMs - (ai.lastDamagedAtMs ?? -10_000) <= 3500;

    for (const player of activePlayers) {
      // Los jugadores protegidos dentro de Zona Segura, casco estación o protección inicial no son objetivos
      if (
        isPlayerProtectedFromExteriorThreat(state, player) ||
        progression.isPlayerInitiallyProtected(player.sessionId, state)
      ) {
        continue;
      }

      const dist = distanceBetween(enemy.x, enemy.y, player.x, player.y);
      const isCurrent =
        ai.targetSessionId === player.sessionId && ai.aiState !== 'PATROL';
      // En Supervivencia Online, los enemigos de oleada rastrean a los jugadores en toda la arena
      const baseMaxRange = isCurrent
        ? spec.loseAggroRadiusPx
        : spec.detectionRadiusPx;
      const maxRange = isSurvivalArena
        ? Math.max(baseMaxRange, 4200)
        : baseMaxRange;
      if (dist > maxRange) {
        continue;
      }

      // Puntuación táctica (menor = mayor prioridad): distancia + foco al atacante reciente + ligera prioridad a heridos
      const hpRatio =
        player.shipMaxHp > 0
          ? clamp(player.shipCurrentHp / player.shipMaxHp, 0, 1)
          : 1;
      const woundedBonus = (1 - hpRatio) * 140;
      const attackerBonus =
        recentAttackerActive && ai.lastAttackerSessionId === player.sessionId
          ? 185
          : 0;
      const score = dist - woundedBonus - attackerBonus;

      if (isCurrent) {
        currentTarget = player;
        currentTargetScore = score;
      }
      if (score < bestScore) {
        bestScore = score;
        bestTarget = player;
      }
    }

    // Histéresis moderada para evitar oscilaciones continuas entre objetivos
    if (currentTarget && bestTarget && currentTarget !== bestTarget) {
      if (bestScore + 110 >= currentTargetScore) {
        return currentTarget;
      }
    }

    return bestTarget ?? currentTarget;
  }

  private hasClearLineOfSightToTarget(
    originX: number,
    originY: number,
    targetX: number,
    targetY: number,
    solidPolygons: readonly SolidCircleObstacle[]
  ): boolean {
    if (solidPolygons.length === 0) return true;
    for (let i = 0; i < solidPolygons.length; i += 1) {
      const block = solidPolygons[i];
      const dSq = pointToSegmentDistanceSq(
        block.x,
        block.y,
        originX,
        originY,
        targetX,
        targetY
      );
      const blockR = Math.max(10, block.radius - 4);
      if (dSq < blockR * blockR) {
        return false;
      }
    }
    return true;
  }

  private computeObstacleAvoidanceSteering(
    x: number,
    y: number,
    desiredVx: number,
    desiredVy: number,
    enemyRadius: number,
    solidPolygons: readonly SolidCircleObstacle[]
  ): { vx: number; vy: number } {
    const speed = Math.hypot(desiredVx, desiredVy);
    if (speed < 8) {
      return { vx: 0, vy: 0 };
    }
    const dirX = desiredVx / speed;
    const dirY = desiredVy / speed;
    const lookAhead = 148 + enemyRadius;
    const aheadX = x + dirX * lookAhead;
    const aheadY = y + dirY * lookAhead;

    let steerX = 0;
    let steerY = 0;
    for (let i = 0; i < solidPolygons.length; i += 1) {
      const block = solidPolygons[i];
      const toBlockX = block.x - x;
      const toBlockY = block.y - y;
      const forwardDot = toBlockX * dirX + toBlockY * dirY;
      if (forwardDot <= 0 || forwardDot > lookAhead + block.radius) {
        continue;
      }
      const dSq = pointToSegmentDistanceSq(
        block.x,
        block.y,
        x,
        y,
        aheadX,
        aheadY
      );
      const clearance = enemyRadius + block.radius + 26;
      if (dSq >= clearance * clearance) {
        continue;
      }

      // Desviar suavemente hacia el lado más despejado (tangente perpendicular)
      const cross = dirX * toBlockY - dirY * toBlockX;
      const sideSign = cross >= 0 ? -1 : 1;
      const perpX = -dirY * sideSign;
      const perpY = dirX * sideSign;
      const urgency =
        1 - Math.sqrt(Math.max(0, dSq)) / Math.max(1, clearance);
      const push = urgency * Math.max(165, speed * 1.15);
      steerX += perpX * push;
      steerY += perpY * push;
    }

    return { vx: steerX, vy: steerY };
  }

  private evaluateReactiveEvasion(
    enemy: EnemySchema,
    ai: EnemyAIStateRuntime,
    spec: EnemyArchetypeConfigSpec,
    target: PlayerSchema | null,
    playerProjectiles: ReadonlyArray<{
      readonly x: number;
      readonly y: number;
      readonly vx: number;
      readonly vy: number;
      readonly radius: number;
    }>
  ): { vx: number; vy: number; active: boolean } {
    // Los colosos pesados priorizan avanzar con blindaje en lugar de esquivar bruscamente
    if (spec.behaviorProfile === 'HEAVY_ADVANCE') {
      return { vx: 0, vy: 0, active: false };
    }

    if ((ai.evadeUntilMs ?? 0) > this.elapsedMs) {
      const evadeSpeed = spec.moveSpeed * 0.96;
      return {
        vx: (ai.evadeDirX ?? 0) * evadeSpeed,
        vy: (ai.evadeDirY ?? 0) * evadeSpeed,
        active: true,
      };
    }

    if (this.elapsedMs < (ai.nextEvadeAllowedAtMs ?? 0)) {
      return { vx: 0, vy: 0, active: false };
    }

    // 1. Detectar proyectil jugador cercano que viene en trayectoria directa de impacto
    const detectDistSq = 250 * 250;
    for (let i = 0; i < playerProjectiles.length; i += 1) {
      const p = playerProjectiles[i];
      const toEnemyX = enemy.x - p.x;
      const toEnemyY = enemy.y - p.y;
      const distSq = toEnemyX * toEnemyX + toEnemyY * toEnemyY;
      if (distSq > detectDistSq || distSq < 16) continue;

      const pSpeed = Math.hypot(p.vx, p.vy);
      if (pSpeed < 120) continue;
      const pdx = p.vx / pSpeed;
      const pdy = p.vy / pSpeed;
      const closing = toEnemyX * pdx + toEnemyY * pdy;
      if (closing <= 0) continue;

      // Distancia lateral del proyectil al centro del enemigo
      const perpDist = Math.abs(toEnemyX * -pdy + toEnemyY * pdx);
      if (perpDist <= spec.radius + p.radius + 26) {
        const cross = pdx * toEnemyY - pdy * toEnemyX;
        const side = cross >= 0 ? 1 : -1;
        const evadeDirX = -pdy * side;
        const evadeDirY = pdx * side;
        ai.evadeDirX = evadeDirX;
        ai.evadeDirY = evadeDirY;
        ai.evadeUntilMs =
          this.elapsedMs +
          (spec.behaviorProfile === 'AGGRESSIVE_FLANKER' ? 420 : 340);
        ai.nextEvadeAllowedAtMs =
          this.elapsedMs +
          (spec.behaviorProfile === 'AGGRESSIVE_FLANKER' ? 2100 : 2900);
        // Sincronizar strafeDirection con el vector real hacia el objetivo para no oponerse a la evasión
        if (target) {
          const tdx = target.x - enemy.x;
          const tdy = target.y - enemy.y;
          const tLen = Math.hypot(tdx, tdy);
          if (tLen > 0.001) {
            const basePerpX = -tdy / tLen;
            const basePerpY = tdx / tLen;
            const alignedDot = evadeDirX * basePerpX + evadeDirY * basePerpY;
            ai.strafeDirection = alignedDot >= 0 ? 1 : -1;
          }
        }
        const evadeSpeed = spec.moveSpeed * 0.96;
        return {
          vx: evadeDirX * evadeSpeed,
          vy: evadeDirY * evadeSpeed,
          active: true,
        };
      }
    }

    return { vx: 0, vy: 0, active: false };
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

    // Persecución con punto de intercepción ligero y ángulo de flanqueo para rodear al jugador
    const interceptSec = clamp(distToTarget / Math.max(180, spec.moveSpeed * 2.4), 0, 0.45);
    const goalX = target.x + target.vx * interceptSec;
    const goalY = target.y + target.vy * interceptSec;
    const rawDx = goalX - enemy.x;
    const rawDy = goalY - enemy.y;
    const rawDist = Math.hypot(rawDx, rawDy) || distToTarget;
    const toTargetX = rawDx / rawDist;
    const toTargetY = rawDy / rawDist;

    const perpX = -toTargetY;
    const perpY = toTargetX;

    if (spec.behaviorProfile === 'AGGRESSIVE_FLANKER') {
      // Interceptor Veloz: zig-zag evasivo + apertura de flanqueo al acercarse
      const weave =
        Math.sin(this.elapsedMs * 0.0055 + ai.phaseSeed) * 0.45 +
        (ai.flankAngleOffset ?? 0) * 0.55;
      const rawX = toTargetX + perpX * weave;
      const rawY = toTargetY + perpY * weave;
      const len = Math.hypot(rawX, rawY) || 1;
      return {
        vx: (rawX / len) * spec.moveSpeed,
        vy: (rawY / len) * spec.moveSpeed,
      };
    }

    // Aproximación en abanico suave a distancia media para evitar filas indias
    const flankScale =
      distToTarget < 720 ? (ai.flankAngleOffset ?? 0) * 0.42 : 0;
    const dirX = toTargetX + perpX * flankScale;
    const dirY = toTargetY + perpY * flankScale;
    const len = Math.hypot(dirX, dirY) || 1;

    return {
      vx: (dirX / len) * spec.moveSpeed,
      vy: (dirY / len) * spec.moveSpeed,
    };
  }

  private computeCombatVelocity(
    enemy: EnemySchema,
    ai: EnemyAIStateRuntime,
    spec: EnemyArchetypeConfigSpec,
    target: PlayerSchema,
    distToTarget: number,
    hasLineOfSight: boolean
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
          ? 850 + Math.random() * 700
          : spec.behaviorProfile === 'HEAVY_ADVANCE'
            ? 2400 + Math.random() * 1400
            : spec.behaviorProfile === 'SNIPER_KITE'
              ? 1500 + Math.random() * 1100
              : 1600 + Math.random() * 1300;
      ai.nextStrafeSwitchMs = this.elapsedMs + switchInterval;
    }

    const ideal = spec.weapon.idealCombatDistancePx;
    const minDist = spec.weapon.minCombatDistancePx;
    let radialFactor = 0;
    let strafeFactor = 0.72;

    switch (spec.behaviorProfile) {
      case 'AGGRESSIVE_FLANKER':
        if (distToTarget > ideal + 30) radialFactor = 0.92;
        else if (distToTarget < minDist) radialFactor = -0.6;
        else radialFactor = 0.1;
        strafeFactor = 1.05;
        break;
      case 'HEAVY_ADVANCE':
        if (distToTarget > ideal + 20) radialFactor = 0.9;
        else if (distToTarget < minDist) radialFactor = -0.3;
        else radialFactor = 0.22;
        strafeFactor = 0.34;
        break;
      case 'SNIPER_KITE':
        if (distToTarget < minDist) radialFactor = -1.18;
        else if (distToTarget < ideal - 50) radialFactor = -0.6;
        else if (distToTarget > ideal + 95) radialFactor = 0.55;
        else radialFactor = 0;
        strafeFactor = 0.62;
        break;
      case 'STANDARD':
      default:
        if (distToTarget > ideal + 45) radialFactor = 0.65;
        else if (distToTarget < minDist) radialFactor = -0.75;
        else radialFactor = 0;
        strafeFactor = 0.76;
        break;
    }

    // Si un bloque obstaculiza la línea de tiro, desplazarse lateralmente más rápido para abrir ángulo
    if (!hasLineOfSight) {
      strafeFactor = Math.max(strafeFactor, 1.15);
      radialFactor *= 0.45;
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
        shotAngle,
        this.enemyAI.get(enemy.id)?.damageMultiplier ?? 1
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
    const meteorSnap: Array<{ id: string; meteor: MeteoriteSchema }> = [];
    state.meteorites.forEach((meteor, id) => {
      meteorSnap.push({ id, meteor });
    });
    for (const { id, meteor } of meteorSnap) {
      if (meteor.hp <= 0) continue;
      if (
        distanceBetween(centerX, centerY, meteor.x, meteor.y) <=
        explosionRadius + (meteor.radius || 20)
      ) {
        const hitAngle = Math.atan2(meteor.y - centerY, meteor.x - centerX);
        this.damageMeteorite(
          state,
          id,
          meteor,
          splashDamage,
          owner,
          progression,
          hitAngle
        );
      }
    }
  }

  private damagePolygon(
    state: ArenaRoomState,
    polyId: string,
    poly: PolygonSchema,
    damage: number,
    attacker: PlayerSchema | undefined,
    progression: ServerPlayerProgression
  ): void {
    if (damage <= 0) return;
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
    if (damage <= 0) return;
    const reduced = Math.max(
      1,
      Math.round(damage * (1 - (spec.armorDamageReduction ?? 0)))
    );
    const nextHp = Math.max(0, enemy.hp - reduced);
    enemy.hp = nextHp;

    // Si recibe fuego desde fuera de Zona Segura / casco estación, el enemigo reacciona y prioriza al atacante
    if (
      nextHp > 0 &&
      attacker &&
      attacker.connected &&
      !attacker.isDefeated &&
      !isPlayerProtectedFromExteriorThreat(state, attacker)
    ) {
      const ai = this.enemyAI.get(enemyId);
      if (ai) {
        ai.lastDamagedAtMs = this.elapsedMs;
        ai.lastAttackerSessionId = attacker.sessionId;
        if (ai.aiState === 'PATROL') {
          const dist = distanceBetween(enemy.x, enemy.y, attacker.x, attacker.y);
          if (dist <= spec.loseAggroRadiusPx || !state.stationLayoutActive) {
            ai.targetSessionId = attacker.sessionId;
            ai.aiState =
              dist <= spec.weapon.fireRangePx ? 'COMBAT' : 'CHASE';
            enemy.aiState = ai.aiState;
          }
        }
        // Cambio de dirección de flanqueo / esquiva breve al recibir impacto bajo presión
        if (
          spec.behaviorProfile !== 'HEAVY_ADVANCE' &&
          this.elapsedMs >= (ai.nextEvadeAllowedAtMs ?? 0) &&
          ai.telegraphStartedAtMs === null
        ) {
          const dx = enemy.x - attacker.x;
          const dy = enemy.y - attacker.y;
          const len = Math.hypot(dx, dy) || 1;
          ai.strafeDirection = ai.strafeDirection === 1 ? -1 : 1;
          ai.evadeDirX = (-dy / len) * ai.strafeDirection;
          ai.evadeDirY = (dx / len) * ai.strafeDirection;
          ai.evadeUntilMs = this.elapsedMs + 320;
          ai.nextEvadeAllowedAtMs = this.elapsedMs + 2600;
        }
      }
      return;
    }

    if (nextHp > 0) return;

    const aiBeforeDelete = this.enemyAI.get(enemyId);
    const deathX = enemy.x;
    const deathY = enemy.y;

    progression.emitCombatEvent({
      kind: 'ENEMY_DESTROYED',
      sessionId: attacker?.sessionId ?? '',
      enemyId,
      x: deathX,
      y: deathY,
      archetypeId: spec.id,
      radiusPx: aiBeforeDelete?.radius ?? spec.radius,
      amount: spec.xpReward,
      colorHex: colorNumToHex(spec.strokeColor),
      label: spec.displayName,
    });

    const isSurvivalWaveMode = !state.stationLayoutActive;
    if (attacker) {
      progression.awardEnemyDefeat(attacker, spec.id, isSurvivalWaveMode);
    }

    if (isSurvivalWaveMode) {
      progression.notifySurvivalEnemyDefeated(
        state,
        spec.id,
        deathX,
        deathY,
        Boolean(aiBeforeDelete?.isWaveBoss),
        attacker?.sessionId
      );
    }

    // Notificar a la campaña cooperativa (Fase 1 espacio exterior + naves de desembarque Fase 3)
    progression.onSpaceEnemyDefeated(state, enemy, attacker, `space:${enemyId}`);

    // Eliminar la entidad destruida; las entidades de campaña no reaparecen aleatoriamente
    state.enemies.delete(enemyId);
    this.enemyAI.delete(enemyId);

    if (aiBeforeDelete?.noAutoRespawn) {
      return;
    }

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

      // Fricción suave idéntica a PolygonEntity de Supervivencia (drag=18 px/s² sobre empujes)
      const polySpec =
        POLYGON_ARCHETYPES[poly.polygonType as PolygonType] ??
        POLYGON_ARCHETYPES.SQUARE;
      const currentSpeed = Math.hypot(motion.vx, motion.vy);
      if (currentSpeed > polySpec.driftSpeed) {
        const nextSpeed = Math.max(
          polySpec.driftSpeed,
          currentSpeed - SPACE_BLOCK_PHYSICS_CONSTANTS.BLOCK_DRAG_PX_PER_SEC2 * dtSec * 3.2
        );
        const scale = nextSpeed / currentSpeed;
        motion.vx *= scale;
        motion.vy *= scale;
      }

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

    // Separación física sólida polígono-polígono para evitar solapamientos entre bloques
    const polyEntries: Array<{ id: string; poly: PolygonSchema; motion: PolygonMotionState }> = [];
    state.polygons.forEach((poly, id) => {
      const motion = this.polygonMotion.get(id);
      if (motion && poly.hp > 0) {
        polyEntries.push({ id, poly, motion });
      }
    });
    for (let i = 0; i < polyEntries.length; i += 1) {
      const a = polyEntries[i];
      for (let j = i + 1; j < polyEntries.length; j += 1) {
        const b = polyEntries[j];
        const res = resolveCircleAgainstSolidCircle(
          a.poly.x,
          a.poly.y,
          a.motion.radius,
          a.motion.vx,
          a.motion.vy,
          b.poly.x,
          b.poly.y,
          b.motion.radius,
          0.5
        );
        if (!res.collided) continue;
        a.poly.x = Math.round(res.x * 10) / 10;
        a.poly.y = Math.round(res.y * 10) / 10;
        b.poly.x = Math.round((b.poly.x + res.obstacleDeltaX) * 10) / 10;
        b.poly.y = Math.round((b.poly.y + res.obstacleDeltaY) * 10) / 10;
        a.motion.vx = res.vx;
        a.motion.vy = res.vy;
      }
    }
  }

  private spawnInitialMeteorites(state: ArenaRoomState): void {
    const targetCount = METEORITE_SPAWN_LIMITS.STATION_COOP.targetCount;
    for (let i = 0; i < targetCount; i += 1) {
      const tier = pickRandomMeteoriteTier('STATION_COOP');
      this.spawnMeteorite(state, tier);
    }
  }

  public spawnMeteorite(
    state: ArenaRoomState,
    tier: MeteoriteTier,
    options?: {
      x?: number;
      y?: number;
      color?: MeteoriteColor;
      vx?: number;
      vy?: number;
    }
  ): MeteoriteSchema {
    const variant = pickMeteoriteVariant(tier, options?.color);
    const tierStats = METEORITE_TIER_STATS[tier];
    const maxHp = getMeteoriteMaxHp(tier, 'STATION_COOP');
    const { safeRadius } = getWorldDimensions(state);

    let spawnX = options?.x;
    let spawnY = options?.y;
    if (spawnX === undefined || spawnY === undefined) {
      const pos = this.findSafeWorldPosition(
        state,
        POLYGON_SPAWNER_CONFIG.mapPaddingPx + 40,
        safeRadius + METEORITE_SPAWN_LIMITS.STATION_COOP.safeZoneClearancePx,
        tierStats.radiusPx,
        METEORITE_SPAWN_LIMITS.STATION_COOP.stationHullClearancePx
      );
      spawnX = pos.x;
      spawnY = pos.y;
    } else {
      const excl = enforceExteriorEntityBoundaries(
        state,
        spawnX,
        spawnY,
        tierStats.radiusPx,
        METEORITE_SPAWN_LIMITS.STATION_COOP.safeZoneClearancePx * 0.65,
        METEORITE_SPAWN_LIMITS.STATION_COOP.stationHullClearancePx * 0.65
      );
      spawnX = excl.position.x;
      spawnY = excl.position.y;
    }

    this.meteoriteSeqCounter += 1;
    const id = `meteor-${this.meteoriteSeqCounter}`;
    const meteor = new MeteoriteSchema();
    meteor.id = id;
    meteor.variantKey = variant.variantKey;
    meteor.tier = tier;
    meteor.color = variant.color;
    meteor.x = Math.round(spawnX * 10) / 10;
    meteor.y = Math.round(spawnY * 10) / 10;
    meteor.rotation = Math.round(Math.random() * Math.PI * 2 * 1000) / 1000;
    meteor.radius = tierStats.radiusPx;
    meteor.hp = maxHp;
    meteor.maxHp = maxHp;
    state.meteorites.set(id, meteor);

    const driftAngle = Math.random() * Math.PI * 2;
    const driftSpeed =
      tierStats.driftSpeedMinPx +
      Math.random() * (tierStats.driftSpeedMaxPx - tierStats.driftSpeedMinPx);
    const rotDir = Math.random() < 0.5 ? -1 : 1;
    this.meteoriteMotion.set(id, {
      vx: options?.vx ?? Math.cos(driftAngle) * driftSpeed,
      vy: options?.vy ?? Math.sin(driftAngle) * driftSpeed,
      rotationSpeedRadPerSec:
        (0.3 + Math.random() * 0.7) * tierStats.rotSpeedMaxRad * rotDir,
      radius: tierStats.radiusPx,
    });

    return meteor;
  }

  private stepMeteorites(
    state: ArenaRoomState,
    dtSec: number,
    deltaMs: number
  ): void {
    const { worldWidth, worldHeight } = getWorldDimensions(state);
    const limits = METEORITE_SPAWN_LIMITS.STATION_COOP;

    state.meteorites.forEach((meteor, id) => {
      const motion = this.meteoriteMotion.get(id);
      if (!motion || meteor.hp <= 0) return;

      let nextX = meteor.x + motion.vx * dtSec;
      let nextY = meteor.y + motion.vy * dtSec;

      const bounds = clampCircleWithinRect(
        nextX,
        nextY,
        motion.radius + 24,
        worldWidth,
        worldHeight,
        motion.vx,
        motion.vy
      );
      if (bounds.clampedXAxis) motion.vx = -motion.vx;
      if (bounds.clampedYAxis) motion.vy = -motion.vy;
      nextX = bounds.x;
      nextY = bounds.y;

      const exclusion = enforceExteriorEntityBoundaries(
        state,
        nextX,
        nextY,
        motion.radius,
        limits.safeZoneClearancePx * 0.55,
        limits.stationHullClearancePx * 0.55
      );
      if (exclusion.clamped) {
        nextX = exclusion.position.x;
        nextY = exclusion.position.y;
        const speed = Math.hypot(motion.vx, motion.vy) || 24;
        motion.vx = exclusion.outwardNormal.x * speed;
        motion.vy = exclusion.outwardNormal.y * speed;
      }

      meteor.x = Math.round(nextX * 10) / 10;
      meteor.y = Math.round(nextY * 10) / 10;
      meteor.rotation =
        Math.round(
          normalizeAngleRad(meteor.rotation + motion.rotationSpeedRadPerSec * dtSec) *
            1000
        ) / 1000;
    });

    this.meteoriteRespawnAccumulatorMs += deltaMs;
    if (this.meteoriteRespawnAccumulatorMs >= limits.respawnIntervalMs) {
      this.meteoriteRespawnAccumulatorMs = 0;
      if (state.meteorites.size < limits.targetCount) {
        const tier = pickRandomMeteoriteTier('STATION_COOP');
        this.spawnMeteorite(state, tier);
      }
    }
  }

  public damageMeteorite(
    state: ArenaRoomState,
    meteorId: string,
    meteor: MeteoriteSchema,
    damage: number,
    attacker: PlayerSchema | undefined,
    progression: ServerPlayerProgression,
    hitAngleRad: number = 0
  ): boolean {
    if (meteor.hp <= 0) return false;
    const nextHp = Math.max(0, meteor.hp - Math.max(1, Math.round(damage)));
    meteor.hp = nextHp;
    if (nextHp > 0) return false;

    const tier = (meteor.tier as MeteoriteTier) || 'MED';
    const color = (meteor.color as MeteoriteColor) || 'BROWN';
    const tierStats = METEORITE_TIER_STATS[tier] ?? METEORITE_TIER_STATS.MED;
    const deathX = meteor.x;
    const deathY = meteor.y;

    const loot = rollMeteoriteLoot('STATION_COOP', tier, color);

    if (attacker) {
      if (loot.xp > 0) {
        progression.grantXp(attacker, loot.xp);
      }
      if (loot.modules > 0 || loot.parts > 0) {
        progression.grantResources(
          attacker,
          loot.modules,
          loot.parts,
          `${tierStats.displayName} (${loot.label})`
        );
      }
    }

    progression.emitCombatEvent({
      kind: 'METEORITE_DESTROYED',
      sessionId: attacker?.sessionId ?? '',
      x: deathX,
      y: deathY,
      radiusPx: tierStats.radiusPx,
      amount: loot.xp,
      colorHex: color === 'GREY' ? '#38bdf8' : '#f59e0b',
      label: loot.label,
      meteoriteColor: color,
    });

    state.meteorites.delete(meteorId);
    this.meteoriteMotion.delete(meteorId);

    // Fragmentar meteoritos grandes (BIG -> 2 SMALL) en el espacio exterior
    if (
      tierStats.splitIntoTier &&
      tierStats.splitCount > 0 &&
      state.meteorites.size + tierStats.splitCount <=
        METEORITE_SPAWN_LIMITS.STATION_COOP.maxCountWithSplits
    ) {
      const splitStats = METEORITE_TIER_STATS[tierStats.splitIntoTier];
      for (let i = 0; i < tierStats.splitCount; i += 1) {
        const spreadAngle =
          hitAngleRad + (i === 0 ? 1 : -1) * (0.7 + Math.random() * 0.55);
        const speed =
          splitStats.driftSpeedMinPx +
          Math.random() * (splitStats.driftSpeedMaxPx - splitStats.driftSpeedMinPx) +
          18;
        this.spawnMeteorite(state, tierStats.splitIntoTier, {
          x: deathX + Math.cos(spreadAngle) * (splitStats.radiusPx + 14),
          y: deathY + Math.sin(spreadAngle) * (splitStats.radiusPx + 14),
          color,
          vx: Math.cos(spreadAngle) * speed,
          vy: Math.sin(spreadAngle) * speed,
        });
      }
    }

    return true;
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
