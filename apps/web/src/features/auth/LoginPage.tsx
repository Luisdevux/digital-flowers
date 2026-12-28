import type { UserPublicDto } from '@digital-flowers/domain';
import { Eye, EyeOff, Flower2, Lock, Sparkles, UserPlus } from 'lucide-react';
import { type SubmitEvent, useEffect, useState } from 'react';
import { apiClient, ApiClientError } from '../../core/api-client';
import { webConfig } from '../../core/config';

export interface LoginPageProps {
  readonly onAuthenticated: (user: UserPublicDto) => void;
}

const GOOGLE_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  google_cancelled: 'Login com Google cancelado.',
  google_state_invalid: 'Sessão de autenticação expirada. Tente entrar com o Google novamente.',
  google_invalid_request: 'Requisição de autenticação do Google inválida.',
  google_failed: 'Não foi possível autenticar com o Google. Tente novamente.',
};

function GoogleIcon() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}

export function LoginPage({ onAuthenticated }: LoginPageProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [registrationEnabled, setRegistrationEnabled] = useState(false);

  useEffect(() => {
    // Check OAuth error callback param and clean URL
    const params = new URLSearchParams(window.location.search);
    const authError = params.get('authError');
    if (authError !== null) {
      setError(GOOGLE_ERROR_MESSAGES[authError] ?? GOOGLE_ERROR_MESSAGES['google_failed'] ?? null);
      params.delete('authError');
      const nextUrl = params.toString()
        ? `${window.location.pathname}?${params.toString()}`
        : window.location.pathname;
      window.history.replaceState({}, '', nextUrl);
    }

    let cancelled = false;
    apiClient
      .authProviders()
      .then((info) => {
        if (cancelled) return;
        setGoogleEnabled(info.googleEnabled);
        setRegistrationEnabled(info.registrationEnabled);
      })
      .catch(() => {
        // Keep defaults
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const handleSubmit = async (event: SubmitEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const user =
        mode === 'register'
          ? await apiClient.register(email.trim(), displayName.trim(), password)
          : await apiClient.login(email.trim(), password);
      onAuthenticated(user);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError('Não foi possível entrar. Verifique sua conexão.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleLogin = (): void => {
    setError(null);
    setGoogleLoading(true);
    window.location.assign(`${webConfig.apiBaseUrl}/api/v1/auth/google`);
  };

  return (
    <div className="relative flex min-h-[100dvh] items-center justify-center overflow-hidden bg-[#050406] px-4 py-8">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_30%,rgba(232,67,109,0.18),transparent_58%)]" />

      <div className="relative z-10 w-full max-w-md rounded-2xl border border-[#2c2026] bg-[#120c10]/92 p-6 shadow-2xl backdrop-blur-xl sm:p-8">
        <div className="mb-7 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-[#e8436d]/40 bg-[#e8436d]/10 text-[#ff9bb3]">
            <Flower2 className="h-6 w-6" />
          </div>
          <h1
            className="text-4xl font-semibold tracking-tight text-[#f5ecee]"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Digital Flowers
          </h1>
          <p className="mt-2 font-mono text-xs tracking-widest text-[#b89fa7] uppercase">
            Ateliê · Floricultura em Código
          </p>
        </div>

        <form
          onSubmit={(e) => {
            void handleSubmit(e);
          }}
          className="space-y-4"
        >
          {mode === 'register' && (
            <div>
              <label htmlFor="displayName" className="mb-1.5 block text-xs font-medium text-[#d4bec5]">
                Seu nome
              </label>
              <input
                id="displayName"
                type="text"
                required
                maxLength={80}
                value={displayName}
                onChange={(e) => {
                  setDisplayName(e.target.value);
                }}
                placeholder="Ex.: Luis"
                className="w-full rounded-xl border border-[#2c2026] bg-[#0a0709] px-4 py-2.5 text-base text-[#f5ecee] placeholder-[#6b555c] outline-none transition focus:border-[#e8436d] sm:text-sm"
              />
            </div>
          )}

          <div>
            <label htmlFor="email" className="mb-1.5 block text-xs font-medium text-[#d4bec5]">
              E-mail
            </label>
            <input
              id="email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
              }}
              placeholder="seu@email.com"
              className="w-full rounded-xl border border-[#2c2026] bg-[#0a0709] px-4 py-2.5 text-base text-[#f5ecee] placeholder-[#6b555c] outline-none transition focus:border-[#e8436d] sm:text-sm"
            />
          </div>

          <div>
            <label htmlFor="password" className="mb-1.5 block text-xs font-medium text-[#d4bec5]">
              Senha
            </label>
            <div className="relative">
              <input
                id="password"
                type={showPassword ? 'text' : 'password'}
                required
                minLength={mode === 'register' ? 12 : 1}
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                }}
                placeholder={mode === 'register' ? 'Mínimo 12 caracteres' : '••••••••••••'}
                className="w-full rounded-xl border border-[#2c2026] bg-[#0a0709] py-2.5 pr-11 pl-4 text-base text-[#f5ecee] placeholder-[#6b555c] outline-none transition focus:border-[#e8436d] sm:text-sm"
              />
              <button
                type="button"
                onClick={() => {
                  setShowPassword((prev) => !prev);
                }}
                aria-label={showPassword ? 'Ocultar senha' : 'Ver senha'}
                title={showPassword ? 'Ocultar senha' : 'Ver senha'}
                className="absolute top-1/2 right-2.5 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-[#9f868f] transition hover:bg-[#1f151b] hover:text-[#f5ecee]"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {error !== null && (
            <div className="rounded-xl border border-[#e8436d]/40 bg-[#e8436d]/10 px-3 py-2 text-xs text-[#ffb3c6]">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || googleLoading}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#e8436d] px-4 py-2.5 text-sm font-medium text-white transition hover:bg-[#f0567d] disabled:opacity-60"
          >
            {submitting ? (
              <>
                <Sparkles className="h-4 w-4 animate-spin" />
                {mode === 'register' ? 'Criando conta...' : 'Entrando no ateliê...'}
              </>
            ) : mode === 'register' ? (
              <>
                <UserPlus className="h-4 w-4" />
                Criar Conta no Ateliê
              </>
            ) : (
              <>
                <Lock className="h-4 w-4" />
                Entrar no Ateliê
              </>
            )}
          </button>
        </form>

        {googleEnabled && (
          <div className="mt-5 space-y-3">
            <div className="relative flex items-center justify-center">
              <div className="w-full border-t border-[#2c2026]" />
              <span className="absolute bg-[#120c10] px-3 font-mono text-[10px] tracking-widest text-[#8f757e] uppercase">
                ou continue com
              </span>
            </div>

            <button
              type="button"
              disabled={submitting || googleLoading}
              onClick={handleGoogleLogin}
              className="flex w-full items-center justify-center gap-2.5 rounded-xl border border-[#3a2a32] bg-[#1a1116] px-4 py-2.5 text-sm font-medium text-[#f5ecee] transition hover:border-[#e8436d]/60 hover:bg-[#23171e] disabled:opacity-60"
            >
              <GoogleIcon />
              <span>{googleLoading ? 'Redirecionando ao Google...' : 'Continuar com Google'}</span>
            </button>
            <p className="text-center text-[11px] text-[#8f757e]">
              Primeiro acesso? Sua conta de criador é criada automaticamente.
            </p>
          </div>
        )}

        {registrationEnabled && (
          <div className="mt-5 border-t border-[#2c2026] pt-4 text-center">
            <button
              type="button"
              onClick={() => {
                setMode((prev) => (prev === 'login' ? 'register' : 'login'));
                setError(null);
              }}
              className="text-xs text-[#d4bec5] transition hover:text-[#ff9bb3]"
            >
              {mode === 'login' ? 'Não tem conta? Criar conta com e-mail' : 'Já tem conta? Fazer login'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
