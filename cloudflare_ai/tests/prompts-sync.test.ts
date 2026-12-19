import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { assertPromptIntegrity, buildSystemPrompt } from '../src/prompts/loader';
import { KEYWORD_ANALYZER, OPTIMIZER, VERIFIER, RULES, SYSTEM, JSON_RULES } from '../src/prompts/generated';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const AUTHORITATIVE_ROOT = resolve(ROOT, '..', 'prompts');

function readSource(rel: string): string {
  return readFileSync(resolve(AUTHORITATIVE_ROOT, rel), 'utf8');
}

describe('prompt bundle integrity', () => {
  it('passes integrity checks against the authoritative library', () => {
    expect(() => assertPromptIntegrity()).not.toThrow();
  });

  it('generated prompts match the authoritative source files exactly', () => {
    expect(SYSTEM).toBe(readSource('system/system.md'));
    expect(RULES).toBe(readSource('system/rules.md'));
    expect(JSON_RULES).toBe(readSource('system/json_rules.md'));
    expect(KEYWORD_ANALYZER).toBe(readSource('ats/ats_keyword_analyzer.md'));
    expect(OPTIMIZER).toBe(readSource('ats/ats_optimizer.md'));
    expect(VERIFIER).toBe(readSource('verification/verifier.md'));
  });

  it('does not bundle README or unrelated documentation as prompts', () => {
    const readmeText = readSource('README.md');
    expect(KEYWORD_ANALYZER).not.toBe(readmeText);
    expect(OPTIMIZER).not.toBe(readmeText);
    expect(VERIFIER).not.toBe(readmeText);
    expect(KEYWORD_ANALYZER).toContain('ATS Keyword Analyzer');
    expect(OPTIMIZER).toContain('ATS Resume Optimizer');
    expect(VERIFIER).toContain('Resume Verification Engine');
  });

  it('buildSystemPrompt combines the system rules, JSON rules, and enforcement note', () => {
    const sys = buildSystemPrompt();
    expect(sys).toContain('Universal AI Rules');
    expect(sys).toContain('Return ONLY JSON');
    expect(sys).toContain('Execution-Layer Enforcement');
    expect(sys).toContain('ONLY source of truth');
  });
});
