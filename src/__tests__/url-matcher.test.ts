import { describe, expect, it } from 'vitest';
import { DEFAULT_URL_RULES, type PrRef, type UrlRule } from '../shared/types';
import {
  matchUrlToPr,
  normalizeRoute,
  parsePrInput,
  testUrlRule,
} from '../shared/url-matcher';

describe('url-matcher', () => {
  describe('normalizeRoute', () => {
    it('extracts pathname + search from full URLs and strips hashes and trailing slashes', () => {
      expect(normalizeRoute('https://pr-1234.preview.example.com/settings/members/?tab=active#top')).toBe(
        '/settings/members?tab=active'
      );
      expect(normalizeRoute('https://preview.example.com/')).toBe('/');
      expect(normalizeRoute('https://preview.example.com///')).toBe('/');
    });

    it('normalizes relative paths and empty inputs', () => {
      expect(normalizeRoute('/api-keys/')).toBe('/api-keys');
      expect(normalizeRoute('roles?filter=admin#card-1')).toBe('/roles?filter=admin');
      expect(normalizeRoute('   ')).toBe('/');
    });
  });

  describe('testUrlRule', () => {
    it('matches subdomain pr-<id> pattern using defaultOwner and defaultRepo', () => {
      const rule = {
        ...DEFAULT_URL_RULES[0]!,
        defaultOwner: 'mistralai',
        defaultRepo: 'dashboard',
      };
      const result = testUrlRule(rule, 'https://pr-71013.preview.mistral.ai/settings/members');
      expect(result).toEqual({
        valid: true,
        matched: true,
        pr: { owner: 'mistralai', repo: 'dashboard', prNumber: 71013 },
      });
    });

    it('matches path /pr/<id> pattern', () => {
      const rule = {
        ...DEFAULT_URL_RULES[1]!,
        defaultOwner: 'acme',
        defaultRepo: 'web',
      };
      const result = testUrlRule(rule, 'https://preview.acme.dev/pr/456/dashboard');
      expect(result.valid).toBe(true);
      expect(result.matched).toBe(true);
      expect(result.pr).toEqual({ owner: 'acme', repo: 'web', prNumber: 456 });
    });

    it('matches query ?pr=<id> pattern', () => {
      const rule = {
        ...DEFAULT_URL_RULES[2]!,
        defaultOwner: 'acme',
        defaultRepo: 'console',
      };
      const result = testUrlRule(rule, 'https://staging.acme.dev/members?env=dev&pr=99&tab=roles');
      expect(result.matched).toBe(true);
      expect(result.pr).toEqual({ owner: 'acme', repo: 'console', prNumber: 99 });
    });

    it('extracts named owner, repo, and pr groups from regex', () => {
      const rule: UrlRule = {
        id: 'named-groups',
        name: 'Named groups',
        enabled: true,
        pattern: 'https://(?<owner>[a-z0-9-]+)-(?<repo>[a-z0-9-]+)-pr-(?<pr>\\d+)\\.vercel\\.app',
        defaultOwner: 'fallback-owner',
        defaultRepo: 'fallback-repo',
      };
      const result = testUrlRule(rule, 'https://mistralai-dashboard-pr-8080.vercel.app/users');
      expect(result).toEqual({
        valid: true,
        matched: true,
        pr: { owner: 'mistralai', repo: 'dashboard', prNumber: 8080 },
      });
    });

    it('supports positional capture group 1 when no named pr group is present', () => {
      const result = testUrlRule(
        {
          pattern: 'https://deploy-preview-(\\d+)--myapp\\.netlify\\.app',
          defaultOwner: 'org',
          defaultRepo: 'frontend',
        },
        'https://deploy-preview-321--myapp.netlify.app/'
      );
      expect(result.matched).toBe(true);
      expect(result.pr).toEqual({ owner: 'org', repo: 'frontend', prNumber: 321 });
    });

    it('handles invalid regexes safely without throwing', () => {
      const result = testUrlRule(
        {
          pattern: 'https://pr-(?<pr>\\d+[unclosed',
          defaultOwner: 'org',
          defaultRepo: 'repo',
        },
        'https://pr-123.example.com'
      );
      expect(result.valid).toBe(false);
      expect(result.matched).toBe(false);
      expect(result.error).toBeTruthy();
    });

    it('reports missing default owner/repo when regex captures only pr', () => {
      const result = testUrlRule(
        {
          pattern: 'pr-(?<pr>\\d+)',
          defaultOwner: '',
          defaultRepo: '',
        },
        'https://pr-12.example.com'
      );
      expect(result.valid).toBe(true);
      expect(result.matched).toBe(false);
      expect(result.error).toMatch(/owner\/repo/i);
    });
  });

  describe('matchUrlToPr', () => {
    const rules: UrlRule[] = [
      {
        id: 'r-disabled',
        name: 'Disabled rule',
        enabled: false,
        pattern: 'https://pr-(?<pr>\\d+)\\.preview\\.acme\\.dev',
        defaultOwner: 'wrong',
        defaultRepo: 'wrong',
      },
      {
        id: 'r-subdomain',
        name: 'Subdomain rule',
        enabled: true,
        pattern: 'https://pr-(?<pr>\\d+)\\.preview\\.acme\\.dev',
        defaultOwner: 'acme',
        defaultRepo: 'admin',
      },
    ];

    it('skips disabled rules and returns the first enabled matching rule', () => {
      const match = matchUrlToPr('https://pr-77.preview.acme.dev/members', rules);
      expect(match).toEqual({
        pr: { owner: 'acme', repo: 'admin', prNumber: 77 },
        source: 'rule',
        matchedRuleId: 'r-subdomain',
      });
    });

    it('gives manual origin override precedence over URL rules', () => {
      const manualPr: PrRef = { owner: 'custom', repo: 'override', prNumber: 999 };
      const match = matchUrlToPr('https://pr-77.preview.acme.dev/members', rules, {
        'https://pr-77.preview.acme.dev': manualPr,
      });
      expect(match).toEqual({
        pr: manualPr,
        source: 'manual',
      });
    });

    it('returns source none when nothing matches', () => {
      const match = matchUrlToPr('https://unrelated.example.org/home', rules);
      expect(match).toEqual({
        pr: null,
        source: 'none',
      });
    });
  });

  describe('parsePrInput', () => {
    it('parses full GitHub PR URLs including trailing subpaths', () => {
      expect(parsePrInput('https://github.com/mistralai/dashboard/pull/71013')).toEqual({
        owner: 'mistralai',
        repo: 'dashboard',
        prNumber: 71013,
      });
      expect(parsePrInput('https://www.github.com/acme/web.app/pull/42/files#diff-1')).toEqual({
        owner: 'acme',
        repo: 'web.app',
        prNumber: 42,
      });
    });

    it('parses shorthand owner/repo#123 and owner/repo/123 formats', () => {
      expect(parsePrInput('mistralai/dashboard#123')).toEqual({
        owner: 'mistralai',
        repo: 'dashboard',
        prNumber: 123,
      });
      expect(parsePrInput('  acme_org/ui-kit/88  ')).toEqual({
        owner: 'acme_org',
        repo: 'ui-kit',
        prNumber: 88,
      });
    });

    it('rejects malformed or non-positive PR inputs', () => {
      expect(parsePrInput('')).toBeNull();
      expect(parsePrInput('owner/repo#0')).toBeNull();
      expect(parsePrInput('https://gitlab.com/a/b/pull/10')).toBeNull();
      expect(parsePrInput('not-a-pr')).toBeNull();
    });
  });
});
