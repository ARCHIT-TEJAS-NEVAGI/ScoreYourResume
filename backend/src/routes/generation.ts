import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import type { Config } from '../config.js';
import type { MongoStore } from '../db/mongo.js';
import { AppError, Errors } from '../errors.js';
import { createAuthMiddleware, type AuthenticatedRequest } from '../middleware/auth.js';
import { generateCoverLetterPackage } from '../services/coverLetter.js';
import { generateResumeDocx } from '../services/docxGenerator.js';
import { IdempotencyService } from '../services/idempotency.js';
import {
  applyImprovementsAndGeneratePdf,
  formatGeneratedResumeDetail,
  rerenderEditedResume,
} from '../services/improver.js';
import { runGenerationPipeline } from '../services/pipeline.js';
import { callParserResume } from '../services/clients.js';
import { analyzeResumeGaps } from '../services/resumePreCheck.js';
import { StorageService } from '../services/storage.js';
import type { DensityKey, TemplateKey } from '../types.js';
import { acquireDemoRunLock, isDemoGenerationBusy, isDemoUser } from '../utils/demo.js';
import { buildIdFilter, generatePublicId } from '../utils/ids.js';

const VALID_TEMPLATES = new Set<TemplateKey>([
  'classic',
  'modern',
  'executive',
  'minimal',
  'technical',
]);
const VALID_DENSITIES = new Set<DensityKey>(['compact', 'standard', 'comfortable']);

const improveRequestSchema = z.object({
  selectedDirectives: z.array(z.string().trim().min(1).max(500)).max(25).default([]),
  keywordsBySection: z
    .object({
      summary: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
      skills: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
      experience: z.array(z.string().trim().min(1).max(80)).max(25).optional(),
      projects: z.array(z.string().trim().min(1).max(80)).max(25).optional(),
    })
    .default({}),
  customNotes: z.string().trim().max(2000).optional(),
  template: z.enum(['classic', 'modern', 'executive', 'minimal', 'technical']).optional(),
  density: z.enum(['compact', 'standard', 'comfortable']).optional(),
});

const rerenderRequestSchema = z.object({
  resume: z.record(z.unknown()).optional(),
  template: z.enum(['classic', 'modern', 'executive', 'minimal', 'technical']).optional(),
  density: z.enum(['compact', 'standard', 'comfortable']).optional(),
});

const coverLetterSchema = z.object({
  recipientName: z.string().trim().max(120).optional(),
  tone: z.enum(['formal', 'enthusiastic', 'concise']).optional(),
});

