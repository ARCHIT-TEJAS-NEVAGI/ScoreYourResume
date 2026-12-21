import { scrapeJobPostingFromUrl, type ScrapedJobPosting } from './jdScraper.js';

export interface AutoFindCandidate {
  title: string;
  url: string;
  snippet: string;
  domain: string;
  manualOnly: boolean;
}

export interface AutoFindFoundResult {
  found: true;
  posting: ScrapedJobPosting;
  alternatives: AutoFindCandidate[];
  companySummary: string | null;
}

export interface AutoFindNotFoundResult {
  found: false;
  reason: string;
  candidates: AutoFindCandidate[];
}

export type AutoFindJdResult = AutoFindFoundResult | AutoFindNotFoundResult;

export class AutoFindConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AutoFindConfigError';
  }
}

interface TavilyResultItem {
  title?: string;
  url?: string;
  content?: string;
  score?: number;
}

interface CacheEntry {
  expiresAt: number;
  result: AutoFindJdResult;
}

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const MIN_SCRAPED_JD_CHARS = 120;
const MAX_SCRAPE_ATTEMPTS = 3;
const cache = new Map<string, CacheEntry>();

const ATS_HOSTS_RE =
  /(?:boards\.greenhouse\.io|job-boards\.greenhouse\.io|jobs\.lever\.co|jobs\.ashbyhq\.com|jobs\.smartrecruiters\.com|apply\.workable\.com|breezy\.hr|recruitee\.com|bamboohr\.com|myworkdayjobs\.com|careers\.|jobs\.)/i;

const LOGIN_WALLED_HOSTS_RE =
  /(?:linkedin\.com|glassdoor\.|naukri\.com|indeed\.com|ziprecruiter\.com|foundit\.in|monster\.com|ambitionbox\.com)/i;

const MATCH_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'inc', 'ltd', 'llc', 'pvt', 'private', 'limited',
  'corp', 'corporation', 'technologies', 'technology', 'solutions', 'services',
  'senior', 'junior', 'lead', 'staff', 'associate', 'intern', 'job', 'jobs', 'career',
  'careers', 'hiring', 'apply', 'role', 'position', 'full', 'time', 'remote',
]);

function cleanQueryPart(raw: string): string {
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
}

function safeHttpUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.toString();
    return null;
  } catch {
    return null;
  }
}

function getDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
}

function tokensOf(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) || []).filter(
    (t) => t.length >= 2 && !MATCH_STOPWORDS.has(t),
  );
}

function scoreCandidate(
  item: { title: string; url: string; snippet: string; tavilyScore: number },
  companyTokens: string[],
  roleTokens: string[],
): number {
  const hay = `${item.title} ${item.url} ${item.snippet}`.toLowerCase();
  let score = item.tavilyScore * 10;

  if (ATS_HOSTS_RE.test(item.url)) score += 18;
  if (/(?:\/jobs?\/|\/careers?\/|\/positions?\/|\/openings?\/)/i.test(item.url)) score += 10;
  if (LOGIN_WALLED_HOSTS_RE.test(item.url)) score -= 8;

  for (const tok of companyTokens) {
    if (hay.includes(tok)) score += 6;
  }
  for (const tok of roleTokens) {
    if (hay.includes(tok)) score += 5;
  }
  return score;
}

function isRelevantScrapedJd(
  posting: ScrapedJobPosting,
  companyTokens: string[],
  roleTokens: string[],
): boolean {
  if (posting.charCount < MIN_SCRAPED_JD_CHARS) return false;
  const hay = `${posting.companyName} ${posting.jobTitle} ${posting.descriptionText}`.toLowerCase();
  const hasCompany = companyTokens.length === 0 || companyTokens.some((t) => hay.includes(t));
  const hasRole = roleTokens.length === 0 || roleTokens.some((t) => hay.includes(t));
  // Require at least one signal from role or company so generic cookie/error pages are rejected
  return hasCompany || hasRole;
}

export function clearAutoFindCache(): void {
  cache.clear();
}

