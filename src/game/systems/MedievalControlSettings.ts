import { useCallback, useEffect, useState } from 'react';

export const MEDIEVAL_MOBILE_AIM_STORAGE_KEY =
  'geometric_arena_medieval_mobile_aim_mode_v1';

export type MedievalMobileAimMode = 'AUTO' | 'MANUAL';

export const MEDIEVAL_MOBILE_AIM_DEFAULT: MedievalMobileAimMode = 'AUTO';

export function normalizeMedievalMobileAimMode(
  raw: unknown
): MedievalMobileAimMode {
  return raw === 'MANUAL' ? 'MANUAL' : 'AUTO';
}

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface StorageEventLike {
  key?: string | null;
  newValue?: string | null;
}

interface BrowserGlobalLike {
  localStorage?: StorageLike;
  addEventListener?: (
    type: string,
    listener: (event: StorageEventLike) => void
  ) => void;
  removeEventListener?: (
    type: string,
    listener: (event: StorageEventLike) => void
  ) => void;
}

function getBrowserGlobal(): BrowserGlobalLike | null {
  if (typeof globalThis === 'undefined') return null;
  return globalThis as unknown as BrowserGlobalLike;
}

function readStoredMedievalMobileAimMode(): MedievalMobileAimMode {
  const g = getBrowserGlobal();
  if (!g) {
    return MEDIEVAL_MOBILE_AIM_DEFAULT;
  }
  try {
    const storage = g.localStorage;
    if (!storage) {
      return MEDIEVAL_MOBILE_AIM_DEFAULT;
    }
    const raw = storage.getItem(MEDIEVAL_MOBILE_AIM_STORAGE_KEY);
    if (raw === null) return MEDIEVAL_MOBILE_AIM_DEFAULT;
    return normalizeMedievalMobileAimMode(raw);
  } catch {
    return MEDIEVAL_MOBILE_AIM_DEFAULT;
  }
}

function writeStoredMedievalMobileAimMode(mode: MedievalMobileAimMode): void {
  const g = getBrowserGlobal();
  if (!g) return;
  try {
    const storage = g.localStorage;
    if (!storage) return;
    storage.setItem(MEDIEVAL_MOBILE_AIM_STORAGE_KEY, mode);
  } catch {
    // Ignorar errores de almacenamiento privado o cuota
  }
}

type AimModeListener = (mode: MedievalMobileAimMode) => void;

let currentMedievalMobileAimMode: MedievalMobileAimMode =
  readStoredMedievalMobileAimMode();
const listeners = new Set<AimModeListener>();

function notifyListeners(mode: MedievalMobileAimMode): void {
  listeners.forEach((listener) => {
    try {
      listener(mode);
    } catch {
      // Aislar fallos de suscriptores
    }
  });
}

export function getMedievalMobileAimMode(): MedievalMobileAimMode {
  return currentMedievalMobileAimMode;
}

export function setMedievalMobileAimMode(
  nextMode: MedievalMobileAimMode
): MedievalMobileAimMode {
  const normalized = normalizeMedievalMobileAimMode(nextMode);
  if (normalized === currentMedievalMobileAimMode) {
    return currentMedievalMobileAimMode;
  }
  currentMedievalMobileAimMode = normalized;
  writeStoredMedievalMobileAimMode(normalized);
  notifyListeners(normalized);
  return currentMedievalMobileAimMode;
}

export function toggleMedievalMobileAimMode(): MedievalMobileAimMode {
  return setMedievalMobileAimMode(
    currentMedievalMobileAimMode === 'AUTO' ? 'MANUAL' : 'AUTO'
  );
}

export function subscribeMedievalMobileAimMode(
  listener: AimModeListener
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useMedievalMobileAimMode() {
  const [mode, setModeState] = useState<MedievalMobileAimMode>(() =>
    getMedievalMobileAimMode()
  );

  useEffect(() => {
    setModeState(getMedievalMobileAimMode());
    const unsubscribe = subscribeMedievalMobileAimMode(setModeState);

    const handleStorage = (event: StorageEventLike) => {
      if (
        event.key === MEDIEVAL_MOBILE_AIM_STORAGE_KEY &&
        event.newValue !== null &&
        event.newValue !== undefined
      ) {
        setMedievalMobileAimMode(normalizeMedievalMobileAimMode(event.newValue));
      }
    };

    const g = getBrowserGlobal();
    g?.addEventListener?.('storage', handleStorage);

    return () => {
      unsubscribe();
      g?.removeEventListener?.('storage', handleStorage);
    };
  }, []);

  const setMode = useCallback(
    (next: MedievalMobileAimMode) => setMedievalMobileAimMode(next),
    []
  );
  const toggleMode = useCallback(() => toggleMedievalMobileAimMode(), []);

  return {
    mode,
    isAutoAim: mode === 'AUTO',
    setMode,
    toggleMode,
  };
}

export interface MedievalAutoAimCandidate {
  readonly sessionId: string;
  readonly x: number;
  readonly y: number;
  readonly alive: boolean;
}

/**
 * Calcula el ángulo hacia el gladiador enemigo vivo más cercano para el apuntado
 * automático móvil en Arena Medieval. Devuelve `null` si no hay objetivo válido.
 */
export function computeMedievalAutoAimAngle(
  localSessionId: string,
  localX: number,
  localY: number,
  candidates: readonly MedievalAutoAimCandidate[]
): number | null {
  let bestDistSq = Infinity;
  let bestDx = 0;
  let bestDy = 0;

  for (const c of candidates) {
    if (!c.sessionId || c.sessionId === localSessionId) continue;
    if (!c.alive) continue;
    if (!Number.isFinite(c.x) || !Number.isFinite(c.y)) continue;
    const dx = c.x - localX;
    const dy = c.y - localY;
    const distSq = dx * dx + dy * dy;
    if (distSq > 4 && distSq < bestDistSq) {
      bestDistSq = distSq;
      bestDx = dx;
      bestDy = dy;
    }
  }

  if (!Number.isFinite(bestDistSq)) {
    return null;
  }

  let angle = Math.atan2(bestDy, bestDx);
  while (angle > Math.PI) angle -= Math.PI * 2;
  while (angle < -Math.PI) angle += Math.PI * 2;
  return angle;
}

