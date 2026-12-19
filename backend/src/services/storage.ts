import crypto from 'node:crypto';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Config } from '../config.js';
import type { MongoStore } from '../db/mongo.js';
import type { StorageRef } from '../types.js';

export class StorageService {
  private readonly s3: S3Client | null;
  private readonly r2Enabled: boolean;

  constructor(
    private readonly config: Config,
    private readonly store: MongoStore,
  ) {
    this.r2Enabled = Boolean(
      config.r2Endpoint &&
        config.r2Bucket &&
        config.r2AccessKeyId &&
        config.r2SecretAccessKey,
    );
    this.s3 = this.r2Enabled
      ? new S3Client({
          region: 'auto',
          endpoint: config.r2Endpoint,
          credentials: {
            accessKeyId: config.r2AccessKeyId,
            secretAccessKey: config.r2SecretAccessKey,
          },
        })
      : null;
  }

  get activeProvider(): 'cloudflare-r2' | 'gridfs' {
    return this.r2Enabled ? 'cloudflare-r2' : 'gridfs';
  }

  async upload(
    bucket: 'uploads' | 'generated_pdfs',
    filename: string,
    buffer: Buffer,
    contentType: string,
    metadata: Record<string, unknown> = {},
  ): Promise<StorageRef> {
    if (this.s3 && this.r2Enabled) {
      const checksumSha256 = crypto.createHash('sha256').update(buffer).digest('hex');
      const safeFile = filename.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 120);
      const storageKey = `${bucket}/${Date.now()}_${crypto.randomBytes(6).toString('hex')}_${safeFile}`;
      await this.s3.send(
        new PutObjectCommand({
          Bucket: this.config.r2Bucket,
          Key: storageKey,
          Body: buffer,
          ContentType: contentType,
        }),
      );
      const url = this.config.r2PublicBaseUrl
        ? `${this.config.r2PublicBaseUrl}/${storageKey}`
        : await getSignedUrl(
            this.s3,
            new GetObjectCommand({ Bucket: this.config.r2Bucket, Key: storageKey }),
            { expiresIn: 3600 },
          );
      return {
        storageProvider: 'cloudflare-r2',
        storageKey,
        url,
        checksumSha256,
      };
    }

    return this.store.uploadFile(bucket, filename, buffer, contentType, metadata);
  }

  async download(
    bucket: 'uploads' | 'generated_pdfs',
    storageKey: string,
    provider?: string,
  ): Promise<{ buffer: Buffer; filename: string; contentType: string } | null> {
    if (provider === 'cloudflare-r2' && this.s3 && this.r2Enabled) {
      try {
        const res = await this.s3.send(
          new GetObjectCommand({
            Bucket: this.config.r2Bucket,
            Key: storageKey,
          }),
        );
        if (!res.Body) return null;
        const bytes = await res.Body.transformToByteArray();
        return {
          buffer: Buffer.from(bytes),
          filename: storageKey.split('/').pop() || 'download.bin',
          contentType: res.ContentType || 'application/octet-stream',
        };
      } catch {
        return null;
      }
    }

    return this.store.downloadFile(bucket, storageKey);
  }

  async remove(
    bucket: 'uploads' | 'generated_pdfs',
    storageKey: string,
    provider?: string,
  ): Promise<void> {
    if (provider === 'cloudflare-r2' && this.s3 && this.r2Enabled) {
      try {
        await this.s3.send(
          new DeleteObjectCommand({
            Bucket: this.config.r2Bucket,
            Key: storageKey,
          }),
        );
      } catch {
        // Ignore already-deleted R2 object
      }
      return;
    }

    await this.store.deleteFile(bucket, storageKey);
  }
}
