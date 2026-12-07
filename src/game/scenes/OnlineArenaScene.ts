import Phaser from 'phaser';
import {
  lerpAngleRad,
  normalizeAngleRad,
  stepTankMovement,
  type TankKinematicsState,
  type TankPhysicsWorldParams,
} from '../../../shared/math/PlayerPhysicsMath';
import { isPointInsideCircle } from '../../../shared/math/GeometryMath';
import {
  ONLINE_PLAYER_COLOR_PRESETS,
  type OnlineActionFeedbackPayload,
  type OnlineCombatEventPayload,
  type Phase1PlayerInputPayload,
} from '../../../shared/protocol/GameProtocol';
import {
  EVOLUTION_DEFINITIONS,
  EVOLUTION_MILESTONE_LEVELS,
  INITIAL_EVOLUTION_ID,
} from '../../../shared/config/EvolutionConfig';
import {
  findAuxiliarySkillById,
  REPAIR_STATION_OPTIONS_CONFIG,
  SAFE_ZONE_STATIONS_CONFIG,
} from '../../../shared/config/EconomyConfig';
import { PARRY_DEFAULT_CONFIG } from '../../../shared/config/ParryConfig';
import { resolveThermalConfigForEvolution } from '../../../shared/config/WeaponHeatConfig';
import { ARENA_CONFIG } from '../config/ArenaConfig';
import { ENEMY_ARCHETYPES } from '../config/EnemyConfig';
import { PLAYER_BASE_CONFIG } from '../config/PlayerConfig';
import { POLYGON_ARCHETYPES } from '../config/PolygonConfig';
import {
  SAFE_ZONE_CONFIG,
  SAFE_ZONE_PAVER_TEXTURES,
} from '../config/SafeZoneConfig';
import { EnemyTankEntity } from '../entities/EnemyTankEntity';
import { PlayerEntity } from '../entities/PlayerEntity';
import { PolygonEntity } from '../entities/PolygonEntity';
import { AimSystem } from '../systems/AimSystem';
import { CameraSystem } from '../systems/CameraSystem';
import {
  InputController,
  type TouchOneShotAction,
} from '../systems/InputController';
import { OnlineAudioController } from '../systems/OnlineAudioController';
import { OnlineVfxSystem } from '../systems/OnlineVfxSystem';
import { SafeZoneSystem } from '../systems/SafeZoneSystem';
import {
  type ArenaTelemetryState,
  type AuxiliarySkillSlotKey,
  type AuxiliarySlotStatus,
  type AuxiliarySlotTelemetryState,
  type BossArchetypeId,
  type BossSystemTelemetryState,
  type EnemyAIState,
  type EnemyArchetypeId,
  type EnemyRadarPoint,
  type EvolutionDefinitionSpec,
  type GeometricHullSpec,
  type PlayerAbilityState,
  type PlayerEconomyTelemetryState,
  type PlayerEvolutionState,
  type PlayerParryState,
  type PlayerWeaponHeatState,
  type ResourceGainNotificationSnapshot,
  type SafeZoneStationKind,
  type SafeZoneStationPlacementSpec,
  type Vector2D,
} from '../types/GameTypes';
import { ArenaMapBuilder } from '../world/ArenaMapBuilder';
import {
  onlineRoomService,
  type OnlineEnemySnapshot,
  type OnlinePlayerSnapshot,
  type OnlinePolygonSnapshot,
  type OnlineProjectileSnapshot,
  type OnlineSessionSnapshot,
} from '../../network/ColyseusClient';

export interface OnlineArenaPlayerMinimapDot {
  readonly sessionId: string;
  readonly name: string;
  readonly colorHex: string;
  readonly isHost: boolean;
  readonly isLocal: boolean;
  readonly connected: boolean;
  readonly isDefeated: boolean;
  readonly level: number;
  readonly currentHp: number;
  readonly maxHp: number;
  readonly x: number;
  readonly y: number;
}

export interface OnlineArenaExtraState {
  readonly roomCode: string;
  readonly localSessionId: string;
  readonly localPlayerName: string;
  readonly isLocalHost: boolean;
  readonly playerCount: number;
  readonly maxPlayers: number;
  readonly respawnRemainingMs: number;
  readonly players: readonly OnlineArenaPlayerMinimapDot[];
}

export type OnlineArenaTelemetryListener = (
  telemetry: ArenaTelemetryState,
  extras: OnlineArenaExtraState
) => void;

interface PendingPredictedInput {
  readonly seq: number;
  readonly moveX: number;
  readonly moveY: number;
  readonly aimAngle: number;
  readonly dtMs: number;
}

interface SyncedTankActor {
  readonly sessionId: string;
  readonly isLocal: boolean;
  readonly entity: PlayerEntity;
  readonly labelText: Phaser.GameObjects.Text;
  readonly statusRing: Phaser.GameObjects.Graphics;
  colorIndex: number;
  name: string;
  isHost: boolean;
  connected: boolean;
  level: number;
  currentHp: number;
  maxHp: number;
  isDefeated: boolean;
  appliedEvolutionId: string;
  lastDamageSeq: number;
  parryStatus: string;
  abilityStatus: string;
  abilityActiveRemainingMs: number;
  abilityShieldCurrent: number;
  abilityShieldMax: number;
  activeTemporalDamageReductionPct: number;
  activeAuxSpeedMultiplier: number;
  slot1Status: AuxiliarySlotStatus;
  slot1SkillId: string | null;
  slot2Status: AuxiliarySlotStatus;
  slot2SkillId: string | null;
  weaponHeatTemp: number;
  weaponHeatMax: number;
  weaponHeatOverheated: boolean;
  serverX: number;
  serverY: number;
  serverVx: number;
  serverVy: number;
  serverHullRotation: number;
  serverAimAngle: number;
  serverLastProcessedSeq: number;
}

interface SyncedPolygonActor {
  readonly id: string;
  readonly entity: PolygonEntity;
  serverX: number;
  serverY: number;
  serverRotation: number;
  hp: number;
  maxHp: number;
}

interface SyncedEnemyActor {
  readonly id: string;
  readonly entity: EnemyTankEntity;
  readonly archetypeId: EnemyArchetypeId;
  serverX: number;
  serverY: number;
  serverHullRotation: number;
  serverAimAngle: number;
  hp: number;
  maxHp: number;
  aiState: EnemyAIState;
}

interface SyncedProjectileActor {
  readonly id: string;
  faction: 'PLAYER' | 'ENEMY';
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  colorNum: number;
  shape: EvolutionDefinitionSpec['weaponLoadout']['projectileSpec']['shape'];
  trailLength: number;
  isDevastator: boolean;
}

interface TimedResourceNotice {
  readonly id: string;
  readonly sourceLabel: string;
  readonly modulesAdded: number;
  readonly partsAdded: number;
  readonly expiresAtMs: number;
}

const INPUT_SEND_INTERVAL_MS = 33; // ~30 Hz hacia el servidor autoritativo
const TELEMETRY_INTERVAL_MS = 80;
const RESOURCE_NOTICE_DURATION_MS = 3200;

const EVOLUTION_BY_ID = new Map<string, EvolutionDefinitionSpec>(
  EVOLUTION_DEFINITIONS.map((def) => [def.id, def])
);

const ZERO_ENEMY_COUNTS: Record<EnemyArchetypeId, number> = {
  SENTINEL_SCOUT: 0,
  VANGUARD_STRIKER: 0,
  INTERCEPTOR_VELOZ: 0,
  COLOSO_BLINDADO: 0,
  FRANCOTIRADOR: 0,
  APEX_BOSS: 0,
};

const ZERO_BOSS_COUNTS: Record<BossArchetypeId, number> = {
  MOTHERSHIP_CRIMSON: 0,
  DESTROYER_SOLAR: 0,
  PREDATOR_VORTEX: 0,
  TITAN_SIEGE: 0,
  EYE_VOID: 0,
};

const IDLE_BOSS_TELEMETRY: BossSystemTelemetryState = {
  familyKillCounts: { ...ZERO_ENEMY_COUNTS },
  familyKillsTowardsNextBoss: { ...ZERO_ENEMY_COUNTS },
  killsRequiredPerBoss: 10,
  activeBoss: null,
  spawnWarning: null,
  queuedBossIds: [],
  queuedBossNames: [],
  bossesDefeatedTotal: 0,
  defeatedBossCountsByArchetype: { ...ZERO_BOSS_COUNTS },
  unlockedRewards: [],
  bannerNotification: null,
};

function colorNumberToCssHex(color: number): string {
  return `#${(color & 0xffffff).toString(16).padStart(6, '0')}`;
}

