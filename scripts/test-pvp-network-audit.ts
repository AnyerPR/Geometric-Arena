import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { Client, type Room } from '@colyseus/sdk';
import {
  INITIAL_PVP_UPGRADE_TIERS,
  PVP_ARENA_COVER_BLOCKS,
  PVP_CLIENT_MESSAGES,
  PVP_FIXED_TICK_MS,
  PVP_NETWORK_CONFIG,
  PVP_PATCH_RATE_MS,
  PVP_PLAYER_RADIUS,
  PVP_ROOM_NAME,
  PVP_SERVER_MESSAGES,
  type PvpCombatEventPayload,
  type PvpPongMessage,
} from '../shared/config/PvpConfig';
import { PvpMatchEngine } from '../shared/pvp/PvpMatchEngine';
import { createColyseusServer } from '../server/colyseus/createColyseusServer';
import { loadServerConfig } from '../server/config/ServerConfig';
import { createHttpApp } from '../server/http/createHttpApp';
import { PvpArenaRoom } from '../server/rooms/PvpArenaRoom';
import {
  PvpLocalReconciler,
  PvpRemoteInterpolationBuffer,
  pushPvpPendingInput,
  resolvePvpPredictionMovement,
  type PvpPendingInputEntry,
  type PvpPredictedPose,
} from '../src/game/systems/PvpOnlinePrediction';

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs = 8000,
  label = 'condición'
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await delay(15);
  }
  throw new Error(`Timeout esperando condición: ${label}`);
}

interface RawPlayer {
  sessionId: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  hullRotation: number;
  aimAngle: number;
  hp: number;
  shield: number;
  alive: boolean;
  kills: number;
  connected: boolean;
  dashBurstRemainingMs: number;
  lastProcessedInputSeq: number;
}

interface RawRoomState {
  phase: string;
  roundNumber: number;
  remainingTimeMs: number;
  players: {
    get: (id: string) => RawPlayer | undefined;
    forEach: (cb: (p: RawPlayer, k: string) => void) => void;
    size: number;
  };
  projectiles: { size: number };
  meteorites: { size: number };
}

/**
 * Proxy TCP ligero para inyectar latencia variable y jitter reales sobre WebSockets Colyseus.
 */
class LatencyJitterTcpProxy {
  private readonly server: net.Server;
  private readonly activeSockets = new Set<net.Socket>();
  private port = 0;
  public minDelayMs = 0;
  public maxDelayMs = 0;

  constructor(private readonly targetPort: number) {
    this.server = net.createServer((clientSocket) => {
      clientSocket.setNoDelay(true);
      const upstreamSocket = net.connect(this.targetPort, '127.0.0.1');
      upstreamSocket.setNoDelay(true);
      this.activeSockets.add(clientSocket);
      this.activeSockets.add(upstreamSocket);

      let c2sLastDeliverAt = 0;
      let s2cLastDeliverAt = 0;

      const nextDelay = (): number => {
        if (this.maxDelayMs <= this.minDelayMs) return this.minDelayMs;
        return (
          this.minDelayMs +
          Math.floor(Math.random() * (this.maxDelayMs - this.minDelayMs + 1))
        );
      };

      const scheduleWrite = (
        target: net.Socket,
        chunk: Buffer,
        isC2S: boolean
      ) => {
        const d = nextDelay();
        if (d <= 0) {
          if (!target.destroyed) target.write(chunk);
          return;
        }
        const now = Date.now();
        const prev = isC2S ? c2sLastDeliverAt : s2cLastDeliverAt;
        const deliverAt = Math.max(prev, now + d);
        if (isC2S) c2sLastDeliverAt = deliverAt;
        else s2cLastDeliverAt = deliverAt;
        const waitMs = Math.max(0, deliverAt - now);
        setTimeout(() => {
          if (!target.destroyed) {
            target.write(chunk);
          }
        }, waitMs);
      };

      clientSocket.on('data', (chunk) => {
        scheduleWrite(upstreamSocket, chunk, true);
      });

      upstreamSocket.on('data', (chunk) => {
        scheduleWrite(clientSocket, chunk, false);
      });

      const cleanup = () => {
        this.activeSockets.delete(clientSocket);
        this.activeSockets.delete(upstreamSocket);
        if (!clientSocket.destroyed) clientSocket.destroy();
        if (!upstreamSocket.destroyed) upstreamSocket.destroy();
      };

      clientSocket.on('error', cleanup);
      upstreamSocket.on('error', cleanup);
      clientSocket.on('close', cleanup);
      upstreamSocket.on('close', cleanup);
    });
  }

