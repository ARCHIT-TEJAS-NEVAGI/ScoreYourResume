import { describe, expect, it } from 'vitest';
import { handleRequest } from '../src/index';
import { makeEnv, makeRequest, validKeywordsBody } from './helpers';

const endpoint = '/ai/keywords';

describe('authentication', () => {
  it('401 when the API key header is missing', async () => {
    const res = await handleRequest(makeRequest(endpoint, { body: validKeywordsBody }), makeEnv());
    expect(res.status).toBe(401);
    const body = (await res.json()) as { success: boolean; error: { code: string; message: string; details: unknown[] } };
    expect(body.success).toBe(false);
    expect(body.error.code).toBe('UNAUTHORIZED');
    expect(Array.isArray(body.error.details)).toBe(true);
  });

  it('401 when the API key is invalid', async () => {
    const res = await handleRequest(
      makeRequest(endpoint, { headers: { 'X-API-Key': 'wrong-key' }, body: validKeywordsBody }),
      makeEnv(),
    );
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('UNAUTHORIZED');
  });

  it('500 when AI_API_KEY is not configured (misconfiguration)', async () => {
    const env = makeEnv({ AI_API_KEY: '' });
    const res = await handleRequest(
      makeRequest(endpoint, { headers: { 'X-API-Key': 'anything' }, body: validKeywordsBody }),
      env,
    );
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('INTERNAL_ERROR');
  });

  it('does not run the model when auth fails (AI.run is not called)', async () => {
    let called = false;
    const env = makeEnv({ AI: { run: async () => { called = true; return { response: '{}' }; } } });
    await handleRequest(makeRequest(endpoint, { body: validKeywordsBody }), env);
    expect(called).toBe(false);
  });

  it('401 responses never leak the configured key', async () => {
    const res = await handleRequest(
      makeRequest(endpoint, { headers: { 'X-API-Key': 'wrong-key' }, body: validKeywordsBody }),
      makeEnv({ AI_API_KEY: 'super-secret-value' }),
    );
    const text = await res.text();
    expect(text).not.toContain('super-secret-value');
  });
});
