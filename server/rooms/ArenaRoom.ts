import { CloseCode, Room, type Client } from 'colyseus';
import { ARENA_CONFIG } from '../../shared/config/ArenaConfig';
import { PLAYER_BASE_CONFIG } from '../../shared/config/PlayerConfig';
import {
  getHangarBayByIndex,
  HANGAR_BAYS,
  PILOT_BASE_MAX_HP,
  STATION_CENTER_X,
  STATION_CENTER_Y,
  STATION_TARGET_WORLD_HEIGHT,
  STATION_TARGET_WORLD_WIDTH,
} from '../../shared/config/SpaceStationConfig';
import {
  getAutoOpenedDoorIdsForPilots,
  isPilotNearAssignedBay,
  isPointInsideStationHull,
  isShipInDisembarkRangeOfBay,
} from '../../shared/math/StationCollisionMath';
import { getCampaignExteriorShipSpawn } from '../../shared/config/StationCampaignConfig';
import {
  ONLINE_PLAYER_COLOR_PRESETS,
  PHASE1_MESSAGE_TYPES,
  type EmbarkRejectionReason,
  type EmbarkResultPayload,
  type OnlineActionFeedbackPayload,
  type OnlineCombatEventInput,
  type OnlineCombatEventPayload,
  type OnlineErrorCode,
  type PlayerControlMode,
  type PlayerToggleEmbarkPayload,
  type RoomErrorPayload,
} from '../../shared/protocol/GameProtocol';
import { loadServerConfig, type ServerConfigSpec } from '../config/ServerConfig';
import {
  getSharedAccountAuthService,
  type AccountAuthService,
  type VerifiedSessionContext,
} from '../auth/AccountAuthService';
import { ServerAccountAutosave } from '../entities/ServerAccountAutosave';
import '../persistence/CampaignStateStore';
import {
  ServerPlayerProgression,
  syncActiveHealthToHud,
} from '../entities/ServerPlayerProgression';
import {
  computeSafeZoneSpawnPosition,
  MAX_DISEMBARK_SPEED_PX_PER_SEC,
  ServerPlayerSimulation,
} from '../entities/ServerPlayerSimulation';
import { ServerMecaCombatSystem } from '../entities/ServerMecaCombatSystem';
import { ServerSurvivalEngine } from '../entities/ServerSurvivalEngine';
import { ServerWorldSimulation } from '../entities/ServerWorldSimulation';
import {
  ArenaRoomState,
  getInitialProtectionRemainingMs,
  PlayerEconomySchema,
  PlayerSchema,
} from '../schema/ArenaRoomState';
import {
  SlidingWindowRateLimiter,
  validateActivateAbilityPayload,
  validateActivateAuxSkillPayload,
  validateArsenalActionPayload,
  validateCampaignActionPayload,
  validateCommunicationsActionPayload,
  validateEquipAuxSkillPayload,
  validateHangarRealignShipPayload,
  validateInfirmaryActionPayload,
  validateInvasionActionPayload,
  validateJoinOptions,
  validateLaboratoryActionPayload,
  validateMecaEquipPresetPayload,
  validateMissionProgressionActionPayload,
  validateOperationsActionPayload,
  validatePilotCombatActionPayload,
  validatePlayerInputPayload,
  validateReactorActionPayload,
  validateReactorSetCircuitPayload,
  validateSecuritySetDoorPayload,
  validateSecuritySetSystemPayload,
  validateSelectEvolutionPayload,
  validateSetCombatBlockedPayload,
  validateShipCombatActionPayload,
  validateStationBuySkillPayload,
  validateStationRepairPayload,
  validateWorkshopSetCalibrationPayload,
} from '../validation/MessageValidator';
import { RoomCodeRegistry } from './RoomCodeRegistry';

export interface ArenaRoomMetadata {
  roomCode: string;
  phase: 'WAITING' | 'IN_GAME';
  playerCount: number;
  maxPlayers: number;
}

export interface ArenaRoomCreateOptions {
  readonly stationMode?: boolean;
  readonly campaignPersistencePath?: string;
  readonly campaignProfileKey?: string;
  readonly disableCampaignDiskPersistence?: boolean;
  readonly reconnectionGraceSeconds?: number;
  readonly survivalTeamWipeDelayMs?: number;
}

const ALLOWED_EMBARK_ACTIONS = new Set(['TOGGLE', 'DISEMBARK', 'EMBARK']);

/**
 * Valida estrictamente el payload de `PLAYER_TOGGLE_EMBARK` rechazando cualquier intento
 * del cliente de inyectar bahías, coordenadas, salud o modo de control manipulados.
 */
export function validateToggleEmbarkPayload(
  rawMessage: unknown
): { ok: true; action: 'TOGGLE' | 'DISEMBARK' | 'EMBARK' } | { ok: false } {
  if (rawMessage === undefined || rawMessage === null) {
    return { ok: true, action: 'TOGGLE' };
  }
  if (typeof rawMessage !== 'object' || Array.isArray(rawMessage)) {
    return { ok: false };
  }

  const record = rawMessage as Record<string, unknown>;
  const keys = Object.keys(record);
  for (const key of keys) {
    if (key !== 'action') {
      return { ok: false };
    }
  }

  if (record.action === undefined) {
    return { ok: true, action: 'TOGGLE' };
  }

  if (
    typeof record.action !== 'string' ||
    !ALLOWED_EMBARK_ACTIONS.has(record.action)
  ) {
    return { ok: false };
  }

  return {
    ok: true,
    action: record.action as 'TOGGLE' | 'DISEMBARK' | 'EMBARK',
  };
}

/**
 * Sala cooperativa autoritativa (Colyseus).
 * Gestiona ciclo de vida de la sala privada por código, sala de espera,
 * autoridad del anfitrión, simulación física 2D libre de Phaser, Estación Orbital Aegis-Hex
 * (8 bahías del Hangar, transiciones Nave <-> Piloto, salud independiente y reparación pasiva),
 * progresión autoritativa y bloqueo individual sin pausar la partida global.
 */
export class ArenaRoom extends Room<{ state: ArenaRoomState }> {
  private readonly serverConfig: ServerConfigSpec = loadServerConfig();
  private readonly authService: AccountAuthService = getSharedAccountAuthService();
  private readonly accountAutosave: ServerAccountAutosave =
    new ServerAccountAutosave(this.authService);
  private readonly simulation = new ServerPlayerSimulation();
  private readonly worldSimulation = new ServerWorldSimulation();
  private readonly progression: ServerPlayerProgression;
  private readonly survivalEngine: ServerSurvivalEngine;
  private readonly mecaCombatSystem = new ServerMecaCombatSystem();
  private readonly authenticatedAccountIdBySession = new Map<string, string>();
  private readonly inputRateLimiter = new SlidingWindowRateLimiter(
    this.serverConfig.maxInputMessagesPerSecond,
    1000
  );
  private readonly mecaEquipRateLimiter = new SlidingWindowRateLimiter(4, 5000);
  private readonly pendingDisconnectCleanup = new Map<
    string,
    { clear: () => void }
  >();
  private readonly pendingReconnections = new Map<
    string,
    ReturnType<Room['allowReconnection']>
  >();
  private readonly bayOwnerByIndex = new Map<number, string>();
  private reconnectionGraceSeconds: number = 20;

  private nextPlayerOrder: number = 0;
  private combatEventCounter: number = 0;
  private simulationElapsedMs: number = 0;

  constructor() {
    super();
    this.progression = new ServerPlayerProgression({
      onActionFeedback: (sessionId, payload) => {
        this.sendActionFeedback(sessionId, payload);
        if (payload.accepted && this.state) {
          this.accountAutosave.notifyImportantProgressEvent(
            this.state,
            sessionId,
            this.progression,
            false
          );
        }
      },
      onCombatEvent: (payload) => {
        this.broadcastCombatEvent(payload);
      },
      onPushEntitiesNear: (
        state,
        centerX,
        centerY,
        radiusPx,
        pushForce,
        damage,
        attacker
      ) => {
        this.worldSimulation.pushAndDamageEntitiesNear(
          state,
          centerX,
          centerY,
          radiusPx,
          pushForce,
          damage,
          attacker,
          this.progression
        );
      },
    });
    this.progression.attachWorldSimulation(this.worldSimulation);
    this.survivalEngine = new ServerSurvivalEngine({
      spawnScaledWaveEnemy: (
        state,
        archetypeId,
        hpMultiplier,
        damageMultiplier,
        isWaveBoss
      ) =>
        this.worldSimulation.spawnWaveEnemyForSurvival(
          state,
          archetypeId,
          hpMultiplier,
          damageMultiplier,
          isWaveBoss
        ),
      grantResources: (player, modules, parts, sourceLabel) => {
        this.progression.grantResources(player, modules, parts, sourceLabel);
      },
      grantXp: (player, xp) => {
        this.progression.grantXp(player, xp);
      },
      emitCombatEvent: (event) => {
        this.broadcastCombatEvent(event);
      },
      onFullTeamWipeReset: (state) => {
        this.handleSurvivalTeamWipeReset(state);
      },
    });
    this.progression.attachSurvivalEngine(this.survivalEngine);
    this.progression.attachMecaCombatSystem(this.mecaCombatSystem);
  }

