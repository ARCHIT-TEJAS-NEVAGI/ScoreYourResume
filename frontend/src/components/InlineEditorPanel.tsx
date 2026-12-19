import { useEffect, useState } from 'react';
import { Loader2, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { ApiClientError, rerenderGeneratedResume } from '../api';
import type { DensityKey, GeneratedResumeDetail, TemplateKey } from '../types';

interface InlineEditorPanelProps {
  detail: GeneratedResumeDetail;
  onUpdated: (updated: GeneratedResumeDetail) => void;
}

interface ExperienceDraft {
  title?: string;
  company?: string;
  location?: string;
  start?: string;
  end?: string;
  current?: boolean;
  bullets?: string[];
  [key: string]: unknown;
}

export function InlineEditorPanel({ detail, onUpdated }: InlineEditorPanelProps) {
  const initialResume = (detail.optimizedResumeJson?.resume || {}) as Record<string, unknown>;
  const initialContact = (initialResume.contact || {}) as Record<string, unknown>;

  const [name, setName] = useState(String(initialContact.name || ''));
  const [title, setTitle] = useState(String(initialContact.title || ''));
  const [email, setEmail] = useState(String(initialContact.email || ''));
  const [phone, setPhone] = useState(String(initialContact.phone || ''));
  const [location, setLocation] = useState(String(initialContact.location || ''));
  const [summary, setSummary] = useState(String(initialResume.summary || ''));
  const [skillsText, setSkillsText] = useState(
    Array.isArray(initialResume.skills)
      ? (initialResume.skills as unknown[])
          .map((s) => (typeof s === 'string' ? s : (s as Record<string, string>)?.name || ''))
          .filter(Boolean)
          .join(', ')
      : '',
  );
  const [experience, setExperience] = useState<ExperienceDraft[]>(
    Array.isArray(initialResume.experience)
      ? (initialResume.experience as ExperienceDraft[]).map((e) => ({
          ...e,
          bullets: Array.isArray(e.bullets) ? [...e.bullets] : [],
        }))
      : [],
  );
  const [template, setTemplate] = useState<TemplateKey>(detail.template);
  const [density, setDensity] = useState<DensityKey>(detail.density || 'standard');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const res = (detail.optimizedResumeJson?.resume || {}) as Record<string, unknown>;
    const contact = (res.contact || {}) as Record<string, unknown>;
    setName(String(contact.name || ''));
    setTitle(String(contact.title || ''));
    setEmail(String(contact.email || ''));
    setPhone(String(contact.phone || ''));
    setLocation(String(contact.location || ''));
    setSummary(String(res.summary || ''));
    setSkillsText(
      Array.isArray(res.skills)
        ? (res.skills as unknown[])
            .map((s) => (typeof s === 'string' ? s : (s as Record<string, string>)?.name || ''))
            .filter(Boolean)
            .join(', ')
        : '',
    );
    setExperience(
      Array.isArray(res.experience)
        ? (res.experience as ExperienceDraft[]).map((e) => ({
            ...e,
            bullets: Array.isArray(e.bullets) ? [...e.bullets] : [],
          }))
        : [],
    );
    setTemplate(detail.template);
    setDensity(detail.density || 'standard');
  }, [detail]);

  function updateBullet(expIdx: number, bulletIdx: number, val: string) {
    setExperience((prev) =>
      prev.map((item, i) => {
        if (i !== expIdx) return item;
        const nextBullets = [...(item.bullets || [])];
        nextBullets[bulletIdx] = val;
        return { ...item, bullets: nextBullets };
      }),
    );
  }

  function addBullet(expIdx: number) {
    setExperience((prev) =>
      prev.map((item, i) =>
        i === expIdx ? { ...item, bullets: [...(item.bullets || []), ''] } : item,
      ),
    );
  }

  function removeBullet(expIdx: number, bulletIdx: number) {
    setExperience((prev) =>
      prev.map((item, i) =>
        i === expIdx
          ? { ...item, bullets: (item.bullets || []).filter((_, bIdx) => bIdx !== bulletIdx) }
          : item,
      ),
    );
  }

  async function handleRerender() {
    setError(null);
    setSaving(true);
    try {
      const nextResume: Record<string, unknown> = {
        ...initialResume,
        contact: {
          ...initialContact,
          name: name.trim() || 'Candidate',
          title: title.trim() || null,
          email: email.trim() || null,
          phone: phone.trim() || null,
          location: location.trim() || null,
        },
        summary: summary.trim() || null,
        skills: skillsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        experience: experience.map((e) => ({
          ...e,
          bullets: (e.bullets || []).map((b) => b.trim()).filter(Boolean),
        })),
      };

      const updated = await rerenderGeneratedResume(detail.id, {
        resume: nextResume,
        template,
        density,
      });
      onUpdated(updated);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to re-render resume.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-4 max-h-[840px] overflow-y-auto">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
        <div>
          <h4 className="text-sm font-bold text-slate-900">Inline Live Editor</h4>
          <p className="text-[11px] text-slate-500">Edit wording, template, or spacing and re-render PDF instantly (0 LLM tokens).</p>
        </div>
        <button
          type="button"
          disabled={saving}
          onClick={handleRerender}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-semibold transition"
        >
          {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          {saving ? 'Rendering...' : 'Save & Re-Render PDF'}
        </button>
      </div>

      {error && (
        <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700">
          {error}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2.5">
        <div>
          <label className="block text-[11px] font-semibold text-slate-600 mb-1">Template</label>
          <select
            value={template}
            onChange={(e) => setTemplate(e.target.value as TemplateKey)}
            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
          >
            <option value="classic">Classic</option>
            <option value="modern">Modern</option>
            <option value="executive">Executive</option>
            <option value="minimal">Minimal</option>
            <option value="technical">Technical</option>
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-slate-600 mb-1">Page Density</label>
          <select
            value={density}
            onChange={(e) => setDensity(e.target.value as DensityKey)}
            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
          >
            <option value="compact">Compact (1-Page Fit)</option>
            <option value="standard">Standard</option>
            <option value="comfortable">Comfortable</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <div>
          <label className="block text-[11px] font-semibold text-slate-600 mb-1">Full Name</label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-slate-600 mb-1">Headline / Title</label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-slate-600 mb-1">Email</label>
          <input
            type="text"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-slate-600 mb-1">Location</label>
          <input
            type="text"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
          />
        </div>
      </div>

      <div>
        <label className="block text-[11px] font-semibold text-slate-600 mb-1">Professional Summary</label>
        <textarea
          rows={3}
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          className="w-full rounded-lg border border-slate-300 p-2 text-xs"
        />
      </div>

      <div>
        <label className="block text-[11px] font-semibold text-slate-600 mb-1">Skills (comma-separated)</label>
        <textarea
          rows={2}
          value={skillsText}
          onChange={(e) => setSkillsText(e.target.value)}
          className="w-full rounded-lg border border-slate-300 p-2 text-xs"
        />
      </div>

      {experience.length > 0 && (
        <div className="space-y-3">
          <label className="block text-[11px] font-semibold text-slate-600">Experience Bullets</label>
          {experience.map((exp, expIdx) => (
            <div key={expIdx} className="rounded-lg border border-slate-200 p-3 bg-slate-50/70 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-800">
                  {exp.title || 'Role'} {exp.company ? `@ ${exp.company}` : ''}
                </span>
                <button
                  type="button"
                  onClick={() => addBullet(expIdx)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 hover:text-indigo-700"
                >
                  <Plus className="w-3 h-3" /> Add Bullet
                </button>
              </div>
              {(exp.bullets || []).map((bullet, bIdx) => (
                <div key={bIdx} className="flex items-start gap-1.5">
                  <textarea
                    rows={2}
                    value={bullet}
                    onChange={(e) => updateBullet(expIdx, bIdx, e.target.value)}
                    className="flex-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => removeBullet(expIdx, bIdx)}
                    className="p-1 text-slate-400 hover:text-rose-600"
                    title="Remove bullet"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
