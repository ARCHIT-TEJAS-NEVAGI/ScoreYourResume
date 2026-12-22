import type {
  AnalyticsSummary,
  AutoFindFilters,
  AutoFindJdResponse,
  CoverLetterData,
  DensityKey,
  GeneratedResumeDetail,
  GenerationHistoryItem,
  GenerationSummaryResponse,
  ResumeItem,
  ResumePreCheckResult,
  ScrapedJobPosting,
  TemplateKey,
  User,
} from './types';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');

let accessToken: string | null = null;
let refreshInFlight: Promise<boolean> | null = null;
let sessionExpiredHandler: (() => void) | null = null;

export function setAccessToken(token: string | null) {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

export function setSessionExpiredHandler(handler: (() => void) | null) {
  sessionExpiredHandler = handler;
}

function isTokenExpiringSoon(token: string | null, bufferSec = 120): boolean {
  if (!token) return true;
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return true;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const payload = JSON.parse(atob(padded)) as { exp?: number };
    if (typeof payload.exp !== 'number') return false;
    return payload.exp * 1000 - Date.now() <= bufferSec * 1000;
  } catch {
    return false;
  }
}

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details: unknown[] = [],
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

async function refreshAccessToken(): Promise<boolean> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    try {
      const res = await fetch(`${API_BASE}/api/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
      });
      if (!res.ok) return false;
      const data = (await res.json()) as { accessToken?: string };
      if (data.accessToken) {
        accessToken = data.accessToken;
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

async function ensureFreshAccessToken(): Promise<void> {
  if (accessToken && isTokenExpiringSoon(accessToken)) {
    await refreshAccessToken();
  }
}

async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
  retryOn401 = true,
): Promise<T> {
  if (!path.startsWith('/api/auth/')) {
    await ensureFreshAccessToken();
  }
  const headers = new Headers(init.headers || {});
  if (accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }
  if (!(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
    credentials: 'include',
  });

  if (res.status === 401 && retryOn401 && !path.startsWith('/api/auth/')) {
    const refreshed = await refreshAccessToken();
    if (refreshed) {
      return apiFetch<T>(path, init, false);
    }
    accessToken = null;
    sessionExpiredHandler?.();
  }

  if (!res.ok) {
    let code = 'REQUEST_FAILED';
    let message = res.statusText || 'Request failed';
    let details: unknown[] = [];
    try {
      const body = (await res.json()) as {
        error?: { code?: string; message?: string; details?: Array<{ field?: string; message?: string }> };
        detail?: string | Array<{ loc?: string[]; msg?: string }>;
      };
      if (body.error) {
        code = body.error.code || code;
        message = body.error.message || message;
        details = body.error.details || [];
        if (Array.isArray(body.error.details) && body.error.details.length > 0 && !message.includes(':')) {
          const first = body.error.details[0];
          if (first?.message) message = `${message} (${first.field ? `${first.field}: ` : ''}${first.message})`;
        }
      } else if (typeof body.detail === 'string') {
        message = body.detail;
      } else if (Array.isArray(body.detail) && body.detail[0]?.msg) {
        const loc = Array.isArray(body.detail[0].loc) ? body.detail[0].loc.join('.') : 'input';
        message = `Validation error at ${loc}: ${body.detail[0].msg}`;
      }
    } catch {
      // ignore non-json error body
    }
    throw new ApiClientError(res.status, code, message, details);
  }

  return (await res.json()) as T;
}

export async function restoreSession(): Promise<User | null> {
  const refreshed = await refreshAccessToken();
  if (!refreshed) return null;
  try {
    const res = await apiFetch<{ success: true; user: User }>('/api/auth/me', {}, false);
    return res.user;
  } catch {
    accessToken = null;
    return null;
  }
}

export async function login(email: string, password: string): Promise<User> {
  const res = await apiFetch<{ success: true; accessToken: string; user: User }>(
    '/api/auth/login',
    { method: 'POST', body: JSON.stringify({ email, password }) },
    false,
  );
  accessToken = res.accessToken;
  return res.user;
}

export async function register(name: string, email: string, password: string): Promise<User> {
  const res = await apiFetch<{ success: true; accessToken: string; user: User }>(
    '/api/auth/register',
    { method: 'POST', body: JSON.stringify({ name, email, password }) },
    false,
  );
  accessToken = res.accessToken;
  return res.user;
}

export async function loginDemo(): Promise<User> {
  const res = await apiFetch<{ success: true; accessToken: string; user: User }>(
    '/api/auth/demo',
    { method: 'POST' },
    false,
  );
  accessToken = res.accessToken;
  return res.user;
}

export async function logout(): Promise<void> {
  try {
    await apiFetch('/api/auth/logout', { method: 'POST' }, false);
  } finally {
    accessToken = null;
  }
}

export async function listResumes(search = ''): Promise<ResumeItem[]> {
  const q = search ? `&search=${encodeURIComponent(search)}` : '';
  const res = await apiFetch<{ success: true; data: ResumeItem[] }>(
    `/api/resume/history?page=1&limit=50${q}`,
  );
  return res.data;
}

export async function uploadResume(file: File): Promise<ResumeItem> {
  const form = new FormData();
  form.append('file', file);
  const res = await apiFetch<{ success: true; resume: ResumeItem }>('/api/resume/upload', {
    method: 'POST',
    body: form,
  });
  return res.resume;
}

export async function deleteResume(resumeId: string): Promise<void> {
  await apiFetch(`/api/resume/${encodeURIComponent(resumeId)}`, { method: 'DELETE' });
}

export async function preCheckResume(params: {
  resumeId?: string;
  resumeFile?: File;
  jobDescriptionText?: string;
  companyName?: string;
  jobTitle?: string;
}): Promise<ResumePreCheckResult> {
  const form = new FormData();
  if (params.resumeId) form.append('resumeId', params.resumeId);
  else if (params.resumeFile) form.append('resumeFile', params.resumeFile);
  if (params.jobDescriptionText) form.append('jobDescriptionText', params.jobDescriptionText);
  if (params.companyName) form.append('companyName', params.companyName);
  if (params.jobTitle) form.append('jobTitle', params.jobTitle);

  const data = await apiFetch<{ success: true; preCheck: ResumePreCheckResult }>(
    '/api/resume/pre-check',
    { method: 'POST', body: form },
  );
  return data.preCheck;
}

export async function generateOptimizedResumeStream(
  params: {
    resumeId?: string;
    resumeFile?: File;
    jobDescriptionText?: string;
    jobDescriptionFile?: File;
    companyName: string;
    jobTitle: string;
    template: TemplateKey;
    density?: DensityKey;
    userSupplement?: Record<string, string>;
  },
  onStage?: (stage: string, message: string) => void,
): Promise<GenerationSummaryResponse> {
  const form = new FormData();
  if (params.resumeId) form.append('resumeId', params.resumeId);
  else if (params.resumeFile) form.append('resumeFile', params.resumeFile);

  if (params.jobDescriptionText) form.append('jobDescriptionText', params.jobDescriptionText);
  else if (params.jobDescriptionFile) form.append('jobDescriptionFile', params.jobDescriptionFile);

  form.append('companyName', params.companyName);
  form.append('jobTitle', params.jobTitle);
  form.append('template', params.template);
  if (params.density) form.append('density', params.density);
  if (params.userSupplement && Object.keys(params.userSupplement).length > 0) {
    form.append('userSupplement', JSON.stringify(params.userSupplement));
  }

  await ensureFreshAccessToken();

  const send = () => {
    const headers = new Headers();
    if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
    headers.set('Accept', 'text/event-stream');
    return fetch(`${API_BASE}/api/resume/generate?stream=true`, {
      method: 'POST',
      headers,
      body: form,
      credentials: 'include',
    });
  };

  let res = await send();
  if (res.status === 401) {
    const refreshed = await refreshAccessToken();
    if (refreshed) {
      res = await send();
    } else {
      accessToken = null;
      sessionExpiredHandler?.();
      throw new ApiClientError(
        401,
        'SESSION_EXPIRED',
        'Your session expired. Please sign in again to generate your resume.',
      );
    }
  }

  if (!res.ok || !res.body) {
    const body = (await res.json().catch(() => ({}))) as { error?: { code?: string; message?: string } };
    throw new ApiClientError(
      res.status,
      body.error?.code || 'REQUEST_FAILED',
      body.error?.message || res.statusText || 'Generation failed.',
    );
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalResult: GenerationSummaryResponse | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const blocks = buffer.split('\n\n');
    buffer = blocks.pop() || '';

    for (const block of blocks) {
      let eventName = 'message';
      let dataStr = '';
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) eventName = line.slice(6).trim();
        else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
      }
      if (!dataStr) continue;
      const parsed = JSON.parse(dataStr);
      if (eventName === 'stage') {
        onStage?.(parsed.stage, parsed.message);
      } else if (eventName === 'complete') {
        finalResult = parsed as GenerationSummaryResponse;
      } else if (eventName === 'error') {
        throw new ApiClientError(
          422,
          parsed.error?.code || 'GENERATION_FAILED',
          parsed.error?.message || 'Generation failed.',
          parsed.error?.details || [],
        );
      }
    }
  }

  if (!finalResult) {
    throw new ApiClientError(500, 'STREAM_INCOMPLETE', 'Generation stream closed before completion.');
  }
  return finalResult;
}

export async function getGeneratedResumeDetail(
  generatedResumeId: string,
): Promise<GeneratedResumeDetail> {
  const res = await apiFetch<{ success: true; generatedResume: GeneratedResumeDetail }>(
    `/api/generated-resume/${encodeURIComponent(generatedResumeId)}`,
  );
  return res.generatedResume;
}

export async function improveGeneratedResume(
  generatedResumeId: string,
  payload: {
    selectedDirectives: string[];
    keywordsBySection: Partial<Record<'summary' | 'skills' | 'experience' | 'projects', string[]>>;
    customNotes?: string;
    template?: TemplateKey;
    density?: DensityKey;
  },
): Promise<GeneratedResumeDetail> {
  const res = await apiFetch<{ success: true; generatedResume: GeneratedResumeDetail }>(
    `/api/generated-resume/${encodeURIComponent(generatedResumeId)}/improve`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
  return res.generatedResume;
}

export async function rerenderGeneratedResume(
  generatedResumeId: string,
  payload: {
    resume?: Record<string, unknown>;
    template?: TemplateKey;
    density?: DensityKey;
  },
): Promise<GeneratedResumeDetail> {
  const res = await apiFetch<{ success: true; generatedResume: GeneratedResumeDetail }>(
    `/api/generated-resume/${encodeURIComponent(generatedResumeId)}/rerender`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
  return res.generatedResume;
}

export async function compactGeneratedResume(
  generatedResumeId: string,
): Promise<GeneratedResumeDetail> {
  const res = await apiFetch<{ success: true; generatedResume: GeneratedResumeDetail }>(
    `/api/generated-resume/${encodeURIComponent(generatedResumeId)}/compact`,
    { method: 'POST' },
  );
  return res.generatedResume;
}

export async function generateCoverLetter(
  generatedResumeId: string,
  payload: { recipientName?: string; tone?: 'formal' | 'enthusiastic' | 'concise' },
): Promise<CoverLetterData> {
  const res = await apiFetch<{ success: true; coverLetter: CoverLetterData }>(
    `/api/generated-resume/${encodeURIComponent(generatedResumeId)}/cover-letter`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
  return res.coverLetter;
}

export async function getAnalyticsSummary(): Promise<AnalyticsSummary> {
  const res = await apiFetch<{ success: true; analytics: AnalyticsSummary }>(
    '/api/analytics/summary',
  );
  return res.analytics;
}

export async function listGenerationHistory(): Promise<GenerationHistoryItem[]> {
  const res = await apiFetch<{ success: true; data: GenerationHistoryItem[] }>(
    '/api/generation/history?page=1&limit=50',
  );
  return res.data;
}

export async function deleteGeneratedResume(generatedResumeId: string): Promise<void> {
  await apiFetch(`/api/generated-resume/${encodeURIComponent(generatedResumeId)}`, {
    method: 'DELETE',
  });
}

export async function importJobDescriptionFromUrl(url: string): Promise<ScrapedJobPosting> {
  const data = await apiFetch<{ success: true; jobPosting: ScrapedJobPosting }>(
    '/api/job-description/import-url',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    },
  );
  return data.jobPosting;
}

export async function autoFindJobDescription(
  companyName: string,
  jobTitle: string,
  filters: AutoFindFilters = {},
): Promise<AutoFindJdResponse> {
  return apiFetch<AutoFindJdResponse>('/api/job-description/auto-find', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ companyName, jobTitle, ...filters }),
  });
}

export async function getAuthConfig(): Promise<{ googleClientId: string | null; demoAuthEnabled: boolean }> {
  try {
    const res = await fetch(`${API_BASE}/api/auth/config`, { credentials: 'include' });
    if (!res.ok) return { googleClientId: null, demoAuthEnabled: true };
    const data = (await res.json()) as { googleClientId?: string | null; demoAuthEnabled?: boolean };
    return {
      googleClientId: data.googleClientId || null,
      demoAuthEnabled: data.demoAuthEnabled !== false,
    };
  } catch {
    return { googleClientId: null, demoAuthEnabled: true };
  }
}

export async function loginWithGoogle(idToken: string): Promise<User> {
  const data = await apiFetch<{ success: true; accessToken: string; user: User }>(
    '/api/auth/google',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    },
    false,
  );
  accessToken = data.accessToken;
  return data.user;
}

export async function fetchOriginalResumePreview(generatedResumeId: string): Promise<{
  blobUrl: string;
  fileName: string;
  fileType: string;
  rawText: string | null;
}> {
  const headers = new Headers();
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);

  const res = await fetch(
    `${API_BASE}/api/generated-resume/${encodeURIComponent(generatedResumeId)}/original-file`,
    { headers, credentials: 'include' },
  );
  if (!res.ok) {
    throw new ApiClientError(res.status, 'ORIGINAL_FILE_UNAVAILABLE', 'Original uploaded resume file is unavailable.');
  }

  const fileType = (res.headers.get('X-Original-File-Type') || '').toLowerCase();
  const fileName = res.headers.get('X-Original-File-Name') || `original.${fileType || 'pdf'}`;
  const blob = await res.blob();
  const blobUrl = URL.createObjectURL(blob);

  // For DOCX / DOC / TXT where browsers cannot render binary inline, also fetch clean extracted text
  let rawText: string | null = null;
  if (fileType === 'docx' || fileType === 'doc' || fileType === 'txt' || (!blob.type.includes('pdf') && !blob.type.startsWith('image/'))) {
    try {
      const textData = await apiFetch<{ success: true; rawText: string }>(
        `/api/generated-resume/${encodeURIComponent(generatedResumeId)}/original-file?asText=true`,
      );
      rawText = textData.rawText || '';
    } catch {
      rawText = null;
    }
  }

  return { blobUrl, fileName, fileType: fileType || (blob.type.includes('pdf') ? 'pdf' : 'file'), rawText };
}

export async function downloadArtifact(
  generatedResumeId: string,
  format: 'pdf' | 'html' | 'docx',
  filenameHint = 'optimized-resume',
): Promise<void> {
  const headers = new Headers();
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
  const res = await fetch(
    `${API_BASE}/api/resume/download/${encodeURIComponent(generatedResumeId)}?format=${format}`,
    { headers, credentials: 'include' },
  );
  if (!res.ok) {
    throw new ApiClientError(res.status, 'DOWNLOAD_FAILED', 'Failed to download resume file.');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${filenameHint}.${format}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
