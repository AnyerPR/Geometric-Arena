import React, { useEffect, useState } from 'react';
import {
  Activity,
  Bot,
  Clock,
  Coins,
  Cpu,
  Crown,
  LogOut,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldOff,
  Sliders,
  Sparkles,
  Swords,
  Trophy,
  UserCheck,
  Volume2,
  VolumeX,
  WifiOff,
  Zap,
} from 'lucide-react';
import {
  PVP_AMMO_CONFIGS,
  PVP_AMMO_ORDER,
  PVP_REWARDS,
  PVP_TANK_SPECS,
  formatPvpCountdownMs,
  getPvpTankAbilitySpec,
  type PvpAmmoType,
  type PvpShopItemId,
} from '../../shared/config/PvpConfig';
import {
  PVP_CPU_DIFFICULTY_PROFILES,
  type PvpCpuDifficulty,
  type PvpMatchMode,
} from '../../shared/config/PvpCpuConfig';
import type { SpacePvpPrepUpdateMessage } from '../../shared/lobby/PrepLobbyLoadouts';
import { getPvpTankEvolutionSpec } from '../game/config/PvpTankVisuals';
import { useHudLayout } from '../game/systems/HudLayoutStore';
import type { AccountClientSnapshot } from '../network/AccountClient';
import type { PvpSessionSnapshot } from '../network/PvpClientService';
import { PvpCameraSettingsControl } from './PvpCameraSettingsControl';
import { PvpNetworkDiagnosticsPanel } from './PvpNetworkDiagnosticsPanel';
import { PvpPrepLobbyOverlay } from './PvpPrepLobbyOverlay';
import { PvpShopPanel } from './PvpShopPanel';
import {
  GreenBadgeIcon,
  SciFiBar,
  SciFiButton,
  SciFiPanel,
  SkillArtIcon,
} from './SciFiUiKit';
import { TankPreviewSvg } from './TankPreviewSvg';

interface PvpMatchOverlayProps {
  readonly pvpSession: PvpSessionSnapshot;
  readonly matchMode?: PvpMatchMode;
  readonly cpuDifficulty?: PvpCpuDifficulty;
  readonly accountSnapshot: AccountClientSnapshot;
  readonly isAudioMuted: boolean;
  readonly isTouchControlsVisible?: boolean;
  readonly isCompactViewport?: boolean;
  readonly onToggleAudioMute: () => void;
  readonly onFindAnotherMatch: () => void;
  readonly onSwitchCpuDifficulty?: (difficulty: PvpCpuDifficulty) => void;
  readonly onSelectAmmo?: (ammoType: PvpAmmoType) => void;
  readonly onBuyShopItem?: (itemId: PvpShopItemId) => void;
  readonly onSetPauseReady?: (ready: boolean) => void;
  readonly onUpdatePrepLoadout?: (patch: SpacePvpPrepUpdateMessage) => void;
  readonly onSetPrepReady?: (ready: boolean) => void;
  readonly onLeaveToMainMenu: () => void;
  readonly onOpenAccountModal: () => void;
  readonly onOpenHudEditor?: () => void;
}

