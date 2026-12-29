import {
  PVP_KILL_PAUSE_DURATION_MS,
  PVP_MATCH_DURATION_MS,
  type PvpActionHintMessage,
  type PvpAmmoType,
  type PvpClientInputMessage,
  type PvpCombatEventPayload,
  type PvpMatchResultPayload,
  type PvpPhase,
  type PvpPlayerMatchResult,
  type PvpShopItemId,
  type PvpShopPurchaseResult,
} from '../../../shared/config/PvpConfig';
import {
  PVP_CPU_DIFFICULTY_PROFILES,
  PVP_LOCAL_CPU_SESSION_ID,
  PVP_LOCAL_HUMAN_SESSION_ID,
  PVP_TRAINING_REWARD_POLICY,
  resolvePvpTrainingOutcome,
  type PvpCpuDifficulty,
} from '../../../shared/config/PvpCpuConfig';
import {
  PvpMatchEngine,
  type PvpEngineMeteorite,
  type PvpEngineProjectile,
  type PvpEngineShip,
  type PvpEngineTelemetry,
} from '../../../shared/pvp/PvpMatchEngine';
import { PvpCpuAiController } from './PvpCpuAiController';
import { playerCosmeticStore } from './PlayerCosmeticStore';

export interface LocalPvpSimulationState {
  matchId: string;
  difficulty: PvpCpuDifficulty;
  phase: PvpPhase;
  roundNumber: number;
  matchDurationMs: number;
  remainingTimeMs: number;
  countdownRemainingMs: number;
  pauseRemainingMs: number;
  lastEliminatedSessionId: string;
  lastKillerSessionId: string;
  outcomeType: 'NONE' | 'WIN' | 'DRAW';
  winnerSessionId: string;
  rewardsSettled: boolean;
  players: Map<string, PvpEngineShip>;
  projectiles: Map<string, PvpEngineProjectile>;
  meteorites: Map<string, PvpEngineMeteorite>;
}

export interface LocalPvpTrainingTelemetry {
  readonly cpuShotsFired: number;
  readonly cpuDashesExecuted: number;
  readonly cpuAbilitiesExecuted: number;
  readonly cpuLaserSwings: number;
  readonly cpuParries: number;
  readonly cpuHitsLanded: number;
  readonly humanHitsLanded: number;
  readonly bouncesCount: number;
  readonly areaExplosionsCount: number;
  readonly stickyAttachmentsCount: number;
  readonly stickyDetonationsCount: number;
  readonly blockCollisionsBlocked: number;
  readonly projectileBlockHits: number;
}

/**
 * Simulación local 100% offline para PVP CONTRA CPU (1 vs 1) basada en `PvpMatchEngine`.
 *
 * Comparte exactamente el mismo motor de reglas que `PvpArenaRoom` (10 eliminaciones,
 * pausa de 15 s en zonas seguras con botón LISTO, tienda con créditos temporales, láser cuerpo a cuerpo,
 * parry con desvío y los 4 tipos de munición), con garantía absoluta de 0 recompensas
 * competitivas y cero llamadas de red.
 */
export class LocalPvpCpuSimulation {
  public readonly engine: PvpMatchEngine;
  public readonly state: LocalPvpSimulationState;

  private readonly aiController: PvpCpuAiController;
  private readonly onMatchFinished: (result: PvpMatchResultPayload) => void;
  private finalResult: PvpMatchResultPayload | null = null;
  private cpuInputSeq = 0;
  private readonly projectileScratch: PvpEngineProjectile[] = [];

