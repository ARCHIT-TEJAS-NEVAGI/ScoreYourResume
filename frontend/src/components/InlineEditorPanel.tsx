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

interface ProjectDraft {
  name?: string;
  role?: string;
  url?: string;
  technologies?: string[];
  start?: string;
  end?: string;
  bullets?: string[];
  [key: string]: unknown;
}

interface EducationDraft {
  institution?: string;
  degree?: string;
  field?: string;
  gpa?: string;
  start?: string;
  end?: string;
  [key: string]: unknown;
}

interface SimpleItemDraft {
  name?: string;
  title?: string;
  issuer?: string;
  date?: string;
  proficiency?: string;
  [key: string]: unknown;
}

interface AdditionalSectionDraft {
  title: string;
  items: string[];
  description?: string | null;
}

function asStringList(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .map((v) => (typeof v === 'string' ? v : ''))
    .filter(Boolean);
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
  const [skillsText, setSkillsText] = useState('');
  const [experience, setExperience] = useState<ExperienceDraft[]>([]);
  const [projects, setProjects] = useState<ProjectDraft[]>([]);
  const [education, setEducation] = useState<EducationDraft[]>([]);
  const [certifications, setCertifications] = useState<SimpleItemDraft[]>([]);
  const [languages, setLanguages] = useState<SimpleItemDraft[]>([]);
  const [awards, setAwards] = useState<SimpleItemDraft[]>([]);
  const [additionalSections, setAdditionalSections] = useState<AdditionalSectionDraft[]>([]);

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
            bullets: asStringList(e.bullets),
          }))
        : [],
    );
    setProjects(
      Array.isArray(res.projects)
        ? (res.projects as ProjectDraft[]).map((p) => ({
            ...p,
            technologies: asStringList(p.technologies),
            bullets: asStringList(p.bullets),
          }))
        : [],
    );
    setEducation(
      Array.isArray(res.education) ? (res.education as EducationDraft[]).map((ed) => ({ ...ed })) : [],
    );
    setCertifications(
      Array.isArray(res.certifications)
        ? (res.certifications as Array<string | SimpleItemDraft>).map((c) =>
            typeof c === 'string' ? { name: c } : { ...c },
          )
        : [],
    );
    setLanguages(
      Array.isArray(res.languages)
        ? (res.languages as Array<string | SimpleItemDraft>).map((l) =>
            typeof l === 'string' ? { name: l } : { ...l },
          )
        : [],
    );
    setAwards(
      Array.isArray(res.awards)
        ? (res.awards as Array<string | SimpleItemDraft>).map((a) =>
            typeof a === 'string' ? { title: a } : { ...a },
          )
        : [],
    );
    setAdditionalSections(
      Array.isArray(res.additional_sections)
        ? (res.additional_sections as Array<Record<string, unknown>>).map((s) => ({
            title: String(s.title || ''),
            items: asStringList(s.items),
            description: typeof s.description === 'string' ? s.description : null,
          }))
        : [],
    );
    setTemplate(detail.template);
    setDensity(detail.density || 'standard');
  }, [detail]);

  function updateExpBullet(expIdx: number, bulletIdx: number, val: string) {
    setExperience((prev) =>
      prev.map((item, i) => {
        if (i !== expIdx) return item;
        const nextBullets = [...(item.bullets || [])];
        nextBullets[bulletIdx] = val;
        return { ...item, bullets: nextBullets };
      }),
    );
  }

  function addExpBullet(expIdx: number) {
    setExperience((prev) =>
      prev.map((item, i) => (i === expIdx ? { ...item, bullets: [...(item.bullets || []), ''] } : item)),
    );
  }

  function removeExpBullet(expIdx: number, bulletIdx: number) {
    setExperience((prev) =>
      prev.map((item, i) =>
        i === expIdx
          ? { ...item, bullets: (item.bullets || []).filter((_, bIdx) => bIdx !== bulletIdx) }
          : item,
      ),
    );
  }

  function updateProjBullet(projIdx: number, bIdx: number, val: string) {
    setProjects((prev) =>
      prev.map((p, i) => {
        if (i !== projIdx) return p;
        const next = [...(p.bullets || [])];
        next[bIdx] = val;
        return { ...p, bullets: next };
      }),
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
        projects: projects
          .filter((p) => (p.name || '').trim())
          .map((p) => ({
            ...p,
            name: (p.name || '').trim(),
            url: (p.url || '').trim() || null,
            technologies: (p.technologies || []).map((t) => t.trim()).filter(Boolean),
            bullets: (p.bullets || []).map((b) => b.trim()).filter(Boolean),
          })),
        education: education
          .filter((ed) => (ed.institution || '').trim() || (ed.degree || '').trim())
          .map((ed) => ({ ...ed })),
        certifications: certifications
          .filter((c) => (c.name || '').trim())
          .map((c) => ({ ...c, name: (c.name || '').trim() })),
        languages: languages
          .filter((l) => (l.name || '').trim())
          .map((l) => ({ ...l, name: (l.name || '').trim() })),
        awards: awards
          .filter((a) => (a.title || '').trim())
          .map((a) => ({ ...a, title: (a.title || '').trim() })),
        additional_sections: additionalSections
          .filter((s) => s.title.trim() && s.items.some((i) => i.trim()))
          .map((s) => ({
            title: s.title.trim(),
            items: s.items.map((i) => i.trim()).filter(Boolean),
            description: s.description || null,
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
    <div className="paper-card rounded-xl p-4 space-y-5 max-h-[840px] overflow-y-auto">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-rule sticky top-0 bg-cream z-10 -mx-4 px-4 pt-1">
        <div>
          <h4 className="text-sm font-bold text-ink">Full Resume Studio Editor</h4>
          <p className="text-[11px] font-mono text-ink-muted">
            Edit any section &amp; re-render PDF instantly (0 AI tokens)
          </p>
        </div>
        <button
          type="button"
          disabled={saving}
          onClick={handleRerender}
          className="btn-accent inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg disabled:opacity-60 text-xs font-semibold"
        >
          {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          {saving ? 'Rendering...' : 'Save & Re-Render PDF'}
        </button>
      </div>

      {error && (
        <div className="rounded-lg bg-terracotta-soft border border-terracotta-border px-3 py-2 text-xs text-terracotta-dark">
          {error}
        </div>
      )}

      {/* Template & Density */}
      <div className="grid grid-cols-2 gap-2.5">
        <div>
          <label className="block text-[10px] font-mono uppercase tracking-[0.1em] text-ink-muted mb-1">
            Template
          </label>
          <select
            value={template}
            onChange={(e) => setTemplate(e.target.value as TemplateKey)}
            className="w-full rounded-lg border border-rule px-2.5 py-1.5 text-xs bg-paper/50 text-ink"
          >
            <option value="classic">Classic</option>
            <option value="modern">Modern</option>
            <option value="executive">Executive</option>
            <option value="minimal">Minimal</option>
            <option value="technical">Technical</option>
          </select>
        </div>
        <div>
          <label className="block text-[10px] font-mono uppercase tracking-[0.1em] text-ink-muted mb-1">
            Page Density
          </label>
          <select
            value={density}
            onChange={(e) => setDensity(e.target.value as DensityKey)}
            className="w-full rounded-lg border border-rule px-2.5 py-1.5 text-xs bg-paper/50 text-ink"
          >
            <option value="compact">Compact (1-Page Fit)</option>
            <option value="standard">Standard</option>
            <option value="comfortable">Comfortable</option>
          </select>
        </div>
      </div>

      {/* Contact */}
      <div className="grid grid-cols-2 gap-2.5">
        <div>
          <label className="block text-[10px] font-mono uppercase tracking-[0.1em] text-ink-muted mb-1">Full Name</label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-lg border border-rule bg-paper/40 px-2.5 py-1.5 text-xs text-ink"
          />
        </div>
        <div>
          <label className="block text-[10px] font-mono uppercase tracking-[0.1em] text-ink-muted mb-1">Headline / Title</label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full rounded-lg border border-rule bg-paper/40 px-2.5 py-1.5 text-xs text-ink"
          />
        </div>
        <div>
          <label className="block text-[10px] font-mono uppercase tracking-[0.1em] text-ink-muted mb-1">Email</label>
          <input
            type="text"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full rounded-lg border border-rule bg-paper/40 px-2.5 py-1.5 text-xs text-ink"
          />
        </div>
        <div>
          <label className="block text-[10px] font-mono uppercase tracking-[0.1em] text-ink-muted mb-1">Phone</label>
          <input
            type="text"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="w-full rounded-lg border border-rule bg-paper/40 px-2.5 py-1.5 text-xs text-ink"
          />
        </div>
        <div className="col-span-2">
          <label className="block text-[10px] font-mono uppercase tracking-[0.1em] text-ink-muted mb-1">Location</label>
          <input
            type="text"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            className="w-full rounded-lg border border-rule bg-paper/40 px-2.5 py-1.5 text-xs text-ink"
          />
        </div>
      </div>

      {/* Summary & Skills */}
      <div>
        <label className="block text-[10px] font-mono uppercase tracking-[0.1em] text-ink-muted mb-1">
          Professional Summary
        </label>
        <textarea
          rows={3}
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          className="w-full rounded-lg border border-rule bg-paper/40 p-2 text-xs text-ink"
        />
      </div>

      <div>
        <label className="block text-[10px] font-mono uppercase tracking-[0.1em] text-ink-muted mb-1">
          Skills &amp; Technical Stack (comma-separated)
        </label>
        <textarea
          rows={2}
          value={skillsText}
          onChange={(e) => setSkillsText(e.target.value)}
          className="w-full rounded-lg border border-rule bg-paper/40 p-2 text-xs text-ink"
        />
      </div>

      {/* Experience */}
      <div className="space-y-2.5 pt-2 border-t border-rule/80">
        <div className="flex items-center justify-between">
          <label className="text-[11px] font-mono uppercase tracking-[0.1em] font-bold text-ink">
            Experience ({experience.length})
          </label>
          <button
            type="button"
            onClick={() =>
              setExperience((prev) => [...prev, { title: '', company: '', start: '', end: '', bullets: [''] }])
            }
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-terracotta hover:text-terracotta-dark"
          >
            <Plus className="w-3 h-3" /> Add Role
          </button>
        </div>
        {experience.map((exp, expIdx) => (
          <div key={expIdx} className="rounded-lg border border-rule p-3 bg-paper/55 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-ink truncate">
                {exp.title || 'New Role'} {exp.company ? `@ ${exp.company}` : ''}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => addExpBullet(expIdx)}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-terracotta hover:text-terracotta-dark"
                >
                  <Plus className="w-3 h-3" /> Bullet
                </button>
                <button
                  type="button"
                  onClick={() => setExperience((prev) => prev.filter((_, i) => i !== expIdx))}
                  className="text-ink-faint hover:text-terracotta"
                  title="Remove role"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            {(exp.bullets || []).map((bullet, bIdx) => (
              <div key={bIdx} className="flex items-start gap-1.5">
                <textarea
                  rows={2}
                  value={bullet}
                  onChange={(e) => updateExpBullet(expIdx, bIdx, e.target.value)}
                  className="flex-1 rounded-md border border-rule bg-cream px-2 py-1 text-xs text-ink"
                />
                <button
                  type="button"
                  onClick={() => removeExpBullet(expIdx, bIdx)}
                  className="p-1 text-ink-faint hover:text-terracotta"
                  title="Remove bullet"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        ))}
      </div>

      {/* Projects / Key Implementations */}
      <div className="space-y-2.5 pt-2 border-t border-rule/80">
        <div className="flex items-center justify-between">
          <label className="text-[11px] font-mono uppercase tracking-[0.1em] font-bold text-ink">
            Projects &amp; Implementations ({projects.length})
          </label>
          <button
            type="button"
            onClick={() =>
              setProjects((prev) => [...prev, { name: '', technologies: [], url: '', bullets: [''] }])
            }
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-terracotta hover:text-terracotta-dark"
          >
            <Plus className="w-3 h-3" /> Add Project
          </button>
        </div>
        {projects.map((proj, pIdx) => (
          <div key={pIdx} className="rounded-lg border border-rule p-3 bg-paper/55 space-y-2">
            <div className="flex items-center gap-2">
              <input
                type="text"
                placeholder="Project name"
                value={proj.name || ''}
                onChange={(e) =>
                  setProjects((prev) => prev.map((p, i) => (i === pIdx ? { ...p, name: e.target.value } : p)))
                }
                className="flex-1 rounded-md border border-rule bg-cream px-2 py-1 text-xs font-semibold text-ink"
              />
              <button
                type="button"
                onClick={() =>
                  setProjects((prev) =>
                    prev.map((p, i) => (i === pIdx ? { ...p, bullets: [...(p.bullets || []), ''] } : p)),
                  )
                }
                className="text-[11px] font-semibold text-terracotta hover:text-terracotta-dark shrink-0"
              >
                + Bullet
              </button>
              <button
                type="button"
                onClick={() => setProjects((prev) => prev.filter((_, i) => i !== pIdx))}
                className="text-ink-faint hover:text-terracotta"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
            <input
              type="text"
              placeholder="Technologies (comma-separated, e.g. Python, FastAPI, React)"
              value={(proj.technologies || []).join(', ')}
              onChange={(e) =>
                setProjects((prev) =>
                  prev.map((p, i) =>
                    i === pIdx
                      ? { ...p, technologies: e.target.value.split(',').map((t) => t.trim()) }
                      : p,
                  ),
                )
              }
              className="w-full rounded-md border border-rule bg-cream px-2 py-1 text-xs text-ink"
            />
            {(proj.bullets || []).map((b, bIdx) => (
              <div key={bIdx} className="flex items-start gap-1.5">
                <textarea
                  rows={2}
                  placeholder="Describe impact or implementation..."
                  value={b}
                  onChange={(e) => updateProjBullet(pIdx, bIdx, e.target.value)}
                  className="flex-1 rounded-md border border-rule bg-cream px-2 py-1 text-xs text-ink"
                />
                <button
                  type="button"
                  onClick={() =>
                    setProjects((prev) =>
                      prev.map((p, i) =>
                        i === pIdx ? { ...p, bullets: (p.bullets || []).filter((_, bi) => bi !== bIdx) } : p,
                      ),
                    )
                  }
                  className="p-1 text-ink-faint hover:text-terracotta"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        ))}
      </div>

      {/* Education */}
      <div className="space-y-2.5 pt-2 border-t border-rule/80">
        <div className="flex items-center justify-between">
          <label className="text-[11px] font-mono uppercase tracking-[0.1em] font-bold text-ink">
            Education ({education.length})
          </label>
          <button
            type="button"
            onClick={() => setEducation((prev) => [...prev, { institution: '', degree: '', field: '', gpa: '' }])}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-terracotta hover:text-terracotta-dark"
          >
            <Plus className="w-3 h-3" /> Add Education
          </button>
        </div>
        {education.map((ed, idx) => (
          <div key={idx} className="rounded-lg border border-rule p-2.5 bg-paper/55 grid grid-cols-2 gap-2 relative">
            <input
              type="text"
              placeholder="Institution"
              value={ed.institution || ''}
              onChange={(e) =>
                setEducation((prev) => prev.map((x, i) => (i === idx ? { ...x, institution: e.target.value } : x)))
              }
              className="col-span-2 rounded-md border border-rule bg-cream px-2 py-1 text-xs text-ink"
            />
            <input
              type="text"
              placeholder="Degree (e.g. B.E. / B.Tech)"
              value={ed.degree || ''}
              onChange={(e) =>
                setEducation((prev) => prev.map((x, i) => (i === idx ? { ...x, degree: e.target.value } : x)))
              }
              className="rounded-md border border-rule bg-cream px-2 py-1 text-xs text-ink"
            />
            <input
              type="text"
              placeholder="Field / Major"
              value={ed.field || ''}
              onChange={(e) =>
                setEducation((prev) => prev.map((x, i) => (i === idx ? { ...x, field: e.target.value } : x)))
              }
              className="rounded-md border border-rule bg-cream px-2 py-1 text-xs text-ink"
            />
          </div>
        ))}
      </div>

      {/* Certifications, Languages & Awards */}
      <div className="space-y-3 pt-2 border-t border-rule/80">
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-[11px] font-mono uppercase tracking-[0.1em] font-bold text-ink">
              Certifications ({certifications.length})
            </label>
            <button
              type="button"
              onClick={() => setCertifications((prev) => [...prev, { name: '' }])}
              className="text-[11px] font-semibold text-terracotta"
            >
              + Add
            </button>
          </div>
          <div className="space-y-1.5">
            {certifications.map((c, idx) => (
              <div key={idx} className="flex gap-1.5">
                <input
                  type="text"
                  placeholder="Certification name"
                  value={c.name || ''}
                  onChange={(e) =>
                    setCertifications((prev) => prev.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))
                  }
                  className="flex-1 rounded-md border border-rule bg-cream px-2 py-1 text-xs text-ink"
                />
                <button
                  type="button"
                  onClick={() => setCertifications((prev) => prev.filter((_, i) => i !== idx))}
                  className="text-ink-faint hover:text-terracotta px-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-[11px] font-mono uppercase tracking-[0.1em] font-bold text-ink">
              Awards &amp; Honors ({awards.length})
            </label>
            <button
              type="button"
              onClick={() => setAwards((prev) => [...prev, { title: '' }])}
              className="text-[11px] font-semibold text-terracotta"
            >
              + Add
            </button>
          </div>
          <div className="space-y-1.5">
            {awards.map((a, idx) => (
              <div key={idx} className="flex gap-1.5">
                <input
                  type="text"
                  placeholder="Award / hackathon / honor"
                  value={a.title || ''}
                  onChange={(e) =>
                    setAwards((prev) => prev.map((x, i) => (i === idx ? { ...x, title: e.target.value } : x)))
                  }
                  className="flex-1 rounded-md border border-rule bg-cream px-2 py-1 text-xs text-ink"
                />
                <button
                  type="button"
                  onClick={() => setAwards((prev) => prev.filter((_, i) => i !== idx))}
                  className="text-ink-faint hover:text-terracotta px-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-[11px] font-mono uppercase tracking-[0.1em] font-bold text-ink">
              Languages ({languages.length})
            </label>
            <button
              type="button"
              onClick={() => setLanguages((prev) => [...prev, { name: '' }])}
              className="text-[11px] font-semibold text-terracotta"
            >
              + Add
            </button>
          </div>
          <div className="space-y-1.5">
            {languages.map((l, idx) => (
              <div key={idx} className="flex gap-1.5">
                <input
                  type="text"
                  placeholder="Language (e.g. English, Hindi)"
                  value={l.name || ''}
                  onChange={(e) =>
                    setLanguages((prev) => prev.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))
                  }
                  className="flex-1 rounded-md border border-rule bg-cream px-2 py-1 text-xs text-ink"
                />
                <button
                  type="button"
                  onClick={() => setLanguages((prev) => prev.filter((_, i) => i !== idx))}
                  className="text-ink-faint hover:text-terracotta px-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Custom Additional Sections */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-[11px] font-mono uppercase tracking-[0.1em] font-bold text-ink">
              Custom Sections ({additionalSections.length})
            </label>
            <button
              type="button"
              onClick={() => setAdditionalSections((prev) => [...prev, { title: '', items: [''] }])}
              className="text-[11px] font-semibold text-terracotta"
            >
              + Add Section
            </button>
          </div>
          <div className="space-y-2">
            {additionalSections.map((sec, sIdx) => (
              <div key={sIdx} className="rounded-lg border border-rule p-2.5 bg-paper/55 space-y-1.5">
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    placeholder="Section heading (e.g. Core Expertise, Publications)"
                    value={sec.title}
                    onChange={(e) =>
                      setAdditionalSections((prev) =>
                        prev.map((x, i) => (i === sIdx ? { ...x, title: e.target.value } : x)),
                      )
                    }
                    className="flex-1 rounded-md border border-rule bg-cream px-2 py-1 text-xs font-semibold text-ink"
                  />
                  <button
                    type="button"
                    onClick={() => setAdditionalSections((prev) => prev.filter((_, i) => i !== sIdx))}
                    className="text-ink-faint hover:text-terracotta px-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <textarea
                  rows={2}
                  placeholder="One item per line..."
                  value={sec.items.join('\n')}
                  onChange={(e) =>
                    setAdditionalSections((prev) =>
                      prev.map((x, i) => (i === sIdx ? { ...x, items: e.target.value.split('\n') } : x)),
                    )
                  }
                  className="w-full rounded-md border border-rule bg-cream px-2 py-1 text-xs text-ink"
                />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
