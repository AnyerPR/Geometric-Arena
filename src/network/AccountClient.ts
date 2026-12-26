/**
 * ETAPA 6 — CLIENTE DE CUENTAS PROPIAS Y SINCRONIZACIÓN DE PROGRESO
 *
 * Seguridad y restricciones:
 *  - Los tokens de acceso y refresco residen EXCLUSIVAMENTE en memoria JS.
 *    Nunca se almacenan en localStorage ni sessionStorage.
 *  - Nunca contiene credenciales ni claves de Firebase.
 *  - Mantiene intacto el modo Invitado y el modo Solo.
 *  - Al migrar progreso de invitado, nunca limpia el búfer local hasta recibir
 *    confirmación `{ ok: true }` del servidor.
 */

import {
  buildColyseusEndpointsFromUrl,
  DEFAULT_PRODUCTION_COLYSEUS_URL,
  isHostedProductionFrontendHostname,
} from '../../shared/protocol/GameProtocol';
import {
  normalizeAccountProgressDocument,
  type AccountProgressDocument,
  type AccountStorageMode,
  type AccountSyncState,
  type AuthServiceStatusResponse,
  type AuthSessionResponse,
  type EmailDeliveryMode,
  type GuestSessionMigrationPayload,
  type PublicAccountProfile,
  type SoloProgressCheckpointPayload,
  type SurvivalMatchResultPayload,
} from '../../shared/config/AccountSchemaConfig';
import type {
  GladiatorColorId,
  MedievalAttributeKey,
  MedievalWeaponId,
} from '../../shared/config/MedievalArenaConfig';
import type {
  RankingCategory,
  RankingResponseDto,
} from '../../shared/config/CosmeticsAndRankingConfig';
import type { MecaPurchaseItemKind } from '../../shared/meca/MecaPersistence';
import type {
  AccountMecaState,
  MecaPresetRecord,
} from '../../shared/meca/MecaTypes';
import { resolveColyseusEndpoints } from './ColyseusClient';

export interface UsernameAvailabilityState {
  readonly available: boolean;
  readonly normalized: string;
  readonly reason?: string;
}

export interface AccountActionResult {
  readonly ok: boolean;
  readonly code?: string;
  readonly message: string;
  readonly previewCode?: string;
  readonly alreadyApplied?: boolean;
}

export interface AccountClientSnapshot {
  readonly initialized: boolean;
  readonly serverReachable: boolean;
  readonly statusError: string | null;
  readonly isAuthenticated: boolean;
  readonly isBusy: boolean;
  readonly storageMode: AccountStorageMode;
  readonly emailDeliveryMode: EmailDeliveryMode;
  readonly firestoreConfigured: boolean;
  readonly persistenceNote: string;
  readonly account: PublicAccountProfile | null;
  readonly progress: AccountProgressDocument | null;
  readonly syncState: AccountSyncState;
  readonly lastSavedAtMs: number | null;
  readonly lastSyncMessage: string | null;
  readonly pendingGuestMigration: GuestSessionMigrationPayload | null;
  readonly latestVerificationPreviewCode: string | null;
  readonly latestResetPreviewCode: string | null;
  readonly apiBaseUrl: string;
  readonly backendHostLabel: string;
}

type AccountSnapshotListener = (snapshot: AccountClientSnapshot) => void;

export interface AccountClientOptions {
  readonly baseUrlOverride?: string;
  readonly hostnameOverride?: string;
  readonly requestTimeoutMs?: number;
  readonly retryDelayMs?: number;
}

const DEFAULT_REQUEST_TIMEOUT_MS = 25_000;
const DEFAULT_SAFE_RETRY_DELAY_MS = 850;
const MAX_SAFE_GET_RETRIES = 1;

export function extractBackendHostLabel(baseUrl: string): string {
  try {
    const parsed = new URL(baseUrl);
    return parsed.host || baseUrl;
  } catch {
    return baseUrl.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  }
}

function getRuntimeHostname(override?: string): string {
  if (typeof override === 'string') return override.trim();
  const browserWindow = (
    globalThis as unknown as {
      window?: { location?: { hostname?: string } };
    }
  ).window;
  return browserWindow?.location?.hostname?.trim() ?? '';
}

function buildPersistenceNoteForMode(
  mode: AccountStorageMode,
  hostLabel: string
): string {
  if (mode === 'FIRESTORE_ACTIVE') {
    return `Conectado a Firebase Firestore vía ${hostLabel}. Progreso permanente activo.`;
  }
  return `El servidor activo (${hostLabel}) opera en memoria temporal (sin credenciales de Firebase Firestore).`;
}

function createInitialSnapshot(baseUrl: string): AccountClientSnapshot {
  return {
    initialized: false,
    serverReachable: false,
    statusError: null,
    isAuthenticated: false,
    isBusy: false,
    storageMode: 'MEMORY_FALLBACK',
    emailDeliveryMode: 'DEV_PREVIEW',
    firestoreConfigured: false,
    persistenceNote:
      'Conectando con el servidor de cuentas de Geometric Arena...',
    account: null,
    progress: null,
    syncState: 'IDLE',
    lastSavedAtMs: null,
    lastSyncMessage: null,
    pendingGuestMigration: null,
    latestVerificationPreviewCode: null,
    latestResetPreviewCode: null,
    apiBaseUrl: baseUrl,
    backendHostLabel: extractBackendHostLabel(baseUrl),
  };
}

interface ParsedApiError {
  readonly code: string;
  readonly message: string;
  readonly status: number;
}

