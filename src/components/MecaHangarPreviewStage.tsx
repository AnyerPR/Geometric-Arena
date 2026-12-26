import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MecaPurchaseItemKind } from '../../shared/meca/MecaPersistence';
import type { MecaResolvedCombatProfile } from '../../shared/meca/MecaTypes';
import type { EvolutionDefinitionSpec } from '../../shared/types/SimulationTypes';
import {
  getMecaItemAnimationDescriptor,
  renderMecaComponentShowcaseFrame,
  renderMecaHangarVehicleFrame,
} from '../game/rendering/MecaHangarCanvasRenderer';
import {
  MECA_MARKET_UI_ASSETS,
  MecaHudIcon,
} from './MecaMarketUiAssets';

export type MecaHangarStageMode = 'VEHICLE' | 'PART';
export type MecaPreviewComparisonMode = 'PROJECTED' | 'CURRENT';

export interface MecaHangarPreviewStageProps {
  readonly profile: MecaResolvedCombatProfile;
  readonly evolution: EvolutionDefinitionSpec;
  readonly skinId?: string | null;
  readonly selectedItemKind: MecaPurchaseItemKind;
  readonly selectedItemId: string;
  readonly selectedItemName: string;
  readonly selectedSlotId: string | null;
  readonly selectedSlotLabel: string | null;
  readonly stageMode: MecaHangarStageMode;
  readonly previewViewMode: MecaPreviewComparisonMode;
  readonly isRotating: boolean;
  readonly demoTriggerSeq: number;
  readonly resetAngleSeq: number;
  readonly showSlotAnchors: boolean;
  readonly holographicSlotIds: ReadonlySet<string>;
  readonly isChassisHolographic: boolean;
  readonly isSelectedItemOwned: boolean;
  readonly isSelectedAlreadyInstalled: boolean;
  readonly statusBannerText: string | null;
  readonly statusBannerTone: 'holo' | 'warn' | 'installed';
  readonly canNavigate: boolean;
  readonly onStepItem: (direction: -1 | 1) => void;
  readonly filteredPositionLabel: string | null;
}

const DEFAULT_ANGLE_RAD = -0.34;
const AUTO_ROTATION_RAD_PER_MS = 0.00042;
const TRANSITION_DURATION_MS = 420;

