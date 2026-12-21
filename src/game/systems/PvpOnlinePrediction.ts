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
  readonly dashDirX?: number;
  readonly dashDirY?: number;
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
  readonly dashBurstRemainingMs?: number;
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
  readonly corrected?: boolean;
}

export interface PvpLocalReconcilerTelemetry {
  readonly positionCorrections: number;
  readonly hardSnaps: number;
  readonly lastCorrectionPx: number;
}

interface RemoteSnapshotSample {
  timeMs: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  hullRotation: number;
  aimAngle: number;
  alive: boolean;
}

const MAX_PENDING_INPUTS = 48;
const HARD_SNAP_THRESHOLD_PX = 165;
const MICRO_JITTER_DEADZONE_PX = 3;
const LOCAL_SMOOTH_RATE = 14;
const VISUAL_OFFSET_DECAY_RATE = 16;
const VISUAL_OFFSET_MAX_PX = 95;
const REMOTE_SMOOTH_RATE = 19;
const REMOTE_VELOCITY_LEAD_SEC = 0.02;
const PROJECTILE_BLEND_RATE = 22;

const REMOTE_BUFFER_CAPACITY = 16;
const REMOTE_MIN_INTERP_DELAY_MS = 48;
const REMOTE_MAX_INTERP_DELAY_MS = 120;
const REMOTE_MAX_EXTRAPOLATION_MS = 105;
const REMOTE_TELEPORT_SNAP_PX = 220;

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

