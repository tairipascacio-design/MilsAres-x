import React, { useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { ShieldAlert, Lock, Crosshair, AlertTriangle, LogIn } from 'lucide-react';
import { auth, googleProvider } from '../firebase';

interface AuthGateProps {
  authReady: boolean;
}

export const AuthGate: React.FC<AuthGateProps> = ({ authReady }) => {
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: any) {
      const code = String(err?.code || '');
      if (code === 'auth/popup-closed-by-user') {
        setAuthError('Inicio de sesión cancelado antes de completar la autenticación con Google.');
      } else if (code === 'auth/popup-blocked') {
        setAuthError('El navegador bloqueó la ventana emergente de Google. Permite popups para continuar.');
      } else {
        setAuthError(err?.message || 'No se pudo autenticar con Google OAuth.');
      }
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-[#04070b] text-slate-100 flex items-center justify-center p-4 font-mono-military relative overflow-hidden">
      <div className="fixed inset-0 scanlines pointer-events-none opacity-25" />

      <div className="relative z-10 w-full max-w-md bg-[#070d14] border-2 border-cyan-500/60 rounded-lg tactical-box p-6 shadow-[0_0_40px_rgba(6,182,212,0.22)] space-y-5">
        <div className="flex items-center gap-3 border-b border-cyan-900/60 pb-4">
          <div className="w-11 h-11 rounded bg-cyan-950/80 border border-cyan-500/60 flex items-center justify-center shadow-[0_0_12px_rgba(6,182,212,0.3)] shrink-0">
            <Crosshair className="w-6 h-6 text-cyan-400 animate-spin" style={{ animationDuration: '14s' }} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="font-warfare text-lg font-bold tracking-widest text-white uppercase">
                ARES-X TERMINAL
              </h1>
              <span className="text-[9px] px-1.5 py-0.5 rounded bg-cyan-950 border border-cyan-500/50 text-cyan-300 font-bold uppercase">
                ACCESO PRIVADO
              </span>
            </div>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Web3 Futures Combat Terminal · Hyperliquid L1
            </p>
          </div>
        </div>

        {!authReady ? (
          <div className="py-8 flex flex-col items-center justify-center gap-3 text-center">
            <div className="w-7 h-7 border-2 border-cyan-400 border-t-transparent rounded-full animate-spin" />
            <p className="text-xs text-cyan-300 tracking-wider uppercase">
              Verificando sesión segura...
            </p>
          </div>
        ) : (
          <>
            <div className="bg-black/60 border border-slate-800 rounded p-3.5 space-y-2 text-xs">
              <div className="flex items-center gap-2 text-cyan-300 font-bold uppercase text-[11px]">
                <Lock className="w-4 h-4 text-cyan-400 shrink-0" />
                <span>Autenticación Obligatoria con Google</span>
              </div>
              <p className="text-[11px] text-slate-300 leading-relaxed">
                Cada operador cuenta con una bóveda aislada por su cuenta de Google. Al iniciar sesión, tu terminal arranca desconectada (<strong className="text-white">$0.00 USDC</strong>) hasta que vincules tu propia wallet y API Key de Hyperliquid L1.
              </p>
              <div className="flex items-center gap-1.5 text-[10px] text-emerald-300 pt-1">
                <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                <span>Sin claves compartidas · Aislamiento estricto por usuario</span>
              </div>
            </div>

            {authError && (
              <div className="p-2.5 rounded bg-rose-950/80 border border-rose-500 text-rose-200 text-[11px] flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span>{authError}</span>
              </div>
            )}

            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={signingIn}
              className="w-full py-3 px-4 rounded bg-gradient-to-r from-cyan-600 to-teal-600 hover:from-cyan-500 hover:to-teal-500 disabled:opacity-50 text-white font-warfare font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-[0_0_18px_rgba(6,182,212,0.35)] cursor-pointer transition-all"
            >
              <LogIn className="w-4 h-4" />
              <span>{signingIn ? 'ABRIENDO GOOGLE OAUTH...' : 'INICIAR SESIÓN CON GOOGLE'}</span>
            </button>
          </>
        )}
      </div>
    </div>
  );
};
