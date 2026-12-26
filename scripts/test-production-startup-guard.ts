/**
 * SUITE DE PRUEBAS — PROTECCIÓN ESTRICTA DE PRODUCCIÓN (FIREBASE ADMIN + AUTH_TOKEN_SECRET)
 *
 * NOTA HONESTA:
 *  Estas son pruebas automatizadas locales que validan la lógica fail-fast,
 *  la validación de configuración, el bloqueo real de arranque de `server.ts`
 *  y el contrato de verificación de solo lectura de `FirestoreAdminPersistenceStore`.
 *  NO sustituyen una comprobación real contra el proyecto Firebase publicado en Render.
 *
 * Ejecutar con:
 *   npx tsx scripts/test-production-startup-guard.ts
 */

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { deleteApp, getApps } from 'firebase-admin/app';
import type { Firestore } from 'firebase-admin/firestore';
import { loadServerConfig } from '../server/config/ServerConfig';
import { verifyProductionStartupRequirements } from '../server/config/ProductionStartupGuard';
import {
  AccountAuthService,
  setSharedAccountAuthService,
} from '../server/auth/AccountAuthService';
import {
  AuthTokenConfigError,
  PRODUCTION_AUTH_TOKEN_SECRET_MIN_LENGTH,
  ServerTokenService,
  validateAuthTokenSecretConfig,
} from '../server/auth/TokenService';
import {
  FirebaseStartupError,
  FirestoreAdminPersistenceStore,
  InMemoryAccountPersistenceStore,
  createAccountPersistenceStoreFromEnv,
  sanitizeErrorForLog,
} from '../server/persistence/FirebaseAdminStore';
import { createHttpApp } from '../server/http/createHttpApp';

const VALID_PROD_SECRET_32 = 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6'; // 32 chars exactos
const VALID_PROD_SECRET_48 = 'ProdSecret_GeometricArena_MecaUnion_2026_Secure!'; // 48 chars
const SHORT_PROD_SECRET_31 = '1234567890123456789012345678901'; // 31 chars

function runServerSubprocess(envOverrides: Record<string, string | undefined>): {
  status: number | null;
  stdout: string;
  stderr: string;
} {
  const cleanEnv: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    STANDALONE_SERVER: 'true',
    PORT: '0',
    HOST: '127.0.0.1',
  };
  for (const [key, value] of Object.entries(envOverrides)) {
    if (value !== undefined) {
      cleanEnv[key] = value;
    }
  }

  const tsxBin = path.resolve(process.cwd(), 'node_modules/.bin/tsx');
  const res = spawnSync(tsxBin, ['server.ts'], {
    cwd: process.cwd(),
    env: cleanEnv,
    encoding: 'utf8',
    timeout: 15_000,
  });

  return {
    status: res.status,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
  };
}

interface HttpJsonResult<T = Record<string, unknown>> {
  readonly status: number;
  readonly body: T;
}

