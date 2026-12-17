/**
 * ETAPA 6 — SERVICIO AUTORITATIVO DE CUENTAS, AUTENTICACIÓN PROPIA Y PROGRESO PERMANENTE
 *
 * Responsabilidades:
 *  - Registro con correo, contraseña (Argon2id) y nombre de usuario único (transaccional).
 *  - Comprobación de disponibilidad de nombre de usuario normalizado (case-insensitive).
 *  - Inicio de sesión con protección contra fuerza bruta (por IP y por cuenta) y tiempo constante.
 *  - Renovación rotativa de sesiones y cierre de sesión con revocación en servidor.
 *  - Verificación de correo y recuperación de contraseña mediante códigos criptográficos de un solo uso.
 *  - Guardado seguro de progreso (online autoritativo, checkpoints Solo acotados anti-manipulación
 *    y migración idempotente de sesión invitada SESSION_MEMORY_ONLY).
 */

import {
  EVOLUTION_DEFINITIONS,
  INITIAL_EVOLUTION_ID,
} from '../../shared/config/EvolutionConfig';
import {
  MAX_APPLIED_REWARD_IDS,
  createInitialAccountProgress,
  validateEmailAddress,
  validatePasswordStrength,
  validateUsernameInput,
  type AccountAuthErrorCode,
  type AccountProgressDocument,
  type AccountStorageMode,
  type AuthServiceStatusResponse,
  type AuthSessionResponse,
  type EmailDeliveryMode,
  type GuestSessionMigrationPayload,
  type PublicAccountProfile,
  type SoloProgressCheckpointPayload,
} from '../../shared/config/AccountSchemaConfig';
import {
  PVP_REWARDS,
  type PvpPlayerOutcome,
} from '../../shared/config/PvpConfig';
import {
  ACHIEVEMENTS_BY_ID,
  COSMETIC_SHOP_ITEMS_BY_ID,
  DEFAULT_BADGE_ID,
  DEFAULT_SKIN_ID,
  DEFAULT_TITLE_ID,
  DEFAULT_TRAIL_ID,
  buildAchievementRewardKey,
  computeRankingScore,
  evaluateAchievements,
  extractProfileMetricsFromProgress,
  resolveRankingTier,
  type CosmeticShopItemSpec,
  type RankingCategory,
  type RankingEntryDto,
  type RankingResponseDto,
} from '../../shared/config/CosmeticsAndRankingConfig';
import { resolveAegisRankForReputation } from '../../shared/config/StationMissionProgressionConfig';
import {
  StoreError,
  createAccountPersistenceStoreFromEnv,
  toPublicAccountProfile,
  type IAccountPersistenceStore,
  type StoredAccountRecord,
} from '../persistence/FirebaseAdminStore';
import { SlidingWindowRateLimiter } from '../validation/MessageValidator';
import { EmailDispatchService } from './EmailDispatchService';
import {
  hashPasswordArgon2id,
  verifyAgainstDummyHash,
  verifyPasswordArgon2id,
} from './PasswordHasher';
import {
  EMAIL_VERIFY_TOKEN_TTL_MS,
  PASSWORD_RESET_TOKEN_TTL_MS,
  REFRESH_TOKEN_TTL_MS,
  ServerTokenService,
  generateActionCodeToken,
  generateOpaqueId,
  sha256Hex,
  type AccessTokenClaims,
} from './TokenService';

const VALID_EVOLUTION_IDS = new Set<string>(
  EVOLUTION_DEFINITIONS.map((def) => def.id)
);

const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const ACCOUNT_LOCKOUT_MS = 5 * 60 * 1000; // 5 minutos
const MAX_SOLO_PARTS_PER_CHECKPOINT = 250;
const MAX_SOLO_MODULES_PER_CHECKPOINT = 25;
const MAX_SOLO_LEVEL_CAP = 60;
const MAX_GUEST_MIGRATION_PARTS = 2500;
const MAX_GUEST_MIGRATION_MODULES = 150;
const MAX_GUEST_MIGRATION_REP = 2500;

export class AuthServiceError extends Error {
  public readonly status: number;
  public readonly code: AccountAuthErrorCode;

  constructor(status: number, code: AccountAuthErrorCode, message: string) {
    super(message);
    this.name = 'AuthServiceError';
    this.status = status;
    this.code = code;
  }
}

export interface RegisterInput {
  readonly email: unknown;
  readonly username: unknown;
  readonly password: unknown;
  readonly userAgent?: string;
}

export interface LoginInput {
  readonly identifier: unknown; // correo o nombre de usuario
  readonly password: unknown;
  readonly userAgent?: string;
}

export interface VerifiedSessionContext {
  readonly account: PublicAccountProfile;
  readonly claims: AccessTokenClaims;
}

function clampNonNegativeInt(value: unknown, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(max, Math.floor(value)));
}

function mergeUniqueStrings(
  existing: readonly string[],
  incoming: readonly string[],
  maxItems: number,
  allowlist?: ReadonlySet<string>
): string[] {
  const set = new Set<string>(existing);
  for (const item of incoming) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    if (allowlist && !allowlist.has(trimmed)) continue;
    set.add(trimmed);
    if (set.size >= maxItems) break;
  }
  return Array.from(set);
}

export class AccountAuthService {
  public readonly store: IAccountPersistenceStore;
  public readonly tokens: ServerTokenService;
  public readonly emailDispatcher: EmailDispatchService;

  private readonly loginIpLimiter = new SlidingWindowRateLimiter(15, 60_000);
  private readonly registerIpLimiter = new SlidingWindowRateLimiter(8, 60_000);
  private readonly resetIpLimiter = new SlidingWindowRateLimiter(6, 60_000);
  private readonly usernameCheckLimiter = new SlidingWindowRateLimiter(45, 60_000);
  private readonly soloSaveLimiter = new SlidingWindowRateLimiter(12, 60_000);
  private readonly shopActionLimiter = new SlidingWindowRateLimiter(30, 60_000);
  private readonly rankingReadLimiter = new SlidingWindowRateLimiter(40, 60_000);

  constructor(options?: {
    readonly store?: IAccountPersistenceStore;
    readonly tokens?: ServerTokenService;
    readonly emailDispatcher?: EmailDispatchService;
  }) {
    this.store = options?.store ?? createAccountPersistenceStoreFromEnv();
    this.tokens = options?.tokens ?? new ServerTokenService();
    this.emailDispatcher =
      options?.emailDispatcher ?? new EmailDispatchService();
  }

  public get storageMode(): AccountStorageMode {
    return this.store.storageMode;
  }

  public get emailDeliveryMode(): EmailDeliveryMode {
    return this.emailDispatcher.mode;
  }

  public getStatus(): AuthServiceStatusResponse {
    return {
      ok: true,
      storageMode: this.store.storageMode,
      emailDeliveryMode: this.emailDispatcher.mode,
      firestoreConfigured: this.store.firestoreConfigured,
      persistenceNote: this.store.persistenceNote,
    };
  }

