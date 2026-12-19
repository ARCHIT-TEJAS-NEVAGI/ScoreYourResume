// API-key authentication for protected endpoints.
//
// n8n sends `X-API-Key: <AI_API_KEY>`. The key lives in the Worker secret
// AI_API_KEY — never in source code. Comparison is constant-time.
// /health stays public.

import { ApiError, errors } from '../errors';
import type { Env } from '../types';

/** Returns an ApiError when the request must be rejected, otherwise null. */
export function requireAuth(request: Request, env: Env): ApiError | null {
  const expected = env.AI_API_KEY;
  if (!expected || expected.trim() === '') {
    // Misconfiguration: endpoints cannot be protected safely.
    return errors.internal('Server authentication is not configured.');
  }
  const provided = request.headers.get('X-API-Key') ?? request.headers.get('x-api-key');
  if (!provided) return errors.unauthorized();
  if (!safeEqual(provided, expected)) return errors.unauthorized();
  return null;
}

function safeEqual(a: string, b: string): boolean {
  const aBytes = new TextEncoder().encode(a);
  const bBytes = new TextEncoder().encode(b);
  if (aBytes.length !== bBytes.length) return false;
  let diff = 0;
  for (let i = 0; i < aBytes.length; i++) {
    diff |= (aBytes[i] as number) ^ (bBytes[i] as number);
  }
  return diff === 0;
}
