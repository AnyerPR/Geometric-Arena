import Phaser from 'phaser';
import { PLAYER_BASE_CONFIG } from '../../../shared/config/PlayerConfig';
import {
  METEORITE_VARIANTS,
  type MeteoriteColor,
  type MeteoriteTier,
  type MeteoriteVariantSpec,
} from '../../../shared/config/MeteoriteConfig';
import {
  FRONTIER_BUILD_CONFIG,
  FRONTIER_COLONY_CONFIG,
  FRONTIER_DEFENSE_CONFIG,
  FRONTIER_EXPLORATION_CONFIG,
  FRONTIER_MINING_CONFIG,
  FRONTIER_OFFLINE_LIMITS,
  FRONTIER_PHYSICS_CONFIG,
  FRONTIER_SHIP_MOTION_CONFIG,
  FRONTIER_STRUCTURE_VISUAL_SPECS,
  computeCanonicalEdgeGeometry,
  createInitialShipKinematicState,
  dampAngleExp,
  evaluatePoiInteractRange,
  formatChunkKey,
  getEnemyVisualSpec,
  getFrontierBuildBlueprint,
  getPoiVisualSpec,
  getStructurePowerProfile,
  getStructureVisualSpec,
  hexColorToNumber,
  normalizeBuildRotation,
  snapWorldToBuildGrid,
  stepFrontierShipKinematics,
  stepSmoothCameraFollow,
  worldPxToOfflineChunkCoord,
  type BuildRotationDeg,
  type FrontierDoorState,
  type FrontierModularBlueprintId,
  type FrontierNavigationWaypoint,
  type FrontierPoiArchetype,
  type FrontierPoiRewardBundle,
  type FrontierShipKinematicState,
  type FrontierStructureKind,
  type FrontierStructurePlacementMode,
  type FrontierVisualPrimitive,
  type FrontierWallEdgeSide,
  type FrontierWavePhase,
  type MineableResourceKind,
  type MiningStepResult,
  type MiningStepStatus,
  type ModularPlacementPreview,
  type OfflineAsteroidNode,
  type OfflineBiomeId,
  type OfflineComposedChunk,
  type OfflineFrontierRoom,
  type OfflineFrontierRoomSnapshot,
  type OfflinePoiNode,
  type PlaceModularStructureResult,
  type PoiInteractResult,
  type ScannerPulseResult,
  type SmoothCameraState,
  type ToggleGateDoorResult,
} from '../../frontier';
import { PlayerEntity } from '../entities/PlayerEntity';
import { preloadSpaceVfxAndMeteorAssets } from '../config/SpaceVfxAndMeteorAssets';
import { isDomTextInputOrModalActive } from '../systems/InputController';
import {
  applySkinPaletteToHullSpec,
  playerCosmeticStore,
} from '../systems/PlayerCosmeticStore';

export interface FrontierRadarBlip {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly kind: 'COLONY' | 'ASTEROID' | 'DEPLETED' | 'STRUCTURE' | 'ENEMY' | 'POI' | 'WAYPOINT';
  readonly accentColorHex: string;
  readonly isTarget: boolean;
  readonly claimed?: boolean;
}

export interface FrontierThreatHudSummary {
  readonly phase: FrontierWavePhase;
  readonly waveNumber: number;
  readonly secondsToNextWave: number;
  readonly activeEnemyCount: number;
  readonly remainingToSpawnInWave: number;
  readonly maxSimultaneousEnemies: number;
  readonly nearbyEnemyCount: number;
  readonly defeatTriggered: boolean;
  readonly coreHp: number;
  readonly coreMaxHp: number;
  readonly damagedStructureCount: number;
  readonly activeTurretCount: number;
  readonly totalTurretCount: number;
  readonly totalEnemiesDefeated: number;
}

export interface FrontierTargetAsteroidHud {
  readonly asteroidId: string;
  readonly displayName: string;
  readonly resourceKind: MineableResourceKind;
  readonly remainingYield: number;
  readonly maxYield: number;
  readonly surfaceDistancePx: number;
  readonly depleted: boolean;
  readonly accentColorHex: string;
}

export interface FrontierExtractionToast {
  readonly seq: number;
  readonly resourceKind: MineableResourceKind;
  readonly amount: number;
  readonly depleted: boolean;
  readonly asteroidName: string;
}

export interface FrontierNearbyGateHud {
  readonly structureId: string;
  readonly name: string;
  readonly doorState: FrontierDoorState;
  readonly distancePx: number;
  readonly edgeSide?: FrontierWallEdgeSide;
}

export interface FrontierBuildPreviewHud {
  readonly active: boolean;
  readonly blueprintId: FrontierModularBlueprintId | null;
  readonly placementMode: FrontierStructurePlacementMode;
  readonly rotationDeg: BuildRotationDeg;
  readonly edgeSide?: FrontierWallEdgeSide;
  readonly edgeKey?: string;
  readonly replacesStructureId?: string | null;
  readonly valid: boolean;
  readonly reason?: string;
  readonly message: string;
  readonly gridX: number;
  readonly gridY: number;
  readonly worldX: number;
  readonly worldY: number;
  readonly linkedToCore: boolean;
  readonly affordable: boolean;
}

export interface FrontierNearbyPoiHud {
  readonly poiId: string;
  readonly archetype: FrontierPoiArchetype;
  readonly displayName: string;
  readonly shortSubtitle: string;
  readonly actionLabel: string;
  readonly accentColorHex: string;
  readonly surfaceDistancePx: number;
  readonly reward: FrontierPoiRewardBundle;
  readonly revealsSurroundingChunks: boolean;
}

export interface FrontierSceneHudSnapshot {
  readonly shipX: number;
  readonly shipY: number;
  readonly speedPxPerSec: number;
  readonly currentChunkKey: string;
  readonly cx: number;
  readonly cy: number;
  readonly biomeId: OfflineBiomeId;
  readonly biomeDisplayName: string;
  readonly biomeAccentHex: string;
  readonly isNearColonyCore: boolean;
  readonly distanceToColonyPx: number;
  readonly nearbyGate: FrontierNearbyGateHud | null;
  readonly nearbyPoi: FrontierNearbyPoiHud | null;
  readonly scannerCooldownRemainingMs: number;
  readonly activeWaypoint: FrontierNavigationWaypoint | null;
  readonly waypointDistancePx: number | null;
  readonly targetAsteroid: FrontierTargetAsteroidHud | null;
  readonly nearestOutOfRangeDistPx: number | null;
  readonly isMiningActive: boolean;
  readonly miningStatus: MiningStepStatus;
  readonly miningProgressRatio: number;
  readonly miningFeedbackMessage: string | null;
  readonly lastExtractionEvent: FrontierExtractionToast | null;
  readonly buildPreview: FrontierBuildPreviewHud | null;
  readonly cameraZoom: number;
  readonly radarBlips: readonly FrontierRadarBlip[];
  readonly loadedChunkCount: number;
  readonly threatSummary: FrontierThreatHudSummary;
  readonly selectedStructureId: string | null;
}

export interface FrontierSceneInitConfig {
  readonly room: OfflineFrontierRoom;
  readonly onHudUpdate: (hud: FrontierSceneHudSnapshot) => void;
  readonly onBuildActionResult?: (result: PlaceModularStructureResult) => void;
  readonly onBuildModeCancelled?: () => void;
  readonly onBuildRotationChanged?: (rotationDeg: BuildRotationDeg) => void;
  readonly onGateToggled?: (result: ToggleGateDoorResult) => void;
  readonly onStructureSelected?: (structureId: string | null) => void;
  readonly onScannerPulseResult?: (result: ScannerPulseResult) => void;
  readonly onPoiInteracted?: (result: PoiInteractResult) => void;
  readonly onWaypointChanged?: (waypoint: FrontierNavigationWaypoint | null) => void;
}

interface AsteroidVisualRecord {
  readonly asteroidId: string;
  readonly container: Phaser.GameObjects.Container;
  readonly rockSprite: Phaser.GameObjects.Image | null;
  readonly fallbackRockGfx: Phaser.GameObjects.Graphics | null;
  readonly overlayGfx: Phaser.GameObjects.Graphics;
  readonly baseRadiusPx: number;
  readonly accentColorNum: number;
  remainingYield: number;
  maxYield: number;
  depleted: boolean;
}

interface ChunkVisualGroup {
  readonly chunkKey: string;
  readonly root: Phaser.GameObjects.Container;
  readonly asteroids: Map<string, AsteroidVisualRecord>;
}

interface MiningSpark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  lifeMs: number;
  maxLifeMs: number;
  color: number;
}

interface TrailPoint {
  x: number;
  y: number;
  lifeMs: number;
}

interface CombatBeamVfx {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  color: number;
  width: number;
  lifeMs: number;
  maxLifeMs: number;
}

interface ShockwaveRingVfx {
  x: number;
  y: number;
  startRadius: number;
  endRadius: number;
  color: number;
  lineWidth: number;
  lifeMs: number;
  maxLifeMs: number;
}

interface ScannerWaveVfx {
  originX: number;
  originY: number;
  maxRadiusPx: number;
  elapsedMs: number;
  durationMs: number;
}

interface ScannerPingVfx {
  poiId: string;
  worldX: number;
  worldY: number;
  color: number;
  lifeMs: number;
  maxLifeMs: number;
}

const CAMERA_MIN_ZOOM = 0.55;
const CAMERA_MAX_ZOOM = 1.25;
const CAMERA_DEFAULT_ZOOM = 0.86;
const HUD_EMIT_INTERVAL_MS = 85;
const MAX_SPARKS = 44;
const MAX_TRAIL_POINTS = 22;
const MAX_COMBAT_BEAMS = 36;
const MAX_SHOCKWAVES = 24;
const STAR_CELL_SIZE_PX = 420;
const BUILD_CLICK_COOLDOWN_MS = 180;

// Pre-allocated scratch buffers so high-frequency 60/120Hz Graphics passes allocate ZERO Vector2 objects
const RECT_SCRATCH_PTS: Phaser.Math.Vector2[] = [
  new Phaser.Math.Vector2(),
  new Phaser.Math.Vector2(),
  new Phaser.Math.Vector2(),
  new Phaser.Math.Vector2(),
];
const ENEMY_HULL_7_PTS: Phaser.Math.Vector2[] = Array.from(
  { length: 7 },
  () => new Phaser.Math.Vector2()
);
const ENEMY_HULL_6_PTS: Phaser.Math.Vector2[] = Array.from(
  { length: 6 },
  () => new Phaser.Math.Vector2()
);
const ENEMY_HULL_4_PTS: Phaser.Math.Vector2[] = Array.from(
  { length: 4 },
  () => new Phaser.Math.Vector2()
);
const PLUME_SCRATCH_PTS: Phaser.Math.Vector2[] = [
  new Phaser.Math.Vector2(),
  new Phaser.Math.Vector2(),
  new Phaser.Math.Vector2(),
];

// Pre-allocated polygon scratch pools by exact vertex count (3..12) for zero-alloc spec rendering
const POLY_SCRATCH_POOL: Readonly<Record<number, Phaser.Math.Vector2[]>> = Object.fromEntries(
  Array.from({ length: 10 }, (_, idx) => {
    const len = idx + 3;
    return [len, Array.from({ length: len }, () => new Phaser.Math.Vector2())];
  })
);
const TMP_PT_A = new Phaser.Math.Vector2();
const TMP_PT_B = new Phaser.Math.Vector2();
const STRUCTURE_BAKE_SCALE = 2;

function getStructureTextureKey(kind: FrontierStructureKind): string {
  return `frontier_struct_v71_${kind}`;
}

function setTransformedPoint(
  out: Phaser.Math.Vector2,
  cx: number,
  cy: number,
  lx: number,
  ly: number,
  cos: number,
  sin: number,
  scale: number
): void {
  const sx = lx * scale;
  const sy = ly * scale;
  out.set(cx + sx * cos - sy * sin, cy + sx * sin + sy * cos);
}

/**
 * Renders shared `FrontierVisualPrimitive[]` onto any Phaser Graphics object with
 * arbitrary rotation/scale/tint/pulse using pre-allocated scratch buffers (zero GC per frame).
 */
function drawVisualPrimitivesToGraphics(
  g: Phaser.GameObjects.Graphics,
  primitives: readonly FrontierVisualPrimitive[],
  cx: number,
  cy: number,
  angleRad: number,
  scale: number,
  alpha: number,
  tintOverride: number | null,
  pulse01: number
): void {
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  const pick = (hex: string | undefined, fallback: number) =>
    tintOverride !== null ? tintOverride : hex ? hexColorToNumber(hex, fallback) : fallback;

  for (let i = 0; i < primitives.length; i++) {
    const prim = primitives[i];
    switch (prim.kind) {
      case 'rect': {
        const x0 = prim.x;
        const y0 = prim.y;
        const x1 = prim.x + prim.w;
        const y1 = prim.y + prim.h;
        setTransformedPoint(RECT_SCRATCH_PTS[0], cx, cy, x0, y0, cos, sin, scale);
        setTransformedPoint(RECT_SCRATCH_PTS[1], cx, cy, x1, y0, cos, sin, scale);
        setTransformedPoint(RECT_SCRATCH_PTS[2], cx, cy, x1, y1, cos, sin, scale);
        setTransformedPoint(RECT_SCRATCH_PTS[3], cx, cy, x0, y1, cos, sin, scale);

        if (prim.fill) {
          const baseAlpha =
            prim.pulseAlphaMin !== undefined && prim.pulseAlphaMax !== undefined
              ? prim.pulseAlphaMin + (prim.pulseAlphaMax - prim.pulseAlphaMin) * pulse01
              : (prim.fillAlpha ?? 1);
          g.fillStyle(pick(prim.fill, 0x38bdf8), baseAlpha * alpha);
          g.fillPoints(RECT_SCRATCH_PTS, true);
        }
        if (prim.stroke && (prim.strokeWidth ?? 1) > 0) {
          g.lineStyle(
            (prim.strokeWidth ?? 1.5) * scale,
            pick(prim.stroke, 0x38bdf8),
            (prim.strokeAlpha ?? 1) * alpha
          );
          g.strokePoints(RECT_SCRATCH_PTS, true);
        }
        break;
      }

      case 'circle': {
        setTransformedPoint(TMP_PT_A, cx, cy, prim.cx, prim.cy, cos, sin, scale);
        const r =
          (prim.r + (prim.pulseRadiusDelta !== undefined ? prim.pulseRadiusDelta * pulse01 : 0)) *
          scale;
        if (prim.fill) {
          const baseAlpha =
            prim.pulseAlphaMin !== undefined && prim.pulseAlphaMax !== undefined
              ? prim.pulseAlphaMin + (prim.pulseAlphaMax - prim.pulseAlphaMin) * pulse01
              : (prim.fillAlpha ?? 1);
          g.fillStyle(pick(prim.fill, 0x38bdf8), baseAlpha * alpha);
          g.fillCircle(TMP_PT_A.x, TMP_PT_A.y, r);
        }
        if (prim.stroke && (prim.strokeWidth ?? 1) > 0) {
          g.lineStyle(
            (prim.strokeWidth ?? 1.5) * scale,
            pick(prim.stroke, 0x38bdf8),
            (prim.strokeAlpha ?? 1) * alpha
          );
          g.strokeCircle(TMP_PT_A.x, TMP_PT_A.y, r);
        }
        break;
      }

      case 'polygon': {
        const count = prim.points.length;
        const pts = POLY_SCRATCH_POOL[count];
        if (!pts) break;
        for (let p = 0; p < count; p++) {
          setTransformedPoint(pts[p], cx, cy, prim.points[p][0], prim.points[p][1], cos, sin, scale);
        }
        if (prim.fill) {
          const baseAlpha =
            prim.pulseAlphaMin !== undefined && prim.pulseAlphaMax !== undefined
              ? prim.pulseAlphaMin + (prim.pulseAlphaMax - prim.pulseAlphaMin) * pulse01
              : (prim.fillAlpha ?? 1);
          g.fillStyle(pick(prim.fill, 0x38bdf8), baseAlpha * alpha);
          g.fillPoints(pts, true);
        }
        if (prim.stroke && (prim.strokeWidth ?? 1) > 0) {
          g.lineStyle(
            (prim.strokeWidth ?? 1.5) * scale,
            pick(prim.stroke, 0x38bdf8),
            (prim.strokeAlpha ?? 1) * alpha
          );
          g.strokePoints(pts, true);
        }
        break;
      }

      case 'line': {
        setTransformedPoint(TMP_PT_A, cx, cy, prim.x1, prim.y1, cos, sin, scale);
        setTransformedPoint(TMP_PT_B, cx, cy, prim.x2, prim.y2, cos, sin, scale);
        g.lineStyle(
          (prim.strokeWidth ?? 1.5) * scale,
          pick(prim.stroke, 0x38bdf8),
          (prim.strokeAlpha ?? 1) * alpha
        );
        g.beginPath();
        g.moveTo(TMP_PT_A.x, TMP_PT_A.y);
        g.lineTo(TMP_PT_B.x, TMP_PT_B.y);
        g.strokePath();
        break;
      }
    }
  }
}

const RESOURCE_LABELS_ES: Readonly<Record<MineableResourceKind, string>> = {
  minerals: 'Mineral',
  alloy: 'Aleación',
  crystal: 'Cristal',
};

