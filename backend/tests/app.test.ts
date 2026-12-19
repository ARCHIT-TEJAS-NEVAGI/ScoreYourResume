import { ObjectId } from 'mongodb';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import type { Config } from '../src/config.js';
import type { MongoStore } from '../src/db/mongo.js';
import { normalizeResumeForRenderer } from '../src/services/normalizer.js';
import { generatePublicId } from '../src/utils/ids.js';
import { hashPassword, verifyPassword } from '../src/utils/password.js';

function makeTestConfig(overrides: Partial<Config> = {}): Config {
  return {
    port: 8080,
    nodeEnv: 'test',
    publicBaseUrl: 'http://localhost:8080',
    corsOrigins: ['http://localhost:5173'],
    mongodbUri: 'mongodb://localhost:27017/test',
    mongodbDb: 'test',
    jwtAccessSecret: 'test-access-secret-32-chars-minimum-length',
    jwtRefreshSecret: 'test-refresh-secret-32-chars-minimum-length',
    googleClientId: '',
    enableDemoAuth: true,
    orchestratorMode: 'direct',
    n8nWebhookUrl: 'http://localhost:5678/webhook/ats-resume-generate',
    n8nWebhookSecret: '',
    parserUrl: 'http://localhost:8000',
    parserApiKey: 'test-parser-key',
    cloudflareAiUrl: 'http://localhost:8787',
    cloudflareAiApiKey: 'test-ai-key',
    rendererUrl: 'http://localhost:8001',
    rendererApiKey: '',
    aiMockMode: true,
    r2Endpoint: '',
    r2Bucket: '',
    r2AccessKeyId: '',
    r2SecretAccessKey: '',
    r2PublicBaseUrl: '',
    ...overrides,
  };
}

function makeFakeStore() {
  const users: Array<Record<string, unknown>> = [];
  const resumes: Array<Record<string, unknown>> = [];
  const jds: Array<Record<string, unknown>> = [];
  const generated: Array<Record<string, unknown>> = [];
  const history: Array<Record<string, unknown>> = [];
  const files = new Map<string, { buffer: Buffer; filename: string; contentType: string }>();

  const matches = (doc: Record<string, unknown>, filter: Record<string, unknown>): boolean => {
    if (!filter) return true;
    if (Array.isArray(filter.$and)) {
      return (filter.$and as Array<Record<string, unknown>>).every((sub) => matches(doc, sub));
    }
    if (Array.isArray(filter.$or)) {
      return (filter.$or as Array<Record<string, unknown>>).some((sub) => matches(doc, sub));
    }
    for (const [k, v] of Object.entries(filter)) {
      const val = doc[k];
      if (v instanceof ObjectId && val instanceof ObjectId) {
        if (!v.equals(val)) return false;
      } else if (val !== v) {
        return false;
      }
    }
    return true;
  };

  const makeCollection = (arr: Array<Record<string, unknown>>) => ({
    findOne: async (filter: Record<string, unknown>) => arr.find((d) => matches(d, filter)) || null,
    insertOne: async (doc: Record<string, unknown>) => {
      const _id = new ObjectId();
      arr.push({ ...doc, _id });
      return { insertedId: _id };
    },
    updateOne: async (filter: Record<string, unknown>, update: { $set?: Record<string, unknown> }) => {
      const found = arr.find((d) => matches(d, filter));
      if (found && update.$set) Object.assign(found, update.$set);
      return { matchedCount: found ? 1 : 0 };
    },
    deleteOne: async (filter: Record<string, unknown>) => {
      const idx = arr.findIndex((d) => matches(d, filter));
      if (idx >= 0) arr.splice(idx, 1);
      return { deletedCount: idx >= 0 ? 1 : 0 };
    },
    countDocuments: async (filter: Record<string, unknown>) => arr.filter((d) => matches(d, filter)).length,
    find: (filter: Record<string, unknown>) => {
      const filtered = arr.filter((d) => matches(d, filter));
      return {
        sort: () => ({
          limit: (l: number) => ({
            toArray: async () => filtered.slice(0, l),
          }),
          skip: (n: number) => ({
            limit: (l: number) => ({
              toArray: async () => filtered.slice(n, n + l),
            }),
          }),
        }),
        project: () => ({
          toArray: async () => filtered,
        }),
        toArray: async () => filtered,
      };
    },
  });

  const store = {
    db: { command: async () => ({ ok: 1 }) },
    users: makeCollection(users),
    resumes: makeCollection(resumes),
    jobDescriptions: makeCollection(jds),
    generatedResumes: makeCollection(generated),
    generationHistory: makeCollection(history),
    uploadFile: async (
      _bucket: string,
      filename: string,
      buffer: Buffer,
      contentType: string,
    ) => {
      const storageKey = new ObjectId().toHexString();
      files.set(storageKey, { buffer, filename, contentType });
      return {
        storageProvider: 'gridfs' as const,
        storageKey,
        checksumSha256: 'a'.repeat(64),
      };
    },
    downloadFile: async (_bucket: string, storageKey: string) => files.get(storageKey) || null,
    deleteFile: async (_bucket: string, storageKey: string) => {
      files.delete(storageKey);
    },
  };

  return { store: store as unknown as MongoStore, generated, history };
}

