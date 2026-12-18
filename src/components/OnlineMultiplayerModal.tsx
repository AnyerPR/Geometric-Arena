import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  Crown,
  LogOut,
  Play,
  Users,
  Wifi,
} from 'lucide-react';
import {
  isValidRoomCode,
  normalizeRoomCode,
  PLAYER_NAME_MAX_LENGTH,
  ROOM_CODE_LENGTH,
} from '../../shared/protocol/GameProtocol';
import {
  onlineRoomService,
  type OnlineSessionSnapshot,
} from '../network/ColyseusClient';
import {
  accountClient,
  type AccountClientSnapshot,
} from '../network/AccountClient';
import {
  GreenBadgeIcon,
  SciFiButton,
  SciFiPanel,
  TacticalPips,
} from './SciFiUiKit';

interface OnlineMultiplayerModalProps {
  readonly isOpen: boolean;
  readonly session: OnlineSessionSnapshot;
  readonly onCloseToOffline: () => void;
  readonly backButtonLabel?: string;
  readonly accountSnapshot?: AccountClientSnapshot;
  readonly onOpenAccountModal?: () => void;
}

const PLAYER_NAME_STORAGE_KEY = 'hex_arena_online_player_name';

function loadSavedPlayerName(): string {
  try {
    const saved = window.localStorage.getItem(PLAYER_NAME_STORAGE_KEY);
    if (saved && saved.trim().length > 0) {
      return saved.trim().slice(0, PLAYER_NAME_MAX_LENGTH);
    }
  } catch {
    // Ignorar si localStorage no está disponible
  }
  return '';
}

