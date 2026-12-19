export interface ExperienceDiffItem {
  role: string;
  company: string;
  originalBullets: string[];
  optimizedBullets: string[];
  addedKeywords: string[];
}

export interface ResumeDiff {
  summary: {
    before: string;
    after: string;
    changed: boolean;
  };
  skills: {
    before: string[];
    after: string[];
    added: string[];
    retained: string[];
  };
  experience: ExperienceDiffItem[];
}

function asStrings(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .map((v) => {
      if (typeof v === 'string') return v.trim();
      if (v && typeof v === 'object' && typeof (v as Record<string, unknown>).name === 'string') {
        return ((v as Record<string, unknown>).name as string).trim();
      }
      return '';
    })
    .filter(Boolean);
}

function bulletsFromEntry(entry: Record<string, unknown>): string[] {
  if (Array.isArray(entry.bullets) && entry.bullets.length > 0) {
    return asStrings(entry.bullets);
  }
  if (typeof entry.description === 'string' && entry.description.trim()) {
    return entry.description
      .replace(/[\uf0b7\uf0a7\uf0d8\uf076\uf0fc•◦‣⁃▪●]/g, '\n')
      .split(/\r?\n/)
      .map((s) => s.replace(/^[\-\*•◦‣⁃▪●\uf0b7\s]+/, '').trim())
      .filter(Boolean);
  }
  return [];
}

export function computeResumeDiff(params: {
  originalData: Record<string, unknown>;
  originalText: string;
  optimizedResume: Record<string, unknown>;
  atsKeywords?: Record<string, unknown>;
}): ResumeDiff {
  const { originalData, originalText, optimizedResume, atsKeywords = {} } = params;

  const beforeSummary =
    typeof originalData.summary === 'string' && originalData.summary.trim()
      ? originalData.summary.trim()
      : originalText.split(/\n\s*\n/)[0]?.slice(0, 400).trim() || '';
  const afterSummary =
    typeof optimizedResume.summary === 'string' ? optimizedResume.summary.trim() : '';

  const beforeSkills = asStrings(originalData.skills);
  const afterSkills = asStrings(optimizedResume.skills);
  const beforeLower = new Set(beforeSkills.map((s) => s.toLowerCase()));
  const addedSkills = afterSkills.filter((s) => !beforeLower.has(s.toLowerCase()));
  const retainedSkills = afterSkills.filter((s) => beforeLower.has(s.toLowerCase()));

  const origExp = Array.isArray(originalData.experience)
    ? (originalData.experience as Array<Record<string, unknown>>)
    : [];
  const optExp = Array.isArray(optimizedResume.experience)
    ? (optimizedResume.experience as Array<Record<string, unknown>>)
    : [];

  const jdKeywords = asStrings(atsKeywords.atsKeywords).concat(asStrings(atsKeywords.requiredSkills));
  const origLowerText = originalText.toLowerCase();

  const experience: ExperienceDiffItem[] = optExp.map((optEntry, idx) => {
    const company = typeof optEntry.company === 'string' ? optEntry.company : '';
    const role = typeof optEntry.title === 'string' ? optEntry.title : '';
    const matchedOrig =
      origExp.find(
        (o) =>
          (typeof o.company === 'string' &&
            company &&
            o.company.toLowerCase() === company.toLowerCase()) ||
          (typeof o.title === 'string' && role && o.title.toLowerCase() === role.toLowerCase()),
      ) || origExp[idx];

    const originalBullets = matchedOrig ? bulletsFromEntry(matchedOrig) : [];
    const optimizedBullets = bulletsFromEntry(optEntry);
    const optJoined = optimizedBullets.join(' ').toLowerCase();
    const origJoined = originalBullets.join(' ').toLowerCase() || origLowerText;

    const addedKeywords = Array.from(
      new Set(
        jdKeywords.filter(
          (kw) => optJoined.includes(kw.toLowerCase()) && !origJoined.includes(kw.toLowerCase()),
        ),
      ),
    ).slice(0, 8);

    return {
      role: role || 'Role',
      company: company || 'Company',
      originalBullets,
      optimizedBullets,
      addedKeywords,
    };
  });

  return {
    summary: {
      before: beforeSummary,
      after: afterSummary,
      changed: beforeSummary !== afterSummary,
    },
    skills: {
      before: beforeSkills,
      after: afterSkills,
      added: addedSkills,
      retained: retainedSkills,
    },
    experience,
  };
}
