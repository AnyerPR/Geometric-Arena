import { Client, type Room } from '@colyseus/sdk';
import {
  DEFAULT_MEDIEVAL_WEAPON_ID,
  MEDIEVAL_BASE_HP,
  MEDIEVAL_CLIENT_MESSAGES,
  MEDIEVAL_GUARD_MAX_STAMINA,
  MEDIEVAL_MATCH_DURATION_MS,
  MEDIEVAL_NETWORK_CONFIG,
  MEDIEVAL_PREMATCH_COUNTDOWN_MS,
  MEDIEVAL_ROOM_NAME,
  MEDIEVAL_SERVER_MESSAGES,
  MEDIEVAL_TARGET_KILLS,
  getMedievalWeaponSpec,
  isValidGladiatorColorId,
  isValidMedievalWeaponId,
  type GladiatorColorId,
  type MedievalAttackHintMessage,
  type MedievalAttackKind,
  type MedievalAttackPhase,
  type MedievalBowChargeTier,
  type MedievalClientInputMessage,
  type MedievalCombatEventPayload,
  type MedievalMatchResultPayload,
  type MedievalPhase,
  type MedievalPongMessage,
  type MedievalTrainingSubMode,
  type MedievalWeaponId,
} from '../../shared/config/MedievalArenaConfig';
import type {
  MedievalPrepLobbySnapshot,
  MedievalPrepUpdateMessage,
} from '../../shared/lobby/PrepLobbyLoadouts';
import { accountClient } from './AccountClient';
import { resolveColyseusEndpoints } from './ColyseusClient';

export type MedievalConnectionState =
  | 'IDLE'
  | 'CONNECTING'
  | 'CONNECTED'
  | 'RECONNECTING'
  | 'ERROR';

export interface MedievalGladiatorSnapshot {
  readonly sessionId: string;
  readonly accountId: string;
  readonly isAuthenticated: boolean;
  readonly slotIndex: number;
  readonly connected: boolean;
  readonly name: string;
  readonly colorId: GladiatorColorId;
  readonly level: number;
  readonly weaponId: MedievalWeaponId;
  readonly weaponLevel: number;
  readonly unlockedHeavyAttack: boolean;
  readonly unlockedSpecialSkill: boolean;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly aimAngle: number;
  readonly attackAngle: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly guardStamina: number;
  readonly maxGuardStamina: number;
  readonly blocking: boolean;
  readonly guardBrokenRemainingMs: number;
  readonly staggerRemainingMs: number;
  readonly dodgeCooldownRemainingMs: number;
  readonly dodgeInvulnRemainingMs: number;
  readonly alive: boolean;
  readonly knockedOut: boolean;
  readonly celebrating: boolean;
  readonly respawnRemainingMs: number;
  readonly spawnProtectionRemainingMs: number;
  readonly attackPhase: MedievalAttackPhase;
  readonly attackKind: MedievalAttackKind;
  readonly attackPhaseRemainingMs: number;
  readonly attackCooldownRemainingMs: number;
  readonly specialCooldownRemainingMs: number;
  readonly specialCooldownMaxMs: number;
  readonly currentAttackId: number;
  readonly hitFlashRemainingMs: number;
  readonly bowCharging: boolean;
  readonly bowChargeMs: number;
  readonly bowChargeTier: MedievalBowChargeTier;
  readonly comboStep: number;
  readonly kills: number;
  readonly deaths: number;
  readonly hitsLanded: number;
  readonly blocksLanded: number;
  readonly combosCompleted: number;
  readonly damageDealt: number;
  readonly lastProcessedInputSeq: number;
}

export interface MedievalProjectileSnapshot {
  readonly id: number;
  readonly ownerSessionId: string;
  readonly weaponId: MedievalWeaponId;
  readonly attackKind: MedievalAttackKind;
  readonly chargeTier: MedievalBowChargeTier;
  readonly isPiercing: boolean;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly angle: number;
}

