import React, { useEffect, useState } from 'react';
import { Activity, X } from 'lucide-react';
import {
  pvpClientService,
  type PvpConnectionQuality,
  type PvpNetworkDiagnosticsSnapshot,
} from '../network/PvpClientService';

interface PvpNetworkDiagnosticsPanelProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

const QUALITY_STYLES: Readonly<
  Record<PvpConnectionQuality, { label: string; badgeClass: string }>
> = {
  EXCELLENT: {
    label: 'ÓPTIMA',
    badgeClass: 'border-emerald-400/60 bg-emerald-950/75 text-emerald-200',
  },
  GOOD: {
    label: 'ESTABLE',
    badgeClass: 'border-cyan-400/60 bg-cyan-950/75 text-cyan-200',
  },
  FAIR: {
    label: 'VARIABLE',
    badgeClass: 'border-amber-400/60 bg-amber-950/75 text-amber-200',
  },
  POOR: {
    label: 'INESTABLE',
    badgeClass: 'border-rose-400/60 bg-rose-950/75 text-rose-200',
  },
  OFFLINE: {
    label: 'SIN RED',
    badgeClass: 'border-slate-500/60 bg-slate-900/80 text-slate-300',
  },
};

/**
 * Panel opcional de diagnóstico de red en tiempo real para PVP Online.
 * Oculto por defecto; cuando está cerrado no se suscribe ni genera re-renders.
 */
export const PvpNetworkDiagnosticsPanel: React.FC<PvpNetworkDiagnosticsPanelProps> =
  React.memo(({ open, onClose }) => {
    const [diag, setDiag] = useState<PvpNetworkDiagnosticsSnapshot>(() =>
      pvpClientService.getDiagnostics()
    );

    useEffect(() => {
      if (!open) return;
      return pvpClientService.subscribeDiagnostics((next) => {
        setDiag(next);
      });
    }, [open]);

    if (!open) return null;

    const qualityMeta = QUALITY_STYLES[diag.quality];

    return (
      <aside
        className="pointer-events-auto fixed top-14 right-2 sm:right-4 z-40 w-[260px] sm:w-[292px] rounded-xl border border-teal-400/45 bg-[#031016]/92 backdrop-blur-md shadow-[0_12px_32px_rgba(0,0,0,0.65)] p-2.5 text-[10px] sm:text-[11px] font-mono-tabular text-teal-100 select-none"
        data-testid="pvp-network-diagnostics-panel"
      >
        <div className="flex items-center justify-between gap-2 pb-1.5 mb-1.5 border-b border-teal-500/30">
          <div className="flex items-center gap-1.5 font-extrabold uppercase tracking-wider text-cyan-200">
            <Activity className="w-3.5 h-3.5 text-cyan-300" />
            <span>RED PVP · DIAG</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span
              className={`px-1.5 py-0.5 rounded border text-[9px] font-bold uppercase ${qualityMeta.badgeClass}`}
            >
              {qualityMeta.label}
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar diagnóstico de red"
              className="p-0.5 rounded hover:bg-teal-900/60 text-teal-300 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-x-3 gap-y-1 leading-tight">
          <div className="flex justify-between">
            <span className="text-teal-300/75">Ping RTT</span>
            <span className="font-bold text-white">{diag.pingMs} ms</span>
          </div>
          <div className="flex justify-between">
            <span className="text-teal-300/75">Jitter</span>
            <span className="font-bold text-cyan-200">{diag.jitterMs} ms</span>
          </div>
          <div className="flex justify-between">
            <span className="text-teal-300/75">RTT min/max</span>
            <span className="text-teal-100/90">
              {diag.minPingMs}/{diag.maxPingMs}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-teal-300/75">FPS Cliente</span>
            <span className="font-bold text-emerald-300">{diag.clientFps}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-teal-300/75">Tick Srv</span>
            <span className="font-bold text-teal-100">
              {diag.serverTickHz} Hz
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-teal-300/75">Rx Estado</span>
            <span className="font-bold text-teal-100">
              {diag.stateReceiveHz} Hz
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-teal-300/75">Interp Rival</span>
            <span className="text-teal-100/90">
              {diag.remoteInterpDelayMs} ms
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-teal-300/75">Cola Inputs</span>
            <span className="text-teal-100/90">{diag.pendingInputsCount}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-teal-300/75">Desc. Viejos</span>
            <span
              className={
                diag.staleInputsDiscarded > 0
                  ? 'font-bold text-amber-300'
                  : 'text-teal-100/90'
              }
            >
              {diag.staleInputsDiscarded}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-teal-300/75">Freno Seguro</span>
            <span
              className={
                diag.inputTimeoutStops > 0
                  ? 'font-bold text-amber-300'
                  : 'text-teal-100/90'
              }
            >
              {diag.inputTimeoutStops}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-teal-300/75">Correcciones</span>
            <span className="text-teal-100/90">
              {diag.positionCorrections} ({diag.hardSnaps} snap)
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-teal-300/75">Últ. Ajuste</span>
            <span className="text-teal-100/90">{diag.lastCorrectionPx} px</span>
          </div>
          <div className="flex justify-between col-span-2 pt-1 mt-0.5 border-t border-teal-500/20">
            <span className="text-teal-300/75">Caídas / Reconexiones</span>
            <span className="font-bold text-cyan-100">
              {diag.disconnectCount} / {diag.reconnectCount}
            </span>
          </div>
        </div>
      </aside>
    );
  });

PvpNetworkDiagnosticsPanel.displayName = 'PvpNetworkDiagnosticsPanel';
