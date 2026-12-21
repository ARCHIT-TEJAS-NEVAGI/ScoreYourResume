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

const NA_VALUES = new Set([
  '',
  'na',
  'n/a',
  'n.a',
  'n.a.',
  'none',
  'nil',
  'nothing',
  'not applicable',
  'no',
  'nope',
  'skip',
  '-',
  '--',
  'null',
]);

export function isNotApplicableValue(raw: unknown): boolean {
  if (typeof raw !== 'string') return true;
  const norm = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  return NA_VALUES.has(norm);
}

function asObject(val: unknown): Record<string, unknown> {
  return val && typeof val === 'object' && !Array.isArray(val) ? (val as Record<string, unknown>) : {};
}

function asString(val: unknown): string {
  return typeof val === 'string' ? val.trim() : '';
}

function asList(val: unknown): unknown[] {
  return Array.isArray(val) ? val : [];
}

function collectAllUrls(data: Record<string, unknown>, contact: Record<string, unknown>): string[] {
  const urls: string[] = [];
  const pushUrl = (v: unknown) => {
    const s = asString(v);
    if (s && /^https?:\/\//i.test(s)) urls.push(s);
  };
  const pushLinkList = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      pushUrl((item as Record<string, unknown>).url);
    }
  };
  pushUrl(contact.linkedin);
  pushUrl(contact.github);
  pushUrl(contact.website);
  pushLinkList(contact.links);
  pushLinkList(data.links);
  for (const proj of asList(data.projects)) {
    const p = asObject(proj);
    pushUrl(p.url);
    pushLinkList(p.links);
  }
  for (const cert of asList(data.certifications)) {
    if (cert && typeof cert === 'object') pushUrl((cert as Record<string, unknown>).url);
  }
  for (const pub of asList(data.publications)) {
    if (pub && typeof pub === 'object') pushUrl((pub as Record<string, unknown>).url);
  }
  return Array.from(new Set(urls));
}

function hasAdditionalSectionKey(data: Record<string, unknown>, re: RegExp): boolean {
  const add = data.additional_sections;
  if (!add) return false;
  if (Array.isArray(add)) {
    return add.some((sec) => {
      const o = asObject(sec);
      return re.test(asString(o.title)) && (asList(o.items).length > 0 || Boolean(asString(o.description)));
    });
  }
  if (typeof add === 'object') {
    return Object.entries(add as Record<string, unknown>).some(
      ([k, v]) => re.test(k) && ((Array.isArray(v) && v.length > 0) || Boolean(asString(v))),
    );
  }
  return false;
}

function splitLinesOrItems(raw: string): string[] {
  return raw
    .split(/\r?\n|;/)
    .map((s) => s.replace(/^[\-\*•◦‣⁃\s]+/, '').trim())
    .filter((s) => s.length > 0 && !isNotApplicableValue(s));
}

function splitCsvItems(raw: string): string[] {
  return raw
    .split(/[,;\n]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !isNotApplicableValue(s));
}

const JD_TECH_VOCAB = [
  'Python', 'JavaScript', 'TypeScript', 'Java', 'C++', 'C#', 'Go', 'Rust', 'SQL',
  'React', 'Next.js', 'Vue', 'Angular', 'Node.js', 'Express', 'FastAPI', 'Django', 'Flask',
  'Spring Boot', 'HTML', 'CSS', 'Tailwind CSS', 'GraphQL', 'REST API', 'Microservices',
  'PostgreSQL', 'MySQL', 'MongoDB', 'Redis', 'Firebase', 'Supabase', 'Snowflake', 'BigQuery',
  'AWS', 'Azure', 'GCP', 'Docker', 'Kubernetes', 'Terraform', 'CI/CD', 'GitHub Actions',
  'Jenkins', 'Linux', 'Git', 'Kafka', 'RabbitMQ', 'Airflow', 'Spark', 'dbt', 'ETL',
  'Power BI', 'Tableau', 'Excel', 'DAX', 'Pandas', 'NumPy', 'Scikit-learn', 'TensorFlow',
  'PyTorch', 'OpenCV', 'NLP', 'LLM', 'RAG', 'LangChain', 'Prompt Engineering', 'Machine Learning',
  'System Design', 'Unit Testing', 'Pytest', 'Jest', 'Playwright', 'Selenium', 'Agile', 'Scrum',
  'OAuth', 'JWT', 'RBAC', 'Observability', 'Prometheus', 'Grafana', 'Streamlit', 'Figma',
];

