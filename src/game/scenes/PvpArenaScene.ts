import Phaser from 'phaser';
import {
  ARENA_CONFIG,
  type ArenaConfigSpec,
} from '../../../shared/config/ArenaConfig';
import {
  DEFAULT_SKIN_ID,
  DEFAULT_TRAIL_ID,
  getTrailAccentColorNumber,
} from '../../../shared/config/CosmeticsAndRankingConfig';
import {
  INITIAL_PVP_UPGRADE_TIERS,
  PVP_AMMO_CONFIGS,
  PVP_ARENA_COVER_BLOCKS,
  PVP_ARENA_HEIGHT,
  PVP_ARENA_WIDTH,
  PVP_LASER_PARRY_CONFIG,
  PVP_NETWORK_CONFIG,
  PVP_PLAYER_RADIUS,
  PVP_SAFE_ZONES,
  PVP_STICKY_DETONATION_MS,
  PVP_TANK_ABILITIES,
  PVP_TANK_SPECS,
  computePvpShipDerivedStats,
  cycleAvailablePvpAmmo,
  type PvpActionHintMessage,
  type PvpAmmoType,
  type PvpArenaBlockSpec,
  type PvpCombatEventPayload,
  type PvpTankAbilityKind,
  type PvpTankId,
  type PvpUpgradeTiers,
} from '../../../shared/config/PvpConfig';
import { PVP_LOCAL_HUMAN_SESSION_ID } from '../../../shared/config/PvpCpuConfig';
import { lerpAngleRad } from '../../../shared/math/PlayerPhysicsMath';
import { localPvpTrainingService } from '../../network/LocalPvpTrainingService';
import { pvpClientService } from '../../network/PvpClientService';
import {
  getPvpTankAudioBranch,
  getPvpTankEvolutionSpec,
} from '../config/PvpTankVisuals';
import {
  resolveAbilityAudioKeyForKind,
  resolveTankAudioProfile,
  TANK_AUDIO_ASSETS,
} from '../config/TankAudioConfig';
import { METEORITE_TIER_STATS } from '../../../shared/config/MeteoriteConfig';
import {
  ensureSpaceVfxAnimations,
  getMeteoriteTextureKey,
  preloadSpaceVfxAndMeteorAssets,
} from '../config/SpaceVfxAndMeteorAssets';
import { PlayerEntity } from '../entities/PlayerEntity';
import {
  triggerMobileHapticsOnly,
  triggerMobileImpactFeedback,
} from '../systems/MobileFeedback';
import {
  applySkinPaletteToHullSpec,
  playerCosmeticStore,
} from '../systems/PlayerCosmeticStore';
import { CameraSystem } from '../systems/CameraSystem';
import {
  PVP_CAMERA_ZOOM_DEFAULT,
  PVP_CAMERA_ZOOM_MAX,
  PVP_CAMERA_ZOOM_MIN,
  adjustPvpCameraZoom,
  getPvpCameraZoom,
  resetPvpCameraZoom,
  subscribePvpCameraZoom,
} from '../systems/PvpCameraSettings';
import {
  MobileTargetLockController,
  type LockableEnemyCandidate,
  type LockedTargetResult,
} from '../systems/MobileTargetLock';
import { getOrCreateSharedAudioContext } from '../config/PhaserConfig';
import {
  PVP_MOBILE_AIM_ACTIVE_RANGE_PX,
  PVP_MOBILE_AIM_IDLE_RANGE_PX,
  computePvpMobileAimRay,
  createPvpMobileAimRayScratch,
  drawPvpMobileAimReticle,
  shouldShowPvpMobileAimReticle,
} from '../systems/PvpMobileAimReticle';
import { drawMobileTargetLockReticle } from '../systems/TargetLockRenderer';
import { OnlineAudioController } from '../systems/OnlineAudioController';
import { OnlineVfxSystem } from '../systems/OnlineVfxSystem';
import {
  PvpLocalReconciler,
  PvpRemoteInterpolationBuffer,
  pushPvpPendingInput,
  resolvePvpPredictionMovement,
  stepOnlineProjectileVisual,
  type PvpExtrapolatedProjectileVisual,
  type PvpPendingInputEntry,
} from '../systems/PvpOnlinePrediction';
import type { PlayerInputSnapshot } from '../types/GameTypes';
import { ArenaMapBuilder } from '../world/ArenaMapBuilder';

export type PvpSceneRuntimeMode = 'ONLINE' | 'CPU_TRAINING';

/**
 * Configuración visual de la arena PvP reutilizando exactamente la identidad gráfica
 * de `ARENA_CONFIG` (OFFLINE / HISTORIA / SUPERVIVENCIA / ONLINE COOP).
 */
export const PVP_ARENA_VISUAL_CONFIG: ArenaConfigSpec = {
  ...ARENA_CONFIG,
  worldWidth: PVP_ARENA_WIDTH,
  worldHeight: PVP_ARENA_HEIGHT,
  cameraDefaultZoom: PVP_CAMERA_ZOOM_DEFAULT,
  cameraMinZoom: PVP_CAMERA_ZOOM_MIN,
  cameraMaxZoom: PVP_CAMERA_ZOOM_MAX,
  cameraLerp: 0.12,
  cameraLookAheadFactor: 0.14,
  cameraMaxLookAheadPx: 115,
};

interface RenderShipState {
  sessionId: string;
  slotIndex: number;
  name: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  hullRotation: number;
  aimAngle: number;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  alive: boolean;
  inSafeZone: boolean;
  spawnShieldRemainingMs: number;
  dashBurstRemainingMs: number;
  dashDirX?: number;
  dashDirY?: number;
  laserActiveRemainingMs: number;
  laserReachPx: number;
  parryWindowRemainingMs: number;
  laserAimAngle: number;
  abilityKind: PvpTankAbilityKind;
  abilityActiveRemainingMs: number;
  abilityShieldHp: number;
  abilityShieldMaxHp: number;
  activeTankId: PvpTankId;
  skinId: string;
  trailId: string;
  selectedAmmo: PvpAmmoType;
  upgMobility: number;
  upgFireRate: number;
  lastThrusterSparkMs: number;
  lastAfterimageMs: number;
}

interface DashAfterimage {
  active: boolean;
  x: number;
  y: number;
  angle: number;
  radius: number;
  color: number;
  createdAtMs: number;
  durationMs: number;
}

interface CoverBlockVisual {
  readonly spec: PvpArenaBlockSpec;
  readonly container: Phaser.GameObjects.Container;
  readonly graphics: Phaser.GameObjects.Graphics;
  hitFlashUntilMs: number;
  isFlashing: boolean;
}

interface RawServerPlayer {
  sessionId?: string;
  name?: string;
  slotIndex?: number;
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  hullRotation?: number;
  aimAngle?: number;
  hp?: number;
  maxHp?: number;
  shield?: number;
  maxShield?: number;
  alive?: boolean;
  inSafeZone?: boolean;
  spawnShieldRemainingMs?: number;
  dashBurstRemainingMs?: number;
  dashCooldownRemainingMs?: number;
  laserActiveRemainingMs?: number;
  parryWindowRemainingMs?: number;
  laserAimAngle?: number;
  abilityKind?: string;
  abilityActiveRemainingMs?: number;
  abilityCooldownRemainingMs?: number;
  abilityShieldHp?: number;
  abilityShieldMaxHp?: number;
  activeTankId?: string;
  skinId?: string;
  trailId?: string;
  selectedAmmo?: string;
  lastProcessedInputSeq?: number;
  upgMobility?: number;
  upgFireRate?: number;
  upgLaser?: number;
}

interface RawServerProjectile {
  id?: string;
  ammoType?: string;
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  radius?: number;
  slotIndex?: number;
  deflected?: boolean;
  isDevastator?: boolean;
  stuck?: boolean;
  stickyTimerMs?: number;
}

interface RawServerMeteorite {
  id?: string;
  variantKey?: string;
  tier?: string;
  color?: string;
  x?: number;
  y?: number;
  rotation?: number;
  radius?: number;
  hp?: number;
  maxHp?: number;
}

interface MeteoriteVisualState {
  readonly id: string;
  readonly sprite: Phaser.GameObjects.Image;
  color: 'BROWN' | 'GREY';
  radius: number;
  hp: number;
  maxHp: number;
  hitFlashUntilMs: number;
}

interface RawServerState {
  phase?: string;
  players?: {
    forEach?: (cb: (p: RawServerPlayer, key: string) => void) => void;
  };
  projectiles?: {
    forEach?: (cb: (proj: RawServerProjectile, key: string) => void) => void;
  };
  meteorites?: {
    forEach?: (cb: (meteor: RawServerMeteorite, key: string) => void) => void;
  };
}

const SHOT_AUDIO_THROTTLE_MS = 40;
const IMPACT_AUDIO_THROTTLE_MS = 45;
const INPUT_SEND_INTERVAL_MS = PVP_NETWORK_CONFIG.inputSendIntervalMs;
const INPUT_IDLE_KEEPALIVE_MS = PVP_NETWORK_CONFIG.inputIdleKeepaliveMs;
const INPUT_STOP_CONFIRM_DELAY_MS = PVP_NETWORK_CONFIG.stopConfirmDelayMs;
const INPUT_AXIS_EDGE_THRESHOLD = 0.25;
const TOUCH_AXIS_EDGE_THRESHOLD = 0.3;
const TOUCH_AXIS_EDGE_MIN_SPACING_MS = 22;
const TELEMETRY_REPORT_INTERVAL_MS = 500;
const WHEEL_AMMO_DEBOUNCE_MS = 85;
const MAX_DASH_AFTERIMAGES = 18;

function quantizeMoveAxis(raw: number): number {
  const clamped = Math.max(-1, Math.min(1, raw));
  if (Math.abs(clamped) < PVP_NETWORK_CONFIG.moveDeadzone) {
    return 0;
  }
  const step = PVP_NETWORK_CONFIG.moveQuantizeStep;
  return Math.round(clamped / step) * step;
}

