import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Compass,
  Crosshair,
  LocateFixed,
  MapPin,
  Navigation,
  Radar,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  FRONTIER_OFFLINE_LIMITS,
  getPoiVisualSpec,
  type FrontierNavigationWaypoint,
  type OfflinePoiNode,
  type SectorMapChunkEntry,
  type SectorMapOverview,
} from '../frontier';
import {
  FrontierPoiGlyph,
  FrontierResourceCostChip,
  FrontierStructureGlyph,
} from './FrontierVisualGlyphs';

export interface FrontierSectorMapModalProps {
  readonly overview: SectorMapOverview;
  readonly activeWaypoint: FrontierNavigationWaypoint | null;
  readonly onSetWaypoint: (waypoint: FrontierNavigationWaypoint | null) => void;
  readonly onClose: () => void;
}

type MapSelection =
  | { readonly kind: 'POI'; readonly poiId: string }
  | { readonly kind: 'CHUNK'; readonly chunkKey: string };

const BASE_CELL_PX = 82;
const MIN_MAP_ZOOM = 0.55;
const MAX_MAP_ZOOM = 2.1;

function formatPoiRewardEntries(
  poi: OfflinePoiNode
): ReadonlyArray<{ readonly key: string; readonly amount: number }> {
  const entries: Array<{ key: string; amount: number }> = [];
  const r = poi.reward;
  if (r.minerals && r.minerals > 0) entries.push({ key: 'minerals', amount: r.minerals });
  if (r.alloy && r.alloy > 0) entries.push({ key: 'alloy', amount: r.alloy });
  if (r.crystal && r.crystal > 0) entries.push({ key: 'crystal', amount: r.crystal });
  if (r.biomass && r.biomass > 0) entries.push({ key: 'biomass', amount: r.biomass });
  if (r.energy && r.energy > 0) entries.push({ key: 'energy', amount: r.energy });
  if (r.custom) {
    for (const [k, qty] of Object.entries(r.custom)) {
      if (qty > 0) entries.push({ key: k, amount: qty });
    }
  }
  return entries;
}

