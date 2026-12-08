import React, { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Error inesperado en la terminal táctil.',
    };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('ARES-X ErrorBoundary caught:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#04070b] text-slate-100 flex items-center justify-center p-4 font-mono-military">
          <div className="max-w-md w-full bg-[#070d14] border-2 border-rose-500/70 rounded-lg p-6 space-y-4 shadow-[0_0_30px_rgba(244,63,94,0.2)]">
            <div className="flex items-center gap-2 text-rose-400">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h2 className="font-warfare text-base font-bold uppercase tracking-wider">
                Fallo en Subsistema ARES-X
              </h2>
            </div>
            <p className="text-xs text-slate-300 break-words bg-black/60 p-3 rounded border border-slate-800">
              {this.state.errorMessage}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full py-2.5 rounded bg-cyan-600 hover:bg-cyan-500 text-white font-warfare font-bold text-xs uppercase flex items-center justify-center gap-2 cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>REINICIAR TERMINAL</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