function replayPendingInputsFromAuthority(
  serverAuth: PvpServerShipAuthority,
  pendingInputs: readonly PvpPendingInputEntry[],
  movement: MovementStatsConfig,
  extraObstacles?: readonly SpaceBlockObstacle[]
): PvpPredictedPose {
  const speed = Math.hypot(serverAuth.vx, serverAuth.vy);
  const authReplay: PvpPredictedPose = {
    x: serverAuth.x,
    y: serverAuth.y,
    vx: serverAuth.vx,
    vy: serverAuth.vy,
    hullRotation: serverAuth.hullRotation,
    aimAngle: serverAuth.aimAngle,
    dashBurstRemainingMs: serverAuth.dashBurstRemainingMs ?? 0,
    dashDirX:
      (serverAuth.dashBurstRemainingMs ?? 0) > 0 && speed > 1
        ? serverAuth.vx / speed
        : Math.cos(serverAuth.hullRotation),
    dashDirY:
      (serverAuth.dashBurstRemainingMs ?? 0) > 0 && speed > 1
        ? serverAuth.vy / speed
        : Math.sin(serverAuth.hullRotation),
  };

  for (let i = 0; i < pendingInputs.length; i += 1) {
    const inp = pendingInputs[i];
    if (
      typeof inp.dashDirX === 'number' &&
      typeof inp.dashDirY === 'number' &&
      (authReplay.dashBurstRemainingMs ?? 0) <= 0
    ) {
      authReplay.dashDirX = inp.dashDirX;
      authReplay.dashDirY = inp.dashDirY;
      authReplay.dashBurstRemainingMs = PVP_COMBAT_CONFIG.dashBurstDurationMs;
      authReplay.vx = inp.dashDirX * PVP_COMBAT_CONFIG.dashImpulseSpeed;
      authReplay.vy = inp.dashDirY * PVP_COMBAT_CONFIG.dashImpulseSpeed;
    }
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
  return authReplay;
}

/**
 * Reconciliador local por eventos de patch para PVP ONLINE competitivo.
 *
 * Resuelve el problema de rubber-banding por doble paso:
 *  - Avanza la pose lógica localmente cada frame (60/120 FPS) con latencia percibida 0.
 *  - SOLO reconcilia contra `serverAuth` cuando llega un patch nuevo del servidor
 *    (`patchVersion` incrementa), evitando tirar el tanque hacia atrás entre patches de 30 Hz.
 *  - Absorbe correcciones moderadas (> 3 px y <= 165 px) mediante un offset visual
 *    exponencialmente amortiguado, manteniendo la pose lógica exacta sin tirones bruscos.
 */
export class PvpLocalReconciler {
  private initialized = false;
  private lastAppliedPatchVersion = -1;
  private readonly logicalPose: PvpPredictedPose = {
    x: PVP_ARENA_WIDTH / 2,
    y: PVP_ARENA_HEIGHT / 2,
    vx: 0,
    vy: 0,
    hullRotation: 0,
    aimAngle: 0,
    dashBurstRemainingMs: 0,
    dashDirX: 1,
    dashDirY: 0,
  };
  private visualOffsetX = 0;
  private visualOffsetY = 0;
  private positionCorrections = 0;
  private hardSnaps = 0;
  private lastCorrectionPx = 0;

  public reset(pose?: Partial<PvpPredictedPose>): void {
    this.initialized = Boolean(pose);
    this.lastAppliedPatchVersion = -1;
    this.visualOffsetX = 0;
    this.visualOffsetY = 0;
    if (pose) {
      this.logicalPose.x = pose.x ?? PVP_ARENA_WIDTH / 2;
      this.logicalPose.y = pose.y ?? PVP_ARENA_HEIGHT / 2;
      this.logicalPose.vx = pose.vx ?? 0;
      this.logicalPose.vy = pose.vy ?? 0;
      this.logicalPose.hullRotation = pose.hullRotation ?? 0;
      this.logicalPose.aimAngle = pose.aimAngle ?? 0;
      this.logicalPose.dashBurstRemainingMs = pose.dashBurstRemainingMs ?? 0;
      this.logicalPose.dashDirX = pose.dashDirX ?? 1;
      this.logicalPose.dashDirY = pose.dashDirY ?? 0;
    }
  }

  public resetTelemetry(): void {
    this.positionCorrections = 0;
    this.hardSnaps = 0;
    this.lastCorrectionPx = 0;
  }

  public getTelemetry(): PvpLocalReconcilerTelemetry {
    return {
      positionCorrections: this.positionCorrections,
      hardSnaps: this.hardSnaps,
      lastCorrectionPx: this.lastCorrectionPx,
    };
  }

  public triggerDash(moveX: number, moveY: number, aimAngle: number): {
    dirX: number;
    dirY: number;
  } {
    triggerLocalDashBurstPrediction(this.logicalPose, moveX, moveY, aimAngle);
    return {
      dirX: this.logicalPose.dashDirX ?? Math.cos(aimAngle),
      dirY: this.logicalPose.dashDirY ?? Math.sin(aimAngle),
    };
  }

  public update(
    renderOut: PvpPredictedPose,
    serverAuth: PvpServerShipAuthority,
    patchVersion: number,
    pendingInputs: PvpPendingInputEntry[],
    currentMoveX: number,
    currentMoveY: number,
    currentAimAngle: number,
    deltaMs: number,
    movement: MovementStatsConfig,
    isInGame: boolean,
    extraObstacles?: readonly SpaceBlockObstacle[]
  ): PvpReconciliationMetrics {
    if (!this.initialized) {
      this.initialized = true;
      this.lastAppliedPatchVersion = patchVersion;
      this.logicalPose.x = serverAuth.x;
      this.logicalPose.y = serverAuth.y;
      this.logicalPose.vx = serverAuth.vx;
      this.logicalPose.vy = serverAuth.vy;
      this.logicalPose.hullRotation = serverAuth.hullRotation;
      this.logicalPose.aimAngle = currentAimAngle;
      this.logicalPose.dashBurstRemainingMs =
        serverAuth.dashBurstRemainingMs ?? 0;
      this.visualOffsetX = 0;
      this.visualOffsetY = 0;
      this.writeRenderPose(renderOut, currentAimAngle);
      return { errorPx: 0, snapped: true, replayedInputs: 0, corrected: false };
    }

    const patchArrived = patchVersion !== this.lastAppliedPatchVersion;
    if (patchArrived) {
      this.lastAppliedPatchVersion = patchVersion;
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
    }

    if (!isInGame || !serverAuth.alive) {
      pendingInputs.length = 0;
      this.logicalPose.dashBurstRemainingMs = 0;
      const dist = Math.hypot(
        serverAuth.x - this.logicalPose.x,
        serverAuth.y - this.logicalPose.y
      );
      if (dist > 180 || !serverAuth.alive) {
        this.logicalPose.x = serverAuth.x;
        this.logicalPose.y = serverAuth.y;
        this.logicalPose.vx = serverAuth.vx;
        this.logicalPose.vy = serverAuth.vy;
        this.logicalPose.hullRotation = serverAuth.hullRotation;
        this.logicalPose.aimAngle = currentAimAngle;
        this.visualOffsetX = 0;
        this.visualOffsetY = 0;
        this.writeRenderPose(renderOut, currentAimAngle);
        return { errorPx: dist, snapped: true, replayedInputs: 0, corrected: false };
      }

      const alpha = 1 - Math.exp(-REMOTE_SMOOTH_RATE * (deltaMs / 1000));
      this.logicalPose.x += (serverAuth.x - this.logicalPose.x) * alpha;
      this.logicalPose.y += (serverAuth.y - this.logicalPose.y) * alpha;
      this.logicalPose.vx = serverAuth.vx;
      this.logicalPose.vy = serverAuth.vy;
      this.logicalPose.hullRotation = lerpAngleRad(
        this.logicalPose.hullRotation,
        serverAuth.hullRotation,
        alpha
      );
      this.visualOffsetX *= 1 - alpha;
      this.visualOffsetY *= 1 - alpha;
      this.writeRenderPose(renderOut, currentAimAngle);
      return { errorPx: dist, snapped: false, replayedInputs: 0, corrected: false };
    }

    // 1. Predicción local inmediata del frame actual (sin esperar al servidor)
    stepPvpShipPhysicsLocal(
      this.logicalPose,
      currentMoveX,
      currentMoveY,
      currentAimAngle,
      deltaMs,
      movement,
      extraObstacles
    );

    let errorPx = 0;
    let snapped = false;
    let corrected = false;
    const replayedInputs = pendingInputs.length;

    // 2. Reconciliación exclusivamente cuando llega un nuevo estado autoritativo
    if (patchArrived) {
      const authReplay = replayPendingInputsFromAuthority(
        serverAuth,
        pendingInputs,
        movement,
        extraObstacles
      );

      const errX = authReplay.x - this.logicalPose.x;
      const errY = authReplay.y - this.logicalPose.y;
      errorPx = Math.hypot(errX, errY);

      if (errorPx > HARD_SNAP_THRESHOLD_PX) {
        this.logicalPose.x = authReplay.x;
        this.logicalPose.y = authReplay.y;
        this.logicalPose.vx = authReplay.vx;
        this.logicalPose.vy = authReplay.vy;
        this.logicalPose.hullRotation = authReplay.hullRotation;
        this.logicalPose.dashBurstRemainingMs =
          authReplay.dashBurstRemainingMs ?? 0;
        this.visualOffsetX = 0;
        this.visualOffsetY = 0;
        this.positionCorrections += 1;
        this.hardSnaps += 1;
        this.lastCorrectionPx = Math.round(errorPx * 10) / 10;
        snapped = true;
        corrected = true;
      } else if (errorPx > MICRO_JITTER_DEADZONE_PX) {
        // Alinear la pose lógica con el servidor y absorber la diferencia en el offset visual
        const prevVisX = this.logicalPose.x + this.visualOffsetX;
        const prevVisY = this.logicalPose.y + this.visualOffsetY;

        this.logicalPose.x = authReplay.x;
        this.logicalPose.y = authReplay.y;
        this.logicalPose.vx = authReplay.vx;
        this.logicalPose.vy = authReplay.vy;
        this.logicalPose.hullRotation = lerpAngleRad(
          this.logicalPose.hullRotation,
          authReplay.hullRotation,
          0.45
        );
        if (
          (authReplay.dashBurstRemainingMs ?? 0) >
          (this.logicalPose.dashBurstRemainingMs ?? 0)
        ) {
          this.logicalPose.dashBurstRemainingMs =
            authReplay.dashBurstRemainingMs;
        }

        const rawOffX = prevVisX - this.logicalPose.x;
        const rawOffY = prevVisY - this.logicalPose.y;
        const offMag = Math.hypot(rawOffX, rawOffY);
        if (offMag > VISUAL_OFFSET_MAX_PX && offMag > 0.001) {
          const scale = VISUAL_OFFSET_MAX_PX / offMag;
          this.visualOffsetX = rawOffX * scale;
          this.visualOffsetY = rawOffY * scale;
        } else {
          this.visualOffsetX = rawOffX;
          this.visualOffsetY = rawOffY;
        }

        this.positionCorrections += 1;
        this.lastCorrectionPx = Math.round(errorPx * 10) / 10;
        corrected = true;
      }
    }

    // 3. Decaimiento exponencial suave del offset visual (cero tirones)
    const dtSec = Math.max(0.001, deltaMs / 1000);
    const decay = Math.exp(-VISUAL_OFFSET_DECAY_RATE * dtSec);
    this.visualOffsetX *= decay;
    this.visualOffsetY *= decay;
    if (
      Math.abs(this.visualOffsetX) < 0.25 &&
      Math.abs(this.visualOffsetY) < 0.25
    ) {
      this.visualOffsetX = 0;
      this.visualOffsetY = 0;
    }

    this.writeRenderPose(renderOut, currentAimAngle);
    return { errorPx, snapped, replayedInputs, corrected };
  }

  private writeRenderPose(
    renderOut: PvpPredictedPose,
    currentAimAngle: number
  ): void {
    let rx = this.logicalPose.x + this.visualOffsetX;
    let ry = this.logicalPose.y + this.visualOffsetY;

    if (this.visualOffsetX !== 0 || this.visualOffsetY !== 0) {
      const safe = resolveEntityAgainstSpaceBlocks(
        this.logicalPose.x,
        this.logicalPose.y,
        rx,
        ry,
        PVP_PLAYER_RADIUS,
        this.logicalPose.vx,
        this.logicalPose.vy,
        PVP_ARENA_COVER_BLOCKS,
        0,
        0
      );
      const bounded = clampCircleWithinRect(
        safe.x,
        safe.y,
        PVP_PLAYER_RADIUS,
        PVP_ARENA_WIDTH,
        PVP_ARENA_HEIGHT,
        safe.vx,
        safe.vy
      );
      rx = bounded.x;
      ry = bounded.y;
    }

    renderOut.x = rx;
    renderOut.y = ry;
    renderOut.vx = this.logicalPose.vx;
    renderOut.vy = this.logicalPose.vy;
    renderOut.hullRotation = this.logicalPose.hullRotation;
    renderOut.aimAngle = currentAimAngle;
    renderOut.dashBurstRemainingMs = this.logicalPose.dashBurstRemainingMs ?? 0;
    renderOut.dashDirX = this.logicalPose.dashDirX;
    renderOut.dashDirY = this.logicalPose.dashDirY;
  }
}

/**
 * Buffer de interpolación adaptativo por snapshots para el oponente remoto en PVP ONLINE.
 * Absorbe el jitter de red mediante un retardo dinámico acotado (48-120 ms) y aplica
 * extrapolación amortiguada y segura contra bloques (máx. 105 ms) ante microcortes breves.
 */
export class PvpRemoteInterpolationBuffer {
  private readonly samples: RemoteSnapshotSample[] = [];
  private lastPatchVersion = -1;
  private currentDelayMs = 64;

  public reset(): void {
    this.samples.length = 0;
    this.lastPatchVersion = -1;
    this.currentDelayMs = 64;
  }

  public getCurrentDelayMs(): number {
    return Math.round(this.currentDelayMs);
  }

  public pushSnapshot(
    nowMs: number,
    serverAuth: PvpServerShipAuthority,
    patchVersion: number
  ): void {
    if (patchVersion === this.lastPatchVersion && this.samples.length > 0) {
      return;
    }
    this.lastPatchVersion = patchVersion;

    const prev =
      this.samples.length > 0 ? this.samples[this.samples.length - 1] : null;
    if (prev) {
      const jumpDist = Math.hypot(serverAuth.x - prev.x, serverAuth.y - prev.y);
      if (jumpDist > REMOTE_TELEPORT_SNAP_PX || prev.alive !== serverAuth.alive) {
        this.samples.length = 0;
      }
    }

    const sampleTimeMs =
      prev && nowMs <= prev.timeMs ? prev.timeMs + 1 : nowMs;
    this.samples.push({
      timeMs: sampleTimeMs,
      x: serverAuth.x,
      y: serverAuth.y,
      vx: serverAuth.vx,
      vy: serverAuth.vy,
      hullRotation: serverAuth.hullRotation,
      aimAngle: serverAuth.aimAngle,
      alive: serverAuth.alive,
    });

    if (this.samples.length > REMOTE_BUFFER_CAPACITY) {
      this.samples.splice(0, this.samples.length - REMOTE_BUFFER_CAPACITY);
    }
  }

  public sample(
    nowMs: number,
    jitterMs: number,
    deltaMs: number,
    outPose: PvpPredictedPose
  ): void {
    const count = this.samples.length;
    if (count === 0) return;

    const latest = this.samples[count - 1];
    if (!latest.alive || count === 1) {
      outPose.x = latest.x;
      outPose.y = latest.y;
      outPose.vx = latest.vx;
      outPose.vy = latest.vy;
      outPose.hullRotation = latest.hullRotation;
      outPose.aimAngle = latest.aimAngle;
      return;
    }

    const dtSec = Math.max(0.001, deltaMs / 1000);
    const targetDelayMs = clamp(
      REMOTE_MIN_INTERP_DELAY_MS + Math.max(0, jitterMs) * 1.35,
      REMOTE_MIN_INTERP_DELAY_MS,
      REMOTE_MAX_INTERP_DELAY_MS
    );
    const delayAlpha = 1 - Math.exp(-3.5 * dtSec);
    this.currentDelayMs += (targetDelayMs - this.currentDelayMs) * delayAlpha;

    const renderTimeMs = nowMs - this.currentDelayMs;

    // Caso 1: renderTime anterior al primer snapshot disponible
    if (renderTimeMs <= this.samples[0].timeMs) {
      const first = this.samples[0];
      outPose.x = first.x;
      outPose.y = first.y;
      outPose.vx = first.vx;
      outPose.vy = first.vy;
      outPose.hullRotation = first.hullRotation;
      outPose.aimAngle = first.aimAngle;
      return;
    }

    // Caso 2: interpolación exacta entre dos snapshots reales
    if (renderTimeMs <= latest.timeMs) {
      let hi = count - 1;
      while (hi > 1 && this.samples[hi - 1].timeMs > renderTimeMs) {
        hi -= 1;
      }
      const s0 = this.samples[hi - 1];
      const s1 = this.samples[hi];
      const span = Math.max(1, s1.timeMs - s0.timeMs);
      const t = clamp((renderTimeMs - s0.timeMs) / span, 0, 1);

      outPose.x = s0.x + (s1.x - s0.x) * t;
      outPose.y = s0.y + (s1.y - s0.y) * t;
      outPose.vx = s0.vx + (s1.vx - s0.vx) * t;
      outPose.vy = s0.vy + (s1.vy - s0.vy) * t;
      outPose.hullRotation = lerpAngleRad(s0.hullRotation, s1.hullRotation, t);
      outPose.aimAngle = lerpAngleRad(s0.aimAngle, s1.aimAngle, t);
      return;
    }

    // Caso 3: paquete retrasado -> extrapolación acotada (máx. 105 ms) con amortiguación y colisión sólida
    const extrapMs = Math.min(
      REMOTE_MAX_EXTRAPOLATION_MS,
      Math.max(0, renderTimeMs - latest.timeMs)
    );
    const extrapSec = extrapMs / 1000;
    const damping = Math.exp(-3.2 * extrapSec);
    const rawX = latest.x + latest.vx * extrapSec * damping;
    const rawY = latest.y + latest.vy * extrapSec * damping;

    const safe = resolveEntityAgainstSpaceBlocks(
      latest.x,
      latest.y,
      rawX,
      rawY,
      PVP_PLAYER_RADIUS,
      latest.vx,
      latest.vy,
      PVP_ARENA_COVER_BLOCKS,
      0,
      0
    );
    const bounded = clampCircleWithinRect(
      safe.x,
      safe.y,
      PVP_PLAYER_RADIUS,
      PVP_ARENA_WIDTH,
      PVP_ARENA_HEIGHT,
      safe.vx,
      safe.vy
    );

    const blend = 1 - Math.exp(-REMOTE_SMOOTH_RATE * dtSec);
    outPose.x += (bounded.x - outPose.x) * blend;
    outPose.y += (bounded.y - outPose.y) * blend;
    outPose.vx = latest.vx * damping;
    outPose.vy = latest.vy * damping;
    outPose.hullRotation = lerpAngleRad(
      outPose.hullRotation,
      latest.hullRotation,
      Math.min(1, blend * 1.15)
    );
    outPose.aimAngle = lerpAngleRad(
      outPose.aimAngle,
      latest.aimAngle,
      Math.min(1, blend * 1.3)
    );
  }
}

/**
 * Predicción local + reconciliación autoritativa sin tirones (rubber-banding) para PVP ONLINE.
 * Mantenida y endurecida para compatibilidad con pruebas unitarias existentes.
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
  const authReplay = replayPendingInputsFromAuthority(
    serverAuth,
    pendingInputs,
    movement,
    extraObstacles
  );
  const replayedInputs = pendingInputs.length;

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
 * Mantenida para compatibilidad con pruebas unitarias existentes.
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
  if (dist > REMOTE_TELEPORT_SNAP_PX || !serverAuth.alive) {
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

  // Pequeña anticipación acotada por velocidad para compensar el intervalo de patch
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
 * Extrapolación suave de proyectiles online entre patches del servidor (30 Hz -> 60/120 FPS).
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
