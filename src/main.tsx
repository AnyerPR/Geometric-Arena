import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {AppErrorBoundary} from './components/AppErrorBoundary.tsx';
import {preloadSciFiButtonSprites} from './game/config/UiAssetsConfig';
import './index.css';

preloadSciFiButtonSprites();

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>
);
