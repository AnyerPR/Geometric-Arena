import React from 'react';

interface AppErrorBoundaryProps {
  readonly children: React.ReactNode;
}

interface AppErrorBoundaryState {
  readonly hasError: boolean;
  readonly errorMessage: string;
}

/**
 * Límite de errores global para evitar que una excepción inesperada en React
 * desmonte la aplicación y deje una pantalla negra sin salida en móvil o PC.
 */
export class AppErrorBoundary extends React.Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  public constructor(props: AppErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
    };
  }

  public static getDerivedStateFromError(error: unknown): AppErrorBoundaryState {
    const message =
      error instanceof Error
        ? error.message
        : typeof error === 'string'
          ? error
          : 'Error inesperado en la interfaz.';
    return {
      hasError: true,
      errorMessage: message,
    };
  }

  public componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    console.error('[GeometricArena] Error de interfaz capturado:', error, info);
  }

  private handleReload = (): void => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  private handleRecover = (): void => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  public render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#040d10] text-teal-50 p-4 select-none">
        <div className="w-full max-w-md rounded-2xl border border-teal-400/45 bg-[#06181e]/95 p-5 shadow-2xl space-y-4">
          <div className="space-y-1">
            <h1 className="text-lg font-bold text-rose-300">
              Se interrumpió la pantalla de partida
            </h1>
            <p className="text-xs text-teal-100/80 leading-relaxed">
              Detectamos un error inesperado en la interfaz. Puedes reintentar
              volver a la partida o recargar Geometric Arena sin perder tu
              progreso guardado.
            </p>
          </div>
          {this.state.errorMessage && (
            <div className="rounded-lg border border-rose-500/35 bg-rose-950/35 px-3 py-2 text-[11px] font-mono text-rose-200 break-words">
              {this.state.errorMessage}
            </div>
          )}
          <div className="flex flex-col sm:flex-row gap-2">
            <button
              type="button"
              onClick={this.handleRecover}
              className="flex-1 min-h-[44px] rounded-xl border border-teal-400/70 bg-teal-900/70 hover:bg-teal-800/80 px-4 py-2 text-xs font-bold text-teal-50 cursor-pointer"
            >
              Reintentar interfaz
            </button>
            <button
              type="button"
              onClick={this.handleReload}
              className="flex-1 min-h-[44px] rounded-xl border border-amber-400/70 bg-amber-900/60 hover:bg-amber-800/75 px-4 py-2 text-xs font-bold text-amber-100 cursor-pointer"
            >
              Recargar juego
            </button>
          </div>
        </div>
      </div>
    );
  }
}
