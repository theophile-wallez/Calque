import { describe, expect, it } from 'vitest';
import {
  buildIdeUrl,
  buildLinearPrefillUrl,
  buildPinDeepLink,
  CALQUE_MARKER_END,
  CALQUE_MARKER_START,
  CALQUE_REPLY_MARKER_PREFIX,
  CALQUE_STATUS_MARKER_PREFIX,
  extractPinIdFromHash,
  foldPinComments,
  formatAllPinsForAiAgent,
  formatPinForAiAgent,
  mergePinReply,
  parseFallbackComment,
  parsePinComment,
  PINPR_MARKER_END,
  PINPR_MARKER_START,
  PINPR_REPLY_MARKER_PREFIX,
  PINPR_STATUS_MARKER_PREFIX,
  serializePinComment,
  serializeReplyFallbackComment,
  serializeStatusFallbackComment,
} from '../shared/protocol';
import type { MotionClip, PinReply, PinThread, PrRef } from '../shared/types';

function makeSamplePin(overrides: Partial<PinThread> = {}): PinThread {
  const pr: PrRef = { owner: 'mistralai', repo: 'dashboard', prNumber: 71013 };
  return {
    id: 'pin-uuid-001',
    pr,
    status: 'open',
    category: 'design',
    author: 'alice',
    authorAvatar: 'https://avatars.githubusercontent.com/u/1?v=4',
    createdAt: '2026-12-10T10:00:00.000Z',
    updatedAt: '2026-12-10T10:00:00.000Z',
    body: 'Increase button padding and check arrow --> transition <!-- comment test -->',
    replies: [
      {
        id: 'rep-1',
        author: 'bob',
        body: 'Good catch --> will bump to 12px!',
        createdAt: '2026-12-10T10:15:00.000Z',
      },
    ],
    anchor: {
      route: '/members',
      testId: 'invite-member-btn',
      id: 'open-invite-modal-btn',
      role: 'button',
      ariaLabel: 'Invite workspace member',
      cssSelector: '[data-testid="invite-member-btn"]',
      xpath: '//*[@id="open-invite-modal-btn"]',
      tagName: 'button',
      textSnippet: '+ Invite member',
      reactComponent: 'MembersPage > PageHeader > Button',
      offsetRatio: { x: 0.5, y: 0.4 },
    },
    context: {
      url: 'https://pr-71013.preview.mistral.ai/members',
      route: '/members',
      viewport: { width: 1440, height: 900, dpr: 2 },
      colorScheme: 'dark',
      userAgent: 'Chrome/120',
      commitSha: 'a7f3c92',
      elementStyles: {
        width: 148,
        height: 36,
        fontFamily: 'Inter, sans-serif',
        fontSize: '13px',
        fontWeight: '600',
        lineHeight: '20px',
        color: 'rgb(255, 255, 255)',
        backgroundColor: 'rgb(250, 82, 15)',
        borderRadius: '6px',
        padding: '8px 14px',
        margin: '0px',
        gap: '7px',
        classes: ['btn', 'btn-primary'],
        cssVariables: { '--accent-primary': '#fa520f' },
      },
    },
    replaySteps: [
      {
        t: 0,
        type: 'click',
        label: 'Click "Members"',
        target: {
          testId: 'nav-members',
          cssSelector: '[data-testid="nav-members"]',
          tagName: 'button',
        },
      },
      {
        t: 420,
        type: 'click',
        label: 'Click "+ Invite member"',
        target: {
          testId: 'invite-member-btn',
          cssSelector: '[data-testid="invite-member-btn"]',
          tagName: 'button',
        },
      },
    ],
    ...overrides,
  };
}

const sampleMotionClip: MotionClip = {
  durationMs: 1200,
  viewport: { width: 1440, height: 900 },
  avgFps: 44,
  minFps: 19,
  droppedFrames: 5,
  maxFrameMs: 52.4,
  frameDeltas: [16.6, 16.7, 48.2, 52.4, 46.1, 16.8],
  mutationBursts: [{ t: 120, count: 14 }],
  pointer: [
    { t: 0, x: 0.25, y: 0.3 },
    { t: 110, x: 0.28, y: 0.32, click: true },
  ],
  trackedLabel: 'role-menu-m1',
  trackedBoxes: [
    { t: 0, x: 200, y: 120, w: 210, h: 140, opacity: 0 },
    { t: 160, x: 200, y: 126, w: 210, h: 140, opacity: 1 },
  ],
};

