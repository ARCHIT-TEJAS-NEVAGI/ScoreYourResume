import { describe, expect, it } from 'vitest';
import { handleRequest } from '../src/index';
import {
  authedRequest,
  makeEnv,
  makeRecordingAi,
  mockKeywordsResult,
  mockOptimizeResult,
  mockVerifyResult,
  validKeywordsBody,
  validOptimizeBody,
  validVerifyBody,
} from './helpers';

describe('POST /ai/keywords (mock AI)', () => {
  it('returns the parsed model JSON for a fenced response', async () => {
    const { ai, calls } = makeRecordingAi([{ response: `Here you go:\n\`\`\`json\n${JSON.stringify(mockKeywordsResult)}\n\`\`\`` }]);
    const res = await handleRequest(authedRequest('/ai/keywords', validKeywordsBody), makeEnv({ AI: ai }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(mockKeywordsResult);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.model).toBe('test-model');
    expect(calls[0]?.system).toContain('Universal AI Rules');
    expect(calls[0]?.system).toContain('Execution-Layer Enforcement');
    expect(calls[0]?.user).toContain('ATS Keyword Analyzer');
    // The full JD text must reach the model.
    expect(calls[0]?.user).toContain('Senior Full Stack Engineer. Python, React, MongoDB, Docker');
  });

  it('returns 502 when the model emits malformed JSON', async () => {
    const { ai } = makeRecordingAi([{ response: 'Sorry, I cannot do that.' }]);
    const res = await handleRequest(authedRequest('/ai/keywords', validKeywordsBody), makeEnv({ AI: ai }));
    expect(res.status).toBe(502);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('INVALID_AI_RESPONSE');
  });

  it('returns 502 when the parsed JSON misses the jobTitle field', async () => {
    const { ai } = makeRecordingAi([{ response: '{"requiredSkills":["Python"]}' }]);
    const res = await handleRequest(authedRequest('/ai/keywords', validKeywordsBody), makeEnv({ AI: ai }));
    expect(res.status).toBe(502);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('INVALID_AI_RESPONSE');
  });
});

describe('POST /ai/optimize (mock AI)', () => {
  it('returns the parsed model JSON for a clean response', async () => {
    const { ai, calls } = makeRecordingAi([{ response: JSON.stringify(mockOptimizeResult) }]);
    const res = await handleRequest(authedRequest('/ai/optimize', validOptimizeBody), makeEnv({ AI: ai }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(mockOptimizeResult);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.user).toContain('ATS Resume Optimizer');
    // All three inputs must reach the model.
    expect(calls[0]?.user).toContain('Acme Corp 2020-2023');
    expect(calls[0]?.user).toContain('MongoDB, Docker');
    expect(calls[0]?.user).toContain('atsKeywords');
  });

  it('returns 502 when resume is missing from the output', async () => {
    const { ai } = makeRecordingAi([{ response: '{"atsAnalysis":{"overallScore":10}}' }]);
    const res = await handleRequest(authedRequest('/ai/optimize', validOptimizeBody), makeEnv({ AI: ai }));
    expect(res.status).toBe(502);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('INVALID_AI_RESPONSE');
  });
});

describe('POST /ai/verify (mock AI)', () => {
  it('returns the parsed model JSON for a clean response', async () => {
    const { ai, calls } = makeRecordingAi([{ response: JSON.stringify(mockVerifyResult) }]);
    const res = await handleRequest(authedRequest('/ai/verify', validVerifyBody), makeEnv({ AI: ai }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(mockVerifyResult);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.user).toContain('Resume Verification Engine');
    expect(calls[0]?.user).toContain('originalResume');
    expect(calls[0]?.user).toContain('optimizedResume');
  });

  it('returns 502 when passed is not a boolean', async () => {
    const { ai } = makeRecordingAi([{ response: '{"passed":"yes"}' }]);
    const res = await handleRequest(authedRequest('/ai/verify', validVerifyBody), makeEnv({ AI: ai }));
    expect(res.status).toBe(502);
  });
});

describe('model failure behavior', () => {
  it('returns 500 when env.AI.run throws', async () => {
    const env = makeEnv({
      AI: { run: async () => { throw new Error('boom'); } },
    });
    const res = await handleRequest(authedRequest('/ai/keywords', validKeywordsBody), env);
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('AI_GENERATION_FAILED');
  });

  it('returns 500 when env.AI is missing entirely', async () => {
    const env = makeEnv({ AI: undefined });
    const res = await handleRequest(authedRequest('/ai/keywords', validKeywordsBody), env);
    expect(res.status).toBe(500);
  });

  it('returns 502 when the binding returns an unrecognizable shape', async () => {
    const env = makeEnv({ AI: { run: async () => ({ unexpected: 42 }) } });
    const res = await handleRequest(authedRequest('/ai/keywords', validKeywordsBody), env);
    expect(res.status).toBe(502);
  });

  it('does not leak internal details or prompt text in errors', async () => {
    const env = makeEnv({
      AI: { run: async () => { throw new Error('secret-internal-trace'); } },
    });
    const res = await handleRequest(authedRequest('/ai/keywords', validKeywordsBody), env);
    const text = await res.text();
    expect(text).not.toContain('secret-internal-trace');
    expect(text).not.toContain('ATS Keyword Analyzer');
  });
});