function quantizeAimRad(raw: number): number {
  return Math.round(raw * 250) / 250;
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
    raw === 'NORMAL' ||
    raw === 'RICOCHET' ||
    raw === 'AREA' ||
    raw === 'STICKY'
  ) {
    return raw;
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

/**
 * Escena Phaser unificada para PVP ONLINE y PVP CONTRA CPU.
 *
 * Reutiliza íntegramente los sistemas visuales, de audio y de cámara reales de Geometric Arena:
 *  - `ArenaMapBuilder` (fondo espacial #070b14, rejilla doble 280/56 px, nodos, bordes neón).
 *  - `CameraSystem` (zoom responsivo 0.75, seguimiento suavizado y look-ahead al cursor).
 *  - `PlayerEntity` (chasis geométricos multicapa, blindaje, aletas, cañones articulados con
 *    retroceso, flash de impacto y pulso de transformación al cambiar de tanque en tienda).
 *  - `OnlineVfxSystem` (destellos de boca, impactos, explosiones geométricas, ondas de choque,
 *    parry perfecto dorado, tajo láser cuerpo a cuerpo, escudo octogonal, etiquetas flotantes).
 *  - `TANK_AUDIO_ASSETS` precargados vía `OnlineAudioController.preloadAssets`.
 *
 * Optimizaciones de fluidez y red:
 *  - CPU Training: interpolación visual a 60/120 FPS entre ticks fijos de 30 Hz.
 *  - Online PvP: predicción local con estadísticas derivadas reales (tanque + movilidad),
 *    reconciliación con replay de inputs pendientes sin rubber-banding, suavizado asistido por
 *    velocidad para el rival y extrapolación a 60/120 FPS de proyectiles entre patches.
 *  - Cero asignaciones por frame en buffers de proyectiles, bloques estáticos y sets scratch.
 */
export class PvpArenaScene extends Phaser.Scene {
  private mapBuilder!: ArenaMapBuilder;
  private cameraSystem!: CameraSystem;
  private unsubscribeCameraZoom: (() => void) | null = null;
  private vfxSystem!: OnlineVfxSystem;

  private arenaDividerGraphics!: Phaser.GameObjects.Graphics;
  private safeZoneGraphics!: Phaser.GameObjects.Graphics;
  private projectileGraphics!: Phaser.GameObjects.Graphics;
  private shipHudGraphics!: Phaser.GameObjects.Graphics;

  private readonly coverBlocks: CoverBlockVisual[] = [];
  private readonly renderShips = new Map<string, RenderShipState>();
  private readonly shipEntities = new Map<string, PlayerEntity>();
  private readonly shipAppliedTank = new Map<string, PvpTankId>();
  private readonly shipAppliedSkin = new Map<string, string>();
  private readonly shipLabels = new Map<string, Phaser.GameObjects.Text>();
  private readonly meteoriteVisuals = new Map<string, MeteoriteVisualState>();
  private readonly predictedMeteorObstaclePool: Array<{
    id: string;
    x: number;
    y: number;
    radius: number;
  }> = [];
  private readonly predictedMeteorObstacles: Array<{
    id: string;
    x: number;
    y: number;
    radius: number;
  }> = [];
  private readonly onlineProjectileVisuals = new Map<
    string,
    PvpExtrapolatedProjectileVisual
  >();
  private readonly pendingInputs: PvpPendingInputEntry[] = [];
  private readonly localReconciler = new PvpLocalReconciler();
  private readonly remoteInterpBuffer = new PvpRemoteInterpolationBuffer();
  private readonly dashAfterimages: DashAfterimage[] = Array.from(
    { length: MAX_DASH_AFTERIMAGES },
    () => ({
      active: false,
      x: 0,
      y: 0,
      angle: 0,
      radius: PVP_PLAYER_RADIUS,
      color: 0x34d399,
      createdAtMs: 0,
      durationMs: 220,
    })
  );
  private afterimageGraphics!: Phaser.GameObjects.Graphics;

  // Buffers reutilizables (0 asignaciones por frame en el bucle caliente)
  private readonly seenShipIdsScratch = new Set<string>();
  private readonly seenProjIdsScratch = new Set<string>();
  private readonly seenMeteoriteIdsScratch = new Set<string>();
  private readonly diamondPtsScratch: Phaser.Math.Vector2[] = [
    new Phaser.Math.Vector2(0, 0),
    new Phaser.Math.Vector2(0, 0),
    new Phaser.Math.Vector2(0, 0),
    new Phaser.Math.Vector2(0, 0),
  ];
  private readonly cameraInputScratch: PlayerInputSnapshot = {
    sequenceNumber: 0,
    moveX: 0,
    moveY: 0,
    aimWorldX: PVP_ARENA_WIDTH / 2,
    aimWorldY: PVP_ARENA_HEIGHT / 2,
    isPrimaryFirePressed: false,
    isSecondaryFirePressed: false,
    isSpecialAbilityPressed: false,
    isSpecialAbilityJustPressed: false,
    isParryJustPressed: false,
    isStationInteractJustPressed: false,
    isAuxSlot1JustPressed: false,
    isAuxSlot2JustPressed: false,
    isMinimapToggleJustPressed: false,
    isHudToggleJustPressed: false,
    isEvolutionTreeToggleJustPressed: false,
    isGamepadCancelJustPressed: false,
    timestamp: 0,
  };

  private keys: {
    w?: Phaser.Input.Keyboard.Key;
    a?: Phaser.Input.Keyboard.Key;
    s?: Phaser.Input.Keyboard.Key;
    d?: Phaser.Input.Keyboard.Key;
    up?: Phaser.Input.Keyboard.Key;
    down?: Phaser.Input.Keyboard.Key;
    left?: Phaser.Input.Keyboard.Key;
    right?: Phaser.Input.Keyboard.Key;
    space?: Phaser.Input.Keyboard.Key;
    shift?: Phaser.Input.Keyboard.Key;
    e?: Phaser.Input.Keyboard.Key;
    q?: Phaser.Input.Keyboard.Key;
    one?: Phaser.Input.Keyboard.Key;
    two?: Phaser.Input.Keyboard.Key;
    three?: Phaser.Input.Keyboard.Key;
    four?: Phaser.Input.Keyboard.Key;
  } = {};

  private readonly runtimeMode: PvpSceneRuntimeMode;
  private inputSeq = 0;
  private inputSendAccumulatorMs = 0;
  private pendingStopConfirmMs = 0;
  private pendingDashReplayDir: { dirX: number; dirY: number } | null = null;
  private lastSentMoveX = 0;
  private lastSentMoveY = 0;
  private lastSentAimAngle = 0;
  private lastSentFiring = false;
  private lastAimAngle = 0;
  private pointerDown = false;
  private touchMoveX = 0;
  private touchMoveY = 0;
  private touchAimX = 0;
  private touchAimY = 0;
  private touchFiring = false;
  private touchControlActive = false;
  private readonly mobileTargetLock = new MobileTargetLockController({
    maxAcquireRangePx: 2600,
    maxKeepRangePx: 3000,
  });
  private targetLockGraphics?: Phaser.GameObjects.Graphics;
  private mobileAimReticleGraphics?: Phaser.GameObjects.Graphics;
  private mobileAimReticleEnabled = false;
  private readonly mobileAimRayScratch = createPvpMobileAimRayScratch();
  private readonly mobileAimOpponentScratch = {
    x: 0,
    y: 0,
    radius: PVP_PLAYER_RADIUS,
  };
  private readonly moveInputScratch = { moveX: 0, moveY: 0 };
  private readonly serverAuthScratch = {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    hullRotation: 0,
    aimAngle: 0,
    alive: true,
    lastProcessedInputSeq: 0,
    dashBurstRemainingMs: 0,
  };
  private readonly remoteSnapScratch = {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    hullRotation: 0,
    aimAngle: 0,
    alive: true,
    lastProcessedInputSeq: 0,
  };
  private lastAxisEdgeSentAtMs = -Infinity;
  private activeLockedTarget: LockedTargetResult | null = null;
  private lastWheelAmmoSwitchAtMs = -Infinity;
  private lastLocalDashPredictedAtMs = -Infinity;
  private unsubscribeCombatEvents: (() => void) | null = null;
  private unsubscribeReconnect: (() => void) | null = null;
  private controlSafetyListenersBound = false;
  private activeOnlineRoomId = '';
  private lastObservedOnlinePhase = '';
  private smoothedFps = 60;
  private telemetryReportAccumulatorMs = 0;
  private audioMuted = false;
  private ambientLoopSound: Phaser.Sound.BaseSound | null = null;
  private unlockListenersBound = false;
  private audioCtxFallback: AudioContext | null = null;
  private lastShotSoundAtMs = -Infinity;
  private lastImpactSoundAtMs = -Infinity;
  private pulseClockMs = 0;
  private currentNowMs = 0;
  private stickyWarningBeepCooldownMs = 0;
  private lastSafeZonePauseState: boolean | null = null;
  private cameraInitialized = false;
  private lastLocalPredictedShotMs = -Infinity;
  private cachedPredictionKey = '';
  private cachedPredictionMovement = resolvePvpPredictionMovement(
    'STANDARD',
    INITIAL_PVP_UPGRADE_TIERS
  );
  private cachedFireRateKey = '';
  private cachedFireCooldownMult = 1;

  constructor(runtimeMode: PvpSceneRuntimeMode = 'ONLINE') {
    super({ key: 'PvpArenaScene' });
    this.runtimeMode = runtimeMode;
  }

  public preload(): void {
    OnlineAudioController.preloadAssets(this);
    preloadSpaceVfxAndMeteorAssets(this);
  }

  public setAudioMuted(muted: boolean): void {
    this.audioMuted = muted;
    if (this.sound) {
      try {
        // Silenciar solo la música/ambiente; los efectos de sonido permanecen activos
        this.sound.mute = false;
      } catch {
        // Ignorar si el SoundManager fue desmontado
      }
    }
    if (muted) {
      this.stopAmbientLoop();
    } else {
      this.startAmbientLoop();
    }
  }

  public adjustZoom(delta: number): void {
    const nextZoom = adjustPvpCameraZoom(delta);
    this.cameraSystem?.setZoom(nextZoom);
  }

  public resetZoom(): void {
    const defaultZoom = resetPvpCameraZoom();
    this.cameraSystem?.setZoom(defaultZoom);
  }

  public setTouchMoveInput(x: number, y: number): void {
    this.touchMoveX = Phaser.Math.Clamp(x, -1, 1);
    this.touchMoveY = Phaser.Math.Clamp(y, -1, 1);
    if (Math.hypot(this.touchMoveX, this.touchMoveY) > 0.08) {
      this.touchControlActive = true;
    }
  }

  public setTouchAimInput(x: number, y: number, isFiring: boolean): void {
    this.touchAimX = Phaser.Math.Clamp(x, -1, 1);
    this.touchAimY = Phaser.Math.Clamp(y, -1, 1);
    this.touchFiring = isFiring;
    const mag = Math.hypot(this.touchAimX, this.touchAimY);
    if (mag > 0.12 || isFiring) {
      this.touchControlActive = true;
    }
    if (mag >= 0.42 && this.mobileTargetLock.hasLock()) {
      this.mobileTargetLock.clear();
      this.activeLockedTarget = null;
      this.targetLockGraphics?.clear();
    }
  }

  public resetTouchInputs(): void {
    this.touchMoveX = 0;
    this.touchMoveY = 0;
    this.touchAimX = 0;
    this.touchAimY = 0;
    this.touchFiring = false;
  }

  /**
   * Activa o desactiva la mira de apuntado táctil.
   * Estrictamente exclusiva de dispositivos móviles en modo PVP Online 1 vs 1.
   */
  public setMobileAimReticleEnabled(enabled: boolean): void {
    const nextEnabled = this.runtimeMode === 'ONLINE' && Boolean(enabled);
    if (this.mobileAimReticleEnabled === nextEnabled) return;
    this.mobileAimReticleEnabled = nextEnabled;
    if (!nextEnabled) {
      this.mobileAimReticleGraphics?.clear();
    }
  }

  public triggerTouchAction(
    action: 'DASH' | 'ABILITY' | 'LASER' | 'CYCLE_AMMO' | 'TARGET_LOCK'
  ): void {
    this.touchControlActive = true;
    switch (action) {
      case 'DASH':
        this.dispatchDash();
        break;
      case 'ABILITY':
        this.dispatchAbility();
        break;
      case 'LASER':
        this.dispatchLaser();
        break;
      case 'CYCLE_AMMO':
        this.handleWheelAmmoSwitch(1);
        break;
      case 'TARGET_LOCK':
        this.cycleMobileTargetLock();
        break;
    }
  }

  private collectCpuLockableCandidates(): LockableEnemyCandidate[] {
    if (this.runtimeMode !== 'CPU_TRAINING') return [];
    const candidates: LockableEnemyCandidate[] = [];
    const localId = PVP_LOCAL_HUMAN_SESSION_ID;
    this.renderShips.forEach((ship, sid) => {
      if (sid === localId || !ship.alive) return;
      candidates.push({
        id: ship.sessionId,
        x: ship.x,
        y: ship.y,
        radius: PVP_PLAYER_RADIUS,
        label: ship.name || 'CPU',
      });
    });
    return candidates;
  }

  /**
   * Fijado táctil de objetivo en PVP: estrictamente disponible SOLO en PVP contra CPU
   * (nunca en PVP Online Competitivo).
   */
  public cycleMobileTargetLock(): LockedTargetResult | null {
    if (this.runtimeMode !== 'CPU_TRAINING') {
      this.mobileTargetLock.clear();
      this.activeLockedTarget = null;
      this.targetLockGraphics?.clear();
      return null;
    }
    const localShip = this.renderShips.get(PVP_LOCAL_HUMAN_SESSION_ID);
    if (!localShip || !localShip.alive) {
      this.mobileTargetLock.clear();
      this.activeLockedTarget = null;
      this.targetLockGraphics?.clear();
      return null;
    }
    const candidates = this.collectCpuLockableCandidates();
    const locked = this.mobileTargetLock.cycleNext(
      localShip.x,
      localShip.y,
      candidates
    );
    this.activeLockedTarget = locked;
    if (locked) {
      this.lastAimAngle = Math.atan2(
        locked.y - localShip.y,
        locked.x - localShip.x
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
    if (this.runtimeMode !== 'CPU_TRAINING') return null;
    return this.activeLockedTarget;
  }

  public create(): void {
    this.cameras.main.setBackgroundColor(PVP_ARENA_VISUAL_CONFIG.backgroundHex);
    ensureSpaceVfxAnimations(this);

    // 1. Escenario espacial oficial de Geometric Arena (mismo ArenaMapBuilder que OFFLINE / ONLINE COOP)
    this.mapBuilder = new ArenaMapBuilder(this, PVP_ARENA_VISUAL_CONFIG);
    this.mapBuilder.build();

    // Línea táctica sutil de simetría 1 vs 1 sobre la rejilla espacial
    this.arenaDividerGraphics = this.add.graphics().setDepth(2);
    this.arenaDividerGraphics.lineStyle(1.5, 0x38bdf8, 0.16);
    this.arenaDividerGraphics.lineBetween(
      PVP_ARENA_WIDTH / 2,
      24,
      PVP_ARENA_WIDTH / 2,
      PVP_ARENA_HEIGHT - 24
    );

    // 2. Zonas seguras (capa estática durante combate, pulso sutil durante pausa 7 s)
    this.safeZoneGraphics = this.add.graphics().setDepth(4);
    this.lastSafeZonePauseState = null;

    // 3. Bloques de cobertura pre-renderizados con estética PolygonEntity + respuesta elástica al impacto
    this.buildCoverBlocks();

    // 4. Capas de estelas de dash, proyectiles, barras flotantes y VFX oficial (OnlineVfxSystem)
    this.afterimageGraphics = this.add.graphics().setDepth(13);
    this.projectileGraphics = this.add.graphics().setDepth(16);
    this.vfxSystem = new OnlineVfxSystem(this);
    this.shipHudGraphics = this.add.graphics().setDepth(26);
    this.mobileAimReticleGraphics = this.add.graphics().setDepth(28);
    this.targetLockGraphics = this.add.graphics().setDepth(32);

    // 5. Cámara táctica PvP más alejada por defecto (0.56x) y configurable en vivo
    this.cameraSystem = new CameraSystem(
      this,
      PVP_ARENA_VISUAL_CONFIG,
      PVP_ARENA_WIDTH / 2,
      PVP_ARENA_HEIGHT / 2,
      { allowOutOfBoundsZoom: true }
    );
    this.cameraSystem.setZoom(getPvpCameraZoom());
    this.unsubscribeCameraZoom = subscribePvpCameraZoom((nextZoom) => {
      this.cameraSystem?.setZoom(nextZoom);
    });
    this.cameraInitialized = false;

    // 6. Controles de teclado y ratón (incluyendo rueda de zoom y clic derecho Láser/Parry)
    this.input.mouse?.disableContextMenu();
    this.bindInputControls();

    // 7. Audio real de Geometric Arena + ambiente espacial (mute solo silencia la música)
    if (this.sound) {
      this.sound.mute = false;
    }
    this.bindAudioUnlockListeners();
    this.startAmbientLoop();

    // 8. Suscripción a eventos de combate (local CPU o servidor autoritativo Online)
    this.unsubscribeCombatEvents =
      this.runtimeMode === 'CPU_TRAINING'
        ? localPvpTrainingService.subscribeCombatEvents((evt) => {
            this.handleCombatEvent(evt);
          })
        : pvpClientService.subscribeCombatEvents((evt) => {
            this.handleCombatEvent(evt);
          });

    // 9. Protección ante pérdida de foco/visibilidad y resincronización limpia tras reconexión
    this.bindControlSafetyListeners();
    if (this.runtimeMode === 'ONLINE') {
      this.unsubscribeReconnect = pvpClientService.subscribeReconnect(() => {
        this.handleOnlineReconnect();
      });
    }

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.cleanupScene();
    });
    this.events.once(Phaser.Scenes.Events.DESTROY, () => {
      this.cleanupScene();
    });
  }

  private bindInputControls(): void {
    if (this.input.keyboard) {
      this.keys = {
        w: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.W),
        a: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.A),
        s: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.S),
        d: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.D),
        up: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.UP),
        down: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.DOWN),
        left: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.LEFT),
        right: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.RIGHT),
        space: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.SPACE),
        shift: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.SHIFT),
        e: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.E),
        q: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.Q),
        one: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.ONE),
        two: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.TWO),
        three: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.THREE),
        four: this.input.keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.FOUR),
      };

      this.keys.space?.on('down', () => {
        if (this.isTextInputFocused()) return;
        this.dispatchAbility();
      });
      this.keys.shift?.on('down', () => {
        if (this.isTextInputFocused()) return;
        this.dispatchDash();
      });
      this.keys.e?.on('down', () => {
        if (this.isTextInputFocused()) return;
        this.dispatchLaser();
      });
      this.keys.q?.on('down', () => {
        if (this.isTextInputFocused()) return;
        this.dispatchLaser();
      });
      this.keys.one?.on('down', () => {
        if (this.isTextInputFocused()) return;
        this.dispatchSelectAmmo('NORMAL');
      });
      this.keys.two?.on('down', () => {
        if (this.isTextInputFocused()) return;
        this.dispatchSelectAmmo('RICOCHET');
      });
      this.keys.three?.on('down', () => {
        if (this.isTextInputFocused()) return;
        this.dispatchSelectAmmo('AREA');
      });
      this.keys.four?.on('down', () => {
        if (this.isTextInputFocused()) return;
        this.dispatchSelectAmmo('STICKY');
      });
    }

    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      if (pointer.wasTouch) return;
      const evtTarget = pointer.event?.target as HTMLElement | null;
      if (evtTarget?.closest?.('[data-touch-combat-control="true"]')) return;
      this.touchControlActive = false;
      if (pointer.rightButtonDown()) {
        this.dispatchLaser();
        return;
      }
      if (pointer.leftButtonDown()) {
        this.pointerDown = true;
      }
    });
    this.input.on('pointerup', (pointer: Phaser.Input.Pointer) => {
      if (pointer.wasTouch) return;
      if (!pointer.leftButtonDown()) {
        this.pointerDown = false;
      }
    });
    this.input.on('pointerupoutside', (pointer: Phaser.Input.Pointer) => {
      if (pointer.wasTouch) return;
      this.pointerDown = false;
    });
    this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => {
      if (!pointer.wasTouch && (Math.abs(pointer.velocity.x) > 0.5 || Math.abs(pointer.velocity.y) > 0.5)) {
        this.touchControlActive = false;
      }
    });
    this.input.on(
      'wheel',
      (
        pointer: Phaser.Input.Pointer,
        _gameObjects: Phaser.GameObjects.GameObject[],
        _deltaX: number,
        deltaY: number
      ) => {
        if (Math.abs(deltaY) < 1) return;
        const domEvt = pointer.event as WheelEvent | undefined;
        if (domEvt?.ctrlKey) {
          this.adjustZoom(deltaY > 0 ? -0.06 : 0.06);
          return;
        }
        this.handleWheelAmmoSwitch(deltaY);
      }
    );
  }

  private buildCoverBlocks(): void {
    for (const block of PVP_ARENA_COVER_BLOCKS) {
      const container = this.add.container(block.x, block.y).setDepth(12);
      const gfx = this.add.graphics();
      container.add(gfx);
      const visual: CoverBlockVisual = {
        spec: block,
        container,
        graphics: gfx,
        hitFlashUntilMs: -Infinity,
        isFlashing: false,
      };
      this.renderCoverBlockGraphics(visual, false);
      this.coverBlocks.push(visual);
    }
  }

  private renderCoverBlockGraphics(
    visual: CoverBlockVisual,
    flashing: boolean
  ): void {
    const g = visual.graphics;
    const { radius, shape, fillHex, strokeHex } = visual.spec;
    const sides = shape === 'TRIANGLE' ? 3 : shape === 'SQUARE' ? 4 : 5;
    const rotOffset = shape === 'SQUARE' ? Math.PI / 4 : -Math.PI / 2;

    g.clear();

    const pts: Phaser.Math.Vector2[] = [];
    const innerPts: Phaser.Math.Vector2[] = [];
    for (let i = 0; i < sides; i += 1) {
      const a = rotOffset + (i * Math.PI * 2) / sides;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      pts.push(new Phaser.Math.Vector2(cos * radius, sin * radius));
      innerPts.push(
        new Phaser.Math.Vector2(cos * radius * 0.48, sin * radius * 0.48)
      );
    }

    // Halo exterior geométrico estilo PolygonEntity
    g.lineStyle(9, flashing ? 0xffffff : strokeHex, flashing ? 0.35 : 0.14);
    g.strokePoints(pts, true);

    // Cuerpo principal
    g.fillStyle(flashing ? 0x1e293b : fillHex, 0.94);
    g.fillPoints(pts, true);
    g.lineStyle(3.2, flashing ? 0xffffff : strokeHex, 0.98);
    g.strokePoints(pts, true);

    // Núcleo concéntrico y nodos en vértices
    g.fillStyle(flashing ? 0xfef08a : strokeHex, flashing ? 0.38 : 0.16);
    g.fillPoints(innerPts, true);
    g.lineStyle(1.6, flashing ? 0xffffff : strokeHex, 0.65);
    g.strokePoints(innerPts, true);

    g.fillStyle(flashing ? 0xffffff : strokeHex, 0.85);
    for (let i = 0; i < pts.length; i += 1) {
      g.fillCircle(pts[i].x, pts[i].y, 2.4);
    }
  }

  private triggerCoverBlockHitNear(x: number, y: number, nowMs: number): void {
    for (let i = 0; i < this.coverBlocks.length; i += 1) {
      const blk = this.coverBlocks[i];
      const dx = x - blk.spec.x;
      const dy = y - blk.spec.y;
      const hitDist = blk.spec.radius + 30;
      if (dx * dx + dy * dy <= hitDist * hitDist) {
        blk.hitFlashUntilMs = nowMs + 135;
        blk.container.setScale(1.07);
        if (!blk.isFlashing) {
          blk.isFlashing = true;
          this.renderCoverBlockGraphics(blk, true);
        }
        break;
      }
    }
  }

  private updateCoverBlocksAnimation(deltaMs: number, nowMs: number): void {
    const recovery = Math.min(1, deltaMs * 0.018);
    for (let i = 0; i < this.coverBlocks.length; i += 1) {
      const blk = this.coverBlocks[i];
      if (blk.container.scaleX > 1.002) {
        const nextScale = Phaser.Math.Linear(blk.container.scaleX, 1, recovery);
        blk.container.setScale(nextScale < 1.002 ? 1 : nextScale);
      }
      if (blk.isFlashing && nowMs >= blk.hitFlashUntilMs) {
        blk.isFlashing = false;
        this.renderCoverBlockGraphics(blk, false);
      }
    }
  }

  private readonly handleWindowBlurSafety = (): void => {
    this.releaseAllControlsAndNotifyServer();
  };

  private readonly handleVisibilitySafety = (): void => {
    if (typeof document !== 'undefined' && document.hidden) {
      this.releaseAllControlsAndNotifyServer();
    }
  };

  private bindControlSafetyListeners(): void {
    if (this.controlSafetyListenersBound) return;
    this.controlSafetyListenersBound = true;
    if (typeof window !== 'undefined') {
      window.addEventListener('blur', this.handleWindowBlurSafety);
      window.addEventListener('pagehide', this.handleWindowBlurSafety);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilitySafety);
    }
    this.game?.events?.on(Phaser.Core.Events.BLUR, this.handleWindowBlurSafety);
  }

  private unbindControlSafetyListeners(): void {
    if (!this.controlSafetyListenersBound) return;
    this.controlSafetyListenersBound = false;
    if (typeof window !== 'undefined') {
      window.removeEventListener('blur', this.handleWindowBlurSafety);
      window.removeEventListener('pagehide', this.handleWindowBlurSafety);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener(
        'visibilitychange',
        this.handleVisibilitySafety
      );
    }
    this.game?.events?.off(Phaser.Core.Events.BLUR, this.handleWindowBlurSafety);
  }

  /**
   * Liberación segura e inmediata de todos los controles (teclado, ratón y táctil)
   * enviando una parada explícita al servidor para impedir movimiento residual.
   */
  public releaseAllControlsAndNotifyServer(): void {
    this.pointerDown = false;
    this.resetTouchInputs();
    this.pendingDashReplayDir = null;
    try {
      this.input?.keyboard?.resetKeys();
    } catch {
      // Ignorar si el teclado de Phaser ya fue desmontado
    }

    if (this.runtimeMode === 'ONLINE') {
      const room = pvpClientService.getActiveRoom();
      const phase = (room?.state as RawServerState | undefined)?.phase;
      if (room && (phase === 'IN_GAME' || phase === 'ROUND_PAUSE')) {
        this.inputSeq += 1;
        this.lastSentMoveX = 0;
        this.lastSentMoveY = 0;
        this.lastSentFiring = false;
        this.inputSendAccumulatorMs = 0;
        this.pendingStopConfirmMs = INPUT_STOP_CONFIRM_DELAY_MS;
        pvpClientService.sendInput({
          seq: this.inputSeq,
          moveX: 0,
          moveY: 0,
          aimAngle: quantizeAimRad(this.lastAimAngle),
          firing: false,
        });
      }
    }
  }

  private handleOnlineReconnect(): void {
    this.pendingInputs.length = 0;
    this.pendingStopConfirmMs = 0;
    this.pendingDashReplayDir = null;
    this.localReconciler.reset();
    this.remoteInterpBuffer.reset();
    this.onlineProjectileVisuals.clear();
    this.releaseAllControlsAndNotifyServer();
  }

  private resetOnlineMatchState(): void {
    this.shipEntities.forEach((entity) => entity.destroy());
    this.shipEntities.clear();
    this.shipAppliedTank.clear();
    this.shipAppliedSkin.clear();
    this.shipLabels.forEach((label) => label.destroy());
    this.shipLabels.clear();
    this.meteoriteVisuals.forEach((m) => m.sprite.destroy());
    this.meteoriteVisuals.clear();
    this.renderShips.clear();
    this.onlineProjectileVisuals.clear();
    this.pendingInputs.length = 0;
    this.pendingStopConfirmMs = 0;
    this.pendingDashReplayDir = null;
    this.inputSeq = 0;
    this.inputSendAccumulatorMs = 0;
    this.lastSentMoveX = 0;
    this.lastSentMoveY = 0;
    this.lastSentFiring = false;
    this.lastObservedOnlinePhase = '';
    this.cameraInitialized = false;
    this.mobileTargetLock.clear();
    this.activeLockedTarget = null;
    this.localReconciler.reset();
    this.remoteInterpBuffer.reset();
    this.projectileGraphics?.clear();
    this.shipHudGraphics?.clear();
    this.afterimageGraphics?.clear();
    this.mobileAimReticleGraphics?.clear();
    for (let i = 0; i < this.dashAfterimages.length; i += 1) {
      this.dashAfterimages[i].active = false;
    }
  }

  private cleanupScene(): void {
    if (this.unsubscribeCombatEvents) {
      this.unsubscribeCombatEvents();
      this.unsubscribeCombatEvents = null;
    }
    if (this.unsubscribeReconnect) {
      this.unsubscribeReconnect();
      this.unsubscribeReconnect = null;
    }
    if (this.unsubscribeCameraZoom) {
      this.unsubscribeCameraZoom();
      this.unsubscribeCameraZoom = null;
    }
    this.unbindControlSafetyListeners();
    this.stopAmbientLoop();
    if (this.unlockListenersBound && typeof window !== 'undefined') {
      window.removeEventListener('pointerdown', this.handleUserGestureUnlock);
      window.removeEventListener('keydown', this.handleUserGestureUnlock);
      this.unlockListenersBound = false;
    }
    this.shipEntities.forEach((entity) => entity.destroy());
    this.shipEntities.clear();
    this.shipAppliedTank.clear();
    this.shipAppliedSkin.clear();
    this.shipLabels.forEach((label) => label.destroy());
    this.shipLabels.clear();
    this.meteoriteVisuals.forEach((m) => m.sprite.destroy());
    this.meteoriteVisuals.clear();
    this.renderShips.clear();
    this.onlineProjectileVisuals.clear();
    this.pendingInputs.length = 0;
    this.localReconciler.reset();
    this.remoteInterpBuffer.reset();
    for (let i = 0; i < this.coverBlocks.length; i += 1) {
      this.coverBlocks[i].container.destroy();
    }
    this.coverBlocks.length = 0;
    this.mobileAimReticleGraphics?.destroy();
    this.mobileAimReticleGraphics = undefined;
    this.targetLockGraphics?.destroy();
    this.targetLockGraphics = undefined;
    this.mobileTargetLock.clear();
    this.activeLockedTarget = null;
    this.vfxSystem?.destroy();
    this.cameraSystem?.destroy();
    this.mapBuilder?.destroy();
  }

  private isTextInputFocused(): boolean {
    if (typeof document === 'undefined') return false;
    const tag = document.activeElement?.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  }

  private buildCurrentActionHint(): PvpActionHintMessage {
    const move = this.readMoveInput();
    return {
      seq: this.inputSeq,
      moveX: quantizeMoveAxis(move.moveX),
      moveY: quantizeMoveAxis(move.moveY),
      aimAngle: quantizeAimRad(this.lastAimAngle),
    };
  }

  private dispatchDash(): void {
    const hint = this.buildCurrentActionHint();
    if (this.runtimeMode === 'CPU_TRAINING') {
      localPvpTrainingService.sendDash(hint);
      return;
    }

    // Predicción local instantánea del Dash [SHIFT] en Online sincronizada con PvpLocalReconciler
    const snap = pvpClientService.getSnapshot();
    if (snap.phase !== 'IN_GAME') {
      return;
    }
    const localPlayer = snap.players.find(
      (p) => p.sessionId === snap.localSessionId
    );
    const localShip = snap.localSessionId
      ? this.renderShips.get(snap.localSessionId)
      : undefined;
    if (
      localPlayer &&
      localPlayer.alive &&
      !localPlayer.inSafeZone &&
      localPlayer.dashCooldownRemainingMs <= 0 &&
      localShip
    ) {
      const dashDir = this.localReconciler.triggerDash(
        hint.moveX ?? 0,
        hint.moveY ?? 0,
        this.lastAimAngle
      );
      this.pendingDashReplayDir = dashDir;
      localShip.dashDirX = dashDir.dirX;
      localShip.dashDirY = dashDir.dirY;
      this.lastLocalDashPredictedAtMs = this.currentNowMs || this.time.now;
      this.spawnDashBurstVisuals(
        localShip.x,
        localShip.y,
        Math.atan2(dashDir.dirY, dashDir.dirX),
        true,
        this.lastLocalDashPredictedAtMs
      );
    }
    pvpClientService.sendDash(hint);
  }

  private dispatchAbility(): void {
    const hint = this.buildCurrentActionHint();
    if (this.runtimeMode === 'CPU_TRAINING') {
      localPvpTrainingService.sendAbility(hint);
    } else {
      if (pvpClientService.getSnapshot().phase !== 'IN_GAME') {
        return;
      }
      pvpClientService.sendAbility(hint);
    }
  }

  private dispatchLaser(): void {
    const hint = this.buildCurrentActionHint();
    if (this.runtimeMode === 'CPU_TRAINING') {
      localPvpTrainingService.sendLaser(hint);
    } else {
      if (pvpClientService.getSnapshot().phase !== 'IN_GAME') {
        return;
      }
      pvpClientService.sendLaser(hint);
    }
  }

  private dispatchSelectAmmo(ammoType: PvpAmmoType): void {
    if (this.runtimeMode === 'CPU_TRAINING') {
      localPvpTrainingService.selectAmmo(ammoType);
    } else {
      const phase = pvpClientService.getSnapshot().phase;
      if (phase !== 'IN_GAME' && phase !== 'ROUND_PAUSE') {
        return;
      }
      pvpClientService.selectAmmo(ammoType);
    }
  }

  private handleWheelAmmoSwitch(deltaY: number): void {
    const nowMs = this.currentNowMs || this.time.now;
    if (nowMs - this.lastWheelAmmoSwitchAtMs < WHEEL_AMMO_DEBOUNCE_MS) return;

    const snap =
      this.runtimeMode === 'CPU_TRAINING'
        ? localPvpTrainingService.getSnapshot()
        : pvpClientService.getSnapshot();
    if (snap.phase !== 'IN_GAME' && snap.phase !== 'ROUND_PAUSE') return;

    const localPlayer = snap.players.find(
      (p) => p.sessionId === snap.localSessionId
    );
    if (!localPlayer) return;

    const direction: 1 | -1 = deltaY > 0 ? 1 : -1;
    const nextAmmo = cycleAvailablePvpAmmo(
      localPlayer.selectedAmmo,
      localPlayer.ammoReserves,
      direction
    );
    if (nextAmmo === localPlayer.selectedAmmo) return;

    this.lastWheelAmmoSwitchAtMs = nowMs;
    this.dispatchSelectAmmo(nextAmmo);
    this.playFallbackBeep(680, 920, 0.04, 0.045);
  }

  private drawSafeZonesOverlay(isPauseActive: boolean): void {
    // En combate normal, las zonas seguras son estáticas: no redibujar 60 veces por segundo
    if (!isPauseActive && this.lastSafeZonePauseState === false) {
      return;
    }
    this.lastSafeZonePauseState = isPauseActive;

    const g = this.safeZoneGraphics;
    g.clear();

    const pulse = isPauseActive
      ? 0.5 + 0.5 * Math.sin(this.pulseClockMs * 0.006)
      : 0;
    for (let i = 0; i < PVP_SAFE_ZONES.length; i += 1) {
      const zone = PVP_SAFE_ZONES[i];
      const color = zone.slotIndex === 0 ? 0x38bdf8 : 0xf43f5e;
      const fillAlpha = isPauseActive ? 0.11 + pulse * 0.06 : 0.035;
      const strokeAlpha = isPauseActive ? 0.78 + pulse * 0.2 : 0.22;

      g.fillStyle(color, fillAlpha);
      g.fillRect(zone.x, zone.y, zone.width, zone.height);
      g.lineStyle(isPauseActive ? 3 : 1.5, color, strokeAlpha);
      g.strokeRect(zone.x, zone.y, zone.width, zone.height);

      // Esquinas tácticas reforzadas
      const corner = 24;
      g.lineStyle(2.5, isPauseActive ? 0x34d399 : 0x7dd3fc, isPauseActive ? 0.88 : 0.3);
      g.lineBetween(zone.x, zone.y, zone.x + corner, zone.y);
      g.lineBetween(zone.x, zone.y, zone.x, zone.y + corner);
      g.lineBetween(zone.x + zone.width, zone.y, zone.x + zone.width - corner, zone.y);
      g.lineBetween(zone.x + zone.width, zone.y, zone.x + zone.width, zone.y + corner);
      g.lineBetween(zone.x, zone.y + zone.height, zone.x + corner, zone.y + zone.height);
      g.lineBetween(zone.x, zone.y + zone.height, zone.x, zone.y + zone.height - corner);
      g.lineBetween(
        zone.x + zone.width,
        zone.y + zone.height,
        zone.x + zone.width - corner,
        zone.y + zone.height
      );
      g.lineBetween(
        zone.x + zone.width,
        zone.y + zone.height,
        zone.x + zone.width,
        zone.y + zone.height - corner
      );
    }
  }

  public update(time: number, deltaMs: number): void {
    const safeDelta = Math.min(deltaMs, 60);
    this.pulseClockMs += safeDelta;
    this.currentNowMs = time;
    this.stickyWarningBeepCooldownMs = Math.max(
      0,
      this.stickyWarningBeepCooldownMs - safeDelta
    );

    const moveInput = this.readMoveInput();

    if (this.runtimeMode === 'CPU_TRAINING') {
      this.updateLocalCpuTrainingFrame(time, safeDelta, moveInput);
      return;
    }

    this.updateOnlinePvpFrame(time, safeDelta, moveInput);
  }

  private getCachedLocalPredictionMovement(
    tankId: PvpTankId,
    upgMobility: number,
    abilityKind: PvpTankAbilityKind,
    abilityActiveRemainingMs: number
  ) {
    const activeSpeedBoost =
      abilityActiveRemainingMs > 0 &&
      (abilityKind === 'KINETIC_IMPULSE' || abilityKind === 'KINETIC_OVERDRIVE')
        ? 1
        : 0;
    const key = `${tankId}:${upgMobility}:${abilityKind}:${activeSpeedBoost}`;
    if (key !== this.cachedPredictionKey) {
      this.cachedPredictionKey = key;
      const upgrades: PvpUpgradeTiers = {
        ...INITIAL_PVP_UPGRADE_TIERS,
        mobility: upgMobility,
      };
      this.cachedPredictionMovement = resolvePvpPredictionMovement(
        tankId,
        upgrades,
        abilityKind,
        activeSpeedBoost ? abilityActiveRemainingMs : 0
      );
    }
    return this.cachedPredictionMovement;
  }

  private getCachedFireCooldownMultiplier(
    tankId: PvpTankId,
    upgFireRate: number,
    abilityKind: PvpTankAbilityKind,
    abilityActiveRemainingMs: number
  ): number {
    const overdriveOn =
      abilityActiveRemainingMs > 0 && abilityKind === 'KINETIC_OVERDRIVE' ? 1 : 0;
    const key = `${tankId}:${upgFireRate}:${overdriveOn}`;
    if (key !== this.cachedFireRateKey) {
      this.cachedFireRateKey = key;
      const derived = computePvpShipDerivedStats(tankId, {
        ...INITIAL_PVP_UPGRADE_TIERS,
        fireRate: upgFireRate,
      });
      const boost = overdriveOn
        ? derived.abilitySpec.fireRateMultiplier ?? 1
        : 1;
      this.cachedFireCooldownMult = derived.fireCooldownMultiplier / boost;
    }
    return this.cachedFireCooldownMult;
  }

  private updateOnlinePvpFrame(
    nowMs: number,
    safeDelta: number,
    rawMoveInput: { moveX: number; moveY: number }
  ): void {
    const moveInput = this.moveInputScratch;
    moveInput.moveX = quantizeMoveAxis(rawMoveInput.moveX);
    moveInput.moveY = quantizeMoveAxis(rawMoveInput.moveY);

    const instFps = safeDelta > 0.5 ? 1000 / safeDelta : 60;
    this.smoothedFps = this.smoothedFps * 0.9 + Math.min(240, instFps) * 0.1;

    const room = pvpClientService.getActiveRoom();
    const currentRoomId = room?.roomId ?? '';
    if (currentRoomId !== this.activeOnlineRoomId) {
      this.resetOnlineMatchState();
      this.activeOnlineRoomId = currentRoomId;
    }

    const rawState = (room?.state ?? null) as RawServerState | null;
    const localSessionId = room?.sessionId ?? '';
    const patchVersion = pvpClientService.getRawStatePatchCount();
    const currentPhase = rawState?.phase ?? '';
    const networkDiag = pvpClientService.getDiagnostics();

    if (currentPhase !== this.lastObservedOnlinePhase) {
      if (this.lastObservedOnlinePhase === 'IN_GAME' && currentPhase !== 'IN_GAME') {
        this.pendingInputs.length = 0;
        this.pendingStopConfirmMs = 0;
        this.pendingDashReplayDir = null;
      }
      this.lastObservedOnlinePhase = currentPhase;
    }

    this.seenShipIdsScratch.clear();

    // Reutilizar pool de obstáculos de meteoritos (0 asignaciones por frame)
    this.predictedMeteorObstacles.length = 0;
    let obstacleIdx = 0;
    this.meteoriteVisuals.forEach((m) => {
      if (m.hp <= 0) return;
      let slot = this.predictedMeteorObstaclePool[obstacleIdx];
      if (!slot) {
        slot = { id: m.id, x: m.sprite.x, y: m.sprite.y, radius: m.radius };
        this.predictedMeteorObstaclePool.push(slot);
      } else {
        slot.id = m.id;
        slot.x = m.sprite.x;
        slot.y = m.sprite.y;
        slot.radius = m.radius;
      }
      this.predictedMeteorObstacles.push(slot);
      obstacleIdx += 1;
    });

    if (rawState?.players?.forEach) {
      rawState.players.forEach((srv, sid) => {
        const sessionId = srv.sessionId || sid;
        this.seenShipIdsScratch.add(sessionId);

        const srvX = Number(srv.x ?? PVP_ARENA_WIDTH / 2);
        const srvY = Number(srv.y ?? PVP_ARENA_HEIGHT / 2);
        const srvVx = Number(srv.vx ?? 0);
        const srvVy = Number(srv.vy ?? 0);
        const srvHull = Number(srv.hullRotation ?? 0);
        const srvAim = Number(srv.aimAngle ?? 0);
        const alive = srv.alive !== false;
        const activeTankId = parseTankId(srv.activeTankId);
        const upgMobility = Number(srv.upgMobility ?? 0);
        const upgFireRate = Number(srv.upgFireRate ?? 0);
        const abilityKind = parseAbilityKind(srv.abilityKind);
        const abilityActiveRemainingMs = Number(srv.abilityActiveRemainingMs ?? 0);
        const srvDashBurst = Number(srv.dashBurstRemainingMs ?? 0);

        let local = this.renderShips.get(sessionId);
        if (!local) {
          local = {
            sessionId,
            slotIndex: Number(srv.slotIndex ?? 0),
            name: srv.name || 'Piloto',
            x: srvX,
            y: srvY,
            vx: srvVx,
            vy: srvVy,
            hullRotation: srvHull,
            aimAngle: srvAim,
            hp: Number(srv.hp ?? 120),
            maxHp: Number(srv.maxHp ?? 120),
            shield: Number(srv.shield ?? 0),
            maxShield: Number(srv.maxShield ?? 30),
            alive,
            inSafeZone: Boolean(srv.inSafeZone),
            spawnShieldRemainingMs: Number(srv.spawnShieldRemainingMs ?? 0),
            dashBurstRemainingMs: srvDashBurst,
            laserActiveRemainingMs: Number(srv.laserActiveRemainingMs ?? 0),
            laserReachPx:
              PVP_LASER_PARRY_CONFIG.baseReachPx +
              Number(srv.upgLaser ?? 0) * PVP_LASER_PARRY_CONFIG.reachBonusPerTierPx,
            parryWindowRemainingMs: Number(srv.parryWindowRemainingMs ?? 0),
            laserAimAngle: Number(srv.laserAimAngle ?? srvAim),
            abilityKind,
            abilityActiveRemainingMs,
            abilityShieldHp: Number(srv.abilityShieldHp ?? 0),
            abilityShieldMaxHp: Number(srv.abilityShieldMaxHp ?? 0),
            activeTankId,
            skinId:
              typeof srv.skinId === 'string' && srv.skinId
                ? srv.skinId
                : DEFAULT_SKIN_ID,
            trailId:
              typeof srv.trailId === 'string' && srv.trailId
                ? srv.trailId
                : DEFAULT_TRAIL_ID,
            selectedAmmo: parseAmmo(srv.selectedAmmo),
            upgMobility,
            upgFireRate,
            lastThrusterSparkMs: -Infinity,
            lastAfterimageMs: -Infinity,
          };
          this.renderShips.set(sessionId, local);

          if (sessionId === localSessionId) {
            this.localReconciler.reset({
              x: srvX,
              y: srvY,
              vx: srvVx,
              vy: srvVy,
              hullRotation: srvHull,
              aimAngle: srvAim,
              dashBurstRemainingMs: srvDashBurst,
            });
          } else {
            this.remoteInterpBuffer.reset();
            this.remoteInterpBuffer.pushSnapshot(
              nowMs,
              {
                x: srvX,
                y: srvY,
                vx: srvVx,
                vy: srvVy,
                hullRotation: srvHull,
                aimAngle: srvAim,
                alive,
                lastProcessedInputSeq: 0,
              },
              patchVersion
            );
          }
        } else {
          local.slotIndex = Number(srv.slotIndex ?? local.slotIndex);
          local.name = srv.name || local.name;
          local.hp = Number(srv.hp ?? local.hp);
          local.maxHp = Number(srv.maxHp ?? local.maxHp);
          local.shield = Number(srv.shield ?? local.shield);
          local.maxShield = Number(srv.maxShield ?? local.maxShield);
          local.alive = alive;
          local.inSafeZone = Boolean(srv.inSafeZone);
          local.spawnShieldRemainingMs = Number(srv.spawnShieldRemainingMs ?? 0);
          if (sessionId !== localSessionId) {
            local.dashBurstRemainingMs = srvDashBurst;
          }
          local.laserActiveRemainingMs = Number(srv.laserActiveRemainingMs ?? 0);
          local.laserReachPx =
            PVP_LASER_PARRY_CONFIG.baseReachPx +
            Number(srv.upgLaser ?? 0) * PVP_LASER_PARRY_CONFIG.reachBonusPerTierPx;
          local.parryWindowRemainingMs = Number(srv.parryWindowRemainingMs ?? 0);
          local.laserAimAngle = Number(srv.laserAimAngle ?? srvAim);
          local.abilityKind = abilityKind;
          local.abilityActiveRemainingMs = abilityActiveRemainingMs;
          local.abilityShieldHp = Number(srv.abilityShieldHp ?? 0);
          local.abilityShieldMaxHp = Number(srv.abilityShieldMaxHp ?? 0);
          local.activeTankId = activeTankId;
          if (typeof srv.skinId === 'string' && srv.skinId) {
            local.skinId = srv.skinId;
          }
          if (typeof srv.trailId === 'string' && srv.trailId) {
            local.trailId = srv.trailId;
          }
          local.selectedAmmo = parseAmmo(srv.selectedAmmo);
          local.upgMobility = upgMobility;
          local.upgFireRate = upgFireRate;

          if (sessionId === localSessionId) {
            const movement = this.getCachedLocalPredictionMovement(
              activeTankId,
              upgMobility,
              abilityKind,
              abilityActiveRemainingMs
            );
            const auth = this.serverAuthScratch;
            auth.x = srvX;
            auth.y = srvY;
            auth.vx = srvVx;
            auth.vy = srvVy;
            auth.hullRotation = srvHull;
            auth.aimAngle = srvAim;
            auth.alive = alive;
            auth.lastProcessedInputSeq = Number(srv.lastProcessedInputSeq ?? 0);
            auth.dashBurstRemainingMs = srvDashBurst;
            this.localReconciler.update(
              local,
              auth,
              patchVersion,
              this.pendingInputs,
              moveInput.moveX,
              moveInput.moveY,
              this.lastAimAngle,
              safeDelta,
              movement,
              rawState.phase === 'IN_GAME',
              this.predictedMeteorObstacles
            );
          } else {
            const snap = this.remoteSnapScratch;
            snap.x = srvX;
            snap.y = srvY;
            snap.vx = srvVx;
            snap.vy = srvVy;
            snap.hullRotation = srvHull;
            snap.aimAngle = srvAim;
            snap.alive = alive;
            snap.lastProcessedInputSeq = 0;
            this.remoteInterpBuffer.pushSnapshot(nowMs, snap, patchVersion);
            this.remoteInterpBuffer.sample(
              nowMs,
              networkDiag.jitterMs,
              safeDelta,
              local
            );
          }
        }
      });
    }

    this.pruneRemovedShips();

    const localShip = localSessionId
      ? this.renderShips.get(localSessionId)
      : undefined;
    if (localShip) {
      this.updateCameraAndAim(localShip, moveInput, nowMs);
    }

    if (
      (rawState?.phase === 'IN_GAME' || rawState?.phase === 'ROUND_PAUSE') &&
      localShip
    ) {
      const firing =
        rawState.phase === 'IN_GAME'
          ? this.pointerDown || this.touchFiring
          : false;
      const quantizedAim = quantizeAimRad(this.lastAimAngle);

      const wasMoving = this.lastSentMoveX !== 0 || this.lastSentMoveY !== 0;
      const isMoving = moveInput.moveX !== 0 || moveInput.moveY !== 0;
      const stopTransition = (wasMoving || this.lastSentFiring) && !isMoving && !firing;
      const startTransition = !wasMoving && isMoving;
      const isTouchInputMode =
        this.touchControlActive || this.mobileAimReticleEnabled;
      const axisThreshold = isTouchInputMode
        ? TOUCH_AXIS_EDGE_THRESHOLD
        : INPUT_AXIS_EDGE_THRESHOLD;
      const rawAxisStepChanged =
        Math.abs(moveInput.moveX - this.lastSentMoveX) >= axisThreshold ||
        Math.abs(moveInput.moveY - this.lastSentMoveY) >= axisThreshold;
      const axisStepChanged =
        rawAxisStepChanged &&
        (!isTouchInputMode ||
          nowMs - this.lastAxisEdgeSentAtMs >= TOUCH_AXIS_EDGE_MIN_SPACING_MS);
      const firingChanged = firing !== this.lastSentFiring;
      const aimChanged = Math.abs(quantizedAim - this.lastSentAimAngle) >= 0.012;

      const isSignificantEdge =
        stopTransition || startTransition || firingChanged || axisStepChanged;

      // Temporizador de confirmación redundante de parada (0,0) tras 45 ms
      let stopConfirmDue = false;
      if (this.pendingStopConfirmMs > 0) {
        if (isMoving || firing) {
          this.pendingStopConfirmMs = 0;
        } else {
          this.pendingStopConfirmMs -= safeDelta;
          if (this.pendingStopConfirmMs <= 0) {
            this.pendingStopConfirmMs = 0;
            stopConfirmDue = true;
          }
        }
      }

      const activeInput = isMoving || firing || aimChanged;
      const targetCadenceMs = activeInput
        ? INPUT_SEND_INTERVAL_MS
        : INPUT_IDLE_KEEPALIVE_MS;

      this.inputSendAccumulatorMs += safeDelta;
      if (
        isSignificantEdge ||
        stopConfirmDue ||
        this.inputSendAccumulatorMs >= targetCadenceMs
      ) {
        const dtChunk = Math.max(8, Math.min(60, this.inputSendAccumulatorMs));
        this.inputSendAccumulatorMs = 0;
        if (axisStepChanged) {
          this.lastAxisEdgeSentAtMs = nowMs;
        }
        this.lastSentMoveX = moveInput.moveX;
        this.lastSentMoveY = moveInput.moveY;
        this.lastSentAimAngle = quantizedAim;
        this.lastSentFiring = firing;
        if (stopTransition) {
          this.pendingStopConfirmMs = INPUT_STOP_CONFIRM_DELAY_MS;
        }

        this.inputSeq += 1;
        pvpClientService.sendInput({
          seq: this.inputSeq,
          moveX: moveInput.moveX,
          moveY: moveInput.moveY,
          aimAngle: quantizedAim,
          firing,
        });

        if (rawState.phase === 'IN_GAME' && localShip.alive) {
          const dashDir = this.pendingDashReplayDir;
          this.pendingDashReplayDir = null;
          pushPvpPendingInput(this.pendingInputs, {
            seq: this.inputSeq,
            moveX: moveInput.moveX,
            moveY: moveInput.moveY,
            aimAngle: quantizedAim,
            dtMs: dtChunk,
            dashDirX: dashDir?.dirX,
            dashDirY: dashDir?.dirY,
          });
        }
      }

      // Retroalimentación visual instantánea de retroceso al disparar localmente
      // (100% cosmética; el proyectil y el daño siguen siendo 100% autoritativos en el servidor)
      const isChargingDevastator =
        localShip.abilityActiveRemainingMs > 0 &&
        localShip.abilityKind === 'DEVASTATOR_CANNON';
      if (
        rawState.phase === 'IN_GAME' &&
        (this.pointerDown || this.touchFiring) &&
        localShip.alive &&
        !localShip.inSafeZone &&
        !isChargingDevastator
      ) {
        const ammoCfg = PVP_AMMO_CONFIGS[localShip.selectedAmmo];
        const fireCooldownMult = this.getCachedFireCooldownMultiplier(
          localShip.activeTankId,
          localShip.upgFireRate,
          localShip.abilityKind,
          localShip.abilityActiveRemainingMs
        );
        const estCooldownMs = Math.max(
          85,
          ammoCfg.fireCooldownMs * fireCooldownMult
        );
        if (nowMs - this.lastLocalPredictedShotMs >= estCooldownMs) {
          this.lastLocalPredictedShotMs = nowMs;
          this.triggerShipBarrelRecoil(localShip.sessionId, localShip.activeTankId);
          const muzzleX =
            localShip.x + Math.cos(this.lastAimAngle) * (PVP_PLAYER_RADIUS + 16);
          const muzzleY =
            localShip.y + Math.sin(this.lastAimAngle) * (PVP_PLAYER_RADIUS + 16);
          this.vfxSystem.spawnMuzzleFlash(
            muzzleX,
            muzzleY,
            this.lastAimAngle,
            ammoCfg.colorHex,
            nowMs
          );
        }
      }
    }

    // Reportar telemetría ligera al servicio de diagnóstico cada 500 ms (sin re-render si el panel está cerrado)
    this.telemetryReportAccumulatorMs += safeDelta;
    if (this.telemetryReportAccumulatorMs >= TELEMETRY_REPORT_INTERVAL_MS) {
      this.telemetryReportAccumulatorMs = 0;
      const recTel = this.localReconciler.getTelemetry();
      pvpClientService.reportSceneTelemetry({
        fps: this.smoothedFps,
        positionCorrections: recTel.positionCorrections,
        hardSnaps: recTel.hardSnaps,
        lastCorrectionPx: recTel.lastCorrectionPx,
        pendingInputsCount: this.pendingInputs.length,
        remoteInterpDelayMs: this.remoteInterpBuffer.getCurrentDelayMs(),
      });
    }

    this.drawSafeZonesOverlay(rawState?.phase === 'ROUND_PAUSE');
    this.updateCoverBlocksAnimation(safeDelta, nowMs);
    this.renderUnifiedFrame(rawState, localSessionId, nowMs, safeDelta, false, 1);
  }

  private updateLocalCpuTrainingFrame(
    nowMs: number,
    safeDelta: number,
    moveInput: { moveX: number; moveY: number }
  ): void {
    const localSessionId = PVP_LOCAL_HUMAN_SESSION_ID;
    const preState = localPvpTrainingService.getSimulationState();
    const preHuman = preState?.players.get(localSessionId);

    if (preHuman) {
      this.resolveLocalAimAngle(preHuman.x, preHuman.y, moveInput);
    }

    if (preState?.phase === 'IN_GAME' || preState?.phase === 'ROUND_PAUSE') {
      this.inputSeq += 1;
      localPvpTrainingService.sendInput({
        seq: this.inputSeq,
        moveX: moveInput.moveX,
        moveY: moveInput.moveY,
        aimAngle: this.lastAimAngle,
        firing:
          preState.phase === 'IN_GAME'
            ? this.pointerDown || this.touchFiring
            : false,
      });
    }

    localPvpTrainingService.stepFrame(safeDelta);

    const simState = localPvpTrainingService.getSimulationState();
    const renderAlpha = localPvpTrainingService.getRenderAlpha();
    this.seenShipIdsScratch.clear();

    if (simState) {
      simState.players.forEach((ship, sid) => {
        this.seenShipIdsScratch.add(sid);
        const prevPose = localPvpTrainingService.getPrevShipPose(sid);

        // Interpolación fluida 60/120 FPS entre ticks fijos (30 Hz) sin alterar la simulación
        let renderX = ship.x;
        let renderY = ship.y;
        let renderHull = ship.hullRotation;
        let renderAim =
          sid === localSessionId && simState.phase === 'IN_GAME' && ship.alive
            ? this.lastAimAngle
            : ship.aimAngle;

        if (prevPose && prevPose.alive === ship.alive) {
          const jumpDistSq =
            (ship.x - prevPose.x) * (ship.x - prevPose.x) +
            (ship.y - prevPose.y) * (ship.y - prevPose.y);
          if (jumpDistSq <= 180 * 180) {
            renderX = prevPose.x + (ship.x - prevPose.x) * renderAlpha;
            renderY = prevPose.y + (ship.y - prevPose.y) * renderAlpha;
            renderHull = lerpAngleRad(
              prevPose.hullRotation,
              ship.hullRotation,
              renderAlpha
            );
            if (sid !== localSessionId) {
              renderAim = lerpAngleRad(
                prevPose.aimAngle,
                ship.aimAngle,
                renderAlpha
              );
            }
          }
        }

        let renderShip = this.renderShips.get(sid);
        if (!renderShip) {
          renderShip = {
            sessionId: ship.sessionId,
            slotIndex: ship.slotIndex,
            name: ship.name,
            x: renderX,
            y: renderY,
            vx: ship.vx,
            vy: ship.vy,
            hullRotation: renderHull,
            aimAngle: renderAim,
            hp: ship.hp,
            maxHp: ship.maxHp,
            shield: ship.shield,
            maxShield: ship.maxShield,
            alive: ship.alive,
            inSafeZone: ship.inSafeZone,
            spawnShieldRemainingMs: ship.spawnShieldRemainingMs,
            dashBurstRemainingMs: ship.dashBurstRemainingMs,
            laserActiveRemainingMs: ship.laserActiveRemainingMs,
            laserReachPx: ship.derived.laserReachPx,
            parryWindowRemainingMs: ship.parryWindowRemainingMs,
            laserAimAngle: ship.laserAimAngle,
            abilityKind: ship.abilityKind,
            abilityActiveRemainingMs: ship.abilityActiveRemainingMs,
            abilityShieldHp: ship.abilityShieldHp,
            abilityShieldMaxHp: ship.abilityShieldMaxHp,
            activeTankId: ship.activeTankId,
            skinId:
              sid === localSessionId
                ? playerCosmeticStore.getEquippedSkinId()
                : DEFAULT_SKIN_ID,
            trailId:
              sid === localSessionId
                ? playerCosmeticStore.getEquippedTrailId()
                : DEFAULT_TRAIL_ID,
            selectedAmmo: ship.selectedAmmo,
            upgMobility: ship.activeUpgrades.mobility,
            upgFireRate: ship.activeUpgrades.fireRate,
            lastThrusterSparkMs: -Infinity,
            lastAfterimageMs: -Infinity,
          };
          this.renderShips.set(sid, renderShip);
        } else {
          renderShip.slotIndex = ship.slotIndex;
          renderShip.name = ship.name;
          renderShip.x = renderX;
          renderShip.y = renderY;
          renderShip.vx = ship.vx;
          renderShip.vy = ship.vy;
          renderShip.hullRotation = renderHull;
          renderShip.aimAngle = renderAim;
          renderShip.hp = ship.hp;
          renderShip.maxHp = ship.maxHp;
          renderShip.shield = ship.shield;
          renderShip.maxShield = ship.maxShield;
          renderShip.alive = ship.alive;
          renderShip.inSafeZone = ship.inSafeZone;
          renderShip.spawnShieldRemainingMs = ship.spawnShieldRemainingMs;
          renderShip.dashBurstRemainingMs = ship.dashBurstRemainingMs;
          renderShip.laserActiveRemainingMs = ship.laserActiveRemainingMs;
          renderShip.laserReachPx = ship.derived.laserReachPx;
          renderShip.parryWindowRemainingMs = ship.parryWindowRemainingMs;
          renderShip.laserAimAngle = ship.laserAimAngle;
          renderShip.abilityKind = ship.abilityKind;
          renderShip.abilityActiveRemainingMs = ship.abilityActiveRemainingMs;
          renderShip.abilityShieldHp = ship.abilityShieldHp;
          renderShip.abilityShieldMaxHp = ship.abilityShieldMaxHp;
          renderShip.activeTankId = ship.activeTankId;
          renderShip.selectedAmmo = ship.selectedAmmo;
          renderShip.upgMobility = ship.activeUpgrades.mobility;
          renderShip.upgFireRate = ship.activeUpgrades.fireRate;
        }
      });
    }

    this.pruneRemovedShips();

    const localShip = this.renderShips.get(localSessionId);
    if (localShip) {
      this.updateCameraAndAim(localShip, moveInput, nowMs);
    }

    const rawState: RawServerState | null = simState
      ? {
          phase: simState.phase,
          projectiles: simState.projectiles,
          meteorites: simState.meteorites,
        }
      : null;

    this.drawSafeZonesOverlay(simState?.phase === 'ROUND_PAUSE');
    this.updateCoverBlocksAnimation(safeDelta, nowMs);
    this.renderUnifiedFrame(
      rawState,
      localSessionId,
      nowMs,
      safeDelta,
      true,
      renderAlpha
    );
  }

  private pruneRemovedShips(): void {
    this.renderShips.forEach((_ship, sid) => {
      if (!this.seenShipIdsScratch.has(sid)) {
        this.renderShips.delete(sid);
        this.shipEntities.get(sid)?.destroy();
        this.shipEntities.delete(sid);
        this.shipAppliedTank.delete(sid);
        this.shipAppliedSkin.delete(sid);
        this.shipLabels.get(sid)?.destroy();
        this.shipLabels.delete(sid);
      }
    });
  }

  private resolveLocalAimAngle(
    originX: number,
    originY: number,
    moveInput: { moveX: number; moveY: number }
  ): { aimWorldX: number; aimWorldY: number } {
    if (this.runtimeMode === 'CPU_TRAINING' && this.mobileTargetLock.hasLock()) {
      this.activeLockedTarget = this.mobileTargetLock.resolve(
        originX,
        originY,
        this.collectCpuLockableCandidates()
      );
      if (this.activeLockedTarget) {
        this.lastAimAngle = Math.atan2(
          this.activeLockedTarget.y - originY,
          this.activeLockedTarget.x - originX
        );
        return {
          aimWorldX: this.activeLockedTarget.x,
          aimWorldY: this.activeLockedTarget.y,
        };
      }
    } else {
      this.activeLockedTarget = null;
    }

    if (this.touchControlActive) {
      const touchAimMag = Math.hypot(this.touchAimX, this.touchAimY);
      const touchMoveMag = Math.hypot(moveInput.moveX, moveInput.moveY);
      if (touchAimMag > 0.14) {
        this.lastAimAngle = Math.atan2(this.touchAimY, this.touchAimX);
      } else if (!this.touchFiring && touchMoveMag > 0.25) {
        this.lastAimAngle = Math.atan2(moveInput.moveY, moveInput.moveX);
      }
      return {
        aimWorldX: originX + Math.cos(this.lastAimAngle) * 260,
        aimWorldY: originY + Math.sin(this.lastAimAngle) * 260,
      };
    }

    const pointer = this.input.activePointer;
    const worldPt = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
    this.lastAimAngle = Math.atan2(worldPt.y - originY, worldPt.x - originX);
    return { aimWorldX: worldPt.x, aimWorldY: worldPt.y };
  }

  private updateCameraAndAim(
    localShip: RenderShipState,
    moveInput: { moveX: number; moveY: number },
    nowMs: number
  ): void {
    const { aimWorldX, aimWorldY } = this.resolveLocalAimAngle(
      localShip.x,
      localShip.y,
      moveInput
    );

    if (!this.cameraInitialized) {
      this.cameraInitialized = true;
      this.cameraSystem.centerOnPositionImmediately(localShip);
    }

    this.cameraInputScratch.moveX = moveInput.moveX;
    this.cameraInputScratch.moveY = moveInput.moveY;
    this.cameraInputScratch.aimWorldX = aimWorldX;
    this.cameraInputScratch.aimWorldY = aimWorldY;
    this.cameraInputScratch.timestamp = nowMs;
    this.cameraSystem.updateForTargetPosition(
      localShip,
      this.cameraInputScratch,
      localShip.alive ? 1 : 0.25
    );
  }

  private readMoveInput(): { moveX: number; moveY: number } {
    if (this.isTextInputFocused()) return { moveX: 0, moveY: 0 };
    let moveX = 0;
    let moveY = 0;
    if (this.keys.a?.isDown || this.keys.left?.isDown) moveX -= 1;
    if (this.keys.d?.isDown || this.keys.right?.isDown) moveX += 1;
    if (this.keys.w?.isDown || this.keys.up?.isDown) moveY -= 1;
    if (this.keys.s?.isDown || this.keys.down?.isDown) moveY += 1;

    if (moveX !== 0 || moveY !== 0) {
      this.touchControlActive = false;
    }

    const touchMag = Math.hypot(this.touchMoveX, this.touchMoveY);
    if (touchMag > 0.08) {
      moveX = this.touchMoveX;
      moveY = this.touchMoveY;
    }

    return { moveX, moveY };
  }

  private ensureShipEntity(
    ship: RenderShipState,
    isLocal: boolean,
    nowMs: number
  ): PlayerEntity {
    let entity = this.shipEntities.get(ship.sessionId);
    const appliedTank = this.shipAppliedTank.get(ship.sessionId);
    const appliedSkin = this.shipAppliedSkin.get(ship.sessionId);
    const targetSkin =
      ship.skinId ||
      (isLocal ? playerCosmeticStore.getEquippedSkinId() : DEFAULT_SKIN_ID);

    if (!entity) {
      const baseSpec = getPvpTankEvolutionSpec(ship.activeTankId, isLocal);
      const spec =
        targetSkin !== DEFAULT_SKIN_ID
          ? {
              ...baseSpec,
              hull: applySkinPaletteToHullSpec(baseSpec.hull, targetSkin),
            }
          : baseSpec;
      entity = new PlayerEntity(
        this,
        ship.sessionId,
        { x: ship.x, y: ship.y },
        spec.hull,
        spec.weaponLoadout.mounts
      );
      this.shipEntities.set(ship.sessionId, entity);
      this.shipAppliedTank.set(ship.sessionId, ship.activeTankId);
      this.shipAppliedSkin.set(ship.sessionId, targetSkin);
    } else if (appliedTank !== ship.activeTankId || appliedSkin !== targetSkin) {
      const tankChanged = appliedTank !== ship.activeTankId;
      const baseSpec = getPvpTankEvolutionSpec(ship.activeTankId, isLocal);
      const spec =
        targetSkin !== DEFAULT_SKIN_ID
          ? {
              ...baseSpec,
              hull: applySkinPaletteToHullSpec(baseSpec.hull, targetSkin),
            }
          : baseSpec;
      entity.applyEvolutionVisuals(spec, nowMs);
      this.shipAppliedTank.set(ship.sessionId, ship.activeTankId);
      this.shipAppliedSkin.set(ship.sessionId, targetSkin);
      if (tankChanged) {
        const tankMeta = PVP_TANK_SPECS[ship.activeTankId];
        this.vfxSystem.spawnEvolutionBurst(
          ship.x,
          ship.y,
          spec.hull.strokeColor,
          tankMeta?.name ?? ship.activeTankId,
          isLocal,
          nowMs
        );
        this.tryPlayAudioKey(TANK_AUDIO_ASSETS.UI_LEVEL_UP_CHIME.key, {
          volume: isLocal ? 0.56 : 0.3,
        });
      }
    }

    return entity;
  }

  private triggerShipBarrelRecoil(sessionId: string, tankId: PvpTankId): void {
    const entity = this.shipEntities.get(sessionId);
    if (!entity) return;
    const isLocal = this.isLocalSessionId(sessionId);
    const spec = getPvpTankEvolutionSpec(tankId, isLocal);
    for (let i = 0; i < spec.weaponLoadout.mounts.length; i += 1) {
      const mount = spec.weaponLoadout.mounts[i];
      entity.applyVisualBarrelRecoil(
        mount.slotId,
        Math.min(10, Math.max(4, mount.recoilDistance))
      );
    }
  }

  private isLocalSessionId(sessionId: string): boolean {
    if (this.runtimeMode === 'CPU_TRAINING') {
      return sessionId === PVP_LOCAL_HUMAN_SESSION_ID;
    }
    return sessionId === (pvpClientService.getActiveRoom()?.sessionId ?? '');
  }

  private renderUnifiedFrame(
    rawState: RawServerState | null,
    localSessionId: string,
    nowMs: number,
    deltaMs: number,
    isCpuTraining: boolean,
    cpuRenderAlpha: number
  ): void {
    this.vfxSystem.beginFrame();
    this.afterimageGraphics.clear();
    this.projectileGraphics.clear();
    this.shipHudGraphics.clear();

    // 0. Estelas geométricas del Dash [SHIFT] e Impulso Cinético [ESPACIO]
    this.renderDashAfterimages(nowMs);

    // 0B. Meteoritos destructibles del espacio exterior (Online PvP y CPU Training)
    this.renderMeteorites(rawState, nowMs, deltaMs, isCpuTraining);

    // 1. Proyectiles unificados con estelas direccionales (estilo ProjectileEntity / OnlineArenaScene)
    this.renderProjectiles(rawState, deltaMs, isCpuTraining, cpuRenderAlpha);

    // 2. Naves reales mediante PlayerEntity + escudos, habilidades [ESPACIO], parry, láser y barras tácticas
    this.renderShips.forEach((ship) => {
      const isLocal = ship.sessionId === localSessionId;
      const entity = this.ensureShipEntity(ship, isLocal, nowMs);
      const container = entity.getContainer();

      let label = this.shipLabels.get(ship.sessionId);
      if (!label) {
        label = this.add
          .text(ship.x, ship.y - 46, ship.name, {
            fontFamily: '"JetBrains Mono", ui-monospace, monospace',
            fontSize: '12px',
            fontStyle: 'bold',
            color: isLocal ? '#67e8f9' : '#fda4af',
            stroke: '#020617',
            strokeThickness: 3.5,
          })
          .setOrigin(0.5)
          .setDepth(27);
        this.shipLabels.set(ship.sessionId, label);
      }

      if (!ship.alive) {
        container.setVisible(false);
        label.setVisible(false);
        return;
      }

      container.setVisible(true);
      entity.setPosition(ship.x, ship.y);
      entity.setHullRotation(ship.hullRotation);
      entity.setAimAngle(ship.aimAngle);
      entity.setHullDamageRatio(
        ship.maxHp > 0 ? ship.hp / ship.maxHp : 1
      );
      entity.updateVisualEffects(deltaMs, nowMs);

      if (label.text !== ship.name) {
        label.setText(ship.name);
      }
      label.setPosition(ship.x, ship.y - 46);
      label.setVisible(true);

      // Estela notoria de siluetas fantasma durante Dash [SHIFT] o Impulso Cinético
      const isDashingNow = ship.dashBurstRemainingMs > 0;
      const isKineticSpeedActive =
        ship.abilityActiveRemainingMs > 0 &&
        (ship.abilityKind === 'KINETIC_IMPULSE' ||
          ship.abilityKind === 'KINETIC_OVERDRIVE');

      const isMobileVfxBudget =
        this.mobileAimReticleEnabled || this.touchControlActive;
      const afterimageInterval = isDashingNow
        ? isMobileVfxBudget
          ? 38
          : 26
        : isMobileVfxBudget
          ? 85
          : 62;

      if (
        (isDashingNow || isKineticSpeedActive) &&
        nowMs - ship.lastAfterimageMs >= afterimageInterval
      ) {
        ship.lastAfterimageMs = nowMs;
        this.spawnDashAfterimage(
          ship.x,
          ship.y,
          ship.hullRotation,
          PVP_PLAYER_RADIUS,
          isDashingNow
            ? isLocal
              ? 0x34d399
              : 0xfb7185
            : 0x38bdf8,
          isDashingNow ? 240 : 185,
          nowMs
        );
      }

      // Chispas de propulsión (intensificadas durante Dash o Sobrecarga Cinética)
      const speedSq = ship.vx * ship.vx + ship.vy * ship.vy;
      const sparkInterval = isDashingNow
        ? isMobileVfxBudget
          ? 34
          : 20
        : isKineticSpeedActive
          ? isMobileVfxBudget
            ? 48
            : 32
          : isMobileVfxBudget
            ? 88
            : 58;
      if (speedSq > 250 * 250 && nowMs - ship.lastThrusterSparkMs >= sparkInterval) {
        ship.lastThrusterSparkMs = nowMs;
        const speed = Math.sqrt(speedSq);
        const rearX = -ship.vx / speed;
        const rearY = -ship.vy / speed;
        this.vfxSystem.spawnThrusterSpark(
          ship.x + rearX * (PVP_PLAYER_RADIUS * 0.85),
          ship.y + rearY * (PVP_PLAYER_RADIUS * 0.85),
          rearX * (isDashingNow ? 185 : 95 + Math.random() * 60),
          rearY * (isDashingNow ? 185 : 95 + Math.random() * 60),
          isDashingNow ? 0x6ee7b7 : isLocal ? 0x38bdf8 : 0xfb7185,
          isDashingNow ? 4.4 : speed > 440 ? 3.2 : 2.2,
          isDashingNow ? 280 : 210,
          nowMs
        );
      }

      // Visuales en tiempo real de las 4 habilidades especiales de tanque ([ESPACIO])
      if (ship.abilityActiveRemainingMs > 0) {
        this.renderActiveTankAbilityVisual(ship, nowMs);
      }

      // Escudo energético pasivo octogonal oficial de Geometric Arena
      if (ship.shield > 0) {
        this.vfxSystem.drawTankEnergyShield(
          ship,
          PVP_PLAYER_RADIUS - 4,
          ship.shield,
          ship.maxShield,
          nowMs
        );
      }

      // Escudo de zona segura o invulnerabilidad breve al reanudar ronda
      if (ship.spawnShieldRemainingMs > 0 || ship.inSafeZone) {
        const ringColor = ship.inSafeZone ? 0x34d399 : 0xfef08a;
        this.shipHudGraphics.lineStyle(2.4, ringColor, 0.82);
        this.shipHudGraphics.strokeCircle(ship.x, ship.y, PVP_PLAYER_RADIUS + 14);
      }

      // Ventana activa de Parry (postura hexagonal dorada de OnlineVfxSystem)
      if (ship.parryWindowRemainingMs > 0) {
        this.vfxSystem.drawTankParryWindow(ship, PVP_PLAYER_RADIUS, nowMs);
      }

      // Arco de barrido láser cuerpo a cuerpo activo
      if (ship.laserActiveRemainingMs > 0) {
        const isParryActive = ship.parryWindowRemainingMs > 0;
        const reach = ship.laserReachPx || PVP_LASER_PARRY_CONFIG.baseReachPx;
        const halfArc = PVP_LASER_PARRY_CONFIG.baseArcHalfAngleRad;
        const arcColor = isParryActive
          ? 0xfef08a
          : isLocal
            ? 0x22d3ee
            : 0xf43f5e;
        this.shipHudGraphics.fillStyle(arcColor, isParryActive ? 0.2 : 0.14);
        this.shipHudGraphics.slice(
          ship.x,
          ship.y,
          reach,
          ship.laserAimAngle - halfArc,
          ship.laserAimAngle + halfArc,
          false
        );
        this.shipHudGraphics.fillPath();
        this.shipHudGraphics.lineStyle(3.2, arcColor, 0.92);
        this.shipHudGraphics.beginPath();
        this.shipHudGraphics.arc(
          ship.x,
          ship.y,
          reach,
          ship.laserAimAngle - halfArc,
          ship.laserAimAngle + halfArc,
          false
        );
        this.shipHudGraphics.strokePath();
      }

      // Barras tácticas compactas de casco y escudo bajo la nave
      const barW = 54;
      const barH = 5;
      const barX = ship.x - barW / 2;
      const barY = ship.y + 33;
      const hpRatio = Math.max(0, Math.min(1, ship.hp / Math.max(1, ship.maxHp)));
      this.shipHudGraphics.fillStyle(0x020617, 0.88);
      this.shipHudGraphics.fillRect(barX - 1, barY - 1, barW + 2, barH + 2);
      this.shipHudGraphics.fillStyle(isLocal ? 0x34d399 : 0xf43f5e, 1);
      this.shipHudGraphics.fillRect(barX, barY, barW * hpRatio, barH);

      if (ship.maxShield > 0) {
        const shRatio = Math.max(
          0,
          Math.min(1, ship.shield / Math.max(1, ship.maxShield))
        );
        const shY = barY + barH + 2;
        this.shipHudGraphics.fillStyle(0x020617, 0.88);
        this.shipHudGraphics.fillRect(barX - 1, shY - 1, barW + 2, 4);
        this.shipHudGraphics.fillStyle(0x38bdf8, 1);
        this.shipHudGraphics.fillRect(barX, shY, barW * shRatio, 3);
      }

      // Barra dorada-esmeralda adicional si el Escudo de Energía [ESPACIO] está activo
      if (ship.abilityShieldHp > 0 && ship.abilityShieldMaxHp > 0) {
        const abRatio = Math.max(
          0,
          Math.min(1, ship.abilityShieldHp / ship.abilityShieldMaxHp)
        );
        const abY = barY + barH + 7;
        this.shipHudGraphics.fillStyle(0x020617, 0.9);
        this.shipHudGraphics.fillRect(barX - 1, abY - 1, barW + 2, 4);
        this.shipHudGraphics.fillStyle(0x34d399, 1);
        this.shipHudGraphics.fillRect(barX, abY, barW * abRatio, 3);
      }
    });

    if (this.targetLockGraphics) {
      const localShipForLock = localSessionId
        ? this.renderShips.get(localSessionId)
        : undefined;
      drawMobileTargetLockReticle(
        this.targetLockGraphics,
        localShipForLock?.x ?? 0,
        localShipForLock?.y ?? 0,
        this.runtimeMode === 'CPU_TRAINING' && localShipForLock?.alive
          ? this.activeLockedTarget
          : null,
        nowMs,
        0x22d3ee
      );
    }

    if (this.mobileAimReticleGraphics) {
      const localShipForAim = localSessionId
        ? this.renderShips.get(localSessionId)
        : undefined;
      const showMobileAim = shouldShowPvpMobileAimReticle({
        runtimeMode: this.runtimeMode,
        mobileReticleEnabled: this.mobileAimReticleEnabled,
        phase: rawState?.phase ?? '',
        localShipAlive: Boolean(localShipForAim?.alive),
        localShipInSafeZone: Boolean(localShipForAim?.inSafeZone),
      });

      if (!showMobileAim || !localShipForAim) {
        this.mobileAimReticleGraphics.clear();
      } else {
        let opponentTarget: { x: number; y: number; radius: number } | null = null;
        this.renderShips.forEach((candidate, sid) => {
          if (opponentTarget || sid === localSessionId || !candidate.alive) {
            return;
          }
          this.mobileAimOpponentScratch.x = candidate.x;
          this.mobileAimOpponentScratch.y = candidate.y;
          this.mobileAimOpponentScratch.radius = PVP_PLAYER_RADIUS;
          opponentTarget = this.mobileAimOpponentScratch;
        });

        const isAimingActively =
          Math.hypot(this.touchAimX, this.touchAimY) >= 0.14;
        const maxRange =
          isAimingActively || this.touchFiring
            ? PVP_MOBILE_AIM_ACTIVE_RANGE_PX
            : PVP_MOBILE_AIM_IDLE_RANGE_PX;

        const ray = computePvpMobileAimRay(
          localShipForAim.x,
          localShipForAim.y,
          this.lastAimAngle,
          maxRange,
          localShipForAim.selectedAmmo,
          this.predictedMeteorObstacles,
          opponentTarget,
          this.mobileAimRayScratch
        );

        drawPvpMobileAimReticle(this.mobileAimReticleGraphics, {
          ray,
          aimAngle: this.lastAimAngle,
          selectedAmmo: localShipForAim.selectedAmmo,
          isAimingActively,
          isFiring: this.touchFiring,
          nowMs,
        });
      }
    }

    this.vfxSystem.finishFrame(nowMs, deltaMs);
  }

  private renderMeteorites(
    rawState: RawServerState | null,
    nowMs: number,
    deltaMs: number,
    isCpuTraining: boolean
  ): void {
    const seen = this.seenMeteoriteIdsScratch;
    seen.clear();
    const lerpAlpha = isCpuTraining ? 1 : Math.min(1, deltaMs * 0.016);

    if (rawState?.meteorites?.forEach) {
      rawState.meteorites.forEach((m, key) => {
        const id = m.id || key;
        seen.add(id);

        const x = Number(m.x ?? 0);
        const y = Number(m.y ?? 0);
        const rotation = Number(m.rotation ?? 0);
        const radius = Number(m.radius ?? 23);
        const hp = Number(m.hp ?? 44);
        const maxHp = Math.max(1, Number(m.maxHp ?? 44));
        const color: 'BROWN' | 'GREY' = m.color === 'GREY' ? 'GREY' : 'BROWN';
        const rawTier = m.tier || 'MED';
        const tierKey =
          rawTier === 'BIG' || rawTier === 'MED' || rawTier === 'SMALL' || rawTier === 'TINY'
            ? rawTier
            : 'MED';

        let visual = this.meteoriteVisuals.get(id);
        if (!visual) {
          const texKey = getMeteoriteTextureKey(m.variantKey || 'meteorBrown_med1');
          const sprite = this.add.image(x, y, texKey);
          sprite.setDepth(12);
          sprite.setScale(METEORITE_TIER_STATS[tierKey].displayScale);
          sprite.setRotation(rotation);
          visual = {
            id,
            sprite,
            color,
            radius,
            hp,
            maxHp,
            hitFlashUntilMs: 0,
          };
          this.meteoriteVisuals.set(id, visual);
        } else {
          if (hp < visual.hp && hp > 0) {
            visual.sprite.setTint(0xf8fafc).setTintMode(Phaser.TintModes.FILL);
            visual.hitFlashUntilMs = nowMs + 75;
          }
          visual.hp = hp;
          visual.maxHp = maxHp;
          visual.radius = radius;
          visual.color = color;
          if (lerpAlpha >= 1) {
            visual.sprite.setPosition(x, y);
            visual.sprite.setRotation(rotation);
          } else {
            visual.sprite.x = Phaser.Math.Linear(visual.sprite.x, x, lerpAlpha);
            visual.sprite.y = Phaser.Math.Linear(visual.sprite.y, y, lerpAlpha);
            visual.sprite.setRotation(
              lerpAngleRad(visual.sprite.rotation, rotation, lerpAlpha)
            );
          }
          if (visual.hitFlashUntilMs > 0 && nowMs >= visual.hitFlashUntilMs) {
            visual.hitFlashUntilMs = 0;
            visual.sprite.clearTint().setTintMode(Phaser.TintModes.MULTIPLY);
          }
        }

        if (hp < maxHp) {
          const ratio = Math.max(0, Math.min(1, hp / maxHp));
          const w = Math.max(28, radius * 1.5);
          const h = 4;
          const bx = visual.sprite.x - w / 2;
          const by = visual.sprite.y + radius + 9;
          this.shipHudGraphics.fillStyle(0x020617, 0.86);
          this.shipHudGraphics.fillRect(bx - 1, by - 1, w + 2, h + 2);
          this.shipHudGraphics.fillStyle(
            color === 'GREY' ? 0x38bdf8 : 0xf59e0b,
            0.96
          );
          this.shipHudGraphics.fillRect(bx, by, w * ratio, h);
        }
      });
    }

    this.meteoriteVisuals.forEach((visual, id) => {
      if (!seen.has(id)) {
        visual.sprite.destroy();
        this.meteoriteVisuals.delete(id);
      }
    });
  }

  private spawnDashAfterimage(
    x: number,
    y: number,
    angle: number,
    radius: number,
    color: number,
    durationMs: number,
    nowMs: number
  ): void {
    let slot = this.dashAfterimages[0];
    let oldestTime = Infinity;
    for (let i = 0; i < this.dashAfterimages.length; i += 1) {
      const entry = this.dashAfterimages[i];
      if (!entry.active) {
        slot = entry;
        break;
      }
      if (entry.createdAtMs < oldestTime) {
        oldestTime = entry.createdAtMs;
        slot = entry;
      }
    }
    slot.active = true;
    slot.x = x;
    slot.y = y;
    slot.angle = angle;
    slot.radius = radius;
    slot.color = color;
    slot.createdAtMs = nowMs;
    slot.durationMs = durationMs;
  }

  private renderDashAfterimages(nowMs: number): void {
    const g = this.afterimageGraphics;
    for (let i = 0; i < this.dashAfterimages.length; i += 1) {
      const a = this.dashAfterimages[i];
      if (!a.active) continue;
      const age = nowMs - a.createdAtMs;
      if (age >= a.durationMs) {
        a.active = false;
        continue;
      }
      const remain = 1 - Math.max(0, age) / a.durationMs;
      const r = a.radius * (0.86 + remain * 0.2);
      g.fillStyle(a.color, remain * 0.24);
      g.lineStyle(2.4, a.color, remain * 0.72);
      g.beginPath();
      for (let v = 0; v < 6; v += 1) {
        const theta = a.angle + (v * Math.PI) / 3;
        const px = a.x + Math.cos(theta) * r;
        const py = a.y + Math.sin(theta) * r;
        if (v === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      }
      g.closePath();
      g.fillPath();
      g.strokePath();
    }
  }

  private spawnDashBurstVisuals(
    x: number,
    y: number,
    angleRad: number,
    isLocal: boolean,
    nowMs: number
  ): void {
    const color = isLocal ? 0x34d399 : 0xfb7185;
    this.vfxSystem.spawnShockwave(x, y, 76, color, 260, nowMs);
    this.vfxSystem.spawnShockwave(x, y, 42, 0xe2fff5, 175, nowMs);
    this.spawnDashAfterimage(x, y, angleRad, PVP_PLAYER_RADIUS + 2, color, 250, nowMs);

    const backX = -Math.cos(angleRad);
    const backY = -Math.sin(angleRad);
    for (let i = 0; i < 6; i += 1) {
      const spread = (i - 2.5) * 0.24;
      const ca = Math.cos(angleRad + Math.PI + spread);
      const sa = Math.sin(angleRad + Math.PI + spread);
      this.vfxSystem.spawnThrusterSpark(
        x + backX * 14,
        y + backY * 14,
        ca * (170 + (i % 3) * 45),
        sa * (170 + (i % 3) * 45),
        i % 2 === 0 ? color : 0xffffff,
        4.2,
        290,
        nowMs
      );
    }
  }

  private renderActiveTankAbilityVisual(
    ship: RenderShipState,
    nowMs: number
  ): void {
    const g = this.shipHudGraphics;
    const spec = PVP_TANK_ABILITIES[ship.activeTankId] ?? PVP_TANK_ABILITIES.STANDARD;
    const pulse = 0.5 + 0.5 * Math.sin(nowMs * 0.018);

    if (ship.abilityKind === 'DEVASTATOR_CANNON') {
      const chargeProgress = Math.max(
        0,
        Math.min(1, 1 - ship.abilityActiveRemainingMs / Math.max(1, spec.durationMs))
      );
      const muzzleDist = PVP_PLAYER_RADIUS + 24;
      const mx = ship.x + Math.cos(ship.aimAngle) * muzzleDist;
      const my = ship.y + Math.sin(ship.aimAngle) * muzzleDist;
      const orbR = 5 + chargeProgress * 15;

      g.fillStyle(0xa855f7, 0.28 + chargeProgress * 0.35);
      g.fillCircle(mx, my, orbR + 9);
      g.lineStyle(2.5, 0xfef08a, 0.75 + pulse * 0.25);
      g.strokeCircle(mx, my, orbR + 4);
      g.fillStyle(0xf3e8ff, 0.95);
      g.fillCircle(mx, my, orbR * 0.65);

      // Línea guía de carga del Cañón Devastador
      g.lineStyle(1.6, 0xd8b4fe, 0.32 + chargeProgress * 0.35);
      g.lineBetween(
        mx,
        my,
        mx + Math.cos(ship.aimAngle) * (90 + chargeProgress * 160),
        my + Math.sin(ship.aimAngle) * (90 + chargeProgress * 160)
      );
      return;
    }

    if (
      ship.abilityKind === 'KINETIC_OVERDRIVE' ||
      ship.abilityKind === 'KINETIC_IMPULSE'
    ) {
      const auraColor =
        ship.abilityKind === 'KINETIC_OVERDRIVE' ? 0x22d3ee : 0x38bdf8;
      const auraR = PVP_PLAYER_RADIUS + 11 + pulse * 4;
      g.lineStyle(2.6, auraColor, 0.72 + pulse * 0.22);
      g.strokeCircle(ship.x, ship.y, auraR);
      g.lineStyle(1.5, 0xe0f2fe, 0.55);
      g.beginPath();
      const rot = nowMs * 0.006;
      g.arc(ship.x, ship.y, auraR + 4, rot, rot + Math.PI * 0.65, false);
      g.strokePath();
      g.beginPath();
      g.arc(
        ship.x,
        ship.y,
        auraR + 4,
        rot + Math.PI,
        rot + Math.PI * 1.65,
        false
      );
      g.strokePath();
      return;
    }

    if (ship.abilityKind === 'ENERGY_SHIELD' && ship.abilityShieldHp > 0) {
      // Domo octogonal reforzado de la habilidad Escudo de Energía [ESPACIO]
      const shieldRatio = Math.max(
        0.15,
        Math.min(1, ship.abilityShieldHp / Math.max(1, ship.abilityShieldMaxHp))
      );
      const domeR = PVP_PLAYER_RADIUS + 19;
      const rot = nowMs * 0.0014;
      g.fillStyle(0x10b981, 0.14 + pulse * 0.08);
      g.lineStyle(3.2, 0x6ee7b7, 0.75 + shieldRatio * 0.25);
      g.beginPath();
      for (let i = 0; i < 8; i += 1) {
        const theta = rot + (i * Math.PI) / 4;
        const px = ship.x + Math.cos(theta) * domeR;
        const py = ship.y + Math.sin(theta) * domeR;
        if (i === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      }
      g.closePath();
      g.fillPath();
      g.strokePath();

      g.lineStyle(1.4, 0xfef08a, 0.65);
      g.strokeCircle(ship.x, ship.y, domeR - 4);
    }
  }

  private renderProjectiles(
    rawState: RawServerState | null,
    deltaMs: number,
    isCpuTraining: boolean,
    cpuRenderAlpha: number
  ): void {
    const g = this.projectileGraphics;
    let hasActiveSticky = false;
    this.seenProjIdsScratch.clear();

    rawState?.projectiles?.forEach?.((proj, key) => {
      const id = proj.id || key;
      this.seenProjIdsScratch.add(id);

      const srvX = Number(proj.x ?? 0);
      const srvY = Number(proj.y ?? 0);
      const vx = Number(proj.vx ?? 0);
      const vy = Number(proj.vy ?? 0);
      const stuck = Boolean(proj.stuck);

      let px = srvX;
      let py = srvY;

      if (isCpuTraining) {
        const prev = localPvpTrainingService.getPrevProjectilePose(id);
        if (prev && !stuck && !prev.stuck) {
          const dx = srvX - prev.x;
          const dy = srvY - prev.y;
          if (dx * dx + dy * dy <= 125 * 125) {
            px = prev.x + dx * cpuRenderAlpha;
            py = prev.y + dy * cpuRenderAlpha;
          }
        }
      } else {
        let vis = this.onlineProjectileVisuals.get(id);
        if (!vis) {
          vis = {
            x: srvX,
            y: srvY,
            vx,
            vy,
            lastSrvX: srvX,
            lastSrvY: srvY,
            lastSrvVx: vx,
            lastSrvVy: vy,
            stuck,
          };
          this.onlineProjectileVisuals.set(id, vis);
        } else {
          stepOnlineProjectileVisual(vis, srvX, srvY, vx, vy, stuck, deltaMs);
        }
        px = vis.x;
        py = vis.y;
      }

      const radius = Number(proj.radius ?? 7);
      const ammoType = parseAmmo(proj.ammoType);
      const deflected = Boolean(proj.deflected);
      const isDevastator = Boolean(proj.isDevastator);
      const stickyTimerMs = Number(proj.stickyTimerMs ?? 0);
      const isSlot0 = Number(proj.slotIndex ?? 0) === 0;

      const cfg = PVP_AMMO_CONFIGS[ammoType];
      const coreColor = deflected
        ? 0xfef08a
        : isDevastator
          ? 0xe9d5ff
          : ammoType === 'NORMAL'
            ? isSlot0
              ? 0x7dd3fc
              : 0xfda4af
            : cfg.colorHex;
      const glowColor = deflected
        ? 0xf59e0b
        : isDevastator
          ? 0xa855f7
          : ammoType === 'NORMAL'
            ? isSlot0
              ? 0x0284c7
              : 0xe11d48
            : cfg.glowHex;

      // 1. Bala pegadiza adherida con temporizador visual exacto de 1.0 s
      if (ammoType === 'STICKY' && stuck) {
        hasActiveSticky = true;
        const progress =
          1 - Math.max(0, Math.min(1, stickyTimerMs / PVP_STICKY_DETONATION_MS));
        const flash =
          Math.sin(this.pulseClockMs * (0.025 + progress * 0.048)) > 0;
        const warnRadius = radius + 8 + (1 - progress) * 32;

        g.fillStyle(0xc026d3, 0.22 + progress * 0.25);
        g.fillCircle(px, py, radius + 9);
        g.lineStyle(2.4, flash ? 0xfef08a : 0xe879f9, 0.55 + progress * 0.45);
        g.strokeCircle(px, py, warnRadius);

        // Arco circular de cuenta atrás 1.0 s
        g.lineStyle(3, 0xfef08a, 0.95);
        g.beginPath();
        g.arc(
          px,
          py,
          radius + 6,
          -Math.PI / 2,
          -Math.PI / 2 + Math.PI * 2 * (1 - progress),
          false
        );
        g.strokePath();

        g.fillStyle(flash ? 0xffffff : 0xf0abfc, 1);
        g.fillCircle(px, py, radius + 1.2);
        return;
      }

      // 2. Estela energética direccional estilo ProjectileEntity / OnlineArenaScene
      const speedSq = vx * vx + vy * vy;
      if (speedSq > 25) {
        const speed = Math.sqrt(speedSq);
        const dirX = vx / speed;
        const dirY = vy / speed;
        const trailLen = isDevastator
          ? Math.max(46, radius * 3.8)
          : deflected
            ? Math.max(30, radius * 4.4)
            : ammoType === 'RICOCHET'
              ? Math.max(26, radius * 3.8)
              : Math.max(22, radius * 3.2);
        const tailX = px - dirX * trailLen;
        const tailY = py - dirY * trailLen;

        g.lineStyle(radius * 1.35, glowColor, deflected || isDevastator ? 0.54 : 0.34);
        g.lineBetween(px, py, tailX, tailY);
        g.lineStyle(Math.max(2, radius * 0.55), coreColor, 0.86);
        g.lineBetween(
          px,
          py,
          px - dirX * (trailLen * 0.65),
          py - dirY * (trailLen * 0.65)
        );
      }

      // 3. Aura dorada-cian de proyectil desviado por parry
      if (deflected) {
        g.lineStyle(2.6, 0xfef08a, 0.94);
        g.strokeCircle(px, py, radius + 7.5);
        g.lineStyle(1.4, 0x38bdf8, 0.8);
        g.strokeCircle(px, py, radius + 4);
      }

      // 4. Silueta geométrica por tipo de munición o proyectil Devastador
      if (isDevastator) {
        g.fillStyle(glowColor, 0.35);
        g.fillCircle(px, py, radius + 12);
        g.lineStyle(3, 0xfef08a, 0.9);
        g.strokeCircle(px, py, radius + 5);
        g.fillStyle(0xc084fc, 1);
        g.fillCircle(px, py, radius);
        g.fillStyle(0xffffff, 0.95);
        g.fillCircle(px, py, radius * 0.52);
      } else if (ammoType === 'RICOCHET') {
        const r = radius + 3.2;
        this.diamondPtsScratch[0].set(px, py - r);
        this.diamondPtsScratch[1].set(px + r, py);
        this.diamondPtsScratch[2].set(px, py + r);
        this.diamondPtsScratch[3].set(px - r, py);

        g.fillStyle(glowColor, 0.34);
        g.fillCircle(px, py, radius + 7);
        g.fillStyle(coreColor, 1);
        g.fillPoints(this.diamondPtsScratch, true);
        g.lineStyle(1.6, 0xffffff, 0.9);
        g.strokePoints(this.diamondPtsScratch, true);
      } else if (ammoType === 'AREA') {
        g.fillStyle(glowColor, 0.36);
        g.fillCircle(px, py, radius + 9);
        g.lineStyle(2.2, 0xfef08a, 0.82);
        g.strokeCircle(px, py, radius + 3.5);
        g.fillStyle(coreColor, 1);
        g.fillCircle(px, py, radius);
        g.fillStyle(0xffffff, 0.85);
        g.fillCircle(px, py, radius * 0.42);
      } else {
        g.fillStyle(glowColor, 0.34);
        g.fillCircle(px, py, radius + 6);
        g.fillStyle(coreColor, 1);
        g.fillCircle(px, py, radius);
        g.fillStyle(0xffffff, 0.88);
        g.fillCircle(px, py, Math.max(2.2, radius * 0.45));
      }
    });

    if (!isCpuTraining && this.onlineProjectileVisuals.size > 0) {
      this.onlineProjectileVisuals.forEach((_val, id) => {
        if (!this.seenProjIdsScratch.has(id)) {
          this.onlineProjectileVisuals.delete(id);
        }
      });
    }

    if (hasActiveSticky && this.stickyWarningBeepCooldownMs <= 0) {
      this.stickyWarningBeepCooldownMs = 240;
      this.playFallbackBeep(980, 1260, 0.045, 0.035);
    }
  }

  private handleCombatEvent(evt: PvpCombatEventPayload): void {
    const nowMs = this.currentNowMs || this.time.now;
    const isLocalActor = evt.actorSessionId
      ? this.isLocalSessionId(evt.actorSessionId)
      : false;
    const actorShip = evt.actorSessionId
      ? this.renderShips.get(evt.actorSessionId)
      : undefined;
    const targetShip = evt.targetSessionId
      ? this.renderShips.get(evt.targetSessionId)
      : undefined;
    const spatialGain = this.computeSpatialGain(evt.x, evt.y);

    switch (evt.kind) {
      case 'SHOT': {
        const ammoType = evt.ammoType ?? 'NORMAL';
        const ammoColor = PVP_AMMO_CONFIGS[ammoType].colorHex;
        // Evitar doble flash/retroceso en Online si ya se mostró predicción local hace < 110 ms
        const skipDuplicateLocalVfx =
          this.runtimeMode === 'ONLINE' &&
          isLocalActor &&
          nowMs - this.lastLocalPredictedShotMs < 110;

        if (!skipDuplicateLocalVfx) {
          this.vfxSystem.spawnMuzzleFlash(
            evt.x,
            evt.y,
            evt.angle ?? actorShip?.aimAngle ?? 0,
            ammoColor,
            nowMs
          );
          if (actorShip) {
            this.triggerShipBarrelRecoil(
              actorShip.sessionId,
              actorShip.activeTankId
            );
          }
        }

        if (nowMs - this.lastShotSoundAtMs >= SHOT_AUDIO_THROTTLE_MS) {
          this.lastShotSoundAtMs = nowMs;
          const branch = getPvpTankAudioBranch(
            actorShip?.activeTankId ?? 'STANDARD'
          );
          const profile = resolveTankAudioProfile(branch);
          const detuneOffset =
            ammoType === 'AREA'
              ? -240
              : ammoType === 'RICOCHET'
                ? 220
                : ammoType === 'STICKY'
                  ? 90
                  : 0;
          const vol = profile.basicShotVolume * (isLocalActor ? 0.9 : 0.55 * spatialGain);
          if (
            !this.tryPlayAudioKey(profile.basicShotKey, {
              volume: vol,
              detune: profile.basicShotBaseDetune + detuneOffset,
            })
          ) {
            this.tryPlayAudioKey(TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key, {
              volume: 0.36 * (isLocalActor ? 1 : spatialGain),
              detune: detuneOffset,
            });
          }
        }
        break;
      }

      case 'BLOCK_HIT':
        this.vfxSystem.spawnProjectileImpact(evt.x, evt.y, 7, 0x94a3b8, nowMs);
        this.triggerCoverBlockHitNear(evt.x, evt.y, nowMs);
        if (nowMs - this.lastImpactSoundAtMs >= IMPACT_AUDIO_THROTTLE_MS) {
          this.lastImpactSoundAtMs = nowMs;
          this.tryPlayAudioKey(TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key, {
            volume: 0.16 * spatialGain,
            detune: 380,
          });
        }
        break;

      case 'METEORITE_HIT':
        this.vfxSystem.spawnProjectileImpact(
          evt.x,
          evt.y,
          8,
          evt.meteoriteColor === 'GREY' ? 0x94a3b8 : 0xd97706,
          nowMs
        );
        if (nowMs - this.lastImpactSoundAtMs >= IMPACT_AUDIO_THROTTLE_MS) {
          this.lastImpactSoundAtMs = nowMs;
          this.tryPlayAudioKey(TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key, {
            volume: 0.18 * spatialGain,
            detune: -280,
          });
        }
        break;

      case 'METEORITE_DESTROYED': {
        const mColor = evt.meteoriteColor === 'GREY' ? 'GREY' : 'BROWN';
        this.vfxSystem.spawnMeteoriteDestruction(
          evt.x,
          evt.y,
          evt.radius ?? 26,
          mColor,
          evt.label ?? '+20 CR',
          isLocalActor,
          nowMs
        );
        if (isLocalActor) {
          this.cameras.main.shake(85, 0.003);
        }
        this.tryPlayAudioKey(TANK_AUDIO_ASSETS.ARTILLERY_MK2_BASIC.key, {
          volume: (isLocalActor ? 0.44 : 0.25) * spatialGain,
          detune: -320,
        });
        break;
      }

      case 'BOUNCE':
        this.vfxSystem.spawnProjectileImpact(evt.x, evt.y, 9, 0x34d399, nowMs);
        this.vfxSystem.spawnShockwave(evt.x, evt.y, 34, 0x34d399, 200, nowMs);
        this.triggerCoverBlockHitNear(evt.x, evt.y, nowMs);
        this.tryPlayAudioKey(TANK_AUDIO_ASSETS.DEFENSE_BASTION_ABILITY.key, {
          volume: 0.24 * spatialGain,
          detune: 580,
        });
        break;

      case 'LASER_SWING': {
        const syncedTrailId = actorShip?.trailId;
        const slashColor =
          syncedTrailId && syncedTrailId !== DEFAULT_TRAIL_ID
            ? getTrailAccentColorNumber(syncedTrailId)
            : isLocalActor
              ? syncedTrailId
                ? getTrailAccentColorNumber(syncedTrailId)
                : playerCosmeticStore.getEquippedTrailColorNumber()
              : 0xf43f5e;
        this.vfxSystem.spawnShipMeleeSlash(
          evt.x,
          evt.y,
          evt.angle ?? actorShip?.aimAngle ?? 0,
          evt.reach ?? PVP_LASER_PARRY_CONFIG.baseReachPx,
          slashColor,
          nowMs,
          PVP_LASER_PARRY_CONFIG.baseArcHalfAngleRad
        );
        if (
          !this.tryPlayAudioKey(TANK_AUDIO_ASSETS.SHIP_MELEE_LASER.key, {
            volume: (isLocalActor ? 0.68 : 0.45 * spatialGain),
            detune: isLocalActor ? 0 : -70,
          })
        ) {
          this.tryPlayAudioKey(TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key, {
            volume: 0.35 * spatialGain,
            detune: 500,
          });
        }
        break;
      }

      case 'LASER_HIT': {
        this.vfxSystem.spawnProjectileImpact(evt.x, evt.y, 13, 0x22d3ee, nowMs);
        this.vfxSystem.spawnShockwave(evt.x, evt.y, 58, 0x22d3ee, 250, nowMs);
        if (targetShip) {
          this.shipEntities
            .get(targetShip.sessionId)
            ?.triggerDamageImpactVisual(nowMs);
        }
        if (evt.damage && evt.damage > 0) {
          this.vfxSystem.spawnFloatingLabel(
            evt.x,
            evt.y - 26,
            `-${Math.round(evt.damage)} LÁSER`,
            '#67e8f9',
            '13px',
            26,
            680,
            nowMs
          );
        }
        this.cameras.main.shake(95, 0.004);
        this.tryPlayAudioKey(TANK_AUDIO_ASSETS.PILOT_PUNCH_IMPACT.key, {
          volume: 0.56 * spatialGain,
          detune: -120,
        });
        break;
      }

      case 'PARRY_DEFLECT':
        this.vfxSystem.spawnPerfectParry(evt.x, evt.y, 112, true, nowMs);
        this.cameras.main.shake(110, 0.005);
        if (
          !this.tryPlayAudioKey(TANK_AUDIO_ASSETS.PERFECT_PARRY_SUCCESS.key, {
            volume: isLocalActor ? 0.82 : 0.52 * spatialGain,
          })
        ) {
          this.tryPlayAudioKey(TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key, {
            volume: 0.5 * spatialGain,
            detune: 1050,
          });
        }
        break;

      case 'EXPLOSION': {
        const blastR = evt.radius ?? PVP_AMMO_CONFIGS.AREA.explosionRadius;
        const isDevBlast = evt.abilityKind === 'DEVASTATOR_CANNON';
        this.vfxSystem.spawnGeometricExplosion(
          evt.x,
          evt.y,
          blastR,
          isDevBlast ? 0xa855f7 : 0xf97316,
          0xfef08a,
          nowMs
        );
        this.cameras.main.shake(
          isDevBlast ? 165 : 115,
          isDevBlast ? 0.0072 : 0.0048
        );
        if (
          !this.tryPlayAudioKey(TANK_AUDIO_ASSETS.ARTILLERY_MK2_BASIC.key, {
            volume: (isDevBlast ? 0.72 : 0.58) * spatialGain,
            detune: isDevBlast ? -460 : -340,
          })
        ) {
          this.tryPlayAudioKey(TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key, {
            volume: 0.5 * spatialGain,
            detune: -680,
          });
        }
        break;
      }

      case 'STICKY_ATTACH':
        this.vfxSystem.spawnShockwave(evt.x, evt.y, 34, 0xe879f9, 220, nowMs);
        this.vfxSystem.spawnFloatingLabel(
          evt.x,
          evt.y - 26,
          'PEGADIZA · 1.0s',
          '#f0abfc',
          '12px',
          22,
          620,
          nowMs
        );
        this.tryPlayAudioKey(TANK_AUDIO_ASSETS.DEFENSE_BASTION_ABILITY.key, {
          volume: 0.34 * spatialGain,
          detune: 480,
        });
        break;

      case 'STICKY_DETONATE': {
        const blastR = evt.radius ?? PVP_AMMO_CONFIGS.STICKY.stickySplashRadius;
        this.vfxSystem.spawnTacticalStunBlast(
          evt.x,
          evt.y,
          blastR,
          0xe879f9,
          true,
          nowMs
        );
        this.vfxSystem.spawnGeometricExplosion(
          evt.x,
          evt.y,
          blastR,
          0xc026d3,
          0xf0abfc,
          nowMs
        );
        this.cameras.main.shake(145, 0.0062);
        if (
          !this.tryPlayAudioKey(TANK_AUDIO_ASSETS.ARTILLERY_MK2_BASIC.key, {
            volume: 0.66 * spatialGain,
            detune: -420,
          })
        ) {
          this.tryPlayAudioKey(TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key, {
            volume: 0.55 * spatialGain,
            detune: -720,
          });
        }
        break;
      }

      case 'HIT': {
        const shieldAbs = evt.shieldAbsorbed ?? 0;
        if (targetShip) {
          this.shipEntities
            .get(targetShip.sessionId)
            ?.triggerDamageImpactVisual(nowMs);
        }
        if (shieldAbs > 0) {
          this.vfxSystem.spawnShieldAbsorb(
            evt.x,
            evt.y,
            Math.round(shieldAbs),
            targetShip ? targetShip.shield <= 0 : false,
            false,
            nowMs
          );
        } else {
          this.vfxSystem.spawnProjectileImpact(evt.x, evt.y, 8, 0xf59e0b, nowMs);
        }
        if (nowMs - this.lastImpactSoundAtMs >= IMPACT_AUDIO_THROTTLE_MS) {
          this.lastImpactSoundAtMs = nowMs;
          if (shieldAbs > 0) {
            this.tryPlayAudioKey(TANK_AUDIO_ASSETS.DEFENSE_BASTION_ABILITY.key, {
              volume: 0.28 * spatialGain,
              detune: 280,
            });
          } else {
            this.tryPlayAudioKey(TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key, {
              volume: 0.22 * spatialGain,
              detune: -240,
            });
          }
        }
        if (isLocalActor) {
          triggerMobileImpactFeedback(this, {
            shakeDurationMs: 70,
            shakeIntensity: 0.0038,
            vibratePattern: 12,
            minIntervalMs: 90,
          });
        }
        break;
      }

      case 'KILL':
        this.vfxSystem.spawnGeometricExplosion(
          evt.x,
          evt.y,
          122,
          0xf43f5e,
          0xfef08a,
          nowMs
        );
        this.vfxSystem.spawnShockwave(evt.x, evt.y, 138, 0xf43f5e, 460, nowMs);
        this.vfxSystem.spawnFloatingLabel(
          evt.x,
          evt.y - 36,
          'ELIMINADO',
          '#fb7185',
          '15px',
          36,
          920,
          nowMs
        );
        this.cameras.main.shake(220, 0.0085);
        triggerMobileImpactFeedback(this, {
          shakeDurationMs: 250,
          shakeIntensity: 0.0115,
          vibratePattern: [45, 22, 60],
          minIntervalMs: 0,
        });
        if (
          !this.tryPlayAudioKey(TANK_AUDIO_ASSETS.INVADER_DEATH.key, {
            volume: 0.72,
          })
        ) {
          this.tryPlayAudioKey(TANK_AUDIO_ASSETS.ARTILLERY_MK2_BASIC.key, {
            volume: 0.62,
            detune: -440,
          });
        }
        break;

      case 'DASH': {
        const skipDuplicateLocalDash =
          this.runtimeMode === 'ONLINE' &&
          isLocalActor &&
          nowMs - this.lastLocalDashPredictedAtMs < 140;
        if (!skipDuplicateLocalDash) {
          this.spawnDashBurstVisuals(
            evt.x,
            evt.y,
            evt.angle ?? actorShip?.hullRotation ?? 0,
            isLocalActor,
            nowMs
          );
        }
        if (isLocalActor) {
          this.cameras.main.shake(55, 0.0022);
        }
        if (
          !this.tryPlayAudioKey(TANK_AUDIO_ASSETS.AUX_KINETIC_PULSE_VOICE.key, {
            volume: isLocalActor ? 0.32 : 0.16 * spatialGain,
            detune: 240,
          })
        ) {
          this.playFallbackBeep(320, 740, 0.09, isLocalActor ? 0.08 : 0.04);
        }
        break;
      }

      case 'ABILITY_ACTIVATE': {
        const kind = evt.abilityKind ?? 'KINETIC_IMPULSE';
        const ringColor =
          kind === 'DEVASTATOR_CANNON'
            ? 0xc084fc
            : kind === 'ENERGY_SHIELD'
              ? 0x34d399
              : kind === 'KINETIC_OVERDRIVE'
                ? 0x22d3ee
                : 0x38bdf8;
        const labelText =
          kind === 'DEVASTATOR_CANNON'
            ? 'CARGANDO DEVASTADOR'
            : kind === 'ENERGY_SHIELD'
              ? 'ESCUDO DE ENERGÍA'
              : kind === 'KINETIC_OVERDRIVE'
                ? 'SOBRECARGA CINÉTICA'
                : 'IMPULSO CINÉTICO';
        this.vfxSystem.spawnShockwave(evt.x, evt.y, 92, ringColor, 320, nowMs);
        this.vfxSystem.spawnFloatingLabel(
          evt.x,
          evt.y - 38,
          labelText,
          kind === 'DEVASTATOR_CANNON'
            ? '#e9d5ff'
            : kind === 'ENERGY_SHIELD'
              ? '#6ee7b7'
              : '#67e8f9',
          '12px',
          28,
          760,
          nowMs
        );
        const audioKey = resolveAbilityAudioKeyForKind(kind);
        if (
          !this.tryPlayAudioKey(audioKey, {
            volume: isLocalActor ? 0.68 : 0.4 * spatialGain,
          })
        ) {
          this.tryPlayAudioKey(TANK_AUDIO_ASSETS.DEFENSE_BASTION_ABILITY.key, {
            volume: 0.45 * spatialGain,
          });
        }
        break;
      }

      case 'ABILITY_DEVASTATOR_SHOT': {
        this.vfxSystem.spawnMuzzleFlash(
          evt.x,
          evt.y,
          evt.angle ?? actorShip?.aimAngle ?? 0,
          0xc084fc,
          nowMs
        );
        this.vfxSystem.spawnShockwave(evt.x, evt.y, 76, 0xe879f9, 260, nowMs);
        if (actorShip) {
          this.triggerShipBarrelRecoil(actorShip.sessionId, actorShip.activeTankId);
        }
        this.cameras.main.shake(140, 0.0058);
        if (
          !this.tryPlayAudioKey(TANK_AUDIO_ASSETS.ARTILLERY_MK2_BASIC.key, {
            volume: isLocalActor ? 0.78 : 0.52 * spatialGain,
            detune: -320,
          })
        ) {
          this.tryPlayAudioKey(TANK_AUDIO_ASSETS.BASE_BASIC_SHOT.key, {
            volume: 0.6 * spatialGain,
            detune: -520,
          });
        }
        break;
      }

      case 'ABILITY_KINETIC_HIT': {
        this.vfxSystem.spawnShockwave(evt.x, evt.y, 84, 0x38bdf8, 280, nowMs);
        if (targetShip) {
          this.shipEntities
            .get(targetShip.sessionId)
            ?.triggerDamageImpactVisual(nowMs);
        }
        if (evt.damage && evt.damage > 0) {
          this.vfxSystem.spawnFloatingLabel(
            evt.x,
            evt.y - 28,
            `-${Math.round(evt.damage)} CINÉTICO`,
            '#7dd3fc',
            '13px',
            28,
            700,
            nowMs
          );
        }
        this.cameras.main.shake(105, 0.0046);
        this.tryPlayAudioKey(TANK_AUDIO_ASSETS.PILOT_PUNCH_IMPACT.key, {
          volume: 0.56 * spatialGain,
          detune: 80,
        });
        break;
      }

      case 'ABILITY_SHIELD_BREAK': {
        this.vfxSystem.spawnShockwave(evt.x, evt.y, 86, 0x6ee7b7, 300, nowMs);
        this.vfxSystem.spawnFloatingLabel(
          evt.x,
          evt.y - 32,
          'ESCUDO ROTO',
          '#6ee7b7',
          '12px',
          26,
          720,
          nowMs
        );
        this.tryPlayAudioKey(TANK_AUDIO_ASSETS.DEFENSE_BASTION_ABILITY.key, {
          volume: 0.46 * spatialGain,
          detune: -280,
        });
        break;
      }

      case 'ROUND_RESUME':
      case 'RESPAWN':
        this.vfxSystem.spawnShockwave(evt.x, evt.y, 72, 0x38bdf8, 340, nowMs);
        this.tryPlayAudioKey(TANK_AUDIO_ASSETS.DEFENSE_BASTION_ABILITY.key, {
          volume: 0.42 * spatialGain,
          detune: 360,
        });
        break;

      case 'TEN_KILL_VICTORY':
        this.vfxSystem.spawnEvolutionBurst(
          evt.x,
          evt.y,
          0xfbbf24,
          '10 BAJAS',
          true,
          nowMs
        );
        this.vfxSystem.spawnShockwave(evt.x, evt.y, 185, 0x38bdf8, 620, nowMs);
        this.cameras.main.shake(260, 0.01);
        triggerMobileHapticsOnly([55, 28, 75], 0);
        this.tryPlayAudioKey(TANK_AUDIO_ASSETS.UI_LEVEL_UP_CHIME.key, {
          volume: 0.76,
        });
        break;

      default:
        break;
    }
  }

  private computeSpatialGain(x: number, y: number): number {
    const cam = this.cameras?.main;
    if (!cam) return 1;
    const cx = cam.worldView.centerX || PVP_ARENA_WIDTH / 2;
    const cy = cam.worldView.centerY || PVP_ARENA_HEIGHT / 2;
    const dist = Math.hypot(x - cx, y - cy);
    const maxAudible = 1400;
    if (dist >= maxAudible) return 0.18;
    const t = 1 - dist / maxAudible;
    return 0.2 + 0.8 * t * t;
  }

  private tryPlayAudioKey(
    key: string,
    config?: Phaser.Types.Sound.SoundConfig
  ): boolean {
    if (!this.sound || !this.cache?.audio?.exists(key)) {
      return false;
    }
    const soundMgr = this.sound as Phaser.Sound.BaseSoundManager & {
      context?: AudioContext | null;
    };
    if (soundMgr.context && soundMgr.context.state === 'closed') {
      return false;
    }
    try {
      this.sound.play(key, config);
      return true;
    } catch {
      return false;
    }
  }

  private startAmbientLoop(): void {
    if (this.audioMuted || !this.sound) return;
    const key = TANK_AUDIO_ASSETS.SPACE_AMBIENT_LOOP.key;
    if (!this.cache?.audio?.exists(key)) return;
    const soundMgr = this.sound as Phaser.Sound.BaseSoundManager & {
      context?: AudioContext | null;
    };
    if (soundMgr.context && soundMgr.context.state === 'closed') return;
    try {
      if (this.ambientLoopSound) {
        if (!this.ambientLoopSound.isPlaying) {
          this.ambientLoopSound.play({ loop: true, volume: 0.13 });
        }
        return;
      }
      this.ambientLoopSound = this.sound.add(key, {
        loop: true,
        volume: 0.13,
      });
      this.ambientLoopSound.play();
    } catch {
      // Ignorar si autoplay requiere gesto previo
    }
  }

  private stopAmbientLoop(): void {
    if (!this.ambientLoopSound) return;
    try {
      if (this.ambientLoopSound.isPlaying) {
        this.ambientLoopSound.stop();
      }
      this.ambientLoopSound.destroy();
    } catch {
      // Ignorar al desmontar
    }
    this.ambientLoopSound = null;
  }

  private readonly handleUserGestureUnlock = (): void => {
    if (this.audioMuted || !this.sound) return;
    const soundMgr = this.sound as Phaser.Sound.BaseSoundManager & {
      context?: AudioContext | null;
    };
    try {
      const ctx = soundMgr.context;
      if (!ctx || ctx.state === 'closed') return;
      if (ctx.state === 'suspended') {
        void ctx
          .resume()
          .then(() => {
            if (!this.audioMuted) {
              this.startAmbientLoop();
            }
          })
          .catch(() => {});
      } else {
        this.startAmbientLoop();
      }
    } catch {
      // Ignorar políticas de autoplay
    }
  };

  private bindAudioUnlockListeners(): void {
    if (this.unlockListenersBound || typeof window === 'undefined') return;
    this.unlockListenersBound = true;
    window.addEventListener('pointerdown', this.handleUserGestureUnlock, {
      passive: true,
    });
    window.addEventListener('keydown', this.handleUserGestureUnlock, {
      passive: true,
    });
  }

  private playFallbackBeep(
    startFreq: number,
    endFreq: number,
    durationSec: number,
    volume: number
  ): void {
    if (this.audioMuted || typeof window === 'undefined') return;
    try {
      const ctx = this.audioCtxFallback ?? getOrCreateSharedAudioContext() ?? null;
      if (!ctx || ctx.state === 'closed') return;
      this.audioCtxFallback = ctx;
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(startFreq, now);
      osc.frequency.exponentialRampToValueAtTime(
        Math.max(40, endFreq),
        now + durationSec
      );
      gain.gain.setValueAtTime(volume, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + durationSec);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + durationSec);
    } catch {
      // Ignorar si WebAudio no está disponible
    }
  }
}
