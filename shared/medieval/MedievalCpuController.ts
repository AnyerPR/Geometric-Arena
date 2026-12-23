/**
 * ARENA MEDIEVAL — CONTROLADOR DE INTELIGENCIA ARTIFICIAL (CPU)
 *
 * Módulo puro (sin DOM ni Phaser) utilizado en:
 *  - Entrenamiento Libre (modo sparring / guardia / pasivo)
 *  - Combate contra CPU (Fácil / Normal / Difícil)
 *  - CPU contra CPU (espectador autónomo real)
 *  - Pruebas automatizadas en Node.js
 *
 * La dificultad modifica el comportamiento táctico real (tiempo de reacción,
 * lectura de distancia, bloqueos, esquivas, contraataques, combos y gestión de resistencia),
 * nunca mediante daño o salud injustos.
 */

import {
  MEDIEVAL_ARENA_OBSTACLES,
  MEDIEVAL_COLISEUM_CENTER_X,
  MEDIEVAL_COLISEUM_CENTER_Y,
  MEDIEVAL_COMBAT_RX,
  MEDIEVAL_COMBAT_RY,
  MEDIEVAL_CPU_DIFFICULTIES,
  MEDIEVAL_DODGE_STAMINA_COST,
  MEDIEVAL_GLADIATOR_RADIUS,
  getMedievalWeaponSpec,
  type MedievalAttackKind,
  type MedievalClientInputMessage,
  type MedievalCpuDifficulty,
} from '../config/MedievalArenaConfig';
import { normalizeAngleRad } from '../math/PlayerPhysicsMath';
import {
  hasMedievalLineOfSight,
  type MedievalGladiatorState,
  type MedievalMatchEngine,
} from './MedievalMatchEngine';

export interface MedievalCpuOptions {
  readonly sessionId: string;
  readonly difficulty: MedievalCpuDifficulty;
  readonly allowSpecialSkills?: boolean;
  readonly dummyMode?: 'NONE' | 'PASSIVE' | 'GUARD' | 'LIGHT_SPAR';
  readonly seed?: number;
}

export interface MedievalCpuTelemetry {
  readonly reactionsTaken: number;
  readonly blocksTriggered: number;
  readonly dodgesTriggered: number;
  readonly heavyAttacksTriggered: number;
  readonly specialAttacksTriggered: number;
  readonly normalAttacksTriggered: number;
}

export class MedievalCpuController {
  public readonly sessionId: string;
  public readonly difficulty: MedievalCpuDifficulty;
  private readonly allowSpecialSkills: boolean;
  private dummyMode: 'NONE' | 'PASSIVE' | 'GUARD' | 'LIGHT_SPAR';

  private rngState: number;
  private seq = 1;
  private decisionCooldownMs = 0;
  private strafeSign = 1;
  private strafeTimerMs = 900;
  private holdBlockRemainingMs = 0;
  private lastPositionX = 0;
  private lastPositionY = 0;
  private stuckCheckTimerMs = 0;
  private unstuckTimerMs = 0;
  private unstuckAngle = 0;

  private lastMoveX = 0;
  private lastMoveY = 0;
  private lastAimAngle = 0;
  private lastBlocking = false;

  // Telemetría observable para verificar diferencias reales entre dificultades
  private reactionsTaken = 0;
  private blocksTriggered = 0;
  private dodgesTriggered = 0;
  private heavyAttacksTriggered = 0;
  private specialAttacksTriggered = 0;
  private normalAttacksTriggered = 0;

  constructor(options: MedievalCpuOptions) {
    this.sessionId = options.sessionId;
    this.difficulty = options.difficulty;
    this.allowSpecialSkills = options.allowSpecialSkills !== false;
    this.dummyMode = options.dummyMode ?? 'NONE';
    this.rngState = (options.seed ?? 0x9e3779b9) >>> 0;
    if (this.rngState === 0) this.rngState = 1337;
  }

