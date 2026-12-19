export interface SemanticMatchResult {
  keyword: string;
  matched: boolean;
  matchType: 'exact' | 'synonym' | 'semantic' | 'missing';
  matchedVia: string | null;
  similarity: number; // 0..1
}

/**
 * Curated engineering & business synonym clusters used for zero-latency
 * semantic keyword matching alongside character n-gram cosine similarity.
 *
 * Keeps scoring deterministic and works offline without consuming LLM neuron quota.
 */
const SYNONYM_CLUSTERS: string[][] = [
  ['javascript', 'js', 'ecmascript', 'es6', 'vanilla js'],
  ['typescript', 'ts', 'typed javascript'],
  ['python', 'py', 'python3'],
  ['react', 'react.js', 'reactjs', 'react native'],
  ['next.js', 'nextjs', 'next js'],
  ['vue', 'vue.js', 'vuejs'],
  ['angular', 'angularjs', 'angular.js'],
  ['node.js', 'nodejs', 'node', 'server-side javascript'],
  ['express', 'express.js', 'expressjs'],
  ['fastapi', 'fast api', 'asgi'],
  ['django', 'django rest framework', 'drf'],
  ['flask', 'python flask'],
  ['rest api', 'rest apis', 'restful', 'restful api', 'restful apis', 'web services', 'http api'],
  ['graphql', 'apollo', 'gql'],
  ['microservices', 'microservice', 'service-oriented architecture', 'soa', 'distributed services'],
  ['distributed systems', 'distributed computing', 'high availability', 'fault tolerance', 'scalable systems'],
  ['postgresql', 'postgres', 'psql', 'relational database', 'rdbms'],
  ['mysql', 'mariadb', 'relational database', 'rdbms'],
  ['mongodb', 'mongo', 'nosql', 'document database'],
  ['redis', 'in-memory cache', 'caching', 'key-value store'],
  ['sql', 'structured query language', 'database queries', 'query optimization'],
  ['docker', 'containerization', 'containers', 'containerized', 'dockerfile'],
  ['kubernetes', 'k8s', 'container orchestration', 'helm'],
  ['ci/cd', 'cicd', 'continuous integration', 'continuous deployment', 'continuous delivery', 'github actions', 'gitlab ci', 'jenkins'],
  ['aws', 'amazon web services', 'ec2', 's3', 'lambda', 'ecs', 'eks', 'cloudfront'],
  ['gcp', 'google cloud', 'google cloud platform', 'cloud run', 'bigquery', 'gke'],
  ['azure', 'microsoft azure', 'azure cloud'],
  ['cloud', 'cloud computing', 'cloud infrastructure', 'cloud-native', 'cloud native'],
  ['terraform', 'infrastructure as code', 'iac', 'cloudformation'],
  ['git', 'github', 'gitlab', 'bitbucket', 'version control'],
  ['linux', 'unix', 'bash', 'shell scripting'],
  ['machine learning', 'ml', 'predictive modeling', 'supervised learning', 'unsupervised learning', 'scikit-learn', 'sklearn'],
  ['deep learning', 'neural networks', 'pytorch', 'tensorflow', 'keras'],
  ['nlp', 'natural language processing', 'text mining', 'llm', 'large language models', 'transformers'],
  ['data engineering', 'etl', 'data pipelines', 'airflow', 'spark', 'kafka'],
  ['kafka', 'message queue', 'event-driven', 'rabbitmq', 'pub/sub', 'sqs'],
  ['observability', 'monitoring', 'logging', 'tracing', 'prometheus', 'grafana', 'opentelemetry', 'datadog'],
  ['testing', 'unit testing', 'integration testing', 'automated testing', 'jest', 'vitest', 'pytest', 'cypress', 'playwright'],
  ['security', 'cybersecurity', 'owasp', 'authentication', 'authorization', 'oauth', 'oauth2', 'jwt', 'rbac'],
  ['agile', 'scrum', 'kanban', 'sprint planning'],
  ['html', 'html5', 'semantic html'],
  ['css', 'css3', 'tailwind', 'tailwind css', 'sass', 'scss', 'responsive design'],
  ['frontend', 'front-end', 'ui engineering', 'web ui', 'spa', 'single page application'],
  ['backend', 'back-end', 'server-side', 'api development'],
  ['full stack', 'full-stack', 'fullstack'],
  ['system design', 'software architecture', 'architecture design', 'technical design'],
  ['performance optimization', 'latency optimization', 'profiling', 'throughput', 'scalability'],
  ['leadership', 'mentorship', 'mentoring', 'team lead', 'led team', 'cross-functional'],
  ['communication', 'stakeholder management', 'technical writing', 'documentation', 'collaboration'],
  ['analytics', 'data analysis', 'business intelligence', 'tableau', 'power bi', 'dashboards'],
  ['java', 'spring', 'spring boot', 'jvm'],
  ['c++', 'cpp', 'stl'],
  ['c#', 'dotnet', '.net', 'asp.net'],
  ['go', 'golang'],
  ['rust', 'rustlang'],
  ['payments', 'fintech', 'billing', 'checkout', 'stripe', 'razorpay', 'webhooks', 'idempotency'],
  ['ocr', 'optical character recognition', 'document parsing', 'pdf extraction'],
  ['headless browser', 'playwright', 'puppeteer', 'selenium', 'chromium'],
  ['serverless', 'cloudflare workers', 'edge functions', 'aws lambda'],
  ['api design', 'openapi', 'swagger', 'schema validation', 'zod', 'pydantic'],
];

