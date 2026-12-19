import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  TabStopPosition,
  TabStopType,
  TextRun,
} from 'docx';
import { normalizeResumeForRenderer } from './normalizer.js';
import type { TemplateKey } from '../types.js';

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function strList(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean);
}

function formatDateRange(entry: Record<string, unknown>): string {
  if (typeof entry.date_range === 'string' && entry.date_range.trim()) return entry.date_range.trim();
  const start = str(entry.start);
  const end = entry.current ? 'Present' : str(entry.end);
  if (start && end) return `${start} – ${end}`;
  return start || end;
}

function sectionHeader(title: string, accentHex: string): Paragraph {
  return new Paragraph({
    heading: HeadingLevel.HEADING_2,
    spacing: { before: 200, after: 80 },
    border: {
      bottom: { color: accentHex, size: 8, style: BorderStyle.SINGLE, space: 2 },
    },
    children: [
      new TextRun({
        text: title.toUpperCase(),
        bold: true,
        size: 20,
        color: accentHex,
        font: 'Calibri',
      }),
    ],
  });
}

function roleRow(left: string, right: string, sub?: string): Paragraph[] {
  const out: Paragraph[] = [
    new Paragraph({
      spacing: { before: 110, after: 20 },
      tabStops: [{ type: TabStopType.RIGHT, position: TabStopPosition.MAX }],
      children: [
        new TextRun({ text: left, bold: true, size: 21, color: '161614', font: 'Calibri' }),
        ...(right
          ? [new TextRun({ text: `\t${right}`, size: 19, color: '525049', font: 'Calibri' })]
          : []),
      ],
    }),
  ];
  if (sub) {
    out.push(
      new Paragraph({
        spacing: { after: 30 },
        children: [new TextRun({ text: sub, italics: true, size: 19, color: '525049', font: 'Calibri' })],
      }),
    );
  }
  return out;
}

function bulletParagraph(text: string): Paragraph {
  return new Paragraph({
    bullet: { level: 0 },
    spacing: { after: 35 },
    children: [new TextRun({ text, size: 20, color: '24231F', font: 'Calibri' })],
  });
}

/**
 * Generates an ATS-safe, single-column A4 Microsoft Word (.docx) document
 * from the normalized structured resume JSON.
 */
