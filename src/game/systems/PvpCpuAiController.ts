import {
  PVP_ARENA_COVER_BLOCKS,
  PVP_ARENA_HEIGHT,
  PVP_ARENA_WIDTH,
  PVP_COMBAT_CONFIG,
  PVP_PLAYER_MAX_HP,
  PVP_PLAYER_RADIUS,
} from '../../../shared/config/PvpConfig';
import {
  PVP_CPU_DIFFICULTY_PROFILES,
  type PvpCpuDifficulty,
  type PvpCpuDifficultyProfile,
} from '../../../shared/config/PvpCpuConfig';
import { clamp, normalizeVector } from '../../../shared/math/GeometryMath';
import {
  normalizeAngleRad,
  shortestAngleDeltaRad,
} from '../../../shared/math/PlayerPhysicsMath';
import { checkProjectileAgainstSpaceBlocks } from '../../../shared/math/SolidBlockPhysics';

export interface CpuObservedShip {
  readonly sessionId: string;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly hullRotation: number;
  readonly aimAngle: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly alive: boolean;
  readonly spawnShieldRemainingMs: number;
  readonly dashCooldownRemainingMs: number;
}

export interface CpuObservedProjectile {
  readonly id: string;
  readonly ownerSessionId: string;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly radius: number;
}

export interface CpuDecisionOutput {
  readonly moveX: number;
  readonly moveY: number;
  readonly aimAngle: number;
  readonly firing: boolean;
  readonly requestDash: boolean;
}

interface IncomingThreat {
  readonly timeToClosestMs: number;
  readonly dodgeX: number;
  readonly dodgeY: number;
}

/**
 * Controlador de Inteligencia Artificial local para el modo ENTRENAMIENTO CPU (1 vs 1).
 *
 * Genera exclusivamente los mismos inputs que un jugador real (`moveX`, `moveY`, `aimAngle`,
 * `firing`, `requestDash`), sin acceso a atajos físicos ni bonificaciones de estadísticas.
 */
export class PvpCpuAiController {
  private readonly profile: PvpCpuDifficultyProfile;
  private readonly rng: () => number;

  private reactionTimerMs = 0;
  private aimUpdateTimerMs = 0;
  private strafeTimerMs = 0;
  private dashDecisionCooldownMs = 0;
  private fireHesitationTimerMs = 0;

  private strafeSign = 1;
  private cachedMoveX = 0;
  private cachedMoveY = 0;
  private cachedAimAngle = Math.PI;
  private cachedFiring = false;
  private currentAimNoiseRad = 0;
  private perceivedTargetX = PVP_ARENA_WIDTH * 0.2;
  private perceivedTargetY = PVP_ARENA_HEIGHT * 0.5;
  private perceivedTargetVx = 0;
  private perceivedTargetVy = 0;

  constructor(difficulty: PvpCpuDifficulty, rng: () => number = Math.random) {
    this.profile = PVP_CPU_DIFFICULTY_PROFILES[difficulty];
    this.rng = rng;
    this.strafeSign = this.rng() >= 0.5 ? 1 : -1;
    this.strafeTimerMs = this.profile.strafeSwitchIntervalMs;
    this.dashDecisionCooldownMs = Math.min(1800, this.profile.minDashDecisionIntervalMs * 0.4);
  }

  public getDifficulty(): PvpCpuDifficulty {
    return this.profile.id;
  }

  public getProfile(): PvpCpuDifficultyProfile {
    return this.profile;
  }

  public reset(initialAimAngle: number): void {
    this.reactionTimerMs = 0;
    this.aimUpdateTimerMs = 0;
    this.strafeTimerMs = this.profile.strafeSwitchIntervalMs;
    this.dashDecisionCooldownMs = Math.min(1800, this.profile.minDashDecisionIntervalMs * 0.4);
    this.fireHesitationTimerMs = 0;
    this.cachedMoveX = 0;
    this.cachedMoveY = 0;
    this.cachedAimAngle = normalizeAngleRad(initialAimAngle);
    this.cachedFiring = false;
    this.currentAimNoiseRad = 0;
  }