  constructor(options: {
    difficulty: PvpCpuDifficulty;
    humanPlayerName: string;
    onCombatEvent?: (event: PvpCombatEventPayload) => void;
    onMatchFinished?: (result: PvpMatchResultPayload) => void;
    rng?: () => number;
    skipCountdown?: boolean;
  }) {
    const profile = PVP_CPU_DIFFICULTY_PROFILES[options.difficulty];
    this.aiController = new PvpCpuAiController(options.difficulty, options.rng);
    this.onMatchFinished = options.onMatchFinished ?? (() => {});

    const matchId = `pvp_cpu_${options.difficulty.toLowerCase()}_${Date.now().toString(36)}`;
    this.engine = new PvpMatchEngine(matchId, {
      onCombatEvent: options.onCombatEvent,
      onMatchEnd: (reason) => {
        this.finalizeTrainingMatch(reason);
      },
    });

    const equipped = playerCosmeticStore.getEquippedSnapshot();
    this.engine.addParticipant({
      sessionId: PVP_LOCAL_HUMAN_SESSION_ID,
      name: options.humanPlayerName.trim() || 'Piloto',
      slotIndex: 0,
      accountId: '',
      isAuthenticated: false,
      skinId: equipped.skinId,
      trailId: equipped.trailId,
      unlockedSkinIds: Array.from(equipped.unlockedIds),
      unlockedLaserTrailIds: Array.from(equipped.unlockedIds),
    });
    this.engine.addParticipant({
      sessionId: PVP_LOCAL_CPU_SESSION_ID,
      name: profile.botName,
      slotIndex: 1,
      accountId: '',
      isAuthenticated: false,
    });

    this.engine.startCountdown(options.skipCountdown === true);
    this.aiController.reset(this.getCpuShip().aimAngle);

    this.state = {
      matchId,
      difficulty: options.difficulty,
      phase: this.engine.phase,
      roundNumber: this.engine.roundNumber,
      matchDurationMs: this.engine.matchDurationMs,
      remainingTimeMs: this.engine.remainingTimeMs,
      countdownRemainingMs: this.engine.countdownRemainingMs,
      pauseRemainingMs: this.engine.pauseRemainingMs,
      lastEliminatedSessionId: this.engine.lastEliminatedSessionId,
      lastKillerSessionId: this.engine.lastKillerSessionId,
      outcomeType: 'NONE',
      winnerSessionId: '',
      rewardsSettled: false,
      players: this.engine.ships,
      projectiles: this.engine.projectiles,
      meteorites: this.engine.meteorites,
    };
  }

  public getHumanShip(): PvpEngineShip {
    return this.engine.ships.get(PVP_LOCAL_HUMAN_SESSION_ID)!;
  }

  public getCpuShip(): PvpEngineShip {
    return this.engine.ships.get(PVP_LOCAL_CPU_SESSION_ID)!;
  }

  public getFinalResult(): PvpMatchResultPayload | null {
    return this.finalResult;
  }

  public getTelemetry(): LocalPvpTrainingTelemetry {
    const raw: PvpEngineTelemetry = this.engine.getTelemetry();
    return {
      cpuShotsFired: raw.shotsFiredBySession[PVP_LOCAL_CPU_SESSION_ID] ?? 0,
      cpuDashesExecuted: raw.dashesBySession[PVP_LOCAL_CPU_SESSION_ID] ?? 0,
      cpuAbilitiesExecuted: raw.abilitiesBySession[PVP_LOCAL_CPU_SESSION_ID] ?? 0,
      cpuLaserSwings: raw.laserSwingsBySession[PVP_LOCAL_CPU_SESSION_ID] ?? 0,
      cpuParries: raw.parriesBySession[PVP_LOCAL_CPU_SESSION_ID] ?? 0,
      cpuHitsLanded: raw.hitsLandedBySession[PVP_LOCAL_CPU_SESSION_ID] ?? 0,
      humanHitsLanded: raw.hitsLandedBySession[PVP_LOCAL_HUMAN_SESSION_ID] ?? 0,
      bouncesCount: raw.bouncesCount,
      areaExplosionsCount: raw.areaExplosionsCount,
      stickyAttachmentsCount: raw.stickyAttachmentsCount,
      stickyDetonationsCount: raw.stickyDetonationsCount,
      blockCollisionsBlocked: raw.blockCollisionsBlocked,
      projectileBlockHits: raw.projectileBlockHits,
    };
  }