describe('backend utilities', () => {
  it('hashes and verifies passwords with scrypt', () => {
    const hash = hashPassword('SuperSecret123!');
    expect(verifyPassword('SuperSecret123!', hash)).toBe(true);
    expect(verifyPassword('wrong-password', hash)).toBe(false);
  });

  it('generates contract-compliant prefixed IDs', () => {
    expect(generatePublicId('res')).toMatch(/^res_[a-z0-9]{16,}$/);
    expect(generatePublicId('gr')).toMatch(/^gr_[a-z0-9]{16,}$/);
  });

  it('normalizes null lists, string date_range, dict additional_sections, and missing name', () => {
    const normalized = normalizeResumeForRenderer(
      {
        contact: { name: null, links: null },
        skills: null,
        experience: [
          {
            title: 'Engineer',
            company: 'Acme',
            date_range: '2021-01 – Present',
            bullets: null,
            current: null,
          },
        ],
        education: [{ institution: 'State Univ', bullets: null, current: null }],
        projects: [{ name: 'App', technologies: 'React, Node.js', bullets: '- Shipped' }],
        certifications: ['AWS SAA'],
        languages: ['English'],
        awards: null,
        volunteer: null,
        publications: null,
        additional_sections: { Hobbies: ['Chess'] },
      },
      'Fallback Name',
    ) as Record<string, unknown>;

    const contact = normalized.contact as Record<string, unknown>;
    const exp = normalized.experience as Array<Record<string, unknown>>;
    const edu = normalized.education as Array<Record<string, unknown>>;
    const proj = normalized.projects as Array<Record<string, unknown>>;
    const addSec = normalized.additional_sections as Array<Record<string, unknown>>;

    expect(contact.name).toBe('Fallback Name');
    expect(contact.links).toEqual([]);
    expect(exp[0].bullets).toEqual([]);
    expect(exp[0].current).toBe(true);
    expect(exp[0].start).toBe('2021-01');
    expect(edu[0].bullets).toEqual([]);
    expect(proj[0].technologies).toEqual(['React', 'Node.js']);
    expect(proj[0].bullets).toEqual(['Shipped']);
    expect(addSec[0]).toEqual({ title: 'Hobbies', items: ['Chess'], description: null });
  });
});

