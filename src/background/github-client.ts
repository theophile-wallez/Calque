import {
  foldPinComments,
  parsePinComment,
  serializePinComment,
  serializeReplyFallbackComment,
  serializeStatusFallbackComment,
  type PinStatusFallbackPatch,
} from '../shared/protocol';
import type {
  GithubUser,
  PinReply,
  PinThread,
  PrChangedFile,
  PrFileStatus,
  PrRef,
} from '../shared/types';

const GITHUB_API_BASE = 'https://api.github.com';
const GITHUB_WEB_ORIGIN = 'https://github.com';
const GITHUB_API_VERSION = '2022-11-28';
const MAX_COMMENT_PAGES = 10;
const MAX_PR_FILE_PAGES = 3;

export class GithubApiError extends Error {
  override readonly name = 'GithubApiError';
  readonly status: number;
  readonly rateLimitRemaining?: number;
  readonly method?: string;

  constructor(status: number, message: string, rateLimitRemaining?: number, method?: string) {
    super(message);
    this.status = status;
    if (rateLimitRemaining !== undefined) {
      this.rateLimitRemaining = rateLimitRemaining;
    }
    if (method !== undefined) {
      this.method = method;
    }
    Object.setPrototypeOf(this, GithubApiError.prototype);
  }
}

export function isPatchForbidden(err: unknown): boolean {
  return (
    err instanceof GithubApiError &&
    err.status === 403 &&
    err.method === 'PATCH' &&
    err.rateLimitRemaining !== 0 &&
    !/rate limit|abuse/i.test(err.message)
  );
}

interface GithubCommentDto {
  id: number;
  html_url: string;
  body: string | null;
  user?: {
    login?: string;
    avatar_url?: string;
  } | null;
}

interface GithubUserDto {
  login: string;
  name?: string | null;
  avatar_url: string;
}

interface GithubPrFileDto {
  filename?: unknown;
  previous_filename?: unknown;
  status?: unknown;
  additions?: unknown;
  deletions?: unknown;
  changes?: unknown;
  patch?: unknown;
  blob_url?: unknown;
}

const VALID_PR_FILE_STATUSES = new Set<PrFileStatus>([
  'added',
  'modified',
  'removed',
  'renamed',
  'copied',
  'changed',
]);

function normalizePrFileStatus(raw: unknown): PrFileStatus {
  if (typeof raw === 'string' && VALID_PR_FILE_STATUSES.has(raw as PrFileStatus)) {
    return raw as PrFileStatus;
  }
  return 'modified';
}

function sanitizeGithubBlobUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw.trim().length === 0) return undefined;
  try {
    const parsed = new URL(raw);
    if (parsed.origin !== GITHUB_WEB_ORIGIN) {
      return undefined;
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
}

export interface ListPinCommentsResult {
  notModified: boolean;
  etag?: string;
  pins: PinThread[];
  rateLimitRemaining?: number;
  hasNextPage?: boolean;
}

function parseRateLimit(headers: Headers): number | undefined {
  const raw = headers.get('x-ratelimit-remaining');
  if (raw === null) return undefined;
  const parsed = Number.parseInt(raw, 10);
  return Number.isNaN(parsed) ? undefined : parsed;
}

function parseNextLink(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  const match = /<([^>]+)>;\s*rel="next"/i.exec(linkHeader);
  const candidate = match?.[1];
  if (!candidate) return null;
  try {
    const parsed = new URL(candidate);
    if (parsed.origin !== GITHUB_API_BASE) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

async function readErrorMessage(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { message?: unknown };
    if (typeof data.message === 'string' && data.message.trim().length > 0) {
      return data.message;
    }
  } catch {
    // Ignore JSON parse failures on non-JSON error bodies.
  }
  return response.statusText || `GitHub API error (${response.status})`;
}

export class GithubClient {
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;

  constructor(token: string, fetchImpl?: typeof fetch) {
    this.token = token;
    this.fetchImpl = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  private buildHeaders(extra?: Record<string, string>): Record<string, string> {
    return {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${this.token}`,
      'X-GitHub-Api-Version': GITHUB_API_VERSION,
      ...extra,
    };
  }

  private async request(
    url: string,
    init: RequestInit & { allowNotModified?: boolean } = {}
  ): Promise<Response> {
    const { allowNotModified = false, headers, ...rest } = init;
    const method = (rest.method ?? 'GET').toUpperCase();
    const response = await this.fetchImpl(url, {
      ...rest,
      headers: this.buildHeaders(headers as Record<string, string> | undefined),
    });

    if (response.ok || (allowNotModified && response.status === 304)) {
      return response;
    }

    const rateLimitRemaining = parseRateLimit(response.headers);
    const message = await readErrorMessage(response);
    throw new GithubApiError(response.status, message, rateLimitRemaining, method);
  }

  private repoPath(pr: PrRef): string {
    return `${GITHUB_API_BASE}/repos/${encodeURIComponent(pr.owner)}/${encodeURIComponent(pr.repo)}`;
  }

  async verifyToken(): Promise<GithubUser> {
    const response = await this.request(`${GITHUB_API_BASE}/user`, { method: 'GET' });
    const data = (await response.json()) as GithubUserDto;
    const user: GithubUser = {
      login: data.login,
      avatarUrl: data.avatar_url,
    };
    if (typeof data.name === 'string' && data.name.length > 0) {
      user.name = data.name;
    }
    return user;
  }

  async listPinComments(pr: PrRef, etag?: string): Promise<ListPinCommentsResult> {
    const firstUrl = `${this.repoPath(pr)}/issues/${pr.prNumber}/comments?per_page=100`;
    let nextUrl: string | null = firstUrl;
    let page = 0;
    let responseEtag: string | undefined;
    let rateLimitRemaining: number | undefined;
    let hasNextPage = false;
    const allComments: GithubCommentDto[] = [];

    while (nextUrl && page < MAX_COMMENT_PAGES) {
      const headers: Record<string, string> = {};
      if (page === 0 && etag) {
        headers['If-None-Match'] = etag;
      }

      const response = await this.request(nextUrl, {
        method: 'GET',
        headers,
        allowNotModified: page === 0 && Boolean(etag),
      });

      const pageRateLimit = parseRateLimit(response.headers);
      if (pageRateLimit !== undefined) {
        rateLimitRemaining = pageRateLimit;
      }

      if (page === 0) {
        const headerEtag = response.headers.get('etag');
        responseEtag = headerEtag ?? etag;

        if (response.status === 304) {
          return {
            notModified: true,
            ...(responseEtag !== undefined ? { etag: responseEtag } : {}),
            pins: [],
            ...(rateLimitRemaining !== undefined ? { rateLimitRemaining } : {}),
          };
        }
      }

      const pageComments = (await response.json()) as GithubCommentDto[];
      if (Array.isArray(pageComments)) {
        allComments.push(...pageComments);
      }

      const pageNextUrl = parseNextLink(response.headers.get('link'));
      if (pageNextUrl) {
        hasNextPage = true;
      }
      nextUrl = pageNextUrl;
      page += 1;
    }

    const pins = await foldPinComments(allComments, pr);

    return {
      notModified: false,
      ...(responseEtag !== undefined ? { etag: responseEtag } : {}),
      pins,
      ...(rateLimitRemaining !== undefined ? { rateLimitRemaining } : {}),
      hasNextPage,
    };
  }

  async createPinComment(
    pr: PrRef,
    pin: Omit<PinThread, 'githubCommentId' | 'githubCommentUrl'>
  ): Promise<PinThread> {
    const pinWithPr: PinThread = { ...pin, pr };
    const body = await serializePinComment(pinWithPr);

    const response = await this.request(
      `${this.repoPath(pr)}/issues/${pr.prNumber}/comments`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body }),
      }
    );

    const created = (await response.json()) as GithubCommentDto;
    return {
      ...pinWithPr,
      githubCommentId: created.id,
      githubCommentUrl: created.html_url,
    };
  }

  async createReplyFallbackComment(pr: PrRef, pinId: string, reply: PinReply): Promise<void> {
    const body = serializeReplyFallbackComment(pinId, reply);
    await this.request(`${this.repoPath(pr)}/issues/${pr.prNumber}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body }),
    });
  }

  async createStatusFallbackComment(pr: PrRef, patch: PinStatusFallbackPatch): Promise<void> {
    const body = serializeStatusFallbackComment(patch);
    await this.request(`${this.repoPath(pr)}/issues/${pr.prNumber}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body }),
    });
  }

  async getSinglePinComment(pr: PrRef, commentId: number): Promise<PinThread | null> {
    let response: Response;
    try {
      response = await this.request(
        `${this.repoPath(pr)}/issues/comments/${commentId}`,
        { method: 'GET' }
      );
    } catch (err) {
      if (err instanceof GithubApiError && err.status === 404) {
        return null;
      }
      throw err;
    }

    const data = (await response.json()) as GithubCommentDto;
    const author =
      typeof data.user?.login === 'string' && data.user.login.trim().length > 0
        ? data.user.login.trim()
        : undefined;
    const avatarUrl =
      typeof data.user?.avatar_url === 'string' && data.user.avatar_url.length > 0
        ? data.user.avatar_url
        : undefined;
    return parsePinComment(data.body ?? '', {
      githubCommentId: data.id,
      githubCommentUrl: data.html_url,
      pr,
      ...(author !== undefined ? { author } : {}),
      ...(avatarUrl !== undefined ? { authorAvatar: avatarUrl } : {}),
    });
  }

  async updatePinComment(
    pr: PrRef,
    commentId: number,
    updater: (latest: PinThread) => PinThread
  ): Promise<PinThread> {
    const latest = await this.getSinglePinComment(pr, commentId);
    if (!latest) {
      throw new GithubApiError(
        404,
        `Calque comment ${commentId} was not found or is no longer a valid Calque thread`
      );
    }

    const updated: PinThread = {
      ...updater(latest),
      pr,
      githubCommentId: commentId,
      ...(latest.githubCommentUrl !== undefined
        ? { githubCommentUrl: latest.githubCommentUrl }
        : {}),
    };

    const body = await serializePinComment(updated);

    const response = await this.request(
      `${this.repoPath(pr)}/issues/comments/${commentId}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body }),
      }
    );

    const patched = (await response.json()) as GithubCommentDto;
    return {
      ...updated,
      githubCommentId: patched.id ?? commentId,
      githubCommentUrl: patched.html_url ?? updated.githubCommentUrl,
    };
  }

  async deletePinComment(pr: PrRef, commentId: number): Promise<void> {
    await this.request(`${this.repoPath(pr)}/issues/comments/${commentId}`, {
      method: 'DELETE',
    });
  }

  async listPrFiles(pr: PrRef): Promise<{ files: PrChangedFile[]; truncated: boolean }> {
    const firstUrl = `${this.repoPath(pr)}/pulls/${pr.prNumber}/files?per_page=100`;
    let nextUrl: string | null = firstUrl;
    let page = 0;
    let truncated = false;
    const files: PrChangedFile[] = [];

    while (nextUrl && page < MAX_PR_FILE_PAGES) {
      const response = await this.request(nextUrl, { method: 'GET' });
      const pageItems = (await response.json()) as GithubPrFileDto[];
      if (Array.isArray(pageItems)) {
        for (const item of pageItems) {
          if (typeof item.filename !== 'string' || item.filename.trim().length === 0) {
            continue;
          }
          const blobUrl = sanitizeGithubBlobUrl(item.blob_url);
          const mapped: PrChangedFile = {
            filename: item.filename,
            status: normalizePrFileStatus(item.status),
            additions: typeof item.additions === 'number' ? item.additions : 0,
            deletions: typeof item.deletions === 'number' ? item.deletions : 0,
            changes: typeof item.changes === 'number' ? item.changes : 0,
            ...(typeof item.previous_filename === 'string' && item.previous_filename.length > 0
              ? { previousFilename: item.previous_filename }
              : {}),
            ...(typeof item.patch === 'string' ? { patch: item.patch } : {}),
            ...(blobUrl !== undefined ? { blobUrl } : {}),
          };
          files.push(mapped);
        }
      }

      page += 1;
      const pageNextUrl = parseNextLink(response.headers.get('link'));
      if (pageNextUrl && page >= MAX_PR_FILE_PAGES) {
        truncated = true;
        break;
      }
      nextUrl = pageNextUrl;
    }

    return { files, truncated };
  }
}
