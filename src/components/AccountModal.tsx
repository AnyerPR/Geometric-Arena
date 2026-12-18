import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Cloud,
  CloudOff,
  Edit3,
  KeyRound,
  LogIn,
  LogOut,
  MailCheck,
  RefreshCw,
  ShieldCheck,
  Upload,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import {
  PASSWORD_MIN_LENGTH,
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
  validateEmailAddress,
  validatePasswordStrength,
  validateUsernameInput,
} from '../../shared/config/AccountSchemaConfig';
import { resolveAegisRankForReputation } from '../../shared/config/StationMissionProgressionConfig';
import {
  accountClient,
  type AccountClientSnapshot,
  type UsernameAvailabilityState,
} from '../network/AccountClient';
import { GreenBadgeIcon, SciFiButton, SciFiPanel } from './SciFiUiKit';

export type AccountModalTab = 'LOGIN' | 'REGISTER' | 'RECOVER';

interface AccountModalProps {
  readonly isOpen: boolean;
  readonly snapshot: AccountClientSnapshot;
  readonly initialTab?: AccountModalTab;
  readonly onClose: () => void;
}

function formatTimestamp(ms: number | null | undefined): string {
  if (!ms || !Number.isFinite(ms)) return '—';
  try {
    return new Date(ms).toLocaleString('es-ES', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

export const AccountModal: React.FC<AccountModalProps> = ({
  isOpen,
  snapshot,
  initialTab = 'LOGIN',
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<AccountModalTab>(initialTab);
  const [feedback, setFeedback] = useState<{
    kind: 'error' | 'success' | 'info';
    text: string;
  } | null>(null);

  // Login state
  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // Register state
  const [regEmail, setRegEmail] = useState('');
  const [regUsername, setRegUsername] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirmPassword, setRegConfirmPassword] = useState('');
  const [usernameCheck, setUsernameCheck] = useState<{
    checking: boolean;
    result: UsernameAvailabilityState | null;
  }>({ checking: false, result: null });

  // Password recovery state
  const [recoverEmail, setRecoverEmail] = useState('');
  const [recoverCode, setRecoverCode] = useState('');
  const [recoverNewPassword, setRecoverNewPassword] = useState('');
  const [recoverRequested, setRecoverRequested] = useState(false);

  // Profile actions state
  const [verifyCodeInput, setVerifyCodeInput] = useState('');
  const [isEditingUsername, setIsEditingUsername] = useState(false);
  const [newUsernameInput, setNewUsernameInput] = useState('');
  const [editUsernameCheck, setEditUsernameCheck] = useState<{
    checking: boolean;
    result: UsernameAvailabilityState | null;
  }>({ checking: false, result: null });

  const usernameTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editUsernameTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );

  useEffect(() => {
    if (isOpen) {
      setFeedback(null);
      setActiveTab(initialTab);
      void accountClient.fetchServiceStatus();
    }
  }, [isOpen, initialTab]);

  // Comprobación en vivo de disponibilidad de nombre de usuario (registro)
  useEffect(() => {
    if (!isOpen || snapshot.isAuthenticated || activeTab !== 'REGISTER') return;
    if (usernameTimerRef.current) clearTimeout(usernameTimerRef.current);

    const trimmed = regUsername.trim();
    if (!trimmed) {
      setUsernameCheck({ checking: false, result: null });
      return;
    }

    const localValidation = validateUsernameInput(trimmed);
    if (!localValidation.ok) {
      setUsernameCheck({
        checking: false,
        result: {
          available: false,
          normalized: localValidation.normalized,
          reason: localValidation.reason,
        },
      });
      return;
    }

    setUsernameCheck({ checking: true, result: null });
    usernameTimerRef.current = setTimeout(() => {
      void accountClient.checkUsernameAvailability(trimmed).then((res) => {
        setUsernameCheck({ checking: false, result: res });
      });
    }, 320);

    return () => {
      if (usernameTimerRef.current) clearTimeout(usernameTimerRef.current);
    };
  }, [isOpen, snapshot.isAuthenticated, activeTab, regUsername]);

  // Comprobación en vivo al editar nombre de usuario en perfil
  useEffect(() => {
    if (!isOpen || !snapshot.isAuthenticated || !isEditingUsername) return;
    if (editUsernameTimerRef.current) clearTimeout(editUsernameTimerRef.current);

    const trimmed = newUsernameInput.trim();
    if (!trimmed) {
      setEditUsernameCheck({ checking: false, result: null });
      return;
    }
    if (
      snapshot.account &&
      trimmed.toLowerCase() === snapshot.account.usernameLower
    ) {
      setEditUsernameCheck({
        checking: false,
        result: {
          available: true,
          normalized: trimmed.toLowerCase(),
          reason: 'Es tu nombre actual (puedes ajustar mayúsculas/minúsculas).',
        },
      });
      return;
    }

    const localValidation = validateUsernameInput(trimmed);
    if (!localValidation.ok) {
      setEditUsernameCheck({
        checking: false,
        result: {
          available: false,
          normalized: localValidation.normalized,
          reason: localValidation.reason,
        },
      });
      return;
    }

    setEditUsernameCheck({ checking: true, result: null });
    editUsernameTimerRef.current = setTimeout(() => {
      void accountClient.checkUsernameAvailability(trimmed).then((res) => {
        setEditUsernameCheck({ checking: false, result: res });
      });
    }, 320);

    return () => {
      if (editUsernameTimerRef.current) {
        clearTimeout(editUsernameTimerRef.current);
      }
    };
  }, [
    isOpen,
    snapshot.isAuthenticated,
    snapshot.account,
    isEditingUsername,
    newUsernameInput,
  ]);

  if (!isOpen) return null;

  const stopKeyPropagation = (event: React.KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
  };

  const handleLoginSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setFeedback(null);
    if (!loginIdentifier.trim() || !loginPassword) {
      setFeedback({
        kind: 'error',
        text: 'Introduce tu correo o usuario y tu contraseña.',
      });
      return;
    }
    const result = await accountClient.login({
      identifier: loginIdentifier.trim(),
      password: loginPassword,
    });
    if (!result.ok) {
      setFeedback({ kind: 'error', text: result.message });
      return;
    }
    setLoginPassword('');
    setFeedback({ kind: 'success', text: result.message });
  };

  const handleRegisterSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setFeedback(null);

    const emailCheck = validateEmailAddress(regEmail);
    if (!emailCheck.ok) {
      setFeedback({
        kind: 'error',
        text: emailCheck.reason ?? 'Correo inválido.',
      });
      return;
    }
    const userCheck = validateUsernameInput(regUsername);
    if (!userCheck.ok) {
      setFeedback({
        kind: 'error',
        text: userCheck.reason ?? 'Nombre de usuario inválido.',
      });
      return;
    }
    const passCheck = validatePasswordStrength(regPassword);
    if (!passCheck.ok) {
      setFeedback({
        kind: 'error',
        text: passCheck.reason ?? 'Contraseña demasiado débil.',
      });
      return;
    }
    if (regPassword !== regConfirmPassword) {
      setFeedback({
        kind: 'error',
        text: 'Las contraseñas no coinciden.',
      });
      return;
    }

    const result = await accountClient.register({
      email: regEmail.trim(),
      username: regUsername.trim(),
      password: regPassword,
    });
    if (!result.ok) {
      setFeedback({ kind: 'error', text: result.message });
      return;
    }
    setRegPassword('');
    setRegConfirmPassword('');
    setFeedback({
      kind: 'success',
      text: result.previewCode
        ? `${result.message} Código de verificación generado en modo desarrollo.`
        : `${result.message} Revisa tu correo para verificar tu cuenta.`,
    });
  };

  const handleRequestReset = async (event: React.FormEvent) => {
    event.preventDefault();
    setFeedback(null);
    const emailCheck = validateEmailAddress(recoverEmail);
    if (!emailCheck.ok) {
      setFeedback({
        kind: 'error',
        text: emailCheck.reason ?? 'Introduce un correo válido.',
      });
      return;
    }
    const result = await accountClient.requestPasswordReset(
      recoverEmail.trim()
    );
    if (!result.ok) {
      setFeedback({ kind: 'error', text: result.message });
      return;
    }
    setRecoverRequested(true);
    setFeedback({ kind: 'info', text: result.message });
  };

  const handleConfirmReset = async (event: React.FormEvent) => {
    event.preventDefault();
    setFeedback(null);
    const passCheck = validatePasswordStrength(recoverNewPassword);
    if (!passCheck.ok) {
      setFeedback({
        kind: 'error',
        text: passCheck.reason ?? 'Contraseña inválida.',
      });
      return;
    }
    const result = await accountClient.confirmPasswordReset(
      recoverCode.trim(),
      recoverNewPassword
    );
    if (!result.ok) {
      setFeedback({ kind: 'error', text: result.message });
      return;
    }
    setRecoverCode('');
    setRecoverNewPassword('');
    setRecoverRequested(false);
    setActiveTab('LOGIN');
    setFeedback({ kind: 'success', text: result.message });
  };

  const handleVerifyEmail = async (event: React.FormEvent) => {
    event.preventDefault();
    setFeedback(null);
    const result = await accountClient.verifyEmail(verifyCodeInput.trim());
    if (!result.ok) {
      setFeedback({ kind: 'error', text: result.message });
      return;
    }
    setVerifyCodeInput('');
    setFeedback({ kind: 'success', text: result.message });
  };

  const handleResendVerification = async () => {
    setFeedback(null);
    const result = await accountClient.resendVerification();
    setFeedback({
      kind: result.ok ? 'info' : 'error',
      text: result.message,
    });
  };

  const handleSaveUsername = async (event: React.FormEvent) => {
    event.preventDefault();
    setFeedback(null);
    const result = await accountClient.updateUsername(newUsernameInput.trim());
    if (!result.ok) {
      setFeedback({ kind: 'error', text: result.message });
      return;
    }
    setIsEditingUsername(false);
    setFeedback({ kind: 'success', text: result.message });
  };

  const handleMigrateGuest = async () => {
    setFeedback(null);
    const result = await accountClient.migratePendingGuestProgress();
    setFeedback({
      kind: result.ok ? 'success' : 'error',
      text: result.message,
    });
  };

  const handleLogout = async () => {
    setFeedback(null);
    const result = await accountClient.logout();
    setFeedback({ kind: 'info', text: result.message });
  };

  const isConnectingStatus = !snapshot.initialized;
  const isUnreachable = snapshot.initialized && !snapshot.serverReachable;
  const isFirestoreActive =
    snapshot.serverReachable &&
    snapshot.firestoreConfigured &&
    snapshot.storageMode === 'FIRESTORE_ACTIVE';

  const persistenceStatusLabel = isConnectingStatus
    ? 'Conectando con backend...'
    : isUnreachable
      ? 'Sin conexión con backend'
      : isFirestoreActive
        ? 'Firebase Firestore conectado'
        : 'Memoria temporal (servidor local)';

  const sessionStatusLabel = (() => {
    if (!snapshot.isAuthenticated) {
      return 'Sesión: Invitado (inicia sesión para guardar progreso)';
    }
    switch (snapshot.syncState) {
      case 'SYNCING':
        return 'Sesión: Sincronizando progreso...';
      case 'SAVED':
        return 'Sesión: Guardado permanente en Firestore';
      case 'QUOTA_LIMIT':
        return 'Sesión: Límite diario Spark alcanzado';
      case 'ERROR':
        return 'Sesión: Error al sincronizar progreso';
      default:
        return isFirestoreActive
          ? 'Sesión: Conectada a Firestore'
          : 'Sesión: Guardado temporal en servidor';
    }
  })();

  const progress = snapshot.progress;
  const account = snapshot.account;
  const rankInfo = progress
    ? resolveAegisRankForReputation(progress.station.reputation)
    : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      data-gameplay-modal="true"
      aria-label="Cuenta de Piloto de Geometric Arena"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#02080d]/85 backdrop-blur-sm p-1.5 sm:p-4"
    >
      <SciFiPanel
        variant="modal"
        className="w-full max-w-2xl max-h-[95dvh] sm:max-h-[92dvh] overflow-y-auto touch-scroll-y scifi-scroll p-3 sm:p-6 text-slate-100"
      >
        {/* Cabecera */}
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-teal-500/30">
          <div className="flex items-start gap-3 min-w-0">
            <GreenBadgeIcon
              name={snapshot.isAuthenticated ? 'CHECK' : 'SHIELD'}
              tone={snapshot.isAuthenticated ? 'emerald' : 'cyan'}
              size={40}
              className="shrink-0 mt-0.5"
            />
            <div className="min-w-0">
              <div className="text-[11px] font-mono-tabular uppercase tracking-wider text-teal-300">
                {snapshot.isAuthenticated && account
                  ? `Cuenta Activa · @${account.username}`
                  : 'Sistema de Cuentas · Guardado Permanente'}
              </div>
              <h2 className="mt-0.5 text-lg sm:text-xl font-bold tracking-tight text-teal-50">
                {snapshot.isAuthenticated
                  ? 'Perfil de Piloto y Progreso'
                  : 'Acceso de Piloto'}
              </h2>
              <p className="mt-0.5 text-xs text-teal-200/80 font-mono-tabular">
                Backend: {snapshot.backendHostLabel} · {persistenceStatusLabel}
              </p>
              <p className="text-[11px] text-cyan-200/75 font-mono-tabular">
                {sessionStatusLabel}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar panel de cuenta"
            className="p-1 rounded-lg border border-teal-500/30 bg-[#05181c]/90 hover:border-teal-300/70 transition-all hover:scale-105 cursor-pointer shrink-0"
          >
            <GreenBadgeIcon name="CLOSE" tone="slate" size={24} />
          </button>
        </div>

        {/* Estado honesto de almacenamiento y conexión con el backend */}
        <div
          className={`mt-3 flex items-start justify-between gap-2.5 rounded-xl border px-3.5 py-2 text-xs ${
            isConnectingStatus
              ? 'border-cyan-400/35 bg-cyan-950/30 text-cyan-100'
              : isUnreachable
                ? 'border-rose-400/50 bg-rose-950/45 text-rose-100'
                : isFirestoreActive
                  ? 'border-emerald-400/45 bg-emerald-950/35 text-emerald-100'
                  : 'border-amber-400/40 bg-amber-950/35 text-amber-100'
          }`}
        >
          <div className="flex items-start gap-2.5 min-w-0">
            {isFirestoreActive ? (
              <Cloud className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
            ) : isConnectingStatus ? (
              <RefreshCw className="w-4 h-4 text-cyan-300 shrink-0 mt-0.5" />
            ) : (
              <CloudOff
                className={`w-4 h-4 shrink-0 mt-0.5 ${
                  isUnreachable ? 'text-rose-300' : 'text-amber-300'
                }`}
              />
            )}
            <div className="min-w-0 leading-relaxed">
              <span className="block font-semibold">
                {isConnectingStatus
                  ? `Verificando conexión con ${snapshot.backendHostLabel}...`
                  : isUnreachable
                    ? `No se pudo conectar con ${snapshot.backendHostLabel}`
                    : isFirestoreActive
                      ? `Firebase Firestore activo en ${snapshot.backendHostLabel}`
                      : `Persistencia temporal en ${snapshot.backendHostLabel}`}
              </span>
              <span className="block text-[11px] opacity-90 mt-0.5">
                {snapshot.persistenceNote}
              </span>
              {snapshot.lastSyncMessage && (
                <span className="block text-[11px] opacity-80 mt-0.5 font-mono-tabular">
                  {snapshot.lastSyncMessage}
                </span>
              )}
            </div>
          </div>
          {isUnreachable && (
            <button
              type="button"
              onClick={() => {
                void accountClient.fetchServiceStatus();
              }}
              className="shrink-0 rounded-lg border border-rose-300/50 bg-rose-900/40 px-2.5 py-1 text-[11px] font-mono-tabular font-semibold text-rose-100 hover:bg-rose-800/50 cursor-pointer"
            >
              Reintentar
            </button>
          )}
        </div>

        {/* Mensajes de error o confirmación */}
        {feedback && (
          <div
            role={feedback.kind === 'error' ? 'alert' : 'status'}
            className={`mt-3 flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs sm:text-sm ${
              feedback.kind === 'error'
                ? 'border-rose-400/55 bg-rose-950/65 text-rose-100'
                : feedback.kind === 'success'
                  ? 'border-emerald-400/55 bg-emerald-950/55 text-emerald-100'
                  : 'border-cyan-400/55 bg-cyan-950/55 text-cyan-100'
            }`}
          >
            {feedback.kind === 'error' ? (
              <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        {/* Banner de progreso de invitado pendiente */}
        {snapshot.pendingGuestMigration && (
          <div className="mt-3 rounded-xl border border-cyan-400/50 bg-cyan-950/40 p-3.5 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-cyan-100">
                <Upload className="w-4 h-4 text-cyan-300 shrink-0" />
                <span>Progreso de Invitado Detectado</span>
              </div>
              <span className="text-[11px] font-mono-tabular text-cyan-300">
                Nv. {snapshot.pendingGuestMigration.soloBestLevel ?? 1} ·{' '}
                {snapshot.pendingGuestMigration.parts ?? 0} Piezas ·{' '}
                {snapshot.pendingGuestMigration.modules ?? 0} Módulos
              </span>
            </div>
            <p className="text-xs text-cyan-100/80 leading-relaxed">
              {snapshot.isAuthenticated
                ? 'Puedes fusionar este progreso con tu cuenta ahora. Los datos temporales solo se limpiarán tras confirmación del servidor.'
                : 'Inicia sesión o crea una cuenta para conservar y migrar este progreso sin perderlo.'}
            </p>
            {snapshot.isAuthenticated && (
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <SciFiButton
                  size="sm"
                  tone="mint"
                  disabled={snapshot.isBusy}
                  onClick={handleMigrateGuest}
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Migrar a mi cuenta</span>
                </SciFiButton>
                <button
                  type="button"
                  onClick={() => accountClient.dismissGuestMigrationPrompt()}
                  className="text-xs text-teal-200/70 hover:text-teal-100 px-2 py-1 cursor-pointer"
                >
                  Descartar
                </button>
              </div>
            )}
          </div>
        )}

        {!snapshot.isAuthenticated ? (
          /* ===================== VISTA NO AUTENTICADA ===================== */
          <div className="mt-4 space-y-4">
            {/* Selector de pestañas */}
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('LOGIN');
                  setFeedback(null);
                }}
                className={`flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-bold transition-colors cursor-pointer ${
                  activeTab === 'LOGIN'
                    ? 'border-emerald-400/80 bg-emerald-950/60 text-emerald-100'
                    : 'border-teal-500/25 bg-[#030e12] text-teal-200/70 hover:border-teal-400/50'
                }`}
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Iniciar Sesión</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('REGISTER');
                  setFeedback(null);
                }}
                className={`flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-bold transition-colors cursor-pointer ${
                  activeTab === 'REGISTER'
                    ? 'border-cyan-400/80 bg-cyan-950/60 text-cyan-100'
                    : 'border-teal-500/25 bg-[#030e12] text-teal-200/70 hover:border-teal-400/50'
                }`}
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Crear Cuenta</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('RECOVER');
                  setFeedback(null);
                }}
                className={`flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-bold transition-colors cursor-pointer ${
                  activeTab === 'RECOVER'
                    ? 'border-amber-400/80 bg-amber-950/60 text-amber-100'
                    : 'border-teal-500/25 bg-[#030e12] text-teal-200/70 hover:border-teal-400/50'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Recuperar</span>
              </button>
            </div>

            {activeTab === 'LOGIN' && (
              <form
                onSubmit={handleLoginSubmit}
                className="rounded-xl border border-teal-500/30 bg-[#041418]/90 p-4 space-y-3"
              >
                <div>
                  <label
                    htmlFor="acc-login-id"
                    className="block text-[11px] font-mono-tabular uppercase tracking-wider text-teal-300/90 mb-1"
                  >
                    Correo electrónico o nombre de usuario
                  </label>
                  <input
                    id="acc-login-id"
                    type="text"
                    autoComplete="username"
                    value={loginIdentifier}
                    onChange={(e) => setLoginIdentifier(e.target.value)}
                    onKeyDown={stopKeyPropagation}
                    onKeyUp={stopKeyPropagation}
                    placeholder="piloto@correo.com o Comandante_Vega"
                    disabled={snapshot.isBusy}
                    className="w-full rounded-lg border border-teal-500/40 bg-[#030e12] px-3 py-2 text-sm text-teal-50 placeholder:text-teal-200/35 focus:border-teal-300 focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="acc-login-password"
                    className="block text-[11px] font-mono-tabular uppercase tracking-wider text-teal-300/90 mb-1"
                  >
                    Contraseña
                  </label>
                  <input
                    id="acc-login-password"
                    type="password"
                    autoComplete="current-password"
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    onKeyDown={stopKeyPropagation}
                    onKeyUp={stopKeyPropagation}
                    placeholder="Tu contraseña"
                    disabled={snapshot.isBusy}
                    className="w-full rounded-lg border border-teal-500/40 bg-[#030e12] px-3 py-2 text-sm text-teal-50 placeholder:text-teal-200/35 focus:border-teal-300 focus:outline-none"
                  />
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setActiveTab('RECOVER')}
                    className="text-xs text-cyan-300 hover:text-cyan-200 text-left cursor-pointer"
                  >
                    ¿Olvidaste tu contraseña?
                  </button>
                  <SciFiButton
                    type="submit"
                    tone="mint"
                    size="md"
                    disabled={snapshot.isBusy}
                  >
                    <LogIn className="w-4 h-4" />
                    <span>
                      {snapshot.isBusy ? 'Verificando...' : 'Entrar a mi Cuenta'}
                    </span>
                  </SciFiButton>
                </div>
              </form>
            )}

            {activeTab === 'REGISTER' && (
              <form
                onSubmit={handleRegisterSubmit}
                className="rounded-xl border border-teal-500/30 bg-[#041418]/90 p-4 space-y-3"
              >
                <div>
                  <label
                    htmlFor="acc-reg-username"
                    className="block text-[11px] font-mono-tabular uppercase tracking-wider text-teal-300/90 mb-1"
                  >
                    Nombre de usuario único ({USERNAME_MIN_LENGTH}-
                    {USERNAME_MAX_LENGTH} caracteres)
                  </label>
                  <input
                    id="acc-reg-username"
                    type="text"
                    autoComplete="username"
                    maxLength={USERNAME_MAX_LENGTH}
                    value={regUsername}
                    onChange={(e) => setRegUsername(e.target.value)}
                    onKeyDown={stopKeyPropagation}
                    onKeyUp={stopKeyPropagation}
                    placeholder="Ej. Vega_Prime"
                    disabled={snapshot.isBusy}
                    className="w-full rounded-lg border border-teal-500/40 bg-[#030e12] px-3 py-2 text-sm text-teal-50 placeholder:text-teal-200/35 focus:border-cyan-300 focus:outline-none"
                  />
                  <div className="mt-1 min-h-[16px] text-[11px] font-mono-tabular">
                    {usernameCheck.checking ? (
                      <span className="text-cyan-300">
                        Comprobando disponibilidad...
                      </span>
                    ) : usernameCheck.result ? (
                      usernameCheck.result.available ? (
                        <span className="text-emerald-300 inline-flex items-center gap-1">
                          <Check className="w-3.5 h-3.5" />
                          Disponible: @{regUsername.trim()}
                        </span>
                      ) : (
                        <span className="text-rose-300">
                          {usernameCheck.result.reason ??
                            'Nombre no disponible.'}
                        </span>
                      )
                    ) : (
                      <span className="text-teal-200/55">
                        Letras, números, guion (-) y guion bajo (_). Visible en
                        partidas online.
                      </span>
                    )}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="acc-reg-email"
                    className="block text-[11px] font-mono-tabular uppercase tracking-wider text-teal-300/90 mb-1"
                  >
                    Correo electrónico
                  </label>
                  <input
                    id="acc-reg-email"
                    type="email"
                    autoComplete="email"
                    value={regEmail}
                    onChange={(e) => setRegEmail(e.target.value)}
                    onKeyDown={stopKeyPropagation}
                    onKeyUp={stopKeyPropagation}
                    placeholder="piloto@correo.com"
                    disabled={snapshot.isBusy}
                    className="w-full rounded-lg border border-teal-500/40 bg-[#030e12] px-3 py-2 text-sm text-teal-50 placeholder:text-teal-200/35 focus:border-cyan-300 focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="acc-reg-password"
                      className="block text-[11px] font-mono-tabular uppercase tracking-wider text-teal-300/90 mb-1"
                    >
                      Contraseña (mín. {PASSWORD_MIN_LENGTH})
                    </label>
                    <input
                      id="acc-reg-password"
                      type="password"
                      autoComplete="new-password"
                      value={regPassword}
                      onChange={(e) => setRegPassword(e.target.value)}
                      onKeyDown={stopKeyPropagation}
                      onKeyUp={stopKeyPropagation}
                      placeholder="Letras y números"
                      disabled={snapshot.isBusy}
                      className="w-full rounded-lg border border-teal-500/40 bg-[#030e12] px-3 py-2 text-sm text-teal-50 placeholder:text-teal-200/35 focus:border-cyan-300 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="acc-reg-confirm"
                      className="block text-[11px] font-mono-tabular uppercase tracking-wider text-teal-300/90 mb-1"
                    >
                      Confirmar contraseña
                    </label>
                    <input
                      id="acc-reg-confirm"
                      type="password"
                      autoComplete="new-password"
                      value={regConfirmPassword}
                      onChange={(e) => setRegConfirmPassword(e.target.value)}
                      onKeyDown={stopKeyPropagation}
                      onKeyUp={stopKeyPropagation}
                      placeholder="Repite la contraseña"
                      disabled={snapshot.isBusy}
                      className="w-full rounded-lg border border-teal-500/40 bg-[#030e12] px-3 py-2 text-sm text-teal-50 placeholder:text-teal-200/35 focus:border-cyan-300 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex justify-end pt-1">
                  <SciFiButton
                    type="submit"
                    tone="amber"
                    size="md"
                    disabled={
                      snapshot.isBusy ||
                      usernameCheck.checking ||
                      (usernameCheck.result !== null &&
                        !usernameCheck.result.available)
                    }
                  >
                    <UserPlus className="w-4 h-4" />
                    <span>
                      {snapshot.isBusy
                        ? 'Creando cuenta...'
                        : 'Crear Cuenta de Piloto'}
                    </span>
                  </SciFiButton>
                </div>
              </form>
            )}

            {activeTab === 'RECOVER' && (
              <div className="rounded-xl border border-teal-500/30 bg-[#041418]/90 p-4 space-y-4">
                <form onSubmit={handleRequestReset} className="space-y-2.5">
                  <label
                    htmlFor="acc-rec-email"
                    className="block text-[11px] font-mono-tabular uppercase tracking-wider text-teal-300/90"
                  >
                    1. Solicitar código de recuperación
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      id="acc-rec-email"
                      type="email"
                      value={recoverEmail}
                      onChange={(e) => setRecoverEmail(e.target.value)}
                      onKeyDown={stopKeyPropagation}
                      onKeyUp={stopKeyPropagation}
                      placeholder="tu@correo.com"
                      disabled={snapshot.isBusy}
                      className="flex-1 rounded-lg border border-teal-500/40 bg-[#030e12] px-3 py-2 text-sm text-teal-50 placeholder:text-teal-200/35 focus:border-amber-300 focus:outline-none"
                    />
                    <SciFiButton
                      type="submit"
                      tone="amber"
                      size="sm"
                      disabled={snapshot.isBusy}
                    >
                      <span>Enviar código</span>
                    </SciFiButton>
                  </div>
                </form>

                {snapshot.latestResetPreviewCode && (
                  <div className="rounded-lg border border-amber-400/50 bg-amber-950/40 px-3 py-2 text-xs font-mono-tabular text-amber-100">
                    Modo sin SMTP activo · Código de recuperación:{' '}
                    <strong className="select-all text-amber-200">
                      {snapshot.latestResetPreviewCode}
                    </strong>
                  </div>
                )}

                <form
                  onSubmit={handleConfirmReset}
                  className="space-y-2.5 pt-3 border-t border-teal-500/20"
                >
                  <div className="text-[11px] font-mono-tabular uppercase tracking-wider text-teal-300/90">
                    2. Establecer nueva contraseña{' '}
                    {recoverRequested ? '(código enviado)' : ''}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      value={recoverCode}
                      onChange={(e) => setRecoverCode(e.target.value)}
                      onKeyDown={stopKeyPropagation}
                      onKeyUp={stopKeyPropagation}
                      placeholder="Código recibido"
                      disabled={snapshot.isBusy}
                      className="rounded-lg border border-teal-500/40 bg-[#030e12] px-3 py-2 text-sm font-mono-tabular text-teal-50 placeholder:text-teal-200/35 focus:border-amber-300 focus:outline-none"
                    />
                    <input
                      type="password"
                      value={recoverNewPassword}
                      onChange={(e) => setRecoverNewPassword(e.target.value)}
                      onKeyDown={stopKeyPropagation}
                      onKeyUp={stopKeyPropagation}
                      placeholder="Nueva contraseña (mín. 8)"
                      disabled={snapshot.isBusy}
                      className="rounded-lg border border-teal-500/40 bg-[#030e12] px-3 py-2 text-sm text-teal-50 placeholder:text-teal-200/35 focus:border-amber-300 focus:outline-none"
                    />
                  </div>
                  <div className="flex justify-end">
                    <SciFiButton
                      type="submit"
                      tone="mint"
                      size="sm"
                      disabled={
                        snapshot.isBusy ||
                        !recoverCode.trim() ||
                        !recoverNewPassword
                      }
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>Confirmar cambio</span>
                    </SciFiButton>
                  </div>
                </form>
              </div>
            )}

            {/* Pie: continuar como invitado */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-teal-500/20 text-xs text-teal-200/75">
              <span>
                Sin cuenta puedes jugar Solo u Online como Invitado (sin
                guardado permanente).
              </span>
              <SciFiButton size="sm" tone="mint" onClick={onClose}>
                <span>Continuar como Invitado</span>
              </SciFiButton>
            </div>
          </div>
        ) : (
          /* ===================== VISTA PERFIL AUTENTICADO ===================== */
          account &&
          progress && (
            <div className="mt-4 space-y-4">
              {/* Identidad de cuenta */}
              <div className="rounded-xl border border-teal-500/35 bg-[#041418]/90 p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <UserCheck className="w-4 h-4 text-emerald-300 shrink-0" />
                      <span className="text-base font-extrabold text-teal-50">
                        @{account.username}
                      </span>
                      {account.emailVerified ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-mono-tabular text-emerald-300">
                          <ShieldCheck className="w-3.5 h-3.5" />
                          Correo verificado
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] font-mono-tabular text-amber-300">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          Verificación pendiente
                        </span>
                      )}
                    </div>
                    <div className="text-xs font-mono-tabular text-teal-200/75">
                      {account.email} · Último acceso:{' '}
                      {formatTimestamp(account.lastLoginAtMs)}
                    </div>
                    <div className="text-[11px] font-mono-tabular text-teal-300/70">
                      Creada: {formatTimestamp(account.createdAtMs)} · Revisión
                      de guardado #{progress.saveRevision} · Actualizado:{' '}
                      {formatTimestamp(progress.updatedAtMs)}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <SciFiButton
                      size="sm"
                      tone="mint"
                      disabled={snapshot.isBusy}
                      onClick={() => {
                        setIsEditingUsername((prev) => !prev);
                        setNewUsernameInput(account.username);
                      }}
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Usuario</span>
                    </SciFiButton>
                    <SciFiButton
                      size="sm"
                      tone="mint"
                      disabled={
                        snapshot.isBusy || snapshot.syncState === 'SYNCING'
                      }
                      onClick={() => {
                        void accountClient.refreshProfile();
                      }}
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Sincronizar</span>
                    </SciFiButton>
                  </div>
                </div>

                {/* Editor de nombre de usuario */}
                {isEditingUsername && (
                  <form
                    onSubmit={handleSaveUsername}
                    className="pt-3 border-t border-teal-500/20 space-y-2"
                  >
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        maxLength={USERNAME_MAX_LENGTH}
                        value={newUsernameInput}
                        onChange={(e) => setNewUsernameInput(e.target.value)}
                        onKeyDown={stopKeyPropagation}
                        onKeyUp={stopKeyPropagation}
                        className="flex-1 rounded-lg border border-teal-500/40 bg-[#030e12] px-3 py-1.5 text-sm text-teal-50 focus:border-cyan-300 focus:outline-none"
                      />
                      <SciFiButton
                        type="submit"
                        tone="amber"
                        size="sm"
                        disabled={
                          snapshot.isBusy ||
                          editUsernameCheck.checking ||
                          (editUsernameCheck.result !== null &&
                            !editUsernameCheck.result.available)
                        }
                      >
                        <span>Guardar usuario</span>
                      </SciFiButton>
                    </div>
                    {editUsernameCheck.checking ? (
                      <div className="text-[11px] font-mono-tabular text-cyan-300">
                        Comprobando disponibilidad...
                      </div>
                    ) : (
                      editUsernameCheck.result && (
                        <div
                          className={`text-[11px] font-mono-tabular ${
                            editUsernameCheck.result.available
                              ? 'text-emerald-300'
                              : 'text-rose-300'
                          }`}
                        >
                          {editUsernameCheck.result.available
                            ? editUsernameCheck.result.reason ??
                              `Disponible: @${newUsernameInput.trim()}`
                            : editUsernameCheck.result.reason ??
                              'No disponible.'}
                        </div>
                      )
                    )}
                  </form>
                )}

                {/* Verificación de correo si está pendiente */}
                {!account.emailVerified && (
                  <form
                    onSubmit={handleVerifyEmail}
                    className="pt-3 border-t border-teal-500/20 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-amber-200">
                      <span className="inline-flex items-center gap-1.5 font-semibold">
                        <MailCheck className="w-4 h-4" />
                        <span>Verificar correo electrónico</span>
                      </span>
                      <button
                        type="button"
                        onClick={handleResendVerification}
                        disabled={snapshot.isBusy}
                        className="text-[11px] font-mono-tabular text-cyan-300 hover:text-cyan-200 underline cursor-pointer"
                      >
                        Reenviar código
                      </button>
                    </div>
                    {snapshot.latestVerificationPreviewCode && (
                      <div className="rounded-lg border border-amber-400/45 bg-amber-950/40 px-2.5 py-1.5 text-[11px] font-mono-tabular text-amber-100">
                        Modo desarrollo (sin SMTP) · Código:{' '}
                        <strong className="select-all text-amber-200">
                          {snapshot.latestVerificationPreviewCode}
                        </strong>
                      </div>
                    )}
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={verifyCodeInput}
                        onChange={(e) => setVerifyCodeInput(e.target.value)}
                        onKeyDown={stopKeyPropagation}
                        onKeyUp={stopKeyPropagation}
                        placeholder="Pega tu código de verificación"
                        disabled={snapshot.isBusy}
                        className="flex-1 rounded-lg border border-teal-500/40 bg-[#030e12] px-3 py-1.5 text-xs font-mono-tabular text-teal-50 placeholder:text-teal-200/35 focus:border-emerald-300 focus:outline-none"
                      />
                      <SciFiButton
                        type="submit"
                        tone="mint"
                        size="sm"
                        disabled={snapshot.isBusy || !verifyCodeInput.trim()}
                      >
                        <span>Verificar</span>
                      </SciFiButton>
                    </div>
                  </form>
                )}
              </div>

              {/* Resumen de progresión guardada */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="rounded-xl border border-teal-500/30 bg-[#05181e]/85 p-3">
                  <div className="text-[10px] font-mono-tabular uppercase tracking-wider text-teal-300/80">
                    Nave y Nivel
                  </div>
                  <div className="mt-1 text-lg font-extrabold font-mono-tabular text-teal-50">
                    Nv. {progress.ship.level}
                  </div>
                  <div className="text-[11px] font-mono-tabular text-cyan-300 truncate">
                    {progress.ship.unlockedEvolutionIds.length} evoluciones
                  </div>
                </div>

                <div className="rounded-xl border border-teal-500/30 bg-[#05181e]/85 p-3">
                  <div className="text-[10px] font-mono-tabular uppercase tracking-wider text-teal-300/80">
                    Recursos
                  </div>
                  <div className="mt-1 text-lg font-extrabold font-mono-tabular text-amber-200">
                    {progress.resources.parts} P
                  </div>
                  <div className="text-[11px] font-mono-tabular text-emerald-300">
                    {progress.resources.modules} Mód ·{' '}
                    {progress.resources.medkitsCount} Bot.
                  </div>
                </div>

                <div className="rounded-xl border border-teal-500/30 bg-[#05181e]/85 p-3">
                  <div className="text-[10px] font-mono-tabular uppercase tracking-wider text-teal-300/80">
                    Rango Aegis-Hex
                  </div>
                  <div className="mt-1 text-sm font-extrabold text-cyan-100 truncate">
                    {rankInfo?.currentRank.name ?? 'Recluta'}
                  </div>
                  <div className="text-[11px] font-mono-tabular text-teal-300">
                    {progress.station.reputation} Rep ·{' '}
                    {progress.station.completedMissionsCount} Mis.
                  </div>
                </div>

                <div className="rounded-xl border border-teal-500/30 bg-[#05181e]/85 p-3">
                  <div className="text-[10px] font-mono-tabular uppercase tracking-wider text-teal-300/80">
                    Récords
                  </div>
                  <div className="mt-1 text-sm font-extrabold font-mono-tabular text-teal-50">
                    Solo Nv. {progress.stats.soloBestLevel}
                  </div>
                  <div className="text-[11px] font-mono-tabular text-teal-300">
                    {progress.stats.onlineEnemiesDefeated +
                      progress.stats.onlineGroundEnemiesDefeated}{' '}
                    bajas online
                  </div>
                </div>
              </div>

              {/* Resumen PvP 1 vs 1: Estelas y Puntos de victoria */}
              <div
                className="grid grid-cols-1 sm:grid-cols-3 gap-2.5"
                data-testid="account-pvp-summary"
              >
                <div className="rounded-xl border border-amber-400/45 bg-amber-950/25 p-3">
                  <div className="text-[10px] font-mono-tabular uppercase tracking-wider text-amber-300 font-bold">
                    Estelas (Moneda PvP)
                  </div>
                  <div
                    className="mt-1 text-xl font-extrabold font-mono-tabular text-amber-200"
                    data-testid="account-estelas-balance"
                  >
                    {progress.resources.estelas ?? 0}
                  </div>
                  <div className="text-[11px] font-mono-tabular text-amber-100/70">
                    Total ganadas: {progress.pvp?.totalEstelasEarned ?? 0}
                  </div>
                </div>

                <div className="rounded-xl border border-cyan-400/45 bg-cyan-950/25 p-3">
                  <div className="text-[10px] font-mono-tabular uppercase tracking-wider text-cyan-300 font-bold">
                    Puntos de victoria
                  </div>
                  <div
                    className="mt-1 text-xl font-extrabold font-mono-tabular text-cyan-100"
                    data-testid="account-victory-points"
                  >
                    {progress.pvp?.victoryPoints ?? 0}
                  </div>
                  <div className="text-[11px] font-mono-tabular text-cyan-200/75">
                    Partidas PvP: {progress.pvp?.matchesPlayed ?? 0}
                  </div>
                </div>

                <div className="rounded-xl border border-rose-400/35 bg-rose-950/20 p-3">
                  <div className="text-[10px] font-mono-tabular uppercase tracking-wider text-rose-300 font-bold">
                    Historial PvP 1v1
                  </div>
                  <div className="mt-1 text-sm font-extrabold font-mono-tabular text-teal-50">
                    {progress.pvp?.wins ?? 0}V · {progress.pvp?.losses ?? 0}D ·{' '}
                    {progress.pvp?.draws ?? 0}E
                  </div>
                  <div className="text-[11px] font-mono-tabular text-rose-200/75">
                    {progress.pvp?.kills ?? 0} eliminaciones ·{' '}
                    {progress.pvp?.deaths ?? 0} bajas
                  </div>
                </div>
              </div>

              {/* Detalle compacto de equipamiento y estadísticas */}
              <div className="rounded-xl border border-teal-500/25 bg-[#031014]/85 px-3.5 py-2.5 text-[11px] font-mono-tabular text-teal-200/80 flex flex-wrap items-center justify-between gap-2">
                <span>
                  Habilidades: {progress.equipment.purchasedSkillIds.length} ·
                  Equipo piloto: {progress.equipment.unlockedPilotEquipment.length} ·
                  Investigaciones: {progress.resources.completedResearchIds.length}
                </span>
                <span>
                  Operaciones: {progress.station.completedOperationsCount} ·
                  Contratos: {progress.station.completedContractsCount}
                </span>
              </div>

              {/* Acciones inferiores */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-teal-500/20">
                <SciFiButton
                  size="sm"
                  tone="rose"
                  disabled={snapshot.isBusy}
                  onClick={handleLogout}
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Cerrar Sesión</span>
                </SciFiButton>
                <SciFiButton size="sm" tone="mint" onClick={onClose}>
                  <span>Volver al Juego</span>
                </SciFiButton>
              </div>
            </div>
          )
        )}
      </SciFiPanel>
    </div>
  );
};
