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
      {analytics && (
        <section className="grid grid-cols-2 md:grid-cols-5 gap-3">
          {[
            { label: 'Uploaded Resumes', value: String(analytics.uploadedResumes) },
            { label: 'Generated Resumes', value: String(analytics.generatedResumes) },
            { label: 'Average ATS Score', value: `${analytics.averageAtsScore}/100` },
            { label: 'Best ATS Score', value: `${analytics.bestAtsScore}/100` },
            { label: 'Avg Run Time', value: `${analytics.averageProcessingSeconds}s` },
          ].map((stat) => (
            <div
              key={stat.label}
              className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm"
            >
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                <BarChart3 className="w-3.5 h-3.5 text-indigo-500" />
                {stat.label}
              </div>
              <p className="text-xl font-bold text-slate-900 mt-1">{stat.value}</p>
            </div>
          ))}
        </section>
      )}

      {error && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {/* Generation History */}
      <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-slate-900">Generated Resumes History</h2>
            <p className="text-xs text-slate-500">All optimization runs, ATS scores, and downloadable artifacts.</p>
          </div>
          <span className="text-xs font-medium text-slate-500">{generations.length} runs</span>
        </div>

        {generations.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No generations yet. Run your first optimization in the Studio tab!
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {generations.map((item) => (
              <div
                key={item.id}
                className="px-6 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-slate-50/70 transition"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-sm text-slate-900">
                      {item.jobTitle || 'Untitled Role'} {item.companyName ? `at ${item.companyName}` : ''}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-semibold uppercase ${
                        item.status === 'completed'
                          ? 'bg-emerald-50 text-emerald-700'
                          : item.status === 'failed'
                            ? 'bg-rose-50 text-rose-700'
                            : 'bg-amber-50 text-amber-700'
                      }`}
                    >
                      {item.status}
                    </span>
                    {item.template && (
                      <span className="px-2 py-0.5 rounded-full text-[11px] bg-slate-100 text-slate-600 capitalize">
                        {item.template}
                      </span>
                    )}
                    {typeof item.atsScore === 'number' && (
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-indigo-50 text-indigo-700">
                        ATS {item.atsScore}/100
                      </span>
                    )}
                    {item.pageCount && (
                      <span className="px-2 py-0.5 rounded-full text-[11px] bg-slate-100 text-slate-600">
                        {item.pageCount}p
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500">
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
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 hover:bg-white text-xs font-medium text-slate-700 transition"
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
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-xs font-medium text-white transition"
                    >
                      <Download className="w-3.5 h-3.5" />
                      PDF
                    </button>
                    <button
                      type="button"
                      disabled={busyId === item.generatedResumeId}
                      onClick={() => handleDeleteGenerated(item.generatedResumeId!)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition"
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
      <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-slate-900">Uploaded Source Resumes</h2>
            <p className="text-xs text-slate-500">Parsed resumes stored for quick reuse.</p>
          </div>
          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium cursor-pointer transition">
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
          <div className="p-8 text-center text-sm text-slate-500">
            No saved resumes yet.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {resumes.map((r) => (
              <div
                key={r.id}
                className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                    <FileText className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="text-sm font-medium text-slate-900">{r.fileName}</p>
                    <p className="text-xs text-slate-500">
                      {r.fileType.toUpperCase()} · {Math.round(r.fileSize / 1024)} KB · Uploaded{' '}
                      {new Date(r.createdAt).toLocaleDateString()}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onUseResume(r.id)}
                    className="px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-medium transition"
                  >
                    Use in Studio
                  </button>
                  <button
                    type="button"
                    disabled={busyId === r.id}
                    onClick={() => handleDeleteResume(r.id)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition"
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
