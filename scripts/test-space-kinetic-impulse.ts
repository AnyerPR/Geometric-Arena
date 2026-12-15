/**
 * PRUEBA REAL END-TO-END DE CADENA COMPLETA:
 * ESPACIO (KeyboardEvent) -> InputController -> Activación -> Velocidad y Desplazamiento Reales -> Enfriamiento
 *
 * Verifica comportamiento real (no checks estáticos) en:
 *  1. Solo: KeyboardEvent('keydown', { code: 'Space' }) -> InputController -> AbilitySystem -> MovementSystem -> cuerpo físico (vx, vy, deltaX/deltaY) -> COOLDOWN -> READY
 *  2. Enfoque de botón DOM (<button> enfocado sin clicar canvas): ESPACIO hace preventDefault(), blur() y activa Impulso Cinético sin clic accidental.
 *  3. Protección en campos de texto (<input>) y modales (aria-modal="true" / setGameplayInputBlocked(true)): ESPACIO NO activa habilidad ni bloquea escritura.
 *  4. Online real (Colyseus WebSocket en vivo): KeyboardEvent('Space') -> InputController -> ACTIVATE_ABILITY -> ArenaRoom -> ServerPlayerSimulation -> velocidad y desplazamiento reales + evento ABILITY_ACTIVATED + COOLDOWN.
 */

import http from 'http';
import { Server } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { Client as ColyseusSdkClient } from '@colyseus/sdk';
import {
  EVOLUTION_DEFINITIONS,
  INITIAL_EVOLUTION_ID,
} from '../shared/config/EvolutionConfig';
import { PHASE1_MESSAGE_TYPES } from '../shared/protocol/GameProtocol';
import { ArenaRoom } from '../server/rooms/ArenaRoom';

let passed = 0;
let failed = 0;