  public async onCreate(options?: ArenaRoomCreateOptions): Promise<void> {
    this.maxClients = Math.min(
      this.serverConfig.maxPlayersPerRoom,
      HANGAR_BAYS.length
    );
    this.autoDispose = true;
    this.patchRate = this.serverConfig.patchRateMs;
    if (
      typeof options?.reconnectionGraceSeconds === 'number' &&
      Number.isFinite(options.reconnectionGraceSeconds) &&
      options.reconnectionGraceSeconds >= 0 &&
      options.reconnectionGraceSeconds <= 30
    ) {
      this.reconnectionGraceSeconds = options.reconnectionGraceSeconds;
    }
    if (
      typeof options?.survivalTeamWipeDelayMs === 'number' &&
      Number.isFinite(options.survivalTeamWipeDelayMs) &&
      options.survivalTeamWipeDelayMs >= 0
    ) {
      this.survivalEngine.setTeamWipeDelayMs(options.survivalTeamWipeDelayMs);
    }

    // Las salas creadas por código son privadas (no listables públicamente)
    await this.setPrivate(true);

    const state = new ArenaRoomState();
    state.maxPlayers = this.maxClients;
    state.roomCode = RoomCodeRegistry.allocateCodeForRoom(this.roomId);
    state.phase = 'WAITING';

    const shouldActivateStation =
      options?.stationMode !== false &&
      (options?.stationMode === true ||
        (ARENA_CONFIG.worldWidth >= STATION_TARGET_WORLD_WIDTH &&
          ARENA_CONFIG.worldHeight >= STATION_TARGET_WORLD_HEIGHT));
    if (shouldActivateStation) {
      state.worldWidth = STATION_TARGET_WORLD_WIDTH;
      state.worldHeight = STATION_TARGET_WORLD_HEIGHT;
      state.safeZoneCenterX = STATION_CENTER_X;
      state.safeZoneCenterY = STATION_CENTER_Y;
      state.stationLayoutActive = true;
      // Cargar estado persistente de campaña ANTES de inicializar generadores enemigos
      this.progression.campaignSystem.configurePersistence({
        enabled: options?.disableCampaignDiskPersistence !== true,
        filePath: options?.campaignPersistencePath,
        profileKey: options?.campaignProfileKey ?? 'default',
      });
      this.progression.campaignSystem.initializeForStation(state);
      this.progression.groundEnemySystem.initializeStationGroundEnemies(state);
      this.progression.invasionSystem.initializeForStation(state);
      this.progression.missionProgressionSystem.setPersistenceMode(
        this.authService.storageMode === 'FIRESTORE_ACTIVE'
          ? 'FIRESTORE_ACTIVE'
          : 'SESSION_MEMORY_ONLY'
      );
      this.progression.missionProgressionSystem.initializeForStation(state);
    }

    this.worldSimulation.initializeWorldOnce(state);
    if (!state.stationLayoutActive) {
      this.survivalEngine.ensureInitialized(state);
    }
    this.setState(state);

    await this.syncRoomMetadata();
    this.registerMessageHandlers();

    this.setSimulationInterval((deltaTimeMs) => {
      this.stepSimulation(deltaTimeMs);
    }, this.serverConfig.simulationTickMs);
  }

