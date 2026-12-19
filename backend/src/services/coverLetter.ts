import type { Config } from '../config.js';
import type { MongoStore } from '../db/mongo.js';
import { Errors } from '../errors.js';
import type { UserDoc } from '../types.js';
import { buildIdFilter } from '../utils/ids.js';

export interface CoverLetterOutput {
  subjectLine: string;
  recipientName: string;
  paragraphs: string[];
  recruiterOutreachMessage: string;
  closing: string;
}

function asStrings(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map((v) => v.trim());
}

/**
 * Generates a tailored cover letter & recruiter outreach pitch.
 * Tries the Worker `/ai/cover-letter` endpoint first when AI is enabled, and
 * falls back cleanly to composing from the verified resume + matched keywords
 * so it works immediately even against an un-redeployed Worker.
 */
export async function generateCoverLetterPackage(
  config: Config,
  store: MongoStore,
  params: {
    user: UserDoc;
    generatedResumeId: string;
    recipientName?: string;
    tone?: 'formal' | 'enthusiastic' | 'concise';
  },
) {
  const doc = await store.generatedResumes.findOne(
    buildIdFilter(params.generatedResumeId, params.user._id!),
  );
  if (!doc) {
    throw Errors.notFound('GENERATED_RESUME_NOT_FOUND', 'Generated resume not found.');
  }

  const resume = (doc.optimizedResumeJson?.resume || {}) as Record<string, unknown>;
  const contact = (resume.contact || {}) as Record<string, unknown>;
  const senderName = (typeof contact.name === 'string' && contact.name.trim()) || params.user.name;
  const matchedKeywords = doc.keywordMatch?.matchedKeywords || [];
  const recipientName = params.recipientName?.trim() || 'Hiring Manager';

  let content: CoverLetterOutput | null = null;

  if (!config.aiMockMode && config.cloudflareAiUrl) {
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (config.cloudflareAiApiKey) headers['X-API-Key'] = config.cloudflareAiApiKey;

      const res = await fetch(`${config.cloudflareAiUrl}/ai/cover-letter`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          resume,
          companyProfile: doc.companyProfile || null,
          companyName: doc.companyName,
          jobTitle: doc.jobTitle,
          matchedKeywords,
          recipientName,
          tone: params.tone || 'formal',
        }),
        signal: AbortSignal.timeout(45_000),
      });
      if (res.ok) {
        const parsed = (await res.json()) as Partial<CoverLetterOutput>;
        if (Array.isArray(parsed.paragraphs) && parsed.paragraphs.length > 0) {
          content = {
            subjectLine: parsed.subjectLine || `Application for ${doc.jobTitle} — ${senderName}`,
            recipientName: parsed.recipientName || recipientName,
            paragraphs: parsed.paragraphs,
            recruiterOutreachMessage:
              parsed.recruiterOutreachMessage ||
              buildFallbackOutreach(senderName, doc.companyName, doc.jobTitle, matchedKeywords),
            closing: parsed.closing || 'Sincerely,',
          };
        }
      }
    } catch {
      // Fallback below handles missing Worker route or transient error gracefully.
    }
  }

  if (!content) {
    content = buildGroundedCoverLetter({
      senderName,
      companyName: doc.companyName,
      jobTitle: doc.jobTitle,
      recipientName,
      resume,
      matchedKeywords,
      tone: params.tone || 'formal',
    });
  }

  // Render standalone HTML + PDF via resume_renderer
  const rendererHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
  if (config.rendererApiKey) rendererHeaders['X-API-Key'] = config.rendererApiKey;

  const rendererPayload = {
    sender_name: senderName,
    sender_email: typeof contact.email === 'string' ? contact.email : params.user.email,
    sender_phone: typeof contact.phone === 'string' ? contact.phone : undefined,
    sender_location: typeof contact.location === 'string' ? contact.location : undefined,
    company_name: doc.companyName,
    job_title: doc.jobTitle,
    recipient_name: content.recipientName,
    paragraphs: content.paragraphs,
    closing: content.closing,
  };

  const [htmlRes, pdfRes] = await Promise.all([
    fetch(`${config.rendererUrl}/generate/cover-letter/html`, {
      method: 'POST',
      headers: rendererHeaders,
      body: JSON.stringify(rendererPayload),
      signal: AbortSignal.timeout(30_000),
    }),
    fetch(`${config.rendererUrl}/generate/cover-letter/pdf`, {
      method: 'POST',
      headers: rendererHeaders,
      body: JSON.stringify(rendererPayload),
      signal: AbortSignal.timeout(45_000),
    }),
  ]);

  const html = htmlRes.ok ? await htmlRes.text() : '';
  const pdfBase64 = pdfRes.ok ? Buffer.from(await pdfRes.arrayBuffer()).toString('base64') : '';

  await store.generatedResumes.updateOne(
    { _id: doc._id },
    {
      $set: {
        coverLetter: {
          ...content,
          html,
          generatedAt: new Date(),
        },
      },
    },
  );

  return {
    success: true as const,
    coverLetter: {
      ...content,
      html,
      pdfBase64,
    },
  };
}

