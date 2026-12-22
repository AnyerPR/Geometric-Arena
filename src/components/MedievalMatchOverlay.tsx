import React, { useMemo } from 'react';
import {
  Award,
  Crown,
  LogOut,
  RotateCcw,
  Shield,
  Sliders,
  Sparkles,
  Swords,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  GLADIATOR_COLOR_BY_ID,
  getMedievalWeaponSpec,
} from '../../shared/config/MedievalArenaConfig';
import {
  adjustPvpCameraZoom,
  getPvpCameraZoom,
} from '../game/systems/PvpCameraSettings';
import { resolvePublicAssetUrl } from '../game/config/UiAssetsConfig';
import type { MedievalSessionSnapshot } from '../network/MedievalPvpClientService';

export interface MedievalMatchOverlayProps {
  snapshot: MedievalSessionSnapshot;
  isTouchDevice: boolean;
  isShortLandscape: boolean;
  isAudioMuted: boolean;
  onToggleAudioMuted: () => void;
  onOpenHudEditor: () => void;
  onPlayAgain: () => void;
  onOpenGladiatorProfile: () => void;
  onLeaveMatch: () => void;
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
  onToggleAudioMuted,
  onOpenHudEditor,
  onPlayAgain,
  onOpenGladiatorProfile,
  onLeaveMatch,
}) => {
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

  const localResult = useMemo(
    () =>
      snapshot.matchResult?.players.find(
        (p) => p.sessionId === snapshot.localSessionId
      ) ?? null,
    [snapshot.matchResult, snapshot.localSessionId]
  );

  const hpPct = localGladiator
    ? Math.max(0, Math.min(100, (localGladiator.hp / Math.max(1, localGladiator.maxHp)) * 100))
    : 100;
  const guardPct = localGladiator
    ? Math.max(
        0,
        Math.min(
          100,
          (localGladiator.guardStamina / Math.max(1, localGladiator.maxGuardStamina)) * 100
        )
      )
    : 100;

  return (
    <div
      className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between select-none"
      style={{
        paddingTop: 'max(0.5rem, env(safe-area-inset-top))',
        paddingLeft: 'max(0.5rem, env(safe-area-inset-left))',
        paddingRight: 'max(0.5rem, env(safe-area-inset-right))',
        paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))',
      }}
    >
      {/* BARRA SUPERIOR: MARCADOR DEL COLISEO + BOTONES DE CONTROL */}
      <div className="flex items-start justify-between gap-2 w-full">
        {/* Marcador Central / Izquierdo adaptable */}
        <div className="pointer-events-auto flex items-center gap-2 sm:gap-3 rounded-xl border border-amber-500/45 bg-[#1c130b]/90 px-2.5 sm:px-4 py-1.5 sm:py-2 shadow-[0_8px_28px_rgba(0,0,0,0.55)] backdrop-blur-md max-w-[calc(100vw-115px)] sm:max-w-none overflow-hidden">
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
              <div className="text-[11px] sm:text-xs font-bold text-amber-100 truncate max-w-[78px] sm:max-w-[130px]">
                {playerLeft ? playerLeft.name : 'Esperando...'}
              </div>
              {playerLeft && !isShortLandscape && (
                <div className="text-[9px] text-amber-300/75 truncate max-w-[110px]">
                  Nv.{playerLeft.level} · {getMedievalWeaponSpec(playerLeft.weaponId).name}
                </div>
              )}
            </div>
            <div className="text-base sm:text-xl font-black font-mono-tabular text-amber-300 pl-1">
              {playerLeft?.kills ?? 0}
            </div>
          </div>

          {/* Reloj y objetivo */}
          <div className="flex flex-col items-center px-2 sm:px-3 border-x border-amber-500/25 shrink-0">
            <div className="text-[9px] uppercase tracking-widest text-amber-400/80 font-bold leading-none">
              Coliseo · {snapshot.targetKills} bajas
            </div>
            <div className="text-sm sm:text-lg font-black font-mono-tabular text-white leading-tight">
              {formatTimer(snapshot.remainingTimeMs)}
            </div>
            {snapshot.pingMs > 0 && !isShortLandscape && (
              <div className="text-[9px] font-mono-tabular text-stone-400 leading-none">
                {snapshot.pingMs} ms
              </div>
            )}
          </div>

          {/* Gladiador 2 */}
          <div className="flex items-center gap-1.5 min-w-0">
            <div className="text-base sm:text-xl font-black font-mono-tabular text-rose-300 pr-1">
              {playerRight?.kills ?? 0}
            </div>
            <div className="min-w-0 text-right">
              <div className="text-[11px] sm:text-xs font-bold text-amber-100 truncate max-w-[78px] sm:max-w-[130px]">
                {playerRight ? playerRight.name : 'Buscando rival...'}
              </div>
              {playerRight && !isShortLandscape && (
                <div className="text-[9px] text-amber-300/75 truncate max-w-[110px]">
                  Nv.{playerRight.level} · {getMedievalWeaponSpec(playerRight.weaponId).name}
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
                className="p-1 text-amber-200/80 hover:text-amber-100"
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
                className="p-1 text-amber-200/80 hover:text-amber-100"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {isTouchDevice && (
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
            className="w-9 h-9 rounded-lg border border-amber-500/45 bg-[#1c130b]/90 text-amber-200 flex items-center justify-center active:scale-95"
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
            className="h-9 px-2.5 rounded-lg border border-rose-500/50 bg-rose-950/85 hover:bg-rose-900/90 text-rose-100 text-xs font-bold flex items-center gap-1 active:scale-95"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Salir</span>
          </button>
        </div>
      </div>

      {/* ESTADO INTERMEDIO: CONECTANDO / BUSCANDO RIVAL / CUENTA REGRESIVA / REAPARECIENDO */}
      <div className="flex-1 flex items-center justify-center pointer-events-none px-4">
        {snapshot.connectionState === 'CONNECTING' && (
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

        {snapshot.connectionState === 'RECONNECTING' && (
          <div className="rounded-xl border border-amber-400/60 bg-[#1c130a]/95 px-5 py-3 text-center shadow-xl">
            <div className="text-sm font-bold text-amber-300">
              Reconectando con el Coliseo...
            </div>
          </div>
        )}

        {snapshot.connectionState === 'ERROR' && (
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
                className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-stone-950 font-bold text-xs flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Reintentar
              </button>
              <button
                type="button"
                onClick={onLeaveMatch}
                className="px-4 py-2 rounded-lg border border-stone-600 bg-stone-900 text-stone-200 font-bold text-xs"
              >
                Volver al menú
              </button>
            </div>
          </div>
        )}

        {snapshot.connectionState === 'CONNECTED' &&
          snapshot.phase === 'MATCHMAKING' && (
            <div className="pointer-events-auto rounded-2xl border border-amber-500/50 bg-[#1a120a]/92 px-6 py-5 text-center shadow-2xl max-w-md w-full backdrop-blur-md">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-950/80 border border-amber-500/40 text-amber-300 text-[11px] font-bold uppercase tracking-wider mb-3">
                <Swords className="w-3.5 h-3.5" /> Arena Medieval · 1 vs 1
              </div>
              <h3 className="text-lg font-black text-amber-100">
                Esperando Gladiador Rival...
              </h3>
              <p className="text-xs text-stone-300 mt-1.5">
                Tu gladiador entra con su nivel, atributos y arma equipada del servidor. El duelo comienza automáticamente al llegar el segundo jugador.
              </p>
              {localGladiator && localWeapon && (
                <div className="mt-3 rounded-xl border border-amber-500/30 bg-black/35 px-3 py-2 flex items-center justify-between text-left">
                  <div>
                    <div className="text-xs font-bold text-amber-200">
                      {localGladiator.name} · Nivel {localGladiator.level}
                    </div>
                    <div className="text-[11px] text-stone-400">
                      Arma: {localWeapon.name} ({localWeapon.traitLabel})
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
                className="mt-4 px-4 py-2 rounded-lg border border-stone-600 bg-stone-900/90 hover:bg-stone-800 text-stone-200 text-xs font-bold"
              >
                Cancelar búsqueda
              </button>
            </div>
          )}

        {snapshot.connectionState === 'CONNECTED' &&
          snapshot.phase === 'COUNTDOWN' && (
            <div className="rounded-2xl border-2 border-amber-400/75 bg-[#1b1108]/92 px-8 py-5 text-center shadow-[0_0_40px_rgba(245,158,11,0.3)]">
              <div className="text-xs uppercase tracking-[0.25em] text-amber-300 font-bold">
                ¡Preparen sus armas!
              </div>
              <div className="text-5xl sm:text-6xl font-black font-mono-tabular text-amber-100 mt-1">
                {Math.max(1, Math.ceil(snapshot.countdownRemainingMs / 1000))}
              </div>
              {opponentGladiator && (
                <div className="text-xs text-stone-300 mt-2">
                  Rival: <strong className="text-rose-300">{opponentGladiator.name}</strong> (Nv.{opponentGladiator.level} · {getMedievalWeaponSpec(opponentGladiator.weaponId).name})
                </div>
              )}
            </div>
          )}

        {snapshot.connectionState === 'CONNECTED' &&
          snapshot.phase === 'IN_GAME' &&
          localGladiator &&
          !localGladiator.alive && (
            <div className="rounded-xl border border-rose-500/60 bg-[#1f0d0a]/90 px-5 py-3 text-center shadow-xl">
              <div className="text-xs font-bold uppercase tracking-wider text-rose-300">
                Has caído en la arena
              </div>
              <div className="text-lg font-black font-mono-tabular text-amber-100">
                Reapareciendo en {(localGladiator.respawnRemainingMs / 1000).toFixed(1)}s
              </div>
            </div>
          )}

        {/* MODAL DE RESULTADO FINAL */}
        {snapshot.phase === 'FINISHED' && (
          <div className="pointer-events-auto rounded-2xl border-2 border-amber-500/60 bg-[#19110a]/96 p-5 sm:p-6 shadow-[0_18px_60px_rgba(0,0,0,0.75)] max-w-lg w-full max-h-[86vh] overflow-y-auto">
            <div className="text-center mb-4">
              <Crown
                className={`w-10 h-10 mx-auto mb-1.5 ${
                  localResult?.outcome === 'WIN'
                    ? 'text-amber-400'
                    : localResult?.outcome === 'DRAW'
                      ? 'text-sky-300'
                      : 'text-rose-400'
                }`}
              />
              <h2 className="text-2xl sm:text-3xl font-black tracking-wide text-amber-100">
                {localResult?.outcome === 'WIN'
                  ? '¡VICTORIA EN EL COLISEO!'
                  : localResult?.outcome === 'DRAW'
                    ? 'EMPATE DE GLADIADORES'
                    : 'DERROTA EN LA ARENA'}
              </h2>
              <p className="text-xs text-stone-400 mt-1">
                {snapshot.matchResult?.reason === 'TARGET_KILLS_REACHED'
                  ? `Se alcanzó el objetivo de ${snapshot.targetKills} eliminaciones.`
                  : snapshot.matchResult?.reason === 'OPPONENT_LEFT'
                    ? 'El combate terminó por retirada del oponente.'
                    : 'Se agotó el tiempo reglamentario del coliseo.'}
              </p>
            </div>

            {/* Tabla de participantes */}
            {snapshot.matchResult && (
              <div className="space-y-2 mb-4">
                {snapshot.matchResult.players.map((p) => {
                  const isMe = p.sessionId === snapshot.localSessionId;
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
                            backgroundColor: GLADIATOR_COLOR_BY_ID[p.colorId].hex,
                          }}
                        />
                        <div className="min-w-0">
                          <div className="text-xs sm:text-sm font-bold text-amber-100 truncate">
                            {p.gladiatorName} {isMe ? '(Tú)' : ''}
                          </div>
                          <div className="text-[11px] text-stone-400">
                            {wep.name} · Nv.{p.newLevel}
                          </div>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-sm font-black font-mono-tabular text-white">
                          {p.kills} / {p.deaths}
                        </div>
                        <div className="text-[10px] text-stone-400 uppercase">
                          Bajas / Caídas
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Recompensas del jugador local */}
            {localResult && (
              <div className="rounded-xl border border-amber-500/40 bg-black/40 p-3.5 mb-4">
                <div className="text-[11px] font-bold uppercase tracking-wider text-amber-300 mb-2 flex items-center gap-1.5">
                  <Award className="w-3.5 h-3.5" /> Recompensas del Duelo
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="rounded-lg bg-amber-950/45 border border-amber-500/30 p-2.5 text-center">
                    <div className="text-lg font-black font-mono-tabular text-amber-300">
                      +{localResult.estelasEarned}
                    </div>
                    <div className="text-[10px] uppercase tracking-wider text-amber-200/80">
                      Estelas
                    </div>
                  </div>
                  <div className="rounded-lg bg-emerald-950/40 border border-emerald-500/30 p-2.5 text-center">
                    <div className="text-lg font-black font-mono-tabular text-emerald-300">
                      +{localResult.xpEarned} XP
                    </div>
                    <div className="text-[10px] uppercase tracking-wider text-emerald-200/80">
                      Gladiador (Nv.{localResult.newLevel})
                    </div>
                  </div>
                </div>

                {localResult.levelsGained > 0 && (
                  <div className="mt-2.5 rounded-lg bg-amber-500/20 border border-amber-400/50 px-3 py-2 text-xs text-amber-100 flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-amber-300 shrink-0" />
                    <span>
                      ¡Subiste <strong>+{localResult.levelsGained}</strong> nivel! Obtuviste{' '}
                      <strong>+{localResult.levelsGained}</strong> punto(s) de atributo para mejorar tu Gladiador en Perfil.
                    </span>
                  </div>
                )}

                {!localResult.persistedToAccount && (
                  <p className="mt-2 text-[11px] text-stone-400 text-center">
                    Inicia sesión con una cuenta para guardar permanentemente tu XP, Estelas y nivel de gladiador.
                  </p>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={onPlayAgain}
                className="flex-1 min-w-[140px] py-2.5 px-4 rounded-xl bg-gradient-to-r from-amber-600 to-amber-500 hover:from-amber-500 hover:to-amber-400 text-stone-950 font-black text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 shadow-lg"
              >
                <Swords className="w-4 h-4" /> Nuevo Duelo
              </button>
              <button
                type="button"
                onClick={onOpenGladiatorProfile}
                className="py-2.5 px-4 rounded-xl border border-amber-500/50 bg-amber-950/60 hover:bg-amber-900/70 text-amber-100 font-bold text-xs uppercase tracking-wider"
              >
                Ver Gladiador
              </button>
              <button
                type="button"
                onClick={onLeaveMatch}
                className="py-2.5 px-4 rounded-xl border border-stone-600 bg-stone-900 hover:bg-stone-800 text-stone-200 font-bold text-xs uppercase tracking-wider"
              >
                Menú
              </button>
            </div>
          </div>
        )}
      </div>

      {/* BARRA INFERIOR: SALUD, GUARDIA DE ESCUDO Y ARMA EQUIPADA */}
      {localGladiator && snapshot.phase !== 'FINISHED' && (
        <div
          className={`flex items-end justify-center w-full ${
            isTouchDevice ? 'pb-1' : 'pb-2'
          }`}
        >
          <div className="pointer-events-auto rounded-xl border border-amber-500/45 bg-[#1b120a]/90 px-3 py-2 shadow-xl backdrop-blur-md flex items-center gap-3 max-w-[94vw]">
            {localWeapon && (
              <div className="w-9 h-9 rounded-lg border border-amber-500/40 bg-black/45 flex items-center justify-center shrink-0">
                <img
                  src={resolvePublicAssetUrl(localWeapon.assetPath)}
                  alt={localWeapon.name}
                  className="w-7 h-7 object-contain"
                />
              </div>
            )}

            <div className="w-40 sm:w-52 space-y-1.5">
              {/* Vida */}
              <div>
                <div className="flex justify-between text-[10px] font-bold text-amber-100">
                  <span>VIDA</span>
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

              {/* Guardia del Escudo */}
              <div>
                <div className="flex justify-between text-[10px] font-bold text-amber-200/90">
                  <span className="flex items-center gap-1">
                    <Shield className="w-3 h-3 text-amber-400" />
                    {localGladiator.guardBrokenRemainingMs > 0
                      ? 'GUARDIA ROTA'
                      : localGladiator.blocking
                        ? 'BLOQUEANDO'
                        : 'ESCUDO'}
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
            </div>

            {/* Ayuda de controles en PC */}
            {!isTouchDevice && (
              <div className="hidden md:flex flex-col text-[10px] text-stone-300 border-l border-amber-500/25 pl-3 leading-snug">
                <span>
                  <strong className="text-amber-300">WASD</strong> Moverse ·{' '}
                  <strong className="text-amber-300">Ratón</strong> Apuntar
                </span>
                <span>
                  <strong className="text-amber-300">Clic Izq / Espacio</strong> Atacar ·{' '}
                  <strong className="text-amber-300">Clic Der / Shift</strong> Escudo
                </span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