export const OnlineMultiplayerModal: React.FC<OnlineMultiplayerModalProps> = ({
  isOpen,
  session,
  onCloseToOffline,
  backButtonLabel = 'Volver al Menú Principal',
  accountSnapshot,
  onOpenAccountModal,
}) => {
  const [playerName, setPlayerName] = useState<string>(() =>
    loadSavedPlayerName()
  );
  const [joinCodeInput, setJoinCodeInput] = useState<string>('');
  const [copiedCode, setCopiedCode] = useState<boolean>(false);
  const [stationMode, setStationMode] = useState<boolean>(true);

  useEffect(() => {
    if (!copiedCode) return;
    const timer = window.setTimeout(() => setCopiedCode(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copiedCode]);

  if (!isOpen) {
    return null;
  }

  const isBusy = session.connectionState === 'CONNECTING';
  const isInWaitingRoom =
    session.connectionState === 'CONNECTED' && session.phase === 'WAITING';
  const normalizedCode = normalizeRoomCode(joinCodeInput);
  const canSubmitJoin = isValidRoomCode(normalizedCode) && !isBusy;

  const persistName = (name: string) => {
    try {
      const trimmed = name.trim().slice(0, PLAYER_NAME_MAX_LENGTH);
      if (trimmed) {
        window.localStorage.setItem(PLAYER_NAME_STORAGE_KEY, trimmed);
      }
    } catch {
      // Ignorar si localStorage falla
    }
  };

  const authenticatedAccount =
    accountSnapshot?.isAuthenticated && accountSnapshot.account
      ? accountSnapshot.account
      : null;

  const handleCreateRoom = async () => {
    const token = authenticatedAccount
      ? (await accountClient.getValidAccessToken()) ?? undefined
      : undefined;
    const effectiveName = authenticatedAccount
      ? authenticatedAccount.username
      : playerName;
    if (!authenticatedAccount) {
      persistName(playerName);
    }
    await onlineRoomService.createPrivateRoom(effectiveName, {
      stationMode,
      accessToken: token,
    });
  };

  const handleJoinRoom = async (event?: React.FormEvent) => {
    event?.preventDefault();
    if (!canSubmitJoin) return;
    const token = authenticatedAccount
      ? (await accountClient.getValidAccessToken()) ?? undefined
      : undefined;
    const effectiveName = authenticatedAccount
      ? authenticatedAccount.username
      : playerName;
    if (!authenticatedAccount) {
      persistName(playerName);
    }
    await onlineRoomService.joinRoomByCode(normalizedCode, effectiveName, {
      accessToken: token,
    });
  };

  const handleCopyRoomCode = async () => {
    if (!session.roomCode) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(session.roomCode);
      } else {
        const helper = document.createElement('textarea');
        helper.value = session.roomCode;
        helper.setAttribute('readonly', '');
        helper.style.position = 'fixed';
        helper.style.opacity = '0';
        document.body.appendChild(helper);
        helper.select();
        document.execCommand('copy');
        document.body.removeChild(helper);
      }
      setCopiedCode(true);
    } catch {
      setCopiedCode(false);
    }
  };

  const handleLeaveLobby = async () => {
    await onlineRoomService.leaveRoom();
  };

  const handleBackOffline = async () => {
    if (session.connectionState === 'CONNECTED') {
      await onlineRoomService.leaveRoom();
    } else {
      onlineRoomService.clearFeedback();
    }
    onCloseToOffline();
  };

  const stopInputKeyPropagation = (
    event: React.KeyboardEvent<HTMLInputElement>
  ) => {
    event.stopPropagation();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      data-gameplay-modal="true"
      aria-label="Multijugador Cooperativo Online"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#02080d]/82 backdrop-blur-sm p-1.5 sm:p-4"
    >
      <SciFiPanel
        variant="modal"
        className="w-full max-w-2xl max-h-[95dvh] sm:max-h-[92dvh] overflow-y-auto touch-scroll-y scifi-scroll p-3 sm:p-6 text-slate-100"
      >
        {/* Cabecera */}
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-teal-500/30">
          <div className="flex items-start gap-3 min-w-0">
            <GreenBadgeIcon
              name="DISCORD"
              tone="cyan"
              size={40}
              className="shrink-0 mt-0.5"
            />
            <div className="min-w-0">
              <div className="inline-flex items-center gap-2 text-[11px] font-mono-tabular uppercase tracking-wider text-teal-300">
                <Wifi className="w-3.5 h-3.5 shrink-0" />
                <span>Cooperativo PvE · Salas Privadas</span>
              </div>
              <h2 className="mt-0.5 text-lg sm:text-xl font-bold tracking-tight text-teal-50">
                {isInWaitingRoom
                  ? 'Sala de Espera Online'
                  : 'Multijugador Online Cooperativo'}
              </h2>
              <p className="mt-0.5 text-xs text-teal-200/75">
                {isInWaitingRoom
                  ? 'Comparte el código para que otros pilotos aliados se unan antes o durante la partida.'
                  : 'Todos los jugadores son aliados sin fuego amigo. El modo Supervivencia Offline permanece intacto.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleBackOffline}
            aria-label="Cerrar menú online y volver"
            className="p-1 rounded-lg border border-teal-500/30 bg-[#05181c]/90 hover:border-teal-300/70 transition-all hover:scale-105 cursor-pointer shrink-0"
          >
            <GreenBadgeIcon name="CLOSE" tone="slate" size={24} />
          </button>
        </div>

        {/* Alerta de error clara */}
        {session.errorMessage && (
          <div
            role="alert"
            className="mt-3.5 flex items-start gap-2.5 rounded-xl border border-rose-400/55 bg-rose-950/65 px-3.5 py-2.5 text-xs sm:text-sm text-rose-100"
          >
            <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
            <span>{session.errorMessage}</span>
          </div>
        )}

        {!isInWaitingRoom ? (
          /* ===================== VISTA 1: MENÚ ONLINE ===================== */
          <div className="mt-4 space-y-4">
            {/* Alias del piloto o cuenta verificada */}
            <div className="rounded-xl border border-teal-500/30 bg-[#041418]/90 p-3.5">
              {authenticatedAccount ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-mono-tabular uppercase tracking-wider text-emerald-300">
                      Identidad de Cuenta Verificada
                    </div>
                    <div className="mt-0.5 text-sm font-bold text-teal-50">
                      @{authenticatedAccount.username}
                    </div>
                    <div className="text-[11px] font-mono-tabular text-teal-200/75">
                      Tu progreso online se sincronizará automáticamente con tu
                      cuenta.
                    </div>
                  </div>
                  {onOpenAccountModal && (
                    <SciFiButton
                      size="sm"
                      tone="mint"
                      disabled={isBusy}
                      onClick={onOpenAccountModal}
                    >
                      <span>Ver Perfil</span>
                    </SciFiButton>
                  )}
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                    <label
                      htmlFor="online-player-name"
                      className="block text-[11px] font-mono-tabular uppercase tracking-wider text-teal-300/90"
                    >
                      Nombre de Invitado (máx. {PLAYER_NAME_MAX_LENGTH}{' '}
                      caracteres)
                    </label>
                    {onOpenAccountModal && (
                      <button
                        type="button"
                        onClick={onOpenAccountModal}
                        disabled={isBusy}
                        className="text-[11px] font-mono-tabular text-amber-300 hover:text-amber-200 underline cursor-pointer"
                      >
                        Iniciar sesión para guardar progreso
                      </button>
                    )}
                  </div>
                  <input
                    id="online-player-name"
                    type="text"
                    maxLength={PLAYER_NAME_MAX_LENGTH}
                    value={playerName}
                    onChange={(e) => setPlayerName(e.target.value)}
                    onKeyDown={stopInputKeyPropagation}
                    onKeyUp={stopInputKeyPropagation}
                    placeholder="Ej. Comandante Vega"
                    disabled={isBusy}
                    className="w-full rounded-lg border border-teal-500/40 bg-[#030e12] px-3 py-2 text-sm text-teal-50 placeholder:text-teal-200/35 focus:border-teal-300 focus:outline-none"
                  />
                </>
              )}
            </div>

            {/* Dos acciones principales: Crear o Unirse */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {/* Crear partida */}
              <div className="flex flex-col justify-between rounded-xl border border-teal-500/35 bg-[#05191f]/85 p-4 space-y-3">
                <div className="space-y-2">
                  <div className="inline-flex items-center gap-2 text-xs font-semibold text-teal-100">
                    <GreenBadgeIcon name="STAR" tone="amber" size={24} />
                    <span>Crear Partida Privada</span>
                  </div>
                  <p className="text-xs text-teal-100/70 leading-relaxed">
                    Genera un código corto de {ROOM_CODE_LENGTH} caracteres para
                    invitar hasta {session.maxPlayers} aliados.
                  </p>
                  <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => setStationMode(true)}
                      className={`rounded-lg border px-2 py-1.5 text-left transition-colors cursor-pointer ${
                        stationMode
                          ? 'border-cyan-400/80 bg-cyan-950/60 text-cyan-100'
                          : 'border-teal-500/25 bg-[#030e12] text-teal-200/65 hover:border-teal-400/45'
                      }`}
                    >
                      <div className="text-[11px] font-bold leading-tight">
                        Aegis-Hex
                      </div>
                      <div className="text-[9px] font-mono-tabular opacity-80">
                        6400×6400 · Piloto
                      </div>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => setStationMode(false)}
                      className={`rounded-lg border px-2 py-1.5 text-left transition-colors cursor-pointer ${
                        !stationMode
                          ? 'border-emerald-400/80 bg-emerald-950/55 text-emerald-100'
                          : 'border-teal-500/25 bg-[#030e12] text-teal-200/65 hover:border-teal-400/45'
                      }`}
                    >
                      <div className="text-[11px] font-bold leading-tight">
                        Arena Clásica
                      </div>
                      <div className="text-[9px] font-mono-tabular opacity-80">
                        4200×4200 · Naves
                      </div>
                    </button>
                  </div>
                </div>

                <SciFiButton
                  tone="amber"
                  size="md"
                  onClick={handleCreateRoom}
                  disabled={isBusy}
                  className="w-full"
                >
                  <Play className="w-4 h-4" />
                  <span>{isBusy ? 'Conectando...' : 'Crear Partida'}</span>
                </SciFiButton>
              </div>

              {/* Unirse por código */}
              <form
                onSubmit={handleJoinRoom}
                className="flex flex-col justify-between rounded-xl border border-teal-500/35 bg-[#05191f]/85 p-4 space-y-3"
              >
                <div className="space-y-2">
                  <div className="inline-flex items-center gap-2 text-xs font-semibold text-teal-100">
                    <GreenBadgeIcon name="SHARE" tone="cyan" size={24} />
                    <span>Unirse con Código</span>
                  </div>
                  <input
                    id="online-room-code"
                    type="text"
                    inputMode="text"
                    autoCapitalize="characters"
                    autoCorrect="off"
                    spellCheck={false}
                    maxLength={ROOM_CODE_LENGTH}
                    value={joinCodeInput}
                    onChange={(e) => {
                      onlineRoomService.clearFeedback();
                      setJoinCodeInput(normalizeRoomCode(e.target.value));
                    }}
                    onKeyDown={stopInputKeyPropagation}
                    onKeyUp={stopInputKeyPropagation}
                    placeholder="EJ: K7M4P9"
                    disabled={isBusy}
                    className="w-full rounded-lg border border-teal-500/45 bg-[#030e12] px-3 py-2 text-center font-mono-tabular text-base sm:text-lg font-bold tracking-[0.25em] text-cyan-200 placeholder:text-teal-200/30 placeholder:tracking-normal focus:border-cyan-300 focus:outline-none"
                  />
                </div>

                <SciFiButton
                  type="submit"
                  tone="mint"
                  size="md"
                  disabled={!canSubmitJoin}
                  className="w-full"
                >
                  <Users className="w-4 h-4" />
                  <span>{isBusy ? 'Buscando sala...' : 'Unirse a Partida'}</span>
                </SciFiButton>
              </form>
            </div>

            {/* Nota de reglas PvE cooperativas */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-teal-500/20 bg-[#031014]/80 px-3.5 py-2.5 text-[11px] text-teal-200/75">
              <span className="inline-flex items-center gap-2">
                <GreenBadgeIcon name="SHIELD" tone="emerald" size={20} />
                <span>Cooperativo PvE · Sin fuego amigo · Sincronización en tiempo real</span>
              </span>
              <span className="inline-flex items-center gap-2 font-mono-tabular text-teal-300/80">
                <TacticalPips
                  filled={session.maxPlayers}
                  total={session.maxPlayers}
                  variant="dots"
                  tone="cyan"
                  size={8}
                />
                <span>Máx. {session.maxPlayers} pilotos/sala</span>
              </span>
            </div>

            {/* Botón volver */}
            <div className="flex justify-end pt-1">
              <SciFiButton
                tone="mint"
                size="sm"
                onClick={handleBackOffline}
                disabled={isBusy}
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{backButtonLabel}</span>
              </SciFiButton>
            </div>
          </div>
        ) : (
          /* ===================== VISTA 2: SALA DE ESPERA ===================== */
          <div className="mt-4 space-y-4">
            {/* Código de invitación destacado */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-cyan-400/45 bg-[#041820]/95 p-4">
              <div>
                <div className="flex items-center gap-2 text-[11px] font-mono-tabular uppercase tracking-wider text-cyan-300/85">
                  <span>Código de Sala Privada</span>
                  <span className="px-1.5 py-0.5 rounded bg-cyan-950/80 border border-cyan-500/40 text-[10px] text-cyan-200">
                    {session.stationLayoutActive
                      ? `Aegis-Hex ${session.worldWidth}×${session.worldHeight}`
                      : `Clásica ${session.worldWidth}×${session.worldHeight}`}
                  </span>
                </div>
                <div className="mt-1 font-mono-tabular text-2xl sm:text-3xl font-extrabold tracking-[0.28em] text-cyan-100 select-all">
                  {session.roomCode || '------'}
                </div>
              </div>
              <SciFiButton
                tone="mint"
                size="sm"
                onClick={handleCopyRoomCode}
                className="shrink-0"
              >
                {copiedCode ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-300" />
                    <span>Código Copiado</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copiar Código</span>
                  </>
                )}
              </SciFiButton>
            </div>

            {/* Lista de jugadores conectados en tiempo real */}
            <div className="rounded-xl border border-teal-500/30 bg-[#041418]/90 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-100">
                  <Users className="w-4 h-4 text-teal-300" />
                  <span>Pilotos Conectados</span>
                </span>
                <div className="flex items-center gap-2.5">
                  <TacticalPips
                    filled={session.players.length}
                    total={session.maxPlayers}
                    variant="dots"
                    tone="cyan"
                    size={11}
                    ariaLabel={`${session.players.length} de ${session.maxPlayers} pilotos`}
                  />
                  <span className="font-mono-tabular text-xs font-bold text-cyan-300">
                    {session.players.length} / {session.maxPlayers}
                  </span>
                </div>
              </div>

              <ul className="space-y-1.5 max-h-56 overflow-y-auto touch-scroll-y pr-1">
                {session.players.map((player) => {
                  const isSelf = player.sessionId === session.localSessionId;
                  return (
                    <li
                      key={player.sessionId}
                      className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs sm:text-sm ${
                        isSelf
                          ? 'border-cyan-400/50 bg-cyan-950/45 text-cyan-50'
                          : 'border-teal-500/25 bg-[#061c22]/85 text-teal-100'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-3 h-3 rounded-full shrink-0 border border-white/40"
                          style={{ backgroundColor: player.colorHex }}
                          aria-hidden="true"
                        />
                        <span className="font-semibold truncate">
                          {player.name}
                        </span>
                        {isSelf && (
                          <span className="text-[10px] font-mono-tabular uppercase px-1.5 py-0.5 rounded bg-cyan-500/20 border border-cyan-400/40 text-cyan-200 shrink-0">
                            Tú
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {player.isHost && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-mono-tabular uppercase px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/50 text-amber-200">
                            <Crown className="w-3 h-3" />
                            <span>Anfitrión</span>
                          </span>
                        )}
                        <span className="text-[11px] font-mono-tabular text-emerald-300">
                          Listo
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>

            {/* Acciones de sala de espera */}
            <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2.5 pt-1">
              <SciFiButton
                tone="rose"
                size="sm"
                onClick={handleLeaveLobby}
                className="w-full sm:w-auto"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Salir de la Sala</span>
              </SciFiButton>

              {session.isLocalHost ? (
                <SciFiButton
                  tone="amber"
                  size="md"
                  onClick={() => onlineRoomService.requestStartMatch()}
                  className="w-full sm:w-auto"
                >
                  <Play className="w-4 h-4" />
                  <span>Iniciar Partida</span>
                </SciFiButton>
              ) : (
                <div className="text-center sm:text-right text-xs text-teal-200/80 px-3 py-2 rounded-lg border border-teal-500/25 bg-[#041418]/80">
                  Esperando a que el anfitrión inicie la partida...
                </div>
              )}
            </div>
          </div>
        )}
      </SciFiPanel>
    </div>
  );
};
