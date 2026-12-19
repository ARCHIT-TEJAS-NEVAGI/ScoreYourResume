// Thin client over the Cloudflare Workers AI binding (env.AI.run).
// All three operations share the configured model + deterministic settings.

import { getConfig } from '../config';
import { errors } from '../errors';
import type { AiOutput, Env } from '../types';

/**
 * Run a single deterministic text-generation call and return the raw text.
 * @throws {ApiError} 500 when the AI call itself fails; 502 when the binding
 *   returns an unrecognizable response shape.
 */
export async function runTextGeneration(
  env: Env,
  system: string,
  user: string,
  maxTokensOverride?: number,
): Promise<string> {
  const config = getConfig(env);

  if (!env.AI) {
    throw errors.aiFailed('Workers AI binding is not configured (env.AI is missing).');
  }

  const maxTokens =
    typeof maxTokensOverride === 'number' && maxTokensOverride > 0
      ? Math.min(config.maxTokens, maxTokensOverride)
      : config.maxTokens;

  let raw: AiOutput;
  try {
    raw = await env.AI.run(config.model, {
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      temperature: config.temperature,
      max_tokens: maxTokens,
      stream: false,
    });
  } catch (err) {
    console.error('[cloudflare-ai] Workers AI run failed:', err);
    const detail = err instanceof Error ? err.message : '';
    if (detail.includes('4006') || detail.toLowerCase().includes('neurons')) {
      throw errors.aiFailed('Daily AI inference quota reached. Try again after 00:00 UTC or switch to a smaller model.');
    }
    throw errors.aiFailed();
  }

  return readModelText(raw);
}

export function readModelText(output: AiOutput): string {
  if (typeof output === 'string') return output;
  if (output && typeof output === 'object') {
    if (typeof output.response === 'string') return output.response;
    if (typeof output.result === 'string') return output.result;
    if (typeof output.output === 'string') return output.output;
    if (typeof output.text === 'string') return output.text;
  }
  throw errors.invalidAiResponse('The AI model returned an unrecognizable response shape.');
}
