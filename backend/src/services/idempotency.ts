import type { ObjectId } from 'mongodb';
import type { MongoStore } from '../db/mongo.js';

interface IdempotencyRecord {
  userId: ObjectId;
  key: string;
  response: Record<string, unknown>;
  createdAt: Date;
}

export class IdempotencyService {
  private indexed = false;

  constructor(private readonly store: MongoStore) {}

  private collection() {
    return this.store.db.collection<IdempotencyRecord>('idempotency_keys');
  }

  private async ensureIndex() {
    if (this.indexed) return;
    try {
      await this.collection().createIndex(
        { userId: 1, key: 1 },
        { unique: true, name: 'uq_idempotency_user_key' },
      );
      await this.collection().createIndex(
        { createdAt: 1 },
        { expireAfterSeconds: 86_400, name: 'ttl_idempotency_24h' },
      );
      this.indexed = true;
    } catch {
      // Non-fatal in mocked test environments where db.collection is stubbed
      this.indexed = true;
    }
  }

  async get(userId: ObjectId, key: string | undefined): Promise<Record<string, unknown> | null> {
    if (!key || !key.trim()) return null;
    try {
      await this.ensureIndex();
      const hit = await this.collection().findOne({ userId, key: key.trim() });
      return hit ? hit.response : null;
    } catch {
      return null;
    }
  }

  async set(
    userId: ObjectId,
    key: string | undefined,
    response: Record<string, unknown>,
  ): Promise<void> {
    if (!key || !key.trim()) return;
    try {
      await this.ensureIndex();
      await this.collection().updateOne(
        { userId, key: key.trim() },
        { $set: { userId, key: key.trim(), response, createdAt: new Date() } },
        { upsert: true },
      );
    } catch {
      // Non-fatal cache write failure
    }
  }
}
