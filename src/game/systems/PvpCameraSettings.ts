import { useCallback, useEffect, useState } from 'react';

export const PVP_CAMERA_ZOOM_STORAGE_KEY = 'geometric_arena_pvp_camera_zoom_v1';

export const PVP_CAMERA_ZOOM_MIN = 0.42;
export const PVP_CAMERA_ZOOM_DEFAULT = 0.56;
export const PVP_CAMERA_ZOOM_MAX = 1.05;
export const PVP_CAMERA_ZOOM_STEP = 0.02;

export interface PvpCameraZoomPreset {
  readonly id: 'ULTRA_WIDE' | 'TACTICAL' | 'MEDIUM' | 'CLOSE';
  readonly label: string;
  readonly zoom: number;
}

export const PVP_CAMERA_ZOOM_PRESETS: readonly PvpCameraZoomPreset[] = [
  { id: 'ULTRA_WIDE', label: 'Muy Alejada', zoom: 0.46 },
  { id: 'TACTICAL', label: 'Táctica', zoom: PVP_CAMERA_ZOOM_DEFAULT },
  { id: 'MEDIUM', label: 'Media', zoom: 0.68 },
  { id: 'CLOSE', label: 'Cercana', zoom: 0.84 },
] as const;

export function clampPvpCameraZoom(rawZoom: number): number {
  if (!Number.isFinite(rawZoom)) {
    return PVP_CAMERA_ZOOM_DEFAULT;
  }
  const clamped = Math.max(
    PVP_CAMERA_ZOOM_MIN,
    Math.min(PVP_CAMERA_ZOOM_MAX, rawZoom)
  );
  return Math.round(clamped * 100) / 100;
}

function readStoredPvpCameraZoom(): number {
  if (typeof window === 'undefined') {
    return PVP_CAMERA_ZOOM_DEFAULT;
  }
  try {
    const raw = window.localStorage.getItem(PVP_CAMERA_ZOOM_STORAGE_KEY);
    if (raw === null) return PVP_CAMERA_ZOOM_DEFAULT;
    const parsed = Number.parseFloat(raw);
    if (!Number.isFinite(parsed)) return PVP_CAMERA_ZOOM_DEFAULT;
    return clampPvpCameraZoom(parsed);
  } catch {
    return PVP_CAMERA_ZOOM_DEFAULT;
  }
}

function writeStoredPvpCameraZoom(zoom: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PVP_CAMERA_ZOOM_STORAGE_KEY, zoom.toFixed(2));
  } catch {
    // Ignorar errores de almacenamiento privado o cuota
  }
}

type ZoomListener = (zoom: number) => void;

let currentPvpCameraZoom: number = readStoredPvpCameraZoom();
const listeners = new Set<ZoomListener>();

function notifyListeners(zoom: number): void {
  listeners.forEach((listener) => {
    try {
      listener(zoom);
    } catch {
      // Aislar fallos de suscriptores
    }
  });
}

export function getPvpCameraZoom(): number {
  return currentPvpCameraZoom;
}

export function setPvpCameraZoom(nextZoom: number): number {
  const clamped = clampPvpCameraZoom(nextZoom);
  if (clamped === currentPvpCameraZoom) {
    return currentPvpCameraZoom;
  }
  currentPvpCameraZoom = clamped;
  writeStoredPvpCameraZoom(clamped);
  notifyListeners(clamped);
  return currentPvpCameraZoom;
}

export function adjustPvpCameraZoom(delta: number): number {
  return setPvpCameraZoom(currentPvpCameraZoom + delta);
}

export function resetPvpCameraZoom(): number {
  return setPvpCameraZoom(PVP_CAMERA_ZOOM_DEFAULT);
}

export function subscribePvpCameraZoom(listener: ZoomListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function usePvpCameraZoom() {
  const [zoom, setZoomState] = useState<number>(() => getPvpCameraZoom());

  useEffect(() => {
    setZoomState(getPvpCameraZoom());
    const unsubscribe = subscribePvpCameraZoom(setZoomState);

    const handleStorage = (event: StorageEvent) => {
      if (event.key === PVP_CAMERA_ZOOM_STORAGE_KEY && event.newValue !== null) {
        const parsed = Number.parseFloat(event.newValue);
        if (Number.isFinite(parsed)) {
          setPvpCameraZoom(parsed);
        }
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('storage', handleStorage);
    }

    return () => {
      unsubscribe();
      if (typeof window !== 'undefined') {
        window.removeEventListener('storage', handleStorage);
      }
    };
  }, []);

  const setZoom = useCallback((next: number) => setPvpCameraZoom(next), []);
  const adjustZoom = useCallback(
    (delta: number) => adjustPvpCameraZoom(delta),
    []
  );
  const resetZoom = useCallback(() => resetPvpCameraZoom(), []);

  return {
    zoom,
    setZoom,
    adjustZoom,
    resetZoom,
    defaultZoom: PVP_CAMERA_ZOOM_DEFAULT,
    minZoom: PVP_CAMERA_ZOOM_MIN,
    maxZoom: PVP_CAMERA_ZOOM_MAX,
    step: PVP_CAMERA_ZOOM_STEP,
    presets: PVP_CAMERA_ZOOM_PRESETS,
  };
}
