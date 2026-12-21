import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import multer from 'multer';
import type { Config } from './config.js';
import type { MongoStore } from './db/mongo.js';
import { AppError, Errors } from './errors.js';
import { requestContext } from './middleware/requestContext.js';
import { createAnalyticsRouter } from './routes/analytics.js';
import { createAuthRouter } from './routes/auth.js';
import { createGenerationRouter } from './routes/generation.js';
import { createJobDescriptionsRouter } from './routes/jobDescriptions.js';
import { createResumesRouter } from './routes/resumes.js';

export function createApp(config: Config, store: MongoStore) {
  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      frameguard: { action: 'deny' },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      noSniff: true,
    }),
  );
  app.use(
    cors({
      origin:
        config.corsOrigins.length > 0
          ? config.corsOrigins
          : config.nodeEnv === 'production'
            ? false
            : true,
      credentials: true,
      exposedHeaders: ['X-Original-File-Name', 'X-Original-File-Type', 'X-PDF-Page-Count'],
    }),
  );
  app.use(cookieParser());
  app.use(express.json({ limit: '2mb' }));
  app.use(requestContext);

  app.use(
    '/api',
    rateLimit({
      windowMs: 60 * 1000,
      max: 120,
      standardHeaders: true,
      legacyHeaders: false,
      handler: (_req, res) => {
        res
          .status(429)
          .json(new AppError(429, 'RATE_LIMITED', 'Too many requests. Please slow down.').toEnvelope());
      },
    }),
  );

  app.get('/health', async (_req, res) => {
    let mongoOk = false;
    try {
      await store.db.command({ ping: 1 });
      mongoOk = true;
    } catch {
      mongoOk = false;
    }
    res.status(mongoOk ? 200 : 503).json({
      status: mongoOk ? 'ok' : 'degraded',
      service: 'ats-resume-backend',
      version: '1.0.0',
      orchestratorMode: config.orchestratorMode,
      aiMockMode: config.aiMockMode,
      mongodb: mongoOk ? 'connected' : 'disconnected',
    });
  });

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: config.nodeEnv === 'test' ? 1000 : 25,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => {
      res
        .status(429)
        .json(new AppError(429, 'RATE_LIMITED', 'Too many authentication attempts. Please try again later.').toEnvelope());
    },
  });

  app.use('/api/auth/login', authLimiter);
  app.use('/api/auth/register', authLimiter);
  app.use('/api/auth/google', authLimiter);
  app.use('/api/auth/demo', authLimiter);
  app.use('/api/auth', createAuthRouter(config, store));
  app.use('/api/analytics', createAnalyticsRouter(config, store));
  app.use('/api/resume', createResumesRouter(config, store));
  const scraperLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: config.nodeEnv === 'test' ? 1000 : 10,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => {
      res
        .status(429)
        .json(new AppError(429, 'RATE_LIMITED', 'Too many URL import requests. Please wait a minute.').toEnvelope());
    },
  });

  app.use('/api/job-description/import-url', scraperLimiter);
  app.use('/api/job-description/auto-find', scraperLimiter);
  app.use('/api/job-description', createJobDescriptionsRouter(config, store));
  app.use('/api', createGenerationRouter(config, store));

  app.use((_req, _res, next) => {
    next(Errors.notFound('NOT_FOUND', 'Endpoint not found.'));
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      res.status(err.status).json(err.toEnvelope());
      return;
    }
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json(Errors.payloadTooLarge('Uploaded file exceeds maximum allowed size.').toEnvelope());
        return;
      }
      res.status(400).json(Errors.invalidRequest(err.message).toEnvelope());
      return;
    }
    console.error('[backend] Unhandled error:', err);
    res.status(500).json(Errors.internal().toEnvelope());
  });

  return app;
}
