// Standard error envelope + HTTP helpers, matching the repo-wide API CONTRACTS
// error format: { success: false, error: { code, message, details } }.
// `details` is always an array (empty when none).

import type { JsonObject } from './types';

export interface ErrorDetail {
  field: string;
  message: string;
  code?: string;
  value?: unknown;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details: ErrorDetail[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
  }

  toEnvelope(): JsonObject {
    return {
      success: false,
      error: { code: this.code, message: this.message, details: this.details },
    };
  }
}

export function errorEnvelope(code: string, message: string, details: ErrorDetail[] = []): JsonObject {
  return { success: false, error: { code, message, details } };
}

export function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
  });
}

// Convenience constructors for the documented error statuses.
export const errors = {
  invalidRequest: (message: string, details: ErrorDetail[] = []) => new ApiError(400, 'INVALID_REQUEST', message, details),
  invalidBody: (details: ErrorDetail[] = []) => new ApiError(422, 'INVALID_REQUEST', 'Invalid request body.', details),
  unauthorized: (message = 'Authentication required.') => new ApiError(401, 'UNAUTHORIZED', message),
  tooLarge: (message = 'Request payload exceeds the maximum allowed size.') => new ApiError(413, 'INPUT_TOO_LARGE', message),
  aiFailed: (message = 'AI model execution failed.') => new ApiError(500, 'AI_GENERATION_FAILED', message),
  invalidAiResponse: (message = 'The AI response could not be parsed as valid JSON.') => new ApiError(502, 'INVALID_AI_RESPONSE', message),
  internal: (message = 'An unexpected error occurred.') => new ApiError(500, 'INTERNAL_ERROR', message),
  notFound: (message = 'Route not found.') => new ApiError(404, 'NOT_FOUND', message),
} as const;