  public async start(): Promise<number> {
    await new Promise<void>((resolve) => {
      this.server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = this.server.address() as net.AddressInfo;
    this.port = addr.port;
    return this.port;
  }

  public dropAllConnectionsAbruptly(): void {
    this.activeSockets.forEach((sock) => {
      try {
        sock.destroy();
      } catch {
        // Ignorar
      }
    });
    this.activeSockets.clear();
  }

  public async stop(): Promise<void> {
    this.dropAllConnectionsAbruptly();
    await new Promise<void>((resolve) => {
      this.server.close(() => resolve());
    });
  }
}

async function measurePingSamples(
  room: Room,
  count: number,
  spacingMs: number
): Promise<{
  rtts: number[];
  minMs: number;
  avgMs: number;
  maxMs: number;
  jitterMs: number;
  lastPong: PvpPongMessage | null;
}> {
  const rtts: number[] = [];
  let lastPong: PvpPongMessage | null = null;
  let pendingResolve: (() => void) | null = null;

  const off = room.onMessage(
    PVP_SERVER_MESSAGES.PONG,
    (payload: PvpPongMessage) => {
      const rtt = Math.max(0, performance.now() - payload.clientTimeMs);
      rtts.push(rtt);
      lastPong = payload;
      if (pendingResolve) {
        const fn = pendingResolve;
        pendingResolve = null;
        fn();
      }
    }
  );

  for (let i = 0; i < count; i += 1) {
    const p = new Promise<void>((resolve) => {
      pendingResolve = resolve;
    });
    room.send(PVP_CLIENT_MESSAGES.PING, { clientTimeMs: performance.now() });
    await Promise.race([p, delay(1000)]);
    if (spacingMs > 0 && i < count - 1) {
      await delay(spacingMs);
    }
  }

  if (typeof off === 'function') {
    off();
  }

  assert.ok(rtts.length >= Math.floor(count * 0.8), 'Debe recibir respuestas PONG');
  let jitter = 0;
  for (let i = 1; i < rtts.length; i += 1) {
    const d = Math.abs(rtts[i] - rtts[i - 1]);
    jitter += (d - jitter) / 4;
  }
  const minMs = Math.min(...rtts);
  const maxMs = Math.max(...rtts);
  const avgMs = rtts.reduce((a, b) => a + b, 0) / rtts.length;

  return {
    rtts,
    minMs: Math.round(minMs * 10) / 10,
    avgMs: Math.round(avgMs * 10) / 10,
    maxMs: Math.round(maxMs * 10) / 10,
    jitterMs: Math.round(jitter * 10) / 10,
    lastPong,
  };
}

async function testClientReconcilerAndRemoteInterp(): Promise<void> {
  // Simulación determinista a 60 FPS cliente vs 30 Hz servidor con RTT 66 ms + jitter y Dash
  const engine = new PvpMatchEngine('reconciler_audit', {
    inputTimeoutMs: PVP_NETWORK_CONFIG.inputWatchdogTimeoutMs,
  });
  const p1 = engine.addParticipant({ sessionId: 'p1', name: 'P1', slotIndex: 0 });
  const p2 = engine.addParticipant({ sessionId: 'p2', name: 'P2', slotIndex: 1 });
  engine.startCountdown(true);
  p1.x = 500;
  p1.y = 800;
  p2.x = 1700;
  p2.y = 800;

  const movement = resolvePvpPredictionMovement(
    'STANDARD',
    INITIAL_PVP_UPGRADE_TIERS
  );
  const reconciler = new PvpLocalReconciler();
  const remoteBuffer = new PvpRemoteInterpolationBuffer();
  const pending: PvpPendingInputEntry[] = [];
  const localRender: PvpPredictedPose = {
    x: p1.x,
    y: p1.y,
    vx: 0,
    vy: 0,
    hullRotation: 0,
    aimAngle: 0,
  };
  const remoteRender: PvpPredictedPose = {
    x: p2.x,
    y: p2.y,
    vx: 0,
    vy: 0,
    hullRotation: Math.PI,
    aimAngle: Math.PI,
  };

  interface DelayedPatch {
    deliverAtMs: number;
    version: number;
    p1: {
      x: number;
      y: number;
      vx: number;
      vy: number;
      hullRotation: number;
      aimAngle: number;
      alive: boolean;
      lastProcessedInputSeq: number;
      dashBurstRemainingMs: number;
    };
    p2: {
      x: number;
      y: number;
      vx: number;
      vy: number;
      hullRotation: number;
      aimAngle: number;
      alive: boolean;
    };
  }

  const patchQueue: DelayedPatch[] = [];
  let patchVersion = 0;
  let latestDeliveredPatch: DelayedPatch | null = null;
  let seq = 0;
  let serverAccumMs = 0;
  let inputSendAccumMs = 0;
  let maxBackwardPullPx = 0;
  let remoteMaxJumpPx = 0;

  for (let frame = 0; frame < 240; frame += 1) {
    const dtMs = 16.6667;
    const nowMs = frame * dtMs;

    // Patrón de cambios bruscos de dirección + parada limpia
    let moveX = 0;
    let moveY = 0;
    if (frame < 50) moveX = 1;
    else if (frame < 95) {
      moveX = 0;
      moveY = -1;
    } else if (frame < 140) {
      moveX = -1;
      moveY = 0.5;
    } else if (frame < 170) {
      moveX = 0;
      moveY = 0;
    } else {
      moveX = 1;
      moveY = 0;
    }

    // Trigger Dash en frame 30
    let dashDir: { dirX: number; dirY: number } | undefined;
    if (frame === 30) {
      dashDir = reconciler.triggerDash(moveX, moveY, 0);
      engine.requestDash('p1', { moveX, moveY, aimAngle: 0 });
    }

    // Enviar input cada ~33ms (2 frames a 60 FPS)
    inputSendAccumMs += dtMs;
    if (inputSendAccumMs >= 33 || frame === 50 || frame === 95 || frame === 140) {
      const chunk = Math.min(60, inputSendAccumMs);
      inputSendAccumMs = 0;
      seq += 1;
      engine.setParticipantInput('p1', {
        seq,
        moveX,
        moveY,
        aimAngle: 0,
        firing: false,
      });
      pushPvpPendingInput(pending, {
        seq,
        moveX,
        moveY,
        aimAngle: 0,
        dtMs: chunk,
        dashDirX: dashDir?.dirX,
        dashDirY: dashDir?.dirY,
      });
    }

    // Movimiento continuo del rival remoto
    const oppMoveY = Math.sin(frame * 0.09);
    engine.setParticipantInput('p2', {
      seq: frame + 1,
      moveX: -0.4,
      moveY: oppMoveY,
      aimAngle: Math.PI,
      firing: false,
    });

    // Avanzar servidor a 30 Hz (33.33ms) y encolar patches con latencia variable (50-85 ms)
    serverAccumMs += dtMs;
    while (serverAccumMs >= PVP_FIXED_TICK_MS) {
      serverAccumMs -= PVP_FIXED_TICK_MS;
      engine.step(PVP_FIXED_TICK_MS);
      patchVersion += 1;
      // Simular un breve microcorte de 90 ms en el tick 35
      const netDelayMs =
        patchVersion === 35 ? 115 : 48 + ((patchVersion * 17) % 34);
      patchQueue.push({
        deliverAtMs: nowMs + netDelayMs,
        version: patchVersion,
        p1: {
          x: p1.x,
          y: p1.y,
          vx: p1.vx,
          vy: p1.vy,
          hullRotation: p1.hullRotation,
          aimAngle: p1.aimAngle,
          alive: p1.alive,
          lastProcessedInputSeq: p1.lastProcessedInputSeq,
          dashBurstRemainingMs: p1.dashBurstRemainingMs,
        },
        p2: {
          x: p2.x,
          y: p2.y,
          vx: p2.vx,
          vy: p2.vy,
          hullRotation: p2.hullRotation,
          aimAngle: p2.aimAngle,
          alive: p2.alive,
        },
      });
    }

    // Entregar patches llegados al cliente
    while (patchQueue.length > 0 && patchQueue[0].deliverAtMs <= nowMs) {
      latestDeliveredPatch = patchQueue.shift()!;
    }

    const prevLocalX = localRender.x;
    const prevRemoteX = remoteRender.x;
    const prevRemoteY = remoteRender.y;

    if (latestDeliveredPatch) {
      reconciler.update(
        localRender,
        latestDeliveredPatch.p1,
        latestDeliveredPatch.version,
        pending,
        moveX,
        moveY,
        0,
        dtMs,
        movement,
        true
      );
      remoteBuffer.pushSnapshot(
        nowMs,
        { ...latestDeliveredPatch.p2, lastProcessedInputSeq: 0 },
        latestDeliveredPatch.version
      );
      remoteBuffer.sample(nowMs, 18, dtMs, remoteRender);

      // Comprobar que al moverse constantemente a la derecha (frames 5..48) no hay retroceso brusco
      if (frame >= 5 && frame < 48) {
        const dx = localRender.x - prevLocalX;
        if (dx < 0) {
          maxBackwardPullPx = Math.max(maxBackwardPullPx, -dx);
        }
      }
      if (frame > 5) {
        const rJump = Math.hypot(
          remoteRender.x - prevRemoteX,
          remoteRender.y - prevRemoteY
        );
        if (rJump > remoteMaxJumpPx) remoteMaxJumpPx = rJump;
      }

      // Verificar que el rival extrapolado nunca atraviese bloques sólidos
      for (const blk of PVP_ARENA_COVER_BLOCKS) {
        const dist = Math.hypot(remoteRender.x - blk.x, remoteRender.y - blk.y);
        assert.ok(
          dist >= blk.radius + PVP_PLAYER_RADIUS - 3,
          `Rival interpolado/extrapolado no debe penetrar bloque sólido (dist=${dist.toFixed(1)})`
        );
      }
    }
  }

  const tel = reconciler.getTelemetry();
  assert.equal(
    tel.hardSnaps,
    0,
    `No debe haber hard snaps bajo latencia variable 48-82ms (snaps=${tel.hardSnaps})`
  );
  assert.ok(
    maxBackwardPullPx < 3.5,
    `No debe haber tirones hacia atrás durante movimiento sostenido (maxBackward=${maxBackwardPullPx.toFixed(2)}px)`
  );
  assert.ok(
    remoteMaxJumpPx < 35,
    `El rival interpolado no debe dar saltos bruscos (maxJump=${remoteMaxJumpPx.toFixed(1)}px)`
  );

  console.log(
    `[OK] Predicción patch-gated + Interpolación adaptativa: hardSnaps=${tel.hardSnaps}, correcciones=${tel.positionCorrections}, retrocesoMáx=${maxBackwardPullPx.toFixed(2)}px, saltoRivalMáx=${remoteMaxJumpPx.toFixed(1)}px, interpDelay=${remoteBuffer.getCurrentDelayMs()}ms`
  );
}

async function testEnduranceSimulation(): Promise<void> {
  const engine = new PvpMatchEngine('endurance_audit', {
    inputTimeoutMs: PVP_NETWORK_CONFIG.inputWatchdogTimeoutMs,
  });
  const p1 = engine.addParticipant({ sessionId: 'p1', name: 'EnduranceA', slotIndex: 0 });
  const p2 = engine.addParticipant({ sessionId: 'p2', name: 'EnduranceB', slotIndex: 1 });
  engine.startCountdown(true);

  const startWall = performance.now();
  const totalTicks = 1200; // 40 segundos de combate intenso simulado
  for (let tick = 1; tick <= totalTicks; tick += 1) {
    const phaseAngle = tick * 0.07;
    engine.setParticipantInput('p1', {
      seq: tick,
      moveX: Math.cos(phaseAngle),
      moveY: Math.sin(phaseAngle * 1.3),
      aimAngle: Math.atan2(p2.y - p1.y, p2.x - p1.x),
      firing: tick % 5 === 0,
    });
    engine.setParticipantInput('p2', {
      seq: tick,
      moveX: -Math.sin(phaseAngle * 0.8),
      moveY: Math.cos(phaseAngle),
      aimAngle: Math.atan2(p1.y - p2.y, p1.x - p2.x),
      firing: tick % 6 === 0,
    });
    if (tick % 90 === 0) engine.requestDash('p1');
    if (tick % 110 === 0) engine.requestAbility('p2');
    engine.step(PVP_FIXED_TICK_MS);

    assert.ok(
      Number.isFinite(p1.x) && Number.isFinite(p1.y) && Number.isFinite(p2.x) && Number.isFinite(p2.y),
      `Posiciones válidas sin NaN en tick ${tick}`
    );
    assert.ok(
      engine.projectiles.size <= 30,
      `Proyectiles acotados (actual: ${engine.projectiles.size})`
    );
  }
  const elapsedMs = performance.now() - startWall;
  const avgTickCpuMs = elapsedMs / totalTicks;
  assert.ok(
    avgTickCpuMs < 3,
    `El coste CPU por tick debe ser muy bajo (< 3 ms), medido: ${avgTickCpuMs.toFixed(3)} ms`
  );
  console.log(
    `[OK] Resistencia prolongada (${totalTicks} ticks / 40s simulados): tiempoCPU=${elapsedMs.toFixed(1)}ms (${avgTickCpuMs.toFixed(3)}ms/tick), kills=${p1.kills}-${p2.kills}, proyectilesActivos=${engine.projectiles.size}`
  );
}

async function runLiveColyseusNetworkAudit(): Promise<void> {
  const config = loadServerConfig();
  const app = createHttpApp(config);
  const httpServer = http.createServer(app);
  const { gameServer } = createColyseusServer({
    httpServer,
    gracefullyShutdown: false,
    greet: false,
  });

  await gameServer.listen(0, '127.0.0.1');
  const serverPort = (httpServer.address() as net.AddressInfo).port;

  // Proxy TCP para inyectar latencia variable/jitter y simular desconexión abrupta real
  const proxy = new LatencyJitterTcpProxy(serverPort);
  const proxyPort = await proxy.start();

  const directWs = `ws://127.0.0.1:${serverPort}`;
  const proxyWs = `ws://127.0.0.1:${proxyPort}`;

  let room1: Room | null = null;
  let room2: Room | null = null;

  try {
    const client1 = new Client(proxyWs);
    const client2 = new Client(directWs);

    // 1. Conectar 2 jugadores simultáneos
    room1 = await client1.joinOrCreate(PVP_ROOM_NAME, { name: 'PilotoProxy' });
    room2 = await client2.joinById(room1.roomId, { name: 'PilotoDirecto' });
    assert.equal(room1.roomId, room2.roomId, 'Ambos jugadores deben entrar a la misma sala 1v1');

    const combatEvents: PvpCombatEventPayload[] = [];
    room1.onMessage(PVP_SERVER_MESSAGES.COMBAT_EVENT, (evt: PvpCombatEventPayload) => {
      combatEvents.push(evt);
    });
    room2.onMessage(PVP_SERVER_MESSAGES.COMBAT_EVENT, () => {});
    room1.onMessage(PVP_SERVER_MESSAGES.PREP_LOBBY_STATE, () => {});
    room2.onMessage(PVP_SERVER_MESSAGES.PREP_LOBBY_STATE, () => {});

    const patchTimestamps: number[] = [];
    room1.onStateChange(() => {
      patchTimestamps.push(performance.now());
    });

    // Completar lobby de preparación de 15 s y avanzar cuenta atrás inicial de 3 s
    const serverRoom = PvpArenaRoom.getActiveRoomById(room1.roomId)!;
    const engine = serverRoom.getEngineForServerTest();
    await waitForCondition(
      () => engine.phase === 'PREPARING',
      4000,
      'PREPARING inicial'
    );
    room1.send(PVP_CLIENT_MESSAGES.PREP_READY, { ready: true });
    room2.send(PVP_CLIENT_MESSAGES.PREP_READY, { ready: true });
    await waitForCondition(
      () => engine.phase === 'COUNTDOWN',
      4000,
      'COUNTDOWN tras PREP_READY'
    );
    engine.countdownRemainingMs = 10;
    serverRoom.stepSimulation(PVP_FIXED_TICK_MS);

    await waitForCondition(
      () =>
        (room1?.state as RawRoomState | undefined)?.phase === 'IN_GAME' &&
        (room2?.state as RawRoomState | undefined)?.phase === 'IN_GAME',
      5000,
      'IN_GAME inicial'
    );

    // 2A. Medición real de latencia base (directa sin delay artificial)
    const baselineDirect = await measurePingSamples(room2, 10, 40);
    assert.ok(
      baselineDirect.lastPong && baselineDirect.lastPong.serverTickHz >= 24,
      `Tick rate del servidor debe rondar 30 Hz (medido: ${baselineDirect.lastPong?.serverTickHz})`
    );
    console.log(
      `[OK] Línea base directa (2 jugadores): RTT min=${baselineDirect.minMs}ms avg=${baselineDirect.avgMs}ms max=${baselineDirect.maxMs}ms jitter=${baselineDirect.jitterMs}ms serverTickHz=${baselineDirect.lastPong?.serverTickHz}Hz`
    );

    // 2B. Medición bajo latencia variable y jitter reales vía proxy TCP (25-65 ms por sentido => ~50-130 ms RTT)
    proxy.minDelayMs = 25;
    proxy.maxDelayMs = 65;
    const degradedNet = await measurePingSamples(room1, 10, 60);
    assert.ok(
      degradedNet.avgMs >= 45,
      `Proxy debe inyectar latencia real medible (avg=${degradedNet.avgMs}ms)`
    );
    console.log(
      `[OK] Red con latencia variable/jitter real: RTT min=${degradedNet.minMs}ms avg=${degradedNet.avgMs}ms max=${degradedNet.maxMs}ms jitter=${degradedNet.jitterMs}ms`
    );

    // 3. Ráfaga de paquetes atrasados / fuera de orden / duplicados tras soltar controles
    proxy.minDelayMs = 0;
    proxy.maxDelayMs = 0;
    let seq1 = 1;
    for (let i = 0; i < 8; i += 1) {
      room1.send(PVP_CLIENT_MESSAGES.INPUT, {
        seq: seq1,
        moveX: 1,
        moveY: 0,
        aimAngle: 0,
        firing: false,
      });
      seq1 += 1;
      await delay(30);
    }

    await waitForCondition(
      () => {
        const p = (room1?.state as RawRoomState).players.get(room1!.sessionId);
        return Boolean(p && p.vx > 80);
      },
      3000,
      'tanque P1 acelerando'
    );

    // Soltar controles (stop explícito seq=9)
    const stopSeq = seq1;
    room1.send(PVP_CLIENT_MESSAGES.INPUT, {
      seq: stopSeq,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: false,
    });
    seq1 += 1;

    // Inyectar inmediatamente paquetes viejos, fuera de orden, duplicados y seq=0 + ability hint viejo
    for (const staleSeq of [2, 5, stopSeq, 0, 7, 3]) {
      room1.send(PVP_CLIENT_MESSAGES.INPUT, {
        seq: staleSeq,
        moveX: 1,
        moveY: 0,
        aimAngle: 1.2,
        firing: true,
      });
    }
    room1.send(PVP_CLIENT_MESSAGES.ABILITY, {
      seq: 3,
      moveX: 1,
      moveY: 0,
      aimAngle: 1.5,
    });

    await delay(550);
    const p1AfterStale = (room1.state as RawRoomState).players.get(room1.sessionId)!;
    assert.ok(
      Math.hypot(p1AfterStale.vx, p1AfterStale.vy) < 5,
      `Paquetes atrasados/duplicados NUNCA deben reactivar el tanque tras soltar controles (vx=${p1AfterStale.vx.toFixed(1)}, vy=${p1AfterStale.vy.toFixed(1)})`
    );
    const pongAfterStale = await measurePingSamples(room1, 2, 20);
    assert.ok(
      (pongAfterStale.lastPong?.staleInputsDiscarded ?? 0) >= 5,
      `El servidor debe contabilizar entradas antiguas descartadas (actual=${pongAfterStale.lastPong?.staleInputsDiscarded})`
    );
    console.log(
      `[OK] Paquetes atrasados/duplicados/fuera de orden: tanque detenido (v=${Math.hypot(p1AfterStale.vx, p1AfterStale.vy).toFixed(1)}px/s), staleInputsDiscarded=${pongAfterStale.lastPong?.staleInputsDiscarded}`
    );

    // 4. Liberación durante pérdida temporal de conexión (watchdog de seguridad 350 ms)
    room1.send(PVP_CLIENT_MESSAGES.INPUT, {
      seq: seq1,
      moveX: 0,
      moveY: 1,
      aimAngle: Math.PI / 2,
      firing: false,
    });
    seq1 += 1;
    await waitForCondition(
      () => {
        const p = (room1?.state as RawRoomState).players.get(room1!.sessionId);
        return Boolean(p && p.vy > 60);
      },
      2500,
      'tanque P1 moviéndose antes de silencio'
    );

    // Simular pérdida total del paquete de liberación (no enviamos nada durante 900 ms)
    await delay(900);
    const p1AfterTimeout = (room1.state as RawRoomState).players.get(room1.sessionId)!;
    assert.ok(
      Math.hypot(p1AfterTimeout.vx, p1AfterTimeout.vy) < 5,
      `El watchdog del servidor (350ms) debe detener el tanque si se pierden los paquetes de parada (vx=${p1AfterTimeout.vx.toFixed(1)}, vy=${p1AfterTimeout.vy.toFixed(1)})`
    );
    const xFrozen1 = p1AfterTimeout.x;
    const yFrozen1 = p1AfterTimeout.y;
    await delay(250);
    const p1AfterFreezeCheck = (room1.state as RawRoomState).players.get(room1.sessionId)!;
    assert.ok(
      Math.hypot(p1AfterFreezeCheck.x - xFrozen1, p1AfterFreezeCheck.y - yFrozen1) < 1,
      'Tras el freno watchdog, la posición debe permanecer completamente estable'
    );
    const pongAfterWatchdog = await measurePingSamples(room1, 2, 20);
    assert.ok(
      (pongAfterWatchdog.lastPong?.inputTimeoutStops ?? 0) >= 1,
      `inputTimeoutStops debe registrar la parada de seguridad (actual=${pongAfterWatchdog.lastPong?.inputTimeoutStops})`
    );
    console.log(
      `[OK] Corte temporal / stop perdido: freno watchdog activado (inputTimeoutStops=${pongAfterWatchdog.lastPong?.inputTimeoutStops}, vFinal=${Math.hypot(p1AfterTimeout.vx, p1AfterTimeout.vy).toFixed(1)}px/s)`
    );

    // 5. Cambios rápidos + ráfaga de 115 msg/s (excediendo rate limit) + parada inmediata (bypass garantizado)
    for (let i = 0; i < 115; i += 1) {
      const dir = i % 2 === 0 ? 1 : -1;
      room1.send(PVP_CLIENT_MESSAGES.INPUT, {
        seq: seq1,
        moveX: dir * 0.9,
        moveY: 0,
        aimAngle: 0,
        firing: false,
      });
      seq1 += 1;
    }
    // Enviar parada justo después de saturar el limitador
    room1.send(PVP_CLIENT_MESSAGES.INPUT, {
      seq: seq1,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: false,
    });
    seq1 += 1;
    await delay(500);
    const p1AfterBurstStop = (room1.state as RawRoomState).players.get(room1.sessionId)!;
    assert.ok(
      Math.hypot(p1AfterBurstStop.vx, p1AfterBurstStop.vy) < 5,
      `El paquete de parada (0,0) nunca debe quedar bloqueado por el rate limiter (vx=${p1AfterBurstStop.vx.toFixed(1)})`
    );
    console.log(
      `[OK] Ráfaga rápida + bypass de parada en rate-limiter: tanque detenido limpiamente (v=${Math.hypot(p1AfterBurstStop.vx, p1AfterBurstStop.vy).toFixed(1)}px/s)`
    );

    // 6. Desconexión abrupta (no consentida) + Reconexión automática nativa Colyseus 0.18 (onDrop -> onReconnect)
    const reconnectToken = room1.reconnectionToken;
    assert.ok(reconnectToken, 'La sala debe entregar reconnectionToken válido');

    let droppedEventCount = 0;
    let reconnectedEventCount = 0;
    room1.onDrop(() => {
      droppedEventCount += 1;
    });
    room1.onReconnect(() => {
      reconnectedEventCount += 1;
    });

    // Empezar movimiento y cortar abruptamente la conexión TCP del proxy
    room1.send(PVP_CLIENT_MESSAGES.INPUT, {
      seq: seq1,
      moveX: 1,
      moveY: 0,
      aimAngle: 0,
      firing: false,
    });
    seq1 += 1;
    await delay(120);

    // Cortar el socket TCP para provocar un microcorte real de red (no consentido)
    proxy.dropAllConnectionsAbruptly();
    await waitForCondition(
      () => droppedEventCount >= 1,
      4000,
      'detección de onDrop en room1'
    );

    // Verificar desde room2 que la partida sigue IN_GAME (no forfeit) y que P1 frenó inmediatamente
    const r2StateDuringDrop = room2.state as RawRoomState;
    assert.equal(
      r2StateDuringDrop.phase,
      'IN_GAME',
      'La partida debe mantenerse IN_GAME durante la ventana de gracia de reconexión'
    );
    const p1SeenByR2 = r2StateDuringDrop.players.get(room1.sessionId)!;
    assert.ok(
      Math.hypot(p1SeenByR2.vx, p1SeenByR2.vy) < 280,
      `El tanque desconectado debe desacelerar de inmediato al soltar input en onDrop`
    );

    // Esperar a que la reconexión automática nativa (onReconnect) restablezca la sesión
    await waitForCondition(
      () =>
        reconnectedEventCount >= 1 &&
        Boolean(
          (room2?.state as RawRoomState).players.get(room1!.sessionId)?.connected
        ),
      6000,
      'reconexión automática nativa (onReconnect) de P1'
    );

    // Verificar que al reconectar sin pulsar nada, el tanque queda completamente detenido
    await delay(350);
    const p1RightAfterReconnect = (room1.state as RawRoomState).players.get(
      room1.sessionId
    )!;
    assert.ok(
      Math.hypot(p1RightAfterReconnect.vx, p1RightAfterReconnect.vy) < 5,
      `Al reconectar sin pulsar teclas el tanque debe estar en reposo (vx=${p1RightAfterReconnect.vx.toFixed(1)}, vy=${p1RightAfterReconnect.vy.toFixed(1)})`
    );

    // Reanudar control normal tras reconexión sin saltos ni bloqueos
    seq1 += 5;
    const xBeforeResume = p1RightAfterReconnect.x;
    for (let i = 0; i < 6; i += 1) {
      room1.send(PVP_CLIENT_MESSAGES.INPUT, {
        seq: seq1,
        moveX: 0,
        moveY: -1,
        aimAngle: -Math.PI / 2,
        firing: false,
      });
      seq1 += 1;
      await delay(35);
    }
    room1.send(PVP_CLIENT_MESSAGES.INPUT, {
      seq: seq1,
      moveX: 0,
      moveY: 0,
      aimAngle: -Math.PI / 2,
      firing: false,
    });
    seq1 += 1;
    await delay(450);
    const p1AfterReconnect = (room1.state as RawRoomState).players.get(room1.sessionId)!;
    assert.ok(
      Number.isFinite(p1AfterReconnect.x) &&
        Math.abs(p1AfterReconnect.x - xBeforeResume) < 60 &&
        Math.hypot(p1AfterReconnect.vx, p1AfterReconnect.vy) < 5,
      'Tras reconectar, el tanque debe recuperar control preciso y detenerse limpiamente'
    );
    console.log(
      `[OK] Desconexión abrupta + Reconexión automática: onDrop=${droppedEventCount}, onReconnect=${reconnectedEventCount}, partida preservada (IN_GAME), freno en corte y control recuperado`
    );

    // 7. Combate real (disparos, colisiones y daño) bajo red degradada (30-75 ms delay + 15% pérdida de inputs)
    proxy.minDelayMs = 15;
    proxy.maxDelayMs = 40;
    let shotsSent = 0;
    let droppedSimulatedInputs = 0;
    const p1CombatEvents: PvpCombatEventPayload[] = [];
    room1.onMessage(PVP_SERVER_MESSAGES.COMBAT_EVENT, (evt: PvpCombatEventPayload) => {
      p1CombatEvents.push(evt);
    });

    for (let step = 0; step < 30; step += 1) {
      const s = room1.state as RawRoomState;
      const me = s.players.get(room1.sessionId);
      const foe = s.players.get(room2.sessionId);
      if (me && foe) {
        const aim = Math.atan2(foe.y - me.y, foe.x - me.x);
        // Simular 15% de pérdida de paquetes de entrada
        if (step % 7 === 0) {
          droppedSimulatedInputs += 1;
        } else {
          room1.send(PVP_CLIENT_MESSAGES.INPUT, {
            seq: seq1,
            moveX: step < 15 ? 0.5 : 0,
            moveY: step % 2 === 0 ? 0.4 : -0.4,
            aimAngle: aim,
            firing: true,
          });
          shotsSent += 1;
          seq1 += 1;
        }
      }
      await delay(45);
    }
    // Parada final limpia
    room1.send(PVP_CLIENT_MESSAGES.INPUT, {
      seq: seq1,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      firing: false,
    });
    await delay(450);

    const shotEventsCount = p1CombatEvents.filter((e) => e.kind === 'SHOT').length;
    assert.ok(
      shotEventsCount >= 3,
      `Deben registrarse disparos autoritativos bajo red degradada (eventos SHOT=${shotEventsCount})`
    );
    const p1PostCombat = (room1.state as RawRoomState).players.get(room1.sessionId)!;
    assert.ok(
      Math.hypot(p1PostCombat.vx, p1PostCombat.vy) < 5,
      'Al finalizar el tiroteo bajo red degradada el tanque debe quedar detenido'
    );

    // Verificar tasa de recepción de estado medida durante el tramo en vivo
    assert.equal(PVP_PATCH_RATE_MS, 33);
    const totalPatches = patchTimestamps.length;
    assert.ok(totalPatches >= 25, `Debe haber recepción continua de parches (recibidos=${totalPatches})`);

    console.log(
      `[OK] Combate bajo red degradada (30-80ms RTT + 15% pérdida inputs): inputsEnviados=${shotsSent}, inputsPerdidosSim=${droppedSimulatedInputs}, eventosSHOT=${shotEventsCount}, eventosTotales=${combatEvents.length + p1CombatEvents.length}`
    );
  } finally {
    if (room1) {
      try {
        await room1.leave(true);
      } catch {
        // Ignorar
      }
    }
    if (room2) {
      try {
        await room2.leave(true);
      } catch {
        // Ignorar
      }
    }
    await proxy.stop();
    await gameServer.gracefullyShutdown(false);
    await new Promise<void>((resolve) => {
      httpServer.close(() => resolve());
    });
  }
}

async function main(): Promise<void> {
  console.log('=== GEOMETRIC ARENA — AUDITORÍA DE RED PVP ONLINE ===');
  await testClientReconcilerAndRemoteInterp();
  await testEnduranceSimulation();
  await runLiveColyseusNetworkAudit();
  console.log('=== TODAS LAS PRUEBAS DE AUDITORÍA DE RED PVP PASARON ===');
  process.exit(0);
}

main().catch((err) => {
  console.error('[FAIL] Error en auditoría de red PVP:', err);
  process.exit(1);
});
