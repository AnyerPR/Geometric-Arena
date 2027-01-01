import { randomBytes } from 'node:crypto';
import { Room, type Client } from 'colyseus';
import {
  PVP_AMMO_ORDER,
  PVP_ARENA_COVER_BLOCKS,
  PVP_ARENA_HEIGHT,
  PVP_ARENA_WIDTH,
  PVP_CLIENT_MESSAGES,
  PVP_FIXED_TICK_MS,
  PVP_MATCH_DURATION_MS,
  PVP_MAX_PLAYERS,
  PVP_NETWORK_CONFIG,
  PVP_PATCH_RATE_MS,
  PVP_PREMATCH_COUNTDOWN_MS,
  PVP_PREP_LOBBY_DURATION_MS,
  PVP_SERVER_MESSAGES,
  PVP_SHOP_ITEMS_BY_ID,
  PVP_TARGET_KILLS,
  resolvePvpRewardsForPair,
  type PvpActionHintMessage,
  type PvpAmmoType,
  type PvpClientInputMessage,
  type PvpCombatEventPayload,
  type PvpMatchResultPayload,
  type PvpPlayerMatchResult,
  type PvpPongMessage,
  type PvpShopItemId,
} from '../../shared/config/PvpConfig';
import {
  DEFAULT_BADGE_ID,
  DEFAULT_SKIN_ID,
  DEFAULT_TITLE_ID,
  DEFAULT_TRAIL_ID,
} from '../../shared/config/CosmeticsAndRankingConfig';
import {
  CompetitivePrepLobbyController,
  type PrepLobbyFinalizeResult,
  type PrepLobbyParticipantInit,
} from '../../shared/lobby/CompetitivePrepLobby';
import {
  buildDefaultSpacePvpInventory,
  computeSpacePvpPrepStats,
  validateSpacePvpPrepLoadout,
  type SpacePvpPrepInventory,
  type SpacePvpPrepLoadout,
  type SpacePvpPrepLobbySnapshot,
  type SpacePvpPrepPlayerSlot,
  type SpacePvpPrepUpdateMessage,
} from '../../shared/lobby/PrepLobbyLoadouts';
import { clamp } from '../../shared/math/GeometryMath';
import { normalizeAngleRad } from '../../shared/math/PlayerPhysicsMath';
import { PvpMatchEngine } from '../../shared/pvp/PvpMatchEngine';
import { sanitizePlayerName } from '../../shared/protocol/GameProtocol';
import {
  AuthServiceError,
  getSharedAccountAuthService,
  type AccountAuthService,
  type VerifiedSessionContext,
} from '../auth/AccountAuthService';
import { SlidingWindowRateLimiter } from '../validation/MessageValidator';
import {
  PvpBlockSchema,
  PvpMeteoriteSchema,
  PvpPlayerSchema,
  PvpProjectileSchema,
  PvpRoomState,
} from '../schema/PvpRoomState';

function generatePvpMatchId(): string {
  return `pvp_${Date.now().toString(36)}_${randomBytes(6).toString('hex')}`;
}

function parsePvpInput(raw: unknown): PvpClientInputMessage | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const seq =
    typeof obj.seq === 'number' && Number.isFinite(obj.seq)
      ? Math.max(0, Math.floor(obj.seq))
      : 0;
  const moveX =
    typeof obj.moveX === 'number' && Number.isFinite(obj.moveX)
      ? clamp(obj.moveX, -1, 1)
      : 0;
  const moveY =
    typeof obj.moveY === 'number' && Number.isFinite(obj.moveY)
      ? clamp(obj.moveY, -1, 1)
      : 0;
  const aimAngle =
    typeof obj.aimAngle === 'number' && Number.isFinite(obj.aimAngle)
      ? normalizeAngleRad(obj.aimAngle)
      : 0;
  const firing = obj.firing === true;
  return { seq, moveX, moveY, aimAngle, firing };
}

function parseAmmoType(raw: unknown): PvpAmmoType | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const candidate = (raw as Record<string, unknown>).ammoType;
  if (
    typeof candidate === 'string' &&
    (PVP_AMMO_ORDER as readonly string[]).includes(candidate)
  ) {
    return candidate as PvpAmmoType;
  }
  return null;
}

function parseShopItemId(raw: unknown): PvpShopItemId | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const candidate = (raw as Record<string, unknown>).itemId;
  if (typeof candidate === 'string' && candidate in PVP_SHOP_ITEMS_BY_ID) {
    return candidate as PvpShopItemId;
  }
  return null;
}

function parseActionHint(raw: unknown): PvpActionHintMessage | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const seq =
    typeof obj.seq === 'number' && Number.isFinite(obj.seq)
      ? Math.max(0, Math.floor(obj.seq))
      : undefined;
  const moveX =
    typeof obj.moveX === 'number' && Number.isFinite(obj.moveX)
      ? clamp(obj.moveX, -1, 1)
      : undefined;
  const moveY =
    typeof obj.moveY === 'number' && Number.isFinite(obj.moveY)
      ? clamp(obj.moveY, -1, 1)
      : undefined;
  const aimAngle =
    typeof obj.aimAngle === 'number' && Number.isFinite(obj.aimAngle)
      ? normalizeAngleRad(obj.aimAngle)
      : undefined;
  if (
    seq === undefined &&
    moveX === undefined &&
    moveY === undefined &&
    aimAngle === undefined
  ) {
    return undefined;
  }
  return { seq, moveX, moveY, aimAngle };
}

function quantize1(v: number): number {
  return Math.round(v * 10) / 10;
}

function quantizeHalf(v: number): number {
  return Math.round(v * 2) / 2;
}

function quantizeAngle3(v: number): number {
  return Math.round(v * 500) / 500;
}

function quantizeAngle2(v: number): number {
  return Math.round(v * 50) / 50;
}

/**
 * Sala autoritativa ONLINE PVP 1 vs 1 (Colyseus) respaldada por `PvpMatchEngine`.
 *
 * Garantías autoritativas del servidor:
 *  - Estrictamente 2 jugadores (1 vs 1) con bloqueo automático (`lock()`) al llenarse.
 *  - Victoria inmediata al alcanzar 10 eliminaciones o al expirar 02:30 (empate si igualados).
 *  - Pausa sincronizada de 7 s tras cada eliminación en zonas seguras opuestas con tienda táctica.
 *  - Validación exclusiva en servidor de impactos, parries, láser, rebotes, daño de área,
 *    detonación de balas pegadizas a 1.0 s, créditos temporales, compras y recompensas.
 *  - Recompensas idempotentes exclusivas de PVP ONLINE:
 *      Ganador: +1 punto de victoria, +100 Estelas
 *      Perdedor: +0 puntos de victoria, +40 Estelas
 *      Empate: +0 puntos de victoria, +20 Estelas cada uno
 */
export class PvpArenaRoom extends Room<{ state: PvpRoomState }> {
  private static readonly activeRoomsById = new Map<string, PvpArenaRoom>();

  public static getActiveRoomById(roomId: string): PvpArenaRoom | undefined {
    return PvpArenaRoom.activeRoomsById.get(roomId);
  }

  private readonly authService: AccountAuthService = getSharedAccountAuthService();
  // Permite ráfagas breves de red sin cortar controles legítimos; los paquetes de parada (0,0) nunca se limitan.
  private readonly inputRateLimiter = new SlidingWindowRateLimiter(95, 1000);
  private readonly actionRateLimiter = new SlidingWindowRateLimiter(30, 1000);
  private readonly pingRateLimiter = new SlidingWindowRateLimiter(6, 1000);

