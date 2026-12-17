import type http from 'node:http';
import { Server } from 'colyseus';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { ARENA_ROOM_NAME } from '../../shared/protocol/GameProtocol';
import { PVP_ROOM_NAME } from '../../shared/config/PvpConfig';
import { ArenaRoom } from '../rooms/ArenaRoom';
import { PvpArenaRoom } from '../rooms/PvpArenaRoom';

export interface CreateColyseusServerOptions {
  readonly httpServer: http.Server;
  readonly gracefullyShutdown?: boolean;
  readonly greet?: boolean;
}

export interface ColyseusServerBundle {
  readonly gameServer: Server;
  readonly transport: WebSocketTransport;
}

/**
 * Inicializa el servidor Colyseus con transporte WebSocket compartido sobre el
 * servidor HTTP y registra la sala cooperativa privada `arena_coop`
 * y la sala competitiva 1 vs 1 `pvp_1v1`.
 */
export function createColyseusServer(
  options: CreateColyseusServerOptions
): ColyseusServerBundle {
  const transport = new WebSocketTransport({
    server: options.httpServer,
  });

  const gameServer = new Server({
    transport,
    gracefullyShutdown: options.gracefullyShutdown ?? true,
    greet: options.greet ?? false,
  });

  gameServer.define(ARENA_ROOM_NAME, ArenaRoom);
  gameServer.define(PVP_ROOM_NAME, PvpArenaRoom);

  return {
    gameServer,
    transport,
  };
}
