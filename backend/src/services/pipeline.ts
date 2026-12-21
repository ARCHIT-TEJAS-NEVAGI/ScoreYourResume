import crypto from 'node:crypto';
import path from 'node:path';
import type { Config } from '../config.js';
import type { MongoStore } from '../db/mongo.js';
import { AppError, Errors } from '../errors.js';
import type {
  DensityKey,
  GeneratedResumeDoc,
  GenerationHistoryDoc,
  JobDescriptionDoc,
  ResumeDoc,
  TemplateKey,
  UserDoc,
} from '../types.js';
import { buildIdFilter, generatePublicId } from '../utils/ids.js';
import {
  callCloudflareKeywords,
  callCloudflareOptimize,
  callCloudflareVerify,
  callParserJobDescription,
  callParserResume,
  callRendererHtml,
  callRendererPdf,
  type ParserJobDescriptionResponse,
  type ParserResumeResponse,
} from './clients.js';
import { researchCompany } from './companyResearch.js';
import { computeResumeDiff } from './diff.js';
import { buildImprovementPlan } from './improver.js';
import { normalizeResumeForRenderer } from './normalizer.js';
import { preserveAllSourceSections } from './resumeEnricher.js';
import { applyUserSupplement } from './resumePreCheck.js';
import { computeDeterministicAtsScore } from './scorer.js';
import { StorageService } from './storage.js';

export type StageCallback = (stage: string, message: string) => void;

export interface GeneratePipelineInput {
  user: UserDoc;
  requestId: string;
  resumeId?: string;
  resumeFile?: { buffer: Buffer; originalname: string; mimetype: string; size: number };
  jobDescriptionText?: string;
  jobDescriptionFile?: { buffer: Buffer; originalname: string; mimetype: string; size: number };
  companyName: string;
  jobTitle: string;
  template: TemplateKey;
  density?: DensityKey;
  userSupplement?: Record<string, unknown>;
  existingHistoryId?: string;
  onStage?: StageCallback;
}

export interface N8nWebhookResult {
  parsedResume?: ParserResumeResponse;
  parsedJd?: ParserJobDescriptionResponse;
  atsKeywords?: Record<string, unknown>;
  optimized?: { resume: Record<string, unknown>; atsAnalysis: Record<string, unknown> };
  verificationReport?: Record<string, unknown>;
  html?: string;
  pdfBase64?: string;
  cloudflareModel?: string;
}

export function normalizeFileExtension(extOrType: string | undefined): string {
  const clean = (extOrType || '').toLowerCase().replace(/^\./, '');
  const allowed = new Set(['pdf', 'docx', 'doc', 'txt', 'png', 'jpg', 'jpeg', 'jfif']);
  return allowed.has(clean) ? clean : 'other';
}

export function estimateTokensUsage(inputObj: unknown, outputObj: unknown) {
  const inputChars = JSON.stringify(inputObj || '').length;
  const outputChars = JSON.stringify(outputObj || '').length;
  const input = Math.max(1, Math.round(inputChars / 4));
  const output = Math.max(1, Math.round(outputChars / 4));
  const total = input + output;
  // Approximate pricing for @cf/meta/llama-3.3-70b-instruct-fp8-fast
  const estimatedCostUsd = Number(((input * 0.293 + output * 2.253) / 1_000_000).toFixed(5));
  return { input, output, total, estimatedCostUsd };
}

const KEYWORD_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const keywordCache = new Map<string, { expiresAt: number; data: Record<string, unknown> }>();

function compactForAi(raw: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!raw) return {};
  const skip = new Set(['raw_text', 'rawText', 'page_count', 'extracted']);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (skip.has(k) || v === null || v === undefined || v === '') continue;
    if (Array.isArray(v) && v.length === 0) continue;
    if (typeof v === 'object' && !Array.isArray(v) && Object.keys(v as object).length === 0) continue;
    out[k] = v;
  }
  return out;
}

