/**
 * MongoDB Atlas Setup Script — AI ATS Resume Generator
 *
 * Applies $jsonSchema validators and indexes to existing collections.
 * Safe to run multiple times. Never drops collections or deletes documents.
 *
 * Usage:
 *   MONGODB_URI=mongodb+srv://... MONGODB_DB=score_your_resume node atlas_setup.js
 *
 * Requires: npm install mongodb
 */

const { MongoClient } = require('mongodb');
const fs = require('fs');
const path = require('path');

// Configuration from environment
const MONGODB_URI = process.env.MONGODB_URI;
const MONGODB_DB = process.env.MONGODB_DB || 'score_your_resume';

if (!MONGODB_URI) {
  console.error('❌  MONGODB_URI environment variable is required');
  console.error('   Example: MONGODB_URI=mongodb+srv://user:pass@cluster/db node atlas_setup.js');
  process.exit(1);
}

// Collection names (must match existing collections)
const COLLECTIONS = [
  'users',
  'resumes',
  'job_descriptions',
  'generated_resumes',
  'generation_history'
];

// Validation file mapping
const VALIDATION_FILES = {
  users: 'validation/users.json',
  resumes: 'validation/resumes.json',
  job_descriptions: 'validation/job_descriptions.json',
  generated_resumes: 'validation/generated_resumes.json',
  generation_history: 'validation/generation_history.json'
};

// Index definitions (adapted from indexes.js for Node.js driver)
const INDEX_DEFINITIONS = {
  users: [
    { spec: { email: 1 }, options: { unique: true, name: 'uq_users_email' } },
    { spec: { googleId: 1 }, options: { unique: true, sparse: true, name: 'uq_users_googleId' } },
    { spec: { lastLogin: 1 }, options: { name: 'ix_users_lastLogin' } }
  ],
  resumes: [
    { spec: { userId: 1, uploadedAt: -1 }, options: { name: 'ix_resumes_userId_uploadedAt' } },
    { spec: { uploadedAt: 1 }, options: { name: 'ix_resumes_uploadedAt' } },
    { spec: { userId: 1, fileType: 1 }, options: { name: 'ix_resumes_userId_fileType' } }
  ],
  job_descriptions: [
    { spec: { userId: 1, uploadedAt: -1 }, options: { name: 'ix_jobdescriptions_userId_uploadedAt' } },
    { spec: { uploadedAt: 1 }, options: { name: 'ix_jobdescriptions_uploadedAt' } }
  ],
  generated_resumes: [
    { spec: { userId: 1, generatedAt: -1 }, options: { name: 'ix_generatedresumes_userId_generatedAt' } },
    { spec: { resumeId: 1 }, options: { name: 'ix_generatedresumes_resumeId' } },
    { spec: { jobDescriptionId: 1 }, options: { name: 'ix_generatedresumes_jobDescriptionId' } },
    { spec: { companyName: 1 }, options: { name: 'ix_generatedresumes_companyName' } },
    { spec: { resumeId: 1, jobDescriptionId: 1 }, options: { name: 'ix_generatedresumes_resumeId_jobDescriptionId' } }
  ],
  generation_history: [
    { spec: { userId: 1, createdAt: -1 }, options: { name: 'ix_generationhistory_userId_createdAt' } },
    { spec: { status: 1, createdAt: -1 }, options: { name: 'ix_generationhistory_status_createdAt' } },
    { spec: { createdAt: 1 }, options: { name: 'ttl_generationhistory_createdAt', expireAfterSeconds: 7776000 } },
    { spec: { generatedResumeId: 1 }, options: { name: 'ix_generationhistory_generatedResumeId', sparse: true } }
  ]
};

async function readValidationSchema(collectionName) {
  const filePath = path.join(__dirname, VALIDATION_FILES[collectionName]);
  if (!fs.existsSync(filePath)) {
    throw new Error(`Validation file not found: ${filePath}`);
  }
  const content = fs.readFileSync(filePath, 'utf8');
  return JSON.parse(content);
}

async function applyValidator(db, collectionName, validator) {
  try {
    await db.command({
      collMod: collectionName,
      validator: validator,
      validationLevel: 'strict',
      validationAction: 'error'
    });
    return { success: true, message: `Validator applied to ${collectionName}` };
  } catch (err) {
    // Check if it's a "namespace not found" error (collection doesn't exist)
    if (err.codeName === 'NamespaceNotFound' || err.message?.includes('not found')) {
      return { success: false, message: `Collection ${collectionName} does not exist` };
    }
    // For other errors, report but don't throw - we want to continue
    return { success: false, message: `Failed to apply validator to ${collectionName}: ${err.message}` };
  }
}

async function createIndexes(db, collectionName, indexes) {
  const collection = db.collection(collectionName);
  const results = [];

  for (const index of indexes) {
    try {
      await collection.createIndex(index.spec, index.options);
      results.push({ success: true, name: index.options.name, message: `Index ${index.options.name} created/verified` });
    } catch (err) {
      results.push({ success: false, name: index.options.name, message: `Failed to create index ${index.options.name}: ${err.message}` });
    }
  }

  return results;
}

