import { safeHttpUrl, shortLinkLabel } from './normalizer.js';

interface SourceLink {
  label: string;
  url: string;
  context: string;
}

function asSourceLinks(val: unknown): SourceLink[] {
  if (!Array.isArray(val)) return [];
  const out: SourceLink[] = [];
  for (const item of val) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const url = safeHttpUrl(obj.url);
    if (!url) continue;
    out.push({
      label: shortLinkLabel(obj.label, url),
      url,
      context: asString(obj.context).toLowerCase(),
    });
  }
  return out;
}

const MATCH_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'using', 'from', 'into', 'project', 'link', 'live',
  'demo', 'presentation', 'github', 'certification', 'verify', 'credential',
  'certificate', 'website', 'portfolio', 'data', 'analysis', 'system', 'web', 'app',
]);

function matchTokens(text: string): Set<string> {
  return new Set(
    (text.toLowerCase().match(/[a-z0-9]+/g) || []).filter(
      (tok) => tok.length >= 3 && !MATCH_STOPWORDS.has(tok),
    ),
  );
}

function asObject(val: unknown): Record<string, unknown> {
  return val && typeof val === 'object' && !Array.isArray(val) ? (val as Record<string, unknown>) : {};
}

function asString(val: unknown): string {
  return typeof val === 'string' ? val.trim() : '';
}

function asStrings(val: unknown): string[] {
  if (typeof val === 'string') {
    return val
      .split(/\r?\n/)
      .map((s) => s.replace(/^[\-\*•◦‣⁃\uf0b7\s]+/, '').trim())
      .filter(Boolean);
  }
  if (!Array.isArray(val)) return [];
  const out: string[] = [];
  for (const item of val) {
    if (typeof item === 'string' && item.trim()) {
      out.push(item.trim());
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      const label = asString(obj.name) || asString(obj.title) || asString(obj.text);
      if (label) out.push(label);
    }
  }
  return out;
}

const PROJECT_SECTION_KEY_RE =
  /^(key\s+implementations?|key\s+projects?|selected\s+projects?|academic\s+projects?|personal\s+projects?|projects?)$/i;

/**
 * Deterministic RAG Source-of-Truth preservation layer.
 *
 * Treats the entire parsed uploaded resume as the authoritative retrieval base
 * and ensures that the optimized resume IMPROVES over it rather than dropping
 * projects, certifications, languages, awards, volunteer work, publications,
 * education, skills, headline, or custom sections.
 *
 * Never invents facts — every restored item comes strictly from the candidate's
 * own uploaded resume.
 */
