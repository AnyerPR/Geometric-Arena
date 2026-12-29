import React, { useMemo } from 'react';
import {
  Award,
  Bot,
  Coins,
  Crown,
  Flame,
  Lock,
  LogOut,
  Pause,
  Play,
  RotateCcw,
  Settings,
  Shield,
  ShieldOff,
  Sliders,
  Sparkles,
  Swords,
  Trophy,
  Volume2,
  VolumeX,
  Wind,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  GLADIATOR_COLOR_BY_ID,
  MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL,
  MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL,
  MEDIEVAL_WEAPONS_CATALOG,
  getBowChargeRatio,
  getBowChargeTierFromMs,
  getMedievalWeaponSpec,
  type MedievalWeaponId,
} from '../../shared/config/MedievalArenaConfig';
import type { MedievalPrepUpdateMessage } from '../../shared/lobby/PrepLobbyLoadouts';
import {
  adjustPvpCameraZoom,
  getPvpCameraZoom,
} from '../game/systems/PvpCameraSettings';
import { resolvePublicAssetUrl } from '../game/config/UiAssetsConfig';
import type { MedievalSessionSnapshot } from '../network/MedievalPvpClientService';
import { MedievalPrepLobbyOverlay } from './MedievalPrepLobbyOverlay';

export interface MedievalMatchOverlayProps {
  snapshot: MedievalSessionSnapshot;
  isTouchDevice: boolean;
  isShortLandscape: boolean;
  isAudioMuted: boolean;
  isTrainingPaused?: boolean;
  freePracticeDummyBehavior?: 'PASSIVE' | 'GUARD' | 'LIGHT_SPAR';
  onToggleAudioMuted: () => void;
  onOpenHudEditor: () => void;
  onOpenSettings?: () => void;
  onPlayAgain: () => void;
  onOpenGladiatorProfile: () => void;
  onOpenMedievalShop?: () => void;
  onUpdatePrepLoadout?: (patch: MedievalPrepUpdateMessage) => void;
  onSetPrepReady?: (ready: boolean) => void;
  onLeaveMatch: () => void;
  // Acciones exclusivas de Entrenamiento Medieval
  onOpenTrainingSetup?: () => void;
  onToggleTrainingPause?: () => void;
  onSwitchTrainingWeapon?: (weaponId: MedievalWeaponId) => void;
  onChangeDummyBehavior?: (behavior: 'PASSIVE' | 'GUARD' | 'LIGHT_SPAR') => void;
  onFinishFreePractice?: () => void;
  combatNotice?: {
    readonly text: string;
    readonly tone: 'LOCKED' | 'COOLDOWN' | 'STAMINA';
  } | null;
}

