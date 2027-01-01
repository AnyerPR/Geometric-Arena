import { Client, type Room } from '@colyseus/sdk';
import {
  INITIAL_PVP_UPGRADE_TIERS,
  PVP_AMMO_ORDER,
  PVP_CLIENT_MESSAGES,
  PVP_ECONOMY_CONFIG,
  PVP_MATCH_DURATION_MS,
  PVP_NETWORK_CONFIG,
  PVP_PLAYER_BASE_SHIELD,
  PVP_PREMATCH_COUNTDOWN_MS,
  PVP_ROOM_NAME,
  PVP_SERVER_MESSAGES,
  PVP_TARGET_KILLS,
  type PvpActionHintMessage,
  type PvpAmmoType,
  type PvpClientInputMessage,
  type PvpCombatEventPayload,
  type PvpMatchResultPayload,
  type PvpPhase,
  type PvpPongMessage,
  type PvpShopItemId,
  type PvpShopPurchaseResult,
  type PvpTankAbilityKind,
  type PvpTankId,
  type PvpUpgradeTiers,
} from '../../shared/config/PvpConfig';
import type {
  SpacePvpPrepLobbySnapshot,
  SpacePvpPrepUpdateMessage,
} from '../../shared/lobby/PrepLobbyLoadouts';
import { accountClient } from './AccountClient';
import { resolveColyseusEndpoints } from './ColyseusClient';

export type PvpConnectionState =
  | 'IDLE'
  | 'CONNECTING'
  | 'CONNECTED'
  | 'RECONNECTING'
  | 'ERROR';

export type PvpConnectionQuality =
  | 'EXCELLENT'
  | 'GOOD'
  | 'FAIR'
  | 'POOR'
  | 'OFFLINE';

export interface PvpNetworkDiagnosticsSnapshot {
  readonly connectionState: PvpConnectionState;
  readonly quality: PvpConnectionQuality;
  readonly pingMs: number;
  readonly minPingMs: number;
  readonly maxPingMs: number;
  readonly jitterMs: number;
  readonly serverTickHz: number;
  readonly stateReceiveHz: number;
  readonly staleInputsDiscarded: number;
  readonly inputTimeoutStops: number;
  readonly positionCorrections: number;
  readonly hardSnaps: number;
  readonly lastCorrectionPx: number;
  readonly pendingInputsCount: number;
  readonly remoteInterpDelayMs: number;
  readonly disconnectCount: number;
  readonly reconnectCount: number;
  readonly clientFps: number;
}

export interface PvpSceneTelemetryReport {
  readonly fps: number;
  readonly positionCorrections: number;
  readonly hardSnaps: number;
  readonly lastCorrectionPx: number;
  readonly pendingInputsCount: number;
  readonly remoteInterpDelayMs: number;
}

export interface PvpPlayerSnapshot {
  readonly sessionId: string;
  readonly accountId: string;
  readonly isAuthenticated: boolean;
  readonly name: string;
  readonly slotIndex: number;
  readonly connected: boolean;
  readonly hp: number;
  readonly maxHp: number;
  readonly shield: number;
  readonly maxShield: number;
  readonly alive: boolean;
  readonly inSafeZone: boolean;
  readonly respawnRemainingMs: number;
  readonly spawnShieldRemainingMs: number;
  readonly dashCooldownRemainingMs: number;
  readonly dashBurstRemainingMs: number;
  readonly laserCooldownRemainingMs: number;
  readonly laserActiveRemainingMs: number;
  readonly parryWindowRemainingMs: number;
  readonly abilityKind: PvpTankAbilityKind;
  readonly abilityActiveRemainingMs: number;
  readonly abilityCooldownRemainingMs: number;
  readonly abilityShieldHp: number;
  readonly abilityShieldMaxHp: number;
  readonly kills: number;
  readonly deaths: number;
  readonly parriesCount: number;
  readonly credits: number;
  readonly activeTankId: PvpTankId;
  readonly pendingTankId: PvpTankId;
  readonly ownedTanks: readonly PvpTankId[];
  readonly selectedAmmo: PvpAmmoType;
  readonly ammoReserves: {
    readonly RICOCHET: number;
    readonly AREA: number;
    readonly STICKY: number;
  };
  readonly upgrades: PvpUpgradeTiers;
  readonly skinId?: string;
  readonly trailId?: string;
  readonly pauseReady?: boolean;
}

export interface PvpSessionSnapshot {
  readonly connectionState: PvpConnectionState;
  readonly phase: PvpPhase;
  readonly roomId: string;
  readonly matchId: string;
  readonly localSessionId: string;
  readonly targetKills: number;
  readonly roundNumber: number;
  readonly matchDurationMs: number;
  readonly remainingTimeMs: number;
  readonly prepRemainingMs?: number;
  readonly countdownRemainingMs: number;
  readonly pauseRemainingMs: number;
  readonly lastEliminatedSessionId: string;
  readonly lastKillerSessionId: string;
  readonly outcomeType: 'NONE' | 'WIN' | 'DRAW';
  readonly winnerSessionId: string;
  readonly rewardsSettled: boolean;
  readonly players: readonly PvpPlayerSnapshot[];
  readonly prepLobby?: SpacePvpPrepLobbySnapshot | null;
  readonly matchResult: PvpMatchResultPayload | null;
  readonly shopFeedback: PvpShopPurchaseResult | null;
  readonly errorMessage: string | null;
}

type PvpSnapshotListener = (snapshot: PvpSessionSnapshot) => void;
type PvpCombatEventListener = (event: PvpCombatEventPayload) => void;
type PvpDiagnosticsListener = (diag: PvpNetworkDiagnosticsSnapshot) => void;
type PvpReconnectListener = () => void;

interface RawPvpPlayer {
  sessionId?: string;
  accountId?: string;
  isAuthenticated?: boolean;
  name?: string;
  slotIndex?: number;
  connected?: boolean;
  hp?: number;
  maxHp?: number;
  shield?: number;
  maxShield?: number;
  alive?: boolean;
  inSafeZone?: boolean;
  respawnRemainingMs?: number;
  spawnShieldRemainingMs?: number;
  dashCooldownRemainingMs?: number;
  dashBurstRemainingMs?: number;
  laserCooldownRemainingMs?: number;
  laserActiveRemainingMs?: number;
  parryWindowRemainingMs?: number;
  abilityKind?: string;
  abilityActiveRemainingMs?: number;
  abilityCooldownRemainingMs?: number;
  abilityShieldHp?: number;
  abilityShieldMaxHp?: number;
  kills?: number;
  deaths?: number;
  parriesCount?: number;
  credits?: number;
  activeTankId?: string;
  pendingTankId?: string;
  ownedTanksCsv?: string;
  selectedAmmo?: string;
  ammoRicochet?: number;
  ammoArea?: number;
  ammoSticky?: number;
  upgHull?: number;
  upgMobility?: number;
  upgDamage?: number;
  upgFireRate?: number;
  upgShield?: number;
  upgParry?: number;
  upgLaser?: number;
  upgCooldown?: number;
  upgShieldEff?: number;
  skinId?: string;
  trailId?: string;
  pauseReady?: boolean;
}

