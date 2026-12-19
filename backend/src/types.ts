import type { ObjectId } from 'mongodb';

export type TemplateKey = 'classic' | 'modern' | 'executive' | 'minimal' | 'technical';
export type DensityKey = 'compact' | 'standard' | 'comfortable';

export interface UserDoc {
  _id?: ObjectId;
  publicId: string;
  googleId?: string;
  authProvider: 'local' | 'google';
  passwordHash?: string;
  email: string;
  name: string;
  profilePicture?: string;
  plan?: 'free' | 'pro';
  createdAt: Date;
  updatedAt: Date;
  lastLogin: Date;
  settings?: {
    defaultTemplate?: TemplateKey;
    theme?: 'light' | 'dark';
    defaultAtsTarget?: number;
    emailNotifications?: boolean;
  };
}

export interface StorageRef {
  storageProvider: 'cloudflare-r2' | 's3' | 'gcs' | 'gridfs';
  storageKey: string;
  url?: string;
  checksumSha256?: string;
}

export interface ParserResponseEnvelope {
  provider?: string;
  model?: string;
  raw: Record<string, unknown>;
  parsedAt?: Date;
  processingTimeMs?: number;
}

export interface ResumeDoc {
  _id?: ObjectId;
  publicId: string;
  userId: ObjectId;
  originalFile: StorageRef;
  originalFileName: string;
  fileType: string;
  fileSize: number;
  parserResponse: ParserResponseEnvelope;
  status?: 'processing' | 'completed' | 'failed';
  uploadedAt: Date;
  updatedAt: Date;
}

export interface JobDescriptionDoc {
  _id?: ObjectId;
  publicId: string;
  userId: ObjectId;
  originalFile?: StorageRef;
  originalFileName?: string;
  jobDescriptionText: string;
  parserResponse: ParserResponseEnvelope;
  uploadedAt: Date;
  updatedAt: Date;
}

export interface GeneratedResumeDoc {
  _id?: ObjectId;
  publicId: string;
  userId: ObjectId;
  resumeId: ObjectId;
  jobDescriptionId: ObjectId;
  companyName: string;
  jobTitle: string;
  companyProfile?: Record<string, unknown>;
  template: TemplateKey;
  density?: DensityKey;
  pageCount?: number;
  wordCount?: number;
  atsScore: number;
  scoreBreakdown?: {
    keywordScore: number;
    formattingScore: number;
    completenessScore: number;
    lengthScore: number;
    actionVerbsScore: number;
  };
  resumeDiff?: Record<string, unknown>;
  coverLetter?: Record<string, unknown>;
  previousAtsScore?: number;
  parentGeneratedResumeId?: string;
  appliedImprovements?: string[];
  appliedKeywords?: string[];
  atsKeywords?: Record<string, unknown>;
  improvementPlan?: Record<string, unknown>;
  keywordMatch?: {
    score: number;
    matchedKeywords: string[];
    missingKeywords: string[];
  };
  keywordDetails?: Array<{
    keyword: string;
    found: boolean;
    required: boolean;
    importance: 'critical' | 'preferred' | 'nice-to-have';
    score: number;
  }>;
  optimizedResumeJson: Record<string, unknown>;
  html?: string;
  pdfStorageKey?: string;
  pdfUrl?: string;
  verificationReport?: {
    status: 'passed' | 'failed' | 'review';
    raw: Record<string, unknown>;
  };
  generatedAt: Date;
}

export interface GenerationHistoryDoc {
  _id?: ObjectId;
  publicId: string;
  userId: ObjectId;
  resumeId?: ObjectId;
  jobDescriptionId?: ObjectId;
  generatedResumeId?: ObjectId;
  processingTime?: number;
  tokensUsed?: {
    input: number;
    output: number;
    total: number;
    estimatedCostUsd: number;
  };
  cloudflareModel?: string;
  status: 'queued' | 'processing' | 'completed' | 'failed' | 'partial';
  error?: Record<string, unknown>;
  requestId?: string;
  createdAt: Date;
}
