import {
  buildResumePhraseIndex,
  matchKeywordSemantically,
  type SemanticMatchResult,
} from './semanticMatcher.js';

export interface AtsScoreBreakdown {
  keywordScore: number;
  formattingScore: number;
  completenessScore: number;
  lengthScore: number;
  actionVerbsScore: number;
}

export interface DeterministicAtsResult {
  overallScore: number;
  band: 'Excellent' | 'Strong' | 'Fair' | 'Needs Work';
  breakdown: AtsScoreBreakdown;
  wordCount: number;
  pageCount: number;
  matchedKeywords: string[];
  missingKeywords: string[];
  semanticMatches: SemanticMatchResult[];
  semanticStats: {
    exactCount: number;
    synonymCount: number;
    semanticCount: number;
    missingCount: number;
  };
}

const DEFAULT_ACTION_VERBS = new Set([
  'accelerated', 'achieved', 'architected', 'automated', 'built', 'championed',
  'collaborated', 'consolidated', 'created', 'decreased', 'delivered', 'designed',
  'developed', 'devised', 'directed', 'drove', 'engineered', 'enhanced', 'established',
  'executed', 'expanded', 'expedited', 'formulated', 'generated', 'grew',
  'implemented', 'improved', 'increased', 'initiated', 'innovated', 'integrated',
  'launched', 'led', 'maintained', 'managed', 'mentored', 'migrated', 'modernized',
  'negotiated', 'operated', 'optimized', 'orchestrated', 'overhauled', 'owned',
  'pioneered', 'planned', 'produced', 'published', 'rebuilt', 'reduced', 'refactored',
  'redesigned', 'reengineered', 'resolved', 'restructured', 'revamped', 'scaled',
  'secured', 'shipped', 'simplified', 'spearheaded', 'standardized', 'streamlined',
  'strengthened', 'structured', 'supervised', 'transformed', 'unified', 'upgraded',
]);

function flattenStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') {
    const t = value.trim();
    if (t) out.push(t);
    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) flattenStrings(item, out);
    return out;
  }
  if (value && typeof value === 'object') {
    for (const val of Object.values(value as Record<string, unknown>)) {
      flattenStrings(val, out);
    }
  }
  return out;
}

function asStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map((v) => v.trim());
}

function extractBullets(resume: Record<string, unknown>): string[] {
  const bullets: string[] = [];
  for (const key of ['experience', 'projects', 'volunteer']) {
    const entries = Array.isArray(resume[key]) ? (resume[key] as Array<Record<string, unknown>>) : [];
    for (const entry of entries) {
      if (Array.isArray(entry.bullets)) {
        for (const b of entry.bullets) {
          if (typeof b === 'string' && b.trim()) bullets.push(b.trim());
        }
      }
      if (typeof entry.description === 'string' && entry.description.trim()) {
        for (const line of entry.description.split('\n')) {
          if (line.trim()) bullets.push(line.trim());
        }
      }
    }
  }
  return bullets;
}

