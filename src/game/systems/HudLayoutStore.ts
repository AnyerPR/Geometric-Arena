import { useEffect, useState } from 'react';

export type HudLayoutProfileKey = 'MOBILE' | 'DESKTOP';

export type HudElementId =
  | 'moveStick'
  | 'aimCluster'
  | 'targetLockBtn'
  | 'contextualBtn'
  | 'pvpAmmoBtn'
  | 'combatStatusHud'
  | 'minimapHud'
  | 'pvpVitalsHud';

export interface HudElementLayout {
  /** Posición horizontal del centro del elemento en % del viewport (4..96) */
  readonly xPct: number;
  /** Posición vertical del centro del elemento en % del viewport (8..94) */
  readonly yPct: number;
  /** Escala visual del elemento (0.65..1.45) */
  readonly scale: number;
  /** Opacidad del elemento (0.35..1.0) */
  readonly opacity: number;
  /** Si el elemento opcional está visible en partida */
  readonly visible: boolean;
}

export interface HudElementDefinition {
  readonly id: HudElementId;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
  readonly profiles: readonly HudLayoutProfileKey[];
  readonly allowHide: boolean;
  readonly previewWidthPx: number;
  readonly previewHeightPx: number;
  readonly accentColor: string;
}

export interface HudProfileLayoutState {
  readonly profile: HudLayoutProfileKey;
  readonly elements: Record<HudElementId, HudElementLayout>;
  readonly updatedAt: number;
}

export type HudPresetId =
  | 'DEFAULT'
  | 'COMPACT'
  | 'HIGH_THUMBS'
  | 'LEFT_HANDED'
  | 'TOP_CORNERS';

export interface HudPresetDefinition {
  readonly id: HudPresetId;
  readonly label: string;
  readonly description: string;
  readonly profiles: readonly HudLayoutProfileKey[];
}

export const HUD_LAYOUT_STORAGE_KEY = 'geometric_arena_hud_layout_v1';

export const HUD_MIN_X_PCT = 4;
export const HUD_MAX_X_PCT = 96;
export const HUD_MIN_Y_PCT = 8;
export const HUD_MAX_Y_PCT = 94;
export const HUD_MIN_SCALE = 0.65;
export const HUD_MAX_SCALE = 1.45;
export const HUD_MIN_OPACITY = 0.35;
export const HUD_MAX_OPACITY = 1;

export const HUD_ELEMENT_DEFINITIONS: readonly HudElementDefinition[] = [
  {
    id: 'moveStick',
    label: 'Joystick Movimiento',
    shortLabel: 'MOVER',
    description: 'Joystick táctil principal para desplazar tu tanque o piloto.',
    profiles: ['MOBILE'],
    allowHide: false,
    previewWidthPx: 112,
    previewHeightPx: 112,
    accentColor: '#22d3ee',
  },
  {
    id: 'aimCluster',
    label: 'Apuntar y Habilidades',
    shortLabel: 'DISPARO + HAB',
    description: 'Joystick de disparo/apuntado junto al arco de Láser, Parry, Dash y habilidades.',
    profiles: ['MOBILE'],
    allowHide: false,
    previewWidthPx: 176,
    previewHeightPx: 158,
    accentColor: '#f59e0b',
  },
  {
    id: 'targetLockBtn',
    label: 'Botón APUNTAR (Offline)',
    shortLabel: 'APUNTAR',
    description: 'Fija y alterna entre los enemigos más cercanos en modos no online.',
    profiles: ['MOBILE'],
    allowHide: true,
    previewWidthPx: 108,
    previewHeightPx: 44,
    accentColor: '#38bdf8',
  },
  {
    id: 'contextualBtn',
    label: 'Botón Estación / Embarcar',
    shortLabel: 'ESTACIÓN',
    description: 'Acciones contextuales al acercarte a terminales, bahías o tu nave.',
    profiles: ['MOBILE'],
    allowHide: false,
    previewWidthPx: 126,
    previewHeightPx: 44,
    accentColor: '#34d399',
  },
  {
    id: 'pvpAmmoBtn',
    label: 'Selector Balas PVP',
    shortLabel: 'BALAS PVP',
    description: 'Botón rápido para alternar munición en duelos PVP.',
    profiles: ['MOBILE'],
    allowHide: true,
    previewWidthPx: 92,
    previewHeightPx: 44,
    accentColor: '#fbbf24',
  },
  {
    id: 'combatStatusHud',
    label: 'Panel Vida y Nivel',
    shortLabel: 'VIDA / NIVEL',
    description: 'Indicadores de vida, experiencia, calor del arma y habilidades.',
    profiles: ['MOBILE', 'DESKTOP'],
    allowHide: true,
    previewWidthPx: 162,
    previewHeightPx: 74,
    accentColor: '#10b981',
  },
  {
    id: 'minimapHud',
    label: 'Minimapa / Radar',
    shortLabel: 'MINIMAPA',
    description: 'Radar táctico con aliados, enemigos, estación y jefes.',
    profiles: ['MOBILE', 'DESKTOP'],
    allowHide: true,
    previewWidthPx: 108,
    previewHeightPx: 112,
    accentColor: '#2dd4bf',
  },
  {
    id: 'pvpVitalsHud',
    label: 'Barra Casco / Escudo PVP',
    shortLabel: 'HP / ESC PVP',
    description: 'Tira de salud y escudo durante combates PVP.',
    profiles: ['MOBILE', 'DESKTOP'],
    allowHide: true,
    previewWidthPx: 184,
    previewHeightPx: 42,
    accentColor: '#fb7185',
  },
];

