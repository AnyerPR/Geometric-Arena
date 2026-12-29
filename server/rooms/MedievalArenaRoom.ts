import { randomBytes } from 'node:crypto';
import { Room, type Client } from 'colyseus';
import {
  DEFAULT_MEDIEVAL_WEAPON_ID,
  MEDIEVAL_ARENA_HEIGHT,
  MEDIEVAL_ARENA_WIDTH,
  MEDIEVAL_CLIENT_MESSAGES,
  MEDIEVAL_FIXED_TICK_MS,
  MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL,
  MEDIEVAL_MATCH_DURATION_MS,
  MEDIEVAL_MAX_PLAYERS,
  MEDIEVAL_NETWORK_CONFIG,
  MEDIEVAL_PATCH_RATE_MS,
  MEDIEVAL_PREMATCH_COUNTDOWN_MS,
  MEDIEVAL_PREP_LOBBY_DURATION_MS,
  MEDIEVAL_SERVER_MESSAGES,
  MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL,
  MEDIEVAL_TARGET_KILLS,
  MEDIEVAL_WEAPONS_CATALOG,
  calculateMedievalMatchGoldReward,
  computeMedievalMatchXpReward,
  computeMedievalWeaponXpReward,
  createInitialGladiatorProfile,
  getWeaponMasteryEntry,
  isValidGladiatorColorId,
  normalizeGladiatorProfile,
  sanitizeGladiatorName,
  type GladiatorColorId,
  type MedievalAttackHintMessage,
  type MedievalAttackKind,
  type MedievalBowChargeAction,
  type MedievalClientInputMessage,
  type MedievalCombatEventPayload,
  type MedievalMatchResultPayload,
  type MedievalPlayerMatchResult,
  type MedievalPongMessage,
  type MedievalWeaponId,
} from '../../shared/config/MedievalArenaConfig';
import {
  CompetitivePrepLobbyController,
  type PrepLobbyFinalizeResult,
  type PrepLobbyParticipantInit,
} from '../../shared/lobby/CompetitivePrepLobby';
import {
  computeMedievalPrepStats,
  validateMedievalPrepLoadout,
  type MedievalPrepInventory,
  type MedievalPrepLoadout,
  type MedievalPrepLobbySnapshot,
  type MedievalPrepPlayerSlot,
  type MedievalPrepUpdateMessage,
} from '../../shared/lobby/PrepLobbyLoadouts';
import { clamp } from '../../shared/math/GeometryMath';
import { normalizeAngleRad } from '../../shared/math/PlayerPhysicsMath';
import {
  MedievalMatchEngine,
  resolveMedievalOutcomesForPair,
} from '../../shared/medieval/MedievalMatchEngine';
import {
  AuthServiceError,
  getSharedAccountAuthService,
  type AccountAuthService,
  type VerifiedSessionContext,
} from '../auth/AccountAuthService';
import { SlidingWindowRateLimiter } from '../validation/MessageValidator';
import {
  MedievalGladiatorSchema,
  MedievalProjectileSchema,
  MedievalRoomState,
} from '../schema/MedievalRoomState';

function generateMedievalMatchId(): string {
  return `med_${Date.now().toString(36)}_${randomBytes(6).toString('hex')}`;
}

function isMedievalAttackKind(value: unknown): value is MedievalAttackKind {
  return value === 'NORMAL' || value === 'HEAVY' || value === 'SPECIAL';
}

function isMedievalBowChargeAction(
  value: unknown
): value is MedievalBowChargeAction {
  return value === 'START' || value === 'RELEASE' || value === 'CANCEL';
}

function parseMedievalInput(raw: unknown): MedievalClientInputMessage | null {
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
      : Number.NaN;
  const blocking = obj.blocking === true;
  const attacking = obj.attacking === true;
  const chargingBow = obj.chargingBow === true;
  const attackKind: MedievalAttackKind = isMedievalAttackKind(obj.attackKind)
    ? obj.attackKind
    : 'NORMAL';
  const dodge = obj.dodge === true;
  return {
    seq,
    moveX,
    moveY,
    aimAngle,
    blocking,
    attacking,
    chargingBow,
    attackKind,
    dodge,
  };
}

function parseAttackHint(raw: unknown): MedievalAttackHintMessage | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const seq =
    typeof obj.seq === 'number' && Number.isFinite(obj.seq)
      ? Math.max(0, Math.floor(obj.seq))
      : undefined;
  const aimAngle =
    typeof obj.aimAngle === 'number' && Number.isFinite(obj.aimAngle)
      ? normalizeAngleRad(obj.aimAngle)
      : undefined;
  const kind: MedievalAttackKind | undefined = isMedievalAttackKind(obj.kind)
    ? obj.kind
    : undefined;
  const chargeAction: MedievalBowChargeAction | undefined =
    isMedievalBowChargeAction(obj.chargeAction) ? obj.chargeAction : undefined;
  if (
    seq === undefined &&
    aimAngle === undefined &&
    kind === undefined &&
    chargeAction === undefined
  ) {
    return undefined;
  }
  // NUNCA aceptar porcentajes ni tiempos de carga enviados por el cliente
  return { seq, aimAngle, kind, chargeAction };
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

