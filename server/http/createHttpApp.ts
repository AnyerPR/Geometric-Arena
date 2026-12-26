import cors from 'cors';
import express, { type Express, type Request, type Response } from 'express';
import { matchMaker } from 'colyseus';
import {
  ARENA_ROOM_NAME,
  isValidRoomCode,
  normalizeRoomCode,
  type OnlineErrorCode,
  type RoomResolveResponse,
} from '../../shared/protocol/GameProtocol';
import { type ServerConfigSpec } from '../config/ServerConfig';
import { getSharedAccountAuthService } from '../auth/AccountAuthService';
import { type ArenaRoomMetadata } from '../rooms/ArenaRoom';
import { RoomCodeRegistry } from '../rooms/RoomCodeRegistry';
import { SlidingWindowRateLimiter } from '../validation/MessageValidator';
import { registerAccountRoutes } from './AccountRoutes';

function sendApiError(
  res: Response,
  status: number,
  code: OnlineErrorCode,
  message: string
): void {
  res.status(status).json({ code, message });
}

function isOriginAllowed(
  origin: string | undefined,
  config: ServerConfigSpec
): boolean {
  // Peticiones same-origin o sin cabecera Origin (ej. curl, health checks, Node tests)
  if (!origin) {
    return true;
  }

  const normalizedOrigin = origin.trim().replace(/\/+$/, '');

  if (
    config.allowedOrigins.includes('*') ||
    config.allowedOrigins.includes(normalizedOrigin)
  ) {
    return true;
  }

  try {
    const parsed = new URL(normalizedOrigin);
    if (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '[::1]' ||
      parsed.hostname === 'anyerpr.github.io' ||
      parsed.hostname.endsWith('.github.io') ||
      parsed.hostname.endsWith('.onrender.com') ||
      parsed.hostname.endsWith('.run.app')
    ) {
      return true;
    }
  } catch {
    return false;
  }

  if (config.allowedOrigins.length === 0 && !config.isProduction) {
    return true;
  }

  return false;
}

/**
 * Crea la aplicación Express que expone las rutas HTTP de salud, cuentas propias (Etapa 6)
 * y resolución de códigos de sala privada (sin importar Phaser ni código del navegador).
 */
export function createHttpApp(config: ServerConfigSpec): Express {
  const app = express();
  const resolveRateLimiter = new SlidingWindowRateLimiter(30, 10_000);
  const authService = getSharedAccountAuthService();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '32kb' }));
  app.use(
    cors({
      origin: (origin, callback) => {
        if (isOriginAllowed(origin, config)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: [
        'Content-Type',
        'Accept',
        'Authorization',
        'Cache-Control',
        'Pragma',
      ],
    })
  );

  app.get('/api/health', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.json({
      ok: true,
      service: 'hex-arena-colyseus',
      phase: 6,
      activeRooms: RoomCodeRegistry.getActiveRoomCount(),
      maxPlayers: config.maxPlayersPerRoom,
      accountStorageMode: authService.storageMode,
      firestoreConfigured: authService.store.firestoreConfigured,
    });
  });

  registerAccountRoutes(app, authService);

  app.get('/api/rooms/resolve/:code', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');

    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (!resolveRateLimiter.allow(clientIp)) {
      sendApiError(
        res,
        429,
        'RATE_LIMITED',
        'Demasiados intentos de búsqueda. Espera unos segundos y vuelve a intentarlo.'
      );
      return;
    }

    const rawCode =
      typeof req.params.code === 'string' ? req.params.code : '';
    const normalizedCode = normalizeRoomCode(rawCode);

    if (!isValidRoomCode(normalizedCode)) {
      sendApiError(
        res,
        400,
        'INVALID_CODE',
        'Código inválido. Debe contener 6 caracteres alfanuméricos válidos.'
      );
      return;
    }

    let roomId = RoomCodeRegistry.resolveRoomId(normalizedCode);

    try {
      // Si el registro en memoria no tenía el código, consultar directamente las salas activas de Colyseus matchMaker
      if (!roomId) {
        const activeRooms = await matchMaker.query({ name: ARENA_ROOM_NAME });
        const matched = activeRooms.find((listing) => {
          const meta = (listing.metadata ?? {}) as Partial<ArenaRoomMetadata>;
          return (
            typeof meta.roomCode === 'string' &&
            normalizeRoomCode(meta.roomCode) === normalizedCode
          );
        });
        if (matched?.roomId) {
          roomId = matched.roomId;
          RoomCodeRegistry.registerCodeForRoom(roomId, normalizedCode);
        }
      }

      if (!roomId) {
        sendApiError(
          res,
          404,
          'ROOM_NOT_FOUND',
          `No se encontró ninguna sala activa con el código ${normalizedCode}.`
        );
        return;
      }

      const roomCache = await matchMaker.getRoomById(roomId);
      if (!roomCache) {
        RoomCodeRegistry.releaseRoom(roomId);
        sendApiError(
          res,
          404,
          'ROOM_NOT_FOUND',
          'La sala ya no está disponible.'
        );
        return;
      }

      const metadata = (roomCache.metadata ?? {}) as Partial<ArenaRoomMetadata>;
      const phase = metadata.phase === 'IN_GAME' ? 'IN_GAME' : 'WAITING';
      const maxPlayers =
        typeof metadata.maxPlayers === 'number'
          ? metadata.maxPlayers
          : roomCache.maxClients || config.maxPlayersPerRoom;
      const playerCount =
        typeof metadata.playerCount === 'number'
          ? metadata.playerCount
          : roomCache.clients;

      if (
        playerCount >= maxPlayers ||
        roomCache.clients >= maxPlayers ||
        roomCache.locked
      ) {
        sendApiError(
          res,
          409,
          'ROOM_FULL',
          `La sala está llena (${maxPlayers}/${maxPlayers} jugadores).`
        );
        return;
      }

      const payload: RoomResolveResponse = {
        roomId: roomCache.roomId,
        roomCode: normalizedCode,
        phase,
        playerCount,
        maxPlayers,
      };
      res.json(payload);
    } catch {
      sendApiError(
        res,
        503,
        'SERVER_UNAVAILABLE',
        'No se pudo consultar el estado de la sala en este momento.'
      );
    }
  });

  return app;
}
