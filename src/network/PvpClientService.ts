import { Client, type Room } from '@colyseus/sdk';
import {
  INITIAL_PVP_UPGRADE_TIERS,
  PVP_AMMO_ORDER,
  PVP_CLIENT_MESSAGES,
  PVP_ECONOMY_CONFIG,
  PVP_MATCH_DURATION_MS,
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
  type PvpShopItemId,
  type PvpShopPurchaseResult,
  type PvpTankAbilityKind,
  type PvpTankId,
  type PvpUpgradeTiers,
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
  readonly countdownRemainingMs: number;
  readonly pauseRemainingMs: number;
  readonly lastEliminatedSessionId: string;
  readonly lastKillerSessionId: string;
  readonly outcomeType: 'NONE' | 'WIN' | 'DRAW';
  readonly winnerSessionId: string;
  readonly rewardsSettled: boolean;
  readonly players: readonly PvpPlayerSnapshot[];
  readonly matchResult: PvpMatchResultPayload | null;
  readonly shopFeedback: PvpShopPurchaseResult | null;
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
}

interface RawPvpRoomState {
  matchId?: string;
  phase?: string;
  targetKills?: number;
  roundNumber?: number;
  matchDurationMs?: number;
  remainingTimeMs?: number;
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

function parsePhase(raw: unknown): PvpPhase {
  if (
    raw === 'MATCHMAKING' ||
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
    msg.toLowerCase().includes('socket')
  ) {
    return 'No se pudo conectar con el servidor de PvP Online. Comprueba tu conexión o espera a que el servidor esté disponible.';
  }
  return msg || 'No se pudo completar el emparejamiento PvP 1 vs 1.';
}

const ONLINE_HUD_EMIT_INTERVAL_MS = 95;

export class PvpClientService {
  private snapshot: PvpSessionSnapshot = createInitialPvpSnapshot();
  private readonly listeners = new Set<PvpSnapshotListener>();
  private readonly combatEventListeners = new Set<PvpCombatEventListener>();
  private activeRoom: Room | null = null;
  private refreshedMatchIds = new Set<string>();
  private leavingIntentionally = false;
  private lastHudEmitAtMs = 0;
  private lastUrgentSignature = '';
  private lastHudSignature = '';
  private hudEmitCount = 0;
  private rawStatePatchCount = 0;

  public getSnapshot(): PvpSessionSnapshot {
    return this.snapshot;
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
  }

