import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  getSciFiButtonCssVars,
  GREEN_PACK_CHROME_ASSETS,
  resolvePublicAssetUrl,
  UI_CHROME_ASSETS,
} from '../src/game/config/UiAssetsConfig';

function extractMecaMarketUiAssetPaths(rootDir: string): string[] {
  const filePath = path.join(rootDir, 'src', 'components', 'MecaMarketUiAssets.tsx');
  const src = fs.readFileSync(filePath, 'utf8');
  const rawMatches = [...src.matchAll(/['"]([^'"]*assets\/aistudio\/[^'"]+\.png)['"]/g)].map(
    (m) => m[1]
  );
  assert.ok(rawMatches.length >= 20, 'Se esperaban al menos 20 assets del Mercado MECA');
  for (const rel of rawMatches) {
    assert.ok(
      !rel.startsWith('/'),
      `Ruta absoluta con "/" prohibida en MecaMarketUiAssets.tsx (rompe GitHub Pages): ${rel}`
    );
  }
  return Array.from(new Set(rawMatches));
}

const MIME_MAP: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};

function startStaticProdServer(
  distDir: string,
  mountPrefix: string
): Promise<{ server: http.Server; port: number }> {
  return new Promise((resolve) => {
    const normalizedPrefix = mountPrefix.replace(/\/+$/, '');
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || '/').split('?')[0];
      if (normalizedPrefix && !reqPath.startsWith(normalizedPrefix)) {
        res.statusCode = 404;
        res.end('Not found (outside mount prefix)');
        return;
      }

      const relPath = normalizedPrefix
        ? reqPath.slice(normalizedPrefix.length) || '/'
        : reqPath;
      const safeRel = relPath === '/' ? '/index.html' : relPath;
      const filePath = path.join(distDir, safeRel);

      if (!filePath.startsWith(distDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.statusCode = 404;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end(`404 Not Found: ${reqPath}`);
        return;
      }

      const ext = path.extname(filePath).toLowerCase();
      res.statusCode = 200;
      res.setHeader('Content-Type', MIME_MAP[ext] ?? 'application/octet-stream');
      fs.createReadStream(filePath).pipe(res);
    });

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ server, port });
    });
  });
}

