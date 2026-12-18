import React, { useCallback, useEffect, useState } from 'react';
import {
  getCosmeticShopItem,
  type RankingCategory,
  type RankingEntryDto,
  type RankingResponseDto,
} from '../../shared/config/CosmeticsAndRankingConfig';
import { playerCosmeticStore } from '../game/systems/PlayerCosmeticStore';
import {
  accountClient,
  type AccountClientSnapshot,
} from '../network/AccountClient';
import {
  GreenBadgeIcon,
  SciFiButton,
  SciFiGlassTile,
  SciFiHeaderStrip,
  SciFiPanel,
} from './SciFiUiKit';

interface RankingModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly accountSnapshot: AccountClientSnapshot;
  readonly onOpenAccountModal?: () => void;
  readonly onOpenProfile?: () => void;
}

const RANKING_TABS: readonly {
  readonly id: RankingCategory;
  readonly label: string;
  readonly subtitle: string;
}[] = [
  {
    id: 'GLOBAL',
    label: 'Global',
    subtitle: 'Puntuación combinada (PVP, Nivel, Combate y Parries)',
  },
  {
    id: 'PVP',
    label: 'PVP 1 vs 1',
    subtitle: 'Puntos de Victoria, victorias y bajas competitivas',
  },
  {
    id: 'LEVEL',
    label: 'Nivel / Arena',
    subtitle: 'Nivel de piloto y mejor puntuación en Supervivencia',
  },
];