  public setHumanInput(input: PvpClientInputMessage): void {
    this.engine.setParticipantInput(PVP_LOCAL_HUMAN_SESSION_ID, input);
  }

  public requestHumanDash(hint?: PvpActionHintMessage): boolean {
    const ok = this.engine.requestDash(PVP_LOCAL_HUMAN_SESSION_ID, hint);
    this.syncPublicState();
    return ok;
  }

  public requestHumanLaser(hint?: PvpActionHintMessage): boolean {
    const ok = this.engine.requestLaser(PVP_LOCAL_HUMAN_SESSION_ID, hint);
    this.syncPublicState();
    return ok;
  }

  public requestHumanAbility(hint?: PvpActionHintMessage): boolean {
    const ok = this.engine.requestAbility(PVP_LOCAL_HUMAN_SESSION_ID, hint);
    this.syncPublicState();
    return ok;
  }

  public selectHumanAmmo(ammoType: PvpAmmoType): boolean {
    const ok = this.engine.selectAmmo(PVP_LOCAL_HUMAN_SESSION_ID, ammoType);
    this.syncPublicState();
    return ok;
  }

  public purchaseHumanShopItem(itemId: PvpShopItemId): PvpShopPurchaseResult {
    const res = this.engine.purchaseShopItem(PVP_LOCAL_HUMAN_SESSION_ID, itemId);
    this.syncPublicState();
    return res;
  }

  public setHumanPauseReady(ready: boolean): {
    readonly ok: boolean;
    readonly ready: boolean;
    readonly resumed: boolean;
  } {
    if (ready && this.engine.phase === 'ROUND_PAUSE') {
      const cpu = this.getCpuShip();
      const human = this.getHumanShip();
      // Permitir que la CPU concluya compras asequibles pendientes antes de reanudar
      for (let i = 0; i < 6; i += 1) {
        const buyId = this.aiController.pickShopPurchaseDuringPause(
          2_000,
          cpu,
          human
        );
        if (!buyId) break;
        const purchase = this.engine.purchaseShopItem(
          PVP_LOCAL_CPU_SESSION_ID,
          buyId
        );
        if (!purchase.ok) break;
      }
      this.engine.setRoundPauseReady(PVP_LOCAL_CPU_SESSION_ID, true);
    }

    const res = this.engine.setRoundPauseReady(
      PVP_LOCAL_HUMAN_SESSION_ID,
      ready
    );
    this.syncPublicState();
    return res;
  }

  public step(deltaMs: number): void {
    const safeDelta = Math.max(0, Math.min(deltaMs, 100));
    if (safeDelta <= 0) return;

    const cpu = this.getCpuShip();
    const human = this.getHumanShip();

    if (this.engine.phase === 'IN_GAME') {
      this.projectileScratch.length = 0;
      this.engine.projectiles.forEach((proj) => {
        this.projectileScratch.push(proj);
      });
      const decision = this.aiController.update(
        safeDelta,
        cpu,
        human,
        this.projectileScratch
      );

      if (decision.selectAmmo) {
        this.engine.selectAmmo(PVP_LOCAL_CPU_SESSION_ID, decision.selectAmmo);
      }

      this.cpuInputSeq += 1;
      this.engine.setParticipantInput(PVP_LOCAL_CPU_SESSION_ID, {
        seq: this.cpuInputSeq,
        moveX: decision.moveX,
        moveY: decision.moveY,
        aimAngle: decision.aimAngle,
        firing: decision.firing,
      });

      if (decision.requestLaser) {
        // Actualizar aimAngle justo antes de activar el láser/parry para reflejar dirección exacta
        cpu.aimAngle = decision.aimAngle;
        this.engine.requestLaser(PVP_LOCAL_CPU_SESSION_ID, {
          aimAngle: decision.aimAngle,
        });
      }

      if (decision.requestDash) {
        this.engine.requestDash(PVP_LOCAL_CPU_SESSION_ID, {
          moveX: decision.moveX,
          moveY: decision.moveY,
          aimAngle: decision.aimAngle,
        });
      }

      if (decision.requestAbility) {
        this.engine.requestAbility(PVP_LOCAL_CPU_SESSION_ID, {
          moveX: decision.moveX,
          moveY: decision.moveY,
          aimAngle: decision.aimAngle,
        });
      }
    } else if (this.engine.phase === 'ROUND_PAUSE') {
      // La CPU también compra mejoras y munición en la pausa de 15 s con sus propios créditos
      const buyId = this.aiController.pickShopPurchaseDuringPause(
        safeDelta,
        cpu,
        human
      );
      if (buyId) {
        this.engine.purchaseShopItem(PVP_LOCAL_CPU_SESSION_ID, buyId);
      } else if (
        !cpu.pauseReady &&
        this.engine.pauseRemainingMs <= PVP_KILL_PAUSE_DURATION_MS - 1_500
      ) {
        // Una vez abastecida, la CPU indica LISTO (esperando al jugador o al límite de 15 s)
        this.engine.setRoundPauseReady(PVP_LOCAL_CPU_SESSION_ID, true);
      }

      // Movimiento tranquilo dentro de su zona segura sin disparar
      this.cpuInputSeq += 1;
      this.engine.setParticipantInput(PVP_LOCAL_CPU_SESSION_ID, {
        seq: this.cpuInputSeq,
        moveX: 0,
        moveY: 0,
        aimAngle: Math.PI,
        firing: false,
      });
    }

    this.engine.step(safeDelta);
    this.syncPublicState();
  }

