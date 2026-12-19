import type { Config } from '../config.js';
import { AppError, Errors, type ErrorDetail } from '../errors.js';
import type { DensityKey, TemplateKey } from '../types.js';
import { normalizeResumeForRenderer } from './normalizer.js';

export interface ParserResumeResponse {
  success: boolean;
  fileName: string;
  fileType: string;
  text: string;
  data: Record<string, unknown>;
}

export interface ParserJobDescriptionResponse {
  success: boolean;
  fileName: string;
  fileType: string;
  text: string;
  data: Record<string, unknown>;
}

interface ParsedServiceError {
  message: string;
  details: ErrorDetail[];
}

async function parseServiceError(res: Response): Promise<ParsedServiceError> {
  try {
    const body = (await res.json()) as Record<string, unknown>;
    if (typeof body.detail === 'string') {
      return { message: body.detail, details: [] };
    }
    if (Array.isArray(body.detail)) {
      const details: ErrorDetail[] = body.detail.map((item) => {
        const entry = (item || {}) as Record<string, unknown>;
        const loc = Array.isArray(entry.loc) ? entry.loc.join('.') : 'body';
        const msg = typeof entry.msg === 'string' ? entry.msg : 'Invalid field';
        const code = typeof entry.type === 'string' ? entry.type : 'VALIDATION_ERROR';
        return { field: loc, message: msg, code };
      });
      const first = details[0];
      const summary = first
        ? `Invalid format at "${first.field}": ${first.message}`
        : 'Validation failed.';
      return { message: summary, details };
    }
    if (body.error && typeof body.error === 'object') {
      const errObj = body.error as Record<string, unknown>;
      const msg = typeof errObj.message === 'string' ? errObj.message : 'Service error';
      const details = Array.isArray(errObj.details) ? (errObj.details as ErrorDetail[]) : [];
      return { message: msg, details };
    }
    return { message: JSON.stringify(body), details: [] };
  } catch {
    const raw = await res.text().catch(() => '');
    return { message: raw || res.statusText || 'Request failed', details: [] };
  }
}

async function safeFetch(
  serviceName: string,
  url: string,
  init: RequestInit,
  timeoutMs?: number,
): Promise<Response> {
  try {
    return await fetch(url, {
      ...init,
      ...(timeoutMs && timeoutMs > 0 ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
    });
  } catch (err) {
    if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      throw new AppError(
        504,
        'SERVICE_TIMEOUT',
        `${serviceName} timed out after ${Math.round((timeoutMs || 0) / 1000)}s. Please try again.`,
      );
    }
    const msg = err instanceof Error ? err.message : 'Network error';
    throw new AppError(
      503,
      'SERVICE_UNAVAILABLE',
      `${serviceName} is unreachable (${msg}). Verify the service is running and configured correctly.`,
    );
  }
}

export async function callParserResume(
  config: Config,
  fileBuffer: Buffer,
  fileName: string,
  mimeType = 'application/octet-stream',
): Promise<ParserResumeResponse> {
  const form = new FormData();
  const blob = new Blob([new Uint8Array(fileBuffer)], { type: mimeType });
  form.append('file', blob, fileName);

  const headers: Record<string, string> = {};
  if (config.parserApiKey) headers['X-API-Key'] = config.parserApiKey;

  const res = await safeFetch(
    'Resume Parser',
    `${config.parserUrl}/parse`,
    { method: 'POST', headers, body: form },
  );

  if (!res.ok) {
    const parsedErr = await parseServiceError(res);
    if (res.status === 413) throw Errors.payloadTooLarge(parsedErr.message);
    if (res.status === 415 || res.status === 422 || res.status === 400) {
      throw Errors.validationFailed('PARSING_FAILED', `Resume parsing failed: ${parsedErr.message}`, parsedErr.details);
    }
    throw Errors.internal(`Resume parser error (${res.status}): ${parsedErr.message}`);
  }

  return (await res.json()) as ParserResumeResponse;
}

