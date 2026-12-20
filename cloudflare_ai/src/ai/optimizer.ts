// POST /ai/optimize — ATS Resume Optimizer.
// Executes prompts/ats/ats_optimizer.md. Receives resume, job description, and
// the keyword-analyzer output. Output conforms to the optimized-resume schema
// (API CONTRACTS/api-contract/schemas/optimized-resume.schema.json).

import { buildOptimizerPrompt, buildSystemPrompt } from '../prompts/loader';
import type { Env, OptimizerRequest } from '../types';
import { extractJson, isJsonObject } from '../utils/json';
import { assertOptimizerShape } from '../validation/schemas';
import { runTextGeneration } from './client';

function normalizeOptimizerOutput(parsed: unknown): unknown {
  if (!isJsonObject(parsed)) return parsed;
  if (isJsonObject(parsed.resume) && isJsonObject(parsed.atsAnalysis)) return parsed;

  // Handle alternate wrapper keys occasionally emitted by LLMs
  for (const wrapper of ['optimizedResume', 'data', 'result']) {
    const inner = parsed[wrapper];
    if (isJsonObject(inner) && isJsonObject(inner.resume)) {
      return {
        resume: inner.resume,
        atsAnalysis: isJsonObject(inner.atsAnalysis)
          ? inner.atsAnalysis
          : { overallScore: 0, matchedKeywords: [], missingKeywords: [], strengths: [], improvements: [] },
      };
    }
  }

  // Handle a valid resume object returned directly without the outer { resume, atsAnalysis } wrapper
  if (isJsonObject(parsed.contact) && ('experience' in parsed || 'skills' in parsed || 'education' in parsed)) {
    return {
      resume: parsed,
      atsAnalysis: isJsonObject(parsed.atsAnalysis)
        ? parsed.atsAnalysis
        : { overallScore: 0, matchedKeywords: [], missingKeywords: [], strengths: [], improvements: [] },
    };
  }

  return parsed;
}

export async function optimizer(env: Env, body: unknown): Promise<unknown> {
  const input = body as OptimizerRequest;
  const raw = await runTextGeneration(env, buildSystemPrompt(), buildOptimizerPrompt(input), 4096);
  const parsed = normalizeOptimizerOutput(extractJson(raw));
  assertOptimizerShape(parsed);
  return parsed;
}
