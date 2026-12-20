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
- Return ONLY valid JSON with no markdown fences, no explanations, and no extra text.
- Return compact minified JSON (no pretty-printing, indentation, or redundant whitespace) to minimize output tokens.`;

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
  const cleanJd = {
    text: compactText(input.jobDescription.text),
    data: compactData(input.jobDescription.data),
  };
  const vars: Record<string, unknown> = {
    'jobDescription.text': cleanJd.text,
    'jobDescription.data': cleanJd.data,
  };
  const payload: JsonObject = {
    jobDescription: cleanJd,
  };
  return composePrompt(KEYWORD_ANALYZER, vars, payload);
}

/** POST /ai/optimize user prompt. */
export function buildOptimizerPrompt(input: OptimizerRequest): string {
  const cleanResume = {
    text: compactText(input.resume.text),
    data: compactData(input.resume.data),
  };
  const cleanJd = {
    text: compactText(input.jobDescription.text),
    data: compactData(input.jobDescription.data),
  };
  const cleanKeywords = compactValue(input.atsKeywords);

  const vars: Record<string, unknown> = {
    'resume.text': cleanResume.text,
    'resume.data': cleanResume.data,
    'jobDescription.text': cleanJd.text,
    'jobDescription.data': cleanJd.data,
    'atsKeywords': cleanKeywords,
  };
  const payload: JsonObject = {
    resume: cleanResume,
    jobDescription: cleanJd,
    atsKeywords: cleanKeywords,
  };

  const jdData = (input.jobDescription.data || {}) as Record<string, unknown>;
  const targetCompany = typeof jdData.targetCompany === 'string' ? jdData.targetCompany.trim() : '';
  const targetRole = typeof jdData.targetRole === 'string' ? jdData.targetRole.trim() : '';
  const companyProfile = (jdData.companyProfile || null) as Record<string, unknown> | null;
  const companySummary = companyProfile && typeof companyProfile.summary === 'string'
    ? companyProfile.summary.trim().slice(0, 320)
    : '';

  let prompt = composePrompt(OPTIMIZER, vars, payload);
  const ragDirectives = [
    '## Full-Resume RAG Grounding & Section Completeness',
    '- Treat the ENTIRE original resume text and parsed sections as your RAG base (authoritative source of truth).',
    '- Your goal is to IMPROVE and ELEVATE every section present in the original resume — NEVER trim it down to just summary, skills, experience, and education.',
    '- ALWAYS include and highlight: contact.title (professional headline), Projects / Key Implementations (with technologies and impact bullets when present), Certifications, Languages, Awards, Volunteer work, Publications, and ALL custom sections (e.g. Core Expertise, Key Implementations, Achievements) in additional_sections.',
    targetCompany ? `- Target Company: ${targetCompany}` : '',
    targetRole ? `- Target Role: ${targetRole}` : '',
    companySummary ? `- Verified Public Company Background: ${companySummary}` : '',
    '- STRICT RULE: Only highlight real facts from the original resume. Never invent facts.',
    '- OUTPUT FORMAT: Return ONE compact JSON object with EXACTLY top-level keys {"resume":{...},"atsAnalysis":{...}}.',
  ].filter(Boolean);
  prompt += `\n\n---\n\n${ragDirectives.join('\n')}`;

  return prompt;
}

/** POST /ai/verify user prompt. */
export function buildVerifierPrompt(input: VerifierRequest): string {
  const cleanOriginal = {
    text: compactText(input.originalResume.text),
    data: compactData(input.originalResume.data),
  };
  const cleanJd = {
    text: compactText(input.jobDescription.text),
    data: compactData(input.jobDescription.data),
  };
  const cleanOptimized = compactValue(input.optimizedResume);
  const cleanKeywords = compactValue(input.atsKeywords);

  const vars: Record<string, unknown> = {
    'originalResume.text': cleanOriginal.text,
    'originalResume.data': cleanOriginal.data,
    'optimizedResume': cleanOptimized,
    'jobDescription.text': cleanJd.text,
    'jobDescription.data': cleanJd.data,
    'atsKeywords': cleanKeywords,
  };
  const payload: JsonObject = {
    originalResume: cleanOriginal,
    optimizedResume: cleanOptimized,
    jobDescription: cleanJd,
    atsKeywords: cleanKeywords,
  };
  let prompt = composePrompt(VERIFIER, vars, payload);
  prompt +=
    '\n\n---\n\n## Practical Verification Note\n' +
    '- Do NOT fail verification solely for grammar/wording improvements, bullet reordering, date normalization, or moving an existing section (e.g. "KEY IMPLEMENTATIONS" -> "projects").\n' +
    '- Set passed=false ONLY for clear fabricated facts (invented employers, degrees, dates, certifications, or fake numerical metrics not present in the original resume).';
  return prompt;
}

const REDUNDANT_DATA_KEYS = new Set(['raw_text', 'rawText', 'page_count', 'extracted']);

function compactText(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Removes duplicate raw_text copy & empty/null fields so tokens aren't wasted. */
function compactData(data: unknown): unknown {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return compactValue(data);
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(data as Record<string, unknown>)) {
    if (REDUNDANT_DATA_KEYS.has(key)) continue;
    const cleaned = compactValue(val);
    if (cleaned !== undefined) out[key] = cleaned;
  }
  return out;
}

function compactValue(value: unknown): unknown {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'string') {
    const trimmed = value.replace(/[ \t]{2,}/g, ' ').trim();
    return trimmed === '' ? undefined : trimmed;
  }
  if (Array.isArray(value)) {
    const next = value.map((v) => compactValue(v)).filter((v) => v !== undefined);
    return next.length > 0 ? next : undefined;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (REDUNDANT_DATA_KEYS.has(k)) continue;
      const cleaned = compactValue(v);
      if (cleaned !== undefined) out[k] = cleaned;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  }
  return value;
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