  private engine!: PvpMatchEngine;
  private readonly prepLobby = new CompetitivePrepLobbyController<
    SpacePvpPrepLoadout,
    SpacePvpPrepInventory,
    SpacePvpPrepUpdateMessage
  >({
    mode: 'SPACE_PVP',
    durationMs: PVP_PREP_LOBBY_DURATION_MS,
    validator: validateSpacePvpPrepLoadout,
  });
  private readonly prepParticipantInitBySession = new Map<
    string,
    PrepLobbyParticipantInit<SpacePvpPrepLoadout, SpacePvpPrepInventory>
  >();
  private prepFinalizedMatchStarted = false;
  private settlementPromise: Promise<PvpMatchResultPayload> | null = null;
  private finalResultPayload: PvpMatchResultPayload | null = null;
  private simulationAccumulatorMs = 0;
  private reconnectionGraceSeconds: number =
    PVP_NETWORK_CONFIG.reconnectionGraceSeconds;
  private tickWindowStartMs = Date.now();
  private tickWindowCount = 0;
  private measuredServerTickHz = 30;
  private readonly seenPlayersScratch = new Set<string>();
  private readonly seenProjectilesScratch = new Set<string>();
  private readonly seenMeteoritesScratch = new Set<string>();
  private readonly ownedTanksCsvCache = new Map<string, { size: number; csv: string }>();
  private readonly joiningSessionIds = new Set<string>();
  private readonly joiningAccountBySession = new Map<string, string>();
  private readonly abortedJoinSessionIds = new Set<string>();
  private readonly pendingReconnections = new Map<
    string,
    ReturnType<Room['allowReconnection']>
  >();
  private isRoomDisposing = false;

  public async onCreate(rawOptions?: unknown): Promise<void> {
    this.maxClients = PVP_MAX_PLAYERS;
    this.autoDispose = true;
    this.patchRate = PVP_PATCH_RATE_MS;

    const createOpts =
      rawOptions && typeof rawOptions === 'object' && !Array.isArray(rawOptions)
        ? (rawOptions as Record<string, unknown>)
        : {};
    if (
      typeof createOpts.reconnectionGraceSeconds === 'number' &&
      Number.isFinite(createOpts.reconnectionGraceSeconds) &&
      createOpts.reconnectionGraceSeconds >= 0 &&
      createOpts.reconnectionGraceSeconds <= 30
    ) {
      this.reconnectionGraceSeconds = createOpts.reconnectionGraceSeconds;
    }

    await this.setPrivate(false);

    const matchId = generatePvpMatchId();
    this.engine = new PvpMatchEngine(matchId, {
      inputTimeoutMs: PVP_NETWORK_CONFIG.inputWatchdogTimeoutMs,
      onCombatEvent: (evt) => this.broadcastCombatEvent(evt),
      onMatchEnd: (reason) => {
        void this.settleMatchRewardsOnce(reason);
      },
    });

    const state = new PvpRoomState();
    state.matchId = matchId;
    state.phase = 'MATCHMAKING';
    state.maxPlayers = PVP_MAX_PLAYERS;
    state.targetKills = PVP_TARGET_KILLS;
    state.roundNumber = 1;
    state.worldWidth = PVP_ARENA_WIDTH;
    state.worldHeight = PVP_ARENA_HEIGHT;
    state.matchDurationMs = PVP_MATCH_DURATION_MS;
    state.remainingTimeMs = PVP_MATCH_DURATION_MS;
    state.countdownRemainingMs = PVP_PREMATCH_COUNTDOWN_MS;
    state.pauseRemainingMs = 0;
    state.outcomeType = 'NONE';
    state.winnerSessionId = '';
    state.rewardsSettled = false;

    for (const blockSpec of PVP_ARENA_COVER_BLOCKS) {
      const blk = new PvpBlockSchema();
      blk.id = blockSpec.id;
      blk.shape = blockSpec.shape;
      blk.x = blockSpec.x;
      blk.y = blockSpec.y;
      blk.radius = blockSpec.radius;
      blk.fillHex = blockSpec.fillHex;
      blk.strokeHex = blockSpec.strokeHex;
      state.blocks.set(blk.id, blk);
    }

    this.setState(state);
    PvpArenaRoom.activeRoomsById.set(this.roomId, this);

    this.onMessage(PVP_CLIENT_MESSAGES.INPUT, (client, rawMessage) => {
      if (
        this.engine.phase === 'MATCHMAKING' ||
        this.engine.phase === 'PREPARING' ||
        this.engine.phase === 'FINISHED'
      ) {
        return;
      }
      const parsed = parsePvpInput(rawMessage);
      if (!parsed) return;
      // Garantía crítica: un paquete explícito de parada (move=0, firing=false)
      // JAMÁS es descartado por el rate limiter (sigue protegido por seq monotónico).
      const isStopPacket =
        Math.abs(parsed.moveX) < 0.05 &&
        Math.abs(parsed.moveY) < 0.05 &&
        !parsed.firing;
      if (!isStopPacket && !this.inputRateLimiter.allow(client.sessionId)) {
        return;
      }
      this.engine.setParticipantInput(client.sessionId, parsed);
    });

    this.onMessage(PVP_CLIENT_MESSAGES.DASH, (client, rawMessage) => {
      if (this.engine.phase !== 'IN_GAME') return;
      if (!this.actionRateLimiter.allow(client.sessionId)) return;
      this.engine.requestDash(client.sessionId, parseActionHint(rawMessage));
      this.syncEngineToSchema();
    });

    this.onMessage(PVP_CLIENT_MESSAGES.LASER, (client, rawMessage) => {
      if (this.engine.phase !== 'IN_GAME') return;
      if (!this.actionRateLimiter.allow(client.sessionId)) return;
      this.engine.requestLaser(client.sessionId, parseActionHint(rawMessage));
      this.syncEngineToSchema();
    });

    this.onMessage(PVP_CLIENT_MESSAGES.ABILITY, (client, rawMessage) => {
      if (this.engine.phase !== 'IN_GAME') return;
      if (!this.actionRateLimiter.allow(client.sessionId)) return;
      this.engine.requestAbility(client.sessionId, parseActionHint(rawMessage));
      this.syncEngineToSchema();
    });

    this.onMessage(PVP_CLIENT_MESSAGES.SELECT_AMMO, (client, rawMessage) => {
      if (this.engine.phase === 'PREPARING') return;
      if (!this.actionRateLimiter.allow(client.sessionId)) return;
      const ammoType = parseAmmoType(rawMessage);
      if (!ammoType) return;
      this.engine.selectAmmo(client.sessionId, ammoType);
      this.syncEngineToSchema();
    });

    this.onMessage(PVP_CLIENT_MESSAGES.SHOP_BUY, (client, rawMessage) => {
      if (this.engine.phase === 'PREPARING') return;
      if (!this.actionRateLimiter.allow(client.sessionId)) return;
      const itemId = parseShopItemId(rawMessage);
      if (!itemId) return;
      const result = this.engine.purchaseShopItem(client.sessionId, itemId);
      this.syncEngineToSchema();
      client.send(PVP_SERVER_MESSAGES.SHOP_FEEDBACK, result);
    });

    this.onMessage(PVP_CLIENT_MESSAGES.PAUSE_READY, (client, rawMessage) => {
      if (this.engine.phase !== 'ROUND_PAUSE') return;
      if (!this.actionRateLimiter.allow(client.sessionId)) return;
      const obj =
        rawMessage && typeof rawMessage === 'object' && !Array.isArray(rawMessage)
          ? (rawMessage as Record<string, unknown>)
          : {};
      const ready = obj.ready === true;
      this.engine.setRoundPauseReady(client.sessionId, ready);
      this.syncEngineToSchema();
    });

    this.onMessage(PVP_CLIENT_MESSAGES.PREP_UPDATE, (client, rawMessage) => {
      if (!this.actionRateLimiter.allow(client.sessionId)) return;
      if (
        this.engine.phase !== 'PREPARING' ||
        this.prepLobby.isLockedOrFinalized()
      ) {
        this.sendPrepLobbyStateToClient(client, {
          notice:
            'La preparación ya finalizó; no se puede modificar el equipamiento en combate.',
          noticeTone: 'WARNING',
        });
        return;
      }

      const patch: SpacePvpPrepUpdateMessage =
        rawMessage && typeof rawMessage === 'object' && !Array.isArray(rawMessage)
          ? (rawMessage as SpacePvpPrepUpdateMessage)
          : {};

      const result = this.prepLobby.updateLoadout(client.sessionId, patch);
      if (result.loadout) {
        const init = this.prepParticipantInitBySession.get(client.sessionId);
        if (init) {
          this.engine.applyValidatedPrepLoadout(client.sessionId, {
            tankId: result.loadout.tankId,
            skinId: result.loadout.skinId,
            trailId: result.loadout.trailId,
            unlockedSkinIds: init.inventory.unlockedSkinIds,
            unlockedLaserTrailIds: init.inventory.unlockedTrailIds,
          });
        }
      }
      this.syncEngineToSchema();
      this.broadcastPrepLobbyState({
        targetSessionIdForNotice: client.sessionId,
        notice: result.ok ? undefined : result.notice,
        noticeTone: result.ok ? 'INFO' : 'WARNING',
      });
    });

    this.onMessage(PVP_CLIENT_MESSAGES.PREP_READY, (client, rawMessage) => {
      if (!this.actionRateLimiter.allow(client.sessionId)) return;
      if (
        this.engine.phase !== 'PREPARING' ||
        this.prepLobby.isLockedOrFinalized()
      ) {
        return;
      }
      const obj =
        rawMessage && typeof rawMessage === 'object' && !Array.isArray(rawMessage)
          ? (rawMessage as Record<string, unknown>)
          : {};
      const ready = obj.ready === true;
      const result = this.prepLobby.setReady(client.sessionId, ready);
      if (result.finalized) {
        this.finalizePrepAndStartMatch(result.finalized);
        return;
      }
      this.syncEngineToSchema();
      this.broadcastPrepLobbyState();
    });

    this.onMessage(PVP_CLIENT_MESSAGES.PREP_SYNC, (client) => {
      if (!this.actionRateLimiter.allow(client.sessionId)) return;
      if (
        this.engine.phase === 'PREPARING' ||
        (this.engine.phase === 'MATCHMAKING' &&
          this.prepLobby.getStatus() === 'CANCELLED_OPPONENT_LEFT')
      ) {
        this.sendPrepLobbyStateToClient(client);
      }
    });

    this.onMessage(PVP_CLIENT_MESSAGES.PING, (client, rawMessage) => {
      if (!this.pingRateLimiter.allow(client.sessionId)) return;
      const obj =
        rawMessage && typeof rawMessage === 'object' && !Array.isArray(rawMessage)
          ? (rawMessage as Record<string, unknown>)
          : {};
      const clientTimeMs =
        typeof obj.clientTimeMs === 'number' && Number.isFinite(obj.clientTimeMs)
          ? obj.clientTimeMs
          : Date.now();
      const diag = this.engine.getInputDiagnostics(client.sessionId);
      const pong: PvpPongMessage = {
        clientTimeMs,
        serverTimeMs: Date.now(),
        serverTickHz: this.measuredServerTickHz,
        staleInputsDiscarded: diag.staleInputsDiscarded,
        inputTimeoutStops: diag.inputTimeoutStops,
      };
      client.send(PVP_SERVER_MESSAGES.PONG, pong);
    });

    this.setSimulationInterval((deltaMs) => {
      this.simulationAccumulatorMs += Math.min(deltaMs, 100);
      while (this.simulationAccumulatorMs >= PVP_FIXED_TICK_MS) {
        this.stepSimulation(PVP_FIXED_TICK_MS);
        this.simulationAccumulatorMs -= PVP_FIXED_TICK_MS;
      }
    }, PVP_FIXED_TICK_MS);
  }

