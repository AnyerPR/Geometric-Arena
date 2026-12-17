import { Client, type Room } from '@colyseus/sdk';
import {
  PVP_CLIENT_MESSAGES,
  PVP_MATCH_DURATION_MS,
  PVP_PREMATCH_COUNTDOWN_MS,
  PVP_ROOM_NAME,
  PVP_SERVER_MESSAGES,
  type PvpClientInputMessage,
  type PvpCombatEventPayload,
  type PvpMatchResultPayload,
  type PvpPhase,
} from '../../shared/config/PvpConfig';
import { accountClient } from './AccountClient';
import { resolveColyseusEndpoints } from './ColyseusClient';

export type PvpConnectionState = 'IDLE' | 'CONNECTING' | 'CONNECTED' | 'ERROR';

export interface PvpPlayerSnapshot {
  readonly sessionId: string;
  readonly accountId: string;
  readonly isAuthenticated: boolean;
  readonly name: string;
  readonly slotIndex: number;
  readonly connected: boolean;
  readonly hp: number;
  readonly maxHp: number;
  readonly alive: boolean;
  readonly respawnRemainingMs: number;
  readonly spawnShieldRemainingMs: number;
  readonly dashCooldownRemainingMs: number;
  readonly kills: number;
  readonly deaths: number;
}

export interface PvpSessionSnapshot {
  readonly connectionState: PvpConnectionState;
  readonly phase: PvpPhase;
  readonly roomId: string;
  readonly matchId: string;
  readonly localSessionId: string;
  readonly matchDurationMs: number;
  readonly remainingTimeMs: number;
  readonly countdownRemainingMs: number;
  readonly outcomeType: 'NONE' | 'WIN' | 'DRAW';
  readonly winnerSessionId: string;
  readonly rewardsSettled: boolean;
  readonly players: readonly PvpPlayerSnapshot[];
  readonly matchResult: PvpMatchResultPayload | null;
  readonly errorMessage: string | null;
}

type PvpSnapshotListener = (snapshot: PvpSessionSnapshot) => void;
type PvpCombatEventListener = (event: PvpCombatEventPayload) => void;

interface RawPvpPlayer {
  sessionId?: string;
  accountId?: string;
  isAuthenticated?: boolean;
  name?: string;
  slotIndex?: number;
  connected?: boolean;
  hp?: number;
  maxHp?: number;
  alive?: boolean;
  respawnRemainingMs?: number;
  spawnShieldRemainingMs?: number;
  dashCooldownRemainingMs?: number;
  kills?: number;
  deaths?: number;
}

interface RawPvpRoomState {
  matchId?: string;
  phase?: string;
  matchDurationMs?: number;
  remainingTimeMs?: number;
  countdownRemainingMs?: number;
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
    matchDurationMs: PVP_MATCH_DURATION_MS,
    remainingTimeMs: PVP_MATCH_DURATION_MS,
    countdownRemainingMs: PVP_PREMATCH_COUNTDOWN_MS,
    outcomeType: 'NONE',
    winnerSessionId: '',
    rewardsSettled: false,
    players: [],
    matchResult: null,
    errorMessage: null,
  };
}