interface RawPvpRoomState {
  matchId?: string;
  phase?: string;
  targetKills?: number;
  roundNumber?: number;
  matchDurationMs?: number;
  remainingTimeMs?: number;
  prepRemainingMs?: number;
  countdownRemainingMs?: number;
  pauseRemainingMs?: number;
  lastEliminatedSessionId?: string;
  lastKillerSessionId?: string;
  outcomeType?: string;
  winnerSessionId?: string;
  rewardsSettled?: boolean;
  players?: {
    forEach?: (cb: (player: RawPvpPlayer, key: string) => void) => void;
  };
}

function createInitialPvpSnapshot(): PvpSessionSnapshot {
  return {
    connectionState: 'IDLE',
    phase: 'MATCHMAKING',
    roomId: '',
    matchId: '',
    localSessionId: '',
    targetKills: PVP_TARGET_KILLS,
    roundNumber: 1,
    matchDurationMs: PVP_MATCH_DURATION_MS,
    remainingTimeMs: PVP_MATCH_DURATION_MS,
    prepRemainingMs: 0,
    countdownRemainingMs: PVP_PREMATCH_COUNTDOWN_MS,
    pauseRemainingMs: 0,
    lastEliminatedSessionId: '',
    lastKillerSessionId: '',
    outcomeType: 'NONE',
    winnerSessionId: '',
    rewardsSettled: false,
    players: [],
    prepLobby: null,
    matchResult: null,
    shopFeedback: null,
    errorMessage: null,
  };
}

function createInitialDiagnosticsSnapshot(): PvpNetworkDiagnosticsSnapshot {
  return {
    connectionState: 'IDLE',
    quality: 'OFFLINE',
    pingMs: 0,
    minPingMs: 0,
    maxPingMs: 0,
    jitterMs: 0,
    serverTickHz: 0,
    stateReceiveHz: 0,
    staleInputsDiscarded: 0,
    inputTimeoutStops: 0,
    positionCorrections: 0,
    hardSnaps: 0,
    lastCorrectionPx: 0,
    pendingInputsCount: 0,
    remoteInterpDelayMs: 64,
    disconnectCount: 0,
    reconnectCount: 0,
    clientFps: 0,
  };
}

function resolveConnectionQuality(
  state: PvpConnectionState,
  pingMs: number,
  jitterMs: number
): PvpConnectionQuality {
  if (state !== 'CONNECTED') return 'OFFLINE';
  if (pingMs <= 60 && jitterMs <= 15) return 'EXCELLENT';
  if (pingMs <= 110 && jitterMs <= 30) return 'GOOD';
  if (pingMs <= 175 && jitterMs <= 55) return 'FAIR';
  return 'POOR';
}

function parsePhase(raw: unknown): PvpPhase {
  if (
    raw === 'MATCHMAKING' ||
    raw === 'PREPARING' ||
    raw === 'COUNTDOWN' ||
    raw === 'IN_GAME' ||
    raw === 'ROUND_PAUSE' ||
    raw === 'FINISHED'
  ) {
    return raw;
  }
  return 'MATCHMAKING';
}

function parseOutcomeType(raw: unknown): 'NONE' | 'WIN' | 'DRAW' {
  if (raw === 'WIN' || raw === 'DRAW') return raw;
  return 'NONE';
}

function parseTankId(raw: unknown): PvpTankId {
  if (
    raw === 'STANDARD' ||
    raw === 'VANGUARD' ||
    raw === 'STRIKER' ||
    raw === 'AEGIS'
  ) {
    return raw;
  }
  return 'STANDARD';
}

function parseAmmo(raw: unknown): PvpAmmoType {
  if (
    typeof raw === 'string' &&
    (PVP_AMMO_ORDER as readonly string[]).includes(raw)
  ) {
    return raw as PvpAmmoType;
  }
  return 'NORMAL';
}

function parseAbilityKind(raw: unknown): PvpTankAbilityKind {
  if (
    raw === 'KINETIC_IMPULSE' ||
    raw === 'DEVASTATOR_CANNON' ||
    raw === 'KINETIC_OVERDRIVE' ||
    raw === 'ENERGY_SHIELD'
  ) {
    return raw;
  }
  return 'KINETIC_IMPULSE';
}

function parseOwnedTanks(csv: unknown): PvpTankId[] {
  if (typeof csv !== 'string' || !csv.trim()) return ['STANDARD'];
  const list = csv
    .split(',')
    .map((s) => parseTankId(s.trim()))
    .filter((v, idx, arr) => arr.indexOf(v) === idx);
  return list.length > 0 ? list : ['STANDARD'];
}

function mapPvpErrorToSpanish(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (msg.includes('PVP_CONNECT_TIMEOUT')) {
    return 'Tiempo de espera agotado al conectar con el servidor PvP. Verifica tu conexión e inténtalo de nuevo.';
  }
  if (msg.includes('PVP_SAME_ACCOUNT_DUPLICATE')) {
    return 'Tu cuenta ya está participando en una partida PvP activa.';
  }
  if (msg.includes('PVP_ROOM_FULL')) {
    return 'La sala PvP alcanzó su límite de 2 jugadores. Inténtalo de nuevo.';
  }
  if (msg.includes('AUTH_IMPERSONATION_BLOCKED') || msg.includes('AUTH_INVALID')) {
    return 'Error de autenticación de cuenta. Vuelve a iniciar sesión e inténtalo de nuevo.';
  }
  if (
    msg.toLowerCase().includes('fetch') ||
    msg.toLowerCase().includes('network') ||
    msg.toLowerCase().includes('socket') ||
    msg.toLowerCase().includes('econnrefused') ||
    msg.toLowerCase().includes('failed to connect')
  ) {
    return 'No se pudo conectar con el servidor de PvP Online. Comprueba tu conexión o espera a que el servidor esté disponible.';
  }
  return msg || 'No se pudo completar el emparejamiento PvP 1 vs 1.';
}

