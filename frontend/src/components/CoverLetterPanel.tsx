import { useState } from 'react';
import { Check, Copy, Download, Loader2, Mail, Send } from 'lucide-react';
import { ApiClientError, generateCoverLetter } from '../api';
import type { CoverLetterData, GeneratedResumeDetail } from '../types';

interface CoverLetterPanelProps {
  detail: GeneratedResumeDetail;
}

export function CoverLetterPanel({ detail }: CoverLetterPanelProps) {
  const [recipientName, setRecipientName] = useState('Hiring Manager');
  const [tone, setTone] = useState<'formal' | 'enthusiastic' | 'concise'>('formal');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [letter, setLetter] = useState<CoverLetterData | null>(detail.coverLetter || null);
  const [copied, setCopied] = useState(false);

  async function handleGenerate() {
    setError(null);
    setLoading(true);
    try {
      const result = await generateCoverLetter(detail.id, {
        recipientName: recipientName.trim() || 'Hiring Manager',
        tone,
      });
      setLetter(result);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to generate cover letter.');
    } finally {
      setLoading(false);
    }
  }

  function handleDownloadPdf() {
    if (!letter?.pdfBase64) return;
    const bin = atob(letter.pdfBase64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${detail.companyName}-${detail.jobTitle}-cover-letter.pdf`
      .toLowerCase()
      .replace(/[^a-z0-9.-]+/g, '-');
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function handleCopyOutreach() {
    if (!letter?.recruiterOutreachMessage) return;
    await navigator.clipboard.writeText(letter.recruiterOutreachMessage);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="p-6 space-y-6">
      <div className="rounded-xl bg-paper border border-rule p-4 flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="grid sm:grid-cols-2 gap-3 flex-1">
          <div>
            <label className="block text-[11px] font-mono uppercase tracking-[0.1em] text-ink-muted mb-1">
              Recipient Name / Title
            </label>
            <input
              type="text"
              value={recipientName}
              onChange={(e) => setRecipientName(e.target.value)}
              className="w-full rounded-lg border border-rule bg-cream px-3 py-2 text-sm text-ink focus:outline-none focus:border-ink"
            />
          </div>
          <div>
            <label className="block text-[11px] font-mono uppercase tracking-[0.1em] text-ink-muted mb-1">Tone</label>
            <select
              value={tone}
              onChange={(e) => setTone(e.target.value as 'formal' | 'enthusiastic' | 'concise')}
              className="w-full rounded-lg border border-rule bg-cream px-3 py-2 text-sm text-ink focus:outline-none focus:border-ink"
            >
              <option value="formal">Formal &amp; Executive</option>
              <option value="enthusiastic">Enthusiastic &amp; Collaborative</option>
              <option value="concise">Concise &amp; Direct</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={handleGenerate}
            className="btn-ink inline-flex items-center gap-2 px-4 py-2.5 rounded-lg disabled:opacity-60 text-sm font-semibold"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mail className="w-4 h-4" />}
            {letter ? 'Regenerate Cover Letter' : 'Generate Cover Letter & Pitch'}
          </button>
          {letter?.pdfBase64 && (
            <button
              type="button"
              onClick={handleDownloadPdf}
              className="btn-accent inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold"
            >
              <Download className="w-4 h-4" />
              Download Cover Letter PDF
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {letter ? (
        <div className="grid lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-white rounded-xl border border-slate-200 p-6 space-y-4">
            <div className="border-b border-slate-100 pb-3">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                Subject Line
              </span>
              <p className="text-sm font-semibold text-slate-900 mt-0.5">{letter.subjectLine}</p>
            </div>
            <p className="text-sm text-slate-700">Dear {letter.recipientName},</p>
            <div className="space-y-3 text-sm text-slate-700 leading-relaxed">
              {letter.paragraphs.map((p, idx) => (
                <p key={idx}>{p}</p>
              ))}
            </div>
            <p className="text-sm font-medium text-slate-800 pt-2">{letter.closing}</p>
          </div>

          <div className="bg-terracotta-soft/70 rounded-xl border border-terracotta-border p-5 space-y-3 h-fit">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Send className="w-4 h-4 text-terracotta" />
                Recruiter / LinkedIn Pitch
              </h4>
              <button
                type="button"
                onClick={handleCopyOutreach}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-cream border border-terracotta-border text-xs font-semibold text-terracotta hover:bg-terracotta-soft"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
            <p className="text-xs text-ink-soft leading-relaxed bg-cream rounded-lg p-3 border border-terracotta-border/60">
              {letter.recruiterOutreachMessage}
            </p>
          </div>
        </div>
      ) : (
        <div className="p-10 text-center text-sm text-slate-500 border border-dashed border-slate-200 rounded-xl">
          Click <strong>Generate Cover Letter &amp; Pitch</strong> to create a tailored cover letter PDF
          and recruiter outreach message grounded in your verified resume.
        </div>
      )}
    </div>
  );
}
