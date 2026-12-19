import { useState, type FormEvent } from 'react';
import {
  Briefcase,
  Check,
  CheckCircle2,
  FileText,
  FileUp,
  Loader2,
  Sparkles,
  UploadCloud,
} from 'lucide-react';
import {
  ApiClientError,
  generateOptimizedResumeStream,
  getGeneratedResumeDetail,
} from '../api';
import type { DensityKey, GeneratedResumeDetail, ResumeItem, TemplateKey } from '../types';
import { ResultView } from './ResultView';

interface StudioViewProps {
  resumes: ResumeItem[];
  preselectedResumeId?: string;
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
  { key: 'keywords', label: 'Keywords' },
  { key: 'optimizing', label: 'Optimize' },
  { key: 'verifying', label: 'Verify' },
  { key: 'rendering', label: 'Render PDF' },
  { key: 'saving', label: 'Save' },
];

export function StudioView({
  resumes,
  preselectedResumeId,
  onGenerated,
}: StudioViewProps) {
  const [resumeSourceMode, setResumeSourceMode] = useState<'upload' | 'existing'>(
    preselectedResumeId ? 'existing' : 'upload',
  );
  const [selectedResumeId, setSelectedResumeId] = useState(preselectedResumeId || '');
  const [resumeFile, setResumeFile] = useState<File | null>(null);

  const [jdMode, setJdMode] = useState<'text' | 'file'>('text');
  const [jdText, setJdText] = useState('');
  const [jdFile, setJdFile] = useState<File | null>(null);

  const [companyName, setCompanyName] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [template, setTemplate] = useState<TemplateKey>('classic');
  const [density, setDensity] = useState<DensityKey>('standard');

  const [running, setRunning] = useState(false);
  const [currentStage, setCurrentStage] = useState<string>('parsing');
  const [stageMessage, setStageMessage] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<GeneratedResumeDetail | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (resumeSourceMode === 'upload' && !resumeFile) {
      setError('Please select a resume file to upload.');
      return;
    }
    if (resumeSourceMode === 'existing' && !selectedResumeId) {
      setError('Please choose an existing resume from your library.');
      return;
    }
    if (jdMode === 'text' && jdText.trim().length < 20) {
      setError('Job description text must be at least 20 characters.');
      return;
    }
    if (jdMode === 'file' && !jdFile) {
      setError('Please select a job description file.');
      return;
    }

    setRunning(true);
    setCurrentStage('parsing');
    setStageMessage('Starting optimization pipeline...');

    try {
      const summary = await generateOptimizedResumeStream(
        {
          resumeId: resumeSourceMode === 'existing' ? selectedResumeId : undefined,
          resumeFile: resumeSourceMode === 'upload' ? resumeFile || undefined : undefined,
          jobDescriptionText: jdMode === 'text' ? jdText.trim() : undefined,
          jobDescriptionFile: jdMode === 'file' ? jdFile || undefined : undefined,
          companyName: companyName.trim(),
          jobTitle: jobTitle.trim(),
          template,
          density,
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

  const activeIdx = PIPELINE_STEPS.findIndex((s) => s.key === currentStage);

  return (
    <div className="space-y-8">
      <form
        onSubmit={handleSubmit}
        className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 md:p-8 space-y-8"
      >
        {/* Step 1: Resume Source */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <span className="w-6 h-6 rounded-full bg-indigo-600 text-white text-xs font-bold flex items-center justify-center">
                1
              </span>
              Your Resume
            </h2>
            {resumes.length > 0 && (
              <div className="inline-flex rounded-lg bg-slate-100 p-1 text-xs font-medium">
                <button
                  type="button"
                  onClick={() => setResumeSourceMode('upload')}
                  className={`px-3 py-1.5 rounded-md transition ${
                    resumeSourceMode === 'upload'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600'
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
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600'
                  }`}
                >
                  Saved Library ({resumes.length})
                </button>
              </div>
            )}
          </div>

          {resumeSourceMode === 'upload' ? (
            <label className="flex flex-col items-center justify-center border-2 border-dashed border-slate-300 hover:border-indigo-400 rounded-xl p-6 cursor-pointer bg-slate-50/70 transition">
              <UploadCloud className="w-8 h-8 text-indigo-600 mb-2" />
              <span className="text-sm font-medium text-slate-800">
                {resumeFile ? resumeFile.name : 'Click to choose a resume file'}
              </span>
              <span className="text-xs text-slate-500 mt-1">
                Supports PDF, DOCX, DOC, TXT, PNG, JPG, JPEG (max 10 MB)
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
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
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

        {/* Step 2: Target Job Description */}
        <section className="space-y-4 pt-6 border-t border-slate-100">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <span className="w-6 h-6 rounded-full bg-indigo-600 text-white text-xs font-bold flex items-center justify-center">
                2
              </span>
              Target Role &amp; Job Description
            </h2>
            <div className="inline-flex rounded-lg bg-slate-100 p-1 text-xs font-medium">
              <button
                type="button"
                onClick={() => setJdMode('text')}
                className={`px-3 py-1.5 rounded-md transition ${
                  jdMode === 'text' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Paste Text
              </button>
              <button
                type="button"
                onClick={() => setJdMode('file')}
                className={`px-3 py-1.5 rounded-md transition ${
                  jdMode === 'file' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Upload File
              </button>
            </div>
          </div>

          <div className="grid md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600 mb-1">
                Company Name
              </label>
              <div className="relative">
                <Briefcase className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                <input
                  type="text"
                  required
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder="e.g. Acme Corp"
                  className="w-full pl-9 pr-3 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600 mb-1">
                Job Title
              </label>
              <div className="relative">
                <FileText className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                <input
                  type="text"
                  required
                  value={jobTitle}
                  onChange={(e) => setJobTitle(e.target.value)}
                  placeholder="e.g. Senior Full Stack Engineer"
                  className="w-full pl-9 pr-3 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            </div>
          </div>

          {jdMode === 'text' ? (
            <textarea
              rows={6}
              value={jdText}
              onChange={(e) => setJdText(e.target.value)}
              placeholder="Paste the full job description here (requirements, responsibilities, skills)..."
              className="w-full rounded-xl border border-slate-300 p-3.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          ) : (
            <label className="flex flex-col items-center justify-center border-2 border-dashed border-slate-300 hover:border-indigo-400 rounded-xl p-6 cursor-pointer bg-slate-50/70 transition">
              <FileUp className="w-7 h-7 text-indigo-600 mb-2" />
              <span className="text-sm font-medium text-slate-800">
                {jdFile ? jdFile.name : 'Click to choose a job description file'}
              </span>
              <span className="text-xs text-slate-500 mt-1">PDF, DOCX, DOC, TXT (max 5 MB)</span>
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
        <section className="space-y-4 pt-6 border-t border-slate-100">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <span className="w-6 h-6 rounded-full bg-indigo-600 text-white text-xs font-bold flex items-center justify-center">
                3
              </span>
              ATS-Safe Template &amp; Page Density
            </h2>
            <div className="inline-flex rounded-lg bg-slate-100 p-1 text-xs font-medium">
              {(['compact', 'standard', 'comfortable'] as DensityKey[]).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDensity(d)}
                  className={`px-3 py-1 rounded-md capitalize transition ${
                    density === d ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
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
                      ? 'border-indigo-600 bg-indigo-50/60 ring-2 ring-indigo-600/20'
                      : 'border-slate-200 hover:border-slate-300 bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-sm text-slate-900">{t.title}</span>
                    {selected && <Check className="w-4 h-4 text-indigo-600" />}
                  </div>
                  <p className="text-[11px] text-slate-600 mt-1.5 leading-relaxed">{t.subtitle}</p>
                </button>
              );
            })}
          </div>
        </section>

        {running && (
          <div className="rounded-xl bg-indigo-50/70 border border-indigo-200 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-xs font-semibold text-indigo-800">
                <Loader2 className="w-4 h-4 animate-spin" />
                {stageMessage}
              </span>
              <span className="text-[11px] text-indigo-600 font-medium">
                Live Pipeline Stream
              </span>
            </div>
            <div className="grid grid-cols-6 gap-2">
              {PIPELINE_STEPS.map((step, idx) => {
                const done = idx < activeIdx;
                const active = idx === activeIdx;
                return (
                  <div key={step.key} className="space-y-1">
                    <div
                      className={`h-1.5 rounded-full transition ${
                        done
                          ? 'bg-emerald-500'
                          : active
                            ? 'bg-indigo-600 animate-pulse'
                            : 'bg-slate-200'
                      }`}
                    />
                    <div className="flex items-center gap-1 text-[10px] font-medium text-slate-600">
                      {done && <CheckCircle2 className="w-3 h-3 text-emerald-600" />}
                      <span className={active ? 'text-indigo-700 font-bold' : ''}>{step.label}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {error && (
          <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm text-rose-700">
            {error}
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2">
          <p className="text-xs text-slate-500">
            Every generated bullet is verified against your original resume with 5-factor ATS scoring.
          </p>

          <button
            type="submit"
            disabled={running}
            className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white font-semibold text-sm shadow-sm transition"
          >
            {running ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Optimizing Resume...
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                Optimize &amp; Score Resume
              </>
            )}
          </button>
        </div>
      </form>

      {result && (
        <ResultView
          detail={result}
          onUpdated={(updated) => {
            setResult(updated);
            onGenerated();
          }}
        />
      )}
    </div>
  );
}
