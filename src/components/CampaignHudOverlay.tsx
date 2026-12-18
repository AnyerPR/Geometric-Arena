import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  KeyRound,
  Lock,
  Shield,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import {
  CAMPAIGN_PHASE_BY_ID,
  CAMPAIGN_PHASE_DEFINITIONS,
  type CampaignAccessPointKind,
  type CampaignAccessPointSnapshot,
  type CampaignAccessPointState,
  type CampaignBannerSnapshot,
  type CampaignDropshipSnapshot,
  type CampaignDropshipState,
  type CampaignHudStateSnapshot,
} from '../../shared/config/StationCampaignConfig';
import type { CampaignActionPayload } from '../../shared/protocol/GameProtocol';

interface CampaignHudOverlayProps {
  readonly campaign: CampaignHudStateSnapshot;
  readonly playerModules: number;
  readonly playerParts: number;
  readonly isCompactViewport: boolean;
  readonly showCombatHud: boolean;
  readonly isAnyOverlayModalOpen: boolean;
  readonly onCampaignAction: (payload: CampaignActionPayload) => void;
}

const ACCESS_STATE_META: Record<
  CampaignAccessPointState,
  { readonly label: string; readonly colorClass: string }
> = {
  INTACT: { label: 'INTACTO', colorClass: 'text-emerald-300' },
  DAMAGED: { label: 'DAÑADO', colorClass: 'text-amber-300' },
  BROKEN: { label: 'ROTO', colorClass: 'text-rose-300' },
  REPAIRING: { label: 'REPARANDO', colorClass: 'text-sky-300' },
  UPGRADED: { label: 'MEJORADO', colorClass: 'text-cyan-300' },
};

const ACCESS_KIND_SHORT: Record<CampaignAccessPointKind, string> = {
  SECURITY_DOOR: 'Puerta',
  HULL_BREACH: 'Brecha',
  INFILTRATION_DUCT: 'Conducto',
};

const DROPSHIP_STATE_META: Record<
  CampaignDropshipState,
  { readonly label: string; readonly colorClass: string }
> = {
  APPROACHING: { label: 'EN APROXIMACIÓN', colorClass: 'text-orange-300' },
  POSITIONING: { label: 'POSICIONÁNDOSE', colorClass: 'text-amber-300' },
  OPENING_HATCH: { label: 'ABRIENDO COMPUERTA', colorClass: 'text-rose-300' },
  DEPLOYING: { label: 'DESEMBARCANDO', colorClass: 'text-rose-400' },
  RETREATING: { label: 'RETIRÁNDOSE', colorClass: 'text-slate-400' },
  DESTROYED: { label: 'DESTRUIDA', colorClass: 'text-emerald-300' },
};

