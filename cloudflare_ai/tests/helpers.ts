// Shared test helpers: fake env.AI (no real AI calls) and request builders.

import type { AiBinding, Env } from '../src/types';

export interface FakeAiCall {
  model: string;
  system: string;
  user: string;
}

/** Default fake Workers AI binding. Override `run` to script responses. */
export function makeAi(run?: AiBinding['run']): AiBinding {
  return { run: run ?? (async () => ({ response: '{"ok":true}' })) };
}

/** Capture every call made to env.AI.run for assertions. */
export function makeRecordingAi(responses: unknown[]): { ai: AiBinding; calls: FakeAiCall[] } {
  const calls: FakeAiCall[] = [];
  const ai: AiBinding = {
    run: async (model, inputs) => {
      const user = (inputs.messages ?? []).find((m) => m.role === 'user')?.content ?? '';
      const system = (inputs.messages ?? []).find((m) => m.role === 'system')?.content ?? '';
      calls.push({ model, system, user });
      const next = responses.shift();
      return next === undefined ? { response: '{}' } : next;
    },
  };
  return { ai, calls };
}

export function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    AI: makeAi(),
    AI_API_KEY: 'test-api-key',
    AI_MODEL: 'test-model',
    AI_TEMPERATURE: '0.1',
    AI_MAX_TOKENS: '1024',
    MAX_REQUEST_BYTES: '1048576',
    CORS_ORIGINS: '',
    ...overrides,
  };
}

export function makeRequest(
  path: string,
  options: { method?: string; headers?: Record<string, string>; body?: unknown } = {},
): Request {
  const headers = new Headers({ 'Content-Type': 'application/json', ...options.headers });
  const init: RequestInit = { method: options.method ?? 'POST', headers };
  if (options.body !== undefined) {
    init.body = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
  }
  return new Request(`http://worker.test${path}`, init);
}

export function authedRequest(path: string, body: unknown, extraHeaders: Record<string, string> = {}): Request {
  return makeRequest(path, { headers: { 'X-API-Key': 'test-api-key', ...extraHeaders }, body });
}

// --- Valid request bodies ----------------------------------------------------

export const validKeywordsBody = {
  jobDescription: {
    text: 'We are hiring a Senior Full Stack Engineer. Python, React, MongoDB, Docker. 5+ years experience.',
    data: { role: 'Senior Full Stack Engineer', skills: ['Python', 'React'] },
  },
};

export const validOptimizeBody = {
  resume: {
    text: 'Jane Doe\njane@example.com\nFull Stack Engineer\n- Python\n- React\n- MongoDB\nExperience: Acme Corp 2020-2023 Senior Engineer.',
    data: { contact: { name: 'Jane Doe', email: 'jane@example.com' }, skills: ['Python', 'React'] },
  },
  jobDescription: {
    text: 'Senior Full Stack Engineer. Python, React, MongoDB, Docker.',
    data: {},
  },
  atsKeywords: { jobTitle: 'Senior Full Stack Engineer', requiredSkills: ['Python', 'React', 'MongoDB'] },
};

export const validVerifyBody = {
  originalResume: {
    text: 'Jane Doe\nPython, React\nAcme Corp 2020-2023.',
    data: {},
  },
  optimizedResume: {
    resume: { contact: { name: 'Jane Doe' }, summary: null, skills: ['Python', 'React'] },
    atsAnalysis: { overallScore: 80, matchedKeywords: [], missingKeywords: [], strengths: [], improvements: [] },
  },
  jobDescription: {
    text: 'Senior Full Stack Engineer. Python, React.',
    data: {},
  },
  atsKeywords: { jobTitle: 'Senior Full Stack Engineer', requiredSkills: ['Python', 'React'] },
};

// --- Mock AI responses -------------------------------------------------------

export const mockKeywordsResult = {
  jobTitle: 'Senior Full Stack Engineer',
  company: 'Acme Corp',
  employmentType: 'Full-time',
  location: 'Remote',
  requiredSkills: ['Python', 'React', 'MongoDB'],
  preferredSkills: [],
  requiredTechnologies: ['Docker'],
  requiredCertifications: [],
  requiredEducation: [],
  requiredExperience: '5+ years',
  responsibilities: ['Build web applications'],
  softSkills: [],
  actionVerbs: [],
  atsKeywords: ['Python', 'React', 'MongoDB', 'Docker'],
  industryKeywords: [],
  keywordCategories: {
    programmingLanguages: ['Python'],
    frameworks: [],
    libraries: [],
    cloud: [],
    databases: ['MongoDB'],
    devops: ['Docker'],
    frontend: ['React'],
    backend: [],
    testing: [],
    security: [],
    networking: [],
    mobile: [],
    ai_ml: [],
    data: [],
    tools: [],
    other: [],
  },
};

export const mockOptimizeResult = {
  resume: {
    contact: { name: 'Jane Doe', email: 'jane@example.com', title: null, phone: null, location: null, website: null, linkedin: null, github: null, links: [] },
    summary: null,
    skills: ['Python', 'React', 'MongoDB'],
    experience: [
      { title: 'Senior Engineer', company: 'Acme Corp', location: '', start: '2020', end: '2023', current: false, date_range: null, description: '', bullets: [] },
    ],
    projects: [],
    education: [],
    certifications: [],
    languages: [],
    awards: [],
    volunteer: [],
    publications: [],
    additional_sections: [],
  },
  atsAnalysis: { overallScore: 85, matchedKeywords: ['Python', 'React'], missingKeywords: ['Docker'], strengths: ['Strong backend experience'], improvements: [] },
};

export const mockVerifyResult = {
  passed: true,
  overallScore: 90,
  truthfulnessScore: 95,
  atsComplianceScore: 88,
  informationRetentionScore: 92,
  hallucinations: [],
  removedInformation: [],
  unsupportedKeywords: [],
  keywordStuffing: [],
  warnings: [],
  recommendations: ['Consider adding Docker to skills.'],
};
