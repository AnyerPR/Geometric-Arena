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
  SHIP_SKINS_BY_ID,
} from '../../../shared/config/CosmeticsAndRankingConfig';
import {
  SURVIVAL_DROP_CONFIG,
  SURVIVAL_ORBS_BY_KIND,
} from '../../../shared/config/SurvivalConfig';
import {
  MobileTargetLockController,
  type LockableEnemyCandidate,
  type LockedTargetResult,
} from '../systems/MobileTargetLock';
import { drawMobileTargetLockReticle } from '../systems/TargetLockRenderer';
import {
  computeSurvivalMobileAimRay,
  createSurvivalMobileAimRayScratch,
  drawSurvivalMobileAimReticle,
  shouldShowSurvivalMobileAimReticle,
  SURVIVAL_MOBILE_AIM_ACTIVE_RANGE_PX,
  SURVIVAL_MOBILE_AIM_IDLE_RANGE_PX,
  type SurvivalMobileAimCircleTarget,
  type SurvivalMobileAimRayResult,
} from '../systems/SurvivalMobileAimReticle';
import {
  getHangarBayByIndex,
  getPilotEquipmentItemById,
  getShipCalibrationProfileById,
  isEntityInStationTerminalRange,
  PILOT_BASE_MAX_HP,
  PILOT_MOVEMENT_COMBAT_CONFIG,
  PILOT_RADIUS_PX,
  PILOT_WALK_SPEED_PX_PER_SEC,
  STATION_CENTER_X,
  STATION_CENTER_Y,
  STATION_TERMINAL_LIST,
  type AxisAlignedRect,
  type PilotActiveWeaponSlot,
  type PilotAnimState,
  type PilotMeleeId,
  type PilotWeaponId,
  type ShipCalibrationProfileId,
  type StationSpaceId,
  type StationTerminalId,
  type StationTerminalSpec,
} from '../../../shared/config/SpaceStationConfig';
import {
  CAMPAIGN_ACCESS_POINTS,
  CAMPAIGN_EXTERIOR_SHIP_SPAWN_POINTS,
  CAMPAIGN_HANGAR_DOOR_IDS,
} from '../../../shared/config/StationCampaignConfig';
import {
  getAutoOpenedDoorIdsForPilots,
  isPilotNearAssignedBay,
  isPointInsideStationHull,
  isShipInDisembarkRangeOfBay,
  resolvePilotStationCollisions,
  resolveShipStationCollisions,
  resolveStationSpaceAtPosition,
} from '../../../shared/math/StationCollisionMath';
import {
  type SpaceBlockObstacle,
} from '../../../shared/math/SolidBlockPhysics';
import {
  reconcileOnlinePredictionState,
  resolveOnlinePolygonVisualSync,
  stepOnlinePredictedKinematics,
  type OnlineKineticBurstSnapshot,
  type OnlinePendingInput,
  type OnlineSolidCollisionContext,
} from '../../../shared/math/OnlineClientReconciliation';
import {
  ONLINE_PLAYER_COLOR_PRESETS,
  type EmbarkResultPayload,
  type OnlineActionFeedbackPayload,
  type OnlineCombatEventPayload,
  type Phase1PlayerInputPayload,
  type PlayerControlMode,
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
import {
  HEAVY_SPACE_ENEMY_ARCHETYPES,
  SHIP_MELEE_CONFIG,
  TACTICAL_LAUNCHERS_CATALOG,
} from '../../../shared/config/ShipCombatConfig';
import { triggerMobileImpactFeedback } from '../systems/MobileFeedback';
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
import { GroundEnemyEntity } from '../entities/GroundEnemyEntity';
import { PilotEntity } from '../entities/PilotEntity';
import {
  ensurePilotSpriteAnimations,
  preloadPilotSpriteSheets,
} from '../config/PilotSpriteConfig';
import { METEORITE_TIER_STATS } from '../../../shared/config/MeteoriteConfig';
import {
  ensureSpaceVfxAnimations,
  getMeteoriteTextureKey,
  playPunchSwooshVfx,
  preloadSpaceVfxAndMeteorAssets,
} from '../config/SpaceVfxAndMeteorAssets';
import { PlayerEntity } from '../entities/PlayerEntity';
import {
  applySkinPaletteToHullSpec,
  playerCosmeticStore,
} from '../systems/PlayerCosmeticStore';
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
  type ShipCombatTelemetryState,
  type Vector2D,
} from '../types/GameTypes';
import { ArenaMapBuilder } from '../world/ArenaMapBuilder';
import {
  getStationSpaceDisplayName,
  SpaceStationRenderer,
  type StationBayVisualStatus,
} from '../world/SpaceStationRenderer';
import { resolveMecaCombatProfile } from '../../../shared/meca/MecaStatResolver';
import { reconstructPresetFromNetworkLoadout } from '../../../shared/protocol/MecaNetworkCodec';
import {
  buildMecaRenderPlan,
  type MecaVisualRenderPlan,
} from '../rendering/MecaRenderer';
import {
  MecaOnlineSubsystemRenderer,
  type OnlineMecaPlayerVisualEntry,
} from '../systems/MecaOnlineSubsystemRenderer';
import {
  onlineRoomService,
  type OnlineEnemySnapshot,
  type OnlineGroundEnemySnapshot,
  type OnlineMeteoriteSnapshot,
  type OnlinePlayerMecaLoadoutSnapshot,
  type OnlinePlayerSnapshot,
  type OnlinePolygonSnapshot,
  type OnlineProjectileSnapshot,
  type OnlineSessionSnapshot,
  type OnlineStationSystemsSnapshot,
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
  readonly controlMode: PlayerControlMode;
  readonly assignedBayIndex: number;
  readonly isShipDocked: boolean;
  readonly shipX: number;
  readonly shipY: number;
}

export interface OnlineArenaExtraState {
  readonly roomCode: string;
  readonly localSessionId: string;
  readonly localPlayerName: string;
  readonly isLocalHost: boolean;
  readonly playerCount: number;
  readonly maxPlayers: number;
  readonly respawnRemainingMs: number;
  readonly initialProtectionRemainingMs: number;
  readonly players: readonly OnlineArenaPlayerMinimapDot[];
  readonly stationLayoutActive: boolean;
  readonly controlMode: PlayerControlMode;
  readonly assignedBayIndex: number;
  readonly assignedBayCode: string;
  readonly isShipDocked: boolean;
  readonly shipCurrentHp: number;
  readonly shipMaxHp: number;
  readonly pilotCurrentHp: number;
  readonly pilotMaxHp: number;
  readonly isShipPassivelyRepairing: boolean;
  readonly currentSpaceId: StationSpaceId;
  readonly currentSpaceLabel: string;
  readonly canToggleEmbark: boolean;
  readonly embarkPromptText: string | null;
  readonly embarkFeedbackMessage: string | null;
  readonly embarkFeedbackAccepted: boolean;
  readonly nearbyStationTerminal: StationTerminalId | null;
  readonly nearbyStationTerminalName: string | null;
  readonly activeStationTerminal: StationTerminalId | null;
  readonly calibrationProfileId: ShipCalibrationProfileId;
  readonly stationSystems: OnlineStationSystemsSnapshot;
  readonly nearbyInvasionPrompt?: string | null;
  readonly pilotWeaponSwitchToast?: {
    readonly slot: PilotActiveWeaponSlot;
    readonly weaponName: string;
    readonly iconKind: 'RANGED' | 'MELEE' | 'UNARMED';
    readonly timestampMs: number;
  } | null;
}

export type OnlineArenaTelemetryListener = (
  telemetry: ArenaTelemetryState,
  extras: OnlineArenaExtraState
) => void;

type PendingPredictedInput = OnlinePendingInput;

interface SyncedTankActor {
  readonly sessionId: string;
  readonly isLocal: boolean;
  readonly entity: PlayerEntity;
  readonly pilotEntity: PilotEntity;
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
  initialProtectionRemainingMs: number;
  controlMode: PlayerControlMode;
  assignedBayIndex: number;
  isShipDocked: boolean;
  shipCurrentHp: number;
  shipMaxHp: number;
  pilotCurrentHp: number;
  pilotMaxHp: number;
  shipX: number;
  shipY: number;
  shipRotation: number;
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
  equippedWeaponId: PilotWeaponId | '';
  equippedMeleeId: PilotMeleeId | '';
  activePilotWeaponSlot: PilotActiveWeaponSlot;
  pilotAnimState: PilotAnimState;
  pilotActiveAttackId: string;
  pilotComboStep: number;
  pilotIsBlocking: boolean;
  pilotIncapacitated: boolean;
  pilotRecoveryRemainingMs: number;
  pilotDodgeRemainingMs: number;
  pilotAttackCooldownRemainingMs: number;
  serverX: number;
  serverY: number;
  serverVx: number;
  serverVy: number;
  serverHullRotation: number;
  serverAimAngle: number;
  serverLastProcessedSeq: number;
  statusRingHasDrawn: boolean;
  mecaLoadoutSignature: string;
  mecaPlan: MecaVisualRenderPlan | null;
  mecaAuxShieldCurrent: number;
  mecaAuxShieldMax: number;
}

export interface GroundEnemyRenderDiagnostics {
  readonly serverGroundEnemyCount: number;
  readonly renderedActorCount: number;
  readonly visibleInCameraCount: number;
  readonly dyingActorCount: number;
  readonly stationLayoutActive: boolean;
  readonly localControlMode: PlayerControlMode;
  readonly enemyClassCounts: Record<string, number>;
  readonly cameraBounds: {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
  } | null;
  readonly avgFrameMs: number;
  readonly avgGroundEnemyMs: number;
  readonly avgStationRenderMs: number;
  readonly approxFps: number;
  readonly updatedAtMs: number;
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

interface SyncedMeteoriteActor {
  readonly id: string;
  readonly sprite: Phaser.GameObjects.Image;
  readonly color: 'BROWN' | 'GREY';
  readonly radius: number;
  serverX: number;
  serverY: number;
  serverRotation: number;
  hp: number;
  maxHp: number;
  hitFlashUntilMs: number;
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
  stunRemainingMs: number;
  stunTotalMs: number;
  slowRemainingMs: number;
}

interface SyncedProjectileActor {
  readonly id: string;
  faction: 'PLAYER' | 'ENEMY' | 'PILOT' | 'GROUND_ENEMY';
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

const INPUT_SEND_INTERVAL_MS = 33; // ~30 Hz en escritorio hacia el servidor autoritativo
const MOBILE_INPUT_SEND_INTERVAL_MS = 45; // ~22 Hz en móvil para evitar congestión WebSocket
const TELEMETRY_INTERVAL_MS = 85;
const MOBILE_TELEMETRY_INTERVAL_MS = 160; // Reduce presión de re-render React en móviles
const RESOURCE_NOTICE_DURATION_MS = 3200;
const MAX_DISEMBARK_SPEED_PX_PER_SEC = 120;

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
  private safeZoneSystem?: SafeZoneSystem;
  private spaceStationRenderer?: SpaceStationRenderer;
  private worldWidth: number = ARENA_CONFIG.worldWidth;
  private worldHeight: number = ARENA_CONFIG.worldHeight;
  private stationLayoutActive: boolean = false;
  private stationsGraphics!: Phaser.GameObjects.Graphics;
  private projectilesGraphics!: Phaser.GameObjects.Graphics;
  private worldEffectsGraphics!: Phaser.GameObjects.Graphics;
  private survivalOverlayGraphics?: Phaser.GameObjects.Graphics;
  private readonly stationLabels: Phaser.GameObjects.Text[] = [];
  private inputController!: InputController;
  private aimSystem!: AimSystem;
  private targetLockGraphics?: Phaser.GameObjects.Graphics;
  private readonly mobileTargetLock = new MobileTargetLockController();
  private activeLockedTarget: LockedTargetResult | null = null;
  private cameraSystem!: CameraSystem;
  private audioController?: OnlineAudioController;
  private vfxSystem?: OnlineVfxSystem;
  private initialAudioMuted: boolean = false;

  private readonly actors = new Map<string, SyncedTankActor>();
  private readonly polygonActors = new Map<string, SyncedPolygonActor>();
  private readonly meteoriteActors = new Map<string, SyncedMeteoriteActor>();
  private readonly enemyActors = new Map<string, SyncedEnemyActor>();
  private readonly groundEnemyActors = new Map<string, GroundEnemyEntity>();
  private readonly dyingGroundEnemyIds = new Set<string>();
  private readonly projectileActors = new Map<string, SyncedProjectileActor>();
  private readonly processedEventIds = new Set<string>();
  private readonly processedEventOrder: string[] = [];
  private lastThrusterWakeEmitMs: number = 0;
  private lastOverdriveSparkEmitMs: number = 0;

  private unsubscribeSession: (() => void) | null = null;
  private unsubscribeActionFeedback: (() => void) | null = null;
  private unsubscribeCombatEvent: (() => void) | null = null;
  private unsubscribeEmbarkResult: (() => void) | null = null;
  private latestSessionSnapshot: OnlineSessionSnapshot =
    onlineRoomService.getSnapshot();
  private mecaSubsystemRenderer: MecaOnlineSubsystemRenderer | null = null;
  private readonly mecaRenderPlayersBuf: OnlineMecaPlayerVisualEntry[] = [];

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
  private lastSentSecondaryFirePressed: boolean = false;
  private lastTelemetryEmitMs: number = 0;
  private hasCenteredCameraOnce: boolean = false;
  private lastEmbarkRequestMs: number = -Infinity;
  private localKineticBurstUntilMs: number = 0;
  private localKineticBurstDirX: number = 1;
  private localKineticBurstDirY: number = 0;
  private localKineticBurstSpeedPxPerSec: number = 620;
  private lastAppliedControlModeZoom: PlayerControlMode = 'SHIP';
  private localCanToggleEmbark: boolean = false;
  private localEmbarkPromptText: string | null = null;
  private lastEmbarkFeedback: {
    readonly accepted: boolean;
    readonly message: string;
    readonly expiresAtMs: number;
  } | null = null;

  // Cachés de alto rendimiento para evitar asignaciones y trabajo redundante a 60 Hz
  private cachedStationSystemsRef: OnlineStationSystemsSnapshot | null = null;
  private cachedLockedDoorIdsSet: Set<string> = new Set();
  private cachedForcedOpenDoorIdsSet: Set<string> = new Set();
  private cachedActiveCameraIdsSet: Set<string> = new Set();
  private readonly emptyOpenDoorIdsSet: ReadonlySet<string> = new Set();
  private readonly bayStatusesBuf: StationBayVisualStatus[] = [];
  private readonly pilotPositionsBuf: Vector2D[] = [];
  private readonly finishedDyingIdsBuf: string[] = [];
  private readonly projPoly4: Phaser.Math.Vector2[] = [
    new Phaser.Math.Vector2(),
    new Phaser.Math.Vector2(),
    new Phaser.Math.Vector2(),
    new Phaser.Math.Vector2(),
  ];
  private readonly projPoly6: Phaser.Math.Vector2[] = [
    new Phaser.Math.Vector2(),
    new Phaser.Math.Vector2(),
    new Phaser.Math.Vector2(),
    new Phaser.Math.Vector2(),
    new Phaser.Math.Vector2(),
    new Phaser.Math.Vector2(),
  ];
  private hasNewServerStateForReconcile: boolean = true;
  private cachedAuthoritativeTarget: TankKinematicsState | null = null;
  private reconcileBlendingActive: boolean = false;

  // Diagnóstico ligero de renderizado y rendimiento en tiempo de ejecución (sin UI extra)
  private diagEmaFrameMs: number = 16.67;
  private diagEmaGroundEnemyMs: number = 0;
  private diagEmaStationRenderMs: number = 0;
  private diagVisibleGroundEnemies: number = 0;
  private lastDiagPublishMs: number = 0;

  // Bloqueo selectivo por modales (solo bloquea a este jugador sin pausar la sala)
  private externalModalBlocked: boolean = false;
  private activeStationModal: SafeZoneStationKind | null = null;
  private nearbyStation: SafeZoneStationKind | null = null;
  private nearbyStationName: string | null = null;
  private activeStationTerminal: StationTerminalId | null = null;
  private nearbyStationTerminal: StationTerminalId | null = null;
  private nearbyStationTerminalName: string | null = null;
  private nearbyInvasionPrompt: string | null = null;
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
  private lastPilotWeaponSwitchToast: {
    readonly slot: PilotActiveWeaponSlot;
    readonly weaponName: string;
    readonly iconKind: 'RANGED' | 'MELEE' | 'UNARMED';
    readonly timestampMs: number;
    readonly expiresAtMs: number;
  } | null = null;
  private readonly groundEnemyStunById = new Map<
    string,
    { stunRemainingMs: number; stunTotalMs: number; slowRemainingMs: number }
  >();
  private readonly solidSpaceBlocksBuf: SpaceBlockObstacle[] = [];

  // Mira táctica de apuntado manual exclusiva para móviles en Supervivencia Online (cero asignaciones)
  private mobileAimReticleEnabled: boolean = false;
  private mobileAimReticleGraphics?: Phaser.GameObjects.Graphics;
  private readonly mobileAimRayScratch: SurvivalMobileAimRayResult =
    createSurvivalMobileAimRayScratch();
  private readonly mobileAimBlocksBuf: Array<{ x: number; y: number; radius: number }> = [];
  private readonly mobileAimMeteoritesBuf: Array<{ x: number; y: number; radius: number }> = [];
  private readonly mobileAimEnemiesBuf: Array<{ x: number; y: number; radius: number }> = [];

  constructor(onTelemetryUpdate?: OnlineArenaTelemetryListener) {
    super({ key: 'OnlineArenaScene' });
    this.onTelemetryUpdate = onTelemetryUpdate;
  }

  public setMobileAimReticleEnabled(enabled: boolean): void {
    this.mobileAimReticleEnabled = Boolean(enabled);
    if (!this.mobileAimReticleEnabled) {
      this.mobileAimReticleGraphics?.clear();
    }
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
      this.sound.mute = false;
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
    preloadPilotSpriteSheets(this);
    preloadSpaceVfxAndMeteorAssets(this);
  }

