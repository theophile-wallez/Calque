import { afterEach, describe, expect, it, vi } from 'vitest';
import { GithubClient } from '../background/github-client';
import { handleRuntimeMessage } from '../background/index';
import { SyncEngine } from '../background/sync-engine';
import {
  getPageTimeScale,
  installMainWorldBridge,
  setPageTimeScale,
} from '../content/main-world';
import { compressJson, decompressJson } from '../shared/compression';
import {
  foldPinComments,
  parsePinComment,
  serializePinComment,
  serializeReplyFallbackComment,
  serializeStatusFallbackComment,
} from '../shared/protocol';
import { getDemoPins, getManagedSettings, getSettings, saveDemoPins, saveSettings } from '../shared/storage';
import { DEFAULT_URL_RULES, type PinThread, type PrRef } from '../shared/types';
import { matchUrlToPr, parsePrInput } from '../shared/url-matcher';

const PR: PrRef = { owner: 'acme', repo: 'web-app', prNumber: 42 };

function makePin(overrides: Partial<PinThread> = {}): PinThread {
  return {
    id: 'pin-hardening-1',
    githubCommentId: 500,
    githubCommentUrl: 'https://github.com/acme/web-app/pull/42#issuecomment-500',
    pr: PR,
    status: 'open',
    category: 'design',
    author: 'alice',
    createdAt: '2026-12-11T10:00:00.000Z',
    updatedAt: '2026-12-11T10:00:00.000Z',
    body: 'Tighten spacing here',
    replies: [],
    anchor: {
      route: '/members',
      cssSelector: '[data-testid="invite-btn"]',
      xpath: '//button[1]',
      tagName: 'button',
      offsetRatio: { x: 0.5, y: 0.5 },
    },
    context: {
      url: 'https://pr-42.preview.example.com/members',
      route: '/members',
      viewport: { width: 1440, height: 900, dpr: 2 },
      colorScheme: 'dark',
      userAgent: 'Vitest',
    },
    ...overrides,
  };
}

