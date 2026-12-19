/**
 * MongoDB Atlas Index Build Script
 * AI ATS Resume Generator
 *
 * Run with mongosh:
 *   mongosh "mongodb+srv://<user>:<pass>@<cluster>/ats_resume_generator" indexes.js
 *
 * Idempotent: createIndex() is a no-op if an index with the same name already exists.
 */

use("ats_resume_generator");

// ─────────────────────────────────────────────
// 1. users
// ─────────────────────────────────────────────

// Unique email (store emails lowercased at write time).
db.users.createIndex(
  { email: 1 },
  { unique: true, name: "uq_users_email" }
);

// Unique Google OAuth sub; sparse so email/password-only accounts remain valid.
db.users.createIndex(
  { googleId: 1 },
  { unique: true, sparse: true, name: "uq_users_googleId" }
);

// Support "recently active users" / admin panels.
db.users.createIndex(
  { lastLogin: 1 },
  { name: "ix_users_lastLogin" }
);

// ─────────────────────────────────────────────
// 2. resumes
// ─────────────────────────────────────────────

// Primary read path: list a user's resumes, most recent first.
db.resumes.createIndex(
  { userId: 1, uploadedAt: -1 },
  { name: "ix_resumes_userId_uploadedAt" }
);

// Cross-user analytics / admin queries on upload time.
db.resumes.createIndex(
  { uploadedAt: 1 },
  { name: "ix_resumes_uploadedAt" }
);

// Optional: per-user filtering by file type (e.g. "only PDFs").
db.resumes.createIndex(
  { userId: 1, fileType: 1 },
  { name: "ix_resumes_userId_fileType" }
);

// ─────────────────────────────────────────────
// 3. job_descriptions
// ─────────────────────────────────────────────

// Primary read path: list a user's JDs, most recent first.
db.job_descriptions.createIndex(
  { userId: 1, uploadedAt: -1 },
  { name: "ix_jobdescriptions_userId_uploadedAt" }
);

// Cross-user analytics.
db.job_descriptions.createIndex(
  { uploadedAt: 1 },
  { name: "ix_jobdescriptions_uploadedAt" }
);

// ─────────────────────────────────────────────
// 4. generated_resumes
// ─────────────────────────────────────────────

// Primary read path: a user's generated resumes, newest first.
db.generated_resumes.createIndex(
  { userId: 1, generatedAt: -1 },
  { name: "ix_generatedresumes_userId_generatedAt" }
);

// Reverse-lookup: all outputs produced from one source resume.
db.generated_resumes.createIndex(
  { resumeId: 1 },
  { name: "ix_generatedresumes_resumeId" }
);

// Reverse-lookup: all outputs targeting one JD.
db.generated_resumes.createIndex(
  { jobDescriptionId: 1 },
  { name: "ix_generatedresumes_jobDescriptionId" }
);

// Spec-required index: filter/browse generations by target company.
db.generated_resumes.createIndex(
  { companyName: 1 },
  { name: "ix_generatedresumes_companyName" }
);

// Dedup guard: "was this resume already optimized for this JD?"
db.generated_resumes.createIndex(
  { resumeId: 1, jobDescriptionId: 1 },
  { name: "ix_generatedresumes_resumeId_jobDescriptionId" }
);

// ─────────────────────────────────────────────
// 5. generation_history
// ─────────────────────────────────────────────

// Primary read path: a user's generation history, newest first.
db.generation_history.createIndex(
  { userId: 1, createdAt: -1 },
  { name: "ix_generationhistory_userId_createdAt" }
);

// Ops monitoring: status queues + failure backlogs by age.
db.generation_history.createIndex(
  { status: 1, createdAt: -1 },
  { name: "ix_generationhistory_status_createdAt" }
);

// Retention: delete history rows older than 90 days.
// TTL requires a single-field index on the date field.
db.generation_history.createIndex(
  { createdAt: 1 },
  { name: "ttl_generationhistory_createdAt", expireAfterSeconds: 7776000 }
);

// Sparse: generatedResumeId is absent while queued/processing.
db.generation_history.createIndex(
  { generatedResumeId: 1 },
  { name: "ix_generationhistory_generatedResumeId", sparse: true }
);

print("All indexes created.");