function extractMissingJdSkills(resumeText: string, jdText: string): string[] {
  if (!jdText || jdText.length < 20) return [];
  const resLow = resumeText.toLowerCase();
  const jdLow = jdText.toLowerCase();
  const missing: string[] = [];
  for (const term of JD_TECH_VOCAB) {
    const tLow = term.toLowerCase();
    const esc = tLow.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re =
      tLow.length <= 3 ? new RegExp(`(?:^|[^a-z0-9+#])${esc}(?:$|[^a-z0-9+#])`, 'i') : null;
    const inJd = re ? re.test(jdLow) : jdLow.includes(tLow);
    if (!inJd) continue;
    const inRes = re ? re.test(resLow) : resLow.includes(tLow);
    if (!inRes) missing.push(term);
    if (missing.length >= 10) break;
  }
  return missing;
}

/**
 * Performs a zero-AI-credit completeness check on the parsed resume before generation.
 * Surfaces only genuinely missing or weak items that recruiters expect, and lets the
 * candidate supply real facts (or explicitly enter NA) in one pass before calling the LLM.
 */
export function analyzeResumeGaps(params: {
  parsedData: Record<string, unknown> | undefined;
  rawText: string;
  jobDescriptionText?: string;
  companyName?: string;
  jobTitle?: string;
}): ResumePreCheckResult {
  const { parsedData, rawText, jobDescriptionText = '', companyName = '', jobTitle = '' } = params;
  const data = asObject(parsedData);
  const contact = asObject(data.contact);

  const presentSections: string[] = [];
  const questions: PreCheckQuestion[] = [];

  // Track core completeness checks (10 signals -> clean percentage)
  let totalChecks = 0;
  let passedChecks = 0;
  const check = (present: boolean, label?: string) => {
    totalChecks += 1;
    if (present) {
      passedChecks += 1;
      if (label) presentSections.push(label);
    }
  };

  // Contact basics
  const hasEmail = Boolean(asString(contact.email)) || /\S+@\S+\.\S+/.test(rawText);
  const hasPhone = Boolean(asString(contact.phone));
  const hasLocation = Boolean(asString(contact.location));
  check(hasEmail, 'Email');
  check(hasPhone, 'Phone');
  check(hasLocation, 'Location');

  if (!hasPhone) {
    questions.push({
      id: 'phone',
      category: 'contact',
      priority: 'high',
      title: 'Phone Number',
      question: 'Your phone number was not detected. Recruiters usually need a quick way to reach you.',
      placeholder: 'e.g. +91 98765 43210 (or type NA)',
      inputType: 'text',
    });
  }
  if (!hasLocation) {
    questions.push({
      id: 'location',
      category: 'contact',
      priority: 'medium',
      title: 'City & Country / Remote Status',
      question: 'Where are you based (helps ATS location filters and relocation/remote matching)?',
      placeholder: 'e.g. Bengaluru, India (or Remote / NA)',
      inputType: 'text',
    });
  }

  // Clickable profiles & embedded links (checks structured contact fields,
  // extracted PDF/DOCX hyperlink annotations, project/cert links, AND raw text).
  const allUrls = collectAllUrls(data, contact);
  const allUrlsLower = allUrls.map((u) => u.toLowerCase());
  const headerSlice = rawText.split(/\r?\n/).slice(0, 12).join('\n');

  const hasLinkedinUrl =
    Boolean(asString(contact.linkedin)) ||
    allUrlsLower.some((u) => u.includes('linkedin.com')) ||
    /linkedin\.com\/in\//i.test(rawText);
  const hasLinkedinLabelOnly =
    !hasLinkedinUrl && /\blinkedin\b/i.test(headerSlice);

  const hasGithubUrl =
    Boolean(asString(contact.github)) ||
    allUrlsLower.some((u) => u.includes('github.com')) ||
    /github\.com\/[a-z0-9_.\-]+/i.test(rawText);
  const hasGithubLabelOnly =
    !hasGithubUrl && /\bgithub\b/i.test(rawText);

  const hasPortfolioOrDemoUrl =
    Boolean(asString(contact.website)) ||
    allUrlsLower.some(
      (u) =>
        !u.includes('linkedin.com') &&
        !/^https?:\/\/(?:www\.)?github\.com\/[^/?#]+\/?(?:[?#].*)?$/i.test(u) &&
        (/portfolio|vercel\.app|netlify\.app|onrender\.com|github\.io|behance\.net|dribbble\.com|kaggle\.com|powerbi\.com\/view|medium\.com|linktr\.ee/i.test(
          u,
        ) ||
          /github\.com\/[^/?#]+\/[^/?#]+/i.test(u)),
    ) ||
    asList(data.projects).some((p) => {
      const po = asObject(p);
      return Boolean(asString(po.url)) || asList(po.links).length > 0;
    }) ||
    /\b(?:https?:\/\/\S+|vercel\.app|netlify\.app|github\.io|behance\.net|dribbble\.com|codebasics\.io\/portfolio)\b/i.test(
      rawText,
    );
  const hasPortfolioLabelOnly =
    !hasPortfolioOrDemoUrl &&
    /\b(?:portfolio|live\s+demo|project\s+link|presentation\s+link)\b/i.test(rawText);

  check(hasLinkedinUrl, 'LinkedIn');
  if (!hasLinkedinUrl) {
    questions.push({
      id: 'linkedin',
      category: 'contact',
      priority: 'high',
      title: hasLinkedinLabelOnly ? 'LinkedIn URL Missing Behind Label' : 'LinkedIn Profile URL',
      question: hasLinkedinLabelOnly
        ? 'We saw "LinkedIn" listed on your resume without a valid embedded URL behind it. Paste the link so we can make it clickable, or type NA.'
        : 'Adding a LinkedIn URL increases recruiter callback rates and verifies your background.',
      placeholder: 'https://linkedin.com/in/your-handle (or type NA)',
      inputType: 'text',
    });
  }

  if (hasGithubUrl) {
    presentSections.push('GitHub');
  } else {
    questions.push({
      id: 'github',
      category: 'contact',
      priority: 'medium',
      title: hasGithubLabelOnly ? 'GitHub URL Missing Behind Label' : 'GitHub Profile URL',
      question: hasGithubLabelOnly
        ? 'We saw "GitHub" listed on your resume without a valid embedded URL behind it. Paste the link so we can make it clickable, or type NA.'
        : 'For technical or data roles, hiring managers often open GitHub to verify real code.',
      placeholder: 'https://github.com/your-username (or type NA if non-technical)',
      inputType: 'text',
    });
  }

  if (hasPortfolioOrDemoUrl) {
    presentSections.push('Project / Portfolio Links');
  } else {
    questions.push({
      id: 'portfolio',
      category: 'contact',
      priority: hasPortfolioLabelOnly ? 'medium' : 'optional',
      title: hasPortfolioLabelOnly
        ? 'Portfolio / Demo URL Missing Behind Label'
        : 'Portfolio / Live Demo / Website',
      question: hasPortfolioLabelOnly
        ? 'We saw a "Portfolio" / "Project Link" / "Live Demo" label without a valid embedded URL behind it. Paste the URL to make it clickable, or type NA.'
        : 'Have a personal website, project demo, Kaggle, or design portfolio link to showcase?',
      placeholder: 'https://your-portfolio.com (or type NA)',
      inputType: 'text',
    });
  }

  // Quantified metrics / impact
  const hasMetrics =
    /\b\d+\s*(?:%|percent|x|k\+|m\+|hours?|hrs?|days?|weeks?|months?|users?|customers?|records?|clients?|students?|projects?|ms|sec|seconds?)\b/i.test(
      rawText,
    ) || /[\$₹€£]\s*\d/.test(rawText);
  check(hasMetrics, 'Quantified Impact');
  if (!hasMetrics) {
    questions.push({
      id: 'metrics',
      category: 'impact',
      priority: 'high',
      title: 'Measurable Numbers & Impact',
      question:
        'Resumes with concrete numbers stand out dramatically. Can you share any real figures (e.g. users served, % improvement, hours saved, team size, records processed, scores/accuracy)?',
      placeholder:
        'e.g. Trained 120+ students; cut query latency by 35%; achieved 91% accuracy on 5K samples (or type NA)',
      inputType: 'textarea',
    });
  }

  // Projects (also recognize project-like additional_sections like KEY IMPLEMENTATIONS)
  const hasProjects =
    asList(data.projects).length > 0 ||
    hasAdditionalSectionKey(data, /project|implementation|case\s+study|portfolio/i);
  check(hasProjects, 'Projects');
  if (!hasProjects) {
    questions.push({
      id: 'projects',
      category: 'experience',
      priority: 'high',
      title: 'Projects / Key Implementations',
      question:
        'No dedicated Projects section was found. Projects prove hands-on ability — especially when pivoting roles or applying as a fresher.',
      placeholder:
        'One per line: e.g. Smart Expense Tracker — React, Node.js, MongoDB (built auth + analytics dashboard) (or type NA)',
      inputType: 'textarea',
    });
  }

  // Education details (CGPA / Graduation year / Coursework)
  const eduList = asList(data.education);
  const hasEdu = eduList.length > 0;
  check(hasEdu, 'Education');
  const hasEduDetails =
    /\b(?:cgpa|gpa|percentage|%)\b/i.test(rawText) && /\b20\d{2}\b/.test(rawText);
  if (!hasEdu || !hasEduDetails) {
    questions.push({
      id: 'education_details',
      category: 'credentials',
      priority: 'medium',
      title: hasEdu ? 'Graduation Year / CGPA / Relevant Coursework' : 'Education Details',
      question: hasEdu
        ? 'Your education is listed, but graduation year, CGPA/GPA, or relevant coursework can strengthen ATS screening.'
        : 'Add your degree, college/university, graduation year, and CGPA/percentage if applicable.',
      placeholder:
        'e.g. B.E. CSE, JCE Belagavi (2023–2027), CGPA 8.6/10; Coursework: DBMS, OS, DSA (or type NA)',
      inputType: 'text',
    });
  }

  // Certifications (also recognize cert-like additional_sections or cert links)
  const hasCerts =
    asList(data.certifications).length > 0 ||
    hasAdditionalSectionKey(data, /certif|credential|license|licence|course|bootcamp/i) ||
    allUrlsLower.some((u) =>
      /credly\.com|coursera\.org\/(?:verify|account\/accomplishments)|udemy\.com\/certificate|codebasics\.io\/certificate|nptel\.ac\.in/i.test(
        u,
      ),
    );
  check(hasCerts, 'Certifications');
  if (!hasCerts) {
    questions.push({
      id: 'certifications',
      category: 'credentials',
      priority: 'medium',
      title: 'Certifications / Bootcamps / Courses',
      question: 'Have you completed any verified certificates, online courses, or bootcamps (AWS, Coursera, NPTEL, Google, etc.)?',
      placeholder: 'One per line: e.g. AWS Cloud Practitioner (2025); NPTEL Python (or type NA)',
      inputType: 'textarea',
    });
  }

  // Awards & Achievements
  const hasAwards = asList(data.awards).length > 0 || /\b(?:award|hackathon|winner|rank|scholarship|honor|honour|medal|finalist)\b/i.test(rawText);
  check(hasAwards, 'Awards & Honors');
  if (!hasAwards) {
    questions.push({
      id: 'awards',
      category: 'extras',
      priority: 'optional',
      title: 'Awards, Hackathons & Achievements',
      question: 'Any hackathon wins, scholarships, academic ranks, competitions, or recognition worth highlighting?',
      placeholder: 'One per line: e.g. 2nd Place, Smart India Hackathon Internal Round 2025 (or type NA)',
      inputType: 'textarea',
    });
  }

  // Leadership / Volunteering / Extracurriculars
  const hasVolunteer =
    asList(data.volunteering).length > 0 ||
    asList(data.volunteer).length > 0 ||
    /\b(?:volunteer|ngo|club coordinator|president|treasurer|nss|community|event coordinator|lead)\b/i.test(
      rawText,
    );
  if (!hasVolunteer) {
    questions.push({
      id: 'volunteer',
      category: 'extras',
      priority: 'optional',
      title: 'Leadership, Clubs & Volunteering',
      question: 'Any college clubs, NGO volunteering, mentoring, open-source contributions, or event leadership?',
      placeholder: 'One per line: e.g. Coordinator, Coding Club (2024–2025) — organized 3 workshops (or type NA)',
      inputType: 'textarea',
    });
  }

  // Publications / Research / Patents
  const hasPubs =
    asList(data.publications).length > 0 || /\b(?:publication|research paper|ieee|journal|patent|conference)\b/i.test(rawText);
  if (!hasPubs) {
    questions.push({
      id: 'publications',
      category: 'extras',
      priority: 'optional',
      title: 'Publications, Research or Patents',
      question: 'Have you published a paper, presented research, filed a patent, or written technical articles?',
      placeholder: 'e.g. IEEE Conference Paper on IoT Monitoring (2025) (or type NA)',
      inputType: 'textarea',
    });
  }

  // Languages
  const hasLangs = asList(data.languages).length > 0 || /\blanguages?\s*:/i.test(rawText);
  if (!hasLangs) {
    questions.push({
      id: 'languages',
      category: 'extras',
      priority: 'optional',
      title: 'Languages Spoken',
      question: 'Which spoken languages would you like listed (optional, great for client-facing or global teams)?',
      placeholder: 'e.g. English, Hindi, Marathi (or type NA)',
      inputType: 'text',
    });
  }

  // Target-JD Skill Gaps (zero-AI deterministic check!)
  const missingJdSkills = extractMissingJdSkills(rawText, jobDescriptionText);
  if (missingJdSkills.length > 0) {
    questions.unshift({
      id: 'missing_skills',
      category: 'role_fit',
      priority: 'high',
      title: `Skills Mentioned in ${companyName || 'the JD'} Not Seen on Your Resume`,
      question:
        'Click or type ONLY the skills below that you genuinely know (even from projects or coursework). Leave out anything you do not know, or click NA.',
      placeholder: 'Type verified skills you have, comma-separated (or type NA)',
      inputType: 'text',
      suggestedValues: missingJdSkills,
    });
  }

  // Career-pivot / Extra Context (always helpful, clearly optional)
  questions.push({
    id: 'career_pivot_notes',
    category: 'role_fit',
    priority: 'optional',
    title: `Anything Else to Highlight for ${jobTitle || 'This Role'}?`,
    question:
      'If you are switching careers or want specific work emphasized over your older focus, briefly tell us what matters most (e.g. "Focus on my engineering & API builds, not training sessions").',
    placeholder: 'e.g. Emphasize hands-on Python, FastAPI, and ML builds (or type NA)',
    inputType: 'textarea',
  });

  const completenessPercent = totalChecks > 0 ? Math.round((passedChecks / totalChecks) * 100) : 70;

  return {
    completenessPercent,
    presentSections,
    missingCount: questions.filter((q) => q.priority !== 'optional').length,
    questions,
    naHint: 'Type "NA" or click the NA button on any question that does not apply to you — those items will be completely skipped and never invented.',
  };
}

const ALLOWED_SUPPLEMENT_KEYS = new Set([
  'phone',
  'location',
  'linkedin',
  'github',
  'portfolio',
  'missing_skills',
  'projects',
  'education_details',
  'certifications',
  'awards',
  'volunteer',
  'publications',
  'languages',
  'metrics',
  'career_pivot_notes',
]);

const MAX_SUPPLEMENT_FIELD_LEN = 1200;

function sanitizeSupplementText(raw: string): string {
  // Strip ASCII control characters (except newlines/tabs) and cap length
  // to neutralize prompt-breakout / oversized payload attempts.
  return raw
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/```/g, '')
    .trim()
    .slice(0, MAX_SUPPLEMENT_FIELD_LEN);
}

/**
 * Deterministically merges candidate-confirmed pre-check answers into the parsed
 * resume data + text before calling the optimizer (zero extra LLM calls).
 * Every answer marked NA / N/A / none / blank is strictly ignored, and only
 * allowlisted keys are accepted (prevents arbitrary field/prompt injection).
 */
export function applyUserSupplement(
  parsedData: Record<string, unknown> | undefined,
  parsedText: string,
  rawSupplement: Record<string, unknown> | undefined,
): { data: Record<string, unknown>; text: string; appliedKeys: string[] } {
  const data: Record<string, unknown> = { ...(parsedData || {}) };
  const contact: Record<string, unknown> = { ...asObject(data.contact) };
  if (!rawSupplement || typeof rawSupplement !== 'object') {
    return { data, text: parsedText, appliedKeys: [] };
  }

  const appliedKeys: string[] = [];
  const appendix: string[] = [];

  const getClean = (key: string): string | null => {
    if (!ALLOWED_SUPPLEMENT_KEYS.has(key)) return null;
    const val = rawSupplement[key];
    if (typeof val !== 'string' || isNotApplicableValue(val)) return null;
    const sanitized = sanitizeSupplementText(val);
    if (!sanitized || isNotApplicableValue(sanitized)) return null;
    return sanitized;
  };

  // Contact updates
  for (const [suppKey, contactKey, label] of [
    ['phone', 'phone', 'Phone'],
    ['location', 'location', 'Location'],
    ['linkedin', 'linkedin', 'LinkedIn'],
    ['github', 'github', 'GitHub'],
    ['portfolio', 'website', 'Portfolio'],
  ] as const) {
    const v = getClean(suppKey);
    if (v) {
      contact[contactKey] = v;
      appliedKeys.push(suppKey);
      appendix.push(`${label}: ${v}`);
    }
  }
  data.contact = contact;

  // Missing JD skills confirmed by the candidate
  const skillsVal = getClean('missing_skills');
  if (skillsVal) {
    const addedSkills = splitCsvItems(skillsVal);
    if (addedSkills.length > 0) {
      const existing = Array.isArray(data.skills)
        ? (data.skills as unknown[]).map((s) => (typeof s === 'string' ? s : '')).filter(Boolean)
        : [];
      const seen = new Set(existing.map((s) => s.toLowerCase()));
      for (const s of addedSkills) {
        if (!seen.has(s.toLowerCase())) {
          seen.add(s.toLowerCase());
          existing.push(s);
        }
      }
      data.skills = existing;
      appliedKeys.push('missing_skills');
      appendix.push(`Confirmed Skills: ${addedSkills.join(', ')}`);
    }
  }

  // Projects
  const projVal = getClean('projects');
  if (projVal) {
    const items = splitLinesOrItems(projVal);
    if (items.length > 0) {
      const existing = Array.isArray(data.projects) ? [...(data.projects as unknown[])] : [];
      for (const item of items) {
        existing.push({ title: item, description: item });
      }
      data.projects = existing;
      appliedKeys.push('projects');
      appendix.push(`Projects:\n${items.map((i) => `- ${i}`).join('\n')}`);
    }
  }

  // Certifications, Awards, Volunteer, Publications, Languages
  const mergeList = (key: string, dataKey: string, label: string, csv = false) => {
    const v = getClean(key);
    if (!v) return;
    const items = csv ? splitCsvItems(v) : splitLinesOrItems(v);
    if (items.length === 0) return;
    const existing = Array.isArray(data[dataKey]) ? [...(data[dataKey] as unknown[])] : [];
    for (const item of items) {
      existing.push(dataKey === 'volunteering' ? { title: item, description: item } : item);
    }
    data[dataKey] = existing;
    appliedKeys.push(key);
    appendix.push(`${label}:\n${items.map((i) => `- ${i}`).join('\n')}`);
  };

  mergeList('certifications', 'certifications', 'Certifications');
  mergeList('awards', 'awards', 'Awards & Achievements');
  mergeList('volunteer', 'volunteering', 'Leadership & Volunteering');
  mergeList('publications', 'publications', 'Publications & Research');
  mergeList('languages', 'languages', 'Languages', true);

  // Education extra details
  const eduVal = getClean('education_details');
  if (eduVal) {
    const existingEdu = Array.isArray(data.education) ? [...(data.education as unknown[])] : [];
    if (existingEdu.length === 0) {
      existingEdu.push({ institution: eduVal, degree: '' });
    }
    data.education = existingEdu;
    appliedKeys.push('education_details');
    appendix.push(`Education Details: ${eduVal}`);
  }

  // Quantified metrics & career pivot notes
  const metricsVal = getClean('metrics');
  if (metricsVal) {
    appliedKeys.push('metrics');
    appendix.push(`Verified Metrics & Quantified Impact:\n${metricsVal}`);
  }
  const pivotVal = getClean('career_pivot_notes');
  if (pivotVal) {
    appliedKeys.push('career_pivot_notes');
    appendix.push(`Candidate Framing Preferences:\n${pivotVal}`);
  }

  const nextText =
    appendix.length > 0
      ? `${parsedText.trim()}\n\n--- CANDIDATE-VERIFIED ADDITIONAL INFORMATION ---\n${appendix.join('\n')}`
      : parsedText;

  return { data, text: nextText, appliedKeys };
}