export async function callParserJobDescription(
  config: Config,
  fileBuffer: Buffer,
  fileName: string,
  mimeType = 'text/plain',
): Promise<ParserJobDescriptionResponse> {
  const form = new FormData();
  const blob = new Blob([new Uint8Array(fileBuffer)], { type: mimeType });
  form.append('file', blob, fileName);

  const headers: Record<string, string> = {};
  if (config.parserApiKey) headers['X-API-Key'] = config.parserApiKey;

  const res = await safeFetch(
    'JD Parser',
    `${config.parserUrl}/parse/job-description`,
    { method: 'POST', headers, body: form },
  );

  if (!res.ok) {
    const parsedErr = await parseServiceError(res);
    if (res.status === 413) throw Errors.payloadTooLarge(parsedErr.message);
    if (res.status === 415 || res.status === 422 || res.status === 400) {
      throw Errors.validationFailed('PARSE_ERROR', `Job description parsing failed: ${parsedErr.message}`, parsedErr.details);
    }
    throw Errors.internal(`JD parser error (${res.status}): ${parsedErr.message}`);
  }

  return (await res.json()) as ParserJobDescriptionResponse;
}

async function postWorkerJson<T>(
  url: string,
  apiKey: string,
  payload: unknown,
  timeoutMs?: number,
): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey) headers['X-API-Key'] = apiKey;

  const res = await safeFetch(
    'Cloudflare Workers AI',
    url,
    { method: 'POST', headers, body: JSON.stringify(payload) },
    timeoutMs,
  );

  if (!res.ok) {
    const parsedErr = await parseServiceError(res);
    if (res.status === 401) {
      throw new AppError(502, 'AI_AUTH_FAILED', 'Cloudflare Workers AI rejected the API key. Check CLOUDFLARE_AI_API_KEY.');
    }
    if (res.status === 422 || res.status === 502) {
      throw Errors.validationFailed('AI_GENERATION_FAILED', `Workers AI error: ${parsedErr.message}`, parsedErr.details);
    }
    throw new AppError(502, 'AI_GENERATION_FAILED', `Workers AI request failed (${res.status}): ${parsedErr.message}`);
  }

  return (await res.json()) as T;
}

export async function callCloudflareKeywords(
  config: Config,
  jobDescription: { text: string; data: Record<string, unknown> },
): Promise<Record<string, unknown>> {
  if (config.aiMockMode) {
    return buildMockKeywords(jobDescription);
  }
  return postWorkerJson(
    `${config.cloudflareAiUrl}/ai/keywords`,
    config.cloudflareAiApiKey,
    { jobDescription },
  );
}

export async function callCloudflareOptimize(
  config: Config,
  payload: {
    resume: { text: string; data: Record<string, unknown> };
    jobDescription: { text: string; data: Record<string, unknown> };
    atsKeywords: Record<string, unknown>;
  },
): Promise<{ resume: Record<string, unknown>; atsAnalysis: Record<string, unknown> }> {
  if (config.aiMockMode) {
    return buildMockOptimize(payload);
  }
  return postWorkerJson(
    `${config.cloudflareAiUrl}/ai/optimize`,
    config.cloudflareAiApiKey,
    payload,
  );
}

export async function callCloudflareVerify(
  config: Config,
  payload: {
    originalResume: { text: string; data: Record<string, unknown> };
    optimizedResume: Record<string, unknown>;
    jobDescription: { text: string; data: Record<string, unknown> };
    atsKeywords: Record<string, unknown>;
  },
): Promise<Record<string, unknown>> {
  if (config.aiMockMode) {
    return buildMockVerify(payload);
  }
  return postWorkerJson(
    `${config.cloudflareAiUrl}/ai/verify`,
    config.cloudflareAiApiKey,
    payload,
  );
}

export async function callRendererHtml(
  config: Config,
  template: TemplateKey,
  resume: Record<string, unknown>,
  density: DensityKey = 'standard',
): Promise<string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (config.rendererApiKey) headers['X-API-Key'] = config.rendererApiKey;

  const normalizedResume = normalizeResumeForRenderer(resume);
  const res = await safeFetch(
    'Resume Renderer',
    `${config.rendererUrl}/generate/html`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ template, resume: normalizedResume, density }),
    },
  );

  if (!res.ok) {
    const parsedErr = await parseServiceError(res);
    if (res.status === 400 || res.status === 422) {
      throw Errors.validationFailed(
        'RENDER_VALIDATION_FAILED',
        `Resume HTML rendering rejected invalid structure: ${parsedErr.message}`,
        parsedErr.details,
      );
    }
    throw Errors.internal(`Resume renderer HTML failed (${res.status}): ${parsedErr.message}`);
  }
  return res.text();
}

