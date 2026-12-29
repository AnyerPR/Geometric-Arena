/**
 * ARENA MEDIEVAL — MOTOR DE COMBATE AUTORITATIVO COMPARTIDO
 *
 * Motor determinista ejecutado en el servidor (`MedievalArenaRoom`), en el simulador local
 * de Entrenamiento Medieval y en suites de pruebas automatizadas (sin dependencias de DOM ni Phaser).
 *
 * Garantías competitivas:
 *  - Validación 100% autoritativa de movimiento, límites elípticos del coliseo,
 *    colisiones con pilares y separación entre gladiadores.
 *  - 3 tipos de ataque por arma (`NORMAL`, `HEAVY` Nv.5, `SPECIAL` Nv.12) con bloqueos estrictos
 *    para impedir el uso online de habilidades no desbloqueadas.
 *  - Pulsos de impacto independientes para combos/ráfagas (`pulseCount`) con `attackId` único
 *    y deduplicación por pulso para evitar impactos duplicados o fantasma.
 *  - Esquiva táctica (`DODGE`) con ventana de invulnerabilidad y coste de resistencia.
 *  - Celebración entre rondas (`ROUND_CELEBRATION` ~1.65 s + cuenta regresiva `COUNTDOWN` previa
 *    a la siguiente ronda): detiene el combate de inmediato, congela acciones y evita bajas duplicadas.
 *  - Secuenciación de entradas (`lastProcessedInputSeq`) y watchdog anti-deriva.
 */

import {
  MEDIEVAL_ARENA_OBSTACLES,
  MEDIEVAL_ATTACKING_MOVE_MULTIPLIER,
  MEDIEVAL_BLOCKING_MOVE_MULTIPLIER,
  MEDIEVAL_BOW_CHARGE_CONFIG,
  MEDIEVAL_COLISEUM_CENTER_X,
  MEDIEVAL_COLISEUM_CENTER_Y,
  MEDIEVAL_COMBAT_RX,
  MEDIEVAL_COMBAT_RY,
  MEDIEVAL_COMBO_DAMAGE_MULTIPLIERS,
  MEDIEVAL_COMBO_WINDOW_MS,
  MEDIEVAL_DODGE_COOLDOWN_MS,
  MEDIEVAL_DODGE_IMPULSE_SPEED,
  MEDIEVAL_DODGE_INVULN_MS,
  MEDIEVAL_DODGE_STAMINA_COST,
  MEDIEVAL_GLADIATOR_RADIUS,
  MEDIEVAL_GUARD_BLOCK_DAMAGE_REDUCTION,
  MEDIEVAL_GUARD_BLOCK_HALF_ANGLE_RAD,
  MEDIEVAL_GUARD_BREAK_STUN_MS,
  MEDIEVAL_GUARD_DRAIN_PER_SEC,
  MEDIEVAL_GUARD_MAX_STAMINA,
  MEDIEVAL_GUARD_MIN_STAMINA_TO_RAISE,
  MEDIEVAL_GUARD_REGEN_DELAY_MS,
  MEDIEVAL_GUARD_REGEN_PER_SEC,
  MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL,
  MEDIEVAL_KNOCKBACK_DECAY_PER_SEC,
  MEDIEVAL_MATCH_DURATION_MS,
  MEDIEVAL_PREMATCH_COUNTDOWN_MS,
  MEDIEVAL_ROUND_CELEBRATION_MS,
  MEDIEVAL_ROUND_COUNTDOWN_MS,
  MEDIEVAL_SPAWN_POINTS,
  MEDIEVAL_SPAWN_PROTECTION_MS,
  MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL,
  MEDIEVAL_STAGGER_MOVE_MULTIPLIER,
  MEDIEVAL_TARGET_KILLS,
  computeBowNormalChargeShot,
  computeGladiatorDerivedStats,
  getBowChargeTierFromMs,
  getMedievalWeaponSpec,
  type GladiatorAttributeAllocation,
  type GladiatorColorId,
  type GladiatorDerivedCombatStats,
  type MedievalAttackHintMessage,
  type MedievalAttackKind,
  type MedievalAttackPhase,
  type MedievalBowChargeTier,
  type MedievalClientInputMessage,
  type MedievalCombatEventPayload,
  type MedievalMatchOutcome,
  type MedievalPhase,
  type MedievalWeaponId,
  type MedievalWeaponMoveSpec,
} from '../config/MedievalArenaConfig';
import { clamp } from '../math/GeometryMath';
import { normalizeAngleRad } from '../math/PlayerPhysicsMath';

export interface MedievalGladiatorState {
  readonly sessionId: string;
  readonly accountId: string;
  readonly isAuthenticated: boolean;
  readonly slotIndex: 0 | 1;
  readonly startingLevel: number;
  name: string;
  colorId: GladiatorColorId;
  level: number;
  weaponId: MedievalWeaponId;
  weaponLevel: number;
  unlockedHeavyAttack: boolean;
  unlockedSpecialSkill: boolean;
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

  dodgeCooldownRemainingMs: number;
  dodgeInvulnRemainingMs: number;

  alive: boolean;
  knockedOut: boolean;
  celebrating: boolean;
  respawnRemainingMs: number;
  spawnProtectionRemainingMs: number;

  attackPhase: MedievalAttackPhase;
  attackKind: MedievalAttackKind;
  attackPhaseRemainingMs: number;
  attackPhaseDurationMs: number;
  attackCooldownRemainingMs: number;
  specialCooldownRemainingMs: number;
  attackAngle: number;
  currentAttackId: number;
  attackPulseIndex: number;
  attackPulseCount: number;
  rangedPulseSpawnedIndex: number;
  hitTargetSessionIdsInCurrentPulse: Set<string>;
  hitFlashRemainingMs: number;

  // Sistema de carga progresiva autoritativa del Arco de Cazador
  bowCharging: boolean;
  bowChargeMs: number;
  bowChargeTier: MedievalBowChargeTier;
  pendingShotChargeMs: number;
  pendingShotChargeTier: MedievalBowChargeTier;
  shotJitterSeed: number;

  comboStep: number; // 0, 1, 2, 3
  comboWindowRemainingMs: number;

  kills: number;
  deaths: number;
  hitsLanded: number;
  heavyHitsLanded: number;
  specialHitsLanded: number;
  combosCompleted: number;
  damageDealt: number;
  blocksLanded: number;
  lastProcessedInputSeq: number;
}

export interface MedievalProjectileState {
  readonly id: number;
  readonly ownerSessionId: string;
  readonly weaponId: MedievalWeaponId;
  readonly attackKind: MedievalAttackKind;
  readonly chargeTier: MedievalBowChargeTier;
  readonly comboStep: number;
  readonly attackId: number;
  readonly originX: number;
  readonly originY: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  radius: number;
  remainingRangePx: number;
  damageMultiplier: number;
  guardDamageMultiplier: number;
  knockbackMultiplier: number;
  staggerMs: number;
  maxPierceTargets: number;
  piercedSessionIds: Set<string>;
  shieldPierceDamageRatio: number;
}

export interface MedievalInputTrackingState {
  moveX: number;
  moveY: number;
  aimAngle: number;
  blocking: boolean;
  attacking: boolean;
  chargingBow: boolean;
  attackKind: MedievalAttackKind;
  lastSeq: number;
  lastAttackSeq: number;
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
  readonly weaponLevel?: number;
  readonly forceUnlockAllMoves?: boolean; // Solo para entrenamiento local
  readonly attributes: GladiatorAttributeAllocation;
}

