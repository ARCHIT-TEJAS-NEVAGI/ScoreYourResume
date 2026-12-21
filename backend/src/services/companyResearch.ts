export interface CompanyProfile {
  name: string;
  title: string;
  description: string;
  summary: string;
  sourceUrl: string | null;
  researched: boolean;
  focusKeywords: string[];
}

const CACHE_TTL_MS = 1000 * 60 * 60 * 6; // 6 hours
const REQUEST_TIMEOUT_MS = 4000;
const cache = new Map<string, { expiresAt: number; profile: CompanyProfile }>();

const DOMAIN_SIGNAL_TERMS = [
  'payments',
  'fintech',
  'cloud',
  'distributed systems',
  'infrastructure',
  'machine learning',
  'artificial intelligence',
  'data',
  'analytics',
  'security',
  'cybersecurity',
  'developer',
  'api',
  'saas',
  'enterprise',
  'e-commerce',
  'commerce',
  'marketplace',
  'streaming',
  'advertising',
  'mobile',
  'semiconductor',
  'hardware',
  'healthcare',
  'automotive',
  'banking',
  'logistics',
  'search',
  'social',
  'database',
  'open source',
  'automation',
  'robotics',
  'energy',
  'telecommunications',
  'consulting',
];

function extractFocusKeywords(text: string): string[] {
  const lower = text.toLowerCase();
  const hits: string[] = [];
  for (const term of DOMAIN_SIGNAL_TERMS) {
    if (lower.includes(term)) {
      hits.push(term);
    }
    if (hits.length >= 8) break;
  }
  return hits;
}

function cleanCompanyInput(raw: string): string {
  return raw
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/,?\s+(inc\.?|ltd\.?|llc\.?|corp\.?|corporation|plc\.?|co\.?)$/i, '')
    .trim();
}

function normalizeSummary(raw: string): string {
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= 520) return collapsed;
  const sliced = collapsed.slice(0, 520);
  const lastPeriod = sliced.lastIndexOf('. ');
  return lastPeriod > 220 ? sliced.slice(0, lastPeriod + 1) : `${sliced.trim()}...`;
}

async function fetchJsonWithTimeout(url: string): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'ScoreYourResume/1.0 (Engineering Major Project by Archit Nevagi)',
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function fetchWikipediaSummary(title: string): Promise<Record<string, unknown> | null> {
  const encoded = encodeURIComponent(title.replace(/\s+/g, '_'));
  const data = await fetchJsonWithTimeout(
    `https://en.wikipedia.org/api/rest_v1/page/summary/${encoded}`,
  );
  if (!data) return null;
  const type = typeof data.type === 'string' ? data.type : '';
  const extract = typeof data.extract === 'string' ? data.extract.trim() : '';
  if (!extract || type === 'disambiguation') return null;
  return data;
}

async function searchCompanyPage(companyName: string): Promise<string | null> {
  const query = encodeURIComponent(`${companyName} company`);
  const data = await fetchJsonWithTimeout(
    `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${query}&srlimit=3&format=json`,
  );
  const queryObj = (data?.query || {}) as Record<string, unknown>;
  const results = Array.isArray(queryObj.search)
    ? (queryObj.search as Array<Record<string, unknown>>)
    : [];
  if (results.length === 0) return null;

  const lowerTarget = companyName.toLowerCase();
  const preferred =
    results.find((r) => typeof r.title === 'string' && r.title.toLowerCase().includes(lowerTarget)) ||
    results[0];
  return typeof preferred?.title === 'string' ? preferred.title : null;
}

async function searchDuckDuckGoCompany(companyName: string): Promise<{
  title: string;
  description: string;
  summary: string;
  sourceUrl: string | null;
} | null> {
  const query = encodeURIComponent(companyName);
  const data = await fetchJsonWithTimeout(
    `https://api.duckduckgo.com/?q=${query}&format=json&no_html=1&skip_disambig=1`,
  );
  if (!data) return null;
  const abstractText = typeof data.AbstractText === 'string' ? data.AbstractText.trim() : '';
  if (!abstractText || abstractText.length < 30) return null;
  return {
    title: typeof data.Heading === 'string' && data.Heading.trim() ? data.Heading.trim() : companyName,
    description: typeof data.Entity === 'string' ? data.Entity.trim() : '',
    summary: normalizeSummary(abstractText),
    sourceUrl: typeof data.AbstractURL === 'string' && data.AbstractURL.trim() ? data.AbstractURL.trim() : null,
  };
}

