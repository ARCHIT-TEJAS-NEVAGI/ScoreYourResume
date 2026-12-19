import { describe, expect, it } from 'vitest';
import { handleRequest } from '../src/index';
import { makeEnv, makeRequest } from './helpers';

describe('GET /health', () => {
  it('returns the public health payload without auth', async () => {
    const res = await handleRequest(makeRequest('/health', { method: 'GET' }), makeEnv());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok', service: 'cloudflare-ai', version: '1.0.0' });
  });

  it('rejects other methods on /health', async () => {
    const res = await handleRequest(makeRequest('/health', { method: 'POST', body: {} }), makeEnv());
    expect(res.status).toBe(404);
  });

  it('returns 404 for unknown routes', async () => {
    const res = await handleRequest(makeRequest('/nope', { method: 'GET' }), makeEnv());
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('NOT_FOUND');
  });
});
