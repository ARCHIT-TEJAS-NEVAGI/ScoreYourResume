function asObject(val: unknown): Record<string, unknown> {
  return val && typeof val === 'object' && !Array.isArray(val) ? (val as Record<string, unknown>) : {};
}

function asString(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const t = val.trim();
  return t ? t : null;
}

function asStringArray(val: unknown): string[] {
  if (val === null || val === undefined) return [];
  if (typeof val === 'string') {
    return val
      .split(/\r?\n/)
      .map((s) => s.replace(/^[\-\*•]\s*/, '').trim())
      .filter(Boolean);
  }
  if (!Array.isArray(val)) return [];
  const out: string[] = [];
  for (const item of val) {
    if (item === null || item === undefined) continue;
    if (typeof item === 'string') {
      const t = item.trim();
      if (t) out.push(t);
    } else if (typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      const text = asString(obj.text) || asString(obj.name) || asString(obj.title) || asString(obj.description);
      if (text) out.push(text);
    }
  }
  return out;
}

function parseDateRangeValue(
  dateRange: unknown,
  fallbackDates?: unknown,
): { start: string | null; end: string | null; current: boolean } | null {
  if (dateRange && typeof dateRange === 'object' && !Array.isArray(dateRange)) {
    const obj = dateRange as Record<string, unknown>;
    return {
      start: asString(obj.start),
      end: asString(obj.end),
      current: Boolean(obj.current),
    };
  }
  const raw = asString(dateRange) || asString(fallbackDates);
  if (!raw) return null;

  const parts = raw.split(/\s*[–—]\s*|\s+-\s+|\s+to\s+/i).map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) {
    const endRaw = parts[1];
    const isPresent = /^(present|current|now|ongoing)$/i.test(endRaw);
    return {
      start: parts[0],
      end: isPresent ? null : endRaw,
      current: isPresent,
    };
  }
  const isPresent = /^(present|current|now|ongoing)$/i.test(raw);
  return {
    start: isPresent ? null : raw,
    end: null,
    current: isPresent,
  };
}

function normalizeEntry(raw: unknown, kind: 'experience' | 'project' | 'education' | 'volunteer') {
  const obj = asObject(raw);
  const parsedRange = parseDateRangeValue(obj.date_range, obj.dates);
  const start = asString(obj.start) || parsedRange?.start || null;
  const current = typeof obj.current === 'boolean' ? obj.current : Boolean(parsedRange?.current);
  const end = asString(obj.end) || (current ? null : parsedRange?.end || null);

  const base: Record<string, unknown> = {
    location: asString(obj.location),
    start,
    end,
    current,
    date_range: parsedRange,
    description: asString(obj.description),
    bullets: asStringArray(obj.bullets),
  };

  if (kind === 'project') {
    const rawTech = obj.technologies;
    const technologies = Array.isArray(rawTech)
      ? asStringArray(rawTech)
      : typeof rawTech === 'string'
        ? rawTech.split(',').map((s) => s.trim()).filter(Boolean)
        : [];
    return {
      ...base,
      name: asString(obj.name) || asString(obj.title),
      role: asString(obj.role),
      url: asString(obj.url),
      technologies,
    };
  }

  if (kind === 'education') {
    return {
      ...base,
      institution: asString(obj.institution) || asString(obj.school),
      degree: asString(obj.degree),
      field: asString(obj.field) || asString(obj.field_of_study),
      gpa: asString(obj.gpa),
    };
  }

  if (kind === 'volunteer') {
    return {
      ...base,
      organization: asString(obj.organization) || asString(obj.company),
      title: asString(obj.title) || asString(obj.role),
    };
  }

  return {
    ...base,
    title: asString(obj.title) || asString(obj.role),
    company: asString(obj.company) || asString(obj.organization),
  };
}

/**
 * Normalizes AI-generated or user-edited resume JSON into the exact
 * renderer-compatible shape so null lists, string dates, or string entries
 * never trigger 422 validation errors in resume_renderer.
 */