function hexToNumber(hex: string, fallback: number): number {
  const cleaned = hex.replace('#', '');
  const parsed = Number.parseInt(cleaned, 16);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function hash2DInt(ix: number, iy: number, salt: number): number {
  let h = (Math.imul(ix | 0, 0x9e3779b1) ^ Math.imul(iy | 0, 0x85ebca6b) ^ (salt | 0)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

function pickAsteroidMeteorVariant(node: OfflineAsteroidNode): MeteoriteVariantSpec {
  const targetTier: MeteoriteTier =
    node.tier === 'BIG' ? 'BIG' : node.tier === 'MED' ? 'MED' : 'SMALL';
  const targetColor: MeteoriteColor =
    node.resourceKind === 'minerals' ? 'BROWN' : 'GREY';
  const pool = METEORITE_VARIANTS.filter(
    (v) => v.tier === targetTier && v.color === targetColor
  );
  if (pool.length === 0) {
    return METEORITE_VARIANTS[0];
  }
  return pool[Math.abs(node.variantIndex) % pool.length];
}

function setRotatedLocal(
  out: Phaser.Math.Vector2,
  cx: number,
  cy: number,
  lx: number,
  ly: number,
  rotDeg: BuildRotationDeg
): void {
  switch (rotDeg) {
    case 90:
      out.set(cx - ly, cy + lx);
      break;
    case 180:
      out.set(cx - lx, cy - ly);
      break;
    case 270:
      out.set(cx + ly, cy - lx);
      break;
    default:
      out.set(cx + lx, cy + ly);
      break;
  }
}

function drawRotatedRect(
  g: Phaser.GameObjects.Graphics,
  cx: number,
  cy: number,
  localX: number,
  localY: number,
  w: number,
  h: number,
  rotDeg: BuildRotationDeg,
  fillColor: number,
  fillAlpha: number,
  strokeColor: number,
  strokeAlpha: number,
  lineWidth: number = 2
): void {
  const halfW = w / 2;
  const halfH = h / 2;
  setRotatedLocal(RECT_SCRATCH_PTS[0], cx, cy, localX - halfW, localY - halfH, rotDeg);
  setRotatedLocal(RECT_SCRATCH_PTS[1], cx, cy, localX + halfW, localY - halfH, rotDeg);
  setRotatedLocal(RECT_SCRATCH_PTS[2], cx, cy, localX + halfW, localY + halfH, rotDeg);
  setRotatedLocal(RECT_SCRATCH_PTS[3], cx, cy, localX - halfW, localY + halfH, rotDeg);

  g.fillStyle(fillColor, fillAlpha);
  g.fillPoints(RECT_SCRATCH_PTS, true);
  if (lineWidth > 0 && strokeAlpha > 0) {
    g.lineStyle(lineWidth, strokeColor, strokeAlpha);
    g.strokePoints(RECT_SCRATCH_PTS, true);
  }
}

export class FrontierScene extends Phaser.Scene {
  private readonly room: OfflineFrontierRoom;
  private readonly onHudUpdate: (hud: FrontierSceneHudSnapshot) => void;
  private readonly onBuildActionResult?: (result: PlaceModularStructureResult) => void;
  private readonly onBuildModeCancelled?: () => void;
  private readonly onBuildRotationChanged?: (rotationDeg: BuildRotationDeg) => void;
  private readonly onGateToggled?: (result: ToggleGateDoorResult) => void;

  private player: PlayerEntity | null = null;
  private keys: {
    W: Phaser.Input.Keyboard.Key;
    A: Phaser.Input.Keyboard.Key;
    S: Phaser.Input.Keyboard.Key;
    D: Phaser.Input.Keyboard.Key;
    UP: Phaser.Input.Keyboard.Key;
    DOWN: Phaser.Input.Keyboard.Key;
    LEFT: Phaser.Input.Keyboard.Key;
    RIGHT: Phaser.Input.Keyboard.Key;
    SHIFT: Phaser.Input.Keyboard.Key;
  } | null = null;

  private bgGraphics: Phaser.GameObjects.Graphics | null = null;
  private landmarkGraphics: Phaser.GameObjects.Graphics | null = null;
  private platformGraphics: Phaser.GameObjects.Graphics | null = null;
  private colonyGraphics: Phaser.GameObjects.Graphics | null = null;
  private structureGraphics: Phaser.GameObjects.Graphics | null = null;
  private colonyLabel: Phaser.GameObjects.Text | null = null;
  private thrusterGraphics: Phaser.GameObjects.Graphics | null = null;
  private combatGraphics: Phaser.GameObjects.Graphics | null = null;
  private miningVfxGraphics: Phaser.GameObjects.Graphics | null = null;
  private buildOverlayGraphics: Phaser.GameObjects.Graphics | null = null;
  private poiGraphics: Phaser.GameObjects.Graphics | null = null;
  private explorationOverlayGraphics: Phaser.GameObjects.Graphics | null = null;

  private readonly chunkVisuals = new Map<string, ChunkVisualGroup>();
  private lastVisibleChunkSignature = '';
  private visibleChunksCache: OfflineComposedChunk[] = [];

  private readonly sparks: MiningSpark[] = [];
  private readonly trailPoints: TrailPoint[] = [];
  private readonly combatBeams: CombatBeamVfx[] = [];
  private readonly shockwaves: ShockwaveRingVfx[] = [];
  private activeScannerWave: ScannerWaveVfx | null = null;
  private readonly scannerPings: ScannerPingVfx[] = [];
  private activeWaypoint: FrontierNavigationWaypoint | null = null;
  private poiAutoDiscoverAccumMs = 0;
  private poiClaimSeq = 0;
  private trailSampleAccumMs = 0;

  // Stage 7.1 baked static structure sprite pool (1:1 synced with FrontierVisualSpecs)
  private readonly structureSpritesById = new Map<string, Phaser.GameObjects.Image>();
  private readonly structureSpriteKindById = new Map<string, FrontierStructureKind>();
  private colonyCoreSprite: Phaser.GameObjects.Image | null = null;
  private bakedStructuresReady = false;

  // Smooth runtime animation caches (turret barrel angle/recoil + sliding gate doors)
  private readonly turretVisualAngleById = new Map<string, number>();
  private readonly turretRecoilById = new Map<string, number>();
  private readonly gateOpenProgressById = new Map<string, number>();

  private windowShiftHeld = false;
  private hudMiningHeld = false;
  private inputBlocked = false;
  private touchMoveX = 0;
  private touchMoveY = 0;
  private currentZoom = CAMERA_DEFAULT_ZOOM;
  private targetZoom = CAMERA_DEFAULT_ZOOM;
  private lastHudEmitAtMs = -Infinity;
  private lastMiningStatus: MiningStepStatus = 'IDLE';
  private lastChunkKeyForHud = '';
  private extractionSeq = 0;
  private lastExtractionToast: FrontierExtractionToast | null = null;
  private worldSeedSalt = 0x51a7c0de;

  // Stage 3 modular construction mode runtime state
  private buildModeActive = false;
  private selectedBlueprintId: FrontierModularBlueprintId | null = null;
  private buildRotationDeg: BuildRotationDeg = 0;
  private buildUseManualEdgeRotation = false;
  private buildCursorWorldX = 160;
  private buildCursorWorldY = 0;
  private buildCursorControlledByManualNudge = false;
  private lastTouchSelectedTargetKey: string | null = null;
  private lastBuildConfirmAtMs = -Infinity;
  private buildRequestSeq = 0;
  private lastBuildPreview: ModularPlacementPreview | null = null;
  private lastBuildPreviewSig = '';

  // Stage 5 structure inspection / repair selection
  private selectedStructureId: string | null = null;
  private readonly onStructureSelected?: (structureId: string | null) => void;
  private readonly onScannerPulseResult?: (result: ScannerPulseResult) => void;
  private readonly onPoiInteracted?: (result: PoiInteractResult) => void;
  private readonly onWaypointChanged?: (waypoint: FrontierNavigationWaypoint | null) => void;

  // Single-path FPS-independent ship kinematics & post-physics smooth camera state
  private shipKinematicState: FrontierShipKinematicState = createInitialShipKinematicState(0, 0);
  private shipDamageFlashMs = 0;
  private cameraState: SmoothCameraState = {
    focusX: 0,
    focusY: 0,
    lookAheadX: 0,
    lookAheadY: 0,
    zoom: CAMERA_DEFAULT_ZOOM,
  };

  private handleWindowKeyDown: ((event: KeyboardEvent) => void) | null = null;
  private handleWindowKeyUp: ((event: KeyboardEvent) => void) | null = null;
  private handleWindowBlur: (() => void) | null = null;
  private handleWheelZoom: ((event: WheelEvent) => void) | null = null;

  constructor(config: FrontierSceneInitConfig) {
    super({ key: 'FrontierScene' });
    this.room = config.room;
    this.onHudUpdate = config.onHudUpdate;
    this.onBuildActionResult = config.onBuildActionResult;
    this.onBuildModeCancelled = config.onBuildModeCancelled;
    this.onBuildRotationChanged = config.onBuildRotationChanged;
    this.onGateToggled = config.onGateToggled;
    this.onStructureSelected = config.onStructureSelected;
    this.onScannerPulseResult = config.onScannerPulseResult;
    this.onPoiInteracted = config.onPoiInteracted;
    this.onWaypointChanged = config.onWaypointChanged;
  }

  public preload(): void {
    preloadSpaceVfxAndMeteorAssets(this);
  }

  public create(): void {
    const snap = this.room.getSnapshot();
    const bounds = this.room.getBounds();

    // Derive numeric salt for deterministic starfield tied to world seed
    let seedHash = 0x811c9dc5;
    for (let i = 0; i < snap.world.seed.length; i++) {
      seedHash ^= snap.world.seed.charCodeAt(i);
      seedHash = Math.imul(seedHash, 0x01000193) >>> 0;
    }
    this.worldSeedSalt = seedHash >>> 0;

    // Configure centered Frontier world bounds [-halfExtentPx, +halfExtentPx]
    this.physics.world.setBounds(
      -bounds.halfExtentPx,
      -bounds.halfExtentPx,
      bounds.totalExtentPx,
      bounds.totalExtentPx
    );
    this.cameras.main.setBackgroundColor('#030912');
    this.cameras.main.setBounds(
      -bounds.halfExtentPx - 220,
      -bounds.halfExtentPx - 220,
      bounds.totalExtentPx + 440,
      bounds.totalExtentPx + 440
    );
    this.cameras.main.setZoom(this.currentZoom);

    // Render layers (platforms under colony/structures, build preview above structures)
    this.bgGraphics = this.add.graphics().setDepth(0);
    this.landmarkGraphics = this.add.graphics().setDepth(4);
    this.platformGraphics = this.add.graphics().setDepth(6);
    this.colonyGraphics = this.add.graphics().setDepth(7);
    this.structureGraphics = this.add.graphics().setDepth(10);
    this.poiGraphics = this.add.graphics().setDepth(13);
    this.thrusterGraphics = this.add.graphics().setDepth(16);
    this.combatGraphics = this.add.graphics().setDepth(26);
    this.miningVfxGraphics = this.add.graphics().setDepth(28);
    this.explorationOverlayGraphics = this.add.graphics().setDepth(29);
    this.buildOverlayGraphics = this.add.graphics().setDepth(30);

    // Stage 7.1: Bake crisp 2x static structure textures once from FrontierVisualSpecs
    this.bakeStructureStaticTextures();

    // Colony Core label at (0,0)
    const corePos = snap.world.colony.corePosition;
    this.colonyLabel = this.add
      .text(corePos.x, corePos.y + 66, `${snap.world.colony.colonyName}\n[NÚCLEO · RECARGA]`, {
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        fontSize: '11px',
        color: '#6ee7b7',
        align: 'center',
        stroke: '#020617',
        strokeThickness: 3,
      })
      .setOrigin(0.5, 0)
      .setDepth(11);

    // Spawn player ship at a safe non-overlapping coordinate outside the solid Colony Core & obstacles
    const safeSpawn = this.room.findSafeSpawnPosition(
      snap.world.playerState.x,
      snap.world.playerState.y,
      FRONTIER_PHYSICS_CONFIG.SHIP_COLLISION_RADIUS_PX
    );
    const equippedHull = applySkinPaletteToHullSpec(
      PLAYER_BASE_CONFIG.hull,
      playerCosmeticStore.getEquippedSkinId()
    );
    this.player = new PlayerEntity(
      this,
      'frontier-offline-pilot',
      { x: safeSpawn.x, y: safeSpawn.y },
      equippedHull,
      PLAYER_BASE_CONFIG.defaultMounts
    );
    this.shipKinematicState = createInitialShipKinematicState(safeSpawn.x, safeSpawn.y, 0, 0);
    const body = this.player.getPhysicsBody();
    // Single-path deterministic ship kinematics: disable Arcade body motion integration to avoid dual-physics jitter
    body.moves = false;
    body.setCollideWorldBounds(false);
    body.setVelocity(0, 0);
    body.setAcceleration(0, 0);

    // Initialize smooth post-physics camera centered directly on spawn (replaces startFollow 1-frame lag)
    this.cameraState = {
      focusX: safeSpawn.x,
      focusY: safeSpawn.y,
      lookAheadX: 0,
      lookAheadY: 0,
      zoom: this.currentZoom,
    };
    this.targetZoom = this.currentZoom;
    this.cameras.main.centerOn(safeSpawn.x, safeSpawn.y);
    this.cameras.main.setZoom(this.currentZoom);

    this.initializeControls();
    this.initializeBuildPointerControls();

    // Populate initial 3x3 visible chunks around spawn
    this.syncVisibleChunkVisuals(safeSpawn.x, safeSpawn.y, true);
    this.emitHudSnapshot(0, null, true, snap);

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.cleanupSceneResources();
    });
    this.events.once(Phaser.Scenes.Events.DESTROY, () => {
      this.cleanupSceneResources();
    });
  }

  private initializeControls(): void {
    const keyboard = this.input.keyboard;
    if (keyboard) {
      this.keys = keyboard.addKeys(
        {
          W: Phaser.Input.Keyboard.KeyCodes.W,
          A: Phaser.Input.Keyboard.KeyCodes.A,
          S: Phaser.Input.Keyboard.KeyCodes.S,
          D: Phaser.Input.Keyboard.KeyCodes.D,
          UP: Phaser.Input.Keyboard.KeyCodes.UP,
          DOWN: Phaser.Input.Keyboard.KeyCodes.DOWN,
          LEFT: Phaser.Input.Keyboard.KeyCodes.LEFT,
          RIGHT: Phaser.Input.Keyboard.KeyCodes.RIGHT,
          SHIFT: Phaser.Input.Keyboard.KeyCodes.SHIFT,
        },
        false
      ) as NonNullable<FrontierScene['keys']>;
      keyboard.clearCaptures();
    }

    this.handleWindowKeyDown = (event: KeyboardEvent) => {
      if (isDomTextInputOrModalActive(this.inputBlocked)) return;

      if (event.key === 'Shift' || event.code === 'ShiftLeft' || event.code === 'ShiftRight') {
        this.windowShiftHeld = true;
        return;
      }

      if (this.buildModeActive && !event.repeat) {
        if (event.key === 'r' || event.key === 'R') {
          this.rotateBuildPreview(90);
          return;
        }
        if (event.key === 'Escape') {
          this.cancelBuildMode();
          return;
        }
      }

      if (!event.repeat && (event.key === 'e' || event.key === 'E')) {
        this.toggleNearbyGate();
        return;
      }

      if (!event.repeat && (event.key === 'q' || event.key === 'Q')) {
        this.triggerScannerPulse();
        return;
      }

      if (!event.repeat && !this.buildModeActive && (event.key === 'f' || event.key === 'F')) {
        this.interactWithNearbyPoi();
      }
    };
    this.handleWindowKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'Shift' || event.code === 'ShiftLeft' || event.code === 'ShiftRight') {
        this.windowShiftHeld = false;
      }
    };
    this.handleWindowBlur = () => {
      this.windowShiftHeld = false;
      this.hudMiningHeld = false;
      if (this.keys) {
        for (const k of Object.values(this.keys)) {
          k?.reset();
        }
      }
    };
    this.handleWheelZoom = (event: WheelEvent) => {
      if (isDomTextInputOrModalActive(this.inputBlocked)) return;
      const target = event.target as HTMLElement | null;
      if (target && target.closest('[data-ui-scroll="true"]')) {
        return;
      }
      if (Math.abs(event.deltaY) < 4) return;
      const step = event.deltaY > 0 ? -0.08 : 0.08;
      this.adjustZoom(step);
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.handleWindowKeyDown, { passive: true });
      window.addEventListener('keyup', this.handleWindowKeyUp, { passive: true });
      window.addEventListener('blur', this.handleWindowBlur);
      window.addEventListener('wheel', this.handleWheelZoom, { passive: true });
    }
  }

  private initializeBuildPointerControls(): void {
    this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => {
      if (!this.buildModeActive || pointer.wasTouch) return;
      if (isDomTextInputOrModalActive(this.inputBlocked)) return;
      const worldPt = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
      this.buildCursorWorldX = worldPt.x;
      this.buildCursorWorldY = worldPt.y;
      this.buildCursorControlledByManualNudge = false;
      this.buildUseManualEdgeRotation = false;
    });

    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      if (isDomTextInputOrModalActive(this.inputBlocked)) return;

      // Ignore clicks originating on interactive HUD controls overlaid above the canvas
      const domEvent = pointer.event as MouseEvent | TouchEvent | PointerEvent | undefined;
      const targetEl = domEvent?.target as HTMLElement | null;
      if (targetEl && targetEl.tagName !== 'CANVAS') {
        return;
      }

      if (!this.buildModeActive) {
        if (!pointer.wasTouch && !pointer.leftButtonDown()) return;
        const worldPt = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
        const hitId = this.pickStructureAtWorldPoint(worldPt.x, worldPt.y);
        this.selectStructure(hitId);
        return;
      }

      // Right-click cancels build mode cleanly without spending resources
      if (!pointer.wasTouch && pointer.rightButtonDown()) {
        this.cancelBuildMode();
        return;
      }

      const worldPt = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
      this.buildCursorWorldX = worldPt.x;
      this.buildCursorWorldY = worldPt.y;
      this.buildCursorControlledByManualNudge = false;
      this.buildUseManualEdgeRotation = false;

      if (pointer.wasTouch) {
        // Touch-friendly 2-tap flow: first tap previews exact cell/border; second tap on same target confirms
        const bp = this.selectedBlueprintId
          ? getFrontierBuildBlueprint(this.selectedBlueprintId)
          : null;
        const previewNow = this.selectedBlueprintId
          ? this.room.previewModularPlacement({
              blueprintId: this.selectedBlueprintId,
              worldX: worldPt.x,
              worldY: worldPt.y,
              rotationDeg: this.buildRotationDeg,
            })
          : null;
        const targetKey =
          previewNow && (bp?.placementMode === 'EDGE' || bp?.placementMode === 'CORNER')
            ? `${previewNow.edgeKey ?? ''}|${previewNow.gridX},${previewNow.gridY}`
            : `${previewNow?.gridX ?? 0},${previewNow?.gridY ?? 0}`;

        if (this.lastTouchSelectedTargetKey === targetKey) {
          this.confirmCurrentBuildPlacement();
        } else {
          this.lastTouchSelectedTargetKey = targetKey;
          this.lastBuildPreview = previewNow;
        }
        return;
      }

      // Desktop left-click confirms placement immediately
      if (pointer.leftButtonDown()) {
        this.confirmCurrentBuildPlacement();
      }
    });
  }

  public selectStructure(structureId: string | null): void {
    if (this.selectedStructureId === structureId) return;
    this.selectedStructureId = structureId;
    this.onStructureSelected?.(structureId);
    this.emitHudSnapshot(this.time?.now ?? 0, null, true);
  }

  private pickStructureAtWorldPoint(worldX: number, worldY: number): string | null {
    const snap = this.room.getSnapshot();
    const core = snap.world.colony.corePosition;
    if (Math.hypot(worldX - core.x, worldY - core.y) <= 56) {
      return 'colony_core';
    }
    const chunkSize = FRONTIER_OFFLINE_LIMITS.CHUNK_SIZE_PX;
    const halfChunk = chunkSize / 2;
    let bestId: string | null = null;
    let bestDist = 46;
    for (const st of Object.values(snap.world.structures)) {
      const wx = st.worldX ?? st.cx * chunkSize - halfChunk + st.localX;
      const wy = st.worldY ?? st.cy * chunkSize - halfChunk + st.localY;
      const dist = Math.hypot(worldX - wx, worldY - wy);
      // Prefer non-platform structures when overlapping a platform
      const isPlatform = st.kind === 'MODULAR_FLOOR' || st.kind === 'REINFORCED_PLATFORM';
      const weightedDist = isPlatform ? dist + 14 : dist;
      if (dist <= 44 && weightedDist < bestDist) {
        bestDist = weightedDist;
        bestId = st.structureId;
      }
    }
    return bestId;
  }

  // ============================================================================
  // Public Scene API for React HUD & Touch Controls
  // ============================================================================

  public setBuildMode(config: {
    readonly active: boolean;
    readonly blueprintId: FrontierModularBlueprintId | null;
    readonly rotationDeg: BuildRotationDeg;
  }): void {
    const wasActive = this.buildModeActive;
    this.buildModeActive = config.active && config.blueprintId !== null;
    this.selectedBlueprintId = this.buildModeActive ? config.blueprintId : null;
    this.buildRotationDeg = normalizeBuildRotation(config.rotationDeg);
    this.buildUseManualEdgeRotation = false;
    this.lastTouchSelectedTargetKey = null;

    if (this.buildModeActive && !wasActive && this.player) {
      const pos = this.player.getPosition();
      const snapped = snapWorldToBuildGrid(
        pos.x + FRONTIER_BUILD_CONFIG.GRID_CELL_PX * 2,
        pos.y
      );
      this.buildCursorWorldX = snapped.worldX;
      this.buildCursorWorldY = snapped.worldY;
      this.buildCursorControlledByManualNudge = true;
    }

    if (!this.buildModeActive) {
      this.lastBuildPreview = null;
      this.lastBuildPreviewSig = '';
    }
  }

  public rotateBuildPreview(deltaDeg: 90 | -90 = 90): BuildRotationDeg {
    if (!this.selectedBlueprintId) return this.buildRotationDeg;
    const bp = getFrontierBuildBlueprint(this.selectedBlueprintId);
    if (!bp || !bp.rotatable) {
      this.buildRotationDeg = 0;
      this.onBuildRotationChanged?.(0);
      return 0;
    }
    this.buildRotationDeg = normalizeBuildRotation(this.buildRotationDeg + deltaDeg);
    if (bp.placementMode === 'EDGE') {
      this.buildUseManualEdgeRotation = true;
    }
    this.onBuildRotationChanged?.(this.buildRotationDeg);
    return this.buildRotationDeg;
  }

  public nudgeBuildCursor(dxCells: number, dyCells: number): void {
    if (!this.buildModeActive) return;
    const snapped = snapWorldToBuildGrid(this.buildCursorWorldX, this.buildCursorWorldY);
    this.buildCursorWorldX =
      (snapped.gridX + Math.trunc(dxCells)) * FRONTIER_BUILD_CONFIG.GRID_CELL_PX;
    this.buildCursorWorldY =
      (snapped.gridY + Math.trunc(dyCells)) * FRONTIER_BUILD_CONFIG.GRID_CELL_PX;
    this.buildCursorControlledByManualNudge = true;
    this.lastTouchSelectedTargetKey = null;
  }

  public cancelBuildMode(): void {
    if (!this.buildModeActive && this.selectedBlueprintId === null) return;
    this.buildModeActive = false;
    this.selectedBlueprintId = null;
    this.buildUseManualEdgeRotation = false;
    this.lastBuildPreview = null;
    this.lastBuildPreviewSig = '';
    this.lastTouchSelectedTargetKey = null;
    this.onBuildModeCancelled?.();
  }

  public confirmCurrentBuildPlacement(): PlaceModularStructureResult | null {
    if (!this.buildModeActive || !this.selectedBlueprintId) return null;
    if (this.room.getSnapshot().isClosed) return null;

    const nowMs = this.time?.now ?? Date.now();
    if (nowMs - this.lastBuildConfirmAtMs < BUILD_CLICK_COOLDOWN_MS) {
      return null;
    }
    this.lastBuildConfirmAtMs = nowMs;

    this.buildRequestSeq += 1;
    const previewNow = this.room.previewModularPlacement({
      blueprintId: this.selectedBlueprintId,
      worldX: this.buildCursorWorldX,
      worldY: this.buildCursorWorldY,
      rotationDeg: this.buildRotationDeg,
      preferManualRotation: this.buildUseManualEdgeRotation,
    });
    const requestId = `bld_${this.room.worldId}_${this.selectedBlueprintId}_${
      previewNow.edgeKey ?? `${previewNow.gridX}_${previewNow.gridY}`
    }_${this.buildRequestSeq}`;

    const result = this.room.placeModularStructure({
      blueprintId: this.selectedBlueprintId,
      worldX: this.buildCursorWorldX,
      worldY: this.buildCursorWorldY,
      rotationDeg: this.buildRotationDeg,
      preferManualRotation: this.buildUseManualEdgeRotation,
      placementRequestId: requestId,
    });

    if (result.accepted && result.structure) {
      const bp = getFrontierBuildBlueprint(this.selectedBlueprintId);
      const colorHex = bp?.accentColorHex ?? '#34d399';
      const colorNum = hexToNumber(colorHex, 0x34d399);
      const fxX = result.structure.worldX ?? previewNow.worldX;
      const fxY = result.structure.worldY ?? previewNow.worldY;
      this.spawnMiningSparks(fxX, fxY, colorNum, 12);
      this.spawnShockwaveRing(fxX, fxY, 12, 54, colorNum, 2.4, 280);
      this.spawnFloatingExtractionText(
        fxX,
        fxY - 30,
        result.replacedStructureId ? `⇄ ${result.structure.name}` : `+ ${result.structure.name}`,
        colorHex
      );
      this.lastTouchSelectedTargetKey = null;
    }

    this.onBuildActionResult?.(result);
    return result;
  }

  public toggleNearbyGate(structureId?: string): ToggleGateDoorResult | null {
    if (!this.player || this.room.getSnapshot().isClosed) return null;
    let targetId = structureId;
    if (!targetId) {
      const pos = this.player.getPosition();
      const nearest = this.room.findNearestGateDoor(pos.x, pos.y, 150);
      if (!nearest) return null;
      targetId = nearest.structure.structureId;
    }

    const res = this.room.toggleGateDoor(targetId);
    if (res.accepted) {
      const st = this.room.getSnapshot().world.structures[targetId];
      if (st && st.worldX !== undefined && st.worldY !== undefined) {
        this.spawnFloatingExtractionText(
          st.worldX,
          st.worldY - 24,
          res.doorState === 'OPEN' ? 'COMPUERTA ABIERTA' : 'COMPUERTA CERRADA',
          res.doorState === 'OPEN' ? '#34d399' : '#22d3ee'
        );
      }
    }
    this.onGateToggled?.(res);
    return res;
  }

  // ============================================================================
  // Stage 7.2 Public Exploration API (Scanner, POIs & Navigation Waypoints)
  // ============================================================================

  public triggerScannerPulse(): ScannerPulseResult | null {
    if (!this.player || this.room.getSnapshot().isClosed) return null;
    const res = this.room.runScannerPulse();

    if (res.accepted) {
      this.activeScannerWave = {
        originX: res.originX,
        originY: res.originY,
        maxRadiusPx: res.radiusPx,
        elapsedMs: 0,
        durationMs: 1200,
      };
      this.scannerPings.length = 0;
      for (const poi of res.detectedPois) {
        if (poi.status === 'CLAIMED') continue;
        this.scannerPings.push({
          poiId: poi.poiId,
          worldX: poi.globalX,
          worldY: poi.globalY,
          color: hexToNumber(poi.accentColorHex, 0x38bdf8),
          lifeMs: 5200,
          maxLifeMs: 5200,
        });
      }
      const pos = this.player.getPosition();
      this.visibleChunksCache = this.room.getVisibleChunksAround(pos.x, pos.y, 1);
      const label =
        res.newlyScannedPois.length > 0
          ? `ESCÁNER: +${res.newlyScannedPois.length} SEÑAL${res.newlyScannedPois.length === 1 ? '' : 'ES'}`
          : res.newlyDiscoveredChunkKeys.length > 0
            ? `ESCÁNER: +${res.newlyDiscoveredChunkKeys.length} SECTOR${res.newlyDiscoveredChunkKeys.length === 1 ? '' : 'ES'}`
            : 'ESCÁNER ACTIVO';
      this.spawnFloatingExtractionText(res.originX, res.originY - 38, label, '#38bdf8');
      this.emitHudSnapshot(this.time?.now ?? 0, null, true);
    }

    this.onScannerPulseResult?.(res);
    return res;
  }

  public interactWithNearbyPoi(poiId?: string): PoiInteractResult | null {
    if (!this.player || this.room.getSnapshot().isClosed) return null;
    const targetId = poiId ?? this.room.findNearestInteractablePoi()?.poi.poiId;
    if (!targetId) return null;

    this.poiClaimSeq += 1;
    const requestId = `poi_${this.room.worldId}_${targetId}_${this.poiClaimSeq}`;
    const res = this.room.interactWithPoi(targetId, { claimRequestId: requestId });

    if (res.accepted && res.poi) {
      const accentNum = hexToNumber(res.poi.accentColorHex, 0x38bdf8);
      this.spawnMiningSparks(res.poi.globalX, res.poi.globalY, accentNum, 18);
      this.spawnShockwaveRing(res.poi.globalX, res.poi.globalY, 12, 92, accentNum, 2.8, 420);
      if (res.poi.revealsSurroundingChunks) {
        this.spawnShockwaveRing(res.poi.globalX, res.poi.globalY, 20, 260, 0x38bdf8, 2.4, 720);
      }
      this.spawnFloatingExtractionText(
        res.poi.globalX,
        res.poi.globalY - res.poi.radiusPx - 12,
        `${res.poi.displayName.toUpperCase()} · OK`,
        res.poi.accentColorHex
      );

      // Remove claimed POI from active scanner pings and clear matching waypoint
      for (let i = this.scannerPings.length - 1; i >= 0; i--) {
        if (this.scannerPings[i].poiId === res.poi.poiId) {
          this.scannerPings.splice(i, 1);
        }
      }
      if (this.activeWaypoint?.poiId === res.poi.poiId) {
        this.activeWaypoint = null;
        this.onWaypointChanged?.(null);
      }

      const pos = this.player.getPosition();
      this.visibleChunksCache = this.room.getVisibleChunksAround(pos.x, pos.y, 1);
      this.emitHudSnapshot(this.time?.now ?? 0, null, true);
    }

    this.onPoiInteracted?.(res);
    return res;
  }

  public setNavigationWaypoint(waypoint: FrontierNavigationWaypoint | null): void {
    this.activeWaypoint = waypoint;
    this.onWaypointChanged?.(waypoint);
    if (waypoint && this.player) {
      const pos = this.player.getPosition();
      this.spawnFloatingExtractionText(
        pos.x,
        pos.y - 34,
        `RUMBO: ${waypoint.label.toUpperCase()}`,
        waypoint.accentColorHex
      );
    }
    this.emitHudSnapshot(this.time?.now ?? 0, null, true);
  }

  public getNavigationWaypoint(): FrontierNavigationWaypoint | null {
    return this.activeWaypoint;
  }

  public setHudMiningHeld(active: boolean): void {
    this.hudMiningHeld = active;
  }

  public setTouchMoveVector(x: number, y: number): void {
    this.touchMoveX = Number.isFinite(x) ? Phaser.Math.Clamp(x, -1, 1) : 0;
    this.touchMoveY = Number.isFinite(y) ? Phaser.Math.Clamp(y, -1, 1) : 0;
  }

  public setInputBlocked(blocked: boolean): void {
    this.inputBlocked = blocked;
    if (blocked) {
      this.windowShiftHeld = false;
      this.hudMiningHeld = false;
      this.touchMoveX = 0;
      this.touchMoveY = 0;
    }
  }

  public adjustZoom(delta: number): void {
    this.targetZoom = Phaser.Math.Clamp(
      Math.round((this.targetZoom + delta) * 100) / 100,
      CAMERA_MIN_ZOOM,
      CAMERA_MAX_ZOOM
    );
  }

  public syncFinalPositionNow(): void {
    if (!this.player || this.room.getSnapshot().isClosed) return;
    const pos = this.player.getPosition();
    try {
      this.room.syncShipPosition(pos.x, pos.y);
    } catch {
      // Ignore if already closed
    }
  }

  public update(time: number, delta: number): void {
    if (!this.player) return;
    const preSnap = this.room.getSnapshot();
    if (preSnap.isClosed) {
      this.shipKinematicState.vx = 0;
      this.shipKinematicState.vy = 0;
      const body = this.player.getPhysicsBody();
      body.setVelocity(0, 0);
      body.setAcceleration(0, 0);
      return;
    }

    const safeDelta = Number.isFinite(delta) ? Math.max(0, Math.min(100, delta)) : 16.6667;
    const blocked = isDomTextInputOrModalActive(this.inputBlocked);

    // 1. Single-path FPS-independent ship movement & continuous 2D solid collisions
    this.updateShipMovement(blocked, safeDelta);

    // 2. Post-physics smooth camera follow & zoom (zero 1-frame jitter on collision or turns)
    stepSmoothCameraFollow({
      state: this.cameraState,
      targetX: this.shipKinematicState.x,
      targetY: this.shipKinematicState.y,
      targetVx: this.shipKinematicState.vx,
      targetVy: this.shipKinematicState.vy,
      targetZoom: this.targetZoom,
      deltaMs: safeDelta,
    });
    this.currentZoom = this.cameraState.zoom;
    this.cameras.main.setZoom(this.cameraState.zoom);
    this.cameras.main.centerOn(this.cameraState.focusX, this.cameraState.focusY);

    // 3. Sync ship position & advance synchronized 60 Hz enemy kinematics + 250 ms simulation quanta
    const shipPos = this.player.getPosition();
    const posSync = this.room.syncShipPosition(shipPos.x, shipPos.y);
    const simStep = this.room.stepColonySimulation(safeDelta);

    // 4. Aim world point from mouse pointer (computed against up-to-date post-physics camera)
    const pointer = this.input.activePointer;
    const aimPoint = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
    if (this.buildModeActive && !this.buildCursorControlledByManualNudge && !pointer.wasTouch) {
      this.buildCursorWorldX = aimPoint.x;
      this.buildCursorWorldY = aimPoint.y;
    }

    // 5. Evaluate read-only build placement preview when in construction mode
    let buildPreviewChanged = false;
    if (this.buildModeActive && this.selectedBlueprintId) {
      const preview = this.room.previewModularPlacement({
        blueprintId: this.selectedBlueprintId,
        worldX: this.buildCursorWorldX,
        worldY: this.buildCursorWorldY,
        rotationDeg: this.buildRotationDeg,
        preferManualRotation: this.buildUseManualEdgeRotation,
      });
      this.lastBuildPreview = preview;
      const sig = `${this.selectedBlueprintId}|${preview.edgeKey ?? ''}|${preview.gridX}|${preview.gridY}|${preview.rotationDeg}|${preview.valid}|${preview.reason ?? ''}|${preview.replacesStructureId ?? ''}`;
      if (sig !== this.lastBuildPreviewSig) {
        this.lastBuildPreviewSig = sig;
        buildPreviewChanged = true;
      }
    } else {
      this.lastBuildPreview = null;
    }

    // 6. Progressive Shift-mining (disabled cleanly while actively placing a structure)
    const isShiftHeld =
      !blocked &&
      !this.buildModeActive &&
      (this.windowShiftHeld || Boolean(this.keys?.SHIFT.isDown) || this.hudMiningHeld);

    const miningStep = this.room.stepMining({
      deltaMs: safeDelta,
      isShiftHeld,
      aimWorldX: aimPoint.x,
      aimWorldY: aimPoint.y,
    });

    // 7. Delta-normalized progressive turret aim rotation toward active mining target or pointer
    const aimTargetX =
      miningStep.isMiningActive && miningStep.target
        ? miningStep.target.globalX
        : this.buildModeActive
          ? this.buildCursorWorldX
          : aimPoint.x;
    const aimTargetY =
      miningStep.isMiningActive && miningStep.target
        ? miningStep.target.globalY
        : this.buildModeActive
          ? this.buildCursorWorldY
          : aimPoint.y;
    const desiredAimAngle = Math.atan2(aimTargetY - shipPos.y, aimTargetX - shipPos.x);
    this.shipKinematicState.aimAngleRad = dampAngleExp(
      this.shipKinematicState.aimAngleRad,
      desiredAimAngle,
      FRONTIER_SHIP_MOTION_CONFIG.aimTurnRateRadPerSec,
      safeDelta / 1000
    );
    this.player.setAimAngle(this.shipKinematicState.aimAngleRad);
    this.player.updateVisualEffects(safeDelta, time);

    // 8. Handle extraction pulse VFX + immediate asteroid visual refresh
    if (miningStep.pulseResult?.accepted) {
      const pulse = miningStep.pulseResult;
      const updatedNode = pulse.asteroidId ? this.room.findAsteroidById(pulse.asteroidId) : null;
      if (updatedNode) {
        const accentNum = hexToNumber(updatedNode.accentColorHex, 0xf59e0b);
        this.refreshSingleAsteroidVisual(updatedNode);
        this.spawnMiningSparks(
          updatedNode.globalX,
          updatedNode.globalY,
          accentNum,
          pulse.depleted ? 16 : 8
        );
        if (pulse.depleted) {
          this.spawnShockwaveRing(
            updatedNode.globalX,
            updatedNode.globalY,
            updatedNode.radiusPx * 0.5,
            updatedNode.radiusPx * 1.9,
            accentNum,
            2.4,
            320
          );
        }
        const resLabel = RESOURCE_LABELS_ES[updatedNode.resourceKind];
        const popupLabel = pulse.depleted
          ? `+${pulse.extractedAmount} ${resLabel} · AGOTADO`
          : `+${pulse.extractedAmount} ${resLabel}`;
        this.spawnFloatingExtractionText(
          updatedNode.globalX,
          updatedNode.globalY - updatedNode.radiusPx - 8,
          popupLabel,
          updatedNode.accentColorHex
        );
      }
      this.player.applyVisualBarrelRecoil('primary-center-barrel', 5);
      this.extractionSeq += 1;
      this.lastExtractionToast = {
        seq: this.extractionSeq,
        resourceKind: pulse.resourceKind ?? 'minerals',
        amount: pulse.extractedAmount,
        depleted: pulse.depleted,
        asteroidName: updatedNode?.displayName ?? 'Asteroide',
      };
    }

    // 9. Refresh 3x3 chunk visuals window around ship + passive close-flyby POI discovery
    this.syncVisibleChunkVisuals(shipPos.x, shipPos.y, false);
    let poiDiscoveryTriggered = false;
    this.poiAutoDiscoverAccumMs += safeDelta;
    if (this.poiAutoDiscoverAccumMs >= 320) {
      this.poiAutoDiscoverAccumMs = 0;
      const discoveredNow = this.room.autoDiscoverNearbyPois();
      if (discoveredNow.length > 0) {
        poiDiscoveryTriggered = true;
        this.visibleChunksCache = this.room.getVisibleChunksAround(shipPos.x, shipPos.y, 1);
        for (const p of discoveredNow) {
          this.spawnShockwaveRing(
            p.globalX,
            p.globalY,
            16,
            78,
            hexToNumber(p.accentColorHex, 0x38bdf8),
            2.2,
            380
          );
          this.spawnFloatingExtractionText(
            p.globalX,
            p.globalY - p.radiusPx - 10,
            `SEÑAL: ${p.displayName}`,
            p.accentColorHex
          );
        }
      }
    }

    // 9a. Auto-clear active Navigation Waypoint on arrival
    let waypointClearedOnArrival = false;
    if (this.activeWaypoint) {
      const wpDist = Math.hypot(
        this.activeWaypoint.worldX - shipPos.x,
        this.activeWaypoint.worldY - shipPos.y
      );
      if (wpDist <= FRONTIER_EXPLORATION_CONFIG.WAYPOINT_ARRIVAL_RADIUS_PX) {
        const arrivedLabel = this.activeWaypoint.label;
        const arrivedColor = this.activeWaypoint.accentColorHex;
        this.activeWaypoint = null;
        this.onWaypointChanged?.(null);
        waypointClearedOnArrival = true;
        this.spawnFloatingExtractionText(
          shipPos.x,
          shipPos.y - 40,
          `DESTINO ALCANZADO · ${arrivedLabel}`,
          arrivedColor
        );
      }
    }

    // 9b. Consume Stage 5 combat events for traveling bolts, turret recoil, shockwaves & damage flashes
    const combatEvents = this.room.drainCombatEvents();
    for (const ev of combatEvents) {
      if (ev.type === 'TURRET_SHOT') {
        this.pushCombatBeam({
          fromX: ev.fromX,
          fromY: ev.fromY,
          toX: ev.toX,
          toY: ev.toY,
          color: 0x38bdf8,
          width: 3.2,
          lifeMs: 210,
          maxLifeMs: 210,
        });
        this.turretRecoilById.set(ev.turretId, 1.0);
        this.spawnShockwaveRing(ev.toX, ev.toY, 4, ev.killed ? 46 : 22, ev.killed ? 0xfb7185 : 0x38bdf8, ev.killed ? 2.8 : 1.8, ev.killed ? 340 : 180);
        if (ev.killed) {
          this.spawnShockwaveRing(ev.toX, ev.toY, 8, 62, 0xf97316, 2.0, 420);
        }
        this.spawnMiningSparks(ev.toX, ev.toY, ev.killed ? 0xfb7185 : 0x38bdf8, ev.killed ? 14 : 6);
        if (ev.killed) {
          this.spawnFloatingExtractionText(ev.toX, ev.toY - 18, 'HOSTIL DESTRUIDO', '#fda4af');
        }
      } else if (ev.type === 'ENEMY_ATTACK') {
        this.pushCombatBeam({
          fromX: ev.fromX,
          fromY: ev.fromY,
          toX: ev.toX,
          toY: ev.toY,
          color: 0xf43f5e,
          width: 2.6,
          lifeMs: 185,
          maxLifeMs: 185,
        });
        this.spawnShockwaveRing(ev.toX, ev.toY, 4, 24, 0xf97316, 2.0, 200);
        this.spawnMiningSparks(ev.toX, ev.toY, 0xf97316, 6);
        this.spawnFloatingExtractionText(ev.toX, ev.toY - 22, `-${ev.damageApplied}`, '#fb7185');
        if (ev.targetId === 'player') {
          this.shipDamageFlashMs = 210;
        }
      } else if (ev.type === 'STRUCTURE_DESTROYED') {
        this.spawnShockwaveRing(ev.x, ev.y, 10, 68, 0xf43f5e, 3.0, 440);
        this.spawnShockwaveRing(ev.x, ev.y, 6, 44, 0xfbbf24, 2.2, 300);
        this.spawnMiningSparks(ev.x, ev.y, 0xf43f5e, 18);
        this.spawnFloatingExtractionText(ev.x, ev.y - 26, '¡ESTRUCTURA DESTRUIDA!', '#f43f5e');
        if (this.selectedStructureId === ev.structureId) {
          this.selectedStructureId = null;
          this.onStructureSelected?.(null);
        }
      }
    }

    // Read ONE post-step snapshot to share across all rendering & HUD passes (eliminates 3x per-frame deep clones)
    const frameSnap = this.room.getSnapshot();

    // 10. Draw viewport background, landmarks, platforms, Colony Core, structures, POIs, enemies & VFX
    this.drawViewportBackground(time);
    this.drawVisibleLandmarks(time);
    this.drawColonyAndStructures(time, safeDelta, frameSnap);
    this.drawVisiblePois(time, shipPos.x, shipPos.y);
    this.drawEnemiesAndCombatVfx(time, safeDelta, simStep.motionInterpolationAlpha, frameSnap);
    this.updateAndDrawThrusterTrail(time, safeDelta);
    this.updateAndDrawSparks(safeDelta);
    this.drawMiningVfx(time, isShiftHeld, miningStep);
    this.drawExplorationOverlays(time, safeDelta, shipPos.x, shipPos.y);
    this.drawBuildModeOverlay(time, frameSnap);

    // 11. Emit throttled HUD snapshot (or immediately on extraction / combat / status / chunk / preview change)
    const forceHud =
      poiDiscoveryTriggered ||
      waypointClearedOnArrival ||
      buildPreviewChanged ||
      simStep.gridStatusChanged ||
      simStep.turretShotsCount > 0 ||
      simStep.enemyAttacksCount > 0 ||
      simStep.spawnedEnemyIds.length > 0 ||
      simStep.defeatedEnemyIds.length > 0 ||
      simStep.destroyedStructureIds.length > 0 ||
      simStep.waveStarted !== null ||
      simStep.waveCleared !== null ||
      simStep.defeatTriggered ||
      Boolean(miningStep.pulseResult?.accepted) ||
      miningStep.status !== this.lastMiningStatus ||
      posSync.chunkKey !== this.lastChunkKeyForHud;
    this.emitHudSnapshot(time, miningStep, forceHud, frameSnap);
  }

  private pushCombatBeam(beam: CombatBeamVfx): void {
    if (this.combatBeams.length >= MAX_COMBAT_BEAMS) {
      this.combatBeams.shift();
    }
    this.combatBeams.push(beam);
  }

  private spawnShockwaveRing(
    x: number,
    y: number,
    startRadius: number,
    endRadius: number,
    color: number,
    lineWidth: number,
    maxLifeMs: number
  ): void {
    if (this.shockwaves.length >= MAX_SHOCKWAVES) {
      this.shockwaves.shift();
    }
    this.shockwaves.push({
      x,
      y,
      startRadius,
      endRadius,
      color,
      lineWidth,
      lifeMs: maxLifeMs,
      maxLifeMs,
    });
  }

  private updateShipMovement(blocked: boolean, deltaMs: number): void {
    if (!this.player) return;

    let moveX = 0;
    let moveY = 0;
    if (!blocked) {
      if (this.keys) {
        if (this.keys.A.isDown || this.keys.LEFT.isDown) moveX -= 1;
        if (this.keys.D.isDown || this.keys.RIGHT.isDown) moveX += 1;
        if (this.keys.W.isDown || this.keys.UP.isDown) moveY -= 1;
        if (this.keys.S.isDown || this.keys.DOWN.isDown) moveY += 1;
      }
      if (moveX === 0 && moveY === 0 && (Math.abs(this.touchMoveX) > 0.01 || Math.abs(this.touchMoveY) > 0.01)) {
        moveX = this.touchMoveX;
        moveY = this.touchMoveY;
      }
    }

    const stepResult = stepFrontierShipKinematics({
      state: this.shipKinematicState,
      deltaMs,
      inputX: moveX,
      inputY: moveY,
      resolveCollision: (step) =>
        this.room.resolveShipPhysicsStep({
          prevX: step.prevX,
          prevY: step.prevY,
          targetX: step.targetX,
          targetY: step.targetY,
          vx: step.vx,
          vy: step.vy,
          radius: step.radius,
          includeAsteroids: true,
        }),
    });

    this.player.setPosition(stepResult.x, stepResult.y);
    this.player.setHullRotation(stepResult.hullRotationRad);
    // Keep Arcade body velocity readable in sync for HUD/utilities while body.moves stays false
    this.player.getPhysicsBody().setVelocity(stepResult.vx, stepResult.vy);
  }

  private syncVisibleChunkVisuals(shipX: number, shipY: number, forceRebuild: boolean): void {
    const visible = this.room.getVisibleChunksAround(shipX, shipY, 1);
    this.visibleChunksCache = visible;

    const sig = visible.map((c) => c.chunkKey).join('|');
    if (!forceRebuild && sig === this.lastVisibleChunkSignature) {
      return;
    }
    this.lastVisibleChunkSignature = sig;

    const activeKeys = new Set<string>(visible.map((c) => c.chunkKey));

    for (const [key, group] of this.chunkVisuals.entries()) {
      if (!activeKeys.has(key)) {
        group.root.destroy(true);
        this.chunkVisuals.delete(key);
      }
    }

    for (const chunk of visible) {
      if (!this.chunkVisuals.has(chunk.chunkKey)) {
        this.chunkVisuals.set(chunk.chunkKey, this.createChunkVisualGroup(chunk));
      }
    }
  }

  private createChunkVisualGroup(chunk: OfflineComposedChunk): ChunkVisualGroup {
    const root = this.add.container(0, 0).setDepth(12);
    const asteroidsMap = new Map<string, AsteroidVisualRecord>();

    for (const node of chunk.asteroids) {
      const visual = this.createAsteroidVisual(node);
      root.add(visual.container);
      asteroidsMap.set(node.asteroidId, visual);
    }

    return {
      chunkKey: chunk.chunkKey,
      root,
      asteroids: asteroidsMap,
    };
  }

  private createAsteroidVisual(node: OfflineAsteroidNode): AsteroidVisualRecord {
    const container = this.add.container(node.globalX, node.globalY);
    const accentNum = hexToNumber(node.accentColorHex, 0xf59e0b);
    const variant = pickAsteroidMeteorVariant(node);

    let rockSprite: Phaser.GameObjects.Image | null = null;
    let fallbackRockGfx: Phaser.GameObjects.Graphics | null = null;

    if (this.textures.exists(variant.textureKey)) {
      rockSprite = this.add.image(0, 0, variant.textureKey);
      rockSprite.setOrigin(0.5, 0.5);
      rockSprite.setRotation(node.rotationRad);
      const maxDim = Math.max(variant.widthPx, variant.heightPx, 24);
      const targetScale = (node.radiusPx * 2.15) / maxDim;
      rockSprite.setScale(targetScale);
      container.add(rockSprite);
    } else {
      fallbackRockGfx = this.add.graphics();
      container.add(fallbackRockGfx);
    }

    const overlayGfx = this.add.graphics();
    container.add(overlayGfx);

    const record: AsteroidVisualRecord = {
      asteroidId: node.asteroidId,
      container,
      rockSprite,
      fallbackRockGfx,
      overlayGfx,
      baseRadiusPx: node.radiusPx,
      accentColorNum: accentNum,
      remainingYield: node.remainingYield,
      maxYield: node.maxYield,
      depleted: node.depleted,
    };

    this.applyAsteroidVisualState(record, node);
    return record;
  }

  private applyAsteroidVisualState(record: AsteroidVisualRecord, node: OfflineAsteroidNode): void {
    record.remainingYield = node.remainingYield;
    record.maxYield = node.maxYield;
    record.depleted = node.depleted;

    const r = record.baseRadiusPx;
    const ratio = node.maxYield > 0 ? Math.max(0, Math.min(1, node.remainingYield / node.maxYield)) : 0;

    if (record.rockSprite) {
      if (node.depleted) {
        record.rockSprite.setTint(0x334155);
        record.rockSprite.setAlpha(0.42);
      } else if (node.resourceKind === 'crystal') {
        record.rockSprite.setTint(0xf0abfc);
        record.rockSprite.setAlpha(0.96);
      } else if (node.resourceKind === 'alloy') {
        record.rockSprite.setTint(0xbae6fd);
        record.rockSprite.setAlpha(0.96);
      } else {
        record.rockSprite.setTint(0xfde68a);
        record.rockSprite.setAlpha(0.98);
      }
    }

    if (record.fallbackRockGfx) {
      const g = record.fallbackRockGfx;
      g.clear();
      const sides = 7;
      const pts: Phaser.Math.Vector2[] = [];
      for (let i = 0; i < sides; i++) {
        const a = (i * Math.PI * 2) / sides + node.rotationRad;
        const wobble = i % 2 === 0 ? 1 : 0.82;
        pts.push(new Phaser.Math.Vector2(Math.cos(a) * r * wobble, Math.sin(a) * r * wobble));
      }
      g.fillStyle(node.depleted ? 0x1e293b : 0x334155, node.depleted ? 0.5 : 0.92);
      g.lineStyle(2, node.depleted ? 0x475569 : record.accentColorNum, node.depleted ? 0.45 : 0.9);
      g.fillPoints(pts, true);
      g.strokePoints(pts, true);
    }

    const og = record.overlayGfx;
    og.clear();

    if (node.depleted) {
      og.lineStyle(1.6, 0x64748b, 0.5);
      og.strokeCircle(0, 0, r + 4);
      og.lineStyle(1.5, 0x94a3b8, 0.45);
      og.beginPath();
      og.moveTo(-r * 0.42, -r * 0.35);
      og.lineTo(r * 0.12, r * 0.05);
      og.lineTo(r * 0.45, -r * 0.25);
      og.moveTo(-r * 0.15, r * 0.42);
      og.lineTo(r * 0.12, r * 0.05);
      og.strokePath();
    } else {
      og.lineStyle(2, record.accentColorNum, 0.28 + ratio * 0.36);
      og.strokeCircle(0, 0, r + 5);

      og.fillStyle(record.accentColorNum, 0.65);
      const veinCount = Math.max(1, Math.ceil(ratio * 3));
      for (let i = 0; i < veinCount; i++) {
        const a = node.rotationRad + i * 2.1;
        og.fillCircle(Math.cos(a) * r * 0.38, Math.sin(a) * r * 0.38, 3.2);
      }

      if (ratio < 0.999) {
        const barW = Math.max(34, r * 1.4);
        const barH = 5;
        const barX = -barW / 2;
        const barY = r + 12;
        og.fillStyle(0x020617, 0.85);
        og.fillRoundedRect(barX - 1, barY - 1, barW + 2, barH + 2, 2);
        og.fillStyle(record.accentColorNum, 0.95);
        og.fillRoundedRect(barX, barY, Math.max(2, barW * ratio), barH, 2);
      }
    }
  }

  private refreshSingleAsteroidVisual(node: OfflineAsteroidNode): void {
    const group = this.chunkVisuals.get(node.chunkKey);
    if (!group) return;
    const record = group.asteroids.get(node.asteroidId);
    if (!record) return;
    this.applyAsteroidVisualState(record, node);
  }

  private drawViewportBackground(timeMs: number): void {
    const g = this.bgGraphics;
    if (!g) return;
    g.clear();

    const cam = this.cameras.main;
    const view = cam.worldView;
    const pad = 160;
    const minX = view.x - pad;
    const maxX = view.x + view.width + pad;
    const minY = view.y - pad;
    const maxY = view.y + view.height + pad;

    const bounds = this.room.getBounds();
    const chunkSize = FRONTIER_OFFLINE_LIMITS.CHUNK_SIZE_PX;
    const halfChunk = chunkSize / 2;

    for (const chunk of this.visibleChunksCache) {
      const tint = hexToNumber(chunk.biome.accentColorHex, 0x0ea5e9);
      g.fillStyle(tint, 0.032);
      g.fillRect(chunk.originX, chunk.originY, chunk.sizePx, chunk.sizePx);
    }

    const startCellX = Math.floor(minX / STAR_CELL_SIZE_PX);
    const endCellX = Math.floor(maxX / STAR_CELL_SIZE_PX);
    const startCellY = Math.floor(minY / STAR_CELL_SIZE_PX);
    const endCellY = Math.floor(maxY / STAR_CELL_SIZE_PX);

    for (let cy = startCellY; cy <= endCellY; cy++) {
      for (let cx = startCellX; cx <= endCellX; cx++) {
        for (let s = 0; s < 5; s++) {
          const h = hash2DInt(cx * 13 + s, cy * 17 - s, this.worldSeedSalt);
          const sx = cx * STAR_CELL_SIZE_PX + ((h & 0xffff) / 65536) * STAR_CELL_SIZE_PX;
          const sy = cy * STAR_CELL_SIZE_PX + (((h >>> 16) & 0xffff) / 65536) * STAR_CELL_SIZE_PX;
          const twinkle = 0.35 + 0.35 * Math.sin(timeMs * 0.0018 + (h & 255));
          const starRadius = (h & 7) === 0 ? 2.1 : (h & 3) === 0 ? 1.4 : 1.0;
          const color = (h & 15) === 0 ? 0x7dd3fc : (h & 15) === 1 ? 0xfde68a : 0xe2e8f0;
          g.fillStyle(color, twinkle * 0.65);
          g.fillCircle(sx, sy, starRadius);
        }
      }
    }

    const subStep = 400;
    const firstSubX = Math.floor(minX / subStep) * subStep;
    const firstSubY = Math.floor(minY / subStep) * subStep;
    g.lineStyle(1, 0x0f293d, 0.28);
    g.beginPath();
    for (let x = firstSubX; x <= maxX; x += subStep) {
      if (x < -bounds.halfExtentPx || x > bounds.halfExtentPx) continue;
      g.moveTo(x, Math.max(minY, -bounds.halfExtentPx));
      g.lineTo(x, Math.min(maxY, bounds.halfExtentPx));
    }
    for (let y = firstSubY; y <= maxY; y += subStep) {
      if (y < -bounds.halfExtentPx || y > bounds.halfExtentPx) continue;
      g.moveTo(Math.max(minX, -bounds.halfExtentPx), y);
      g.lineTo(Math.min(maxX, bounds.halfExtentPx), y);
    }
    g.strokePath();

    const firstChunkIdxX = Math.floor((minX + halfChunk) / chunkSize);
    const lastChunkIdxX = Math.ceil((maxX + halfChunk) / chunkSize);
    const firstChunkIdxY = Math.floor((minY + halfChunk) / chunkSize);
    const lastChunkIdxY = Math.ceil((maxY + halfChunk) / chunkSize);

    g.lineStyle(1.5, 0x14b8a6, 0.2);
    g.beginPath();
    for (let ix = firstChunkIdxX; ix <= lastChunkIdxX; ix++) {
      const x = ix * chunkSize - halfChunk;
      if (x < -bounds.halfExtentPx || x > bounds.halfExtentPx) continue;
      g.moveTo(x, Math.max(minY, -bounds.halfExtentPx));
      g.lineTo(x, Math.min(maxY, bounds.halfExtentPx));
    }
    for (let iy = firstChunkIdxY; iy <= lastChunkIdxY; iy++) {
      const y = iy * chunkSize - halfChunk;
      if (y < -bounds.halfExtentPx || y > bounds.halfExtentPx) continue;
      g.moveTo(Math.max(minX, -bounds.halfExtentPx), y);
      g.lineTo(Math.min(maxX, bounds.halfExtentPx), y);
    }
    g.strokePath();

    g.lineStyle(4, 0xf43f5e, 0.58);
    g.strokeRect(
      -bounds.halfExtentPx,
      -bounds.halfExtentPx,
      bounds.totalExtentPx,
      bounds.totalExtentPx
    );
  }

  private drawVisibleLandmarks(timeMs: number): void {
    const g = this.landmarkGraphics;
    if (!g) return;
    g.clear();

    const pulse = 0.5 + 0.5 * Math.sin(timeMs * 0.0022);
    for (const chunk of this.visibleChunksCache) {
      for (const lm of chunk.landmarks) {
        const col = hexToNumber(lm.accentColorHex, 0x38bdf8);
        if (lm.archetype === 'NEBULA_CLOUD' || lm.archetype === 'RADIATION_POCKET') {
          g.fillStyle(col, 0.075);
          g.fillCircle(lm.globalX, lm.globalY, lm.radiusPx);
          g.lineStyle(1, col, 0.14);
          g.strokeCircle(lm.globalX, lm.globalY, lm.radiusPx * 0.72);
        } else if (lm.archetype === 'STARLIGHT_RIFT' || lm.archetype === 'ION_FILAMENT') {
          const dx = Math.cos(lm.rotationRad) * lm.radiusPx;
          const dy = Math.sin(lm.rotationRad) * lm.radiusPx;
          g.lineStyle(2.5, col, 0.18 + pulse * 0.14);
          g.beginPath();
          g.moveTo(lm.globalX - dx, lm.globalY - dy);
          g.lineTo(lm.globalX + dx, lm.globalY + dy);
          g.strokePath();
        } else {
          g.lineStyle(1.4, col, 0.24);
          g.strokeCircle(lm.globalX, lm.globalY, lm.radiusPx * 0.45);
          g.lineStyle(1, col, 0.14);
          g.strokeCircle(lm.globalX, lm.globalY, lm.radiusPx * (0.28 + pulse * 0.1));
        }
      }
    }
  }

  /**
   * Stage 7.1: Bakes static primitives from `FRONTIER_STRUCTURE_VISUAL_SPECS` once per kind
   * into crisp 2x GPU textures so placed structures match catalog SVG illustrations 1:1
   * without redrawing dozens of static polygons every frame.
   */
  private bakeStructureStaticTextures(): void {
    const kinds = Object.keys(FRONTIER_STRUCTURE_VISUAL_SPECS) as FrontierStructureKind[];
    const g = this.make.graphics({ x: 0, y: 0 }, false);
    try {
      for (const kind of kinds) {
        const key = getStructureTextureKey(kind);
        if (this.textures.exists(key)) continue;
        const spec = FRONTIER_STRUCTURE_VISUAL_SPECS[kind];
        const halfPx = spec.halfExtentPx;
        const texSize = halfPx * 2 * STRUCTURE_BAKE_SCALE;
        const center = halfPx * STRUCTURE_BAKE_SCALE;

        g.clear();
        drawVisualPrimitivesToGraphics(
          g,
          spec.staticPrimitives,
          center,
          center,
          0,
          STRUCTURE_BAKE_SCALE,
          1,
          null,
          0.5
        );
        g.generateTexture(key, texSize, texSize);
      }
      this.bakedStructuresReady = true;
    } catch {
      this.bakedStructuresReady = false;
    } finally {
      g.destroy();
    }
  }

  private drawGateDoorDynamicBarrier(
    g: Phaser.GameObjects.Graphics,
    wx: number,
    wy: number,
    rotDeg: BuildRotationDeg,
    alpha: number,
    tintOverride: number | null,
    pulse: number,
    options?: {
      readonly placementMode?: FrontierStructurePlacementMode;
      readonly doorState?: FrontierDoorState;
      readonly doorOpenProgress?: number;
    }
  ): void {
    const pick = (base: number) => (tintOverride !== null ? tintOverride : base);
    const cell = FRONTIER_BUILD_CONFIG.GRID_CELL_PX;
    const isEdge = options?.placementMode === 'EDGE';
    const openProgress =
      options?.doorOpenProgress !== undefined
        ? Phaser.Math.Clamp(options.doorOpenProgress, 0, 1)
        : options?.doorState === 'OPEN'
          ? 1
          : 0;
    const thickness = isEdge ? FRONTIER_BUILD_CONFIG.WALL_EDGE_THICKNESS_PX : 24;
    const gateSpan = isEdge ? cell - 26 : 32;

    if (openProgress > 0.05) {
      drawRotatedRect(
        g,
        wx,
        wy,
        0,
        0,
        gateSpan,
        4,
        rotDeg,
        pick(0x10b981),
        0.24 * openProgress * alpha,
        pick(0x34d399),
        0.52 * openProgress * alpha,
        1
      );
    }

    const closedRatio = 1 - openProgress;
    if (closedRatio > 0.03) {
      const panelW = gateSpan * 0.5 * closedRatio;
      const panelCenterOffset = gateSpan * 0.5 - panelW * 0.5;
      const barrierH = Math.max(8, thickness - 4);
      const barrierFillAlpha = (0.48 + pulse * 0.28) * closedRatio * alpha;
      const barrierStrokeAlpha = 0.94 * Math.min(1, closedRatio + 0.2) * alpha;
      drawRotatedRect(
        g,
        wx,
        wy,
        -panelCenterOffset,
        0,
        panelW,
        barrierH,
        rotDeg,
        pick(0x22d3ee),
        barrierFillAlpha,
        pick(0xa5f3fc),
        barrierStrokeAlpha,
        1.6
      );
      drawRotatedRect(
        g,
        wx,
        wy,
        panelCenterOffset,
        0,
        panelW,
        barrierH,
        rotDeg,
        pick(0x22d3ee),
        barrierFillAlpha,
        pick(0xa5f3fc),
        barrierStrokeAlpha,
        1.6
      );
    }
  }

  private drawModularStructureShape(
    g: Phaser.GameObjects.Graphics,
    kind: FrontierStructureKind,
    wx: number,
    wy: number,
    rotDeg: BuildRotationDeg,
    alpha: number,
    tintOverride: number | null,
    timeMs: number,
    options?: {
      readonly placementMode?: FrontierStructurePlacementMode;
      readonly doorState?: FrontierDoorState;
      readonly doorOpenProgress?: number;
      readonly dynamicOnly?: boolean;
    }
  ): void {
    const pulse = 0.5 + 0.5 * Math.sin(timeMs * 0.004);
    const angleRad = (rotDeg * Math.PI) / 180;
    const spec = getStructureVisualSpec(kind);

    // Legacy Stage 3 cell-centered L-shaped MODULAR_CORNER fallback
    if (kind === 'MODULAR_CORNER' && options?.placementMode !== 'CORNER' && !options?.dynamicOnly) {
      const pick = (base: number) => (tintOverride !== null ? tintOverride : base);
      drawRotatedRect(g, wx, wy, 14, 0, 48, 22, rotDeg, pick(0x0c2438), 0.95 * alpha, pick(0x0ea5e9), 0.95 * alpha, 2);
      drawRotatedRect(g, wx, wy, 0, 14, 22, 48, rotDeg, pick(0x0c2438), 0.95 * alpha, pick(0x0ea5e9), 0.95 * alpha, 2);
      g.fillStyle(pick(0x38bdf8), 0.85 * alpha);
      g.fillCircle(wx, wy, 5);
      return;
    }

    if (!options?.dynamicOnly) {
      drawVisualPrimitivesToGraphics(
        g,
        spec.staticPrimitives,
        wx,
        wy,
        angleRad,
        1,
        alpha,
        tintOverride,
        pulse
      );
    }

    if (spec.dynamicPrimitives.length > 0) {
      drawVisualPrimitivesToGraphics(
        g,
        spec.dynamicPrimitives,
        wx,
        wy,
        angleRad,
        1,
        alpha,
        tintOverride,
        pulse
      );
    }

    if (kind === 'GATE_DOOR') {
      this.drawGateDoorDynamicBarrier(g, wx, wy, rotDeg, alpha, tintOverride, pulse, options);
    }
  }


  private drawColonyAndStructures(
    timeMs: number,
    deltaMs: number,
    snap: OfflineFrontierRoomSnapshot
  ): void {
    const platG = this.platformGraphics;
    const colG = this.colonyGraphics;
    const strG = this.structureGraphics;
    if (!platG || !colG || !strG) return;

    platG.clear();
    colG.clear();
    strG.clear();

    const core = snap.world.colony.corePosition;
    const pulse = 0.5 + 0.5 * Math.sin(timeMs * 0.003);
    const isNear = this.room.isNearColonyCore();
    const chunkSize = FRONTIER_OFFLINE_LIMITS.CHUNK_SIZE_PX;
    const halfChunk = chunkSize / 2;
    const view = this.cameras.main.worldView;
    const dtSec = deltaMs / 1000;

    // 1. Recharge perimeter ring + power conduits from linked installations to Colony Core
    colG.lineStyle(
      isNear ? 2.4 : 1.5,
      isNear ? 0x34d399 : 0x14b8a6,
      isNear ? 0.55 + pulse * 0.25 : 0.22
    );
    colG.strokeCircle(core.x, core.y, FRONTIER_MINING_CONFIG.COLONY_RECHARGE_RADIUS_PX);

    const structures = Object.values(snap.world.structures);
    const connectedRelays: Array<{ id: string; x: number; y: number }> = [];
    for (const st of structures) {
      if (st.linkedCoreId === 'colony_core' && st.hp > 0 && getStructurePowerProfile(st.kind).relaysPower) {
        const rx = st.worldX ?? st.cx * chunkSize - halfChunk + st.localX;
        const ry = st.worldY ?? st.cy * chunkSize - halfChunk + st.localY;
        connectedRelays.push({ id: st.structureId, x: rx, y: ry });
      }
    }

    for (const st of structures) {
      const wx = st.worldX ?? st.cx * chunkSize - halfChunk + st.localX;
      const wy = st.worldY ?? st.cy * chunkSize - halfChunk + st.localY;
      const profile = getStructurePowerProfile(st.kind);
      const opState = st.operationalState ?? 'ACTIVE';

      // Smoothly animate GATE_DOOR open/close progress even while offscreen
      let doorOpenProgress: number | undefined;
      if (st.kind === 'GATE_DOOR') {
        const targetOpen = st.doorState === 'OPEN' ? 1 : 0;
        const current = this.gateOpenProgressById.get(st.structureId) ?? targetOpen;
        const step = 5.5 * dtSec;
        const next =
          current < targetOpen
            ? Math.min(targetOpen, current + step)
            : Math.max(targetOpen, current - step);
        this.gateOpenProgressById.set(st.structureId, next);
        doorOpenProgress = next;
      }

      // Draw live power conduit for connected power-participating modules
      if (profile.role !== 'PASSIVE' && st.linkedCoreId === 'colony_core' && opState !== 'DAMAGED') {
        const directDist = Math.hypot(wx - core.x, wy - core.y);
        let anchorX = core.x;
        let anchorY = core.y;
        if (directDist > FRONTIER_COLONY_CONFIG.CORE_DIRECT_GRID_RADIUS_PX) {
          let bestDist = Number.POSITIVE_INFINITY;
          for (const relay of connectedRelays) {
            if (relay.id === st.structureId) continue;
            const d = Math.hypot(wx - relay.x, wy - relay.y);
            if (d < bestDist) {
              bestDist = d;
              anchorX = relay.x;
              anchorY = relay.y;
            }
          }
        }
        const conduitColor = opState === 'NO_POWER' ? 0xf59e0b : 0x2dd4bf;
        const conduitAlpha = opState === 'NO_POWER' ? 0.16 + pulse * 0.14 : 0.22 + pulse * 0.14;
        colG.lineStyle(1.5, conduitColor, conduitAlpha);
        colG.beginPath();
        colG.moveTo(anchorX, anchorY);
        colG.lineTo(wx, wy);
        colG.strokePath();
      }

      // Cull structures far outside camera view (hide pooled baked sprite if off-screen)
      const inView =
        wx >= view.x - 140 &&
        wx <= view.x + view.width + 140 &&
        wy >= view.y - 140 &&
        wy <= view.y + view.height + 140;

      const rot = normalizeBuildRotation(st.rotationDeg);
      const isPlatform =
        st.layer === 'PLATFORM' ||
        st.kind === 'MODULAR_FLOOR' ||
        st.kind === 'REINFORCED_PLATFORM';
      const targetGfx = isPlatform ? platG : strG;
      const shapeAlpha = opState === 'DAMAGED' ? 0.55 : opState === 'DISCONNECTED' ? 0.76 : 1;
      const tintOverride = opState === 'DAMAGED' ? 0xf43f5e : null;

      // Use baked static texture sprite when available (except legacy non-CORNER MODULAR_CORNER)
      const canUseBakedSprite =
        this.bakedStructuresReady &&
        !(st.kind === 'MODULAR_CORNER' && st.placementMode !== 'CORNER') &&
        this.textures.exists(getStructureTextureKey(st.kind));

      if (!inView) {
        const existingSprite = this.structureSpritesById.get(st.structureId);
        if (existingSprite) {
          existingSprite.setVisible(false);
        }
        continue;
      }

      if (canUseBakedSprite) {
        let sprite = this.structureSpritesById.get(st.structureId);
        const prevKind = this.structureSpriteKindById.get(st.structureId);
        const texKey = getStructureTextureKey(st.kind);
        if (!sprite) {
          sprite = this.add
            .image(wx, wy, texKey)
            .setScale(1 / STRUCTURE_BAKE_SCALE)
            .setDepth(isPlatform ? 5 : 9);
          this.structureSpritesById.set(st.structureId, sprite);
          this.structureSpriteKindById.set(st.structureId, st.kind);
        } else if (prevKind !== st.kind) {
          sprite.setTexture(texKey).setDepth(isPlatform ? 5 : 9);
          this.structureSpriteKindById.set(st.structureId, st.kind);
        }
        sprite.setPosition(wx, wy);
        sprite.setAngle(rot);
        sprite.setAlpha(shapeAlpha);
        if (tintOverride !== null) {
          sprite.setTint(tintOverride);
        } else {
          sprite.clearTint();
        }
        sprite.setVisible(true);

        // Render only dynamic animated overlays (pulsing cores, gate barriers) above baked sprite
        this.drawModularStructureShape(
          targetGfx,
          st.kind,
          wx,
          wy,
          rot,
          shapeAlpha,
          tintOverride,
          timeMs,
          {
            placementMode: st.placementMode,
            doorState: st.doorState,
            doorOpenProgress,
            dynamicOnly: true,
          }
        );
      } else {
        this.drawModularStructureShape(
          targetGfx,
          st.kind,
          wx,
          wy,
          rot,
          shapeAlpha,
          tintOverride,
          timeMs,
          {
            placementMode: st.placementMode,
            doorState: st.doorState,
            doorOpenProgress,
          }
        );
      }

      // Subtle operational status pip on power-participating modules
      if (!isPlatform && profile.role !== 'PASSIVE') {
        const dotColor =
          opState === 'ACTIVE'
            ? 0x34d399
            : opState === 'NO_POWER'
              ? 0xf59e0b
              : opState === 'DISCONNECTED'
                ? 0x94a3b8
                : 0xf43f5e;
        const pipOffsetX = st.placementMode === 'EDGE' ? 0 : 24;
        const pipOffsetY = st.placementMode === 'EDGE' ? -12 : -24;
        strG.fillStyle(0x020617, 0.88);
        strG.fillCircle(wx + pipOffsetX, wy + pipOffsetY, 5.5);
        strG.fillStyle(dotColor, opState === 'NO_POWER' ? 0.45 + pulse * 0.5 : 0.95);
        strG.fillCircle(wx + pipOffsetX, wy + pipOffsetY, 3.6);
      }

      // Stage 5: Structure HP bar whenever damaged
      if (st.maxHp > 0 && st.hp < st.maxHp) {
        const hpRatio = Math.max(0, Math.min(1, st.hp / st.maxHp));
        const barW = st.placementMode === 'EDGE' ? 38 : 48;
        const barH = 5;
        const barX = wx - barW / 2;
        const barY = wy - (st.placementMode === 'EDGE' ? 20 : 38);
        const barColor = hpRatio > 0.6 ? 0x34d399 : hpRatio > 0.3 ? 0xf59e0b : 0xf43f5e;
        strG.fillStyle(0x020617, 0.9);
        strG.fillRect(barX - 1, barY - 1, barW + 2, barH + 2);
        strG.fillStyle(barColor, 0.96);
        strG.fillRect(barX, barY, Math.max(2, barW * hpRatio), barH);
      }

      // Stage 5: Highlight selected structure + show Turret firing radius when selected
      if (this.selectedStructureId === st.structureId) {
        strG.lineStyle(2.2, 0x38bdf8, 0.92);
        strG.strokeCircle(wx, wy, st.placementMode === 'EDGE' ? 26 : 44);
        if (st.kind === 'TURRET' || st.kind === 'HEAVY_TURRET') {
          strG.lineStyle(1.4, st.kind === 'HEAVY_TURRET' ? 0xfb7185 : 0x38bdf8, 0.32);
          strG.strokeCircle(
            wx,
            wy,
            st.kind === 'HEAVY_TURRET'
              ? FRONTIER_DEFENSE_CONFIG.HEAVY_TURRET_RANGE_PX
              : FRONTIER_DEFENSE_CONFIG.TURRET_RANGE_PX
          );
        }
      }
    }

    // 1b. Automatic seamless junction caps where 2+ edge walls/gates meet at a shared vertex
    const vertexTouchCount = new Map<string, { x: number; y: number; count: number }>();
    for (const st of structures) {
      if (
        st.placementMode === 'EDGE' &&
        st.edgeSide &&
        st.gridX !== undefined &&
        st.gridY !== undefined
      ) {
        const geom = computeCanonicalEdgeGeometry(st.gridX, st.gridY, st.edgeSide);
        for (const ep of geom.endpoints) {
          const prev = vertexTouchCount.get(ep.vertexKey);
          if (prev) {
            prev.count += 1;
          } else {
            vertexTouchCount.set(ep.vertexKey, { x: ep.x, y: ep.y, count: 1 });
          }
        }
      }
    }
    const capSize = FRONTIER_BUILD_CONFIG.WALL_EDGE_THICKNESS_PX + 2;
    for (const v of vertexTouchCount.values()) {
      if (v.count < 2) continue;
      if (
        v.x < view.x - 60 ||
        v.x > view.x + view.width + 60 ||
        v.y < view.y - 60 ||
        v.y > view.y + view.height + 60
      ) {
        continue;
      }
      strG.fillStyle(0x0c2438, 0.98);
      strG.lineStyle(1.8, 0x38bdf8, 0.95);
      strG.fillRect(v.x - capSize / 2, v.y - capSize / 2, capSize, capSize);
      strG.strokeRect(v.x - capSize / 2, v.y - capSize / 2, capSize, capSize);
      strG.fillStyle(0x7dd3fc, 0.85);
      strG.fillCircle(v.x, v.y, 2.5);
    }

    // 1c. Prune baked sprites for dismantled/destroyed structures
    if (this.structureSpritesById.size > structures.length) {
      const liveIds = snap.world.structures;
      for (const [id, sprite] of this.structureSpritesById.entries()) {
        if (!liveIds[id]) {
          sprite.destroy();
          this.structureSpritesById.delete(id);
          this.structureSpriteKindById.delete(id);
        }
      }
    }

    // 2. Colony Core Hexagonal Station at (0,0) — synced 1:1 with FRONTIER_STRUCTURE_VISUAL_SPECS.COLONY_CORE
    const coreHpRatio =
      snap.world.colony.coreMaxHp > 0
        ? Math.max(0, Math.min(1, snap.world.colony.coreHp / snap.world.colony.coreMaxHp))
        : 0;
    const isCoreDefeated = snap.world.colony.status === 'DEFEATED' || snap.world.colony.coreHp <= 0;
    const coreStrokeColor = isCoreDefeated
      ? 0xf43f5e
      : coreHpRatio <= 0.35
        ? 0xf97316
        : coreHpRatio < 1
          ? 0xf59e0b
          : 0x34d399;

    const coreTexKey = getStructureTextureKey('COLONY_CORE');
    if (this.bakedStructuresReady && this.textures.exists(coreTexKey)) {
      if (!this.colonyCoreSprite) {
        this.colonyCoreSprite = this.add
          .image(core.x, core.y, coreTexKey)
          .setScale(1 / STRUCTURE_BAKE_SCALE)
          .setDepth(8);
      }
      this.colonyCoreSprite.setPosition(core.x, core.y);
      if (isCoreDefeated) {
        this.colonyCoreSprite.setTint(0xf43f5e);
        this.colonyCoreSprite.setAlpha(0.75);
      } else {
        this.colonyCoreSprite.clearTint();
        this.colonyCoreSprite.setAlpha(1);
      }
      drawVisualPrimitivesToGraphics(
        strG,
        FRONTIER_STRUCTURE_VISUAL_SPECS.COLONY_CORE.dynamicPrimitives,
        core.x,
        core.y,
        0,
        1,
        1,
        isCoreDefeated ? 0xf43f5e : null,
        pulse
      );
    } else {
      drawVisualPrimitivesToGraphics(
        colG,
        FRONTIER_STRUCTURE_VISUAL_SPECS.COLONY_CORE.staticPrimitives,
        core.x,
        core.y,
        0,
        1,
        1,
        isCoreDefeated ? 0xf43f5e : null,
        pulse
      );
      drawVisualPrimitivesToGraphics(
        colG,
        FRONTIER_STRUCTURE_VISUAL_SPECS.COLONY_CORE.dynamicPrimitives,
        core.x,
        core.y,
        0,
        1,
        1,
        isCoreDefeated ? 0xf43f5e : null,
        pulse
      );
    }

    if (this.selectedStructureId === 'colony_core') {
      strG.lineStyle(2.4, 0x38bdf8, 0.92);
      strG.strokeCircle(core.x, core.y, 58);
    }

    if (coreHpRatio < 1) {
      const barW = 76;
      const barH = 7;
      const barX = core.x - barW / 2;
      const barY = core.y - 60;
      strG.fillStyle(0x020617, 0.92);
      strG.fillRect(barX - 1, barY - 1, barW + 2, barH + 2);
      strG.fillStyle(coreStrokeColor, 0.98);
      strG.fillRect(barX, barY, Math.max(0, barW * coreHpRatio), barH);
    }

    if (this.colonyLabel) {
      this.colonyLabel.setPosition(core.x, core.y + 56);
    }
  }

  private drawEnemiesAndCombatVfx(
    timeMs: number,
    deltaMs: number,
    motionAlpha: number,
    snap: OfflineFrontierRoomSnapshot
  ): void {
    const g = this.combatGraphics;
    if (!g) return;
    g.clear();

    const threat = snap.world.colony.threatState;
    const enemies = threat?.enemies ?? [];
    const pulse = 0.5 + 0.5 * Math.sin(timeMs * 0.008);
    const chunkSize = FRONTIER_OFFLINE_LIMITS.CHUNK_SIZE_PX;
    const halfChunk = chunkSize / 2;
    const dtSec = deltaMs / 1000;

    // Precompute interpolated visual transforms for live enemies (smooth at 60/120/144 Hz, zero wall penetration)
    const enemyVisualById = new Map<
      string,
      { x: number; y: number; headingRad: number; speedRatio: number; hitFlashRatio: number }
    >();
    for (const enemy of enemies) {
      if (enemy.hp <= 0) continue;
      const tr = this.room.getEnemyVisualTransform(enemy.enemyId, motionAlpha);
      enemyVisualById.set(enemy.enemyId, {
        x: tr?.x ?? enemy.x,
        y: tr?.y ?? enemy.y,
        headingRad: tr?.headingRad ?? 0,
        speedRatio: tr?.speedRatio ?? 0,
        hitFlashRatio: tr?.hitFlashRatio ?? 0,
      });
    }

    // 1. Active Turret smooth barrel tracking, recoil kickback & muzzle glow
    for (const st of Object.values(snap.world.structures)) {
      if ((st.kind !== 'TURRET' && st.kind !== 'HEAVY_TURRET') || st.operationalState !== 'ACTIVE') continue;
      const tx = st.worldX ?? st.cx * chunkSize - halfChunk + st.localX;
      const ty = st.worldY ?? st.cy * chunkSize - halfChunk + st.localY;

      // Decay barrel recoil smoothly
      const prevRecoil = this.turretRecoilById.get(st.structureId) ?? 0;
      const nextRecoil = Math.max(0, prevRecoil - dtSec * 6.5);
      if (nextRecoil > 0.001) {
        this.turretRecoilById.set(st.structureId, nextRecoil);
      } else {
        this.turretRecoilById.delete(st.structureId);
      }

      const targetId = st.turret?.currentTargetEnemyId;
      if (!targetId) continue;
      const targetVis = enemyVisualById.get(targetId);
      if (!targetVis) continue;

      const desiredAimAngle = Math.atan2(targetVis.y - ty, targetVis.x - tx);
      const prevAngle = this.turretVisualAngleById.get(st.structureId) ?? desiredAimAngle;
      const smoothAimAngle = dampAngleExp(prevAngle, desiredAimAngle, 14.0, dtSec);
      this.turretVisualAngleById.set(st.structureId, smoothAimAngle);

      const cosA = Math.cos(smoothAimAngle);
      const sinA = Math.sin(smoothAimAngle);
      const barrelLen = 24 - nextRecoil * 6;
      const tipX = tx + cosA * barrelLen;
      const tipY = ty + sinA * barrelLen;

      // Turret tracking barrel with recoil kickback
      g.lineStyle(4.2, 0x38bdf8, 0.96);
      g.beginPath();
      g.moveTo(tx - cosA * (nextRecoil * 3), ty - sinA * (nextRecoil * 3));
      g.lineTo(tipX, tipY);
      g.strokePath();

      // Brief muzzle flash glow immediately after firing
      if (nextRecoil > 0.45) {
        const flashRatio = (nextRecoil - 0.45) / 0.55;
        g.fillStyle(0x7dd3fc, 0.55 * flashRatio);
        g.fillCircle(tipX, tipY, 4 + flashRatio * 6);
        g.fillStyle(0xffffff, 0.9 * flashRatio);
        g.fillCircle(tipX, tipY, 2 + flashRatio * 2.5);
      }

      // Subtle lock-on line to interpolated enemy position
      g.lineStyle(1, 0x38bdf8, 0.22);
      g.beginPath();
      g.moveTo(tipX, tipY);
      g.lineTo(targetVis.x, targetVis.y);
      g.strokePath();
    }

    // 2. Hostile enemies rendered from smooth 60/120Hz interpolated transforms (zero Vector2 allocations)
    const view = this.cameras.main.worldView;
    const setEnemyPt = (
      out: Phaser.Math.Vector2,
      ex: number,
      ey: number,
      cos: number,
      sin: number,
      lx: number,
      ly: number
    ) => {
      out.set(ex + lx * cos - ly * sin, ey + lx * sin + ly * cos);
    };

    for (const enemy of enemies) {
      if (enemy.hp <= 0) continue;
      const vis = enemyVisualById.get(enemy.enemyId);
      const ex = vis?.x ?? enemy.x;
      const ey = vis?.y ?? enemy.y;
      if (
        ex < view.x - 100 ||
        ex > view.x + view.width + 100 ||
        ey < view.y - 100 ||
        ey > view.y + view.height + 100
      ) {
        continue;
      }

      const angle = vis?.headingRad ?? 0;
      const speedRatio = vis?.speedRatio ?? 0;
      const hitFlash = vis?.hitFlashRatio ?? 0;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const flicker = 0.85 + 0.15 * Math.sin(timeMs * 0.045 + ex * 0.05);

      const enemySpec = getEnemyVisualSpec(enemy.archetype);
      const plumeColorNum = hexColorToNumber(enemySpec.palette.plumeColor, 0xf43f5e);
      const hullFillNum = hexColorToNumber(enemySpec.palette.hullFill, 0x3b0714);
      const hullStrokeNum = hexColorToNumber(enemySpec.palette.hullStroke, 0xfda4af);
      const coreGlowNum = hexColorToNumber(enemySpec.palette.coreGlow, 0xf43f5e);

      // Smooth rear propulsion plume scaled by actual velocity (driven by FrontierVisualSpecs)
      if (speedRatio > 0.08) {
        const plumeLen = enemySpec.plumeBaseLen * speedRatio * flicker;
        setEnemyPt(PLUME_SCRATCH_PTS[0], ex, ey, cos, sin, enemySpec.plumeOriginX, -enemySpec.plumeHalfWidth);
        setEnemyPt(PLUME_SCRATCH_PTS[1], ex, ey, cos, sin, enemySpec.plumeOriginX - plumeLen, 0);
        setEnemyPt(PLUME_SCRATCH_PTS[2], ex, ey, cos, sin, enemySpec.plumeOriginX, enemySpec.plumeHalfWidth);
        g.fillStyle(plumeColorNum, 0.35 + speedRatio * 0.35);
        g.fillPoints(PLUME_SCRATCH_PTS, true);
      }

      // Enemy aura, exact hull polygon & detail primitives from shared FrontierVisualSpecs (zero alloc)
      g.fillStyle(hitFlash > 0.1 ? 0xffffff : coreGlowNum, 0.14 + pulse * 0.09 + hitFlash * 0.25);
      g.fillCircle(ex, ey, enemySpec.auraRadiusPx);

      const hullCount = enemySpec.hullPoints.length;
      const hullPts =
        hullCount === 7
          ? ENEMY_HULL_7_PTS
          : hullCount === 6
            ? ENEMY_HULL_6_PTS
            : POLY_SCRATCH_POOL[hullCount] ?? ENEMY_HULL_4_PTS;
      for (let i = 0; i < hullCount; i++) {
        setEnemyPt(hullPts[i], ex, ey, cos, sin, enemySpec.hullPoints[i][0], enemySpec.hullPoints[i][1]);
      }
      const strokeW = enemy.archetype === 'SIEGE_CRUISER' ? 2.4 : enemy.archetype === 'RAIDER_CORVETTE' ? 2 : 1.8;
      g.fillStyle(hitFlash > 0.25 ? 0xfda4af : hullFillNum, 0.96);
      g.lineStyle(strokeW, hitFlash > 0.25 ? 0xffffff : hullStrokeNum, 0.98);
      g.fillPoints(hullPts, true);
      g.strokePoints(hullPts, true);

      drawVisualPrimitivesToGraphics(
        g,
        enemySpec.detailPrimitives,
        ex,
        ey,
        angle,
        1,
        1,
        hitFlash > 0.25 ? 0xffffff : null,
        pulse
      );

      g.fillStyle(hitFlash > 0.25 ? 0xffffff : coreGlowNum, 0.94);
      g.fillCircle(ex, ey, enemySpec.coreRadiusPx);

      // Enemy HP bar tracked smoothly to interpolated position
      const ratio = enemy.maxHp > 0 ? Math.max(0, Math.min(1, enemy.hp / enemy.maxHp)) : 0;
      const barW = enemy.archetype === 'SIEGE_CRUISER' ? 46 : 32;
      const barH = 4;
      const barX = ex - barW / 2;
      const barY = ey - (enemy.archetype === 'SIEGE_CRUISER' ? 32 : 22);
      g.fillStyle(0x020617, 0.88);
      g.fillRect(barX - 1, barY - 1, barW + 2, barH + 2);
      g.fillStyle(0xf43f5e, 0.96);
      g.fillRect(barX, barY, Math.max(2, barW * ratio), barH);
    }

    // 3. Animated combat beams with fast traveling plasma/laser bolt heads
    for (let i = this.combatBeams.length - 1; i >= 0; i--) {
      const b = this.combatBeams[i];
      b.lifeMs -= deltaMs;
      if (b.lifeMs <= 0) {
        this.combatBeams.splice(i, 1);
        continue;
      }
      const alpha = Math.max(0, b.lifeMs / b.maxLifeMs);
      const progress = Math.min(1, (1 - alpha) * 2.2);
      const headX = b.fromX + (b.toX - b.fromX) * progress;
      const headY = b.fromY + (b.toY - b.fromY) * progress;
      const tailStart = Math.max(0, progress - 0.55);
      const tailX = b.fromX + (b.toX - b.fromX) * tailStart;
      const tailY = b.fromY + (b.toY - b.fromY) * tailStart;

      // Full fading ionization glow
      g.lineStyle(b.width * 2.0, b.color, alpha * 0.28);
      g.beginPath();
      g.moveTo(b.fromX, b.fromY);
      g.lineTo(headX, headY);
      g.strokePath();

      // Crisp bright traveling core bolt
      g.lineStyle(b.width, 0xffffff, alpha * 0.95);
      g.beginPath();
      g.moveTo(tailX, tailY);
      g.lineTo(headX, headY);
      g.strokePath();

      // Glowing bolt tip
      g.fillStyle(b.color, alpha * 0.85);
      g.fillCircle(headX, headY, b.width * 1.35);
      g.fillStyle(0xffffff, alpha);
      g.fillCircle(headX, headY, b.width * 0.65);
    }

    // 4. Expanding impact & destruction shockwave rings
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.lifeMs -= deltaMs;
      if (sw.lifeMs <= 0) {
        this.shockwaves.splice(i, 1);
        continue;
      }
      const t = 1 - Math.max(0, sw.lifeMs / sw.maxLifeMs);
      const eased = 1 - (1 - t) * (1 - t);
      const radius = sw.startRadius + (sw.endRadius - sw.startRadius) * eased;
      const alpha = (1 - t) * 0.9;
      g.lineStyle(Math.max(1, sw.lineWidth * (1 - t * 0.55)), sw.color, alpha);
      g.strokeCircle(sw.x, sw.y, radius);
    }
  }

  private drawBuildModeOverlay(timeMs: number, snap: OfflineFrontierRoomSnapshot): void {
    const g = this.buildOverlayGraphics;
    if (!g) return;
    g.clear();

    if (!this.buildModeActive || !this.selectedBlueprintId || !this.player) {
      return;
    }

    const shipPos = this.player.getPosition();
    const cell = FRONTIER_BUILD_CONFIG.GRID_CELL_PX;
    const halfCell = cell / 2;
    const range = FRONTIER_BUILD_CONFIG.MAX_BUILD_RANGE_FROM_SHIP_PX;
    const activeBp = getFrontierBuildBlueprint(this.selectedBlueprintId);
    const activeMode = activeBp?.placementMode ?? 'CELL';

    // 1. Placement range circle around ship
    g.lineStyle(1.6, 0x2dd4bf, 0.38);
    g.strokeCircle(shipPos.x, shipPos.y, range);

    // 2. Local 80px modular build grid inside ship's build reach
    const minGx = Math.floor((shipPos.x - range) / cell);
    const maxGx = Math.ceil((shipPos.x + range) / cell);
    const minGy = Math.floor((shipPos.y - range) / cell);
    const maxGy = Math.ceil((shipPos.y + range) / cell);

    g.lineStyle(1, 0x14b8a6, activeMode === 'CELL' ? 0.22 : 0.11);
    for (let gy = minGy; gy <= maxGy; gy++) {
      for (let gx = minGx; gx <= maxGx; gx++) {
        const cx = gx * cell;
        const cy = gy * cell;
        if (Math.hypot(cx - shipPos.x, cy - shipPos.y) <= range + halfCell) {
          g.strokeRect(cx - halfCell, cy - halfCell, cell, cell);
        }
      }
    }

    // 2b. When placing EDGE walls/gates or CORNER bastions, highlight all valid platform borders clearly
    if (activeMode === 'EDGE' || activeMode === 'CORNER') {
      const validEdges = this.room.getValidPlatformEdgesNear(shipPos.x, shipPos.y, range);
      const seenVertices = new Set<string>();
      for (const item of validEdges) {
        const isHorizontal = item.edge.orientation === 'H';
        const isReplaceableWall =
          activeBp?.kind === 'GATE_DOOR' &&
          (item.occupiedKind === 'WALL_SEGMENT' || item.occupiedKind === 'ARMORED_WALL');

        if (activeMode === 'EDGE') {
          if (item.occupiedKind === null || isReplaceableWall) {
            const hlColor = isReplaceableWall ? 0x22d3ee : 0x34d399;
            g.lineStyle(isReplaceableWall ? 3.2 : 2.6, hlColor, isReplaceableWall ? 0.65 : 0.45);
            g.beginPath();
            if (isHorizontal) {
              g.moveTo(item.edge.worldX - halfCell + 4, item.edge.worldY);
              g.lineTo(item.edge.worldX + halfCell - 4, item.edge.worldY);
            } else {
              g.moveTo(item.edge.worldX, item.edge.worldY - halfCell + 4);
              g.lineTo(item.edge.worldX, item.edge.worldY + halfCell - 4);
            }
            g.strokePath();
          }
        } else {
          for (const ep of item.edge.endpoints) {
            if (seenVertices.has(ep.vertexKey)) continue;
            seenVertices.add(ep.vertexKey);
            g.fillStyle(0x34d399, 0.32);
            g.lineStyle(1.6, 0x34d399, 0.72);
            g.fillCircle(ep.x, ep.y, 6);
            g.strokeCircle(ep.x, ep.y, 6);
          }
        }
      }
    }

    // 3. Ghost preview of selected module (green = valid, cyan = wall->gate replacement, red = invalid)
    const preview = this.lastBuildPreview;
    if (!preview || !preview.blueprint) return;

    const isReplacement = preview.valid && Boolean(preview.replacesStructureId);
    const tint = isReplacement ? 0x22d3ee : preview.valid ? 0x10b981 : 0xf43f5e;
    const pulse = 0.5 + 0.5 * Math.sin(timeMs * 0.008);

    if (preview.placementMode === 'EDGE') {
      const isVertical = preview.rotationDeg === 90 || preview.rotationDeg === 270;
      const boxW = isVertical ? FRONTIER_BUILD_CONFIG.WALL_EDGE_THICKNESS_PX + 8 : cell + 6;
      const boxH = isVertical ? cell + 6 : FRONTIER_BUILD_CONFIG.WALL_EDGE_THICKNESS_PX + 8;
      g.fillStyle(tint, 0.22 + pulse * 0.08);
      g.fillRect(preview.worldX - boxW / 2, preview.worldY - boxH / 2, boxW, boxH);
      g.lineStyle(2.8, tint, 0.96);
      g.strokeRect(preview.worldX - boxW / 2, preview.worldY - boxH / 2, boxW, boxH);
    } else if (preview.placementMode === 'CORNER') {
      const sz = FRONTIER_BUILD_CONFIG.CORNER_BASTION_SIZE_PX + 8;
      g.fillStyle(tint, 0.22 + pulse * 0.08);
      g.fillRect(preview.worldX - sz / 2, preview.worldY - sz / 2, sz, sz);
      g.lineStyle(2.8, tint, 0.96);
      g.strokeRect(preview.worldX - sz / 2, preview.worldY - sz / 2, sz, sz);
    } else {
      g.fillStyle(tint, preview.valid ? 0.14 + pulse * 0.06 : 0.18 + pulse * 0.06);
      g.fillRect(preview.worldX - halfCell, preview.worldY - halfCell, cell, cell);
      g.lineStyle(2.8, tint, 0.92);
      g.strokeRect(preview.worldX - halfCell, preview.worldY - halfCell, cell, cell);
    }

    // Architectural ghost silhouette
    this.drawModularStructureShape(
      g,
      preview.blueprint.kind,
      preview.worldX,
      preview.worldY,
      preview.rotationDeg,
      0.78,
      tint,
      timeMs,
      {
        placementMode: preview.placementMode,
        doorState: 'CLOSED',
      }
    );

    // Stage 7.1: Functional reach preview ring (turret range / power relay radius) before placing
    const previewVisualSpec = getStructureVisualSpec(preview.blueprint.kind);
    if (previewVisualSpec.functionalRadiusPx && previewVisualSpec.functionalRadiusPx > 0) {
      g.lineStyle(1.5, preview.valid ? hexColorToNumber(previewVisualSpec.palette.accent, 0x38bdf8) : 0xf43f5e, 0.34);
      g.strokeCircle(preview.worldX, preview.worldY, previewVisualSpec.functionalRadiusPx);
    }

    // Core link preview beam when valid & linked
    if (preview.valid && preview.linkedToCore) {
      const core = snap.world.colony.corePosition;
      g.lineStyle(1.8, 0x34d399, 0.55);
      g.beginPath();
      g.moveTo(core.x, core.y);
      g.lineTo(preview.worldX, preview.worldY);
      g.strokePath();
    }
  }

  private updateAndDrawThrusterTrail(timeMs: number, deltaMs: number): void {
    const g = this.thrusterGraphics;
    if (!g || !this.player) return;
    g.clear();

    const speed = Math.hypot(this.shipKinematicState.vx, this.shipKinematicState.vy);
    const pos = this.player.getPosition();
    const hullRot = this.shipKinematicState.hullRotationRad;
    const throttle = this.shipKinematicState.throttleRatio;
    const trailColor = playerCosmeticStore.getEquippedTrailColorNumber();

    // Smooth dual-layer engine propulsion plume scaled by actual throttle
    if (throttle > 0.06) {
      const cos = Math.cos(hullRot);
      const sin = Math.sin(hullRot);
      const tailDist = this.player.getHullRadius() * 0.92;
      const flicker = 0.86 + 0.14 * Math.sin(timeMs * 0.065);
      const plumeLen = (12 + 24 * throttle) * flicker;
      const halfW = 5 + 3.2 * throttle;

      PLUME_SCRATCH_PTS[0].set(
        pos.x - cos * tailDist - sin * halfW,
        pos.y - sin * tailDist + cos * halfW
      );
      PLUME_SCRATCH_PTS[1].set(
        pos.x - cos * (tailDist + plumeLen),
        pos.y - sin * (tailDist + plumeLen)
      );
      PLUME_SCRATCH_PTS[2].set(
        pos.x - cos * tailDist + sin * halfW,
        pos.y - sin * tailDist - cos * halfW
      );
      g.fillStyle(trailColor, 0.28 + throttle * 0.44);
      g.fillPoints(PLUME_SCRATCH_PTS, true);

      // Inner white-hot core cone
      const innerLen = plumeLen * 0.56;
      const innerHalfW = halfW * 0.46;
      PLUME_SCRATCH_PTS[0].set(
        pos.x - cos * tailDist - sin * innerHalfW,
        pos.y - sin * tailDist + cos * innerHalfW
      );
      PLUME_SCRATCH_PTS[1].set(
        pos.x - cos * (tailDist + innerLen),
        pos.y - sin * (tailDist + innerLen)
      );
      PLUME_SCRATCH_PTS[2].set(
        pos.x - cos * tailDist + sin * innerHalfW,
        pos.y - sin * tailDist - cos * innerHalfW
      );
      g.fillStyle(0xe0f2fe, 0.45 + throttle * 0.45);
      g.fillPoints(PLUME_SCRATCH_PTS, true);
    }

    this.trailSampleAccumMs += deltaMs;
    if (speed > 38 && this.trailSampleAccumMs >= 18) {
      this.trailSampleAccumMs = 0;
      const tailX = pos.x - Math.cos(hullRot) * (this.player.getHullRadius() * 0.94);
      const tailY = pos.y - Math.sin(hullRot) * (this.player.getHullRadius() * 0.94);
      this.trailPoints.push({ x: tailX, y: tailY, lifeMs: 320 });
      if (this.trailPoints.length > MAX_TRAIL_POINTS) {
        this.trailPoints.shift();
      }
    }

    for (let i = this.trailPoints.length - 1; i >= 0; i--) {
      const pt = this.trailPoints[i];
      pt.lifeMs -= deltaMs;
      if (pt.lifeMs <= 0) {
        this.trailPoints.splice(i, 1);
      }
    }

    // Connected smooth tapered ribbon segments + subtle plasma core dots
    for (let i = 1; i < this.trailPoints.length; i++) {
      const prev = this.trailPoints[i - 1];
      const curr = this.trailPoints[i];
      const ratio = Math.max(0, curr.lifeMs / 320);
      g.lineStyle(2 + ratio * 7, trailColor, ratio * 0.38);
      g.beginPath();
      g.moveTo(prev.x, prev.y);
      g.lineTo(curr.x, curr.y);
      g.strokePath();
    }
    for (let i = 0; i < this.trailPoints.length; i++) {
      const pt = this.trailPoints[i];
      const ratio = Math.max(0, pt.lifeMs / 320);
      g.fillStyle(trailColor, ratio * 0.35);
      g.fillCircle(pt.x, pt.y, 1.5 + ratio * 4.2);
    }

    // Smooth decaying shield/hull damage flash ring around the player ship
    if (this.shipDamageFlashMs > 0) {
      this.shipDamageFlashMs = Math.max(0, this.shipDamageFlashMs - deltaMs);
      const flashRatio = this.shipDamageFlashMs / 210;
      const hullR = this.player.getHullRadius();
      g.fillStyle(0xf43f5e, flashRatio * 0.24);
      g.fillCircle(pos.x, pos.y, hullR + 6 + (1 - flashRatio) * 6);
      g.lineStyle(2.6, 0xfda4af, flashRatio * 0.9);
      g.strokeCircle(pos.x, pos.y, hullR + 4 + (1 - flashRatio) * 8);
    }
  }

  private spawnMiningSparks(x: number, y: number, color: number, count: number): void {
    for (let i = 0; i < count; i++) {
      if (this.sparks.length >= MAX_SPARKS) {
        this.sparks.shift();
      }
      const angle = Math.random() * Math.PI * 2;
      const speed = 55 + Math.random() * 145;
      const maxLifeMs = 260 + Math.random() * 240;
      this.sparks.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        lifeMs: maxLifeMs,
        maxLifeMs,
        color,
      });
    }
  }

  private updateAndDrawSparks(deltaMs: number): void {
    const g = this.miningVfxGraphics;
    if (!g) return;
    g.clear();

    const dtSec = deltaMs / 1000;
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const sp = this.sparks[i];
      sp.lifeMs -= deltaMs;
      if (sp.lifeMs <= 0) {
        this.sparks.splice(i, 1);
        continue;
      }
      sp.x += sp.vx * dtSec;
      sp.y += sp.vy * dtSec;
      sp.vx *= 0.94;
      sp.vy *= 0.94;
      const alpha = Math.max(0, sp.lifeMs / sp.maxLifeMs);
      g.fillStyle(sp.color, alpha);
      g.fillCircle(sp.x, sp.y, 2.2 + alpha * 2.2);
    }
  }

  private drawMiningVfx(timeMs: number, isShiftHeld: boolean, step: MiningStepResult): void {
    const g = this.miningVfxGraphics;
    if (!g || !this.player || this.buildModeActive) return;

    const shipPos = this.player.getPosition();

    const rangeColor =
      step.status === 'NO_TARGET_IN_RANGE' || step.status === 'OUT_OF_RANGE'
        ? 0xf43f5e
        : step.status === 'INSUFFICIENT_ENERGY'
          ? 0xf59e0b
          : step.isMiningActive
            ? 0x38bdf8
            : 0x14b8a6;
    g.lineStyle(isShiftHeld ? 2 : 1, rangeColor, isShiftHeld ? 0.42 : 0.14);
    g.strokeCircle(shipPos.x, shipPos.y, FRONTIER_MINING_CONFIG.MINING_RANGE_PX);

    const target = step.target;
    if (target && !target.depleted) {
      const accent = hexToNumber(target.accentColorHex, 0xf59e0b);
      const reticleR = target.radiusPx + 10 + Math.sin(timeMs * 0.008) * 2.5;
      g.lineStyle(step.isMiningActive ? 2.6 : 1.8, accent, step.isMiningActive ? 0.92 : 0.65);
      g.strokeCircle(target.globalX, target.globalY, reticleR);

      if (step.isMiningActive && step.progressRatio > 0.01) {
        g.lineStyle(4, 0x38bdf8, 0.95);
        g.beginPath();
        g.arc(
          target.globalX,
          target.globalY,
          reticleR + 5,
          -Math.PI / 2,
          -Math.PI / 2 + Math.PI * 2 * step.progressRatio,
          false
        );
        g.strokePath();
      }
    }

    if (step.isMiningActive && target && !target.depleted) {
      const aimAngle = Math.atan2(target.globalY - shipPos.y, target.globalX - shipPos.x);
      const startX = shipPos.x + Math.cos(aimAngle) * (this.player.getHullRadius() + 18);
      const startY = shipPos.y + Math.sin(aimAngle) * (this.player.getHullRadius() + 18);
      const endX = target.globalX - Math.cos(aimAngle) * Math.max(8, target.radiusPx * 0.72);
      const endY = target.globalY - Math.sin(aimAngle) * Math.max(8, target.radiusPx * 0.72);

      const jitter = Math.sin(timeMs * 0.055) * 2.2;
      const beamColor = hexToNumber(target.accentColorHex, 0x38bdf8);

      g.lineStyle(9 + jitter * 0.6, beamColor, 0.28);
      g.beginPath();
      g.moveTo(startX, startY);
      g.lineTo(endX, endY);
      g.strokePath();

      g.lineStyle(3.2, 0xe0f2fe, 0.95);
      g.beginPath();
      g.moveTo(startX, startY);
      g.lineTo(endX, endY);
      g.strokePath();

      g.fillStyle(beamColor, 0.55);
      g.fillCircle(endX, endY, 10 + Math.abs(jitter));
      g.fillStyle(0xffffff, 0.9);
      g.fillCircle(endX, endY, 4.5);
    }
  }

  private drawVisiblePois(timeMs: number, shipX: number, shipY: number): void {
    const g = this.poiGraphics;
    if (!g) return;
    g.clear();

    const cam = this.cameras.main;
    const view = cam.worldView;
    const pad = 120;
    const minX = view.left - pad;
    const maxX = view.right + pad;
    const minY = view.top - pad;
    const maxY = view.bottom + pad;

    for (let c = 0; c < this.visibleChunksCache.length; c++) {
      const chunk = this.visibleChunksCache[c];
      for (let i = 0; i < chunk.pois.length; i++) {
        const poi = chunk.pois[i];
        if (
          poi.globalX < minX ||
          poi.globalX > maxX ||
          poi.globalY < minY ||
          poi.globalY > maxY
        ) {
          continue;
        }

        const spec = getPoiVisualSpec(poi.archetype);
        const accentNum = hexToNumber(spec.palette.accent, 0x38bdf8);
        const isClaimed = poi.status === 'CLAIMED';
        const isScanned = poi.status === 'SCANNED';
        const pulse01 = 0.5 + 0.5 * Math.sin(timeMs * 0.0044 + poi.cx * 1.7 + poi.cy * 2.3);
        const scale = poi.radiusPx / 34;

        // Ambient signal halo under unclaimed POIs
        if (!isClaimed) {
          g.fillStyle(accentNum, (isScanned ? 0.14 : 0.07) + pulse01 * 0.07);
          g.fillCircle(poi.globalX, poi.globalY, poi.radiusPx * 1.48 + pulse01 * 6);
          g.lineStyle(1.6, accentNum, isScanned ? 0.45 + pulse01 * 0.3 : 0.24);
          g.strokeCircle(poi.globalX, poi.globalY, poi.radiusPx * 1.24 + pulse01 * 4);
        } else {
          g.lineStyle(1.2, 0x475569, 0.35);
          g.strokeCircle(poi.globalX, poi.globalY, poi.radiusPx * 1.05);
        }

        // Exact 1:1 shared static + dynamic POI illustration from FRONTIER_POI_VISUAL_SPECS
        const slowAngle =
          poi.archetype === 'ENERGY_ANOMALY' && !isClaimed
            ? poi.rotationRad + timeMs * 0.00055
            : poi.rotationRad;
        drawVisualPrimitivesToGraphics(
          g,
          spec.staticPrimitives,
          poi.globalX,
          poi.globalY,
          slowAngle,
          scale,
          isClaimed ? 0.42 : 0.96,
          null,
          pulse01
        );
        if (!isClaimed) {
          drawVisualPrimitivesToGraphics(
            g,
            spec.dynamicPrimitives,
            poi.globalX,
            poi.globalY,
            slowAngle,
            scale,
            0.96,
            null,
            pulse01
          );
        }

        // Interactive proximity lock-on ring when ship is within interact range
        if (!isClaimed) {
          const range = evaluatePoiInteractRange(shipX, shipY, poi);
          if (range.inRange) {
            const r = poi.radiusPx + 14 + pulse01 * 4;
            g.lineStyle(2.4, accentNum, 0.88);
            g.strokeCircle(poi.globalX, poi.globalY, r);
            // 4 crisp corner ticks around the lock-on ring
            for (let k = 0; k < 4; k++) {
              const a = (Math.PI / 2) * k + timeMs * 0.0012;
              g.beginPath();
              g.moveTo(poi.globalX + Math.cos(a) * (r - 4), poi.globalY + Math.sin(a) * (r - 4));
              g.lineTo(poi.globalX + Math.cos(a) * (r + 7), poi.globalY + Math.sin(a) * (r + 7));
              g.strokePath();
            }
          }
        }
      }
    }
  }

  private drawExplorationOverlays(
    timeMs: number,
    deltaMs: number,
    shipX: number,
    shipY: number
  ): void {
    const g = this.explorationOverlayGraphics;
    if (!g) return;
    g.clear();

    // 1. Expanding Active Scanner Sonar Wave
    if (this.activeScannerWave) {
      this.activeScannerWave.elapsedMs += deltaMs;
      const t = this.activeScannerWave.elapsedMs / this.activeScannerWave.durationMs;
      if (t >= 1) {
        this.activeScannerWave = null;
      } else {
        const easeOut = 1 - Math.pow(1 - t, 2.2);
        const radius = 24 + (this.activeScannerWave.maxRadiusPx - 24) * easeOut;
        const alpha = (1 - t) * 0.85;
        g.lineStyle(4.2, 0x38bdf8, alpha);
        g.strokeCircle(this.activeScannerWave.originX, this.activeScannerWave.originY, radius);
        g.lineStyle(12, 0x22d3ee, alpha * 0.22);
        g.strokeCircle(
          this.activeScannerWave.originX,
          this.activeScannerWave.originY,
          Math.max(10, radius - 10)
        );
        g.lineStyle(1.6, 0xbae6fd, alpha * 0.7);
        g.strokeCircle(
          this.activeScannerWave.originX,
          this.activeScannerWave.originY,
          Math.max(10, radius * 0.62)
        );
      }
    }

    // 2. Temporary Scanner Ping Markers & Off-Screen Directional Chevrons
    for (let i = this.scannerPings.length - 1; i >= 0; i--) {
      const ping = this.scannerPings[i];
      ping.lifeMs -= deltaMs;
      if (ping.lifeMs <= 0) {
        this.scannerPings.splice(i, 1);
        continue;
      }
      const lifeRatio = ping.lifeMs / ping.maxLifeMs;
      const pulse = 0.5 + 0.5 * Math.sin(timeMs * 0.012 + i);
      const dx = ping.worldX - shipX;
      const dy = ping.worldY - shipY;
      const dist = Math.hypot(dx, dy);

      // Ring at POI location
      const ringR = 52 + pulse * 18;
      g.lineStyle(2.4, ping.color, lifeRatio * 0.85);
      g.strokeCircle(ping.worldX, ping.worldY, ringR);

      // Directional ping chevron around ship for distant detected POIs
      if (dist > 280) {
        const angle = Math.atan2(dy, dx);
        const orbitR = 112;
        const cx = shipX + Math.cos(angle) * orbitR;
        const cy = shipY + Math.sin(angle) * orbitR;
        this.drawDirectionalChevron(g, cx, cy, angle, 9.5, ping.color, lifeRatio * (0.55 + pulse * 0.4));
      }
    }

    // 3. Active Navigation Waypoint (destination beacon + orbiting ship compass chevron)
    if (this.activeWaypoint) {
      const wp = this.activeWaypoint;
      const color = hexToNumber(wp.accentColorHex, 0x38bdf8);
      const pulse = 0.5 + 0.5 * Math.sin(timeMs * 0.007);
      const dx = wp.worldX - shipX;
      const dy = wp.worldY - shipY;
      const dist = Math.hypot(dx, dy);

      // Pulsing destination beacon rings
      g.lineStyle(2.6, color, 0.82);
      g.strokeCircle(wp.worldX, wp.worldY, 34 + pulse * 12);
      g.lineStyle(1.4, 0xe0f2fe, 0.55);
      g.strokeCircle(wp.worldX, wp.worldY, 18 + pulse * 6);
      // Crosshair ticks
      g.lineStyle(1.8, color, 0.78);
      g.beginPath();
      g.moveTo(wp.worldX - 48, wp.worldY);
      g.lineTo(wp.worldX - 24, wp.worldY);
      g.moveTo(wp.worldX + 24, wp.worldY);
      g.lineTo(wp.worldX + 48, wp.worldY);
      g.moveTo(wp.worldX, wp.worldY - 48);
      g.lineTo(wp.worldX, wp.worldY - 24);
      g.moveTo(wp.worldX, wp.worldY + 24);
      g.lineTo(wp.worldX, wp.worldY + 48);
      g.strokePath();

      // Orbiting navigation chevron around ship pointing to waypoint
      if (dist > 110) {
        const angle = Math.atan2(dy, dx);
        const orbitR = 72;
        const cx = shipX + Math.cos(angle) * orbitR;
        const cy = shipY + Math.sin(angle) * orbitR;
        this.drawDirectionalChevron(g, cx, cy, angle, 12.5, color, 0.94);
        // Subtle dashed leading guide dot
        const dotX = shipX + Math.cos(angle) * (orbitR + 18 + pulse * 5);
        const dotY = shipY + Math.sin(angle) * (orbitR + 18 + pulse * 5);
        g.fillStyle(color, 0.75);
        g.fillCircle(dotX, dotY, 2.8);
      }
    }
  }

  private drawDirectionalChevron(
    g: Phaser.GameObjects.Graphics,
    cx: number,
    cy: number,
    angleRad: number,
    size: number,
    color: number,
    alpha: number
  ): void {
    const cos = Math.cos(angleRad);
    const sin = Math.sin(angleRad);
    const pts = POLY_SCRATCH_POOL[3];
    if (!pts) return;
    setTransformedPoint(pts[0], cx, cy, size, 0, cos, sin, 1);
    setTransformedPoint(pts[1], cx, cy, -size * 0.72, -size * 0.72, cos, sin, 1);
    setTransformedPoint(pts[2], cx, cy, -size * 0.72, size * 0.72, cos, sin, 1);
    g.fillStyle(color, alpha * 0.9);
    g.fillPoints(pts, true);
    g.lineStyle(1.6, 0xf8fafc, alpha);
    g.strokePoints(pts, true);
  }

  private spawnFloatingExtractionText(
    x: number,
    y: number,
    label: string,
    colorHex: string
  ): void {
    const txt = this.add
      .text(x, y, label, {
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        fontSize: '13px',
        fontStyle: 'bold',
        color: colorHex,
        stroke: '#020617',
        strokeThickness: 4,
      })
      .setOrigin(0.5, 0.5)
      .setDepth(32);

    this.tweens.add({
      targets: txt,
      y: y - 42,
      alpha: 0,
      duration: 900,
      ease: 'Cubic.Out',
      onComplete: () => {
        if (txt.active) txt.destroy();
      },
    });
  }

  private emitHudSnapshot(
    timeMs: number,
    miningStep: MiningStepResult | null,
    force: boolean,
    providedSnap?: OfflineFrontierRoomSnapshot
  ): void {
    if (!force && timeMs - this.lastHudEmitAtMs < HUD_EMIT_INTERVAL_MS) {
      return;
    }
    this.lastHudEmitAtMs = timeMs;

    const snap = providedSnap ?? this.room.getSnapshot();
    const bounds = this.room.getBounds();
    const shipX = this.player ? Math.round(this.player.getPosition().x) : Math.round(snap.world.playerState.x);
    const shipY = this.player ? Math.round(this.player.getPosition().y) : Math.round(snap.world.playerState.y);
    const speedPxPerSec = Math.round(
      Math.hypot(this.shipKinematicState.vx, this.shipKinematicState.vy)
    );

    const coord = worldPxToOfflineChunkCoord(shipX, shipY, bounds);
    const chunkKey = formatChunkKey(coord.cx, coord.cy);
    const biome = this.room.previewChunkBiome(coord.cx, coord.cy);
    const scan = this.room.scanMiningTargets();

    const core = snap.world.colony.corePosition;
    const distanceToColonyPx = Math.round(Math.hypot(shipX - core.x, shipY - core.y));
    const isNearColonyCore = this.room.isNearColonyCore();

    const resolvedTarget = miningStep?.target ?? scan.target;
    const targetHud: FrontierTargetAsteroidHud | null = resolvedTarget
      ? {
          asteroidId: resolvedTarget.asteroidId,
          displayName: resolvedTarget.displayName,
          resourceKind: resolvedTarget.resourceKind,
          remainingYield: resolvedTarget.remainingYield,
          maxYield: resolvedTarget.maxYield,
          surfaceDistancePx: Math.round(
            miningStep?.surfaceDistancePx ?? scan.surfaceDistancePx ?? 0
          ),
          depleted: resolvedTarget.depleted,
          accentColorHex: resolvedTarget.accentColorHex,
        }
      : null;

    // Compact radar blips: Colony Core + placed structures + asteroids in active chunks
    const chunkSize = FRONTIER_OFFLINE_LIMITS.CHUNK_SIZE_PX;
    const halfChunk = chunkSize / 2;
    const radarBlips: FrontierRadarBlip[] = [
      {
        id: 'colony-core',
        x: core.x,
        y: core.y,
        kind: 'COLONY',
        accentColorHex: '#34d399',
        isTarget: false,
      },
    ];
    for (const st of Object.values(snap.world.structures)) {
      const wx = st.worldX ?? st.cx * chunkSize - halfChunk + st.localX;
      const wy = st.worldY ?? st.cy * chunkSize - halfChunk + st.localY;
      const bp = getFrontierBuildBlueprint(st.kind);
      radarBlips.push({
        id: st.structureId,
        x: wx,
        y: wy,
        kind: 'STRUCTURE',
        accentColorHex: bp?.accentColorHex ?? '#2dd4bf',
        isTarget: false,
      });
    }
    for (const chunk of this.visibleChunksCache) {
      for (const ast of chunk.asteroids) {
        radarBlips.push({
          id: ast.asteroidId,
          x: ast.globalX,
          y: ast.globalY,
          kind: ast.depleted ? 'DEPLETED' : 'ASTEROID',
          accentColorHex: ast.depleted ? '#475569' : ast.accentColorHex,
          isTarget: targetHud?.asteroidId === ast.asteroidId,
        });
      }
      for (const poi of chunk.pois) {
        if (poi.status === 'UNSCANNED') continue;
        radarBlips.push({
          id: poi.poiId,
          x: poi.globalX,
          y: poi.globalY,
          kind: 'POI',
          accentColorHex: poi.status === 'CLAIMED' ? '#64748b' : poi.accentColorHex,
          isTarget: this.activeWaypoint?.poiId === poi.poiId,
          claimed: poi.status === 'CLAIMED',
        });
      }
    }

    if (this.activeWaypoint) {
      radarBlips.push({
        id: `wp:${this.activeWaypoint.id}`,
        x: this.activeWaypoint.worldX,
        y: this.activeWaypoint.worldY,
        kind: 'WAYPOINT',
        accentColorHex: this.activeWaypoint.accentColorHex,
        isTarget: true,
      });
    }

    const threat = this.room.getThreatState();
    for (const enemy of threat.enemies) {
      if (enemy.hp <= 0) continue;
      radarBlips.push({
        id: enemy.enemyId,
        x: enemy.x,
        y: enemy.y,
        kind: 'ENEMY',
        accentColorHex: '#fb7185',
        isTarget: false,
      });
    }

    const simClockMs = snap.world.colony.energyGrid?.simulationClockMs ?? 0;
    const secondsToNextWave =
      threat.phase === 'PREP'
        ? Math.max(0, Math.ceil((threat.nextWaveAtSimMs - simClockMs) / 1000))
        : 0;
    let nearbyEnemyCount = 0;
    for (const enemy of threat.enemies) {
      if (
        enemy.hp > 0 &&
        Math.hypot(enemy.x - core.x, enemy.y - core.y) <=
          FRONTIER_DEFENSE_CONFIG.NEARBY_ALERT_RADIUS_PX
      ) {
        nearbyEnemyCount += 1;
      }
    }
    const allStructures = Object.values(snap.world.structures);
    const damagedStructureCount = allStructures.filter((s) => s.hp < s.maxHp).length;
    const turrets = allStructures.filter(
      (s) => s.kind === 'TURRET' || s.kind === 'HEAVY_TURRET'
    );
    const activeTurretCount = turrets.filter((s) => s.operationalState === 'ACTIVE').length;

    const threatSummary: FrontierThreatHudSummary = {
      phase: threat.phase,
      waveNumber: threat.waveNumber,
      secondsToNextWave,
      activeEnemyCount: threat.enemies.length,
      remainingToSpawnInWave: threat.remainingToSpawnInWave,
      maxSimultaneousEnemies: threat.config.maxSimultaneousEnemies,
      nearbyEnemyCount,
      defeatTriggered: threat.defeatTriggered,
      coreHp: snap.world.colony.coreHp,
      coreMaxHp: snap.world.colony.coreMaxHp,
      damagedStructureCount,
      activeTurretCount,
      totalTurretCount: turrets.length,
      totalEnemiesDefeated: threat.totalEnemiesDefeated,
    };

    // Clear stale selection if structure was destroyed/removed
    if (
      this.selectedStructureId &&
      this.selectedStructureId !== 'colony_core' &&
      !snap.world.structures[this.selectedStructureId]
    ) {
      this.selectedStructureId = null;
    }

    const buildPreviewHud: FrontierBuildPreviewHud | null =
      this.buildModeActive && this.lastBuildPreview
        ? {
            active: true,
            blueprintId: this.selectedBlueprintId,
            placementMode: this.lastBuildPreview.placementMode,
            rotationDeg: this.lastBuildPreview.rotationDeg,
            edgeSide: this.lastBuildPreview.edgeSide,
            edgeKey: this.lastBuildPreview.edgeKey,
            replacesStructureId: this.lastBuildPreview.replacesStructureId,
            valid: this.lastBuildPreview.valid,
            reason: this.lastBuildPreview.reason,
            message: this.lastBuildPreview.message,
            gridX: this.lastBuildPreview.gridX,
            gridY: this.lastBuildPreview.gridY,
            worldX: this.lastBuildPreview.worldX,
            worldY: this.lastBuildPreview.worldY,
            linkedToCore: this.lastBuildPreview.linkedToCore,
            affordable: this.lastBuildPreview.affordable,
          }
        : null;

    const nearestGate = this.room.findNearestGateDoor(shipX, shipY, 150);
    const nearbyGateHud: FrontierNearbyGateHud | null = nearestGate
      ? {
          structureId: nearestGate.structure.structureId,
          name: nearestGate.structure.name,
          doorState: nearestGate.structure.doorState ?? 'CLOSED',
          distancePx: Math.round(nearestGate.distancePx),
          edgeSide: nearestGate.structure.edgeSide,
        }
      : null;

    const nearestPoi = this.room.findNearestInteractablePoi();
    const nearbyPoiHud: FrontierNearbyPoiHud | null = nearestPoi
      ? {
          poiId: nearestPoi.poi.poiId,
          archetype: nearestPoi.poi.archetype,
          displayName: nearestPoi.poi.displayName,
          shortSubtitle: nearestPoi.poi.shortSubtitle,
          actionLabel: nearestPoi.poi.actionLabel,
          accentColorHex: nearestPoi.poi.accentColorHex,
          surfaceDistancePx: Math.round(nearestPoi.surfaceDistancePx),
          reward: nearestPoi.poi.reward,
          revealsSurroundingChunks: nearestPoi.poi.revealsSurroundingChunks,
        }
      : null;

    const scannerCooldownRemainingMs = this.room.getScannerCooldownRemainingMs();
    const waypointDistancePx = this.activeWaypoint
      ? Math.round(
          Math.hypot(this.activeWaypoint.worldX - shipX, this.activeWaypoint.worldY - shipY)
        )
      : null;

    const miningStatus: MiningStepStatus = miningStep?.status ?? 'IDLE';
    this.lastMiningStatus = miningStatus;
    this.lastChunkKeyForHud = chunkKey;

    this.onHudUpdate({
      shipX,
      shipY,
      speedPxPerSec,
      currentChunkKey: chunkKey,
      cx: coord.cx,
      cy: coord.cy,
      biomeId: biome.biomeId,
      biomeDisplayName: biome.displayName,
      biomeAccentHex: biome.accentColorHex,
      isNearColonyCore,
      distanceToColonyPx,
      nearbyGate: nearbyGateHud,
      nearbyPoi: nearbyPoiHud,
      scannerCooldownRemainingMs,
      activeWaypoint: this.activeWaypoint,
      waypointDistancePx,
      targetAsteroid: targetHud,
      nearestOutOfRangeDistPx: scan.nearestOutOfRange
        ? Math.round(scan.nearestOutOfRange.surfaceDistancePx)
        : null,
      isMiningActive: Boolean(miningStep?.isMiningActive),
      miningStatus,
      miningProgressRatio: miningStep?.progressRatio ?? 0,
      miningFeedbackMessage:
        miningStep?.feedbackMessage ??
        (targetHud
          ? null
          : scan.nearestDepletedInRange
            ? 'Asteroide cercano agotado — explora para encontrar otro depósito.'
            : 'Sin asteroide válido en rango — acércate a un asteroide y mantén SHIFT.'),
      lastExtractionEvent: this.lastExtractionToast,
      buildPreview: buildPreviewHud,
      cameraZoom: this.currentZoom,
      radarBlips,
      loadedChunkCount: this.chunkVisuals.size,
      threatSummary,
      selectedStructureId: this.selectedStructureId,
    });
  }

  private cleanupSceneResources(): void {
    if (typeof window !== 'undefined') {
      if (this.handleWindowKeyDown) {
        window.removeEventListener('keydown', this.handleWindowKeyDown);
      }
      if (this.handleWindowKeyUp) {
        window.removeEventListener('keyup', this.handleWindowKeyUp);
      }
      if (this.handleWindowBlur) {
        window.removeEventListener('blur', this.handleWindowBlur);
      }
      if (this.handleWheelZoom) {
        window.removeEventListener('wheel', this.handleWheelZoom);
      }
    }
    this.handleWindowKeyDown = null;
    this.handleWindowKeyUp = null;
    this.handleWindowBlur = null;
    this.handleWheelZoom = null;

    for (const sprite of this.structureSpritesById.values()) {
      sprite.destroy();
    }
    this.structureSpritesById.clear();
    this.structureSpriteKindById.clear();
    if (this.colonyCoreSprite) {
      this.colonyCoreSprite.destroy();
      this.colonyCoreSprite = null;
    }

    for (const group of this.chunkVisuals.values()) {
      group.root.destroy(true);
    }
    this.chunkVisuals.clear();
    this.visibleChunksCache = [];
    this.sparks.length = 0;
    this.trailPoints.length = 0;
    this.combatBeams.length = 0;
    this.shockwaves.length = 0;
    this.scannerPings.length = 0;
    this.activeScannerWave = null;
    this.activeWaypoint = null;
    this.turretVisualAngleById.clear();
    this.turretRecoilById.clear();
    this.gateOpenProgressById.clear();

    if (this.player) {
      this.player.destroy();
      this.player = null;
    }
    if (this.input?.keyboard && this.keys) {
      this.input.keyboard.removeAllKeys(true);
    }
    this.keys = null;
  }
}
