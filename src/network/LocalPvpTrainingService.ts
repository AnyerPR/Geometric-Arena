import {
  PVP_FIXED_TICK_MS,
  PVP_MATCH_DURATION_MS,
  PVP_PREMATCH_COUNTDOWN_MS,
  PVP_TARGET_KILLS,
  type PvpAmmoType,
  type PvpClientInputMessage,
  type PvpCombatEventPayload,
  type PvpMatchResultPayload,
  type PvpShopItemId,
  type PvpShopPurchaseResult,
} from '../../shared/config/PvpConfig';
import {
  PVP_LOCAL_HUMAN_SESSION_ID,
  type PvpCpuDifficulty,
} from '../../shared/config/PvpCpuConfig';
import {
  LocalPvpCpuSimulation,
  type LocalPvpSimulationState,
} from '../game/systems/LocalPvpCpuSimulation';
import type {
  PvpPlayerSnapshot,
  PvpSessionSnapshot,
} from './PvpClientService';

export interface PvpTrainingSessionSnapshot extends PvpSessionSnapshot {
  readonly matchMode: 'CPU_TRAINING';
  readonly cpuDifficulty: PvpCpuDifficulty;
}

type TrainingSnapshotListener = (snapshot: PvpTrainingSessionSnapshot) => void;
type TrainingCombatEventListener = (event: PvpCombatEventPayload) => void;

const HUD_EMIT_INTERVAL_MS = 65;

function createIdleTrainingSnapshot(
  difficulty: PvpCpuDifficulty = 'BEGINNER'
): PvpTrainingSessionSnapshot {
  return {
    matchMode: 'CPU_TRAINING',
    cpuDifficulty: difficulty,
    connectionState: 'IDLE',
    phase: 'COUNTDOWN',
    roomId: 'local_cpu_arena',
    matchId: '',
    localSessionId: PVP_LOCAL_HUMAN_SESSION_ID,
    targetKills: PVP_TARGET_KILLS,
    roundNumber: 1,
    matchDurationMs: PVP_MATCH_DURATION_MS,
    remainingTimeMs: PVP_MATCH_DURATION_MS,
    countdownRemainingMs: PVP_PREMATCH_COUNTDOWN_MS,
    pauseRemainingMs: 0,
    lastEliminatedSessionId: '',
    lastKillerSessionId: '',
    outcomeType: 'NONE',
    winnerSessionId: '',
    rewardsSettled: false,
    players: [],
    matchResult: null,
    shopFeedback: null,
    errorMessage: null,
  };
}

/**
 * Servicio 100% local para PVP CONTRA CPU (1 vs 1).
 *
 * Completamente independiente de `PvpClientService` y de Colyseus/Render:
 *  - No abre WebSockets ni realiza peticiones HTTP.
 *  - No modifica ni sincroniza Estelas, Puntos de victoria ni estadísticas de cuenta.
 *  - Soporta todas las mecánicas tácticas del PvP (láser/parry, 4 municiones, pausa de 7 s
 *    en zonas seguras, tienda con créditos temporales y victoria a 10 eliminaciones).
 */
export class LocalPvpTrainingService {
  private snapshot: PvpTrainingSessionSnapshot = createIdleTrainingSnapshot();
  private readonly listeners = new Set<TrainingSnapshotListener>();
  private readonly combatEventListeners = new Set<TrainingCombatEventListener>();

  private simulation: LocalPvpCpuSimulation | null = null;
  private accumulatorMs = 0;
  private hudEmitAccumulatorMs = 0;
  private lastEmittedPhase: PvpTrainingSessionSnapshot['phase'] = 'COUNTDOWN';
  private lastEmittedKillsSignature = '0:0';
  private lastShopFeedback: PvpShopPurchaseResult | null = null;

  public getSnapshot(): PvpTrainingSessionSnapshot {
    return this.snapshot;
  }

  public getSimulationState(): LocalPvpSimulationState | null {
    return this.simulation?.state ?? null;
  }

  public getSimulation(): LocalPvpCpuSimulation | null {
    return this.simulation;
  }

  public subscribe(listener: TrainingSnapshotListener): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public subscribeCombatEvents(listener: TrainingCombatEventListener): () => void {
    this.combatEventListeners.add(listener);
    return () => {
      this.combatEventListeners.delete(listener);
    };
  }

  public startTrainingMatch(options: {
    difficulty: PvpCpuDifficulty;
    playerName?: string;
  }): void {
    this.accumulatorMs = 0;
    this.hudEmitAccumulatorMs = 0;
    this.lastShopFeedback = null;

    const sim = new LocalPvpCpuSimulation({
      difficulty: options.difficulty,
      humanPlayerName: options.playerName?.trim() || 'Piloto',
      onCombatEvent: (evt) => {
        this.combatEventListeners.forEach((listener) => {
          try {
            listener(evt);
          } catch {
            // Ignorar errores de suscriptores de VFX
          }
        });
      },
      onMatchFinished: (result: PvpMatchResultPayload) => {
        this.emitSnapshotFromSimulation(result);
      },
    });

    this.simulation = sim;
    this.lastEmittedPhase = sim.state.phase;
    this.lastEmittedKillsSignature = '0:0';
    this.emitSnapshotFromSimulation(null);
  }

