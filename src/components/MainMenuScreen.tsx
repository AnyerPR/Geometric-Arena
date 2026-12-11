import React from 'react';
import {
  EVOLUTION_DEFINITIONS,
  INITIAL_EVOLUTION_ID,
} from '../game/config/EvolutionConfig';
import { SAFE_ZONE_PAVER_TEXTURES } from '../game/config/SafeZoneConfig';
import {
  BOSS_CREST_ICON_URL,
  UI_CHROME_ASSETS,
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
import { TankPreviewSvg } from './TankPreviewSvg';

interface MainMenuScreenProps {
  readonly onSelectSurvival: () => void;
  readonly onSelectOnlineCoop: () => void;
  readonly isAudioMuted: boolean;
  readonly onToggleAudioMute: () => void;
  readonly onOpenControlsGuide: () => void;
  readonly isTouchDevice: boolean;
  readonly isGamepadConnected: boolean;
  readonly accountSnapshot?: AccountClientSnapshot;
  readonly onOpenAccountModal?: () => void;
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
  onSelectSurvival,
  onSelectOnlineCoop,
  isAudioMuted,
  onToggleAudioMute,
  onOpenControlsGuide,
  isTouchDevice,
  isGamepadConnected,
  accountSnapshot,
  onOpenAccountModal,
}) => {
  const showcaseEntries = SHOWCASE_TANKS.map((item) => ({
    ...item,
    def: EVOLUTION_DEFINITIONS.find((d) => d.id === item.id) ?? EVOLUTION_DEFINITIONS[0],
  }));

  return (
    <main
      aria-label="Menú Principal de Geometric Arena"
      className="pointer-events-auto fixed inset-0 z-30 flex flex-col justify-between overflow-y-auto touch-scroll-y bg-[#030b0e] text-slate-100 select-none"
      style={
        {
          '--scifi-btn-normal': `url("${UI_CHROME_ASSETS.BUTTON_NORMAL}")`,
          '--scifi-btn-hover': `url("${UI_CHROME_ASSETS.BUTTON_HOVER}")`,
          '--scifi-btn-active': `url("${UI_CHROME_ASSETS.BUTTON_ACTIVE}")`,
          '--scifi-btn-disable': `url("${UI_CHROME_ASSETS.BUTTON_DISABLE}")`,
        } as React.CSSProperties
      }
    >
      {/* Fondo geométrico espacial reutilizando la textura PBR de Zona Segura y la retícula táctica de la arena */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 overflow-hidden"
      >
        <div
          className="absolute inset-0 opacity-[0.07] mix-blend-screen bg-repeat"
          style={{
            backgroundImage: `url("${SAFE_ZONE_PAVER_TEXTURES.BASECOLOR.url}")`,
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
      <header className="relative z-10 w-full max-w-6xl mx-auto px-3 sm:px-6 pt-3 sm:pt-4 flex items-center justify-between gap-2">
        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#041418]/92 border border-emerald-400/35 shadow-lg">
          <GreenBadgeIcon name="SHIELD" tone="emerald" size={22} />
          <span className="text-[11px] sm:text-xs font-mono-tabular font-semibold tracking-wider uppercase text-teal-100">
            Arena Táctica Top-Down · 4200×4200
          </span>
        </div>

        <div className="flex items-center gap-2 flex-wrap justify-end">
          {onOpenAccountModal && (
            <SciFiButton
              size="sm"
              tone={accountSnapshot?.isAuthenticated ? 'mint' : 'amber'}
              onClick={onOpenAccountModal}
              title={
                accountSnapshot?.isAuthenticated && accountSnapshot.account
                  ? `Perfil de @${accountSnapshot.account.username} · ${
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
                size={18}
              />
              <span>
                {accountSnapshot?.isAuthenticated && accountSnapshot.account
                  ? `@${accountSnapshot.account.username}`
                  : accountSnapshot?.pendingGuestMigration
                    ? 'Guardar Progreso'
                    : 'Cuenta / Entrar'}
              </span>
            </SciFiButton>
          )}

          <SciFiButton
            size="sm"
            tone="mint"
            onClick={onOpenControlsGuide}
            title="Ver guía de controles para Teclado, Ratón, Táctil y Mando"
          >
            <GreenBadgeIcon name="OPTIONS" tone="cyan" size={18} />
            <span>
              {isGamepadConnected
                ? 'Mando Activo'
                : isTouchDevice
                  ? 'Controles Táctil/Mando'
                  : 'Controles PC/Mando'}
            </span>
          </SciFiButton>

          <button
            type="button"
            onClick={onToggleAudioMute}
            aria-label={isAudioMuted ? 'Activar sonido' : 'Silenciar sonido'}
            title={
              isAudioMuted
                ? 'Activar sonido del juego'
                : 'Silenciar sonido del juego'
            }
            className={`p-1.5 rounded-xl border transition-all cursor-pointer hover:scale-105 ${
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
      <div className="relative z-10 w-full max-w-6xl mx-auto px-3 sm:px-6 py-3 sm:py-5 my-auto space-y-4 sm:space-y-5">
        <SciFiPanel
          variant="modal-header-line"
          className="px-4 py-4 sm:px-8 sm:py-5 text-center relative overflow-hidden"
        >
          <div className="flex flex-col items-center justify-center space-y-2.5">
            <div className="inline-flex items-center gap-2.5 px-3.5 py-1 rounded-lg bg-[#031216]/90 border border-emerald-400/40">
              <GreenBadgeIcon name="ATTACK_CROSSHAIR" tone="emerald" size={18} />
              <span className="text-[11px] font-mono-tabular font-bold uppercase tracking-[0.2em] text-emerald-300">
                Sistema de Combate Geométrico
              </span>
              <GreenBadgeIcon name="ATTACK_COMBAT" tone="cyan" size={18} />
            </div>

            <h1 className="text-2xl sm:text-4xl md:text-5xl font-extrabold tracking-[0.12em] uppercase text-teal-50 drop-shadow-[0_2px_18px_rgba(52,211,153,0.4)]">
              GEOMETRIC ARENA
            </h1>

            <p className="text-xs sm:text-sm md:text-base font-mono-tabular font-bold tracking-[0.22em] uppercase text-cyan-300">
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
            <div className="pt-1.5 flex flex-wrap items-end justify-center gap-2.5 sm:gap-4">
              {showcaseEntries.map((entry) => (
                <div
                  key={entry.id}
                  className="flex flex-col items-center gap-1"
                >
                  <div
                    className={`rounded-2xl border p-1.5 sm:p-2 transition-transform duration-200 hover:scale-105 ${entry.ringClass}`}
                    style={{
                      backgroundImage:
                        'radial-gradient(rgba(94,234,212,0.16) 1px, transparent 1px)',
                      backgroundSize: '10px 10px',
                    }}
                  >
                    <TankPreviewSvg evolution={entry.def} size={entry.size} />
                  </div>
                  <span
                    className={`text-[10px] font-mono-tabular font-bold uppercase tracking-wider ${entry.textClass}`}
                  >
                    {entry.label} · {entry.tag}
                  </span>
                </div>
              ))}
            </div>

            {/* Resumen visual con habilidades 64x64 y emblema de jefes */}
            <div className="pt-1 flex flex-wrap items-center justify-center gap-2 sm:gap-3 text-[11px] text-teal-100/85">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#041519]/90 border border-teal-500/30">
                <SkillArtIcon
                  abilityKind="KINETIC_OVERDRIVE"
                  size={20}
                  active
                />
                <span>13 Evoluciones</span>
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#041519]/90 border border-teal-500/30">
                <SkillArtIcon
                  abilityKind="DEVASTATOR_CANNON"
                  size={20}
                  active
                />
                <span>Parry [E] y Calor Térmico</span>
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#041519]/90 border border-teal-500/30">
                <img
                  src={BOSS_CREST_ICON_URL}
                  alt=""
                  aria-hidden="true"
                  referrerPolicy="no-referrer"
                  draggable={false}
                  className="w-5 h-5 rounded object-cover border border-rose-400/60"
                />
                <span>5 Familias y Jefes</span>
              </span>
            </div>
          </div>
        </SciFiPanel>

        {/* Grid de 4 Opciones de Modo de Juego */}
        <section
          aria-label="Selección de modos de juego"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-4"
        >
          {/* 1. MODO HISTORIA (PRÓXIMAMENTE) */}
          <SciFiPanel
            variant="hud"
            className="p-4 sm:p-5 flex flex-col justify-between gap-4 opacity-85 border border-slate-700/50"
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
                  variant="stars"
                  tone="slate"
                  size={12}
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
                    Campaña · Sectores
                  </p>
                </div>
              </div>

              <p className="text-xs text-teal-100/75 leading-relaxed">
                Descubre el universo de Geometric Arena. Explora el origen de
                los guardianes poligonales y supera capítulos tácticos.
              </p>

              <ul className="space-y-1.5 text-[11px] text-teal-200/60 font-mono-tabular pt-2 border-t border-teal-500/20">
                <li className="flex items-center gap-2">
                  <GreenBadgeIcon name="PADLOCK" tone="slate" size={15} />
                  <span>Capítulos narrativos</span>
                </li>
                <li className="flex items-center gap-2">
                  <GreenBadgeIcon name="PADLOCK" tone="slate" size={15} />
                  <span>Jefes de sector exclusivos</span>
                </li>
              </ul>
            </div>

            <SciFiButton
              size="md"
              tone="amber"
              disabled
              className="w-full"
              aria-label="Modo Historia Próximamente"
            >
              <GreenBadgeIcon name="PADLOCK" tone="slate" size={16} />
              <span>PRÓXIMAMENTE</span>
            </SciFiButton>
          </SciFiPanel>

          {/* 2. SUPERVIVENCIA (MODO OFFLINE ACTUAL DISPONIBLE) */}
          <SciFiPanel
            variant="modal"
            className="p-4 sm:p-5 flex flex-col justify-between gap-4 ring-1 ring-emerald-400/65 shadow-[0_0_30px_rgba(16,185,129,0.22)] transition-transform duration-200 hover:-translate-y-0.5"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-emerald-950/90 border border-emerald-400/60 text-[10px] font-mono-tabular font-bold uppercase tracking-wider text-emerald-300">
                  <GreenBadgeIcon name="CHECK" tone="emerald" size={14} />
                  <span>DISPONIBLE</span>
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
                  <p className="text-[11px] font-mono-tabular text-emerald-300">
                    1 Jugador · Offline
                  </p>
                </div>
              </div>

              <p className="text-xs text-teal-100/90 leading-relaxed">
                Domina la arena offline completa: sube de nivel, desbloquea 13
                evoluciones en 3 ramas, derrota jefes y mejora tu chasis en la
                Zona Segura.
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
            >
              <GreenBadgeIcon name="ENERGY" tone="emerald" size={18} />
              <span>JUGAR SUPERVIVENCIA</span>
            </SciFiButton>
          </SciFiPanel>

          {/* 3. ONLINE COOP (MULTIJUGADOR COOPERATIVO ACTUAL DISPONIBLE) */}
          <SciFiPanel
            variant="modal"
            className="p-4 sm:p-5 flex flex-col justify-between gap-4 ring-1 ring-cyan-400/65 shadow-[0_0_30px_rgba(34,211,238,0.22)] transition-transform duration-200 hover:-translate-y-0.5"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-cyan-950/90 border border-cyan-400/60 text-[10px] font-mono-tabular font-bold uppercase tracking-wider text-cyan-200">
                  <GreenBadgeIcon name="CHECK" tone="cyan" size={14} />
                  <span>DISPONIBLE</span>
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
                    ONLINE COOP
                  </h2>
                  <p className="text-[11px] font-mono-tabular text-cyan-300">
                    1-8 Pilotos · PvE Tiempo Real
                  </p>
                </div>
              </div>

              <p className="text-xs text-teal-100/90 leading-relaxed">
                Crea una sala privada o únete con un código de 6 caracteres.
                Combate cooperativo sin fuego amigo con entrada permitida a
                partidas en curso.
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
            >
              <GreenBadgeIcon name="DISCORD" tone="amber" size={18} />
              <span>ENTRAR A ONLINE COOP</span>
            </SciFiButton>
          </SciFiPanel>

          {/* 4. ONLINE PVP (PRÓXIMAMENTE) */}
          <SciFiPanel
            variant="hud"
            className="p-4 sm:p-5 flex flex-col justify-between gap-4 opacity-85 border border-slate-700/50"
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
                  name="ATTACK_COMBAT"
                  tone="slate"
                  size={44}
                  className="shrink-0 opacity-85"
                />
                <div>
                  <h2 className="text-base sm:text-lg font-extrabold tracking-wide text-teal-100/90">
                    ONLINE PVP
                  </h2>
                  <p className="text-[11px] font-mono-tabular text-teal-300/65">
                    Competitivo · Pilotos
                  </p>
                </div>
              </div>

              <p className="text-xs text-teal-100/75 leading-relaxed">
                Compite contra otros pilotos en duelos tácticos de arena,
                domina los enfrentamientos directos con Parry y clasifícate.
              </p>

              <ul className="space-y-1.5 text-[11px] text-teal-200/60 font-mono-tabular pt-2 border-t border-teal-500/20">
                <li className="flex items-center gap-2">
                  <GreenBadgeIcon name="PADLOCK" tone="slate" size={15} />
                  <span>Arena todos contra todos y equipos</span>
                </li>
                <li className="flex items-center gap-2">
                  <GreenBadgeIcon name="PADLOCK" tone="slate" size={15} />
                  <span>Clasificación competitiva</span>
                </li>
              </ul>
            </div>

            <SciFiButton
              size="md"
              tone="rose"
              disabled
              className="w-full"
              aria-label="Online PvP Próximamente"
            >
              <GreenBadgeIcon name="PADLOCK" tone="slate" size={16} />
              <span>PRÓXIMAMENTE</span>
            </SciFiButton>
          </SciFiPanel>
        </section>
      </div>

      {/* Pie del Menú Principal con información de recursos y controles */}
      <footer className="relative z-10 w-full max-w-6xl mx-auto px-3 sm:px-6 pb-3 sm:pb-4">
        <SciFiPanel
          variant="hud"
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
                ? 'Dispositivo Táctil detectado: Joysticks automáticos en partida'
                : 'Modo PC detectado: Teclado [WASD / E / Espacio / T] y Ratón'}
            </span>
          </div>
        </SciFiPanel>
      </footer>
    </main>
  );
};