const ONLINE_HUD_EMIT_INTERVAL_DESKTOP_MS = 95;
const ONLINE_HUD_EMIT_INTERVAL_MOBILE_MS = 130;
const DIAGNOSTICS_EMIT_INTERVAL_MS = 350;
const RECONNECT_BACKOFF_MS = [400, 900, 1600] as const;
const DEFAULT_CONNECT_TIMEOUT_MS = 15_000;
const TOKEN_FETCH_TIMEOUT_MS = 8_000;
const PREP_SYNC_THROTTLE_MS = 350;
const MAX_INPUT_WS_BUFFERED_BYTES = 8192;

function isMobileClientEnvironment(): boolean {
  const g = globalThis as unknown as {
    matchMedia?: (q: string) => { matches: boolean };
    navigator?: { userAgent?: string };
  };
  if (typeof g.matchMedia !== 'function' && !g.navigator) return false;
  try {
    const coarse = g.matchMedia?.('(pointer: coarse)')?.matches ?? false;
    const fine = g.matchMedia?.('(pointer: fine)')?.matches ?? false;
    const ua = g.navigator?.userAgent ?? '';
    return /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (coarse && !fine);
  } catch {
    return false;
  }
}

export function shouldDropContinuousPvpInputForBackpressure(
  input: PvpClientInputMessage,
  bufferedAmountBytes: number
): boolean {
  const isExplicitStop =
    input.moveX === 0 && input.moveY === 0 && !input.firing;
  if (isExplicitStop) return false;
  return bufferedAmountBytes > MAX_INPUT_WS_BUFFERED_BYTES;
}

function getRoomWsBufferedAmount(room: Room | null): number {
  if (!room) return 0;
  try {
    const conn = (
      room as unknown as {
        connection?: {
          transport?: { ws?: { bufferedAmount?: number } };
          ws?: { bufferedAmount?: number };
        };
      }
    ).connection;
    const raw = conn?.transport?.ws?.bufferedAmount ?? conn?.ws?.bufferedAmount;
    return typeof raw === 'number' && Number.isFinite(raw) ? raw : 0;
  } catch {
    return 0;
  }
}

export class PvpClientService {
  private snapshot: PvpSessionSnapshot = createInitialPvpSnapshot();
  private diagnostics: PvpNetworkDiagnosticsSnapshot =
    createInitialDiagnosticsSnapshot();
  private readonly listeners = new Set<PvpSnapshotListener>();
  private readonly combatEventListeners = new Set<PvpCombatEventListener>();
  private readonly diagnosticsListeners = new Set<PvpDiagnosticsListener>();
  private readonly reconnectListeners = new Set<PvpReconnectListener>();

  private activeClient: Client | null = null;
  private activeRoom: Room | null = null;
  private connectionAttemptId = 0;
  private lastPrepSyncSentAtMs = 0;
  private lastReconnectionToken = '';
  private reconnectingInFlight = false;
  private refreshedMatchIds = new Set<string>();
  private leavingIntentionally = false;

  private lastHudEmitAtMs = 0;
  private lastUrgentSignature = '';
  private lastHudSignature = '';
  private hudEmitCount = 0;
  private rawStatePatchCount = 0;

  // Diagnóstico de red en tiempo real (RTT, Jitter RFC 3550, Hz de recepción)
  private pingIntervalId: ReturnType<typeof setInterval> | null = null;
  private lastDiagEmitAtMs = 0;
  private hasPingSample = false;
  private lastRawPingMs = 0;
  private smoothedPingMs = 0;
  private minPingMs = 0;
  private maxPingMs = 0;
  private jitterMs = 0;
  private serverTickHz = 0;
  private staleInputsDiscarded = 0;
  private inputTimeoutStops = 0;
  private disconnectCount = 0;
  private reconnectCount = 0;
  private readonly stateReceiveTimestamps: number[] = [];
  private sceneTelemetry: PvpSceneTelemetryReport = {
    fps: 0,
    positionCorrections: 0,
    hardSnaps: 0,
    lastCorrectionPx: 0,
    pendingInputsCount: 0,
    remoteInterpDelayMs: 64,
  };

  public getSnapshot(): PvpSessionSnapshot {
    return this.snapshot;
  }

  public getDiagnostics(): PvpNetworkDiagnosticsSnapshot {
    return this.diagnostics;
  }

  public getActiveRoom(): Room | null {
    return this.activeRoom;
  }

  public getHudEmitCount(): number {
    return this.hudEmitCount;
  }

  public getRawStatePatchCount(): number {
    return this.rawStatePatchCount;
  }

  public subscribe(listener: PvpSnapshotListener): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public subscribeCombatEvents(listener: PvpCombatEventListener): () => void {
    this.combatEventListeners.add(listener);
    return () => {
      this.combatEventListeners.delete(listener);
    };
  }

  public subscribeDiagnostics(listener: PvpDiagnosticsListener): () => void {
    this.diagnosticsListeners.add(listener);
    this.refreshDiagnostics(true);
    listener(this.diagnostics);
    return () => {
      this.diagnosticsListeners.delete(listener);
    };
  }

  public subscribeReconnect(listener: PvpReconnectListener): () => void {
    this.reconnectListeners.add(listener);
    return () => {
      this.reconnectListeners.delete(listener);
    };
  }

  public reportSceneTelemetry(report: PvpSceneTelemetryReport): void {
    this.sceneTelemetry = report;
    this.refreshDiagnostics(false);
  }

