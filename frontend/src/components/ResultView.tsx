import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Building2,
  CheckCircle2,
  Code2,
  Download,
  ExternalLink,
  Eye,
  FileText,
  GitCompare,
  Loader2,
  Mail,
  Minimize2,
  Plus,
  ShieldCheck,
  Sparkles,
  Wand2,
  XCircle,
} from 'lucide-react';
import {
  ApiClientError,
  compactGeneratedResume,
  downloadArtifact,
  improveGeneratedResume,
} from '../api';
import type { DensityKey, GeneratedResumeDetail, TemplateKey } from '../types';
import { BeforeAfterPreview } from './BeforeAfterPreview';
import { CoverLetterPanel } from './CoverLetterPanel';
import { InlineEditorPanel } from './InlineEditorPanel';

interface ResultViewProps {
  detail: GeneratedResumeDetail;
  onUpdated?: (updated: GeneratedResumeDetail) => void;
}

function getScoreStyle(score: number) {
  if (score >= 90) return { label: 'Excellent', ring: 'text-forest bg-forest-soft border-forest-border' };
  if (score >= 75) return { label: 'Strong', ring: 'text-ink bg-linen border-rule' };
  if (score >= 60) return { label: 'Fair', ring: 'text-ochre bg-ochre-soft border-ochre-border' };
  return { label: 'Needs Work', ring: 'text-terracotta bg-terracotta-soft border-terracotta-border' };
}

type SectionKey = 'summary' | 'skills' | 'experience' | 'projects';