  public forceFinishForTest(): PvpMatchResultPayload {
    this.engine.forceExpireTimerForTest();
    this.syncPublicState();
    return this.finalResult!;
  }

  private syncPublicState(): void {
    this.state.phase = this.engine.phase;
    this.state.roundNumber = this.engine.roundNumber;
    this.state.remainingTimeMs = this.engine.remainingTimeMs;
    this.state.countdownRemainingMs = this.engine.countdownRemainingMs;
    this.state.pauseRemainingMs = this.engine.pauseRemainingMs;
    this.state.lastEliminatedSessionId = this.engine.lastEliminatedSessionId;
    this.state.lastKillerSessionId = this.engine.lastKillerSessionId;
  }

  private finalizeTrainingMatch(
    reason: 'TIME_EXPIRED' | 'TARGET_KILLS_REACHED' | 'OPPONENT_LEFT'
  ): void {
    if (this.finalResult) return;

    const human = this.getHumanShip();
    const cpu = this.getCpuShip();
    const resolved = resolvePvpTrainingOutcome(
      { sessionId: human.sessionId, kills: human.kills },
      { sessionId: cpu.sessionId, kills: cpu.kills }
    );

    this.state.phase = 'FINISHED';
    this.state.outcomeType = resolved.outcomeType;
    this.state.winnerSessionId = resolved.winnerSessionId;
    this.state.rewardsSettled = false;

    const players: PvpPlayerMatchResult[] = [human, cpu].map((ship) => ({
      sessionId: ship.sessionId,
      accountId: '',
      isAuthenticated: false,
      name: ship.name,
      slotIndex: ship.slotIndex,
      kills: ship.kills,
      deaths: ship.deaths,
      outcome: resolved.outcomeBySessionId[ship.sessionId] ?? 'DRAW',
      estelasEarned: PVP_TRAINING_REWARD_POLICY.estelasEarned,
      victoryPointsEarned: PVP_TRAINING_REWARD_POLICY.victoryPointsEarned,
      persistedToAccount: PVP_TRAINING_REWARD_POLICY.persistedToAccount,
      totalEstelas: null,
      totalVictoryPoints: null,
    }));

    const payload: PvpMatchResultPayload = {
      matchId: this.state.matchId,
      outcomeType: resolved.outcomeType,
      winnerSessionId: resolved.winnerSessionId,
      reason,
      durationMs: PVP_MATCH_DURATION_MS,
      finishedAtMs: Date.now(),
      players,
    };

    this.finalResult = payload;
    this.onMatchFinished(payload);
  }
}
