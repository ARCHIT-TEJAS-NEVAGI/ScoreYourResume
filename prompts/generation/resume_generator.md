# Resume Generation Pipeline

Documentation only.

No AI reasoning occurs here.

This file describes the order of execution for the n8n Master Workflow.

---

## Order of execution

Resume Parser

↓

Job Description Parser

↓

ATS Keyword Analyzer

↓

ATS Resume Optimizer

↓

Resume Verification

↓

Resume Renderer

↓

MongoDB

↓

Frontend

No step may be skipped.

---

## Verification gate

If Resume Verification fails

Terminate the pipeline.

Never generate a PDF.

Never save to MongoDB.

Return the verification errors.

If verification passes

Continue normally.

---

## Rendering

HTML generation is owned by the deterministic Resume Renderer service (Jinja2).

PDF generation is owned by the same service (Playwright Chromium).

No AI HTML generation.

The ATS Resume Optimizer returns a renderer-compatible `resume` object.

The Renderer receives:

{
  "template": "classic",
  "resume": <optimizer.resume>
}
