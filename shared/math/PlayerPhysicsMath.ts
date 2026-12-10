import { MovementStatsConfig } from '../types/SimulationTypes';
import {
  clamp,
  clampCircleWithinRect,
  clampDeltaMs,
  clampVectorMagnitude,
  rotateTo,
} from './GeometryMath';
import { computeMovementIntent } from './SimulationMath';

export interface TankKinematicsState {
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly hullRotation: number;
  readonly aimAngle: number;
}

export interface TankMotionInput {
  readonly moveX: number;
  readonly moveY: number;
  readonly aimAngle: number;
}

export interface TankPhysicsWorldParams {
  readonly movement: MovementStatsConfig;
  readonly aimTurnLerp: number;
  readonly hullRadius: number;
  readonly worldWidth: number;
  readonly worldHeight: number;
}

const REFERENCE_FRAME_MS = 1000 / 60;

/**
 * Normaliza un ángulo en radianes al rango (-PI, PI].
 */
export function normalizeAngleRad(angleRad: number): number {
  if (!Number.isFinite(angleRad)) return 0;
  let wrapped = angleRad % (Math.PI * 2);
  if (wrapped > Math.PI) wrapped -= Math.PI * 2;
  if (wrapped <= -Math.PI) wrapped += Math.PI * 2;
  return wrapped;
}

/**
 * Calcula la diferencia angular con signo más corta entre fromAngle y toAngle en (-PI, PI].
 */
export function shortestAngleDeltaRad(
  fromAngle: number,
  toAngle: number
): number {
  return normalizeAngleRad(toAngle - fromAngle);
}

/**
 * Interpola suavemente un ángulo siguiendo siempre el arco más corto.
 */
export function lerpAngleRad(
  currentAngle: number,
  targetAngle: number,
  alpha: number
): number {
  const t = clamp(alpha, 0, 1);
  const diff = normalizeAngleRad(targetAngle - currentAngle);
  return normalizeAngleRad(currentAngle + diff * t);
}

/**
 * Paso puro de integración física 2D de un tanque (100% libre de Phaser).
 * Compartido entre el servidor autoritativo (Colyseus ArenaRoom) y la predicción
 * local del cliente (OnlineArenaScene) para mantener paridad exacta de sensación.
 */
export function stepTankMovement(
  state: TankKinematicsState,
  input: TankMotionInput,
  deltaMs: number,
  params: TankPhysicsWorldParams
): TankKinematicsState {
  const safeDeltaMs = clampDeltaMs(deltaMs, 100);
  if (safeDeltaMs <= 0) {
    return state;
  }

  const dtSec = safeDeltaMs / 1000;
  const frameScale = safeDeltaMs / REFERENCE_FRAME_MS;

  const moveX = Number.isFinite(input.moveX) ? clamp(input.moveX, -1, 1) : 0;
  const moveY = Number.isFinite(input.moveY) ? clamp(input.moveY, -1, 1) : 0;
  const targetAim = Number.isFinite(input.aimAngle)
    ? normalizeAngleRad(input.aimAngle)
    : state.aimAngle;

  const intent = computeMovementIntent(
    moveX,
    moveY,
    params.movement.maxSpeed,
    params.movement.acceleration
  );

  let nextVx = state.vx;
  let nextVy = state.vy;
  let nextHullRotation = state.hullRotation;

  if (intent.active) {
    nextVx += intent.accelX * dtSec;
    nextVy += intent.accelY * dtSec;

    const clampedVel = clampVectorMagnitude(
      nextVx,
      nextVy,
      intent.targetMaxSpeed
    );
    nextVx = clampedVel.x;
    nextVy = clampedVel.y;

    if (intent.targetHullAngle !== null) {
      nextHullRotation = normalizeAngleRad(
        rotateTo(
          state.hullRotation,
          intent.targetHullAngle,
          params.movement.hullTurnLerp * frameScale
        )
      );
    }
  } else {
    // Desaceleración lineal equivalente al drag de Arcade Physics
    const speed = Math.hypot(nextVx, nextVy);
    if (speed > 0.001) {
      const decel = params.movement.drag * dtSec;
      const nextSpeed = Math.max(0, speed - decel);
      const scale = nextSpeed / speed;
      nextVx *= scale;
      nextVy *= scale;
    } else {
      nextVx = 0;
      nextVy = 0;
    }
  }

  const rawX = state.x + nextVx * dtSec;
  const rawY = state.y + nextVy * dtSec;

  const bounds = clampCircleWithinRect(
    rawX,
    rawY,
    params.hullRadius,
    params.worldWidth,
    params.worldHeight,
    nextVx,
    nextVy
  );

  const nextAimAngle = normalizeAngleRad(
    rotateTo(state.aimAngle, targetAim, params.aimTurnLerp * frameScale)
  );

  return {
    x: bounds.x,
    y: bounds.y,
    vx: bounds.vx,
    vy: bounds.vy,
    hullRotation: nextHullRotation,
    aimAngle: nextAimAngle,
  };
}
