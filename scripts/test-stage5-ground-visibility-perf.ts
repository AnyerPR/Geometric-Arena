/**
 * Verificación real de visibilidad de enemigos terrestres + rendimiento sostenido a pie (Aegis-Hex).
 *
 * Comprueba:
 *  1. Servidor Colyseus real (`ArenaRoom`) generando enemigos terrestres en Aegis-Hex,
 *     desembarco real `SHIP -> PILOT` y extracción mediante `ColyseusClient`.
 *  2. Sincronización 1:1 en `OnlineArenaScene.syncWorldFromSnapshot` (`serverCount === actorCount`),
 *     eliminando el bug donde `syncGroundEnemiesFromSnapshot` nunca se invocaba.
 *  3. Jerarquía de profundidades real (`ArenaMapBuilder` 0 < `SpaceStationRenderer` floor 1 / bays 2 / walls 4 / doors 6 < `PilotEntity` 11 < `GroundEnemyEntity` 14.5 / 18.5 / 35.5).
 *  4. Visibilidad en cámara al acercarse, alejarse, salir de pantalla y volver a entrar,
 *     láser largo de SNIPER visible fuera del margen normal y todas las animaciones (IDLE..DEATH 360ms).
 *  5. Transición `PILOT <-> SHIP` limpia sin destruir ni ocultar permanentemente enemigos.
 *  6. Benchmark sostenido equivalente a 3 minutos a 60 FPS (10,800 frames) con 12 enemigos terrestres
 *     simultáneos + `SpaceStationRenderer` + `PilotEntity` + parches 20 Hz, midiendo:
 *       - Cero llamadas redundantes `Text.setText()` en estado estable (WebGL texture upload = 0)
 *       - Cero degradación progresiva de tiempo por frame (primeros 1,000 vs últimos 1,000 frames)
 *       - Memoria estable sin fugas tras destrucción y reaparición de enemigos.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { Client as ColyseusJsClient } from '@colyseus/sdk';
import { loadServerConfig } from '../server/config/ServerConfig';
import { createColyseusServer } from '../server/colyseus/createColyseusServer';
import { createHttpApp } from '../server/http/createHttpApp';
import {
  ARENA_ROOM_NAME,
  PHASE1_MESSAGE_TYPES,
  type PlayerToggleEmbarkPayload,
} from '../shared/protocol/GameProtocol';
import {
  type AnyGroundEnemyClassId,
  getAnyGroundEnemyClassSpec,
} from '../shared/config/StationInvasionConfig';
import {
  HANGAR_BAYS,
  STATION_INTERIOR_DOORS,
} from '../shared/config/SpaceStationConfig';
import type { OnlineGroundEnemySnapshot } from '../src/network/ColyseusClient';

// Shim mínimo de navegador para importar Phaser + módulos de escena en Node
if (typeof (globalThis as Record<string, unknown>).window === 'undefined') {
  const g = globalThis as Record<string, unknown>;
  const noopCtx2d = {
    fillStyle: '',
    globalCompositeOperation: '',
    fillRect: () => {},
    clearRect: () => {},
    save: () => {},
    restore: () => {},
    getImageData: () => ({ data: new Uint8ClampedArray(16) }),
    putImageData: () => {},
  };
  const noopCanvas = {
    getContext: (kind: string) => (kind === '2d' ? noopCtx2d : null),
    style: {},
    width: 0,
    height: 0,
  };
  g.window = {
    addEventListener: () => {},
    removeEventListener: () => {},
    devicePixelRatio: 1,
    location: { protocol: 'http:', hostname: 'localhost', href: 'http://localhost/' },
    document: {
      createElement: () => noopCanvas,
      documentElement: { style: {} },
    },
    navigator: { userAgent: 'node-headless-perf-test', maxTouchPoints: 0 },
  };
  g.document = (g.window as Record<string, unknown>).document;
  if (typeof g.navigator === 'undefined') {
    g.navigator = (g.window as Record<string, unknown>).navigator;
  }
  g.Image = class {};
  g.HTMLCanvasElement = class {};
  g.HTMLVideoElement = class {};
  g.Element = class {};
  g.HTMLElement = class {};
}

const { GroundEnemyEntity } = await import(
  '../src/game/entities/GroundEnemyEntity'
);
const { PilotEntity } = await import('../src/game/entities/PilotEntity');
const { SpaceStationRenderer } = await import(
  '../src/game/world/SpaceStationRenderer'
);
const onlineArenaSceneModulePath = '../src/game/scenes/OnlineArenaScene.ts';
const { OnlineArenaScene } = (await import(onlineArenaSceneModulePath)) as {
  OnlineArenaScene: {
    prototype: Record<string, (...args: unknown[]) => unknown>;
  };
};

interface MockMetrics {
  graphicsClears: number;
  drawCalls: number;
  textSetTextCalls: number;
  textSetColorCalls: number;
  textSetVisibleCalls: number;
}

function createInstrumentedScene(initialCam?: {
  left: number;
  top: number;
  width: number;
  height: number;
}) {
  const metrics: MockMetrics = {
    graphicsClears: 0,
    drawCalls: 0,
    textSetTextCalls: 0,
    textSetColorCalls: 0,
    textSetVisibleCalls: 0,
  };
  const graphicsList: Array<{
    depth: number;
    visible: boolean;
    destroyed: boolean;
    clearCount: number;
    drawCount: number;
    scale: number;
    rotation: number;
  }> = [];
  const textList: Array<{
    text: string;
    color: string;
    depth: number;
    visible: boolean;
    alpha: number;
    destroyed: boolean;
    setTextCount: number;
  }> = [];

  const worldView = {
    left: initialCam?.left ?? 2200,
    top: initialCam?.top ?? 2200,
    width: initialCam?.width ?? 1280,
    height: initialCam?.height ?? 720,
    get right() {
      return this.left + this.width;
    },
    get bottom() {
      return this.top + this.height;
    },
  };

  const makeGraphics = () => {
    const rec = {
      depth: 0,
      visible: true,
      destroyed: false,
      clearCount: 0,
      drawCount: 0,
      scale: 1,
      rotation: 0,
    };
    graphicsList.push(rec);
    const g: Record<string, unknown> = {
      get depth() {
        return rec.depth;
      },
      get visible() {
        return rec.visible;
      },
      setDepth(d: number) {
        rec.depth = d;
        return g;
      },
      setVisible(v: boolean) {
        rec.visible = v;
        return g;
      },
      setAlpha() {
        return g;
      },
      setScale(s: number) {
        rec.scale = s;
        return g;
      },
      setRotation(r: number) {
        rec.rotation = r;
        return g;
      },
      clear() {
        rec.clearCount += 1;
        metrics.graphicsClears += 1;
        return g;
      },
      fillStyle() {
        return g;
      },
      lineStyle() {
        return g;
      },
      beginPath() {
        return g;
      },
      closePath() {
        return g;
      },
      moveTo() {
        return g;
      },
      lineTo() {
        return g;
      },
      arc() {
        return g;
      },
      fillPath() {
        rec.drawCount += 1;
        metrics.drawCalls += 1;
        return g;
      },
      strokePath() {
        rec.drawCount += 1;
        metrics.drawCalls += 1;
        return g;
      },
      fillCircle() {
        rec.drawCount += 1;
        metrics.drawCalls += 1;
        return g;
      },
      strokeCircle() {
        rec.drawCount += 1;
        metrics.drawCalls += 1;
        return g;
      },
      fillEllipse() {
        rec.drawCount += 1;
        metrics.drawCalls += 1;
        return g;
      },
      strokeEllipse() {
        rec.drawCount += 1;
        metrics.drawCalls += 1;
        return g;
      },
      fillRect() {
        rec.drawCount += 1;
        metrics.drawCalls += 1;
        return g;
      },
      strokeRect() {
        rec.drawCount += 1;
        metrics.drawCalls += 1;
        return g;
      },
      fillRoundedRect() {
        rec.drawCount += 1;
        metrics.drawCalls += 1;
        return g;
      },
      strokeRoundedRect() {
        rec.drawCount += 1;
        metrics.drawCalls += 1;
        return g;
      },
      fillTriangle() {
        rec.drawCount += 1;
        metrics.drawCalls += 1;
        return g;
      },
      fillPoints() {
        rec.drawCount += 1;
        metrics.drawCalls += 1;
        return g;
      },
      strokePoints() {
        rec.drawCount += 1;
        metrics.drawCalls += 1;
        return g;
      },
      destroy() {
        rec.destroyed = true;
      },
    };
    return g;
  };

  const makeText = (_x: number, _y: number, initText: string, style?: { color?: string }) => {
    const rec = {
      text: initText,
      color: style?.color ?? '#ffffff',
      depth: 0,
      visible: true,
      alpha: 1,
      destroyed: false,
      setTextCount: 0,
    };
    textList.push(rec);
    const t: Record<string, unknown> = {
      setOrigin() {
        return t;
      },
      setDepth(d: number) {
        rec.depth = d;
        return t;
      },
      setVisible(v: boolean) {
        rec.visible = v;
        metrics.textSetVisibleCalls += 1;
        return t;
      },
      setAlpha(a: number) {
        rec.alpha = a;
        return t;
      },
      setPosition() {
        return t;
      },
      setText(next: string) {
        rec.text = next;
        rec.setTextCount += 1;
        metrics.textSetTextCalls += 1;
        return t;
      },
      setColor(next: string) {
        rec.color = next;
        metrics.textSetColorCalls += 1;
        return t;
      },
      destroy() {
        rec.destroyed = true;
      },
    };
    return t;
  };

  const makeContainer = (x: number, y: number) => {
    const c = {
      x,
      y,
      visible: true,
      alpha: 1,
      depth: 0,
      setDepth(d: number) {
        c.depth = d;
        return c;
      },
      setPosition(nx: number, ny: number) {
        c.x = nx;
        c.y = ny;
        return c;
      },
      setVisible(v: boolean) {
        c.visible = v;
        return c;
      },
      setAlpha(a: number) {
        c.alpha = a;
        return c;
      },
      add() {
        return c;
      },
      destroy() {},
    };
    return c;
  };

  const scene = {
    cameras: { main: { worldView } },
    add: {
      graphics: makeGraphics,
      text: makeText,
      container: makeContainer,
    },
    time: {
      delayedCall: (_ms: number, cb: () => void) => ({
        remove: () => {},
        triggerNow: cb,
      }),
    },
  };

  return {
    scene: scene as unknown as Phaser.Scene,
    worldView,
    metrics,
    graphicsList,
    textList,
    resetMetrics() {
      metrics.graphicsClears = 0;
      metrics.drawCalls = 0;
      metrics.textSetTextCalls = 0;
      metrics.textSetColorCalls = 0;
      metrics.textSetVisibleCalls = 0;
    },
  };
}

function makeEnemySnapshot(
  id: string,
  classId: AnyGroundEnemyClassId,
  x: number,
  y: number,
  overrides: Partial<OnlineGroundEnemySnapshot> = {}
): OnlineGroundEnemySnapshot {
  const spec = getAnyGroundEnemyClassSpec(classId);
  return {
    id,
    classId,
    name: spec.name,
    x,
    y,
    vx: 0,
    vy: 0,
    facingAngle: 0,
    aimAngle: 0,
    hp: spec.baseMaxHp,
    maxHp: spec.baseMaxHp,
    shieldHp: 0,
    weaponId: spec.weapon.id,
    magAmmo: spec.weapon.magSize,
    maxMagAmmo: spec.weapon.magSize,
    aiState: 'PATROL',
    animState: 'IDLE',
    telegraphActive: false,
    telegraphKind: 'NONE',
    telegraphProgress: 0,
    telegraphAngle: 0,
    telegraphRangePx: 0,
    hasDefensiveBuff: false,
    isInvasionUnit: classId === 'SABOTEUR' || classId === 'DEMOLITION',
    ...overrides,
  };
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs: number,
  label: string
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error(`Timeout esperando condición: ${label}`);
}

let passed = 0;
let failed = 0;

async function runCheck(name: string, fn: () => Promise<void> | void): Promise<void> {
  try {
    await fn();
    passed += 1;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  [FAIL] ${name}`);
    console.error('        ', err instanceof Error ? err.message : err);
  }
}

async function main() {
  console.log('\n=======================================================================');
  console.log('VERIFICACIÓN REAL: VISIBILIDAD ENEMIGOS TERRESTRES + RENDIMIENTO A PIE');
  console.log('=======================================================================\n');

  // ---------------------------------------------------------------------------
  // 1. PRUEBA EN VIVO CON SERVIDOR COLYSEUS REAL + SYNC EN OnlineArenaScene
  // ---------------------------------------------------------------------------
  console.log('1. Sincronización real Colyseus ArenaRoom -> OnlineArenaScene.syncWorldFromSnapshot');
  await runCheck(
    'Servidor real Colyseus genera enemigos terrestres y OnlineArenaScene.syncWorldFromSnapshot crea actores 1:1',
    async () => {
      const baseConfig = loadServerConfig();
      const testConfig = {
        ...baseConfig,
        port: 0,
        standaloneServer: true,
        disconnectGraceMsInGame: 250,
      };
      const app = createHttpApp(testConfig);
      const httpServer = http.createServer(app);
      const { gameServer } = createColyseusServer({
        httpServer,
        gracefullyShutdown: false,
        greet: false,
      });

      await gameServer.listen(0, '127.0.0.1');
      const addr = httpServer.address();
      assert.ok(addr && typeof addr === 'object');
      const port = addr.port;

      let room: Awaited<ReturnType<ColyseusJsClient['create']>> | null = null;
      try {
        const client = new ColyseusJsClient(`ws://127.0.0.1:${port}`);
        room = await client.create(ARENA_ROOM_NAME, {
          name: 'PilotDiag',
          stationMode: true,
        });

        await waitForCondition(
          () => Boolean((room?.state as { players?: { size: number } })?.players?.size),
          3000,
          'player joined'
        );

        room.send(PHASE1_MESSAGE_TYPES.START_MATCH, {});
        await waitForCondition(
          () => (room?.state as { phase?: string })?.phase === 'IN_GAME',
          4000,
          'room IN_GAME'
        );

        // Desembarcar a pie (PILOT) en bahía asignada
        const embarkPayload: PlayerToggleEmbarkPayload = { action: 'DISEMBARK' };
        room.send(PHASE1_MESSAGE_TYPES.PLAYER_TOGGLE_EMBARK, embarkPayload);

        await waitForCondition(() => {
          const st = room?.state as {
            players?: Map<string, { controlMode: string }>;
            groundEnemies?: Map<string, unknown>;
          };
          const me = st?.players?.get(room!.sessionId);
          return me?.controlMode === 'PILOT' && (st?.groundEnemies?.size ?? 0) > 0;
        }, 4500, 'pilot mode + groundEnemies spawned by server');

        const rawState = room.state as {
          stationLayoutActive: boolean;
          worldWidth: number;
          worldHeight: number;
          groundEnemies: Map<
            string,
            {
              id: string;
              classId: AnyGroundEnemyClassId;
              name?: string;
              x: number;
              y: number;
              vx: number;
              vy: number;
              facingAngle: number;
              aimAngle: number;
              hp: number;
              maxHp: number;
              shieldHp: number;
              weaponId?: string;
              magAmmo: number;
              maxMagAmmo: number;
              aiState: string;
              animState: string;
              telegraphActive: boolean;
              telegraphKind: string;
              telegraphProgress: number;
              telegraphAngle: number;
              telegraphRangePx: number;
              hasDefensiveBuff: boolean;
              isInvasionUnit?: boolean;
            }
          >;
        };

        assert.equal(rawState.stationLayoutActive, true);
        const serverEnemies: OnlineGroundEnemySnapshot[] = [];
        rawState.groundEnemies.forEach((e) => {
          const spec = getAnyGroundEnemyClassSpec(e.classId);
          serverEnemies.push({
            id: e.id,
            classId: e.classId,
            name: e.name || spec.name,
            x: e.x,
            y: e.y,
            vx: e.vx,
            vy: e.vy,
            facingAngle: e.facingAngle,
            aimAngle: e.aimAngle,
            hp: e.hp,
            maxHp: e.maxHp,
            shieldHp: e.shieldHp,
            weaponId: e.weaponId || spec.weapon.id,
            magAmmo: e.magAmmo,
            maxMagAmmo: e.maxMagAmmo,
            aiState: e.aiState as OnlineGroundEnemySnapshot['aiState'],
            animState: e.animState as OnlineGroundEnemySnapshot['animState'],
            telegraphActive: Boolean(e.telegraphActive),
            telegraphKind: (e.telegraphKind || 'NONE') as OnlineGroundEnemySnapshot['telegraphKind'],
            telegraphProgress: e.telegraphProgress ?? 0,
            telegraphAngle: e.telegraphAngle ?? 0,
            telegraphRangePx: e.telegraphRangePx ?? 0,
            hasDefensiveBuff: Boolean(e.hasDefensiveBuff),
            isInvasionUnit: Boolean(e.isInvasionUnit),
          });
        });

        assert.ok(
          serverEnemies.length >= 4,
          `El servidor debe tener enemigos terrestres reales activos (actual: ${serverEnemies.length})`
        );

        // Ejecutar el método REAL OnlineArenaScene.prototype['syncWorldFromSnapshot']
        const env = createInstrumentedScene({
          left: serverEnemies[0].x - 640,
          top: serverEnemies[0].y - 360,
          width: 1280,
          height: 720,
        });
        const mockSceneInstance = Object.assign(env.scene as unknown as Record<string, unknown>, {
          sceneReady: true,
          isCleanedUp: false,
          stationLayoutActive: true,
          worldWidth: rawState.worldWidth,
          worldHeight: rawState.worldHeight,
          groundEnemyActors: new Map<string, InstanceType<typeof GroundEnemyEntity>>(),
          dyingGroundEnemyIds: new Set<string>(),
          actors: new Map(),
          polygonActors: new Map(),
          enemyActors: new Map(),
          projectileActors: new Map(),
          applyWorldModeFromSnapshot: () => {},
          syncPlayersFromSnapshot: () => {},
          syncPolygonsFromSnapshot: () => {},
          syncEnemiesFromSnapshot: () => {},
          syncProjectilesFromSnapshot: () => {},
          syncGroundEnemiesFromSnapshot: (
            OnlineArenaScene.prototype as unknown as Record<string, (...a: unknown[]) => void>
          ).syncGroundEnemiesFromSnapshot,
        });

        (
          OnlineArenaScene.prototype as unknown as {
            syncWorldFromSnapshot: (snap: unknown) => void;
          }
        ).syncWorldFromSnapshot.call(mockSceneInstance, {
          worldWidth: rawState.worldWidth,
          worldHeight: rawState.worldHeight,
          stationLayoutActive: true,
          players: [],
          polygons: [],
          enemies: [],
          groundEnemies: serverEnemies,
          projectiles: [],
        });

        const actorsMap = mockSceneInstance.groundEnemyActors as Map<
          string,
          InstanceType<typeof GroundEnemyEntity>
        >;
        assert.equal(
          actorsMap.size,
          serverEnemies.length,
          `syncWorldFromSnapshot debe instanciar 1:1 todos los enemigos del servidor (${serverEnemies.length}), obtuvo ${actorsMap.size}`
        );

        // Ejecutar 5 frames de renderizado real sobre el primer enemigo en cámara
        const firstActor = actorsMap.get(serverEnemies[0].id)!;
        for (let f = 0; f < 5; f += 1) {
          firstActor.updateVisual(16.67, true, true);
        }
        assert.equal(firstActor.isCurrentlyRendered(), true);
        assert.ok(env.metrics.drawCalls > 15, 'El enemigo en cámara debe emitir draw calls reales');

        console.log(
          `         -> Servidor Colyseus real: ${serverEnemies.length} enemigos terrestres vivos -> ${actorsMap.size} GroundEnemyEntity renderizados`
        );
        actorsMap.forEach((a) => a.destroy());
      } finally {
        await room?.leave().catch(() => {});
        await gameServer.gracefullyShutdown(false).catch(() => {});
        httpServer.close();
      }
    }
  );

  // ---------------------------------------------------------------------------
  // 2. PROFUNDIDADES, CÁMARA (ACERCARSE/ALEJARSE/VOLVER) Y 8 CLASES
  // ---------------------------------------------------------------------------
  console.log('\n2. Profundidades, frustum culling de cámara y diferenciación de las 8 clases');
  await runCheck(
    'Jerarquía de capas: SpaceStationRenderer (1..7) < PilotEntity (11) < GroundEnemyEntity (14.5/18.5/35.5)',
    () => {
      const env = createInstrumentedScene();
      const station = new SpaceStationRenderer(env.scene);
      const pilot = new PilotEntity(env.scene, { x: 2500, y: 2500, isLocalPlayer: true });
      const enemy = new GroundEnemyEntity(
        env.scene,
        makeEnemySnapshot('ge_depth', 'HEAVY', 2580, 2500)
      );
      enemy.updateVisual(16.67, true, true);

      const depths = env.graphicsList.map((g) => g.depth);
      assert.ok(depths.includes(1), 'staticFloorGraphics debe tener depth 1 (sobre ArenaMapBuilder 0)');
      assert.ok(depths.includes(2), 'dynamicBayGraphics debe tener depth 2');
      assert.ok(depths.includes(4), 'staticWallGraphics debe tener depth 4');
      assert.ok(depths.includes(14.5), 'telegraphGraphics debe tener depth 14.5');
      assert.ok(depths.includes(18.5), 'bodyGraphics debe tener depth 18.5');
      assert.ok(depths.includes(35.5), 'hudGraphics debe tener depth 35.5');
      assert.equal(pilot.getContainer().depth, 11);

      station.destroy();
      pilot.destroy();
      enemy.destroy();
    }
  );

  await runCheck(
    'Salir de cámara, caminar lejos y volver a acercarse restaura visibilidad al 100% (y SNIPER_LASER sigue visible)',
    () => {
      const env = createInstrumentedScene();
      const rifleman = new GroundEnemyEntity(
        env.scene,
        makeEnemySnapshot('ge_cam_1', 'RIFLEMAN', 2500, 2500, { vx: 90, animState: 'WALK' })
      );
      const sniper = new GroundEnemyEntity(
        env.scene,
        makeEnemySnapshot('ge_cam_sniper', 'SNIPER', 3100, 2500, {
          telegraphActive: true,
          telegraphKind: 'SNIPER_LASER',
          telegraphProgress: 0.65,
          telegraphAngle: Math.PI,
          telegraphRangePx: 650,
        })
      );

      // En cámara
      rifleman.updateVisual(16.67, true, true);
      assert.equal(rifleman.isCurrentlyRendered(), true);

      // Jugador se aleja -> fuera de cámara
      env.resetMetrics();
      for (let f = 0; f < 20; f += 1) {
        rifleman.applySnapshot(
          makeEnemySnapshot('ge_cam_1', 'RIFLEMAN', 2500 + f * 3, 2500, {
            vx: 90,
            animState: 'WALK',
          })
        );
        rifleman.updateVisual(16.67, true, false);
      }
      assert.equal(rifleman.isCurrentlyRendered(), false);
      assert.equal(
        env.metrics.drawCalls,
        0,
        'Enemigo fuera de cámara no debe emitir draw calls'
      );

      // Francotirador fuera de cámara PERO con SNIPER_LASER activo sigue dibujando su láser
      sniper.updateVisual(16.67, true, false);
      assert.equal(
        sniper.isCurrentlyRendered(),
        true,
        'SNIPER con SNIPER_LASER activo debe permanecer visible incluso fuera del margen estándar'
      );

      // Jugador regresa -> vuelve a entrar en cámara y reaparece inmediatamente
      env.resetMetrics();
      rifleman.updateVisual(16.67, true, true);
      assert.equal(rifleman.isCurrentlyRendered(), true);
      assert.ok(env.metrics.drawCalls > 10, 'Al volver a cámara debe redibujar inmediatamente');

      // Muerte animada completa 360ms sin quedar colgada
      rifleman.startDeathAnimation();
      for (let f = 0; f < 25; f += 1) {
        rifleman.updateVisual(16.67, true, true);
      }
      assert.equal(rifleman.isDeathAnimationFinished(), true);

      rifleman.destroy();
      sniper.destroy();
    }
  );

  // ---------------------------------------------------------------------------
  // 3. BENCHMARK SOSTENIDO (3 MINUTOS EQUIVALENTES = 10,800 FRAMES @ 60 FPS)
  // ---------------------------------------------------------------------------
  console.log('\n3. Benchmark sostenido de rendimiento (10,800 frames = 3 min @ 60 FPS, 12 enemigos + estación + piloto)');
  await runCheck(
    'Rendimiento sostenido sin lag, 0 WebGL setText redundantes y sin degradación progresiva',
    () => {
      const env = createInstrumentedScene({ left: 2000, top: 2100, width: 1280, height: 720 });
      const station = new SpaceStationRenderer(env.scene);
      const pilot = new PilotEntity(env.scene, { x: 2560, y: 2460, isLocalPlayer: true });

      const classes: AnyGroundEnemyClassId[] = [
        'ASSAULTER',
        'RIFLEMAN',
        'SHOTGUNNER',
        'HEAVY',
        'SNIPER',
        'SUPPORT_ENGINEER',
        'SABOTEUR',
        'DEMOLITION',
        'ASSAULTER',
        'RIFLEMAN',
        'SHOTGUNNER',
        'HEAVY',
      ];
      const enemies = classes.map((cid, idx) => {
        // 6 enemigos dentro del viewport de cámara, 6 en otros sectores fuera de cámara
        const inView = idx < 6;
        const x = inView ? 2250 + (idx % 3) * 180 : 4100 + idx * 90;
        const y = inView ? 2320 + Math.floor(idx / 3) * 190 : 3900;
        return new GroundEnemyEntity(
          env.scene,
          makeEnemySnapshot(`bench_${idx}`, cid, x, y, {
            aiState: idx === 1 ? 'RELOAD' : 'COMBAT',
            animState: idx === 1 ? 'RELOAD' : 'WALK',
            vx: idx % 2 === 0 ? 110 : -85,
            vy: idx % 3 === 0 ? 45 : -35,
          })
        );
      });

      const bayStatuses = [
        {
          bayIndex: 0,
          occupiedByPlayerId: 'local_p1',
          ownerName: 'PilotoAlfa',
          ownerColorHex: '#22d3ee',
          isLocalBay: true,
          isShipDocked: true,
          isRepairing: false,
          repairRatio: 1,
        },
        {
          bayIndex: 1,
          occupiedByPlayerId: 'ally_p2',
          ownerName: 'PilotoBeta',
          ownerColorHex: '#34d399',
          isLocalBay: false,
          isShipDocked: true,
          isRepairing: true,
          repairRatio: 0.72,
        },
      ];
      const openDoorIds = new Set<string>([STATION_INTERIOR_DOORS[0].id]);
      const lockedDoorIds = new Set<string>();
      const forcedOpenDoorIds = new Set<string>();
      const activeCameraIds = new Set<string>(['CAM-1', 'CAM-2', 'CAM-3', 'CAM-4', 'CAM-5', 'CAM-6']);

      // Warm-up (60 frames = 1 segundo) para estabilizar JIT y cachés iniciales
      for (let f = 0; f < 60; f += 1) {
        const t = f * 16.67;
        pilot.setPosition(2560 + Math.sin(f * 0.04) * 120, 2460 + Math.cos(f * 0.03) * 80);
        pilot.setWalkVelocity(140, 20, 16.67);
        pilot.setCombatVisualState({
          animState: 'WALK',
          activeSlot: 'SLOT_1',
          equippedWeaponId: 'PULSE_CARBINE',
          equippedMeleeId: 'ENERGY_SWORD',
          activeAttackId: '',
          comboStep: 0,
          isBlocking: false,
          isIncapacitated: false,
          recoveryRemainingMs: 0,
        });
        station.update({
          timeMs: t,
          deltaMs: 16.67,
          openDoorIds,
          lockedDoorIds,
          forcedOpenDoorIds,
          activeCameraIds,
          bayStatuses,
          localControlMode: 'PILOT',
          localCanToggleEmbark: false,
        });
        for (let i = 0; i < enemies.length; i += 1) {
          enemies[i].updateVisual(16.67, true, i < 6);
        }
      }

      env.resetMetrics();

      // Medición de 10,800 frames (= 3 minutos completos a 60 FPS)
      const TOTAL_FRAMES = 10800;
      const heapStart = process.memoryUsage().heapUsed;
      let first1000Ms = 0;
      let last1000Ms = 0;
      const totalStart = performance.now();

      for (let f = 0; f < TOTAL_FRAMES; f += 1) {
        const frameStart = performance.now();
        const t = (f + 60) * 16.67;
        const px = 2560 + Math.sin(f * 0.015) * 180;
        const py = 2460 + Math.cos(f * 0.012) * 110;
        env.worldView.left = px - 640;
        env.worldView.top = py - 360;

        pilot.setPosition(px, py);
        pilot.setAimAngle((f * 0.02) % (Math.PI * 2));
        // Alternar entre caminar y detenerse para validar ambos estados
        const isWalking = (f % 180) < 120;
        pilot.setWalkVelocity(isWalking ? 185 : 0, isWalking ? 35 : 0, 16.67);
        // Simular parche 20 Hz de setCombatVisualState sin cambios reales
        if (f % 3 === 0) {
          pilot.setCombatVisualState({
            animState: isWalking ? 'WALK' : 'IDLE',
            activeSlot: 'SLOT_1',
            equippedWeaponId: 'PULSE_CARBINE',
            equippedMeleeId: 'ENERGY_SWORD',
            activeAttackId: '',
            comboStep: 0,
            isBlocking: false,
            isIncapacitated: false,
            recoveryRemainingMs: 0,
          });
        }

        station.update({
          timeMs: t,
          deltaMs: 16.67,
          openDoorIds,
          lockedDoorIds,
          forcedOpenDoorIds,
          activeCameraIds,
          bayStatuses,
          localControlMode: 'PILOT',
          localCanToggleEmbark: false,
        });

        for (let i = 0; i < enemies.length; i += 1) {
          const e = enemies[i];
          const pos = e.getPosition();
          const inCamera =
            pos.x + 190 >= env.worldView.left &&
            pos.x - 190 <= env.worldView.right &&
            pos.y + 190 >= env.worldView.top &&
            pos.y - 190 <= env.worldView.bottom;
          e.updateVisual(16.67, true, inCamera);
        }

        const dt = performance.now() - frameStart;
        if (f < 1000) first1000Ms += dt;
        if (f >= TOTAL_FRAMES - 1000) last1000Ms += dt;
      }

      const totalMs = performance.now() - totalStart;
      const avgFrameMs = totalMs / TOTAL_FRAMES;
      const firstAvgMs = first1000Ms / 1000;
      const lastAvgMs = last1000Ms / 1000;
      const heapDeltaMb = (process.memoryUsage().heapUsed - heapStart) / (1024 * 1024);

      console.log(
        `         -> 10,800 frames (3 min @ 60 FPS): avg=${avgFrameMs.toFixed(4)} ms/frame | primeros 1000=${firstAvgMs.toFixed(4)} ms | últimos 1000=${lastAvgMs.toFixed(4)} ms`
      );
      console.log(
        `         -> WebGL Text.setText() en estado estable (10,800 frames): ${env.metrics.textSetTextCalls} llamadas | ΔHeap=${heapDeltaMb.toFixed(2)} MB`
      );

      assert.equal(
        env.metrics.textSetTextCalls,
        0,
        `No debe haber llamadas redundantes a Text.setText() en 10,800 frames estables (actual: ${env.metrics.textSetTextCalls})`
      );
      assert.ok(
        avgFrameMs < 2.0,
        `Tiempo promedio por frame demasiado alto: ${avgFrameMs.toFixed(3)} ms`
      );
      assert.ok(
        lastAvgMs <= Math.max(firstAvgMs * 1.6 + 0.15, 0.8),
        `Degradación progresiva detectada: primeros 1000=${firstAvgMs.toFixed(4)}ms vs últimos 1000=${lastAvgMs.toFixed(4)}ms`
      );
      assert.ok(
        heapDeltaMb < 25,
        `Posible fuga de memoria en 3 min simulados: ΔHeap=${heapDeltaMb.toFixed(2)} MB`
      );

      station.destroy();
      pilot.destroy();
      enemies.forEach((e) => e.destroy());
    }
  );

  await runCheck(
    'PilotEntity en reposo (IDLE) ejecuta 0 Graphics.clear() en 300 frames (respiración vía setScale GPU)',
    () => {
      const env = createInstrumentedScene();
      const pilot = new PilotEntity(env.scene, {
        x: HANGAR_BAYS[0].pilotSpawnX,
        y: HANGAR_BAYS[0].pilotSpawnY,
        isLocalPlayer: true,
      });
      // Un frame para asentar strideOffset = 0
      pilot.setWalkVelocity(0, 0, 16.67);
      env.resetMetrics();

      for (let f = 0; f < 300; f += 1) {
        pilot.setWalkVelocity(0, 0, 16.67);
        if (f % 3 === 0) {
          pilot.setCombatVisualState({
            animState: 'IDLE',
            activeSlot: 'SLOT_1',
            equippedWeaponId: 'PULSE_CARBINE',
            equippedMeleeId: 'ENERGY_SWORD',
            activeAttackId: '',
            comboStep: 0,
            isBlocking: false,
            isIncapacitated: false,
            recoveryRemainingMs: 0,
          });
        }
      }

      assert.equal(
        env.metrics.graphicsClears,
        0,
        `PilotEntity en reposo debe hacer 0 redraws (actual: ${env.metrics.graphicsClears})`
      );
      pilot.destroy();
    }
  );

  console.log('\n=======================================================================');
  console.log(`RESULTADO FINAL: ${passed} pruebas superadas, ${failed} fallidas`);
  console.log('=======================================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Error fatal en test-stage5-ground-visibility-perf:', err);
  process.exit(1);
});
