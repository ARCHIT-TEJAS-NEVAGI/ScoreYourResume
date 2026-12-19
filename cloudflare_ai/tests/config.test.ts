import { describe, expect, it } from 'vitest';
import { DEFAULT_MODEL, getConfig } from '../src/config';
import { makeEnv } from './helpers';

describe('getConfig', () => {
  it('uses the default model when AI_MODEL is unset', () => {
    const cfg = getConfig(makeEnv({ AI_MODEL: '' }));
    expect(cfg.model).toBe(DEFAULT_MODEL);
  });

  it('uses the configured model when AI_MODEL is set', () => {
    const cfg = getConfig(makeEnv({ AI_MODEL: '@cf/meta/custom-model' }));
    expect(cfg.model).toBe('@cf/meta/custom-model');
  });

  it('parses numeric settings with safe fallbacks', () => {
    const cfg = getConfig(makeEnv({ AI_TEMPERATURE: '0.3', AI_MAX_TOKENS: '2048', MAX_REQUEST_BYTES: '512' }));
    expect(cfg.temperature).toBe(0.3);
    expect(cfg.maxTokens).toBe(2048);
    expect(cfg.maxRequestBytes).toBe(512);
  });

  it('falls back on malformed numeric settings', () => {
    const cfg = getConfig(makeEnv({ AI_TEMPERATURE: 'hot', AI_MAX_TOKENS: '-5', MAX_REQUEST_BYTES: 'nope' }));
    expect(cfg.temperature).toBe(0.1);
    expect(cfg.maxTokens).toBe(4096);
    expect(cfg.maxRequestBytes).toBe(1048576);
  });

  it('parses CORS_ORIGINS into a trimmed allowlist', () => {
    const cfg = getConfig(makeEnv({ CORS_ORIGINS: ' https://a.example , https://b.example ' }));
    expect(cfg.corsOrigins).toEqual(['https://a.example', 'https://b.example']);
  });

  it('defaults to no CORS origins', () => {
    const cfg = getConfig(makeEnv({ CORS_ORIGINS: '' }));
    expect(cfg.corsOrigins).toEqual([]);
  });
});
