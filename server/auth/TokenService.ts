/**
 * ETAPA 6 — SERVICIO DE TOKENS DE ACCESO Y RENOVACIÓN (SIN FIREBASE AUTH)
 *
 * - Tokens de acceso firmados con HMAC-SHA256 (`ga1.<payloadB64Url>.<sigB64Url>`),
 *   de vida corta (15 min), validados exclusivamente en servidor.
 * - Tokens de renovación opacos de 32 bytes criptográficos (`gar_<sessionId>.<secret>`),
 *   cuyo hash SHA-256 se persiste en `/sessions/{sessionId}` con rotación por uso.
 * - El secreto de firma se lee de `process.env.AUTH_TOKEN_SECRET`, con fallback efímero
 *   seguro (`crypto.randomBytes(32)`) en desarrollo local (nunca hardcodeado).
 */

import crypto from 'node:crypto';

export const ACCESS_TOKEN_TTL_MS = 15 * 60 * 1000; // 15 minutos
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 días
export const EMAIL_VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24 horas
export const PASSWORD_RESET_TOKEN_TTL_MS = 30 * 60 * 1000; // 30 minutos

export interface AccessTokenClaims {
  readonly sub: string; // accountId
  readonly sid: string; // sessionId
  readonly usr: string; // username
  readonly ver: boolean; // emailVerified
  readonly iat: number; // issuedAtMs
  readonly exp: number; // expiresAtMs
}

export type VerifyAccessTokenResult =
  | { readonly ok: true; readonly claims: AccessTokenClaims }
  | { readonly ok: false; readonly reason: 'EXPIRED' | 'INVALID' };

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function generateOpaqueId(prefix: string, bytes = 12): string {
  return `${prefix}${crypto.randomBytes(bytes).toString('base64url')}`;
}

export function generateActionCodeToken(): string {
  // Código criptográfico legible y seguro (24 caracteres base64url = 144 bits de entropía)
  return crypto.randomBytes(18).toString('base64url');
}

export const PRODUCTION_AUTH_TOKEN_SECRET_MIN_LENGTH = 32;
export const DEV_AUTH_TOKEN_SECRET_MIN_LENGTH = 16;

export type AuthTokenConfigErrorCode =
  | 'AUTH_TOKEN_SECRET_MISSING'
  | 'AUTH_TOKEN_SECRET_TOO_SHORT';

export class AuthTokenConfigError extends Error {
  public readonly code: AuthTokenConfigErrorCode;

  constructor(code: AuthTokenConfigErrorCode, message: string) {
    super(message);
    this.name = 'AuthTokenConfigError';
    this.code = code;
  }
}

export interface ServerTokenServiceOptions {
  readonly secretOverride?: string;
  readonly isProduction?: boolean;
  readonly env?: NodeJS.ProcessEnv;
}

/**
 * Valida la configuración de `AUTH_TOKEN_SECRET`.
 * En producción (`NODE_ENV === "production"`):
 *  - Exige secreto presente y con un mínimo de 32 caracteres.
 *  - Nunca sustituye por un secreto aleatorio efímero.
 *  - Nunca incluye el valor del secreto en mensajes de error ni logs.
 */
export function validateAuthTokenSecretConfig(options?: {
  readonly secret?: string;
  readonly isProduction?: boolean;
  readonly env?: NodeJS.ProcessEnv;
}): { readonly rawSecret: string; readonly isEphemeralFallback: boolean } {
  const env = options?.env ?? process.env;
  const isProduction = options?.isProduction ?? env.NODE_ENV === 'production';
  const rawSecret = (options?.secret ?? env.AUTH_TOKEN_SECRET ?? '').trim();

  if (isProduction) {
    if (!rawSecret) {
      throw new AuthTokenConfigError(
        'AUTH_TOKEN_SECRET_MISSING',
        `[Stage6 Auth] FATAL: AUTH_TOKEN_SECRET es obligatorio en producción (mínimo ${PRODUCTION_AUTH_TOKEN_SECRET_MIN_LENGTH} caracteres). No se permite secreto efímero en producción.`
      );
    }
    if (rawSecret.length < PRODUCTION_AUTH_TOKEN_SECRET_MIN_LENGTH) {
      throw new AuthTokenConfigError(
        'AUTH_TOKEN_SECRET_TOO_SHORT',
        `[Stage6 Auth] FATAL: AUTH_TOKEN_SECRET en producción debe tener al menos ${PRODUCTION_AUTH_TOKEN_SECRET_MIN_LENGTH} caracteres (longitud recibida: ${rawSecret.length}).`
      );
    }
    return { rawSecret, isEphemeralFallback: false };
  }

  if (rawSecret.length >= DEV_AUTH_TOKEN_SECRET_MIN_LENGTH) {
    return { rawSecret, isEphemeralFallback: false };
  }

  return { rawSecret: '', isEphemeralFallback: true };
}