  public stepFrame(deltaMs: number): void {
    if (!this.simulation) return;
    const clampedDelta = Math.max(0, Math.min(deltaMs, 100));
    if (clampedDelta <= 0) return;

    this.accumulatorMs += clampedDelta;
    let steps = 0;
    const maxSubsteps = 4;

    while (this.accumulatorMs >= PVP_FIXED_TICK_MS && steps < maxSubsteps) {
      this.simulation.step(PVP_FIXED_TICK_MS);
      this.accumulatorMs -= PVP_FIXED_TICK_MS;
      steps += 1;
    }

    if (steps === maxSubsteps && this.accumulatorMs > PVP_FIXED_TICK_MS) {
      this.accumulatorMs = 0;
    }

    const st = this.simulation.state;
    const human = this.simulation.getHumanShip();
    const cpu = this.simulation.getCpuShip();
    const killsSig = `${human.kills}:${cpu.kills}`;
    const phaseChanged = st.phase !== this.lastEmittedPhase;
    const killsChanged = killsSig !== this.lastEmittedKillsSignature;

    if (phaseChanged && st.phase === 'IN_GAME') {
      this.lastShopFeedback = null;
    }

    this.hudEmitAccumulatorMs += clampedDelta;
    if (
      phaseChanged ||
      killsChanged ||
      this.hudEmitAccumulatorMs >= HUD_EMIT_INTERVAL_MS
    ) {
      this.hudEmitAccumulatorMs = 0;
      this.lastEmittedPhase = st.phase;
      this.lastEmittedKillsSignature = killsSig;
      this.emitSnapshotFromSimulation(this.simulation.getFinalResult());
    }
  }

  public sendInput(input: PvpClientInputMessage): void {
    this.simulation?.setHumanInput(input);
  }

  public sendDash(): void {
    this.simulation?.requestHumanDash();
  }

  public sendLaser(): void {
    this.simulation?.requestHumanLaser();
  }

  public selectAmmo(ammoType: PvpAmmoType): void {
    if (!this.simulation) return;
    this.simulation.selectHumanAmmo(ammoType);
    this.emitSnapshotFromSimulation(this.simulation.getFinalResult());
  }

  public buyShopItem(itemId: PvpShopItemId): PvpShopPurchaseResult | null {
    if (!this.simulation) return null;
    const result = this.simulation.purchaseHumanShopItem(itemId);
    this.lastShopFeedback = result;
    this.emitSnapshotFromSimulation(this.simulation.getFinalResult());
    return result;
  }

  public stopTrainingMatch(): void {
    const prevDifficulty = this.snapshot.cpuDifficulty;
    this.simulation = null;
    this.accumulatorMs = 0;
    this.hudEmitAccumulatorMs = 0;
    this.lastShopFeedback = null;
    this.snapshot = createIdleTrainingSnapshot(prevDifficulty);
    this.notifyListeners();
  }

  private emitSnapshotFromSimulation(
    matchResult: PvpMatchResultPayload | null
  ): void {
    const sim = this.simulation;
    if (!sim) return;

    const st = sim.state;
    const players: PvpPlayerSnapshot[] = [];
    st.players.forEach((p) => {
      players.push({
        sessionId: p.sessionId,
        accountId: '',
        isAuthenticated: false,
        name: p.name,
        slotIndex: p.slotIndex,
        connected: true,
        hp: Math.max(0, Math.round(p.hp)),
        maxHp: Math.max(1, Math.round(p.maxHp)),
        shield: Math.max(0, Math.round(p.shield)),
        maxShield: Math.max(0, Math.round(p.maxShield)),
        alive: p.alive,
        inSafeZone: p.inSafeZone,
        respawnRemainingMs: p.respawnRemainingMs,
        spawnShieldRemainingMs: p.spawnShieldRemainingMs,
        dashCooldownRemainingMs: p.dashCooldownRemainingMs,
        laserCooldownRemainingMs: p.laserCooldownRemainingMs,
        laserActiveRemainingMs: p.laserActiveRemainingMs,
        parryWindowRemainingMs: p.parryWindowRemainingMs,
        kills: p.kills,
        deaths: p.deaths,
        parriesCount: p.parriesCount,
        credits: p.credits,
        activeTankId: p.activeTankId,
        pendingTankId: p.pendingTankId,
        ownedTanks: Array.from(p.ownedTanks),
        selectedAmmo: p.selectedAmmo,
        ammoReserves: { ...p.ammoReserves },
        upgrades: { ...p.pendingUpgrades },
      });
    });
    players.sort((a, b) => a.slotIndex - b.slotIndex);

    this.snapshot = {
      matchMode: 'CPU_TRAINING',
      cpuDifficulty: st.difficulty,
      connectionState: 'CONNECTED',
      phase: st.phase,
      roomId: 'local_cpu_arena',
      matchId: st.matchId,
      localSessionId: PVP_LOCAL_HUMAN_SESSION_ID,
      targetKills: PVP_TARGET_KILLS,
      roundNumber: st.roundNumber,
      matchDurationMs: st.matchDurationMs,
      remainingTimeMs: st.remainingTimeMs,
      countdownRemainingMs: st.countdownRemainingMs,
      pauseRemainingMs: st.pauseRemainingMs,
      lastEliminatedSessionId: st.lastEliminatedSessionId,
      lastKillerSessionId: st.lastKillerSessionId,
      outcomeType: st.outcomeType,
      winnerSessionId: st.winnerSessionId,
      rewardsSettled: false,
      players,
      matchResult: matchResult ?? sim.getFinalResult(),
      shopFeedback: this.lastShopFeedback,
      errorMessage: null,
    };

    this.notifyListeners();
  }

  private notifyListeners(): void {
    this.listeners.forEach((listener) => {
      try {
        listener(this.snapshot);
      } catch {
        // Ignorar errores de suscriptores individuales
      }
    });
  }
}

export const localPvpTrainingService = new LocalPvpTrainingService();
