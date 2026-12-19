import { describe, expect, it } from 'vitest';
import { handleRequest } from '../src/index';
import {
  authedRequest,
  makeEnv,
  validKeywordsBody,
  validOptimizeBody,
  validVerifyBody,
} from './helpers';

type ErrorBody = { success: boolean; error: { code: string; message: string; details: Array<{ field: string }> } };

async function expect422(request: Request, fields: string[]): Promise<void> {
  const res = await handleRequest(request, makeEnv());
  expect(res.status).toBe(422);
  const body = (await res.json()) as ErrorBody;
  expect(body.success).toBe(false);
  expect(body.error.code).toBe('INVALID_REQUEST');
  const detailFields = body.error.details.map((d) => d.field);
  for (const f of fields) expect(detailFields).toContain(f);
}

describe('request body parsing (all endpoints)', () => {
  it('400 for malformed JSON', async () => {
    const res = await handleRequest(authedRequest('/ai/keywords', '{ not json'), makeEnv());
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('INVALID_REQUEST');
  });

  it('400 for an empty body', async () => {
    const res = await handleRequest(authedRequest('/ai/keywords', ''), makeEnv());
    expect(res.status).toBe(400);
  });

  it('400 for a non-object body (array)', async () => {
    const res = await handleRequest(authedRequest('/ai/keywords', [1, 2, 3]), makeEnv());
    expect(res.status).toBe(422);
    const body = (await res.json()) as ErrorBody;
    expect(body.error.details[0]?.field).toBe('body');
  });

  it('413 when the body exceeds MAX_REQUEST_BYTES', async () => {
    const env = makeEnv({ MAX_REQUEST_BYTES: '100' });
    const big = { jobDescription: { text: 'x'.repeat(500), data: {} } };
    const res = await handleRequest(authedRequest('/ai/keywords', big), env);
    expect(res.status).toBe(413);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('INPUT_TOO_LARGE');
  });
});

describe('POST /ai/keywords request validation', () => {
  it('accepts a fully valid body (reaches the model)', async () => {
    let called = false;
    const env = makeEnv({ AI: { run: async () => { called = true; return { response: '{"jobTitle":"x"}' }; } } });
    const res = await handleRequest(authedRequest('/ai/keywords', validKeywordsBody), env);
    expect(res.status).toBe(200);
    expect(called).toBe(true);
  });

  it('rejects a missing jobDescription', async () => {
    await expect422(authedRequest('/ai/keywords', {}), ['jobDescription']);
  });

  it('rejects a jobDescription without text', async () => {
    await expect422(authedRequest('/ai/keywords', { jobDescription: { data: {} } }), ['jobDescription.text']);
  });

  it('rejects an empty jobDescription.text', async () => {
    await expect422(authedRequest('/ai/keywords', { jobDescription: { text: '   ', data: {} } }), ['jobDescription.text']);
  });

  it('rejects a jobDescription without data', async () => {
    await expect422(authedRequest('/ai/keywords', { jobDescription: { text: 'some JD' } }), ['jobDescription.data']);
  });
});

describe('POST /ai/optimize request validation', () => {
  it('accepts a fully valid body (reaches the model)', async () => {
    let called = false;
    const env = makeEnv({ AI: { run: async () => { called = true; return { response: '{"resume":{"contact":{"name":"n"}},"atsAnalysis":{}}' }; } } });
    const res = await handleRequest(authedRequest('/ai/optimize', validOptimizeBody), env);
    expect(res.status).toBe(200);
    expect(called).toBe(true);
  });

  it('rejects a missing resume', async () => {
    const body = { ...validOptimizeBody };
    delete (body as { resume?: unknown }).resume;
    await expect422(authedRequest('/ai/optimize', body), ['resume']);
  });

  it('rejects resume without text', async () => {
    const body = { ...validOptimizeBody, resume: { data: {} } };
    await expect422(authedRequest('/ai/optimize', body), ['resume.text']);
  });

  it('rejects a missing jobDescription', async () => {
    const body = { ...validOptimizeBody };
    delete (body as { jobDescription?: unknown }).jobDescription;
    await expect422(authedRequest('/ai/optimize', body), ['jobDescription']);
  });

  it('rejects jobDescription without text', async () => {
    const body = { ...validOptimizeBody, jobDescription: { data: {} } };
    await expect422(authedRequest('/ai/optimize', body), ['jobDescription.text']);
  });

  it('rejects a missing atsKeywords', async () => {
    const body = { ...validOptimizeBody };
    delete (body as { atsKeywords?: unknown }).atsKeywords;
    await expect422(authedRequest('/ai/optimize', body), ['atsKeywords']);
  });
});

describe('POST /ai/verify request validation', () => {
  it('accepts a fully valid body (reaches the model)', async () => {
    let called = false;
    const env = makeEnv({ AI: { run: async () => { called = true; return { response: '{"passed":true}' }; } } });
    const res = await handleRequest(authedRequest('/ai/verify', validVerifyBody), env);
    expect(res.status).toBe(200);
    expect(called).toBe(true);
  });

  it('rejects a missing originalResume', async () => {
    const body = { ...validVerifyBody };
    delete (body as { originalResume?: unknown }).originalResume;
    await expect422(authedRequest('/ai/verify', body), ['originalResume']);
  });

  it('rejects originalResume without text', async () => {
    const body = { ...validVerifyBody, originalResume: { data: {} } };
    await expect422(authedRequest('/ai/verify', body), ['originalResume.text']);
  });

  it('rejects a missing optimizedResume', async () => {
    const body = { ...validVerifyBody };
    delete (body as { optimizedResume?: unknown }).optimizedResume;
    await expect422(authedRequest('/ai/verify', body), ['optimizedResume']);
  });

  it('rejects a missing jobDescription', async () => {
    const body = { ...validVerifyBody };
    delete (body as { jobDescription?: unknown }).jobDescription;
    await expect422(authedRequest('/ai/verify', body), ['jobDescription']);
  });

  it('rejects a missing atsKeywords', async () => {
    const body = { ...validVerifyBody };
    delete (body as { atsKeywords?: unknown }).atsKeywords;
    await expect422(authedRequest('/ai/verify', body), ['atsKeywords']);
  });
});
