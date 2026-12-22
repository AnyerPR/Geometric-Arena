import React, { useState } from 'react';
import { Check, Download, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { SciFiButton, SciFiPanel } from './SciFiUiKit';

interface PWAInstallButtonProps {
  /** 'header' solo se muestra si es instalable (Chromium o iOS); 'settings' muestra también tarjeta con vista previa del ícono */
  readonly variant?: 'header' | 'settings';
  readonly className?: string;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'header',
  className = '',
}) => {
  const { canNativeInstall, isInstallable, isInstalled, isIOS, promptInstall } =
    usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);

  const handleInstallClick = async () => {
    if (canNativeInstall) {
      await promptInstall();
      return;
    }
    setShowGuideModal(true);
  };

  if (variant === 'header') {
    if (isInstalled || !isInstallable) return null;

    return (
      <>
        <SciFiButton
          size="sm"
          tone="mint"
          onClick={() => void handleInstallClick()}
          className={`w-full sm:w-auto ${className}`}
          data-testid="pwa-install-header-btn"
          title="Instalar Geometric Arena en tu PC o móvil"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span>Instalar App</span>
        </SciFiButton>
        {showGuideModal && (
          <PWAInstallGuideModal
            isIOS={isIOS}
            onClose={() => setShowGuideModal(false)}
          />
        )}
      </>
    );
  }

  // Variante completa para el modal de Configuración y Controles
  return (
    <>
      <div
        className={`rounded-xl border border-cyan-400/35 bg-[#05161c]/90 p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${className}`}
        data-testid="pwa-settings-card"
      >
        <div className="flex items-center gap-3 min-w-0">
          <img
            src="/pwa-192x192.png"
            alt="Ícono de Geometric Arena"
            className="w-11 h-11 rounded-xl border border-cyan-400/45 shadow-md shrink-0 object-cover bg-[#070b14]"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-cyan-200">
              <Smartphone className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
              <span>App Instalable (PC y Móvil)</span>
            </div>
            <p className="text-[11px] text-teal-100/75 mt-0.5 leading-snug">
              {isInstalled
                ? 'Geometric Arena ya se está ejecutando como aplicación instalada.'
                : 'Descarga el acceso directo en pantalla de inicio o escritorio con el ícono oficial.'}
            </p>
          </div>
        </div>

        {isInstalled ? (
          <span className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-emerald-400/45 bg-emerald-950/60 text-[11px] font-mono-tabular font-bold text-emerald-200 shrink-0">
            <Check className="w-3.5 h-3.5" />
            <span>Instalada</span>
          </span>
        ) : (
          <SciFiButton
            size="sm"
            tone="mint"
            onClick={() => void handleInstallClick()}
            className="shrink-0 w-full sm:w-auto"
            data-testid="pwa-install-settings-btn"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{canNativeInstall ? 'Instalar ahora' : 'Cómo instalar'}</span>
          </SciFiButton>
        )}
      </div>

      {showGuideModal && (
        <PWAInstallGuideModal
          isIOS={isIOS}
          onClose={() => setShowGuideModal(false)}
        />
      )}
    </>
  );
};

interface PWAInstallGuideModalProps {
  readonly isIOS: boolean;
  readonly onClose: () => void;
}

const PWAInstallGuideModal: React.FC<PWAInstallGuideModalProps> = ({
  isIOS,
  onClose,
}) => {
  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Instalar Geometric Arena como aplicación"
    >
      <SciFiPanel
        variant="modal"
        className="w-full max-w-sm p-5 space-y-4 text-left"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <img
              src="/pwa-192x192.png"
              alt="Geometric Arena"
              className="w-12 h-12 rounded-xl border border-cyan-400/50 shadow-lg bg-[#070b14]"
            />
            <div>
              <h3 className="text-sm font-bold text-teal-50">
                Instalar Geometric Arena
              </h3>
              <p className="text-[11px] text-teal-200/75">
                Pantalla completa en PC y móvil
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar instrucciones de instalación"
            className="p-1 rounded-lg text-slate-300 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {isIOS ? (
          <ol className="space-y-2.5 text-xs text-teal-100/90 leading-relaxed">
            <li className="flex items-start gap-2">
              <span className="font-mono-tabular font-bold text-cyan-300">
                1.
              </span>
              <span>
                Toca el botón{' '}
                <strong className="inline-flex items-center gap-1 text-white">
                  Compartir <Share className="w-3.5 h-3.5 inline" />
                </strong>{' '}
                en la barra de Safari.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="font-mono-tabular font-bold text-cyan-300">
                2.
              </span>
              <span>
                Selecciona <strong className="text-white">Añadir a pantalla de inicio</strong>.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="font-mono-tabular font-bold text-cyan-300">
                3.
              </span>
              <span>
                Pulsa <strong className="text-white">Añadir</strong> para guardar el acceso directo con su ícono.
              </span>
            </li>
          </ol>
        ) : (
          <ol className="space-y-2.5 text-xs text-teal-100/90 leading-relaxed">
            <li className="flex items-start gap-2">
              <span className="font-mono-tabular font-bold text-cyan-300">
                1.
              </span>
              <span>
                En <strong className="text-white">PC (Chrome / Edge)</strong>, haz clic en el ícono de{' '}
                <strong className="text-white">Instalar</strong> en la barra de direcciones o en el menú ⋮ →{' '}
                <em>Instalar Geometric Arena</em>.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="font-mono-tabular font-bold text-cyan-300">
                2.
              </span>
              <span>
                En <strong className="text-white">Android</strong>, abre el menú ⋮ del navegador y pulsa{' '}
                <strong className="text-white">Instalar aplicación</strong> o{' '}
                <em>Añadir a pantalla de inicio</em>.
              </span>
            </li>
          </ol>
        )}

        <SciFiButton
          size="sm"
          tone="mint"
          onClick={onClose}
          className="w-full"
        >
          Entendido
        </SciFiButton>
      </SciFiPanel>
    </div>
  );
};
