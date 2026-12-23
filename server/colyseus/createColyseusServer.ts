import type http from 'node:http';
import { Server } from 'colyseus';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { ARENA_ROOM_NAME } from '../../shared/protocol/GameProtocol';
import { PVP_ROOM_NAME } from '../../shared/config/PvpConfig';
import { MEDIEVAL_ROOM_NAME } from '../../shared/config/MedievalArenaConfig';
import { ArenaRoom } from '../rooms/ArenaRoom';
import { PvpArenaRoom } from '../rooms/PvpArenaRoom';
import { MedievalArenaRoom } from '../rooms/MedievalArenaRoom';

export interface CreateColyseusServerOptions {
  readonly httpServer: http.Server;
  readonly gracefullyShutdown?: boolean;
  readonly greet?: boolean;
  readonly upgradeFilter?: (req: http.IncomingMessage) => boolean;
}

export interface ColyseusServerBundle {
  readonly gameServer: Server;
  readonly transport: WebSocketTransport;
}

/**
 * Inicializa el servidor Colyseus con transporte WebSocket compartido sobre el
 * servidor HTTP y registra la sala cooperativa privada `arena_coop`,
 * la sala competitiva 1 vs 1 `pvp_1v1` y la sala `medieval_arena_pvp`.
 */
export function createColyseusServer(
  options: CreateColyseusServerOptions
): ColyseusServerBundle {
  // Desactivar el algoritmo de Nagle (TCP_NODELAY) para eliminar retrasos de 40-200 ms
  // al enviar paquetes pequeños de estado/entrada en tiempo real.
  options.httpServer.on('connection', (socket) => {
    socket.setNoDelay(true);
  });

  // Desactivar perMessageDeflate evita compresión zlib por paquete (CPU y jitter en Render)
  let transport: WebSocketTransport;
  if (options.upgradeFilter) {
    transport = new WebSocketTransport({
      noServer: true,
      perMessageDeflate: false,
    });
    transport.attachToServer(options.httpServer, {
      filter: options.upgradeFilter,
    });
  } else {
    transport = new WebSocketTransport({
      server: options.httpServer,
      perMessageDeflate: false,
    });
  }

  const gameServer = new Server({
    transport,
    gracefullyShutdown: options.gracefullyShutdown ?? true,
    greet: options.greet ?? false,
  });

  gameServer.define(ARENA_ROOM_NAME, ArenaRoom);
  gameServer.define(PVP_ROOM_NAME, PvpArenaRoom);
  gameServer.define(MEDIEVAL_ROOM_NAME, MedievalArenaRoom);

  return {
    gameServer,
    transport,
  };
}
