// Robust extraction of a JSON value from a Workers AI model response.
//
// Workers AI models occasionally wrap JSON in ```json fences or prefix/suffix it
// with prose. We strip fences and search for the first balanced JSON block, but
// we NEVER try to repair malformed JSON — if nothing parses, we throw a 502 so
// the API never silently returns bad AI output.

import { errors } from '../errors';

export function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isJsonArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

/**
 * Extract a JSON value (object or array) from a model response string.
 * @throws {ApiError} status 502 (INVALID_AI_RESPONSE) when no valid JSON is found.
 */
export function extractJson(text: string): unknown {
  if (typeof text !== 'string') {
    throw errors.invalidAiResponse('The AI response was not a string.');
  }
  const trimmed = text.trim();
  if (trimmed === '') {
    throw errors.invalidAiResponse('The AI response was empty.');
  }

  // 1. Fast path: the whole response is valid JSON.
  try {
    return JSON.parse(trimmed);
  } catch {
    /* fall through */
  }

  // 2. Strip markdown fences and retry.
  const unfenced = stripMarkdownFences(trimmed);
  if (unfenced !== trimmed) {
    try {
      return JSON.parse(unfenced);
    } catch {
      /* fall through */
    }
  }

  // 3. Search for the first balanced JSON object or array embedded in prose.
  for (const openChar of ['{', '['] as const) {
    let idx = trimmed.indexOf(openChar);
    while (idx !== -1) {
      const end = findBalancedEnd(trimmed, idx, openChar);
      if (end !== -1) {
        const candidate = trimmed.slice(idx, end + 1);
        try {
          const value = JSON.parse(candidate);
          if (value !== null) return value;
        } catch {
          /* keep searching */
        }
      }
      idx = trimmed.indexOf(openChar, idx + 1);
    }
  }

  throw errors.invalidAiResponse('No valid JSON object or array found in the AI response.');
}

/** Strip a leading/trailing ```lang fence. Returns the input unchanged if none. */
export function stripMarkdownFences(text: string): string {
  let t = text.trim();

  // ```json ... ```  (or any fence language)
  const block = /^```[a-zA-Z0-9_-]*\s*\r?\n([\s\S]*?)\r?\n```\s*$/.exec(t);
  if (block) return block[1]?.trim() ?? '';

  // Bare ``` ... ``` without a language tag
  if (/^```/.test(t) && /```$/.test(t)) {
    const firstNewline = t.indexOf('\n');
    const lastFence = t.lastIndexOf('```');
    if (firstNewline !== -1 && lastFence > firstNewline) {
      t = t.slice(firstNewline + 1, lastFence).trim();
    }
  }
  return t;
}

/**
 * Find the index of the character that closes the JSON block starting at `open`,
 * respecting string literals and escapes. Returns -1 if unbalanced.
 */
function findBalancedEnd(text: string, open: number, openChar: '{' | '['): number {
  const closeChar = openChar === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') {
      inString = true;
      continue;
    }
    if (c === openChar) depth++;
    else if (c === closeChar) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}
