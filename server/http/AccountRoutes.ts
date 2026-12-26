/**
 * ETAPA 6 — RUTAS HTTP DE AUTENTICACIÓN PROPIA, CUENTAS Y GUARDADO PERMANENTE
 *
 * Todas las operaciones privilegiadas se validan en el servidor mediante
 * `AccountAuthService` + `Authorization: Bearer <accessToken>`.
 * Nunca devuelve contraseñas, hashes ni secretos.
 */

import type { Express, Request, Response } from 'express';
import {
  AuthServiceError,
  type AccountAuthService,
} from '../auth/AccountAuthService';
import { MecaAccountService } from './MecaAccountService';

function getClientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return null;
  const trimmed = header.trim();
  if (!trimmed.toLowerCase().startsWith('bearer ')) return null;
  const token = trimmed.slice(7).trim();
  return token.length > 0 ? token : null;
}

function setNoStore(res: Response): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
}

function handleRouteError(res: Response, err: unknown): void {
  if (err instanceof AuthServiceError) {
    res.status(err.status).json({
      ok: false,
      code: err.code,
      message: err.message,
    });
    return;
  }
  res.status(500).json({
    ok: false,
    code: 'INTERNAL_ERROR',
    message: 'Error inesperado al procesar la solicitud de cuenta.',
  });
}