  private getActiveCapacityCount(excludeSessionId?: string): number {
    const ids = new Set<string>();
    this.engine.ships.forEach((_ship, sid) => {
      if (sid !== excludeSessionId) ids.add(sid);
    });
    this.joiningSessionIds.forEach((sid) => {
      if (sid !== excludeSessionId) ids.add(sid);
    });
    return ids.size;
  }

  private isClientStillAttached(sessionId: string): boolean {
    if (this.isRoomDisposing || this.abortedJoinSessionIds.has(sessionId)) {
      return false;
    }
    return this.clients.some((c) => c.sessionId === sessionId);
  }

  private hasConnectedParticipant(): boolean {
    if (this.clients.length === 0) return false;
    let found = false;
    this.engine.ships.forEach((ship) => {
      if (ship.connected) found = true;
    });
    return found;
  }

  private isMatchFinished(): boolean {
    return this.engine.phase === 'FINISHED';
  }

  private getParticipantCount(): number {
    return this.engine.ships.size;
  }

  private rejectAllPendingReconnections(): void {
    const entries = Array.from(this.pendingReconnections.values());
    this.pendingReconnections.clear();
    for (const deferred of entries) {
      try {
        deferred.reject(new Error('PVP_MATCH_ENDED'));
      } catch {
        // Ignorar si ya fue resuelta o rechazada
      }
    }
  }

  public async onAuth(
    client: Client,
    rawOptions?: unknown
  ): Promise<VerifiedSessionContext | boolean> {
    if (
      this.isRoomDisposing ||
      this.getActiveCapacityCount(client.sessionId) >= PVP_MAX_PLAYERS ||
      this.engine.phase === 'FINISHED'
    ) {
      throw new Error('PVP_ROOM_FULL');
    }

    const opts =
      rawOptions && typeof rawOptions === 'object' && !Array.isArray(rawOptions)
        ? (rawOptions as Record<string, unknown>)
        : {};

    const rawToken =
      typeof opts.accessToken === 'string' ? opts.accessToken.trim() : '';

    if (!rawToken && ('accountId' in opts || 'playerId' in opts)) {
      throw new Error('AUTH_IMPERSONATION_BLOCKED');
    }

    if (rawToken) {
      try {
        const verified =
          await this.authService.verifyAccessTokenAndLoadAccount(rawToken);
        if (
          this.isRoomDisposing ||
          this.isMatchFinished() ||
          this.getActiveCapacityCount(client.sessionId) >= PVP_MAX_PLAYERS
        ) {
          throw new Error('PVP_ROOM_FULL');
        }

        const staleDisconnectedSessions: string[] = [];
        let duplicateAccount = false;
        this.engine.ships.forEach((existing, sid) => {
          if (
            existing.accountId &&
            existing.accountId === verified.account.accountId &&
            sid !== client.sessionId
          ) {
            if (this.engine.phase === 'MATCHMAKING' && !existing.connected) {
              staleDisconnectedSessions.push(sid);
            } else {
              duplicateAccount = true;
            }
          }
        });
        for (const staleSid of staleDisconnectedSessions) {
          this.prepParticipantInitBySession.delete(staleSid);
          this.engine.removeParticipant(staleSid);
          this.state.players.delete(staleSid);
        }
        if (!duplicateAccount) {
          this.joiningAccountBySession.forEach((accId, sid) => {
            if (sid !== client.sessionId && accId === verified.account.accountId) {
              duplicateAccount = true;
            }
          });
        }
        if (duplicateAccount) {
          throw new Error('PVP_SAME_ACCOUNT_DUPLICATE');
        }
        return verified;
      } catch (err) {
        if (
          err instanceof Error &&
          (err.message === 'PVP_SAME_ACCOUNT_DUPLICATE' ||
            err.message === 'PVP_ROOM_FULL')
        ) {
          throw err;
        }
        if (err instanceof AuthServiceError) {
          throw new Error(err.code);
        }
        throw new Error('AUTH_INVALID');
      }
    }

    return true;
  }