export function ResultView({ detail, onUpdated }: ResultViewProps) {
  const [tab, setTab] = useState<'improve' | 'preview' | 'analysis' | 'cover' | 'json'>('improve');
  const [previewMode, setPreviewMode] = useState<'compare' | 'editor' | 'full'>('compare');
  const [downloading, setDownloading] = useState<'pdf' | 'html' | 'docx' | null>(null);
  const [compacting, setCompacting] = useState(false);
  const [dlError, setDlError] = useState<string | null>(null);

  const [selectedSuggestionIds, setSelectedSuggestionIds] = useState<string[]>([]);
  const [selectedKeywords, setSelectedKeywords] = useState<Record<SectionKey, string[]>>({
    summary: [],
    skills: [],
    experience: [],
    projects: [],
  });
  const [customKwInputs, setCustomKwInputs] = useState<Record<SectionKey, string>>({
    summary: '',
    skills: '',
    experience: '',
    projects: '',
  });
  const [customNotes, setCustomNotes] = useState('');
  const [targetTemplate, setTargetTemplate] = useState<TemplateKey>(detail.template);
  const [targetDensity, setTargetDensity] = useState<DensityKey>(detail.density || 'standard');
  const [improving, setImproving] = useState(false);
  const [improveError, setImproveError] = useState<string | null>(null);

  useEffect(() => {
    const plan = detail.improvementPlan;
    setTargetTemplate(detail.template);
    setTargetDensity(detail.density || 'standard');
    setImproveError(null);
    if (plan) {
      setSelectedSuggestionIds(
        plan.suggestions.filter((s) => s.priority === 'high').map((s) => s.id),
      );
      const nextKw: Record<SectionKey, string[]> = {
        summary: [],
        skills: [],
        experience: [],
        projects: [],
      };
      for (const group of plan.highLevelKeywordsBySection) {
        nextKw[group.section] = group.suggestedKeywords.slice(0, 4);
      }
      setSelectedKeywords(nextKw);
    }
    if (detail.parentGeneratedResumeId) {
      setTab('preview');
    }
  }, [detail]);

  const scoreMeta = getScoreStyle(detail.atsScore);
  const verification = detail.verificationReport?.raw;
  const matched = detail.keywordMatch?.matchedKeywords || [];
  const missing = detail.keywordMatch?.missingKeywords || [];
  const strengths = detail.optimizedResumeJson?.atsAnalysis?.strengths || [];
  const improvements = detail.optimizedResumeJson?.atsAnalysis?.improvements || [];
  const plan = detail.improvementPlan;
  const breakdown = detail.scoreBreakdown;
  const diff = detail.resumeDiff;

  async function handleDownload(format: 'pdf' | 'html' | 'docx') {
    setDlError(null);
    setDownloading(format);
    try {
      const slug = `${detail.companyName}_${detail.jobTitle}`
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      await downloadArtifact(detail.id, format, slug || 'optimized-resume');
    } catch (err) {
      setDlError(err instanceof Error ? err.message : 'Download failed');
    } finally {
      setDownloading(null);
    }
  }

  async function handleCompact() {
    setDlError(null);
    setCompacting(true);
    try {
      const updated = await compactGeneratedResume(detail.id);
      setTab('preview');
      onUpdated?.(updated);
    } catch (err) {
      setDlError(err instanceof ApiClientError ? err.message : 'Failed to compact resume.');
    } finally {
      setCompacting(false);
    }
  }

  function toggleSuggestion(id: string) {
    setSelectedSuggestionIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  function toggleKeyword(section: SectionKey, keyword: string) {
    setSelectedKeywords((prev) => {
      const current = prev[section] || [];
      const exists = current.some((k) => k.toLowerCase() === keyword.toLowerCase());
      return {
        ...prev,
        [section]: exists
          ? current.filter((k) => k.toLowerCase() !== keyword.toLowerCase())
          : [...current, keyword],
      };
    });
  }

  function addCustomKeyword(section: SectionKey) {
    const raw = customKwInputs[section].trim();
    if (!raw) return;
    setSelectedKeywords((prev) => {
      const current = prev[section] || [];
      if (current.some((k) => k.toLowerCase() === raw.toLowerCase())) return prev;
      return { ...prev, [section]: [...current, raw] };
    });
    setCustomKwInputs((prev) => ({ ...prev, [section]: '' }));
  }

  async function handleApplyImprovements() {
    setImproveError(null);
    setImproving(true);
    try {
      const directives = (plan?.suggestions || [])
        .filter((s) => selectedSuggestionIds.includes(s.id))
        .map((s) => s.actionDirective);

      const updated = await improveGeneratedResume(detail.id, {
        selectedDirectives: directives,
        keywordsBySection: selectedKeywords,
        customNotes: customNotes.trim() || undefined,
        template: targetTemplate,
        density: targetDensity,
      });

      setCustomNotes('');
      setTab('preview');
      onUpdated?.(updated);
    } catch (err) {
      setImproveError(
        err instanceof ApiClientError
          ? err.message
          : 'Failed to generate improved resume PDF.',
      );
    } finally {
      setImproving(false);
    }
  }

  const scoreDelta =
    typeof detail.previousAtsScore === 'number'
      ? detail.atsScore - detail.previousAtsScore
      : null;

  return (
    <div className="space-y-6">
      {/* Header Summary Card */}
      <div className="paper-card rounded-2xl p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-4">
            <div
              className={`w-20 h-20 rounded-2xl border flex flex-col items-center justify-center shrink-0 ${scoreMeta.ring}`}
            >
              <span className="font-mono text-2xl font-bold leading-none">{detail.atsScore}</span>
              <span className="text-[10px] font-mono uppercase tracking-wider mt-1">
                {scoreMeta.label}
              </span>
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-serif text-3xl text-ink leading-none">
                  {detail.jobTitle} <span className="italic text-ink-muted">for</span> {detail.companyName}
                </h2>
                <span className="px-2.5 py-0.5 text-[11px] font-mono rounded-full bg-linen text-ink-soft capitalize">
                  {detail.template} · {detail.density || 'standard'}
                </span>
                <span
                  className={`px-2.5 py-0.5 text-[11px] font-mono font-medium rounded-full border ${
                    (detail.pageCount || 1) === 1
                      ? 'bg-forest-soft text-forest border-forest-border'
                      : 'bg-ochre-soft text-ochre border-ochre-border'
                  }`}
                >
                  {detail.pageCount || 1} {(detail.pageCount || 1) === 1 ? 'Page (Ideal)' : 'Pages'}
                </span>
                {typeof detail.previousAtsScore === 'number' && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 text-[11px] font-mono font-semibold rounded-full bg-terracotta-soft text-terracotta-dark border border-terracotta-border">
                    {detail.previousAtsScore}
                    <ArrowRight className="w-3 h-3" />
                    {detail.atsScore}
                    {scoreDelta !== null && scoreDelta > 0 ? ` (+${scoreDelta})` : ''}
                  </span>
                )}
                {verification && (
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-0.5 text-[11px] font-medium rounded-full border ${
                      verification.passed
                        ? 'bg-forest-soft text-forest border-forest-border'
                        : 'bg-terracotta-soft text-terracotta-dark border-terracotta-border'
                    }`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    {verification.passed ? 'Verified Truthful' : 'Verification Failed'}
                  </span>
                )}
              </div>
              <p className="text-xs font-mono text-ink-muted mt-1.5">
                {new Date(detail.generatedAt).toLocaleString()} · {detail.wordCount ?? '—'} words · {detail.id}
              </p>

              {verification && (
                <div className="flex flex-wrap gap-4 mt-2.5 text-xs text-ink-soft">
                  <span>Truthfulness: <strong className="font-mono text-ink">{verification.truthfulnessScore ?? '—'}%</strong></span>
                  <span>ATS Compliance: <strong className="font-mono text-ink">{verification.atsComplianceScore ?? '—'}%</strong></span>
                  <span>Info Retention: <strong className="font-mono text-ink">{verification.informationRetentionScore ?? '—'}%</strong></span>
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {((detail.pageCount || 1) > 1 || detail.density !== 'compact') && (
              <button
                type="button"
                disabled={compacting}
                onClick={handleCompact}
                className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-lg border border-ochre-border bg-ochre-soft hover:bg-ochre-soft/70 disabled:opacity-60 text-ochre text-xs font-semibold transition"
              >
                {compacting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Minimize2 className="w-3.5 h-3.5" />}
                Tighten to 1 Page
              </button>
            )}
            <button
              type="button"
              disabled={downloading !== null}
              onClick={() => handleDownload('pdf')}
              className="btn-accent inline-flex items-center gap-2 px-4 py-2.5 rounded-lg disabled:opacity-60 text-sm font-semibold"
            >
              <Download className="w-4 h-4" />
              {downloading === 'pdf'
                ? 'Downloading...'
                : detail.parentGeneratedResumeId
                  ? 'Download Ready-Made PDF'
                  : 'Download PDF'}
            </button>
            <button
              type="button"
              disabled={downloading !== null}
              onClick={() => handleDownload('docx')}
              className="btn-ink inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg disabled:opacity-60 text-sm font-semibold"
            >
              <FileText className="w-4 h-4" />
              {downloading === 'docx' ? 'Exporting...' : 'Word (.docx)'}
            </button>
            <button
              type="button"
              disabled={downloading !== null}
              onClick={() => handleDownload('html')}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg border border-rule bg-cream hover:border-ink-muted disabled:opacity-60 text-ink text-sm font-semibold transition"
            >
              <FileText className="w-4 h-4" />
              HTML
            </button>
          </div>
        </div>

        {dlError && <p className="mt-3 text-sm text-terracotta-dark">{dlError}</p>}
      </div>

      {/* Target Company Brief */}
      {detail.companyProfile && (detail.companyProfile.summary || detail.companyProfile.focusKeywords.length > 0) && (
        <div className="paper-card rounded-2xl p-5 flex flex-col md:flex-row md:items-start justify-between gap-4 bg-paper/70">
          <div className="space-y-1.5 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-terracotta">
                <Building2 className="w-3.5 h-3.5" />
                Target Company Brief
              </span>
              {detail.companyProfile.description && (
                <span className="text-[11px] text-ink-muted">· {detail.companyProfile.description}</span>
              )}
            </div>
            {detail.companyProfile.summary && (
              <p className="text-xs text-ink-soft leading-relaxed">
                {detail.companyProfile.summary}
              </p>
            )}
            {detail.companyProfile.focusKeywords.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {detail.companyProfile.focusKeywords.map((kw) => (
                  <span
                    key={kw}
                    className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-cream border border-rule text-ink-soft capitalize"
                  >
                    {kw}
                  </span>
                ))}
              </div>
            )}
          </div>
          {detail.companyProfile.sourceUrl && (
            <a
              href={detail.companyProfile.sourceUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-rule bg-cream hover:border-ink-muted text-xs font-semibold text-ink shrink-0 transition"
            >
              Source
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>
      )}

      {/* Tabs */}
      <div className="paper-card rounded-2xl overflow-hidden">
        <div className="border-b border-rule px-6 flex flex-wrap items-center gap-5 bg-paper/40">
          <button
            type="button"
            onClick={() => setTab('improve')}
            className={`py-3.5 text-sm font-semibold border-b-2 inline-flex items-center gap-2 transition ${
              tab === 'improve'
                ? 'border-terracotta text-terracotta'
                : 'border-transparent text-ink-muted hover:text-ink'
            }`}
          >
            <Wand2 className="w-4 h-4" />
            Improve &amp; Ready-Made PDF
          </button>
          <button
            type="button"
            onClick={() => setTab('preview')}
            className={`py-3.5 text-sm font-semibold border-b-2 inline-flex items-center gap-2 transition ${
              tab === 'preview'
                ? 'border-terracotta text-terracotta'
                : 'border-transparent text-ink-muted hover:text-ink'
            }`}
          >
            <Eye className="w-4 h-4" />
            Preview &amp; Live Editor
          </button>
          <button
            type="button"
            onClick={() => setTab('analysis')}
            className={`py-3.5 text-sm font-semibold border-b-2 inline-flex items-center gap-2 transition ${
              tab === 'analysis'
                ? 'border-terracotta text-terracotta'
                : 'border-transparent text-ink-muted hover:text-ink'
            }`}
          >
            <BarChart3 className="w-4 h-4" />
            ATS Breakdown &amp; Diff
          </button>
          <button
            type="button"
            onClick={() => setTab('cover')}
            className={`py-3.5 text-sm font-semibold border-b-2 inline-flex items-center gap-2 transition ${
              tab === 'cover'
                ? 'border-terracotta text-terracotta'
                : 'border-transparent text-ink-muted hover:text-ink'
            }`}
          >
            <Mail className="w-4 h-4" />
            Cover Letter &amp; Outreach
          </button>
          <button
            type="button"
            onClick={() => setTab('json')}
            className={`py-3.5 text-sm font-semibold border-b-2 inline-flex items-center gap-2 transition ${
              tab === 'json'
                ? 'border-terracotta text-terracotta'
                : 'border-transparent text-ink-muted hover:text-ink'
            }`}
          >
            <Code2 className="w-4 h-4" />
            JSON
          </button>
        </div>

        {tab === 'improve' && (
          <div className="p-6 space-y-8">
            <div className="rounded-xl bg-gradient-to-r from-terracotta-soft/70 via-paper to-forest-soft/70 border border-rule p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-ink flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-terracotta" />
                  Select Improvements &amp; High-Level Section Keywords
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Toggle the improvements and high-level keywords you possess across Summary, Skills,
                  Experience, and Projects to generate a verified ready-made PDF.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <select
                  value={targetTemplate}
                  onChange={(e) => setTargetTemplate(e.target.value as TemplateKey)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
                >
                  <option value="classic">Classic</option>
                  <option value="modern">Modern</option>
                  <option value="executive">Executive</option>
                  <option value="minimal">Minimal</option>
                  <option value="technical">Technical</option>
                </select>
                <select
                  value={targetDensity}
                  onChange={(e) => setTargetDensity(e.target.value as DensityKey)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
                >
                  <option value="compact">Compact</option>
                  <option value="standard">Standard</option>
                  <option value="comfortable">Comfortable</option>
                </select>
              </div>
            </div>

            <div className="space-y-4">
              <h4 className="text-sm font-bold text-slate-900">
                High-Level Keywords by Resume Section
              </h4>
              <div className="grid md:grid-cols-2 gap-4">
                {(plan?.highLevelKeywordsBySection || []).map((group) => {
                  const chosen = selectedKeywords[group.section] || [];
                  const allVisible = Array.from(new Set([...group.suggestedKeywords, ...chosen]));
                  return (
                    <div
                      key={group.section}
                      className="rounded-xl border border-slate-200 p-4 bg-slate-50/50 space-y-3"
                    >
                      <div>
                        <div className="flex items-center justify-between">
                          <h5 className="text-sm font-semibold text-slate-900">{group.label}</h5>
                          <span className="text-[11px] font-mono font-medium text-terracotta bg-terracotta-soft border border-terracotta-border px-2 py-0.5 rounded-full">
                            {chosen.length} selected
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">{group.description}</p>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {allVisible.map((kw) => {
                          const active = chosen.some((c) => c.toLowerCase() === kw.toLowerCase());
                          return (
                            <button
                              key={kw}
                              type="button"
                              onClick={() => toggleKeyword(group.section, kw)}
                              className={`px-2.5 py-1 rounded-full text-xs font-medium border transition ${
                                active
                                  ? 'bg-ink text-cream border-ink'
                                  : 'bg-cream text-ink-soft border-rule hover:border-terracotta'
                              }`}
                            >
                              {active ? '✓ ' : '+ '}
                              {kw}
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={customKwInputs[group.section]}
                          onChange={(e) =>
                            setCustomKwInputs((prev) => ({ ...prev, [group.section]: e.target.value }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              addCustomKeyword(group.section);
                            }
                          }}
                          placeholder={`Add custom ${group.section} keyword...`}
                          className="flex-1 rounded-lg border border-rule bg-cream px-2.5 py-1.5 text-xs focus:outline-none focus:border-ink"
                        />
                        <button
                          type="button"
                          onClick={() => addCustomKeyword(group.section)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
                        >
                          <Plus className="w-3.5 h-3.5" /> Add
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="space-y-3">
              <h4 className="text-sm font-bold text-slate-900">Recommended Standout Improvements</h4>
              <div className="space-y-2.5">
                {(plan?.suggestions || []).map((item) => {
                  const checked = selectedSuggestionIds.includes(item.id);
                  return (
                    <label
                      key={item.id}
                      className={`flex items-start gap-3 p-4 rounded-xl border cursor-pointer transition ${
                        checked
                          ? 'border-terracotta bg-terracotta-soft/50'
                          : 'border-rule hover:border-ink-muted bg-cream'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSuggestion(item.id)}
                        className="mt-1 rounded border-rule text-terracotta focus:ring-terracotta"
                      />
                      <div className="flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-slate-900">{item.title}</span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                              item.priority === 'high'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {item.priority}
                          </span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-slate-100 text-slate-600 capitalize">
                            {item.section}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 leading-relaxed">{item.rationale}</p>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                Optional Additional Achievements / Context
              </label>
              <textarea
                rows={2}
                value={customNotes}
                onChange={(e) => setCustomNotes(e.target.value)}
                placeholder="e.g. Reduced API p95 latency by 40%, led a team of 4 engineers..."
                className="w-full rounded-xl border border-rule bg-paper/50 p-3 text-sm text-ink focus:outline-none focus:bg-cream focus:border-ink"
              />
            </div>

            {improveError && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm text-rose-700">
                {improveError}
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100">
              <p className="text-xs text-slate-500">
                Generates a new verified version with updated ATS score and ready-to-download A4 PDF.
              </p>
              <button
                type="button"
                disabled={improving}
                onClick={handleApplyImprovements}
                className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-semibold text-sm shadow-sm transition"
              >
                {improving ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Applying Improvements &amp; Building PDF...
                  </>
                ) : (
                  <>
                    <Wand2 className="w-4 h-4" />
                    Apply Improvements &amp; Generate Ready-Made PDF
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {tab === 'preview' && (
          <div className="p-4 sm:p-5 bg-paper/70 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-mono text-ink-muted">
                Live A4 Preview ({detail.pageCount || 1} page{(detail.pageCount || 1) === 1 ? '' : 's'})
              </span>
              <div className="inline-flex rounded-lg bg-linen border border-rule p-1 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setPreviewMode('compare')}
                  className={`px-3 py-1.5 rounded-md transition ${
                    previewMode === 'compare'
                      ? 'bg-cream text-ink shadow-sm border border-rule/80'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  Before / After
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode('editor')}
                  className={`px-3 py-1.5 rounded-md transition ${
                    previewMode === 'editor'
                      ? 'bg-cream text-ink shadow-sm border border-rule/80'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  Live Editor
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode('full')}
                  className={`px-3 py-1.5 rounded-md transition ${
                    previewMode === 'full'
                      ? 'bg-cream text-ink shadow-sm border border-rule/80'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  Full Preview
                </button>
              </div>
            </div>

            {previewMode === 'compare' ? (
              <BeforeAfterPreview detail={detail} />
            ) : (
              <div className={`grid gap-4 ${previewMode === 'editor' ? 'lg:grid-cols-2' : 'grid-cols-1'}`}>
                {previewMode === 'editor' && (
                  <InlineEditorPanel
                    detail={detail}
                    onUpdated={(updated) => onUpdated?.(updated)}
                  />
                )}
                <div>
                  {detail.html ? (
                    <iframe
                      title="Resume Preview"
                      srcDoc={detail.html}
                      sandbox=""
                      className="w-full h-[840px] bg-white rounded-xl border border-rule shadow-inner"
                    />
                  ) : (
                    <div className="p-12 text-center text-ink-muted text-sm bg-cream rounded-xl border border-rule">
                      HTML preview unavailable for this record.
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'analysis' && (
          <div className="p-6 space-y-8">
            {/* 5-Factor Deterministic Rubric */}
            {breakdown && (
              <div className="space-y-3">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <BarChart3 className="w-4 h-4 text-terracotta" />
                  5-Factor ATS Rubric Breakdown
                </h3>
                <div className="grid sm:grid-cols-5 gap-3">
                  {[
                    { label: 'Keywords (40%)', val: breakdown.keywordScore },
                    { label: 'Formatting (20%)', val: breakdown.formattingScore },
                    { label: 'Completeness (20%)', val: breakdown.completenessScore },
                    { label: 'Length (10%)', val: breakdown.lengthScore },
                    { label: 'Action Verbs (10%)', val: breakdown.actionVerbsScore },
                  ].map((item) => (
                    <div key={item.label} className="rounded-xl border border-slate-200 p-3 bg-slate-50/70">
                      <div className="flex items-center justify-between text-xs font-medium text-slate-600">
                        <span>{item.label}</span>
                        <strong className="text-slate-900">{item.val}%</strong>
                      </div>
                      <div className="w-full h-2 bg-slate-200 rounded-full mt-2 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            item.val >= 80
                              ? 'bg-emerald-500'
                              : item.val >= 60
                                ? 'bg-ink'
                                : 'bg-amber-500'
                          }`}
                          style={{ width: `${Math.min(100, Math.max(0, item.val))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Semantic Keyword Matching Summary */}
            {detail.semanticStats && (
              <div className="rounded-xl border border-rule bg-paper/60 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-ink">Semantic Keyword Matching</h3>
                    <p className="text-xs text-ink-muted">
                      Combines exact phrases, engineering synonym clusters, and character 3-gram cosine similarity.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2 text-[11px] font-mono">
                    <span className="px-2.5 py-1 rounded-full bg-forest-soft text-forest border border-forest-border">
                      Exact: {detail.semanticStats.exactCount}
                    </span>
                    <span className="px-2.5 py-1 rounded-full bg-linen text-ink border border-rule">
                      Synonym: {detail.semanticStats.synonymCount}
                    </span>
                    <span className="px-2.5 py-1 rounded-full bg-terracotta-soft text-terracotta border border-terracotta-border">
                      Semantic: {detail.semanticStats.semanticCount}
                    </span>
                    <span className="px-2.5 py-1 rounded-full bg-ochre-soft text-ochre border border-ochre-border">
                      Missing: {detail.semanticStats.missingCount}
                    </span>
                  </div>
                </div>
                {detail.semanticMatches &&
                  detail.semanticMatches.some((m) => m.matchType === 'synonym' || m.matchType === 'semantic') && (
                    <div className="flex flex-wrap gap-1.5 pt-2 border-t border-rule/70">
                      {detail.semanticMatches
                        .filter((m) => m.matchType === 'synonym' || m.matchType === 'semantic')
                        .map((m) => (
                          <span
                            key={m.keyword}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-cream border border-rule text-ink-soft"
                            title={`Matched via "${m.matchedVia}" (${Math.round(m.similarity * 100)}% similarity)`}
                          >
                            <strong className="text-ink">{m.keyword}</strong>
                            <span className="text-terracotta">≈</span>
                            <span className="font-mono text-[10px]">{m.matchedVia}</span>
                            <span className="text-ink-faint font-mono text-[10px]">
                              {Math.round(m.similarity * 100)}%
                            </span>
                          </span>
                        ))}
                    </div>
                  )}
              </div>
            )}

            {/* Keywords */}
            <div className="grid md:grid-cols-2 gap-6">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 mb-2 flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  Matched Keywords ({matched.length})
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  {matched.length > 0 ? (
                    matched.map((kw) => (
                      <span
                        key={kw}
                        className="px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200"
                      >
                        {kw}
                      </span>
                    ))
                  ) : (
                    <span className="text-xs text-slate-400">None reported</span>
                  )}
                </div>
              </div>

              <div>
                <h3 className="text-sm font-semibold text-slate-900 mb-2 flex items-center gap-1.5">
                  <XCircle className="w-4 h-4 text-amber-600" />
                  Missing Keywords ({missing.length})
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  {missing.length > 0 ? (
                    missing.map((kw) => (
                      <span
                        key={kw}
                        className="px-2.5 py-1 rounded-full text-xs font-medium bg-amber-50 text-amber-700 border border-amber-200"
                      >
                        {kw}
                      </span>
                    ))
                  ) : (
                    <span className="text-xs text-slate-400">No missing keywords!</span>
                  )}
                </div>
              </div>
            </div>

            {/* Side-by-Side Diff */}
            {diff && (
              <div className="pt-6 border-t border-slate-100 space-y-4">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <GitCompare className="w-4 h-4 text-terracotta" />
                  Original vs. Optimized Side-by-Side Diff
                </h3>

                <div className="grid md:grid-cols-2 gap-4">
                  <div className="rounded-xl border border-slate-200 p-4 bg-slate-50/60">
                    <span className="text-[11px] font-bold uppercase text-slate-500">Original Summary</span>
                    <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                      {diff.summary.before || 'No summary present in original resume.'}
                    </p>
                  </div>
                  <div className="rounded-xl border border-emerald-200 p-4 bg-emerald-50/40">
                    <span className="text-[11px] font-bold uppercase text-emerald-700">Optimized Summary</span>
                    <p className="text-xs text-slate-800 mt-1.5 leading-relaxed">
                      {diff.summary.after || '—'}
                    </p>
                  </div>
                </div>

                {diff.experience.length > 0 && (
                  <div className="space-y-3">
                    {diff.experience.map((exp, idx) => (
                      <div key={idx} className="rounded-xl border border-slate-200 p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-900">
                            {exp.role} — {exp.company}
                          </span>
                          {exp.addedKeywords.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {exp.addedKeywords.map((kw) => (
                                <span
                                  key={kw}
                                  className="px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-terracotta-soft text-terracotta border border-terracotta-border"
                                >
                                  + {kw}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                        <div className="grid md:grid-cols-2 gap-4 text-xs">
                          <div className="bg-slate-50 rounded-lg p-3">
                            <div className="font-semibold text-slate-500 mb-1">Before</div>
                            <ul className="list-disc pl-4 space-y-1 text-slate-600">
                              {exp.originalBullets.length > 0 ? (
                                exp.originalBullets.map((b, i) => <li key={i}>{b}</li>)
                              ) : (
                                <li>—</li>
                              )}
                            </ul>
                          </div>
                          <div className="bg-emerald-50/50 rounded-lg p-3">
                            <div className="font-semibold text-emerald-700 mb-1">After</div>
                            <ul className="list-disc pl-4 space-y-1 text-slate-800">
                              {exp.optimizedBullets.map((b, i) => (
                                <li key={i}>{b}</li>
                              ))}
                            </ul>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {(strengths.length > 0 || improvements.length > 0) && (
              <div className="grid md:grid-cols-2 gap-6 pt-4 border-t border-slate-100">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 mb-2">Strengths</h3>
                  <ul className="space-y-1.5 text-sm text-slate-600 list-disc pl-5">
                    {strengths.map((s, idx) => (
                      <li key={idx}>{s}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 mb-2">Recommended Improvements</h3>
                  <ul className="space-y-1.5 text-sm text-slate-600 list-disc pl-5">
                    {improvements.map((s, idx) => (
                      <li key={idx}>{s}</li>
                    ))}
                  </ul>
                </div>
              </div>
            )}

            {verification && verification.warnings && verification.warnings.length > 0 && (
              <div className="rounded-lg bg-amber-50 border border-amber-200 p-3.5 text-xs text-amber-800 space-y-1">
                <div className="font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4" />
                  Verification Warnings
                </div>
                <ul className="list-disc pl-5">
                  {verification.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {tab === 'cover' && <CoverLetterPanel detail={detail} />}

        {tab === 'json' && (
          <div className="p-6">
            <pre className="bg-slate-900 text-slate-100 rounded-xl p-4 text-xs overflow-auto max-h-[600px]">
              {JSON.stringify(detail.optimizedResumeJson, null, 2)}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}
