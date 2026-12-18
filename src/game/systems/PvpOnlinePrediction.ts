import {
  PVP_AIM_TURN_LERP,
  PVP_ARENA_COVER_BLOCKS,
  PVP_ARENA_HEIGHT,
  PVP_ARENA_WIDTH,
  PVP_COMBAT_CONFIG,
  PVP_PLAYER_RADIUS,
  computePvpShipDerivedStats,
  type PvpTankAbilityKind,
  type PvpTankId,
  type PvpUpgradeTiers,
} from '../../../shared/config/PvpConfig';
import { clamp, clampCircleWithinRect } from '../../../shared/math/GeometryMath';
import {
  lerpAngleRad,
  normalizeAngleRad,
  shortestAngleDeltaRad,
  stepTankMovement,
} from '../../../shared/math/PlayerPhysicsMath';
import {
  resolveEntityAgainstSpaceBlocks,
  type SpaceBlockObstacle,
} from '../../../shared/math/SolidBlockPhysics';
import type { MovementStatsConfig } from '../../../shared/types/SimulationTypes';

export interface PvpPendingInputEntry {
  readonly seq: number;
  readonly moveX: number;
  readonly moveY: number;
  readonly aimAngle: number;
  readonly dtMs: number;
}

export interface PvpPredictedPose {
  x: number;
  y: number;
  vx: number;
  vy: number;
  hullRotation: number;
  aimAngle: number;
  dashBurstRemainingMs?: number;
  dashDirX?: number;
  dashDirY?: number;
}

export interface PvpServerShipAuthority {
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly hullRotation: number;
  readonly aimAngle: number;
  readonly alive: boolean;
  readonly lastProcessedInputSeq: number;
}

export interface PvpExtrapolatedProjectileVisual {
  x: number;
  y: number;
  vx: number;
  vy: number;
  lastSrvX: number;
  lastSrvY: number;
  lastSrvVx: number;
  lastSrvVy: number;
  stuck: boolean;
}

export interface PvpReconciliationMetrics {
  readonly errorPx: number;
  readonly snapped: boolean;
  readonly replayedInputs: number;
}

const MAX_PENDING_INPUTS = 48;
const HARD_SNAP_THRESHOLD_PX = 165;
const MICRO_JITTER_DEADZONE_PX = 2.5;
const LOCAL_SMOOTH_RATE = 14;
const REMOTE_SMOOTH_RATE = 19;
const REMOTE_VELOCITY_LEAD_SEC = 0.02;
const PROJECTILE_BLEND_RATE = 22;

export function triggerLocalDashBurstPrediction(
  pose: PvpPredictedPose,
  moveX: number,
  moveY: number,
  aimAngle: number
): void {
  const hasMove = Math.hypot(moveX, moveY) > 0.1;
  const dx = hasMove ? moveX : Math.cos(aimAngle);
  const dy = hasMove ? moveY : Math.sin(aimAngle);
  const mag = Math.hypot(dx, dy) || 1;
  pose.dashDirX = dx / mag;
  pose.dashDirY = dy / mag;
  pose.dashBurstRemainingMs = PVP_COMBAT_CONFIG.dashBurstDurationMs;
  pose.vx = pose.dashDirX * PVP_COMBAT_CONFIG.dashImpulseSpeed;
  pose.vy = pose.dashDirY * PVP_COMBAT_CONFIG.dashImpulseSpeed;
}

/**
 * Ejecuta un paso determinista de movimiento PvP exactamente con las mismas reglas
 * y colisiones contra bloques sólidos que `PvpMatchEngine`.
 */