/**
 * Looks up concise public context for the target company so resume tailoring
 * aligns naturally with the company's domain, products, and mission alongside
 * the provided job description and role. Falls back gracefully if unavailable.
 */
export async function researchCompany(
  companyName: string,
  jobTitle?: string,
  jobDescriptionText?: string,
): Promise<CompanyProfile> {
  const displayName = companyName.trim();
  const cleaned = cleanCompanyInput(displayName);
  const fallback: CompanyProfile = {
    name: displayName,
    title: displayName,
    description: jobTitle ? `Target role: ${jobTitle}` : '',
    summary: '',
    sourceUrl: null,
    researched: false,
    focusKeywords: extractFocusKeywords(`${jobTitle || ''} ${jobDescriptionText || ''}`),
  };

  if (!cleaned || cleaned.length < 2) {
    return fallback;
  }

  const cacheKey = cleaned.toLowerCase();
  const cached = cache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return {
      ...cached.profile,
      name: displayName,
      focusKeywords: Array.from(
        new Set([
          ...cached.profile.focusKeywords,
          ...extractFocusKeywords(`${jobTitle || ''} ${jobDescriptionText || ''}`),
        ]),
      ).slice(0, 10),
    };
  }

  let summaryData = await fetchWikipediaSummary(cleaned);
  if (!summaryData) {
    const matchedTitle = await searchCompanyPage(cleaned);
    if (matchedTitle) {
      summaryData = await fetchWikipediaSummary(matchedTitle);
    }
  }

  if (!summaryData) {
    const ddg = await searchDuckDuckGoCompany(cleaned);
    if (ddg) {
      const ddgProfile: CompanyProfile = {
        name: displayName,
        title: ddg.title,
        description: ddg.description || (jobTitle ? `Target role: ${jobTitle}` : ''),
        summary: ddg.summary,
        sourceUrl: ddg.sourceUrl,
        researched: true,
        focusKeywords: Array.from(
          new Set([
            ...extractFocusKeywords(`${ddg.description} ${ddg.summary}`),
            ...extractFocusKeywords(`${jobTitle || ''} ${jobDescriptionText || ''}`),
          ]),
        ).slice(0, 10),
      };
      cache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, profile: ddgProfile });
      return ddgProfile;
    }
    cache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS / 6, profile: fallback });
    return fallback;
  }

  const title = typeof summaryData.title === 'string' ? summaryData.title : displayName;
  const description = typeof summaryData.description === 'string' ? summaryData.description : '';
  const extract = typeof summaryData.extract === 'string' ? summaryData.extract : '';
  const contentUrls = (summaryData.content_urls || {}) as Record<string, unknown>;
  const desktop = (contentUrls.desktop || {}) as Record<string, unknown>;
  const sourceUrl = typeof desktop.page === 'string' ? desktop.page : null;

  // Ensure the matched article reasonably relates to the requested company name
  const normalizedTitle = title.toLowerCase();
  const normalizedQuery = cleaned.toLowerCase();
  const firstWord = normalizedQuery.split(/\s+/)[0] || normalizedQuery;
  const isPlausible =
    normalizedTitle.includes(firstWord) ||
    extract.toLowerCase().includes(normalizedQuery);

  if (!isPlausible) {
    cache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS / 6, profile: fallback });
    return fallback;
  }

  const profile: CompanyProfile = {
    name: displayName,
    title,
    description,
    summary: normalizeSummary(extract),
    sourceUrl,
    researched: true,
    focusKeywords: Array.from(
      new Set([
        ...extractFocusKeywords(`${description} ${extract}`),
        ...extractFocusKeywords(`${jobTitle || ''} ${jobDescriptionText || ''}`),
      ]),
    ).slice(0, 10),
  };

  cache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, profile });
  return profile;
}