function parsePhase(raw: unknown): PvpPhase {
  if (
    raw === 'MATCHMAKING' ||
    raw === 'COUNTDOWN' ||
    raw === 'IN_GAME' ||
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

function mapPvpErrorToSpanish(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (msg.includes('PVP_SAME_ACCOUNT_DUPLICATE')) {
    return 'Tu cuenta ya está participando en una partida PvP activa.';
  }
  if (msg.includes('PVP_ROOM_FULL')) {
    return 'La sala PvP alcanzó su límite de 2 jugadores. Inténtalo de nuevo.';
  }
  if (msg.includes('AUTH_IMPERSONATION_BLOCKED') || msg.includes('AUTH_INVALID')) {
    return 'Error de autenticación de cuenta. Vuelve a iniciar sesión e inténtalo de nuevo.';
  }
  if (msg.toLowerCase().includes('fetch') || msg.toLowerCase().includes('network') || msg.toLowerCase().includes('socket')) {
    return 'No se pudo conectar con el servidor de PvP Online. Comprueba tu conexión o espera a que el servidor esté disponible.';
  }
  return msg || 'No se pudo completar el emparejamiento PvP 1 vs 1.';
}

export class PvpClientService {
  private snapshot: PvpSessionSnapshot = createInitialPvpSnapshot();
  private readonly listeners = new Set<PvpSnapshotListener>();
  private readonly combatEventListeners = new Set<PvpCombatEventListener>();
  private activeRoom: Room | null = null;
  private refreshedMatchIds = new Set<string>();
  private leavingIntentionally = false;

  public getSnapshot(): PvpSessionSnapshot {
    return this.snapshot;
  }

  public getActiveRoom(): Room | null {
    return this.activeRoom;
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

  private updateSnapshot(partial: Partial<PvpSessionSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...partial };
    this.listeners.forEach((listener) => {
      try {
        listener(this.snapshot);
      } catch {
        // Ignorar errores de suscriptores individuales
      }
    });
  }

  public async findMatch(options?: { playerName?: string }): Promise<boolean> {
    await this.leaveMatch();

    this.leavingIntentionally = false;
    this.updateSnapshot({
      ...createInitialPvpSnapshot(),
      connectionState: 'CONNECTING',
    });

    try {
      const endpoints = resolveColyseusEndpoints();
      const client = new Client(endpoints.wsEndpoint);
      const accessToken = await accountClient.getValidAccessToken();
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

      const room = await client.joinOrCreate(PVP_ROOM_NAME, joinOptions);
      this.activeRoom = room;

      this.updateSnapshot({
        connectionState: 'CONNECTED',
        roomId: room.roomId,
        localSessionId: room.sessionId,
        errorMessage: null,
      });

      const syncFromState = (rawState: unknown): void => {
        if (!rawState || typeof rawState !== 'object') return;
        const st = rawState as RawPvpRoomState;
        const players: PvpPlayerSnapshot[] = [];
        st.players?.forEach?.((p, sid) => {
          players.push({
            sessionId: p.sessionId || sid,
            accountId: p.accountId || '',
            isAuthenticated: Boolean(p.isAuthenticated),
            name: p.name || 'Piloto',
            slotIndex: Number(p.slotIndex ?? 0),
            connected: p.connected !== false,
            hp: Number(p.hp ?? 0),
            maxHp: Number(p.maxHp ?? 120),
            alive: p.alive !== false,
            respawnRemainingMs: Number(p.respawnRemainingMs ?? 0),
            spawnShieldRemainingMs: Number(p.spawnShieldRemainingMs ?? 0),
            dashCooldownRemainingMs: Number(p.dashCooldownRemainingMs ?? 0),
            kills: Number(p.kills ?? 0),
            deaths: Number(p.deaths ?? 0),
          });
        });
        players.sort((a, b) => a.slotIndex - b.slotIndex);

        const phase = parsePhase(st.phase);
        const matchId = st.matchId || this.snapshot.matchId;

        this.updateSnapshot({
          phase,
          matchId,
          matchDurationMs: Number(st.matchDurationMs ?? PVP_MATCH_DURATION_MS),
          remainingTimeMs: Number(st.remainingTimeMs ?? PVP_MATCH_DURATION_MS),
          countdownRemainingMs: Number(
            st.countdownRemainingMs ?? PVP_PREMATCH_COUNTDOWN_MS
          ),
          outcomeType: parseOutcomeType(st.outcomeType),
          winnerSessionId: st.winnerSessionId || '',
          rewardsSettled: Boolean(st.rewardsSettled),
          players,
        });

        if (phase === 'FINISHED' && Boolean(st.rewardsSettled) && matchId) {
          this.refreshAccountProfileOnce(matchId);
        }
      };

      room.onStateChange((state) => {
        syncFromState(state);
      });

      if (room.state) {
        syncFromState(room.state);
      }

      room.onMessage(
        PVP_SERVER_MESSAGES.COMBAT_EVENT,
        (payload: PvpCombatEventPayload) => {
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
        PVP_SERVER_MESSAGES.MATCH_RESULT,
        (payload: PvpMatchResultPayload) => {
          this.updateSnapshot({
            phase: 'FINISHED',
            matchId: payload.matchId,
            outcomeType: payload.outcomeType,
            winnerSessionId: payload.winnerSessionId,
            rewardsSettled: true,
            matchResult: payload,
          });
          this.refreshAccountProfileOnce(payload.matchId);
        }
      );

      room.onLeave((code) => {
        if (this.activeRoom === room) {
          this.activeRoom = null;
        }
        if (this.leavingIntentionally || this.snapshot.phase === 'FINISHED') {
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

      return true;
    } catch (err) {
      this.activeRoom = null;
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
    try {
      this.activeRoom.send(PVP_CLIENT_MESSAGES.INPUT, input);
    } catch {
      // Ignorar si el socket ya cerró
    }
  }

  public sendDash(): void {
    if (!this.activeRoom) return;
    try {
      this.activeRoom.send(PVP_CLIENT_MESSAGES.DASH, {});
    } catch {
      // Ignorar si el socket ya cerró
    }
  }

  public async leaveMatch(): Promise<void> {
    this.leavingIntentionally = true;
    const room = this.activeRoom;
    this.activeRoom = null;
    if (room) {
      try {
        await room.leave(true);
      } catch {
        // Ignorar errores al desconectar
      }
    }
    this.updateSnapshot(createInitialPvpSnapshot());
  }
}

export const pvpClientService = new PvpClientService();