export async function callRendererPdf(
  config: Config,
  template: TemplateKey,
  resume: Record<string, unknown>,
  density: DensityKey = 'standard',
): Promise<{ buffer: Buffer; pageCount: number }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (config.rendererApiKey) headers['X-API-Key'] = config.rendererApiKey;

  const normalizedResume = normalizeResumeForRenderer(resume);
  const res = await safeFetch(
    'Resume Renderer',
    `${config.rendererUrl}/generate/pdf`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ template, resume: normalizedResume, density }),
    },
  );

  if (!res.ok) {
    const parsedErr = await parseServiceError(res);
    if (res.status === 400 || res.status === 422) {
      throw Errors.validationFailed(
        'RENDER_VALIDATION_FAILED',
        `Resume PDF rendering rejected invalid structure: ${parsedErr.message}`,
        parsedErr.details,
      );
    }
    throw Errors.internal(`Resume renderer PDF failed (${res.status}): ${parsedErr.message}`);
  }
  const pageCountHeader = Number(res.headers.get('x-pdf-page-count') || '1');
  const ab = await res.arrayBuffer();
  return {
    buffer: Buffer.from(ab),
    pageCount: Number.isFinite(pageCountHeader) && pageCountHeader >= 1 ? pageCountHeader : 1,
  };
}

// ---------------------------------------------------------------------------
// Optional Local Mock Mode (only active when AI_MOCK_MODE=true)
// ---------------------------------------------------------------------------

function buildMockKeywords(jd: { text: string; data: Record<string, unknown> }) {
  const data = jd.data || {};
  const requiredSkills = Array.isArray(data.requiredSkills) ? (data.requiredSkills as string[]) : [];
  const preferredSkills = Array.isArray(data.preferredSkills) ? (data.preferredSkills as string[]) : [];
  const keywords = Array.isArray(data.keywords) ? (data.keywords as string[]) : [];
  const combined = Array.from(new Set([...requiredSkills, ...preferredSkills, ...keywords])).slice(0, 20);
  const fallback = combined.length > 0 ? combined : extractFallbackTokens(jd.text);

  return {
    jobTitle: (data.jobTitle as string) || 'Target Role',
    company: (data.company as string) || 'Target Company',
    employmentType: (data.employmentType as string) || 'Full-time',
    location: (data.location as string) || '',
    requiredSkills: requiredSkills.length > 0 ? requiredSkills : fallback.slice(0, 6),
    preferredSkills,
    requiredTechnologies: Array.isArray(data.requiredTechnologies) ? data.requiredTechnologies : [],
    requiredCertifications: [],
    requiredEducation: [],
    requiredExperience: (data.experienceRequired as string) || '',
    responsibilities: Array.isArray(data.responsibilities) ? data.responsibilities : [],
    softSkills: [],
    actionVerbs: ['Built', 'Led', 'Optimized', 'Delivered'],
    atsKeywords: fallback,
    industryKeywords: [],
    keywordCategories: {
      programmingLanguages: [],
      frameworks: [],
      libraries: [],
      cloud: [],
      databases: [],
      devops: [],
      frontend: [],
      backend: [],
      testing: [],
      security: [],
      networking: [],
      mobile: [],
      ai_ml: [],
      data: [],
      tools: [],
      other: fallback,
    },
  };
}

function extractFallbackTokens(text: string): string[] {
  const common = [
    'Python', 'TypeScript', 'JavaScript', 'React', 'Node.js', 'FastAPI',
    'MongoDB', 'PostgreSQL', 'Docker', 'Kubernetes', 'AWS', 'REST API', 'CI/CD',
  ];
  const lower = text.toLowerCase();
  const matched = common.filter((kw) => lower.includes(kw.toLowerCase()));
  return matched.length > 0 ? matched : ['Communication', 'Problem Solving', 'Software Engineering'];
}

