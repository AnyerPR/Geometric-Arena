/**
 * ARENA MEDIEVAL — MOTOR DE COMBATE AUTORITATIVO COMPARTIDO
 *
 * Motor determinista ejecutado exclusivamente en el servidor (`MedievalArenaRoom`)
 * y en suites de pruebas automatizadas (sin dependencias de DOM ni Phaser).
 *
 * Garantías competitivas:
 *  - Validación 100% autoritativa de movimiento, límites elípticos del coliseo,
 *    colisiones con pilares y separación entre gladiadores.
 *  - Detección geométrica exacta de alcance (`reachPx`) y cono/estocada (`arcDeg`)
 *    por arma, con `attackId` único por golpe para impedir impactos duplicados.
 *  - Enfriamiento de ataque estricto respetando `MEDIEVAL_MIN_ATTACK_COOLDOWN_MS`.
 *  - Escudo activo direccional (`blocking`) con resistencia de guardia, mitigación
 *    del 55% y ruptura de guardia si se abusa del bloqueo.
 *  - Secuenciación de entradas (`lastProcessedInputSeq`) y watchdog de parada
 *    automática ante pérdida de paquetes para evitar movimiento involuntario.
 */

import {
  MEDIEVAL_ARENA_OBSTACLES,
  MEDIEVAL_ATTACKING_MOVE_MULTIPLIER,
  MEDIEVAL_BLOCKING_MOVE_MULTIPLIER,
  MEDIEVAL_COLISEUM_CENTER_X,
  MEDIEVAL_COLISEUM_CENTER_Y,
  MEDIEVAL_COMBAT_RX,
  MEDIEVAL_COMBAT_RY,
  MEDIEVAL_GLADIATOR_RADIUS,
  MEDIEVAL_GUARD_BLOCK_DAMAGE_REDUCTION,
  MEDIEVAL_GUARD_BLOCK_HALF_ANGLE_RAD,
  MEDIEVAL_GUARD_BREAK_STUN_MS,
  MEDIEVAL_GUARD_DRAIN_PER_SEC,
  MEDIEVAL_GUARD_MAX_STAMINA,
  MEDIEVAL_GUARD_MIN_STAMINA_TO_RAISE,
  MEDIEVAL_GUARD_REGEN_DELAY_MS,
  MEDIEVAL_GUARD_REGEN_PER_SEC,
  MEDIEVAL_KNOCKBACK_DECAY_PER_SEC,
  MEDIEVAL_MATCH_DURATION_MS,
  MEDIEVAL_PREMATCH_COUNTDOWN_MS,
  MEDIEVAL_RESPAWN_DELAY_MS,
  MEDIEVAL_SPAWN_POINTS,
  MEDIEVAL_SPAWN_PROTECTION_MS,
  MEDIEVAL_STAGGER_MOVE_MULTIPLIER,
  MEDIEVAL_TARGET_KILLS,
  computeGladiatorDerivedStats,
  getMedievalWeaponSpec,
  type GladiatorAttributeAllocation,
  type GladiatorColorId,
  type GladiatorDerivedCombatStats,
  type MedievalAttackHintMessage,
  type MedievalAttackPhase,
  type MedievalClientInputMessage,
  type MedievalCombatEventPayload,
  type MedievalMatchOutcome,
  type MedievalPhase,
  type MedievalWeaponId,
} from '../config/MedievalArenaConfig';
import { clamp } from '../math/GeometryMath';
import { normalizeAngleRad } from '../math/PlayerPhysicsMath';

export interface MedievalGladiatorState {
  readonly sessionId: string;
  readonly accountId: string;
  readonly isAuthenticated: boolean;
  readonly slotIndex: 0 | 1;
  name: string;
  colorId: GladiatorColorId;
  level: number;
  weaponId: MedievalWeaponId;
  attributes: GladiatorAttributeAllocation;
  derived: GladiatorDerivedCombatStats;
  connected: boolean;

  x: number;
  y: number;
  vx: number;
  vy: number;
  knockbackVx: number;
  knockbackVy: number;
  aimAngle: number;

  hp: number;
  maxHp: number;
  guardStamina: number;
  maxGuardStamina: number;
  blocking: boolean;
  guardRegenDelayMs: number;
  guardBrokenRemainingMs: number;
  staggerRemainingMs: number;

  alive: boolean;
  respawnRemainingMs: number;
  spawnProtectionRemainingMs: number;

  attackPhase: MedievalAttackPhase;
  attackPhaseRemainingMs: number;
  attackCooldownRemainingMs: number;
  attackAngle: number;
  currentAttackId: number;
  hitTargetSessionIdsInCurrentAttack: Set<string>;
  hitFlashRemainingMs: number;