export const MecaHangarPreviewStage: React.FC<MecaHangarPreviewStageProps> = ({
  profile,
  evolution,
  skinId = null,
  selectedItemKind,
  selectedItemId,
  selectedItemName,
  selectedSlotId,
  selectedSlotLabel,
  stageMode,
  previewViewMode,
  isRotating,
  demoTriggerSeq,
  resetAngleSeq,
  showSlotAnchors,
  holographicSlotIds,
  isChassisHolographic,
  isSelectedItemOwned,
  isSelectedAlreadyInstalled,
  statusBannerText,
  statusBannerTone,
  canNavigate,
  onStepItem,
  filteredPositionLabel,
}) => {
  const [reducedMotion, setReducedMotion] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sizeRef = useRef<{ width: number; height: number }>({ width: 520, height: 340 });

  // Estado mutable de animación fuera de React para mantener 60 FPS sin re-renders
  const animRef = useRef<{
    angleRad: number;
    lastFrameMs: number;
    elapsedMs: number;
    demoBurstTimeMs: number;
    transitionStartMs: number;
    dragging: boolean;
    lastPointerX: number;
  }>({
    angleRad: DEFAULT_ANGLE_RAD,
    lastFrameMs: 0,
    elapsedMs: 0,
    demoBurstTimeMs: -9999,
    transitionStartMs: 0,
    dragging: false,
    lastPointerX: 0,
  });

  const latestPropsRef = useRef({
    profile,
    evolution,
    skinId,
    selectedItemKind,
    selectedItemId,
    selectedSlotId,
    selectedSlotLabel,
    showSlotAnchors,
    holographicSlotIds,
    isChassisHolographic,
    isSelectedItemOwned,
    stageMode,
    isRotating,
    reducedMotion,
    previewViewMode,
  });

  latestPropsRef.current = {
    profile,
    evolution,
    skinId,
    selectedItemKind,
    selectedItemId,
    selectedSlotId,
    selectedSlotLabel,
    showSlotAnchors,
    holographicSlotIds,
    isChassisHolographic,
    isSelectedItemOwned,
    stageMode,
    isRotating,
    reducedMotion,
    previewViewMode,
  };

  const animDescriptor = useMemo(
    () => getMecaItemAnimationDescriptor(selectedItemKind, selectedItemId),
    [selectedItemKind, selectedItemId]
  );

  // Detectar preferencia del sistema prefers-reduced-motion
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    setReducedMotion(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const drawSingleFrame = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { width, height } = sizeRef.current;
    if (width <= 0 || height <= 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(width * dpr);
    const targetH = Math.round(height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const props = latestPropsRef.current;
    const anim = animRef.current;
    const transitionProgress = Math.min(
      1,
      Math.max(0, (anim.elapsedMs - anim.transitionStartMs) / TRANSITION_DURATION_MS)
    );

    if (props.stageMode === 'PART') {
      renderMecaComponentShowcaseFrame({
        ctx,
        width,
        height,
        timeMs: anim.elapsedMs,
        demoBurstTimeMs: anim.demoBurstTimeMs,
        transitionProgress,
        angleRad: anim.angleRad,
        itemKind: props.selectedItemKind,
        itemId: props.selectedItemId,
        evolution: props.evolution,
        skinId: props.skinId,
        isHolographic: !props.isSelectedItemOwned,
        reducedMotion: props.reducedMotion,
      });
    } else {
      renderMecaHangarVehicleFrame({
        ctx,
        width,
        height,
        timeMs: anim.elapsedMs,
        demoBurstTimeMs: anim.demoBurstTimeMs,
        transitionProgress,
        vehicleAngleRad: anim.angleRad,
        profile: props.profile,
        evolution: props.evolution,
        skinId: props.skinId,
        selectedSlotId:
          props.previewViewMode === 'PROJECTED' ? props.selectedSlotId : null,
        selectedSlotLabel:
          props.previewViewMode === 'PROJECTED' ? props.selectedSlotLabel : null,
        showSlotAnchors: props.showSlotAnchors,
        holographicSlotIds:
          props.previewViewMode === 'PROJECTED'
            ? props.holographicSlotIds
            : new Set<string>(),
        isChassisHolographic:
          props.previewViewMode === 'PROJECTED' ? props.isChassisHolographic : false,
        reducedMotion: props.reducedMotion,
      });
    }

    ctx.restore();
  }, []);

  // Transición suave al cambiar de ítem o modo
  useEffect(() => {
    animRef.current.transitionStartMs = animRef.current.elapsedMs;
    animRef.current.demoBurstTimeMs = animRef.current.elapsedMs;
    if (reducedMotion) drawSingleFrame();
  }, [selectedItemKind, selectedItemId, previewViewMode, stageMode, reducedMotion, drawSingleFrame]);

  // Pulso manual de demostración desde el panel
  useEffect(() => {
    if (demoTriggerSeq === 0) return;
    animRef.current.demoBurstTimeMs = animRef.current.elapsedMs;
    if (reducedMotion) {
      animRef.current.elapsedMs += 260;
      drawSingleFrame();
    }
  }, [demoTriggerSeq, reducedMotion, drawSingleFrame]);

  // Restablecer orientación del vehículo
  useEffect(() => {
    if (resetAngleSeq === 0) return;
    animRef.current.angleRad = DEFAULT_ANGLE_RAD;
    drawSingleFrame();
  }, [resetAngleSeq, drawSingleFrame]);

  // Ajuste de resolución nítida ante redimensionamiento
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        sizeRef.current = {
          width: Math.floor(rect.width),
          height: Math.floor(rect.height),
        };
        drawSingleFrame();
      }
    };

    updateSize();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateSize);
      ro.observe(el);
      return () => ro.disconnect();
    }

    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, [drawSingleFrame]);

  // Bucle requestAnimationFrame con pausa en pestaña oculta y limpieza estricta al desmontar
  useEffect(() => {
    if (reducedMotion) {
      drawSingleFrame();
      return;
    }

    let rafId: number | null = null;
    let isDisposed = false;

    const tick = (nowMs: number) => {
      if (isDisposed) return;

      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        rafId = null;
        return;
      }

      const anim = animRef.current;
      const dtMs =
        anim.lastFrameMs > 0 ? Math.min(50, Math.max(0, nowMs - anim.lastFrameMs)) : 16.6;
      anim.lastFrameMs = nowMs;
      anim.elapsedMs += dtMs;

      if (latestPropsRef.current.isRotating && !anim.dragging) {
        anim.angleRad += dtMs * AUTO_ROTATION_RAD_PER_MS;
      }

      drawSingleFrame();
      rafId = window.requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (isDisposed || rafId !== null) return;
      animRef.current.lastFrameMs = 0;
      rafId = window.requestAnimationFrame(tick);
    };

    const stopLoop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        stopLoop();
      } else {
        startLoop();
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
      startLoop();
    }

    return () => {
      isDisposed = true;
      stopLoop();
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [reducedMotion, drawSingleFrame]);

  useEffect(() => {
    if (reducedMotion) {
      drawSingleFrame();
    }
  }, [
    reducedMotion,
    drawSingleFrame,
    profile,
    evolution,
    skinId,
    selectedItemKind,
    selectedItemId,
    selectedSlotId,
    showSlotAnchors,
    previewViewMode,
    stageMode,
    holographicSlotIds,
    isChassisHolographic,
  ]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    animRef.current.dragging = true;
    animRef.current.lastPointerX = e.clientX;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture is unsupported
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!animRef.current.dragging) return;
    const dx = e.clientX - animRef.current.lastPointerX;
    animRef.current.lastPointerX = e.clientX;
    animRef.current.angleRad += dx * 0.011;
    if (reducedMotion) {
      drawSingleFrame();
    }
  };

  const handlePointerUp = () => {
    animRef.current.dragging = false;
  };

  return (
    <div
      ref={containerRef}
      data-testid="meca-hangar-preview-stage"
      className="relative flex-1 w-full min-h-[260px] sm:min-h-[340px] lg:min-h-0 overflow-hidden bg-[#02090e]"
    >
      <canvas
        ref={canvasRef}
        data-testid="meca-hangar-canvas"
        aria-label={`Presentación animada de ${selectedItemName}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="block w-full h-full cursor-grab active:cursor-grabbing touch-none"
      />

      {/* Overlay superior discreto: ítem activo + acción en curso */}
      <div className="pointer-events-none absolute top-3 left-3 right-3 flex items-start justify-between gap-2">
        <div className="max-w-[78%] rounded-lg border border-teal-500/30 bg-[#020d12]/85 backdrop-blur-xs px-2.5 py-1.5 space-y-0.5">
          <div className="text-xs font-extrabold text-white truncate">
            {selectedItemName}
          </div>
          <div className="text-[11px] text-cyan-200/90 leading-tight truncate">
            {stageMode === 'PART'
              ? animDescriptor?.demoLabel ?? 'Presentación de módulo'
              : previewViewMode === 'CURRENT'
              ? 'Configuración equipada actual'
              : animDescriptor?.demoLabel ?? 'Simulación de vehículo'}
          </div>
        </div>

        {filteredPositionLabel && (
          <div className="rounded-md border border-teal-500/30 bg-[#020d12]/85 px-2 py-1 font-mono tabular-nums text-[11px] font-bold text-teal-100">
            {filteredPositionLabel}
          </div>
        )}
      </div>

      {/* Navegación lateral discreta Anterior / Siguiente */}
      {canNavigate && (
        <>
          <button
            type="button"
            aria-label="Ítem anterior del catálogo"
            data-testid="meca-preview-nav-prev"
            onClick={() => onStepItem(-1)}
            className="absolute left-2.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-lg border border-teal-500/35 bg-[#031319]/85 hover:bg-cyan-500/20 hover:border-cyan-300/75 inline-flex items-center justify-center transition-colors"
          >
            <MecaHudIcon src={MECA_MARKET_UI_ASSETS.navPrev} size={13} />
          </button>
          <button
            type="button"
            aria-label="Ítem siguiente del catálogo"
            data-testid="meca-preview-nav-next"
            onClick={() => onStepItem(1)}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-lg border border-teal-500/35 bg-[#031319]/85 hover:bg-cyan-500/20 hover:border-cyan-300/75 inline-flex items-center justify-center transition-colors"
          >
            <MecaHudIcon src={MECA_MARKET_UI_ASSETS.navNext} size={13} />
          </button>
        </>
      )}

      {/* Aviso inferior de proyección holográfica / estado de posesión */}
      {statusBannerText && (
        <div className="pointer-events-none absolute bottom-2.5 left-3 right-3 flex justify-center">
          <div
            data-testid="meca-hangar-projection-status"
            className={`max-w-full rounded-lg border px-2.5 py-1 text-[11px] font-semibold leading-snug text-center backdrop-blur-xs ${
              statusBannerTone === 'warn'
                ? 'border-rose-400/60 bg-rose-950/85 text-rose-100'
                : statusBannerTone === 'installed'
                ? 'border-emerald-400/55 bg-emerald-950/85 text-emerald-100'
                : 'border-cyan-400/55 bg-[#042230]/88 text-cyan-100'
            }`}
          >
            {statusBannerText}
            {!isSelectedItemOwned && !isSelectedAlreadyInstalled && (
              <span className="text-amber-200 font-bold"> · No poseído</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