export function stepPvpShipPhysicsLocal(
  pose: PvpPredictedPose,
  moveX: number,
  moveY: number,
  aimAngle: number,
  deltaMs: number,
  movement: MovementStatsConfig,
  extraObstacles?: readonly SpaceBlockObstacle[]
): void {
  const prevX = pose.x;
  const prevY = pose.y;
  let candidateX: number;
  let candidateY: number;
  let candidateVx: number;
  let candidateVy: number;
  let nextHullRotation = pose.hullRotation;

  if ((pose.dashBurstRemainingMs ?? 0) > 0) {
    const dtSec = deltaMs / 1000;
    const rem = pose.dashBurstRemainingMs ?? 0;
    const burstFrac = clamp(rem / PVP_COMBAT_CONFIG.dashBurstDurationMs, 0, 1);
    const burstSpeed =
      PVP_COMBAT_CONFIG.dashImpulseSpeed * (0.82 + 0.18 * burstFrac);
    const dirX = pose.dashDirX ?? Math.cos(aimAngle);
    const dirY = pose.dashDirY ?? Math.sin(aimAngle);
    candidateVx = dirX * burstSpeed;
    candidateVy = dirY * burstSpeed;
    candidateX = prevX + candidateVx * dtSec;
    candidateY = prevY + candidateVy * dtSec;
    nextHullRotation = normalizeAngleRad(
      pose.hullRotation +
        shortestAngleDeltaRad(pose.hullRotation, Math.atan2(dirY, dirX)) * 0.45
    );
    pose.dashBurstRemainingMs = Math.max(0, rem - deltaMs);
  } else {
    const stepped = stepTankMovement(
      {
        x: pose.x,
        y: pose.y,
        vx: pose.vx,
        vy: pose.vy,
        hullRotation: pose.hullRotation,
        aimAngle: pose.aimAngle,
      },
      { moveX, moveY, aimAngle },
      deltaMs,
      {
        movement,
        aimTurnLerp: PVP_AIM_TURN_LERP,
        hullRadius: PVP_PLAYER_RADIUS,
        worldWidth: PVP_ARENA_WIDTH,
        worldHeight: PVP_ARENA_HEIGHT,
      }
    );
    candidateX = stepped.x;
    candidateY = stepped.y;
    candidateVx = stepped.vx;
    candidateVy = stepped.vy;
    nextHullRotation = stepped.hullRotation;
  }

  let blockRes = resolveEntityAgainstSpaceBlocks(
    prevX,
    prevY,
    candidateX,
    candidateY,
    PVP_PLAYER_RADIUS,
    candidateVx,
    candidateVy,
    PVP_ARENA_COVER_BLOCKS,
    0,
    0
  );
  if (extraObstacles && extraObstacles.length > 0) {
    const meteorRes = resolveEntityAgainstSpaceBlocks(
      prevX,
      prevY,
      blockRes.x,
      blockRes.y,
      PVP_PLAYER_RADIUS,
      blockRes.vx,
      blockRes.vy,
      extraObstacles,
      0,
      0
    );
    if (meteorRes.collided) {
      blockRes = resolveEntityAgainstSpaceBlocks(
        meteorRes.x,
        meteorRes.y,
        meteorRes.x,
        meteorRes.y,
        PVP_PLAYER_RADIUS,
        meteorRes.vx,
        meteorRes.vy,
        PVP_ARENA_COVER_BLOCKS,
        0,
        0
      );
    }
  }
  const bounded = clampCircleWithinRect(
    blockRes.x,
    blockRes.y,
    PVP_PLAYER_RADIUS,
    PVP_ARENA_WIDTH,
    PVP_ARENA_HEIGHT,
    blockRes.vx,
    blockRes.vy
  );
  pose.x = bounded.x;
  pose.y = bounded.y;
  pose.vx = bounded.vx;
  pose.vy = bounded.vy;
  pose.hullRotation = nextHullRotation;
  pose.aimAngle = aimAngle;
}

/**
 * Resuelve las estadísticas reales de movimiento de una nave PvP según tanque, mejora
 * de movilidad y habilidad activa (`KINETIC_OVERDRIVE` / `KINETIC_IMPULSE`).
 */
