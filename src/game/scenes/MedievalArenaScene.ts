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
  MEDIEVAL_NETWORK_CONFIG,
  getMedievalWeaponSpec,
  isValidGladiatorColorId,
  isValidMedievalWeaponId,
  type GladiatorColorId,
  type MedievalAttackPhase,
  type MedievalCombatEventPayload,
  type MedievalWeaponId,
} from '../../../shared/config/MedievalArenaConfig';
import { lerpAngleRad, normalizeAngleRad } from '../../../shared/math/PlayerPhysicsMath';
import { resolveMedievalColiseumBounds } from '../../../shared/medieval/MedievalMatchEngine';
import { medievalPvpClientService } from '../../network/MedievalPvpClientService';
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

interface RawServerGladiator {
  sessionId?: string;
  slotIndex?: number;
  connected?: boolean;
  name?: string;
  colorId?: string;
  level?: number;
  weaponId?: string;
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
  alive?: boolean;
  respawnRemainingMs?: number;
  spawnProtectionRemainingMs?: number;
  attackPhase?: string;
  attackPhaseRemainingMs?: number;
  attackCooldownRemainingMs?: number;
  attackAngle?: number;
  currentAttackId?: number;
  hitFlashRemainingMs?: number;
  kills?: number;
  deaths?: number;
  lastProcessedInputSeq?: number;
}

interface RawServerMedievalState {
  phase?: string;
  gladiators?: {
    forEach?: (cb: (g: RawServerGladiator, key: string) => void) => void;
  };
}

interface GladiatorVisualNode {
  readonly sessionId: string;
  readonly root: Phaser.GameObjects.Container;
  readonly shadow: Phaser.GameObjects.Ellipse;
  readonly protectionRing: Phaser.GameObjects.Arc;
  readonly blockArcGraphics: Phaser.GameObjects.Graphics;
  readonly weaponSprite: Phaser.GameObjects.Image;
  readonly shieldSprite: Phaser.GameObjects.Image;
  readonly leftHandSprite: Phaser.GameObjects.Image;
  readonly rightHandSprite: Phaser.GameObjects.Image;
  readonly bodySprite: Phaser.GameObjects.Image;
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
 * Escena Phaser 4 independiente para ARENA MEDIEVAL (`medieval_arena_pvp`).
 *
 * Renderiza el Coliseo de Gladiadores con arquitectura de piedra, gradas, puertas,
 * pilares físicos, braseros con fuego dinámico y combate cuerpo a cuerpo sincronizado
 * con el servidor autoritativo.
 */
export class MedievalArenaScene extends Phaser.Scene {
  private readonly visuals = new Map<string, GladiatorVisualNode>();
  private readonly braziers: BrazierVisual[] = [];
  private readonly embers: EmberParticle[] = [];
  private readonly floatingTexts: FloatingTextEffect[] = [];

  private emberGraphics!: Phaser.GameObjects.Graphics;
  private attackTelegraphGraphics!: Phaser.GameObjects.Graphics;

  // Controles PC
  private keys!: {
    w: Phaser.Input.Keyboard.Key;
    a: Phaser.Input.Keyboard.Key;
    s: Phaser.Input.Keyboard.Key;
    d: Phaser.Input.Keyboard.Key;
    up: Phaser.Input.Keyboard.Key;
    down: Phaser.Input.Keyboard.Key;
    left: Phaser.Input.Keyboard.Key;
    right: Phaser.Input.Keyboard.Key;
    space: Phaser.Input.Keyboard.Key;
    shift: Phaser.Input.Keyboard.Key;
    j: Phaser.Input.Keyboard.Key;
    k: Phaser.Input.Keyboard.Key;
  };
  private pointerDownPrimary = false;
  private pointerDownSecondary = false;
  private lastAimAngle = 0;

  // Controles táctiles móviles (puente desde MobileMedievalTouchControls)
  private touchMoveX = 0;
  private touchMoveY = 0;
  private touchAimX = 0;
  private touchAimY = 0;
  private touchAimActive = false;
  private touchAttacking = false;
  private touchBlocking = false;
  private isTouchDevice = false;

