/**
 * ETAPA 6 — VERIFICACIÓN DE CONEXIÓN UNIFICADA
 * (Google AI Studio *.run.app + GitHub Pages *.github.io + Render + Firebase Firestore + localhost)
 *
 * Cubre los 12 requisitos obligatorios de pruebas:
 *  1. Resolución de URL en localhost.
 *  2. Resolución de URL en 127.0.0.1 (y [::1]).
 *  3. Resolución de URL en GitHub Pages (*.github.io).
 *  4. Resolución de URL en Google AI Studio (*.run.app).
 *  5. Prioridad de VITE_COLYSEUS_URL sobre reglas de dominio.
 *  6. AccountClient consulta el backend correcto, reintenta de forma acotada sin bucles,
 *     recupera MEMORY_FALLBACK en *.run.app, mantiene localhost independiente y nunca
 *     cambia de servidor en mitad de una sesión autenticada.
 *  7. Estado FIRESTORE_ACTIVE real verificado en https://geometric-arena.onrender.com/api/auth/status
 *     a través de AccountClientService (sin advertencia MEMORY_FALLBACK).
 *  8. Registro e inicio de sesión mediante AccountClientService.
 *  9. Persistencia de sesión (refresh token rotativo y recarga de perfil).
 * 10. Guardado y recuperación de progreso tras cerrar sesión y volver a entrar.
 * 11. Conexión a sala Colyseus (ArenaRoom) usando el token de AccountClientService.
 * 12. Paridad exacta entre AccountClient y ColyseusClient.
 *
 * Ejecutar con:
 *   npx tsx scripts/test-stage6-unified-endpoints.ts
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client as ColyseusSdkClient } from '@colyseus/sdk';
import {
  ARENA_ROOM_NAME,
  DEFAULT_PRODUCTION_COLYSEUS_URL,
  isHostedProductionFrontendHostname,
  isLocalDevelopmentHostname,
  resolveColyseusEndpointsForContext,
} from '../shared/protocol/GameProtocol';
import {
  AccountClientService,
  extractBackendHostLabel,
} from '../src/network/AccountClient';
import { resolveColyseusEndpoints } from '../src/network/ColyseusClient';
import { loadServerConfig } from '../server/config/ServerConfig';
import { createHttpApp } from '../server/http/createHttpApp';
import { createColyseusServer } from '../server/colyseus/createColyseusServer';
import {
  AccountAuthService,
  setSharedAccountAuthService,
} from '../server/auth/AccountAuthService';
import { InMemoryAccountPersistenceStore } from '../server/persistence/FirebaseAdminStore';

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs = 4000,
  stepMs = 30
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await sleep(stepMs);
  }
  throw new Error(`Timeout esperando condición tras ${timeoutMs} ms`);
}

async function startEphemeralGameServer(
  authService: AccountAuthService
): Promise<{
  baseUrl: string;
  wsUrl: string;
  close: () => Promise<void>;
}> {
  setSharedAccountAuthService(authService);
  const config = {
    ...loadServerConfig(),
    port: 0,
    standaloneServer: true,
    disconnectGraceMsInGame: 250,
  };
  const app = createHttpApp(config);
  const server = http.createServer(app);
  const { gameServer } = createColyseusServer({
    httpServer: server,
    gracefullyShutdown: false,
    greet: false,
  });

  await gameServer.listen(0, '127.0.0.1');
  const addr = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    wsUrl: `ws://127.0.0.1:${addr.port}`,
    close: async () => {
      await gameServer.gracefullyShutdown(false);
    },
  };
}

async function startMockStatusServer(
  handler: (
    req: http.IncomingMessage,
    res: http.ServerResponse,
    hitNumber: number
  ) => void
): Promise<{
  baseUrl: string;
  getHits: () => number;
  close: () => Promise<void>;
}> {
  let hits = 0;
  const server = http.createServer((req, res) => {
    hits += 1;
    handler(req, res, hits);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    getHits: () => hits,
    close: async () =>
      new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function run(): Promise<void> {
  const passed: string[] = [];

  // =========================================================================
  // 1. Resolución de URL en localhost
  // =========================================================================
  assert.equal(isLocalDevelopmentHostname('localhost'), true);
  assert.equal(isHostedProductionFrontendHostname('localhost'), false);
  const localhostEp = resolveColyseusEndpointsForContext({
    hostname: 'localhost',
    origin: 'http://localhost:3000',
  });
  assert.equal(localhostEp.httpBaseUrl, 'http://localhost:3000');
  assert.equal(localhostEp.wsEndpoint, 'ws://localhost:3000');
  passed.push('1. Resolución de URL en localhost (servidor local preservado)');

  // =========================================================================
  // 2. Resolución de URL en 127.0.0.1 y [::1]
  // =========================================================================
  assert.equal(isLocalDevelopmentHostname('127.0.0.1'), true);
  assert.equal(isLocalDevelopmentHostname('::1'), true);
  const loopbackEp = resolveColyseusEndpointsForContext({
    hostname: '127.0.0.1',
    origin: 'http://127.0.0.1:3000',
  });
  assert.equal(loopbackEp.httpBaseUrl, 'http://127.0.0.1:3000');
  assert.equal(loopbackEp.wsEndpoint, 'ws://127.0.0.1:3000');
  passed.push('2. Resolución de URL en 127.0.0.1 (servidor local preservado)');

  // =========================================================================
  // 3. Resolución de URL en GitHub Pages (*.github.io)
  // =========================================================================
  assert.equal(isHostedProductionFrontendHostname('anyerpr.github.io'), true);
  const ghPagesEp = resolveColyseusEndpointsForContext({
    hostname: 'anyerpr.github.io',
    origin: 'https://anyerpr.github.io',
  });
  assert.equal(ghPagesEp.httpBaseUrl, DEFAULT_PRODUCTION_COLYSEUS_URL);
  assert.equal(ghPagesEp.wsEndpoint, 'wss://geometric-arena.onrender.com');
  passed.push('3. Resolución de URL en GitHub Pages -> Render');

  // =========================================================================
  // 4. Resolución de URL en Google AI Studio (*.run.app)
  // =========================================================================
  assert.equal(
    isHostedProductionFrontendHostname('ais-dev-abc123.us-east1.run.app'),
    true
  );
  assert.equal(
    isHostedProductionFrontendHostname('ais-pre-xyz789.us-east1.run.app'),
    true
  );
  const aiStudioDevEp = resolveColyseusEndpointsForContext({
    hostname: 'ais-dev-abc123.us-east1.run.app',
    origin: 'https://ais-dev-abc123.us-east1.run.app',
  });
  assert.equal(aiStudioDevEp.httpBaseUrl, DEFAULT_PRODUCTION_COLYSEUS_URL);
  assert.equal(aiStudioDevEp.wsEndpoint, 'wss://geometric-arena.onrender.com');
  const aiStudioPreEp = resolveColyseusEndpointsForContext({
    hostname: 'ais-pre-xyz789.us-east1.run.app',
    origin: 'https://ais-pre-xyz789.us-east1.run.app',
  });
  assert.equal(aiStudioPreEp.httpBaseUrl, DEFAULT_PRODUCTION_COLYSEUS_URL);
  assert.equal(aiStudioPreEp.wsEndpoint, 'wss://geometric-arena.onrender.com');
  passed.push('4. Resolución de URL en Google AI Studio (*.run.app) -> Render');

  // =========================================================================
  // 5. Prioridad de VITE_COLYSEUS_URL sobre cualquier dominio
  // =========================================================================
  const customOverrideOnRunApp = resolveColyseusEndpointsForContext({
    configuredUrl: 'https://custom-staging.example.com/',
    hostname: 'ais-dev-abc123.us-east1.run.app',
    origin: 'https://ais-dev-abc123.us-east1.run.app',
  });
  assert.equal(
    customOverrideOnRunApp.httpBaseUrl,
    'https://custom-staging.example.com'
  );
  assert.equal(customOverrideOnRunApp.wsEndpoint, 'wss://custom-staging.example.com');

  const customOverrideOnLocalhost = resolveColyseusEndpointsForContext({
    configuredUrl: 'http://localhost:4100',
    hostname: 'localhost',
    origin: 'http://localhost:3000',
  });
  assert.equal(customOverrideOnLocalhost.httpBaseUrl, 'http://localhost:4100');
  assert.equal(customOverrideOnLocalhost.wsEndpoint, 'ws://localhost:4100');
  passed.push('5. Prioridad estricta de VITE_COLYSEUS_URL');

  // =========================================================================
  // 6. AccountClient: backend correcto, reintentos acotados, localhost independiente
  // =========================================================================
  // 6a. Retry acotado: 503 en primer intento, 200 en segundo -> éxito en 2 hits
  const flakyServer = await startMockStatusServer((_req, res, hit) => {
    if (hit === 1) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, message: 'Warming up' }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        ok: true,
        storageMode: 'MEMORY_FALLBACK',
        emailDeliveryMode: 'DEV_PREVIEW',
        firestoreConfigured: false,
        persistenceNote: 'Local dev server',
      })
    );
  });
  try {
    const retryClient = new AccountClientService({
      baseUrlOverride: flakyServer.baseUrl,
      hostnameOverride: 'localhost',
      retryDelayMs: 30,
      requestTimeoutMs: 2000,
    });
    await retryClient.fetchServiceStatus();
    assert.equal(flakyServer.getHits(), 2);
    assert.equal(retryClient.getSnapshot().serverReachable, true);
    assert.equal(retryClient.getActiveBaseUrl(), flakyServer.baseUrl);
  } finally {
    await flakyServer.close();
  }

  // 6b. Sin bucle de reintentos: 503 persistente -> exactamente 2 intentos (1 + 1 retry)
  const alwaysDownServer = await startMockStatusServer((_req, res) => {
    res.writeHead(503, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, message: 'Unavailable' }));
  });
  try {
    const downClient = new AccountClientService({
      baseUrlOverride: alwaysDownServer.baseUrl,
      hostnameOverride: 'localhost',
      retryDelayMs: 20,
      requestTimeoutMs: 2000,
    });
    await downClient.fetchServiceStatus();
    assert.equal(alwaysDownServer.getHits(), 2);
    assert.equal(downClient.getSnapshot().serverReachable, false);
    assert.ok(downClient.getSnapshot().statusError);
  } finally {
    await alwaysDownServer.close();
  }

  // 6c. Localhost con MEMORY_FALLBACK nunca cambia a Render
  const localMemServer = await startMockStatusServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        ok: true,
        storageMode: 'MEMORY_FALLBACK',
        emailDeliveryMode: 'DEV_PREVIEW',
        firestoreConfigured: false,
        persistenceNote: 'Local memory mode',
      })
    );
  });
  try {
    const localhostClient = new AccountClientService({
      baseUrlOverride: localMemServer.baseUrl,
      hostnameOverride: 'localhost',
      retryDelayMs: 20,
    });
    await localhostClient.fetchServiceStatus();
    assert.equal(localhostClient.getActiveBaseUrl(), localMemServer.baseUrl);
    assert.equal(localhostClient.getSnapshot().storageMode, 'MEMORY_FALLBACK');
    assert.equal(localhostClient.getSnapshot().firestoreConfigured, false);

    // 6d. En *.run.app, si un host intermedio devuelve HTTP 200 MEMORY_FALLBACK,
    // AccountClient consulta Render una vez y conmuta a FIRESTORE_ACTIVE
    const hostedRecoveryClient = new AccountClientService({
      baseUrlOverride: localMemServer.baseUrl,
      hostnameOverride: 'ais-dev-preview.us-east1.run.app',
      retryDelayMs: 20,
      requestTimeoutMs: 25_000,
    });
    await hostedRecoveryClient.fetchServiceStatus();
    assert.equal(
      hostedRecoveryClient.getActiveBaseUrl(),
      DEFAULT_PRODUCTION_COLYSEUS_URL
    );
    assert.equal(
      hostedRecoveryClient.getSnapshot().storageMode,
      'FIRESTORE_ACTIVE'
    );
    assert.equal(hostedRecoveryClient.getSnapshot().firestoreConfigured, true);
    assert.equal(
      hostedRecoveryClient.getSnapshot().backendHostLabel,
      'geometric-arena.onrender.com'
    );
  } finally {
    await localMemServer.close();
  }
  passed.push(
    '6. AccountClient: backend correcto, reintento acotado (sin bucles), localhost independiente y recuperación *.run.app'
  );

  // =========================================================================
  // 7. Estado real FIRESTORE_ACTIVE en Render vía AccountClientService
  // =========================================================================
  const renderClient = new AccountClientService({
    baseUrlOverride: DEFAULT_PRODUCTION_COLYSEUS_URL,
    hostnameOverride: 'ais-dev-preview.us-east1.run.app',
    requestTimeoutMs: 25_000,
  });
  await renderClient.fetchServiceStatus();
  const renderSnap = renderClient.getSnapshot();
  assert.equal(renderSnap.initialized, true);
  assert.equal(renderSnap.serverReachable, true);
  assert.equal(renderSnap.statusError, null);
  assert.equal(renderSnap.storageMode, 'FIRESTORE_ACTIVE');
  assert.equal(renderSnap.firestoreConfigured, true);
  assert.equal(renderSnap.backendHostLabel, 'geometric-arena.onrender.com');
  assert.ok(
    renderSnap.persistenceNote.toLowerCase().includes('firestore'),
    `persistenceNote debe indicar Firestore activo: ${renderSnap.persistenceNote}`
  );
  assert.equal(
    renderSnap.persistenceNote.toLowerCase().includes('memoria local'),
    false,
    'No debe mostrar advertencia de memoria local cuando Firestore está activo'
  );
  passed.push(
    '7. Estado FIRESTORE_ACTIVE verificado en vivo contra https://geometric-arena.onrender.com/api/auth/status'
  );

  // =========================================================================
  // 8–11. Registro, Login, Persistencia de sesión, Progreso y Colyseus
  //       (contra servidor efímero local — no ensucia Firestore de producción)
  // =========================================================================
  const store = new InMemoryAccountPersistenceStore();
  const authService = new AccountAuthService({ store });
  const srv = await startEphemeralGameServer(authService);

  try {
    const client = new AccountClientService({
      baseUrlOverride: srv.baseUrl,
      hostnameOverride: 'ais-dev-session-lock.us-east1.run.app',
      retryDelayMs: 20,
    });

    // 8. Registro e inicio de sesión
    const reg = await client.register({
      email: 'piloto.unificado@aegis-hex.dev',
      username: 'PilotoUnificado',
      password: 'UnifiedPass2026!',
    });
    assert.equal(reg.ok, true, `Registro falló: ${reg.message}`);
    const afterReg = client.getSnapshot();
    assert.equal(afterReg.isAuthenticated, true);
    assert.equal(afterReg.account?.username, 'PilotoUnificado');
    assert.equal(
      afterReg.backendHostLabel,
      extractBackendHostLabel(srv.baseUrl)
    );
    assert.ok(afterReg.persistenceNote.length > 0);

    // Regla crítica: nunca cambiar de backend en mitad de una sesión autenticada
    // incluso aunque el hostname sea *.run.app y el servidor local esté en MEMORY_FALLBACK
    await client.fetchServiceStatus();
    assert.equal(
      client.getActiveBaseUrl(),
      srv.baseUrl,
      'Nunca debe conmutar de servidor durante una sesión autenticada'
    );
    assert.equal(client.getSnapshot().isAuthenticated, true);

    // 9. Persistencia de sesión (refresh token rotativo y recarga de perfil)
    const tokenBeforeRefresh = await client.getValidAccessToken();
    assert.ok(tokenBeforeRefresh);
    const refreshedOk = await client.tryRefreshAccessToken();
    assert.equal(refreshedOk, true);
    const tokenAfterRefresh = await client.getValidAccessToken();
    assert.ok(tokenAfterRefresh);

    const profileRes = await client.refreshProfile();
    assert.equal(profileRes.ok, true);
    assert.equal(client.getSnapshot().account?.username, 'PilotoUnificado');

    // 10. Guardado y recuperación de progreso
    const saveRes = await client.saveSoloCheckpoint({
      level: 14,
      currentLevelXp: 420,
      totalXpAccumulated: 18500,
      score: 48200,
      polygonsDestroyed: 195,
      enemiesDefeated: 22,
      partsEarnedDelta: 120,
      modulesEarnedDelta: 6,
      unlockedEvolutionIds: ['twin_turret', 'flank_guard'],
      currentEvolutionId: 'flank_guard',
      selectedBranch: 'assault',
    });
    assert.equal(saveRes.ok, true);
    assert.equal(client.getSnapshot().progress?.stats.soloBestLevel, 14);
    assert.equal(client.getSnapshot().progress?.stats.soloBestScore, 48200);
    assert.equal(client.getSnapshot().progress?.resources.parts, 120);
    assert.equal(client.getSnapshot().progress?.resources.modules, 6);

    // Cerrar sesión y verificar limpieza de estado (syncState IDLE)
    const logoutRes = await client.logout();
    assert.equal(logoutRes.ok, true);
    assert.equal(client.getSnapshot().isAuthenticated, false);
    assert.equal(client.getSnapshot().syncState, 'IDLE');
    assert.equal(await client.getValidAccessToken(), null);

    // Volver a iniciar sesión y comprobar recuperación íntegra de progreso
    const loginRes = await client.login({
      identifier: 'PilotoUnificado',
      password: 'UnifiedPass2026!',
    });
    assert.equal(loginRes.ok, true);
    assert.equal(client.getSnapshot().progress?.stats.soloBestLevel, 14);
    assert.equal(client.getSnapshot().progress?.stats.soloBestScore, 48200);
    assert.equal(client.getSnapshot().progress?.resources.parts, 120);
    assert.equal(client.getSnapshot().progress?.resources.modules, 6);

    passed.push('8. Registro e inicio de sesión con AccountClientService');
    passed.push(
      '9. Persistencia de sesión (refresh rotativo, recarga de perfil y bloqueo anti-cambio de backend)'
    );
    passed.push('10. Guardado y recuperación íntegra de progreso');

    // 11. Conexión a sala Colyseus (ArenaRoom) con token verificado
    const accessToken = await client.getValidAccessToken();
    assert.ok(accessToken, 'Debe existir accessToken en memoria');
    const colyseusSdk = new ColyseusSdkClient(srv.wsUrl);
    const room = await colyseusSdk.joinOrCreate(ARENA_ROOM_NAME, {
      name: 'NombreFalsoCliente',
      accessToken,
    });
    try {
      await waitForCondition(() => {
        const players = (
          room.state as unknown as {
            players?: Map<
              string,
              { name?: string; economy?: { parts?: number; modules?: number } }
            >;
          }
        )?.players;
        return Boolean(players?.get(room.sessionId)?.name);
      });
      const selfPlayer = (
        room.state as unknown as {
          players: Map<
            string,
            { name: string; economy?: { parts: number; modules: number } }
          >;
        }
      ).players.get(room.sessionId);
      assert.equal(
        selfPlayer?.name,
        'PilotoUnificado',
        'Colyseus debe aplicar el nombre verificado de la cuenta'
      );
      assert.ok(
        (selfPlayer?.economy?.parts ?? 0) >= 120,
        'Colyseus debe hidratar las piezas guardadas de la cuenta'
      );
      assert.ok(
        (selfPlayer?.economy?.modules ?? 0) >= 6,
        'Colyseus debe hidratar los módulos guardados de la cuenta'
      );
    } finally {
      await room.leave(true);
    }
    passed.push(
      '11. Conexión a sala Colyseus (ArenaRoom) con identidad y progreso autenticados'
    );
  } finally {
    await srv.close();
  }

  // =========================================================================
  // 12. Paridad exacta entre AccountClient y ColyseusClient
  // =========================================================================
  const colyseusDefaultEp = resolveColyseusEndpoints();
  const defaultAccountClient = new AccountClientService();
  assert.equal(
    defaultAccountClient.getActiveBaseUrl(),
    colyseusDefaultEp.httpBaseUrl,
    'AccountClient y ColyseusClient deben resolver exactamente el mismo backend'
  );
  passed.push('12. Paridad exacta de backend entre AccountClient y ColyseusClient');

  console.log('\n=== ETAPA 6 — CONEXIÓN UNIFICADA: TODAS LAS PRUEBAS PASARON ===');
  for (const item of passed) {
    console.log(`  [PASS] ${item}`);
  }
  console.log(`Total: ${passed.length}/12 PASS\n`);
}

run()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error('\n[FAIL] Error en test-stage6-unified-endpoints:', err);
    process.exit(1);
  });