  public async onAuth(
    _client: Client,
    rawOptions: unknown
  ): Promise<VerifiedSessionContext | boolean> {
    if (
      this.state.players.size >= this.state.maxPlayers ||
      this.clients.length >= this.maxClients ||
      this.bayOwnerByIndex.size >= HANGAR_BAYS.length
    ) {
      throw new Error('ROOM_FULL');
    }

    const opts =
      rawOptions && typeof rawOptions === 'object' && !Array.isArray(rawOptions)
        ? (rawOptions as Record<string, unknown>)
        : {};

    const rawToken =
      typeof opts.accessToken === 'string' ? opts.accessToken.trim() : '';

    // Impedir suplantación: un cliente nunca puede reclamar un accountId sin accessToken verificado
    if (!rawToken && (opts.accountId !== undefined || opts.playerId !== undefined)) {
      throw new Error('AUTH_IMPERSONATION_BLOCKED');
    }

    if (rawToken.length > 0) {
      try {
        const verified =
          await this.authService.verifyAccessTokenAndLoadAccount(rawToken);
        // Si el cliente además envió un accountId que no coincide con el token, rechazar
        if (
          typeof opts.accountId === 'string' &&
          opts.accountId.trim() !== '' &&
          opts.accountId.trim() !== verified.account.accountId
        ) {
          throw new Error('AUTH_IMPERSONATION_BLOCKED');
        }
        return verified;
      } catch (err) {
        if (
          err instanceof Error &&
          err.message === 'AUTH_IMPERSONATION_BLOCKED'
        ) {
          throw err;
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
      this.state.players.size >= this.state.maxPlayers ||
      this.bayOwnerByIndex.size >= HANGAR_BAYS.length
    ) {
      throw new Error('ROOM_FULL');
    }

    const verifiedAuth =
      auth && typeof auth === 'object' && 'account' in auth
        ? (auth as VerifiedSessionContext)
        : null;

    // Si la misma cuenta estaba en periodo de gracia tras desconexión abrupta, limpiar su slot anterior primero
    if (verifiedAuth) {
      const staleSessionIds: string[] = [];
      this.state.players.forEach((existing, sid) => {
        if (
          existing.playerId === verifiedAuth.account.accountId &&
          !existing.connected
        ) {
          staleSessionIds.push(sid);
        }
      });
      for (const staleSid of staleSessionIds) {
        await this.accountAutosave.flushPlayerProgress(
          this.state,
          staleSid,
          this.progression,
          true
        );
        this.removePlayerCompletely(staleSid);
      }
    }

    const assignedBayIndex = this.allocateFreeBayIndex(client.sessionId);
    if (
      assignedBayIndex === null ||
      assignedBayIndex < 0 ||
      assignedBayIndex >= HANGAR_BAYS.length
    ) {
      throw new Error('ROOM_FULL');
    }

    this.nextPlayerOrder += 1;
    const validated = validateJoinOptions(rawOptions, this.nextPlayerOrder);

    const usedColorIndices = new Set<number>();
    this.state.players.forEach((existing) => {
      usedColorIndices.add(existing.colorIndex);
    });

    let colorIndex =
      (this.nextPlayerOrder - 1) % ONLINE_PLAYER_COLOR_PRESETS.length;
    for (let i = 0; i < ONLINE_PLAYER_COLOR_PRESETS.length; i++) {
      if (!usedColorIndices.has(i)) {
        colorIndex = i;
        break;
      }
    }
    const colorPreset = ONLINE_PLAYER_COLOR_PRESETS[colorIndex];

    // En modo estación Aegis-Hex cada jugador aparece pilotando su propia nave en el ESPACIO EXTERIOR
    // cerca de Aegis-Hex (conservando su bahía asignada 0..7 para atracar al desbloquear el Hangar).
    let spawn: { x: number; y: number; initialAngle: number };
    if (this.state.stationLayoutActive) {
      spawn = getCampaignExteriorShipSpawn(assignedBayIndex);
    } else {
      const isJoiningMidMatch = this.state.phase === 'IN_GAME';
      const spawnSlotIndex = isJoiningMidMatch
        ? (this.nextPlayerOrder - 1) % this.state.maxPlayers
        : this.state.players.size;
      const spawnSlotTotal = isJoiningMidMatch
        ? this.state.maxPlayers
        : Math.max(1, this.state.players.size + 1);
      spawn = computeSafeZoneSpawnPosition(
        spawnSlotIndex,
        spawnSlotTotal,
        this.serverConfig.spawnRingRadiusPx
      );
    }

    const player = new PlayerSchema();
    player.economy = new PlayerEconomySchema();
    player.sessionId = client.sessionId;
    player.playerId = verifiedAuth
      ? verifiedAuth.account.accountId
      : `P-${this.nextPlayerOrder}`;
    player.name = verifiedAuth ? verifiedAuth.account.username : validated.name;
    player.x = spawn.x;
    player.y = spawn.y;
    player.vx = 0;
    player.vy = 0;
    player.hullRotation = spawn.initialAngle;
    player.aimAngle = spawn.initialAngle;
    player.shipX = spawn.x;
    player.shipY = spawn.y;
    player.shipRotation = spawn.initialAngle;
    player.controlMode = 'SHIP';
    player.assignedBayIndex = assignedBayIndex;
    player.isShipDocked = false;
    player.shipMaxHp = PLAYER_BASE_CONFIG.maxHealth;
    player.shipCurrentHp = PLAYER_BASE_CONFIG.maxHealth;
    player.pilotMaxHp = PILOT_BASE_MAX_HP;
    player.pilotCurrentHp = PILOT_BASE_MAX_HP;
    syncActiveHealthToHud(player);
    player.colorHex = colorPreset.hex;
    player.colorIndex = colorIndex;
    player.connected = true;
    player.lastProcessedSeq = 0;
    player.joinedAtOrder = this.nextPlayerOrder;

    // El primer jugador en entrar (o si no hay anfitrión activo) toma el rol de anfitrión
    const assignHost =
      !this.state.hostSessionId ||
      !this.state.players.has(this.state.hostSessionId);
    player.isHost = assignHost;
    if (assignHost) {
      this.state.hostSessionId = client.sessionId;
    }

    this.state.players.set(client.sessionId, player);
    this.simulation.registerPlayer(client.sessionId, spawn.initialAngle);
    this.progression.registerPlayer(player, this.state);

    // Si el jugador está autenticado, cargar e hidratar su progreso permanente y cosméticos validados
    let appliedSkinId = 'SKIN_DEFAULT';
    let appliedTrailId = 'TRAIL_DEFAULT';
    let authoritativeAccountMeca: import('../../shared/meca/MecaTypes').AccountMecaState | null =
      null;
    if (verifiedAuth) {
      this.authenticatedAccountIdBySession.set(
        client.sessionId,
        verifiedAuth.account.accountId
      );
      try {
        const progress = await this.authService.getAccountProgress(
          verifiedAuth.account.accountId
        );
        authoritativeAccountMeca = progress.meca ?? null;
        // Solo hidratar nivel/XP/evoluciones persistentes en modo Estación Aegis-Hex.
        // En Supervivencia Online TODOS los jugadores inician estrictamente en Nivel 1.
        if (this.state.stationLayoutActive) {
          this.accountAutosave.hydratePlayerFromAccountProgress(
            this.state,
            player,
            this.progression,
            progress
          );
        }
        const validatedLoadout = this.progression.setPlayerCosmeticLoadout(
          player,
          progress.station.equippedCosmeticId,
          progress.station.equippedVisualDesignId,
          {
            unlockedSkinIds: progress.station.unlockedCosmetics,
            unlockedLaserTrailIds: progress.station.unlockedVisualDesigns,
          }
        );
        appliedSkinId = validatedLoadout.skinId;
        appliedTrailId = validatedLoadout.trailId;
        if (this.state.missionsProgression) {
          this.state.missionsProgression.persistenceMode =
            this.authService.storageMode === 'FIRESTORE_ACTIVE'
              ? 'FIRESTORE_ACTIVE'
              : 'SESSION_MEMORY_ONLY';
        }
      } catch (err) {
        console.error(
          `[Stage6 ArenaRoom] No se pudo hidratar progreso de ${verifiedAuth.account.accountId}:`,
          err instanceof Error ? err.message : String(err)
        );
      }
    } else {
      const guestLoadout = this.progression.setPlayerCosmeticLoadout(
        player,
        'SKIN_DEFAULT',
        'TRAIL_DEFAULT'
      );
      appliedSkinId = guestLoadout.skinId;
      appliedTrailId = guestLoadout.trailId;
    }

    if (!this.state.stationLayoutActive) {
      // Regla estricta de Supervivencia Online: todo jugador comienza en Nivel 1 limpio
      this.progression.resetPlayerToSurvivalLevelOne(this.state, player);
      this.survivalEngine.registerPlayer(
        this.state,
        client.sessionId,
        appliedSkinId,
        appliedTrailId
      );
      this.mecaCombatSystem.registerPlayer({
        state: this.state,
        player,
        accountId: verifiedAuth ? verifiedAuth.account.accountId : null,
        authoritativeMecaState: authoritativeAccountMeca,
        cosmetics: this.progression.getCosmeticModifiersForMeca(client.sessionId),
        currentTimeMs: this.simulationElapsedMs,
      });
    }

    if (this.state.phase === 'WAITING') {
      this.rebalanceWaitingSpawnPositions();
    } else {
      // Si se une durante la campaña activa, siempre comienza pilotando su nave en el espacio exterior
      if (this.state.stationLayoutActive) {
        this.placePlayerInExteriorShipForCampaign(
          player,
          Math.max(0, player.assignedBayIndex)
        );
      }
      // Protección inicial autoritativa de 3s al entrar por primera vez a una partida activa
      this.progression.grantInitialEntryProtectionOnce(this.state, player);
      this.simulation.clearInput(player.sessionId);
      client.send(PHASE1_MESSAGE_TYPES.MATCH_STARTED, {
        roomCode: this.state.roomCode,
        startedAtMs: Date.now(),
      });
    }

    await this.syncRoomMetadata();
  }

  public onDrop(client: Client, _code?: number): void {
    const sessionId = client.sessionId;
    const player = this.state.players.get(sessionId);
    if (!player) return;

    // Detener inmediatamente entrada residual para evitar movimiento fantasma en cortes móviles
    this.simulation.clearInput(sessionId);
    player.connected = false;
    player.vx = 0;
    player.vy = 0;
    player.combatBlocked = false;

    if (
      this.state.phase === 'IN_GAME' &&
      this.reconnectionGraceSeconds > 0
    ) {
      if (this.state.hostSessionId === sessionId) {
        this.reassignHost();
      }
      const deferred = this.allowReconnection(
        client,
        this.reconnectionGraceSeconds
      );
      this.pendingReconnections.set(sessionId, deferred);
      void deferred
        .catch(() => {
          // Expiración gestionada automáticamente por onLeave()
        })
        .finally(() => {
          if (this.pendingReconnections.get(sessionId) === deferred) {
            this.pendingReconnections.delete(sessionId);
          }
        });
    }
  }

  public onReconnect(client: Client): void {
    const sessionId = client.sessionId;
    this.pendingReconnections.delete(sessionId);
    const pendingCleanup = this.pendingDisconnectCleanup.get(sessionId);
    if (pendingCleanup) {
      pendingCleanup.clear();
      this.pendingDisconnectCleanup.delete(sessionId);
    }

    const player = this.state.players.get(sessionId);
    if (!player) return;

    player.connected = true;
    player.vx = 0;
    player.vy = 0;
    this.simulation.clearInput(sessionId);

    if (
      !this.state.hostSessionId ||
      !this.state.players.has(this.state.hostSessionId)
    ) {
      this.reassignHost();
    }
    void this.syncRoomMetadata();
  }

  public async onLeave(client: Client, code?: number): Promise<void> {
    const sessionId = client.sessionId;
    this.pendingReconnections.delete(sessionId);
    const player = this.state.players.get(sessionId);
    if (!player) {
      return;
    }

    this.inputRateLimiter.remove(sessionId);
    this.simulation.clearInput(sessionId);
    this.progression.releasePlayerMedicalPod(this.state, sessionId);

    // Guardado inmediato al salir o desconectarse para cuentas autenticadas
    if (this.state.stationLayoutActive) {
      await this.accountAutosave.flushPlayerProgress(
        this.state,
        sessionId,
        this.progression,
        true
      );
    }
    await this.persistSurvivalRecordForSession(sessionId);

    const isConsented = code === CloseCode.CONSENTED;
    const isInWaitingRoom = this.state.phase === 'WAITING';
    const noConnectedClientsLeft = this.clients.length === 0;

    if (isConsented || isInWaitingRoom || noConnectedClientsLeft) {
      this.removePlayerCompletely(sessionId);
      await this.syncRoomMetadata();
      return;
    }

    // Desconexión definitiva tras expirar reconexión o caída abrupta sin gracia:
    player.connected = false;
    player.isHost = false;
    player.combatBlocked = false;
    player.vx = 0;
    player.vy = 0;
    if (!this.state.stationLayoutActive) {
      this.mecaCombatSystem.onPlayerDisconnected(this.state, sessionId);
    }

    if (this.state.hostSessionId === sessionId) {
      this.reassignHost();
    }

    const existingTimer = this.pendingDisconnectCleanup.get(sessionId);
    existingTimer?.clear();

    const cleanupHandle = this.clock.setTimeout(() => {
      this.pendingDisconnectCleanup.delete(sessionId);
      this.removePlayerCompletely(sessionId);
      void this.syncRoomMetadata();
    }, this.serverConfig.disconnectGraceMsInGame);

    this.pendingDisconnectCleanup.set(sessionId, cleanupHandle);
    await this.syncRoomMetadata();
  }

  public async onDispose(): Promise<void> {
    this.pendingReconnections.forEach((deferred) => {
      try {
        deferred.reject();
      } catch {
        // Ignorar si ya fue resuelta
      }
    });
    this.pendingReconnections.clear();

    const flushPromises: Promise<unknown>[] = [];
    this.state?.players.forEach((_p, sid) => {
      if (this.accountAutosave.isSessionTracked(sid)) {
        flushPromises.push(
          this.accountAutosave.flushPlayerProgress(
            this.state,
            sid,
            this.progression,
            true
          )
        );
      }
      flushPromises.push(this.persistSurvivalRecordForSession(sid));
    });
    if (flushPromises.length > 0) {
      await Promise.allSettled(flushPromises);
    }

    this.pendingDisconnectCleanup.forEach((timer) => timer.clear());
    this.pendingDisconnectCleanup.clear();
    this.bayOwnerByIndex.clear();
    this.inputRateLimiter.clear();
    this.mecaEquipRateLimiter.clear();
    this.mecaCombatSystem.clear(this.state);
    this.simulation.clear();
    this.progression.clear();
    this.worldSimulation.clear();
    this.accountAutosave.clear();
    RoomCodeRegistry.releaseRoom(this.roomId);
  }

  private registerMessageHandlers(): void {
    this.onMessage(
      PHASE1_MESSAGE_TYPES.START_MATCH,
      async (client: Client) => {
        if (this.state.phase !== 'WAITING') {
          this.sendRoomError(
            client,
            'MATCH_ALREADY_STARTED',
            'La partida ya está en curso.'
          );
          return;
        }

        if (client.sessionId !== this.state.hostSessionId) {
          this.sendRoomError(
            client,
            'NOT_HOST',
            'Solo el anfitrión de la sala puede iniciar la partida.'
          );
          return;
        }

        this.state.phase = 'IN_GAME';
        if (this.state.stationLayoutActive) {
          this.progression.campaignSystem.startCampaignForStation(this.state);
          let spawnIdx = 0;
          this.state.players.forEach((p) => {
            this.placePlayerInExteriorShipForCampaign(p, spawnIdx);
            spawnIdx += 1;
          });
        } else {
          this.state.players.forEach((p) => {
            this.progression.resetPlayerToSurvivalLevelOne(this.state, p);
          });
          this.rebalanceWaitingSpawnPositions();
        }
        // Protección inicial autoritativa de 3s para cada jugador que entra por primera vez a la partida
        this.state.players.forEach((p) => {
          this.progression.grantInitialEntryProtectionOnce(this.state, p);
          this.simulation.clearInput(p.sessionId);
        });
        // No bloquear la sala al iniciar: se permite la entrada de nuevos jugadores
        // durante la partida mientras haya menos de maxPlayers (8 jugadores).
        await this.syncRoomMetadata();

        this.broadcast(PHASE1_MESSAGE_TYPES.MATCH_STARTED, {
          roomCode: this.state.roomCode,
          startedAtMs: Date.now(),
        });
      }
    );

    this.onMessage(
      PHASE1_MESSAGE_TYPES.PLAYER_INPUT,
      (client: Client, rawMessage: unknown) => {
        if (this.state.phase !== 'IN_GAME') {
          return;
        }

        const player = this.state.players.get(client.sessionId);
        if (!player || !player.connected) {
          return;
        }

        if (!this.inputRateLimiter.allow(client.sessionId)) {
          return;
        }

        const validated = validatePlayerInputPayload(rawMessage);
        if (!validated.ok || !validated.data) {
          return;
        }

        if (getInitialProtectionRemainingMs(this.state, player.sessionId) > 0) {
          this.simulation.acknowledgeSeqOnly(client.sessionId, validated.data.seq);
          if (validated.data.seq > player.lastProcessedSeq) {
            player.lastProcessedSeq = validated.data.seq;
          }
          return;
        }

        this.simulation.recordInput(client.sessionId, validated.data);
      }
    );

    this.onMessage(
      PHASE1_MESSAGE_TYPES.SELECT_EVOLUTION,
      (client: Client, rawMessage: unknown) => {
        if (this.state.phase !== 'IN_GAME') return;
        const player = this.state.players.get(client.sessionId);
        if (!player || !player.connected) return;

        const validated = validateSelectEvolutionPayload(rawMessage);
        if (!validated.ok || !validated.data) return;

        const result = this.progression.selectEvolution(
          player,
          validated.data.evolutionId,
          this.state
        );
        client.send(PHASE1_MESSAGE_TYPES.EVOLUTION_RESULT, result);
      }
    );

    this.onMessage(
      PHASE1_MESSAGE_TYPES.MECA_EQUIP_PRESET,
      async (client: Client, rawMessage: unknown) => {
        const player = this.state.players.get(client.sessionId);
        if (!player || !player.connected) return;

        if (!this.mecaEquipRateLimiter.allow(client.sessionId)) {
          this.sendActionFeedback(player.sessionId, {
            scope: 'MECA',
            accepted: false,
            message: 'Demasiados cambios de diseño MECA seguidos. Espera unos segundos.',
          });
          return;
        }

        const validated = validateMecaEquipPresetPayload(rawMessage);
        if (!validated.ok || !validated.data) {
          this.sendActionFeedback(player.sessionId, {
            scope: 'MECA',
            accepted: false,
            message:
              validated.reason ?? 'Solicitud de equipamiento MECA rechazada.',
          });
          return;
        }

        const accountId =
          this.authenticatedAccountIdBySession.get(client.sessionId) ?? null;
        let freshMecaState:
          | import('../../shared/meca/MecaTypes').AccountMecaState
          | null = null;
        if (accountId) {
          try {
            const freshProgress =
              await this.authService.getAccountProgress(accountId);
            freshMecaState = freshProgress.meca ?? null;
          } catch {
            freshMecaState = null;
          }
        }

        const currentPlayer = this.state.players.get(client.sessionId);
        if (!currentPlayer || !currentPlayer.connected) return;

        const outcome = this.mecaCombatSystem.requestEquipPreset({
          state: this.state,
          player: currentPlayer,
          presetId: validated.data.presetId,
          freshAccountMecaState: freshMecaState,
          currentTimeMs: this.simulationElapsedMs,
        });

        this.sendActionFeedback(currentPlayer.sessionId, {
          scope: 'MECA',
          accepted: outcome.accepted,
          message: outcome.message,
        });

        if (outcome.accepted) {
          this.broadcastCombatEvent({
            kind: 'MECA_LOADOUT_UPDATED',
            sessionId: currentPlayer.sessionId,
            x: Math.round(currentPlayer.x),
            y: Math.round(currentPlayer.y),
            mecaPresetId: outcome.presetId,
            mecaChassisId: outcome.chassisId,
          });
        }
      }
    );

    this.onMessage(PHASE1_MESSAGE_TYPES.ACTIVATE_PARRY, (client: Client) => {
      if (this.state.phase !== 'IN_GAME') return;
      const player = this.state.players.get(client.sessionId);
      if (
        !player ||
        !player.connected ||
        getInitialProtectionRemainingMs(this.state, player.sessionId) > 0
      ) {
        return;
      }
      if (player.controlMode === 'PILOT') {
        this.progression.pilotCombatSystem.tryActivateParry(player);
      } else {
        this.progression.activateParry(player);
      }
    });

    this.onMessage(
      PHASE1_MESSAGE_TYPES.ACTIVATE_ABILITY,
      (client: Client, rawMessage: unknown) => {
        if (this.state.phase !== 'IN_GAME') return;
        const player = this.state.players.get(client.sessionId);
        if (
          !player ||
          !player.connected ||
          getInitialProtectionRemainingMs(this.state, player.sessionId) > 0
        ) {
          return;
        }
        const validated = validateActivateAbilityPayload(rawMessage);
        if (!validated.ok || !validated.data) return;
        const input = this.simulation.getInputState(client.sessionId);
        const hintMoveX = validated.data.moveX ?? input?.moveX ?? 0;
        const hintMoveY = validated.data.moveY ?? input?.moveY ?? 0;
        this.progression.activateSpecialAbility(this.state, player, {
          moveX: hintMoveX,
          moveY: hintMoveY,
        });
      }
    );

    this.onMessage(
      PHASE1_MESSAGE_TYPES.ACTIVATE_AUX_SKILL,
      (client: Client, rawMessage: unknown) => {
        if (this.state.phase !== 'IN_GAME') return;
        const player = this.state.players.get(client.sessionId);
        if (
          !player ||
          !player.connected ||
          getInitialProtectionRemainingMs(this.state, player.sessionId) > 0
        ) {
          return;
        }

        const validated = validateActivateAuxSkillPayload(rawMessage);
        if (!validated.ok || !validated.data) return;

        this.progression.activateAuxiliarySkill(
          this.state,
          player,
          validated.data.slotKey
        );
      }
    );

    this.onMessage(
      PHASE1_MESSAGE_TYPES.STATION_REPAIR,
      (client: Client, rawMessage: unknown) => {
        if (this.state.phase !== 'IN_GAME') return;
        const player = this.state.players.get(client.sessionId);
        if (!player || !player.connected) return;

        const validated = validateStationRepairPayload(rawMessage);
        if (!validated.ok || !validated.data) {
          this.sendActionFeedback(player.sessionId, {
            scope: 'STATION',
            accepted: false,
            message: validated.reason ?? 'Solicitud de reparación inválida.',
          });
          return;
        }

        this.progression.repairAtStation(
          player,
          validated.data.mode,
          this.state
        );
      }
    );

    this.onMessage(
      PHASE1_MESSAGE_TYPES.STATION_BUY_SKILL,
      (client: Client, rawMessage: unknown) => {
        if (this.state.phase !== 'IN_GAME') return;
        const player = this.state.players.get(client.sessionId);
        if (!player || !player.connected) return;

        const validated = validateStationBuySkillPayload(rawMessage);
        if (!validated.ok || !validated.data) {
          this.sendActionFeedback(player.sessionId, {
            scope: 'STATION',
            accepted: false,
            message: validated.reason ?? 'Solicitud de compra inválida.',
          });
          return;
        }

        this.progression.buyAuxiliarySkill(
          player,
          validated.data.skillId,
          this.state
        );
      }
    );

    this.onMessage(
      PHASE1_MESSAGE_TYPES.EQUIP_AUX_SKILL,
      (client: Client, rawMessage: unknown) => {
        if (this.state.phase !== 'IN_GAME') return;
        const player = this.state.players.get(client.sessionId);
        if (!player || !player.connected) return;

        const validated = validateEquipAuxSkillPayload(rawMessage);
        if (!validated.ok || !validated.data) {
          this.sendActionFeedback(player.sessionId, {
            scope: 'STATION',
            accepted: false,
            message: validated.reason ?? 'Solicitud de equipamiento inválida.',
          });
          return;
        }

        this.progression.equipAuxiliarySkill(
          player,
          validated.data.slotKey,
          validated.data.skillId,
          this.state
        );
      }
    );

    this.onMessage(
      PHASE1_MESSAGE_TYPES.SET_COMBAT_BLOCKED,
      (client: Client, rawMessage: unknown) => {
        if (this.state.phase !== 'IN_GAME') return;
        const player = this.state.players.get(client.sessionId);
        if (!player || !player.connected) return;

        const validated = validateSetCombatBlockedPayload(rawMessage);
        if (!validated.ok || !validated.data) return;

        player.combatBlocked = validated.data.blocked;
        if (validated.data.blocked) {
          this.simulation.clearInput(client.sessionId);
        }
      }
    );

    this.onMessage(
      PHASE1_MESSAGE_TYPES.PLAYER_TOGGLE_EMBARK,
      (client: Client, rawMessage: unknown) => {
        this.handlePlayerToggleEmbark(client, rawMessage);
      }
    );

    this.onMessage(
      PHASE1_MESSAGE_TYPES.HANGAR_REALIGN_SHIP,
      (client: Client, rawMessage: unknown) => {
        if (this.state.phase !== 'IN_GAME') return;
        const player = this.state.players.get(client.sessionId);
        if (!player || !player.connected) return;
        if (getInitialProtectionRemainingMs(this.state, player.sessionId) > 0) {
          this.sendActionFeedback(player.sessionId, {
            scope: 'STATION',
            accepted: false,
            message:
              'Protección inicial activa: espera a que finalice el bloqueo de entrada.',
          });
          return;
        }

        const validated = validateHangarRealignShipPayload(rawMessage);
        if (!validated.ok || !validated.data) {
          this.sendActionFeedback(player.sessionId, {
            scope: 'STATION',
            accepted: false,
            message:
              validated.reason ?? 'Solicitud de realineación de bahía inválida.',
          });
          return;
        }

        this.progression.realignShipInBay(
          this.state,
          player,
          this.bayOwnerByIndex,
          (sessionId) => this.simulation.clearInput(sessionId)
        );
      }
    );

    this.onMessage(
      PHASE1_MESSAGE_TYPES.WORKSHOP_SET_CALIBRATION,
      (client: Client, rawMessage: unknown) => {
        if (this.state.phase !== 'IN_GAME') return;
        const player = this.state.players.get(client.sessionId);
        if (!player || !player.connected) return;

        const validated = validateWorkshopSetCalibrationPayload(rawMessage);
        if (!validated.ok || !validated.data) {
          this.sendActionFeedback(player.sessionId, {
            scope: 'STATION',
            accepted: false,
            message:
              validated.reason ?? 'Solicitud de calibración de nave inválida.',
          });
          return;
        }

        this.progression.setCalibrationProfile(
          this.state,
          player,
          validated.data.profileId
        );
      }
    );

    this.onMessage(
      PHASE1_MESSAGE_TYPES.REACTOR_SET_CIRCUIT,
      (client: Client, rawMessage: unknown) => {
        if (this.state.phase !== 'IN_GAME') return;
        const player = this.state.players.get(client.sessionId);
        if (!player || !player.connected) return;

        const validated = validateReactorSetCircuitPayload(rawMessage);
        if (!validated.ok || !validated.data) {
          this.sendActionFeedback(player.sessionId, {
            scope: 'STATION',
            accepted: false,
            message:
              validated.reason ?? 'Solicitud de circuito del reactor inválida.',
          });
          return;
        }

        this.progression.setReactorCircuitLevel(
          this.state,
          player,
          validated.data.circuitId,
          validated.data.level
        );
      }
    );

    this.onMessage(
      PHASE1_MESSAGE_TYPES.REACTOR_ACTION,
      (client: Client, rawMessage: unknown) => {
        if (this.state.phase !== 'IN_GAME') return;
        const player = this.state.players.get(client.sessionId);
        if (!player || !player.connected) return;

        const validated = validateReactorActionPayload(rawMessage);
        if (!validated.ok || !validated.data) {
          this.sendActionFeedback(player.sessionId, {
            scope: 'STATION',
            accepted: false,
            message:
              validated.reason ?? 'Solicitud de acción del reactor inválida.',
          });
          return;
        }

        this.progression.executeReactorAction(
          this.state,
          player,
          validated.data.action
        );
      }
    );

    this.onMessage(
      PHASE1_MESSAGE_TYPES.SECURITY_SET_DOOR,
      (client: Client, rawMessage: unknown) => {
        if (this.state.phase !== 'IN_GAME') return;
        const player = this.state.players.get(client.sessionId);
        if (!player || !player.connected) return;

        const validated = validateSecuritySetDoorPayload(rawMessage);
        if (!validated.ok || !validated.data) {
          this.sendActionFeedback(player.sessionId, {
            scope: 'STATION',
            accepted: false,
            message:
              validated.reason ?? 'Solicitud de control de puerta inválida.',
          });
          return;
        }

        this.progression.setSecurityDoorMode(
          this.state,
          player,
          validated.data
        );
      }
    );

    this.onMessage(
      PHASE1_MESSAGE_TYPES.SECURITY_SET_SYSTEM,
      (client: Client, rawMessage: unknown) => {
        if (this.state.phase !== 'IN_GAME') return;
        const player = this.state.players.get(client.sessionId);
        if (!player || !player.connected) return;

        const validated = validateSecuritySetSystemPayload(rawMessage);
        if (!validated.ok || !validated.data) {
          this.sendActionFeedback(player.sessionId, {
            scope: 'STATION',
            accepted: false,
            message:
              validated.reason ??
              'Solicitud de sistema de seguridad inválida.',
          });
          return;
        }

        this.progression.setSecuritySystemState(
          this.state,
          player,
          validated.data
        );
      }
    );

    this.onMessage(
      PHASE1_MESSAGE_TYPES.INFIRMARY_ACTION,
      (client: Client, rawMessage: unknown) => {
        if (this.state.phase !== 'IN_GAME') return;
        const player = this.state.players.get(client.sessionId);
        if (!player || !player.connected) return;

        const validated = validateInfirmaryActionPayload(rawMessage);
        if (!validated.ok || !validated.data) {
          this.sendActionFeedback(player.sessionId, {
            scope: 'STATION',
            accepted: false,
            message:
              validated.reason ??
              'Solicitud de acción de Enfermería inválida.',
          });
          return;
        }

        this.progression.executeInfirmaryAction(
          this.state,
          player,
          validated.data
        );
      }
    );

    this.onMessage(
      PHASE1_MESSAGE_TYPES.ARSENAL_ACTION,
      (client: Client, rawMessage: unknown) => {
        if (this.state.phase !== 'IN_GAME') return;
        const player = this.state.players.get(client.sessionId);
        if (!player || !player.connected) return;

        const validated = validateArsenalActionPayload(rawMessage);
        if (!validated.ok || !validated.data) {
          this.sendActionFeedback(player.sessionId, {
            scope: 'STATION',
            accepted: false,
            message:
              validated.reason ?? 'Solicitud de acción de Arsenal inválida.',
          });
          return;
        }

        this.progression.executeArsenalAction(
          this.state,
          player,
          validated.data
        );
      }
    );

    this.onMessage(
      PHASE1_MESSAGE_TYPES.LABORATORY_ACTION,
      (client: Client, rawMessage: unknown) => {
        if (this.state.phase !== 'IN_GAME') return;
        const player = this.state.players.get(client.sessionId);
        if (!player || !player.connected) return;

        const validated = validateLaboratoryActionPayload(rawMessage);
        if (!validated.ok || !validated.data) {
          this.sendActionFeedback(player.sessionId, {
            scope: 'STATION',
            accepted: false,
            message:
              validated.reason ??
              'Solicitud de acción del Laboratorio inválida.',
          });
          return;
        }

        this.progression.executeLaboratoryAction(
          this.state,
          player,
          validated.data
        );
      }
    );

    this.onMessage(
      PHASE1_MESSAGE_TYPES.COMMUNICATIONS_ACTION,
      (client: Client, rawMessage: unknown) => {
        if (this.state.phase !== 'IN_GAME') return;
        const player = this.state.players.get(client.sessionId);
        if (!player || !player.connected) return;

        const validated = validateCommunicationsActionPayload(rawMessage);
        if (!validated.ok || !validated.data) {
          this.sendActionFeedback(player.sessionId, {
            scope: 'STATION',
            accepted: false,
            message:
              validated.reason ??
              'Solicitud de acción de Comunicaciones inválida.',
          });
          return;
        }

        this.progression.executeCommunicationsAction(
          this.state,
          player,
          validated.data
        );
      }
    );

    this.onMessage(
      PHASE1_MESSAGE_TYPES.OPERATIONS_ACTION,
      (client: Client, rawMessage: unknown) => {
        if (this.state.phase !== 'IN_GAME') return;
        const player = this.state.players.get(client.sessionId);
        if (!player || !player.connected) return;

        const validated = validateOperationsActionPayload(rawMessage);
        if (!validated.ok || !validated.data) {
          this.sendActionFeedback(player.sessionId, {
            scope: 'STATION',
            accepted: false,
            message:
              validated.reason ??
              'Solicitud de acción del Centro de Operaciones inválida.',
          });
          return;
        }

        this.progression.executeOperationsAction(
          this.state,
          player,
          validated.data
        );
      }
    );

    this.onMessage(
      PHASE1_MESSAGE_TYPES.PILOT_COMBAT_ACTION,
      (client: Client, rawMessage: unknown) => {
        if (this.state.phase !== 'IN_GAME') return;
        const player = this.state.players.get(client.sessionId);
        if (
          !player ||
          !player.connected ||
          getInitialProtectionRemainingMs(this.state, player.sessionId) > 0
        ) {
          return;
        }

        const validated = validatePilotCombatActionPayload(rawMessage);
        if (!validated.ok || !validated.data) {
          this.sendActionFeedback(player.sessionId, {
            scope: 'STATION',
            accepted: false,
            message:
              validated.reason ??
              'Solicitud de acción de combate terrestre inválida.',
          });
          return;
        }

        this.progression.pilotCombatSystem.handlePilotCombatAction(
          this.state,
          player,
          validated.data
        );
      }
    );

    this.onMessage(
      PHASE1_MESSAGE_TYPES.SHIP_COMBAT_ACTION,
      (client: Client, rawMessage: unknown) => {
        if (this.state.phase !== 'IN_GAME') return;
        const player = this.state.players.get(client.sessionId);
        if (
          !player ||
          !player.connected ||
          getInitialProtectionRemainingMs(this.state, player.sessionId) > 0
        ) {
          return;
        }

        const validated = validateShipCombatActionPayload(rawMessage);
        if (!validated.ok || !validated.data) {
          this.sendActionFeedback(player.sessionId, {
            scope: 'ABILITY',
            accepted: false,
            message:
              validated.reason ??
              'Solicitud de acción de combate de nave inválida.',
          });
          return;
        }

        this.worldSimulation.handleShipCombatAction(
          this.state,
          player,
          validated.data,
          this.progression
        );
      }
    );

    this.onMessage(
      PHASE1_MESSAGE_TYPES.INVASION_ACTION,
      (client: Client, rawMessage: unknown) => {
        if (this.state.phase !== 'IN_GAME') return;
        const player = this.state.players.get(client.sessionId);
        if (!player || !player.connected) return;

        const validated = validateInvasionActionPayload(rawMessage);
        if (!validated.ok || !validated.data) {
          this.sendActionFeedback(player.sessionId, {
            scope: 'STATION',
            accepted: false,
            message:
              validated.reason ??
              'Solicitud de invasión/defensa inválida.',
          });
          return;
        }

        this.progression.executeInvasionAction(
          this.state,
          player,
          validated.data
        );
      }
    );

    this.onMessage(
      PHASE1_MESSAGE_TYPES.MISSION_PROGRESSION_ACTION,
      (client: Client, rawMessage: unknown) => {
        if (this.state.phase !== 'IN_GAME') return;
        const player = this.state.players.get(client.sessionId);
        if (!player || !player.connected) return;

        const validated = validateMissionProgressionActionPayload(rawMessage);
        if (!validated.ok || !validated.data) {
          this.sendActionFeedback(player.sessionId, {
            scope: 'STATION',
            accepted: false,
            message:
              validated.reason ??
              'Solicitud de misiones y progresión inválida.',
          });
          return;
        }

        this.progression.executeMissionProgressionAction(
          this.state,
          player,
          validated.data
        );
      }
    );

    this.onMessage(
      PHASE1_MESSAGE_TYPES.CAMPAIGN_ACTION,
      (client: Client, rawMessage: unknown) => {
        if (this.state.phase !== 'IN_GAME') return;
        const player = this.state.players.get(client.sessionId);
        if (!player || !player.connected) return;

        const validated = validateCampaignActionPayload(rawMessage);
        if (!validated.ok || !validated.data) {
          this.sendActionFeedback(player.sessionId, {
            scope: 'STATION',
            accepted: false,
            message:
              validated.reason ?? 'Solicitud de acción de campaña inválida.',
          });
          return;
        }

        this.progression.executeCampaignAction(
          this.state,
          player,
          validated.data
        );
      }
    );
  }

  /**
   * Sitúa a un jugador pilotando su propia nave (`SHIP`, `isShipDocked = false`)
   * en el ESPACIO EXTERIOR cerca de Aegis-Hex para el inicio de la campaña cooperativa.
   */
  private placePlayerInExteriorShipForCampaign(
    player: PlayerSchema,
    slotIndex: number
  ): void {
    const exteriorSpawn = getCampaignExteriorShipSpawn(slotIndex);

    player.controlMode = 'SHIP';
    player.isShipDocked = false;
    player.x = exteriorSpawn.x;
    player.y = exteriorSpawn.y;
    player.shipX = exteriorSpawn.x;
    player.shipY = exteriorSpawn.y;
    player.vx = 0;
    player.vy = 0;
    player.hullRotation = exteriorSpawn.initialAngle;
    player.aimAngle = exteriorSpawn.initialAngle;
    player.shipRotation = exteriorSpawn.initialAngle;
    if (player.economy) {
      player.economy.pilotIsBlocking = false;
      player.economy.pilotDodgeRemainingMs = 0;
      player.economy.pilotComboStep = 0;
      player.economy.pilotComboWindowRemainingMs = 0;
      player.economy.pilotAnimState = 'IDLE';
    }
    this.simulation.clearInput(player.sessionId);
    syncActiveHealthToHud(player);
  }

  private handlePlayerToggleEmbark(client: Client, rawMessage: unknown): void {
    const player = this.state.players.get(client.sessionId);
    if (!player || !player.connected) {
      return;
    }

    const sendReject = (reason: EmbarkRejectionReason, message: string): void => {
      const payload: EmbarkResultPayload = {
        accepted: false,
        controlMode: (player.controlMode === 'PILOT'
          ? 'PILOT'
          : 'SHIP') as PlayerControlMode,
        isShipDocked: player.isShipDocked,
        assignedBayIndex: player.assignedBayIndex,
        reason,
        message,
      };
      client.send(PHASE1_MESSAGE_TYPES.EMBARK_RESULT, payload);
      this.sendActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: false,
        message,
      });
    };

    const validated = validateToggleEmbarkPayload(rawMessage as PlayerToggleEmbarkPayload);
    if (!validated.ok) {
      sendReject(
        'INVALID_PAYLOAD',
        'Solicitud de embarque/desembarque inválida.'
      );
      return;
    }

    if (this.state.phase !== 'IN_GAME') {
      sendReject(
        'NOT_IN_GAME',
        'Solo puedes embarcar o desembarcar con la partida iniciada.'
      );
      return;
    }

    if (player.isDefeated) {
      sendReject('PLAYER_DEFEATED', 'No puedes cambiar de modo mientras reapareces.');
      return;
    }

    if (getInitialProtectionRemainingMs(this.state, player.sessionId) > 0) {
      sendReject(
        'COMBAT_BLOCKED',
        'Protección inicial activa: espera a que finalice el bloqueo de entrada.'
      );
      return;
    }

    if (player.combatBlocked) {
      sendReject(
        'COMBAT_BLOCKED',
        'Cierra el menú activo antes de embarcar o desembarcar.'
      );
      return;
    }

    const bayIndex = player.assignedBayIndex;
    if (
      !Number.isInteger(bayIndex) ||
      bayIndex < 0 ||
      bayIndex >= HANGAR_BAYS.length ||
      this.bayOwnerByIndex.get(bayIndex) !== player.sessionId
    ) {
      sendReject('INVALID_BAY', 'No tienes una bahía válida asignada.');
      return;
    }

    const currentMode: PlayerControlMode =
      player.controlMode === 'PILOT' ? 'PILOT' : 'SHIP';

    if (validated.action === 'DISEMBARK' && currentMode === 'PILOT') {
      sendReject('ALREADY_IN_TARGET_MODE', 'Ya estás caminando como piloto.');
      return;
    }
    if (validated.action === 'EMBARK' && currentMode === 'SHIP') {
      sendReject('ALREADY_IN_TARGET_MODE', 'Ya estás pilotando tu nave.');
      return;
    }

    const bay = getHangarBayByIndex(bayIndex);

    if (currentMode === 'SHIP') {
      if (
        !this.progression.campaignSystem.isHangarKeyGranted() ||
        this.progression.campaignSystem.isHangarShieldLockedForShips()
      ) {
        sendReject(
          'SHIP_OUT_OF_BAY_RANGE',
          'El Hangar está sellado: derrota a 3 enemigos en el espacio exterior para conseguir la llave.'
        );
        return;
      }

      const speedPxPerSec = Math.hypot(player.vx, player.vy);
      if (speedPxPerSec > MAX_DISEMBARK_SPEED_PX_PER_SEC) {
        sendReject(
          'SHIP_TOO_FAST',
          'Reduce la velocidad de la nave antes de desembarcar en tu bahía.'
        );
        return;
      }

      if (!isShipInDisembarkRangeOfBay(player.x, player.y, bayIndex)) {
        sendReject(
          'SHIP_OUT_OF_BAY_RANGE',
          `Aproxima tu nave a tu bahía asignada (${bay.code}) en el Hangar para desembarcar.`
        );
        return;
      }

      // Estacionar nave en coordenadas exactas de su bahía y desplegar piloto a pie
      player.shipX = bay.shipX;
      player.shipY = bay.shipY;
      player.shipRotation = bay.shipRotationRad;
      player.isShipDocked = true;
      player.controlMode = 'PILOT';
      player.x = bay.pilotSpawnX;
      player.y = bay.pilotSpawnY;
      player.vx = 0;
      player.vy = 0;
      player.hullRotation = -Math.PI / 2;
      player.aimAngle = -Math.PI / 2;
      player.economy.pilotIsBlocking = false;
      player.economy.pilotDodgeRemainingMs = 0;
      player.economy.pilotComboStep = 0;
      player.economy.pilotComboWindowRemainingMs = 0;
      player.economy.pilotAnimState = player.economy.pilotIncapacitated
        ? 'INCAPACITATED'
        : 'IDLE';
      this.simulation.clearInput(player.sessionId);
      syncActiveHealthToHud(player);

      const acceptedPayload: EmbarkResultPayload = {
        accepted: true,
        controlMode: 'PILOT',
        isShipDocked: true,
        assignedBayIndex: bayIndex,
        message: `Desembarcado en bahía ${bay.code}. Nave en reparación pasiva.`,
      };
      client.send(PHASE1_MESSAGE_TYPES.EMBARK_RESULT, acceptedPayload);
      this.sendActionFeedback(player.sessionId, {
        scope: 'STATION',
        accepted: true,
        message: acceptedPayload.message!,
      });
      this.broadcastCombatEvent({
        kind: 'PLAYER_DISEMBARKED',
        sessionId: player.sessionId,
        x: player.x,
        y: player.y,
        label: bay.code,
      });
      return;
    }

    // Transición PILOT -> SHIP
    if (player.economy.pilotIncapacitated) {
      sendReject(
        'PLAYER_DEFEATED',
        'No puedes embarcar mientras el piloto está incapacitado.'
      );
      return;
    }

    if (!isPilotNearAssignedBay(player.x, player.y, bayIndex)) {
      sendReject(
        'PILOT_OUT_OF_BAY_RANGE',
        `Acércate a tu nave en la bahía ${bay.code} para volver a abordar.`
      );
      return;
    }

    player.controlMode = 'SHIP';
    player.isShipDocked = false;
    player.x = bay.shipX;
    player.y = bay.shipY;
    player.shipX = bay.shipX;
    player.shipY = bay.shipY;
    player.hullRotation = bay.shipRotationRad;
    player.aimAngle = bay.shipRotationRad;
    player.shipRotation = bay.shipRotationRad;
    player.vx = 0;
    player.vy = 0;
    player.economy.pilotIsBlocking = false;
    player.economy.pilotDodgeRemainingMs = 0;
    player.economy.pilotReloadRemainingMs = 0;
    player.economy.pilotComboStep = 0;
    player.economy.pilotComboWindowRemainingMs = 0;
    player.economy.pilotAnimState = 'IDLE';
    this.simulation.clearInput(player.sessionId);
    syncActiveHealthToHud(player);

    const acceptedPayload: EmbarkResultPayload = {
      accepted: true,
      controlMode: 'SHIP',
      isShipDocked: false,
      assignedBayIndex: bayIndex,
      message: `A bordo de la nave en bahía ${bay.code}.`,
    };
    client.send(PHASE1_MESSAGE_TYPES.EMBARK_RESULT, acceptedPayload);
    this.sendActionFeedback(player.sessionId, {
      scope: 'STATION',
      accepted: true,
      message: acceptedPayload.message!,
    });
    this.broadcastCombatEvent({
      kind: 'PLAYER_EMBARKED',
      sessionId: player.sessionId,
      x: player.x,
      y: player.y,
      label: bay.code,
    });
  }