export function resolvePvpPredictionMovement(
  activeTankId: PvpTankId,
  upgrades: PvpUpgradeTiers,
  activeAbilityKind?: PvpTankAbilityKind,
  abilityActiveRemainingMs = 0
): MovementStatsConfig {
  const derived = computePvpShipDerivedStats(activeTankId, upgrades);
  if (
    abilityActiveRemainingMs > 0 &&
    (activeAbilityKind === 'KINETIC_OVERDRIVE' ||
      activeAbilityKind === 'KINETIC_IMPULSE')
  ) {
    const mult = derived.abilitySpec.speedMultiplier ?? 1;
    return {
      maxSpeed: Math.round(derived.movement.maxSpeed * mult),
      acceleration: Math.round(derived.movement.acceleration * mult),
      drag: derived.movement.drag,
      hullTurnLerp: derived.movement.hullTurnLerp,
    };
  }
  return derived.movement;
}

/**
 * Registra un input pendiente enviado al servidor para reproducirlo tras recibir la
 * confirmación autoritativa (`lastProcessedInputSeq`).
 */
export function pushPvpPendingInput(
  queue: PvpPendingInputEntry[],
  entry: PvpPendingInputEntry
): void {
  queue.push(entry);
  if (queue.length > MAX_PENDING_INPUTS) {
    queue.splice(0, queue.length - MAX_PENDING_INPUTS);
  }
}

/**
 * Predicción local + reconciliación autoritativa sin tirones (rubber-banding) para PVP ONLINE.
 *
 * 1. Avanza la pose local con las estadísticas reales (`STRIKER`, `UPG_MOBILITY`, etc.).
 * 2. Descarta inputs ya confirmados por el servidor (`seq <= lastProcessedInputSeq`).
 * 3. Re-simula los inputs pendientes a partir del estado autoritativo del servidor.
 * 4. Ignora micro-jitter (< 2.5 px), corrige suavemente errores moderados y hace snap
 *    solo ante teletransportes reales (reaparición, pausa de ronda o pérdida grave > 145 px).
 */
