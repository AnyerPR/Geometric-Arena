import React from 'react';
import {
  EVOLUTION_DEFINITIONS,
  INITIAL_EVOLUTION_ID,
} from '../game/config/EvolutionConfig';
import { SAFE_ZONE_PAVER_TEXTURES } from '../game/config/SafeZoneConfig';
import {
  BOSS_CREST_ICON_URL,
  getSciFiButtonCssVars,
  getSciFiSurfaceCssVars,
  resolvePublicAssetUrl,
} from '../game/config/UiAssetsConfig';
import {
  GreenBadgeIcon,
  SciFiBar,
  SciFiButton,
  SciFiPanel,
  SkillArtIcon,
  TacticalPips,
  UiIcon,
} from './SciFiUiKit';
import { type AccountClientSnapshot } from '../network/AccountClient';
import {
  playerCosmeticStore,
  type EquippedCosmeticsSnapshot,
} from '../game/systems/PlayerCosmeticStore';
import { TankPreviewSvg } from './TankPreviewSvg';
import { PWAInstallButton } from './PWAInstallButton';

interface MainMenuScreenProps {
  readonly onSelectOfflineAegis: () => void;
  readonly hasOfflineAegisSave?: boolean;
  readonly onSelectSurvival: () => void;
  readonly onSelectOnlineCoop: () => void;
  readonly onSelectOnlinePvp: () => void;
  readonly onSelectPvpCpuTraining: () => void;
  readonly onSelectMedievalArena?: () => void;
  readonly onSelectMedievalTraining?: () => void;
  readonly isAudioMuted: boolean;
  readonly onToggleAudioMute: () => void;
  readonly onOpenControlsGuide: () => void;
  readonly isTouchDevice: boolean;
  readonly devicePlatformLabel?: string;
  readonly isGamepadConnected: boolean;
  readonly accountSnapshot?: AccountClientSnapshot;
  readonly onOpenAccountModal?: () => void;
  readonly onOpenMenuShop?: () => void;
  readonly onOpenRanking?: () => void;
  readonly onOpenProfile?: () => void;
}

const SHOWCASE_TANKS = [
  {
    id: 'assault-l20-hyperion',
    label: 'Asalto',
    tag: 'Nv. 20',
    ringClass: 'border-cyan-400/50 bg-cyan-950/35 shadow-[0_0_20px_rgba(34,211,238,0.18)]',
    textClass: 'text-cyan-300',
    size: 54,
  },
  {
    id: INITIAL_EVOLUTION_ID,
    label: 'Chasis Base',
    tag: 'Mk. I',
    ringClass: 'border-emerald-400/70 bg-emerald-950/45 shadow-[0_0_26px_rgba(52,211,153,0.28)]',
    textClass: 'text-emerald-200',
    size: 66,
  },
  {
    id: 'artillery-l20-nova',
    label: 'Artillería',
    tag: 'Nv. 20',
    ringClass: 'border-violet-400/50 bg-violet-950/35 shadow-[0_0_20px_rgba(167,139,250,0.18)]',
    textClass: 'text-violet-300',
    size: 54,
  },
  {
    id: 'defense-l20-monolith',
    label: 'Defensa',
    tag: 'Nv. 20',
    ringClass: 'border-teal-400/50 bg-teal-950/35 shadow-[0_0_20px_rgba(45,212,191,0.18)]',
    textClass: 'text-teal-300',
    size: 54,
  },
] as const;