  kills: number;
  deaths: number;
  damageDealt: number;
  blocksLanded: number;
  lastProcessedInputSeq: number;
}

export interface MedievalInputTrackingState {
  moveX: number;
  moveY: number;
  aimAngle: number;
  blocking: boolean;
  attacking: boolean;
  lastSeq: number;
  lastInputAtElapsedMs: number;
  staleInputsDiscarded: number;
  inputTimeoutStops: number;
  forfeited: boolean;
}

export interface AddMedievalParticipantOptions {
  readonly sessionId: string;
  readonly accountId: string;
  readonly isAuthenticated: boolean;
  readonly slotIndex: 0 | 1;
  readonly name: string;
  readonly colorId: GladiatorColorId;
  readonly level: number;
  readonly weaponId: MedievalWeaponId;
  readonly attributes: GladiatorAttributeAllocation;
}

export interface MedievalMatchEngineCallbacks {
  readonly inputTimeoutMs?: number;
  readonly onCombatEvent?: (event: MedievalCombatEventPayload) => void;
  readonly onMatchEnd?: (
    reason: 'TIME_EXPIRED' | 'TARGET_KILLS_REACHED' | 'OPPONENT_LEFT'
  ) => void;
}

export function resolveMedievalColiseumBounds(
  x: number,
  y: number,
  radius: number
): { readonly x: number; readonly y: number } {
  const usableRx = Math.max(80, MEDIEVAL_COMBAT_RX - radius);
  const usableRy = Math.max(80, MEDIEVAL_COMBAT_RY - radius);
  let dx = x - MEDIEVAL_COLISEUM_CENTER_X;
  let dy = y - MEDIEVAL_COLISEUM_CENTER_Y;
  const normSq = (dx * dx) / (usableRx * usableRx) + (dy * dy) / (usableRy * usableRy);
  if (normSq > 1) {
    const inv = 1 / Math.sqrt(normSq);
    dx *= inv;
    dy *= inv;
  }

  let rx = MEDIEVAL_COLISEUM_CENTER_X + dx;
  let ry = MEDIEVAL_COLISEUM_CENTER_Y + dy;

  for (const obs of MEDIEVAL_ARENA_OBSTACLES) {
    const ox = rx - obs.x;
    const oy = ry - obs.y;
    const minDist = obs.radius + radius;
    const distSq = ox * ox + oy * oy;
    if (distSq < minDist * minDist) {
      const dist = Math.sqrt(distSq);
      if (dist > 0.0001) {
        rx = obs.x + (ox / dist) * minDist;
        ry = obs.y + (oy / dist) * minDist;
      } else {
        rx = obs.x + minDist;
      }
    }
  }

  // Rechequeo ligero de elipse exterior por si un obstáculo empujó hacia afuera
  dx = rx - MEDIEVAL_COLISEUM_CENTER_X;
  dy = ry - MEDIEVAL_COLISEUM_CENTER_Y;
  const normSq2 = (dx * dx) / (usableRx * usableRx) + (dy * dy) / (usableRy * usableRy);
  if (normSq2 > 1) {
    const inv = 1 / Math.sqrt(normSq2);
    rx = MEDIEVAL_COLISEUM_CENTER_X + dx * inv;
    ry = MEDIEVAL_COLISEUM_CENTER_Y + dy * inv;
  }

  return { x: rx, y: ry };
}

