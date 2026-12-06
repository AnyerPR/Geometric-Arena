import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { loadServerConfig } from './server/config/ServerConfig';
import { createColyseusServer } from './server/colyseus/createColyseusServer';
import { createHttpApp } from './server/http/createHttpApp';

async function bootstrapServer(): Promise<void> {
  const config = loadServerConfig();
  const app = createHttpApp(config);

  if (!config.standaloneServer) {
    if (!config.isProduction) {
      // En desarrollo unificado, Vite sirve el frontend sobre el mismo puerto 3000
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
        },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } else {
      const distDir = path.resolve(process.cwd(), 'dist');
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(distDir)) {
        app.use(express.static(distDir));
        app.get('*', (req, res, next) => {
          if (
            req.path.startsWith('/api/') ||
            req.path.startsWith('/matchmake')
          ) {
            next();
            return;
          }
          if (fs.existsSync(indexHtml)) {
            res.sendFile(indexHtml);
            return;
          }
          next();
        });
      }
    }
  }

  const httpServer = http.createServer(app);
  const { gameServer } = createColyseusServer({
    httpServer,
    gracefullyShutdown: true,
    greet: false,
  });

  await gameServer.listen(config.port, config.host);

  const modeLabel = config.standaloneServer
    ? 'Colyseus Standalone'
    : config.isProduction
      ? 'Producción (Colyseus + Frontend estático)'
      : 'Desarrollo Unificado (Colyseus + Vite)';

  console.log(
    `[HexArena Server] ${modeLabel} escuchando en http://${config.host}:${config.port}`
  );
}

bootstrapServer().catch((err) => {
  console.error('[HexArena Server] Error fatal al iniciar el servidor:', err);
  process.exit(1);
});