  // Red y anti-deriva
  private inputSeq = 1;
  private lastInputSendAtMs = 0;
  private lastSentMoveX = 0;
  private lastSentMoveY = 0;
  private lastSentBlocking = false;
  private lastSentAttacking = false;
  private pendingStopConfirmAtMs = 0;
  private localPredictedX = MEDIEVAL_COLISEUM_CENTER_X;
  private localPredictedY = MEDIEVAL_COLISEUM_CENTER_Y;
  private hasLocalPrediction = false;

  // Suscripciones y audio
  private unsubCombatEvents: (() => void) | null = null;
  private unsubReconnect: (() => void) | null = null;
  private unsubZoom: (() => void) | null = null;
  private audioMuted = false;
  private lastAudioPlayAtMs = new Map<string, number>();
  private configuredZoom = getPvpCameraZoom();
  private windowBlurHandler: (() => void) | null = null;
  private visibilityHandler: (() => void) | null = null;

  constructor() {
    super({ key: 'MedievalArenaScene' });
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

    // 5. Suscribirse a eventos autoritativos del servidor
    this.unsubCombatEvents = medievalPvpClientService.subscribeCombatEvents(
      (evt) => this.handleServerCombatEvent(evt)
    );
    this.unsubReconnect = medievalPvpClientService.subscribeReconnect(() => {
      this.hasLocalPrediction = false;
      this.resetLocalInputs();
    });

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, this.cleanupScene, this);
    this.events.once(Phaser.Scenes.Events.DESTROY, this.cleanupScene, this);
  }

  // ============================================================================
  // API PÚBLICA PARA CONTROLES TÁCTILES Y AUDIO
  // ============================================================================

  public setTouchMove(x: number, y: number): void {
    this.touchMoveX = Phaser.Math.Clamp(x, -1, 1);
    this.touchMoveY = Phaser.Math.Clamp(y, -1, 1);
  }

  public setTouchAimAndAttack(x: number, y: number, attacking: boolean): void {
    this.touchAimX = x;
    this.touchAimY = y;
    this.touchAimActive = Math.hypot(x, y) > 0.14;
    if (this.touchAimActive) {
      this.lastAimAngle = normalizeAngleRad(Math.atan2(y, x));
    }
    this.touchAttacking = attacking;
  }

  public triggerTouchAttack(): void {
    this.inputSeq += 1;
    medievalPvpClientService.sendAttack({
      seq: this.inputSeq,
      aimAngle: this.lastAimAngle,
    });
  }

  public setTouchBlock(blocking: boolean): void {
    this.touchBlocking = blocking;
  }

  public setAudioMuted(muted: boolean): void {
    this.audioMuted = muted;
  }

  // ============================================================================
  // CONSTRUCCIÓN VISUAL DEL COLISEO MEDIEVAL
  // ============================================================================