export const PvpMatchOverlay: React.FC<PvpMatchOverlayProps> = React.memo(
  ({
    pvpSession,
    matchMode = 'ONLINE_COMPETITIVE',
    cpuDifficulty = 'BEGINNER',
    accountSnapshot,
    isAudioMuted,
    isTouchControlsVisible = false,
    isCompactViewport = false,
    onToggleAudioMute,
    onFindAnotherMatch,
    onSwitchCpuDifficulty,
    onSelectAmmo,
    onBuyShopItem,
    onSetPauseReady,
    onUpdatePrepLoadout,
    onSetPrepReady,
    onLeaveToMainMenu,
    onOpenAccountModal,
    onOpenHudEditor,
  }) => {
    const hudLayout = useHudLayout(
      isTouchControlsVisible || isCompactViewport ? 'MOBILE' : 'DESKTOP'
    );
    const pvpVitalsLayout = hudLayout.elements.pvpVitalsHud;
    const isCpuTraining = matchMode === 'CPU_TRAINING';
    const [showNetDiagnostics, setShowNetDiagnostics] = useState(false);

    useEffect(() => {
      if (isCpuTraining || typeof window === 'undefined') return;
      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'F3') {
          e.preventDefault();
          setShowNetDiagnostics((prev) => !prev);
        }
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => {
        window.removeEventListener('keydown', handleKeyDown);
      };
    }, [isCpuTraining]);

    const cpuProfile = PVP_CPU_DIFFICULTY_PROFILES[cpuDifficulty];
    const alternateDifficulty: PvpCpuDifficulty =
      cpuDifficulty === 'BEGINNER' ? 'COMPETITOR' : 'BEGINNER';
    const alternateProfile = PVP_CPU_DIFFICULTY_PROFILES[alternateDifficulty];

    const localPlayer =
      pvpSession.players.find(
        (p) => p.sessionId === pvpSession.localSessionId
      ) ??
      pvpSession.players[0] ??
      null;
    const opponentPlayer =
      pvpSession.players.find((p) => p.sessionId !== localPlayer?.sessionId) ??
      null;

    const formattedClock = formatPvpCountdownMs(pvpSession.remainingTimeMs);
    const isFinalSeconds =
      pvpSession.phase === 'IN_GAME' && pvpSession.remainingTimeMs <= 30_000;

    const localResult =
      pvpSession.matchResult?.players.find(
        (p) => p.sessionId === pvpSession.localSessionId
      ) ?? null;
    const rivalResult =
      pvpSession.matchResult?.players.find(
        (p) => p.sessionId !== pvpSession.localSessionId
      ) ?? null;

    const currentEstelas =
      localResult?.totalEstelas ??
      accountSnapshot.progress?.resources.estelas ??
      0;
    const currentVictoryPoints =
      localResult?.totalVictoryPoints ??
      accountSnapshot.progress?.pvp?.victoryPoints ??
      0;

    const eliminatedPlayer = pvpSession.players.find(
      (p) => p.sessionId === pvpSession.lastEliminatedSessionId
    );
    const killerPlayer = pvpSession.players.find(
      (p) => p.sessionId === pvpSession.lastKillerSessionId
    );

    const activeTankId = localPlayer?.activeTankId ?? 'STANDARD';
    const localTankSpec = PVP_TANK_SPECS[activeTankId] ?? PVP_TANK_SPECS.STANDARD;
    const localTankEvolution = getPvpTankEvolutionSpec(activeTankId, true);
    const localAbilitySpec = getPvpTankAbilitySpec(activeTankId);

    // Fase dedicada de Lobby de Preparación 15s (Hangar Futurista aislado del HUD de combate)
    if (
      !isCpuTraining &&
      (pvpSession.connectionState === 'CONNECTED' ||
        pvpSession.connectionState === 'RECONNECTING') &&
      pvpSession.phase === 'PREPARING'
    ) {
      return (
        <PvpPrepLobbyOverlay
          prepLobby={pvpSession.prepLobby ?? null}
          prepRemainingMs={pvpSession.prepRemainingMs ?? 0}
          localSessionId={pvpSession.localSessionId}
          onUpdateLoadout={(patch) => onUpdatePrepLoadout?.(patch)}
          onSetReady={(ready) => onSetPrepReady?.(ready)}
          onLeave={onLeaveToMainMenu}
        />
      );
    }

    return (
      <div
        className="pointer-events-none fixed inset-0 z-30 flex flex-col justify-between select-none"
        data-testid="pvp-match-overlay"
        data-pvp-mode={matchMode}
        data-cpu-difficulty={isCpuTraining ? cpuDifficulty : undefined}
      >
        {/* ===================== BARRA SUPERIOR UNIFICADA GEOMETRIC ARENA ===================== */}
        <header className="pointer-events-auto flex items-center justify-between gap-1.5 sm:gap-3 px-2 sm:px-5 py-1.5 sm:py-2 bg-[#040f14]/92 backdrop-blur-md border-b border-teal-400/35 shadow-[0_8px_28px_rgba(0,0,0,0.55)]">
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
            {isCpuTraining ? (
              <>
                <span
                  className={`inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 rounded-md border text-[10px] sm:text-[11px] font-mono-tabular font-extrabold uppercase tracking-wider ${
                    cpuDifficulty === 'COMPETITOR'
                      ? 'bg-amber-950/80 border-amber-400/60 text-amber-200'
                      : 'bg-emerald-950/80 border-emerald-400/60 text-emerald-200'
                  }`}
                  data-testid="pvp-training-difficulty-badge"
                >
                  <Bot className="w-3.5 h-3.5 shrink-0" />
                  <span className="sm:hidden">CPU</span>
                  <span className="hidden sm:inline">PVP CPU · {cpuProfile.label}</span>
                </span>
                <span className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-teal-500/35 bg-[#051821]/90 text-[11px] font-mono-tabular text-teal-200">
                  <ShieldOff className="w-3.5 h-3.5 text-amber-300" />
                  <span>Práctica Local · Sin recompensas competitivas</span>
                </span>
              </>
            ) : (
              <>
                <span className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 rounded-md bg-rose-950/75 border border-rose-400/50 text-[10px] sm:text-[11px] font-mono-tabular font-extrabold uppercase tracking-wider text-rose-200">
                  <Swords className="w-3.5 h-3.5 shrink-0" />
                  <span className="sm:hidden">PVP</span>
                  <span className="hidden sm:inline">ONLINE PVP · 1 VS 1</span>
                </span>
                {accountSnapshot.isAuthenticated && accountSnapshot.account ? (
                  <button
                    type="button"
                    onClick={onOpenAccountModal}
                    className="hidden lg:inline-flex items-center gap-2 px-2.5 py-1 rounded-md border border-teal-500/35 bg-[#06181f]/90 text-[11px] font-mono-tabular text-teal-100 hover:border-cyan-300/60 cursor-pointer"
                  >
                    <UserCheck className="w-3.5 h-3.5 text-emerald-300" />
                    <span>@{accountSnapshot.account.username}</span>
                    <span className="text-amber-300 font-bold">
                      {currentEstelas} Estelas
                    </span>
                    <span className="text-cyan-300 font-bold">
                      {currentVictoryPoints} PV
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onOpenAccountModal}
                    className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-amber-400/45 bg-amber-950/40 text-[11px] font-mono-tabular text-amber-200 hover:border-amber-300 cursor-pointer"
                  >
                    <ShieldAlert className="w-3.5 h-3.5" />
                    <span>Invitado (Inicia sesión para guardar Estelas)</span>
                  </button>
                )}
              </>
            )}
          </div>

          {/* Marcador central en vivo: Meta 10 Eliminaciones y Cronómetro 02:30 */}
          {(pvpSession.phase === 'COUNTDOWN' ||
            pvpSession.phase === 'IN_GAME' ||
            pvpSession.phase === 'ROUND_PAUSE' ||
            pvpSession.phase === 'FINISHED') && (
            <SciFiPanel
              variant="bar"
              className="flex items-center gap-1.5 sm:gap-4 px-2 sm:px-4 py-1 max-w-full"
              data-testid="pvp-scoreboard"
            >
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                <span className="hidden xs:inline sm:inline text-[11px] sm:text-xs font-bold text-cyan-200 truncate max-w-[60px] sm:max-w-[125px]">
                  {localPlayer?.name ?? 'Tú'}
                </span>
                <span
                  className="px-1.5 sm:px-2 py-0.5 rounded bg-cyan-950/90 border border-cyan-400/50 text-xs sm:text-base font-extrabold font-mono-tabular text-cyan-100"
                  data-testid="pvp-local-kills"
                >
                  {localPlayer?.kills ?? 0}
                  <span className="text-[9px] sm:text-[10px] text-cyan-400/80 ml-0.5">
                    /{pvpSession.targetKills}
                  </span>
                </span>
              </div>

              <div className="flex flex-col items-center shrink-0">
                <div
                  className={`flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-0.5 rounded-md border font-mono-tabular font-extrabold text-xs sm:text-base ${
                    pvpSession.phase === 'ROUND_PAUSE'
                      ? 'border-emerald-400/70 bg-emerald-950/80 text-emerald-200'
                      : isFinalSeconds
                        ? 'border-rose-400/70 bg-rose-950/80 text-rose-200 animate-pulse'
                        : 'border-teal-400/45 bg-[#051822]/90 text-amber-200'
                  }`}
                  data-testid="pvp-timer"
                >
                  <Clock className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                  <span>{formattedClock}</span>
                </div>
                <span className="hidden sm:block text-[9px] font-mono-tabular uppercase tracking-wider text-teal-300/85 mt-0.5">
                  {pvpSession.phase === 'ROUND_PAUSE'
                    ? `PAUSA ${(pvpSession.pauseRemainingMs / 1000).toFixed(1)}s`
                    : `META ${pvpSession.targetKills} BAJAS`}
                </span>
              </div>

              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                <span
                  className="px-1.5 sm:px-2 py-0.5 rounded bg-rose-950/90 border border-rose-400/50 text-xs sm:text-base font-extrabold font-mono-tabular text-rose-100"
                  data-testid="pvp-opponent-kills"
                >
                  {opponentPlayer?.kills ?? 0}
                  <span className="text-[9px] sm:text-[10px] text-rose-400/80 ml-0.5">
                    /{pvpSession.targetKills}
                  </span>
                </span>
                <span className="hidden xs:inline sm:inline text-[11px] sm:text-xs font-bold text-rose-200 truncate max-w-[60px] sm:max-w-[125px]">
                  {opponentPlayer?.name ?? 'Rival'}
                </span>
              </div>
            </SciFiPanel>
          )}

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {localPlayer &&
              (pvpSession.phase === 'IN_GAME' ||
                pvpSession.phase === 'ROUND_PAUSE') && (
                <span
                  className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 rounded-md border border-amber-400/45 bg-amber-950/40 text-[10px] sm:text-xs font-mono-tabular font-bold text-amber-200"
                  data-testid="pvp-header-credits"
                >
                  <Coins className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-amber-300" />
                  <span>{localPlayer.credits}</span>
                </span>
              )}
            {!isCpuTraining && (
              <SciFiButton
                size="sm"
                tone={showNetDiagnostics ? 'mint' : 'amber'}
                onClick={() => setShowNetDiagnostics((prev) => !prev)}
                aria-label="Mostrar u ocultar diagnóstico de red PvP (F3)"
                title="Diagnóstico de red en tiempo real (F3)"
                data-testid="pvp-net-diag-toggle-btn"
              >
                <Activity className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Red</span>
              </SciFiButton>
            )}
            <PvpCameraSettingsControl variant="popover" />
            {onOpenHudEditor && (
              <SciFiButton
                size="sm"
                tone="amber"
                onClick={onOpenHudEditor}
                aria-label="Editar diseño de HUD"
                title="Personalizar posición y tamaño del HUD"
              >
                <Sliders className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">HUD</span>
              </SciFiButton>
            )}
            <SciFiButton
              size="sm"
              tone="mint"
              onClick={onToggleAudioMute}
              aria-label={
                isAudioMuted
                  ? 'Activar música (efectos activos)'
                  : 'Silenciar música (efectos activos)'
              }
              title={
                isAudioMuted
                  ? 'Activar música de fondo (efectos de sonido activos)'
                  : 'Silenciar solo música de fondo (efectos de sonido activos)'
              }
            >
              {isAudioMuted ? (
                <VolumeX className="w-4 h-4" />
              ) : (
                <Volume2 className="w-4 h-4" />
              )}
            </SciFiButton>
            <SciFiButton
              size="sm"
              tone="rose"
              onClick={onLeaveToMainMenu}
              data-testid="pvp-leave-btn"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Salir</span>
            </SciFiButton>
          </div>
        </header>

        {/* Panel opcional de diagnóstico de red en tiempo real (solo PVP Online, oculto por defecto) */}
        {!isCpuTraining && (
          <PvpNetworkDiagnosticsPanel
            open={showNetDiagnostics}
            onClose={() => setShowNetDiagnostics(false)}
          />
        )}

        {/* Aviso no bloqueante durante reconexión automática ante microcorte */}
        {!isCpuTraining && pvpSession.connectionState === 'RECONNECTING' && (
          <div
            className="pointer-events-none fixed top-14 left-1/2 -translate-x-1/2 z-40 flex items-center gap-2 px-3.5 py-1.5 rounded-lg border border-amber-400/70 bg-amber-950/90 backdrop-blur-md text-xs font-mono-tabular font-bold text-amber-100 shadow-lg"
            data-testid="pvp-reconnecting-banner"
          >
            <WifiOff className="w-3.5 h-3.5 text-amber-300 animate-pulse" />
            <span>Reconectando con la arena PvP...</span>
          </div>
        )}

        {/* Barra compacta de Casco/Escudo con posición y escala personalizable desde Editor HUD */}
        {localPlayer &&
          pvpSession.phase === 'IN_GAME' &&
          isTouchControlsVisible &&
          pvpVitalsLayout.visible && (
            <div
              className="pointer-events-none fixed z-25 w-[min(320px,82vw)]"
              style={{
                left: `${pvpVitalsLayout.xPct}%`,
                top: `${pvpVitalsLayout.yPct}%`,
                opacity: pvpVitalsLayout.opacity,
                transform: `translate(-50%, -50%) scale(${pvpVitalsLayout.scale})`,
              }}
            >
              <SciFiPanel
                variant="bar"
                className="flex items-center gap-2.5 px-3 py-1 w-full"
              >
                <div className="flex-1 min-w-0 space-y-0.5">
                  <div className="flex items-center justify-between text-[9px] font-mono-tabular">
                    <span className="text-emerald-300 font-bold">
                      HP {localPlayer.hp}/{localPlayer.maxHp}
                    </span>
                    <span className="text-sky-300 font-bold">
                      ESC {localPlayer.shield}/{localPlayer.maxShield}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <SciFiBar
                      percent={
                        (localPlayer.hp / Math.max(1, localPlayer.maxHp)) * 100
                      }
                      heightClass="h-1.5"
                      useMintSpriteFill
                    />
                    <SciFiBar
                      percent={
                        (localPlayer.shield /
                          Math.max(1, localPlayer.maxShield)) *
                        100
                      }
                      heightClass="h-1.5"
                      fillClassName="bg-sky-400"
                    />
                  </div>
                </div>
              </SciFiPanel>
            </div>
          )}

        {/* ===================== ESTADOS CENTRALES ===================== */}
        <div className="flex-1 min-h-0 flex items-center justify-center p-1.5 sm:p-4 overflow-y-auto touch-scroll-y">
          {/* 1. EMPAREJAMIENTO / BUSCANDO RIVAL */}
          {(pvpSession.connectionState === 'CONNECTING' ||
            (pvpSession.connectionState === 'CONNECTED' &&
              pvpSession.phase === 'MATCHMAKING')) && (
            <SciFiPanel
              variant="modal-header-line"
              className="pointer-events-auto w-full max-w-lg max-h-[calc(100dvh-4.25rem)] overflow-y-auto touch-scroll-y scifi-scroll p-4 sm:p-6 space-y-3.5 sm:space-y-5 text-center"
              data-testid="pvp-matchmaking-panel"
            >
              <div className="mx-auto w-16 h-16 rounded-full border-2 border-teal-400/70 bg-[#051c24]/80 flex items-center justify-center relative">
                <GreenBadgeIcon name="ATTACK_COMBAT" tone="rose" size={34} />
                <span className="absolute inset-0 rounded-full border-2 border-cyan-300/60 animate-ping" />
              </div>

              <div className="space-y-1.5">
                <h2 className="text-xl font-extrabold tracking-wide text-teal-50">
                  {pvpSession.connectionState === 'CONNECTING'
                    ? 'CONECTANDO CON LA ARENA PVP...'
                    : 'BUSCANDO RIVAL (1 / 2)'}
                </h2>
                <p className="text-xs sm:text-sm text-teal-200/80">
                  Duelo 1 vs 1 a {pvpSession.targetKills} eliminaciones o 2 min
                  30 s. Incluye Hangar de preparación (15 s), Láser/Parry, 4
                  municiones y tienda táctica de 7 s tras cada baja.
                </p>
              </div>

              {pvpSession.prepLobby?.status === 'CANCELLED_OPPONENT_LEFT' &&
                pvpSession.prepLobby.notice && (
                  <div
                    className="rounded-lg border border-amber-400/50 bg-amber-950/45 px-3 py-2 text-xs text-amber-100 text-left"
                    data-testid="pvp-prep-cancelled-notice"
                  >
                    {pvpSession.prepLobby.notice}
                  </div>
                )}

              <div className="grid grid-cols-3 gap-2 text-left rounded-xl border border-teal-500/25 bg-[#031015]/85 p-3">
                <div className="space-y-0.5">
                  <div className="text-[10px] font-mono-tabular uppercase text-emerald-300 font-bold">
                    Victoria
                  </div>
                  <div className="text-xs font-mono-tabular text-amber-200 font-bold">
                    +{PVP_REWARDS.WIN.estelas} Estelas
                  </div>
                  <div className="text-[11px] font-mono-tabular text-cyan-300">
                    +{PVP_REWARDS.WIN.victoryPoints} PV
                  </div>
                </div>
                <div className="space-y-0.5">
                  <div className="text-[10px] font-mono-tabular uppercase text-rose-300 font-bold">
                    Derrota
                  </div>
                  <div className="text-xs font-mono-tabular text-amber-200 font-bold">
                    +{PVP_REWARDS.LOSS.estelas} Estelas
                  </div>
                  <div className="text-[11px] font-mono-tabular text-slate-300">
                    +{PVP_REWARDS.LOSS.victoryPoints} PV
                  </div>
                </div>
                <div className="space-y-0.5">
                  <div className="text-[10px] font-mono-tabular uppercase text-amber-300 font-bold">
                    Empate
                  </div>
                  <div className="text-xs font-mono-tabular text-amber-200 font-bold">
                    +{PVP_REWARDS.DRAW.estelas} Estelas
                  </div>
                  <div className="text-[11px] font-mono-tabular text-slate-300">
                    +{PVP_REWARDS.DRAW.victoryPoints} PV
                  </div>
                </div>
              </div>

              {!accountSnapshot.isAuthenticated && (
                <div className="rounded-lg border border-amber-400/45 bg-amber-950/35 px-3 py-2 text-xs text-amber-100 flex flex-wrap items-center justify-between gap-2 text-left">
                  <span>
                    Estás como invitado. Inicia sesión para acumular Estelas y
                    Puntos de victoria en tu cuenta.
                  </span>
                  <SciFiButton
                    size="sm"
                    tone="amber"
                    onClick={onOpenAccountModal}
                  >
                    <span>Mi Cuenta</span>
                  </SciFiButton>
                </div>
              )}

              <div className="flex justify-center pt-1">
                <SciFiButton
                  size="md"
                  tone="rose"
                  onClick={onLeaveToMainMenu}
                  data-testid="pvp-cancel-matchmaking-btn"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Cancelar búsqueda</span>
                </SciFiButton>
              </div>
            </SciFiPanel>
          )}

          {/* 2. ERROR DE CONEXIÓN */}
          {pvpSession.connectionState === 'ERROR' && (
            <SciFiPanel
              variant="modal"
              className="pointer-events-auto w-full max-w-md p-6 space-y-4 text-center"
            >
              <ShieldAlert className="w-10 h-10 text-rose-400 mx-auto" />
              <h2 className="text-lg font-extrabold text-rose-100">
                No se pudo iniciar el duelo PvP
              </h2>
              <p className="text-xs sm:text-sm text-teal-100/85">
                {pvpSession.errorMessage ||
                  'Error inesperado al conectar con el emparejamiento.'}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
                <SciFiButton
                  size="md"
                  tone="amber"
                  onClick={onFindAnotherMatch}
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>Reintentar</span>
                </SciFiButton>
                <SciFiButton
                  size="md"
                  tone="rose"
                  onClick={onLeaveToMainMenu}
                >
                  <span>Volver al Menú</span>
                </SciFiButton>
              </div>
            </SciFiPanel>
          )}

          {/* 3. CUENTA ATRÁS PRE-COMBATE */}
          {pvpSession.connectionState === 'CONNECTED' &&
            pvpSession.phase === 'COUNTDOWN' && (
              <SciFiPanel
                variant="modal"
                className="pointer-events-none px-8 py-6 text-center space-y-3"
                data-testid="pvp-countdown-banner"
              >
                <div className="text-xs font-mono-tabular uppercase tracking-widest text-cyan-300 font-bold">
                  {isCpuTraining
                    ? `PVP CONTRA CPU · DIFICULTAD ${cpuProfile.label}`
                    : 'RIVAL ENCONTRADO · DUELO 1 VS 1'}
                </div>
                <div className="flex items-center justify-center gap-4 text-base sm:text-xl font-extrabold">
                  <span className="text-cyan-200">
                    {localPlayer?.name ?? 'Tú'}
                  </span>
                  <span className="text-rose-400 font-mono-tabular">VS</span>
                  <span className="text-rose-200">
                    {opponentPlayer?.name ??
                      (isCpuTraining ? cpuProfile.botName : 'Rival')}
                  </span>
                </div>
                <div className="text-4xl sm:text-5xl font-black font-mono-tabular text-amber-300">
                  {Math.max(
                    1,
                    Math.ceil(pvpSession.countdownRemainingMs / 1000)
                  )}
                </div>
                <div className="text-[11px] font-mono-tabular text-teal-200/85">
                  Meta: {pvpSession.targetKills} bajas o 02:30 · ESPACIO:{' '}
                  {localAbilitySpec.name} · SHIFT: Dash · Clic Der / E: Láser +
                  Parry · Rueda / [1-4]: Munición
                </div>
              </SciFiPanel>
            )}

          {/* 4. PAUSA DE 15 SEGUNDOS TRAS ELIMINACIÓN: ZONAS SEGURAS + TIENDA TÁCTICA + LISTO */}
          {pvpSession.connectionState === 'CONNECTED' &&
            pvpSession.phase === 'ROUND_PAUSE' &&
            localPlayer &&
            onBuyShopItem && (
              <PvpShopPanel
                localPlayer={localPlayer}
                opponentPlayer={opponentPlayer}
                pauseRemainingMs={pvpSession.pauseRemainingMs}
                roundNumber={pvpSession.roundNumber}
                eliminatedName={eliminatedPlayer?.name ?? ''}
                killerName={killerPlayer?.name ?? ''}
                shopFeedback={pvpSession.shopFeedback}
                onBuyItem={onBuyShopItem}
                onSetPauseReady={onSetPauseReady}
              />
            )}

          {/* 5. PANTALLA DE RESULTADOS Y RECOMPENSAS */}
          {pvpSession.phase === 'FINISHED' && (
            <SciFiPanel
              variant="modal-header-line"
              className="pointer-events-auto w-full max-w-xl max-h-[calc(100dvh-4.25rem)] overflow-y-auto touch-scroll-y scifi-scroll p-4 sm:p-6 space-y-3.5 sm:space-y-5"
              data-testid="pvp-results-screen"
            >
              <div className="text-center space-y-2">
                {localResult?.outcome === 'WIN' ? (
                  <>
                    <Crown className="w-12 h-12 text-amber-300 mx-auto" />
                    <h2
                      className="text-3xl font-black tracking-wider text-emerald-300"
                      data-testid="pvp-outcome-title"
                    >
                      VICTORIA
                    </h2>
                  </>
                ) : localResult?.outcome === 'LOSS' ? (
                  <>
                    <Swords className="w-12 h-12 text-rose-400 mx-auto" />
                    <h2
                      className="text-3xl font-black tracking-wider text-rose-300"
                      data-testid="pvp-outcome-title"
                    >
                      DERROTA
                    </h2>
                  </>
                ) : (
                  <>
                    <Trophy className="w-12 h-12 text-amber-300 mx-auto" />
                    <h2
                      className="text-3xl font-black tracking-wider text-amber-200"
                      data-testid="pvp-outcome-title"
                    >
                      EMPATE
                    </h2>
                  </>
                )}
                {isCpuTraining && (
                  <div
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md border border-cyan-400/45 bg-cyan-950/60 text-xs font-mono-tabular font-bold text-cyan-200"
                    data-testid="pvp-results-difficulty"
                  >
                    <Cpu className="w-3.5 h-3.5" />
                    <span>PVP CONTRA CPU · {cpuProfile.label}</span>
                  </div>
                )}
                <p className="text-xs font-mono-tabular text-teal-200/80">
                  {pvpSession.matchResult?.reason === 'TARGET_KILLS_REACHED'
                    ? `¡Meta de ${pvpSession.targetKills} eliminaciones alcanzada!`
                    : pvpSession.matchResult?.reason === 'OPPONENT_LEFT'
                      ? 'El rival abandonó el duelo antes de finalizar.'
                      : isCpuTraining
                        ? 'Sesión de práctica local de 02:30 completada.'
                        : 'Tiempo oficial de 02:30 completado.'}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl border border-cyan-400/40 bg-cyan-950/35 p-3.5 text-center">
                  <div className="text-[11px] font-mono-tabular uppercase text-cyan-300 truncate">
                    {localResult?.name ?? localPlayer?.name ?? 'Tú'}
                  </div>
                  <div className="mt-1 text-3xl font-black font-mono-tabular text-cyan-100">
                    {localResult?.kills ?? localPlayer?.kills ?? 0}
                  </div>
                  <div className="text-[11px] font-mono-tabular text-teal-200/70">
                    Eliminaciones · {localPlayer?.parriesCount ?? 0} Parries
                  </div>
                </div>
                <div className="rounded-xl border border-rose-400/40 bg-rose-950/35 p-3.5 text-center">
                  <div className="text-[11px] font-mono-tabular uppercase text-rose-300 truncate">
                    {rivalResult?.name ?? opponentPlayer?.name ?? 'Rival'}
                  </div>
                  <div className="mt-1 text-3xl font-black font-mono-tabular text-rose-100">
                    {rivalResult?.kills ?? opponentPlayer?.kills ?? 0}
                  </div>
                  <div className="text-[11px] font-mono-tabular text-teal-200/70">
                    Eliminaciones · {opponentPlayer?.parriesCount ?? 0} Parries
                  </div>
                </div>
              </div>

              {isCpuTraining ? (
                <div
                  className="rounded-xl border border-amber-400/45 bg-amber-950/25 p-4 text-center space-y-1.5"
                  data-testid="pvp-training-no-rewards-notice"
                >
                  <div className="inline-flex items-center gap-1.5 text-xs font-mono-tabular font-bold uppercase text-amber-200">
                    <ShieldOff className="w-4 h-4 text-amber-300" />
                    <span>Sin recompensas competitivas (+0 Estelas · +0 PV)</span>
                  </div>
                  <p className="text-[11px] text-amber-100/80">
                    Las partidas contra CPU son exclusivamente de entrenamiento y
                    no otorgan Estelas, Puntos de victoria ni estadísticas
                    competitivas.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <div
                    className="rounded-xl border border-amber-400/50 bg-amber-950/30 p-3.5 space-y-1"
                    data-testid="pvp-reward-estelas"
                  >
                    <div className="flex items-center gap-1.5 text-[11px] font-mono-tabular uppercase text-amber-300 font-bold">
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Estelas ganadas</span>
                    </div>
                    <div className="text-2xl font-black font-mono-tabular text-amber-200">
                      +{localResult?.estelasEarned ?? 0}
                    </div>
                    <div className="text-[11px] font-mono-tabular text-amber-100/75">
                      {localResult?.persistedToAccount
                        ? `Saldo total: ${currentEstelas} Estelas`
                        : 'Inicia sesión para guardar saldo'}
                    </div>
                  </div>

                  <div
                    className="rounded-xl border border-cyan-400/50 bg-cyan-950/30 p-3.5 space-y-1"
                    data-testid="pvp-reward-vp"
                  >
                    <div className="flex items-center gap-1.5 text-[11px] font-mono-tabular uppercase text-cyan-300 font-bold">
                      <Trophy className="w-3.5 h-3.5" />
                      <span>Puntos de victoria</span>
                    </div>
                    <div className="text-2xl font-black font-mono-tabular text-cyan-100">
                      +{localResult?.victoryPointsEarned ?? 0}
                    </div>
                    <div className="text-[11px] font-mono-tabular text-cyan-100/75">
                      {localResult?.persistedToAccount
                        ? `Total acumulado: ${currentVictoryPoints} PV`
                        : 'Inicia sesión para acumular PV'}
                    </div>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                <SciFiButton
                  size="md"
                  tone="mint"
                  onClick={onFindAnotherMatch}
                  data-testid="pvp-play-again-btn"
                >
                  {isCpuTraining ? (
                    <>
                      <RefreshCw className="w-4 h-4" />
                      <span>Practicar de nuevo ({cpuProfile.shortLabel})</span>
                    </>
                  ) : (
                    <>
                      <Swords className="w-4 h-4" />
                      <span>Buscar otro duelo</span>
                    </>
                  )}
                </SciFiButton>
                {isCpuTraining && onSwitchCpuDifficulty && (
                  <SciFiButton
                    size="md"
                    tone="amber"
                    onClick={() => onSwitchCpuDifficulty(alternateDifficulty)}
                    data-testid="pvp-switch-difficulty-btn"
                  >
                    <Cpu className="w-4 h-4" />
                    <span>Probar {alternateProfile.shortLabel}</span>
                  </SciFiButton>
                )}
                <SciFiButton
                  size="md"
                  tone="rose"
                  onClick={onLeaveToMainMenu}
                  data-testid="pvp-return-menu-btn"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Volver al Menú</span>
                </SciFiButton>
              </div>
            </SciFiPanel>
          )}
        </div>

        {/* ===================== BARRA INFERIOR DE COMBATE UNIFICADA (PC / SIN CONTROLES TÁCTILES) ===================== */}
        {pvpSession.phase === 'IN_GAME' && localPlayer && !isTouchControlsVisible && (
          <footer
            className={`pointer-events-none flex flex-wrap items-end justify-between gap-2.5 ${
              isCompactViewport ? 'px-2 pb-2' : 'px-3 sm:px-4 pb-3'
            }`}
          >
            {/* Izquierda: Vista previa real del tanque + Integridad y Escudo */}
            <SciFiPanel
              variant="hud"
              className="flex items-center gap-3 px-3 py-2.5 w-full sm:w-[290px] max-w-[300px]"
            >
              <div className="rounded-lg border border-teal-500/35 bg-[#030d14]/90 p-1 shrink-0">
                <TankPreviewSvg evolution={localTankEvolution} size={46} />
              </div>
              <div className="flex-1 min-w-0 space-y-1.5">
                <div className="flex items-center justify-between gap-1 text-[10px] font-mono-tabular text-teal-300/95">
                  <span className="font-bold uppercase truncate">
                    {localTankSpec.name}
                  </span>
                  <span className="text-amber-300 font-bold shrink-0">
                    {localPlayer.credits} CR
                  </span>
                </div>

                <div className="space-y-0.5">
                  <div className="flex items-center justify-between text-[10px] font-mono-tabular">
                    <span className="text-emerald-300 font-bold">CASCO</span>
                    <span className="text-teal-100 font-bold">
                      {localPlayer.hp} / {localPlayer.maxHp}
                    </span>
                  </div>
                  <SciFiBar
                    percent={
                      (localPlayer.hp / Math.max(1, localPlayer.maxHp)) * 100
                    }
                    heightClass="h-2"
                    segmented
                    useMintSpriteFill
                  />
                </div>

                <div className="space-y-0.5">
                  <div className="flex items-center justify-between text-[10px] font-mono-tabular">
                    <span className="text-sky-300 font-bold">ESCUDO</span>
                    <span className="text-sky-100 font-bold">
                      {localPlayer.shield} / {localPlayer.maxShield}
                      {localPlayer.abilityShieldHp > 0 && (
                        <span className="text-emerald-300 ml-1">
                          (+{localPlayer.abilityShieldHp})
                        </span>
                      )}
                    </span>
                  </div>
                  <SciFiBar
                    percent={
                      (localPlayer.shield /
                        Math.max(1, localPlayer.maxShield)) *
                      100
                    }
                    heightClass="h-1.5"
                    segmented
                    fillClassName="bg-sky-400"
                  />
                </div>
              </div>
            </SciFiPanel>

            {/* Centro: Selector rápido de los 4 tipos de munición (Rueda del ratón / [1-4]) */}
            <SciFiPanel
              variant="hud"
              className="pointer-events-auto flex items-center gap-1.5 p-1.5"
              data-testid="pvp-ammo-selector"
            >
              {PVP_AMMO_ORDER.map((ammoId) => {
                const cfg = PVP_AMMO_CONFIGS[ammoId];
                const isSelected = localPlayer.selectedAmmo === ammoId;
                const reserve =
                  ammoId === 'NORMAL'
                    ? null
                    : localPlayer.ammoReserves[ammoId];
                const unavailable = reserve !== null && reserve <= 0;

                return (
                  <button
                    key={ammoId}
                    type="button"
                    disabled={unavailable}
                    onClick={() => onSelectAmmo?.(ammoId)}
                    data-testid={`pvp-ammo-btn-${ammoId.toLowerCase()}`}
                    className={`px-2.5 py-1.5 rounded-lg border text-left font-mono-tabular transition-all cursor-pointer min-w-[66px] ${
                      isSelected
                        ? 'border-cyan-300 bg-cyan-900/65 text-white shadow-[0_0_12px_rgba(34,211,238,0.3)]'
                        : unavailable
                          ? 'border-slate-700/60 bg-slate-950/60 text-slate-500 cursor-not-allowed'
                          : 'border-teal-500/30 bg-[#051a22]/90 text-teal-100 hover:border-cyan-400/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 text-[10px] font-bold">
                      <span className="text-teal-300">[{cfg.hotkey}]</span>
                      <span>{reserve === null ? '∞' : reserve}</span>
                    </div>
                    <div className="text-[11px] font-extrabold truncate">
                      {cfg.shortLabel}
                    </div>
                  </button>
                );
              })}
              <span
                className="hidden sm:inline-flex flex-col items-center justify-center px-1.5 text-[9px] font-mono-tabular uppercase tracking-wider text-teal-300/75 leading-tight"
                title="Usa la rueda del ratón para cambiar de munición"
              >
                <span>RUEDA</span>
                <span className="text-cyan-300/80">BALAS</span>
              </span>
            </SciFiPanel>

            {/* Derecha: Habilidad Especial [ESPACIO], Dash [SHIFT] y Láser/Parry [Clic Der / E] */}
            <SciFiPanel
              variant="hud"
              className="hidden md:flex items-center gap-2.5 px-3 py-2 text-[11px] font-mono-tabular text-teal-200/85"
            >
              {/* Habilidad de Tanque [ESPACIO] */}
              <div
                className="flex items-center gap-2"
                data-testid="pvp-ability-status"
              >
                <SkillArtIcon
                  abilityKind={localPlayer.abilityKind}
                  size={28}
                  active={localPlayer.abilityActiveRemainingMs > 0}
                  dimmed={
                    localPlayer.abilityActiveRemainingMs <= 0 &&
                    localPlayer.abilityCooldownRemainingMs > 0
                  }
                />
                <div className="leading-tight">
                  <div className="text-[9px] uppercase text-teal-300/85 font-bold">
                    ESPACIO · {localAbilitySpec.shortLabel}
                  </div>
                  <div
                    className={`text-[11px] font-extrabold ${
                      localPlayer.abilityActiveRemainingMs > 0
                        ? 'text-cyan-200 animate-pulse'
                        : localPlayer.abilityCooldownRemainingMs <= 0
                          ? 'text-emerald-300'
                          : 'text-amber-300'
                    }`}
                  >
                    {localPlayer.abilityActiveRemainingMs > 0
                      ? `ACTIVA ${(localPlayer.abilityActiveRemainingMs / 1000).toFixed(1)}s`
                      : localPlayer.abilityCooldownRemainingMs <= 0
                        ? 'LISTA'
                        : `${(localPlayer.abilityCooldownRemainingMs / 1000).toFixed(1)}s`}
                  </div>
                </div>
              </div>

              <span className="text-teal-700">|</span>

              {/* Dash [SHIFT] */}
              <span
                className={`inline-flex items-center gap-1 font-bold ${
                  localPlayer.dashCooldownRemainingMs <= 0
                    ? 'text-emerald-300'
                    : 'text-amber-300'
                }`}
                data-testid="pvp-dash-status"
              >
                <Zap className="w-3.5 h-3.5" />
                {localPlayer.dashCooldownRemainingMs <= 0
                  ? 'SHIFT · DASH'
                  : `Dash ${(localPlayer.dashCooldownRemainingMs / 1000).toFixed(1)}s`}
              </span>

              <span className="text-teal-700">|</span>

              {/* Láser + Parry [Clic Der / E] */}
              <span
                className={`inline-flex items-center gap-1 font-bold ${
                  localPlayer.laserCooldownRemainingMs <= 0
                    ? 'text-cyan-300'
                    : 'text-amber-300'
                }`}
                data-testid="pvp-laser-status"
              >
                <Shield className="w-3.5 h-3.5" />
                {localPlayer.laserCooldownRemainingMs <= 0
                  ? 'CLIC DER / E · LÁSER'
                  : `Láser ${(localPlayer.laserCooldownRemainingMs / 1000).toFixed(1)}s`}
              </span>
            </SciFiPanel>
          </footer>
        )}
      </div>
    );
  }
);

PvpMatchOverlay.displayName = 'PvpMatchOverlay';