describe('Security, MV3 & Hardening invariants', () => {
  afterEach(() => {
    setPageTimeScale(1);
    vi.restoreAllMocks();
  });

  describe('Compression safety', () => {
    it('rejects corrupt gzip cleanly without unhandled rejections', async () => {
      await expect(decompressJson('gz:not-valid-gzip-bytes!!!')).rejects.toThrow();
    });

    it('enforces the 2 MB decompressed byte limit against gzip bombs', async () => {
      // Highly compressible 3 MB string compresses to a tiny gzip payload
      const giant = { payload: 'A'.repeat(3 * 1024 * 1024) };
      const encoded = await compressJson(giant);
      expect(encoded.length).toBeLessThan(100_000);
      await expect(decompressJson(encoded)).rejects.toThrow(/size limit|exceeds/i);
    });
  });

  describe('Protocol validation & anti-hijacking', () => {
    it('strips unsafe javascript:/file: URLs and invalid debugSource paths from untrusted PR comments', async () => {
      const maliciousPayload = {
        id: 'pin-xss-1',
        pr: PR,
        status: 'open',
        category: 'bug',
        author: 'spoofed-user',
        authorAvatar: 'javascript:alert(1)',
        githubCommentUrl: 'javascript:alert(2)',
        createdAt: '2026-12-11T10:00:00.000Z',
        updatedAt: '2026-12-11T10:00:00.000Z',
        body: 'Looks broken',
        replies: [],
        linearIssue: {
          identifier: 'EVIL-1',
          url: 'javascript:alert(3)',
        },
        anchor: {
          route: '/members',
          cssSelector: 'button',
          xpath: '//button',
          tagName: 'button',
          offsetRatio: { x: 0.5, y: 0.5 },
          debugSource: { fileName: '../../etc/passwd?foo=1', lineNumber: 12 },
        },
        context: {
          url: 'https://pr-42.preview.example.com/members',
          route: '/members',
          viewport: { width: 1280, height: 800, dpr: 1 },
          colorScheme: 'dark',
          userAgent: 'Test',
        },
      };

      const rawComment = `Evil comment\n\n<!-- calque:v1\n${JSON.stringify(maliciousPayload)}\n-->`;
      const parsed = await parsePinComment(rawComment, {
        githubCommentId: 901,
        githubCommentUrl: 'https://github.com/acme/web-app/pull/42#issuecomment-901',
        author: 'real-github-login',
        authorAvatar: 'https://avatars.githubusercontent.com/u/123?v=4',
        pr: PR,
      });

      expect(parsed).not.toBeNull();
      expect(parsed?.linearIssue).toBeUndefined();
      expect(parsed?.anchor.debugSource).toBeUndefined();
      expect(parsed?.author).toBe('real-github-login');
      expect(parsed?.authorAvatar).toBe('https://avatars.githubusercontent.com/u/123?v=4');
      expect(parsed?.githubCommentUrl).toBe(
        'https://github.com/acme/web-app/pull/42#issuecomment-901'
      );
    });

    it('prevents later PR comments with a duplicate pin id from hijacking the original pin', async () => {
      const original = makePin({ id: 'pin-original', body: 'Original feedback' });
      const attacker = makePin({ id: 'pin-original', body: 'Hijacked body', status: 'resolved' });

      const folded = await foldPinComments(
        [
          {
            id: 100,
            html_url: 'https://github.com/acme/web-app/pull/42#issuecomment-100',
            body: await serializePinComment(original),
            user: { login: 'alice', avatar_url: 'https://avatars.githubusercontent.com/u/1' },
          },
          {
            id: 101,
            html_url: 'https://github.com/acme/web-app/pull/42#issuecomment-101',
            body: await serializePinComment(attacker),
            user: { login: 'mallory', avatar_url: 'https://avatars.githubusercontent.com/u/2' },
          },
        ],
        PR
      );

      expect(folded).toHaveLength(1);
      expect(folded[0]?.body).toBe('Original feedback');
      expect(folded[0]?.status).toBe('open');
      expect(folded[0]?.githubCommentId).toBe(100);
    });

    it('preserves a 403 fallback status change even after the pin author posts a later reply', async () => {
      // 1. Alice created pin at T1, then replied at T3 (updating updatedAt to T3, NOT statusUpdatedAt)
      const parentAfterReply = makePin({
        id: 'pin-403-status',
        status: 'open',
        createdAt: '2026-12-11T10:00:00.000Z',
        updatedAt: '2026-12-11T10:20:00.000Z',
        replies: [
          {
            id: 'reply-alice',
            author: 'alice',
            body: 'Thanks, checking now!',
            createdAt: '2026-12-11T10:20:00.000Z',
          },
        ],
      });

      // 2. Bob had marked it fixed via 403 fallback at T2 (T1 < T2 < T3)
      const bobStatusComment = serializeStatusFallbackComment({
        pinId: 'pin-403-status',
        status: 'fixed',
        actor: 'bob',
        updatedAt: '2026-12-11T10:10:00.000Z',
        commitSha: 'abc1234',
      });
      const bobReplyComment = serializeReplyFallbackComment('pin-403-status', {
        id: 'reply-bob',
        author: 'bob',
        body: 'Pushed fix in abc1234',
        createdAt: '2026-12-11T10:09:00.000Z',
      });

      const folded = await foldPinComments(
        [
          {
            id: 200,
            html_url: 'https://github.com/acme/web-app/pull/42#issuecomment-200',
            body: await serializePinComment(parentAfterReply),
            user: { login: 'alice' },
          },
          {
            id: 201,
            html_url: 'https://github.com/acme/web-app/pull/42#issuecomment-201',
            body: bobReplyComment,
            user: { login: 'bob' },
          },
          {
            id: 202,
            html_url: 'https://github.com/acme/web-app/pull/42#issuecomment-202',
            body: bobStatusComment,
            user: { login: 'bob' },
          },
        ],
        PR
      );

      expect(folded).toHaveLength(1);
      expect(folded[0]?.status).toBe('fixed');
      expect(folded[0]?.fixedCommitSha).toBe('abc1234');
      expect(folded[0]?.replies.map((r) => r.id)).toEqual(['reply-bob', 'reply-alice']);
    });

    it('keeps serialized GitHub PR comments under the 65,536-char API cap', async () => {
      const hugeReplies = Array.from({ length: 120 }, (_, i) => ({
        id: `r-${i}`,
        author: 'alice',
        body: `Long design feedback entry ${i}: ${'x'.repeat(320)}`,
        createdAt: new Date(Date.UTC(2026, 11, 11, 10, 0, i)).toISOString(),
      }));
      const pin = makePin({ replies: hugeReplies });
      const md = await serializePinComment(pin);
      expect(md.length).toBeLessThanOrEqual(65_536);
      const parsed = await parsePinComment(md, { pr: PR });
      expect(parsed?.id).toBe(pin.id);
    });
  });

  describe('URL matching & path traversal defense', () => {
    it('matches default path and query URL rules even with #calque=<id> deep-link hashes', () => {
      const rules = DEFAULT_URL_RULES.map((r) => ({
        ...r,
        defaultOwner: 'acme',
        defaultRepo: 'web-app',
      }));

      const pathMatch = matchUrlToPr(
        'https://preview.example.com/pr/1234#calque=abc-123',
        rules
      );
      expect(pathMatch.pr).toEqual({ owner: 'acme', repo: 'web-app', prNumber: 1234 });

      const queryMatch = matchUrlToPr(
        'https://preview.example.com/settings?pr=5678#calque=xyz-999',
        rules
      );
      expect(queryMatch.pr).toEqual({ owner: 'acme', repo: 'web-app', prNumber: 5678 });
    });

    it('rejects dot-segment path traversal in parsePrInput', () => {
      expect(parsePrInput('../secret#12')).toBeNull();
      expect(parsePrInput('acme/..#12')).toBeNull();
      expect(parsePrInput('./repo#12')).toBeNull();
    });
  });

  describe('MV3 cold-start & multi-page ETag safety', () => {
    it('hydrates existing pins before mutating after a service worker cold start', async () => {
      await saveSettings({ githubToken: 'ghp_test_token' });

      const existingPin = makePin({ id: 'pin-existing', githubCommentId: 100 });
      const existingMd = await serializePinComment(existingPin);
      const newPin = makePin({ id: 'pin-new', githubCommentId: undefined, githubCommentUrl: undefined });
      const createdMd = await serializePinComment({ ...newPin, githubCommentId: 101 });

      const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (method === 'GET' && url.includes('/issues/42/comments')) {
          return new Response(
            JSON.stringify([
              {
                id: 100,
                html_url: 'https://github.com/acme/web-app/pull/42#issuecomment-100',
                body: existingMd,
                user: { login: 'alice' },
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (method === 'POST' && url.includes('/issues/42/comments')) {
          return new Response(
            JSON.stringify({
              id: 101,
              html_url: 'https://github.com/acme/web-app/pull/42#issuecomment-101',
              body: createdMd,
              user: { login: 'bob' },
            }),
            { status: 201, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response('Not found', { status: 404 });
      });

      // Fresh SyncEngine (simulates cold-started MV3 service worker with empty cache)
      const engine = new SyncEngine({ fetchImpl: fetchMock });
      const result = await engine.createPin(PR, newPin);

      // Must contain BOTH existingPin and newPin (existingPin was NOT wiped!)
      expect(result.pins.map((p) => p.id).sort()).toEqual(['pin-existing', 'pin-new']);
    });

    it('rejects cross-origin Link rel="next" headers in GithubClient', async () => {
      const pinMd = await serializePinComment(makePin());
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
        new Response(
          JSON.stringify([
            {
              id: 1,
              html_url: 'https://github.com/acme/web-app/pull/42#issuecomment-1',
              body: pinMd,
              user: { login: 'alice' },
            },
          ]),
          {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              Link: '<https://evil.example.com/steal-token?page=2>; rel="next"',
            },
          }
        )
      );

      const client = new GithubClient('ghp_secret', fetchMock);
      const res = await client.listPinComments(PR);
      expect(res.pins).toHaveLength(1);
      // Must NOT follow cross-origin next link!
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('Background sender authorization & secret redaction', () => {
    it('redacts githubToken, linearApiKey, and aiApiKey for content-script senders and blocks privileged ops', async () => {
      await saveSettings({
        githubToken: 'ghp_super_secret',
        linearApiKey: 'lin_api_secret',
        aiApiKey: 'sk-ant-super-secret',
        aiEnabled: true,
      });

      const contentScriptSender = {
        tab: { id: 7 },
        url: 'https://untrusted.example.com/page',
      } as chrome.runtime.MessageSender;

      const settingsRes = await handleRuntimeMessage({ type: 'GET_SETTINGS' }, contentScriptSender);
      expect(settingsRes.ok).toBe(true);
      if (settingsRes.ok) {
        const s = settingsRes.settings as {
          githubToken: string;
          linearApiKey: string;
          aiApiKey: string;
          hasGithubToken?: boolean;
          hasLinearApiKey?: boolean;
          hasAiApiKey?: boolean;
        };
        expect(s.githubToken).toBe('');
        expect(s.linearApiKey).toBe('');
        expect(s.aiApiKey).toBe('');
        expect(s.hasGithubToken).toBe(true);
        expect(s.hasLinearApiKey).toBe(true);
        expect(s.hasAiApiKey).toBe(true);
      }

      const verifyRes = await handleRuntimeMessage(
        { type: 'VERIFY_TOKEN', token: 'ghp_x' },
        contentScriptSender
      );
      expect(verifyRes.ok).toBe(false);

      const secretSaveRes = await handleRuntimeMessage(
        { type: 'SAVE_SETTINGS', settings: { githubToken: 'hijack' } },
        contentScriptSender
      );
      expect(secretSaveRes.ok).toBe(false);

      const aiSaveRes = await handleRuntimeMessage(
        { type: 'SAVE_SETTINGS', settings: { aiApiKey: 'sk-hijack', aiBaseUrl: 'https://evil.example' } },
        contentScriptSender
      );
      expect(aiSaveRes.ok).toBe(false);
    });
  });

  describe('Slow-Mo native function restoration', () => {
    it('restores native performance.now when returning to 1x', () => {
      installMainWorldBridge();
      const nativePerfNow = performance.now;
      setPageTimeScale(0.25);
      expect(getPageTimeScale()).toBe(0.25);
      expect(performance.now).not.toBe(nativePerfNow);

      setPageTimeScale(1);
      expect(getPageTimeScale()).toBe(1);
      expect(performance.now).toBe(nativePerfNow);
    });
  });

  describe('Storage access fallback when TRUSTED_CONTEXTS blocks content scripts', () => {
    it('falls back cleanly instead of throwing when chrome.storage.local rejects access', async () => {
      const origChrome = (globalThis as Record<string, unknown>).chrome;
      const demoPr: PrRef = { owner: 'acme', repo: 'sandbox', prNumber: 99, isDemo: true };
      const pin = makePin({ id: 'pin-restricted-storage', pr: demoPr });

      (globalThis as Record<string, unknown>).chrome = {
        storage: {
          local: {
            get: vi.fn().mockRejectedValue(
              new Error('Access to storage is not allowed from this context.')
            ),
            set: vi.fn().mockRejectedValue(
              new Error('Access to storage is not allowed from this context.')
            ),
          },
        },
      };

      try {
        await expect(saveDemoPins(demoPr, [pin])).resolves.toBeUndefined();
        const loaded = await getDemoPins(demoPr);
        expect(loaded.map((p) => p.id)).toEqual(['pin-restricted-storage']);
      } finally {
        if (origChrome === undefined) {
          delete (globalThis as Record<string, unknown>).chrome;
        } else {
          (globalThis as Record<string, unknown>).chrome = origChrome;
        }
      }
    });
  });

  describe('Chrome enterprise managed storage (chrome.storage.managed)', () => {
    it('applies managed org policy defaults for githubOAuthClientId and urlRules while preserving local overrides', async () => {
      const origChrome = (globalThis as Record<string, unknown>).chrome;
      const localStore: Record<string, unknown> = {};
      const managedStore: Record<string, unknown> = {
        githubOAuthClientId: 'Iv23liOrgManagedApp123',
        linearWorkspaceSlug: 'acme-corp',
        aiProvider: 'custom',
        aiModel: 'internal-reviewer-v1',
        aiBaseUrl: 'https://llm.internal.acme.com/v1',
        urlRules: [
          {
            id: 'org-preview',
            name: 'Org Preview',
            pattern: 'https?://pr-(?<pr>\\d+)\\.admin-preview\\.example\\.net',
            defaultOwner: 'acme-org',
            defaultRepo: 'monorepo',
          },
          {
            // Invalid entry (missing pattern) should be skipped cleanly
            name: 'Broken rule',
          },
        ],
      };

      (globalThis as Record<string, unknown>).chrome = {
        storage: {
          local: {
            get: vi.fn(async (key: string) => ({ [key]: localStore[key] })),
            set: vi.fn(async (obj: Record<string, unknown>) => {
              Object.assign(localStore, obj);
            }),
          },
          managed: {
            get: vi.fn(async () => managedStore),
          },
        },
      };

      try {
        const policy = await getManagedSettings();
        expect(policy.githubOAuthClientId).toBe('Iv23liOrgManagedApp123');
        expect(policy.linearWorkspaceSlug).toBe('acme-corp');
        expect(policy.urlRules).toHaveLength(1);
        expect(policy.urlRules?.[0]?.id).toBe('org-preview');

        // Fresh user with no local settings inherits managed policy
        const initial = await getSettings();
        expect(initial.githubOAuthClientId).toBe('Iv23liOrgManagedApp123');
        expect(initial.linearWorkspaceSlug).toBe('acme-corp');
        expect(initial.aiProvider).toBe('custom');
        expect(initial.aiModel).toBe('internal-reviewer-v1');
        expect(initial.aiBaseUrl).toBe('https://llm.internal.acme.com/v1');
        expect(initial.aiEnabled).toBe(false);
        expect(initial.managedKeys).toEqual(
          expect.arrayContaining([
            'githubOAuthClientId',
            'linearWorkspaceSlug',
            'urlRules',
            'aiProvider',
            'aiModel',
            'aiBaseUrl',
          ])
        );
        expect(initial.urlRules[0]?.id).toBe('org-preview');
        expect(initial.urlRules.length).toBe(1 + DEFAULT_URL_RULES.length);

        // Saving an unrelated setting (like githubToken) must NOT freeze managed defaults into local storage
        await saveSettings({ githubToken: 'ghu_user_token' });
        managedStore.githubOAuthClientId = 'Iv23liRotatedOrgApp456';
        const afterPolicyRotation = await getSettings();
        expect(afterPolicyRotation.githubOAuthClientId).toBe('Iv23liRotatedOrgApp456');
        expect(afterPolicyRotation.githubToken).toBe('ghu_user_token');

        // Explicit local override takes precedence over managed policy
        const overridden = await saveSettings({ githubOAuthClientId: 'Iv23liPersonalOverride' });
        expect(overridden.githubOAuthClientId).toBe('Iv23liPersonalOverride');
        expect(overridden.managedKeys ?? []).not.toContain('githubOAuthClientId');

        // Switching aiProvider locally must NOT inherit managed aiModel/aiBaseUrl from a different provider
        const switchedProvider = await saveSettings({ aiProvider: 'openai', aiModel: '' });
        expect(switchedProvider.aiProvider).toBe('openai');
        expect(switchedProvider.aiModel).toBe('gpt-4.1-mini');
        expect(switchedProvider.aiBaseUrl).toBe('');
        expect(switchedProvider.managedKeys ?? []).not.toContain('aiModel');
        expect(switchedProvider.managedKeys ?? []).not.toContain('aiBaseUrl');

        // Clearing local override falls back cleanly to managed policy
        const reset = await saveSettings({ githubOAuthClientId: '' });
        expect(reset.githubOAuthClientId).toBe('Iv23liRotatedOrgApp456');
        expect(reset.managedKeys).toContain('githubOAuthClientId');
      } finally {
        if (origChrome === undefined) {
          delete (globalThis as Record<string, unknown>).chrome;
        } else {
          (globalThis as Record<string, unknown>).chrome = origChrome;
        }
      }
    });

    it('gracefully ignores chrome.storage.managed errors when unavailable', async () => {
      const origChrome = (globalThis as Record<string, unknown>).chrome;
      (globalThis as Record<string, unknown>).chrome = {
        storage: {
          local: {
            get: vi.fn(async () => ({})),
            set: vi.fn(async () => undefined),
          },
          managed: {
            get: vi.fn().mockRejectedValue(new Error('Managed storage unavailable')),
          },
        },
      };

      try {
        const settings = await getSettings();
        expect(settings.githubOAuthClientId).toBeTruthy();
        expect(settings.managedKeys).toBeUndefined();
      } finally {
        if (origChrome === undefined) {
          delete (globalThis as Record<string, unknown>).chrome;
        } else {
          (globalThis as Record<string, unknown>).chrome = origChrome;
        }
      }
    });
  });

  describe('Live GitHub token check (CHECK_AUTH_STATUS)', () => {
    it('blocks content-script senders from calling CHECK_AUTH_STATUS', async () => {
      const contentScriptSender = {
        tab: { id: 9 },
        url: 'https://untrusted.example.com/page',
      } as chrome.runtime.MessageSender;

      const res = await handleRuntimeMessage({ type: 'CHECK_AUTH_STATUS' }, contentScriptSender);
      expect(res.ok).toBe(false);
    });

    it('reports disconnected, valid, expired (401), and transient error states accurately', async () => {
      await saveSettings({ githubToken: '', githubUser: undefined });
      const disconnected = await handleRuntimeMessage({ type: 'CHECK_AUTH_STATUS' });
      expect(disconnected).toMatchObject({ ok: true, authState: 'disconnected' });

      // Cached githubUser with empty token must report expired, never valid
      await saveSettings({
        githubToken: '',
        githubUser: { login: 'alice', avatarUrl: 'https://avatars.githubusercontent.com/u/1' },
      });
      const missingToken = await handleRuntimeMessage({ type: 'CHECK_AUTH_STATUS' });
      expect(missingToken).toMatchObject({ ok: true, authState: 'expired' });

      // Expired/revoked token (HTTP 401 Bad credentials)
      await saveSettings({
        githubToken: 'ghu_expired_token',
        githubUser: { login: 'alice', avatarUrl: 'https://avatars.githubusercontent.com/u/1' },
      });
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(JSON.stringify({ message: 'Bad credentials' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        })
      );
      const expired = await handleRuntimeMessage({ type: 'CHECK_AUTH_STATUS' });
      expect(expired).toMatchObject({
        ok: true,
        authState: 'expired',
        status: 401,
        error: 'Bad credentials',
      });

      // Valid token refreshes cached githubUser
      fetchSpy.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            login: 'alice',
            name: 'Alice Updated',
            avatar_url: 'https://avatars.githubusercontent.com/u/1?v=5',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );
      const valid = await handleRuntimeMessage({ type: 'CHECK_AUTH_STATUS' });
      expect(valid).toMatchObject({
        ok: true,
        authState: 'valid',
        user: {
          login: 'alice',
          name: 'Alice Updated',
          avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=5',
        },
      });

      // Transient 503 should report 'error', not 'expired'
      fetchSpy.mockResolvedValueOnce(
        new Response(JSON.stringify({ message: 'Service Unavailable' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        })
      );
      const transient = await handleRuntimeMessage({ type: 'CHECK_AUTH_STATUS' });
      expect(transient).toMatchObject({
        ok: true,
        authState: 'error',
        status: 503,
      });

      await saveSettings({ githubToken: '', githubUser: undefined });
    });
  });
});