export function computeDeterministicAtsScore(params: {
  resume: Record<string, unknown>;
  atsKeywords: Record<string, unknown>;
  pageCount?: number;
}): DeterministicAtsResult {
  const { resume, atsKeywords, pageCount = 1 } = params;

  const fullText = flattenStrings(resume).join(' ');
  const lowerText = fullText.toLowerCase();
  const wordCount = fullText ? fullText.split(/\s+/).length : 0;

  // 1. KeywordScore (40%) — critical 3x, preferred 2x, nice-to-have 1x
  const critical = asStringList(atsKeywords.requiredSkills);
  const preferred = [...asStringList(atsKeywords.preferredSkills), ...asStringList(atsKeywords.requiredTechnologies)];
  const niceToHave = [...asStringList(atsKeywords.atsKeywords), ...asStringList(atsKeywords.industryKeywords)];

  const weightedMap = new Map<string, { label: string; weight: number }>();
  const addPool = (items: string[], weight: number) => {
    for (const item of items) {
      const k = item.toLowerCase();
      if (!k) continue;
      const existing = weightedMap.get(k);
      if (!existing || existing.weight < weight) {
        weightedMap.set(k, { label: item, weight });
      }
    }
  };
  addPool(niceToHave, 1);
  addPool(preferred, 2);
  addPool(critical, 3);

  let totalWeight = 0;
  let matchedWeight = 0;
  const matchedKeywords: string[] = [];
  const missingKeywords: string[] = [];
  const semanticMatches: SemanticMatchResult[] = [];
  let exactCount = 0;
  let synonymCount = 0;
  let semanticCount = 0;
  let missingCount = 0;

  const resumeSkills = asStringList(resume.skills);
  const phraseIndex = buildResumePhraseIndex(fullText, resumeSkills);

  for (const [, meta] of weightedMap.entries()) {
    totalWeight += meta.weight;
    const result = matchKeywordSemantically(meta.label, lowerText, phraseIndex);
    semanticMatches.push(result);
    if (result.matched) {
      matchedWeight += meta.weight * result.similarity;
      matchedKeywords.push(meta.label);
      if (result.matchType === 'exact') exactCount += 1;
      else if (result.matchType === 'synonym') synonymCount += 1;
      else semanticCount += 1;
    } else {
      missingKeywords.push(meta.label);
      missingCount += 1;
    }
  }

  const keywordScore = totalWeight > 0 ? Math.round((matchedWeight / totalWeight) * 100) : 78;

  // 2. FormattingScore (20%) — ATS-safe structure, contact fields, bullets, dates
  let formattingPoints = 40; // rendered via ATS-safe single-column template
  const contact = (resume.contact || {}) as Record<string, unknown>;
  if (typeof contact.name === 'string' && contact.name.trim()) formattingPoints += 15;
  if (typeof contact.email === 'string' && contact.email.trim()) formattingPoints += 10;
  if (typeof contact.phone === 'string' || typeof contact.location === 'string') formattingPoints += 10;
  const exp = Array.isArray(resume.experience) ? (resume.experience as Array<Record<string, unknown>>) : [];
  const hasBullets = extractBullets(resume).length >= 2;
  if (hasBullets) formattingPoints += 15;
  const hasDates = exp.length === 0 || exp.some((e) => Boolean(e.start || e.end || e.current || e.date_range));
  if (hasDates) formattingPoints += 10;
  const formattingScore = Math.min(100, formattingPoints);

  // 3. CompletenessScore (20%) — presence of core sections
  let completeness = 0;
  if (typeof contact.name === 'string' && contact.name.trim()) completeness += 20;
  if (typeof resume.summary === 'string' && resume.summary.trim().length >= 30) completeness += 20;
  if (Array.isArray(resume.skills) && resume.skills.length >= 3) completeness += 20;
  if (exp.length > 0) completeness += 20;
  if (Array.isArray(resume.education) && resume.education.length > 0) completeness += 15;
  if (Array.isArray(resume.projects) && resume.projects.length > 0) completeness += 5;
  const completenessScore = Math.min(100, completeness);

  // 4. LengthScore (10%) — page count (1-2 ideal) + word count (250-950 ideal)
  let lengthScore = 100;
  if (pageCount > 2) lengthScore -= 35;
  else if (pageCount === 2) lengthScore -= 10;
  if (wordCount < 150) lengthScore -= 35;
  else if (wordCount < 250) lengthScore -= 15;
  else if (wordCount > 1100) lengthScore -= 20;
  lengthScore = Math.max(25, Math.min(100, lengthScore));

  // 5. ActionVerbsScore (10%) — fraction of bullets starting with strong action verbs
  const extraVerbs = new Set(asStringList(atsKeywords.actionVerbs).map((v) => v.toLowerCase()));
  const bullets = extractBullets(resume);
  let strongBullets = 0;
  for (const b of bullets) {
    const firstWord = b.replace(/^[\-\*•\s]+/, '').split(/\s+/)[0]?.replace(/[^a-z]/gi, '').toLowerCase();
    if (firstWord && (DEFAULT_ACTION_VERBS.has(firstWord) || extraVerbs.has(firstWord))) {
      strongBullets++;
    }
  }
  const actionVerbsScore =
    bullets.length > 0 ? Math.min(100, Math.round((strongBullets / bullets.length) * 100)) : 70;

  const overallScore = Math.max(
    0,
    Math.min(
      100,
      Math.round(
        0.4 * keywordScore +
          0.2 * formattingScore +
          0.2 * completenessScore +
          0.1 * lengthScore +
          0.1 * actionVerbsScore,
      ),
    ),
  );

  const band: DeterministicAtsResult['band'] =
    overallScore >= 90
      ? 'Excellent'
      : overallScore >= 75
        ? 'Strong'
        : overallScore >= 60
          ? 'Fair'
          : 'Needs Work';

  return {
    overallScore,
    band,
    breakdown: {
      keywordScore,
      formattingScore,
      completenessScore,
      lengthScore,
      actionVerbsScore,
    },
    wordCount,
    pageCount,
    matchedKeywords: matchedKeywords.slice(0, 50),
    missingKeywords: missingKeywords.slice(0, 50),
    semanticMatches: semanticMatches.slice(0, 60),
    semanticStats: {
      exactCount,
      synonymCount,
      semanticCount,
      missingCount,
    },
  };
}
