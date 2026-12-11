const GITHUB_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const OAUTH_CODE_PATTERN = /^[A-Za-z0-9_-]{8,256}$/;

interface ExchangeTokenResponseDto {
  access_token?: string;
  token_type?: string;
  scope?: string;
  error?: string;
  error_description?: string;
}

function resolveFetch(fetchImpl?: typeof fetch): typeof fetch {
  return fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length === 0 || b.length === 0) {
    return false;
  }
  let mismatch = a.length ^ b.length;
  const maxLen = Math.max(a.length, b.length);
  for (let i = 0; i < maxLen; i += 1) {
    const codeA = i < a.length ? a.charCodeAt(i) : 0;
    const codeB = i < b.length ? b.charCodeAt(i) : 0;
    mismatch |= codeA ^ codeB;
  }
  return mismatch === 0;
}

/**
 * Generates a 32-byte cryptographically random hex nonce for OAuth CSRF state protection.
 */
export function generateOAuthState(): string {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Validates and normalizes the OAuth code-exchange worker URL.
 * Only `https://` URLs (or `http://localhost` / `http://127.0.0.1` for local wrangler dev) are accepted.
 * Appends `/exchange` when the URL has no custom path.
 */
export function normalizeExchangeEndpoint(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('OAuth exchange worker URL is required.');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('OAuth exchange worker URL is not a valid URL.');
  }

  const isLocalHttp =
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');

  if (parsed.protocol !== 'https:' && !isLocalHttp) {
    throw new Error(
      'OAuth exchange worker URL must use https:// (or http://localhost / http://127.0.0.1 for local development).'
    );
  }

  if (parsed.username || parsed.password) {
    throw new Error('OAuth exchange worker URL must not include embedded credentials.');
  }

  const strippedPath = parsed.pathname.replace(/\/+$/, '');
  parsed.pathname = strippedPath.length === 0 ? '/exchange' : strippedPath;
  parsed.hash = '';

  return parsed.toString();
}

export function buildGithubAuthorizeUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  scope?: string;
}): string {
  const clientId = params.clientId.trim();
  const redirectUri = params.redirectUri.trim();
  const state = params.state.trim();
  const scope = (params.scope ?? 'repo').trim() || 'repo';

  if (!clientId) {
    throw new Error('GitHub OAuth Client ID is required.');
  }
  if (!redirectUri) {
    throw new Error('OAuth redirect URI is required.');
  }
  if (!state) {
    throw new Error('OAuth state nonce is required.');
  }

  const url = new URL(GITHUB_AUTHORIZE_URL);
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('scope', scope);
  url.searchParams.set('state', state);
  return url.toString();
}

export function parseOAuthCallbackUrl(
  callbackUrl: string,
  expectedState: string
): { code: string } {
  const cleanExpectedState = expectedState.trim();
  if (!cleanExpectedState) {
    throw new Error('Expected OAuth state nonce is required.');
  }

  let parsed: URL;
  try {
    parsed = new URL(callbackUrl);
  } catch {
    throw new Error('Invalid OAuth callback URL returned by Chrome identity flow.');
  }

  const error = parsed.searchParams.get('error');
  const errorDescription = parsed.searchParams.get('error_description');
  if (error) {
    if (error === 'access_denied') {
      throw new Error(errorDescription || 'GitHub authorization was cancelled by the user.');
    }
    throw new Error(errorDescription || `GitHub OAuth failed: ${error}`);
  }

  const returnedState = parsed.searchParams.get('state') ?? '';
  if (!returnedState || !constantTimeEqual(returnedState, cleanExpectedState)) {
    throw new Error(
      'OAuth state verification failed (possible CSRF). Please start sign-in again.'
    );
  }

  const code = (parsed.searchParams.get('code') ?? '').trim();
  if (!OAUTH_CODE_PATTERN.test(code)) {
    throw new Error('GitHub OAuth callback did not include a valid authorization code.');
  }

  return { code };
}

