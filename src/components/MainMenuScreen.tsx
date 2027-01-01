import React, { useEffect, useMemo, useState } from 'react';
import {
  getCosmeticShopItem,
  resolveValidatedLoadoutBonuses,
} from '../../shared/config/CosmeticsAndRankingConfig';
import {
  EVOLUTION_DEFINITIONS,
  INITIAL_EVOLUTION_ID,
} from '../game/config/EvolutionConfig';
import { SAFE_ZONE_PAVER_TEXTURES } from '../game/config/SafeZoneConfig';
import {
  getSciFiButtonCssVars,
  getSciFiSurfaceCssVars,
  resolvePublicAssetUrl,
} from '../game/config/UiAssetsConfig';
import {
  playerCosmeticStore,
  type EquippedCosmeticsSnapshot,
} from '../game/systems/PlayerCosmeticStore';
import { type AccountClientSnapshot } from '../network/AccountClient';
import { PWAInstallButton } from './PWAInstallButton';
import { GreenBadgeIcon, SciFiButton, UiIcon } from './SciFiUiKit';
import { TankPreviewSvg } from './TankPreviewSvg';

export type PlayableMainModeId =
  | 'ARENA_CLASICA_ONLINE'
  | 'ARENA_CLASICA_CPU'
  | 'SUPERVIVENCIA_OFFLINE'
  | 'SUPERVIVENCIA_ONLINE'
  | 'MEDIEVAL_ONLINE'
  | 'MEDIEVAL_TRAINING'
  | 'FRONTIER_OFFLINE';

interface MainMenuScreenProps {
  readonly onSelectSurvival: () => void;
  readonly onSelectOnlineCoop: () => void;
  readonly onSelectOnlinePvp: () => void;
  readonly onSelectPvpCpuTraining: () => void;
  readonly onSelectMedievalArena?: () => void;
  readonly onSelectMedievalTraining?: () => void;
  readonly onOpenFrontierOffline?: () => void;
  readonly isAudioMuted: boolean;
  readonly onToggleAudioMute: () => void;
  readonly onOpenControlsGuide: () => void;
  readonly isTouchDevice: boolean;
  readonly devicePlatformLabel?: string;
  readonly isGamepadConnected: boolean;
  readonly accountSnapshot?: AccountClientSnapshot;
  readonly onOpenAccountModal?: () => void;
  readonly onLogout?: () => void;
  readonly onOpenMenuShop?: () => void;
  readonly onOpenCustomization?: () => void;
  readonly onOpenRanking?: () => void;
  readonly onOpenProfile?: () => void;
  readonly onOpenAchievements?: () => void;
}

const SHOWCASE_HULLS = [
  { id: INITIAL_EVOLUTION_ID, label: 'Base' },
  { id: 'assault-l20-hyperion', label: 'Asalto' },
  { id: 'artillery-l20-nova', label: 'Artillería' },
  { id: 'defense-l20-monolith', label: 'Defensa' },
] as const;

