import {
  MEDIEVAL_CPU_DIFFICULTIES,
  MEDIEVAL_FIXED_TICK_MS,
  MEDIEVAL_MATCH_DURATION_MS,
  MEDIEVAL_TARGET_KILLS,
  type GladiatorColorId,
  type MedievalAttackHintMessage,
  type MedievalClientInputMessage,
  type MedievalCombatEventPayload,
  type MedievalMatchResultPayload,
  type MedievalPlayerMatchResult,
  type MedievalTrainingConfig,
  type MedievalWeaponId,
} from '../../../shared/config/MedievalArenaConfig';
import {
  MedievalMatchEngine,
  resolveMedievalOutcomesForPair,
} from '../../../shared/medieval/MedievalMatchEngine';
import { MedievalCpuController } from '../../../shared/medieval/MedievalCpuController';
import {
  createInitialMedievalSnapshot,
  type MedievalCombatEventListener,
  type MedievalGladiatorSnapshot,
  type MedievalProjectileSnapshot,
  type MedievalSessionSnapshot,
  type MedievalSnapshotListener,
} from '../../network/MedievalPvpClientService';

const PLAYER_SESSION_ID = 'train_player';
const CPU1_SESSION_ID = 'train_cpu_1';
const CPU2_SESSION_ID = 'train_cpu_2';

/**
 * Controlador local 100% aislado para ENTRENAMIENTO MEDIEVAL:
 *  - Entrenamiento Libre (cualquier arma, cambio en vivo, todos los ataques desbloqueados para práctica).
 *  - Combate contra CPU (Fácil, Normal, Difícil).
 *  - CPU contra CPU (espectador autónomo real).
 *
 * Nunca envía peticiones de red, nunca otorga Estelas, ni altera XP/nivel/desbloqueos de la cuenta.
 */
export class MedievalTrainingController {
  private engine: MedievalMatchEngine | null = null;
  private cpuControllers: MedievalCpuController[] = [];
  private activeConfig: MedievalTrainingConfig | null = null;
  private snapshot: MedievalSessionSnapshot = {
    ...createInitialMedievalSnapshot(),
    isTraining: true,
  };

  private readonly listeners = new Set<MedievalSnapshotListener>();
  private readonly combatEventListeners = new Set<MedievalCombatEventListener>();

  private tickTimerId: ReturnType<typeof setInterval> | null = null;
  private lastTickAtMs = 0;
  private accumulatorMs = 0;
  private lastHudEmitAtMs = 0;
  private paused = false;

  public getSnapshot(): MedievalSessionSnapshot {
    return this.snapshot;
  }

  public getConfig(): MedievalTrainingConfig | null {
    return this.activeConfig;
  }

  public getEngine(): MedievalMatchEngine | null {
    return this.engine;
  }

  public isActive(): boolean {
    return this.engine !== null;
  }

  public isPaused(): boolean {
    return this.paused;
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    this.lastTickAtMs = this.nowMs();
  }

  public subscribe(listener: MedievalSnapshotListener): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public subscribeCombatEvents(listener: MedievalCombatEventListener): () => void {
    this.combatEventListeners.add(listener);
    return () => {
      this.combatEventListeners.delete(listener);
    };
  }