export interface MedievalMatchEngineCallbacks {
  readonly inputTimeoutMs?: number;
  readonly targetKills?: number;
  readonly matchDurationMs?: number;
  readonly freePracticeMode?: boolean;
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
  const normSq =
    (dx * dx) / (usableRx * usableRx) + (dy * dy) / (usableRy * usableRy);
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
  const normSq2 =
    (dx * dx) / (usableRx * usableRx) + (dy * dy) / (usableRy * usableRy);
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

/**
 * Intersección barrida segmento-círculo. Devuelve el parámetro t en [0, 1]
 * del primer punto de contacto o `null` si no intersectan.
 */
export function segmentCircleHitT(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  cx: number,
  cy: number,
  radius: number
): number | null {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const fx = x1 - cx;
  const fy = y1 - cy;
  const rSq = radius * radius;
  const c = fx * fx + fy * fy - rSq;
  if (c <= 0) return 0;

  const a = dx * dx + dy * dy;
  if (a < 1e-8) return null;

  const b = 2 * (fx * dx + fy * dy);
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;

  const t = (-b - Math.sqrt(disc)) / (2 * a);
  if (t >= 0 && t <= 1) return t;
  return null;
}

/**
 * Comprueba si existe línea de visión libre de pilares entre dos puntos del coliseo.
 */
export function hasMedievalLineOfSight(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  padPx = 4
): boolean {
  for (const obs of MEDIEVAL_ARENA_OBSTACLES) {
    if (segmentCircleHitT(x1, y1, x2, y2, obs.x, obs.y, obs.radius + padPx) !== null) {
      return false;
    }
  }
  return true;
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
  public readonly targetKills: number;
  public readonly matchDurationMs: number;
  public readonly freePracticeMode: boolean;

  public phase: MedievalPhase = 'MATCHMAKING';
  public remainingTimeMs: number;
  public countdownRemainingMs: number = MEDIEVAL_PREMATCH_COUNTDOWN_MS;
  public roundCelebrationRemainingMs: number = 0;
  public roundNumber: number = 1;
  public roundWinnerSessionId: string = '';
  public roundWinnerName: string = '';
  public elapsedMs: number = 0;
  public activeCombatMs: number = 0;

  public readonly gladiators = new Map<string, MedievalGladiatorState>();
  public readonly inputs = new Map<string, MedievalInputTrackingState>();
  public readonly projectiles = new Map<number, MedievalProjectileState>();

  private readonly inputTimeoutMs: number;
  private readonly onCombatEvent?: (event: MedievalCombatEventPayload) => void;
  private readonly onMatchEnd?: (
    reason: 'TIME_EXPIRED' | 'TARGET_KILLS_REACHED' | 'OPPONENT_LEFT'
  ) => void;
  private nextAttackId = 1;
  private nextProjectileId = 1;
  private endNotified = false;
  private roundEndingLocked = false;
  private readonly volleyHitsByAttackAndTarget = new Map<string, number>();

  constructor(matchId: string, callbacks?: MedievalMatchEngineCallbacks) {
    this.matchId = matchId;
    this.inputTimeoutMs = callbacks?.inputTimeoutMs ?? 420;
    this.targetKills = callbacks?.targetKills ?? MEDIEVAL_TARGET_KILLS;
    this.matchDurationMs = callbacks?.matchDurationMs ?? MEDIEVAL_MATCH_DURATION_MS;
    this.remainingTimeMs = this.matchDurationMs;
    this.freePracticeMode = callbacks?.freePracticeMode === true;
    this.onCombatEvent = callbacks?.onCombatEvent;
    this.onMatchEnd = callbacks?.onMatchEnd;
  }

  public addParticipant(opts: AddMedievalParticipantOptions): MedievalGladiatorState {
    const weaponLevel = Math.max(1, Math.min(25, Math.floor(opts.weaponLevel ?? 1)));
    const derived = computeGladiatorDerivedStats(
      opts.attributes,
      opts.weaponId,
      weaponLevel
    );
    const spawn = MEDIEVAL_SPAWN_POINTS[opts.slotIndex];
    const unlockedHeavy =
      opts.forceUnlockAllMoves === true ||
      weaponLevel >= MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL;
    const unlockedSpecial =
      opts.forceUnlockAllMoves === true ||
      weaponLevel >= MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL;

    const state: MedievalGladiatorState = {
      sessionId: opts.sessionId,
      accountId: opts.accountId,
      isAuthenticated: opts.isAuthenticated,
      slotIndex: opts.slotIndex,
      startingLevel: Math.max(1, Math.floor(opts.level)),
      name: opts.name,
      colorId: opts.colorId,
      level: Math.max(1, Math.floor(opts.level)),
      weaponId: opts.weaponId,
      weaponLevel,
      unlockedHeavyAttack: unlockedHeavy,
      unlockedSpecialSkill: unlockedSpecial,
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

      dodgeCooldownRemainingMs: 0,
      dodgeInvulnRemainingMs: 0,

      alive: true,
      knockedOut: false,
      celebrating: false,
      respawnRemainingMs: 0,
      spawnProtectionRemainingMs: 0,

      attackPhase: 'IDLE',
      attackKind: 'NORMAL',
      attackPhaseRemainingMs: 0,
      attackPhaseDurationMs: 0,
      attackCooldownRemainingMs: 0,
      specialCooldownRemainingMs: 0,
      attackAngle: spawn.aimAngle,
      currentAttackId: 0,
      attackPulseIndex: 0,
      attackPulseCount: 1,
      rangedPulseSpawnedIndex: -1,
      hitTargetSessionIdsInCurrentPulse: new Set<string>(),
      hitFlashRemainingMs: 0,

      bowCharging: false,
      bowChargeMs: 0,
      bowChargeTier: 'QUICK',
      pendingShotChargeMs: 0,
      pendingShotChargeTier: 'QUICK',
      shotJitterSeed: (opts.slotIndex + 1) * 0x9e3779b1,

      comboStep: 0,
      comboWindowRemainingMs: 0,

      kills: 0,
      deaths: 0,
      hitsLanded: 0,
      heavyHitsLanded: 0,
      specialHitsLanded: 0,
      combosCompleted: 0,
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
      chargingBow: false,
      attackKind: 'NORMAL',
      lastSeq: 0,
      lastAttackSeq: 0,
      lastInputAtElapsedMs: this.elapsedMs,
      staleInputsDiscarded: 0,
      inputTimeoutStops: 0,
      forfeited: false,
    });

    return state;
  }

  /**
   * Permite cambiar el arma en vivo exclusivamente en modo Entrenamiento Libre
   * sin afectar ninguna cuenta real ni sala online.
   */
  public switchWeaponInTraining(
    sessionId: string,
    newWeaponId: MedievalWeaponId,
    unlockAllMoves = true
  ): boolean {
    if (!this.freePracticeMode) return false;
    const g = this.gladiators.get(sessionId);
    if (!g) return false;
    g.weaponId = newWeaponId;
    g.weaponLevel = unlockAllMoves ? 12 : 1;
    g.unlockedHeavyAttack = unlockAllMoves;
    g.unlockedSpecialSkill = unlockAllMoves;
    g.derived = computeGladiatorDerivedStats(
      g.attributes,
      newWeaponId,
      g.weaponLevel
    );
    g.attackPhase = 'IDLE';
    g.attackPhaseRemainingMs = 0;
    g.attackCooldownRemainingMs = 0;
    g.specialCooldownRemainingMs = 0;
    g.bowCharging = false;
    g.bowChargeMs = 0;
    g.bowChargeTier = 'QUICK';
    g.pendingShotChargeMs = 0;
    g.pendingShotChargeTier = 'QUICK';
    g.comboStep = 0;
    g.comboWindowRemainingMs = 0;
    return true;
  }

  /**
   * Aplica una configuración de equipamiento y habilidades validada por el servidor
   * durante el lobby de preparación 1v1 (antes de iniciar el combate).
   */
  public applyValidatedPrepLoadout(
    sessionId: string,
    validated: {
      readonly weaponId: MedievalWeaponId;
      readonly weaponLevel: number;
      readonly colorId: GladiatorColorId;
      readonly enableHeavyAttack: boolean;
      readonly enableSpecialSkill: boolean;
    }
  ): boolean {
    if (this.phase !== 'PREPARING' && this.phase !== 'MATCHMAKING') {
      return false;
    }
    const g = this.gladiators.get(sessionId);
    if (!g) return false;

    const safeLevel = Math.max(1, Math.min(25, Math.floor(validated.weaponLevel)));
    const canHeavy = safeLevel >= MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL;
    const canSpecial = safeLevel >= MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL;

    g.weaponId = validated.weaponId;
    g.weaponLevel = safeLevel;
    g.colorId = validated.colorId;
    g.unlockedHeavyAttack = canHeavy && validated.enableHeavyAttack;
    g.unlockedSpecialSkill = canSpecial && validated.enableSpecialSkill;
    g.derived = computeGladiatorDerivedStats(
      g.attributes,
      g.weaponId,
      g.weaponLevel
    );
    g.maxHp = g.derived.maxHp;
    g.hp = g.derived.maxHp;
    g.attackPhase = 'IDLE';
    g.attackPhaseRemainingMs = 0;
    g.attackCooldownRemainingMs = 0;
    g.specialCooldownRemainingMs = 0;
    g.bowCharging = false;
    g.bowChargeMs = 0;
    g.bowChargeTier = 'QUICK';
    g.pendingShotChargeMs = 0;
    g.pendingShotChargeTier = 'QUICK';
    g.comboStep = 0;
    g.comboWindowRemainingMs = 0;
    return true;
  }

  public removeParticipant(sessionId: string): void {
    this.gladiators.delete(sessionId);
    this.inputs.delete(sessionId);
  }

  public startCountdown(countdownMs = MEDIEVAL_PREMATCH_COUNTDOWN_MS): void {
    this.phase = 'COUNTDOWN';
    this.countdownRemainingMs = countdownMs;
    this.roundCelebrationRemainingMs = 0;
    this.roundWinnerSessionId = '';
    this.roundWinnerName = '';
    this.roundEndingLocked = false;
    if (this.roundNumber <= 1) {
      this.remainingTimeMs = this.matchDurationMs;
    }
    this.resetGladiatorsForRound();
  }