const synonymLookup = new Map<string, string[]>();
for (const cluster of SYNONYM_CLUSTERS) {
  const normalized = cluster.map((s) => normalizeText(s));
  for (const term of normalized) {
    const existing = synonymLookup.get(term) || [];
    for (const peer of normalized) {
      if (peer !== term && !existing.includes(peer)) {
        existing.push(peer);
      }
    }
    synonymLookup.set(term, existing);
  }
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9+#./\-\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeWords(text: string): string[] {
  return normalizeText(text)
    .split(/[\s,/]+/)
    .map((w) => w.replace(/^[-.]+|[-.]+$/g, ''))
    .filter((w) => w.length >= 2);
}

function charNgrams(text: string, n = 3): Map<string, number> {
  const clean = ` ${normalizeText(text).replace(/\s+/g, ' ')} `;
  const map = new Map<string, number>();
  if (clean.length < n) {
    map.set(clean, 1);
    return map;
  }
  for (let i = 0; i <= clean.length - n; i++) {
    const g = clean.slice(i, i + n);
    map.set(g, (map.get(g) || 0) + 1);
  }
  return map;
}

function cosineSimilarity(a: Map<string, number>, b: Map<string, number>): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const [k, v] of a.entries()) {
    normA += v * v;
    const bv = b.get(k);
    if (bv) dot += v * bv;
  }
  for (const v of b.values()) normB += v * v;
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsWholeTerm(haystack: string, needle: string): boolean {
  if (!needle) return false;
  // For short tokens like "js", "go", "ml", "ts", require word boundaries
  if (needle.length <= 3 && /^[a-z0-9]+$/i.test(needle)) {
    const re = new RegExp(`(?:^|[^a-z0-9+#])${escapeRegExp(needle)}(?:$|[^a-z0-9+#])`, 'i');
    return re.test(haystack);
  }
  return haystack.includes(needle);
}

/**
 * Matches a JD keyword against the resume text & candidate phrase list using:
 * 1. Exact / normalized match (similarity 1.0)
 * 2. Tech/engineering synonym cluster match (similarity 0.90)
 * 3. Character 3-gram cosine similarity against resume tokens/phrases (threshold >= 0.72)
 */
export function matchKeywordSemantically(
  keyword: string,
  normalizedResumeText: string,
  resumePhrases: Array<{ raw: string; norm: string; grams: Map<string, number> }>,
): SemanticMatchResult {
  const normKw = normalizeText(keyword);
  if (!normKw) {
    return { keyword, matched: false, matchType: 'missing', matchedVia: null, similarity: 0 };
  }

  // 1. Exact / normalized match
  if (containsWholeTerm(normalizedResumeText, normKw)) {
    return { keyword, matched: true, matchType: 'exact', matchedVia: null, similarity: 1.0 };
  }

  // 2. Synonym cluster match
  const peers = synonymLookup.get(normKw) || [];
  for (const peer of peers) {
    if (containsWholeTerm(normalizedResumeText, peer)) {
      return {
        keyword,
        matched: true,
        matchType: 'synonym',
        matchedVia: peer,
        similarity: 0.9,
      };
    }
  }

  // 3. Semantic character 3-gram cosine similarity for morphological & fuzzy matches
  //    (e.g. "containerization" ~ "containerized", "optimizing" ~ "optimization")
  if (normKw.length >= 4) {
    const kwGrams = charNgrams(normKw, 3);
    const kwWords = normKw.split(' ');
    let bestSim = 0;
    let bestPhrase: string | null = null;

    for (const phrase of resumePhrases) {
      // Only compare phrases with compatible length to avoid spurious matches
      if (Math.abs(phrase.norm.length - normKw.length) > Math.max(8, normKw.length)) continue;
      if (kwWords.length === 1 && phrase.norm.includes(' ')) continue;

      const sim = cosineSimilarity(kwGrams, phrase.grams);
      if (sim > bestSim) {
        bestSim = sim;
        bestPhrase = phrase.raw;
      }
    }

    if (bestSim >= 0.72 && bestPhrase) {
      return {
        keyword,
        matched: true,
        matchType: 'semantic',
        matchedVia: bestPhrase,
        similarity: Number(Math.min(0.89, bestSim).toFixed(2)),
      };
    }
  }

  return { keyword, matched: false, matchType: 'missing', matchedVia: null, similarity: 0 };
}

export function buildResumePhraseIndex(
  fullText: string,
  skills: string[],
): Array<{ raw: string; norm: string; grams: Map<string, number> }> {
  const seen = new Set<string>();
  const out: Array<{ raw: string; norm: string; grams: Map<string, number> }> = [];

  const push = (raw: string) => {
    const norm = normalizeText(raw);
    if (!norm || norm.length < 3 || norm.length > 48 || seen.has(norm)) return;
    seen.add(norm);
    out.push({ raw: raw.trim(), norm, grams: charNgrams(norm, 3) });
  };

  for (const s of skills) push(s);
  const words = tokenizeWords(fullText);
  for (let i = 0; i < words.length && out.length < 600; i++) {
    push(words[i]);
    if (i + 1 < words.length) {
      push(`${words[i]} ${words[i + 1]}`);
    }
  }

  return out;
}