export const MainMenuScreen: React.FC<MainMenuScreenProps> = ({
  onSelectSurvival,
  onSelectOnlineCoop,
  onSelectOnlinePvp,
  onSelectPvpCpuTraining,
  onSelectMedievalArena,
  onSelectMedievalTraining,
  onOpenFrontierOffline,
  isAudioMuted,
  onToggleAudioMute,
  onOpenControlsGuide,
  isTouchDevice,
  isGamepadConnected,
  accountSnapshot,
  onOpenAccountModal,
  onLogout,
  onOpenMenuShop,
  onOpenCustomization,
  onOpenRanking,
  onOpenProfile,
  onOpenAchievements,
}) => {
  const [cosmetics, setCosmetics] = useState<EquippedCosmeticsSnapshot>(() =>
    playerCosmeticStore.getEquippedSnapshot()
  );
  const [selectedMode, setSelectedMode] = useState<PlayableMainModeId>(
    'SUPERVIVENCIA_OFFLINE'
  );
  const [showcaseHullId, setShowcaseHullId] = useState<string>(
    INITIAL_EVOLUTION_ID
  );

  useEffect(() => {
    return playerCosmeticStore.subscribe(setCosmetics);
  }, []);

  const showcaseEvolution = useMemo(
    () =>
      EVOLUTION_DEFINITIONS.find((d) => d.id === showcaseHullId) ??
      EVOLUTION_DEFINITIONS[0],
    [showcaseHullId]
  );

  const survivalRecords = useMemo(
    () => playerCosmeticStore.getSurvivalRecords(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cosmetics, accountSnapshot?.progress]
  );

  const claimableAchievementsCount = useMemo(
    () =>
      playerCosmeticStore
        .getEvaluatedAchievements()
        .filter((a) => a.unlocked && !a.claimed).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cosmetics, accountSnapshot?.progress]
  );

  const equippedSkin = getCosmeticShopItem(cosmetics.skinId);
  const equippedTrail = getCosmeticShopItem(cosmetics.trailId);
  const equippedTitle = getCosmeticShopItem(cosmetics.titleId);
  const activeLoadout = resolveValidatedLoadoutBonuses({
    skinId: cosmetics.skinId,
    trailId: cosmetics.trailId,
  });

  const pilotName =
    accountSnapshot?.isAuthenticated && accountSnapshot.account
      ? `@${accountSnapshot.account.username}`
      : 'Piloto Local';

  const launchMode = (mode: PlayableMainModeId) => {
    switch (mode) {
      case 'ARENA_CLASICA_ONLINE':
        onSelectOnlinePvp();
        break;
      case 'ARENA_CLASICA_CPU':
        onSelectPvpCpuTraining();
        break;
      case 'SUPERVIVENCIA_OFFLINE':
        onSelectSurvival();
        break;
      case 'SUPERVIVENCIA_ONLINE':
        onSelectOnlineCoop();
        break;
      case 'MEDIEVAL_ONLINE':
        onSelectMedievalArena?.();
        break;
      case 'MEDIEVAL_TRAINING':
        onSelectMedievalTraining?.();
        break;
      case 'FRONTIER_OFFLINE':
        onOpenFrontierOffline?.();
        break;
    }
  };

  const selectedModeMeta: Record<
    PlayableMainModeId,
    { readonly ctaLabel: string; readonly subtitle: string; readonly tone: 'mint' | 'amber' | 'rose' }
  > = {
    SUPERVIVENCIA_OFFLINE: {
      ctaLabel: 'JUGAR SUPERVIVENCIA OFFLINE',
      subtitle: 'Oleadas progresivas, drops físicos, 7 orbes y jefes cada 3 oleadas',
      tone: 'mint',
    },
    SUPERVIVENCIA_ONLINE: {
      ctaLabel: 'JUGAR SUPERVIVENCIA ONLINE',
      subtitle: 'Cooperativo por código de sala con drops y oleadas autoritativas',
      tone: 'mint',
    },
    ARENA_CLASICA_ONLINE: {
      ctaLabel: 'JUGAR ARENA CLÁSICA 1v1',
      subtitle: 'Combate espacial competitivo en tiempo real con matchmaking online',
      tone: 'rose',
    },
    ARENA_CLASICA_CPU: {
      ctaLabel: 'ENTRENAR ARENA VS CPU',
      subtitle: 'Práctica espacial táctica contra oponente controlado por IA',
      tone: 'mint',
    },
    MEDIEVAL_ONLINE: {
      ctaLabel: 'ENTRAR A ARENA MEDIEVAL',
      subtitle: 'Duelos 1 vs 1 de gladiadores con armas forjadas, combos y parries',
      tone: 'amber',
    },
    MEDIEVAL_TRAINING: {
      ctaLabel: 'ENTRENAMIENTO MEDIEVAL',
      subtitle: 'Domina espada, lanza, daga y arco contra muñeco o IA',
      tone: 'amber',
    },
    FRONTIER_OFFLINE: {
      ctaLabel: 'GESTIONAR MUNDOS FRONTIER OFFLINE',
      subtitle: 'Mundos locales persistentes en IndexedDB con semillas, colonia y chunks propios',
      tone: 'mint',
    },
  };

  const activeCta = selectedModeMeta[selectedMode];
  const trailHex = equippedTrail?.trailColorHex ?? '#22d3ee';

  return (
    <main
      aria-label="Menú Principal de Geometric Arena"
      data-testid="main-menu-screen"
      className="pointer-events-auto fixed inset-0 z-30 flex flex-col overflow-hidden bg-[#030a0f] text-slate-100 select-none"
      style={{
        ...(getSciFiButtonCssVars() as unknown as React.CSSProperties),
        ...(getSciFiSurfaceCssVars() as unknown as React.CSSProperties),
      }}
    >
      {/* Fondo dinámico espacial animado */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 overflow-hidden"
      >
        <div
          className="absolute inset-0 opacity-[0.06] mix-blend-screen bg-repeat"
          style={{
            backgroundImage: `url("${resolvePublicAssetUrl(SAFE_ZONE_PAVER_TEXTURES.BASECOLOR.url)}")`,
            backgroundSize: '340px 340px',
          }}
        />
        <div
          className="absolute inset-0 opacity-25"
          style={{
            backgroundImage:
              'linear-gradient(to right, rgba(20, 184, 166, 0.14) 1px, transparent 1px), linear-gradient(to bottom, rgba(20, 184, 166, 0.14) 1px, transparent 1px)',
            backgroundSize: '64px 64px',
          }}
        />
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 68% 58% at 24% 48%, rgba(16, 185, 129, 0.18) 0%, rgba(6, 182, 212, 0.08) 42%, rgba(3, 10, 15, 0.96) 82%)',
          }}
        />
        {/* Radar orbital lento y polígonos flotantes */}
        <svg
          className="absolute -left-24 top-1/2 -translate-y-1/2 w-[680px] h-[680px] opacity-[0.16] animate-[spin_90s_linear_infinite]"
          viewBox="0 0 600 600"
          fill="none"
        >
          <polygon
            points="300,30 491,109 570,300 491,491 300,570 109,491 30,300 109,109"
            stroke="#34d399"
            strokeWidth="1.8"
            strokeDasharray="12 8"
          />
          <polygon
            points="300,98 442,158 502,300 442,442 300,502 158,442 98,300 158,158"
            stroke="#38bdf8"
            strokeWidth="1.2"
            strokeOpacity="0.7"
          />
          <circle
            cx="300"
            cy="300"
            r="142"
            stroke="#2dd4bf"
            strokeWidth="1"
            strokeDasharray="4 7"
          />
        </svg>
        <div
          className="absolute right-[8%] top-[14%] h-40 w-40 rounded-full blur-3xl opacity-20"
          style={{ background: trailHex }}
        />
        <div className="absolute right-[12%] bottom-[10%] h-44 w-44 rounded-full bg-amber-500/15 blur-3xl" />
      </div>

      {/* BARRA SUPERIOR COMPACTA (PC y Móvil) */}
      <header className="relative z-10 shrink-0 border-b border-teal-500/20 bg-[#041016]/88 backdrop-blur-md px-3 sm:px-6 py-2 sm:py-2.5">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-2">
          {/* Identidad */}
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-400/50 bg-emerald-950/70 shadow-[0_0_16px_rgba(16,185,129,0.28)]">
              <svg className="h-5 w-5 text-emerald-300" viewBox="0 0 24 24" fill="none">
                <polygon
                  points="12,2 21,7 21,17 12,22 3,17 3,7"
                  stroke="currentColor"
                  strokeWidth="2"
                  fill="rgba(52,211,153,0.16)"
                />
                <circle cx="12" cy="12" r="3" fill="currentColor" />
              </svg>
            </div>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-lg font-black tracking-[0.14em] uppercase text-white truncate">
                GEOMETRIC ARENA
              </h1>
              <p className="hidden sm:block text-[11px] font-mono-tabular text-teal-300/75 truncate">
                Combate Geométrico Espacial · Supervivencia por Oleadas · Arena Medieval
              </p>
            </div>
          </div>

          {/* Saldo de Estelas + Cuenta + Utilidades */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenMenuShop}
              data-testid="menu-estelas-pill"
              className="flex items-center gap-1.5 rounded-lg border border-amber-400/45 bg-amber-950/55 px-2.5 py-1.5 text-xs font-mono-tabular font-extrabold text-amber-200 hover:bg-amber-900/60 transition-colors cursor-pointer"
              title="Abrir Tienda de Estelas"
            >
              <GreenBadgeIcon name="STAR" tone="amber" size={15} />
              <span>{cosmetics.estelas.toLocaleString('es-ES')}</span>
            </button>

            <button
              type="button"
              onClick={onOpenAccountModal}
              data-testid="menu-account-btn"
              className="flex items-center gap-1.5 rounded-lg border border-teal-400/35 bg-[#061920]/90 px-2.5 py-1.5 text-xs font-semibold text-teal-100 hover:border-teal-300/65 transition-colors cursor-pointer max-w-[130px] sm:max-w-[190px]"
            >
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  accountSnapshot?.isAuthenticated ? 'bg-emerald-400' : 'bg-slate-400'
                }`}
              />
              <span className="truncate">
                {accountSnapshot?.isAuthenticated ? pilotName : 'Iniciar Sesión'}
              </span>
            </button>

            {accountSnapshot?.isAuthenticated && onLogout && (
              <button
                type="button"
                onClick={onLogout}
                data-testid="menu-logout-btn"
                className="hidden sm:inline-flex items-center rounded-lg border border-rose-400/35 bg-rose-950/40 px-2.5 py-1.5 text-[11px] font-bold text-rose-200 hover:bg-rose-900/55 transition-colors cursor-pointer"
                title="Cerrar sesión"
              >
                Salir
              </button>
            )}

            <button
              type="button"
              onClick={onToggleAudioMute}
              aria-label={isAudioMuted ? 'Activar sonido' : 'Silenciar sonido'}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-teal-500/30 bg-[#06181f]/90 text-teal-200 hover:border-teal-300/65 transition-colors cursor-pointer"
            >
              <UiIcon name={isAudioMuted ? 'SOUND_OFF' : 'SOUND_ON'} size={17} />
            </button>

            <div className="hidden md:block">
              <PWAInstallButton />
            </div>
          </div>
        </div>
      </header>

      {/* CUERPO PRINCIPAL — LAYOUT DIFERENCIADO PC vs MÓVIL */}
      <div className="relative z-10 flex-1 min-h-0 overflow-y-auto touch-scroll-y scifi-scroll">
        <div className="mx-auto max-w-7xl px-3 sm:px-6 py-4 sm:py-6 pb-24 lg:pb-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-6 items-start">
            {/* COLUMNA IZQUIERDA (PC 5 cols): ESCAPARATE DE NAVE PROTAGONISTA + ACCESOS RÁPIDOS */}
            <section
              aria-label="Escaparate de Nave y Hangar"
              className="lg:col-span-5 flex flex-col gap-3.5"
            >
              {/* Escenario de Nave Protagonista */}
              <div className="relative overflow-hidden rounded-2xl border border-emerald-400/35 bg-gradient-to-b from-[#061c24]/95 via-[#041319]/95 to-[#030d12]/95 p-4 sm:p-5 shadow-2xl">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 opacity-25"
                  style={{
                    background: `radial-gradient(circle at 50% 44%, ${trailHex} 0%, transparent 62%)`,
                  }}
                />

                {/* Identidad del piloto */}
                <div className="relative z-10 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-mono-tabular font-bold uppercase tracking-wider text-emerald-300/90">
                      {equippedTitle?.name ?? 'Piloto de Combate'}
                    </div>
                    <div className="text-base sm:text-lg font-extrabold text-white truncate">
                      {pilotName}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenCustomization ?? onOpenMenuShop}
                    data-testid="menu-customize-btn"
                    className="shrink-0 rounded-lg border border-cyan-400/45 bg-cyan-950/60 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-cyan-100 hover:bg-cyan-900/70 transition-colors cursor-pointer"
                  >
                    Personalizar
                  </button>
                </div>

                {/* Nave protagonista con propulsor y haz láser */}
                <div className="relative z-10 my-3 sm:my-4 flex flex-col items-center justify-center">
                  <div className="relative flex h-36 w-36 sm:h-48 sm:w-48 items-center justify-center">
                    <div
                      aria-hidden="true"
                      className="absolute inset-2 rounded-full border border-dashed border-teal-400/30 animate-[spin_28s_linear_infinite]"
                    />
                    <div className="transition-transform duration-500 hover:scale-105">
                      <TankPreviewSvg
                        evolution={showcaseEvolution}
                        skinId={cosmetics.skinId}
                        size={isTouchDevice ? 126 : 164}
                        showThrusterFx
                      />
                    </div>
                  </div>

                  {/* Muestra de estela láser equipada */}
                  <div className="flex items-center gap-2 text-[11px] font-mono-tabular text-teal-200/85">
                    <span
                      className="h-1.5 w-16 rounded-full"
                      style={{
                        background: `linear-gradient(90deg, transparent 0%, ${trailHex} 55%, #ffffff 100%)`,
                        boxShadow: `0 0 10px ${trailHex}`,
                      }}
                    />
                    <span>{equippedSkin?.name ?? 'Chasis Clásico'}</span>
                    <span className="text-teal-500">·</span>
                    <span style={{ color: trailHex }}>
                      {equippedTrail?.name ?? 'Láser Estándar'}
                    </span>
                  </div>
                </div>

                {/* Selector de chasis de vista previa */}
                <div className="relative z-10 grid grid-cols-4 gap-1.5">
                  {SHOWCASE_HULLS.map((h) => (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => setShowcaseHullId(h.id)}
                      className={`rounded-lg border py-1.5 text-[11px] font-mono-tabular font-bold transition-colors cursor-pointer ${
                        showcaseHullId === h.id
                          ? 'border-emerald-400/75 bg-emerald-950/75 text-emerald-100'
                          : 'border-teal-800/60 bg-[#031015]/80 text-teal-300/75 hover:border-teal-500/60'
                      }`}
                    >
                      {h.label}
                    </button>
                  ))}
                </div>

                {/* Resumen de bonos activos y récord de Supervivencia */}
                <div className="relative z-10 mt-3 grid grid-cols-3 gap-2 border-t border-teal-500/20 pt-3 font-mono-tabular text-center">
                  <div className="rounded-lg bg-[#031117]/80 px-2 py-1.5 border border-teal-500/20">
                    <span className="block text-[9px] uppercase text-teal-300/70">
                      Bono Nave
                    </span>
                    <span className="text-xs font-extrabold text-emerald-300">
                      +{activeLoadout.bonusMaxHp} HP · +{Math.round((activeLoadout.damageMultiplier - 1) * 100)}%
                    </span>
                  </div>
                  <div className="rounded-lg bg-[#031117]/80 px-2 py-1.5 border border-teal-500/20">
                    <span className="block text-[9px] uppercase text-teal-300/70">
                      Mejor Oleada
                    </span>
                    <span className="text-xs font-extrabold text-cyan-200">
                      {survivalRecords.bestWave > 0
                        ? `Oleada ${survivalRecords.bestWave}`
                        : 'Sin récord'}
                    </span>
                  </div>
                  <div className="rounded-lg bg-[#031117]/80 px-2 py-1.5 border border-teal-500/20">
                    <span className="block text-[9px] uppercase text-teal-300/70">
                      Récord Sup.
                    </span>
                    <span className="text-xs font-extrabold text-amber-200">
                      {survivalRecords.maxScore.toLocaleString('es-ES')}
                    </span>
                  </div>
                </div>
              </div>

              {/* Panel de Accesos Rápidos (visible en escritorio; en móvil se mueve al dock inferior táctil) */}
              <div className="hidden lg:grid grid-cols-3 gap-2.5">
                {[
                  {
                    id: 'profile',
                    label: 'Perfil',
                    sub: 'Récords y Nivel',
                    icon: 'SHIELD' as const,
                    tone: 'emerald' as const,
                    onClick: onOpenProfile,
                    badge: 0,
                  },
                  {
                    id: 'shop',
                    label: 'Tienda',
                    sub: 'Skins y Láseres',
                    icon: 'SHOP' as const,
                    tone: 'amber' as const,
                    onClick: onOpenMenuShop,
                    badge: 0,
                  },
                  {
                    id: 'achievements',
                    label: 'Logros',
                    sub: 'Estelas gratis',
                    icon: 'STAR' as const,
                    tone: 'amber' as const,
                    onClick: onOpenAchievements ?? onOpenProfile,
                    badge: claimableAchievementsCount,
                  },
                  {
                    id: 'ranking',
                    label: 'Récords',
                    sub: 'Ranking Global',
                    icon: 'ENERGY' as const,
                    tone: 'cyan' as const,
                    onClick: onOpenRanking,
                    badge: 0,
                  },
                  {
                    id: 'settings',
                    label: 'Ajustes',
                    sub: 'Controles y HUD',
                    icon: 'CHECK' as const,
                    tone: 'emerald' as const,
                    onClick: onOpenControlsGuide,
                    badge: 0,
                  },
                  {
                    id: 'account',
                    label: accountSnapshot?.isAuthenticated ? 'Cuenta' : 'Entrar',
                    sub: accountSnapshot?.isAuthenticated ? 'Progreso Cloud' : 'Guardar avance',
                    icon: 'STAR' as const,
                    tone: 'cyan' as const,
                    onClick: onOpenAccountModal,
                    badge: 0,
                  },
                ].map((btn) => (
                  <button
                    key={btn.id}
                    type="button"
                    onClick={btn.onClick}
                    data-testid={`menu-quick-${btn.id}`}
                    className="relative flex flex-col items-start gap-1 rounded-xl border border-teal-500/25 bg-[#05151c]/90 p-3 text-left hover:border-emerald-400/55 hover:bg-[#07202a]/95 transition-all cursor-pointer"
                  >
                    {btn.badge > 0 && (
                      <span className="absolute right-2 top-2 rounded-full bg-amber-400 px-1.5 py-0.5 text-[10px] font-black text-slate-950 leading-none">
                        {btn.badge}
                      </span>
                    )}
                    <GreenBadgeIcon name={btn.icon} tone={btn.tone} size={20} />
                    <span className="text-xs font-extrabold uppercase tracking-wider text-teal-50">
                      {btn.label}
                    </span>
                    <span className="text-[10px] text-teal-300/70">
                      {btn.sub}
                    </span>
                  </button>
                ))}
              </div>

              {isGamepadConnected && (
                <div className="hidden lg:flex items-center gap-2 rounded-xl border border-emerald-400/30 bg-emerald-950/35 px-3 py-2 text-xs text-emerald-200">
                  <span className="h-2 w-2 rounded-full bg-emerald-400" />
                  <span>Mando conectado y listo para combate</span>
                </div>
              )}
            </section>

            {/* COLUMNA DERECHA (PC 7 cols): SELECTOR VISUAL DE MODOS + CTA PRINCIPAL JUGAR */}
            <section
              aria-label="Selector de Modos de Juego"
              className="lg:col-span-7 flex flex-col gap-3.5"
            >
              {/* CTA PRINCIPAL PROMINENTE */}
              <div className="rounded-2xl border border-emerald-400/45 bg-gradient-to-r from-[#062229]/95 via-[#072830]/95 to-[#061b26]/95 p-4 sm:p-5 shadow-[0_0_32px_rgba(16,185,129,0.16)]">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[10px] font-mono-tabular font-bold uppercase tracking-[0.18em] text-emerald-300">
                      MODO SELECCIONADO
                    </div>
                    <h2 className="text-base sm:text-xl font-black tracking-wide text-white truncate">
                      {activeCta.ctaLabel}
                    </h2>
                    <p className="text-xs text-teal-200/80 mt-0.5">
                      {activeCta.subtitle}
                    </p>
                  </div>
                  <SciFiButton
                    size="lg"
                    tone={activeCta.tone}
                    onClick={() => launchMode(selectedMode)}
                    data-testid="menu-primary-play-cta"
                    className="w-full sm:w-auto shrink-0 min-h-[48px] px-7 text-sm font-black tracking-widest"
                  >
                    <span>JUGAR AHORA</span>
                  </SciFiButton>
                </div>
              </div>

              {/* TARJETA 1: SUPERVIVENCIA (OFFLINE Y ONLINE) */}
              <article
                data-testid="mode-card-survival"
                className={`rounded-2xl border p-4 sm:p-5 transition-all ${
                  selectedMode === 'SUPERVIVENCIA_OFFLINE' ||
                  selectedMode === 'SUPERVIVENCIA_ONLINE'
                    ? 'border-emerald-400/75 bg-gradient-to-br from-[#062127]/95 to-[#04141a]/95 shadow-[0_0_24px_rgba(16,185,129,0.18)]'
                    : 'border-teal-500/25 bg-[#05141b]/88 hover:border-emerald-400/45'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
                      <h3 className="text-base sm:text-lg font-black uppercase tracking-wider text-emerald-100">
                        SUPERVIVENCIA
                      </h3>
                      <span className="rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] font-mono-tabular font-extrabold text-emerald-300">
                        OLEADAS · ORBES
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-teal-200/80 leading-relaxed">
                      Sobrevive a oleadas progresivas que escalan cada 3 rondas, derrota jefes, recoge drops físicos y domina los 7 orbes temporales.
                    </p>
                  </div>
                </div>

                <div className="mt-3.5 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onMouseEnter={() => setSelectedMode('SUPERVIVENCIA_OFFLINE')}
                    onClick={() => {
                      setSelectedMode('SUPERVIVENCIA_OFFLINE');
                      onSelectSurvival();
                    }}
                    data-testid="menu-mode-survival-offline"
                    className={`min-h-[48px] flex items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-left transition-all cursor-pointer ${
                      selectedMode === 'SUPERVIVENCIA_OFFLINE'
                        ? 'border-emerald-400/80 bg-emerald-950/75 text-white'
                        : 'border-teal-500/30 bg-[#041218]/90 text-teal-100 hover:border-emerald-400/60'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-extrabold uppercase tracking-wider">
                        Supervivencia Offline
                      </div>
                      <div className="text-[11px] text-teal-300/75">
                        Solo · Récords y logros
                      </div>
                    </div>
                    <span className="text-xs font-black text-emerald-300">→</span>
                  </button>

                  <button
                    type="button"
                    onMouseEnter={() => setSelectedMode('SUPERVIVENCIA_ONLINE')}
                    onClick={() => {
                      setSelectedMode('SUPERVIVENCIA_ONLINE');
                      onSelectOnlineCoop();
                    }}
                    data-testid="menu-mode-survival-online"
                    className={`min-h-[48px] flex items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-left transition-all cursor-pointer ${
                      selectedMode === 'SUPERVIVENCIA_ONLINE'
                        ? 'border-cyan-400/80 bg-cyan-950/75 text-white'
                        : 'border-teal-500/30 bg-[#041218]/90 text-teal-100 hover:border-cyan-400/60'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-extrabold uppercase tracking-wider">
                        Supervivencia Online
                      </div>
                      <div className="text-[11px] text-cyan-200/75">
                        Cooperativo por sala privada
                      </div>
                    </div>
                    <span className="text-xs font-black text-cyan-300">→</span>
                  </button>
                </div>
              </article>

              {/* TARJETA 2: ARENA CLÁSICA (PVP 1v1 + CPU) */}
              <article
                data-testid="mode-card-classic-arena"
                className={`rounded-2xl border p-4 sm:p-5 transition-all ${
                  selectedMode === 'ARENA_CLASICA_ONLINE' ||
                  selectedMode === 'ARENA_CLASICA_CPU'
                    ? 'border-cyan-400/75 bg-gradient-to-br from-[#071d2c]/95 to-[#05121d]/95 shadow-[0_0_24px_rgba(34,211,238,0.18)]'
                    : 'border-cyan-500/25 bg-[#05141d]/88 hover:border-cyan-400/45'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="h-2.5 w-2.5 rounded-full bg-cyan-400" />
                      <h3 className="text-base sm:text-lg font-black uppercase tracking-wider text-cyan-100">
                        ARENA CLÁSICA
                      </h3>
                      <span className="rounded bg-rose-500/20 px-2 py-0.5 text-[10px] font-mono-tabular font-extrabold text-rose-300">
                        PVP 1 VS 1
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-300/85 leading-relaxed">
                      Duelos tácticos espaciales con mejoras entre rondas, desvío láser, munición especial y clasificación competitiva.
                    </p>
                  </div>
                </div>

                <div className="mt-3.5 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onMouseEnter={() => setSelectedMode('ARENA_CLASICA_ONLINE')}
                    onClick={() => {
                      setSelectedMode('ARENA_CLASICA_ONLINE');
                      onSelectOnlinePvp();
                    }}
                    data-testid="menu-mode-pvp-online"
                    className={`min-h-[48px] flex items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-left transition-all cursor-pointer ${
                      selectedMode === 'ARENA_CLASICA_ONLINE'
                        ? 'border-rose-400/80 bg-rose-950/65 text-white'
                        : 'border-cyan-500/30 bg-[#04121b]/90 text-slate-100 hover:border-rose-400/60'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-extrabold uppercase tracking-wider">
                        PVP Online 1 vs 1
                      </div>
                      <div className="text-[11px] text-rose-200/75">
                        Matchmaking y Puntos de Victoria
                      </div>
                    </div>
                    <span className="text-xs font-black text-rose-300">→</span>
                  </button>

                  <button
                    type="button"
                    onMouseEnter={() => setSelectedMode('ARENA_CLASICA_CPU')}
                    onClick={() => {
                      setSelectedMode('ARENA_CLASICA_CPU');
                      onSelectPvpCpuTraining();
                    }}
                    data-testid="menu-mode-pvp-cpu"
                    className={`min-h-[48px] flex items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-left transition-all cursor-pointer ${
                      selectedMode === 'ARENA_CLASICA_CPU'
                        ? 'border-cyan-400/80 bg-cyan-950/70 text-white'
                        : 'border-cyan-500/30 bg-[#04121b]/90 text-slate-100 hover:border-cyan-400/60'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-extrabold uppercase tracking-wider">
                        Entrenamiento vs CPU
                      </div>
                      <div className="text-[11px] text-cyan-200/75">
                        Duelo local contra IA ajustable
                      </div>
                    </div>
                    <span className="text-xs font-black text-cyan-300">→</span>
                  </button>
                </div>
              </article>

              {/* TARJETA 3: ARENA MEDIEVAL (IDENTIDAD VISUAL PROPIA — PIEDRA, FORJA Y ORO) */}
              <article
                data-testid="mode-card-medieval-arena"
                className={`relative overflow-hidden rounded-2xl border p-4 sm:p-5 transition-all ${
                  selectedMode === 'MEDIEVAL_ONLINE' ||
                  selectedMode === 'MEDIEVAL_TRAINING'
                    ? 'border-amber-400/80 bg-gradient-to-br from-[#23170d]/95 via-[#1a120b]/95 to-[#120c08]/95 shadow-[0_0_26px_rgba(245,158,11,0.22)]'
                    : 'border-amber-600/35 bg-gradient-to-br from-[#1c130b]/92 to-[#120d08]/92 hover:border-amber-400/60'
                }`}
              >
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -right-6 -top-6 h-28 w-28 rounded-full bg-amber-500/15 blur-2xl"
                />
                <div className="relative z-10 flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="inline-flex h-5 w-5 items-center justify-center rounded bg-amber-500/20 text-xs text-amber-300">
                        ⚔
                      </span>
                      <h3 className="text-base sm:text-lg font-black uppercase tracking-wider text-amber-100">
                        ARENA MEDIEVAL
                      </h3>
                      <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[10px] font-mono-tabular font-extrabold text-amber-300">
                        GLADIADORES
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-stone-300/85 leading-relaxed">
                      Coliseo de combate cuerpo a cuerpo y arco de cazador con combos, bloqueos, esquives y progresión de gladiador.
                    </p>
                  </div>
                </div>

                <div className="relative z-10 mt-3.5 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onMouseEnter={() => setSelectedMode('MEDIEVAL_ONLINE')}
                    onClick={() => {
                      setSelectedMode('MEDIEVAL_ONLINE');
                      onSelectMedievalArena?.();
                    }}
                    data-testid="menu-mode-medieval-online"
                    className={`min-h-[48px] flex items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-left transition-all cursor-pointer ${
                      selectedMode === 'MEDIEVAL_ONLINE'
                        ? 'border-amber-400/85 bg-amber-950/75 text-amber-50'
                        : 'border-amber-700/45 bg-[#170f09]/90 text-stone-100 hover:border-amber-400/65'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-extrabold uppercase tracking-wider text-amber-100">
                        Duelo Online 1 vs 1
                      </div>
                      <div className="text-[11px] text-amber-200/75">
                        Arena de gladiadores en vivo
                      </div>
                    </div>
                    <span className="text-xs font-black text-amber-300">→</span>
                  </button>

                  <button
                    type="button"
                    onMouseEnter={() => setSelectedMode('MEDIEVAL_TRAINING')}
                    onClick={() => {
                      setSelectedMode('MEDIEVAL_TRAINING');
                      onSelectMedievalTraining?.();
                    }}
                    data-testid="menu-mode-medieval-training"
                    className={`min-h-[48px] flex items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-left transition-all cursor-pointer ${
                      selectedMode === 'MEDIEVAL_TRAINING'
                        ? 'border-orange-400/85 bg-orange-950/65 text-amber-50'
                        : 'border-amber-700/45 bg-[#170f09]/90 text-stone-100 hover:border-orange-400/65'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-extrabold uppercase tracking-wider text-stone-100">
                        Entrenamiento Medieval
                      </div>
                      <div className="text-[11px] text-stone-300/75">
                        Práctica libre y combate vs CPU
                      </div>
                    </div>
                    <span className="text-xs font-black text-orange-300">→</span>
                  </button>
                </div>
              </article>

              {/* TARJETA 4: FRONTIER OFFLINE (MUNDOS LOCALES PERSISTENTES EN INDEXEDDB) */}
              {onOpenFrontierOffline && (
                <article
                  data-testid="mode-card-frontier-offline"
                  className={`rounded-2xl border p-4 sm:p-5 transition-all ${
                    selectedMode === 'FRONTIER_OFFLINE'
                      ? 'border-cyan-400/80 bg-gradient-to-br from-[#06202b]/95 to-[#04131b]/95 shadow-[0_0_24px_rgba(34,211,238,0.18)]'
                      : 'border-cyan-500/30 bg-[#05141c]/90 hover:border-cyan-400/55'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="h-2.5 w-2.5 rounded-full bg-cyan-400" />
                        <h3 className="text-base sm:text-lg font-black uppercase tracking-wider text-cyan-100">
                          FRONTIER
                        </h3>
                        <span className="rounded bg-cyan-500/20 px-2 py-0.5 text-[10px] font-mono-tabular font-extrabold text-cyan-200">
                          OFFLINE · INDEXEDDB
                        </span>
                        <span className="rounded bg-slate-800/90 px-2 py-0.5 text-[10px] font-mono-tabular font-bold text-slate-400">
                          COOP DESACTIVADO
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-teal-200/80 leading-relaxed">
                        Crea, continúa y administra mundos independientes en tu navegador con semilla determinista, colonia, recursos, estructuras y chunks modificados persistentes.
                      </p>
                    </div>
                  </div>

                  <div className="mt-3.5 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onMouseEnter={() => setSelectedMode('FRONTIER_OFFLINE')}
                      onClick={() => {
                        setSelectedMode('FRONTIER_OFFLINE');
                        onOpenFrontierOffline();
                      }}
                      data-testid="menu-mode-frontier-offline"
                      className={`min-h-[48px] flex items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-left transition-all cursor-pointer ${
                        selectedMode === 'FRONTIER_OFFLINE'
                          ? 'border-cyan-400/85 bg-cyan-950/75 text-white'
                          : 'border-cyan-500/35 bg-[#04121a]/90 text-teal-100 hover:border-cyan-400/65'
                      }`}
                    >
                      <div>
                        <div className="text-xs font-extrabold uppercase tracking-wider">
                          Mundos Frontier Offline
                        </div>
                        <div className="text-[11px] text-cyan-200/75">
                          Crear, continuar o eliminar mundos locales
                        </div>
                      </div>
                      <span className="text-xs font-black text-cyan-300">→</span>
                    </button>

                    <div
                      aria-disabled="true"
                      className="min-h-[48px] flex items-center justify-between gap-2 rounded-xl border border-slate-700/50 bg-slate-950/60 px-4 py-2.5 text-left opacity-60 cursor-not-allowed"
                    >
                      <div>
                        <div className="text-xs font-extrabold uppercase tracking-wider text-slate-400">
                          Frontier Coop (Online)
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Desactivado en esta etapa
                        </div>
                      </div>
                      <span className="text-[10px] font-mono-tabular font-bold text-slate-500">
                        OFF
                      </span>
                    </div>
                  </div>
                </article>
              )}
            </section>
          </div>
        </div>
      </div>

      {/* BARRA INFERIOR TÁCTIL EXCLUSIVA PARA MÓVIL (respeta safe-area-inset-bottom) */}
      <nav
        aria-label="Accesos rápidos móvil"
        className="lg:hidden fixed inset-x-0 bottom-0 z-20 border-t border-teal-500/25 bg-[#030e14]/96 backdrop-blur-md px-2 pt-1.5"
        style={{ paddingBottom: 'max(0.45rem, env(safe-area-inset-bottom))' }}
      >
        <div className="mx-auto grid max-w-md grid-cols-5 gap-1">
          {[
            {
              id: 'm-profile',
              label: 'Perfil',
              icon: 'SHIELD' as const,
              tone: 'emerald' as const,
              onClick: onOpenProfile,
              badge: 0,
            },
            {
              id: 'm-shop',
              label: 'Tienda',
              icon: 'SHOP' as const,
              tone: 'amber' as const,
              onClick: onOpenMenuShop,
              badge: 0,
            },
            {
              id: 'm-achv',
              label: 'Logros',
              icon: 'STAR' as const,
              tone: 'amber' as const,
              onClick: onOpenAchievements ?? onOpenProfile,
              badge: claimableAchievementsCount,
            },
            {
              id: 'm-rank',
              label: 'Récords',
              icon: 'ENERGY' as const,
              tone: 'cyan' as const,
              onClick: onOpenRanking,
              badge: 0,
            },
            {
              id: 'm-settings',
              label: 'Ajustes',
              icon: 'CHECK' as const,
              tone: 'emerald' as const,
              onClick: onOpenControlsGuide,
              badge: 0,
            },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              className="relative flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-xl text-[10px] font-bold text-teal-100 active:bg-teal-900/50 cursor-pointer"
            >
              {item.badge > 0 && (
                <span className="absolute right-2 top-1 rounded-full bg-amber-400 px-1 text-[9px] font-black text-slate-950 leading-tight">
                  {item.badge}
                </span>
              )}
              <GreenBadgeIcon name={item.icon} tone={item.tone} size={18} />
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      </nav>
    </main>
  );
};