  public update(
    deltaMs: number,
    self: CpuObservedShip,
    opponent: CpuObservedShip,
    projectiles: readonly CpuObservedProjectile[]
  ): CpuDecisionOutput {
    if (!self.alive) {
      this.cachedMoveX = 0;
      this.cachedMoveY = 0;
      this.cachedFiring = false;
      return {
        moveX: 0,
        moveY: 0,
        aimAngle: self.aimAngle,
        firing: false,
        requestDash: false,
      };
    }

    this.reactionTimerMs -= deltaMs;
    this.aimUpdateTimerMs -= deltaMs;
    this.strafeTimerMs -= deltaMs;
    this.dashDecisionCooldownMs = Math.max(0, this.dashDecisionCooldownMs - deltaMs);
    this.fireHesitationTimerMs = Math.max(0, this.fireHesitationTimerMs - deltaMs);

    if (this.strafeTimerMs <= 0) {
      this.strafeSign = -this.strafeSign;
      const jitter = 0.75 + this.rng() * 0.5;
      this.strafeTimerMs = this.profile.strafeSwitchIntervalMs * jitter;
    }

    // 1. Percepción y actualización de puntería según velocidad de reacción
    if (this.aimUpdateTimerMs <= 0) {
      this.aimUpdateTimerMs = this.profile.aimUpdateIntervalMs;
      this.perceivedTargetX = opponent.x;
      this.perceivedTargetY = opponent.y;
      this.perceivedTargetVx = opponent.vx;
      this.perceivedTargetVy = opponent.vy;

      // Ruido angular realista según perfil (Beginner más impreciso, Competitor preciso)
      this.currentAimNoiseRad = (this.rng() * 2 - 1) * this.profile.aimSpreadRad;

      if (opponent.alive) {
        const dx = this.perceivedTargetX - self.x;
        const dy = this.perceivedTargetY - self.y;
        const dist = Math.hypot(dx, dy);
        const leadTimeSec = clamp(
          (dist / PVP_COMBAT_CONFIG.projectileSpeed) * this.profile.leadFactor,
          0,
          0.85
        );
        const targetX = this.perceivedTargetX + this.perceivedTargetVx * leadTimeSec;
        const targetY = this.perceivedTargetY + this.perceivedTargetVy * leadTimeSec;
        const rawAngle = Math.atan2(targetY - self.y, targetX - self.x);
        this.cachedAimAngle = normalizeAngleRad(rawAngle + this.currentAimNoiseRad);
      }
    }

    let requestDash = false;

    // 2. Evaluación táctica de movimiento, cobertura, evasión y disparo
    if (this.reactionTimerMs <= 0) {
      this.reactionTimerMs = this.profile.reactionIntervalMs;

      if (!opponent.alive) {
        // Reposicionarse hacia el centro seguro mientras el rival reaparece
        const toCenter = normalizeVector(
          PVP_ARENA_WIDTH / 2 - self.x,
          PVP_ARENA_HEIGHT / 2 - self.y
        );
        const steered = this.applyObstacleAndWallAvoidance(
          self.x,
          self.y,
          toCenter.x * 0.55,
          toCenter.y * 0.55
        );
        this.cachedMoveX = steered.x;
        this.cachedMoveY = steered.y;
        this.cachedFiring = false;
      } else {
        const toOppX = opponent.x - self.x;
        const toOppY = opponent.y - self.y;
        const distToOpp = Math.hypot(toOppX, toOppY);
        const dirToOpp = normalizeVector(toOppX, toOppY);
        const perpX = -dirToOpp.y * this.strafeSign;
        const perpY = dirToOpp.x * this.strafeSign;

        const hasClearLos = this.hasClearLineOfSight(self, opponent);
        const threat = this.findMostDangerousProjectile(self, projectiles);
        const selfLowHp = self.hp <= PVP_PLAYER_MAX_HP * 0.42;
        const oppLowHp = opponent.hp <= PVP_PLAYER_MAX_HP * 0.42;

        let desiredX = 0;
        let desiredY = 0;

        if (threat && this.profile.evadeProjectiles) {
          // Evasión lateral prioritaria ante proyectiles entrantes (Competidor)
          desiredX = threat.dodgeX * 1.15 + perpX * 0.25;
          desiredY = threat.dodgeY * 1.15 + perpY * 0.25;

          if (
            threat.timeToClosestMs <= 340 &&
            self.dashCooldownRemainingMs <= 0 &&
            this.dashDecisionCooldownMs <= 0 &&
            this.rng() < this.profile.dashEvadeProbability
          ) {
            requestDash = true;
            this.dashDecisionCooldownMs = this.profile.minDashDecisionIntervalMs;
          }
        } else if (
          this.profile.useCoverWhenLowHp &&
          (selfLowHp || opponent.spawnShieldRemainingMs > 250)
        ) {
          // Buscar cobertura detrás del bloque más conveniente respecto al rival
          const coverTarget = this.findTacticalCoverPoint(self, opponent);
          if (coverTarget) {
            const toCover = normalizeVector(
              coverTarget.x - self.x,
              coverTarget.y - self.y
            );
            desiredX = toCover.x * 0.95 + perpX * 0.25;
            desiredY = toCover.y * 0.95 + perpY * 0.25;
          } else {
            desiredX = -dirToOpp.x * 0.65 + perpX * this.profile.strafeWeight;
            desiredY = -dirToOpp.y * 0.65 + perpY * this.profile.strafeWeight;
          }

          if (
            selfLowHp &&
            distToOpp < 360 &&
            self.dashCooldownRemainingMs <= 0 &&
            this.dashDecisionCooldownMs <= 0 &&
            this.rng() < this.profile.dashEvadeProbability
          ) {
            requestDash = true;
            this.dashDecisionCooldownMs = this.profile.minDashDecisionIntervalMs;
          }
        } else {
          // Control de distancia + desplazamiento lateral/flanqueo
          let radialWeight = 0;
          if (distToOpp > this.profile.preferredMaxRangePx) {
            radialWeight = 0.85;
          } else if (distToOpp < this.profile.preferredMinRangePx) {
            radialWeight = -0.78;
          } else {
            radialWeight = 0.1;
          }

          // Si el bloque tapa el tiro, Competidor rodea activamente para abrir ángulo
          const strafeBoost =
            !hasClearLos && this.profile.requireClearLineOfSight
              ? 1.15
              : this.profile.strafeWeight;

          desiredX = dirToOpp.x * radialWeight + perpX * strafeBoost;
          desiredY = dirToOpp.y * radialWeight + perpY * strafeBoost;

          // Impulso ofensivo/estratégico del Competidor o evasivo poco frecuente del Principiante
          if (
            self.dashCooldownRemainingMs <= 0 &&
            this.dashDecisionCooldownMs <= 0
          ) {
            if (
              this.profile.dashFlankWhenAdvantage &&
              opponent.spawnShieldRemainingMs <= 0 &&
              (oppLowHp || !hasClearLos) &&
              distToOpp >= 220 &&
              distToOpp <= 680 &&
              this.rng() < 0.62
            ) {
              requestDash = true;
              this.dashDecisionCooldownMs = this.profile.minDashDecisionIntervalMs;
            } else if (
              threat &&
              !this.profile.evadeProjectiles &&
              threat.timeToClosestMs <= 220 &&
              this.rng() < this.profile.dashEvadeProbability
            ) {
              // Principiante: impulsos evasivos muy ocasionales
              desiredX = threat.dodgeX;
              desiredY = threat.dodgeY;
              requestDash = true;
              this.dashDecisionCooldownMs = this.profile.minDashDecisionIntervalMs;
            }
          }
        }

        const steered = this.applyObstacleAndWallAvoidance(
          self.x,
          self.y,
          desiredX,
          desiredY
        );
        this.cachedMoveX = steered.x;
        this.cachedMoveY = steered.y;

        // Decisión de disparo respetando línea de visión (Competidor) y cadencia
        const angleToTarget = Math.atan2(opponent.y - self.y, opponent.x - self.x);
        const aimError = Math.abs(
          shortestAngleDeltaRad(self.aimAngle, angleToTarget)
        );
        const withinRange = distToOpp <= 980;
        const losOk = !this.profile.requireClearLineOfSight || hasClearLos;
        const shieldOk =
          !this.profile.requireClearLineOfSight ||
          opponent.spawnShieldRemainingMs <= 150;
        const aligned = aimError <= this.profile.fireAlignmentToleranceRad;

        if (
          withinRange &&
          losOk &&
          shieldOk &&
          aligned &&
          this.fireHesitationTimerMs <= 0 &&
          this.rng() <= this.profile.fireBurstProbability
        ) {
          this.cachedFiring = true;
          if (this.profile.fireHesitationExtraMs > 0) {
            this.fireHesitationTimerMs =
              PVP_COMBAT_CONFIG.fireCooldownMs +
              this.profile.fireHesitationExtraMs;
          }
        } else {
          this.cachedFiring = false;
        }
      }
    } else if (this.profile.fireHesitationExtraMs > 0 && this.fireHesitationTimerMs > 0) {
      // Para Principiante, soltar el gatillo durante su pausa voluntaria entre disparos
      this.cachedFiring = false;
    }

    return {
      moveX: clamp(this.cachedMoveX, -1, 1),
      moveY: clamp(this.cachedMoveY, -1, 1),
      aimAngle: this.cachedAimAngle,
      firing: this.cachedFiring,
      requestDash,
    };
  }