  public resetToMatchmaking(): void {
    this.endNotified = false;
    this.phase = 'MATCHMAKING';
    this.roundNumber = 1;
    this.remainingTimeMs = this.matchDurationMs;
    this.countdownRemainingMs = MEDIEVAL_PREMATCH_COUNTDOWN_MS;
    this.roundCelebrationRemainingMs = 0;
    this.roundWinnerSessionId = '';
    this.roundWinnerName = '';
    this.roundEndingLocked = false;
    this.activeCombatMs = 0;
    this.resetGladiatorsForRound();
    this.gladiators.forEach((g) => {
      g.kills = 0;
      g.deaths = 0;
      g.hitsLanded = 0;
      g.blocksLanded = 0;
      g.combosCompleted = 0;
      g.damageDealt = 0;
      g.heavyHitsLanded = 0;
      g.specialHitsLanded = 0;
      const track = this.inputs.get(g.sessionId);
      if (track) {
        track.forfeited = false;
      }
    });
  }

  public startImmediateFreePractice(): void {
    this.phase = 'IN_GAME';
    this.countdownRemainingMs = 0;
    this.roundCelebrationRemainingMs = 0;
    this.roundNumber = 1;
    this.remainingTimeMs = this.matchDurationMs;
    this.resetGladiatorsForRound();
  }