  private nowMs(): number {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  private computeStateReceiveHz(nowMs: number): number {
    const cutoff = nowMs - 1000;
    while (
      this.stateReceiveTimestamps.length > 0 &&
      this.stateReceiveTimestamps[0] < cutoff
    ) {
      this.stateReceiveTimestamps.shift();
    }
    return this.stateReceiveTimestamps.length;
  }

  private refreshDiagnostics(forceEmit: boolean): void {
    const now = this.nowMs();
    const stateReceiveHz = this.computeStateReceiveHz(now);
    const pingRounded = Math.round(this.smoothedPingMs);
    const jitterRounded = Math.round(this.jitterMs * 10) / 10;

    this.diagnostics = {
      connectionState: this.snapshot.connectionState,
      quality: resolveConnectionQuality(
        this.snapshot.connectionState,
        pingRounded,
        jitterRounded
      ),
      pingMs: pingRounded,
      minPingMs: Math.round(this.minPingMs),
      maxPingMs: Math.round(this.maxPingMs),
      jitterMs: jitterRounded,
      serverTickHz: this.serverTickHz,
      stateReceiveHz,
      staleInputsDiscarded: this.staleInputsDiscarded,
      inputTimeoutStops: this.inputTimeoutStops,
      positionCorrections: this.sceneTelemetry.positionCorrections,
      hardSnaps: this.sceneTelemetry.hardSnaps,
      lastCorrectionPx: this.sceneTelemetry.lastCorrectionPx,
      pendingInputsCount: this.sceneTelemetry.pendingInputsCount,
      remoteInterpDelayMs: this.sceneTelemetry.remoteInterpDelayMs,
      disconnectCount: this.disconnectCount,
      reconnectCount: this.reconnectCount,
      clientFps: Math.round(this.sceneTelemetry.fps),
    };

    if (this.diagnosticsListeners.size === 0) return;
    if (!forceEmit && now - this.lastDiagEmitAtMs < DIAGNOSTICS_EMIT_INTERVAL_MS) {
      return;
    }
    this.lastDiagEmitAtMs = now;
    this.diagnosticsListeners.forEach((listener) => {
      try {
        listener(this.diagnostics);
      } catch {
        // Ignorar errores de suscriptores de diagnóstico
      }
    });
  }

  private resetNetworkMetrics(): void {
    this.hasPingSample = false;
    this.lastRawPingMs = 0;
    this.smoothedPingMs = 0;
    this.minPingMs = 0;
    this.maxPingMs = 0;
    this.jitterMs = 0;
    this.serverTickHz = 0;
    this.staleInputsDiscarded = 0;
    this.inputTimeoutStops = 0;
    this.disconnectCount = 0;
    this.reconnectCount = 0;
    this.stateReceiveTimestamps.length = 0;
    this.sceneTelemetry = {
      fps: 0,
      positionCorrections: 0,
      hardSnaps: 0,
      lastCorrectionPx: 0,
      pendingInputsCount: 0,
      remoteInterpDelayMs: 64,
    };
    this.diagnostics = createInitialDiagnosticsSnapshot();
  }

  private stopPingProbe(): void {
    if (this.pingIntervalId !== null) {
      clearInterval(this.pingIntervalId);
      this.pingIntervalId = null;
    }
  }

  private startPingProbe(): void {
    this.stopPingProbe();
    const sendPing = () => {
      if (!this.activeRoom) return;
      try {
        this.activeRoom.send(PVP_CLIENT_MESSAGES.PING, {
          clientTimeMs: this.nowMs(),
        });
      } catch {
        // Ignorar si el socket se está cerrando
      }
    };
    sendPing();
    this.pingIntervalId = setInterval(
      sendPing,
      PVP_NETWORK_CONFIG.pingIntervalMs
    );
  }

  private handlePong(payload: PvpPongMessage): void {
    if (!payload || typeof payload.clientTimeMs !== 'number') return;
    const rawRtt = Math.max(0, Math.min(5000, this.nowMs() - payload.clientTimeMs));
    if (!this.hasPingSample) {
      this.hasPingSample = true;
      this.smoothedPingMs = rawRtt;
      this.minPingMs = rawRtt;
      this.maxPingMs = rawRtt;
      this.jitterMs = 0;
    } else {
      // RFC 3550 smoothed jitter estimator: J = J + (|D| - J) / 16
      const delta = Math.abs(rawRtt - this.lastRawPingMs);
      this.jitterMs += (delta - this.jitterMs) / 4;
      this.smoothedPingMs = this.smoothedPingMs * 0.72 + rawRtt * 0.28;
      if (rawRtt < this.minPingMs) this.minPingMs = rawRtt;
      if (rawRtt > this.maxPingMs) this.maxPingMs = rawRtt;
    }
    this.lastRawPingMs = rawRtt;
    if (Number.isFinite(payload.serverTickHz)) {
      this.serverTickHz = payload.serverTickHz;
    }
    if (Number.isFinite(payload.staleInputsDiscarded)) {
      this.staleInputsDiscarded = payload.staleInputsDiscarded;
    }
    if (Number.isFinite(payload.inputTimeoutStops)) {
      this.inputTimeoutStops = payload.inputTimeoutStops;
    }
    this.refreshDiagnostics(true);
  }

  private updateSnapshot(partial: Partial<PvpSessionSnapshot>): void {
    this.hudEmitCount += 1;
    this.snapshot = { ...this.snapshot, ...partial };
    this.listeners.forEach((listener) => {
      try {
        listener(this.snapshot);
      } catch {
        // Ignorar errores de suscriptores individuales
      }
    });
    if (partial.connectionState !== undefined) {
      this.refreshDiagnostics(true);
    }
  }

  private requestPrepSync(room: Room, force = false): void {
    const now = this.nowMs();
    if (!force && now - this.lastPrepSyncSentAtMs < PREP_SYNC_THROTTLE_MS) {
      return;
    }
    this.lastPrepSyncSentAtMs = now;
    try {
      room.send(PVP_CLIENT_MESSAGES.PREP_SYNC, {});
    } catch {
      // Ignorar si el socket cerró
    }
  }

  private bindRoomHandlers(room: Room, attemptId: number): void {
    this.activeRoom = room;
    this.lastReconnectionToken = room.reconnectionToken || this.lastReconnectionToken;

    const isCurrentRoom = (): boolean =>
      this.activeRoom === room && attemptId === this.connectionAttemptId;

    const syncFromState = (rawState: unknown, forceImmediate = false): void => {
      if (!isCurrentRoom()) return;
      if (!rawState || typeof rawState !== 'object') return;
      const nowMs = this.nowMs();
      this.rawStatePatchCount += 1;
      this.stateReceiveTimestamps.push(nowMs);
      if (this.stateReceiveTimestamps.length > 90) {
        this.stateReceiveTimestamps.splice(
          0,
          this.stateReceiveTimestamps.length - 90
        );
      }

      const st = rawState as RawPvpRoomState;
      const phase = parsePhase(st.phase);
      const matchId = st.matchId || this.snapshot.matchId;
      const roundNumber = Number(st.roundNumber ?? 1);
      const remainingTimeMs = Number(st.remainingTimeMs ?? PVP_MATCH_DURATION_MS);
      const prepRemainingMs = Number(st.prepRemainingMs ?? 0);
      const countdownRemainingMs = Number(
        st.countdownRemainingMs ?? PVP_PREMATCH_COUNTDOWN_MS
      );
      const pauseRemainingMs = Number(st.pauseRemainingMs ?? 0);
      const outcomeType = parseOutcomeType(st.outcomeType);
      const winnerSessionId = st.winnerSessionId || '';
      const rewardsSettled = Boolean(st.rewardsSettled);

      if (phase === 'PREPARING' && this.snapshot.prepLobby?.status !== 'OPEN') {
        this.requestPrepSync(room, false);
      }

      // Construir firmas ligeras antes de clonar objetos para evitar re-renders de React a 30 Hz
      // cuando solo cambian posiciones/velocidades o regeneración continua de escudo
      // (PvpArenaScene lee posiciones, HP y escudo directamente de room.state a 60 FPS).
      let urgentSig = `${phase}|${roundNumber}|${outcomeType}|${winnerSessionId}|${rewardsSettled ? 1 : 0}`;
      let periodicExtra = `|${Math.ceil(remainingTimeMs / 1000)}|${Math.ceil(prepRemainingMs / 100)}|${Math.ceil(countdownRemainingMs / 1000)}|${Math.ceil(pauseRemainingMs / 100)}`;

      st.players?.forEach?.((p, sid) => {
        const hpRound = Math.round(Number(p.hp ?? 0));
        const maxHpRound = Math.round(Number(p.maxHp ?? 120));
        const shieldRound = Math.round(Number(p.shield ?? 0));
        const maxShieldRound = Math.round(
          Number(p.maxShield ?? PVP_PLAYER_BASE_SHIELD)
        );
        const abilityShieldRound = Math.round(Number(p.abilityShieldHp ?? 0));
        // Cubetas de 10 HP para eventos de impacto inmediato sin disparar re-renders en cada tick continuo
        const hpUrgentBucket = hpRound <= 0 ? 0 : Math.ceil(hpRound / 10);
        urgentSig += `;${p.sessionId || sid}:${Number(p.kills ?? 0)}:${Number(p.deaths ?? 0)}:${Number(p.parriesCount ?? 0)}:${hpUrgentBucket}/${maxHpRound}:${shieldRound > 0 ? 1 : 0}:${abilityShieldRound > 0 ? 1 : 0}:${p.alive !== false ? 1 : 0}:${p.pauseReady ? 1 : 0}:${Number(p.credits ?? 0)}:${p.activeTankId ?? 'STANDARD'}:${p.pendingTankId ?? 'STANDARD'}:${p.skinId ?? 'SKIN_DEFAULT'}:${p.trailId ?? 'TRAIL_DEFAULT'}:${p.abilityKind ?? 'KINETIC_IMPULSE'}:${Number(p.abilityActiveRemainingMs ?? 0) > 0 ? 1 : 0}:${p.selectedAmmo ?? 'NORMAL'}:${Number(p.ammoRicochet ?? 0)},${Number(p.ammoArea ?? 0)},${Number(p.ammoSticky ?? 0)}:${Number(p.upgHull ?? 0)},${Number(p.upgMobility ?? 0)},${Number(p.upgDamage ?? 0)},${Number(p.upgFireRate ?? 0)},${Number(p.upgShield ?? 0)},${Number(p.upgParry ?? 0)},${Number(p.upgLaser ?? 0)},${Number(p.upgCooldown ?? 0)},${Number(p.upgShieldEff ?? 0)}`;
        periodicExtra += `;${hpRound}:${shieldRound}/${maxShieldRound}:${abilityShieldRound}:${Math.ceil(Number(p.dashCooldownRemainingMs ?? 0) / 100)}:${Math.ceil(Number(p.laserCooldownRemainingMs ?? 0) / 100)}:${Math.ceil(Number(p.abilityActiveRemainingMs ?? 0) / 100)}:${Math.ceil(Number(p.abilityCooldownRemainingMs ?? 0) / 100)}`;
      });

      const hudEmitIntervalMs = isMobileClientEnvironment()
        ? ONLINE_HUD_EMIT_INTERVAL_MOBILE_MS
        : ONLINE_HUD_EMIT_INTERVAL_DESKTOP_MS;
      const hudSig = urgentSig + periodicExtra;
      const urgentChanged = urgentSig !== this.lastUrgentSignature;
      const periodicDue =
        nowMs - this.lastHudEmitAtMs >= hudEmitIntervalMs &&
        hudSig !== this.lastHudSignature;

      if (!forceImmediate && !urgentChanged && !periodicDue) {
        if (phase === 'FINISHED' && rewardsSettled && matchId) {
          this.refreshAccountProfileOnce(matchId);
        }
        return;
      }

      this.lastHudEmitAtMs = nowMs;
      this.lastUrgentSignature = urgentSig;
      this.lastHudSignature = hudSig;

      const players: PvpPlayerSnapshot[] = [];
      st.players?.forEach?.((p, sid) => {
        players.push({
          sessionId: p.sessionId || sid,
          accountId: p.accountId || '',
          isAuthenticated: Boolean(p.isAuthenticated),
          name: p.name || 'Piloto',
          slotIndex: Number(p.slotIndex ?? 0),
          connected: p.connected !== false,
          hp: Math.max(0, Math.round(Number(p.hp ?? 0))),
          maxHp: Math.max(1, Math.round(Number(p.maxHp ?? 120))),
          shield: Math.max(0, Math.round(Number(p.shield ?? 0))),
          maxShield: Math.max(
            0,
            Math.round(Number(p.maxShield ?? PVP_PLAYER_BASE_SHIELD))
          ),
          alive: p.alive !== false,
          inSafeZone: Boolean(p.inSafeZone),
          respawnRemainingMs: Number(p.respawnRemainingMs ?? 0),
          spawnShieldRemainingMs: Number(p.spawnShieldRemainingMs ?? 0),
          dashCooldownRemainingMs: Number(p.dashCooldownRemainingMs ?? 0),
          dashBurstRemainingMs: Number(p.dashBurstRemainingMs ?? 0),
          laserCooldownRemainingMs: Number(p.laserCooldownRemainingMs ?? 0),
          laserActiveRemainingMs: Number(p.laserActiveRemainingMs ?? 0),
          parryWindowRemainingMs: Number(p.parryWindowRemainingMs ?? 0),
          abilityKind: parseAbilityKind(p.abilityKind),
          abilityActiveRemainingMs: Number(p.abilityActiveRemainingMs ?? 0),
          abilityCooldownRemainingMs: Number(p.abilityCooldownRemainingMs ?? 0),
          abilityShieldHp: Math.max(0, Math.round(Number(p.abilityShieldHp ?? 0))),
          abilityShieldMaxHp: Math.max(
            0,
            Math.round(Number(p.abilityShieldMaxHp ?? 0))
          ),
          kills: Number(p.kills ?? 0),
          deaths: Number(p.deaths ?? 0),
          parriesCount: Number(p.parriesCount ?? 0),
          credits: Number(p.credits ?? PVP_ECONOMY_CONFIG.startingCredits),
          activeTankId: parseTankId(p.activeTankId),
          pendingTankId: parseTankId(p.pendingTankId),
          ownedTanks: parseOwnedTanks(p.ownedTanksCsv),
          selectedAmmo: parseAmmo(p.selectedAmmo),
          ammoReserves: {
            RICOCHET: Number(p.ammoRicochet ?? 0),
            AREA: Number(p.ammoArea ?? 0),
            STICKY: Number(p.ammoSticky ?? 0),
          },
          upgrades: {
            hull: Number(p.upgHull ?? INITIAL_PVP_UPGRADE_TIERS.hull),
            mobility: Number(p.upgMobility ?? INITIAL_PVP_UPGRADE_TIERS.mobility),
            damage: Number(p.upgDamage ?? INITIAL_PVP_UPGRADE_TIERS.damage),
            fireRate: Number(p.upgFireRate ?? INITIAL_PVP_UPGRADE_TIERS.fireRate),
            shield: Number(p.upgShield ?? INITIAL_PVP_UPGRADE_TIERS.shield),
            parry: Number(p.upgParry ?? INITIAL_PVP_UPGRADE_TIERS.parry),
            laser: Number(p.upgLaser ?? INITIAL_PVP_UPGRADE_TIERS.laser),
            cooldown: Number(p.upgCooldown ?? INITIAL_PVP_UPGRADE_TIERS.cooldown),
            shieldEff: Number(
              p.upgShieldEff ?? INITIAL_PVP_UPGRADE_TIERS.shieldEff
            ),
          },
          skinId: p.skinId || 'SKIN_DEFAULT',
          trailId: p.trailId || 'TRAIL_DEFAULT',
          pauseReady: Boolean(p.pauseReady),
        });
      });
      players.sort((a, b) => a.slotIndex - b.slotIndex);

      const nextPrepLobby =
        phase === 'PREPARING'
          ? this.snapshot.prepLobby ?? null
          : phase === 'MATCHMAKING' &&
              this.snapshot.prepLobby?.status === 'CANCELLED_OPPONENT_LEFT'
            ? this.snapshot.prepLobby
            : null;

      this.updateSnapshot({
        phase,
        matchId,
        targetKills: Number(st.targetKills ?? PVP_TARGET_KILLS),
        roundNumber,
        matchDurationMs: Number(st.matchDurationMs ?? PVP_MATCH_DURATION_MS),
        remainingTimeMs,
        prepRemainingMs,
        countdownRemainingMs,
        pauseRemainingMs,
        lastEliminatedSessionId: st.lastEliminatedSessionId || '',
        lastKillerSessionId: st.lastKillerSessionId || '',
        outcomeType,
        winnerSessionId,
        rewardsSettled,
        players,
        prepLobby: nextPrepLobby,
        shopFeedback: phase === 'IN_GAME' ? null : this.snapshot.shopFeedback,
      });

      if (phase === 'FINISHED' && rewardsSettled && matchId) {
        this.refreshAccountProfileOnce(matchId);
      }
    };

    // Registrar todos los listeners de mensajes y errores ANTES de sincronizar el estado inicial
    // para evitar perder paquetes emitidos justo al completarse onJoin (ej. PREP_LOBBY_STATE).
    room.onMessage(
      PVP_SERVER_MESSAGES.COMBAT_EVENT,
      (payload: PvpCombatEventPayload) => {
        if (!isCurrentRoom()) return;
        this.combatEventListeners.forEach((listener) => {
          try {
            listener(payload);
          } catch {
            // Ignorar errores de suscriptores de VFX
          }
        });
      }
    );

    room.onMessage(
      PVP_SERVER_MESSAGES.SHOP_FEEDBACK,
      (payload: PvpShopPurchaseResult) => {
        if (!isCurrentRoom()) return;
        this.updateSnapshot({ shopFeedback: payload });
      }
    );

    room.onMessage(
      PVP_SERVER_MESSAGES.PREP_LOBBY_STATE,
      (payload: SpacePvpPrepLobbySnapshot) => {
        if (!isCurrentRoom()) return;
        if (!payload || typeof payload !== 'object') return;
        this.updateSnapshot({
          prepLobby: payload,
          prepRemainingMs:
            payload.status === 'OPEN'
              ? payload.remainingMs
              : this.snapshot.prepRemainingMs ?? 0,
        });
      }
    );

    room.onMessage(
      PVP_SERVER_MESSAGES.MATCH_RESULT,
      (payload: PvpMatchResultPayload) => {
        if (!isCurrentRoom()) return;
        this.updateSnapshot({
          phase: 'FINISHED',
          matchId: payload.matchId,
          outcomeType: payload.outcomeType,
          winnerSessionId: payload.winnerSessionId,
          rewardsSettled: true,
          prepLobby: null,
          matchResult: payload,
        });
        this.refreshAccountProfileOnce(payload.matchId);
      }
    );

    room.onMessage(PVP_SERVER_MESSAGES.PONG, (payload: PvpPongMessage) => {
      if (!isCurrentRoom()) return;
      this.handlePong(payload);
    });

    room.onError((code, message) => {
      if (!isCurrentRoom()) return;
      if (this.leavingIntentionally || this.snapshot.phase === 'FINISHED') {
        return;
      }
      this.updateSnapshot({
        connectionState: 'ERROR',
        errorMessage: mapPvpErrorToSpanish(
          message || `Error de sala PvP (${code}).`
        ),
      });
    });

    room.onDrop((_code) => {
      if (!isCurrentRoom()) return;
      if (this.leavingIntentionally || this.snapshot.phase === 'FINISHED') {
        return;
      }
      this.disconnectCount += 1;
      this.stopPingProbe();
      this.updateSnapshot({
        connectionState: 'RECONNECTING',
        errorMessage: null,
      });
    });

    room.onReconnect(() => {
      if (!isCurrentRoom() || this.leavingIntentionally) return;
      this.reconnectCount += 1;
      this.lastReconnectionToken =
        room.reconnectionToken || this.lastReconnectionToken;
      this.lastUrgentSignature = '';
      this.lastHudSignature = '';
      this.startPingProbe();
      this.updateSnapshot({
        connectionState: 'CONNECTED',
        roomId: room.roomId,
        localSessionId: room.sessionId,
        errorMessage: null,
      });
      if (room.state) {
        syncFromState(room.state, true);
      }
      if (
        this.snapshot.phase === 'PREPARING' &&
        this.snapshot.prepLobby?.status !== 'OPEN'
      ) {
        this.requestPrepSync(room, true);
      }
      this.reconnectListeners.forEach((listener) => {
        try {
          listener();
        } catch {
          // Ignorar errores en listeners de reconexión
        }
      });
    });

    room.onLeave((code) => {
      const wasActive = this.activeRoom === room;
      if (wasActive) {
        this.activeRoom = null;
        this.stopPingProbe();
      }
      if (!wasActive || attemptId !== this.connectionAttemptId) {
        return;
      }

      if (this.leavingIntentionally || this.snapshot.phase === 'FINISHED') {
        return;
      }

      // Si onDrop no llegó a contar esta caída (corte sin intento nativo), contabilizarla
      if (this.snapshot.connectionState !== 'RECONNECTING') {
        this.disconnectCount += 1;
      }

      const canFallbackReconnect =
        code !== 1000 &&
        this.snapshot.connectionState !== 'RECONNECTING' &&
        Boolean(this.lastReconnectionToken) &&
        Boolean(this.activeClient) &&
        (this.snapshot.phase === 'IN_GAME' ||
          this.snapshot.phase === 'ROUND_PAUSE' ||
          this.snapshot.phase === 'COUNTDOWN');

      if (canFallbackReconnect && !this.reconnectingInFlight) {
        void this.attemptAutomaticReconnect(attemptId);
        return;
      }

      this.updateSnapshot({
        connectionState: 'ERROR',
        errorMessage:
          code === 1000
            ? 'La sala PvP se cerró.'
            : 'Se perdió la conexión con la partida PvP.',
      });
    });

    room.onStateChange((state) => {
      syncFromState(state, false);
    });

    this.updateSnapshot({
      connectionState: 'CONNECTED',
      roomId: room.roomId,
      localSessionId: room.sessionId,
      errorMessage: null,
    });

    if (room.state) {
      syncFromState(room.state, true);
      if (
        parsePhase((room.state as RawPvpRoomState).phase) === 'PREPARING' &&
        this.snapshot.prepLobby?.status !== 'OPEN'
      ) {
        this.requestPrepSync(room, true);
      }
    }

    this.startPingProbe();
  }

  private async attemptAutomaticReconnect(attemptId: number): Promise<void> {
    if (
      this.reconnectingInFlight ||
      this.leavingIntentionally ||
      attemptId !== this.connectionAttemptId
    ) {
      return;
    }
    const client = this.activeClient;
    const token = this.lastReconnectionToken;
    if (!client || !token) return;

    this.reconnectingInFlight = true;
    this.updateSnapshot({
      connectionState: 'RECONNECTING',
      errorMessage: null,
    });

    try {
      for (let attempt = 0; attempt < RECONNECT_BACKOFF_MS.length; attempt += 1) {
        if (this.leavingIntentionally || attemptId !== this.connectionAttemptId) {
          return;
        }
        await new Promise<void>((resolve) =>
          setTimeout(resolve, RECONNECT_BACKOFF_MS[attempt])
        );
        if (this.leavingIntentionally || attemptId !== this.connectionAttemptId) {
          return;
        }

        try {
          const reconnected = await client.reconnect(token);
          if (
            this.leavingIntentionally ||
            attemptId !== this.connectionAttemptId
          ) {
            void reconnected.leave(true).catch(() => {});
            return;
          }
          this.reconnectCount += 1;
          this.lastUrgentSignature = '';
          this.lastHudSignature = '';
          this.bindRoomHandlers(reconnected, attemptId);
          this.reconnectListeners.forEach((listener) => {
            try {
              listener();
            } catch {
              // Ignorar errores en listeners de reconexión
            }
          });
          return;
        } catch {
          // Intentar siguiente backoff dentro de la ventana de gracia del servidor
        }
      }

      if (
        !this.leavingIntentionally &&
        attemptId === this.connectionAttemptId &&
        this.snapshot.phase !== 'FINISHED'
      ) {
        this.updateSnapshot({
          connectionState: 'ERROR',
          errorMessage:
            'No se pudo restablecer la conexión con la partida PvP tras la desconexión.',
        });
      }
    } finally {
      if (attemptId === this.connectionAttemptId) {
        this.reconnectingInFlight = false;
      }
    }
  }

  public async findMatch(options?: {
    playerName?: string;
    wsEndpointOverride?: string;
    connectTimeoutMs?: number;
    accessTokenOverride?: string | null;
  }): Promise<boolean> {
    const attemptId = ++this.connectionAttemptId;
    this.leavingIntentionally = false;
    this.reconnectingInFlight = false;
    this.lastReconnectionToken = '';
    this.lastPrepSyncSentAtMs = 0;
    this.stopPingProbe();

    const prevRoom = this.activeRoom;
    this.activeRoom = null;
    this.activeClient = null;
    if (prevRoom) {
      try {
        await Promise.race([
          prevRoom.leave(true),
          new Promise<void>((resolve) => setTimeout(resolve, 1500)),
        ]);
      } catch {
        // Ignorar errores al cerrar sala previa
      }
    }

    if (attemptId !== this.connectionAttemptId) {
      return false;
    }

    this.lastHudEmitAtMs = 0;
    this.lastUrgentSignature = '';
    this.lastHudSignature = '';
    this.hudEmitCount = 0;
    this.rawStatePatchCount = 0;
    this.resetNetworkMetrics();

    this.updateSnapshot({
      ...createInitialPvpSnapshot(),
      connectionState: 'CONNECTING',
    });

    try {
      const wsEndpoint =
        options?.wsEndpointOverride?.trim() ||
        resolveColyseusEndpoints().wsEndpoint;
      const client = new Client(wsEndpoint);
      this.activeClient = client;

      const accessToken =
        options && 'accessTokenOverride' in options
          ? (options.accessTokenOverride ?? null)
          : await Promise.race([
              accountClient.getValidAccessToken().catch(() => null),
              new Promise<null>((resolve) =>
                setTimeout(() => resolve(null), TOKEN_FETCH_TIMEOUT_MS)
              ),
            ]);

      if (attemptId !== this.connectionAttemptId || this.leavingIntentionally) {
        return false;
      }

      const accountSnap = accountClient.getSnapshot();
      const playerName =
        accountSnap.isAuthenticated && accountSnap.account
          ? accountSnap.account.username
          : options?.playerName?.trim() || 'Piloto Invitado';

      const joinOptions: Record<string, unknown> = {
        name: playerName,
      };
      if (accessToken) {
        joinOptions.accessToken = accessToken;
      }

      const timeoutMs =
        typeof options?.connectTimeoutMs === 'number' &&
        Number.isFinite(options.connectTimeoutMs) &&
        options.connectTimeoutMs > 0
          ? options.connectTimeoutMs
          : DEFAULT_CONNECT_TIMEOUT_MS;

      let timedOut = false;
      let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
      const joinPromise = client.joinOrCreate(PVP_ROOM_NAME, joinOptions);

      // Si el join se completa tras una cancelación o timeout, abandonar la sala fantasma de inmediato
      void joinPromise
        .then((lateRoom) => {
          if (
            timedOut ||
            attemptId !== this.connectionAttemptId ||
            this.leavingIntentionally
          ) {
            void lateRoom.leave(true).catch(() => {});
          }
        })
        .catch(() => {});

      const room = await Promise.race([
        joinPromise,
        new Promise<never>((_resolve, reject) => {
          timeoutHandle = setTimeout(() => {
            timedOut = true;
            reject(new Error('PVP_CONNECT_TIMEOUT'));
          }, timeoutMs);
        }),
      ]).finally(() => {
        if (timeoutHandle !== null) {
          clearTimeout(timeoutHandle);
          timeoutHandle = null;
        }
      });

      if (attemptId !== this.connectionAttemptId || this.leavingIntentionally) {
        void room.leave(true).catch(() => {});
        return false;
      }

      this.bindRoomHandlers(room, attemptId);
      return true;
    } catch (err) {
      if (attemptId !== this.connectionAttemptId || this.leavingIntentionally) {
        return false;
      }
      this.activeRoom = null;
      this.stopPingProbe();
      this.updateSnapshot({
        connectionState: 'ERROR',
        errorMessage: mapPvpErrorToSpanish(err),
      });
      return false;
    }
  }

  private refreshAccountProfileOnce(matchId: string): void {
    if (!matchId || this.refreshedMatchIds.has(matchId)) return;
    this.refreshedMatchIds.add(matchId);
    if (accountClient.getSnapshot().isAuthenticated) {
      void accountClient.refreshProfile();
    }
  }

  public sendInput(input: PvpClientInputMessage): void {
    if (!this.activeRoom) return;
    const buffered = getRoomWsBufferedAmount(this.activeRoom);
    if (shouldDropContinuousPvpInputForBackpressure(input, buffered)) {
      return;
    }
    try {
      this.activeRoom.send(PVP_CLIENT_MESSAGES.INPUT, input);
    } catch {
      // Ignorar si el socket ya cerró
    }
  }

  public sendDash(hint?: PvpActionHintMessage): void {
    if (!this.activeRoom) return;
    try {
      this.activeRoom.send(PVP_CLIENT_MESSAGES.DASH, hint ?? {});
    } catch {
      // Ignorar si el socket ya cerró
    }
  }

  public sendLaser(hint?: PvpActionHintMessage): void {
    if (!this.activeRoom) return;
    try {
      this.activeRoom.send(PVP_CLIENT_MESSAGES.LASER, hint ?? {});
    } catch {
      // Ignorar si el socket ya cerró
    }
  }

  public sendAbility(hint?: PvpActionHintMessage): void {
    if (!this.activeRoom) return;
    try {
      this.activeRoom.send(PVP_CLIENT_MESSAGES.ABILITY, hint ?? {});
    } catch {
      // Ignorar si el socket ya cerró
    }
  }

  public selectAmmo(ammoType: PvpAmmoType): void {
    if (!this.activeRoom) return;
    try {
      this.activeRoom.send(PVP_CLIENT_MESSAGES.SELECT_AMMO, { ammoType });
    } catch {
      // Ignorar si el socket ya cerró
    }
  }

  public buyShopItem(itemId: PvpShopItemId): void {
    if (!this.activeRoom) return;
    try {
      this.activeRoom.send(PVP_CLIENT_MESSAGES.SHOP_BUY, { itemId });
    } catch {
      // Ignorar si el socket ya cerró
    }
  }

  public setPauseReady(ready: boolean): void {
    if (!this.activeRoom) return;
    try {
      this.activeRoom.send(PVP_CLIENT_MESSAGES.PAUSE_READY, { ready });
    } catch {
      // Ignorar si el socket ya cerró
    }
  }

  public updatePrepLoadout(patch: SpacePvpPrepUpdateMessage): void {
    if (!this.activeRoom) return;
    try {
      this.activeRoom.send(PVP_CLIENT_MESSAGES.PREP_UPDATE, patch);
    } catch {
      // Ignorar si el socket ya cerró
    }
  }

  public setPrepReady(ready: boolean): void {
    if (!this.activeRoom) return;
    try {
      this.activeRoom.send(PVP_CLIENT_MESSAGES.PREP_READY, { ready });
    } catch {
      // Ignorar si el socket ya cerró
    }
  }

  public async leaveMatch(): Promise<void> {
    const leaveAttemptId = ++this.connectionAttemptId;
    this.leavingIntentionally = true;
    this.reconnectingInFlight = false;
    this.lastReconnectionToken = '';
    this.lastPrepSyncSentAtMs = 0;
    this.stopPingProbe();
    const room = this.activeRoom;
    this.activeRoom = null;
    this.activeClient = null;
    if (room) {
      try {
        await Promise.race([
          room.leave(true),
          new Promise<void>((resolve) => setTimeout(resolve, 1500)),
        ]);
      } catch {
        // Ignorar errores al desconectar
      }
    }
    if (leaveAttemptId !== this.connectionAttemptId) {
      return;
    }
    this.resetNetworkMetrics();
    this.updateSnapshot(createInitialPvpSnapshot());
  }
}

export const pvpClientService = new PvpClientService();
