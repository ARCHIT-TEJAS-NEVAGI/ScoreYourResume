import dns from 'node:dns/promises';
import net from 'node:net';

export interface ScrapedJobPosting {
  url: string;
  source: 'greenhouse-api' | 'lever-api' | 'ashby-api' | 'json-ld' | 'html-content';
  companyName: string;
  jobTitle: string;
  location: string;
  descriptionText: string;
  charCount: number;
}

const FETCH_TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 3 * 1024 * 1024; // 3 MB
const MAX_REDIRECTS = 5;

const USER_AGENT =
  'ScoreYourResume/1.0 (Engineering Major Project; Job Posting Importer)';

function isPrivateIp(ip: string): boolean {
  const clean = ip.toLowerCase().trim();
  if (clean === '::1' || clean === '0.0.0.0' || clean === '::') return true;
  if (clean.startsWith('fc') || clean.startsWith('fd') || clean.startsWith('fe80:')) return true;
  const v4Match = clean.match(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!v4Match) return false;
  const a = Number(v4Match[1]);
  const b = Number(v4Match[2]);
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

export async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new ScrapeError(400, 'INVALID_URL', 'Please enter a valid http:// or https:// job posting URL.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ScrapeError(400, 'INVALID_URL', 'Only http:// and https:// URLs are supported.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new ScrapeError(400, 'BLOCKED_URL', 'Private or local network URLs cannot be imported.');
  }

  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      throw new ScrapeError(400, 'BLOCKED_URL', 'Private or local network IP addresses cannot be imported.');
    }
    return parsed;
  }

  try {
    const records = await dns.lookup(host, { all: true });
    if (records.length === 0 || records.some((r) => isPrivateIp(r.address))) {
      throw new ScrapeError(400, 'BLOCKED_URL', 'This host resolves to a restricted network address.');
    }
  } catch (err) {
    if (err instanceof ScrapeError) throw err;
    throw new ScrapeError(422, 'SCRAPE_FAILED', `Could not resolve hostname "${host}".`);
  }

  return parsed;
}

export class ScrapeError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ScrapeError';
  }
}

async function fetchWithSafeRedirects(startUrl: URL, accept = 'text/html,application/json;q=0.9,*/*;q=0.8'): Promise<{ res: Response; finalUrl: string }> {
  let currentUrl = startUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await fetch(currentUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent': USER_AGENT,
        Accept: accept,
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) break;
      const nextRaw = new URL(location, currentUrl).toString();
      currentUrl = await assertSafePublicUrl(nextRaw);
      continue;
    }

    return { res, finalUrl: currentUrl.toString() };
  }

  throw new ScrapeError(422, 'SCRAPE_FAILED', 'Too many redirects while fetching the job link.');
}

async function readBodyLimited(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return await res.text();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel();
        break;
      }
      chunks.push(value);
    }
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(merged);
}

