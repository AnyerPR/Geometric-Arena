import { UI_AUDIO_ASSETS } from '../config/TankAudioConfig';

export type UiSfxKind =
  | 'click'
  | 'hover'
  | 'popupOpen'
  | 'confirm'
  | 'discard'
  | 'notification'
  | 'levelUp'
  | 'success';

const SFX_SPEC_BY_KIND: Readonly<
  Record<UiSfxKind, { readonly url: string; readonly volume: number; readonly minIntervalMs: number }>
> = {
  click: {
    url: UI_AUDIO_ASSETS.DIGITAL_CLICK.url,
    volume: 0.34,
    minIntervalMs: 45,
  },
  hover: {
    url: UI_AUDIO_ASSETS.HOVER.url,
    volume: 0.28,
    minIntervalMs: 40,
  },
  popupOpen: {
    url: UI_AUDIO_ASSETS.POPUP_OPEN.url,
    volume: 0.44,
    minIntervalMs: 90,
  },
  confirm: {
    url: UI_AUDIO_ASSETS.CONFIRM.url,
    volume: 0.46,
    minIntervalMs: 75,
  },
  discard: {
    url: UI_AUDIO_ASSETS.DISCARD.url,
    volume: 0.44,
    minIntervalMs: 75,
  },
  notification: {
    url: UI_AUDIO_ASSETS.TEXT_NOTIFICATION.url,
    volume: 0.48,
    minIntervalMs: 140,
  },
  levelUp: {
    url: UI_AUDIO_ASSETS.LEVEL_UP_CHIME.url,
    volume: 0.56,
    minIntervalMs: 260,
  },
  success: {
    url: UI_AUDIO_ASSETS.SUCCESS_NOTIFICATION.url,
    volume: 0.52,
    minIntervalMs: 180,
  },
};

const MENU_MUSIC_TARGET_VOLUME = 0.28;
const MENU_MUSIC_FADE_MS = 450;
const SFX_POOL_SIZE = 3;

const DISCARD_KEYWORD_REGEX =
  /\b(cerrar|cancelar|volver|salir|descartar|eliminar|borrar|atrás|atras|rechazar|cerrar sesión|desconectar|close|cancel|back|exit|discard|delete|logout|leave)\b|^[✕×✖]$/i;

const CONFIRM_KEYWORD_REGEX =
  /\b(jugar|iniciar|comenzar|entrar|confirmar|aceptar|equipar|guardar|comprar|mejorar|crear|unirse|activar|evolucionar|reintentar|reclamar|aplicar|desbloquear|fabricar|reparar|continuar|play|start|confirm|equip|save|buy|upgrade|join|create|unlock|claim|retry)\b/i;