function cssHexToColorNumber(hex: string, fallback: number = 0x38bdf8): number {
  const cleaned = hex.replace('#', '').trim();
  const parsed = Number.parseInt(cleaned, 16);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function getEvolutionDefOrBase(evolutionId: string): EvolutionDefinitionSpec {
  return (
    EVOLUTION_BY_ID.get(evolutionId) ??
    EVOLUTION_BY_ID.get(INITIAL_EVOLUTION_ID) ??
    EVOLUTION_DEFINITIONS[0]
  );
}

/**
 * Escena Phaser para el modo ONLINE_COOP conectada 100% al estado autoritativo
 * de Colyseus y compatible con la misma interfaz completa (HUD, Árbol de Evoluciones,
 * estaciones de Zona Segura, minimapa, teclado, mando y controles táctiles) del modo OFFLINE.
 */
export class OnlineArenaScene extends Phaser.Scene {
  private readonly onTelemetryUpdate?: OnlineArenaTelemetryListener;

  private mapBuilder!: ArenaMapBuilder;
  private safeZoneSystem!: SafeZoneSystem;
  private stationsGraphics!: Phaser.GameObjects.Graphics;
  private projectilesGraphics!: Phaser.GameObjects.Graphics;
  private worldEffectsGraphics!: Phaser.GameObjects.Graphics;
  private readonly stationLabels: Phaser.GameObjects.Text[] = [];
  private inputController!: InputController;
  private aimSystem!: AimSystem;
  private cameraSystem!: CameraSystem;
  private audioController?: OnlineAudioController;
  private vfxSystem?: OnlineVfxSystem;
  private initialAudioMuted: boolean = false;

  private readonly actors = new Map<string, SyncedTankActor>();
  private readonly polygonActors = new Map<string, SyncedPolygonActor>();
  private readonly enemyActors = new Map<string, SyncedEnemyActor>();
  private readonly projectileActors = new Map<string, SyncedProjectileActor>();
  private readonly processedEventIds = new Set<string>();
  private readonly processedEventOrder: string[] = [];
  private lastThrusterWakeEmitMs: number = 0;
  private lastOverdriveSparkEmitMs: number = 0;

  private unsubscribeSession: (() => void) | null = null;
  private unsubscribeActionFeedback: (() => void) | null = null;
  private unsubscribeCombatEvent: (() => void) | null = null;
  private latestSessionSnapshot: OnlineSessionSnapshot =
    onlineRoomService.getSnapshot();

  // Callbacks de UI (teclado / mando)
  private onToggleMinimapFromGamepad?: () => void;
  private onToggleHudFromGamepad?: () => void;
  private onToggleEvolutionTreeFromGamepad?: () => void;
  private onCloseEvolutionTreeFromGamepad?: () => void;

  // Control explícito de ciclo de vida
  private sceneReady: boolean = false;
  private isCleanedUp: boolean = false;
  private currentFrameTimeMs: number = 0;

  // Predicción y reconciliación del jugador local
  private localPredicted: TankKinematicsState | null = null;
  private readonly pendingInputs: PendingPredictedInput[] = [];
  private inputSeqCounter: number = 0;
  private lastInputSendMs: number = 0;
  private lastSentMoveX: number = 0;
  private lastSentMoveY: number = 0;
  private lastSentAimAngle: number = 0;
  private lastSentFirePressed: boolean = false;
  private lastTelemetryEmitMs: number = 0;
  private hasCenteredCameraOnce: boolean = false;

  // Bloqueo selectivo por modales (solo bloquea a este jugador sin pausar la sala)
  private externalModalBlocked: boolean = false;
  private activeStationModal: SafeZoneStationKind | null = null;
  private nearbyStation: SafeZoneStationKind | null = null;
  private nearbyStationName: string | null = null;
  private lastSentCombatBlocked: boolean | null = null;

  // Feedback local efímero derivado de mensajes autoritativos del servidor
  private readonly resourceNotices: TimedResourceNotice[] = [];
  private resourceNoticeCounter: number = 0;
  private lastStationFeedback: {
    readonly kind: 'SUCCESS' | 'ERROR';
    readonly message: string;
  } | null = null;
  private lastAuxiliaryActivationFeedback: {
    readonly slotKey: AuxiliarySkillSlotKey;
    readonly accepted: boolean;
    readonly rejectionReason: null;
    readonly message: string;
  } | null = null;
  private perfectParryBannerUntilMs: number = 0;

  constructor(onTelemetryUpdate?: OnlineArenaTelemetryListener) {
    super({ key: 'OnlineArenaScene' });
    this.onTelemetryUpdate = onTelemetryUpdate;
  }

  public setUiToggleCallbacks(callbacks: {
    onToggleMinimap?: () => void;
    onToggleHud?: () => void;
    onToggleEvolutionTree?: () => void;
    onCloseEvolutionTree?: () => void;
  }): void {
    this.onToggleMinimapFromGamepad = callbacks.onToggleMinimap;
    this.onToggleHudFromGamepad = callbacks.onToggleHud;
    this.onToggleEvolutionTreeFromGamepad = callbacks.onToggleEvolutionTree;
    this.onCloseEvolutionTreeFromGamepad = callbacks.onCloseEvolutionTree;
  }

  public setAudioMuted(muted: boolean): void {
    this.initialAudioMuted = muted;
    this.audioController?.setMuted(muted);
    if (this.sound) {
      this.sound.mute = muted;
    }
  }

  public preload(): void {
    const { BASECOLOR, AO, HEIGHT } = SAFE_ZONE_PAVER_TEXTURES;
    if (!this.textures.exists(BASECOLOR.key)) {
      this.load.image(BASECOLOR.key, BASECOLOR.url);
    }
    if (!this.textures.exists(AO.key)) {
      this.load.image(AO.key, AO.url);
    }
    if (!this.textures.exists(HEIGHT.key)) {
      this.load.image(HEIGHT.key, HEIGHT.url);
    }
    OnlineAudioController.preloadAssets(this);
  }

  public create(): void {
    this.isCleanedUp = false;
    this.sceneReady = false;
    this.hasCenteredCameraOnce = false;
    this.lastSentCombatBlocked = null;
    this.processedEventIds.clear();
    this.processedEventOrder.length = 0;

    this.input.setDefaultCursor('crosshair');

    // 1. Mapa 4200×4200 y Zona Segura permanente
    this.mapBuilder = new ArenaMapBuilder(this, ARENA_CONFIG);
    this.mapBuilder.build();

    this.safeZoneSystem = new SafeZoneSystem(this, SAFE_ZONE_CONFIG);

    // 2. Estaciones permanentes + capas de proyectiles, efectos y audio autoritativos
    this.stationsGraphics = this.add.graphics();
    this.stationsGraphics.setDepth(8);
    this.createSafeZoneStationLabels();
    this.renderSafeZoneStations(0);

    this.projectilesGraphics = this.add.graphics();
    this.projectilesGraphics.setDepth(26);

    this.worldEffectsGraphics = this.add.graphics();
    this.worldEffectsGraphics.setDepth(28);

    this.audioController = new OnlineAudioController(
      this,
      this.initialAudioMuted
    );
    this.vfxSystem = new OnlineVfxSystem(this);

    // 3. Entrada completa (teclado/ratón + táctil + mando), apuntado y cámara
    this.inputController = new InputController(this);
    this.aimSystem = new AimSystem(this, PLAYER_BASE_CONFIG.aimTurnLerp);
    this.cameraSystem = new CameraSystem(
      this,
      ARENA_CONFIG,
      SAFE_ZONE_CONFIG.centerX,
      SAFE_ZONE_CONFIG.centerY
    );

    // 4. Suscribirse al estado y eventos autoritativos del servidor
    this.sceneReady = true;

    this.unsubscribeSession = onlineRoomService.subscribe((snapshot) => {
      this.latestSessionSnapshot = snapshot;
      this.syncWorldFromSnapshot(snapshot);
    });

    this.unsubscribeActionFeedback = onlineRoomService.subscribeActionFeedback(
      (feedback) => {
        this.handleServerActionFeedback(feedback);
      }
    );

    this.unsubscribeCombatEvent = onlineRoomService.subscribeCombatEvent(
      (event) => {
        this.handleServerCombatEvent(event);
      }
    );

    this.syncCombatBlockedToServer();
    this.emitTelemetry(0);

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.cleanupScene();
    });
    this.events.once(Phaser.Scenes.Events.DESTROY, () => {
      this.cleanupScene();
    });
  }

  public update(timeMs: number, deltaMs: number): void {
    if (!this.sceneReady || this.isCleanedUp) {
      return;
    }

    this.currentFrameTimeMs = timeMs;

    if (
      this.actors.size === 0 &&
      this.latestSessionSnapshot.players.length > 0
    ) {
      this.syncWorldFromSnapshot(this.latestSessionSnapshot);
    }

    const safeDeltaMs = Math.max(0, Math.min(deltaMs, 100));
    const dtSec = safeDeltaMs / 1000;
    const localSessionId = this.latestSessionSnapshot.localSessionId;
    const localPlayerSnap = this.getLocalPlayerSnapshot();
    const localActor = localSessionId
      ? this.actors.get(localSessionId)
      : undefined;

    this.renderSafeZoneStations(timeMs);
    this.vfxSystem?.beginFrame();

    const shouldEmitOverdriveSparks =
      timeMs - this.lastOverdriveSparkEmitMs >= 36;
    if (shouldEmitOverdriveSparks) {
      this.lastOverdriveSparkEmitMs = timeMs;
    }
    const shouldEmitThrusterWake =
      timeMs - this.lastThrusterWakeEmitMs >= 72;
    if (shouldEmitThrusterWake) {
      this.lastThrusterWakeEmitMs = timeMs;
    }

    if (localActor && this.localPredicted && localPlayerSnap) {
      if (!this.hasCenteredCameraOnce) {
        this.cameraSystem.centerOnPlayerImmediately(localActor.entity);
        this.hasCenteredCameraOnce = true;
      }

      const rawInput = this.inputController.sampleInputSnapshot(timeMs, {
        x: this.localPredicted.x,
        y: this.localPredicted.y,
      });

      // Atajos de UI desde mando (M solo en mando para no duplicar el listener de teclado en App.tsx)
      if (
        rawInput.isMinimapToggleJustPressed &&
        this.inputController.getInputDeviceTelemetry().activeInputMode ===
          'GAMEPAD'
      ) {
        this.onToggleMinimapFromGamepad?.();
      }
      if (rawInput.isHudToggleJustPressed) {
        this.onToggleHudFromGamepad?.();
      }
      if (rawInput.isEvolutionTreeToggleJustPressed) {
        this.onToggleEvolutionTreeFromGamepad?.();
      }
      if (rawInput.isGamepadCancelJustPressed) {
        if (this.activeStationModal !== null) {
          this.closeStationModal();
        } else {
          this.onCloseEvolutionTreeFromGamepad?.();
        }
      }

      // Detectar cercanía a las 3 estaciones permanentes de Zona Segura
      this.updateNearbyStationState(this.localPredicted, localPlayerSnap.isDefeated);

      // Interacción con estación cercana [F] / botón táctil / mando Y
      if (
        rawInput.isStationInteractJustPressed &&
        !this.externalModalBlocked &&
        !localPlayerSnap.isDefeated
      ) {
        if (this.activeStationModal !== null) {
          this.closeStationModal();
        } else if (this.nearbyStation !== null) {
          this.openNearbyStationModal();
        }
      }

      const isActionBlocked =
        this.externalModalBlocked ||
        this.activeStationModal !== null ||
        this.inputController.isGameplayInputBlocked() ||
        localPlayerSnap.isDefeated;

      // Acciones de combate one-shot hacia el servidor autoritativo
      if (!isActionBlocked) {
        if (rawInput.isParryJustPressed) {
          onlineRoomService.activateParry();
        }
        if (rawInput.isSpecialAbilityJustPressed) {
          onlineRoomService.activateSpecialAbility();
        }
        if (rawInput.isAuxSlot1JustPressed) {
          onlineRoomService.activateAuxiliarySkill('SLOT_1');
        }
        if (rawInput.isAuxSlot2JustPressed) {
          onlineRoomService.activateAuxiliarySkill('SLOT_2');
        }
      }

      const moveX = isActionBlocked ? 0 : rawInput.moveX;
      const moveY = isActionBlocked ? 0 : rawInput.moveY;
      const isPrimaryFirePressed = isActionBlocked
        ? false
        : rawInput.isPrimaryFirePressed;

      const desiredAimAngle = normalizeAngleRad(
        Math.atan2(
          rawInput.aimWorldY - this.localPredicted.y,
          rawInput.aimWorldX - this.localPredicted.x
        )
      );

      const localPhysicsParams = this.buildLocalPhysicsParams(localPlayerSnap);

      // 1. Predicción local usando la evolución y multiplicadores activos del servidor
      this.localPredicted = stepTankMovement(
        this.localPredicted,
        {
          moveX,
          moveY,
          aimAngle: desiredAimAngle,
        },
        safeDeltaMs,
        localPhysicsParams
      );

      // 2. Enviar entrada al servidor (~30 Hz o al cambiar de movimiento/apuntado/disparo)
      const movedChanged =
        Math.abs(moveX - this.lastSentMoveX) > 0.04 ||
        Math.abs(moveY - this.lastSentMoveY) > 0.04;
      const aimChanged =
        Math.abs(normalizeAngleRad(desiredAimAngle - this.lastSentAimAngle)) >
        0.04;
      const fireChanged = isPrimaryFirePressed !== this.lastSentFirePressed;

      if (
        timeMs - this.lastInputSendMs >= INPUT_SEND_INTERVAL_MS ||
        movedChanged ||
        aimChanged ||
        fireChanged
      ) {
        this.inputSeqCounter += 1;
        const payload: Phase1PlayerInputPayload = {
          seq: this.inputSeqCounter,
          moveX: Math.round(moveX * 1000) / 1000,
          moveY: Math.round(moveY * 1000) / 1000,
          aimAngle: Math.round(desiredAimAngle * 10000) / 10000,
          isPrimaryFirePressed,
        };
        onlineRoomService.sendPlayerInput(payload);
        this.pendingInputs.push({
          seq: payload.seq,
          moveX: payload.moveX,
          moveY: payload.moveY,
          aimAngle: payload.aimAngle,
          dtMs: safeDeltaMs,
        });
        if (this.pendingInputs.length > 60) {
          this.pendingInputs.shift();
        }
        this.lastInputSendMs = timeMs;
        this.lastSentMoveX = moveX;
        this.lastSentMoveY = moveY;
        this.lastSentAimAngle = desiredAimAngle;
        this.lastSentFirePressed = isPrimaryFirePressed;
      }

      // 3. Reconciliación suave con el estado autoritativo del servidor
      this.reconcileLocalPrediction(localActor, localPhysicsParams, dtSec);

      // 4. Aplicar transformada al PlayerEntity local, retícula y cámara
      localActor.entity.setPosition(
        this.localPredicted.x,
        this.localPredicted.y
      );
      localActor.entity.setHullRotation(this.localPredicted.hullRotation);
      localActor.entity.setAimAngle(this.localPredicted.aimAngle);
      localActor.entity.updateVisualEffects(safeDeltaMs, timeMs);

      this.aimSystem.update(localActor.entity, {
        ...rawInput,
        isPrimaryFirePressed,
      });
      this.cameraSystem.update(localActor.entity, rawInput);
      this.updateActorDecorations(localActor, timeMs);
      this.renderActorCombatEffects(
        localActor,
        { x: this.localPredicted.vx, y: this.localPredicted.vy },
        timeMs,
        shouldEmitOverdriveSparks,
        shouldEmitThrusterWake
      );

      this.safeZoneSystem.update(
        localActor.entity.getPosition(),
        timeMs,
        safeDeltaMs
      );
    } else {
      this.safeZoneSystem.update(
        {
          x: SAFE_ZONE_CONFIG.centerX,
          y: SAFE_ZONE_CONFIG.centerY,
        },
        timeMs,
        safeDeltaMs
      );
    }

    // 5. Interpolación suave para aliados remotos
    const remotePosAlpha = 1 - Math.exp(-14 * dtSec);
    const remoteRotAlpha = 1 - Math.exp(-16 * dtSec);

    this.actors.forEach((actor) => {
      if (actor.isLocal) return;

      const curPos = actor.entity.getPosition();
      const distSq =
        (actor.serverX - curPos.x) * (actor.serverX - curPos.x) +
        (actor.serverY - curPos.y) * (actor.serverY - curPos.y);

      if (distSq > 260 * 260) {
        actor.entity.setPosition(actor.serverX, actor.serverY);
      } else {
        const nextX = curPos.x + (actor.serverX - curPos.x) * remotePosAlpha;
        const nextY = curPos.y + (actor.serverY - curPos.y) * remotePosAlpha;
        actor.entity.setPosition(nextX, nextY);
      }

      actor.entity.setHullRotation(
        lerpAngleRad(
          actor.entity.getHullRotation(),
          actor.serverHullRotation,
          remoteRotAlpha
        )
      );
      actor.entity.setAimAngle(
        lerpAngleRad(
          actor.entity.getAimAngle(),
          actor.serverAimAngle,
          remoteRotAlpha
        )
      );
      actor.entity.updateVisualEffects(safeDeltaMs, timeMs);
      this.updateActorDecorations(actor, timeMs);
      this.renderActorCombatEffects(
        actor,
        { x: actor.serverVx, y: actor.serverVy },
        timeMs,
        shouldEmitOverdriveSparks,
        shouldEmitThrusterWake
      );
    });

    // 6. Interpolación suave y animación de impacto para polígonos y enemigos autoritativos
    const worldPosAlpha = 1 - Math.exp(-10 * dtSec);
    const worldRotAlpha = 1 - Math.exp(-10 * dtSec);

    this.polygonActors.forEach((poly) => {
      // Actualizar destello de impacto y escala elástica manteniendo la rotación autoritativa del servidor
      poly.entity.update(timeMs, safeDeltaMs);
      const curPos = poly.entity.getPosition();
      poly.entity.setPosition(
        curPos.x + (poly.serverX - curPos.x) * worldPosAlpha,
        curPos.y + (poly.serverY - curPos.y) * worldPosAlpha
      );
      poly.entity.setRotation(
        lerpAngleRad(poly.entity.getRotation(), poly.serverRotation, worldRotAlpha)
      );
    });

    this.enemyActors.forEach((enemy) => {
      const curPos = enemy.entity.getPosition();
      const distSq =
        (enemy.serverX - curPos.x) * (enemy.serverX - curPos.x) +
        (enemy.serverY - curPos.y) * (enemy.serverY - curPos.y);
      if (distSq > 320 * 320) {
        enemy.entity.setPosition(enemy.serverX, enemy.serverY);
      } else {
        enemy.entity.setPosition(
          curPos.x + (enemy.serverX - curPos.x) * worldPosAlpha,
          curPos.y + (enemy.serverY - curPos.y) * worldPosAlpha
        );
      }
      enemy.entity.setHullRotation(
        lerpAngleRad(
          enemy.entity.getHullRotation(),
          enemy.serverHullRotation,
          worldRotAlpha
        )
      );
      enemy.entity.setAimAngle(
        lerpAngleRad(
          enemy.entity.getAimAngle(),
          enemy.serverAimAngle,
          worldRotAlpha
        )
      );
      enemy.entity.updateVisuals(timeMs, safeDeltaMs);
    });

    // 7. Renderizar proyectiles geométricos + barras de vida de mundo + sistema VFX completo
    this.stepAndRenderProjectiles(dtSec);
    this.renderWorldHealthBarsAndEffects();
    this.vfxSystem?.finishFrame(timeMs, safeDeltaMs);

    if (timeMs - this.lastTelemetryEmitMs >= TELEMETRY_INTERVAL_MS) {
      this.lastTelemetryEmitMs = timeMs;
      this.emitTelemetry(timeMs);
    }
  }

  /**
   * Bloquea las acciones de movimiento y combate SOLO de este jugador cuando tiene un menú,
   * modal o campo de texto abierto, sin pausar la sala para el resto de jugadores.
   */
  public setCombatBlocked(blocked: boolean): void {
    this.externalModalBlocked = blocked;
    const effectiveBlocked =
      this.externalModalBlocked || this.activeStationModal !== null;
    this.inputController?.setGameplayInputBlocked(effectiveBlocked);
    if (effectiveBlocked) {
      this.inputController?.resetTouchControls();
    }
    this.syncCombatBlockedToServer();
  }

  public setInputLocked(locked: boolean): void {
    this.setCombatBlocked(locked);
  }

  public openNearbyStationModal(): boolean {
    if (!this.nearbyStation) {
      return false;
    }
    const localPlayer = this.getLocalPlayerSnapshot();
    if (localPlayer?.isDefeated) {
      return false;
    }
    this.activeStationModal = this.nearbyStation;
    this.inputController?.setGameplayInputBlocked(true);
    this.inputController?.resetTouchControls();
    this.syncCombatBlockedToServer();
    this.emitTelemetry(this.currentFrameTimeMs);
    return true;
  }

  public closeStationModal(): void {
    if (this.activeStationModal === null) return;
    this.activeStationModal = null;
    this.inputController?.setGameplayInputBlocked(this.externalModalBlocked);
    this.syncCombatBlockedToServer();
    this.emitTelemetry(this.currentFrameTimeMs);
  }

  public setTouchMoveVector(x: number, y: number): void {
    this.inputController?.setTouchMoveVector(x, y);
  }

  public setTouchMoveInput(x: number, y: number): void {
    this.setTouchMoveVector(x, y);
  }

  public setTouchAimVector(x: number, y: number, isFiring: boolean): void {
    this.inputController?.setTouchAimVector(x, y, isFiring);
  }

  public setTouchAimInput(x: number, y: number, isFiring: boolean): void {
    this.setTouchAimVector(x, y, isFiring);
  }

  public triggerTouchAction(action: TouchOneShotAction): void {
    this.inputController?.queueTouchAction(action);
  }

  public resetTouchControls(): void {
    this.inputController?.resetTouchControls();
  }

  public resetTouchInputs(): void {
    this.resetTouchControls();
  }

  public adjustZoom(delta: number): void {
    if (!this.cameraSystem) return;
    this.cameraSystem.setZoom(this.cameraSystem.getZoom() + delta);
  }

  public resetZoom(): void {
    if (!this.cameraSystem) return;
    this.cameraSystem.setZoom(this.cameraSystem.getDefaultZoom());
  }

  public recenterCamera(): void {
    const localSessionId = this.latestSessionSnapshot.localSessionId;
    const localActor = localSessionId
      ? this.actors.get(localSessionId)
      : undefined;
    if (localActor && this.cameraSystem) {
      this.cameraSystem.centerOnPlayerImmediately(localActor.entity);
    }
  }

  private syncCombatBlockedToServer(): void {
    const effectiveBlocked =
      this.externalModalBlocked || this.activeStationModal !== null;
    if (this.lastSentCombatBlocked === effectiveBlocked) {
      return;
    }
    this.lastSentCombatBlocked = effectiveBlocked;
    onlineRoomService.setCombatBlocked(effectiveBlocked);
  }

  private getLocalPlayerSnapshot(): OnlinePlayerSnapshot | undefined {
    const localId = this.latestSessionSnapshot.localSessionId;
    if (!localId) return undefined;
    return this.latestSessionSnapshot.players.find(
      (p) => p.sessionId === localId
    );
  }

  private buildLocalPhysicsParams(
    player: OnlinePlayerSnapshot
  ): TankPhysicsWorldParams {
    const evo = getEvolutionDefOrBase(player.currentEvolutionId);
    const speedMult =
      Math.max(0.25, player.effectiveSpeedMultiplier) *
      Math.max(0.25, player.activeAuxSpeedMultiplier);
    return {
      movement: {
        maxSpeed: evo.movement.maxSpeed * speedMult,
        acceleration: evo.movement.acceleration * speedMult,
        drag: evo.movement.drag,
        hullTurnLerp: evo.movement.hullTurnLerp,
      },
      aimTurnLerp: PLAYER_BASE_CONFIG.aimTurnLerp,
      hullRadius: evo.hull.radius,
      worldWidth: ARENA_CONFIG.worldWidth,
      worldHeight: ARENA_CONFIG.worldHeight,
    };
  }

  private updateNearbyStationState(pos: Vector2D, isDefeated: boolean): void {
    const specs: SafeZoneStationPlacementSpec[] = [
      SAFE_ZONE_STATIONS_CONFIG.REPAIR_STATION,
      SAFE_ZONE_STATIONS_CONFIG.SKILL_MACHINE,
      SAFE_ZONE_STATIONS_CONFIG.INVENTORY_STATION,
    ];

    let closest: SafeZoneStationPlacementSpec | null = null;
    let closestDist = Infinity;

    if (!isDefeated) {
      for (const spec of specs) {
        const dist = Math.hypot(pos.x - spec.x, pos.y - spec.y);
        if (dist <= spec.interactionRadiusPx && dist < closestDist) {
          closest = spec;
          closestDist = dist;
        }
      }
    }

    this.nearbyStation = closest ? closest.kind : null;
    this.nearbyStationName = closest ? closest.displayName : null;

    if (
      this.activeStationModal !== null &&
      (isDefeated || this.nearbyStation !== this.activeStationModal)
    ) {
      this.activeStationModal = null;
      this.syncCombatBlockedToServer();
    }
  }

  private handleServerActionFeedback(payload: OnlineActionFeedbackPayload): void {
    const now = this.currentFrameTimeMs;
    if (payload.scope === 'RESOURCE') {
      const modulesAdded = payload.modulesAdded ?? 0;
      const partsAdded = payload.partsAdded ?? 0;
      if (modulesAdded > 0 || partsAdded > 0) {
        this.resourceNoticeCounter += 1;
        this.resourceNotices.unshift({
          id: `res-${this.resourceNoticeCounter}`,
          sourceLabel: payload.sourceLabel || payload.message || 'Recurso',
          modulesAdded,
          partsAdded,
          expiresAtMs: now + RESOURCE_NOTICE_DURATION_MS,
        });
        if (this.resourceNotices.length > 4) {
          this.resourceNotices.length = 4;
        }
      }
    } else if (payload.scope === 'STATION') {
      this.lastStationFeedback = {
        kind: payload.accepted ? 'SUCCESS' : 'ERROR',
        message: payload.message,
      };
    } else if (payload.scope === 'AUX_SKILL') {
      this.lastAuxiliaryActivationFeedback = {
        slotKey: 'SLOT_1',
        accepted: payload.accepted,
        rejectionReason: null,
        message: payload.message,
      };
    }
    this.emitTelemetry(now);
  }

  private handleServerCombatEvent(event: OnlineCombatEventPayload): void {
    if (!this.sceneReady || this.isCleanedUp) {
      return;
    }

    // Deduplicación estricta por eventId autoritativo del servidor
    if (event.eventId) {
      if (this.processedEventIds.has(event.eventId)) {
        return;
      }
      this.processedEventIds.add(event.eventId);
      this.processedEventOrder.push(event.eventId);
      if (this.processedEventOrder.length > 512) {
        const oldest = this.processedEventOrder.shift();
        if (oldest) {
          this.processedEventIds.delete(oldest);
        }
      }
    }

    const now = this.currentFrameTimeMs;
    const localSessionId = this.latestSessionSnapshot.localSessionId;
    const isLocal = Boolean(localSessionId) && event.sessionId === localSessionId;
    const localActor = localSessionId
      ? this.actors.get(localSessionId)
      : undefined;
    const listenerPos: Vector2D = localActor
      ? localActor.entity.getPosition()
      : { x: SAFE_ZONE_CONFIG.centerX, y: SAFE_ZONE_CONFIG.centerY };

    let coolDurationSec = 5.5;
    if (localActor) {
      const localEvo = getEvolutionDefOrBase(localActor.appliedEvolutionId);
      const thermalCfg = resolveThermalConfigForEvolution(
        localEvo.branch,
        localEvo.requiredLevel
      );
      coolDurationSec =
        thermalCfg.maxTemperature / Math.max(1, thermalCfg.coolingRatePerSecond);
    }

    // 1. Reproducir audio autoritativo sincronizado (con atenuación espacial para aliados)
    this.audioController?.playForCombatEvent(
      event,
      localSessionId,
      listenerPos,
      now,
      coolDurationSec
    );

    const eventColor = event.colorHex
      ? cssHexToColorNumber(event.colorHex, 0x38bdf8)
      : 0x38bdf8;

    // 2. Disparar animaciones, partículas y efectos visuales equivalentes a OFFLINE
    switch (event.kind) {
      case 'SHOT_FIRED': {
        const actor = this.actors.get(event.sessionId);
        if (actor) {
          const evo = getEvolutionDefOrBase(actor.appliedEvolutionId);
          const pos = actor.entity.getPosition();
          const aimAngle = actor.entity.getAimAngle();
          const cosAim = Math.cos(aimAngle);
          const sinAim = Math.sin(aimAngle);

          for (const mount of evo.weaponLoadout.mounts) {
            actor.entity.applyVisualBarrelRecoil(
              mount.slotId,
              Math.max(4.5, mount.recoilDistance)
            );
            const fireAngle = aimAngle + mount.angleOffsetRad;
            const mountBaseX =
              pos.x + mount.offsetX * cosAim - mount.offsetY * sinAim;
            const mountBaseY =
              pos.y + mount.offsetX * sinAim + mount.offsetY * cosAim;
            const muzzleX = mountBaseX + Math.cos(fireAngle) * (mount.length + 3);
            const muzzleY = mountBaseY + Math.sin(fireAngle) * (mount.length + 3);
            this.vfxSystem?.spawnMuzzleFlash(
              muzzleX,
              muzzleY,
              fireAngle,
              eventColor,
              now
            );
          }
        }
        return;
      }

      case 'ENEMY_SHOT_FIRED': {
        const enemyActor = event.enemyId
          ? this.enemyActors.get(event.enemyId)
          : undefined;
        if (enemyActor) {
          enemyActor.entity.triggerBarrelRecoil();
          const spec =
            ENEMY_ARCHETYPES[enemyActor.archetypeId] ??
            ENEMY_ARCHETYPES.SENTINEL_SCOUT;
          for (const mount of spec.weapon.mounts) {
            const muzzle = enemyActor.entity.getMountMuzzleWorldPosition(mount);
            this.vfxSystem?.spawnMuzzleFlash(
              muzzle.position.x,
              muzzle.position.y,
              muzzle.directionAngleRad,
              eventColor,
              now
            );
          }
        } else {
          this.vfxSystem?.spawnMuzzleFlash(
            event.x,
            event.y,
            event.angleRad ?? 0,
            eventColor,
            now
          );
        }
        return;
      }

      case 'SAFE_ZONE_INTERCEPTED': {
        this.vfxSystem?.spawnProjectileImpact(
          event.x,
          event.y,
          event.radiusPx ?? 10,
          0x34d399,
          now
        );
        this.vfxSystem?.spawnShockwave(
          event.x,
          event.y,
          36,
          0x34d399,
          240,
          now
        );
        return;
      }

      case 'PROJECTILE_IMPACT': {
        this.vfxSystem?.spawnProjectileImpact(
          event.x,
          event.y,
          event.radiusPx ?? 6,
          eventColor,
          now
        );
        return;
      }

      case 'POLYGON_DESTROYED': {
        this.vfxSystem?.spawnPolygonDestruction(
          event.x,
          event.y,
          event.polygonType ?? 'SQUARE',
          event.amount ?? 0,
          isLocal,
          now
        );
        return;
      }

      case 'ENEMY_DESTROYED': {
        const archetypeId: EnemyArchetypeId =
          event.archetypeId && event.archetypeId in ENEMY_ARCHETYPES
            ? (event.archetypeId as EnemyArchetypeId)
            : 'SENTINEL_SCOUT';
        this.vfxSystem?.spawnEnemyDestruction(
          event.x,
          event.y,
          archetypeId,
          event.amount ?? 0,
          isLocal,
          now
        );
        return;
      }

      case 'DOUBLE_KILL': {
        this.vfxSystem?.spawnShockwave(event.x, event.y, 120, 0xfde047, 460, now);
        if (isLocal) {
          this.vfxSystem?.spawnFloatingLabel(
            event.x,
            event.y - 44,
            '¡DOBLE KILL!',
            '#fde047',
            '16px',
            38,
            1150,
            now
          );
        }
        return;
      }

      case 'EVOLUTION_CONFIRMED': {
        this.vfxSystem?.spawnEvolutionBurst(
          event.x,
          event.y,
          eventColor,
          event.label ?? 'Evolución',
          isLocal,
          now
        );
        return;
      }

      case 'PARRY_ACTIVATED': {
        this.vfxSystem?.spawnShockwave(
          event.x,
          event.y,
          event.radiusPx ?? 56,
          0xfef08a,
          200,
          now
        );
        return;
      }

      case 'PARRY_PERFECT': {
        if (isLocal) {
          this.perfectParryBannerUntilMs =
            now + PARRY_DEFAULT_CONFIG.perfectBannerDurationMs;
        }
        this.vfxSystem?.spawnPerfectParry(
          event.x,
          event.y,
          event.radiusPx ?? PARRY_DEFAULT_CONFIG.shockwaveRadiusPx,
          isLocal,
          now
        );
        return;
      }

      case 'PARRY_FAILED': {
        this.vfxSystem?.spawnFailedParry(
          event.x,
          event.y,
          event.radiusPx ?? 44,
          now
        );
        return;
      }

      case 'ABILITY_ACTIVATED': {
        this.vfxSystem?.spawnShockwave(
          event.x,
          event.y,
          event.radiusPx ?? 92,
          eventColor,
          380,
          now
        );
        if (isLocal && event.label) {
          this.vfxSystem?.spawnFloatingLabel(
            event.x,
            event.y - 46,
            event.label.toUpperCase(),
            event.colorHex ?? '#38bdf8',
            '13px',
            28,
            900,
            now
          );
        }
        return;
      }

      case 'SHIELD_ABSORB': {
        this.vfxSystem?.spawnShieldAbsorb(
          event.x,
          event.y,
          event.amount ?? 0,
          Boolean(event.shieldBroken),
          isLocal,
          now
        );
        return;
      }

      case 'AUX_SKILL_ACTIVATED': {
        if (event.auxSkillKind !== 'EMP_DISCHARGE') {
          this.vfxSystem?.spawnShockwave(
            event.x,
            event.y,
            event.radiusPx ?? 88,
            eventColor,
            360,
            now
          );
        }
        if (isLocal && event.label) {
          this.vfxSystem?.spawnFloatingLabel(
            event.x,
            event.y - 42,
            event.label.toUpperCase(),
            event.colorHex ?? '#38bdf8',
            '12px',
            26,
            850,
            now
          );
        }
        return;
      }

      case 'EMP_PULSE': {
        this.vfxSystem?.spawnEmpPulse(
          event.x,
          event.y,
          event.radiusPx ?? 240,
          now
        );
        return;
      }

      case 'DEVASTATOR_BLAST': {
        this.vfxSystem?.spawnGeometricExplosion(
          event.x,
          event.y,
          event.radiusPx ?? 130,
          0xf97316,
          eventColor,
          now
        );
        return;
      }

      case 'OVERHEAT_EXPLOSION': {
        this.vfxSystem?.spawnOverheatExplosion(event.x, event.y, isLocal, now);
        return;
      }

      case 'STATION_USED': {
        this.vfxSystem?.spawnShockwave(
          event.x,
          event.y,
          event.radiusPx ?? 115,
          eventColor,
          480,
          now
        );
        if (isLocal && event.label) {
          this.vfxSystem?.spawnFloatingLabel(
            event.x,
            event.y - 40,
            event.label,
            event.colorHex ?? '#34d399',
            '13px',
            30,
            950,
            now
          );
        }
        return;
      }

      case 'PLAYER_DAMAGED': {
        if ((event.amount ?? 0) > 0) {
          this.vfxSystem?.spawnFloatingLabel(
            event.x,
            event.y - 36,
            `-${event.amount} HP`,
            '#fb7185',
            '12px',
            24,
            720,
            now
          );
        }
        return;
      }

      case 'PLAYER_DEFEATED': {
        this.vfxSystem?.spawnGeometricExplosion(
          event.x,
          event.y,
          96,
          0xf43f5e,
          0xfda4af,
          now
        );
        if (isLocal) {
          this.vfxSystem?.spawnFloatingLabel(
            event.x,
            event.y - 46,
            'CHASIS DESTRUIDO · REAPARICIÓN 5s',
            '#fb7185',
            '13px',
            34,
            1300,
            now
          );
        }
        return;
      }

      case 'PLAYER_RESPAWNED': {
        this.vfxSystem?.spawnShockwave(event.x, event.y, 98, 0x34d399, 520, now);
        if (isLocal) {
          this.vfxSystem?.spawnFloatingLabel(
            event.x,
            event.y - 44,
            'REAPARICIÓN EN ZONA SEGURA',
            '#34d399',
            '13px',
            30,
            1050,
            now
          );
        }
        return;
      }
    }
  }

  private reconcileLocalPrediction(
    localActor: SyncedTankActor,
    physicsParams: TankPhysicsWorldParams,
    dtSec: number
  ): void {
    if (!this.localPredicted) return;

    while (
      this.pendingInputs.length > 0 &&
      this.pendingInputs[0].seq <= localActor.serverLastProcessedSeq
    ) {
      this.pendingInputs.shift();
    }

    let authoritativeTarget: TankKinematicsState = {
      x: localActor.serverX,
      y: localActor.serverY,
      vx: localActor.serverVx,
      vy: localActor.serverVy,
      hullRotation: localActor.serverHullRotation,
      aimAngle: localActor.serverAimAngle,
    };

    for (const pending of this.pendingInputs) {
      authoritativeTarget = stepTankMovement(
        authoritativeTarget,
        {
          moveX: pending.moveX,
          moveY: pending.moveY,
          aimAngle: pending.aimAngle,
        },
        pending.dtMs,
        physicsParams
      );
    }

    const dx = authoritativeTarget.x - this.localPredicted.x;
    const dy = authoritativeTarget.y - this.localPredicted.y;
    const errorDist = Math.hypot(dx, dy);

    if (errorDist > 180) {
      this.localPredicted = {
        ...this.localPredicted,
        x: authoritativeTarget.x,
        y: authoritativeTarget.y,
        vx: authoritativeTarget.vx,
        vy: authoritativeTarget.vy,
      };
    } else if (errorDist > 2.5) {
      const blend = 1 - Math.exp(-10 * dtSec);
      this.localPredicted = {
        ...this.localPredicted,
        x: this.localPredicted.x + dx * blend,
        y: this.localPredicted.y + dy * blend,
        vx:
          this.localPredicted.vx +
          (authoritativeTarget.vx - this.localPredicted.vx) * blend * 0.5,
        vy:
          this.localPredicted.vy +
          (authoritativeTarget.vy - this.localPredicted.vy) * blend * 0.5,
      };
    }
  }

  private syncWorldFromSnapshot(snapshot: OnlineSessionSnapshot): void {
    if (!this.sceneReady || this.isCleanedUp) {
      return;
    }

    this.syncPlayersFromSnapshot(snapshot);
    this.syncPolygonsFromSnapshot(snapshot.polygons);
    this.syncEnemiesFromSnapshot(snapshot.enemies);
    this.syncProjectilesFromSnapshot(snapshot.projectiles);
  }

  private syncPlayersFromSnapshot(snapshot: OnlineSessionSnapshot): void {
    const activeIds = new Set<string>();
    const now = this.currentFrameTimeMs;

    for (const player of snapshot.players) {
      activeIds.add(player.sessionId);
      const isLocal = player.sessionId === snapshot.localSessionId;
      const existing = this.actors.get(player.sessionId);

      if (!existing) {
        const created = this.createTankActor(player, isLocal);
        this.actors.set(player.sessionId, created);
        if (isLocal) {
          this.localPredicted = {
            x: player.x,
            y: player.y,
            vx: player.vx,
            vy: player.vy,
            hullRotation: player.hullRotation,
            aimAngle: player.aimAngle,
          };
          this.pendingInputs.length = 0;
          if (!this.hasCenteredCameraOnce && this.cameraSystem) {
            this.cameraSystem.centerOnPlayerImmediately(created.entity);
            this.hasCenteredCameraOnce = true;
          }
        }
      } else {
        existing.serverX = player.x;
        existing.serverY = player.y;
        existing.serverVx = player.vx;
        existing.serverVy = player.vy;
        existing.serverHullRotation = player.hullRotation;
        existing.serverAimAngle = player.aimAngle;
        existing.serverLastProcessedSeq = player.lastProcessedSeq;
        existing.currentHp = player.currentHp;
        existing.maxHp = player.maxHp;
        existing.parryStatus = player.parryStatus;
        existing.abilityStatus = player.abilityStatus;
        existing.abilityActiveRemainingMs = player.abilityActiveRemainingMs;
        existing.abilityShieldCurrent = player.abilityShieldCurrent;
        existing.abilityShieldMax = player.abilityShieldMax;
        existing.activeTemporalDamageReductionPct =
          player.activeTemporalDamageReductionPct;
        existing.activeAuxSpeedMultiplier = player.activeAuxSpeedMultiplier;
        existing.slot1Status = player.slot1Status;
        existing.slot1SkillId = player.slot1SkillId;
        existing.slot2Status = player.slot2Status;
        existing.slot2SkillId = player.slot2SkillId;
        existing.weaponHeatTemp = player.weaponHeatTemp;
        existing.weaponHeatMax = player.weaponHeatMax;
        existing.weaponHeatOverheated = player.weaponHeatOverheated;

        if (player.currentEvolutionId !== existing.appliedEvolutionId) {
          existing.appliedEvolutionId = player.currentEvolutionId;
          const evoDef = getEvolutionDefOrBase(player.currentEvolutionId);
          existing.entity.applyEvolutionVisuals(evoDef, now);
        }

        if (player.damageSeq !== existing.lastDamageSeq) {
          existing.lastDamageSeq = player.damageSeq;
          existing.entity.triggerDamageImpactVisual(now);
        }

        if (player.isDefeated !== existing.isDefeated) {
          existing.isDefeated = player.isDefeated;
          existing.entity.setDefeatedVisualState(player.isDefeated);
          if (isLocal && !player.isDefeated) {
            // Reaparición cooperativa en Zona Segura: resincronizar posición inmediata
            this.localPredicted = {
              x: player.x,
              y: player.y,
              vx: 0,
              vy: 0,
              hullRotation: player.hullRotation,
              aimAngle: player.aimAngle,
            };
            this.pendingInputs.length = 0;
          }
        }

        if (
          existing.name !== player.name ||
          existing.isHost !== player.isHost ||
          existing.connected !== player.connected ||
          existing.level !== player.level
        ) {
          existing.name = player.name;
          existing.isHost = player.isHost;
          existing.connected = player.connected;
          existing.level = player.level;
          this.refreshActorLabel(existing);
        }
      }
    }

    this.actors.forEach((actor, sessionId) => {
      if (!activeIds.has(sessionId)) {
        this.destroyActor(actor);
        this.actors.delete(sessionId);
      }
    });
  }

  private syncPolygonsFromSnapshot(
    polygons: readonly OnlinePolygonSnapshot[]
  ): void {
    const activeIds = new Set<string>();

    for (const poly of polygons) {
      activeIds.add(poly.id);
      const existing = this.polygonActors.get(poly.id);
      if (!existing) {
        const spec =
          POLYGON_ARCHETYPES[poly.polygonType] ?? POLYGON_ARCHETYPES.SQUARE;
        const entity = new PolygonEntity(
          this,
          poly.id,
          { x: poly.x, y: poly.y },
          spec
        );
        entity.setRotation(poly.rotation);
        const body = entity.getPhysicsBody();
        if (body) {
          body.setVelocity(0, 0);
          body.setEnable(false);
        }
        this.polygonActors.set(poly.id, {
          id: poly.id,
          entity,
          serverX: poly.x,
          serverY: poly.y,
          serverRotation: poly.rotation,
          hp: poly.hp,
          maxHp: poly.maxHp,
        });
      } else {
        if (poly.hp < existing.hp && poly.hp > 0) {
          existing.entity.triggerNetworkHitVisual(this.currentFrameTimeMs);
        }
        existing.serverX = poly.x;
        existing.serverY = poly.y;
        existing.serverRotation = poly.rotation;
        existing.hp = poly.hp;
        existing.maxHp = poly.maxHp;
      }
    }

    this.polygonActors.forEach((actor, id) => {
      if (!activeIds.has(id)) {
        actor.entity.destroy();
        this.polygonActors.delete(id);
      }
    });
  }

  private syncEnemiesFromSnapshot(
    enemies: readonly OnlineEnemySnapshot[]
  ): void {
    const activeIds = new Set<string>();

    for (const enemy of enemies) {
      activeIds.add(enemy.id);
      const existing = this.enemyActors.get(enemy.id);
      if (!existing) {
        const spec =
          ENEMY_ARCHETYPES[enemy.archetypeId] ??
          ENEMY_ARCHETYPES.SENTINEL_SCOUT;
        const entity = new EnemyTankEntity(
          this,
          enemy.id,
          { x: enemy.x, y: enemy.y },
          spec
        );
        entity.setHullRotation(enemy.hullRotation);
        entity.setAimAngle(enemy.aimAngle);
        entity.setAIState(enemy.aiState);
        entity.setTelegraphState(
          enemy.telegraphActive,
          enemy.telegraphProgress,
          enemy.telegraphRangePx
        );
        const body = entity.getPhysicsBody();
        if (body) {
          body.setVelocity(0, 0);
          body.setEnable(false);
        }
        this.enemyActors.set(enemy.id, {
          id: enemy.id,
          entity,
          archetypeId: enemy.archetypeId,
          serverX: enemy.x,
          serverY: enemy.y,
          serverHullRotation: enemy.hullRotation,
          serverAimAngle: enemy.aimAngle,
          hp: enemy.hp,
          maxHp: enemy.maxHp,
          aiState: enemy.aiState,
        });
      } else {
        if (enemy.hp < existing.hp && enemy.hp > 0) {
          existing.entity.triggerNetworkHitVisual(this.currentFrameTimeMs);
        }
        existing.serverX = enemy.x;
        existing.serverY = enemy.y;
        existing.serverHullRotation = enemy.hullRotation;
        existing.serverAimAngle = enemy.aimAngle;
        existing.hp = enemy.hp;
        existing.maxHp = enemy.maxHp;
        existing.aiState = enemy.aiState;
        existing.entity.setAIState(enemy.aiState);
        existing.entity.setTelegraphState(
          enemy.telegraphActive,
          enemy.telegraphProgress,
          enemy.telegraphRangePx
        );
      }
    }

    this.enemyActors.forEach((actor, id) => {
      if (!activeIds.has(id)) {
        actor.entity.destroy();
        this.enemyActors.delete(id);
      }
    });
  }

  private syncProjectilesFromSnapshot(
    projectiles: readonly OnlineProjectileSnapshot[]
  ): void {
    const activeIds = new Set<string>();

    for (const proj of projectiles) {
      activeIds.add(proj.id);
      const existing = this.projectileActors.get(proj.id);
      const fallbackColor = proj.faction === 'ENEMY' ? 0xf43f5e : 0x38bdf8;
      const colorNum = cssHexToColorNumber(proj.colorHex, fallbackColor);
      const ownerActor =
        proj.faction === 'PLAYER'
          ? this.actors.get(proj.ownerSessionId)
          : undefined;
      const ownerEvo = ownerActor
        ? getEvolutionDefOrBase(ownerActor.appliedEvolutionId)
        : null;
      const shape: EvolutionDefinitionSpec['weaponLoadout']['projectileSpec']['shape'] = proj.isDevastator
        ? 'HEXAGON'
        : proj.shape || ownerEvo?.weaponLoadout.projectileSpec.shape || 'CIRCLE';
      const trailLength = proj.isDevastator
        ? 38
        : proj.trailLength || ownerEvo?.weaponLoadout.projectileSpec.trailLength || 16;

      if (!existing) {
        this.projectileActors.set(proj.id, {
          id: proj.id,
          faction: proj.faction,
          x: proj.x,
          y: proj.y,
          vx: proj.vx,
          vy: proj.vy,
          radius: proj.radius,
          colorNum,
          shape,
          trailLength,
          isDevastator: proj.isDevastator,
        });
      } else {
        existing.faction = proj.faction;
        existing.x = proj.x;
        existing.y = proj.y;
        existing.vx = proj.vx;
        existing.vy = proj.vy;
        existing.radius = proj.radius;
        existing.colorNum = colorNum;
        existing.shape = shape;
        existing.trailLength = trailLength;
        existing.isDevastator = proj.isDevastator;
      }
    }

    this.projectileActors.forEach((_actor, id) => {
      if (!activeIds.has(id)) {
        this.projectileActors.delete(id);
      }
    });
  }

  private stepAndRenderProjectiles(dtSec: number): void {
    if (!this.projectilesGraphics) return;
    this.projectilesGraphics.clear();

    this.projectileActors.forEach((proj) => {
      proj.x += proj.vx * dtSec;
      proj.y += proj.vy * dtSec;

      const angle = Math.atan2(proj.vy, proj.vx);
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const r = proj.radius;

      // 1. Estela direccional cónica de energía (idéntica a ProjectileEntity OFFLINE)
      const tailLen = proj.trailLength;
      const tailTipX = proj.x - cos * tailLen;
      const tailTipY = proj.y - sin * tailLen;
      const perpX = -sin * (r * 0.65);
      const perpY = cos * (r * 0.65);

      this.projectilesGraphics.fillStyle(
        proj.isDevastator ? 0xf97316 : proj.colorNum,
        proj.isDevastator ? 0.34 : 0.24
      );
      this.projectilesGraphics.fillTriangle(
        proj.x + perpX,
        proj.y + perpY,
        proj.x - perpX,
        proj.y - perpY,
        tailTipX,
        tailTipY
      );

      // 2. Halo exterior
      if (proj.isDevastator) {
        this.projectilesGraphics.fillStyle(0xf97316, 0.28);
        this.projectilesGraphics.fillCircle(proj.x, proj.y, r + 7);
        this.projectilesGraphics.lineStyle(2.4, 0xfef08a, 0.9);
        this.projectilesGraphics.strokeCircle(proj.x, proj.y, r + 2);
      } else {
        this.projectilesGraphics.fillStyle(proj.colorNum, 0.22);
        this.projectilesGraphics.fillCircle(proj.x, proj.y, r + 3.5);
      }

      // 3. Geometría fiel al proyectil (CIRCLE / DIAMOND / HEXAGON / BOLT) diferenciando aliados vs enemigos
      const strokeCol = proj.faction === 'ENEMY' ? 0xffe4e6 : 0xe0f2fe;
      this.projectilesGraphics.fillStyle(proj.colorNum, 0.96);
      this.projectilesGraphics.lineStyle(
        proj.faction === 'ENEMY' ? 2 : 1.6,
        strokeCol,
        0.95
      );

      if (proj.shape === 'DIAMOND') {
        const pts = [
          new Phaser.Math.Vector2(proj.x + cos * (r * 1.45), proj.y + sin * (r * 1.45)),
          new Phaser.Math.Vector2(proj.x - sin * (r * 0.85), proj.y + cos * (r * 0.85)),
          new Phaser.Math.Vector2(proj.x - cos * (r * 1.2), proj.y - sin * (r * 1.2)),
          new Phaser.Math.Vector2(proj.x + sin * (r * 0.85), proj.y - cos * (r * 0.85)),
        ];
        this.projectilesGraphics.fillPoints(pts, true);
        this.projectilesGraphics.strokePoints(pts, true);
      } else if (proj.shape === 'HEXAGON') {
        const pts: Phaser.Math.Vector2[] = [];
        for (let i = 0; i < 6; i++) {
          const a = angle + (i * Math.PI) / 3;
          pts.push(
            new Phaser.Math.Vector2(
              proj.x + Math.cos(a) * (r * 1.15),
              proj.y + Math.sin(a) * (r * 1.15)
            )
          );
        }
        this.projectilesGraphics.fillPoints(pts, true);
        this.projectilesGraphics.strokePoints(pts, true);
      } else if (proj.shape === 'BOLT') {
        const pts = [
          new Phaser.Math.Vector2(proj.x + cos * (r * 1.75), proj.y + sin * (r * 1.75)),
          new Phaser.Math.Vector2(
            proj.x + cos * (r * 0.2) - sin * (r * 0.58),
            proj.y + sin * (r * 0.2) + cos * (r * 0.58)
          ),
          new Phaser.Math.Vector2(proj.x - cos * (r * 1.5), proj.y - sin * (r * 1.5)),
          new Phaser.Math.Vector2(
            proj.x + cos * (r * 0.2) + sin * (r * 0.58),
            proj.y + sin * (r * 0.2) - cos * (r * 0.58)
          ),
        ];
        this.projectilesGraphics.fillPoints(pts, true);
        this.projectilesGraphics.strokePoints(pts, true);
      } else {
        this.projectilesGraphics.fillCircle(proj.x, proj.y, r);
        this.projectilesGraphics.strokeCircle(proj.x, proj.y, r);
      }

      // 4. Núcleo blanco incandescente
      this.projectilesGraphics.fillStyle(0xffffff, 0.9);
      this.projectilesGraphics.fillCircle(
        proj.x,
        proj.y,
        Math.max(2, r * 0.42)
      );
    });
  }

  private renderWorldHealthBarsAndEffects(): void {
    if (!this.worldEffectsGraphics) return;
    this.worldEffectsGraphics.clear();

    // 1. Barras de vida de polígonos dañados
    this.polygonActors.forEach((poly) => {
      if (poly.hp >= poly.maxHp || poly.maxHp <= 0) return;
      const pos = poly.entity.getPosition();
      const ratio = Math.max(0, Math.min(1, poly.hp / poly.maxHp));
      const w = Math.max(30, poly.entity.getRadius() * 1.55);
      const h = 5;
      const x = pos.x - w / 2;
      const y = pos.y + poly.entity.getRadius() + 10;
      this.worldEffectsGraphics.fillStyle(0x020617, 0.82);
      this.worldEffectsGraphics.fillRect(x - 1, y - 1, w + 2, h + 2);
      this.worldEffectsGraphics.fillStyle(0xfbbf24, 0.95);
      this.worldEffectsGraphics.fillRect(x, y, w * ratio, h);
    });

    // 2. Barras de vida de enemigos dañados
    this.enemyActors.forEach((enemy) => {
      if (enemy.hp >= enemy.maxHp || enemy.maxHp <= 0) return;
      const pos = enemy.entity.getPosition();
      const ratio = Math.max(0, Math.min(1, enemy.hp / enemy.maxHp));
      const w = Math.max(38, enemy.entity.getRadius() * 1.75);
      const h = 6;
      const x = pos.x - w / 2;
      const y = pos.y + enemy.entity.getRadius() + 12;
      this.worldEffectsGraphics.fillStyle(0x020617, 0.86);
      this.worldEffectsGraphics.fillRect(x - 1, y - 1, w + 2, h + 2);
      this.worldEffectsGraphics.fillStyle(0xf43f5e, 0.96);
      this.worldEffectsGraphics.fillRect(x, y, w * ratio, h);
    });

    // 3. Barras de vida sobre aliados remotos cuando tienen daño
    this.actors.forEach((actor) => {
      if (actor.isLocal || actor.isDefeated || actor.maxHp <= 0) return;
      if (actor.currentHp >= actor.maxHp) return;
      const pos = actor.entity.getPosition();
      const ratio = Math.max(0, Math.min(1, actor.currentHp / actor.maxHp));
      const w = 44;
      const h = 5;
      const x = pos.x - w / 2;
      const y = pos.y + actor.entity.getHullRadius() + 12;
      this.worldEffectsGraphics.fillStyle(0x020617, 0.85);
      this.worldEffectsGraphics.fillRect(x - 1, y - 1, w + 2, h + 2);
      this.worldEffectsGraphics.fillStyle(0x34d399, 0.95);
      this.worldEffectsGraphics.fillRect(x, y, w * ratio, h);
    });
  }

  private createSafeZoneStationLabels(): void {
    const specs: SafeZoneStationPlacementSpec[] = [
      SAFE_ZONE_STATIONS_CONFIG.REPAIR_STATION,
      SAFE_ZONE_STATIONS_CONFIG.SKILL_MACHINE,
      SAFE_ZONE_STATIONS_CONFIG.INVENTORY_STATION,
    ];

    for (const spec of specs) {
      const label = this.add.text(
        spec.x,
        spec.y + spec.structureRadiusPx + 14,
        spec.displayName.toUpperCase(),
        {
          fontFamily: '"JetBrains Mono", monospace',
          fontSize: '10px',
          fontStyle: 'bold',
          color: colorNumberToCssHex(spec.accentColor),
          stroke: '#020617',
          strokeThickness: 3,
          align: 'center',
        }
      );
      label.setOrigin(0.5, 0.5);
      label.setDepth(9);
      label.setAlpha(0.85);
      this.stationLabels.push(label);
    }
  }

  private renderSafeZoneStations(currentTimeMs: number): void {
    if (!this.stationsGraphics) return;
    this.stationsGraphics.clear();

    const pulse = 0.5 + 0.5 * Math.sin(currentTimeMs * 0.0028);
    const specs: SafeZoneStationPlacementSpec[] = [
      SAFE_ZONE_STATIONS_CONFIG.REPAIR_STATION,
      SAFE_ZONE_STATIONS_CONFIG.SKILL_MACHINE,
      SAFE_ZONE_STATIONS_CONFIG.INVENTORY_STATION,
    ];

    for (const spec of specs) {
      const isHighlighted = this.nearbyStation === spec.kind;
      const sides =
        spec.kind === 'REPAIR_STATION'
          ? 8
          : spec.kind === 'SKILL_MACHINE'
            ? 6
            : 4;
      const r = spec.structureRadiusPx;

      // Halo de interacción si el jugador local está cerca
      if (isHighlighted) {
        this.stationsGraphics.lineStyle(2, spec.accentColor, 0.35 + pulse * 0.25);
        this.stationsGraphics.strokeCircle(spec.x, spec.y, spec.interactionRadiusPx);
      }

      // Aura exterior suave
      this.stationsGraphics.lineStyle(
        isHighlighted ? 3 : 2,
        spec.glowColor,
        (isHighlighted ? 0.42 : 0.22) + pulse * 0.16
      );
      this.stationsGraphics.strokeCircle(spec.x, spec.y, r + 9 + pulse * 3);

      // Base geométrica
      const pts: Phaser.Math.Vector2[] = [];
      for (let i = 0; i < sides; i++) {
        const angle = (i * Math.PI * 2) / sides + Math.PI / sides;
        pts.push(
          new Phaser.Math.Vector2(
            spec.x + Math.cos(angle) * r,
            spec.y + Math.sin(angle) * r
          )
        );
      }
      this.stationsGraphics.fillStyle(spec.primaryColor, 0.92);
      this.stationsGraphics.lineStyle(2.5, spec.strokeColor, 0.95);
      this.stationsGraphics.fillPoints(pts, true);
      this.stationsGraphics.strokePoints(pts, true);

      // Emblema geométrico central
      this.stationsGraphics.lineStyle(2, spec.accentColor, 0.9);
      if (spec.kind === 'REPAIR_STATION') {
        this.stationsGraphics.fillStyle(spec.accentColor, 0.9);
        this.stationsGraphics.fillRect(spec.x - 10, spec.y - 3, 20, 6);
        this.stationsGraphics.fillRect(spec.x - 3, spec.y - 10, 6, 20);
      } else if (spec.kind === 'SKILL_MACHINE') {
        this.stationsGraphics.strokeCircle(spec.x, spec.y, 11);
        this.stationsGraphics.fillStyle(spec.accentColor, 0.9);
        this.stationsGraphics.fillCircle(spec.x, spec.y, 4);
      } else {
        this.stationsGraphics.strokeRect(spec.x - 9, spec.y - 9, 18, 18);
        this.stationsGraphics.fillStyle(spec.accentColor, 0.85);
        this.stationsGraphics.fillRect(spec.x - 4, spec.y - 4, 8, 8);
      }
    }
  }

  private createTankActor(
    player: OnlinePlayerSnapshot,
    isLocal: boolean
  ): SyncedTankActor {
    const preset =
      ONLINE_PLAYER_COLOR_PRESETS[
        player.colorIndex % ONLINE_PLAYER_COLOR_PRESETS.length
      ] ?? ONLINE_PLAYER_COLOR_PRESETS[0];

    const evoDef = getEvolutionDefOrBase(player.currentEvolutionId);
    const isBase = evoDef.id === INITIAL_EVOLUTION_ID;
    const hullSpec: GeometricHullSpec = isBase
      ? {
          ...evoDef.hull,
          primaryColor: preset.primaryColor,
          strokeColor: preset.strokeColor,
          coreColor: preset.coreColor,
          barrelStrokeColor: preset.strokeColor,
          barrelMuzzleColor: preset.strokeColor,
        }
      : { ...evoDef.hull };

    const entity = new PlayerEntity(
      this,
      player.sessionId,
      { x: player.x, y: player.y },
      hullSpec,
      evoDef.weaponLoadout.mounts
    );
    entity.setHullRotation(player.hullRotation);
    entity.setAimAngle(player.aimAngle);
    entity.setDefeatedVisualState(player.isDefeated);
    entity.getContainer().setDepth(isLocal ? 22 : 20);

    const body = entity.getPhysicsBody();
    body.setEnable(false);

    const statusRing = this.add.graphics();
    statusRing.setDepth(isLocal ? 21 : 19);

    const labelText = this.add.text(player.x, player.y - 44, '', {
      fontFamily: '"JetBrains Mono", "Inter", monospace',
      fontSize: '12px',
      fontStyle: 'bold',
      color: preset.hex,
      stroke: '#020617',
      strokeThickness: 4,
      align: 'center',
    });
    labelText.setOrigin(0.5, 1);
    labelText.setDepth(30);

    const actor: SyncedTankActor = {
      sessionId: player.sessionId,
      isLocal,
      entity,
      labelText,
      statusRing,
      colorIndex: player.colorIndex,
      name: player.name,
      isHost: player.isHost,
      connected: player.connected,
      level: player.level,
      currentHp: player.currentHp,
      maxHp: player.maxHp,
      isDefeated: player.isDefeated,
      appliedEvolutionId: player.currentEvolutionId,
      lastDamageSeq: player.damageSeq,
      parryStatus: player.parryStatus,
      abilityStatus: player.abilityStatus,
      abilityActiveRemainingMs: player.abilityActiveRemainingMs,
      abilityShieldCurrent: player.abilityShieldCurrent,
      abilityShieldMax: player.abilityShieldMax,
      activeTemporalDamageReductionPct: player.activeTemporalDamageReductionPct,
      activeAuxSpeedMultiplier: player.activeAuxSpeedMultiplier,
      slot1Status: player.slot1Status,
      slot1SkillId: player.slot1SkillId,
      slot2Status: player.slot2Status,
      slot2SkillId: player.slot2SkillId,
      weaponHeatTemp: player.weaponHeatTemp,
      weaponHeatMax: player.weaponHeatMax,
      weaponHeatOverheated: player.weaponHeatOverheated,
      serverX: player.x,
      serverY: player.y,
      serverVx: player.vx,
      serverVy: player.vy,
      serverHullRotation: player.hullRotation,
      serverAimAngle: player.aimAngle,
      serverLastProcessedSeq: player.lastProcessedSeq,
    };

    this.refreshActorLabel(actor);
    this.updateActorDecorations(actor, this.currentFrameTimeMs);
    return actor;
  }

  private refreshActorLabel(actor: SyncedTankActor): void {
    const hostPrefix = actor.isHost ? '★ ' : '';
    const selfSuffix = actor.isLocal ? ' (Tú)' : '';
    const levelTag = ` · Nv.${actor.level}`;
    const offlineSuffix = actor.connected ? '' : ' [Desconectado]';
    actor.labelText.setText(
      `${hostPrefix}${actor.name}${selfSuffix}${levelTag}${offlineSuffix}`
    );
    actor.labelText.setAlpha(actor.connected ? 0.96 : 0.45);
    actor.entity.getContainer().setAlpha(actor.connected ? 1 : 0.4);
  }

  private updateActorDecorations(actor: SyncedTankActor, timeMs: number): void {
    const pos = actor.entity.getPosition();
    const hullR = actor.entity.getHullRadius();
    actor.labelText.setPosition(pos.x, pos.y - hullR - 16);

    const preset =
      ONLINE_PLAYER_COLOR_PRESETS[
        actor.colorIndex % ONLINE_PLAYER_COLOR_PRESETS.length
      ] ?? ONLINE_PLAYER_COLOR_PRESETS[0];

    actor.statusRing.clear();

    // Anillo identificador de jugador aliado / desconectado
    if (actor.isLocal) {
      actor.statusRing.lineStyle(1.5, preset.strokeColor, 0.42);
      actor.statusRing.strokeCircle(pos.x, pos.y, hullR + 11);
    } else if (!actor.connected) {
      actor.statusRing.lineStyle(1.5, 0xf43f5e, 0.5);
      actor.statusRing.strokeCircle(pos.x, pos.y, hullR + 10);
    } else {
      actor.statusRing.lineStyle(1.5, preset.strokeColor, 0.3);
      actor.statusRing.strokeCircle(pos.x, pos.y, hullR + 9);
    }

    // Armadura Temporal activa (hexágono violeta)
    if (actor.activeTemporalDamageReductionPct > 0) {
      const pulse = 0.65 + 0.35 * Math.sin(timeMs * 0.012);
      actor.statusRing.lineStyle(2.5, 0xa855f7, 0.72 * pulse);
      actor.statusRing.strokeCircle(pos.x, pos.y, hullR + 14);
    }

    // Pulso de sobrecalentamiento sobre el chasis
    if (actor.weaponHeatOverheated) {
      const blink = 0.45 + 0.5 * Math.sin(timeMs * 0.025);
      actor.statusRing.lineStyle(2.5, 0xf43f5e, blink);
      actor.statusRing.strokeCircle(pos.x, pos.y, hullR + 7);
    }
  }

  /**
   * Dibuja en el frame actual los overlays OFFLINE completos para cada tanque online:
   * postura de Parry [E], Sobrecarga Cinética, Carga Devastador, Escudo de Energía,
   * estela cinética de propulsión, campo regenerativo y medidor térmico lateral.
   */
  private renderActorCombatEffects(
    actor: SyncedTankActor,
    velocity: Vector2D,
    timeMs: number,
    emitOverdriveSparks: boolean,
    emitThrusterWake: boolean
  ): void {
    if (!this.vfxSystem || actor.isDefeated || !actor.connected) {
      return;
    }

    const pos = actor.entity.getPosition();
    const hullR = actor.entity.getHullRadius();
    const aimAngle = actor.entity.getAimAngle();
    const evo = getEvolutionDefOrBase(actor.appliedEvolutionId);
    const primaryAbility = evo.specialAbilities[0] ?? null;

    // 1. Ventana activa de Parry [E]
    if (actor.parryStatus === 'WINDOW_ACTIVE') {
      this.vfxSystem.drawTankParryWindow(pos, hullR, timeMs);
    }

    // 2. Habilidad Especial de rama [ESPACIO]
    if (actor.abilityStatus === 'ACTIVE' && primaryAbility) {
      if (primaryAbility.kind === 'KINETIC_OVERDRIVE') {
        this.vfxSystem.drawTankKineticOverdrive(
          pos,
          velocity,
          aimAngle,
          hullR,
          timeMs,
          emitOverdriveSparks
        );
      } else if (primaryAbility.kind === 'DEVASTATOR_CANNON') {
        const chargeProgress =
          primaryAbility.durationMs > 0
            ? 1 - actor.abilityActiveRemainingMs / primaryAbility.durationMs
            : 1;
        this.vfxSystem.drawTankDevastatorCharge(
          pos,
          hullR,
          aimAngle,
          chargeProgress,
          timeMs
        );
      } else if (primaryAbility.kind === 'ENERGY_SHIELD') {
        this.vfxSystem.drawTankEnergyShield(
          pos,
          hullR,
          actor.abilityShieldCurrent,
          actor.abilityShieldMax,
          timeMs
        );
      }
    } else if (actor.abilityShieldCurrent > 0 && actor.abilityShieldMax > 0) {
      this.vfxSystem.drawTankEnergyShield(
        pos,
        hullR,
        actor.abilityShieldCurrent,
        actor.abilityShieldMax,
        timeMs
      );
    }

    // 3. Estela sutil de propulsión y habilidades auxiliares activas
    if (emitThrusterWake) {
      const speed = Math.hypot(velocity.x, velocity.y);
      if (speed > 55) {
        const rearAngle = Math.atan2(velocity.y, velocity.x) + Math.PI;
        const boosted = actor.activeAuxSpeedMultiplier > 1.05;
        const sparkColor = boosted ? 0x22d3ee : evo.hull.strokeColor;
        const spread = (Math.random() - 0.5) * 0.5;
        const sparkSpeed = (boosted ? 85 : 42) + Math.random() * 35;
        this.vfxSystem.spawnThrusterSpark(
          pos.x + Math.cos(rearAngle) * (hullR * 0.92),
          pos.y + Math.sin(rearAngle) * (hullR * 0.92),
          Math.cos(rearAngle + spread) * sparkSpeed,
          Math.sin(rearAngle + spread) * sparkSpeed,
          sparkColor,
          boosted ? 3.2 : 2.1,
          boosted ? 260 : 190,
          timeMs
        );
      }

      const regenActive =
        (actor.slot1Status === 'ACTIVE' &&
          findAuxiliarySkillById(actor.slot1SkillId)?.kind ===
            'REGENERATIVE_FIELD') ||
        (actor.slot2Status === 'ACTIVE' &&
          findAuxiliarySkillById(actor.slot2SkillId)?.kind ===
            'REGENERATIVE_FIELD');
      if (regenActive) {
        const a = Math.random() * Math.PI * 2;
        this.vfxSystem.spawnThrusterSpark(
          pos.x + Math.cos(a) * (hullR * 0.75),
          pos.y + Math.sin(a) * (hullR * 0.75),
          (Math.random() - 0.5) * 24,
          -36 - Math.random() * 24,
          0x34d399,
          2.6,
          360,
          timeMs
        );
      }
    }

    // 4. Medidor térmico lateral del cañón en el mundo (jugador local o aliado sobrecalentado)
    if (
      actor.weaponHeatTemp > 0.5 &&
      (actor.isLocal || actor.weaponHeatOverheated)
    ) {
      const thermalCfg = resolveThermalConfigForEvolution(
        evo.branch,
        evo.requiredLevel
      );
      this.vfxSystem.drawTankBarrelHeatGauge(
        pos,
        aimAngle,
        hullR,
        actor.weaponHeatTemp,
        Math.max(1, actor.weaponHeatMax || thermalCfg.maxTemperature),
        thermalCfg.warmThreshold,
        thermalCfg.criticalThreshold,
        actor.weaponHeatOverheated,
        timeMs
      );
    }
  }

  private buildEvolutionTelemetry(
    player: OnlinePlayerSnapshot
  ): PlayerEvolutionState {
    const currentDef = getEvolutionDefOrBase(player.currentEvolutionId);
    const unlockedSet = new Set(player.unlockedEvolutionIds);
    unlockedSet.add(INITIAL_EVOLUTION_ID);
    unlockedSet.add(currentDef.id);

    const availableEvolutionIds = EVOLUTION_DEFINITIONS.filter((def) => {
      if (unlockedSet.has(def.id)) return false;
      if (def.requiredLevel > player.level) return false;
      if (
        player.selectedBranch !== null &&
        def.branch !== player.selectedBranch
      ) {
        return false;
      }
      return def.previousEvolutionId === currentDef.id;
    }).map((def) => def.id);

    const nextEvolutionLevel =
      EVOLUTION_MILESTONE_LEVELS.find((lvl) => lvl > currentDef.requiredLevel) ??
      null;

    return {
      selectedBranch: player.selectedBranch,
      currentEvolutionId: currentDef.id,
      currentEvolutionName: currentDef.name,
      unlockedEvolutionIds: Array.from(unlockedSet),
      history: [],
      pendingChoice: null,
      availableEvolutionIds,
      hasAvailableEvolution:
        player.hasAvailableEvolution || availableEvolutionIds.length > 0,
      isPausedForEvolution: false,
      nextEvolutionLevel,
    };
  }

  private buildAbilityTelemetry(
    player: OnlinePlayerSnapshot,
    currentDef: EvolutionDefinitionSpec
  ): PlayerAbilityState {
    const spec = currentDef.specialAbilities[0] ?? null;
    if (!spec) {
      return {
        equipped: false,
        id: null,
        kind: null,
        name: 'Sin Habilidad Especial',
        description:
          'Desbloquea tu primera evolución al nivel 5 para equipar una habilidad activa de rama.',
        tier: 0,
        status: 'LOCKED',
        durationMs: 0,
        activeRemainingMs: 0,
        cooldownMs: 0,
        cooldownRemainingMs: 0,
        activeProgressPercent: 0,
        cooldownProgressPercent: 0,
        activationsCount: player.abilityActivationsCount,
        devastatorShotsFired: 0,
        shieldCurrent: 0,
        shieldMax: 0,
        totalDamageBlockedByShield: 0,
        effectiveSpeedMultiplier: player.effectiveSpeedMultiplier,
        effectiveFireRateMultiplier: player.effectiveFireRateMultiplier,
        lastRejectionReason: null,
      };
    }

    const activeProgressPercent =
      spec.durationMs > 0
        ? Math.round((player.abilityActiveRemainingMs / spec.durationMs) * 100)
        : 0;
    const cooldownProgressPercent =
      spec.cooldownMs > 0
        ? Math.round(
            (1 - player.abilityCooldownRemainingMs / spec.cooldownMs) * 100
          )
        : 100;

    return {
      equipped: true,
      id: spec.id,
      kind: spec.kind,
      name: spec.name,
      description: spec.description,
      tier: spec.tier,
      status: player.abilityStatus,
      durationMs: spec.durationMs,
      activeRemainingMs: player.abilityActiveRemainingMs,
      cooldownMs: spec.cooldownMs,
      cooldownRemainingMs: player.abilityCooldownRemainingMs,
      activeProgressPercent: Math.max(0, Math.min(100, activeProgressPercent)),
      cooldownProgressPercent: Math.max(
        0,
        Math.min(100, cooldownProgressPercent)
      ),
      activationsCount: player.abilityActivationsCount,
      devastatorShotsFired: 0,
      shieldCurrent: player.abilityShieldCurrent,
      shieldMax: player.abilityShieldMax,
      totalDamageBlockedByShield: 0,
      effectiveSpeedMultiplier: player.effectiveSpeedMultiplier,
      effectiveFireRateMultiplier: player.effectiveFireRateMultiplier,
      lastRejectionReason: null,
    };
  }

  private buildParryTelemetry(
    player: OnlinePlayerSnapshot,
    nowMs: number
  ): PlayerParryState {
    const perfectBannerRemainingMs = Math.max(
      0,
      this.perfectParryBannerUntilMs - nowMs
    );
    const cooldownProgressPercent =
      PARRY_DEFAULT_CONFIG.cooldownMs > 0
        ? Math.round(
            (1 -
              player.parryCooldownRemainingMs /
                PARRY_DEFAULT_CONFIG.cooldownMs) *
              100
          )
        : 100;

    return {
      status:
        perfectBannerRemainingMs > 0 && player.parryStatus === 'COOLDOWN'
          ? 'PERFECT_TRIGGERED'
          : player.parryStatus,
      perfectWindowMs: PARRY_DEFAULT_CONFIG.perfectWindowMs,
      windowRemainingMs: player.parryWindowRemainingMs,
      cooldownMs: PARRY_DEFAULT_CONFIG.cooldownMs,
      cooldownRemainingMs: player.parryCooldownRemainingMs,
      perfectBannerRemainingMs,
      cooldownProgressPercent: Math.max(
        0,
        Math.min(100, cooldownProgressPercent)
      ),
      perfectParryCount: player.parryPerfectCount,
      failedAttemptsCount: 0,
      reflectedProjectilesCount: 0,
      lastShockwavePushedCount: 0,
      shockwaveRadiusPx: PARRY_DEFAULT_CONFIG.shockwaveRadiusPx,
      shockwavePushForce: PARRY_DEFAULT_CONFIG.shockwavePushForce,
      lastRejectionReason: null,
    };
  }

  private buildWeaponHeatTelemetry(
    player: OnlinePlayerSnapshot,
    currentDef: EvolutionDefinitionSpec
  ): PlayerWeaponHeatState {
    const thermalCfg = resolveThermalConfigForEvolution(
      currentDef.branch,
      currentDef.requiredLevel
    );
    const maxTemp = Math.max(1, player.weaponHeatMax || thermalCfg.maxTemperature);
    const temp = Math.max(0, Math.min(maxTemp, player.weaponHeatTemp));
    const percent = Math.round((temp / maxTemp) * 100);

    return {
      temperature: temp,
      maxTemperature: maxTemp,
      temperaturePercent: percent,
      status: player.weaponHeatStatus,
      isOverheated: player.weaponHeatOverheated,
      canFirePrimary: !player.weaponHeatOverheated && !player.isDefeated,
      profileLabel: thermalCfg.profileLabel,
      heatPerShotAction: thermalCfg.heatPerShotAction,
      coolingRatePerSecond: thermalCfg.coolingRatePerSecond,
      overheatSelfDamage: thermalCfg.overheatSelfDamage,
      criticalThreshold: thermalCfg.criticalThreshold,
      overheatCount: player.weaponHeatOverheatCount,
      thermalActionsRecorded: player.shotsFiredCount,
      lastThermalActionBarrelCount: currentDef.weaponLoadout.mounts.length,
      devastatorThermalActions: 0,
    };
  }

  private buildAuxSlotTelemetry(
    slotKey: AuxiliarySkillSlotKey,
    isUnlocked: boolean,
    skillId: string | null,
    status: AuxiliarySlotStatus,
    activeRemainingMs: number,
    cooldownRemainingMs: number
  ): AuxiliarySlotTelemetryState {
    const skill = findAuxiliarySkillById(skillId);
    const durationMs = skill?.durationMs ?? 0;
    const cooldownMs = skill?.cooldownMs ?? 0;
    const activeProgressPercent =
      durationMs > 0 ? Math.round((activeRemainingMs / durationMs) * 100) : 0;
    const cooldownProgressPercent =
      cooldownMs > 0
        ? Math.round((1 - cooldownRemainingMs / cooldownMs) * 100)
        : 100;

    return {
      slotKey,
      keyLabel: slotKey === 'SLOT_1' ? '1' : '2',
      isUnlocked,
      skillId: skill?.id ?? null,
      skillKind: skill?.kind ?? null,
      skillName:
        skill?.name ??
        (isUnlocked ? 'Ranura Vacía' : 'Bloqueada (Evo Nv.5)'),
      iconSymbol: skill?.iconSymbol ?? (isUnlocked ? '—' : '🔒'),
      accentColorHex: skill?.accentColorHex ?? '#64748b',
      status: !isUnlocked ? 'LOCKED' : !skill ? 'EMPTY' : status,
      durationMs,
      activeRemainingMs,
      activeProgressPercent: Math.max(0, Math.min(100, activeProgressPercent)),
      cooldownMs,
      cooldownRemainingMs,
      cooldownProgressPercent: Math.max(
        0,
        Math.min(100, cooldownProgressPercent)
      ),
      activationsCount: 0,
    };
  }

  private buildEconomyTelemetry(
    player: OnlinePlayerSnapshot,
    nowMs: number
  ): PlayerEconomyTelemetryState {
    // Limpiar notificaciones expiradas
    for (let i = this.resourceNotices.length - 1; i >= 0; i--) {
      if (this.resourceNotices[i].expiresAtMs <= nowMs) {
        this.resourceNotices.splice(i, 1);
      }
    }

    const recentNotifications: ResourceGainNotificationSnapshot[] =
      this.resourceNotices.map((item) => ({
        id: item.id,
        sourceLabel: item.sourceLabel,
        modulesAdded: item.modulesAdded,
        partsAdded: item.partsAdded,
        remainingMs: Math.max(0, item.expiresAtMs - nowMs),
      }));

    const missingHp = Math.max(0, player.maxHp - player.currentHp);
    const partialRepairHealAmount = Math.min(
      missingHp,
      Math.max(
        1,
        Math.round(
          player.maxHp * REPAIR_STATION_OPTIONS_CONFIG.partialHealPercentOfMaxHp
        )
      )
    );

    const canAffordPartialRepair =
      player.modules >= REPAIR_STATION_OPTIONS_CONFIG.partialRepairCost.modules &&
      player.parts >= REPAIR_STATION_OPTIONS_CONFIG.partialRepairCost.parts;
    const canAffordFullRepair =
      player.modules >= REPAIR_STATION_OPTIONS_CONFIG.fullRepairCost.modules &&
      player.parts >= REPAIR_STATION_OPTIONS_CONFIG.fullRepairCost.parts;

    const slot1State = this.buildAuxSlotTelemetry(
      'SLOT_1',
      true,
      player.slot1SkillId,
      player.slot1Status,
      player.slot1ActiveRemainingMs,
      player.slot1CooldownRemainingMs
    );
    const slot2State = this.buildAuxSlotTelemetry(
      'SLOT_2',
      player.isSlot2Unlocked,
      player.slot2SkillId,
      player.slot2Status,
      player.slot2ActiveRemainingMs,
      player.slot2CooldownRemainingMs
    );

    return {
      modules: player.modules,
      parts: player.parts,
      totalModulesEarned: player.totalModulesEarned,
      totalPartsEarned: player.totalPartsEarned,
      totalModulesSpent: player.totalModulesSpent,
      totalPartsSpent: player.totalPartsSpent,
      recentNotifications,
      nearbyStation: this.nearbyStation,
      nearbyStationName: this.nearbyStationName,
      activeStationModal: this.activeStationModal,
      repairStationPosition: {
        x: SAFE_ZONE_STATIONS_CONFIG.REPAIR_STATION.x,
        y: SAFE_ZONE_STATIONS_CONFIG.REPAIR_STATION.y,
      },
      skillMachinePosition: {
        x: SAFE_ZONE_STATIONS_CONFIG.SKILL_MACHINE.x,
        y: SAFE_ZONE_STATIONS_CONFIG.SKILL_MACHINE.y,
      },
      inventoryStationPosition: {
        x: SAFE_ZONE_STATIONS_CONFIG.INVENTORY_STATION.x,
        y: SAFE_ZONE_STATIONS_CONFIG.INVENTORY_STATION.y,
      },
      stationInteractionRadiusPx:
        SAFE_ZONE_STATIONS_CONFIG.REPAIR_STATION.interactionRadiusPx,
      partialRepairHealAmount,
      partialRepairCost: REPAIR_STATION_OPTIONS_CONFIG.partialRepairCost,
      fullRepairHealAmount: missingHp,
      fullRepairCost: REPAIR_STATION_OPTIONS_CONFIG.fullRepairCost,
      canAffordPartialRepair,
      canAffordFullRepair,
      repairsPerformedCount: player.repairsPerformedCount,
      totalHpRepaired: player.totalHpRepaired,
      purchasedSkillIds: player.purchasedSkillIds,
      collectedBossSkillIds: player.collectedBossSkillIds,
      lastBossSkillDropNotification: null,
      isSlot2Unlocked: player.isSlot2Unlocked,
      equippedSlots: {
        SLOT_1: player.slot1SkillId,
        SLOT_2: player.slot2SkillId,
      },
      slotStates: {
        SLOT_1: slot1State,
        SLOT_2: slot2State,
      },
      activeAuxiliarySpeedMultiplier: player.activeAuxSpeedMultiplier,
      activeTemporalDamageReductionPercent:
        player.activeTemporalDamageReductionPct,
      lastStationFeedback: this.lastStationFeedback,
      lastAuxiliaryActivationFeedback: this.lastAuxiliaryActivationFeedback,
    };
  }

  private emitTelemetry(nowMs: number): void {
    if (!this.onTelemetryUpdate || this.isCleanedUp) return;

    const snap = this.latestSessionSnapshot;
    const localPlayer = this.getLocalPlayerSnapshot();
    const localActor = snap.localSessionId
      ? this.actors.get(snap.localSessionId)
      : undefined;

    const localPos = localActor
      ? localActor.entity.getPosition()
      : { x: SAFE_ZONE_CONFIG.centerX, y: SAFE_ZONE_CONFIG.centerY };
    const vx = this.localPredicted?.vx ?? localPlayer?.vx ?? 0;
    const vy = this.localPredicted?.vy ?? localPlayer?.vy ?? 0;
    const aimAngle =
      this.localPredicted?.aimAngle ?? localPlayer?.aimAngle ?? 0;

    const fallbackPlayer: OnlinePlayerSnapshot = localPlayer ?? {
      sessionId: snap.localSessionId,
      playerId: '',
      name: 'Piloto',
      x: localPos.x,
      y: localPos.y,
      vx: 0,
      vy: 0,
      hullRotation: 0,
      aimAngle: 0,
      colorHex: '#38bdf8',
      colorIndex: 0,
      isHost: snap.isLocalHost,
      connected: true,
      lastProcessedSeq: 0,
      joinedAtOrder: 0,
      combatBlocked: false,
      currentHp: PLAYER_BASE_CONFIG.maxHealth,
      maxHp: PLAYER_BASE_CONFIG.maxHealth,
      isDefeated: false,
      respawnRemainingMs: 0,
      lastDamageTaken: 0,
      lastDamageSourceName: null,
      damageSeq: 0,
      level: 1,
      currentLevelXp: 0,
      xpRequiredForNextLevel: 100,
      totalXpAccumulated: 0,
      polygonsDestroyed: 0,
      enemiesDefeated: 0,
      selectedBranch: null,
      currentEvolutionId: INITIAL_EVOLUTION_ID,
      unlockedEvolutionIds: [INITIAL_EVOLUTION_ID],
      hasAvailableEvolution: false,
      weaponHeatTemp: 0,
      weaponHeatMax: 100,
      weaponHeatStatus: 'COLD',
      weaponHeatOverheated: false,
      weaponHeatOverheatCount: 0,
      shotsFiredCount: 0,
      parryStatus: 'READY',
      parryWindowRemainingMs: 0,
      parryCooldownRemainingMs: 0,
      parryPerfectCount: 0,
      abilityStatus: 'LOCKED',
      abilityActiveRemainingMs: 0,
      abilityCooldownRemainingMs: 0,
      abilityShieldCurrent: 0,
      abilityShieldMax: 0,
      abilityActivationsCount: 0,
      effectiveSpeedMultiplier: 1,
      effectiveFireRateMultiplier: 1,
      modules: 0,
      parts: 0,
      totalModulesEarned: 0,
      totalPartsEarned: 0,
      totalModulesSpent: 0,
      totalPartsSpent: 0,
      repairsPerformedCount: 0,
      totalHpRepaired: 0,
      purchasedSkillIds: [],
      collectedBossSkillIds: [],
      isSlot2Unlocked: false,
      slot1SkillId: null,
      slot1Status: 'EMPTY',
      slot1ActiveRemainingMs: 0,
      slot1CooldownRemainingMs: 0,
      slot2SkillId: null,
      slot2Status: 'LOCKED',
      slot2ActiveRemainingMs: 0,
      slot2CooldownRemainingMs: 0,
      activeAuxSpeedMultiplier: 1,
      activeTemporalDamageReductionPct: 0,
    };

    const currentEvo = getEvolutionDefOrBase(fallbackPlayer.currentEvolutionId);
    const evolutionState = this.buildEvolutionTelemetry(fallbackPlayer);
    const abilityState = this.buildAbilityTelemetry(fallbackPlayer, currentEvo);
    const parryState = this.buildParryTelemetry(fallbackPlayer, nowMs);
    const weaponHeatState = this.buildWeaponHeatTelemetry(
      fallbackPlayer,
      currentEvo
    );
    const economyState = this.buildEconomyTelemetry(fallbackPlayer, nowMs);

    const enemyCountsByArchetype: Record<EnemyArchetypeId, number> = {
      ...ZERO_ENEMY_COUNTS,
    };
    const enemyRadarPoints: EnemyRadarPoint[] = [];
    let enemiesAlertedCount = 0;
    this.enemyActors.forEach((enemy) => {
      const pos = enemy.entity.getPosition();
      enemyCountsByArchetype[enemy.archetypeId] =
        (enemyCountsByArchetype[enemy.archetypeId] ?? 0) + 1;
      if (enemy.aiState !== 'PATROL') {
        enemiesAlertedCount += 1;
      }
      enemyRadarPoints.push({
        id: enemy.id,
        x: Math.round(pos.x),
        y: Math.round(pos.y),
        archetypeId: enemy.archetypeId,
        aiState: enemy.aiState,
      });
    });

    let enemyProjectilesActiveCount = 0;
    this.projectileActors.forEach((proj) => {
      if (proj.faction === 'ENEMY') {
        enemyProjectilesActiveCount += 1;
      }
    });

    const playersDots: OnlineArenaPlayerMinimapDot[] = [];
    this.actors.forEach((actor) => {
      const pos = actor.entity.getPosition();
      const preset =
        ONLINE_PLAYER_COLOR_PRESETS[
          actor.colorIndex % ONLINE_PLAYER_COLOR_PRESETS.length
        ] ?? ONLINE_PLAYER_COLOR_PRESETS[0];
      playersDots.push({
        sessionId: actor.sessionId,
        name: actor.name,
        colorHex: preset.hex,
        isHost: actor.isHost,
        isLocal: actor.isLocal,
        connected: actor.connected,
        isDefeated: actor.isDefeated,
        level: actor.level,
        currentHp: actor.currentHp,
        maxHp: actor.maxHp,
        x: Math.round(pos.x),
        y: Math.round(pos.y),
      });
    });

    const isInsideSafeZone = isPointInsideCircle(
      localPos.x,
      localPos.y,
      SAFE_ZONE_CONFIG.centerX,
      SAFE_ZONE_CONFIG.centerY,
      SAFE_ZONE_CONFIG.radiusPx
    );

    const safeZoneTelemetry = this.safeZoneSystem
      ? { ...this.safeZoneSystem.getState(), playerInside: isInsideSafeZone }
      : {
          centerX: SAFE_ZONE_CONFIG.centerX,
          centerY: SAFE_ZONE_CONFIG.centerY,
          radiusPx: SAFE_ZONE_CONFIG.radiusPx,
          playerInside: isInsideSafeZone,
          lastTransition: null,
          transitionBannerRemainingMs: 0,
          enemyProjectilesIntercepted: 0,
          playerOutboundProjectilesBlocked: 0,
          enemyEntriesBlocked: 0,
        };

    const healthPercent =
      fallbackPlayer.maxHp > 0
        ? Math.round((fallbackPlayer.currentHp / fallbackPlayer.maxHp) * 100)
        : 0;
    const xpReq = Math.max(1, fallbackPlayer.xpRequiredForNextLevel);
    const xpRemaining = Math.max(0, xpReq - fallbackPlayer.currentLevelXp);
    const levelProgressPercent = Math.max(
      0,
      Math.min(100, Math.round((fallbackPlayer.currentLevelXp / xpReq) * 100))
    );

    const baseCooldownMs =
      currentEvo.weaponLoadout.mounts[0]?.cooldownMs ?? 320;
    const effectiveCooldownMs = Math.max(
      60,
      Math.round(
        baseCooldownMs /
          Math.max(0.25, fallbackPlayer.effectiveFireRateMultiplier)
      )
    );
    const effectiveMaxSpeed = Math.round(
      currentEvo.movement.maxSpeed *
        fallbackPlayer.effectiveSpeedMultiplier *
        fallbackPlayer.activeAuxSpeedMultiplier
    );

    const telemetry: ArenaTelemetryState = {
      positionX: Math.round(localPos.x),
      positionY: Math.round(localPos.y),
      velocityX: Math.round(vx),
      velocityY: Math.round(vy),
      speed: Math.round(Math.hypot(vx, vy)),
      aimAngleDeg: Math.round(Phaser.Math.RadToDeg(aimAngle)),
      worldWidth: ARENA_CONFIG.worldWidth,
      worldHeight: ARENA_CONFIG.worldHeight,
      activeWeaponName: currentEvo.weaponLoadout.weaponName,
      weaponReady: weaponHeatState.canFirePrimary && !isInsideSafeZone,
      shotsTriggered: fallbackPlayer.shotsFiredCount,
      activeProjectiles: this.projectileActors.size,
      enemyProjectilesActive: enemyProjectilesActiveCount,
      activePolygons: this.polygonActors.size,
      outerRegionPolygons: this.polygonActors.size,
      polygonsDestroyed: fallbackPlayer.polygonsDestroyed,
      activeEnemies: this.enemyActors.size,
      enemiesDefeated: fallbackPlayer.enemiesDefeated,
      enemiesAlerted: enemiesAlertedCount,
      enemyCountsByArchetype,
      enemyRadarPoints,
      safeZone: safeZoneTelemetry,
      boss: IDLE_BOSS_TELEMETRY,
      economy: economyState,
      currentHp: fallbackPlayer.currentHp,
      maxHp: fallbackPlayer.maxHp,
      healthPercent,
      isDefeated: fallbackPlayer.isDefeated,
      lastDamageTaken: fallbackPlayer.lastDamageTaken,
      lastDamageSourceName: fallbackPlayer.lastDamageSourceName,
      level: fallbackPlayer.level,
      currentLevelXp: fallbackPlayer.currentLevelXp,
      xpRequiredForNextLevel: xpReq,
      xpRemainingForNextLevel: xpRemaining,
      totalXpAccumulated: fallbackPlayer.totalXpAccumulated,
      levelProgressPercent,
      evolution: evolutionState,
      ability: abilityState,
      parry: parryState,
      weaponHeat: weaponHeatState,
      runtimeSpecs: {
        hullShape: currentEvo.hull.shape,
        hullRadius: currentEvo.hull.radius,
        armorLayers: currentEvo.hull.armorLayers ?? 0,
        baseMaxSpeed: currentEvo.movement.maxSpeed,
        maxSpeed: effectiveMaxSpeed,
        acceleration: currentEvo.movement.acceleration,
        mountCount: currentEvo.weaponLoadout.mounts.length,
        projectileDamage: currentEvo.weaponLoadout.projectileSpec.damage,
        projectileSpeed: currentEvo.weaponLoadout.projectileSpec.speed,
        baseWeaponCooldownMs: baseCooldownMs,
        weaponCooldownMs: effectiveCooldownMs,
        specialAbilities: currentEvo.specialAbilities,
      },
      cameraZoom: Number(
        (this.cameraSystem?.getZoom() ?? ARENA_CONFIG.cameraDefaultZoom).toFixed(
          2
        )
      ),
      cameraDefaultZoom:
        this.cameraSystem?.getDefaultZoom() ?? ARENA_CONFIG.cameraDefaultZoom,
      cameraWithinArenaBounds:
        this.cameraSystem?.isWithinArenaBounds() ?? true,
      inputDevice: this.inputController?.getInputDeviceTelemetry() ?? {
        connected: false,
        id: null,
        activeInputMode: 'KEYBOARD_MOUSE',
      },
    };

    const extras: OnlineArenaExtraState = {
      roomCode: snap.roomCode,
      localSessionId: snap.localSessionId,
      localPlayerName: fallbackPlayer.name,
      isLocalHost: snap.isLocalHost,
      playerCount: snap.players.length,
      maxPlayers: snap.maxPlayers,
      respawnRemainingMs: fallbackPlayer.respawnRemainingMs,
      players: playersDots,
    };

    this.onTelemetryUpdate(telemetry, extras);
  }

  private destroyActor(actor: SyncedTankActor): void {
    actor.entity.destroy();
    actor.labelText.destroy();
    actor.statusRing.destroy();
  }

  private cleanupScene(): void {
    if (this.isCleanedUp) {
      return;
    }
    this.isCleanedUp = true;
    this.sceneReady = false;

    if (this.unsubscribeSession) {
      this.unsubscribeSession();
      this.unsubscribeSession = null;
    }
    if (this.unsubscribeActionFeedback) {
      this.unsubscribeActionFeedback();
      this.unsubscribeActionFeedback = null;
    }
    if (this.unsubscribeCombatEvent) {
      this.unsubscribeCombatEvent();
      this.unsubscribeCombatEvent = null;
    }

    this.actors.forEach((actor) => {
      this.destroyActor(actor);
    });
    this.actors.clear();

    this.polygonActors.forEach((poly) => {
      poly.entity.destroy();
    });
    this.polygonActors.clear();

    this.enemyActors.forEach((enemy) => {
      enemy.entity.destroy();
    });
    this.enemyActors.clear();

    this.projectileActors.clear();
    this.processedEventIds.clear();
    this.processedEventOrder.length = 0;

    for (const label of this.stationLabels) {
      label.destroy();
    }
    this.stationLabels.length = 0;
    this.stationsGraphics?.destroy();
    this.projectilesGraphics?.destroy();
    this.worldEffectsGraphics?.destroy();

    this.audioController?.destroy();
    this.audioController = undefined;
    this.vfxSystem?.destroy();
    this.vfxSystem = undefined;

    this.pendingInputs.length = 0;
    this.localPredicted = null;
    this.inputController?.destroy();
    this.aimSystem?.destroy();
    this.cameraSystem?.destroy();
    this.safeZoneSystem?.destroy();
    this.mapBuilder?.destroy();
  }
}