  private buildMedievalColiseumEnvironment(): void {
    const cx = MEDIEVAL_COLISEUM_CENTER_X;
    const cy = MEDIEVAL_COLISEUM_CENTER_Y;
    const rx = MEDIEVAL_COMBAT_RX;
    const ry = MEDIEVAL_COMBAT_RY;

    // Fondo exterior de piedra oscura del coliseo
    const bgGfx = this.add.graphics().setDepth(0);
    bgGfx.fillStyle(0x1a130d, 1);
    bgGfx.fillRect(0, 0, MEDIEVAL_ARENA_WIDTH, MEDIEVAL_ARENA_HEIGHT);

    // Textura base de adoquines de piedra en toda la zona del coliseo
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

    // Gradas escalonadas exteriores (3 anillos concéntricos de piedra tipo coliseo)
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

    // Asientos de piedra y escalones de gradas (usando sprites reales stairs_down & chair)
    const stairsKey = getMedievalTextureKey('stairsDown');
    const stairsDetailKey = getMedievalTextureKey('stairsDetail');
    const chairKey = getMedievalTextureKey('chair');
    const carpetKey = getMedievalTextureKey('carpet');

    for (let i = 0; i < 28; i += 1) {
      const angle = (i / 28) * Math.PI * 2;
      // Dejar pasillos libres en las puertas Oeste y Este (0 y PI)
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

      // Bancos/asientos de espectadores en el anillo superior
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

    // Tribunas Imperiales (Norte y Sur) con alfombras reales carmesí + dragón guardián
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
      // Estandarte ceremonial dibujado en piedra/oro (recurso complementario ante ausencia de sprite banner dedicado)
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

    // Suelo de arena de combate interior (elipse de arena cálida + losas de piedra)
    const arenaFloorGfx = this.add.graphics().setDepth(8);
    arenaFloorGfx.fillStyle(0xb59164, 1);
    arenaFloorGfx.fillEllipse(cx, cy, rx * 2, ry * 2);

    // Anillo interior ligeramente más claro (arena pisada)
    arenaFloorGfx.fillStyle(0xc5a273, 0.72);
    arenaFloorGfx.fillEllipse(cx, cy, (rx - 42) * 2, (ry - 32) * 2);

    // Losas de piedra distribuidas orgánicamente dentro del suelo de combate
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

    // Medallón central del Coliseo y marcas de duelo
    if (this.textures.exists(getMedievalTextureKey('tilesCenter'))) {
      this.add
        .image(cx, cy, getMedievalTextureKey('tilesCenter'))
        .setDepth(10)
        .setScale(2.15)
        .setTint(0xe7d2ad)
        .setAlpha(0.55);
    }

    const markingsGfx = this.add.graphics().setDepth(11);
    // Anillo central de duelo
    markingsGfx.lineStyle(3, 0x7c2d12, 0.45);
    markingsGfx.strokeCircle(cx, cy, 118);
    markingsGfx.lineStyle(1.5, 0xf59e0b, 0.38);
    markingsGfx.strokeCircle(cx, cy, 126);
    // Línea central divisoria de inicio
    markingsGfx.lineStyle(2, 0x78350f, 0.28);
    markingsGfx.lineBetween(cx, cy - ry + 26, cx, cy + ry - 26);
    // Borde de arena de combate (límite físico real del servidor)
    markingsGfx.lineStyle(8, 0x5c432d, 0.95);
    markingsGfx.strokeEllipse(cx, cy, rx * 2, ry * 2);
    markingsGfx.lineStyle(2.5, 0xd4a359, 0.72);
    markingsGfx.strokeEllipse(cx, cy, (rx - 4) * 2, (ry - 4) * 2);

    // Muros de piedra perimetrales alrededor de la elipse de combate (wall + wall_damaged)
    const wallKey = getMedievalTextureKey('wall');
    const wallDamagedKey = getMedievalTextureKey('wallDamaged');
    const wallCount = 44;
    for (let i = 0; i < wallCount; i += 1) {
      const angle = (i / wallCount) * Math.PI * 2;
      // Aberturas para las puertas de gladiadores (Oeste y Este)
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

    // Portones de entrada de Gladiadores (Oeste y Este)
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

    // 4 Pilares físicos tácticos (coinciden exactamente con `MEDIEVAL_ARENA_OBSTACLES`)
    const pillarSpriteKey = getMedievalTextureKey('innerRound');
    for (const obs of MEDIEVAL_ARENA_OBSTACLES) {
      // Sombra proyectada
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

    // 8 Braseros / Fogatas encendidas en el anillo perimetral (campfire + luz cálida dinámica)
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

    // Utilería medieval decorativa fuera del perímetro de combate (barriles, cajas, cofre)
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
        space: kb.addKey(Phaser.Input.Keyboard.KeyCodes.SPACE),
        shift: kb.addKey(Phaser.Input.Keyboard.KeyCodes.SHIFT),
        j: kb.addKey(Phaser.Input.Keyboard.KeyCodes.J),
        k: kb.addKey(Phaser.Input.Keyboard.KeyCodes.K),
      };
    }

    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      if (this.isTouchDevice) return;
      if (pointer.rightButtonDown()) {
        this.pointerDownSecondary = true;
      } else {
        this.pointerDownPrimary = true;
        this.inputSeq += 1;
        medievalPvpClientService.sendAttack({
          seq: this.inputSeq,
          aimAngle: this.lastAimAngle,
        });
      }
    });