function generateClientMigrationId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `mig_${Date.now().toString(36)}_${rand}`;
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class AccountClientService {
  private snapshot: AccountClientSnapshot;
  private readonly listeners = new Set<AccountSnapshotListener>();

  // Tokens estrictamente en memoria (nunca localStorage/sessionStorage)
  private accessToken: string | null = null;
  private accessTokenExpiresAtMs = 0;
  private refreshToken: string | null = null;
  private refreshTokenExpiresAtMs = 0;

  private activeBaseUrl: string;
  private readonly hostnameOverride?: string;
  private readonly requestTimeoutMs: number;
  private readonly retryDelayMs: number;
  private refreshPromise: Promise<boolean> | null = null;
  private inFlightStatusPromise: Promise<void> | null = null;
  private autoRefreshTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options?: AccountClientOptions) {
    const resolvedBase = options?.baseUrlOverride
      ? buildColyseusEndpointsFromUrl(options.baseUrlOverride).httpBaseUrl
      : resolveColyseusEndpoints().httpBaseUrl;
    this.activeBaseUrl = resolvedBase;
    this.hostnameOverride = options?.hostnameOverride;
    this.requestTimeoutMs =
      options?.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.retryDelayMs = options?.retryDelayMs ?? DEFAULT_SAFE_RETRY_DELAY_MS;
    this.snapshot = createInitialSnapshot(resolvedBase);
  }

  public getActiveBaseUrl(): string {
    return this.activeBaseUrl;
  }

  public getSnapshot(): AccountClientSnapshot {
    return this.snapshot;
  }

  public subscribe(listener: AccountSnapshotListener): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private updateSnapshot(partial: Partial<AccountClientSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...partial };
    this.listeners.forEach((listener) => {
      try {
        listener(this.snapshot);
      } catch {
        // Ignorar fallos de suscriptores individuales
      }
    });
  }

  private clearTokens(): void {
    this.accessToken = null;
    this.accessTokenExpiresAtMs = 0;
    this.refreshToken = null;
    this.refreshTokenExpiresAtMs = 0;
    if (this.autoRefreshTimer !== null) {
      clearTimeout(this.autoRefreshTimer);
      this.autoRefreshTimer = null;
    }
  }

  private scheduleAutoRefresh(): void {
    if (this.autoRefreshTimer !== null) {
      clearTimeout(this.autoRefreshTimer);
      this.autoRefreshTimer = null;
    }
    if (!this.refreshToken || !this.accessTokenExpiresAtMs) return;

    const leadMs = 60 * 1000;
    const delayMs = Math.max(
      10_000,
      this.accessTokenExpiresAtMs - Date.now() - leadMs
    );
    this.autoRefreshTimer = setTimeout(() => {
      void this.tryRefreshAccessToken();
    }, delayMs);
  }

  private applySessionResponse(
    session: AuthSessionResponse,
    syncMessage?: string
  ): void {
    this.accessToken = session.accessToken;
    this.accessTokenExpiresAtMs = session.accessTokenExpiresAtMs;
    this.refreshToken = session.refreshToken;
    this.refreshTokenExpiresAtMs = session.refreshTokenExpiresAtMs;
    this.scheduleAutoRefresh();

    const isFirestore = session.storageMode === 'FIRESTORE_ACTIVE';
    const hostLabel = extractBackendHostLabel(this.activeBaseUrl);
    const syncState: AccountSyncState = isFirestore ? 'SAVED' : 'LOCAL_ONLY';

    this.updateSnapshot({
      initialized: true,
      serverReachable: true,
      statusError: null,
      isAuthenticated: true,
      isBusy: false,
      storageMode: session.storageMode,
      emailDeliveryMode: session.emailDeliveryMode,
      firestoreConfigured: isFirestore,
      persistenceNote: buildPersistenceNoteForMode(
        session.storageMode,
        hostLabel
      ),
      account: session.account,
      progress: normalizeAccountProgressDocument(
        session.progress,
        session.account.accountId
      ),
      syncState,
      lastSavedAtMs: session.progress.updatedAtMs,
      lastSyncMessage:
        syncMessage ??
        (isFirestore
          ? 'Progreso sincronizado con Firebase Firestore.'
          : 'Sesión activa en memoria temporal del servidor.'),
      latestVerificationPreviewCode:
        session.verificationPreviewCode ??
        this.snapshot.latestVerificationPreviewCode,
      apiBaseUrl: this.activeBaseUrl,
      backendHostLabel: hostLabel,
    });
  }

  private async fetchWithTimeout(
    url: string,
    init: RequestInit
  ): Promise<Response> {
    const controller =
      typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller
      ? setTimeout(() => controller.abort(), this.requestTimeoutMs)
      : null;

    try {
      return await fetch(url, {
        ...init,
        signal: controller?.signal,
      });
    } finally {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
    }
  }

  private shouldUseRenderFallback(): boolean {
    // Nunca cambiar de servidor automáticamente durante una sesión autenticada
    if (this.snapshot.isAuthenticated || this.accessToken !== null) {
      return false;
    }
    const hostname = getRuntimeHostname(this.hostnameOverride);
    const renderBaseUrl = buildColyseusEndpointsFromUrl(
      DEFAULT_PRODUCTION_COLYSEUS_URL
    ).httpBaseUrl;
    return (
      isHostedProductionFrontendHostname(hostname) &&
      this.activeBaseUrl !== renderBaseUrl
    );
  }

  private async requestJson<T>(
    path: string,
    init: {
      method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
      body?: unknown;
      requireAuth?: boolean;
      retryOnUnauthorized?: boolean;
      allowSafeRetry?: boolean;
    } = {}
  ): Promise<{ ok: true; data: T } | { ok: false; error: ParsedApiError }> {
    const method = init.method ?? 'GET';
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (init.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (init.requireAuth) {
      const token = await this.getValidAccessToken();
      if (!token) {
        return {
          ok: false,
          error: {
            code: 'UNAUTHORIZED',
            message: 'Debes iniciar sesión para realizar esta acción.',
            status: 401,
          },
        };
      }
      headers.Authorization = `Bearer ${token}`;
    }

    const requestInit: RequestInit = {
      method,
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    };

    const maxRetries =
      method === 'GET' && init.allowSafeRetry !== false
        ? MAX_SAFE_GET_RETRIES
        : 0;

    let response: Response | null = null;
    let lastNetworkError: unknown = null;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const res = await this.fetchWithTimeout(
          `${this.activeBaseUrl}${path}`,
          requestInit
        );
        const isTransientGateway =
          res.status === 502 || res.status === 503 || res.status === 504;
        if (isTransientGateway && attempt < maxRetries) {
          await waitMs(this.retryDelayMs);
          continue;
        }
        response = res;
        break;
      } catch (err) {
        lastNetworkError = err;
        if (attempt < maxRetries) {
          await waitMs(this.retryDelayMs);
          continue;
        }
      }
    }

    // Fallback seguro a Render únicamente en entornos alojados (.run.app / .github.io)
    // y nunca durante una sesión autenticada ni en localhost/127.0.0.1.
    const renderBaseUrl = buildColyseusEndpointsFromUrl(
      DEFAULT_PRODUCTION_COLYSEUS_URL
    ).httpBaseUrl;
    if (
      this.shouldUseRenderFallback() &&
      path.startsWith('/api/auth/') &&
      (!response || response.status === 404)
    ) {
      try {
        const fallback = await this.fetchWithTimeout(
          `${renderBaseUrl}${path}`,
          requestInit
        );
        if (fallback.status !== 404) {
          response = fallback;
          this.activeBaseUrl = renderBaseUrl;
          this.updateSnapshot({
            apiBaseUrl: renderBaseUrl,
            backendHostLabel: extractBackendHostLabel(renderBaseUrl),
          });
        }
      } catch {
        // Conservar respuesta/error original
      }
    }

    if (!response) {
      const isAbort =
        lastNetworkError instanceof Error &&
        lastNetworkError.name === 'AbortError';
      const hostLabel = extractBackendHostLabel(this.activeBaseUrl);
      return {
        ok: false,
        error: {
          code: 'INTERNAL_ERROR',
          message: isAbort
            ? `El servidor (${hostLabel}) tardó demasiado en responder. Si Render estaba inactivo, espera unos segundos y pulsa Reintentar.`
            : `No se pudo contactar con el servidor de cuentas (${hostLabel}). Si estás en modo offline, puedes continuar jugando como invitado.`,
          status: 0,
        },
      };
    }

    if (
      response.status === 401 &&
      init.requireAuth &&
      init.retryOnUnauthorized !== false &&
      this.refreshToken
    ) {
      const refreshed = await this.tryRefreshAccessToken();
      if (refreshed) {
        return this.requestJson<T>(path, {
          ...init,
          retryOnUnauthorized: false,
        });
      }
    }

    let jsonBody: Record<string, unknown> | null = null;
    try {
      jsonBody = (await response.json()) as Record<string, unknown>;
    } catch {
      jsonBody = null;
    }

    if (!response.ok) {
      const code =
        typeof jsonBody?.code === 'string'
          ? jsonBody.code
          : response.status === 429
            ? 'RATE_LIMITED'
            : 'INTERNAL_ERROR';
      const hostLabel = extractBackendHostLabel(this.activeBaseUrl);
      const message =
        typeof jsonBody?.message === 'string' && jsonBody.message.trim()
          ? jsonBody.message.trim()
          : response.status === 502 ||
              response.status === 503 ||
              response.status === 504
            ? `El servidor (${hostLabel}) está iniciando o temporalmente ocupado (HTTP ${response.status}). Inténtalo de nuevo en unos segundos.`
            : `Error de servidor (HTTP ${response.status}).`;
      return {
        ok: false,
        error: { code, message, status: response.status },
      };
    }

    return { ok: true, data: jsonBody as unknown as T };
  }

  public async fetchServiceStatus(): Promise<void> {
    if (this.inFlightStatusPromise) {
      return this.inFlightStatusPromise;
    }

    this.inFlightStatusPromise = (async () => {
      const res = await this.requestJson<AuthServiceStatusResponse>(
        '/api/auth/status',
        { allowSafeRetry: true }
      );
      if (!res.ok) {
        this.updateSnapshot({
          initialized: true,
          serverReachable: false,
          statusError: res.error.message,
          persistenceNote: res.error.message,
        });
        return;
      }

      let status = res.data;

      // Defensa adicional: si un entorno alojado (.run.app / .github.io) sin sesión activa
      // recibió HTTP 200 MEMORY_FALLBACK de un host intermedio distinto de Render,
      // comprobar Render una sola vez y conmutar si Render tiene Firestore activo.
      if (
        !status.firestoreConfigured &&
        status.storageMode === 'MEMORY_FALLBACK' &&
        this.shouldUseRenderFallback()
      ) {
        const renderBaseUrl = buildColyseusEndpointsFromUrl(
          DEFAULT_PRODUCTION_COLYSEUS_URL
        ).httpBaseUrl;
        try {
          const probe = await this.fetchWithTimeout(
            `${renderBaseUrl}/api/auth/status`,
            {
              method: 'GET',
              headers: { Accept: 'application/json' },
            }
          );
          if (probe.ok) {
            const probeJson =
              (await probe.json()) as Partial<AuthServiceStatusResponse>;
            if (probeJson.ok && probeJson.firestoreConfigured) {
              this.activeBaseUrl = renderBaseUrl;
              status = probeJson as AuthServiceStatusResponse;
            }
          }
        } catch {
          // Mantener el estado ya recibido sin bucle de reintentos
        }
      }

      const isFirestore =
        status.firestoreConfigured && status.storageMode === 'FIRESTORE_ACTIVE';
      const hostLabel = extractBackendHostLabel(this.activeBaseUrl);

      this.updateSnapshot({
        initialized: true,
        serverReachable: true,
        statusError: null,
        apiBaseUrl: this.activeBaseUrl,
        backendHostLabel: hostLabel,
        storageMode: status.storageMode,
        emailDeliveryMode: status.emailDeliveryMode,
        firestoreConfigured: isFirestore,
        persistenceNote:
          status.persistenceNote ||
          buildPersistenceNoteForMode(status.storageMode, hostLabel),
        syncState: this.snapshot.isAuthenticated
          ? isFirestore
            ? 'SAVED'
            : 'LOCAL_ONLY'
          : 'IDLE',
      });
    })().finally(() => {
      this.inFlightStatusPromise = null;
    });

    return this.inFlightStatusPromise;
  }

  public async getValidAccessToken(): Promise<string | null> {
    if (!this.accessToken) return null;
    if (Date.now() < this.accessTokenExpiresAtMs - 15_000) {
      return this.accessToken;
    }
    if (this.refreshToken && Date.now() < this.refreshTokenExpiresAtMs - 5_000) {
      const ok = await this.tryRefreshAccessToken();
      if (ok) return this.accessToken;
    }
    return this.accessToken;
  }

  public async tryRefreshAccessToken(): Promise<boolean> {
    if (!this.refreshToken) return false;
    if (this.refreshPromise) return this.refreshPromise;

    this.refreshPromise = (async () => {
      const res = await this.requestJson<AuthSessionResponse>(
        '/api/auth/refresh',
        {
          method: 'POST',
          body: { refreshToken: this.refreshToken },
          requireAuth: false,
        }
      );
      if (!res.ok) {
        this.clearTokens();
        this.updateSnapshot({
          isAuthenticated: false,
          account: null,
          progress: null,
          syncState: 'IDLE',
          lastSyncMessage:
            'Tu sesión expiró. Inicia sesión nuevamente para guardar progreso en tu cuenta.',
        });
        return false;
      }
      this.applySessionResponse(res.data);
      return true;
    })().finally(() => {
      this.refreshPromise = null;
    });

    return this.refreshPromise;
  }

  public async checkUsernameAvailability(
    username: string
  ): Promise<UsernameAvailabilityState> {
    const res = await this.requestJson<
      { ok: true } & UsernameAvailabilityState
    >(
      `/api/auth/username-available?username=${encodeURIComponent(username.trim())}`
    );
    if (!res.ok) {
      return {
        available: false,
        normalized: username.trim().toLowerCase(),
        reason: res.error.message,
      };
    }
    return {
      available: res.data.available,
      normalized: res.data.normalized,
      reason: res.data.reason,
    };
  }

  public async register(input: {
    email: string;
    username: string;
    password: string;
  }): Promise<AccountActionResult> {
    this.updateSnapshot({ isBusy: true });
    const res = await this.requestJson<AuthSessionResponse>(
      '/api/auth/register',
      {
        method: 'POST',
        body: input,
      }
    );
    if (!res.ok) {
      this.updateSnapshot({ isBusy: false });
      return { ok: false, code: res.error.code, message: res.error.message };
    }

    this.applySessionResponse(
      res.data,
      'Cuenta creada y sesión iniciada correctamente.'
    );
    return {
      ok: true,
      message: 'Cuenta creada correctamente.',
      previewCode: res.data.verificationPreviewCode,
    };
  }

  public async login(input: {
    identifier: string;
    password: string;
  }): Promise<AccountActionResult> {
    this.updateSnapshot({ isBusy: true });
    const res = await this.requestJson<AuthSessionResponse>('/api/auth/login', {
      method: 'POST',
      body: input,
    });
    if (!res.ok) {
      this.updateSnapshot({ isBusy: false });
      return { ok: false, code: res.error.code, message: res.error.message };
    }

    this.applySessionResponse(
      res.data,
      'Sesión iniciada. Progreso cargado desde tu cuenta.'
    );
    return { ok: true, message: 'Sesión iniciada correctamente.' };
  }

  public async logout(): Promise<AccountActionResult> {
    const token = this.accessToken;
    const refresh = this.refreshToken;
    this.updateSnapshot({ isBusy: true });

    if (token || refresh) {
      await fetch(`${this.activeBaseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ refreshToken: refresh ?? undefined }),
      }).catch(() => {
        // Limpiar estado cliente incluso si la red falla
      });
    }

    this.clearTokens();
    this.updateSnapshot({
      isBusy: false,
      isAuthenticated: false,
      account: null,
      progress: null,
      syncState: 'IDLE',
      lastSyncMessage: 'Sesión cerrada. Ahora juegas en modo Invitado.',
      latestVerificationPreviewCode: null,
      latestResetPreviewCode: null,
    });
    return { ok: true, message: 'Sesión cerrada correctamente.' };
  }

  public async refreshProfile(): Promise<AccountActionResult> {
    if (!this.snapshot.isAuthenticated) {
      return { ok: false, message: 'No hay sesión activa.' };
    }
    this.updateSnapshot({ syncState: 'SYNCING' });
    const res = await this.requestJson<{
      ok: true;
      storageMode: AccountStorageMode;
      emailDeliveryMode: EmailDeliveryMode;
      account: PublicAccountProfile;
      progress: AccountProgressDocument;
    }>('/api/account/me', { requireAuth: true });

    if (!res.ok) {
      const nextState: AccountSyncState =
        res.error.code === 'QUOTA_EXCEEDED' ? 'QUOTA_LIMIT' : 'ERROR';
      this.updateSnapshot({
        syncState: nextState,
        lastSyncMessage: res.error.message,
      });
      return { ok: false, code: res.error.code, message: res.error.message };
    }

    const isFirestore = res.data.storageMode === 'FIRESTORE_ACTIVE';
    const hostLabel = extractBackendHostLabel(this.activeBaseUrl);
    this.updateSnapshot({
      serverReachable: true,
      statusError: null,
      storageMode: res.data.storageMode,
      emailDeliveryMode: res.data.emailDeliveryMode,
      firestoreConfigured: isFirestore,
      persistenceNote: buildPersistenceNoteForMode(
        res.data.storageMode,
        hostLabel
      ),
      account: res.data.account,
      progress: normalizeAccountProgressDocument(
        res.data.progress,
        res.data.account.accountId
      ),
      syncState: isFirestore ? 'SAVED' : 'LOCAL_ONLY',
      lastSavedAtMs: res.data.progress.updatedAtMs,
      lastSyncMessage: 'Perfil y progreso actualizados.',
    });
    return { ok: true, message: 'Perfil sincronizado.' };
  }

  public async updateUsername(username: string): Promise<AccountActionResult> {
    this.updateSnapshot({ isBusy: true });
    const res = await this.requestJson<{
      ok: true;
      account: PublicAccountProfile;
    }>('/api/account/username', {
      method: 'PATCH',
      body: { username },
      requireAuth: true,
    });
    if (!res.ok) {
      this.updateSnapshot({ isBusy: false });
      return { ok: false, code: res.error.code, message: res.error.message };
    }
    this.updateSnapshot({
      isBusy: false,
      account: res.data.account,
      lastSyncMessage: `Nombre de usuario actualizado a @${res.data.account.username}.`,
    });
    return { ok: true, message: 'Nombre de usuario actualizado.' };
  }

  public async verifyEmail(code: string): Promise<AccountActionResult> {
    this.updateSnapshot({ isBusy: true });
    const res = await this.requestJson<{
      ok: true;
      account: PublicAccountProfile;
    }>('/api/auth/verify-email', {
      method: 'POST',
      body: { code },
    });
    if (!res.ok) {
      this.updateSnapshot({ isBusy: false });
      return { ok: false, code: res.error.code, message: res.error.message };
    }
    this.updateSnapshot({
      isBusy: false,
      account: res.data.account,
      latestVerificationPreviewCode: null,
      lastSyncMessage: 'Correo electrónico verificado.',
    });
    return { ok: true, message: 'Correo verificado correctamente.' };
  }

  public async resendVerification(): Promise<AccountActionResult> {
    this.updateSnapshot({ isBusy: true });
    const res = await this.requestJson<{
      ok: true;
      emailDeliveryMode: EmailDeliveryMode;
      message: string;
      previewCode?: string;
    }>('/api/auth/resend-verification', {
      method: 'POST',
      requireAuth: true,
    });
    if (!res.ok) {
      this.updateSnapshot({ isBusy: false });
      return { ok: false, code: res.error.code, message: res.error.message };
    }
    this.updateSnapshot({
      isBusy: false,
      emailDeliveryMode: res.data.emailDeliveryMode,
      latestVerificationPreviewCode: res.data.previewCode ?? null,
    });
    return {
      ok: true,
      message: res.data.message,
      previewCode: res.data.previewCode,
    };
  }

  public async requestPasswordReset(
    email: string
  ): Promise<AccountActionResult> {
    this.updateSnapshot({ isBusy: true });
    const res = await this.requestJson<{
      ok: true;
      emailDeliveryMode: EmailDeliveryMode;
      message: string;
      previewCode?: string;
    }>('/api/auth/password-reset/request', {
      method: 'POST',
      body: { email },
    });
    if (!res.ok) {
      this.updateSnapshot({ isBusy: false });
      return { ok: false, code: res.error.code, message: res.error.message };
    }
    this.updateSnapshot({
      isBusy: false,
      emailDeliveryMode: res.data.emailDeliveryMode,
      latestResetPreviewCode: res.data.previewCode ?? null,
    });
    return {
      ok: true,
      message: res.data.message,
      previewCode: res.data.previewCode,
    };
  }

  public async confirmPasswordReset(
    code: string,
    newPassword: string
  ): Promise<AccountActionResult> {
    this.updateSnapshot({ isBusy: true });
    const res = await this.requestJson<{ ok: true; message: string }>(
      '/api/auth/password-reset/confirm',
      {
        method: 'POST',
        body: { code, newPassword },
      }
    );
    if (!res.ok) {
      this.updateSnapshot({ isBusy: false });
      return { ok: false, code: res.error.code, message: res.error.message };
    }
    this.updateSnapshot({
      isBusy: false,
      latestResetPreviewCode: null,
    });
    return { ok: true, message: res.data.message };
  }

  public async saveSoloCheckpoint(
    payload: SoloProgressCheckpointPayload
  ): Promise<AccountActionResult> {
    if (!this.snapshot.isAuthenticated) {
      this.captureGuestProgress({
        source: 'SOLO',
        soloBestLevel: payload.level,
        soloBestScore: payload.score,
        soloPolygonsDestroyed: payload.polygonsDestroyed,
        soloEnemiesDefeated: payload.enemiesDefeated,
        parts: payload.partsEarnedDelta,
        modules: payload.modulesEarnedDelta,
        unlockedEvolutionIds: payload.unlockedEvolutionIds,
        currentEvolutionId: payload.currentEvolutionId,
        selectedBranch: payload.selectedBranch,
      });
      return {
        ok: true,
        message: 'Progreso de invitado conservado en memoria de sesión.',
      };
    }

    this.updateSnapshot({ syncState: 'SYNCING' });
    const res = await this.requestJson<{
      ok: true;
      storageMode: AccountStorageMode;
      progress: AccountProgressDocument;
    }>('/api/account/progress/solo-checkpoint', {
      method: 'POST',
      body: payload,
      requireAuth: true,
    });

    if (!res.ok) {
      const nextState: AccountSyncState =
        res.error.code === 'QUOTA_EXCEEDED' ? 'QUOTA_LIMIT' : 'ERROR';
      this.updateSnapshot({
        syncState: nextState,
        lastSyncMessage: res.error.message,
      });
      return { ok: false, code: res.error.code, message: res.error.message };
    }

    this.updateSnapshot({
      serverReachable: true,
      statusError: null,
      storageMode: res.data.storageMode,
      firestoreConfigured: res.data.storageMode === 'FIRESTORE_ACTIVE',
      progress: res.data.progress,
      syncState:
        res.data.storageMode === 'FIRESTORE_ACTIVE' ? 'SAVED' : 'LOCAL_ONLY',
      lastSavedAtMs: res.data.progress.updatedAtMs,
      lastSyncMessage:
        res.data.storageMode === 'FIRESTORE_ACTIVE'
          ? 'Progreso Solo guardado en Firestore.'
          : 'Progreso Solo guardado en sesión del servidor.',
    });
    return { ok: true, message: 'Progreso Solo guardado.' };
  }

  /**
   * Captura progreso temporal de invitado en memoria de sesión para ofrecer
   * migración segura cuando el jugador inicie sesión o cree una cuenta.
   */
  public captureGuestProgress(
    partial: Omit<GuestSessionMigrationPayload, 'migrationId' | 'capturedAtMs'>
  ): void {
    if (this.snapshot.isAuthenticated) return;

    const hasMeaningfulProgress =
      (partial.soloBestLevel ?? 1) > 1 ||
      (partial.soloBestScore ?? 0) > 0 ||
      (partial.parts ?? 0) > 0 ||
      (partial.modules ?? 0) > 0 ||
      (partial.reputation ?? 0) > 0 ||
      (partial.completedMissionsCount ?? 0) > 0;

    if (!hasMeaningfulProgress) return;

    const prev = this.snapshot.pendingGuestMigration;
    const mergedUnlocked = Array.from(
      new Set([
        ...(prev?.unlockedEvolutionIds ?? []),
        ...(partial.unlockedEvolutionIds ?? []),
      ])
    );

    const nextPayload: GuestSessionMigrationPayload = {
      migrationId: prev?.migrationId ?? generateClientMigrationId(),
      source: partial.source,
      capturedAtMs: Date.now(),
      soloBestLevel: Math.max(
        prev?.soloBestLevel ?? 1,
        partial.soloBestLevel ?? 1
      ),
      soloBestScore: Math.max(
        prev?.soloBestScore ?? 0,
        partial.soloBestScore ?? 0
      ),
      soloPolygonsDestroyed: Math.max(
        prev?.soloPolygonsDestroyed ?? 0,
        partial.soloPolygonsDestroyed ?? 0
      ),
      soloEnemiesDefeated: Math.max(
        prev?.soloEnemiesDefeated ?? 0,
        partial.soloEnemiesDefeated ?? 0
      ),
      parts: (prev?.parts ?? 0) + Math.max(0, partial.parts ?? 0),
      modules: (prev?.modules ?? 0) + Math.max(0, partial.modules ?? 0),
      unlockedEvolutionIds: mergedUnlocked,
      currentEvolutionId: partial.currentEvolutionId ?? prev?.currentEvolutionId,
      selectedBranch: partial.selectedBranch ?? prev?.selectedBranch,
      reputation: Math.max(prev?.reputation ?? 0, partial.reputation ?? 0),
      stationXp: Math.max(prev?.stationXp ?? 0, partial.stationXp ?? 0),
      completedMissionsCount: Math.max(
        prev?.completedMissionsCount ?? 0,
        partial.completedMissionsCount ?? 0
      ),
      completedOperationsCount: Math.max(
        prev?.completedOperationsCount ?? 0,
        partial.completedOperationsCount ?? 0
      ),
      completedContractsCount: Math.max(
        prev?.completedContractsCount ?? 0,
        partial.completedContractsCount ?? 0
      ),
    };

    this.updateSnapshot({ pendingGuestMigration: nextPayload });
  }

  /**
   * Migra el progreso de invitado a la cuenta autenticada.
   * REGLA DE SEGURIDAD: nunca borra `pendingGuestMigration` hasta que el
   * servidor confirme `{ ok: true }`.
   */
  public async migratePendingGuestProgress(): Promise<AccountActionResult> {
    const pending = this.snapshot.pendingGuestMigration;
    if (!pending) {
      return { ok: false, message: 'No hay progreso de invitado pendiente.' };
    }
    if (!this.snapshot.isAuthenticated) {
      return {
        ok: false,
        message: 'Inicia sesión o crea una cuenta para migrar tu progreso.',
      };
    }

    this.updateSnapshot({ isBusy: true, syncState: 'SYNCING' });
    const res = await this.requestJson<{
      ok: true;
      alreadyApplied: boolean;
      storageMode: AccountStorageMode;
      progress: AccountProgressDocument;
    }>('/api/account/progress/migrate', {
      method: 'POST',
      body: pending,
      requireAuth: true,
    });

    if (!res.ok) {
      // Conservar pendingGuestMigration intacto si falló el servidor
      const nextState: AccountSyncState =
        res.error.code === 'QUOTA_EXCEEDED' ? 'QUOTA_LIMIT' : 'ERROR';
      this.updateSnapshot({
        isBusy: false,
        syncState: nextState,
        lastSyncMessage: `Migración pendiente (datos locales preservados): ${res.error.message}`,
      });
      return { ok: false, code: res.error.code, message: res.error.message };
    }

    // Solo limpiar el progreso temporal tras confirmación explícita del servidor
    this.updateSnapshot({
      isBusy: false,
      serverReachable: true,
      statusError: null,
      storageMode: res.data.storageMode,
      firestoreConfigured: res.data.storageMode === 'FIRESTORE_ACTIVE',
      progress: res.data.progress,
      pendingGuestMigration: null,
      syncState:
        res.data.storageMode === 'FIRESTORE_ACTIVE' ? 'SAVED' : 'LOCAL_ONLY',
      lastSavedAtMs: res.data.progress.updatedAtMs,
      lastSyncMessage: res.data.alreadyApplied
        ? 'Ese progreso de invitado ya estaba aplicado en tu cuenta.'
        : 'Progreso de invitado migrado y guardado en tu cuenta.',
    });
    return {
      ok: true,
      alreadyApplied: res.data.alreadyApplied,
      message: res.data.alreadyApplied
        ? 'La migración ya había sido aplicada previamente.'
        : 'Progreso de invitado migrado correctamente.',
    };
  }

  public dismissGuestMigrationPrompt(): void {
    this.updateSnapshot({ pendingGuestMigration: null });
  }

  public async fetchRanking(
    category: RankingCategory = 'GLOBAL',
    limit: number = 25
  ): Promise<{
    readonly ok: boolean;
    readonly data: RankingResponseDto | null;
    readonly message?: string;
  }> {
    const query = `/api/ranking?category=${encodeURIComponent(category)}&limit=${encodeURIComponent(String(limit))}`;
    const res = await this.requestJson<RankingResponseDto>(query, {
      method: 'GET',
      requireAuth: this.snapshot.isAuthenticated,
      allowSafeRetry: true,
    });
    if (!res.ok) {
      return { ok: false, data: null, message: res.error.message };
    }
    return { ok: true, data: res.data };
  }

  public async purchaseShopItem(itemId: string): Promise<AccountActionResult> {
    if (!this.snapshot.isAuthenticated) {
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        message: 'Inicia sesión para guardar compras en la nube.',
      };
    }
    this.updateSnapshot({ isBusy: true, syncState: 'SYNCING' });
    const res = await this.requestJson<{
      ok: true;
      itemId: string;
      alreadyOwned: boolean;
      storageMode: AccountStorageMode;
      progress: AccountProgressDocument;
      message: string;
    }>('/api/shop/purchase', {
      method: 'POST',
      body: { itemId },
      requireAuth: true,
    });
    if (!res.ok) {
      this.updateSnapshot({ isBusy: false, syncState: 'ERROR' });
      return { ok: false, code: res.error.code, message: res.error.message };
    }
    const isFirestore = res.data.storageMode === 'FIRESTORE_ACTIVE';
    this.updateSnapshot({
      isBusy: false,
      progress: normalizeAccountProgressDocument(
        res.data.progress,
        this.snapshot.account?.accountId ?? res.data.progress.accountId
      ),
      syncState: isFirestore ? 'SAVED' : 'LOCAL_ONLY',
      lastSavedAtMs: res.data.progress.updatedAtMs,
      lastSyncMessage: res.data.message,
    });
    return {
      ok: true,
      alreadyApplied: res.data.alreadyOwned,
      message: res.data.message,
    };
  }

  public async equipShopItem(itemId: string): Promise<AccountActionResult> {
    if (!this.snapshot.isAuthenticated) {
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        message: 'Inicia sesión para equipar artículos en tu cuenta.',
      };
    }
    this.updateSnapshot({ isBusy: true, syncState: 'SYNCING' });
    const res = await this.requestJson<{
      ok: true;
      itemId: string;
      storageMode: AccountStorageMode;
      progress: AccountProgressDocument;
      message: string;
    }>('/api/shop/equip', {
      method: 'POST',
      body: { itemId },
      requireAuth: true,
    });
    if (!res.ok) {
      this.updateSnapshot({ isBusy: false, syncState: 'ERROR' });
      return { ok: false, code: res.error.code, message: res.error.message };
    }
    const isFirestore = res.data.storageMode === 'FIRESTORE_ACTIVE';
    this.updateSnapshot({
      isBusy: false,
      progress: normalizeAccountProgressDocument(
        res.data.progress,
        this.snapshot.account?.accountId ?? res.data.progress.accountId
      ),
      syncState: isFirestore ? 'SAVED' : 'LOCAL_ONLY',
      lastSavedAtMs: res.data.progress.updatedAtMs,
      lastSyncMessage: res.data.message,
    });
    return { ok: true, message: res.data.message };
  }

  public async recordSurvivalMatchResult(
    payload: SurvivalMatchResultPayload
  ): Promise<
    AccountActionResult & {
      readonly duplicate?: boolean;
      readonly isNewBestScore?: boolean;
      readonly isNewBestWave?: boolean;
    }
  > {
    if (!this.snapshot.isAuthenticated) {
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        message: 'Inicia sesión para guardar tus récords de Supervivencia.',
      };
    }
    const res = await this.requestJson<{
      ok: true;
      duplicate: boolean;
      isNewBestScore: boolean;
      isNewBestWave: boolean;
      storageMode: AccountStorageMode;
      progress: AccountProgressDocument;
    }>('/api/account/survival/record', {
      method: 'POST',
      body: payload,
      requireAuth: true,
    });
    if (!res.ok) {
      return { ok: false, code: res.error.code, message: res.error.message };
    }
    const isFirestore = res.data.storageMode === 'FIRESTORE_ACTIVE';
    this.updateSnapshot({
      progress: normalizeAccountProgressDocument(
        res.data.progress,
        this.snapshot.account?.accountId ?? res.data.progress.accountId
      ),
      syncState: isFirestore ? 'SAVED' : 'LOCAL_ONLY',
      lastSavedAtMs: res.data.progress.updatedAtMs,
      lastSyncMessage: res.data.isNewBestScore
        ? '¡Nuevo récord histórico en Supervivencia guardado!'
        : 'Récord de Supervivencia sincronizado.',
    });
    return {
      ok: true,
      duplicate: res.data.duplicate,
      isNewBestScore: res.data.isNewBestScore,
      isNewBestWave: res.data.isNewBestWave,
      message: res.data.isNewBestScore
        ? '¡Nuevo récord histórico guardado!'
        : 'Resultado de Supervivencia guardado.',
    };
  }

  public async claimAchievement(
    achievementId: string
  ): Promise<
    AccountActionResult & {
      readonly estelasAwarded?: number;
      readonly goldCoinsAwarded?: number;
      readonly rewardCurrency?: 'ESTELAS' | 'GOLD_COINS';
    }
  > {
    if (!this.snapshot.isAuthenticated) {
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        message: 'Inicia sesión para reclamar logros en la nube.',
      };
    }
    this.updateSnapshot({ isBusy: true, syncState: 'SYNCING' });
    const res = await this.requestJson<{
      ok: true;
      achievementId: string;
      rewardCurrency?: 'ESTELAS' | 'GOLD_COINS';
      estelasAwarded: number;
      goldCoinsAwarded?: number;
      alreadyClaimed: boolean;
      storageMode: AccountStorageMode;
      progress: AccountProgressDocument;
      message: string;
    }>('/api/profile/claim-achievement', {
      method: 'POST',
      body: { achievementId },
      requireAuth: true,
    });
    if (!res.ok) {
      this.updateSnapshot({ isBusy: false, syncState: 'ERROR' });
      return { ok: false, code: res.error.code, message: res.error.message };
    }
    const isFirestore = res.data.storageMode === 'FIRESTORE_ACTIVE';
    this.updateSnapshot({
      isBusy: false,
      progress: normalizeAccountProgressDocument(
        res.data.progress,
        this.snapshot.account?.accountId ?? res.data.progress.accountId
      ),
      syncState: isFirestore ? 'SAVED' : 'LOCAL_ONLY',
      lastSavedAtMs: res.data.progress.updatedAtMs,
      lastSyncMessage: res.data.message,
    });
    return {
      ok: true,
      alreadyApplied: res.data.alreadyClaimed,
      estelasAwarded: res.data.estelasAwarded,
      goldCoinsAwarded: res.data.goldCoinsAwarded ?? 0,
      rewardCurrency: res.data.rewardCurrency ?? 'ESTELAS',
      message: res.data.message,
    };
  }

  public async customizeGladiator(input: {
    readonly name?: string;
    readonly colorId?: GladiatorColorId;
  }): Promise<AccountActionResult> {
    if (!this.snapshot.isAuthenticated) {
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        message: 'Inicia sesión para personalizar y guardar tu Gladiador.',
      };
    }
    this.updateSnapshot({ isBusy: true, syncState: 'SYNCING' });
    const res = await this.requestJson<{
      ok: true;
      storageMode: AccountStorageMode;
      progress: AccountProgressDocument;
      message: string;
    }>('/api/medieval/gladiator/customize', {
      method: 'PATCH',
      body: input,
      requireAuth: true,
    });
    if (!res.ok) {
      this.updateSnapshot({ isBusy: false, syncState: 'ERROR' });
      return { ok: false, code: res.error.code, message: res.error.message };
    }
    const isFirestore = res.data.storageMode === 'FIRESTORE_ACTIVE';
    this.updateSnapshot({
      isBusy: false,
      progress: normalizeAccountProgressDocument(
        res.data.progress,
        this.snapshot.account?.accountId ?? res.data.progress.accountId
      ),
      syncState: isFirestore ? 'SAVED' : 'LOCAL_ONLY',
      lastSavedAtMs: res.data.progress.updatedAtMs,
      lastSyncMessage: res.data.message,
    });
    return { ok: true, message: res.data.message };
  }

  public async allocateGladiatorAttribute(
    attribute: MedievalAttributeKey
  ): Promise<AccountActionResult> {
    if (!this.snapshot.isAuthenticated) {
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        message: 'Inicia sesión para asignar puntos de atributo a tu Gladiador.',
      };
    }
    this.updateSnapshot({ isBusy: true, syncState: 'SYNCING' });
    const res = await this.requestJson<{
      ok: true;
      attribute: MedievalAttributeKey;
      newValue: number;
      remainingPoints: number;
      storageMode: AccountStorageMode;
      progress: AccountProgressDocument;
      message: string;
    }>('/api/medieval/gladiator/allocate', {
      method: 'POST',
      body: { attribute },
      requireAuth: true,
    });
    if (!res.ok) {
      this.updateSnapshot({ isBusy: false, syncState: 'ERROR' });
      return { ok: false, code: res.error.code, message: res.error.message };
    }
    const isFirestore = res.data.storageMode === 'FIRESTORE_ACTIVE';
    this.updateSnapshot({
      isBusy: false,
      progress: normalizeAccountProgressDocument(
        res.data.progress,
        this.snapshot.account?.accountId ?? res.data.progress.accountId
      ),
      syncState: isFirestore ? 'SAVED' : 'LOCAL_ONLY',
      lastSavedAtMs: res.data.progress.updatedAtMs,
      lastSyncMessage: res.data.message,
    });
    return { ok: true, message: res.data.message };
  }

  public async purchaseMedievalWeapon(
    weaponId: MedievalWeaponId
  ): Promise<AccountActionResult> {
    if (!this.snapshot.isAuthenticated) {
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        message: 'Inicia sesión para comprar armas medievales con Monedas de Oro.',
      };
    }
    this.updateSnapshot({ isBusy: true, syncState: 'SYNCING' });
    const res = await this.requestJson<{
      ok: true;
      weaponId: MedievalWeaponId;
      alreadyOwned: boolean;
      storageMode: AccountStorageMode;
      progress: AccountProgressDocument;
      message: string;
    }>('/api/medieval/shop/purchase', {
      method: 'POST',
      body: { weaponId },
      requireAuth: true,
    });
    if (!res.ok) {
      this.updateSnapshot({ isBusy: false, syncState: 'ERROR' });
      return { ok: false, code: res.error.code, message: res.error.message };
    }
    const isFirestore = res.data.storageMode === 'FIRESTORE_ACTIVE';
    this.updateSnapshot({
      isBusy: false,
      progress: normalizeAccountProgressDocument(
        res.data.progress,
        this.snapshot.account?.accountId ?? res.data.progress.accountId
      ),
      syncState: isFirestore ? 'SAVED' : 'LOCAL_ONLY',
      lastSavedAtMs: res.data.progress.updatedAtMs,
      lastSyncMessage: res.data.message,
    });
    return {
      ok: true,
      alreadyApplied: res.data.alreadyOwned,
      message: res.data.message,
    };
  }

  public async equipMedievalWeapon(
    weaponId: MedievalWeaponId
  ): Promise<AccountActionResult> {
    if (!this.snapshot.isAuthenticated) {
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        message: 'Inicia sesión para equipar armas de tu Gladiador.',
      };
    }
    this.updateSnapshot({ isBusy: true, syncState: 'SYNCING' });
    const res = await this.requestJson<{
      ok: true;
      weaponId: MedievalWeaponId;
      storageMode: AccountStorageMode;
      progress: AccountProgressDocument;
      message: string;
    }>('/api/medieval/shop/equip', {
      method: 'POST',
      body: { weaponId },
      requireAuth: true,
    });
    if (!res.ok) {
      this.updateSnapshot({ isBusy: false, syncState: 'ERROR' });
      return { ok: false, code: res.error.code, message: res.error.message };
    }
    const isFirestore = res.data.storageMode === 'FIRESTORE_ACTIVE';
    this.updateSnapshot({
      isBusy: false,
      progress: normalizeAccountProgressDocument(
        res.data.progress,
        this.snapshot.account?.accountId ?? res.data.progress.accountId
      ),
      syncState: isFirestore ? 'SAVED' : 'LOCAL_ONLY',
      lastSavedAtMs: res.data.progress.updatedAtMs,
      lastSyncMessage: res.data.message,
    });
    return { ok: true, message: res.data.message };
  }

  public async upgradeMedievalWeapon(
    weaponId: MedievalWeaponId
  ): Promise<
    AccountActionResult & {
      readonly newLevel?: number;
      readonly goldCoinsSpent?: number;
      readonly estelasSpent?: number;
      readonly unlockedHeavyNow?: boolean;
      readonly unlockedSpecialNow?: boolean;
    }
  > {
    if (!this.snapshot.isAuthenticated) {
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        message: 'Inicia sesión para subir de nivel tus armas medievales.',
      };
    }
    this.updateSnapshot({ isBusy: true, syncState: 'SYNCING' });
    const res = await this.requestJson<{
      ok: true;
      weaponId: MedievalWeaponId;
      previousLevel: number;
      newLevel: number;
      goldCoinsSpent?: number;
      estelasSpent: number;
      unlockedHeavyNow: boolean;
      unlockedSpecialNow: boolean;
      storageMode: AccountStorageMode;
      progress: AccountProgressDocument;
      message: string;
    }>('/api/medieval/weapons/upgrade', {
      method: 'POST',
      body: { weaponId },
      requireAuth: true,
    });
    if (!res.ok) {
      this.updateSnapshot({ isBusy: false, syncState: 'ERROR' });
      return { ok: false, code: res.error.code, message: res.error.message };
    }
    const isFirestore = res.data.storageMode === 'FIRESTORE_ACTIVE';
    this.updateSnapshot({
      isBusy: false,
      progress: normalizeAccountProgressDocument(
        res.data.progress,
        this.snapshot.account?.accountId ?? res.data.progress.accountId
      ),
      syncState: isFirestore ? 'SAVED' : 'LOCAL_ONLY',
      lastSavedAtMs: res.data.progress.updatedAtMs,
      lastSyncMessage: res.data.message,
    });
    return {
      ok: true,
      newLevel: res.data.newLevel,
      goldCoinsSpent: res.data.goldCoinsSpent ?? 0,
      estelasSpent: res.data.estelasSpent,
      unlockedHeavyNow: res.data.unlockedHeavyNow,
      unlockedSpecialNow: res.data.unlockedSpecialNow,
      message: res.data.message,
    };
  }

  // ============================================================================
  // MECA UNION (FASE 3) — INVENTARIO, MERCADO MECA Y DISEÑOS GUARDADOS
  // ============================================================================

  public async fetchMecaState(): Promise<{
    readonly ok: boolean;
    readonly meca: AccountMecaState | null;
    readonly estelas?: number;
    readonly message?: string;
  }> {
    if (!this.snapshot.isAuthenticated) {
      return {
        ok: false,
        meca: null,
        message: 'Inicia sesión para consultar tu inventario MECA en la nube.',
      };
    }
    const res = await this.requestJson<{
      ok: true;
      storageMode: AccountStorageMode;
      estelas: number;
      meca: AccountMecaState;
    }>('/api/account/meca', {
      method: 'GET',
      requireAuth: true,
      allowSafeRetry: true,
    });
    if (!res.ok) {
      return { ok: false, meca: null, message: res.error.message };
    }
    return {
      ok: true,
      meca: res.data.meca,
      estelas: res.data.estelas,
    };
  }

  public async purchaseMecaItem(
    itemKind: MecaPurchaseItemKind,
    itemId: string,
    operationId?: string
  ): Promise<
    AccountActionResult & {
      readonly estelasCharged?: number;
      readonly meca?: AccountMecaState;
    }
  > {
    if (!this.snapshot.isAuthenticated) {
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        message: 'Inicia sesión para guardar compras MECA en tu cuenta.',
      };
    }
    this.updateSnapshot({ isBusy: true, syncState: 'SYNCING' });
    const res = await this.requestJson<{
      ok: true;
      storageMode: AccountStorageMode;
      itemKind: MecaPurchaseItemKind;
      itemId: string;
      itemName: string;
      priceEstelas: number;
      estelasCharged: number;
      alreadyApplied: boolean;
      estelas: number;
      meca: AccountMecaState;
      progress: AccountProgressDocument;
      message: string;
    }>('/api/account/meca/purchase', {
      method: 'POST',
      body: {
        itemKind,
        itemId,
        ...(operationId ? { operationId } : {}),
      },
      requireAuth: true,
    });
    if (!res.ok) {
      this.updateSnapshot({ isBusy: false, syncState: 'ERROR' });
      return { ok: false, code: res.error.code, message: res.error.message };
    }
    const isFirestore = res.data.storageMode === 'FIRESTORE_ACTIVE';
    this.updateSnapshot({
      isBusy: false,
      progress: normalizeAccountProgressDocument(
        res.data.progress,
        this.snapshot.account?.accountId ?? res.data.progress.accountId
      ),
      syncState: isFirestore ? 'SAVED' : 'LOCAL_ONLY',
      lastSavedAtMs: res.data.progress.updatedAtMs,
      lastSyncMessage: res.data.message,
    });
    return {
      ok: true,
      alreadyApplied: res.data.alreadyApplied,
      estelasCharged: res.data.estelasCharged,
      meca: res.data.meca,
      message: res.data.message,
    };
  }

  public async saveMecaPreset(
    preset: Omit<MecaPresetRecord, 'updatedAt'> & { readonly updatedAt?: number }
  ): Promise<AccountActionResult & { readonly meca?: AccountMecaState }> {
    if (!this.snapshot.isAuthenticated) {
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        message: 'Inicia sesión para guardar diseños MECA en tu cuenta.',
      };
    }
    this.updateSnapshot({ isBusy: true, syncState: 'SYNCING' });
    const res = await this.requestJson<{
      ok: true;
      storageMode: AccountStorageMode;
      preset: MecaPresetRecord;
      meca: AccountMecaState;
      progress: AccountProgressDocument;
      message: string;
    }>('/api/account/meca/presets', {
      method: 'PUT',
      body: preset,
      requireAuth: true,
    });
    if (!res.ok) {
      this.updateSnapshot({ isBusy: false, syncState: 'ERROR' });
      return { ok: false, code: res.error.code, message: res.error.message };
    }
    const isFirestore = res.data.storageMode === 'FIRESTORE_ACTIVE';
    this.updateSnapshot({
      isBusy: false,
      progress: normalizeAccountProgressDocument(
        res.data.progress,
        this.snapshot.account?.accountId ?? res.data.progress.accountId
      ),
      syncState: isFirestore ? 'SAVED' : 'LOCAL_ONLY',
      lastSavedAtMs: res.data.progress.updatedAtMs,
      lastSyncMessage: res.data.message,
    });
    return {
      ok: true,
      meca: res.data.meca,
      message: res.data.message,
    };
  }

  public async deleteMecaPreset(
    presetId: string
  ): Promise<AccountActionResult & { readonly meca?: AccountMecaState }> {
    if (!this.snapshot.isAuthenticated) {
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        message: 'Inicia sesión para eliminar diseños MECA de tu cuenta.',
      };
    }
    this.updateSnapshot({ isBusy: true, syncState: 'SYNCING' });
    const res = await this.requestJson<{
      ok: true;
      storageMode: AccountStorageMode;
      deletedPresetId: string;
      meca: AccountMecaState;
      progress: AccountProgressDocument;
      message: string;
    }>(`/api/account/meca/presets/${encodeURIComponent(presetId)}`, {
      method: 'DELETE',
      requireAuth: true,
    });
    if (!res.ok) {
      this.updateSnapshot({ isBusy: false, syncState: 'ERROR' });
      return { ok: false, code: res.error.code, message: res.error.message };
    }
    const isFirestore = res.data.storageMode === 'FIRESTORE_ACTIVE';
    this.updateSnapshot({
      isBusy: false,
      progress: normalizeAccountProgressDocument(
        res.data.progress,
        this.snapshot.account?.accountId ?? res.data.progress.accountId
      ),
      syncState: isFirestore ? 'SAVED' : 'LOCAL_ONLY',
      lastSavedAtMs: res.data.progress.updatedAtMs,
      lastSyncMessage: res.data.message,
    });
    return {
      ok: true,
      meca: res.data.meca,
      message: res.data.message,
    };
  }

  public async equipMecaPreset(
    presetId: string | null
  ): Promise<AccountActionResult & { readonly meca?: AccountMecaState }> {
    if (!this.snapshot.isAuthenticated) {
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        message: 'Inicia sesión para equipar diseños MECA en tu cuenta.',
      };
    }
    this.updateSnapshot({ isBusy: true, syncState: 'SYNCING' });
    const res = await this.requestJson<{
      ok: true;
      storageMode: AccountStorageMode;
      equippedPresetId: string | null;
      meca: AccountMecaState;
      progress: AccountProgressDocument;
      message: string;
    }>('/api/account/meca/equip', {
      method: 'POST',
      body: { presetId },
      requireAuth: true,
    });
    if (!res.ok) {
      this.updateSnapshot({ isBusy: false, syncState: 'ERROR' });
      return { ok: false, code: res.error.code, message: res.error.message };
    }
    const isFirestore = res.data.storageMode === 'FIRESTORE_ACTIVE';
    this.updateSnapshot({
      isBusy: false,
      progress: normalizeAccountProgressDocument(
        res.data.progress,
        this.snapshot.account?.accountId ?? res.data.progress.accountId
      ),
      syncState: isFirestore ? 'SAVED' : 'LOCAL_ONLY',
      lastSavedAtMs: res.data.progress.updatedAtMs,
      lastSyncMessage: res.data.message,
    });
    return {
      ok: true,
      meca: res.data.meca,
      message: res.data.message,
    };
  }
}

export const accountClient = new AccountClientService();
