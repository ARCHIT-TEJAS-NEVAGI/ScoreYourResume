import crypto from 'node:crypto';
import { ObjectId } from 'mongodb';

export type IdPrefix = 'user' | 'res' | 'jd' | 'gr' | 'gen';

/**
 * Generates contract-compliant URL-safe prefixed IDs matching `^<prefix>_[a-z0-9]{16,}$`.
 */
export function generatePublicId(prefix: IdPrefix): string {
  return `${prefix}_${crypto.randomBytes(10).toString('hex')}`;
}

export function tryObjectId(value: string): ObjectId | null {
  return ObjectId.isValid(value) && /^[a-f0-9]{24}$/i.test(value)
    ? new ObjectId(value)
    : null;
}

export function buildIdFilter(
  id: string,
  userId?: ObjectId,
): Record<string, unknown> {
  const oid = tryObjectId(id);
  const idMatch = oid ? { $or: [{ publicId: id }, { _id: oid }] } : { publicId: id };
  if (!userId) return idMatch;
  return { $and: [{ userId }, idMatch] };
}
