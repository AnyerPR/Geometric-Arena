import Phaser from 'phaser';
import {
  PVP_AIM_TURN_LERP,
  PVP_AMMO_CONFIGS,
  PVP_ARENA_COVER_BLOCKS,
  PVP_ARENA_HEIGHT,
  PVP_ARENA_WIDTH,
  PVP_LASER_PARRY_CONFIG,
  PVP_MOVEMENT_STATS,
  PVP_PLAYER_RADIUS,
  PVP_SAFE_ZONES,
  PVP_STICKY_DETONATION_MS,
  PVP_TANK_SPECS,
  type PvpAmmoType,
  type PvpCombatEventPayload,
  type PvpTankId,
} from '../../../shared/config/PvpConfig';
import { PVP_LOCAL_HUMAN_SESSION_ID } from '../../../shared/config/PvpCpuConfig';
import { clampCircleWithinRect } from '../../../shared/math/GeometryMath';
import {
  lerpAngleRad,
  stepTankMovement,
} from '../../../shared/math/PlayerPhysicsMath';
import { resolveEntityAgainstSpaceBlocks } from '../../../shared/math/SolidBlockPhysics';
import { localPvpTrainingService } from '../../network/LocalPvpTrainingService';
import { pvpClientService } from '../../network/PvpClientService';

export type PvpSceneRuntimeMode = 'ONLINE' | 'CPU_TRAINING';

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
  laserActiveRemainingMs: number;
  parryWindowRemainingMs: number;
  laserAimAngle: number;
  activeTankId: PvpTankId;
}

interface BurstEffect {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  color: number;
  lineWidth: number;
  alpha: number;
  ageMs: number;
  durationMs: number;
  filled?: boolean;
}

interface EnergyShard {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: number;
  ageMs: number;
  durationMs: number;
}

interface LaserSlashEffect {
  x: number;
  y: number;
  angle: number;
  reach: number;
  color: number;
  ageMs: number;
  durationMs: number;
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
  laserActiveRemainingMs?: number;
  parryWindowRemainingMs?: number;
  laserAimAngle?: number;
  activeTankId?: string;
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
  stuck?: boolean;
  stickyTimerMs?: number;
}

interface RawServerState {
  phase?: string;
  players?: {
    forEach?: (cb: (p: RawServerPlayer, key: string) => void) => void;
  };
  projectiles?: {
    forEach?: (cb: (proj: RawServerProjectile, key: string) => void) => void;
  };
}

const MAX_BURSTS = 64;
const MAX_SHARDS = 160;
const MAX_SLASHES = 16;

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

/**
 * Escena Phaser dedicada al modo PVP 1 vs 1 (ONLINE y CONTRA CPU).
 *
 * Renderiza:
 *  - Arena geométrica simétrica, zonas seguras opuestas y coberturas sólidas.
 *  - Chasis diferenciados por tanque, escudo energético, haz láser cuerpo a cuerpo y arco de parry.
 *  - Los 4 tipos de proyectiles (Normal, Rebote, Área y Pegadiza con temporizador 1.0 s).
 *  - Efectos optimizados de parries, rebotes, explosiones, fragmentos de destrucción y victoria a 10 bajas.
 */
export class PvpArenaScene extends Phaser.Scene {
  private bgGraphics!: Phaser.GameObjects.Graphics;
  private safeZoneGraphics!: Phaser.GameObjects.Graphics;
  private entityGraphics!: Phaser.GameObjects.Graphics;
  private vfxGraphics!: Phaser.GameObjects.Graphics;

  private readonly renderShips = new Map<string, RenderShipState>();
  private readonly shipLabels = new Map<string, Phaser.GameObjects.Text>();
  private readonly bursts: BurstEffect[] = [];
  private readonly shards: EnergyShard[] = [];
  private readonly laserSlashes: LaserSlashEffect[] = [];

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
  private lastAimAngle = 0;
  private pointerDown = false;
  private unsubscribeCombatEvents: (() => void) | null = null;
  private audioMuted = false;
  private audioCtx: AudioContext | null = null;
  private pulseClockMs = 0;
  private stickyWarningBeepCooldownMs = 0;

  constructor(runtimeMode: PvpSceneRuntimeMode = 'ONLINE') {
    super({ key: 'PvpArenaScene' });
    this.runtimeMode = runtimeMode;
  }

  public setAudioMuted(muted: boolean): void {
    this.audioMuted = muted;
  }