  public async onJoin(
    client: Client,
    rawOptions?: unknown,
    auth?: VerifiedSessionContext | boolean
  ): Promise<void> {
    if (
      this.isRoomDisposing ||
      this.engine.phase === 'FINISHED' ||
      this.getActiveCapacityCount(client.sessionId) >= PVP_MAX_PLAYERS
    ) {
      throw new Error('PVP_ROOM_FULL');
    }

    const verifiedAuth =
      auth && typeof auth === 'object' && 'account' in auth
        ? (auth as VerifiedSessionContext)
        : null;

    const opts =
      rawOptions && typeof rawOptions === 'object' && !Array.isArray(rawOptions)
        ? (rawOptions as Record<string, unknown>)
        : {};

    this.abortedJoinSessionIds.delete(client.sessionId);
    this.joiningSessionIds.add(client.sessionId);
    if (verifiedAuth) {
      this.joiningAccountBySession.set(
        client.sessionId,
        verifiedAuth.account.accountId
      );
    }

    try {
      let skinId: string = DEFAULT_SKIN_ID;
      let trailId: string = DEFAULT_TRAIL_ID;
      let badgeId: string = DEFAULT_BADGE_ID;
      let titleId: string = DEFAULT_TITLE_ID;
      let inventory: SpacePvpPrepInventory = buildDefaultSpacePvpInventory();

      if (verifiedAuth) {
        try {
          const progress = await this.authService.getAccountProgress(
            verifiedAuth.account.accountId
          );
          inventory = buildDefaultSpacePvpInventory({
            unlockedSkinIds: progress.station.unlockedCosmetics,
            unlockedTrailIds: progress.station.unlockedVisualDesigns,
            unlockedBadgeIds: progress.station.unlockedBadges,
            unlockedTitleIds: progress.station.unlockedTitles,
          });
          skinId = progress.station.equippedCosmeticId || DEFAULT_SKIN_ID;
          trailId = progress.station.equippedVisualDesignId || DEFAULT_TRAIL_ID;
          badgeId = progress.station.equippedBadgeId || DEFAULT_BADGE_ID;
          titleId = progress.station.equippedTitleId || DEFAULT_TITLE_ID;
        } catch {
          // Fallback seguro a valores estándar si falla lectura puntual
        }
      }

      // Verificar tras cualquier await que el cliente sigue conectado y la sala sigue disponible
      if (!this.isClientStillAttached(client.sessionId)) {
        return;
      }
      if (
        this.isMatchFinished() ||
        this.getParticipantCount() >= PVP_MAX_PLAYERS
      ) {
        throw new Error('PVP_ROOM_FULL');
      }
      if (verifiedAuth) {
        let duplicateAccount = false;
        this.engine.ships.forEach((existing, sid) => {
          if (
            sid !== client.sessionId &&
            existing.accountId &&
            existing.accountId === verifiedAuth.account.accountId
          ) {
            duplicateAccount = true;
          }
        });
        if (duplicateAccount) {
          throw new Error('PVP_SAME_ACCOUNT_DUPLICATE');
        }
      }

      // Asignación atómica de slotIndex (sin awaits intermedios) para evitar colisión de slots
      let slotIndex: 0 | 1 = 0;
      this.engine.ships.forEach((existing) => {
        if (existing.slotIndex === 0) {
          slotIndex = 1;
        }
      });

      const displayName = verifiedAuth
        ? verifiedAuth.account.username
        : sanitizePlayerName(opts.name, slotIndex + 1);

      const validatedInitial = validateSpacePvpPrepLoadout(
        { tankId: 'STANDARD', skinId, trailId, badgeId, titleId },
        inventory,
        {
          tankId: 'STANDARD',
          skinId: DEFAULT_SKIN_ID,
          trailId: DEFAULT_TRAIL_ID,
          badgeId: DEFAULT_BADGE_ID,
          titleId: DEFAULT_TITLE_ID,
        },
        {
          tankId: 'STANDARD',
          skinId: DEFAULT_SKIN_ID,
          trailId: DEFAULT_TRAIL_ID,
          badgeId: DEFAULT_BADGE_ID,
          titleId: DEFAULT_TITLE_ID,
        }
      ).loadout;

      this.engine.addParticipant({
        sessionId: client.sessionId,
        name: displayName,
        slotIndex,
        accountId: verifiedAuth ? verifiedAuth.account.accountId : '',
        isAuthenticated: Boolean(verifiedAuth),
        skinId: validatedInitial.skinId,
        trailId: validatedInitial.trailId,
        unlockedSkinIds: inventory.unlockedSkinIds,
        unlockedLaserTrailIds: inventory.unlockedTrailIds,
      });

      this.prepParticipantInitBySession.set(client.sessionId, {
        sessionId: client.sessionId,
        accountId: verifiedAuth ? verifiedAuth.account.accountId : '',
        isAuthenticated: Boolean(verifiedAuth),
        name: displayName,
        slotIndex,
        inventory,
        defaultLoadout: validatedInitial,
        initialLoadout: validatedInitial,
      });

      this.syncEngineToSchema();

      if (
        this.engine.ships.size === PVP_MAX_PLAYERS &&
        this.engine.phase === 'MATCHMAKING'
      ) {
        await this.lock();
        const postLockCount = this.getParticipantCount();
        if (
          !this.isRoomDisposing &&
          postLockCount === PVP_MAX_PLAYERS &&
          this.engine.phase === 'MATCHMAKING'
        ) {
          this.openPrepLobby();
        } else if (
          !this.isRoomDisposing &&
          postLockCount === 1 &&
          this.engine.phase === 'MATCHMAKING' &&
          this.hasConnectedParticipant()
        ) {
          await this.unlock();
        }
      }

      this.syncEngineToSchema();
    } finally {
      this.joiningSessionIds.delete(client.sessionId);
      this.joiningAccountBySession.delete(client.sessionId);
    }
  }

  public onDrop(client: Client, _code?: number): void {
    const ship = this.engine.ships.get(client.sessionId);
    if (!ship) {
      this.abortedJoinSessionIds.add(client.sessionId);
      return;
    }

    // Detener inmediatamente cualquier entrada residual para que el tanque nunca siga moviéndose solo
    this.engine.clearParticipantInput(client.sessionId);
    ship.connected = false;
    this.syncEngineToSchema();

    if (
      (this.engine.phase === 'IN_GAME' || this.engine.phase === 'ROUND_PAUSE') &&
      this.reconnectionGraceSeconds > 0 &&
      this.hasConnectedParticipant()
    ) {
      // Colyseus 0.18 mantiene el asiento reservado y llamará a onReconnect() o a onLeave() al expirar.
      const deferred = this.allowReconnection(
        client,
        this.reconnectionGraceSeconds
      );
      this.pendingReconnections.set(client.sessionId, deferred);
      void deferred
        .catch(() => {
          // Expiración gestionada automáticamente por onLeave()
        })
        .finally(() => {
          if (this.pendingReconnections.get(client.sessionId) === deferred) {
            this.pendingReconnections.delete(client.sessionId);
          }
        });
    } else if (!this.hasConnectedParticipant()) {
      this.rejectAllPendingReconnections();
    }
  }

