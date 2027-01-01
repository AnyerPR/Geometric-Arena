import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { loadServerConfig } from './server/config/ServerConfig';
import { verifyProductionStartupRequirements } from './server/config/ProductionStartupGuard';
import { createColyseusServer } from './server/colyseus/createColyseusServer';
import { createHttpApp } from './server/http/createHttpApp';
import { sanitizeErrorForLog } from './server/persistence/FirebaseAdminStore';

async function bootstrapServer(): Promise<void> {
  const config = loadServerConfig();

  // Validación estricta de producción ANTES de aceptar conexiones HTTP o Colyseus
  await verifyProductionStartupRequirements({ config });

  const app = createHttpApp(config);
  const httpServer = http.createServer(app);
  let viteServer: { close: () => Promise<void> } | null = null;

  if (!config.standaloneServer) {
    if (!config.isProduction) {
      // En modo desarrollo, si el navegador conserva un Service Worker de un build previo,
      // servir un script auto-limpiador en /sw.js y /dev-sw.js en lugar de devolver index.html (text/html).
      const devSwCleanupScript = [
        "self.addEventListener('install', () => self.skipWaiting());",
        "self.addEventListener('activate', (event) => {",
        '  event.waitUntil((async () => {',
        "    try { const keys = await caches.keys(); await Promise.all(keys.map((k) => caches.delete(k))); } catch {}",
        '    try { await self.registration.unregister(); } catch {}',
        '  })());',
        '});',
      ].join('\n');
      app.get(['/sw.js', '/dev-sw.js'], (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.send(devSwCleanupScript);
      });

      // En desarrollo unificado, Vite sirve el frontend y su WebSocket sobre el mismo puerto 3000
      // sin abrir un puerto 24678 aislado ni colisionar con los upgrades WebSocket de Colyseus.
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          allowedHosts: true,
          ws: {
            server: httpServer,
            path: '/__vite_ws',
          },
        },
        appType: 'spa',
      });
      viteServer = vite;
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

  const { gameServer } = createColyseusServer({
    httpServer,
    gracefullyShutdown: true,
    greet: false,
    upgradeFilter: viteServer
      ? (req) => {
          const protocol = req.headers['sec-websocket-protocol'];
          return protocol !== 'vite-hmr' && protocol !== 'vite-ping';
        }
      : undefined,
  });

  if (viteServer) {
    const activeViteServer = viteServer;
    gameServer.onShutdown(async () => {
      await activeViteServer.close();
      httpServer.close();
    });
  }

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
  console.error(
    '[HexArena Server] Error fatal al iniciar el servidor:',
    sanitizeErrorForLog(err)
  );
  process.exit(1);
});
