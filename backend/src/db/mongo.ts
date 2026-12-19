import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { Collection, Db, GridFSBucket, MongoClient, ObjectId } from 'mongodb';
import type {
  GeneratedResumeDoc,
  GenerationHistoryDoc,
  JobDescriptionDoc,
  ResumeDoc,
  StorageRef,
  UserDoc,
} from '../types.js';

export class MongoStore {
  public readonly client: MongoClient;
  public readonly db: Db;
  public readonly uploadsBucket: GridFSBucket;
  public readonly pdfsBucket: GridFSBucket;

  public readonly users: Collection<UserDoc>;
  public readonly resumes: Collection<ResumeDoc>;
  public readonly jobDescriptions: Collection<JobDescriptionDoc>;
  public readonly generatedResumes: Collection<GeneratedResumeDoc>;
  public readonly generationHistory: Collection<GenerationHistoryDoc>;

  constructor(client: MongoClient, dbName: string) {
    this.client = client;
    this.db = client.db(dbName);
    this.uploadsBucket = new GridFSBucket(this.db, { bucketName: 'uploads' });
    this.pdfsBucket = new GridFSBucket(this.db, { bucketName: 'generated_pdfs' });

    this.users = this.db.collection<UserDoc>('users');
    this.resumes = this.db.collection<ResumeDoc>('resumes');
    this.jobDescriptions = this.db.collection<JobDescriptionDoc>('job_descriptions');
    this.generatedResumes = this.db.collection<GeneratedResumeDoc>('generated_resumes');
    this.generationHistory = this.db.collection<GenerationHistoryDoc>('generation_history');
  }

  static async connect(uri: string, dbName: string): Promise<MongoStore> {
    if (!uri) {
      throw new Error('MONGODB_URI is required to connect to MongoDB Atlas.');
    }
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10_000 });
    await client.connect();
    const store = new MongoStore(client, dbName);
    await store.ensurePublicIdIndexes();
    return store;
  }

  private async ensurePublicIdIndexes(): Promise<void> {
    await Promise.all([
      this.users.createIndex({ email: 1 }, { unique: true, name: 'uq_users_email' }),
      this.users.createIndex({ publicId: 1 }, { unique: true, sparse: true, name: 'uq_users_publicId' }),
      this.resumes.createIndex({ publicId: 1 }, { unique: true, sparse: true, name: 'uq_resumes_publicId' }),
      this.jobDescriptions.createIndex({ publicId: 1 }, { unique: true, sparse: true, name: 'uq_jd_publicId' }),
      this.generatedResumes.createIndex({ publicId: 1 }, { unique: true, sparse: true, name: 'uq_gr_publicId' }),
      this.generationHistory.createIndex({ publicId: 1 }, { unique: true, sparse: true, name: 'uq_gh_publicId' }),
    ]);
  }

  async uploadFile(
    bucket: 'uploads' | 'generated_pdfs',
    filename: string,
    buffer: Buffer,
    contentType: string,
    metadata: Record<string, unknown> = {},
  ): Promise<StorageRef> {
    const targetBucket = bucket === 'uploads' ? this.uploadsBucket : this.pdfsBucket;
    const checksumSha256 = crypto.createHash('sha256').update(buffer).digest('hex');

    const fileId = await new Promise<ObjectId>((resolve, reject) => {
      const uploadStream = targetBucket.openUploadStream(filename, {
        metadata: { ...metadata, contentType, checksumSha256 },
      });
      uploadStream.on('error', reject);
      uploadStream.on('finish', () => resolve(uploadStream.id as ObjectId));
      Readable.from(buffer).pipe(uploadStream);
    });

    return {
      storageProvider: 'gridfs',
      storageKey: fileId.toHexString(),
      checksumSha256,
    };
  }

  async downloadFile(
    bucket: 'uploads' | 'generated_pdfs',
    storageKey: string,
  ): Promise<{ buffer: Buffer; filename: string; contentType: string } | null> {
    if (!ObjectId.isValid(storageKey)) return null;
    const fileId = new ObjectId(storageKey);
    const targetBucket = bucket === 'uploads' ? this.uploadsBucket : this.pdfsBucket;

    const files = await targetBucket.find({ _id: fileId }).toArray();
    const meta = files[0];
    if (!meta) return null;

    const chunks: Buffer[] = [];
    await new Promise<void>((resolve, reject) => {
      const stream = targetBucket.openDownloadStream(fileId);
      stream.on('data', (chunk: Buffer) => chunks.push(chunk));
      stream.on('error', reject);
      stream.on('end', resolve);
    });

    const metaObj = (meta.metadata as Record<string, unknown> | undefined) || {};
    return {
      buffer: Buffer.concat(chunks),
      filename: meta.filename || 'download.bin',
      contentType: (metaObj.contentType as string) || 'application/octet-stream',
    };
  }

  async deleteFile(bucket: 'uploads' | 'generated_pdfs', storageKey: string): Promise<void> {
    if (!ObjectId.isValid(storageKey)) return;
    const fileId = new ObjectId(storageKey);
    const targetBucket = bucket === 'uploads' ? this.uploadsBucket : this.pdfsBucket;
    try {
      await targetBucket.delete(fileId);
    } catch {
      // File may already be deleted; ignore missing GridFS file errors.
    }
  }

  async close(): Promise<void> {
    await this.client.close();
  }
}
