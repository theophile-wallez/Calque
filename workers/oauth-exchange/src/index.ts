const GITHUB_ACCESS_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const OAUTH_CODE_PATTERN = /^[A-Za-z0-9_-]{8,256}$/;

export interface Env {
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
  ALLOWED_REDIRECT_URI: string;
  ALLOWED_EXTENSION_ID: string;
}

interface ExchangeRequestPayload {
  code?: unknown;
  redirect_uri?: unknown;
}

interface GithubTokenResponse {
  access_token?: string;
  token_type?: string;
  scope?: string;
  error?: string;
  error_description?: string;
}

function buildSecurityHeaders(corsOrigin: string | null): Headers {
  const headers = new Headers({
    'Cache-Control': 'no-store',
    Pragma: 'no-cache',
    Vary: 'Origin',
  });
  if (corsOrigin) {
    headers.set('Access-Control-Allow-Origin', corsOrigin);
  }
  return headers;
}

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  corsOrigin: string | null,
  extraHeaders?: Record<string, string>
): Response {
  const headers = buildSecurityHeaders(corsOrigin);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  if (extraHeaders) {
    for (const [key, value] of Object.entries(extraHeaders)) {
      headers.set(key, value);
    }
  }
  return new Response(JSON.stringify(body), { status, headers });
}

export async function handleOAuthExchangeRequest(
  request: Request,
  env: Env,
  fetchImpl?: typeof fetch
): Promise<Response> {
  const allowedExtensionId =
    typeof env.ALLOWED_EXTENSION_ID === 'string' ? env.ALLOWED_EXTENSION_ID.trim() : '';
  const allowedOrigin = allowedExtensionId ? `chrome-extension://${allowedExtensionId}` : '';

  const requestOrigin = request.headers.get('Origin');
  let corsOrigin: string | null = null;
  if (requestOrigin !== null) {
    if (!allowedOrigin || requestOrigin !== allowedOrigin) {
      return jsonResponse(
        {
          error: 'forbidden_origin',
          error_description: 'Request origin is not permitted.',
        },
        403,
        null
      );
    }
    corsOrigin = allowedOrigin;
  }

  if (request.method === 'OPTIONS') {
    const headers = buildSecurityHeaders(corsOrigin);
    headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    headers.set('Access-Control-Allow-Headers', 'Content-Type, Accept');
    headers.set('Access-Control-Max-Age', '86400');
    return new Response(null, { status: 204, headers });
  }

  const pathname = new URL(request.url).pathname;

  if (pathname === '/health') {
    if (request.method !== 'GET') {
      return jsonResponse(
        { error: 'method_not_allowed', error_description: 'Use GET /health.' },
        405,
        corsOrigin,
        { Allow: 'GET, OPTIONS' }
      );
    }
    return jsonResponse({ ok: true, service: 'calque-oauth-exchange' }, 200, corsOrigin);
  }

  if (pathname === '/exchange' || pathname === '/') {
    if (request.method !== 'POST') {
      return jsonResponse(
        { error: 'method_not_allowed', error_description: 'Use POST /exchange.' },
        405,
        corsOrigin,
        { Allow: 'POST, OPTIONS' }
      );
    }

    const clientId = typeof env.GITHUB_CLIENT_ID === 'string' ? env.GITHUB_CLIENT_ID.trim() : '';
    const clientSecret =
      typeof env.GITHUB_CLIENT_SECRET === 'string' ? env.GITHUB_CLIENT_SECRET.trim() : '';
    const allowedRedirectUri =
      typeof env.ALLOWED_REDIRECT_URI === 'string' ? env.ALLOWED_REDIRECT_URI.trim() : '';

    if (!clientId || !clientSecret || !allowedRedirectUri) {
      return jsonResponse(
        {
          error: 'server_misconfigured',
          error_description: 'OAuth exchange worker is missing required configuration.',
        },
        500,
        corsOrigin
      );
    }

    let payload: ExchangeRequestPayload;
    try {
      const parsed: unknown = await request.json();
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return jsonResponse(
          { error: 'invalid_request', error_description: 'JSON object body is required.' },
          400,
          corsOrigin
        );
      }
      payload = parsed as ExchangeRequestPayload;
    } catch {
      return jsonResponse(
        { error: 'invalid_request', error_description: 'Request body must be valid JSON.' },
        400,
        corsOrigin
      );
    }

    const code = typeof payload.code === 'string' ? payload.code : '';
    const redirectUri = typeof payload.redirect_uri === 'string' ? payload.redirect_uri : '';

    if (!OAUTH_CODE_PATTERN.test(code)) {
      return jsonResponse(
        { error: 'invalid_code', error_description: 'Authorization code is missing or invalid.' },
        400,
        corsOrigin
      );
    }

    if (redirectUri !== allowedRedirectUri) {
      return jsonResponse(
        { error: 'invalid_redirect_uri', error_description: 'Redirect URI is not allowed.' },
        400,
        corsOrigin
      );
    }

    const fetchFn = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    let githubResponse: Response;
    try {
      githubResponse = await fetchFn(GITHUB_ACCESS_TOKEN_URL, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'User-Agent': 'calque-oauth-exchange',
        },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
          code,
          redirect_uri: redirectUri,
        }),
      });
    } catch {
      return jsonResponse(
        {
          error: 'upstream_unreachable',
          error_description: 'Could not reach GitHub OAuth token endpoint.',
        },
        502,
        corsOrigin
      );
    }

    let tokenData: GithubTokenResponse = {};
    try {
      tokenData = (await githubResponse.json()) as GithubTokenResponse;
    } catch {
      // Non-JSON response handled below.
    }

    if (!githubResponse.ok) {
      return jsonResponse(
        {
          error: tokenData.error || 'upstream_error',
          error_description: tokenData.error_description || 'GitHub OAuth token exchange failed.',
        },
        502,
        corsOrigin
      );
    }

    if (
      tokenData.error ||
      typeof tokenData.access_token !== 'string' ||
      tokenData.access_token.trim().length === 0
    ) {
      return jsonResponse(
        {
          error: tokenData.error || 'exchange_failed',
          error_description:
            tokenData.error_description || 'GitHub did not return an access token.',
        },
        400,
        corsOrigin
      );
    }

    return jsonResponse(
      {
        access_token: tokenData.access_token,
        token_type: typeof tokenData.token_type === 'string' ? tokenData.token_type : 'bearer',
        scope: typeof tokenData.scope === 'string' ? tokenData.scope : '',
      },
      200,
      corsOrigin
    );
  }

  return jsonResponse(
    { error: 'not_found', error_description: 'Route not found.' },
    404,
    corsOrigin
  );
}

export default {
  fetch: (request: Request, env: Env): Promise<Response> =>
    handleOAuthExchangeRequest(request, env),
};