export const HUD_PRESETS: readonly HudPresetDefinition[] = [
  {
    id: 'DEFAULT',
    label: 'Estándar',
    description: 'Distribución equilibrada recomendada.',
    profiles: ['MOBILE', 'DESKTOP'],
  },
  {
    id: 'COMPACT',
    label: 'Compacto',
    description: 'Controles más pequeños (85%) para mayor visibilidad del mapa.',
    profiles: ['MOBILE', 'DESKTOP'],
  },
  {
    id: 'HIGH_THUMBS',
    label: 'Pulgares Altos',
    description: 'Eleva los joysticks y botones táctiles para agarre cómodo.',
    profiles: ['MOBILE'],
  },
  {
    id: 'LEFT_HANDED',
    label: 'Zurdo',
    description: 'Intercambia movimiento a la derecha y disparo a la izquierda.',
    profiles: ['MOBILE'],
  },
  {
    id: 'TOP_CORNERS',
    label: 'Esquinas Arriba',
    description: 'Coloca el HUD y minimapa en la zona superior.',
    profiles: ['DESKTOP'],
  },
];

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function clampHudElementLayout(
  element: Partial<HudElementLayout>,
  fallback: HudElementLayout,
  allowHide = true
): HudElementLayout {
  return {
    xPct: Math.round(
      clampNumber(element.xPct ?? fallback.xPct, HUD_MIN_X_PCT, HUD_MAX_X_PCT) *
        10
    ) / 10,
    yPct: Math.round(
      clampNumber(element.yPct ?? fallback.yPct, HUD_MIN_Y_PCT, HUD_MAX_Y_PCT) *
        10
    ) / 10,
    scale:
      Math.round(
        clampNumber(element.scale ?? fallback.scale, HUD_MIN_SCALE, HUD_MAX_SCALE) *
          100
      ) / 100,
    opacity:
      Math.round(
        clampNumber(
          element.opacity ?? fallback.opacity,
          HUD_MIN_OPACITY,
          HUD_MAX_OPACITY
        ) * 100
      ) / 100,
    visible: allowHide ? (element.visible ?? fallback.visible) : true,
  };
}

export function getDefaultHudElements(
  profile: HudLayoutProfileKey
): Record<HudElementId, HudElementLayout> {
  if (profile === 'DESKTOP') {
    return {
      moveStick: { xPct: 14, yPct: 80, scale: 1, opacity: 0.92, visible: true },
      aimCluster: { xPct: 84, yPct: 78, scale: 1, opacity: 0.92, visible: true },
      targetLockBtn: { xPct: 14, yPct: 58, scale: 1, opacity: 0.94, visible: true },
      contextualBtn: { xPct: 16, yPct: 45, scale: 1, opacity: 0.95, visible: true },
      pvpAmmoBtn: { xPct: 26, yPct: 58, scale: 1, opacity: 0.94, visible: true },
      combatStatusHud: { xPct: 14, yPct: 68, scale: 1, opacity: 0.98, visible: true },
      minimapHud: { xPct: 91, yPct: 82, scale: 1, opacity: 0.96, visible: true },
      pvpVitalsHud: { xPct: 50, yPct: 14, scale: 1, opacity: 0.95, visible: true },
    };
  }

  return {
    moveStick: { xPct: 15, yPct: 79, scale: 1, opacity: 0.9, visible: true },
    aimCluster: { xPct: 84, yPct: 76, scale: 1, opacity: 0.92, visible: true },
    targetLockBtn: { xPct: 16, yPct: 56, scale: 1, opacity: 0.94, visible: true },
    contextualBtn: { xPct: 20, yPct: 42, scale: 1, opacity: 0.95, visible: true },
    pvpAmmoBtn: { xPct: 33, yPct: 56, scale: 1, opacity: 0.94, visible: true },
    combatStatusHud: { xPct: 17, yPct: 18, scale: 1, opacity: 0.96, visible: true },
    minimapHud: { xPct: 87, yPct: 20, scale: 1, opacity: 0.95, visible: true },
    pvpVitalsHud: { xPct: 50, yPct: 15, scale: 1, opacity: 0.96, visible: true },
  };
}

