import Phaser from 'phaser';
import { computeDeviceProfile, type DeviceSignals } from './DeviceProfile';

export interface MobileImpactFeedbackOptions {
  /** Duración de la vibración visual de pantalla (ms). */
  readonly shakeDurationMs: number;
  /** Intensidad del temblor de cámara Phaser (ej. 0.004 – 0.014). */
  readonly shakeIntensity: number;
  /** Patrón háptico opcional para `navigator.vibrate` (ms o arreglo de pulsos). */
  readonly vibratePattern?: number | number[];
  /** Intervalo mínimo anti-spam (ms) para evitar saturar en impactos rápidos. */
  readonly minIntervalMs?: number;
  /** Si true, fuerza el reinicio de un shake en curso cuando llega uno más fuerte. */
  readonly forceShake?: boolean;
}

let lastObservedPointerType: 'touch' | 'mouse' | 'pen' | null = null;
let pointerTrackerAttached = false;
let lastScreenShakeAtMs = 0;
let lastHapticAtMs = 0;

function ensurePointerTrackerAttached(): void {
  if (pointerTrackerAttached || typeof window === 'undefined') return;
  pointerTrackerAttached = true;
  try {
    window.addEventListener(
      'pointerdown',
      (evt: PointerEvent) => {
        if (
          evt.pointerType === 'touch' ||
          evt.pointerType === 'mouse' ||
          evt.pointerType === 'pen'
        ) {
          lastObservedPointerType = evt.pointerType;
        }
      },
      { passive: true }
    );
  } catch {
    // Entornos sin PointerEvent
  }
}

function readRuntimeDeviceSignals(): DeviceSignals {
  if (typeof window === 'undefined') {
    return {
      viewportWidth: 1280,
      viewportHeight: 720,
      coarsePointer: false,
      finePointer: true,
      anyCoarsePointer: false,
      anyFinePointer: true,
      hoverCapable: true,
      maxTouchPoints: 0,
      hasTouchEvent: false,
      userAgent: '',
      userAgentMobileHint: false,
      lastObservedPointerType: null,
    };
  }

  ensurePointerTrackerAttached();

  const vv = window.visualViewport;
  const viewportWidth = vv?.width ?? window.innerWidth;
  const viewportHeight = vv?.height ?? window.innerHeight;
  const match = (query: string): boolean => {
    try {
      return typeof window.matchMedia === 'function'
        ? window.matchMedia(query).matches
        : false;
    } catch {
      return false;
    }
  };
  const navWithUaData = navigator as Navigator & {
    userAgentData?: { mobile?: boolean };
  };

  return {
    viewportWidth,
    viewportHeight,
    coarsePointer: match('(pointer: coarse)'),
    finePointer: match('(pointer: fine)'),
    anyCoarsePointer: match('(any-pointer: coarse)'),
    anyFinePointer: match('(any-pointer: fine)'),
    hoverCapable: match('(hover: hover)'),
    maxTouchPoints: navigator.maxTouchPoints ?? 0,
    hasTouchEvent: 'ontouchstart' in window,
    userAgent: navigator.userAgent ?? '',
    userAgentMobileHint:
      typeof navWithUaData.userAgentData?.mobile === 'boolean'
        ? navWithUaData.userAgentData.mobile
        : null,
    lastObservedPointerType,
  };
}

/**
 * Devuelve `true` cuando el juego se ejecuta en un móvil, tablet o modo táctil activo.
 */
export function isMobileFeedbackDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const profile = computeDeviceProfile(readRuntimeDeviceSignals());
  return profile.isMobileOrTablet || profile.isTouchPreferred;
}

/**
 * Dispara vibración háptica segura (`navigator.vibrate`) únicamente en dispositivos móviles,
 * con control anti-spam y protección ante navegadores que no soporten la API (ej. iOS Safari).
 */
export function triggerMobileHapticsOnly(
  pattern: number | number[],
  minIntervalMs = 55
): boolean {
  if (!isMobileFeedbackDevice()) return false;
  if (
    typeof navigator === 'undefined' ||
    typeof navigator.vibrate !== 'function'
  ) {
    return false;
  }

  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (minIntervalMs > 0 && now - lastHapticAtMs < minIntervalMs) {
    return false;
  }
  lastHapticAtMs = now;

  try {
    return Boolean(navigator.vibrate(pattern));
  } catch {
    return false;
  }
}

/**
 * Hace vibrar la pantalla (cámara Phaser) y el motor háptico en dispositivos móviles
 * al infligir daño en Arena Medieval o al destruir naves enemigas/rivales.
 */
export function triggerMobileImpactFeedback(
  scene: Phaser.Scene | null | undefined,
  options: MobileImpactFeedbackOptions
): boolean {
  if (!isMobileFeedbackDevice()) return false;

  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const minInterval = options.minIntervalMs ?? 60;
  if (minInterval > 0 && now - lastScreenShakeAtMs < minInterval) {
    return false;
  }
  lastScreenShakeAtMs = now;

  const cam = scene?.cameras?.main;
  if (cam && typeof cam.shake === 'function') {
    cam.shake(
      options.shakeDurationMs,
      options.shakeIntensity,
      options.forceShake ?? true
    );
  }

  if (options.vibratePattern !== undefined) {
    triggerMobileHapticsOnly(options.vibratePattern, Math.min(minInterval, 45));
  }

  return true;
}