export function normalizeResumeForRenderer(
  rawResume: unknown,
  fallbackName = 'Candidate',
): Record<string, unknown> {
  const r = asObject(rawResume);
  const rawContact = asObject(r.contact);
  const rawLinks = Array.isArray(rawContact.links) ? rawContact.links : [];

  const links = rawLinks
    .map((item) => {
      if (typeof item === 'string') return { label: item, url: item };
      const obj = asObject(item);
      const label = asString(obj.label) || asString(obj.url);
      const url = asString(obj.url) || asString(obj.label);
      return label || url ? { label, url } : null;
    })
    .filter(Boolean);

  const contact = {
    name: asString(rawContact.name) || fallbackName || 'Candidate',
    title: asString(rawContact.title),
    email: asString(rawContact.email),
    phone: asString(rawContact.phone),
    location: asString(rawContact.location),
    website: asString(rawContact.website),
    linkedin: asString(rawContact.linkedin),
    github: asString(rawContact.github),
    links,
  };

  let summary: string | null = null;
  if (typeof r.summary === 'string') {
    summary = r.summary.trim() || null;
  } else if (Array.isArray(r.summary)) {
    const joined = r.summary.map((s) => (typeof s === 'string' ? s.trim() : '')).filter(Boolean).join('\n');
    summary = joined || null;
  }

  const skills = Array.isArray(r.skills)
    ? r.skills
        .map((item) => {
          if (typeof item === 'string') return item.trim();
          const obj = asObject(item);
          return asString(obj.name) || '';
        })
        .filter(Boolean)
    : asStringArray(r.skills);

  const mapList = (val: unknown) => (Array.isArray(val) ? val : []);

  const certifications = mapList(r.certifications).map((item) => {
    if (typeof item === 'string') return { name: item.trim() };
    const obj = asObject(item);
    return {
      name: asString(obj.name) || asString(obj.title),
      issuer: asString(obj.issuer),
      date: asString(obj.date),
      url: asString(obj.url),
    };
  });

  const languages = mapList(r.languages).map((item) => {
    if (typeof item === 'string') return { name: item.trim() };
    const obj = asObject(item);
    return {
      name: asString(obj.name),
      proficiency: asString(obj.proficiency),
    };
  });

  const awards = mapList(r.awards).map((item) => {
    if (typeof item === 'string') return { title: item.trim() };
    const obj = asObject(item);
    return {
      title: asString(obj.title) || asString(obj.name),
      issuer: asString(obj.issuer),
      date: asString(obj.date),
      description: asString(obj.description),
    };
  });

  const publications = mapList(r.publications).map((item) => {
    if (typeof item === 'string') return { title: item.trim(), authors: [] };
    const obj = asObject(item);
    return {
      title: asString(obj.title),
      venue: asString(obj.venue),
      authors: asStringArray(obj.authors),
      date: asString(obj.date),
      url: asString(obj.url),
      description: asString(obj.description),
    };
  });

  let additionalSections: Array<{ title: string; items: string[]; description: string | null }> = [];
  if (Array.isArray(r.additional_sections)) {
    additionalSections = r.additional_sections
      .map((sec) => {
        const obj = asObject(sec);
        const title = asString(obj.title);
        if (!title) return null;
        return {
          title,
          items: asStringArray(obj.items),
          description: asString(obj.description),
        };
      })
      .filter((x): x is { title: string; items: string[]; description: string | null } => x !== null);
  } else if (r.additional_sections && typeof r.additional_sections === 'object') {
    additionalSections = Object.entries(r.additional_sections as Record<string, unknown>)
      .map(([title, items]) => {
        const cleanTitle = title.trim();
        if (!cleanTitle) return null;
        return {
          title: cleanTitle,
          items: asStringArray(items),
          description: null as string | null,
        };
      })
      .filter((x): x is { title: string; items: string[]; description: string | null } => x !== null);
  }

  return {
    contact,
    summary,
    skills,
    experience: mapList(r.experience).map((e) => normalizeEntry(e, 'experience')),
    projects: mapList(r.projects).map((p) => normalizeEntry(p, 'project')),
    education: mapList(r.education).map((ed) => normalizeEntry(ed, 'education')),
    certifications,
    languages,
    awards,
    volunteer: mapList(r.volunteer).map((v) => normalizeEntry(v, 'volunteer')),
    publications,
    additional_sections: additionalSections,
  };
}
