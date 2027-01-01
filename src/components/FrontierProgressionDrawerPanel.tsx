import React, { useState } from 'react';
import {
  Award,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Gift,
  Lock,
  Pin,
  PinOff,
  PlusCircle,
  Sparkles,
  Target,
  Unlock,
} from 'lucide-react';
import {
  FRONTIER_COLONY_RANKS,
  FRONTIER_PROGRESSION_CONFIG,
  FRONTIER_PROGRESSION_MISSIONS,
  FRONTIER_UNLOCK_SPECS,
  FRONTIER_WORKSTATION_RECIPES,
  getColonyRankSpec,
  type ColonyRankPromotionStatus,
  type FrontierColonyProgressionState,
  type FrontierMissionCategory,
  type FrontierMissionProgressRecord,
  type FrontierMissionReward,
  type FrontierMissionSpec,
  type FrontierStructureKind,
  type FrontierUnlockSpec,
} from '../frontier';
import {
  FrontierResourceCostChip,
  FrontierResourceGlyph,
  FrontierStructureGlyph,
} from './FrontierVisualGlyphs';

interface FrontierProgressionDrawerPanelProps {
  readonly progression: FrontierColonyProgressionState;
  readonly rankStatus: ColonyRankPromotionStatus;
  readonly claimableMissionCount: number;
  readonly onAcceptMission: (missionId: string) => void;
  readonly onClaimMissionReward: (missionId: string) => void;
  readonly onToggleTrackMission: (missionId: string, tracked: boolean) => void;
  readonly onPromoteColonyRank: () => void;
}

type ProgressionSubTab = 'MISSIONS' | 'RANK';

const CATEGORY_LABELS: Readonly<
  Record<FrontierMissionCategory, { readonly label: string; readonly cls: string }>
> = {
  EXPLORATION: {
    label: 'Exploración',
    cls: 'border-cyan-500/45 bg-cyan-950/70 text-cyan-200',
  },
  MINING: {
    label: 'Minería',
    cls: 'border-amber-500/45 bg-amber-950/70 text-amber-200',
  },
  CONSTRUCTION: {
    label: 'Construcción',
    cls: 'border-emerald-500/45 bg-emerald-950/70 text-emerald-200',
  },
  CRAFTING: {
    label: 'Taller',
    cls: 'border-teal-400/45 bg-teal-950/70 text-teal-200',
  },
  SURVIVAL: {
    label: 'Defensa',
    cls: 'border-rose-500/45 bg-rose-950/70 text-rose-200',
  },
  MAINTENANCE: {
    label: 'Mantenimiento',
    cls: 'border-indigo-400/45 bg-indigo-950/70 text-indigo-200',
  },
};

const BASE_REWARD_KEYS: ReadonlyArray<'minerals' | 'alloy' | 'crystal' | 'biomass'> = [
  'minerals',
  'alloy',
  'crystal',
  'biomass',
];

function computeMissionAggregateProgress(
  spec: FrontierMissionSpec,
  rec: FrontierMissionProgressRecord
): { readonly current: number; readonly target: number; readonly pct: number } {
  let totalTarget = 0;
  let totalCurrent = 0;
  for (const obj of spec.objectives) {
    const t = Math.max(1, obj.target);
    const cur = Math.max(0, Math.min(t, rec.objectiveProgress[obj.id] ?? 0));
    totalTarget += t;
    totalCurrent += cur;
  }
  const pct = totalTarget > 0 ? Math.max(0, Math.min(100, Math.round((totalCurrent / totalTarget) * 100))) : 0;
  return { current: totalCurrent, target: totalTarget, pct };
}