    this.input.on('pointerup', (pointer: Phaser.Input.Pointer) => {
      if (this.isTouchDevice) return;
      if (!pointer.rightButtonDown()) {
        this.pointerDownSecondary = false;
      }
      if (!pointer.leftButtonDown()) {
        this.pointerDownPrimary = false;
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
    this.pointerDownPrimary = false;
    this.pointerDownSecondary = false;
    this.touchMoveX = 0;
    this.touchMoveY = 0;
    this.touchAttacking = false;
    this.touchBlocking = false;
    this.input.keyboard?.resetKeys();

    this.inputSeq += 1;
    medievalPvpClientService.sendInput({
      seq: this.inputSeq,
      moveX: 0,
      moveY: 0,
      aimAngle: this.lastAimAngle,
      blocking: false,
      attacking: false,
    });
    this.lastSentMoveX = 0;
    this.lastSentMoveY = 0;
    this.lastSentBlocking = false;
    this.lastSentAttacking = false;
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

    // En pantallas pequeñas o móviles, reducir ligeramente la escala para mostrar bien el duelo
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

    const room = medievalPvpClientService.getActiveRoom();
    const rawState = (room?.state ?? null) as RawServerMedievalState | null;
    const localSessionId = room?.sessionId ?? '';

    if (!rawState || !rawState.gladiators) {
      this.cameras.main.centerOn(
        MEDIEVAL_COLISEUM_CENTER_X,
        MEDIEVAL_COLISEUM_CENTER_Y
      );
      return;
    }

    const phase = rawState.phase ?? 'MATCHMAKING';
    let localServerGladiator: RawServerGladiator | null = null;
    const seenIds = new Set<string>();

    rawState.gladiators.forEach?.((sg, key) => {
      const sid = sg.sessionId || key;
      seenIds.add(sid);
      if (sid === localSessionId) {
        localServerGladiator = sg;
      }
      this.syncGladiatorVisual(sid, sg, sid === localSessionId, time, dtSec);
    });

    // Eliminar visuales de gladiadores que salieron
    this.visuals.forEach((node, sid) => {
      if (!seenIds.has(sid)) {
        node.root.destroy(true);
        node.nameplateContainer.destroy(true);
        this.visuals.delete(sid);
      }
    });

    // Leer entradas locales y enviar al servidor con frecuencia fija + paquete de parada inmediato
    this.processAndSendLocalInput(
      localServerGladiator,
      phase,
      time,
      dtSec
    );

    // Seguir suavemente al gladiador local con leve anticipación hacia el rival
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
      const cam = this.cameras.main;
      const targetScrollX = focusX - cam.width * 0.5;
      const targetScrollY = focusY - cam.height * 0.5;
      cam.scrollX = Phaser.Math.Linear(cam.scrollX, targetScrollX, 0.14);
      cam.scrollY = Phaser.Math.Linear(cam.scrollY, targetScrollY, 0.14);
    } else {
      this.cameras.main.centerOn(
        MEDIEVAL_COLISEUM_CENTER_X,
        MEDIEVAL_COLISEUM_CENTER_Y
      );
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

    const localNode = this.visuals.get(
      medievalPvpClientService.getSnapshot().localSessionId
    );

    if (!this.isTouchDevice && localNode) {
      const pointer = this.input.activePointer;
      const worldPt = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
      const dx = worldPt.x - localNode.renderX;
      const dy = worldPt.y - localNode.renderY;
      if (Math.hypot(dx, dy) > 6) {
        this.lastAimAngle = normalizeAngleRad(Math.atan2(dy, dx));
      }
    } else if (this.touchAimActive) {
      this.lastAimAngle = normalizeAngleRad(
        Math.atan2(this.touchAimY, this.touchAimX)
      );
    } else if (Math.hypot(moveX, moveY) > 0.2) {
      this.lastAimAngle = normalizeAngleRad(Math.atan2(moveY, moveX));
    }

    const attacking =
      this.touchAttacking ||
      this.pointerDownPrimary ||
      Boolean(this.keys && (this.keys.space.isDown || this.keys.j.isDown));

    const blocking =
      this.touchBlocking ||
      this.pointerDownSecondary ||
      Boolean(this.keys && (this.keys.shift.isDown || this.keys.k.isDown));

    // Predicción local suave para respuesta instantánea en duelos con latencia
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

      // Reconciliación suave contra posición autoritativa del servidor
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
    const stateToggled =
      blocking !== this.lastSentBlocking || attacking !== this.lastSentAttacking;

    const minInterval =
      isMoving || attacking || blocking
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
        moveX,
        moveY,
        aimAngle: this.lastAimAngle,
        blocking,
        attacking,
      });
      this.lastInputSendAtMs = timeMs;
      this.lastSentMoveX = moveX;
      this.lastSentMoveY = moveY;
      this.lastSentBlocking = blocking;
      this.lastSentAttacking = attacking;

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

    root.add([
      shadow,
      protectionRing,
      blockArcGraphics,
      weaponSprite,
      shieldSprite,
      leftHandSprite,
      rightHandSprite,
      bodySprite,
    ]);

    // Placa de nombre, nivel y micro-barras de HP + Guardia encima del gladiador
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

    const hpBg = this.add.rectangle(0, -3, 58, 7, 0x1c140e, 0.9).setStrokeStyle(1, 0x785d40, 0.9);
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
      blockArcGraphics,
      weaponSprite,
      shieldSprite,
      leftHandSprite,
      rightHandSprite,
      bodySprite,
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
    node.root.setVisible(alive);
    node.nameplateContainer.setVisible(alive);

    // Posición y ángulo suaves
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
      const followRate = isLocal ? 0.55 : 0.28;
      node.renderX = Phaser.Math.Linear(node.renderX, node.targetX, followRate);
      node.renderY = Phaser.Math.Linear(node.renderY, node.targetY, followRate);
    }

