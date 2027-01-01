import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import {AppErrorBoundary} from './components/AppErrorBoundary.tsx';
import {preloadSciFiButtonSprites} from './game/config/UiAssetsConfig';
import './index.css';

interface GaBootHook {
  setPhase?: (phase: string) => void;
  markReactMounted?: () => void;
  reportError?: (stage: string, err: unknown) => void;
}

const gaBoot: GaBootHook | undefined =
  typeof window !== 'undefined'
    ? (window as unknown as {__gaBoot?: GaBootHook}).__gaBoot
    : undefined;

gaBoot?.setPhase?.('Inicializando interfaz de Geometric Arena');

if (typeof window !== 'undefined') {
  if (import.meta.env.DEV) {
    // En desarrollo / vista previa, limpiar cualquier Service Worker residual de builds previos
    // que pueda servir index.html o bundles antiguos desde caché.
    try {
      if ('serviceWorker' in navigator && navigator.serviceWorker) {
        void navigator.serviceWorker
          .getRegistrations()
          .then((registrations) => {
            if (registrations.length === 0) return;
            console.info(
              `[GeometricArena Boot] Limpiando ${registrations.length} Service Worker(s) residual(es) en modo desarrollo.`
            );
            return Promise.all(registrations.map((reg) => reg.unregister()));
          })
          .catch((err) => {
            console.warn('[GeometricArena Boot] No se pudo inspeccionar Service Workers en dev:', err);
          });
      }
    } catch (err) {
      console.warn('[GeometricArena Boot] Acceso a Service Worker restringido en este entorno:', err);
    }
  } else {
    try {
      registerSW({immediate: true});
    } catch (err) {
      console.warn('[GeometricArena Boot] Registro PWA omitido en entorno restringido:', err);
    }
  }
}

try {
  preloadSciFiButtonSprites();
} catch (err) {
  console.warn('[GeometricArena Boot] Precarga opcional de sprites omitida:', err);
}

const rootElement = document.getElementById('root');
if (!rootElement) {
  const err = new Error('No se encontró el contenedor #root en index.html.');
  console.error('[GeometricArena Boot]', err);
  gaBoot?.reportError?.('missing-root', err);
} else {
  try {
    createRoot(rootElement).render(
      <AppErrorBoundary>
        <App />
      </AppErrorBoundary>
    );
    gaBoot?.markReactMounted?.();
  } catch (err) {
    console.error('[GeometricArena Boot] Error al montar React:', err);
    gaBoot?.reportError?.('react-mount', err);
  }
}