  private mapStoreError(err: unknown): never {
    if (err instanceof AuthServiceError) throw err;
    if (err instanceof StoreError) {
      switch (err.code) {
        case 'EMAIL_TAKEN':
          throw new AuthServiceError(409, 'EMAIL_TAKEN', err.message);
        case 'USERNAME_TAKEN':
          throw new AuthServiceError(409, 'USERNAME_TAKEN', err.message);
        case 'NOT_FOUND':
          throw new AuthServiceError(404, 'NOT_FOUND', err.message);
        case 'CONFLICT':
          throw new AuthServiceError(409, 'CONFLICT', err.message);
        case 'QUOTA_EXCEEDED':
          throw new AuthServiceError(503, 'QUOTA_EXCEEDED', err.message);
        default:
          throw new AuthServiceError(500, 'INTERNAL_ERROR', err.message);
      }
    }
    throw new AuthServiceError(
      500,
      'INTERNAL_ERROR',
      'Error interno en el servicio de cuentas.'
    );
  }

  public async checkUsernameAvailability(
    rawUsername: unknown,
    clientIp: string = 'local'
  ): Promise<{
    readonly valid: boolean;
    readonly available: boolean;
    readonly normalized: string;
    readonly reason?: string;
  }> {
    if (!this.usernameCheckLimiter.allow(clientIp)) {
      throw new AuthServiceError(
        429,
        'RATE_LIMITED',
        'Demasiadas consultas de nombre de usuario. Espera unos segundos.'
      );
    }
    const validation = validateUsernameInput(rawUsername);
    if (!validation.ok) {
      return {
        valid: false,
        available: false,
        normalized: validation.normalized,
        reason: validation.reason,
      };
    }
    try {
      const taken = await this.store.isUsernameTaken(validation.normalized);
      return {
        valid: true,
        available: !taken,
        normalized: validation.normalized,
        reason: taken ? 'Ese nombre de usuario ya está en uso.' : undefined,
      };
    } catch (err) {
      this.mapStoreError(err);
    }
  }

  public async register(
    input: RegisterInput,
    clientIp: string = 'local'
  ): Promise<AuthSessionResponse> {
    if (!this.registerIpLimiter.allow(clientIp)) {
      throw new AuthServiceError(
        429,
        'RATE_LIMITED',
        'Demasiados intentos de registro desde esta dirección. Espera un minuto.'
      );
    }

    const emailCheck = validateEmailAddress(input.email);
    if (!emailCheck.ok) {
      throw new AuthServiceError(
        400,
        'INVALID_EMAIL',
        emailCheck.reason ?? 'Correo inválido.'
      );
    }

    const userCheck = validateUsernameInput(input.username);
    if (!userCheck.ok) {
      throw new AuthServiceError(
        400,
        'INVALID_USERNAME',
        userCheck.reason ?? 'Nombre de usuario inválido.'
      );
    }

    const passCheck = validatePasswordStrength(input.password);
    if (!passCheck.ok) {
      throw new AuthServiceError(
        400,
        'INVALID_PASSWORD',
        passCheck.reason ?? 'Contraseña inválida.'
      );
    }

    const displayUsername = (input.username as string).trim();
    const nowMs = Date.now();
    const accountId = generateOpaqueId('acc_', 12);
    const emailHash = sha256Hex(emailCheck.normalized);
    const passwordHash = await hashPasswordArgon2id(input.password as string);

    const record: StoredAccountRecord = {
      accountId,
      username: displayUsername,
      usernameLower: userCheck.normalized,
      email: emailCheck.normalized,
      emailHash,
      passwordHash,
      emailVerified: false,
      createdAtMs: nowMs,
      lastLoginAtMs: nowMs,
      updatedAtMs: nowMs,
      failedLoginCount: 0,
      lockedUntilMs: 0,
    };

    const initialProgress = createInitialAccountProgress(accountId, nowMs);

    try {
      const { account, progress } = await this.store.createAccountAtomic(
        record,
        initialProgress
      );

      // Generar código de verificación de correo
      const verifyCode = generateActionCodeToken();
      await this.store.createActionToken({
        tokenHash: sha256Hex(verifyCode),
        kind: 'EMAIL_VERIFY',
        accountId: account.accountId,
        createdAtMs: nowMs,
        expiresAtMs: nowMs + EMAIL_VERIFY_TOKEN_TTL_MS,
        usedAtMs: 0,
      });

      const emailRes = await this.emailDispatcher.sendEmailVerification(
        account.email,
        account.username,
        verifyCode
      );

      const sessionBundle = await this.issueSessionTokens(
        account,
        input.userAgent ?? '',
        nowMs
      );

      return {
        ok: true,
        storageMode: this.store.storageMode,
        emailDeliveryMode: this.emailDispatcher.mode,
        account: toPublicAccountProfile(account),
        progress,
        ...sessionBundle,
        verificationPreviewCode: emailRes.previewCode,
      };
    } catch (err) {
      this.mapStoreError(err);
    }
  }

  public async login(
    input: LoginInput,
    clientIp: string = 'local'
  ): Promise<AuthSessionResponse> {
    if (!this.loginIpLimiter.allow(clientIp)) {
      throw new AuthServiceError(
        429,
        'RATE_LIMITED',
        'Demasiados intentos de inicio de sesión. Espera un minuto antes de reintentar.'
      );
    }

    if (
      typeof input.identifier !== 'string' ||
      typeof input.password !== 'string' ||
      !input.identifier.trim() ||
      !input.password
    ) {
      throw new AuthServiceError(
        400,
        'INVALID_INPUT',
        'Introduce tu correo o nombre de usuario y tu contraseña.'
      );
    }

    const rawId = input.identifier.trim();
    const nowMs = Date.now();

    try {
      let account: StoredAccountRecord | null = null;
      if (rawId.includes('@')) {
        const emailCheck = validateEmailAddress(rawId);
        if (emailCheck.ok) {
          account = await this.store.getAccountByEmailHash(
            sha256Hex(emailCheck.normalized)
          );
        }
      } else {
        const userCheck = validateUsernameInput(rawId);
        if (userCheck.ok) {
          account = await this.store.getAccountByUsernameLower(
            userCheck.normalized
          );
        }
      }

      if (!account) {
        await verifyAgainstDummyHash(input.password);
        throw new AuthServiceError(
          401,
          'INVALID_CREDENTIALS',
          'Credenciales incorrectas.'
        );
      }

      if (account.lockedUntilMs > nowMs) {
        const remainingSec = Math.max(
          1,
          Math.ceil((account.lockedUntilMs - nowMs) / 1000)
        );
        throw new AuthServiceError(
          423,
          'ACCOUNT_LOCKED',
          `Cuenta bloqueada temporalmente por demasiados intentos fallidos. Intenta de nuevo en ${remainingSec} s.`
        );
      }

      const validPassword = await verifyPasswordArgon2id(
        input.password,
        account.passwordHash
      );

      if (!validPassword) {
        const nextFailed = account.failedLoginCount + 1;
        const lockUntil =
          nextFailed >= MAX_FAILED_LOGIN_ATTEMPTS
            ? nowMs + ACCOUNT_LOCKOUT_MS
            : 0;
        await this.store.updateAccountFields(account.accountId, {
          failedLoginCount: nextFailed,
          lockedUntilMs: lockUntil,
          updatedAtMs: nowMs,
        });
        if (lockUntil > 0) {
          throw new AuthServiceError(
            423,
            'ACCOUNT_LOCKED',
            'Demasiados intentos fallidos. La cuenta se ha bloqueado temporalmente durante 5 minutos.'
          );
        }
        throw new AuthServiceError(
          401,
          'INVALID_CREDENTIALS',
          'Credenciales incorrectas.'
        );
      }

      const updatedAccount = await this.store.updateAccountFields(
        account.accountId,
        {
          failedLoginCount: 0,
          lockedUntilMs: 0,
          lastLoginAtMs: nowMs,
          updatedAtMs: nowMs,
        }
      );

      const progress =
        (await this.store.getProgress(account.accountId)) ??
        createInitialAccountProgress(account.accountId, nowMs);

      const sessionBundle = await this.issueSessionTokens(
        updatedAccount,
        input.userAgent ?? '',
        nowMs
      );

      return {
        ok: true,
        storageMode: this.store.storageMode,
        emailDeliveryMode: this.emailDispatcher.mode,
        account: toPublicAccountProfile(updatedAccount),
        progress,
        ...sessionBundle,
      };
    } catch (err) {
      this.mapStoreError(err);
    }
  }