    const attackPhase = (sg.attackPhase ?? 'IDLE') as MedievalAttackPhase;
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

    node.root.setPosition(node.renderX, node.renderY);
    node.root.setRotation(node.renderAimAngle);
    node.nameplateContainer.setPosition(node.renderX, node.renderY - 46);

    // Ciclo sutil de pasos al desplazarse
    const speedMag = Math.hypot(Number(sg.vx ?? 0), Number(sg.vy ?? 0));
    if (speedMag > 20 && alive) {
      node.walkPhase += dtSec * 12;
      const bob = Math.sin(node.walkPhase) * 2.2;
      node.bodySprite.setPosition(0, bob * 0.4);
    } else {
      node.bodySprite.setPosition(0, 0);
    }

    // Protección de reaparición
    const hasSpawnProt = Number(sg.spawnProtectionRemainingMs ?? 0) > 0;
    node.protectionRing.setVisible(hasSpawnProt);
    if (hasSpawnProt) {
      const pulse = 0.5 + 0.5 * Math.sin(timeMs * 0.015);
      node.protectionRing.setAlpha(0.35 + pulse * 0.45);
    }

    // Flash de impacto recibido (sin setTintFill removido en Phaser 4)
    const serverFlashing = Number(sg.hitFlashRemainingMs ?? 0) > 0;
    if (serverFlashing || timeMs < node.hitFlashUntilMs) {
      node.bodySprite.setTint(0xff6b6b);
    } else {
      node.bodySprite.clearTint();
    }

    // Animación de escudo (bloqueo frontal)
    const blocking = Boolean(sg.blocking);
    const guardBroken = Number(sg.guardBrokenRemainingMs ?? 0) > 0;
    node.blockArcGraphics.clear();