function buildFallbackOutreach(
  senderName: string,
  companyName: string,
  jobTitle: string,
  matchedKeywords: string[],
): string {
  const topSkills = matchedKeywords.slice(0, 4).join(', ') || 'full-stack engineering';
  return `Hi ${companyName} Hiring Team — I just applied for the ${jobTitle} role. My background includes hands-on experience with ${topSkills}, and I would welcome the chance to discuss how I can contribute to your team. Best, ${senderName}`;
}

function buildGroundedCoverLetter(params: {
  senderName: string;
  companyName: string;
  jobTitle: string;
  recipientName: string;
  resume: Record<string, unknown>;
  matchedKeywords: string[];
  tone: 'formal' | 'enthusiastic' | 'concise';
}): CoverLetterOutput {
  const { senderName, companyName, jobTitle, recipientName, resume, matchedKeywords } = params;
  const summary = typeof resume.summary === 'string' ? resume.summary.trim() : '';
  const exp = Array.isArray(resume.experience) ? (resume.experience as Array<Record<string, unknown>>) : [];
  const projects = Array.isArray(resume.projects) ? (resume.projects as Array<Record<string, unknown>>) : [];
  const skills = asStrings(resume.skills);

  const highlightSkills = (matchedKeywords.length > 0 ? matchedKeywords : skills).slice(0, 6);
  const firstExp = exp[0];
  const expBullets = firstExp ? asStrings(firstExp.bullets).slice(0, 2) : [];
  const firstProject = projects[0];

  const p1 = `I am writing to express my strong interest in the ${jobTitle} position at ${companyName}. ${
    summary
      ? summary
      : `With hands-on experience across ${highlightSkills.join(', ') || 'modern software engineering'}, I am excited about the opportunity to contribute immediate impact to your team.`
  }`;

  const expDetails = expBullets.length > 0
    ? ` Most recently${firstExp?.company ? ` at ${firstExp.company}` : ''}${firstExp?.title ? ` as ${firstExp.title}` : ''}, I delivered key initiatives including: ${expBullets.join(' ')}`
    : '';
  const projectDetails = firstProject?.name
    ? ` Additionally, through projects like ${firstProject.name}, I applied ${asStrings(firstProject.technologies).slice(0, 4).join(', ') || highlightSkills.slice(0, 3).join(', ')} to build reliable, production-ready solutions.`
    : '';

  const p2 = `My core technical strengths align closely with your requirements${
    highlightSkills.length > 0 ? `, particularly in ${highlightSkills.join(', ')}` : ''
  }.${expDetails}${projectDetails}`;

  const p3 = `Thank you for considering my application for the ${jobTitle} role at ${companyName}. I would welcome the opportunity to discuss how my background and skills can support your engineering goals.`;

  return {
    subjectLine: `Application for ${jobTitle} at ${companyName} — ${senderName}`,
    recipientName,
    paragraphs: [p1, p2, p3],
    recruiterOutreachMessage: buildFallbackOutreach(senderName, companyName, jobTitle, highlightSkills),
    closing: 'Sincerely,',
  };
}