  public async refreshSession(
    rawRefreshToken: unknown
  ): Promise<AuthSessionResponse> {
    const sessionId = this.tokens.parseRefreshTokenSessionId(rawRefreshToken);
    if (!sessionId || typeof rawRefreshToken !== 'string') {
      throw new AuthServiceError(
        401,
        'TOKEN_INVALID',
        'Token de renovación inválido.'
      );
    }

    const nowMs = Date.now();
    try {
      const session = await this.store.getSession(sessionId);
      if (!session || session.revokedAtMs > 0 || session.expiresAtMs <= nowMs) {
        throw new AuthServiceError(
          401,
          'TOKEN_EXPIRED',
          'Tu sesión expiró o fue cerrada. Inicia sesión nuevamente.'
        );
      }

      const providedHash = sha256Hex(rawRefreshToken.trim());
      if (providedHash !== session.refreshTokenHash) {
        // Posible reutilización de token rotado: revocar la sesión comprometida
        await this.store.updateSession(sessionId, { revokedAtMs: nowMs });
        throw new AuthServiceError(
          401,
          'TOKEN_INVALID',
          'Sesión invalidada por seguridad. Vuelve a iniciar sesión.'
        );
      }

      const account = await this.store.getAccountById(session.accountId);
      if (!account) {
        throw new AuthServiceError(
          401,
          'UNAUTHORIZED',
          'Cuenta asociada no encontrada.'
        );
      }

      // Rotación del refresh token en la misma sesión
      const rotated = this.tokens.generateRefreshToken(sessionId);
      const nextRefreshExp = nowMs + REFRESH_TOKEN_TTL_MS;
      await this.store.updateSession(sessionId, {
        refreshTokenHash: rotated.refreshTokenHash,
        expiresAtMs: nextRefreshExp,
      });

      const signedAccess = this.tokens.signAccessToken(
        {
          sub: account.accountId,
          sid: sessionId,
          usr: account.username,
          ver: account.emailVerified,
        },
        nowMs
      );

      const progress =
        (await this.store.getProgress(account.accountId)) ??
        createInitialAccountProgress(account.accountId, nowMs);

      return {
        ok: true,
        storageMode: this.store.storageMode,
        emailDeliveryMode: this.emailDispatcher.mode,
        account: toPublicAccountProfile(account),
        progress,
        accessToken: signedAccess.token,
        accessTokenExpiresAtMs: signedAccess.expiresAtMs,
        refreshToken: rotated.refreshToken,
        refreshTokenExpiresAtMs: nextRefreshExp,
      };
    } catch (err) {
      this.mapStoreError(err);
    }
  }

  public async logout(options: {
    readonly accessToken?: unknown;
    readonly refreshToken?: unknown;
  }): Promise<{ readonly ok: true }> {
    const nowMs = Date.now();
    const sessionIds = new Set<string>();

    if (options.accessToken) {
      const verified = this.tokens.verifyAccessToken(options.accessToken, nowMs);
      if (verified.ok) {
        sessionIds.add(verified.claims.sid);
      }
    }
    if (options.refreshToken) {
      const sid = this.tokens.parseRefreshTokenSessionId(options.refreshToken);
      if (sid) sessionIds.add(sid);
    }

    try {
      for (const sid of sessionIds) {
        await this.store.updateSession(sid, { revokedAtMs: nowMs });
      }
      return { ok: true };
    } catch (err) {
      this.mapStoreError(err);
    }
  }

  /**
   * Verifica un Bearer access token en servidor, comprueba que la sesión siga activa
   * (no revocada) y devuelve la identidad real de la cuenta desde el almacén.
   */
  public async verifyAccessTokenAndLoadAccount(
    rawAccessToken: unknown
  ): Promise<VerifiedSessionContext> {
    const nowMs = Date.now();
    const verified = this.tokens.verifyAccessToken(rawAccessToken, nowMs);
    if (!verified.ok) {
      throw new AuthServiceError(
        401,
        verified.reason === 'EXPIRED' ? 'TOKEN_EXPIRED' : 'TOKEN_INVALID',
        verified.reason === 'EXPIRED'
          ? 'Tu token de sesión ha expirado.'
          : 'Token de sesión inválido.'
      );
    }

    try {
      const session = await this.store.getSession(verified.claims.sid);
      if (!session || session.revokedAtMs > 0 || session.expiresAtMs <= nowMs) {
        throw new AuthServiceError(
          401,
          'UNAUTHORIZED',
          'La sesión fue cerrada o ha caducado.'
        );
      }
      if (session.accountId !== verified.claims.sub) {
        throw new AuthServiceError(
          401,
          'UNAUTHORIZED',
          'Sesión inconsistente con la cuenta.'
        );
      }
      const account = await this.store.getAccountById(verified.claims.sub);
      if (!account) {
        throw new AuthServiceError(401, 'UNAUTHORIZED', 'Cuenta no encontrada.');
      }

      return {
        account: toPublicAccountProfile(account),
        claims: verified.claims,
      };
    } catch (err) {
      this.mapStoreError(err);
    }
  }

  public async updateUsername(
    accountId: string,
    rawUsername: unknown
  ): Promise<PublicAccountProfile> {
    const check = validateUsernameInput(rawUsername);
    if (!check.ok) {
      throw new AuthServiceError(
        400,
        'INVALID_USERNAME',
        check.reason ?? 'Nombre de usuario inválido.'
      );
    }
    const display = (rawUsername as string).trim();
    try {
      const updated = await this.store.changeUsernameAtomic(
        accountId,
        display,
        check.normalized,
        Date.now()
      );
      return toPublicAccountProfile(updated);
    } catch (err) {
      this.mapStoreError(err);
    }
  }