describe('protocol', () => {
  it('round-trips a full PinThread including replies, replaySteps, compressed motionClip, and --> sequences', async () => {
    const original = makeSamplePin({ motionClip: sampleMotionClip });

    const markdown = await serializePinComment(original);

    expect(markdown).toContain(CALQUE_MARKER_START);
    expect(markdown).toContain('<!-- calque:v1');
    expect(markdown).toContain(CALQUE_MARKER_END);
    expect(PINPR_MARKER_START).toBe(CALQUE_MARKER_START);
    expect(PINPR_MARKER_END).toBe(CALQUE_MARKER_END);
    expect(PINPR_REPLY_MARKER_PREFIX).toBe(CALQUE_REPLY_MARKER_PREFIX);
    expect(PINPR_STATUS_MARKER_PREFIX).toBe(CALQUE_STATUS_MARKER_PREFIX);
    expect(markdown).toContain('Reproduction steps (2)');
    expect(markdown).toContain('Motion profile:');
    expect(markdown).toContain('5 dropped frames');
    expect(markdown).toContain('### Replies');
    expect(markdown).toContain('@bob');

    // Ensure the raw `-->` inside the user body never breaks the hidden HTML comment marker
    const markerStart = markdown.lastIndexOf(PINPR_MARKER_START);
    const hiddenBlock = markdown.slice(markerStart);
    expect(hiddenBlock.indexOf(PINPR_MARKER_END)).toBe(hiddenBlock.length - PINPR_MARKER_END.length);

    const parsed = await parsePinComment(markdown, {
      githubCommentId: 55501,
      githubCommentUrl: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-55501',
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.id).toBe(original.id);
    expect(parsed?.body).toBe(original.body);
    expect(parsed?.replies).toEqual(original.replies);
    expect(parsed?.replaySteps).toEqual(original.replaySteps);
    expect(parsed?.motionClip).toEqual(sampleMotionClip);
    expect(parsed?.githubCommentId).toBe(55501);
    expect(parsed?.githubCommentUrl).toBe(
      'https://github.com/mistralai/dashboard/pull/71013#issuecomment-55501'
    );
  });

  it('round-trips MotionClip.actions through serializePinComment and parsePinComment', async () => {
    const clipWithActions: MotionClip = {
      ...sampleMotionClip,
      actions: [
        {
          t: 420,
          type: 'click',
          label: 'Click "Workspaces"',
          target: {
            role: 'tab',
            ariaLabel: 'Workspaces',
            cssSelector: '[role="tab"]',
            tagName: 'button',
          },
        },
      ],
    };
    const original = makeSamplePin({ motionClip: clipWithActions });
    const markdown = await serializePinComment(original);
    expect(markdown).toContain('1 action');
    const parsed = await parsePinComment(markdown);
    expect(parsed?.motionClip?.actions).toEqual(clipWithActions.actions);
  });

  it('ignores normal non-PinPR GitHub comments and malformed payloads', async () => {
    expect(await parsePinComment('LGTM! Ship it.')).toBeNull();
    expect(await parsePinComment('')).toBeNull();
    expect(await parsePinComment(`${PINPR_MARKER_START}\n{broken json\n${PINPR_MARKER_END}`)).toBeNull();
    expect(
      await parsePinComment(`${PINPR_MARKER_START}\n{"id":"","status":"open"}\n${PINPR_MARKER_END}`)
    ).toBeNull();
  });

  describe('mergePinReply', () => {
    it('appends new replies, orders chronologically, and stays idempotent on duplicate reply IDs', () => {
      const base = makeSamplePin({
        replies: [
          {
            id: 'r2',
            author: 'bob',
            body: 'Second reply',
            createdAt: '2026-12-10T10:20:00.000Z',
          },
        ],
      });

      const earlierReply: PinReply = {
        id: 'r1',
        author: 'claire',
        body: 'Earlier reply arriving late',
        createdAt: '2026-12-10T10:10:00.000Z',
      };

      const merged = mergePinReply(base, earlierReply);
      expect(merged.replies.map((r) => r.id)).toEqual(['r1', 'r2']);

      // Re-applying same reply ID is idempotent
      const mergedAgain = mergePinReply(merged, earlierReply);
      expect(mergedAgain.replies).toHaveLength(2);
      expect(mergedAgain.replies.map((r) => r.id)).toEqual(['r1', 'r2']);

      const latestReply: PinReply = {
        id: 'r3',
        author: 'alice',
        body: 'Latest follow-up',
        createdAt: '2026-12-10T11:00:00.000Z',
      };
      const withLatest = mergePinReply(mergedAgain, latestReply);
      expect(withLatest.replies.map((r) => r.id)).toEqual(['r1', 'r2', 'r3']);
      expect(withLatest.updatedAt).toBe('2026-12-10T11:00:00.000Z');
    });
  });

  describe('AI agent formatting', () => {
    it('formats a single pin with context, styles, replay steps, and motion metrics', () => {
      const pin = makeSamplePin({
        motionClip: sampleMotionClip,
        githubCommentUrl: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-1',
      });
      const prompt = formatPinForAiAgent(pin);

      expect(prompt).toContain('[Open · Design]');
      expect(prompt).toContain('MembersPage > PageHeader > Button');
      expect(prompt).toContain('`--accent-primary: #fa520f`');
      expect(prompt).toContain('**Reproduction Steps**');
      expect(prompt).toContain('**Motion / Frame-Drop Metrics**');
      expect(prompt).toContain('Dropped frames (>25ms): 5');
      expect(prompt).toContain('Commit: `a7f3c92`');
    });

    it('formats all pins for a PR placing open pins ahead of resolved pins', () => {
      const pr: PrRef = { owner: 'mistralai', repo: 'dashboard', prNumber: 71013 };
      const resolvedPin = makeSamplePin({
        id: 'pin-resolved',
        status: 'resolved',
        resolvedBy: 'bob',
        body: 'Already fixed',
        createdAt: '2026-12-10T09:00:00.000Z',
      });
      const openPin = makeSamplePin({
        id: 'pin-open',
        status: 'open',
        body: 'Still open issue',
        createdAt: '2026-12-10T11:00:00.000Z',
      });

      const report = formatAllPinsForAiAgent([resolvedPin, openPin], pr);
      expect(report).toContain('# Calque Design Review Feedback — mistralai/dashboard#71013');
      expect(report).toContain('Total pins: 2 (1 open, 1 resolved)');
      expect(report.indexOf('Still open issue')).toBeLessThan(report.indexOf('Already fixed'));

      const emptyReport = formatAllPinsForAiAgent([], pr);
      expect(emptyReport).toContain('No pins recorded for this PR');
    });
  });

  describe('v0.2 3-state workflow, fallback folding, and deep links', () => {
    it('round-trips open -> fixed -> resolved metadata including commit SHA and Linear issue', async () => {
      const fixedPin = makeSamplePin({
        id: 'pin-3state',
        status: 'fixed',
        fixedBy: 'dev-bob',
        fixedAt: '2026-12-10T12:00:00.000Z',
        fixedCommitSha: 'a7f3c92deadbeef',
        linearIssue: {
          identifier: 'IAM-4215',
          url: 'https://linear.app/mistral-ai/issue/IAM-4215',
          title: '[Design] Increase button padding',
        },
      });

      const fixedMd = await serializePinComment(fixedPin);
      expect(fixedMd).toContain('Fixed · to verify');
      expect(fixedMd).toContain('`a7f3c92`');
      expect(fixedMd).toContain('IAM-4215');

      const parsedFixed = await parsePinComment(fixedMd);
      expect(parsedFixed?.status).toBe('fixed');
      expect(parsedFixed?.fixedBy).toBe('dev-bob');
      expect(parsedFixed?.fixedAt).toBe('2026-12-10T12:00:00.000Z');
      expect(parsedFixed?.fixedCommitSha).toBe('a7f3c92deadbeef');
      expect(parsedFixed?.linearIssue).toEqual(fixedPin.linearIssue);

      const resolvedPin: PinThread = {
        ...fixedPin,
        status: 'resolved',
        resolvedBy: 'alice',
        resolvedAt: '2026-12-10T13:00:00.000Z',
        updatedAt: '2026-12-10T13:00:00.000Z',
      };
      const resolvedMd = await serializePinComment(resolvedPin);
      const parsedResolved = await parsePinComment(resolvedMd);
      expect(parsedResolved?.status).toBe('resolved');
      expect(parsedResolved?.fixedBy).toBe('dev-bob');
      expect(parsedResolved?.resolvedBy).toBe('alice');

      // AI agent prompt orders open -> fixed -> resolved and includes breakdown
      const pr: PrRef = { owner: 'mistralai', repo: 'dashboard', prNumber: 71013 };
      const openPin = makeSamplePin({ id: 'pin-open', status: 'open', body: 'Open item' });
      const report = formatAllPinsForAiAgent([resolvedPin, fixedPin, openPin], pr);
      expect(report).toContain('Total pins: 3 (1 open, 1 fixed, 1 resolved)');
      expect(report.indexOf('Open item')).toBeLessThan(report.indexOf('[Fixed · to verify (a7f3c92)'));
      expect(report.indexOf('[Fixed · to verify (a7f3c92)')).toBeLessThan(
        report.indexOf('[Resolved · Design]')
      );
    });

    it('serializes, parses, and folds reply/status fallback comments with linearIssue and avatar backfill', async () => {
      const parentPin = makeSamplePin({
        id: 'pin-fold-1',
        authorAvatar: undefined,
        replies: [],
        updatedAt: '2026-12-10T10:00:00.000Z',
      });
      const parentMd = await serializePinComment(parentPin);

      const fallbackReply: PinReply = {
        id: 'fb-rep-1',
        author: 'bob',
        body: 'Working on it --> fixing spacing now',
        createdAt: '2026-12-10T10:30:00.000Z',
      };
      const replyFallbackMd = serializeReplyFallbackComment(parentPin.id, fallbackReply);
      expect(replyFallbackMd).toContain(`${PINPR_REPLY_MARKER_PREFIX}${parentPin.id}`);

      const parsedReplyFallback = parseFallbackComment(replyFallbackMd);
      expect(parsedReplyFallback).toEqual({
        kind: 'reply',
        pinId: parentPin.id,
        reply: fallbackReply,
      });

      const statusFixedMd = serializeStatusFallbackComment({
        pinId: parentPin.id,
        status: 'fixed',
        actor: 'bob',
        updatedAt: '2026-12-10T11:00:00.000Z',
        commitSha: 'c4e91b2',
      });
      expect(statusFixedMd).toContain(`${PINPR_STATUS_MARKER_PREFIX}${parentPin.id}`);

      const linearPatchMd = serializeStatusFallbackComment({
        pinId: parentPin.id,
        actor: 'alice',
        updatedAt: '2026-12-10T11:05:00.000Z',
        linearIssue: {
          identifier: 'IAM-5001',
          url: 'https://linear.app/mistral-ai/issue/IAM-5001',
          title: 'Follow-up spacing tweak',
        },
      });

      const statusResolvedMd = serializeStatusFallbackComment({
        pinId: parentPin.id,
        status: 'resolved',
        actor: 'alice',
        updatedAt: '2026-12-10T12:00:00.000Z',
      });

      const parsedStatus = parseFallbackComment(statusFixedMd);
      expect(parsedStatus).toEqual({
        kind: 'status',
        patch: {
          pinId: parentPin.id,
          status: 'fixed',
          actor: 'bob',
          updatedAt: '2026-12-10T11:00:00.000Z',
          commitSha: 'c4e91b2',
        },
      });
      expect(parseFallbackComment('Normal PR comment')).toBeNull();

      // Feed out-of-order comments to verify chronological folding & avatar backfill
      const folded = await foldPinComments(
        [
          {
            id: 204,
            html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-204',
            body: statusResolvedMd,
            user: { login: 'alice', avatar_url: 'https://avatars.githubusercontent.com/u/10' },
          },
          {
            id: 201,
            html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-201',
            body: parentMd,
            user: { login: 'alice', avatar_url: 'https://avatars.githubusercontent.com/u/10' },
          },
          {
            id: 202,
            html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-202',
            body: replyFallbackMd,
            user: { login: 'bob', avatar_url: 'https://avatars.githubusercontent.com/u/20' },
          },
          {
            id: 203,
            html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-203',
            body: statusFixedMd,
            user: { login: 'bob', avatar_url: 'https://avatars.githubusercontent.com/u/20' },
          },
          {
            id: 205,
            html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-205',
            body: linearPatchMd,
            user: { login: 'alice', avatar_url: 'https://avatars.githubusercontent.com/u/10' },
          },
        ],
        { owner: 'mistralai', repo: 'dashboard', prNumber: 71013 }
      );

      expect(folded).toHaveLength(1);
      const merged = folded[0]!;
      expect(merged.authorAvatar).toBe('https://avatars.githubusercontent.com/u/10');
      expect(merged.replies).toHaveLength(1);
      expect(merged.replies[0]?.id).toBe('fb-rep-1');
      expect(merged.replies[0]?.authorAvatar).toBe('https://avatars.githubusercontent.com/u/20');
      expect(merged.status).toBe('resolved');
      expect(merged.fixedBy).toBe('bob');
      expect(merged.fixedCommitSha).toBe('c4e91b2');
      expect(merged.resolvedBy).toBe('alice');
      expect(merged.linearIssue).toEqual({
        identifier: 'IAM-5001',
        url: 'https://linear.app/mistral-ai/issue/IAM-5001',
        title: 'Follow-up spacing tweak',
      });
    });

    it('builds and extracts Calque deep-link hashes (and remains backwards-compatible with #pinpr=)', () => {
      const link = buildPinDeepLink(
        'https://pr-42.preview.example.com/members?tab=active#old-section',
        'pin-abc/123'
      );
      expect(link).toBe(
        'https://pr-42.preview.example.com/members?tab=active#calque=pin-abc%2F123'
      );

      const parsedHash = new URL(link).hash;
      expect(extractPinIdFromHash(parsedHash)).toBe('pin-abc/123');
      expect(extractPinIdFromHash('#calque=pin-xyz&foo=bar')).toBe('pin-xyz');
      expect(extractPinIdFromHash('#pinpr=legacy-pin-42')).toBe('legacy-pin-42');
      expect(extractPinIdFromHash('#pinpr=pin-xyz&foo=bar')).toBe('pin-xyz');
      expect(extractPinIdFromHash('#other-anchor')).toBeNull();
      expect(extractPinIdFromHash('')).toBeNull();
    });

    it('parses and folds legacy <!-- pinpr:v1 -->, pinpr:reply-to, and pinpr:status-for comments cleanly', async () => {
      const legacyPin = makeSamplePin({
        id: 'legacy-pin-001',
        body: 'Legacy PinPR feedback',
        replies: [],
        updatedAt: '2026-12-10T10:00:00.000Z',
      });
      const legacyPayload = { v: 1, ...legacyPin };
      const legacyParentComment = `🟠 **Open** · \`Design\`\n\nLegacy PinPR feedback\n\n<!-- pinpr:v1\n${JSON.stringify(legacyPayload)}\n-->`;

      const parsedLegacyParent = await parsePinComment(legacyParentComment);
      expect(parsedLegacyParent).not.toBeNull();
      expect(parsedLegacyParent?.id).toBe('legacy-pin-001');
      expect(parsedLegacyParent?.body).toBe(legacyPin.body);

      const legacyReply: PinReply = {
        id: 'legacy-rep-1',
        author: 'bob',
        body: 'Legacy fallback reply',
        createdAt: '2026-12-10T10:30:00.000Z',
      };
      const legacyReplyComment = `> **PinPR reply**\n\n<!-- pinpr:reply-to:legacy-pin-001\n${JSON.stringify(legacyReply)}\n-->`;
      expect(parseFallbackComment(legacyReplyComment)).toEqual({
        kind: 'reply',
        pinId: 'legacy-pin-001',
        reply: legacyReply,
      });

      const legacyStatusComment = `> **PinPR update**\n\n<!-- pinpr:status-for:legacy-pin-001\n${JSON.stringify({
        pinId: 'legacy-pin-001',
        status: 'fixed',
        actor: 'bob',
        updatedAt: '2026-12-10T11:00:00.000Z',
        commitSha: 'deadbee',
      })}\n-->`;
      expect(parseFallbackComment(legacyStatusComment)).toEqual({
        kind: 'status',
        patch: {
          pinId: 'legacy-pin-001',
          status: 'fixed',
          actor: 'bob',
          updatedAt: '2026-12-10T11:00:00.000Z',
          commitSha: 'deadbee',
        },
      });

      const folded = await foldPinComments(
        [
          { id: 1, html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-1', body: legacyParentComment, user: { login: 'alice' } },
          { id: 2, html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-2', body: legacyReplyComment, user: { login: 'bob' } },
          { id: 3, html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-3', body: legacyStatusComment, user: { login: 'bob' } },
        ],
        { owner: 'mistralai', repo: 'dashboard', prNumber: 71013 }
      );
      expect(folded).toHaveLength(1);
      expect(folded[0]?.id).toBe('legacy-pin-001');
      expect(folded[0]?.status).toBe('fixed');
      expect(folded[0]?.fixedCommitSha).toBe('deadbee');
      expect(folded[0]?.replies).toHaveLength(1);
      expect(folded[0]?.replies[0]?.id).toBe('legacy-rep-1');
    });

    it('builds IDE URLs for cursor, vscode, and zed schemes', () => {
      expect(
        buildIdeUrl({ fileName: '/src/components/MembersTable.tsx', lineNumber: 48, columnNumber: 12 }, 'cursor')
      ).toBe('cursor://file/src/components/MembersTable.tsx:48:12');

      expect(
        buildIdeUrl({ fileName: 'src\\components\\RoleDropdown.tsx', lineNumber: 92 }, 'vscode')
      ).toBe('vscode://file/src/components/RoleDropdown.tsx:92');

      expect(buildIdeUrl({ fileName: 'src/App.tsx' }, 'zed')).toBe('zed://file/src/App.tsx');
    });

    it('builds pre-filled Linear URLs with optional workspace slug and caps length safely', () => {
      const pin = makeSamplePin({
        anchor: {
          ...makeSamplePin().anchor,
          debugSource: { fileName: 'src/components/InviteModal.tsx', lineNumber: 31 },
          region: { x: 0.1, y: 0.2, width: 0.5, height: 0.4 },
        },
      });

      const withSlug = buildLinearPrefillUrl(pin, 'mistral-ai');
      expect(withSlug.startsWith('https://linear.app/mistral-ai/new?')).toBe(true);
      const slugParams = new URL(withSlug).searchParams;
      expect(slugParams.get('title')).toContain('[Design]');
      expect(slugParams.get('description')).toContain('src/components/InviteModal.tsx:31');
      expect(slugParams.get('description')).toContain('Area selection');
      expect(slugParams.get('description')).toContain('#calque=pin-uuid-001');

      const withoutSlug = buildLinearPrefillUrl(pin);
      expect(withoutSlug.startsWith('https://linear.app/new?')).toBe(true);

      const hugePin = makeSamplePin({
        body: 'Very long design feedback '.repeat(200),
      });
      const cappedUrl = buildLinearPrefillUrl(hugePin, 'mistral-ai');
      expect(cappedUrl.length).toBeLessThanOrEqual(1800);
    });
  });
});
