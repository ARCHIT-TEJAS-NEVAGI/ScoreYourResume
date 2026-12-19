import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import type { Config } from '../config.js';
import type { MongoStore } from '../db/mongo.js';
import { Errors } from '../errors.js';
import { createAuthMiddleware, type AuthenticatedRequest } from '../middleware/auth.js';
import { callParserResume } from '../services/clients.js';
import { normalizeFileExtension } from '../services/pipeline.js';
import type { ResumeDoc } from '../types.js';
import { isDemoUser } from '../utils/demo.js';
import { buildIdFilter, generatePublicId } from '../utils/ids.js';

const ALLOWED_RESUME_EXTS = new Set(['pdf', 'docx', 'doc', 'txt', 'png', 'jpg', 'jpeg', 'jfif']);

function formatResume(doc: ResumeDoc, userPublicId: string, includeRawText = true) {
  const raw = (doc.parserResponse?.raw || {}) as Record<string, unknown>;
  return {
    id: doc.publicId,
    userId: userPublicId,
    fileName: doc.originalFileName,
    fileType: doc.fileType,
    fileSize: doc.fileSize,
    storageKey: doc.originalFile.storageKey,
    storageProvider: doc.originalFile.storageProvider,
    status: doc.status || 'completed',
    parsedData: raw.data || null,
    ...(includeRawText ? { rawText: (raw.text as string) || null } : {}),
    language: 'en',
    createdAt: doc.uploadedAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

export function createResumesRouter(config: Config, store: MongoStore): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(config, store);
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 },
  });

  router.post(
    '/upload',
    requireAuth,
    upload.single('file'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        if (!req.file) {
          return next(Errors.invalidRequest('Field "file" is required.'));
        }

        const displayName =
          typeof req.body?.fileName === 'string' && req.body.fileName.trim()
            ? req.body.fileName.trim().slice(0, 255)
            : req.file.originalname.slice(0, 255);

        const ext = path.extname(req.file.originalname).toLowerCase().replace(/^\./, '');
        if (!ALLOWED_RESUME_EXTS.has(ext)) {
          return next(
            Errors.validationFailed(
              'UNSUPPORTED_FILE_TYPE',
              `File type "${ext || 'unknown'}" is not supported.`,
            ),
          );
        }

        const start = Date.now();
        const parsed = await callParserResume(
          config,
          req.file.buffer,
          req.file.originalname,
          req.file.mimetype,
        );

        const storageRef = await store.uploadFile(
          'uploads',
          displayName,
          req.file.buffer,
          req.file.mimetype,
          { userId: req.user!._id!.toHexString(), kind: 'resume' },
        );

        const now = new Date();
        const doc: ResumeDoc = {
          publicId: generatePublicId('res'),
          userId: req.user!._id!,
          originalFile: storageRef,
          originalFileName: displayName,
          fileType: normalizeFileExtension(parsed.fileType || ext),
          fileSize: req.file.size,
          parserResponse: {
            provider: 'python_parser',
            model: 'rules-v1',
            raw: parsed as unknown as Record<string, unknown>,
            parsedAt: now,
            processingTimeMs: Date.now() - start,
          },
          status: 'completed',
          uploadedAt: now,
          updatedAt: now,
        };

        const insert = await store.resumes.insertOne(doc);
        doc._id = insert.insertedId;

        res.status(201).json({
          success: true,
          resume: formatResume(doc, req.user!.publicId, true),
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get('/history', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const page = Math.max(1, Number(req.query.page || 1) || 1);
      const limit = Math.min(100, Math.max(1, Number(req.query.limit || 10) || 10));

      if (isDemoUser(req.user)) {
        res.json({
          success: true,
          demoNotice:
            'History is not available on the demo account. Create a free account to save your resumes privately.',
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
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

      const filter: Record<string, unknown> = { userId: req.user!._id! };
      if (search) {
        filter.originalFileName = { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
      }

      const [total, items] = await Promise.all([
        store.resumes.countDocuments(filter),
        store.resumes
          .find(filter)
          .sort({ uploadedAt: sortOrder })
          .skip((page - 1) * limit)
          .limit(limit)
          .toArray(),
      ]);

      const totalPages = Math.max(1, Math.ceil(total / limit));
      res.json({
        success: true,
        data: items.map((doc) => formatResume(doc, req.user!.publicId, false)),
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

  router.get('/:resumeId', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      if (isDemoUser(req.user)) {
        return next(
          Errors.forbidden(
            'DEMO_HISTORY_DISABLED',
            'Saved resume library is not available on the demo account. Create a free account to store resumes privately.',
          ),
        );
      }
      const resumeId = String(req.params.resumeId || '');
      const doc = await store.resumes.findOne(buildIdFilter(resumeId, req.user!._id!));
      if (!doc) {
        return next(Errors.notFound('RESUME_NOT_FOUND', 'Resume not found.'));
      }
      res.json({
        success: true,
        resume: formatResume(doc, req.user!.publicId, true),
      });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/:resumeId', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      if (isDemoUser(req.user)) {
        return next(
          Errors.forbidden(
            'DEMO_HISTORY_DISABLED',
            'History management is disabled on the demo account.',
          ),
        );
      }
      const resumeId = String(req.params.resumeId || '');
      const doc = await store.resumes.findOne(buildIdFilter(resumeId, req.user!._id!));
      if (!doc) {
        return next(Errors.notFound('RESUME_NOT_FOUND', 'Resume not found.'));
      }

      if (doc.originalFile?.storageProvider === 'gridfs' && doc.originalFile.storageKey) {
        await store.deleteFile('uploads', doc.originalFile.storageKey);
      }
      await store.resumes.deleteOne({ _id: doc._id });

      res.json({
        success: true,
        message: 'Resume deleted successfully.',
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