    if (blocking) {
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

    // Animación del arma según estilo (THRUST / SLASH / JAB / CLEAVE / SMASH / SWEEP)
    const phaseRemainingMs = Number(sg.attackPhaseRemainingMs ?? 0);
    this.animateWeaponPose(node, weaponSpec, attackPhase, phaseRemainingMs);

    // Actualizar barra de HP, Guardia y texto de estado
    const hp = Math.max(0, Number(sg.hp ?? 0));
    const maxHp = Math.max(1, Number(sg.maxHp ?? 140));
    const guard = Math.max(0, Number(sg.guardStamina ?? 0));
    const maxGuard = Math.max(1, Number(sg.maxGuardStamina ?? 100));

    node.nameText.setText(`${sg.name || 'Gladiador'} · Nv.${sg.level || 1}`);
    node.hpBarFill.width = Math.max(0, Math.min(56, (hp / maxHp) * 56));
    node.guardBarFill.width = Math.max(0, Math.min(56, (guard / maxGuard) * 56));
    node.guardBarFill.fillColor = guardBroken ? 0xef4444 : blocking ? 0xfde047 : 0xf59e0b;

    if (guardBroken) {
      node.statusText.setText('¡GUARDIA ROTA!').setColor('#f87171');
    } else if (Number(sg.staggerRemainingMs ?? 0) > 0) {
      node.statusText.setText('ATURDIDO').setColor('#fbbf24');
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
    phaseRemainingMs: number
  ): void {
    // Orientación base: sprites de Kenney apuntan hacia arriba (-Y), sumar +PI/2 para apuntar hacia +X
    const baseRot = Math.PI / 2;

    if (attackPhase === 'IDLE') {
      node.weaponSprite.setPosition(22, 18).setRotation(baseRot + 0.18);
      node.rightHandSprite.setPosition(16, 17);
      return;
    }

    const totalPhaseMs =
      attackPhase === 'WINDUP'
        ? Math.max(1, weapon.windupMs)
        : attackPhase === 'ACTIVE'
          ? Math.max(1, weapon.activeMs)
          : Math.max(1, weapon.recoveryMs);
    const t = Phaser.Math.Clamp(1 - phaseRemainingMs / totalPhaseMs, 0, 1);

    if (weapon.attackStyle === 'THRUST' || weapon.attackStyle === 'JAB') {
      const thrustDist = weapon.attackStyle === 'THRUST' ? 36 : 22;
      let offsetX = 22;
      let offsetY = 14;
      if (attackPhase === 'WINDUP') {
        offsetX = Phaser.Math.Linear(22, 8, t);
        offsetY = Phaser.Math.Linear(16, 10, t);
      } else if (attackPhase === 'ACTIVE') {
        offsetX = Phaser.Math.Linear(14, 22 + thrustDist, Math.min(1, t * 1.4));
        offsetY = 6;
      } else {
        offsetX = Phaser.Math.Linear(22 + thrustDist, 22, t);
        offsetY = Phaser.Math.Linear(6, 18, t);
      }
      node.weaponSprite.setPosition(offsetX, offsetY).setRotation(baseRot);
      node.rightHandSprite.setPosition(offsetX - 8, offsetY + 2);
      return;
    }

    // Estilos de arco/barrido (SLASH, CLEAVE, SWEEP, SMASH)
    const swingHalf =
      weapon.attackStyle === 'SWEEP'
        ? 1.25
        : weapon.attackStyle === 'CLEAVE'
          ? 1.05
          : 0.92;
    let angleOffset = 0;
    let reachBonus = 0;
    if (attackPhase === 'WINDUP') {
      angleOffset = Phaser.Math.Linear(0.2, swingHalf, t);
      reachBonus = -4 * t;
    } else if (attackPhase === 'ACTIVE') {
      angleOffset = Phaser.Math.Linear(swingHalf, -swingHalf, t);
      reachBonus = 14 * Math.sin(t * Math.PI);
    } else {
      angleOffset = Phaser.Math.Linear(-swingHalf, 0.18, t);
      reachBonus = 0;
    }

    const armRadius = 25 + reachBonus;
    const wx = Math.cos(angleOffset) * armRadius;
    const wy = Math.sin(angleOffset) * armRadius;
    node.weaponSprite
      .setPosition(wx, wy)
      .setRotation(baseRot + angleOffset);
    node.rightHandSprite.setPosition(wx * 0.72, wy * 0.72);
  }

  // ============================================================================
  // EVENTOS DE COMBATE Y VFX MEDIEVALES
  // ============================================================================

  private handleServerCombatEvent(evt: MedievalCombatEventPayload): void {
    const weapon = getMedievalWeaponSpec(evt.weaponId);

    switch (evt.type) {
      case 'ATTACK_SWING': {
        this.playSfx(
          weapon.baseDamage >= 32 ? 'swingHeavy' : 'swingLight',
          0.35
        );
        this.spawnSwingVfx(evt.x, evt.y, evt.angle ?? 0, weapon);
        break;
      }
      case 'HIT_LANDED': {
        this.playSfx(
          weapon.baseDamage >= 32 ? 'hitHeavy' : 'hitImpact',
          0.48
        );
        this.spawnImpactSparks(evt.x, evt.y, 0xef4444, 10);
        if (evt.damage) {
          this.spawnFloatingText(evt.x, evt.y - 16, `-${evt.damage}`, '#fca5a5');
        }
        if (evt.targetSessionId) {
          const targetNode = this.visuals.get(evt.targetSessionId);
          if (targetNode) {
            targetNode.hitFlashUntilMs = this.time.now + 180;
          }
          if (
            evt.targetSessionId ===
            medievalPvpClientService.getSnapshot().localSessionId
          ) {
            this.cameras.main.shake(110, 0.005);
          }
        }
        break;
      }
      case 'HIT_BLOCKED': {
        this.playSfx('shieldBlock', 0.5);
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
        this.playSfx('hitHeavy', 0.55);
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
      case 'GLADIATOR_ELIMINATED': {
        this.playSfx('eliminated', 0.55);
        this.spawnImpactSparks(evt.x, evt.y, 0xf59e0b, 20);
        this.spawnFloatingText(evt.x, evt.y - 24, '¡ELIMINADO!', '#fbbf24');
        this.cameras.main.shake(220, 0.009);
        break;
      }
      case 'GLADIATOR_RESPAWNED': {
        this.playSfx('fanfare', 0.35);
        this.spawnImpactSparks(evt.x, evt.y, 0xfde68a, 12);
        break;
      }
      default:
        break;
    }
  }

  private spawnSwingVfx(
    x: number,
    y: number,
    angle: number,
    weapon: ReturnType<typeof getMedievalWeaponSpec>
  ): void {
    const dist = weapon.reachPx * 0.58;
    const vx = x + Math.cos(angle) * dist;
    const vy = y + Math.sin(angle) * dist;

    this.spawnAnimatedVfx(
      vx,
      vy,
      PUNCH_SWOOSH_VFX_SPEC.frames[0].key,
      PUNCH_SWOOSH_VFX_SPEC.animKey,
      weapon.reachPx >= 104 ? 1.15 : 0.88,
      angle
    );

    // Arco translúcido breve que muestra exactamente el alcance y cono del arma
    const halfArc = ((weapon.arcDeg * Math.PI) / 180) * 0.5;
    const arcGfx = this.add.graphics().setDepth(25);
    arcGfx.fillStyle(weapon.tintColor, 0.16);
    arcGfx.lineStyle(2.5, weapon.tintColor, 0.45);
    arcGfx.beginPath();
    arcGfx.moveTo(x, y);
    arcGfx.arc(x, y, weapon.reachPx, angle - halfArc, angle + halfArc, false);
    arcGfx.closePath();
    arcGfx.fillPath();
    arcGfx.strokePath();

    this.tweens.add({
      targets: arcGfx,
      alpha: 0,
      duration: Math.max(140, weapon.activeMs + 60),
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
      durationMs: 720,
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

  private playSfx(
    id: keyof typeof import('../config/MedievalAssetsConfig').MEDIEVAL_AUDIO_ASSETS,
    volume: number
  ): void {
    if (this.audioMuted) return;
    const key = getMedievalAudioKey(id);
    if (!this.cache.audio.exists(key)) return;
    const now = this.time.now;
    const last = this.lastAudioPlayAtMs.get(key) ?? 0;
    if (now - last < 55) return;
    this.lastAudioPlayAtMs.set(key, now);
    try {
      this.sound.play(key, { volume });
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

    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      if (this.windowBlurHandler) {
        window.removeEventListener('blur', this.windowBlurHandler);
        window.removeEventListener('pagehide', this.windowBlurHandler);
      }
      if (this.visibilityHandler) {
        document.removeEventListener('visibilitychange', this.visibilityHandler);
      }
    }

    this.visuals.forEach((node) => {
      node.root.destroy(true);
      node.nameplateContainer.destroy(true);
    });
    this.visuals.clear();
    this.floatingTexts.forEach((ft) => ft.text.destroy());
    this.floatingTexts.length = 0;
    this.braziers.length = 0;
    this.embers.length = 0;
  }
}

export { GLADIATOR_COLOR_BY_ID };
