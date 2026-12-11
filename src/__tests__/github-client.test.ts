import { describe, expect, it, vi } from 'vitest';
import { GithubApiError, GithubClient } from '../background/github-client';
import { SyncEngine } from '../background/sync-engine';
import {
  PINPR_REPLY_MARKER_PREFIX,
  PINPR_STATUS_MARKER_PREFIX,
  serializePinComment,
  serializeReplyFallbackComment,
  serializeStatusFallbackComment,
} from '../shared/protocol';
import { saveSettings } from '../shared/storage';
import type { PinReply, PinThread, PrRef } from '../shared/types';

const PR: PrRef = { owner: 'mistralai', repo: 'dashboard', prNumber: 71013 };

function makePin(overrides: Partial<PinThread> = {}): PinThread {
  return {
    id: 'pin-101',
    pr: PR,
    status: 'open',
    category: 'design',
    author: 'theophile-wallez',
    createdAt: '2026-12-11T10:00:00.000Z',
    updatedAt: '2026-12-11T10:00:00.000Z',
    body: 'Align badge baseline with table row text',
    replies: [],
    anchor: {
      route: '/members',
      testId: 'member-row-m1',
      cssSelector: '[data-testid="member-row-m1"]',
      xpath: '/html/body/table/tbody/tr[1]',
      tagName: 'tr',
      offsetRatio: { x: 0.25, y: 0.5 },
    },
    context: {
      url: 'https://pr-71013.preview.mistral.ai/members',
      route: '/members',
      viewport: { width: 1440, height: 900, dpr: 2 },
      colorScheme: 'light',
      userAgent: 'Chrome/120',
    },
    ...overrides,
  };
}

function jsonResponse(
  body: unknown,
  init: { status?: number; headers?: Record<string, string> } = {}
): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: {
      'Content-Type': 'application/json',
      ...init.headers,
    },
  });
}