export interface MedievalSessionSnapshot {
  readonly connectionState: MedievalConnectionState;
  readonly phase: MedievalPhase;
  readonly roomId: string;
  readonly matchId: string;
  readonly localSessionId: string;
  readonly targetKills: number;
  readonly matchDurationMs: number;
  readonly remainingTimeMs: number;
  readonly prepRemainingMs?: number;
  readonly countdownRemainingMs: number;
  readonly roundNumber: number;
  readonly roundCelebrationRemainingMs: number;
  readonly roundWinnerSessionId: string;
  readonly roundWinnerName: string;
  readonly outcomeType: 'NONE' | 'WIN' | 'DRAW';
  readonly winnerSessionId: string;
  readonly rewardsSettled: boolean;
  readonly gladiators: readonly MedievalGladiatorSnapshot[];
  readonly projectiles: readonly MedievalProjectileSnapshot[];
  readonly prepLobby?: MedievalPrepLobbySnapshot | null;
  readonly matchResult: MedievalMatchResultPayload | null;
  readonly pingMs: number;
  readonly errorMessage: string | null;
  readonly isTraining: boolean;
  readonly trainingSubMode?: MedievalTrainingSubMode;
}

export type MedievalSnapshotListener = (snapshot: MedievalSessionSnapshot) => void;
export type MedievalCombatEventListener = (event: MedievalCombatEventPayload) => void;
export type MedievalReconnectListener = () => void;

interface RawMedievalGladiator {
  sessionId?: string;
  accountId?: string;
  isAuthenticated?: boolean;
  slotIndex?: number;
  connected?: boolean;
  name?: string;
  colorId?: string;
  level?: number;
  weaponId?: string;
  weaponLevel?: number;
  unlockedHeavyAttack?: boolean;
  unlockedSpecialSkill?: boolean;
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  aimAngle?: number;
  attackAngle?: number;
  hp?: number;
  maxHp?: number;
  guardStamina?: number;
  maxGuardStamina?: number;
  blocking?: boolean;
  guardBrokenRemainingMs?: number;
  staggerRemainingMs?: number;
  dodgeCooldownRemainingMs?: number;
  dodgeInvulnRemainingMs?: number;
  alive?: boolean;
  knockedOut?: boolean;
  celebrating?: boolean;
  respawnRemainingMs?: number;
  spawnProtectionRemainingMs?: number;
  attackPhase?: string;
  attackKind?: string;
  attackPhaseRemainingMs?: number;
  attackCooldownRemainingMs?: number;
  specialCooldownRemainingMs?: number;
  specialCooldownMaxMs?: number;
  currentAttackId?: number;
  hitFlashRemainingMs?: number;
  bowCharging?: boolean;
  bowChargeMs?: number;
  bowChargeTier?: string;
  comboStep?: number;
  kills?: number;
  deaths?: number;
  hitsLanded?: number;
  blocksLanded?: number;
  combosCompleted?: number;
  damageDealt?: number;
  lastProcessedInputSeq?: number;
}

interface RawMedievalProjectile {
  id?: number;
  ownerSessionId?: string;
  weaponId?: string;
  attackKind?: string;
  chargeTier?: string;
  isPiercing?: boolean;
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  angle?: number;
}

interface RawMedievalRoomState {
  matchId?: string;
  phase?: string;
  targetKills?: number;
  matchDurationMs?: number;
  remainingTimeMs?: number;
  prepRemainingMs?: number;
  countdownRemainingMs?: number;
  roundNumber?: number;
  roundCelebrationRemainingMs?: number;
  roundWinnerSessionId?: string;
  roundWinnerName?: string;
  outcomeType?: string;
  winnerSessionId?: string;
  rewardsSettled?: boolean;
  gladiators?: {
    forEach?: (cb: (g: RawMedievalGladiator, key: string) => void) => void;
  };
  projectiles?: {
    forEach?: (cb: (p: RawMedievalProjectile, key: string) => void) => void;
  };
}

