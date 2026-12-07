import { CloseCode, Room, type Client } from 'colyseus';
import {
  ONLINE_PLAYER_COLOR_PRESETS,
  PHASE1_MESSAGE_TYPES,
  type OnlineActionFeedbackPayload,
  type OnlineCombatEventInput,
  type OnlineCombatEventPayload,
  type OnlineErrorCode,
  type RoomErrorPayload,
} from '../../shared/protocol/GameProtocol';
import { loadServerConfig, type ServerConfigSpec } from '../config/ServerConfig';
import { ServerPlayerProgression } from '../entities/ServerPlayerProgression';
import {
  computeSafeZoneSpawnPosition,
  ServerPlayerSimulation,
} from '../entities/ServerPlayerSimulation';
import { ServerWorldSimulation } from '../entities/ServerWorldSimulation';
import {
  ArenaRoomState,
  PlayerEconomySchema,
  PlayerSchema,
} from '../schema/ArenaRoomState';
import {
  SlidingWindowRateLimiter,
  validateActivateAuxSkillPayload,
  validateEquipAuxSkillPayload,
  validateJoinOptions,
  validatePlayerInputPayload,
  validateSelectEvolutionPayload,
  validateSetCombatBlockedPayload,
  validateStationBuySkillPayload,
  validateStationRepairPayload,
} from '../validation/MessageValidator';
import { RoomCodeRegistry } from './RoomCodeRegistry';

export interface ArenaRoomMetadata {
  roomCode: string;
  phase: 'WAITING' | 'IN_GAME';
  playerCount: number;
  maxPlayers: number;
}

/**
 * Sala cooperativa autoritativa (Colyseus).
 * Gestiona ciclo de vida de la sala privada por código, sala de espera,
 * autoridad del anfitrión, simulación física 2D libre de Phaser, progresión
 * autoritativa (HP, XP, nivel, árbol de evoluciones, calor, Parry, habilidades,
 * recursos y estaciones) y bloqueo individual sin pausar la partida global.
 */
export class ArenaRoom extends Room<{ state: ArenaRoomState }> {
  private readonly serverConfig: ServerConfigSpec = loadServerConfig();
  private readonly simulation = new ServerPlayerSimulation();
  private readonly worldSimulation = new ServerWorldSimulation();
  private readonly progression: ServerPlayerProgression;
  private readonly inputRateLimiter = new SlidingWindowRateLimiter(
    this.serverConfig.maxInputMessagesPerSecond,
    1000
  );
  private readonly pendingDisconnectCleanup = new Map<
    string,
    { clear: () => void }
  >();

  private nextPlayerOrder: number = 0;
  private worldStepAccumulatorMs: number = 0;
  private combatEventCounter: number = 0;

