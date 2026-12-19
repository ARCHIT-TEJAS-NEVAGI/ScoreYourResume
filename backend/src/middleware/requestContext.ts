import crypto from 'node:crypto';
import type { NextFunction, Response } from 'express';
import type { AuthenticatedRequest } from './auth.js';

export function requestContext(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
) {
  const incoming = req.header('X-Request-Id');
  const requestId = incoming && incoming.trim() ? incoming.trim() : crypto.randomUUID();
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
}