export function createGenerationRouter(config: Config, store: MongoStore): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(config, store);
  const idempotency = new IdempotencyService(store);
  const storage = new StorageService(config, store);
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 },
  });

  // POST /api/resume/pre-check — Zero-AI-credit completeness check before generation.
  // Parses the resume and returns targeted questions for missing details (with NA support).
  router.post(
    '/resume/pre-check',
    requireAuth,
    upload.single('resumeFile'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const resumeFile = req.file;
        const resumeId = typeof req.body?.resumeId === 'string' ? req.body.resumeId.trim() : '';
        const jobDescriptionText =
          typeof req.body?.jobDescriptionText === 'string' ? req.body.jobDescriptionText.trim() : '';
        const companyName = typeof req.body?.companyName === 'string' ? req.body.companyName.trim() : '';
        const jobTitle = typeof req.body?.jobTitle === 'string' ? req.body.jobTitle.trim() : '';

        if (!resumeId && !resumeFile) {
          return next(Errors.validationFailed('SOURCE_NOT_PROVIDED', 'Provide either resumeId or resumeFile.'));
        }
        if (resumeId && isDemoUser(req.user)) {
          return next(
            Errors.forbidden(
              'DEMO_HISTORY_DISABLED',
              'Saved resume library is not available on the demo account. Upload a resume file directly.',
            ),
          );
        }

        let parsedData: Record<string, unknown> | undefined;
        let rawText = '';

        if (resumeId) {
          const existing = await store.resumes.findOne(buildIdFilter(resumeId, req.user!._id!));
          if (!existing) {
            return next(Errors.notFound('RESUME_NOT_FOUND', 'Resume not found.'));
          }
          const raw = (existing.parserResponse?.raw || {}) as Record<string, unknown>;
          parsedData = (raw.data || {}) as Record<string, unknown>;
          rawText = typeof raw.text === 'string' ? raw.text : '';
        } else if (resumeFile) {
          const parsed = await callParserResume(
            config,
            resumeFile.buffer,
            resumeFile.originalname,
            resumeFile.mimetype,
          );
          parsedData = parsed.data || {};
          rawText = parsed.text || '';
        }

        const analysis = analyzeResumeGaps({
          parsedData,
          rawText,
          jobDescriptionText,
          companyName,
          jobTitle,
        });

        res.json({
          success: true,
          preCheck: analysis,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/resume/generate (supports ?stream=true SSE and ?async=true 202 polling)
  router.post(
    '/resume/generate',
    requireAuth,
    upload.fields([
      { name: 'resumeFile', maxCount: 1 },
      { name: 'jobDescriptionFile', maxCount: 1 },
    ]),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const files = (req.files || {}) as Record<string, Express.Multer.File[]>;
        const resumeFile = files.resumeFile?.[0];
        const jdFile = files.jobDescriptionFile?.[0];

        const resumeId = typeof req.body?.resumeId === 'string' ? req.body.resumeId.trim() : '';
        const jobDescriptionText =
          typeof req.body?.jobDescriptionText === 'string' ? req.body.jobDescriptionText.trim() : '';
        const companyName = typeof req.body?.companyName === 'string' ? req.body.companyName.trim() : '';
        const jobTitle = typeof req.body?.jobTitle === 'string' ? req.body.jobTitle.trim() : '';
        const template = (typeof req.body?.template === 'string' ? req.body.template.trim() : 'classic') as TemplateKey;
        const density = (typeof req.body?.density === 'string' ? req.body.density.trim() : 'standard') as DensityKey;
        let userSupplement: Record<string, unknown> | undefined;
        if (typeof req.body?.userSupplement === 'string' && req.body.userSupplement.trim()) {
          try {
            const parsedSupp = JSON.parse(req.body.userSupplement);
            if (parsedSupp && typeof parsedSupp === 'object' && !Array.isArray(parsedSupp)) {
              userSupplement = parsedSupp as Record<string, unknown>;
            }
          } catch {
            return next(Errors.invalidRequest('Field "userSupplement" must be valid JSON.'));
          }
        }

        if (!companyName) return next(Errors.invalidRequest('Field "companyName" is required.'));
        if (!jobTitle) return next(Errors.invalidRequest('Field "jobTitle" is required.'));
        if (companyName.length > 200 || jobTitle.length > 200) {
          return next(Errors.invalidRequest('companyName and jobTitle must be <= 200 characters.'));
        }
        if (!VALID_TEMPLATES.has(template)) {
          return next(
            Errors.validationFailed(
              'INVALID_TEMPLATE',
              `Template "${template}" is not supported.`,
            ),
          );
        }
        if (!VALID_DENSITIES.has(density)) {
          return next(Errors.validationFailed('INVALID_REQUEST', `Density "${density}" is not supported.`));
        }

        if (!resumeId && !resumeFile) {
          return next(Errors.validationFailed('SOURCE_NOT_PROVIDED', 'Provide either resumeId or resumeFile.'));
        }
        if (!jobDescriptionText && !jdFile) {
          return next(
            Errors.validationFailed(
              'SOURCE_NOT_PROVIDED',
              'Provide either jobDescriptionText or jobDescriptionFile.',
            ),
          );
        }
        if (jobDescriptionText && (jobDescriptionText.length < 20 || jobDescriptionText.length > 50_000)) {
          return next(
            Errors.validationFailed(
              'INVALID_REQUEST',
              'jobDescriptionText must be between 20 and 50,000 characters.',
            ),
          );
        }
        if (jdFile && jdFile.size > 5 * 1024 * 1024) {
          return next(Errors.payloadTooLarge('jobDescriptionFile exceeds the 5 MB limit.'));
        }

        const wantStream =
          req.query.stream === 'true' ||
          (req.header('Accept') || '').includes('text/event-stream');
        const wantAsync = req.query.async === 'true';

        // Demo account guard: no cross-session resumeId reuse & strictly 1 active run at a time
        const isDemo = isDemoUser(req.user);
        let releaseDemoLock: (() => void) | null = null;
        if (isDemo) {
          if (resumeId) {
            return next(
              Errors.forbidden(
                'DEMO_HISTORY_DISABLED',
                'Saved resume library is not available on the demo account. Upload a resume file directly or create a free account.',
              ),
            );
          }
          if (await isDemoGenerationBusy(store, req.user!)) {
            return next(
              Errors.conflict(
                'DEMO_BUSY',
                'The demo account can only run one resume optimization at a time. Please wait for the current run to finish, or create a free account for your own private workspace.',
              ),
            );
          }
          releaseDemoLock = acquireDemoRunLock();
        }

        // Check Idempotency-Key cache for synchronous JSON calls
        const idempotencyKey = req.header('Idempotency-Key');
        if (!wantStream && !wantAsync && idempotencyKey && !isDemo) {
          const cached = await idempotency.get(req.user!._id!, idempotencyKey);
          if (cached) {
            res.setHeader('X-Idempotent-Replay', 'true');
            res.json(cached);
            return;
          }
        }

        if (wantAsync) {
          const genId = generatePublicId('gen');
          try {
            await store.generationHistory.insertOne({
              publicId: genId,
              userId: req.user!._id!,
              status: 'processing',
              cloudflareModel: config.aiMockMode
                ? 'mock-local'
                : process.env.CLOUDFLARE_AI_MODEL || '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
              requestId: req.requestId || '',
              createdAt: new Date(),
            });
          } catch (err) {
            releaseDemoLock?.();
            throw err;
          }

          void runGenerationPipeline(config, store, {
            user: req.user!,
            requestId: req.requestId || '',
            resumeId: resumeId || undefined,
            resumeFile: !resumeId ? resumeFile : undefined,
            jobDescriptionText: jobDescriptionText || undefined,
            jobDescriptionFile: !jobDescriptionText ? jdFile : undefined,
            companyName,
            jobTitle,
            template,
            density,
            userSupplement,
            existingHistoryId: genId,
          })
            .catch((err) => {
              console.error(`[backend] Async generation ${genId} failed:`, err);
            })
            .finally(() => {
              releaseDemoLock?.();
            });

          res.status(202).json({
            success: true,
            generationId: genId,
            status: 'processing',
            pollUrl: `${config.publicBaseUrl}/api/generation/${genId}`,
          });
          return;
        }

        if (wantStream) {
          res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache');
          res.setHeader('Connection', 'keep-alive');
          res.flushHeaders?.();

          const sendEvent = (event: string, data: unknown) => {
            res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
          };

          try {
            const result = await runGenerationPipeline(config, store, {
              user: req.user!,
              requestId: req.requestId || '',
              resumeId: resumeId || undefined,
              resumeFile: !resumeId ? resumeFile : undefined,
              jobDescriptionText: jobDescriptionText || undefined,
              jobDescriptionFile: !jobDescriptionText ? jdFile : undefined,
              companyName,
              jobTitle,
              template,
              density,
              userSupplement,
              onStage: (stage, message) => sendEvent('stage', { stage, message }),
            });
            sendEvent('complete', result);
          } catch (err) {
            const payload =
              err instanceof AppError
                ? err.toEnvelope()
                : Errors.internal(err instanceof Error ? err.message : 'Pipeline failed.').toEnvelope();
            sendEvent('error', payload);
          } finally {
            releaseDemoLock?.();
            res.end();
          }
          return;
        }

        try {
          const result = await runGenerationPipeline(config, store, {
            user: req.user!,
            requestId: req.requestId || '',
            resumeId: resumeId || undefined,
            resumeFile: !resumeId ? resumeFile : undefined,
            jobDescriptionText: jobDescriptionText || undefined,
            jobDescriptionFile: !jobDescriptionText ? jdFile : undefined,
            companyName,
            jobTitle,
            template,
            density,
            userSupplement,
          });

          if (idempotencyKey && !isDemo) {
            await idempotency.set(req.user!._id!, idempotencyKey, result);
          }

          res.json(result);
        } finally {
          releaseDemoLock?.();
        }
      } catch (err) {
        next(err);
      }
    },
  );

  // GET /api/resume/download/:generatedResumeId
  router.get(
    '/resume/download/:generatedResumeId',
    requireAuth,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const id = String(req.params.generatedResumeId || '');
        const rawFormat = String(req.query.format || 'pdf').toLowerCase();
        const format = rawFormat === 'html' ? 'html' : rawFormat === 'docx' ? 'docx' : 'pdf';
        const doc = await store.generatedResumes.findOne(buildIdFilter(id, req.user!._id!));
        if (!doc) {
          return next(Errors.notFound('GENERATED_RESUME_NOT_FOUND', 'Generated resume not found.'));
        }

        const safeName = `${doc.companyName}_${doc.jobTitle}`
          .replace(/[^a-z0-9_-]+/gi, '_')
          .replace(/^_+|_+$/g, '')
          .slice(0, 60) || 'optimized-resume';

        if (format === 'docx') {
          const resumeObj = (doc.optimizedResumeJson?.resume || {}) as Record<string, unknown>;
          const docxBuffer = await generateResumeDocx(resumeObj, doc.template);
          res.setHeader(
            'Content-Type',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          );
          res.setHeader('Content-Disposition', `attachment; filename="${safeName}.docx"`);
          res.setHeader('Content-Length', String(docxBuffer.length));
          res.send(docxBuffer);
          return;
        }

        if (format === 'html') {
          if (!doc.html) {
            return next(Errors.conflict('GENERATION_IN_PROGRESS', 'HTML artifact not available yet.'));
          }
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.setHeader('Content-Disposition', `inline; filename="${safeName}.html"`);
          res.send(doc.html);
          return;
        }

        if (!doc.pdfStorageKey) {
          return next(Errors.conflict('GENERATION_IN_PROGRESS', 'PDF artifact not available yet.'));
        }
        const provider = doc.pdfUrl?.includes('.r2.') ? 'cloudflare-r2' : undefined;
        const file = await storage.download('generated_pdfs', doc.pdfStorageKey, provider);
        if (!file) {
          return next(Errors.notFound('GENERATED_RESUME_NOT_FOUND', 'PDF binary not found in storage.'));
        }

        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}.pdf"`);
        res.setHeader('Content-Length', String(file.buffer.length));
        res.send(file.buffer);
      } catch (err) {
        next(err);
      }
    },
  );

  // GET /api/generated-resume/:generatedResumeId/original-file
  // Streams the original uploaded resume (PDF/image inline) or returns extracted text when ?asText=true
  router.get(
    '/generated-resume/:generatedResumeId/original-file',
    requireAuth,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const id = String(req.params.generatedResumeId || '');
        const doc = await store.generatedResumes.findOne(buildIdFilter(id, req.user!._id!));
        if (!doc) {
          return next(Errors.notFound('GENERATED_RESUME_NOT_FOUND', 'Generated resume not found.'));
        }

        const resumeDoc = await store.resumes.findOne({ _id: doc.resumeId, userId: req.user!._id! });
        if (!resumeDoc) {
          return next(Errors.notFound('RESUME_NOT_FOUND', 'Original source resume was not found.'));
        }

        const fileType = (resumeDoc.fileType || '').toLowerCase();
        const fileName = resumeDoc.originalFileName || `original.${fileType || 'pdf'}`;
        const raw = (resumeDoc.parserResponse?.raw || {}) as Record<string, unknown>;
        const rawText = typeof raw.text === 'string' ? raw.text : '';

        if (req.query.asText === 'true') {
          res.json({
            success: true,
            fileName,
            fileType,
            rawText,
          });
          return;
        }

        const ref = resumeDoc.originalFile;
        if (!ref?.storageKey) {
          return next(Errors.notFound('ORIGINAL_FILE_NOT_FOUND', 'Original file binary is not stored.'));
        }

        const downloaded = await storage.download('uploads', ref.storageKey, ref.storageProvider);
        if (!downloaded) {
          return next(Errors.notFound('ORIGINAL_FILE_NOT_FOUND', 'Original file binary could not be retrieved.'));
        }

        const mimeByType: Record<string, string> = {
          pdf: 'application/pdf',
          png: 'image/png',
          jpg: 'image/jpeg',
          jpeg: 'image/jpeg',
          jfif: 'image/jpeg',
          txt: 'text/plain; charset=utf-8',
          doc: 'application/msword',
          docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        };
        const contentType = mimeByType[fileType] || downloaded.contentType || 'application/octet-stream';
        const safeName = fileName.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 120) || 'original_resume';
        const inlineSafe = fileType === 'pdf' || fileType === 'png' || fileType === 'jpg' || fileType === 'jpeg' || fileType === 'jfif' || fileType === 'txt';

        res.setHeader('Content-Type', contentType);
        res.setHeader('Content-Disposition', `${inlineSafe ? 'inline' : 'attachment'}; filename="${safeName}"`);
        res.setHeader('X-Original-File-Name', safeName);
        res.setHeader('X-Original-File-Type', fileType || 'unknown');
        res.setHeader('Content-Length', String(downloaded.buffer.length));
        res.send(downloaded.buffer);
      } catch (err) {
        next(err);
      }
    },
  );

  // GET /api/generated-resume/:generatedResumeId
  router.get(
    '/generated-resume/:generatedResumeId',
    requireAuth,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const id = String(req.params.generatedResumeId || '');
        const doc = await store.generatedResumes.findOne(buildIdFilter(id, req.user!._id!));
        if (!doc) {
          return next(Errors.notFound('GENERATED_RESUME_NOT_FOUND', 'Generated resume not found.'));
        }

        res.json({
          success: true,
          generatedResume: formatGeneratedResumeDetail(doc, config.publicBaseUrl),
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/generated-resume/:generatedResumeId/improve
  router.post(
    '/generated-resume/:generatedResumeId/improve',
    requireAuth,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const id = String(req.params.generatedResumeId || '');
        const parsed = improveRequestSchema.safeParse(req.body || {});
        if (!parsed.success) {
          return next(
            Errors.validationFailed(
              'INVALID_REQUEST',
              parsed.error.issues[0]?.message || 'Invalid improvement request.',
            ),
          );
        }

        const result = await applyImprovementsAndGeneratePdf(config, store, {
          user: req.user!,
          generatedResumeId: id,
          selectedDirectives: parsed.data.selectedDirectives,
          keywordsBySection: parsed.data.keywordsBySection,
          customNotes: parsed.data.customNotes,
          template: parsed.data.template,
          density: parsed.data.density,
        });

        res.json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/generated-resume/:generatedResumeId/rerender (inline editor <2s re-render)
  router.post(
    '/generated-resume/:generatedResumeId/rerender',
    requireAuth,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const id = String(req.params.generatedResumeId || '');
        const parsed = rerenderRequestSchema.safeParse(req.body || {});
        if (!parsed.success) {
          return next(
            Errors.validationFailed(
              'INVALID_REQUEST',
              parsed.error.issues[0]?.message || 'Invalid rerender request.',
            ),
          );
        }

        const result = await rerenderEditedResume(config, store, {
          user: req.user!,
          generatedResumeId: id,
          resume: parsed.data.resume,
          template: parsed.data.template,
          density: parsed.data.density,
        });

        res.json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/generated-resume/:generatedResumeId/compact (1-page fit helper)
  router.post(
    '/generated-resume/:generatedResumeId/compact',
    requireAuth,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const id = String(req.params.generatedResumeId || '');
        const result = await rerenderEditedResume(config, store, {
          user: req.user!,
          generatedResumeId: id,
          density: 'compact',
        });
        res.json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/generated-resume/:generatedResumeId/cover-letter
  router.post(
    '/generated-resume/:generatedResumeId/cover-letter',
    requireAuth,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const id = String(req.params.generatedResumeId || '');
        const parsed = coverLetterSchema.safeParse(req.body || {});
        if (!parsed.success) {
          return next(Errors.validationFailed('INVALID_REQUEST', 'Invalid cover letter options.'));
        }

        const result = await generateCoverLetterPackage(config, store, {
          user: req.user!,
          generatedResumeId: id,
          recipientName: parsed.data.recipientName,
          tone: parsed.data.tone,
        });
        res.json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  // DELETE /api/generated-resume/:generatedResumeId
  router.delete(
    '/generated-resume/:generatedResumeId',
    requireAuth,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        if (isDemoUser(req.user)) {
          return next(
            Errors.forbidden(
              'DEMO_HISTORY_DISABLED',
              'History management is disabled on the demo account.',
            ),
          );
        }
        const id = String(req.params.generatedResumeId || '');
        const doc = await store.generatedResumes.findOne(buildIdFilter(id, req.user!._id!));
        if (!doc) {
          return next(Errors.notFound('GENERATED_RESUME_NOT_FOUND', 'Generated resume not found.'));
        }

        if (doc.pdfStorageKey) {
          await storage.remove('generated_pdfs', doc.pdfStorageKey);
        }
        await store.generatedResumes.deleteOne({ _id: doc._id });

        res.json({
          success: true,
          message: 'Generated resume deleted successfully.',
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // GET /api/generation/history
  router.get('/generation/history', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const page = Math.max(1, Number(req.query.page || 1) || 1);
      const limit = Math.min(100, Math.max(1, Number(req.query.limit || 10) || 10));

      if (isDemoUser(req.user)) {
        res.json({
          success: true,
          demoNotice:
            'History is not available on the demo account. Create a free account to store your tailored resumes privately.',
          data: [],
          pagination: {
            page,
            limit,
            total: 0,
            totalPages: 1,
            hasNextPage: false,
            hasPreviousPage: false,
          },
        });
        return;
      }

      const sortOrder = req.query.sort === 'createdAt_asc' ? 1 : -1;
      const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';

      const filter: Record<string, unknown> = { userId: req.user!._id! };
      if (status) filter.status = status;

      const [total, runs] = await Promise.all([
        store.generationHistory.countDocuments(filter),
        store.generationHistory
          .find(filter)
          .sort({ createdAt: sortOrder })
          .skip((page - 1) * limit)
          .limit(limit)
          .toArray(),
      ]);

      const grIds = runs.map((r) => r.generatedResumeId).filter(Boolean);
      const generatedDocs = grIds.length
        ? await store.generatedResumes
            .find({ userId: req.user!._id!, _id: { $in: grIds as NonNullable<typeof grIds[number]>[] } })
            .project({ html: 0, optimizedResumeJson: 0 })
            .toArray()
        : [];
      const grMap = new Map(generatedDocs.map((g) => [g._id!.toHexString(), g]));

      const totalPages = Math.max(1, Math.ceil(total / limit));
      res.json({
        success: true,
        data: runs.map((run) => {
          const gr = run.generatedResumeId ? grMap.get(run.generatedResumeId.toHexString()) : undefined;
          return {
            id: run.publicId,
            status: run.status,
            processingTime: run.processingTime ? `${(run.processingTime / 1000).toFixed(1)}s` : null,
            tokensUsed: run.tokensUsed || null,
            cloudflareModel: run.cloudflareModel || null,
            generatedResumeId: gr?.publicId || null,
            companyName: gr?.companyName || null,
            jobTitle: gr?.jobTitle || null,
            template: gr?.template || null,
            atsScore: gr?.atsScore ?? null,
            pageCount: gr?.pageCount ?? null,
            missingKeywords: gr?.keywordMatch?.missingKeywords?.slice(0, 8) || [],
            downloadUrl: gr ? `${config.publicBaseUrl}/api/resume/download/${gr.publicId}` : null,
            error: run.error || null,
            createdAt: run.createdAt.toISOString(),
          };
        }),
        pagination: {
          page,
          limit,
          total,
          totalPages,
          hasNextPage: page < totalPages,
          hasPreviousPage: page > 1,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  // GET /api/generation/:generationId
  router.get('/generation/:generationId', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const id = String(req.params.generationId || '');
      const run = await store.generationHistory.findOne(buildIdFilter(id, req.user!._id!));
      if (!run) {
        return next(Errors.notFound('GENERATION_NOT_FOUND', 'Generation record not found.'));
      }

      const gr = run.generatedResumeId
        ? await store.generatedResumes.findOne({ _id: run.generatedResumeId, userId: req.user!._id! })
        : null;

      res.json({
        success: true,
        generation: {
          id: run.publicId,
          status: run.status,
          processingTime: run.processingTime ? `${(run.processingTime / 1000).toFixed(1)}s` : null,
          tokensUsed: run.tokensUsed || null,
          error: run.error || null,
          createdAt: run.createdAt.toISOString(),
          generatedResume: gr ? formatGeneratedResumeDetail(gr, config.publicBaseUrl) : null,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
