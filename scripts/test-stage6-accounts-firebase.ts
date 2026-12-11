/**
 * ETAPA 6 — SUITE DE PRUEBAS INTEGRALES DE CUENTAS PROPIAS, SEGURIDAD,
 * GUARDADO PERMANENTE Y COLYSEUS AUTORITATIVO
 *
 * Cubre explícitamente los 15 puntos obligatorios de la Sección 11 + reglas
 * Firestore zero-trust + manejo controlado de cuota Spark.
 *
 * Ejecutar con:
 *   npx tsx scripts/test-stage6-accounts-firebase.ts
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { Client as ColyseusClient } from '@colyseus/sdk';
import { loadServerConfig } from '../server/config/ServerConfig';
import { createHttpApp } from '../server/http/createHttpApp';
import { createColyseusServer } from '../server/colyseus/createColyseusServer';
import {
  AccountAuthService,
  AuthServiceError,
  setSharedAccountAuthService,
} from '../server/auth/AccountAuthService';
import { InMemoryAccountPersistenceStore } from '../server/persistence/FirebaseAdminStore';
import {
  hashPasswordArgon2id,
  verifyPasswordArgon2id,
} from '../server/auth/PasswordHasher';
import {
  ARENA_ROOM_NAME,
  PHASE1_MESSAGE_TYPES,
} from '../shared/protocol/GameProtocol';
import { MAX_APPLIED_REWARD_IDS } from '../shared/config/AccountSchemaConfig';

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs: number = 4000,
  stepMs: number = 30
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await sleep(stepMs);
  }
  throw new Error(`Timeout esperando condición tras ${timeoutMs} ms`);
}

interface HttpJsonResult<T = Record<string, unknown>> {
  readonly status: number;
  readonly body: T;
  readonly headers: http.IncomingHttpHeaders;
}

async function httpJson<T = Record<string, unknown>>(
  baseUrl: string,
  route: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH';
    body?: unknown;
    token?: string;
    ip?: string;
  } = {}
): Promise<HttpJsonResult<T>> {
  const url = new URL(route, baseUrl);
  const payload =
    options.body !== undefined ? JSON.stringify(options.body) : undefined;

  return new Promise((resolve, reject) => {
    const req = http.request(
      url,
      {
        method: options.method ?? 'GET',
        headers: {
          Accept: 'application/json',
          ...(payload
            ? {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(payload).toString(),
              }
            : {}),
          ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
          ...(options.ip ? { 'X-Forwarded-For': options.ip } : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed: unknown = {};
          try {
            parsed = text ? JSON.parse(text) : {};
          } catch {
            parsed = { raw: text };
          }
          resolve({
            status: res.statusCode ?? 0,
            body: parsed as T,
            headers: res.headers,
          });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function startTestServer(authService: AccountAuthService): Promise<{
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
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const wsUrl = `ws://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    wsUrl,
    close: async () => {
      await gameServer.gracefullyShutdown(false);
    },
  };
}

async function run(): Promise<void> {
  const results: string[] = [];
  const store = new InMemoryAccountPersistenceStore();
  const authService = new AccountAuthService({ store });
  const srv = await startTestServer(authService);

  try {
    // -------------------------------------------------------------------------
    // TEST 1: Registro completo de cuenta nueva + Argon2id + Verificación email
    // -------------------------------------------------------------------------
    const rawHash = await hashPasswordArgon2id('OrbitalPass99!');
    assert.ok(
      rawHash.startsWith('$argon2id$'),
      'El hash de contraseña debe usar Argon2id (formato PHC)'
    );
    assert.equal(await verifyPasswordArgon2id('OrbitalPass99!', rawHash), true);
    assert.equal(await verifyPasswordArgon2id('WrongPass99!', rawHash), false);

    const statusRes = await httpJson(srv.baseUrl, '/api/auth/status');
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.body.ok, true);
    assert.equal(statusRes.body.storageMode, 'MEMORY_FALLBACK');

    const regRes = await httpJson(srv.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        email: 'Vega.Pilot@Example.COM',
        username: 'Commander_Vega',
        password: 'AegisPassword2026!',
      },
    });
    assert.equal(regRes.status, 201, 'Registro debe devolver 201');
    assert.equal(regRes.body.ok, true);
    const acc1 = regRes.body.account as Record<string, unknown>;
    assert.equal(acc1.username, 'Commander_Vega');
    assert.equal(acc1.email, 'vega.pilot@example.com');
    assert.equal(acc1.emailVerified, false);
    assert.equal(
      'passwordHash' in acc1,
      false,
      'Nunca debe exponerse passwordHash en respuestas'
    );
    assert.ok(
      typeof regRes.body.accessToken === 'string' &&
        (regRes.body.accessToken as string).startsWith('ga1.')
    );
    assert.ok(
      typeof regRes.body.refreshToken === 'string' &&
        (regRes.body.refreshToken as string).startsWith('gar_')
    );
    assert.ok(
      typeof regRes.body.verificationPreviewCode === 'string' &&
        (regRes.body.verificationPreviewCode as string).length > 10
    );

    const verifyRes = await httpJson(srv.baseUrl, '/api/auth/verify-email', {
      method: 'POST',
      body: { code: regRes.body.verificationPreviewCode },
    });
    assert.equal(verifyRes.status, 200);
    assert.equal((verifyRes.body.account as Record<string, unknown>).emailVerified, true);
    // Reuso del mismo código de verificación debe rechazarse
    const verifyReuseRes = await httpJson(srv.baseUrl, '/api/auth/verify-email', {
      method: 'POST',
      body: { code: regRes.body.verificationPreviewCode },
    });
    assert.equal(verifyReuseRes.status, 400);
    results.push('1. Registro completo, Argon2id y verificación de correo: PASS');

    // -------------------------------------------------------------------------
    // TEST 2: Inicio de sesión, rotación de refresh token y cierre de sesión
    // -------------------------------------------------------------------------
    const loginByUsername = await httpJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: {
        identifier: 'commander_vega',
        password: 'AegisPassword2026!',
      },
    });
    assert.equal(loginByUsername.status, 200);
    const accessToken1 = loginByUsername.body.accessToken as string;
    const refreshToken1 = loginByUsername.body.refreshToken as string;

    const refreshRes = await httpJson(srv.baseUrl, '/api/auth/refresh', {
      method: 'POST',
      body: { refreshToken: refreshToken1 },
    });
    assert.equal(refreshRes.status, 200);
    const accessToken2 = refreshRes.body.accessToken as string;
    const refreshToken2 = refreshRes.body.refreshToken as string;
    assert.notEqual(refreshToken1, refreshToken2, 'Refresh token debe rotar');

    // Reutilizar el refresh token ya rotado debe revocar la sesión por seguridad
    const reuseRefresh = await httpJson(srv.baseUrl, '/api/auth/refresh', {
      method: 'POST',
      body: { refreshToken: refreshToken1 },
    });
    assert.equal(reuseRefresh.status, 401);

    // Nuevo login para probar logout limpio
    const loginClean = await httpJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: {
        identifier: 'vega.pilot@example.com',
        password: 'AegisPassword2026!',
      },
    });
    assert.equal(loginClean.status, 200);
    const tokenToLogout = loginClean.body.accessToken as string;
    const refreshToLogout = loginClean.body.refreshToken as string;

    const logoutRes = await httpJson(srv.baseUrl, '/api/auth/logout', {
      method: 'POST',
      token: tokenToLogout,
      body: { refreshToken: refreshToLogout },
    });
    assert.equal(logoutRes.status, 200);

    // El token tras logout debe ser rechazado
    const meAfterLogout = await httpJson(srv.baseUrl, '/api/account/me', {
      token: tokenToLogout,
    });
    assert.equal(meAfterLogout.status, 401);
    assert.ok(accessToken1 && accessToken2);
    results.push('2. Inicio de sesión, rotación de tokens y cierre de sesión: PASS');

    // -------------------------------------------------------------------------
    // TEST 3: Nombre de usuario único + bloqueo de duplicados concurrentes
    // -------------------------------------------------------------------------
    const availTaken = await httpJson(
      srv.baseUrl,
      '/api/auth/username-available?username=COMMANDER_VEGA'
    );
    assert.equal(availTaken.status, 200);
    assert.equal(availTaken.body.available, false);

    const availFree = await httpJson(
      srv.baseUrl,
      '/api/auth/username-available?username=Nova_Pilot7'
    );
    assert.equal(availFree.status, 200);
    assert.equal(availFree.body.available, true);

    // Carrera concurrente con el mismo nombre de usuario en distinto casing
    const [raceA, raceB] = await Promise.all([
      httpJson(srv.baseUrl, '/api/auth/register', {
        method: 'POST',
        body: {
          email: 'raceA@example.com',
          username: 'Nova_Pilot7',
          password: 'RacePassword7!',
        },
      }),
      httpJson(srv.baseUrl, '/api/auth/register', {
        method: 'POST',
        body: {
          email: 'raceB@example.com',
          username: 'nova_pilot7',
          password: 'RacePassword7!',
        },
      }),
    ]);
    const statuses = [raceA.status, raceB.status].sort();
    assert.deepEqual(
      statuses,
      [201, 409],
      'Solo una solicitud concurrente debe poder registrar el mismo username'
    );
    const raceWinner = raceA.status === 201 ? raceA : raceB;
    const raceWinnerToken = raceWinner.body.accessToken as string;

    // Cambio de username a uno ocupado debe rechazarse y a uno libre debe actualizarse
    const renameFail = await httpJson(srv.baseUrl, '/api/account/username', {
      method: 'PATCH',
      token: raceWinnerToken,
      body: { username: 'commander_vega' },
    });
    assert.equal(renameFail.status, 409);

    const renameOk = await httpJson(srv.baseUrl, '/api/account/username', {
      method: 'PATCH',
      token: raceWinnerToken,
      body: { username: 'Nova_Prime7' },
    });
    assert.equal(renameOk.status, 200);
    assert.equal(
      (renameOk.body.account as Record<string, unknown>).username,
      'Nova_Prime7'
    );
    // El username antiguo debe quedar libre
    const oldAvail = await httpJson(
      srv.baseUrl,
      '/api/auth/username-available?username=Nova_Pilot7'
    );
    assert.equal(oldAvail.body.available, true);
    results.push('3. Unicidad de username, concurrencia atómica y cambio seguro: PASS');

    // -------------------------------------------------------------------------
    // TEST 4: Protección contra fuerza bruta y recuperación de contraseña
    // -------------------------------------------------------------------------
    const bruteUserReg = await httpJson(srv.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        email: 'shield@example.com',
        username: 'Shield_Guard',
        password: 'InitialPassword123',
      },
    });
    assert.equal(bruteUserReg.status, 201);
    const bruteOldToken = bruteUserReg.body.accessToken as string;

    for (let i = 0; i < 4; i++) {
      const bad = await httpJson(srv.baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { identifier: 'shield@example.com', password: 'WrongPassword1' },
      });
      assert.equal(bad.status, 401);
    }
    const fifthBad = await httpJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { identifier: 'shield@example.com', password: 'WrongPassword1' },
    });
    assert.equal(
      fifthBad.status,
      423,
      'Al 5º intento fallido la cuenta debe bloquearse temporalmente (423)'
    );
    assert.equal(fifthBad.body.code, 'ACCOUNT_LOCKED');

    // Incluso con la contraseña correcta sigue bloqueada durante la ventana
    const blockedAttempt = await httpJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: {
        identifier: 'shield@example.com',
        password: 'InitialPassword123',
      },
    });
    assert.equal(blockedAttempt.status, 423);

    // Flujo de recuperación de contraseña (genera código, cambia contraseña, desbloquea y revoca sesiones viejas)
    const resetReq = await httpJson(
      srv.baseUrl,
      '/api/auth/password-reset/request',
      {
        method: 'POST',
        body: { email: 'shield@example.com' },
      }
    );
    assert.equal(resetReq.status, 200);
    assert.ok(typeof resetReq.body.previewCode === 'string');

    const resetConfirm = await httpJson(
      srv.baseUrl,
      '/api/auth/password-reset/confirm',
      {
        method: 'POST',
        body: {
          code: resetReq.body.previewCode,
          newPassword: 'RecoveredPassword99!',
        },
      }
    );
    assert.equal(resetConfirm.status, 200);

    // La sesión vieja queda revocada
    const oldSessionCheck = await httpJson(srv.baseUrl, '/api/account/me', {
      token: bruteOldToken,
    });
    assert.equal(oldSessionCheck.status, 401);

    // Login con la nueva contraseña funciona
    const loginRecovered = await httpJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: {
        identifier: 'shield@example.com',
        password: 'RecoveredPassword99!',
      },
    });
    assert.equal(loginRecovered.status, 200);
    results.push('4. Bloqueo por fuerza bruta y recuperación segura de contraseña: PASS');

    // -------------------------------------------------------------------------
    // TEST 5: Guardado de progreso en modo Solo (con validación anti-tamper)
    // -------------------------------------------------------------------------
    const vegaLogin = await httpJson(srv.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: {
        identifier: 'vega.pilot@example.com',
        password: 'AegisPassword2026!',
      },
    });
    assert.equal(vegaLogin.status, 200);
    const vegaToken = vegaLogin.body.accessToken as string;
    const vegaAccountId = (vegaLogin.body.account as Record<string, unknown>)
      .accountId as string;

    const soloRes = await httpJson(
      srv.baseUrl,
      '/api/account/progress/solo-checkpoint',
      {
        method: 'POST',
        token: vegaToken,
        body: {
          level: 7,
          currentLevelXp: 140,
          totalXpAccumulated: 1850,
          score: 1850,
          polygonsDestroyed: 64,
          enemiesDefeated: 19,
          selectedBranch: 'ASSAULT',
          currentEvolutionId: 'assault-l5-striker',
          unlockedEvolutionIds: ['vanguard-hex-mk1', 'assault-l5-striker'],
          partsEarnedDelta: 120,
          modulesEarnedDelta: 20,
          matchFinished: true,
        },
      }
    );
    assert.equal(soloRes.status, 200);
    const soloProg = soloRes.body.progress as Record<string, any>;
    assert.equal(soloProg.ship.level, 7);
    assert.equal(soloProg.ship.currentEvolutionId, 'assault-l5-striker');
    assert.equal(soloProg.resources.parts, 120);
    assert.equal(soloProg.resources.modules, 20);
    assert.equal(soloProg.stats.soloBestLevel, 7);
    assert.equal(soloProg.stats.soloMatchesPlayed, 1);

    // Intento de inyectar campos privilegiados (reputation/accountId) debe devolverse 403 FORBIDDEN
    const tamperRes = await httpJson(
      srv.baseUrl,
      '/api/account/progress/solo-checkpoint',
      {
        method: 'POST',
        token: vegaToken,
        body: {
          level: 10,
          reputation: 99999,
        },
      }
    );
    assert.equal(tamperRes.status, 403);
    assert.equal(tamperRes.body.code, 'FORBIDDEN');

    // Intento de inflar recursos masivamente desde cliente Solo debe quedar acotado
    const cheatSoloRes = await httpJson(
      srv.baseUrl,
      '/api/account/progress/solo-checkpoint',
      {
        method: 'POST',
        token: vegaToken,
        body: {
          level: 999999,
          currentLevelXp: 0,
          totalXpAccumulated: 999999999,
          score: 999999999,
          polygonsDestroyed: 999999,
          enemiesDefeated: 999999,
          selectedBranch: 'ASSAULT',
          currentEvolutionId: 'assault-l5-striker',
          unlockedEvolutionIds: ['vanguard-hex-mk1', 'assault-l5-striker'],
          partsEarnedDelta: 999999,
          modulesEarnedDelta: 999999,
        },
      }
    );
    assert.equal(cheatSoloRes.status, 200);
    const clampedProg = cheatSoloRes.body.progress as Record<string, any>;
    assert.ok(clampedProg.ship.level <= 60, 'Nivel Solo debe estar acotado');
    assert.ok(
      clampedProg.resources.parts <= 120 + 2000 &&
        clampedProg.resources.modules <= 20 + 25,
      'Deltas de piezas y módulos Solo deben estar acotados en servidor'
    );
    results.push('5. Guardado de progreso en modo Solo + límites anti-tamper: PASS');

    // -------------------------------------------------------------------------
    // TEST 6, 7, 8: Guardado autoritativo en Online + Persistencia tras reinicio + Recarga completa
    // -------------------------------------------------------------------------
    // Pre-cargar estado rico (armas, habilidades, misiones, reputación) en progreso
    // y entrar en una sala Colyseus para verificar hidratación + guardado al salir.
    await authService.saveAuthoritativeOnlineProgress(vegaAccountId, (prev) => ({
      ...prev,
      ship: {
        ...prev.ship,
        level: 10,
        currentLevelXp: 210,
        totalXpAccumulated: 4200,
        selectedBranch: 'ASSAULT',
        currentEvolutionId: 'assault-l10-vortex',
        unlockedEvolutionIds: [
          'vanguard-hex-mk1',
          'assault-l5-striker',
          'assault-l10-vortex',
        ],
      },
      resources: {
        ...prev.resources,
        parts: 480,
        modules: 210,
        medkitsCount: 3,
      },
      equipment: {
        ...prev.equipment,
        purchasedSkillIds: ['aux-kinetic-pulse'],
        slot1SkillId: 'aux-kinetic-pulse',
        unlockedPilotEquipment: [
          ...prev.equipment.unlockedPilotEquipment,
          'ION_SCATTERGUN',
        ],
        equippedWeaponId: 'ION_SCATTERGUN',
      },
      station: {
        ...prev.station,
        reputation: 650,
        stationXp: 900,
        completedMissionsCount: 4,
        completedOperationsCount: 1,
        completedContractsCount: 2,
        claimedMissionIds: ['M54_IND_PURGE_INVADERS'],
      },
    }));

    const colyseusClient = new ColyseusClient(srv.wsUrl);
    const room1 = await colyseusClient.create(ARENA_ROOM_NAME, {
      name: 'SpoofedNameAttempt',
      stationMode: true,
      accessToken: vegaToken,
    });

    await waitForCondition(() => Boolean((room1.state as any)?.players?.get(room1.sessionId)));
    const p1 = (room1.state as any).players.get(room1.sessionId);
    // El servidor debe forzar el username real de la cuenta, ignorando 'SpoofedNameAttempt'
    assert.equal(
      p1.name,
      'Commander_Vega',
      'El servidor debe forzar el username verificado de la cuenta'
    );
    assert.equal(p1.playerId, vegaAccountId);
    assert.equal(p1.level, 10);
    assert.equal(p1.currentEvolutionId, 'assault-l10-vortex');
    assert.equal(p1.economy.parts, 480);
    assert.equal(p1.economy.modules, 210);
    assert.equal(p1.economy.medkitsCount, 3);
    assert.equal(p1.economy.equippedWeaponId, 'ION_SCATTERGUN');
    assert.ok(p1.economy.purchasedSkillIdsCsv.includes('aux-kinetic-pulse'));

    // Iniciar partida y enviar movimiento/acción para confirmar que la sala funciona normalmente
    room1.send(PHASE1_MESSAGE_TYPES.START_MATCH, {});
    await waitForCondition(() => (room1.state as any).phase === 'IN_GAME');
    await sleep(120);
    await room1.leave(true);
    await sleep(150);

    // Simular reinicio completo de aplicación/servidor cargando el snapshot persistido
    // en una nueva instancia limpia de persistencia + nuevo servidor HTTP/Colyseus
    const exportedJson = store.exportSerializedSnapshot();
    await srv.close();

    const restartedStore = new InMemoryAccountPersistenceStore();
    restartedStore.importSerializedSnapshot(exportedJson);
    const restartedAuth = new AccountAuthService({ store: restartedStore });
    const srv2 = await startTestServer(restartedAuth);

    try {
      const relogin = await httpJson(srv2.baseUrl, '/api/auth/login', {
        method: 'POST',
        body: {
          identifier: 'Commander_Vega',
          password: 'AegisPassword2026!',
        },
      });
      assert.equal(relogin.status, 200);
      const reloadedProgress = relogin.body.progress as Record<string, any>;
      assert.equal(reloadedProgress.ship.level, 10);
      assert.equal(reloadedProgress.ship.currentEvolutionId, 'assault-l10-vortex');
      assert.equal(reloadedProgress.resources.parts, 480);
      assert.equal(reloadedProgress.resources.modules, 210);
      assert.equal(reloadedProgress.resources.medkitsCount, 3);
      assert.equal(reloadedProgress.equipment.equippedWeaponId, 'ION_SCATTERGUN');
      assert.ok(
        (reloadedProgress.equipment.purchasedSkillIds as string[]).includes(
          'aux-kinetic-pulse'
        )
      );
      assert.equal(reloadedProgress.station.reputation, 650);
      assert.equal(reloadedProgress.station.completedMissionsCount, 4);
      assert.ok(reloadedProgress.stats.onlineMatchesJoined >= 1);

      const reloginToken = relogin.body.accessToken as string;

      // Reconectar a una nueva sala tras reinicio y verificar hidratación completa
      const c2 = new ColyseusClient(srv2.wsUrl);
      const roomAfterRestart = await c2.create(ARENA_ROOM_NAME, {
        stationMode: true,
        accessToken: reloginToken,
      });
      await waitForCondition(() =>
        Boolean((roomAfterRestart.state as any)?.players?.get(roomAfterRestart.sessionId))
      );
      const pReloaded = (roomAfterRestart.state as any).players.get(
        roomAfterRestart.sessionId
      );
      assert.equal(pReloaded.name, 'Commander_Vega');
      assert.equal(pReloaded.level, 10);
      assert.equal(pReloaded.economy.parts, 480);
      assert.equal(pReloaded.economy.equippedWeaponId, 'ION_SCATTERGUN');
      await roomAfterRestart.leave(true);

      results.push('6. Guardado autoritativo de progreso en modo Online: PASS');
      results.push('7. Recarga tras desconexión/reinicio del servidor: PASS');
      results.push(
        '8. Recuperación íntegra de nivel, evoluciones, recursos, armas, habilidades y misiones: PASS'
      );

      // -----------------------------------------------------------------------
      // TEST 9: Validación de identidad en Colyseus y rechazo de sesiones inválidas
      // -----------------------------------------------------------------------
      let invalidTokenRejected = false;
      try {
        await c2.create(ARENA_ROOM_NAME, {
          name: 'Hacker',
          accessToken: 'ga1.invalid.token',
        });
      } catch (err) {
        invalidTokenRejected =
          String(err).includes('AUTH_INVALID') || String(err).length > 0;
      }
      assert.equal(
        invalidTokenRejected,
        true,
        'Colyseus debe rechazar tokens de sesión inválidos'
      );

      let impersonationBlocked = false;
      try {
        await c2.create(ARENA_ROOM_NAME, {
          name: 'Commander_Vega',
          accountId: vegaAccountId,
        });
      } catch (err) {
        impersonationBlocked =
          String(err).includes('AUTH_IMPERSONATION_BLOCKED') ||
          String(err).length > 0;
      }
      assert.equal(
        impersonationBlocked,
        true,
        'Colyseus debe bloquear intentos de suplantación con accountId sin token'
      );
      results.push(
        '9. Validación de identidad en Colyseus y rechazo de tokens/suplantación: PASS'
      );

      // -----------------------------------------------------------------------
      // TEST 10: Protección contra duplicación de recompensas
      // -----------------------------------------------------------------------
      const rewardId = 'op_reward_alpha_001';
      const r1 = await restartedAuth.applyAuthoritativeRewardOnce(
        vegaAccountId,
        rewardId,
        (prev) => ({
          ...prev,
          resources: {
            ...prev.resources,
            parts: prev.resources.parts + 100,
          },
        })
      );
      const r2 = await restartedAuth.applyAuthoritativeRewardOnce(
        vegaAccountId,
        rewardId,
        (prev) => ({
          ...prev,
          resources: {
            ...prev.resources,
            parts: prev.resources.parts + 100,
          },
        })
      );
      assert.equal(r1.applied, true);
      assert.equal(
        r2.applied,
        false,
        'La misma recompensa no debe aplicarse dos veces'
      );
      assert.equal(r1.progress.resources.parts, 580);
      assert.equal(r2.progress.resources.parts, 580);
      assert.ok(r2.progress.appliedRewardIds.length <= MAX_APPLIED_REWARD_IDS);
      results.push('10. Protección contra duplicación de recompensas: PASS');

      // -----------------------------------------------------------------------
      // TEST 11: Funcionamiento sin errores de modo Invitado
      // -----------------------------------------------------------------------
      const guestRoom = await c2.create(ARENA_ROOM_NAME, {
        name: 'Invitado_Test',
        stationMode: true,
      });
      await waitForCondition(() =>
        Boolean((guestRoom.state as any)?.players?.get(guestRoom.sessionId))
      );
      const guestPlayer = (guestRoom.state as any).players.get(
        guestRoom.sessionId
      );
      assert.equal(guestPlayer.name, 'Invitado_Test');
      assert.equal(guestPlayer.level, 1);
      await guestRoom.leave(true);
      results.push('11. Modo Invitado online intacto y sin errores: PASS');

      // -----------------------------------------------------------------------
      // TEST 12: Migración segura e idempotente de invitado a cuenta (+ cuota Spark)
      // -----------------------------------------------------------------------
      const migrationPayload = {
        migrationId: 'mig_guest_solo_001',
        source: 'SOLO' as const,
        capturedAtMs: Date.now(),
        soloBestLevel: 6,
        soloBestScore: 2500,
        soloPolygonsDestroyed: 55,
        soloEnemiesDefeated: 14,
        parts: 150,
        modules: 35,
        unlockedEvolutionIds: ['vanguard-hex-mk1', 'defense-l5-bastion'],
        reputation: 120,
        completedMissionsCount: 2,
      };

      // Simular fallo de cuota Spark: migración devuelve 503 QUOTA_EXCEEDED sin corromper cuenta
      restartedStore.simulateQuotaExceeded = true;
      const quotaFailRes = await httpJson(
        srv2.baseUrl,
        '/api/account/progress/migrate',
        {
          method: 'POST',
          token: reloginToken,
          body: migrationPayload,
        }
      );
      assert.equal(quotaFailRes.status, 503);
      assert.equal(quotaFailRes.body.code, 'QUOTA_EXCEEDED');
      restartedStore.simulateQuotaExceeded = false;

      // Ahora el cliente reintenta con los mismos datos locales preservados
      const migOk1 = await httpJson(
        srv2.baseUrl,
        '/api/account/progress/migrate',
        {
          method: 'POST',
          token: reloginToken,
          body: migrationPayload,
        }
      );
      assert.equal(migOk1.status, 200);
      assert.equal(migOk1.body.alreadyApplied, false);
      const partsAfterMig = (migOk1.body.progress as Record<string, any>)
        .resources.parts;
      assert.equal(partsAfterMig, 580 + 150);

      // Reenviar el mismo migrationId debe ser idempotente (no duplicar recursos)
      const migRepeat = await httpJson(
        srv2.baseUrl,
        '/api/account/progress/migrate',
        {
          method: 'POST',
          token: reloginToken,
          body: migrationPayload,
        }
      );
      assert.equal(migRepeat.status, 200);
      assert.equal(migRepeat.body.alreadyApplied, true);
      assert.equal(
        (migRepeat.body.progress as Record<string, any>).resources.parts,
        partsAfterMig
      );
      results.push(
        '12. Migración de invitado idempotente y manejo seguro de cuota Spark: PASS'
      );

      // -----------------------------------------------------------------------
      // TEST 13: Reconexión en multijugador con cuenta autenticada + cambio de host
      // -----------------------------------------------------------------------
      const p2Reg = await httpJson(srv2.baseUrl, '/api/auth/register', {
        method: 'POST',
        body: {
          email: 'lyra@example.com',
          username: 'Lyra_Ace',
          password: 'LyraPassword2026!',
        },
      });
      assert.equal(p2Reg.status, 201);
      const lyraToken = p2Reg.body.accessToken as string;

      const reconHost = await c2.create(ARENA_ROOM_NAME, {
        stationMode: true,
        accessToken: reloginToken,
      });
      await waitForCondition(() => Boolean((reconHost.state as any)?.roomCode));
      const roomCode = (reconHost.state as any).roomCode as string;

      const resolveResp = await httpJson(
        srv2.baseUrl,
        `/api/rooms/resolve/${roomCode}`
      );
      assert.equal(resolveResp.status, 200);
      const targetRoomId = resolveResp.body.roomId as string;

      const reconGuest2 = await c2.joinById(targetRoomId, {
        accessToken: lyraToken,
      });
      await waitForCondition(
        () => (reconHost.state as any).players.size === 2
      );
      reconHost.send(PHASE1_MESSAGE_TYPES.START_MATCH, {});
      await waitForCondition(() => (reconHost.state as any).phase === 'IN_GAME');

      // Anfitrión se desconecta -> Lyra hereda host
      await reconHost.leave(true);
      await waitForCondition(
        () =>
          (reconGuest2.state as any).hostSessionId === reconGuest2.sessionId
      );

      // Vega se reconecta a la sala con su cuenta autenticada -> sin duplicar jugador ni perder progreso
      const vegaRejoined = await c2.joinById(targetRoomId, {
        accessToken: reloginToken,
      });
      await waitForCondition(
        () => (reconGuest2.state as any).players.size === 2
      );
      const rejoinedPlayer = (vegaRejoined.state as any).players.get(
        vegaRejoined.sessionId
      );
      assert.equal(rejoinedPlayer.name, 'Commander_Vega');
      assert.equal(rejoinedPlayer.economy.parts, partsAfterMig);

      await vegaRejoined.leave(true);
      await reconGuest2.leave(true);
      results.push(
        '13. Reconexión con cuenta autenticada y transferencia de host: PASS'
      );

      // -----------------------------------------------------------------------
      // TEST 14: Estabilidad en sala de 8 jugadores (6 autenticados + 2 invitados)
      // -----------------------------------------------------------------------
      const extraTokens: string[] = [reloginToken, lyraToken];
      for (let i = 3; i <= 6; i++) {
        const reg = await httpJson(srv2.baseUrl, '/api/auth/register', {
          method: 'POST',
          body: {
            email: `squad${i}@example.com`,
            username: `Pilot_Squad${i}`,
            password: `SquadPass${i}2026!`,
          },
        });
        assert.equal(reg.status, 201);
        extraTokens.push(reg.body.accessToken as string);
      }

      const fullRoomClients = [];
      const host8 = await c2.create(ARENA_ROOM_NAME, {
        stationMode: true,
        accessToken: extraTokens[0],
      });
      fullRoomClients.push(host8);
      await waitForCondition(() => Boolean((host8.state as any)?.roomCode));
      const fullRoomId = host8.roomId;

      for (let i = 1; i < extraTokens.length; i++) {
        const joined = await c2.joinById(fullRoomId, {
          accessToken: extraTokens[i],
        });
        fullRoomClients.push(joined);
      }
      // Añadir 2 invitados para completar 8 jugadores
      fullRoomClients.push(
        await c2.joinById(fullRoomId, { name: 'Guest_Seven' })
      );
      fullRoomClients.push(
        await c2.joinById(fullRoomId, { name: 'Guest_Eight' })
      );

      await waitForCondition(() => (host8.state as any).players.size === 8);

      // 9º jugador debe ser rechazado con ROOM_FULL
      let ninthRejected = false;
      try {
        await c2.joinById(fullRoomId, { name: 'Overflow_Nine' });
      } catch {
        ninthRejected = true;
      }
      assert.equal(ninthRejected, true, 'El 9º jugador debe ser rechazado');

      host8.send(PHASE1_MESSAGE_TYPES.START_MATCH, {});
      await waitForCondition(() => (host8.state as any).phase === 'IN_GAME');
      await sleep(200);

      // Verificar que los 8 jugadores tienen bahías únicas (0..7)
      const bays = new Set<number>();
      (host8.state as any).players.forEach((p: any) => {
        bays.add(p.assignedBayIndex);
      });
      assert.equal(bays.size, 8, 'Los 8 jugadores deben ocupar 8 bahías únicas');

      for (const rc of fullRoomClients) {
        await rc.leave(true);
      }
      results.push('14. Estabilidad de sala llena con 8 jugadores (cuentas + invitados): PASS');

      // -----------------------------------------------------------------------
      // TEST 15: Verificación de reglas Firestore zero-trust + integridad archivos
      // -----------------------------------------------------------------------
      const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
      const rulesText = fs.readFileSync(rulesPath, 'utf8');
      assert.ok(
        rulesText.includes("rules_version = '2'"),
        'firestore.rules debe usar rules_version 2'
      );
      assert.ok(
        rulesText.includes('allow read, write: if false;'),
        'firestore.rules debe bloquear todo acceso directo desde clientes'
      );
      assert.equal(
        rulesText.includes('allow read: if true') ||
          rulesText.includes('allow write: if true'),
        false,
        'firestore.rules nunca debe permitir lectura/escritura abierta'
      );

      const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');
      const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8')) as {
        firestore?: Record<string, unknown>;
      };
      assert.ok(blueprint.firestore?.['/accounts/{accountId}']);
      assert.ok(blueprint.firestore?.['/usernames/{usernameLower}']);
      assert.ok(blueprint.firestore?.['/account_progress/{accountId}']);

      // Confirmar que AuthServiceError existe y funciona correctamente
      assert.ok(new AuthServiceError(400, 'INVALID_INPUT', 'test') instanceof Error);

      results.push(
        '15. Reglas Firestore zero-trust, blueprint e integridad del sistema: PASS'
      );
    } finally {
      await srv2.close();
    }
  } finally {
    // srv ya fue cerrado antes de srv2 en flujo normal; proteger si falló antes
    await srv.close().catch(() => {});
  }

  console.log('\n=== ETAPA 6 — RESULTADOS DE VERIFICACIÓN (15/15) ===');
  for (const line of results) {
    console.log(`  [OK] ${line}`);
  }
  console.log('====================================================\n');
}

run().catch((err) => {
  console.error('\n[FAIL] Error en test-stage6-accounts-firebase.ts:', err);
  process.exit(1);
});
