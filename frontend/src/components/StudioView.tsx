import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Briefcase,
  Building2,
  Check,
  CheckCircle2,
  ExternalLink,
  FileText,
  FileUp,
  Globe,
  Loader2,
  Lock,
  Search,
  Sparkles,
  UploadCloud,
} from 'lucide-react';
import {
  ApiClientError,
  autoFindJobDescription,
  generateOptimizedResumeStream,
  getGeneratedResumeDetail,
  importJobDescriptionFromUrl,
  preCheckResume,
} from '../api';
import type {
  AutoFindCandidate,
  AutoFindFilters,
  DensityKey,
  GeneratedResumeDetail,
  ResumeItem,
  ResumePreCheckResult,
  TemplateKey,
} from '../types';
import { PreCheckModal } from './PreCheckModal';
import { ResultView } from './ResultView';

interface StudioViewProps {
  resumes: ResumeItem[];
  preselectedResumeId?: string;
  isDemo?: boolean;
  onCreateAccount?: () => void;
  onGenerated: () => void;
}

const TEMPLATES: Array<{ key: TemplateKey; title: string; subtitle: string }> = [
  {
    key: 'classic',
    title: 'Classic',
    subtitle: 'Traditional centered header, serif headings, crisp section rules.',
  },
  {
    key: 'modern',
    title: 'Modern',
    subtitle: 'Contemporary left-aligned header, subtle accent bar, sans-serif.',
  },
  {
    key: 'executive',
    title: 'Executive',
    subtitle: 'Refined small-caps header, generous whitespace for senior roles.',
  },
  {
    key: 'minimal',
    title: 'Minimal',
    subtitle: 'Clean minimalist sans-serif with ultra-clear hierarchy.',
  },
  {
    key: 'technical',
    title: 'Technical',
    subtitle: 'Engineering-focused layout with monospace accents & skills upfront.',
  },
];

const PIPELINE_STEPS = [
  { key: 'parsing', label: 'Parse' },
  { key: 'researching', label: 'Company' },
  { key: 'keywords', label: 'Keywords' },
  { key: 'optimizing', label: 'Tailor' },
  { key: 'verifying', label: 'Verify' },
  { key: 'rendering', label: 'PDF' },
  { key: 'saving', label: 'Save' },
];