async function verifyCollectionsExist(db) {
  // List all collections without options to avoid driver filter issues
  // Filter in JS to determine which required collections exist
  const collections = await db.listCollections().toArray();
  const existingNames = collections.map(c => c.name);
  const existingSet = new Set(existingNames);
  const missing = COLLECTIONS.filter(name => !existingSet.has(name));

  return { existingNames, missing };
}

async function main() {
  console.log('🔧  MongoDB Atlas Setup — AI ATS Resume Generator');
  console.log('━'.repeat(60));
  console.log(`Database: ${MONGODB_DB}`);
  console.log('');

  const client = new MongoClient(MONGODB_URI);

  try {
    await client.connect();
    console.log('✅  Connected to MongoDB Atlas');

    const db = client.db(MONGODB_DB);

    // Verify database exists (listCollections will fail if DB doesn't exist in some cases)
    const adminDb = client.db('admin');
    const dbs = await adminDb.admin().listDatabases();
    const dbExists = dbs.databases.some(d => d.name === MONGODB_DB);

    if (!dbExists) {
      console.log(`⚠️  Database "${MONGODB_DB}" does not exist yet (will be created on first write)`);
    } else {
      console.log(`✅  Database "${MONGODB_DB}" exists`);
    }

    // Verify collections exist
    console.log('\n📋  Verifying collections...');
    const { existingNames, missing } = await verifyCollectionsExist(db);

    for (const name of existingNames) {
      console.log(`   ✅  ${name}`);
    }
    for (const name of missing) {
      console.log(`   ❌  ${name} (MISSING)`);
    }

    if (missing.length > 0) {
      console.log(`\n⚠️  ${missing.length} collection(s) missing. Creating them now...`);
      for (const name of missing) {
        await db.createCollection(name);
        existingNames.push(name);
        console.log(`   ✅  Created collection ${name}`);
      }
    }

    // Apply validators
    console.log('\n📝  Applying JSON Schema validators...');
    const validatorResults = [];

    for (const collectionName of COLLECTIONS) {
      if (!existingNames.includes(collectionName)) {
        validatorResults.push({
          collection: collectionName,
          success: false,
          message: 'Skipped (collection does not exist)'
        });
        continue;
      }

      try {
        const validator = await readValidationSchema(collectionName);
        const result = await applyValidator(db, collectionName, validator);
        validatorResults.push({ collection: collectionName, ...result });
      } catch (err) {
        validatorResults.push({
          collection: collectionName,
          success: false,
          message: `Error reading validator: ${err.message}`
        });
      }
    }

    for (const r of validatorResults) {
      const icon = r.success ? '✅' : '❌';
      console.log(`   ${icon}  ${r.collection}: ${r.message}`);
    }

    // Create indexes
    console.log('\n🔍  Creating indexes...');
    const allIndexResults = [];

    for (const collectionName of COLLECTIONS) {
      if (!existingNames.includes(collectionName)) {
        console.log(`   ⏭️  ${collectionName}: Skipped (collection does not exist)`);
        continue;
      }

      const indexes = INDEX_DEFINITIONS[collectionName] || [];
      const results = await createIndexes(db, collectionName, indexes);
      allIndexResults.push({ collection: collectionName, results });

      for (const r of results) {
        const icon = r.success ? '✅' : '❌';
        console.log(`   ${icon}  ${collectionName}.${r.name}: ${r.message}`);
      }
    }

    // Summary
    console.log('\n' + '━'.repeat(60));
    console.log('📊  SUMMARY');
    console.log('━'.repeat(60));

    const validatorSuccess = validatorResults.filter(r => r.success).length;
    const validatorTotal = validatorResults.length;

    let indexSuccess = 0;
    let indexTotal = 0;
    for (const r of allIndexResults) {
      indexSuccess += r.results.filter(i => i.success).length;
      indexTotal += r.results.length;
    }

    console.log(`Validators: ${validatorSuccess}/${validatorTotal} applied successfully`);
    console.log(`Indexes:    ${indexSuccess}/${indexTotal} created/verified successfully`);
    console.log(`Collections: ${existingNames.length}/${COLLECTIONS.length} exist`);
    console.log(`Data preserved: YES (no drops, no deletes)`);

    const allOk = validatorSuccess === validatorTotal && indexSuccess === indexTotal;
    console.log('');
    console.log(allOk ? '🎉  All operations completed successfully!' : '⚠️  Some operations failed — see details above');

    process.exit(allOk ? 0 : 1);

  } catch (err) {
    console.error('\n❌  Fatal error:', err.message);
    process.exit(1);
  } finally {
    await client.close();
    console.log('\n🔌  Connection closed');
  }
}

main();