  public async requestEmailVerification(accountId: string): Promise<{
    readonly ok: true;
    readonly alreadyVerified: boolean;
    readonly delivered: boolean;
    readonly emailDeliveryMode: EmailDeliveryMode;
    readonly previewCode?: string;
  }> {
    const nowMs = Date.now();
    try {
      const account = await this.store.getAccountById(accountId);
      if (!account) {
        throw new AuthServiceError(404, 'NOT_FOUND', 'Cuenta no encontrada.');
      }
      if (account.emailVerified) {
        return {
          ok: true,
          alreadyVerified: true,
          delivered: false,
          emailDeliveryMode: this.emailDispatcher.mode,
        };
      }
      const code = generateActionCodeToken();
      await this.store.createActionToken({
        tokenHash: sha256Hex(code),
        kind: 'EMAIL_VERIFY',
        accountId,
        createdAtMs: nowMs,
        expiresAtMs: nowMs + EMAIL_VERIFY_TOKEN_TTL_MS,
        usedAtMs: 0,
      });
      const res = await this.emailDispatcher.sendEmailVerification(
        account.email,
        account.username,
        code
      );
      return {
        ok: true,
        alreadyVerified: false,
        delivered: res.delivered,
        emailDeliveryMode: res.mode,
        previewCode: res.previewCode,
      };
    } catch (err) {
      this.mapStoreError(err);
    }
  }

  public async verifyEmailWithCode(
    rawCode: unknown
  ): Promise<{ readonly ok: true; readonly account: PublicAccountProfile }> {
    if (typeof rawCode !== 'string' || rawCode.trim().length < 8) {
      throw new AuthServiceError(
        400,
        'TOKEN_INVALID',
        'Código de verificación inválido.'
      );
    }
    const nowMs = Date.now();
    try {
      const consumed = await this.store.consumeActionTokenAtomic(
        sha256Hex(rawCode.trim()),
        'EMAIL_VERIFY',
        nowMs
      );
      if (!consumed) {
        throw new AuthServiceError(
          400,
          'TOKEN_USED',
          'El código de verificación es inválido, ya fue usado o caducó.'
        );
      }
      const updated = await this.store.updateAccountFields(consumed.accountId, {
        emailVerified: true,
        updatedAtMs: nowMs,
      });
      return { ok: true, account: toPublicAccountProfile(updated) };
    } catch (err) {
      this.mapStoreError(err);
    }
  }

  public async requestPasswordReset(
    rawEmail: unknown,
    clientIp: string = 'local'
  ): Promise<{
    readonly ok: true;
    readonly message: string;
    readonly emailDeliveryMode: EmailDeliveryMode;
    readonly previewCode?: string;
  }> {
    if (!this.resetIpLimiter.allow(clientIp)) {
      throw new AuthServiceError(
        429,
        'RATE_LIMITED',
        'Demasiadas solicitudes de recuperación. Espera un minuto.'
      );
    }
    const emailCheck = validateEmailAddress(rawEmail);
    if (!emailCheck.ok) {
      throw new AuthServiceError(
        400,
        'INVALID_EMAIL',
        emailCheck.reason ?? 'Correo inválido.'
      );
    }

    const genericMessage =
      'Si existe una cuenta asociada a ese correo, se generó un código de recuperación válido por 30 minutos.';
    const nowMs = Date.now();

    try {
      const account = await this.store.getAccountByEmailHash(
        sha256Hex(emailCheck.normalized)
      );
      if (!account) {
        return {
          ok: true,
          message: genericMessage,
          emailDeliveryMode: this.emailDispatcher.mode,
        };
      }

      const code = generateActionCodeToken();
      await this.store.createActionToken({
        tokenHash: sha256Hex(code),
        kind: 'PASSWORD_RESET',
        accountId: account.accountId,
        createdAtMs: nowMs,
        expiresAtMs: nowMs + PASSWORD_RESET_TOKEN_TTL_MS,
        usedAtMs: 0,
      });

      const res = await this.emailDispatcher.sendPasswordReset(
        account.email,
        account.username,
        code
      );

      return {
        ok: true,
        message: genericMessage,
        emailDeliveryMode: res.mode,
        previewCode: res.previewCode,
      };
    } catch (err) {
      this.mapStoreError(err);
    }
  }

  public async confirmPasswordReset(
    rawCode: unknown,
    rawNewPassword: unknown
  ): Promise<{ readonly ok: true }> {
    if (typeof rawCode !== 'string' || rawCode.trim().length < 8) {
      throw new AuthServiceError(
        400,
        'TOKEN_INVALID',
        'Código de recuperación inválido.'
      );
    }
    const passCheck = validatePasswordStrength(rawNewPassword);
    if (!passCheck.ok) {
      throw new AuthServiceError(
        400,
        'INVALID_PASSWORD',
        passCheck.reason ?? 'Contraseña inválida.'
      );
    }

    const nowMs = Date.now();
    try {
      const consumed = await this.store.consumeActionTokenAtomic(
        sha256Hex(rawCode.trim()),
        'PASSWORD_RESET',
        nowMs
      );
      if (!consumed) {
        throw new AuthServiceError(
          400,
          'TOKEN_USED',
          'El código de recuperación es inválido, ya se utilizó o ha expirado.'
        );
      }

      const nextHash = await hashPasswordArgon2id(rawNewPassword as string);
      await this.store.updateAccountFields(consumed.accountId, {
        passwordHash: nextHash,
        failedLoginCount: 0,
        lockedUntilMs: 0,
        updatedAtMs: nowMs,
      });
      // Revocar todas las sesiones anteriores tras cambiar contraseña
      await this.store.revokeAllSessionsForAccount(consumed.accountId, nowMs);
      return { ok: true };
    } catch (err) {
      this.mapStoreError(err);
    }
  }

  public async getAccountProgress(
    accountId: string
  ): Promise<AccountProgressDocument> {
    try {
      const existing = await this.store.getProgress(accountId);
      if (existing) return existing;
      return createInitialAccountProgress(accountId, Date.now());
    } catch (err) {
      this.mapStoreError(err);
    }
  }

  /**
   * Guarda un checkpoint del modo Solo con validación estricta anti-manipulación:
   * nunca acepta cambios arbitrarios de XP/recursos/cuenta ajena ni retrocesos de revisión.
   */
  public async saveSoloCheckpoint(
    accountId: string,
    rawPayload: unknown
  ): Promise<AccountProgressDocument> {
    if (!this.soloSaveLimiter.allow(accountId)) {
      throw new AuthServiceError(
        429,
        'RATE_LIMITED',
        'Guardado de progreso demasiado frecuente. Espera unos segundos.'
      );
    }

    if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
      throw new AuthServiceError(
        400,
        'INVALID_INPUT',
        'Payload de checkpoint Solo inválido.'
      );
    }

    const body = rawPayload as Record<string, unknown>;
    // Bloquear intento de modificar otra cuenta o inyectar campos privilegiados (incluidos Estelas y PvP)
    if (
      'accountId' in body ||
      'reputation' in body ||
      'rankId' in body ||
      'saveRevision' in body ||
      'appliedRewardIds' in body ||
      'emailVerified' in body ||
      'estelas' in body ||
      'victoryPoints' in body ||
      'pvp' in body
    ) {
      throw new AuthServiceError(
        403,
        'FORBIDDEN',
        'Operación rechazada: intento de modificar campos protegidos del perfil.'
      );
    }