  public create(): void {
    this.cameras.main.setBackgroundColor('#040b10');
    this.cameras.main.setBounds(0, 0, PVP_ARENA_WIDTH, PVP_ARENA_HEIGHT);
    this.cameras.main.centerOn(PVP_ARENA_WIDTH / 2, PVP_ARENA_HEIGHT / 2);

    this.bgGraphics = this.add.graphics().setDepth(0);
    this.safeZoneGraphics = this.add.graphics().setDepth(4);
    this.entityGraphics = this.add.graphics().setDepth(10);
    this.vfxGraphics = this.add.graphics().setDepth(20);

    this.drawStaticArenaBackdrop();

    // Evitar menú contextual del botón derecho para usarlo como Láser/Parry
    this.input.mouse?.disableContextMenu();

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
        this.dispatchDash();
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
      if (pointer.rightButtonDown()) {
        this.dispatchLaser();
        return;
      }
      if (pointer.leftButtonDown()) {
        this.pointerDown = true;
      }
    });
    this.input.on('pointerup', (pointer: Phaser.Input.Pointer) => {
      if (!pointer.leftButtonDown()) {
        this.pointerDown = false;
      }
    });

    this.unsubscribeCombatEvents =
      this.runtimeMode === 'CPU_TRAINING'
        ? localPvpTrainingService.subscribeCombatEvents((evt) => {
            this.handleCombatEvent(evt);
          })
        : pvpClientService.subscribeCombatEvents((evt) => {
            this.handleCombatEvent(evt);
          });

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.cleanupScene();
    });
    this.events.once(Phaser.Scenes.Events.DESTROY, () => {
      this.cleanupScene();
    });
  }

  private cleanupScene(): void {
    if (this.unsubscribeCombatEvents) {
      this.unsubscribeCombatEvents();
      this.unsubscribeCombatEvents = null;
    }
    this.shipLabels.forEach((label) => label.destroy());
    this.shipLabels.clear();
    this.renderShips.clear();
    this.bursts.length = 0;
    this.shards.length = 0;
    this.laserSlashes.length = 0;
  }

  private isTextInputFocused(): boolean {
    if (typeof document === 'undefined') return false;
    const tag = document.activeElement?.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  }

  private dispatchDash(): void {
    if (this.runtimeMode === 'CPU_TRAINING') {
      localPvpTrainingService.sendDash();
    } else {
      pvpClientService.sendDash();
    }
  }

  private dispatchLaser(): void {
    if (this.runtimeMode === 'CPU_TRAINING') {
      localPvpTrainingService.sendLaser();
    } else {
      pvpClientService.sendLaser();
    }
  }

  private dispatchSelectAmmo(ammoType: PvpAmmoType): void {
    if (this.runtimeMode === 'CPU_TRAINING') {
      localPvpTrainingService.selectAmmo(ammoType);
    } else {
      pvpClientService.selectAmmo(ammoType);
    }
  }

  private drawStaticArenaBackdrop(): void {
    const g = this.bgGraphics;
    g.clear();

    // Fondo de arena
    g.fillStyle(0x040d13, 1);
    g.fillRect(0, 0, PVP_ARENA_WIDTH, PVP_ARENA_HEIGHT);

    // Rejilla táctica sutil
    g.lineStyle(1, 0x103344, 0.42);
    const gridStep = 100;
    for (let x = 0; x <= PVP_ARENA_WIDTH; x += gridStep) {
      g.lineBetween(x, 0, x, PVP_ARENA_HEIGHT);
    }
    for (let y = 0; y <= PVP_ARENA_HEIGHT; y += gridStep) {
      g.lineBetween(0, y, PVP_ARENA_WIDTH, y);
    }

    // Línea divisoria central del duelo 1v1
    g.lineStyle(2, 0x22d3ee, 0.18);
    g.lineBetween(PVP_ARENA_WIDTH / 2, 0, PVP_ARENA_WIDTH / 2, PVP_ARENA_HEIGHT);
    g.strokeCircle(PVP_ARENA_WIDTH / 2, PVP_ARENA_HEIGHT / 2, 140);

    // Bordes perimetrales brillantes
    g.lineStyle(4, 0x22d3ee, 0.72);
    g.strokeRect(2, 2, PVP_ARENA_WIDTH - 4, PVP_ARENA_HEIGHT - 4);

    // Bloques sólidos de cobertura geométrica
    for (const block of PVP_ARENA_COVER_BLOCKS) {
      this.drawPolygonObstacle(
        g,
        block.x,
        block.y,
        block.radius,
        block.shape,
        block.fillHex,
        block.strokeHex
      );
    }
  }

  private drawSafeZonesOverlay(isPauseActive: boolean): void {
    const g = this.safeZoneGraphics;
    g.clear();

    const pulse = 0.5 + 0.5 * Math.sin(this.pulseClockMs * 0.006);
    for (const zone of PVP_SAFE_ZONES) {
      const color = zone.slotIndex === 0 ? 0x22d3ee : 0xf43f5e;
      const fillAlpha = isPauseActive ? 0.12 + pulse * 0.07 : 0.04;
      const strokeAlpha = isPauseActive ? 0.78 + pulse * 0.2 : 0.24;

      g.fillStyle(color, fillAlpha);
      g.fillRect(zone.x, zone.y, zone.width, zone.height);
      g.lineStyle(isPauseActive ? 3 : 1.5, color, strokeAlpha);
      g.strokeRect(zone.x, zone.y, zone.width, zone.height);

      // Esquinas tácticas
      const corner = 24;
      g.lineStyle(3, 0xfef08a, isPauseActive ? 0.85 : 0.25);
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

  private drawPolygonObstacle(
    g: Phaser.GameObjects.Graphics,
    cx: number,
    cy: number,
    radius: number,
    shape: 'SQUARE' | 'PENTAGON' | 'TRIANGLE',
    fillHex: number,
    strokeHex: number
  ): void {
    const sides = shape === 'TRIANGLE' ? 3 : shape === 'SQUARE' ? 4 : 5;
    const rotOffset = shape === 'SQUARE' ? Math.PI / 4 : -Math.PI / 2;
    const pts: Phaser.Math.Vector2[] = [];
    for (let i = 0; i < sides; i += 1) {
      const a = rotOffset + (i * Math.PI * 2) / sides;
      pts.push(
        new Phaser.Math.Vector2(
          cx + Math.cos(a) * radius,
          cy + Math.sin(a) * radius
        )
      );
    }

    g.fillStyle(strokeHex, 0.1);
    g.fillCircle(cx, cy, radius + 8);

    g.fillStyle(fillHex, 0.92);
    g.fillPoints(pts, true);
    g.lineStyle(3, strokeHex, 0.95);
    g.strokePoints(pts, true);

    const innerPts = pts.map(
      (p) =>
        new Phaser.Math.Vector2(
          cx + (p.x - cx) * 0.52,
          cy + (p.y - cy) * 0.52
        )
    );
    g.lineStyle(1.5, strokeHex, 0.45);
    g.strokePoints(innerPts, true);
  }

  public update(_time: number, deltaMs: number): void {
    const safeDelta = Math.min(deltaMs, 60);
    this.pulseClockMs += safeDelta;
    this.stickyWarningBeepCooldownMs = Math.max(
      0,
      this.stickyWarningBeepCooldownMs - safeDelta
    );

    const moveInput = this.readMoveInput();

    if (this.runtimeMode === 'CPU_TRAINING') {
      this.updateLocalCpuTrainingFrame(safeDelta, moveInput);
      return;
    }

    const room = pvpClientService.getActiveRoom();
    const rawState = (room?.state ?? null) as RawServerState | null;
    const localSessionId = room?.sessionId ?? '';

    const seenSessionIds = new Set<string>();
    if (rawState?.players?.forEach) {
      rawState.players.forEach((srv, sid) => {
        const sessionId = srv.sessionId || sid;
        seenSessionIds.add(sessionId);
        const srvX = Number(srv.x ?? PVP_ARENA_WIDTH / 2);
        const srvY = Number(srv.y ?? PVP_ARENA_HEIGHT / 2);
        const srvVx = Number(srv.vx ?? 0);
        const srvVy = Number(srv.vy ?? 0);
        const srvHull = Number(srv.hullRotation ?? 0);
        const srvAim = Number(srv.aimAngle ?? 0);
        const alive = srv.alive !== false;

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
            laserActiveRemainingMs: Number(srv.laserActiveRemainingMs ?? 0),
            parryWindowRemainingMs: Number(srv.parryWindowRemainingMs ?? 0),
            laserAimAngle: Number(srv.laserAimAngle ?? srvAim),
            activeTankId: parseTankId(srv.activeTankId),
          };
          this.renderShips.set(sessionId, local);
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
          local.laserActiveRemainingMs = Number(srv.laserActiveRemainingMs ?? 0);
          local.parryWindowRemainingMs = Number(srv.parryWindowRemainingMs ?? 0);
          local.laserAimAngle = Number(srv.laserAimAngle ?? srvAim);
          local.activeTankId = parseTankId(srv.activeTankId);

          if (
            sessionId === localSessionId &&
            rawState.phase === 'IN_GAME' &&
            alive
          ) {
            const prevX = local.x;
            const prevY = local.y;
            const stepped = stepTankMovement(
              {
                x: local.x,
                y: local.y,
                vx: local.vx,
                vy: local.vy,
                hullRotation: local.hullRotation,
                aimAngle: local.aimAngle,
              },
              {
                moveX: moveInput.moveX,
                moveY: moveInput.moveY,
                aimAngle: this.lastAimAngle,
              },
              safeDelta,
              {
                movement: PVP_MOVEMENT_STATS,
                aimTurnLerp: PVP_AIM_TURN_LERP,
                hullRadius: PVP_PLAYER_RADIUS,
                worldWidth: PVP_ARENA_WIDTH,
                worldHeight: PVP_ARENA_HEIGHT,
              }
            );
            const blockRes = resolveEntityAgainstSpaceBlocks(
              prevX,
              prevY,
              stepped.x,
              stepped.y,
              PVP_PLAYER_RADIUS,
              stepped.vx,
              stepped.vy,
              PVP_ARENA_COVER_BLOCKS,
              0,
              0
            );
            const bounded = clampCircleWithinRect(
              blockRes.x,
              blockRes.y,
              PVP_PLAYER_RADIUS,
              PVP_ARENA_WIDTH,
              PVP_ARENA_HEIGHT,
              blockRes.vx,
              blockRes.vy
            );
            const errDist = Math.hypot(srvX - bounded.x, srvY - bounded.y);
            if (errDist > 110) {
              local.x = srvX;
              local.y = srvY;
              local.vx = srvVx;
              local.vy = srvVy;
            } else {
              const pull = Math.min(1, safeDelta * 0.015);
              const blendedX = Phaser.Math.Linear(bounded.x, srvX, pull);
              const blendedY = Phaser.Math.Linear(bounded.y, srvY, pull);
              const blendedVx = Phaser.Math.Linear(bounded.vx, srvVx, pull);
              const blendedVy = Phaser.Math.Linear(bounded.vy, srvVy, pull);
              const postBlendBlock = resolveEntityAgainstSpaceBlocks(
                bounded.x,
                bounded.y,
                blendedX,
                blendedY,
                PVP_PLAYER_RADIUS,
                blendedVx,
                blendedVy,
                PVP_ARENA_COVER_BLOCKS,
                0,
                0
              );
              const postBlendBounded = clampCircleWithinRect(
                postBlendBlock.x,
                postBlendBlock.y,
                PVP_PLAYER_RADIUS,
                PVP_ARENA_WIDTH,
                PVP_ARENA_HEIGHT,
                postBlendBlock.vx,
                postBlendBlock.vy
              );
              local.x = postBlendBounded.x;
              local.y = postBlendBounded.y;
              local.vx = postBlendBounded.vx;
              local.vy = postBlendBounded.vy;
            }
            local.hullRotation = stepped.hullRotation;
            local.aimAngle = this.lastAimAngle;
          } else {
            const dist = Math.hypot(srvX - local.x, srvY - local.y);
            if (dist > 180 || !alive) {
              local.x = srvX;
              local.y = srvY;
            } else {
              const lerpAlpha = Math.min(1, safeDelta * 0.022);
              local.x = Phaser.Math.Linear(local.x, srvX, lerpAlpha);
              local.y = Phaser.Math.Linear(local.y, srvY, lerpAlpha);
            }
            local.vx = srvVx;
            local.vy = srvVy;
            local.hullRotation = lerpAngleRad(local.hullRotation, srvHull, 0.25);
            local.aimAngle = lerpAngleRad(local.aimAngle, srvAim, 0.3);
          }
        }
      });
    }

    this.renderShips.forEach((_ship, sid) => {
      if (!seenSessionIds.has(sid)) {
        this.renderShips.delete(sid);
        this.shipLabels.get(sid)?.destroy();
        this.shipLabels.delete(sid);
      }
    });

    const localShip = localSessionId
      ? this.renderShips.get(localSessionId)
      : undefined;
    if (localShip) {
      const cam = this.cameras.main;
      const targetScrollX = localShip.x - cam.width / 2;
      const targetScrollY = localShip.y - cam.height / 2;
      cam.scrollX = Phaser.Math.Linear(cam.scrollX, targetScrollX, 0.14);
      cam.scrollY = Phaser.Math.Linear(cam.scrollY, targetScrollY, 0.14);

      const pointer = this.input.activePointer;
      const worldPt = cam.getWorldPoint(pointer.x, pointer.y);
      this.lastAimAngle = Math.atan2(
        worldPt.y - localShip.y,
        worldPt.x - localShip.x
      );
    }

    if (
      (rawState?.phase === 'IN_GAME' || rawState?.phase === 'ROUND_PAUSE') &&
      localShip
    ) {
      this.inputSendAccumulatorMs += safeDelta;
      if (this.inputSendAccumulatorMs >= 33) {
        this.inputSendAccumulatorMs = 0;
        this.inputSeq += 1;
        pvpClientService.sendInput({
          seq: this.inputSeq,
          moveX: moveInput.moveX,
          moveY: moveInput.moveY,
          aimAngle: this.lastAimAngle,
          firing: rawState.phase === 'IN_GAME' ? this.pointerDown : false,
        });
      }
    }

    this.drawSafeZonesOverlay(rawState?.phase === 'ROUND_PAUSE');
    this.renderEntities(rawState, localSessionId);
    this.updateAndRenderVfx(safeDelta);
  }

  private updateLocalCpuTrainingFrame(
    safeDelta: number,
    moveInput: { moveX: number; moveY: number }
  ): void {
    const localSessionId = PVP_LOCAL_HUMAN_SESSION_ID;
    const preState = localPvpTrainingService.getSimulationState();
    const preHuman = preState?.players.get(localSessionId);

    if (preHuman) {
      const cam = this.cameras.main;
      const pointer = this.input.activePointer;
      const worldPt = cam.getWorldPoint(pointer.x, pointer.y);
      this.lastAimAngle = Math.atan2(
        worldPt.y - preHuman.y,
        worldPt.x - preHuman.x
      );
    }

    if (preState?.phase === 'IN_GAME' || preState?.phase === 'ROUND_PAUSE') {
      this.inputSeq += 1;
      localPvpTrainingService.sendInput({
        seq: this.inputSeq,
        moveX: moveInput.moveX,
        moveY: moveInput.moveY,
        aimAngle: this.lastAimAngle,
        firing: preState.phase === 'IN_GAME' ? this.pointerDown : false,
      });
    }

    localPvpTrainingService.stepFrame(safeDelta);

    const simState = localPvpTrainingService.getSimulationState();
    const seenSessionIds = new Set<string>();

    if (simState) {
      simState.players.forEach((ship, sid) => {
        seenSessionIds.add(sid);
        let renderShip = this.renderShips.get(sid);
        if (!renderShip) {
          renderShip = {
            sessionId: ship.sessionId,
            slotIndex: ship.slotIndex,
            name: ship.name,
            x: ship.x,
            y: ship.y,
            vx: ship.vx,
            vy: ship.vy,
            hullRotation: ship.hullRotation,
            aimAngle: ship.aimAngle,
            hp: ship.hp,
            maxHp: ship.maxHp,
            shield: ship.shield,
            maxShield: ship.maxShield,
            alive: ship.alive,
            inSafeZone: ship.inSafeZone,
            spawnShieldRemainingMs: ship.spawnShieldRemainingMs,
            laserActiveRemainingMs: ship.laserActiveRemainingMs,
            parryWindowRemainingMs: ship.parryWindowRemainingMs,
            laserAimAngle: ship.laserAimAngle,
            activeTankId: ship.activeTankId,
          };
          this.renderShips.set(sid, renderShip);
        } else {
          renderShip.slotIndex = ship.slotIndex;
          renderShip.name = ship.name;
          renderShip.x = ship.x;
          renderShip.y = ship.y;
          renderShip.vx = ship.vx;
          renderShip.vy = ship.vy;
          renderShip.hullRotation = ship.hullRotation;
          renderShip.aimAngle = ship.aimAngle;
          renderShip.hp = ship.hp;
          renderShip.maxHp = ship.maxHp;
          renderShip.shield = ship.shield;
          renderShip.maxShield = ship.maxShield;
          renderShip.alive = ship.alive;
          renderShip.inSafeZone = ship.inSafeZone;
          renderShip.spawnShieldRemainingMs = ship.spawnShieldRemainingMs;
          renderShip.laserActiveRemainingMs = ship.laserActiveRemainingMs;
          renderShip.parryWindowRemainingMs = ship.parryWindowRemainingMs;
          renderShip.laserAimAngle = ship.laserAimAngle;
          renderShip.activeTankId = ship.activeTankId;
        }
      });
    }

    this.renderShips.forEach((_ship, sid) => {
      if (!seenSessionIds.has(sid)) {
        this.renderShips.delete(sid);
        this.shipLabels.get(sid)?.destroy();
        this.shipLabels.delete(sid);
      }
    });

    const localShip = this.renderShips.get(localSessionId);
    if (localShip) {
      const cam = this.cameras.main;
      const targetScrollX = localShip.x - cam.width / 2;
      const targetScrollY = localShip.y - cam.height / 2;
      cam.scrollX = Phaser.Math.Linear(cam.scrollX, targetScrollX, 0.16);
      cam.scrollY = Phaser.Math.Linear(cam.scrollY, targetScrollY, 0.16);
    }

    const rawState: RawServerState | null = simState
      ? {
          phase: simState.phase,
          projectiles: simState.projectiles,
        }
      : null;

    this.drawSafeZonesOverlay(simState?.phase === 'ROUND_PAUSE');
    this.renderEntities(rawState, localSessionId);
    this.updateAndRenderVfx(safeDelta);
  }

  private readMoveInput(): { moveX: number; moveY: number } {
    if (this.isTextInputFocused()) return { moveX: 0, moveY: 0 };
    let moveX = 0;
    let moveY = 0;
    if (this.keys.a?.isDown || this.keys.left?.isDown) moveX -= 1;
    if (this.keys.d?.isDown || this.keys.right?.isDown) moveX += 1;
    if (this.keys.w?.isDown || this.keys.up?.isDown) moveY -= 1;
    if (this.keys.s?.isDown || this.keys.down?.isDown) moveY += 1;
    return { moveX, moveY };
  }

  private renderEntities(
    rawState: RawServerState | null,
    localSessionId: string
  ): void {
    const g = this.entityGraphics;
    g.clear();

    let hasActiveSticky = false;

    // 1. Proyectiles diferenciados por tipo de munición y estado (desviado / pegadizo)
    rawState?.projectiles?.forEach?.((proj) => {
      const px = Number(proj.x ?? 0);
      const py = Number(proj.y ?? 0);
      const radius = Number(proj.radius ?? 7);
      const ammoType = parseAmmo(proj.ammoType);
      const deflected = Boolean(proj.deflected);
      const stuck = Boolean(proj.stuck);
      const stickyTimerMs = Number(proj.stickyTimerMs ?? 0);
      const isSlot0 = Number(proj.slotIndex ?? 0) === 0;

      const cfg = PVP_AMMO_CONFIGS[ammoType];
      const coreColor = deflected
        ? 0xfef08a
        : ammoType === 'NORMAL'
          ? isSlot0
            ? 0x67e8f9
            : 0xfda4af
          : cfg.colorHex;
      const glowColor = deflected
        ? 0xf59e0b
        : ammoType === 'NORMAL'
          ? isSlot0
            ? 0x06b6d4
            : 0xf43f5e
          : cfg.glowHex;

      if (ammoType === 'STICKY' && stuck) {
        hasActiveSticky = true;
        const progress = 1 - Math.max(0, Math.min(1, stickyTimerMs / PVP_STICKY_DETONATION_MS));
        const flash = Math.sin(this.pulseClockMs * (0.025 + progress * 0.045)) > 0;
        // Radio de advertencia de detonación (1.0 s)
        g.lineStyle(2, flash ? 0xfef08a : 0xe879f9, 0.45 + progress * 0.45);
        g.strokeCircle(px, py, radius + 10 + (1 - progress) * 28);
        g.fillStyle(0xc026d3, 0.25 + progress * 0.25);
        g.fillCircle(px, py, radius + 8);
        g.fillStyle(flash ? 0xffffff : 0xf0abfc, 1);
        g.fillCircle(px, py, radius + 1.5);
        return;
      }

      // Aura de proyectil desviado por parry
      if (deflected) {
        g.lineStyle(2.5, 0xfef08a, 0.9);
        g.strokeCircle(px, py, radius + 7);
      }

      if (ammoType === 'RICOCHET') {
        // Rombo energético brillante para balas de rebote
        const r = radius + 3;
        const pts = [
          new Phaser.Math.Vector2(px, py - r),
          new Phaser.Math.Vector2(px + r, py),
          new Phaser.Math.Vector2(px, py + r),
          new Phaser.Math.Vector2(px - r, py),
        ];
        g.fillStyle(glowColor, 0.35);
        g.fillCircle(px, py, radius + 7);
        g.fillStyle(coreColor, 1);
        g.fillPoints(pts, true);
        g.lineStyle(1.5, 0xffffff, 0.85);
        g.strokePoints(pts, true);
      } else if (ammoType === 'AREA') {
        g.fillStyle(glowColor, 0.35);
        g.fillCircle(px, py, radius + 8);
        g.lineStyle(2, 0xfef08a, 0.75);
        g.strokeCircle(px, py, radius + 3);
        g.fillStyle(coreColor, 1);
        g.fillCircle(px, py, radius);
      } else {
        g.fillStyle(glowColor, 0.32);
        g.fillCircle(px, py, radius + 5);
        g.fillStyle(coreColor, 1);
        g.fillCircle(px, py, radius);
      }
    });

    if (hasActiveSticky && this.stickyWarningBeepCooldownMs <= 0) {
      this.stickyWarningBeepCooldownMs = 240;
      this.playTone(980, 1260, 0.045, 0.04);
    }

    // 2. Naves (local y rival)
    this.renderShips.forEach((ship) => {
      let label = this.shipLabels.get(ship.sessionId);
      if (!label) {
        label = this.add
          .text(ship.x, ship.y - 48, ship.name, {
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            fontSize: '12px',
            fontStyle: 'bold',
            color: ship.sessionId === localSessionId ? '#67e8f9' : '#fda4af',
            stroke: '#020617',
            strokeThickness: 3,
          })
          .setOrigin(0.5)
          .setDepth(25);
        this.shipLabels.set(ship.sessionId, label);
      }

      if (!ship.alive) {
        label.setVisible(false);
        return;
      }

      label.setText(ship.name);
      label.setPosition(ship.x, ship.y - 48);
      label.setVisible(true);

      const isLocal = ship.sessionId === localSessionId;
      const tankSpec = PVP_TANK_SPECS[ship.activeTankId] ?? PVP_TANK_SPECS.STANDARD;
      const hullFill = isLocal ? 0x0891b2 : 0xe11d48;
      const hullStroke = isLocal ? tankSpec.accentHex : 0xfda4af;

      // Escudo energético activo (capa protectora)
      if (ship.shield > 0) {
        const shieldAlpha = 0.22 + (ship.shield / Math.max(1, ship.maxShield)) * 0.45;
        g.lineStyle(2, 0x38bdf8, shieldAlpha);
        g.strokeCircle(ship.x, ship.y, PVP_PLAYER_RADIUS + 6);
      }

      // Escudo de invulnerabilidad breve al reanudar ronda o en zona segura
      if (ship.spawnShieldRemainingMs > 0 || ship.inSafeZone) {
        g.lineStyle(2.5, ship.inSafeZone ? 0x34d399 : 0xfef08a, 0.8);
        g.strokeCircle(ship.x, ship.y, PVP_PLAYER_RADIUS + 11);
      }

      // Haz láser cuerpo a cuerpo / arco de parry activo sobre la nave
      if (ship.laserActiveRemainingMs > 0) {
        const isParryActive = ship.parryWindowRemainingMs > 0;
        const reach = PVP_LASER_PARRY_CONFIG.baseReachPx;
        const halfArc = PVP_LASER_PARRY_CONFIG.baseArcHalfAngleRad;
        const arcColor = isParryActive ? 0xfef08a : isLocal ? 0x22d3ee : 0xf43f5e;
        g.fillStyle(arcColor, isParryActive ? 0.24 : 0.16);
        g.slice(
          ship.x,
          ship.y,
          reach,
          ship.laserAimAngle - halfArc,
          ship.laserAimAngle + halfArc,
          false
        );
        g.fillPath();
        g.lineStyle(3.5, arcColor, 0.95);
        g.beginPath();
        g.arc(
          ship.x,
          ship.y,
          reach,
          ship.laserAimAngle - halfArc,
          ship.laserAimAngle + halfArc,
          false
        );
        g.strokePath();
      }

      // Cañón direccional
      const barrelLen = 30;
      const barrelW = ship.activeTankId === 'VANGUARD' ? 10 : 8;
      const cosA = Math.cos(ship.aimAngle);
      const sinA = Math.sin(ship.aimAngle);
      const perpX = -sinA * (barrelW / 2);
      const perpY = cosA * (barrelW / 2);
      const tipX = ship.x + cosA * barrelLen;
      const tipY = ship.y + sinA * barrelLen;

      const barrelPts: Phaser.Math.Vector2[] = [
        new Phaser.Math.Vector2(ship.x + perpX, ship.y + perpY),
        new Phaser.Math.Vector2(tipX + perpX, tipY + perpY),
        new Phaser.Math.Vector2(tipX - perpX, tipY - perpY),
        new Phaser.Math.Vector2(ship.x - perpX, ship.y - perpY),
      ];
      g.fillStyle(0x0f172a, 1);
      g.fillPoints(barrelPts, true);
      g.lineStyle(2, hullStroke, 0.9);
      g.strokePoints(barrelPts, true);

      // Chasis geométrico según tipo de tanque comprado
      const sides =
        ship.activeTankId === 'VANGUARD'
          ? 8
          : ship.activeTankId === 'STRIKER'
            ? 5
            : 6;
      const hullPts: Phaser.Math.Vector2[] = [];
      for (let i = 0; i < sides; i += 1) {
        const a = ship.hullRotation + (i * Math.PI * 2) / sides;
        hullPts.push(
          new Phaser.Math.Vector2(
            ship.x + Math.cos(a) * PVP_PLAYER_RADIUS,
            ship.y + Math.sin(a) * PVP_PLAYER_RADIUS
          )
        );
      }
      g.fillStyle(hullFill, 0.95);
      g.fillPoints(hullPts, true);
      g.lineStyle(2.5, hullStroke, 1);
      g.strokePoints(hullPts, true);

      // Núcleo de cabina
      g.fillStyle(0xffffff, 0.88);
      g.fillCircle(ship.x, ship.y, 7);

      // Barras flotantes de salud y escudo
      const barW = 54;
      const barH = 5;
      const barX = ship.x - barW / 2;
      const barY = ship.y + 30;
      const hpRatio = Math.max(0, Math.min(1, ship.hp / Math.max(1, ship.maxHp)));
      g.fillStyle(0x020617, 0.85);
      g.fillRect(barX - 1, barY - 1, barW + 2, barH + 2);
      g.fillStyle(isLocal ? 0x22d3ee : 0xf43f5e, 1);
      g.fillRect(barX, barY, barW * hpRatio, barH);

      if (ship.maxShield > 0) {
        const shRatio = Math.max(
          0,
          Math.min(1, ship.shield / Math.max(1, ship.maxShield))
        );
        const shY = barY + barH + 2;
        g.fillStyle(0x020617, 0.85);
        g.fillRect(barX - 1, shY - 1, barW + 2, 4);
        g.fillStyle(0x60a5fa, 1);
        g.fillRect(barX, shY, barW * shRatio, 3);
      }
    });
  }

  private pushBurst(burst: BurstEffect): void {
    if (this.bursts.length >= MAX_BURSTS) {
      this.bursts.shift();
    }
    this.bursts.push(burst);
  }

  private spawnShards(
    x: number,
    y: number,
    count: number,
    color: number,
    minSpeed: number,
    maxSpeed: number,
    durationMs: number
  ): void {
    for (let i = 0; i < count; i += 1) {
      if (this.shards.length >= MAX_SHARDS) {
        this.shards.shift();
      }
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const speed = minSpeed + Math.random() * (maxSpeed - minSpeed);
      this.shards.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: 3 + Math.random() * 4,
        color,
        ageMs: 0,
        durationMs: durationMs * (0.7 + Math.random() * 0.5),
      });
    }
  }

  private handleCombatEvent(evt: PvpCombatEventPayload): void {
    switch (evt.kind) {
      case 'SHOT': {
        const ammoColor = evt.ammoType
          ? PVP_AMMO_CONFIGS[evt.ammoType].colorHex
          : 0x67e8f9;
        this.pushBurst({
          x: evt.x,
          y: evt.y,
          radius: 4,
          maxRadius: 16,
          color: ammoColor,
          lineWidth: 2.5,
          alpha: 0.75,
          ageMs: 0,
          durationMs: 130,
        });
        this.playTone(
          evt.ammoType === 'AREA' ? 320 : evt.ammoType === 'STICKY' ? 440 : 560,
          180,
          0.06,
          0.045
        );
        break;
      }
      case 'BLOCK_HIT':
        this.pushBurst({
          x: evt.x,
          y: evt.y,
          radius: 5,
          maxRadius: 22,
          color: 0x94a3b8,
          lineWidth: 2.5,
          alpha: 0.8,
          ageMs: 0,
          durationMs: 180,
        });
        this.spawnShards(evt.x, evt.y, 4, 0x94a3b8, 60, 140, 220);
        this.playTone(260, 140, 0.05, 0.04);
        break;
      case 'BOUNCE':
        this.pushBurst({
          x: evt.x,
          y: evt.y,
          radius: 5,
          maxRadius: 28,
          color: 0x34d399,
          lineWidth: 3,
          alpha: 0.95,
          ageMs: 0,
          durationMs: 210,
        });
        this.spawnShards(evt.x, evt.y, 6, 0x34d399, 90, 200, 240);
        this.playTone(680, 1020, 0.07, 0.055);
        break;
      case 'LASER_SWING':
        if (this.laserSlashes.length >= MAX_SLASHES) {
          this.laserSlashes.shift();
        }
        this.laserSlashes.push({
          x: evt.x,
          y: evt.y,
          angle: evt.angle ?? 0,
          reach: evt.reach ?? PVP_LASER_PARRY_CONFIG.baseReachPx,
          color: 0x38bdf8,
          ageMs: 0,
          durationMs: 210,
        });
        this.playTone(720, 280, 0.11, 0.06);
        break;
      case 'LASER_HIT':
        this.pushBurst({
          x: evt.x,
          y: evt.y,
          radius: 10,
          maxRadius: 46,
          color: 0x22d3ee,
          lineWidth: 4,
          alpha: 1,
          ageMs: 0,
          durationMs: 240,
        });
        this.spawnShards(evt.x, evt.y, 10, 0x67e8f9, 120, 260, 300);
        this.cameras.main.shake(90, 0.004);
        this.playTone(460, 150, 0.12, 0.085);
        break;
      case 'PARRY_DEFLECT':
        // Destello espectacular de parry exitoso
        this.pushBurst({
          x: evt.x,
          y: evt.y,
          radius: 8,
          maxRadius: 68,
          color: 0xfef08a,
          lineWidth: 5,
          alpha: 1,
          ageMs: 0,
          durationMs: 320,
        });
        this.pushBurst({
          x: evt.x,
          y: evt.y,
          radius: 6,
          maxRadius: 44,
          color: 0x22d3ee,
          lineWidth: 3,
          alpha: 0.95,
          ageMs: 0,
          durationMs: 240,
          filled: true,
        });
        this.spawnShards(evt.x, evt.y, 14, 0xfef08a, 140, 340, 360);
        this.cameras.main.shake(100, 0.0045);
        this.playTone(880, 1480, 0.16, 0.09);
        break;
      case 'EXPLOSION': {
        const blastR = evt.radius ?? PVP_AMMO_CONFIGS.AREA.explosionRadius;
        this.pushBurst({
          x: evt.x,
          y: evt.y,
          radius: 12,
          maxRadius: blastR,
          color: 0xf97316,
          lineWidth: 4,
          alpha: 0.95,
          ageMs: 0,
          durationMs: 340,
          filled: true,
        });
        this.pushBurst({
          x: evt.x,
          y: evt.y,
          radius: 18,
          maxRadius: blastR,
          color: 0xfef08a,
          lineWidth: 3,
          alpha: 1,
          ageMs: 0,
          durationMs: 280,
        });
        this.spawnShards(evt.x, evt.y, 14, 0xfb923c, 100, 290, 360);
        this.cameras.main.shake(110, 0.0045);
        this.playTone(170, 52, 0.22, 0.095);
        break;
      }
      case 'STICKY_ATTACH':
        this.pushBurst({
          x: evt.x,
          y: evt.y,
          radius: 6,
          maxRadius: 28,
          color: 0xe879f9,
          lineWidth: 3,
          alpha: 0.95,
          ageMs: 0,
          durationMs: 220,
        });
        this.playTone(760, 1080, 0.08, 0.06);
        break;
      case 'STICKY_DETONATE': {
        const blastR = evt.radius ?? PVP_AMMO_CONFIGS.STICKY.stickySplashRadius;
        this.pushBurst({
          x: evt.x,
          y: evt.y,
          radius: 10,
          maxRadius: blastR,
          color: 0xc026d3,
          lineWidth: 4.5,
          alpha: 1,
          ageMs: 0,
          durationMs: 360,
          filled: true,
        });
        this.pushBurst({
          x: evt.x,
          y: evt.y,
          radius: 14,
          maxRadius: blastR * 1.05,
          color: 0xffffff,
          lineWidth: 3,
          alpha: 0.95,
          ageMs: 0,
          durationMs: 280,
        });
        this.spawnShards(evt.x, evt.y, 16, 0xe879f9, 130, 340, 420);
        this.cameras.main.shake(140, 0.006);
        this.playTone(210, 48, 0.26, 0.11);
        break;
      }
      case 'HIT':
        this.pushBurst({
          x: evt.x,
          y: evt.y,
          radius: 6,
          maxRadius: 30,
          color: (evt.shieldAbsorbed ?? 0) > 0 ? 0x38bdf8 : 0xf59e0b,
          lineWidth: 3,
          alpha: 0.9,
          ageMs: 0,
          durationMs: 210,
        });
        this.spawnShards(
          evt.x,
          evt.y,
          5,
          (evt.shieldAbsorbed ?? 0) > 0 ? 0x38bdf8 : 0xf59e0b,
          70,
          170,
          220
        );
        this.playTone(340, 170, 0.08, 0.065);
        break;
      case 'KILL':
        // Explosión espectacular del vehículo eliminado con fragmentos de energía
        this.pushBurst({
          x: evt.x,
          y: evt.y,
          radius: 12,
          maxRadius: 115,
          color: 0xf43f5e,
          lineWidth: 5,
          alpha: 1,
          ageMs: 0,
          durationMs: 520,
          filled: true,
        });
        this.pushBurst({
          x: evt.x,
          y: evt.y,
          radius: 16,
          maxRadius: 88,
          color: 0xfef08a,
          lineWidth: 3.5,
          alpha: 1,
          ageMs: 0,
          durationMs: 380,
        });
        this.spawnShards(evt.x, evt.y, 20, 0xf43f5e, 140, 390, 580);
        this.spawnShards(evt.x, evt.y, 10, 0xfef08a, 90, 260, 460);
        this.cameras.main.shake(220, 0.009);
        this.playTone(180, 42, 0.34, 0.13);
        break;
      case 'DASH':
        this.pushBurst({
          x: evt.x,
          y: evt.y,
          radius: 12,
          maxRadius: 46,
          color: 0x34d399,
          lineWidth: 3,
          alpha: 0.85,
          ageMs: 0,
          durationMs: 240,
        });
        this.playTone(420, 680, 0.1, 0.055);
        break;
      case 'ROUND_RESUME':
      case 'RESPAWN':
        this.pushBurst({
          x: evt.x,
          y: evt.y,
          radius: 10,
          maxRadius: 64,
          color: 0x22d3ee,
          lineWidth: 3.5,
          alpha: 0.95,
          ageMs: 0,
          durationMs: 340,
        });
        this.spawnShards(evt.x, evt.y, 8, 0x67e8f9, 70, 180, 320);
        this.playTone(360, 740, 0.14, 0.06);
        break;
      case 'TEN_KILL_VICTORY':
        this.pushBurst({
          x: evt.x,
          y: evt.y,
          radius: 18,
          maxRadius: 185,
          color: 0xfbbf24,
          lineWidth: 6,
          alpha: 1,
          ageMs: 0,
          durationMs: 700,
        });
        this.pushBurst({
          x: evt.x,
          y: evt.y,
          radius: 10,
          maxRadius: 135,
          color: 0x22d3ee,
          lineWidth: 4,
          alpha: 1,
          ageMs: 0,
          durationMs: 560,
        });
        this.spawnShards(evt.x, evt.y, 26, 0xfbbf24, 160, 440, 720);
        this.cameras.main.shake(260, 0.01);
        this.playTone(523, 1046, 0.36, 0.11);
        break;
      default:
        break;
    }
  }

  private updateAndRenderVfx(deltaMs: number): void {
    const g = this.vfxGraphics;
    g.clear();
    const dtSec = deltaMs / 1000;

    // 1. Ondas expansivas y destellos
    for (let i = this.bursts.length - 1; i >= 0; i -= 1) {
      const b = this.bursts[i];
      b.ageMs += deltaMs;
      if (b.ageMs >= b.durationMs) {
        this.bursts.splice(i, 1);
        continue;
      }
      const progress = b.ageMs / b.durationMs;
      const r = Phaser.Math.Linear(b.radius, b.maxRadius, progress);
      const a = b.alpha * (1 - progress);
      if (b.filled) {
        g.fillStyle(b.color, a * 0.28);
        g.fillCircle(b.x, b.y, r);
      }
      g.lineStyle(b.lineWidth, b.color, a);
      g.strokeCircle(b.x, b.y, r);
    }

    // 2. Arcos de barrido láser
    for (let i = this.laserSlashes.length - 1; i >= 0; i -= 1) {
      const s = this.laserSlashes[i];
      s.ageMs += deltaMs;
      if (s.ageMs >= s.durationMs) {
        this.laserSlashes.splice(i, 1);
        continue;
      }
      const progress = s.ageMs / s.durationMs;
      const a = 1 - progress;
      const halfArc = PVP_LASER_PARRY_CONFIG.baseArcHalfAngleRad;
      g.lineStyle(4 * a + 1, s.color, a * 0.9);
      g.beginPath();
      g.arc(
        s.x,
        s.y,
        s.reach * (0.85 + 0.15 * progress),
        s.angle - halfArc,
        s.angle + halfArc,
        false
      );
      g.strokePath();
    }

    // 3. Fragmentos de energía
    for (let i = this.shards.length - 1; i >= 0; i -= 1) {
      const p = this.shards[i];
      p.ageMs += deltaMs;
      if (p.ageMs >= p.durationMs) {
        this.shards.splice(i, 1);
        continue;
      }
      p.x += p.vx * dtSec;
      p.y += p.vy * dtSec;
      p.vx *= 0.94;
      p.vy *= 0.94;
      const a = 1 - p.ageMs / p.durationMs;
      const sz = Math.max(1.5, p.size * a);
      g.fillStyle(p.color, a);
      g.fillRect(p.x - sz / 2, p.y - sz / 2, sz, sz);
    }
  }

  private playTone(
    startFreq: number,
    endFreq: number,
    durationSec: number,
    volume: number
  ): void {
    if (this.audioMuted || typeof window === 'undefined') return;
    try {
      const AudioCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtor) return;
      if (!this.audioCtx) {
        this.audioCtx = new AudioCtor();
      }
      if (this.audioCtx.state === 'suspended') {
        void this.audioCtx.resume();
      }
      const now = this.audioCtx.currentTime;
      const osc = this.audioCtx.createOscillator();
      const gain = this.audioCtx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(startFreq, now);
      osc.frequency.exponentialRampToValueAtTime(
        Math.max(40, endFreq),
        now + durationSec
      );
      gain.gain.setValueAtTime(volume, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + durationSec);
      osc.connect(gain);
      gain.connect(this.audioCtx.destination);
      osc.start(now);
      osc.stop(now + durationSec);
    } catch {
      // Ignorar si Web Audio no está disponible
    }
  }
}
