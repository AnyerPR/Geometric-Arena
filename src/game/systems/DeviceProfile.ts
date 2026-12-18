import { useEffect, useState } from 'react';

export type DeviceClass = 'MOBILE' | 'TABLET' | 'DESKTOP';
export type ViewportOrientation = 'PORTRAIT' | 'LANDSCAPE';

export interface DeviceSignals {
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly coarsePointer: boolean;
  readonly finePointer: boolean;
  readonly anyCoarsePointer: boolean;
  readonly anyFinePointer: boolean;
  readonly hoverCapable: boolean;
  readonly maxTouchPoints: number;
  readonly hasTouchEvent: boolean;
  readonly userAgent: string;
  readonly userAgentMobileHint: boolean | null;
  readonly lastObservedPointerType: 'touch' | 'mouse' | 'pen' | null;
}

export interface DeviceProfile {
  /** Clasificación física/funcional del dispositivo: MOBILE, TABLET o DESKTOP (PC). */
  readonly deviceClass: DeviceClass;
  /** True si el entorno es un teléfono o tablet (o un híbrido operando actualmente por tacto). */
  readonly isMobileOrTablet: boolean;
  /** True si se deben mostrar los controles táctiles virtuales y pistas móviles. */
  readonly isTouchPreferred: boolean;
  /** True si se trata de un PC de escritorio/portátil con ratón y teclado. */
  readonly isDesktopPc: boolean;
  /** Orientación actual del viewport útil. */
  readonly orientation: ViewportOrientation;
  /** True en pantallas estrechas o bajas (<768px de ancho o <540px de alto). */
  readonly isCompactViewport: boolean;
  /** True en teléfonos en orientación vertical (<640px ancho y alto > ancho). */
  readonly isPortraitPhone: boolean;
  /** True en teléfonos en horizontal con poca altura útil (<500px alto y ancho > alto). */
  readonly isShortLandscape: boolean;
  /** True en pantallas muy estrechas (<=380px ancho). */
  readonly isVeryNarrow: boolean;
  /** Dimensiones actuales del viewport visual (considerando barras de navegador móvil). */
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  /** Etiqueta legible para mostrar en menús y ajustes. */
  readonly platformLabel: string;
}

const MOBILE_PHONE_UA_REGEX =
  /Android.*Mobile|iPhone|iPod|Windows Phone|BlackBerry|Opera Mini|IEMobile|Mobile Safari/i;
const TABLET_UA_REGEX = /iPad|Android(?!.*Mobile)|Tablet|PlayBook|Silk/i;

/**
 * Función pura que clasifica con precisión si el usuario está en Móvil, Tablet o PC,
 * evitando falsos positivos en ventanas estrechas de PC con ratón y permitiendo
 * cambio dinámico en portátiles táctiles híbridos.
 */
export function computeDeviceProfile(signals: DeviceSignals): DeviceProfile {
  const width = Math.max(240, Math.round(signals.viewportWidth || 1280));
  const height = Math.max(240, Math.round(signals.viewportHeight || 720));
  const shortestSide = Math.min(width, height);
  const longestSide = Math.max(width, height);
  const orientation: ViewportOrientation =
    height > width ? 'PORTRAIT' : 'LANDSCAPE';

  const hasHardwareTouch =
    signals.maxTouchPoints > 0 ||
    signals.hasTouchEvent ||
    signals.coarsePointer ||
    signals.anyCoarsePointer;

  const uaSaysPhone =
    signals.userAgentMobileHint === true ||
    MOBILE_PHONE_UA_REGEX.test(signals.userAgent);
  const uaSaysTablet =
    !uaSaysPhone &&
    (TABLET_UA_REGEX.test(signals.userAgent) ||
      // iPadOS 13+ se identifica como Macintosh pero posee multi-touch y sin hover fino primario
      (/Macintosh/i.test(signals.userAgent) &&
        signals.maxTouchPoints > 1 &&
        !signals.finePointer));

  const isPrimaryTouchDevice =
    (signals.coarsePointer && !signals.finePointer) ||
    (signals.coarsePointer && !signals.hoverCapable);

  let deviceClass: DeviceClass = 'DESKTOP';
  if (uaSaysPhone) {
    deviceClass = 'MOBILE';
  } else if (uaSaysTablet) {
    deviceClass = 'TABLET';
  } else if (isPrimaryTouchDevice && hasHardwareTouch) {
    deviceClass = shortestSide <= 540 && longestSide <= 980 ? 'MOBILE' : 'TABLET';
  } else if (
    hasHardwareTouch &&
    signals.lastObservedPointerType === 'touch' &&
    !signals.finePointer
  ) {
    deviceClass = shortestSide <= 540 ? 'MOBILE' : 'TABLET';
  } else {
    deviceClass = 'DESKTOP';
  }

  // En PC híbrido con pantalla táctil, solo activar modo táctil si el último input real fue 'touch'
  // y desactivarlo de inmediato si vuelve a usar ratón.
  let isTouchPreferred = false;
  if (deviceClass === 'MOBILE' || deviceClass === 'TABLET') {
    isTouchPreferred = signals.lastObservedPointerType !== 'mouse';
  } else if (hasHardwareTouch && signals.lastObservedPointerType === 'touch') {
    isTouchPreferred = true;
  }

  const isMobileOrTablet =
    deviceClass === 'MOBILE' || deviceClass === 'TABLET' || isTouchPreferred;
  const isDesktopPc = !isMobileOrTablet;

  const isCompactViewport = width < 768 || height < 540;
  const isPortraitPhone = width < 640 && orientation === 'PORTRAIT';
  const isShortLandscape = height < 500 && orientation === 'LANDSCAPE';
  const isVeryNarrow = width <= 385;

  const platformLabel =
    deviceClass === 'MOBILE'
      ? 'Móvil táctil'
      : deviceClass === 'TABLET'
        ? 'Tablet táctil'
        : isTouchPreferred
          ? 'PC táctil'
          : 'PC (Teclado y Ratón)';

  return {
    deviceClass,
    isMobileOrTablet,
    isTouchPreferred,
    isDesktopPc,
    orientation,
    isCompactViewport,
    isPortraitPhone,
    isShortLandscape,
    isVeryNarrow,
    viewportWidth: width,
    viewportHeight: height,
    platformLabel,
  };
}

