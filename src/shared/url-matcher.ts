import type { DiscoveredPrCandidate, LearnedRepoEntry, PrRef, UrlRule } from './types';

export interface UrlRuleTestResult {
  valid: boolean;
  matched: boolean;
  pr?: PrRef;
  capturedPrNumber?: number;
  error?: string;
}

export interface PendingPrDiscovery {
  prNumber: number;
  hostTemplate: string;
  matchedRuleId: string;
}

export interface UrlMatchResult {
  pr: PrRef | null;
  source: 'rule' | 'learned' | 'manual' | 'none';
  matchedRuleId?: string;
  hostTemplate?: string;
  pendingDiscovery?: PendingPrDiscovery;
}

export interface RankedPrCandidatesResult {
  best: DiscoveredPrCandidate | null;
  ambiguous: boolean;
  ranked: DiscoveredPrCandidate[];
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

export function isValidRepoSegment(segment: string): boolean {
  return segment.length > 0 && segment !== '.' && segment !== '..' && !/[/?#\\]/.test(segment);
}

function stripHash(url: string): string {
  const hashIdx = url.indexOf('#');
  return hashIdx >= 0 ? url.slice(0, hashIdx) : url;
}

/**
 * Normalizes a preview URL into a stable host/path/query template by replacing
 * the captured PR number with `<pr>`, e.g.:
 * - `https://pr-80742.admin-preview.example.net/groups` -> `pr-<pr>.admin-preview.example.net`
 * - `https://preview.example.com/pr/42/settings` -> `preview.example.com/pr/<pr>`
 * - `https://staging.example.com/app?pr=42` -> `staging.example.com?pr=<pr>`
 */
export function extractPreviewHostTemplate(url: string, prNumber: number): string | null {
  if (!Number.isSafeInteger(prNumber) || prNumber <= 0) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname) {
    return null;
  }

  const portSuffix = parsed.port ? `:${parsed.port}` : '';
  const hostWithPort = `${hostname}${portSuffix}`;
  const prStr = String(prNumber);
  const exactDigitsRe = new RegExp(`(?<!\\d)${prStr}(?!\\d)`);

  // Case A: PR number appears in hostname (e.g. pr-80742.admin-preview.example.net)
  if (exactDigitsRe.test(hostname)) {
    return `${hostname.replace(exactDigitsRe, '<pr>')}${portSuffix}`;
  }

  // Case B: PR number appears in pathname (e.g. /pr/80742/groups)
  const pathSegments = parsed.pathname.split('/');
  for (let i = 1; i < pathSegments.length; i += 1) {
    const seg = pathSegments[i] ?? '';
    if (exactDigitsRe.test(seg)) {
      const replacedSeg = seg.replace(exactDigitsRe, '<pr>');
      const prefix = pathSegments.slice(0, i).join('/');
      return `${hostWithPort}${prefix}/${replacedSeg}`;
    }
  }

  // Case C: PR number appears in query param (e.g. ?pr=80742)
  let fallbackQueryParam: string | null = null;
  for (const [key, value] of parsed.searchParams.entries()) {
    if (key.toLowerCase() === 'pr' && exactDigitsRe.test(value)) {
      const replacedValue = value.replace(exactDigitsRe, '<pr>');
      return `${hostWithPort}?pr=${replacedValue}`;
    }
    if (fallbackQueryParam === null && value === prStr) {
      fallbackQueryParam = `${hostWithPort}?${key}=<pr>`;
    }
  }
  if (fallbackQueryParam !== null) {
    return fallbackQueryParam;
  }

  // Fallback: normalized host (with port if non-empty)
  return hostWithPort;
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
      capturedPrNumber: prNumber,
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
 * Priority:
 * 1. `manualPrMap[origin]`
 * 2. Enabled `rules` with explicit owner/repo
 * 3. Learned host template match from `learnedRepoMap` or pending discovery metadata
 */
export function matchUrlToPr(
  url: string,
  rules: UrlRule[],
  manualPrMap?: Record<string, PrRef>,
  learnedRepoMap?: Record<string, LearnedRepoEntry>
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
  let firstLearnedMatch: UrlMatchResult | null = null;
  let firstPendingDiscovery: PendingPrDiscovery | null = null;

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

    if (result.capturedPrNumber !== undefined) {
      const hostTemplate = extractPreviewHostTemplate(candidateUrl, result.capturedPrNumber);
      if (hostTemplate) {
        const learned = learnedRepoMap?.[hostTemplate];
        if (learned) {
          const owner = learned.owner.trim();
          const repo = learned.repo.trim();
          if (isValidRepoSegment(owner) && isValidRepoSegment(repo) && !firstLearnedMatch) {
            firstLearnedMatch = {
              pr: {
                owner,
                repo,
                prNumber: result.capturedPrNumber,
              },
              source: 'learned',
              matchedRuleId: rule.id,
              hostTemplate,
            };
          }
        } else if (!firstPendingDiscovery) {
          firstPendingDiscovery = {
            prNumber: result.capturedPrNumber,
            hostTemplate,
            matchedRuleId: rule.id,
          };
        }
      }
    }
  }

  if (firstLearnedMatch) {
    return firstLearnedMatch;
  }

  if (firstPendingDiscovery) {
    return {
      pr: null,
      source: 'none',
      matchedRuleId: firstPendingDiscovery.matchedRuleId,
      hostTemplate: firstPendingDiscovery.hostTemplate,
      pendingDiscovery: firstPendingDiscovery,
    };
  }

  return {
    pr: null,
    source: 'none',
  };
}

const EXCLUDED_HOST_TOKENS = new Set([
  'pr',
  'preview',
  'staging',
  'dev',
  'app',
  'com',
  'net',
  'io',
  'org',
]);

function extractHostnameTokens(previewUrl?: string): string[] {
  if (!previewUrl || !previewUrl.trim()) {
    return [];
  }

  let hostname = '';
  try {
    hostname = new URL(previewUrl).hostname.toLowerCase();
  } catch {
    hostname = previewUrl
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .split(/[/?#:]/)[0] ?? '';
  }

  if (!hostname) {
    return [];
  }

  const unique = new Set<string>();
  for (const token of hostname.split(/[^a-z0-9]+/)) {
    if (token.length < 3) continue;
    if (/^\d+$/.test(token)) continue;
    if (EXCLUDED_HOST_TOKENS.has(token)) continue;
    unique.add(token);
  }
  return Array.from(unique);
}

function candidateStateRank(state: DiscoveredPrCandidate['state']): number {
  switch (state) {
    case 'OPEN':
      return 2;
    case 'MERGED':
      return 1;
    case 'CLOSED':
      return 0;
  }
}

function candidateTimestamp(updatedAt?: string): number {
  if (!updatedAt) return 0;
  const parsed = Date.parse(updatedAt);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function computeHostTokenScore(candidate: DiscoveredPrCandidate, tokens: string[]): number {
  if (tokens.length === 0) return 0;
  const repoLower = candidate.repo.toLowerCase();
  const ownerLower = candidate.owner.toLowerCase();
  let score = 0;
  for (const token of tokens) {
    if (repoLower.includes(token)) {
      score += 2;
    }
    if (ownerLower.includes(token)) {
      score += 1;
    }
  }
  return score;
}

/**
 * Deduplicates and ranks discovered GitHub PR candidates using PR state (`OPEN` strongly preferred),
 * preview hostname token affinity, and recency (`updatedAt`).
 */
export function rankPrCandidates(
  candidates: DiscoveredPrCandidate[],
  previewUrl?: string
): RankedPrCandidatesResult {
  const dedupedMap = new Map<string, DiscoveredPrCandidate>();
  for (const candidate of candidates) {
    const key = `${candidate.owner.toLowerCase()}/${candidate.repo.toLowerCase()}#${candidate.prNumber}`;
    const existing = dedupedMap.get(key);
    if (!existing) {
      dedupedMap.set(key, candidate);
      continue;
    }
    const existingState = candidateStateRank(existing.state);
    const nextState = candidateStateRank(candidate.state);
    if (
      nextState > existingState ||
      (nextState === existingState &&
        candidateTimestamp(candidate.updatedAt) > candidateTimestamp(existing.updatedAt))
    ) {
      dedupedMap.set(key, candidate);
    }
  }

  const uniqueCandidates = Array.from(dedupedMap.values());
  if (uniqueCandidates.length === 0) {
    return { best: null, ambiguous: false, ranked: [] };
  }

  const hostTokens = extractHostnameTokens(previewUrl);
  const scored = uniqueCandidates.map((candidate) => ({
    candidate,
    isOpen: candidate.state === 'OPEN' ? 1 : 0,
    tokenScore: computeHostTokenScore(candidate, hostTokens),
    stateRank: candidateStateRank(candidate.state),
    updatedMs: candidateTimestamp(candidate.updatedAt),
    sortKey: `${candidate.owner}/${candidate.repo}`.toLowerCase(),
  }));

  scored.sort((a, b) => {
    if (a.isOpen !== b.isOpen) return b.isOpen - a.isOpen;
    if (a.tokenScore !== b.tokenScore) return b.tokenScore - a.tokenScore;
    if (a.stateRank !== b.stateRank) return b.stateRank - a.stateRank;
    if (a.updatedMs !== b.updatedMs) return b.updatedMs - a.updatedMs;
    return a.sortKey.localeCompare(b.sortKey);
  });

  const ranked = scored.map((entry) => entry.candidate);

  if (ranked.length === 1) {
    return { best: ranked[0]!, ambiguous: false, ranked };
  }

  const openEntries = scored.filter((entry) => entry.isOpen === 1);
  if (openEntries.length === 1) {
    return { best: openEntries[0]!.candidate, ambiguous: false, ranked };
  }

  const top = scored[0]!;
  const runnerUp = scored[1]!;

  if (top.tokenScore > runnerUp.tokenScore) {
    return { best: top.candidate, ambiguous: false, ranked };
  }

  return { best: null, ambiguous: true, ranked };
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
