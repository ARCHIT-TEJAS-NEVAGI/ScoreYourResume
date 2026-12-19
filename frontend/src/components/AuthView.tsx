import { useState, type FormEvent } from 'react';
import { ArrowLeft, Lock, Mail, Sparkles, User as UserIcon } from 'lucide-react';
import { ApiClientError, login, loginDemo, register } from '../api';
import type { User } from '../types';
import { BrandMark } from './BrandMark';
import { GoogleSignInButton } from './GoogleSignInButton';

interface AuthViewProps {
  initialMode?: 'login' | 'register';
  onBack?: () => void;
  onAuthenticated: (user: User) => void;
}

export function AuthView({
  initialMode = 'login',
  onBack,
  onAuthenticated,
}: AuthViewProps) {
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const user =
        mode === 'login'
          ? await login(email, password)
          : await register(name, email, password);
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  }

  async function handleDemoLogin() {
    setError(null);
    setLoading(true);
    try {
      const user = await loginDemo();
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Demo login is unavailable.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col justify-between p-4 sm:p-6 bg-drafting-grid">
      <div className="max-w-5xl w-full mx-auto flex items-center justify-between pt-2">
        <div className="flex items-center gap-2.5">
          <BrandMark size="sm" />
          <span className="font-bold text-ink text-sm tracking-tight">Score Your Resume</span>
        </div>
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cream border border-rule hover:border-ink-muted text-xs font-semibold text-ink transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to overview
          </button>
        )}
      </div>

      <div className="max-w-4xl w-full mx-auto my-8 grid md:grid-cols-12 rounded-2xl overflow-hidden border border-rule shadow-sheet bg-cream">
        {/* Left editorial panel */}
        <div className="hidden md:flex md:col-span-5 flex-col justify-between bg-ink text-cream p-8 relative overflow-hidden">
          <div className="absolute -bottom-16 -right-16 w-48 h-48 rounded-full bg-terracotta/25 blur-2xl pointer-events-none" />
          <div className="space-y-4 relative">
            <span className="inline-block font-mono text-[10px] uppercase tracking-[0.14em] text-terracotta-border border border-terracotta/40 bg-terracotta/15 px-2.5 py-1 rounded-full">
              Resume Atelier
            </span>
            <h2 className="font-serif text-4xl leading-tight">
              Tailor every sheet to the <span className="italic text-paper">exact</span> company.
            </h2>
            <p className="text-xs text-cream/75 leading-relaxed">
              Upload once, keep every version organized, inspect 5-factor ATS
              breakdowns, and export crisp single-page A4 PDFs.
            </p>
          </div>
          <div className="pt-6 border-t border-cream/15 space-y-1 relative">
            <p className="text-[11px] font-semibold text-cream">Engineering Major Project</p>
            <p className="text-[11px] font-mono text-cream/60">Crafted by Archit Nevagi</p>
          </div>
        </div>

        {/* Right form panel */}
        <div className="md:col-span-7 p-6 sm:p-8">
          <div className="mb-6">
            <h1 className="font-serif text-3xl text-ink">
              {mode === 'login' ? 'Welcome back' : 'Create your workspace'}
            </h1>
            <p className="text-xs text-ink-muted mt-1">
              {mode === 'login'
                ? 'Sign in to access your saved resumes and optimization history.'
                : 'Start scoring and tailoring resumes for your target companies.'}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-1 bg-paper border border-rule p-1 rounded-lg mb-6">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`py-2 text-xs sm:text-sm font-semibold rounded-md transition ${
                mode === 'login'
                  ? 'bg-cream text-ink shadow-sm border border-rule/80'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
              }}
              className={`py-2 text-xs sm:text-sm font-semibold rounded-md transition ${
                mode === 'register'
                  ? 'bg-cream text-ink shadow-sm border border-rule/80'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              Create Account
            </button>
          </div>

          {error && (
            <div className="mb-4 rounded-xl bg-terracotta-soft border border-terracotta-border px-3.5 py-2.5 text-sm text-terracotta-dark">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <div>
                <label className="block text-[11px] font-mono uppercase tracking-[0.1em] text-ink-muted mb-1">
                  Full Name
                </label>
                <div className="relative">
                  <UserIcon className="w-4 h-4 text-ink-faint absolute left-3 top-3" />
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Archit Nevagi"
                    className="w-full pl-9 pr-3 py-2.5 rounded-lg border border-rule bg-paper/50 text-sm text-ink focus:outline-none focus:bg-cream focus:border-ink transition"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-[11px] font-mono uppercase tracking-[0.1em] text-ink-muted mb-1">
                Email Address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-ink-faint absolute left-3 top-3" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full pl-9 pr-3 py-2.5 rounded-lg border border-rule bg-paper/50 text-sm text-ink focus:outline-none focus:bg-cream focus:border-ink transition"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-mono uppercase tracking-[0.1em] text-ink-muted mb-1">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-ink-faint absolute left-3 top-3" />
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  className="w-full pl-9 pr-3 py-2.5 rounded-lg border border-rule bg-paper/50 text-sm text-ink focus:outline-none focus:bg-cream focus:border-ink transition"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="btn-accent w-full py-2.5 rounded-lg disabled:opacity-60 font-semibold text-sm"
            >
              {loading
                ? 'Please wait...'
                : mode === 'login'
                  ? 'Sign In to Studio'
                  : 'Create Free Account'}
            </button>
          </form>

          <div className="relative my-5">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-rule" />
            </div>
            <div className="relative flex justify-center text-[10px] font-mono uppercase tracking-[0.12em]">
              <span className="bg-cream px-2.5 text-ink-faint">or quick preview</span>
            </div>
          </div>

          <div className="space-y-2.5">
            <GoogleSignInButton
              mode={mode}
              onAuthenticated={onAuthenticated}
              onError={(msg) => setError(msg)}
            />
            <button
              type="button"
              disabled={loading}
              onClick={handleDemoLogin}
              className="w-full py-2.5 rounded-lg border border-rule hover:border-ink-muted bg-paper/60 hover:bg-linen/70 text-ink font-semibold text-sm flex items-center justify-center gap-2 transition"
            >
              <Sparkles className="w-4 h-4 text-terracotta" />
              Continue with Demo Account
            </button>
          </div>
        </div>
      </div>

      <footer className="text-center text-[11px] font-mono text-ink-muted pb-2">
        Score Your Resume · Engineering Major Project by Archit Nevagi
      </footer>
    </div>
  );
}