export function preserveAllSourceSections(
  optimizedResume: Record<string, unknown>,
  sourceData: Record<string, unknown> | undefined,
  sourceText: string,
): Record<string, unknown> {
  const src = asObject(sourceData);
  const out: Record<string, unknown> = { ...optimizedResume };

  // 1. Preserve contact headline/title, contact info, and embedded profile links if dropped
  const outContact = { ...asObject(out.contact) };
  const srcContact = asObject(src.contact);
  const srcAllLinks = asSourceLinks(src.links);
  for (const field of ['title', 'email', 'phone', 'location']) {
    if (!asString(outContact[field]) && asString(srcContact[field])) {
      outContact[field] = asString(srcContact[field]);
    }
  }
  for (const field of ['linkedin', 'github', 'website']) {
    const outUrl = safeHttpUrl(outContact[field]);
    const srcUrl = safeHttpUrl(srcContact[field]);
    if (outUrl) {
      outContact[field] = outUrl;
    } else if (srcUrl) {
      outContact[field] = srcUrl;
    } else if (field === 'linkedin') {
      const found = srcAllLinks.find((l) => l.url.toLowerCase().includes('linkedin.com'));
      if (found) outContact[field] = found.url;
    } else if (field === 'github') {
      const found = srcAllLinks.find((l) =>
        /^https?:\/\/(?:www\.)?github\.com\/[^/?#]+\/?(?:[?#].*)?$/i.test(l.url),
      );
      if (found) outContact[field] = found.url;
    }
  }

  // Merge contact.links from source without duplicating linkedin/github/website
  const headerUsed = new Set(
    [safeHttpUrl(outContact.linkedin), safeHttpUrl(outContact.github), safeHttpUrl(outContact.website)].filter(
      (u): u is string => Boolean(u),
    ),
  );
  const mergedContactLinks: Array<{ label: string; url: string }> = [];
  for (const lk of [...asSourceLinks(outContact.links), ...asSourceLinks(srcContact.links)]) {
    if (headerUsed.has(lk.url)) continue;
    headerUsed.add(lk.url);
    mergedContactLinks.push({ label: lk.label, url: lk.url });
  }
  outContact.links = mergedContactLinks;
  out.contact = outContact;

  // 2. Merge back any real source skills accidentally dropped (deduped case-insensitively)
  const outSkills = asStrings(out.skills);
  const srcSkills = asStrings(src.skills);
  const skillSet = new Set(outSkills.map((s) => s.toLowerCase()));
  for (const s of srcSkills) {
    if (!skillSet.has(s.toLowerCase())) {
      skillSet.add(s.toLowerCase());
      outSkills.push(s);
    }
  }
  out.skills = outSkills;

  // 3. Preserve projects — also promote project-like additional_sections (e.g. KEY IMPLEMENTATIONS)
  const existingProjects = Array.isArray(out.projects) ? [...(out.projects as Array<Record<string, unknown>>)] : [];
  const projectKeySet = new Set(
    existingProjects
      .map((p) => (asString(p.name) || asString(p.title)).toLowerCase())
      .filter(Boolean),
  );

  const srcProjects = Array.isArray(src.projects) ? (src.projects as Array<Record<string, unknown>>) : [];
  for (const sp of srcProjects) {
    const name = asString(sp.name) || asString(sp.title);
    if (!name) continue;
    const spLinks = asSourceLinks(sp.links);
    const spUrl = safeHttpUrl(sp.url) || spLinks[0]?.url || null;
    if (spUrl && !spLinks.some((l) => l.url === spUrl)) {
      spLinks.unshift({ label: shortLinkLabel(null, spUrl), url: spUrl, context: '' });
    }
    const existingIdx = existingProjects.findIndex(
      (p) => (asString(p.name) || asString(p.title)).toLowerCase() === name.toLowerCase(),
    );
    if (existingIdx >= 0) {
      // Preserve embedded links/url on the AI-rewritten project entry
      const ep = { ...existingProjects[existingIdx] };
      const epLinks = asSourceLinks(ep.links).map((l) => ({ label: l.label, url: l.url }));
      const epSeen = new Set(epLinks.map((l) => l.url));
      for (const l of spLinks) {
        if (!epSeen.has(l.url)) {
          epSeen.add(l.url);
          epLinks.push({ label: l.label, url: l.url });
        }
      }
      ep.url = safeHttpUrl(ep.url) || spUrl || epLinks[0]?.url || null;
      ep.links = epLinks;
      existingProjects[existingIdx] = ep;
      continue;
    }
    if (projectKeySet.has(name.toLowerCase())) continue;
    projectKeySet.add(name.toLowerCase());
    existingProjects.push({
      name,
      role: asString(sp.role) || null,
      url: spUrl,
      links: spLinks.map((l) => ({ label: l.label, url: l.url })),
      technologies: asStrings(sp.technologies),
      start: asString(sp.start) || asString(sp.dates) || null,
      end: asString(sp.end) || null,
      current: Boolean(sp.current),
      date_range: null,
      description: asString(sp.description) || null,
      bullets: asStrings(sp.bullets).length > 0 ? asStrings(sp.bullets) : asStrings(sp.description),
    });
  }

  // Fallback: attach any project-matching links from src.links if AI renamed a project slightly
  const projectCandidateLinks = srcAllLinks.filter((l) => {
    const low = l.url.toLowerCase();
    return (
      !low.includes('linkedin.com') &&
      !/^https?:\/\/(?:www\.)?github\.com\/[^/?#]+\/?(?:[?#].*)?$/i.test(l.url) &&
      !/credly\.com|coursera\.org\/(?:verify|account\/accomplishments)|udemy\.com\/certificate|codebasics\.io\/certificate|nptel\.ac\.in/i.test(
        low,
      ) &&
      (/github\.com\/[^/?#]+\/[^/?#]+/i.test(low) ||
        /project link|live demo|presentation link|demo/i.test(l.label))
    );
  });
  for (const l of projectCandidateLinks) {
    const lTokens = matchTokens(`${l.context} ${l.url}`);
    let bestIdx = -1;
    let bestScore = 0;
    for (let i = 0; i < existingProjects.length; i += 1) {
      const pName = asString(existingProjects[i].name) || asString(existingProjects[i].title);
      const pTokens = matchTokens(pName);
      let score = 0;
      for (const tok of pTokens) {
        if (lTokens.has(tok)) score += 1;
      }
      if (pName.length >= 6 && l.context.includes(pName.toLowerCase())) score += 5;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0 && bestScore >= 2) {
      const ep = { ...existingProjects[bestIdx] };
      const epLinks = asSourceLinks(ep.links).map((x) => ({ label: x.label, url: x.url }));
      if (!epLinks.some((x) => x.url === l.url)) {
        epLinks.push({ label: l.label, url: l.url });
      }
      ep.url = safeHttpUrl(ep.url) || l.url;
      ep.links = epLinks;
      existingProjects[bestIdx] = ep;
    }
  }

  // Promote project-like additional_sections from source data if missing from projects
  const srcAdditionalObj =
    src.additional_sections && typeof src.additional_sections === 'object' && !Array.isArray(src.additional_sections)
      ? (src.additional_sections as Record<string, unknown>)
      : {};
  const promotedKeys = new Set<string>();
  for (const [secTitle, secVal] of Object.entries(srcAdditionalObj)) {
    if (!PROJECT_SECTION_KEY_RE.test(secTitle.trim())) continue;
    const items = asStrings(secVal);
    if (items.length === 0) continue;
    promotedKeys.add(secTitle.trim().toLowerCase());
    for (const item of items) {
      const cleanName = item.length > 90 ? item.slice(0, 90).trim() : item;
      if (projectKeySet.has(cleanName.toLowerCase())) continue;
      projectKeySet.add(cleanName.toLowerCase());
      existingProjects.push({
        name: cleanName,
        role: null,
        url: null,
        technologies: [],
        start: null,
        end: null,
        current: false,
        date_range: null,
        description: item.length > 90 ? item : null,
        bullets: [],
      });
    }
  }
  out.projects = existingProjects;

  // 4. Preserve education if optimizer dropped it
  const outEdu = Array.isArray(out.education) ? (out.education as unknown[]) : [];
  const srcEdu = Array.isArray(src.education) ? (src.education as unknown[]) : [];
  if (outEdu.length === 0 && srcEdu.length > 0) {
    out.education = srcEdu;
  }

  // 5. Preserve certifications, languages, awards, volunteer, publications
  const mergeSimpleList = (
    targetKey: 'certifications' | 'languages' | 'awards' | 'publications',
    srcKey: string,
    labelField: 'name' | 'title',
  ) => {
    const existing = Array.isArray(out[targetKey]) ? [...(out[targetKey] as Array<Record<string, unknown>>)] : [];
    const seen = new Set(
      existing.map((e) => (typeof e === 'string' ? e : asString(e[labelField])).toLowerCase()).filter(Boolean),
    );
    const srcItems = asStrings(src[srcKey]);
    for (const item of srcItems) {
      if (seen.has(item.toLowerCase())) continue;
      seen.add(item.toLowerCase());
      existing.push(
        targetKey === 'languages'
          ? { name: item, proficiency: null }
          : targetKey === 'certifications'
            ? { name: item, issuer: null, date: null, url: null }
            : targetKey === 'publications'
              ? { title: item, venue: null, authors: [], date: null, url: null, description: null }
              : { title: item, issuer: null, date: null, description: null },
      );
    }
    out[targetKey] = existing;
  };

  mergeSimpleList('certifications', 'certifications', 'name');
  mergeSimpleList('languages', 'languages', 'name');
  mergeSimpleList('awards', 'awards', 'title');
  mergeSimpleList('publications', 'publications', 'title');

  // Attach embedded certification/credential URLs from src.links to matching certifications
  const certLinks = srcAllLinks.filter((l) =>
    /credly\.com|coursera\.org\/(?:verify|account\/accomplishments)|udemy\.com\/certificate|codebasics\.io\/certificate|nptel\.ac\.in|badgr\.com|accredible\.com/i.test(
      l.url,
    ) || /verify credential|certification link|certificate/i.test(l.label),
  );
  if (certLinks.length > 0 && Array.isArray(out.certifications)) {
    const certs: Array<Record<string, unknown>> = (
      out.certifications as Array<Record<string, unknown> | string>
    ).map((c) => (typeof c === 'string' ? { name: c, issuer: null, date: null, url: null } : { ...c }));
    const usedCertUrls = new Set(certs.map((c) => safeHttpUrl(c.url)).filter((u): u is string => Boolean(u)));
    for (const c of certs) {
      if (safeHttpUrl(c.url)) continue;
      const cName = asString(c.name) || asString(c.title);
      const cTokens = matchTokens(cName);
      if (cTokens.size === 0) continue;
      let bestUrl: string | null = null;
      let bestScore = 0;
      for (const cl of certLinks) {
        if (usedCertUrls.has(cl.url)) continue;
        const lTokens = matchTokens(`${cl.context} ${cl.url}`);
        let score = 0;
        for (const tok of cTokens) {
          if (lTokens.has(tok)) score += 1;
        }
        if (score > bestScore) {
          bestScore = score;
          bestUrl = cl.url;
        }
      }
      if (bestUrl && bestScore >= 2) {
        c.url = bestUrl;
        usedCertUrls.add(bestUrl);
      }
    }
    // If there is exactly 1 unmatched cert and 1 unmatched cert link, pair them cleanly
    const unmatchedCerts = certs.filter((c) => !safeHttpUrl(c.url));
    const unmatchedLinks = certLinks.filter((cl) => !usedCertUrls.has(cl.url));
    if (unmatchedCerts.length === 1 && unmatchedLinks.length === 1) {
      unmatchedCerts[0].url = unmatchedLinks[0].url;
    }
    out.certifications = certs;
  }

  // Volunteer (source parser uses `volunteering`, renderer uses `volunteer`)
  const outVol = Array.isArray(out.volunteer) ? (out.volunteer as unknown[]) : [];
  const srcVol = Array.isArray(src.volunteering)
    ? (src.volunteering as unknown[])
    : Array.isArray(src.volunteer)
      ? (src.volunteer as unknown[])
      : [];
  if (outVol.length === 0 && srcVol.length > 0) {
    out.volunteer = srcVol;
  }

  // 6. Preserve every custom section from additional_sections (e.g. Core Expertise, Interests, Patents)
  const existingAdd: Array<{ title: string; items: string[]; description: string | null }> = Array.isArray(
    out.additional_sections,
  )
    ? (out.additional_sections as Array<Record<string, unknown>>)
        .map((sec) => ({
          title: asString(sec.title),
          items: asStrings(sec.items),
          description: asString(sec.description) || null,
        }))
        .filter((s) => s.title.length > 0)
    : [];
  const addSeen = new Set(existingAdd.map((s) => s.title.toLowerCase()));

  for (const [title, val] of Object.entries(srcAdditionalObj)) {
    const cleanTitle = title.trim();
    const key = cleanTitle.toLowerCase();
    if (!cleanTitle || addSeen.has(key) || promotedKeys.has(key)) continue;
    const items = asStrings(val);
    if (items.length === 0) continue;
    addSeen.add(key);
    existingAdd.push({ title: cleanTitle, items, description: null });
  }

  // Also rescue "interests" / "references" when present in parser output
  for (const [srcKey, label] of [
    ['interests', 'Interests'],
    ['references', 'References'],
  ] as const) {
    const items = asStrings(src[srcKey]);
    if (items.length > 0 && !addSeen.has(label.toLowerCase())) {
      addSeen.add(label.toLowerCase());
      existingAdd.push({ title: label, items, description: null });
    }
  }

  out.additional_sections = existingAdd;
  return out;
}