function readBrowserDeviceSignals(
  lastObservedPointerType: 'touch' | 'mouse' | 'pen' | null
): DeviceSignals {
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
      lastObservedPointerType,
    };
  }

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
 * Hook React reactivo que mantiene sincronizado el perfil de dispositivo y viewport
 * ante redimensionamientos, cambios de orientación, teclado virtual y cambio táctil <-> ratón.
 */
export function useDeviceProfile(): DeviceProfile {
  const [lastPointerType, setLastPointerType] = useState<
    'touch' | 'mouse' | 'pen' | null
  >(null);
  const [profile, setProfile] = useState<DeviceProfile>(() =>
    computeDeviceProfile(readBrowserDeviceSignals(null))
  );

  useEffect(() => {
    let pointerRef: 'touch' | 'mouse' | 'pen' | null = lastPointerType;

    const recompute = () => {
      const next = computeDeviceProfile(readBrowserDeviceSignals(pointerRef));
      setProfile((prev) => {
        if (
          prev.deviceClass === next.deviceClass &&
          prev.isMobileOrTablet === next.isMobileOrTablet &&
          prev.isTouchPreferred === next.isTouchPreferred &&
          prev.isDesktopPc === next.isDesktopPc &&
          prev.orientation === next.orientation &&
          prev.isCompactViewport === next.isCompactViewport &&
          prev.isPortraitPhone === next.isPortraitPhone &&
          prev.isShortLandscape === next.isShortLandscape &&
          prev.isVeryNarrow === next.isVeryNarrow &&
          Math.abs(prev.viewportWidth - next.viewportWidth) < 2 &&
          Math.abs(prev.viewportHeight - next.viewportHeight) < 2
        ) {
          return prev;
        }
        return next;
      });
    };

    const handlePointerDown = (event: PointerEvent) => {
      if (event.pointerType === 'touch') {
        if (pointerRef !== 'touch') {
          pointerRef = 'touch';
          setLastPointerType('touch');
          recompute();
        }
      } else if (event.pointerType === 'mouse') {
        if (pointerRef !== 'mouse') {
          pointerRef = 'mouse';
          setLastPointerType('mouse');
          recompute();
        }
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      // Si el usuario usa teclado físico en un portátil híbrido con ratón fino, cambiar a PC
      if (
        pointerRef === 'touch' &&
        (event.key === 'w' ||
          event.key === 'a' ||
          event.key === 's' ||
          event.key === 'd' ||
          event.key === 'ArrowUp' ||
          event.key === 'ArrowDown' ||
          event.key === 'ArrowLeft' ||
          event.key === 'ArrowRight')
      ) {
        const signals = readBrowserDeviceSignals('mouse');
        if (signals.finePointer) {
          pointerRef = 'mouse';
          setLastPointerType('mouse');
          recompute();
        }
      }
    };

    recompute();
    window.addEventListener('resize', recompute);
    window.addEventListener('orientationchange', recompute);
    window.addEventListener('pointerdown', handlePointerDown, { passive: true });
    window.addEventListener('keydown', handleKeyDown, { passive: true });
    window.visualViewport?.addEventListener('resize', recompute);

    const coarseQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(pointer: coarse)')
        : null;
    coarseQuery?.addEventListener?.('change', recompute);

    return () => {
      window.removeEventListener('resize', recompute);
      window.removeEventListener('orientationchange', recompute);
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.visualViewport?.removeEventListener('resize', recompute);
      coarseQuery?.removeEventListener?.('change', recompute);
    };
  }, [lastPointerType]);

  return profile;
}
