import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  GreenBadgeIcon,
  SciFiButton,
  SciFiPanel,
  SkillArtIcon,
  TacticalPips,
  UiIcon,
} from './SciFiUiKit';
import {
  COMPATIBLE_AUXILIARY_SKILL_IDS_BY_BRANCH,
  EVOLUTION_BRANCH_LABELS,
  EVOLUTION_DEFINITIONS,
  INITIAL_EVOLUTION_ID,
  SELECTABLE_EVOLUTION_BRANCHES,
} from '../game/config/EvolutionConfig';
import { findAuxiliarySkillById } from '../game/config/EconomyConfig';
import {
  ActiveTankRuntimeSpecs,
  AuxiliarySkillCatalogItemSpec,
  EvolutionBranch,
  EvolutionDefinitionSpec,
  GeometricShapeType,
  PlayerEvolutionState,
  SelectableEvolutionBranch,
} from '../game/types/GameTypes';
import { TankPreviewSvg, hexNumberToCss } from './TankPreviewSvg';

interface EvolutionTreeModalProps {
  readonly isOpen: boolean;
  readonly playerLevel: number;
  readonly isDefeated: boolean;
  readonly evolution: PlayerEvolutionState;
  readonly runtimeSpecs: ActiveTankRuntimeSpecs;
  readonly feedbackMessage: {
    readonly kind: 'SUCCESS' | 'ERROR';
    readonly text: string;
  } | null;
  readonly onClose: () => void;
  readonly onConfirmEvolution: (evolutionId: string) => void;
}

type NodeStatus =
  | 'CURRENT'
  | 'COMPLETED'
  | 'AVAILABLE'
  | 'LOCKED_LEVEL'
  | 'LOCKED_PREREQ'
  | 'LOCKED_BRANCH';

const SHAPE_LABELS: Readonly<Record<GeometricShapeType, string>> = {
  HEXAGON: 'Hexágono (6 lados)',
  OCTAGON: 'Octógono (8 lados)',
  DIAMOND: 'Rombo de Interceptor',
  CIRCLE: 'Círculo',
};

function getBranchStyle(branch: EvolutionBranch): {
  text: string;
  border: string;
  lineColor: string;
  bgTint: string;
  buttonBg: string;
} {
  switch (branch) {
    case 'ASSAULT':
      return {
        text: 'text-cyan-300',
        border: 'border-cyan-400/70',
        lineColor: '#22d3ee',
        bgTint: 'bg-cyan-950/35',
        buttonBg: 'bg-cyan-400 hover:bg-cyan-300 text-slate-950',
      };
    case 'ARTILLERY':
      return {
        text: 'text-violet-300',
        border: 'border-violet-400/70',
        lineColor: '#a78bfa',
        bgTint: 'bg-violet-950/35',
        buttonBg: 'bg-violet-400 hover:bg-violet-300 text-slate-950',
      };
    case 'DEFENSE':
      return {
        text: 'text-emerald-300',
        border: 'border-emerald-400/70',
        lineColor: '#34d399',
        bgTint: 'bg-emerald-950/35',
        buttonBg: 'bg-emerald-400 hover:bg-emerald-300 text-slate-950',
      };
    default:
      return {
        text: 'text-sky-300',
        border: 'border-sky-400/70',
        lineColor: '#38bdf8',
        bgTint: 'bg-sky-950/35',
        buttonBg: 'bg-sky-400 hover:bg-sky-300 text-slate-950',
      };
  }
}

function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatDelta(next: number, current: number, unit: string = ''): string | null {
  const diff = Math.round(next - current);
  if (diff === 0) return null;
  const sign = diff > 0 ? '+' : '';
  return `${sign}${diff}${unit}`;
}

function formatAuxiliaryEffectForBranch(
  skill: AuxiliarySkillCatalogItemSpec,
  branch: EvolutionBranch
): string {
  const scaling = skill.branchScaling;
  if (skill.kind === 'KINETIC_PULSE') {
    const mult = scaling.speedMultiplierByBranch?.[branch] ?? 1.3;
    return `Vel. +${Math.round((mult - 1) * 100)}% · ${formatSeconds(skill.durationMs)} · CD ${formatSeconds(skill.cooldownMs)}`;
  }
  if (skill.kind === 'REGENERATIVE_FIELD') {
    const frac = scaling.totalHealFractionByBranch?.[branch] ?? 0.3;
    return `Cura ${Math.round(frac * 100)}% HP · ${formatSeconds(skill.durationMs)} · CD ${formatSeconds(skill.cooldownMs)}`;
  }
  if (skill.kind === 'EMP_DISCHARGE') {
    const dmg = scaling.empDamageByBranch?.[branch] ?? 30;
    const rad = scaling.empRadiusPxByBranch?.[branch] ?? 225;
    return `${dmg} DMG · radio ${rad}px · CD ${formatSeconds(skill.cooldownMs)}`;
  }
  const red = scaling.damageReductionByBranch?.[branch] ?? 0.4;
  return `-${Math.round(red * 100)}% daño · ${formatSeconds(skill.durationMs)} · CD ${formatSeconds(skill.cooldownMs)}`;
}

