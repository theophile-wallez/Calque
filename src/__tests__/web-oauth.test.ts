import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleRuntimeMessage } from '../background/index';
import {
  buildGithubAuthorizeUrl,
  exchangeOAuthCode,
  generateOAuthState,
  normalizeExchangeEndpoint,
  parseOAuthCallbackUrl,
  runChromeWebOAuthFlow,
} from '../background/web-oauth';
import { getSettings, saveSettings } from '../shared/storage';
import {
  CALQUE_EXTENSION_ID,
  CALQUE_OAUTH_REDIRECT_URI,
  DEFAULT_GITHUB_OAUTH_CLIENT_ID,
} from '../shared/types';
import { type Env, handleOAuthExchangeRequest } from '../../workers/oauth-exchange/src/index';

const ALLOWED_ORIGIN = `chrome-extension://${CALQUE_EXTENSION_ID}`;

function deriveChromeExtensionIdFromBase64Key(base64Key: string): string {
  const derBytes = Buffer.from(base64Key, 'base64');
  const hexPrefix = createHash('sha256').update(derBytes).digest('hex').slice(0, 32);
  return Array.from(hexPrefix, (ch) =>
    String.fromCharCode('a'.charCodeAt(0) + Number.parseInt(ch, 16))
  ).join('');
}

function makeWorkerEnv(overrides: Partial<Env> = {}): Env {
  return {
    GITHUB_CLIENT_ID: DEFAULT_GITHUB_OAUTH_CLIENT_ID,
    GITHUB_CLIENT_SECRET: 'gh_secret_test_value_123456',
    ALLOWED_EXTENSION_ID: CALQUE_EXTENSION_ID,
    ALLOWED_REDIRECT_URI: CALQUE_OAUTH_REDIRECT_URI,
    ...overrides,
  };
}

/**
 * Builds a Request that preserves server-side incoming headers like `Origin`
 * (happy-dom's browser Request strips forbidden client headers such as `Origin`).
 */
function makeWorkerRequest(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string } = {}
): Request {
  const req = new Request(url, {
    method: init.method ?? 'GET',
    ...(init.body !== undefined ? { body: init.body } : {}),
  });
  const headers = new Headers(init.headers);
  Object.defineProperty(req, 'headers', {
    value: headers,
    configurable: true,
  });
  return req;
}