export const MainMenuScreen: React.FC<MainMenuScreenProps> = ({
  onSelectOfflineAegis,
  hasOfflineAegisSave = false,
  onSelectSurvival,
  onSelectOnlineCoop,
  onSelectOnlinePvp,
  onSelectPvpCpuTraining,
  onSelectMedievalArena,
  onSelectMedievalTraining,
  isAudioMuted,
  onToggleAudioMute,
  onOpenControlsGuide,
  isTouchDevice,
  devicePlatformLabel,
  isGamepadConnected,
  accountSnapshot,
  onOpenAccountModal,
  onOpenMenuShop,
  onOpenRanking,
  onOpenProfile,
}) => {
  const [cosmetics, setCosmetics] = React.useState<EquippedCosmeticsSnapshot>(
    () => playerCosmeticStore.getEquippedSnapshot()
  );

  React.useEffect(() => {
    return playerCosmeticStore.subscribe(setCosmetics);
  }, []);

  const showcaseEntries = SHOWCASE_TANKS.map((item) => ({
    ...item,
    def: EVOLUTION_DEFINITIONS.find((d) => d.id === item.id) ?? EVOLUTION_DEFINITIONS[0],
  }));

  return (
    <main
      aria-label="Menú Principal de Geometric Arena"
      className="pointer-events-auto fixed inset-0 z-30 flex flex-col justify-between overflow-y-auto touch-scroll-y scifi-scroll bg-[#030b0e] text-slate-100 select-none"
      style={{
        ...(getSciFiButtonCssVars() as unknown as React.CSSProperties),
        ...(getSciFiSurfaceCssVars() as unknown as React.CSSProperties),
      }}
    >
      {/* Fondo geométrico espacial reutilizando la textura PBR de Zona Segura y la retícula táctica de la arena */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 overflow-hidden"
      >
        <div
          className="absolute inset-0 opacity-[0.07] mix-blend-screen bg-repeat"
          style={{
            backgroundImage: `url("${resolvePublicAssetUrl(SAFE_ZONE_PAVER_TEXTURES.BASECOLOR.url)}")`,
            backgroundSize: '360px 360px',
          }}
        />

        <div
          className="absolute inset-0 opacity-30"
          style={{
            backgroundImage:
              'linear-gradient(to right, rgba(20, 184, 166, 0.14) 1px, transparent 1px), linear-gradient(to bottom, rgba(20, 184, 166, 0.14) 1px, transparent 1px)',
            backgroundSize: '70px 70px',
          }}
        />

        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(circle at 50% 24%, rgba(16, 185, 129, 0.2) 0%, rgba(6, 182, 212, 0.08) 38%, rgba(3, 11, 14, 0.95) 78%)',
          }}
        />

        <svg
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[720px] h-[720px] max-w-[95vw] max-h-[95vw] opacity-20"
          viewBox="0 0 600 600"
          fill="none"
        >
          <polygon
            points="300,35 487,113 565,300 487,487 300,565 113,487 35,300 113,113"
            stroke="#34d399"
            strokeWidth="2"
            strokeDasharray="10 6"
          />
          <polygon
            points="300,95 445,155 505,300 445,445 300,505 155,445 95,300 155,155"
            stroke="#38bdf8"
            strokeWidth="1.5"
            strokeOpacity="0.6"
          />
          <circle
            cx="300"
            cy="300"
            r="138"
            stroke="#2dd4bf"
            strokeWidth="1.2"
            strokeDasharray="4 6"
          />
          <polygon
            points="135,175 155,210 115,210"
            stroke="#f59e0b"
            strokeWidth="2"
            fill="rgba(245, 158, 11, 0.12)"
          />
          <rect
            x="445"
            y="165"
            width="32"
            height="32"
            transform="rotate(18 461 181)"
            stroke="#38bdf8"
            strokeWidth="2"
            fill="rgba(56, 189, 248, 0.12)"
          />
          <polygon
            points="145,410 167,426 159,452 131,452 123,426"
            stroke="#a855f7"
            strokeWidth="2"
            fill="rgba(168, 85, 247, 0.12)"
          />
          <polygon
            points="455,405 477,417 477,442 455,454 433,442 433,417"
            stroke="#10b981"
            strokeWidth="2"
            fill="rgba(16, 185, 129, 0.12)"
          />
        </svg>
      </div>

      {/* Barra Superior del Menú Principal */}
      <header className="relative z-10 w-full max-w-6xl mx-auto px-2.5 sm:px-6 pt-2.5 sm:pt-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div className="flex items-center justify-between gap-2 w-full sm:w-auto">
          <div className="inline-flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 py-1.5 rounded-xl bg-[#041418]/92 border border-emerald-400/35 shadow-lg min-w-0">
            <GreenBadgeIcon name="SHIELD" tone="emerald" size={20} />
            <span className="text-[11px] sm:text-xs font-mono-tabular font-semibold tracking-wider uppercase text-teal-100 truncate">
              Geometric Arena · Aegis-Hex
            </span>
          </div>

          <button
            type="button"
            onClick={onToggleAudioMute}
            aria-label={
              isAudioMuted
                ? 'Activar música de fondo (efectos activos)'
                : 'Silenciar música de fondo (efectos activos)'
            }
            title={
              isAudioMuted
                ? 'Activar música (los efectos de sonido permanecen activos)'
                : 'Silenciar solo la música (los efectos de sonido permanecen activos)'
            }
            className={`sm:hidden p-1.5 rounded-xl border transition-all cursor-pointer shrink-0 ${
              isAudioMuted
                ? 'bg-rose-950/75 border-rose-500/50'
                : 'bg-[#05181c]/95 border-emerald-400/45'
            }`}
          >
            <GreenBadgeIcon
              name={isAudioMuted ? 'MUSIC_OFF' : 'MUSIC_ON'}
              tone={isAudioMuted ? 'rose' : 'emerald'}
              size={22}
            />
          </button>
        </div>

        <div className="grid grid-cols-2 xs:grid-cols-3 sm:flex sm:items-center gap-1.5 sm:gap-2 sm:flex-wrap sm:justify-end w-full sm:w-auto">
          {onOpenProfile && (
            <SciFiButton
              size="sm"
              tone="mint"
              onClick={onOpenProfile}
              data-testid="main-menu-profile-btn"
              className="w-full sm:w-auto"
              title="Ver tu Perfil, Logros, Nivel y Posición de Ranking"
            >
              <GreenBadgeIcon name="EXPERIENCE" tone="cyan" size={16} />
              <span>PERFIL</span>
            </SciFiButton>
          )}

          {onOpenMenuShop && (
            <SciFiButton
              size="sm"
              tone="amber"
              onClick={onOpenMenuShop}
              data-testid="main-menu-shop-btn"
              className="w-full sm:w-auto"
              title="Tienda de Skins, Estelas Láser, Títulos y Emblemas para Online y Offline"
            >
              <GreenBadgeIcon name="SHOP" tone="amber" size={16} />
              <span className="truncate">
                TIENDA · {cosmetics.estelas.toLocaleString('es-ES')} ★
              </span>
            </SciFiButton>
          )}

          {onOpenRanking && (
            <SciFiButton
              size="sm"
              tone="mint"
              onClick={onOpenRanking}
              data-testid="main-menu-ranking-btn"
              className="w-full sm:w-auto"
              title="Ver Ranking Global, PVP y Nivel"
            >
              <GreenBadgeIcon name="STAR" tone="amber" size={16} />
              <span>RANKING</span>
            </SciFiButton>
          )}

          {onOpenAccountModal && (
            <SciFiButton
              size="sm"
              tone={accountSnapshot?.isAuthenticated ? 'mint' : 'amber'}
              onClick={onOpenAccountModal}
              className="w-full sm:w-auto"
              title={
                accountSnapshot?.isAuthenticated && accountSnapshot.account
                  ? `Cuenta @${accountSnapshot.account.username} · ${
                      accountSnapshot.firestoreConfigured
                        ? 'Guardado Firestore'
                        : 'Sesión activa'
                    }`
                  : 'Iniciar sesión, crear cuenta o migrar progreso'
              }
            >
              <GreenBadgeIcon
                name={accountSnapshot?.isAuthenticated ? 'CHECK' : 'SHIELD'}
                tone={accountSnapshot?.isAuthenticated ? 'emerald' : 'amber'}
                size={16}
              />
              <span className="truncate">
                {accountSnapshot?.isAuthenticated && accountSnapshot.account
                  ? `@${accountSnapshot.account.username}`
                  : accountSnapshot?.pendingGuestMigration
                    ? 'Guardar'
                    : 'Cuenta'}
              </span>
            </SciFiButton>
          )}

          <SciFiButton
            size="sm"
            tone="mint"
            onClick={onOpenControlsGuide}
            className="col-span-2 xs:col-span-1 w-full sm:w-auto"
            title="Abrir Ajustes, Editor de HUD y guía de controles"
          >
            <GreenBadgeIcon name="OPTIONS" tone="cyan" size={16} />
            <span>
              {isGamepadConnected
                ? 'Mando / HUD'
                : isTouchDevice
                  ? 'Ajustes / HUD'
                  : 'Ajustes / HUD'}
            </span>
          </SciFiButton>

          <PWAInstallButton variant="header" />

          <button
            type="button"
            onClick={onToggleAudioMute}
            aria-label={
              isAudioMuted
                ? 'Activar música de fondo (efectos activos)'
                : 'Silenciar música de fondo (efectos activos)'
            }
            title={
              isAudioMuted
                ? 'Activar música (los efectos de sonido permanecen activos)'
                : 'Silenciar solo la música (los efectos de sonido permanecen activos)'
            }
            className={`hidden sm:inline-flex p-1.5 rounded-xl border transition-all cursor-pointer hover:scale-105 ${
              isAudioMuted
                ? 'bg-rose-950/75 border-rose-500/50'
                : 'bg-[#05181c]/95 border-emerald-400/45 hover:border-emerald-300/80'
            }`}
          >
            <GreenBadgeIcon
              name={isAudioMuted ? 'MUSIC_OFF' : 'MUSIC_ON'}
              tone={isAudioMuted ? 'rose' : 'emerald'}
              size={24}
            />
          </button>
        </div>
      </header>

      {/* Sección Central: Cabecera Hero con Hangar de Tanques + 4 Tarjetas de Modo */}
      <div className="relative z-10 w-full max-w-6xl mx-auto px-2.5 sm:px-6 py-2.5 sm:py-5 pb-8 my-auto space-y-3 sm:space-y-5">
        <SciFiPanel
          variant="modal-header-line"
          className="px-3 py-3 sm:px-8 sm:py-5 text-center relative overflow-hidden"
        >
          <div className="flex flex-col items-center justify-center space-y-2">
            <div className="inline-flex items-center gap-2 px-2.5 sm:px-3.5 py-1 rounded-lg bg-[#031216]/90 border border-emerald-400/40 max-w-full">
              <GreenBadgeIcon name="ATTACK_CROSSHAIR" tone="emerald" size={16} />
              <span className="text-[10px] sm:text-[11px] font-mono-tabular font-bold uppercase tracking-[0.14em] sm:tracking-[0.2em] text-emerald-300 truncate">
                Sistema de Combate Geométrico
              </span>
              <GreenBadgeIcon name="ATTACK_COMBAT" tone="cyan" size={16} />
            </div>

            <h1 className="text-xl sm:text-4xl md:text-5xl font-extrabold tracking-[0.1em] sm:tracking-[0.12em] uppercase text-teal-50 drop-shadow-[0_2px_18px_rgba(52,211,153,0.4)]">
              GEOMETRIC ARENA
            </h1>

            <p className="text-[11px] sm:text-sm md:text-base font-mono-tabular font-bold tracking-[0.18em] sm:tracking-[0.22em] uppercase text-cyan-300">
              ELIGE TU MODO DE JUEGO
            </p>

            {/* Barra táctica segmentada del nuevo pack (BqBarGreen + BarGreen) */}
            <div className="w-full max-w-md pt-0.5">
              <SciFiBar
                percent={100}
                heightClass="h-2"
                useMintSpriteFill
                segmented
              />
            </div>

            {/* Vitrina en vivo de los chasis vectoriales del juego (Base + 3 ramas Apex) */}
            <div className="pt-1 grid grid-cols-4 sm:flex sm:flex-wrap items-end justify-center gap-1.5 sm:gap-4 w-full sm:w-auto">
              {showcaseEntries.map((entry) => (
                <div
                  key={entry.id}
                  className="flex flex-col items-center gap-1 min-w-0"
                >
                  <div
                    className={`rounded-xl sm:rounded-2xl border p-1 sm:p-2 transition-transform duration-200 hover:scale-105 ${entry.ringClass}`}
                    style={{
                      backgroundImage:
                        'radial-gradient(rgba(94,234,212,0.16) 1px, transparent 1px)',
                      backgroundSize: '10px 10px',
                    }}
                  >
                    <TankPreviewSvg
                      evolution={entry.def}
                      skinId={cosmetics.skinId}
                      size={Math.min(entry.size, 56)}
                    />
                  </div>
                  <span
                    className={`text-[9px] sm:text-[10px] font-mono-tabular font-bold uppercase tracking-wider truncate max-w-full ${entry.textClass}`}
                  >
                    {entry.label}
                  </span>
                </div>
              ))}
            </div>

            {/* Resumen visual compacto */}
            <div className="pt-1 flex flex-wrap items-center justify-center gap-2 sm:gap-3 text-[11px] text-teal-100/90">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#041519]/90 border border-teal-500/30 whitespace-nowrap">
                <SkillArtIcon
                  abilityKind="KINETIC_OVERDRIVE"
                  size={20}
                  active
                />
                <span>13 Evoluciones</span>
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#041519]/90 border border-teal-500/30 whitespace-nowrap">
                <SkillArtIcon
                  abilityKind="DEVASTATOR_CANNON"
                  size={20}
                  active
                />
                <span>Láser · Cañón · Aturdimiento</span>
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#041519]/90 border border-teal-500/30 whitespace-nowrap">
                <img
                  src={resolvePublicAssetUrl(BOSS_CREST_ICON_URL)}
                  alt=""
                  aria-hidden="true"
                  referrerPolicy="no-referrer"
                  draggable={false}
                  className="w-5 h-5 rounded object-cover border border-rose-400/60"
                />
                <span>5 Jefes · Aegis-Hex</span>
              </span>
            </div>
          </div>
        </SciFiPanel>

        {/* Grid de Modos Activos: OFFLINE, ONLINE y SUPERVIVENCIA claramente diferenciados */}
        <section
          aria-label="Selección de modos de juego"
          className="space-y-3.5 sm:space-y-4"
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 sm:gap-4">
            {/* 1. OFFLINE — AEGIS-HEX 1 JUGADOR LOCAL (SIN INTERNET) */}
            <SciFiPanel
              variant="modal"
              className="p-4 sm:p-5 flex flex-col justify-between gap-4 ring-1 ring-emerald-400/75 shadow-[0_0_32px_rgba(16,185,129,0.28)] transition-transform duration-200 hover:-translate-y-0.5"
              data-testid="main-menu-offline-aegis-card"
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-emerald-950/95 border border-emerald-400/70 text-[10px] font-mono-tabular font-bold uppercase tracking-wider text-emerald-200">
                    <GreenBadgeIcon name="CHECK" tone="emerald" size={14} />
                    <span>SIN CONEXIÓN</span>
                  </span>
                  <TacticalPips
                    filled={4}
                    total={4}
                    variant="stars"
                    tone="emerald"
                    size={13}
                    ariaLabel="Estación Aegis-Hex completa disponible sin conexión"
                  />
                </div>

                <div className="flex items-center gap-3">
                  <GreenBadgeIcon
                    name="STAR"
                    tone="emerald"
                    size={44}
                    className="shrink-0"
                  />
                  <div>
                    <h2 className="text-base sm:text-lg font-extrabold tracking-wide text-teal-50">
                      OFFLINE
                    </h2>
                    <p className="text-[11px] font-mono-tabular text-emerald-300">
                      Aegis-Hex · 1 Jugador Local
                    </p>
                  </div>
                </div>

                <p className="text-xs text-teal-100/90 leading-snug">
                  Estación Aegis-Hex y hangar completos en local: nave, combate a pie, campaña y guardado en tu dispositivo.
                </p>

                <ul className="space-y-1.5 text-[11px] text-teal-200/85 font-mono-tabular pt-2 border-t border-teal-500/25">
                  <li className="flex items-center gap-2">
                    <GreenBadgeIcon name="SHIELD" tone="emerald" size={16} />
                    <span>Mismo mapa y hangar sin Internet</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <GreenBadgeIcon name="EXPERIENCE" tone="cyan" size={16} />
                    <span>
                      {hasOfflineAegisSave
                        ? 'Progreso local guardado detectado'
                        : 'Guardado local independiente'}
                    </span>
                  </li>
                </ul>
              </div>

              <SciFiButton
                size="md"
                tone="mint"
                onClick={onSelectOfflineAegis}
                className="w-full"
                data-testid="main-menu-offline-aegis-btn"
              >
                <GreenBadgeIcon name="ENERGY" tone="emerald" size={18} />
                <span>
                  {hasOfflineAegisSave ? 'CONTINUAR OFFLINE' : 'JUGAR OFFLINE'}
                </span>
              </SciFiButton>
            </SciFiPanel>

            {/* 2. ONLINE — MULTIJUGADOR COOPERATIVO AEGIS-HEX */}
            <SciFiPanel
              variant="modal"
              className="p-4 sm:p-5 flex flex-col justify-between gap-4 ring-1 ring-cyan-400/75 shadow-[0_0_32px_rgba(34,211,238,0.26)] transition-transform duration-200 hover:-translate-y-0.5"
              data-testid="main-menu-online-coop-card"
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-cyan-950/95 border border-cyan-400/70 text-[10px] font-mono-tabular font-bold uppercase tracking-wider text-cyan-200">
                    <GreenBadgeIcon name="CHECK" tone="cyan" size={14} />
                    <span>MULTIJUGADOR</span>
                  </span>
                  <TacticalPips
                    filled={8}
                    total={8}
                    variant="dots"
                    tone="cyan"
                    size={8}
                    ariaLabel="Hasta 8 pilotos cooperativos"
                  />
                </div>

                <div className="flex items-center gap-3">
                  <GreenBadgeIcon
                    name="DISCORD"
                    tone="cyan"
                    size={44}
                    className="shrink-0"
                  />
                  <div>
                    <h2 className="text-base sm:text-lg font-extrabold tracking-wide text-teal-50">
                      ONLINE
                    </h2>
                    <p className="text-[11px] font-mono-tabular text-cyan-300">
                      Aegis-Hex · 1-8 Pilotos Coop
                    </p>
                  </div>
                </div>

                <p className="text-xs text-teal-100/90 leading-snug">
                  Campaña cooperativa en Aegis-Hex en tiempo real: nave + combate a pie con sala por código.
                </p>

                <ul className="space-y-1.5 text-[11px] text-teal-200/85 font-mono-tabular pt-2 border-t border-teal-500/25">
                  <li className="flex items-center gap-2">
                    <GreenBadgeIcon name="SHARE" tone="cyan" size={16} />
                    <span>Hasta 8 pilotos aliados por sala</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <GreenBadgeIcon name="ENERGY" tone="amber" size={16} />
                    <span>Servidor autoritativo sincronizado</span>
                  </li>
                </ul>
              </div>

              <SciFiButton
                size="md"
                tone="amber"
                onClick={onSelectOnlineCoop}
                className="w-full"
                data-testid="main-menu-online-coop-btn"
              >
                <GreenBadgeIcon name="DISCORD" tone="amber" size={18} />
                <span>JUGAR ONLINE</span>
              </SciFiButton>
            </SciFiPanel>

            {/* 3. SUPERVIVENCIA (ARENA CLÁSICA OFFLINE) */}
            <SciFiPanel
              variant="modal"
              className="p-4 sm:p-5 flex flex-col justify-between gap-4 ring-1 ring-teal-400/50 shadow-[0_0_24px_rgba(20,184,166,0.16)] transition-transform duration-200 hover:-translate-y-0.5"
              data-testid="main-menu-survival-card"
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-teal-950/90 border border-teal-400/55 text-[10px] font-mono-tabular font-bold uppercase tracking-wider text-teal-200">
                    <GreenBadgeIcon name="CHECK" tone="emerald" size={14} />
                    <span>ARENA CLÁSICA</span>
                  </span>
                  <TacticalPips
                    filled={4}
                    total={4}
                    variant="stars"
                    tone="emerald"
                    size={13}
                    ariaLabel="4 niveles de evolución disponibles"
                  />
                </div>

                <div className="flex items-center gap-3">
                  <GreenBadgeIcon
                    name="SHIELD"
                    tone="emerald"
                    size={44}
                    className="shrink-0"
                  />
                  <div>
                    <h2 className="text-base sm:text-lg font-extrabold tracking-wide text-teal-50">
                      SUPERVIVENCIA
                    </h2>
                    <p className="text-[11px] font-mono-tabular text-teal-300">
                      1 Jugador · Arena Abierta
                    </p>
                  </div>
                </div>

                <p className="text-xs text-teal-100/90 leading-snug">
                  Arena clásica offline: evoluciona tu nave, derrota jefes y mejora en Zona Segura.
                </p>

                <ul className="space-y-1.5 text-[11px] text-teal-200/85 font-mono-tabular pt-2 border-t border-teal-500/25">
                  <li className="flex items-center gap-2">
                    <GreenBadgeIcon name="EXPERIENCE" tone="emerald" size={16} />
                    <span>Árbol de 13 tanques y habilidades</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <GreenBadgeIcon name="SHOP" tone="amber" size={16} />
                    <span>Estaciones, economía y botín de jefes</span>
                  </li>
                </ul>
              </div>

              <SciFiButton
                size="md"
                tone="mint"
                onClick={onSelectSurvival}
                className="w-full"
                data-testid="main-menu-survival-btn"
              >
                <GreenBadgeIcon name="ENERGY" tone="emerald" size={18} />
                <span>JUGAR SUPERVIVENCIA</span>
              </SciFiButton>
            </SciFiPanel>
          </div>

          {/* Modos independientes conservados intactos: MODO HISTORIA y ONLINE PVP */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4">
            {/* 4. MODO HISTORIA (CONSERVADO INDEPENDIENTE) */}
            <SciFiPanel
              variant="hud"
              className="p-4 sm:p-5 flex flex-col justify-between gap-4 opacity-85 border border-slate-700/50"
              data-testid="main-menu-story-card"
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-slate-900/90 border border-amber-400/45 text-[10px] font-mono-tabular font-bold uppercase tracking-wider text-amber-300">
                    <GreenBadgeIcon name="PADLOCK" tone="amber" size={14} />
                    <span>PRÓXIMAMENTE</span>
                  </span>
                  <TacticalPips
                    filled={0}
                    total={4}
                    variant="dots"
                    tone="slate"
                    size={9}
                  />
                </div>

                <div className="flex items-center gap-3">
                  <GreenBadgeIcon
                    name="STAR"
                    tone="slate"
                    size={44}
                    className="shrink-0 opacity-85"
                  />
                  <div>
                    <h2 className="text-base sm:text-lg font-extrabold tracking-wide text-teal-100/90">
                      MODO HISTORIA
                    </h2>
                    <p className="text-[11px] font-mono-tabular text-teal-300/65">
                      Campaña · Misiones
                    </p>
                  </div>
                </div>

                <p className="text-xs text-teal-100/75 leading-snug">
                  Capítulos narrativos, misiones tácticas y jefes de sector.
                </p>

                <ul className="space-y-1.5 text-[11px] text-teal-200/60 font-mono-tabular pt-2 border-t border-teal-500/20">
                  <li className="flex items-center gap-2">
                    <GreenBadgeIcon name="PADLOCK" tone="slate" size={15} />
                    <span>Campaña narrativa por capítulos</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <GreenBadgeIcon name="PADLOCK" tone="slate" size={15} />
                    <span>Objetivos progresivos y recompensas</span>
                  </li>
                </ul>
              </div>

              <SciFiButton
                size="md"
                tone="mint"
                disabled
                className="w-full"
                aria-label="Modo Historia Próximamente"
                data-testid="main-menu-story-btn"
              >
                <GreenBadgeIcon name="PADLOCK" tone="slate" size={16} />
                <span>PRÓXIMAMENTE</span>
              </SciFiButton>
            </SciFiPanel>

            {/* 5. ONLINE PVP 1 VS 1 */}
            <SciFiPanel
              variant="hud"
              className="p-4 sm:p-5 flex flex-col justify-between gap-4 border border-rose-500/45 hover:border-rose-400/75 transition-colors"
              data-testid="main-menu-pvp-card"
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-rose-950/90 border border-rose-400/55 text-[10px] font-mono-tabular font-bold uppercase tracking-wider text-rose-200">
                    <GreenBadgeIcon name="ATTACK_COMBAT" tone="rose" size={14} />
                    <span>1 VS 1 · EN LÍNEA</span>
                  </span>
                  <TacticalPips
                    filled={4}
                    total={4}
                    variant="dots"
                    tone="rose"
                    size={9}
                  />
                </div>

                <div className="flex items-center gap-3">
                  <GreenBadgeIcon
                    name="ATTACK_COMBAT"
                    tone="rose"
                    size={44}
                    className="shrink-0"
                  />
                  <div>
                    <h2 className="text-base sm:text-lg font-extrabold tracking-wide text-rose-100">
                      ONLINE PVP
                    </h2>
                    <p className="text-[11px] font-mono-tabular text-rose-300/85">
                      Duelo 1 vs 1 · 2:30 min
                    </p>
                  </div>
                </div>

                <p className="text-xs text-teal-100/85 leading-snug">
                  Tres modalidades competitivas: duelo espacial 1v1, Arena Medieval
                  de gladiadores y entrenamiento local contra CPU.
                </p>

                <ul className="space-y-1.5 text-[11px] text-teal-200/80 font-mono-tabular pt-2 border-t border-rose-500/25">
                  <li className="flex items-center gap-2">
                    <GreenBadgeIcon name="ATTACK_COMBAT" tone="amber" size={15} />
                    <span>PVP Espacial: +1 PV · +100 / +40 / +20 Estelas</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <GreenBadgeIcon name="SHIELD" tone="amber" size={15} />
                    <span>Arena Medieval: Gladiadores 1v1 · XP y Armas</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <GreenBadgeIcon name="ENERGY" tone="cyan" size={15} />
                    <span>CPU Local: Principiante y Competidor</span>
                  </li>
                </ul>
              </div>

              <div className="space-y-2">
                <SciFiButton
                  size="md"
                  tone="rose"
                  onClick={onSelectOnlinePvp}
                  className="w-full"
                  aria-label="Jugar PVP Online 1 contra 1"
                  data-testid="main-menu-pvp-btn"
                >
                  <GreenBadgeIcon name="ATTACK_COMBAT" tone="rose" size={16} />
                  <span>PVP ONLINE 1V1</span>
                </SciFiButton>
                {onSelectMedievalArena && (
                  <SciFiButton
                    size="md"
                    tone="amber"
                    onClick={onSelectMedievalArena}
                    className="w-full"
                    aria-label="Jugar Arena Medieval PVP Online 1 contra 1"
                    data-testid="main-menu-medieval-pvp-btn"
                  >
                    <GreenBadgeIcon name="SHIELD" tone="amber" size={16} />
                    <span>ARENA MEDIEVAL</span>
                  </SciFiButton>
                )}
                {onSelectMedievalTraining && (
                  <SciFiButton
                    size="sm"
                    tone="amber"
                    onClick={onSelectMedievalTraining}
                    className="w-full"
                    aria-label="Entrenamiento Medieval local (Libre, vs CPU y CPU vs CPU)"
                    data-testid="main-menu-medieval-training-btn"
                  >
                    <GreenBadgeIcon name="ATTACK_COMBAT" tone="amber" size={15} />
                    <span>ENTRENAMIENTO MEDIEVAL</span>
                  </SciFiButton>
                )}
                <SciFiButton
                  size="sm"
                  tone="mint"
                  onClick={onSelectPvpCpuTraining}
                  className="w-full"
                  aria-label="Entrenamiento 1 contra 1 contra CPU"
                  data-testid="main-menu-pvp-cpu-btn"
                >
                  <GreenBadgeIcon name="ENERGY" tone="cyan" size={15} />
                  <span>ENTRENAMIENTO CPU</span>
                </SciFiButton>
              </div>
            </SciFiPanel>
          </div>
        </section>
      </div>

      {/* Pie del Menú Principal con Panel.png (sin estiramiento horizontal) */}
      <footer className="relative z-10 w-full max-w-6xl mx-auto px-3 sm:px-6 pb-3 sm:pb-4">
        <SciFiPanel
          variant="bar"
          className="px-3.5 py-2.5 sm:px-5 sm:py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-teal-200/80"
        >
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 font-mono-tabular">
              <UiIcon name="MODULES" size={13} />
              <span>Módulos: Enemigos y Jefes</span>
            </span>
            <span className="text-teal-700" aria-hidden="true">
              ·
            </span>
            <span className="inline-flex items-center gap-1.5 font-mono-tabular">
              <UiIcon
                name="PARTS"
                size={13}
                filter="hue-rotate(-130deg) saturate(1.6) brightness(1.1)"
              />
              <span>Piezas: Polígonos y Jefes</span>
            </span>
          </div>

          <div className="inline-flex items-center gap-2 font-mono-tabular text-teal-300/90">
            <GreenBadgeIcon name="INFO" tone="cyan" size={16} />
            <span>
              {isTouchDevice
                ? `${devicePlatformLabel ?? 'Móvil táctil'} · Joysticks en partida + Botón APUNTAR en modos Offline`
                : `${devicePlatformLabel ?? 'PC'} · Clic Izq Láser · Clic Der Cañón · Q/C Aturdir · Rueda Armas/Balas`}
            </span>
          </div>
        </SciFiPanel>
      </footer>
    </main>
  );
};
