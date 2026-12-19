// Cloudflare Workers AI execution layer for the AI ATS Resume Builder.
//
// Exposes HTTP endpoints for n8n:
//   GET  /health          — public liveness
//   POST /ai/keywords     — ATS keyword analyzer
//   POST /ai/optimize     — ATS resume optimizer
//   POST /ai/verify       — resume verification
//
// All three AI endpoints require `X-API-Key: <AI_API_KEY>`.
// The Worker performs AI inference only — it never parses files, renders,
// stores, or talks to MongoDB (those are other components).

import { keywordAnalyzer, optimizer, verifier } from './ai';
import { getConfig, type AppConfig } from './config';
import { ApiError, errorEnvelope, json } from './errors';
import type { Env } from './types';
import { requireAuth } from './utils/auth';
import { corsHeaders, preflightResponse } from './utils/cors';
import { readJsonBody, RequestTooLargeError } from './utils/request';
import { validateKeywords, validateOptimize, validateVerify, type Validator } from './validation/schemas';

const SERVICE_VERSION = '1.0.0';
const SERVICE_NAME = 'cloudflare-ai';

type Handler = (env: Env, body: unknown) => Promise<unknown>;

export default {
  fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    return handleRequest(request, env);
  },
};

export async function handleRequest(request: Request, env: Env): Promise<Response> {
  const config = getConfig(env);
  const url = new URL(request.url);
  const method = request.method.toUpperCase();
  const cors = corsHeaders(request, config.corsOrigins);

  // CORS preflight
  if (method === 'OPTIONS') {
    const preflight = preflightResponse(request, config.corsOrigins);
    return preflight ?? new Response(null, { status: 204, headers: cors });
  }

  // Public health check
  if (url.pathname === '/health' && method === 'GET') {
    return json(200, { status: 'ok', service: SERVICE_NAME, version: SERVICE_VERSION }, cors);
  }

  // Protected AI endpoints
  if (url.pathname === '/ai/keywords' && method === 'POST') {
    return runProtected(request, env, config, cors, validateKeywords, keywordAnalyzer);
  }
  if (url.pathname === '/ai/optimize' && method === 'POST') {
    return runProtected(request, env, config, cors, validateOptimize, optimizer);
  }
  if (url.pathname === '/ai/verify' && method === 'POST') {
    return runProtected(request, env, config, cors, validateVerify, verifier);
  }

  return json(404, errorEnvelope('NOT_FOUND', 'Route not found.'), cors);
}

/**
 * Shared flow for protected endpoints:
 * auth → size limit → JSON parse → request validation → model call → respond.
 */
async function runProtected(
  request: Request,
  env: Env,
  config: AppConfig,
  cors: Record<string, string>,
  validate: Validator,
  handler: Handler,
): Promise<Response> {
  // 1. Authentication
  const authError = requireAuth(request, env);
  if (authError) return json(authError.status, authError.toEnvelope(), cors);

  // 2. Size limit + JSON parse
  let body: unknown;
  try {
    body = await readJsonBody(request, config.maxRequestBytes);
  } catch (err) {
    if (err instanceof RequestTooLargeError) {
      return json(413, errorEnvelope('INPUT_TOO_LARGE', 'Request payload exceeds the maximum allowed size.'), cors);
    }
    if (err instanceof ApiError) return json(err.status, err.toEnvelope(), cors);
    throw err;
  }

  // 3. Request validation (never call the model on obviously invalid input)
  const fieldErrors = validate(body);
  if (fieldErrors.length > 0) {
    return json(422, errorEnvelope('INVALID_REQUEST', 'Invalid request body.', fieldErrors), cors);
  }

  // 4. Model execution
  try {
    const result = await handler(env, body);
    return json(200, result, cors);
  } catch (err) {
    if (err instanceof ApiError) return json(err.status, err.toEnvelope(), cors);
    console.error('[cloudflare-ai] Unhandled error:', err);
    return json(500, errorEnvelope('INTERNAL_ERROR', 'An unexpected error occurred.'), cors);
  }
}
