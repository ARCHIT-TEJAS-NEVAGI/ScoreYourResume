// Prompt loader & composer.
//
// The authoritative prompt text lives in `../prompts` (repo-wide) and is bundled
// into `src/prompts/generated.ts` by scripts/sync-prompts.mjs at build time.
// Cloudflare Workers cannot read the filesystem at runtime, so the loader only
// ever sees the generated constants — it never touches the source tree directly.
//
// Composition:
//   system prompt  = system.md + rules.md + json_rules.md + execution-layer
//                    enforcement note (source-of-truth / no-hallucination).
//   user prompt    = operation-specific prompt (keywords / optimizer / verifier)
//                    + the concrete input JSON, and any {{variable}} tokens found
//                    in the prompt text are substituted using the naming
//                    convention from shared/prompt_variables.md.

import {
  KEYWORD_ANALYZER,
  JSON_RULES,
  OPTIMIZER,
  PROMPT_SOURCES,
  RULES,
  SYSTEM,
  VERIFIER,
} from './generated';
import type { JsonObject, KeywordAnalyzerRequest, OptimizerRequest, VerifierRequest } from '../types';

/**
 * Execution-layer enforcement, appended after the existing rules.
 * Reinforces the source-of-truth / no-hallucination policy for this ATS system
 * without modifying the authoritative prompt files.
 */
const ENFORCEMENT_NOTE = `## Execution-Layer Enforcement

- The ORIGINAL RESUME full text and its parser data are the ONLY source of truth for resume content.
- The JOB DESCRIPTION full text and its parser data are the ONLY sources for job description facts.
- Optimize wording, grammar, formatting, and keyword placement ONLY. Never fabricate or invent any fact.
- Never add skills, keywords, dates, metrics, companies, education, certifications, projects, or achievements that are not present in the original resume text or data.
- Return ONLY valid JSON with no markdown fences, no explanations, and no extra text.`;

/** Marker each bundled prompt must contain, so a wrong/README file never ships. */
const INTEGRITY_MARKERS: Record<string, string> = {
  SYSTEM: 'ATS Resume Optimization Engine',
  RULES: 'Universal AI Rules',
  JSON_RULES: 'Return ONLY JSON',
  KEYWORD_ANALYZER: 'ATS Keyword Analyzer',
  OPTIMIZER: 'ATS Resume Optimizer',
  VERIFIER: 'Resume Verification Engine',
};

export function assertPromptIntegrity(): void {
  const entries: Array<[string, string]> = [
    ['SYSTEM', SYSTEM],
    ['RULES', RULES],
    ['JSON_RULES', JSON_RULES],
    ['KEYWORD_ANALYZER', KEYWORD_ANALYZER],
    ['OPTIMIZER', OPTIMIZER],
    ['VERIFIER', VERIFIER],
  ];
  for (const [key, text] of entries) {
    const marker = INTEGRITY_MARKERS[key];
    if (!text || (marker && !text.includes(marker))) {
      throw new Error(`Prompt integrity check failed for "${key}" (source: ${PROMPT_SOURCES[key] ?? 'unknown'}). Run: npm run sync-prompts`);
    }
  }
}

/** Combined system prompt: universal system rules + JSON rules + enforcement. */
export function buildSystemPrompt(): string {
  assertPromptIntegrity();
  return [SYSTEM.trim(), RULES.trim(), JSON_RULES.trim(), ENFORCEMENT_NOTE.trim()].join('\n\n---\n\n');
}

/** POST /ai/keywords user prompt. */
export function buildKeywordAnalyzerPrompt(input: KeywordAnalyzerRequest): string {
  const vars: Record<string, unknown> = {
    'jobDescription.text': input.jobDescription.text,
    'jobDescription.data': input.jobDescription.data,
  };
  const payload: JsonObject = {
    jobDescription: { text: input.jobDescription.text, data: input.jobDescription.data },
  };
  return composePrompt(KEYWORD_ANALYZER, vars, payload);
}

/** POST /ai/optimize user prompt. */
export function buildOptimizerPrompt(input: OptimizerRequest): string {
  const vars: Record<string, unknown> = {
    'resume.text': input.resume.text,
    'resume.data': input.resume.data,
    'jobDescription.text': input.jobDescription.text,
    'jobDescription.data': input.jobDescription.data,
    'atsKeywords': input.atsKeywords,
  };
  const payload: JsonObject = {
    resume: { text: input.resume.text, data: input.resume.data },
    jobDescription: { text: input.jobDescription.text, data: input.jobDescription.data },
    atsKeywords: input.atsKeywords,
  };

  const jdData = (input.jobDescription.data || {}) as Record<string, unknown>;
  const targetCompany = typeof jdData.targetCompany === 'string' ? jdData.targetCompany.trim() : '';
  const targetRole = typeof jdData.targetRole === 'string' ? jdData.targetRole.trim() : '';
  const companyProfile = (jdData.companyProfile || null) as Record<string, unknown> | null;
  const companySummary = companyProfile && typeof companyProfile.summary === 'string'
    ? companyProfile.summary.trim()
    : '';

  let prompt = composePrompt(OPTIMIZER, vars, payload);
  if (targetCompany || targetRole || companySummary) {
    const contextLines = [
      '## Target Company & Role Tailoring Context',
      targetCompany ? `- Target Company: ${targetCompany}` : '',
      targetRole ? `- Target Role: ${targetRole}` : '',
      companySummary ? `- Verified Public Company Background: ${companySummary}` : '',
      '- Tailor the professional summary, bullet ordering, emphasis, and phrasing specifically for this company domain and target role alongside the job description.',
      '- STRICT RULE: Only highlight real skills, experiences, metrics, and projects present in the original resume. Never invent facts to match the company.',
    ].filter(Boolean);
    prompt += `\n\n---\n\n${contextLines.join('\n')}`;
  }

  return prompt;
}

/** POST /ai/verify user prompt. */
export function buildVerifierPrompt(input: VerifierRequest): string {
  const vars: Record<string, unknown> = {
    'originalResume.text': input.originalResume.text,
    'originalResume.data': input.originalResume.data,
    'optimizedResume': input.optimizedResume,
    'jobDescription.text': input.jobDescription.text,
    'jobDescription.data': input.jobDescription.data,
    'atsKeywords': input.atsKeywords,
  };
  const payload: JsonObject = {
    originalResume: { text: input.originalResume.text, data: input.originalResume.data },
    optimizedResume: input.optimizedResume,
    jobDescription: { text: input.jobDescription.text, data: input.jobDescription.data },
    atsKeywords: input.atsKeywords,
  };
  return composePrompt(VERIFIER, vars, payload);
}

function composePrompt(operationText: string, vars: Record<string, unknown>, payload: unknown): string {
  let body = substituteVariables(operationText, vars);
  body += `\n\n---\n\n## ACTUAL INPUT DATA (JSON)\n\n${serialize(payload)}`;
  return body.trim();
}

/** Replace {{variable.name}} tokens using the prompt_variables.md naming convention. */
function substituteVariables(text: string, vars: Record<string, unknown>): string {
  return text.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (match, name: string) => {
    if (name in vars) return serializeScalar(vars[name]);
    return match; // unknown token: leave untouched
  });
}

function serialize(value: unknown): string {
  try {
    return JSON.stringify(value) ?? 'null';
  } catch {
    return 'null';
  }
}

function serializeScalar(value: unknown): string {
  if (typeof value === 'string') return value;
  return serialize(value);
}