function assert(condition: boolean, label: string, detail?: string): void {
  if (condition) {
    passed += 1;
    console.log(`  [PASS] ${label}`);
  } else {
    failed += 1;
    console.error(`  [FAIL] ${label}${detail ? ` -> ${detail}` : ''}`);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(
  predicate: () => boolean,
  timeoutMs: number = 4000,
  intervalMs: number = 25
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await sleep(intervalMs);
  }
  return predicate();
}

// ============================================================================
// Entorno DOM mínimo en memoria para ejercitar window.addEventListener y document
// ============================================================================
interface MockListener {
  type: string;
  fn: (ev: any) => void;
  capture: boolean;
}

class MockDomEnvironment {
  public listeners: MockListener[] = [];
  public activeElement: {
    tagName: string;
    isContentEditable?: boolean;
    blurred?: boolean;
    blur: () => void;
  } | null = null;
  public modalOpen: boolean = false;

  public install(): void {
    const self = this;
    const fakeCanvas = {
      getContext: () => ({
        fillStyle: '',
        fillRect: () => {},
        getImageData: () => ({ data: [0, 0, 0, 0] }),
        putImageData: () => {},
        createImageData: () => ({ data: new Uint8ClampedArray(4) }),
      }),
      style: {},
    };
    (globalThis as any).window = {
      innerWidth: 1280,
      innerHeight: 720,
      devicePixelRatio: 1,
      location: { href: 'http://localhost:3000/' },
      addEventListener: (
        type: string,
        fn: (ev: any) => void,
        opts?: boolean | { capture?: boolean }
      ) => {
        const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
        self.listeners.push({ type, fn, capture });
      },
      removeEventListener: (
        type: string,
        fn: (ev: any) => void,
        opts?: boolean | { capture?: boolean }
      ) => {
        const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
        self.listeners = self.listeners.filter(
          (l) => !(l.type === type && l.fn === fn && l.capture === capture)
        );
      },
    };
    (globalThis as any).document = {
      documentElement: { style: {} },
      body: { appendChild: () => {}, removeChild: () => {} },
      createElement: () => fakeCanvas,
      get activeElement() {
        return self.activeElement;
      },
      querySelector: (selector: string) => {
        if (self.modalOpen && selector.includes('aria-modal')) {
          return { tagName: 'SECTION' };
        }
        return null;
      },
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    if (typeof (globalThis as any).navigator === 'undefined') {
      (globalThis as any).navigator = {
        userAgent: 'Mozilla/5.0 (Linux) Chrome/120.0.0.0',
        maxTouchPoints: 0,
        getGamepads: () => [],
      };
    } else if (typeof (globalThis as any).navigator.getGamepads !== 'function') {
      (globalThis as any).navigator.getGamepads = () => [];
    }
    if (typeof (globalThis as any).Image === 'undefined') {
      (globalThis as any).Image = class {};
    }
    if (typeof (globalThis as any).HTMLCanvasElement === 'undefined') {
      (globalThis as any).HTMLCanvasElement = class {};
    }
    if (typeof (globalThis as any).Element === 'undefined') {
      (globalThis as any).Element = class {};
    }
  }

  public dispatchKey(
    type: 'keydown' | 'keyup',
    init: {
      code: string;
      key: string;
      keyCode: number;
      repeat?: boolean;
      target?: any;
    }
  ): { defaultPrevented: boolean } {
    const event = {
      type,
      code: init.code,
      key: init.key,
      keyCode: init.keyCode,
      repeat: Boolean(init.repeat),
      target: init.target ?? this.activeElement ?? { tagName: 'BODY' },
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
    };
    // Ejecutar fase capture primero, luego bubble
    for (const l of this.listeners.filter((x) => x.type === type && x.capture)) {
      l.fn(event);
    }
    for (const l of this.listeners.filter((x) => x.type === type && !x.capture)) {
      l.fn(event);
    }
    return { defaultPrevented: event.defaultPrevented };
  }
}

function createMockPhaserScene() {
  const createKey = () => ({
    isDown: false,
    _justDown: false,
    reset() {
      this.isDown = false;
      this._justDown = false;
    },
  });
  const keyMap: Record<string, ReturnType<typeof createKey>> = {};
  const noopGfx = () => ({
    setDepth() {},
    clear() {},
    fillStyle() {},
    fillCircle() {},
    fillTriangle() {},
    fillPoints() {},
    lineStyle() {},
    strokePoints() {},
    strokeCircle() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    strokePath() {},
    destroy() {},
  });

  return {
    add: {
      graphics: noopGfx,
    },
    input: {
      activePointer: {
        x: 640,
        y: 360,
        wasTouch: false,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
      },
      keyboard: {
        addKeys: (spec: Record<string, number>) => {
          for (const k of Object.keys(spec)) {
            keyMap[k] = createKey();
          }
          return keyMap;
        },
        clearCaptures: () => {},
        removeAllKeys: () => {},
      },
    },
    cameras: {
      main: {
        getWorldPoint: (x: number, y: number) => ({ x: 2100 + x, y: 2100 + y }),
      },
    },
    __keys: keyMap,
  };
}

function createMockPlayerEntity(startX: number, startY: number, hullRadius: number) {
  let x = startX;
  let y = startY;
  let hullRotation = 0;
  let aimAngle = 0;

  const body = {
    velocity: { x: 0, y: 0 },
    acceleration: { x: 0, y: 0 },
    drag: { x: 0, y: 0 },
    maxVelocity: { x: 300, y: 300 },
    setMaxVelocity(mx: number, my: number) {
      this.maxVelocity.x = mx;
      this.maxVelocity.y = my;
    },
    setDrag(dx: number, dy: number) {
      this.drag.x = dx;
      this.drag.y = dy;
    },
    setAcceleration(ax: number, ay: number) {
      this.acceleration.x = ax;
      this.acceleration.y = ay;
    },
    setVelocity(vx: number, vy: number) {
      this.velocity.x = vx;
      this.velocity.y = vy;
    },
    setVelocityX(vx: number) {
      this.velocity.x = vx;
    },
    setVelocityY(vy: number) {
      this.velocity.y = vy;
    },
  };

  // Integrador Arcade equivalente por frame (drag + aceleración + posición)
  const stepArcadePhysics = (deltaMs: number) => {
    const dt = deltaMs / 1000;
    body.velocity.x += body.acceleration.x * dt;
    body.velocity.y += body.acceleration.y * dt;
    if (body.acceleration.x === 0 && body.drag.x > 0) {
      const decel = body.drag.x * dt;
      body.velocity.x =
        Math.abs(body.velocity.x) <= decel
          ? 0
          : body.velocity.x - Math.sign(body.velocity.x) * decel;
    }
    if (body.acceleration.y === 0 && body.drag.y > 0) {
      const decel = body.drag.y * dt;
      body.velocity.y =
        Math.abs(body.velocity.y) <= decel
          ? 0
          : body.velocity.y - Math.sign(body.velocity.y) * decel;
    }
    body.velocity.x = Math.max(
      -body.maxVelocity.x,
      Math.min(body.maxVelocity.x, body.velocity.x)
    );
    body.velocity.y = Math.max(
      -body.maxVelocity.y,
      Math.min(body.maxVelocity.y, body.velocity.y)
    );
    x += body.velocity.x * dt;
    y += body.velocity.y * dt;
  };

  return {
    id: 'player-solo-test',
    getPhysicsBody: () => body,
    getPosition: () => ({ x, y }),
    setPosition: (nx: number, ny: number) => {
      x = nx;
      y = ny;
    },
    getVelocity: () => ({ x: body.velocity.x, y: body.velocity.y }),
    getHullRotation: () => hullRotation,
    setHullRotation: (r: number) => {
      hullRotation = r;
    },
    getAimAngle: () => aimAngle,
    setAimAngle: (a: number) => {
      aimAngle = a;
    },
    getHullRadius: () => hullRadius,
    stepArcadePhysics,
  };
}

function runSoloRealSpaceChainTests(
  dom: MockDomEnvironment,
  clientModules: {
    ARENA_CONFIG: any;
    InputController: any;
    MovementSystem: any;
    AbilitySystem: any;
    HealthSystem: any;
  }
): void {
  console.log('\n=== PRUEBAS REALES MODO SOLO: ESPACIO -> INPUT -> ACTIVACIÓN -> MOVIMIENTO -> COOLDOWN ===');

  const starterDef = EVOLUTION_DEFINITIONS.find(
    (d) => d.id === INITIAL_EVOLUTION_ID
  )!;
  const mockScene = createMockPhaserScene();
  const inputController = new clientModules.InputController(mockScene as any);
  const player = createMockPlayerEntity(2100, 2100, starterDef.hull.radius);
  const healthSystem = new clientModules.HealthSystem(starterDef.maxHealth);
  const movementSystem = new clientModules.MovementSystem(
    starterDef.movement,
    clientModules.ARENA_CONFIG
  );
  let fireRateMult = 1;
  const mockWeaponSystem = {
    setFireRateMultiplier: (m: number) => {
      fireRateMult = m;
    },
    getFireRateMultiplier: () => fireRateMult,
    getPrimaryMountReachPx: () => 30,
  };
  const mockProjectileSystem = {
    spawnSpecialProjectile: () => {},
  };

  let activationCallbackCount = 0;
  const abilitySystem = new clientModules.AbilitySystem(
    mockScene as any,
    movementSystem,
    mockWeaponSystem as any,
    mockProjectileSystem as any,
    healthSystem,
    {
      onAbilityActivated: () => {
        activationCallbackCount += 1;
      },
    }
  );
  abilitySystem.syncWithEvolution(starterDef, player as any);

  // 1. Verificar protección cuando un <input> tiene el foco
  dom.activeElement = {
    tagName: 'INPUT',
    blur() {
      this.blurred = true;
    },
  };
  const evInInput = dom.dispatchKey('keydown', {
    code: 'Space',
    key: ' ',
    keyCode: 32,
  });
  const snapInInput = inputController.sampleInputSnapshot(100, player.getPosition());
  dom.dispatchKey('keyup', { code: 'Space', key: ' ', keyCode: 32 });
  assert(
    !evInInput.defaultPrevented && !snapInInput.isSpecialAbilityJustPressed,
    'S1. Con foco en <input>, ESPACIO permite escribir y NO dispara la habilidad'
  );

  // 2. Verificar protección cuando un modal está abierto (aria-modal="true")
  dom.activeElement = null;
  dom.modalOpen = true;
  const evInModal = dom.dispatchKey('keydown', {
    code: 'Space',
    key: ' ',
    keyCode: 32,
  });
  const snapInModal = inputController.sampleInputSnapshot(120, player.getPosition());
  dom.dispatchKey('keyup', { code: 'Space', key: ' ', keyCode: 32 });
  assert(
    !evInModal.defaultPrevented && !snapInModal.isSpecialAbilityJustPressed,
    'S2. Con modal abierto (aria-modal="true"), ESPACIO NO activa la habilidad'
  );
  dom.modalOpen = false;

  // 3. Verificar ESPACIO sin clicar canvas y con un <button> del HUD aún enfocado
  const hudButton = {
    tagName: 'BUTTON',
    blurred: false,
    blur() {
      this.blurred = true;
      dom.activeElement = null;
    },
  };
  dom.activeElement = hudButton;

  const startPos = player.getPosition();
  const evGameplay = dom.dispatchKey('keydown', {
    code: 'Space',
    key: ' ',
    keyCode: 32,
  });
  // Repetición de tecla mantenida NO debe duplicar activación
  dom.dispatchKey('keydown', {
    code: 'Space',
    key: ' ',
    keyCode: 32,
    repeat: true,
  });

  let nowMs = 200;
  const snap1 = inputController.sampleInputSnapshot(nowMs, player.getPosition());
  assert(
    evGameplay.defaultPrevented &&
      hudButton.blurred &&
      snap1.isSpecialAbilityJustPressed,
    'S3. Con <button> enfocado sin clicar canvas: ESPACIO llama preventDefault(), hace blur() y dispara isSpecialAbilityJustPressed'
  );

  // Ejecutar orden real de ArenaScene.update(): tryActivate -> movementSystem.update -> abilitySystem.update -> física Arcade
  if (snap1.isSpecialAbilityJustPressed) {
    abilitySystem.tryActivate(player as any, nowMs, false, false, {
      x: snap1.moveX,
      y: snap1.moveY,
    });
  }
  movementSystem.update(player as any, snap1, 16.67);
  abilitySystem.update(player as any, snap1, nowMs, 16.67, false, false);

  const velImmediatelyAfterSpace = player.getVelocity();
  const bodyAfterSpace = player.getPhysicsBody();
  assert(
    abilitySystem.getState().status === 'ACTIVE' &&
      activationCallbackCount === 1 &&
      velImmediatelyAfterSpace.x >= 600 &&
      bodyAfterSpace.drag.x === 0,
    'S4. En el mismo frame de ESPACIO, la velocidad sube a 620 px/s sin drag y status=ACTIVE',
    `vx=${velImmediatelyAfterSpace.x.toFixed(1)}, drag=${bodyAfterSpace.drag.x}`
  );

  // Simular 18 frames (~300 ms) reales de física Arcade con la tecla aún mantenida (sin duplicar)
  for (let frame = 0; frame < 18; frame += 1) {
    nowMs += 16.67;
    player.stepArcadePhysics(16.67);
    const frameSnap = inputController.sampleInputSnapshot(
      nowMs,
      player.getPosition()
    );
    if (frameSnap.isSpecialAbilityJustPressed) {
      abilitySystem.tryActivate(player as any, nowMs, false, false, {
        x: frameSnap.moveX,
        y: frameSnap.moveY,
      });
    }
    movementSystem.update(player as any, frameSnap, 16.67);
    abilitySystem.update(player as any, frameSnap, nowMs, 16.67, false, false);
  }
  dom.dispatchKey('keyup', { code: 'Space', key: ' ', keyCode: 32 });

  const afterBurstPos = player.getPosition();
  const deltaX = afterBurstPos.x - startPos.x;
  assert(
    deltaX > 140 && activationCallbackCount === 1,
    `S5. ESPACIO produce desplazamiento físico real del tanque en Solo (deltaX=${deltaX.toFixed(1)} px) sin repeticiones`,
    `startX=${startPos.x.toFixed(1)}, endX=${afterBurstPos.x.toFixed(1)}, deltaX=${deltaX.toFixed(1)}`
  );

  // Continuar hasta agotar duración real (durationMs) -> COOLDOWN -> intentar spam con ESPACIO -> rechazado
  const durationSteps = Math.ceil((starterDef.specialAbilities[0]!.durationMs + 120) / 25);
  for (let i = 0; i < durationSteps; i += 1) {
    nowMs += 25;
    player.stepArcadePhysics(25);
    const frameSnap = inputController.sampleInputSnapshot(
      nowMs,
      player.getPosition()
    );
    movementSystem.update(player as any, frameSnap, 25);
    abilitySystem.update(player as any, frameSnap, nowMs, 25, false, false);
  }
  assert(
    abilitySystem.getState().status === 'COOLDOWN' &&
      abilitySystem.getState().cooldownRemainingMs > 0,
    'S6. Tras el impulso el tanque entra correctamente en COOLDOWN',
    `status=${abilitySystem.getState().status}, activeRem=${abilitySystem.getState().activeRemainingMs}`
  );

  // Intentar pulsar ESPACIO durante COOLDOWN -> bloqueado
  dom.dispatchKey('keydown', { code: 'Space', key: ' ', keyCode: 32 });
  const spamSnap = inputController.sampleInputSnapshot(nowMs + 16, player.getPosition());
  const spamResult = spamSnap.isSpecialAbilityJustPressed
    ? abilitySystem.tryActivate(player as any, nowMs + 16, false, false, { x: 1, y: 0 })
    : null;
  dom.dispatchKey('keyup', { code: 'Space', key: ' ', keyCode: 32 });
  assert(
    spamResult !== null &&
      !spamResult.activated &&
      spamResult.rejectionReason === 'ON_COOLDOWN',
    'S7. Pulsar ESPACIO durante COOLDOWN es rechazado correctamente (ON_COOLDOWN)'
  );

  // Agotar COOLDOWN -> READY -> probar ESPACIO con movimiento hacia arriba (-Y)
  for (let i = 0; i < 200; i += 1) {
    nowMs += 30;
    const frameSnap = inputController.sampleInputSnapshot(
      nowMs,
      player.getPosition()
    );
    movementSystem.update(player as any, frameSnap, 30);
    abilitySystem.update(player as any, frameSnap, nowMs, 30, false, false);
  }
  assert(
    abilitySystem.getState().status === 'READY',
    'S8. Al terminar el cooldown vuelve automáticamente a READY'
  );

  const startYMoving = player.getPosition().y;
  mockScene.__keys.W.isDown = true;
  dom.dispatchKey('keydown', { code: 'Space', key: ' ', keyCode: 32 });
  const moveSpaceSnap = inputController.sampleInputSnapshot(
    nowMs + 16,
    player.getPosition()
  );
  abilitySystem.tryActivate(player as any, nowMs + 16, false, false, {
    x: moveSpaceSnap.moveX,
    y: moveSpaceSnap.moveY,
  });
  movementSystem.update(player as any, moveSpaceSnap, 16.67);
  abilitySystem.update(player as any, moveSpaceSnap, nowMs + 16, 16.67, false, false);
  for (let frame = 0; frame < 16; frame += 1) {
    nowMs += 16.67;
    player.stepArcadePhysics(16.67);
    const frameSnap = inputController.sampleInputSnapshot(
      nowMs,
      player.getPosition()
    );
    movementSystem.update(player as any, frameSnap, 16.67);
    abilitySystem.update(player as any, frameSnap, nowMs, 16.67, false, false);
  }
  mockScene.__keys.W.isDown = false;
  dom.dispatchKey('keyup', { code: 'Space', key: ' ', keyCode: 32 });
  const deltaYUp = startYMoving - player.getPosition().y;
  assert(
    deltaYUp > 140,
    'S9. Con W presionada, ESPACIO impulsa en dirección -Y con desplazamiento real > 140 px',
    `deltaYUp=${deltaYUp.toFixed(1)}`
  );

  inputController.destroy();
  abilitySystem.destroy();
}

async function runOnlineRealSpaceChainTest(
  dom: MockDomEnvironment,
  InputControllerCtor: any
): Promise<void> {
  console.log('\n=== PRUEBAS REALES MODO ONLINE: ESPACIO -> INPUT -> ACTIVATE_ABILITY -> SERVIDOR COLYSEUS -> MOVIMIENTO ===');

  const httpServer = http.createServer();
  const gameServer = new Server({
    transport: new WebSocketTransport({ server: httpServer }),
    greet: false,
  });
  gameServer.define('arena_coop', ArenaRoom);
  await gameServer.listen(0, '127.0.0.1');
  const addr = httpServer.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const sdkClient = new ColyseusSdkClient(`ws://127.0.0.1:${port}`);

  const mockScene = createMockPhaserScene();
  const inputController = new InputControllerCtor(mockScene as any);

  try {
    const room = await sdkClient.create('arena_coop', {
      playerName: 'PilotoSpaceOnline',
      stationMode: false,
    });
    await waitFor(() => Boolean(room.state?.players?.get?.(room.sessionId)), 3000);

    room.send(PHASE1_MESSAGE_TYPES.START_MATCH, {});
    await waitFor(() => room.state.phase === 'IN_GAME', 3000);
    await waitFor(
      () =>
        (room.state?.initialProtectionBySessionId?.get?.(room.sessionId) ?? 0) === 0,
      4500
    );

    const meBefore = room.state.players.get(room.sessionId);
    const startX = meBefore.x;
    const startY = meBefore.y;

    let abilityEventReceived = false;
    let peakObservedSpeed = 0;
    room.onMessage(PHASE1_MESSAGE_TYPES.COMBAT_EVENT, (msg: any) => {
      if (
        msg?.kind === 'ABILITY_ACTIVATED' &&
        msg?.abilityKind === 'KINETIC_IMPULSE' &&
        msg?.sessionId === room.sessionId
      ) {
        abilityEventReceived = true;
      }
    });

    // Disparar pulsación real de ESPACIO en window sin foco previo en canvas
    dom.activeElement = {
      tagName: 'BUTTON',
      blur() {
        dom.activeElement = null;
      },
    };
    dom.dispatchKey('keydown', { code: 'Space', key: ' ', keyCode: 32 });
    const rawInput = inputController.sampleInputSnapshot(1000, {
      x: startX,
      y: startY,
    });
    dom.dispatchKey('keyup', { code: 'Space', key: ' ', keyCode: 32 });

    assert(
      rawInput.isSpecialAbilityJustPressed,
      'O1. InputController captura ESPACIO real en Online incluso con <button> enfocado'
    );

    if (rawInput.isSpecialAbilityJustPressed) {
      room.send(PHASE1_MESSAGE_TYPES.ACTIVATE_ABILITY, {
        moveX: 1,
        moveY: 0,
      });
    }

    const becameActive = await waitFor(() => {
      const p = room.state.players.get(room.sessionId);
      if (p) {
        const spd = Math.hypot(p.vx, p.vy);
        if (spd > peakObservedSpeed) peakObservedSpeed = spd;
      }
      return p?.abilityStatus === 'ACTIVE';
    }, 2500);

    // Muestrear velocidad durante el burst real del servidor
    for (let i = 0; i < 12; i += 1) {
      await sleep(30);
      const p = room.state.players.get(room.sessionId);
      if (p) {
        const spd = Math.hypot(p.vx, p.vy);
        if (spd > peakObservedSpeed) peakObservedSpeed = spd;
      }
    }

    const meAfterBurst = room.state.players.get(room.sessionId);
    const displacement = Math.hypot(
      meAfterBurst.x - startX,
      meAfterBurst.y - startY
    );

    assert(
      becameActive && abilityEventReceived,
      'O2. Servidor autoritativo acepta ACTIVATE_ABILITY y emite ABILITY_ACTIVATED (KINETIC_IMPULSE)'
    );
    assert(
      peakObservedSpeed >= 500 && displacement > 60,
      'O3. El servidor aplica velocidad real (>= 500 px/s) y desplazamiento real (> 60 px) al tanque',
      `peakSpeed=${peakObservedSpeed.toFixed(1)} px/s, displacement=${displacement.toFixed(1)} px`
    );

    const enteredCooldown = await waitFor(
      () => room.state.players.get(room.sessionId)?.abilityStatus === 'COOLDOWN',
      2500
    );
    assert(
      enteredCooldown,
      'O4. En Online el tanque entra en COOLDOWN tras completar el impulso'
    );

    await room.leave();
  } finally {
    inputController.destroy();
    await gameServer.gracefullyShutdown(false);
    httpServer.close();
  }
}

async function main(): Promise<void> {
  const dom = new MockDomEnvironment();
  dom.install();

  const loadClientModule = async (rel: string): Promise<any> => import(rel);
  const { ARENA_CONFIG } = await loadClientModule('../src/game/config/ArenaConfig');
  const { InputController } = await loadClientModule('../src/game/systems/InputController');
  const { MovementSystem } = await loadClientModule('../src/game/systems/MovementSystem');
  const { AbilitySystem } = await loadClientModule('../src/game/systems/AbilitySystem');
  const { HealthSystem } = await loadClientModule('../src/game/systems/HealthSystem');

  runSoloRealSpaceChainTests(dom, {
    ARENA_CONFIG,
    InputController,
    MovementSystem,
    AbilitySystem,
    HealthSystem,
  });
  await runOnlineRealSpaceChainTest(dom, InputController);

  console.log(`\n=== RESUMEN PRUEBA REAL ESPACIO -> IMPULSO CINÉTICO: ${passed} PASS / ${failed} FAIL ===`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Error fatal en test-space-kinetic-impulse:', err);
  process.exit(1);
});