/**
 * Sala autoritativa ONLINE PVP: ARENA MEDIEVAL (`medieval_arena_pvp`).
 *
 * Totalmente aislada de `PvpArenaRoom` (tanques espaciales):
 *  - Carga el perfil de Gladiador exclusivamente desde el servidor (`AccountAuthService`).
 *    Nunca confía en armas, nivel ni atributos enviados por el cliente.
 *  - Valida movimiento, alcance de arma, bloqueo con escudo, enfriamiento mínimo y
 *    detección de impacto único por `attackId` en el motor `MedievalMatchEngine`.
 *  - Liquida recompensas idempotentes (Estelas + XP de Gladiador + subida de nivel + +1 punto).
 */
export class MedievalArenaRoom extends Room<{ state: MedievalRoomState }> {
  private static readonly activeRoomsById = new Map<string, MedievalArenaRoom>();

  public static getActiveRoomById(roomId: string): MedievalArenaRoom | undefined {
    return MedievalArenaRoom.activeRoomsById.get(roomId);
  }

  private readonly authService: AccountAuthService = getSharedAccountAuthService();
  private readonly inputRateLimiter = new SlidingWindowRateLimiter(95, 1000);
  private readonly actionRateLimiter = new SlidingWindowRateLimiter(30, 1000);
  private readonly pingRateLimiter = new SlidingWindowRateLimiter(6, 1000);

  private engine!: MedievalMatchEngine;
  private readonly prepLobby = new CompetitivePrepLobbyController<
    MedievalPrepLoadout,
    MedievalPrepInventory,
    MedievalPrepUpdateMessage
  >({
    mode: 'MEDIEVAL_ARENA',
    durationMs: MEDIEVAL_PREP_LOBBY_DURATION_MS,
    validator: validateMedievalPrepLoadout,
  });
  private readonly prepParticipantInitBySession = new Map<
    string,
    PrepLobbyParticipantInit<MedievalPrepLoadout, MedievalPrepInventory>
  >();
  private prepFinalizedMatchStarted = false;
  private settlementPromise: Promise<MedievalMatchResultPayload> | null = null;
  private finalResultPayload: MedievalMatchResultPayload | null = null;
  private simulationAccumulatorMs = 0;
  private reconnectionGraceSeconds: number =
    MEDIEVAL_NETWORK_CONFIG.reconnectionGraceSeconds;
  private tickWindowStartMs = Date.now();
  private tickWindowCount = 0;
  private measuredServerTickHz = 30;
  private readonly seenPlayersScratch = new Set<string>();
  private readonly seenProjectilesScratch = new Set<string>();
  private readonly joiningSessionIds = new Set<string>();
  private readonly joiningAccountBySession = new Map<string, string>();
  private readonly abortedJoinSessionIds = new Set<string>();
  private readonly pendingReconnections = new Map<
    string,
    ReturnType<Room['allowReconnection']>
  >();
  private isRoomDisposing = false;

