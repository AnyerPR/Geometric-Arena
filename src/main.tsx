import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import {AppErrorBoundary} from './components/AppErrorBoundary.tsx';
import {preloadSciFiButtonSprites} from './game/config/UiAssetsConfig';
import './index.css';

if (typeof window !== 'undefined') {
  registerSW({immediate: true});
}

preloadSciFiButtonSprites();

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>
);
