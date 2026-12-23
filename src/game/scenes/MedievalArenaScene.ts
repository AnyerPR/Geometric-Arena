import Phaser from 'phaser';
import {
  DEFAULT_MEDIEVAL_WEAPON_ID,
  GLADIATOR_COLOR_BY_ID,
  MEDIEVAL_ARENA_HEIGHT,
  MEDIEVAL_ARENA_OBSTACLES,
  MEDIEVAL_ARENA_WIDTH,
  MEDIEVAL_BASE_MOVE_SPEED,
  MEDIEVAL_BLOCKING_MOVE_MULTIPLIER,
  MEDIEVAL_COLISEUM_CENTER_X,
  MEDIEVAL_COLISEUM_CENTER_Y,
  MEDIEVAL_COMBAT_RX,
  MEDIEVAL_COMBAT_RY,
  MEDIEVAL_GLADIATOR_RADIUS,
  MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL,
  MEDIEVAL_NETWORK_CONFIG,
  MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL,
  MEDIEVAL_SUPREME_MASTERY_LEVEL,
  getMedievalWeaponSpec,
  isValidGladiatorColorId,
  isValidMedievalWeaponId,
  type GladiatorColorId,
  type MedievalAttackKind,
  type MedievalAttackPhase,
  type MedievalCombatEventPayload,
  type MedievalWeaponId,
} from '../../../shared/config/MedievalArenaConfig';
import { lerpAngleRad, normalizeAngleRad } from '../../../shared/math/PlayerPhysicsMath';
import {
  resolveMedievalColiseumBounds,
  shortestAngleDiffRad,
} from '../../../shared/medieval/MedievalMatchEngine';
import { medievalPvpClientService } from '../../network/MedievalPvpClientService';
import { medievalTrainingController } from '../systems/MedievalTrainingController';
import {
  ensureMedievalVfxAnimations,
  getGladiatorBodyTextureKey,
  getGladiatorHandTextureKey,
  getMedievalAudioKey,
  getMedievalTextureKey,
  preloadMedievalArenaAssets,
} from '../config/MedievalAssetsConfig';
import {
  PARRY_HOLY_VFX_SPEC,
  PUNCH_SWOOSH_VFX_SPEC,
  SHIELD_HIT_VFX_SPEC,
} from '../config/SpaceVfxAndMeteorAssets';
import {
  adjustPvpCameraZoom,
  getPvpCameraZoom,
  subscribePvpCameraZoom,
} from '../systems/PvpCameraSettings';
import {
  computeMedievalAutoAimAngle,
  getMedievalMobileAimMode,
  subscribeMedievalMobileAimMode,
  type MedievalAutoAimCandidate,
  type MedievalMobileAimMode,
} from '../systems/MedievalControlSettings';

export type MedievalArenaSceneMode = 'ONLINE' | 'TRAINING';

interface RawServerGladiator {
  sessionId?: string;
  slotIndex?: number;
  connected?: boolean;
  name?: string;
  colorId?: string;
  level?: number;
  weaponId?: string;
  weaponLevel?: number;
  unlockedHeavyAttack?: boolean;
  unlockedSpecialSkill?: boolean;
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  aimAngle?: number;
  hp?: number;
  maxHp?: number;
  guardStamina?: number;
  maxGuardStamina?: number;
  blocking?: boolean;
  guardBrokenRemainingMs?: number;
  staggerRemainingMs?: number;
  dodgeCooldownRemainingMs?: number;
  dodgeInvulnRemainingMs?: number;
  alive?: boolean;
  knockedOut?: boolean;
  celebrating?: boolean;
  respawnRemainingMs?: number;
  spawnProtectionRemainingMs?: number;
  attackPhase?: string;
  attackKind?: string;
  attackPhaseRemainingMs?: number;
  attackCooldownRemainingMs?: number;
  specialCooldownRemainingMs?: number;
  specialCooldownMaxMs?: number;
  attackAngle?: number;
  currentAttackId?: number;
  hitFlashRemainingMs?: number;
  comboStep?: number;
  kills?: number;
  deaths?: number;
  lastProcessedInputSeq?: number;
}

interface RawServerProjectile {
  id?: number;
  ownerSessionId?: string;
  weaponId?: string;
  attackKind?: string;
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  angle?: number;
}

interface RawServerMedievalState {
  phase?: string;
  gladiators?: {
    forEach?: (cb: (g: RawServerGladiator, key: string) => void) => void;
  };
  projectiles?: {
    forEach?: (cb: (p: RawServerProjectile, key: string) => void) => void;
  };
}

interface ProjectileVisualNode {
  readonly key: string;
  readonly sprite: Phaser.GameObjects.Image;
  readonly trail: Phaser.GameObjects.Rectangle;
  renderX: number;
  renderY: number;
  targetX: number;
  targetY: number;
  vx: number;
  vy: number;
  angle: number;
  attackKind: MedievalAttackKind;
}

interface GladiatorVisualNode {
  readonly sessionId: string;
  readonly root: Phaser.GameObjects.Container;
  readonly shadow: Phaser.GameObjects.Ellipse;
  readonly protectionRing: Phaser.GameObjects.Arc;
  readonly auraGraphics: Phaser.GameObjects.Graphics;
  readonly blockArcGraphics: Phaser.GameObjects.Graphics;
  readonly weaponSprite: Phaser.GameObjects.Image;
  readonly shieldSprite: Phaser.GameObjects.Image;
  readonly leftHandSprite: Phaser.GameObjects.Image;
  readonly rightHandSprite: Phaser.GameObjects.Image;
  readonly bodySprite: Phaser.GameObjects.Image;
  readonly koStars: readonly Phaser.GameObjects.Arc[];
  readonly nameplateContainer: Phaser.GameObjects.Container;
  readonly nameText: Phaser.GameObjects.Text;
  readonly hpBarFill: Phaser.GameObjects.Rectangle;
  readonly guardBarFill: Phaser.GameObjects.Rectangle;
  readonly statusText: Phaser.GameObjects.Text;

  colorId: GladiatorColorId;
  weaponId: MedievalWeaponId;
  renderX: number;
  renderY: number;
  targetX: number;
  targetY: number;
  renderAimAngle: number;
  targetAimAngle: number;
  walkPhase: number;
  lastAnimatedAttackId: number;
  attackAnimProgress: number;
  hitFlashUntilMs: number;
}

interface BrazierVisual {
  readonly x: number;
  readonly y: number;
  readonly glow: Phaser.GameObjects.Arc;
  readonly flameCore: Phaser.GameObjects.Arc;
  readonly phaseOffset: number;
}

interface EmberParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: number;
}

interface FloatingTextEffect {
  readonly text: Phaser.GameObjects.Text;
  vy: number;
  ageMs: number;
  durationMs: number;
}

/**
 * Escena Phaser 4 independiente para ARENA MEDIEVAL (`ONLINE` y `TRAINING`).
 *
 * Renderiza el Coliseo de Gladiadores con arquitectura de piedra, gradas, puertas,
 * pilares físicos, braseros con fuego dinámico y combate cuerpo a cuerpo con 3 ataques
 * (Normal / Fuerte / Especial), esquiva, bloqueo y celebración entre rondas.
 */
export class MedievalArenaScene extends Phaser.Scene {
  private readonly sceneMode: MedievalArenaSceneMode;
  private readonly visuals = new Map<string, GladiatorVisualNode>();
  private readonly projectileVisuals = new Map<string, ProjectileVisualNode>();
  private readonly braziers: BrazierVisual[] = [];
  private readonly embers: EmberParticle[] = [];
  private readonly floatingTexts: FloatingTextEffect[] = [];

  private emberGraphics!: Phaser.GameObjects.Graphics;
  private attackTelegraphGraphics!: Phaser.GameObjects.Graphics;

  // Controles definitivos PC (sin teclas heredadas ni conflictos)
  private keys!: {
    w: Phaser.Input.Keyboard.Key;
    a: Phaser.Input.Keyboard.Key;
    s: Phaser.Input.Keyboard.Key;
    d: Phaser.Input.Keyboard.Key;
    up: Phaser.Input.Keyboard.Key;
    down: Phaser.Input.Keyboard.Key;
    left: Phaser.Input.Keyboard.Key;
    right: Phaser.Input.Keyboard.Key;
    e: Phaser.Input.Keyboard.Key;
    shift: Phaser.Input.Keyboard.Key;
    space: Phaser.Input.Keyboard.Key;
  };
  private lastAimAngle = 0;
  private activeAimSource: 'MOUSE' | 'TOUCH' = 'MOUSE';
  private lastMouseScreenX = 0;
  private lastMouseScreenY = 0;
  private hasMousePointerPos = false;
  private prevSpecialKeyDown = false;
  private prevDodgeKeyDown = false;

  // Controles táctiles móviles (puente desde MobileMedievalTouchControls)
  private touchMoveX = 0;
  private touchMoveY = 0;
  private touchAimX = 0;
  private touchAimY = 0;
  private touchAimActive = false;
  private touchAimLockUntilMs = 0;
  private touchBlocking = false;
  private isTouchDevice = false;

  // Estado local del combate para feedback de desbloqueos / enfriamientos
  private currentPhase = 'MATCHMAKING';
  private lastLocalServerGladiator: RawServerGladiator | null = null;
  private latestAutoAimCandidates: MedievalAutoAimCandidate[] = [];
  private mobileAimMode: MedievalMobileAimMode = getMedievalMobileAimMode();
  private lastFeedbackNoticeAtMs = 0;
  private onCombatFeedbackNotice?: (notice: {
    readonly text: string;
    readonly tone: 'LOCKED' | 'COOLDOWN' | 'STAMINA';
  }) => void;

  // Red y anti-deriva
  private inputSeq = 1;
  private lastInputSendAtMs = 0;
  private lastSentMoveX = 0;
  private lastSentMoveY = 0;
  private lastSentAimAngle = 0;
  private lastSentBlocking = false;
  private pendingStopConfirmAtMs = 0;
  private localPredictedX = MEDIEVAL_COLISEUM_CENTER_X;
  private localPredictedY = MEDIEVAL_COLISEUM_CENTER_Y;
  private hasLocalPrediction = false;

  // Suscripciones y audio
  private unsubCombatEvents: (() => void) | null = null;
  private unsubReconnect: (() => void) | null = null;
  private unsubZoom: (() => void) | null = null;
  private unsubMobileAimMode: (() => void) | null = null;
  private audioMuted = false;
  private lastAudioPlayAtMs = new Map<string, number>();
  private lastObservedPhase = '';
  private configuredZoom = getPvpCameraZoom();
  private windowBlurHandler: (() => void) | null = null;
  private visibilityHandler: (() => void) | null = null;
  private canvasContextMenuHandler: ((e: MouseEvent) => void) | null = null;

  constructor(mode: MedievalArenaSceneMode = 'ONLINE') {
    super({ key: 'MedievalArenaScene' });
    this.sceneMode = mode;
  }

  public preload(): void {
    preloadMedievalArenaAssets(this);
  }

