import React, { useEffect, useMemo, useState } from 'react';
import { Coins } from 'lucide-react';
import {
  getCosmeticShopItem,
  type EvaluatedAchievement,
  type RankingEntryDto,
} from '../../shared/config/CosmeticsAndRankingConfig';
import { EVOLUTION_DEFINITIONS } from '../game/config/EvolutionConfig';
import {
  playerCosmeticStore,
  type EquippedCosmeticsSnapshot,
} from '../game/systems/PlayerCosmeticStore';
import {
  accountClient,
  type AccountClientSnapshot,
} from '../network/AccountClient';
import {
  GreenBadgeIcon,
  SciFiBar,
  SciFiButton,
  SciFiGlassTile,
  SciFiHeaderStrip,
  SciFiPanel,
} from './SciFiUiKit';
import { GladiatorProfilePanel } from './GladiatorProfilePanel';
import { TankPreviewSvg } from './TankPreviewSvg';

export type ProfileModalTab = 'PILOT' | 'GLADIATOR';

interface ProfileModalProps {
  readonly isOpen: boolean;
  readonly initialTab?: ProfileModalTab;
  readonly initialAchievementFilter?: AchievementFilter;
  readonly onClose: () => void;
  readonly accountSnapshot: AccountClientSnapshot;
  readonly onOpenShop: () => void;
  readonly onOpenMedievalShop?: () => void;
  readonly onOpenRanking: () => void;
  readonly onOpenAccountModal?: () => void;
}

export type AchievementFilter =
  | 'ALL'
  | 'SUPERVIVENCIA'
  | 'ARENA MEDIEVAL'
  | 'UNLOCKED'
  | 'PENDING';

