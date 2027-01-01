/**
 * GEOMETRIC ARENA: FRONTIER — Pure FPS-Independent Ship Kinematics & Smooth Camera Damping
 *
 * Replaces dual-physics Arcade + manual position overrides in Frontier Offline with a single,
 * deterministic, sub-stepped 2D ship integrator:
 * - Immediate control response on first frame of input.
 * - Smooth acceleration, balanced configurable space inertia/drag, and exact speed cap.
 * - Delta-normalized exponential angular rotation (identical turn feel at 30/60/120/144 FPS).
 * - Continuous 2D solid collision resolution with smooth tangential wall sliding (zero tunneling).
 * - Smooth, vibration-free post-physics camera follow damping.
 */

import { PLAYER_BASE_CONFIG } from '../../shared/config/PlayerConfig';
import {
  FRONTIER_PHYSICS_CONFIG,
  type CircleMovementCollisionResult,
  type FrontierSolidCollider,
  resolveCircleMovementCollisions,
} from './FrontierCollisionPhysics';

export interface FrontierShipMotionConfig {
  readonly maxSpeedPxPerSec: number;
  readonly accelerationPxPerSec2: number;
  readonly dragDecelPxPerSec2: number;
  readonly hullTurnRateRadPerSec: number;
  readonly aimTurnRateRadPerSec: number;
  readonly fixedSubstepSec: number;
  readonly maxDeltaSec: number;
  readonly collisionRadiusPx: number;
}

export const FRONTIER_SHIP_MOTION_CONFIG: FrontierShipMotionConfig = Object.freeze({
  /** Preserves existing Frontier Offline ship speed envelope (340 * 1.15 = 391 px/s). */
  maxSpeedPxPerSec: PLAYER_BASE_CONFIG.movement.maxSpeed * 1.15,
  /** Crisp, responsive thrust acceleration (1650 * 1.1 = 1815 px/s²). */
  accelerationPxPerSec2: PLAYER_BASE_CONFIG.movement.acceleration * 1.1,
  /** Smooth balanced inertia / deceleration when coasting (1200 px/s²). */
  dragDecelPxPerSec2: PLAYER_BASE_CONFIG.movement.drag,
  /** Equivalent to ~0.14 per 60Hz frame, now 100% FPS-independent via exponential damping. */
  hullTurnRateRadPerSec: 9.6,
  /** Equivalent to ~0.35 per 60Hz frame, now 100% FPS-independent via exponential damping. */
  aimTurnRateRadPerSec: 24.0,
  /** Maximum integration substep (60 Hz = 16.6667 ms) so 30/60/120 FPS trajectories stay consistent. */
  fixedSubstepSec: 1 / 60,
  /** Caps pathological frame spikes (tab switch / GC hitch) to <= 100 ms. */
  maxDeltaSec: 0.1,
  collisionRadiusPx: FRONTIER_PHYSICS_CONFIG.SHIP_COLLISION_RADIUS_PX,
});

export interface FrontierShipKinematicState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  hullRotationRad: number;
  aimAngleRad: number;
  /** Normalized propulsion intensity in [0, 1] for smooth thruster VFX. */
  throttleRatio: number;
}

export interface FrontierShipMotionStepInput {
  readonly state: FrontierShipKinematicState;
  readonly deltaMs: number;
  readonly inputX: number;
  readonly inputY: number;
  readonly desiredAimAngleRad?: number;
  readonly colliders?: ReadonlyArray<FrontierSolidCollider>;
  readonly resolveCollision?: (step: {
    prevX: number;
    prevY: number;
    targetX: number;
    targetY: number;
    vx: number;
    vy: number;
    radius: number;
  }) => CircleMovementCollisionResult;
  readonly worldHalfExtentPx?: number;
  readonly config?: Partial<FrontierShipMotionConfig>;
}

export interface FrontierShipMotionStepResult {
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly speedPxPerSec: number;
  readonly hullRotationRad: number;
  readonly aimAngleRad: number;
  readonly throttleRatio: number;
  readonly collided: boolean;
  readonly substepsExecuted: number;
}