function resolveAssetUrl(relativePath: string): string {
  const cleaned = relativePath.replace(/^\/+/, '');
  const base =
    typeof import.meta !== 'undefined' &&
    typeof (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL === 'string'
      ? (import.meta as unknown as { env: { BASE_URL: string } }).env.BASE_URL
      : './';
  if (base === '/' || base === '') {
    return `/${cleaned}`;
  }
  return `${base.replace(/\/+$/, '')}/${cleaned}`;
}

/**
 * Controlador global de audio de interfaz y música del menú.
 * - Reproduce efectos de UI en cualquier pantalla React (Menú principal, Lobby, Hangar,
 *   Taller, Arsenal, Inventario, Misiones, Árbol de evolución, Pausa, Configuración y Cuenta)
 *   incluso cuando Phaser no está montado.
 * - Gestiona la música del menú en bucle con fade-in/fade-out y desbloqueo automático tras
 *   el primer gesto del usuario (cumpliendo políticas de autoplay de navegadores).
 * - Respeta el silencio global (`isAudioMuted`) y evita saturación con pools y throttling.
 */
class UiAudioController {
  private muted: boolean = false;
  private menuMusicDesired: boolean = false;
  private menuAudio: HTMLAudioElement | null = null;
  private menuFadeTimer: number | null = null;
  private readonly sfxPools = new Map<UiSfxKind, HTMLAudioElement[]>();
  private readonly sfxPoolCursor = new Map<UiSfxKind, number>();
  private readonly lastPlayedAtMs = new Map<UiSfxKind, number>();
  private globalListenersInstalled: boolean = false;

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.menuAudio) {
      this.menuAudio.muted = muted;
      if (muted) {
        this.clearFadeTimer();
        try {
          this.menuAudio.pause();
        } catch {
          // Ignorar
        }
      } else if (this.menuMusicDesired) {
        this.startMenuMusicPlayback();
      }
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMenuMusicActive(active: boolean): void {
    this.menuMusicDesired = active;
    if (typeof window === 'undefined' || typeof Audio === 'undefined') {
      return;
    }
    if (active) {
      if (!this.muted) {
        this.startMenuMusicPlayback();
      }
    } else {
      this.fadeOutAndPauseMenuMusic();
    }
  }

  public play(kind: UiSfxKind, volumeMultiplier: number = 1): void {
    if (this.muted || typeof window === 'undefined' || typeof Audio === 'undefined') {
      return;
    }
    const spec = SFX_SPEC_BY_KIND[kind];
    const now = performance.now();
    const last = this.lastPlayedAtMs.get(kind) ?? -Infinity;
    if (now - last < spec.minIntervalMs) {
      return;
    }
    this.lastPlayedAtMs.set(kind, now);

    const pool = this.getOrCreateSfxPool(kind, spec.url);
    const cursor = this.sfxPoolCursor.get(kind) ?? 0;
    const audio = pool[cursor % pool.length];
    this.sfxPoolCursor.set(kind, (cursor + 1) % pool.length);

    try {
      audio.pause();
      audio.currentTime = 0;
      audio.muted = this.muted;
      audio.volume = Math.max(0, Math.min(1, spec.volume * volumeMultiplier));
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          // Ignorar bloqueo por autoplay antes del primer gesto
        });
      }
    } catch {
      // Ignorar errores transitorios de reproducción
    }
  }

  public playClick(): void {
    this.play('click');
  }

  public playHover(): void {
    this.play('hover');
  }

  public playPopupOpen(): void {
    this.play('popupOpen');
  }

  public playConfirm(): void {
    this.play('confirm');
  }

  public playDiscard(): void {
    this.play('discard');
  }

  public playNotification(): void {
    this.play('notification');
  }

  public playLevelUp(): void {
    this.play('levelUp');
  }

  public playSuccess(): void {
    this.play('success');
  }

  /**
   * Instala una única vez:
   *  1. Desbloqueo automático de música del menú en el primer gesto del usuario.
   *  2. Delegación inteligente de clics en botones de la UI React para que toda la
   *     interfaz responda con sonido coherente (clic digital, confirmación o descarte)
   *     sin afectar clics de disparo en el canvas del juego.
   */
  public installGlobalInteractionListeners(): () => void {
    if (typeof document === 'undefined' || typeof window === 'undefined') {
      return () => {};
    }
    if (this.globalListenersInstalled) {
      return () => {};
    }
    this.globalListenersInstalled = true;

    const handleUserGestureUnlock = () => {
      if (this.menuMusicDesired && !this.muted) {
        this.startMenuMusicPlayback();
      }
    };

    const handleDocumentClick = (event: MouseEvent) => {
      handleUserGestureUnlock();
      if (this.muted) return;

      const rawTarget = event.target as HTMLElement | null;
      if (!rawTarget || typeof rawTarget.closest !== 'function') return;

      // Ignorar clics directos sobre el canvas de Phaser o controles táctiles de combate
      if (rawTarget.tagName === 'CANVAS') return;

      const interactive = rawTarget.closest(
        'button, [role="button"], [role="tab"]'
      ) as HTMLElement | null;
      if (!interactive) return;

      if (
        (interactive as HTMLButtonElement).disabled ||
        interactive.getAttribute('aria-disabled') === 'true'
      ) {
        return;
      }

      // Ignorar botones táctiles de disparo/movimiento del HUD móvil
      if (interactive.closest('[data-touch-combat-control="true"]')) {
        return;
      }

      const explicitSound = interactive.getAttribute('data-ui-sound');
      if (explicitSound === 'none') {
        return;
      }
      if (explicitSound === 'confirm') {
        this.playConfirm();
        return;
      }
      if (explicitSound === 'discard') {
        this.playDiscard();
        return;
      }
      if (explicitSound === 'popup') {
        this.playPopupOpen();
        return;
      }
      if (explicitSound === 'success') {
        this.playSuccess();
        return;
      }
      if (explicitSound === 'click') {
        this.playClick();
        return;
      }

      const hintText = `${interactive.getAttribute('aria-label') ?? ''} ${
        interactive.getAttribute('title') ?? ''
      } ${(interactive.textContent ?? '').slice(0, 64)}`.trim();

      if (DISCARD_KEYWORD_REGEX.test(hintText)) {
        this.playDiscard();
      } else if (CONFIRM_KEYWORD_REGEX.test(hintText)) {
        this.playConfirm();
      } else {
        this.playClick();
      }
    };

    let lastHoveredEl: HTMLElement | null = null;

    const resolveHoverInteractiveTarget = (
      rawTarget: HTMLElement | null
    ): HTMLElement | null => {
      if (!rawTarget || typeof rawTarget.closest !== 'function') return null;
      if (rawTarget.tagName === 'CANVAS') return null;
      const interactive = rawTarget.closest(
        'button, [role="button"], [role="tab"], a[href], [data-ui-hover="true"], .cursor-pointer, svg.lucide'
      ) as HTMLElement | null;
      if (!interactive) return null;
      if (
        (interactive as HTMLButtonElement).disabled ||
        interactive.getAttribute('aria-disabled') === 'true' ||
        interactive.getAttribute('data-ui-hover') === 'none' ||
        interactive.getAttribute('data-ui-sound') === 'none'
      ) {
        return null;
      }
      if (interactive.closest('[data-touch-combat-control="true"]')) {
        return null;
      }
      // Si el target es un icono dentro de un botón, agrupar al botón padre para evitar doble sonido
      const parentControl = interactive.closest(
        'button, [role="button"], [role="tab"], a[href]'
      ) as HTMLElement | null;
      return parentControl ?? interactive;
    };

    const handleDocumentPointerOver = (event: PointerEvent) => {
      if (this.muted) return;
      if (event.pointerType === 'touch') return;
      const candidate = resolveHoverInteractiveTarget(event.target as HTMLElement | null);
      if (!candidate) {
        lastHoveredEl = null;
        return;
      }
      if (candidate === lastHoveredEl) {
        return;
      }
      lastHoveredEl = candidate;
      this.playHover();
    };

    const handleDocumentPointerOut = (event: PointerEvent) => {
      if (!lastHoveredEl) return;
      const related = event.relatedTarget as Node | null;
      if (!related || !lastHoveredEl.contains(related)) {
        lastHoveredEl = null;
      }
    };

    document.addEventListener('click', handleDocumentClick, true);
    document.addEventListener('pointerover', handleDocumentPointerOver, true);
    document.addEventListener('pointerout', handleDocumentPointerOut, true);
    window.addEventListener('pointerdown', handleUserGestureUnlock, { passive: true });
    window.addEventListener('keydown', handleUserGestureUnlock, { passive: true });

    return () => {
      this.globalListenersInstalled = false;
      lastHoveredEl = null;
      document.removeEventListener('click', handleDocumentClick, true);
      document.removeEventListener('pointerover', handleDocumentPointerOver, true);
      document.removeEventListener('pointerout', handleDocumentPointerOut, true);
      window.removeEventListener('pointerdown', handleUserGestureUnlock);
      window.removeEventListener('keydown', handleUserGestureUnlock);
    };
  }

  private getOrCreateSfxPool(kind: UiSfxKind, relativeUrl: string): HTMLAudioElement[] {
    let pool = this.sfxPools.get(kind);
    if (!pool) {
      const resolvedUrl = resolveAssetUrl(relativeUrl);
      pool = [];
      for (let i = 0; i < SFX_POOL_SIZE; i += 1) {
        const el = new Audio(resolvedUrl);
        el.preload = 'auto';
        pool.push(el);
      }
      this.sfxPools.set(kind, pool);
    }
    return pool;
  }

  private ensureMenuAudio(): HTMLAudioElement {
    if (!this.menuAudio) {
      const audio = new Audio(resolveAssetUrl(UI_AUDIO_ASSETS.MENU_MUSIC_LOOP.url));
      audio.loop = true;
      audio.preload = 'auto';
      audio.volume = 0;
      audio.muted = this.muted;
      this.menuAudio = audio;
    }
    return this.menuAudio;
  }

  private clearFadeTimer(): void {
    if (this.menuFadeTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(this.menuFadeTimer);
      this.menuFadeTimer = null;
    }
  }

  private startMenuMusicPlayback(): void {
    if (this.muted || !this.menuMusicDesired) return;
    const audio = this.ensureMenuAudio();
    audio.muted = false;

    if (!audio.paused && audio.volume >= MENU_MUSIC_TARGET_VOLUME - 0.01) {
      return;
    }

    try {
      const startVol = audio.paused ? 0.01 : audio.volume;
      audio.volume = Math.max(0, Math.min(MENU_MUSIC_TARGET_VOLUME, startVol));
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.then === 'function') {
        playPromise
          .then(() => {
            if (!this.menuMusicDesired || this.muted) {
              audio.pause();
              return;
            }
            this.fadeMenuVolumeTo(MENU_MUSIC_TARGET_VOLUME, false);
          })
          .catch(() => {
            // Autoplay bloqueado hasta el primer gesto; handleUserGestureUnlock reintentará
          });
      } else {
        this.fadeMenuVolumeTo(MENU_MUSIC_TARGET_VOLUME, false);
      }
    } catch {
      // Ignorar
    }
  }

  private fadeOutAndPauseMenuMusic(): void {
    const audio = this.menuAudio;
    if (!audio || audio.paused) {
      this.clearFadeTimer();
      return;
    }
    this.fadeMenuVolumeTo(0, true);
  }

  private fadeMenuVolumeTo(targetVolume: number, pauseWhenDone: boolean): void {
    const audio = this.menuAudio;
    if (!audio || typeof window === 'undefined') return;
    this.clearFadeTimer();

    const startVolume = audio.volume;
    const startTime = performance.now();
    this.menuFadeTimer = window.setInterval(() => {
      if (!this.menuAudio) {
        this.clearFadeTimer();
        return;
      }
      const progress = Math.min(1, (performance.now() - startTime) / MENU_MUSIC_FADE_MS);
      const nextVol = startVolume + (targetVolume - startVolume) * progress;
      this.menuAudio.volume = Math.max(0, Math.min(1, nextVol));

      if (progress >= 1) {
        this.clearFadeTimer();
        if (pauseWhenDone) {
          try {
            this.menuAudio.pause();
          } catch {
            // Ignorar
          }
        }
      }
    }, 30);
  }
}

export const uiAudioController = new UiAudioController();