export async function autoFindJobDescription(params: {
  companyName: string;
  jobTitle: string;
  tavilyApiKey: string;
  fetchImpl?: typeof fetch;
  scrapeImpl?: (url: string) => Promise<ScrapedJobPosting>;
  skipCache?: boolean;
}): Promise<AutoFindJdResult> {
  const company = cleanQueryPart(params.companyName);
  const role = cleanQueryPart(params.jobTitle);
  const apiKey = (params.tavilyApiKey || '').trim();

  if (!apiKey) {
    throw new AutoFindConfigError(
      'Auto-Find JD is not configured on this server yet. Please use Paste Text, Upload File, or Import Link.',
    );
  }
  if (company.length < 2 || role.length < 2) {
    return {
      found: false,
      reason: 'Please enter both a valid Company Name and Job Title first.',
      candidates: [],
    };
  }

  const cacheKey = `${company.toLowerCase()}|${role.toLowerCase()}`;
  if (!params.skipCache) {
    const cached = cache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.result;
    }
  }

  const doFetch = params.fetchImpl || fetch;
  const doScrape = params.scrapeImpl || scrapeJobPostingFromUrl;

  const query = `"${company}" "${role}" job description apply`;
  let res: Response;
  try {
    res = await doFetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        query,
        search_depth: 'basic',
        max_results: 6,
        include_answer: false,
        include_raw_content: false,
      }),
    });
  } catch {
    return {
      found: false,
      reason:
        'Search service could not be reached right now. Please provide the JD using Paste Text, Upload File, or Import Link.',
      candidates: [],
    };
  }

  if (!res.ok) {
    const reason =
      res.status === 429
        ? 'Monthly Auto-Find search limit reached. Please provide the JD using Paste Text, Upload File, or Import Link.'
        : 'Auto-Find search returned an error. Please provide the JD using Paste Text, Upload File, or Import Link.';
    return { found: false, reason, candidates: [] };
  }

  let data: { results?: TavilyResultItem[] };
  try {
    data = (await res.json()) as { results?: TavilyResultItem[] };
  } catch {
    return {
      found: false,
      reason: 'Could not read search results. Please provide the JD manually below.',
      candidates: [],
    };
  }

  const companyTokens = tokensOf(company);
  const roleTokens = tokensOf(role);

  const normalized = (Array.isArray(data.results) ? data.results : [])
    .map((item) => {
      const url = safeHttpUrl(item.url);
      if (!url) return null;
      const title = cleanQueryPart(item.title || '') || getDomain(url);
      const snippet = cleanQueryPart((item.content || '').slice(0, 280));
      const domain = getDomain(url);
      const manualOnly = LOGIN_WALLED_HOSTS_RE.test(url);
      const tavilyScore = typeof item.score === 'number' ? item.score : 0;
      return {
        title,
        url,
        snippet,
        domain,
        manualOnly,
        rank: scoreCandidate({ title, url, snippet, tavilyScore }, companyTokens, roleTokens),
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => b.rank - a.rank);

  if (normalized.length === 0) {
    const notFound: AutoFindNotFoundResult = {
      found: false,
      reason: `No public job description was found for "${role}" at "${company}".`,
      candidates: [],
    };
    cache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, result: notFound });
    return notFound;
  }

  const toPublic = (x: (typeof normalized)[number]): AutoFindCandidate => ({
    title: x.title,
    url: x.url,
    snippet: x.snippet,
    domain: x.domain,
    manualOnly: x.manualOnly,
  });

  const scrapable = normalized.filter((c) => !c.manualOnly).slice(0, MAX_SCRAPE_ATTEMPTS);
  for (const cand of scrapable) {
    try {
      const posting = await doScrape(cand.url);
      if (isRelevantScrapedJd(posting, companyTokens, roleTokens)) {
        const companySummary =
          normalized.find((n) => n.snippet.length >= 40)?.snippet || null;
        const foundResult: AutoFindFoundResult = {
          found: true,
          posting,
          alternatives: normalized.filter((n) => n.url !== cand.url).slice(0, 4).map(toPublic),
          companySummary,
        };
        cache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, result: foundResult });
        return foundResult;
      }
    } catch {
      // Try next best candidate URL
    }
  }

  const notFound: AutoFindNotFoundResult = {
    found: false,
    reason: `No directly readable job description was found for "${role}" at "${company}" (results were missing or blocked behind a login wall).`,
    candidates: normalized.slice(0, 4).map(toPublic),
  };
  cache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, result: notFound });
  return notFound;
}
