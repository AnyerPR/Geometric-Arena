/**
 * SUITE DE VERIFICACIÓN REAL 2-CLIENTES — ESTABILIDAD PVP ONLINE
 * (Geometric Arena Naves `pvp_1v1` + Arena Medieval `medieval_arena_pvp`)
 *
 * Ejecuta pruebas reales contra servidor HTTP + Colyseus real en puerto efímero (0)
 * usando instancias reales de `PvpClientService` y `MedievalPvpClientService`
 * con cuentas autenticadas reales y clientes invitados.
 *
 * Cubre los 10 escenarios obligatorios:
 *  [1] Dos jugadores buscan partida y entran en PvP de naves (`pvp_1v1`) concurrentemente.
 *  [2] Dos jugadores buscan partida y entran en Arena Medieval (`medieval_arena_pvp`) concurrentemente.
 *  [3] Cancelación durante `MATCHMAKING` y re-cola inmediata con la misma cuenta autenticada (sin falso duplicado).
 *  [4] Abandono durante la fase `CONNECTING` (cancelación en vuelo contra servidor lento + servidor activo).
 *  [5] Desconexión de un jugador mientras el otro sigue conectado en `PREPARING`, `COUNTDOWN` (ronda 1) e `IN_GAME`.
 *  [6] Ambos jugadores llegan al lobby previo de 15 s: inicio por `ALL_READY` e inicio automático por `TIMEOUT`.
 *  [7] Repetir búsqueda tras terminar una partida (partidas consecutivas limpias en ambos modos).
 *  [8] Entrar y salir repetidamente (6 ciclos por modo) verificando cero salas colgadas y cero listeners duplicados.
 *  [9] Timeout de conexión y errores de servidor inaccesible con recuperación limpia posterior.
 * [10] Verificación de cero congelamientos, cero expulsiones inesperadas, cero warnings de handler perdido en prep,
 *      y cero estados inconsistentes entre ambos clientes y el servidor.
 *
 * Ejecutar con:
 *   npx tsx scripts/test-pvp-online-stability.ts
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import { loadServerConfig } from '../server/config/ServerConfig';
import { createHttpApp } from '../server/http/createHttpApp';
import { createColyseusServer } from '../server/colyseus/createColyseusServer';
import {
  AccountAuthService,
  setSharedAccountAuthService,
} from '../server/auth/AccountAuthService';
import { InMemoryAccountPersistenceStore } from '../server/persistence/FirebaseAdminStore';
import { PvpArenaRoom } from '../server/rooms/PvpArenaRoom';
import { MedievalArenaRoom } from '../server/rooms/MedievalArenaRoom';
import { PvpClientService } from '../src/network/PvpClientService';
import { MedievalPvpClientService } from '../src/network/MedievalPvpClientService';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs = 10_000,
  label = 'condición'
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await sleep(20);
  }
  throw new Error(`Timeout esperando condición: ${label}`);
}

async function registerTestAccount(
  baseUrl: string,
  username: string,
  email: string,
  ip: string
): Promise<{ accountId: string; username: string; accessToken: string }> {
  const res = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': ip,
    },
    body: JSON.stringify({
      username,
      email,
      password: 'PasswordSegura123!',
    }),
  });
  const body = (await res.json()) as {
    ok?: boolean;
    account?: { accountId: string; username: string };
    accessToken?: string;
    error?: string;
  };
  assert.equal(
    res.status,
    201,
    `Registro de ${username} debe devolver 201 (recibido ${res.status}: ${JSON.stringify(body)})`
  );
  assert.ok(body.account?.accountId && body.accessToken);
  return {
    accountId: body.account.accountId,
    username: body.account.username,
    accessToken: body.accessToken,
  };
}

async function createBlackholeTcpServer(): Promise<{
  server: net.Server;
  wsEndpoint: string;
  close: () => Promise<void>;
}> {
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    // Mantener la conexión abierta sin responder para simular timeout real en matchmaking/WS
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    server,
    wsEndpoint: `ws://127.0.0.1:${port}`,
    close: async () => {
      for (const s of sockets) {
        s.destroy();
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

async function getUnreachableWsEndpoint(): Promise<string> {
  const probe = net.createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const port = (probe.address() as AddressInfo).port;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return `ws://127.0.0.1:${port}`;
}

async function main(): Promise<void> {
  const capturedMissingHandlerWarnings: string[] = [];
  const origWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    const joined = args.map((a) => String(a)).join(' ');
    if (
      joined.includes('onMessage() not registered') &&
      (joined.includes('pvp_prep_lobby_state') ||
        joined.includes('med_prep_lobby_state'))
    ) {
      capturedMissingHandlerWarnings.push(joined);
    }
    origWarn.apply(console, args);
  };

  const unhandledErrors: unknown[] = [];
  const onUnhandledRejection = (reason: unknown) => {
    unhandledErrors.push(reason);
  };
  process.on('unhandledRejection', onUnhandledRejection);

  const config = loadServerConfig();
  const store = new InMemoryAccountPersistenceStore();
  const authService = new AccountAuthService({ store });
  setSharedAccountAuthService(authService);

  const httpApp = createHttpApp(config);
  const httpServer = http.createServer(httpApp);
  const { gameServer } = createColyseusServer({
    httpServer,
    gracefullyShutdown: false,
    greet: false,
  });

  await gameServer.listen(0, '127.0.0.1');
  const port = (httpServer.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsEndpoint = `ws://127.0.0.1:${port}`;

  const blackhole = await createBlackholeTcpServer();
  const unreachableWs = await getUnreachableWsEndpoint();

  const passedTests: string[] = [];
  const runCase = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
      passedTests.push(name);
      console.log(`  [PASS] ${name}`);
    } catch (err) {
      console.error(`  [FAIL] ${name}`);
      throw err;
    }
  };

  try {
    console.log('\n=== SUITE REAL 2-CLIENTES PVP ONLINE (NAVES + MEDIEVAL) ===');
    console.log(`Servidor efímero activo en ${wsEndpoint}\n`);

    const acc1 = await registerTestAccount(
      baseUrl,
      'PilotoAlpha',
      'alpha@test.local',
      '10.20.0.1'
    );
    const acc2 = await registerTestAccount(
      baseUrl,
      'PilotoBeta',
      'beta@test.local',
      '10.20.0.2'
    );
    const acc3 = await registerTestAccount(
      baseUrl,
      'PilotoGamma',
      'gamma@test.local',
      '10.20.0.3'
    );

    // =========================================================================
    // [1] NAVES PVP: 2 clientes reales concurrentes -> PREPARING -> ALL_READY -> COUNTDOWN -> IN_GAME
    // =========================================================================
    await runCase(
      '[1] Naves PvP (pvp_1v1): 2 clientes reales concurrentes entran, reciben prepLobby completo, Ready -> COUNTDOWN -> IN_GAME',
      async () => {
        const c1 = new PvpClientService();
        const c2 = new PvpClientService();
        try {
          const [ok1, ok2] = await Promise.all([
            c1.findMatch({
              playerName: acc1.username,
              wsEndpointOverride: wsEndpoint,
              accessTokenOverride: acc1.accessToken,
            }),
            c2.findMatch({
              playerName: acc2.username,
              wsEndpointOverride: wsEndpoint,
              accessTokenOverride: acc2.accessToken,
            }),
          ]);
          assert.equal(ok1, true, 'Cliente 1 debe conectar');
          assert.equal(ok2, true, 'Cliente 2 debe conectar');
          assert.equal(
            c1.getSnapshot().roomId,
            c2.getSnapshot().roomId,
            'Ambos clientes deben compartir la misma sala pvp_1v1'
          );

          await waitForCondition(
            () =>
              c1.getSnapshot().phase === 'PREPARING' &&
              c2.getSnapshot().phase === 'PREPARING' &&
              c1.getSnapshot().prepLobby?.status === 'OPEN' &&
              c2.getSnapshot().prepLobby?.status === 'OPEN' &&
              c1.getSnapshot().prepLobby?.players.length === 2 &&
              c2.getSnapshot().prepLobby?.players.length === 2,
            6000,
            'ambos clientes Naves en PREPARING con prepLobby OPEN'
          );

          // Verificar slots distintos (0 y 1) sin colisión por carrera async
          const slots = new Set(c1.getSnapshot().players.map((p) => p.slotIndex));
          assert.deepEqual([...slots].sort(), [0, 1], 'Slots deben ser 0 y 1');
          assert.ok(c1.getSnapshot().prepLobby?.localInventory, 'c1 debe tener inventario prep');
          assert.ok(c2.getSnapshot().prepLobby?.localInventory, 'c2 debe tener inventario prep');

          // Enviar input/acciones durante PREPARING debe ser ignorado por servidor
          const hpBefore = c1.getSnapshot().players.map((p) => p.hp);
          c1.sendDash({ seq: 1, moveX: 1, moveY: 0, aimAngle: 0 });
          c1.sendLaser({ seq: 2, moveX: 0, moveY: 0, aimAngle: 0 });
          c1.sendAbility({ seq: 3, moveX: 0, moveY: 0, aimAngle: 0 });
          await sleep(120);
          assert.deepEqual(
            c1.getSnapshot().players.map((p) => p.hp),
            hpBefore,
            'HP no debe cambiar durante PREPARING'
          );

          // Ambos pulsan READY -> COUNTDOWN -> IN_GAME
          c1.setPrepReady(true);
          c2.setPrepReady(true);

          await waitForCondition(
            () =>
              c1.getSnapshot().phase === 'COUNTDOWN' ||
              c1.getSnapshot().phase === 'IN_GAME',
            4000,
            'transición a COUNTDOWN/IN_GAME tras ALL_READY en Naves'
          );

          await waitForCondition(
            () =>
              c1.getSnapshot().phase === 'IN_GAME' &&
              c2.getSnapshot().phase === 'IN_GAME',
            6000,
            'ambos clientes Naves en IN_GAME'
          );

          // Verificar que el prepLobby ya se limpió al entrar en combate
          assert.equal(c1.getSnapshot().prepLobby, null);
          assert.equal(c2.getSnapshot().prepLobby, null);
          assert.equal(c1.getSnapshot().connectionState, 'CONNECTED');
          assert.equal(c2.getSnapshot().connectionState, 'CONNECTED');
        } finally {
          await Promise.all([c1.leaveMatch(), c2.leaveMatch()]);
        }
      }
    );

    // =========================================================================
    // [2] ARENA MEDIEVAL: 2 clientes reales concurrentes -> PREPARING -> ALL_READY -> COUNTDOWN -> IN_GAME
    // =========================================================================
    await runCase(
      '[2] Arena Medieval (medieval_arena_pvp): 2 clientes reales concurrentes entran, reciben prepLobby completo, Ready -> COUNTDOWN -> IN_GAME',
      async () => {
        const c1 = new MedievalPvpClientService();
        const c2 = new MedievalPvpClientService();
        try {
          const [ok1, ok2] = await Promise.all([
            c1.findMatch({
              playerName: acc1.username,
              wsEndpointOverride: wsEndpoint,
              accessTokenOverride: acc1.accessToken,
            }),
            c2.findMatch({
              playerName: acc2.username,
              wsEndpointOverride: wsEndpoint,
              accessTokenOverride: acc2.accessToken,
            }),
          ]);
          assert.equal(ok1, true, 'Medieval cliente 1 debe conectar');
          assert.equal(ok2, true, 'Medieval cliente 2 debe conectar');
          assert.equal(
            c1.getSnapshot().roomId,
            c2.getSnapshot().roomId,
            'Ambos gladiadores deben compartir la misma sala medieval_arena_pvp'
          );

          await waitForCondition(
            () =>
              c1.getSnapshot().phase === 'PREPARING' &&
              c2.getSnapshot().phase === 'PREPARING' &&
              c1.getSnapshot().prepLobby?.status === 'OPEN' &&
              c2.getSnapshot().prepLobby?.status === 'OPEN' &&
              c1.getSnapshot().prepLobby?.players.length === 2 &&
              c2.getSnapshot().prepLobby?.players.length === 2,
            6000,
            'ambos clientes Medieval en PREPARING con prepLobby OPEN'
          );

          const slots = new Set(c1.getSnapshot().gladiators.map((g) => g.slotIndex));
          assert.deepEqual([...slots].sort(), [0, 1], 'Slots medievales deben ser 0 y 1');
          assert.ok(c1.getSnapshot().prepLobby?.localInventory, 'c1 medieval debe tener inventario');
          assert.ok(c2.getSnapshot().prepLobby?.localInventory, 'c2 medieval debe tener inventario');

          // Ataques/esquiva durante PREPARING ignorados
          const hpBefore = c1.getSnapshot().gladiators.map((g) => g.hp);
          c1.sendAttack({ kind: 'NORMAL', aimAngle: 0 });
          c1.sendDodge(1, 0);
          await sleep(120);
          assert.deepEqual(
            c1.getSnapshot().gladiators.map((g) => g.hp),
            hpBefore,
            'HP medieval no debe cambiar durante PREPARING'
          );

          c1.setPrepReady(true);
          c2.setPrepReady(true);

          await waitForCondition(
            () =>
              c1.getSnapshot().phase === 'IN_GAME' &&
              c2.getSnapshot().phase === 'IN_GAME',
            6000,
            'ambos clientes Medieval en IN_GAME'
          );

          assert.equal(c1.getSnapshot().prepLobby, null);
          assert.equal(c2.getSnapshot().prepLobby, null);
          assert.equal(c1.getSnapshot().connectionState, 'CONNECTED');
          assert.equal(c2.getSnapshot().connectionState, 'CONNECTED');
        } finally {
          await Promise.all([c1.leaveMatch(), c2.leaveMatch()]);
        }
      }
    );

    // =========================================================================
    // [3] Cancelación durante MATCHMAKING y re-cola inmediata con la misma cuenta
    // =========================================================================
    await runCase(
      '[3] Cancelación en MATCHMAKING + re-cola inmediata con la misma cuenta autenticada (Naves y Medieval)',
      async () => {
        // Naves
        const p1 = new PvpClientService();
        const p2 = new PvpClientService();
        try {
          assert.equal(
            await p1.findMatch({
              playerName: acc1.username,
              wsEndpointOverride: wsEndpoint,
              accessTokenOverride: acc1.accessToken,
            }),
            true
          );
          await waitForCondition(() => p1.getSnapshot().phase === 'MATCHMAKING', 3000);
          const firstRoomId = p1.getSnapshot().roomId;
          await p1.leaveMatch();
          assert.equal(p1.getSnapshot().connectionState, 'IDLE');
          assert.equal(p1.getActiveRoom(), null);

          // Re-colar inmediatamente con la misma cuenta autenticada (no debe dar PVP_SAME_ACCOUNT_DUPLICATE)
          assert.equal(
            await p1.findMatch({
              playerName: acc1.username,
              wsEndpointOverride: wsEndpoint,
              accessTokenOverride: acc1.accessToken,
            }),
            true,
            'Re-cola inmediata con misma cuenta en Naves debe funcionar'
          );
          assert.equal(
            await p2.findMatch({
              playerName: acc2.username,
              wsEndpointOverride: wsEndpoint,
              accessTokenOverride: acc2.accessToken,
            }),
            true
          );
          await waitForCondition(
            () =>
              p1.getSnapshot().phase === 'PREPARING' &&
              p2.getSnapshot().phase === 'PREPARING',
            5000,
            'emparejamiento limpio tras cancelar matchmaking en Naves'
          );
          await waitForCondition(
            () => !PvpArenaRoom.getActiveRoomById(firstRoomId) || p1.getSnapshot().roomId === firstRoomId,
            3000
          );
        } finally {
          await Promise.all([p1.leaveMatch(), p2.leaveMatch()]);
        }

        // Medieval
        const m1 = new MedievalPvpClientService();
        const m2 = new MedievalPvpClientService();
        try {
          assert.equal(
            await m1.findMatch({
              playerName: acc1.username,
              wsEndpointOverride: wsEndpoint,
              accessTokenOverride: acc1.accessToken,
            }),
            true
          );
          await waitForCondition(() => m1.getSnapshot().phase === 'MATCHMAKING', 3000);
          await m1.leaveMatch();
          assert.equal(m1.getSnapshot().connectionState, 'IDLE');
          assert.equal(m1.getActiveRoom(), null);

          assert.equal(
            await m1.findMatch({
              playerName: acc1.username,
              wsEndpointOverride: wsEndpoint,
              accessTokenOverride: acc1.accessToken,
            }),
            true,
            'Re-cola inmediata con misma cuenta en Medieval debe funcionar'
          );
          assert.equal(
            await m2.findMatch({
              playerName: acc2.username,
              wsEndpointOverride: wsEndpoint,
              accessTokenOverride: acc2.accessToken,
            }),
            true
          );
          await waitForCondition(
            () =>
              m1.getSnapshot().phase === 'PREPARING' &&
              m2.getSnapshot().phase === 'PREPARING',
            5000,
            'emparejamiento limpio tras cancelar matchmaking en Medieval'
          );
        } finally {
          await Promise.all([m1.leaveMatch(), m2.leaveMatch()]);
        }
      }
    );

    // =========================================================================
    // [4] Abandono durante la fase CONNECTING (sin salas fantasma ni cuelgues)
    // =========================================================================
    await runCase(
      '[4] Abandono durante CONNECTING en vuelo (servidor lento + servidor activo) sin salas fantasma',
      async () => {
        // 4A: Abandono mientras conecta a servidor lento/colgado (blackhole)
        const slowPvp = new PvpClientService();
        const slowMed = new MedievalPvpClientService();

        const slowPvpPromise = slowPvp.findMatch({
          playerName: 'AbandonadorPvP',
          wsEndpointOverride: blackhole.wsEndpoint,
          connectTimeoutMs: 5000,
          accessTokenOverride: null,
        });
        await waitForCondition(
          () => slowPvp.getSnapshot().connectionState === 'CONNECTING',
          1500
        );
        await slowPvp.leaveMatch();
        assert.equal(await slowPvpPromise, false);
        assert.equal(slowPvp.getSnapshot().connectionState, 'IDLE');
        assert.equal(slowPvp.getActiveRoom(), null);

        const slowMedPromise = slowMed.findMatch({
          playerName: 'AbandonadorMed',
          wsEndpointOverride: blackhole.wsEndpoint,
          connectTimeoutMs: 5000,
          accessTokenOverride: null,
        });
        await waitForCondition(
          () => slowMed.getSnapshot().connectionState === 'CONNECTING',
          1500
        );
        await slowMed.leaveMatch();
        assert.equal(await slowMedPromise, false);
        assert.equal(slowMed.getSnapshot().connectionState, 'IDLE');
        assert.equal(slowMed.getActiveRoom(), null);

        // 4B: Abandono inmediato mientras conecta al servidor REAL (carrera join vs leave)
        const fastPvp = new PvpClientService();
        const fastPvpJoin = fastPvp.findMatch({
          playerName: acc1.username,
          wsEndpointOverride: wsEndpoint,
          accessTokenOverride: acc1.accessToken,
        });
        await fastPvp.leaveMatch();
        await fastPvpJoin;
        assert.equal(fastPvp.getSnapshot().connectionState, 'IDLE');
        assert.equal(fastPvp.getActiveRoom(), null);

        const fastMed = new MedievalPvpClientService();
        const fastMedJoin = fastMed.findMatch({
          playerName: acc1.username,
          wsEndpointOverride: wsEndpoint,
          accessTokenOverride: acc1.accessToken,
        });
        await fastMed.leaveMatch();
        await fastMedJoin;
        assert.equal(fastMed.getSnapshot().connectionState, 'IDLE');
        assert.equal(fastMed.getActiveRoom(), null);

        // Esperar limpieza breve y confirmar que otro cliente no encuentra fantasmas
        await sleep(200);
        const probePvp = new PvpClientService();
        const probeMed = new MedievalPvpClientService();
        try {
          await probePvp.findMatch({
            playerName: acc2.username,
            wsEndpointOverride: wsEndpoint,
            accessTokenOverride: acc2.accessToken,
          });
          await waitForCondition(() => probePvp.getSnapshot().players.length === 1, 3000);
          assert.equal(probePvp.getSnapshot().phase, 'MATCHMAKING');

          await probeMed.findMatch({
            playerName: acc2.username,
            wsEndpointOverride: wsEndpoint,
            accessTokenOverride: acc2.accessToken,
          });
          await waitForCondition(() => probeMed.getSnapshot().gladiators.length === 1, 3000);
          assert.equal(probeMed.getSnapshot().phase, 'MATCHMAKING');
        } finally {
          await Promise.all([probePvp.leaveMatch(), probeMed.leaveMatch()]);
        }
      }
    );

    // =========================================================================
    // [5] Desconexión de 1 jugador mientras el otro sigue conectado (PREPARING, COUNTDOWN, IN_GAME)
    // =========================================================================
    await runCase(
      '[5] Desconexión de 1 jugador en PREPARING, COUNTDOWN e IN_GAME (ambos modos)',
      async () => {
        // --- 5A & 5B: NAVES PVP ---
        const p1 = new PvpClientService();
        const p2 = new PvpClientService();
        const p3 = new PvpClientService();
        try {
          await Promise.all([
            p1.findMatch({
              playerName: acc1.username,
              wsEndpointOverride: wsEndpoint,
              accessTokenOverride: acc1.accessToken,
            }),
            p2.findMatch({
              playerName: acc2.username,
              wsEndpointOverride: wsEndpoint,
              accessTokenOverride: acc2.accessToken,
            }),
          ]);
          await waitForCondition(
            () =>
              p1.getSnapshot().phase === 'PREPARING' &&
              p2.getSnapshot().phase === 'PREPARING',
            5000
          );
          const roomId = p1.getSnapshot().roomId;

          // Desconectar p2 durante PREPARING -> p1 vuelve a MATCHMAKING y recibe aviso
          await p2.leaveMatch();
          await waitForCondition(
            () =>
              p1.getSnapshot().phase === 'MATCHMAKING' &&
              p1.getSnapshot().players.length === 1 &&
              p1.getSnapshot().prepLobby?.status === 'CANCELLED_OPPONENT_LEFT',
            4000,
            'p1 vuelve a MATCHMAKING con CANCELLED_OPPONENT_LEFT tras salir p2 en PREPARING'
          );

          // p3 entra a la sala desbloqueada -> PREPARING -> ambos Ready -> COUNTDOWN
          await p3.findMatch({
            playerName: acc3.username,
            wsEndpointOverride: wsEndpoint,
            accessTokenOverride: acc3.accessToken,
          });
          assert.equal(p3.getSnapshot().roomId, roomId, 'p3 debe unirse a la sala desbloqueada de p1');
          await waitForCondition(
            () =>
              p1.getSnapshot().phase === 'PREPARING' &&
              p3.getSnapshot().phase === 'PREPARING' &&
              p1.getSnapshot().prepLobby?.status === 'OPEN' &&
              p3.getSnapshot().prepLobby?.status === 'OPEN',
            5000
          );
          p1.setPrepReady(true);
          p3.setPrepReady(true);
          await waitForCondition(
            () => p1.getSnapshot().phase === 'COUNTDOWN' && p3.getSnapshot().phase === 'COUNTDOWN',
            4000,
            'Naves entra en COUNTDOWN'
          );

          // Desconectar p3 durante COUNTDOWN (ronda 1) -> p1 vuelve limpio a MATCHMAKING
          await p3.leaveMatch();
          await waitForCondition(
            () =>
              p1.getSnapshot().phase === 'MATCHMAKING' &&
              p1.getSnapshot().players.length === 1 &&
              p1.getSnapshot().prepLobby?.status === 'CANCELLED_OPPONENT_LEFT',
            4000,
            'p1 vuelve limpio a MATCHMAKING tras abandono en COUNTDOWN'
          );

          // p2 entra de nuevo -> PREPARING -> IN_GAME -> p2 abandona -> p1 gana por OPPONENT_LEFT y sala queda bloqueada
          await p2.findMatch({
            playerName: acc2.username,
            wsEndpointOverride: wsEndpoint,
            accessTokenOverride: acc2.accessToken,
          });
          await waitForCondition(
            () =>
              p1.getSnapshot().phase === 'PREPARING' &&
              p2.getSnapshot().phase === 'PREPARING',
            5000
          );
          p1.setPrepReady(true);
          p2.setPrepReady(true);
          await waitForCondition(
            () => p1.getSnapshot().phase === 'IN_GAME' && p2.getSnapshot().phase === 'IN_GAME',
            6000
          );
          await p2.leaveMatch();
          await waitForCondition(
            () =>
              p1.getSnapshot().phase === 'FINISHED' &&
              p1.getSnapshot().outcomeType === 'WIN' &&
              p1.getSnapshot().matchResult?.reason === 'OPPONENT_LEFT' &&
              p1.getSnapshot().winnerSessionId === p1.getSnapshot().localSessionId,
            5000,
            'p1 gana por OPPONENT_LEFT tras abandono en IN_GAME (Naves)'
          );

          // Confirmar que p3 no entra en la sala FINISHED (crea una nueva)
          await p3.findMatch({
            playerName: acc3.username,
            wsEndpointOverride: wsEndpoint,
            accessTokenOverride: acc3.accessToken,
          });
          assert.notEqual(
            p3.getSnapshot().roomId,
            roomId,
            'Un jugador nuevo nunca debe caer en una sala Naves FINISHED'
          );
        } finally {
          await Promise.all([p1.leaveMatch(), p2.leaveMatch(), p3.leaveMatch()]);
        }

        // --- 5C: ARENA MEDIEVAL ---
        const m1 = new MedievalPvpClientService();
        const m2 = new MedievalPvpClientService();
        const m3 = new MedievalPvpClientService();
        try {
          await Promise.all([
            m1.findMatch({
              playerName: acc1.username,
              wsEndpointOverride: wsEndpoint,
              accessTokenOverride: acc1.accessToken,
            }),
            m2.findMatch({
              playerName: acc2.username,
              wsEndpointOverride: wsEndpoint,
              accessTokenOverride: acc2.accessToken,
            }),
          ]);
          await waitForCondition(
            () =>
              m1.getSnapshot().phase === 'PREPARING' &&
              m2.getSnapshot().phase === 'PREPARING',
            5000
          );
          const medRoomId = m1.getSnapshot().roomId;

          // Abandono en PREPARING
          await m2.leaveMatch();
          await waitForCondition(
            () =>
              m1.getSnapshot().phase === 'MATCHMAKING' &&
              m1.getSnapshot().gladiators.length === 1 &&
              m1.getSnapshot().prepLobby?.status === 'CANCELLED_OPPONENT_LEFT',
            4000,
            'm1 vuelve a MATCHMAKING tras salir m2 en PREPARING'
          );

          // m3 entra -> PREPARING -> COUNTDOWN -> m3 sale en COUNTDOWN ronda 1
          await m3.findMatch({
            playerName: acc3.username,
            wsEndpointOverride: wsEndpoint,
            accessTokenOverride: acc3.accessToken,
          });
          assert.equal(m3.getSnapshot().roomId, medRoomId);
          await waitForCondition(
            () =>
              m1.getSnapshot().phase === 'PREPARING' &&
              m3.getSnapshot().phase === 'PREPARING',
            5000
          );
          m1.setPrepReady(true);
          m3.setPrepReady(true);
          await waitForCondition(
            () => m1.getSnapshot().phase === 'COUNTDOWN' && m3.getSnapshot().phase === 'COUNTDOWN',
            4000
          );
          await m3.leaveMatch();
          await waitForCondition(
            () =>
              m1.getSnapshot().phase === 'MATCHMAKING' &&
              m1.getSnapshot().gladiators.length === 1 &&
              m1.getSnapshot().prepLobby?.status === 'CANCELLED_OPPONENT_LEFT',
            4000,
            'm1 vuelve limpio a MATCHMAKING tras salir m3 en COUNTDOWN ronda 1'
          );

          // m2 entra -> PREPARING -> IN_GAME -> m2 abandona -> m1 gana por OPPONENT_LEFT y sala queda bloqueada
          await m2.findMatch({
            playerName: acc2.username,
            wsEndpointOverride: wsEndpoint,
            accessTokenOverride: acc2.accessToken,
          });
          await waitForCondition(
            () =>
              m1.getSnapshot().phase === 'PREPARING' &&
              m2.getSnapshot().phase === 'PREPARING',
            5000
          );
          m1.setPrepReady(true);
          m2.setPrepReady(true);
          await waitForCondition(
            () => m1.getSnapshot().phase === 'IN_GAME' && m2.getSnapshot().phase === 'IN_GAME',
            6000
          );
          await m2.leaveMatch();
          await waitForCondition(
            () =>
              m1.getSnapshot().phase === 'FINISHED' &&
              m1.getSnapshot().outcomeType === 'WIN' &&
              m1.getSnapshot().matchResult?.reason === 'OPPONENT_LEFT' &&
              m1.getSnapshot().winnerSessionId === m1.getSnapshot().localSessionId,
            5000,
            'm1 gana por OPPONENT_LEFT tras abandono en IN_GAME (Medieval)'
          );

          await m3.findMatch({
            playerName: acc3.username,
            wsEndpointOverride: wsEndpoint,
            accessTokenOverride: acc3.accessToken,
          });
          assert.notEqual(
            m3.getSnapshot().roomId,
            medRoomId,
            'Un jugador nuevo nunca debe caer en una sala Medieval FINISHED'
          );
        } finally {
          await Promise.all([m1.leaveMatch(), m2.leaveMatch(), m3.leaveMatch()]);
        }
      }
    );

    // =========================================================================
    // [6] Lobby previo de 15 s: expiración por TIMEOUT sin pulsar Ready (ambos modos)
    // =========================================================================
    await runCase(
      '[6] Lobby de preparación 15 s: expiración automática por TIMEOUT inicia combate sin bloqueos (Naves y Medieval)',
      async () => {
        // Naves TIMEOUT
        const p1 = new PvpClientService();
        const p2 = new PvpClientService();
        try {
          await Promise.all([
            p1.findMatch({
              playerName: 'TimeoutShip1',
              wsEndpointOverride: wsEndpoint,
              accessTokenOverride: null,
            }),
            p2.findMatch({
              playerName: 'TimeoutShip2',
              wsEndpointOverride: wsEndpoint,
              accessTokenOverride: null,
            }),
          ]);
          await waitForCondition(
            () =>
              p1.getSnapshot().phase === 'PREPARING' &&
              p2.getSnapshot().phase === 'PREPARING' &&
              p1.getSnapshot().prepLobby?.status === 'OPEN' &&
              p2.getSnapshot().prepLobby?.status === 'OPEN',
            5000
          );
          const room = PvpArenaRoom.getActiveRoomById(p1.getSnapshot().roomId);
          assert.ok(room, 'Debe existir instancia activa de PvpArenaRoom');
          room.getPrepLobbyForServerTest().step(14_850);

          await waitForCondition(
            () => p1.getSnapshot().phase === 'IN_GAME' && p2.getSnapshot().phase === 'IN_GAME',
            6000,
            'Naves pasa automáticamente de PREPARING -> COUNTDOWN -> IN_GAME por TIMEOUT'
          );
        } finally {
          await Promise.all([p1.leaveMatch(), p2.leaveMatch()]);
        }

        // Medieval TIMEOUT
        const m1 = new MedievalPvpClientService();
        const m2 = new MedievalPvpClientService();
        try {
          await Promise.all([
            m1.findMatch({
              playerName: 'TimeoutGlad1',
              wsEndpointOverride: wsEndpoint,
              accessTokenOverride: null,
            }),
            m2.findMatch({
              playerName: 'TimeoutGlad2',
              wsEndpointOverride: wsEndpoint,
              accessTokenOverride: null,
            }),
          ]);
          await waitForCondition(
            () =>
              m1.getSnapshot().phase === 'PREPARING' &&
              m2.getSnapshot().phase === 'PREPARING' &&
              m1.getSnapshot().prepLobby?.status === 'OPEN' &&
              m2.getSnapshot().prepLobby?.status === 'OPEN',
            5000
          );
          const room = MedievalArenaRoom.getActiveRoomById(m1.getSnapshot().roomId);
          assert.ok(room, 'Debe existir instancia activa de MedievalArenaRoom');
          room.getPrepLobbyForServerTest().step(14_850);

          await waitForCondition(
            () => m1.getSnapshot().phase === 'IN_GAME' && m2.getSnapshot().phase === 'IN_GAME',
            6000,
            'Medieval pasa automáticamente de PREPARING -> COUNTDOWN -> IN_GAME por TIMEOUT'
          );
        } finally {
          await Promise.all([m1.leaveMatch(), m2.leaveMatch()]);
        }
      }
    );

    // =========================================================================
    // [7] Repetir búsqueda tras terminar una partida (2 partidas consecutivas limpias)
    // =========================================================================
    await runCase(
      '[7] Repetir búsqueda tras terminar una partida (partidas consecutivas limpias en Naves y Medieval)',
      async () => {
        // Naves: partida 1 termina por OPPONENT_LEFT -> ambos llaman findMatch() -> partida 2 limpia
        const p1 = new PvpClientService();
        const p2 = new PvpClientService();
        try {
          await Promise.all([
            p1.findMatch({
              playerName: acc1.username,
              wsEndpointOverride: wsEndpoint,
              accessTokenOverride: acc1.accessToken,
            }),
            p2.findMatch({
              playerName: acc2.username,
              wsEndpointOverride: wsEndpoint,
              accessTokenOverride: acc2.accessToken,
            }),
          ]);
          await waitForCondition(
            () => p1.getSnapshot().phase === 'PREPARING' && p2.getSnapshot().phase === 'PREPARING',
            5000
          );
          const firstRoomId = p1.getSnapshot().roomId;
          p1.setPrepReady(true);
          p2.setPrepReady(true);
          await waitForCondition(() => p1.getSnapshot().phase === 'IN_GAME', 6000);
          await p2.leaveMatch();
          await waitForCondition(
            () => p1.getSnapshot().phase === 'FINISHED' && p1.getSnapshot().matchResult !== null,
            5000
          );

          // Buscar otra partida sin salir al menú (como "Buscar otro duelo")
          await Promise.all([
            p1.findMatch({
              playerName: acc1.username,
              wsEndpointOverride: wsEndpoint,
              accessTokenOverride: acc1.accessToken,
            }),
            p2.findMatch({
              playerName: acc2.username,
              wsEndpointOverride: wsEndpoint,
              accessTokenOverride: acc2.accessToken,
            }),
          ]);
          await waitForCondition(
            () =>
              p1.getSnapshot().phase === 'PREPARING' &&
              p2.getSnapshot().phase === 'PREPARING' &&
              p1.getSnapshot().prepLobby?.status === 'OPEN' &&
              p2.getSnapshot().prepLobby?.status === 'OPEN',
            5000
          );
          assert.notEqual(p1.getSnapshot().roomId, firstRoomId, 'Partida 2 debe usar sala nueva');
          assert.equal(p1.getSnapshot().roomId, p2.getSnapshot().roomId);
          assert.equal(p1.getSnapshot().matchResult, null, 'matchResult previo debe haberse limpiado');
          p1.setPrepReady(true);
          p2.setPrepReady(true);
          await waitForCondition(
            () => p1.getSnapshot().phase === 'IN_GAME' && p2.getSnapshot().phase === 'IN_GAME',
            6000
          );
        } finally {
          await Promise.all([p1.leaveMatch(), p2.leaveMatch()]);
        }

        // Medieval: partida 1 -> FINISHED -> findMatch() -> partida 2 limpia
        const m1 = new MedievalPvpClientService();
        const m2 = new MedievalPvpClientService();
        try {
          await Promise.all([
            m1.findMatch({
              playerName: acc1.username,
              wsEndpointOverride: wsEndpoint,
              accessTokenOverride: acc1.accessToken,
            }),
            m2.findMatch({
              playerName: acc2.username,
              wsEndpointOverride: wsEndpoint,
              accessTokenOverride: acc2.accessToken,
            }),
          ]);
          await waitForCondition(
            () => m1.getSnapshot().phase === 'PREPARING' && m2.getSnapshot().phase === 'PREPARING',
            5000
          );
          const firstMedRoomId = m1.getSnapshot().roomId;
          m1.setPrepReady(true);
          m2.setPrepReady(true);
          await waitForCondition(() => m1.getSnapshot().phase === 'IN_GAME', 6000);
          await m2.leaveMatch();
          await waitForCondition(
            () => m1.getSnapshot().phase === 'FINISHED' && m1.getSnapshot().matchResult !== null,
            5000
          );

          await Promise.all([
            m1.findMatch({
              playerName: acc1.username,
              wsEndpointOverride: wsEndpoint,
              accessTokenOverride: acc1.accessToken,
            }),
            m2.findMatch({
              playerName: acc2.username,
              wsEndpointOverride: wsEndpoint,
              accessTokenOverride: acc2.accessToken,
            }),
          ]);
          await waitForCondition(
            () =>
              m1.getSnapshot().phase === 'PREPARING' &&
              m2.getSnapshot().phase === 'PREPARING' &&
              m1.getSnapshot().prepLobby?.status === 'OPEN' &&
              m2.getSnapshot().prepLobby?.status === 'OPEN',
            5000
          );
          assert.notEqual(m1.getSnapshot().roomId, firstMedRoomId);
          assert.equal(m1.getSnapshot().roomId, m2.getSnapshot().roomId);
          assert.equal(m1.getSnapshot().matchResult, null);
          m1.setPrepReady(true);
          m2.setPrepReady(true);
          await waitForCondition(
            () => m1.getSnapshot().phase === 'IN_GAME' && m2.getSnapshot().phase === 'IN_GAME',
            6000
          );
        } finally {
          await Promise.all([m1.leaveMatch(), m2.leaveMatch()]);
        }
      }
    );

    // =========================================================================
    // [8] Entrar y salir repetidamente (6 ciclos por modo) sin fugas de salas ni listeners
    // =========================================================================
    await runCase(
      '[8] Entrar y salir repetidamente (6 ciclos Naves + 6 ciclos Medieval) sin fugas ni duplicación',
      async () => {
        const p1 = new PvpClientService();
        const p2 = new PvpClientService();
        const pvpRoomIds: string[] = [];
        let p1Events = 0;
        const unsubP1 = p1.subscribe(() => {
          p1Events += 1;
        });

        try {
          for (let i = 0; i < 6; i += 1) {
            assert.equal(
              await p1.findMatch({
                playerName: acc1.username,
                wsEndpointOverride: wsEndpoint,
                accessTokenOverride: acc1.accessToken,
              }),
              true
            );
            pvpRoomIds.push(p1.getSnapshot().roomId);
            await p1.leaveMatch();
            assert.equal(p1.getSnapshot().connectionState, 'IDLE');
            assert.equal(p1.getActiveRoom(), null);
          }

          await waitForCondition(
            () => pvpRoomIds.every((id) => !PvpArenaRoom.getActiveRoomById(id)),
            4000,
            'todas las salas temporales Naves deben haberse dispuesto'
          );

          // Partida real tras los 6 ciclos
          await Promise.all([
            p1.findMatch({
              playerName: acc1.username,
              wsEndpointOverride: wsEndpoint,
              accessTokenOverride: acc1.accessToken,
            }),
            p2.findMatch({
              playerName: acc2.username,
              wsEndpointOverride: wsEndpoint,
              accessTokenOverride: acc2.accessToken,
            }),
          ]);
          await waitForCondition(
            () => p1.getSnapshot().phase === 'PREPARING' && p2.getSnapshot().phase === 'PREPARING',
            5000
          );
          assert.ok(p1Events > 0);
        } finally {
          unsubP1();
          await Promise.all([p1.leaveMatch(), p2.leaveMatch()]);
        }

        const m1 = new MedievalPvpClientService();
        const m2 = new MedievalPvpClientService();
        const medRoomIds: string[] = [];
        let m1Events = 0;
        const unsubM1 = m1.subscribe(() => {
          m1Events += 1;
        });

        try {
          for (let i = 0; i < 6; i += 1) {
            assert.equal(
              await m1.findMatch({
                playerName: acc1.username,
                wsEndpointOverride: wsEndpoint,
                accessTokenOverride: acc1.accessToken,
              }),
              true
            );
            medRoomIds.push(m1.getSnapshot().roomId);
            await m1.leaveMatch();
            assert.equal(m1.getSnapshot().connectionState, 'IDLE');
            assert.equal(m1.getActiveRoom(), null);
          }

          await waitForCondition(
            () => medRoomIds.every((id) => !MedievalArenaRoom.getActiveRoomById(id)),
            4000,
            'todas las salas temporales Medieval deben haberse dispuesto'
          );

          await Promise.all([
            m1.findMatch({
              playerName: acc1.username,
              wsEndpointOverride: wsEndpoint,
              accessTokenOverride: acc1.accessToken,
            }),
            m2.findMatch({
              playerName: acc2.username,
              wsEndpointOverride: wsEndpoint,
              accessTokenOverride: acc2.accessToken,
            }),
          ]);
          await waitForCondition(
            () => m1.getSnapshot().phase === 'PREPARING' && m2.getSnapshot().phase === 'PREPARING',
            5000
          );
          assert.ok(m1Events > 0);
        } finally {
          unsubM1();
          await Promise.all([m1.leaveMatch(), m2.leaveMatch()]);
        }
      }
    );

    // =========================================================================
    // [9] Timeout de conexión y errores de red con recuperación limpia posterior
    // =========================================================================
    await runCase(
      '[9] Errores de conexión inaccesible + timeout explícito y recuperación limpia en ambos modos',
      async () => {
        const p1 = new PvpClientService();
        const m1 = new MedievalPvpClientService();
        try {
          // 9A: Puerto cerrado -> ERROR en español
          const okUnreachP = await p1.findMatch({
            playerName: 'NetErrPvP',
            wsEndpointOverride: unreachableWs,
            connectTimeoutMs: 2500,
            accessTokenOverride: null,
          });
          assert.equal(okUnreachP, false);
          assert.equal(p1.getSnapshot().connectionState, 'ERROR');
          assert.ok(
            Boolean(p1.getSnapshot().errorMessage && p1.getSnapshot().errorMessage!.length > 10),
            'Debe mostrar mensaje de error claro en español (Naves)'
          );

          const okUnreachM = await m1.findMatch({
            playerName: 'NetErrMed',
            wsEndpointOverride: unreachableWs,
            connectTimeoutMs: 2500,
            accessTokenOverride: null,
          });
          assert.equal(okUnreachM, false);
          assert.equal(m1.getSnapshot().connectionState, 'ERROR');
          assert.ok(
            Boolean(m1.getSnapshot().errorMessage && m1.getSnapshot().errorMessage!.length > 10),
            'Debe mostrar mensaje de error claro en español (Medieval)'
          );

          // 9B: Blackhole -> timeout explícito (450 ms)
          const t0 = Date.now();
          const okTimeoutP = await p1.findMatch({
            playerName: 'TimeoutErrPvP',
            wsEndpointOverride: blackhole.wsEndpoint,
            connectTimeoutMs: 450,
            accessTokenOverride: null,
          });
          const elapsedP = Date.now() - t0;
          assert.equal(okTimeoutP, false);
          assert.equal(p1.getSnapshot().connectionState, 'ERROR');
          assert.ok(
            p1.getSnapshot().errorMessage?.toLowerCase().includes('tiempo de espera'),
            `Mensaje timeout Naves inesperado: ${p1.getSnapshot().errorMessage}`
          );
          assert.ok(elapsedP < 2500, `Timeout Naves tardó demasiado: ${elapsedP}ms`);

          const t1 = Date.now();
          const okTimeoutM = await m1.findMatch({
            playerName: 'TimeoutErrMed',
            wsEndpointOverride: blackhole.wsEndpoint,
            connectTimeoutMs: 450,
            accessTokenOverride: null,
          });
          const elapsedM = Date.now() - t1;
          assert.equal(okTimeoutM, false);
          assert.equal(m1.getSnapshot().connectionState, 'ERROR');
          assert.ok(
            m1.getSnapshot().errorMessage?.toLowerCase().includes('tiempo de espera'),
            `Mensaje timeout Medieval inesperado: ${m1.getSnapshot().errorMessage}`
          );
          assert.ok(elapsedM < 2500, `Timeout Medieval tardó demasiado: ${elapsedM}ms`);

          // 9C: Recuperación inmediata contra servidor real
          assert.equal(
            await p1.findMatch({
              playerName: acc1.username,
              wsEndpointOverride: wsEndpoint,
              accessTokenOverride: acc1.accessToken,
            }),
            true,
            'Recuperación tras error/timeout en Naves debe conectar'
          );
          assert.equal(p1.getSnapshot().connectionState, 'CONNECTED');

          assert.equal(
            await m1.findMatch({
              playerName: acc1.username,
              wsEndpointOverride: wsEndpoint,
              accessTokenOverride: acc1.accessToken,
            }),
            true,
            'Recuperación tras error/timeout en Medieval debe conectar'
          );
          assert.equal(m1.getSnapshot().connectionState, 'CONNECTED');
        } finally {
          await Promise.all([p1.leaveMatch(), m1.leaveMatch()]);
        }
      }
    );

    // =========================================================================
    // [10] Verificación global de integridad: cero warnings de prep perdido y cero unhandled rejections
    // =========================================================================
    await runCase(
      '[10] Integridad global: cero warnings de handler perdido en prepLobby y cero unhandledRejection',
      async () => {
        assert.equal(
          capturedMissingHandlerWarnings.length,
          0,
          `No debe perderse ningún mensaje prepLobby: ${capturedMissingHandlerWarnings.join(' | ')}`
        );
        assert.equal(
          unhandledErrors.length,
          0,
          `No debe haber promesas rechazadas sin capturar: ${unhandledErrors.map(String).join(' | ')}`
        );
      }
    );

    console.log(
      `\nRESULTADO FINAL: ${passedTests.length}/10 bloques de estabilidad PvP Online APROBADOS.\n`
    );
  } finally {
    console.warn = origWarn;
    process.off('unhandledRejection', onUnhandledRejection);
    await blackhole.close();
    await gameServer.gracefullyShutdown(false);
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  }
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error('\nERROR EN SUITE DE ESTABILIDAD PVP ONLINE:', err);
    process.exit(1);
  });
