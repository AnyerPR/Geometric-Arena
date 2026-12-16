import {
  getHangarBayByIndex,
  HANGAR_BAYS,
  PILOT_BASE_MAX_HP,
  STATION_CENTER_X,
  STATION_CENTER_Y,
  STATION_TARGET_WORLD_HEIGHT,
  STATION_TARGET_WORLD_WIDTH,
  type PilotActiveWeaponSlot,
  type ShipCalibrationProfileId,
} from '../../shared/config/SpaceStationConfig';
import {
  findSafePositionOutsideSolidBlocks,
  getAutoOpenedDoorIdsForPilots,
  isPilotNearAssignedBay,
  isPointInsideGroundCombatBounds,
  isPointInsideStationHull,
  isShipInDisembarkRangeOfBay,
} from '../../shared/math/StationCollisionMath';
import { getCampaignExteriorShipSpawn } from '../../shared/config/StationCampaignConfig';
import { PLAYER_BASE_CONFIG } from '../../shared/config/PlayerConfig';
import {
  ONLINE_PLAYER_COLOR_PRESETS,
  PHASE1_MESSAGE_TYPES,
  type EmbarkRejectionReason,
  type EmbarkResultPayload,
  type OnlineActionFeedbackPayload,
  type OnlineCombatEventInput,
  type OnlineCombatEventPayload,
  type PlayerControlMode,
  type PlayerToggleEmbarkPayload,
} from '../../shared/protocol/GameProtocol';
import {
  ServerPlayerProgression,
  syncActiveHealthToHud,
} from '../../server/entities/ServerPlayerProgression';
import {
  MAX_DISEMBARK_SPEED_PX_PER_SEC,
  ServerPlayerSimulation,
} from '../../server/entities/ServerPlayerSimulation';
import { ServerWorldSimulation } from '../../server/entities/ServerWorldSimulation';
import {
  ArenaRoomState,
  PlayerEconomySchema,
  PlayerSchema,
  setInitialProtectionRemainingMs,
} from '../../server/schema/ArenaRoomState';
import {
  validateActivateAbilityPayload,
  validateActivateAuxSkillPayload,
  validateArsenalActionPayload,
  validateCampaignActionPayload,
  validateCommunicationsActionPayload,
  validateEquipAuxSkillPayload,
  validateHangarRealignShipPayload,
  validateInfirmaryActionPayload,
  validateInvasionActionPayload,
  validateLaboratoryActionPayload,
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
} from '../../server/validation/MessageValidator';
import {
  defaultOfflineProgressStore,
  OfflineProgressStore,
  type OfflinePlayerSaveSnapshot,
} from './OfflineProgressStore';

const OFFLINE_TICK_MS = 50; // Fallback 20 Hz solo si no hay escena Phaser en modo frameDriven
const OFFLINE_SECONDARY_SYSTEMS_INTERVAL_MS = 100; // ~10 Hz para sistemas secundarios (invasión/misiones/deriva)
const OFFLINE_AUTOSAVE_INTERVAL_MS = 15000;
const ALLOWED_EMBARK_ACTIONS = new Set(['TOGGLE', 'DISEMBARK', 'EMBARK']);

export interface OfflineStationRoomOptions {
  readonly playerName?: string;
  readonly progressStore?: OfflineProgressStore;
  readonly resetProgress?: boolean;
  /** Si true, no inicia setInterval automáticamente (útil para pruebas deterministas). */
  readonly manualStepOnly?: boolean;
  /** Si true, OnlineArenaScene dirige stepTick(deltaMs) de forma síncrona a 60 FPS sin setInterval. */
  readonly frameDriven?: boolean;
}

/**
 * Interfaz común que tanto `Colyseus.Room` como `OfflineStationRoom` satisfacen
 * para que `OnlineRoomService` y `OnlineArenaScene` funcionen de manera 100% transparente
 * sin duplicar física, IA, armas, hangar, instalaciones ni UI.
 */
export interface SessionRoomTransportLike {
  readonly roomId: string;
  readonly sessionId: string;
  readonly state: unknown;
  send(type: string, payload?: unknown): void;
  onStateChange(callback: () => void): void;
  onMessage(type: string, callback: (payload: any) => void): void;
  onError(callback: (code: number, message?: string) => void): void;
  onLeave(callback: (code: number) => void): void;
  leave(consented?: boolean): Promise<void | number>;
}

function validateOfflineToggleEmbark(
  rawMessage: unknown
): { ok: true; action: 'TOGGLE' | 'DISEMBARK' | 'EMBARK' } | { ok: false } {
  if (rawMessage === undefined || rawMessage === null) {
    return { ok: true, action: 'TOGGLE' };
  }
  if (typeof rawMessage !== 'object' || Array.isArray(rawMessage)) {
    return { ok: false };
  }
  const rec = rawMessage as Record<string, unknown>;
  if (rec.action === undefined) {
    return { ok: true, action: 'TOGGLE' };
  }
  if (typeof rec.action !== 'string' || !ALLOWED_EMBARK_ACTIONS.has(rec.action)) {
    return { ok: false };
  }
  return { ok: true, action: rec.action as 'TOGGLE' | 'DISEMBARK' | 'EMBARK' };
}