    const payload = rawPayload as Partial<SoloProgressCheckpointPayload>;
    const reportedLevel = Math.max(
      1,
      clampNonNegativeInt(payload.level, MAX_SOLO_LEVEL_CAP)
    );
    const reportedScore = clampNonNegativeInt(payload.score, 5_000_000);
    const reportedPolys = clampNonNegativeInt(payload.polygonsDestroyed, 50_000);
    const reportedEnemies = clampNonNegativeInt(payload.enemiesDefeated, 25_000);
    const partsDelta = clampNonNegativeInt(
      payload.partsEarnedDelta,
      MAX_SOLO_PARTS_PER_CHECKPOINT
    );
    const modulesDelta = clampNonNegativeInt(
      payload.modulesEarnedDelta,
      MAX_SOLO_MODULES_PER_CHECKPOINT
    );
    const rawEvolutions = Array.isArray(payload.unlockedEvolutionIds)
      ? payload.unlockedEvolutionIds.filter((x): x is string => typeof x === 'string')
      : [];

    const nowMs = Date.now();
    try {
      return await this.store.saveProgressTransactional(accountId, (current) => {
        const mergedEvolutions = mergeUniqueStrings(
          current.ship.unlockedEvolutionIds,
          rawEvolutions,
          20,
          VALID_EVOLUTION_IDS
        );
        const safeCurrentEvo =
          typeof payload.currentEvolutionId === 'string' &&
          VALID_EVOLUTION_IDS.has(payload.currentEvolutionId) &&
          mergedEvolutions.includes(payload.currentEvolutionId)
            ? payload.currentEvolutionId
            : current.ship.currentEvolutionId;

        return {
          ...current,
          updatedAtMs: nowMs,
          lastSavedSource: 'SOLO_CHECKPOINT',
          ship: {
            ...current.ship,
            level: Math.max(current.ship.level, reportedLevel),
            unlockedEvolutionIds: mergedEvolutions,
            currentEvolutionId: safeCurrentEvo || INITIAL_EVOLUTION_ID,
            selectedBranch:
              typeof payload.selectedBranch === 'string' &&
              ['', 'ASSAULT', 'ARTILLERY', 'DEFENSE'].includes(
                payload.selectedBranch
              )
                ? payload.selectedBranch || current.ship.selectedBranch
                : current.ship.selectedBranch,
          },
          resources: {
            ...current.resources,
            parts: current.resources.parts + partsDelta,
            modules: current.resources.modules + modulesDelta,
            totalPartsEarned: current.resources.totalPartsEarned + partsDelta,
            totalModulesEarned:
              current.resources.totalModulesEarned + modulesDelta,
          },
          stats: {
            ...current.stats,
            soloBestLevel: Math.max(current.stats.soloBestLevel, reportedLevel),
            soloBestScore: Math.max(current.stats.soloBestScore, reportedScore),
            soloPolygonsDestroyed: Math.max(
              current.stats.soloPolygonsDestroyed,
              reportedPolys
            ),
            soloEnemiesDefeated: Math.max(
              current.stats.soloEnemiesDefeated,
              reportedEnemies
            ),
            soloMatchesPlayed:
              current.stats.soloMatchesPlayed + (payload.matchFinished ? 1 : 0),
          },
        };
      });
    } catch (err) {
      this.mapStoreError(err);
    }
  }

  /**
   * Migración segura e idempotente del progreso de una sesión invitada (`SESSION_MEMORY_ONLY`)
   * a una cuenta autenticada. Evita duplicar la misma `migrationId` y acota límites razonables.
   */
  public async migrateGuestSessionProgress(
    accountId: string,
    rawPayload: unknown
  ): Promise<{
    readonly ok: true;
    readonly alreadyApplied: boolean;
    readonly progress: AccountProgressDocument;
  }> {
    if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
      throw new AuthServiceError(
        400,
        'INVALID_INPUT',
        'Datos de migración inválidos.'
      );
    }
    const body = rawPayload as Record<string, unknown>;
    if (
      'accountId' in body ||
      'saveRevision' in body ||
      'estelas' in body ||
      'victoryPoints' in body ||
      'pvp' in body
    ) {
      throw new AuthServiceError(
        403,
        'FORBIDDEN',
        'No está permitido modificar la cuenta destino ni campos protegidos en la migración.'
      );
    }

    const payload = rawPayload as Partial<GuestSessionMigrationPayload>;
    const migrationId =
      typeof payload.migrationId === 'string' ? payload.migrationId.trim() : '';
    if (!/^[a-zA-Z0-9_-]{8,64}$/.test(migrationId)) {
      throw new AuthServiceError(
        400,
        'INVALID_INPUT',
        'Identificador de migración inválido.'
      );
    }

    const parts = clampNonNegativeInt(payload.parts, MAX_GUEST_MIGRATION_PARTS);
    const modules = clampNonNegativeInt(
      payload.modules,
      MAX_GUEST_MIGRATION_MODULES
    );
    const rep = clampNonNegativeInt(payload.reputation, MAX_GUEST_MIGRATION_REP);
    const stationXp = clampNonNegativeInt(payload.stationXp, 5000);
    const soloBestLevel = Math.max(
      1,
      clampNonNegativeInt(payload.soloBestLevel, MAX_SOLO_LEVEL_CAP)
    );
    const soloBestScore = clampNonNegativeInt(payload.soloBestScore, 5_000_000);
    const soloPolys = clampNonNegativeInt(payload.soloPolygonsDestroyed, 50_000);
    const soloEnemies = clampNonNegativeInt(payload.soloEnemiesDefeated, 25_000);
    const rawEvolutions = Array.isArray(payload.unlockedEvolutionIds)
      ? payload.unlockedEvolutionIds.filter((x): x is string => typeof x === 'string')
      : [];

    let alreadyApplied = false;
    const nowMs = Date.now();

    try {
      const progress = await this.store.saveProgressTransactional(
        accountId,
        (current) => {
          if (current.appliedMigrationIds.includes(migrationId)) {
            alreadyApplied = true;
            return current;
          }

          const nextRep = Math.max(current.station.reputation, rep);
          const resolvedRank = resolveAegisRankForReputation(nextRep);
          const mergedEvolutions = mergeUniqueStrings(
            current.ship.unlockedEvolutionIds,
            rawEvolutions,
            20,
            VALID_EVOLUTION_IDS
          );
          const nextMigrations = [
            ...current.appliedMigrationIds,
            migrationId,
          ].slice(-50);

          return {
            ...current,
            updatedAtMs: nowMs,
            lastSavedSource: 'GUEST_MIGRATION',
            ship: {
              ...current.ship,
              level: Math.max(current.ship.level, soloBestLevel),
              unlockedEvolutionIds: mergedEvolutions,
              selectedBranch:
                current.ship.selectedBranch ||
                (typeof payload.selectedBranch === 'string' &&
                ['ASSAULT', 'ARTILLERY', 'DEFENSE'].includes(
                  payload.selectedBranch
                )
                  ? payload.selectedBranch
                  : ''),
            },
            resources: {
              ...current.resources,
              parts: current.resources.parts + parts,
              modules: current.resources.modules + modules,
              totalPartsEarned: current.resources.totalPartsEarned + parts,
              totalModulesEarned: current.resources.totalModulesEarned + modules,
            },
            station: {
              ...current.station,
              reputation: nextRep,
              stationXp: Math.max(current.station.stationXp, stationXp),
              rankId: resolvedRank.currentRank.id,
              completedMissionsCount: Math.max(
                current.station.completedMissionsCount,
                clampNonNegativeInt(payload.completedMissionsCount, 500)
              ),
              completedOperationsCount: Math.max(
                current.station.completedOperationsCount,
                clampNonNegativeInt(payload.completedOperationsCount, 200)
              ),
              completedContractsCount: Math.max(
                current.station.completedContractsCount,
                clampNonNegativeInt(payload.completedContractsCount, 500)
              ),
            },
            stats: {
              ...current.stats,
              soloBestLevel: Math.max(current.stats.soloBestLevel, soloBestLevel),
              soloBestScore: Math.max(current.stats.soloBestScore, soloBestScore),
              soloPolygonsDestroyed:
                current.stats.soloPolygonsDestroyed + soloPolys,
              soloEnemiesDefeated:
                current.stats.soloEnemiesDefeated + soloEnemies,
            },
            appliedMigrationIds: nextMigrations,
          };
        }
      );

      return {
        ok: true,
        alreadyApplied,
        progress,
      };
    } catch (err) {
      this.mapStoreError(err);
    }
  }

  /**
   * Guardado autoritativo exclusivo del servidor (llamado por ArenaRoom / ServerAccountAutosave).
   * Incluye deduplicación de recompensas (`newRewardIds`) y prevención de sobrescritura obsoleta.
   */
  public async saveAuthoritativeOnlineProgress(
    accountId: string,
    mutator: (current: AccountProgressDocument) => AccountProgressDocument,
    newRewardIds: readonly string[] = []
  ): Promise<AccountProgressDocument> {
    const nowMs = Date.now();
    try {
      return await this.store.saveProgressTransactional(accountId, (current) => {
        const updated = mutator(current);
        const rewardSet = new Set<string>(current.appliedRewardIds);
        for (const rid of newRewardIds) {
          if (rid) rewardSet.add(rid);
        }
        const boundedRewards = Array.from(rewardSet).slice(
          -MAX_APPLIED_REWARD_IDS
        );
        return {
          ...updated,
          accountId,
          updatedAtMs: nowMs,
          lastSavedSource: 'ONLINE_ROOM',
          appliedRewardIds: boundedRewards,
        };
      });
    } catch (err) {
      this.mapStoreError(err);
    }
  }

  /**
   * Aplica una recompensa autoritativa identificada por `rewardId` exactamente una vez.
   * Si `rewardId` ya figura en `appliedRewardIds`, la transacción no vuelve a ejecutar el mutador.
   */
  public async applyAuthoritativeRewardOnce(
    accountId: string,
    rewardId: string,
    mutator: (current: AccountProgressDocument) => AccountProgressDocument
  ): Promise<{
    readonly applied: boolean;
    readonly progress: AccountProgressDocument;
  }> {
    const safeId = rewardId.trim().slice(0, 120);
    if (!safeId) {
      throw new AuthServiceError(
        400,
        'INVALID_INPUT',
        'El identificador de recompensa es obligatorio.'
      );
    }
    const nowMs = Date.now();
    let applied = false;
    try {
      const progress = await this.store.saveProgressTransactional(
        accountId,
        (current) => {
          if (current.appliedRewardIds.includes(safeId)) {
            applied = false;
            return current;
          }
          applied = true;
          const updated = mutator(current);
          const boundedRewards = [...current.appliedRewardIds, safeId].slice(
            -MAX_APPLIED_REWARD_IDS
          );
          return {
            ...updated,
            accountId,
            updatedAtMs: nowMs,
            lastSavedSource:
              updated.lastSavedSource === 'PVP_MATCH'
                ? 'PVP_MATCH'
                : 'ONLINE_ROOM',
            appliedRewardIds: boundedRewards,
          };
        }
      );
      return { applied, progress };
    } catch (err) {
      this.mapStoreError(err);
    }
  }

  /**
   * Liquida de forma autoritativa, atómica e idempotente las recompensas de una
   * partida ONLINE PVP 1 vs 1 (Estelas y Puntos de victoria) exclusivamente desde el servidor.
   *
   * Garantías:
   *  - Usa la tabla oficial `PVP_REWARDS` (100/+1 ganador, 40/+0 perdedor, 20/+0 empate).
   *  - Acumula siempre sobre el saldo existente sin sobrescribir jamás valores previos.
   *  - Deduplica por `pvp:<matchId>` en `appliedRewardIds` para impedir dobles abonos.
   */
  public async recordPvpMatchRewardOnce(
    accountId: string,
    matchId: string,
    stats: {
      readonly outcome: PvpPlayerOutcome;
      readonly kills: number;
      readonly deaths: number;
    }
  ): Promise<{
    readonly applied: boolean;
    readonly estelasGranted: number;
    readonly victoryPointsGranted: number;
    readonly totalEstelas: number;
    readonly totalVictoryPoints: number;
    readonly progress: AccountProgressDocument;
  }> {
    const cleanMatchId = matchId.trim().slice(0, 96);
    if (!cleanMatchId) {
      throw new AuthServiceError(
        400,
        'INVALID_INPUT',
        'Identificador de partida PvP inválido.'
      );
    }

    const reward = PVP_REWARDS[stats.outcome];
    const safeKills = clampNonNegativeInt(stats.kills, 500);
    const safeDeaths = clampNonNegativeInt(stats.deaths, 500);
    const rewardId = `pvp:${cleanMatchId}`;

    const res = await this.applyAuthoritativeRewardOnce(
      accountId,
      rewardId,
      (current) => ({
        ...current,
        lastSavedSource: 'PVP_MATCH',
        resources: {
          ...current.resources,
          estelas: current.resources.estelas + reward.estelas,
        },
        pvp: {
          ...current.pvp,
          victoryPoints: current.pvp.victoryPoints + reward.victoryPoints,
          wins: current.pvp.wins + (stats.outcome === 'WIN' ? 1 : 0),
          losses: current.pvp.losses + (stats.outcome === 'LOSS' ? 1 : 0),
          draws: current.pvp.draws + (stats.outcome === 'DRAW' ? 1 : 0),
          kills: current.pvp.kills + safeKills,
          deaths: current.pvp.deaths + safeDeaths,
          matchesPlayed: current.pvp.matchesPlayed + 1,
          totalEstelasEarned: current.pvp.totalEstelasEarned + reward.estelas,
        },
      })
    );

    return {
      applied: res.applied,
      estelasGranted: reward.estelas,
      victoryPointsGranted: reward.victoryPoints,
      totalEstelas: res.progress.resources.estelas,
      totalVictoryPoints: res.progress.pvp.victoryPoints,
      progress: res.progress,
    };
  }

  /**
   * Obtiene el Ranking Global de pilotos sin exponer PII (sin correos, hashes ni tokens).
   * Soporta categorías: GLOBAL, PVP y LEVEL.
   */
  public async getGlobalRanking(options: {
    readonly category?: unknown;
    readonly limit?: unknown;
    readonly viewerAccountId?: string | null;
    readonly clientIp?: string;
  }): Promise<RankingResponseDto> {
    const clientIp = options.clientIp ?? 'local';
    if (!this.rankingReadLimiter.allow(clientIp)) {
      throw new AuthServiceError(
        429,
        'RATE_LIMITED',
        'Demasiadas consultas al ranking. Espera unos segundos.'
      );
    }

    const rawCat =
      typeof options.category === 'string'
        ? options.category.trim().toUpperCase()
        : 'GLOBAL';
    const category: RankingCategory =
      rawCat === 'PVP' || rawCat === 'LEVEL' ? rawCat : 'GLOBAL';

    const requestedLimit =
      typeof options.limit === 'number' && Number.isFinite(options.limit)
        ? Math.max(1, Math.min(50, Math.floor(options.limit)))
        : 25;

    try {
      const candidates = await this.store.listRankingCandidates(150);
      const unsorted: Array<Omit<RankingEntryDto, 'position'>> = candidates.map(
        ({ account, progress }) => {
          const metrics = extractProfileMetricsFromProgress(progress);
          const rankingScore = computeRankingScore(metrics);
          const tier = resolveRankingTier(rankingScore);
          const claimedSet = new Set<string>(progress.appliedRewardIds);
          const achievementsUnlockedCount = evaluateAchievements(
            metrics,
            claimedSet
          ).filter((a) => a.unlocked).length;

          return {
            accountId: account.accountId,
            username: account.username,
            level: metrics.level,
            rankingScore,
            tierId: tier.id,
            tierLabel: tier.label,
            tierAccentHex: tier.accentHex,
            pvpVictoryPoints: metrics.pvpVictoryPoints,
            pvpWins: metrics.pvpWins,
            pvpKills: metrics.pvpKills,
            soloBestScore: metrics.soloBestScore,
            totalEnemiesDefeated: metrics.totalEnemiesDefeated,
            totalParries: metrics.totalParries,
            equippedSkinId:
              progress.station.equippedCosmeticId || DEFAULT_SKIN_ID,
            equippedTitleId:
              progress.station.equippedTitleId || DEFAULT_TITLE_ID,
            equippedBadgeId:
              progress.station.equippedBadgeId || DEFAULT_BADGE_ID,
            achievementsUnlockedCount,
          };
        }
      );

      unsorted.sort((a, b) => {
        if (category === 'PVP') {
          if (b.pvpVictoryPoints !== a.pvpVictoryPoints) {
            return b.pvpVictoryPoints - a.pvpVictoryPoints;
          }
          if (b.pvpWins !== a.pvpWins) return b.pvpWins - a.pvpWins;
          if (b.pvpKills !== a.pvpKills) return b.pvpKills - a.pvpKills;
          return b.rankingScore - a.rankingScore;
        }
        if (category === 'LEVEL') {
          if (b.level !== a.level) return b.level - a.level;
          if (b.soloBestScore !== a.soloBestScore) {
            return b.soloBestScore - a.soloBestScore;
          }
          return b.rankingScore - a.rankingScore;
        }
        if (b.rankingScore !== a.rankingScore) {
          return b.rankingScore - a.rankingScore;
        }
        if (b.pvpVictoryPoints !== a.pvpVictoryPoints) {
          return b.pvpVictoryPoints - a.pvpVictoryPoints;
        }
        return b.level - a.level;
      });

      const ranked: RankingEntryDto[] = unsorted.map((item, idx) => ({
        ...item,
        position: idx + 1,
      }));

      const myRank = options.viewerAccountId
        ? ranked.find((entry) => entry.accountId === options.viewerAccountId) ??
          null
        : null;

      return {
        ok: true,
        category,
        totalPlayers: ranked.length,
        entries: ranked.slice(0, requestedLimit),
        myRank,
        updatedAtMs: Date.now(),
      };
    } catch (err) {
      this.mapStoreError(err);
    }
  }

  private static applyCosmeticEquipToStation(
    station: AccountProgressDocument['station'],
    item: CosmeticShopItemSpec
  ): AccountProgressDocument['station'] {
    if (item.category === 'SKIN') {
      return { ...station, equippedCosmeticId: item.id };
    }
    if (item.category === 'TRAIL') {
      return { ...station, equippedVisualDesignId: item.id };
    }
    if (item.category === 'TITLE') {
      return { ...station, equippedTitleId: item.id };
    }
    return { ...station, equippedBadgeId: item.id };
  }

  private static hasUnlockedCosmeticInStation(
    station: AccountProgressDocument['station'],
    item: CosmeticShopItemSpec
  ): boolean {
    if (item.isDefaultFree) return true;
    if (item.category === 'SKIN') {
      return station.unlockedCosmetics.includes(item.id);
    }
    if (item.category === 'TRAIL') {
      return station.unlockedVisualDesigns.includes(item.id);
    }
    if (item.category === 'TITLE') {
      return station.unlockedTitles.includes(item.id);
    }
    return station.unlockedBadges.includes(item.id);
  }

  /**
   * Compra autoritativa de una skin, estela láser, título o emblema en la Tienda del Menú.
   * Valida saldo real de Estelas en servidor usando únicamente precios del catálogo compartido.
   */
  public async purchaseCosmeticItem(
    accountId: string,
    rawItemId: unknown
  ): Promise<{
    readonly ok: true;
    readonly itemId: string;
    readonly alreadyOwned: boolean;
    readonly progress: AccountProgressDocument;
    readonly message: string;
  }> {
    if (!this.shopActionLimiter.allow(accountId)) {
      throw new AuthServiceError(
        429,
        'RATE_LIMITED',
        'Demasiadas operaciones en la tienda. Espera unos segundos.'
      );
    }

    const itemId = typeof rawItemId === 'string' ? rawItemId.trim() : '';
    const item = COSMETIC_SHOP_ITEMS_BY_ID[itemId];
    if (!item) {
      throw new AuthServiceError(
        400,
        'INVALID_INPUT',
        'Artículo de tienda no válido.'
      );
    }

    let alreadyOwned = false;
    const nowMs = Date.now();

    try {
      const progress = await this.store.saveProgressTransactional(
        accountId,
        (current) => {
          const owned = AccountAuthService.hasUnlockedCosmeticInStation(
            current.station,
            item
          );
          if (owned) {
            alreadyOwned = true;
            return {
              ...current,
              updatedAtMs: nowMs,
              station: AccountAuthService.applyCosmeticEquipToStation(
                current.station,
                item
              ),
            };
          }

          if (current.resources.estelas < item.priceEstelas) {
            throw new AuthServiceError(
              400,
              'CONFLICT',
              `Estelas insuficientes (${current.resources.estelas}/${item.priceEstelas}). Gana Estelas en PVP Online o reclamando Logros.`
            );
          }

          const nextStationBase = {
            ...current.station,
            unlockedCosmetics:
              item.category === 'SKIN'
                ? mergeUniqueStrings(current.station.unlockedCosmetics, [item.id], 60)
                : current.station.unlockedCosmetics,
            unlockedVisualDesigns:
              item.category === 'TRAIL'
                ? mergeUniqueStrings(
                    current.station.unlockedVisualDesigns,
                    [item.id],
                    60
                  )
                : current.station.unlockedVisualDesigns,
            unlockedTitles:
              item.category === 'TITLE'
                ? mergeUniqueStrings(current.station.unlockedTitles, [item.id], 60)
                : current.station.unlockedTitles,
            unlockedBadges:
              item.category === 'BADGE'
                ? mergeUniqueStrings(current.station.unlockedBadges, [item.id], 60)
                : current.station.unlockedBadges,
          };

          return {
            ...current,
            updatedAtMs: nowMs,
            resources: {
              ...current.resources,
              estelas: current.resources.estelas - item.priceEstelas,
            },
            station: AccountAuthService.applyCosmeticEquipToStation(
              nextStationBase,
              item
            ),
          };
        }
      );

      return {
        ok: true,
        itemId: item.id,
        alreadyOwned,
        progress,
        message: alreadyOwned
          ? `${item.name} ya estaba en tu colección y quedó equipado.`
          : `¡${item.name} desbloqueado y equipado para Online y Offline!`,
      };
    } catch (err) {
      this.mapStoreError(err);
    }
  }

  /**
   * Equipa un cosmético previamente desbloqueado (o gratuito por defecto).
   */
  public async equipCosmeticItem(
    accountId: string,
    rawItemId: unknown
  ): Promise<{
    readonly ok: true;
    readonly itemId: string;
    readonly progress: AccountProgressDocument;
    readonly message: string;
  }> {
    if (!this.shopActionLimiter.allow(accountId)) {
      throw new AuthServiceError(
        429,
        'RATE_LIMITED',
        'Demasiadas operaciones de equipamiento. Espera unos segundos.'
      );
    }

    const itemId = typeof rawItemId === 'string' ? rawItemId.trim() : '';
    const item = COSMETIC_SHOP_ITEMS_BY_ID[itemId];
    if (!item) {
      throw new AuthServiceError(
        400,
        'INVALID_INPUT',
        'Cosmético no válido.'
      );
    }

    const nowMs = Date.now();
    try {
      const progress = await this.store.saveProgressTransactional(
        accountId,
        (current) => {
          if (!AccountAuthService.hasUnlockedCosmeticInStation(current.station, item)) {
            throw new AuthServiceError(
              403,
              'FORBIDDEN',
              'Debes desbloquear este artículo en la Tienda antes de equiparlo.'
            );
          }
          return {
            ...current,
            updatedAtMs: nowMs,
            station: AccountAuthService.applyCosmeticEquipToStation(
              current.station,
              item
            ),
          };
        }
      );

      return {
        ok: true,
        itemId: item.id,
        progress,
        message: `${item.name} equipado para todos los modos.`,
      };
    } catch (err) {
      this.mapStoreError(err);
    }
  }

  /**
   * Reclama la recompensa en Estelas de un logro desbloqueado (idempotente por `achv:<id>`).
   */
  public async claimAchievementReward(
    accountId: string,
    rawAchievementId: unknown
  ): Promise<{
    readonly ok: true;
    readonly achievementId: string;
    readonly estelasAwarded: number;
    readonly alreadyClaimed: boolean;
    readonly progress: AccountProgressDocument;
    readonly message: string;
  }> {
    if (!this.shopActionLimiter.allow(accountId)) {
      throw new AuthServiceError(
        429,
        'RATE_LIMITED',
        'Demasiadas solicitudes de logros. Espera unos segundos.'
      );
    }

    const achievementId =
      typeof rawAchievementId === 'string' ? rawAchievementId.trim() : '';
    const def = ACHIEVEMENTS_BY_ID[achievementId];
    if (!def) {
      throw new AuthServiceError(400, 'INVALID_INPUT', 'Logro no válido.');
    }

    const rewardKey = buildAchievementRewardKey(def.id);
    const nowMs = Date.now();
    let alreadyClaimed = false;
    let estelasAwarded = 0;

    try {
      const progress = await this.store.saveProgressTransactional(
        accountId,
        (current) => {
          if (current.appliedRewardIds.includes(rewardKey)) {
            alreadyClaimed = true;
            return current;
          }

          const metrics = extractProfileMetricsFromProgress(current);
          const currentVal = def.getCurrentValue(metrics);
          if (currentVal < def.targetValue) {
            throw new AuthServiceError(
              400,
              'CONFLICT',
              `Aún no completas "${def.title}" (${currentVal}/${def.targetValue}).`
            );
          }

          estelasAwarded = def.rewardEstelas;
          const nextRewards = [...current.appliedRewardIds, rewardKey].slice(
            -MAX_APPLIED_REWARD_IDS
          );

          return {
            ...current,
            updatedAtMs: nowMs,
            resources: {
              ...current.resources,
              estelas: current.resources.estelas + def.rewardEstelas,
            },
            appliedRewardIds: nextRewards,
          };
        }
      );

      return {
        ok: true,
        achievementId: def.id,
        estelasAwarded,
        alreadyClaimed,
        progress,
        message: alreadyClaimed
          ? 'La recompensa de este logro ya fue reclamada anteriormente.'
          : `¡Logro "${def.title}" reclamado: +${estelasAwarded} Estelas!`,
      };
    } catch (err) {
      this.mapStoreError(err);
    }
  }

  private async issueSessionTokens(
    account: StoredAccountRecord,
    userAgent: string,
    nowMs: number
  ): Promise<{
    accessToken: string;
    accessTokenExpiresAtMs: number;
    refreshToken: string;
    refreshTokenExpiresAtMs: number;
  }> {
    const sessionId = generateOpaqueId('ses_', 12);
    const { refreshToken, refreshTokenHash } =
      this.tokens.generateRefreshToken(sessionId);
    const refreshExp = nowMs + REFRESH_TOKEN_TTL_MS;

    await this.store.createSession({
      sessionId,
      accountId: account.accountId,
      refreshTokenHash,
      createdAtMs: nowMs,
      expiresAtMs: refreshExp,
      revokedAtMs: 0,
      userAgent: userAgent.slice(0, 200),
    });

    const signedAccess = this.tokens.signAccessToken(
      {
        sub: account.accountId,
        sid: sessionId,
        usr: account.username,
        ver: account.emailVerified,
      },
      nowMs
    );

    return {
      accessToken: signedAccess.token,
      accessTokenExpiresAtMs: signedAccess.expiresAtMs,
      refreshToken,
      refreshTokenExpiresAtMs: refreshExp,
    };
  }
}

let sharedAccountAuthService: AccountAuthService | null = null;

export function getSharedAccountAuthService(): AccountAuthService {
  if (!sharedAccountAuthService) {
    sharedAccountAuthService = new AccountAuthService();
  }
  return sharedAccountAuthService;
}

export function setSharedAccountAuthService(
  service: AccountAuthService | null
): void {
  sharedAccountAuthService = service;
}