export const ProfileModal: React.FC<ProfileModalProps> = ({
  isOpen,
  initialTab = 'PILOT',
  initialAchievementFilter = 'ALL',
  onClose,
  accountSnapshot,
  onOpenShop,
  onOpenMedievalShop,
  onOpenRanking,
  onOpenAccountModal,
}) => {
  const [activeTab, setActiveTab] = useState<ProfileModalTab>(initialTab);
  const [cosmetics, setCosmetics] = useState<EquippedCosmeticsSnapshot>(() =>
    playerCosmeticStore.getEquippedSnapshot()
  );
  const [filter, setFilter] = useState<AchievementFilter>(initialAchievementFilter);
  const [myRank, setMyRank] = useState<RankingEntryDto | null>(null);
  const [totalRankedPlayers, setTotalRankedPlayers] = useState<number>(0);
  const [isLoadingRank, setIsLoadingRank] = useState<boolean>(false);
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    readonly tone: 'ok' | 'error';
    readonly text: string;
  } | null>(null);

  useEffect(() => {
    return playerCosmeticStore.subscribe(setCosmetics);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setActiveTab(initialTab);
    setFilter(initialAchievementFilter);
    setFeedback(null);
    let cancelled = false;
    if (accountSnapshot.isAuthenticated) {
      setIsLoadingRank(true);
      void accountClient.fetchRanking('GLOBAL', 25).then((res) => {
        if (cancelled) return;
        if (res.ok && res.data) {
          setMyRank(res.data.myRank);
          setTotalRankedPlayers(res.data.totalPlayers);
        }
        setIsLoadingRank(false);
      });
    } else {
      setMyRank(null);
      setTotalRankedPlayers(0);
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      cancelled = true;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, initialTab, initialAchievementFilter, accountSnapshot.isAuthenticated, accountSnapshot.progress, onClose]);

  const metrics = useMemo(
    () => playerCosmeticStore.getActiveMetrics(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cosmetics, accountSnapshot.progress]
  );

  const achievements = useMemo(
    () => playerCosmeticStore.getEvaluatedAchievements(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cosmetics, accountSnapshot.progress]
  );

  const localRankSummary = useMemo(
    () => playerCosmeticStore.getLocalRankingSummary(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cosmetics, accountSnapshot.progress]
  );

  const survivalRecords = useMemo(
    () => playerCosmeticStore.getSurvivalRecords(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cosmetics, accountSnapshot.progress]
  );

  if (!isOpen) return null;

  const unlockedCount = achievements.filter((a) => a.unlocked).length;
  const claimableCount = achievements.filter(
    (a) => a.unlocked && !a.claimed
  ).length;
  const survivalAchievements = achievements.filter(
    (a) => a.category === 'SUPERVIVENCIA'
  );
  const survivalUnlockedCount = survivalAchievements.filter(
    (a) => a.unlocked
  ).length;
  const medievalAchievements = achievements.filter(
    (a) => a.category === 'ARENA MEDIEVAL'
  );
  const medievalUnlockedCount = medievalAchievements.filter(
    (a) => a.unlocked
  ).length;

  const filteredAchievements = achievements.filter((achv) => {
    if (filter === 'SUPERVIVENCIA') return achv.category === 'SUPERVIVENCIA';
    if (filter === 'ARENA MEDIEVAL') return achv.category === 'ARENA MEDIEVAL';
    if (filter === 'UNLOCKED') return achv.unlocked;
    if (filter === 'PENDING') return !achv.unlocked;
    return true;
  });

  const equippedTitle = getCosmeticShopItem(cosmetics.titleId);
  const equippedBadge = getCosmeticShopItem(cosmetics.badgeId);
  const equippedSkin = getCosmeticShopItem(cosmetics.skinId);

  const pilotName =
    accountSnapshot.isAuthenticated && accountSnapshot.account
      ? `@${accountSnapshot.account.username}`
      : 'Piloto Local';

  const nextLevelProgressPercent = Math.min(
    100,
    Math.round(((metrics.totalXp % 500) / 500) * 100)
  );

  const handleClaimAchievement = async (achv: EvaluatedAchievement) => {
    if (claimingId || !achv.unlocked || achv.claimed) return;
    setFeedback(null);

    if (accountSnapshot.isAuthenticated) {
      setClaimingId(achv.id);
      try {
        const res = await accountClient.claimAchievement(achv.id);
        setFeedback({
          tone: res.ok ? 'ok' : 'error',
          text: res.message,
        });
      } finally {
        setClaimingId(null);
      }
      return;
    }

    const res = playerCosmeticStore.claimLocalAchievement(achv.id);
    setFeedback({
      tone: res.ok ? 'ok' : 'error',
      text: res.message,
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Perfil del Piloto"
      data-testid="profile-modal"
      className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-1.5 sm:p-5 select-none"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <SciFiPanel
        variant="modal-header-line"
        className="w-full max-w-5xl max-h-[95dvh] sm:max-h-[92dvh] flex flex-col overflow-hidden"
      >
        {/* Cabecera compacta de una sola fila en móvil */}
        <SciFiHeaderStrip className="shrink-0 flex items-center justify-between gap-2 px-3 sm:px-6 py-2 sm:py-3.5 border-b border-teal-500/30">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <GreenBadgeIcon
              name={equippedBadge?.badgeIconName ?? 'SHIELD'}
              tone={equippedBadge?.badgeTone ?? 'emerald'}
              size={28}
              className="shrink-0"
            />
            <div className="min-w-0">
              <h2 className="text-sm sm:text-lg font-extrabold tracking-wider uppercase text-teal-50 truncate">
                PERFIL DE PILOTO
              </h2>
              <p className="hidden sm:block text-[11px] font-mono-tabular text-teal-300/80 truncate">
                Nivel, posición de ranking, estadísticas y logros con recompensa en Estelas y Monedas de Oro
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <SciFiButton
              size="sm"
              tone="amber"
              onClick={onOpenShop}
              className="hidden md:inline-flex"
            >
              <GreenBadgeIcon name="SHOP" tone="amber" size={16} />
              <span>Tienda</span>
            </SciFiButton>
            <SciFiButton
              size="sm"
              tone="mint"
              onClick={onOpenRanking}
              className="hidden md:inline-flex"
            >
              <GreenBadgeIcon name="STAR" tone="cyan" size={16} />
              <span>Ranking</span>
            </SciFiButton>
            {onOpenAccountModal && (
              <SciFiButton
                size="sm"
                tone="mint"
                onClick={onOpenAccountModal}
                className="hidden md:inline-flex"
              >
                <span>
                  {accountSnapshot.isAuthenticated ? 'Cuenta' : 'Iniciar Sesión'}
                </span>
              </SciFiButton>
            )}
            <SciFiButton size="sm" tone="rose" onClick={onClose}>
              <span>Cerrar</span>
            </SciFiButton>
          </div>
        </SciFiHeaderStrip>

        {/* Selector de pestañas: Piloto Espacial vs Gladiador Medieval */}
        <div
          className="shrink-0 flex items-center gap-1.5 px-3 sm:px-6 py-2 border-b border-teal-500/20 bg-[#031014]/85"
          role="tablist"
        >
          <SciFiButton
            role="tab"
            aria-selected={activeTab === 'PILOT'}
            size="sm"
            tone={activeTab === 'PILOT' ? 'mint' : 'mint'}
            active={activeTab === 'PILOT'}
            onClick={() => setActiveTab('PILOT')}
            data-testid="profile-tab-pilot"
          >
            <span>Piloto Espacial</span>
          </SciFiButton>
          <SciFiButton
            role="tab"
            aria-selected={activeTab === 'GLADIATOR'}
            size="sm"
            tone="amber"
            active={activeTab === 'GLADIATOR'}
            onClick={() => setActiveTab('GLADIATOR')}
            data-testid="profile-tab-gladiator"
          >
            <span>Gladiador Medieval</span>
            {(accountSnapshot.progress?.gladiator?.availableAttributePoints ?? 0) > 0 && (
              <span className="ml-1 px-1.5 py-0.5 rounded-full bg-amber-300 text-stone-950 text-[10px] font-mono-tabular font-black leading-none">
                +{accountSnapshot.progress?.gladiator?.availableAttributePoints}
              </span>
            )}
          </SciFiButton>
        </div>

        {/* Contenido desplazable con scroll temático Bar_1 + Slider_1 */}
        <div className="flex-1 min-h-0 overflow-y-auto touch-scroll-y scifi-scroll p-3 sm:p-6 space-y-4 sm:space-y-5">
          {/* Accesos rápidos en móvil dentro del scroll para no robar altura fija */}
          <div className="flex md:hidden items-center gap-1.5 flex-wrap">
            <SciFiButton
              size="sm"
              tone="amber"
              onClick={
                activeTab === 'GLADIATOR' && onOpenMedievalShop
                  ? onOpenMedievalShop
                  : onOpenShop
              }
            >
              <GreenBadgeIcon name="SHOP" tone="amber" size={15} />
              <span>{activeTab === 'GLADIATOR' ? 'Tienda Medieval' : 'Tienda'}</span>
            </SciFiButton>
            <SciFiButton size="sm" tone="mint" onClick={onOpenRanking}>
              <GreenBadgeIcon name="STAR" tone="cyan" size={15} />
              <span>Ranking</span>
            </SciFiButton>
            {onOpenAccountModal && (
              <SciFiButton size="sm" tone="mint" onClick={onOpenAccountModal}>
                <span>
                  {accountSnapshot.isAuthenticated ? 'Cuenta' : 'Entrar'}
                </span>
              </SciFiButton>
            )}
          </div>

          {activeTab === 'GLADIATOR' ? (
            <GladiatorProfilePanel
              accountSnapshot={accountSnapshot}
              onOpenMedievalShop={onOpenMedievalShop ?? onOpenShop}
              onOpenAccountModal={onOpenAccountModal}
            />
          ) : (
            <>
          {/* Resumen principal: Nave equipada + Nivel + Ranking */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 sm:gap-4">
            {/* Identidad y nave */}
            <SciFiGlassTile
              selected
              className="lg:col-span-5 border border-teal-500/35 p-3.5 sm:p-4 flex flex-col sm:flex-row items-center sm:items-center gap-3.5 sm:gap-4"
            >
              <div
                className="w-24 h-24 rounded-2xl border border-emerald-400/50 bg-[#020c10] flex items-center justify-center shrink-0"
                style={{
                  backgroundImage:
                    'radial-gradient(rgba(52, 211, 153, 0.18) 1px, transparent 1px)',
                  backgroundSize: '10px 10px',
                }}
              >
                <TankPreviewSvg
                  evolution={EVOLUTION_DEFINITIONS[0]}
                  skinId={cosmetics.skinId}
                  size={78}
                />
              </div>

              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex items-center gap-2">
                  <h3 className="text-lg font-extrabold text-teal-50 truncate">
                    {pilotName}
                  </h3>
                </div>
                <p
                  className="text-xs font-mono-tabular font-bold uppercase tracking-wider"
                  style={{ color: equippedTitle?.accentHex ?? '#94a3b8' }}
                >
                  {equippedTitle?.name ?? 'Recluta Aegis'}
                </p>
                <p className="text-[11px] font-mono-tabular text-teal-300/80">
                  Skin equipada: {equippedSkin?.name ?? 'Aegis Estándar'}
                </p>

                <div className="pt-1 space-y-1">
                  <div className="flex items-center justify-between text-[11px] font-mono-tabular">
                    <span className="font-bold text-cyan-200">
                      NIVEL {metrics.level}
                    </span>
                    <span className="text-teal-300/75">
                      {nextLevelProgressPercent}% sig. nivel
                    </span>
                  </div>
                  <SciFiBar
                    percent={Math.max(8, nextLevelProgressPercent)}
                    heightClass="h-2"
                    useMintSpriteFill
                    segmented
                  />
                </div>
              </div>
            </SciFiGlassTile>

            {/* Posición de Ranking y Estelas */}
            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <SciFiGlassTile className="border border-amber-400/45 p-4 flex flex-col justify-between gap-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-mono-tabular uppercase tracking-wider text-amber-300/85">
                    Posición de Ranking
                  </span>
                  <span
                    className="text-xs font-mono-tabular font-extrabold uppercase"
                    style={{
                      color:
                        myRank?.tierAccentHex ?? localRankSummary.tier.accentHex,
                    }}
                  >
                    {myRank?.tierLabel ?? localRankSummary.tier.label}
                  </span>
                </div>

                <div className="flex items-baseline gap-2 font-mono-tabular">
                  <span
                    className="text-3xl font-extrabold text-amber-100"
                    data-testid="profile-ranking-position"
                  >
                    {accountSnapshot.isAuthenticated
                      ? isLoadingRank
                        ? '...'
                        : myRank
                          ? `#${myRank.position}`
                          : '—'
                      : 'Local'}
                  </span>
                  <span className="text-xs text-teal-200/75">
                    {accountSnapshot.isAuthenticated && totalRankedPlayers > 0
                      ? `de ${totalRankedPlayers.toLocaleString('es-ES')} pilotos`
                      : `${localRankSummary.score.toLocaleString('es-ES')} pts`}
                  </span>
                </div>

                <p className="text-[11px] text-teal-200/75">
                  {accountSnapshot.isAuthenticated
                    ? `Puntuación Global: ${(myRank?.rankingScore ?? localRankSummary.score).toLocaleString('es-ES')} pts`
                    : 'Inicia sesión para registrar tu puesto en el Ranking Global.'}
                </p>
              </SciFiGlassTile>

              <SciFiGlassTile className="border border-cyan-400/40 p-4 flex flex-col justify-between gap-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-mono-tabular uppercase tracking-wider text-cyan-300/85">
                    Resumen de Logros y Saldo
                  </span>
                  <GreenBadgeIcon name="STAR" tone="amber" size={20} />
                </div>

                <div className="grid grid-cols-3 gap-2 font-mono-tabular">
                  <div>
                    <span className="block text-[10px] uppercase text-teal-300/75">
                      Logros
                    </span>
                    <span
                      className="text-xl sm:text-2xl font-extrabold text-emerald-200"
                      data-testid="profile-achievements-count"
                    >
                      {unlockedCount}/{achievements.length}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10px] uppercase text-amber-300/75">
                      Estelas
                    </span>
                    <span
                      className="text-xl sm:text-2xl font-extrabold text-amber-200"
                      data-testid="profile-estelas-balance"
                    >
                      {cosmetics.estelas.toLocaleString('es-ES')}
                    </span>
                  </div>
                  <div>
                    <span className="inline-flex items-center gap-1 text-[10px] uppercase text-yellow-300/85">
                      <Coins className="w-3 h-3 text-yellow-300 shrink-0" />
                      Oro
                    </span>
                    <span
                      className="block text-xl sm:text-2xl font-extrabold text-yellow-200"
                      data-testid="profile-gold-balance"
                    >
                      {cosmetics.goldCoins.toLocaleString('es-ES')}
                    </span>
                  </div>
                </div>

                <p className="text-[11px] font-mono-tabular text-teal-200/80">
                  {claimableCount > 0
                    ? `${claimableCount} recompensa(s) lista(s) para reclamar`
                    : 'Completa logros para ganar Estelas y Monedas de Oro'}
                </p>
              </SciFiGlassTile>
            </div>
          </div>

          {/* Métricas de combate */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 font-mono-tabular">
            {[
              { label: 'Nivel Piloto', value: `Nv. ${metrics.level}`, tone: 'text-cyan-200' },
              {
                label: 'Puntos PVP',
                value: `${metrics.pvpVictoryPoints} PV`,
                tone: 'text-rose-200',
              },
              {
                label: 'Victorias PVP',
                value: String(metrics.pvpWins),
                tone: 'text-amber-200',
              },
              {
                label: 'Enemigos',
                value: metrics.totalEnemiesDefeated.toLocaleString('es-ES'),
                tone: 'text-emerald-200',
              },
              {
                label: 'Polígonos',
                value: metrics.totalPolygonsDestroyed.toLocaleString('es-ES'),
                tone: 'text-teal-200',
              },
              {
                label: 'Desvíos Láser',
                value: String(metrics.totalParries),
                tone: 'text-yellow-200',
              },
            ].map((stat) => (
              <SciFiGlassTile
                key={stat.label}
                className="border border-teal-500/25 px-3 py-2.5"
              >
                <span className="block text-[10px] uppercase text-teal-300/70 truncate">
                  {stat.label}
                </span>
                <span className={`text-base font-extrabold ${stat.tone}`}>
                  {stat.value}
                </span>
              </SciFiGlassTile>
            ))}
          </div>

          {/* Sección dedicada de Récords de Supervivencia */}
          <section
            aria-label="Récords de Supervivencia"
            data-testid="profile-survival-records"
            className="rounded-2xl border border-emerald-400/35 bg-gradient-to-br from-[#041820]/95 via-[#031218]/95 to-[#061c1d]/95 p-3.5 sm:p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-extrabold uppercase tracking-wider text-emerald-200">
                  RÉCORDS DE SUPERVIVENCIA
                </h3>
                <p className="text-[11px] font-mono-tabular text-teal-300/75">
                  Progreso histórico en oleadas, jefes y recolección física
                </p>
              </div>
              <div className="flex items-center gap-2 text-[11px] font-mono-tabular">
                <span className="rounded-lg border border-emerald-400/40 bg-emerald-950/60 px-2.5 py-1 font-bold text-emerald-200">
                  Logros Sup.: {survivalUnlockedCount}/{survivalAchievements.length}
                </span>
                <span className="text-teal-300/75">
                  {survivalRecords.bestRecordDateMs > 0
                    ? `Récord: ${new Date(survivalRecords.bestRecordDateMs).toLocaleDateString('es-ES')}`
                    : 'Sin récord registrado'}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 font-mono-tabular">
              {[
                {
                  label: 'Mejor Oleada',
                  value:
                    survivalRecords.bestWave > 0
                      ? `Oleada ${survivalRecords.bestWave}`
                      : '—',
                  tone: 'text-cyan-200',
                },
                {
                  label: 'Récord Puntos',
                  value: survivalRecords.maxScore.toLocaleString('es-ES'),
                  tone: 'text-emerald-200',
                },
                {
                  label: 'Enemigos Sup.',
                  value: survivalRecords.totalEnemiesDefeated.toLocaleString('es-ES'),
                  tone: 'text-amber-200',
                },
                {
                  label: 'Jefes Derrotados',
                  value: String(survivalRecords.totalBossesDefeated),
                  tone: 'text-rose-200',
                },
                {
                  label: 'Partidas Sup.',
                  value: String(survivalRecords.matchesPlayed),
                  tone: 'text-teal-200',
                },
                {
                  label: 'Orbes / Drops',
                  value: `${survivalRecords.totalOrbsCollected} / ${survivalRecords.totalDropsCollected}`,
                  tone: 'text-violet-200',
                },
              ].map((rec) => (
                <div
                  key={rec.label}
                  className="rounded-xl border border-teal-500/25 bg-[#020d12]/80 px-3 py-2"
                >
                  <span className="block text-[10px] uppercase text-teal-300/70 truncate">
                    {rec.label}
                  </span>
                  <span className={`text-sm sm:text-base font-extrabold ${rec.tone}`}>
                    {rec.value}
                  </span>
                </div>
              ))}
            </div>
          </section>

          {/* Sección de Logros */}
          <section className="space-y-3" aria-label="Logros del Piloto">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-extrabold uppercase tracking-wider text-teal-50">
                  LOGROS Y RECOMPENSAS
                </h3>
                <p className="text-[11px] font-mono-tabular text-teal-300/75">
                  Reclama Estelas (y Monedas de Oro en logros de Arena Medieval) por cada objetivo cumplido
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'ALL', label: `Todos (${achievements.length})` },
                    {
                      id: 'SUPERVIVENCIA',
                      label: `Supervivencia (${survivalUnlockedCount}/${survivalAchievements.length})`,
                    },
                    {
                      id: 'ARENA MEDIEVAL',
                      label: `Arena Medieval (${medievalUnlockedCount}/${medievalAchievements.length})`,
                    },
                    { id: 'UNLOCKED', label: `Completados (${unlockedCount})` },
                    {
                      id: 'PENDING',
                      label: `Pendientes (${achievements.length - unlockedCount})`,
                    },
                  ] as const
                ).map((tab) => (
                  <SciFiButton
                    key={tab.id}
                    size="sm"
                    tone={filter === tab.id ? 'amber' : 'mint'}
                    active={filter === tab.id}
                    onClick={() => setFilter(tab.id)}
                  >
                    <span>{tab.label}</span>
                  </SciFiButton>
                ))}
              </div>
            </div>

            {feedback && (
              <div
                className={`px-3.5 py-2 rounded-lg border text-xs font-mono-tabular ${
                  feedback.tone === 'ok'
                    ? 'bg-emerald-950/75 border-emerald-400/60 text-emerald-200'
                    : 'bg-rose-950/75 border-rose-400/60 text-rose-200'
                }`}
              >
                {feedback.text}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {filteredAchievements.map((achv) => (
                <SciFiGlassTile
                  key={achv.id}
                  interactive
                  selected={achv.unlocked}
                  data-testid={`achievement-${achv.id}`}
                  className={`border p-3.5 flex flex-col justify-between gap-3 ${
                    achv.unlocked
                      ? 'border-emerald-400/55'
                      : 'border-teal-500/25'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="text-[10px] font-mono-tabular uppercase tracking-wider text-teal-300/75">
                          {achv.category}
                        </span>
                        <h4 className="text-sm font-bold text-teal-50">
                          {achv.title}
                        </h4>
                      </div>
                      {achv.rewardCurrency === 'GOLD_COINS' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-yellow-950/75 border border-yellow-400/55 text-[11px] font-mono-tabular font-bold text-yellow-200 shrink-0">
                          <Coins className="w-3 h-3 text-yellow-300 shrink-0" />
                          +{achv.rewardGoldCoins} Oro
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded bg-amber-950/65 border border-amber-400/45 text-[11px] font-mono-tabular font-bold text-amber-200 shrink-0">
                          +{achv.rewardEstelas} Estelas
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-teal-200/75 leading-snug">
                      {achv.description}
                    </p>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-[11px] font-mono-tabular">
                      <span className="text-teal-200/85">
                        {Math.min(achv.currentValue, achv.targetValue).toLocaleString(
                          'es-ES'
                        )}{' '}
                        / {achv.targetValue.toLocaleString('es-ES')}
                      </span>
                      <span
                        className={
                          achv.unlocked ? 'text-emerald-300 font-bold' : 'text-teal-300/70'
                        }
                      >
                        {achv.progressPercent}%
                      </span>
                    </div>

                    <SciFiBar
                      percent={achv.progressPercent}
                      heightClass="h-1.5"
                      useMintSpriteFill={achv.unlocked}
                      fillClassName="bg-cyan-400"
                    />

                    <div className="flex justify-end pt-0.5">
                      {achv.claimed ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-mono-tabular font-bold text-emerald-300">
                          <GreenBadgeIcon name="CHECK" tone="emerald" size={14} />
                          <span>Recompensa reclamada</span>
                        </span>
                      ) : achv.unlocked ? (
                        <SciFiButton
                          size="sm"
                          tone="amber"
                          disabled={claimingId !== null}
                          onClick={() => void handleClaimAchievement(achv)}
                          data-testid={`claim-achievement-${achv.id}`}
                        >
                          <span>
                            {claimingId === achv.id
                              ? 'Reclamando...'
                              : achv.rewardCurrency === 'GOLD_COINS'
                                ? `Reclamar +${achv.rewardGoldCoins} Oro`
                                : `Reclamar +${achv.rewardEstelas} Estelas`}
                          </span>
                        </SciFiButton>
                      ) : (
                        <span className="text-[11px] font-mono-tabular text-teal-300/60">
                          En progreso
                        </span>
                      )}
                    </div>
                  </div>
                </SciFiGlassTile>
              ))}
            </div>
          </section>
            </>
          )}
        </div>
      </SciFiPanel>
    </div>
  );
};