export async function generateResumeDocx(
  rawResume: Record<string, unknown>,
  template: TemplateKey = 'classic',
): Promise<Buffer> {
  const resume = normalizeResumeForRenderer(rawResume) as Record<string, unknown>;
  const contact = (resume.contact || {}) as Record<string, unknown>;
  const accentHex =
    template === 'modern'
      ? 'C24124'
      : template === 'executive'
        ? '1F5143'
        : template === 'technical'
          ? '1E293B'
          : '161614';

  const headerAlignment =
    template === 'classic' || template === 'executive'
      ? AlignmentType.CENTER
      : AlignmentType.LEFT;

  const children: Paragraph[] = [];

  // Name & Contact Header
  const fullName = str(contact.name) || 'Candidate';
  children.push(
    new Paragraph({
      alignment: headerAlignment,
      spacing: { after: 40 },
      children: [
        new TextRun({
          text: fullName,
          bold: true,
          size: 36,
          color: accentHex,
          font: template === 'classic' || template === 'executive' ? 'Georgia' : 'Calibri',
        }),
      ],
    }),
  );

  const headline = str(contact.title);
  if (headline) {
    children.push(
      new Paragraph({
        alignment: headerAlignment,
        spacing: { after: 40 },
        children: [new TextRun({ text: headline, size: 21, color: '525049', font: 'Calibri' })],
      }),
    );
  }

  const contactBits = [
    str(contact.email),
    str(contact.phone),
    str(contact.location),
    str(contact.linkedin),
    str(contact.github),
    str(contact.website),
  ].filter(Boolean);

  if (contactBits.length > 0) {
    children.push(
      new Paragraph({
        alignment: headerAlignment,
        spacing: { after: 140 },
        border: {
          bottom: { color: 'DDD4C3', size: 6, style: BorderStyle.SINGLE, space: 6 },
        },
        children: [
          new TextRun({
            text: contactBits.join('  |  '),
            size: 18,
            color: '525049',
            font: 'Calibri',
          }),
        ],
      }),
    );
  }

  // Summary
  const summary = str(resume.summary);
  if (summary) {
    children.push(sectionHeader('Professional Summary', accentHex));
    children.push(
      new Paragraph({
        spacing: { after: 80 },
        children: [new TextRun({ text: summary, size: 20, color: '24231F', font: 'Calibri' })],
      }),
    );
  }

  const skills = strList(resume.skills);
  const addSkillsSection = () => {
    if (skills.length === 0) return;
    children.push(sectionHeader('Skills', accentHex));
    children.push(
      new Paragraph({
        spacing: { after: 80 },
        children: [new TextRun({ text: skills.join('  •  '), size: 20, color: '24231F', font: 'Calibri' })],
      }),
    );
  };

  // Technical template surfaces skills first
  if (template === 'technical') addSkillsSection();

  // Experience
  const experience = Array.isArray(resume.experience)
    ? (resume.experience as Array<Record<string, unknown>>)
    : [];
  if (experience.length > 0) {
    children.push(sectionHeader('Experience', accentHex));
    for (const exp of experience) {
      const title = str(exp.title) || 'Role';
      const company = str(exp.company);
      const location = str(exp.location);
      const dateStr = formatDateRange(exp);
      const left = company ? `${title} — ${company}` : title;
      children.push(...roleRow(left, dateStr, location || undefined));

      const bullets = strList(exp.bullets);
      if (bullets.length > 0) {
        for (const b of bullets) children.push(bulletParagraph(b));
      } else if (str(exp.description)) {
        children.push(
          new Paragraph({
            spacing: { after: 40 },
            children: [new TextRun({ text: str(exp.description), size: 20, color: '24231F', font: 'Calibri' })],
          }),
        );
      }
    }
  }

  // Projects
  const projects = Array.isArray(resume.projects)
    ? (resume.projects as Array<Record<string, unknown>>)
    : [];
  if (projects.length > 0) {
    children.push(sectionHeader('Projects', accentHex));
    for (const proj of projects) {
      const name = str(proj.name) || 'Project';
      const tech = strList(proj.technologies);
      const dateStr = formatDateRange(proj);
      const sub = [str(proj.role), tech.length > 0 ? tech.join(', ') : '', str(proj.url)]
        .filter(Boolean)
        .join(' · ');
      children.push(...roleRow(name, dateStr, sub || undefined));

      const bullets = strList(proj.bullets);
      if (bullets.length > 0) {
        for (const b of bullets) children.push(bulletParagraph(b));
      } else if (str(proj.description)) {
        children.push(
          new Paragraph({
            spacing: { after: 40 },
            children: [new TextRun({ text: str(proj.description), size: 20, color: '24231F', font: 'Calibri' })],
          }),
        );
      }
    }
  }

  if (template !== 'technical') addSkillsSection();

  // Education
  const education = Array.isArray(resume.education)
    ? (resume.education as Array<Record<string, unknown>>)
    : [];
  if (education.length > 0) {
    children.push(sectionHeader('Education', accentHex));
    for (const edu of education) {
      const inst = str(edu.institution) || 'Institution';
      const degreeParts = [str(edu.degree), str(edu.field)].filter(Boolean).join(' in ');
      const gpa = str(edu.gpa) ? `GPA: ${str(edu.gpa)}` : '';
      const sub = [degreeParts, gpa, str(edu.location)].filter(Boolean).join(' · ');
      children.push(...roleRow(inst, formatDateRange(edu), sub || undefined));
      for (const b of strList(edu.bullets)) children.push(bulletParagraph(b));
    }
  }

  // Certifications
  const certs = strList(resume.certifications);
  if (certs.length > 0) {
    children.push(sectionHeader('Certifications', accentHex));
    for (const c of certs) children.push(bulletParagraph(c));
  }

  // Awards
  const awards = strList(resume.awards);
  if (awards.length > 0) {
    children.push(sectionHeader('Awards & Honors', accentHex));
    for (const a of awards) children.push(bulletParagraph(a));
  }

  // Languages
  const langs = strList(resume.languages);
  if (langs.length > 0) {
    children.push(sectionHeader('Languages', accentHex));
    children.push(
      new Paragraph({
        spacing: { after: 60 },
        children: [new TextRun({ text: langs.join('  •  '), size: 20, color: '24231F', font: 'Calibri' })],
      }),
    );
  }

  // Additional sections
  const additional = Array.isArray(resume.additional_sections)
    ? (resume.additional_sections as Array<Record<string, unknown>>)
    : [];
  for (const sec of additional) {
    const title = str(sec.title);
    const items = strList(sec.items);
    const desc = str(sec.description);
    if (!title || (items.length === 0 && !desc)) continue;
    children.push(sectionHeader(title, accentHex));
    if (desc) {
      children.push(
        new Paragraph({
          spacing: { after: 40 },
          children: [new TextRun({ text: desc, size: 20, color: '24231F', font: 'Calibri' })],
        }),
      );
    }
    for (const it of items) children.push(bulletParagraph(it));
  }

  const doc = new Document({
    creator: 'Score Your Resume — Archit Nevagi',
    title: `${fullName} — Resume`,
    description: 'ATS-optimized resume exported from Score Your Resume',
    sections: [
      {
        properties: {
          page: {
            size: { width: 11906, height: 16838 }, // A4 in twips
            margin: { top: 720, right: 720, bottom: 720, left: 720 }, // 0.5 in
          },
        },
        children,
      },
    ],
  });

  return Buffer.from(await Packer.toBuffer(doc));
}
