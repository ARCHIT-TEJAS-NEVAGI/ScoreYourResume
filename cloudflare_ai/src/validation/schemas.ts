// Request validation (before any AI call) and minimal output-shape assertions
// (after parsing). This is NOT a replacement for the optimizer schema in
// API CONTRACTS/api-contract/schemas/optimized-resume.schema.json — the Worker
// only sanity-checks the top-level contract n8n depends on and lets the model
// follow the authoritative prompt schema.

import { errors, type ErrorDetail } from '../errors';
import { isJsonObject } from '../utils/json';

// ---------------------------------------------------------------------------
// Request validation
// ---------------------------------------------------------------------------

export type Validator = (body: unknown) => ErrorDetail[];

/** POST /ai/keywords */
export function validateKeywords(body: unknown): ErrorDetail[] {
  if (!isJsonObject(body)) return [field('body', 'Request body must be a JSON object.', 'INVALID_FORMAT')];

  const errs: ErrorDetail[] = [];
  const jd = body.jobDescription;
  if (!isJsonObject(jd)) {
    errs.push(field('jobDescription', 'Field "jobDescription" is required and must be an object.'));
    return errs;
  }
  if (typeof jd.text !== 'string' || jd.text.trim() === '') {
    errs.push(field('jobDescription.text', 'Field "jobDescription.text" is required and must be a non-empty string.'));
  }
  if (!('data' in jd)) {
    errs.push(field('jobDescription.data', 'Field "jobDescription.data" is required.'));
  } else if (jd.data !== null && typeof jd.data !== 'object') {
    errs.push(field('jobDescription.data', 'Field "jobDescription.data" must be an object.', 'INVALID_FORMAT'));
  }
  return errs;
}

/** POST /ai/optimize */
export function validateOptimize(body: unknown): ErrorDetail[] {
  if (!isJsonObject(body)) return [field('body', 'Request body must be a JSON object.', 'INVALID_FORMAT')];

  const errs: ErrorDetail[] = [];

  const resume = body.resume;
  if (!isJsonObject(resume)) {
    errs.push(field('resume', 'Field "resume" is required and must be an object.'));
  } else {
    if (typeof resume.text !== 'string' || resume.text.trim() === '') {
      errs.push(field('resume.text', 'Field "resume.text" is required and must be a non-empty string.'));
    }
    if (!('data' in resume)) {
      errs.push(field('resume.data', 'Field "resume.data" is required.'));
    } else if (resume.data !== null && typeof resume.data !== 'object') {
      errs.push(field('resume.data', 'Field "resume.data" must be an object.', 'INVALID_FORMAT'));
    }
  }

  const jd = body.jobDescription;
  if (!isJsonObject(jd)) {
    errs.push(field('jobDescription', 'Field "jobDescription" is required and must be an object.'));
  } else {
    if (typeof jd.text !== 'string' || jd.text.trim() === '') {
      errs.push(field('jobDescription.text', 'Field "jobDescription.text" is required and must be a non-empty string.'));
    }
    if (!('data' in jd)) {
      errs.push(field('jobDescription.data', 'Field "jobDescription.data" is required.'));
    }
  }

  if (!('atsKeywords' in body)) {
    errs.push(field('atsKeywords', 'Field "atsKeywords" is required.'));
  } else if (body.atsKeywords !== null && typeof body.atsKeywords !== 'object') {
    errs.push(field('atsKeywords', 'Field "atsKeywords" must be an object.', 'INVALID_FORMAT'));
  }

  return errs;
}

/** POST /ai/verify */
export function validateVerify(body: unknown): ErrorDetail[] {
  if (!isJsonObject(body)) return [field('body', 'Request body must be a JSON object.', 'INVALID_FORMAT')];

  const errs: ErrorDetail[] = [];

  const original = body.originalResume;
  if (!isJsonObject(original)) {
    errs.push(field('originalResume', 'Field "originalResume" is required and must be an object.'));
  } else {
    if (typeof original.text !== 'string' || original.text.trim() === '') {
      errs.push(field('originalResume.text', 'Field "originalResume.text" is required and must be a non-empty string.'));
    }
    if (!('data' in original)) {
      errs.push(field('originalResume.data', 'Field "originalResume.data" is required.'));
    }
  }

  if (!isJsonObject(body.optimizedResume)) {
    errs.push(field('optimizedResume', 'Field "optimizedResume" is required and must be an object.'));
  }

  const jd = body.jobDescription;
  if (!isJsonObject(jd)) {
    errs.push(field('jobDescription', 'Field "jobDescription" is required and must be an object.'));
  } else {
    if (typeof jd.text !== 'string' || jd.text.trim() === '') {
      errs.push(field('jobDescription.text', 'Field "jobDescription.text" is required and must be a non-empty string.'));
    }
    if (!('data' in jd)) {
      errs.push(field('jobDescription.data', 'Field "jobDescription.data" is required.'));
    }
  }

  if (!('atsKeywords' in body)) {
    errs.push(field('atsKeywords', 'Field "atsKeywords" is required.'));
  }

  return errs;
}

// ---------------------------------------------------------------------------
// Output-shape assertions (run after JSON extraction, before returning)
// ---------------------------------------------------------------------------

export function assertKeywordAnalyzerShape(value: unknown): asserts value is Record<string, unknown> {
  if (!isJsonObject(value)) throw errors.invalidAiResponse('AI response is not a JSON object.');
  if (!('jobTitle' in value)) throw errors.invalidAiResponse('AI response is missing the required "jobTitle" field.');
}

export function assertOptimizerShape(value: unknown): asserts value is Record<string, unknown> {
  if (!isJsonObject(value)) throw errors.invalidAiResponse('AI response is not a JSON object.');
  if (!isJsonObject(value.resume)) throw errors.invalidAiResponse('AI response is missing the required "resume" object.');
  if (!isJsonObject(value.atsAnalysis)) throw errors.invalidAiResponse('AI response is missing the required "atsAnalysis" object.');
}

export function assertVerifierShape(value: unknown): asserts value is Record<string, unknown> {
  if (!isJsonObject(value)) throw errors.invalidAiResponse('AI response is not a JSON object.');
  if (typeof value.passed !== 'boolean') throw errors.invalidAiResponse('AI response is missing the required boolean "passed" field.');
}

function field(fieldName: string, message: string, code = 'REQUIRED', value?: unknown): ErrorDetail {
  return { field: fieldName, message, code, value };
}