function resolveNodeStatus(
  def: EvolutionDefinitionSpec,
  evolution: PlayerEvolutionState,
  playerLevel: number
): NodeStatus {
  if (def.id === evolution.currentEvolutionId) {
    return 'CURRENT';
  }
  if (evolution.unlockedEvolutionIds.includes(def.id)) {
    return 'COMPLETED';
  }
  if (
    evolution.selectedBranch !== null &&
    def.branch !== 'BASE' &&
    def.branch !== evolution.selectedBranch
  ) {
    return 'LOCKED_BRANCH';
  }
  if (evolution.availableEvolutionIds.includes(def.id)) {
    return 'AVAILABLE';
  }
  if (def.previousEvolutionId !== evolution.currentEvolutionId) {
    return 'LOCKED_PREREQ';
  }
  if (playerLevel < def.requiredLevel) {
    return 'LOCKED_LEVEL';
  }
  return 'LOCKED_PREREQ';
}

function getStatusLabel(status: NodeStatus): string {
  switch (status) {
    case 'CURRENT':
      return 'Actual';
    case 'COMPLETED':
      return 'Completado';
    case 'AVAILABLE':
      return 'Disponible';
    case 'LOCKED_BRANCH':
      return 'Otra rama';
    case 'LOCKED_LEVEL':
      return 'Nivel insuf.';
    case 'LOCKED_PREREQ':
      return 'Bloqueado';
  }
}

// Geometría del grafo SVG estilo Diep.io (conectando Mk.I con las 3 ramas × 4 niveles)
const TREE_WIDTH = 824;
const TREE_HEIGHT = 432;
const ROOT_WIDTH = 118;
const ROOT_HEIGHT = 112;
const NODE_WIDTH = 128;
const NODE_HEIGHT = 108;
const ROOT_X = 77; // margen izquierdo seguro de 18px (77 - 59 = 18)
const ROOT_Y = 220;
const BRANCH_SPINE_X = 164;
const BRANCH_Y: Readonly<Record<SelectableEvolutionBranch, number>> = {
  ASSAULT: 80,
  ARTILLERY: 220,
  DEFENSE: 360,
};
const TIER_X: readonly number[] = [256, 418, 580, 742]; // borde derecho: 742 + 64 = 806 (margen derecho seguro de 18px)
const MIN_READABLE_TREE_SCALE = 0.78;
const DESKTOP_SPLIT_BREAKPOINT_PX = 1024;

