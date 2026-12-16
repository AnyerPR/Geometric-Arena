import {
  PILOT_MOVEMENT_COMBAT_CONFIG,
  PILOT_RADIUS_PX,
  PILOT_WALK_SPEED_PX_PER_SEC,
  type AxisAlignedRect,
} from '../config/SpaceStationConfig';
import { type PlayerControlMode } from '../protocol/GameProtocol';
import {
  lerpAngleRad,
  normalizeAngleRad,
  stepTankMovement,
  type TankKinematicsState,
  type TankPhysicsWorldParams,
} from './PlayerPhysicsMath';
import {
  resolveEntityAgainstSpaceBlocks,
  type SpaceBlockObstacle,
} from './SolidBlockPhysics';
import {
  isPointInsideStationHull,
  resolvePilotStationCollisions,
  resolveShipStationCollisions,
} from './StationCollisionMath';

export interface OnlineKineticBurstSnapshot {
  readonly dirX: number;
  readonly dirY: number;
  readonly speedPxPerSec: number;
}

export interface OnlinePendingInput {
  readonly seq: number;
  readonly mode: PlayerControlMode;
  readonly moveX: number;
  readonly moveY: number;
  readonly aimAngle: number;
  /** Tiempo real transcurrido cubierto por este paquete de entrada (ms). */
  readonly dtMs: number;
  /** Ráfaga de Impulso Cinético activa específicamente durante esta entrada (o null). */
  readonly kineticBurst: OnlineKineticBurstSnapshot | null;
}

export interface OnlinePilotPredictionFlags {
  readonly pilotIncapacitated: boolean;
  readonly pilotDodgeRemainingMs: number;
  readonly pilotIsBlocking: boolean;
  readonly pilotAttackCooldownRemainingMs: number;
}

export interface OnlineSolidCollisionContext {
  readonly worldWidth: number;
  readonly worldHeight: number;
  readonly stationLayoutActive: boolean;
  readonly hangarShieldLocked: boolean;
  readonly openDoorIds: ReadonlySet<string>;
  readonly openBreachPassages?: readonly AxisAlignedRect[];
  readonly spaceBlocks: readonly SpaceBlockObstacle[];
}

export interface OnlineReconcileServerState {
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly hullRotation: number;
  readonly aimAngle: number;
  readonly lastProcessedSeq: number;
  readonly controlMode: PlayerControlMode;
}

export interface OnlineReconcileResult {
  readonly predicted: TankKinematicsState;
  readonly cachedAuthoritativeTarget: TankKinematicsState;
  readonly blendingActive: boolean;
  readonly snapped: boolean;
  readonly clampedBySolid: boolean;
}

