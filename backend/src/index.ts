import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { MongoStore } from './db/mongo.js';

async function main() {
  const config = loadConfig();
  if (!config.mongodbUri) {
    console.error('[backend] Missing MONGODB_URI environment variable. Copy backend/.env.example to backend/.env and configure your MongoDB cluster URI.');
    process.exit(1);
  }

  const store = await MongoStore.connect(config.mongodbUri, config.mongodbDb);
  const app = createApp(config, store);

  const server = app.listen(config.port, () => {
    console.log(
      `[backend] Listening on http://localhost:${config.port} (orchestrator=${config.orchestratorMode}, aiMock=${config.aiMockMode})`,
    );
  });

  const shutdown = async () => {
    server.close();
    await store.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('tlsv1 alert') || msg.includes('Server selection timed out')) {
    console.error(
      '[backend] MongoDB connection failed:',
      msg,
      '\nHint: Check MongoDB Atlas -> Network Access IP Allowlist (ensure your current IP or 0.0.0.0/0 is allowed) and confirm the cluster is not paused.',
    );
  } else {
    console.error('[backend] Failed to start:', err);
  }
  process.exit(1);
});