  public setDummyMode(mode: 'NONE' | 'PASSIVE' | 'GUARD' | 'LIGHT_SPAR'): void {
    this.dummyMode = mode;
  }

  public getTelemetry(): MedievalCpuTelemetry {
    return {
      reactionsTaken: this.reactionsTaken,
      blocksTriggered: this.blocksTriggered,
      dodgesTriggered: this.dodgesTriggered,
      heavyAttacksTriggered: this.heavyAttacksTriggered,
      specialAttacksTriggered: this.specialAttacksTriggered,
      normalAttacksTriggered: this.normalAttacksTriggered,
    };
  }

  private nextRand(): number {
    // Xorshift32 determinista para comportamiento reproducible y fluido
    let x = this.rngState;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x >>> 0;
    return (this.rngState & 0x7fffffff) / 0x7fffffff;
  }

  public update(engine: MedievalMatchEngine, deltaMs: number): void {
    const self = engine.gladiators.get(this.sessionId);
    if (!self) return;

    // Buscar oponente activo
    let opponent: MedievalGladiatorState | null = null;
    engine.gladiators.forEach((other) => {
      if (other.sessionId !== this.sessionId) {
        opponent = other;
      }
    });

    if (engine.phase !== 'IN_GAME' || !self.alive || !opponent) {
      this.holdBlockRemainingMs = 0;
      engine.setParticipantInput(this.sessionId, {
        seq: this.seq++,
        moveX: 0,
        moveY: 0,
        aimAngle: self.aimAngle,
        blocking: false,
        attacking: false,
      });
      return;
    }

    const opp = opponent as MedievalGladiatorState;
    const dx = opp.x - self.x;
    const dy = opp.y - self.y;
    const dist = Math.hypot(dx, dy);
    const exactAngleToOpp = Math.atan2(dy, dx);

    // Modos especiales del muñeco de Entrenamiento Libre
    if (this.dummyMode === 'PASSIVE') {
      engine.setParticipantInput(this.sessionId, {
        seq: this.seq++,
        moveX: 0,
        moveY: 0,
        aimAngle: exactAngleToOpp,
        blocking: false,
        attacking: false,
      });
      return;
    }

    if (this.dummyMode === 'GUARD') {
      engine.setParticipantInput(this.sessionId, {
        seq: this.seq++,
        moveX: 0,
        moveY: 0,
        aimAngle: exactAngleToOpp,
        blocking: self.guardBrokenRemainingMs <= 0 && self.guardStamina > 14,
        attacking: false,
      });
      return;
    }

    const spec =
      this.dummyMode === 'LIGHT_SPAR'
        ? MEDIEVAL_CPU_DIFFICULTIES.EASY
        : MEDIEVAL_CPU_DIFFICULTIES[this.difficulty];

    this.decisionCooldownMs = Math.max(0, this.decisionCooldownMs - deltaMs);
    this.holdBlockRemainingMs = Math.max(0, this.holdBlockRemainingMs - deltaMs);
    this.strafeTimerMs = Math.max(0, this.strafeTimerMs - deltaMs);
    this.unstuckTimerMs = Math.max(0, this.unstuckTimerMs - deltaMs);

    if (this.strafeTimerMs <= 0) {
      this.strafeSign = this.nextRand() < 0.5 ? -1 : 1;
      this.strafeTimerMs = 650 + this.nextRand() * 950;
    }

    // Detector anti-atasco contra pilares o bordes del coliseo
    this.stuckCheckTimerMs += deltaMs;
    if (this.stuckCheckTimerMs >= 320) {
      const moved = Math.hypot(
        self.x - this.lastPositionX,
        self.y - this.lastPositionY
      );
      if (
        moved < 9 &&
        Math.hypot(this.lastMoveX, this.lastMoveY) > 0.35 &&
        self.attackPhase === 'IDLE' &&
        !self.blocking
      ) {
        // Dirigirse hacia el centro del coliseo + desplazamiento perpendicular para rodear pilar
        const toCenter = Math.atan2(
          MEDIEVAL_COLISEUM_CENTER_Y - self.y,
          MEDIEVAL_COLISEUM_CENTER_X - self.x
        );
        this.unstuckAngle = normalizeAngleRad(
          toCenter + this.strafeSign * 0.65
        );
        this.unstuckTimerMs = 420;
      }
      this.lastPositionX = self.x;
      this.lastPositionY = self.y;
      this.stuckCheckTimerMs = 0;
    }

    let triggerAttackKind: MedievalAttackKind | null = null;
    let triggerDodge = false;

    // Toma de decisiones tácticas según intervalo de reacción de la dificultad
    if (this.decisionCooldownMs <= 0) {
      this.decisionCooldownMs =
        spec.reactionIntervalMs * (0.82 + this.nextRand() * 0.36);
      this.reactionsTaken += 1;

      const myWeapon = getMedievalWeaponSpec(self.weaponId);
      const myNormalReach = self.derived.reachPx + MEDIEVAL_GLADIATOR_RADIUS;
      const myHeavyReach =
        myNormalReach + myWeapon.moves.HEAVY.reachBonusPx;
      const mySpecialReach =
        myNormalReach + myWeapon.moves.SPECIAL.reachBonusPx;
      const oppWeapon = getMedievalWeaponSpec(opp.weaponId);
      const oppThreatRange =
        opp.derived.reachPx +
        (opp.attackKind === 'SPECIAL'
          ? oppWeapon.moves.SPECIAL.reachBonusPx
          : opp.attackKind === 'HEAVY'
            ? oppWeapon.moves.HEAVY.reachBonusPx
            : 0) +
        MEDIEVAL_GLADIATOR_RADIUS +
        24;

      const jitter = (this.nextRand() * 2 - 1) * spec.aimJitterRad;
      this.lastAimAngle = normalizeAngleRad(exactAngleToOpp + jitter);

      // 1. Defensa reactiva si el oponente está cargando o ejecutando ataque en alcance,
      //    o si una flecha enemiga se aproxima hacia el gladiador
      const oppIsAttacking =
        opp.attackPhase === 'WINDUP' || opp.attackPhase === 'ACTIVE';
      let incomingProjectileThreat = false;
      let incomingProjectileHeavy = false;
      engine.projectiles.forEach((proj) => {
        if (proj.ownerSessionId === this.sessionId) return;
        const rx = self.x - proj.x;
        const ry = self.y - proj.y;
        const pDist = Math.hypot(rx, ry);
        if (pDist > 260) return;
        const speed = Math.hypot(proj.vx, proj.vy);
        if (speed < 1) return;
        const dot = (rx * proj.vx + ry * proj.vy) / (pDist * speed);
        if (dot > 0.84) {
          incomingProjectileThreat = true;
          if (proj.attackKind === 'HEAVY' || proj.attackKind === 'SPECIAL') {
            incomingProjectileHeavy = true;
          }
        }
      });

      const inDanger =
        (oppIsAttacking &&
          (oppWeapon.attackStyle === 'RANGED'
            ? dist <= oppThreatRange &&
              hasMedievalLineOfSight(opp.x, opp.y, self.x, self.y, 4)
            : dist <= oppThreatRange)) ||
        incomingProjectileThreat;

      if (
        inDanger &&
        self.attackPhase === 'IDLE' &&
        self.guardBrokenRemainingMs <= 0
      ) {
        const oppIsHeavyOrSpecial =
          opp.attackKind === 'HEAVY' ||
          opp.attackKind === 'SPECIAL' ||
          incomingProjectileHeavy;
        const dodgeProb = oppIsHeavyOrSpecial
          ? spec.dodgeReactionChance * 1.25
          : spec.dodgeReactionChance;

        if (
          self.dodgeCooldownRemainingMs <= 0 &&
          self.guardStamina >= MEDIEVAL_DODGE_STAMINA_COST + 10 &&
          this.nextRand() < dodgeProb
        ) {
          triggerDodge = true;
          this.dodgesTriggered += 1;
        } else if (
          self.guardStamina >= spec.staminaReserveFloor &&
          this.nextRand() < spec.blockReactionChance
        ) {
          this.holdBlockRemainingMs = oppIsHeavyOrSpecial ? 360 : 260;
          this.blocksTriggered += 1;
        }
      }

      const isRangedWeapon = myWeapon.attackStyle === 'RANGED';
      const hasClearShot =
        !isRangedWeapon || hasMedievalLineOfSight(self.x, self.y, opp.x, opp.y, 6);

      // 2. Oportunidad ofensiva si no está bloqueando ni esquivando
      if (
        !triggerDodge &&
        this.holdBlockRemainingMs <= 0 &&
        self.attackPhase === 'IDLE' &&
        self.attackCooldownRemainingMs <= 0 &&
        self.guardBrokenRemainingMs <= 0 &&
        hasClearShot
      ) {
        const oppRecoveringOrBroken =
          opp.attackPhase === 'RECOVERY' || opp.guardBrokenRemainingMs > 0;
        const canUseSpecial =
          this.allowSpecialSkills &&
          self.unlockedSpecialSkill &&
          self.specialCooldownRemainingMs <= 0 &&
          self.guardStamina >=
            self.derived.specialStaminaCost +
              Math.max(0, spec.staminaReserveFloor - 18);
        const canUseHeavy =
          self.unlockedHeavyAttack &&
          self.guardStamina >=
            self.derived.heavyStaminaCost +
              Math.max(0, spec.staminaReserveFloor - 14);

        const punishBonus =
          oppRecoveringOrBroken && this.nextRand() < spec.punishRecoveryChance
            ? 0.35
            : 0;

        // Especial cuando el oponente está en rango del especial o recuperándose
        if (
          canUseSpecial &&
          dist <= mySpecialReach + 12 &&
          this.nextRand() < spec.specialUseChance + punishBonus
        ) {
          triggerAttackKind = 'SPECIAL';
          this.specialAttacksTriggered += 1;
        } else if (
          // Ataque fuerte contra rival cubriéndose (rompe-guardias) o castigando recuperación
          canUseHeavy &&
          dist <= myHeavyReach + 8 &&
          (opp.blocking || oppRecoveringOrBroken || this.nextRand() < spec.heavyUseChance) &&
          this.nextRand() < spec.heavyUseChance + (opp.blocking ? 0.35 : 0) + punishBonus
        ) {
          triggerAttackKind = 'HEAVY';
          this.heavyAttacksTriggered += 1;
        } else if (dist <= myNormalReach + 6) {
          // Ataque normal y continuación de combo
          const continueChance =
            self.comboStep > 0 ? spec.comboContinueChance : 0.65 + punishBonus;
          if (this.nextRand() < continueChance) {
            triggerAttackKind = 'NORMAL';
            this.normalAttacksTriggered += 1;
          }
        }
      }

      // 3. Planificación de posicionamiento táctico (espaciado óptimo por arma + esquiva de pilares)
      const desiredDist = isRangedWeapon
        ? Math.min(320, Math.max(220, self.derived.reachPx * 0.68))
        : Math.max(52, self.derived.reachPx * 0.84);
      let moveX = 0;
      let moveY = 0;

      if (this.unstuckTimerMs > 0) {
        moveX = Math.cos(this.unstuckAngle);
        moveY = Math.sin(this.unstuckAngle);
      } else {
        const dirX = dist > 0.001 ? dx / dist : Math.cos(exactAngleToOpp);
        const dirY = dist > 0.001 ? dy / dist : Math.sin(exactAngleToOpp);
        const perpX = -dirY * this.strafeSign;
        const perpY = dirX * this.strafeSign;

        const lowStaminaRetreat =
          self.guardStamina < spec.staminaReserveFloor &&
          this.difficulty === 'HARD';

        if (isRangedWeapon && !hasClearShot) {
          // Buscar ángulo limpio rodeando el pilar
          moveX = perpX * 0.95 + dirX * 0.25;
          moveY = perpY * 0.95 + dirY * 0.25;
        } else if (isRangedWeapon && dist < 175) {
          // Arquero mantiene distancia segura cuando el rival se acerca demasiado
          moveX = -dirX * 0.85 + perpX * (0.65 * spec.strafeWeight + 0.25);
          moveY = -dirY * 0.85 + perpY * (0.65 * spec.strafeWeight + 0.25);
        } else if (lowStaminaRetreat && dist < desiredDist + 90) {
          // En Difícil, gestionar distancia brevemente para recuperar resistencia
          moveX = -dirX * 0.8 + perpX * 0.6;
          moveY = -dirY * 0.8 + perpY * 0.6;
        } else if (dist > desiredDist + 24) {
          // Acercarse al rango ideal con leve desplazamiento lateral
          moveX = dirX * 0.92 + perpX * (spec.strafeWeight * 0.42);
          moveY = dirY * 0.92 + perpY * (spec.strafeWeight * 0.42);
        } else if (dist < desiredDist - 26 && myWeapon.reachPx >= 96) {
          // Armas largas (Lanza / Alabarda / Arco) mantienen distancia óptima
          moveX = -dirX * 0.55 + perpX * (0.75 * spec.strafeWeight + 0.2);
          moveY = -dirY * 0.55 + perpY * (0.75 * spec.strafeWeight + 0.2);
        } else {
          // Duelo en rango óptimo: rodear al oponente
          moveX = perpX * spec.strafeWeight + dirX * 0.18;
          moveY = perpY * spec.strafeWeight + dirY * 0.18;
        }

        // Fuerza repulsiva suave contra los 4 pilares para no quedarse atascado
        for (const obs of MEDIEVAL_ARENA_OBSTACLES) {
          const ox = self.x - obs.x;
          const oy = self.y - obs.y;
          const od = Math.hypot(ox, oy);
          const safeDist = obs.radius + MEDIEVAL_GLADIATOR_RADIUS + 46;
          if (od < safeDist && od > 0.01) {
            const push = (safeDist - od) / safeDist;
            const nx = ox / od;
            const ny = oy / od;
            // Repulsión + componente tangencial para rodear el pilar limpiamente
            moveX += (nx * 1.15 - ny * this.strafeSign * 0.7) * push;
            moveY += (ny * 1.15 + nx * this.strafeSign * 0.7) * push;
          }
        }

        // Fuerza suave hacia el interior si se acerca demasiado al muro elíptico del coliseo
        const ex = (self.x - MEDIEVAL_COLISEUM_CENTER_X) / (MEDIEVAL_COMBAT_RX - 55);
        const ey = (self.y - MEDIEVAL_COLISEUM_CENTER_Y) / (MEDIEVAL_COMBAT_RY - 55);
        const eNorm = Math.hypot(ex, ey);
        if (eNorm > 0.88) {
          const pull = Math.min(1.4, (eNorm - 0.88) * 5.0);
          moveX -= (ex / eNorm) * pull;
          moveY -= (ey / eNorm) * pull;
        }
      }

      const mMag = Math.hypot(moveX, moveY);
      if (mMag > 1) {
        moveX /= mMag;
        moveY /= mMag;
      }

      this.lastMoveX = moveX;
      this.lastMoveY = moveY;
      this.lastBlocking =
        this.holdBlockRemainingMs > 0 && self.guardBrokenRemainingMs <= 0;
    }

    const input: MedievalClientInputMessage = {
      seq: this.seq++,
      moveX: this.lastMoveX,
      moveY: this.lastMoveY,
      aimAngle: this.lastAimAngle,
      blocking: this.lastBlocking && this.holdBlockRemainingMs > 0,
      attacking: triggerAttackKind !== null,
      attackKind: triggerAttackKind ?? 'NORMAL',
      dodge: triggerDodge,
    };

    engine.setParticipantInput(this.sessionId, input);
  }
}
