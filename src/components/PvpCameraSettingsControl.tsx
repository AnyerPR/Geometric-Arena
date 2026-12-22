import React, { useEffect, useRef, useState } from 'react';
import { Camera, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import { usePvpCameraZoom } from '../game/systems/PvpCameraSettings';
import { SciFiButton, SciFiPanel } from './SciFiUiKit';

interface PvpCameraSettingsControlProps {
  readonly variant?: 'settings' | 'popover';
  readonly className?: string;
}

export const PvpCameraSettingsControl: React.FC<
  PvpCameraSettingsControlProps
> = ({ variant = 'settings', className = '' }) => {
  const {
    zoom,
    setZoom,
    adjustZoom,
    resetZoom,
    defaultZoom,
    minZoom,
    maxZoom,
    step,
    presets,
  } = usePvpCameraZoom();
  const [popoverOpen, setPopoverOpen] = useState(false);
  const popoverContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!popoverOpen || typeof document === 'undefined') return;
    const handleOutsidePointer = (event: PointerEvent) => {
      if (
        popoverContainerRef.current &&
        !popoverContainerRef.current.contains(event.target as Node)
      ) {
        setPopoverOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPopoverOpen(false);
      }
    };
    document.addEventListener('pointerdown', handleOutsidePointer);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handleOutsidePointer);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [popoverOpen]);

  const controlsBody = (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Camera className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
          <span className="text-xs font-extrabold uppercase tracking-wider text-cyan-200 truncate">
            Cámara PVP
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span
            className="px-2 py-0.5 rounded bg-[#041016] border border-cyan-400/45 font-mono-tabular text-[11px] font-bold text-cyan-200"
            data-testid="pvp-camera-zoom-value"
          >
            {zoom.toFixed(2)}x
          </span>
          {Math.abs(zoom - defaultZoom) > 0.005 && (
            <button
              type="button"
              onClick={resetZoom}
              title={`Restablecer al zoom por defecto (${defaultZoom.toFixed(2)}x)`}
              className="p-1 rounded-md border border-teal-500/35 bg-[#051821] text-teal-200 hover:border-cyan-300/70 hover:text-cyan-100 cursor-pointer"
              data-testid="pvp-camera-zoom-reset-btn"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Slider + botones rápidos Alejar / Acercar */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => adjustZoom(-0.04)}
          disabled={zoom <= minZoom}
          aria-label="Alejar cámara PVP"
          title="Alejar cámara PVP (más campo de visión)"
          className="p-1.5 rounded-lg border border-teal-500/35 bg-[#04141b] text-teal-100 hover:border-cyan-300/70 disabled:opacity-35 cursor-pointer shrink-0"
          data-testid="pvp-camera-zoom-out-btn"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>

        <div className="flex-1 flex flex-col gap-0.5">
          <input
            type="range"
            min={minZoom}
            max={maxZoom}
            step={step}
            value={zoom}
            onChange={(e) => setZoom(Number.parseFloat(e.target.value))}
            aria-label="Zoom de cámara en modo PVP"
            data-testid="pvp-camera-zoom-slider"
            className="w-full accent-cyan-400 cursor-pointer h-1.5 bg-slate-800 rounded-lg"
          />
          <div className="flex justify-between text-[9px] font-mono-tabular text-teal-300/70 px-0.5">
            <span>Alejada ({minZoom.toFixed(2)}x)</span>
            <span>Cercana ({maxZoom.toFixed(2)}x)</span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => adjustZoom(0.04)}
          disabled={zoom >= maxZoom}
          aria-label="Acercar cámara PVP"
          title="Acercar cámara PVP"
          className="p-1.5 rounded-lg border border-teal-500/35 bg-[#04141b] text-teal-100 hover:border-cyan-300/70 disabled:opacity-35 cursor-pointer shrink-0"
          data-testid="pvp-camera-zoom-in-btn"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Presets tácticos */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
        {presets.map((preset) => {
          const isActive = Math.abs(zoom - preset.zoom) <= 0.015;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => setZoom(preset.zoom)}
              data-testid={`pvp-camera-preset-${preset.id.toLowerCase()}`}
              className={`px-2 py-1.5 rounded-lg border text-[10px] font-mono-tabular font-bold transition-colors cursor-pointer ${
                isActive
                  ? 'bg-cyan-950/85 border-cyan-300/80 text-cyan-100 shadow-[0_0_12px_rgba(34,211,238,0.2)]'
                  : 'bg-[#041319]/90 border-teal-500/25 text-teal-200/80 hover:border-cyan-400/50 hover:text-cyan-100'
              }`}
            >
              <div>{preset.label}</div>
              <div className="text-[9px] opacity-75">
                {preset.zoom.toFixed(2)}x
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );

  if (variant === 'settings') {
    return (
      <div
        className={`rounded-xl border border-cyan-400/40 bg-cyan-950/20 p-3 space-y-2 ${className}`}
        data-testid="pvp-camera-settings-card"
      >
        {controlsBody}
        <p className="text-[10px] text-teal-200/70 leading-snug">
          Aplica a PVP Online y PVP vs CPU. También puedes ajustarla en vivo durante la partida con el botón de cámara o Ctrl + Rueda.
        </p>
      </div>
    );
  }

  // Variante popover compacta para la barra superior durante partidas PVP
  return (
    <div ref={popoverContainerRef} className={`relative ${className}`}>
      <SciFiButton
        size="sm"
        tone={popoverOpen ? 'amber' : 'mint'}
        onClick={() => setPopoverOpen((prev) => !prev)}
        aria-label="Configurar cámara PVP"
        aria-expanded={popoverOpen}
        title={`Ajustar zoom de cámara PVP (${zoom.toFixed(2)}x)`}
        data-testid="pvp-camera-popover-toggle-btn"
      >
        <Camera className="w-3.5 h-3.5" />
        <span className="hidden md:inline font-mono-tabular">
          {zoom.toFixed(2)}x
        </span>
      </SciFiButton>

      {popoverOpen && (
        <SciFiPanel
          variant="modal"
          className="fixed sm:absolute right-2 sm:right-0 top-12 sm:top-full sm:mt-2 z-50 w-[min(20rem,calc(100vw-1rem))] p-3.5 shadow-2xl"
          data-testid="pvp-camera-popover-panel"
        >
          {controlsBody}
        </SciFiPanel>
      )}
    </div>
  );
};