  private hasClearLineOfSight(
    self: CpuObservedShip,
    opponent: CpuObservedShip
  ): boolean {
    const hit = checkProjectileAgainstSpaceBlocks(
      self.x,
      self.y,
      opponent.x,
      opponent.y,
      PVP_COMBAT_CONFIG.projectileRadius,
      PVP_ARENA_COVER_BLOCKS
    );
    return hit === null;
  }

  private findMostDangerousProjectile(
    self: CpuObservedShip,
    projectiles: readonly CpuObservedProjectile[]
  ): IncomingThreat | null {
    const maxLookaheadSec = this.profile.projectileThreatLookaheadMs / 1000;
    let best: IncomingThreat | null = null;

    for (const proj of projectiles) {
      if (proj.ownerSessionId === self.sessionId) continue;

      const speedSq = proj.vx * proj.vx + proj.vy * proj.vy;
      if (speedSq < 1) continue;

      const relX = self.x - proj.x;
      const relY = self.y - proj.y;
      const tClosestSec = (relX * proj.vx + relY * proj.vy) / speedSq;
      if (tClosestSec < 0 || tClosestSec > maxLookaheadSec) continue;

      const closestX = proj.x + proj.vx * tClosestSec;
      const closestY = proj.y + proj.vy * tClosestSec;
      const perpDx = self.x - closestX;
      const perpDy = self.y - closestY;
      const missDist = Math.hypot(perpDx, perpDy);
      const dangerRadius = PVP_PLAYER_RADIUS + proj.radius + 32;

      if (missDist > dangerRadius) continue;

      const timeMs = tClosestSec * 1000;
      if (best && timeMs >= best.timeToClosestMs) continue;

      // Dirección perpendicular para salir de la línea del proyectil
      let dodge = normalizeVector(perpDx, perpDy);
      if (dodge.length <= 0.001) {
        const projDir = normalizeVector(proj.vx, proj.vy);
        dodge = {
          x: -projDir.y * this.strafeSign,
          y: projDir.x * this.strafeSign,
          length: 1,
        };
      }

      best = {
        timeToClosestMs: timeMs,
        dodgeX: dodge.x,
        dodgeY: dodge.y,
      };
    }

    return best;
  }