/**
 * Motor local 100% OFFLINE de Aegis-Hex.
 * Ejecuta directamente en el cliente (sin Colyseus, sin Render, sin WebSocket, sin red,
 * sin Firebase ni autenticación) los mismos sistemas de simulación, física, IA terrestre,
 * proyectiles reales, campaña, bloques sólidos, instalaciones del hangar y accesos nivel 50.
 */
export class OfflineStationRoom implements SessionRoomTransportLike {
  public readonly roomId: string = 'offline-aegis-hex';
  public readonly sessionId: string = 'offline-local-pilot';
  public readonly state: ArenaRoomState;

  public readonly simulation = new ServerPlayerSimulation();
  public readonly worldSimulation = new ServerWorldSimulation();
  public readonly progression: ServerPlayerProgression;

  private readonly progressStore: OfflineProgressStore;
  private readonly bayOwnerByIndex = new Map<number, string>();
  private readonly stateChangeListeners: Array<() => void> = [];
  private readonly messageListeners = new Map<string, Array<(payload: any) => void>>();
  private readonly errorListeners: Array<(code: number, message?: string) => void> = [];
  private readonly leaveListeners: Array<(code: number) => void> = [];

  private readonly manualStepOnly: boolean;
  private readonly frameDriven: boolean;
  private readonly playerName: string;
  private readonly resetProgress: boolean;

  private tickHandle: ReturnType<typeof setInterval> | null = null;
  private lastTickTimeMs: number = 0;
  private secondarySystemsAccumulatorMs: number = 0;
  private worldStepAccumulatorMs: number = 0;
  private autosaveAccumulatorMs: number = 0;
  private combatEventCounter: number = 0;
  private disposed: boolean = false;
  private started: boolean = false;
  private lastSavedSignature: string = '';
  private beforeUnloadHandler: (() => void) | null = null;