function buildMockOptimize(payload: {
  resume: { text: string; data: Record<string, unknown> };
  jobDescription: { text: string; data: Record<string, unknown> };
  atsKeywords: Record<string, unknown>;
}) {
  const rData = payload.resume.data || {};
  const contact = (rData.contact as Record<string, unknown>) || {};
  const rawName = typeof contact.name === 'string' && contact.name.trim() ? contact.name.trim() : 'Candidate';
  const skills = Array.isArray(rData.skills) ? (rData.skills as string[]) : [];
  const atsKws = Array.isArray(payload.atsKeywords.atsKeywords)
    ? (payload.atsKeywords.atsKeywords as string[])
    : [];

  const resumeLower = payload.resume.text.toLowerCase();
  const matchedKeywords = atsKws.filter((k) => resumeLower.includes(k.toLowerCase()));
  const missingKeywords = atsKws.filter((k) => !resumeLower.includes(k.toLowerCase()));
  const score = atsKws.length > 0 ? Math.min(96, Math.max(55, Math.round((matchedKeywords.length / atsKws.length) * 100))) : 78;

  const experience = Array.isArray(rData.experience)
    ? (rData.experience as Array<Record<string, unknown>>).map((e) => ({
        title: (e.title as string) || 'Role',
        company: (e.company as string) || '',
        location: '',
        start: '',
        end: '',
        current: false,
        date_range: null,
        description: (e.description as string) || '',
        bullets: typeof e.description === 'string'
          ? e.description.split('\n').map((s) => s.trim()).filter(Boolean)
          : [],
      }))
    : [];

  const education = Array.isArray(rData.education)
    ? (rData.education as Array<Record<string, unknown>>).map((ed) => ({
        institution: (ed.institution as string) || '',
        degree: (ed.degree as string) || '',
        field: (ed.field_of_study as string) || '',
        location: '',
        gpa: '',
        start: '',
        end: '',
        current: false,
        date_range: null,
        description: '',
        bullets: [],
      }))
    : [];

  const projects = Array.isArray(rData.projects)
    ? (rData.projects as Array<Record<string, unknown>>).map((p) => ({
        name: (p.title as string) || (p.company as string) || 'Project',
        role: '',
        url: '',
        technologies: [],
        start: '',
        end: '',
        current: false,
        date_range: null,
        description: (p.description as string) || '',
        bullets: [],
      }))
    : [];

  return {
    resume: {
      contact: {
        name: rawName,
        title: null,
        email: (contact.email as string) || null,
        phone: (contact.phone as string) || null,
        location: (contact.location as string) || null,
        website: null,
        linkedin: null,
        github: null,
        links: [],
      },
      summary: (rData.summary as string) || payload.resume.text.slice(0, 320).replace(/\s+/g, ' ').trim(),
      skills,
      experience,
      projects,
      education,
      certifications: [],
      languages: [],
      awards: [],
      volunteer: [],
      publications: [],
      additional_sections: [],
    },
    atsAnalysis: {
      overallScore: score,
      matchedKeywords,
      missingKeywords,
      strengths: ['Preserved original experience and structured sections cleanly for ATS parsing.'],
      improvements: missingKeywords.length > 0
        ? [`Consider highlighting experience with: ${missingKeywords.slice(0, 5).join(', ')}`]
        : [],
    },
  };
}

function buildMockVerify(payload: {
  originalResume: { text: string; data: Record<string, unknown> };
  optimizedResume: Record<string, unknown>;
  jobDescription: { text: string; data: Record<string, unknown> };
  atsKeywords: Record<string, unknown>;
}) {
  const atsKws = Array.isArray(payload.atsKeywords.atsKeywords)
    ? (payload.atsKeywords.atsKeywords as string[])
    : [];
  const resumeLower = payload.originalResume.text.toLowerCase();
  const matched = atsKws.filter((k) => resumeLower.includes(k.toLowerCase()));
  const overallScore = atsKws.length > 0 ? Math.min(96, Math.max(60, Math.round((matched.length / atsKws.length) * 100))) : 80;

  return {
    passed: true,
    overallScore,
    truthfulnessScore: 100,
    atsComplianceScore: 90,
    informationRetentionScore: 95,
    hallucinations: [],
    removedInformation: [],
    unsupportedKeywords: [],
    keywordStuffing: [],
    warnings: ['Generated in local AI_MOCK_MODE (set AI_MOCK_MODE=false and start cloudflare_ai for real LLM inference).'],
    recommendations: [],
  };
}