describe('backend HTTP API', () => {
  it('reports health status', async () => {
    const { store } = makeFakeStore();
    const app = createApp(makeTestConfig(), store);
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.mongodb).toBe('connected');
  });

  it('registers, logs in, and resolves /api/auth/me', async () => {
    const { store } = makeFakeStore();
    const app = createApp(makeTestConfig(), store);

    const reg = await request(app).post('/api/auth/register').send({
      name: 'Archit Nevagi',
      email: 'archit@example.com',
      password: 'password123',
    });
    expect(reg.status).toBe(201);
    expect(reg.body.success).toBe(true);
    expect(reg.body.accessToken).toBeTruthy();

    const me = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${reg.body.accessToken}`);
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe('archit@example.com');
  });

  it('rejects unauthenticated requests with standard error envelope', async () => {
    const { store } = makeFakeStore();
    const app = createApp(makeTestConfig(), store);
    const res = await request(app).get('/api/resume/history');
    expect(res.status).toBe(401);
    expect(res.body).toEqual({
      success: false,
      error: {
        code: 'UNAUTHORIZED',
        message: 'Authentication required.',
        details: [],
      },
    });
  });

  it('runs generation pipeline end-to-end with mocked services and stores PDF/HTML', async () => {
    const { store } = makeFakeStore();
    const app = createApp(makeTestConfig({ aiMockMode: true }), store);

    const demo = await request(app).post('/api/auth/demo');
    const token = demo.body.accessToken as string;

    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/parse')) {
        return new Response(
          JSON.stringify({
            success: true,
            fileName: 'resume.txt',
            fileType: 'txt',
            text: 'Archit Nevagi\nBackend Engineer with Python, Node.js, MongoDB, Docker.',
            data: {
              contact: { name: 'Archit Nevagi', email: 'archit@example.com' },
              skills: ['Python', 'Node.js', 'MongoDB'],
              experience: [{ company: 'Acme', title: 'Engineer', description: 'Built APIs' }],
              education: [],
              projects: [],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/parse/job-description')) {
        return new Response(
          JSON.stringify({
            success: true,
            fileName: 'job_description.txt',
            fileType: 'txt',
            text: 'Hiring Senior Backend Engineer with Python, Node.js, MongoDB, Docker.',
            data: { jobTitle: 'Senior Backend Engineer', company: 'Acme', requiredSkills: ['Python', 'Node.js'] },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/generate/html') || url.endsWith('/generate/cover-letter/html')) {
        return new Response('<!DOCTYPE html><html><body><h1>Archit Nevagi</h1></body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        });
      }
      if (url.endsWith('/generate/pdf') || url.endsWith('/generate/cover-letter/pdf')) {
        return new Response(Buffer.from('%PDF-1.4 test-pdf'), {
          status: 200,
          headers: { 'Content-Type': 'application/pdf', 'X-PDF-Page-Count': '1' },
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    try {
      const gen = await request(app)
        .post('/api/resume/generate')
        .set('Authorization', `Bearer ${token}`)
        .field('companyName', 'Acme')
        .field('jobTitle', 'Senior Backend Engineer')
        .field('template', 'classic')
        .field('jobDescriptionText', 'Hiring Senior Backend Engineer with Python, Node.js, MongoDB, Docker.')
        .attach('resumeFile', Buffer.from('Archit Nevagi Resume'), 'resume.txt');

      expect(gen.status).toBe(200);
      expect(gen.body.success).toBe(true);
      expect(gen.body.generatedResumeId).toMatch(/^gr_/);
      expect(gen.body.atsScore).toBeGreaterThanOrEqual(0);

      const dlPdf = await request(app)
        .get(`/api/resume/download/${gen.body.generatedResumeId}`)
        .set('Authorization', `Bearer ${token}`);
      expect(dlPdf.status).toBe(200);
      expect(dlPdf.headers['content-type']).toContain('application/pdf');

      const dlHtml = await request(app)
        .get(`/api/resume/download/${gen.body.generatedResumeId}?format=html`)
        .set('Authorization', `Bearer ${token}`);
      expect(dlHtml.status).toBe(200);
      expect(dlHtml.text).toContain('Archit Nevagi');

      const detail = await request(app)
        .get(`/api/generated-resume/${gen.body.generatedResumeId}`)
        .set('Authorization', `Bearer ${token}`);
      expect(detail.status).toBe(200);
      expect(detail.body.generatedResume.improvementPlan.highLevelKeywordsBySection).toHaveLength(4);
      expect(detail.body.generatedResume.improvementPlan.suggestions.length).toBeGreaterThan(0);

      const improved = await request(app)
        .post(`/api/generated-resume/${gen.body.generatedResumeId}/improve`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          selectedDirectives: ['Strengthen summary and experience bullets with high-level keywords.'],
          keywordsBySection: {
            summary: ['Distributed Systems'],
            skills: ['Kubernetes', 'CI/CD'],
            experience: ['Architected'],
            projects: ['Microservices'],
          },
          template: 'modern',
        });

      expect(improved.status).toBe(200);
      expect(improved.body.generatedResume.id).toMatch(/^gr_/);
      expect(improved.body.generatedResume.parentGeneratedResumeId).toBe(gen.body.generatedResumeId);
      expect(improved.body.generatedResume.template).toBe('modern');
      expect(improved.body.generatedResume.appliedKeywords).toContain('Kubernetes');

      const improvedPdf = await request(app)
        .get(`/api/resume/download/${improved.body.generatedResume.id}`)
        .set('Authorization', `Bearer ${token}`);
      expect(improvedPdf.status).toBe(200);
      expect(improvedPdf.headers['content-type']).toContain('application/pdf');

      const rerendered = await request(app)
        .post(`/api/generated-resume/${improved.body.generatedResume.id}/rerender`)
        .set('Authorization', `Bearer ${token}`)
        .send({ template: 'technical', density: 'compact' });
      expect(rerendered.status).toBe(200);
      expect(rerendered.body.generatedResume.template).toBe('technical');
      expect(rerendered.body.generatedResume.density).toBe('compact');
      expect(rerendered.body.generatedResume.scoreBreakdown.keywordScore).toBeGreaterThanOrEqual(0);

      const coverLetter = await request(app)
        .post(`/api/generated-resume/${improved.body.generatedResume.id}/cover-letter`)
        .set('Authorization', `Bearer ${token}`)
        .send({ recipientName: 'Engineering Lead', tone: 'formal' });
      expect(coverLetter.status).toBe(200);
      expect(coverLetter.body.coverLetter.paragraphs.length).toBeGreaterThan(0);
      expect(coverLetter.body.coverLetter.pdfBase64).toBeTruthy();

      const analytics = await request(app)
        .get('/api/analytics/summary')
        .set('Authorization', `Bearer ${token}`);
      expect(analytics.status).toBe(200);
      expect(analytics.body.analytics.generatedResumes).toBeGreaterThanOrEqual(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('formats downstream 422 Pydantic errors into clear human-readable messages', async () => {
    const { store } = makeFakeStore();
    const app = createApp(makeTestConfig({ aiMockMode: true }), store);
    const demo = await request(app).post('/api/auth/demo');
    const token = demo.body.accessToken as string;

    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/parse')) {
        return new Response(
          JSON.stringify({
            success: true,
            fileName: 'resume.txt',
            fileType: 'txt',
            text: 'Alex Doe Backend Engineer Python Node.js',
            data: { contact: { name: 'Alex Doe' }, skills: ['Python'], experience: [], education: [], projects: [] },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/parse/job-description')) {
        return new Response(
          JSON.stringify({
            success: true,
            fileName: 'jd.txt',
            fileType: 'txt',
            text: 'Backend Engineer Python Node.js MongoDB',
            data: { jobTitle: 'Backend Engineer', company: 'Acme' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/generate/html') || url.endsWith('/generate/pdf')) {
        return new Response(
          JSON.stringify({
            detail: [
              {
                type: 'list_type',
                loc: ['body', 'resume', 'education', 0, 'bullets'],
                msg: 'Input should be a valid list',
                input: null,
              },
            ],
          }),
          { status: 422, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    try {
      const gen = await request(app)
        .post('/api/resume/generate')
        .set('Authorization', `Bearer ${token}`)
        .field('companyName', 'Acme')
        .field('jobTitle', 'Backend Engineer')
        .field('template', 'classic')
        .field('jobDescriptionText', 'Hiring Backend Engineer with Python, Node.js, and MongoDB.')
        .attach('resumeFile', Buffer.from('Alex Doe'), 'resume.txt');

      expect(gen.status).toBe(422);
      expect(gen.body.error.code).toBe('RENDER_VALIDATION_FAILED');
      expect(gen.body.error.message).toContain('body.resume.education.0.bullets');
      expect(gen.body.error.message).toContain('Input should be a valid list');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