export function StudioView({
  resumes,
  preselectedResumeId,
  isDemo = false,
  onCreateAccount,
  onGenerated,
}: StudioViewProps) {
  const [resumeSourceMode, setResumeSourceMode] = useState<'upload' | 'existing'>(
    preselectedResumeId ? 'existing' : 'upload',
  );
  const [selectedResumeId, setSelectedResumeId] = useState(preselectedResumeId || '');
  const [resumeFile, setResumeFile] = useState<File | null>(null);

  const [jdMode, setJdMode] = useState<'text' | 'file' | 'url' | 'auto'>(isDemo ? 'text' : 'auto');
  const [jdText, setJdText] = useState('');
  const [jdFile, setJdFile] = useState<File | null>(null);
  const [jdUrl, setJdUrl] = useState('');
  const [importingUrl, setImportingUrl] = useState(false);
  const [importedMeta, setImportedMeta] = useState<{ source: string; charCount: number; location?: string; url?: string } | null>(null);
  const [autoFinding, setAutoFinding] = useState(false);
  const [autoFindDisabledKey, setAutoFindDisabledKey] = useState<string | null>(null);
  const [autoFindNotice, setAutoFindNotice] = useState<{
    message: string;
    candidates: AutoFindCandidate[];
  } | null>(null);
  const [autoFindAlternatives, setAutoFindAlternatives] = useState<AutoFindCandidate[]>([]);
  const [autoLocation, setAutoLocation] = useState('');
  const [autoWorkMode, setAutoWorkMode] = useState<AutoFindFilters['workMode']>('');
  const [autoExperience, setAutoExperience] = useState<AutoFindFilters['experienceLevel']>('');
  const [autoEmploymentType, setAutoEmploymentType] = useState<AutoFindFilters['employmentType']>('');
  const [autoPostedWithin, setAutoPostedWithin] = useState<AutoFindFilters['postedWithin']>('');
  const [autoExactCompany, setAutoExactCompany] = useState(true);

  const [companyName, setCompanyName] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [template, setTemplate] = useState<TemplateKey>('classic');
  const [density, setDensity] = useState<DensityKey>('standard');

  const [running, setRunning] = useState(false);
  const [checkingGaps, setCheckingGaps] = useState(false);
  const [preCheckData, setPreCheckData] = useState<ResumePreCheckResult | null>(null);
  const [currentStage, setCurrentStage] = useState<string>('parsing');
  const [stageMessage, setStageMessage] = useState<string>('');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<GeneratedResumeDetail | null>(null);

  const prevIsDemoRef = useRef(isDemo);
  useEffect(() => {
    if (prevIsDemoRef.current !== isDemo) {
      prevIsDemoRef.current = isDemo;
      if (!jdText.trim()) {
        setJdMode(isDemo ? 'text' : 'auto');
      }
    }
  }, [isDemo, jdText]);

  useEffect(() => {
    if (!running) {
      setElapsedSec(0);
      return;
    }
    const started = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  function validateFormInputs(): boolean {
    if (resumeSourceMode === 'upload' && !resumeFile) {
      setError('Please select a resume file to upload.');
      return false;
    }
    if (resumeSourceMode === 'existing' && !selectedResumeId) {
      setError('Please choose an existing resume from your library.');
      return false;
    }
    if ((jdMode === 'text' || jdMode === 'url' || jdMode === 'auto') && jdText.trim().length < 20) {
      setError(
        jdMode === 'url'
          ? 'Please click "Fetch Job Details" first to import the job description, or switch to Paste Text.'
          : jdMode === 'auto'
            ? 'Please click "Auto-Find JD" first, or provide the JD using Paste Text, Upload File, or Import Link.'
            : 'Job description text must be at least 20 characters.',
      );
      return false;
    }
    if (jdMode === 'file' && !jdFile) {
      setError('Please select a job description file.');
      return false;
    }
    return true;
  }

  async function runGeneration(userSupplement?: Record<string, string>) {
    setError(null);
    setPreCheckData(null);
    setRunning(true);
    setCurrentStage('parsing');
    setStageMessage('Starting optimization pipeline...');

    try {
      const summary = await generateOptimizedResumeStream(
        {
          resumeId: resumeSourceMode === 'existing' ? selectedResumeId : undefined,
          resumeFile: resumeSourceMode === 'upload' ? resumeFile || undefined : undefined,
          jobDescriptionText: jdMode === 'text' || jdMode === 'url' || jdMode === 'auto' ? jdText.trim() : undefined,
          jobDescriptionFile: jdMode === 'file' ? jdFile || undefined : undefined,
          companyName: companyName.trim(),
          jobTitle: jobTitle.trim(),
          template,
          density,
          userSupplement,
        },
        (stage, message) => {
          setCurrentStage(stage === 'repairing' ? 'verifying' : stage);
          setStageMessage(message);
        },
      );

      const detail = await getGeneratedResumeDetail(summary.generatedResumeId);
      setResult(detail);
      onGenerated();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? `${err.message}`
          : 'Failed to generate optimized resume.',
      );
    } finally {
      setRunning(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!validateFormInputs()) return;

    // Step 1 (0 AI credits): Inspect resume for missing details and ask the user first
    setCheckingGaps(true);
    try {
      const preCheck = await preCheckResume({
        resumeId: resumeSourceMode === 'existing' ? selectedResumeId : undefined,
        resumeFile: resumeSourceMode === 'upload' ? resumeFile || undefined : undefined,
        jobDescriptionText: jdMode === 'text' || jdMode === 'url' || jdMode === 'auto' ? jdText.trim() : undefined,
        companyName: companyName.trim(),
        jobTitle: jobTitle.trim(),
      });
      if (preCheck.questions.length > 0) {
        setPreCheckData(preCheck);
      } else {
        await runGeneration();
      }
    } catch {
      // If pre-check encounters a transient issue, fall through cleanly to direct generation
      await runGeneration();
    } finally {
      setCheckingGaps(false);
    }
  }

  async function handleImportUrl() {
    const cleanUrl = jdUrl.trim();
    if (!cleanUrl) {
      setError('Please paste a job posting link first.');
      return;
    }
    setError(null);
    setImportedMeta(null);
    setImportingUrl(true);
    try {
      const posting = await importJobDescriptionFromUrl(cleanUrl);
      if (posting.companyName) setCompanyName(posting.companyName);
      if (posting.jobTitle) setJobTitle(posting.jobTitle);
      setJdText(posting.descriptionText);
      setImportedMeta({
        source: posting.source,
        charCount: posting.charCount,
        location: posting.location,
        url: posting.url,
      });
      setAutoFindNotice(null);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Could not import job posting from that link. Try pasting the text manually.',
      );
    } finally {
      setImportingUrl(false);
    }
  }

  const currentRoleKey = [
    companyName.trim().toLowerCase(),
    jobTitle.trim().toLowerCase(),
    autoLocation.trim().toLowerCase(),
    autoWorkMode || '',
    autoExperience || '',
    autoEmploymentType || '',
    autoPostedWithin || '',
    autoExactCompany ? 'exact' : 'broad',
  ].join('|');
  const isAutoFindDisabled = Boolean(
    autoFindDisabledKey && autoFindDisabledKey === currentRoleKey,
  );

  async function handleAutoFindJd() {
    const cleanCompany = companyName.trim();
    const cleanRole = jobTitle.trim();
    if (!cleanCompany || !cleanRole) {
      setError('Enter both Target Company Name and Target Job Role before using Auto-Find JD.');
      return;
    }
    setError(null);
    setImportedMeta(null);
    setAutoFindNotice(null);
    setAutoFindAlternatives([]);
    setAutoFinding(true);
    try {
      const result = await autoFindJobDescription(cleanCompany, cleanRole, {
        location: autoLocation.trim() || undefined,
        workMode: autoWorkMode || undefined,
        experienceLevel: autoExperience || undefined,
        employmentType: autoEmploymentType || undefined,
        postedWithin: autoPostedWithin || undefined,
        exactCompanyMatch: autoExactCompany,
      });
      if (result.found) {
        setJdText(result.posting.descriptionText);
        setImportedMeta({
          source: result.posting.source,
          charCount: result.posting.charCount,
          location: result.posting.location,
          url: result.posting.url,
        });
        setAutoFindAlternatives(result.alternatives || []);
        setAutoFindDisabledKey(null);
      } else {
        setAutoFindDisabledKey(currentRoleKey);
        setAutoFindNotice({
          message: `${result.reason} Auto-Find has been disabled for "${cleanRole}" at "${cleanCompany}" with these filters. Change the role/filters to retry, or provide the JD using one of the 3 options below (Paste Text, Upload File, or Import Link).`,
          candidates: result.candidates || [],
        });
        setJdMode('text');
      }
    } catch (err) {
      const message =
        err instanceof ApiClientError
          ? err.message
          : 'Auto-Find JD is unavailable right now.';
      setAutoFindDisabledKey(currentRoleKey);
      setAutoFindNotice({
        message: `${message} Auto-Find has been disabled for this role — please use Paste Text, Upload File, or Import Link.`,
        candidates: [],
      });
      setJdMode('text');
    } finally {
      setAutoFinding(false);
    }
  }

  const activeIdx = Math.max(0, PIPELINE_STEPS.findIndex((s) => s.key === currentStage));
  const stagePercents = [12, 26, 42, 60, 78, 90, 96];
  const basePct = stagePercents[activeIdx] ?? 12;
  const nextPct = stagePercents[activeIdx + 1] ?? 98;
  // Gentle asymptotic glide within the current stage so the bar feels alive on longer steps
  const progressPct = Math.min(
    nextPct - 2,
    Math.round(basePct + (nextPct - basePct - 2) * (1 - Math.exp(-elapsedSec / 18))),
  );
  const formattedElapsed = `${Math.floor(elapsedSec / 60)}:${String(elapsedSec % 60).padStart(2, '0')}`;

  return (
    <div className="space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-rule pb-5">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-terracotta">
            Optimization Desk
          </p>
          <h1 className="font-serif text-4xl text-ink leading-tight mt-0.5">
            Tailor a resume for your <span className="italic">target</span> company.
          </h1>
        </div>
        <p className="text-xs text-ink-muted max-w-xs leading-relaxed">
          We inspect the company domain alongside your job description and role,
          then verify every rewritten line against your original resume.
        </p>
      </div>

      {preCheckData ? (
        <PreCheckModal
          preCheck={preCheckData}
          companyName={companyName.trim()}
          jobTitle={jobTitle.trim()}
          running={running}
          onBack={() => setPreCheckData(null)}
          onProceed={(answers) => void runGeneration(answers)}
        />
      ) : (
        <form
          onSubmit={handleSubmit}
          className="paper-card rounded-2xl p-6 md:p-8 space-y-8"
        >
        {/* Step 1: Resume Source */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-ink flex items-center gap-2.5">
              <span className="w-7 h-7 rounded-md bg-ink text-cream font-mono text-xs font-bold flex items-center justify-center">
                01
              </span>
              Your Source Resume
            </h2>
            {resumes.length > 0 && (
              <div className="inline-flex rounded-lg bg-paper border border-rule p-1 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setResumeSourceMode('upload')}
                  className={`px-3 py-1.5 rounded-md transition ${
                    resumeSourceMode === 'upload'
                      ? 'bg-cream text-ink shadow-sm border border-rule/80'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  Upload New
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setResumeSourceMode('existing');
                    if (!selectedResumeId && resumes[0]) {
                      setSelectedResumeId(resumes[0].id);
                    }
                  }}
                  className={`px-3 py-1.5 rounded-md transition ${
                    resumeSourceMode === 'existing'
                      ? 'bg-cream text-ink shadow-sm border border-rule/80'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  Saved Library ({resumes.length})
                </button>
              </div>
            )}
          </div>

          {resumeSourceMode === 'upload' ? (
            <label className="flex flex-col items-center justify-center border-2 border-dashed border-rule hover:border-terracotta rounded-xl p-7 cursor-pointer bg-paper/60 hover:bg-terracotta-soft/40 transition">
              <UploadCloud className="w-8 h-8 text-terracotta mb-2" />
              <span className="text-sm font-semibold text-ink">
                {resumeFile ? resumeFile.name : 'Click to choose a resume file'}
              </span>
              <span className="text-xs text-ink-muted mt-1">
                PDF, DOCX, DOC, TXT, PNG, JPG, JPEG (max 10 MB)
              </span>
              <input
                type="file"
                accept=".pdf,.docx,.doc,.txt,.png,.jpg,.jpeg,.jfif"
                className="hidden"
                onChange={(e) => setResumeFile(e.target.files?.[0] || null)}
              />
            </label>
          ) : (
            <select
              value={selectedResumeId}
              onChange={(e) => setSelectedResumeId(e.target.value)}
              className="w-full rounded-lg border border-rule px-3.5 py-2.5 text-sm bg-paper/50 text-ink focus:outline-none focus:bg-cream focus:border-ink transition"
            >
              <option value="">Select a saved resume...</option>
              {resumes.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.fileName} ({r.fileType.toUpperCase()} · {Math.round(r.fileSize / 1024)} KB)
                </option>
              ))}
            </select>
          )}
        </section>

        {/* Step 2: Target Job Description & Company */}
        <section className="space-y-4 pt-6 border-t border-rule">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-ink flex items-center gap-2.5">
              <span className="w-7 h-7 rounded-md bg-ink text-cream font-mono text-xs font-bold flex items-center justify-center">
                02
              </span>
              Target Company, Role &amp; Job Description
            </h2>
            <div className="inline-flex flex-wrap rounded-lg bg-paper border border-rule p-1 text-xs font-semibold gap-0.5">
              <button
                type="button"
                onClick={() => setJdMode('text')}
                className={`px-3 py-1.5 rounded-md transition ${
                  jdMode === 'text'
                    ? 'bg-cream text-ink shadow-sm border border-rule/80'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                Paste Text
              </button>
              <button
                type="button"
                onClick={() => setJdMode('file')}
                className={`px-3 py-1.5 rounded-md transition ${
                  jdMode === 'file'
                    ? 'bg-cream text-ink shadow-sm border border-rule/80'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                Upload File
              </button>
              <button
                type="button"
                onClick={() => setJdMode('url')}
                className={`px-3 py-1.5 rounded-md inline-flex items-center gap-1 transition ${
                  jdMode === 'url'
                    ? 'bg-cream text-ink shadow-sm border border-rule/80'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                <Globe className="w-3.5 h-3.5 text-terracotta" />
                Import Link
              </button>
              <button
                type="button"
                disabled={isAutoFindDisabled && !isDemo}
                title={
                  isDemo
                    ? 'Sign in or create a free account to unlock Auto-Find JD'
                    : isAutoFindDisabled
                      ? 'No public JD was found for this company & role. Change Company/Role to retry, or use the 3 options.'
                      : 'Optional: automatically search the web for a public JD using Company Name + Job Role'
                }
                onClick={() => setJdMode('auto')}
                className={`px-3 py-1.5 rounded-md inline-flex items-center gap-1 transition ${
                  isAutoFindDisabled && !isDemo
                    ? 'text-ink-faint opacity-50 cursor-not-allowed line-through'
                    : jdMode === 'auto'
                      ? 'bg-cream text-ink shadow-sm border border-rule/80'
                      : 'text-ink-muted hover:text-ink'
                }`}
              >
                {isDemo ? (
                  <Lock className="w-3.5 h-3.5 text-ochre" />
                ) : (
                  <Search className="w-3.5 h-3.5 text-forest" />
                )}
                Auto-Find (Optional)
              </button>
            </div>
          </div>

          {autoFindNotice && (
            <div className="rounded-xl border border-ochre-border bg-ochre-soft/90 p-4 space-y-2.5 text-xs sm:text-[13px] text-ink-soft">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-ochre shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-semibold text-ink">No Job Description Found Automatically</div>
                  <p className="leading-relaxed">{autoFindNotice.message}</p>
                </div>
              </div>
              {autoFindNotice.candidates.length > 0 && (
                <div className="pt-1 border-t border-ochre-border/60 space-y-1">
                  <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-ink-muted">
                    Links found (open manually to copy &amp; paste JD):
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {autoFindNotice.candidates.map((cand) => (
                      <a
                        key={cand.url}
                        href={cand.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-cream border border-rule hover:border-ink text-[11px] font-medium text-ink transition"
                      >
                        <span>{cand.domain || cand.title}</span>
                        <ExternalLink className="w-3 h-3 text-ink-muted" />
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {jdMode === 'auto' && isDemo && (
            <div className="rounded-xl border border-ochre-border bg-ochre-soft/80 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <span className="w-9 h-9 rounded-lg bg-cream border border-ochre-border flex items-center justify-center shrink-0">
                  <Lock className="w-4 h-4 text-ochre" />
                </span>
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-ink">
                      Auto-Find JD requires a free account
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-cream border border-ochre-border text-[10px] font-mono uppercase tracking-[0.08em] text-ochre">
                      Members Only
                    </span>
                  </div>
                  <p className="text-xs text-ink-soft leading-relaxed">
                    Registered users can enter just a <strong>Company Name + Job Role</strong> and
                    automatically pull a live public job description from the web. In Demo mode,
                    please create a free account to unlock it — or use{' '}
                    <strong>Paste Text</strong>, <strong>Upload File</strong>, or{' '}
                    <strong>Import Link</strong>.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {onCreateAccount && (
                  <button
                    type="button"
                    onClick={onCreateAccount}
                    className="btn-accent inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg text-xs sm:text-sm font-semibold"
                  >
                    Create Free Account
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setJdMode('text')}
                  className="px-3 py-2.5 rounded-lg border border-rule bg-cream hover:border-ink text-xs font-semibold text-ink transition"
                >
                  Use Paste Text
                </button>
              </div>
            </div>
          )}

          {jdMode === 'auto' && !isDemo && !isAutoFindDisabled && (
            <div className="rounded-xl border border-forest-border bg-forest-soft/60 p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="text-[11px] font-mono uppercase tracking-[0.1em] text-forest font-semibold">
                    Optional · Web Search via Tavily
                  </p>
                  <p className="text-xs text-ink-soft leading-relaxed">
                    Enter <strong>Target Company Name</strong> and <strong>Target Job Role</strong>{' '}
                    below, then click Auto-Find to pull a public JD directly into the box so you can
                    review or edit it.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={autoFinding || !companyName.trim() || !jobTitle.trim()}
                  onClick={handleAutoFindJd}
                  className="btn-ink inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-xs sm:text-sm font-semibold disabled:opacity-60 shrink-0"
                >
                  {autoFinding ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Searching Web...
                    </>
                  ) : (
                    <>
                      <Search className="w-4 h-4" />
                      Auto-Find JD
                    </>
                  )}
                </button>
              </div>

              {/* Optional job-portal search filters */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 pt-2 border-t border-forest-border/50">
                <div>
                  <label className="block text-[10px] font-mono uppercase tracking-[0.08em] text-ink-muted mb-1">
                    Location (Optional)
                  </label>
                  <input
                    type="text"
                    value={autoLocation}
                    onChange={(e) => setAutoLocation(e.target.value)}
                    placeholder="e.g. Bengaluru, London"
                    className="w-full px-2.5 py-2 rounded-lg border border-rule bg-cream text-xs text-ink focus:outline-none focus:border-ink transition"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-mono uppercase tracking-[0.08em] text-ink-muted mb-1">
                    Work Mode
                  </label>
                  <select
                    value={autoWorkMode}
                    onChange={(e) => setAutoWorkMode(e.target.value as AutoFindFilters['workMode'])}
                    className="w-full px-2.5 py-2 rounded-lg border border-rule bg-cream text-xs text-ink focus:outline-none focus:border-ink transition"
                  >
                    <option value="">Any mode</option>
                    <option value="remote">Remote</option>
                    <option value="hybrid">Hybrid</option>
                    <option value="onsite">On-site</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-mono uppercase tracking-[0.08em] text-ink-muted mb-1">
                    Experience Level
                  </label>
                  <select
                    value={autoExperience}
                    onChange={(e) => setAutoExperience(e.target.value as AutoFindFilters['experienceLevel'])}
                    className="w-full px-2.5 py-2 rounded-lg border border-rule bg-cream text-xs text-ink focus:outline-none focus:border-ink transition"
                  >
                    <option value="">Any level</option>
                    <option value="fresher">Internship / Fresher</option>
                    <option value="entry">Entry (0–2 yrs)</option>
                    <option value="mid">Mid (2–5 yrs)</option>
                    <option value="senior">Senior (5–8 yrs)</option>
                    <option value="lead">Lead / Staff (8+ yrs)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-mono uppercase tracking-[0.08em] text-ink-muted mb-1">
                    Job Type
                  </label>
                  <select
                    value={autoEmploymentType}
                    onChange={(e) => setAutoEmploymentType(e.target.value as AutoFindFilters['employmentType'])}
                    className="w-full px-2.5 py-2 rounded-lg border border-rule bg-cream text-xs text-ink focus:outline-none focus:border-ink transition"
                  >
                    <option value="">Any type</option>
                    <option value="full-time">Full-time</option>
                    <option value="part-time">Part-time</option>
                    <option value="contract">Contract</option>
                    <option value="internship">Internship</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-mono uppercase tracking-[0.08em] text-ink-muted mb-1">
                    Posted Within
                  </label>
                  <select
                    value={autoPostedWithin}
                    onChange={(e) => setAutoPostedWithin(e.target.value as AutoFindFilters['postedWithin'])}
                    className="w-full px-2.5 py-2 rounded-lg border border-rule bg-cream text-xs text-ink focus:outline-none focus:border-ink transition"
                  >
                    <option value="">Any time</option>
                    <option value="day">Past 24 hours</option>
                    <option value="week">Past week</option>
                    <option value="month">Past month</option>
                  </select>
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-[11px] text-ink-soft cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={autoExactCompany}
                  onChange={(e) => setAutoExactCompany(e.target.checked)}
                  className="rounded border-rule accent-forest"
                />
                <span>
                  Exact employer match <span className="text-ink-muted">(prevents e.g. MUFG roles with &ldquo;Microsoft&rdquo; in the title from matching Microsoft)</span>
                </span>
              </label>
              {importedMeta && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-forest bg-cream border border-forest-border rounded-lg px-3 py-2">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Found {importedMeta.charCount.toLocaleString()} characters
                    {importedMeta.location ? ` · ${importedMeta.location}` : ''}
                    {importedMeta.url ? (
                      <>
                        {' '}from{' '}
                        <a
                          href={importedMeta.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="underline font-semibold"
                        >
                          source posting
                        </a>
                      </>
                    ) : null}
                    . Review or edit below before continuing.
                  </span>
                </div>
              )}
              {autoFindAlternatives.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-ink-muted">
                  <span className="font-mono uppercase tracking-[0.08em]">Other matches:</span>
                  {autoFindAlternatives.map((alt) => (
                    <a
                      key={alt.url}
                      href={alt.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-cream border border-rule hover:border-ink text-ink transition"
                    >
                      {alt.domain}
                      <ExternalLink className="w-2.5 h-2.5" />
                    </a>
                  ))}
                </div>
              )}
            </div>
          )}

          {jdMode === 'url' && (
            <div className="rounded-xl border border-rule bg-paper/70 p-4 space-y-3">
              <label className="block text-[11px] font-mono uppercase tracking-[0.1em] text-ink-muted">
                Job Posting URL (Greenhouse, Lever, Ashby, or any public career page)
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <Globe className="w-4 h-4 text-terracotta absolute left-3 top-3" />
                  <input
                    type="url"
                    value={jdUrl}
                    onChange={(e) => setJdUrl(e.target.value)}
                    placeholder="https://jobs.lever.co/company/role-id"
                    className="w-full pl-9 pr-3 py-2.5 rounded-lg border border-rule bg-cream text-sm text-ink focus:outline-none focus:border-ink transition"
                  />
                </div>
                <button
                  type="button"
                  disabled={importingUrl}
                  onClick={handleImportUrl}
                  className="btn-ink inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-xs sm:text-sm font-semibold disabled:opacity-60 shrink-0"
                >
                  {importingUrl ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Fetching...
                    </>
                  ) : (
                    <>
                      <Globe className="w-4 h-4" />
                      Fetch Job Details
                    </>
                  )}
                </button>
              </div>
              {importedMeta && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-forest bg-forest-soft border border-forest-border rounded-lg px-3 py-2">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Imported {importedMeta.charCount.toLocaleString()} characters
                    {importedMeta.location ? ` · ${importedMeta.location}` : ''} via{' '}
                    <strong className="font-mono text-[11px]">{importedMeta.source}</strong>. Review
                    and edit the auto-filled fields below if needed.
                  </span>
                </div>
              )}
            </div>
          )}

          <div className="grid md:grid-cols-2 gap-4">
            <div>
              <label className="block text-[11px] font-mono uppercase tracking-[0.1em] text-ink-muted mb-1">
                Target Company Name
              </label>
              <div className="relative">
                <Building2 className="w-4 h-4 text-terracotta absolute left-3 top-3" />
                <input
                  type="text"
                  required
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder="e.g. Stripe, Microsoft, Razorpay"
                  className="w-full pl-9 pr-3 py-2.5 rounded-lg border border-rule bg-paper/50 text-sm text-ink focus:outline-none focus:bg-cream focus:border-ink transition"
                />
              </div>
              <p className="text-[11px] text-ink-muted mt-1">
                Public company context is fetched automatically to sharpen role fit.
              </p>
            </div>

            <div>
              <label className="block text-[11px] font-mono uppercase tracking-[0.1em] text-ink-muted mb-1">
                Target Job Role
              </label>
              <div className="relative">
                <Briefcase className="w-4 h-4 text-ink-faint absolute left-3 top-3" />
                <input
                  type="text"
                  required
                  value={jobTitle}
                  onChange={(e) => setJobTitle(e.target.value)}
                  placeholder="e.g. Senior Full Stack Engineer"
                  className="w-full pl-9 pr-3 py-2.5 rounded-lg border border-rule bg-paper/50 text-sm text-ink focus:outline-none focus:bg-cream focus:border-ink transition"
                />
              </div>
              <p className="text-[11px] text-ink-muted mt-1">
                Combined with the JD below to prioritize relevant experience.
              </p>
            </div>
          </div>

          {jdMode === 'text' || jdMode === 'url' || jdMode === 'auto' ? (
            <textarea
              rows={6}
              value={jdText}
              onChange={(e) => setJdText(e.target.value)}
              placeholder={
                jdMode === 'url'
                  ? 'Fetched job description text will appear here so you can review or tweak it before generating...'
                  : jdMode === 'auto'
                    ? 'Auto-found job description text will appear here so you can verify or tweak it before generating...'
                    : 'Paste the full job description here (requirements, responsibilities, skills)...'
              }
              className="w-full rounded-xl border border-rule bg-paper/50 p-3.5 text-sm text-ink focus:outline-none focus:bg-cream focus:border-ink transition"
            />
          ) : (
            <label className="flex flex-col items-center justify-center border-2 border-dashed border-rule hover:border-terracotta rounded-xl p-6 cursor-pointer bg-paper/60 hover:bg-terracotta-soft/40 transition">
              <FileUp className="w-7 h-7 text-terracotta mb-2" />
              <span className="text-sm font-semibold text-ink">
                {jdFile ? jdFile.name : 'Click to choose a job description file'}
              </span>
              <span className="text-xs text-ink-muted mt-1">PDF, DOCX, DOC, TXT (max 5 MB)</span>
              <input
                type="file"
                accept=".pdf,.docx,.doc,.txt"
                className="hidden"
                onChange={(e) => setJdFile(e.target.files?.[0] || null)}
              />
            </label>
          )}
        </section>

        {/* Step 3: Template & Density */}
        <section className="space-y-4 pt-6 border-t border-rule">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-bold text-ink flex items-center gap-2.5">
              <span className="w-7 h-7 rounded-md bg-ink text-cream font-mono text-xs font-bold flex items-center justify-center">
                03
              </span>
              ATS-Safe Template &amp; Page Density
            </h2>
            <div className="inline-flex rounded-lg bg-paper border border-rule p-1 text-xs font-semibold">
              {(['compact', 'standard', 'comfortable'] as DensityKey[]).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDensity(d)}
                  className={`px-3 py-1 rounded-md capitalize transition ${
                    density === d
                      ? 'bg-cream text-ink shadow-sm border border-rule/80'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {TEMPLATES.map((t) => {
              const selected = template === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setTemplate(t.key)}
                  className={`text-left rounded-xl border p-3.5 transition ${
                    selected
                      ? 'border-ink bg-ink text-cream shadow-paper'
                      : 'border-rule hover:border-ink-muted bg-cream text-ink'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-sm">{t.title}</span>
                    {selected && <Check className="w-4 h-4 text-terracotta-border" />}
                  </div>
                  <p
                    className={`text-[11px] mt-1.5 leading-relaxed ${
                      selected ? 'text-cream/75' : 'text-ink-muted'
                    }`}
                  >
                    {t.subtitle}
                  </p>
                </button>
              );
            })}
          </div>
        </section>

        {running && (
          <div className="rounded-2xl bg-paper border border-rule p-5 space-y-4 shadow-paper">
            {/* Top row: message, live percentage, elapsed time */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-terracotta-soft border border-terracotta-border flex items-center justify-center shrink-0">
                  <Loader2 className="w-4 h-4 animate-spin text-terracotta" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs sm:text-sm font-bold text-ink truncate">
                    {stageMessage || 'Preparing optimization pipeline...'}
                  </p>
                  <p className="text-[11px] font-mono text-ink-muted">
                    Step {activeIdx + 1} of {PIPELINE_STEPS.length} · {PIPELINE_STEPS[activeIdx]?.label}
                    {elapsedSec >= 15 ? ' · Waiting for cloud service (no timeout)' : ''}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <span className="font-mono text-xs px-2.5 py-1 rounded-md bg-cream border border-rule text-ink-soft">
                  {formattedElapsed}
                </span>
                <span className="font-mono text-sm font-bold text-terracotta min-w-[42px] text-right">
                  {progressPct}%
                </span>
              </div>
            </div>

            {/* Smooth continuous progress bar with animated sheen */}
            <div className="w-full h-3 rounded-full bg-linen border border-rule overflow-hidden">
              <div
                className="h-full rounded-full bg-terracotta progress-bar-sheen transition-all duration-700 ease-out"
                style={{ width: `${progressPct}%` }}
                role="progressbar"
                aria-valuenow={progressPct}
                aria-valuemin={0}
                aria-valuemax={100}
              />
            </div>

            {/* Step checkpoints */}
            <div className="grid grid-cols-4 sm:grid-cols-7 gap-2 pt-1">
              {PIPELINE_STEPS.map((step, idx) => {
                const done = idx < activeIdx;
                const active = idx === activeIdx;
                return (
                  <div
                    key={step.key}
                    className={`flex items-center gap-1.5 px-2 py-1.5 rounded-lg border text-[11px] font-mono transition ${
                      done
                        ? 'bg-forest-soft border-forest-border text-forest font-semibold'
                        : active
                          ? 'bg-terracotta-soft border-terracotta-border text-terracotta font-bold'
                          : 'bg-cream/60 border-rule/80 text-ink-faint'
                    }`}
                  >
                    {done ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-forest shrink-0" />
                    ) : (
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          active ? 'bg-terracotta animate-pulse' : 'bg-rule'
                        }`}
                      />
                    )}
                    <span className="truncate">{step.label}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {error && (
          <div className="rounded-xl bg-terracotta-soft border border-terracotta-border px-4 py-3 text-sm text-terracotta-dark">
            {error}
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2 border-t border-rule/70">
          <p className="text-xs text-ink-muted inline-flex items-center gap-1.5">
            <FileText className="w-3.5 h-3.5 text-forest shrink-0" />
            {isDemo
              ? 'Demo mode: 1 optimization at a time · history is not saved here — download your PDF right after generating.'
              : 'Every tailored bullet is audited against your original resume with 5-factor scoring.'}
          </p>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={running || checkingGaps}
              onClick={() => {
                setError(null);
                if (validateFormInputs()) void runGeneration();
              }}
              className="px-4 py-3 rounded-xl border border-rule bg-cream hover:border-ink-muted disabled:opacity-60 text-xs sm:text-sm font-semibold text-ink transition"
            >
              Skip check &amp; generate
            </button>
            <button
              type="submit"
              disabled={running || checkingGaps}
              className="btn-accent inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl disabled:opacity-60 font-semibold text-sm"
            >
              {checkingGaps ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Checking Missing Details...
                </>
              ) : running ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Tailoring Resume...
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  Check Details &amp; Continue
                </>
              )}
            </button>
          </div>
        </div>
      </form>
      )}

      {result && (
        <div className="space-y-4">
          {isDemo && (
            <div className="rounded-xl bg-ochre-soft border border-ochre-border px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-ink-soft">
              <span>
                <strong className="text-ink">Heads up:</strong> Download your PDF now — demo runs are
                not saved in History, so you will lose this result when you leave.
              </span>
              {onCreateAccount && (
                <button
                  type="button"
                  onClick={onCreateAccount}
                  className="font-semibold text-terracotta hover:text-terracotta-dark underline underline-offset-2 shrink-0"
                >
                  Create a free account to save future history
                </button>
              )}
            </div>
          )}
          <ResultView
            detail={result}
            onUpdated={(updated) => {
              setResult(updated);
              onGenerated();
            }}
          />
        </div>
      )}
    </div>
  );
}