  private findTacticalCoverPoint(
    self: CpuObservedShip,
    opponent: CpuObservedShip
  ): { x: number; y: number } | null {
    let bestPoint: { x: number; y: number } | null = null;
    let bestScore = Infinity;

    for (const block of PVP_ARENA_COVER_BLOCKS) {
      const fromOpp = normalizeVector(block.x - opponent.x, block.y - opponent.y);
      if (fromOpp.length <= 0.001) continue;

      const safeOffset = block.radius + PVP_PLAYER_RADIUS + 46;
      const coverX = clamp(
        block.x + fromOpp.x * safeOffset,
        90,
        PVP_ARENA_WIDTH - 90
      );
      const coverY = clamp(
        block.y + fromOpp.y * safeOffset,
        90,
        PVP_ARENA_HEIGHT - 90
      );

      const distToSelf = Math.hypot(coverX - self.x, coverY - self.y);
      const distToOpp = Math.hypot(coverX - opponent.x, coverY - opponent.y);
      if (distToOpp < 200) continue;

      const score = distToSelf - distToOpp * 0.2;
      if (score < bestScore) {
        bestScore = score;
        bestPoint = { x: coverX, y: coverY };
      }
    }

    return bestPoint;
  }

  private applyObstacleAndWallAvoidance(
    x: number,
    y: number,
    desiredX: number,
    desiredY: number
  ): { x: number; y: number } {
    let steerX = desiredX;
    let steerY = desiredY;

    // 1. Evitar bordes de arena para no arrinconarse
    const wallMargin = 130;
    if (x < wallMargin) steerX += ((wallMargin - x) / wallMargin) * 1.4;
    if (x > PVP_ARENA_WIDTH - wallMargin) {
      steerX -= ((x - (PVP_ARENA_WIDTH - wallMargin)) / wallMargin) * 1.4;
    }
    if (y < wallMargin) steerY += ((wallMargin - y) / wallMargin) * 1.4;
    if (y > PVP_ARENA_HEIGHT - wallMargin) {
      steerY -= ((y - (PVP_ARENA_HEIGHT - wallMargin)) / wallMargin) * 1.4;
    }

    // 2. Rodeo tangencial limpio alrededor de bloques sólidos de cobertura
    for (const block of PVP_ARENA_COVER_BLOCKS) {
      const dx = x - block.x;
      const dy = y - block.y;
      const dist = Math.hypot(dx, dy);
      const avoidRadius =
        block.radius + PVP_PLAYER_RADIUS + this.profile.obstacleAvoidanceLookaheadPx;

      if (dist > 0.001 && dist < avoidRadius) {
        const proximity = (avoidRadius - dist) / avoidRadius;
        const nx = dx / dist;
        const ny = dy / dist;

        // Empuje radial hacia afuera + componente tangencial para bordear sin atascarse
        const tx = -ny * this.strafeSign;
        const ty = nx * this.strafeSign;

        steerX += nx * proximity * 1.65 + tx * proximity * 0.95;
        steerY += ny * proximity * 1.65 + ty * proximity * 0.95;
      }
    }

    const norm = normalizeVector(steerX, steerY);
    if (norm.length <= 0.001) {
      return { x: 0, y: 0 };
    }
    return {
      x: clamp(norm.x, -1, 1),
      y: clamp(norm.y, -1, 1),
    };
  }
}