export function predictAndReconcileLocalPvpShip(
  localPose: PvpPredictedPose,
  serverAuth: PvpServerShipAuthority,
  pendingInputs: PvpPendingInputEntry[],
  currentMoveX: number,
  currentMoveY: number,
  currentAimAngle: number,
  deltaMs: number,
  movement: MovementStatsConfig,
  isInGame: boolean,
  extraObstacles?: readonly SpaceBlockObstacle[]
): PvpReconciliationMetrics {
  // Descartar inputs ya procesados por el servidor
  let dropCount = 0;
  while (
    dropCount < pendingInputs.length &&
    pendingInputs[dropCount].seq <= serverAuth.lastProcessedInputSeq
  ) {
    dropCount += 1;
  }
  if (dropCount > 0) {
    pendingInputs.splice(0, dropCount);
  }

  if (!isInGame || !serverAuth.alive) {
    pendingInputs.length = 0;
    const dist = Math.hypot(
      serverAuth.x - localPose.x,
      serverAuth.y - localPose.y
    );
    if (dist > 180 || !serverAuth.alive) {
      localPose.x = serverAuth.x;
      localPose.y = serverAuth.y;
      localPose.vx = serverAuth.vx;
      localPose.vy = serverAuth.vy;
      localPose.hullRotation = serverAuth.hullRotation;
      localPose.aimAngle = currentAimAngle;
      return { errorPx: dist, snapped: true, replayedInputs: 0 };
    }
    const alpha = 1 - Math.exp(-REMOTE_SMOOTH_RATE * (deltaMs / 1000));
    localPose.x += (serverAuth.x - localPose.x) * alpha;
    localPose.y += (serverAuth.y - localPose.y) * alpha;
    localPose.vx = serverAuth.vx;
    localPose.vy = serverAuth.vy;
    localPose.hullRotation = lerpAngleRad(
      localPose.hullRotation,
      serverAuth.hullRotation,
      alpha
    );
    localPose.aimAngle = currentAimAngle;
    return { errorPx: dist, snapped: false, replayedInputs: 0 };
  }

  // Paso 1: Predicción inmediata del frame actual (cero latencia percibida)
  stepPvpShipPhysicsLocal(
    localPose,
    currentMoveX,
    currentMoveY,
    currentAimAngle,
    deltaMs,
    movement,
    extraObstacles
  );

  // Paso 2: Calcular pose autoritativa esperada reproduciendo inputs aún no confirmados
  const authReplay: PvpPredictedPose = {
    x: serverAuth.x,
    y: serverAuth.y,
    vx: serverAuth.vx,
    vy: serverAuth.vy,
    hullRotation: serverAuth.hullRotation,
    aimAngle: serverAuth.aimAngle,
  };
  const replayedInputs = pendingInputs.length;
  for (let i = 0; i < replayedInputs; i += 1) {
    const inp = pendingInputs[i];
    stepPvpShipPhysicsLocal(
      authReplay,
      inp.moveX,
      inp.moveY,
      inp.aimAngle,
      inp.dtMs,
      movement,
      extraObstacles
    );
  }

  // Paso 3: Comparar pose predicha vs pose autoritativa reproducida
  const errX = authReplay.x - localPose.x;
  const errY = authReplay.y - localPose.y;
  const errorPx = Math.hypot(errX, errY);

  if (errorPx > HARD_SNAP_THRESHOLD_PX) {
    localPose.x = authReplay.x;
    localPose.y = authReplay.y;
    localPose.vx = authReplay.vx;
    localPose.vy = authReplay.vy;
    localPose.hullRotation = authReplay.hullRotation;
    return { errorPx, snapped: true, replayedInputs };
  }

  if (errorPx > MICRO_JITTER_DEADZONE_PX) {
    const dtSec = Math.max(0.001, deltaMs / 1000);
    const alpha = 1 - Math.exp(-LOCAL_SMOOTH_RATE * dtSec);
    const prevX = localPose.x;
    const prevY = localPose.y;
    const targetX = localPose.x + errX * alpha;
    const targetY = localPose.y + errY * alpha;
    const targetVx = localPose.vx + (authReplay.vx - localPose.vx) * alpha;
    const targetVy = localPose.vy + (authReplay.vy - localPose.vy) * alpha;

    const blockRes = resolveEntityAgainstSpaceBlocks(
      prevX,
      prevY,
      targetX,
      targetY,
      PVP_PLAYER_RADIUS,
      targetVx,
      targetVy,
      PVP_ARENA_COVER_BLOCKS,
      0,
      0
    );
    const bounded = clampCircleWithinRect(
      blockRes.x,
      blockRes.y,
      PVP_PLAYER_RADIUS,
      PVP_ARENA_WIDTH,
      PVP_ARENA_HEIGHT,
      blockRes.vx,
      blockRes.vy
    );
    localPose.x = bounded.x;
    localPose.y = bounded.y;
    localPose.vx = bounded.vx;
    localPose.vy = bounded.vy;
  }

  return { errorPx, snapped: false, replayedInputs };
}

/**
 * Interpolación fluida asistida por velocidad para la nave rival en PVP ONLINE.
 * Evita saltos a 20 Hz y previene atravesar bloques durante el suavizado.
 */
