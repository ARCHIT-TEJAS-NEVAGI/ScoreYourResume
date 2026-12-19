import { useEffect, useState } from 'react';
import { ArrowRight, Download, FileText, Loader2 } from 'lucide-react';
import { fetchOriginalResumePreview } from '../api';
import type { GeneratedResumeDetail } from '../types';

interface BeforeAfterPreviewProps {
  detail: GeneratedResumeDetail;
}

export function BeforeAfterPreview({ detail }: BeforeAfterPreviewProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [original, setOriginal] = useState<{
    blobUrl: string;
    fileName: string;
    fileType: string;
    rawText: string | null;
  } | null>(null);

  useEffect(() => {
    let active = true;
    let currentUrl: string | null = null;

    setLoading(true);
    setError(null);
    setOriginal(null);

    fetchOriginalResumePreview(detail.id)
      .then((res) => {
        if (!active) {
          URL.revokeObjectURL(res.blobUrl);
          return;
        }
        currentUrl = res.blobUrl;
        setOriginal(res);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Could not load original resume preview.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      if (currentUrl) URL.revokeObjectURL(currentUrl);
    };
  }, [detail.id]);

  const isPdf = original?.fileType === 'pdf';
  const isImage =
    original?.fileType === 'png' ||
    original?.fileType === 'jpg' ||
    original?.fileType === 'jpeg' ||
    original?.fileType === 'jfif';

  const scoreDelta =
    typeof detail.previousAtsScore === 'number'
      ? detail.atsScore - detail.previousAtsScore
      : null;

  return (
    <div className="space-y-3">
      {/* Comparison status bar */}
      <div className="rounded-xl border border-rule bg-cream px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2 text-ink-soft">
          <span className="font-mono uppercase tracking-[0.1em] text-[10px] text-ink-muted">
            Side-by-Side Comparison
          </span>
          <span className="text-ink-faint">·</span>
          <span>
            <strong className="text-ink">Original Upload</strong>
            {original?.fileName ? ` (${original.fileName})` : ''}
          </span>
          <ArrowRight className="w-3.5 h-3.5 text-terracotta" />
          <span className="font-semibold text-forest">
            Tailored {detail.template} ({detail.atsScore}/100
            {scoreDelta !== null && scoreDelta > 0 ? `, +${scoreDelta}` : ''})
          </span>
        </div>

        {original && (
          <a
            href={original.blobUrl}
            download={original.fileName}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-rule bg-paper hover:border-ink-muted text-[11px] font-semibold text-ink transition"
          >
            <Download className="w-3 h-3" />
            Download Original
          </a>
        )}
      </div>

      {/* Side-by-side sheets */}
      <div className="grid lg:grid-cols-2 gap-4">
        {/* BEFORE: Original Resume */}
        <div className="flex flex-col rounded-xl border border-rule bg-cream overflow-hidden shadow-paper">
          <div className="px-4 py-2.5 border-b border-rule bg-paper/70 flex items-center justify-between">
            <span className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.12em] text-terracotta font-semibold">
              <span className="w-2 h-2 rounded-full bg-terracotta" />
              Before · Original Resume
            </span>
            {original?.fileType && (
              <span className="font-mono text-[10px] uppercase px-2 py-0.5 rounded bg-linen text-ink-soft">
                {original.fileType}
              </span>
            )}
          </div>

          <div className="h-[780px] bg-paper/40 relative">
            {loading && (
              <div className="h-full flex flex-col items-center justify-center gap-2 text-ink-muted text-xs">
                <Loader2 className="w-5 h-5 animate-spin text-terracotta" />
                Loading original file...
              </div>
            )}

            {!loading && error && (
              <div className="h-full flex flex-col items-center justify-center p-6 text-center gap-2 text-xs text-ink-muted">
                <FileText className="w-6 h-6 text-ink-faint" />
                <p className="font-semibold text-ink">{error}</p>
                <p>You can still review bullet-level changes in the ATS Breakdown &amp; Diff tab.</p>
              </div>
            )}

            {!loading && !error && original && isPdf && (
              <iframe
                title="Original Resume PDF"
                src={original.blobUrl}
                className="w-full h-full bg-white"
              />
            )}

            {!loading && !error && original && isImage && (
              <div className="h-full overflow-auto p-4 flex items-start justify-center">
                <img
                  src={original.blobUrl}
                  alt="Original uploaded resume scan"
                  className="max-w-full rounded-lg border border-rule shadow-sm bg-white"
                />
              </div>
            )}

            {!loading && !error && original && !isPdf && !isImage && (
              <div className="h-full overflow-auto p-5 bg-white">
                <p className="text-[11px] font-mono uppercase tracking-[0.1em] text-ink-muted mb-3 pb-2 border-b border-rule">
                  Extracted original text ({original.fileType.toUpperCase()} preview)
                </p>
                <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-ink-soft">
                  {original.rawText || 'No readable text available for inline preview.'}
                </pre>
              </div>
            )}
          </div>
        </div>

        {/* AFTER: Tailored Resume */}
        <div className="flex flex-col rounded-xl border border-forest-border bg-cream overflow-hidden shadow-paper">
          <div className="px-4 py-2.5 border-b border-forest-border bg-forest-soft/70 flex items-center justify-between">
            <span className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.12em] text-forest font-semibold">
              <span className="w-2 h-2 rounded-full bg-forest" />
              After · Tailored ATS Edition
            </span>
            <span className="font-mono text-[10px] uppercase px-2 py-0.5 rounded bg-cream border border-forest-border text-forest font-semibold">
              ATS {detail.atsScore}/100 · {detail.pageCount || 1}p
            </span>
          </div>

          <div className="h-[780px] bg-white">
            {detail.html ? (
              <iframe
                title="Tailored Resume Preview"
                srcDoc={detail.html}
                sandbox=""
                className="w-full h-full bg-white"
              />
            ) : (
              <div className="h-full flex items-center justify-center p-6 text-xs text-ink-muted">
                HTML preview unavailable for this record.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
