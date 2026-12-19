// POST /ai/optimize — ATS Resume Optimizer.
// Executes prompts/ats/ats_optimizer.md. Receives resume, job description, and
// the keyword-analyzer output. Output conforms to the optimized-resume schema
// (API CONTRACTS/api-contract/schemas/optimized-resume.schema.json).

import { buildOptimizerPrompt, buildSystemPrompt } from '../prompts/loader';
import type { Env, OptimizerRequest } from '../types';
import { extractJson } from '../utils/json';
import { assertOptimizerShape } from '../validation/schemas';
import { runTextGeneration } from './client';

export async function optimizer(env: Env, body: unknown): Promise<unknown> {
  const input = body as OptimizerRequest;
  const raw = await runTextGeneration(env, buildSystemPrompt(), buildOptimizerPrompt(input), 2200);
  const parsed = extractJson(raw);
  assertOptimizerShape(parsed);
  return parsed;
}
