import 'dotenv/config';

export interface Config {
  port: number;
  nodeEnv: string;
  publicBaseUrl: string;
  corsOrigins: string[];
  mongodbUri: string;
  mongodbDb: string;
  jwtAccessSecret: string;
  jwtRefreshSecret: string;
  googleClientId: string;
  enableDemoAuth: boolean;
  orchestratorMode: 'n8n' | 'direct';
  n8nWebhookUrl: string;
  n8nWebhookSecret: string;
  parserUrl: string;
  parserApiKey: string;
  cloudflareAiUrl: string;
  cloudflareAiApiKey: string;
  rendererUrl: string;
  rendererApiKey: string;
  aiMockMode: boolean;
  r2Endpoint: string;
  r2Bucket: string;
  r2AccessKeyId: string;
  r2SecretAccessKey: string;
  r2PublicBaseUrl: string;
  tavilyApiKey: string;
}

export function loadConfig(): Config {
  const mode = (process.env.ORCHESTRATOR_MODE || 'direct').toLowerCase();
  const nodeEnv = process.env.NODE_ENV || 'development';
  const jwtAccessSecret =
    process.env.JWT_ACCESS_SECRET || 'dev-access-secret-do-not-use-in-prod-32chars';
  const jwtRefreshSecret =
    process.env.JWT_REFRESH_SECRET || 'dev-refresh-secret-do-not-use-in-prod-32chars';

  if (
    nodeEnv === 'production' &&
    (jwtAccessSecret.includes('dev-access-secret') || jwtRefreshSecret.includes('dev-refresh-secret'))
  ) {
    throw new Error(
      'SECURITY ERROR: JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be set to strong random values in production.',
    );
  }

  return {
    port: Number(process.env.PORT || 8080),
    nodeEnv,
    publicBaseUrl: (process.env.PUBLIC_BASE_URL || 'http://localhost:8080').replace(/\/$/, ''),
    corsOrigins: (process.env.CORS_ORIGINS || 'http://localhost:5173,http://localhost:3000')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    mongodbUri: process.env.MONGODB_URI || '',
    mongodbDb: process.env.MONGODB_DB || 'score_your_resume',
    jwtAccessSecret,
    jwtRefreshSecret,
    googleClientId: process.env.GOOGLE_CLIENT_ID || '',
    enableDemoAuth: (process.env.ENABLE_DEMO_AUTH || 'true').toLowerCase() === 'true',
    orchestratorMode: mode === 'n8n' ? 'n8n' : 'direct',
    n8nWebhookUrl: process.env.N8N_WEBHOOK_URL || 'http://localhost:5678/webhook/ats-resume-generate',
    n8nWebhookSecret: process.env.N8N_WEBHOOK_SECRET || '',
    parserUrl: (process.env.PARSER_URL || 'http://localhost:8000').replace(/\/$/, ''),
    parserApiKey: process.env.PARSER_API_KEY || '',
    cloudflareAiUrl: (process.env.CLOUDFLARE_AI_URL || 'http://localhost:8787').replace(/\/$/, ''),
    cloudflareAiApiKey: process.env.CLOUDFLARE_AI_API_KEY || '',
    rendererUrl: (process.env.RENDERER_URL || 'http://localhost:8001').replace(/\/$/, ''),
    rendererApiKey: process.env.RENDERER_API_KEY || '',
    aiMockMode: (process.env.AI_MOCK_MODE || 'false').toLowerCase() === 'true',
    r2Endpoint: (process.env.R2_ENDPOINT || '').replace(/\/$/, ''),
    r2Bucket: process.env.R2_BUCKET || '',
    r2AccessKeyId: process.env.R2_ACCESS_KEY_ID || '',
    r2SecretAccessKey: process.env.R2_SECRET_ACCESS_KEY || '',
    r2PublicBaseUrl: (process.env.R2_PUBLIC_BASE_URL || '').replace(/\/$/, ''),
    tavilyApiKey: process.env.TAVILY_API_KEY || '',
  };
}