  private stepSimulation(deltaTimeMs: number): void {
    if (this.state.phase !== 'IN_GAME') {
      return;
    }

    // Simular Reactor (generación térmica, enfriamiento, SAFE_MODE, OVERDRIVE) y Seguridad (expiración de bloqueos)
    this.progression.stepStationSystems(this.state, deltaTimeMs);

    // Calcular puertas interiores abiertas automáticamente por proximidad de pilotos, enemigos terrestres y overrides de Seguridad
    const pilotPositions: Array<{ x: number; y: number }> = [];
    this.state.players.forEach((player) => {
      if (player.connected && !player.isDefeated && player.controlMode === 'PILOT') {
        pilotPositions.push({ x: player.x, y: player.y });
      }
    });
    const groundEnemyPositions =
      this.progression.groundEnemySystem.getActiveGroundEnemyPositions(this.state);
    const forcedOpenSet = new Set<string>(
      this.state.stationSystems.forcedOpenDoorsCsv
        ? this.state.stationSystems.forcedOpenDoorsCsv
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : []
    );
    const lockedSet = new Set<string>(
      this.state.stationSystems.lockedDoorsCsv
        ? this.state.stationSystems.lockedDoorsCsv
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : []
    );
    // Integrar puertas bloqueadas / rotas autoritativamente por la Campaña
    for (const lockedDoorId of this.progression.campaignSystem.getCampaignLockedDoorIds()) {
      lockedSet.add(lockedDoorId);
      forcedOpenSet.delete(lockedDoorId);
    }
    for (const brokenDoorId of this.progression.campaignSystem.getCampaignForcedOpenDoorIds()) {
      forcedOpenSet.add(brokenDoorId);
      lockedSet.delete(brokenDoorId);
    }
    const forcedOpenDoorIds = Array.from(forcedOpenSet);
    const lockedDoorIds = Array.from(lockedSet);
    const openDoorIds = getAutoOpenedDoorIdsForPilots(
      [...pilotPositions, ...groundEnemyPositions],
      undefined,
      forcedOpenDoorIds,
      lockedDoorIds
    );

    this.state.players.forEach((player) => {
      const inputState = this.simulation.getInputState(player.sessionId);
      if (player.controlMode === 'PILOT') {
        this.progression.pilotCombatSystem.stepPilotCombatTick(
          this.state,
          player,
          inputState
            ? {
                seq: inputState.lastSeq,
                moveX: inputState.moveX,
                moveY: inputState.moveY,
                aimAngle: inputState.aimAngle,
                isPrimaryFirePressed: inputState.isPrimaryFirePressed,
                isSecondaryFirePressed: inputState.isSecondaryFirePressed,
                isDodgeJustPressed: inputState.isDodgeJustPressed,
                isHeavyAttackJustPressed: inputState.isHeavyAttackJustPressed,
                isKickJustPressed: inputState.isKickJustPressed,
                isReloadJustPressed: inputState.isReloadJustPressed,
              }
            : undefined,
          deltaTimeMs,
          openDoorIds
        );
        this.simulation.consumeOneShotFlags(player.sessionId);
      }
      // Pasajes de brechas abiertas + obstáculos sólidos dinámicos (barreras) + polígonos sólidos
      const openBreachPassagesForStep = [
        ...this.progression.invasionSystem.getOpenBreachPassages(),
        ...this.progression.campaignSystem.getBrokenHullPassages(),
      ];
      const activeBarrierSolidRects =
        this.progression.groundEnemySystem.getActiveBarrierSolidRects();
      const solidPolygonObstacles =
        this.state.polygons.size > 0 &&
        (!this.state.stationLayoutActive ||
          !isPointInsideStationHull(player.x, player.y))
          ? this.worldSimulation.buildSolidPolygonObstacles(this.state)
          : undefined;
      const activeKinetic = this.progression.getActiveKineticImpulse(
        player.sessionId
      );
      const mecaMovement = !this.state.stationLayoutActive
        ? this.mecaCombatSystem.getPlayerMovementOverride(player.sessionId)
        : null;
      const stepResult = this.simulation.stepPlayer(player, deltaTimeMs, {
        worldWidth: this.state.worldWidth,
        worldHeight: this.state.worldHeight,
        stationLayoutActive: this.state.stationLayoutActive,
        hangarShieldLocked:
          !this.progression.campaignSystem.isHangarKeyGranted() ||
          this.progression.campaignSystem.isHangarShieldLockedForShips(),
        initialProtectionActive:
          getInitialProtectionRemainingMs(this.state, player.sessionId) > 0,
        openDoorIds,
        openBreachPassages: openBreachPassagesForStep,
        extraSolidRects: activeBarrierSolidRects,
        solidPolygons: solidPolygonObstacles,
        kineticBurst: activeKinetic
          ? {
              dirX: activeKinetic.dirX,
              dirY: activeKinetic.dirY,
              speedPxPerSec: activeKinetic.speedPxPerSec,
            }
          : null,
        mecaMovement: mecaMovement
          ? {
              maxSpeed: mecaMovement.maxSpeed,
              acceleration: mecaMovement.acceleration,
              hullTurnLerp: mecaMovement.hullTurnLerp,
              hullRadius: mecaMovement.hullRadius,
            }
          : null,
      });
      if (stepResult.hitSolidBlockIds.length > 0) {
        this.progression.applySolidBlockContactDamage(
          this.state,
          player,
          stepResult.hitSolidBlockIds
        );
      }
      if (stepResult.hitSpaceBlockImpacts.length > 0) {
        this.worldSimulation.applyPlayerSpaceBlockImpacts(
          this.state,
          player,
          stepResult.hitSpaceBlockImpacts,
          this.progression
        );
      }
      if (activeKinetic && player.controlMode === 'SHIP') {
        this.worldSimulation.applyKineticImpulseCollisionSweep(
          this.state,
          player,
          activeKinetic.dirX,
          activeKinetic.dirY,
          activeKinetic.knockbackForcePxPerSec,
          activeKinetic.collisionDamage,
          activeKinetic.hitEntityIds,
          this.progression
        );
      }
      this.progression.stepPlayerProgression(
        this.state,
        player,
        deltaTimeMs,
        this.simulation.isPrimaryFirePressed(player.sessionId)
      );
    });

    // Pasajes de brechas abiertas (invasiones + puntos de acceso rotos en Fase 3)
    const openBreachAccesses = [
      ...this.progression.invasionSystem.getOpenBreachAccesses(),
      ...this.progression.campaignSystem.getBrokenHullAccesses(),
    ];
    const openBreachPassages = [
      ...this.progression.invasionSystem.getOpenBreachPassages(),
      ...this.progression.campaignSystem.getBrokenHullPassages(),
    ];

    // Proyectiles interiores de pilotos y objetivos de entrenamiento controlados a 20 Hz
    this.progression.pilotCombatSystem.stepPilotProjectilesAndTrainingTargets(
      this.state,
      deltaTimeMs,
      openDoorIds,
      openBreachPassages
    );

    // Enemigos terrestres (perímetro exterior + infiltrados) e invasores (Etapa 5.3) a 20 Hz
    this.progression.groundEnemySystem.stepGroundEnemies(
      this.state,
      this.progression.pilotCombatSystem,
      deltaTimeMs,
      openDoorIds,
      openBreachAccesses
    );

    // Campaña cooperativa online (Fase 1 -> Fase 2 -> Fase 3 y puntos de acceso)
    this.progression.campaignSystem.stepCampaign(this.state, deltaTimeMs);

    // Sistema dinámico de invasiones, emergencias, sabotajes y objetivos cooperativos (Etapa 5.3)
    this.progression.invasionSystem.stepInvasion(this.state, deltaTimeMs);

    // Sistema de misiones, operaciones multifase, contratos y reputación Aegis-Hex (Etapa 5.4)
    this.progression.missionProgressionSystem.stepSimulation(
      this.state,
      deltaTimeMs
    );

    // IA enemiga exterior y disparos enemigos a 20 Hz (autoridad del servidor)
    this.worldSimulation.stepEnemiesAI(
      this.state,
      this.progression,
      deltaTimeMs
    );

    // Proyectiles (aliados y enemigos) e impactos a 20 Hz para respuesta táctil precisa
    this.worldSimulation.stepProjectilesAndCombat(
      this.state,
      this.progression,
      deltaTimeMs
    );

    // Cooldowns de ataque láser cuerpo a cuerpo de nave y lanzadores tácticos (Granadas/Minas Aturdidoras)
    this.worldSimulation.stepShipCombatTimersAndDeployables(
      this.state,
      this.progression,
      deltaTimeMs
    );

    // Autoguardado periódico eficiente para cuentas autenticadas (Etapa 6 · Spark-friendly)
    this.accountAutosave.stepPeriodicAutosave(
      this.state,
      this.progression,
      deltaTimeMs
    );

    // Motor autoritativo de oleadas, drops físicos, orbes y subsistemas MECA en Supervivencia Online
    if (!this.state.stationLayoutActive) {
      this.simulationElapsedMs += Math.max(0, deltaTimeMs);
      this.mecaCombatSystem.stepAutonomousSubsystems({
        state: this.state,
        deltaMs: deltaTimeMs,
        currentTimeMs: this.simulationElapsedMs,
        targets: this.worldSimulation.collectMecaTargets(this.state),
        onDamageHit: (hit) => {
          this.worldSimulation.applyAuthoritativeMecaSubsystemHit(
            this.state,
            hit,
            this.progression
          );
        },
        emitCombatEvent: (ev) => {
          this.broadcastCombatEvent(ev);
        },
      });
      this.survivalEngine.step(this.state, deltaTimeMs);
    }

    // Deriva continua de bloques espaciales (30 Hz) y pasada final anti-solapamiento tras deriva
    // (sin acumulador de 100 ms: empuje, fricción y deriva se sincronizan suavemente en cada parche)
    this.worldSimulation.stepWorld(this.state, deltaTimeMs);
    this.worldSimulation.resolvePostDriftSolidBlockContacts(
      this.state,
      this.progression
    );
  }

