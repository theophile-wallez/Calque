import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GithubClient } from '../background/github-client';
import { clearDiscoveryCaches, handleRuntimeMessage } from '../background/index';
import { getSettings, saveSettings } from '../shared/storage';
import {
  DEFAULT_URL_RULES,
  type DiscoveredPrCandidate,
  type ExtensionSettings,
  type UrlRule,
} from '../shared/types';
import {
  extractPreviewHostTemplate,
  matchUrlToPr,
  rankPrCandidates,
} from '../shared/url-matcher';

describe('Smart GitHub PR Auto-Discovery & Preview-Host Mapping', () => {
  beforeEach(async () => {
    clearDiscoveryCaches();
    await saveSettings({
      githubToken: '',
      urlRules: [...DEFAULT_URL_RULES],
      manualPrMap: {},
      learnedRepoMap: {},
      autoActivate: true,
    });
  });

  afterEach(() => {
    clearDiscoveryCaches();
    vi.restoreAllMocks();
  });

  describe('extractPreviewHostTemplate', () => {
    it('normalizes subdomain pr-<id> URLs to pr-<pr> templates', () => {
      expect(
        extractPreviewHostTemplate(
          'https://pr-80742.admin-preview.example.net/settings/members?tab=roles',
          80742
        )
      ).toBe('pr-<pr>.admin-preview.example.net');
      expect(
        extractPreviewHostTemplate('https://PR-80742.Admin-Preview.Example.NET/', 80742)
      ).toBe('pr-<pr>.admin-preview.example.net');
    });

    it('normalizes Netlify deploy-preview hostnames', () => {
      expect(
        extractPreviewHostTemplate('https://deploy-preview-42--web.netlify.app/dashboard', 42)
      ).toBe('deploy-preview-<pr>--web.netlify.app');
    });

    it('respects digit boundaries when replacing PR numbers in hostnames', () => {
      expect(
        extractPreviewHostTemplate('https://v1420.pr-42.preview.example.net/home', 42)
      ).toBe('v1420.pr-<pr>.preview.example.net');
    });

    it('normalizes path /pr/<id> URLs and drops trailing subroutes', () => {
      expect(
        extractPreviewHostTemplate('https://preview.example.com/pr/42/settings/roles', 42)
      ).toBe('preview.example.com/pr/<pr>');
      expect(extractPreviewHostTemplate('https://preview.example.com/pr/42', 42)).toBe(
        'preview.example.com/pr/<pr>'
      );
    });

    it('normalizes query param ?pr=<id> URLs', () => {
      expect(
        extractPreviewHostTemplate('https://staging.example.com/groups?env=dev&pr=42&tab=all', 42)
      ).toBe('staging.example.com?pr=<pr>');
    });

    it('preserves non-default ports across subdomain, path, and query templates', () => {
      expect(extractPreviewHostTemplate('http://pr-42.preview.localhost:3002/groups', 42)).toBe(
        'pr-<pr>.preview.localhost:3002'
      );
      expect(extractPreviewHostTemplate('http://localhost:3000/pr/42/settings', 42)).toBe(
        'localhost:3000/pr/<pr>'
      );
      expect(extractPreviewHostTemplate('http://localhost:8080/app?pr=42', 42)).toBe(
        'localhost:8080?pr=<pr>'
      );
    });

    it('falls back to normalized host when PR number is absent and rejects non-HTTP(S) URLs', () => {
      expect(extractPreviewHostTemplate('https://preview.example.com/dashboard', 42)).toBe(
        'preview.example.com'
      );
      expect(extractPreviewHostTemplate('chrome://extensions', 42)).toBeNull();
      expect(extractPreviewHostTemplate('not-a-url', 42)).toBeNull();
      expect(extractPreviewHostTemplate('https://pr-42.example.com', 0)).toBeNull();
    });
  });

  describe('matchUrlToPr with learnedRepoMap & pendingDiscovery', () => {
    it('resolves instantly from learnedRepoMap when a rule captures PR without default owner/repo', () => {
      const match = matchUrlToPr(
        'https://pr-80999.admin-preview.example.net/groups',
        DEFAULT_URL_RULES,
        {},
        {
          'pr-<pr>.admin-preview.example.net': {
            owner: 'mistralai',
            repo: 'dashboard',
            learnedAt: '2026-12-11T10:00:00.000Z',
          },
        }
      );

      expect(match).toEqual({
        pr: { owner: 'mistralai', repo: 'dashboard', prNumber: 80999 },
        source: 'learned',
        matchedRuleId: 'rule-pr-subdomain',
        hostTemplate: 'pr-<pr>.admin-preview.example.net',
      });
    });

    it('returns pendingDiscovery metadata when host template is not yet learned', () => {
      const match = matchUrlToPr(
        'https://pr-80742.admin-preview.example.net/groups',
        DEFAULT_URL_RULES,
        {},
        {}
      );

      expect(match).toEqual({
        pr: null,
        source: 'none',
        matchedRuleId: 'rule-pr-subdomain',
        hostTemplate: 'pr-<pr>.admin-preview.example.net',
        pendingDiscovery: {
          prNumber: 80742,
          hostTemplate: 'pr-<pr>.admin-preview.example.net',
          matchedRuleId: 'rule-pr-subdomain',
        },
      });
    });

    it('prefers a later explicit rule over an earlier unconfigured rule', () => {
      const rules: UrlRule[] = [
        ...DEFAULT_URL_RULES,
        {
          id: 'explicit-admin',
          name: 'Explicit Admin Preview',
          enabled: true,
          pattern: 'https://pr-(?<pr>\\d+)\\.admin-preview\\.example\\.net',
          defaultOwner: 'explicit-org',
          defaultRepo: 'explicit-repo',
        },
      ];

      const match = matchUrlToPr(
        'https://pr-80742.admin-preview.example.net/groups',
        rules,
        {},
        {
          'pr-<pr>.admin-preview.example.net': {
            owner: 'learned-org',
            repo: 'learned-repo',
            learnedAt: '2026-12-11T10:00:00.000Z',
          },
        }
      );

      expect(match).toEqual({
        pr: { owner: 'explicit-org', repo: 'explicit-repo', prNumber: 80742 },
        source: 'rule',
        matchedRuleId: 'explicit-admin',
      });
    });
  });

  describe('rankPrCandidates', () => {
    const makeCandidate = (
      overrides: Partial<DiscoveredPrCandidate>
    ): DiscoveredPrCandidate => ({
      owner: 'acme',
      repo: 'web',
      prNumber: 42,
      title: 'Update layout',
      state: 'OPEN',
      updatedAt: '2026-12-11T10:00:00.000Z',
      ...overrides,
    });

    it('returns unambiguous best for a single match and handles empty list', () => {
      expect(rankPrCandidates([], 'https://pr-42.example.net')).toEqual({
        best: null,
        ambiguous: false,
        ranked: [],
      });

      const only = makeCandidate({ owner: 'acme', repo: 'admin', prNumber: 42 });
      const res = rankPrCandidates([only], 'https://pr-42.example.net');
      expect(res.ambiguous).toBe(false);
      expect(res.best).toEqual(only);
      expect(res.ranked).toHaveLength(1);
    });

    it('picks the single OPEN PR unambiguously when other matches are MERGED or CLOSED', () => {
      const merged = makeCandidate({
        owner: 'acme',
        repo: 'legacy-admin',
        state: 'MERGED',
        updatedAt: '2026-12-11T12:00:00.000Z',
      });
      const open = makeCandidate({
        owner: 'acme',
        repo: 'dashboard',
        state: 'OPEN',
        updatedAt: '2026-12-11T09:00:00.000Z',
      });

      const res = rankPrCandidates([merged, open], 'https://pr-42.admin-preview.example.net');
      expect(res.ambiguous).toBe(false);
      expect(res.best).toEqual(open);
      expect(res.ranked[0]).toEqual(open);
    });

    it('uses hostname token affinity to disambiguate multiple OPEN PRs', () => {
      const billing = makeCandidate({
        owner: 'acme',
        repo: 'billing-service',
        state: 'OPEN',
        updatedAt: '2026-12-11T12:00:00.000Z',
      });
      const admin = makeCandidate({
        owner: 'acme',
        repo: 'admin-portal',
        state: 'OPEN',
        updatedAt: '2026-12-11T08:00:00.000Z',
      });

      const res = rankPrCandidates(
        [billing, admin],
        'https://pr-42.admin-preview.example.net/users'
      );
      expect(res.ambiguous).toBe(false);
      expect(res.best).toEqual(admin);
      expect(res.ranked).toEqual([admin, billing]);
    });

    it('marks multiple OPEN PRs without hostname token separation as ambiguous (sorted by recency)', () => {
      const older = makeCandidate({
        owner: 'acme',
        repo: 'frontend',
        state: 'OPEN',
        updatedAt: '2026-12-10T10:00:00.000Z',
      });
      const newer = makeCandidate({
        owner: 'acme',
        repo: 'backend',
        state: 'OPEN',
        updatedAt: '2026-12-11T10:00:00.000Z',
      });

      const res = rankPrCandidates([older, newer], 'https://pr-42.preview.example.net');
      expect(res.ambiguous).toBe(true);
      expect(res.best).toBeNull();
      expect(res.ranked).toEqual([newer, older]);
    });

    it('deduplicates identical owner/repo#prNumber entries case-insensitively', () => {
      const a = makeCandidate({ owner: 'Acme', repo: 'Web', state: 'OPEN' });
      const b = makeCandidate({ owner: 'acme', repo: 'web', state: 'OPEN' });
      const res = rankPrCandidates([a, b], 'https://pr-42.example.net');
      expect(res.ranked).toHaveLength(1);
      expect(res.ambiguous).toBe(false);
    });
  });

  describe('GithubClient.discoverPrByNumber', () => {
    it('discovers PRs via a single GraphQL query and deduplicates repositoriesContributedTo', async () => {
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              viewer: {
                repositories: {
                  nodes: [
                    {
                      owner: { login: 'mistralai' },
                      name: 'dashboard',
                      pullRequest: {
                        number: 80742,
                        title: 'Add group roles filter',
                        state: 'OPEN',
                        url: 'https://github.com/mistralai/dashboard/pull/80742',
                        updatedAt: '2026-12-11T11:00:00Z',
                      },
                    },
                    {
                      owner: { login: 'mistralai' },
                      name: 'vortex',
                      pullRequest: null,
                    },
                  ],
                },
                repositoriesContributedTo: {
                  nodes: [
                    {
                      owner: { login: 'MISTRALAI' },
                      name: 'DASHBOARD',
                      pullRequest: {
                        number: 80742,
                        title: 'Add group roles filter',
                        state: 'OPEN',
                        url: 'https://github.com/mistralai/dashboard/pull/80742',
                        updatedAt: '2026-12-11T11:00:00Z',
                      },
                    },
                    {
                      owner: { login: 'other-org' },
                      name: 'docs',
                      pullRequest: {
                        number: 80742,
                        title: 'Old PR',
                        state: 'MERGED',
                        url: 'https://github.com/other-org/docs/pull/80742',
                        updatedAt: '2026-11-01T10:00:00Z',
                      },
                    },
                  ],
                },
              },
            },
            errors: [{ type: 'NOT_FOUND', message: 'Could not resolve to a PullRequest' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

      const client = new GithubClient('ghp_test', fetchMock);
      const candidates = await client.discoverPrByNumber(80742);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(String(fetchMock.mock.calls[0]?.[0])).toBe('https://api.github.com/graphql');
      expect(candidates).toEqual([
        {
          owner: 'mistralai',
          repo: 'dashboard',
          prNumber: 80742,
          title: 'Add group roles filter',
          state: 'OPEN',
          updatedAt: '2026-12-11T11:00:00Z',
          htmlUrl: 'https://github.com/mistralai/dashboard/pull/80742',
        },
        {
          owner: 'other-org',
          repo: 'docs',
          prNumber: 80742,
          title: 'Old PR',
          state: 'MERGED',
          updatedAt: '2026-11-01T10:00:00Z',
          htmlUrl: 'https://github.com/other-org/docs/pull/80742',
        },
      ]);
    });

    it('falls back gracefully to REST when GraphQL returns 403 or 500', async () => {
      const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input) => {
        const url = String(input);
        if (url === 'https://api.github.com/graphql') {
          return new Response(JSON.stringify({ message: 'Forbidden' }), { status: 403 });
        }
        if (url.startsWith('https://api.github.com/user/repos?')) {
          return new Response(
            JSON.stringify([
              { owner: { login: 'acme' }, name: 'nope' },
              { owner: { login: 'acme' }, name: 'admin' },
              { owner: { login: 'acme' }, name: 'private-denied' },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url === 'https://api.github.com/repos/acme/nope/pulls/42') {
          return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
        }
        if (url === 'https://api.github.com/repos/acme/private-denied/pulls/42') {
          return new Response(JSON.stringify({ message: 'Forbidden' }), { status: 403 });
        }
        if (url === 'https://api.github.com/repos/acme/admin/pulls/42') {
          return new Response(
            JSON.stringify({
              number: 42,
              title: 'Ship admin redesign',
              state: 'open',
              merged_at: null,
              updated_at: '2026-12-11T09:30:00Z',
              html_url: 'https://github.com/acme/admin/pull/42',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response('Not Found', { status: 404 });
      });

      const client = new GithubClient('ghp_test', fetchMock);
      const candidates = await client.discoverPrByNumber(42);

      expect(candidates).toEqual([
        {
          owner: 'acme',
          repo: 'admin',
          prNumber: 42,
          title: 'Ship admin redesign',
          state: 'OPEN',
          updatedAt: '2026-12-11T09:30:00Z',
          htmlUrl: 'https://github.com/acme/admin/pull/42',
        },
      ]);
    });
  });

  describe('Background runtime message flow', () => {
    it('auto-discovers on first visit, caches learnedRepoMap, and resolves future PRs with 0 API calls', async () => {
      await saveSettings({ githubToken: 'ghp_live_token' });

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              viewer: {
                repositories: {
                  nodes: [
                    {
                      owner: { login: 'mistralai' },
                      name: 'dashboard',
                      pullRequest: {
                        number: 80742,
                        title: 'Fix IAM member drawer',
                        state: 'OPEN',
                        url: 'https://github.com/mistralai/dashboard/pull/80742',
                        updatedAt: '2026-12-11T10:00:00Z',
                      },
                    },
                  ],
                },
                repositoriesContributedTo: { nodes: [] },
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

      // First visit: pr-80742 on unlearned cluster -> 1 GraphQL call
      const firstRes = await handleRuntimeMessage({
        type: 'RESOLVE_PR_FOR_URL',
        url: 'https://pr-80742.admin-preview.example.net/settings/members',
      });

      expect(firstRes).toMatchObject({
        ok: true,
        pr: { owner: 'mistralai', repo: 'dashboard', prNumber: 80742 },
        source: 'discovered',
        hostTemplate: 'pr-<pr>.admin-preview.example.net',
      });
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      // Verify persisted in settings.learnedRepoMap
      const settings = await getSettings();
      expect(settings.learnedRepoMap['pr-<pr>.admin-preview.example.net']).toMatchObject({
        owner: 'mistralai',
        repo: 'dashboard',
      });

      // Second visit: DIFFERENT PR number (pr-80999) on same cluster -> 0 GitHub API calls!
      const secondRes = await handleRuntimeMessage({
        type: 'RESOLVE_PR_FOR_URL',
        url: 'https://pr-80999.admin-preview.example.net/settings/groups',
      });

      expect(secondRes).toMatchObject({
        ok: true,
        pr: { owner: 'mistralai', repo: 'dashboard', prNumber: 80999 },
        source: 'learned',
        hostTemplate: 'pr-<pr>.admin-preview.example.net',
      });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it('returns ambiguous candidates, learns after CONFIRM_LEARNED_REPO, and removes on FORGET_LEARNED_REPO', async () => {
      await saveSettings({ githubToken: 'ghp_live_token' });

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              viewer: {
                repositories: {
                  nodes: [
                    {
                      owner: { login: 'acme' },
                      name: 'alpha',
                      pullRequest: {
                        number: 105,
                        title: 'Alpha PR',
                        state: 'OPEN',
                        url: 'https://github.com/acme/alpha/pull/105',
                        updatedAt: '2026-12-11T10:00:00Z',
                      },
                    },
                    {
                      owner: { login: 'acme' },
                      name: 'beta',
                      pullRequest: {
                        number: 105,
                        title: 'Beta PR',
                        state: 'OPEN',
                        url: 'https://github.com/acme/beta/pull/105',
                        updatedAt: '2026-12-11T09:00:00Z',
                      },
                    },
                  ],
                },
                repositoriesContributedTo: { nodes: [] },
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

      const resolveRes = await handleRuntimeMessage({
        type: 'RESOLVE_PR_FOR_URL',
        url: 'https://pr-105.preview.example.net/home',
      });

      expect(resolveRes).toMatchObject({
        ok: true,
        pr: null,
        source: 'ambiguous',
        hostTemplate: 'pr-<pr>.preview.example.net',
        prNumber: 105,
      });
      expect(resolveRes.ok && Array.isArray(resolveRes.candidates)).toBe(true);
      if (resolveRes.ok) {
        expect((resolveRes.candidates as DiscoveredPrCandidate[]).map((c) => c.repo)).toEqual([
          'alpha',
          'beta',
        ]);
      }

      // Confirm from content script: allowed, persists learned mapping, and redacts secrets!
      const contentSender = {
        tab: { id: 3 },
        url: 'https://pr-105.preview.example.net/home',
      } as chrome.runtime.MessageSender;

      const confirmRes = await handleRuntimeMessage(
        {
          type: 'CONFIRM_LEARNED_REPO',
          hostTemplate: 'pr-<pr>.preview.example.net',
          pr: { owner: 'acme', repo: 'beta', prNumber: 105 },
          origin: 'https://pr-105.preview.example.net',
        },
        contentSender
      );

      expect(confirmRes.ok).toBe(true);
      if (confirmRes.ok) {
        const returnedSettings = confirmRes.settings as ExtensionSettings;
        expect(returnedSettings.githubToken).toBe('');
        expect(returnedSettings.hasGithubToken).toBe(true);
        expect(returnedSettings.learnedRepoMap['pr-<pr>.preview.example.net']).toMatchObject({
          owner: 'acme',
          repo: 'beta',
        });
      }

      // Subsequent PR on same cluster resolves instantly with 0 additional API calls
      const afterConfirm = await handleRuntimeMessage({
        type: 'RESOLVE_PR_FOR_URL',
        url: 'https://pr-208.preview.example.net/settings',
      });
      expect(afterConfirm).toMatchObject({
        ok: true,
        pr: { owner: 'acme', repo: 'beta', prNumber: 208 },
        source: 'learned',
      });
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      // FORGET_LEARNED_REPO is rejected for content script senders
      const blockedForget = await handleRuntimeMessage(
        { type: 'FORGET_LEARNED_REPO', hostTemplate: 'pr-<pr>.preview.example.net' },
        contentSender
      );
      expect(blockedForget.ok).toBe(false);

      // FORGET_LEARNED_REPO succeeds from extension pages
      const forgetRes = await handleRuntimeMessage({
        type: 'FORGET_LEARNED_REPO',
        hostTemplate: 'pr-<pr>.preview.example.net',
      });
      expect(forgetRes.ok).toBe(true);
      const afterForget = await getSettings();
      expect(afterForget.learnedRepoMap['pr-<pr>.preview.example.net']).toBeUndefined();
    });

    it('auto-learns preview host template when SET_MANUAL_PR includes a PR preview URL', async () => {
      const res = await handleRuntimeMessage({
        type: 'SET_MANUAL_PR',
        origin: 'https://pr-501.console-preview.example.net',
        url: 'https://pr-501.console-preview.example.net/api-keys',
        pr: { owner: 'mistralai', repo: 'console', prNumber: 501 },
      });

      expect(res.ok).toBe(true);

      // Future PR on same preview cluster resolves automatically from learnedRepoMap with 0 API calls
      const fetchSpy = vi.spyOn(globalThis, 'fetch');
      const nextRes = await handleRuntimeMessage({
        type: 'RESOLVE_PR_FOR_URL',
        url: 'https://pr-502.console-preview.example.net/api-keys',
      });

      expect(nextRes).toMatchObject({
        ok: true,
        pr: { owner: 'mistralai', repo: 'console', prNumber: 502 },
        source: 'learned',
        hostTemplate: 'pr-<pr>.console-preview.example.net',
      });
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('deduplicates concurrent RESOLVE_PR_FOR_URL calls for the same unlearned preview host and PR', async () => {
      await saveSettings({ githubToken: 'ghp_live_token' });

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 15));
        return new Response(
          JSON.stringify({
            data: {
              viewer: {
                repositories: {
                  nodes: [
                    {
                      owner: { login: 'acme' },
                      name: 'webapp',
                      pullRequest: {
                        number: 777,
                        title: 'Concurrent PR',
                        state: 'OPEN',
                        url: 'https://github.com/acme/webapp/pull/777',
                        updatedAt: '2026-12-11T10:00:00Z',
                      },
                    },
                  ],
                },
                repositoriesContributedTo: { nodes: [] },
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      });

      const [resA, resB] = await Promise.all([
        handleRuntimeMessage({
          type: 'RESOLVE_PR_FOR_URL',
          url: 'https://pr-777.dedup-preview.example.net/a',
        }),
        handleRuntimeMessage({
          type: 'RESOLVE_PR_FOR_URL',
          url: 'https://pr-777.dedup-preview.example.net/b',
        }),
      ]);

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(resA).toMatchObject({
        ok: true,
        pr: { owner: 'acme', repo: 'webapp', prNumber: 777 },
        source: 'discovered',
      });
      expect(resB).toMatchObject({
        ok: true,
        pr: { owner: 'acme', repo: 'webapp', prNumber: 777 },
        source: 'discovered',
      });
    });

    it('caches negative misses for 60s to avoid repeated GitHub API calls on unmatched PRs', async () => {
      await saveSettings({ githubToken: 'ghp_live_token' });

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(
          JSON.stringify({
            data: {
              viewer: {
                repositories: { nodes: [] },
                repositoriesContributedTo: { nodes: [] },
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

      const first = await handleRuntimeMessage({
        type: 'RESOLVE_PR_FOR_URL',
        url: 'https://pr-999999.unknown-preview.example.net/',
      });
      expect(first).toMatchObject({ ok: true, pr: null, source: 'none' });
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      const second = await handleRuntimeMessage({
        type: 'RESOLVE_PR_FOR_URL',
        url: 'https://pr-999999.unknown-preview.example.net/other-page',
      });
      expect(second).toMatchObject({ ok: true, pr: null, source: 'none' });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });
  });
});
