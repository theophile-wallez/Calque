import type { PrRef, UrlRule } from './types';

export interface UrlRuleTestResult {
  valid: boolean;
  matched: boolean;
  pr?: PrRef;
  error?: string;
}

export interface UrlMatchResult {
  pr: PrRef | null;
  source: 'rule' | 'manual' | 'none';
  matchedRuleId?: string;
}

/**
 * Extracts normalized `pathname + search` from a full URL or relative path,
 * stripping hash fragments and trailing slashes (except root `'/'`).
 */
export function normalizeRoute(urlOrPath: string): string {
  const trimmed = urlOrPath.trim();
  if (!trimmed) {
    return '/';
  }

  try {
    const parsed = new URL(trimmed, 'http://pinpr.local');
    const cleanPath =
      parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/, '') || '/' : '/';
    return `${cleanPath}${parsed.search}`;
  } catch {
    const withoutHash = trimmed.split('#')[0] ?? '';
    const queryIndex = withoutHash.indexOf('?');
    const rawPath = queryIndex >= 0 ? withoutHash.slice(0, queryIndex) : withoutHash;
    const search = queryIndex >= 0 ? withoutHash.slice(queryIndex) : '';
    const leadingSlash = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
    const cleanPath =
      leadingSlash.length > 1 ? leadingSlash.replace(/\/+$/, '') || '/' : '/';
    return `${cleanPath}${search}`;
  }
}

function parsePositiveInt(raw: string | undefined): number | null {
  if (!raw || !/^\d+$/.test(raw.trim())) {
    return null;
  }
  const value = Number.parseInt(raw.trim(), 10);
  if (!Number.isSafeInteger(value) || value <= 0) {
    return null;
  }
  return value;
}

function isValidRepoSegment(segment: string): boolean {
  return segment.length > 0 && segment !== '.' && segment !== '..' && !/[/?#\\]/.test(segment);
}

function stripHash(url: string): string {
  const hashIdx = url.indexOf('#');
  return hashIdx >= 0 ? url.slice(0, hashIdx) : url;
}

/**
 * Tests a single URL rule against a candidate URL.
 * Supports named capture groups `(?<pr>\d+)`, `(?<owner>...)`, `(?<repo>...)`
 * or positional capture group 1 for the PR number, falling back to `defaultOwner`/`defaultRepo`.
 */
export function testUrlRule(
  rule: Pick<UrlRule, 'pattern' | 'defaultOwner' | 'defaultRepo'>,
  testUrl: string
): UrlRuleTestResult {
  if (!rule.pattern.trim()) {
    return { valid: false, matched: false, error: 'Pattern cannot be empty' };
  }

  let regex: RegExp;
  try {
    regex = new RegExp(rule.pattern, 'i');
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid regular expression';
    return { valid: false, matched: false, error: message };
  }

  const match = regex.exec(testUrl);
  if (!match) {
    return { valid: true, matched: false };
  }

  const prRaw = match.groups?.['pr'] ?? match[1];
  const prNumber = parsePositiveInt(prRaw);
  if (prNumber === null) {
    return {
      valid: true,
      matched: false,
      error: 'Pattern matched URL but did not capture a positive PR number',
    };
  }

  const owner = (match.groups?.['owner'] || rule.defaultOwner || '').trim();
  const repo = (match.groups?.['repo'] || rule.defaultRepo || '').trim();

  if (!owner || !repo) {
    return {
      valid: true,
      matched: false,
      error: 'Missing default owner/repo',
    };
  }

  if (!isValidRepoSegment(owner) || !isValidRepoSegment(repo)) {
    return {
      valid: true,
      matched: false,
      error: 'Invalid owner/repo name',
    };
  }

  return {
    valid: true,
    matched: true,
    pr: {
      owner,
      repo,
      prNumber,
    },
  };
}

function extractOrigin(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.origin && parsed.origin !== 'null' ? parsed.origin : null;
  } catch {
    return null;
  }
}

/**
 * Resolves a page URL to a GitHub PR reference.
 * Checks `manualPrMap[origin]` first, then iterates enabled `rules` in order.
 */
export function matchUrlToPr(
  url: string,
  rules: UrlRule[],
  manualPrMap?: Record<string, PrRef>
): UrlMatchResult {
  const origin = extractOrigin(url);
  if (origin && manualPrMap) {
    const manualPr = manualPrMap[origin];
    if (manualPr) {
      return {
        pr: manualPr,
        source: 'manual',
      };
    }
  }

  const urlWithoutHash = stripHash(url);

  for (const rule of rules) {
    if (!rule.enabled) continue;
    const candidateUrl = rule.pattern.includes('#') ? url : urlWithoutHash;
    const result = testUrlRule(rule, candidateUrl);
    if (result.matched && result.pr) {
      return {
        pr: result.pr,
        source: 'rule',
        matchedRuleId: rule.id,
      };
    }
  }

  return {
    pr: null,
    source: 'none',
  };
}

const GITHUB_PR_URL_RE =
  /^(?:https?:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)\/pull\/(\d+)(?:[/?#].*)?$/i;
const SHORT_HASH_RE = /^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)#(\d+)$/;
const SHORT_SLASH_RE = /^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)\/(\d+)$/;

/**
 * Parses a user-entered PR reference such as:
 * - `https://github.com/owner/repo/pull/123` (with optional trailing path/query/hash)
 * - `owner/repo#123`
 * - `owner/repo/123`
 */
export function parsePrInput(input: string): PrRef | null {
  const trimmed = input.trim();
  if (!trimmed) {
    return null;
  }

  const match =
    GITHUB_PR_URL_RE.exec(trimmed) ??
    SHORT_HASH_RE.exec(trimmed) ??
    SHORT_SLASH_RE.exec(trimmed);

  if (!match) {
    return null;
  }

  const owner = match[1];
  const repo = match[2];
  const prNumber = parsePositiveInt(match[3]);

  if (
    !owner ||
    !repo ||
    prNumber === null ||
    !isValidRepoSegment(owner) ||
    !isValidRepoSegment(repo)
  ) {
    return null;
  }

  return {
    owner,
    repo,
    prNumber,
  };
}