function formatTimer(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

export const MedievalMatchOverlay: React.FC<MedievalMatchOverlayProps> = ({
  snapshot,
  isTouchDevice,
  isShortLandscape,
  isAudioMuted,
  isTrainingPaused = false,
  freePracticeDummyBehavior = 'GUARD',
  onToggleAudioMuted,
  onOpenHudEditor,
  onOpenSettings,
  onPlayAgain,
  onOpenGladiatorProfile,
  onOpenMedievalShop,
  onUpdatePrepLoadout,
  onSetPrepReady,
  onLeaveMatch,
  onOpenTrainingSetup,
  onToggleTrainingPause,
  onSwitchTrainingWeapon,
  onChangeDummyBehavior,
  onFinishFreePractice,
  combatNotice = null,
}) => {
  const isTraining = Boolean(snapshot.isTraining);
  const isFreePractice =
    isTraining && snapshot.trainingSubMode === 'FREE_PRACTICE';
  const isCpuVsCpu = isTraining && snapshot.trainingSubMode === 'CPU_VS_CPU';

  const localGladiator = useMemo(
    () =>
      snapshot.gladiators.find(
        (g) => g.sessionId === snapshot.localSessionId
      ) ?? null,
    [snapshot.gladiators, snapshot.localSessionId]
  );

  const opponentGladiator = useMemo(
    () =>
      snapshot.gladiators.find(
        (g) => g.sessionId !== snapshot.localSessionId
      ) ?? null,
    [snapshot.gladiators, snapshot.localSessionId]
  );

  const playerLeft = snapshot.gladiators[0] ?? null;
  const playerRight = snapshot.gladiators[1] ?? null;

  const localWeapon = localGladiator
    ? getMedievalWeaponSpec(localGladiator.weaponId)
    : null;

  const localResult = useMemo(() => {
    if (!snapshot.matchResult) return null;
    if (snapshot.localSessionId) {
      return (
        snapshot.matchResult.players.find(
          (p) => p.sessionId === snapshot.localSessionId
        ) ?? null
      );
    }
    return snapshot.matchResult.players[0] ?? null;
  }, [snapshot.matchResult, snapshot.localSessionId]);

  const hpPct = localGladiator
    ? Math.max(
        0,
        Math.min(
          100,
          (localGladiator.hp / Math.max(1, localGladiator.maxHp)) * 100
        )
      )
    : 100;
  const guardPct = localGladiator
    ? Math.max(
        0,
        Math.min(
          100,
          (localGladiator.guardStamina /
            Math.max(1, localGladiator.maxGuardStamina)) *
            100
        )
      )
    : 100;

  const specialCdSec = localGladiator
    ? localGladiator.specialCooldownRemainingMs / 1000
    : 0;
  const dodgeCdSec = localGladiator
    ? localGladiator.dodgeCooldownRemainingMs / 1000
    : 0;
  const isBowEquipped = localWeapon?.attackStyle === 'RANGED';
  const bowCharging = Boolean(isBowEquipped && localGladiator?.bowCharging);
  const bowChargeMs = bowCharging ? (localGladiator?.bowChargeMs ?? 0) : 0;
  const bowChargePct = Math.round(getBowChargeRatio(bowChargeMs) * 100);
  const bowChargeTier = bowCharging
    ? getBowChargeTierFromMs(bowChargeMs)
    : 'QUICK';
  const bowReloadMs = isBowEquipped
    ? (localGladiator?.attackCooldownRemainingMs ?? 0)
    : 0;

  // Fase dedicada de Armería de Preparación 15s (aislada del HUD de combate activo)
  if (
    !isTraining &&
    (snapshot.connectionState === 'CONNECTED' ||
      snapshot.connectionState === 'RECONNECTING') &&
    snapshot.phase === 'PREPARING'
  ) {
    return (
      <MedievalPrepLobbyOverlay
        prepLobby={snapshot.prepLobby ?? null}
        prepRemainingMs={snapshot.prepRemainingMs ?? 0}
        localSessionId={snapshot.localSessionId}
        onUpdateLoadout={(patch) => onUpdatePrepLoadout?.(patch)}
        onSetReady={(ready) => onSetPrepReady?.(ready)}
        onLeave={onLeaveMatch}
      />
    );
  }

  return (
    <div
      className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between select-none"
      style={{
        paddingTop: 'max(0.45rem, env(safe-area-inset-top))',
        paddingLeft: 'max(0.45rem, env(safe-area-inset-left))',
        paddingRight: 'max(0.45rem, env(safe-area-inset-right))',
        paddingBottom: 'max(0.45rem, env(safe-area-inset-bottom))',
      }}
    >
      {/* BARRA SUPERIOR: MARCADOR DEL COLISEO + BOTONES DE CONTROL */}
      <div className="flex flex-col gap-1.5 w-full">
        <div className="flex items-start justify-between gap-2 w-full">
          {/* Marcador Central / Izquierdo adaptable */}
          <div className="pointer-events-auto flex items-center gap-2 sm:gap-3 rounded-xl border border-amber-500/45 bg-[#1c130b]/92 px-2.5 sm:px-4 py-1.5 sm:py-2 shadow-[0_8px_28px_rgba(0,0,0,0.55)] backdrop-blur-md max-w-[calc(100vw-118px)] sm:max-w-none overflow-hidden">
            {/* Gladiador 1 */}
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0 border border-amber-200/70"
                style={{
                  backgroundColor: playerLeft
                    ? GLADIATOR_COLOR_BY_ID[playerLeft.colorId].hex
                    : '#ef4444',
                }}
              />
              <div className="min-w-0">
                <div className="text-[11px] sm:text-xs font-bold text-amber-100 truncate max-w-[78px] sm:max-w-[138px]">
                  {playerLeft ? playerLeft.name : 'Esperando...'}
                </div>
                {playerLeft && !isShortLandscape && (
                  <div className="text-[9px] text-amber-300/75 truncate max-w-[130px]">
                    {getMedievalWeaponSpec(playerLeft.weaponId).name} · Arma Nv.
                    {playerLeft.weaponLevel}
                  </div>
                )}
              </div>
              <div className="text-base sm:text-xl font-black font-mono-tabular text-amber-300 pl-1">
                {playerLeft?.kills ?? 0}
              </div>
            </div>

            {/* Reloj, ronda y objetivo */}
            <div className="flex flex-col items-center px-2 sm:px-3 border-x border-amber-500/25 shrink-0">
              <div className="text-[9px] uppercase tracking-widest text-amber-400/85 font-bold leading-none">
                {isFreePractice
                  ? 'Práctica Libre'
                  : isCpuVsCpu
                    ? `CPU vs CPU · R${snapshot.roundNumber}`
                    : isTraining
                      ? `Entrenamiento · R${snapshot.roundNumber}`
                      : `Ronda ${snapshot.roundNumber} · ${snapshot.targetKills} pts`}
              </div>
              <div className="text-sm sm:text-lg font-black font-mono-tabular text-white leading-tight">
                {isFreePractice ? 'LIBRE' : formatTimer(snapshot.remainingTimeMs)}
              </div>
              {!isTraining && snapshot.pingMs > 0 && !isShortLandscape && (
                <div className="text-[9px] font-mono-tabular text-stone-400 leading-none">
                  {snapshot.pingMs} ms
                </div>
              )}
              {isTraining && !isShortLandscape && (
                <div className="text-[9px] font-mono-tabular text-cyan-300/90 leading-none">
                  Sin recompensas
                </div>
              )}
            </div>

            {/* Gladiador 2 */}
            <div className="flex items-center gap-1.5 min-w-0">
              <div className="text-base sm:text-xl font-black font-mono-tabular text-rose-300 pr-1">
                {playerRight?.kills ?? 0}
              </div>
              <div className="min-w-0 text-right">
                <div className="text-[11px] sm:text-xs font-bold text-amber-100 truncate max-w-[78px] sm:max-w-[138px]">
                  {playerRight ? playerRight.name : 'Buscando rival...'}
                </div>
                {playerRight && !isShortLandscape && (
                  <div className="text-[9px] text-amber-300/75 truncate max-w-[130px]">
                    {getMedievalWeaponSpec(playerRight.weaponId).name} · Arma Nv.
                    {playerRight.weaponLevel}
                  </div>
                )}
              </div>
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0 border border-amber-200/70"
                style={{
                  backgroundColor: playerRight
                    ? GLADIATOR_COLOR_BY_ID[playerRight.colorId].hex
                    : '#a855f7',
                }}
              />
            </div>
          </div>

          {/* Botones de utilidad derecha */}
          <div className="pointer-events-auto flex items-center gap-1.5 shrink-0">
            {!isTouchDevice && (
              <div className="hidden sm:flex items-center gap-1 rounded-lg border border-amber-500/35 bg-[#1c130b]/88 px-1.5 py-1">
                <button
                  type="button"
                  onClick={() => adjustPvpCameraZoom(-0.08)}
                  title="Alejar cámara"
                  className="p-1 text-amber-200/80 hover:text-amber-100 cursor-pointer"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <span className="text-[10px] font-mono-tabular text-amber-200/70 px-0.5">
                  {Math.round(getPvpCameraZoom() * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => adjustPvpCameraZoom(0.08)}
                  title="Acercar cámara"
                  className="p-1 text-amber-200/80 hover:text-amber-100 cursor-pointer"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {isTouchDevice && !isCpuVsCpu && onOpenSettings && (
              <button
                type="button"
                onClick={onOpenSettings}
                title="Ajustes (Apuntado Automático / Manual)"
                data-testid="medieval-open-settings-btn"
                className="w-9 h-9 rounded-lg border border-amber-500/45 bg-[#1c130b]/90 text-amber-200 flex items-center justify-center active:scale-95 cursor-pointer"
              >
                <Settings className="w-4 h-4" />
              </button>
            )}

            {isTouchDevice && !isCpuVsCpu && (
              <button
                type="button"
                onClick={onOpenHudEditor}
                title="Editar posición del HUD táctil"
                className="w-9 h-9 rounded-lg border border-amber-500/45 bg-[#1c130b]/90 text-amber-200 flex items-center justify-center active:scale-95"
              >
                <Sliders className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              onClick={onToggleAudioMuted}
              title={isAudioMuted ? 'Activar sonido' : 'Silenciar'}
              className="w-9 h-9 rounded-lg border border-amber-500/45 bg-[#1c130b]/90 text-amber-200 flex items-center justify-center active:scale-95 cursor-pointer"
            >
              {isAudioMuted ? (
                <VolumeX className="w-4 h-4 text-rose-400" />
              ) : (
                <Volume2 className="w-4 h-4" />
              )}
            </button>

            <button
              type="button"
              onClick={onLeaveMatch}
              title="Salir de Arena Medieval"
              data-testid="medieval-leave-match-btn"
              className="h-9 px-2.5 rounded-lg border border-rose-500/50 bg-rose-950/85 hover:bg-rose-900/90 text-rose-100 text-xs font-bold flex items-center gap-1 active:scale-95 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Salir</span>
            </button>
          </div>
        </div>

        {/* BARRA DE HERRAMIENTAS EN VIVO PARA ENTRENAMIENTO LIBRE */}
        {isFreePractice && snapshot.phase !== 'FINISHED' && (
          <div
            className="pointer-events-auto flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-500/45 bg-[#0c161b]/92 px-2.5 py-1.5 shadow-lg backdrop-blur-md"
            data-testid="medieval-free-practice-toolbar"
          >
            <div className="flex items-center gap-1 overflow-x-auto max-w-full py-0.5">
              <span className="text-[10px] font-mono-tabular uppercase font-bold text-cyan-300 pr-1 shrink-0">
                Arma:
              </span>
              {MEDIEVAL_WEAPONS_CATALOG.map((w) => {
                const active = localGladiator?.weaponId === w.id;
                return (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => onSwitchTrainingWeapon?.(w.id)}
                    data-testid={`training-live-weapon-${w.id}`}
                    className={`flex items-center gap-1 px-2 py-1 rounded-lg border text-[10px] font-bold transition-all shrink-0 cursor-pointer ${
                      active
                        ? 'border-amber-400 bg-amber-950/80 text-amber-100'
                        : 'border-stone-700/80 bg-black/45 text-stone-300 hover:border-cyan-400/50'
                    }`}
                  >
                    <img
                      src={resolvePublicAssetUrl(w.assetPath)}
                      alt={w.name}
                      className="w-4 h-4 object-contain"
                    />
                    <span className="hidden md:inline">{w.name}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <span className="text-[10px] font-mono-tabular text-stone-400 hidden sm:inline">
                Maniquí:
              </span>
              {(
                [
                  ['PASSIVE', 'Pasivo'],
                  ['GUARD', 'Escudo'],
                  ['LIGHT_SPAR', 'Sparring'],
                ] as const
              ).map(([modeId, label]) => (
                <button
                  key={modeId}
                  type="button"
                  onClick={() => onChangeDummyBehavior?.(modeId)}
                  data-testid={`training-dummy-mode-${modeId}`}
                  className={`px-2 py-1 rounded-md border text-[10px] font-bold cursor-pointer ${
                    freePracticeDummyBehavior === modeId
                      ? 'border-cyan-400 bg-cyan-950/80 text-cyan-100'
                      : 'border-stone-700 bg-stone-900/80 text-stone-400 hover:text-stone-200'
                  }`}
                >
                  {label}
                </button>
              ))}
              <button
                type="button"
                onClick={onFinishFreePractice}
                data-testid="training-finish-summary-btn"
                className="px-2.5 py-1 rounded-md border border-amber-400/60 bg-amber-950/75 hover:bg-amber-900/80 text-amber-100 text-[10px] font-bold cursor-pointer"
              >
                Resumen
              </button>
            </div>
          </div>
        )}

        {/* BARRA DE ESPECTADOR PARA CPU CONTRA CPU */}
        {isCpuVsCpu && snapshot.phase !== 'FINISHED' && (
          <div
            className="pointer-events-auto flex flex-wrap items-center justify-between gap-2 rounded-xl border border-violet-400/45 bg-[#150e1c]/92 px-3 py-1.5 shadow-lg backdrop-blur-md"
            data-testid="medieval-spectator-toolbar"
          >
            <div className="flex items-center gap-2 text-xs text-violet-100 font-bold">
              <Bot className="w-4 h-4 text-violet-300" />
              <span>Modo Espectador · Combate Autónomo CPU vs CPU</span>
              {isTrainingPaused && (
                <span className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/50 text-amber-200 text-[10px] font-mono-tabular uppercase">
                  Pausado
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onToggleTrainingPause}
                data-testid="training-spectator-pause-btn"
                className="px-2.5 py-1 rounded-lg border border-violet-400/60 bg-violet-950/75 hover:bg-violet-900/80 text-violet-100 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
              >
                {isTrainingPaused ? (
                  <>
                    <Play className="w-3.5 h-3.5" /> Reanudar
                  </>
                ) : (
                  <>
                    <Pause className="w-3.5 h-3.5" /> Pausar
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={onPlayAgain}
                data-testid="training-spectator-restart-btn"
                className="px-2.5 py-1 rounded-lg border border-amber-400/55 bg-amber-950/70 hover:bg-amber-900/80 text-amber-100 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Reiniciar
              </button>
              {onOpenTrainingSetup && (
                <button
                  type="button"
                  onClick={onOpenTrainingSetup}
                  className="px-2.5 py-1 rounded-lg border border-stone-600 bg-stone-900/85 hover:bg-stone-800 text-stone-200 text-[11px] font-bold cursor-pointer"
                >
                  Configurar
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ESTADO INTERMEDIO: CONECTANDO / BUSCANDO RIVAL / CUENTA REGRESIVA / CELEBRACIÓN DE RONDA / RESULTADO */}
      <div className="flex-1 flex items-center justify-center pointer-events-none px-3">
        {!isTraining && snapshot.connectionState === 'CONNECTING' && (
          <div className="pointer-events-auto rounded-2xl border border-amber-500/50 bg-[#1a120a]/95 px-6 py-5 text-center shadow-2xl max-w-sm w-full">
            <Swords className="w-9 h-9 text-amber-400 mx-auto mb-2 animate-pulse" />
            <h3 className="text-lg font-extrabold text-amber-100">
              Abriendo puertas del Coliseo...
            </h3>
            <p className="text-xs text-stone-300 mt-1">
              Conectando a la sala competitiva de Arena Medieval.
            </p>
          </div>
        )}

        {!isTraining && snapshot.connectionState === 'RECONNECTING' && (
          <div className="rounded-xl border border-amber-400/60 bg-[#1c130a]/95 px-5 py-3 text-center shadow-xl">
            <div className="text-sm font-bold text-amber-300">
              Reconectando con el Coliseo...
            </div>
          </div>
        )}

        {!isTraining && snapshot.connectionState === 'ERROR' && (
          <div className="pointer-events-auto rounded-2xl border border-rose-500/60 bg-[#1c100d]/96 px-6 py-5 text-center shadow-2xl max-w-sm w-full">
            <h3 className="text-base font-extrabold text-rose-200 mb-2">
              Conexión interrumpida
            </h3>
            <p className="text-xs text-stone-300 mb-4">
              {snapshot.errorMessage || 'No se pudo conectar a Arena Medieval.'}
            </p>
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={onPlayAgain}
                className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-stone-950 font-bold text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Reintentar
              </button>
              <button
                type="button"
                onClick={onLeaveMatch}
                className="px-4 py-2 rounded-lg border border-stone-600 bg-stone-900 text-stone-200 font-bold text-xs cursor-pointer"
              >
                Volver al menú
              </button>
            </div>
          </div>
        )}

        {!isTraining &&
          snapshot.connectionState === 'CONNECTED' &&
          snapshot.phase === 'MATCHMAKING' && (
            <div className="pointer-events-auto rounded-2xl border border-amber-500/50 bg-[#1a120a]/92 px-6 py-5 text-center shadow-2xl max-w-md w-full backdrop-blur-md">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-950/80 border border-amber-500/40 text-amber-300 text-[11px] font-bold uppercase tracking-wider mb-3">
                <Swords className="w-3.5 h-3.5" /> Arena Medieval · 1 vs 1
              </div>
              <h3 className="text-lg font-black text-amber-100">
                Esperando Gladiador Rival...
              </h3>
              <p className="text-xs text-stone-300 mt-1.5">
                Tu gladiador entra con su nivel, atributos y maestría de arma autoritativos del servidor. Al encontrar rival se abrirá la Armería de preparación de 15 s antes del duelo.
              </p>
              {snapshot.prepLobby?.status === 'CANCELLED_OPPONENT_LEFT' &&
                snapshot.prepLobby.notice && (
                  <div
                    className="mt-3 rounded-lg border border-amber-400/55 bg-amber-950/50 px-3 py-2 text-xs text-amber-100 text-left"
                    data-testid="medieval-prep-cancelled-notice"
                  >
                    {snapshot.prepLobby.notice}
                  </div>
                )}
              {localGladiator && localWeapon && (
                <div className="mt-3 rounded-xl border border-amber-500/30 bg-black/35 px-3 py-2 flex items-center justify-between text-left">
                  <div>
                    <div className="text-xs font-bold text-amber-200">
                      {localGladiator.name} · Gladiador Nv.{localGladiator.level}
                    </div>
                    <div className="text-[11px] text-stone-400">
                      {localWeapon.name} · Maestría Nv.{localGladiator.weaponLevel}/25
                    </div>
                  </div>
                  <img
                    src={resolvePublicAssetUrl(localWeapon.assetPath)}
                    alt={localWeapon.name}
                    className="w-9 h-9 object-contain"
                  />
                </div>
              )}
              <button
                type="button"
                onClick={onLeaveMatch}
                className="mt-4 px-4 py-2 rounded-lg border border-stone-600 bg-stone-900/90 hover:bg-stone-800 text-stone-200 text-xs font-bold cursor-pointer"
              >
                Cancelar búsqueda
              </button>
            </div>
          )}

        {snapshot.connectionState === 'CONNECTED' &&
          snapshot.phase === 'COUNTDOWN' && (
            <div className="rounded-2xl border-2 border-amber-400/75 bg-[#1b1108]/92 px-8 py-5 text-center shadow-[0_0_40px_rgba(245,158,11,0.3)]">
              <div className="text-xs uppercase tracking-[0.25em] text-amber-300 font-bold">
                Ronda {snapshot.roundNumber} · ¡Preparen sus armas!
              </div>
              <div className="text-5xl sm:text-6xl font-black font-mono-tabular text-amber-100 mt-1">
                {Math.max(1, Math.ceil(snapshot.countdownRemainingMs / 1000))}
              </div>
              {opponentGladiator && !isCpuVsCpu && (
                <div className="text-xs text-stone-300 mt-2">
                  Rival:{' '}
                  <strong className="text-rose-300">
                    {opponentGladiator.name}
                  </strong>{' '}
                  ({getMedievalWeaponSpec(opponentGladiator.weaponId).name} Nv.
                  {opponentGladiator.weaponLevel})
                </div>
              )}
            </div>
          )}

        {/* BANNER DE CELEBRACIÓN ENTRE RONDAS */}
        {snapshot.connectionState === 'CONNECTED' &&
          snapshot.phase === 'ROUND_CELEBRATION' && (
            <div
              className="rounded-2xl border-2 border-amber-400/85 bg-[#1d1208]/94 px-7 py-5 text-center shadow-[0_0_50px_rgba(251,191,36,0.38)] backdrop-blur-md animate-pulse"
              data-testid="medieval-round-celebration-banner"
            >
              <Trophy className="w-9 h-9 text-amber-300 mx-auto mb-1.5" />
              <div className="text-[11px] uppercase tracking-[0.22em] text-amber-300 font-extrabold">
                ¡Ronda {snapshot.roundNumber} decidida!
              </div>
              <h3 className="text-xl sm:text-2xl font-black text-amber-50 mt-1">
                {snapshot.roundWinnerName || 'Gladiador'} gana la ronda
              </h3>
              <div className="mt-2 inline-flex items-center gap-3 rounded-lg bg-black/45 border border-amber-500/40 px-4 py-1 text-sm font-mono-tabular font-black text-amber-200">
                <span>
                  {playerLeft?.name}: {playerLeft?.kills ?? 0}
                </span>
                <span className="text-amber-500">·</span>
                <span>
                  {playerRight?.name}: {playerRight?.kills ?? 0}
                </span>
              </div>
              <div className="text-[11px] text-stone-300 mt-2">
                Preparando siguiente ronda...
              </div>
            </div>
          )}

        {/* MODAL DE RESULTADO FINAL (ONLINE O ENTRENAMIENTO) */}
        {snapshot.phase === 'FINISHED' && (
          <div
            className="pointer-events-auto rounded-2xl border-2 border-amber-500/60 bg-[#19110a]/96 p-4 sm:p-6 shadow-[0_18px_60px_rgba(0,0,0,0.75)] max-w-lg w-full max-h-[86dvh] overflow-y-auto touch-scroll-y"
            data-testid="medieval-match-result-modal"
          >
            <div className="text-center mb-4">
              <Crown
                className={`w-10 h-10 mx-auto mb-1.5 ${
                  isCpuVsCpu
                    ? 'text-violet-300'
                    : localResult?.outcome === 'WIN'
                      ? 'text-amber-400'
                      : localResult?.outcome === 'DRAW'
                        ? 'text-sky-300'
                        : 'text-rose-400'
                }`}
              />
              <h2 className="text-xl sm:text-3xl font-black tracking-wide text-amber-100">
                {isFreePractice
                  ? 'RESUMEN DE PRÁCTICA LIBRE'
                  : isCpuVsCpu
                    ? 'FIN DEL DUELO CPU VS CPU'
                    : localResult?.outcome === 'WIN'
                      ? '¡VICTORIA EN EL COLISEO!'
                      : localResult?.outcome === 'DRAW'
                        ? 'EMPATE DE GLADIADORES'
                        : 'DERROTA EN LA ARENA'}
              </h2>
              <p className="text-xs text-stone-400 mt-1">
                {snapshot.matchResult && (
                  <>
                    Duración: {formatTimer(snapshot.matchResult.durationMs)} ·{' '}
                  </>
                )}
                {isFreePractice
                  ? 'Sesión local de práctica libre finalizada.'
                  : snapshot.matchResult?.reason === 'TARGET_KILLS_REACHED'
                    ? `Se alcanzó el objetivo de ${snapshot.targetKills} rondas ganadas.`
                    : snapshot.matchResult?.reason === 'OPPONENT_LEFT'
                      ? 'El combate terminó por retirada del oponente.'
                      : 'Se agotó el tiempo reglamentario del coliseo.'}
              </p>
            </div>

            {/* Tabla de participantes con hits / bloqueos / combos */}
            {snapshot.matchResult && (
              <div className="space-y-2 mb-4">
                {snapshot.matchResult.players.map((p) => {
                  const isMe =
                    Boolean(snapshot.localSessionId) &&
                    p.sessionId === snapshot.localSessionId;
                  const wep = getMedievalWeaponSpec(p.weaponId);
                  return (
                    <div
                      key={p.sessionId}
                      className={`rounded-xl border px-3 py-2.5 flex items-center justify-between gap-2 ${
                        isMe
                          ? 'border-amber-400/60 bg-amber-950/35'
                          : 'border-stone-700/70 bg-stone-950/60'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-3 h-3 rounded-full shrink-0"
                          style={{
                            backgroundColor:
                              GLADIATOR_COLOR_BY_ID[p.colorId].hex,
                          }}
                        />
                        <div className="min-w-0">
                          <div className="text-xs sm:text-sm font-bold text-amber-100 truncate">
                            {p.gladiatorName} {isMe ? '(Tú)' : ''}
                          </div>
                          <div className="text-[10px] text-stone-400">
                            {wep.name} (Nv.{p.weaponLevel}) · Golpes:{' '}
                            {p.hitsLanded} · Bloqueos: {p.blocksLanded} ·
                            Combos: {p.combosCompleted}
                          </div>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-sm font-black font-mono-tabular text-white">
                          {p.kills} / {p.deaths}
                        </div>
                        <div className="text-[10px] text-stone-400 uppercase">
                          Rondas / KO
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Aviso explícito en Entrenamiento (0 recompensas) */}
            {isTraining ? (
              <div
                className="rounded-xl border border-cyan-500/45 bg-cyan-950/30 p-3.5 mb-4 text-xs text-cyan-100 flex items-start gap-2.5"
                data-testid="medieval-training-no-rewards-notice"
              >
                <ShieldOff className="w-4 h-4 text-cyan-300 shrink-0 mt-0.5" />
                <div>
                  <div className="font-extrabold text-cyan-200 uppercase text-[11px] mb-0.5">
                    Modo Entrenamiento Local · Sin Recompensas
                  </div>
                  <p className="text-[11px] text-cyan-100/85 leading-relaxed">
                    Este modo es exclusivamente para practicar técnicas, combos y
                    armas. No concede Monedas de Oro, XP de gladiador, XP de arma
                    ni modifica tus estadísticas competitivas.
                  </p>
                </div>
              </div>
            ) : (
              /* Recompensas competitivas del jugador local */
              localResult && (
                <div className="rounded-xl border border-amber-500/40 bg-black/40 p-3.5 mb-4">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-amber-300 mb-2 flex items-center gap-1.5">
                    <Award className="w-3.5 h-3.5" /> Recompensas Oficiales del
                    Duelo
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div className="rounded-lg bg-amber-950/45 border border-yellow-500/35 p-2 text-center">
                      <div
                        className={`text-base sm:text-lg font-black font-mono-tabular inline-flex items-center justify-center gap-1 ${
                          localResult.goldCoinsEarned > 0
                            ? 'text-yellow-300'
                            : 'text-stone-400'
                        }`}
                      >
                        <Coins className="w-4 h-4 shrink-0" />
                        <span>+{localResult.goldCoinsEarned}</span>
                      </div>
                      <div className="text-[9px] uppercase tracking-wider text-yellow-200/80">
                        Monedas de Oro
                      </div>
                    </div>
                    <div className="rounded-lg bg-emerald-950/40 border border-emerald-500/30 p-2 text-center">
                      <div className="text-base sm:text-lg font-black font-mono-tabular text-emerald-300">
                        +{localResult.xpEarned} XP
                      </div>
                      <div className="text-[9px] uppercase tracking-wider text-emerald-200/80">
                        Gladiador Nv.{localResult.newLevel}
                      </div>
                    </div>
                    <div className="rounded-lg bg-sky-950/45 border border-sky-500/35 p-2 text-center">
                      <div className="text-base sm:text-lg font-black font-mono-tabular text-sky-300">
                        +{localResult.weaponXpEarned} XP
                      </div>
                      <div className="text-[9px] uppercase tracking-wider text-sky-200/80">
                        Arma Nv.{localResult.weaponLevel}
                      </div>
                    </div>
                  </div>

                  {localResult.outcome !== 'WIN' && (
                    <div className="mt-2 text-[10px] text-stone-400 text-center">
                      En Arena Medieval solo la victoria concede Monedas de Oro
                      (20 + 1 cada 3 niveles del gladiador).
                    </div>
                  )}

                  {localResult.weaponCanUpgradeNow && (
                    <div className="mt-2.5 rounded-lg bg-sky-500/20 border border-sky-400/55 px-3 py-2 text-xs text-sky-100 flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-sky-300 shrink-0" />
                      <span>
                        <strong>¡Tu arma puede subir de nivel!</strong> Abre la
                        Forja Medieval para mejorarla con Monedas de Oro cuando
                        quieras.
                      </span>
                    </div>
                  )}

                  {localResult.levelsGained > 0 && (
                    <div className="mt-2 rounded-lg bg-amber-500/20 border border-amber-400/50 px-3 py-2 text-xs text-amber-100 flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-amber-300 shrink-0" />
                      <span>
                        ¡Subiste <strong>+{localResult.levelsGained}</strong>{' '}
                        nivel! Obtuviste{' '}
                        <strong>+{localResult.levelsGained}</strong> punto(s) de
                        atributo para tu Gladiador.
                      </span>
                    </div>
                  )}

                  {!localResult.persistedToAccount && (
                    <p className="mt-2 text-[11px] text-stone-400 text-center">
                      Inicia sesión con una cuenta para guardar permanentemente
                      tu XP de gladiador, XP de arma y Monedas de Oro.
                    </p>
                  )}
                </div>
              )
            )}

            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={onPlayAgain}
                className="flex-1 min-w-[135px] py-2.5 px-4 rounded-xl bg-gradient-to-r from-amber-600 to-amber-500 hover:from-amber-500 hover:to-amber-400 text-stone-950 font-black text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 shadow-lg cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />{' '}
                {isTraining ? 'Repetir Práctica' : 'Nuevo Duelo'}
              </button>

              {isTraining && onOpenTrainingSetup && (
                <button
                  type="button"
                  onClick={onOpenTrainingSetup}
                  className="py-2.5 px-3.5 rounded-xl border border-cyan-500/55 bg-cyan-950/60 hover:bg-cyan-900/70 text-cyan-100 font-bold text-xs uppercase tracking-wider cursor-pointer"
                >
                  Cambiar Modo
                </button>
              )}

              {!isTraining && onOpenMedievalShop && (
                <button
                  type="button"
                  onClick={onOpenMedievalShop}
                  className="py-2.5 px-3.5 rounded-xl border border-sky-400/55 bg-sky-950/60 hover:bg-sky-900/70 text-sky-100 font-bold text-xs uppercase tracking-wider cursor-pointer"
                >
                  Forja de Armas
                </button>
              )}

              {!isTraining && (
                <button
                  type="button"
                  onClick={onOpenGladiatorProfile}
                  className="py-2.5 px-3.5 rounded-xl border border-amber-500/50 bg-amber-950/60 hover:bg-amber-900/70 text-amber-100 font-bold text-xs uppercase tracking-wider cursor-pointer"
                >
                  Gladiador
                </button>
              )}

              <button
                type="button"
                onClick={onLeaveMatch}
                className="py-2.5 px-3.5 rounded-xl border border-stone-600 bg-stone-900 hover:bg-stone-800 text-stone-200 font-bold text-xs uppercase tracking-wider cursor-pointer"
              >
                Menú
              </button>
            </div>
          </div>
        )}
      </div>

      {/* BARRA INFERIOR: SALUD, RESISTENCIA, COMBO Y HABILIDADES DEL ARMA */}
      {localGladiator &&
        snapshot.phase !== 'FINISHED' &&
        snapshot.phase !== 'PREPARING' &&
        snapshot.phase !== 'MATCHMAKING' &&
        !isCpuVsCpu && (
        <div
          className={`flex flex-col items-center justify-end gap-1.5 w-full ${
            isTouchDevice ? 'pb-1' : 'pb-2'
          }`}
        >
          {/* Aviso claro cuando se intenta usar un ataque bloqueado / en recarga / sin resistencia */}
          {combatNotice && (
            <div
              data-testid="medieval-combat-feedback-notice"
              className={`pointer-events-none px-3 py-1 rounded-full border text-[11px] font-bold shadow-lg backdrop-blur-md flex items-center gap-1.5 ${
                combatNotice.tone === 'LOCKED'
                  ? 'border-orange-400/75 bg-orange-950/90 text-orange-100'
                  : combatNotice.tone === 'COOLDOWN'
                    ? 'border-sky-400/75 bg-sky-950/90 text-sky-100'
                    : 'border-amber-400/75 bg-amber-950/90 text-amber-100'
              }`}
            >
              {combatNotice.tone === 'LOCKED' ? (
                <Lock className="w-3.5 h-3.5 text-orange-300" />
              ) : (
                <Sparkles className="w-3.5 h-3.5 text-sky-300" />
              )}
              <span>{combatNotice.text}</span>
            </div>
          )}

          <div className="pointer-events-auto rounded-xl border border-amber-500/45 bg-[#1b120a]/92 px-3 py-2 shadow-xl backdrop-blur-md flex flex-wrap items-center justify-center gap-2.5 sm:gap-3 max-w-[96vw]">
            {localWeapon && (
              <div className="relative w-10 h-10 rounded-lg border border-amber-500/45 bg-black/50 flex items-center justify-center shrink-0">
                <img
                  src={resolvePublicAssetUrl(localWeapon.assetPath)}
                  alt={localWeapon.name}
                  className="w-8 h-8 object-contain"
                />
                <span className="absolute -bottom-1 -right-1 px-1 rounded bg-amber-950 border border-amber-400/70 text-[8px] font-mono-tabular font-black text-amber-200">
                  Nv.{localGladiator.weaponLevel}
                </span>
              </div>
            )}

            <div className="w-36 sm:w-44 space-y-1.5">
              {/* Vida */}
              <div>
                <div className="flex justify-between text-[10px] font-bold text-amber-100">
                  <span className="flex items-center gap-1.5">
                    <span>VIDA</span>
                    {localGladiator.comboStep > 1 && (
                      <span className="px-1.5 py-0.2 rounded bg-amber-500/25 border border-amber-300/60 text-[9px] font-mono-tabular text-amber-200">
                        COMBO x{localGladiator.comboStep}
                      </span>
                    )}
                  </span>
                  <span className="font-mono-tabular">
                    {localGladiator.hp} / {localGladiator.maxHp}
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-stone-900 overflow-hidden border border-stone-700/70">
                  <div
                    className="h-full bg-gradient-to-r from-emerald-600 to-emerald-400 transition-all duration-100"
                    style={{ width: `${hpPct}%` }}
                  />
                </div>
              </div>

              {/* Resistencia / Guardia */}
              <div>
                <div className="flex justify-between text-[10px] font-bold text-amber-200/90">
                  <span className="flex items-center gap-1">
                    <Shield className="w-3 h-3 text-amber-400" />
                    {localGladiator.guardBrokenRemainingMs > 0
                      ? 'GUARDIA ROTA'
                      : localGladiator.blocking
                        ? 'BLOQUEANDO'
                        : 'RESISTENCIA'}
                  </span>
                  <span className="font-mono-tabular">
                    {Math.round(guardPct)}%
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-stone-900 overflow-hidden border border-stone-700/70">
                  <div
                    className={`h-full transition-all duration-100 ${
                      localGladiator.guardBrokenRemainingMs > 0
                        ? 'bg-rose-500'
                        : 'bg-gradient-to-r from-amber-600 to-yellow-400'
                    }`}
                    style={{ width: `${guardPct}%` }}
                  />
                </div>
              </div>

              {/* Barra compacta de tensión / carga progresiva exclusiva del Arco de Cazador */}
              {isBowEquipped && (
                <div data-testid="medieval-bow-charge-hud">
                  <div className="flex justify-between text-[9px] font-bold">
                    <span
                      className={
                        bowCharging
                          ? bowChargeTier === 'FULL'
                            ? 'text-lime-300'
                            : bowChargeTier === 'MEDIUM'
                              ? 'text-amber-300'
                              : 'text-amber-100'
                          : bowReloadMs > 80
                            ? 'text-stone-400'
                            : 'text-emerald-300/90'
                      }
                    >
                      {bowCharging
                        ? bowChargeTier === 'FULL'
                          ? '¡CARGA COMPLETA!'
                          : bowChargeTier === 'MEDIUM'
                            ? 'CARGA MEDIA'
                            : 'CARGA RÁPIDA'
                        : bowReloadMs > 80
                          ? 'RECARGANDO ARCO'
                          : 'ARCO LISTO'}
                    </span>
                    <span className="font-mono-tabular text-stone-200">
                      {bowCharging
                        ? `${bowChargePct}%`
                        : bowReloadMs > 80
                          ? `${(bowReloadMs / 1000).toFixed(2)}s`
                          : '100%'}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-stone-900 overflow-hidden border border-stone-700/70">
                    <div
                      className={`h-full transition-all duration-75 ${
                        bowCharging
                          ? bowChargeTier === 'FULL'
                            ? 'bg-gradient-to-r from-lime-400 to-emerald-300'
                            : bowChargeTier === 'MEDIUM'
                              ? 'bg-gradient-to-r from-amber-500 to-yellow-300'
                              : 'bg-amber-200/90'
                          : bowReloadMs > 80
                            ? 'bg-stone-500/80'
                            : 'bg-emerald-500/70'
                      }`}
                      style={{
                        width: `${
                          bowCharging
                            ? Math.max(8, bowChargePct)
                            : bowReloadMs > 80
                              ? Math.max(
                                  10,
                                  Math.min(100, (1 - bowReloadMs / 460) * 100)
                                )
                              : 100
                        }%`,
                      }}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Indicadores definitivos de los 5 controles de combate en PC */}
            {!isTouchDevice && localWeapon && (
              <div
                className="hidden sm:flex items-center gap-1.5 border-l border-amber-500/25 pl-2.5"
                data-testid="medieval-pc-controls-bar"
              >
                {/* Ataque Normal — Clic Izquierdo */}
                <div
                  className={`px-2 py-1 rounded-lg border text-[10px] font-mono-tabular flex items-center gap-1 ${
                    bowCharging
                      ? bowChargeTier === 'FULL'
                        ? 'border-lime-300 bg-lime-950/80 text-lime-100 shadow-[0_0_10px_rgba(163,230,53,0.4)]'
                        : 'border-amber-300 bg-amber-900/75 text-amber-100'
                      : 'border-amber-400/60 bg-amber-950/60 text-amber-100'
                  }`}
                  title={
                    isBowEquipped
                      ? `${localWeapon.moves.NORMAL.name} (Mantener Clic Izquierdo para cargar · Soltar para disparar)`
                      : `${localWeapon.moves.NORMAL.name} (Clic Izquierdo)`
                  }
                >
                  <Swords className="w-3 h-3 text-amber-300" />
                  <span className="font-bold">Izq</span>
                  <span className="text-[9px]">
                    {isBowEquipped ? 'Tensar' : 'Normal'}
                  </span>
                </div>

                {/* Ataque Fuerte — Clic Derecho (Nv.5+) */}
                <div
                  className={`px-2 py-1 rounded-lg border text-[10px] font-mono-tabular flex items-center gap-1 ${
                    localGladiator.unlockedHeavyAttack
                      ? 'border-orange-400/65 bg-orange-950/65 text-orange-100'
                      : 'border-stone-700 bg-stone-950/80 text-stone-500'
                  }`}
                  title={
                    localGladiator.unlockedHeavyAttack
                      ? `${localWeapon.moves.HEAVY.name} (Clic Derecho)`
                      : `Se desbloquea al mejorar el arma a Nv.${MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL}`
                  }
                >
                  {localGladiator.unlockedHeavyAttack ? (
                    <Flame className="w-3 h-3 text-orange-300" />
                  ) : (
                    <Lock className="w-3 h-3" />
                  )}
                  <span className="font-bold">Der</span>
                  <span className="text-[9px]">
                    {localGladiator.unlockedHeavyAttack
                      ? 'Fuerte'
                      : `Nv.${MEDIEVAL_HEAVY_ATTACK_UNLOCK_LEVEL}`}
                  </span>
                </div>

                {/* Habilidad Especial — Tecla E (Nv.12+) */}
                <div
                  className={`px-2 py-1 rounded-lg border text-[10px] font-mono-tabular flex items-center gap-1 ${
                    !localGladiator.unlockedSpecialSkill
                      ? 'border-stone-700 bg-stone-950/80 text-stone-500'
                      : specialCdSec > 0.05
                        ? 'border-sky-600/45 bg-sky-950/50 text-sky-300/80'
                        : 'border-sky-400/80 bg-sky-950/85 text-sky-100 shadow-[0_0_10px_rgba(56,189,248,0.32)]'
                  }`}
                  title={
                    localGladiator.unlockedSpecialSkill
                      ? `${localWeapon.moves.SPECIAL.name} (Tecla E)`
                      : `Se desbloquea al mejorar el arma a Nv.${MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL}`
                  }
                >
                  {localGladiator.unlockedSpecialSkill ? (
                    <Sparkles className="w-3 h-3 text-sky-300" />
                  ) : (
                    <Lock className="w-3 h-3" />
                  )}
                  <span className="font-bold">E</span>
                  <span className="text-[9px]">
                    {!localGladiator.unlockedSpecialSkill
                      ? `Nv.${MEDIEVAL_SPECIAL_SKILL_UNLOCK_LEVEL}`
                      : specialCdSec > 0.05
                        ? `${specialCdSec.toFixed(1)}s`
                        : 'Especial'}
                  </span>
                </div>

                {/* Escudo — Mantener Shift */}
                <div
                  className={`px-2 py-1 rounded-lg border text-[10px] font-mono-tabular flex items-center gap-1 ${
                    localGladiator.guardBrokenRemainingMs > 0
                      ? 'border-rose-500/70 bg-rose-950/75 text-rose-200'
                      : localGladiator.blocking
                        ? 'border-yellow-300 bg-amber-500/35 text-yellow-100'
                        : 'border-amber-500/45 bg-stone-950/70 text-amber-200/90'
                  }`}
                  title="Mantener Escudo (Shift)"
                >
                  <Shield className="w-3 h-3 text-amber-300" />
                  <span className="font-bold">Shift</span>
                  <span className="text-[9px]">Escudo</span>
                </div>

                {/* Esquiva — Espacio */}
                <div
                  className={`px-2 py-1 rounded-lg border text-[10px] font-mono-tabular flex items-center gap-1 ${
                    dodgeCdSec > 0.05
                      ? 'border-stone-700 bg-stone-950/70 text-stone-400'
                      : 'border-emerald-400/60 bg-emerald-950/60 text-emerald-100'
                  }`}
                  title="Esquivar (Espacio)"
                >
                  <Wind className="w-3 h-3 text-emerald-300" />
                  <span className="font-bold">Espacio</span>
                  <span className="text-[9px]">
                    {dodgeCdSec > 0.05 ? `${dodgeCdSec.toFixed(1)}s` : 'Esquiva'}
                  </span>
                </div>
              </div>
            )}

            {/* Ayuda compacta de controles definitivos en PC */}
            {!isTouchDevice && (
              <div className="hidden 2xl:flex flex-col text-[10px] text-stone-300 border-l border-amber-500/25 pl-2.5 leading-snug">
                {isBowEquipped ? (
                  <>
                    <span>
                      <strong className="text-amber-300">WASD/Flechas</strong> Mover ·{' '}
                      <strong className="text-cyan-300">Mouse</strong> Apuntar ·{' '}
                      <strong className="text-lime-300">Mantener Izq</strong> Tensar/Soltar
                    </span>
                    <span>
                      <strong className="text-orange-300">Clic Der</strong> Perforante ·{' '}
                      <strong className="text-sky-300">E</strong> Salva x3 ·{' '}
                      <strong className="text-amber-300">Shift</strong> Escudo ·{' '}
                      <strong className="text-emerald-300">Espacio</strong> Esquiva
                    </span>
                  </>
                ) : (
                  <>
                    <span>
                      <strong className="text-amber-300">WASD/Flechas</strong> Mover ·{' '}
                      <strong className="text-cyan-300">Mouse</strong> Apuntar ·{' '}
                      <strong className="text-amber-300">Clic Izq</strong> Normal
                    </span>
                    <span>
                      <strong className="text-orange-300">Clic Der</strong> Fuerte ·{' '}
                      <strong className="text-sky-300">E</strong> Especial ·{' '}
                      <strong className="text-amber-300">Shift</strong> Escudo ·{' '}
                      <strong className="text-emerald-300">Espacio</strong> Esquiva
                    </span>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