function renderRewardBadges(reward: FrontierMissionReward): React.ReactNode {
  return (
    <div className="flex flex-wrap items-center gap-1">
      {BASE_REWARD_KEYS.map((key) => {
        const val = reward[key] ?? 0;
        if (val <= 0) return null;
        return (
          <FrontierResourceCostChip
            key={key}
            resourceKey={key}
            amount={val}
            prefix="+"
          />
        );
      })}
      {reward.custom &&
        Object.entries(reward.custom).map(([ck, val]) => {
          if (!val || val <= 0) return null;
          return (
            <FrontierResourceCostChip
              key={ck}
              resourceKey={ck}
              amount={val}
              prefix="+"
            />
          );
        })}
    </div>
  );
}

function renderUnlockIllustration(unlock: FrontierUnlockSpec, unlocked: boolean): React.ReactNode {
  if (unlock.kind === 'BLUEPRINT') {
    return (
      <FrontierStructureGlyph
        kind={unlock.id as FrontierStructureKind}
        size={34}
        locked={!unlocked}
      />
    );
  }
  if (unlock.kind === 'RECIPE') {
    const recipe = FRONTIER_WORKSTATION_RECIPES.find((r) => r.id === unlock.id);
    const outputKey = recipe?.outputKey ?? 'alloy';
    return (
      <FrontierResourceGlyph
        resourceKey={outputKey}
        size={34}
        showFrame
        className={unlocked ? '' : 'opacity-65 grayscale-[0.4]'}
      />
    );
  }
  return (
    <FrontierStructureGlyph
      kind="COLONY_CORE"
      size={34}
      locked={!unlocked}
    />
  );
}