  public create(): void {
    this.isCleanedUp = false;
    this.sceneReady = false;
    this.hasCenteredCameraOnce = false;
    this.lastSentCombatBlocked = null;
    this.lastEmbarkRequestMs = -Infinity;
    this.lastEmbarkFeedback = null;
    this.localCanToggleEmbark = false;
    this.localEmbarkPromptText = null;
    this.activeStationTerminal = null;
    this.nearbyStationTerminal = null;
    this.nearbyStationTerminalName = null;
    this.processedEventIds.clear();
    this.processedEventOrder.length = 0;

    ensurePilotSpriteAnimations(this);
    ensureSpaceVfxAnimations(this);
    this.input.setDefaultCursor('crosshair');

    const initialSnap = onlineRoomService.getSnapshot();
    this.latestSessionSnapshot = initialSnap;
    this.worldWidth = initialSnap.worldWidth || ARENA_CONFIG.worldWidth;
    this.worldHeight = initialSnap.worldHeight || ARENA_CONFIG.worldHeight;
    this.stationLayoutActive = Boolean(initialSnap.stationLayoutActive);

    const activeArenaConfig = {
      ...ARENA_CONFIG,
      worldWidth: this.worldWidth,
      worldHeight: this.worldHeight,
    };

    // 1. Mapa dinámico (6400×6400 Aegis-Hex o 4200×4200 Arena Clásica)
    this.mapBuilder = new ArenaMapBuilder(this, activeArenaConfig);
    this.mapBuilder.build();

    // 2. Renderizador de Estación Aegis-Hex o Zona Segura circular clásica
    this.stationsGraphics = this.add.graphics();
    this.stationsGraphics.setDepth(8);

    if (this.stationLayoutActive) {
      this.spaceStationRenderer = new SpaceStationRenderer(this);
    } else {
      this.safeZoneSystem = new SafeZoneSystem(this, SAFE_ZONE_CONFIG);
      this.createSafeZoneStationLabels();
      this.renderSafeZoneStations(0);
    }

    this.projectilesGraphics = this.add.graphics();
    this.projectilesGraphics.setDepth(26);

    this.worldEffectsGraphics = this.add.graphics();
    this.worldEffectsGraphics.setDepth(28);

    this.survivalOverlayGraphics = this.add.graphics();
    this.survivalOverlayGraphics.setDepth(29);

    this.mobileAimReticleGraphics = this.add.graphics();
    this.mobileAimReticleGraphics.setDepth(30);

    this.audioController = new OnlineAudioController(
      this,
      this.initialAudioMuted
    );
    this.audioController.startAmbientLoop();
    this.vfxSystem = new OnlineVfxSystem(this);
    this.mecaSubsystemRenderer = new MecaOnlineSubsystemRenderer(this);

    // 3. Entrada completa (teclado/ratón + táctil + mando), apuntado y cámara
    this.inputController = new InputController(this);
    this.inputController.setGameplayInputBlocked(this.externalModalBlocked);
    this.aimSystem = new AimSystem(this, PLAYER_BASE_CONFIG.aimTurnLerp);
    this.targetLockGraphics = this.add.graphics().setDepth(38);
    const initialExteriorSpawn = CAMPAIGN_EXTERIOR_SHIP_SPAWN_POINTS[0];
    this.cameraSystem = new CameraSystem(
      this,
      activeArenaConfig,
      this.stationLayoutActive
        ? initialExteriorSpawn.x
        : SAFE_ZONE_CONFIG.centerX,
      this.stationLayoutActive
        ? initialExteriorSpawn.y
        : SAFE_ZONE_CONFIG.centerY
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

    this.unsubscribeEmbarkResult = onlineRoomService.subscribeEmbarkResult(
      (result) => {
        this.handleServerEmbarkResult(result);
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

    const frameStartMs =
      typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.currentFrameTimeMs = timeMs;

    if (
      (this.actors.size === 0 &&
        this.latestSessionSnapshot.players.length > 0) ||
      (this.polygonActors.size === 0 &&
        this.latestSessionSnapshot.polygons.length > 0) ||
      (this.groundEnemyActors.size === 0 &&
        this.latestSessionSnapshot.groundEnemies.length > 0)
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

    if (!this.stationLayoutActive) {
      this.renderSafeZoneStations(timeMs);
    }
    this.renderSurvivalDropsAndCosmetics(timeMs);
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

    // Calcular puertas interiores abiertas por proximidad de todos los pilotos activos
    const openDoorIds: ReadonlySet<string> = this.stationLayoutActive
      ? this.collectOpenStationDoorIds()
      : this.emptyOpenDoorIdsSet;

    if (localActor && this.localPredicted && localPlayerSnap) {
      const localMode: PlayerControlMode = localActor.controlMode;
      const isPilotMode = this.stationLayoutActive && localMode === 'PILOT';

      if (!this.hasCenteredCameraOnce) {
        this.cameraSystem.centerOnPositionImmediately({
          x: this.localPredicted.x,
          y: this.localPredicted.y,
        });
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
        if (
          this.activeStationModal !== null ||
          this.activeStationTerminal !== null
        ) {
          this.closeStationModal();
        } else {
          this.onCloseEvolutionTreeFromGamepad?.();
        }
      }

      const isInitialEntryProtected =
        localPlayerSnap.initialProtectionRemainingMs > 0;

      // Detectar cercanía a terminales/bahía (Aegis-Hex) o estaciones clásicas (Zona Segura 4200)
      if (this.stationLayoutActive) {
        this.nearbyStation = null;
        this.nearbyStationName = null;
        this.updateNearbyAegisTerminalState(
          this.localPredicted,
          localMode,
          localPlayerSnap.isDefeated
        );
        this.updateLocalEmbarkPrompt(
          this.localPredicted,
          localActor,
          localPlayerSnap.isDefeated
        );
        this.nearbyInvasionPrompt = this.computeNearbyInvasionInteractionPrompt(
          this.localPredicted,
          localMode,
          localPlayerSnap.isDefeated
        );

        if (
          rawInput.isStationInteractJustPressed &&
          !this.externalModalBlocked &&
          !localPlayerSnap.isDefeated &&
          !isInitialEntryProtected
        ) {
          if (this.activeStationTerminal !== null) {
            this.closeStationModal();
          } else if (
            this.tryExecuteNearbyInvasionInteraction(
              this.localPredicted,
              localMode
            )
          ) {
            // Interacción táctica de invasión enviada al servidor (desactivar dispositivo / reparar sistema / sellar brecha)
          } else if (this.nearbyStationTerminal !== null) {
            this.openNearbyStationModal();
          } else {
            this.requestToggleEmbark('TOGGLE');
          }
        }
      } else {
        this.localCanToggleEmbark = false;
        this.localEmbarkPromptText = null;
        this.nearbyStationTerminal = null;
        this.nearbyStationTerminalName = null;
        this.updateNearbyStationState(this.localPredicted, localPlayerSnap.isDefeated);

        // Interacción con estación cercana [F] / botón táctil / mando Y
        if (
          rawInput.isStationInteractJustPressed &&
          !this.externalModalBlocked &&
          !localPlayerSnap.isDefeated &&
          !isInitialEntryProtected
        ) {
          if (this.activeStationModal !== null) {
            this.closeStationModal();
          } else if (this.nearbyStation !== null) {
            this.openNearbyStationModal();
          }
        }
      }

      const isActionBlocked =
        this.externalModalBlocked ||
        this.activeStationModal !== null ||
        this.activeStationTerminal !== null ||
        this.inputController.isGameplayInputBlocked() ||
        localPlayerSnap.isDefeated ||
        isInitialEntryProtected;

      const isLocalOfflineForLock = onlineRoomService.isLocalOfflineActive();
      const inputModeForLock =
        this.inputController.getInputDeviceTelemetry().activeInputMode;

      if (
        !isLocalOfflineForLock ||
        isActionBlocked ||
        inputModeForLock === 'KEYBOARD_MOUSE' ||
        this.inputController.isTouchManualAimActive(0.42)
      ) {
        if (this.mobileTargetLock.hasLock()) {
          this.mobileTargetLock.clear();
        }
        this.activeLockedTarget = null;
      } else if (this.mobileTargetLock.hasLock()) {
        this.activeLockedTarget = this.mobileTargetLock.resolve(
          this.localPredicted.x,
          this.localPredicted.y,
          this.collectOfflineLockableCandidates(isPilotMode)
        );
      } else {
        this.activeLockedTarget = null;
      }

      if (this.activeLockedTarget && isLocalOfflineForLock) {
        rawInput.aimWorldX = this.activeLockedTarget.x;
        rawInput.aimWorldY = this.activeLockedTarget.y;
        this.inputController.setVirtualAimAngle(
          Math.atan2(
            this.activeLockedTarget.y - this.localPredicted.y,
            this.activeLockedTarget.x - this.localPredicted.x
          )
        );
      }

      if (this.targetLockGraphics) {
        drawMobileTargetLockReticle(
          this.targetLockGraphics,
          this.localPredicted.x,
          this.localPredicted.y,
          isLocalOfflineForLock ? this.activeLockedTarget : null,
          timeMs,
          isPilotMode ? 0xf59e0b : 0x22d3ee
        );
      }

      const desiredAimAngle = isInitialEntryProtected
        ? localActor.serverAimAngle
        : normalizeAngleRad(
            Math.atan2(
              rawInput.aimWorldY - this.localPredicted.y,
              rawInput.aimWorldX - this.localPredicted.x
            )
          );

      const moveX = isActionBlocked ? 0 : rawInput.moveX;
      const moveY = isActionBlocked ? 0 : rawInput.moveY;

      // Acciones de combate one-shot hacia el servidor autoritativo (SHIP vs PILOT)
      if (!isActionBlocked) {
        if (isPilotMode) {
          const wheelDelta = rawInput.wheelWeaponSwitchDelta ?? 0;
          if (wheelDelta !== 0) {
            this.cyclePilotWeaponSlotByWheel(
              localPlayerSnap,
              wheelDelta,
              timeMs
            );
          } else if (rawInput.isAuxSlot1JustPressed) {
            this.requestPilotSlotSwitch(localPlayerSnap, 'SLOT_1', timeMs);
          } else if (rawInput.isAuxSlot2JustPressed) {
            this.requestPilotSlotSwitch(localPlayerSnap, 'SLOT_2', timeMs);
          } else if (rawInput.isSlot3UnarmedJustPressed) {
            this.requestPilotSlotSwitch(localPlayerSnap, 'UNARMED', timeMs);
          }

          if (rawInput.isDodgeJustPressed) {
            onlineRoomService.sendPilotCombatAction({
              action: 'DODGE',
              moveX,
              moveY,
              aimAngle: desiredAimAngle,
            });
          } else if (rawInput.isParryJustPressed) {
            onlineRoomService.sendPilotCombatAction({
              action: 'PARRY',
              aimAngle: desiredAimAngle,
            });
          } else if (rawInput.isReloadJustPressed) {
            onlineRoomService.sendPilotCombatAction({
              action: 'RELOAD',
            });
          } else if (rawInput.isKickJustPressed) {
            onlineRoomService.sendPilotCombatAction({
              action: 'ATTACK_KICK',
              aimAngle: desiredAimAngle,
            });
          } else if (rawInput.isHeavyAttackJustPressed) {
            onlineRoomService.sendPilotCombatAction({
              action: 'ATTACK_HEAVY',
              aimAngle: desiredAimAngle,
            });
          } else if (
            rawInput.isPrimaryFireJustPressed ||
            (rawInput.isPrimaryFirePressed &&
              localPlayerSnap.activePilotWeaponSlot === 'SLOT_1' &&
              Boolean(localPlayerSnap.equippedWeaponId) &&
              localPlayerSnap.pilotAttackCooldownRemainingMs <= 0 &&
              localPlayerSnap.pilotReloadRemainingMs <= 0)
          ) {
            onlineRoomService.sendPilotCombatAction({
              action: 'ATTACK_LIGHT',
              aimAngle: desiredAimAngle,
            });
          }
        } else {
          // Combate en Nave: Clic Izquierdo = Láser cuerpo a cuerpo, Q = Granada aturdidora, C = Mina aturdidora
          if (rawInput.isShipMeleeJustPressed) {
            onlineRoomService.sendShipCombatAction({
              action: 'MELEE_ATTACK',
              aimAngle: desiredAimAngle,
            });
          }
          if (rawInput.isStunGrenadeJustPressed) {
            onlineRoomService.sendShipCombatAction({
              action: 'LAUNCH_STUN_GRENADE',
              aimAngle: desiredAimAngle,
              targetWorldX: rawInput.aimWorldX,
              targetWorldY: rawInput.aimWorldY,
            });
          }
          if (rawInput.isStunMineJustPressed) {
            onlineRoomService.sendShipCombatAction({
              action: 'DEPLOY_STUN_MINE',
              aimAngle: desiredAimAngle,
            });
          }
          if (rawInput.isParryJustPressed) {
            onlineRoomService.activateParry();
          }
          if (rawInput.isSpecialAbilityJustPressed) {
            this.triggerSpecialAbility({
              moveX,
              moveY,
            });
          }
          if (rawInput.isAuxSlot1JustPressed) {
            onlineRoomService.activateAuxiliarySkill('SLOT_1');
          }
          if (rawInput.isAuxSlot2JustPressed) {
            onlineRoomService.activateAuxiliarySkill('SLOT_2');
          }
        }
      }

      // En nave, los cañones a distancia se activan con Clic Derecho / RT / joystick táctil de disparo
      const isPrimaryFirePressed: boolean = isActionBlocked
        ? false
        : isPilotMode
          ? localPlayerSnap.activePilotWeaponSlot === 'SLOT_1' &&
            Boolean(localPlayerSnap.equippedWeaponId) &&
            Boolean(rawInput.isPrimaryFirePressed)
          : Boolean(rawInput.isShipRangedFirePressed);

      const isSecondaryFirePressed =
        !isActionBlocked && isPilotMode && rawInput.isSecondaryFirePressed;

      if (isPilotMode && isSecondaryFirePressed !== this.lastSentSecondaryFirePressed) {
        onlineRoomService.sendPilotCombatAction({
          action: isSecondaryFirePressed ? 'START_BLOCK' : 'STOP_BLOCK',
          aimAngle: desiredAimAngle,
        });
      }

      const localPhysicsParams = this.buildLocalPhysicsParams(localPlayerSnap);
      const isLocalOffline = onlineRoomService.isLocalOfflineActive();

      if (isInitialEntryProtected) {
        // Durante la protección inicial de 3s, fijar estrictamente la nave/piloto a la posición autoritativa
        this.localPredicted = {
          x: localActor.serverX,
          y: localActor.serverY,
          vx: 0,
          vy: 0,
          hullRotation: localActor.serverHullRotation,
          aimAngle: localActor.serverAimAngle,
        };
        this.pendingInputs.length = 0;
        this.lastSentMoveX = 0;
        this.lastSentMoveY = 0;
        this.lastSentFirePressed = false;
        this.lastSentSecondaryFirePressed = false;
      } else if (isLocalOffline) {
        // MODO OFFLINE LOCAL 60 FPS: enviar input y ejecutar simulación en lockstep exacto con el frame
        // Sin colas pendingInputs, sin reconciliación con latencia ni tirones de 20 Hz
        this.inputSeqCounter += 1;
        onlineRoomService.sendPlayerInput({
          seq: this.inputSeqCounter,
          moveX: Math.round(moveX * 1000) / 1000,
          moveY: Math.round(moveY * 1000) / 1000,
          aimAngle: Math.round(desiredAimAngle * 10000) / 10000,
          isPrimaryFirePressed,
          isSecondaryFirePressed,
        });
        this.lastSentMoveX = moveX;
        this.lastSentMoveY = moveY;
        this.lastSentAimAngle = desiredAimAngle;
        this.lastSentFirePressed = isPrimaryFirePressed;
        this.lastSentSecondaryFirePressed = isSecondaryFirePressed;
        this.pendingInputs.length = 0;

        onlineRoomService.stepLocalOfflineFrame(safeDeltaMs);

        // Leer la transformada autoritativa recién calculada en este mismo frame
        this.localPredicted = {
          x: localActor.serverX,
          y: localActor.serverY,
          vx: localActor.serverVx,
          vy: localActor.serverVy,
          hullRotation: localActor.serverHullRotation,
          aimAngle: localActor.serverAimAngle,
        };
      } else {
        const activeKineticBurst: OnlineKineticBurstSnapshot | null =
          localMode === 'SHIP' &&
          this.currentFrameTimeMs < this.localKineticBurstUntilMs
            ? {
                dirX: this.localKineticBurstDirX,
                dirY: this.localKineticBurstDirY,
                speedPxPerSec: this.localKineticBurstSpeedPxPerSec,
              }
            : null;
        const currentFrameInput = {
          moveX,
          moveY,
          aimAngle: desiredAimAngle,
        };

        // 1. Predicción visual local coherente con la física autoritativa (SHIP o PILOT)
        this.localPredicted = this.stepLocalPrediction(
          this.localPredicted,
          currentFrameInput,
          safeDeltaMs,
          localPhysicsParams,
          localMode,
          openDoorIds,
          localActor,
          activeKineticBurst
        );

        const effectiveInputSendIntervalMs = this.mobileAimReticleEnabled
          ? MOBILE_INPUT_SEND_INTERVAL_MS
          : INPUT_SEND_INTERVAL_MS;
        const movedChanged =
          Math.abs(moveX - this.lastSentMoveX) > 0.04 ||
          Math.abs(moveY - this.lastSentMoveY) > 0.04;
        const aimChanged =
          Math.abs(normalizeAngleRad(desiredAimAngle - this.lastSentAimAngle)) >
          (this.mobileAimReticleEnabled ? 0.055 : 0.04);
        const fireChanged =
          isPrimaryFirePressed !== this.lastSentFirePressed ||
          isSecondaryFirePressed !== this.lastSentSecondaryFirePressed;

        if (
          timeMs - this.lastInputSendMs >= effectiveInputSendIntervalMs ||
          movedChanged ||
          aimChanged ||
          fireChanged
        ) {
          // Registrar el intervalo REAL cubierto por este envío (evita el error del 50% en pendingInputs)
          const elapsedSinceLastSendMs =
            this.lastInputSendMs > 0
              ? Math.min(100, Math.max(8, timeMs - this.lastInputSendMs))
              : safeDeltaMs;
          this.inputSeqCounter += 1;
          const payload: Phase1PlayerInputPayload = {
            seq: this.inputSeqCounter,
            moveX: Math.round(moveX * 1000) / 1000,
            moveY: Math.round(moveY * 1000) / 1000,
            aimAngle: Math.round(desiredAimAngle * 10000) / 10000,
            isPrimaryFirePressed,
            isSecondaryFirePressed,
          };
          onlineRoomService.sendPlayerInput(payload);
          this.pendingInputs.push({
            seq: payload.seq,
            mode: localMode,
            moveX: payload.moveX,
            moveY: payload.moveY,
            aimAngle: payload.aimAngle,
            dtMs: elapsedSinceLastSendMs,
            kineticBurst: activeKineticBurst,
          });
          if (this.pendingInputs.length > 60) {
            this.pendingInputs.shift();
          }
          this.lastInputSendMs = timeMs;
          this.lastSentMoveX = moveX;
          this.lastSentMoveY = moveY;
          this.lastSentAimAngle = desiredAimAngle;
          this.lastSentFirePressed = isPrimaryFirePressed;
          this.lastSentSecondaryFirePressed = isSecondaryFirePressed;
        }

        // 3. Reconciliación autoritativa con barrera física sólida incondicional
        this.reconcileLocalPrediction(
          localActor,
          localPhysicsParams,
          safeDeltaMs,
          openDoorIds,
          currentFrameInput,
          activeKineticBurst
        );
      }

      // 4. Aplicar transformada al avatar activo (SHIP o PILOT) + nave estacionada + cámara
      if (isPilotMode) {
        // Nave estacionada permanece visible en su bahía asignada
        localActor.entity.setPosition(localActor.shipX, localActor.shipY);
        localActor.entity.setHullRotation(localActor.shipRotation);
        localActor.entity.setAimAngle(localActor.shipRotation);
        localActor.entity.getContainer().setAlpha(localActor.connected ? 0.88 : 0.4);
        localActor.entity.updateVisualEffects(safeDeltaMs, timeMs);

        // Piloto a pie activo
        localActor.pilotEntity.setVisible(true);
        localActor.pilotEntity.setPosition(
          this.localPredicted.x,
          this.localPredicted.y
        );
        localActor.pilotEntity.setAimAngle(this.localPredicted.aimAngle);
        localActor.pilotEntity.setWalkVelocity(
          this.localPredicted.vx,
          this.localPredicted.vy,
          safeDeltaMs
        );

        const pilotPos = localActor.pilotEntity.getPosition();
        this.aimSystem.updateForPilotExploration(pilotPos, rawInput);
        this.cameraSystem.updateForTargetPosition(pilotPos, rawInput, 0.32);
        this.updateActorDecorations(localActor, timeMs);
      } else {
        localActor.pilotEntity.setVisible(false);
        localActor.entity.setPosition(
          this.localPredicted.x,
          this.localPredicted.y
        );
        localActor.entity.setHullRotation(this.localPredicted.hullRotation);
        localActor.entity.setAimAngle(this.localPredicted.aimAngle);
        localActor.entity.getContainer().setAlpha(localActor.connected ? 1 : 0.4);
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
      }

      this.safeZoneSystem?.update(
        localActor.entity.getPosition(),
        timeMs,
        safeDeltaMs
      );
    } else {
      if (onlineRoomService.isLocalOfflineActive()) {
        onlineRoomService.stepLocalOfflineFrame(safeDeltaMs);
      }
      this.safeZoneSystem?.update(
        {
          x: SAFE_ZONE_CONFIG.centerX,
          y: SAFE_ZONE_CONFIG.centerY,
        },
        timeMs,
        safeDeltaMs
      );
    }

    // 5. Interpolación suave para aliados remotos (nave y/o piloto a pie)
    const remotePosAlpha = 1 - Math.exp(-14 * dtSec);
    const remoteRotAlpha = 1 - Math.exp(-16 * dtSec);

    this.actors.forEach((actor) => {
      if (actor.isLocal) return;

      const isRemotePilot =
        this.stationLayoutActive && actor.controlMode === 'PILOT';

      if (isRemotePilot) {
        // Mostrar nave estacionada en la bahía del aliado
        actor.entity.setPosition(actor.shipX, actor.shipY);
        actor.entity.setHullRotation(actor.shipRotation);
        actor.entity.setAimAngle(actor.shipRotation);
        actor.entity.getContainer().setAlpha(actor.connected ? 0.85 : 0.35);
        actor.entity.updateVisualEffects(safeDeltaMs, timeMs);

        // Interpolar piloto caminando dentro de la estación
        actor.pilotEntity.setVisible(true);
        const curPilotPos = actor.pilotEntity.getPosition();
        const distSq =
          (actor.serverX - curPilotPos.x) * (actor.serverX - curPilotPos.x) +
          (actor.serverY - curPilotPos.y) * (actor.serverY - curPilotPos.y);
        if (distSq > 260 * 260) {
          actor.pilotEntity.setPosition(actor.serverX, actor.serverY);
        } else {
          actor.pilotEntity.setPosition(
            curPilotPos.x + (actor.serverX - curPilotPos.x) * remotePosAlpha,
            curPilotPos.y + (actor.serverY - curPilotPos.y) * remotePosAlpha
          );
        }
        actor.pilotEntity.setAimAngle(actor.serverAimAngle);
        actor.pilotEntity.setWalkVelocity(
          actor.serverVx,
          actor.serverVy,
          safeDeltaMs
        );
        this.updateActorDecorations(actor, timeMs);
      } else {
        actor.pilotEntity.setVisible(false);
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
        actor.entity.getContainer().setAlpha(actor.connected ? 1 : 0.4);
        actor.entity.updateVisualEffects(safeDeltaMs, timeMs);
        this.updateActorDecorations(actor, timeMs);
        this.renderActorCombatEffects(
          actor,
          { x: actor.serverVx, y: actor.serverVy },
          timeMs,
          shouldEmitOverdriveSparks,
          shouldEmitThrusterWake
        );
      }
    });

    // 5a. Renderizar subsistemas MECA autoritativos (propulsores, escudo auxiliar, torretas, drones, misiles y arcos)
    if (!this.stationLayoutActive && this.mecaSubsystemRenderer) {
      const mecaPlayers = this.mecaRenderPlayersBuf;
      mecaPlayers.length = 0;
      this.actors.forEach((actor) => {
        if (!actor.connected || actor.controlMode !== 'SHIP') return;
        const pos =
          actor.isLocal && this.localPredicted
            ? { x: this.localPredicted.x, y: this.localPredicted.y }
            : actor.entity.getPosition();
        const vx =
          actor.isLocal && this.localPredicted
            ? this.localPredicted.vx
            : actor.serverVx;
        const vy =
          actor.isLocal && this.localPredicted
            ? this.localPredicted.vy
            : actor.serverVy;
        const hullRot =
          actor.isLocal && this.localPredicted
            ? this.localPredicted.hullRotation
            : actor.entity.getHullRotation();
        mecaPlayers.push({
          sessionId: actor.sessionId,
          x: pos.x,
          y: pos.y,
          vx,
          vy,
          hullRotationRad: hullRot,
          isDefeated: actor.isDefeated,
          auxShieldCurrent: actor.mecaAuxShieldCurrent,
          auxShieldMax: actor.mecaAuxShieldMax,
          plan: actor.mecaPlan,
        });
      });
      this.mecaSubsystemRenderer.render({
        timeMs,
        players: mecaPlayers,
        subsystems: this.latestSessionSnapshot.mecaSubsystems,
      });
    }

    // Rectángulo visible de la cámara principal para frustum culling de entidades y estación
    const camView = this.cameras?.main?.worldView;
    const hasCullView =
      Boolean(camView) &&
      Number.isFinite(camView.width) &&
      Number.isFinite(camView.height) &&
      camView.width > 0 &&
      camView.height > 0;
    const cullLeft = hasCullView ? camView.left : -1e9;
    const cullRight = hasCullView ? camView.right : 1e9;
    const cullTop = hasCullView ? camView.top : -1e9;
    const cullBottom = hasCullView ? camView.bottom : 1e9;

    // 5b. Actualizar visuales dinámicos de la Estación Aegis-Hex (puertas, bahías, escudo sur)
    let stationRenderMs = 0;
    if (this.stationLayoutActive && this.spaceStationRenderer) {
      const stationStartMs =
        typeof performance !== 'undefined' ? performance.now() : Date.now();
      const bayStatuses = this.bayStatusesBuf;
      bayStatuses.length = 0;
      this.actors.forEach((actor) => {
        const preset =
          ONLINE_PLAYER_COLOR_PRESETS[
            actor.colorIndex % ONLINE_PLAYER_COLOR_PRESETS.length
          ] ?? ONLINE_PLAYER_COLOR_PRESETS[0];
        const isRepairing =
          actor.isShipDocked &&
          actor.shipMaxHp > 0 &&
          actor.shipCurrentHp < actor.shipMaxHp;
        bayStatuses.push({
          bayIndex: actor.assignedBayIndex,
          occupiedByPlayerId: actor.sessionId,
          ownerName: actor.name,
          ownerColorHex: preset.hex,
          isLocalBay: actor.isLocal,
          isShipDocked: actor.isShipDocked,
          isRepairing,
          repairRatio:
            actor.shipMaxHp > 0 ? actor.shipCurrentHp / actor.shipMaxHp : 1,
        });
      });

      const localSpaceId = this.localPredicted
        ? resolveStationSpaceAtPosition(
            this.localPredicted.x,
            this.localPredicted.y
          )
        : undefined;

      const sys = this.latestSessionSnapshot.stationSystems;
      if (this.cachedStationSystemsRef !== sys) {
        this.cachedStationSystemsRef = sys;
        this.cachedLockedDoorIdsSet = new Set(sys.lockedDoorIds);
        this.cachedForcedOpenDoorIdsSet = new Set(sys.forcedOpenDoorIds);
        this.cachedActiveCameraIdsSet = new Set(sys.activeCameraIds);
      }

      const inv = this.latestSessionSnapshot.invasion;
      const campaign = this.latestSessionSnapshot.campaign;
      this.spaceStationRenderer.update({
        timeMs,
        deltaMs: safeDeltaMs,
        openDoorIds,
        lockedDoorIds: this.cachedLockedDoorIdsSet,
        forcedOpenDoorIds: this.cachedForcedOpenDoorIdsSet,
        activeCameraIds: this.cachedActiveCameraIdsSet,
        turretStatesById: sys.turretStatesById,
        medicalPodsById: sys.medicalPodsById,
        reactorStatus: sys.reactorStatus,
        reactorTemperatureC: sys.reactorTemperatureC,
        securityAlarmLevel: sys.securityAlarmLevel,
        bayStatuses,
        localControlMode: localActor?.controlMode,
        localCanToggleEmbark: this.localCanToggleEmbark,
        localSpaceId,
        nearbyTerminalId: this.nearbyStationTerminal,
        activeTerminalId: this.activeStationTerminal,
        trainingTargets: sys.trainingTargets,
        groundBarriers: sys.groundBarriers,
        invasionPhase: inv.phase,
        breaches: inv.breaches,
        sabotageDevices: inv.sabotageDevices,
        damagedSystems: inv.damagedSystems,
        lightingBlackoutActive: inv.lightingBlackoutActive,
        campaignAccessPoints: campaign.active ? campaign.accessPoints : undefined,
        campaignDropships: campaign.active ? campaign.dropships : undefined,
        campaignHangarUnlocked: !campaign.active || campaign.hangarDoorUnlocked,
      });
      stationRenderMs =
        (typeof performance !== 'undefined' ? performance.now() : Date.now()) -
        stationStartMs;
    }

    // 6. Sincronización 1:1 en OFFLINE (cero desfase visual/físico) y visual responsiva anti-solapamiento en ONLINE
    const isLocalOfflineVisual = onlineRoomService.isLocalOfflineActive();
    const worldPosAlpha = 1 - Math.exp(-10 * dtSec);
    const worldRotAlpha = 1 - Math.exp(-10 * dtSec);
    const onlinePolyRotAlpha = 1 - Math.exp(-18 * dtSec);
    const localHullRadiusForVisual =
      localActor && localPlayerSnap
        ? localActor.controlMode === 'PILOT'
          ? PILOT_RADIUS_PX
          : this.buildLocalPhysicsParams(localPlayerSnap).hullRadius
        : undefined;

    this.polygonActors.forEach((poly) => {
      const inCamera =
        !hasCullView ||
        (poly.serverX + 220 >= cullLeft &&
          poly.serverX - 220 <= cullRight &&
          poly.serverY + 220 >= cullTop &&
          poly.serverY - 220 <= cullBottom);
      const container = poly.entity.getContainer();
      if (!inCamera) {
        if (container.visible) {
          container.setVisible(false);
        }
        poly.entity.setPosition(poly.serverX, poly.serverY);
        return;
      }
      if (!container.visible) {
        container.setVisible(true);
      }
      poly.entity.update(timeMs, safeDeltaMs);
      if (isLocalOfflineVisual) {
        // En modo OFFLINE frame-driven, posición visual === posición física exacta sin retardo de lerp
        poly.entity.setPosition(poly.serverX, poly.serverY);
        poly.entity.setRotation(poly.serverRotation);
      } else {
        const curPos = poly.entity.getPosition();
        const syncedVis = resolveOnlinePolygonVisualSync({
          currentVisualX: curPos.x,
          currentVisualY: curPos.y,
          serverX: poly.serverX,
          serverY: poly.serverY,
          polyRadius: poly.entity.getRadius(),
          dtSec,
          localEntityX: this.localPredicted?.x,
          localEntityY: this.localPredicted?.y,
          localEntityRadius: localHullRadiusForVisual,
        });
        poly.entity.setPosition(syncedVis.x, syncedVis.y);
        poly.entity.setRotation(
          lerpAngleRad(
            poly.entity.getRotation(),
            poly.serverRotation,
            onlinePolyRotAlpha
          )
        );
      }
    });

    const meteorLerpAlpha = Math.min(1, safeDeltaMs * 0.014);
    this.meteoriteActors.forEach((meteor) => {
      const inCamera =
        !hasCullView ||
        (meteor.serverX + 220 >= cullLeft &&
          meteor.serverX - 220 <= cullRight &&
          meteor.serverY + 220 >= cullTop &&
          meteor.serverY - 220 <= cullBottom);
      if (!inCamera) {
        if (meteor.sprite.visible) {
          meteor.sprite.setVisible(false);
        }
        meteor.sprite.setPosition(meteor.serverX, meteor.serverY);
        meteor.sprite.setRotation(meteor.serverRotation);
        return;
      }
      if (!meteor.sprite.visible) {
        meteor.sprite.setVisible(true);
      }
      if (isLocalOfflineVisual) {
        meteor.sprite.setPosition(meteor.serverX, meteor.serverY);
        meteor.sprite.setRotation(meteor.serverRotation);
      } else {
        meteor.sprite.x = Phaser.Math.Linear(
          meteor.sprite.x,
          meteor.serverX,
          meteorLerpAlpha
        );
        meteor.sprite.y = Phaser.Math.Linear(
          meteor.sprite.y,
          meteor.serverY,
          meteorLerpAlpha
        );
        meteor.sprite.setRotation(
          lerpAngleRad(
            meteor.sprite.rotation,
            meteor.serverRotation,
            onlinePolyRotAlpha
          )
        );
      }
      if (meteor.hitFlashUntilMs > 0 && timeMs >= meteor.hitFlashUntilMs) {
        meteor.hitFlashUntilMs = 0;
        meteor.sprite.clearTint().setTintMode(Phaser.TintModes.MULTIPLY);
      }
    });

    this.enemyActors.forEach((enemy) => {
      const inCamera =
        !hasCullView ||
        (enemy.serverX + 260 >= cullLeft &&
          enemy.serverX - 260 <= cullRight &&
          enemy.serverY + 260 >= cullTop &&
          enemy.serverY - 260 <= cullBottom);
      const container = enemy.entity.getContainer();
      if (!inCamera) {
        if (container.visible) {
          container.setVisible(false);
        }
        enemy.entity.setPosition(enemy.serverX, enemy.serverY);
        return;
      }
      if (!container.visible) {
        container.setVisible(true);
      }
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

    // 6b. Enemigos terrestres dentro de Aegis-Hex (con frustum culling y limpieza garantizada al morir)
    const groundStartMs =
      typeof performance !== 'undefined' ? performance.now() : Date.now();
    const finishedDyingIds = this.finishedDyingIdsBuf;
    finishedDyingIds.length = 0;
    let visibleGroundCount = 0;

    this.groundEnemyActors.forEach((groundEnemy, id) => {
      const pos = groundEnemy.getPosition();
      const inCamera =
        !hasCullView ||
        (pos.x + 190 >= cullLeft &&
          pos.x - 190 <= cullRight &&
          pos.y + 190 >= cullTop &&
          pos.y - 190 <= cullBottom);
      groundEnemy.updateVisual(safeDeltaMs, this.stationLayoutActive, inCamera);
      if (groundEnemy.isCurrentlyRendered()) {
        visibleGroundCount += 1;
      }
      if (
        this.dyingGroundEnemyIds.has(id) &&
        groundEnemy.isDeathAnimationFinished()
      ) {
        finishedDyingIds.push(id);
      }
    });
    for (let i = 0; i < finishedDyingIds.length; i += 1) {
      const deadId = finishedDyingIds[i];
      const deadActor = this.groundEnemyActors.get(deadId);
      deadActor?.destroy();
      this.groundEnemyActors.delete(deadId);
      this.dyingGroundEnemyIds.delete(deadId);
    }
    const groundEnemyMs =
      (typeof performance !== 'undefined' ? performance.now() : Date.now()) -
      groundStartMs;

    // 7. Renderizar proyectiles geométricos + barras de vida de mundo + sistema VFX completo
    this.stepAndRenderProjectiles(
      dtSec,
      hasCullView,
      cullLeft,
      cullRight,
      cullTop,
      cullBottom
    );
    this.renderWorldHealthBarsAndEffects(
      hasCullView,
      cullLeft,
      cullRight,
      cullTop,
      cullBottom
    );
    this.renderSurvivalMobileAimReticle(timeMs, localActor, localPlayerSnap);
    this.vfxSystem?.finishFrame(timeMs, safeDeltaMs);

    // Actualizar métricas internas de diagnóstico (sin impacto en UI)
    const frameElapsedMs =
      (typeof performance !== 'undefined' ? performance.now() : Date.now()) -
      frameStartMs;
    this.diagEmaFrameMs = this.diagEmaFrameMs * 0.9 + frameElapsedMs * 0.1;
    this.diagEmaGroundEnemyMs =
      this.diagEmaGroundEnemyMs * 0.9 + groundEnemyMs * 0.1;
    this.diagEmaStationRenderMs =
      this.diagEmaStationRenderMs * 0.9 + stationRenderMs * 0.1;
    this.diagVisibleGroundEnemies = visibleGroundCount;

    if (timeMs - this.lastDiagPublishMs >= 250) {
      this.lastDiagPublishMs = timeMs;
      this.publishRuntimeDiagnostics(timeMs);
    }

    const effectiveTelemetryIntervalMs = this.mobileAimReticleEnabled
      ? MOBILE_TELEMETRY_INTERVAL_MS
      : TELEMETRY_INTERVAL_MS;
    if (timeMs - this.lastTelemetryEmitMs >= effectiveTelemetryIntervalMs) {
      this.lastTelemetryEmitMs = timeMs;
      this.emitTelemetry(timeMs);
    }
  }

  private renderSurvivalMobileAimReticle(
    nowMs: number,
    localActor: SyncedTankActor | undefined,
    localPlayerSnap: OnlinePlayerSnapshot | undefined
  ): void {
    const gfx = this.mobileAimReticleGraphics;
    if (!gfx) return;

    const snap = this.latestSessionSnapshot;
    const isOnlineSurvival = !this.stationLayoutActive && !snap.isLocalOffline;
    const visible = shouldShowSurvivalMobileAimReticle({
      isOnlineSurvival,
      mobileReticleEnabled: this.mobileAimReticleEnabled,
      phase: snap.phase,
      localShipAlive: Boolean(localActor && !localActor.isDefeated),
      controlMode: localActor?.controlMode ?? 'SHIP',
      combatBlocked:
        this.externalModalBlocked ||
        this.activeStationModal !== null ||
        Boolean(localPlayerSnap?.combatBlocked),
    });

    if (!visible || !localActor) {
      gfx.clear();
      return;
    }

    const shipX = this.localPredicted
      ? this.localPredicted.x
      : localActor.entity.getPosition().x;
    const shipY = this.localPredicted
      ? this.localPredicted.y
      : localActor.entity.getPosition().y;
    const aimAngle = this.localPredicted
      ? this.localPredicted.aimAngle
      : localActor.entity.getAimAngle();
    const hullRadius = localActor.entity.getHullRadius();
    const isFiring = this.lastSentFirePressed;
    const isAimingActively =
      isFiring ||
      Math.hypot(this.lastSentMoveX, this.lastSentMoveY) > 0.12 ||
      this.inputController?.getCurrentTouchAimActive?.() === true;
    const maxRangePx = isAimingActively
      ? SURVIVAL_MOBILE_AIM_ACTIVE_RANGE_PX
      : SURVIVAL_MOBILE_AIM_IDLE_RANGE_PX;

    // Llenar buffers reutilizables sin asignar nuevos objetos cada frame
    let blockCount = 0;
    this.polygonActors.forEach((poly) => {
      const pos = poly.entity.getPosition();
      const dx = pos.x - shipX;
      const dy = pos.y - shipY;
      if (dx * dx + dy * dy > (maxRangePx + 120) * (maxRangePx + 120)) return;
      const polyRadius = poly.entity.getRadius();
      if (blockCount < this.mobileAimBlocksBuf.length) {
        const slot = this.mobileAimBlocksBuf[blockCount];
        slot.x = pos.x;
        slot.y = pos.y;
        slot.radius = polyRadius;
      } else {
        this.mobileAimBlocksBuf.push({ x: pos.x, y: pos.y, radius: polyRadius });
      }
      blockCount += 1;
    });
    this.mobileAimBlocksBuf.length = blockCount;

    let meteorCount = 0;
    this.meteoriteActors.forEach((meteor) => {
      const dx = meteor.sprite.x - shipX;
      const dy = meteor.sprite.y - shipY;
      if (dx * dx + dy * dy > (maxRangePx + 120) * (maxRangePx + 120)) return;
      if (meteorCount < this.mobileAimMeteoritesBuf.length) {
        const slot = this.mobileAimMeteoritesBuf[meteorCount];
        slot.x = meteor.sprite.x;
        slot.y = meteor.sprite.y;
        slot.radius = meteor.radius;
      } else {
        this.mobileAimMeteoritesBuf.push({
          x: meteor.sprite.x,
          y: meteor.sprite.y,
          radius: meteor.radius,
        });
      }
      meteorCount += 1;
    });
    this.mobileAimMeteoritesBuf.length = meteorCount;

    let enemyCount = 0;
    this.enemyActors.forEach((enemy) => {
      if (enemy.hp <= 0) return;
      const pos = enemy.entity.getPosition();
      const dx = pos.x - shipX;
      const dy = pos.y - shipY;
      if (dx * dx + dy * dy > (maxRangePx + 140) * (maxRangePx + 140)) return;
      const spec = ENEMY_ARCHETYPES[enemy.archetypeId];
      const radius = spec?.radius ?? 24;
      if (enemyCount < this.mobileAimEnemiesBuf.length) {
        const slot = this.mobileAimEnemiesBuf[enemyCount];
        slot.x = pos.x;
        slot.y = pos.y;
        slot.radius = radius;
      } else {
        this.mobileAimEnemiesBuf.push({ x: pos.x, y: pos.y, radius });
      }
      enemyCount += 1;
    });
    this.mobileAimEnemiesBuf.length = enemyCount;

    const ray = computeSurvivalMobileAimRay(
      shipX,
      shipY,
      hullRadius,
      aimAngle,
      maxRangePx,
      snap.worldWidth || ARENA_CONFIG.worldWidth,
      snap.worldHeight || ARENA_CONFIG.worldHeight,
      this.mobileAimBlocksBuf as readonly SurvivalMobileAimCircleTarget[],
      this.mobileAimMeteoritesBuf as readonly SurvivalMobileAimCircleTarget[],
      this.mobileAimEnemiesBuf as readonly SurvivalMobileAimCircleTarget[],
      this.mobileAimRayScratch
    );

    const accentColorNum = cssHexToColorNumber(
      localPlayerSnap?.colorHex ?? '#22d3ee',
      0x22d3ee
    );
    drawSurvivalMobileAimReticle(gfx, {
      ray,
      aimAngle,
      accentColorNum,
      isAimingActively,
      isFiring,
      nowMs,
    });
  }

  public getGroundEnemyRenderDiagnostics(): GroundEnemyRenderDiagnostics {
    const classCounts: Record<string, number> = {};
    this.groundEnemyActors.forEach((actor) => {
      const cid = actor.getClassId();
      classCounts[cid] = (classCounts[cid] ?? 0) + 1;
    });
    const camView = this.cameras?.main?.worldView;
    const localSessionId = this.latestSessionSnapshot.localSessionId;
    const localActor = localSessionId
      ? this.actors.get(localSessionId)
      : undefined;
    const approxFps =
      this.game?.loop?.actualFps && this.game.loop.actualFps > 0
        ? Math.round(this.game.loop.actualFps)
        : Math.round(1000 / Math.max(1, this.diagEmaFrameMs));

    return {
      serverGroundEnemyCount: this.latestSessionSnapshot.groundEnemies.length,
      renderedActorCount: this.groundEnemyActors.size,
      visibleInCameraCount: this.diagVisibleGroundEnemies,
      dyingActorCount: this.dyingGroundEnemyIds.size,
      stationLayoutActive: this.stationLayoutActive,
      localControlMode: localActor?.controlMode ?? 'SHIP',
      enemyClassCounts: classCounts,
      cameraBounds:
        camView && Number.isFinite(camView.width)
          ? {
              left: Math.round(camView.left),
              top: Math.round(camView.top),
              width: Math.round(camView.width),
              height: Math.round(camView.height),
            }
          : null,
      avgFrameMs: Math.round(this.diagEmaFrameMs * 100) / 100,
      avgGroundEnemyMs: Math.round(this.diagEmaGroundEnemyMs * 100) / 100,
      avgStationRenderMs: Math.round(this.diagEmaStationRenderMs * 100) / 100,
      approxFps,
      updatedAtMs: Math.round(this.currentFrameTimeMs),
    };
  }

  private publishRuntimeDiagnostics(_timeMs: number): void {
    if (typeof window === 'undefined') return;
    (
      window as unknown as {
        __AEGIS_GROUND_DIAG__?: GroundEnemyRenderDiagnostics;
      }
    ).__AEGIS_GROUND_DIAG__ = this.getGroundEnemyRenderDiagnostics();
  }

  /**
   * Bloquea las acciones de movimiento y combate SOLO de este jugador cuando tiene un menú,
   * modal o campo de texto abierto, sin pausar la sala para el resto de jugadores.
   */
  public setCombatBlocked(blocked: boolean): void {
    this.externalModalBlocked = blocked;
    const effectiveBlocked =
      this.externalModalBlocked ||
      this.activeStationModal !== null ||
      this.activeStationTerminal !== null;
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
    const localPlayer = this.getLocalPlayerSnapshot();
    if (localPlayer?.isDefeated) {
      return false;
    }

    if (this.stationLayoutActive) {
      if (!this.nearbyStationTerminal) {
        return false;
      }
      this.activeStationTerminal = this.nearbyStationTerminal;
      const localActor = localPlayer?.sessionId
        ? this.actors.get(localPlayer.sessionId)
        : null;
      localActor?.pilotEntity.triggerInteractAnimation();
      this.inputController?.setGameplayInputBlocked(true);
      this.inputController?.resetTouchControls();
      this.syncCombatBlockedToServer();
      this.emitTelemetry(this.currentFrameTimeMs);
      return true;
    }

    if (!this.nearbyStation) {
      return false;
    }
    this.activeStationModal = this.nearbyStation;
    this.inputController?.setGameplayInputBlocked(true);
    this.inputController?.resetTouchControls();
    this.syncCombatBlockedToServer();
    this.emitTelemetry(this.currentFrameTimeMs);
    return true;
  }

  public openStationTerminalModal(terminalId: StationTerminalId): boolean {
    if (!this.stationLayoutActive) {
      return false;
    }
    const localPlayer = this.getLocalPlayerSnapshot();
    if (localPlayer?.isDefeated) {
      return false;
    }
    this.activeStationTerminal = terminalId;
    const localActor = localPlayer?.sessionId
      ? this.actors.get(localPlayer.sessionId)
      : null;
    localActor?.pilotEntity.triggerInteractAnimation();
    this.inputController?.setGameplayInputBlocked(true);
    this.inputController?.resetTouchControls();
    this.syncCombatBlockedToServer();
    this.emitTelemetry(this.currentFrameTimeMs);
    return true;
  }

  public closeStationModal(): void {
    if (this.activeStationModal === null && this.activeStationTerminal === null) {
      return;
    }
    this.activeStationModal = null;
    this.activeStationTerminal = null;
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
    const localPlayer = this.getLocalPlayerSnapshot();
    if (localPlayer && localPlayer.initialProtectionRemainingMs > 0) {
      return;
    }
    this.inputController?.queueTouchAction(action);
  }

  private collectOfflineLockableCandidates(
    isPilotMode: boolean
  ): LockableEnemyCandidate[] {
    const candidates: LockableEnemyCandidate[] = [];
    if (isPilotMode) {
      this.groundEnemyActors.forEach((groundEnemy, id) => {
        if (this.dyingGroundEnemyIds.has(id)) return;
        const pos = groundEnemy.getPosition();
        candidates.push({
          id,
          x: pos.x,
          y: pos.y,
          radius: 22,
          label: 'Invasor',
        });
      });
    } else {
      this.enemyActors.forEach((enemy) => {
        if (enemy.hp <= 0) return;
        const pos = enemy.entity.getPosition();
        candidates.push({
          id: enemy.id,
          x: pos.x,
          y: pos.y,
          radius: enemy.entity.getRadius(),
          label: 'Nave enemiga',
        });
      });
    }
    return candidates;
  }

  /**
   * Exclusivo del modo Aegis-Hex OFFLINE. En Online Co-op nunca se activa.
   */
  public cycleMobileTargetLock(): LockedTargetResult | null {
    if (!onlineRoomService.isLocalOfflineActive() || !this.localPredicted) {
      this.mobileTargetLock.clear();
      this.activeLockedTarget = null;
      this.targetLockGraphics?.clear();
      return null;
    }
    const localActor = this.latestSessionSnapshot.localSessionId
      ? this.actors.get(this.latestSessionSnapshot.localSessionId)
      : undefined;
    const isPilotMode =
      this.stationLayoutActive && localActor?.controlMode === 'PILOT';
    const candidates = this.collectOfflineLockableCandidates(isPilotMode);
    const locked = this.mobileTargetLock.cycleNext(
      this.localPredicted.x,
      this.localPredicted.y,
      candidates
    );
    this.activeLockedTarget = locked;
    if (locked) {
      this.inputController?.setVirtualAimAngle(
        Math.atan2(
          locked.y - this.localPredicted.y,
          locked.x - this.localPredicted.x
        )
      );
    }
    return locked;
  }

  public clearMobileTargetLock(): void {
    this.mobileTargetLock.clear();
    this.activeLockedTarget = null;
    this.targetLockGraphics?.clear();
  }

  public getMobileTargetLock(): LockedTargetResult | null {
    if (!onlineRoomService.isLocalOfflineActive()) return null;
    return this.activeLockedTarget;
  }

  public triggerSpecialAbility(movementHint?: {
    moveX: number;
    moveY: number;
  }): void {
    if (
      this.externalModalBlocked ||
      this.activeStationModal !== null ||
      this.activeStationTerminal !== null
    ) {
      return;
    }
    const localPlayer = this.getLocalPlayerSnapshot();
    if (
      !localPlayer ||
      localPlayer.isDefeated ||
      localPlayer.initialProtectionRemainingMs > 0 ||
      localPlayer.controlMode === 'PILOT'
    ) {
      return;
    }
    onlineRoomService.activateSpecialAbility({
      moveX: movementHint ? movementHint.moveX : this.lastSentMoveX,
      moveY: movementHint ? movementHint.moveY : this.lastSentMoveY,
    });
  }

  public setTouchBlockPressed(isBlocking: boolean): void {
    this.inputController?.setTouchBlockPressed(isBlocking);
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

  public requestToggleEmbark(
    action: 'TOGGLE' | 'DISEMBARK' | 'EMBARK' = 'TOGGLE'
  ): boolean {
    if (!this.stationLayoutActive || this.externalModalBlocked) {
      return false;
    }
    const localPlayer = this.getLocalPlayerSnapshot();
    if (
      !localPlayer ||
      localPlayer.isDefeated ||
      localPlayer.initialProtectionRemainingMs > 0
    ) {
      return false;
    }
    if (this.currentFrameTimeMs - this.lastEmbarkRequestMs < 320) {
      return false;
    }
    this.lastEmbarkRequestMs = this.currentFrameTimeMs;
    onlineRoomService.requestToggleEmbark(action);
    return true;
  }

  public recenterCamera(): void {
    const localSessionId = this.latestSessionSnapshot.localSessionId;
    const localActor = localSessionId
      ? this.actors.get(localSessionId)
      : undefined;
    if (localActor && this.cameraSystem) {
      const targetPos =
        this.stationLayoutActive && localActor.controlMode === 'PILOT'
          ? localActor.pilotEntity.getPosition()
          : localActor.entity.getPosition();
      this.cameraSystem.centerOnPositionImmediately(targetPos);
    }
  }

  private syncCombatBlockedToServer(): void {
    const effectiveBlocked =
      this.externalModalBlocked ||
      this.activeStationModal !== null ||
      this.activeStationTerminal !== null;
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

    const mecaLoadout =
      !this.stationLayoutActive
        ? this.latestSessionSnapshot.playerMecaLoadoutsBySession[player.sessionId]
        : undefined;
    if (mecaLoadout && mecaLoadout.active && mecaLoadout.chassisId) {
      const preset = reconstructPresetFromNetworkLoadout(mecaLoadout);
      if (preset) {
        const profile = resolveMecaCombatProfile({
          evolution: evo,
          preset,
          gameMode: 'SURVIVAL_COOP',
          temporal: { speedMultiplier: speedMult },
        });
        if (profile.mecaActive) {
          return {
            movement: {
              maxSpeed: Math.round(profile.effectiveMaxSpeed),
              acceleration: Math.round(profile.movement.acceleration),
              drag: profile.movement.drag,
              hullTurnLerp: profile.movement.hullTurnLerp,
            },
            aimTurnLerp: PLAYER_BASE_CONFIG.aimTurnLerp,
            hullRadius: profile.geometry.collisionRadiusPx,
            worldWidth: this.worldWidth,
            worldHeight: this.worldHeight,
          };
        }
      }
    }

    return {
      movement: {
        maxSpeed: evo.movement.maxSpeed * speedMult,
        acceleration: evo.movement.acceleration * speedMult,
        drag: evo.movement.drag,
        hullTurnLerp: evo.movement.hullTurnLerp,
      },
      aimTurnLerp: PLAYER_BASE_CONFIG.aimTurnLerp,
      hullRadius: evo.hull.radius,
      worldWidth: this.worldWidth,
      worldHeight: this.worldHeight,
    };
  }

  private collectOpenStationDoorIds(): Set<string> {
    const pilotPositions = this.pilotPositionsBuf;
    pilotPositions.length = 0;
    this.actors.forEach((actor) => {
      if (!actor.connected || actor.isDefeated || actor.controlMode !== 'PILOT') {
        return;
      }
      if (actor.isLocal && this.localPredicted) {
        pilotPositions.push({
          x: this.localPredicted.x,
          y: this.localPredicted.y,
        });
      } else {
        pilotPositions.push(actor.pilotEntity.getPosition());
      }
    });
    const groundEnemies = this.latestSessionSnapshot.groundEnemies;
    for (let i = 0; i < groundEnemies.length; i += 1) {
      const enemy = groundEnemies[i];
      if (enemy.hp > 0) {
        pilotPositions.push({ x: enemy.x, y: enemy.y });
      }
    }
    const sys = this.latestSessionSnapshot.stationSystems;
    const campaign = this.latestSessionSnapshot.campaign;
    const lockedIds: string[] = [...sys.lockedDoorIds];
    if (campaign.active && !campaign.hangarDoorUnlocked) {
      for (const hangarDoorId of CAMPAIGN_HANGAR_DOOR_IDS) {
        if (!lockedIds.includes(hangarDoorId)) {
          lockedIds.push(hangarDoorId);
        }
      }
    }
    const forcedOpenIds: string[] = [...sys.forcedOpenDoorIds];
    if (campaign.active && campaign.accessPoints.length > 0) {
      for (const ap of campaign.accessPoints) {
        if (ap.kind === 'SECURITY_DOOR' && ap.state === 'BROKEN') {
          const spec = CAMPAIGN_ACCESS_POINTS.find((c) => c.id === ap.id);
          if (spec?.doorId && !forcedOpenIds.includes(spec.doorId)) {
            forcedOpenIds.push(spec.doorId);
          }
        }
      }
    }
    return getAutoOpenedDoorIdsForPilots(
      pilotPositions,
      undefined,
      forcedOpenIds,
      lockedIds
    );
  }

  private getOpenCampaignBreachPassages(): readonly AxisAlignedRect[] | undefined {
    const campaign = this.latestSessionSnapshot.campaign;
    if (!campaign.active || campaign.accessPoints.length === 0) {
      return undefined;
    }
    let rects: AxisAlignedRect[] | undefined;
    for (let i = 0; i < campaign.accessPoints.length; i += 1) {
      const ap = campaign.accessPoints[i];
      if (ap.state !== 'BROKEN' || ap.kind === 'SECURITY_DOOR') continue;
      const spec = CAMPAIGN_ACCESS_POINTS.find((c) => c.id === ap.id);
      if (spec?.hullOpeningRect) {
        if (!rects) rects = [];
        rects.push(spec.hullOpeningRect);
      }
    }
    return rects;
  }

  private updateLocalEmbarkPrompt(
    predicted: TankKinematicsState,
    actor: SyncedTankActor,
    isDefeated: boolean
  ): void {
    if (isDefeated) {
      this.localCanToggleEmbark = false;
      this.localEmbarkPromptText = null;
      return;
    }

    const bay = getHangarBayByIndex(actor.assignedBayIndex);
    if (actor.controlMode === 'SHIP') {
      const inRange = isShipInDisembarkRangeOfBay(
        predicted.x,
        predicted.y,
        actor.assignedBayIndex
      );
      if (!inRange) {
        this.localCanToggleEmbark = false;
        this.localEmbarkPromptText = null;
        return;
      }
      const speed = Math.hypot(predicted.vx, predicted.vy);
      if (speed <= MAX_DISEMBARK_SPEED_PX_PER_SEC) {
        this.localCanToggleEmbark = true;
        this.localEmbarkPromptText = `Desembarcar en ${bay.code} [F]`;
      } else {
        this.localCanToggleEmbark = false;
        this.localEmbarkPromptText = `Frena para desembarcar en ${bay.code}`;
      }
      return;
    }

    const nearBay = isPilotNearAssignedBay(
      predicted.x,
      predicted.y,
      actor.assignedBayIndex
    );
    this.localCanToggleEmbark = nearBay;
    this.localEmbarkPromptText = nearBay
      ? `Abordar nave en ${bay.code} [F]`
      : null;
  }

  private buildOnlineSolidCollisionContext(
    openDoorIds: ReadonlySet<string>
  ): OnlineSolidCollisionContext {
    const campaign = this.latestSessionSnapshot.campaign;
    return {
      worldWidth: this.worldWidth,
      worldHeight: this.worldHeight,
      stationLayoutActive: this.stationLayoutActive,
      hangarShieldLocked: Boolean(
        !campaign.hangarKeyGranted || !campaign.hangarDoorUnlocked
      ),
      openDoorIds,
      openBreachPassages: this.getOpenCampaignBreachPassages(),
      spaceBlocks: this.collectLiveSpaceBlockObstacles(),
    };
  }

  private stepLocalPrediction(
    state: TankKinematicsState,
    input: { readonly moveX: number; readonly moveY: number; readonly aimAngle: number },
    dtMs: number,
    physicsParams: TankPhysicsWorldParams,
    mode: PlayerControlMode,
    openDoorIds: ReadonlySet<string>,
    actor?: SyncedTankActor,
    kineticBurst: OnlineKineticBurstSnapshot | null = null
  ): TankKinematicsState {
    const ctx = this.buildOnlineSolidCollisionContext(openDoorIds);
    return stepOnlinePredictedKinematics(
      state,
      input,
      dtMs,
      physicsParams,
      mode,
      ctx,
      kineticBurst,
      actor
        ? {
            pilotIncapacitated: actor.pilotIncapacitated,
            pilotDodgeRemainingMs: actor.pilotDodgeRemainingMs,
            pilotIsBlocking: actor.pilotIsBlocking,
            pilotAttackCooldownRemainingMs: actor.pilotAttackCooldownRemainingMs,
          }
        : undefined
    );
  }

  private collectLiveSpaceBlockObstacles(): readonly SpaceBlockObstacle[] {
    const buf = this.solidSpaceBlocksBuf;
    buf.length = 0;
    this.polygonActors.forEach((poly) => {
      if (poly.hp <= 0) return;
      buf.push({
        id: poly.id,
        x: poly.serverX,
        y: poly.serverY,
        radius: poly.entity.getRadius(),
      });
    });
    this.meteoriteActors.forEach((meteor) => {
      if (meteor.hp <= 0) return;
      buf.push({
        id: meteor.id,
        x: meteor.serverX,
        y: meteor.serverY,
        radius: meteor.radius,
      });
    });
    return buf;
  }

  private handleServerEmbarkResult(result: EmbarkResultPayload): void {
    const now = this.currentFrameTimeMs;
    const bay = getHangarBayByIndex(result.assignedBayIndex);
    const defaultMessage = result.accepted
      ? result.controlMode === 'PILOT'
        ? `Desembarcaste en ${bay.code}`
        : `Nave operativa desde ${bay.code}`
      : 'No es posible cambiar de modo aquí.';
    this.lastEmbarkFeedback = {
      accepted: result.accepted,
      message: result.message ?? defaultMessage,
      expiresAtMs: now + 2800,
    };
    if (result.accepted) {
      const fxX =
        result.controlMode === 'PILOT' ? bay.pilotSpawnX : bay.shipX;
      const fxY =
        result.controlMode === 'PILOT' ? bay.pilotSpawnY : bay.shipY;
      this.vfxSystem?.spawnShockwave(
        fxX,
        fxY,
        result.controlMode === 'PILOT' ? 54 : 84,
        result.controlMode === 'PILOT' ? 0x22d3ee : 0x34d399,
        360,
        now
      );
      this.vfxSystem?.spawnFloatingLabel(
        fxX,
        fxY - 34,
        result.controlMode === 'PILOT' ? 'PILOTO A PIE' : 'NAVE OPERATIVA',
        result.controlMode === 'PILOT' ? '#67e8f9' : '#6ee7b7',
        '12px',
        26,
        900,
        now
      );
    }
    this.emitTelemetry(now);
  }

  private updateNearbyAegisTerminalState(
    pos: Vector2D,
    controlMode: PlayerControlMode,
    isDefeated: boolean
  ): void {
    let closest: StationTerminalSpec | null = null;
    let closestDist = Infinity;

    if (!isDefeated) {
      for (const spec of STATION_TERMINAL_LIST) {
        if (
          isEntityInStationTerminalRange(pos.x, pos.y, spec.id, controlMode)
        ) {
          const dist = Math.hypot(pos.x - spec.x, pos.y - spec.y);
          if (dist < closestDist) {
            closest = spec;
            closestDist = dist;
          }
        }
      }
    }

    this.nearbyStationTerminal = closest ? closest.id : null;
    this.nearbyStationTerminalName = closest ? closest.displayName : null;

    if (
      this.activeStationTerminal !== null &&
      (isDefeated || this.nearbyStationTerminal !== this.activeStationTerminal)
    ) {
      this.activeStationTerminal = null;
      this.syncCombatBlockedToServer();
    }
  }

  private computeNearbyInvasionInteractionPrompt(
    pos: Vector2D,
    controlMode: PlayerControlMode,
    isDefeated: boolean
  ): string | null {
    if (isDefeated || controlMode !== 'PILOT') return null;
    const inv = this.latestSessionSnapshot.invasion;
    for (const dev of inv.sabotageDevices) {
      if (dev.active && Math.hypot(pos.x - dev.x, pos.y - dev.y) <= 135) {
        return `[F] Desactivar ${dev.label}`;
      }
    }
    for (const dmg of inv.damagedSystems) {
      if (
        dmg.integrityPct < 100 &&
        Math.hypot(pos.x - dmg.x, pos.y - dmg.y) <= 130
      ) {
        return `[F] Reparar ${dmg.label}`;
      }
    }
    for (const br of inv.breaches) {
      if (
        br.status === 'OPEN' &&
        Math.hypot(pos.x - br.x, pos.y - br.y) <= 145
      ) {
        return `[F] Sellar ${br.label}`;
      }
    }
    const campaign = this.latestSessionSnapshot.campaign;
    if (campaign.active && campaign.accessPoints.length > 0) {
      for (const ap of campaign.accessPoints) {
        if (Math.hypot(pos.x - ap.x, pos.y - ap.y) <= 140) {
          if (ap.state === 'DAMAGED' || ap.state === 'BROKEN') {
            return `[F] Reparar ${ap.name} (${ap.integrityPct}%)`;
          }
          if (ap.state === 'REPAIRING') {
            return `Reparando ${ap.name} (${ap.repairProgressPct}%)`;
          }
          if (ap.upgradeLevel < ap.maxUpgradeLevel) {
            return `[F] Mejorar ${ap.name} (${ap.upgradeModulesCost}M/${ap.upgradePartsCost}P)`;
          }
        }
      }
    }
    return null;
  }

  private tryExecuteNearbyInvasionInteraction(
    pos: Vector2D,
    controlMode: PlayerControlMode
  ): boolean {
    if (controlMode !== 'PILOT') return false;
    const inv = this.latestSessionSnapshot.invasion;
    for (const dev of inv.sabotageDevices) {
      if (dev.active && Math.hypot(pos.x - dev.x, pos.y - dev.y) <= 135) {
        onlineRoomService.sendInvasionAction({
          action: 'DISARM_DEVICE',
          deviceId: dev.id,
        });
        return true;
      }
    }
    for (const dmg of inv.damagedSystems) {
      if (
        dmg.integrityPct < 100 &&
        Math.hypot(pos.x - dmg.x, pos.y - dmg.y) <= 130
      ) {
        onlineRoomService.sendInvasionAction({
          action: 'REPAIR_SYSTEM',
          targetId: dmg.id,
          useResources: true,
        });
        return true;
      }
    }
    for (const br of inv.breaches) {
      if (
        br.status === 'OPEN' &&
        Math.hypot(pos.x - br.x, pos.y - br.y) <= 145
      ) {
        onlineRoomService.sendInvasionAction({
          action: 'REPAIR_BREACH',
          breachId: br.id,
          useResources: true,
        });
        return true;
      }
    }
    const campaign = this.latestSessionSnapshot.campaign;
    if (campaign.active && campaign.accessPoints.length > 0) {
      for (const ap of campaign.accessPoints) {
        if (Math.hypot(pos.x - ap.x, pos.y - ap.y) <= 140) {
          if (ap.state === 'DAMAGED' || ap.state === 'BROKEN') {
            onlineRoomService.sendCampaignAction({
              action: 'REPAIR_ACCESS_POINT',
              accessPointId: ap.id,
            });
            return true;
          }
          if (
            ap.state !== 'REPAIRING' &&
            ap.upgradeLevel < ap.maxUpgradeLevel
          ) {
            onlineRoomService.sendCampaignAction({
              action: 'UPGRADE_ACCESS_POINT',
              accessPointId: ap.id,
            });
            return true;
          }
        }
      }
    }
    return false;
  }

  private updateNearbyStationState(pos: Vector2D, isDefeated: boolean): void {
    const specs: SafeZoneStationPlacementSpec[] = [
      SAFE_ZONE_STATIONS_CONFIG.REPAIR_STATION,
      SAFE_ZONE_STATIONS_CONFIG.SKILL_MACHINE,
      SAFE_ZONE_STATIONS_CONFIG.INVENTORY_STATION,
      SAFE_ZONE_STATIONS_CONFIG.MECA_CONSTRUCTOR,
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
    } else if (payload.scope === 'ABILITY' && !payload.accepted && payload.message) {
      const localId = this.latestSessionSnapshot.localSessionId;
      const localActor = localId ? this.actors.get(localId) : undefined;
      if (localActor) {
        const pos = localActor.entity.getPosition();
        this.vfxSystem?.spawnFloatingLabel(
          pos.x,
          pos.y - 44,
          payload.message,
          '#fbbf24',
          '11px',
          22,
          1200,
          now
        );
      }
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

      case 'SAFE_ZONE_INTERCEPTED':
      case 'STATION_HULL_INTERCEPTED': {
        const interceptColor =
          event.kind === 'STATION_HULL_INTERCEPTED' ? 0x38bdf8 : 0x34d399;
        this.vfxSystem?.spawnProjectileImpact(
          event.x,
          event.y,
          event.radiusPx ?? 10,
          interceptColor,
          now
        );
        this.vfxSystem?.spawnShockwave(
          event.x,
          event.y,
          36,
          interceptColor,
          240,
          now
        );
        return;
      }

      case 'PLAYER_DISEMBARKED': {
        this.vfxSystem?.spawnShockwave(event.x, event.y, 48, 0x22d3ee, 320, now);
        return;
      }

      case 'PLAYER_EMBARKED': {
        this.vfxSystem?.spawnShockwave(event.x, event.y, 76, 0x34d399, 360, now);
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
        const isHeavyShip = HEAVY_SPACE_ENEMY_ARCHETYPES.has(archetypeId);
        if (isLocal) {
          triggerMobileImpactFeedback(this, {
            shakeDurationMs: isHeavyShip ? 180 : 130,
            shakeIntensity: isHeavyShip ? 0.0095 : 0.0068,
            vibratePattern: isHeavyShip ? [32, 18, 28] : 24,
          });
        } else {
          const dist = Math.hypot(
            event.x - listenerPos.x,
            event.y - listenerPos.y
          );
          if (dist < 560) {
            triggerMobileImpactFeedback(this, {
              shakeDurationMs: isHeavyShip ? 115 : 85,
              shakeIntensity: isHeavyShip ? 0.0052 : 0.0036,
              vibratePattern: isHeavyShip ? 16 : 10,
              minIntervalMs: 110,
            });
          }
        }
        return;
      }

      case 'DOUBLE_KILL': {
        this.vfxSystem?.spawnShockwave(event.x, event.y, 120, 0xfde047, 460, now);
        if (isLocal) {
          triggerMobileImpactFeedback(this, {
            shakeDurationMs: 210,
            shakeIntensity: 0.011,
            vibratePattern: [35, 20, 45],
            minIntervalMs: 0,
          });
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
        if (isLocal && event.abilityKind === 'KINETIC_IMPULSE') {
          const angle =
            typeof event.angleRad === 'number' && Number.isFinite(event.angleRad)
              ? event.angleRad
              : this.localPredicted?.hullRotation ?? 0;
          const burstSpec = EVOLUTION_DEFINITIONS.find(
            (def) => def.id === INITIAL_EVOLUTION_ID
          )?.specialAbilities[0];
          const dirX = Math.cos(angle);
          const dirY = Math.sin(angle);
          const burstSpeed = burstSpec?.impulseSpeedPxPerSec ?? 620;
          this.localKineticBurstDirX = dirX;
          this.localKineticBurstDirY = dirY;
          this.localKineticBurstSpeedPxPerSec = burstSpeed;
          this.localKineticBurstUntilMs =
            this.currentFrameTimeMs + (burstSpec?.impulseBurstMs ?? 280);
          if (this.localPredicted) {
            this.localPredicted = {
              ...this.localPredicted,
              vx: dirX * burstSpeed,
              vy: dirY * burstSpeed,
            };
          }
          this.hasNewServerStateForReconcile = true;
        }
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

      case 'MECA_TURRET_BEAM': {
        if (
          typeof event.targetX === 'number' &&
          typeof event.targetY === 'number'
        ) {
          this.mecaSubsystemRenderer?.pushTurretBeam({
            fromX: event.x,
            fromY: event.y,
            toX: event.targetX,
            toY: event.targetY,
            colorHex: event.colorHex,
            nowMs: now,
          });
        }
        return;
      }

      case 'MECA_ELECTRIC_ARC': {
        if (Array.isArray(event.arcPointsFlat) && event.arcPointsFlat.length >= 4) {
          this.mecaSubsystemRenderer?.pushElectricArc({
            pointsFlat: event.arcPointsFlat,
            colorHex: event.colorHex,
            nowMs: now,
          });
        }
        return;
      }

      case 'MECA_MISSILE_IMPACT': {
        this.mecaSubsystemRenderer?.pushMissileImpact({
          x: event.x,
          y: event.y,
          colorHex: event.colorHex,
          nowMs: now,
        });
        return;
      }

      case 'MECA_LOADOUT_UPDATED': {
        this.vfxSystem?.spawnShockwave(
          event.x,
          event.y,
          96,
          event.mecaChassisId ? 0x22d3ee : 0x94a3b8,
          420,
          now
        );
        if (isLocal) {
          this.vfxSystem?.spawnFloatingLabel(
            event.x,
            event.y - 44,
            event.mecaChassisId ? 'MECA EQUIPADO' : 'MODO CLÁSICO',
            event.mecaChassisId ? '#67e8f9' : '#cbd5e1',
            '13px',
            30,
            950,
            now
          );
        }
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
        const damagedActor = this.actors.get(event.sessionId);
        if (damagedActor && damagedActor.controlMode === 'SHIP') {
          damagedActor.entity.triggerDamageImpactVisual(now);
        }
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
        const distToBlast = Math.hypot(
          event.x - listenerPos.x,
          event.y - listenerPos.y
        );
        if (isLocal || distToBlast < 680) {
          triggerMobileImpactFeedback(this, {
            shakeDurationMs: isLocal ? 230 : 150,
            shakeIntensity: isLocal ? 0.011 : 0.0072,
            vibratePattern: isLocal ? [45, 22, 55] : 26,
            minIntervalMs: 0,
          });
        }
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

      case 'PILOT_SHOT_FIRED': {
        const angle = event.angleRad ?? 0;
        const muzzleX = event.x + Math.cos(angle) * 20;
        const muzzleY = event.y + Math.sin(angle) * 20;
        this.vfxSystem?.spawnMuzzleFlash(
          muzzleX,
          muzzleY,
          angle,
          eventColor,
          now
        );
        return;
      }

      case 'SHIP_MELEE_SLASH': {
        this.vfxSystem?.spawnShipMeleeSlash(
          event.x,
          event.y,
          event.angleRad ?? 0,
          event.radiusPx ?? SHIP_MELEE_CONFIG.rangePx,
          isLocal ? playerCosmeticStore.getEquippedTrailColorNumber() : eventColor,
          now,
          SHIP_MELEE_CONFIG.arcHalfAngleRad
        );
        if (isLocal) {
          this.cameras?.main?.shake(90, 0.0035);
        }
        return;
      }

      case 'STUN_GRENADE_LAUNCHED': {
        this.vfxSystem?.spawnMuzzleFlash(
          event.x,
          event.y,
          event.angleRad ?? 0,
          0x38bdf8,
          now
        );
        return;
      }

      case 'STUN_GRENADE_DETONATED': {
        this.vfxSystem?.spawnTacticalStunBlast(
          event.x,
          event.y,
          event.radiusPx ?? TACTICAL_LAUNCHERS_CATALOG.STUN_GRENADE.blastRadiusPx,
          0x38bdf8,
          false,
          now
        );
        if (isLocal) {
          this.cameras?.main?.shake(120, 0.0045);
        }
        return;
      }

      case 'STUN_MINE_DEPLOYED': {
        this.vfxSystem?.spawnShockwave(event.x, event.y, 44, 0xf59e0b, 220, now);
        return;
      }

      case 'STUN_MINE_DETONATED': {
        this.vfxSystem?.spawnTacticalStunBlast(
          event.x,
          event.y,
          event.radiusPx ?? TACTICAL_LAUNCHERS_CATALOG.STUN_MINE.blastRadiusPx,
          0xf59e0b,
          true,
          now
        );
        if (isLocal) {
          this.cameras?.main?.shake(140, 0.005);
        }
        return;
      }

      case 'ENEMY_STUNNED': {
        this.vfxSystem?.spawnShockwave(event.x, event.y, 42, 0x38bdf8, 220, now);
        if (isLocal && event.stunDurationMs && event.stunDurationMs > 0) {
          this.vfxSystem?.spawnFloatingLabel(
            event.x,
            event.y - 34,
            `⚡ ATURDIDO ${(event.stunDurationMs / 1000).toFixed(1)}s`,
            '#7dd3fc',
            '11px',
            22,
            720,
            now
          );
        }
        return;
      }

      case 'PILOT_MELEE_SWING': {
        if (event.isHeavyFinisher) {
          this.vfxSystem?.spawnPilotComboFinisher(
            event.x,
            event.y,
            event.angleRad ?? 0,
            event.radiusPx ?? 64,
            0xfde047,
            isLocal,
            now
          );
          if (isLocal) {
            this.cameras?.main?.shake(110, 0.004);
          }
        } else {
          playPunchSwooshVfx(
            this,
            event.x + Math.cos(event.angleRad ?? 0) * 18,
            event.y + Math.sin(event.angleRad ?? 0) * 18,
            event.angleRad ?? 0,
            { scale: 1.35, depth: 36 }
          );
          this.vfxSystem?.spawnShockwave(
            event.x + Math.cos(event.angleRad ?? 0) * 18,
            event.y + Math.sin(event.angleRad ?? 0) * 18,
            event.radiusPx ?? 48,
            eventColor,
            220,
            now
          );
          if (isLocal && event.label && event.label.includes('PESADO')) {
            this.vfxSystem?.spawnFloatingLabel(
              event.x,
              event.y - 34,
              event.label,
              event.colorHex ?? '#38bdf8',
              '11px',
              22,
              650,
              now
            );
          }
        }
        return;
      }

      case 'PILOT_ATTACK_UNARMED': {
        if (event.isHeavyFinisher) {
          this.vfxSystem?.spawnPilotComboFinisher(
            event.x,
            event.y,
            event.angleRad ?? 0,
            event.radiusPx ?? 52,
            0xfde047,
            isLocal,
            now
          );
          if (isLocal) {
            this.cameras?.main?.shake(105, 0.0038);
          }
        } else {
          playPunchSwooshVfx(
            this,
            event.x + Math.cos(event.angleRad ?? 0) * 16,
            event.y + Math.sin(event.angleRad ?? 0) * 16,
            event.angleRad ?? 0,
            { scale: 1.25, depth: 36 }
          );
          this.vfxSystem?.spawnShockwave(
            event.x + Math.cos(event.angleRad ?? 0) * 14,
            event.y + Math.sin(event.angleRad ?? 0) * 14,
            event.radiusPx ?? 36,
            eventColor,
            190,
            now
          );
          if (
            isLocal &&
            event.label &&
            (event.label.includes('Patada') || event.label.includes('Pesado'))
          ) {
            this.vfxSystem?.spawnFloatingLabel(
              event.x,
              event.y - 32,
              event.label,
              event.colorHex ?? '#7dd3fc',
              '11px',
              20,
              620,
              now
            );
          }
        }
        return;
      }

      case 'METEORITE_DESTROYED': {
        const mColor = event.meteoriteColor === 'GREY' ? 'GREY' : 'BROWN';
        this.vfxSystem?.spawnMeteoriteDestruction(
          event.x,
          event.y,
          event.radiusPx ?? 26,
          mColor,
          event.label ?? '+1 Pzs.',
          isLocal,
          now
        );
        if (isLocal) {
          this.cameras?.main?.shake(95, 0.0032);
        }
        return;
      }

      case 'PILOT_DODGE': {
        this.vfxSystem?.spawnShockwave(
          event.x,
          event.y,
          36,
          0x22d3ee,
          210,
          now
        );
        return;
      }

      case 'PILOT_BLOCK_HIT': {
        this.vfxSystem?.spawnShieldAbsorb(
          event.x,
          event.y,
          event.amount ?? 0,
          false,
          isLocal,
          now
        );
        return;
      }

      case 'PILOT_PARRY_SUCCESS': {
        if (isLocal) {
          this.perfectParryBannerUntilMs =
            now + PARRY_DEFAULT_CONFIG.perfectBannerDurationMs;
        }
        this.vfxSystem?.spawnPerfectParry(
          event.x,
          event.y,
          event.radiusPx ?? 64,
          isLocal,
          now
        );
        return;
      }

      case 'PILOT_PARRY_FAIL': {
        this.vfxSystem?.spawnFailedParry(
          event.x,
          event.y,
          event.radiusPx ?? 38,
          now
        );
        return;
      }

      case 'PILOT_INCAPACITATED': {
        this.vfxSystem?.spawnShockwave(
          event.x,
          event.y,
          68,
          0xef4444,
          440,
          now
        );
        if (isLocal) {
          this.vfxSystem?.spawnFloatingLabel(
            event.x,
            event.y - 40,
            'PILOTO INCAPACITADO · REANIMANDO',
            '#fb7185',
            '12px',
            26,
            1200,
            now
          );
        }
        return;
      }

      case 'PILOT_RECOVERED': {
        this.vfxSystem?.spawnShockwave(
          event.x,
          event.y,
          64,
          0x34d399,
          380,
          now
        );
        if (isLocal) {
          this.vfxSystem?.spawnFloatingLabel(
            event.x,
            event.y - 38,
            event.label ?? 'PILOTO ESTABILIZADO',
            '#34d399',
            '12px',
            24,
            950,
            now
          );
        }
        return;
      }

      case 'TRAINING_TARGET_HIT': {
        this.vfxSystem?.spawnProjectileImpact(
          event.x,
          event.y,
          event.radiusPx ?? 14,
          eventColor,
          now
        );
        if ((event.amount ?? 0) > 0) {
          this.vfxSystem?.spawnFloatingLabel(
            event.x,
            event.y - 28,
            `-${event.amount} [PRUEBA]`,
            event.colorHex ?? '#fbbf24',
            '11px',
            22,
            680,
            now
          );
        }
        return;
      }

      case 'GROUND_ENEMY_ATTACK_TELEGRAPH': {
        this.vfxSystem?.spawnShockwave(
          event.x,
          event.y,
          Math.min(54, Math.max(24, (event.radiusPx ?? 48) * 0.45)),
          eventColor,
          240,
          now
        );
        return;
      }

      case 'GROUND_ENEMY_SHOT_FIRED': {
        const groundActor = event.enemyId
          ? this.groundEnemyActors.get(event.enemyId)
          : undefined;
        groundActor?.triggerFireVisual();
        const muzzle = groundActor?.getMuzzleWorldPosition();
        this.vfxSystem?.spawnMuzzleFlash(
          muzzle ? muzzle.x : event.x,
          muzzle ? muzzle.y : event.y,
          muzzle ? muzzle.angleRad : event.angleRad ?? 0,
          eventColor,
          now
        );
        return;
      }

      case 'GROUND_ENEMY_MELEE_SWING': {
        const groundActor = event.enemyId
          ? this.groundEnemyActors.get(event.enemyId)
          : undefined;
        groundActor?.triggerSwingVisual();
        const angle = event.angleRad ?? 0;
        const reach = Math.min(72, Math.max(36, (event.radiusPx ?? 64) * 0.72));
        this.vfxSystem?.spawnShockwave(
          event.x + Math.cos(angle) * 20,
          event.y + Math.sin(angle) * 20,
          reach,
          eventColor,
          230,
          now
        );
        return;
      }

      case 'GROUND_ENEMY_HIT': {
        const groundActor = event.enemyId
          ? this.groundEnemyActors.get(event.enemyId)
          : undefined;
        groundActor?.triggerHitFlashVisual(event.angleRad);
        this.vfxSystem?.spawnProjectileImpact(
          event.x,
          event.y,
          10,
          eventColor,
          now
        );
        if ((event.amount ?? 0) > 0 && isLocal) {
          this.vfxSystem?.spawnFloatingLabel(
            event.x,
            event.y - 26,
            `-${event.amount}`,
            event.colorHex ?? '#fde68a',
            '11px',
            22,
            620,
            now
          );
        }
        return;
      }

      case 'GROUND_ENEMY_DEFEATED': {
        const groundActor = event.enemyId
          ? this.groundEnemyActors.get(event.enemyId)
          : undefined;
        const spec = groundActor?.getClassSpec();
        groundActor?.startDeathAnimation();
        const blastRadius =
          spec && (spec.id === 'HEAVY' || spec.id === 'DEMOLITION') ? 54 : 38;
        this.vfxSystem?.spawnGeometricExplosion(
          event.x,
          event.y,
          blastRadius,
          eventColor,
          spec
            ? cssHexToColorNumber(spec.accentColorHex, 0xfda4af)
            : 0xfda4af,
          now
        );
        if (isLocal) {
          triggerMobileImpactFeedback(this, {
            shakeDurationMs: 120,
            shakeIntensity: 0.0062,
            vibratePattern: 20,
          });
        }
        if (isLocal && (event.amount ?? 0) > 0) {
          this.vfxSystem?.spawnFloatingLabel(
            event.x,
            event.y - 34,
            `+${event.amount} XP`,
            '#fde68a',
            '11px',
            26,
            820,
            now
          );
        }
        return;
      }

      case 'GROUND_ENEMY_STUNNED': {
        this.vfxSystem?.spawnShockwave(
          event.x,
          event.y,
          44,
          0xfbbf24,
          300,
          now
        );
        this.vfxSystem?.spawnFloatingLabel(
          event.x,
          event.y - 30,
          'ATURDIDO',
          '#fbbf24',
          '10px',
          20,
          700,
          now
        );
        return;
      }

      case 'GROUND_ENEMY_BARRIER_DEPLOYED': {
        this.vfxSystem?.spawnShockwave(
          event.x,
          event.y,
          Math.max(46, (event.radiusPx ?? 72) * 0.75),
          0x2dd4bf,
          340,
          now
        );
        return;
      }

      case 'GROUND_ENEMY_BUFF_APPLIED': {
        this.vfxSystem?.spawnShockwave(
          event.x,
          event.y,
          42,
          0x2dd4bf,
          320,
          now
        );
        return;
      }

      case 'INVASION_BREACH_WARNING': {
        this.vfxSystem?.spawnShockwave(
          event.x,
          event.y,
          event.radiusPx ?? 110,
          0xf59e0b,
          560,
          now
        );
        this.vfxSystem?.spawnFloatingLabel(
          event.x,
          event.y - 42,
          event.label ?? '⚠ BRECHA INMINENTE',
          '#fde047',
          '13px',
          26,
          1400,
          now
        );
        return;
      }

      case 'INVASION_BREACH_OPENED': {
        this.vfxSystem?.spawnGeometricExplosion(
          event.x,
          event.y,
          event.radiusPx ?? 125,
          0xef4444,
          0xf97316,
          now
        );
        this.vfxSystem?.spawnFloatingLabel(
          event.x,
          event.y - 46,
          event.label ?? '¡BRECHA ABIERTA!',
          '#fda4af',
          '14px',
          30,
          1500,
          now
        );
        return;
      }

      case 'DEMOLITION_CHARGE_BLAST': {
        this.vfxSystem?.spawnGeometricExplosion(
          event.x,
          event.y,
          event.radiusPx ?? 145,
          0xf97316,
          0xfef08a,
          now
        );
        this.vfxSystem?.spawnFloatingLabel(
          event.x,
          event.y - 44,
          event.label ?? '¡CARGA DE DEMOLICIÓN!',
          '#fdba74',
          '13px',
          28,
          1200,
          now
        );
        return;
      }

      case 'INVASION_SABOTAGE_STARTED':
      case 'SABOTEUR_TERMINAL_HIT':
      case 'INVASION_FACILITY_DAMAGED': {
        this.vfxSystem?.spawnShockwave(
          event.x,
          event.y,
          event.radiusPx ?? 90,
          0xfacc15,
          440,
          now
        );
        if (event.label) {
          this.vfxSystem?.spawnFloatingLabel(
            event.x,
            event.y - 36,
            event.label,
            event.colorHex ?? '#fde047',
            '12px',
            24,
            1200,
            now
          );
        }
        return;
      }

      case 'INVASION_SABOTAGE_RESOLVED':
      case 'INVASION_FACILITY_REPAIRED':
      case 'INVASION_OBJECTIVE_COMPLETED':
      case 'INVASION_REWARD_GRANTED': {
        this.vfxSystem?.spawnShockwave(
          event.x,
          event.y,
          event.radiusPx ?? 95,
          0x34d399,
          460,
          now
        );
        if (event.label) {
          this.vfxSystem?.spawnFloatingLabel(
            event.x,
            event.y - 40,
            event.label,
            event.colorHex ?? '#6ee7b7',
            '13px',
            26,
            1250,
            now
          );
        }
        return;
      }

      case 'INVASION_PHASE_CHANGED': {
        if (event.label) {
          this.vfxSystem?.spawnFloatingLabel(
            listenerPos.x,
            listenerPos.y - 54,
            event.label,
            event.colorHex ?? '#f87171',
            '13px',
            22,
            1350,
            now
          );
        }
        return;
      }

      case 'CAMPAIGN_KEY_OBTAINED': {
        this.vfxSystem?.spawnShockwave(
          event.x,
          event.y,
          120,
          0xfbbf24,
          560,
          now
        );
        this.vfxSystem?.spawnFloatingLabel(
          event.x,
          event.y - 46,
          event.label ?? 'Llave de acceso al hangar obtenida',
          event.colorHex ?? '#fbbf24',
          '13px',
          28,
          1500,
          now
        );
        return;
      }

      case 'CAMPAIGN_DOOR_UNLOCKED': {
        this.vfxSystem?.spawnShockwave(
          event.x,
          event.y,
          110,
          0x34d399,
          520,
          now
        );
        if (event.label) {
          this.vfxSystem?.spawnFloatingLabel(
            event.x,
            event.y - 40,
            event.label,
            event.colorHex ?? '#34d399',
            '13px',
            26,
            1300,
            now
          );
        }
        return;
      }

      case 'CAMPAIGN_PHASE_COMPLETED': {
        this.vfxSystem?.spawnShockwave(
          listenerPos.x,
          listenerPos.y,
          160,
          0x10b981,
          680,
          now
        );
        return;
      }

      case 'CAMPAIGN_ACCESS_UNDER_ATTACK':
      case 'CAMPAIGN_ACCESS_BROKEN': {
        this.vfxSystem?.spawnShockwave(
          event.x,
          event.y,
          event.kind === 'CAMPAIGN_ACCESS_BROKEN' ? 120 : 84,
          event.kind === 'CAMPAIGN_ACCESS_BROKEN' ? 0xef4444 : 0xf97316,
          460,
          now
        );
        if (event.label) {
          this.vfxSystem?.spawnFloatingLabel(
            event.x,
            event.y - 40,
            event.label,
            event.colorHex ?? '#fb7185',
            '12px',
            24,
            1250,
            now
          );
        }
        return;
      }

      case 'CAMPAIGN_ACCESS_REPAIRED':
      case 'CAMPAIGN_ACCESS_UPGRADED': {
        this.vfxSystem?.spawnShockwave(
          event.x,
          event.y,
          96,
          event.kind === 'CAMPAIGN_ACCESS_UPGRADED' ? 0x22d3ee : 0x34d399,
          440,
          now
        );
        if (event.label) {
          this.vfxSystem?.spawnFloatingLabel(
            event.x,
            event.y - 38,
            event.label,
            event.colorHex ?? '#67e8f9',
            '12px',
            24,
            1200,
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
    frameDtMs: number,
    openDoorIds: ReadonlySet<string>,
    currentFrameInput: {
      readonly moveX: number;
      readonly moveY: number;
      readonly aimAngle: number;
    },
    currentFrameKineticBurst: OnlineKineticBurstSnapshot | null
  ): void {
    if (!this.localPredicted) return;

    if (!this.hasNewServerStateForReconcile && !this.reconcileBlendingActive) {
      return;
    }

    const hadNewServerState = this.hasNewServerStateForReconcile;
    this.hasNewServerStateForReconcile = false;

    const ctx = this.buildOnlineSolidCollisionContext(openDoorIds);
    const result = reconcileOnlinePredictionState({
      currentPredicted: this.localPredicted,
      serverState: {
        x: localActor.serverX,
        y: localActor.serverY,
        vx: localActor.serverVx,
        vy: localActor.serverVy,
        hullRotation: localActor.serverHullRotation,
        aimAngle: localActor.serverAimAngle,
        lastProcessedSeq: localActor.serverLastProcessedSeq,
        controlMode: localActor.controlMode,
      },
      pendingInputs: this.pendingInputs,
      hasNewServerState: hadNewServerState,
      cachedAuthoritativeTarget: this.cachedAuthoritativeTarget,
      currentFrameInput,
      currentFrameKineticBurst,
      frameDtMs,
      physicsParams,
      ctx,
      pilotFlags: {
        pilotIncapacitated: localActor.pilotIncapacitated,
        pilotDodgeRemainingMs: localActor.pilotDodgeRemainingMs,
        pilotIsBlocking: localActor.pilotIsBlocking,
        pilotAttackCooldownRemainingMs: localActor.pilotAttackCooldownRemainingMs,
      },
    });

    this.localPredicted = result.predicted;
    this.cachedAuthoritativeTarget = result.cachedAuthoritativeTarget;
    this.reconcileBlendingActive = result.blendingActive;
  }

  private applyWorldModeFromSnapshot(snapshot: OnlineSessionSnapshot): void {
    const nextW = snapshot.worldWidth || ARENA_CONFIG.worldWidth;
    const nextH = snapshot.worldHeight || ARENA_CONFIG.worldHeight;
    const nextStationActive = Boolean(snapshot.stationLayoutActive);

    if (nextW !== this.worldWidth || nextH !== this.worldHeight) {
      this.worldWidth = nextW;
      this.worldHeight = nextH;
      this.mapBuilder?.resizeWorld(nextW, nextH);
      this.cameraSystem?.setWorldBounds(nextW, nextH);
    }

    if (nextStationActive !== this.stationLayoutActive) {
      this.stationLayoutActive = nextStationActive;
      if (nextStationActive) {
        this.safeZoneSystem?.destroy();
        this.safeZoneSystem = undefined;
        this.stationsGraphics?.clear();
        for (const label of this.stationLabels) {
          label.setVisible(false);
        }
        if (!this.spaceStationRenderer) {
          this.spaceStationRenderer = new SpaceStationRenderer(this);
        }
      } else {
        this.spaceStationRenderer?.destroy();
        this.spaceStationRenderer = undefined;
        if (!this.safeZoneSystem) {
          this.safeZoneSystem = new SafeZoneSystem(this, SAFE_ZONE_CONFIG);
        }
        if (this.stationLabels.length === 0) {
          this.createSafeZoneStationLabels();
        } else {
          for (const label of this.stationLabels) {
            label.setVisible(true);
          }
        }
      }
    }
  }

  private syncWorldFromSnapshot(snapshot: OnlineSessionSnapshot): void {
    if (!this.sceneReady || this.isCleanedUp) {
      return;
    }

    this.applyWorldModeFromSnapshot(snapshot);
    this.syncPlayersFromSnapshot(snapshot);
    this.syncPolygonsFromSnapshot(snapshot.polygons);
    this.syncMeteoritesFromSnapshot(snapshot.meteorites);
    this.syncEnemiesFromSnapshot(snapshot.enemies);
    this.syncGroundEnemiesFromSnapshot(snapshot.groundEnemies);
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
          this.lastAppliedControlModeZoom = player.controlMode;
          if (!this.hasCenteredCameraOnce && this.cameraSystem) {
            this.cameraSystem.centerOnPositionImmediately({
              x: player.x,
              y: player.y,
            });
            this.hasCenteredCameraOnce = true;
          }
        }
      } else {
        const prevMode = existing.controlMode;
        if (
          isLocal &&
          (existing.serverX !== player.x ||
            existing.serverY !== player.y ||
            existing.serverVx !== player.vx ||
            existing.serverVy !== player.vy ||
            existing.serverLastProcessedSeq !== player.lastProcessedSeq ||
            prevMode !== player.controlMode)
        ) {
          this.hasNewServerStateForReconcile = true;
        }
        existing.serverX = player.x;
        existing.serverY = player.y;
        existing.serverVx = player.vx;
        existing.serverVy = player.vy;
        existing.serverHullRotation = player.hullRotation;
        existing.serverAimAngle = player.aimAngle;
        existing.serverLastProcessedSeq = player.lastProcessedSeq;
        existing.currentHp = player.currentHp;
        existing.maxHp = player.maxHp;
        existing.initialProtectionRemainingMs = player.initialProtectionRemainingMs;
        existing.controlMode = player.controlMode;
        existing.assignedBayIndex = player.assignedBayIndex;
        existing.isShipDocked = player.isShipDocked;
        existing.shipCurrentHp = player.shipCurrentHp;
        existing.shipMaxHp = player.shipMaxHp;
        existing.entity.setHullDamageRatio(
          player.shipMaxHp > 0 ? player.shipCurrentHp / player.shipMaxHp : 1
        );
        existing.pilotCurrentHp = player.pilotCurrentHp;
        existing.pilotMaxHp = player.pilotMaxHp;
        existing.shipX = player.shipX;
        existing.shipY = player.shipY;
        existing.shipRotation = player.shipRotation;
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
        existing.equippedWeaponId = player.equippedWeaponId;
        existing.equippedMeleeId = player.equippedMeleeId;
        existing.activePilotWeaponSlot = player.activePilotWeaponSlot;
        existing.pilotAnimState = player.pilotAnimState;
        existing.pilotActiveAttackId = player.pilotActiveAttackId;
        existing.pilotComboStep = player.pilotComboStep;
        existing.pilotIsBlocking = player.pilotIsBlocking;
        existing.pilotIncapacitated = player.pilotIncapacitated;
        existing.pilotRecoveryRemainingMs = player.pilotRecoveryRemainingMs;
        existing.pilotDodgeRemainingMs = player.pilotDodgeRemainingMs;
        existing.pilotAttackCooldownRemainingMs =
          player.pilotAttackCooldownRemainingMs;

        existing.pilotEntity.setCombatVisualState({
          animState: player.pilotAnimState,
          activeSlot: player.activePilotWeaponSlot,
          equippedWeaponId: player.equippedWeaponId,
          equippedMeleeId: player.equippedMeleeId,
          activeAttackId: player.pilotActiveAttackId,
          comboStep: player.pilotComboStep,
          isBlocking: player.pilotIsBlocking,
          isIncapacitated: player.pilotIncapacitated,
          recoveryRemainingMs: player.pilotRecoveryRemainingMs,
        });

        // Transición autoritativa SHIP <-> PILOT
        if (prevMode !== player.controlMode) {
          if (player.controlMode === 'PILOT') {
            existing.pilotEntity.setPosition(player.x, player.y);
            existing.pilotEntity.setAimAngle(player.aimAngle);
            existing.pilotEntity.setVisible(true);
            existing.entity.setPosition(player.shipX, player.shipY);
            existing.entity.setHullRotation(player.shipRotation);
            existing.entity.setAimAngle(player.shipRotation);
          } else {
            existing.pilotEntity.setVisible(false);
            existing.entity.setPosition(player.x, player.y);
            existing.entity.setHullRotation(player.hullRotation);
            existing.entity.setAimAngle(player.aimAngle);
          }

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
            this.aimSystem?.clearVisuals();
            if (this.lastAppliedControlModeZoom !== player.controlMode) {
              this.lastAppliedControlModeZoom = player.controlMode;
              this.cameraSystem?.setZoom(
                player.controlMode === 'PILOT'
                  ? 1.06
                  : this.cameraSystem.getDefaultZoom()
              );
            }
          }
          this.refreshActorLabel(existing);
        }

        if (player.currentEvolutionId !== existing.appliedEvolutionId) {
          existing.appliedEvolutionId = player.currentEvolutionId;
          const evoDef = getEvolutionDefOrBase(player.currentEvolutionId);
          existing.entity.applyEvolutionVisuals(
            existing.isLocal
              ? { ...evoDef, hull: applySkinPaletteToHullSpec(evoDef.hull) }
              : evoDef,
            now
          );
        }

        if (player.damageSeq !== existing.lastDamageSeq) {
          existing.lastDamageSeq = player.damageSeq;
          if (player.controlMode === 'PILOT') {
            existing.pilotEntity.triggerDamageFlash();
          } else {
            existing.entity.triggerDamageImpactVisual(now);
          }
        }

        if (player.isDefeated !== existing.isDefeated) {
          existing.isDefeated = player.isDefeated;
          existing.entity.setDefeatedVisualState(player.isDefeated);
          existing.pilotEntity.setDefeated(player.isDefeated);
          if (!player.isDefeated) {
            if (player.controlMode === 'PILOT') {
              existing.pilotEntity.setPosition(player.x, player.y);
              existing.pilotEntity.setAimAngle(player.aimAngle);
              existing.pilotEntity.setVisible(true);
              existing.entity.setPosition(player.shipX, player.shipY);
              existing.entity.setHullRotation(player.shipRotation);
              existing.entity.setAimAngle(player.shipRotation);
            } else {
              existing.pilotEntity.setVisible(false);
              existing.entity.setPosition(player.x, player.y);
              existing.entity.setHullRotation(player.hullRotation);
              existing.entity.setAimAngle(player.aimAngle);
            }
          }
          if (isLocal && player.isDefeated) {
            this.inputController?.resetTouchControls();
            this.mobileTargetLock.clear();
            this.activeLockedTarget = null;
          }
          if (isLocal && !player.isDefeated) {
            // Reaparición cooperativa: resincronizar posición, actor, controles táctiles y cámara de inmediato
            this.inputController?.resetTouchControls();
            this.localPredicted = {
              x: player.x,
              y: player.y,
              vx: 0,
              vy: 0,
              hullRotation: player.hullRotation,
              aimAngle: player.aimAngle,
            };
            this.pendingInputs.length = 0;
            this.cameraSystem?.centerOnPositionImmediately({
              x: player.x,
              y: player.y,
            });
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

      const syncedActor = this.actors.get(player.sessionId);
      if (syncedActor) {
        this.syncActorMecaVisuals(
          syncedActor,
          player,
          snapshot.playerMecaLoadoutsBySession[player.sessionId]
        );
      }
    }

    this.actors.forEach((actor, sessionId) => {
      if (!activeIds.has(sessionId)) {
        this.destroyActor(actor);
        this.actors.delete(sessionId);
      }
    });
  }

  /**
   * MECA UNION Fase 6 — Reconstruye determinísticamente la geometría modular visual
   * de cualquier jugador (local o remoto) a partir del estado compacto sincronizado por servidor.
   */
  private syncActorMecaVisuals(
    actor: SyncedTankActor,
    player: OnlinePlayerSnapshot,
    loadout: OnlinePlayerMecaLoadoutSnapshot | undefined
  ): void {
    actor.mecaAuxShieldCurrent = loadout?.active ? loadout.auxShieldCurrent : 0;
    actor.mecaAuxShieldMax = loadout?.active ? loadout.auxShieldMax : 0;

    const nextSig = loadout?.active
      ? `1|${loadout.revision}|${loadout.chassisId}|${loadout.slotsCsv}|${player.currentEvolutionId}`
      : `0|${player.currentEvolutionId}`;
    if (nextSig === actor.mecaLoadoutSignature) {
      return;
    }
    actor.mecaLoadoutSignature = nextSig;

    const evoDef = getEvolutionDefOrBase(player.currentEvolutionId);
    const colorPreset =
      ONLINE_PLAYER_COLOR_PRESETS[
        actor.colorIndex % ONLINE_PLAYER_COLOR_PRESETS.length
      ] ?? ONLINE_PLAYER_COLOR_PRESETS[0];
    const isBase = evoDef.id === INITIAL_EVOLUTION_ID;
    const baseHullSpec: GeometricHullSpec = isBase
      ? {
          ...evoDef.hull,
          primaryColor: colorPreset.primaryColor,
          strokeColor: colorPreset.strokeColor,
          coreColor: colorPreset.coreColor,
          barrelStrokeColor: colorPreset.strokeColor,
          barrelMuzzleColor: colorPreset.strokeColor,
        }
      : { ...evoDef.hull };
    const finalHullSpec = actor.isLocal
      ? applySkinPaletteToHullSpec(baseHullSpec)
      : baseHullSpec;

    if (!this.stationLayoutActive && loadout && loadout.active && loadout.chassisId) {
      const preset = reconstructPresetFromNetworkLoadout(loadout);
      if (preset) {
        const profile = resolveMecaCombatProfile({
          evolution: evoDef,
          preset,
          gameMode: 'SURVIVAL_COOP',
        });
        if (profile.mecaActive) {
          const plan = buildMecaRenderPlan(profile, {
            evolution: {
              ...evoDef,
              hull: finalHullSpec,
            },
          });
          actor.mecaPlan = plan;
          actor.entity.setMecaVisualRenderPlan(plan, {
            hull: finalHullSpec,
            mounts: evoDef.weaponLoadout.mounts,
          });
          return;
        }
      }
    }

    actor.mecaPlan = null;
    actor.entity.setMecaVisualRenderPlan(null, {
      hull: finalHullSpec,
      mounts: evoDef.weaponLoadout.mounts,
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
        if (existing.serverX !== poly.x || existing.serverY !== poly.y) {
          this.hasNewServerStateForReconcile = true;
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

  private syncMeteoritesFromSnapshot(
    meteorites: readonly OnlineMeteoriteSnapshot[]
  ): void {
    const activeIds = new Set<string>();
    const now = this.currentFrameTimeMs;

    for (const meteor of meteorites) {
      activeIds.add(meteor.id);
      const existing = this.meteoriteActors.get(meteor.id);
      if (!existing) {
        const texKey = getMeteoriteTextureKey(meteor.variantKey);
        const tierStats =
          METEORITE_TIER_STATS[meteor.tier] ?? METEORITE_TIER_STATS.MED;
        const sprite = this.add.image(meteor.x, meteor.y, texKey);
        sprite.setDepth(14);
        sprite.setScale(tierStats.displayScale);
        sprite.setRotation(meteor.rotation);
        this.meteoriteActors.set(meteor.id, {
          id: meteor.id,
          sprite,
          color: meteor.color,
          radius: meteor.radius,
          serverX: meteor.x,
          serverY: meteor.y,
          serverRotation: meteor.rotation,
          hp: meteor.hp,
          maxHp: meteor.maxHp,
          hitFlashUntilMs: 0,
        });
      } else {
        if (meteor.hp < existing.hp && meteor.hp > 0) {
          existing.sprite.setTint(0xf8fafc).setTintMode(Phaser.TintModes.FILL);
          existing.hitFlashUntilMs = now + 75;
        }
        existing.serverX = meteor.x;
        existing.serverY = meteor.y;
        existing.serverRotation = meteor.rotation;
        existing.hp = meteor.hp;
        existing.maxHp = meteor.maxHp;
      }
    }

    this.meteoriteActors.forEach((actor, id) => {
      if (!activeIds.has(id)) {
        actor.sprite.destroy();
        this.meteoriteActors.delete(id);
      }
    });
  }

  private syncEnemiesFromSnapshot(
    enemies: readonly OnlineEnemySnapshot[]
  ): void {
    const activeIds = new Set<string>();

    for (const enemy of enemies) {
      if (enemy.id.startsWith('CAMP-DROPSHIP-')) {
        continue;
      }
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
          stunRemainingMs: enemy.stunRemainingMs,
          stunTotalMs: enemy.stunTotalMs,
          slowRemainingMs: enemy.slowRemainingMs,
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
        existing.stunRemainingMs = enemy.stunRemainingMs;
        existing.stunTotalMs = enemy.stunTotalMs;
        existing.slowRemainingMs = enemy.slowRemainingMs;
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

  private syncGroundEnemiesFromSnapshot(
    groundEnemies: readonly OnlineGroundEnemySnapshot[]
  ): void {
    const activeIds = new Set<string>();

    for (const enemy of groundEnemies) {
      activeIds.add(enemy.id);
      this.dyingGroundEnemyIds.delete(enemy.id);
      const geStun = enemy.stunRemainingMs ?? 0;
      const geTotal = enemy.stunTotalMs ?? 0;
      const geSlow = enemy.slowRemainingMs ?? 0;
      if (geStun > 0 || geSlow > 0) {
        this.groundEnemyStunById.set(enemy.id, {
          stunRemainingMs: geStun,
          stunTotalMs: geTotal,
          slowRemainingMs: geSlow,
        });
      } else {
        this.groundEnemyStunById.delete(enemy.id);
      }
      const existing = this.groundEnemyActors.get(enemy.id);
      if (!existing) {
        if (enemy.hp <= 0 || enemy.animState === 'DEATH') {
          continue;
        }
        const entity = new GroundEnemyEntity(this, enemy);
        this.groundEnemyActors.set(enemy.id, entity);
      } else {
        existing.applySnapshot(enemy);
      }
    }

    this.groundEnemyActors.forEach((actor, id) => {
      if (!activeIds.has(id)) {
        this.groundEnemyStunById.delete(id);
        if (!actor.isInDeathAnimation()) {
          actor.startDeathAnimation();
        }
        this.dyingGroundEnemyIds.add(id);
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
      const isHostile =
        proj.faction === 'ENEMY' || proj.faction === 'GROUND_ENEMY';
      const fallbackColor = isHostile ? 0xf43f5e : 0x38bdf8;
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

  private stepAndRenderProjectiles(
    dtSec: number,
    hasCullView: boolean = false,
    cullLeft: number = -1e9,
    cullRight: number = 1e9,
    cullTop: number = -1e9,
    cullBottom: number = 1e9
  ): void {
    if (!this.projectilesGraphics) return;
    this.projectilesGraphics.clear();

    const p4 = this.projPoly4;
    const p6 = this.projPoly6;

    this.projectileActors.forEach((proj) => {
      proj.x += proj.vx * dtSec;
      proj.y += proj.vy * dtSec;

      if (
        hasCullView &&
        (proj.x + 90 < cullLeft ||
          proj.x - 90 > cullRight ||
          proj.y + 90 < cullTop ||
          proj.y - 90 > cullBottom)
      ) {
        return;
      }

      const angle = Math.atan2(proj.vy, proj.vx);
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const r = proj.radius;

      // 1. Estela direccional cónica de energía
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

      // 2. Halo exterior de contraste
      const isHostileProjectile =
        proj.faction === 'ENEMY' || proj.faction === 'GROUND_ENEMY';
      if (proj.isDevastator) {
        this.projectilesGraphics.fillStyle(0xf97316, 0.28);
        this.projectilesGraphics.fillCircle(proj.x, proj.y, r + 7);
        this.projectilesGraphics.lineStyle(2.4, 0xfef08a, 0.9);
        this.projectilesGraphics.strokeCircle(proj.x, proj.y, r + 2);
      } else if (proj.faction === 'GROUND_ENEMY') {
        this.projectilesGraphics.fillStyle(0x020617, 0.65);
        this.projectilesGraphics.fillCircle(proj.x, proj.y, r + 3.2);
        this.projectilesGraphics.fillStyle(proj.colorNum, 0.34);
        this.projectilesGraphics.fillCircle(proj.x, proj.y, r + 5.2);
      } else {
        this.projectilesGraphics.fillStyle(proj.colorNum, 0.22);
        this.projectilesGraphics.fillCircle(proj.x, proj.y, r + 3.5);
      }

      // 3. Geometría fiel al proyectil usando buffers reutilizables (0 asignaciones Vector2)
      const strokeCol = isHostileProjectile ? 0xffe4e6 : 0xe0f2fe;
      this.projectilesGraphics.fillStyle(proj.colorNum, 0.98);
      this.projectilesGraphics.lineStyle(
        isHostileProjectile ? 2 : 1.6,
        strokeCol,
        0.96
      );

      if (proj.shape === 'DIAMOND') {
        p4[0].set(proj.x + cos * (r * 1.45), proj.y + sin * (r * 1.45));
        p4[1].set(proj.x - sin * (r * 0.85), proj.y + cos * (r * 0.85));
        p4[2].set(proj.x - cos * (r * 1.2), proj.y - sin * (r * 1.2));
        p4[3].set(proj.x + sin * (r * 0.85), proj.y - cos * (r * 0.85));
        this.projectilesGraphics.fillPoints(p4, true);
        this.projectilesGraphics.strokePoints(p4, true);
      } else if (proj.shape === 'HEXAGON') {
        for (let i = 0; i < 6; i++) {
          const a = angle + (i * Math.PI) / 3;
          p6[i].set(
            proj.x + Math.cos(a) * (r * 1.15),
            proj.y + Math.sin(a) * (r * 1.15)
          );
        }
        this.projectilesGraphics.fillPoints(p6, true);
        this.projectilesGraphics.strokePoints(p6, true);
      } else if (proj.shape === 'BOLT') {
        p4[0].set(proj.x + cos * (r * 1.75), proj.y + sin * (r * 1.75));
        p4[1].set(
          proj.x + cos * (r * 0.2) - sin * (r * 0.58),
          proj.y + sin * (r * 0.2) + cos * (r * 0.58)
        );
        p4[2].set(proj.x - cos * (r * 1.5), proj.y - sin * (r * 1.5));
        p4[3].set(
          proj.x + cos * (r * 0.2) + sin * (r * 0.58),
          proj.y + sin * (r * 0.2) - cos * (r * 0.58)
        );
        this.projectilesGraphics.fillPoints(p4, true);
        this.projectilesGraphics.strokePoints(p4, true);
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

  private renderWorldHealthBarsAndEffects(
    hasCullView: boolean = false,
    cullLeft: number = -1e9,
    cullRight: number = 1e9,
    cullTop: number = -1e9,
    cullBottom: number = 1e9
  ): void {
    if (!this.worldEffectsGraphics) return;
    this.worldEffectsGraphics.clear();

    // 1. Barras de vida de polígonos dañados (solo visibles en cámara)
    this.polygonActors.forEach((poly) => {
      if (poly.hp >= poly.maxHp || poly.maxHp <= 0) return;
      const pos = poly.entity.getPosition();
      if (
        hasCullView &&
        (pos.x + 80 < cullLeft ||
          pos.x - 80 > cullRight ||
          pos.y + 80 < cullTop ||
          pos.y - 80 > cullBottom)
      ) {
        return;
      }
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

    // 1B. Barras de vida de meteoritos dañados en el espacio exterior
    this.meteoriteActors.forEach((meteor) => {
      if (meteor.hp >= meteor.maxHp || meteor.maxHp <= 0 || !meteor.sprite.visible) {
        return;
      }
      const mx = meteor.sprite.x;
      const my = meteor.sprite.y;
      if (
        hasCullView &&
        (mx + 90 < cullLeft ||
          mx - 90 > cullRight ||
          my + 90 < cullTop ||
          my - 90 > cullBottom)
      ) {
        return;
      }
      const ratio = Math.max(0, Math.min(1, meteor.hp / meteor.maxHp));
      const w = Math.max(28, meteor.radius * 1.55);
      const h = 5;
      const x = mx - w / 2;
      const y = my + meteor.radius + 10;
      this.worldEffectsGraphics.fillStyle(0x020617, 0.85);
      this.worldEffectsGraphics.fillRect(x - 1, y - 1, w + 2, h + 2);
      this.worldEffectsGraphics.fillStyle(
        meteor.color === 'GREY' ? 0x38bdf8 : 0xf59e0b,
        0.96
      );
      this.worldEffectsGraphics.fillRect(x, y, w * ratio, h);
    });

    // 2. Barras de vida y estado de aturdimiento de enemigos espaciales (solo visibles en cámara)
    const stunPulse = 0.55 + 0.45 * Math.sin(this.currentFrameTimeMs * 0.018);
    this.enemyActors.forEach((enemy) => {
      const pos = enemy.entity.getPosition();
      if (
        hasCullView &&
        (pos.x + 110 < cullLeft ||
          pos.x - 110 > cullRight ||
          pos.y + 110 < cullTop ||
          pos.y - 110 > cullBottom)
      ) {
        return;
      }
      const radius = enemy.entity.getRadius();
      if (enemy.hp < enemy.maxHp && enemy.maxHp > 0) {
        const ratio = Math.max(0, Math.min(1, enemy.hp / enemy.maxHp));
        const w = Math.max(38, radius * 1.75);
        const h = 6;
        const x = pos.x - w / 2;
        const y = pos.y + radius + 12;
        this.worldEffectsGraphics.fillStyle(0x020617, 0.86);
        this.worldEffectsGraphics.fillRect(x - 1, y - 1, w + 2, h + 2);
        this.worldEffectsGraphics.fillStyle(0xf43f5e, 0.96);
        this.worldEffectsGraphics.fillRect(x, y, w * ratio, h);
      }

      if (enemy.stunRemainingMs > 0) {
        const stunRatio =
          enemy.stunTotalMs > 0
            ? Math.max(0, Math.min(1, enemy.stunRemainingMs / enemy.stunTotalMs))
            : 1;
        this.worldEffectsGraphics.lineStyle(2.4, 0x38bdf8, 0.72 * stunPulse + 0.25);
        this.worldEffectsGraphics.strokeCircle(pos.x, pos.y, radius + 9 + stunPulse * 2.5);
        const sw = Math.max(34, radius * 1.6);
        const sx = pos.x - sw / 2;
        const sy = pos.y - radius - 16;
        this.worldEffectsGraphics.fillStyle(0x020617, 0.88);
        this.worldEffectsGraphics.fillRect(sx - 1, sy - 1, sw + 2, 5);
        this.worldEffectsGraphics.fillStyle(0x38bdf8, 0.96);
        this.worldEffectsGraphics.fillRect(sx, sy, sw * stunRatio, 3);
      } else if (enemy.slowRemainingMs > 0) {
        this.worldEffectsGraphics.lineStyle(1.8, 0x7dd3fc, 0.5);
        this.worldEffectsGraphics.strokeCircle(pos.x, pos.y, radius + 6);
      }
    });

    // 2b. Indicadores de aturdimiento/ralentización sobre enemigos terrestres
    this.groundEnemyStunById.forEach((stunInfo, id) => {
      const groundActor = this.groundEnemyActors.get(id);
      if (!groundActor || !groundActor.isCurrentlyRendered()) return;
      const pos = groundActor.getPosition();
      if (
        hasCullView &&
        (pos.x + 80 < cullLeft ||
          pos.x - 80 > cullRight ||
          pos.y + 80 < cullTop ||
          pos.y - 80 > cullBottom)
      ) {
        return;
      }
      if (stunInfo.stunRemainingMs > 0) {
        const stunRatio =
          stunInfo.stunTotalMs > 0
            ? Math.max(0, Math.min(1, stunInfo.stunRemainingMs / stunInfo.stunTotalMs))
            : 1;
        this.worldEffectsGraphics.lineStyle(2.2, 0x38bdf8, 0.7 * stunPulse + 0.25);
        this.worldEffectsGraphics.strokeCircle(pos.x, pos.y, 20 + stunPulse * 2);
        const sw = 32;
        const sx = pos.x - sw / 2;
        const sy = pos.y - 34;
        this.worldEffectsGraphics.fillStyle(0x020617, 0.88);
        this.worldEffectsGraphics.fillRect(sx - 1, sy - 1, sw + 2, 5);
        this.worldEffectsGraphics.fillStyle(0x38bdf8, 0.96);
        this.worldEffectsGraphics.fillRect(sx, sy, sw * stunRatio, 3);
      } else if (stunInfo.slowRemainingMs > 0) {
        this.worldEffectsGraphics.lineStyle(1.6, 0x7dd3fc, 0.45);
        this.worldEffectsGraphics.strokeCircle(pos.x, pos.y, 17);
      }
    });

    // 2c. Dispositivos tácticos activos (Granadas aturdidoras y Minas aturdidoras)
    const deployables = this.latestSessionSnapshot.tacticalDeployables;
    for (let i = 0; i < deployables.length; i += 1) {
      const dep = deployables[i];
      if (
        hasCullView &&
        (dep.x + dep.triggerRadiusPx + 60 < cullLeft ||
          dep.x - dep.triggerRadiusPx - 60 > cullRight ||
          dep.y + dep.triggerRadiusPx + 60 < cullTop ||
          dep.y - dep.triggerRadiusPx - 60 > cullBottom)
      ) {
        continue;
      }

      if (dep.kind === 'STUN_GRENADE') {
        const grenadeR = 9;
        this.worldEffectsGraphics.fillStyle(0x38bdf8, 0.25 + 0.2 * stunPulse);
        this.worldEffectsGraphics.fillCircle(dep.x, dep.y, grenadeR + 7);
        this.worldEffectsGraphics.fillStyle(0x0284c7, 0.95);
        this.worldEffectsGraphics.lineStyle(2.2, 0xe0f2fe, 0.98);
        this.worldEffectsGraphics.fillCircle(dep.x, dep.y, grenadeR);
        this.worldEffectsGraphics.strokeCircle(dep.x, dep.y, grenadeR);
        this.worldEffectsGraphics.fillStyle(0xffffff, 0.95);
        this.worldEffectsGraphics.fillCircle(dep.x, dep.y, Math.max(2.5, grenadeR * 0.4));
      } else {
        // STUN_MINE
        const accentColor = dep.armed ? 0xf59e0b : 0x38bdf8;
        if (dep.armed && dep.triggerRadiusPx > 0) {
          this.worldEffectsGraphics.lineStyle(1.4, accentColor, 0.22 + 0.16 * stunPulse);
          this.worldEffectsGraphics.strokeCircle(dep.x, dep.y, dep.triggerRadiusPx);
        }
        const mineR = 13;
        const rotOffset = dep.armed ? this.currentFrameTimeMs * 0.0012 : 0;
        this.worldEffectsGraphics.fillStyle(0x0f172a, 0.94);
        this.worldEffectsGraphics.lineStyle(2.4, accentColor, 0.95);
        this.worldEffectsGraphics.beginPath();
        for (let v = 0; v < 6; v += 1) {
          const a = (v * Math.PI) / 3 + rotOffset;
          const px = dep.x + Math.cos(a) * mineR;
          const py = dep.y + Math.sin(a) * mineR;
          if (v === 0) this.worldEffectsGraphics.moveTo(px, py);
          else this.worldEffectsGraphics.lineTo(px, py);
        }
        this.worldEffectsGraphics.closePath();
        this.worldEffectsGraphics.fillPath();
        this.worldEffectsGraphics.strokePath();

        this.worldEffectsGraphics.fillStyle(
          dep.armed ? 0xfef08a : 0x7dd3fc,
          0.55 + 0.45 * stunPulse
        );
        this.worldEffectsGraphics.fillCircle(dep.x, dep.y, dep.armed ? 5.2 : 3.5);
      }
    }

    // 3. Barras de vida sobre aliados remotos cuando tienen daño
    this.actors.forEach((actor) => {
      if (actor.isLocal || actor.isDefeated || actor.maxHp <= 0) return;
      if (actor.currentHp >= actor.maxHp) return;
      const pos = actor.entity.getPosition();
      if (
        hasCullView &&
        (pos.x + 80 < cullLeft ||
          pos.x - 80 > cullRight ||
          pos.y + 80 < cullTop ||
          pos.y - 80 > cullBottom)
      ) {
        return;
      }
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

  private getUnlockedPilotSlots(
    playerSnap: OnlinePlayerSnapshot
  ): PilotActiveWeaponSlot[] {
    const slots: PilotActiveWeaponSlot[] = [];
    if (
      playerSnap.equippedWeaponId &&
      playerSnap.unlockedPilotEquipmentIds.includes(playerSnap.equippedWeaponId)
    ) {
      slots.push('SLOT_1');
    }
    if (
      playerSnap.equippedMeleeId &&
      playerSnap.unlockedPilotEquipmentIds.includes(playerSnap.equippedMeleeId)
    ) {
      slots.push('SLOT_2');
    }
    slots.push('UNARMED');
    return slots;
  }

  private recordPilotWeaponSwitchToast(
    playerSnap: OnlinePlayerSnapshot,
    slot: PilotActiveWeaponSlot,
    nowMs: number
  ): void {
    const weaponName =
      slot === 'SLOT_1' && playerSnap.equippedWeaponId
        ? getPilotEquipmentItemById(playerSnap.equippedWeaponId)?.name ??
          'Arma de Fuego'
        : slot === 'SLOT_2' && playerSnap.equippedMeleeId
          ? getPilotEquipmentItemById(playerSnap.equippedMeleeId)?.name ??
            'Arma Cuerpo a Cuerpo'
          : 'Combate Desarmado';
    const iconKind: 'RANGED' | 'MELEE' | 'UNARMED' =
      slot === 'SLOT_1' ? 'RANGED' : slot === 'SLOT_2' ? 'MELEE' : 'UNARMED';
    this.lastPilotWeaponSwitchToast = {
      slot,
      weaponName,
      iconKind,
      timestampMs: nowMs,
      expiresAtMs: nowMs + 1650,
    };
  }

  private requestPilotSlotSwitch(
    playerSnap: OnlinePlayerSnapshot,
    targetSlot: PilotActiveWeaponSlot,
    nowMs: number
  ): void {
    const unlockedSlots = this.getUnlockedPilotSlots(playerSnap);
    if (!unlockedSlots.includes(targetSlot)) {
      return;
    }
    onlineRoomService.sendPilotCombatAction({
      action: 'SWITCH_SLOT',
      slot: targetSlot,
    });
    this.recordPilotWeaponSwitchToast(playerSnap, targetSlot, nowMs);
  }

  private cyclePilotWeaponSlotByWheel(
    playerSnap: OnlinePlayerSnapshot,
    delta: -1 | 0 | 1,
    nowMs: number
  ): void {
    if (delta === 0) return;
    const unlockedSlots = this.getUnlockedPilotSlots(playerSnap);
    if (unlockedSlots.length <= 1) return;
    const currentIndex = unlockedSlots.indexOf(playerSnap.activePilotWeaponSlot);
    const baseIndex = currentIndex >= 0 ? currentIndex : 0;
    const nextIndex =
      (baseIndex + delta + unlockedSlots.length) % unlockedSlots.length;
    const nextSlot = unlockedSlots[nextIndex];
    if (nextSlot && nextSlot !== playerSnap.activePilotWeaponSlot) {
      this.requestPilotSlotSwitch(playerSnap, nextSlot, nowMs);
    }
  }

  private createSafeZoneStationLabels(): void {
    const specs: SafeZoneStationPlacementSpec[] = [
      SAFE_ZONE_STATIONS_CONFIG.REPAIR_STATION,
      SAFE_ZONE_STATIONS_CONFIG.SKILL_MACHINE,
      SAFE_ZONE_STATIONS_CONFIG.INVENTORY_STATION,
      SAFE_ZONE_STATIONS_CONFIG.MECA_CONSTRUCTOR,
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
      SAFE_ZONE_STATIONS_CONFIG.MECA_CONSTRUCTOR,
    ];

    for (const spec of specs) {
      const isHighlighted = this.nearbyStation === spec.kind;
      const sides =
        spec.kind === 'REPAIR_STATION' || spec.kind === 'MECA_CONSTRUCTOR'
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

      // Base geométrica (sin asignaciones Vector2 por frame)
      this.stationsGraphics.fillStyle(spec.primaryColor, 0.92);
      this.stationsGraphics.lineStyle(2.5, spec.strokeColor, 0.95);
      this.stationsGraphics.beginPath();
      for (let i = 0; i < sides; i++) {
        const angle = (i * Math.PI * 2) / sides + Math.PI / sides;
        const px = spec.x + Math.cos(angle) * r;
        const py = spec.y + Math.sin(angle) * r;
        if (i === 0) this.stationsGraphics.moveTo(px, py);
        else this.stationsGraphics.lineTo(px, py);
      }
      this.stationsGraphics.closePath();
      this.stationsGraphics.fillPath();
      this.stationsGraphics.strokePath();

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
      } else if (spec.kind === 'MECA_CONSTRUCTOR') {
        const rot = currentTimeMs * 0.0008;
        for (let i = 0; i < 4; i++) {
          const a = rot + (i * Math.PI) / 2;
          this.stationsGraphics.lineBetween(
            spec.x + Math.cos(a) * 14,
            spec.y + Math.sin(a) * 14,
            spec.x + Math.cos(a) * 26,
            spec.y + Math.sin(a) * 26
          );
        }
        this.stationsGraphics.beginPath();
        for (let i = 0; i < 6; i++) {
          const a = (i * Math.PI) / 3 - rot * 0.6;
          const px = spec.x + Math.cos(a) * 11;
          const py = spec.y + Math.sin(a) * 11;
          if (i === 0) this.stationsGraphics.moveTo(px, py);
          else this.stationsGraphics.lineTo(px, py);
        }
        this.stationsGraphics.closePath();
        this.stationsGraphics.strokePath();
        this.stationsGraphics.fillStyle(spec.accentColor, 0.9);
        this.stationsGraphics.fillCircle(spec.x, spec.y, 3.5);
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

    const shipInitialX = player.isShipDocked ? player.shipX : player.x;
    const shipInitialY = player.isShipDocked ? player.shipY : player.y;
    const shipInitialRot = player.isShipDocked
      ? player.shipRotation
      : player.hullRotation;

    const finalHullSpec = isLocal
      ? applySkinPaletteToHullSpec(hullSpec)
      : hullSpec;
    const entity = new PlayerEntity(
      this,
      player.sessionId,
      { x: shipInitialX, y: shipInitialY },
      finalHullSpec,
      evoDef.weaponLoadout.mounts
    );
    entity.setHullRotation(shipInitialRot);
    entity.setAimAngle(player.isShipDocked ? shipInitialRot : player.aimAngle);
    entity.setDefeatedVisualState(player.isDefeated);
    entity.getContainer().setDepth(isLocal ? 22 : 20);

    const body = entity.getPhysicsBody();
    body.setEnable(false);

    const pilotEntity = new PilotEntity(this, {
      x: player.x,
      y: player.y,
      colorHex: preset.hex,
      isLocalPlayer: isLocal,
    });
    pilotEntity.setAimAngle(player.aimAngle);
    pilotEntity.setDefeated(player.isDefeated);
    pilotEntity.setVisible(
      this.stationLayoutActive && player.controlMode === 'PILOT'
    );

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
      pilotEntity,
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
      initialProtectionRemainingMs: player.initialProtectionRemainingMs,
      controlMode: player.controlMode,
      assignedBayIndex: player.assignedBayIndex,
      isShipDocked: player.isShipDocked,
      shipCurrentHp: player.shipCurrentHp,
      shipMaxHp: player.shipMaxHp,
      pilotCurrentHp: player.pilotCurrentHp,
      pilotMaxHp: player.pilotMaxHp,
      shipX: player.shipX,
      shipY: player.shipY,
      shipRotation: player.shipRotation,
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
      equippedWeaponId: player.equippedWeaponId,
      equippedMeleeId: player.equippedMeleeId,
      activePilotWeaponSlot: player.activePilotWeaponSlot,
      pilotAnimState: player.pilotAnimState,
      pilotActiveAttackId: player.pilotActiveAttackId,
      pilotComboStep: player.pilotComboStep,
      pilotIsBlocking: player.pilotIsBlocking,
      pilotIncapacitated: player.pilotIncapacitated,
      pilotRecoveryRemainingMs: player.pilotRecoveryRemainingMs,
      pilotDodgeRemainingMs: player.pilotDodgeRemainingMs,
      pilotAttackCooldownRemainingMs: player.pilotAttackCooldownRemainingMs,
      serverX: player.x,
      serverY: player.y,
      serverVx: player.vx,
      serverVy: player.vy,
      serverHullRotation: player.hullRotation,
      serverAimAngle: player.aimAngle,
      serverLastProcessedSeq: player.lastProcessedSeq,
      statusRingHasDrawn: false,
      mecaLoadoutSignature: '',
      mecaPlan: null,
      mecaAuxShieldCurrent: 0,
      mecaAuxShieldMax: 0,
    };

    actor.pilotEntity.setCombatVisualState({
      animState: player.pilotAnimState,
      activeSlot: player.activePilotWeaponSlot,
      equippedWeaponId: player.equippedWeaponId,
      equippedMeleeId: player.equippedMeleeId,
      activeAttackId: player.pilotActiveAttackId,
      comboStep: player.pilotComboStep,
      isBlocking: player.pilotIsBlocking,
      isIncapacitated: player.pilotIncapacitated,
      recoveryRemainingMs: player.pilotRecoveryRemainingMs,
    });

    this.refreshActorLabel(actor);
    this.updateActorDecorations(actor, this.currentFrameTimeMs);
    return actor;
  }

  private refreshActorLabel(actor: SyncedTankActor): void {
    const hostPrefix = actor.isHost ? '★ ' : '';
    const selfSuffix = actor.isLocal ? ' (Tú)' : '';
    const modeTag =
      this.stationLayoutActive && actor.controlMode === 'PILOT'
        ? ' · EVA'
        : ` · Nv.${actor.level}`;
    const offlineSuffix = actor.connected ? '' : ' [Desconectado]';
    actor.labelText.setText(
      `${hostPrefix}${actor.name}${selfSuffix}${modeTag}${offlineSuffix}`
    );
    actor.labelText.setAlpha(actor.connected ? 0.96 : 0.45);
    actor.entity.getContainer().setAlpha(actor.connected ? 1 : 0.4);
  }

  private updateActorDecorations(actor: SyncedTankActor, timeMs: number): void {
    const isPilot = this.stationLayoutActive && actor.controlMode === 'PILOT';
    const pos = isPilot
      ? actor.pilotEntity.getPosition()
      : actor.entity.getPosition();
    const hullR = isPilot ? PILOT_RADIUS_PX : actor.entity.getHullRadius();
    actor.labelText.setPosition(pos.x, pos.y - hullR - 14);

    if (isPilot) {
      if (actor.initialProtectionRemainingMs > 0) {
        const pulse = 0.65 + 0.35 * Math.sin(timeMs * 0.015);
        actor.statusRing.clear();
        actor.statusRing.fillStyle(0x38bdf8, 0.16 * pulse);
        actor.statusRing.fillCircle(pos.x, pos.y, PILOT_RADIUS_PX + 12);
        actor.statusRing.lineStyle(2.5, 0x38bdf8, 0.9 * pulse);
        actor.statusRing.strokeCircle(pos.x, pos.y, PILOT_RADIUS_PX + 12);
        actor.statusRing.lineStyle(1.5, 0xfbbf24, 0.85);
        actor.statusRing.strokeCircle(pos.x, pos.y, PILOT_RADIUS_PX + 7);
        actor.statusRingHasDrawn = true;
      } else if (!actor.connected) {
        actor.statusRing.clear();
        actor.statusRing.lineStyle(1.5, 0xf43f5e, 0.5);
        actor.statusRing.strokeCircle(pos.x, pos.y, PILOT_RADIUS_PX + 7);
        actor.statusRingHasDrawn = true;
      } else if (actor.statusRingHasDrawn) {
        actor.statusRing.clear();
        actor.statusRingHasDrawn = false;
      }
      return;
    }

    const preset =
      ONLINE_PLAYER_COLOR_PRESETS[
        actor.colorIndex % ONLINE_PLAYER_COLOR_PRESETS.length
      ] ?? ONLINE_PLAYER_COLOR_PRESETS[0];

    actor.statusRing.clear();
    actor.statusRingHasDrawn = true;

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

    // Protección inicial de 3 segundos (escudo invencible cian/dorado)
    if (actor.initialProtectionRemainingMs > 0) {
      const pulse = 0.65 + 0.35 * Math.sin(timeMs * 0.015);
      actor.statusRing.fillStyle(0x38bdf8, 0.14 * pulse);
      actor.statusRing.fillCircle(pos.x, pos.y, hullR + 18);
      actor.statusRing.lineStyle(3, 0x38bdf8, 0.92 * pulse);
      actor.statusRing.strokeCircle(pos.x, pos.y, hullR + 18);
      actor.statusRing.lineStyle(1.8, 0xfbbf24, 0.85);
      actor.statusRing.strokeCircle(pos.x, pos.y, hullR + 13);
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
      if (
        primaryAbility.kind === 'KINETIC_OVERDRIVE' ||
        primaryAbility.kind === 'KINETIC_IMPULSE'
      ) {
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
          'Este chasis no dispone de una habilidad especial equipada.',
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

    const resolvedStatus: PlayerAbilityState['status'] =
      player.abilityStatus === 'LOCKED' ? 'READY' : player.abilityStatus;

    const activeProgressPercent =
      spec.durationMs > 0
        ? Math.round((player.abilityActiveRemainingMs / spec.durationMs) * 100)
        : 0;
    const cooldownProgressPercent =
      resolvedStatus === 'READY'
        ? 100
        : spec.cooldownMs > 0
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
      status: resolvedStatus,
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
      mecaConstructorPosition: {
        x: SAFE_ZONE_STATIONS_CONFIG.MECA_CONSTRUCTOR.x,
        y: SAFE_ZONE_STATIONS_CONFIG.MECA_CONSTRUCTOR.y,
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
      ? this.stationLayoutActive && localActor.controlMode === 'PILOT'
        ? localActor.pilotEntity.getPosition()
        : localActor.entity.getPosition()
      : {
          x: this.stationLayoutActive
            ? CAMPAIGN_EXTERIOR_SHIP_SPAWN_POINTS[0].x
            : SAFE_ZONE_CONFIG.centerX,
          y: this.stationLayoutActive
            ? CAMPAIGN_EXTERIOR_SHIP_SPAWN_POINTS[0].y
            : SAFE_ZONE_CONFIG.centerY,
        };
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
      controlMode: 'SHIP',
      assignedBayIndex: 0,
      isShipDocked: false,
      shipCurrentHp: PLAYER_BASE_CONFIG.maxHealth,
      shipMaxHp: PLAYER_BASE_CONFIG.maxHealth,
      pilotCurrentHp: PILOT_BASE_MAX_HP,
      pilotMaxHp: PILOT_BASE_MAX_HP,
      shipX: localPos.x,
      shipY: localPos.y,
      shipRotation: 0,
      isDefeated: false,
      respawnRemainingMs: 0,
      initialProtectionRemainingMs: 0,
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
      abilityStatus: 'READY',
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
      calibrationProfileId: 'STANDARD',
      medkitsCount: 0,
      activeMedicalPodId: null,
      emergencyProtocolId: 'STANDARD_TRIAGE',
      unlockedPilotEquipmentIds: [
        'PULSE_CARBINE',
        'AEGIS_KINETIC_VEST',
        'TACTICAL_SCANNER',
      ],
      equippedWeaponId: 'PULSE_CARBINE',
      equippedShieldId: 'AEGIS_KINETIC_VEST',
      equippedUtilityId: 'TACTICAL_SCANNER',
      configuredAmmoType: 'STANDARD_CELL',
      configuredAmmoReserve: 120,
      activeLoadoutSlotId: 'ALPHA',
      savedLoadoutProfiles: {},
      availableLabSampleIds: ['SMP-POLY-SQUARE', 'SMP-POLY-TRIANGLE', 'SMP-ENM-SCOUT'],
      analyzedLabSampleIds: [],
      activeResearchId: null,
      activeResearchProgressPct: 0,
      completedResearchIds: [],
      activeIndividualMissionIds: [],
      individualMissionProgressById: {},
      claimedMissionRewardIds: [],
      equippedMeleeId: 'ENERGY_SWORD',
      activePilotWeaponSlot: 'SLOT_1',
      pilotMagAmmo: 24,
      pilotReloadRemainingMs: 0,
      pilotStamina: PILOT_MOVEMENT_COMBAT_CONFIG.maxStamina,
      pilotMaxStamina: PILOT_MOVEMENT_COMBAT_CONFIG.maxStamina,
      pilotAnimState: 'IDLE',
      pilotActiveAttackId: '',
      pilotComboStep: 0,
      pilotComboWindowRemainingMs: 0,
      pilotAttackCooldownRemainingMs: 0,
      pilotDodgeRemainingMs: 0,
      pilotDodgeCooldownRemainingMs: 0,
      pilotIsBlocking: false,
      pilotIncapacitated: false,
      pilotRecoveryRemainingMs: 0,
      shipMeleeCooldownRemainingMs: 0,
      stunGrenadeCharges: TACTICAL_LAUNCHERS_CATALOG.STUN_GRENADE.maxCharges,
      stunGrenadeMaxCharges: TACTICAL_LAUNCHERS_CATALOG.STUN_GRENADE.maxCharges,
      stunGrenadeRechargeRemainingMs: 0,
      stunMineCharges: TACTICAL_LAUNCHERS_CATALOG.STUN_MINE.maxCharges,
      stunMineMaxCharges: TACTICAL_LAUNCHERS_CATALOG.STUN_MINE.maxCharges,
      stunMineRechargeRemainingMs: 0,
      activeStunMinesCount: 0,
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
      const isPilot =
        this.stationLayoutActive && actor.controlMode === 'PILOT';
      const pos = isPilot
        ? actor.pilotEntity.getPosition()
        : actor.entity.getPosition();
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
        controlMode: actor.controlMode,
        assignedBayIndex: actor.assignedBayIndex,
        isShipDocked: actor.isShipDocked,
        shipX: Math.round(actor.shipX),
        shipY: Math.round(actor.shipY),
      });
    });

    const isInsideSafeZone = this.stationLayoutActive
      ? isPointInsideStationHull(localPos.x, localPos.y)
      : isPointInsideCircle(
          localPos.x,
          localPos.y,
          SAFE_ZONE_CONFIG.centerX,
          SAFE_ZONE_CONFIG.centerY,
          SAFE_ZONE_CONFIG.radiusPx
        );

    const safeZoneTelemetry = this.safeZoneSystem
      ? { ...this.safeZoneSystem.getState(), playerInside: isInsideSafeZone }
      : {
          centerX: snap.safeZoneCenterX || STATION_CENTER_X,
          centerY: snap.safeZoneCenterY || STATION_CENTER_Y,
          radiusPx: snap.safeZoneRadius || SAFE_ZONE_CONFIG.radiusPx,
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
    const effectiveMaxSpeed =
      this.stationLayoutActive && fallbackPlayer.controlMode === 'PILOT'
        ? PILOT_WALK_SPEED_PX_PER_SEC
        : Math.round(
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
      worldWidth: this.worldWidth,
      worldHeight: this.worldHeight,
      activeWeaponName:
        this.stationLayoutActive && fallbackPlayer.controlMode === 'PILOT'
          ? fallbackPlayer.activePilotWeaponSlot === 'SLOT_1' &&
            fallbackPlayer.equippedWeaponId
            ? getPilotEquipmentItemById(fallbackPlayer.equippedWeaponId)?.name ??
              'Carabina de Pulsos'
            : fallbackPlayer.activePilotWeaponSlot === 'SLOT_2' &&
                fallbackPlayer.equippedMeleeId
              ? getPilotEquipmentItemById(fallbackPlayer.equippedMeleeId)?.name ??
                'Espada de Energía'
              : 'Combate Desarmado EVA'
          : currentEvo.weaponLoadout.weaponName,
      weaponReady:
        this.stationLayoutActive && fallbackPlayer.controlMode === 'PILOT'
          ? !fallbackPlayer.pilotIncapacitated &&
            fallbackPlayer.pilotReloadRemainingMs <= 0
          : fallbackPlayer.controlMode === 'SHIP' &&
            weaponHeatState.canFirePrimary &&
            !isInsideSafeZone,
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
      shipCombat: {
        meleeCooldownRemainingMs: fallbackPlayer.shipMeleeCooldownRemainingMs,
        meleeCooldownTotalMs: SHIP_MELEE_CONFIG.cooldownMs,
        meleeReady: fallbackPlayer.shipMeleeCooldownRemainingMs <= 0,
        stunGrenadeCharges: fallbackPlayer.stunGrenadeCharges,
        stunGrenadeMaxCharges:
          fallbackPlayer.stunGrenadeMaxCharges ||
          TACTICAL_LAUNCHERS_CATALOG.STUN_GRENADE.maxCharges,
        stunGrenadeCooldownRemainingMs: 0,
        stunGrenadeRechargeRemainingMs:
          fallbackPlayer.stunGrenadeRechargeRemainingMs,
        stunGrenadeRechargeTotalMs:
          TACTICAL_LAUNCHERS_CATALOG.STUN_GRENADE.rechargeMs,
        stunMineCharges: fallbackPlayer.stunMineCharges,
        stunMineMaxCharges:
          fallbackPlayer.stunMineMaxCharges ||
          TACTICAL_LAUNCHERS_CATALOG.STUN_MINE.maxCharges,
        stunMineCooldownRemainingMs: 0,
        stunMineRechargeRemainingMs: fallbackPlayer.stunMineRechargeRemainingMs,
        stunMineRechargeTotalMs: TACTICAL_LAUNCHERS_CATALOG.STUN_MINE.rechargeMs,
        activeStunMinesCount: snap.tacticalDeployables.filter(
          (d) =>
            d.kind === 'STUN_MINE' && d.ownerSessionId === snap.localSessionId
        ).length,
        maxActiveStunMines: TACTICAL_LAUNCHERS_CATALOG.STUN_MINE.maxActivePerPlayer,
      } satisfies ShipCombatTelemetryState,
      runtimeSpecs: {
        hullShape: currentEvo.hull.shape,
        hullRadius:
          this.stationLayoutActive && fallbackPlayer.controlMode === 'PILOT'
            ? PILOT_RADIUS_PX
            : currentEvo.hull.radius,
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

    const assignedBay = getHangarBayByIndex(fallbackPlayer.assignedBayIndex);
    const currentSpaceId: StationSpaceId = this.stationLayoutActive
      ? resolveStationSpaceAtPosition(localPos.x, localPos.y)
      : 'EXTERIOR';
    const activeEmbarkFeedback =
      this.lastEmbarkFeedback && this.lastEmbarkFeedback.expiresAtMs > nowMs
        ? this.lastEmbarkFeedback
        : null;
    const activeWeaponSwitchToast =
      this.lastPilotWeaponSwitchToast &&
      this.lastPilotWeaponSwitchToast.expiresAtMs > nowMs
        ? {
            slot: this.lastPilotWeaponSwitchToast.slot,
            weaponName: this.lastPilotWeaponSwitchToast.weaponName,
            iconKind: this.lastPilotWeaponSwitchToast.iconKind,
            timestampMs: this.lastPilotWeaponSwitchToast.timestampMs,
          }
        : null;

    const extras: OnlineArenaExtraState = {
      roomCode: snap.roomCode,
      localSessionId: snap.localSessionId,
      localPlayerName: fallbackPlayer.name,
      isLocalHost: snap.isLocalHost,
      playerCount: snap.players.length,
      maxPlayers: snap.maxPlayers,
      respawnRemainingMs: fallbackPlayer.respawnRemainingMs,
      initialProtectionRemainingMs: fallbackPlayer.initialProtectionRemainingMs,
      players: playersDots,
      stationLayoutActive: this.stationLayoutActive,
      controlMode: fallbackPlayer.controlMode,
      assignedBayIndex: fallbackPlayer.assignedBayIndex,
      assignedBayCode: assignedBay.code,
      isShipDocked: fallbackPlayer.isShipDocked,
      shipCurrentHp: fallbackPlayer.shipCurrentHp,
      shipMaxHp: fallbackPlayer.shipMaxHp,
      pilotCurrentHp: fallbackPlayer.pilotCurrentHp,
      pilotMaxHp: fallbackPlayer.pilotMaxHp,
      isShipPassivelyRepairing:
        fallbackPlayer.isShipDocked &&
        fallbackPlayer.shipMaxHp > 0 &&
        fallbackPlayer.shipCurrentHp < fallbackPlayer.shipMaxHp,
      currentSpaceId,
      currentSpaceLabel: this.stationLayoutActive
        ? getStationSpaceDisplayName(currentSpaceId)
        : 'Arena Clásica',
      canToggleEmbark: this.localCanToggleEmbark,
      embarkPromptText: this.localEmbarkPromptText,
      embarkFeedbackMessage: activeEmbarkFeedback?.message ?? null,
      embarkFeedbackAccepted: activeEmbarkFeedback?.accepted ?? true,
      nearbyStationTerminal: this.nearbyStationTerminal,
      nearbyStationTerminalName: this.nearbyStationTerminalName,
      activeStationTerminal: this.activeStationTerminal,
      calibrationProfileId: getShipCalibrationProfileById(
        fallbackPlayer.calibrationProfileId
      ).id,
      stationSystems: snap.stationSystems,
      nearbyInvasionPrompt: this.nearbyInvasionPrompt,
      pilotWeaponSwitchToast: activeWeaponSwitchToast,
    };

    this.onTelemetryUpdate(telemetry, extras);
  }

  private renderSurvivalDropsAndCosmetics(timeMs: number): void {
    const gfx = this.survivalOverlayGraphics;
    if (!gfx) return;
    gfx.clear();

    const snap = this.latestSessionSnapshot;
    const localPos = this.localPredicted
      ? { x: this.localPredicted.x, y: this.localPredicted.y }
      : null;

    // 1. Drops físicos autoritativos de Supervivencia Online (sin recolección automática)
    if (!this.stationLayoutActive && snap.survivalDrops.length > 0) {
      const pickupRadius = SURVIVAL_DROP_CONFIG.pickupRadiusPx;
      const warnMs = SURVIVAL_DROP_CONFIG.despawnWarningMs;

      for (const drop of snap.survivalDrops) {
        const parsedHex = Number.parseInt(
          drop.colorHex.replace('#', ''),
          16
        );
        const colorNum = Number.isFinite(parsedHex) ? parsedHex : 0xfbbf24;
        const bobY = Math.sin(timeMs * 0.005 + drop.x * 0.03) * 4;
        const drawX = drop.x;
        const drawY = drop.y + bobY;

        let alpha = 1;
        if (drop.remainingMs <= warnMs) {
          const blink = 0.35 + 0.65 * Math.abs(Math.sin(timeMs * 0.018));
          alpha = blink * Math.max(0.25, drop.remainingMs / Math.max(1, warnMs));
        }

        // Indicador sutil de radio de recogida cuando el jugador local se acerca
        if (localPos) {
          const dist = Math.hypot(localPos.x - drop.x, localPos.y - drop.y);
          if (dist <= pickupRadius * 2.6) {
            const proxAlpha = Math.min(0.45, Math.max(0.12, 1 - dist / (pickupRadius * 2.8)));
            gfx.lineStyle(1.4, colorNum, proxAlpha * alpha);
            gfx.strokeCircle(drop.x, drop.y, pickupRadius * 0.65);
          }
        }

        if (drop.kind === 'ORB' && drop.orbKind) {
          const orbDef = SURVIVAL_ORBS_BY_KIND[drop.orbKind];
          const isPositive = (orbDef?.polarity ?? 'POSITIVE') === 'POSITIVE';
          const pulse = 1 + Math.sin(timeMs * 0.009) * 0.14;
          gfx.fillStyle(colorNum, 0.2 * alpha);
          gfx.fillCircle(drawX, drawY, 20 * pulse);
          gfx.lineStyle(2.2, colorNum, 0.9 * alpha);
          gfx.strokeCircle(drawX, drawY, 14 * pulse);
          gfx.fillStyle(colorNum, 0.85 * alpha);
          gfx.fillCircle(drawX, drawY, 8.5);
          gfx.fillStyle(0xffffff, 0.85 * alpha);
          gfx.fillCircle(drawX - 2.5, drawY - 2.5, 2.8);
          if (!isPositive) {
            gfx.lineStyle(1.6, 0xffd1d9, 0.85 * alpha);
            gfx.beginPath();
            gfx.moveTo(drawX - 4, drawY - 4);
            gfx.lineTo(drawX + 4, drawY + 4);
            gfx.moveTo(drawX + 4, drawY - 4);
            gfx.lineTo(drawX - 4, drawY + 4);
            gfx.strokePath();
          }
        } else if (drop.kind === 'BOSS_CORE') {
          gfx.fillStyle(colorNum, 0.24 * alpha);
          gfx.fillCircle(drawX, drawY, 22);
          gfx.lineStyle(2.5, 0xfef08a, 0.95 * alpha);
          gfx.strokeCircle(drawX, drawY, 16);
          gfx.fillStyle(colorNum, 0.95 * alpha);
          gfx.beginPath();
          gfx.moveTo(drawX, drawY - 12);
          gfx.lineTo(drawX + 12, drawY);
          gfx.lineTo(drawX, drawY + 12);
          gfx.lineTo(drawX - 12, drawY);
          gfx.closePath();
          gfx.fillPath();
        } else if (drop.kind === 'MODULES' || drop.kind === 'RESOURCE_BUNDLE') {
          gfx.fillStyle(colorNum, 0.2 * alpha);
          gfx.fillCircle(drawX, drawY, 16);
          gfx.fillStyle(colorNum, 0.9 * alpha);
          gfx.beginPath();
          gfx.moveTo(drawX, drawY - 10);
          gfx.lineTo(drawX + 10, drawY);
          gfx.lineTo(drawX, drawY + 10);
          gfx.lineTo(drawX - 10, drawY);
          gfx.closePath();
          gfx.fillPath();
          gfx.lineStyle(1.5, 0xe0f2fe, 0.85 * alpha);
          gfx.strokeCircle(drawX, drawY, 13);
        } else {
          // PARTS (hexágono compacto dorado sin asignaciones Vector2)
          gfx.fillStyle(colorNum, 0.88 * alpha);
          gfx.lineStyle(1.4, 0xfef3c7, 0.85 * alpha);
          gfx.beginPath();
          for (let i = 0; i < 6; i++) {
            const a = (Math.PI / 3) * i + timeMs * 0.0012;
            const px = drawX + Math.cos(a) * 9.5;
            const py = drawY + Math.sin(a) * 9.5;
            if (i === 0) gfx.moveTo(px, py);
            else gfx.lineTo(px, py);
          }
          gfx.closePath();
          gfx.fillPath();
          gfx.strokePath();
        }
      }
    }

    // 2. Auras de Orbes activos y FX de Propulsores/Aura de Skin equipada por jugador
    this.actors.forEach((actor) => {
      if (!actor.connected || (this.stationLayoutActive && actor.controlMode === 'PILOT')) {
        return;
      }
      const pos = actor.isLocal && this.localPredicted
        ? { x: this.localPredicted.x, y: this.localPredicted.y }
        : actor.entity.getPosition();
      const rot = actor.isLocal && this.localPredicted
        ? this.localPredicted.hullRotation
        : actor.entity.getHullRotation();

      const cosmetic = snap.playerCosmeticsBySession[actor.sessionId];
      if (cosmetic && cosmetic.skinId && cosmetic.skinId !== 'SKIN_DEFAULT') {
        const skin = SHIP_SKINS_BY_ID[cosmetic.skinId];
        if (skin) {
          const glowColor =
            skin.skinGameplay?.thrusterColorNumber ?? skin.accentNumber;
          const thrusterX = pos.x - Math.cos(rot) * 24;
          const thrusterY = pos.y - Math.sin(rot) * 24;
          const flameLen = 10 + Math.sin(timeMs * 0.025) * 4;
          gfx.fillStyle(glowColor, 0.32);
          gfx.fillCircle(thrusterX, thrusterY, 8);
          gfx.lineStyle(3.2, glowColor, 0.72);
          gfx.beginPath();
          gfx.moveTo(thrusterX, thrusterY);
          gfx.lineTo(
            thrusterX - Math.cos(rot) * flameLen,
            thrusterY - Math.sin(rot) * flameLen
          );
          gfx.strokePath();

          if (skin.skinGameplay && skin.skinGameplay.auraStyle !== 'NONE') {
            const auraPulse = 1 + Math.sin(timeMs * 0.006) * 0.08;
            gfx.lineStyle(1.4, glowColor, 0.28);
            gfx.strokeCircle(pos.x, pos.y, 30 * auraPulse);
          }
        }
      }

      const activeOrbs = snap.playerOrbsBySession[actor.sessionId];
      if (activeOrbs && activeOrbs.length > 0) {
        activeOrbs.forEach((o, idx) => {
          const def = SURVIVAL_ORBS_BY_KIND[o.kind];
          if (!def) return;
          const ringR = 35 + idx * 5 + Math.sin(timeMs * 0.01 + idx) * 2;
          gfx.lineStyle(
            o.kind === 'INVULNERABILITY' ? 2.8 : 1.8,
            def.colorNumber,
            o.kind === 'INVULNERABILITY' ? 0.85 : 0.55
          );
          gfx.strokeCircle(pos.x, pos.y, ringR);
        });
      }
    });
  }

  private destroyActor(actor: SyncedTankActor): void {
    actor.entity.destroy();
    actor.pilotEntity.destroy();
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
    if (this.unsubscribeEmbarkResult) {
      this.unsubscribeEmbarkResult();
      this.unsubscribeEmbarkResult = null;
    }

    this.actors.forEach((actor) => {
      this.destroyActor(actor);
    });
    this.actors.clear();

    this.polygonActors.forEach((poly) => {
      poly.entity.destroy();
    });
    this.polygonActors.clear();

    this.meteoriteActors.forEach((meteor) => {
      meteor.sprite.destroy();
    });
    this.meteoriteActors.clear();

    this.enemyActors.forEach((enemy) => {
      enemy.entity.destroy();
    });
    this.enemyActors.clear();

    this.groundEnemyActors.forEach((groundEnemy) => {
      groundEnemy.destroy();
    });
    this.groundEnemyActors.clear();
    this.dyingGroundEnemyIds.clear();
    this.groundEnemyStunById.clear();
    this.lastPilotWeaponSwitchToast = null;

    this.projectileActors.clear();
    this.processedEventIds.clear();
    this.processedEventOrder.length = 0;

    for (const label of this.stationLabels) {
      label.destroy();
    }
    this.survivalOverlayGraphics?.destroy();
    this.survivalOverlayGraphics = undefined;
    this.mobileAimReticleGraphics?.destroy();
    this.mobileAimReticleGraphics = undefined;
    this.mobileAimBlocksBuf.length = 0;
    this.mobileAimMeteoritesBuf.length = 0;
    this.mobileAimEnemiesBuf.length = 0;
    this.stationLabels.length = 0;
    this.stationsGraphics?.destroy();
    this.projectilesGraphics?.destroy();
    this.worldEffectsGraphics?.destroy();

    this.audioController?.destroy();
    this.audioController = undefined;
    this.vfxSystem?.destroy();
    this.vfxSystem = undefined;
    this.mecaSubsystemRenderer?.destroy();
    this.mecaSubsystemRenderer = null;

    this.pendingInputs.length = 0;
    this.localPredicted = null;
    this.inputController?.destroy();
    this.targetLockGraphics?.destroy();
    this.targetLockGraphics = undefined;
    this.mobileTargetLock.clear();
    this.activeLockedTarget = null;
    this.aimSystem?.destroy();
    this.cameraSystem?.destroy();
    this.spaceStationRenderer?.destroy();
    this.spaceStationRenderer = undefined;
    this.safeZoneSystem?.destroy();
    this.safeZoneSystem = undefined;
    this.mapBuilder?.destroy();
    if (typeof window !== 'undefined') {
      delete (
        window as unknown as {
          __AEGIS_GROUND_DIAG__?: GroundEnemyRenderDiagnostics;
        }
      ).__AEGIS_GROUND_DIAG__;
    }
  }
}
