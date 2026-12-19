// sync-prompts.mjs
// ---------------------------------------------------------------
// Bundles the AUTHORITATIVE prompt library into the Worker build.
//
// Cloudflare Workers cannot read the filesystem at runtime, so the prompt
// text is inlined into `src/prompts/generated.ts` at build time. This script
// copies ONLY the explicit authoritative prompt files below from the repo-wide
// prompt library (`../prompts`) — never READMEs or unrelated documentation.
//
// Source of truth:  ../prompts  (do NOT edit generated.ts by hand)
// Regenerate with:  npm run sync-prompts   (runs automatically on build/deploy/test)
// ---------------------------------------------------------------
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(SCRIPT_DIR, '..');
const AUTHORITATIVE_ROOT = resolve(ROOT, '..', 'prompts');
const OUT_FILE = resolve(ROOT, 'src', 'prompts', 'generated.ts');

// The authoritative prompt files consumed by this Worker.
const FILES = [
  { key: 'SYSTEM', rel: 'system/system.md' },
  { key: 'RULES', rel: 'system/rules.md' },
  { key: 'JSON_RULES', rel: 'system/json_rules.md' },
  { key: 'PROMPT_VARIABLES', rel: 'shared/prompt_variables.md' },
  { key: 'KEYWORD_ANALYZER', rel: 'ats/ats_keyword_analyzer.md' },
  { key: 'OPTIMIZER', rel: 'ats/ats_optimizer.md' },
  { key: 'VERIFIER', rel: 'verification/verifier.md' },
];

// Fail hard instead of silently shipping an empty/wrong prompt.
const missing = FILES.filter((f) => !existsSync(resolve(AUTHORITATIVE_ROOT, f.rel)));
if (missing.length > 0) {
  console.error('[sync-prompts] Missing authoritative prompt file(s):');
  for (const m of missing) console.error(`  - ${m.rel}`);
  process.exit(1);
}

const lines = [];
lines.push('// AUTO-GENERATED FILE — DO NOT EDIT BY HAND.');
lines.push('// Generated from the authoritative prompt library by scripts/sync-prompts.mjs.');
lines.push(`// Source directory (repo-wide): ${relative(ROOT, AUTHORITATIVE_ROOT)}`);
lines.push(`// Generated: ${new Date().toISOString()}`);
lines.push('// Regenerate with:  npm run sync-prompts');
lines.push('');

for (const f of FILES) {
  const text = readFileSync(resolve(AUTHORITATIVE_ROOT, f.rel), 'utf8');
  // JSON.stringify produces a valid, safely-escaped TS/JS double-quoted string literal.
  lines.push(`export const ${f.key} = ${JSON.stringify(text)};`);
  lines.push('');
}

lines.push('// Source file path (relative to the repo-wide prompts/ directory) for each constant.');
lines.push('export const PROMPT_SOURCES: Record<string, string> = {');
for (const f of FILES) lines.push(`  ${f.key}: ${JSON.stringify(f.rel)},`);
lines.push('};');
lines.push('');

mkdirSync(dirname(OUT_FILE), { recursive: true });
writeFileSync(OUT_FILE, lines.join('\n'));
console.log(`[sync-prompts] Wrote ${relative(ROOT, OUT_FILE)} with ${FILES.length} prompts.`);