export const FrontierProgressionDrawerPanel: React.FC<FrontierProgressionDrawerPanelProps> = ({
  progression,
  rankStatus,
  claimableMissionCount,
  onAcceptMission,
  onClaimMissionReward,
  onToggleTrackMission,
  onPromoteColonyRank,
}) => {
  const [subTab, setSubTab] = useState<ProgressionSubTab>('MISSIONS');
  const [showClaimedArchive, setShowClaimedArchive] = useState<boolean>(false);

  const currentRankSpec = getColonyRankSpec(progression.colonyRank) ?? FRONTIER_COLONY_RANKS[0];

  const claimableMissions: FrontierMissionSpec[] = [];
  const activeMissions: FrontierMissionSpec[] = [];
  const availableContracts: FrontierMissionSpec[] = [];
  const claimedMissions: FrontierMissionSpec[] = [];

  for (const spec of FRONTIER_PROGRESSION_MISSIONS) {
    const rec = progression.missions[spec.id];
    if (!rec) continue;
    if (rec.status === 'COMPLETED') {
      claimableMissions.push(spec);
    } else if (rec.status === 'ACTIVE') {
      activeMissions.push(spec);
    } else if (rec.status === 'AVAILABLE' && spec.kind === 'CONTRACT') {
      availableContracts.push(spec);
    } else if (rec.status === 'CLAIMED') {
      claimedMissions.push(spec);
    }
  }

  const activeContractCount = activeMissions.filter((m) => m.kind === 'CONTRACT').length;

  return (
    <div className="space-y-2.5" data-testid="frontier-progression-drawer-panel">
      {/* Sub-tabs Misiones / Progresión */}
      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => setSubTab('MISSIONS')}
          data-testid="frontier-prog-subtab-missions"
          className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-2 py-1.5 text-[11px] font-extrabold transition-colors cursor-pointer ${
            subTab === 'MISSIONS'
              ? 'border-cyan-400 bg-cyan-950/85 text-white'
              : 'border-teal-500/25 bg-[#031018] text-teal-200/80 hover:border-cyan-400/50'
          }`}
        >
          <Target className="h-3.5 w-3.5" />
          <span>Misiones</span>
          {claimableMissionCount > 0 && (
            <span className="rounded bg-amber-400 px-1 py-0.5 font-mono-tabular text-[9px] font-black text-slate-950">
              {claimableMissionCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setSubTab('RANK')}
          data-testid="frontier-prog-subtab-rank"
          className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-2 py-1.5 text-[11px] font-extrabold transition-colors cursor-pointer ${
            subTab === 'RANK'
              ? 'border-emerald-400 bg-emerald-950/85 text-white'
              : 'border-teal-500/25 bg-[#031018] text-teal-200/80 hover:border-emerald-400/50'
          }`}
        >
          <Award className="h-3.5 w-3.5" />
          <span>Rango {progression.colonyRank}</span>
          {rankStatus.canPromote && (
            <span className="rounded bg-emerald-400 px-1 py-0.5 font-mono-tabular text-[9px] font-black text-slate-950">
              UP
            </span>
          )}
        </button>
      </div>

      {/* ==================== SUB-TAB 1: MISIONES ==================== */}
      {subTab === 'MISSIONS' && (
        <div className="space-y-2.5">
          {/* Resumen compactado */}
          <div className="grid grid-cols-3 gap-1.5 font-mono-tabular text-center">
            <div className="rounded-lg border border-cyan-500/30 bg-[#03121c] px-1.5 py-1.5">
              <div className="text-[9px] uppercase text-cyan-300/80">Activas</div>
              <div className="text-xs font-black text-cyan-100">{activeMissions.length}</div>
            </div>
            <div className="rounded-lg border border-amber-500/35 bg-[#141005] px-1.5 py-1.5">
              <div className="text-[9px] uppercase text-amber-300/85">Reclamables</div>
              <div
                data-testid="frontier-prog-claimable-count"
                className="text-xs font-black text-amber-200"
              >
                {claimableMissions.length}
              </div>
            </div>
            <div className="rounded-lg border border-emerald-500/30 bg-[#041816] px-1.5 py-1.5">
              <div className="text-[9px] uppercase text-emerald-300/80">Completadas</div>
              <div className="text-xs font-black text-emerald-200">{claimedMissions.length}</div>
            </div>
          </div>

          {/* 1. Recompensas listas para reclamar */}
          {claimableMissions.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-amber-200">
                <Gift className="h-3.5 w-3.5" />
                <span>Recompensas disponibles ({claimableMissions.length})</span>
              </div>
              {claimableMissions.map((spec) => {
                const cat = CATEGORY_LABELS[spec.category];
                return (
                  <div
                    key={spec.id}
                    data-testid={`frontier-mission-card-${spec.id}`}
                    className="rounded-xl border border-amber-400/65 bg-[#161206] p-2.5 space-y-2 shadow-[0_0_16px_rgba(245,158,11,0.14)]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-black text-white">{spec.title}</span>
                          <span className={`rounded border px-1 py-0.5 text-[9px] font-bold ${cat.cls}`}>
                            {cat.label}
                          </span>
                        </div>
                        <p className="text-[10px] text-amber-100/85 mt-0.5">{spec.description}</p>
                      </div>
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      {renderRewardBadges(spec.reward)}
                      <button
                        type="button"
                        onClick={() => onClaimMissionReward(spec.id)}
                        data-testid={`frontier-mission-claim-btn-${spec.id}`}
                        className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-emerald-400 bg-emerald-600/90 px-2.5 py-1 text-[10px] font-black text-white hover:bg-emerald-500 cursor-pointer"
                      >
                        <Gift className="h-3 w-3" />
                        <span>Reclamar</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* 2. Misiones activas */}
          <div className="space-y-1.5">
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-cyan-200/90">
              Objetivos activos ({activeMissions.length})
            </div>
            {activeMissions.length === 0 ? (
              <div className="rounded-xl border border-teal-500/20 bg-[#030f17] p-3 text-center text-[11px] text-teal-200/75">
                {claimableMissions.length > 0
                  ? 'Reclama tus recompensas arriba para desbloquear la siguiente fase.'
                  : 'Todos los objetivos actuales están completados o pendientes de ascenso de Rango.'}
              </div>
            ) : (
              activeMissions.map((spec) => {
                const rec = progression.missions[spec.id];
                const cat = CATEGORY_LABELS[spec.category];
                const agg = computeMissionAggregateProgress(spec, rec);
                const isTracked = progression.trackedMissionIds.includes(spec.id);

                return (
                  <div
                    key={spec.id}
                    data-testid={`frontier-mission-card-${spec.id}`}
                    className="rounded-xl border border-teal-500/30 bg-[#04141f] p-2.5 space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-black text-white">{spec.title}</span>
                          <span className={`rounded border px-1 py-0.5 text-[9px] font-bold ${cat.cls}`}>
                            {cat.label}
                          </span>
                          {spec.kind === 'CONTRACT' && (
                            <span className="rounded border border-violet-400/45 bg-violet-950/70 px-1 py-0.5 text-[9px] font-bold text-violet-200">
                              Contrato
                            </span>
                          )}
                        </div>
                        <p className="text-[10px] text-teal-200/80 mt-0.5 leading-snug">
                          {spec.description}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onToggleTrackMission(spec.id, !isTracked)}
                        title={isTracked ? 'Quitar del rastreador HUD' : 'Fijar en el rastreador HUD'}
                        aria-label={isTracked ? 'Quitar del rastreador' : 'Fijar en rastreador'}
                        className={`shrink-0 rounded-md border p-1 cursor-pointer transition-colors ${
                          isTracked
                            ? 'border-cyan-400/70 bg-cyan-950/85 text-cyan-200'
                            : 'border-teal-500/25 bg-[#031018] text-slate-400 hover:text-cyan-200'
                        }`}
                      >
                        {isTracked ? <Pin className="h-3 w-3" /> : <PinOff className="h-3 w-3" />}
                      </button>
                    </div>

                    {/* Objetivos individuales */}
                    <div className="space-y-1">
                      {spec.objectives.map((obj) => {
                        const cur = Math.min(obj.target, rec.objectiveProgress[obj.id] ?? 0);
                        const done = cur >= obj.target;
                        return (
                          <div
                            key={obj.id}
                            className="flex items-center justify-between gap-2 text-[10px]"
                          >
                            <span
                              className={`truncate ${
                                done ? 'text-emerald-300 font-semibold' : 'text-teal-200/85'
                              }`}
                            >
                              {obj.label}
                            </span>
                            <span className="shrink-0 font-mono-tabular font-bold text-white">
                              {cur}/{obj.target}
                            </span>
                          </div>
                        );
                      })}
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-900 border border-teal-500/25">
                        <div
                          className="h-full bg-cyan-400 transition-all duration-150"
                          style={{ width: `${agg.pct}%` }}
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span className="text-[9px] uppercase tracking-wider text-slate-400">
                        Recompensa
                      </span>
                      {renderRewardBadges(spec.reward)}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* 3. Contratos opcionales disponibles */}
          {availableContracts.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[10px] font-extrabold uppercase tracking-wider text-violet-200/90">
                <span>Contratos disponibles ({availableContracts.length})</span>
                <span className="font-mono-tabular text-[9px] text-violet-300/80">
                  {activeContractCount}/{FRONTIER_PROGRESSION_CONFIG.MAX_ACTIVE_CONTRACTS} activos
                </span>
              </div>
              {availableContracts.map((spec) => {
                const cat = CATEGORY_LABELS[spec.category];
                const atLimit = activeContractCount >= FRONTIER_PROGRESSION_CONFIG.MAX_ACTIVE_CONTRACTS;
                return (
                  <div
                    key={spec.id}
                    data-testid={`frontier-contract-card-${spec.id}`}
                    className="rounded-xl border border-violet-500/35 bg-[#091122] p-2.5 space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-black text-white">{spec.title}</span>
                          <span className={`rounded border px-1 py-0.5 text-[9px] font-bold ${cat.cls}`}>
                            {cat.label}
                          </span>
                        </div>
                        <p className="text-[10px] text-teal-200/80 mt-0.5">{spec.description}</p>
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      {renderRewardBadges(spec.reward)}
                      <button
                        type="button"
                        disabled={atLimit}
                        onClick={() => onAcceptMission(spec.id)}
                        data-testid={`frontier-contract-accept-btn-${spec.id}`}
                        className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-violet-400/70 bg-violet-700/80 px-2.5 py-1 text-[10px] font-black text-white hover:bg-violet-600 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <PlusCircle className="h-3 w-3" />
                        <span>Aceptar</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* 4. Historial de completadas (colapsable) */}
          {claimedMissions.length > 0 && (
            <div className="rounded-xl border border-teal-500/20 bg-[#030e16] overflow-hidden">
              <button
                type="button"
                onClick={() => setShowClaimedArchive((prev) => !prev)}
                className="w-full flex items-center justify-between px-2.5 py-2 text-[10px] font-extrabold uppercase tracking-wider text-emerald-300/85 hover:bg-teal-950/40 cursor-pointer"
              >
                <span>Historial reclamado ({claimedMissions.length})</span>
                {showClaimedArchive ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
              {showClaimedArchive && (
                <div className="border-t border-teal-500/15 p-2 space-y-1.5">
                  {claimedMissions.map((spec) => (
                    <div
                      key={spec.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/20 bg-[#031317] px-2 py-1.5"
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] font-bold text-emerald-100 truncate">
                          {spec.title}
                        </div>
                        <div className="text-[9px] text-emerald-300/70 truncate">
                          {spec.description}
                        </div>
                      </div>
                      <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ==================== SUB-TAB 2: RANGO Y DESBLOQUEOS ==================== */}
      {subTab === 'RANK' && (
        <div className="space-y-2.5">
          {/* Tarjeta de Rango actual */}
          <div className="rounded-xl border border-emerald-400/45 bg-[#04181e] p-3 space-y-2">
            <div className="flex items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <FrontierStructureGlyph kind="COLONY_CORE" size={44} />
                <div className="min-w-0">
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-300">
                    Rango de Colonia · Núcleo Nv.{progression.colonyRank}
                  </div>
                  <div
                    data-testid="frontier-prog-current-rank-title"
                    className="text-sm font-black text-white truncate"
                  >
                    Rango {progression.colonyRank} / {FRONTIER_PROGRESSION_CONFIG.MAX_COLONY_RANK} —{' '}
                    {currentRankSpec.title}
                  </div>
                </div>
              </div>
              <Award className="h-5 w-5 shrink-0 text-emerald-300" />
            </div>
            <p className="text-[11px] text-teal-200/80 leading-snug">{currentRankSpec.subtitle}</p>
            <div className="grid grid-cols-3 gap-1.5 pt-0.5 font-mono-tabular text-[10px]">
              <div className="rounded border border-teal-500/25 bg-[#031018] px-1.5 py-1 text-center">
                <div className="text-[8px] uppercase text-teal-300/70">Planos extra</div>
                <div className="font-black text-white">
                  {progression.unlockedBlueprintIds.length} / 4
                </div>
              </div>
              <div className="rounded border border-teal-500/25 bg-[#031018] px-1.5 py-1 text-center">
                <div className="text-[8px] uppercase text-teal-300/70">Recetas extra</div>
                <div className="font-black text-white">
                  {progression.unlockedRecipeIds.length} / 3
                </div>
              </div>
              <div className="rounded border border-teal-500/25 bg-[#031018] px-1.5 py-1 text-center">
                <div className="text-[8px] uppercase text-teal-300/70">Mejoras Núcleo</div>
                <div className="font-black text-white">
                  {progression.unlockedPerkIds.length} / 4
                </div>
              </div>
            </div>
          </div>

          {/* Requisitos del siguiente Rango */}
          {!rankStatus.isMaxRank && rankStatus.nextRankSpec ? (
            <div className="rounded-xl border border-cyan-400/45 bg-[#041421] p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-black text-cyan-100">
                  Siguiente: Rango {rankStatus.nextRankSpec.rank} — {rankStatus.nextRankSpec.title}
                </div>
                <span
                  className={`rounded border px-1.5 py-0.5 font-mono-tabular text-[9px] font-black ${
                    rankStatus.canPromote
                      ? 'border-emerald-400 bg-emerald-950/80 text-emerald-200'
                      : 'border-slate-600 bg-slate-900 text-slate-300'
                  }`}
                >
                  {rankStatus.canPromote ? 'LISTO' : 'EN PROGRESO'}
                </span>
              </div>

              <div className="space-y-1.5">
                {rankStatus.requirements.map((req) => (
                  <div
                    key={req.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-teal-500/20 bg-[#030e17] px-2 py-1.5 text-[10px]"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      {req.met ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      ) : (
                        <span className="h-3 w-3 shrink-0 rounded-full border border-slate-500" />
                      )}
                      <span
                        className={`truncate ${
                          req.met ? 'text-emerald-100 font-semibold' : 'text-teal-200/80'
                        }`}
                      >
                        {req.label}
                      </span>
                    </div>
                    <span className="shrink-0 font-mono-tabular font-bold text-white">
                      {req.current}/{req.target}
                    </span>
                  </div>
                ))}
              </div>

              <button
                type="button"
                disabled={!rankStatus.canPromote}
                onClick={onPromoteColonyRank}
                data-testid="frontier-promote-rank-btn"
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-emerald-400 bg-emerald-600/90 px-3 py-2 text-xs font-black text-white hover:bg-emerald-500 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Ascender a Rango {rankStatus.nextRankSpec.rank}</span>
              </button>
            </div>
          ) : (
            <div className="rounded-xl border border-emerald-400/55 bg-emerald-950/40 p-3 text-center text-xs font-bold text-emerald-200">
              Rango máximo de Colonia alcanzado — Ciudadela Fronteriza completada.
            </div>
          )}

          {/* Árbol de desbloqueos por Rango (2 a 5) */}
          <div className="space-y-1.5">
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-teal-200/90">
              Desbloqueos aditivos (Rangos 2–5)
            </div>
            {FRONTIER_COLONY_RANKS.filter((r) => r.rank >= 2).map((rankSpec) => {
              const rankReached = progression.colonyRank >= rankSpec.rank;
              const unlockSpecs = FRONTIER_UNLOCK_SPECS.filter(
                (u) => u.requiredRank === rankSpec.rank
              );
              return (
                <div
                  key={rankSpec.rank}
                  className={`rounded-xl border p-2.5 space-y-1.5 ${
                    rankReached
                      ? 'border-emerald-500/40 bg-[#041619]'
                      : 'border-slate-700/70 bg-[#040d15]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-black text-white">
                      Rango {rankSpec.rank} · {rankSpec.title}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono-tabular text-[9px] font-bold ${
                        rankReached
                          ? 'border-emerald-400/60 bg-emerald-950/80 text-emerald-200'
                          : 'border-slate-600 bg-slate-900 text-slate-400'
                      }`}
                    >
                      {rankReached ? <Unlock className="h-2.5 w-2.5" /> : <Lock className="h-2.5 w-2.5" />}
                      {rankReached ? 'ACTIVO' : 'BLOQUEADO'}
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {unlockSpecs.map((u) => (
                      <div
                        key={u.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-teal-500/15 bg-[#030e17]/80 p-1.5 text-[10px] text-teal-200/80"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {renderUnlockIllustration(u, rankReached)}
                          <div className="min-w-0">
                            <div className="font-bold text-slate-100 truncate">{u.name}</div>
                            <div className="text-[9px] text-slate-400 leading-snug line-clamp-2">
                              {u.shortDescription}
                            </div>
                          </div>
                        </div>
                        <span className="shrink-0 font-mono-tabular text-[9px] font-bold uppercase text-cyan-300/85">
                          {u.kind === 'BLUEPRINT'
                            ? 'Plano'
                            : u.kind === 'RECIPE'
                              ? 'Receta'
                              : 'Núcleo'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