  public onReconnect(client: Client): void {
    this.pendingReconnections.delete(client.sessionId);
    if (this.engine.phase === 'FINISHED') {
      if (this.finalResultPayload) {
        client.send(PVP_SERVER_MESSAGES.MATCH_RESULT, this.finalResultPayload);
      }
      return;
    }
    const ship = this.engine.ships.get(client.sessionId);
    if (!ship) return;

    ship.connected = true;
    this.engine.clearParticipantInput(client.sessionId);
    this.syncEngineToSchema();
    if (this.engine.phase === 'PREPARING') {
      this.sendPrepLobbyStateToClient(client);
    }
  }

  public async onLeave(client: Client, _code?: number): Promise<void> {
    this.abortedJoinSessionIds.add(client.sessionId);
    this.pendingReconnections.delete(client.sessionId);

    const ship = this.engine.ships.get(client.sessionId);
    if (!ship) return;

    this.engine.clearParticipantInput(client.sessionId);
    ship.connected = false;

    if (this.engine.phase === 'MATCHMAKING') {
      this.prepParticipantInitBySession.delete(client.sessionId);
      this.engine.removeParticipant(client.sessionId);
      this.state.players.delete(client.sessionId);
      return;
    }

    if (this.engine.phase === 'PREPARING') {
      this.prepLobby.cancelForDisconnect(client.sessionId);
      this.prepFinalizedMatchStarted = false;
      this.prepParticipantInitBySession.delete(client.sessionId);
      this.engine.removeParticipant(client.sessionId);
      this.state.players.delete(client.sessionId);
      this.engine.resetToMatchmaking();
      this.syncEngineToSchema();
      if (this.engine.ships.size === 1 && this.hasConnectedParticipant()) {
        this.broadcastPrepLobbyState({
          notice:
            'Tu rival abandonó durante la preparación. Volviendo a buscar oponente...',
          noticeTone: 'WARNING',
        });
        await this.unlock();
      }
      return;
    }

    if (this.engine.phase === 'COUNTDOWN') {
      this.prepLobby.cancelForDisconnect(client.sessionId, true);
      this.prepFinalizedMatchStarted = false;
      this.prepParticipantInitBySession.delete(client.sessionId);
      this.engine.removeParticipant(client.sessionId);
      this.state.players.delete(client.sessionId);
      this.engine.resetToMatchmaking();
      this.syncEngineToSchema();
      if (this.engine.ships.size === 1 && this.hasConnectedParticipant()) {
        this.broadcastPrepLobbyState({
          notice:
            'Tu rival abandonó antes de iniciar el combate. Volviendo a buscar oponente...',
          noticeTone: 'WARNING',
        });
        await this.unlock();
      }
      return;
    }

    if (
      this.engine.phase === 'IN_GAME' ||
      this.engine.phase === 'ROUND_PAUSE'
    ) {
      this.engine.markForfeitAndFinish(client.sessionId);
      this.syncEngineToSchema();
      await this.settleMatchRewardsOnce('OPPONENT_LEFT');
    }
  }

  public onDispose(): void {
    this.isRoomDisposing = true;
    this.rejectAllPendingReconnections();
    this.joiningSessionIds.clear();
    this.joiningAccountBySession.clear();
    this.abortedJoinSessionIds.clear();
    PvpArenaRoom.activeRoomsById.delete(this.roomId);
  }

  /**
   * Avanza la simulación autoritativa del servidor por `deltaMs`.
   */
  public stepSimulation(deltaMs: number): void {
    this.tickWindowCount += 1;
    const now = Date.now();
    const elapsed = now - this.tickWindowStartMs;
    if (elapsed >= 1000) {
      this.measuredServerTickHz = Math.round(
        (this.tickWindowCount * 1000) / Math.max(1, elapsed)
      );
      this.tickWindowStartMs = now;
      this.tickWindowCount = 0;
    }

    if (this.engine.phase === 'PREPARING') {
      const finalized = this.prepLobby.step(deltaMs, now);
      if (finalized) {
        this.finalizePrepAndStartMatch(finalized);
        return;
      }
      this.syncEngineToSchema();
      return;
    }

    this.engine.step(deltaMs);
    this.syncEngineToSchema();
  }

  public getEngineForServerTest(): PvpMatchEngine {
    return this.engine;
  }

  public getPrepLobbyForServerTest(): CompetitivePrepLobbyController<
    SpacePvpPrepLoadout,
    SpacePvpPrepInventory,
    SpacePvpPrepUpdateMessage
  > {
    return this.prepLobby;
  }

  public fastForwardClockForServerTest(
    advanceMs: number
  ): Promise<PvpMatchResultPayload | null> {
    if (this.engine.phase === 'PREPARING' && advanceMs > 0) {
      const prepStep = Math.min(
        advanceMs,
        this.prepLobby.getRemainingMs() + 50
      );
      this.stepSimulation(prepStep);
      advanceMs = Math.max(0, advanceMs - prepStep);
    }
    if (this.engine.phase === 'COUNTDOWN' && advanceMs > 0) {
      const countdownStep = Math.min(
        advanceMs,
        this.engine.countdownRemainingMs + 50
      );
      this.stepSimulation(countdownStep);
      advanceMs = Math.max(0, advanceMs - countdownStep);
    }
    if (this.engine.phase === 'IN_GAME' && advanceMs > 0) {
      const nextRemaining = Math.max(0, this.engine.remainingTimeMs - advanceMs);
      this.engine.remainingTimeMs = Math.ceil(nextRemaining);
      if (nextRemaining <= 0) {
        this.engine.forceExpireTimerForTest();
        this.syncEngineToSchema();
        return this.settleMatchRewardsOnce('TIME_EXPIRED');
      }
      this.syncEngineToSchema();
    }
    return Promise.resolve(this.finalResultPayload);
  }

  private openPrepLobby(): void {
    const entries = Array.from(this.prepParticipantInitBySession.values()).sort(
      (a, b) => a.slotIndex - b.slotIndex
    );
    if (entries.length !== PVP_MAX_PLAYERS) {
      return;
    }
    this.prepFinalizedMatchStarted = false;
    this.engine.phase = 'PREPARING';
    this.prepLobby.open(entries);
    this.syncEngineToSchema();
    this.broadcastPrepLobbyState();
    // Reenvío de cortesía tras completar el handshake onJoin del 2.º cliente
    this.clock.setTimeout(() => {
      if (
        !this.isRoomDisposing &&
        this.engine.phase === 'PREPARING' &&
        this.prepLobby.getStatus() === 'OPEN'
      ) {
        this.broadcastPrepLobbyState();
      }
    }, 90);
  }

  private finalizePrepAndStartMatch(
    finalized: PrepLobbyFinalizeResult<SpacePvpPrepLoadout>
  ): void {
    // Protección estricta anti-duplicado: el combate solo puede iniciarse una única vez.
    if (this.prepFinalizedMatchStarted) {
      return;
    }
    this.prepFinalizedMatchStarted = true;

    finalized.snapshots.forEach((loadout, sid) => {
      const init = this.prepParticipantInitBySession.get(sid);
      if (init) {
        this.engine.applyValidatedPrepLoadout(sid, {
          tankId: loadout.tankId,
          skinId: loadout.skinId,
          trailId: loadout.trailId,
          unlockedSkinIds: init.inventory.unlockedSkinIds,
          unlockedLaserTrailIds: init.inventory.unlockedTrailIds,
        });
      }
    });

    this.broadcastPrepLobbyState({
      lockedReason: finalized.reason,
    });
    this.engine.startCountdown(false);
    this.syncEngineToSchema();
  }