export const CampaignHudOverlay: React.FC<CampaignHudOverlayProps> = ({
  campaign,
  playerModules,
  playerParts,
  isCompactViewport,
  showCombatHud,
  isAnyOverlayModalOpen,
  onCampaignAction,
}) => {
  const [collapsed, setCollapsed] = useState(() => isCompactViewport);
  const [accessExpanded, setAccessExpanded] = useState(() => !isCompactViewport);
  const [visibleBanner, setVisibleBanner] =
    useState<CampaignBannerSnapshot | null>(null);
  const lastBannerSeqRef = useRef<number>(0);

  useEffect(() => {
    const banner = campaign.lastBanner;
    if (!banner || banner.seq <= lastBannerSeqRef.current) {
      return;
    }
    lastBannerSeqRef.current = banner.seq;
    setVisibleBanner(banner);
    const durationMs =
      banner.kind === 'PHASE_COMPLETED'
        ? 5200
        : banner.kind === 'KEY_OBTAINED'
          ? 4200
          : 3400;
    const timer = window.setTimeout(() => {
      setVisibleBanner((cur) => (cur?.seq === banner.seq ? null : cur));
    }, durationMs);
    return () => {
      window.clearTimeout(timer);
    };
  }, [campaign.lastBanner]);

  if (!campaign.active) {
    return null;
  }

  const activePhaseSnapshot = campaign.phases.find(
    (p) => p.id === campaign.currentPhaseId
  );
  const activePhaseDef = CAMPAIGN_PHASE_BY_ID[campaign.currentPhaseId];
  const totalPhases = Math.max(
    campaign.phases.length,
    CAMPAIGN_PHASE_DEFINITIONS.length
  );
  const objectiveTitle =
    activePhaseSnapshot?.objectiveTitle ||
    activePhaseDef?.requiredObjectives[0]?.title ||
    activePhaseDef?.name ||
    'Objetivo de Campaña';
  const phaseDescription =
    activePhaseSnapshot?.description || activePhaseDef?.description || '';

  const progressRatio =
    campaign.phaseProgressTarget > 0
      ? Math.max(
          0,
          Math.min(
            100,
            Math.round(
              (campaign.phaseProgressCurrent / campaign.phaseProgressTarget) *
                100
            )
          )
        )
      : 0;

  const isPhase3 = campaign.currentPhaseId === 'PHASE_3_ACCESS_DEFENSE';
  const underAttackCount = campaign.accessPoints.filter(
    (ap) => ap.underAttack
  ).length;
  const brokenCount = campaign.accessPoints.filter(
    (ap) => ap.state === 'BROKEN'
  ).length;

  const renderAccessRow = (ap: CampaignAccessPointSnapshot) => {
    const meta = ACCESS_STATE_META[ap.state];
    const canRepair =
      ap.state === 'DAMAGED' ||
      ap.state === 'BROKEN' ||
      ap.integrityPct < 100;
    const currentLevel = ap.level ?? ap.upgradeLevel + 1;
    const maxLevel = ap.maxLevel ?? 50;
    const canUpgrade =
      ap.state !== 'BROKEN' &&
      ap.state !== 'REPAIRING' &&
      currentLevel < maxLevel;
    const hasUpgradeFunds =
      playerModules >= ap.upgradeModulesCost &&
      playerParts >= ap.upgradePartsCost;

    const barPct =
      ap.state === 'REPAIRING' ? ap.repairProgressPct : ap.integrityPct;
    const barColor =
      ap.state === 'BROKEN'
        ? 'bg-rose-500'
        : ap.state === 'REPAIRING'
          ? 'bg-sky-400'
          : ap.state === 'UPGRADED'
            ? 'bg-cyan-400'
            : ap.state === 'DAMAGED'
              ? 'bg-amber-400'
              : 'bg-emerald-400';

    return (
      <div
        key={ap.id}
        className={`rounded-md border px-2 py-1.5 transition-colors ${
          ap.underAttack || ap.state === 'BROKEN'
            ? 'bg-rose-950/55 border-rose-500/60'
            : 'bg-slate-900/75 border-slate-800/90'
        }`}
      >
        <div className="flex items-center justify-between gap-1.5 text-[10px]">
          <div className="min-w-0 flex items-center gap-1">
            {ap.underAttack && (
              <AlertTriangle className="w-3 h-3 text-rose-400 shrink-0 animate-pulse" />
            )}
            <span className="text-slate-100 font-medium truncate">
              {ap.name}
            </span>
          </div>
          <span
            className={`font-mono-tabular font-semibold whitespace-nowrap ${meta.colorClass}`}
          >
            {ap.state === 'REPAIRING'
              ? `${ap.repairProgressPct}%`
              : `Nv.${currentLevel}/${maxLevel}`}
          </span>
        </div>

        <div className="mt-1 flex items-center gap-1.5">
          <span className="text-[9px] text-slate-400 shrink-0 w-12">
            {ACCESS_KIND_SHORT[ap.kind]}
          </span>
          <div className="h-1 flex-1 rounded-full bg-slate-800 overflow-hidden">
            <div
              className={`h-full transition-all ${barColor}`}
              style={{ width: `${Math.max(0, Math.min(100, barPct))}%` }}
            />
          </div>
          <span className="text-[9px] font-mono-tabular text-slate-300 w-7 text-right">
            {ap.integrityPct}%
          </span>
        </div>

        <div className="mt-1.5 flex items-center justify-between gap-1">
          <span className="text-[9px] font-mono-tabular text-slate-400">
            {ap.allowsEnemyEntry ? 'ABIERTO' : 'SELLADO'} · {ap.damageResistancePct}% RES
          </span>
          <div className="flex items-center gap-1">
          {canRepair && ap.state !== 'REPAIRING' && (
            <button
              type="button"
              onClick={() =>
                onCampaignAction({
                  action: 'REPAIR_ACCESS_POINT',
                  accessPointId: ap.id,
                })
              }
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-500/20 hover:bg-sky-500/35 border border-sky-400/45 text-[9px] font-medium text-sky-100 cursor-pointer transition-colors"
            >
              <Wrench className="w-2.5 h-2.5" />
              <span>Reparar</span>
            </button>
          )}
          {canUpgrade && (
            <button
              type="button"
              disabled={!hasUpgradeFunds}
              title={`Mejorar a Nv.${currentLevel + 1}/${maxLevel} (${ap.upgradeModulesCost} Mód · ${ap.upgradePartsCost} Pz)`}
              onClick={() =>
                onCampaignAction({
                  action: 'UPGRADE_ACCESS_POINT',
                  accessPointId: ap.id,
                })
              }
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[9px] font-medium transition-colors ${
                hasUpgradeFunds
                  ? 'bg-cyan-500/20 hover:bg-cyan-500/35 border-cyan-400/45 text-cyan-100 cursor-pointer'
                  : 'bg-slate-900/60 border-slate-700/60 text-slate-500 cursor-not-allowed'
              }`}
            >
              <ArrowUpCircle className="w-2.5 h-2.5" />
              <span>
                Mejorar ({ap.upgradeModulesCost}M/{ap.upgradePartsCost}P)
              </span>
            </button>
          )}
          {!canUpgrade && currentLevel >= maxLevel && (
            <span className="text-[9px] font-mono-tabular font-semibold text-cyan-300">
              MAX
            </span>
          )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <>
      {/* Panel discreto de campaña cooperativa en la esquina superior izquierda */}
      {showCombatHud && !isAnyOverlayModalOpen && (
        <aside
          aria-label="Objetivo de campaña cooperativa"
          className={`pointer-events-auto fixed z-15 rounded-lg bg-slate-950/88 border border-slate-700/80 shadow-xl backdrop-blur-md text-slate-100 overflow-y-auto touch-scroll-y scifi-scroll ${
            isCompactViewport
              ? 'top-[6.75rem] left-2 w-[min(14rem,calc(100vw-6.5rem))] max-h-[42dvh] px-2.5 py-1.5'
              : 'top-12 left-3 w-68 max-h-[65dvh] px-3 py-2.5'
          }`}
        >
          {/* Cabecera compacta de fase */}
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
              <span className="text-[10px] font-mono-tabular uppercase tracking-wider text-cyan-300 font-semibold truncate">
                Campaña · Fase {campaign.currentPhaseOrder}/{totalPhases}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setCollapsed((v) => !v)}
              className="text-slate-400 hover:text-cyan-200 p-0.5 rounded cursor-pointer"
              aria-label={collapsed ? 'Expandir objetivo' : 'Contraer objetivo'}
            >
              {collapsed ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronUp className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          {/* Objetivo activo siempre visible incluso en modo compacto */}
          <div className="mt-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-50 leading-tight truncate">
                {objectiveTitle}
              </h3>
              <span className="text-xs font-mono-tabular font-bold text-cyan-200 shrink-0">
                {campaign.phaseProgressCurrent}/{campaign.phaseProgressTarget}
              </span>
            </div>
            <div className="mt-1 h-1.5 rounded-full bg-slate-800/95 overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${
                  campaign.hangarLiberated
                    ? 'bg-emerald-400'
                    : isPhase3 && brokenCount > 0
                      ? 'bg-amber-400'
                      : 'bg-cyan-400'
                }`}
                style={{ width: `${progressRatio}%` }}
              />
            </div>
          </div>

          {!collapsed && (
            <div className="mt-2 pt-2 border-t border-slate-800/90 space-y-2">
              {phaseDescription && (
                <p className="text-[10px] text-slate-300/85 leading-snug">
                  {phaseDescription}
                </p>
              )}

              {/* Estado de llave / Hangar */}
              <div className="flex items-center justify-between gap-2 text-[10px] font-mono-tabular">
                <span className="inline-flex items-center gap-1 text-slate-300">
                  {campaign.hangarLiberated ? (
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                  ) : campaign.hangarKeyGranted ? (
                    <KeyRound className="w-3.5 h-3.5 text-amber-300" />
                  ) : (
                    <Lock className="w-3.5 h-3.5 text-amber-400" />
                  )}
                  <span>
                    {campaign.hangarLiberated
                      ? 'Hangar asegurado'
                      : campaign.hangarKeyGranted
                        ? 'Llave obtenida'
                        : 'Hangar bloqueado'}
                  </span>
                </span>
                <span
                  className={
                    campaign.hangarLiberated
                      ? 'text-emerald-300 font-semibold'
                      : campaign.hangarDoorUnlocked
                        ? 'text-cyan-300 font-semibold'
                        : 'text-amber-300'
                  }
                >
                  {campaign.hangarLiberated
                    ? 'SEGURO'
                    : campaign.hangarDoorUnlocked
                      ? 'ABIERTO'
                      : 'SELLADO'}
                </span>
              </div>

              {/* Sección Fase 3: Naves de desembarque enemigas */}
              {isPhase3 && campaign.dropships.length > 0 && (
                <div className="pt-1 border-t border-slate-800/80 space-y-1">
                  <div className="text-[10px] font-mono-tabular font-semibold uppercase tracking-wide text-orange-300">
                    Naves de asalto ({campaign.dropships.length})
                  </div>
                  {campaign.dropships.map((ds: CampaignDropshipSnapshot) => {
                    const dsMeta = DROPSHIP_STATE_META[ds.state];
                    const hpPct = Math.max(
                      0,
                      Math.min(100, Math.round((ds.hp / Math.max(1, ds.maxHp)) * 100))
                    );
                    return (
                      <div
                        key={ds.id}
                        className={`rounded-md border px-2 py-1 text-[10px] ${
                          ds.state === 'DESTROYED'
                            ? 'bg-emerald-950/40 border-emerald-500/45'
                            : 'bg-orange-950/45 border-orange-500/50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-medium text-slate-100 truncate">
                            {ds.name}
                          </span>
                          <span
                            className={`font-mono-tabular font-semibold whitespace-nowrap text-[9px] ${dsMeta.colorClass}`}
                          >
                            {dsMeta.label}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center gap-1.5">
                          <div className="h-1 flex-1 rounded-full bg-slate-800 overflow-hidden">
                            <div
                              className={`h-full transition-all ${
                                ds.state === 'DESTROYED'
                                  ? 'bg-emerald-400'
                                  : 'bg-orange-400'
                              }`}
                              style={{ width: `${hpPct}%` }}
                            />
                          </div>
                          <span className="text-[9px] font-mono-tabular text-slate-300">
                            {ds.destroyedBeforeDisembark
                              ? '0 tropas'
                              : `${ds.troopsDeployed}/${ds.troopsTotal} trp`}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Sección Fase 3: Puntos de acceso e infiltración */}
              {isPhase3 && campaign.accessPoints.length > 0 && (
                <div className="pt-1 border-t border-slate-800/80 space-y-1.5">
                  <button
                    type="button"
                    onClick={() => setAccessExpanded((v) => !v)}
                    className="w-full flex items-center justify-between text-[10px] font-mono-tabular text-slate-300 hover:text-cyan-200 cursor-pointer"
                  >
                    <span className="font-semibold uppercase tracking-wide">
                      Accesos ({campaign.accessPoints.length})
                      {underAttackCount > 0 && (
                        <span className="ml-1.5 text-rose-300">
                          · {underAttackCount} bajo ataque
                        </span>
                      )}
                      {underAttackCount === 0 && brokenCount > 0 && (
                        <span className="ml-1.5 text-amber-300">
                          · {brokenCount} roto(s)
                        </span>
                      )}
                    </span>
                    {accessExpanded ? (
                      <ChevronUp className="w-3 h-3" />
                    ) : (
                      <ChevronDown className="w-3 h-3" />
                    )}
                  </button>

                  {accessExpanded && (
                    <div className="space-y-1 max-h-56 overflow-y-auto pr-0.5">
                      {campaign.accessPoints.map(renderAccessRow)}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </aside>
      )}

      {/* Banner temporal de completado / obtención de llave / alerta crítica */}
      {visibleBanner && !isAnyOverlayModalOpen && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed inset-x-0 top-20 sm:top-24 z-30 flex justify-center px-4"
        >
          {visibleBanner.kind === 'PHASE_COMPLETED' ? (
            <div className="max-w-md w-full rounded-xl bg-slate-950/92 border border-emerald-400/75 shadow-2xl backdrop-blur-md px-6 py-4 text-center">
              <div className="flex items-center justify-center gap-2 text-emerald-300 mb-1">
                <CheckCircle2 className="w-5 h-5" />
                <span className="text-lg sm:text-xl font-bold tracking-[0.18em] uppercase text-emerald-200">
                  {visibleBanner.kicker || 'COMPLETADO'}
                </span>
              </div>
              <div className="text-sm sm:text-base font-semibold text-slate-50">
                {visibleBanner.title}
              </div>
              {visibleBanner.subtitle && (
                <div className="mt-1 text-[11px] text-slate-300/90 leading-snug">
                  {visibleBanner.subtitle}
                </div>
              )}
              {visibleBanner.rewardText && (
                <div className="mt-1.5 text-xs font-mono-tabular text-cyan-200/95">
                  Recompensa: {visibleBanner.rewardText}
                </div>
              )}
            </div>
          ) : visibleBanner.kind === 'KEY_OBTAINED' ? (
            <div className="max-w-md w-full rounded-xl bg-slate-950/92 border border-amber-400/75 shadow-2xl backdrop-blur-md px-5 py-3 text-center">
              <div className="flex items-center justify-center gap-2 text-amber-300">
                <KeyRound className="w-4 h-4" />
                <span className="text-xs font-mono-tabular font-bold tracking-widest uppercase">
                  {visibleBanner.kicker || 'OBJETO DE MISIÓN'}
                </span>
              </div>
              <div className="mt-1 text-sm font-semibold text-amber-100">
                {visibleBanner.title}
              </div>
              {visibleBanner.subtitle && (
                <div className="mt-0.5 text-[11px] text-amber-200/80">
                  {visibleBanner.subtitle}
                </div>
              )}
            </div>
          ) : (
            <div className="max-w-md w-full rounded-lg bg-rose-950/92 border border-rose-400/75 shadow-xl backdrop-blur-md px-4 py-2 text-center">
              <div className="flex items-center justify-center gap-1.5 text-rose-200 text-xs font-mono-tabular font-bold">
                <AlertTriangle className="w-3.5 h-3.5 text-rose-300" />
                <span>
                  {visibleBanner.title} · {visibleBanner.subtitle}
                </span>
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
};
