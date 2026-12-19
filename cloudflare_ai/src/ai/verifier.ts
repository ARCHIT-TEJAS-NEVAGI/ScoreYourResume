// POST /ai/verify — Resume Verification.
// Executes prompts/verification/verifier.md. Compares original resume vs
// optimized resume, flags hallucinations / lost information / unsupported
// keywords, and returns a pass/fail report.

import { buildSystemPrompt, buildVerifierPrompt } from '../prompts/loader';
import type { Env, VerifierRequest } from '../types';
import { extractJson } from '../utils/json';
import { assertVerifierShape } from '../validation/schemas';
import { runTextGeneration } from './client';

export async function verifier(env: Env, body: unknown): Promise<unknown> {
  const input = body as VerifierRequest;
  const raw = await runTextGeneration(env, buildSystemPrompt(), buildVerifierPrompt(input), 900);
  const parsed = extractJson(raw);
  assertVerifierShape(parsed);
  return parsed;
}