  private resetGladiatorsForRound(): void {
    this.projectiles.clear();
    this.volleyHitsByAttackAndTarget.clear();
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
      g.knockedOut = false;
      g.celebrating = false;
      g.respawnRemainingMs = 0;
      g.spawnProtectionRemainingMs = 0;
      g.attackPhase = 'IDLE';
      g.attackKind = 'NORMAL';
      g.attackPhaseRemainingMs = 0;
      g.attackPhaseDurationMs = 0;
      g.attackCooldownRemainingMs = 0;
      g.specialCooldownRemainingMs = 0;
      g.dodgeCooldownRemainingMs = 0;
      g.dodgeInvulnRemainingMs = 0;
      g.guardBrokenRemainingMs = 0;
      g.staggerRemainingMs = 0;
      g.hitFlashRemainingMs = 0;
      g.bowCharging = false;
      g.bowChargeMs = 0;
      g.bowChargeTier = 'QUICK';
      g.pendingShotChargeMs = 0;
      g.pendingShotChargeTier = 'QUICK';
      g.comboStep = 0;
      g.comboWindowRemainingMs = 0;
      g.rangedPulseSpawnedIndex = -1;
      g.hitTargetSessionIdsInCurrentPulse.clear();
      const track = this.inputs.get(g.sessionId);
      if (track) {
        track.moveX = 0;
        track.moveY = 0;
        track.blocking = false;
        track.attacking = false;
        track.chargingBow = false;
        track.aimAngle = spawn.aimAngle;
      }
    });
  }

  public setParticipantInput(
    sessionId: string,
    input: MedievalClientInputMessage
  ): boolean {
    if (this.phase === 'MATCHMAKING' || this.phase === 'PREPARING') {
      return false;
    }
    const g = this.gladiators.get(sessionId);
    const track = this.inputs.get(sessionId);
    if (!g || !track) return false;

    const seq = Number.isFinite(input.seq) ? Math.max(0, Math.floor(input.seq)) : 0;
    if (seq > 0 && seq < track.lastSeq) {
      track.staleInputsDiscarded += 1;
      return false;
    }

    if (seq > track.lastSeq) {
      track.lastSeq = seq;
      g.lastProcessedInputSeq = seq;
    }

    const validatedAimAngle = Number.isFinite(input.aimAngle)
      ? normalizeAngleRad(input.aimAngle)
      : track.aimAngle;

    // Durante celebración entre rondas o cuenta regresiva, no se aceptan acciones ofensivas ni deriva
    if (this.phase !== 'IN_GAME') {
      track.moveX = 0;
      track.moveY = 0;
      track.blocking = false;
      track.attacking = false;
      track.chargingBow = false;
      track.aimAngle = validatedAimAngle;
      track.lastInputAtElapsedMs = this.elapsedMs;
      this.cancelBowCharge(g);
      return true;
    }

    track.moveX = Number.isFinite(input.moveX) ? clamp(input.moveX, -1, 1) : 0;
    track.moveY = Number.isFinite(input.moveY) ? clamp(input.moveY, -1, 1) : 0;
    track.aimAngle = validatedAimAngle;
    track.blocking = input.blocking === true;
    track.attacking = input.attacking === true;
    track.chargingBow = input.chargingBow === true;
    track.attackKind =
      input.attackKind === 'HEAVY' || input.attackKind === 'SPECIAL'
        ? input.attackKind
        : 'NORMAL';
    track.lastInputAtElapsedMs = this.elapsedMs;

    // Actualizar orientación de inmediato (incluyendo cuando el gladiador está quieto o cargando arco)
    if (g.alive && (g.attackPhase === 'IDLE' || g.attackPhase === 'RECOVERY')) {
      g.aimAngle = validatedAimAngle;
    }

    // Levantar escudo cancela cualquier carga activa de arco
    if (track.blocking && g.bowCharging) {
      this.cancelBowCharge(g);
    }

    if (input.dodge === true) {
      this.tryStartDodge(g, track.moveX, track.moveY, track.aimAngle);
    }

    if (track.attacking) {
      const weapon = getMedievalWeaponSpec(g.weaponId);
      if (weapon.attackStyle === 'RANGED' && track.attackKind === 'NORMAL') {
        if (!g.bowCharging) {
          g.pendingShotChargeMs = 0;
          g.pendingShotChargeTier = 'QUICK';
          this.tryStartAttack(g, track.aimAngle, 'NORMAL');
        }
      } else {
        this.cancelBowCharge(g);
        this.tryStartAttack(g, track.aimAngle, track.attackKind);
      }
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
      track.chargingBow = false;
      track.attackKind = 'NORMAL';
      track.lastInputAtElapsedMs = this.elapsedMs;
    }
    if (g) {
      g.vx = 0;
      g.vy = 0;
      g.blocking = false;
      this.cancelBowCharge(g);
    }
  }

  public requestAttack(
    sessionId: string,
    hint?: MedievalAttackHintMessage
  ): boolean {
    if (this.phase !== 'IN_GAME') return false;
    const g = this.gladiators.get(sessionId);
    const track = this.inputs.get(sessionId);
    if (!g || !track || !g.alive) return false;

    if (hint?.seq !== undefined) {
      const attackSeq = Number.isFinite(hint.seq)
        ? Math.max(0, Math.floor(hint.seq))
        : 0;
      // Deduplicación estricta: descartar ataques repetidos o fuera de orden
      if (attackSeq > 0 && attackSeq <= track.lastAttackSeq) {
        track.staleInputsDiscarded += 1;
        return false;
      }
      if (attackSeq > 0) {
        track.lastAttackSeq = attackSeq;
      }
      if (attackSeq > track.lastSeq) {
        track.lastSeq = attackSeq;
        g.lastProcessedInputSeq = attackSeq;
      }
    }

    const aimAngle =
      hint?.aimAngle !== undefined && Number.isFinite(hint.aimAngle)
        ? normalizeAngleRad(hint.aimAngle)
        : track.aimAngle;
    track.aimAngle = aimAngle;
    track.lastInputAtElapsedMs = this.elapsedMs;

    const kind: MedievalAttackKind =
      hint?.kind === 'HEAVY' || hint?.kind === 'SPECIAL' ? hint.kind : 'NORMAL';
    const weapon = getMedievalWeaponSpec(g.weaponId);

    // Carga progresiva autoritativa exclusiva del Arco de Cazador en Ataque Normal
    if (weapon.attackStyle === 'RANGED' && kind === 'NORMAL') {
      if (hint?.chargeAction === 'START') {
        track.chargingBow = true;
        return this.tryStartBowCharge(g, aimAngle);
      }
      if (hint?.chargeAction === 'RELEASE') {
        track.chargingBow = false;
        return this.tryReleaseBowCharge(g, aimAngle);
      }
      if (hint?.chargeAction === 'CANCEL') {
        track.chargingBow = false;
        return this.cancelBowCharge(g);
      }
      // Disparo directo retrocompatible sin chargeAction = Carga rápida (0 ms)
      this.cancelBowCharge(g);
      g.pendingShotChargeMs = 0;
      g.pendingShotChargeTier = 'QUICK';
      return this.tryStartAttack(g, aimAngle, 'NORMAL');
    }

    // Ataque Fuerte, Especial o armas cuerpo a cuerpo: cancelar carga de arco si existía
    if (g.bowCharging) {
      this.cancelBowCharge(g);
      track.chargingBow = false;
    }

    return this.tryStartAttack(g, aimAngle, kind);
  }

  private tryStartBowCharge(
    g: MedievalGladiatorState,
    aimAngle: number
  ): boolean {
    if (this.phase !== 'IN_GAME') return false;
    if (!g.alive) return false;
    if (g.bowCharging) return false;
    if (g.attackPhase !== 'IDLE') return false;
    if (g.attackCooldownRemainingMs > 0) return false;
    if (g.guardBrokenRemainingMs > 0) return false;
    if (g.staggerRemainingMs > 0) return false;
    if (getMedievalWeaponSpec(g.weaponId).attackStyle !== 'RANGED') return false;

    g.blocking = false;
    g.aimAngle = aimAngle;
    g.bowCharging = true;
    g.bowChargeMs = 0;
    g.bowChargeTier = 'QUICK';
    return true;
  }

  private tryReleaseBowCharge(
    g: MedievalGladiatorState,
    aimAngle: number
  ): boolean {
    if (!g.bowCharging) return false;
    const serverChargeMs = Math.min(
      MEDIEVAL_BOW_CHARGE_CONFIG.fullChargeMs,
      Math.max(0, g.bowChargeMs)
    );
    const serverTier = getBowChargeTierFromMs(serverChargeMs);

    g.bowCharging = false;
    g.bowChargeMs = 0;
    g.bowChargeTier = 'QUICK';
    g.pendingShotChargeMs = serverChargeMs;
    g.pendingShotChargeTier = serverTier;

    const fired = this.tryStartAttack(g, aimAngle, 'NORMAL');
    if (!fired) {
      g.pendingShotChargeMs = 0;
      g.pendingShotChargeTier = 'QUICK';
    }
    return fired;
  }

  private cancelBowCharge(g: MedievalGladiatorState): boolean {
    if (!g.bowCharging) return false;
    g.bowCharging = false;
    g.bowChargeMs = 0;
    g.bowChargeTier = 'QUICK';
    return true;
  }

  public requestDodge(
    sessionId: string,
    dirX?: number,
    dirY?: number
  ): boolean {
    if (this.phase !== 'IN_GAME') return false;
    const g = this.gladiators.get(sessionId);
    const track = this.inputs.get(sessionId);
    if (!g || !track) return false;

    const mx =
      typeof dirX === 'number' && Number.isFinite(dirX)
        ? clamp(dirX, -1, 1)
        : track.moveX;
    const my =
      typeof dirY === 'number' && Number.isFinite(dirY)
        ? clamp(dirY, -1, 1)
        : track.moveY;

    track.lastInputAtElapsedMs = this.elapsedMs;
    return this.tryStartDodge(g, mx, my, track.aimAngle);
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

    if (
      this.phase === 'MATCHMAKING' ||
      this.phase === 'PREPARING' ||
      this.phase === 'FINISHED'
    ) {
      return;
    }

    if (this.phase === 'COUNTDOWN') {
      this.countdownRemainingMs = Math.max(0, this.countdownRemainingMs - dtMs);
      if (this.countdownRemainingMs <= 0) {
        this.phase = 'IN_GAME';
        this.roundEndingLocked = false;
      }
      return;
    }

    // Celebración entre rondas: combate detenido, posiciones controladas por el servidor
    if (this.phase === 'ROUND_CELEBRATION') {
      this.gladiators.forEach((g) => {
        g.vx = 0;
        g.vy = 0;
        g.knockbackVx = 0;
        g.knockbackVy = 0;
        g.blocking = false;
        g.bowCharging = false;
        g.bowChargeMs = 0;
        g.bowChargeTier = 'QUICK';
        g.attackPhase = 'IDLE';
        g.attackPhaseRemainingMs = 0;
        if (g.hitFlashRemainingMs > 0) {
          g.hitFlashRemainingMs = Math.max(0, g.hitFlashRemainingMs - dtMs);
        }
      });

      this.roundCelebrationRemainingMs = Math.max(
        0,
        this.roundCelebrationRemainingMs - dtMs
      );
      if (this.roundCelebrationRemainingMs <= 0) {
        // Verificar si alguien alcanzó las rondas objetivo o si se agotó el tiempo
        let reachedKills = false;
        this.gladiators.forEach((g) => {
          if (g.kills >= this.targetKills) {
            reachedKills = true;
          }
        });
        if (reachedKills) {
          this.finishMatch('TARGET_KILLS_REACHED');
          return;
        }
        if (this.remainingTimeMs <= 0) {
          this.finishMatch('TIME_EXPIRED');
          return;
        }
        // Iniciar siguiente ronda con cuenta regresiva
        this.roundNumber += 1;
        this.startCountdown(MEDIEVAL_ROUND_COUNTDOWN_MS);
      }
      return;
    }

    // Fase IN_GAME
    this.activeCombatMs += dtMs;
    if (!this.freePracticeMode) {
      this.remainingTimeMs = Math.max(0, this.remainingTimeMs - dtMs);
    }
    const dtSec = dtMs / 1000;

    // 1. Actualizar temporizadores, watchdog de entrada, defensa y movimiento
    this.gladiators.forEach((g) => {
      const track = this.inputs.get(g.sessionId);
      if (!track) return;

      // Watchdog anti-deriva y anti-botones pegados (preserva la orientación en reposo)
      // Nota: la carga de arco tiene su propio límite duro `maxHoldMs` (2200 ms) y drenaje de resistencia,
      // por lo que el watchdog de movimiento (420 ms) no debe cancelar un tensado legítimo ante micro-jitter.
      const sinceInputMs = this.elapsedMs - track.lastInputAtElapsedMs;
      if (
        sinceInputMs > this.inputTimeoutMs &&
        (Math.abs(track.moveX) > 0.01 ||
          Math.abs(track.moveY) > 0.01 ||
          track.attacking ||
          track.blocking)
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
      if (g.specialCooldownRemainingMs > 0) {
        g.specialCooldownRemainingMs = Math.max(
          0,
          g.specialCooldownRemainingMs - dtMs
        );
      }
      if (g.dodgeCooldownRemainingMs > 0) {
        g.dodgeCooldownRemainingMs = Math.max(
          0,
          g.dodgeCooldownRemainingMs - dtMs
        );
      }
      if (g.dodgeInvulnRemainingMs > 0) {
        g.dodgeInvulnRemainingMs = Math.max(0, g.dodgeInvulnRemainingMs - dtMs);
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
      if (g.comboWindowRemainingMs > 0) {
        g.comboWindowRemainingMs = Math.max(0, g.comboWindowRemainingMs - dtMs);
        if (g.comboWindowRemainingMs <= 0) {
          g.comboStep = 0;
        }
      }

      // En Entrenamiento Libre, si el muñeco de práctica llega a 0 HP se restaura de inmediato
      if (this.freePracticeMode && g.slotIndex === 1 && g.hp < g.maxHp) {
        if (g.hitFlashRemainingMs <= 0 && g.staggerRemainingMs <= 0) {
          g.hp = Math.min(g.maxHp, g.hp + 18 * dtSec);
        }
      }

      if (!g.alive) {
        g.vx = 0;
        g.vy = 0;
        g.blocking = false;
        this.cancelBowCharge(g);
        g.attackPhase = 'IDLE';
        return;
      }

      // Apuntado (durante ataque activo se fija el ángulo del ataque; durante carga de arco sigue libremente)
      if (g.attackPhase === 'IDLE' || g.attackPhase === 'RECOVERY') {
        g.aimAngle = track.aimAngle;
      }

      // Progreso autoritativo de carga del Arco de Cazador
      if (g.bowCharging) {
        const weaponSpec = getMedievalWeaponSpec(g.weaponId);
        if (
          weaponSpec.attackStyle !== 'RANGED' ||
          g.attackPhase !== 'IDLE' ||
          g.guardBrokenRemainingMs > 0 ||
          g.staggerRemainingMs > 0 ||
          track.blocking
        ) {
          this.cancelBowCharge(g);
          track.chargingBow = false;
        } else {
          g.blocking = false;
          g.bowChargeMs = Math.min(
            MEDIEVAL_BOW_CHARGE_CONFIG.maxHoldMs,
            g.bowChargeMs + dtMs
          );
          g.bowChargeTier = getBowChargeTierFromMs(g.bowChargeMs);

          const drainRate =
            g.bowChargeMs > MEDIEVAL_BOW_CHARGE_CONFIG.overholdThresholdMs
              ? MEDIEVAL_BOW_CHARGE_CONFIG.overholdStaminaDrainPerSec
              : MEDIEVAL_BOW_CHARGE_CONFIG.chargeStaminaDrainPerSec;
          g.guardStamina = Math.max(0, g.guardStamina - drainRate * dtSec);
          g.guardRegenDelayMs = MEDIEVAL_GUARD_REGEN_DELAY_MS;

          // Tope máximo duro de retención: evita acumulación infinita o mantener eternamente tensado
          const hitHardHoldLimit =
            g.bowChargeMs >= MEDIEVAL_BOW_CHARGE_CONFIG.maxHoldMs;
          const fatiguedAtFull =
            g.guardStamina <= 0.5 &&
            g.bowChargeMs >= MEDIEVAL_BOW_CHARGE_CONFIG.fullChargeMs;
          if (hitHardHoldLimit || fatiguedAtFull) {
            track.chargingBow = false;
            this.tryReleaseBowCharge(g, track.aimAngle);
          }
        }
      }

      // Si mantiene pulsado atacar normal y terminó el cooldown, encadenar (solo armas cuerpo a cuerpo)
      if (track.attacking && g.attackPhase === 'IDLE' && !g.bowCharging) {
        const weaponSpec = getMedievalWeaponSpec(g.weaponId);
        if (weaponSpec.attackStyle !== 'RANGED' || track.attackKind !== 'NORMAL') {
          this.tryStartAttack(g, track.aimAngle, track.attackKind);
        }
      }

      // Estado de bloqueo activo con escudo (no se puede bloquear mientras se tensa el arco)
      const wantsBlock =
        track.blocking &&
        !g.bowCharging &&
        g.attackPhase === 'IDLE' &&
        g.dodgeInvulnRemainingMs <= 0 &&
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
        if (
          !g.bowCharging &&
          g.guardRegenDelayMs <= 0 &&
          g.guardBrokenRemainingMs <= 0
        ) {
          g.guardStamina = Math.min(
            g.maxGuardStamina,
            g.guardStamina + MEDIEVAL_GUARD_REGEN_PER_SEC * dtSec
          );
        }
      }

      // Movimiento y empuje
      let speedMult = 1.0;
      if (g.blocking) speedMult *= MEDIEVAL_BLOCKING_MOVE_MULTIPLIER;
      if (g.bowCharging) {
        speedMult *= MEDIEVAL_BOW_CHARGE_CONFIG.chargingMoveSpeedMultiplier;
      }
      if (g.attackPhase !== 'IDLE') {
        speedMult *=
          g.attackKind === 'SPECIAL'
            ? 0.48
            : g.attackKind === 'HEAVY'
              ? 0.52
              : MEDIEVAL_ATTACKING_MOVE_MULTIPLIER;
      }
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
      if (this.phase !== 'IN_GAME') return;
      if (!g.alive || g.attackPhase === 'IDLE') return;
      this.stepGladiatorAttack(g, dtMs);
    });

    // 3b. Avanzar proyectiles autoritativos (flechas del Arco de Cazador)
    if (this.phase === 'IN_GAME' && this.projectiles.size > 0) {
      this.stepProjectiles(dtSec);
    }

    // 4. Comprobar fin de partida por tiempo agotado
    if (this.phase === 'IN_GAME' && !this.freePracticeMode) {
      if (this.remainingTimeMs <= 0) {
        this.finishMatch('TIME_EXPIRED');
      }
    }
  }

  private tryStartDodge(
    g: MedievalGladiatorState,
    moveX: number,
    moveY: number,
    aimAngle: number
  ): boolean {
    if (this.phase !== 'IN_GAME') return false;
    if (!g.alive) return false;
    if (g.dodgeCooldownRemainingMs > 0) return false;
    if (g.guardBrokenRemainingMs > 0) return false;
    if (g.attackPhase === 'WINDUP' || g.attackPhase === 'ACTIVE') return false;
    if (g.guardStamina < MEDIEVAL_DODGE_STAMINA_COST) return false;

    const mag = Math.hypot(moveX, moveY);
    const dashAngle =
      mag > 0.15 ? Math.atan2(moveY, moveX) : normalizeAngleRad(aimAngle + Math.PI);

    g.blocking = false;
    this.cancelBowCharge(g);
    g.attackPhase = 'IDLE';
    g.attackPhaseRemainingMs = 0;
    g.guardStamina = Math.max(0, g.guardStamina - MEDIEVAL_DODGE_STAMINA_COST);
    g.guardRegenDelayMs = MEDIEVAL_GUARD_REGEN_DELAY_MS;
    g.dodgeCooldownRemainingMs = MEDIEVAL_DODGE_COOLDOWN_MS;
    g.dodgeInvulnRemainingMs = MEDIEVAL_DODGE_INVULN_MS;
    g.knockbackVx = Math.cos(dashAngle) * MEDIEVAL_DODGE_IMPULSE_SPEED;
    g.knockbackVy = Math.sin(dashAngle) * MEDIEVAL_DODGE_IMPULSE_SPEED;

    this.onCombatEvent?.({
      type: 'DODGE_DASH',
      x: g.x,
      y: g.y,
      angle: dashAngle,
      attackerSessionId: g.sessionId,
      weaponId: g.weaponId,
    });
    return true;
  }

  private getMoveSpec(
    g: MedievalGladiatorState,
    kind: MedievalAttackKind
  ): MedievalWeaponMoveSpec {
    const weapon = getMedievalWeaponSpec(g.weaponId);
    return weapon.moves[kind];
  }

  private getStaminaCostForKind(
    g: MedievalGladiatorState,
    kind: MedievalAttackKind
  ): number {
    if (kind === 'HEAVY') return g.derived.heavyStaminaCost;
    if (kind === 'SPECIAL') return g.derived.specialStaminaCost;
    return g.derived.normalStaminaCost;
  }

  private tryStartAttack(
    g: MedievalGladiatorState,
    aimAngle: number,
    requestedKind: MedievalAttackKind = 'NORMAL'
  ): boolean {
    if (this.phase !== 'IN_GAME') return false;
    if (!g.alive) return false;
    if (g.attackPhase !== 'IDLE') return false;
    if (g.attackCooldownRemainingMs > 0) return false;
    if (g.guardBrokenRemainingMs > 0) return false;

    // Validación autoritativa estricta de desbloqueo de ataques (Nv.5 Fuerte, Nv.12 Especial)
    if (requestedKind === 'HEAVY' && !g.unlockedHeavyAttack) {
      return false;
    }
    if (requestedKind === 'SPECIAL') {
      if (!g.unlockedSpecialSkill) return false;
      if (g.specialCooldownRemainingMs > 0) return false;
    }

    const move = this.getMoveSpec(g, requestedKind);
    const staminaCost = this.getStaminaCostForKind(g, requestedKind);

    // Ataque Fuerte y Especial exigen resistencia suficiente; Normal siempre puede ejecutarse
    if (requestedKind !== 'NORMAL' && g.guardStamina < staminaCost) {
      return false;
    }

    const hadLowStamina = requestedKind === 'NORMAL' && g.guardStamina < staminaCost;
    g.guardStamina = Math.max(0, g.guardStamina - staminaCost);
    g.guardRegenDelayMs = MEDIEVAL_GUARD_REGEN_DELAY_MS;

    // Gestión de combos en Ataque Normal (1 -> 2 -> 3)
    let comboStep = 1;
    if (requestedKind === 'NORMAL') {
      if (g.comboWindowRemainingMs > 0 && g.comboStep > 0 && g.comboStep < 3) {
        comboStep = g.comboStep + 1;
      } else {
        comboStep = 1;
      }
      g.comboStep = comboStep;
      g.comboWindowRemainingMs = MEDIEVAL_COMBO_WINDOW_MS;
    } else {
      g.comboStep = 0;
      g.comboWindowRemainingMs = 0;
    }

    const recoveryScale =
      g.derived.recoveryMs /
      Math.max(1, getMedievalWeaponSpec(g.weaponId).recoveryMs);
    const scaledCooldown =
      requestedKind === 'NORMAL'
        ? g.derived.attackCooldownMs
        : requestedKind === 'HEAVY'
          ? Math.max(520, Math.round(move.cooldownMs * recoveryScale))
          : Math.max(
              420,
              Math.round(move.windupMs + move.activeMs + move.recoveryMs)
            );

    g.blocking = false;
    g.aimAngle = aimAngle;
    g.attackAngle = aimAngle;
    g.attackKind = requestedKind;
    g.attackPhase = 'WINDUP';
    g.attackPhaseRemainingMs = move.windupMs;
    g.attackPhaseDurationMs = move.windupMs;
    g.attackCooldownRemainingMs = scaledCooldown;
    if (requestedKind === 'SPECIAL') {
      g.specialCooldownRemainingMs = g.derived.specialCooldownMs;
    }
    g.currentAttackId = this.nextAttackId++;
    g.attackPulseIndex = 0;
    g.attackPulseCount = Math.max(1, move.pulseCount);
    g.rangedPulseSpawnedIndex = -1;
    g.hitTargetSessionIdsInCurrentPulse.clear();

    const lungeScale = hadLowStamina ? 0.55 : 1.0;
    g.knockbackVx += Math.cos(aimAngle) * move.lungeForce * lungeScale;
    g.knockbackVy += Math.sin(aimAngle) * move.lungeForce * lungeScale;

    const isRangedNormal =
      getMedievalWeaponSpec(g.weaponId).attackStyle === 'RANGED' &&
      requestedKind === 'NORMAL';

    this.onCombatEvent?.({
      type: 'ATTACK_SWING',
      x: g.x,
      y: g.y,
      angle: aimAngle,
      attackerSessionId: g.sessionId,
      weaponId: g.weaponId,
      attackKind: requestedKind,
      chargeTier: isRangedNormal ? g.pendingShotChargeTier : undefined,
      comboStep: requestedKind === 'NORMAL' ? comboStep : 0,
      attackId: g.currentAttackId,
    });

    return true;
  }

  private stepGladiatorAttack(g: MedievalGladiatorState, dtMs: number): void {
    const move = this.getMoveSpec(g, g.attackKind);
    const weapon = getMedievalWeaponSpec(g.weaponId);
    const recoveryScale =
      g.derived.recoveryMs / Math.max(1, weapon.recoveryMs);
    const effectiveRecoveryMs = Math.max(
      75,
      Math.round(move.recoveryMs * recoveryScale)
    );

    let remaining = dtMs;

    while (remaining > 0 && g.attackPhase !== 'IDLE' && this.phase === 'IN_GAME') {
      if (g.attackPhase === 'ACTIVE') {
        const elapsedInActive = Math.max(
          0,
          move.activeMs - g.attackPhaseRemainingMs
        );
        const pulseWindow = move.activeMs / Math.max(1, g.attackPulseCount);
        const expectedPulseIdx = Math.min(
          g.attackPulseCount - 1,
          Math.floor(elapsedInActive / Math.max(1, pulseWindow))
        );
        if (expectedPulseIdx > g.attackPulseIndex) {
          g.attackPulseIndex = expectedPulseIdx;
          g.hitTargetSessionIdsInCurrentPulse.clear();
          // Pequeño avance adicional en secuencias multi-pulso (Espada/Daga/Lanza Especial)
          if (g.attackPulseCount > 1) {
            g.knockbackVx += Math.cos(g.attackAngle) * 75;
            g.knockbackVy += Math.sin(g.attackAngle) * 75;
            this.onCombatEvent?.({
              type: 'ATTACK_SWING',
              x: g.x,
              y: g.y,
              angle: g.attackAngle,
              attackerSessionId: g.sessionId,
              weaponId: g.weaponId,
              attackKind: g.attackKind,
              comboStep: g.attackPulseIndex + 1,
              attackId: g.currentAttackId,
            });
          }
        }
        this.evaluateAttackHits(g, move);
        if (this.phase !== 'IN_GAME') return;
      }

      if (remaining < g.attackPhaseRemainingMs) {
        g.attackPhaseRemainingMs -= remaining;
        remaining = 0;
        break;
      }

      remaining -= g.attackPhaseRemainingMs;
      if (g.attackPhase === 'WINDUP') {
        g.attackPhase = 'ACTIVE';
        g.attackPhaseRemainingMs = move.activeMs;
        g.attackPhaseDurationMs = move.activeMs;
        g.attackPulseIndex = 0;
        g.hitTargetSessionIdsInCurrentPulse.clear();
        this.evaluateAttackHits(g, move);
        if (this.phase !== 'IN_GAME') return;
      } else if (g.attackPhase === 'ACTIVE') {
        g.attackPhase = 'RECOVERY';
        g.attackPhaseRemainingMs = effectiveRecoveryMs;
        g.attackPhaseDurationMs = effectiveRecoveryMs;
      } else {
        g.attackPhase = 'IDLE';
        g.attackPhaseRemainingMs = 0;
        g.attackPhaseDurationMs = 0;
      }
    }
  }

  private nextShotJitterUnit(g: MedievalGladiatorState): number {
    // PRNG determinista por gladiador (sin Math.random) para ligera dispersión en cargas rápidas
    let x = g.shotJitterSeed >>> 0;
    if (x === 0) x = 0x6d2b79f5;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    g.shotJitterSeed = x >>> 0;
    return ((g.shotJitterSeed & 0x7fffffff) / 0x7fffffff) * 2 - 1;
  }

  private spawnRangedProjectiles(
    attacker: MedievalGladiatorState,
    move: MedievalWeaponMoveSpec
  ): void {
    if (attacker.rangedPulseSpawnedIndex === attacker.attackPulseIndex) {
      return;
    }
    attacker.rangedPulseSpawnedIndex = attacker.attackPulseIndex;

    const count = Math.max(1, move.projectileCount ?? 1);
    const spreadRad = ((move.projectileSpreadDeg ?? 0) * Math.PI) / 180;
    const radius = Math.max(5, move.projectileRadiusPx ?? 8);
    const spawnOffsetPx = 14;

    let speed = Math.max(260, move.projectileSpeedPxPerSec ?? 760);
    let maxRange = Math.max(180, attacker.derived.reachPx + move.reachBonusPx);
    let damageMultiplier = move.damageMultiplier;
    let guardDamageMultiplier = move.guardDamageMultiplier;
    let knockbackMultiplier = move.knockbackMultiplier;
    let staggerMs = move.staggerMs;
    let chargeTier: MedievalBowChargeTier =
      attacker.attackKind === 'HEAVY' ? 'FULL' : 'MEDIUM';
    let spreadJitterRad = 0;

    if (attacker.attackKind === 'NORMAL') {
      const charged = computeBowNormalChargeShot(
        attacker.pendingShotChargeMs,
        attacker.derived.reachPx
      );
      speed = charged.speedPxPerSec;
      maxRange = charged.reachPx;
      damageMultiplier = charged.damageMultiplier;
      guardDamageMultiplier = charged.guardDamageMultiplier;
      knockbackMultiplier = charged.knockbackMultiplier;
      staggerMs = charged.staggerMs;
      chargeTier = charged.tier;
      spreadJitterRad = charged.spreadJitterRad;
      // Limpiar carga pendiente tras emitir la flecha para evitar reutilización
      attacker.pendingShotChargeMs = 0;
      attacker.pendingShotChargeTier = 'QUICK';
    }

    const maxPierceTargets = Math.max(1, move.maxPierceTargets ?? 1);
    const shieldPierceDamageRatio = Math.max(
      0,
      Math.min(0.65, move.shieldPierceDamageRatio ?? 0)
    );

    for (let i = 0; i < count; i += 1) {
      const angleOffset =
        count === 1 ? 0 : (i / (count - 1) - 0.5) * spreadRad;
      const jitterOffset =
        spreadJitterRad > 0
          ? this.nextShotJitterUnit(attacker) * spreadJitterRad
          : 0;
      const shotAngle = normalizeAngleRad(
        attacker.attackAngle + angleOffset + jitterOffset
      );
      const cosA = Math.cos(shotAngle);
      const sinA = Math.sin(shotAngle);
      const id = this.nextProjectileId++;
      const spawnX = attacker.x + cosA * spawnOffsetPx;
      const spawnY = attacker.y + sinA * spawnOffsetPx;

      this.projectiles.set(id, {
        id,
        ownerSessionId: attacker.sessionId,
        weaponId: attacker.weaponId,
        attackKind: attacker.attackKind,
        chargeTier,
        comboStep: attacker.comboStep,
        attackId: attacker.currentAttackId,
        originX: spawnX,
        originY: spawnY,
        x: spawnX,
        y: spawnY,
        vx: cosA * speed,
        vy: sinA * speed,
        angle: shotAngle,
        radius,
        remainingRangePx: maxRange,
        damageMultiplier,
        guardDamageMultiplier,
        knockbackMultiplier,
        staggerMs,
        maxPierceTargets,
        piercedSessionIds: new Set<string>(),
        shieldPierceDamageRatio,
      });
    }
  }

  private stepProjectiles(dtSec: number): void {
    const ids = Array.from(this.projectiles.keys());
    for (const id of ids) {
      if (this.phase !== 'IN_GAME' || this.roundEndingLocked) break;
      const p = this.projectiles.get(id);
      if (!p) continue;

      const prevX = p.x;
      const prevY = p.y;
      const nextX = prevX + p.vx * dtSec;
      const nextY = prevY + p.vy * dtSec;
      const stepDist = Math.hypot(nextX - prevX, nextY - prevY);

      // 1. Comprobar colisión barrida contra pilares del coliseo (SIEMPRE detienen incluso flechas perforantes)
      let earliestPillarT: number | null = null;
      for (const obs of MEDIEVAL_ARENA_OBSTACLES) {
        const hitT = segmentCircleHitT(
          prevX,
          prevY,
          nextX,
          nextY,
          obs.x,
          obs.y,
          obs.radius + p.radius * 0.65
        );
        if (hitT !== null && (earliestPillarT === null || hitT < earliestPillarT)) {
          earliestPillarT = hitT;
        }
      }

      // 2. Comprobar colisión barrida contra gladiadores vivos (omitiendo los ya atravesados)
      const hitCandidates: Array<{ target: MedievalGladiatorState; t: number }> = [];
      this.gladiators.forEach((target) => {
        if (target.sessionId === p.ownerSessionId) return;
        if (!target.alive) return;
        if (target.spawnProtectionRemainingMs > 0) return;
        if (target.dodgeInvulnRemainingMs > 0) return; // Esquiva atraviesa flechas
        if (p.piercedSessionIds.has(target.sessionId)) return;

        const hitT = segmentCircleHitT(
          prevX,
          prevY,
          nextX,
          nextY,
          target.x,
          target.y,
          MEDIEVAL_GLADIATOR_RADIUS + p.radius
        );
        if (hitT !== null && (earliestPillarT === null || hitT <= earliestPillarT)) {
          hitCandidates.push({ target, t: hitT });
        }
      });

      hitCandidates.sort((a, b) => a.t - b.t);

      // Procesar impactos ordenados a lo largo de la trayectoria (soporta perforación acotada)
      let destroyedOnHit = false;
      const attacker = this.gladiators.get(p.ownerSessionId);
      for (const cand of hitCandidates) {
        if (this.phase !== 'IN_GAME' || this.roundEndingLocked) {
          destroyedOnHit = true;
          break;
        }
        const hitX = prevX + (nextX - prevX) * cand.t;
        const hitY = prevY + (nextY - prevY) * cand.t;
        p.piercedSessionIds.add(cand.target.sessionId);

        let effectiveDamageMult = p.damageMultiplier;
        if (p.attackKind === 'SPECIAL') {
          const volleyKey = `${p.attackId}:${cand.target.sessionId}`;
          const prevHits = this.volleyHitsByAttackAndTarget.get(volleyKey) ?? 0;
          this.volleyHitsByAttackAndTarget.set(volleyKey, prevHits + 1);
          const volleyMults = MEDIEVAL_BOW_CHARGE_CONFIG.volleyMultiHitMultipliers;
          const volleyScale =
            volleyMults[Math.min(volleyMults.length - 1, prevHits)] ?? 0.5;
          effectiveDamageMult *= volleyScale;
        }

        const travelDistPx = Math.hypot(hitX - p.originX, hitY - p.originY);
        const didPierceTarget = p.maxPierceTargets > 1;
        let blockedAndHeld = false;

        if (attacker) {
          const hitOutcome = this.applyConfirmedHit(attacker, cand.target, {
            hitX,
            hitY,
            impactAngle: p.angle,
            incomingOriginX: prevX - Math.cos(p.angle) * 24,
            incomingOriginY: prevY - Math.sin(p.angle) * 24,
            pushDirX: Math.cos(p.angle),
            pushDirY: Math.sin(p.angle),
            attackKind: p.attackKind,
            chargeTier: p.chargeTier,
            pierced: didPierceTarget,
            comboStep: p.comboStep,
            attackId: p.attackId,
            damageMultiplier: effectiveDamageMult,
            guardDamageMultiplier: p.guardDamageMultiplier,
            knockbackMultiplier: p.knockbackMultiplier,
            staggerMs: p.staggerMs,
            travelDistPx,
            shieldPierceDamageRatio: p.shieldPierceDamageRatio,
          });
          blockedAndHeld = hitOutcome.blocked && !hitOutcome.guardBroken;
        }

        // Un escudo que resistió detiene el proyectil; si alcanzó el límite de perforación también se destruye
        if (blockedAndHeld || p.piercedSessionIds.size >= p.maxPierceTargets) {
          this.projectiles.delete(id);
          destroyedOnHit = true;
          break;
        }
      }

      if (destroyedOnHit || !this.projectiles.has(id)) {
        continue;
      }

      // Impacto contra un pilar del coliseo (incluyendo si la flecha perforó un objetivo delante del pilar)
      if (earliestPillarT !== null) {
        const hitX = prevX + (nextX - prevX) * earliestPillarT;
        const hitY = prevY + (nextY - prevY) * earliestPillarT;
        this.projectiles.delete(id);
        this.onCombatEvent?.({
          type: 'PROJECTILE_HIT_WALL',
          x: hitX,
          y: hitY,
          angle: p.angle,
          attackerSessionId: p.ownerSessionId,
          weaponId: p.weaponId,
          attackKind: p.attackKind,
          chargeTier: p.chargeTier,
          attackId: p.attackId,
        });
        continue;
      }

      // Avanzar proyectil
      p.x = nextX;
      p.y = nextY;
      p.remainingRangePx -= stepDist;

      // Comprobar muro elíptico exterior del coliseo
      const ex = (p.x - MEDIEVAL_COLISEUM_CENTER_X) / MEDIEVAL_COMBAT_RX;
      const ey = (p.y - MEDIEVAL_COLISEUM_CENTER_Y) / MEDIEVAL_COMBAT_RY;
      if (ex * ex + ey * ey >= 1) {
        this.projectiles.delete(id);
        this.onCombatEvent?.({
          type: 'PROJECTILE_HIT_WALL',
          x: p.x,
          y: p.y,
          angle: p.angle,
          attackerSessionId: p.ownerSessionId,
          weaponId: p.weaponId,
          attackKind: p.attackKind,
          chargeTier: p.chargeTier,
          attackId: p.attackId,
        });
        continue;
      }

      if (p.remainingRangePx <= 0) {
        this.projectiles.delete(id);
      }
    }
  }

  private evaluateAttackHits(
    attacker: MedievalGladiatorState,
    move: MedievalWeaponMoveSpec
  ): void {
    if (this.phase !== 'IN_GAME' || this.roundEndingLocked) return;

    const weapon = getMedievalWeaponSpec(attacker.weaponId);
    if (weapon.attackStyle === 'RANGED') {
      this.spawnRangedProjectiles(attacker, move);
      return;
    }

    const effectiveReach = attacker.derived.reachPx + move.reachBonusPx;
    const maxHitDist = effectiveReach + MEDIEVAL_GLADIATOR_RADIUS;
    const arcDeg = move.arcDegOverride ?? attacker.derived.arcDeg;
    const halfArcRad = ((arcDeg * Math.PI) / 180) * 0.5;

    this.gladiators.forEach((target) => {
      if (this.phase !== 'IN_GAME' || this.roundEndingLocked) return;
      if (target.sessionId === attacker.sessionId) return;
      if (!target.alive) return;
      if (target.spawnProtectionRemainingMs > 0) return;
      if (target.dodgeInvulnRemainingMs > 0) return; // Esquiva exitosa
      if (attacker.hitTargetSessionIdsInCurrentPulse.has(target.sessionId)) {
        return; // Bloqueo estricto anti doble golpe en el mismo pulso
      }

      const dx = target.x - attacker.x;
      const dy = target.y - attacker.y;
      const dist = Math.hypot(dx, dy);
      if (dist > maxHitDist) return;

      // Comprobar que el objetivo esté dentro del ángulo/cono real del movimiento
      if (arcDeg < 355 && dist > 4) {
        const angleToTarget = Math.atan2(dy, dx);
        const angleDiff = Math.abs(
          shortestAngleDiffRad(angleToTarget, attacker.attackAngle)
        );
        const closeBonus = dist < MEDIEVAL_GLADIATOR_RADIUS * 1.9 ? 0.35 : 0;
        if (angleDiff > halfArcRad + closeBonus) {
          return;
        }
      }

      // Impacto confirmado por el servidor
      attacker.hitTargetSessionIdsInCurrentPulse.add(target.sessionId);

      const pushDirX = dist > 0.001 ? dx / dist : Math.cos(attacker.attackAngle);
      const pushDirY = dist > 0.001 ? dy / dist : Math.sin(attacker.attackAngle);

      this.applyConfirmedHit(attacker, target, {
        hitX: (attacker.x + target.x) * 0.5,
        hitY: (attacker.y + target.y) * 0.5,
        impactAngle: attacker.attackAngle,
        incomingOriginX: attacker.x,
        incomingOriginY: attacker.y,
        pushDirX,
        pushDirY,
        attackKind: attacker.attackKind,
        comboStep: attacker.comboStep,
        attackId: attacker.currentAttackId,
        damageMultiplier: move.damageMultiplier,
        guardDamageMultiplier: move.guardDamageMultiplier,
        knockbackMultiplier: move.knockbackMultiplier,
        recoilForce: move.recoilForce,
        staggerMs: move.staggerMs,
      });
    });
  }

  private applyConfirmedHit(
    attacker: MedievalGladiatorState,
    target: MedievalGladiatorState,
    hit: {
      readonly hitX: number;
      readonly hitY: number;
      readonly impactAngle: number;
      readonly incomingOriginX: number;
      readonly incomingOriginY: number;
      readonly pushDirX: number;
      readonly pushDirY: number;
      readonly attackKind: MedievalAttackKind;
      readonly chargeTier?: MedievalBowChargeTier;
      readonly pierced?: boolean;
      readonly comboStep: number;
      readonly attackId: number;
      readonly damageMultiplier: number;
      readonly guardDamageMultiplier: number;
      readonly knockbackMultiplier: number;
      readonly recoilForce?: number;
      readonly staggerMs: number;
      readonly travelDistPx?: number;
      readonly shieldPierceDamageRatio?: number;
    }
  ): { readonly blocked: boolean; readonly guardBroken: boolean } {
    if (this.phase !== 'IN_GAME' || this.roundEndingLocked || !target.alive) {
      return { blocked: false, guardBroken: false };
    }

    const weapon = getMedievalWeaponSpec(attacker.weaponId);

    // Comprobar bloqueo frontal con escudo hacia el origen del golpe o proyectil
    const angleFromTargetToThreat = Math.atan2(
      hit.incomingOriginY - target.y,
      hit.incomingOriginX - target.x
    );
    const facingDiff = Math.abs(
      shortestAngleDiffRad(angleFromTargetToThreat, target.aimAngle)
    );
    const isFrontalBlock =
      target.blocking &&
      target.guardStamina > 0 &&
      facingDiff <= MEDIEVAL_GUARD_BLOCK_HALF_ANGLE_RAD;

    // Daño base con nivel de arma + atributo ATAQUE + multiplicador de ataque/combo/especial
    const comboMult =
      hit.attackKind === 'NORMAL'
        ? weapon.attackStyle === 'RANGED'
          ? 1.0
          : MEDIEVAL_COMBO_DAMAGE_MULTIPLIERS[
              Math.max(0, Math.min(2, hit.comboStep - 1))
            ]
        : 1.0;
    const specialMult =
      hit.attackKind === 'SPECIAL' ? attacker.derived.specialPowerMultiplier : 1.0;
    // Penalización de arco a quemarropa (<105 px): fuerte a distancia, vulnerable de cerca
    const closeRangeMult =
      weapon.attackStyle === 'RANGED' &&
      hit.travelDistPx !== undefined &&
      hit.travelDistPx < MEDIEVAL_BOW_CHARGE_CONFIG.closeRangePenaltyDistPx
        ? MEDIEVAL_BOW_CHARGE_CONFIG.closeRangeDamageMultiplier
        : 1.0;
    const rawDamage =
      attacker.derived.damagePerHit *
      hit.damageMultiplier *
      comboMult *
      specialMult *
      closeRangeMult;
    const afterPassiveDefense =
      rawDamage * (1 - target.derived.defenseReduction);

    const effectiveGuardDamage = Math.round(
      attacker.derived.guardDamage * hit.guardDamageMultiplier
    );

    let finalDamage: number;
    let guardBroken = false;
    if (isFrontalBlock) {
      const blockBleedRatio =
        hit.shieldPierceDamageRatio && hit.shieldPierceDamageRatio > 0
          ? hit.shieldPierceDamageRatio
          : weapon.attackStyle === 'RANGED'
            ? MEDIEVAL_BOW_CHARGE_CONFIG.normalArrowShieldDamageRatio
            : 1 - MEDIEVAL_GUARD_BLOCK_DAMAGE_REDUCTION;
      finalDamage = Math.max(
        1,
        Math.round(afterPassiveDefense * blockBleedRatio)
      );
      target.guardStamina = Math.max(
        0,
        target.guardStamina - effectiveGuardDamage
      );
      target.guardRegenDelayMs = MEDIEVAL_GUARD_REGEN_DELAY_MS;
      target.blocksLanded += 1;

      if (target.guardStamina <= 0) {
        guardBroken = true;
        target.blocking = false;
        target.guardBrokenRemainingMs = MEDIEVAL_GUARD_BREAK_STUN_MS;
        this.onCombatEvent?.({
          type: 'GUARD_BROKEN',
          x: target.x,
          y: target.y,
          attackerSessionId: attacker.sessionId,
          targetSessionId: target.sessionId,
          weaponId: attacker.weaponId,
          attackKind: hit.attackKind,
          attackId: hit.attackId,
        });
      }
    } else {
      finalDamage = Math.max(1, Math.round(afterPassiveDefense));
      const staggerMs = Math.max(weapon.staggerOnHitMs, hit.staggerMs);
      if (staggerMs > 0) {
        target.staggerRemainingMs = Math.max(
          target.staggerRemainingMs,
          staggerMs
        );
      }

      // Penalización por impacto mientras el arquero está tensando el arco:
      // cancela la carga, aplica breve aturdimiento y enfriamiento de recuperación.
      if (target.bowCharging) {
        this.cancelBowCharge(target);
        const targetTrack = this.inputs.get(target.sessionId);
        if (targetTrack) targetTrack.chargingBow = false;
        target.staggerRemainingMs = Math.max(
          target.staggerRemainingMs,
          MEDIEVAL_BOW_CHARGE_CONFIG.interruptStaggerMs
        );
        target.attackCooldownRemainingMs = Math.max(
          target.attackCooldownRemainingMs,
          MEDIEVAL_BOW_CHARGE_CONFIG.interruptCooldownMs
        );
        this.onCombatEvent?.({
          type: 'BOW_CHARGE_INTERRUPTED',
          x: target.x,
          y: target.y,
          attackerSessionId: attacker.sessionId,
          targetSessionId: target.sessionId,
          weaponId: target.weaponId,
          attackId: hit.attackId,
        });
      }
    }

    target.hp = Math.max(0, target.hp - finalDamage);
    target.hitFlashRemainingMs = 190;
    attacker.damageDealt += finalDamage;
    attacker.hitsLanded += 1;
    if (hit.attackKind === 'HEAVY') attacker.heavyHitsLanded += 1;
    if (hit.attackKind === 'SPECIAL') attacker.specialHitsLanded += 1;
    if (hit.attackKind === 'NORMAL' && hit.comboStep >= 2) {
      attacker.combosCompleted += 1;
    }

    // Empuje hacia atrás al objetivo (los ataques fuertes conservan mayor retroceso incluso contra escudo)
    const blockKbFactor = hit.attackKind === 'HEAVY' ? 0.65 : 0.5;
    const kbMult = (isFrontalBlock ? blockKbFactor : 1.0) * hit.knockbackMultiplier;
    target.knockbackVx += hit.pushDirX * weapon.knockbackSpeed * kbMult;
    target.knockbackVy += hit.pushDirY * weapon.knockbackSpeed * kbMult;

    // Retroceso físico del atacante al conectar un ataque fuerte cuerpo a cuerpo
    if (hit.recoilForce && hit.recoilForce > 0 && attacker.alive) {
      const recoilMult = isFrontalBlock ? 1.2 : 1.0;
      attacker.knockbackVx -= hit.pushDirX * hit.recoilForce * recoilMult;
      attacker.knockbackVy -= hit.pushDirY * hit.recoilForce * recoilMult;
    }

    this.onCombatEvent?.({
      type: isFrontalBlock ? 'HIT_BLOCKED' : 'HIT_LANDED',
      x: hit.hitX,
      y: hit.hitY,
      angle: hit.impactAngle,
      attackerSessionId: attacker.sessionId,
      targetSessionId: target.sessionId,
      weaponId: attacker.weaponId,
      attackKind: hit.attackKind,
      chargeTier: hit.chargeTier,
      pierced: hit.pierced,
      comboStep: hit.comboStep,
      damage: finalDamage,
      blocked: isFrontalBlock,
      attackId: hit.attackId,
    });

    if (target.hp <= 0) {
      if (this.freePracticeMode) {
        // En Entrenamiento Libre el objetivo nunca detiene la práctica: se restaura al instante
        target.hp = target.maxHp;
        target.guardStamina = target.maxGuardStamina;
        target.guardBrokenRemainingMs = 0;
        attacker.kills += 1;
      } else {
        this.handleRoundElimination(attacker, target);
      }
    }

    return { blocked: isFrontalBlock, guardBroken };
  }

  /**
   * Detiene inmediatamente el combate al eliminar un rival e inicia la fase
   * `ROUND_CELEBRATION` (~1.65 s) con animación de KO para el derrotado y celebración
   * para el vencedor, garantizando cero bajas duplicadas y cero daño residual.
   */
  private handleRoundElimination(
    attacker: MedievalGladiatorState,
    target: MedievalGladiatorState
  ): void {
    if (this.roundEndingLocked || this.phase !== 'IN_GAME' || !target.alive) {
      return;
    }
    this.roundEndingLocked = true;
    this.projectiles.clear();
    this.volleyHitsByAttackAndTarget.clear();

    target.alive = false;
    target.knockedOut = true;
    target.celebrating = false;
    target.hp = 0;
    target.vx = 0;
    target.vy = 0;
    target.knockbackVx = 0;
    target.knockbackVy = 0;
    target.blocking = false;
    this.cancelBowCharge(target);
    target.attackPhase = 'IDLE';
    target.attackPhaseRemainingMs = 0;
    target.deaths += 1;

    attacker.kills += 1;
    attacker.celebrating = true;
    attacker.knockedOut = false;
    attacker.vx = 0;
    attacker.vy = 0;
    attacker.knockbackVx = 0;
    attacker.knockbackVy = 0;
    attacker.blocking = false;
    this.cancelBowCharge(attacker);
    attacker.attackPhase = 'IDLE';
    attacker.attackPhaseRemainingMs = 0;

    // Limpiar entradas activas de ambos jugadores para que no quede ataque/movimiento residual
    this.gladiators.forEach((g) => {
      this.clearParticipantInput(g.sessionId);
    });

    this.phase = 'ROUND_CELEBRATION';
    this.roundCelebrationRemainingMs = MEDIEVAL_ROUND_CELEBRATION_MS;
    this.roundWinnerSessionId = attacker.sessionId;
    this.roundWinnerName = attacker.name;

    this.onCombatEvent?.({
      type: 'GLADIATOR_ELIMINATED',
      x: target.x,
      y: target.y,
      attackerSessionId: attacker.sessionId,
      targetSessionId: target.sessionId,
      weaponId: attacker.weaponId,
      roundNumber: this.roundNumber,
      winnerName: attacker.name,
    });

    this.onCombatEvent?.({
      type: 'ROUND_WON',
      x: attacker.x,
      y: attacker.y,
      attackerSessionId: attacker.sessionId,
      targetSessionId: target.sessionId,
      weaponId: attacker.weaponId,
      roundNumber: this.roundNumber,
      winnerName: attacker.name,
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
    this.roundCelebrationRemainingMs = 0;
    this.projectiles.clear();
    this.volleyHitsByAttackAndTarget.clear();
    this.gladiators.forEach((g) => {
      g.vx = 0;
      g.vy = 0;
      g.blocking = false;
      this.cancelBowCharge(g);
      g.attackPhase = 'IDLE';
      g.celebrating = false;
    });
    this.onMatchEnd?.(reason);
  }
}
