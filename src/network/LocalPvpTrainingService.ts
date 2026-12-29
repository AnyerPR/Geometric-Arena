import {
  PVP_FIXED_TICK_MS,
  PVP_MATCH_DURATION_MS,
  PVP_PREMATCH_COUNTDOWN_MS,
  PVP_TARGET_KILLS,
  type PvpActionHintMessage,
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

export interface InterpolatedShipPose {
  x: number;
  y: number;
  hullRotation: number;
  aimAngle: number;
  alive: boolean;
}

export interface InterpolatedProjectilePose {
  x: number;
  y: number;
  stuck: boolean;
}

const HUD_EMIT_INTERVAL_MS = 95;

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
 *  - Captura poses previas antes de cada tick fijo (30 Hz) para interpolación visual
 *    fluida a 60/120 FPS sin alterar la simulación determinista.
 */
export class LocalPvpTrainingService {
  private snapshot: PvpTrainingSessionSnapshot = createIdleTrainingSnapshot();
  private readonly listeners = new Set<TrainingSnapshotListener>();
  private readonly combatEventListeners = new Set<TrainingCombatEventListener>();

  private simulation: LocalPvpCpuSimulation | null = null;
  private accumulatorMs = 0;
  private hudEmitAccumulatorMs = 0;
  private lastEmittedPhase: PvpTrainingSessionSnapshot['phase'] = 'COUNTDOWN';
  private lastEmittedUrgentSignature = '';
  private lastEmittedHudSignature = '';
  private lastShopFeedback: PvpShopPurchaseResult | null = null;
  private hudEmitCount = 0;

  private readonly prevShipPoses = new Map<string, InterpolatedShipPose>();
  private readonly prevProjectilePoses = new Map<string, InterpolatedProjectilePose>();

  public getSnapshot(): PvpTrainingSessionSnapshot {
    return this.snapshot;
  }

  public getSimulationState(): LocalPvpSimulationState | null {
    return this.simulation?.state ?? null;
  }

  public getSimulation(): LocalPvpCpuSimulation | null {
    return this.simulation;
  }

  /** Factor de interpolación [0..1] entre el último tick fijo y el siguiente para render fluido 60/120 FPS. */
  public getRenderAlpha(): number {
    return Math.max(0, Math.min(1, this.accumulatorMs / PVP_FIXED_TICK_MS));
  }

  public getPrevShipPose(sessionId: string): InterpolatedShipPose | undefined {
    return this.prevShipPoses.get(sessionId);
  }

  public getPrevProjectilePose(id: string): InterpolatedProjectilePose | undefined {
    return this.prevProjectilePoses.get(id);
  }

  public getHudEmitCount(): number {
    return this.hudEmitCount;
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
    this.lastEmittedUrgentSignature = '';
    this.lastEmittedHudSignature = '';
    this.hudEmitCount = 0;
    this.prevShipPoses.clear();
    this.prevProjectilePoses.clear();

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
    this.capturePreviousPoses(sim);
    this.lastEmittedPhase = sim.state.phase;
    this.emitSnapshotFromSimulation(null);
  }

  private capturePreviousPoses(sim: LocalPvpCpuSimulation): void {
    const ships = sim.state.players;
    ships.forEach((ship, sid) => {
      let pose = this.prevShipPoses.get(sid);
      if (!pose) {
        pose = {
          x: ship.x,
          y: ship.y,
          hullRotation: ship.hullRotation,
          aimAngle: ship.aimAngle,
          alive: ship.alive,
        };
        this.prevShipPoses.set(sid, pose);
      } else {
        pose.x = ship.x;
        pose.y = ship.y;
        pose.hullRotation = ship.hullRotation;
        pose.aimAngle = ship.aimAngle;
        pose.alive = ship.alive;
      }
    });

    const projs = sim.state.projectiles;
    this.prevProjectilePoses.forEach((_val, id) => {
      if (!projs.has(id)) {
        this.prevProjectilePoses.delete(id);
      }
    });
    projs.forEach((proj, id) => {
      let pose = this.prevProjectilePoses.get(id);
      if (!pose) {
        pose = { x: proj.x, y: proj.y, stuck: proj.stuck };
        this.prevProjectilePoses.set(id, pose);
      } else {
        pose.x = proj.x;
        pose.y = proj.y;
        pose.stuck = proj.stuck;
      }
    });
  }

  public stepFrame(deltaMs: number): void {
    if (!this.simulation) return;
    const clampedDelta = Math.max(0, Math.min(deltaMs, 100));
    if (clampedDelta <= 0) return;

    this.accumulatorMs += clampedDelta;
    let steps = 0;
    const maxSubsteps = 4;

    while (this.accumulatorMs >= PVP_FIXED_TICK_MS && steps < maxSubsteps) {
      this.capturePreviousPoses(this.simulation);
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
    const phaseChanged = st.phase !== this.lastEmittedPhase;

    if (phaseChanged && st.phase === 'IN_GAME') {
      this.lastShopFeedback = null;
    }

    const urgentSig = `${st.phase}|${st.roundNumber}|${human.kills}:${cpu.kills}|${Math.round(human.hp)}/${Math.round(human.shield)}/${Math.round(human.abilityShieldHp)}|${human.credits}|${human.selectedAmmo}:${human.ammoReserves.RICOCHET}:${human.ammoReserves.AREA}:${human.ammoReserves.STICKY}|${human.activeTankId}:${human.pendingTankId}:${human.abilityKind}:${human.abilityActiveRemainingMs > 0 ? 1 : 0}|${human.alive ? 1 : 0}|${human.pauseReady ? 1 : 0}:${cpu.pauseReady ? 1 : 0}`;
    const hudSig = `${urgentSig}|${Math.ceil(st.remainingTimeMs / 1000)}|${Math.ceil(st.countdownRemainingMs / 1000)}|${Math.ceil(st.pauseRemainingMs / 100)}|${Math.ceil(human.laserCooldownRemainingMs / 100)}|${Math.ceil(human.dashCooldownRemainingMs / 100)}|${Math.ceil(human.abilityActiveRemainingMs / 100)}|${Math.ceil(human.abilityCooldownRemainingMs / 100)}|${Math.round(cpu.hp)}`;

    this.hudEmitAccumulatorMs += clampedDelta;
    const urgentChanged = urgentSig !== this.lastEmittedUrgentSignature;
    const periodicChanged =
      this.hudEmitAccumulatorMs >= HUD_EMIT_INTERVAL_MS &&
      hudSig !== this.lastEmittedHudSignature;

    if (phaseChanged || urgentChanged || periodicChanged) {
      this.hudEmitAccumulatorMs = 0;
      this.lastEmittedPhase = st.phase;
      this.lastEmittedUrgentSignature = urgentSig;
      this.lastEmittedHudSignature = hudSig;
      this.emitSnapshotFromSimulation(this.simulation.getFinalResult());
    }
  }

  public sendInput(input: PvpClientInputMessage): void {
    this.simulation?.setHumanInput(input);
  }

  public sendDash(hint?: PvpActionHintMessage): void {
    this.simulation?.requestHumanDash(hint);
  }

  public sendLaser(hint?: PvpActionHintMessage): void {
    this.simulation?.requestHumanLaser(hint);
  }

  public sendAbility(hint?: PvpActionHintMessage): void {
    if (!this.simulation) return;
    if (this.simulation.requestHumanAbility(hint)) {
      this.emitSnapshotFromSimulation(this.simulation.getFinalResult());
    }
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

  public setPauseReady(ready: boolean): void {
    if (!this.simulation) return;
    this.simulation.setHumanPauseReady(ready);
    this.emitSnapshotFromSimulation(this.simulation.getFinalResult());
  }

  public stopTrainingMatch(): void {
    const prevDifficulty = this.snapshot.cpuDifficulty;
    this.simulation = null;
    this.accumulatorMs = 0;
    this.hudEmitAccumulatorMs = 0;
    this.lastShopFeedback = null;
    this.lastEmittedUrgentSignature = '';
    this.lastEmittedHudSignature = '';
    this.prevShipPoses.clear();
    this.prevProjectilePoses.clear();
    this.snapshot = createIdleTrainingSnapshot(prevDifficulty);
    this.notifyListeners();
  }

  private emitSnapshotFromSimulation(
    matchResult: PvpMatchResultPayload | null
  ): void {
    const sim = this.simulation;
    if (!sim) return;
    this.hudEmitCount += 1;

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
        dashBurstRemainingMs: p.dashBurstRemainingMs,
        laserCooldownRemainingMs: p.laserCooldownRemainingMs,
        laserActiveRemainingMs: p.laserActiveRemainingMs,
        parryWindowRemainingMs: p.parryWindowRemainingMs,
        abilityKind: p.abilityKind,
        abilityActiveRemainingMs: p.abilityActiveRemainingMs,
        abilityCooldownRemainingMs: p.abilityCooldownRemainingMs,
        abilityShieldHp: Math.max(0, Math.round(p.abilityShieldHp)),
        abilityShieldMaxHp: Math.max(0, Math.round(p.abilityShieldMaxHp)),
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
        pauseReady: Boolean(p.pauseReady),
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