export const RankingModal: React.FC<RankingModalProps> = ({
  isOpen,
  onClose,
  accountSnapshot,
  onOpenAccountModal,
  onOpenProfile,
}) => {
  const [category, setCategory] = useState<RankingCategory>('GLOBAL');
  const [rankingData, setRankingData] = useState<RankingResponseDto | null>(
    null
  );
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const loadRanking = useCallback(async (selectedCategory: RankingCategory) => {
    setIsLoading(true);
    setErrorText(null);
    const res = await accountClient.fetchRanking(selectedCategory, 30);
    if (res.ok && res.data) {
      setRankingData(res.data);
    } else {
      setErrorText(
        res.message ??
          'No se pudo obtener el ranking en línea. Verifica tu conexión.'
      );
    }
    setIsLoading(false);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    void loadRanking(category);
  }, [isOpen, category, loadRanking]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const activeTabMeta =
    RANKING_TABS.find((t) => t.id === category) ?? RANKING_TABS[0];
  const localSummary = playerCosmeticStore.getLocalRankingSummary();
  const viewerAccountId = accountSnapshot.account?.accountId ?? null;
  const myRank: RankingEntryDto | null = rankingData?.myRank ?? null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Ranking Global de Geometric Arena"
      data-testid="ranking-modal"
      className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-1.5 sm:p-5 select-none"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <SciFiPanel
        variant="modal-header-line"
        className="w-full max-w-4xl max-h-[95dvh] sm:max-h-[92dvh] flex flex-col overflow-hidden"
      >
        {/* Cabecera compacta fija de 1 fila */}
        <SciFiHeaderStrip className="shrink-0 flex items-center justify-between gap-2 px-3 sm:px-6 py-2 sm:py-3.5 border-b border-teal-500/30">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <GreenBadgeIcon name="STAR" tone="amber" size={26} className="shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm sm:text-lg font-extrabold tracking-wider uppercase text-teal-50 truncate">
                RANKING DE PILOTOS
              </h2>
              <p className="hidden sm:block text-[11px] font-mono-tabular text-teal-300/80 truncate">
                {activeTabMeta.subtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <SciFiButton
              size="sm"
              tone="mint"
              disabled={isLoading}
              onClick={() => void loadRanking(category)}
            >
              <span>{isLoading ? '...' : 'Actualizar'}</span>
            </SciFiButton>
            {onOpenProfile && (
              <SciFiButton
                size="sm"
                tone="mint"
                onClick={onOpenProfile}
                className="hidden md:inline-flex"
              >
                <span>Mi Perfil</span>
              </SciFiButton>
            )}
            <SciFiButton size="sm" tone="rose" onClick={onClose}>
              <span>Cerrar</span>
            </SciFiButton>
          </div>
        </SciFiHeaderStrip>

        {/* Todo el cuerpo (pestañas + tu posición + tabla) en un único scroll limpio para que siempre sea visible en móviles */}
        <div className="flex-1 min-h-0 overflow-y-auto touch-scroll-y scifi-scroll">
          {/* Pestañas de clasificación */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-3 sm:px-6 py-2 border-b border-teal-500/20 bg-[#031014]/85">
            <div
              className="flex items-center gap-1.5 overflow-x-auto touch-scroll-x pb-0.5 sm:pb-0"
              role="tablist"
            >
              {RANKING_TABS.map((tab) => {
                const active = category === tab.id;
                return (
                  <SciFiButton
                    key={tab.id}
                    role="tab"
                    aria-selected={active}
                    size="sm"
                    tone={active ? 'amber' : 'mint'}
                    active={active}
                    className="shrink-0"
                    onClick={() => setCategory(tab.id)}
                  >
                    <span>{tab.label}</span>
                  </SciFiButton>
                );
              })}
              {onOpenProfile && (
                <SciFiButton
                  size="sm"
                  tone="mint"
                  onClick={onOpenProfile}
                  className="md:hidden shrink-0"
                >
                  <span>Mi Perfil</span>
                </SciFiButton>
              )}
            </div>

            <span className="text-[10px] sm:text-[11px] font-mono-tabular text-teal-300/80">
              {rankingData
                ? `${rankingData.totalPlayers.toLocaleString('es-ES')} pilotos clasificados`
                : 'Clasificación global'}
            </span>
          </div>

          {/* Tarjeta con la posición propia del jugador */}
          <div className="px-3 sm:px-6 pt-3 pb-2">
            <SciFiGlassTile
              selected
              className="border border-cyan-400/45 px-3 sm:px-4 py-2.5 sm:py-3 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3"
            >
            {accountSnapshot.isAuthenticated && myRank ? (
              <>
                <div className="flex items-center gap-3 min-w-0">
                  <div className="px-3 py-1.5 rounded-lg bg-amber-950/70 border border-amber-400/55 text-center shrink-0">
                    <span className="block text-[9px] font-mono-tabular uppercase text-amber-300/80">
                      Tu Posición
                    </span>
                    <span
                      className="text-lg font-mono-tabular font-extrabold text-amber-100"
                      data-testid="ranking-my-position"
                    >
                      #{myRank.position}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-extrabold text-teal-50 truncate">
                        @{myRank.username}
                      </span>
                      <span
                        className="text-[11px] font-mono-tabular font-bold uppercase"
                        style={{ color: myRank.tierAccentHex }}
                      >
                        {myRank.tierLabel}
                      </span>
                    </div>
                    <p className="text-[11px] font-mono-tabular text-teal-200/80">
                      Nivel {myRank.level} · {myRank.pvpVictoryPoints} PV PVP ·{' '}
                      {myRank.achievementsUnlockedCount} Logros
                    </p>
                  </div>
                </div>
                <div className="text-right font-mono-tabular">
                  <span className="block text-[10px] uppercase text-cyan-300/80">
                    Puntuación Global
                  </span>
                  <span className="text-base font-extrabold text-cyan-100">
                    {myRank.rankingScore.toLocaleString('es-ES')} pts
                  </span>
                </div>
              </>
            ) : (
              <>
                <div className="space-y-0.5 min-w-0">
                  <span className="text-xs font-bold text-teal-100 block">
                    {accountSnapshot.isAuthenticated
                      ? 'Sin clasificación registrada todavía'
                      : 'Modo Local / Invitado'}
                  </span>
                  <span className="text-[11px] font-mono-tabular text-teal-200/80 block">
                    División local: {localSummary.tier.label} · Nivel{' '}
                    {localSummary.level} · {localSummary.score.toLocaleString('es-ES')} pts
                  </span>
                </div>
                {!accountSnapshot.isAuthenticated && onOpenAccountModal && (
                  <SciFiButton
                    size="sm"
                    tone="amber"
                    onClick={onOpenAccountModal}
                  >
                    <span>Iniciar Sesión para Clasificar</span>
                  </SciFiButton>
                )}
              </>
            )}
          </SciFiGlassTile>
        </div>

        {/* Tabla del Ranking dentro del scroll unificado */}
        <div className="px-3 sm:px-6 pb-4 pt-2">
          {errorText && (
            <div className="mb-3 px-3.5 py-2.5 rounded-lg border border-amber-400/50 bg-amber-950/55 text-xs font-mono-tabular text-amber-200">
              {errorText}
            </div>
          )}

          {isLoading && !rankingData ? (
            <div className="py-12 text-center text-sm font-mono-tabular text-teal-200/80">
              Cargando clasificación de pilotos...
            </div>
          ) : rankingData && rankingData.entries.length > 0 ? (
            <div className="rounded-xl border border-teal-500/30 overflow-x-auto touch-scroll-x bg-[#031014]/90">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-teal-500/25 bg-[#05181f] text-[10px] font-mono-tabular uppercase tracking-wider text-teal-300/85">
                    <th className="py-2.5 px-3 w-14">#</th>
                    <th className="py-2.5 px-3">Piloto</th>
                    <th className="py-2.5 px-3 hidden sm:table-cell">División</th>
                    <th className="py-2.5 px-3 text-right">Nivel</th>
                    <th className="py-2.5 px-3 text-right hidden md:table-cell">
                      PVP (PV / V)
                    </th>
                    <th className="py-2.5 px-3 text-right">Puntos</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-teal-500/15 text-xs">
                  {rankingData.entries.map((entry) => {
                    const isSelf =
                      viewerAccountId !== null &&
                      entry.accountId === viewerAccountId;
                    const titleSpec = getCosmeticShopItem(entry.equippedTitleId);
                    const badgeSpec = getCosmeticShopItem(entry.equippedBadgeId);
                    const rankTone =
                      entry.position === 1
                        ? 'text-amber-300'
                        : entry.position === 2
                          ? 'text-slate-200'
                          : entry.position === 3
                            ? 'text-orange-300'
                            : 'text-teal-300/80';

                    return (
                      <tr
                        key={entry.accountId}
                        data-testid={`ranking-row-${entry.position}`}
                        className={
                          isSelf
                            ? 'bg-emerald-950/55 text-teal-50'
                            : 'hover:bg-[#061c23]/80 text-teal-100'
                        }
                      >
                        <td
                          className={`py-2.5 px-3 font-mono-tabular font-extrabold ${rankTone}`}
                        >
                          #{entry.position}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <GreenBadgeIcon
                              name={badgeSpec?.badgeIconName ?? 'SHIELD'}
                              tone={badgeSpec?.badgeTone ?? 'emerald'}
                              size={24}
                              className="shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="font-bold truncate">
                                  @{entry.username}
                                </span>
                                {isSelf && (
                                  <span className="text-[10px] font-mono-tabular font-bold text-emerald-300">
                                    (TÚ)
                                  </span>
                                )}
                              </div>
                              <span
                                className="block text-[10px] font-mono-tabular truncate"
                                style={{
                                  color: titleSpec?.accentHex ?? '#94a3b8',
                                }}
                              >
                                {titleSpec?.name ?? 'Recluta Aegis'}
                              </span>
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 hidden sm:table-cell font-mono-tabular font-bold">
                          <span style={{ color: entry.tierAccentHex }}>
                            {entry.tierLabel}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-tabular font-bold text-cyan-200">
                          Nv. {entry.level}
                        </td>
                        <td className="py-2.5 px-3 text-right hidden md:table-cell font-mono-tabular text-teal-200/85">
                          {entry.pvpVictoryPoints} PV · {entry.pvpWins}V
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-tabular font-extrabold text-amber-200">
                          {entry.rankingScore.toLocaleString('es-ES')}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="py-12 px-4 text-center rounded-xl border border-teal-500/25 bg-[#031115]/85 space-y-2">
              <p className="text-sm font-bold text-teal-100">
                Aún no hay pilotos registrados en esta tabla
              </p>
              <p className="text-xs text-teal-200/75">
                Crea una cuenta o juega partidas en Online, PVP o Supervivencia para aparecer en el Ranking Global.
              </p>
            </div>
          )}
        </div>
        </div>
      </SciFiPanel>
    </div>
  );
};
