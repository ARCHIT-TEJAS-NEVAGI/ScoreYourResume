import crypto from 'node:crypto';
import { Router, type Response } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import type { Config } from '../config.js';
import type { MongoStore } from '../db/mongo.js';
import { Errors } from '../errors.js';
import { createAuthMiddleware, issueTokens, type AuthenticatedRequest, type TokenPayload } from '../middleware/auth.js';
import type { UserDoc } from '../types.js';
import { DEMO_USER_EMAIL, isDemoUser } from '../utils/demo.js';
import { buildIdFilter, generatePublicId } from '../utils/ids.js';
import { hashPassword, verifyPassword } from '../utils/password.js';

const registerSchema = z.object({
  name: z.string().trim().min(1, 'Name is required.').max(200),
  email: z.string().trim().email('Valid email is required.').max(320),
  password: z.string().min(6, 'Password must be at least 6 characters.').max(128),
});

const loginSchema = z.object({
  email: z.string().trim().email('Valid email is required.'),
  password: z.string().min(1, 'Password is required.'),
});

function formatUser(user: UserDoc) {
  return {
    id: user.publicId,
    email: user.email,
    name: user.name,
    picture: user.profilePicture || '',
    plan: user.plan || 'free',
    isDemo: isDemoUser(user),
    settings: user.settings || {
      defaultTemplate: 'classic',
      theme: 'light',
      defaultAtsTarget: 85,
      emailNotifications: true,
    },
    createdAt: user.createdAt.toISOString(),
  };
}

function setRefreshCookie(res: Response, refreshToken: string, config: Config) {
  const isProd = config.nodeEnv === 'production';
  res.cookie('refresh_token', refreshToken, {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? 'none' : 'lax',
    // CHIPS (Partitioned) allows the cross-site refresh cookie between Vercel and Render
    // even when third-party cookies are restricted in Chrome.
    ...(isProd ? { partitioned: true } : {}),
    maxAge: 30 * 24 * 60 * 60 * 1000,
    path: '/',
  });
}

