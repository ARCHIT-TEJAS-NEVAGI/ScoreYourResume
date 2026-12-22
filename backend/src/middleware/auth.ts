import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { Config } from '../config.js';
import type { MongoStore } from '../db/mongo.js';
import { Errors } from '../errors.js';
import type { UserDoc } from '../types.js';
import { buildIdFilter } from '../utils/ids.js';

export interface AuthenticatedRequest extends Request {
  user?: UserDoc;
  requestId?: string;
}

export interface TokenPayload {
  sub: string;
  email: string;
  type: 'access' | 'refresh';
}

export function issueTokens(
  user: UserDoc,
  config: Config,
): { accessToken: string; refreshToken: string; expiresIn: number } {
  const expiresIn = 7200; // 2 hours (reduces mid-session expiries during tailoring & cold starts)
  const accessToken = jwt.sign(
    { sub: user.publicId, email: user.email, type: 'access' } satisfies TokenPayload,
    config.jwtAccessSecret,
    { expiresIn },
  );
  const refreshToken = jwt.sign(
    { sub: user.publicId, email: user.email, type: 'refresh' } satisfies TokenPayload,
    config.jwtRefreshSecret,
    { expiresIn: '30d' },
  );
  return { accessToken, refreshToken, expiresIn };
}

export function createAuthMiddleware(config: Config, store: MongoStore) {
  return async (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return next(Errors.unauthorized('Authentication required.'));
      }
      const token = authHeader.slice('Bearer '.length).trim();
      if (!token) {
        return next(Errors.unauthorized('Authentication required.'));
      }

      let decoded: TokenPayload;
      try {
        decoded = jwt.verify(token, config.jwtAccessSecret) as TokenPayload;
      } catch {
        return next(Errors.unauthorized('Invalid or expired access token.'));
      }

      if (decoded.type !== 'access' || !decoded.sub) {
        return next(Errors.unauthorized('Invalid token type.'));
      }

      const user = await store.users.findOne(buildIdFilter(decoded.sub));
      if (!user) {
        return next(Errors.unauthorized('User session not found.'));
      }

      req.user = user;
      next();
    } catch (err) {
      next(err);
    }
  };
}
