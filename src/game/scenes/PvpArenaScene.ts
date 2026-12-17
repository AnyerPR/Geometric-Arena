import Phaser from 'phaser';
import {
  PVP_AIM_TURN_LERP,
  PVP_ARENA_COVER_BLOCKS,
  PVP_ARENA_HEIGHT,
  PVP_ARENA_WIDTH,
  PVP_MOVEMENT_STATS,
  PVP_PLAYER_RADIUS,
  type PvpCombatEventPayload,
} from '../../../shared/config/PvpConfig';
import { clampCircleWithinRect } from '../../../shared/math/GeometryMath';
import {
  lerpAngleRad,
  stepTankMovement,
} from '../../../shared/math/PlayerPhysicsMath';
import { resolveEntityAgainstSpaceBlocks } from '../../../shared/math/SolidBlockPhysics';
import { PVP_LOCAL_HUMAN_SESSION_ID } from '../../../shared/config/PvpCpuConfig';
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
  alive: boolean;
  spawnShieldRemainingMs: number;
}

interface BurstEffect {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  color: number;
  alpha: number;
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
  alive?: boolean;
  spawnShieldRemainingMs?: number;
}

interface RawServerProjectile {
  id?: string;
  x?: number;
  y?: number;
  radius?: number;
  slotIndex?: number;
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

/**
 * Escena Phaser dedicada exclusivamente al modo ONLINE PVP 1 vs 1.
 * Renderiza la arena geométrica simétrica, las coberturas sólidas, ambas naves,
 * proyectiles, efectos de impacto y controles responsivos de teclado/ratón.
 * Completamente independiente de `ArenaScene` (Supervivencia) y `OnlineArenaScene` (Aegis-Hex).
 */
export class PvpArenaScene extends Phaser.Scene {
  private bgGraphics!: Phaser.GameObjects.Graphics;
  private entityGraphics!: Phaser.GameObjects.Graphics;
  private vfxGraphics!: Phaser.GameObjects.Graphics;

  private readonly renderShips = new Map<string, RenderShipState>();
  private readonly shipLabels = new Map<string, Phaser.GameObjects.Text>();
  private readonly bursts: BurstEffect[] = [];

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
  } = {};

  private readonly runtimeMode: PvpSceneRuntimeMode;
  private inputSeq = 0;
  private inputSendAccumulatorMs = 0;
  private lastAimAngle = 0;
  private pointerDown = false;
  private unsubscribeCombatEvents: (() => void) | null = null;
  private audioMuted = false;
  private audioCtx: AudioContext | null = null;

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
    this.entityGraphics = this.add.graphics().setDepth(10);
    this.vfxGraphics = this.add.graphics().setDepth(20);

