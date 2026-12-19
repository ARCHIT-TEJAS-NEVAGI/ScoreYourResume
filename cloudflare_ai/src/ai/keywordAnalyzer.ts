// POST /ai/keywords — ATS Keyword Analyzer.
// Executes prompts/ats/ats_keyword_analyzer.md against the full job description.

import { buildKeywordAnalyzerPrompt, buildSystemPrompt } from '../prompts/loader';
import type { Env, KeywordAnalyzerRequest } from '../types';
import { extractJson } from '../utils/json';
import { assertKeywordAnalyzerShape } from '../validation/schemas';
import { runTextGeneration } from './client';

export async function keywordAnalyzer(env: Env, body: unknown): Promise<unknown> {
  const input = body as KeywordAnalyzerRequest;
  const raw = await runTextGeneration(env, buildSystemPrompt(), buildKeywordAnalyzerPrompt(input), 900);
  const parsed = extractJson(raw);
  assertKeywordAnalyzerShape(parsed);
  return parsed;
}