  constructor() {
    super();
    this.progression = new ServerPlayerProgression({
      onActionFeedback: (sessionId, payload) => {
        this.sendActionFeedback(sessionId, payload);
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
  }

  public async onCreate(): Promise<void> {
    this.maxClients = this.serverConfig.maxPlayersPerRoom;
    this.autoDispose = true;
    this.patchRate = this.serverConfig.patchRateMs;

    // Las salas creadas por código son privadas (no listables públicamente)
    await this.setPrivate(true);

    const state = new ArenaRoomState();
    state.maxPlayers = this.serverConfig.maxPlayersPerRoom;
    state.roomCode = RoomCodeRegistry.allocateCodeForRoom(this.roomId);
    state.phase = 'WAITING';
    this.worldSimulation.initializeWorldOnce(state);
    this.setState(state);

    await this.syncRoomMetadata();
    this.registerMessageHandlers();

    this.setSimulationInterval((deltaTimeMs) => {
      this.stepSimulation(deltaTimeMs);
    }, this.serverConfig.simulationTickMs);
  }

  public onAuth(_client: Client, _options: unknown): boolean {
    if (
      this.state.players.size >= this.state.maxPlayers ||
      this.clients.length >= this.maxClients
    ) {
      throw new Error('ROOM_FULL');
    }
    return true;
  }

  public async onJoin(client: Client, rawOptions?: unknown): Promise<void> {
    if (this.state.players.size >= this.state.maxPlayers) {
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

    // Si la partida ya está en curso (IN_GAME), asignar posición en el anillo de la Zona Segura
    // exclusivamente al nuevo jugador, sin alterar posiciones ni velocidades de quienes ya están jugando.
    const isJoiningMidMatch = this.state.phase === 'IN_GAME';
    const spawnSlotIndex = isJoiningMidMatch
      ? (this.nextPlayerOrder - 1) % this.state.maxPlayers
      : this.state.players.size;
    const spawnSlotTotal = isJoiningMidMatch
      ? this.state.maxPlayers
      : Math.max(1, this.state.players.size + 1);

    const spawn = computeSafeZoneSpawnPosition(
      spawnSlotIndex,
      spawnSlotTotal,
      this.serverConfig.spawnRingRadiusPx
    );

    const player = new PlayerSchema();
    player.economy = new PlayerEconomySchema();
    player.sessionId = client.sessionId;
    player.playerId = `P-${this.nextPlayerOrder}`;
    player.name = validated.name;
    player.x = spawn.x;
    player.y = spawn.y;
    player.vx = 0;
    player.vy = 0;
    player.hullRotation = spawn.initialAngle;
    player.aimAngle = spawn.initialAngle;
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
    this.progression.registerPlayer(player);

    if (this.state.phase === 'WAITING') {
      this.rebalanceWaitingSpawnPositions();
    } else {
      client.send(PHASE1_MESSAGE_TYPES.MATCH_STARTED, {
        roomCode: this.state.roomCode,
        startedAtMs: Date.now(),
      });
    }

    await this.syncRoomMetadata();
  }

  public async onLeave(client: Client, code?: number): Promise<void> {
    const sessionId = client.sessionId;
    const player = this.state.players.get(sessionId);
    if (!player) {
      return;
    }

    this.inputRateLimiter.remove(sessionId);
    this.simulation.clearInput(sessionId);

    const isConsented = code === CloseCode.CONSENTED;
    const isInWaitingRoom = this.state.phase === 'WAITING';
    const noConnectedClientsLeft = this.clients.length === 0;

    if (isConsented || isInWaitingRoom || noConnectedClientsLeft) {
      this.removePlayerCompletely(sessionId);
      await this.syncRoomMetadata();
      return;
    }

    // Desconexión abrupta durante partida activa:
    // marcar desconectado, transferir anfitrión inmediatamente si correspondía
    // y eliminar definitivamente tras un margen breve sin dejar tanques fantasma.
    player.connected = false;
    player.isHost = false;
    player.combatBlocked = false;
    player.vx = 0;
    player.vy = 0;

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

  public onDispose(): void {
    this.pendingDisconnectCleanup.forEach((timer) => timer.clear());
    this.pendingDisconnectCleanup.clear();
    this.inputRateLimiter.clear();
    this.simulation.clear();
    this.progression.clear();
    this.worldSimulation.clear();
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
        this.rebalanceWaitingSpawnPositions();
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
          validated.data.evolutionId
        );
        client.send(PHASE1_MESSAGE_TYPES.EVOLUTION_RESULT, result);
      }
    );

    this.onMessage(PHASE1_MESSAGE_TYPES.ACTIVATE_PARRY, (client: Client) => {
      if (this.state.phase !== 'IN_GAME') return;
      const player = this.state.players.get(client.sessionId);
      if (!player || !player.connected) return;
      this.progression.activateParry(player);
    });

    this.onMessage(PHASE1_MESSAGE_TYPES.ACTIVATE_ABILITY, (client: Client) => {
      if (this.state.phase !== 'IN_GAME') return;
      const player = this.state.players.get(client.sessionId);
      if (!player || !player.connected) return;
      this.progression.activateSpecialAbility(this.state, player);
    });

    this.onMessage(
      PHASE1_MESSAGE_TYPES.ACTIVATE_AUX_SKILL,
      (client: Client, rawMessage: unknown) => {
        if (this.state.phase !== 'IN_GAME') return;
        const player = this.state.players.get(client.sessionId);
        if (!player || !player.connected) return;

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
        if (!validated.ok || !validated.data) return;

        this.progression.repairAtStation(player, validated.data.mode);
      }
    );

    this.onMessage(
      PHASE1_MESSAGE_TYPES.STATION_BUY_SKILL,
      (client: Client, rawMessage: unknown) => {
        if (this.state.phase !== 'IN_GAME') return;
        const player = this.state.players.get(client.sessionId);
        if (!player || !player.connected) return;

        const validated = validateStationBuySkillPayload(rawMessage);
        if (!validated.ok || !validated.data) return;

        this.progression.buyAuxiliarySkill(player, validated.data.skillId);
      }
    );

    this.onMessage(
      PHASE1_MESSAGE_TYPES.EQUIP_AUX_SKILL,
      (client: Client, rawMessage: unknown) => {
        if (this.state.phase !== 'IN_GAME') return;
        const player = this.state.players.get(client.sessionId);
        if (!player || !player.connected) return;

        const validated = validateEquipAuxSkillPayload(rawMessage);
        if (!validated.ok || !validated.data) return;

        this.progression.equipAuxiliarySkill(
          player,
          validated.data.slotKey,
          validated.data.skillId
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
  }

  private stepSimulation(deltaTimeMs: number): void {
    if (this.state.phase !== 'IN_GAME') {
      return;
    }

    this.state.players.forEach((player) => {
      this.simulation.stepPlayer(player, deltaTimeMs);
      this.progression.stepPlayerProgression(
        this.state,
        player,
        deltaTimeMs,
        this.simulation.isPrimaryFirePressed(player.sessionId)
      );
    });

    // IA enemiga completa y disparos enemigos a 20 Hz (autoridad del servidor)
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

    // Deriva de polígonos a ~10 Hz para ahorrar ancho de banda
    this.worldStepAccumulatorMs += deltaTimeMs;
    if (this.worldStepAccumulatorMs >= 100) {
      const stepMs = this.worldStepAccumulatorMs;
      this.worldStepAccumulatorMs = 0;
      this.worldSimulation.stepWorld(this.state, stepMs);
    }
  }

  private removePlayerCompletely(sessionId: string): void {
    const pending = this.pendingDisconnectCleanup.get(sessionId);
    if (pending) {
      pending.clear();
      this.pendingDisconnectCleanup.delete(sessionId);
    }

    this.simulation.removePlayer(sessionId);
    this.progression.removePlayer(sessionId, this.state);
    this.inputRateLimiter.remove(sessionId);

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
      player.vx = 0;
      player.vy = 0;
      player.hullRotation = spawn.initialAngle;
      player.aimAngle = spawn.initialAngle;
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