  private buildPrepLobbySnapshotForClient(
    recipientSessionId: string,
    opts?: {
      readonly lockedReason?: 'ALL_READY' | 'TIMEOUT';
      readonly notice?: string;
      readonly noticeTone?: 'INFO' | 'WARNING' | 'ERROR';
    }
  ): SpacePvpPrepLobbySnapshot {
    const participants = this.prepLobby.getParticipants();
    const players: SpacePvpPrepPlayerSlot[] = participants.map((p) => ({
      sessionId: p.sessionId,
      accountId: p.accountId,
      isAuthenticated: p.isAuthenticated,
      name: p.name,
      slotIndex: p.slotIndex,
      connected: p.connected,
      ready: p.ready,
      loadout: p.loadout,
      stats: computeSpacePvpPrepStats(p.loadout, p.inventory),
    }));
    const localInit = this.prepParticipantInitBySession.get(recipientSessionId);
    const finalizedRes = this.prepLobby.getFinalizedResult();
    return {
      status: this.prepLobby.getStatus(),
      durationMs: this.prepLobby.durationMs,
      remainingMs: Math.max(0, Math.ceil(this.prepLobby.getRemainingMs())),
      revision: this.prepLobby.getRevision(),
      lockedReason: opts?.lockedReason ?? finalizedRes?.reason,
      notice: opts?.notice,
      noticeTone: opts?.noticeTone,
      players,
      localInventory: localInit?.inventory,
    };
  }

  private sendPrepLobbyStateToClient(
    client: Client,
    opts?: {
      readonly lockedReason?: 'ALL_READY' | 'TIMEOUT';
      readonly notice?: string;
      readonly noticeTone?: 'INFO' | 'WARNING' | 'ERROR';
    }
  ): void {
    const snapshot = this.buildPrepLobbySnapshotForClient(
      client.sessionId,
      opts
    );
    client.send(PVP_SERVER_MESSAGES.PREP_LOBBY_STATE, snapshot);
  }

  private broadcastPrepLobbyState(opts?: {
    readonly lockedReason?: 'ALL_READY' | 'TIMEOUT';
    readonly targetSessionIdForNotice?: string;
    readonly notice?: string;
    readonly noticeTone?: 'INFO' | 'WARNING' | 'ERROR';
  }): void {
    for (const client of this.clients) {
      const includeNotice =
        !opts?.targetSessionIdForNotice ||
        opts.targetSessionIdForNotice === client.sessionId;
      this.sendPrepLobbyStateToClient(client, {
        lockedReason: opts?.lockedReason,
        notice: includeNotice ? opts?.notice : undefined,
        noticeTone: includeNotice ? opts?.noticeTone : undefined,
      });
    }
  }

  public getFinalResultPayload(): PvpMatchResultPayload | null {
    return this.finalResultPayload;
  }

  public settleMatchRewardsOnce(
    reason: 'TIME_EXPIRED' | 'TARGET_KILLS_REACHED' | 'OPPONENT_LEFT'
  ): Promise<PvpMatchResultPayload> {
    if (this.settlementPromise) {
      return this.settlementPromise;
    }

    this.engine.phase = 'FINISHED';
    this.engine.projectiles.clear();
    this.rejectAllPendingReconnections();
    void this.lock().catch(() => {});
    this.syncEngineToSchema();

    this.settlementPromise = this.executeSettlement(reason);
    return this.settlementPromise;
  }

  private async executeSettlement(
    reason: 'TIME_EXPIRED' | 'TARGET_KILLS_REACHED' | 'OPPONENT_LEFT'
  ): Promise<PvpMatchResultPayload> {
    const participants = Array.from(this.engine.ships.values()).sort(
      (a, b) => a.slotIndex - b.slotIndex
    );

    const playerA = participants[0];
    const playerB = participants[1];

    const resolved =
      playerA && playerB
        ? resolvePvpRewardsForPair(
            {
              sessionId: playerA.sessionId,
              kills: playerA.kills,
              forfeited:
                this.engine.inputs.get(playerA.sessionId)?.forfeited === true,
            },
            {
              sessionId: playerB.sessionId,
              kills: playerB.kills,
              forfeited:
                this.engine.inputs.get(playerB.sessionId)?.forfeited === true,
            }
          )
        : {
            outcomeType: 'DRAW' as const,
            winnerSessionId: '',
            bySessionId: {},
          };

    this.state.outcomeType = resolved.outcomeType;
    this.state.winnerSessionId = resolved.winnerSessionId;

    const results: PvpPlayerMatchResult[] = [];
    for (const p of participants) {
      const grant = resolved.bySessionId[p.sessionId] ?? {
        outcome: 'DRAW' as const,
        victoryPoints: 0,
        estelas: 20,
      };

      let persistedToAccount = false;
      let totalEstelas: number | null = null;
      let totalVictoryPoints: number | null = null;

      if (p.isAuthenticated && p.accountId) {
        try {
          const settled = await this.authService.recordPvpMatchRewardOnce(
            p.accountId,
            this.state.matchId,
            {
              outcome: grant.outcome,
              kills: p.kills,
              deaths: p.deaths,
            }
          );
          persistedToAccount = true;
          totalEstelas = settled.totalEstelas;
          totalVictoryPoints = settled.totalVictoryPoints;
        } catch (err) {
          console.error(
            `[PvP 1v1] Error persistiendo recompensa de cuenta ${p.accountId} en ${this.state.matchId}:`,
            err instanceof Error ? err.message : String(err)
          );
        }
      }

      results.push({
        sessionId: p.sessionId,
        accountId: p.accountId,
        isAuthenticated: p.isAuthenticated,
        name: p.name,
        slotIndex: p.slotIndex,
        kills: p.kills,
        deaths: p.deaths,
        outcome: grant.outcome,
        estelasEarned: grant.estelas,
        victoryPointsEarned: grant.victoryPoints,
        persistedToAccount,
        totalEstelas,
        totalVictoryPoints,
      });
    }

    this.state.rewardsSettled = true;

    const payload: PvpMatchResultPayload = {
      matchId: this.state.matchId,
      outcomeType: resolved.outcomeType,
      winnerSessionId: resolved.winnerSessionId,
      reason,
      durationMs: PVP_MATCH_DURATION_MS,
      finishedAtMs: Date.now(),
      players: results,
    };

    this.finalResultPayload = payload;
    this.broadcast(PVP_SERVER_MESSAGES.MATCH_RESULT, payload);
    return payload;
  }