function clampNum(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Garantiza de forma incondicional que el segmento [prev -> target] jamás termine
 * dentro de bloques sólidos interiores de estación ni dentro de bloques espaciales
 * (cuadrados, triángulos, pentágonos) ni fuera de los límites del mundo.
 */
export function clampOnlinePositionAgainstSolids(
  prevX: number,
  prevY: number,
  targetX: number,
  targetY: number,
  vx: number,
  vy: number,
  mode: PlayerControlMode,
  hullRadius: number,
  ctx: OnlineSolidCollisionContext
): {
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly collided: boolean;
} {
  let finalX = targetX;
  let finalY = targetY;
  let finalVx = vx;
  let finalVy = vy;
  let collided = false;

  const entityRadius = mode === 'PILOT' ? PILOT_RADIUS_PX : hullRadius;

  if (ctx.stationLayoutActive) {
    if (mode === 'PILOT') {
      const col = resolvePilotStationCollisions(
        prevX,
        prevY,
        finalX,
        finalY,
        PILOT_RADIUS_PX,
        ctx.openDoorIds,
        finalVx,
        finalVy,
        ctx.openBreachPassages
      );
      if (col.collided) collided = true;
      finalX = col.x;
      finalY = col.y;
      finalVx = col.vx;
      finalVy = col.vy;
    } else {
      const col = resolveShipStationCollisions(
        prevX,
        prevY,
        finalX,
        finalY,
        hullRadius,
        finalVx,
        finalVy,
        { hangarShieldLocked: ctx.hangarShieldLocked }
      );
      if (col.collided) collided = true;
      finalX = col.x;
      finalY = col.y;
      finalVx = col.vx;
      finalVy = col.vy;
    }
  }

  // Bloques sólidos del espacio (cuadrados, triángulos, pentágonos):
  // siempre activos en espacio exterior (Aegis-Hex) y en todo el mapa en Arena Clásica/PVP.
  if (
    ctx.spaceBlocks.length > 0 &&
    (!ctx.stationLayoutActive || !isPointInsideStationHull(finalX, finalY))
  ) {
    const blockRes = resolveEntityAgainstSpaceBlocks(
      prevX,
      prevY,
      finalX,
      finalY,
      entityRadius,
      finalVx,
      finalVy,
      ctx.spaceBlocks,
      0,
      0
    );
    if (blockRes.collided) {
      collided = true;
      finalX = blockRes.x;
      finalY = blockRes.y;
      finalVx = blockRes.vx;
      finalVy = blockRes.vy;
    }
  }

  return {
    x: clampNum(finalX, entityRadius, ctx.worldWidth - entityRadius),
    y: clampNum(finalY, entityRadius, ctx.worldHeight - entityRadius),
    vx: finalVx,
    vy: finalVy,
    collided,
  };
}

/**
 * Avanza un paso de predicción local ONLINE (SHIP o PILOT) replicando el orden físico exacto
 * de `ServerPlayerSimulation.stepPlayer` (incluyendo sub-stepping en Impulso Cinético).
 */
export function stepOnlinePredictedKinematics(
  state: TankKinematicsState,
  input: {
    readonly moveX: number;
    readonly moveY: number;
    readonly aimAngle: number;
  },
  dtMs: number,
  physicsParams: TankPhysicsWorldParams,
  mode: PlayerControlMode,
  ctx: OnlineSolidCollisionContext,
  kineticBurst: OnlineKineticBurstSnapshot | null,
  pilotFlags?: OnlinePilotPredictionFlags
): TankKinematicsState {
  if (ctx.stationLayoutActive && mode === 'PILOT') {
    const dtSec = Math.max(0, dtMs / 1000);
    const nextAim = lerpAngleRad(
      state.aimAngle,
      input.aimAngle,
      Math.min(1, 0.35 * (dtMs / 16.67))
    );

    if (pilotFlags?.pilotIncapacitated) {
      return {
        x: state.x,
        y: state.y,
        vx: 0,
        vy: 0,
        hullRotation: nextAim,
        aimAngle: nextAim,
      };
    }

    if (pilotFlags && pilotFlags.pilotDodgeRemainingMs > 0) {
      const targetX = state.x + state.vx * dtSec;
      const targetY = state.y + state.vy * dtSec;
      const clamped = clampOnlinePositionAgainstSolids(
        state.x,
        state.y,
        targetX,
        targetY,
        state.vx,
        state.vy,
        'PILOT',
        PILOT_RADIUS_PX,
        ctx
      );
      return {
        x: clamped.x,
        y: clamped.y,
        vx: clamped.vx,
        vy: clamped.vy,
        hullRotation: nextAim,
        aimAngle: nextAim,
      };
    }

    const rawMag = Math.hypot(input.moveX, input.moveY);
    const dirX = rawMag > 1 ? input.moveX / rawMag : input.moveX;
    const dirY = rawMag > 1 ? input.moveY / rawMag : input.moveY;

    let speedMult = 1;
    if (pilotFlags?.pilotIsBlocking) {
      speedMult *= PILOT_MOVEMENT_COMBAT_CONFIG.blockingMoveSpeedMultiplier;
    }
    if (pilotFlags && pilotFlags.pilotAttackCooldownRemainingMs > 90) {
      speedMult *= PILOT_MOVEMENT_COMBAT_CONFIG.attackingMoveSpeedMultiplier;
    }

    const maxSpeed = PILOT_WALK_SPEED_PX_PER_SEC * speedMult;
    const targetVx = dirX * maxSpeed;
    const targetVy = dirY * maxSpeed;
    const rate =
      rawMag > 0.05
        ? PILOT_MOVEMENT_COMBAT_CONFIG.accelerationPxPerSec2
        : PILOT_MOVEMENT_COMBAT_CONFIG.decelerationPxPerSec2;
    const maxDeltaV = rate * dtSec;

    const dvx = targetVx - state.vx;
    const dvy = targetVy - state.vy;
    const dvMag = Math.hypot(dvx, dvy);
    const nextVx =
      dvMag <= maxDeltaV || dvMag === 0
        ? targetVx
        : state.vx + (dvx / dvMag) * maxDeltaV;
    const nextVy =
      dvMag <= maxDeltaV || dvMag === 0
        ? targetVy
        : state.vy + (dvy / dvMag) * maxDeltaV;

    const targetX = state.x + nextVx * dtSec;
    const targetY = state.y + nextVy * dtSec;
    const clamped = clampOnlinePositionAgainstSolids(
      state.x,
      state.y,
      targetX,
      targetY,
      nextVx,
      nextVy,
      'PILOT',
      PILOT_RADIUS_PX,
      ctx
    );
    return {
      x: clamped.x,
      y: clamped.y,
      vx: clamped.vx,
      vy: clamped.vy,
      hullRotation: nextAim,
      aimAngle: nextAim,
    };
  }

  // Modo NAVE (SHIP) — también cubre PILOT fuera de estación en modo clásico/PVP
  const stepped = stepTankMovement(state, input, dtMs, physicsParams);

  // Impulso Cinético con sub-stepping y propagación de velocidad cancelada (1:1 con ServerPlayerSimulation)
  if (kineticBurst && mode === 'SHIP') {
    const dtSec = Math.max(0, Math.min(dtMs, 150)) / 1000;
    const burstVx = kineticBurst.dirX * kineticBurst.speedPxPerSec;
    const burstVy = kineticBurst.dirY * kineticBurst.speedPxPerSec;
    const minBound = physicsParams.hullRadius + 10;
    const totalDist = Math.hypot(burstVx * dtSec, burstVy * dtSec);
    const maxSubStep = Math.max(8, physicsParams.hullRadius * 0.45);
    const subSteps = Math.max(1, Math.ceil(totalDist / maxSubStep));
    const subDtSec = dtSec / subSteps;

    let curX = state.x;
    let curY = state.y;
    let curVx = burstVx;
    let curVy = burstVy;

    for (let s = 0; s < subSteps; s += 1) {
      const nextX = clampNum(
        curX + curVx * subDtSec,
        minBound,
        ctx.worldWidth - minBound
      );
      const nextY = clampNum(
        curY + curVy * subDtSec,
        minBound,
        ctx.worldHeight - minBound
      );
      const clamped = clampOnlinePositionAgainstSolids(
        curX,
        curY,
        nextX,
        nextY,
        curVx,
        curVy,
        'SHIP',
        physicsParams.hullRadius,
        ctx
      );
      curX = clamped.x;
      curY = clamped.y;
      curVx = clamped.vx;
      curVy = clamped.vy;
    }

    return {
      ...stepped,
      x: clampNum(curX, minBound, ctx.worldWidth - minBound),
      y: clampNum(curY, minBound, ctx.worldHeight - minBound),
      vx: curVx,
      vy: curVy,
      hullRotation: normalizeAngleRad(stepped.hullRotation),
      aimAngle: normalizeAngleRad(stepped.aimAngle),
    };
  }

  const clamped = clampOnlinePositionAgainstSolids(
    state.x,
    state.y,
    stepped.x,
    stepped.y,
    stepped.vx,
    stepped.vy,
    mode,
    physicsParams.hullRadius,
    ctx
  );
  return {
    ...stepped,
    x: clamped.x,
    y: clamped.y,
    vx: clamped.vx,
    vy: clamped.vy,
  };
}

/**
 * Reconcilia `currentPredicted` contra el estado autoritativo del servidor + `pendingInputs`
 * garantizando 3 invariantes críticos exclusivos de ONLINE:
 *  1. `authoritativeTarget` se resuelve siempre contra bloques sólidos (incluso sin inputs pendientes).
 *  2. En frames entre parches Colyseus, `cachedAuthoritativeTarget` avanza con la entrada actual
 *     en lugar de quedar congelado en el pasado arrastrando la nave hacia atrás.
 *  3. El resultado del blend o snap pasa SIEMPRE por `clampOnlinePositionAgainstSolids` en barrido
 *     continuo desde la posición previa, impidiendo que la reconciliación corte a través de un bloque
 *     o vuelva a incrustar la nave dentro de uno.
 */
export function reconcileOnlinePredictionState(params: {
  readonly currentPredicted: TankKinematicsState;
  readonly serverState: OnlineReconcileServerState;
  readonly pendingInputs: OnlinePendingInput[];
  readonly hasNewServerState: boolean;
  readonly cachedAuthoritativeTarget: TankKinematicsState | null;
  readonly currentFrameInput: {
    readonly moveX: number;
    readonly moveY: number;
    readonly aimAngle: number;
  };
  readonly currentFrameKineticBurst: OnlineKineticBurstSnapshot | null;
  readonly frameDtMs: number;
  readonly physicsParams: TankPhysicsWorldParams;
  readonly ctx: OnlineSolidCollisionContext;
  readonly pilotFlags?: OnlinePilotPredictionFlags;
}): OnlineReconcileResult {
  const {
    currentPredicted,
    serverState,
    pendingInputs,
    hasNewServerState,
    currentFrameInput,
    currentFrameKineticBurst,
    frameDtMs,
    physicsParams,
    ctx,
    pilotFlags,
  } = params;

  const dtSec = Math.max(0, frameDtMs / 1000);
  let authoritativeTarget: TankKinematicsState;

  if (hasNewServerState || !params.cachedAuthoritativeTarget) {
    while (
      pendingInputs.length > 0 &&
      pendingInputs[0].seq <= serverState.lastProcessedSeq
    ) {
      pendingInputs.shift();
    }

    // Punto base autoritativo del servidor, protegido también contra bloques sólidos vivos
    const baseClamped = clampOnlinePositionAgainstSolids(
      serverState.x,
      serverState.y,
      serverState.x,
      serverState.y,
      serverState.vx,
      serverState.vy,
      serverState.controlMode,
      physicsParams.hullRadius,
      ctx
    );

    authoritativeTarget = {
      x: baseClamped.x,
      y: baseClamped.y,
      vx: baseClamped.vx,
      vy: baseClamped.vy,
      hullRotation: serverState.hullRotation,
      aimAngle: serverState.aimAngle,
    };

    for (let i = 0; i < pendingInputs.length; i += 1) {
      const pending = pendingInputs[i];
      if (pending.mode !== serverState.controlMode) {
        continue;
      }
      authoritativeTarget = stepOnlinePredictedKinematics(
        authoritativeTarget,
        {
          moveX: pending.moveX,
          moveY: pending.moveY,
          aimAngle: pending.aimAngle,
        },
        pending.dtMs,
        physicsParams,
        serverState.controlMode,
        ctx,
        pending.kineticBurst,
        pilotFlags
      );
    }
  } else {
    // Entre parches del servidor (20 Hz), avanzar el objetivo en paralelo con la entrada del frame
    // para que la mezcla jamás arrastre la nave hacia una coordenada congelada del pasado.
    authoritativeTarget = stepOnlinePredictedKinematics(
      params.cachedAuthoritativeTarget,
      currentFrameInput,
      frameDtMs,
      physicsParams,
      serverState.controlMode,
      ctx,
      currentFrameKineticBurst,
      pilotFlags
    );
  }

  const dx = authoritativeTarget.x - currentPredicted.x;
  const dy = authoritativeTarget.y - currentPredicted.y;
  const errorDist = Math.hypot(dx, dy);
  const snapThreshold = serverState.controlMode === 'PILOT' ? 96 : 180;

  let candidateX = currentPredicted.x;
  let candidateY = currentPredicted.y;
  let candidateVx = currentPredicted.vx;
  let candidateVy = currentPredicted.vy;
  let blendingActive = false;
  let snapped = false;

  if (errorDist > snapThreshold) {
    candidateX = authoritativeTarget.x;
    candidateY = authoritativeTarget.y;
    candidateVx = authoritativeTarget.vx;
    candidateVy = authoritativeTarget.vy;
    snapped = true;
    blendingActive = false;
  } else if (errorDist > 2.5) {
    const blend = 1 - Math.exp(-14 * dtSec);
    candidateX = currentPredicted.x + dx * blend;
    candidateY = currentPredicted.y + dy * blend;
    candidateVx =
      currentPredicted.vx + (authoritativeTarget.vx - currentPredicted.vx) * blend * 0.6;
    candidateVy =
      currentPredicted.vy + (authoritativeTarget.vy - currentPredicted.vy) * blend * 0.6;
    blendingActive = true;
  }

  // Barrera final incondicional: ni el blend ni el snap pueden atravesar ni quedar dentro de un bloque
  const finalClamped = clampOnlinePositionAgainstSolids(
    snapped ? authoritativeTarget.x : currentPredicted.x,
    snapped ? authoritativeTarget.y : currentPredicted.y,
    candidateX,
    candidateY,
    candidateVx,
    candidateVy,
    serverState.controlMode,
    physicsParams.hullRadius,
    ctx
  );

  return {
    predicted: {
      ...currentPredicted,
      x: finalClamped.x,
      y: finalClamped.y,
      vx: finalClamped.vx,
      vy: finalClamped.vy,
    },
    cachedAuthoritativeTarget: authoritativeTarget,
    blendingActive: finalClamped.collided ? false : blendingActive,
    snapped,
    clampedBySolid: finalClamped.collided,
  };
}

/**
 * Sincronización visual responsiva de bloques espaciales en ONLINE.
 * Evita que el sprite de un bloque empujado por el servidor quede retrasado bajo el casco de la nave:
 *  - Interpola rápidamente hacia `serverX/serverY` (`exp(-28 * dtSec)`).
 *  - Si la posición visual interpolada solapa con el jugador local mientras `serverX/serverY` ya está
 *    separada (empuje reciente), adelanta inmediatamente la visual a `serverX/serverY` (0 solapamiento visual).
 */
export function resolveOnlinePolygonVisualSync(params: {
  readonly currentVisualX: number;
  readonly currentVisualY: number;
  readonly serverX: number;
  readonly serverY: number;
  readonly polyRadius: number;
  readonly dtSec: number;
  readonly localEntityX?: number;
  readonly localEntityY?: number;
  readonly localEntityRadius?: number;
}): { readonly x: number; readonly y: number; readonly snappedToAvoidVisualOverlap: boolean } {
  const alpha = 1 - Math.exp(-28 * Math.max(0, params.dtSec));
  const nextX = params.currentVisualX + (params.serverX - params.currentVisualX) * alpha;
  const nextY = params.currentVisualY + (params.serverY - params.currentVisualY) * alpha;

  if (
    params.localEntityX !== undefined &&
    params.localEntityY !== undefined &&
    params.localEntityRadius !== undefined
  ) {
    const minDist = params.polyRadius + params.localEntityRadius - 0.5;
    const minDistSq = minDist * minDist;
    const visDx = nextX - params.localEntityX;
    const visDy = nextY - params.localEntityY;
    const srvDx = params.serverX - params.localEntityX;
    const srvDy = params.serverY - params.localEntityY;

    if (
      visDx * visDx + visDy * visDy < minDistSq &&
      srvDx * srvDx + srvDy * srvDy >= visDx * visDx + visDy * visDy
    ) {
      return {
        x: params.serverX,
        y: params.serverY,
        snappedToAvoidVisualOverlap: true,
      };
    }
  }

  return {
    x: nextX,
    y: nextY,
    snappedToAvoidVisualOverlap: false,
  };
}
