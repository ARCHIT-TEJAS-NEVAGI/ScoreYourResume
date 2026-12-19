import { useEffect, useState } from 'react';
import { BarChart3, Download, Eye, FileText, Trash2, Upload } from 'lucide-react';
import {
  deleteGeneratedResume,
  deleteResume,
  downloadArtifact,
  getAnalyticsSummary,
  getGeneratedResumeDetail,
  uploadResume,
} from '../api';
import type {
  AnalyticsSummary,
  GeneratedResumeDetail,
  GenerationHistoryItem,
  ResumeItem,
} from '../types';
import { ResultView } from './ResultView';
import { ScoreTrendCard } from './ScoreTrendCard';

interface HistoryViewProps {
  resumes: ResumeItem[];
  generations: GenerationHistoryItem[];
  onRefresh: () => void;
  onUseResume: (resumeId: string) => void;
}

export function HistoryView({
  resumes,
  generations,
  onRefresh,
  onUseResume,
}: HistoryViewProps) {
  const [selectedDetail, setSelectedDetail] = useState<GeneratedResumeDetail | null>(null);
  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getAnalyticsSummary()
      .then(setAnalytics)
      .catch(() => {});
  }, [generations.length, resumes.length]);

  async function handleInspect(generatedResumeId: string) {
    setError(null);
    setBusyId(generatedResumeId);
    try {
      const detail = await getGeneratedResumeDetail(generatedResumeId);
      setSelectedDetail(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load details.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteGenerated(generatedResumeId: string) {
    setError(null);
    setBusyId(generatedResumeId);
    try {
      await deleteGeneratedResume(generatedResumeId);
      if (selectedDetail?.id === generatedResumeId) setSelectedDetail(null);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete generated resume.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteResume(resumeId: string) {
    setError(null);
    setBusyId(resumeId);
    try {
      await deleteResume(resumeId);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete resume.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleQuickUpload(file: File | undefined) {
    if (!file) return;
    setError(null);
    setBusyId('upload');
    try {
      await uploadResume(file);
      onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-8">
      <div className="border-b border-rule pb-5">
        <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-terracotta">
          Archive &amp; Metrics
        </p>
        <h1 className="font-serif text-4xl text-ink leading-tight mt-0.5">
          Your tailored <span className="italic">editions</span> &amp; library.
        </h1>
      </div>

      {analytics && (
        <section className="grid grid-cols-2 md:grid-cols-5 gap-3">
          {[
            { label: 'Uploaded Resumes', value: String(analytics.uploadedResumes) },
            { label: 'Tailored Editions', value: String(analytics.generatedResumes) },
            { label: 'Average Score', value: `${analytics.averageAtsScore}/100` },
            { label: 'Best Score', value: `${analytics.bestAtsScore}/100` },
            { label: 'Avg Run Time', value: `${analytics.averageProcessingSeconds}s` },
          ].map((stat) => (
            <div
              key={stat.label}
              className="paper-card rounded-xl p-4"
            >
              <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-[0.1em] text-ink-muted">
                <BarChart3 className="w-3.5 h-3.5 text-terracotta" />
                {stat.label}
              </div>
              <p className="font-mono text-2xl font-bold text-ink mt-1.5">{stat.value}</p>
            </div>
          ))}
        </section>
      )}

      <ScoreTrendCard generations={generations} />

      {error && (
        <div className="rounded-xl bg-terracotta-soft border border-terracotta-border px-4 py-3 text-sm text-terracotta-dark">
          {error}
        </div>
      )}

      {/* Generation History */}
      <section className="paper-card rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-rule flex items-center justify-between bg-paper/50">
          <div>
            <h2 className="text-base font-bold text-ink">Tailored Resumes History</h2>
            <p className="text-xs text-ink-muted">All optimization runs, ATS scores, and downloadable PDFs.</p>
          </div>
          <span className="font-mono text-xs text-ink-muted">{generations.length} runs</span>
        </div>

        {generations.length === 0 ? (
          <div className="p-8 text-center text-sm text-ink-muted">
            No generations yet. Run your first optimization in the Studio tab!
          </div>
        ) : (
          <div className="divide-y divide-rule/70">
            {generations.map((item) => (
              <div
                key={item.id}
                className="px-6 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-paper/60 transition"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-sm text-ink">
                      {item.jobTitle || 'Untitled Role'} {item.companyName ? `at ${item.companyName}` : ''}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold uppercase border ${
                        item.status === 'completed'
                          ? 'bg-forest-soft text-forest border-forest-border'
                          : item.status === 'failed'
                            ? 'bg-terracotta-soft text-terracotta-dark border-terracotta-border'
                            : 'bg-ochre-soft text-ochre border-ochre-border'
                      }`}
                    >
                      {item.status}
                    </span>
                    {item.template && (
                      <span className="px-2 py-0.5 rounded-full text-[11px] bg-linen text-ink-soft capitalize">
                        {item.template}
                      </span>
                    )}
                    {typeof item.atsScore === 'number' && (
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-mono font-bold bg-forest-soft text-forest border border-forest-border">
                        ATS {item.atsScore}/100
                      </span>
                    )}
                    {item.pageCount && (
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-mono bg-linen text-ink-soft">
                        {item.pageCount}p
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-ink-muted">
                    {new Date(item.createdAt).toLocaleString()}
                    {item.processingTime ? ` · ${item.processingTime}` : ''}
                    {item.tokensUsed?.total ? ` · ~${item.tokensUsed.total} tokens` : ''}
                    {item.error?.message ? ` · Error: ${item.error.message}` : ''}
                  </p>
                </div>

                {item.generatedResumeId && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busyId === item.generatedResumeId}
                      onClick={() => handleInspect(item.generatedResumeId!)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rule bg-cream hover:border-ink-muted text-xs font-semibold text-ink transition"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Inspect
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        downloadArtifact(
                          item.generatedResumeId!,
                          'pdf',
                          `${item.companyName || 'resume'}-${item.jobTitle || 'ats'}`,
                        )
                      }
                      className="btn-accent inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold"
                    >
                      <Download className="w-3.5 h-3.5" />
                      PDF
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        downloadArtifact(
                          item.generatedResumeId!,
                          'docx',
                          `${item.companyName || 'resume'}-${item.jobTitle || 'ats'}`,
                        )
                      }
                      className="btn-ink inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      Word
                    </button>
                    <button
                      type="button"
                      disabled={busyId === item.generatedResumeId}
                      onClick={() => handleDeleteGenerated(item.generatedResumeId!)}
                      className="p-1.5 rounded-lg text-ink-faint hover:text-terracotta hover:bg-terracotta-soft transition"
                      title="Delete generated resume"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {selectedDetail && (
        <ResultView
          detail={selectedDetail}
          onUpdated={(updated) => {
            setSelectedDetail(updated);
            onRefresh();
          }}
        />
      )}

      {/* Uploaded Source Resumes */}
      <section className="paper-card rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-rule flex items-center justify-between bg-paper/50">
          <div>
            <h2 className="text-base font-bold text-ink">Uploaded Source Resumes</h2>
            <p className="text-xs text-ink-muted">Parsed resumes stored for quick reuse.</p>
          </div>
          <label className="btn-ink inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            {busyId === 'upload' ? 'Uploading...' : 'Upload Resume'}
            <input
              type="file"
              accept=".pdf,.docx,.doc,.txt,.png,.jpg,.jpeg,.jfif"
              className="hidden"
              onChange={(e) => handleQuickUpload(e.target.files?.[0])}
            />
          </label>
        </div>

        {resumes.length === 0 ? (
          <div className="p-8 text-center text-sm text-ink-muted">
            No saved resumes yet.
          </div>
        ) : (
          <div className="divide-y divide-rule/70">
            {resumes.map((r) => (
              <div
                key={r.id}
                className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-lg bg-terracotta-soft border border-terracotta-border text-terracotta flex items-center justify-center shrink-0">
                    <FileText className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-ink">{r.fileName}</p>
                    <p className="text-xs font-mono text-ink-muted">
                      {r.fileType.toUpperCase()} · {Math.round(r.fileSize / 1024)} KB ·{' '}
                      {new Date(r.createdAt).toLocaleDateString()}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onUseResume(r.id)}
                    className="px-3 py-1.5 rounded-lg border border-rule bg-paper hover:bg-linen text-ink text-xs font-semibold transition"
                  >
                    Use in Studio
                  </button>
                  <button
                    type="button"
                    disabled={busyId === r.id}
                    onClick={() => handleDeleteResume(r.id)}
                    className="p-1.5 rounded-lg text-ink-faint hover:text-terracotta hover:bg-terracotta-soft transition"
                    title="Delete resume"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
