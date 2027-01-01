import Phaser from 'phaser';
import { ARENA_CONFIG } from './ArenaConfig';

type BrowserWindowWithWebkitAudio = Window & {
  webkitAudioContext?: typeof AudioContext;
};

let sharedAudioContext: AudioContext | null = null;

function guardAudioContextLifecycle(context: AudioContext): AudioContext {
  const nativeSuspend = context.suspend.bind(context);
  const nativeResume = context.resume.bind(context);

  try {
    context.suspend = () => {
      if (context.state === 'closed' || context.state === 'suspended') {
        return Promise.resolve();
      }
      try {
        return nativeSuspend().catch(() => {
          // Ignorar errores transitorios si el navegador cerró o suspendió el contexto
        });
      } catch {
        return Promise.resolve();
      }
    };

    context.resume = () => {
      if (context.state === 'closed' || context.state === 'running') {
        return Promise.resolve();
      }
      try {
        return nativeResume().catch(() => {
          // Ignorar rechazo por política de autoplay o cierre externo del contexto
        });
      } catch {
        return Promise.resolve();
      }
    };
  } catch {
    // Si el entorno no permite sobreescribir métodos de instancia, el contexto compartido ya evita close()
  }

  return context;
}

/**
 * Reutiliza un único AudioContext entre montajes/desmontajes de Phaser.Game en esta SPA.
 * Evita que Phaser cierre el AudioContext en game.destroy(true) mientras existen
 * decodificaciones o timers internos (onGameVisible/onBlur/onFocus) pendientes.
 */
export function getOrCreateSharedAudioContext(): AudioContext | undefined {
  if (typeof window === 'undefined') {
    return undefined;
  }

  if (sharedAudioContext && sharedAudioContext.state !== 'closed') {
    return sharedAudioContext;
  }

  const AudioContextCtor =
    window.AudioContext ??
    (window as BrowserWindowWithWebkitAudio).webkitAudioContext;

  if (!AudioContextCtor) {
    return undefined;
  }

  try {
    sharedAudioContext = guardAudioContextLifecycle(new AudioContextCtor());
    return sharedAudioContext;
  } catch {
    sharedAudioContext = null;
    return undefined;
  }
}

function isMobileWebGlProfile(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const coarse = window.matchMedia?.('(pointer: coarse)')?.matches ?? false;
    const fine = window.matchMedia?.('(pointer: fine)')?.matches ?? false;
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    const mobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
    return mobileUa || (coarse && !fine);
  } catch {
    return false;
  }
}

export function createPhaserGameConfig(
  parentContainer: HTMLElement,
  scenes: Phaser.Types.Scenes.SceneType[]
): Phaser.Types.Core.GameConfig {
  const audioContext = getOrCreateSharedAudioContext();
  const isMobile = isMobileWebGlProfile();

  return {
    type: Phaser.AUTO,
    parent: parentContainer,
    backgroundColor: ARENA_CONFIG.backgroundHex,
    audio: audioContext ? { context: audioContext } : undefined,
    scale: {
      mode: Phaser.Scale.RESIZE,
      autoCenter: Phaser.Scale.CENTER_BOTH,
      width: '100%',
      height: '100%',
    },
    physics: {
      default: 'arcade',
      arcade: {
        gravity: { x: 0, y: 0 },
        debug: false,
      },
    },
    render: {
      antialias: !isMobile,
      pixelArt: false,
      roundPixels: isMobile,
      powerPreference: 'high-performance',
      failIfMajorPerformanceCaveat: false,
    },
    disableContextMenu: true,
    scene: scenes,
  };
}