export class ServerTokenService {
  private readonly signingSecret: Buffer;

  constructor(secretOrOptions?: string | ServerTokenServiceOptions) {
    const resolvedOptions: ServerTokenServiceOptions =
      typeof secretOrOptions === 'string'
        ? { secretOverride: secretOrOptions }
        : (secretOrOptions ?? {});

    const validated = validateAuthTokenSecretConfig({
      secret: resolvedOptions.secretOverride,
      isProduction: resolvedOptions.isProduction,
      env: resolvedOptions.env,
    });

    if (!validated.isEphemeralFallback) {
      this.signingSecret = crypto
        .createHash('sha256')
        .update(validated.rawSecret, 'utf8')
        .digest();
    } else {
      this.signingSecret = crypto.randomBytes(32);
    }
  }

  public signAccessToken(
    claims: Omit<AccessTokenClaims, 'iat' | 'exp'>,
    nowMs: number = Date.now(),
    ttlMs: number = ACCESS_TOKEN_TTL_MS
  ): { token: string; expiresAtMs: number } {
    const fullClaims: AccessTokenClaims = {
      ...claims,
      iat: nowMs,
      exp: nowMs + ttlMs,
    };
    const payloadB64 = Buffer.from(JSON.stringify(fullClaims), 'utf8').toString(
      'base64url'
    );
    const sig = crypto
      .createHmac('sha256', this.signingSecret)
      .update(`ga1.${payloadB64}`, 'utf8')
      .digest('base64url');
    return {
      token: `ga1.${payloadB64}.${sig}`,
      expiresAtMs: fullClaims.exp,
    };
  }

  public verifyAccessToken(
    rawToken: unknown,
    nowMs: number = Date.now()
  ): VerifyAccessTokenResult {
    if (typeof rawToken !== 'string') {
      return { ok: false, reason: 'INVALID' };
    }
    const parts = rawToken.trim().split('.');
    if (parts.length !== 3 || parts[0] !== 'ga1') {
      return { ok: false, reason: 'INVALID' };
    }
    const payloadB64 = parts[1];
    const providedSigB64 = parts[2];
    if (!payloadB64 || !providedSigB64) {
      return { ok: false, reason: 'INVALID' };
    }

    const expectedSig = crypto
      .createHmac('sha256', this.signingSecret)
      .update(`ga1.${payloadB64}`, 'utf8')
      .digest();

    let providedSig: Buffer;
    try {
      providedSig = Buffer.from(providedSigB64, 'base64url');
    } catch {
      return { ok: false, reason: 'INVALID' };
    }

    if (
      providedSig.length !== expectedSig.length ||
      !crypto.timingSafeEqual(providedSig, expectedSig)
    ) {
      return { ok: false, reason: 'INVALID' };
    }

    try {
      const parsed = JSON.parse(
        Buffer.from(payloadB64, 'base64url').toString('utf8')
      ) as Partial<AccessTokenClaims>;
      if (
        typeof parsed.sub !== 'string' ||
        typeof parsed.sid !== 'string' ||
        typeof parsed.usr !== 'string' ||
        typeof parsed.exp !== 'number' ||
        typeof parsed.iat !== 'number'
      ) {
        return { ok: false, reason: 'INVALID' };
      }
      if (parsed.exp <= nowMs) {
        return { ok: false, reason: 'EXPIRED' };
      }
      return {
        ok: true,
        claims: {
          sub: parsed.sub,
          sid: parsed.sid,
          usr: parsed.usr,
          ver: Boolean(parsed.ver),
          iat: parsed.iat,
          exp: parsed.exp,
        },
      };
    } catch {
      return { ok: false, reason: 'INVALID' };
    }
  }

  public generateRefreshToken(sessionId: string): {
    refreshToken: string;
    refreshTokenHash: string;
  } {
    const secretPart = crypto.randomBytes(32).toString('base64url');
    const refreshToken = `gar_${sessionId}.${secretPart}`;
    return {
      refreshToken,
      refreshTokenHash: sha256Hex(refreshToken),
    };
  }

  public parseRefreshTokenSessionId(rawRefreshToken: unknown): string | null {
    if (typeof rawRefreshToken !== 'string') return null;
    const trimmed = rawRefreshToken.trim();
    if (!trimmed.startsWith('gar_')) return null;
    const dotIdx = trimmed.indexOf('.');
    if (dotIdx <= 4 || dotIdx >= trimmed.length - 10) return null;
    const sessionId = trimmed.slice(4, dotIdx);
    if (!/^[a-zA-Z0-9_-]{8,64}$/.test(sessionId)) return null;
    return sessionId;
  }
}