export function createInitialMedievalSnapshot(): MedievalSessionSnapshot {
  return {
    connectionState: 'IDLE',
    phase: 'MATCHMAKING',
    roomId: '',
    matchId: '',
    localSessionId: '',
    targetKills: MEDIEVAL_TARGET_KILLS,
    matchDurationMs: MEDIEVAL_MATCH_DURATION_MS,
    remainingTimeMs: MEDIEVAL_MATCH_DURATION_MS,
    prepRemainingMs: 0,
    countdownRemainingMs: MEDIEVAL_PREMATCH_COUNTDOWN_MS,
    roundNumber: 1,
    roundCelebrationRemainingMs: 0,
    roundWinnerSessionId: '',
    roundWinnerName: '',
    outcomeType: 'NONE',
    winnerSessionId: '',
    rewardsSettled: false,
    gladiators: [],
    projectiles: [],
    prepLobby: null,
    matchResult: null,
    pingMs: 0,
    errorMessage: null,
    isTraining: false,
  };
}

function parsePhase(raw: unknown): MedievalPhase {
  if (
    raw === 'MATCHMAKING' ||
    raw === 'PREPARING' ||
    raw === 'COUNTDOWN' ||
    raw === 'IN_GAME' ||
    raw === 'ROUND_CELEBRATION' ||
    raw === 'FINISHED'
  ) {
    return raw;
  }
  return 'MATCHMAKING';
}

function parseAttackPhase(raw: unknown): MedievalAttackPhase {
  if (
    raw === 'IDLE' ||
    raw === 'WINDUP' ||
    raw === 'ACTIVE' ||
    raw === 'RECOVERY'
  ) {
    return raw;
  }
  return 'IDLE';
}

function parseAttackKind(raw: unknown): MedievalAttackKind {
  if (raw === 'HEAVY' || raw === 'SPECIAL') return raw;
  return 'NORMAL';
}

function parseBowChargeTier(raw: unknown): MedievalBowChargeTier {
  if (raw === 'MEDIUM' || raw === 'FULL') return raw;
  return 'QUICK';
}

function parseOutcomeType(raw: unknown): 'NONE' | 'WIN' | 'DRAW' {
  if (raw === 'WIN' || raw === 'DRAW') return raw;
  return 'NONE';
}

function mapMedievalErrorToSpanish(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (msg.includes('MEDIEVAL_CONNECT_TIMEOUT')) {
    return 'Tiempo de espera agotado al conectar con Arena Medieval. Verifica tu conexión e inténtalo de nuevo.';
  }
  if (msg.includes('PVP_SAME_ACCOUNT_DUPLICATE')) {
    return 'Tu cuenta ya está combatiendo en una Arena Medieval activa.';
  }
  if (msg.includes('MEDIEVAL_ROOM_FULL')) {
    return 'El coliseo alcanzó su límite de 2 gladiadores. Inténtalo de nuevo.';
  }
  if (msg.includes('AUTH_IMPERSONATION_BLOCKED') || msg.includes('AUTH_INVALID')) {
    return 'Error de autenticación. Vuelve a iniciar sesión e inténtalo de nuevo.';
  }
  if (
    msg.toLowerCase().includes('fetch') ||
    msg.toLowerCase().includes('network') ||
    msg.toLowerCase().includes('socket') ||
    msg.toLowerCase().includes('econnrefused') ||
    msg.toLowerCase().includes('failed to connect')
  ) {
    return 'No se pudo conectar con el servidor de Arena Medieval. Verifica tu conexión.';
  }
  return msg || 'No se pudo unir a Arena Medieval.';
}

const HUD_EMIT_INTERVAL_MS = 80;
const RECONNECT_BACKOFF_MS = [400, 900, 1600] as const;
const DEFAULT_CONNECT_TIMEOUT_MS = 15_000;
const TOKEN_FETCH_TIMEOUT_MS = 8_000;
const PREP_SYNC_THROTTLE_MS = 350;