export function buildHudPresetElements(
  profile: HudLayoutProfileKey,
  presetId: HudPresetId
): Record<HudElementId, HudElementLayout> {
  const base = getDefaultHudElements(profile);

  if (presetId === 'DEFAULT') {
    return base;
  }

  if (presetId === 'COMPACT') {
    if (profile === 'DESKTOP') {
      return {
        ...base,
        combatStatusHud: { ...base.combatStatusHud, xPct: 12, yPct: 71, scale: 0.86, opacity: 0.92 },
        minimapHud: { ...base.minimapHud, xPct: 92, yPct: 84, scale: 0.85, opacity: 0.9 },
        pvpVitalsHud: { ...base.pvpVitalsHud, xPct: 50, yPct: 13, scale: 0.88, opacity: 0.9 },
      };
    }
    return {
      ...base,
      moveStick: { xPct: 12, yPct: 82, scale: 0.84, opacity: 0.84, visible: true },
      aimCluster: { xPct: 87, yPct: 79, scale: 0.84, opacity: 0.86, visible: true },
      targetLockBtn: { xPct: 14, yPct: 62, scale: 0.86, opacity: 0.88, visible: true },
      contextualBtn: { xPct: 16, yPct: 48, scale: 0.88, opacity: 0.9, visible: true },
      pvpAmmoBtn: { xPct: 29, yPct: 62, scale: 0.86, opacity: 0.88, visible: true },
      combatStatusHud: { xPct: 15, yPct: 17, scale: 0.86, opacity: 0.9, visible: true },
      minimapHud: { xPct: 89, yPct: 19, scale: 0.84, opacity: 0.88, visible: true },
      pvpVitalsHud: { xPct: 50, yPct: 14, scale: 0.88, opacity: 0.9, visible: true },
    };
  }

  if (presetId === 'HIGH_THUMBS' && profile === 'MOBILE') {
    return {
      ...base,
      moveStick: { xPct: 17, yPct: 68, scale: 1.04, opacity: 0.92, visible: true },
      aimCluster: { xPct: 82, yPct: 66, scale: 1.02, opacity: 0.92, visible: true },
      targetLockBtn: { xPct: 17, yPct: 44, scale: 1, opacity: 0.95, visible: true },
      contextualBtn: { xPct: 50, yPct: 84, scale: 1, opacity: 0.95, visible: true },
      pvpAmmoBtn: { xPct: 34, yPct: 44, scale: 1, opacity: 0.94, visible: true },
    };
  }

  if (presetId === 'LEFT_HANDED' && profile === 'MOBILE') {
    return {
      ...base,
      moveStick: { xPct: 85, yPct: 79, scale: 1, opacity: 0.9, visible: true },
      aimCluster: { xPct: 16, yPct: 76, scale: 1, opacity: 0.92, visible: true },
      targetLockBtn: { xPct: 84, yPct: 56, scale: 1, opacity: 0.94, visible: true },
      contextualBtn: { xPct: 80, yPct: 42, scale: 1, opacity: 0.95, visible: true },
      pvpAmmoBtn: { xPct: 67, yPct: 56, scale: 1, opacity: 0.94, visible: true },
      combatStatusHud: { xPct: 83, yPct: 18, scale: 1, opacity: 0.96, visible: true },
      minimapHud: { xPct: 13, yPct: 20, scale: 1, opacity: 0.95, visible: true },
    };
  }

  if (presetId === 'TOP_CORNERS' && profile === 'DESKTOP') {
    return {
      ...base,
      combatStatusHud: { ...base.combatStatusHud, xPct: 13, yPct: 26, scale: 0.94, opacity: 0.96 },
      minimapHud: { ...base.minimapHud, xPct: 91, yPct: 20, scale: 0.96, opacity: 0.95 },
      pvpVitalsHud: { ...base.pvpVitalsHud, xPct: 50, yPct: 13, scale: 1, opacity: 0.95 },
    };
  }

  return base;
}

interface PersistedHudLayoutBundle {
  readonly version: 1;
  readonly MOBILE: HudProfileLayoutState;
  readonly DESKTOP: HudProfileLayoutState;
}