function readPngDimensions(buf: Buffer): { width: number; height: number } {
  assert.equal(buf[0], 0x89, 'Invalid PNG signature byte 0');
  assert.equal(buf[1], 0x50, 'Invalid PNG signature byte 1');
  assert.equal(buf[2], 0x4e, 'Invalid PNG signature byte 2');
  assert.equal(buf[3], 0x47, 'Invalid PNG signature byte 3');
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

function extractCssUrl(varValue: string): string {
  const m = varValue.match(/^url\("(.+)"\)$/);
  assert.ok(m, `Expected url("...") format, got: ${varValue}`);
  return m[1];
}

async function run(): Promise<void> {
  const rootDir = process.cwd();
  const distDir = path.join(rootDir, 'dist');
  const publicDir = path.join(rootDir, 'public');

  console.log('====================================================================');
  console.log(' VERIFICACIÓN REAL DE ASSETS Y CSS DE BOTONES EN PRODUCCIÓN');
  console.log('====================================================================');

  // 1. Verificar archivos físicos en public/ y dist/
  assert.ok(fs.existsSync(distDir), 'dist/ no existe — ejecuta npm run build primero');
  const buttonAssets = [
    UI_CHROME_ASSETS.BUTTON_NORMAL,
    UI_CHROME_ASSETS.BUTTON_HOVER,
    UI_CHROME_ASSETS.BUTTON_ACTIVE,
    UI_CHROME_ASSETS.BUTTON_DISABLE,
  ];
  const allChromeAssets = [
    ...Object.values(UI_CHROME_ASSETS),
    ...Object.values(GREEN_PACK_CHROME_ASSETS),
  ];

  for (const rel of allChromeAssets) {
    const pubPath = path.join(publicDir, rel);
    const dstPath = path.join(distDir, rel);
    assert.ok(fs.existsSync(pubPath), `Falta en public/: ${rel}`);
    assert.ok(fs.existsSync(dstPath), `Falta en dist/: ${rel}`);
  }
  console.log(`[1/5] OK -> ${allChromeAssets.length} assets gráficos verificados en public/ y dist/`);

  // 2. Verificar dist/index.html y reglas CSS compiladas
  const indexHtml = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
  const cssMatch = indexHtml.match(/href="(\.\/assets\/[^"]+\.css)"/);
  const jsMatch = indexHtml.match(/src="(\.\/assets\/[^"]+\.js)"/);
  assert.ok(cssMatch, 'No se encontró hoja CSS compilada en dist/index.html');
  assert.ok(jsMatch, 'No se encontró bundle JS compilado en dist/index.html');

  const cssRel = cssMatch[1];
  const jsRel = jsMatch[1];
  const cssContent = fs.readFileSync(path.join(distDir, cssRel), 'utf8');

  const jsContent = fs.readFileSync(path.join(distDir, jsRel), 'utf8');

  assert.ok(cssContent.includes('.scifi-btn'), 'Falta .scifi-btn en CSS de producción');
  assert.match(cssContent, /border-image-source:\s*var\(--scifi-btn-normal\)/, 'Falta --scifi-btn-normal');
  assert.match(cssContent, /border-image-source:\s*var\(--scifi-btn-hover\)/, 'Falta --scifi-btn-hover');
  assert.match(cssContent, /border-image-source:\s*var\(--scifi-btn-active\)/, 'Falta --scifi-btn-active');
  assert.match(cssContent, /border-image-source:\s*var\(--scifi-btn-disable\)/, 'Falta --scifi-btn-disable');
  assert.match(cssContent, /border-image-slice:\s*14 18 fill/, 'Falta border-image-slice 9-slice');
  assert.match(cssContent, /border-image-width:\s*12px 16px/, 'Falta border-image-width');
  assert.match(cssContent, /border-image-repeat:\s*stretch/, 'Falta border-image-repeat');
  assert.ok(cssContent.includes('.active\\:scale-\\[0\\.98\\]:active'), 'Falta animación active:scale-[0.98]');
  assert.ok(cssContent.includes('.transition-transform'), 'Falta .transition-transform');
  assert.ok(
    !/["']--scifi-btn-normal["']\s*:\s*["'`]url\(["']assets\/aistudio\//.test(jsContent),
    'El bundle JS todavía contiene rutas relativas crudas en --scifi-btn-normal'
  );
  console.log(`[2/5] OK -> CSS minificado de producción (${cssRel}) conserva todas las reglas .scifi-btn, hover, active, disabled y animación scale-[0.98].`);

  // 3. Probar servidor HTTP real en modo RAÍZ (Cloud Run / AI Studio Published)
  const rootSrv = await startStaticProdServer(distDir, '');
  // 4. Probar servidor HTTP real en modo SUBRUTA GITHUB PAGES (/geometric-arena/)
  const ghSrv = await startStaticProdServer(distDir, '/geometric-arena');

  try {
    const scenarios = [
      {
        name: 'PRODUCCIÓN RAÍZ (Published App)',
        baseUrl: `http://127.0.0.1:${rootSrv.port}/`,
        pageUrl: `http://127.0.0.1:${rootSrv.port}/`,
      },
      {
        name: 'GITHUB PAGES SUBRUTA (/geometric-arena/)',
        baseUrl: `http://127.0.0.1:${ghSrv.port}/geometric-arena/`,
        pageUrl: `http://127.0.0.1:${ghSrv.port}/geometric-arena/`,
      },
      {
        name: 'GITHUB PAGES RUTA SPA ANIDADA (/geometric-arena/pvp/room)',
        baseUrl: `http://127.0.0.1:${ghSrv.port}/geometric-arena/`,
        pageUrl: `http://127.0.0.1:${ghSrv.port}/geometric-arena/pvp/room`,
      },
    ];

    let step = 3;
    for (const sc of scenarios) {
      const cssAbsUrl = new URL(cssRel, sc.baseUrl).href;
      const jsAbsUrl = new URL(jsRel, sc.baseUrl).href;

      // Verificar carga HTTP del CSS y JS
      const cssResp = await fetch(cssAbsUrl);
      assert.equal(cssResp.status, 200, `CSS falló en ${sc.name}: ${cssAbsUrl}`);
      assert.ok((cssResp.headers.get('content-type') || '').includes('text/css'));

      const jsResp = await fetch(jsAbsUrl);
      assert.equal(jsResp.status, 200, `JS falló en ${sc.name}: ${jsAbsUrl}`);

      // Reproducir el bug ANTERIOR: cómo CSS resolvía una ruta relativa dentro de ./assets/index-*.css
      const brokenOldUrl = new URL(UI_CHROME_ASSETS.BUTTON_NORMAL, cssAbsUrl).href;
      const brokenResp = await fetch(brokenOldUrl);
      assert.equal(
        brokenResp.status,
        404,
        `Se esperaba 404 en la ruta rota anterior (${brokenOldUrl})`
      );

      // Verificar la solución NUEVA: getSciFiButtonCssVars() produce URLs absolutas válidas
      const resolvedVars = getSciFiButtonCssVars({
        isProd: true,
        moduleUrl: jsAbsUrl,
        baseUri: sc.pageUrl,
      });

      const resolvedEntries = Object.entries(resolvedVars);
      for (const [varName, cssValue] of resolvedEntries) {
        const assetUrl = extractCssUrl(cssValue);
        // Al ser URL absoluta, incluso si CSS la evalúa desde cssAbsUrl, NO cambia ni duplica assets/assets/
        const browserEffectiveUrl = new URL(assetUrl, cssAbsUrl).href;
        assert.equal(browserEffectiveUrl, assetUrl, 'URL no debe re-anclarse a assets/');
        assert.ok(
          !browserEffectiveUrl.includes('/assets/assets/'),
          `Ruta duplicada detectada: ${browserEffectiveUrl}`
        );

        const imgResp = await fetch(browserEffectiveUrl);
        assert.equal(
          imgResp.status,
          200,
          `Error HTTP ${imgResp.status} cargando ${varName} en ${sc.name}: ${browserEffectiveUrl}`
        );
        assert.equal(
          imgResp.headers.get('content-type'),
          'image/png',
          `MIME incorrecto para ${browserEffectiveUrl}`
        );
        const buf = Buffer.from(await imgResp.arrayBuffer());
        const dims = readPngDimensions(buf);
        assert.equal(dims.width, 114, `Ancho esperado 114px para ${varName}`);
        assert.equal(dims.height, 38, `Alto esperado 38px para ${varName}`);
      }

      // Verificar también otros assets chrome (Card_X3, Switch, Bar) y TODOS los assets del Mercado MECA
      const mecaMarketPaths = extractMecaMarketUiAssetPaths(rootDir);
      for (const extraRel of [
        UI_CHROME_ASSETS.CARD_PANEL,
        GREEN_PACK_CHROME_ASSETS.SWITCH_TRACK_ROUND,
        GREEN_PACK_CHROME_ASSETS.BAR_FILL_GREEN,
        ...mecaMarketPaths,
      ]) {
        assert.ok(
          !extraRel.startsWith('/'),
          `Asset path no debe iniciar con "/": ${extraRel}`
        );
        const resolved = resolvePublicAssetUrl(extraRel, {
          isProd: true,
          moduleUrl: jsAbsUrl,
          baseUri: sc.pageUrl,
        });
        const resp = await fetch(resolved);
        assert.equal(resp.status, 200, `Asset UI falló: ${resolved}`);
        assert.equal(resp.headers.get('content-type'), 'image/png');
      }

      console.log(
        `[${step}/5] OK -> ${sc.name}:`
      );
      console.log(`      Ruta antigua rota : ${brokenOldUrl} -> HTTP ${brokenResp.status}`);
      console.log(
        `      Ruta nueva válida : ${extractCssUrl(resolvedVars['--scifi-btn-normal'])} -> HTTP 200 (image/png 114x38) x 4 estados + ${mecaMarketPaths.length} assets Mercado MECA OK`
      );
      step++;
    }

    // Verificar además modo Vite Dev (AI Studio preview)
    const devNormal = resolvePublicAssetUrl(UI_CHROME_ASSETS.BUTTON_NORMAL, {
      isProd: false,
      moduleUrl: 'https://ais-dev-preview.run.app/src/game/config/UiAssetsConfig.ts',
      baseUri: 'https://ais-dev-preview.run.app/',
    });
    assert.equal(
      devNormal,
      'https://ais-dev-preview.run.app/assets/aistudio/Button_Normal_5a348b7d.png'
    );
    console.log(
      `[DEV] OK -> Vista previa Vite Dev resuelve a: ${devNormal}`
    );

    // Verificar que los 4 nombres de archivo siguen intactos en public/
    for (const rel of buttonAssets) {
      const dims = readPngDimensions(fs.readFileSync(path.join(distDir, rel)));
      assert.ok(dims.width > 0 && dims.height > 0);
    }
  } finally {
    rootSrv.server.close();
    ghSrv.server.close();
  }

  console.log('====================================================================');
  console.log(' VERIFICACIÓN DE PRODUCCIÓN SUPERADA AL 100% (RAÍZ + GITHUB PAGES)');
  console.log('====================================================================');
}

run().catch((err) => {
  console.error('ERROR EN VERIFICACIÓN DE PRODUCCIÓN:', err);
  process.exit(1);
});
