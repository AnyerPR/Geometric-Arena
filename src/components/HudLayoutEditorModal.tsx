import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpToLine,
  Check,
  Crosshair,
  Eye,
  EyeOff,
  Monitor,
  Move,
  RotateCcw,
  Sliders,
  Smartphone,
  X,
} from 'lucide-react';
import {
  HUD_ELEMENT_DEFINITIONS,
  HUD_MAX_OPACITY,
  HUD_MAX_SCALE,
  HUD_MAX_X_PCT,
  HUD_MAX_Y_PCT,
  HUD_MIN_OPACITY,
  HUD_MIN_SCALE,
  HUD_MIN_X_PCT,
  HUD_MIN_Y_PCT,
  HUD_PRESETS,
  buildHudPresetElements,
  clampHudElementLayout,
  hudLayoutStore,
  type HudElementDefinition,
  type HudElementId,
  type HudElementLayout,
  type HudLayoutProfileKey,
  type HudPresetId,
} from '../game/systems/HudLayoutStore';
import { SciFiButton, SciFiPanel } from './SciFiUiKit';

interface HudLayoutEditorModalProps {
  readonly isOpen: boolean;
  readonly initialProfile: HudLayoutProfileKey;
  readonly onClose: () => void;
}

export const HudLayoutEditorModal: React.FC<HudLayoutEditorModalProps> = ({
  isOpen,
  initialProfile,
  onClose,
}) => {
  const [activeProfile, setActiveProfile] =
    useState<HudLayoutProfileKey>(initialProfile);
  const [draftElements, setDraftElements] = useState<
    Record<HudElementId, HudElementLayout>
  >(() => hudLayoutStore.getProfileLayout(initialProfile).elements);
  const [selectedId, setSelectedId] = useState<HudElementId>(() =>
    initialProfile === 'MOBILE' ? 'moveStick' : 'combatStatusHud'
  );
  const [dockPosition, setDockPosition] = useState<'TOP' | 'BOTTOM'>('TOP');
  const [draggingId, setDraggingId] = useState<HudElementId | null>(null);
  const [savedToast, setSavedToast] = useState(false);

  const canvasRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    pointerId: number;
    elementId: HudElementId;
    startClientX: number;
    startClientY: number;
    startXPct: number;
    startYPct: number;
  } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setActiveProfile(initialProfile);
    setDraftElements(hudLayoutStore.getProfileLayout(initialProfile).elements);
    setSelectedId(initialProfile === 'MOBILE' ? 'moveStick' : 'combatStatusHud');
    setSavedToast(false);
  }, [isOpen, initialProfile]);

  const visibleDefs = useMemo(
    () =>
      HUD_ELEMENT_DEFINITIONS.filter((def) =>
        def.profiles.includes(activeProfile)
      ),
    [activeProfile]
  );

  const availablePresets = useMemo(
    () => HUD_PRESETS.filter((p) => p.profiles.includes(activeProfile)),
    [activeProfile]
  );

  const selectedDef: HudElementDefinition =
    visibleDefs.find((d) => d.id === selectedId) ?? visibleDefs[0];
  const selectedLayout = draftElements[selectedDef.id];

  const handleSwitchProfile = useCallback((nextProfile: HudLayoutProfileKey) => {
    setActiveProfile(nextProfile);
    setDraftElements(hudLayoutStore.getProfileLayout(nextProfile).elements);
    setSelectedId(nextProfile === 'MOBILE' ? 'moveStick' : 'combatStatusHud');
  }, []);

  const updateSelected = useCallback(
    (patch: Partial<HudElementLayout>) => {
      setDraftElements((prev) => {
        const def =
          HUD_ELEMENT_DEFINITIONS.find((d) => d.id === selectedDef.id) ??
          selectedDef;
        const nextEl = clampHudElementLayout(
          { ...prev[def.id], ...patch },
          prev[def.id],
          def.allowHide
        );
        return {
          ...prev,
          [def.id]: nextEl,
        };
      });
    },
    [selectedDef]
  );

  const handleApplyPreset = useCallback(
    (presetId: HudPresetId) => {
      setDraftElements(buildHudPresetElements(activeProfile, presetId));
    },
    [activeProfile]
  );

  const handleSaveAndClose = useCallback(() => {
    hudLayoutStore.saveProfileLayout(activeProfile, draftElements);
    setSavedToast(true);
    window.setTimeout(() => {
      setSavedToast(false);
      onClose();
    }, 180);
  }, [activeProfile, draftElements, onClose]);

  const handleWidgetPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>, id: HudElementId) => {
      e.preventDefault();
      e.stopPropagation();
      setSelectedId(id);
      setDraggingId(id);
      e.currentTarget.setPointerCapture(e.pointerId);
      const current = draftElements[id];
      dragStateRef.current = {
        pointerId: e.pointerId,
        elementId: id,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startXPct: current.xPct,
        startYPct: current.yPct,
      };
    },
    [draftElements]
  );

  const handleWidgetPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const drag = dragStateRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;

      const deltaXPct = ((e.clientX - drag.startClientX) / rect.width) * 100;
      const deltaYPct = ((e.clientY - drag.startClientY) / rect.height) * 100;

      const rawX = drag.startXPct + deltaXPct;
      const rawY = drag.startYPct + deltaYPct;

      // Imán suave al centro (50%) para alinear barras centrales sin esfuerzo
      const snappedX = Math.abs(rawX - 50) < 1.2 ? 50 : rawX;
      const nextX = Math.min(HUD_MAX_X_PCT, Math.max(HUD_MIN_X_PCT, snappedX));
      const nextY = Math.min(HUD_MAX_Y_PCT, Math.max(HUD_MIN_Y_PCT, rawY));

      setDraftElements((prev) => ({
        ...prev,
        [drag.elementId]: {
          ...prev[drag.elementId],
          xPct: Math.round(nextX * 10) / 10,
          yPct: Math.round(nextY * 10) / 10,
        },
      }));
    },
    []
  );

  const handleWidgetPointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const drag = dragStateRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      dragStateRef.current = null;
      setDraggingId(null);
    },
    []
  );

  if (!isOpen) return null;

  return (
    <section
      role="dialog"
      aria-modal="true"
      aria-label="Editor interactivo de diseño de HUD"
      data-testid="hud-layout-editor-modal"
      className="pointer-events-auto fixed inset-0 z-[60] bg-[#02090d]/95 select-none overflow-hidden"
    >
      {/* Lienzo táctico interactivo a pantalla completa */}
      <div
        ref={canvasRef}
        className="relative w-full h-full overflow-hidden"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(45, 212, 191, 0.1) 1px, transparent 1px), linear-gradient(to bottom, rgba(45, 212, 191, 0.1) 1px, transparent 1px)',
          backgroundSize: '36px 36px',
        }}
      >
        {/* Guías sutiles de centro y zona segura */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-cyan-400/20"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-cyan-400/20"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-center opacity-35 px-4"
        >
          <Crosshair className="w-8 h-8 text-teal-300 mx-auto mb-1" />
          <p className="text-[11px] font-mono-tabular uppercase tracking-widest text-teal-200">
            Arrastra cada elemento para colocarlo donde te resulte más cómodo
          </p>
        </div>

        {/* Elementos arrastrables del HUD */}
        {visibleDefs.map((def) => {
          const layout = draftElements[def.id];
          const isSelected = selectedDef.id === def.id;
          const isDragging = draggingId === def.id;

          return (
            <div
              key={def.id}
              data-touch-combat-control="true"
              data-testid={`hud-editor-item-${def.id}`}
              onPointerDown={(e) => handleWidgetPointerDown(e, def.id)}
              onPointerMove={handleWidgetPointerMove}
              onPointerUp={handleWidgetPointerUp}
              onPointerCancel={handleWidgetPointerUp}
              style={{
                left: `${layout.xPct}%`,
                top: `${layout.yPct}%`,
                width: `${def.previewWidthPx}px`,
                height: `${def.previewHeightPx}px`,
                opacity: layout.visible ? layout.opacity : 0.28,
                transform: `translate(-50%, -50%) scale(${layout.scale})`,
                borderColor: isSelected ? '#fde047' : `${def.accentColor}99`,
                boxShadow: isSelected
                  ? '0 0 0 2px rgba(253, 224, 71, 0.55), 0 10px 28px rgba(0, 0, 0, 0.65)'
                  : '0 6px 18px rgba(0, 0, 0, 0.5)',
                touchAction: 'none',
              }}
              className={`absolute rounded-2xl border-2 backdrop-blur-md flex flex-col items-center justify-center p-2 text-center transition-shadow cursor-grab active:cursor-grabbing ${
                isDragging ? 'z-30' : isSelected ? 'z-20' : 'z-10'
              } ${
                layout.visible
                  ? 'bg-[#051820]/82'
                  : 'bg-slate-950/75 border-dashed'
              }`}
            >
              {/* Representación visual reconocible del elemento */}
              {def.id === 'moveStick' ? (
                <div className="w-16 h-16 rounded-full border-2 border-cyan-300/80 bg-cyan-950/50 flex items-center justify-center relative">
                  <div className="w-7 h-7 rounded-full bg-cyan-400/75 border border-cyan-100" />
                </div>
              ) : def.id === 'aimCluster' ? (
                <div className="flex items-center gap-2">
                  <div className="flex flex-col gap-1">
                    <span className="w-6 h-6 rounded-full border border-cyan-300/80 bg-cyan-950/80 text-[8px] font-bold text-cyan-200 flex items-center justify-center">
                      LSR
                    </span>
                    <span className="w-6 h-6 rounded-full border border-emerald-300/80 bg-emerald-950/80 text-[8px] font-bold text-emerald-200 flex items-center justify-center">
                      HAB
                    </span>
                  </div>
                  <div className="w-16 h-16 rounded-full border-2 border-amber-300/85 bg-amber-950/45 flex items-center justify-center">
                    <div className="w-7 h-7 rounded-full bg-amber-400/80 border border-amber-100" />
                  </div>
                </div>
              ) : def.id === 'minimapHud' ? (
                <div className="w-14 h-14 rounded-lg border border-teal-400/70 bg-[#041114] relative">
                  <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-teal-300" />
                  <span className="absolute left-3 top-3 w-1.5 h-1.5 rounded-full bg-rose-400" />
                </div>
              ) : (
                <Move
                  className="w-4 h-4 mb-0.5 shrink-0"
                  style={{ color: def.accentColor }}
                />
              )}

              <span className="mt-1 text-[10px] font-mono-tabular font-extrabold uppercase tracking-wider text-teal-50 leading-tight">
                {def.shortLabel}
              </span>
              <span className="text-[9px] font-mono-tabular text-teal-200/80">
                {Math.round(layout.scale * 100)}% · {layout.visible ? 'ON' : 'OCULTO'}
              </span>
            </div>
          );
        })}

        {/* Barra de Inspector compacta y móvil (se puede acoplar ARRIBA o ABAJO para no estorbar al arrastrar) */}
        <div
          className={`pointer-events-auto fixed left-1/2 -translate-x-1/2 z-40 w-[min(44rem,calc(100vw-0.75rem))] transition-all ${
            dockPosition === 'TOP'
              ? 'top-[max(0.4rem,env(safe-area-inset-top))]'
              : 'bottom-[max(0.4rem,env(safe-area-inset-bottom))]'
          }`}
        >
          <SciFiPanel
            variant="modal"
            className="p-2.5 sm:p-3.5 space-y-2 sm:space-y-2.5 border border-teal-400/55 shadow-[0_12px_40px_rgba(0,0,0,0.8)]"
          >
            {/* Fila 1: Título, cambio de perfil Móvil/PC, flip de posición y guardar/cerrar */}
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5 min-w-0">
                <Sliders className="w-4 h-4 text-amber-300 shrink-0" />
                <span className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-teal-50 truncate">
                  Editor HUD
                </span>

                <div className="inline-flex rounded-lg border border-teal-500/35 bg-[#031216] p-0.5 ml-1">
                  <button
                    type="button"
                    onClick={() => handleSwitchProfile('MOBILE')}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono-tabular font-bold cursor-pointer ${
                      activeProfile === 'MOBILE'
                        ? 'bg-teal-500/30 text-teal-50'
                        : 'text-teal-300/70 hover:text-teal-100'
                    }`}
                  >
                    <Smartphone className="w-3 h-3" />
                    <span>Móvil</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchProfile('DESKTOP')}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono-tabular font-bold cursor-pointer ${
                      activeProfile === 'DESKTOP'
                        ? 'bg-teal-500/30 text-teal-50'
                        : 'text-teal-300/70 hover:text-teal-100'
                    }`}
                  >
                    <Monitor className="w-3 h-3" />
                    <span>PC</span>
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setDockPosition((prev) =>
                      prev === 'TOP' ? 'BOTTOM' : 'TOP'
                    )
                  }
                  title={
                    dockPosition === 'TOP'
                      ? 'Mover barra de edición abajo'
                      : 'Mover barra de edición arriba'
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-teal-500/40 bg-[#051820] text-[10px] font-mono-tabular text-teal-200 hover:border-cyan-300 cursor-pointer"
                >
                  {dockPosition === 'TOP' ? (
                    <ArrowDownToLine className="w-3.5 h-3.5" />
                  ) : (
                    <ArrowUpToLine className="w-3.5 h-3.5" />
                  )}
                  <span className="hidden xs:inline">
                    {dockPosition === 'TOP' ? 'Bajar barra' : 'Subir barra'}
                  </span>
                </button>

                <SciFiButton
                  size="sm"
                  tone="amber"
                  onClick={() => handleApplyPreset('DEFAULT')}
                  title="Restablecer posiciones por defecto"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Restablecer</span>
                </SciFiButton>

                <SciFiButton
                  size="sm"
                  tone="rose"
                  onClick={onClose}
                  title="Cancelar sin guardar"
                >
                  <X className="w-3.5 h-3.5" />
                </SciFiButton>

                <SciFiButton
                  size="sm"
                  tone="mint"
                  onClick={handleSaveAndClose}
                  data-testid="hud-editor-save-btn"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{savedToast ? 'Guardado' : 'Guardar'}</span>
                </SciFiButton>
              </div>
            </div>

            {/* Fila 2: Controles del elemento seleccionado (Tamaño, Opacidad, Visibilidad) */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center pt-1.5 border-t border-teal-500/20 text-[11px]">
              <div className="sm:col-span-4 flex items-center justify-between sm:justify-start gap-2 min-w-0">
                <div className="min-w-0">
                  <div className="font-bold text-amber-200 truncate">
                    {selectedDef.label}
                  </div>
                  <div className="text-[10px] font-mono-tabular text-teal-300/75">
                    X: {Math.round(selectedLayout.xPct)}% · Y:{' '}
                    {Math.round(selectedLayout.yPct)}%
                  </div>
                </div>

                {selectedDef.allowHide && (
                  <button
                    type="button"
                    onClick={() =>
                      updateSelected({ visible: !selectedLayout.visible })
                    }
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[10px] font-mono-tabular font-bold shrink-0 cursor-pointer ${
                      selectedLayout.visible
                        ? 'border-emerald-400/60 bg-emerald-950/60 text-emerald-200'
                        : 'border-rose-400/60 bg-rose-950/60 text-rose-200'
                    }`}
                  >
                    {selectedLayout.visible ? (
                      <Eye className="w-3 h-3" />
                    ) : (
                      <EyeOff className="w-3 h-3" />
                    )}
                    <span>{selectedLayout.visible ? 'Visible' : 'Oculto'}</span>
                  </button>
                )}
              </div>

              <label className="sm:col-span-4 flex items-center gap-2 text-[10px] font-mono-tabular text-teal-100">
                <span className="shrink-0 w-12">Tamaño</span>
                <input
                  type="range"
                  min={HUD_MIN_SCALE}
                  max={HUD_MAX_SCALE}
                  step={0.05}
                  value={selectedLayout.scale}
                  onChange={(e) =>
                    updateSelected({ scale: Number(e.target.value) })
                  }
                  className="flex-1 accent-teal-400 cursor-pointer"
                />
                <span className="w-9 text-right text-cyan-200 font-bold">
                  {Math.round(selectedLayout.scale * 100)}%
                </span>
              </label>

              <label className="sm:col-span-4 flex items-center gap-2 text-[10px] font-mono-tabular text-teal-100">
                <span className="shrink-0 w-12">Opac.</span>
                <input
                  type="range"
                  min={HUD_MIN_OPACITY}
                  max={HUD_MAX_OPACITY}
                  step={0.05}
                  value={selectedLayout.opacity}
                  onChange={(e) =>
                    updateSelected({ opacity: Number(e.target.value) })
                  }
                  className="flex-1 accent-amber-400 cursor-pointer"
                />
                <span className="w-9 text-right text-amber-200 font-bold">
                  {Math.round(selectedLayout.opacity * 100)}%
                </span>
              </label>
            </div>

            {/* Fila 3: Presets rápidos en scroll horizontal limpio */}
            <div className="flex items-center gap-1.5 overflow-x-auto touch-scroll-x pt-1 border-t border-teal-500/15">
              <span className="text-[10px] font-mono-tabular uppercase tracking-wider text-teal-300/75 shrink-0">
                Preajustes:
              </span>
              {availablePresets.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleApplyPreset(preset.id)}
                  className="px-2 py-1 rounded-md border border-teal-500/35 bg-[#051820]/90 hover:border-amber-300/75 text-[10px] font-mono-tabular font-semibold text-teal-100 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </SciFiPanel>
        </div>
      </div>
    </section>
  );
};