function decodeHtmlEntities(input: string): string {
  const named: Record<string, string> = {
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&#39;': "'",
    '&apos;': "'",
    '&nbsp;': ' ',
    '&ndash;': '–',
    '&mdash;': '—',
    '&bull;': '•',
    '&hellip;': '...',
  };
  return input
    .replace(/&[a-z]+;/gi, (m) => named[m.toLowerCase()] ?? m)
    .replace(/&#(\d+);/g, (_m, n) => {
      const code = Number(n);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

const AGGREGATOR_NOISE_LINE_RE =
  /^(?:post a job|back to all jobs|apply now|view company|all jobs|salary guide|looking for a career change\?|apply now thank you for reporting|oops!\s*something went wrong while submitting the form\.?|please mention[:\s]+[“"'`]?i found this job at\b.*|please let the company know that you found this position on our job board.*|apply to business analyst jobs,\s*at our network site\.?|businessanalyst\.com|average data analyst salary in the .*)$/i;

const RELATED_JOBS_FOOTER_RE =
  /^(?:featured|similar|related|recommended|more)\s+(?:[a-z0-9 &/-]{0,40}\s+)?jobs$/i;

export function cleanAndDedupeExtractedText(raw: string): string {
  const rawLines = raw
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(
          /\b(?:work_outline|expand_more|expand_less|arrow_back|arrow_forward|navigate_next|navigate_before|person_outline|noogler_hat|keyboard_arrow_down|more_vert)\b/gi,
          ' ',
        )
        .replace(/[ \t]+/g, ' ')
        .trim(),
    )
    .filter((line) => line.length > 0 && !/^[a-z0-9]+_[a-z0-9_]+$/i.test(line));

  // Trim trailing "Featured / Similar / Related ... jobs" footer ONLY once we
  // already have a substantial JD body (>= 600 chars) and the heading sits in
  // the bottom 35% of the document — never risks truncating real JD content.
  let lines = rawLines;
  let runningChars = 0;
  const totalChars = rawLines.reduce((acc, l) => acc + l.length + 1, 0);
  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i];
    if (
      RELATED_JOBS_FOOTER_RE.test(line) &&
      runningChars >= 600 &&
      runningChars >= totalChars * 0.65
    ) {
      lines = rawLines.slice(0, i);
      break;
    }
    runningChars += line.length + 1;
  }

  // Drop exact aggregator spam lines and deduplicate repeated paragraphs/lines
  // (e.g. desktop + mobile duplicate copies on job boards) while preserving
  // every unique sentence, bullet, requirement, and qualification verbatim.
  const seenSubstantial = new Set<string>();
  const out: string[] = [];
  for (const line of lines) {
    if (AGGREGATOR_NOISE_LINE_RE.test(line)) continue;
    const norm = line.toLowerCase().replace(/^•\s*/, '').replace(/\s+/g, ' ').trim();
    if (!norm) continue;
    // Always collapse consecutive duplicates
    if (out.length > 0) {
      const prevNorm = out[out.length - 1].toLowerCase().replace(/^•\s*/, '').replace(/\s+/g, ' ').trim();
      if (prevNorm === norm) continue;
    }
    // Deduplicate repeated substantial lines (>= 28 chars) anywhere in the page
    if (norm.length >= 28) {
      if (seenSubstantial.has(norm)) continue;
      seenSubstantial.add(norm);
    }
    out.push(line);
  }
  return out.join('\n').trim();
}

function htmlToCleanText(html: string): string {
  let text = html;
  // Remove non-content tags, UI chrome, and icon ligature elements completely
  text = text.replace(/<!--[\s\S]*?-->/g, ' ');
  text = text.replace(
    /<(script|style|noscript|svg|canvas|iframe|header|footer|nav|aside|button|select|form|mat-icon)[^>]*>[\s\S]*?<\/\1>/gi,
    ' ',
  );
  // Strip Material Icon / Font Awesome icon tags whose text leaks as ligatures (e.g. "work_outline")
  text = text.replace(
    /<(i|span)[^>]+class=["'][^"']*(?:material-icons|material-symbols|google-symbols|fa-)[^"']*["'][^>]*>[\s\S]*?<\/\1>/gi,
    ' ',
  );
  // Convert structural tags to clean line breaks / bullets
  text = text.replace(/<li[^>]*>/gi, '\n• ');
  text = text.replace(/<\/(p|div|section|article|h[1-6]|tr|li|ul|ol|blockquote)>/gi, '\n');
  text = text.replace(/<br\s*\/?>/gi, '\n');
  text = text.replace(/<[^>]+>/g, ' ');
  text = decodeHtmlEntities(text);
  return cleanAndDedupeExtractedText(text);
}

function extractMeta(html: string, key: string): string {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const patterns = [
    new RegExp(`<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']+)["']`, 'i'),
    new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${escaped}["']`, 'i'),
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (m?.[1]) return decodeHtmlEntities(m[1]).trim();
  }
  return '';
}

function extractTitleTag(html: string): string {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m?.[1] ? decodeHtmlEntities(m[1].replace(/\s+/g, ' ')).trim() : '';
}

function parseJsonLdJobPosting(html: string): {
  title?: string;
  company?: string;
  location?: string;
  description?: string;
} | null {
  const scriptRe = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;

  const findJobPosting = (node: unknown): Record<string, unknown> | null => {
    if (!node) return null;
    if (Array.isArray(node)) {
      for (const item of node) {
        const hit = findJobPosting(item);
        if (hit) return hit;
      }
      return null;
    }
    if (typeof node === 'object') {
      const obj = node as Record<string, unknown>;
      const type = obj['@type'];
      const isJob =
        type === 'JobPosting' ||
        (Array.isArray(type) && type.some((t) => String(t).toLowerCase() === 'jobposting'));
      if (isJob) return obj;
      if (obj['@graph']) return findJobPosting(obj['@graph']);
    }
    return null;
  };

  while ((match = scriptRe.exec(html)) !== null) {
    const rawJson = match[1]?.trim();
    if (!rawJson) continue;
    try {
      const parsed = JSON.parse(rawJson);
      const job = findJobPosting(parsed);
      if (!job) continue;

      const org = (job.hiringOrganization || {}) as Record<string, unknown>;
      const locRaw = Array.isArray(job.jobLocation) ? job.jobLocation[0] : job.jobLocation;
      const locObj = (locRaw || {}) as Record<string, unknown>;
      const addr = (locObj.address || {}) as Record<string, unknown>;
      const locParts = [addr.addressLocality, addr.addressRegion, addr.addressCountry]
        .filter((v): v is string => typeof v === 'string' && v.trim().length > 0);

      const rawDesc = typeof job.description === 'string' ? job.description : '';
      const cleanDesc = rawDesc.includes('<') ? htmlToCleanText(rawDesc) : decodeHtmlEntities(rawDesc).trim();

      if (cleanDesc.length >= 60) {
        return {
          title: typeof job.title === 'string' ? decodeHtmlEntities(job.title).trim() : '',
          company: typeof org.name === 'string' ? decodeHtmlEntities(org.name).trim() : '',
          location: locParts.join(', '),
          description: cleanDesc,
        };
      }
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }
  return null;
}

function extractMainBlockText(html: string): string {
  // Prioritize <main>, <article>, or containers with job-description semantics
  const candidatePatterns = [
    /<div[^>]+(?:id|class)=["'][^"']*(?:job[-_ ]?(?:description|details|content|body)|posting[-_ ]?description|jd[-_ ]?content)[^"']*["'][^>]*>([\s\S]*?)<\/div>/i,
    /<article[^>]*>([\s\S]*?)<\/article>/i,
    /<main[^>]*>([\s\S]*?)<\/main>/i,
  ];

  let best = '';
  for (const re of candidatePatterns) {
    const m = html.match(re);
    if (m?.[1]) {
      const text = htmlToCleanText(m[1]);
      if (text.length > best.length && text.length >= 120) {
        best = text;
      }
    }
  }
  if (best.length >= 180) return best;
  const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  return htmlToCleanText(bodyMatch?.[1] || html);
}

function inferTitleAndCompany(url: URL, rawTitle: string, ogSite: string): { title: string; company: string } {
  let title = rawTitle;
  let company = ogSite;

  // Common patterns: "Role - Company | Careers", "Role at Company", "Role | Company"
  const atMatch = title.match(/^(.+?)\s+at\s+([^|\-–—]+)/i);
  if (atMatch) {
    title = atMatch[1].trim();
    if (!company) company = atMatch[2].trim();
  } else {
    const parts = title.split(/\s*[|\-–—]\s*/).map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      title = parts[0];
      if (!company && !/careers|jobs|hiring/i.test(parts[1])) {
        company = parts[1];
      }
    }
  }

  if (!company) {
    const hostParts = url.hostname.replace(/^www\./, '').split('.');
    const base = hostParts[0] || '';
    if (base && !['jobs', 'careers', 'boards', 'apply', 'greenhouse', 'lever', 'ashbyhq'].includes(base)) {
      company = base.charAt(0).toUpperCase() + base.slice(1);
    }
  }

  return {
    title: title.slice(0, 160),
    company: company.slice(0, 120),
  };
}

async function tryGreenhouseApi(url: URL): Promise<ScrapedJobPosting | null> {
  // https://boards.greenhouse.io/<board>/jobs/<id> or job-boards.greenhouse.io/<board>/jobs/<id>
  const match = url.pathname.match(/^\/([^/]+)\/jobs\/(\d+)/);
  if (!url.hostname.includes('greenhouse.io') || !match) return null;
  const board = match[1];
  const jobId = match[2];
  const apiUrl = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}/jobs/${encodeURIComponent(jobId)}`;
  try {
    const res = await fetch(apiUrl, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Record<string, unknown>;
    const rawHtml = typeof data.content === 'string' ? decodeHtmlEntities(data.content) : '';
    const desc = htmlToCleanText(rawHtml);
    if (desc.length < 40) return null;
    const locObj = (data.location || {}) as Record<string, unknown>;
    const companyName = board.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    return {
      url: url.toString(),
      source: 'greenhouse-api',
      companyName,
      jobTitle: typeof data.title === 'string' ? data.title.trim() : '',
      location: typeof locObj.name === 'string' ? locObj.name.trim() : '',
      descriptionText: desc.slice(0, 20_000),
      charCount: Math.min(desc.length, 20_000),
    };
  } catch {
    return null;
  }
}

async function tryLeverApi(url: URL): Promise<ScrapedJobPosting | null> {
  // https://jobs.lever.co/<company>/<postingId>
  const match = url.pathname.match(/^\/([^/]+)\/([a-f0-9-]{8,})/i);
  if (!url.hostname.includes('lever.co') || !match) return null;
  const site = match[1];
  const postingId = match[2];
  const apiUrl = `https://api.lever.co/v0/postings/${encodeURIComponent(site)}/${encodeURIComponent(postingId)}`;
  try {
    const res = await fetch(apiUrl, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Record<string, unknown>;
    const parts: string[] = [];
    if (typeof data.descriptionPlain === 'string' && data.descriptionPlain.trim()) {
      parts.push(data.descriptionPlain.trim());
    } else if (typeof data.description === 'string') {
      parts.push(htmlToCleanText(data.description));
    }
    if (Array.isArray(data.lists)) {
      for (const l of data.lists as Array<Record<string, unknown>>) {
        if (typeof l.text === 'string' && l.text.trim()) parts.push(`\n${l.text.trim()}`);
        if (typeof l.content === 'string') parts.push(htmlToCleanText(l.content));
      }
    }
    if (typeof data.additionalPlain === 'string' && data.additionalPlain.trim()) {
      parts.push(data.additionalPlain.trim());
    }
    const desc = parts.join('\n').trim();
    if (desc.length < 40) return null;
    const cats = (data.categories || {}) as Record<string, unknown>;
    const companyName = site.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    return {
      url: url.toString(),
      source: 'lever-api',
      companyName,
      jobTitle: typeof data.text === 'string' ? data.text.trim() : '',
      location: typeof cats.location === 'string' ? cats.location.trim() : '',
      descriptionText: desc.slice(0, 20_000),
      charCount: Math.min(desc.length, 20_000),
    };
  } catch {
    return null;
  }
}

async function tryAshbyApi(url: URL): Promise<ScrapedJobPosting | null> {
  // https://jobs.ashbyhq.com/<org>/<jobId>
  const match = url.pathname.match(/^\/([^/]+)\/([a-f0-9-]{8,})/i);
  if (!url.hostname.includes('ashbyhq.com') || !match) return null;
  const org = match[1];
  const jobId = match[2];
  const apiUrl = `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(org)}`;
  try {
    const res = await fetch(apiUrl, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Record<string, unknown>;
    const jobs = Array.isArray(data.jobs) ? (data.jobs as Array<Record<string, unknown>>) : [];
    const job = jobs.find((j) => String(j.id || '').toLowerCase() === jobId.toLowerCase());
    if (!job) return null;
    const raw =
      (typeof job.descriptionPlain === 'string' && job.descriptionPlain.trim()) ||
      (typeof job.descriptionHtml === 'string' ? htmlToCleanText(job.descriptionHtml) : '');
    if (raw.length < 40) return null;
    const companyName = org.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    return {
      url: url.toString(),
      source: 'ashby-api',
      companyName,
      jobTitle: typeof job.title === 'string' ? job.title.trim() : '',
      location: typeof job.location === 'string' ? job.location.trim() : '',
      descriptionText: raw.slice(0, 20_000),
      charCount: Math.min(raw.length, 20_000),
    };
  } catch {
    return null;
  }
}

export async function scrapeJobPostingFromUrl(rawUrl: string): Promise<ScrapedJobPosting> {
  const safeUrl = await assertSafePublicUrl(rawUrl);

  // 1. Check public ATS JSON APIs first (highest fidelity & cleanest output)
  const atsResult =
    (await tryGreenhouseApi(safeUrl)) ||
    (await tryLeverApi(safeUrl)) ||
    (await tryAshbyApi(safeUrl));
  if (atsResult) return atsResult;

  // 2. Fetch webpage HTML safely
  const { res, finalUrl } = await fetchWithSafeRedirects(safeUrl);
  if (res.status === 401 || res.status === 403 || res.status === 429) {
    throw new ScrapeError(
      422,
      'SITE_BLOCKED_REQUEST',
      'This website blocked automated import (for example, login required or bot protection). Please paste the job description text manually or upload a .txt/.pdf file.',
    );
  }
  if (!res.ok) {
    throw new ScrapeError(
      422,
      'SCRAPE_FAILED',
      `Could not load this job posting page (HTTP ${res.status}). Please verify the link or paste the text manually.`,
    );
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const body = await readBodyLimited(res);

  // Plain text files hosted at a URL
  if (contentType.includes('text/plain')) {
    const clean = body.trim();
    if (clean.length < 40) {
      throw new ScrapeError(422, 'INSUFFICIENT_CONTENT', 'The linked text file does not contain enough job description content.');
    }
    const inferred = inferTitleAndCompany(new URL(finalUrl), '', '');
    return {
      url: finalUrl,
      source: 'html-content',
      companyName: inferred.company,
      jobTitle: inferred.title,
      location: '',
      descriptionText: clean.slice(0, 20_000),
      charCount: Math.min(clean.length, 20_000),
    };
  }

  // 3. Extract structured Schema.org JobPosting JSON-LD (works across most career sites)
  const jsonLd = parseJsonLdJobPosting(body);
  if (jsonLd && jsonLd.description) {
    const ogTitle = extractMeta(body, 'og:title') || extractTitleTag(body);
    const ogSite = extractMeta(body, 'og:site_name');
    const fallback = inferTitleAndCompany(new URL(finalUrl), ogTitle, ogSite);
    const desc = jsonLd.description.slice(0, 20_000);
    return {
      url: finalUrl,
      source: 'json-ld',
      companyName: jsonLd.company || fallback.company,
      jobTitle: jsonLd.title || fallback.title,
      location: jsonLd.location || '',
      descriptionText: desc,
      charCount: desc.length,
    };
  }

  // 4. Clean main/article HTML extraction fallback
  const extracted = extractMainBlockText(body);
  if (extracted.length < 80) {
    throw new ScrapeError(
      422,
      'INSUFFICIENT_CONTENT',
      'This page appears to require JavaScript rendering or login and yielded very little readable text. Please paste the job description manually or upload a .txt/.pdf file.',
    );
  }

  const rawTitle = extractMeta(body, 'og:title') || extractTitleTag(body);
  const ogSite = extractMeta(body, 'og:site_name');
  const inferred = inferTitleAndCompany(new URL(finalUrl), rawTitle, ogSite);
  const desc = extracted.slice(0, 20_000);

  return {
    url: finalUrl,
    source: 'html-content',
    companyName: inferred.company,
    jobTitle: inferred.title,
    location: '',
    descriptionText: desc,
    charCount: desc.length,
  };
}
