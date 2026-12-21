import { useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Info,
  Loader2,
  Sparkles,
} from 'lucide-react';
import type { PreCheckQuestion, ResumePreCheckResult } from '../types';

interface PreCheckModalProps {
  preCheck: ResumePreCheckResult;
  companyName: string;
  jobTitle: string;
  running: boolean;
  onBack: () => void;
  onProceed: (answers: Record<string, string>) => void;
}

const NA_SET = new Set(['na', 'n/a', 'none', 'not applicable', 'nil', 'skip', '-']);

function isMarkedNa(val: string | undefined): boolean {
  if (!val) return false;
  return NA_SET.has(val.trim().toLowerCase());
}

export function PreCheckModal({
  preCheck,
  companyName,
  jobTitle,
  running,
  onBack,
  onProceed,
}: PreCheckModalProps) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [showOptional, setShowOptional] = useState(false);

  const coreQuestions = preCheck.questions.filter((q) => q.priority !== 'optional');
  const optionalQuestions = preCheck.questions.filter((q) => q.priority === 'optional');

  function updateAnswer(id: string, value: string) {
    setAnswers((prev) => ({ ...prev, [id]: value }));
  }

  function toggleNa(id: string) {
    setAnswers((prev) => ({
      ...prev,
      [id]: isMarkedNa(prev[id]) ? '' : 'NA',
    }));
  }

  function toggleSuggestedSkill(q: PreCheckQuestion, skill: string) {
    setAnswers((prev) => {
      const currentRaw = isMarkedNa(prev[q.id]) ? '' : prev[q.id] || '';
      const current = currentRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const exists = current.some((s) => s.toLowerCase() === skill.toLowerCase());
      const next = exists
        ? current.filter((s) => s.toLowerCase() !== skill.toLowerCase())
        : [...current, skill];
      return { ...prev, [q.id]: next.join(', ') };
    });
  }

  function handleMarkAllBlankNaAndProceed() {
    const cleaned: Record<string, string> = {};
    for (const q of preCheck.questions) {
      const v = (answers[q.id] || '').trim();
      cleaned[q.id] = v || 'NA';
    }
    onProceed(cleaned);
  }

  const answeredCount = preCheck.questions.filter((q) => (answers[q.id] || '').trim().length > 0).length;

  function renderQuestionCard(q: PreCheckQuestion) {
    const val = answers[q.id] || '';
    const naActive = isMarkedNa(val);
    const priorityStyle =
      q.priority === 'high'
        ? 'bg-terracotta-soft text-terracotta border-terracotta-border'
        : q.priority === 'medium'
          ? 'bg-ochre-soft text-ochre border-ochre-border'
          : 'bg-linen text-ink-muted border-rule';

    const selectedSkills = val
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);

    return (
      <div
        key={q.id}
        className={`rounded-xl border p-4 space-y-2.5 transition ${
          naActive ? 'border-rule/70 bg-paper/45 opacity-75' : 'border-rule bg-cream'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-0.5 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-ink">{q.title}</h3>
              <span
                className={`px-2 py-0.5 rounded-full border text-[10px] font-mono uppercase tracking-wider ${priorityStyle}`}
              >
                {q.priority === 'high'
                  ? 'High Impact'
                  : q.priority === 'medium'
                    ? 'Recommended'
                    : 'Optional'}
              </span>
              {naActive && (
                <span className="px-2 py-0.5 rounded-full bg-ink text-cream text-[10px] font-mono uppercase tracking-wider">
                  Skipped (NA)
                </span>
              )}
            </div>
            <p className="text-xs text-ink-muted leading-relaxed">{q.question}</p>
          </div>

          <button
            type="button"
            onClick={() => toggleNa(q.id)}
            className={`px-3 py-1.5 rounded-lg border text-[11px] font-mono font-semibold transition shrink-0 ${
              naActive
                ? 'bg-ink text-cream border-ink'
                : 'bg-paper text-ink-soft border-rule hover:border-ink'
            }`}
          >
            {naActive ? 'Undo NA' : 'Mark NA'}
          </button>
        </div>

        {/* Clickable JD skill chips */}
        {q.suggestedValues && q.suggestedValues.length > 0 && !naActive && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {q.suggestedValues.map((skill) => {
              const active = selectedSkills.includes(skill.toLowerCase());
              return (
                <button
                  key={skill}
                  type="button"
                  onClick={() => toggleSuggestedSkill(q, skill)}
                  className={`px-2.5 py-1 rounded-full text-xs font-medium border transition ${
                    active
                      ? 'bg-ink text-cream border-ink'
                      : 'bg-paper text-ink-soft border-rule hover:border-terracotta'
                  }`}
                >
                  {active ? '✓ ' : '+ '}
                  {skill}
                </button>
              );
            })}
          </div>
        )}

        {q.inputType === 'textarea' ? (
          <textarea
            rows={2}
            value={val}
            disabled={naActive}
            onChange={(e) => updateAnswer(q.id, e.target.value)}
            placeholder={q.placeholder}
            className="w-full rounded-lg border border-rule bg-paper/50 px-3 py-2 text-xs sm:text-sm text-ink focus:outline-none focus:bg-cream focus:border-ink disabled:cursor-not-allowed transition"
          />
        ) : (
          <input
            type="text"
            value={val}
            disabled={naActive}
            onChange={(e) => updateAnswer(q.id, e.target.value)}
            placeholder={q.placeholder}
            className="w-full rounded-lg border border-rule bg-paper/50 px-3 py-2 text-xs sm:text-sm text-ink focus:outline-none focus:bg-cream focus:border-ink disabled:cursor-not-allowed transition"
          />
        )}
      </div>
    );
  }

  return (
    <section className="paper-card rounded-2xl p-6 md:p-8 space-y-6 animate-fade-up">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 border-b border-rule pb-5">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-forest bg-forest-soft border border-forest-border px-2.5 py-1 rounded-full">
            <ClipboardCheck className="w-3.5 h-3.5" />
            Step 2 · Quick Detail Check (0 AI Credits Used)
          </div>
          <h2 className="font-serif text-3xl sm:text-4xl text-ink leading-tight">
            Let&apos;s fill the missing pieces before tailoring for{' '}
            <span className="italic text-terracotta">{companyName || jobTitle}</span>.
          </h2>
          <p className="text-xs sm:text-sm text-ink-muted max-w-2xl leading-relaxed">
            Strong resumes cover more than summary, skills, and experience. Answering any relevant
            questions below helps craft a richer, truthful resume in <strong>one single AI run</strong>.
          </p>
        </div>

        <div className="rounded-xl border border-rule bg-paper px-4 py-3 text-center shrink-0 min-w-[116px]">
          <div className="font-mono text-2xl font-bold text-ink leading-none">
            {preCheck.completenessPercent}%
          </div>
          <div className="text-[10px] font-mono uppercase tracking-[0.1em] text-ink-muted mt-1">
            Base Detected
          </div>
        </div>
      </div>

      {/* Already detected sections */}
      {preCheck.presentSections.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-ink-muted mr-1">
            Already found:
          </span>
          {preCheck.presentSections.map((label) => (
            <span
              key={label}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-forest-soft border border-forest-border text-forest text-[11px] font-medium"
            >
              <CheckCircle2 className="w-3 h-3" />
              {label}
            </span>
          ))}
        </div>
      )}

      {/* Clear NA Instruction Banner */}
      <div className="rounded-xl bg-ochre-soft/90 border border-ochre-border px-4 py-3 flex items-start gap-2.5 text-xs sm:text-[13px] text-ink-soft leading-relaxed">
        <Info className="w-4 h-4 text-ochre shrink-0 mt-0.5" />
        <p>
          <strong className="text-ink">Don&apos;t have something? Just put NA (Not Applicable).</strong>{' '}
          {preCheck.naHint}
        </p>
      </div>

      {/* High-impact missing questions only */}
      {coreQuestions.length > 0 ? (
        <div className="space-y-4">
          {coreQuestions.map(renderQuestionCard)}
        </div>
      ) : (
        <div className="rounded-xl bg-forest-soft border border-forest-border px-4 py-4 flex items-center gap-3 text-sm text-forest">
          <CheckCircle2 className="w-5 h-5 shrink-0" />
          <div>
            <strong className="font-semibold">Everything essential was found on your resume!</strong>{' '}
            You can generate right away — or expand optional sections below if you&apos;d like to add more.
          </div>
        </div>
      )}

      {/* Optional extras collapsed by default */}
      {optionalQuestions.length > 0 && (
        <div className="space-y-3 pt-1">
          <button
            type="button"
            onClick={() => setShowOptional((prev) => !prev)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-rule bg-paper hover:border-ink-muted text-xs font-semibold text-ink-soft transition"
          >
            {showOptional ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            {showOptional ? 'Hide' : 'Add'} optional sections ({optionalQuestions.length})
          </button>
          {showOptional && (
            <div className="space-y-4">{optionalQuestions.map(renderQuestionCard)}</div>
          )}
        </div>
      )}

      {/* Footer actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-rule">
        <button
          type="button"
          disabled={running}
          onClick={onBack}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl border border-rule bg-cream hover:border-ink-muted text-xs sm:text-sm font-semibold text-ink transition"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Form
        </button>

        <div className="flex flex-wrap items-center gap-2.5">
          <span className="font-mono text-[11px] text-ink-muted">
            {answeredCount}/{preCheck.questions.length} reviewed
          </span>
          <button
            type="button"
            disabled={running}
            onClick={handleMarkAllBlankNaAndProceed}
            className="btn-accent inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl disabled:opacity-60 font-semibold text-sm"
          >
            {running ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Tailoring Resume...
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                Tailor &amp; Generate Resume
              </>
            )}
          </button>
        </div>
      </div>
    </section>
  );
}
