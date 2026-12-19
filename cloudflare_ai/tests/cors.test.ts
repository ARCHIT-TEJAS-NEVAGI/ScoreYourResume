import { describe, expect, it } from 'vitest';
import { handleRequest } from '../src/index';
import { makeEnv, makeRequest, validKeywordsBody } from './helpers';

describe('CORS behavior', () => {
  it('does not send CORS headers when CORS_ORIGINS is empty (n8n default)', async () => {
    const res = await handleRequest(
      makeRequest('/health', { method: 'GET', headers: { Origin: 'https://evil.example' } }),
      makeEnv({ CORS_ORIGINS: '' }),
    );
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('does not send CORS headers for a disallowed origin', async () => {
    const res = await handleRequest(
      makeRequest('/health', { method: 'GET', headers: { Origin: 'https://evil.example' } }),
      makeEnv({ CORS_ORIGINS: 'https://app.atsresumegen.com' }),
    );
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('sends CORS headers for an allowed origin', async () => {
    const res = await handleRequest(
      makeRequest('/health', { method: 'GET', headers: { Origin: 'https://app.atsresumegen.com' } }),
      makeEnv({ CORS_ORIGINS: 'https://app.atsresumegen.com' }),
    );
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://app.atsresumegen.com');
    expect(res.headers.get('Access-Control-Allow-Methods')).toContain('POST');
  });

  it('handles a comma-separated allowlist', async () => {
    const res = await handleRequest(
      makeRequest('/health', { method: 'GET', headers: { Origin: 'https://second.example' } }),
      makeEnv({ CORS_ORIGINS: 'https://first.example, https://second.example' }),
    );
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://second.example');
  });

  it('honors an explicit wildcard in CORS_ORIGINS', async () => {
    const res = await handleRequest(
      makeRequest('/health', { method: 'GET', headers: { Origin: 'https://anything.example' } }),
      makeEnv({ CORS_ORIGINS: '*' }),
    );
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
  });

  it('answers OPTIONS preflight 204 for an allowed origin', async () => {
    const res = await handleRequest(
      makeRequest('/ai/keywords', { method: 'OPTIONS', headers: { Origin: 'https://app.atsresumegen.com', 'Access-Control-Request-Method': 'POST' } }),
      makeEnv({ CORS_ORIGINS: 'https://app.atsresumegen.com' }),
    );
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://app.atsresumegen.com');
    expect(res.headers.get('Access-Control-Allow-Headers')).toContain('X-API-Key');
  });

  it('rejects OPTIONS preflight (no CORS headers) when the origin is not allowed', async () => {
    const res = await handleRequest(
      makeRequest('/ai/keywords', { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } }),
      makeEnv({ CORS_ORIGINS: 'https://app.atsresumegen.com' }),
    );
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('applies CORS headers to errors too', async () => {
    const res = await handleRequest(
      makeRequest('/ai/keywords', { method: 'POST', headers: { Origin: 'https://app.atsresumegen.com' }, body: validKeywordsBody }),
      makeEnv({ CORS_ORIGINS: 'https://app.atsresumegen.com' }),
    );
    expect(res.status).toBe(401);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://app.atsresumegen.com');
  });
});