  /**
   * Reinicio autoritativo completo de Supervivencia Online tras morir TODOS los jugadores de la sala:
   * - Registra el récord alcanzado antes de limpiar métricas.
   * - Limpia enemigos, proyectiles y desplegables activos.
   * - Restablece a TODOS los jugadores estrictamente a Nivel 1, chasis base, HP al máximo
   *   y posición limpia en el anillo de Zona Segura con protección inicial de reentrada.
   */
  private handleSurvivalTeamWipeReset(state: ArenaRoomState): void {
    if (state.stationLayoutActive) return;

    state.players.forEach((_p, sid) => {
      void this.persistSurvivalRecordForSession(sid);
    });

    this.worldSimulation.clearSurvivalCombatEntities(state, this.progression);

    state.players.forEach((player, sid) => {
      this.simulation.clearInput(sid);
      this.progression.resetPlayerToSurvivalLevelOne(state, player, {
        grantSpawnProtection: true,
      });
    });

    this.rebalanceWaitingSpawnPositions();

    state.players.forEach((player) => {
      this.broadcastCombatEvent({
        kind: 'PLAYER_RESPAWNED',
        sessionId: player.sessionId,
        x: player.x,
        y: player.y,
        label: 'REINICIO · OLEADA 1 · NIVEL 1',
      });
      this.sendActionFeedback(player.sessionId, {
        scope: 'RESOURCE',
        accepted: true,
        message: 'Todos los pilotos cayeron. Reiniciando desde Oleada 1 · Nivel 1.',
      });
    });
  }

