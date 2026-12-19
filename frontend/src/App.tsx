import { useCallback, useEffect, useState } from 'react';
import { FileCheck2, History, LogOut, Sparkles } from 'lucide-react';
import {
  listGenerationHistory,
  listResumes,
  logout,
  restoreSession,
} from './api';
import { AuthView } from './components/AuthView';
import { HistoryView } from './components/HistoryView';
import { StudioView } from './components/StudioView';
import type { GenerationHistoryItem, ResumeItem, User } from './types';

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [booting, setBooting] = useState(true);
  const [tab, setTab] = useState<'studio' | 'history'>('studio');
  const [resumes, setResumes] = useState<ResumeItem[]>([]);
  const [generations, setGenerations] = useState<GenerationHistoryItem[]>([]);
  const [preselectedResumeId, setPreselectedResumeId] = useState<string | undefined>(undefined);

  const loadData = useCallback(async () => {
    try {
      const [rList, gList] = await Promise.all([listResumes(), listGenerationHistory()]);
      setResumes(rList);
      setGenerations(gList);
    } catch {
      // Errors surface per view when actions are taken
    }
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
      loadData();
    }
  }, [user, loadData]);

  async function handleLogout() {
    await logout();
    setUser(null);
    setResumes([]);
    setGenerations([]);
  }

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-500 text-sm">
        Loading workspace...
      </div>
    );
  }

  if (!user) {
    return <AuthView onAuthenticated={setUser} />;
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="bg-white border-b border-slate-200 sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-indigo-600 text-white flex items-center justify-center shadow-sm">
              <FileCheck2 className="w-5 h-5" />
            </div>
            <div>
              <span className="font-bold text-slate-900 text-sm sm:text-base">
                Score Your Resume
              </span>
              <span className="hidden sm:inline-block ml-2 text-xs text-slate-400">
                ATS Optimizer
              </span>
            </div>
          </div>

          <nav className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
            <button
              type="button"
              onClick={() => setTab('studio')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs sm:text-sm font-medium transition ${
                tab === 'studio'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Sparkles className="w-4 h-4" />
              Studio
            </button>
            <button
              type="button"
              onClick={() => setTab('history')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs sm:text-sm font-medium transition ${
                tab === 'history'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <History className="w-4 h-4" />
              History
            </button>
          </nav>

          <div className="flex items-center gap-3">
            <div className="hidden md:block text-right">
              <p className="text-xs font-semibold text-slate-800">{user.name}</p>
              <p className="text-[11px] text-slate-500">{user.email}</p>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-xs font-medium text-slate-700 transition"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8">
        {tab === 'studio' ? (
          <StudioView
            resumes={resumes}
            preselectedResumeId={preselectedResumeId}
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
    </div>
  );
}

export default App;
