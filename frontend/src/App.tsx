import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, History, LogOut, Sparkles, UserPlus } from 'lucide-react';
import {
  listGenerationHistory,
  listResumes,
  logout,
  restoreSession,
  setSessionExpiredHandler,
} from './api';
import { AuthView } from './components/AuthView';
import { BrandMark } from './components/BrandMark';
import { HistoryView } from './components/HistoryView';
import { LandingPage } from './components/LandingPage';
import { StudioView } from './components/StudioView';
import type { GenerationHistoryItem, ResumeItem, User } from './types';

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [booting, setBooting] = useState(true);
  const [guestView, setGuestView] = useState<'landing' | 'login' | 'register'>('landing');
  const [tab, setTab] = useState<'studio' | 'history'>('studio');
  const [resumes, setResumes] = useState<ResumeItem[]>([]);
  const [generations, setGenerations] = useState<GenerationHistoryItem[]>([]);
  const [preselectedResumeId, setPreselectedResumeId] = useState<string | undefined>(undefined);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);

  const isDemo = Boolean(user?.isDemo);

  const loadData = useCallback(async () => {
    if (!user || user.isDemo) {
      setResumes([]);
      setGenerations([]);
      return;
    }
    try {
      const [rList, gList] = await Promise.all([listResumes(), listGenerationHistory()]);
      setResumes(rList);
      setGenerations(gList);
    } catch {
      // Errors surface per view when actions are taken
    }
  }, [user]);

  useEffect(() => {
    setSessionExpiredHandler(() => {
      setUser(null);
      setResumes([]);
      setGenerations([]);
      setPreselectedResumeId(undefined);
      setTab('studio');
      setSessionNotice('Your session expired. Please sign in again to continue.');
      setGuestView('login');
    });
    return () => setSessionExpiredHandler(null);
  }, []);

  useEffect(() => {
    restoreSession()
      .then((restored) => {
        if (restored) setUser(restored);
      })
      .finally(() => setBooting(false));
  }, []);

  useEffect(() => {
    if (user) {
      if (user.isDemo) {
        setTab('studio');
      }
      loadData();
    }
  }, [user, loadData]);

  async function handleLogout(nextGuestView: 'landing' | 'login' | 'register' = 'landing') {
    await logout();
    setUser(null);
    setResumes([]);
    setGenerations([]);
    setPreselectedResumeId(undefined);
    setTab('studio');
    setGuestView(nextGuestView);
  }

  if (booting) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 bg-paper text-ink-muted text-sm">
        <BrandMark size="lg" />
        <p className="font-mono text-xs uppercase tracking-[0.14em]">Preparing desk...</p>
      </div>
    );
  }

  if (!user) {
    if (guestView === 'landing') {
      return <LandingPage onEnterAuth={(mode) => setGuestView(mode)} />;
    }
    return (
      <div className="min-h-screen flex flex-col">
        {sessionNotice && (
          <div className="bg-ochre-soft border-b border-ochre-border text-ink px-4 py-2.5 text-center text-xs sm:text-sm font-medium">
            {sessionNotice}
          </div>
        )}
        <AuthView
          initialMode={guestView}
          onBack={() => {
            setSessionNotice(null);
            setGuestView('landing');
          }}
          onAuthenticated={(u) => {
            setSessionNotice(null);
            setUser(u);
          }}
        />
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col">
      <header className="bg-paper/90 backdrop-blur-md border-b border-rule sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <BrandMark size="md" />
            <div className="leading-tight">
              <span className="font-bold text-ink text-sm sm:text-[15px] tracking-tight block">
                Score Your Resume
              </span>
              <span className="hidden sm:block text-[10px] font-mono uppercase tracking-[0.14em] text-ink-muted">
                ATS Studio · Archit Nevagi
              </span>
            </div>
          </div>

          <nav className="flex items-center gap-1 bg-linen border border-rule p-1 rounded-lg">
            <button
              type="button"
              onClick={() => setTab('studio')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition ${
                tab === 'studio'
                  ? 'bg-cream text-ink shadow-sm border border-rule/80'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-terracotta" />
              Studio
            </button>
            {!isDemo && (
              <button
                type="button"
                onClick={() => setTab('history')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition ${
                  tab === 'history'
                    ? 'bg-cream text-ink shadow-sm border border-rule/80'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                <History className="w-3.5 h-3.5" />
                History
              </button>
            )}
          </nav>

          <div className="flex items-center gap-3">
            <div className="hidden md:block text-right">
              <p className="text-xs font-semibold text-ink inline-flex items-center gap-1.5 justify-end">
                {user.name}
                {isDemo && (
                  <span className="px-1.5 py-0.5 rounded bg-ochre-soft border border-ochre-border text-[9px] font-mono uppercase tracking-wider text-ochre">
                    Demo
                  </span>
                )}
              </p>
              <p className="text-[11px] font-mono text-ink-muted">{user.email}</p>
            </div>
            <button
              type="button"
              onClick={() => handleLogout('landing')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cream border border-rule hover:border-ink-muted text-xs font-semibold text-ink transition"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      {isDemo && (
        <div className="border-b border-ochre-border bg-ochre-soft/90">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs sm:text-[13px] text-ink-soft leading-relaxed">
              <AlertCircle className="w-4 h-4 text-ochre shrink-0 mt-0.5" />
              <p>
                <strong className="text-ink">Demo Account Notice:</strong> You can run one resume
                optimization at a time, and history is not stored or visible in this demo session.
                To keep your generated resumes saved privately in your own history,{' '}
                <strong className="text-ink">create a free account</strong> — otherwise you may lose
                this result when you leave.
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleLogout('register')}
              className="btn-ink inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold shrink-0"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Create Free Account
            </button>
          </div>
        </div>
      )}

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8">
        {isDemo || tab === 'studio' ? (
          <StudioView
            resumes={isDemo ? [] : resumes}
            preselectedResumeId={isDemo ? undefined : preselectedResumeId}
            isDemo={isDemo}
            onCreateAccount={() => handleLogout('register')}
            onGenerated={loadData}
          />
        ) : (
          <HistoryView
            resumes={resumes}
            generations={generations}
            onRefresh={loadData}
            onUseResume={(id) => {
              setPreselectedResumeId(id);
              setTab('studio');
            }}
          />
        )}
      </main>

      <footer className="border-t border-rule bg-cream/60 mt-10">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-ink-muted">
          <span>
            <strong className="text-ink">Score Your Resume</strong> — Engineering Major Project by{' '}
            <strong className="text-ink">Archit Nevagi</strong>
          </span>
          <span className="font-mono uppercase tracking-[0.1em]">
            Company-Aware · Verified ATS Output
          </span>
        </div>
      </footer>
    </div>
  );
}

export default App;