function createDefaultBundle(): PersistedHudLayoutBundle {
  const now = Date.now();
  return {
    version: 1,
    MOBILE: {
      profile: 'MOBILE',
      elements: getDefaultHudElements('MOBILE'),
      updatedAt: now,
    },
    DESKTOP: {
      profile: 'DESKTOP',
      elements: getDefaultHudElements('DESKTOP'),
      updatedAt: now,
    },
  };
}

function sanitizeProfileState(
  profile: HudLayoutProfileKey,
  raw: unknown
): HudProfileLayoutState {
  const defaults = getDefaultHudElements(profile);
  const record =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawElements =
    record.elements && typeof record.elements === 'object'
      ? (record.elements as Record<string, Partial<HudElementLayout>>)
      : {};

  const elements = {} as Record<HudElementId, HudElementLayout>;
  for (const def of HUD_ELEMENT_DEFINITIONS) {
    elements[def.id] = clampHudElementLayout(
      rawElements[def.id] ?? {},
      defaults[def.id],
      def.allowHide
    );
  }

  return {
    profile,
    elements,
    updatedAt:
      typeof record.updatedAt === 'number' && Number.isFinite(record.updatedAt)
        ? record.updatedAt
        : Date.now(),
  };
}

export function serializeHudLayoutBundle(bundle: PersistedHudLayoutBundle): string {
  return JSON.stringify(bundle);
}

export function deserializeHudLayoutBundle(raw: string | null): PersistedHudLayoutBundle {
  if (!raw) return createDefaultBundle();
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      version: 1,
      MOBILE: sanitizeProfileState('MOBILE', parsed.MOBILE),
      DESKTOP: sanitizeProfileState('DESKTOP', parsed.DESKTOP),
    };
  } catch {
    return createDefaultBundle();
  }
}

type Listener = () => void;

class HudLayoutStoreImpl {
  private bundle: PersistedHudLayoutBundle;
  private readonly listeners = new Set<Listener>();

  constructor() {
    this.bundle = this.loadFromStorage();
  }

  private loadFromStorage(): PersistedHudLayoutBundle {
    if (typeof window === 'undefined') {
      return createDefaultBundle();
    }
    try {
      const storage = window.localStorage;
      if (!storage) {
        return createDefaultBundle();
      }
      return deserializeHudLayoutBundle(
        storage.getItem(HUD_LAYOUT_STORAGE_KEY)
      );
    } catch {
      return createDefaultBundle();
    }
  }

  private persist(): void {
    if (typeof window === 'undefined') return;
    try {
      const storage = window.localStorage;
      if (!storage) return;
      storage.setItem(
        HUD_LAYOUT_STORAGE_KEY,
        serializeHudLayoutBundle(this.bundle)
      );
    } catch {
      // Ignore quota / private browsing errors
    }
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  public subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getProfileLayout(profile: HudLayoutProfileKey): HudProfileLayoutState {
    return this.bundle[profile];
  }

  public saveProfileLayout(
    profile: HudLayoutProfileKey,
    elements: Record<HudElementId, HudElementLayout>
  ): HudProfileLayoutState {
    const sanitized = sanitizeProfileState(profile, {
      elements,
      updatedAt: Date.now(),
    });
    this.bundle = {
      ...this.bundle,
      [profile]: sanitized,
    };
    this.persist();
    this.emit();
    return sanitized;
  }

  public updateElement(
    profile: HudLayoutProfileKey,
    elementId: HudElementId,
    patch: Partial<HudElementLayout>
  ): HudProfileLayoutState {
    const current = this.bundle[profile];
    const def = HUD_ELEMENT_DEFINITIONS.find((d) => d.id === elementId);
    const nextElement = clampHudElementLayout(
      { ...current.elements[elementId], ...patch },
      current.elements[elementId],
      def?.allowHide ?? true
    );
    return this.saveProfileLayout(profile, {
      ...current.elements,
      [elementId]: nextElement,
    });
  }

  public applyPreset(
    profile: HudLayoutProfileKey,
    presetId: HudPresetId
  ): HudProfileLayoutState {
    return this.saveProfileLayout(profile, buildHudPresetElements(profile, presetId));
  }

  public resetProfile(profile: HudLayoutProfileKey): HudProfileLayoutState {
    return this.applyPreset(profile, 'DEFAULT');
  }
}

export const hudLayoutStore = new HudLayoutStoreImpl();

export function useHudLayout(profile: HudLayoutProfileKey): HudProfileLayoutState {
  const [layout, setLayout] = useState<HudProfileLayoutState>(() =>
    hudLayoutStore.getProfileLayout(profile)
  );

  useEffect(() => {
    setLayout(hudLayoutStore.getProfileLayout(profile));
    return hudLayoutStore.subscribe(() => {
      setLayout(hudLayoutStore.getProfileLayout(profile));
    });
  }, [profile]);

  return layout;
}
