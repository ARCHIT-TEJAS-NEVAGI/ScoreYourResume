// Centralized runtime configuration. Every tunable reads from the environment
// with a safe default, so values can be changed via wrangler vars/secrets or
// .dev.vars without touching code.

import type { Env } from './types';

export const DEFAULT_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
export const DEFAULT_TEMPERATURE = 0.1;
export const DEFAULT_MAX_TOKENS = 4096;
export const DEFAULT_MAX_REQUEST_BYTES = 1_048_576; // 1 MiB

export interface AppConfig {
  /** Workers AI model id used by every endpoint. */
  model: string;
  /** Low temperature for deterministic, structured JSON output. */
  temperature: number;
  /** Maximum tokens the model may generate per call. */
  maxTokens: number;
  /** Maximum accepted request body size in bytes. */
  maxRequestBytes: number;
  /** Browser origins allowed for CORS. Empty = CORS disabled. */
  corsOrigins: string[];
}

export function getConfig(env: Env): AppConfig {
  return {
    model: env.AI_MODEL && env.AI_MODEL.trim() !== '' ? env.AI_MODEL.trim() : DEFAULT_MODEL,
    temperature: parseNumber(env.AI_TEMPERATURE, DEFAULT_TEMPERATURE),
    maxTokens: parseIntSafe(env.AI_MAX_TOKENS, DEFAULT_MAX_TOKENS),
    maxRequestBytes: parseIntSafe(env.MAX_REQUEST_BYTES, DEFAULT_MAX_REQUEST_BYTES),
    corsOrigins: (env.CORS_ORIGINS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  };
}

function parseNumber(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function parseIntSafe(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}
