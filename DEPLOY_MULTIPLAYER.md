# Guía de Despliegue — Multijugador Online (Fase 1 · Colyseus)

## 1. Arquitectura de Despliegue

El juego soporta dos despliegues complementarios sin afectar el modo individual **Offline**:

1. **Frontend estático (GitHub Pages)**: sirve los archivos compilados en `dist/` (`npm run build`). El modo **Offline** funciona siempre de forma local en el navegador sin necesidad de servidor.
2. **Servidor Colyseus (Node.js + WebSockets)**: se despliega de forma independiente en un proveedor compatible con WebSockets persistentes (Render, Railway, Fly.io, Google Cloud Run o VPS). GitHub Pages **no ejecuta Node.js ni WebSockets**, por lo que el servidor debe hospedarse aparte.

---

## 2. Ejecución Local

### Opción A — Desarrollo Unificado (Recomendada)
Ejecuta Express + Colyseus + Vite en el mismo puerto (`3000`):

```bash
npm install
npm run dev
```

Abre `http://localhost:3000` en 2 o 3 pestañas del navegador (o en móvil dentro de la misma red local) para probar crear sala, unirse por código, iniciar partida y moverse en tiempo real.

### Opción B — Cliente y Servidor Separados
Terminal 1 (Servidor Colyseus standalone en puerto `3000`):
```bash
npm run dev:server
```

Terminal 2 (Cliente Vite en puerto `5173` apuntando al servidor):
```bash
VITE_COLYSEUS_URL=http://localhost:3000 npm run dev:client
```

---

## 3. Variables de Entorno

Consulta `.env.example`:

| Variable | Dónde se usa | Descripción |
| :--- | :--- | :--- |
| `PORT` | Servidor | Puerto HTTP/WebSocket del servidor (por defecto `3000`; Render/Railway/Cloud Run lo inyectan automáticamente). |
| `STANDALONE_SERVER` | Servidor | Usa `true` cuando despliegues solo el backend Colyseus (sin servir `dist/` ni Vite). |
| `ALLOWED_ORIGINS` | Servidor | Lista separada por comas de orígenes permitidos por CORS (ej. `https://tu-usuario.github.io`). |
| `VITE_COLYSEUS_URL` | Cliente (build) | URL pública HTTPS o WSS del servidor Colyseus (ej. `https://hex-arena-server.onrender.com`). Si queda vacía en desarrollo unificado, el cliente usa `window.location.origin`. |

> **Importante**: Nunca pongas secretos en variables `VITE_*`, ya que Vite las incrusta en el bundle del navegador. `VITE_COLYSEUS_URL` es únicamente una URL pública de conexión.

---

## 4. Despliegue del Servidor Colyseus (Render / Railway / Fly.io)

1. Conecta este repositorio en tu proveedor Node.js (Render Web Service, Railway o Fly.io).
2. Configura:
   - **Build Command**: `npm install`
   - **Start Command**: `STANDALONE_SERVER=true NODE_ENV=production npm start`
   - **Health Check Path**: `/api/health`
3. Añade las variables de entorno en el panel del servidor:
   - `STANDALONE_SERVER=true`
   - `NODE_ENV=production`
   - `ALLOWED_ORIGINS=https://TU-USUARIO.github.io`
4. Una vez desplegado, copia la URL HTTPS pública del servicio (por ejemplo `https://hex-arena-colyseus.onrender.com`).

---

## 5. Conectar GitHub Pages al Servidor Colyseus

1. En el repositorio de GitHub, ve a **Settings → Secrets and variables → Actions → Variables**.
2. Crea la variable `VITE_COLYSEUS_URL` con la URL HTTPS pública del servidor Colyseus (ej. `https://hex-arena-colyseus.onrender.com`).
3. En tu workflow de GitHub Actions que ejecuta `npm run build`, pasa la variable en el paso de compilación:
   ```yaml
   - name: Build
     env:
       VITE_COLYSEUS_URL: ${{ vars.VITE_COLYSEUS_URL }}
     run: npm run build
   ```
4. Al publicarse en GitHub Pages:
   - El modo **Offline** seguirá funcionando siempre, incluso si el servidor está dormido.
   - El botón **Online Coop** se conectará directamente por HTTPS/WSS a tu servidor Colyseus.