describe('1-click Chrome Web OAuth flow & Cloudflare Worker code-exchanger', () => {
  const originalChrome = (globalThis as { chrome?: unknown }).chrome;

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalChrome === undefined) {
      delete (globalThis as { chrome?: unknown }).chrome;
    } else {
      (globalThis as { chrome?: unknown }).chrome = originalChrome;
    }
  });

  describe('Manifest key & extension ID invariant', () => {
    it('deterministically derives CALQUE_EXTENSION_ID and CALQUE_OAUTH_REDIRECT_URI from public/manifest.json key', () => {
      const manifestPath = resolve(process.cwd(), 'public/manifest.json');
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
        key?: string;
        permissions?: string[];
      };

      expect(typeof manifest.key).toBe('string');
      expect(manifest.key?.length).toBeGreaterThan(100);
      expect(manifest.permissions).toContain('identity');

      const derivedId = deriveChromeExtensionIdFromBase64Key(manifest.key!);
      expect(derivedId).toBe(CALQUE_EXTENSION_ID);
      expect(`https://${derivedId}.chromiumapp.org/github`).toBe(CALQUE_OAUTH_REDIRECT_URI);
    });
  });

  describe('web-oauth helpers', () => {
    it('generates 64-char cryptographically random hex state nonces', () => {
      const first = generateOAuthState();
      const second = generateOAuthState();
      expect(first).toMatch(/^[0-9a-f]{64}$/);
      expect(second).toMatch(/^[0-9a-f]{64}$/);
      expect(first).not.toBe(second);
    });

    it('builds the GitHub OAuth authorize URL with required query params', () => {
      const authUrl = buildGithubAuthorizeUrl({
        clientId: DEFAULT_GITHUB_OAUTH_CLIENT_ID,
        redirectUri: CALQUE_OAUTH_REDIRECT_URI,
        state: 'state_nonce_123',
      });
      const parsed = new URL(authUrl);
      expect(parsed.origin + parsed.pathname).toBe('https://github.com/login/oauth/authorize');
      expect(parsed.searchParams.get('client_id')).toBe(DEFAULT_GITHUB_OAUTH_CLIENT_ID);
      expect(parsed.searchParams.get('redirect_uri')).toBe(CALQUE_OAUTH_REDIRECT_URI);
      expect(parsed.searchParams.get('scope')).toBe('repo');
      expect(parsed.searchParams.get('state')).toBe('state_nonce_123');
    });

    it('normalizes valid HTTPS and localhost exchange endpoints and rejects unsafe URLs', () => {
      expect(normalizeExchangeEndpoint('https://calque-oauth.workers.dev')).toBe(
        'https://calque-oauth.workers.dev/exchange'
      );
      expect(normalizeExchangeEndpoint('https://calque-oauth.workers.dev/')).toBe(
        'https://calque-oauth.workers.dev/exchange'
      );
      expect(normalizeExchangeEndpoint('https://calque-oauth.workers.dev/api/oauth/exchange/')).toBe(
        'https://calque-oauth.workers.dev/api/oauth/exchange'
      );
      expect(normalizeExchangeEndpoint('http://localhost:8787')).toBe(
        'http://localhost:8787/exchange'
      );
      expect(normalizeExchangeEndpoint('http://127.0.0.1:8787/exchange/')).toBe(
        'http://127.0.0.1:8787/exchange'
      );

      expect(() => normalizeExchangeEndpoint('javascript:alert(1)')).toThrow(/https:\/\//i);
      expect(() => normalizeExchangeEndpoint('http://evil.example.com/exchange')).toThrow(
        /https:\/\//i
      );
      expect(() => normalizeExchangeEndpoint('file:///etc/passwd')).toThrow(/https:\/\//i);
      const credUrl = new URL('https://calque-oauth.workers.dev');
      credUrl.username = 'alice';
      expect(() => normalizeExchangeEndpoint(credUrl.toString())).toThrow(/credentials/i);
      expect(() => normalizeExchangeEndpoint('not a url')).toThrow(/valid URL/i);
    });

    it('parses valid OAuth callback URLs and rejects CSRF state mismatch or access_denied', () => {
      const state = 'a'.repeat(64);
      const valid = parseOAuthCallbackUrl(
        `${CALQUE_OAUTH_REDIRECT_URI}?code=gh_code_1234567890&state=${state}`,
        state
      );
      expect(valid).toEqual({ code: 'gh_code_1234567890' });

      expect(() =>
        parseOAuthCallbackUrl(
          `${CALQUE_OAUTH_REDIRECT_URI}?code=gh_code_1234567890&state=${'b'.repeat(64)}`,
          state
        )
      ).toThrow(/state|csrf/i);

      expect(() =>
        parseOAuthCallbackUrl(`${CALQUE_OAUTH_REDIRECT_URI}?code=gh_code_1234567890`, state)
      ).toThrow(/state|csrf/i);

      expect(() =>
        parseOAuthCallbackUrl(
          `${CALQUE_OAUTH_REDIRECT_URI}?error=access_denied&state=${state}`,
          state
        )
      ).toThrow(/cancelled/i);

      expect(() =>
        parseOAuthCallbackUrl(
          `${CALQUE_OAUTH_REDIRECT_URI}?code=short&state=${state}`,
          state
        )
      ).toThrow(/authorization code/i);
    });

    it('exchanges an OAuth code for an access token and handles worker error responses', async () => {
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            access_token: 'gho_valid_token_abc',
            token_type: 'bearer',
            scope: 'repo',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

      const res = await exchangeOAuthCode({
        exchangeUrl: 'https://calque-oauth.workers.dev/',
        code: 'valid_code_123456',
        redirectUri: CALQUE_OAUTH_REDIRECT_URI,
        fetchImpl: fetchMock,
      });

      expect(res).toEqual({ accessToken: 'gho_valid_token_abc', scope: 'repo' });
      expect(fetchMock).toHaveBeenCalledWith(
        'https://calque-oauth.workers.dev/exchange',
        expect.objectContaining({
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            code: 'valid_code_123456',
            redirect_uri: CALQUE_OAUTH_REDIRECT_URI,
          }),
        })
      );

      const errorFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: 'bad_verification_code',
            error_description: 'The code passed is incorrect or expired.',
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        )
      );

      await expect(
        exchangeOAuthCode({
          exchangeUrl: 'https://calque-oauth.workers.dev',
          code: 'expired_code_123456',
          redirectUri: CALQUE_OAUTH_REDIRECT_URI,
          fetchImpl: errorFetch,
        })
      ).rejects.toThrow(/incorrect or expired/i);
    });

    it('runs runChromeWebOAuthFlow cleanly with callback-style launchWebAuthFlow', async () => {
      (globalThis as { chrome?: unknown }).chrome = {
        runtime: { lastError: undefined },
        identity: {
          getRedirectURL: (path?: string) =>
            `https://${CALQUE_EXTENSION_ID}.chromiumapp.org/${path ?? ''}`,
          launchWebAuthFlow: (
            details: { url: string; interactive?: boolean },
            callback?: (responseUrl?: string) => void
          ) => {
            const authUrl = new URL(details.url);
            const state = authUrl.searchParams.get('state')!;
            callback?.(`${CALQUE_OAUTH_REDIRECT_URI}?code=callback_code_987654&state=${state}`);
          },
        },
      };

      const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            access_token: 'gho_callback_token',
            scope: 'repo',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

      const result = await runChromeWebOAuthFlow({
        clientId: DEFAULT_GITHUB_OAUTH_CLIENT_ID,
        exchangeUrl: 'https://calque-oauth.workers.dev',
        fetchImpl: fetchMock,
      });

      expect(result).toEqual({ accessToken: 'gho_callback_token', scope: 'repo' });
    });
  });

  describe('Cloudflare Worker handleOAuthExchangeRequest', () => {
    it('returns health status on GET /health', async () => {
      const req = makeWorkerRequest('https://calque-oauth.workers.dev/health', { method: 'GET' });
      const res = await handleOAuthExchangeRequest(req, makeWorkerEnv());
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, service: 'calque-oauth-exchange' });
    });

    it('rejects foreign Origin with 403 and no CORS allow header', async () => {
      const fetchMock = vi.fn<typeof fetch>();
      const req = makeWorkerRequest('https://calque-oauth.workers.dev/exchange', {
        method: 'POST',
        headers: {
          Origin: 'https://evil.example.com',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          code: 'valid_code_123456',
          redirect_uri: CALQUE_OAUTH_REDIRECT_URI,
        }),
      });
      const res = await handleOAuthExchangeRequest(req, makeWorkerEnv(), fetchMock);
      expect(res.status).toBe(403);
      expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('handles OPTIONS preflight for the allowed extension origin and blocks foreign preflight', async () => {
      const req = makeWorkerRequest('https://calque-oauth.workers.dev/exchange', {
        method: 'OPTIONS',
        headers: { Origin: ALLOWED_ORIGIN },
      });
      const res = await handleOAuthExchangeRequest(req, makeWorkerEnv());
      expect(res.status).toBe(204);
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe(ALLOWED_ORIGIN);
      expect(res.headers.get('Access-Control-Allow-Methods')).toBe('POST, OPTIONS');
      expect(res.headers.get('Access-Control-Allow-Headers')).toBe('Content-Type, Accept');

      const foreignPreflight = await handleOAuthExchangeRequest(
        makeWorkerRequest('https://calque-oauth.workers.dev/exchange', {
          method: 'OPTIONS',
          headers: { Origin: 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
        }),
        makeWorkerEnv()
      );
      expect(foreignPreflight.status).toBe(403);
      expect(foreignPreflight.headers.get('Access-Control-Allow-Origin')).toBeNull();
    });

    it('rejects mismatched redirect_uri and invalid code with 400', async () => {
      const fetchMock = vi.fn<typeof fetch>();
      const badRedirectReq = makeWorkerRequest('https://calque-oauth.workers.dev/exchange', {
        method: 'POST',
        headers: {
          Origin: ALLOWED_ORIGIN,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          code: 'valid_code_123456',
          redirect_uri: 'https://evil.chromiumapp.org/github',
        }),
      });
      const badRedirectRes = await handleOAuthExchangeRequest(
        badRedirectReq,
        makeWorkerEnv(),
        fetchMock
      );
      expect(badRedirectRes.status).toBe(400);
      expect((await badRedirectRes.json()).error).toBe('invalid_redirect_uri');

      const badCodeReq = makeWorkerRequest('https://calque-oauth.workers.dev/exchange', {
        method: 'POST',
        headers: {
          Origin: ALLOWED_ORIGIN,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          code: 'bad!',
          redirect_uri: CALQUE_OAUTH_REDIRECT_URI,
        }),
      });
      const badCodeRes = await handleOAuthExchangeRequest(badCodeReq, makeWorkerEnv(), fetchMock);
      expect(badCodeRes.status).toBe(400);
      expect((await badCodeRes.json()).error).toBe('invalid_code');
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('exchanges valid code on allowed origin and sets Cache-Control: no-store', async () => {
      const env = makeWorkerEnv();
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            access_token: 'gho_exchanged_secret_token',
            token_type: 'bearer',
            scope: 'repo',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

      const req = makeWorkerRequest('https://calque-oauth.workers.dev/exchange', {
        method: 'POST',
        headers: {
          Origin: ALLOWED_ORIGIN,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          code: 'valid_github_code_abcdef',
          redirect_uri: CALQUE_OAUTH_REDIRECT_URI,
        }),
      });

      const res = await handleOAuthExchangeRequest(req, env, fetchMock);
      expect(res.status).toBe(200);
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe(ALLOWED_ORIGIN);
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      expect(res.headers.get('Pragma')).toBe('no-cache');
      expect(await res.json()).toEqual({
        access_token: 'gho_exchanged_secret_token',
        token_type: 'bearer',
        scope: 'repo',
      });

      expect(fetchMock).toHaveBeenCalledWith(
        'https://github.com/login/oauth/access_token',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            client_id: env.GITHUB_CLIENT_ID,
            client_secret: env.GITHUB_CLIENT_SECRET,
            code: 'valid_github_code_abcdef',
            redirect_uri: CALQUE_OAUTH_REDIRECT_URI,
          }),
        })
      );
    });

    it('returns 404 for unknown routes and 405 for disallowed methods', async () => {
      const notFound = await handleOAuthExchangeRequest(
        makeWorkerRequest('https://calque-oauth.workers.dev/unknown', { method: 'GET' }),
        makeWorkerEnv()
      );
      expect(notFound.status).toBe(404);

      const wrongMethod = await handleOAuthExchangeRequest(
        makeWorkerRequest('https://calque-oauth.workers.dev/exchange', { method: 'GET' }),
        makeWorkerEnv()
      );
      expect(wrongMethod.status).toBe(405);
    });
  });

  describe('Storage & background START_WEB_OAUTH_FLOW handler', () => {
    it('persists and trims githubOAuthExchangeUrl in settings storage', async () => {
      await saveSettings({
        githubOAuthExchangeUrl: '  https://calque-oauth.workers.dev  ',
      });
      const loaded = await getSettings();
      expect(loaded.githubOAuthExchangeUrl).toBe('https://calque-oauth.workers.dev');
    });

    it('blocks START_WEB_OAUTH_FLOW from untrusted content-script senders', async () => {
      (globalThis as { chrome?: unknown }).chrome = {
        runtime: {
          getURL: (path: string) => `${ALLOWED_ORIGIN}/${path}`,
        },
      };

      const contentScriptSender = {
        tab: { id: 12, url: 'https://pr-42.preview.example.com/' },
        url: 'https://pr-42.preview.example.com/',
      } as chrome.runtime.MessageSender;

      const res = await handleRuntimeMessage(
        {
          type: 'START_WEB_OAUTH_FLOW',
          exchangeUrl: 'https://calque-oauth.workers.dev',
        },
        contentScriptSender
      );

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error).toMatch(/extension pages/i);
      }
    });

    it('returns a clear error when exchangeUrl is not configured', async () => {
      await saveSettings({ githubOAuthExchangeUrl: '' });
      (globalThis as { chrome?: unknown }).chrome = {
        runtime: {
          getURL: (path: string) => `${ALLOWED_ORIGIN}/${path}`,
        },
      };

      const extensionSender = {
        url: `${ALLOWED_ORIGIN}/options.html`,
      } as chrome.runtime.MessageSender;

      const res = await handleRuntimeMessage({ type: 'START_WEB_OAUTH_FLOW' }, extensionSender);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error).toMatch(/not configured/i);
      }
    });

    it('completes START_WEB_OAUTH_FLOW for trusted extension-page senders and persists token + user', async () => {
      (globalThis as { chrome?: unknown }).chrome = {
        runtime: {
          getURL: (path: string) => `${ALLOWED_ORIGIN}/${path}`,
          lastError: undefined,
        },
        identity: {
          getRedirectURL: (path?: string) =>
            `https://${CALQUE_EXTENSION_ID}.chromiumapp.org/${path ?? ''}`,
          launchWebAuthFlow: vi.fn(async (details: { url: string; interactive?: boolean }) => {
            const authUrl = new URL(details.url);
            const state = authUrl.searchParams.get('state')!;
            return `${CALQUE_OAUTH_REDIRECT_URI}?code=ext_flow_code_123456&state=${state}`;
          }),
        },
      };

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = String(input);
        if (url === 'https://calque-oauth.workers.dev/exchange') {
          return new Response(
            JSON.stringify({
              access_token: 'gho_runtime_oauth_token',
              token_type: 'bearer',
              scope: 'repo',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url === 'https://api.github.com/user') {
          return new Response(
            JSON.stringify({
              login: 'octocat',
              name: 'The Octocat',
              avatar_url: 'https://avatars.githubusercontent.com/u/583231?v=4',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response('Not found', { status: 404 });
      });

      const extensionSender = {
        url: `${ALLOWED_ORIGIN}/popup.html`,
      } as chrome.runtime.MessageSender;

      const res = await handleRuntimeMessage(
        {
          type: 'START_WEB_OAUTH_FLOW',
          exchangeUrl: 'https://calque-oauth.workers.dev',
        },
        extensionSender
      );

      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.user).toEqual({
          login: 'octocat',
          name: 'The Octocat',
          avatarUrl: 'https://avatars.githubusercontent.com/u/583231?v=4',
        });
        const saved = res.settings as {
          githubToken: string;
          githubOAuthClientId: string;
          githubOAuthExchangeUrl: string;
        };
        expect(saved.githubToken).toBe('gho_runtime_oauth_token');
        expect(saved.githubOAuthClientId).toBe(DEFAULT_GITHUB_OAUTH_CLIENT_ID);
        expect(saved.githubOAuthExchangeUrl).toBe('https://calque-oauth.workers.dev');
      }
    });
  });
});
