import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Database,
  FolderOpen,
  Globe,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  DEFAULT_FRONTIER_OFFLINE_PRESET,
  FRONTIER_OFFLINE_PRESET_BOUNDS,
  FRONTIER_WORLD_PRESETS,
  FrontierOfflinePersistenceError,
  OfflineFrontierRoom,
  defaultFrontierOfflinePersistence,
  generateRandomOfflineSeed,
  type FrontierCorruptWorldNotice,
  type FrontierOfflinePersistence,
  type FrontierOfflineWorldSummary,
  type FrontierWorldPreset,
} from '../frontier';
import { SciFiButton } from './SciFiUiKit';

interface FrontierOfflineModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly onEnterWorld: (room: OfflineFrontierRoom) => void;
  readonly persistence?: FrontierOfflinePersistence;
}

function formatDateTimeEs(tsMs: number): string {
  try {
    return new Date(tsMs).toLocaleString('es-ES', {
      day: '2-digit',
      month: '2-digit',
      year: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

export const FrontierOfflineModal: React.FC<FrontierOfflineModalProps> = ({
  isOpen,
  onClose,
  onEnterWorld,
  persistence = defaultFrontierOfflinePersistence,
}) => {
  const [worlds, setWorlds] = useState<FrontierOfflineWorldSummary[]>([]);
  const [corruptWorlds, setCorruptWorlds] = useState<FrontierCorruptWorldNotice[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Create form state
  const [worldName, setWorldName] = useState<string>('');
  const [seedInput, setSeedInput] = useState<string>(() => generateRandomOfflineSeed());
  const [preset, setPreset] = useState<FrontierWorldPreset>(DEFAULT_FRONTIER_OFFLINE_PRESET);

  // Explicit inline delete confirmation (never uses window.confirm)
  const [pendingDeleteWorldId, setPendingDeleteWorldId] = useState<string | null>(null);

  const refreshWorlds = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const result = await persistence.listWorlds();
      setWorlds(result.worlds);
      setCorruptWorlds(result.corruptWorlds);
    } catch (err) {
      if (err instanceof FrontierOfflinePersistenceError) {
        setErrorMessage(err.userMessage);
      } else {
        setErrorMessage('No se pudieron cargar los mundos locales desde IndexedDB.');
      }
    } finally {
      setIsLoading(false);
    }
  }, [persistence]);

  useEffect(() => {
    if (!isOpen) return;
    setPendingDeleteWorldId(null);
    void refreshWorlds();
  }, [isOpen, refreshWorlds]);

  if (!isOpen) return null;

  const handleCreateWorld = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = worldName.trim();
    if (!trimmedName) {
      setErrorMessage('Introduce un nombre para el nuevo mundo.');
      return;
    }

    setIsBusy(true);
    setErrorMessage(null);
    try {
      const room = await OfflineFrontierRoom.createNew(
        {
          name: trimmedName,
          seed: seedInput.trim() || generateRandomOfflineSeed(),
          preset,
        },
        { persistence }
      );
      setWorldName('');
      setSeedInput(generateRandomOfflineSeed());
      onEnterWorld(room);
    } catch (err) {
      if (err instanceof FrontierOfflinePersistenceError) {
        setErrorMessage(err.userMessage);
      } else {
        setErrorMessage('No se pudo crear el mundo en el almacenamiento local.');
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleContinueWorld = async (worldId: string) => {
    setIsBusy(true);
    setErrorMessage(null);
    try {
      const room = await OfflineFrontierRoom.openExisting(worldId, { persistence });
      onEnterWorld(room);
    } catch (err) {
      if (err instanceof FrontierOfflinePersistenceError) {
        setErrorMessage(err.userMessage);
      } else {
        setErrorMessage('No se pudo abrir el mundo seleccionado.');
      }
      await refreshWorlds();
    } finally {
      setIsBusy(false);
    }
  };

  const handleConfirmDelete = async (worldId: string) => {
    setIsBusy(true);
    setErrorMessage(null);
    try {
      await persistence.deleteWorld(worldId);
      setPendingDeleteWorldId(null);
      await refreshWorlds();
    } catch (err) {
      if (err instanceof FrontierOfflinePersistenceError) {
        setErrorMessage(err.userMessage);
      } else {
        setErrorMessage('No se pudo eliminar el mundo seleccionado.');
      }
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Gestor de Mundos Frontier Offline"
      data-testid="frontier-offline-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/82 backdrop-blur-sm p-3 sm:p-5"
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-teal-400/40 bg-[#041219] text-slate-100 shadow-2xl">
        {/* Cabecera */}
        <header className="flex items-center justify-between gap-3 border-b border-teal-500/25 bg-[#051a23] px-4 sm:px-6 py-3.5">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-cyan-400/50 bg-cyan-950/70 text-cyan-300">
              <Globe className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm sm:text-base font-black uppercase tracking-wider text-white">
                  FRONTIER OFFLINE
                </h2>
                <span className="rounded border border-cyan-400/40 bg-cyan-950/70 px-2 py-0.5 text-[10px] font-mono-tabular font-bold text-cyan-200">
                  INDEXEDDB LOCAL
                </span>
                <span className="rounded border border-slate-600/60 bg-slate-900/80 px-2 py-0.5 text-[10px] font-mono-tabular font-bold text-slate-400">
                  COOP DESACTIVADO
                </span>
              </div>
              <p className="text-xs text-teal-200/75 truncate">
                Mundos independientes guardados localmente en tu navegador sin servidores externos.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar gestor de Frontier Offline"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-teal-500/30 bg-[#031017] text-teal-200 hover:border-teal-300/70 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        {/* Cuerpo */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 scifi-scroll">
          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-rose-500/50 bg-rose-950/55 px-3.5 py-2.5 text-xs text-rose-100"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-300 mt-0.5" />
              <div className="flex-1">{errorMessage}</div>
            </div>
          )}

          {/* Crear nuevo mundo */}
          <form
            onSubmit={(e) => void handleCreateWorld(e)}
            className="rounded-xl border border-teal-500/30 bg-[#061b24]/85 p-4 space-y-3"
          >
            <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-emerald-300">
              <Plus className="h-4 w-4" />
              <span>Crear nuevo mundo Offline</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="block space-y-1">
                <span className="text-[11px] font-bold uppercase tracking-wider text-teal-200/80">
                  Nombre del mundo
                </span>
                <input
                  type="text"
                  value={worldName}
                  onChange={(e) => setWorldName(e.target.value)}
                  maxLength={80}
                  placeholder="Ej. Sector Helios IV"
                  data-testid="frontier-create-name-input"
                  className="w-full rounded-lg border border-teal-500/35 bg-[#031017] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-emerald-400 focus:outline-none"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-[11px] font-bold uppercase tracking-wider text-teal-200/80">
                  Semilla (Seed)
                </span>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={seedInput}
                    onChange={(e) => setSeedInput(e.target.value)}
                    maxLength={256}
                    placeholder="Semilla determinista"
                    data-testid="frontier-create-seed-input"
                    className="w-full min-w-0 rounded-lg border border-teal-500/35 bg-[#031017] px-3 py-2 font-mono-tabular text-xs text-cyan-100 placeholder:text-slate-500 focus:border-emerald-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setSeedInput(generateRandomOfflineSeed())}
                    title="Generar semilla aleatoria"
                    className="shrink-0 rounded-lg border border-teal-500/35 bg-[#051822] px-2.5 text-teal-200 hover:border-cyan-400 cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                  </button>
                </div>
              </label>

              <label className="block space-y-1">
                <span className="text-[11px] font-bold uppercase tracking-wider text-teal-200/80">
                  Tamaño del mundo
                </span>
                <select
                  value={preset}
                  onChange={(e) => setPreset(e.target.value as FrontierWorldPreset)}
                  data-testid="frontier-create-preset-select"
                  className="w-full rounded-lg border border-teal-500/35 bg-[#031017] px-3 py-2 text-xs text-white focus:border-emerald-400 focus:outline-none"
                >
                  {FRONTIER_WORLD_PRESETS.map((p) => (
                    <option key={p} value={p}>
                      {FRONTIER_OFFLINE_PRESET_BOUNDS[p].label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="flex items-center justify-end pt-1">
              <SciFiButton
                type="submit"
                size="sm"
                tone="mint"
                disabled={isBusy}
                data-testid="frontier-create-submit-btn"
              >
                <span>{isBusy ? 'Creando...' : 'Crear y entrar al mundo'}</span>
              </SciFiButton>
            </div>
          </form>

          {/* Lista de mundos guardados */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-cyan-200">
                <Database className="h-4 w-4" />
                <span>Mundos guardados ({worlds.length})</span>
              </div>
              <button
                type="button"
                onClick={() => void refreshWorlds()}
                disabled={isLoading || isBusy}
                className="inline-flex items-center gap-1.5 rounded-lg border border-teal-500/30 bg-[#051822] px-2.5 py-1 text-[11px] font-bold text-teal-200 hover:border-cyan-400 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${isLoading ? 'animate-spin' : ''}`} />
                <span>Actualizar</span>
              </button>
            </div>

            {isLoading && worlds.length === 0 ? (
              <div className="rounded-xl border border-teal-500/20 bg-[#04141c] p-6 text-center text-xs text-teal-300/75">
                Leyendo mundos locales desde IndexedDB...
              </div>
            ) : worlds.length === 0 ? (
              <div className="rounded-xl border border-dashed border-teal-500/30 bg-[#04141c]/70 p-6 text-center text-xs text-teal-200/75">
                No hay mundos Offline guardados todavía. Crea uno arriba para comenzar.
              </div>
            ) : (
              <div className="space-y-2.5">
                {worlds.map((w) => {
                  const isConfirmingDelete = pendingDeleteWorldId === w.worldId;
                  return (
                    <div
                      key={w.worldId}
                      data-testid={`frontier-world-card-${w.worldId}`}
                      className="rounded-xl border border-teal-500/30 bg-[#061821]/92 p-3.5 space-y-2.5"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-black text-white truncate">
                              {w.name}
                            </span>
                            <span className="rounded bg-teal-950/90 border border-teal-500/35 px-1.5 py-0.5 font-mono-tabular text-[10px] font-bold text-teal-200">
                              {w.preset}
                            </span>
                            <span className="rounded bg-slate-900 border border-slate-700 px-1.5 py-0.5 font-mono-tabular text-[10px] text-slate-300">
                              rev {w.worldRevision}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono-tabular text-[11px] text-teal-200/80">
                            <span>Seed: {w.seed}</span>
                            <span className="text-emerald-300 font-bold">Rango {w.colonyLevel}</span>
                            <span>Misiones: {w.completedMissionCount}</span>
                            <span>Estructuras: {w.structureCount}</span>
                            <span>Chunks mod.: {w.modifiedChunkCount}</span>
                            <span>Actualizado: {formatDateTimeEs(w.updatedAtMs)}</span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono-tabular text-[10px] text-slate-300/80">
                            <span>Aleación: {w.resources.alloy}</span>
                            <span>Energía: {w.resources.energy}</span>
                            <span>Cristal: {w.resources.crystal}</span>
                            <span>Minerales: {w.resources.minerals}</span>
                            <span>Biomasa: {w.resources.biomass}</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <SciFiButton
                            size="sm"
                            tone="mint"
                            disabled={isBusy}
                            onClick={() => void handleContinueWorld(w.worldId)}
                            data-testid={`frontier-continue-${w.worldId}`}
                          >
                            <FolderOpen className="h-3.5 w-3.5 mr-1 inline-block" />
                            <span>Continuar</span>
                          </SciFiButton>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              setPendingDeleteWorldId(isConfirmingDelete ? null : w.worldId)
                            }
                            data-testid={`frontier-delete-trigger-${w.worldId}`}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-950/45 px-2.5 py-2 text-xs font-bold text-rose-200 hover:bg-rose-900/60 cursor-pointer disabled:opacity-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Eliminar</span>
                          </button>
                        </div>
                      </div>

                      {isConfirmingDelete && (
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-rose-400/55 bg-rose-950/70 px-3 py-2 text-xs text-rose-100">
                          <span>
                            ¿Eliminar permanentemente <strong>{w.name}</strong> y todos sus chunks
                            guardados? No afectará a los demás mundos.
                          </span>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setPendingDeleteWorldId(null)}
                              className="rounded-lg border border-slate-500/60 bg-slate-900/80 px-2.5 py-1 text-[11px] font-bold text-slate-200 hover:bg-slate-800 cursor-pointer"
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleConfirmDelete(w.worldId)}
                              data-testid={`frontier-delete-confirm-${w.worldId}`}
                              className="rounded-lg border border-rose-400 bg-rose-600 px-2.5 py-1 text-[11px] font-black text-white hover:bg-rose-500 cursor-pointer"
                            >
                              Confirmar eliminación
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Aislamiento de mundos corruptos */}
          {corruptWorlds.length > 0 && (
            <section className="rounded-xl border border-amber-500/45 bg-amber-950/35 p-3.5 space-y-2">
              <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-amber-200">
                <AlertTriangle className="h-4 w-4" />
                <span>Registros dañados aislados ({corruptWorlds.length})</span>
              </div>
              <p className="text-[11px] text-amber-100/80">
                Estos registros presentaron datos corruptos y se aislaron para proteger el resto de tus mundos.
              </p>
              <div className="space-y-1.5">
                {corruptWorlds.map((cw) => (
                  <div
                    key={cw.worldId}
                    className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-[#1a1308]/80 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-mono-tabular font-bold text-amber-200">
                        {cw.worldId}
                      </span>
                      <span className="ml-2 text-amber-100/75">{cw.reason}</span>
                    </div>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleConfirmDelete(cw.worldId)}
                      className="shrink-0 rounded-lg border border-rose-400/50 bg-rose-950/70 px-2.5 py-1 text-[11px] font-bold text-rose-200 hover:bg-rose-900/70 cursor-pointer"
                    >
                      Purgar registro
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
};