  public async findMatch(options?: { playerName?: string }): Promise<boolean> {
    await this.leaveMatch();

    this.leavingIntentionally = false;
    this.lastHudEmitAtMs = 0;
    this.lastUrgentSignature = '';
    this.lastHudSignature = '';
    this.hudEmitCount = 0;
    this.rawStatePatchCount = 0;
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

      const syncFromState = (rawState: unknown, forceImmediate = false): void => {
        if (!rawState || typeof rawState !== 'object') return;
        this.rawStatePatchCount += 1;
        const st = rawState as RawPvpRoomState;
        const phase = parsePhase(st.phase);
        const matchId = st.matchId || this.snapshot.matchId;
        const roundNumber = Number(st.roundNumber ?? 1);
        const remainingTimeMs = Number(st.remainingTimeMs ?? PVP_MATCH_DURATION_MS);
        const countdownRemainingMs = Number(
          st.countdownRemainingMs ?? PVP_PREMATCH_COUNTDOWN_MS
        );
        const pauseRemainingMs = Number(st.pauseRemainingMs ?? 0);
        const outcomeType = parseOutcomeType(st.outcomeType);
        const winnerSessionId = st.winnerSessionId || '';
        const rewardsSettled = Boolean(st.rewardsSettled);

        // Construir firmas ligeras antes de clonar objetos para evitar re-renders de React a 20-30 Hz
        // cuando solo cambian posiciones/velocidades (que PvpArenaScene lee directamente de room.state).
        let urgentSig = `${phase}|${roundNumber}|${outcomeType}|${winnerSessionId}|${rewardsSettled ? 1 : 0}`;
        let periodicExtra = `|${Math.ceil(remainingTimeMs / 1000)}|${Math.ceil(countdownRemainingMs / 1000)}|${Math.ceil(pauseRemainingMs / 100)}`;

        st.players?.forEach?.((p, sid) => {
          urgentSig += `;${p.sessionId || sid}:${Number(p.kills ?? 0)}:${Number(p.deaths ?? 0)}:${Number(p.parriesCount ?? 0)}:${Math.round(Number(p.hp ?? 0))}/${Math.round(Number(p.maxHp ?? 120))}:${Math.round(Number(p.shield ?? 0))}/${Math.round(Number(p.maxShield ?? PVP_PLAYER_BASE_SHIELD))}:${Math.round(Number(p.abilityShieldHp ?? 0))}:${p.alive !== false ? 1 : 0}:${Number(p.credits ?? 0)}:${p.activeTankId ?? 'STANDARD'}:${p.pendingTankId ?? 'STANDARD'}:${p.abilityKind ?? 'KINETIC_IMPULSE'}:${Number(p.abilityActiveRemainingMs ?? 0) > 0 ? 1 : 0}:${p.selectedAmmo ?? 'NORMAL'}:${Number(p.ammoRicochet ?? 0)},${Number(p.ammoArea ?? 0)},${Number(p.ammoSticky ?? 0)}:${Number(p.upgHull ?? 0)},${Number(p.upgMobility ?? 0)},${Number(p.upgDamage ?? 0)},${Number(p.upgFireRate ?? 0)},${Number(p.upgShield ?? 0)},${Number(p.upgParry ?? 0)},${Number(p.upgLaser ?? 0)},${Number(p.upgCooldown ?? 0)},${Number(p.upgShieldEff ?? 0)}`;
          periodicExtra += `;${Math.ceil(Number(p.dashCooldownRemainingMs ?? 0) / 100)}:${Math.ceil(Number(p.laserCooldownRemainingMs ?? 0) / 100)}:${Math.ceil(Number(p.abilityActiveRemainingMs ?? 0) / 100)}:${Math.ceil(Number(p.abilityCooldownRemainingMs ?? 0) / 100)}`;
        });

        const hudSig = urgentSig + periodicExtra;
        const nowMs =
          typeof performance !== 'undefined' ? performance.now() : Date.now();
        const urgentChanged = urgentSig !== this.lastUrgentSignature;
        const periodicDue =
          nowMs - this.lastHudEmitAtMs >= ONLINE_HUD_EMIT_INTERVAL_MS &&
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
            maxShield: Math.max(0, Math.round(Number(p.maxShield ?? PVP_PLAYER_BASE_SHIELD))),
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
          });
        });
        players.sort((a, b) => a.slotIndex - b.slotIndex);

        this.updateSnapshot({
          phase,
          matchId,
          targetKills: Number(st.targetKills ?? PVP_TARGET_KILLS),
          roundNumber,
          matchDurationMs: Number(st.matchDurationMs ?? PVP_MATCH_DURATION_MS),
          remainingTimeMs,
          countdownRemainingMs,
          pauseRemainingMs,
          lastEliminatedSessionId: st.lastEliminatedSessionId || '',
          lastKillerSessionId: st.lastKillerSessionId || '',
          outcomeType,
          winnerSessionId,
          rewardsSettled,
          players,
          shopFeedback:
            phase === 'IN_GAME' ? null : this.snapshot.shopFeedback,
        });

        if (phase === 'FINISHED' && rewardsSettled && matchId) {
          this.refreshAccountProfileOnce(matchId);
        }
      };

      room.onStateChange((state) => {
        syncFromState(state, false);
      });

      if (room.state) {
        syncFromState(room.state, true);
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
        PVP_SERVER_MESSAGES.SHOP_FEEDBACK,
        (payload: PvpShopPurchaseResult) => {
          this.updateSnapshot({ shopFeedback: payload });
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