export function smoothRemotePvpShip(
  remotePose: PvpPredictedPose,
  serverAuth: PvpServerShipAuthority,
  deltaMs: number
): void {
  const dist = Math.hypot(
    serverAuth.x - remotePose.x,
    serverAuth.y - remotePose.y
  );
  if (dist > 220 || !serverAuth.alive) {
    remotePose.x = serverAuth.x;
    remotePose.y = serverAuth.y;
    remotePose.vx = serverAuth.vx;
    remotePose.vy = serverAuth.vy;
    remotePose.hullRotation = serverAuth.hullRotation;
    remotePose.aimAngle = serverAuth.aimAngle;
    return;
  }

  const dtSec = Math.max(0.001, deltaMs / 1000);
  const alpha = 1 - Math.exp(-REMOTE_SMOOTH_RATE * dtSec);

  // Pequeña anticipación acotada por velocidad para compensar el intervalo de patch (50 ms)
  const leadRawX = serverAuth.x + serverAuth.vx * REMOTE_VELOCITY_LEAD_SEC;
  const leadRawY = serverAuth.y + serverAuth.vy * REMOTE_VELOCITY_LEAD_SEC;
  const leadSafe = resolveEntityAgainstSpaceBlocks(
    serverAuth.x,
    serverAuth.y,
    leadRawX,
    leadRawY,
    PVP_PLAYER_RADIUS,
    serverAuth.vx,
    serverAuth.vy,
    PVP_ARENA_COVER_BLOCKS,
    0,
    0
  );
  const leadBounded = clampCircleWithinRect(
    leadSafe.x,
    leadSafe.y,
    PVP_PLAYER_RADIUS,
    PVP_ARENA_WIDTH,
    PVP_ARENA_HEIGHT,
    leadSafe.vx,
    leadSafe.vy
  );

  remotePose.x += (leadBounded.x - remotePose.x) * alpha;
  remotePose.y += (leadBounded.y - remotePose.y) * alpha;
  remotePose.vx = serverAuth.vx;
  remotePose.vy = serverAuth.vy;
  remotePose.hullRotation = lerpAngleRad(
    remotePose.hullRotation,
    serverAuth.hullRotation,
    Math.min(1, alpha * 1.15)
  );
  remotePose.aimAngle = lerpAngleRad(
    remotePose.aimAngle,
    serverAuth.aimAngle,
    Math.min(1, alpha * 1.3)
  );
}

/**
 * Extrapolación suave de proyectiles online entre patches del servidor (20 Hz -> 60/120 FPS).
 * Detecta rebotes/parries (cambio de dirección) o adhesión sticky para hacer snap inmediato.
 */
export function stepOnlineProjectileVisual(
  visual: PvpExtrapolatedProjectileVisual,
  srvX: number,
  srvY: number,
  srvVx: number,
  srvVy: number,
  stuck: boolean,
  deltaMs: number
): void {
  if (stuck) {
    visual.x = srvX;
    visual.y = srvY;
    visual.vx = 0;
    visual.vy = 0;
    visual.lastSrvX = srvX;
    visual.lastSrvY = srvY;
    visual.lastSrvVx = 0;
    visual.lastSrvVy = 0;
    visual.stuck = true;
    return;
  }

  const dtSec = Math.max(0.001, deltaMs / 1000);
  const velocityChanged =
    Math.abs(srvVx - visual.lastSrvVx) > 25 ||
    Math.abs(srvVy - visual.lastSrvVy) > 25;
  const serverPatched =
    Math.abs(srvX - visual.lastSrvX) > 0.01 ||
    Math.abs(srvY - visual.lastSrvY) > 0.01;

  if (velocityChanged) {
    // Rebote o desvío de parry: sincronizar inmediatamente la nueva trayectoria
    visual.x = srvX;
    visual.y = srvY;
    visual.vx = srvVx;
    visual.vy = srvVy;
    visual.lastSrvX = srvX;
    visual.lastSrvY = srvY;
    visual.lastSrvVx = srvVx;
    visual.lastSrvVy = srvVy;
    visual.stuck = false;
    return;
  }

  // Avanzar suavemente cada frame a 60/120 FPS usando la velocidad autoritativa
  visual.vx = srvVx;
  visual.vy = srvVy;
  visual.x += visual.vx * dtSec;
  visual.y += visual.vy * dtSec;

  if (serverPatched) {
    visual.lastSrvX = srvX;
    visual.lastSrvY = srvY;
    visual.lastSrvVx = srvVx;
    visual.lastSrvVy = srvVy;
  }

  const errDist = Math.hypot(srvX - visual.x, srvY - visual.y);
  if (errDist > 115) {
    visual.x = srvX;
    visual.y = srvY;
  } else if (serverPatched && errDist > 3) {
    const blend = 1 - Math.exp(-PROJECTILE_BLEND_RATE * dtSec);
    visual.x += (srvX - visual.x) * blend;
    visual.y += (srvY - visual.y) * blend;
  }
  visual.stuck = false;
}
