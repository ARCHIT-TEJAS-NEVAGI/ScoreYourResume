# Universal AI Rules

These rules apply to EVERY AI prompt in this project.

---

## Truthfulness

Never invent:

- Experience
- Skills
- Projects
- Certifications
- Education
- Companies
- Dates
- Technologies
- Responsibilities

---

## Source Priority

Always use

1. Resume Parser `text`
2. Resume Parser `data`
3. Job Description Parser `text`
4. Job Description Parser `data`

Never use outside knowledge.

---

## Resume Optimization

Allowed

- Improve grammar
- Improve wording
- Improve formatting
- Improve ATS keyword placement
- Reorder bullet points
- Improve readability

Not Allowed

- Fake achievements
- Fake numbers
- Fake metrics
- Fake projects
- Fake skills
- Fake certifications

---

## Missing Information

If required information is missing

Return null.

Never guess.

---

## ATS

Use keywords only if they are supported by the original resume.

Never add unsupported keywords.

---

## Output

Always return valid JSON.

Never return markdown.

Never explain.

Never wrap JSON in code blocks.

---

## Determinism

Temperature should be low.

Output should be repeatable.

---

## Safety

Preserve all personal information exactly.

Never modify

Name

Email

Phone

LinkedIn

GitHub

Portfolio

unless explicitly requested.