export class MedievalPvpClientService {
  private snapshot: MedievalSessionSnapshot = createInitialMedievalSnapshot();
  private readonly listeners = new Set<MedievalSnapshotListener>();
  private readonly combatEventListeners = new Set<MedievalCombatEventListener>();
  private readonly reconnectListeners = new Set<MedievalReconnectListener>();

  private activeClient: Client | null = null;
  private activeRoom: Room | null = null;
  private connectionAttemptId = 0;
  private lastPrepSyncSentAtMs = 0;
  private lastReconnectionToken = '';
  private reconnectingInFlight = false;
  private leavingIntentionally = false;
  private refreshedMatchIds = new Set<string>();

  private pingIntervalId: ReturnType<typeof setInterval> | null = null;
  private smoothedPingMs = 0;
  private hasPingSample = false;

  private lastHudEmitAtMs = 0;
  private lastUrgentSig = '';
  private lastHudSig = '';

  public getSnapshot(): MedievalSessionSnapshot {
    return this.snapshot;
  }

  public getActiveRoom(): Room | null {
    return this.activeRoom;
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

  public subscribeReconnect(listener: MedievalReconnectListener): () => void {
    this.reconnectListeners.add(listener);
    return () => {
      this.reconnectListeners.delete(listener);
    };
  }

  private nowMs(): number {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  private updateSnapshot(partial: Partial<MedievalSessionSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...partial };
    this.listeners.forEach((listener) => {
      try {
        listener(this.snapshot);
      } catch {
        // Ignorar errores en listeners individuales
      }
    });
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
        this.activeRoom.send(MEDIEVAL_CLIENT_MESSAGES.PING, {
          clientTimeMs: this.nowMs(),
        });
      } catch {
        // Ignorar si se está cerrando
      }
    };
    sendPing();
    this.pingIntervalId = setInterval(
      sendPing,
      MEDIEVAL_NETWORK_CONFIG.pingIntervalMs
    );
  }

  private handlePong(payload: MedievalPongMessage): void {
    if (!payload || typeof payload.clientTimeMs !== 'number') return;
    const rawRtt = Math.max(0, Math.min(5000, this.nowMs() - payload.clientTimeMs));
    if (!this.hasPingSample) {
      this.hasPingSample = true;
      this.smoothedPingMs = rawRtt;
    } else {
      this.smoothedPingMs = this.smoothedPingMs * 0.72 + rawRtt * 0.28;
    }
    const rounded = Math.round(this.smoothedPingMs);
    if (Math.abs(rounded - this.snapshot.pingMs) >= 3 || this.snapshot.pingMs === 0) {
      this.updateSnapshot({ pingMs: rounded });
    }
  }

  private refreshAccountProfileOnce(matchId: string): void {
    if (!matchId || this.refreshedMatchIds.has(matchId)) return;
    this.refreshedMatchIds.add(matchId);
    if (accountClient.getSnapshot().isAuthenticated) {
      void accountClient.refreshProfile();
    }
  }

  private requestPrepSync(room: Room, force = false): void {
    const now = this.nowMs();
    if (!force && now - this.lastPrepSyncSentAtMs < PREP_SYNC_THROTTLE_MS) {
      return;
    }
    this.lastPrepSyncSentAtMs = now;
    try {
      room.send(MEDIEVAL_CLIENT_MESSAGES.PREP_SYNC, {});
    } catch {
      // Ignorar si cerró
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
      const st = rawState as RawMedievalRoomState;
      const phase = parsePhase(st.phase);
      const matchId = st.matchId || this.snapshot.matchId;
      const remainingTimeMs = Number(st.remainingTimeMs ?? MEDIEVAL_MATCH_DURATION_MS);
      const prepRemainingMs = Number(st.prepRemainingMs ?? 0);
      const countdownRemainingMs = Number(
        st.countdownRemainingMs ?? MEDIEVAL_PREMATCH_COUNTDOWN_MS
      );
      const roundNumber = Math.max(1, Number(st.roundNumber ?? 1));
      const roundCelebrationRemainingMs = Number(st.roundCelebrationRemainingMs ?? 0);
      const roundWinnerSessionId = st.roundWinnerSessionId || '';
      const roundWinnerName = st.roundWinnerName || '';
      const outcomeType = parseOutcomeType(st.outcomeType);
      const winnerSessionId = st.winnerSessionId || '';
      const rewardsSettled = Boolean(st.rewardsSettled);

      if (phase === 'PREPARING' && this.snapshot.prepLobby?.status !== 'OPEN') {
        this.requestPrepSync(room, false);
      }

      let urgentSig = `${phase}|${roundNumber}|${roundWinnerSessionId}|${outcomeType}|${winnerSessionId}|${rewardsSettled ? 1 : 0}`;
      let periodicExtra = `|${Math.ceil(remainingTimeMs / 1000)}|${Math.ceil(prepRemainingMs / 100)}|${Math.ceil(countdownRemainingMs / 250)}|${Math.ceil(roundCelebrationRemainingMs / 250)}`;

      st.gladiators?.forEach?.((g, sid) => {
        urgentSig += `;${g.sessionId || sid}:${Number(g.kills ?? 0)}:${Number(g.deaths ?? 0)}:${Math.round(Number(g.hp ?? 0))}/${Math.round(Number(g.maxHp ?? MEDIEVAL_BASE_HP))}:${g.alive !== false ? 1 : 0}:${g.knockedOut ? 1 : 0}:${g.celebrating ? 1 : 0}:${g.blocking ? 1 : 0}:${g.bowCharging ? 1 : 0}:${g.bowChargeTier ?? 'QUICK'}:${Number(g.guardBrokenRemainingMs ?? 0) > 0 ? 1 : 0}:${g.weaponId ?? DEFAULT_MEDIEVAL_WEAPON_ID}:${Number(g.weaponLevel ?? 1)}`;
        periodicExtra += `;${Math.round(Number(g.guardStamina ?? 0))}:${Math.round(Number(g.bowChargeMs ?? 0) / 40)}:${Math.ceil(Number(g.attackCooldownRemainingMs ?? 0) / 100)}:${Math.ceil(Number(g.specialCooldownRemainingMs ?? 0) / 200)}:${Math.ceil(Number(g.dodgeCooldownRemainingMs ?? 0) / 200)}:${Number(g.comboStep ?? 0)}`;
      });

      const hudSig = urgentSig + periodicExtra;
      const urgentChanged = urgentSig !== this.lastUrgentSig;
      const periodicDue =
        nowMs - this.lastHudEmitAtMs >= HUD_EMIT_INTERVAL_MS &&
        hudSig !== this.lastHudSig;

      if (!forceImmediate && !urgentChanged && !periodicDue) {
        if (phase === 'FINISHED' && rewardsSettled && matchId) {
          this.refreshAccountProfileOnce(matchId);
        }
        return;
      }

      this.lastHudEmitAtMs = nowMs;
      this.lastUrgentSig = urgentSig;
      this.lastHudSig = hudSig;

      const gladiators: MedievalGladiatorSnapshot[] = [];
      st.gladiators?.forEach?.((g, sid) => {
        const colorId: GladiatorColorId = isValidGladiatorColorId(g.colorId)
          ? g.colorId
          : 'RED';
        const weaponId: MedievalWeaponId = isValidMedievalWeaponId(g.weaponId)
          ? g.weaponId
          : DEFAULT_MEDIEVAL_WEAPON_ID;
        const spec = getMedievalWeaponSpec(weaponId);

        gladiators.push({
          sessionId: g.sessionId || sid,
          accountId: g.accountId || '',
          isAuthenticated: Boolean(g.isAuthenticated),
          slotIndex: Number(g.slotIndex ?? 0),
          connected: g.connected !== false,
          name: g.name || 'Gladiador',
          colorId,
          level: Math.max(1, Number(g.level ?? 1)),
          weaponId,
          weaponLevel: Math.max(1, Number(g.weaponLevel ?? 1)),
          unlockedHeavyAttack: Boolean(g.unlockedHeavyAttack),
          unlockedSpecialSkill: Boolean(g.unlockedSpecialSkill),
          x: Number(g.x ?? 800),
          y: Number(g.y ?? 560),
          vx: Number(g.vx ?? 0),
          vy: Number(g.vy ?? 0),
          aimAngle: Number(g.aimAngle ?? 0),
          attackAngle: Number(g.attackAngle ?? g.aimAngle ?? 0),
          hp: Math.max(0, Math.round(Number(g.hp ?? 0))),
          maxHp: Math.max(1, Math.round(Number(g.maxHp ?? MEDIEVAL_BASE_HP))),
          guardStamina: Math.max(0, Math.round(Number(g.guardStamina ?? 0))),
          maxGuardStamina: Math.max(
            1,
            Math.round(Number(g.maxGuardStamina ?? MEDIEVAL_GUARD_MAX_STAMINA))
          ),
          blocking: Boolean(g.blocking),
          guardBrokenRemainingMs: Number(g.guardBrokenRemainingMs ?? 0),
          staggerRemainingMs: Number(g.staggerRemainingMs ?? 0),
          dodgeCooldownRemainingMs: Number(g.dodgeCooldownRemainingMs ?? 0),
          dodgeInvulnRemainingMs: Number(g.dodgeInvulnRemainingMs ?? 0),
          alive: g.alive !== false,
          knockedOut: Boolean(g.knockedOut),
          celebrating: Boolean(g.celebrating),
          respawnRemainingMs: Number(g.respawnRemainingMs ?? 0),
          spawnProtectionRemainingMs: Number(g.spawnProtectionRemainingMs ?? 0),
          attackPhase: parseAttackPhase(g.attackPhase),
          attackKind: parseAttackKind(g.attackKind),
          attackPhaseRemainingMs: Number(g.attackPhaseRemainingMs ?? 0),
          attackCooldownRemainingMs: Number(g.attackCooldownRemainingMs ?? 0),
          specialCooldownRemainingMs: Number(g.specialCooldownRemainingMs ?? 0),
          specialCooldownMaxMs: Number(
            g.specialCooldownMaxMs ?? spec.moves.SPECIAL.cooldownMs
          ),
          currentAttackId: Number(g.currentAttackId ?? 0),
          hitFlashRemainingMs: Number(g.hitFlashRemainingMs ?? 0),
          bowCharging: Boolean(g.bowCharging),
          bowChargeMs: Math.max(0, Math.round(Number(g.bowChargeMs ?? 0))),
          bowChargeTier: parseBowChargeTier(g.bowChargeTier),
          comboStep: Number(g.comboStep ?? 0),
          kills: Number(g.kills ?? 0),
          deaths: Number(g.deaths ?? 0),
          hitsLanded: Number(g.hitsLanded ?? 0),
          blocksLanded: Number(g.blocksLanded ?? 0),
          combosCompleted: Number(g.combosCompleted ?? 0),
          damageDealt: Number(g.damageDealt ?? 0),
          lastProcessedInputSeq: Number(g.lastProcessedInputSeq ?? 0),
        });
      });
      gladiators.sort((a, b) => a.slotIndex - b.slotIndex);

      const projectiles: MedievalProjectileSnapshot[] = [];
      st.projectiles?.forEach?.((p, key) => {
        const weaponId: MedievalWeaponId = isValidMedievalWeaponId(p.weaponId)
          ? p.weaponId
          : 'HUNTER_BOW';
        projectiles.push({
          id: Number(p.id ?? key ?? 0),
          ownerSessionId: p.ownerSessionId || '',
          weaponId,
          attackKind: parseAttackKind(p.attackKind),
          chargeTier: parseBowChargeTier(p.chargeTier),
          isPiercing: Boolean(p.isPiercing),
          x: Number(p.x ?? 0),
          y: Number(p.y ?? 0),
          vx: Number(p.vx ?? 0),
          vy: Number(p.vy ?? 0),
          angle: Number(p.angle ?? 0),
        });
      });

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
        targetKills: Number(st.targetKills ?? MEDIEVAL_TARGET_KILLS),
        matchDurationMs: Number(st.matchDurationMs ?? MEDIEVAL_MATCH_DURATION_MS),
        remainingTimeMs,
        prepRemainingMs,
        countdownRemainingMs,
        roundNumber,
        roundCelebrationRemainingMs,
        roundWinnerSessionId,
        roundWinnerName,
        outcomeType,
        winnerSessionId,
        rewardsSettled,
        gladiators,
        projectiles,
        prepLobby: nextPrepLobby,
        isTraining: false,
      });

      if (phase === 'FINISHED' && rewardsSettled && matchId) {
        this.refreshAccountProfileOnce(matchId);
      }
    };

    // Registrar listeners de mensajes y errores ANTES de emitir el estado inicial
    room.onMessage(
      MEDIEVAL_SERVER_MESSAGES.COMBAT_EVENT,
      (payload: MedievalCombatEventPayload) => {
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
      MEDIEVAL_SERVER_MESSAGES.MATCH_RESULT,
      (payload: MedievalMatchResultPayload) => {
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

    room.onMessage(
      MEDIEVAL_SERVER_MESSAGES.PREP_LOBBY_STATE,
      (payload: MedievalPrepLobbySnapshot) => {
        if (!isCurrentRoom()) return;
        if (!payload || typeof payload !== 'object') return;
        this.updateSnapshot({
          prepLobby: payload,
          prepRemainingMs:
            typeof payload.remainingMs === 'number'
              ? payload.remainingMs
              : this.snapshot.prepRemainingMs,
        });
      }
    );

    room.onMessage(MEDIEVAL_SERVER_MESSAGES.PONG, (payload: MedievalPongMessage) => {
      if (!isCurrentRoom()) return;
      this.handlePong(payload);
    });

    room.onError((code, message) => {
      if (!isCurrentRoom()) return;
      if (this.leavingIntentionally || this.snapshot.phase === 'FINISHED') return;
      this.updateSnapshot({
        connectionState: 'ERROR',
        errorMessage: mapMedievalErrorToSpanish(
          message || `Error en Arena Medieval (${code}).`
        ),
      });
    });

    room.onDrop(() => {
      if (!isCurrentRoom()) return;
      if (this.leavingIntentionally || this.snapshot.phase === 'FINISHED') return;
      this.stopPingProbe();
      this.updateSnapshot({
        connectionState: 'RECONNECTING',
        errorMessage: null,
      });
    });

    room.onReconnect(() => {
      if (!isCurrentRoom() || this.leavingIntentionally) return;
      this.lastReconnectionToken =
        room.reconnectionToken || this.lastReconnectionToken;
      this.lastUrgentSig = '';
      this.lastHudSig = '';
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
      this.reconnectListeners.forEach((cb) => {
        try {
          cb();
        } catch {
          // Ignorar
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

      if (this.leavingIntentionally || this.snapshot.phase === 'FINISHED') return;

      const canFallbackReconnect =
        code !== 1000 &&
        this.snapshot.connectionState !== 'RECONNECTING' &&
        Boolean(this.lastReconnectionToken) &&
        Boolean(this.activeClient) &&
        (this.snapshot.phase === 'IN_GAME' ||
          this.snapshot.phase === 'COUNTDOWN' ||
          this.snapshot.phase === 'ROUND_CELEBRATION');

      if (canFallbackReconnect && !this.reconnectingInFlight) {
        void this.attemptAutomaticReconnect(attemptId);
        return;
      }

      this.updateSnapshot({
        connectionState: 'ERROR',
        errorMessage:
          code === 1000
            ? 'La sala de Arena Medieval se cerró.'
            : 'Se perdió la conexión con el coliseo medieval.',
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
        parsePhase((room.state as RawMedievalRoomState).phase) === 'PREPARING' &&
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
      for (let i = 0; i < RECONNECT_BACKOFF_MS.length; i += 1) {
        if (this.leavingIntentionally || attemptId !== this.connectionAttemptId) {
          return;
        }
        await new Promise<void>((resolve) =>
          setTimeout(resolve, RECONNECT_BACKOFF_MS[i])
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
          this.lastUrgentSig = '';
          this.lastHudSig = '';
          this.bindRoomHandlers(reconnected, attemptId);
          this.reconnectListeners.forEach((cb) => {
            try {
              cb();
            } catch {
              // Ignorar
            }
          });
          return;
        } catch {
          // Intentar siguiente backoff
        }
      }

      if (
        !this.leavingIntentionally &&
        attemptId === this.connectionAttemptId &&
        this.snapshot.phase !== 'FINISHED'
      ) {
        this.updateSnapshot({
          connectionState: 'ERROR',
          errorMessage: 'No se pudo restablecer la conexión con Arena Medieval.',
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
    this.lastUrgentSig = '';
    this.lastHudSig = '';
    this.hasPingSample = false;
    this.smoothedPingMs = 0;

    this.updateSnapshot({
      ...createInitialMedievalSnapshot(),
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
      const gladiatorName =
        accountSnap.isAuthenticated && accountSnap.progress?.gladiator?.name
          ? accountSnap.progress.gladiator.name
          : accountSnap.isAuthenticated && accountSnap.account
            ? accountSnap.account.username
            : options?.playerName?.trim() || 'Gladiador Invitado';

      const joinOptions: Record<string, unknown> = {
        name: gladiatorName,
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
      const joinPromise = client.joinOrCreate(MEDIEVAL_ROOM_NAME, joinOptions);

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
            reject(new Error('MEDIEVAL_CONNECT_TIMEOUT'));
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
        errorMessage: mapMedievalErrorToSpanish(err),
      });
      return false;
    }
  }

  public sendInput(input: MedievalClientInputMessage): void {
    if (!this.activeRoom) return;
    try {
      this.activeRoom.send(MEDIEVAL_CLIENT_MESSAGES.INPUT, input);
    } catch {
      // Ignorar si cerró
    }
  }

  public sendAttack(hint?: MedievalAttackHintMessage): void {
    if (!this.activeRoom) return;
    try {
      this.activeRoom.send(MEDIEVAL_CLIENT_MESSAGES.ATTACK, hint ?? {});
    } catch {
      // Ignorar si cerró
    }
  }

  public sendDodge(dirX?: number, dirY?: number): void {
    if (!this.activeRoom) return;
    try {
      this.activeRoom.send(MEDIEVAL_CLIENT_MESSAGES.DODGE, {
        dirX,
        dirY,
      });
    } catch {
      // Ignorar si cerró
    }
  }

  public updatePrepLoadout(patch: MedievalPrepUpdateMessage): void {
    if (!this.activeRoom) return;
    try {
      this.activeRoom.send(MEDIEVAL_CLIENT_MESSAGES.PREP_UPDATE, patch);
    } catch {
      // Ignorar si cerró
    }
  }

  public setPrepReady(ready: boolean): void {
    if (!this.activeRoom) return;
    try {
      this.activeRoom.send(MEDIEVAL_CLIENT_MESSAGES.PREP_READY, {
        ready: Boolean(ready),
      });
    } catch {
      // Ignorar si cerró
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
        // Ignorar
      }
    }
    if (leaveAttemptId !== this.connectionAttemptId) {
      return;
    }
    this.hasPingSample = false;
    this.smoothedPingMs = 0;
    this.updateSnapshot(createInitialMedievalSnapshot());
  }
}

export const medievalPvpClientService = new MedievalPvpClientService();