  private async persistSurvivalRecordForSession(sessionId: string): Promise<void> {
    if (!this.state || this.state.stationLayoutActive) return;
    const accountId = this.authenticatedAccountIdBySession.get(sessionId);
    if (!accountId) return;
    const summary = this.survivalEngine.getPlayerSurvivalMatchSummary(sessionId);
    if (
      !summary ||
      (summary.enemiesDefeated <= 0 &&
        summary.wavesCompleted <= 0 &&
        summary.dropsCollected <= 0)
    ) {
      return;
    }
    try {
      await this.authService.recordSurvivalMatchResult(accountId, {
        matchId: summary.matchId,
        mode: 'ONLINE',
        waveReached: summary.waveReached,
        wavesCompleted: summary.wavesCompleted,
        score: summary.score,
        enemiesDefeated: summary.enemiesDefeated,
        bossesDefeated: summary.bossesDefeated,
        dropsCollected: summary.dropsCollected,
        orbsCollected: summary.orbsCollected,
        noDamageWaves: summary.noDamageWaves,
      });
    } catch (err) {
      console.error(
        `[Survival Online] Error guardando récord de Supervivencia para ${accountId}:`,
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  private removePlayerCompletely(sessionId: string): void {
    const pending = this.pendingDisconnectCleanup.get(sessionId);
    if (pending) {
      pending.clear();
      this.pendingDisconnectCleanup.delete(sessionId);
    }

    this.accountAutosave.untrackSession(sessionId);
    this.authenticatedAccountIdBySession.delete(sessionId);
    if (!this.state.stationLayoutActive) {
      this.survivalEngine.unregisterPlayer(this.state, sessionId);
      this.mecaCombatSystem.removePlayer(this.state, sessionId);
    }
    this.simulation.removePlayer(sessionId);
    this.progression.removePlayer(sessionId, this.state);
    this.inputRateLimiter.remove(sessionId);
    this.mecaEquipRateLimiter.remove(sessionId);
    this.releaseBayForSession(sessionId);

    const wasHost = this.state.hostSessionId === sessionId;
    this.state.players.delete(sessionId);

    if (
      this.locked &&
      this.state.players.size < this.state.maxPlayers &&
      this.clients.length < this.maxClients
    ) {
      void this.unlock();
    }

    if (wasHost) {
      this.reassignHost();
    }

    if (this.state.phase === 'WAITING') {
      this.rebalanceWaitingSpawnPositions();
    }
  }

  private allocateFreeBayIndex(sessionId: string): number | null {
    for (let i = 0; i < HANGAR_BAYS.length; i++) {
      if (this.bayOwnerByIndex.has(i)) {
        continue;
      }
      let occupiedInState = false;
      this.state.players.forEach((existing) => {
        if (existing.assignedBayIndex === i) {
          occupiedInState = true;
        }
      });
      if (!occupiedInState) {
        this.bayOwnerByIndex.set(i, sessionId);
        return i;
      }
    }
    return null;
  }

  private releaseBayForSession(sessionId: string): void {
    const toRelease: number[] = [];
    this.bayOwnerByIndex.forEach((ownerSessionId, bayIndex) => {
      if (ownerSessionId === sessionId) {
        toRelease.push(bayIndex);
      }
    });
    for (const bayIndex of toRelease) {
      this.bayOwnerByIndex.delete(bayIndex);
    }
  }

  private reassignHost(): void {
    let nextHost: PlayerSchema | null = null;
    this.state.players.forEach((candidate) => {
      candidate.isHost = false;
      if (!candidate.connected) {
        return;
      }
      if (!nextHost || candidate.joinedAtOrder < nextHost.joinedAtOrder) {
        nextHost = candidate;
      }
    });

    if (nextHost !== null) {
      const promoted = nextHost as PlayerSchema;
      promoted.isHost = true;
      this.state.hostSessionId = promoted.sessionId;
    } else {
      this.state.hostSessionId = '';
    }
  }

  private rebalanceWaitingSpawnPositions(): void {
    if (this.state.stationLayoutActive) {
      this.state.players.forEach((player) => {
        const spawn = getCampaignExteriorShipSpawn(player.assignedBayIndex);
        player.controlMode = 'SHIP';
        player.isShipDocked = false;
        player.x = spawn.x;
        player.y = spawn.y;
        player.shipX = spawn.x;
        player.shipY = spawn.y;
        player.vx = 0;
        player.vy = 0;
        player.hullRotation = spawn.initialAngle;
        player.aimAngle = spawn.initialAngle;
        player.shipRotation = spawn.initialAngle;
      });
      return;
    }

    const ordered: PlayerSchema[] = [];
    this.state.players.forEach((player) => {
      ordered.push(player);
    });
    ordered.sort((a, b) => a.joinedAtOrder - b.joinedAtOrder);

    const total = ordered.length;
    ordered.forEach((player, index) => {
      const spawn = computeSafeZoneSpawnPosition(
        index,
        total,
        this.serverConfig.spawnRingRadiusPx
      );
      player.x = spawn.x;
      player.y = spawn.y;
      player.shipX = spawn.x;
      player.shipY = spawn.y;
      player.vx = 0;
      player.vy = 0;
      player.hullRotation = spawn.initialAngle;
      player.aimAngle = spawn.initialAngle;
      player.shipRotation = spawn.initialAngle;
    });
  }

  private sendRoomError(
    client: Client,
    code: OnlineErrorCode,
    message: string
  ): void {
    const payload: RoomErrorPayload = { code, message };
    client.send(PHASE1_MESSAGE_TYPES.ROOM_ERROR, payload);
  }

  private sendActionFeedback(
    sessionId: string,
    payload: OnlineActionFeedbackPayload
  ): void {
    const targetClient = this.clients.find((c) => c.sessionId === sessionId);
    if (targetClient) {
      targetClient.send(PHASE1_MESSAGE_TYPES.ACTION_FEEDBACK, payload);
    }
  }

  private broadcastCombatEvent(payload: OnlineCombatEventInput): void {
    this.combatEventCounter += 1;
    const stamped: OnlineCombatEventPayload = {
      ...payload,
      eventId: `ev-${this.combatEventCounter}`,
    };
    this.broadcast(PHASE1_MESSAGE_TYPES.COMBAT_EVENT, stamped);
  }

  private async syncRoomMetadata(): Promise<void> {
    const metadata: ArenaRoomMetadata = {
      roomCode: this.state.roomCode,
      phase: this.state.phase === 'IN_GAME' ? 'IN_GAME' : 'WAITING',
      playerCount: this.state.players.size,
      maxPlayers: this.state.maxPlayers,
    };
    await this.setMetadata(metadata);
  }
}
