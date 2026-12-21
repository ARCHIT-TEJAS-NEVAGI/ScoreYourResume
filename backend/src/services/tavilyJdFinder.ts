import { scrapeJobPostingFromUrl, type ScrapedJobPosting } from './jdScraper.js';

export type AutoFindWorkMode = '' | 'remote' | 'hybrid' | 'onsite';
export type AutoFindExperience = '' | 'fresher' | 'entry' | 'mid' | 'senior' | 'lead';
export type AutoFindEmploymentType = '' | 'full-time' | 'part-time' | 'contract' | 'internship';
export type AutoFindPostedWithin = '' | 'day' | 'week' | 'month';

export interface AutoFindFilters {
  location?: string;
  workMode?: AutoFindWorkMode;
  experienceLevel?: AutoFindExperience;
  employmentType?: AutoFindEmploymentType;
  postedWithin?: AutoFindPostedWithin;
  exactCompanyMatch?: boolean;
}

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
const MIN_SCRAPED_JD_CHARS = 220;
const MAX_SCRAPE_ATTEMPTS = 5;
const cache = new Map<string, CacheEntry>();

const ATS_HOSTS_RE =
  /(?:boards\.greenhouse\.io|job-boards\.greenhouse\.io|jobs\.lever\.co|jobs\.ashbyhq\.com|jobs\.smartrecruiters\.com|apply\.workable\.com|breezy\.hr|recruitee\.com|bamboohr\.com|myworkdayjobs\.com|careers\.|jobs\.)/i;

const LOGIN_WALLED_HOSTS_RE =
  /(?:linkedin\.com|glassdoor\.|naukri\.com|indeed\.com|ziprecruiter\.com|foundit\.in|monster\.com|ambitionbox\.com)/i;

const AGGREGATOR_HOSTS_RE =
  /(?:dataanalyst\.com|businessanalyst\.com|builtin\.com|wellfound\.com|remotive\.com|weworkremotely\.com|dice\.com|simplyhired\.com)/i;

const EXPIRED_LABEL_RE =
  /\bstatus\s*:\s*expired\b/i;