export const EvolutionTreeModal: React.FC<EvolutionTreeModalProps> = ({
  isOpen,
  playerLevel,
  isDefeated,
  evolution,
  runtimeSpecs,
  feedbackMessage,
  onClose,
  onConfirmEvolution,
}) => {
  const definitionsById = useMemo(() => {
    const map = new Map<string, EvolutionDefinitionSpec>();
    for (const def of EVOLUTION_DEFINITIONS) {
      map.set(def.id, def);
    }
    return map;
  }, []);

  const initialNode = useMemo(
    () =>
      definitionsById.get(INITIAL_EVOLUTION_ID) ?? EVOLUTION_DEFINITIONS[0],
    [definitionsById]
  );

  const branchChains = useMemo(() => {
    const result: Record<SelectableEvolutionBranch, EvolutionDefinitionSpec[]> =
      {
        ASSAULT: [],
        ARTILLERY: [],
        DEFENSE: [],
      };
    for (const branch of SELECTABLE_EVOLUTION_BRANCHES) {
      result[branch] = EVOLUTION_DEFINITIONS.filter(
        (def) => def.branch === branch
      ).sort((a, b) => a.requiredLevel - b.requiredLevel);
    }
    return result;
  }, []);

  // Al abrir el árbol (transición cerrado -> abierto), seleccionar por defecto
  // la primera evolución disponible (si existe) o el tanque actual.
  // No sobreescribir la selección durante actualizaciones de telemetría en vivo.
  const [inspectedId, setInspectedId] = useState<string>(
    () => evolution.availableEvolutionIds[0] ?? evolution.currentEvolutionId
  );
  const wasOpenRef = useRef<boolean>(false);
  const treeViewportRef = useRef<HTMLDivElement | null>(null);
  const inspectorScrollRef = useRef<HTMLDivElement | null>(null);

  const [treeScale, setTreeScale] = useState<number>(1);
  const [isHorizontallyScrollable, setIsHorizontallyScrollable] =
    useState<boolean>(false);

  const recalculateTreeLayout = useCallback(() => {
    const viewport = treeViewportRef.current;
    if (!viewport) return;

    const style = window.getComputedStyle(viewport);
    const padX =
      (parseFloat(style.paddingLeft) || 0) +
      (parseFloat(style.paddingRight) || 0);
    const padY =
      (parseFloat(style.paddingTop) || 0) +
      (parseFloat(style.paddingBottom) || 0);

    const availableWidth = Math.max(0, viewport.clientWidth - padX);
    const availableHeight = Math.max(0, viewport.clientHeight - padY);
    if (availableWidth <= 0) return;

    const isDesktopSplit = window.innerWidth >= DESKTOP_SPLIT_BREAKPOINT_PX;
    const widthFitScale = availableWidth / TREE_WIDTH;
    const heightFitScale =
      isDesktopSplit && availableHeight > 220
        ? availableHeight / TREE_HEIGHT
        : 1;

    const fittedScale = Math.min(1, widthFitScale, heightFitScale);
    const nextScale = Number(
      Math.max(MIN_READABLE_TREE_SCALE, fittedScale).toFixed(3)
    );
    const scaledWidth = Math.ceil(TREE_WIDTH * nextScale);

    setTreeScale((prev) => (Math.abs(prev - nextScale) > 0.004 ? nextScale : prev));
    setIsHorizontallyScrollable(scaledWidth > availableWidth + 2);
  }, []);

  useEffect(() => {
    const justOpened = isOpen && !wasOpenRef.current;
    wasOpenRef.current = isOpen;
    if (!justOpened) return;

    if (evolution.availableEvolutionIds.length > 0) {
      setInspectedId(evolution.availableEvolutionIds[0]);
    } else {
      setInspectedId(evolution.currentEvolutionId);
    }

    // Colocar el árbol en su posición inicial (tanque base + arranque de las 3 ramas visibles)
    // y el inspector desde la parte superior.
    const resetScrollPositions = () => {
      if (treeViewportRef.current) {
        treeViewportRef.current.scrollLeft = 0;
        treeViewportRef.current.scrollTop = 0;
      }
      if (inspectorScrollRef.current) {
        inspectorScrollRef.current.scrollTop = 0;
      }
    };
    resetScrollPositions();
    const rafId = window.requestAnimationFrame(() => {
      recalculateTreeLayout();
      resetScrollPositions();
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [
    isOpen,
    evolution.availableEvolutionIds,
    evolution.currentEvolutionId,
    recalculateTreeLayout,
  ]);

  useEffect(() => {
    if (!isOpen) return;
    const viewport = treeViewportRef.current;
    if (!viewport) return;

    recalculateTreeLayout();

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        recalculateTreeLayout();
      });
      observer.observe(viewport);
    }
    window.addEventListener('resize', recalculateTreeLayout);

    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', recalculateTreeLayout);
    };
  }, [isOpen, recalculateTreeLayout]);

  if (!isOpen) return null;

  const inspectedDef =
    definitionsById.get(inspectedId) ??
    definitionsById.get(evolution.currentEvolutionId) ??
    initialNode;
  const inspectedStatus = resolveNodeStatus(
    inspectedDef,
    evolution,
    playerLevel
  );
  const inspectedBranchStyle = getBranchStyle(inspectedDef.branch);
  const previousDef = inspectedDef.previousEvolutionId
    ? definitionsById.get(inspectedDef.previousEvolutionId) ?? null
    : null;

  const compatibleAuxIds =
    COMPATIBLE_AUXILIARY_SKILL_IDS_BY_BRANCH[inspectedDef.branch];
  const compatibleAuxSkills = compatibleAuxIds
    .map((id) => findAuxiliarySkillById(id))
    .filter((s): s is AuxiliarySkillCatalogItemSpec => Boolean(s));

  const meetsLevelReq = playerLevel >= inspectedDef.requiredLevel;
  const meetsPrereq =
    inspectedDef.previousEvolutionId === null ||
    inspectedDef.previousEvolutionId === evolution.currentEvolutionId ||
    evolution.unlockedEvolutionIds.includes(inspectedDef.id);
  const meetsBranchReq =
    inspectedDef.branch === 'BASE' ||
    evolution.selectedBranch === null ||
    evolution.selectedBranch === inspectedDef.branch;

  const canConfirmEvolution =
    inspectedStatus === 'AVAILABLE' && !isDefeated;

  const primaryAbility = inspectedDef.specialAbilities[0] ?? null;
  const inspectedCooldownMs =
    inspectedDef.weaponLoadout.mounts[0]?.cooldownMs ?? 0;

  const scaledTreeWidth = Math.ceil(TREE_WIDTH * treeScale);
  const scaledTreeHeight = Math.ceil(TREE_HEIGHT * treeScale);

  const getDisabledReasonText = (): string => {
    if (isDefeated) return 'Tanque destruido · Inicia nueva partida';
    switch (inspectedStatus) {
      case 'CURRENT':
        return 'Evolución equipada actualmente';
      case 'COMPLETED':
        return 'Evolución ya superada en esta partida';
      case 'LOCKED_BRANCH':
        return `Rama bloqueada · Tu rama actual es ${
          evolution.selectedBranch
            ? EVOLUTION_BRANCH_LABELS[evolution.selectedBranch]
            : ''
        }`;
      case 'LOCKED_LEVEL':
        return `Requiere alcanzar Nivel ${inspectedDef.requiredLevel} (actual: Nv. ${playerLevel})`;
      case 'LOCKED_PREREQ':
        return previousDef
          ? `Requiere evolucionar antes a ${previousDef.name}`
          : 'Requisitos pendientes';
      default:
        return 'Evolución no disponible';
    }
  };

  return (
    <section
      aria-modal="true"
      role="dialog"
      aria-label="Árbol visual de evoluciones"
      className="pointer-events-auto fixed inset-0 z-30 flex items-center justify-center bg-[#02080a]/84 backdrop-blur-sm p-1.5 sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <SciFiPanel
        variant="modal"
        className="w-full max-w-[1440px] max-h-[95dvh] sm:max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden"
      >
        {/* Encabezado sci-fi limpio y compacto en móviles */}
        <div className="flex items-center justify-between gap-2 px-3 sm:px-6 py-2 sm:py-3.5 border-b border-teal-500/25 shrink-0">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <GreenBadgeIcon
              name="EXPERIENCE"
              tone={evolution.hasAvailableEvolution ? 'amber' : 'emerald'}
              size={28}
              className="shrink-0"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-sm sm:text-lg font-bold text-teal-50 tracking-tight truncate">
                  Árbol de Evoluciones
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] sm:text-xs text-teal-200/70 mt-0.5 font-mono-tabular">
                <span>Nv.{playerLevel}</span>
                <span aria-hidden="true">·</span>
                <span className="text-teal-50 font-sans truncate max-w-[130px] sm:max-w-none">
                  {evolution.currentEvolutionName}
                </span>
                <span className="hidden sm:inline" aria-hidden="true">·</span>
                <span
                  className={`hidden sm:inline ${
                    evolution.selectedBranch
                      ? getBranchStyle(evolution.selectedBranch).text
                      : 'text-teal-200'
                  }`}
                >
                  {evolution.selectedBranch
                    ? `Rama: ${EVOLUTION_BRANCH_LABELS[evolution.selectedBranch]}`
                    : 'Rama libre (Nv. 5)'}
                </span>
                {evolution.hasAvailableEvolution && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-amber-300 font-semibold font-sans">
                      ¡Evolución lista!
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <SciFiButton
            size="sm"
            onClick={onClose}
            className="shrink-0"
            title="Cerrar árbol de evoluciones (Tecla T o Escape)"
          >
            <span className="hidden sm:inline">Cerrar [T / Esc]</span>
            <span className="sm:hidden">Cerrar</span>
            <GreenBadgeIcon name="CLOSE" tone="slate" size={16} />
          </SciFiButton>
        </div>

        {/* Contenido principal en dos columnas (Diagrama de Árbol + Inspector Independiente) */}
        <div className="flex-1 min-h-0 flex flex-col overflow-y-auto touch-scroll-y scifi-scroll lg:overflow-hidden lg:grid lg:grid-cols-[minmax(0,1fr)_356px] xl:grid-cols-[minmax(0,1fr)_392px] 2xl:grid-cols-[minmax(0,1fr)_410px] lg:grid-rows-[minmax(0,1fr)] divide-y lg:divide-y-0 lg:divide-x divide-teal-500/25">
          {/* COLUMNA IZQUIERDA: Árbol Visual Conectado estilo Diep.io */}
          <div className="shrink-0 p-2.5 sm:p-4 lg:p-5 flex flex-col gap-2 sm:gap-3 min-w-0 lg:min-h-0 lg:h-full lg:overflow-hidden bg-[#040d11]/90">
            <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] sm:text-xs text-teal-200/70 shrink-0">
              <span>
                Toca un tanque para ver sus estadísticas abajo sin cambiar tu chasis.
              </span>
              {isHorizontallyScrollable && (
                <span className="text-[10px] sm:text-[11px] text-sky-300 font-medium">
                  Desliza → para ver los 4 niveles
                </span>
              )}
            </div>

            {/* Lienzo interactivo del árbol con autoescala y scroll horizontal+vertical seguro en móvil */}
            <div
              ref={treeViewportRef}
              aria-label="Diagrama del árbol de evoluciones"
              className="flex min-w-0 w-full lg:flex-1 lg:min-h-0 overflow-x-auto lg:overflow-y-auto touch-scroll-both px-1 py-1"
            >
              <div
                className="relative shrink-0 m-auto"
                style={{
                  width: scaledTreeWidth,
                  height: scaledTreeHeight,
                }}
              >
                <div
                  className="relative select-none"
                  style={{
                    width: TREE_WIDTH,
                    height: TREE_HEIGHT,
                    transform: `scale(${treeScale})`,
                    transformOrigin: 'top left',
                  }}
                >
                  {/* Capa de líneas de conexión entre Vanguardia Mk.I y las 3 ramas */}
                  <svg
                    width={TREE_WIDTH}
                    height={TREE_HEIGHT}
                    viewBox={`0 0 ${TREE_WIDTH} ${TREE_HEIGHT}`}
                    className="absolute inset-0 pointer-events-none"
                    aria-hidden="true"
                  >
                    {SELECTABLE_EVOLUTION_BRANCHES.map((branch) => {
                      const y = BRANCH_Y[branch];
                      const style = getBranchStyle(branch);
                      const chain = branchChains[branch];
                      const isBranchActive =
                        evolution.selectedBranch === null ||
                        evolution.selectedBranch === branch;
                      const firstUnlocked =
                        chain[0] &&
                        (evolution.unlockedEvolutionIds.includes(chain[0].id) ||
                          evolution.availableEvolutionIds.includes(chain[0].id));

                      const rootRightX = ROOT_X + ROOT_WIDTH / 2;
                      const firstNodeLeftX = TIER_X[0] - NODE_WIDTH / 2;
                      const rootPath = `M ${rootRightX} ${ROOT_Y} L ${BRANCH_SPINE_X} ${ROOT_Y} L ${BRANCH_SPINE_X} ${y} L ${firstNodeLeftX} ${y}`;

                      return (
                        <g key={branch}>
                          {/* Etiqueta de rama alineada sobre el primer nodo sin solapar tarjetas */}
                          <text
                            x={firstNodeLeftX}
                            y={y - NODE_HEIGHT / 2 - 8}
                            fill={isBranchActive ? style.lineColor : '#475569'}
                            fontSize="10"
                            fontWeight="700"
                            letterSpacing="0.08em"
                          >
                            {EVOLUTION_BRANCH_LABELS[branch].toUpperCase()}
                          </text>

                          {/* Conexión desde Mk.I hasta Mk.II de cada rama */}
                          <path
                            d={rootPath}
                            fill="none"
                            stroke={
                              firstUnlocked
                                ? style.lineColor
                                : isBranchActive
                                  ? '#334155'
                                  : '#1e293b'
                            }
                            strokeWidth={firstUnlocked ? 2.6 : 1.7}
                            strokeDasharray={isBranchActive ? undefined : '5 5'}
                            strokeOpacity={isBranchActive ? 0.9 : 0.45}
                          />

                          {/* Conexiones secuenciales Mk.II -> Mk.III -> Mk.IV -> Mk.V */}
                          {chain.slice(0, -1).map((node, idx) => {
                            const nextNode = chain[idx + 1];
                            const nextHighlighted =
                              evolution.unlockedEvolutionIds.includes(
                                nextNode.id
                              ) ||
                              evolution.availableEvolutionIds.includes(
                                nextNode.id
                              );
                            return (
                              <line
                                key={`${node.id}-${nextNode.id}`}
                                x1={TIER_X[idx] + NODE_WIDTH / 2}
                                y1={y}
                                x2={TIER_X[idx + 1] - NODE_WIDTH / 2}
                                y2={y}
                                stroke={
                                  nextHighlighted
                                    ? style.lineColor
                                    : isBranchActive
                                      ? '#334155'
                                      : '#1e293b'
                                }
                                strokeWidth={nextHighlighted ? 2.6 : 1.7}
                                strokeDasharray={
                                  isBranchActive ? undefined : '5 5'
                                }
                                strokeOpacity={isBranchActive ? 0.9 : 0.45}
                              />
                            );
                          })}
                        </g>
                      );
                    })}
                  </svg>

                  {/* Nodo Raíz: Vanguardia Hexagonal Mk.I */}
                  {(() => {
                    const rootStatus = resolveNodeStatus(
                      initialNode,
                      evolution,
                      playerLevel
                    );
                    const isSelected = inspectedDef.id === initialNode.id;
                    return (
                      <button
                        type="button"
                        onClick={() => setInspectedId(initialNode.id)}
                        style={{
                          left: ROOT_X - ROOT_WIDTH / 2,
                          top: ROOT_Y - ROOT_HEIGHT / 2,
                          width: ROOT_WIDTH,
                          height: ROOT_HEIGHT,
                        }}
                        className={`absolute flex flex-col items-center justify-center p-2 rounded-xl border transition-all duration-150 cursor-pointer text-center focus-visible:outline-2 focus-visible:outline-sky-400 ${
                          isSelected
                            ? 'bg-sky-950/70 border-sky-400 ring-2 ring-sky-400/35'
                            : rootStatus === 'CURRENT'
                              ? 'bg-slate-900/95 border-sky-500/70 hover:border-sky-300'
                              : 'bg-slate-900/85 border-slate-700 hover:border-slate-500'
                        }`}
                      >
                        <TankPreviewSvg evolution={initialNode} size={50} />
                        <span className="text-[10px] font-semibold text-slate-100 leading-tight line-clamp-2 mt-1">
                          {initialNode.name}
                        </span>
                        <span className="text-[9px] font-mono-tabular text-sky-300 mt-0.5">
                          Nv. 1 · {getStatusLabel(rootStatus)}
                        </span>
                      </button>
                    );
                  })()}

                  {/* 12 Nodos de las 3 Ramas (Asalto, Artillería, Defensa) */}
                  {SELECTABLE_EVOLUTION_BRANCHES.map((branch) => {
                    const chain = branchChains[branch];
                    const y = BRANCH_Y[branch];
                    const style = getBranchStyle(branch);

                    return chain.map((node, tierIdx) => {
                      const status = resolveNodeStatus(
                        node,
                        evolution,
                        playerLevel
                      );
                      const isSelected = inspectedDef.id === node.id;
                      const isLockedOtherBranch = status === 'LOCKED_BRANCH';
                      const isAvailable = status === 'AVAILABLE';
                      const isCurrent = status === 'CURRENT';
                      const isCompleted = status === 'COMPLETED';

                      const borderClass = isSelected
                        ? `${style.border} ring-2 ring-white/25 ${style.bgTint}`
                        : isAvailable
                          ? 'border-amber-400/90 bg-amber-950/25 hover:border-amber-300'
                          : isCurrent
                            ? `${style.border} ${style.bgTint}`
                            : isCompleted
                              ? 'border-slate-600 bg-slate-900/90 hover:border-slate-400'
                              : isLockedOtherBranch
                                ? 'border-slate-800/70 bg-slate-950/70 opacity-50 hover:opacity-80'
                                : 'border-slate-800 bg-slate-900/75 hover:border-slate-600';

                      const statusTextColor = isAvailable
                        ? 'text-amber-300 font-bold'
                        : isCurrent
                          ? `${style.text} font-bold`
                          : isCompleted
                            ? 'text-emerald-300'
                            : 'text-slate-500';

                      return (
                        <button
                          key={node.id}
                          type="button"
                          onClick={() => setInspectedId(node.id)}
                          style={{
                            left: TIER_X[tierIdx] - NODE_WIDTH / 2,
                            top: y - NODE_HEIGHT / 2,
                            width: NODE_WIDTH,
                            height: NODE_HEIGHT,
                          }}
                          className={`absolute flex flex-col items-center justify-center px-2 py-1.5 rounded-xl border transition-all duration-150 cursor-pointer text-center focus-visible:outline-2 focus-visible:outline-sky-400 ${borderClass}`}
                        >
                          <TankPreviewSvg evolution={node} size={48} />
                          <span className="text-[10px] font-semibold text-slate-100 leading-tight line-clamp-2 mt-1">
                            {node.name}
                          </span>
                          <span
                            className={`text-[9px] font-mono-tabular mt-0.5 ${statusTextColor}`}
                          >
                            Nv. {node.requiredLevel} · {getStatusLabel(status)}
                          </span>
                        </button>
                      );
                    });
                  })}
                </div>
              </div>
            </div>

            {/* Leyenda tipográfica limpia en la base del diagrama */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-800/80 text-[11px] text-slate-400 shrink-0">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-amber-300 font-medium">
                  Disponible: listo para evolucionar
                </span>
                <span aria-hidden="true">·</span>
                <span className="text-sky-300 font-medium">
                  Actual: chasis equipado
                </span>
                <span aria-hidden="true">·</span>
                <span className="text-slate-400">
                  Rama exclusiva al confirmar Nv. 5
                </span>
              </div>
              <span className="font-mono-tabular text-slate-500">
                13 configuraciones de tanque
              </span>
            </div>
          </div>

          {/* COLUMNA DERECHA: Panel de Inspección Independiente y Confirmación Manual */}
          <aside
            aria-label="Información del tanque seleccionado"
            className="shrink-0 flex flex-col min-w-0 lg:min-h-0 lg:h-full bg-[#061317]/92"
          >
            <div
              ref={inspectorScrollRef}
              className="p-4 sm:p-5 space-y-4 lg:flex-1 lg:min-h-0 lg:overflow-y-auto touch-scroll-y"
            >
              {/* Vista geométrica ampliada + identidad del tanque */}
              <div className="flex items-center gap-4 pb-4 border-b border-teal-500/25">
                <div
                  className="w-28 h-28 sm:w-32 sm:h-32 rounded-xl bg-[#040e12] border border-teal-500/35 flex items-center justify-center shrink-0"
                  style={{
                    backgroundImage:
                      'radial-gradient(rgba(94,234,212,0.14) 1px, transparent 1px)',
                    backgroundSize: '12px 12px',
                  }}
                >
                  <TankPreviewSvg evolution={inspectedDef} size={112} />
                </div>

                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs font-mono-tabular">
                    <GreenBadgeIcon
                      name={
                        inspectedDef.branch === 'ASSAULT'
                          ? 'ATTACK_COMBAT'
                          : inspectedDef.branch === 'ARTILLERY'
                            ? 'ATTACK_CROSSHAIR'
                            : inspectedDef.branch === 'DEFENSE'
                              ? 'SHIELD'
                              : 'STAR'
                      }
                      tone={
                        inspectedDef.branch === 'ASSAULT'
                          ? 'cyan'
                          : inspectedDef.branch === 'ARTILLERY'
                            ? 'violet'
                            : 'emerald'
                      }
                      size={18}
                    />
                    <span className={`font-semibold ${inspectedBranchStyle.text}`}>
                      {EVOLUTION_BRANCH_LABELS[inspectedDef.branch]}
                    </span>
                    <span className="text-slate-600" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-slate-300">
                      Nv. {inspectedDef.requiredLevel}
                    </span>
                    <span className="text-slate-600" aria-hidden="true">
                      ·
                    </span>
                    <span
                      className={
                        inspectedStatus === 'AVAILABLE'
                          ? 'text-amber-300 font-semibold'
                          : inspectedStatus === 'CURRENT'
                            ? 'text-sky-300 font-semibold'
                            : 'text-slate-400'
                      }
                    >
                      {getStatusLabel(inspectedStatus)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-base sm:text-lg font-bold text-slate-100 leading-snug truncate">
                      {inspectedDef.name}
                    </h3>
                    <TacticalPips
                      filled={
                        inspectedDef.requiredLevel >= 20
                          ? 4
                          : inspectedDef.requiredLevel >= 15
                            ? 3
                            : inspectedDef.requiredLevel >= 10
                              ? 2
                              : inspectedDef.requiredLevel >= 5
                                ? 1
                                : 0
                      }
                      total={4}
                      variant="stars"
                      tone={
                        inspectedDef.branch === 'ASSAULT'
                          ? 'cyan'
                          : inspectedDef.branch === 'ARTILLERY'
                            ? 'violet'
                            : 'amber'
                      }
                      size={13}
                      ariaLabel={`Grado de evolución`}
                    />
                  </div>

                  <p className="text-xs text-slate-300 leading-relaxed">
                    {inspectedDef.description}
                  </p>
                </div>
              </div>

              {/* Geometría del chasis, colores y armamento */}
              <div className="space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-slate-400">Chasis</span>
                  <span className="text-slate-200 font-medium font-mono-tabular">
                    {SHAPE_LABELS[inspectedDef.hull.shape]} · r
                    {inspectedDef.hull.radius}px ·{' '}
                    {inspectedDef.hull.armorLayers ?? 0}{' '}
                    {(inspectedDef.hull.armorLayers ?? 0) === 1
                      ? 'capa blindaje'
                      : 'capas blindaje'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-slate-400">Armamento</span>
                  <span className="text-slate-200 font-medium">
                    {inspectedDef.weaponLoadout.weaponName} (
                    {inspectedDef.weaponLoadout.mounts.length}{' '}
                    {inspectedDef.weaponLoadout.mounts.length === 1
                      ? 'cañón'
                      : 'cañones'}
                    )
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-slate-400">Paleta cromática</span>
                  <div className="flex items-center gap-2 font-mono-tabular text-[11px] text-slate-300">
                    {[
                      ['Base', inspectedDef.hull.primaryColor],
                      ['Borde', inspectedDef.hull.strokeColor],
                      ['Núcleo', inspectedDef.hull.coreColor],
                      [
                        'Cañón',
                        inspectedDef.hull.barrelFillColor ?? 0x1e293b,
                      ],
                    ].map(([label, hex]) => (
                      <span
                        key={label as string}
                        className="inline-flex items-center gap-1"
                        title={`${label}: ${hexNumberToCss(hex as number)}`}
                      >
                        <span
                          className="w-3 h-3 rounded-sm border border-slate-600 inline-block"
                          style={{
                            backgroundColor: hexNumberToCss(hex as number),
                          }}
                        />
                        <span className="text-slate-400">{label}</span>
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              {/* Estadísticas numéricas relevantes con comparativa vs tanque actual */}
              <div className="grid grid-cols-3 gap-2.5 pt-3 border-t border-slate-800/80 text-xs font-mono-tabular">
                {[
                  {
                    label: 'Vida Máx.',
                    value: `${inspectedDef.maxHealth} HP`,
                    delta:
                      inspectedStatus !== 'CURRENT'
                        ? formatDelta(
                            inspectedDef.maxHealth,
                            evolution.currentEvolutionId
                              ? definitionsById.get(
                                  evolution.currentEvolutionId
                                )?.maxHealth ?? inspectedDef.maxHealth
                              : inspectedDef.maxHealth
                          )
                        : null,
                  },
                  {
                    label: 'Velocidad',
                    value: `${inspectedDef.movement.maxSpeed} px/s`,
                    delta:
                      inspectedStatus !== 'CURRENT'
                        ? formatDelta(
                            inspectedDef.movement.maxSpeed,
                            runtimeSpecs.baseMaxSpeed
                          )
                        : null,
                  },
                  {
                    label: 'Daño / Disp.',
                    value: `${inspectedDef.weaponLoadout.projectileSpec.damage} DMG`,
                    delta:
                      inspectedStatus !== 'CURRENT'
                        ? formatDelta(
                            inspectedDef.weaponLoadout.projectileSpec.damage,
                            runtimeSpecs.projectileDamage
                          )
                        : null,
                  },
                  {
                    label: 'Cadencia',
                    value: `${inspectedCooldownMs} ms`,
                    delta:
                      inspectedStatus !== 'CURRENT'
                        ? formatDelta(
                            inspectedCooldownMs,
                            runtimeSpecs.baseWeaponCooldownMs,
                            'ms'
                          )
                        : null,
                  },
                  {
                    label: 'Vel. Proyectil',
                    value: `${inspectedDef.weaponLoadout.projectileSpec.speed} px/s`,
                    delta: null,
                  },
                  {
                    label: 'Aceleración',
                    value: `${inspectedDef.movement.acceleration}`,
                    delta: null,
                  },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="p-2 rounded-lg bg-slate-900/70 border border-slate-800/80"
                  >
                    <span className="block text-[10px] font-sans text-slate-400">
                      {stat.label}
                    </span>
                    <span className="block font-semibold text-slate-100 mt-0.5">
                      {stat.value}
                    </span>
                    {stat.delta && (
                      <span className="block text-[10px] text-sky-300">
                        {stat.delta}
                      </span>
                    )}
                  </div>
                ))}
              </div>

              {/* Habilidad Original de [ESPACIO] con icono artístico 64x64 */}
              <div className="pt-3 border-t border-teal-500/25 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-teal-50 inline-flex items-center gap-1.5">
                    <UiIcon name="BOLT" size={13} />
                    <span>Habilidad Original [ESPACIO]</span>
                  </span>
                  {primaryAbility && (
                    <span className="text-[11px] font-mono-tabular text-teal-200/70">
                      Grado {primaryAbility.tier} · CD{' '}
                      {formatSeconds(primaryAbility.cooldownMs)}
                    </span>
                  )}
                </div>
                {primaryAbility ? (
                  <div className="flex items-start gap-3 p-2.5 rounded-xl bg-[#041014]/90 border border-teal-500/25">
                    <SkillArtIcon
                      abilityKind={primaryAbility.kind}
                      size={44}
                      active
                    />
                    <div className="min-w-0 flex-1">
                      <div
                        className={`text-xs font-bold ${inspectedBranchStyle.text}`}
                      >
                        {primaryAbility.name}
                      </div>
                      <p className="text-xs text-teal-100/80 leading-relaxed mt-0.5">
                        {primaryAbility.description}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-3 p-2.5 rounded-xl bg-[#041014]/80 border border-teal-950">
                    <SkillArtIcon size={38} />
                    <p className="text-xs text-teal-200/70 leading-relaxed">
                      Sin habilidad especial asignada a este chasis.
                    </p>
                  </div>
                )}
              </div>

              {/* Dos Habilidades Auxiliares Compatibles [1] y [2] con iconos 64x64 */}
              <div className="pt-3 border-t border-teal-500/25 space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-teal-50 inline-flex items-center gap-1.5">
                    <UiIcon name="STAR" size={13} />
                    <span>Habilidades Auxiliares Compatibles</span>
                  </span>
                  <span className="text-[10px] font-mono-tabular text-teal-200/70">
                    {inspectedDef.branch === 'BASE'
                      ? 'Ranura [1] activa'
                      : 'Ranuras [1] y [2]'}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {compatibleAuxSkills.map((skill) => (
                    <div
                      key={skill.id}
                      className="p-2 rounded-lg bg-[#041014]/90 border border-teal-500/25 text-xs flex items-center gap-2.5"
                    >
                      <SkillArtIcon skillId={skill.id} size={36} />
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-teal-50 truncate">
                          {skill.name}
                        </div>
                        <div className="text-[10px] font-mono-tabular text-teal-200/75 mt-0.5 leading-snug">
                          {formatAuxiliaryEffectForBranch(
                            skill,
                            inspectedDef.branch
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Requisitos de desbloqueo */}
              <div className="pt-3 border-t border-teal-500/25 space-y-1 text-xs">
                <span className="block font-semibold text-teal-50">
                  Requisitos de desbloqueo
                </span>
                <div className="space-y-1 text-[11px]">
                  <div className="flex items-center justify-between">
                    <span className="text-teal-200/70">Nivel mínimo</span>
                    <span
                      className={`font-mono-tabular ${
                        meetsLevelReq ? 'text-emerald-300' : 'text-rose-400'
                      }`}
                    >
                      {meetsLevelReq ? 'Cumplido' : 'Pendiente'} · Nv.{' '}
                      {inspectedDef.requiredLevel} (actual Nv. {playerLevel})
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-teal-200/70">Evolución previa</span>
                    <span
                      className={`text-right truncate ${
                        meetsPrereq ? 'text-emerald-300' : 'text-rose-400'
                      }`}
                    >
                      {previousDef
                        ? `${meetsPrereq ? 'Cumplido' : 'Pendiente'} · ${previousDef.name}`
                        : 'Tanque inicial'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-teal-200/70">Exclusividad de rama</span>
                    <span
                      className={
                        meetsBranchReq ? 'text-emerald-300' : 'text-rose-400'
                      }
                    >
                      {inspectedDef.branch === 'BASE'
                        ? 'Chasis raíz'
                        : evolution.selectedBranch === null
                          ? 'Libre (fijará rama al evolucionar)'
                          : meetsBranchReq
                            ? `Compatible (${EVOLUTION_BRANCH_LABELS[evolution.selectedBranch]})`
                            : `Bloqueada (${EVOLUTION_BRANCH_LABELS[evolution.selectedBranch]})`}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Zona de Confirmación Manual con botones sprite SciFiButton */}
            <div className="px-4 sm:px-5 py-3.5 border-t border-teal-500/25 space-y-2 shrink-0 bg-[#051014]/95">
              {feedbackMessage && (
                <div
                  className={`px-3 py-2 rounded-lg border text-xs flex items-center gap-2 ${
                    feedbackMessage.kind === 'SUCCESS'
                      ? 'bg-emerald-950/60 border-emerald-400/55 text-emerald-200'
                      : 'bg-rose-950/60 border-rose-500/55 text-rose-200'
                  }`}
                >
                  <UiIcon
                    name={feedbackMessage.kind === 'SUCCESS' ? 'CHECK' : 'LOCK'}
                    size={14}
                  />
                  <span>{feedbackMessage.text}</span>
                </div>
              )}

              {canConfirmEvolution ? (
                <SciFiButton
                  size="lg"
                  tone={
                    inspectedDef.branch === 'ARTILLERY'
                      ? 'violet'
                      : 'mint'
                  }
                  onClick={() => onConfirmEvolution(inspectedDef.id)}
                  className="w-full"
                >
                  <UiIcon name="CHECK" size={16} />
                  <span>EVOLUCIONAR A {inspectedDef.name.toUpperCase()}</span>
                </SciFiButton>
              ) : (
                <SciFiButton size="md" disabled className="w-full">
                  <UiIcon name="LOCK" size={13} className="opacity-65" />
                  <span className="truncate">{getDisabledReasonText()}</span>
                </SciFiButton>
              )}
            </div>
          </aside>
        </div>
      </SciFiPanel>
    </section>
  );
};
