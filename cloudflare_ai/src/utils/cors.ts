// CORS support. The Worker is called primarily by n8n, which does not need CORS,
// so it is DISABLED unless CORS_ORIGINS is explicitly configured. Wildcard is only
// honored when the operator literally configures "*" in CORS_ORIGINS.

export function corsHeaders(request: Request, origins: string[]): Record<string, string> {
  const origin = request.headers.get('Origin');
  if (!origin || origins.length === 0) return {};

  if (origins.includes('*')) {
    return {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-API-Key',
    };
  }

  if (origins.includes(origin)) {
    return {
      'Access-Control-Allow-Origin': origin,
      'Vary': 'Origin',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-API-Key',
    };
  }

  return {};
}

/** Build an OPTIONS preflight response. Returns null when the origin is not allowed. */
export function preflightResponse(request: Request, origins: string[]): Response | null {
  const headers = corsHeaders(request, origins);
  if (!headers['Access-Control-Allow-Origin']) return null;
  return new Response(null, {
    status: 204,
    headers: { ...headers, 'Access-Control-Max-Age': '86400' },
  });
}