// Generic search-results / directory pages that list dozens of jobs instead of one posting
const SEARCH_LISTING_URL_RE =
  /(?:\/jobs\/results\/?(?:[?#]|$)|\/search-results\/?(?:[?#]|$)|\/jobs\/?\?(?:.*&)?(?:q|query|search|keyword|location)=|\/careers\/?(?:[?#]|$)|\/jobs\/?(?:[?#]|$)|\/open-positions\/?(?:[?#]|$))/i;

const DEAD_OR_EXPIRED_RE =
  /(?:job\s+not\s+found|this\s+job\s+may\s+have\s+been\s+taken\s+down|no\s+longer\s+accepting\s+applications|position\s+has\s+been\s+filled|this\s+(?:job|role|posting)\s+(?:has\s+expired|is\s+closed|is\s+no\s+longer\s+available)|sorry,\s+this\s+job\s+is\s+not\s+available|404\s*[-–—]?\s*page\s+not\s+found)/i;

const SEARCH_RESULTS_CHROME_RE =
  /(?:\b\d[\d,]*\s+jobs?\s+matched\b|\bshowing\s+1\s+to\s+\d+\s+of\s+\d+\b|\bgo\s+to\s+next\s+page\b|\bback\s+to\s+jobs?\s+search\b|\bsearch\s+results\s+for\b)/i;

const JD_SECTION_SIGNALS: RegExp[] = [
  /\bresponsibilities\b/i,
  /\bqualifications\b/i,
  /\brequirements\b/i,
  /\bminimum\s+qualifications\b/i,
  /\bpreferred\s+qualifications\b/i,
  /\bwhat\s+you(?:'|’)ll\s+do\b/i,
  /\babout\s+the\s+(?:job|role|position|team)\b/i,
  /\bwhat\s+we(?:'|’)re\s+looking\s+for\b/i,
  /\byou\s+will\b/i,
  /\bexperience\s+(?:with|in)\b/i,
  /\bbachelor(?:'|’)?s\b|\bmaster(?:'|’)?s\b|\bdegree\b/i,
  /\bbenefits\b|\bcompensation\b|\bsalary\b/i,
  /\bkey\s+skills\b|\btechnical\s+skills\b|\bmust\s+have\b/i,
];

function looksLikeDeadOrListingPage(text: string): boolean {
  if (DEAD_OR_EXPIRED_RE.test(text)) return true;
  if (SEARCH_RESULTS_CHROME_RE.test(text)) return true;
  const navIconHits = (
    text.match(
      /\b(?:work_outline|expand_more|arrow_back|navigate_next|person_outline|noogler_hat)\b/gi,
    ) || []
  ).length;
  if (navIconHits >= 3) return true;
  return false;
}

function hasJdStructure(text: string): boolean {
  let hits = 0;
  for (const re of JD_SECTION_SIGNALS) {
    if (re.test(text)) hits += 1;
    if (hits >= 2) return true;
  }
  return false;
}

function isSearchListingUrl(url: string): boolean {
  // Note: Google detail pages have /jobs/results/<numeric-id>-slug (NOT bare /jobs/results/?q=...)
  if (/google\.com\/about\/careers\/applications\/jobs\/results\/\d+/i.test(url)) {
    return false;
  }
  return SEARCH_LISTING_URL_RE.test(url);
}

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

const EXPERIENCE_TERMS: Record<Exclude<AutoFindExperience, ''>, string> = {
  fresher: 'fresher OR intern OR graduate',
  entry: '"0-2" OR "entry level" OR junior',
  mid: '"2-5" OR "3+" OR "mid level"',
  senior: 'senior OR "5+"',
  lead: 'lead OR staff OR principal OR "8+"',
};

const WORK_MODE_TERMS: Record<Exclude<AutoFindWorkMode, ''>, string> = {
  remote: 'remote',
  hybrid: 'hybrid',
  onsite: 'onsite OR "on-site"',
};

function scoreCandidate(
  item: { title: string; url: string; snippet: string; tavilyScore: number },
  companyTokens: string[],
  roleTokens: string[],
  filters: AutoFindFilters = {},
): number {
  const hay = `${item.title} ${item.url} ${item.snippet}`.toLowerCase();
  let score = item.tavilyScore * 10;

  if (ATS_HOSTS_RE.test(item.url)) score += 18;
  if (/(?:\/jobs?\/|\/careers?\/|\/positions?\/|\/openings?\/)/i.test(item.url)) score += 10;
  if (isSearchListingUrl(item.url)) score -= 35;
  if (AGGREGATOR_HOSTS_RE.test(item.url)) score -= 6;
  if (LOGIN_WALLED_HOSTS_RE.test(item.url)) score -= 8;
  if (DEAD_OR_EXPIRED_RE.test(`${item.title} ${item.snippet}`)) score -= 40;
  if (EXPIRED_LABEL_RE.test(`${item.title} ${item.snippet}`)) score -= 12;
  if (SEARCH_RESULTS_CHROME_RE.test(`${item.title} ${item.snippet}`)) score -= 30;
  // Boost URLs that look like a single job posting detail page (numeric ID / UUID / slug)
  if (/\/(?:jobs?|positions?|openings?|results)\/(?:\d{4,}|[a-f0-9-]{8,})/i.test(item.url)) {
    score += 12;
  }

  // Strongly boost official company domains when URL hostname contains company token
  const host = getDomain(item.url);
  for (const tok of companyTokens) {
    if (host.includes(tok)) score += 14;
    else if (hay.includes(tok)) score += 6;
  }
  for (const tok of roleTokens) {
    if (item.title.toLowerCase().includes(tok)) score += 7;
    else if (hay.includes(tok)) score += 4;
  }
  if (filters.location) {
    for (const locTok of tokensOf(filters.location)) {
      if (hay.includes(locTok)) score += 8;
    }
  }
  if (filters.workMode && hay.includes(filters.workMode === 'onsite' ? 'on-site' : filters.workMode)) {
    score += 6;
  }
  if (filters.employmentType && hay.includes(filters.employmentType.replace('-', ' '))) {
    score += 4;
  }
  return score;
}

function isEmployerMatch(posting: ScrapedJobPosting, companyTokens: string[]): boolean {
  if (companyTokens.length === 0) return true;
  const employer = (posting.companyName || '').toLowerCase();
  const host = getDomain(posting.url);
  // Official ATS board paths (e.g. boards.greenhouse.io/<company>/jobs/...)
  const pathFirst = (() => {
    try {
      return new URL(posting.url).pathname.split('/').filter(Boolean)[0]?.toLowerCase() || '';
    } catch {
      return '';
    }
  })();

  // If the hostname or ATS board path clearly matches, it's definitely the right employer
  if (companyTokens.some((t) => host.includes(t) || pathFirst.includes(t))) {
    return true;
  }
  // If structured companyName exists, require it to actually match the requested company
  // (prevents returning an MUFG posting whose title happens to contain "Microsoft").
  if (employer && employer.length >= 2) {
    return companyTokens.some((t) => employer.includes(t));
  }
  return false;
}

function isRelevantScrapedJd(
  posting: ScrapedJobPosting,
  companyTokens: string[],
  roleTokens: string[],
  exactCompanyMatch = true,
): boolean {
  if (posting.charCount < MIN_SCRAPED_JD_CHARS) return false;
  if (looksLikeDeadOrListingPage(posting.descriptionText)) return false;

  const isStructuredSource =
    posting.source === 'greenhouse-api' ||
    posting.source === 'lever-api' ||
    posting.source === 'ashby-api' ||
    posting.source === 'json-ld';

  // For plain HTML fallback, strictly require real JD sections so nav/listing pages never slip through
  if (!isStructuredSource && !hasJdStructure(posting.descriptionText)) {
    return false;
  }

  const titleAndCompany = `${posting.companyName} ${posting.jobTitle}`.toLowerCase();
  const fullText = `${titleAndCompany} ${posting.descriptionText}`.toLowerCase();
  const companyMatched = exactCompanyMatch
    ? isEmployerMatch(posting, companyTokens) ||
      // Fallback for plain HTML pages without a clear employer field
      (!posting.companyName && (companyTokens.length === 0 || companyTokens.some((t) => fullText.includes(t))))
    : companyTokens.length === 0 || companyTokens.some((t) => fullText.includes(t));

  if (roleTokens.length === 0) return companyMatched;

  // Require strong role-token coverage (prevents returning an unrelated role from the same company)
  const matchedInTitle = roleTokens.filter((t) => titleAndCompany.includes(t)).length;
  const matchedInBody = roleTokens.filter((t) => fullText.includes(t)).length;
  const minNeeded = Math.max(1, Math.ceil(roleTokens.length * 0.5));
  const roleMatched =
    matchedInTitle >= minNeeded ||
    (matchedInBody >= roleTokens.length && matchedInBody >= 1) ||
    // Handle close stems like "science" <-> "scientist"
    roleTokens.filter((t) => {
      const stem = t.length >= 5 ? t.slice(0, t.length - 2) : t;
      return stem.length >= 4 && fullText.includes(stem);
    }).length >= minNeeded;

  return companyMatched && roleMatched;
}

export function clearAutoFindCache(): void {
  cache.clear();
}

export async function autoFindJobDescription(params: {
  companyName: string;
  jobTitle: string;
  tavilyApiKey: string;
  filters?: AutoFindFilters;
  fetchImpl?: typeof fetch;
  scrapeImpl?: (url: string) => Promise<ScrapedJobPosting>;
  skipCache?: boolean;
}): Promise<AutoFindJdResult> {
  const company = cleanQueryPart(params.companyName);
  const role = cleanQueryPart(params.jobTitle);
  const apiKey = (params.tavilyApiKey || '').trim();
  const filters: AutoFindFilters = {
    location: cleanQueryPart(params.filters?.location || ''),
    workMode: params.filters?.workMode || '',
    experienceLevel: params.filters?.experienceLevel || '',
    employmentType: params.filters?.employmentType || '',
    postedWithin: params.filters?.postedWithin || '',
    exactCompanyMatch: params.filters?.exactCompanyMatch !== false,
  };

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

  const cacheKey = [
    company.toLowerCase(),
    role.toLowerCase(),
    (filters.location || '').toLowerCase(),
    filters.workMode,
    filters.experienceLevel,
    filters.employmentType,
    filters.postedWithin,
    filters.exactCompanyMatch ? 'exact' : 'broad',
  ].join('|');
  if (!params.skipCache) {
    const cached = cache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.result;
    }
  }

  const doFetch = params.fetchImpl || fetch;
  const doScrape = params.scrapeImpl || scrapeJobPostingFromUrl;

  const queryParts = [
    `"${company}"`,
    `"${role}"`,
    filters.location ? `"${filters.location}"` : '',
    filters.workMode ? `(${WORK_MODE_TERMS[filters.workMode]})` : '',
    filters.experienceLevel ? `(${EXPERIENCE_TERMS[filters.experienceLevel]})` : '',
    filters.employmentType ? `"${filters.employmentType}"` : '',
    '("responsibilities" OR "qualifications" OR "requirements")',
  ].filter(Boolean);
  const query = queryParts.join(' ');
  const bodyPayload: Record<string, unknown> = {
    query,
    search_depth: 'basic',
    max_results: 8,
    include_answer: false,
    include_raw_content: false,
  };
  if (filters.postedWithin) {
    bodyPayload.time_range = filters.postedWithin;
  }

  let res: Response;
  try {
    res = await doFetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(bodyPayload),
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
        rank: scoreCandidate({ title, url, snippet, tavilyScore }, companyTokens, roleTokens, filters),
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

  const scrapable = normalized
    .filter((c) => !c.manualOnly && !isSearchListingUrl(c.url))
    .slice(0, MAX_SCRAPE_ATTEMPTS);

  // Prefer live (non-expired) postings; only fall back to an aggregator posting
  // marked "Status: Expired" if no live posting was readable — preserves full
  // JD usefulness when official career sites are JS-only/unavailable.
  let expiredFallback: AutoFindFoundResult | null = null;
  for (const cand of scrapable) {
    try {
      const posting = await doScrape(cand.url);
      if (isRelevantScrapedJd(posting, companyTokens, roleTokens, filters.exactCompanyMatch)) {
        const companySummary =
          normalized.find((n) => n.snippet.length >= 40)?.snippet || null;
        const foundResult: AutoFindFoundResult = {
          found: true,
          posting,
          alternatives: normalized.filter((n) => n.url !== cand.url).slice(0, 4).map(toPublic),
          companySummary,
        };
        if (EXPIRED_LABEL_RE.test(posting.descriptionText)) {
          if (!expiredFallback) expiredFallback = foundResult;
          continue;
        }
        cache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, result: foundResult });
        return foundResult;
      }
    } catch {
      // Try next best candidate URL
    }
  }
  if (expiredFallback) {
    cache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, result: expiredFallback });
    return expiredFallback;
  }

  const notFound: AutoFindNotFoundResult = {
    found: false,
    reason: `No directly readable job description was found for "${role}" at "${company}" (results were missing or blocked behind a login wall).`,
    candidates: normalized.slice(0, 4).map(toPublic),
  };
  cache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, result: notFound });
  return notFound;
}