async function httpJson<T = Record<string, unknown>>(
  baseUrl: string,
  route: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
    body?: unknown;
    token?: string;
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
          resolve({ status: res.statusCode ?? 0, body: parsed as T });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function createReadOnlyFirestoreStub(behavior: {
  onGet: (collectionName: string, docId: string) => Promise<{ exists: boolean }>;
}): {
  db: Firestore;
  readCalls: Array<{ collection: string; docId: string }>;
  writeCalls: string[];
} {
  const readCalls: Array<{ collection: string; docId: string }> = [];
  const writeCalls: string[] = [];

  const dbStub = {
    collection: (collectionName: string) => ({
      doc: (docId: string) => ({
        get: async () => {
          readCalls.push({ collection: collectionName, docId });
          return behavior.onGet(collectionName, docId);
        },
        set: async () => {
          writeCalls.push(`set:${collectionName}/${docId}`);
        },
        update: async () => {
          writeCalls.push(`update:${collectionName}/${docId}`);
        },
        delete: async () => {
          writeCalls.push(`delete:${collectionName}/${docId}`);
        },
        create: async () => {
          writeCalls.push(`create:${collectionName}/${docId}`);
        },
      }),
    }),
  } as unknown as Firestore;

  return { db: dbStub, readCalls, writeCalls };
}

async function run(): Promise<void> {
  const results: string[] = [];

  // =========================================================================
  // 1. Producción + Firebase ausente -> arranque bloqueado
  // =========================================================================
  assert.throws(
    () =>
      createAccountPersistenceStoreFromEnv({
        isProduction: true,
        env: { NODE_ENV: 'production' },
      }),
    (err: unknown) =>
      err instanceof FirebaseStartupError &&
      err.code === 'FIREBASE_CONFIG_MISSING' &&
      err.message.includes('MEMORY_FALLBACK')
  );

  const bootMissingFirebase = runServerSubprocess({
    NODE_ENV: 'production',
    AUTH_TOKEN_SECRET: VALID_PROD_SECRET_48,
  });
  assert.notEqual(
    bootMissingFirebase.status,
    0,
    'server.ts debe fallar en producción cuando falta Firebase'
  );
  assert.ok(
    bootMissingFirebase.stderr.includes('Firebase Admin es obligatorio en producción'),
    `Error esperado no encontrado en stderr: ${bootMissingFirebase.stderr}`
  );
  assert.equal(
    bootMissingFirebase.stdout.includes('escuchando en http://'),
    false,
    'No debe abrir puerto HTTP/Colyseus cuando falta Firebase en producción'
  );
  assert.equal(
    (bootMissingFirebase.stderr + bootMissingFirebase.stdout).includes(
      VALID_PROD_SECRET_48
    ),
    false,
    'Nunca debe filtrar AUTH_TOKEN_SECRET en los logs'
  );
  results.push('1. Producción + Firebase ausente -> arranque bloqueado: PASS');

  // =========================================================================
  // 2. Producción + Firebase inválido -> arranque bloqueado
  // =========================================================================
  // 2a. JSON corrupto
  assert.throws(
    () =>
      createAccountPersistenceStoreFromEnv({
        isProduction: true,
        env: {
          NODE_ENV: 'production',
          FIREBASE_SERVICE_ACCOUNT_JSON: '{not-valid-json',
        },
      }),
    (err: unknown) =>
      err instanceof FirebaseStartupError &&
      err.code === 'FIREBASE_CONFIG_INVALID'
  );

  // 2b. JSON con PEM falso / corrupto
  const sentinelPrivateKey = 'SUPER_SECRET_SENTINEL_KEY_DO_NOT_LOG_998877';
  const invalidJsonPayload = JSON.stringify({
    project_id: 'geometric-arena-test',
    client_email: 'firebase-adminsdk@geometric-arena-test.iam.gserviceaccount.com',
    private_key: `-----BEGIN PRIVATE KEY-----\n${sentinelPrivateKey}\n-----END PRIVATE KEY-----\n`,
  });
  assert.throws(
    () =>
      createAccountPersistenceStoreFromEnv({
        isProduction: true,
        env: {
          NODE_ENV: 'production',
          FIREBASE_SERVICE_ACCOUNT_JSON: invalidJsonPayload,
        },
      }),
    (err: unknown) =>
      err instanceof FirebaseStartupError &&
      err.code === 'FIREBASE_CONFIG_INVALID' &&
      !err.message.includes(sentinelPrivateKey)
  );

  // 2c. Variables individuales parciales
  assert.throws(
    () =>
      createAccountPersistenceStoreFromEnv({
        isProduction: true,
        env: {
          NODE_ENV: 'production',
          FIREBASE_PROJECT_ID: 'geometric-arena-test',
        },
      }),
    (err: unknown) =>
      err instanceof FirebaseStartupError &&
      err.code === 'FIREBASE_CONFIG_INVALID'
  );

  // 2d. Subproceso real de server.ts con JSON inválido y verificación de cero fuga de credenciales
  const bootInvalidFirebase = runServerSubprocess({
    NODE_ENV: 'production',
    AUTH_TOKEN_SECRET: VALID_PROD_SECRET_48,
    FIREBASE_SERVICE_ACCOUNT_JSON: invalidJsonPayload,
  });
  assert.notEqual(
    bootInvalidFirebase.status,
    0,
    'server.ts debe fallar en producción con credenciales de Firebase inválidas'
  );
  assert.equal(
    (bootInvalidFirebase.stderr + bootInvalidFirebase.stdout).includes(
      sentinelPrivateKey
    ),
    false,
    'Nunca debe exponer contenido de private_key en logs'
  );
  assert.equal(
    bootInvalidFirebase.stdout.includes('escuchando en http://'),
    false,
    'No debe abrir puerto HTTP/Colyseus con credenciales inválidas'
  );

  // 2e. Defensa en profundidad: prohibir MEMORY_FALLBACK incluso si se inyecta en AccountAuthService con NODE_ENV=production
  const prevNodeEnv = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    assert.throws(
      () =>
        new AccountAuthService({
          store: new InMemoryAccountPersistenceStore(),
          tokens: new ServerTokenService({
            secretOverride: VALID_PROD_SECRET_32,
            isProduction: true,
          }),
        }),
      (err: unknown) =>
        err instanceof FirebaseStartupError &&
        err.code === 'MEMORY_FALLBACK_FORBIDDEN_IN_PRODUCTION'
    );
  } finally {
    process.env.NODE_ENV = prevNodeEnv;
  }

  results.push('2. Producción + Firebase inválido -> arranque bloqueado: PASS');

  // =========================================================================
  // 3. Producción + Firestore inaccesible -> arranque bloqueado (sin falsos positivos)
  // =========================================================================
  // 3a. Fallo de permisos/credenciales en la lectura de solo lectura de Firestore
  const unreachableStub = createReadOnlyFirestoreStub({
    onGet: async () => {
      throw new Error('7 PERMISSION_DENIED: Missing or insufficient permissions.');
    },
  });
  const unreachableStore = new FirestoreAdminPersistenceStore(unreachableStub.db);
  const unreachableAuthService = new AccountAuthService({
    store: unreachableStore,
    tokens: new ServerTokenService({
      secretOverride: VALID_PROD_SECRET_32,
      isProduction: true,
    }),
  });

  let listenReached = false;
  await assert.rejects(
    async () => {
      await verifyProductionStartupRequirements({
        config: { ...loadServerConfig(), isProduction: true },
        authService: unreachableAuthService,
        env: {
          NODE_ENV: 'production',
          AUTH_TOKEN_SECRET: VALID_PROD_SECRET_32,
        },
        firestoreConnectivityTimeoutMs: 2000,
      });
      listenReached = true;
    },
    (err: unknown) =>
      err instanceof FirebaseStartupError &&
      err.code === 'FIRESTORE_UNREACHABLE'
  );
  assert.equal(listenReached, false, 'El servidor no debe continuar al listen');
  assert.equal(
    unreachableStub.readCalls.length,
    1,
    'Debe ejecutar exactamente 1 lectura de comprobación'
  );
  assert.equal(
    unreachableStub.writeCalls.length,
    0,
    'La comprobación de arranque nunca debe crear, modificar ni eliminar documentos'
  );

  // 3b. Evitar falso positivo: clave RSA PEM sintácticamente válida que pasa initializeApp()
  //     y getFirestore(), pero falla en la comprobación real de conectividad (verifyConnectivity)
  const ephemeralRsa = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const fakeValidPemJson = JSON.stringify({
    project_id: 'nonexistent-geometric-arena-probe-000',
    client_email:
      'probe@nonexistent-geometric-arena-probe-000.iam.gserviceaccount.com',
    private_key: ephemeralRsa.privateKey,
  });
  const tempAppName = 'geometric-arena-probe-test-app';
  try {
    const initializedStore = createAccountPersistenceStoreFromEnv({
      isProduction: true,
      appName: tempAppName,
      env: {
        NODE_ENV: 'production',
        FIREBASE_SERVICE_ACCOUNT_JSON: fakeValidPemJson,
      },
    });
    assert.equal(initializedStore.storageMode, 'FIRESTORE_ACTIVE');
    assert.equal(typeof initializedStore.verifyConnectivity, 'function');

    await assert.rejects(
      async () => {
        await initializedStore.verifyConnectivity!(2500);
      },
      (err: unknown) =>
        err instanceof FirebaseStartupError &&
        err.code === 'FIRESTORE_UNREACHABLE' &&
        !err.message.includes('BEGIN PRIVATE KEY')
    );
  } finally {
    const appToClean = getApps().find((a) => a.name === tempAppName);
    if (appToClean) {
      await deleteApp(appToClean);
    }
  }
  results.push(
    '3. Producción + Firestore inaccesible (sin falsos positivos) -> arranque bloqueado: PASS'
  );

  // =========================================================================
  // 4. Producción + AUTH_TOKEN_SECRET ausente -> arranque bloqueado
  // =========================================================================
  assert.throws(
    () =>
      validateAuthTokenSecretConfig({
        isProduction: true,
        env: { NODE_ENV: 'production' },
      }),
    (err: unknown) =>
      err instanceof AuthTokenConfigError &&
      err.code === 'AUTH_TOKEN_SECRET_MISSING'
  );

  assert.throws(
    () =>
      new ServerTokenService({
        isProduction: true,
        env: { NODE_ENV: 'production', AUTH_TOKEN_SECRET: '   ' },
      }),
    (err: unknown) =>
      err instanceof AuthTokenConfigError &&
      err.code === 'AUTH_TOKEN_SECRET_MISSING'
  );

  const bootMissingSecret = runServerSubprocess({
    NODE_ENV: 'production',
  });
  assert.notEqual(
    bootMissingSecret.status,
    0,
    'server.ts debe fallar en producción cuando falta AUTH_TOKEN_SECRET'
  );
  assert.ok(
    bootMissingSecret.stderr.includes('AUTH_TOKEN_SECRET es obligatorio en producción'),
    `Mensaje esperado no encontrado en stderr: ${bootMissingSecret.stderr}`
  );
  assert.equal(
    bootMissingSecret.stdout.includes('escuchando en http://'),
    false
  );
  results.push(
    '4. Producción + AUTH_TOKEN_SECRET ausente -> arranque bloqueado: PASS'
  );

  // =========================================================================
  // 5. Producción + secreto inferior a 32 caracteres -> arranque bloqueado
  // =========================================================================
  assert.equal(PRODUCTION_AUTH_TOKEN_SECRET_MIN_LENGTH, 32);
  assert.equal(SHORT_PROD_SECRET_31.length, 31);

  assert.throws(
    () =>
      new ServerTokenService({
        isProduction: true,
        env: {
          NODE_ENV: 'production',
          AUTH_TOKEN_SECRET: SHORT_PROD_SECRET_31,
        },
      }),
    (err: unknown) =>
      err instanceof AuthTokenConfigError &&
      err.code === 'AUTH_TOKEN_SECRET_TOO_SHORT' &&
      !err.message.includes(SHORT_PROD_SECRET_31)
  );

  const bootShortSecret = runServerSubprocess({
    NODE_ENV: 'production',
    AUTH_TOKEN_SECRET: SHORT_PROD_SECRET_31,
  });
  assert.notEqual(
    bootShortSecret.status,
    0,
    'server.ts debe fallar en producción con AUTH_TOKEN_SECRET < 32 caracteres'
  );
  assert.ok(
    bootShortSecret.stderr.includes('al menos 32 caracteres'),
    `Mensaje esperado no encontrado en stderr: ${bootShortSecret.stderr}`
  );
  assert.equal(
    (bootShortSecret.stderr + bootShortSecret.stdout).includes(
      SHORT_PROD_SECRET_31
    ),
    false,
    'Nunca debe imprimir el secreto corto en logs'
  );
  results.push(
    '5. Producción + AUTH_TOKEN_SECRET < 32 caracteres -> arranque bloqueado: PASS'
  );

  // =========================================================================
  // 6. Producción + Firebase operativo (doble de prueba) + secreto válido -> arranque permitido
  // =========================================================================
  const healthyStub = createReadOnlyFirestoreStub({
    onGet: async () => ({ exists: false }),
  });
  const healthyFirestoreStore = new FirestoreAdminPersistenceStore(healthyStub.db);
  const prodTokens = new ServerTokenService({
    isProduction: true,
    env: {
      NODE_ENV: 'production',
      AUTH_TOKEN_SECRET: VALID_PROD_SECRET_32,
    },
  });
  const prodAuthService = new AccountAuthService({
    store: healthyFirestoreStore,
    tokens: prodTokens,
  });

  const verified = await verifyProductionStartupRequirements({
    config: { ...loadServerConfig(), isProduction: true },
    authService: prodAuthService,
    env: {
      NODE_ENV: 'production',
      AUTH_TOKEN_SECRET: VALID_PROD_SECRET_32,
    },
    firestoreConnectivityTimeoutMs: 2000,
  });

  assert.equal(verified.storageMode, 'FIRESTORE_ACTIVE');
  assert.equal(verified.firestoreVerified, true);
  assert.equal(healthyStub.readCalls.length, 1);
  assert.deepEqual(healthyStub.readCalls[0], {
    collection: 'accounts',
    docId: '__startup_connectivity_check__',
  });
  assert.equal(
    healthyStub.writeCalls.length,
    0,
    'Comprobación de conectividad debe ser 100% de solo lectura'
  );

  // Verificar firma y validación de tokens con el secreto válido de producción
  const signed = prodTokens.signAccessToken({
    sub: 'acc_prod_test',
    sid: 'ses_prod_test',
    usr: 'PilotProd',
    ver: true,
  });
  const verifiedToken = prodTokens.verifyAccessToken(signed.token);
  assert.equal(verifiedToken.ok, true);

  // Verificar que /api/health y /api/auth/status en modo producción no exponen secretos
  setSharedAccountAuthService(prodAuthService);
  const prodApp = createHttpApp({
    ...loadServerConfig(),
    isProduction: true,
    standaloneServer: true,
    port: 0,
  });
  const prodServer = http.createServer(prodApp);
  await new Promise<void>((resolve) => prodServer.listen(0, '127.0.0.1', resolve));
  try {
    const addr = prodServer.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const health = await httpJson(baseUrl, '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.body.ok, true);
    assert.equal(health.body.accountStorageMode, 'FIRESTORE_ACTIVE');
    assert.equal(health.body.firestoreConfigured, true);
    const healthRaw = JSON.stringify(health.body);
    assert.equal(healthRaw.includes(VALID_PROD_SECRET_32), false);
    assert.equal(healthRaw.includes('private_key'), false);
    assert.equal(healthRaw.includes('client_email'), false);

    const authStatus = await httpJson(baseUrl, '/api/auth/status');
    assert.equal(authStatus.status, 200);
    assert.equal(authStatus.body.ok, true);
    assert.equal(authStatus.body.storageMode, 'FIRESTORE_ACTIVE');
    assert.equal(authStatus.body.firestoreConfigured, true);
    const statusRaw = JSON.stringify(authStatus.body);
    assert.equal(statusRaw.includes(VALID_PROD_SECRET_32), false);
    assert.equal(statusRaw.includes('private_key'), false);
  } finally {
    await new Promise<void>((resolve) => prodServer.close(() => resolve()));
  }
  results.push(
    '6. Producción + Firebase operativo (doble de prueba) + secreto >= 32 chars -> arranque permitido: PASS'
  );

  // =========================================================================
  // 7. Desarrollo sin Firebase -> MEMORY_FALLBACK permitido
  // =========================================================================
  const devStore = createAccountPersistenceStoreFromEnv({
    isProduction: false,
    env: { NODE_ENV: 'development' },
  });
  assert.equal(devStore.storageMode, 'MEMORY_FALLBACK');
  assert.equal(devStore.firestoreConfigured, false);

  const devTokens = new ServerTokenService({
    isProduction: false,
    env: { NODE_ENV: 'development' },
  });
  const devSigned = devTokens.signAccessToken({
    sub: 'acc_dev',
    sid: 'ses_dev',
    usr: 'DevPilot',
    ver: false,
  });
  assert.equal(devTokens.verifyAccessToken(devSigned.token).ok, true);

  const devAuthService = new AccountAuthService({
    store: devStore,
    tokens: devTokens,
  });
  const devStartup = await verifyProductionStartupRequirements({
    config: { ...loadServerConfig(), isProduction: false },
    authService: devAuthService,
    env: { NODE_ENV: 'development' },
  });
  assert.equal(devStartup.storageMode, 'MEMORY_FALLBACK');
  assert.equal(devStartup.firestoreVerified, false);
  results.push(
    '7. Desarrollo sin Firebase ni AUTH_TOKEN_SECRET -> MEMORY_FALLBACK permitido: PASS'
  );

  // =========================================================================
  // 8. Rutas y funcionalidades existentes siguen funcionando
  // =========================================================================
  setSharedAccountAuthService(devAuthService);
  const devApp = createHttpApp({
    ...loadServerConfig(),
    isProduction: false,
    standaloneServer: true,
    port: 0,
  });
  const devServer = http.createServer(devApp);
  await new Promise<void>((resolve) => devServer.listen(0, '127.0.0.1', resolve));
  try {
    const addr = devServer.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const health = await httpJson(baseUrl, '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.body.accountStorageMode, 'MEMORY_FALLBACK');

    const reg = await httpJson(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        email: 'guard.check@example.com',
        username: 'GuardPilot01',
        password: 'StrongPassword2026!',
      },
    });
    assert.equal(reg.status, 201);
    const token = reg.body.accessToken as string;
    assert.ok(token.startsWith('ga1.'));

    const mecaState = await httpJson(baseUrl, '/api/account/meca', {
      method: 'GET',
      token,
    });
    assert.equal(mecaState.status, 200);
    assert.equal(mecaState.body.ok, true);

    const ranking = await httpJson(baseUrl, '/api/ranking');
    assert.equal(ranking.status, 200);
    assert.equal(ranking.body.ok, true);
  } finally {
    await new Promise<void>((resolve) => devServer.close(() => resolve()));
    setSharedAccountAuthService(null);
  }

  // Sanitizador de logs redacta PEM y Bearer tokens
  const sanitized = sanitizeErrorForLog(
    new Error(
      'Failed with -----BEGIN PRIVATE KEY-----\nabc123secret\n-----END PRIVATE KEY----- and Bearer ga1.abc.def'
    )
  );
  assert.equal(sanitized.includes('abc123secret'), false);
  assert.equal(sanitized.includes('ga1.abc.def'), false);

  results.push(
    '8. Rutas y funcionalidades existentes (health, auth, MECA, ranking, sanitización) -> PASS'
  );

  console.log('\n=== RESULTADOS PROTECCIÓN ESTRICTA DE PRODUCCIÓN ===');
  for (const line of results) {
    console.log(`  [OK] ${line}`);
  }
  console.log('====================================================\n');
}

run().catch((err) => {
  console.error('[TEST FAILED]', err);
  process.exit(1);
});