describe('GithubClient', () => {
  it('verifyToken authenticates against /user and returns GithubUser', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        login: 'theophile-wallez',
        name: 'Théophile Wallez',
        avatar_url: 'https://avatars.githubusercontent.com/u/42',
      })
    );

    const client = new GithubClient('ghp_test_token', fetchMock);
    const user = await client.verifyToken();

    expect(user).toEqual({
      login: 'theophile-wallez',
      name: 'Théophile Wallez',
      avatarUrl: 'https://avatars.githubusercontent.com/u/42',
    });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.github.com/user');
    expect((init?.headers as Record<string, string>)['Authorization']).toBe(
      'Bearer ghp_test_token'
    );
  });

  it('listPinComments parses PinPR comments, ignores regular PR comments, and returns etag + rate limit', async () => {
    const pinBody = await serializePinComment(makePin({ id: 'pin-a' }));

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(
        [
          {
            id: 10,
            html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-10',
            body: 'Regular human review comment — should be ignored',
          },
          {
            id: 11,
            html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-11',
            body: pinBody,
          },
        ],
        {
          headers: {
            etag: 'W/"abc123"',
            'x-ratelimit-remaining': '4980',
          },
        }
      )
    );

    const client = new GithubClient('tok', fetchMock);
    const result = await client.listPinComments(PR);

    expect(result.notModified).toBe(false);
    expect(result.etag).toBe('W/"abc123"');
    expect(result.rateLimitRemaining).toBe(4980);
    expect(result.pins).toHaveLength(1);
    expect(result.pins[0]?.id).toBe('pin-a');
    expect(result.pins[0]?.githubCommentId).toBe(11);
  });

  it('listPinComments supports 304 Not Modified conditional ETag caching', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(null, {
        status: 304,
        headers: {
          etag: 'W/"abc123"',
          'x-ratelimit-remaining': '4980',
        },
      })
    );

    const client = new GithubClient('tok', fetchMock);
    const result = await client.listPinComments(PR, 'W/"abc123"');

    expect(result).toEqual({
      notModified: true,
      etag: 'W/"abc123"',
      pins: [],
      rateLimitRemaining: 4980,
    });

    const [, init] = fetchMock.mock.calls[0]!;
    expect((init?.headers as Record<string, string>)['If-None-Match']).toBe('W/"abc123"');
  });

  it('createPinComment POSTs serialized comment and attaches returned comment ID and URL', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(
        {
          id: 9001,
          html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-9001',
          body: 'ok',
        },
        { status: 201 }
      )
    );

    const client = new GithubClient('tok', fetchMock);
    const created = await client.createPinComment(PR, makePin());

    expect(created.githubCommentId).toBe(9001);
    expect(created.githubCommentUrl).toBe(
      'https://github.com/mistralai/dashboard/pull/71013#issuecomment-9001'
    );

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.github.com/repos/mistralai/dashboard/issues/71013/comments');
    expect(init?.method).toBe('POST');
    const parsedPayload = JSON.parse(String(init?.body)) as { body: string };
    expect(parsedPayload.body).toContain('<!-- calque:v1');
  });

  it('updatePinComment performs optimistic fetch-and-merge before PATCHing', async () => {
    const remoteLatest = makePin({
      id: 'pin-101',
      replies: [
        {
          id: 'remote-r1',
          author: 'bob',
          body: 'Remote reply added by teammate',
          createdAt: '2026-12-11T10:05:00.000Z',
        },
      ],
    });
    const remoteMarkdown = await serializePinComment(remoteLatest);

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({
          id: 9001,
          html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-9001',
          body: remoteMarkdown,
        })
      )
      .mockResolvedValueOnce(
        jsonResponse({
          id: 9001,
          html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-9001',
          body: 'patched',
        })
      );

    const client = new GithubClient('tok', fetchMock);
    const updated = await client.updatePinComment(PR, 9001, (latest) => ({
      ...latest,
      status: 'resolved',
      resolvedBy: 'alice',
    }));

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe('GET');
    expect(fetchMock.mock.calls[1]?.[1]?.method).toBe('PATCH');
    expect(updated.status).toBe('resolved');
    expect(updated.replies).toHaveLength(1);
    expect(updated.replies[0]?.id).toBe('remote-r1');

    const patchBody = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)) as { body: string };
    expect(patchBody.body).toContain('Remote reply added by teammate');
    expect(patchBody.body).toContain('Resolved');
  });

  it('deletePinComment sends DELETE to the comment endpoint', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
    const client = new GithubClient('tok', fetchMock);

    await client.deletePinComment(PR, 9001);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      'https://api.github.com/repos/mistralai/dashboard/issues/comments/9001'
    );
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe('DELETE');
  });

  it('throws GithubApiError with status, message, and rateLimitRemaining on API failure', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () =>
      jsonResponse(
        { message: 'Bad credentials' },
        {
          status: 401,
          headers: { 'x-ratelimit-remaining': '0' },
        }
      )
    );

    const client = new GithubClient('bad-token', fetchMock);

    await expect(client.verifyToken()).rejects.toThrow(GithubApiError);
    try {
      await client.verifyToken();
      expect.unreachable('Expected verifyToken to throw GithubApiError');
    } catch (err) {
      expect(err).toBeInstanceOf(GithubApiError);
      const apiErr = err as GithubApiError;
      expect(apiErr.status).toBe(401);
      expect(apiErr.message).toBe('Bad credentials');
      expect(apiErr.rateLimitRemaining).toBe(0);
    }
  });

  it('listPinComments folds pinpr:reply-to and pinpr:status-for fallback comments', async () => {
    const parentBody = await serializePinComment(
      makePin({
        id: 'pin-collab',
        authorAvatar: undefined,
        updatedAt: '2026-12-11T10:00:00.000Z',
      })
    );
    const reply: PinReply = {
      id: 'reply-fb-1',
      author: 'designer-camille',
      body: 'Looks better, one more tweak on hover',
      createdAt: '2026-12-11T10:10:00.000Z',
    };
    const replyBody = serializeReplyFallbackComment('pin-collab', reply);
    const statusBody = serializeStatusFallbackComment({
      pinId: 'pin-collab',
      status: 'fixed',
      actor: 'dev-lucas',
      updatedAt: '2026-12-11T10:20:00.000Z',
      commitSha: '9f8e7d6',
    });

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse([
        {
          id: 501,
          html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-501',
          body: parentBody,
          user: {
            login: 'theophile-wallez',
            avatar_url: 'https://avatars.githubusercontent.com/u/100',
          },
        },
        {
          id: 502,
          html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-502',
          body: replyBody,
          user: {
            login: 'designer-camille',
            avatar_url: 'https://avatars.githubusercontent.com/u/200',
          },
        },
        {
          id: 503,
          html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-503',
          body: statusBody,
          user: {
            login: 'dev-lucas',
            avatar_url: 'https://avatars.githubusercontent.com/u/300',
          },
        },
      ])
    );

    const client = new GithubClient('tok', fetchMock);
    const result = await client.listPinComments(PR);

    expect(result.pins).toHaveLength(1);
    const pin = result.pins[0]!;
    expect(pin.id).toBe('pin-collab');
    expect(pin.authorAvatar).toBe('https://avatars.githubusercontent.com/u/100');
    expect(pin.replies).toHaveLength(1);
    expect(pin.replies[0]?.id).toBe('reply-fb-1');
    expect(pin.replies[0]?.authorAvatar).toBe('https://avatars.githubusercontent.com/u/200');
    expect(pin.status).toBe('fixed');
    expect(pin.fixedBy).toBe('dev-lucas');
    expect(pin.fixedCommitSha).toBe('9f8e7d6');
  });
});

