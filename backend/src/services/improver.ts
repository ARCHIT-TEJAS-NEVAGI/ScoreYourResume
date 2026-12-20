import type { Config } from '../config.js';
import type { MongoStore } from '../db/mongo.js';
import { Errors } from '../errors.js';
import type { DensityKey, GeneratedResumeDoc, TemplateKey, UserDoc } from '../types.js';
import { buildIdFilter, generatePublicId } from '../utils/ids.js';
import {
  callCloudflareOptimize,
  callCloudflareVerify,
  callRendererHtml,
  callRendererPdf,
  type ParserJobDescriptionResponse,
  type ParserResumeResponse,
} from './clients.js';
import { computeResumeDiff } from './diff.js';
import { normalizeResumeForRenderer } from './normalizer.js';
import { estimateTokensUsage } from './pipeline.js';
import { computeDeterministicAtsScore } from './scorer.js';
import { StorageService } from './storage.js';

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

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map((v) => v.trim());
}

function uniqueCaseInsensitive(items: string[], excludeLower = new Set<string>()): string[] {
  const seen = new Set<string>(excludeLower);
  const out: string[] = [];
  for (const raw of items) {
    const clean = raw.trim();
    const key = clean.toLowerCase();
    if (!clean || seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

export function formatGeneratedResumeDetail(
  doc: GeneratedResumeDoc,
  publicBaseUrl: string,
) {
  const resume = (doc.optimizedResumeJson?.resume as Record<string, unknown>) || {};
  const atsAnalysis = (doc.optimizedResumeJson?.atsAnalysis as Record<string, unknown>) || {};
  const atsKeywords = (doc.atsKeywords || {}) as Record<string, unknown>;
  const verificationRaw = (doc.verificationReport?.raw as Record<string, unknown>) || {};

  const improvementPlan =
    doc.improvementPlan ||
    buildImprovementPlan({
      atsKeywords,
      optimizedResume: resume,
      atsAnalysis,
      verificationReport: verificationRaw,
      jobTitle: doc.jobTitle,
    });

  const deterministic = computeDeterministicAtsScore({
    resume,
    atsKeywords,
    pageCount: doc.pageCount || 1,
  });

  return {
    id: doc.publicId,
    companyName: doc.companyName,
    jobTitle: doc.jobTitle,
    companyProfile: doc.companyProfile || null,
    template: doc.template,
    density: doc.density || 'standard',
    pageCount: doc.pageCount || 1,
    wordCount: doc.wordCount || deterministic.wordCount,
    atsScore: doc.atsScore,
    scoreBreakdown: doc.scoreBreakdown || deterministic.breakdown,
    resumeDiff: doc.resumeDiff || null,
    coverLetter: doc.coverLetter || null,
    previousAtsScore: doc.previousAtsScore ?? null,
    parentGeneratedResumeId: doc.parentGeneratedResumeId ?? null,
    appliedImprovements: doc.appliedImprovements || [],
    appliedKeywords: doc.appliedKeywords || [],
    improvementPlan,
    keywordMatch: doc.keywordMatch || null,
    keywordDetails: doc.keywordDetails || [],
    semanticMatches: deterministic.semanticMatches,
    semanticStats: deterministic.semanticStats,
    optimizedResumeJson: doc.optimizedResumeJson,
    html: doc.html || '',
    verificationReport: doc.verificationReport || null,
    downloadUrl: `${publicBaseUrl}/api/resume/download/${doc.publicId}`,
    generatedAt: doc.generatedAt.toISOString(),
  };
}

export function buildImprovementPlan(params: {
  atsKeywords: Record<string, unknown>;
  optimizedResume: Record<string, unknown>;
  atsAnalysis: Record<string, unknown>;
  verificationReport: Record<string, unknown>;
  jobTitle: string;
}): ImprovementPlan {
  const { atsKeywords, optimizedResume, atsAnalysis, verificationReport, jobTitle } = params;

  const matchedLower = new Set(asStringArray(atsAnalysis.matchedKeywords).map((s) => s.toLowerCase()));
  const missingKeywords = asStringArray(atsAnalysis.missingKeywords);
  const requiredSkills = asStringArray(atsKeywords.requiredSkills);
  const preferredSkills = asStringArray(atsKeywords.preferredSkills);
  const requiredTech = asStringArray(atsKeywords.requiredTechnologies);
  const industryKeywords = asStringArray(atsKeywords.industryKeywords);
  const softSkills = asStringArray(atsKeywords.softSkills);
  const atsAll = asStringArray(atsKeywords.atsKeywords);
  const actionVerbs = uniqueCaseInsensitive([
    ...asStringArray(atsKeywords.actionVerbs),
    'Architected',
    'Spearheaded',
    'Orchestrated',
    'Engineered',
    'Accelerated',
    'Scaled',
  ]).slice(0, 12);

  const categories = (atsKeywords.keywordCategories || {}) as Record<string, unknown>;
  const techStackPool = uniqueCaseInsensitive([
    ...asStringArray(categories.programmingLanguages),
    ...asStringArray(categories.frameworks),
    ...asStringArray(categories.libraries),
    ...asStringArray(categories.cloud),
    ...asStringArray(categories.databases),
    ...asStringArray(categories.devops),
    ...asStringArray(categories.frontend),
    ...asStringArray(categories.backend),
    ...asStringArray(categories.ai_ml),
    ...asStringArray(categories.data),
    ...asStringArray(categories.security),
    ...requiredTech,
    ...requiredSkills,
    ...missingKeywords,
  ]);

  const architectureAndDomainPool = uniqueCaseInsensitive([
    ...industryKeywords,
    ...requiredSkills.slice(0, 4),
    ...preferredSkills.slice(0, 4),
    ...missingKeywords.slice(0, 6),
    ...atsAll.slice(0, 8),
  ]);

  const summaryKeywords = uniqueCaseInsensitive(
    [
      jobTitle,
      ...industryKeywords.slice(0, 5),
      ...requiredSkills.slice(0, 4),
      ...softSkills.slice(0, 2),
    ].filter(Boolean),
  ).slice(0, 8);

  const skillsKeywords = uniqueCaseInsensitive(
    [...missingKeywords, ...techStackPool, ...preferredSkills],
    matchedLower,
  ).slice(0, 12);
  const effectiveSkillsKeywords =
    skillsKeywords.length > 0 ? skillsKeywords : techStackPool.slice(0, 8);

  const experienceKeywords = uniqueCaseInsensitive([
    ...actionVerbs.slice(0, 5),
    ...architectureAndDomainPool.slice(0, 6),
  ]).slice(0, 10);

  const projectsKeywords = uniqueCaseInsensitive([
    ...techStackPool.slice(0, 6),
    ...industryKeywords.slice(0, 4),
    ...missingKeywords.slice(0, 4),
  ]).slice(0, 8);

  const highLevelKeywordsBySection: SectionKeywordGroup[] = [
    {
      section: 'summary',
      label: 'Professional Summary',
      description: 'Position yourself for the target role with senior domain terminology and core capabilities.',
      suggestedKeywords: summaryKeywords,
    },
    {
      section: 'skills',
      label: 'Core & Technical Skills',
      description: 'High-priority stack and ATS keywords missing or underrepresented in your skills list.',
      suggestedKeywords: effectiveSkillsKeywords,
    },
    {
      section: 'experience',
      label: 'Work Experience Bullets',
      description: 'Strong leadership action verbs and architectural terms to weave into experience achievements.',
      suggestedKeywords: experienceKeywords,
    },
    {
      section: 'projects',
      label: 'Projects & Key Deliverables',
      description: 'Technical stack and domain keywords to spotlight system design and measurable outcomes.',
      suggestedKeywords: projectsKeywords,
    },
  ];

  const suggestions: ImprovementSuggestionItem[] = [];
  const summaryText = typeof optimizedResume.summary === 'string' ? optimizedResume.summary.trim() : '';

  if (!summaryText || summaryText.length < 120) {
    suggestions.push({
      id: 'imp_summary_positioning',
      category: 'summary',
      section: 'summary',
      title: `Strengthen executive summary for ${jobTitle}`,
      rationale: 'A concise 3-4 line summary anchored with target role title and top domain keywords boosts first-pass ATS relevance.',
      actionDirective: `Rewrite the professional summary into a high-impact 3-sentence pitch tailored for ${jobTitle}, integrating core domain keywords naturally.`,
      priority: 'high',
    });
  } else {
    suggestions.push({
      id: 'imp_summary_keywords',
      category: 'summary',
      section: 'summary',
      title: 'Align summary wording with senior role keywords',
      rationale: 'Embedding exact high-level terminology from the JD in the summary increases recruiter and ATS match weight.',
      actionDirective: `Refine the professional summary to foreground target domain terminology for ${jobTitle} while keeping every claim factual.`,
      priority: 'medium',
    });
  }

  suggestions.push({
    id: 'imp_experience_verbs',
    category: 'impact',
    section: 'experience',
    title: 'Upgrade experience bullets with high-impact action verbs & outcomes',
    rationale: 'Starting every bullet with strong leadership verbs (e.g., Architected, Spearheaded, Optimized) and emphasizing measurable scope makes the resume stand out.',
    actionDirective: 'Rewrite experience bullets to lead with strong action verbs, clarify architectural scope, and highlight measurable outcomes already evidenced in the resume.',
    priority: 'high',
  });

  if (missingKeywords.length > 0) {
    suggestions.push({
      id: 'imp_missing_keywords',
      category: 'keywords',
      section: 'skills',
      title: `Bridge ${missingKeywords.length} missing ATS keywords across sections`,
      rationale: `Missing terms detected: ${missingKeywords.slice(0, 6).join(', ')}${missingKeywords.length > 6 ? '…' : ''}. Weaving confirmed skills into Summary, Skills, Experience, and Projects raises ATS coverage.`,
      actionDirective: 'Integrate the user-selected high-level keywords naturally across skills, experience bullets, and project descriptions without keyword stuffing.',
      priority: 'high',
    });
  }

  const projects = Array.isArray(optimizedResume.projects) ? optimizedResume.projects : [];
  if (projects.length > 0) {
    suggestions.push({
      id: 'imp_projects_standout',
      category: 'structure',
      section: 'projects',
      title: 'Elevate project descriptions with system scale & tech tags',
      rationale: 'Recruiters scan Projects for concrete engineering depth, tech stack tags, and end-to-end ownership.',
      actionDirective: 'Enhance project entries with explicit technology tags and crisp outcome-driven bullets.',
      priority: 'medium',
    });
  }

  const aiImprovements = asStringArray(atsAnalysis.improvements);
  const verifierRecs = asStringArray(verificationReport.recommendations);
  const combinedAiTips = uniqueCaseInsensitive([...aiImprovements, ...verifierRecs]).slice(0, 4);

  combinedAiTips.forEach((tip, idx) => {
    suggestions.push({
      id: `imp_ai_tip_${idx + 1}`,
      category: 'keywords',
      section: 'general',
      title: tip.length > 88 ? `${tip.slice(0, 85)}…` : tip,
      rationale: tip,
      actionDirective: tip,
      priority: idx === 0 ? 'high' : 'medium',
    });
  });

  return {
    highLevelKeywordsBySection,
    suggestions,
    recommendedActionVerbs: actionVerbs,
  };
}

export interface ImproveResumeInput {
  user: UserDoc;
  generatedResumeId: string;
  selectedDirectives: string[];
  keywordsBySection: Partial<Record<'summary' | 'skills' | 'experience' | 'projects', string[]>>;
  customNotes?: string;
  template?: TemplateKey;
  density?: DensityKey;
}

export async function applyImprovementsAndGeneratePdf(
  config: Config,
  store: MongoStore,
  input: ImproveResumeInput,
) {
  const startedAt = Date.now();
  const userId = input.user._id!;
  const storage = new StorageService(config, store);
  const existing = await store.generatedResumes.findOne(
    buildIdFilter(input.generatedResumeId, userId),
  );
  if (!existing) {
    throw Errors.notFound('GENERATED_RESUME_NOT_FOUND', 'Generated resume not found.');
  }

  const [sourceResume, sourceJd] = await Promise.all([
    store.resumes.findOne({ _id: existing.resumeId, userId }),
    store.jobDescriptions.findOne({ _id: existing.jobDescriptionId, userId }),
  ]);

  if (!sourceResume || !sourceJd) {
    throw Errors.notFound('SOURCE_NOT_FOUND', 'Original resume or job description could not be loaded.');
  }

  const parsedResume = sourceResume.parserResponse.raw as unknown as ParserResumeResponse;
  const parsedJd = sourceJd.parserResponse.raw as unknown as ParserJobDescriptionResponse;
  const template: TemplateKey = input.template || existing.template || 'classic';
  const density: DensityKey = input.density || existing.density || 'standard';
  const atsKeywords = (existing.atsKeywords || {}) as Record<string, unknown>;

  const allConfirmedKeywords = uniqueCaseInsensitive([
    ...(input.keywordsBySection.summary || []),
    ...(input.keywordsBySection.skills || []),
    ...(input.keywordsBySection.experience || []),
    ...(input.keywordsBySection.projects || []),
  ]);

  const enhancementBlockLines: string[] = [];
  if (allConfirmedKeywords.length > 0) {
    enhancementBlockLines.push(
      `Candidate-Confirmed High-Level Skills & Keywords: ${allConfirmedKeywords.join(', ')}`,
    );
  }
  if (input.keywordsBySection.summary?.length) {
    enhancementBlockLines.push(`Target Keywords for Summary: ${input.keywordsBySection.summary.join(', ')}`);
  }
  if (input.keywordsBySection.skills?.length) {
    enhancementBlockLines.push(`Target Keywords for Skills: ${input.keywordsBySection.skills.join(', ')}`);
  }
  if (input.keywordsBySection.experience?.length) {
    enhancementBlockLines.push(`Target Keywords & Action Verbs for Experience: ${input.keywordsBySection.experience.join(', ')}`);
  }
  if (input.keywordsBySection.projects?.length) {
    enhancementBlockLines.push(`Target Keywords for Projects: ${input.keywordsBySection.projects.join(', ')}`);
  }
  if (input.selectedDirectives.length > 0) {
    enhancementBlockLines.push(`Selected Resume Enhancement Directives:\n- ${input.selectedDirectives.join('\n- ')}`);
  }
  if (input.customNotes?.trim()) {
    enhancementBlockLines.push(`Additional Candidate Context: ${input.customNotes.trim()}`);
  }

  const augmentedResumeText =
    enhancementBlockLines.length > 0
      ? `${parsedResume.text}\n\n[CANDIDATE-CONFIRMED KEYWORDS & IMPROVEMENT INSTRUCTIONS]\n${enhancementBlockLines.join('\n')}`
      : parsedResume.text;

  const currentResumeData =
    (existing.optimizedResumeJson?.resume as Record<string, unknown> | undefined) ||
    parsedResume.data ||
    {};

  const existingSkills = asStringArray(currentResumeData.skills);
  const augmentedResumeData: Record<string, unknown> = {
    ...currentResumeData,
    skills: uniqueCaseInsensitive([...existingSkills, ...allConfirmedKeywords]),
  };

  const resumePayload = { text: augmentedResumeText, data: augmentedResumeData };
  const jdPayload = { text: parsedJd.text, data: parsedJd.data || {} };

  const fallbackName =
    ((parsedResume.data?.contact as Record<string, unknown> | undefined)?.name as string) ||
    input.user.name;

  let optimized = await callCloudflareOptimize(config, {
    resume: resumePayload,
    jobDescription: jdPayload,
    atsKeywords,
  });
  optimized.resume = normalizeResumeForRenderer(optimized.resume, fallbackName);

  let verificationReport = await callCloudflareVerify(config, {
    originalResume: resumePayload,
    optimizedResume: optimized.resume,
    jobDescription: jdPayload,
    atsKeywords,
  });

  if (verificationReport.passed !== true) {
    optimized = await callCloudflareOptimize(config, {
      resume: resumePayload,
      jobDescription: jdPayload,
      atsKeywords: {
        ...atsKeywords,
        repairFeedback: {
          hallucinations: verificationReport.hallucinations || [],
          removedInformation: verificationReport.removedInformation || [],
          unsupportedKeywords: verificationReport.unsupportedKeywords || [],
          instructions: 'Remove any flagged hallucinations or unsupported claims while retaining confirmed keywords.',
        },
      },
    });
    optimized.resume = normalizeResumeForRenderer(optimized.resume, fallbackName);
    verificationReport = await callCloudflareVerify(config, {
      originalResume: resumePayload,
      optimizedResume: optimized.resume,
      jobDescription: jdPayload,
      atsKeywords,
    });
  }

  if (verificationReport.passed !== true) {
    const existingWarnings = Array.isArray(verificationReport.warnings)
      ? verificationReport.warnings.map(String).filter(Boolean)
      : [];
    verificationReport = {
      ...verificationReport,
      warnings:
        existingWarnings.length > 0
          ? existingWarnings
          : ['Review the updated wording against your original resume before sending.'],
    };
  }

  const [html, renderedPdf] = await Promise.all([
    callRendererHtml(config, template, optimized.resume, density),
    callRendererPdf(config, template, optimized.resume, density),
  ]);

  const newGrId = generatePublicId('gr');
  const pdfStorageRef = await storage.upload(
    'generated_pdfs',
    `${newGrId}.pdf`,
    renderedPdf.buffer,
    'application/pdf',
    {
      userId: userId.toHexString(),
      generatedResumeId: newGrId,
      parentGeneratedResumeId: existing.publicId,
    },
  );

  const downloadUrl = `${config.publicBaseUrl}/api/resume/download/${newGrId}`;
  const atsAnalysis = (optimized.atsAnalysis || {}) as Record<string, unknown>;
  const deterministic = computeDeterministicAtsScore({
    resume: optimized.resume,
    atsKeywords,
    pageCount: renderedPdf.pageCount,
  });

  const matchedKeywords = asStringArray(atsAnalysis.matchedKeywords).length > 0
    ? asStringArray(atsAnalysis.matchedKeywords)
    : deterministic.matchedKeywords;
  const missingKeywords = asStringArray(atsAnalysis.missingKeywords).length > 0
    ? asStringArray(atsAnalysis.missingKeywords)
    : deterministic.missingKeywords;

  const aiScore =
    typeof verificationReport.overallScore === 'number'
      ? verificationReport.overallScore
      : typeof atsAnalysis.overallScore === 'number'
        ? atsAnalysis.overallScore
        : deterministic.overallScore;
  const atsScore = Math.max(
    0,
    Math.min(100, Math.round(0.65 * deterministic.overallScore + 0.35 * aiScore)),
  );

  const resumeDiff = computeResumeDiff({
    originalData: parsedResume.data || {},
    originalText: parsedResume.text || '',
    optimizedResume: optimized.resume,
    atsKeywords,
  });

  const improvementPlan = buildImprovementPlan({
    atsKeywords,
    optimizedResume: optimized.resume,
    atsAnalysis,
    verificationReport,
    jobTitle: existing.jobTitle,
  });

  const now = new Date();
  const newDoc: GeneratedResumeDoc = {
    publicId: newGrId,
    userId,
    resumeId: existing.resumeId,
    jobDescriptionId: existing.jobDescriptionId,
    companyName: existing.companyName,
    jobTitle: existing.jobTitle,
    companyProfile: existing.companyProfile,
    template,
    density,
    pageCount: renderedPdf.pageCount,
    wordCount: deterministic.wordCount,
    atsScore,
    scoreBreakdown: deterministic.breakdown,
    resumeDiff: resumeDiff as unknown as Record<string, unknown>,
    previousAtsScore: existing.atsScore,
    parentGeneratedResumeId: existing.publicId,
    appliedImprovements: input.selectedDirectives,
    appliedKeywords: allConfirmedKeywords,
    atsKeywords,
    improvementPlan: improvementPlan as unknown as Record<string, unknown>,
    keywordMatch: {
      score: deterministic.breakdown.keywordScore,
      matchedKeywords,
      missingKeywords,
    },
    keywordDetails: existing.keywordDetails || [],
    optimizedResumeJson: optimized as unknown as Record<string, unknown>,
    html,
    pdfStorageKey: pdfStorageRef.storageKey,
    pdfUrl: pdfStorageRef.url || downloadUrl,
    verificationReport: {
      status: verificationReport.passed === true ? 'passed' : 'review',
      raw: verificationReport,
    },
    generatedAt: now,
  };

  const inserted = await store.generatedResumes.insertOne(newDoc);
  const processingMs = Date.now() - startedAt;

  await store.generationHistory.insertOne({
    publicId: generatePublicId('gen'),
    userId,
    resumeId: existing.resumeId,
    jobDescriptionId: existing.jobDescriptionId,
    generatedResumeId: inserted.insertedId,
    processingTime: processingMs,
    tokensUsed: estimateTokensUsage(resumePayload, { optimized, verificationReport }),
    cloudflareModel: config.aiMockMode ? 'mock-local' : '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    status: 'completed',
    createdAt: now,
  });

  return {
    success: true as const,
    generatedResume: formatGeneratedResumeDetail(newDoc, config.publicBaseUrl),
  };
}

export async function rerenderEditedResume(
  config: Config,
  store: MongoStore,
  params: {
    user: UserDoc;
    generatedResumeId: string;
    resume?: Record<string, unknown>;
    template?: TemplateKey;
    density?: DensityKey;
  },
) {
  const userId = params.user._id!;
  const storage = new StorageService(config, store);
  const existing = await store.generatedResumes.findOne(
    buildIdFilter(params.generatedResumeId, userId),
  );
  if (!existing) {
    throw Errors.notFound('GENERATED_RESUME_NOT_FOUND', 'Generated resume not found.');
  }

  const nextTemplate: TemplateKey = params.template || existing.template || 'classic';
  const nextDensity: DensityKey = params.density || existing.density || 'standard';
  const nextResume = normalizeResumeForRenderer(
    params.resume || (existing.optimizedResumeJson?.resume as Record<string, unknown>) || {},
    params.user.name,
  );

  const [html, renderedPdf] = await Promise.all([
    callRendererHtml(config, nextTemplate, nextResume, nextDensity),
    callRendererPdf(config, nextTemplate, nextResume, nextDensity),
  ]);

  if (existing.pdfStorageKey) {
    await storage.remove('generated_pdfs', existing.pdfStorageKey);
  }
  const pdfStorageRef = await storage.upload(
    'generated_pdfs',
    `${existing.publicId}.pdf`,
    renderedPdf.buffer,
    'application/pdf',
    { userId: userId.toHexString(), generatedResumeId: existing.publicId },
  );

  const atsKeywords = (existing.atsKeywords || {}) as Record<string, unknown>;
  const deterministic = computeDeterministicAtsScore({
    resume: nextResume,
    atsKeywords,
    pageCount: renderedPdf.pageCount,
  });

  const nextOptimizedJson = {
    ...(existing.optimizedResumeJson || {}),
    resume: nextResume,
  };

  await store.generatedResumes.updateOne(
    { _id: existing._id },
    {
      $set: {
        template: nextTemplate,
        density: nextDensity,
        pageCount: renderedPdf.pageCount,
        wordCount: deterministic.wordCount,
        atsScore: deterministic.overallScore,
        scoreBreakdown: deterministic.breakdown,
        keywordMatch: {
          score: deterministic.breakdown.keywordScore,
          matchedKeywords: deterministic.matchedKeywords,
          missingKeywords: deterministic.missingKeywords,
        },
        optimizedResumeJson: nextOptimizedJson,
        html,
        pdfStorageKey: pdfStorageRef.storageKey,
        pdfUrl: pdfStorageRef.url || `${config.publicBaseUrl}/api/resume/download/${existing.publicId}`,
      },
    },
  );

  const updated = await store.generatedResumes.findOne({ _id: existing._id });
  return {
    success: true as const,
    generatedResume: formatGeneratedResumeDetail(updated!, config.publicBaseUrl),
  };
}