export function registerAccountRoutes(
  app: Express,
  authService: AccountAuthService
): void {
  const mecaService = new MecaAccountService(authService);
  app.get('/api/auth/status', (_req: Request, res: Response) => {
    setNoStore(res);
    res.json(authService.getStatus());
  });

  app.get('/api/auth/username-available', async (req: Request, res: Response) => {
    setNoStore(res);
    try {
      const username =
        typeof req.query.username === 'string' ? req.query.username : '';
      const result = await authService.checkUsernameAvailability(
        username,
        getClientIp(req)
      );
      res.json({ ok: true, ...result });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/auth/register', async (req: Request, res: Response) => {
    setNoStore(res);
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const session = await authService.register(
        {
          email: body.email,
          username: body.username,
          password: body.password,
          userAgent: req.headers['user-agent'] ?? '',
        },
        getClientIp(req)
      );
      res.status(201).json(session);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/auth/login', async (req: Request, res: Response) => {
    setNoStore(res);
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const session = await authService.login(
        {
          identifier: body.identifier ?? body.email ?? body.username,
          password: body.password,
          userAgent: req.headers['user-agent'] ?? '',
        },
        getClientIp(req)
      );
      res.json(session);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/auth/refresh', async (req: Request, res: Response) => {
    setNoStore(res);
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const session = await authService.refreshSession(body.refreshToken);
      res.json(session);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/auth/logout', async (req: Request, res: Response) => {
    setNoStore(res);
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const result = await authService.logout({
        accessToken: extractBearerToken(req),
        refreshToken: body.refreshToken,
      });
      res.json(result);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/auth/verify-email', async (req: Request, res: Response) => {
    setNoStore(res);
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const result = await authService.verifyEmailWithCode(body.code);
      res.json(result);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/auth/resend-verification', async (req: Request, res: Response) => {
    setNoStore(res);
    try {
      const bearer = extractBearerToken(req);
      const ctx = await authService.verifyAccessTokenAndLoadAccount(bearer);
      const result = await authService.requestEmailVerification(
        ctx.account.accountId
      );
      res.json(result);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/auth/password-reset/request', async (req: Request, res: Response) => {
    setNoStore(res);
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const result = await authService.requestPasswordReset(
        body.email,
        getClientIp(req)
      );
      res.json(result);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/auth/password-reset/confirm', async (req: Request, res: Response) => {
    setNoStore(res);
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const result = await authService.confirmPasswordReset(
        body.code,
        body.newPassword
      );
      res.json(result);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.get('/api/account/me', async (req: Request, res: Response) => {
    setNoStore(res);
    try {
      const bearer = extractBearerToken(req);
      const ctx = await authService.verifyAccessTokenAndLoadAccount(bearer);
      const progress = await authService.getAccountProgress(
        ctx.account.accountId
      );
      res.json({
        ok: true,
        storageMode: authService.storageMode,
        emailDeliveryMode: authService.emailDeliveryMode,
        account: ctx.account,
        progress,
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.patch('/api/account/username', async (req: Request, res: Response) => {
    setNoStore(res);
    try {
      const bearer = extractBearerToken(req);
      const ctx = await authService.verifyAccessTokenAndLoadAccount(bearer);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const updated = await authService.updateUsername(
        ctx.account.accountId,
        body.username
      );
      res.json({
        ok: true,
        account: updated,
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.get('/api/account/progress', async (req: Request, res: Response) => {
    setNoStore(res);
    try {
      const bearer = extractBearerToken(req);
      const ctx = await authService.verifyAccessTokenAndLoadAccount(bearer);
      const progress = await authService.getAccountProgress(
        ctx.account.accountId
      );
      res.json({
        ok: true,
        storageMode: authService.storageMode,
        progress,
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post(
    '/api/account/progress/solo-checkpoint',
    async (req: Request, res: Response) => {
      setNoStore(res);
      try {
        const bearer = extractBearerToken(req);
        const ctx = await authService.verifyAccessTokenAndLoadAccount(bearer);
        const progress = await authService.saveSoloCheckpoint(
          ctx.account.accountId,
          req.body
        );
        res.json({
          ok: true,
          storageMode: authService.storageMode,
          progress,
        });
      } catch (err) {
        handleRouteError(res, err);
      }
    }
  );

  app.post('/api/account/progress/migrate', async (req: Request, res: Response) => {
    setNoStore(res);
    try {
      const bearer = extractBearerToken(req);
      const ctx = await authService.verifyAccessTokenAndLoadAccount(bearer);
      const result = await authService.migrateGuestSessionProgress(
        ctx.account.accountId,
        req.body
      );
      res.json({
        ...result,
        storageMode: authService.storageMode,
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.get('/api/ranking', async (req: Request, res: Response) => {
    setNoStore(res);
    try {
      let viewerAccountId: string | null = null;
      const bearer = extractBearerToken(req);
      if (bearer) {
        try {
          const ctx = await authService.verifyAccessTokenAndLoadAccount(bearer);
          viewerAccountId = ctx.account.accountId;
        } catch {
          // Permitir ver el ranking público incluso si el token caducó
          viewerAccountId = null;
        }
      }
      const rawLimit =
        typeof req.query.limit === 'string' ? Number(req.query.limit) : 25;
      const ranking = await authService.getGlobalRanking({
        category: req.query.category,
        limit: Number.isFinite(rawLimit) ? rawLimit : 25,
        viewerAccountId,
        clientIp: getClientIp(req),
      });
      res.json(ranking);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/shop/purchase', async (req: Request, res: Response) => {
    setNoStore(res);
    try {
      const bearer = extractBearerToken(req);
      const ctx = await authService.verifyAccessTokenAndLoadAccount(bearer);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const result = await authService.purchaseCosmeticItem(
        ctx.account.accountId,
        body.itemId
      );
      res.json({
        ...result,
        storageMode: authService.storageMode,
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/shop/equip', async (req: Request, res: Response) => {
    setNoStore(res);
    try {
      const bearer = extractBearerToken(req);
      const ctx = await authService.verifyAccessTokenAndLoadAccount(bearer);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const result = await authService.equipCosmeticItem(
        ctx.account.accountId,
        body.itemId
      );
      res.json({
        ...result,
        storageMode: authService.storageMode,
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/profile/claim-achievement', async (req: Request, res: Response) => {
    setNoStore(res);
    try {
      const bearer = extractBearerToken(req);
      const ctx = await authService.verifyAccessTokenAndLoadAccount(bearer);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const result = await authService.claimAchievementReward(
        ctx.account.accountId,
        body.achievementId
      );
      res.json({
        ...result,
        storageMode: authService.storageMode,
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/account/survival/record', async (req: Request, res: Response) => {
    setNoStore(res);
    try {
      const bearer = extractBearerToken(req);
      const ctx = await authService.verifyAccessTokenAndLoadAccount(bearer);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const result = await authService.recordSurvivalMatchResult(
        ctx.account.accountId,
        body
      );
      res.json({
        ...result,
        storageMode: authService.storageMode,
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // ============================================================================
  // RUTAS DE ARENA MEDIEVAL (GLADIADOR PERSONAL, ATRIBUTOS Y TIENDA MEDIEVAL)
  // ============================================================================

  app.patch('/api/medieval/gladiator/customize', async (req: Request, res: Response) => {
    setNoStore(res);
    try {
      const bearer = extractBearerToken(req);
      const ctx = await authService.verifyAccessTokenAndLoadAccount(bearer);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const result = await authService.customizeGladiator(ctx.account.accountId, {
        name: body.name,
        colorId: body.colorId,
      });
      res.json({
        ...result,
        storageMode: authService.storageMode,
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/medieval/gladiator/allocate', async (req: Request, res: Response) => {
    setNoStore(res);
    try {
      const bearer = extractBearerToken(req);
      const ctx = await authService.verifyAccessTokenAndLoadAccount(bearer);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const result = await authService.allocateGladiatorAttribute(
        ctx.account.accountId,
        body.attribute
      );
      res.json({
        ...result,
        storageMode: authService.storageMode,
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/medieval/shop/purchase', async (req: Request, res: Response) => {
    setNoStore(res);
    try {
      const bearer = extractBearerToken(req);
      const ctx = await authService.verifyAccessTokenAndLoadAccount(bearer);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const result = await authService.purchaseMedievalWeapon(
        ctx.account.accountId,
        body.weaponId
      );
      res.json({
        ...result,
        storageMode: authService.storageMode,
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/medieval/shop/equip', async (req: Request, res: Response) => {
    setNoStore(res);
    try {
      const bearer = extractBearerToken(req);
      const ctx = await authService.verifyAccessTokenAndLoadAccount(bearer);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const result = await authService.equipMedievalWeapon(
        ctx.account.accountId,
        body.weaponId
      );
      res.json({
        ...result,
        storageMode: authService.storageMode,
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/medieval/weapons/upgrade', async (req: Request, res: Response) => {
    setNoStore(res);
    try {
      const bearer = extractBearerToken(req);
      const ctx = await authService.verifyAccessTokenAndLoadAccount(bearer);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const result = await authService.upgradeMedievalWeapon(
        ctx.account.accountId,
        body.weaponId
      );
      res.json({
        ...result,
        storageMode: authService.storageMode,
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // ============================================================================
  // MECA UNION (FASE 3) — INVENTARIO, MERCADO MECA Y DISEÑOS GUARDADOS (1..5)
  // ============================================================================

  app.get('/api/account/meca', async (req: Request, res: Response) => {
    setNoStore(res);
    try {
      const bearer = extractBearerToken(req);
      const ctx = await authService.verifyAccessTokenAndLoadAccount(bearer);
      const result = await mecaService.getMecaAccountState(ctx.account.accountId);
      res.json(result);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/account/meca/purchase', async (req: Request, res: Response) => {
    setNoStore(res);
    try {
      const bearer = extractBearerToken(req);
      const ctx = await authService.verifyAccessTokenAndLoadAccount(bearer);
      const result = await mecaService.purchaseMecaItem(
        ctx.account.accountId,
        req.body
      );
      res.json(result);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.put('/api/account/meca/presets', async (req: Request, res: Response) => {
    setNoStore(res);
    try {
      const bearer = extractBearerToken(req);
      const ctx = await authService.verifyAccessTokenAndLoadAccount(bearer);
      const result = await mecaService.saveMecaPreset(
        ctx.account.accountId,
        req.body
      );
      res.json(result);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.delete(
    '/api/account/meca/presets/:presetId',
    async (req: Request, res: Response) => {
      setNoStore(res);
      try {
        const bearer = extractBearerToken(req);
        const ctx = await authService.verifyAccessTokenAndLoadAccount(bearer);
        const result = await mecaService.deleteMecaPreset(
          ctx.account.accountId,
          req.params.presetId
        );
        res.json(result);
      } catch (err) {
        handleRouteError(res, err);
      }
    }
  );

  app.post('/api/account/meca/equip', async (req: Request, res: Response) => {
    setNoStore(res);
    try {
      const bearer = extractBearerToken(req);
      const ctx = await authService.verifyAccessTokenAndLoadAccount(bearer);
      const result = await mecaService.equipMecaPreset(
        ctx.account.accountId,
        req.body
      );
      res.json(result);
    } catch (err) {
      handleRouteError(res, err);
    }
  });
}