export function createAuthRouter(config: Config, store: MongoStore): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(config, store);

  router.post('/register', async (req, res, next) => {
    try {
      const parsed = registerSchema.safeParse(req.body);
      if (!parsed.success) {
        return next(
          Errors.validationFailed(
            'INVALID_REQUEST',
            parsed.error.issues[0]?.message || 'Invalid registration payload.',
            parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
          ),
        );
      }

      const email = parsed.data.email.toLowerCase();
      if (email === DEMO_USER_EMAIL) {
        return next(Errors.forbidden('RESERVED_EMAIL', 'This email address is reserved and cannot be registered.'));
      }
      const existing = await store.users.findOne({ email });
      if (existing) {
        return next(Errors.conflict('EMAIL_EXISTS', 'An account with this email already exists.'));
      }

      const now = new Date();
      const user: UserDoc = {
        publicId: generatePublicId('user'),
        authProvider: 'local',
        passwordHash: hashPassword(parsed.data.password),
        email,
        name: parsed.data.name,
        profilePicture: '',
        plan: 'free',
        createdAt: now,
        updatedAt: now,
        lastLogin: now,
        settings: {
          defaultTemplate: 'classic',
          theme: 'light',
          defaultAtsTarget: 85,
          emailNotifications: true,
        },
      };

      const insert = await store.users.insertOne(user);
      user._id = insert.insertedId;

      const tokens = issueTokens(user, config);
      setRefreshCookie(res, tokens.refreshToken, config);

      res.status(201).json({
        success: true,
        accessToken: tokens.accessToken,
        expiresIn: tokens.expiresIn,
        isNewUser: true,
        user: formatUser(user),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/login', async (req, res, next) => {
    try {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        return next(
          Errors.validationFailed(
            'INVALID_REQUEST',
            parsed.error.issues[0]?.message || 'Invalid login payload.',
          ),
        );
      }

      const email = parsed.data.email.toLowerCase();
      if (email === DEMO_USER_EMAIL) {
        return next(
          Errors.forbidden(
            'DEMO_LOGIN_ONLY',
            'Use the Demo Account button or register your own personal account.',
          ),
        );
      }
      const user = await store.users.findOne({ email });
      if (!user || !user.passwordHash || !verifyPassword(parsed.data.password, user.passwordHash)) {
        return next(Errors.unauthorized('Invalid email or password.'));
      }

      const now = new Date();
      await store.users.updateOne({ _id: user._id }, { $set: { lastLogin: now, updatedAt: now } });

      const tokens = issueTokens(user, config);
      setRefreshCookie(res, tokens.refreshToken, config);

      res.json({
        success: true,
        accessToken: tokens.accessToken,
        expiresIn: tokens.expiresIn,
        isNewUser: false,
        user: formatUser(user),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/demo', async (_req, res, next) => {
    try {
      if (!config.enableDemoAuth) {
        return next(Errors.notImplemented('DEMO_AUTH_DISABLED', 'Demo login is disabled.'));
      }

      const email = DEMO_USER_EMAIL;
      let user = await store.users.findOne({ email });
      const now = new Date();
      let isNewUser = false;

      if (!user) {
        isNewUser = true;
        const newUser: UserDoc = {
          publicId: generatePublicId('user'),
          authProvider: 'local',
          passwordHash: hashPassword(crypto.randomBytes(32).toString('hex')),
          email,
          name: 'Demo Candidate',
          profilePicture: '',
          plan: 'pro',
          createdAt: now,
          updatedAt: now,
          lastLogin: now,
          settings: {
            defaultTemplate: 'classic',
            theme: 'light',
            defaultAtsTarget: 85,
            emailNotifications: false,
          },
        };
        const insert = await store.users.insertOne(newUser);
        user = { ...newUser, _id: insert.insertedId };
      } else {
        await store.users.updateOne({ _id: user._id }, { $set: { lastLogin: now, updatedAt: now } });
      }

      const tokens = issueTokens(user, config);
      setRefreshCookie(res, tokens.refreshToken, config);

      res.json({
        success: true,
        accessToken: tokens.accessToken,
        expiresIn: tokens.expiresIn,
        isNewUser,
        user: formatUser(user),
      });
    } catch (err) {
      next(err);
    }
  });

  // Public auth capabilities for the frontend (never exposes secrets)
  router.get('/config', (_req, res) => {
    res.json({
      success: true,
      googleClientId: config.googleClientId || null,
      demoAuthEnabled: config.enableDemoAuth,
    });
  });

  router.post('/google', async (req, res, next) => {
    try {
      if (!config.googleClientId) {
        return next(
          Errors.notImplemented(
            'GOOGLE_AUTH_NOT_CONFIGURED',
            'Google OAuth is not configured on this server. Use /api/auth/register or /api/auth/login.',
          ),
        );
      }

      const idToken = typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
      if (!idToken) {
        return next(Errors.invalidRequest('Field "idToken" is required.'));
      }

      const verifyRes = await fetch(
        `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`,
      );
      if (!verifyRes.ok) {
        return next(Errors.unauthorized('Invalid Google ID token.'));
      }

      const claims = (await verifyRes.json()) as Record<string, string>;
      if (
        claims.aud !== config.googleClientId ||
        !claims.email ||
        !claims.sub ||
        claims.email_verified === 'false'
      ) {
        return next(Errors.unauthorized('Google token audience or claims mismatch.'));
      }

      const email = claims.email.toLowerCase();
      const now = new Date();
      let user = await store.users.findOne({ $or: [{ googleId: claims.sub }, { email }] });
      let isNewUser = false;

      if (!user) {
        isNewUser = true;
        const newUser: UserDoc = {
          publicId: generatePublicId('user'),
          googleId: claims.sub,
          authProvider: 'google',
          email,
          name: claims.name || email.split('@')[0] || 'User',
          profilePicture: claims.picture || '',
          plan: 'free',
          createdAt: now,
          updatedAt: now,
          lastLogin: now,
          settings: {
            defaultTemplate: 'classic',
            theme: 'light',
            defaultAtsTarget: 85,
            emailNotifications: true,
          },
        };
        const insert = await store.users.insertOne(newUser);
        user = { ...newUser, _id: insert.insertedId };
      } else {
        const nextPicture = claims.picture || user.profilePicture || '';
        await store.users.updateOne(
          { _id: user._id },
          {
            $set: {
              googleId: claims.sub,
              lastLogin: now,
              updatedAt: now,
              profilePicture: nextPicture,
            },
          },
        );
        user = { ...user, googleId: claims.sub, profilePicture: nextPicture, lastLogin: now, updatedAt: now };
      }

      const tokens = issueTokens(user, config);
      setRefreshCookie(res, tokens.refreshToken, config);

      res.json({
        success: true,
        accessToken: tokens.accessToken,
        expiresIn: tokens.expiresIn,
        isNewUser,
        user: formatUser(user),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/refresh', async (req, res, next) => {
    try {
      const refreshToken = req.cookies?.refresh_token as string | undefined;
      if (!refreshToken) {
        return next(Errors.unauthorized('Refresh token missing.'));
      }

      let decoded: TokenPayload;
      try {
        decoded = jwt.verify(refreshToken, config.jwtRefreshSecret) as TokenPayload;
      } catch {
        return next(Errors.unauthorized('Invalid or expired refresh token.'));
      }

      if (decoded.type !== 'refresh' || !decoded.sub) {
        return next(Errors.unauthorized('Invalid refresh token.'));
      }

      const user = await store.users.findOne(buildIdFilter(decoded.sub));
      if (!user) {
        return next(Errors.unauthorized('User not found.'));
      }

      const tokens = issueTokens(user, config);
      setRefreshCookie(res, tokens.refreshToken, config);

      res.json({
        success: true,
        accessToken: tokens.accessToken,
        expiresIn: tokens.expiresIn,
        user: formatUser(user),
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({
      success: true,
      user: formatUser(req.user!),
    });
  });

  router.patch('/settings', requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const schema = z.object({
        defaultTemplate: z.enum(['classic', 'modern', 'executive', 'minimal', 'technical']).optional(),
        theme: z.enum(['light', 'dark']).optional(),
        defaultAtsTarget: z.number().min(0).max(100).optional(),
        emailNotifications: z.boolean().optional(),
      });
      const parsed = schema.safeParse(req.body || {});
      if (!parsed.success) {
        return next(Errors.validationFailed('INVALID_REQUEST', 'Invalid user settings payload.'));
      }
      const nextSettings = {
        ...(req.user!.settings || {}),
        ...parsed.data,
      };
      await store.users.updateOne(
        { _id: req.user!._id },
        { $set: { settings: nextSettings, updatedAt: new Date() } },
      );
      res.json({ success: true, settings: nextSettings });
    } catch (err) {
      next(err);
    }
  });

  router.post('/logout', (_req, res) => {
    const isProd = config.nodeEnv === 'production';
    res.clearCookie('refresh_token', {
      path: '/',
      httpOnly: true,
      secure: isProd,
      sameSite: isProd ? 'none' : 'lax',
      ...(isProd ? { partitioned: true } : {}),
    });
    res.json({
      success: true,
      message: 'Logged out successfully.',
    });
  });

  return router;
}
