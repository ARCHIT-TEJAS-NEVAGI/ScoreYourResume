// Reads and size-limits a JSON request body.

import { errors } from '../errors';

export class RequestTooLargeError extends Error {
  constructor() {
    super('Request payload too large.');
    this.name = 'RequestTooLargeError';
  }
}

/**
 * Read and parse a JSON request body, enforcing `maxBytes`.
 * @throws {RequestTooLargeError} when the body exceeds `maxBytes`.
 * @throws {ApiError} 400 when the body is empty or not valid JSON.
 */
export async function readJsonBody(request: Request, maxBytes: number): Promise<unknown> {
  const contentLength = request.headers.get('Content-Length');
  if (contentLength !== null && Number(contentLength) > maxBytes) {
    throw new RequestTooLargeError();
  }

  const text = await request.text();
  const byteLength = new TextEncoder().encode(text).length;
  if (byteLength > maxBytes) {
    throw new RequestTooLargeError();
  }

  if (text.trim() === '') {
    throw errors.invalidRequest('Request body must be a JSON object.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw errors.invalidRequest('Request body is not valid JSON.');
  }
  return parsed;
}