  private nowMs(): number {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  private emitSnapshot(): void {
    this.listeners.forEach((listener) => {
      try {
        listener(this.snapshot);
      } catch {
        // Ignorar errores en listeners individuales
      }
    });
  }

  private emitCombatEvent(event: MedievalCombatEventPayload): void {
    this.combatEventListeners.forEach((listener) => {
      try {
        listener(event);
      } catch {
        // Ignorar
      }
    });
  }

  public startSession(config: MedievalTrainingConfig): void {
    this.stopSession();
    this.activeConfig = { ...config };
    this.paused = false;

    const isFree = config.subMode === 'FREE_PRACTICE';
    const isCpuVsCpu = config.subMode === 'CPU_VS_CPU';
    const matchId = `med_train_${Date.now().toString(36)}`;

    const engine = new MedievalMatchEngine(matchId, {
      targetKills: isFree ? 999 : MEDIEVAL_TARGET_KILLS,
      matchDurationMs: isFree ? 3_600_000 : MEDIEVAL_MATCH_DURATION_MS,
      freePracticeMode: isFree,
      inputTimeoutMs: 600,
      onCombatEvent: (evt) => this.emitCombatEvent(evt),
      onMatchEnd: (reason) => this.handleTrainingMatchEnd(reason),
    });

    const neutralAttrs = {
      vitality: 0,
      attack: 0,
      defense: 0,
      attackSpeed: 0,
    };

    const cpus: MedievalCpuController[] = [];

    if (isCpuVsCpu) {
      const diff1Label = MEDIEVAL_CPU_DIFFICULTIES[config.cpu1Difficulty].label;
      const diff2Label = MEDIEVAL_CPU_DIFFICULTIES[config.cpu2Difficulty].label;
      engine.addParticipant({
        sessionId: CPU1_SESSION_ID,
        accountId: '',
        isAuthenticated: false,
        slotIndex: 0,
        name: `CPU 1 (${diff1Label})`,
        colorId: 'RED',
        level: 1,
        weaponId: config.cpu1WeaponId,
        weaponLevel: config.allowSpecialSkills ? 12 : 5,
        forceUnlockAllMoves: config.allowSpecialSkills,
        attributes: neutralAttrs,
      });
      engine.addParticipant({
        sessionId: CPU2_SESSION_ID,
        accountId: '',
        isAuthenticated: false,
        slotIndex: 1,
        name: `CPU 2 (${diff2Label})`,
        colorId: 'PURPLE',
        level: 1,
        weaponId: config.cpu2WeaponId,
        weaponLevel: config.allowSpecialSkills ? 12 : 5,
        forceUnlockAllMoves: config.allowSpecialSkills,
        attributes: neutralAttrs,
      });
      cpus.push(
        new MedievalCpuController({
          sessionId: CPU1_SESSION_ID,
          difficulty: config.cpu1Difficulty,
          allowSpecialSkills: config.allowSpecialSkills,
          seed: Date.now() ^ 0x51a7,
        }),
        new MedievalCpuController({
          sessionId: CPU2_SESSION_ID,
          difficulty: config.cpu2Difficulty,
          allowSpecialSkills: config.allowSpecialSkills,
          seed: (Date.now() + 7919) ^ 0x9c3f,
        })
      );
      engine.startCountdown();
    } else {
      const oppColor: GladiatorColorId =
        config.playerColorId === 'PURPLE' ? 'RED' : 'PURPLE';
      const cpuDiffLabel = MEDIEVAL_CPU_DIFFICULTIES[config.cpu1Difficulty].label;

      engine.addParticipant({
        sessionId: PLAYER_SESSION_ID,
        accountId: '',
        isAuthenticated: false,
        slotIndex: 0,
        name: config.playerName || 'Gladiador',
        colorId: config.playerColorId,
        level: 1,
        weaponId: config.playerWeaponId,
        weaponLevel: 12,
        forceUnlockAllMoves: true, // En entrenamiento siempre se pueden practicar los 3 ataques
        attributes: neutralAttrs,
      });

      engine.addParticipant({
        sessionId: CPU1_SESSION_ID,
        accountId: '',
        isAuthenticated: false,
        slotIndex: 1,
        name: isFree ? 'Maniquí de Práctica' : `CPU (${cpuDiffLabel})`,
        colorId: oppColor,
        level: 1,
        weaponId: config.cpu1WeaponId,
        weaponLevel: config.allowSpecialSkills ? 12 : 5,
        forceUnlockAllMoves: config.allowSpecialSkills,
        attributes: neutralAttrs,
      });

      cpus.push(
        new MedievalCpuController({
          sessionId: CPU1_SESSION_ID,
          difficulty: config.cpu1Difficulty,
          allowSpecialSkills: config.allowSpecialSkills,
          dummyMode: isFree ? config.freePracticeDummyBehavior : 'NONE',
          seed: Date.now() ^ 0x4b1d,
        })
      );

      if (isFree) {
        engine.startImmediateFreePractice();
      } else {
        engine.startCountdown();
      }
    }

    this.engine = engine;
    this.cpuControllers = cpus;
    this.lastTickAtMs = this.nowMs();
    this.accumulatorMs = 0;
    this.lastHudEmitAtMs = 0;

    this.syncSnapshotFromEngine(true);

    this.tickTimerId = setInterval(() => {
      this.tickLoop();
    }, 16);
  }

  public restartSession(): void {
    if (!this.activeConfig) return;
    this.startSession(this.activeConfig);
  }

  public switchPlayerWeaponLive(weaponId: MedievalWeaponId): boolean {
    if (!this.engine || !this.activeConfig) return false;
    if (this.activeConfig.subMode !== 'FREE_PRACTICE') return false;
    const ok = this.engine.switchWeaponInTraining(PLAYER_SESSION_ID, weaponId, true);
    if (ok) {
      this.activeConfig = { ...this.activeConfig, playerWeaponId: weaponId };
      this.syncSnapshotFromEngine(true);
    }
    return ok;
  }

  public setFreePracticeDummyBehavior(
    behavior: 'PASSIVE' | 'GUARD' | 'LIGHT_SPAR'
  ): void {
    if (!this.activeConfig || this.activeConfig.subMode !== 'FREE_PRACTICE') return;
    this.activeConfig = {
      ...this.activeConfig,
      freePracticeDummyBehavior: behavior,
    };
    this.cpuControllers.forEach((cpu) => cpu.setDummyMode(behavior));
  }

  public finishFreePracticeWithSummary(): void {
    if (!this.engine || !this.activeConfig) return;
    this.handleTrainingMatchEnd('TIME_EXPIRED');
  }

  public sendInput(input: MedievalClientInputMessage): void {
    if (!this.engine || !this.activeConfig) return;
    if (this.activeConfig.subMode === 'CPU_VS_CPU') return;
    this.engine.setParticipantInput(PLAYER_SESSION_ID, input);
  }

  public sendAttack(hint?: MedievalAttackHintMessage): void {
    if (!this.engine || !this.activeConfig) return;
    if (this.activeConfig.subMode === 'CPU_VS_CPU') return;
    this.engine.requestAttack(PLAYER_SESSION_ID, hint);
  }

  public sendDodge(dirX?: number, dirY?: number): void {
    if (!this.engine || !this.activeConfig) return;
    if (this.activeConfig.subMode === 'CPU_VS_CPU') return;
    this.engine.requestDodge(PLAYER_SESSION_ID, dirX, dirY);
  }

  public stopSession(): void {
    if (this.tickTimerId !== null) {
      clearInterval(this.tickTimerId);
      this.tickTimerId = null;
    }
    this.engine = null;
    this.cpuControllers = [];
    this.paused = false;
    this.snapshot = {
      ...createInitialMedievalSnapshot(),
      isTraining: true,
    };
    this.emitSnapshot();
  }

  private tickLoop(): void {
    if (!this.engine || this.paused) {
      this.lastTickAtMs = this.nowMs();
      return;
    }
    const now = this.nowMs();
    const elapsed = Math.min(100, Math.max(0, now - this.lastTickAtMs));
    this.lastTickAtMs = now;
    this.accumulatorMs += elapsed;

    while (this.accumulatorMs >= MEDIEVAL_FIXED_TICK_MS) {
      for (const cpu of this.cpuControllers) {
        cpu.update(this.engine, MEDIEVAL_FIXED_TICK_MS);
      }
      this.engine.step(MEDIEVAL_FIXED_TICK_MS);
      this.accumulatorMs -= MEDIEVAL_FIXED_TICK_MS;
    }

    if (now - this.lastHudEmitAtMs >= 65) {
      this.lastHudEmitAtMs = now;
      this.syncSnapshotFromEngine(false);
    }
  }

  private handleTrainingMatchEnd(
    reason: 'TIME_EXPIRED' | 'TARGET_KILLS_REACHED' | 'OPPONENT_LEFT'
  ): void {
    if (!this.engine || !this.activeConfig) return;
    const participants = Array.from(this.engine.gladiators.values()).sort(
      (a, b) => a.slotIndex - b.slotIndex
    );
    const pA = participants[0];
    const pB = participants[1];

    const resolved =
      pA && pB
        ? resolveMedievalOutcomesForPair(
            { sessionId: pA.sessionId, kills: pA.kills, forfeited: false },
            { sessionId: pB.sessionId, kills: pB.kills, forfeited: false }
          )
        : {
            outcomeType: 'DRAW' as const,
            winnerSessionId: '',
            bySessionId: {},
          };

    const players: MedievalPlayerMatchResult[] = participants.map((p) => ({
      sessionId: p.sessionId,
      accountId: '',
      isAuthenticated: false,
      gladiatorName: p.name,
      colorId: p.colorId,
      weaponId: p.weaponId,
      weaponLevel: p.weaponLevel,
      slotIndex: p.slotIndex,
      kills: p.kills,
      deaths: p.deaths,
      hitsLanded: p.hitsLanded,
      blocksLanded: p.blocksLanded,
      combosCompleted: p.combosCompleted,
      damageDealt: Math.round(p.damageDealt),
      outcome: resolved.bySessionId[p.sessionId] ?? 'DRAW',
      gladiatorLevelAtStart: p.startingLevel,
      goldCoinsEarned: 0, // Entrenamiento nunca otorga Monedas de Oro
      estelasEarned: 0, // Entrenamiento nunca otorga Estelas
      xpEarned: 0, // Entrenamiento nunca otorga XP competitiva
      weaponXpEarned: 0, // Entrenamiento nunca otorga XP de arma
      weaponCanUpgradeNow: false,
      levelsGained: 0,
      newLevel: p.level,
      availableAttributePoints: 0,
      persistedToAccount: false,
    }));

    const payload: MedievalMatchResultPayload = {
      matchId: this.engine.matchId,
      outcomeType: resolved.outcomeType,
      winnerSessionId: resolved.winnerSessionId,
      reason,
      durationMs: Math.round(this.engine.activeCombatMs),
      finishedAtMs: Date.now(),
      isTraining: true,
      players,
    };

    this.engine.phase = 'FINISHED';
    this.syncSnapshotFromEngine(true, payload);
  }

  private syncSnapshotFromEngine(
    force: boolean,
    explicitResult?: MedievalMatchResultPayload
  ): void {
    if (!this.engine || !this.activeConfig) return;

    const gladiators: MedievalGladiatorSnapshot[] = [];
    this.engine.gladiators.forEach((g) => {
      gladiators.push({
        sessionId: g.sessionId,
        accountId: '',
        isAuthenticated: false,
        slotIndex: g.slotIndex,
        connected: true,
        name: g.name,
        colorId: g.colorId,
        level: g.level,
        weaponId: g.weaponId,
        weaponLevel: g.weaponLevel,
        unlockedHeavyAttack: g.unlockedHeavyAttack,
        unlockedSpecialSkill: g.unlockedSpecialSkill,
        x: g.x,
        y: g.y,
        vx: g.vx,
        vy: g.vy,
        aimAngle: g.aimAngle,
        attackAngle: g.attackAngle,
        hp: Math.max(0, Math.round(g.hp)),
        maxHp: Math.max(1, Math.round(g.maxHp)),
        guardStamina: Math.max(0, Math.round(g.guardStamina)),
        maxGuardStamina: Math.max(1, Math.round(g.maxGuardStamina)),
        blocking: g.blocking,
        guardBrokenRemainingMs: Math.ceil(g.guardBrokenRemainingMs),
        staggerRemainingMs: Math.ceil(g.staggerRemainingMs),
        dodgeCooldownRemainingMs: Math.ceil(g.dodgeCooldownRemainingMs),
        dodgeInvulnRemainingMs: Math.ceil(g.dodgeInvulnRemainingMs),
        alive: g.alive,
        knockedOut: g.knockedOut,
        celebrating: g.celebrating,
        respawnRemainingMs: 0,
        spawnProtectionRemainingMs: Math.ceil(g.spawnProtectionRemainingMs),
        attackPhase: g.attackPhase,
        attackKind: g.attackKind,
        attackPhaseRemainingMs: Math.ceil(g.attackPhaseRemainingMs),
        attackCooldownRemainingMs: Math.ceil(g.attackCooldownRemainingMs),
        specialCooldownRemainingMs: Math.ceil(g.specialCooldownRemainingMs),
        specialCooldownMaxMs: g.derived.specialCooldownMs,
        currentAttackId: g.currentAttackId,
        hitFlashRemainingMs: Math.ceil(g.hitFlashRemainingMs),
        bowCharging: g.bowCharging,
        bowChargeMs: Math.round(g.bowChargeMs),
        bowChargeTier: g.bowChargeTier,
        comboStep: g.comboStep,
        kills: g.kills,
        deaths: g.deaths,
        hitsLanded: g.hitsLanded,
        blocksLanded: g.blocksLanded,
        combosCompleted: g.combosCompleted,
        damageDealt: Math.round(g.damageDealt),
        lastProcessedInputSeq: g.lastProcessedInputSeq,
      });
    });
    gladiators.sort((a, b) => a.slotIndex - b.slotIndex);

    const projectiles: MedievalProjectileSnapshot[] = [];
    this.engine.projectiles.forEach((p) => {
      projectiles.push({
        id: p.id,
        ownerSessionId: p.ownerSessionId,
        weaponId: p.weaponId,
        attackKind: p.attackKind,
        chargeTier: p.chargeTier,
        isPiercing: p.maxPierceTargets > 1,
        x: p.x,
        y: p.y,
        vx: p.vx,
        vy: p.vy,
        angle: p.angle,
      });
    });

    const localSessionId =
      this.activeConfig.subMode === 'CPU_VS_CPU'
        ? ''
        : PLAYER_SESSION_ID;

    const matchResult = explicitResult ?? this.snapshot.matchResult;

    this.snapshot = {
      connectionState: 'CONNECTED',
      phase: this.engine.phase,
      roomId: 'local_medieval_training',
      matchId: this.engine.matchId,
      localSessionId,
      targetKills: this.engine.targetKills,
      matchDurationMs: this.engine.matchDurationMs,
      remainingTimeMs: Math.ceil(this.engine.remainingTimeMs),
      countdownRemainingMs: Math.ceil(this.engine.countdownRemainingMs),
      roundNumber: this.engine.roundNumber,
      roundCelebrationRemainingMs: Math.ceil(
        this.engine.roundCelebrationRemainingMs
      ),
      roundWinnerSessionId: this.engine.roundWinnerSessionId,
      roundWinnerName: this.engine.roundWinnerName,
      outcomeType: matchResult?.outcomeType ?? 'NONE',
      winnerSessionId: matchResult?.winnerSessionId ?? '',
      rewardsSettled: Boolean(matchResult),
      gladiators,
      projectiles,
      matchResult: force ? (explicitResult ?? null) : this.snapshot.matchResult,
      pingMs: 0,
      errorMessage: null,
      isTraining: true,
      trainingSubMode: this.activeConfig.subMode,
    };

    this.emitSnapshot();
  }
}

export const medievalTrainingController = new MedievalTrainingController();