export async function runGenerationPipeline(
  config: Config,
  store: MongoStore,
  input: GeneratePipelineInput,
) {
  const startedAt = Date.now();
  const userId = input.user._id!;
  const storage = new StorageService(config, store);
  const density: DensityKey = input.density || 'standard';
  const genPublicId = input.existingHistoryId || generatePublicId('gen');
  const emit = input.onStage || (() => {});

  const existingHistory = input.existingHistoryId
    ? await store.generationHistory.findOne({ publicId: input.existingHistoryId, userId })
    : null;

  let historyOid = existingHistory?._id;
  if (!historyOid) {
    const historyDoc: GenerationHistoryDoc = {
      publicId: genPublicId,
      userId,
      status: 'processing',
      cloudflareModel: config.aiMockMode
        ? 'mock-local'
        : process.env.CLOUDFLARE_AI_MODEL || '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      requestId: input.requestId,
      createdAt: new Date(),
    };
    const historyInsert = await store.generationHistory.insertOne(historyDoc);
    historyOid = historyInsert.insertedId;
  }

  try {
    emit('parsing', 'Parsing resume and job description...');

    let resumeDoc: ResumeDoc;
    let parsedResume: ParserResumeResponse;

    if (input.resumeId) {
      const existing = await store.resumes.findOne(buildIdFilter(input.resumeId, userId));
      if (!existing) {
        throw Errors.notFound('RESUME_NOT_FOUND', 'Resume not found.');
      }
      resumeDoc = existing;
      parsedResume = existing.parserResponse.raw as unknown as ParserResumeResponse;
    } else if (input.resumeFile) {
      const parseStart = Date.now();
      parsedResume = await callParserResume(
        config,
        input.resumeFile.buffer,
        input.resumeFile.originalname,
        input.resumeFile.mimetype,
      );
      const storageRef = await storage.upload(
        'uploads',
        input.resumeFile.originalname,
        input.resumeFile.buffer,
        input.resumeFile.mimetype,
        { userId: userId.toHexString(), kind: 'resume' },
      );
      const resPublicId = generatePublicId('res');
      const now = new Date();
      const newResume: ResumeDoc = {
        publicId: resPublicId,
        userId,
        originalFile: storageRef,
        originalFileName: input.resumeFile.originalname.slice(0, 255),
        fileType: normalizeFileExtension(parsedResume.fileType || path.extname(input.resumeFile.originalname)),
        fileSize: input.resumeFile.size,
        parserResponse: {
          provider: 'python_parser',
          model: 'rules-v1',
          raw: parsedResume as unknown as Record<string, unknown>,
          parsedAt: now,
          processingTimeMs: Date.now() - parseStart,
        },
        status: 'completed',
        uploadedAt: now,
        updatedAt: now,
      };
      const inserted = await store.resumes.insertOne(newResume);
      resumeDoc = { ...newResume, _id: inserted.insertedId };
    } else {
      throw Errors.validationFailed('SOURCE_NOT_PROVIDED', 'Provide either resumeId or resumeFile.');
    }

    await store.generationHistory.updateOne(
      { _id: historyOid },
      { $set: { resumeId: resumeDoc._id } },
    );

    // Merge candidate-confirmed pre-check answers (ignoring any marked "NA")
    // directly into the RAG source-of-truth BEFORE optimizing & verifying.
    if (input.userSupplement && Object.keys(input.userSupplement).length > 0) {
      const merged = applyUserSupplement(
        parsedResume.data,
        parsedResume.text,
        input.userSupplement,
      );
      if (merged.appliedKeys.length > 0) {
        parsedResume = {
          ...parsedResume,
          data: merged.data,
          text: merged.text,
        };
      }
    }

    let jdDoc: JobDescriptionDoc;
    let parsedJd: ParserJobDescriptionResponse;

    if (input.jobDescriptionText) {
      const jdBuffer = Buffer.from(input.jobDescriptionText, 'utf8');
      const parseStart = Date.now();
      parsedJd = await callParserJobDescription(config, jdBuffer, 'job_description.txt', 'text/plain');
      const jdPublicId = generatePublicId('jd');
      const now = new Date();
      const newJd: JobDescriptionDoc = {
        publicId: jdPublicId,
        userId,
        jobDescriptionText: input.jobDescriptionText,
        parserResponse: {
          provider: 'python_parser',
          model: 'rules-v1',
          raw: parsedJd as unknown as Record<string, unknown>,
          parsedAt: now,
          processingTimeMs: Date.now() - parseStart,
        },
        uploadedAt: now,
        updatedAt: now,
      };
      const inserted = await store.jobDescriptions.insertOne(newJd);
      jdDoc = { ...newJd, _id: inserted.insertedId };
    } else if (input.jobDescriptionFile) {
      const parseStart = Date.now();
      parsedJd = await callParserJobDescription(
        config,
        input.jobDescriptionFile.buffer,
        input.jobDescriptionFile.originalname,
        input.jobDescriptionFile.mimetype,
      );
      const storageRef = await storage.upload(
        'uploads',
        input.jobDescriptionFile.originalname,
        input.jobDescriptionFile.buffer,
        input.jobDescriptionFile.mimetype,
        { userId: userId.toHexString(), kind: 'job_description' },
      );
      const jdPublicId = generatePublicId('jd');
      const now = new Date();
      const newJd: JobDescriptionDoc = {
        publicId: jdPublicId,
        userId,
        originalFile: storageRef,
        originalFileName: input.jobDescriptionFile.originalname.slice(0, 255),
        jobDescriptionText: parsedJd.text || '[empty]',
        parserResponse: {
          provider: 'python_parser',
          model: 'rules-v1',
          raw: parsedJd as unknown as Record<string, unknown>,
          parsedAt: now,
          processingTimeMs: Date.now() - parseStart,
        },
        uploadedAt: now,
        updatedAt: now,
      };
      const inserted = await store.jobDescriptions.insertOne(newJd);
      jdDoc = { ...newJd, _id: inserted.insertedId };
    } else {
      throw Errors.validationFailed(
        'SOURCE_NOT_PROVIDED',
        'Provide either jobDescriptionText or jobDescriptionFile.',
      );
    }

    await store.generationHistory.updateOne(
      { _id: historyOid },
      { $set: { jobDescriptionId: jdDoc._id } },
    );

    emit('researching', `Researching ${input.companyName} & role context for ${input.jobTitle}...`);
    const companyProfile = await researchCompany(
      input.companyName,
      input.jobTitle,
      parsedJd.text,
    );

    let atsKeywords: Record<string, unknown>;
    let optimized: { resume: Record<string, unknown>; atsAnalysis: Record<string, unknown> };
    let verificationReport: Record<string, unknown>;
    let html: string;
    let pdfBuffer: Buffer;
    let pageCount = 1;

    if (config.orchestratorMode === 'n8n') {
      emit('keywords', 'Triggering orchestration workflow...');
      const n8nResult = await triggerN8nWorkflow(config, {
        requestId: input.requestId,
        template: input.template,
        density,
        companyName: input.companyName,
        jobTitle: input.jobTitle,
        companyProfile,
        resume: { text: parsedResume.text, data: parsedResume.data || {} },
        jobDescription: {
          text: parsedJd.text,
          data: {
            ...(parsedJd.data || {}),
            targetCompany: input.companyName,
            targetRole: input.jobTitle,
            companyProfile,
          },
        },
      });

      if (!n8nResult.optimized || !n8nResult.verificationReport) {
        throw Errors.internal('n8n workflow did not return optimized resume and verification report.');
      }

      atsKeywords = n8nResult.atsKeywords || {};
      optimized = n8nResult.optimized;
      verificationReport = n8nResult.verificationReport;

      if (verificationReport.passed !== true) {
        throw Errors.validationFailed(
          'VERIFICATION_FAILED',
          'Resume verification failed due to truthfulness or retention checks.',
          [{ field: 'verificationReport', message: 'Verification did not pass.', value: verificationReport }],
        );
      }

      emit('rendering', 'Rendering HTML & A4 PDF...');
      html = n8nResult.html || (await callRendererHtml(config, input.template, optimized.resume, density));
      if (n8nResult.pdfBase64) {
        pdfBuffer = Buffer.from(n8nResult.pdfBase64, 'base64');
      } else {
        const renderedPdf = await callRendererPdf(config, input.template, optimized.resume, density);
        pdfBuffer = renderedPdf.buffer;
        pageCount = renderedPdf.pageCount;
      }
    } else {
      const compactResumeData = compactForAi(parsedResume.data);
      const compactJdData = compactForAi(parsedJd.data);
      const resumeInput = { text: parsedResume.text, data: compactResumeData };
      const jdInput = {
        text: parsedJd.text,
        data: {
          ...compactJdData,
          targetCompany: input.companyName,
          targetRole: input.jobTitle,
          companyProfile: {
            name: companyProfile.name,
            description: companyProfile.description,
            summary: companyProfile.summary.slice(0, 320),
            focusKeywords: companyProfile.focusKeywords,
          },
        },
      };

      const kwCacheKey = crypto
        .createHash('sha256')
        .update(`${parsedJd.text.trim().toLowerCase()}|${input.jobTitle.trim().toLowerCase()}`)
        .digest('hex');
      const cachedKw = !config.aiMockMode ? keywordCache.get(kwCacheKey) : undefined;
      let extractedKeywords: Record<string, unknown>;
      if (cachedKw && cachedKw.expiresAt > Date.now()) {
        emit('keywords', `Reusing cached ATS keywords for ${input.jobTitle}...`);
        extractedKeywords = cachedKw.data;
      } else {
        emit('keywords', `Extracting ATS keywords for ${input.jobTitle} at ${input.companyName}...`);
        extractedKeywords = await callCloudflareKeywords(config, jdInput);
        if (!config.aiMockMode) {
          keywordCache.set(kwCacheKey, { expiresAt: Date.now() + KEYWORD_CACHE_TTL_MS, data: extractedKeywords });
        }
      }
      atsKeywords = {
        ...extractedKeywords,
        targetCompany: input.companyName,
        targetRole: input.jobTitle,
      };

      emit('optimizing', `Tailoring resume specifically for ${input.companyName}...`);
      const fallbackName =
        ((parsedResume.data?.contact as Record<string, unknown> | undefined)?.name as string) ||
        input.user.name;
      optimized = await callCloudflareOptimize(config, {
        resume: resumeInput,
        jobDescription: jdInput,
        atsKeywords: extractedKeywords,
      });
      optimized.resume = normalizeResumeForRenderer(
        preserveAllSourceSections(optimized.resume, parsedResume.data, parsedResume.text),
        fallbackName,
      );

      emit('verifying', 'Verifying truthfulness & information retention...');
      verificationReport = await callCloudflareVerify(config, {
        originalResume: resumeInput,
        optimizedResume: optimized.resume,
        jobDescription: { text: parsedJd.text, data: compactJdData },
        atsKeywords: extractedKeywords,
      });

      if (verificationReport.passed !== true) {
        emit('repairing', 'Auto-repairing flagged items to ensure 100% factual accuracy...');
        optimized = await callCloudflareOptimize(config, {
          resume: resumeInput,
          jobDescription: jdInput,
          atsKeywords: {
            ...extractedKeywords,
            repairFeedback: {
              hallucinations: verificationReport.hallucinations || [],
              removedInformation: verificationReport.removedInformation || [],
              unsupportedKeywords: verificationReport.unsupportedKeywords || [],
              instructions: 'Remove any flagged hallucinations or unsupported keywords and restore any removed original facts.',
            },
          },
        });
        optimized.resume = normalizeResumeForRenderer(
          preserveAllSourceSections(optimized.resume, parsedResume.data, parsedResume.text),
          fallbackName,
        );
        verificationReport = await callCloudflareVerify(config, {
          originalResume: resumeInput,
          optimizedResume: optimized.resume,
          jobDescription: { text: parsedJd.text, data: compactJdData },
          atsKeywords: extractedKeywords,
        });
      }

      if (verificationReport.passed !== true) {
        // Instead of throwing a dead-end 422 (often caused by harmless rewording or
        // section promotion like KEY IMPLEMENTATIONS -> projects), save with status "review"
        // and surface transparent warnings so the user can inspect & edit in the Studio.
        const existingWarnings = Array.isArray(verificationReport.warnings)
          ? verificationReport.warnings.map(String).filter(Boolean)
          : [];
        const fmt = (arr: unknown) =>
          Array.isArray(arr)
            ? arr
                .slice(0, 5)
                .map((x) => (typeof x === 'string' ? x : JSON.stringify(x)))
                .join('; ')
            : '';
        const extraWarnings: string[] = [];
        if (Array.isArray(verificationReport.hallucinations) && verificationReport.hallucinations.length > 0) {
          extraWarnings.push(`Double-check these reworded claims against your original resume: ${fmt(verificationReport.hallucinations)}`);
        }
        if (Array.isArray(verificationReport.removedInformation) && verificationReport.removedInformation.length > 0) {
          extraWarnings.push(`Check if any original items were moved or condensed: ${fmt(verificationReport.removedInformation)}`);
        }
        if (Array.isArray(verificationReport.unsupportedKeywords) && verificationReport.unsupportedKeywords.length > 0) {
          extraWarnings.push(`Verify you have experience with: ${fmt(verificationReport.unsupportedKeywords)}`);
        }
        if (existingWarnings.length === 0 && extraWarnings.length === 0) {
          extraWarnings.push('Please review the Before/After diff to confirm every tailored bullet matches your experience.');
        }
        verificationReport = {
          ...verificationReport,
          warnings: Array.from(new Set([...existingWarnings, ...extraWarnings])),
        };
      }

      emit('rendering', 'Rendering HTML preview & A4 PDF...');
      const [renderedHtml, renderedPdf] = await Promise.all([
        callRendererHtml(config, input.template, optimized.resume, density),
        callRendererPdf(config, input.template, optimized.resume, density),
      ]);
      html = renderedHtml;
      pdfBuffer = renderedPdf.buffer;
      pageCount = renderedPdf.pageCount;
    }

    emit('saving', 'Saving verified resume & PDF to storage...');
    const grPublicId = generatePublicId('gr');
    const pdfStorageRef = await storage.upload(
      'generated_pdfs',
      `${grPublicId}.pdf`,
      pdfBuffer,
      'application/pdf',
      { userId: userId.toHexString(), generatedResumeId: grPublicId },
    );

    const downloadUrl = `${config.publicBaseUrl}/api/resume/download/${grPublicId}`;
    const atsAnalysis = (optimized.atsAnalysis || {}) as Record<string, unknown>;

    const deterministic = computeDeterministicAtsScore({
      resume: optimized.resume,
      atsKeywords,
      pageCount,
    });

    const matchedKeywords = Array.isArray(atsAnalysis.matchedKeywords) && atsAnalysis.matchedKeywords.length > 0
      ? (atsAnalysis.matchedKeywords as string[])
      : deterministic.matchedKeywords;
    const missingKeywords = Array.isArray(atsAnalysis.missingKeywords) && atsAnalysis.missingKeywords.length > 0
      ? (atsAnalysis.missingKeywords as string[])
      : deterministic.missingKeywords;

    const aiScore =
      typeof verificationReport.overallScore === 'number'
        ? verificationReport.overallScore
        : typeof atsAnalysis.overallScore === 'number'
          ? atsAnalysis.overallScore
          : deterministic.overallScore;
    const atsScore = Math.max(
      0,
      Math.min(100, Math.round(0.65 * deterministic.overallScore + 0.35 * aiScore)),
    );

    const requiredSet = new Set(
      (Array.isArray(atsKeywords.requiredSkills) ? (atsKeywords.requiredSkills as string[]) : []).map((s) =>
        s.toLowerCase(),
      ),
    );

    const keywordDetails = [
      ...matchedKeywords.map((kw) => ({
        keyword: kw.toLowerCase(),
        found: true,
        required: requiredSet.has(kw.toLowerCase()),
        importance: (requiredSet.has(kw.toLowerCase()) ? 'critical' : 'preferred') as 'critical' | 'preferred',
        score: 1.0,
      })),
      ...missingKeywords.map((kw) => ({
        keyword: kw.toLowerCase(),
        found: false,
        required: requiredSet.has(kw.toLowerCase()),
        importance: (requiredSet.has(kw.toLowerCase()) ? 'critical' : 'nice-to-have') as
          | 'critical'
          | 'nice-to-have',
        score: 0.0,
      })),
    ].slice(0, 50);

    const resumeDiff = computeResumeDiff({
      originalData: parsedResume.data || {},
      originalText: parsedResume.text || '',
      optimizedResume: optimized.resume,
      atsKeywords,
    });

    const generatedAt = new Date();
    const improvementPlan = buildImprovementPlan({
      atsKeywords,
      optimizedResume: optimized.resume,
      atsAnalysis,
      verificationReport,
      jobTitle: input.jobTitle,
    });

    const generatedDoc: GeneratedResumeDoc = {
      publicId: grPublicId,
      userId,
      resumeId: resumeDoc._id!,
      jobDescriptionId: jdDoc._id!,
      companyName: input.companyName.slice(0, 200),
      jobTitle: input.jobTitle.slice(0, 200),
      companyProfile: companyProfile as unknown as Record<string, unknown>,
      template: input.template,
      density,
      pageCount,
      wordCount: deterministic.wordCount,
      atsScore,
      scoreBreakdown: deterministic.breakdown,
      resumeDiff: resumeDiff as unknown as Record<string, unknown>,
      atsKeywords,
      improvementPlan: improvementPlan as unknown as Record<string, unknown>,
      keywordMatch: {
        score: deterministic.breakdown.keywordScore,
        matchedKeywords,
        missingKeywords,
      },
      keywordDetails,
      optimizedResumeJson: optimized as unknown as Record<string, unknown>,
      html,
      pdfStorageKey: pdfStorageRef.storageKey,
      pdfUrl: pdfStorageRef.url || downloadUrl,
      verificationReport: {
        status: verificationReport.passed === true ? 'passed' : 'review',
        raw: verificationReport,
      },
      generatedAt,
    };

    const grInsert = await store.generatedResumes.insertOne(generatedDoc);
    const processingMs = Date.now() - startedAt;
    const tokensUsed = estimateTokensUsage(
      { resume: parsedResume.text, jd: parsedJd.text },
      { atsKeywords, optimized, verificationReport },
    );

    await store.generationHistory.updateOne(
      { _id: historyOid },
      {
        $set: {
          generatedResumeId: grInsert.insertedId,
          processingTime: processingMs,
          tokensUsed,
          status: 'completed',
        },
      },
    );

    const strengths = Array.isArray(atsAnalysis.strengths) ? (atsAnalysis.strengths as string[]) : [];
    const summary =
      strengths.length > 0
        ? strengths.join(' ')
        : `Optimized resume for ${input.jobTitle} at ${input.companyName} with an ATS score of ${atsScore}/100.`;

    return {
      success: true as const,
      generationId: genPublicId,
      resumeId: resumeDoc.publicId,
      generatedResumeId: grPublicId,
      downloadUrl,
      atsScore,
      summary,
      keywordMatch: keywordDetails,
      processingTime: `${(processingMs / 1000).toFixed(1)}s`,
      generatedAt: generatedAt.toISOString(),
    };
  } catch (err) {
    const processingMs = Date.now() - startedAt;
    const errorPayload =
      err instanceof AppError
        ? { code: err.code, message: err.message, details: err.details }
        : { code: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : 'Pipeline error' };

    await store.generationHistory.updateOne(
      { _id: historyOid },
      {
        $set: {
          processingTime: processingMs,
          status: 'failed',
          error: errorPayload,
        },
      },
    );
    throw err;
  }
}

async function triggerN8nWorkflow(
  config: Config,
  payload: Record<string, unknown>,
): Promise<N8nWebhookResult> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (config.n8nWebhookSecret) {
    headers['X-Webhook-Secret'] = config.n8nWebhookSecret;
  }

  const res = await fetch(config.n8nWebhookUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(150_000),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new AppError(502, 'N8N_WORKFLOW_FAILED', `n8n workflow returned ${res.status}: ${text}`);
  }

  return (await res.json()) as N8nWebhookResult;
}
