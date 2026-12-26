/**
 * PROTECCIÓN ESTRICTA DE ARRANQUE EN PRODUCCIÓN (FIREBASE ADMIN + AUTH_TOKEN_SECRET)
 *
 * Se ejecuta en `server.ts` ANTES de crear el servidor HTTP, registrar rutas o
 * abrir conexiones Colyseus.
 *
 * En producción (`config.isProduction === true`):
 *  1. Exige `AUTH_TOKEN_SECRET` válido (>= 32 caracteres, sin fallback aleatorio).
 *  2. Exige Firebase Admin inicializado en modo `FIRESTORE_ACTIVE` (prohibiendo
 *     explícitamente `MEMORY_FALLBACK`).
 *  3. Ejecuta una lectura segura de solo lectura contra Firestore (`verifyConnectivity`)
 *     sin crear, modificar ni eliminar documentos para evitar falsos positivos de
 *     `initializeApp()` / `getFirestore()`.
 *
 * En desarrollo/pruebas (`config.isProduction === false`):
 *  - Permite `MEMORY_FALLBACK` y mantiene intacto el flujo de desarrollo local.
 */

import type { AccountStorageMode } from '../../shared/config/AccountSchemaConfig';
import {
  getSharedAccountAuthService,
  type AccountAuthService,
} from '../auth/AccountAuthService';
import { validateAuthTokenSecretConfig } from '../auth/TokenService';
import { FirebaseStartupError } from '../persistence/FirebaseAdminStore';
import type { ServerConfigSpec } from './ServerConfig';

export interface ProductionStartupGuardOptions {
  readonly config: ServerConfigSpec;
  readonly authService?: AccountAuthService;
  readonly env?: NodeJS.ProcessEnv;
  readonly firestoreConnectivityTimeoutMs?: number;
}

export interface ProductionStartupVerificationResult {
  readonly authService: AccountAuthService;
  readonly storageMode: AccountStorageMode;
  readonly firestoreVerified: boolean;
}

export async function verifyProductionStartupRequirements(
  options: ProductionStartupGuardOptions
): Promise<ProductionStartupVerificationResult> {
  const { config } = options;
  const env = options.env ?? process.env;

  if (config.isProduction) {
    // 1. Validar AUTH_TOKEN_SECRET (>= 32 caracteres, sin fallback efímero)
    validateAuthTokenSecretConfig({
      isProduction: true,
      env,
    });
  }

  // 2. Inicializar o recuperar el servicio autoritativo de cuentas (valida Firebase en producción)
  const authService = options.authService ?? getSharedAccountAuthService();

  if (!config.isProduction) {
    return {
      authService,
      storageMode: authService.storageMode,
      firestoreVerified: false,
    };
  }

  // 3. Prohibir estrictamente MEMORY_FALLBACK en producción
  if (
    authService.storageMode !== 'FIRESTORE_ACTIVE' ||
    !authService.store.firestoreConfigured
  ) {
    throw new FirebaseStartupError(
      'MEMORY_FALLBACK_FORBIDDEN_IN_PRODUCTION',
      '[HexArena Server] FATAL: MEMORY_FALLBACK está prohibido en producción (NODE_ENV=production). El servidor requiere Firebase Admin Firestore activo.'
    );
  }

  // 4. Comprobación real de solo lectura contra Firestore (evita falsos positivos)
  if (typeof authService.store.verifyConnectivity !== 'function') {
    throw new FirebaseStartupError(
      'FIRESTORE_UNREACHABLE',
      '[HexArena Server] FATAL: El almacén configurado no soporta verificación de conectividad con Firestore en producción.'
    );
  }

  await authService.store.verifyConnectivity(
    options.firestoreConnectivityTimeoutMs
  );

  console.log(
    '[HexArena Server] Verificación estricta de producción completada: Firebase Admin Firestore accesible y AUTH_TOKEN_SECRET válido.'
  );

  return {
    authService,
    storageMode: authService.storageMode,
    firestoreVerified: true,
  };
}