export function shortestAngleDiffRad(a: number, b: number): number {
  let diff = (a - b) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export function resolveMedievalOutcomesForPair(
  a: { readonly sessionId: string; readonly kills: number; readonly forfeited: boolean },
  b: { readonly sessionId: string; readonly kills: number; readonly forfeited: boolean }
): {
  readonly outcomeType: 'WIN' | 'DRAW';
  readonly winnerSessionId: string;
  readonly bySessionId: Readonly<Record<string, MedievalMatchOutcome>>;
} {
  if (a.forfeited && !b.forfeited) {
    return {
      outcomeType: 'WIN',
      winnerSessionId: b.sessionId,
      bySessionId: { [a.sessionId]: 'LOSS', [b.sessionId]: 'WIN' },
    };
  }
  if (b.forfeited && !a.forfeited) {
    return {
      outcomeType: 'WIN',
      winnerSessionId: a.sessionId,
      bySessionId: { [a.sessionId]: 'WIN', [b.sessionId]: 'LOSS' },
    };
  }
  if (a.kills > b.kills) {
    return {
      outcomeType: 'WIN',
      winnerSessionId: a.sessionId,
      bySessionId: { [a.sessionId]: 'WIN', [b.sessionId]: 'LOSS' },
    };
  }
  if (b.kills > a.kills) {
    return {
      outcomeType: 'WIN',
      winnerSessionId: b.sessionId,
      bySessionId: { [a.sessionId]: 'LOSS', [b.sessionId]: 'WIN' },
    };
  }
  return {
    outcomeType: 'DRAW',
    winnerSessionId: '',
    bySessionId: { [a.sessionId]: 'DRAW', [b.sessionId]: 'DRAW' },
  };
}

export class MedievalMatchEngine {
  public readonly matchId: string;
  public phase: MedievalPhase = 'MATCHMAKING';
  public remainingTimeMs: number = MEDIEVAL_MATCH_DURATION_MS;
  public countdownRemainingMs: number = MEDIEVAL_PREMATCH_COUNTDOWN_MS;
  public elapsedMs: number = 0;

  public readonly gladiators = new Map<string, MedievalGladiatorState>();
  public readonly inputs = new Map<string, MedievalInputTrackingState>();

  private readonly inputTimeoutMs: number;
  private readonly onCombatEvent?: (event: MedievalCombatEventPayload) => void;
  private readonly onMatchEnd?: (
    reason: 'TIME_EXPIRED' | 'TARGET_KILLS_REACHED' | 'OPPONENT_LEFT'
  ) => void;
  private nextAttackId = 1;
  private endNotified = false;

  constructor(matchId: string, callbacks?: MedievalMatchEngineCallbacks) {
    this.matchId = matchId;
    this.inputTimeoutMs = callbacks?.inputTimeoutMs ?? 420;
    this.onCombatEvent = callbacks?.onCombatEvent;
    this.onMatchEnd = callbacks?.onMatchEnd;
  }

  public addParticipant(opts: AddMedievalParticipantOptions): MedievalGladiatorState {
    const derived = computeGladiatorDerivedStats(opts.attributes, opts.weaponId);
    const spawn = MEDIEVAL_SPAWN_POINTS[opts.slotIndex];

    const state: MedievalGladiatorState = {
      sessionId: opts.sessionId,
      accountId: opts.accountId,
      isAuthenticated: opts.isAuthenticated,
      slotIndex: opts.slotIndex,
      name: opts.name,
      colorId: opts.colorId,
      level: opts.level,
      weaponId: opts.weaponId,
      attributes: { ...opts.attributes },
      derived,
      connected: true,

      x: spawn.x,
      y: spawn.y,
      vx: 0,
      vy: 0,
      knockbackVx: 0,
      knockbackVy: 0,
      aimAngle: spawn.aimAngle,

      hp: derived.maxHp,
      maxHp: derived.maxHp,
      guardStamina: MEDIEVAL_GUARD_MAX_STAMINA,
      maxGuardStamina: MEDIEVAL_GUARD_MAX_STAMINA,
      blocking: false,
      guardRegenDelayMs: 0,
      guardBrokenRemainingMs: 0,
      staggerRemainingMs: 0,

      alive: true,
      respawnRemainingMs: 0,
      spawnProtectionRemainingMs: 0,

      attackPhase: 'IDLE',
      attackPhaseRemainingMs: 0,
      attackCooldownRemainingMs: 0,
      attackAngle: spawn.aimAngle,
      currentAttackId: 0,
      hitTargetSessionIdsInCurrentAttack: new Set<string>(),
      hitFlashRemainingMs: 0,

      kills: 0,
      deaths: 0,
      damageDealt: 0,
      blocksLanded: 0,
      lastProcessedInputSeq: 0,
    };

    this.gladiators.set(opts.sessionId, state);
    this.inputs.set(opts.sessionId, {
      moveX: 0,
      moveY: 0,
      aimAngle: spawn.aimAngle,
      blocking: false,
      attacking: false,
      lastSeq: 0,
      lastInputAtElapsedMs: this.elapsedMs,
      staleInputsDiscarded: 0,
      inputTimeoutStops: 0,
      forfeited: false,
    });

    return state;
  }

  public removeParticipant(sessionId: string): void {
    this.gladiators.delete(sessionId);
    this.inputs.delete(sessionId);
  }

  public startCountdown(): void {
    this.phase = 'COUNTDOWN';
    this.countdownRemainingMs = MEDIEVAL_PREMATCH_COUNTDOWN_MS;
    this.remainingTimeMs = MEDIEVAL_MATCH_DURATION_MS;
    this.gladiators.forEach((g) => {
      const spawn = MEDIEVAL_SPAWN_POINTS[g.slotIndex];
      g.x = spawn.x;
      g.y = spawn.y;
      g.vx = 0;
      g.vy = 0;
      g.knockbackVx = 0;
      g.knockbackVy = 0;
      g.aimAngle = spawn.aimAngle;
      g.hp = g.maxHp;
      g.guardStamina = g.maxGuardStamina;
      g.blocking = false;
      g.alive = true;
      g.attackPhase = 'IDLE';
      g.attackPhaseRemainingMs = 0;
      g.attackCooldownRemainingMs = 0;
      g.spawnProtectionRemainingMs = 0;
      g.guardBrokenRemainingMs = 0;
      g.staggerRemainingMs = 0;
    });
  }

  public setParticipantInput(
    sessionId: string,
    input: MedievalClientInputMessage
  ): boolean {
    const g = this.gladiators.get(sessionId);
    const track = this.inputs.get(sessionId);
    if (!g || !track) return false;

    const seq = Math.max(0, Math.floor(input.seq));
    if (seq > 0 && seq < track.lastSeq) {
      track.staleInputsDiscarded += 1;
      return false;
    }

    if (seq > track.lastSeq) {
      track.lastSeq = seq;
      g.lastProcessedInputSeq = seq;
    }

    track.moveX = clamp(input.moveX, -1, 1);
    track.moveY = clamp(input.moveY, -1, 1);
    track.aimAngle = normalizeAngleRad(input.aimAngle);
    track.blocking = input.blocking === true;
    track.attacking = input.attacking === true;
    track.lastInputAtElapsedMs = this.elapsedMs;

    if (this.phase === 'IN_GAME' && track.attacking) {
      this.tryStartAttack(g, track.aimAngle);
    }

    return true;
  }

  public clearParticipantInput(sessionId: string): void {
    const track = this.inputs.get(sessionId);
    const g = this.gladiators.get(sessionId);
    if (track) {
      track.moveX = 0;
      track.moveY = 0;
      track.blocking = false;
      track.attacking = false;
      track.lastInputAtElapsedMs = this.elapsedMs;
    }
    if (g) {
      g.vx = 0;
      g.vy = 0;
      g.blocking = false;
    }
  }

  public requestAttack(
    sessionId: string,
    hint?: MedievalAttackHintMessage
  ): boolean {
    if (this.phase !== 'IN_GAME') return false;
    const g = this.gladiators.get(sessionId);
    const track = this.inputs.get(sessionId);
    if (!g || !track) return false;

    if (hint?.seq !== undefined && hint.seq > track.lastSeq) {
      track.lastSeq = hint.seq;
      g.lastProcessedInputSeq = hint.seq;
    }

    const aimAngle =
      hint?.aimAngle !== undefined && Number.isFinite(hint.aimAngle)
        ? normalizeAngleRad(hint.aimAngle)
        : track.aimAngle;
    track.aimAngle = aimAngle;
    track.lastInputAtElapsedMs = this.elapsedMs;

    return this.tryStartAttack(g, aimAngle);
  }

  public getInputDiagnostics(sessionId: string): {
    readonly staleInputsDiscarded: number;
    readonly inputTimeoutStops: number;
  } {
    const t = this.inputs.get(sessionId);
    return {
      staleInputsDiscarded: t?.staleInputsDiscarded ?? 0,
      inputTimeoutStops: t?.inputTimeoutStops ?? 0,
    };
  }

  public markForfeitAndFinish(sessionId: string): void {
    const track = this.inputs.get(sessionId);
    if (track) {
      track.forfeited = true;
      track.moveX = 0;
      track.moveY = 0;
      track.blocking = false;
      track.attacking = false;
    }
    this.finishMatch('OPPONENT_LEFT');
  }

  public forceExpireTimerForTest(): void {
    this.remainingTimeMs = 0;
    this.finishMatch('TIME_EXPIRED');
  }

  public step(deltaMs: number): void {
    const dtMs = Math.max(0, Math.min(100, deltaMs));
    if (dtMs <= 0) return;
    this.elapsedMs += dtMs;

    if (this.phase === 'MATCHMAKING' || this.phase === 'FINISHED') {
      return;
    }

    if (this.phase === 'COUNTDOWN') {
      this.countdownRemainingMs = Math.max(0, this.countdownRemainingMs - dtMs);
      if (this.countdownRemainingMs <= 0) {
        this.phase = 'IN_GAME';
      }
      return;
    }

    // Fase IN_GAME
    this.remainingTimeMs = Math.max(0, this.remainingTimeMs - dtMs);
    const dtSec = dtMs / 1000;

    // 1. Actualizar temporizadores, watchdog de entrada, defensa y movimiento
    this.gladiators.forEach((g) => {
      const track = this.inputs.get(g.sessionId);
      if (!track) return;

      // Watchdog anti-deriva: si no llegan paquetes válidos dentro del intervalo, detener movimiento
      const sinceInputMs = this.elapsedMs - track.lastInputAtElapsedMs;
      if (
        sinceInputMs > this.inputTimeoutMs &&
        (Math.abs(track.moveX) > 0.01 ||
          Math.abs(track.moveY) > 0.01 ||
          track.attacking)
      ) {
        track.moveX = 0;
        track.moveY = 0;
        track.attacking = false;
        track.blocking = false;
        track.inputTimeoutStops += 1;
      }

      if (g.hitFlashRemainingMs > 0) {
        g.hitFlashRemainingMs = Math.max(0, g.hitFlashRemainingMs - dtMs);
      }
      if (g.spawnProtectionRemainingMs > 0) {
        g.spawnProtectionRemainingMs = Math.max(
          0,
          g.spawnProtectionRemainingMs - dtMs
        );
      }
      if (g.attackCooldownRemainingMs > 0) {
        g.attackCooldownRemainingMs = Math.max(
          0,
          g.attackCooldownRemainingMs - dtMs
        );
      }
      if (g.guardBrokenRemainingMs > 0) {
        g.guardBrokenRemainingMs = Math.max(0, g.guardBrokenRemainingMs - dtMs);
      }
      if (g.staggerRemainingMs > 0) {
        g.staggerRemainingMs = Math.max(0, g.staggerRemainingMs - dtMs);
      }
      if (g.guardRegenDelayMs > 0) {
        g.guardRegenDelayMs = Math.max(0, g.guardRegenDelayMs - dtMs);
      }

      // Gestión de reaparición si fue eliminado
      if (!g.alive) {
        g.vx = 0;
        g.vy = 0;
        g.blocking = false;
        g.attackPhase = 'IDLE';
        g.respawnRemainingMs = Math.max(0, g.respawnRemainingMs - dtMs);
        if (g.respawnRemainingMs <= 0) {
          this.respawnGladiator(g);
        }
        return;
      }

      // Apuntado (durante el ataque activo se bloquea en el ángulo del golpe para evitar giros 360 instantáneos)
      if (g.attackPhase === 'IDLE' || g.attackPhase === 'RECOVERY') {
        g.aimAngle = track.aimAngle;
      }

      // Si el jugador mantiene pulsado atacar y terminó el cooldown, iniciar nuevo ataque
      if (track.attacking && g.attackPhase === 'IDLE') {
        this.tryStartAttack(g, track.aimAngle);
      }

      // Estado de bloqueo activo con escudo
      const wantsBlock =
        track.blocking &&
        g.attackPhase === 'IDLE' &&
        g.guardBrokenRemainingMs <= 0 &&
        (g.blocking
          ? g.guardStamina > 0.5
          : g.guardStamina >= MEDIEVAL_GUARD_MIN_STAMINA_TO_RAISE);

      if (wantsBlock) {
        g.blocking = true;
        g.guardStamina = Math.max(
          0,
          g.guardStamina - MEDIEVAL_GUARD_DRAIN_PER_SEC * dtSec
        );
        g.guardRegenDelayMs = MEDIEVAL_GUARD_REGEN_DELAY_MS;
        if (g.guardStamina <= 0) {
          g.blocking = false;
        }
      } else {
        g.blocking = false;
        if (g.guardRegenDelayMs <= 0 && g.guardBrokenRemainingMs <= 0) {
          g.guardStamina = Math.min(
            g.maxGuardStamina,
            g.guardStamina + MEDIEVAL_GUARD_REGEN_PER_SEC * dtSec
          );
        }
      }

      // Movimiento y empuje (knockback)
      let speedMult = 1.0;
      if (g.blocking) speedMult *= MEDIEVAL_BLOCKING_MOVE_MULTIPLIER;
      if (g.attackPhase !== 'IDLE') speedMult *= MEDIEVAL_ATTACKING_MOVE_MULTIPLIER;
      if (g.staggerRemainingMs > 0 || g.guardBrokenRemainingMs > 0) {
        speedMult *= MEDIEVAL_STAGGER_MOVE_MULTIPLIER;
      }

      let mx = track.moveX;
      let my = track.moveY;
      const mag = Math.hypot(mx, my);
      if (mag > 1) {
        mx /= mag;
        my /= mag;
      } else if (mag < 0.04) {
        mx = 0;
        my = 0;
      }

      const desiredVx = mx * g.derived.moveSpeedPxPerSec * speedMult;
      const desiredVy = my * g.derived.moveSpeedPxPerSec * speedMult;

      g.vx = desiredVx + g.knockbackVx;
      g.vy = desiredVy + g.knockbackVy;

      const decay = Math.exp(-MEDIEVAL_KNOCKBACK_DECAY_PER_SEC * dtSec);
      g.knockbackVx *= decay;
      g.knockbackVy *= decay;
      if (Math.hypot(g.knockbackVx, g.knockbackVy) < 4) {
        g.knockbackVx = 0;
        g.knockbackVy = 0;
      }

      const nextPos = resolveMedievalColiseumBounds(
        g.x + g.vx * dtSec,
        g.y + g.vy * dtSec,
        MEDIEVAL_GLADIATOR_RADIUS
      );
      g.x = nextPos.x;
      g.y = nextPos.y;
    });

    // 2. Separación física entre gladiadores vivos
    this.resolveGladiatorCollisions();

    // 3. Avanzar máquina de estados de ataque y evaluar impactos en ventana ACTIVE
    this.gladiators.forEach((g) => {
      if (!g.alive || g.attackPhase === 'IDLE') return;
      this.stepGladiatorAttack(g, dtMs);
    });

    // 4. Comprobar condiciones de victoria
    if (this.phase === 'IN_GAME') {
      let reachedKills = false;
      this.gladiators.forEach((g) => {
        if (g.kills >= MEDIEVAL_TARGET_KILLS) {
          reachedKills = true;
        }
      });
      if (reachedKills) {
        this.finishMatch('TARGET_KILLS_REACHED');
        return;
      }
      if (this.remainingTimeMs <= 0) {
        this.finishMatch('TIME_EXPIRED');
      }
    }
  }

  private tryStartAttack(g: MedievalGladiatorState, aimAngle: number): boolean {
    if (!g.alive) return false;
    if (g.attackPhase !== 'IDLE') return false;
    if (g.attackCooldownRemainingMs > 0) return false;
    if (g.guardBrokenRemainingMs > 0) return false;

    const weapon = getMedievalWeaponSpec(g.weaponId);
    g.blocking = false;
    g.aimAngle = aimAngle;
    g.attackAngle = aimAngle;
    g.attackPhase = 'WINDUP';
    g.attackPhaseRemainingMs = weapon.windupMs;
    g.attackCooldownRemainingMs = g.derived.attackCooldownMs;
    g.currentAttackId = this.nextAttackId++;
    g.hitTargetSessionIdsInCurrentAttack.clear();

    // Pequeño paso hacia adelante al iniciar estocada/golpe (lunge táctico)
    const lungeForce = weapon.attackStyle === 'THRUST' ? 115 : 65;
    g.knockbackVx += Math.cos(aimAngle) * lungeForce;
    g.knockbackVy += Math.sin(aimAngle) * lungeForce;

    this.onCombatEvent?.({
      type: 'ATTACK_SWING',
      x: g.x,
      y: g.y,
      angle: aimAngle,
      attackerSessionId: g.sessionId,
      weaponId: g.weaponId,
      attackId: g.currentAttackId,
    });

    return true;
  }

  private stepGladiatorAttack(g: MedievalGladiatorState, dtMs: number): void {
    const weapon = getMedievalWeaponSpec(g.weaponId);
    let remaining = dtMs;

    while (remaining > 0 && g.attackPhase !== 'IDLE') {
      if (g.attackPhase === 'ACTIVE') {
        this.evaluateAttackHits(g);
      }

      if (remaining < g.attackPhaseRemainingMs) {
        g.attackPhaseRemainingMs -= remaining;
        remaining = 0;
        break;
      }

      remaining -= g.attackPhaseRemainingMs;
      if (g.attackPhase === 'WINDUP') {
        g.attackPhase = 'ACTIVE';
        g.attackPhaseRemainingMs = weapon.activeMs;
        this.evaluateAttackHits(g);
      } else if (g.attackPhase === 'ACTIVE') {
        g.attackPhase = 'RECOVERY';
        g.attackPhaseRemainingMs = weapon.recoveryMs;
      } else {
        g.attackPhase = 'IDLE';
        g.attackPhaseRemainingMs = 0;
      }
    }
  }

  private evaluateAttackHits(attacker: MedievalGladiatorState): void {
    const weapon = getMedievalWeaponSpec(attacker.weaponId);
    const maxHitDist = weapon.reachPx + MEDIEVAL_GLADIATOR_RADIUS;
    const halfArcRad = ((weapon.arcDeg * Math.PI) / 180) * 0.5;

    this.gladiators.forEach((target) => {
      if (target.sessionId === attacker.sessionId) return;
      if (!target.alive) return;
      if (target.spawnProtectionRemainingMs > 0) return;
      if (attacker.hitTargetSessionIdsInCurrentAttack.has(target.sessionId)) {
        return; // Bloqueo estricto anti doble golpe en el mismo ataque
      }

      const dx = target.x - attacker.x;
      const dy = target.y - attacker.y;
      const dist = Math.hypot(dx, dy);
      if (dist > maxHitDist) return;

      // Comprobar que el objetivo esté dentro del ángulo/cono real del arma
      if (dist > 4) {
        const angleToTarget = Math.atan2(dy, dx);
        const angleDiff = Math.abs(
          shortestAngleDiffRad(angleToTarget, attacker.attackAngle)
        );
        // En distancia cuerpo a cuerpo muy pegada, permitir leve margen angular
        const closeBonus = dist < MEDIEVAL_GLADIATOR_RADIUS * 1.9 ? 0.35 : 0;
        if (angleDiff > halfArcRad + closeBonus) {
          return;
        }
      }

      // Impacto confirmado por el servidor
      attacker.hitTargetSessionIdsInCurrentAttack.add(target.sessionId);

      // Comprobar si el objetivo está bloqueando de frente hacia el atacante
      const angleFromTargetToAttacker = Math.atan2(
        attacker.y - target.y,
        attacker.x - target.x
      );
      const facingDiff = Math.abs(
        shortestAngleDiffRad(angleFromTargetToAttacker, target.aimAngle)
      );
      const isFrontalBlock =
        target.blocking &&
        target.guardStamina > 0 &&
        facingDiff <= MEDIEVAL_GUARD_BLOCK_HALF_ANGLE_RAD;

      // Daño base con atributo ATAQUE del atacante y reducción pasiva DEFENSA del defensor
      const rawDamage = attacker.derived.damagePerHit;
      const afterPassiveDefense = rawDamage * (1 - target.derived.defenseReduction);

      let finalDamage: number;
      if (isFrontalBlock) {
        finalDamage = Math.max(
          1,
          Math.round(
            afterPassiveDefense * (1 - MEDIEVAL_GUARD_BLOCK_DAMAGE_REDUCTION)
          )
        );
        target.guardStamina = Math.max(
          0,
          target.guardStamina - weapon.guardDamage
        );
        target.guardRegenDelayMs = MEDIEVAL_GUARD_REGEN_DELAY_MS;
        target.blocksLanded += 1;

        if (target.guardStamina <= 0) {
          target.blocking = false;
          target.guardBrokenRemainingMs = MEDIEVAL_GUARD_BREAK_STUN_MS;
          this.onCombatEvent?.({
            type: 'GUARD_BROKEN',
            x: target.x,
            y: target.y,
            attackerSessionId: attacker.sessionId,
            targetSessionId: target.sessionId,
            weaponId: attacker.weaponId,
            attackId: attacker.currentAttackId,
          });
        }
      } else {
        finalDamage = Math.max(1, Math.round(afterPassiveDefense));
        if (weapon.staggerOnHitMs > 0) {
          target.staggerRemainingMs = Math.max(
            target.staggerRemainingMs,
            weapon.staggerOnHitMs
          );
        }
      }

      target.hp = Math.max(0, target.hp - finalDamage);
      target.hitFlashRemainingMs = 180;
      attacker.damageDealt += finalDamage;

      // Empuje (knockback) reducido si se bloqueó con escudo
      const pushDirX = dist > 0.001 ? dx / dist : Math.cos(attacker.attackAngle);
      const pushDirY = dist > 0.001 ? dy / dist : Math.sin(attacker.attackAngle);
      const kbMult = isFrontalBlock ? 0.52 : 1.0;
      target.knockbackVx += pushDirX * weapon.knockbackSpeed * kbMult;
      target.knockbackVy += pushDirY * weapon.knockbackSpeed * kbMult;

      const hitX = (attacker.x + target.x) * 0.5;
      const hitY = (attacker.y + target.y) * 0.5;

      this.onCombatEvent?.({
        type: isFrontalBlock ? 'HIT_BLOCKED' : 'HIT_LANDED',
        x: hitX,
        y: hitY,
        angle: attacker.attackAngle,
        attackerSessionId: attacker.sessionId,
        targetSessionId: target.sessionId,
        weaponId: attacker.weaponId,
        damage: finalDamage,
        blocked: isFrontalBlock,
        attackId: attacker.currentAttackId,
      });

      if (target.hp <= 0) {
        this.eliminateGladiator(attacker, target);
      }
    });
  }

  private eliminateGladiator(
    attacker: MedievalGladiatorState,
    target: MedievalGladiatorState
  ): void {
    target.alive = false;
    target.hp = 0;
    target.blocking = false;
    target.attackPhase = 'IDLE';
    target.attackPhaseRemainingMs = 0;
    target.respawnRemainingMs = MEDIEVAL_RESPAWN_DELAY_MS;
    target.deaths += 1;
    attacker.kills += 1;

    this.onCombatEvent?.({
      type: 'GLADIATOR_ELIMINATED',
      x: target.x,
      y: target.y,
      attackerSessionId: attacker.sessionId,
      targetSessionId: target.sessionId,
      weaponId: attacker.weaponId,
    });
  }

  private respawnGladiator(g: MedievalGladiatorState): void {
    // Reaparecer en el punto más alejado del rival para evitar spawn-kills
    let opponent: MedievalGladiatorState | null = null;
    this.gladiators.forEach((other) => {
      if (other.sessionId !== g.sessionId) {
        opponent = other;
      }
    });

    let chosenSpawn = MEDIEVAL_SPAWN_POINTS[g.slotIndex];
    if (opponent) {
      const opp = opponent as MedievalGladiatorState;
      const d0 = Math.hypot(
        MEDIEVAL_SPAWN_POINTS[0].x - opp.x,
        MEDIEVAL_SPAWN_POINTS[0].y - opp.y
      );
      const d1 = Math.hypot(
        MEDIEVAL_SPAWN_POINTS[1].x - opp.x,
        MEDIEVAL_SPAWN_POINTS[1].y - opp.y
      );
      chosenSpawn = d0 >= d1 ? MEDIEVAL_SPAWN_POINTS[0] : MEDIEVAL_SPAWN_POINTS[1];
    }

    g.alive = true;
    g.hp = g.maxHp;
    g.guardStamina = g.maxGuardStamina;
    g.x = chosenSpawn.x;
    g.y = chosenSpawn.y;
    g.vx = 0;
    g.vy = 0;
    g.knockbackVx = 0;
    g.knockbackVy = 0;
    g.aimAngle = chosenSpawn.aimAngle;
    g.blocking = false;
    g.attackPhase = 'IDLE';
    g.attackPhaseRemainingMs = 0;
    g.attackCooldownRemainingMs = 0;
    g.guardBrokenRemainingMs = 0;
    g.staggerRemainingMs = 0;
    g.spawnProtectionRemainingMs = MEDIEVAL_SPAWN_PROTECTION_MS;

    this.onCombatEvent?.({
      type: 'GLADIATOR_RESPAWNED',
      x: g.x,
      y: g.y,
      targetSessionId: g.sessionId,
    });
  }

  private resolveGladiatorCollisions(): void {
    const aliveList: MedievalGladiatorState[] = [];
    this.gladiators.forEach((g) => {
      if (g.alive) aliveList.push(g);
    });
    if (aliveList.length < 2) return;

    const minDist = MEDIEVAL_GLADIATOR_RADIUS * 2;
    for (let i = 0; i < aliveList.length; i++) {
      for (let j = i + 1; j < aliveList.length; j++) {
        const a = aliveList[i];
        const b = aliveList[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const distSq = dx * dx + dy * dy;
        if (distSq < minDist * minDist) {
          const dist = Math.sqrt(distSq);
          const nx = dist > 0.0001 ? dx / dist : 1;
          const ny = dist > 0.0001 ? dy / dist : 0;
          const overlap = (minDist - dist) * 0.5;
          const posA = resolveMedievalColiseumBounds(
            a.x - nx * overlap,
            a.y - ny * overlap,
            MEDIEVAL_GLADIATOR_RADIUS
          );
          const posB = resolveMedievalColiseumBounds(
            b.x + nx * overlap,
            b.y + ny * overlap,
            MEDIEVAL_GLADIATOR_RADIUS
          );
          a.x = posA.x;
          a.y = posA.y;
          b.x = posB.x;
          b.y = posB.y;
        }
      }
    }
  }

  private finishMatch(
    reason: 'TIME_EXPIRED' | 'TARGET_KILLS_REACHED' | 'OPPONENT_LEFT'
  ): void {
    if (this.endNotified) return;
    this.endNotified = true;
    this.phase = 'FINISHED';
    this.gladiators.forEach((g) => {
      g.vx = 0;
      g.vy = 0;
      g.blocking = false;
      g.attackPhase = 'IDLE';
    });
    this.onMatchEnd?.(reason);
  }
}