  constructor(options?: OfflineStationRoomOptions) {
    this.progressStore = options?.progressStore ?? defaultOfflineProgressStore;
    this.manualStepOnly = options?.manualStepOnly === true;
    this.frameDriven = options?.frameDriven === true && !this.manualStepOnly;
    this.resetProgress = options?.resetProgress === true;
    this.playerName =
      options?.playerName?.trim().slice(0, 20) || 'Piloto Local';

    this.state = new ArenaRoomState();
    this.progression = new ServerPlayerProgression({
      onActionFeedback: (_sessionId, payload) => {
        this.emitMessage(PHASE1_MESSAGE_TYPES.ACTION_FEEDBACK, payload);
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
  }

  public async start(): Promise<void> {
    if (this.started || this.disposed) return;
    this.started = true;

    if (this.resetProgress) {
      await this.progressStore.clearAll();
    } else {
      await this.progressStore.hydrateFromLocalPersistence();
    }

    const savedDoc = this.progressStore.loadSync();

    // Configurar estación Aegis-Hex exactamente igual que ArenaRoom
    this.state.maxPlayers = 1;
    this.state.roomCode = 'LOCAL';
    this.state.phase = 'IN_GAME';
    this.state.worldWidth = STATION_TARGET_WORLD_WIDTH;
    this.state.worldHeight = STATION_TARGET_WORLD_HEIGHT;
    this.state.safeZoneCenterX = STATION_CENTER_X;
    this.state.safeZoneCenterY = STATION_CENTER_Y;
    this.state.stationLayoutActive = true;
    this.state.hostSessionId = this.sessionId;

    // 1. Configurar persistencia local de campaña ANTES de inicializar spawners enemigos
    this.progression.campaignSystem.configurePersistence({
      enabled: true,
      profileKey: 'offline_aegis',
      store: this.progressStore.createCampaignPersistenceAdapter(),
    });
    this.progression.campaignSystem.initializeForStation(this.state);
    this.progression.groundEnemySystem.initializeStationGroundEnemies(this.state);
    this.progression.invasionSystem.initializeForStation(this.state);
    this.progression.missionProgressionSystem.setPersistenceMode(
      'SESSION_MEMORY_ONLY'
    );
    this.progression.missionProgressionSystem.initializeForStation(this.state);
    this.worldSimulation.initializeWorldOnce(this.state);

    // 2. Crear jugador local en Bahía B-1
    const player = this.createLocalPlayer(savedDoc?.player ?? null);
    this.state.players.set(this.sessionId, player);
    this.bayOwnerByIndex.set(0, this.sessionId);
    this.progression.registerPlayer(player);
    if (savedDoc?.player) {
      this.applySavedPlayerProgress(player, savedDoc.player);
    }
    this.simulation.registerPlayer(this.sessionId, player.hullRotation);

    // Sin bloqueo de espera inicial en modo OFFLINE para control inmediato
    setInitialProtectionRemainingMs(this.state, this.sessionId, 0);

    // 3. Arrancar campaña respetando persistencia previa (si ya obtuvo llave / limpió hangar, se respeta)
    this.progression.campaignSystem.startCampaignForStation(this.state);

    // 4. Posicionar al jugador de forma segura respetando fase actual y progreso guardado
    this.placePlayerSafelyOnStart(player, savedDoc?.player ?? null);

    // Emitir snapshot inicial y arrancar bucle de simulación a 20 Hz
    this.emitMessage(PHASE1_MESSAGE_TYPES.MATCH_STARTED, {
      roomCode: 'LOCAL',
      startedAtMs: Date.now(),
    });
    this.emitStateChange();
    this.saveNow(true);

    // Solo usar setInterval fallback si NO es manualStepOnly NI frameDriven por Phaser 60 FPS
    if (!this.manualStepOnly && !this.frameDriven) {
      this.lastTickTimeMs =
        typeof performance !== 'undefined' ? performance.now() : Date.now();
      this.tickHandle = setInterval(() => {
        if (this.disposed) return;
        const now =
          typeof performance !== 'undefined' ? performance.now() : Date.now();
        const dt = Math.max(16, Math.min(100, now - this.lastTickTimeMs));
        this.lastTickTimeMs = now;
        this.stepTick(dt);
      }, OFFLINE_TICK_MS);
    }

    const hostGlobal = globalThis as unknown as {
      addEventListener?: (event: string, listener: () => void) => void;
    };
    if (typeof hostGlobal.addEventListener === 'function') {
      this.beforeUnloadHandler = () => {
        this.saveNow(true);
      };
      hostGlobal.addEventListener('beforeunload', this.beforeUnloadHandler);
    }
  }

  public isFrameDriven(): boolean {
    return this.frameDriven;
  }

  public getLocalPlayer(): PlayerSchema | undefined {
    return this.state.players.get(this.sessionId);
  }

  public onStateChange(callback: () => void): void {
    this.stateChangeListeners.push(callback);
  }

  public onMessage(type: string, callback: (payload: any) => void): void {
    const existing = this.messageListeners.get(type);
    if (existing) {
      existing.push(callback);
    } else {
      this.messageListeners.set(type, [callback]);
    }
  }

  public onError(callback: (code: number, message?: string) => void): void {
    this.errorListeners.push(callback);
  }

  public onLeave(callback: (code: number) => void): void {
    this.leaveListeners.push(callback);
  }

  public send(type: string, rawMessage?: unknown): void {
    if (this.disposed || this.state.phase !== 'IN_GAME') return;
    const player = this.state.players.get(this.sessionId);
    if (!player || !player.connected) return;

    switch (type) {
      case PHASE1_MESSAGE_TYPES.PLAYER_INPUT: {
        const validated = validatePlayerInputPayload(rawMessage);
        if (!validated.ok || !validated.data) return;
        this.simulation.recordInput(this.sessionId, validated.data);
        return;
      }
      case PHASE1_MESSAGE_TYPES.PLAYER_TOGGLE_EMBARK: {
        this.handleToggleEmbark(player, rawMessage);
        this.emitStateChange();
        return;
      }
      case PHASE1_MESSAGE_TYPES.SELECT_EVOLUTION: {
        const validated = validateSelectEvolutionPayload(rawMessage);
        if (!validated.ok || !validated.data) return;
        const result = this.progression.selectEvolution(
          player,
          validated.data.evolutionId
        );
        this.emitMessage(PHASE1_MESSAGE_TYPES.EVOLUTION_RESULT, result);
        if (result.accepted) {
          this.saveNow(true);
        }
        this.emitStateChange();
        return;
      }
      case PHASE1_MESSAGE_TYPES.ACTIVATE_PARRY: {
        if (player.controlMode === 'PILOT') {
          this.progression.pilotCombatSystem.tryActivateParry(player);
        } else {
          this.progression.activateParry(player);
        }
        if (!this.frameDriven) this.emitStateChange();
        return;
      }
      case PHASE1_MESSAGE_TYPES.ACTIVATE_ABILITY: {
        const validated = validateActivateAbilityPayload(rawMessage);
        if (!validated.ok || !validated.data) return;
        const input = this.simulation.getInputState(this.sessionId);
        this.progression.activateSpecialAbility(this.state, player, {
          moveX: validated.data.moveX ?? input?.moveX ?? 0,
          moveY: validated.data.moveY ?? input?.moveY ?? 0,
        });
        if (!this.frameDriven) this.emitStateChange();
        return;
      }
      case PHASE1_MESSAGE_TYPES.ACTIVATE_AUX_SKILL: {
        const validated = validateActivateAuxSkillPayload(rawMessage);
        if (!validated.ok || !validated.data) return;
        this.progression.activateAuxiliarySkill(
          this.state,
          player,
          validated.data.slotKey
        );
        if (!this.frameDriven) this.emitStateChange();
        return;
      }
      case PHASE1_MESSAGE_TYPES.STATION_REPAIR: {
        const validated = validateStationRepairPayload(rawMessage);
        if (!validated.ok || !validated.data) return;
        this.progression.repairAtStation(player, validated.data.mode, this.state);
        this.emitStateChange();
        return;
      }
      case PHASE1_MESSAGE_TYPES.STATION_BUY_SKILL: {
        const validated = validateStationBuySkillPayload(rawMessage);
        if (!validated.ok || !validated.data) return;
        this.progression.buyAuxiliarySkill(
          player,
          validated.data.skillId,
          this.state
        );
        this.emitStateChange();
        return;
      }
      case PHASE1_MESSAGE_TYPES.EQUIP_AUX_SKILL: {
        const validated = validateEquipAuxSkillPayload(rawMessage);
        if (!validated.ok || !validated.data) return;
        this.progression.equipAuxiliarySkill(
          player,
          validated.data.slotKey,
          validated.data.skillId,
          this.state
        );
        this.emitStateChange();
        return;
      }
      case PHASE1_MESSAGE_TYPES.SET_COMBAT_BLOCKED: {
        const validated = validateSetCombatBlockedPayload(rawMessage);
        if (!validated.ok || !validated.data) return;
        player.combatBlocked = validated.data.blocked;
        if (validated.data.blocked) {
          this.simulation.clearInput(this.sessionId);
        }
        this.emitStateChange();
        return;
      }
      case PHASE1_MESSAGE_TYPES.HANGAR_REALIGN_SHIP: {
        const validated = validateHangarRealignShipPayload(rawMessage);
        if (!validated.ok || !validated.data) return;
        this.progression.realignShipInBay(
          this.state,
          player,
          this.bayOwnerByIndex,
          (sid) => this.simulation.clearInput(sid)
        );
        this.emitStateChange();
        return;
      }
      case PHASE1_MESSAGE_TYPES.WORKSHOP_SET_CALIBRATION: {
        const validated = validateWorkshopSetCalibrationPayload(rawMessage);
        if (!validated.ok || !validated.data) return;
        this.progression.setCalibrationProfile(
          this.state,
          player,
          validated.data.profileId
        );
        this.emitStateChange();
        return;
      }
      case PHASE1_MESSAGE_TYPES.REACTOR_SET_CIRCUIT: {
        const validated = validateReactorSetCircuitPayload(rawMessage);
        if (!validated.ok || !validated.data) return;
        this.progression.setReactorCircuitLevel(
          this.state,
          player,
          validated.data.circuitId,
          validated.data.level
        );
        this.emitStateChange();
        return;
      }
      case PHASE1_MESSAGE_TYPES.REACTOR_ACTION: {
        const validated = validateReactorActionPayload(rawMessage);
        if (!validated.ok || !validated.data) return;
        this.progression.executeReactorAction(
          this.state,
          player,
          validated.data.action
        );
        this.emitStateChange();
        return;
      }
      case PHASE1_MESSAGE_TYPES.SECURITY_SET_DOOR: {
        const validated = validateSecuritySetDoorPayload(rawMessage);
        if (!validated.ok || !validated.data) return;
        this.progression.setSecurityDoorMode(this.state, player, validated.data);
        this.emitStateChange();
        return;
      }
      case PHASE1_MESSAGE_TYPES.SECURITY_SET_SYSTEM: {
        const validated = validateSecuritySetSystemPayload(rawMessage);
        if (!validated.ok || !validated.data) return;
        this.progression.setSecuritySystemState(
          this.state,
          player,
          validated.data
        );
        this.emitStateChange();
        return;
      }
      case PHASE1_MESSAGE_TYPES.INFIRMARY_ACTION: {
        const validated = validateInfirmaryActionPayload(rawMessage);
        if (!validated.ok || !validated.data) return;
        this.progression.executeInfirmaryAction(
          this.state,
          player,
          validated.data
        );
        this.emitStateChange();
        return;
      }
      case PHASE1_MESSAGE_TYPES.ARSENAL_ACTION: {
        const validated = validateArsenalActionPayload(rawMessage);
        if (!validated.ok || !validated.data) return;
        this.progression.executeArsenalAction(this.state, player, validated.data);
        this.emitStateChange();
        return;
      }
      case PHASE1_MESSAGE_TYPES.LABORATORY_ACTION: {
        const validated = validateLaboratoryActionPayload(rawMessage);
        if (!validated.ok || !validated.data) return;
        this.progression.executeLaboratoryAction(
          this.state,
          player,
          validated.data
        );
        this.emitStateChange();
        return;
      }
      case PHASE1_MESSAGE_TYPES.COMMUNICATIONS_ACTION: {
        const validated = validateCommunicationsActionPayload(rawMessage);
        if (!validated.ok || !validated.data) return;
        this.progression.executeCommunicationsAction(
          this.state,
          player,
          validated.data
        );
        this.emitStateChange();
        return;
      }
      case PHASE1_MESSAGE_TYPES.OPERATIONS_ACTION: {
        const validated = validateOperationsActionPayload(rawMessage);
        if (!validated.ok || !validated.data) return;
        this.progression.executeOperationsAction(
          this.state,
          player,
          validated.data
        );
        this.emitStateChange();
        return;
      }
      case PHASE1_MESSAGE_TYPES.PILOT_COMBAT_ACTION: {
        const validated = validatePilotCombatActionPayload(rawMessage);
        if (!validated.ok || !validated.data) return;
        this.progression.pilotCombatSystem.handlePilotCombatAction(
          this.state,
          player,
          validated.data
        );
        if (!this.frameDriven) this.emitStateChange();
        return;
      }
      case PHASE1_MESSAGE_TYPES.SHIP_COMBAT_ACTION: {
        const validated = validateShipCombatActionPayload(rawMessage);
        if (!validated.ok || !validated.data) return;
        this.worldSimulation.handleShipCombatAction(
          this.state,
          player,
          validated.data,
          this.progression
        );
        if (!this.frameDriven) this.emitStateChange();
        return;
      }
      case PHASE1_MESSAGE_TYPES.INVASION_ACTION: {
        const validated = validateInvasionActionPayload(rawMessage);
        if (!validated.ok || !validated.data) return;
        this.progression.executeInvasionAction(
          this.state,
          player,
          validated.data
        );
        this.emitStateChange();
        return;
      }
      case PHASE1_MESSAGE_TYPES.MISSION_PROGRESSION_ACTION: {
        const validated = validateMissionProgressionActionPayload(rawMessage);
        if (!validated.ok || !validated.data) return;
        this.progression.executeMissionProgressionAction(
          this.state,
          player,
          validated.data
        );
        this.emitStateChange();
        return;
      }
      case PHASE1_MESSAGE_TYPES.CAMPAIGN_ACTION: {
        const validated = validateCampaignActionPayload(rawMessage);
        if (!validated.ok || !validated.data) {
          this.emitMessage(PHASE1_MESSAGE_TYPES.ACTION_FEEDBACK, {
            scope: 'STATION',
            accepted: false,
            message:
              validated.reason ?? 'Solicitud de acción de campaña inválida.',
          } satisfies OnlineActionFeedbackPayload);
          return;
        }
        this.progression.executeCampaignAction(
          this.state,
          player,
          validated.data
        );
        this.saveNow(true);
        this.emitStateChange();
        return;
      }
      default:
        return;
    }
  }

  /**
   * Ejecuta un paso completo de la simulación local de Aegis-Hex (60 Hz síncrono en modo frameDriven).
   * Mantiene movimiento, colisiones de bloques sólidos, daño por contacto, IA y proyectiles a 60 FPS
   * nativos, mientras agrupa sistemas secundarios (invasión/misiones/deriva) a ~10 Hz para fluidez total.
   */
  public stepTick(deltaTimeMs: number): void {
    if (this.disposed || this.state.phase !== 'IN_GAME' || deltaTimeMs <= 0) return;

    this.secondarySystemsAccumulatorMs += deltaTimeMs;
    const runSecondarySystems =
      this.secondarySystemsAccumulatorMs >= OFFLINE_SECONDARY_SYSTEMS_INTERVAL_MS;
    const secondaryStepMs = runSecondarySystems
      ? this.secondarySystemsAccumulatorMs
      : 0;
    if (runSecondarySystems) {
      this.secondarySystemsAccumulatorMs = 0;
      this.progression.stepStationSystems(this.state, secondaryStepMs);
    }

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
    for (const lockedDoorId of this.progression.campaignSystem.getCampaignLockedDoorIds()) {
      lockedSet.add(lockedDoorId);
      forcedOpenSet.delete(lockedDoorId);
    }
    for (const brokenDoorId of this.progression.campaignSystem.getCampaignForcedOpenDoorIds()) {
      forcedOpenSet.add(brokenDoorId);
      lockedSet.delete(brokenDoorId);
    }

    const openDoorIds = getAutoOpenedDoorIdsForPilots(
      [...pilotPositions, ...groundEnemyPositions],
      undefined,
      Array.from(forcedOpenSet),
      Array.from(lockedSet)
    );

    const openBreachPassages = [
      ...this.progression.invasionSystem.getOpenBreachPassages(),
      ...this.progression.campaignSystem.getBrokenHullPassages(),
    ];
    const openBreachAccesses = [
      ...this.progression.invasionSystem.getOpenBreachAccesses(),
      ...this.progression.campaignSystem.getBrokenHullAccesses(),
    ];
    const activeBarrierSolidRects =
      this.progression.groundEnemySystem.getActiveBarrierSolidRects();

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

      const solidPolygonObstacles =
        this.state.polygons.size > 0 &&
        !isPointInsideStationHull(player.x, player.y)
          ? this.worldSimulation.buildSolidPolygonObstacles(this.state)
          : undefined;
      const activeKinetic = this.progression.getActiveKineticImpulse(
        player.sessionId
      );

      const stepResult = this.simulation.stepPlayer(player, deltaTimeMs, {
        worldWidth: this.state.worldWidth,
        worldHeight: this.state.worldHeight,
        stationLayoutActive: true,
        hangarShieldLocked:
          !this.progression.campaignSystem.isHangarKeyGranted() ||
          this.progression.campaignSystem.isHangarShieldLockedForShips(),
        initialProtectionActive: false,
        openDoorIds,
        openBreachPassages,
        extraSolidRects: activeBarrierSolidRects,
        solidPolygons: solidPolygonObstacles,
        kineticBurst: activeKinetic
          ? {
              dirX: activeKinetic.dirX,
              dirY: activeKinetic.dirY,
              speedPxPerSec: activeKinetic.speedPxPerSec,
            }
          : null,
      });

      // Daño por contacto de bloques sólidos interiores y bloques espaciales (siempre DESPUÉS de la separación física)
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

    this.progression.pilotCombatSystem.stepPilotProjectilesAndTrainingTargets(
      this.state,
      deltaTimeMs,
      openDoorIds,
      openBreachPassages
    );

    this.progression.groundEnemySystem.stepGroundEnemies(
      this.state,
      this.progression.pilotCombatSystem,
      deltaTimeMs,
      openDoorIds,
      openBreachAccesses
    );

    this.progression.campaignSystem.stepCampaign(this.state, deltaTimeMs);
    if (runSecondarySystems) {
      this.progression.invasionSystem.stepInvasion(this.state, secondaryStepMs);
      this.progression.missionProgressionSystem.stepSimulation(
        this.state,
        secondaryStepMs
      );
    }

    this.worldSimulation.stepEnemiesAI(this.state, this.progression, deltaTimeMs);
    this.worldSimulation.stepProjectilesAndCombat(
      this.state,
      this.progression,
      deltaTimeMs
    );
    this.worldSimulation.stepShipCombatTimersAndDeployables(
      this.state,
      this.progression,
      deltaTimeMs
    );

    // Deriva fluida de polígonos a 60 Hz locales + separación final anti-solapamiento (1:1 con Supervivencia)
    this.worldSimulation.stepWorld(this.state, deltaTimeMs);
    this.worldSimulation.resolvePostDriftSolidBlockContacts(
      this.state,
      this.progression
    );

    // Autoguardado local periódico (IndexedDB + localStorage, cero tráfico de red)
    this.autosaveAccumulatorMs += deltaTimeMs;
    if (this.autosaveAccumulatorMs >= OFFLINE_AUTOSAVE_INTERVAL_MS) {
      this.autosaveAccumulatorMs = 0;
      this.saveNow(false);
    }

    this.emitStateChange();
  }

  public saveNow(force = false): void {
    const player = this.state.players.get(this.sessionId);
    if (!player) return;

    const playerSnap = this.capturePlayerSaveSnapshot(player);
    const sig = `${playerSnap.level}|${playerSnap.totalXpAccumulated}|${playerSnap.parts}|${playerSnap.modules}|${playerSnap.currentEvolutionId}|${playerSnap.controlMode}|${playerSnap.isShipDocked}|${Math.round(playerSnap.x / 8)}|${Math.round(playerSnap.y / 8)}|${playerSnap.equippedWeaponId}|${playerSnap.equippedMeleeId}|${playerSnap.configuredAmmoReserve}|${playerSnap.medkitsCount}|${this.state.campaign.keyMissionCompleted}|${this.state.campaign.hangarCleared}|${this.state.campaign.hangarRespawnDisabled}`;

    if (!force && sig === this.lastSavedSignature) {
      return;
    }
    this.lastSavedSignature = sig;
    this.progressStore.saveDocument({ player: playerSnap });
  }

  public async leave(_consented = true): Promise<void> {
    if (this.disposed) return;
    this.saveNow(true);
    this.disposed = true;
    if (this.tickHandle !== null) {
      clearInterval(this.tickHandle);
      this.tickHandle = null;
    }
    const hostGlobal = globalThis as unknown as {
      removeEventListener?: (event: string, listener: () => void) => void;
    };
    if (
      this.beforeUnloadHandler &&
      typeof hostGlobal.removeEventListener === 'function'
    ) {
      hostGlobal.removeEventListener('beforeunload', this.beforeUnloadHandler);
      this.beforeUnloadHandler = null;
    }
    this.leaveListeners.forEach((cb) => {
      try {
        cb(1000);
      } catch {
        // ignore
      }
    });
  }

  private createLocalPlayer(saved: OfflinePlayerSaveSnapshot | null): PlayerSchema {
    const player = new PlayerSchema();
    player.sessionId = this.sessionId;
    player.playerId = 'offline-local-commander';
    player.name = saved?.name || this.playerName;
    player.colorHex = ONLINE_PLAYER_COLOR_PRESETS[0]?.hex ?? '#38bdf8';
    player.colorIndex = 0;
    player.isHost = true;
    player.connected = true;
    player.joinedAtOrder = 0;
    player.assignedBayIndex = 0;
    player.controlMode = 'SHIP';
    player.isShipDocked = false;
    player.shipCurrentHp = PLAYER_BASE_CONFIG.maxHealth;
    player.shipMaxHp = PLAYER_BASE_CONFIG.maxHealth;
    player.pilotCurrentHp = PILOT_BASE_MAX_HP;
    player.pilotMaxHp = PILOT_BASE_MAX_HP;
    player.currentHp = player.shipCurrentHp;
    player.maxHp = player.shipMaxHp;
    player.economy = new PlayerEconomySchema();
    return player;
  }

  private applySavedPlayerProgress(
    player: PlayerSchema,
    saved: OfflinePlayerSaveSnapshot
  ): void {
    player.level = saved.level;
    player.currentLevelXp = saved.currentLevelXp;
    player.xpRequiredForNextLevel = saved.xpRequiredForNextLevel;
    player.totalXpAccumulated = saved.totalXpAccumulated;
    player.polygonsDestroyed = saved.polygonsDestroyed;
    player.enemiesDefeated = saved.enemiesDefeated;
    player.selectedBranch = saved.selectedBranch;
    player.currentEvolutionId = saved.currentEvolutionId;
    player.unlockedEvolutionIdsCsv = saved.unlockedEvolutionIdsCsv;
    player.shipMaxHp = saved.shipMaxHp;
    player.shipCurrentHp = Math.min(saved.shipMaxHp, Math.max(1, saved.shipCurrentHp));
    player.pilotMaxHp = saved.pilotMaxHp;
    player.pilotCurrentHp = Math.min(saved.pilotMaxHp, Math.max(1, saved.pilotCurrentHp));
    player.calibrationProfileId = saved.calibrationProfileId;

    const eco = player.economy;
    eco.parts = saved.parts;
    eco.modules = saved.modules;
    eco.totalPartsEarned = saved.totalPartsEarned;
    eco.totalModulesEarned = saved.totalModulesEarned;
    eco.purchasedSkillIdsCsv = saved.purchasedSkillIdsCsv;
    eco.collectedBossSkillIdsCsv = saved.collectedBossSkillIdsCsv;
    eco.isSlot2Unlocked = saved.isSlot2Unlocked;
    eco.slot1SkillId = saved.slot1SkillId;
    eco.slot1Status = saved.slot1SkillId ? 'READY' : 'EMPTY';
    eco.slot2SkillId = saved.slot2SkillId;
    eco.slot2Status = saved.isSlot2Unlocked
      ? saved.slot2SkillId
        ? 'READY'
        : 'EMPTY'
      : 'LOCKED';
    eco.medkitsCount = saved.medkitsCount;
    eco.emergencyProtocolId = saved.emergencyProtocolId;
    eco.unlockedPilotEquipmentCsv = saved.unlockedPilotEquipmentCsv;
    eco.equippedWeaponId = saved.equippedWeaponId;
    eco.equippedMeleeId = saved.equippedMeleeId;
    eco.equippedShieldId = saved.equippedShieldId;
    eco.equippedUtilityId = saved.equippedUtilityId;
    eco.configuredAmmoType = saved.configuredAmmoType;
    eco.configuredAmmoReserve = saved.configuredAmmoReserve;
    eco.activePilotWeaponSlot = saved.activePilotWeaponSlot;
    eco.pilotMagAmmo = saved.pilotMagAmmo;
    eco.availableLabSamplesCsv = saved.availableLabSamplesCsv;
    eco.analyzedLabSamplesCsv = saved.analyzedLabSamplesCsv;
    eco.completedResearchIdsCsv = saved.completedResearchIdsCsv;
    eco.claimedMissionRewardIdsCsv = saved.claimedMissionRewardIdsCsv;
  }

  private placePlayerSafelyOnStart(
    player: PlayerSchema,
    saved: OfflinePlayerSaveSnapshot | null
  ): void {
    const hangarUnlocked = this.progression.campaignSystem.isHangarKeyGranted();
    const bay = getHangarBayByIndex(0);

    // Si tiene progreso guardado y ya desbloqueó el Hangar, restaurar modo PILOT o SHIP guardado de forma segura
    if (saved && hangarUnlocked) {
      if (saved.controlMode === 'PILOT') {
        const validPilotPos =
          isPointInsideGroundCombatBounds(saved.x, saved.y) &&
          isPointInsideStationHull(saved.x, saved.y);
        const safePilot = findSafePositionOutsideSolidBlocks(
          validPilotPos ? saved.x : bay.pilotSpawnX,
          validPilotPos ? saved.y : bay.pilotSpawnY,
          16,
          'PILOT'
        );
        player.controlMode = 'PILOT';
        player.isShipDocked = true;
        player.shipX = bay.shipX;
        player.shipY = bay.shipY;
        player.shipRotation = bay.shipRotationRad;
        player.x = safePilot.x;
        player.y = safePilot.y;
        player.vx = 0;
        player.vy = 0;
        player.hullRotation = -Math.PI / 2;
        player.aimAngle = -Math.PI / 2;
        syncActiveHealthToHud(player);
        return;
      }

      // Modo SHIP guardado con Hangar ya desbloqueado: ubicar en bahía B-1 si estaba dentro o en su última coordenada exterior válida
      if (saved.isShipDocked || isPointInsideStationHull(saved.x, saved.y)) {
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
        syncActiveHealthToHud(player);
        return;
      }
    }

    // Inicio limpio (o Fase 1 sin llave): nave en espacio exterior frente a Aegis-Hex, igual que ONLINE
    const exteriorSpawn = getCampaignExteriorShipSpawn(0);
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
    player.economy.pilotAnimState = 'IDLE';
    syncActiveHealthToHud(player);
  }

  private capturePlayerSaveSnapshot(
    player: PlayerSchema
  ): OfflinePlayerSaveSnapshot {
    const eco = player.economy;
    return {
      name: player.name,
      level: player.level,
      currentLevelXp: player.currentLevelXp,
      xpRequiredForNextLevel: player.xpRequiredForNextLevel,
      totalXpAccumulated: player.totalXpAccumulated,
      polygonsDestroyed: player.polygonsDestroyed,
      enemiesDefeated: player.enemiesDefeated,
      selectedBranch: player.selectedBranch,
      currentEvolutionId: player.currentEvolutionId,
      unlockedEvolutionIdsCsv: player.unlockedEvolutionIdsCsv,
      controlMode: player.controlMode === 'PILOT' ? 'PILOT' : 'SHIP',
      isShipDocked: player.isShipDocked,
      x: player.x,
      y: player.y,
      shipX: player.shipX,
      shipY: player.shipY,
      shipRotation: player.shipRotation,
      shipCurrentHp: player.shipCurrentHp,
      shipMaxHp: player.shipMaxHp,
      pilotCurrentHp: player.pilotCurrentHp,
      pilotMaxHp: player.pilotMaxHp,
      calibrationProfileId:
        (player.calibrationProfileId as ShipCalibrationProfileId) || 'STANDARD',
      parts: eco.parts,
      modules: eco.modules,
      totalPartsEarned: eco.totalPartsEarned,
      totalModulesEarned: eco.totalModulesEarned,
      purchasedSkillIdsCsv: eco.purchasedSkillIdsCsv,
      collectedBossSkillIdsCsv: eco.collectedBossSkillIdsCsv,
      isSlot2Unlocked: eco.isSlot2Unlocked,
      slot1SkillId: eco.slot1SkillId,
      slot2SkillId: eco.slot2SkillId,
      medkitsCount: eco.medkitsCount,
      emergencyProtocolId: eco.emergencyProtocolId,
      unlockedPilotEquipmentCsv: eco.unlockedPilotEquipmentCsv,
      equippedWeaponId: eco.equippedWeaponId,
      equippedMeleeId: eco.equippedMeleeId,
      equippedShieldId: eco.equippedShieldId,
      equippedUtilityId: eco.equippedUtilityId,
      configuredAmmoType: eco.configuredAmmoType,
      configuredAmmoReserve: eco.configuredAmmoReserve,
      activePilotWeaponSlot:
        (eco.activePilotWeaponSlot as PilotActiveWeaponSlot) || 'SLOT_1',
      pilotMagAmmo: eco.pilotMagAmmo,
      availableLabSamplesCsv: eco.availableLabSamplesCsv,
      analyzedLabSamplesCsv: eco.analyzedLabSamplesCsv,
      completedResearchIdsCsv: eco.completedResearchIdsCsv,
      claimedMissionRewardIdsCsv: eco.claimedMissionRewardIdsCsv,
    };
  }

  private handleToggleEmbark(player: PlayerSchema, rawMessage: unknown): void {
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
      this.emitMessage(PHASE1_MESSAGE_TYPES.EMBARK_RESULT, payload);
      this.emitMessage(PHASE1_MESSAGE_TYPES.ACTION_FEEDBACK, {
        scope: 'STATION',
        accepted: false,
        message,
      } satisfies OnlineActionFeedbackPayload);
    };

    const validated = validateOfflineToggleEmbark(
      rawMessage as PlayerToggleEmbarkPayload
    );
    if (!validated.ok) {
      sendReject('INVALID_PAYLOAD', 'Solicitud de embarque/desembarque inválida.');
      return;
    }
    if (player.isDefeated) {
      sendReject('PLAYER_DEFEATED', 'No puedes cambiar de modo mientras reapareces.');
      return;
    }
    if (player.combatBlocked) {
      sendReject('COMBAT_BLOCKED', 'Cierra el menú activo antes de embarcar o desembarcar.');
      return;
    }

    const bayIndex = player.assignedBayIndex;
    if (
      !Number.isInteger(bayIndex) ||
      bayIndex < 0 ||
      bayIndex >= HANGAR_BAYS.length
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
      this.simulation.clearInput(this.sessionId);
      syncActiveHealthToHud(player);
      this.saveNow(true);

      const acceptedPayload: EmbarkResultPayload = {
        accepted: true,
        controlMode: 'PILOT',
        isShipDocked: true,
        assignedBayIndex: bayIndex,
        message: `Desembarcado en bahía ${bay.code}. Nave en reparación pasiva.`,
      };
      this.emitMessage(PHASE1_MESSAGE_TYPES.EMBARK_RESULT, acceptedPayload);
      this.emitMessage(PHASE1_MESSAGE_TYPES.ACTION_FEEDBACK, {
        scope: 'STATION',
        accepted: true,
        message: acceptedPayload.message!,
      } satisfies OnlineActionFeedbackPayload);
      this.broadcastCombatEvent({
        kind: 'PLAYER_DISEMBARKED',
        sessionId: this.sessionId,
        x: player.x,
        y: player.y,
        label: bay.code,
      });
      return;
    }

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
    this.simulation.clearInput(this.sessionId);
    syncActiveHealthToHud(player);
    this.saveNow(true);

    const acceptedPayload: EmbarkResultPayload = {
      accepted: true,
      controlMode: 'SHIP',
      isShipDocked: false,
      assignedBayIndex: bayIndex,
      message: `A bordo de la nave en bahía ${bay.code}.`,
    };
    this.emitMessage(PHASE1_MESSAGE_TYPES.EMBARK_RESULT, acceptedPayload);
    this.emitMessage(PHASE1_MESSAGE_TYPES.ACTION_FEEDBACK, {
      scope: 'STATION',
      accepted: true,
      message: acceptedPayload.message!,
    } satisfies OnlineActionFeedbackPayload);
    this.broadcastCombatEvent({
      kind: 'PLAYER_EMBARKED',
      sessionId: this.sessionId,
      x: player.x,
      y: player.y,
      label: bay.code,
    });
  }

  private broadcastCombatEvent(input: OnlineCombatEventInput): void {
    this.combatEventCounter += 1;
    const payload: OnlineCombatEventPayload = {
      ...input,
      eventId: `off-ev-${this.combatEventCounter}`,
      sessionId: input.sessionId ?? this.sessionId,
    };
    this.emitMessage(PHASE1_MESSAGE_TYPES.COMBAT_EVENT, payload);
  }

  private emitStateChange(): void {
    for (let i = 0; i < this.stateChangeListeners.length; i += 1) {
      try {
        this.stateChangeListeners[i]();
      } catch {
        // ignore listener errors
      }
    }
  }

  private emitMessage(type: string, payload: unknown): void {
    const list = this.messageListeners.get(type);
    if (!list) return;
    for (let i = 0; i < list.length; i += 1) {
      try {
        list[i](payload);
      } catch {
        // ignore listener errors
      }
    }
  }
}