export async function exchangeOAuthCode(params: {
  exchangeUrl: string;
  code: string;
  redirectUri: string;
  fetchImpl?: typeof fetch;
}): Promise<{ accessToken: string; scope?: string }> {
  const endpoint = normalizeExchangeEndpoint(params.exchangeUrl);
  const code = params.code.trim();
  const redirectUri = params.redirectUri.trim();

  if (!OAUTH_CODE_PATTERN.test(code)) {
    throw new Error('Invalid OAuth authorization code.');
  }
  if (!redirectUri) {
    throw new Error('OAuth redirect URI is required for code exchange.');
  }

  const response = await resolveFetch(params.fetchImpl)(endpoint, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      code,
      redirect_uri: redirectUri,
    }),
  });

  let data: ExchangeTokenResponseDto = {};
  try {
    data = (await response.json()) as ExchangeTokenResponseDto;
  } catch {
    // Non-JSON response body handled below.
  }

  if (!response.ok || data.error) {
    const message =
      data.error_description ||
      data.error ||
      response.statusText ||
      `OAuth code exchange failed (${response.status})`;
    throw new Error(message);
  }

  const accessToken = typeof data.access_token === 'string' ? data.access_token.trim() : '';
  if (!accessToken) {
    throw new Error('OAuth exchange worker did not return an access token.');
  }

  const scope = typeof data.scope === 'string' ? data.scope.trim() : '';
  return {
    accessToken,
    ...(scope ? { scope } : {}),
  };
}

function invokeLaunchWebAuthFlow(authUrl: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    let settled = false;
    const finish = (err: Error | null, redirectedUrl?: string): void => {
      if (settled) {
        return;
      }
      settled = true;
      if (err) {
        reject(err);
        return;
      }
      if (typeof redirectedUrl === 'string' && redirectedUrl.trim().length > 0) {
        resolve(redirectedUrl);
        return;
      }
      reject(new Error('GitHub sign-in was cancelled or did not return a callback URL.'));
    };

    try {
      const launch = chrome.identity.launchWebAuthFlow as unknown as (
        details: { url: string; interactive?: boolean },
        callback?: (responseUrl?: string) => void
      ) => Promise<string | undefined> | void;

      const maybePromise = launch({ url: authUrl, interactive: true }, (responseUrl?: string) => {
        const runtimeError = chrome.runtime?.lastError;
        if (runtimeError?.message) {
          finish(new Error(runtimeError.message));
          return;
        }
        finish(null, responseUrl);
      });

      if (maybePromise && typeof (maybePromise as Promise<unknown>).then === 'function') {
        (maybePromise as Promise<string | undefined>).then(
          (responseUrl) => finish(null, responseUrl),
          (err: unknown) => finish(err instanceof Error ? err : new Error(String(err)))
        );
      }
    } catch (err: unknown) {
      finish(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

export async function runChromeWebOAuthFlow(params: {
  clientId: string;
  exchangeUrl: string;
  fetchImpl?: typeof fetch;
}): Promise<{ accessToken: string; scope?: string }> {
  if (
    typeof chrome === 'undefined' ||
    typeof chrome.identity?.launchWebAuthFlow !== 'function' ||
    typeof chrome.identity?.getRedirectURL !== 'function'
  ) {
    throw new Error(
      'chrome.identity.launchWebAuthFlow is unavailable. Reload Calque with the "identity" permission enabled.'
    );
  }

  // Validate endpoint & clientId before opening an interactive browser auth popup.
  const normalizedExchangeUrl = normalizeExchangeEndpoint(params.exchangeUrl);
  const clientId = params.clientId.trim();
  if (!clientId) {
    throw new Error('GitHub OAuth Client ID is required.');
  }

  const redirectUri = chrome.identity.getRedirectURL('github');
  const state = generateOAuthState();
  const authUrl = buildGithubAuthorizeUrl({
    clientId,
    redirectUri,
    state,
  });

  const redirectedUrl = await invokeLaunchWebAuthFlow(authUrl);
  const { code } = parseOAuthCallbackUrl(redirectedUrl, state);

  return exchangeOAuthCode({
    exchangeUrl: normalizedExchangeUrl,
    code,
    redirectUri,
    ...(params.fetchImpl ? { fetchImpl: params.fetchImpl } : {}),
  });
}