describe('SyncEngine 403 fallback', () => {
  it('falls back to posting a pinpr:reply-to comment on HTTP 403 during replyPin', async () => {
    await saveSettings({ githubToken: 'ghp_sync_test' });

    const originalPin = makePin({ id: 'pin-403-reply', githubCommentId: 777 });
    const serializedParent = await serializePinComment(originalPin);

    const fetchMock = vi
      .fn<typeof fetch>()
      // 0. Cold-start cache hydration (GET list comments)
      .mockResolvedValueOnce(
        jsonResponse([
          {
            id: 777,
            html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-777',
            body: serializedParent,
            user: { login: 'alice' },
          },
        ])
      )
      // 1. GET single comment inside updatePinComment
      .mockResolvedValueOnce(
        jsonResponse({
          id: 777,
          html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-777',
          body: serializedParent,
        })
      )
      // 2. PATCH fails with 403 Forbidden (collaborator cannot edit original author's comment)
      .mockResolvedValueOnce(
        jsonResponse({ message: 'Resource not accessible by integration' }, { status: 403 })
      )
      // 3. Fallback POST creates a standalone pinpr:reply-to comment
      .mockResolvedValueOnce(
        jsonResponse(
          {
            id: 778,
            html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-778',
            body: 'fallback',
          },
          { status: 201 }
        )
      );

    const broadcasts: Array<{ pins: PinThread[] }> = [];
    const engine = new SyncEngine({
      fetchImpl: fetchMock,
      broadcaster: async (msg) => {
        broadcasts.push({ pins: msg.pins });
      },
    });

    const reply: PinReply = {
      id: 'rep-403',
      author: 'collaborator-bob',
      body: 'Replying without edit permission',
      createdAt: '2026-12-11T11:00:00.000Z',
    };

    const result = await engine.replyPin(PR, 'pin-403-reply', reply, 777);

    expect(result.usedFallback).toBe(true);
    expect(result.pin.replies).toHaveLength(1);
    expect(result.pin.replies[0]?.id).toBe('rep-403');
    expect(broadcasts.length).toBeGreaterThanOrEqual(1);

    expect(fetchMock).toHaveBeenCalledTimes(4);
    const [postUrl, postInit] = fetchMock.mock.calls[3]!;
    expect(postUrl).toBe('https://api.github.com/repos/mistralai/dashboard/issues/71013/comments');
    expect(postInit?.method).toBe('POST');
    const postPayload = JSON.parse(String(postInit?.body)) as { body: string };
    expect(postPayload.body).toContain(`${PINPR_REPLY_MARKER_PREFIX}pin-403-reply`);
    expect(postPayload.body).toContain('Replying without edit permission');
  });

  it('falls back to posting a pinpr:status-for comment on HTTP 403 during setPinStatus', async () => {
    await saveSettings({ githubToken: 'ghp_sync_test' });

    const originalPin = makePin({ id: 'pin-403-status', githubCommentId: 888 });
    const serializedParent = await serializePinComment(originalPin);

    const fetchMock = vi
      .fn<typeof fetch>()
      // 0. Cold-start cache hydration (GET list comments)
      .mockResolvedValueOnce(
        jsonResponse([
          {
            id: 888,
            html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-888',
            body: serializedParent,
            user: { login: 'alice' },
          },
        ])
      )
      // 1. GET single comment inside updatePinComment
      .mockResolvedValueOnce(
        jsonResponse({
          id: 888,
          html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-888',
          body: serializedParent,
        })
      )
      // 2. PATCH fails with 403 Forbidden
      .mockResolvedValueOnce(jsonResponse({ message: 'Forbidden' }, { status: 403 }))
      // 3. Fallback POST creates a standalone pinpr:status-for comment
      .mockResolvedValueOnce(
        jsonResponse(
          {
            id: 889,
            html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-889',
            body: 'fallback',
          },
          { status: 201 }
        )
      );

    const broadcasts: Array<{ pins: PinThread[] }> = [];
    const engine = new SyncEngine({
      fetchImpl: fetchMock,
      broadcaster: async (msg) => {
        broadcasts.push({ pins: msg.pins });
      },
    });

    const result = await engine.setPinStatus(
      PR,
      'pin-403-status',
      'fixed',
      'dev-lucas',
      888,
      'abc1234'
    );

    expect(result.usedFallback).toBe(true);
    expect(result.pin.status).toBe('fixed');
    expect(result.pin.fixedBy).toBe('dev-lucas');
    expect(result.pin.fixedCommitSha).toBe('abc1234');
    expect(broadcasts.length).toBeGreaterThanOrEqual(1);

    expect(fetchMock).toHaveBeenCalledTimes(4);
    const [postUrl, postInit] = fetchMock.mock.calls[3]!;
    expect(postUrl).toBe('https://api.github.com/repos/mistralai/dashboard/issues/71013/comments');
    expect(postInit?.method).toBe('POST');
    const postPayload = JSON.parse(String(postInit?.body)) as { body: string };
    expect(postPayload.body).toContain(`${PINPR_STATUS_MARKER_PREFIX}pin-403-status`);
    expect(postPayload.body).toContain('abc1234');
    expect(postPayload.body).toContain('dev-lucas');
  });
});
