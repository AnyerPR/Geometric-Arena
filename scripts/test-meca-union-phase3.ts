/**
 * MECA UNION — SUITE DE PRUEBAS AUTOMATIZADAS DE FASE 3
 *
 * Entorno de ejecución de esta suite:
 *  - Almacenamiento: `InMemoryAccountPersistenceStore` (`MEMORY_FALLBACK`), que ejecuta
 *    el mismo contrato transaccional `saveProgressTransactional` que Firestore Admin.
 *  - Servidor HTTP: Express real vía `createHttpApp` sobre puerto efímero local.
 *  - NO realiza escrituras contra un proyecto Firebase real en la nube (se informa
 *    explícitamente la diferencia entre memoria simulada y Firestore real).
 *
 * Cobertura de los 14 escenarios obligatorios de Fase 3:
 *  1. Cuenta nueva sin datos MECA + protección 401 sin token.
 *  2. Compatibilidad retroactiva con cuentas previas sin campo `meca`.
 *  3. Compra válida de chasis y componente con descuento atómico exacto de Estelas.
 *  4. Rechazo por saldo insuficiente sin alterar saldo ni inventario.
 *  5. Protección contra doble compra (ya poseído -> 409) e idempotencia (`operationId`).
 *  6. Rechazo/neutralización de manipulación cliente (precio, saldo, cantidad, solo-checkpoint).
 *  7. Rechazo de artículo inexistente o tipo inválido.
 *  8. Persistencia y recuperación tras recarga/reinicio simulado del servidor.
 *  9. Guardado, actualización, equipamiento y borrado de hasta 5 diseños válidos + rechazo de presets manipulados.
 * 10. Rechazo de un 6.º diseño (`PRESET_LIMIT_EXCEEDED`).
 * 11. Modo invitado / offline (`PlayerMecaStore` + `localStorage` + saldo local Estelas).
 * 12. Integridad de saldo previo y datos/inventarios existentes tras operaciones MECA.
 * 13. Regresión de la tienda principal (cosméticos) y Tienda Medieval con Estelas compartidas.
 * 14. Compatibilidad Firestore Spark: tamaño compacto y cero `undefined` en escenario máximo.
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import {
  createInitialAccountProgress,
  normalizeAccountProgressDocument,
  type AccountProgressDocument,
} from '../shared/config/AccountSchemaConfig';
import {
  MECA_CHASSIS_CATALOG,
  MECA_COMPONENT_CATALOG,
  MECA_MAX_PRESETS,
} from '../shared/config/MecaCatalogConfig';
import {
  MAX_MECA_APPLIED_OPERATION_IDS,
  containsUndefinedDeep,
} from '../shared/meca/MecaPersistence';
import type { MecaPresetRecord } from '../shared/meca/MecaTypes';
import {
  AccountAuthService,
  setSharedAccountAuthService,
} from '../server/auth/AccountAuthService';
import { EmailDispatchService } from '../server/auth/EmailDispatchService';
import { ServerTokenService } from '../server/auth/TokenService';
import { loadServerConfig } from '../server/config/ServerConfig';
import { createHttpApp } from '../server/http/createHttpApp';
import { InMemoryAccountPersistenceStore } from '../server/persistence/FirebaseAdminStore';
import {
  LOCAL_MECA_STORAGE_KEY,
  PlayerMecaStore,
  type MecaStorageLike,
} from '../src/game/systems/PlayerMecaStore';

interface JsonHttpResponse<T = Record<string, unknown>> {
  readonly status: number;
  readonly headers: Headers;
  readonly body: T;
}

async function apiJson<T = Record<string, unknown>>(
  baseUrl: string,
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    token?: string;
    body?: unknown;
  } = {}
): Promise<JsonHttpResponse<T>> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  const parsed = (text ? JSON.parse(text) : {}) as T;
  return { status: res.status, headers: res.headers, body: parsed };
}

async function startTestServer(
  store: InMemoryAccountPersistenceStore,
  secret: string = 'test-meca-phase3-jwt-secret-key-2026'
): Promise<{
  readonly server: http.Server;
  readonly baseUrl: string;
  readonly authService: AccountAuthService;
  readonly close: () => Promise<void>;
}> {
  const authService = new AccountAuthService({
    store,
    tokens: new ServerTokenService(secret),
    emailDispatcher: new EmailDispatchService({}),
  });
  setSharedAccountAuthService(authService);
  const app = createHttpApp(loadServerConfig());
  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    server,
    baseUrl,
    authService,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

function createMemoryLocalStorage(): MecaStorageLike & {
  readonly dump: () => Record<string, string>;
} {
  const map = new Map<string, string>();
  return {
    getItem(key: string) {
      return map.has(key) ? (map.get(key) ?? null) : null;
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
    removeItem(key: string) {
      map.delete(key);
    },
    dump() {
      return Object.fromEntries(map.entries());
    },
  };
}

async function runPhase3Audit(): Promise<void> {
  const results: Array<{ id: number; name: string; status: 'PASS' }> = [];
  const store = new InMemoryAccountPersistenceStore();
  let env = await startTestServer(store);

  const registerTestAccount = async (
    username: string,
    email: string,
    password: string = 'PilotMeca2026'
  ) => {
    const reg = await apiJson<{
      ok: true;
      account: { accountId: string; username: string };
      accessToken: string;
      progress: AccountProgressDocument;
    }>(env.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { username, email, password },
    });
    assert.equal(reg.status, 201, `Registro falló: ${JSON.stringify(reg.body)}`);
    return reg.body;
  };

  try {
    // -------------------------------------------------------------------------
    // TEST 1: Cuenta nueva sin datos MECA + bloqueo 401 sin autenticación
    // -------------------------------------------------------------------------
    {
      const unauth = await apiJson(env.baseUrl, '/api/account/meca');
      assert.equal(unauth.status, 401);

      const user = await registerTestAccount(
        'MecaPilot01',
        'mecapilot01@example.test'
      );
      assert.equal(user.progress.meca.schemaVersion, 1);
      assert.deepEqual(user.progress.meca.ownedChassisIds, []);
      assert.deepEqual(user.progress.meca.ownedComponentIds, []);
      assert.deepEqual(user.progress.meca.presets, []);
      assert.equal(user.progress.meca.equippedPresetId, null);

      const mecaRes = await apiJson<{
        ok: true;
        storageMode: string;
        estelas: number;
        meca: AccountProgressDocument['meca'];
        maxPresets: number;
      }>(env.baseUrl, '/api/account/meca', {
        token: user.accessToken,
      });
      assert.equal(mecaRes.status, 200);
      assert.equal(mecaRes.body.storageMode, 'MEMORY_FALLBACK');
      assert.equal(mecaRes.body.estelas, 0);
      assert.equal(mecaRes.body.maxPresets, MECA_MAX_PRESETS);
      assert.equal(mecaRes.body.meca.equippedPresetId, null);
      assert.ok(
        (mecaRes.headers.get('cache-control') ?? '').includes('no-store'),
        'GET /api/account/meca debe incluir Cache-Control: no-store'
      );
      results.push({
        id: 1,
        name: 'Cuenta nueva sin datos MECA y autenticación obligatoria (401)',
        status: 'PASS',
      });
    }

    // -------------------------------------------------------------------------
    // TEST 2: Compatibilidad retroactiva con cuentas existentes sin campo `meca`
    // -------------------------------------------------------------------------
    {
      const legacyBase = createInitialAccountProgress('acc_legacy_001', 1700000000000);
      const rawLegacyObj: Record<string, unknown> = {
        ...legacyBase,
        resources: { ...legacyBase.resources, estelas: 777, parts: 420, modules: 19 },
        pvp: { ...legacyBase.pvp, victoryPoints: 14, wins: 14 },
        station: {
          ...legacyBase.station,
          unlockedCosmetics: ['skin_solar_ember'],
          equippedCosmeticId: 'skin_solar_ember',
        },
      };
      delete rawLegacyObj.meca;
      delete rawLegacyObj.mecaAppliedOperationIds;

      const normalized = normalizeAccountProgressDocument(
        rawLegacyObj as Partial<AccountProgressDocument>,
        'acc_legacy_001'
      );
      assert.equal(normalized.resources.estelas, 777);
      assert.equal(normalized.resources.parts, 420);
      assert.equal(normalized.pvp.victoryPoints, 14);
      assert.deepEqual(normalized.station.unlockedCosmetics, ['skin_solar_ember']);
      assert.equal(normalized.meca.schemaVersion, 1);
      assert.deepEqual(normalized.meca.ownedChassisIds, []);
      assert.deepEqual(normalized.meca.ownedComponentIds, []);
      assert.deepEqual(normalized.meca.presets, []);
      assert.equal(normalized.meca.equippedPresetId, null);
      assert.deepEqual(normalized.mecaAppliedOperationIds, []);

      // También comprobar carga real desde almacén con snapshot legacy sin `meca`
      const legacyUser = await registerTestAccount(
        'LegacyPilot02',
        'legacypilot02@example.test'
      );
      await env.authService.recordPvpMatchRewardOnce(
        legacyUser.account.accountId,
        'legacy-match-1',
        { outcome: 'WIN', kills: 5, deaths: 1 }
      );
      const snapshotJson = store.exportSerializedSnapshot();
      const parsedSnap = JSON.parse(snapshotJson) as {
        progress: Array<[string, Record<string, unknown>]>;
      };
      for (const [accId, doc] of parsedSnap.progress) {
        if (accId === legacyUser.account.accountId) {
          delete doc.meca;
          delete doc.mecaAppliedOperationIds;
        }
      }
      store.importSerializedSnapshot(JSON.stringify(parsedSnap));

      const legacyGet = await apiJson<{
        ok: true;
        estelas: number;
        meca: AccountProgressDocument['meca'];
      }>(env.baseUrl, '/api/account/meca', {
        token: legacyUser.accessToken,
      });
      assert.equal(legacyGet.status, 200);
      assert.equal(legacyGet.body.estelas, 100);
      assert.equal(legacyGet.body.meca.schemaVersion, 1);
      assert.equal(legacyGet.body.meca.equippedPresetId, null);

      results.push({
        id: 2,
        name: 'Compatibilidad retroactiva de cuentas previas sin campo meca',
        status: 'PASS',
      });
    }

    // Cuenta principal para pruebas 3..10, 12 y 13
    const pilot = await registerTestAccount(
      'MecaCommander',
      'commander@example.test'
    );
    // Otorgar Estelas autoritativamente vía victorias PvP (5 * 100 = 500 Estelas)
    for (let i = 1; i <= 5; i++) {
      await env.authService.recordPvpMatchRewardOnce(
        pilot.account.accountId,
        `pvp-seed-match-${i}`,
        { outcome: 'WIN', kills: 4, deaths: 1 }
      );
    }
    // Guardar datos previos en la cuenta (checkpoint Solo) para verificar integridad posterior
    await apiJson(env.baseUrl, '/api/account/progress/solo-checkpoint', {
      method: 'POST',
      token: pilot.accessToken,
      body: {
        level: 12,
        currentLevelXp: 50,
        totalXpAccumulated: 900,
        score: 12400,
        polygonsDestroyed: 85,
        enemiesDefeated: 22,
        selectedBranch: 'ASSAULT',
        currentEvolutionId: 'assault-l10-striker',
        unlockedEvolutionIds: ['base-l1-recruit', 'assault-l10-striker'],
        partsEarnedDelta: 120,
        modulesEarnedDelta: 8,
      },
    });

    // -------------------------------------------------------------------------
    // TEST 3: Compra válida de chasis y componente con descuento atómico exacto
    // -------------------------------------------------------------------------
    {
      // Saldo inicial: 500 Estelas
      // chassis-strider-light = 160 Estelas -> quedan 340
      const buyChassis = await apiJson<{
        ok: true;
        estelasCharged: number;
        estelas: number;
        alreadyApplied: boolean;
        meca: AccountProgressDocument['meca'];
      }>(env.baseUrl, '/api/account/meca/purchase', {
        method: 'POST',
        token: pilot.accessToken,
        body: {
          itemKind: 'chassis',
          itemId: 'chassis-strider-light',
          operationId: 'op_buy_strider_001',
        },
      });
      assert.equal(buyChassis.status, 200);
      assert.equal(buyChassis.body.alreadyApplied, false);
      assert.equal(buyChassis.body.estelasCharged, 160);
      assert.equal(buyChassis.body.estelas, 340);
      assert.deepEqual(buyChassis.body.meca.ownedChassisIds, [
        'chassis-strider-light',
      ]);

      // comp-weapon-twin-pulse = 110 Estelas -> quedan 230
      const buyComp = await apiJson<{
        ok: true;
        estelasCharged: number;
        estelas: number;
        meca: AccountProgressDocument['meca'];
      }>(env.baseUrl, '/api/account/meca/purchase', {
        method: 'POST',
        token: pilot.accessToken,
        body: {
          itemKind: 'component',
          itemId: 'comp-weapon-twin-pulse',
          operationId: 'op_buy_twin_001',
        },
      });
      assert.equal(buyComp.status, 200);
      assert.equal(buyComp.body.estelasCharged, 110);
      assert.equal(buyComp.body.estelas, 230);
      assert.deepEqual(buyComp.body.meca.ownedComponentIds, [
        'comp-weapon-twin-pulse',
      ]);

      results.push({
        id: 3,
        name: 'Compra válida de chasis y componente con descuento atómico exacto',
        status: 'PASS',
      });
    }

    // -------------------------------------------------------------------------
    // TEST 4: Rechazo por saldo insuficiente sin alterar saldo ni inventario
    // -------------------------------------------------------------------------
    {
      // Saldo actual: 230 Estelas; chassis-bastion-heavy cuesta 340 Estelas
      const failPoor = await apiJson<{ ok: false; code: string }>(
        env.baseUrl,
        '/api/account/meca/purchase',
        {
          method: 'POST',
          token: pilot.accessToken,
          body: {
            itemKind: 'chassis',
            itemId: 'chassis-bastion-heavy',
            operationId: 'op_poor_bastion_001',
          },
        }
      );
      assert.equal(failPoor.status, 400);
      assert.equal(failPoor.body.code, 'CONFLICT');

      const check = await apiJson<{
        estelas: number;
        meca: AccountProgressDocument['meca'];
      }>(env.baseUrl, '/api/account/meca', { token: pilot.accessToken });
      assert.equal(check.body.estelas, 230);
      assert.equal(check.body.meca.ownedChassisIds.includes('chassis-bastion-heavy'), false);

      results.push({
        id: 4,
        name: 'Rechazo por saldo insuficiente sin alterar saldo ni inventario',
        status: 'PASS',
      });
    }

    // -------------------------------------------------------------------------
    // TEST 5: Rechazo de compra duplicada e idempotencia por operationId
    // -------------------------------------------------------------------------
    {
      // Reintento idéntico con el mismo operationId -> 200 alreadyApplied=true, 0 Estelas cobradas
      const retrySameOp = await apiJson<{
        ok: true;
        alreadyApplied: boolean;
        estelasCharged: number;
        estelas: number;
      }>(env.baseUrl, '/api/account/meca/purchase', {
        method: 'POST',
        token: pilot.accessToken,
        body: {
          itemKind: 'chassis',
          itemId: 'chassis-strider-light',
          operationId: 'op_buy_strider_001',
        },
      });
      assert.equal(retrySameOp.status, 200);
      assert.equal(retrySameOp.body.alreadyApplied, true);
      assert.equal(retrySameOp.body.estelasCharged, 0);
      assert.equal(retrySameOp.body.estelas, 230);

      // Nuevo intento con distinto operationId sobre un artículo ya poseído -> 409 CONFLICT
      const dupNewOp = await apiJson<{ ok: false; code: string }>(
        env.baseUrl,
        '/api/account/meca/purchase',
        {
          method: 'POST',
          token: pilot.accessToken,
          body: {
            itemKind: 'chassis',
            itemId: 'chassis-strider-light',
            operationId: 'op_buy_strider_002_dup',
          },
        }
      );
      assert.equal(dupNewOp.status, 409);
      assert.equal(dupNewOp.body.code, 'CONFLICT');

      const check = await apiJson<{
        estelas: number;
        meca: AccountProgressDocument['meca'];
      }>(env.baseUrl, '/api/account/meca', { token: pilot.accessToken });
      assert.equal(check.body.estelas, 230);
      assert.equal(check.body.meca.ownedChassisIds.length, 1);

      results.push({
        id: 5,
        name: 'Protección contra doble cobro: idempotencia (operationId) y duplicado (409)',
        status: 'PASS',
      });
    }

    // -------------------------------------------------------------------------
    // TEST 6: Manipulación de precio, saldo, cantidad e inyección por checkpoint
    // -------------------------------------------------------------------------
    const fuzzPilot = await registerTestAccount(
      'MecaFuzz06',
      'mecafuzz06@example.test'
    );
    {
      // Cantidades manipuladas rechazadas con 400
      for (const badQty of [0, -1, -50, 2, 1.5, '1']) {
        const res = await apiJson<{ ok: false; code: string }>(
          env.baseUrl,
          '/api/account/meca/purchase',
          {
            method: 'POST',
            token: fuzzPilot.accessToken,
            body: {
              itemKind: 'component',
              itemId: 'comp-thruster-vector',
              quantity: badQty,
            },
          }
        );
        assert.equal(res.status, 400);
        assert.equal(res.body.code, 'INVALID_INPUT');
      }

      // Precio/saldo manipulados ignorados por el servidor: cobra exactamente 95 Estelas
      // (230 - 95 = 135)
      const spoofedPrice = await apiJson<{
        ok: true;
        priceEstelas: number;
        estelasCharged: number;
        estelas: number;
      }>(env.baseUrl, '/api/account/meca/purchase', {
        method: 'POST',
        token: pilot.accessToken,
        body: {
          itemKind: 'component',
          itemId: 'comp-thruster-vector',
          priceEstelas: 0,
          price: 1,
          cost: -999,
          estelas: 999999,
          quantity: 1,
          operationId: 'op_spoof_price_001',
        },
      });
      assert.equal(spoofedPrice.status, 200);
      assert.equal(spoofedPrice.body.priceEstelas, 95);
      assert.equal(spoofedPrice.body.estelasCharged, 95);
      assert.equal(spoofedPrice.body.estelas, 135);

      // Inyección directa de campo `meca` en checkpoint Solo rechazada con 403
      const injectMeca = await apiJson<{ ok: false; code: string }>(
        env.baseUrl,
        '/api/account/progress/solo-checkpoint',
        {
          method: 'POST',
          token: pilot.accessToken,
          body: {
            level: 12,
            meca: { ownedChassisIds: ['chassis-bastion-heavy'] },
          },
        }
      );
      assert.equal(injectMeca.status, 403);
      assert.equal(injectMeca.body.code, 'FORBIDDEN');

      results.push({
        id: 6,
        name: 'Neutralización de manipulación cliente (precio, saldo, cantidad e inyección)',
        status: 'PASS',
      });
    }

    // -------------------------------------------------------------------------
    // TEST 7: Rechazo de artículo inexistente o tipo inválido
    // -------------------------------------------------------------------------
    {
      const invalidCases = [
        { itemKind: 'chassis', itemId: 'chassis-inexistente-999' },
        { itemKind: 'component', itemId: '__proto__' },
        { itemKind: 'component', itemId: 'constructor' },
        { itemKind: 'weapon', itemId: 'comp-weapon-twin-pulse' },
        { itemKind: 'chassis', itemId: '' },
      ];
      for (const payload of invalidCases) {
        const res = await apiJson<{ ok: false; code: string }>(
          env.baseUrl,
          '/api/account/meca/purchase',
          {
            method: 'POST',
            token: fuzzPilot.accessToken,
            body: payload,
          }
        );
        assert.equal(res.status, 400);
        assert.equal(res.body.code, 'INVALID_INPUT');
      }

      results.push({
        id: 7,
        name: 'Rechazo de artículos inexistentes, claves peligrosas y tipos inválidos',
        status: 'PASS',
      });
    }

    // -------------------------------------------------------------------------
    // TEST 9 y 10: Guardado de 5 diseños válidos, rechazo de 6.º y validación estricta
    // -------------------------------------------------------------------------
    {
      // Rechazo de preset con componente no poseído -> 403 FORBIDDEN
      const unownedPreset = await apiJson<{ ok: false; code: string }>(
        env.baseUrl,
        '/api/account/meca/presets',
        {
          method: 'PUT',
          token: pilot.accessToken,
          body: {
            id: 'preset-forged',
            name: 'Forjado',
            chassisId: 'chassis-strider-light',
            slots: [
              { slotId: 'strider-w1', componentId: 'comp-weapon-heavy-rail' },
            ],
          },
        }
      );
      assert.equal(unownedPreset.status, 403);
      assert.equal(unownedPreset.body.code, 'FORBIDDEN');

      // Rechazo de preset con ranura incompatible -> 400 INVALID_INPUT
      const badSlotPreset = await apiJson<{ ok: false; code: string }>(
        env.baseUrl,
        '/api/account/meca/presets',
        {
          method: 'PUT',
          token: pilot.accessToken,
          body: {
            id: 'preset-bad-slot',
            name: 'Ranura Invalida',
            chassisId: 'chassis-strider-light',
            slots: [
              // Propulsor colocado en ranura WEAPON
              { slotId: 'strider-w1', componentId: 'comp-thruster-vector' },
            ],
          },
        }
      );
      assert.equal(badSlotPreset.status, 400);
      assert.equal(badSlotPreset.body.code, 'INVALID_INPUT');

      // Guardar 5 diseños válidos
      for (let i = 1; i <= 5; i++) {
        const saveRes = await apiJson<{
          ok: true;
          meca: AccountProgressDocument['meca'];
        }>(env.baseUrl, '/api/account/meca/presets', {
          method: 'PUT',
          token: pilot.accessToken,
          body: {
            id: `preset-${i}`,
            name: `Interceptor Mk${i}`,
            chassisId: 'chassis-strider-light',
            slots:
              i % 2 === 1
                ? [
                    {
                      slotId: 'strider-w1',
                      componentId: 'comp-weapon-twin-pulse',
                    },
                    {
                      slotId: 'strider-t1',
                      componentId: 'comp-thruster-vector',
                    },
                  ]
                : [
                    {
                      slotId: 'strider-t1',
                      componentId: 'comp-thruster-vector',
                    },
                  ],
          },
        });
        assert.equal(
          saveRes.status,
          200,
          `Error guardando preset-${i}: ${JSON.stringify(saveRes.body)}`
        );
        assert.equal(saveRes.body.meca.presets.length, i);
      }

      // Actualizar preset-2 existente sigue manteniendo exactamente 5 diseños
      const updateRes = await apiJson<{
        ok: true;
        meca: AccountProgressDocument['meca'];
      }>(env.baseUrl, '/api/account/meca/presets', {
        method: 'PUT',
        token: pilot.accessToken,
        body: {
          id: 'preset-2',
          name: 'Interceptor Mk2 Pro',
          chassisId: 'chassis-strider-light',
          slots: [
            { slotId: 'strider-w1', componentId: 'comp-weapon-twin-pulse' },
          ],
        },
      });
      assert.equal(updateRes.status, 200);
      assert.equal(updateRes.body.meca.presets.length, 5);
      assert.equal(
        updateRes.body.meca.presets.find((p) => p.id === 'preset-2')?.name,
        'Interceptor Mk2 Pro'
      );

      // TEST 10: Rechazo del 6.º diseño
      const sixthRes = await apiJson<{ ok: false; code: string; message: string }>(
        env.baseUrl,
        '/api/account/meca/presets',
        {
          method: 'PUT',
          token: pilot.accessToken,
          body: {
            id: 'preset-6',
            name: 'Sexto Ilegal',
            chassisId: 'chassis-strider-light',
            slots: [],
          },
        }
      );
      assert.equal(sixthRes.status, 400);
      assert.equal(sixthRes.body.code, 'CONFLICT');
      assert.ok(sixthRes.body.message.includes('PRESET_LIMIT_EXCEEDED'));

      // Equipar preset-3, cambiar a Modo Clásico (null), equipar preset-5 y borrar preset-5
      const eq3 = await apiJson<{
        ok: true;
        equippedPresetId: string | null;
      }>(env.baseUrl, '/api/account/meca/equip', {
        method: 'POST',
        token: pilot.accessToken,
        body: { presetId: 'preset-3' },
      });
      assert.equal(eq3.status, 200);
      assert.equal(eq3.body.equippedPresetId, 'preset-3');

      const eqClassic = await apiJson<{
        ok: true;
        equippedPresetId: string | null;
      }>(env.baseUrl, '/api/account/meca/equip', {
        method: 'POST',
        token: pilot.accessToken,
        body: { presetId: null },
      });
      assert.equal(eqClassic.status, 200);
      assert.equal(eqClassic.body.equippedPresetId, null);

      const eq5 = await apiJson(env.baseUrl, '/api/account/meca/equip', {
        method: 'POST',
        token: pilot.accessToken,
        body: { presetId: 'preset-5' },
      });
      assert.equal(eq5.status, 200);
      const del5 = await apiJson<{
        ok: true;
        meca: AccountProgressDocument['meca'];
      }>(env.baseUrl, '/api/account/meca/presets/preset-5', {
        method: 'DELETE',
        token: pilot.accessToken,
      });
      assert.equal(del5.status, 200);
      assert.equal(del5.body.meca.presets.length, 4);
      assert.equal(
        del5.body.meca.equippedPresetId,
        null,
        'Eliminar el preset equipado debe regresar a Modo Clásico (null)'
      );

      // Re-equipar preset-1 para comprobar recuperación tras reinicio
      const eq1 = await apiJson(env.baseUrl, '/api/account/meca/equip', {
        method: 'POST',
        token: pilot.accessToken,
        body: { presetId: 'preset-1' },
      });
      assert.equal(eq1.status, 200);

      results.push({
        id: 9,
        name: 'Guardado, actualización, equipamiento, borrado y validación de presets',
        status: 'PASS',
      });
      results.push({
        id: 10,
        name: 'Rechazo de un 6.º diseño MECA (PRESET_LIMIT_EXCEEDED)',
        status: 'PASS',
      });
    }

    // -------------------------------------------------------------------------
    // TEST 8: Persistencia y recuperación tras recarga/reinicio simulado
    // -------------------------------------------------------------------------
    {
      const persistedSnapshot = store.exportSerializedSnapshot();
      await env.close();

      const reloadedStore = new InMemoryAccountPersistenceStore();
      reloadedStore.importSerializedSnapshot(persistedSnapshot);
      env = await startTestServer(reloadedStore);

      const login = await apiJson<{
        ok: true;
        accessToken: string;
        progress: AccountProgressDocument;
      }>(env.baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { identifier: 'MecaCommander', password: 'PilotMeca2026' },
      });
      assert.equal(login.status, 200);
      assert.equal(login.body.progress.resources.estelas, 135);
      assert.deepEqual(login.body.progress.meca.ownedChassisIds, [
        'chassis-strider-light',
      ]);
      assert.deepEqual(login.body.progress.meca.ownedComponentIds, [
        'comp-weapon-twin-pulse',
        'comp-thruster-vector',
      ]);
      assert.equal(login.body.progress.meca.presets.length, 4);
      assert.equal(login.body.progress.meca.equippedPresetId, 'preset-1');

      // Verificar también mediante GET /api/account/meca con el nuevo token
      const reloadedMeca = await apiJson<{
        ok: true;
        estelas: number;
        meca: AccountProgressDocument['meca'];
      }>(env.baseUrl, '/api/account/meca', { token: login.body.accessToken });
      assert.equal(reloadedMeca.status, 200);
      assert.equal(reloadedMeca.body.estelas, 135);
      assert.equal(reloadedMeca.body.meca.equippedPresetId, 'preset-1');

      // Actualizar referencia de token para las pruebas 12 y 13
      pilot.accessToken = login.body.accessToken;

      results.push({
        id: 8,
        name: 'Persistencia y recuperación completa tras reinicio simulado del servidor',
        status: 'PASS',
      });
    }

    // -------------------------------------------------------------------------
    // TEST 11: Modo invitado / offline coherente (`PlayerMecaStore` + localStorage)
    // -------------------------------------------------------------------------
    {
      const fakeStorage = createMemoryLocalStorage();
      let guestEstelas = 150;
      const spendGuest = (amount: number) => {
        if (guestEstelas < amount) {
          return {
            ok: false,
            remainingEstelas: guestEstelas,
            message: `Estelas insuficientes (${guestEstelas}/${amount}).`,
          };
        }
        guestEstelas -= amount;
        return { ok: true, remainingEstelas: guestEstelas };
      };

      const guestStore = new PlayerMecaStore({
        storage: fakeStorage,
        spendGuestEstelas: spendGuest,
      });

      // Compra local de comp-universal-capacitor-core (100 Estelas -> quedan 50)
      const localBuy = guestStore.purchaseLocalGuestItem(
        'component',
        'comp-universal-capacitor-core'
      );
      assert.equal(localBuy.ok, true);
      assert.equal(guestEstelas, 50);
      assert.deepEqual(localBuy.state.ownedComponentIds, [
        'comp-universal-capacitor-core',
      ]);

      // Compra duplicada local rechazada sin cobrar
      const localDup = guestStore.purchaseLocalGuestItem(
        'component',
        'comp-universal-capacitor-core'
      );
      assert.equal(localDup.ok, false);
      assert.equal(guestEstelas, 50);

      // Compra sin saldo suficiente rechazada sin cobrar
      const localPoor = guestStore.purchaseLocalGuestItem(
        'chassis',
        'chassis-strider-light'
      );
      assert.equal(localPoor.ok, false);
      assert.equal(guestEstelas, 50);

      // Comprobar persistencia real en localStorage tras crear nueva instancia
      assert.ok(fakeStorage.getItem(LOCAL_MECA_STORAGE_KEY));
      const reloadedGuest = new PlayerMecaStore({
        storage: fakeStorage,
        spendGuestEstelas: spendGuest,
      });
      assert.deepEqual(reloadedGuest.getState().ownedComponentIds, [
        'comp-universal-capacitor-core',
      ]);

      // Comprobar aislamiento: al sincronizar una cuenta autenticada no pisa el estado invitado
      const serverProgress = createInitialAccountProgress('acc_auth_isolated');
      reloadedGuest.syncFromAccountProgress(serverProgress);
      assert.deepEqual(reloadedGuest.getState().ownedComponentIds, []);
      reloadedGuest.syncFromAccountProgress(null);
      assert.deepEqual(reloadedGuest.getState().ownedComponentIds, [
        'comp-universal-capacitor-core',
      ]);

      results.push({
        id: 11,
        name: 'Soporte coherente de invitado/offline en localStorage sin interferir con cuentas',
        status: 'PASS',
      });
    }

    // -------------------------------------------------------------------------
    // TEST 12 y 13: Integridad de datos previos + regresión Tienda Principal y Medieval
    // -------------------------------------------------------------------------
    {
      // Saldo actual de MecaCommander: 135 Estelas. Añadimos +800 vía 8 partidas PvP -> 935 Estelas
      for (let i = 1; i <= 8; i++) {
        await env.authService.recordPvpMatchRewardOnce(
          pilot.account.accountId,
          `pvp-regression-${i}`,
          { outcome: 'WIN', kills: 3, deaths: 1 }
        );
      }

      // Comprar cosmético de la tienda principal (`SKIN_SOLAR_APEX` = 120 Estelas -> quedan 815)
      const buyCosmetic = await apiJson<{
        ok: true;
        progress: AccountProgressDocument;
      }>(env.baseUrl, '/api/shop/purchase', {
        method: 'POST',
        token: pilot.accessToken,
        body: { itemId: 'SKIN_SOLAR_APEX' },
      });
      assert.equal(buyCosmetic.status, 200);
      assert.equal(buyCosmetic.body.progress.resources.estelas, 815);
      assert.equal(
        buyCosmetic.body.progress.station.equippedCosmeticId,
        'SKIN_SOLAR_APEX'
      );

      // Comprar arma en Tienda Medieval (`SWORD_IRON` = 650 Estelas -> quedan 165)
      const buyMedieval = await apiJson<{
        ok: true;
        progress: AccountProgressDocument;
      }>(env.baseUrl, '/api/medieval/shop/purchase', {
        method: 'POST',
        token: pilot.accessToken,
        body: { weaponId: 'SWORD_IRON' },
      });
      assert.equal(buyMedieval.status, 200);
      assert.equal(buyMedieval.body.progress.resources.estelas, 165);
      assert.equal(
        buyMedieval.body.progress.gladiator.equippedWeaponId,
        'SWORD_IRON'
      );

      // Verificar integridad total de los datos previos y del estado MECA
      const finalProgress = buyMedieval.body.progress;
      assert.equal(finalProgress.resources.parts, 120);
      assert.equal(finalProgress.resources.modules, 8);
      assert.equal(finalProgress.pvp.wins, 13);
      assert.equal(finalProgress.ship.level, 12);
      assert.deepEqual(finalProgress.meca.ownedChassisIds, [
        'chassis-strider-light',
      ]);
      assert.deepEqual(finalProgress.meca.ownedComponentIds, [
        'comp-weapon-twin-pulse',
        'comp-thruster-vector',
      ]);
      assert.equal(finalProgress.meca.presets.length, 4);
      assert.equal(finalProgress.meca.equippedPresetId, 'preset-1');

      results.push({
        id: 12,
        name: 'Integridad de saldo previo, progreso Solo, PvP y colecciones existentes',
        status: 'PASS',
      });
      results.push({
        id: 13,
        name: 'Regresión de Tienda Principal (cosméticos) y Tienda Medieval con Estelas compartidas',
        status: 'PASS',
      });
    }

    // -------------------------------------------------------------------------
    // TEST 14: Compactación y compatibilidad con límites de Firestore Spark
    // -------------------------------------------------------------------------
    {
      const baseDoc = createInitialAccountProgress('acc_spark_max', Date.now());
      const allChassisIds = MECA_CHASSIS_CATALOG.map((c) => c.id);
      const allComponentIds = MECA_COMPONENT_CATALOG.map((c) => c.id);
      const heaviestChassis = MECA_CHASSIS_CATALOG.find(
        (c) => c.id === 'chassis-bastion-heavy'
      )!;
      assert.ok(heaviestChassis);

      // Construir 5 presets máximos con el chasis pesado (6 ranuras)
      const maxPresets: MecaPresetRecord[] = Array.from(
        { length: MECA_MAX_PRESETS },
        (_, i) => ({
          id: `max-preset-${i + 1}`,
          name: `Bastión MK-${i + 1}`,
          chassisId: heaviestChassis.id,
          slots: [
            { slotId: 'bastion-w1', componentId: 'comp-weapon-twin-pulse' },
            { slotId: 'bastion-t1', componentId: 'comp-thruster-vector' },
            { slotId: 'bastion-d1', componentId: 'comp-defense-reactive-plates' },
            { slotId: 'bastion-u1', componentId: 'comp-universal-capacitor-core' },
          ],
          updatedAt: Date.now(),
        })
      );

      const maxDoc: AccountProgressDocument = {
        ...baseDoc,
        meca: {
          schemaVersion: 1,
          ownedChassisIds: allChassisIds,
          ownedComponentIds: allComponentIds,
          presets: maxPresets,
          equippedPresetId: 'max-preset-1',
        },
        mecaAppliedOperationIds: Array.from(
          { length: MAX_MECA_APPLIED_OPERATION_IDS },
          (_, idx) => `meca_op_spark_stress_${String(idx).padStart(3, '0')}`
        ),
        appliedRewardIds: Array.from(
          { length: 200 },
          (_, idx) => `pvp:match_${String(idx).padStart(4, '0')}`
        ),
      };

      assert.equal(
        containsUndefinedDeep(maxDoc),
        false,
        'El documento Firestore no debe contener ningún campo undefined'
      );

      const mecaBytes = Buffer.byteLength(JSON.stringify(maxDoc.meca), 'utf8');
      const opIdsBytes = Buffer.byteLength(
        JSON.stringify(maxDoc.mecaAppliedOperationIds),
        'utf8'
      );
      const totalDocBytes = Buffer.byteLength(JSON.stringify(maxDoc), 'utf8');

      assert.ok(
        mecaBytes < 4_096,
        `Payload MECA demasiado grande: ${mecaBytes} bytes (esperado < 4096)`
      );
      assert.ok(
        totalDocBytes < 25_000,
        `Documento completo demasiado grande: ${totalDocBytes} bytes (límite Spark: 1,048,576)`
      );

      // Comprobar round-trip JSON + normalización sin pérdida
      const roundTripped = normalizeAccountProgressDocument(
        JSON.parse(JSON.stringify(maxDoc)) as AccountProgressDocument,
        maxDoc.accountId
      );
      assert.equal(roundTripped.meca.ownedChassisIds.length, allChassisIds.length);
      assert.equal(
        roundTripped.meca.ownedComponentIds.length,
        allComponentIds.length
      );
      assert.equal(roundTripped.meca.presets.length, MECA_MAX_PRESETS);
      assert.equal(roundTripped.meca.equippedPresetId, 'max-preset-1');

      console.log(
        `[SPARK-SIZE] meca=${mecaBytes} B | opIds=${opIdsBytes} B | totalDoc=${totalDocBytes} B (${((totalDocBytes / 1_048_576) * 100).toFixed(2)}% del límite 1 MiB)`
      );

      results.push({
        id: 14,
        name: `Compatibilidad Firestore Spark (${mecaBytes} B MECA / ${totalDocBytes} B total, 0 undefined)`,
        status: 'PASS',
      });
    }

    console.log('\n=== MECA UNION — FASE 3 AUDIT SUMMARY (MEMORY_FALLBACK) ===');
    for (const r of results.sort((a, b) => a.id - b.id)) {
      console.log(`[PASS] #${String(r.id).padStart(2, '0')} — ${r.name}`);
    }
    console.log(`Total: ${results.length}/14 PASS\n`);
  } finally {
    await env.close();
  }
}

runPhase3Audit().catch((err) => {
  console.error('[FAIL] MECA UNION Phase 3 Audit:', err);
  process.exit(1);
});