    this.drawStaticArenaBackdrop();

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
      };

      this.keys.space?.on('down', () => {
        if (this.isTextInputFocused()) return;
        this.dispatchDash();
      });
      this.keys.shift?.on('down', () => {
        if (this.isTextInputFocused()) return;
        this.dispatchDash();
      });
    }

    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      if (pointer.leftButtonDown()) {
        this.pointerDown = true;
      }
    });
    this.input.on('pointerup', () => {
      this.pointerDown = false;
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
  }

  private isTextInputFocused(): boolean {
    if (typeof document === 'undefined') return false;
    const tag = document.activeElement?.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  }

  private drawStaticArenaBackdrop(): void {
    const g = this.bgGraphics;
    g.clear();

    // Fondo de arena
    g.fillStyle(0x040d13, 1);
    g.fillRect(0, 0, PVP_ARENA_WIDTH, PVP_ARENA_HEIGHT);

    // Rejilla táctica sutil
    g.lineStyle(1, 0x103344, 0.45);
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
    g.lineStyle(4, 0x22d3ee, 0.7);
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

    // Sombra exterior suave
    g.fillStyle(strokeHex, 0.1);
    g.fillCircle(cx, cy, radius + 8);

    // Cuerpo sólido del obstáculo
    g.fillStyle(fillHex, 0.92);
    g.fillPoints(pts, true);
    g.lineStyle(3, strokeHex, 0.95);
    g.strokePoints(pts, true);

    // Núcleo interior decorativo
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

  private dispatchDash(): void {
    if (this.runtimeMode === 'CPU_TRAINING') {
      localPvpTrainingService.sendDash();
    } else {
      pvpClientService.sendDash();
    }
  }

  public update(_time: number, deltaMs: number): void {
    const safeDelta = Math.min(deltaMs, 60);
    const moveInput = this.readMoveInput();

    if (this.runtimeMode === 'CPU_TRAINING') {
      this.updateLocalCpuTrainingFrame(safeDelta, moveInput);
      return;
    }

    const room = pvpClientService.getActiveRoom();
    const rawState = (room?.state ?? null) as RawServerState | null;
    const localSessionId = room?.sessionId ?? '';

    // Sincronizar y predecir naves desde el estado autoritativo del servidor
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
            alive,
            spawnShieldRemainingMs: Number(srv.spawnShieldRemainingMs ?? 0),
          };
          this.renderShips.set(sessionId, local);
        } else {
          local.slotIndex = Number(srv.slotIndex ?? local.slotIndex);
          local.name = srv.name || local.name;
          local.hp = Number(srv.hp ?? local.hp);
          local.maxHp = Number(srv.maxHp ?? local.maxHp);
          local.alive = alive;
          local.spawnShieldRemainingMs = Number(srv.spawnShieldRemainingMs ?? 0);

          if (sessionId === localSessionId && rawState.phase === 'IN_GAME' && alive) {
            // Predicción local suave + reconciliación contra estado autoritativo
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
              const pull = Math.min(1, safeDelta * 0.014);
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
            // Interpolación fluida para el rival (o fuera de IN_GAME)
            const dist = Math.hypot(srvX - local.x, srvY - local.y);
            if (dist > 180 || !alive) {
              local.x = srvX;
              local.y = srvY;
            } else {
              const lerpAlpha = Math.min(1, safeDelta * 0.02);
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

    // Limpiar naves desconectadas
    this.renderShips.forEach((_ship, sid) => {
      if (!seenSessionIds.has(sid)) {
        this.renderShips.delete(sid);
        this.shipLabels.get(sid)?.destroy();
        this.shipLabels.delete(sid);
      }
    });

    // Seguimiento de cámara sobre la nave local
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

    // Enviar inputs a ~30 Hz durante IN_GAME
    if (rawState?.phase === 'IN_GAME' && localShip) {
      this.inputSendAccumulatorMs += safeDelta;
      if (this.inputSendAccumulatorMs >= 33) {
        this.inputSendAccumulatorMs = 0;
        this.inputSeq += 1;
        pvpClientService.sendInput({
          seq: this.inputSeq,
          moveX: moveInput.moveX,
          moveY: moveInput.moveY,
          aimAngle: this.lastAimAngle,
          firing: this.pointerDown,
        });
      }
    }

    this.renderEntities(rawState, localSessionId);
    this.updateAndRenderBursts(safeDelta);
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

    if (preState?.phase === 'IN_GAME') {
      this.inputSeq += 1;
      localPvpTrainingService.sendInput({
        seq: this.inputSeq,
        moveX: moveInput.moveX,
        moveY: moveInput.moveY,
        aimAngle: this.lastAimAngle,
        firing: this.pointerDown,
      });
    }

    // Avanzar la simulación local determinista a paso fijo (cero red / cero Render)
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
            alive: ship.alive,
            spawnShieldRemainingMs: ship.spawnShieldRemainingMs,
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
          renderShip.alive = ship.alive;
          renderShip.spawnShieldRemainingMs = ship.spawnShieldRemainingMs;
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

    this.renderEntities(rawState, localSessionId);
    this.updateAndRenderBursts(safeDelta);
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

    // 1. Proyectiles
    rawState?.projectiles?.forEach?.((proj) => {
      const px = Number(proj.x ?? 0);
      const py = Number(proj.y ?? 0);
      const radius = Number(proj.radius ?? 7);
      const isSlot0 = Number(proj.slotIndex ?? 0) === 0;
      const coreColor = isSlot0 ? 0x67e8f9 : 0xfda4af;
      const glowColor = isSlot0 ? 0x06b6d4 : 0xf43f5e;

      g.fillStyle(glowColor, 0.32);
      g.fillCircle(px, py, radius + 5);
      g.fillStyle(coreColor, 1);
      g.fillCircle(px, py, radius);
    });

    // 2. Naves (local y rival)
    this.renderShips.forEach((ship) => {
      let label = this.shipLabels.get(ship.sessionId);
      if (!label) {
        label = this.add
          .text(ship.x, ship.y - 44, ship.name, {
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
      label.setPosition(ship.x, ship.y - 44);
      label.setVisible(true);

      const isLocal = ship.sessionId === localSessionId;
      const hullFill = isLocal ? 0x0891b2 : 0xe11d48;
      const hullStroke = isLocal ? 0x67e8f9 : 0xfda4af;

      // Escudo de reaparición
      if (ship.spawnShieldRemainingMs > 0) {
        g.lineStyle(2.5, 0xfef08a, 0.75);
        g.strokeCircle(ship.x, ship.y, PVP_PLAYER_RADIUS + 10);
      }

      // Cañón direccional
      const barrelLen = 30;
      const barrelW = 8;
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

      // Chasis hexagonal
      const hexPts: Phaser.Math.Vector2[] = [];
      for (let i = 0; i < 6; i += 1) {
        const a = ship.hullRotation + (i * Math.PI * 2) / 6;
        hexPts.push(
          new Phaser.Math.Vector2(
            ship.x + Math.cos(a) * PVP_PLAYER_RADIUS,
            ship.y + Math.sin(a) * PVP_PLAYER_RADIUS
          )
        );
      }
      g.fillStyle(hullFill, 0.95);
      g.fillPoints(hexPts, true);
      g.lineStyle(2.5, hullStroke, 1);
      g.strokePoints(hexPts, true);

      // Núcleo de cabina
      g.fillStyle(0xffffff, 0.88);
      g.fillCircle(ship.x, ship.y, 7);

      // Barra de salud flotante
      const barW = 52;
      const barH = 6;
      const barX = ship.x - barW / 2;
      const barY = ship.y + 30;
      const hpRatio = Math.max(0, Math.min(1, ship.hp / Math.max(1, ship.maxHp)));
      g.fillStyle(0x020617, 0.85);
      g.fillRect(barX - 1, barY - 1, barW + 2, barH + 2);
      g.fillStyle(isLocal ? 0x22d3ee : 0xf43f5e, 1);
      g.fillRect(barX, barY, barW * hpRatio, barH);
    });
  }

  private handleCombatEvent(evt: PvpCombatEventPayload): void {
    switch (evt.kind) {
      case 'SHOT':
        this.bursts.push({
          x: evt.x,
          y: evt.y,
          radius: 4,
          maxRadius: 16,
          color: 0x67e8f9,
          alpha: 0.75,
          ageMs: 0,
          durationMs: 140,
        });
        this.playTone(540, 220, 0.06, 0.05);
        break;
      case 'BLOCK_HIT':
        this.bursts.push({
          x: evt.x,
          y: evt.y,
          radius: 5,
          maxRadius: 22,
          color: 0x94a3b8,
          alpha: 0.8,
          ageMs: 0,
          durationMs: 190,
        });
        this.playTone(260, 140, 0.05, 0.04);
        break;
      case 'HIT':
        this.bursts.push({
          x: evt.x,
          y: evt.y,
          radius: 6,
          maxRadius: 30,
          color: 0xf59e0b,
          alpha: 0.9,
          ageMs: 0,
          durationMs: 220,
        });
        this.playTone(340, 170, 0.08, 0.07);
        break;
      case 'KILL':
        this.bursts.push({
          x: evt.x,
          y: evt.y,
          radius: 10,
          maxRadius: 78,
          color: 0xf43f5e,
          alpha: 1,
          ageMs: 0,
          durationMs: 420,
        });
        this.cameras.main.shake(150, 0.006);
        this.playTone(180, 55, 0.24, 0.12);
        break;
      case 'DASH':
        this.bursts.push({
          x: evt.x,
          y: evt.y,
          radius: 12,
          maxRadius: 44,
          color: 0x34d399,
          alpha: 0.85,
          ageMs: 0,
          durationMs: 260,
        });
        this.playTone(420, 680, 0.1, 0.06);
        break;
      case 'RESPAWN':
        this.bursts.push({
          x: evt.x,
          y: evt.y,
          radius: 10,
          maxRadius: 56,
          color: 0xfef08a,
          alpha: 0.9,
          ageMs: 0,
          durationMs: 320,
        });
        break;
    }
  }

  private updateAndRenderBursts(deltaMs: number): void {
    const g = this.vfxGraphics;
    g.clear();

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
      g.lineStyle(3, b.color, a);
      g.strokeCircle(b.x, b.y, r);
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
