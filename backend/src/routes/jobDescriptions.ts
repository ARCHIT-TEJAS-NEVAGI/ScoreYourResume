import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import type { Config } from '../config.js';
import type { MongoStore } from '../db/mongo.js';
import { Errors } from '../errors.js';
import { createAuthMiddleware, type AuthenticatedRequest } from '../middleware/auth.js';
import { callParserJobDescription } from '../services/clients.js';
import { ScrapeError, scrapeJobPostingFromUrl } from '../services/jdScraper.js';
import {
  AutoFindConfigError,
  autoFindJobDescription,
  type AutoFindEmploymentType,
  type AutoFindExperience,
  type AutoFindPostedWithin,
  type AutoFindWorkMode,
} from '../services/tavilyJdFinder.js';
import type { JobDescriptionDoc } from '../types.js';
import { isDemoUser } from '../utils/demo.js';
import { generatePublicId } from '../utils/ids.js';

const ALLOWED_JD_EXTS = new Set(['pdf', 'docx', 'doc', 'txt', 'png', 'jpg', 'jpeg', 'jfif']);

export function createJobDescriptionsRouter(config: Config, store: MongoStore): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(config, store);
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 },
  });

  router.post(
    '/upload',
    requireAuth,
    upload.single('file'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
        const hasFile = Boolean(req.file);
        const hasText = Boolean(text);

        if (hasFile && hasText) {
          return next(
            Errors.validationFailed(
              'MUTUALLY_EXCLUSIVE_FIELDS',
              'Fields "file" and "text" are mutually exclusive.',
            ),
          );
        }
        if (!hasFile && !hasText) {
          return next(Errors.invalidRequest('Provide a "file" or "text" field.'));
        }

        if (hasText && (text.length < 20 || text.length > 50_000)) {
          return next(
            Errors.validationFailed(
              'INVALID_REQUEST',
              'Job description text must be between 20 and 50,000 characters.',
            ),
          );
        }

        const start = Date.now();
        let fileBuffer: Buffer;
        let fileName: string;
        let mimeType: string;

        if (req.file) {
          const ext = path.extname(req.file.originalname).toLowerCase().replace(/^\./, '');
          if (!ALLOWED_JD_EXTS.has(ext)) {
            return next(
              Errors.validationFailed(
                'UNSUPPORTED_FILE_TYPE',
                `File type "${ext || 'unknown'}" is not supported.`,
              ),
            );
          }
          fileBuffer = req.file.buffer;
          fileName = req.file.originalname;
          mimeType = req.file.mimetype;
        } else {
          fileBuffer = Buffer.from(text, 'utf8');
          fileName = 'job_description.txt';
          mimeType = 'text/plain';
        }

        const parsed = await callParserJobDescription(config, fileBuffer, fileName, mimeType);
        const storageRef = req.file
          ? await store.uploadFile('uploads', fileName, fileBuffer, mimeType, {
              userId: req.user!._id!.toHexString(),
              kind: 'job_description',
            })
          : undefined;

        const now = new Date();
        const jdDoc: JobDescriptionDoc = {
          publicId: generatePublicId('jd'),
          userId: req.user!._id!,
          ...(storageRef ? { originalFile: storageRef, originalFileName: fileName.slice(0, 255) } : {}),
          jobDescriptionText: parsed.text || text,
          parserResponse: {
            provider: 'python_parser',
            model: 'rules-v1',
            raw: parsed as unknown as Record<string, unknown>,
            parsedAt: now,
            processingTimeMs: Date.now() - start,
          },
          uploadedAt: now,
          updatedAt: now,
        };

        const insert = await store.jobDescriptions.insertOne(jdDoc);
        jdDoc._id = insert.insertedId;

        res.status(201).json({
          success: true,
          jobDescription: {
            id: jdDoc.publicId,
            userId: req.user!.publicId,
            source: req.file ? 'file' : 'text',
            fileName: req.file ? fileName : null,
            fileType: parsed.fileType,
            rawText: jdDoc.jobDescriptionText,
            parsed: parsed.data,
            language: 'en',
            createdAt: jdDoc.uploadedAt.toISOString(),
          },
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // POST /api/job-description/import-url — scrapes job posting metadata & clean text from a public URL
  router.post('/import-url', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      if (!rawUrl) {
        return next(Errors.invalidRequest('Field "url" is required.'));
      }
      if (rawUrl.length > 2048) {
        return next(Errors.invalidRequest('URL is too long.'));
      }

      const scraped = await scrapeJobPostingFromUrl(rawUrl);
      res.json({
        success: true,
        jobPosting: scraped,
      });
    } catch (err) {
      if (err instanceof ScrapeError) {
        const statusErr =
          err.status === 400
            ? Errors.invalidRequest(err.message)
            : Errors.validationFailed(err.code, err.message);
        return next(statusErr);
      }
      next(err);
    }
  });

  // POST /api/job-description/auto-find — searches Tavily for a public JD by company + role
  // and scrapes the best scrapable result through the SSRF-safe scraper.
  router.post('/auto-find', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      if (isDemoUser(req.user)) {
        return next(
          Errors.forbidden(
            'DEMO_AUTO_FIND_LOCKED',
            'Auto-Find JD is available only for registered accounts. Create a free account to unlock automatic job description search — or use Paste Text, Upload File, or Import Link.',
          ),
        );
      }

      const companyName =
        typeof req.body?.companyName === 'string' ? req.body.companyName.trim() : '';
      const jobTitle = typeof req.body?.jobTitle === 'string' ? req.body.jobTitle.trim() : '';
      if (!companyName || !jobTitle) {
        return next(
          Errors.invalidRequest('Both "companyName" and "jobTitle" are required for Auto-Find.'),
        );
      }
      if (companyName.length > 160 || jobTitle.length > 160) {
        return next(Errors.invalidRequest('Company name and job title must be under 160 characters.'));
      }

      const ALLOWED_WORK_MODES = new Set(['', 'remote', 'hybrid', 'onsite']);
      const ALLOWED_EXPERIENCE = new Set(['', 'fresher', 'entry', 'mid', 'senior', 'lead']);
      const ALLOWED_EMP_TYPES = new Set(['', 'full-time', 'part-time', 'contract', 'internship']);
      const ALLOWED_POSTED = new Set(['', 'day', 'week', 'month']);

      const rawWorkMode = typeof req.body?.workMode === 'string' ? req.body.workMode.trim().toLowerCase() : '';
      const rawExp = typeof req.body?.experienceLevel === 'string' ? req.body.experienceLevel.trim().toLowerCase() : '';
      const rawEmp = typeof req.body?.employmentType === 'string' ? req.body.employmentType.trim().toLowerCase() : '';
      const rawPosted = typeof req.body?.postedWithin === 'string' ? req.body.postedWithin.trim().toLowerCase() : '';
      const location = typeof req.body?.location === 'string' ? req.body.location.trim().slice(0, 120) : '';
      const exactCompanyMatch = req.body?.exactCompanyMatch !== false;

      const result = await autoFindJobDescription({
        companyName,
        jobTitle,
        tavilyApiKey: config.tavilyApiKey,
        filters: {
          location,
          workMode: (ALLOWED_WORK_MODES.has(rawWorkMode) ? rawWorkMode : '') as AutoFindWorkMode,
          experienceLevel: (ALLOWED_EXPERIENCE.has(rawExp) ? rawExp : '') as AutoFindExperience,
          employmentType: (ALLOWED_EMP_TYPES.has(rawEmp) ? rawEmp : '') as AutoFindEmploymentType,
          postedWithin: (ALLOWED_POSTED.has(rawPosted) ? rawPosted : '') as AutoFindPostedWithin,
          exactCompanyMatch,
        },
      });

      res.json({
        success: true,
        ...result,
      });
    } catch (err) {
      if (err instanceof AutoFindConfigError) {
        return res.status(503).json({
          success: false,
          error: {
            code: 'AUTO_FIND_UNAVAILABLE',
            message: err.message,
          },
        });
      }
      next(err);
    }
  });

  return router;
}