  public async onCreate(rawOptions?: unknown): Promise<void> {
    this.maxClients = MEDIEVAL_MAX_PLAYERS;
    this.autoDispose = true;
    this.patchRate = MEDIEVAL_PATCH_RATE_MS;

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

    const matchId = generateMedievalMatchId();
    this.engine = new MedievalMatchEngine(matchId, {
      inputTimeoutMs: MEDIEVAL_NETWORK_CONFIG.inputWatchdogTimeoutMs,
      onCombatEvent: (evt) => this.broadcastCombatEvent(evt),
      onMatchEnd: (reason) => {
        void this.settleMatchRewardsOnce(reason);
      },
    });

    const state = new MedievalRoomState();
    state.matchId = matchId;
    state.phase = 'MATCHMAKING';
    state.maxPlayers = MEDIEVAL_MAX_PLAYERS;
    state.targetKills = MEDIEVAL_TARGET_KILLS;
    state.worldWidth = MEDIEVAL_ARENA_WIDTH;
    state.worldHeight = MEDIEVAL_ARENA_HEIGHT;
    state.matchDurationMs = MEDIEVAL_MATCH_DURATION_MS;
    state.remainingTimeMs = MEDIEVAL_MATCH_DURATION_MS;
    state.prepRemainingMs = 0;
    state.countdownRemainingMs = MEDIEVAL_PREMATCH_COUNTDOWN_MS;
    state.outcomeType = 'NONE';
    state.winnerSessionId = '';
    state.rewardsSettled = false;

    this.setState(state);
    MedievalArenaRoom.activeRoomsById.set(this.roomId, this);

    this.onMessage(MEDIEVAL_CLIENT_MESSAGES.INPUT, (client, rawMessage) => {
      if (
        this.engine.phase === 'MATCHMAKING' ||
        this.engine.phase === 'PREPARING' ||
        this.engine.phase === 'FINISHED'
      ) {
        return;
      }
      const parsed = parseMedievalInput(rawMessage);
      if (!parsed) return;
      const isStopPacket =
        Math.abs(parsed.moveX) < 0.05 &&
        Math.abs(parsed.moveY) < 0.05 &&
        !parsed.attacking &&
        !parsed.blocking &&
        !parsed.chargingBow &&
        !parsed.dodge;
      if (!isStopPacket && !this.inputRateLimiter.allow(client.sessionId)) {
        return;
      }
      this.engine.setParticipantInput(client.sessionId, parsed);
    });

    this.onMessage(MEDIEVAL_CLIENT_MESSAGES.ATTACK, (client, rawMessage) => {
      if (this.engine.phase !== 'IN_GAME') return;
      if (!this.actionRateLimiter.allow(client.sessionId)) return;
      this.engine.requestAttack(client.sessionId, parseAttackHint(rawMessage));
      this.syncEngineToSchema();
    });

    this.onMessage(MEDIEVAL_CLIENT_MESSAGES.DODGE, (client, rawMessage) => {
      if (this.engine.phase !== 'IN_GAME') return;
      if (!this.actionRateLimiter.allow(client.sessionId)) return;
      const obj =
        rawMessage && typeof rawMessage === 'object' && !Array.isArray(rawMessage)
          ? (rawMessage as Record<string, unknown>)
          : undefined;
      const dirX =
        obj && typeof obj.dirX === 'number' && Number.isFinite(obj.dirX)
          ? clamp(obj.dirX, -1, 1)
          : undefined;
      const dirY =
        obj && typeof obj.dirY === 'number' && Number.isFinite(obj.dirY)
          ? clamp(obj.dirY, -1, 1)
          : undefined;
      this.engine.requestDodge(client.sessionId, dirX, dirY);
      this.syncEngineToSchema();
    });

    this.onMessage(MEDIEVAL_CLIENT_MESSAGES.PREP_UPDATE, (client, rawMessage) => {
      if (!this.actionRateLimiter.allow(client.sessionId)) return;
      if (
        this.engine.phase !== 'PREPARING' ||
        this.prepLobby.isLockedOrFinalized()
      ) {
        this.sendPrepLobbyStateToClient(client, {
          notice:
            'La preparación ya finalizó; no se puede cambiar de arma o habilidades en combate.',
          noticeTone: 'WARNING',
        });
        return;
      }

      const patch: MedievalPrepUpdateMessage =
        rawMessage && typeof rawMessage === 'object' && !Array.isArray(rawMessage)
          ? (rawMessage as MedievalPrepUpdateMessage)
          : {};

      const result = this.prepLobby.updateLoadout(client.sessionId, patch);
      if (result.loadout) {
        this.engine.applyValidatedPrepLoadout(client.sessionId, {
          weaponId: result.loadout.weaponId,
          weaponLevel: result.loadout.weaponLevel,
          colorId: result.loadout.colorId,
          enableHeavyAttack: result.loadout.enableHeavyAttack,
          enableSpecialSkill: result.loadout.enableSpecialSkill,
        });
      }
      this.syncEngineToSchema();
      this.broadcastPrepLobbyState({
        targetSessionIdForNotice: client.sessionId,
        notice: result.ok ? undefined : result.notice,
        noticeTone: result.ok ? 'INFO' : 'WARNING',
      });
    });

    this.onMessage(MEDIEVAL_CLIENT_MESSAGES.PREP_READY, (client, rawMessage) => {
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

    this.onMessage(MEDIEVAL_CLIENT_MESSAGES.PREP_SYNC, (client) => {
      if (!this.actionRateLimiter.allow(client.sessionId)) return;
      if (
        this.engine.phase === 'PREPARING' ||
        (this.engine.phase === 'MATCHMAKING' &&
          this.prepLobby.getStatus() === 'CANCELLED_OPPONENT_LEFT')
      ) {
        this.sendPrepLobbyStateToClient(client);
      }
    });

    this.onMessage(MEDIEVAL_CLIENT_MESSAGES.PING, (client, rawMessage) => {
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
      const pong: MedievalPongMessage = {
        clientTimeMs,
        serverTimeMs: Date.now(),
        serverTickHz: this.measuredServerTickHz,
        staleInputsDiscarded: diag.staleInputsDiscarded,
        inputTimeoutStops: diag.inputTimeoutStops,
      };
      client.send(MEDIEVAL_SERVER_MESSAGES.PONG, pong);
    });

    this.setSimulationInterval((deltaMs) => {
      this.simulationAccumulatorMs += Math.min(deltaMs, 100);
      while (this.simulationAccumulatorMs >= MEDIEVAL_FIXED_TICK_MS) {
        this.stepSimulation(MEDIEVAL_FIXED_TICK_MS);
        this.simulationAccumulatorMs -= MEDIEVAL_FIXED_TICK_MS;
      }
    }, MEDIEVAL_FIXED_TICK_MS);
  }

  private getActiveCapacityCount(excludeSessionId?: string): number {
    const ids = new Set<string>();
    this.engine.gladiators.forEach((_g, sid) => {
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
    this.engine.gladiators.forEach((g) => {
      if (g.connected) found = true;
    });
    return found;
  }

  private isMatchFinished(): boolean {
    return this.engine.phase === 'FINISHED';
  }

  private getParticipantCount(): number {
    return this.engine.gladiators.size;
  }

  private rejectAllPendingReconnections(): void {
    const entries = Array.from(this.pendingReconnections.values());
    this.pendingReconnections.clear();
    for (const deferred of entries) {
      try {
        deferred.reject(new Error('MEDIEVAL_MATCH_ENDED'));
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
      this.getActiveCapacityCount(client.sessionId) >= MEDIEVAL_MAX_PLAYERS ||
      this.engine.phase === 'FINISHED'
    ) {
      throw new Error('MEDIEVAL_ROOM_FULL');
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
          this.getActiveCapacityCount(client.sessionId) >= MEDIEVAL_MAX_PLAYERS
        ) {
          throw new Error('MEDIEVAL_ROOM_FULL');
        }

        const staleDisconnectedSessions: string[] = [];
        let duplicateAccount = false;
        this.engine.gladiators.forEach((existing, sid) => {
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
          this.state.gladiators.delete(staleSid);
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
            err.message === 'MEDIEVAL_ROOM_FULL')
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
      this.getActiveCapacityCount(client.sessionId) >= MEDIEVAL_MAX_PLAYERS
    ) {
      throw new Error('MEDIEVAL_ROOM_FULL');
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
      // Cargar perfil de gladiador exclusivamente desde el servidor para cuentas autenticadas.
      // Los invitados siempre inician con Gladiador Nivel 1 + Lanza Básica (cero manipulación).
      let loadedAuthProfile: ReturnType<typeof createInitialGladiatorProfile> | null =
        null;

      if (verifiedAuth) {
        try {
          const progress = await this.authService.getAccountProgress(
            verifiedAuth.account.accountId
          );
          loadedAuthProfile = normalizeGladiatorProfile(
            progress.gladiator,
            verifiedAuth.account.username
          );
          // Si el jugador nunca renombró su gladiador, usar su username en el coliseo para claridad
          if (loadedAuthProfile.name === 'Gladiador') {
            loadedAuthProfile = {
              ...loadedAuthProfile,
              name: sanitizeGladiatorName(
                verifiedAuth.account.username,
                'Gladiador'
              ),
            };
          }
        } catch {
          loadedAuthProfile = createInitialGladiatorProfile(
            verifiedAuth.account.username
          );
        }
      }

      // Verificar tras cualquier await que el cliente sigue conectado y la sala sigue disponible
      if (!this.isClientStillAttached(client.sessionId)) {
        return;
      }
      if (
        this.isMatchFinished() ||
        this.getParticipantCount() >= MEDIEVAL_MAX_PLAYERS
      ) {
        throw new Error('MEDIEVAL_ROOM_FULL');
      }
      if (verifiedAuth) {
        let duplicateAccount = false;
        this.engine.gladiators.forEach((existing, sid) => {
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
      this.engine.gladiators.forEach((existing) => {
        if (existing.slotIndex === 0) {
          slotIndex = 1;
        }
      });

      let gladiatorProfile =
        loadedAuthProfile ??
        createInitialGladiatorProfile(
          sanitizeGladiatorName(opts.name, `Gladiador ${slotIndex + 1}`)
        );

      if (!verifiedAuth) {
        const guestColor: GladiatorColorId = isValidGladiatorColorId(opts.colorId)
          ? opts.colorId
          : slotIndex === 0
            ? 'RED'
            : 'PURPLE';
        gladiatorProfile = {
          ...gladiatorProfile,
          colorId: guestColor,
          equippedWeaponId: DEFAULT_MEDIEVAL_WEAPON_ID,
        };
      }

      const authoritativeWeaponLevel = verifiedAuth
        ? getWeaponMasteryEntry(
            gladiatorProfile,
            gladiatorProfile.equippedWeaponId
          ).level
        : 1;

      const ownedWeaponIds: MedievalWeaponId[] = verifiedAuth
        ? Array.from(
            new Set<MedievalWeaponId>([
              DEFAULT_MEDIEVAL_WEAPON_ID,
              ...gladiatorProfile.ownedWeaponIds,
            ])
          )
        : [DEFAULT_MEDIEVAL_WEAPON_ID];

      const weaponLevels = Object.fromEntries(
        MEDIEVAL_WEAPONS_CATALOG.map((w) => [
          w.id,
          verifiedAuth ? getWeaponMasteryEntry(gladiatorProfile, w.id).level : 1,
        ])
      ) as Record<MedievalWeaponId, number>;

      const prepInventory: MedievalPrepInventory = {
        gladiatorLevel: gladiatorProfile.level,
        attributes: { ...gladiatorProfile.attributes },
        ownedWeaponIds,
        weaponLevels,
      };

      const initialLoadout: MedievalPrepLoadout = {
        weaponId: gladiatorProfile.equippedWeaponId,
        weaponLevel: authoritativeWeaponLevel,
        colorId: gladiatorProfile.colorId,
        enableHeavyAttack:
          authoritativeWeaponLevel >= MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL,
        enableSpecialSkill:
          authoritativeWeaponLevel >= MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL,
        focusAbility: 'NORMAL',
      };

      this.engine.addParticipant({
        sessionId: client.sessionId,
        accountId: verifiedAuth ? verifiedAuth.account.accountId : '',
        isAuthenticated: Boolean(verifiedAuth),
        slotIndex,
        name: gladiatorProfile.name,
        colorId: gladiatorProfile.colorId,
        level: gladiatorProfile.level,
        weaponId: gladiatorProfile.equippedWeaponId,
        weaponLevel: authoritativeWeaponLevel,
        attributes: gladiatorProfile.attributes,
      });

      this.prepParticipantInitBySession.set(client.sessionId, {
        sessionId: client.sessionId,
        accountId: verifiedAuth ? verifiedAuth.account.accountId : '',
        isAuthenticated: Boolean(verifiedAuth),
        name: gladiatorProfile.name,
        slotIndex,
        inventory: prepInventory,
        defaultLoadout: initialLoadout,
        initialLoadout,
      });

      this.syncEngineToSchema();

      if (
        this.engine.gladiators.size === MEDIEVAL_MAX_PLAYERS &&
        this.engine.phase === 'MATCHMAKING'
      ) {
        await this.lock();
        const postLockCount = this.getParticipantCount();
        if (
          !this.isRoomDisposing &&
          postLockCount === MEDIEVAL_MAX_PLAYERS &&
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
    const g = this.engine.gladiators.get(client.sessionId);
    if (!g) {
      this.abortedJoinSessionIds.add(client.sessionId);
      return;
    }

    this.engine.clearParticipantInput(client.sessionId);
    g.connected = false;
    this.syncEngineToSchema();

    if (
      (this.engine.phase === 'IN_GAME' ||
        this.engine.phase === 'ROUND_CELEBRATION' ||
        (this.engine.phase === 'COUNTDOWN' && this.engine.roundNumber > 1)) &&
      this.reconnectionGraceSeconds > 0 &&
      this.hasConnectedParticipant()
    ) {
      const deferred = this.allowReconnection(
        client,
        this.reconnectionGraceSeconds
      );
      this.pendingReconnections.set(client.sessionId, deferred);
      void deferred
        .catch(() => {
          // Expiración gestionada por onLeave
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
        client.send(
          MEDIEVAL_SERVER_MESSAGES.MATCH_RESULT,
          this.finalResultPayload
        );
      }
      return;
    }
    const g = this.engine.gladiators.get(client.sessionId);
    if (!g) return;

    g.connected = true;
    this.engine.clearParticipantInput(client.sessionId);
    this.syncEngineToSchema();
    if (this.engine.phase === 'PREPARING') {
      this.sendPrepLobbyStateToClient(client);
    }
  }

  public async onLeave(client: Client, _code?: number): Promise<void> {
    this.abortedJoinSessionIds.add(client.sessionId);
    this.pendingReconnections.delete(client.sessionId);

    const g = this.engine.gladiators.get(client.sessionId);
    if (!g) return;

    this.engine.clearParticipantInput(client.sessionId);
    g.connected = false;

    if (this.engine.phase === 'MATCHMAKING') {
      this.prepParticipantInitBySession.delete(client.sessionId);
      this.engine.removeParticipant(client.sessionId);
      this.state.gladiators.delete(client.sessionId);
      return;
    }

    if (this.engine.phase === 'PREPARING') {
      this.prepLobby.cancelForDisconnect(client.sessionId);
      this.prepFinalizedMatchStarted = false;
      this.prepParticipantInitBySession.delete(client.sessionId);
      this.engine.removeParticipant(client.sessionId);
      this.state.gladiators.delete(client.sessionId);
      this.engine.resetToMatchmaking();
      this.syncEngineToSchema();
      if (this.engine.gladiators.size === 1 && this.hasConnectedParticipant()) {
        this.broadcastPrepLobbyState({
          notice:
            'Tu rival abandonó durante la preparación. Volviendo a buscar oponente...',
          noticeTone: 'WARNING',
        });
        await this.unlock();
      }
      return;
    }

    if (this.engine.phase === 'COUNTDOWN' && this.engine.roundNumber <= 1) {
      this.prepLobby.cancelForDisconnect(client.sessionId, true);
      this.prepFinalizedMatchStarted = false;
      this.prepParticipantInitBySession.delete(client.sessionId);
      this.engine.removeParticipant(client.sessionId);
      this.state.gladiators.delete(client.sessionId);
      this.engine.resetToMatchmaking();
      this.syncEngineToSchema();
      if (this.engine.gladiators.size === 1 && this.hasConnectedParticipant()) {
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
      this.engine.phase === 'ROUND_CELEBRATION' ||
      (this.engine.phase === 'COUNTDOWN' && this.engine.roundNumber > 1)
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
    MedievalArenaRoom.activeRoomsById.delete(this.roomId);
  }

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

  public getEngineForServerTest(): MedievalMatchEngine {
    return this.engine;
  }

  public getPrepLobbyForServerTest(): CompetitivePrepLobbyController<
    MedievalPrepLoadout,
    MedievalPrepInventory,
    MedievalPrepUpdateMessage
  > {
    return this.prepLobby;
  }

  public fastForwardClockForServerTest(
    advanceMs: number
  ): Promise<MedievalMatchResultPayload | null> {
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
    if (entries.length !== MEDIEVAL_MAX_PLAYERS) {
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
    finalized: PrepLobbyFinalizeResult<MedievalPrepLoadout>
  ): void {
    // Protección estricta anti-duplicado: el duelo medieval solo puede iniciar una única vez.
    if (this.prepFinalizedMatchStarted) {
      return;
    }
    this.prepFinalizedMatchStarted = true;

    finalized.snapshots.forEach((loadout, sid) => {
      this.engine.applyValidatedPrepLoadout(sid, {
        weaponId: loadout.weaponId,
        weaponLevel: loadout.weaponLevel,
        colorId: loadout.colorId,
        enableHeavyAttack: loadout.enableHeavyAttack,
        enableSpecialSkill: loadout.enableSpecialSkill,
      });
    });

    this.broadcastPrepLobbyState({
      lockedReason: finalized.reason,
    });
    this.engine.startCountdown();
    this.syncEngineToSchema();
  }

  private buildPrepLobbySnapshotForClient(
    recipientSessionId: string,
    opts?: {
      readonly lockedReason?: 'ALL_READY' | 'TIMEOUT';
      readonly notice?: string;
      readonly noticeTone?: 'INFO' | 'WARNING' | 'ERROR';
    }
  ): MedievalPrepLobbySnapshot {
    const participants = this.prepLobby.getParticipants();
    const players: MedievalPrepPlayerSlot[] = participants.map((p) => ({
      sessionId: p.sessionId,
      accountId: p.accountId,
      isAuthenticated: p.isAuthenticated,
      name: p.name,
      slotIndex: p.slotIndex,
      connected: p.connected,
      ready: p.ready,
      loadout: p.loadout,
      stats: computeMedievalPrepStats(p.loadout, p.inventory),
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
    client.send(MEDIEVAL_SERVER_MESSAGES.PREP_LOBBY_STATE, snapshot);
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

  public getFinalResultPayload(): MedievalMatchResultPayload | null {
    return this.finalResultPayload;
  }

  public settleMatchRewardsOnce(
    reason: 'TIME_EXPIRED' | 'TARGET_KILLS_REACHED' | 'OPPONENT_LEFT'
  ): Promise<MedievalMatchResultPayload> {
    if (this.settlementPromise) {
      return this.settlementPromise;
    }

    this.engine.phase = 'FINISHED';
    this.rejectAllPendingReconnections();
    void this.lock().catch(() => {});
    this.syncEngineToSchema();

    this.settlementPromise = this.executeSettlement(reason);
    return this.settlementPromise;
  }

  private async executeSettlement(
    reason: 'TIME_EXPIRED' | 'TARGET_KILLS_REACHED' | 'OPPONENT_LEFT'
  ): Promise<MedievalMatchResultPayload> {
    const participants = Array.from(this.engine.gladiators.values()).sort(
      (a, b) => a.slotIndex - b.slotIndex
    );

    const pA = participants[0];
    const pB = participants[1];

    const resolved =
      pA && pB
        ? resolveMedievalOutcomesForPair(
            {
              sessionId: pA.sessionId,
              kills: pA.kills,
              forfeited: this.engine.inputs.get(pA.sessionId)?.forfeited === true,
            },
            {
              sessionId: pB.sessionId,
              kills: pB.kills,
              forfeited: this.engine.inputs.get(pB.sessionId)?.forfeited === true,
            }
          )
        : {
            outcomeType: 'DRAW' as const,
            winnerSessionId: '',
            bySessionId: {},
          };

    this.state.outcomeType = resolved.outcomeType;
    this.state.winnerSessionId = resolved.winnerSessionId;

    const results: MedievalPlayerMatchResult[] = [];
    for (const p of participants) {
      const opponent = participants.find((o) => o.sessionId !== p.sessionId);
      const outcome = resolved.bySessionId[p.sessionId] ?? 'DRAW';
      const defaultGoldCoins = calculateMedievalMatchGoldReward(
        outcome,
        p.startingLevel
      );
      const defaultXp = computeMedievalMatchXpReward(outcome, p.kills);
      const defaultWeaponXp = p.isAuthenticated
        ? computeMedievalWeaponXpReward({
            outcome,
            kills: p.kills,
            hitsLanded: p.hitsLanded,
            blocksLanded: p.blocksLanded,
            damageDealt: p.damageDealt,
            matchDurationMs: this.engine.activeCombatMs,
            reason,
          })
        : 0;

      let persistedToAccount = false;
      let goldCoinsEarned = defaultGoldCoins;
      let xpEarned = defaultXp;
      let weaponXpEarned = defaultWeaponXp;
      let weaponCanUpgradeNow = false;
      let levelsGained = 0;
      let newLevel = p.level;
      let availableAttributePoints = 0;

      if (p.isAuthenticated && p.accountId) {
        try {
          const settled = await this.authService.recordMedievalMatchRewardOnce(
            p.accountId,
            this.state.matchId,
            {
              outcome,
              kills: p.kills,
              deaths: p.deaths,
              gladiatorLevelAtStart: p.startingLevel,
              weaponId: p.weaponId,
              hitsLanded: p.hitsLanded,
              blocksLanded: p.blocksLanded,
              damageDealt: p.damageDealt,
              matchDurationMs: this.engine.activeCombatMs,
              reason,
              opponentAccountId: opponent?.accountId || undefined,
            }
          );
          persistedToAccount = true;
          goldCoinsEarned = settled.goldCoinsGranted;
          xpEarned = settled.xpGranted;
          weaponXpEarned = settled.weaponXpGranted;
          weaponCanUpgradeNow = settled.weaponCanUpgradeNow;
          levelsGained = settled.levelsGained;
          newLevel = settled.newLevel;
          availableAttributePoints = settled.availableAttributePoints;
        } catch (err) {
          console.error(
            `[Arena Medieval] Error persistiendo recompensa de cuenta ${p.accountId} en ${this.state.matchId}:`,
            err instanceof Error ? err.message : String(err)
          );
        }
      }

      results.push({
        sessionId: p.sessionId,
        accountId: p.accountId,
        isAuthenticated: p.isAuthenticated,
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
        outcome,
        gladiatorLevelAtStart: p.startingLevel,
        goldCoinsEarned,
        estelasEarned: 0,
        xpEarned,
        weaponXpEarned,
        weaponCanUpgradeNow,
        levelsGained,
        newLevel,
        availableAttributePoints,
        persistedToAccount,
      });
    }

    this.state.rewardsSettled = true;

    const payload: MedievalMatchResultPayload = {
      matchId: this.state.matchId,
      outcomeType: resolved.outcomeType,
      winnerSessionId: resolved.winnerSessionId,
      reason,
      durationMs: Math.max(0, Math.round(this.engine.activeCombatMs)),
      finishedAtMs: Date.now(),
      isTraining: false,
      players: results,
    };

    this.finalResultPayload = payload;
    this.broadcast(MEDIEVAL_SERVER_MESSAGES.MATCH_RESULT, payload);
    return payload;
  }

  private syncEngineToSchema(): void {
    const st = this.state;
    if (st.phase !== this.engine.phase) st.phase = this.engine.phase;

    const rawRem = Math.max(0, Math.ceil(this.engine.remainingTimeMs));
    const quantRem = rawRem > 10_000 ? Math.ceil(rawRem / 100) * 100 : rawRem;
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

    if (st.roundNumber !== this.engine.roundNumber) {
      st.roundNumber = this.engine.roundNumber;
    }
    const rawCel = Math.max(
      0,
      Math.ceil(this.engine.roundCelebrationRemainingMs)
    );
    const quantCel = rawCel > 0 ? Math.ceil(rawCel / 50) * 50 : 0;
    if (st.roundCelebrationRemainingMs !== quantCel) {
      st.roundCelebrationRemainingMs = quantCel;
    }
    if (st.roundWinnerSessionId !== this.engine.roundWinnerSessionId) {
      st.roundWinnerSessionId = this.engine.roundWinnerSessionId;
    }
    if (st.roundWinnerName !== this.engine.roundWinnerName) {
      st.roundWinnerName = this.engine.roundWinnerName;
    }

    const seen = this.seenPlayersScratch;
    seen.clear();

    this.engine.gladiators.forEach((g, sid) => {
      seen.add(sid);
      let sp = st.gladiators.get(sid);
      if (!sp) {
        sp = new MedievalGladiatorSchema();
        sp.sessionId = sid;
        st.gladiators.set(sid, sp);
      }

      if (sp.accountId !== g.accountId) sp.accountId = g.accountId;
      if (sp.isAuthenticated !== g.isAuthenticated) {
        sp.isAuthenticated = g.isAuthenticated;
      }
      if (sp.slotIndex !== g.slotIndex) sp.slotIndex = g.slotIndex;
      if (sp.connected !== g.connected) sp.connected = g.connected;
      if (sp.name !== g.name) sp.name = g.name;
      if (sp.colorId !== g.colorId) sp.colorId = g.colorId;
      if (sp.level !== g.level) sp.level = g.level;
      if (sp.weaponId !== g.weaponId) sp.weaponId = g.weaponId;
      if (sp.weaponLevel !== g.weaponLevel) sp.weaponLevel = g.weaponLevel;
      if (sp.unlockedHeavyAttack !== g.unlockedHeavyAttack) {
        sp.unlockedHeavyAttack = g.unlockedHeavyAttack;
      }
      if (sp.unlockedSpecialSkill !== g.unlockedSpecialSkill) {
        sp.unlockedSpecialSkill = g.unlockedSpecialSkill;
      }

      const qx = quantize1(g.x);
      const qy = quantize1(g.y);
      const qvx = quantizeHalf(g.vx);
      const qvy = quantizeHalf(g.vy);
      const qAim = quantizeAngle3(g.aimAngle);
      const qAtkAngle = quantizeAngle3(g.attackAngle);
      if (sp.x !== qx) sp.x = qx;
      if (sp.y !== qy) sp.y = qy;
      if (sp.vx !== qvx) sp.vx = qvx;
      if (sp.vy !== qvy) sp.vy = qvy;
      if (sp.aimAngle !== qAim) sp.aimAngle = qAim;
      if (sp.attackAngle !== qAtkAngle) sp.attackAngle = qAtkAngle;

      const hp = Math.max(0, Math.round(g.hp));
      const maxHp = Math.max(1, Math.round(g.maxHp));
      const guard = Math.max(0, Math.round(g.guardStamina));
      const maxGuard = Math.max(1, Math.round(g.maxGuardStamina));
      if (sp.hp !== hp) sp.hp = hp;
      if (sp.maxHp !== maxHp) sp.maxHp = maxHp;
      if (sp.guardStamina !== guard) sp.guardStamina = guard;
      if (sp.maxGuardStamina !== maxGuard) sp.maxGuardStamina = maxGuard;
      if (sp.blocking !== g.blocking) sp.blocking = g.blocking;

      const gbMs = Math.max(0, Math.ceil(g.guardBrokenRemainingMs));
      const stgMs = Math.max(0, Math.ceil(g.staggerRemainingMs));
      const dodgeCdMs = Math.max(0, Math.ceil(g.dodgeCooldownRemainingMs));
      const dodgeInvMs = Math.max(0, Math.ceil(g.dodgeInvulnRemainingMs));
      const respMs = Math.max(0, Math.ceil(g.respawnRemainingMs));
      const spawnProtMs = Math.max(0, Math.ceil(g.spawnProtectionRemainingMs));
      const atkPhaseMs = Math.max(0, Math.ceil(g.attackPhaseRemainingMs));
      const atkCdMs = Math.max(0, Math.ceil(g.attackCooldownRemainingMs));
      const specCdMs = Math.max(0, Math.ceil(g.specialCooldownRemainingMs));
      const specMaxMs = Math.max(1, Math.round(g.derived.specialCooldownMs));
      const hitFlashMs = Math.max(0, Math.ceil(g.hitFlashRemainingMs));

      if (sp.guardBrokenRemainingMs !== gbMs) sp.guardBrokenRemainingMs = gbMs;
      if (sp.staggerRemainingMs !== stgMs) sp.staggerRemainingMs = stgMs;
      if (sp.dodgeCooldownRemainingMs !== dodgeCdMs) {
        sp.dodgeCooldownRemainingMs = dodgeCdMs;
      }
      if (sp.dodgeInvulnRemainingMs !== dodgeInvMs) {
        sp.dodgeInvulnRemainingMs = dodgeInvMs;
      }
      if (sp.alive !== g.alive) sp.alive = g.alive;
      if (sp.knockedOut !== g.knockedOut) sp.knockedOut = g.knockedOut;
      if (sp.celebrating !== g.celebrating) sp.celebrating = g.celebrating;
      if (sp.respawnRemainingMs !== respMs) sp.respawnRemainingMs = respMs;
      if (sp.spawnProtectionRemainingMs !== spawnProtMs) {
        sp.spawnProtectionRemainingMs = spawnProtMs;
      }
      if (sp.attackPhase !== g.attackPhase) sp.attackPhase = g.attackPhase;
      if (sp.attackKind !== g.attackKind) sp.attackKind = g.attackKind;
      if (sp.attackPhaseRemainingMs !== atkPhaseMs) {
        sp.attackPhaseRemainingMs = atkPhaseMs;
      }
      if (sp.attackCooldownRemainingMs !== atkCdMs) {
        sp.attackCooldownRemainingMs = atkCdMs;
      }
      if (sp.specialCooldownRemainingMs !== specCdMs) {
        sp.specialCooldownRemainingMs = specCdMs;
      }
      if (sp.specialCooldownMaxMs !== specMaxMs) {
        sp.specialCooldownMaxMs = specMaxMs;
      }
      if (sp.currentAttackId !== g.currentAttackId) {
        sp.currentAttackId = g.currentAttackId;
      }
      if (sp.hitFlashRemainingMs !== hitFlashMs) {
        sp.hitFlashRemainingMs = hitFlashMs;
      }
      const quantBowMs = g.bowCharging
        ? Math.min(65535, Math.round(g.bowChargeMs / 20) * 20)
        : 0;
      if (sp.bowCharging !== g.bowCharging) sp.bowCharging = g.bowCharging;
      if (sp.bowChargeMs !== quantBowMs) sp.bowChargeMs = quantBowMs;
      if (sp.bowChargeTier !== g.bowChargeTier) {
        sp.bowChargeTier = g.bowChargeTier;
      }
      if (sp.comboStep !== g.comboStep) sp.comboStep = g.comboStep;
      if (sp.kills !== g.kills) sp.kills = g.kills;
      if (sp.deaths !== g.deaths) sp.deaths = g.deaths;
      if (sp.hitsLanded !== g.hitsLanded) sp.hitsLanded = g.hitsLanded;
      if (sp.blocksLanded !== g.blocksLanded) sp.blocksLanded = g.blocksLanded;
      if (sp.combosCompleted !== g.combosCompleted) {
        sp.combosCompleted = g.combosCompleted;
      }
      const dmgInt = Math.max(0, Math.round(g.damageDealt));
      if (sp.damageDealt !== dmgInt) sp.damageDealt = dmgInt;
      if (sp.lastProcessedInputSeq !== g.lastProcessedInputSeq) {
        sp.lastProcessedInputSeq = g.lastProcessedInputSeq;
      }
    });

    st.gladiators.forEach((_g, sid) => {
      if (!seen.has(sid)) {
        st.gladiators.delete(sid);
      }
    });

    const seenProj = this.seenProjectilesScratch;
    seenProj.clear();
    this.engine.projectiles.forEach((p, id) => {
      const key = String(id);
      seenProj.add(key);
      let sp = st.projectiles.get(key);
      if (!sp) {
        sp = new MedievalProjectileSchema();
        sp.id = id;
        sp.ownerSessionId = p.ownerSessionId;
        sp.weaponId = p.weaponId;
        sp.attackKind = p.attackKind;
        sp.chargeTier = p.chargeTier;
        sp.isPiercing = p.maxPierceTargets > 1;
        st.projectiles.set(key, sp);
      }
      const qx = quantize1(p.x);
      const qy = quantize1(p.y);
      const qvx = quantizeHalf(p.vx);
      const qvy = quantizeHalf(p.vy);
      const qAng = quantizeAngle3(p.angle);
      if (sp.x !== qx) sp.x = qx;
      if (sp.y !== qy) sp.y = qy;
      if (sp.vx !== qvx) sp.vx = qvx;
      if (sp.vy !== qvy) sp.vy = qvy;
      if (sp.angle !== qAng) sp.angle = qAng;
    });
    st.projectiles.forEach((_p, key) => {
      if (!seenProj.has(key)) {
        st.projectiles.delete(key);
      }
    });
  }

  private broadcastCombatEvent(event: MedievalCombatEventPayload): void {
    this.broadcast(MEDIEVAL_SERVER_MESSAGES.COMBAT_EVENT, event);
  }
}
