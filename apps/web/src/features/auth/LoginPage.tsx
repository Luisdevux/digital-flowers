import type { UserPublicDto } from '@digital-flowers/domain';
import { Eye, EyeOff, Flower2, Lock, Sparkles } from 'lucide-react';
import { type SubmitEvent, useState } from 'react';
import { apiClient, ApiClientError } from '../../core/api-client';

export interface LoginPageProps {
  readonly onAuthenticated: (user: UserPublicDto) => void;
}

export function LoginPage({ onAuthenticated }: LoginPageProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: SubmitEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const user = await apiClient.login(email.trim(), password);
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

  return (
    <div className="relative flex min-h-[100dvh] items-center justify-center overflow-hidden bg-[#050406] px-4 py-8">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_30%,rgba(232,67,109,0.16),transparent_55%)]" />

      <div className="relative z-10 w-full max-w-md rounded-2xl border border-[#2c2026] bg-[#120c10]/90 p-6 shadow-2xl backdrop-blur-xl sm:p-8">
        <div className="mb-8 text-center">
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
                autoComplete="current-password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                }}
                placeholder="••••••••••••"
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
            disabled={submitting}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#e8436d] px-4 py-2.5 text-sm font-medium text-white transition hover:bg-[#f0567d] disabled:opacity-60"
          >
            {submitting ? (
              <>
                <Sparkles className="h-4 w-4 animate-spin" />
                Entrando no ateliê...
              </>
            ) : (
              <>
                <Lock className="h-4 w-4" />
                Entrar no Ateliê
              </>
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