  public create(): void {
    ensureMedievalVfxAnimations(this);

    this.isTouchDevice =
      typeof window !== 'undefined' &&
      ('ontouchstart' in window ||
        navigator.maxTouchPoints > 0 ||
        window.matchMedia('(pointer: coarse)').matches);
    this.activeAimSource =
      typeof window !== 'undefined' &&
      window.matchMedia('(pointer: coarse)').matches
        ? 'TOUCH'
        : 'MOUSE';

    this.cameras.main.setBackgroundColor('#1b140e');
    this.cameras.main.setBounds(0, 0, MEDIEVAL_ARENA_WIDTH, MEDIEVAL_ARENA_HEIGHT);

    // 1. Construir arquitectura completa del Coliseo Medieval
    this.buildMedievalColiseumEnvironment();

    // 2. Capas dinámicas (brasas y telégrafos de combate)
    this.attackTelegraphGraphics = this.add.graphics().setDepth(24);
    this.emberGraphics = this.add.graphics().setDepth(42);

    // 3. Configurar controles PC + seguridad anti-teclas pegadas
    this.setupInputHandlers();

    // 4. Cámara responsiva adaptada a PC y móvil
    this.applyResponsiveCameraZoom();
    this.scale.on('resize', this.handleViewportResize, this);

    this.unsubZoom = subscribePvpCameraZoom((zoom) => {
      this.configuredZoom = zoom;
      this.applyResponsiveCameraZoom();
    });
    this.mobileAimMode = getMedievalMobileAimMode();
    this.unsubMobileAimMode = subscribeMedievalMobileAimMode((mode) => {
      this.mobileAimMode = mode;
      if (mode === 'AUTO') {
        this.touchAimActive = false;
      }
    });

    // 5. Suscribirse a eventos autoritativos del servidor o del controlador de entrenamiento
    if (this.sceneMode === 'TRAINING') {
      this.unsubCombatEvents = medievalTrainingController.subscribeCombatEvents(
        (evt) => this.handleServerCombatEvent(evt)
      );
    } else {
      this.unsubCombatEvents = medievalPvpClientService.subscribeCombatEvents(
        (evt) => this.handleServerCombatEvent(evt)
      );
      this.unsubReconnect = medievalPvpClientService.subscribeReconnect(() => {
        this.hasLocalPrediction = false;
        this.resetLocalInputs();
      });
    }

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, this.cleanupScene, this);
    this.events.once(Phaser.Scenes.Events.DESTROY, this.cleanupScene, this);
  }

  // ============================================================================
  // API PÚBLICA PARA CONTROLES TÁCTILES Y AUDIO
  // ============================================================================

  public setTouchMove(x: number, y: number): void {
    this.touchMoveX = Phaser.Math.Clamp(x, -1, 1);
    this.touchMoveY = Phaser.Math.Clamp(y, -1, 1);
    if (Math.hypot(this.touchMoveX, this.touchMoveY) > 0.08) {
      this.activeAimSource = 'TOUCH';
    }
  }

  public setTouchAim(x: number, y: number, active: boolean): void {
    this.touchAimX = Phaser.Math.Clamp(x, -1, 1);
    this.touchAimY = Phaser.Math.Clamp(y, -1, 1);
    const hasDir = active && Math.hypot(this.touchAimX, this.touchAimY) > 0.14;
    this.touchAimActive = hasDir;
    if (hasDir) {
      this.activeAimSource = 'TOUCH';
      this.lastAimAngle = normalizeAngleRad(
        Math.atan2(this.touchAimY, this.touchAimX)
      );
      this.touchAimLockUntilMs = (this.time?.now ?? 0) + 2400;
    }
  }

  public setTouchAimAndAttack(x: number, y: number, _attacking: boolean): void {
    this.setTouchAim(x, y, Math.hypot(x, y) > 0.14);
  }

  public triggerTouchAttack(kind: MedievalAttackKind = 'NORMAL'): void {
    this.activeAimSource = 'TOUCH';
    this.dispatchAttack(kind);
  }

  public triggerTouchDodge(): void {
    this.activeAimSource = 'TOUCH';
    this.dispatchDodge(this.touchMoveX, this.touchMoveY);
  }

  public setTouchBlock(blocking: boolean): void {
    if (blocking) {
      this.activeAimSource = 'TOUCH';
    }
    this.touchBlocking = blocking;
  }

  public setAudioMuted(muted: boolean): void {
    this.audioMuted = muted;
  }

  public setCombatFeedbackListener(
    listener?: (notice: {
      readonly text: string;
      readonly tone: 'LOCKED' | 'COOLDOWN' | 'STAMINA';
    }) => void
  ): void {
    this.onCombatFeedbackNotice = listener;
  }

  private getCurrentLocalSessionId(): string {
    return this.sceneMode === 'TRAINING'
      ? medievalTrainingController.getSnapshot().localSessionId
      : medievalPvpClientService.getSnapshot().localSessionId;
  }

  private isTouchPointer(pointer: Phaser.Input.Pointer): boolean {
    const ev = pointer.event as
      | PointerEvent
      | MouseEvent
      | TouchEvent
      | undefined;
    if (ev && 'pointerType' in ev) {
      return ev.pointerType === 'touch';
    }
    if (typeof TouchEvent !== 'undefined' && ev instanceof TouchEvent) {
      return true;
    }
    return Boolean(pointer.wasTouch);
  }

  private updateAimFromScreenPoint(screenX: number, screenY: number): void {
    const cam = this.cameras?.main;
    if (!cam) return;
    const localNode = this.visuals.get(this.getCurrentLocalSessionId());
    if (!localNode) return;
    const worldPt = cam.getWorldPoint(screenX, screenY);
    const dx = worldPt.x - localNode.renderX;
    const dy = worldPt.y - localNode.renderY;
    if (Math.hypot(dx, dy) > 4) {
      this.lastAimAngle = normalizeAngleRad(Math.atan2(dy, dx));
    }
  }

  private emitCombatFeedback(
    text: string,
    tone: 'LOCKED' | 'COOLDOWN' | 'STAMINA'
  ): void {
    const now = this.time?.now ?? Date.now();
    if (now - this.lastFeedbackNoticeAtMs < 480) return;
    this.lastFeedbackNoticeAtMs = now;

    const localNode = this.visuals.get(this.getCurrentLocalSessionId());
    if (localNode) {
      const color =
        tone === 'LOCKED'
          ? '#fb923c'
          : tone === 'COOLDOWN'
            ? '#38bdf8'
            : '#facc15';
      this.spawnFloatingText(
        localNode.renderX,
        localNode.renderY - 54,
        text,
        color
      );
    }
    this.onCombatFeedbackNotice?.({ text, tone });
  }

  private dispatchAttack(kind: MedievalAttackKind): void {
    if (
      this.sceneMode === 'TRAINING' &&
      medievalTrainingController.getSnapshot().trainingSubMode === 'CPU_VS_CPU'
    ) {
      return;
    }
    if (this.currentPhase !== 'IN_GAME') {
      return;
    }

    const local = this.lastLocalServerGladiator;
    if (local) {
      if (local.alive === false) return;
      if (kind === 'HEAVY' && local.unlockedHeavyAttack === false) {
        this.emitCombatFeedback(
          `Ataque Fuerte · Nv.${MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL} requerido`,
          'LOCKED'
        );
        return;
      }
      if (kind === 'SPECIAL' && local.unlockedSpecialSkill === false) {
        this.emitCombatFeedback(
          `Habilidad Especial · Nv.${MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL} requerida`,
          'LOCKED'
        );
        return;
      }
      if (
        kind === 'SPECIAL' &&
        Number(local.specialCooldownRemainingMs ?? 0) > 80
      ) {
        const cdSec = (
          Number(local.specialCooldownRemainingMs ?? 0) / 1000
        ).toFixed(1);
        this.emitCombatFeedback(`Especial en recarga (${cdSec}s)`, 'COOLDOWN');
        return;
      }
      if (Number(local.guardBrokenRemainingMs ?? 0) > 80) {
        this.emitCombatFeedback('Guardia rota', 'STAMINA');
        return;
      }
      if (kind === 'HEAVY' || kind === 'SPECIAL') {
        const weapon = getMedievalWeaponSpec(local.weaponId);
        const minExpectedCost = Math.max(
          8,
          Math.floor(weapon.moves[kind].staminaCost * 0.72)
        );
        if (Number(local.guardStamina ?? 100) < minExpectedCost) {
          this.emitCombatFeedback('Resistencia insuficiente', 'STAMINA');
        }
      }
    }

    // Recalcular orientación exacta al instante del ataque:
    //  - Celular con apuntado automático: apuntar siempre directamente al objetivo rival.
    //  - PC con mouse: recalcular desde el puntero del ratón.
    if (this.isMobileAutoAimActive()) {
      const autoAngle = this.computeAutoAimAngleToTarget();
      if (autoAngle !== null) {
        this.lastAimAngle = autoAngle;
      }
    } else if (this.activeAimSource === 'MOUSE' && this.hasMousePointerPos) {
      this.updateAimFromScreenPoint(this.lastMouseScreenX, this.lastMouseScreenY);
    }

    this.inputSeq += 1;
    if (this.sceneMode === 'TRAINING') {
      medievalTrainingController.sendAttack({
        seq: this.inputSeq,
        aimAngle: this.lastAimAngle,
        kind,
      });
    } else {
      medievalPvpClientService.sendAttack({
        seq: this.inputSeq,
        aimAngle: this.lastAimAngle,
        kind,
      });
    }
  }

  private isMobileAutoAimActive(): boolean {
    return (
      this.mobileAimMode === 'AUTO' &&
      (this.activeAimSource === 'TOUCH' ||
        (this.isTouchDevice && !this.hasMousePointerPos))
    );
  }

  private computeAutoAimAngleToTarget(): number | null {
    const localSessionId = this.getCurrentLocalSessionId();
    if (!localSessionId) return null;

    const localNode = this.visuals.get(localSessionId);
    const localX =
      localNode?.renderX ??
      (this.hasLocalPrediction
        ? this.localPredictedX
        : Number(
            this.lastLocalServerGladiator?.x ?? MEDIEVAL_COLISEUM_CENTER_X
          ));
    const localY =
      localNode?.renderY ??
      (this.hasLocalPrediction
        ? this.localPredictedY
        : Number(
            this.lastLocalServerGladiator?.y ?? MEDIEVAL_COLISEUM_CENTER_Y
          ));

    return computeMedievalAutoAimAngle(
      localSessionId,
      localX,
      localY,
      this.latestAutoAimCandidates
    );
  }

  private dispatchDodge(moveX: number, moveY: number): void {
    if (
      this.sceneMode === 'TRAINING' &&
      medievalTrainingController.getSnapshot().trainingSubMode === 'CPU_VS_CPU'
    ) {
      return;
    }
    if (this.currentPhase !== 'IN_GAME') {
      return;
    }
    const local = this.lastLocalServerGladiator;
    if (local && local.alive === false) {
      return;
    }
    const hasDir = Math.hypot(moveX, moveY) > 0.12;
    const dx = hasDir ? moveX : undefined;
    const dy = hasDir ? moveY : undefined;
    if (this.sceneMode === 'TRAINING') {
      medievalTrainingController.sendDodge(dx, dy);
    } else {
      medievalPvpClientService.sendDodge(dx, dy);
    }
  }

  // ============================================================================
  // CONSTRUCCIÓN VISUAL DEL COLISEO MEDIEVAL
  // ============================================================================

  private buildMedievalColiseumEnvironment(): void {
    const cx = MEDIEVAL_COLISEUM_CENTER_X;
    const cy = MEDIEVAL_COLISEUM_CENTER_Y;
    const rx = MEDIEVAL_COMBAT_RX;
    const ry = MEDIEVAL_COMBAT_RY;

    const bgGfx = this.add.graphics().setDepth(0);
    bgGfx.fillStyle(0x1a130d, 1);
    bgGfx.fillRect(0, 0, MEDIEVAL_ARENA_WIDTH, MEDIEVAL_ARENA_HEIGHT);

    if (this.textures.exists(getMedievalTextureKey('paversBase'))) {
      const pavers = this.add
        .tileSprite(
          cx,
          cy,
          MEDIEVAL_ARENA_WIDTH,
          MEDIEVAL_ARENA_HEIGHT,
          getMedievalTextureKey('paversBase')
        )
        .setDepth(1)
        .setTileScale(0.28, 0.28)
        .setTint(0x7c6752)
        .setAlpha(0.55);
      pavers.setOrigin(0.5, 0.5);
    }

    const standsGfx = this.add.graphics().setDepth(2);
    const tierRadii = [
      { rx: rx + 215, ry: ry + 165, fill: 0x261d16, stroke: 0x4b3a2b },
      { rx: rx + 150, ry: ry + 118, fill: 0x32261d, stroke: 0x5d4836 },
      { rx: rx + 92, ry: ry + 72, fill: 0x3f3024, stroke: 0x735943 },
      { rx: rx + 36, ry: ry + 28, fill: 0x574332, stroke: 0x99795b },
    ];
    for (const tier of tierRadii) {
      standsGfx.fillStyle(tier.fill, 1);
      standsGfx.fillEllipse(cx, cy, tier.rx * 2, tier.ry * 2);
      standsGfx.lineStyle(4, tier.stroke, 0.9);
      standsGfx.strokeEllipse(cx, cy, tier.rx * 2, tier.ry * 2);
    }

    const stairsKey = getMedievalTextureKey('stairsDown');
    const stairsDetailKey = getMedievalTextureKey('stairsDetail');
    const chairKey = getMedievalTextureKey('chair');
    const carpetKey = getMedievalTextureKey('carpet');

    for (let i = 0; i < 28; i += 1) {
      const angle = (i / 28) * Math.PI * 2;
      if (
        Math.abs(Math.sin(angle)) < 0.18 &&
        Math.abs(Math.cos(angle)) > 0.92
      ) {
        continue;
      }
      const gx = cx + Math.cos(angle) * (rx + 122);
      const gy = cy + Math.sin(angle) * (ry + 94);
      const key = i % 3 === 0 ? stairsDetailKey : stairsKey;
      if (this.textures.exists(key)) {
        this.add
          .image(gx, gy, key)
          .setDepth(3)
          .setScale(0.95)
          .setRotation(angle + Math.PI / 2)
          .setTint(0xa89278)
          .setAlpha(0.72);
      }

      if (i % 2 === 0 && this.textures.exists(chairKey)) {
        const cxSeat = cx + Math.cos(angle) * (rx + 180);
        const cySeat = cy + Math.sin(angle) * (ry + 138);
        this.add
          .image(cxSeat, cySeat, chairKey)
          .setDepth(4)
          .setScale(0.68)
          .setRotation(angle - Math.PI / 2)
          .setTint(0xc7a987)
          .setAlpha(0.75);
      }
    }

    const tribuneOffsets = [-1, 1];
    for (const dir of tribuneOffsets) {
      const ty = cy + dir * (ry + 112);
      if (this.textures.exists(carpetKey)) {
        for (let k = -1; k <= 1; k += 1) {
          this.add
            .image(cx + k * 54, ty, carpetKey)
            .setDepth(5)
            .setScale(1.05)
            .setTint(0xb91c1c)
            .setAlpha(0.9);
        }
      }
      const bannerGfx = this.add.graphics().setDepth(6);
      bannerGfx.fillStyle(0x991b1b, 0.92);
      bannerGfx.fillRect(cx - 110, ty - 16, 18, 32);
      bannerGfx.fillRect(cx + 92, ty - 16, 18, 32);
      bannerGfx.lineStyle(2, 0xf59e0b, 0.95);
      bannerGfx.strokeRect(cx - 110, ty - 16, 18, 32);
      bannerGfx.strokeRect(cx + 92, ty - 16, 18, 32);
    }

    if (this.textures.exists(getMedievalTextureKey('dragon'))) {
      this.add
        .image(cx, cy - ry - 148, getMedievalTextureKey('dragon'))
        .setDepth(7)
        .setScale(1.35)
        .setTint(0xd6b57c)
        .setAlpha(0.9);
    }

    const arenaFloorGfx = this.add.graphics().setDepth(8);
    arenaFloorGfx.fillStyle(0xb59164, 1);
    arenaFloorGfx.fillEllipse(cx, cy, rx * 2, ry * 2);

    arenaFloorGfx.fillStyle(0xc5a273, 0.72);
    arenaFloorGfx.fillEllipse(cx, cy, (rx - 42) * 2, (ry - 32) * 2);

    const tileKeys = [
      getMedievalTextureKey('tilesGrid'),
      getMedievalTextureKey('tilesCracked'),
      getMedievalTextureKey('tilesDecorative'),
      getMedievalTextureKey('tileSingle'),
    ];
    for (let gx = cx - rx + 48; gx <= cx + rx - 48; gx += 76) {
      for (let gy = cy - ry + 48; gy <= cy + ry - 48; gy += 76) {
        const nx = (gx - cx) / (rx - 32);
        const ny = (gy - cy) / (ry - 32);
        if (nx * nx + ny * ny > 0.92) continue;
        const hash = Math.abs(Math.floor(gx * 13 + gy * 31));
        if (hash % 3 === 0) continue;
        const chosenKey = tileKeys[hash % tileKeys.length];
        if (this.textures.exists(chosenKey)) {
          this.add
            .image(gx, gy, chosenKey)
            .setDepth(9)
            .setScale(1.08)
            .setTint(hash % 2 === 0 ? 0xd8bd94 : 0xc7a87d)
            .setAlpha(0.32);
        }
      }
    }

    if (this.textures.exists(getMedievalTextureKey('tilesCenter'))) {
      this.add
        .image(cx, cy, getMedievalTextureKey('tilesCenter'))
        .setDepth(10)
        .setScale(2.15)
        .setTint(0xe7d2ad)
        .setAlpha(0.55);
    }

    const markingsGfx = this.add.graphics().setDepth(11);
    markingsGfx.lineStyle(3, 0x7c2d12, 0.45);
    markingsGfx.strokeCircle(cx, cy, 118);
    markingsGfx.lineStyle(1.5, 0xf59e0b, 0.38);
    markingsGfx.strokeCircle(cx, cy, 126);
    markingsGfx.lineStyle(2, 0x78350f, 0.28);
    markingsGfx.lineBetween(cx, cy - ry + 26, cx, cy + ry - 26);
    markingsGfx.lineStyle(8, 0x5c432d, 0.95);
    markingsGfx.strokeEllipse(cx, cy, rx * 2, ry * 2);
    markingsGfx.lineStyle(2.5, 0xd4a359, 0.72);
    markingsGfx.strokeEllipse(cx, cy, (rx - 4) * 2, (ry - 4) * 2);

    const wallKey = getMedievalTextureKey('wall');
    const wallDamagedKey = getMedievalTextureKey('wallDamaged');
    const wallCount = 44;
    for (let i = 0; i < wallCount; i += 1) {
      const angle = (i / wallCount) * Math.PI * 2;
      if (Math.abs(Math.sin(angle)) < 0.14 && Math.abs(Math.cos(angle)) > 0.95) {
        continue;
      }
      const wx = cx + Math.cos(angle) * (rx + 26);
      const wy = cy + Math.sin(angle) * (ry + 22);
      const useDamaged = i % 7 === 0 && this.textures.exists(wallDamagedKey);
      const key = useDamaged ? wallDamagedKey : wallKey;
      if (this.textures.exists(key)) {
        this.add
          .image(wx, wy, key)
          .setDepth(14)
          .setScale(0.95)
          .setRotation(angle + Math.PI / 2)
          .setTint(0xbba68c);
      }
    }

    const doorwayKey = getMedievalTextureKey('doorway');
    const doorOpenKey = getMedievalTextureKey('doorOpen');
    const gates = [
      { x: cx - rx - 24, y: cy, rot: Math.PI / 2 },
      { x: cx + rx + 24, y: cy, rot: -Math.PI / 2 },
    ];
    for (const gate of gates) {
      if (this.textures.exists(doorwayKey)) {
        this.add
          .image(gate.x, gate.y, doorwayKey)
          .setDepth(15)
          .setScale(1.35)
          .setRotation(gate.rot)
          .setTint(0xc8b295);
      }
      if (this.textures.exists(doorOpenKey)) {
        this.add
          .image(gate.x, gate.y, doorOpenKey)
          .setDepth(16)
          .setScale(1.15)
          .setRotation(gate.rot)
          .setTint(0x9a744f);
      }
    }

    const pillarSpriteKey = getMedievalTextureKey('innerRound');
    for (const obs of MEDIEVAL_ARENA_OBSTACLES) {
      this.add
        .ellipse(obs.x + 8, obs.y + 10, obs.radius * 2.2, obs.radius * 2.0, 0x1a120a, 0.48)
        .setDepth(16);

      const pillarGfx = this.add.graphics().setDepth(17);
      pillarGfx.fillStyle(0x6b5845, 1);
      pillarGfx.fillCircle(obs.x, obs.y, obs.radius);
      pillarGfx.lineStyle(4, 0x3d3024, 1);
      pillarGfx.strokeCircle(obs.x, obs.y, obs.radius);
      pillarGfx.lineStyle(2, 0xd6b57c, 0.55);
      pillarGfx.strokeCircle(obs.x, obs.y, obs.radius - 6);

      if (this.textures.exists(pillarSpriteKey)) {
        this.add
          .image(obs.x, obs.y, pillarSpriteKey)
          .setDepth(18)
          .setDisplaySize(obs.radius * 1.95, obs.radius * 1.95)
          .setTint(0xc9b59b);
      }
    }

    const campfireKey = getMedievalTextureKey('campfire');
    const brazierAngles = [
      Math.PI * 0.16,
      Math.PI * 0.36,
      Math.PI * 0.64,
      Math.PI * 0.84,
      Math.PI * 1.16,
      Math.PI * 1.36,
      Math.PI * 1.64,
      Math.PI * 1.84,
    ];
    brazierAngles.forEach((angle, idx) => {
      const bx = cx + Math.cos(angle) * (rx + 56);
      const by = cy + Math.sin(angle) * (ry + 44);

      const glow = this.add
        .circle(bx, by, 72, 0xf97316, 0.22)
        .setDepth(19)
        .setBlendMode(Phaser.BlendModes.ADD);

      if (this.textures.exists(campfireKey)) {
        this.add
          .image(bx, by, campfireKey)
          .setDepth(20)
          .setScale(0.95)
          .setTint(0xffe0b2);
      }

      const flameCore = this.add
        .circle(bx, by, 14, 0xfbbf24, 0.85)
        .setDepth(21)
        .setBlendMode(Phaser.BlendModes.ADD);

      this.braziers.push({
        x: bx,
        y: by,
        glow,
        flameCore,
        phaseOffset: idx * 0.9,
      });
    });

    const props: Array<{
      key: keyof typeof import('../config/MedievalAssetsConfig').MEDIEVAL_IMAGE_ASSETS;
      x: number;
      y: number;
      scale: number;
      rot?: number;
    }> = [
      { key: 'barrelsStacked', x: cx - rx - 78, y: cy - 86, scale: 0.95 },
      { key: 'crate', x: cx - rx - 82, y: cy + 84, scale: 0.92, rot: 0.22 },
      { key: 'barrel', x: cx + rx + 78, y: cy - 84, scale: 0.92 },
      { key: 'barrelsStacked', x: cx + rx + 82, y: cy + 84, scale: 0.95 },
      { key: 'chest', x: cx - 150, y: cy - ry - 115, scale: 0.95 },
      { key: 'chest', x: cx + 150, y: cy + ry + 115, scale: 0.95 },
    ];
    for (const prop of props) {
      const texKey = getMedievalTextureKey(prop.key);
      if (this.textures.exists(texKey)) {
        this.add
          .image(prop.x, prop.y, texKey)
          .setDepth(19)
          .setScale(prop.scale)
          .setRotation(prop.rot ?? 0)
          .setTint(0xd4b692);
      }
    }
  }

  // ============================================================================
  // ENTRADA DE TECLADO, RATÓN Y PROTECCIÓN ANTI-DERIVA
  // ============================================================================

  private setupInputHandlers(): void {
    const kb = this.input.keyboard;
    if (kb) {
      this.keys = {
        w: kb.addKey(Phaser.Input.Keyboard.KeyCodes.W),
        a: kb.addKey(Phaser.Input.Keyboard.KeyCodes.A),
        s: kb.addKey(Phaser.Input.Keyboard.KeyCodes.S),
        d: kb.addKey(Phaser.Input.Keyboard.KeyCodes.D),
        up: kb.addKey(Phaser.Input.Keyboard.KeyCodes.UP),
        down: kb.addKey(Phaser.Input.Keyboard.KeyCodes.DOWN),
        left: kb.addKey(Phaser.Input.Keyboard.KeyCodes.LEFT),
        right: kb.addKey(Phaser.Input.Keyboard.KeyCodes.RIGHT),
        e: kb.addKey(Phaser.Input.Keyboard.KeyCodes.E),
        shift: kb.addKey(Phaser.Input.Keyboard.KeyCodes.SHIFT),
        space: kb.addKey(Phaser.Input.Keyboard.KeyCodes.SPACE),
      };
    }

    // Desactivar menú contextual del navegador sobre el lienzo para que Clic Derecho ataque sin interrupciones
    this.input.mouse?.disableContextMenu();
    if (this.game?.canvas) {
      this.canvasContextMenuHandler = (e: MouseEvent) => {
        e.preventDefault();
      };
      this.game.canvas.addEventListener(
        'contextmenu',
        this.canvasContextMenuHandler
      );
    }

    // Seguimiento continuo del ratón (funciona también en portátiles con pantalla táctil y en reposo)
    this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => {
      if (this.isTouchPointer(pointer)) return;
      this.activeAimSource = 'MOUSE';
      this.lastMouseScreenX = pointer.x;
      this.lastMouseScreenY = pointer.y;
      this.hasMousePointerPos = true;
      this.updateAimFromScreenPoint(pointer.x, pointer.y);
    });

    // Controles definitivos de ratón PC:
    //  - Clic Izquierdo (button 0) -> Ataque Normal (combo 1-2-3 por clic discreto)
    //  - Clic Derecho (button 2) -> Ataque Fuerte (Nv.5+)
    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      if (this.isTouchPointer(pointer)) return;
      const ev = pointer.event as MouseEvent | PointerEvent | undefined;
      if (
        this.game?.canvas &&
        ev?.target &&
        ev.target !== this.game.canvas
      ) {
        return;
      }

      this.activeAimSource = 'MOUSE';
      this.lastMouseScreenX = pointer.x;
      this.lastMouseScreenY = pointer.y;
      this.hasMousePointerPos = true;
      this.updateAimFromScreenPoint(pointer.x, pointer.y);

      const mouseButton =
        typeof ev?.button === 'number' ? ev.button : pointer.button;

      if (mouseButton === 0) {
        this.dispatchAttack('NORMAL');
      } else if (mouseButton === 2) {
        this.dispatchAttack('HEAVY');
      } else if (pointer.leftButtonDown()) {
        this.dispatchAttack('NORMAL');
      } else if (pointer.rightButtonDown()) {
        this.dispatchAttack('HEAVY');
      }
    });

    this.input.on(
      'wheel',
      (
        _pointer: Phaser.Input.Pointer,
        _gameObjects: Phaser.GameObjects.GameObject[],
        _deltaX: number,
        deltaY: number
      ) => {
        if (deltaY !== 0) {
          adjustPvpCameraZoom(deltaY > 0 ? -0.05 : 0.05);
        }
      }
    );

    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      this.windowBlurHandler = () => this.resetLocalInputs();
      this.visibilityHandler = () => {
        if (document.hidden) this.resetLocalInputs();
      };
      window.addEventListener('blur', this.windowBlurHandler);
      window.addEventListener('pagehide', this.windowBlurHandler);
      document.addEventListener('visibilitychange', this.visibilityHandler);
    }
  }

  private resetLocalInputs(): void {
    this.touchMoveX = 0;
    this.touchMoveY = 0;
    this.touchAimActive = false;
    this.touchBlocking = false;
    this.prevSpecialKeyDown = false;
    this.prevDodgeKeyDown = false;
    this.input.keyboard?.resetKeys();

    if (
      this.sceneMode === 'TRAINING' &&
      medievalTrainingController.getSnapshot().trainingSubMode === 'CPU_VS_CPU'
    ) {
      return;
    }

    this.inputSeq += 1;
    if (this.sceneMode === 'TRAINING') {
      medievalTrainingController.sendInput({
        seq: this.inputSeq,
        moveX: 0,
        moveY: 0,
        aimAngle: this.lastAimAngle,
        blocking: false,
        attacking: false,
      });
    } else {
      medievalPvpClientService.sendInput({
        seq: this.inputSeq,
        moveX: 0,
        moveY: 0,
        aimAngle: this.lastAimAngle,
        blocking: false,
        attacking: false,
      });
    }
    this.lastSentMoveX = 0;
    this.lastSentMoveY = 0;
    this.lastSentAimAngle = this.lastAimAngle;
    this.lastSentBlocking = false;
  }

  // ============================================================================
  // CÁMARA RESPONSIVA (PC + MÓVIL)
  // ============================================================================

  private handleViewportResize(): void {
    this.applyResponsiveCameraZoom();
  }

  private applyResponsiveCameraZoom(): void {
    const cam = this.cameras?.main;
    if (!cam) return;
    const width = Math.max(320, this.scale.width || window.innerWidth || 1280);
    const height = Math.max(240, this.scale.height || window.innerHeight || 720);

    const fitW = width / 1180;
    const fitH = height / 760;
    const baseFit = Math.min(1.08, Math.max(0.58, Math.min(fitW, fitH)));
    const userFactor = Phaser.Math.Clamp(this.configuredZoom / 0.8, 0.72, 1.32);
    const finalZoom = Phaser.Math.Clamp(baseFit * userFactor, 0.56, 1.25);

    cam.setZoom(finalZoom);
  }

  // ============================================================================
  // BUCLE DE ACTUALIZACIÓN (60 FPS)
  // ============================================================================

  public update(time: number, delta: number): void {
    const dtMs = Math.min(50, Math.max(1, delta));
    const dtSec = dtMs / 1000;

    this.updateAmbientFireAndEmbers(time, dtSec);
    this.updateFloatingTexts(dtMs);
    this.attackTelegraphGraphics.clear();

    let phase = 'MATCHMAKING';
    let localSessionId = '';
    let isSpectatorCpuMatch = false;
    const activeGladiators: RawServerGladiator[] = [];
    const activeProjectiles: RawServerProjectile[] = [];

    if (this.sceneMode === 'TRAINING') {
      const snap = medievalTrainingController.getSnapshot();
      phase = snap.phase;
      localSessionId = snap.localSessionId;
      isSpectatorCpuMatch = snap.trainingSubMode === 'CPU_VS_CPU';
      for (const g of snap.gladiators) {
        activeGladiators.push(g);
      }
      const engine = medievalTrainingController.getEngine();
      if (engine) {
        engine.projectiles.forEach((p) => {
          activeProjectiles.push({
            id: p.id,
            ownerSessionId: p.ownerSessionId,
            weaponId: p.weaponId,
            attackKind: p.attackKind,
            x: p.x,
            y: p.y,
            vx: p.vx,
            vy: p.vy,
            angle: p.angle,
          });
        });
      }
    } else {
      const room = medievalPvpClientService.getActiveRoom();
      const rawState = (room?.state ?? null) as RawServerMedievalState | null;
      localSessionId = room?.sessionId ?? '';
      if (!rawState || !rawState.gladiators) {
        this.syncProjectileVisuals([], dtSec);
        this.cameras.main.centerOn(
          MEDIEVAL_COLISEUM_CENTER_X,
          MEDIEVAL_COLISEUM_CENTER_Y
        );
        return;
      }
      phase = rawState.phase ?? 'MATCHMAKING';
      rawState.gladiators.forEach?.((sg, key) => {
        activeGladiators.push({ ...sg, sessionId: sg.sessionId || key });
      });
      rawState.projectiles?.forEach?.((sp, key) => {
        activeProjectiles.push({
          ...sp,
          id: Number(sp.id ?? key ?? 0),
        });
      });
    }

    if (activeGladiators.length === 0) {
      this.syncProjectileVisuals([], dtSec);
      this.cameras.main.centerOn(
        MEDIEVAL_COLISEUM_CENTER_X,
        MEDIEVAL_COLISEUM_CENTER_Y
      );
      return;
    }

    if (phase === 'IN_GAME' && this.lastObservedPhase !== 'IN_GAME') {
      this.playSfx('combatStartHorn', 0.72, 1800);
    }
    if (this.lastObservedPhase === 'IN_GAME' && phase !== 'IN_GAME') {
      this.resetLocalInputs();
    }
    this.currentPhase = phase;
    this.lastObservedPhase = phase;

    let localServerGladiator: RawServerGladiator | null = null;
    const seenIds = new Set<string>();
    const autoAimCandidates: MedievalAutoAimCandidate[] = [];

    for (const sg of activeGladiators) {
      const sid = sg.sessionId ?? '';
      if (!sid) continue;
      seenIds.add(sid);
      const isLocal = !isSpectatorCpuMatch && sid === localSessionId;
      if (isLocal) {
        localServerGladiator = sg;
      }
      this.syncGladiatorVisual(sid, sg, isLocal, time, dtSec);
      const node = this.visuals.get(sid);
      autoAimCandidates.push({
        sessionId: sid,
        x: node ? node.renderX : Number(sg.x ?? MEDIEVAL_COLISEUM_CENTER_X),
        y: node ? node.renderY : Number(sg.y ?? MEDIEVAL_COLISEUM_CENTER_Y),
        alive: sg.alive !== false,
      });
    }
    this.lastLocalServerGladiator = localServerGladiator;
    this.latestAutoAimCandidates = autoAimCandidates;

    this.visuals.forEach((node, sid) => {
      if (!seenIds.has(sid)) {
        node.root.destroy(true);
        node.nameplateContainer.destroy(true);
        this.visuals.delete(sid);
      }
    });

    this.syncProjectileVisuals(activeProjectiles, dtSec);

    if (!isSpectatorCpuMatch) {
      this.processAndSendLocalInput(
        localServerGladiator,
        phase,
        time,
        dtSec
      );
    }

    // Seguimiento de cámara: en CPU vs CPU enfoca el punto medio de ambos gladiadores
    const cam = this.cameras.main;
    if (isSpectatorCpuMatch) {
      const nodes = Array.from(this.visuals.values());
      if (nodes.length >= 2) {
        const focusX = (nodes[0].renderX + nodes[1].renderX) * 0.5;
        const focusY = (nodes[0].renderY + nodes[1].renderY) * 0.5;
        cam.scrollX = Phaser.Math.Linear(cam.scrollX, focusX - cam.width * 0.5, 0.12);
        cam.scrollY = Phaser.Math.Linear(cam.scrollY, focusY - cam.height * 0.5, 0.12);
      } else {
        cam.centerOn(MEDIEVAL_COLISEUM_CENTER_X, MEDIEVAL_COLISEUM_CENTER_Y);
      }
      return;
    }

    const localNode = this.visuals.get(localSessionId);
    if (localNode) {
      let focusX = localNode.renderX;
      let focusY = localNode.renderY;
      this.visuals.forEach((other, sid) => {
        if (sid !== localSessionId && other.root.visible) {
          focusX = Phaser.Math.Linear(localNode.renderX, other.renderX, 0.22);
          focusY = Phaser.Math.Linear(localNode.renderY, other.renderY, 0.22);
        }
      });
      const targetScrollX = focusX - cam.width * 0.5;
      const targetScrollY = focusY - cam.height * 0.5;
      cam.scrollX = Phaser.Math.Linear(cam.scrollX, targetScrollX, 0.14);
      cam.scrollY = Phaser.Math.Linear(cam.scrollY, targetScrollY, 0.14);
    } else {
      cam.centerOn(MEDIEVAL_COLISEUM_CENTER_X, MEDIEVAL_COLISEUM_CENTER_Y);
    }
  }

  private processAndSendLocalInput(
    localServer: RawServerGladiator | null,
    phase: string,
    timeMs: number,
    dtSec: number
  ): void {
    let moveX = this.touchMoveX;
    let moveY = this.touchMoveY;

    if (this.keys) {
      const kx =
        (this.keys.d.isDown || this.keys.right.isDown ? 1 : 0) -
        (this.keys.a.isDown || this.keys.left.isDown ? 1 : 0);
      const ky =
        (this.keys.s.isDown || this.keys.down.isDown ? 1 : 0) -
        (this.keys.w.isDown || this.keys.up.isDown ? 1 : 0);
      if (kx !== 0 || ky !== 0) {
        moveX = kx;
        moveY = ky;
      }
    }

    const mag = Math.hypot(moveX, moveY);
    if (mag > 1) {
      moveX /= mag;
      moveY /= mag;
    } else if (mag < 0.05) {
      moveX = 0;
      moveY = 0;
    }

    const localNode = this.visuals.get(this.getCurrentLocalSessionId());

    // Orientación continua:
    //  - PC (Mouse): apunta siempre desde el centro del gladiador hacia el puntero,
    //    incluso en reposo y de forma totalmente independiente de la dirección de movimiento.
    //  - Móvil (Automático): orienta automáticamente al objetivo rival en movimiento, guardia y cada ataque.
    //  - Móvil (Manual): zona dedicada de apuntado derecho; mantiene el ángulo apuntado.
    if (this.activeAimSource === 'MOUSE' && localNode) {
      if (this.hasMousePointerPos) {
        this.updateAimFromScreenPoint(
          this.lastMouseScreenX,
          this.lastMouseScreenY
        );
      } else {
        const activePointer = this.input.activePointer;
        if (activePointer && !this.isTouchPointer(activePointer)) {
          this.updateAimFromScreenPoint(activePointer.x, activePointer.y);
        }
      }
    } else if (this.isMobileAutoAimActive()) {
      const autoAngle = this.computeAutoAimAngleToTarget();
      if (autoAngle !== null) {
        this.lastAimAngle = autoAngle;
      } else if (Math.hypot(moveX, moveY) > 0.2) {
        this.lastAimAngle = normalizeAngleRad(Math.atan2(moveY, moveX));
      }
    } else if (this.touchAimActive) {
      this.lastAimAngle = normalizeAngleRad(
        Math.atan2(this.touchAimY, this.touchAimX)
      );
    } else if (
      timeMs > this.touchAimLockUntilMs &&
      Math.hypot(moveX, moveY) > 0.2
    ) {
      this.lastAimAngle = normalizeAngleRad(Math.atan2(moveY, moveX));
    }

    // Disparadores de borde en PC definitivos:
    //  - E: Habilidad Especial (Nv.12+)
    //  - Espacio: Esquivar
    if (this.keys) {
      const specialDown = this.keys.e.isDown;
      if (phase === 'IN_GAME' && specialDown && !this.prevSpecialKeyDown) {
        this.dispatchAttack('SPECIAL');
      }
      this.prevSpecialKeyDown = specialDown;

      const dodgeDown = this.keys.space.isDown;
      if (phase === 'IN_GAME' && dodgeDown && !this.prevDodgeKeyDown) {
        this.dispatchDodge(moveX, moveY);
      }
      this.prevDodgeKeyDown = dodgeDown;
    }

    // Shift (PC) o botón Escudo (Móvil): mantener escudo
    const blocking =
      phase === 'IN_GAME' &&
      (this.touchBlocking || Boolean(this.keys && this.keys.shift.isDown));

    // En modo entrenamiento local no hace falta predicción de red: el motor ya es 0 ms
    if (this.sceneMode === 'TRAINING') {
      this.inputSeq += 1;
      medievalTrainingController.sendInput({
        seq: this.inputSeq,
        moveX: phase === 'IN_GAME' ? moveX : 0,
        moveY: phase === 'IN_GAME' ? moveY : 0,
        aimAngle: this.lastAimAngle,
        blocking,
        attacking: false,
      });
      this.hasLocalPrediction = false;
      return;
    }

    // Predicción local suave para respuesta instantánea en duelos online con latencia
    if (phase === 'IN_GAME' && localServer && localServer.alive !== false) {
      const weapon = getMedievalWeaponSpec(localServer.weaponId);
      let speed = MEDIEVAL_BASE_MOVE_SPEED * weapon.moveSpeedMultiplier;
      if (blocking) speed *= MEDIEVAL_BLOCKING_MOVE_MULTIPLIER;
      if ((localServer.attackPhase ?? 'IDLE') !== 'IDLE') speed *= 0.62;

      if (!this.hasLocalPrediction) {
        this.localPredictedX = Number(localServer.x ?? MEDIEVAL_COLISEUM_CENTER_X);
        this.localPredictedY = Number(localServer.y ?? MEDIEVAL_COLISEUM_CENTER_Y);
        this.hasLocalPrediction = true;
      }

      const next = resolveMedievalColiseumBounds(
        this.localPredictedX + moveX * speed * dtSec,
        this.localPredictedY + moveY * speed * dtSec,
        MEDIEVAL_GLADIATOR_RADIUS
      );
      this.localPredictedX = next.x;
      this.localPredictedY = next.y;

      const sx = Number(localServer.x ?? this.localPredictedX);
      const sy = Number(localServer.y ?? this.localPredictedY);
      const err = Math.hypot(sx - this.localPredictedX, sy - this.localPredictedY);
      if (err > 110) {
        this.localPredictedX = sx;
        this.localPredictedY = sy;
      } else if (err > 3) {
        const pull = err > 35 ? 0.32 : 0.16;
        this.localPredictedX = Phaser.Math.Linear(this.localPredictedX, sx, pull);
        this.localPredictedY = Phaser.Math.Linear(this.localPredictedY, sy, pull);
      }
    } else if (localServer) {
      this.localPredictedX = Number(localServer.x ?? MEDIEVAL_COLISEUM_CENTER_X);
      this.localPredictedY = Number(localServer.y ?? MEDIEVAL_COLISEUM_CENTER_Y);
      this.hasLocalPrediction = true;
    }

    const wasMoving =
      Math.abs(this.lastSentMoveX) > 0.04 || Math.abs(this.lastSentMoveY) > 0.04;
    const isMoving = Math.abs(moveX) > 0.04 || Math.abs(moveY) > 0.04;
    const justStopped = wasMoving && !isMoving;
    const stateToggled = blocking !== this.lastSentBlocking;
    const aimChanged =
      Math.abs(shortestAngleDiffRad(this.lastAimAngle, this.lastSentAimAngle)) >
      0.03;

    // Enviar también actualizaciones rápidas cuando el jugador gira el ratón estando quieto
    const minInterval =
      isMoving || blocking || aimChanged
        ? MEDIEVAL_NETWORK_CONFIG.inputSendIntervalMs
        : MEDIEVAL_NETWORK_CONFIG.inputIdleKeepaliveMs;

    const confirmStopDue =
      this.pendingStopConfirmAtMs > 0 && timeMs >= this.pendingStopConfirmAtMs;

    if (
      justStopped ||
      stateToggled ||
      confirmStopDue ||
      timeMs - this.lastInputSendAtMs >= minInterval
    ) {
      this.inputSeq += 1;
      medievalPvpClientService.sendInput({
        seq: this.inputSeq,
        moveX: phase === 'IN_GAME' ? moveX : 0,
        moveY: phase === 'IN_GAME' ? moveY : 0,
        aimAngle: this.lastAimAngle,
        blocking,
        attacking: false,
      });
      this.lastInputSendAtMs = timeMs;
      this.lastSentMoveX = moveX;
      this.lastSentMoveY = moveY;
      this.lastSentAimAngle = this.lastAimAngle;
      this.lastSentBlocking = blocking;

      if (justStopped) {
        this.pendingStopConfirmAtMs =
          timeMs + MEDIEVAL_NETWORK_CONFIG.stopConfirmDelayMs;
      } else if (confirmStopDue || isMoving) {
        this.pendingStopConfirmAtMs = 0;
      }
    }
  }

  // ============================================================================
  // RENDERIZADO Y ANIMACIÓN DE GLADIADORES
  // ============================================================================

  private createGladiatorVisual(
    sessionId: string,
    sg: RawServerGladiator,
    isLocal: boolean
  ): GladiatorVisualNode {
    const colorId: GladiatorColorId = isValidGladiatorColorId(sg.colorId)
      ? sg.colorId
      : 'RED';
    const weaponId: MedievalWeaponId = isValidMedievalWeaponId(sg.weaponId)
      ? sg.weaponId
      : DEFAULT_MEDIEVAL_WEAPON_ID;
    const weapon = getMedievalWeaponSpec(weaponId);

    const sx = Number(sg.x ?? MEDIEVAL_COLISEUM_CENTER_X);
    const sy = Number(sg.y ?? MEDIEVAL_COLISEUM_CENTER_Y);

    const root = this.add.container(sx, sy).setDepth(28);

    const shadow = this.add.ellipse(0, 12, 46, 28, 0x0f0905, 0.45);
    const protectionRing = this.add
      .circle(0, 0, MEDIEVAL_GLADIATOR_RADIUS + 10, 0xfbbf24, 0.08)
      .setStrokeStyle(2.5, 0xfbbf24, 0.7)
      .setVisible(false);

    const auraGraphics = this.add.graphics();
    const blockArcGraphics = this.add.graphics();

    const bodyKey = getGladiatorBodyTextureKey(colorId);
    const handKey = getGladiatorHandTextureKey(colorId);
    const shieldKey = weapon.shieldAssetPath.includes('straight')
      ? getMedievalTextureKey('shieldStraight')
      : getMedievalTextureKey('shieldCurved');

    const weaponSprite = this.add
      .image(28, 12, weapon.textureKey)
      .setOrigin(0.5, 0.72)
      .setScale(weapon.spriteScale)
      .setTint(weapon.tintColor);

    const shieldSprite = this.add
      .image(20, -16, shieldKey)
      .setOrigin(0.5, 0.5)
      .setScale(0.76)
      .setTint(0xd6c3a5);

    const leftHandSprite = this.add.image(16, -16, handKey).setScale(0.72);
    const rightHandSprite = this.add.image(18, 16, handKey).setScale(0.72);
    const bodySprite = this.add.image(0, 0, bodyKey).setScale(0.9);

    // Estrellas orbitales no violentas cuando un gladiador queda KO al final de ronda
    const koStars = [0, 1, 2].map(() =>
      this.add.circle(0, 0, 4, 0xfef08a, 0.95).setVisible(false)
    );

    root.add([
      shadow,
      protectionRing,
      auraGraphics,
      blockArcGraphics,
      weaponSprite,
      shieldSprite,
      leftHandSprite,
      rightHandSprite,
      bodySprite,
      ...koStars,
    ]);

    const nameplateContainer = this.add.container(sx, sy - 46).setDepth(45);
    const accentColor = isLocal ? '#fde68a' : '#fca5a5';
    const nameText = this.add
      .text(0, -16, `${sg.name || 'Gladiador'} · Nv.${sg.level || 1}`, {
        fontFamily: 'system-ui, -apple-system, sans-serif',
        fontSize: '12px',
        fontStyle: 'bold',
        color: accentColor,
        stroke: '#140c06',
        strokeThickness: 3,
      })
      .setOrigin(0.5, 0.5);

    const hpBg = this.add
      .rectangle(0, -3, 58, 7, 0x1c140e, 0.9)
      .setStrokeStyle(1, 0x785d40, 0.9);
    const hpBarFill = this.add
      .rectangle(-28, -3, 56, 5, isLocal ? 0x22c55e : 0xef4444, 1)
      .setOrigin(0, 0.5);

    const guardBg = this.add.rectangle(0, 4, 58, 4, 0x1c140e, 0.85);
    const guardBarFill = this.add
      .rectangle(-28, 4, 56, 2.5, 0xf59e0b, 1)
      .setOrigin(0, 0.5);

    const statusText = this.add
      .text(0, -30, '', {
        fontFamily: 'system-ui, -apple-system, sans-serif',
        fontSize: '10px',
        fontStyle: 'bold',
        color: '#fbbf24',
        stroke: '#1a0e06',
        strokeThickness: 3,
      })
      .setOrigin(0.5, 0.5);

    nameplateContainer.add([
      nameText,
      hpBg,
      hpBarFill,
      guardBg,
      guardBarFill,
      statusText,
    ]);

    return {
      sessionId,
      root,
      shadow,
      protectionRing,
      auraGraphics,
      blockArcGraphics,
      weaponSprite,
      shieldSprite,
      leftHandSprite,
      rightHandSprite,
      bodySprite,
      koStars,
      nameplateContainer,
      nameText,
      hpBarFill,
      guardBarFill,
      statusText,
      colorId,
      weaponId,
      renderX: sx,
      renderY: sy,
      targetX: sx,
      targetY: sy,
      renderAimAngle: Number(sg.aimAngle ?? 0),
      targetAimAngle: Number(sg.aimAngle ?? 0),
      walkPhase: 0,
      lastAnimatedAttackId: 0,
      attackAnimProgress: 0,
      hitFlashUntilMs: 0,
    };
  }

  private syncGladiatorVisual(
    sessionId: string,
    sg: RawServerGladiator,
    isLocal: boolean,
    timeMs: number,
    dtSec: number
  ): void {
    let node = this.visuals.get(sessionId);
    if (!node) {
      node = this.createGladiatorVisual(sessionId, sg, isLocal);
      this.visuals.set(sessionId, node);
    }

    const nextColor: GladiatorColorId = isValidGladiatorColorId(sg.colorId)
      ? sg.colorId
      : node.colorId;
    if (nextColor !== node.colorId) {
      node.colorId = nextColor;
      node.bodySprite.setTexture(getGladiatorBodyTextureKey(nextColor));
      const handKey = getGladiatorHandTextureKey(nextColor);
      node.leftHandSprite.setTexture(handKey);
      node.rightHandSprite.setTexture(handKey);
    }

    const nextWeapon: MedievalWeaponId = isValidMedievalWeaponId(sg.weaponId)
      ? sg.weaponId
      : node.weaponId;
    const weaponSpec = getMedievalWeaponSpec(nextWeapon);
    if (nextWeapon !== node.weaponId) {
      node.weaponId = nextWeapon;
      node.weaponSprite
        .setTexture(weaponSpec.textureKey)
        .setScale(weaponSpec.spriteScale)
        .setTint(weaponSpec.tintColor);
      const shieldKey = weaponSpec.shieldAssetPath.includes('straight')
        ? getMedievalTextureKey('shieldStraight')
        : getMedievalTextureKey('shieldCurved');
      node.shieldSprite.setTexture(shieldKey);
    }

    const alive = sg.alive !== false;
    const knockedOut = Boolean(sg.knockedOut);
    const celebrating = Boolean(sg.celebrating);
    const visible = alive || knockedOut;
    node.root.setVisible(visible);
    node.nameplateContainer.setVisible(visible);

    const serverX = Number(sg.x ?? node.renderX);
    const serverY = Number(sg.y ?? node.renderY);
    node.targetX = isLocal && this.hasLocalPrediction ? this.localPredictedX : serverX;
    node.targetY = isLocal && this.hasLocalPrediction ? this.localPredictedY : serverY;

    const jumpDist = Math.hypot(
      node.targetX - node.renderX,
      node.targetY - node.renderY
    );
    if (jumpDist > 180) {
      node.renderX = node.targetX;
      node.renderY = node.targetY;
    } else {
      const followRate =
        this.sceneMode === 'TRAINING' ? 0.65 : isLocal ? 0.55 : 0.28;
      node.renderX = Phaser.Math.Linear(node.renderX, node.targetX, followRate);
      node.renderY = Phaser.Math.Linear(node.renderY, node.targetY, followRate);
    }

    const attackPhase = (sg.attackPhase ?? 'IDLE') as MedievalAttackPhase;
    const attackKind: MedievalAttackKind =
      sg.attackKind === 'HEAVY' || sg.attackKind === 'SPECIAL'
        ? sg.attackKind
        : 'NORMAL';
    node.targetAimAngle =
      attackPhase !== 'IDLE'
        ? Number(sg.attackAngle ?? sg.aimAngle ?? 0)
        : isLocal
          ? this.lastAimAngle
          : Number(sg.aimAngle ?? 0);

    node.renderAimAngle = lerpAngleRad(
      node.renderAimAngle,
      node.targetAimAngle,
      isLocal ? 0.48 : 0.28
    );

    // Animación de victoria (salto de celebración) o derrota no violenta (KO lateral con estrellas)
    let celebrationHopY = 0;
    if (celebrating) {
      celebrationHopY = -Math.abs(Math.sin(timeMs * 0.011)) * 12;
      node.root.setScale(1.06);
      node.root.setAlpha(1);
    } else if (knockedOut) {
      node.root.setScale(0.92, 0.72);
      node.root.setAlpha(0.72);
    } else {
      const dodging = Number(sg.dodgeInvulnRemainingMs ?? 0) > 0;
      node.root.setScale(1);
      node.root.setAlpha(dodging ? 0.65 : 1);
    }

    node.root.setPosition(node.renderX, node.renderY + celebrationHopY);
    node.root.setRotation(knockedOut ? node.renderAimAngle + 1.1 : node.renderAimAngle);
    node.nameplateContainer.setPosition(node.renderX, node.renderY - 48);

    // Estrellas orbitales en KO (celebración entre rondas)
    node.koStars.forEach((star, idx) => {
      star.setVisible(knockedOut);
      if (knockedOut) {
        const a = timeMs * 0.006 + (idx * Math.PI * 2) / 3;
        star.setPosition(Math.cos(a) * 18, Math.sin(a) * 12 - 4);
      }
    });

    // Auras: Maestría Suprema (Nv.25), carga de Ataque Fuerte / Especial, celebración y esquiva
    node.auraGraphics.clear();
    const weaponLevel = Number(sg.weaponLevel ?? 1);
    if (celebrating) {
      const pulse = 0.65 + 0.35 * Math.sin(timeMs * 0.014);
      node.auraGraphics.lineStyle(3, 0xfbbf24, 0.85 * pulse);
      node.auraGraphics.strokeCircle(0, 0, MEDIEVAL_GLADIATOR_RADIUS + 14);
      node.auraGraphics.fillStyle(0xfef08a, 0.14 * pulse);
      node.auraGraphics.fillCircle(0, 0, MEDIEVAL_GLADIATOR_RADIUS + 10);
    } else if (Number(sg.dodgeInvulnRemainingMs ?? 0) > 0) {
      node.auraGraphics.lineStyle(3, 0x38bdf8, 0.85);
      node.auraGraphics.strokeCircle(0, 0, MEDIEVAL_GLADIATOR_RADIUS + 8);
    } else if (attackPhase === 'WINDUP' && attackKind === 'HEAVY') {
      const moveSpec = weaponSpec.moves.HEAVY;
      node.auraGraphics.lineStyle(3.5, moveSpec.vfxColorNumber, 0.9);
      node.auraGraphics.strokeCircle(0, 0, MEDIEVAL_GLADIATOR_RADIUS + 11);
      const reach = weaponSpec.reachPx + moveSpec.reachBonusPx;
      if (weaponSpec.attackStyle === 'RANGED') {
        // Línea de apuntado nítida para Flecha Perforante
        const lineLen = Math.min(440, reach);
        const startX = node.renderX + Math.cos(node.renderAimAngle) * 26;
        const startY = node.renderY + Math.sin(node.renderAimAngle) * 26;
        const endX = node.renderX + Math.cos(node.renderAimAngle) * lineLen;
        const endY = node.renderY + Math.sin(node.renderAimAngle) * lineLen;
        this.attackTelegraphGraphics.lineStyle(3, moveSpec.vfxColorNumber, 0.65);
        this.attackTelegraphGraphics.lineBetween(startX, startY, endX, endY);
        this.attackTelegraphGraphics.fillStyle(moveSpec.vfxColorNumber, 0.75);
        this.attackTelegraphGraphics.fillCircle(endX, endY, 5);
      } else {
        // Telégrafo visible en el suelo para lectura justa (bloqueable/esquivable)
        const halfArc =
          (((moveSpec.arcDegOverride ?? weaponSpec.arcDeg) * Math.PI) / 180) *
          0.5;
        this.attackTelegraphGraphics.lineStyle(2.5, moveSpec.vfxColorNumber, 0.55);
        this.attackTelegraphGraphics.fillStyle(moveSpec.vfxColorNumber, 0.1);
        this.attackTelegraphGraphics.beginPath();
        this.attackTelegraphGraphics.moveTo(node.renderX, node.renderY);
        this.attackTelegraphGraphics.arc(
          node.renderX,
          node.renderY,
          reach,
          node.renderAimAngle - halfArc,
          node.renderAimAngle + halfArc,
          false
        );
        this.attackTelegraphGraphics.closePath();
        this.attackTelegraphGraphics.fillPath();
        this.attackTelegraphGraphics.strokePath();
      }
    } else if (attackPhase === 'WINDUP' && attackKind === 'SPECIAL') {
      const moveSpec = weaponSpec.moves.SPECIAL;
      node.auraGraphics.lineStyle(4, moveSpec.vfxColorNumber, 0.95);
      node.auraGraphics.strokeCircle(0, 0, MEDIEVAL_GLADIATOR_RADIUS + 15);
      const reach = weaponSpec.reachPx + moveSpec.reachBonusPx;
      if (weaponSpec.attackStyle === 'RANGED') {
        // 3 líneas en abanico para Salva de Tres Flechas
        const count = Math.max(1, moveSpec.projectileCount ?? 3);
        const spreadRad = ((moveSpec.projectileSpreadDeg ?? 22) * Math.PI) / 180;
        const lineLen = Math.min(390, reach);
        this.attackTelegraphGraphics.lineStyle(2.5, moveSpec.vfxColorNumber, 0.7);
        for (let i = 0; i < count; i += 1) {
          const offset = count === 1 ? 0 : (i / (count - 1) - 0.5) * spreadRad;
          const ang = node.renderAimAngle + offset;
          const sx = node.renderX + Math.cos(ang) * 26;
          const sy = node.renderY + Math.sin(ang) * 26;
          const ex = node.renderX + Math.cos(ang) * lineLen;
          const ey = node.renderY + Math.sin(ang) * lineLen;
          this.attackTelegraphGraphics.lineBetween(sx, sy, ex, ey);
        }
      } else {
        const arcDeg = moveSpec.arcDegOverride ?? weaponSpec.arcDeg;
        this.attackTelegraphGraphics.lineStyle(3, moveSpec.vfxColorNumber, 0.65);
        this.attackTelegraphGraphics.fillStyle(moveSpec.vfxColorNumber, 0.13);
        if (arcDeg >= 355) {
          this.attackTelegraphGraphics.fillCircle(node.renderX, node.renderY, reach);
          this.attackTelegraphGraphics.strokeCircle(node.renderX, node.renderY, reach);
        } else {
          const halfArc = ((arcDeg * Math.PI) / 180) * 0.5;
          this.attackTelegraphGraphics.beginPath();
          this.attackTelegraphGraphics.moveTo(node.renderX, node.renderY);
          this.attackTelegraphGraphics.arc(
            node.renderX,
            node.renderY,
            reach,
            node.renderAimAngle - halfArc,
            node.renderAimAngle + halfArc,
            false
          );
          this.attackTelegraphGraphics.closePath();
          this.attackTelegraphGraphics.fillPath();
          this.attackTelegraphGraphics.strokePath();
        }
      }
    } else if (weaponLevel >= MEDIEVAL_SUPREME_MASTERY_LEVEL && alive) {
      const pulse = 0.55 + 0.45 * Math.sin(timeMs * 0.007);
      node.auraGraphics.lineStyle(2, 0xfbbf24, 0.5 * pulse);
      node.auraGraphics.strokeCircle(0, 0, MEDIEVAL_GLADIATOR_RADIUS + 6);
    }

    const speedMag = Math.hypot(Number(sg.vx ?? 0), Number(sg.vy ?? 0));
    if (speedMag > 20 && alive && !knockedOut) {
      node.walkPhase += dtSec * 12;
      const bob = Math.sin(node.walkPhase) * 2.2;
      node.bodySprite.setPosition(0, bob * 0.4);
    } else {
      node.bodySprite.setPosition(0, 0);
    }

    const hasSpawnProt = Number(sg.spawnProtectionRemainingMs ?? 0) > 0;
    node.protectionRing.setVisible(hasSpawnProt);
    if (hasSpawnProt) {
      const pulse = 0.5 + 0.5 * Math.sin(timeMs * 0.015);
      node.protectionRing.setAlpha(0.35 + pulse * 0.45);
    }

    const serverFlashing = Number(sg.hitFlashRemainingMs ?? 0) > 0;
    if (serverFlashing || timeMs < node.hitFlashUntilMs) {
      node.bodySprite.setTint(0xff6b6b);
    } else {
      node.bodySprite.clearTint();
    }

    const blocking = Boolean(sg.blocking);
    const guardBroken = Number(sg.guardBrokenRemainingMs ?? 0) > 0;
    node.blockArcGraphics.clear();

    if (blocking && alive) {
      node.shieldSprite.setPosition(28, 0).setRotation(Math.PI / 2).setScale(0.95);
      node.leftHandSprite.setPosition(22, -6);
      node.blockArcGraphics.lineStyle(4, 0xfbbf24, 0.85);
      node.blockArcGraphics.beginPath();
      node.blockArcGraphics.arc(
        0,
        0,
        MEDIEVAL_GLADIATOR_RADIUS + 11,
        -1.15,
        1.15,
        false
      );
      node.blockArcGraphics.strokePath();
    } else {
      node.shieldSprite
        .setPosition(16, -20)
        .setRotation(Math.PI / 2 - 0.5)
        .setScale(0.76);
      node.leftHandSprite.setPosition(14, -18);
    }

    const phaseRemainingMs = Number(sg.attackPhaseRemainingMs ?? 0);
    const comboStep = Number(sg.comboStep ?? 0);
    if (celebrating) {
      const wave = Math.sin(timeMs * 0.014) * 0.35;
      node.weaponSprite.setPosition(20, -20).setRotation(Math.PI / 2 - 0.8 + wave);
      node.rightHandSprite.setPosition(16, -12);
    } else {
      this.animateWeaponPose(
        node,
        weaponSpec,
        attackPhase,
        attackKind,
        phaseRemainingMs,
        comboStep
      );
    }

    const hp = Math.max(0, Number(sg.hp ?? 0));
    const maxHp = Math.max(1, Number(sg.maxHp ?? 140));
    const guard = Math.max(0, Number(sg.guardStamina ?? 0));
    const maxGuard = Math.max(1, Number(sg.maxGuardStamina ?? 100));

    node.nameText.setText(
      `${sg.name || 'Gladiador'} · Nv.${sg.level || 1} (A${weaponLevel})`
    );
    node.hpBarFill.width = Math.max(0, Math.min(56, (hp / maxHp) * 56));
    node.guardBarFill.width = Math.max(0, Math.min(56, (guard / maxGuard) * 56));
    node.guardBarFill.fillColor = guardBroken
      ? 0xef4444
      : blocking
        ? 0xfde047
        : 0xf59e0b;

    if (celebrating) {
      node.statusText.setText('¡GANADOR!').setColor('#fde047');
    } else if (knockedOut) {
      node.statusText.setText('K.O.').setColor('#fca5a5');
    } else if (guardBroken) {
      node.statusText.setText('¡GUARDIA ROTA!').setColor('#f87171');
    } else if (Number(sg.staggerRemainingMs ?? 0) > 0) {
      node.statusText.setText('ATURDIDO').setColor('#fbbf24');
    } else if (attackPhase !== 'IDLE' && attackKind === 'SPECIAL') {
      node.statusText.setText('¡ESPECIAL!').setColor(weaponSpec.moves.SPECIAL.vfxColorHex);
    } else if (attackPhase !== 'IDLE' && attackKind === 'HEAVY') {
      node.statusText.setText('FUERTE').setColor(weaponSpec.moves.HEAVY.vfxColorHex);
    } else if (blocking) {
      node.statusText.setText('ESCUDO').setColor('#fde68a');
    } else {
      node.statusText.setText('');
    }
  }

  private animateWeaponPose(
    node: GladiatorVisualNode,
    weapon: ReturnType<typeof getMedievalWeaponSpec>,
    attackPhase: MedievalAttackPhase,
    attackKind: MedievalAttackKind,
    phaseRemainingMs: number,
    comboStep: number
  ): void {
    const baseRot = Math.PI / 2;

    if (weapon.attackStyle === 'RANGED') {
      const drawnKey = getMedievalTextureKey('weaponBowDrawn');
      const idleKey = getMedievalTextureKey('weaponBowIdle');

      if (attackPhase === 'IDLE') {
        if (node.weaponSprite.texture.key !== drawnKey && this.textures.exists(drawnKey)) {
          node.weaponSprite.setTexture(drawnKey);
        }
        node.weaponSprite
          .setOrigin(0.5, 0.55)
          .setPosition(22, 4)
          .setRotation(baseRot)
          .setScale(weapon.spriteScale);
        node.rightHandSprite.setPosition(14, 7);
        return;
      }

      const moveSpec = weapon.moves[attackKind] ?? weapon.moves.NORMAL;
      const totalPhaseMs =
        attackPhase === 'WINDUP'
          ? Math.max(1, moveSpec.windupMs)
          : attackPhase === 'ACTIVE'
            ? Math.max(1, moveSpec.activeMs)
            : Math.max(1, moveSpec.recoveryMs);
      const t = Phaser.Math.Clamp(1 - phaseRemainingMs / totalPhaseMs, 0, 1);
      const scaleBoost =
        attackKind === 'SPECIAL' ? 1.15 : attackKind === 'HEAVY' ? 1.1 : 1.0;

      if (attackPhase === 'WINDUP') {
        if (node.weaponSprite.texture.key !== drawnKey && this.textures.exists(drawnKey)) {
          node.weaponSprite.setTexture(drawnKey);
        }
        const bowX = Phaser.Math.Linear(22, 17, t);
        const pullHandX = Phaser.Math.Linear(14, 2, t);
        node.weaponSprite
          .setOrigin(0.5, 0.55)
          .setPosition(bowX, 2)
          .setRotation(baseRot)
          .setScale(weapon.spriteScale * scaleBoost);
        node.rightHandSprite.setPosition(pullHandX, 4);
      } else if (attackPhase === 'ACTIVE') {
        if (node.weaponSprite.texture.key !== idleKey && this.textures.exists(idleKey)) {
          node.weaponSprite.setTexture(idleKey);
        }
        const snapX = Phaser.Math.Linear(25, 21, t);
        node.weaponSprite
          .setOrigin(0.5, 0.55)
          .setPosition(snapX, 2)
          .setRotation(baseRot)
          .setScale(weapon.spriteScale * scaleBoost);
        node.rightHandSprite.setPosition(11, 6);
      } else {
        const useDrawn = t >= 0.55;
        const targetKey = useDrawn ? drawnKey : idleKey;
        if (node.weaponSprite.texture.key !== targetKey && this.textures.exists(targetKey)) {
          node.weaponSprite.setTexture(targetKey);
        }
        node.weaponSprite
          .setOrigin(0.5, 0.55)
          .setPosition(Phaser.Math.Linear(21, 22, t), Phaser.Math.Linear(2, 4, t))
          .setRotation(baseRot)
          .setScale(weapon.spriteScale);
        node.rightHandSprite.setPosition(
          Phaser.Math.Linear(11, 14, t),
          Phaser.Math.Linear(6, 7, t)
        );
      }
      return;
    }

    // Restaurar origen estándar para armas cuerpo a cuerpo
    node.weaponSprite.setOrigin(0.5, 0.72);
    if (
      node.weaponSprite.texture.key !== weapon.textureKey &&
      this.textures.exists(weapon.textureKey)
    ) {
      node.weaponSprite.setTexture(weapon.textureKey);
    }

    if (attackPhase === 'IDLE') {
      node.weaponSprite
        .setPosition(22, 18)
        .setRotation(baseRot + 0.18)
        .setScale(weapon.spriteScale);
      node.rightHandSprite.setPosition(16, 17);
      return;
    }

    const moveSpec = weapon.moves[attackKind] ?? weapon.moves.NORMAL;
    const totalPhaseMs =
      attackPhase === 'WINDUP'
        ? Math.max(1, moveSpec.windupMs)
        : attackPhase === 'ACTIVE'
          ? Math.max(1, moveSpec.activeMs)
          : Math.max(1, moveSpec.recoveryMs);
    const t = Phaser.Math.Clamp(1 - phaseRemainingMs / totalPhaseMs, 0, 1);

    const scaleBoost =
      attackKind === 'SPECIAL' ? 1.24 : attackKind === 'HEAVY' ? 1.14 : 1.0;
    node.weaponSprite.setScale(weapon.spriteScale * scaleBoost);

    // Especiales de 360° giran el arma alrededor del gladiador
    if (attackKind === 'SPECIAL' && (moveSpec.arcDegOverride ?? 0) >= 300) {
      const spinAngle =
        attackPhase === 'WINDUP'
          ? Phaser.Math.Linear(0.2, 1.4, t)
          : attackPhase === 'ACTIVE'
            ? t * Math.PI * 4
            : Phaser.Math.Linear(Math.PI * 4, 0.18, t);
      const armRadius = 32;
      const wx = Math.cos(spinAngle) * armRadius;
      const wy = Math.sin(spinAngle) * armRadius;
      node.weaponSprite.setPosition(wx, wy).setRotation(baseRot + spinAngle);
      node.rightHandSprite.setPosition(wx * 0.72, wy * 0.72);
      return;
    }

    if (weapon.attackStyle === 'THRUST' || weapon.attackStyle === 'JAB') {
      const thrustDist =
        (weapon.attackStyle === 'THRUST' ? 36 : 22) +
        (attackKind === 'SPECIAL' ? 18 : attackKind === 'HEAVY' ? 12 : 0);
      let offsetX = 22;
      let offsetY = 14;
      if (attackPhase === 'WINDUP') {
        offsetX = Phaser.Math.Linear(22, 4, t);
        offsetY = Phaser.Math.Linear(16, 8, t);
      } else if (attackPhase === 'ACTIVE') {
        offsetX = Phaser.Math.Linear(12, 22 + thrustDist, Math.min(1, t * 1.45));
        offsetY = comboStep === 2 ? -4 : 6;
      } else {
        offsetX = Phaser.Math.Linear(22 + thrustDist, 22, t);
        offsetY = Phaser.Math.Linear(6, 18, t);
      }
      node.weaponSprite.setPosition(offsetX, offsetY).setRotation(baseRot);
      node.rightHandSprite.setPosition(offsetX - 8, offsetY + 2);
      return;
    }

    const dirFlip = comboStep === 2 ? -1 : 1;
    const swingHalf =
      (weapon.attackStyle === 'SWEEP'
        ? 1.25
        : weapon.attackStyle === 'CLEAVE'
          ? 1.05
          : 0.92) *
      (attackKind === 'SPECIAL' ? 1.3 : attackKind === 'HEAVY' ? 1.16 : 1.0) *
      dirFlip;
    let angleOffset = 0;
    let reachBonus = 0;
    if (attackPhase === 'WINDUP') {
      angleOffset = Phaser.Math.Linear(0.2 * dirFlip, swingHalf, t);
      reachBonus = -5 * t;
    } else if (attackPhase === 'ACTIVE') {
      angleOffset = Phaser.Math.Linear(swingHalf, -swingHalf, t);
      reachBonus =
        (attackKind === 'SPECIAL' ? 22 : attackKind === 'HEAVY' ? 18 : 14) *
        Math.sin(t * Math.PI);
    } else {
      angleOffset = Phaser.Math.Linear(-swingHalf, 0.18, t);
      reachBonus = 0;
    }

    const armRadius = 25 + reachBonus;
    const wx = Math.cos(angleOffset) * armRadius;
    const wy = Math.sin(angleOffset) * armRadius;
    node.weaponSprite.setPosition(wx, wy).setRotation(baseRot + angleOffset);
    node.rightHandSprite.setPosition(wx * 0.72, wy * 0.72);
  }

  private syncProjectileVisuals(
    activeProjectiles: readonly RawServerProjectile[],
    dtSec: number
  ): void {
    const seen = new Set<string>();
    const arrowKey = getMedievalTextureKey('weaponArrow');

    for (const sp of activeProjectiles) {
      const id = Number(sp.id ?? 0);
      if (!id) continue;
      const key = String(id);
      seen.add(key);

      const tx = Number(sp.x ?? 0);
      const ty = Number(sp.y ?? 0);
      const vx = Number(sp.vx ?? 0);
      const vy = Number(sp.vy ?? 0);
      const angle = Number(sp.angle ?? Math.atan2(vy, vx));
      const attackKind: MedievalAttackKind =
        sp.attackKind === 'HEAVY' || sp.attackKind === 'SPECIAL'
          ? sp.attackKind
          : 'NORMAL';

      let node = this.projectileVisuals.get(key);
      if (!node) {
        const trailColor =
          attackKind === 'SPECIAL'
            ? 0x4ade80
            : attackKind === 'HEAVY'
              ? 0xfbbf24
              : 0xfef3c7;
        const trailLen =
          attackKind === 'HEAVY' ? 30 : attackKind === 'SPECIAL' ? 24 : 18;
        const trail = this.add
          .rectangle(tx, ty, trailLen, attackKind === 'HEAVY' ? 4 : 2.8, trailColor, 0.6)
          .setOrigin(1, 0.5)
          .setDepth(31)
          .setRotation(angle)
          .setBlendMode(Phaser.BlendModes.ADD);

        const sprite = this.add
          .image(tx, ty, arrowKey)
          .setDepth(32)
          .setScale(
            attackKind === 'HEAVY' ? 0.78 : attackKind === 'SPECIAL' ? 0.7 : 0.64
          )
          .setRotation(angle + Math.PI / 2);

        if (attackKind === 'HEAVY') {
          sprite.setTint(0xfde68a);
        } else if (attackKind === 'SPECIAL') {
          sprite.setTint(0xbbf7d0);
        } else {
          sprite.setTint(0xfef3c7);
        }

        node = {
          key,
          sprite,
          trail,
          renderX: tx,
          renderY: ty,
          targetX: tx,
          targetY: ty,
          vx,
          vy,
          angle,
          attackKind,
        };
        this.projectileVisuals.set(key, node);
      } else {
        node.targetX = tx;
        node.targetY = ty;
        node.vx = vx;
        node.vy = vy;
        node.angle = angle;

        // Extrapolación suave entre parches de red + corrección hacia la posición autoritativa
        const predictedX = node.renderX + vx * dtSec;
        const predictedY = node.renderY + vy * dtSec;
        const blend = this.sceneMode === 'TRAINING' ? 0.85 : 0.42;
        node.renderX = Phaser.Math.Linear(predictedX, tx, blend);
        node.renderY = Phaser.Math.Linear(predictedY, ty, blend);
      }

      node.sprite
        .setPosition(node.renderX, node.renderY)
        .setRotation(node.angle + Math.PI / 2);
      node.trail
        .setPosition(node.renderX, node.renderY)
        .setRotation(node.angle);
    }

    this.projectileVisuals.forEach((node, key) => {
      if (!seen.has(key)) {
        node.sprite.destroy();
        node.trail.destroy();
        this.projectileVisuals.delete(key);
      }
    });
  }

  // ============================================================================
  // EVENTOS DE COMBATE Y VFX MEDIEVALES
  // ============================================================================

  private handleServerCombatEvent(evt: MedievalCombatEventPayload): void {
    const weapon = getMedievalWeaponSpec(evt.weaponId);
    const attackKind: MedievalAttackKind = evt.attackKind ?? 'NORMAL';

    switch (evt.type) {
      case 'ATTACK_SWING': {
        this.playWeaponSwingAudio(weapon.id, attackKind);
        this.spawnSwingVfx(evt.x, evt.y, evt.angle ?? 0, weapon, attackKind);
        break;
      }
      case 'DODGE_DASH': {
        this.playSfx('swingLight', 0.25);
        this.spawnDodgeVfx(evt.x, evt.y);
        break;
      }
      case 'HIT_LANDED': {
        this.playWeaponHitAudio(weapon.id, attackKind);
        const sparkColor =
          attackKind === 'SPECIAL'
            ? weapon.moves.SPECIAL.vfxColorNumber
            : attackKind === 'HEAVY'
              ? weapon.moves.HEAVY.vfxColorNumber
              : 0xef4444;
        this.spawnImpactSparks(
          evt.x,
          evt.y,
          sparkColor,
          attackKind === 'SPECIAL' ? 18 : attackKind === 'HEAVY' ? 14 : 10
        );
        if (evt.damage) {
          const suffix =
            attackKind === 'SPECIAL'
              ? ' ★'
              : attackKind === 'HEAVY'
                ? ' !'
                : (evt.comboStep ?? 0) >= 3
                  ? ' x3'
                  : '';
          const color =
            attackKind === 'SPECIAL'
              ? weapon.moves.SPECIAL.vfxColorHex
              : attackKind === 'HEAVY'
                ? '#fde047'
                : '#fca5a5';
          this.spawnFloatingText(
            evt.x,
            evt.y - 18,
            `-${evt.damage}${suffix}`,
            color
          );
        }
        if (evt.targetSessionId) {
          const targetNode = this.visuals.get(evt.targetSessionId);
          if (targetNode) {
            targetNode.hitFlashUntilMs = this.time.now + 180;
          }
          if (evt.targetSessionId === this.getCurrentLocalSessionId()) {
            this.cameras.main.shake(
              attackKind === 'SPECIAL' ? 170 : attackKind === 'HEAVY' ? 140 : 110,
              attackKind === 'SPECIAL' ? 0.008 : 0.005
            );
          }
        }
        break;
      }
      case 'HIT_BLOCKED': {
        const defenderWeaponId = evt.targetSessionId
          ? this.visuals.get(evt.targetSessionId)?.weaponId
          : undefined;
        this.playBlockOrParryAudio(defenderWeaponId, weapon.id);
        this.spawnAnimatedVfx(
          evt.x,
          evt.y,
          SHIELD_HIT_VFX_SPEC.frames[0].key,
          SHIELD_HIT_VFX_SPEC.animKey,
          0.95,
          evt.angle ?? 0
        );
        this.spawnFloatingText(
          evt.x,
          evt.y - 18,
          `BLOQ -${evt.damage ?? 1}`,
          '#fde047'
        );
        break;
      }
      case 'GUARD_BROKEN': {
        this.playSfx('swordParry', 0.72, 60, -180);
        this.playSfx('shieldBlock', 0.56, 60, -240);
        this.spawnAnimatedVfx(
          evt.x,
          evt.y,
          PARRY_HOLY_VFX_SPEC.frames[0].key,
          PARRY_HOLY_VFX_SPEC.animKey,
          1.35,
          0
        );
        this.spawnFloatingText(evt.x, evt.y - 28, '¡GUARDIA ROTA!', '#f97316');
        this.cameras.main.shake(170, 0.008);
        break;
      }
      case 'ROUND_WON': {
        this.playSfx('fanfare', 0.55);
        this.spawnImpactSparks(evt.x, evt.y, 0xfbbf24, 24);
        this.spawnFloatingText(
          evt.x,
          evt.y - 34,
          `¡RONDA ${evt.roundNumber ?? ''} PARA ${evt.winnerName ?? 'GLADIADOR'}!`,
          '#fde047'
        );
        break;
      }
      case 'GLADIATOR_ELIMINATED': {
        this.playSfx('eliminated', 0.55);
        this.spawnImpactSparks(evt.x, evt.y, 0xf59e0b, 20);
        this.spawnFloatingText(evt.x, evt.y - 24, '¡K.O.!', '#fbbf24');
        this.cameras.main.shake(220, 0.009);
        break;
      }
      case 'PROJECTILE_HIT_WALL': {
        this.playSfx('hitImpact', 0.28, 45, 220);
        this.spawnImpactSparks(evt.x, evt.y, 0xd6b57c, 7);
        break;
      }
      case 'GLADIATOR_RESPAWNED': {
        this.playSfx('fanfare', 0.32);
        this.spawnImpactSparks(evt.x, evt.y, 0xfde68a, 12);
        break;
      }
      default:
        break;
    }
  }

  private spawnDodgeVfx(x: number, y: number): void {
    const ring = this.add
      .circle(x, y, MEDIEVAL_GLADIATOR_RADIUS, 0x38bdf8, 0.25)
      .setStrokeStyle(3, 0x7dd3fc, 0.9)
      .setDepth(26);
    this.tweens.add({
      targets: ring,
      scale: 1.85,
      alpha: 0,
      duration: 240,
      onComplete: () => ring.destroy(),
    });
    this.spawnImpactSparks(x, y, 0x7dd3fc, 8);
  }

  private spawnSwingVfx(
    x: number,
    y: number,
    angle: number,
    weapon: ReturnType<typeof getMedievalWeaponSpec>,
    attackKind: MedievalAttackKind
  ): void {
    const moveSpec = weapon.moves[attackKind] ?? weapon.moves.NORMAL;
    const colorNum = moveSpec.vfxColorNumber;

    // Para el Arco de Cazador: destello limpio de liberación de cuerda (en lugar de un cono cuerpo a cuerpo)
    if (weapon.attackStyle === 'RANGED') {
      const tipX = x + Math.cos(angle) * 28;
      const tipY = y + Math.sin(angle) * 28;
      const ring = this.add
        .circle(
          tipX,
          tipY,
          attackKind === 'SPECIAL' ? 16 : attackKind === 'HEAVY' ? 14 : 9,
          colorNum,
          0.22
        )
        .setStrokeStyle(2.5, colorNum, 0.85)
        .setDepth(33);
      this.tweens.add({
        targets: ring,
        scale: 1.7,
        alpha: 0,
        duration: 180,
        onComplete: () => ring.destroy(),
      });
      this.spawnImpactSparks(
        tipX,
        tipY,
        colorNum,
        attackKind === 'SPECIAL' ? 9 : attackKind === 'HEAVY' ? 6 : 4
      );
      return;
    }

    const reach = weapon.reachPx + moveSpec.reachBonusPx;
    const arcDeg = moveSpec.arcDegOverride ?? weapon.arcDeg;

    const dist = reach * 0.56;
    const vx = x + Math.cos(angle) * dist;
    const vy = y + Math.sin(angle) * dist;

    this.spawnAnimatedVfx(
      vx,
      vy,
      PUNCH_SWOOSH_VFX_SPEC.frames[0].key,
      PUNCH_SWOOSH_VFX_SPEC.animKey,
      attackKind === 'SPECIAL'
        ? 1.45
        : attackKind === 'HEAVY'
          ? 1.24
          : weapon.reachPx >= 104
            ? 1.12
            : 0.88,
      angle
    );

    const arcGfx = this.add.graphics().setDepth(25);
    const fillAlpha =
      attackKind === 'SPECIAL' ? 0.3 : attackKind === 'HEAVY' ? 0.24 : 0.16;
    const strokeAlpha =
      attackKind === 'SPECIAL' ? 0.92 : attackKind === 'HEAVY' ? 0.72 : 0.45;
    const strokeWidth =
      attackKind === 'SPECIAL' ? 4.5 : attackKind === 'HEAVY' ? 3.5 : 2.5;

    arcGfx.fillStyle(colorNum, fillAlpha);
    arcGfx.lineStyle(strokeWidth, colorNum, strokeAlpha);

    if (arcDeg >= 355) {
      arcGfx.fillCircle(x, y, reach);
      arcGfx.strokeCircle(x, y, reach);
    } else {
      const halfArc = ((arcDeg * Math.PI) / 180) * 0.5;
      arcGfx.beginPath();
      arcGfx.moveTo(x, y);
      arcGfx.arc(x, y, reach, angle - halfArc, angle + halfArc, false);
      arcGfx.closePath();
      arcGfx.fillPath();
      arcGfx.strokePath();
    }

    if (attackKind === 'SPECIAL') {
      this.spawnImpactSparks(vx, vy, colorNum, 12);
    }

    this.tweens.add({
      targets: arcGfx,
      alpha: 0,
      duration: Math.max(150, moveSpec.activeMs + (attackKind === 'SPECIAL' ? 140 : 70)),
      onComplete: () => arcGfx.destroy(),
    });
  }

  private spawnAnimatedVfx(
    x: number,
    y: number,
    initialFrameKey: string,
    animKey: string,
    scale: number,
    rotation: number
  ): void {
    if (!this.textures.exists(initialFrameKey) || !this.anims.exists(animKey)) {
      return;
    }
    const sprite = this.add
      .sprite(x, y, initialFrameKey)
      .setDepth(38)
      .setScale(scale)
      .setRotation(rotation)
      .setBlendMode(Phaser.BlendModes.ADD);
    sprite.once(Phaser.Animations.Events.ANIMATION_COMPLETE, () => {
      sprite.destroy();
    });
    sprite.play(animKey);
  }

  private spawnImpactSparks(
    x: number,
    y: number,
    color: number,
    count: number
  ): void {
    for (let i = 0; i < count; i += 1) {
      const a = Math.random() * Math.PI * 2;
      const spd = 70 + Math.random() * 170;
      this.embers.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        life: 0,
        maxLife: 0.32 + Math.random() * 0.25,
        size: 2.5 + Math.random() * 3,
        color,
      });
    }
  }

  private spawnFloatingText(
    x: number,
    y: number,
    label: string,
    color: string
  ): void {
    const text = this.add
      .text(x, y, label, {
        fontFamily: 'system-ui, -apple-system, sans-serif',
        fontSize: '15px',
        fontStyle: 'bold',
        color,
        stroke: '#160d06',
        strokeThickness: 4,
      })
      .setOrigin(0.5, 0.5)
      .setDepth(50);

    this.floatingTexts.push({
      text,
      vy: -42,
      ageMs: 0,
      durationMs: 780,
    });
  }

  private updateFloatingTexts(dtMs: number): void {
    const dtSec = dtMs / 1000;
    for (let i = this.floatingTexts.length - 1; i >= 0; i -= 1) {
      const item = this.floatingTexts[i];
      item.ageMs += dtMs;
      item.text.y += item.vy * dtSec;
      const progress = item.ageMs / item.durationMs;
      item.text.setAlpha(Math.max(0, 1 - progress * progress));
      if (item.ageMs >= item.durationMs) {
        item.text.destroy();
        this.floatingTexts.splice(i, 1);
      }
    }
  }

  private updateAmbientFireAndEmbers(timeMs: number, dtSec: number): void {
    for (const brazier of this.braziers) {
      const flicker =
        Math.sin(timeMs * 0.0085 + brazier.phaseOffset) * 0.06 +
        Math.cos(timeMs * 0.017 + brazier.phaseOffset * 1.7) * 0.04;
      brazier.glow.setAlpha(0.2 + flicker);
      brazier.glow.setScale(1 + flicker * 1.4);
      brazier.flameCore.setScale(0.92 + flicker * 2.2);

      if (Math.random() < 0.06 && this.embers.length < 75) {
        this.embers.push({
          x: brazier.x + (Math.random() - 0.5) * 16,
          y: brazier.y + (Math.random() - 0.5) * 12,
          vx: (Math.random() - 0.5) * 20,
          vy: -18 - Math.random() * 24,
          life: 0,
          maxLife: 0.7 + Math.random() * 0.6,
          size: 2 + Math.random() * 2,
          color: Math.random() < 0.5 ? 0xfbbf24 : 0xf97316,
        });
      }
    }

    this.emberGraphics.clear();
    for (let i = this.embers.length - 1; i >= 0; i -= 1) {
      const e = this.embers[i];
      e.life += dtSec;
      if (e.life >= e.maxLife) {
        this.embers.splice(i, 1);
        continue;
      }
      e.x += e.vx * dtSec;
      e.y += e.vy * dtSec;
      const alpha = 1 - e.life / e.maxLife;
      this.emberGraphics.fillStyle(e.color, alpha * 0.9);
      this.emberGraphics.fillCircle(e.x, e.y, e.size * (0.5 + 0.5 * alpha));
    }
  }

  private playWeaponSwingAudio(
    weaponId: MedievalWeaponId,
    attackKind: MedievalAttackKind
  ): void {
    switch (weaponId) {
      case 'SWORD_IRON': {
        if (attackKind === 'SPECIAL') {
          this.playSfx('swordSpecial', 0.72, 60, 0);
        } else if (attackKind === 'HEAVY') {
          this.playSfx('swordHeavy', 0.66, 60, 0);
        } else {
          this.playSfx('swordNormal', 0.56, 50, 0);
        }
        return;
      }
      case 'GREATSWORD': {
        if (attackKind === 'SPECIAL') {
          this.playSfx('swordSpecial', 0.76, 60, -180);
        } else if (attackKind === 'HEAVY') {
          this.playSfx('swordHeavy', 0.72, 60, -210);
        } else {
          this.playSfx('swordNormal', 0.6, 55, -230);
        }
        return;
      }
      case 'DAGGER_GLADIATOR': {
        if (attackKind === 'SPECIAL') {
          this.playSfx('daggerHeavy', 0.66, 50, 80);
          this.playSfx('daggerNormal', 0.52, 45, 110);
        } else if (attackKind === 'HEAVY') {
          this.playSfx('daggerHeavy', 0.66, 50, 0);
        } else {
          this.playSfx('daggerNormal', 0.56, 45, 0);
        }
        return;
      }
      case 'SPEAR_BASIC': {
        if (attackKind === 'SPECIAL') {
          this.playSfx('spearHeavy', 0.72, 60, 90);
        } else if (attackKind === 'HEAVY') {
          this.playSfx('spearHeavy', 0.68, 60, 0);
        } else {
          this.playSfx('spearNormal', 0.56, 50, 0);
        }
        return;
      }
      case 'ROYAL_HALBERD': {
        if (attackKind === 'SPECIAL') {
          this.playSfx('swordSpecial', 0.72, 60, -140);
          this.playSfx('spearHeavy', 0.56, 60, -120);
        } else if (attackKind === 'HEAVY') {
          this.playSfx('spearHeavy', 0.7, 60, -160);
        } else {
          this.playSfx('spearNormal', 0.58, 55, -140);
        }
        return;
      }
      case 'BATTLE_AXE': {
        if (attackKind === 'SPECIAL') {
          this.playSfx('swordHeavy', 0.74, 60, -280);
        } else if (attackKind === 'HEAVY') {
          this.playSfx('spearHeavy', 0.72, 60, -240);
        } else {
          this.playSfx('spearNormal', 0.6, 55, -240);
        }
        return;
      }
      case 'HUNTER_BOW': {
        if (attackKind === 'SPECIAL') {
          this.playSfx('spearHeavy', 0.62, 50, 260);
          this.playSfx('daggerNormal', 0.48, 45, 220);
        } else if (attackKind === 'HEAVY') {
          this.playSfx('spearHeavy', 0.64, 55, 190);
        } else {
          this.playSfx('spearNormal', 0.52, 45, 240);
        }
        return;
      }
      case 'WAR_MACE':
      default: {
        if (attackKind === 'SPECIAL' || attackKind === 'HEAVY') {
          this.playSfx('spearHeavy', 0.74, 60, -320);
        } else {
          this.playSfx('swingHeavy', 0.44, 55, -120);
        }
        return;
      }
    }
  }

  private playWeaponHitAudio(
    weaponId: MedievalWeaponId,
    attackKind: MedievalAttackKind
  ): void {
    const isBladed = weaponId !== 'WAR_MACE';
    if (isBladed) {
      const detune =
        weaponId === 'DAGGER_GLADIATOR'
          ? 180
          : weaponId === 'HUNTER_BOW'
            ? 140
            : weaponId === 'GREATSWORD' || weaponId === 'BATTLE_AXE'
              ? -180
              : weaponId === 'ROYAL_HALBERD'
                ? -90
                : 0;
      const vol =
        attackKind === 'SPECIAL' ? 0.72 : attackKind === 'HEAVY' ? 0.64 : 0.54;
      this.playSfx('bladeCut', vol, 45, detune);
      if (attackKind === 'SPECIAL' || attackKind === 'HEAVY') {
        this.playSfx('hitImpact', 0.34, 55, detune);
      }
      return;
    }

    this.playSfx(
      attackKind !== 'NORMAL' ? 'hitHeavy' : 'hitImpact',
      attackKind === 'SPECIAL' ? 0.64 : 0.52,
      50,
      -120
    );
  }

  private playBlockOrParryAudio(
    defenderWeaponId: MedievalWeaponId | undefined,
    attackerWeaponId: MedievalWeaponId
  ): void {
    // Escudo medieval real como base de bloqueo
    this.playSfx('shieldBlock', 0.64, 55, 0);

    // Choque metálico específico del desvío / parry según arma
    if (defenderWeaponId === 'DAGGER_GLADIATOR') {
      this.playSfx('daggerParry', 0.68, 55, 0);
    } else if (
      defenderWeaponId === 'SWORD_IRON' ||
      defenderWeaponId === 'GREATSWORD' ||
      attackerWeaponId === 'SWORD_IRON' ||
      attackerWeaponId === 'GREATSWORD' ||
      attackerWeaponId === 'BATTLE_AXE' ||
      attackerWeaponId === 'ROYAL_HALBERD'
    ) {
      this.playSfx(
        'swordParry',
        0.62,
        55,
        defenderWeaponId === 'GREATSWORD' ? -140 : 0
      );
    }
  }

  private playSfx(
    id: keyof typeof import('../config/MedievalAssetsConfig').MEDIEVAL_AUDIO_ASSETS,
    volume: number,
    minIntervalMs = 55,
    detune = 0
  ): void {
    if (this.audioMuted) return;
    const key = getMedievalAudioKey(id);
    if (!this.cache.audio.exists(key)) return;
    const now = this.time.now;
    const last = this.lastAudioPlayAtMs.get(key) ?? -Infinity;
    if (now - last < minIntervalMs) return;
    this.lastAudioPlayAtMs.set(key, now);
    try {
      this.sound.play(key, detune !== 0 ? { volume, detune } : { volume });
    } catch {
      // Ignorar restricciones de autoplay
    }
  }

  private cleanupScene(): void {
    this.scale.off('resize', this.handleViewportResize, this);
    this.unsubCombatEvents?.();
    this.unsubCombatEvents = null;
    this.unsubReconnect?.();
    this.unsubReconnect = null;
    this.unsubZoom?.();
    this.unsubZoom = null;
    this.unsubMobileAimMode?.();
    this.unsubMobileAimMode = null;

    if (this.game?.canvas && this.canvasContextMenuHandler) {
      this.game.canvas.removeEventListener(
        'contextmenu',
        this.canvasContextMenuHandler
      );
      this.canvasContextMenuHandler = null;
    }

    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      if (this.windowBlurHandler) {
        window.removeEventListener('blur', this.windowBlurHandler);
        window.removeEventListener('pagehide', this.windowBlurHandler);
      }
      if (this.visibilityHandler) {
        document.removeEventListener('visibilitychange', this.visibilityHandler);
      }
    }
    this.onCombatFeedbackNotice = undefined;
    this.lastLocalServerGladiator = null;
    this.latestAutoAimCandidates = [];

    this.visuals.forEach((node) => {
      node.root.destroy(true);
      node.nameplateContainer.destroy(true);
    });
    this.visuals.clear();
    this.projectileVisuals.forEach((proj) => {
      proj.sprite.destroy();
      proj.trail.destroy();
    });
    this.projectileVisuals.clear();
    this.floatingTexts.forEach((ft) => ft.text.destroy());
    this.floatingTexts.length = 0;
    this.braziers.length = 0;
    this.embers.length = 0;
  }
}

export { GLADIATOR_COLOR_BY_ID };