export const FrontierSectorMapModal: React.FC<FrontierSectorMapModalProps> = ({
  overview,
  activeWaypoint,
  onSetWaypoint,
  onClose,
}) => {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [viewSize, setViewSize] = useState<{ readonly w: number; readonly h: number }>({
    w: 640,
    h: 400,
  });

  const playerChunkX = overview.playerX / FRONTIER_OFFLINE_LIMITS.CHUNK_SIZE_PX;
  const playerChunkY = overview.playerY / FRONTIER_OFFLINE_LIMITS.CHUNK_SIZE_PX;

  const [panChunk, setPanChunk] = useState<{ readonly x: number; readonly y: number }>({
    x: playerChunkX,
    y: playerChunkY,
  });
  const [zoom, setZoom] = useState<number>(1.0);
  const [selection, setSelection] = useState<MapSelection>(() => {
    const activePoi = activeWaypoint?.poiId
      ? overview.discoveredPois.find((p) => p.poiId === activeWaypoint.poiId)
      : null;
    if (activePoi) return { kind: 'POI', poiId: activePoi.poiId };
    const nearestUnclaimed = overview.discoveredPois
      .filter((p) => p.status !== 'CLAIMED')
      .sort(
        (a, b) =>
          Math.hypot(a.globalX - overview.playerX, a.globalY - overview.playerY) -
          Math.hypot(b.globalX - overview.playerX, b.globalY - overview.playerY)
      )[0];
    if (nearestUnclaimed) return { kind: 'POI', poiId: nearestUnclaimed.poiId };
    return { kind: 'CHUNK', chunkKey: overview.playerChunkKey };
  });

  const dragStateRef = useRef<{
    active: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    originPanX: number;
    originPanY: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setViewSize({ w: Math.round(rect.width), h: Math.round(rect.height) });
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
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const cellPx = BASE_CELL_PX * zoom;
  const worldToScreen = (wx: number, wy: number) => ({
    sx: viewSize.w / 2 + (wx / FRONTIER_OFFLINE_LIMITS.CHUNK_SIZE_PX - panChunk.x) * cellPx,
    sy: viewSize.h / 2 + (wy / FRONTIER_OFFLINE_LIMITS.CHUNK_SIZE_PX - panChunk.y) * cellPx,
  });

  const chunkByKey = useMemo(() => {
    const map = new Map<string, SectorMapChunkEntry>();
    for (const c of overview.discoveredChunks) {
      map.set(c.chunkKey, c);
    }
    return map;
  }, [overview.discoveredChunks]);

  const poiById = useMemo(() => {
    const map = new Map<string, OfflinePoiNode>();
    for (const p of overview.discoveredPois) {
      map.set(p.poiId, p);
    }
    return map;
  }, [overview.discoveredPois]);

  const selectedPoi = selection.kind === 'POI' ? (poiById.get(selection.poiId) ?? null) : null;
  const selectedChunk =
    selection.kind === 'CHUNK'
      ? (chunkByKey.get(selection.chunkKey) ?? null)
      : selectedPoi
        ? (chunkByKey.get(selectedPoi.chunkKey) ?? null)
        : null;

  const sortedDiscoveredPois = useMemo(() => {
    return [...overview.discoveredPois].sort((a, b) => {
      if (a.status !== b.status) return a.status === 'CLAIMED' ? 1 : -1;
      const da = Math.hypot(a.globalX - overview.playerX, a.globalY - overview.playerY);
      const db = Math.hypot(b.globalX - overview.playerX, b.globalY - overview.playerY);
      return da - db;
    });
  }, [overview.discoveredPois, overview.playerX, overview.playerY]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement | null)?.closest('button')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      active: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originPanX: panChunk.x,
      originPanY: panChunk.y,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || !drag.active || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (Math.hypot(dx, dy) > 4) {
      drag.moved = true;
    }
    setPanChunk({
      x: drag.originPanX - dx / cellPx,
      y: drag.originPanY - dy / cellPx,
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (drag && drag.pointerId === e.pointerId) {
      dragStateRef.current = null;
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const step = e.deltaY > 0 ? -0.14 : 0.14;
    setZoom((z) => Math.max(MIN_MAP_ZOOM, Math.min(MAX_MAP_ZOOM, Math.round((z + step) * 100) / 100)));
  };

  const handleTogglePoiWaypoint = (poi: OfflinePoiNode) => {
    if (activeWaypoint?.poiId === poi.poiId) {
      onSetWaypoint(null);
      return;
    }
    onSetWaypoint({
      id: `poi:${poi.poiId}`,
      label: poi.displayName,
      worldX: poi.globalX,
      worldY: poi.globalY,
      chunkKey: poi.chunkKey,
      kind: 'POI',
      poiId: poi.poiId,
      poiArchetype: poi.archetype,
      accentColorHex: poi.accentColorHex,
    });
  };

  const handleToggleChunkWaypoint = (chunk: SectorMapChunkEntry) => {
    const wpId = `chunk:${chunk.chunkKey}`;
    if (activeWaypoint?.id === wpId) {
      onSetWaypoint(null);
      return;
    }
    onSetWaypoint({
      id: wpId,
      label: `Sector (${chunk.chunkKey})`,
      worldX: chunk.centerX,
      worldY: chunk.centerY,
      chunkKey: chunk.chunkKey,
      kind: chunk.cx === 0 && chunk.cy === 0 ? 'COLONY' : 'CHUNK',
      accentColorHex: chunk.biome.accentColorHex,
    });
  };

  const colonyScreen = worldToScreen(overview.colonyCoreX, overview.colonyCoreY);
  const playerScreen = worldToScreen(overview.playerX, overview.playerY);
  const waypointScreen = activeWaypoint
    ? worldToScreen(activeWaypoint.worldX, activeWaypoint.worldY)
    : null;

  const isSelectedPoiWaypoint =
    selectedPoi !== null && activeWaypoint?.poiId === selectedPoi.poiId;
  const isSelectedChunkWaypoint =
    selectedChunk !== null && activeWaypoint?.id === `chunk:${selectedChunk.chunkKey}`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Mapa de Sector de Frontier Offline"
      data-testid="frontier-sector-map-modal"
      data-ui-scroll="true"
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#01060c]/82 p-2 sm:p-4 backdrop-blur-md"
    >
      <div className="flex h-full max-h-[min(740px,100%)] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-cyan-500/45 bg-[#03101a]/96 shadow-[0_24px_64px_rgba(0,0,0,0.8)]">
        {/* ==================== HEADER ==================== */}
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-b border-teal-500/30 bg-[#041826]/90 px-3 py-2 sm:px-4 sm:py-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-cyan-400/45 bg-cyan-950/75 text-cyan-300">
              <Compass className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-sm sm:text-base font-black tracking-wide text-white">
                Mapa de Sector · {overview.worldName}
              </h2>
              <div className="flex flex-wrap items-center gap-2 font-mono-tabular text-[10px] text-teal-200/85">
                <span>Sectores: {overview.totalDiscoveredChunks}</span>
                <span className="text-teal-500/60">·</span>
                <span className="text-cyan-300">
                  Señales activas: {overview.unclaimedPoiCount}
                </span>
                <span className="text-teal-500/60">·</span>
                <span className="text-emerald-300">
                  Exploradas: {overview.claimedPoiCount}
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setPanChunk({ x: playerChunkX, y: playerChunkY })}
              title="Centrar en la nave"
              className="inline-flex items-center gap-1 rounded-lg border border-sky-400/45 bg-sky-950/70 px-2 py-1 text-[11px] font-bold text-sky-100 hover:border-sky-300 cursor-pointer"
            >
              <LocateFixed className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Nave</span>
            </button>
            <button
              type="button"
              onClick={() => setPanChunk({ x: 0, y: 0 })}
              title="Centrar en la colonia"
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/45 bg-emerald-950/70 px-2 py-1 text-[11px] font-bold text-emerald-100 hover:border-emerald-300 cursor-pointer"
            >
              <MapPin className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Colonia</span>
            </button>
            <button
              type="button"
              onClick={() =>
                setZoom((z) => Math.max(MIN_MAP_ZOOM, Math.round((z - 0.2) * 100) / 100))
              }
              aria-label="Alejar mapa"
              className="rounded-lg border border-teal-500/40 bg-[#051d2b] p-1.5 text-teal-200 hover:border-cyan-400 hover:text-white cursor-pointer"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() =>
                setZoom((z) => Math.min(MAX_MAP_ZOOM, Math.round((z + 0.2) * 100) / 100))
              }
              aria-label="Acercar mapa"
              className="rounded-lg border border-teal-500/40 bg-[#051d2b] p-1.5 text-teal-200 hover:border-cyan-400 hover:text-white cursor-pointer"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onClose}
              data-testid="frontier-sector-map-close-btn"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-500/60 bg-slate-900/90 px-2.5 py-1 text-xs font-bold text-slate-200 hover:border-rose-400/70 hover:text-white cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Cerrar</span>
            </button>
          </div>
        </div>

        {/* ==================== BODY (MAPA + INSPECTOR) ==================== */}
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          {/* Lienzo interactivo del mapa de sectores */}
          <div
            ref={viewportRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onWheel={handleWheel}
            data-testid="frontier-sector-map-canvas"
            className="relative min-h-[210px] flex-1 overflow-hidden bg-[#020810] touch-none cursor-grab active:cursor-grabbing"
          >
            {/* Capa SVG: grilla de sectores cartografiados, colores de bioma y vector de rumbo */}
            <svg
              width={viewSize.w}
              height={viewSize.h}
              viewBox={`0 0 ${viewSize.w} ${viewSize.h}`}
              className="pointer-events-none absolute inset-0 block"
            >
              {/* Retícula cósmica sutil de fondo */}
              <defs>
                <pattern
                  id="frontier-map-bg-grid"
                  width={Math.max(16, cellPx)}
                  height={Math.max(16, cellPx)}
                  patternUnits="userSpaceOnUse"
                  x={(viewSize.w / 2 - panChunk.x * cellPx - cellPx / 2) % Math.max(16, cellPx)}
                  y={(viewSize.h / 2 - panChunk.y * cellPx - cellPx / 2) % Math.max(16, cellPx)}
                >
                  <path
                    d={`M ${Math.max(16, cellPx)} 0 L 0 0 0 ${Math.max(16, cellPx)}`}
                    fill="none"
                    stroke="#0d293a"
                    strokeWidth="0.9"
                    strokeOpacity="0.45"
                  />
                </pattern>
              </defs>
              <rect width={viewSize.w} height={viewSize.h} fill="url(#frontier-map-bg-grid)" />

              {/* Sectores descubiertos coloreados por bioma */}
              {overview.discoveredChunks.map((chunk) => {
                const topLeft = worldToScreen(chunk.originX, chunk.originY);
                const isSelected = selectedChunk?.chunkKey === chunk.chunkKey;
                const isPlayerHere = overview.playerChunkKey === chunk.chunkKey;
                return (
                  <g key={chunk.chunkKey}>
                    <rect
                      x={topLeft.sx + 2}
                      y={topLeft.sy + 2}
                      width={Math.max(8, cellPx - 4)}
                      height={Math.max(8, cellPx - 4)}
                      rx={6}
                      fill={chunk.biome.accentColorHex}
                      fillOpacity={isSelected ? 0.24 : 0.12}
                      stroke={isSelected ? '#38bdf8' : isPlayerHere ? '#7dd3fc' : chunk.biome.accentColorHex}
                      strokeOpacity={isSelected ? 0.95 : isPlayerHere ? 0.85 : 0.45}
                      strokeWidth={isSelected ? 2.2 : 1.2}
                    />
                    {cellPx >= 48 && (
                      <text
                        x={topLeft.sx + 7}
                        y={topLeft.sy + 14}
                        fill="#94a3b8"
                        fontSize="9"
                        fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                      >
                        {chunk.cx},{chunk.cy}
                      </text>
                    )}
                    {chunk.hasStructures && (
                      <circle
                        cx={topLeft.sx + cellPx - 10}
                        cy={topLeft.sy + 10}
                        r={3}
                        fill="#34d399"
                      />
                    )}
                  </g>
                );
              })}

              {/* Línea de rumbo activa desde la nave hasta el waypoint */}
              {waypointScreen && activeWaypoint && (
                <g>
                  <line
                    x1={playerScreen.sx}
                    y1={playerScreen.sy}
                    x2={waypointScreen.sx}
                    y2={waypointScreen.sy}
                    stroke={activeWaypoint.accentColorHex}
                    strokeWidth="2"
                    strokeDasharray="6 4"
                    strokeOpacity="0.88"
                  />
                  <circle
                    cx={waypointScreen.sx}
                    cy={waypointScreen.sy}
                    r={18}
                    fill="none"
                    stroke={activeWaypoint.accentColorHex}
                    strokeWidth="2"
                    strokeDasharray="4 3"
                  />
                </g>
              )}
            </svg>

            {/* Áreas clicables transparentes para seleccionar cualquier sector descubierto */}
            {overview.discoveredChunks.map((chunk) => {
              const topLeft = worldToScreen(chunk.originX, chunk.originY);
              if (
                topLeft.sx + cellPx < 0 ||
                topLeft.sx > viewSize.w ||
                topLeft.sy + cellPx < 0 ||
                topLeft.sy > viewSize.h
              ) {
                return null;
              }
              return (
                <button
                  key={`cell-${chunk.chunkKey}`}
                  type="button"
                  onClick={() => setSelection({ kind: 'CHUNK', chunkKey: chunk.chunkKey })}
                  aria-label={`Sector (${chunk.chunkKey}) ${chunk.biome.displayName}`}
                  data-testid={`frontier-map-chunk-${chunk.chunkKey}`}
                  className="absolute bg-transparent hover:bg-cyan-400/5 focus:outline-none cursor-pointer"
                  style={{
                    left: topLeft.sx + 2,
                    top: topLeft.sy + 2,
                    width: Math.max(8, cellPx - 4),
                    height: Math.max(8, cellPx - 4),
                  }}
                />
              );
            })}

            {/* Marcador del Núcleo de Colonia */}
            <button
              type="button"
              onClick={() => setSelection({ kind: 'CHUNK', chunkKey: '0,0' })}
              title="Núcleo de Colonia (0,0)"
              className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full border border-emerald-400/80 bg-[#031c18]/90 p-0.5 shadow-[0_0_16px_rgba(52,211,153,0.45)] cursor-pointer hover:scale-110 transition-transform"
              style={{ left: colonyScreen.sx, top: colonyScreen.sy }}
            >
              <FrontierStructureGlyph kind="COLONY_CORE" size={24} showFrame={false} />
            </button>

            {/* Marcadores de POIs descubiertos (ilustraciones 1:1 con FrontierPoiGlyph) */}
            {overview.discoveredPois.map((poi) => {
              const pos = worldToScreen(poi.globalX, poi.globalY);
              if (pos.sx < -32 || pos.sx > viewSize.w + 32 || pos.sy < -32 || pos.sy > viewSize.h + 32) {
                return null;
              }
              const isSelected = selectedPoi?.poiId === poi.poiId;
              const isWaypoint = activeWaypoint?.poiId === poi.poiId;
              return (
                <button
                  key={poi.poiId}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelection({ kind: 'POI', poiId: poi.poiId });
                  }}
                  title={`${poi.displayName} (${poi.status === 'CLAIMED' ? 'Explorado' : 'Señal activa'})`}
                  data-testid={`frontier-map-poi-${poi.poiId}`}
                  className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full p-0.5 transition-transform cursor-pointer hover:scale-110 ${
                    isSelected
                      ? 'ring-2 ring-cyan-300 bg-[#041d2e] scale-110 z-20'
                      : isWaypoint
                        ? 'ring-2 ring-amber-300 bg-[#051a26] z-10'
                        : 'bg-[#020c14]/90 z-10'
                  }`}
                  style={{
                    left: pos.sx,
                    top: pos.sy,
                    boxShadow:
                      poi.status !== 'CLAIMED' ? `0 0 12px ${poi.accentColorHex}66` : undefined,
                  }}
                >
                  <FrontierPoiGlyph
                    archetype={poi.archetype}
                    size={26}
                    claimed={poi.status === 'CLAIMED'}
                    showFrame={false}
                  />
                </button>
              );
            })}

            {/* Marcador de la nave del piloto */}
            <div
              title={`Nave (${Math.round(overview.playerX)}, ${Math.round(overview.playerY)})`}
              className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 z-30 flex items-center justify-center"
              style={{ left: playerScreen.sx, top: playerScreen.sy }}
            >
              <span className="h-3.5 w-3.5 rounded-full border-2 border-white bg-sky-400 shadow-[0_0_12px_rgba(56,189,248,0.95)]" />
            </div>

            {/* Leyenda compacta inferior del mapa (visible en pantallas medianas/grandes para no tapar POIs en móvil) */}
            <div className="pointer-events-none hidden sm:flex absolute bottom-2 left-2 flex-wrap items-center gap-2 rounded-lg border border-teal-500/30 bg-[#03101a]/88 px-2 py-1 font-mono-tabular text-[9px] text-teal-200/85">
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-sky-400 border border-white" />
                Nave
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                Colonia
              </span>
              <span className="inline-flex items-center gap-1">
                <Radar className="h-2.5 w-2.5 text-cyan-300" />
                Arrastra para mover · Rueda para zoom
              </span>
            </div>
          </div>

          {/* ==================== PANEL INSPECTOR (DERECHA / ABAJO EN MÓVIL) ==================== */}
          <aside className="shrink-0 flex flex-col border-t md:border-t-0 md:border-l border-teal-500/30 bg-[#041420]/96 md:w-80 max-h-[46%] md:max-h-none overflow-hidden">
            <div className="flex-1 overflow-y-auto p-3 space-y-3">
              {selectedPoi ? (
                <div
                  data-testid="frontier-sector-map-inspector-poi"
                  className="rounded-xl border border-cyan-400/35 bg-[#030f18] p-3 space-y-2.5"
                >
                  <div className="flex items-start gap-2.5">
                    <FrontierPoiGlyph
                      archetype={selectedPoi.archetype}
                      size={46}
                      claimed={selectedPoi.status === 'CLAIMED'}
                    />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center justify-between gap-1.5">
                        <h3 className="truncate text-sm font-black text-white">
                          {selectedPoi.displayName}
                        </h3>
                        <span
                          className={`shrink-0 rounded border px-1.5 py-0.5 font-mono-tabular text-[9px] font-bold ${
                            selectedPoi.status === 'CLAIMED'
                              ? 'border-slate-500/50 bg-slate-900 text-slate-300'
                              : 'border-cyan-400/60 bg-cyan-950/80 text-cyan-200'
                          }`}
                        >
                          {selectedPoi.status === 'CLAIMED' ? 'EXPLORADO' : 'SEÑAL ACTIVA'}
                        </span>
                      </div>
                      <p className="text-[11px] text-teal-100/80 leading-snug">
                        {selectedPoi.shortSubtitle}
                      </p>
                      <div className="font-mono-tabular text-[10px] text-cyan-300/85">
                        Sector ({selectedPoi.chunkKey}) ·{' '}
                        {Math.round(
                          Math.hypot(
                            selectedPoi.globalX - overview.playerX,
                            selectedPoi.globalY - overview.playerY
                          )
                        )}{' '}
                        px · {getPoiVisualSpec(selectedPoi.archetype).roleLabel}
                      </div>
                    </div>
                  </div>

                  {/* Recompensas esperadas con glifos dedicados */}
                  <div className="space-y-1">
                    <div className="font-mono-tabular text-[9px] font-bold uppercase tracking-wider text-teal-300/75">
                      {selectedPoi.status === 'CLAIMED'
                        ? 'Suministros recuperados'
                        : 'Recompensa estimada'}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {formatPoiRewardEntries(selectedPoi).map((entry) => (
                        <FrontierResourceCostChip
                          key={entry.key}
                          resourceKey={entry.key}
                          amount={entry.amount}
                          prefix="+"
                        />
                      ))}
                      {selectedPoi.revealsSurroundingChunks && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-sky-400/50 bg-sky-950/75 px-1.5 py-0.5 font-mono-tabular text-[10px] font-bold text-sky-200">
                          <Sparkles className="h-3 w-3" />
                          Cartografía 3×3
                        </span>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleTogglePoiWaypoint(selectedPoi)}
                    data-testid="frontier-map-set-waypoint-btn"
                    className={`w-full inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-black transition-colors cursor-pointer ${
                      isSelectedPoiWaypoint
                        ? 'border-amber-400/75 bg-amber-950/80 text-amber-100 hover:bg-amber-900/80'
                        : 'border-cyan-400/75 bg-cyan-600/85 text-white hover:bg-cyan-500'
                    }`}
                  >
                    <Navigation className="h-3.5 w-3.5" />
                    <span>
                      {isSelectedPoiWaypoint ? 'Quitar rumbo activo' : 'Fijar rumbo a esta señal'}
                    </span>
                  </button>
                </div>
              ) : selectedChunk ? (
                <div
                  data-testid="frontier-sector-map-inspector-chunk"
                  className="rounded-xl border border-teal-500/35 bg-[#030f18] p-3 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="h-3.5 w-3.5 shrink-0 rounded-full border border-white/40"
                        style={{ backgroundColor: selectedChunk.biome.accentColorHex }}
                      />
                      <div className="min-w-0">
                        <h3 className="truncate text-sm font-black text-white">
                          {selectedChunk.biome.displayName}
                        </h3>
                        <div className="font-mono-tabular text-[10px] text-teal-200/80">
                          Sector ({selectedChunk.chunkKey}) ·{' '}
                          {Math.round(
                            Math.hypot(
                              selectedChunk.centerX - overview.playerX,
                              selectedChunk.centerY - overview.playerY
                            )
                          )}{' '}
                          px
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 font-mono-tabular text-[10px]">
                    <div className="rounded-lg border border-teal-500/25 bg-[#051825] px-2 py-1.5">
                      <div className="text-teal-300/70 text-[9px]">Vetas activas</div>
                      <div className="font-bold text-white">
                        {selectedChunk.liveAsteroidCount} / {selectedChunk.totalAsteroidCount}
                      </div>
                    </div>
                    <div className="rounded-lg border border-teal-500/25 bg-[#051825] px-2 py-1.5">
                      <div className="text-teal-300/70 text-[9px]">Señales POI</div>
                      <div className="font-bold text-cyan-200">{selectedChunk.pois.length}</div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleToggleChunkWaypoint(selectedChunk)}
                    data-testid="frontier-map-set-waypoint-btn"
                    className={`w-full inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-black transition-colors cursor-pointer ${
                      isSelectedChunkWaypoint
                        ? 'border-amber-400/75 bg-amber-950/80 text-amber-100 hover:bg-amber-900/80'
                        : 'border-teal-400/70 bg-teal-700/80 text-white hover:bg-teal-600'
                    }`}
                  >
                    <Crosshair className="h-3.5 w-3.5" />
                    <span>
                      {isSelectedChunkWaypoint ? 'Quitar rumbo activo' : 'Fijar rumbo al sector'}
                    </span>
                  </button>
                </div>
              ) : null}

              {/* Lista rápida de señales detectadas */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between font-mono-tabular text-[10px] font-bold uppercase tracking-wider text-teal-300/80">
                  <span>Señales detectadas ({sortedDiscoveredPois.length})</span>
                  {activeWaypoint && (
                    <button
                      type="button"
                      onClick={() => onSetWaypoint(null)}
                      className="text-amber-300 hover:text-amber-200 cursor-pointer"
                    >
                      Limpiar rumbo
                    </button>
                  )}
                </div>

                {sortedDiscoveredPois.length === 0 ? (
                  <div className="rounded-xl border border-teal-500/25 bg-[#030f18] p-2.5 text-[11px] text-teal-200/80 leading-snug">
                    Aún no hay señales cartografiadas. Usa el <strong className="text-cyan-200">Escáner [Q]</strong> en vuelo para revelar puntos de interés cercanos.
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {sortedDiscoveredPois.map((poi) => {
                      const isSelected = selectedPoi?.poiId === poi.poiId;
                      const isWp = activeWaypoint?.poiId === poi.poiId;
                      const distPx = Math.round(
                        Math.hypot(
                          poi.globalX - overview.playerX,
                          poi.globalY - overview.playerY
                        )
                      );
                      return (
                        <button
                          key={poi.poiId}
                          type="button"
                          onClick={() => {
                            setSelection({ kind: 'POI', poiId: poi.poiId });
                            setPanChunk({
                              x: poi.globalX / FRONTIER_OFFLINE_LIMITS.CHUNK_SIZE_PX,
                              y: poi.globalY / FRONTIER_OFFLINE_LIMITS.CHUNK_SIZE_PX,
                            });
                          }}
                          className={`w-full flex items-center gap-2 rounded-xl border px-2 py-1.5 text-left transition-colors cursor-pointer ${
                            isSelected
                              ? 'border-cyan-400/75 bg-cyan-950/55'
                              : 'border-teal-500/25 bg-[#030f18] hover:border-cyan-400/45'
                          }`}
                        >
                          <FrontierPoiGlyph
                            archetype={poi.archetype}
                            size={30}
                            claimed={poi.status === 'CLAIMED'}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-bold text-white">
                                {poi.displayName}
                              </span>
                              {poi.status === 'CLAIMED' && (
                                <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-400" />
                              )}
                              {isWp && (
                                <Navigation className="h-3 w-3 shrink-0 text-amber-300" />
                              )}
                            </div>
                            <div className="font-mono-tabular text-[10px] text-teal-200/75">
                              ({poi.chunkKey}) · {distPx} px
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
};
