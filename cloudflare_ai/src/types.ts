// Shared types for the Cloudflare Workers AI execution layer.

/** Minimal shape of the Workers AI binding (`env.AI`). */
export interface AiBinding {
  run(model: string, inputs: AiInputs): Promise<AiOutput>;
}

export interface AiMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** Inputs accepted by Workers AI text-generation models. */
export interface AiInputs {
  prompt?: string;
  messages?: AiMessage[];
  temperature?: number;
  max_tokens?: number;
  stream?: boolean;
  [key: string]: unknown;
}

/** Normalized output of a Workers AI text-generation call. */
export type AiOutput = string | { response?: string; result?: string; output?: string; text?: string; [key: string]: unknown };

/** Worker environment. All values come from wrangler vars / secrets / .dev.vars. */
export interface Env {
  /** Workers AI binding (configured via [[ai]] in wrangler.toml). */
  AI?: AiBinding;
  /** Secret required on protected endpoints via the `X-API-Key` header. */
  AI_API_KEY?: string;
  /** Workers AI model id. Default: @cf/meta/llama-3.3-70b-instruct-fp8-fast */
  AI_MODEL?: string;
  /** Generation temperature (string, parsed by config). */
  AI_TEMPERATURE?: string;
  /** Max output tokens (string, parsed by config). */
  AI_MAX_TOKENS?: string;
  /** Max accepted request body size in bytes (string, parsed by config). */
  MAX_REQUEST_BYTES?: string;
  /** Comma-separated browser origin allowlist for CORS (empty = disabled). */
  CORS_ORIGINS?: string;
}

export interface JsonObject {
  [key: string]: unknown;
}

/** Job description as produced by the JD parser and passed by n8n. */
export interface JobDescriptionInput {
  text: string;
  data: Record<string, unknown>;
}

/** Resume as produced by the resume parser and passed by n8n. */
export interface ResumeInput {
  text: string;
  data: Record<string, unknown>;
}

/** POST /ai/keywords request body. */
export interface KeywordAnalyzerRequest {
  jobDescription: JobDescriptionInput;
}

/** POST /ai/optimize request body. */
export interface OptimizerRequest {
  resume: ResumeInput;
  jobDescription: JobDescriptionInput;
  atsKeywords: Record<string, unknown>;
}

/** POST /ai/verify request body. */
export interface VerifierRequest {
  originalResume: ResumeInput;
  optimizedResume: Record<string, unknown>;
  jobDescription: JobDescriptionInput;
  atsKeywords: Record<string, unknown>;
}