export function normalizeAngleRad(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function shortestAngleDeltaRad(from: number, to: number): number {
  return normalizeAngleRad(to - from);
}

/**
 * Frame-rate-independent exponential angular smoothing:
 * `alpha = 1 - exp(-rateRadPerSec * dtSec)` guarantees identical turn curves at 30, 60, 120, or 240 FPS.
 */
export function dampAngleExp(
  currentRad: number,
  targetRad: number,
  rateRadPerSec: number,
  dtSec: number
): number {
  if (!Number.isFinite(dtSec) || dtSec <= 0) return currentRad;
  const delta = shortestAngleDeltaRad(currentRad, targetRad);
  if (Math.abs(delta) < 1e-5) return targetRad;
  const alpha = 1 - Math.exp(-Math.max(0, rateRadPerSec) * dtSec);
  return normalizeAngleRad(currentRad + delta * alpha);
}

/**
 * Bounded constant-angular-velocity rotation step (ideal for ships/enemies with crisp turn caps).
 */
export function rotateAngleAtRate(
  currentRad: number,
  targetRad: number,
  maxTurnRateRadPerSec: number,
  dtSec: number
): number {
  if (!Number.isFinite(dtSec) || dtSec <= 0) return currentRad;
  const delta = shortestAngleDeltaRad(currentRad, targetRad);
  const maxStep = Math.max(0, maxTurnRateRadPerSec) * dtSec;
  if (Math.abs(delta) <= maxStep) return targetRad;
  return normalizeAngleRad(currentRad + Math.sign(delta) * maxStep);
}

export function createInitialShipKinematicState(
  x: number,
  y: number,
  hullRotationRad: number = 0,
  aimAngleRad: number = 0
): FrontierShipKinematicState {
  return {
    x,
    y,
    vx: 0,
    vy: 0,
    hullRotationRad,
    aimAngleRad,
    throttleRatio: 0,
  };
}

/**
 * Integrates ship velocity, smooth space inertia, progressive hull & turret rotation,
 * and continuous 2D solid collision resolution over `deltaMs` using bounded `<= 1/60 s` substeps.
 */
export function stepFrontierShipKinematics(
  input: FrontierShipMotionStepInput
): FrontierShipMotionStepResult {
  const cfg: FrontierShipMotionConfig = input.config
    ? { ...FRONTIER_SHIP_MOTION_CONFIG, ...input.config }
    : FRONTIER_SHIP_MOTION_CONFIG;

  const state = input.state;
  const safeDeltaSec = Number.isFinite(input.deltaMs)
    ? Math.max(0, Math.min(cfg.maxDeltaSec, input.deltaMs / 1000))
    : 0;

  if (safeDeltaSec <= 0) {
    const speed = Math.hypot(state.vx, state.vy);
    return {
      x: state.x,
      y: state.y,
      vx: state.vx,
      vy: state.vy,
      speedPxPerSec: speed,
      hullRotationRad: state.hullRotationRad,
      aimAngleRad: state.aimAngleRad,
      throttleRatio: state.throttleRatio,
      collided: false,
      substepsExecuted: 0,
    };
  }

  // Normalize directional input vector (supports both digital WASD/Arrows and analog touch joystick)
  const rawMag = Math.hypot(input.inputX, input.inputY);
  const clampedMag = Math.min(1, rawMag);
  const hasThrust = clampedMag > 0.01;
  const dirX = hasThrust ? input.inputX / rawMag : 0;
  const dirY = hasThrust ? input.inputY / rawMag : 0;
  const targetHullAngle = hasThrust ? Math.atan2(dirY, dirX) : null;

  const substeps = Math.max(1, Math.ceil(safeDeltaSec / cfg.fixedSubstepSec - 1e-6));
  const dt = safeDeltaSec / substeps;
  let anyCollision = false;

  for (let s = 0; s < substeps; s++) {
    const prevX = state.x;
    const prevY = state.y;

    if (hasThrust) {
      // Apply smooth directional thrust
      const accel = cfg.accelerationPxPerSec2 * clampedMag;
      state.vx += dirX * accel * dt;
      state.vy += dirY * accel * dt;

      // Subtle lateral counter-damping when reversing or turning sharply makes steering crisp & controlled
      const currentSpeed = Math.hypot(state.vx, state.vy);
      if (currentSpeed > 1) {
        const dot = (state.vx * dirX + state.vy * dirY) / currentSpeed;
        if (dot < 0.95) {
          const lateralVx = state.vx - dirX * (state.vx * dirX + state.vy * dirY);
          const lateralVy = state.vy - dirY * (state.vx * dirX + state.vy * dirY);
          const lateralDamp = Math.exp(-5.2 * dt);
          state.vx = state.vx - lateralVx * (1 - lateralDamp);
          state.vy = state.vy - lateralVy * (1 - lateralDamp);
        }
      }

      // Enforce exact circular speed limit
      const maxSpd = cfg.maxSpeedPxPerSec * clampedMag;
      const spd = Math.hypot(state.vx, state.vy);
      if (spd > maxSpd && spd > 1e-6) {
        const scale = maxSpd / spd;
        state.vx *= scale;
        state.vy *= scale;
      }

      if (targetHullAngle !== null) {
        state.hullRotationRad = dampAngleExp(
          state.hullRotationRad,
          targetHullAngle,
          cfg.hullTurnRateRadPerSec,
          dt
        );
      }
    } else {
      // Smooth space inertia deceleration (exponential + linear settle to exact 0 without micro-drift)
      const spd = Math.hypot(state.vx, state.vy);
      if (spd > 0.5) {
        const decelStep = cfg.dragDecelPxPerSec2 * dt;
        const nextSpd = Math.max(0, spd - decelStep);
        const ratio = nextSpd / spd;
        state.vx *= ratio;
        state.vy *= ratio;
      } else {
        state.vx = 0;
        state.vy = 0;
      }
    }

    if (input.desiredAimAngleRad !== undefined && Number.isFinite(input.desiredAimAngleRad)) {
      state.aimAngleRad = dampAngleExp(
        state.aimAngleRad,
        input.desiredAimAngleRad,
        cfg.aimTurnRateRadPerSec,
        dt
      );
    }

    // Semi-implicit Euler position step + continuous solid collision resolution
    const targetX = prevX + state.vx * dt;
    const targetY = prevY + state.vy * dt;

    if (input.resolveCollision) {
      const resolved = input.resolveCollision({
        prevX,
        prevY,
        targetX,
        targetY,
        vx: state.vx,
        vy: state.vy,
        radius: cfg.collisionRadiusPx,
      });
      state.x = resolved.x;
      state.y = resolved.y;
      state.vx = resolved.vx;
      state.vy = resolved.vy;
      if (resolved.collided) anyCollision = true;
    } else if (input.colliders && input.colliders.length > 0) {
      const resolved = resolveCircleMovementCollisions({
        prevX,
        prevY,
        targetX,
        targetY,
        vx: state.vx,
        vy: state.vy,
        radius: cfg.collisionRadiusPx,
        colliders: input.colliders,
        worldHalfExtentPx: input.worldHalfExtentPx,
      });
      state.x = resolved.x;
      state.y = resolved.y;
      state.vx = resolved.vx;
      state.vy = resolved.vy;
      if (resolved.collided) anyCollision = true;
    } else {
      let nextX = targetX;
      let nextY = targetY;
      if (input.worldHalfExtentPx !== undefined) {
        const limit = Math.max(0, input.worldHalfExtentPx - cfg.collisionRadiusPx);
        if (nextX < -limit) {
          nextX = -limit;
          if (state.vx < 0) state.vx = 0;
        } else if (nextX > limit) {
          nextX = limit;
          if (state.vx > 0) state.vx = 0;
        }
        if (nextY < -limit) {
          nextY = -limit;
          if (state.vy < 0) state.vy = 0;
        } else if (nextY > limit) {
          nextY = limit;
          if (state.vy > 0) state.vy = 0;
        }
      }
      state.x = nextX;
      state.y = nextY;
    }

    // Smooth throttle intensity for propulsion VFX
    const targetThrottle = hasThrust
      ? Math.max(0.35, clampedMag)
      : Math.min(0.25, Math.hypot(state.vx, state.vy) / Math.max(1, cfg.maxSpeedPxPerSec) * 0.3);
    const throttleAlpha = 1 - Math.exp(-12 * dt);
    state.throttleRatio += (targetThrottle - state.throttleRatio) * throttleAlpha;
  }

  return {
    x: state.x,
    y: state.y,
    vx: state.vx,
    vy: state.vy,
    speedPxPerSec: Math.hypot(state.vx, state.vy),
    hullRotationRad: state.hullRotationRad,
    aimAngleRad: state.aimAngleRad,
    throttleRatio: state.throttleRatio,
    collided: anyCollision,
    substepsExecuted: substeps,
  };
}

export interface SmoothCameraState {
  focusX: number;
  focusY: number;
  lookAheadX: number;
  lookAheadY: number;
  zoom: number;
}

/**
 * Post-physics, frame-rate-independent smooth camera follow with gentle velocity look-ahead
 * and zero 1-frame jitter or direction-change snapping.
 */
export function stepSmoothCameraFollow(input: {
  readonly state: SmoothCameraState;
  readonly targetX: number;
  readonly targetY: number;
  readonly targetVx: number;
  readonly targetVy: number;
  readonly targetZoom: number;
  readonly deltaMs: number;
  readonly followStiffness?: number;
  readonly maxLookAheadPx?: number;
  readonly zoomStiffness?: number;
}): void {
  const dtSec = Number.isFinite(input.deltaMs) ? Math.max(0, Math.min(0.1, input.deltaMs / 1000)) : 0;
  if (dtSec <= 0) return;

  const followStiffness = input.followStiffness ?? 11.5;
  const maxLookAheadPx = input.maxLookAheadPx ?? 24;
  const zoomStiffness = input.zoomStiffness ?? 12.0;

  // Gently damp velocity look-ahead so camera anticipates flight without overshooting on sharp turns
  const desiredLookX = Math.max(-maxLookAheadPx, Math.min(maxLookAheadPx, input.targetVx * 0.065));
  const desiredLookY = Math.max(-maxLookAheadPx, Math.min(maxLookAheadPx, input.targetVy * 0.065));
  const lookAlpha = 1 - Math.exp(-5.5 * dtSec);
  input.state.lookAheadX += (desiredLookX - input.state.lookAheadX) * lookAlpha;
  input.state.lookAheadY += (desiredLookY - input.state.lookAheadY) * lookAlpha;

  const desiredX = input.targetX + input.state.lookAheadX;
  const desiredY = input.targetY + input.state.lookAheadY;
  const followAlpha = 1 - Math.exp(-followStiffness * dtSec);
  input.state.focusX += (desiredX - input.state.focusX) * followAlpha;
  input.state.focusY += (desiredY - input.state.focusY) * followAlpha;

  const zoomAlpha = 1 - Math.exp(-zoomStiffness * dtSec);
  input.state.zoom += (input.targetZoom - input.state.zoom) * zoomAlpha;
  if (Math.abs(input.targetZoom - input.state.zoom) < 0.0005) {
    input.state.zoom = input.targetZoom;
  }
}
