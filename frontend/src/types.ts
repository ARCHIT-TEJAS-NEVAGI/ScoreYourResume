export type TemplateKey = 'classic' | 'modern' | 'executive' | 'minimal' | 'technical';
export type DensityKey = 'compact' | 'standard' | 'comfortable';

export interface User {
  id: string;
  email: string;
  name: string;
  picture?: string;
  plan: 'free' | 'pro';
  isDemo?: boolean;
  createdAt: string;
}

export interface ResumeItem {
  id: string;
  userId: string;
  fileName: string;
  fileType: string;
  fileSize: number;
  status: string;
  parsedData?: Record<string, unknown> | null;
  rawText?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface KeywordMatchEntry {
  keyword: string;
  found: boolean;
  required: boolean;
  importance: 'critical' | 'preferred' | 'nice-to-have';
  score: number;
}

export interface GenerationSummaryResponse {
  success: true;
  generationId?: string;
  resumeId: string;
  generatedResumeId: string;
  downloadUrl: string;
  atsScore: number;
  summary: string;
  keywordMatch: KeywordMatchEntry[];
  processingTime: string;
  generatedAt: string;
}

export interface VerificationReport {
  status: 'passed' | 'failed' | 'review';
  raw: {
    passed: boolean;
    overallScore?: number;
    truthfulnessScore?: number;
    atsComplianceScore?: number;
    informationRetentionScore?: number;
    hallucinations?: unknown[];
    removedInformation?: unknown[];
    unsupportedKeywords?: unknown[];
    keywordStuffing?: unknown[];
    warnings?: string[];
    recommendations?: string[];
  };
}

export interface SectionKeywordGroup {
  section: 'summary' | 'skills' | 'experience' | 'projects';
  label: string;
  description: string;
  suggestedKeywords: string[];
}

export interface ImprovementSuggestionItem {
  id: string;
  category: 'keywords' | 'impact' | 'structure' | 'summary';
  section: 'summary' | 'skills' | 'experience' | 'projects' | 'general';
  title: string;
  rationale: string;
  actionDirective: string;
  priority: 'high' | 'medium';
}

export interface ImprovementPlan {
  highLevelKeywordsBySection: SectionKeywordGroup[];
  suggestions: ImprovementSuggestionItem[];
  recommendedActionVerbs: string[];
}

export interface ScoreBreakdown {
  keywordScore: number;
  formattingScore: number;
  completenessScore: number;
  lengthScore: number;
  actionVerbsScore: number;
}

export interface ResumeDiff {
  summary: {
    before: string;
    after: string;
    changed: boolean;
  };
  skills: {
    before: string[];
    after: string[];
    added: string[];
    retained: string[];
  };
  experience: Array<{
    role: string;
    company: string;
    originalBullets: string[];
    optimizedBullets: string[];
    addedKeywords: string[];
  }>;
}

export interface CoverLetterData {
  subjectLine: string;
  recipientName: string;
  paragraphs: string[];
  recruiterOutreachMessage: string;
  closing: string;
  html?: string;
  pdfBase64?: string;
}

export interface CompanyProfile {
  name: string;
  title: string;
  description: string;
  summary: string;
  sourceUrl: string | null;
  researched: boolean;
  focusKeywords: string[];
}

export interface SemanticMatchEntry {
  keyword: string;
  matched: boolean;
  matchType: 'exact' | 'synonym' | 'semantic' | 'missing';
  matchedVia: string | null;
  similarity: number;
}

export interface SemanticStats {
  exactCount: number;
  synonymCount: number;
  semanticCount: number;
  missingCount: number;
}

export interface PreCheckQuestion {
  id: string;
  category: 'contact' | 'impact' | 'experience' | 'credentials' | 'extras' | 'role_fit';
  priority: 'high' | 'medium' | 'optional';
  title: string;
  question: string;
  placeholder: string;
  inputType: 'text' | 'textarea';
  suggestedValues?: string[];
}

export interface ResumePreCheckResult {
  completenessPercent: number;
  presentSections: string[];
  missingCount: number;
  questions: PreCheckQuestion[];
  naHint: string;
}

export interface ScrapedJobPosting {
  url: string;
  source: 'greenhouse-api' | 'lever-api' | 'ashby-api' | 'json-ld' | 'html-content';
  companyName: string;
  jobTitle: string;
  location: string;
  descriptionText: string;
  charCount: number;
}

export interface AutoFindFilters {
  location?: string;
  workMode?: '' | 'remote' | 'hybrid' | 'onsite';
  experienceLevel?: '' | 'fresher' | 'entry' | 'mid' | 'senior' | 'lead';
  employmentType?: '' | 'full-time' | 'part-time' | 'contract' | 'internship';
  postedWithin?: '' | 'day' | 'week' | 'month';
  exactCompanyMatch?: boolean;
}

export interface AutoFindCandidate {
  title: string;
  url: string;
  snippet: string;
  domain: string;
  manualOnly: boolean;
}

export type AutoFindJdResponse =
  | {
      success: true;
      found: true;
      posting: ScrapedJobPosting;
      alternatives: AutoFindCandidate[];
      companySummary: string | null;
    }
  | {
      success: true;
      found: false;
      reason: string;
      candidates: AutoFindCandidate[];
    };

export interface GeneratedResumeDetail {
  id: string;
  companyName: string;
  jobTitle: string;
  companyProfile?: CompanyProfile | null;
  template: TemplateKey;
  density?: DensityKey;
  pageCount?: number;
  wordCount?: number;
  atsScore: number;
  scoreBreakdown?: ScoreBreakdown;
  resumeDiff?: ResumeDiff | null;
  coverLetter?: CoverLetterData | null;
  previousAtsScore?: number | null;
  parentGeneratedResumeId?: string | null;
  appliedImprovements?: string[];
  appliedKeywords?: string[];
  improvementPlan?: ImprovementPlan;
  keywordMatch: {
    score: number;
    matchedKeywords: string[];
    missingKeywords: string[];
  } | null;
  keywordDetails: KeywordMatchEntry[];
  semanticMatches?: SemanticMatchEntry[];
  semanticStats?: SemanticStats;
  optimizedResumeJson: {
    resume: Record<string, unknown>;
    atsAnalysis: {
      overallScore: number;
      matchedKeywords: string[];
      missingKeywords: string[];
      strengths: string[];
      improvements: string[];
    };
  };
  html: string;
  verificationReport: VerificationReport | null;
  downloadUrl: string;
  generatedAt: string;
}

export interface GenerationHistoryItem {
  id: string;
  status: 'queued' | 'processing' | 'completed' | 'failed' | 'partial';
  processingTime: string | null;
  tokensUsed?: {
    input: number;
    output: number;
    total: number;
    estimatedCostUsd: number;
  } | null;
  cloudflareModel: string | null;
  generatedResumeId: string | null;
  companyName: string | null;
  jobTitle: string | null;
  template: TemplateKey | null;
  atsScore: number | null;
  pageCount?: number | null;
  missingKeywords?: string[];
  downloadUrl: string | null;
  error: { code?: string; message?: string; details?: unknown[] } | null;
  createdAt: string;
}

export interface AnalyticsSummary {
  uploadedResumes: number;
  generatedResumes: number;
  totalRuns: number;
  completedRuns: number;
  failedRuns: number;
  averageAtsScore: number;
  bestAtsScore: number;
  averageScoreLift: number;
  averageProcessingSeconds: number;
  totalTokens: number;
  totalEstimatedCostUsd: number;
  templateCounts: Record<string, number>;
}