  private syncEngineToSchema(): void {
    const st = this.state;
    if (st.phase !== this.engine.phase) st.phase = this.engine.phase;
    if (st.roundNumber !== this.engine.roundNumber) {
      st.roundNumber = this.engine.roundNumber;
    }

    // Cuantizar temporizador global (100 ms > 10 s, exacto <= 10 s) para evitar
    // ensuciar la raíz del esquema en cada tick de 33 ms innecesariamente.
    const rawRem = Math.max(0, Math.ceil(this.engine.remainingTimeMs));
    const quantRem =
      rawRem > 10_000 ? Math.ceil(rawRem / 100) * 100 : rawRem;
    if (st.remainingTimeMs !== quantRem) st.remainingTimeMs = quantRem;

    const rawPrep =
      this.engine.phase === 'PREPARING'
        ? Math.max(0, Math.ceil(this.prepLobby.getRemainingMs()))
        : 0;
    const quantPrep = rawPrep > 0 ? Math.ceil(rawPrep / 50) * 50 : 0;
    if (st.prepRemainingMs !== quantPrep) st.prepRemainingMs = quantPrep;

    const rawCd = Math.max(0, Math.ceil(this.engine.countdownRemainingMs));
    const quantCd = rawCd > 0 ? Math.ceil(rawCd / 50) * 50 : 0;
    if (st.countdownRemainingMs !== quantCd) st.countdownRemainingMs = quantCd;

    const rawPause = Math.max(0, Math.ceil(this.engine.pauseRemainingMs));
    const quantPause = rawPause > 0 ? Math.ceil(rawPause / 50) * 50 : 0;
    if (st.pauseRemainingMs !== quantPause) st.pauseRemainingMs = quantPause;

    if (st.lastEliminatedSessionId !== this.engine.lastEliminatedSessionId) {
      st.lastEliminatedSessionId = this.engine.lastEliminatedSessionId;
    }
    if (st.lastKillerSessionId !== this.engine.lastKillerSessionId) {
      st.lastKillerSessionId = this.engine.lastKillerSessionId;
    }

    // Sincronizar jugadores con cuantización y asignación solo si cambió (delta mínimo)
    const seenPlayers = this.seenPlayersScratch;
    seenPlayers.clear();
    this.engine.ships.forEach((ship, sid) => {
      seenPlayers.add(sid);
      let schemaPlayer = st.players.get(sid);
      if (!schemaPlayer) {
        schemaPlayer = new PvpPlayerSchema();
        schemaPlayer.sessionId = sid;
        st.players.set(sid, schemaPlayer);
      }

      if (schemaPlayer.accountId !== ship.accountId) {
        schemaPlayer.accountId = ship.accountId;
      }
      if (schemaPlayer.isAuthenticated !== ship.isAuthenticated) {
        schemaPlayer.isAuthenticated = ship.isAuthenticated;
      }
      if (schemaPlayer.name !== ship.name) schemaPlayer.name = ship.name;
      if (schemaPlayer.slotIndex !== ship.slotIndex) {
        schemaPlayer.slotIndex = ship.slotIndex;
      }
      if (schemaPlayer.connected !== ship.connected) {
        schemaPlayer.connected = ship.connected;
      }

      const qx = quantize1(ship.x);
      const qy = quantize1(ship.y);
      const qvx = quantizeHalf(ship.vx);
      const qvy = quantizeHalf(ship.vy);
      const qHull = quantizeAngle3(ship.hullRotation);
      const qAim = quantizeAngle3(ship.aimAngle);
      if (schemaPlayer.x !== qx) schemaPlayer.x = qx;
      if (schemaPlayer.y !== qy) schemaPlayer.y = qy;
      if (schemaPlayer.vx !== qvx) schemaPlayer.vx = qvx;
      if (schemaPlayer.vy !== qvy) schemaPlayer.vy = qvy;
      if (schemaPlayer.hullRotation !== qHull) schemaPlayer.hullRotation = qHull;
      if (schemaPlayer.aimAngle !== qAim) schemaPlayer.aimAngle = qAim;

      const hp = Math.max(0, Math.round(ship.hp));
      const maxHp = Math.max(1, Math.round(ship.maxHp));
      const shield = Math.max(0, Math.round(ship.shield));
      const maxShield = Math.max(0, Math.round(ship.maxShield));
      if (schemaPlayer.hp !== hp) schemaPlayer.hp = hp;
      if (schemaPlayer.maxHp !== maxHp) schemaPlayer.maxHp = maxHp;
      if (schemaPlayer.shield !== shield) schemaPlayer.shield = shield;
      if (schemaPlayer.maxShield !== maxShield) schemaPlayer.maxShield = maxShield;
      if (schemaPlayer.alive !== ship.alive) schemaPlayer.alive = ship.alive;
      if (schemaPlayer.inSafeZone !== ship.inSafeZone) {
        schemaPlayer.inSafeZone = ship.inSafeZone;
      }

      const quantizeCooldown50 = (ms: number): number =>
        ms <= 0 ? 0 : Math.ceil(ms / 50) * 50;
      const respMs = quantizeCooldown50(ship.respawnRemainingMs);
      const spawnShMs = quantizeCooldown50(ship.spawnShieldRemainingMs);
      const dashCdMs = quantizeCooldown50(ship.dashCooldownRemainingMs);
      const dashBurstMs = Math.max(0, Math.ceil(ship.dashBurstRemainingMs));
      const laserCdMs = quantizeCooldown50(ship.laserCooldownRemainingMs);
      const laserActMs = Math.max(0, Math.ceil(ship.laserActiveRemainingMs));
      const parryMs = Math.max(0, Math.ceil(ship.parryWindowRemainingMs));
      const qLaserAim = quantizeAngle3(ship.laserAimAngle);
      const abActMs = Math.max(0, Math.ceil(ship.abilityActiveRemainingMs));
      const abCdMs = quantizeCooldown50(ship.abilityCooldownRemainingMs);
      const abShHp = Math.max(0, Math.round(ship.abilityShieldHp));
      const abShMax = Math.max(0, Math.round(ship.abilityShieldMaxHp));

      if (schemaPlayer.respawnRemainingMs !== respMs) {
        schemaPlayer.respawnRemainingMs = respMs;
      }
      if (schemaPlayer.spawnShieldRemainingMs !== spawnShMs) {
        schemaPlayer.spawnShieldRemainingMs = spawnShMs;
      }
      if (schemaPlayer.dashCooldownRemainingMs !== dashCdMs) {
        schemaPlayer.dashCooldownRemainingMs = dashCdMs;
      }
      if (schemaPlayer.dashBurstRemainingMs !== dashBurstMs) {
        schemaPlayer.dashBurstRemainingMs = dashBurstMs;
      }
      if (schemaPlayer.laserCooldownRemainingMs !== laserCdMs) {
        schemaPlayer.laserCooldownRemainingMs = laserCdMs;
      }
      if (schemaPlayer.laserActiveRemainingMs !== laserActMs) {
        schemaPlayer.laserActiveRemainingMs = laserActMs;
      }
      if (schemaPlayer.parryWindowRemainingMs !== parryMs) {
        schemaPlayer.parryWindowRemainingMs = parryMs;
      }
      if (schemaPlayer.laserAimAngle !== qLaserAim) {
        schemaPlayer.laserAimAngle = qLaserAim;
      }
      if (schemaPlayer.abilityKind !== ship.abilityKind) {
        schemaPlayer.abilityKind = ship.abilityKind;
      }
      if (schemaPlayer.abilityActiveRemainingMs !== abActMs) {
        schemaPlayer.abilityActiveRemainingMs = abActMs;
      }
      if (schemaPlayer.abilityCooldownRemainingMs !== abCdMs) {
        schemaPlayer.abilityCooldownRemainingMs = abCdMs;
      }
      if (schemaPlayer.abilityShieldHp !== abShHp) {
        schemaPlayer.abilityShieldHp = abShHp;
      }
      if (schemaPlayer.abilityShieldMaxHp !== abShMax) {
        schemaPlayer.abilityShieldMaxHp = abShMax;
      }
      if (schemaPlayer.kills !== ship.kills) schemaPlayer.kills = ship.kills;
      if (schemaPlayer.deaths !== ship.deaths) schemaPlayer.deaths = ship.deaths;
      if (schemaPlayer.parriesCount !== ship.parriesCount) {
        schemaPlayer.parriesCount = ship.parriesCount;
      }
      if (schemaPlayer.lastProcessedInputSeq !== ship.lastProcessedInputSeq) {
        schemaPlayer.lastProcessedInputSeq = ship.lastProcessedInputSeq;
      }
      if (schemaPlayer.credits !== ship.credits) {
        schemaPlayer.credits = ship.credits;
      }
      if (schemaPlayer.activeTankId !== ship.activeTankId) {
        schemaPlayer.activeTankId = ship.activeTankId;
      }
      if (schemaPlayer.pendingTankId !== ship.pendingTankId) {
        schemaPlayer.pendingTankId = ship.pendingTankId;
      }

      const cachedCsv = this.ownedTanksCsvCache.get(sid);
      if (!cachedCsv || cachedCsv.size !== ship.ownedTanks.size) {
        const csv = Array.from(ship.ownedTanks).join(',');
        this.ownedTanksCsvCache.set(sid, { size: ship.ownedTanks.size, csv });
        schemaPlayer.ownedTanksCsv = csv;
      } else if (schemaPlayer.ownedTanksCsv !== cachedCsv.csv) {
        schemaPlayer.ownedTanksCsv = cachedCsv.csv;
      }

      if (schemaPlayer.selectedAmmo !== ship.selectedAmmo) {
        schemaPlayer.selectedAmmo = ship.selectedAmmo;
      }
      if (schemaPlayer.ammoRicochet !== ship.ammoReserves.RICOCHET) {
        schemaPlayer.ammoRicochet = ship.ammoReserves.RICOCHET;
      }
      if (schemaPlayer.ammoArea !== ship.ammoReserves.AREA) {
        schemaPlayer.ammoArea = ship.ammoReserves.AREA;
      }
      if (schemaPlayer.ammoSticky !== ship.ammoReserves.STICKY) {
        schemaPlayer.ammoSticky = ship.ammoReserves.STICKY;
      }
      if (schemaPlayer.upgHull !== ship.pendingUpgrades.hull) {
        schemaPlayer.upgHull = ship.pendingUpgrades.hull;
      }
      if (schemaPlayer.upgMobility !== ship.pendingUpgrades.mobility) {
        schemaPlayer.upgMobility = ship.pendingUpgrades.mobility;
      }
      if (schemaPlayer.upgDamage !== ship.pendingUpgrades.damage) {
        schemaPlayer.upgDamage = ship.pendingUpgrades.damage;
      }
      if (schemaPlayer.upgFireRate !== ship.pendingUpgrades.fireRate) {
        schemaPlayer.upgFireRate = ship.pendingUpgrades.fireRate;
      }
      if (schemaPlayer.upgShield !== ship.pendingUpgrades.shield) {
        schemaPlayer.upgShield = ship.pendingUpgrades.shield;
      }
      if (schemaPlayer.upgParry !== ship.pendingUpgrades.parry) {
        schemaPlayer.upgParry = ship.pendingUpgrades.parry;
      }
      if (schemaPlayer.upgLaser !== ship.pendingUpgrades.laser) {
        schemaPlayer.upgLaser = ship.pendingUpgrades.laser;
      }
      if (schemaPlayer.upgCooldown !== ship.pendingUpgrades.cooldown) {
        schemaPlayer.upgCooldown = ship.pendingUpgrades.cooldown;
      }
      if (schemaPlayer.upgShieldEff !== ship.pendingUpgrades.shieldEff) {
        schemaPlayer.upgShieldEff = ship.pendingUpgrades.shieldEff;
      }
      if (schemaPlayer.skinId !== ship.cosmeticLoadout.skinId) {
        schemaPlayer.skinId = ship.cosmeticLoadout.skinId;
      }
      if (schemaPlayer.trailId !== ship.cosmeticLoadout.trailId) {
        schemaPlayer.trailId = ship.cosmeticLoadout.trailId;
      }
      if (schemaPlayer.pauseReady !== ship.pauseReady) {
        schemaPlayer.pauseReady = ship.pauseReady;
      }
    });

    st.players.forEach((_p, sid) => {
      if (!seenPlayers.has(sid)) {
        st.players.delete(sid);
        this.ownedTanksCsvCache.delete(sid);
      }
    });

    // Sincronizar proyectiles con cuantización ligera (delta compactado)
    const seenProjectiles = this.seenProjectilesScratch;
    seenProjectiles.clear();
    this.engine.projectiles.forEach((proj, pid) => {
      seenProjectiles.add(pid);
      let schemaProj = st.projectiles.get(pid);
      if (!schemaProj) {
        schemaProj = new PvpProjectileSchema();
        schemaProj.id = pid;
        schemaProj.ownerSessionId = proj.ownerSessionId;
        schemaProj.ammoType = proj.ammoType;
        schemaProj.radius = proj.radius;
        schemaProj.slotIndex = proj.slotIndex;
        schemaProj.isDevastator = proj.isDevastator;
        st.projectiles.set(pid, schemaProj);
      }
      if (schemaProj.ownerSessionId !== proj.ownerSessionId) {
        schemaProj.ownerSessionId = proj.ownerSessionId;
      }
      if (schemaProj.slotIndex !== proj.slotIndex) {
        schemaProj.slotIndex = proj.slotIndex;
      }
      const px = quantize1(proj.x);
      const py = quantize1(proj.y);
      const pvx = quantizeHalf(proj.vx);
      const pvy = quantizeHalf(proj.vy);
      if (schemaProj.x !== px) schemaProj.x = px;
      if (schemaProj.y !== py) schemaProj.y = py;
      if (schemaProj.vx !== pvx) schemaProj.vx = pvx;
      if (schemaProj.vy !== pvy) schemaProj.vy = pvy;
      if (schemaProj.deflected !== proj.deflected) {
        schemaProj.deflected = proj.deflected;
      }
      if (schemaProj.stuck !== proj.stuck) schemaProj.stuck = proj.stuck;
      if (schemaProj.stuckToSessionId !== proj.stuckToSessionId) {
        schemaProj.stuckToSessionId = proj.stuckToSessionId;
      }
      const stickyMs = Math.max(0, Math.ceil(proj.stickyTimerMs));
      if (schemaProj.stickyTimerMs !== stickyMs) {
        schemaProj.stickyTimerMs = stickyMs;
      }
    });

    st.projectiles.forEach((_p, pid) => {
      if (!seenProjectiles.has(pid)) {
        st.projectiles.delete(pid);
      }
    });

    // Sincronizar meteoritos destructibles con cuantización para reducir tamaño del patch
    const seenMeteorites = this.seenMeteoritesScratch;
    seenMeteorites.clear();
    this.engine.meteorites.forEach((meteor, mid) => {
      seenMeteorites.add(mid);
      let schemaMeteor = st.meteorites.get(mid);
      if (!schemaMeteor) {
        schemaMeteor = new PvpMeteoriteSchema();
        schemaMeteor.id = mid;
        schemaMeteor.variantKey = meteor.variantKey;
        schemaMeteor.tier = meteor.tier;
        schemaMeteor.color = meteor.color;
        schemaMeteor.radius = meteor.radius;
        schemaMeteor.maxHp = Math.max(1, Math.round(meteor.maxHp));
        st.meteorites.set(mid, schemaMeteor);
      }
      const mx = quantize1(meteor.x);
      const my = quantize1(meteor.y);
      const mRot = quantizeAngle2(meteor.rotation);
      const mHp = Math.max(0, Math.round(meteor.hp));
      if (schemaMeteor.x !== mx) schemaMeteor.x = mx;
      if (schemaMeteor.y !== my) schemaMeteor.y = my;
      if (schemaMeteor.rotation !== mRot) schemaMeteor.rotation = mRot;
      if (schemaMeteor.hp !== mHp) schemaMeteor.hp = mHp;
    });

    st.meteorites.forEach((_m, mid) => {
      if (!seenMeteorites.has(mid)) {
        st.meteorites.delete(mid);
      }
    });
  }

  private broadcastCombatEvent(event: PvpCombatEventPayload): void {
    this.broadcast(PVP_SERVER_MESSAGES.COMBAT_EVENT, event);
  }
}
