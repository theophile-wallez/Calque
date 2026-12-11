import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleRuntimeMessage } from '../background/index';
import { SyncEngine } from '../background/sync-engine';
import {
  parsePinComment,
  serializePinComment,
  serializeReviewSummaryComment,
} from '../shared/protocol';
import {
  clearPendingPins,
  getDemoPins,
  getSettings,
  loadPendingPins,
  removePendingPin,
  saveDemoPins,
  savePendingPins,
  saveSettings,
  upsertPendingPin,
} from '../shared/storage';
import {
  DEFAULT_SETTINGS,
  type PinThread,
  type PrRef,
  type RuntimeMessage,
  type SubmitReviewBatchResult,
} from '../shared/types';

const PR_42: PrRef = { owner: 'acme', repo: 'web-app', prNumber: 42 };
const PR_43: PrRef = { owner: 'acme', repo: 'web-app', prNumber: 43 };
const DEMO_PR_42: PrRef = { owner: 'acme', repo: 'web-app', prNumber: 42, isDemo: true };

function makeDraftPin(overrides: Partial<PinThread> = {}): PinThread {
  const pr = overrides.pr ?? PR_42;
  return {
    id: 'draft-1',
    pr,
    status: 'open',
    category: 'design',
    author: 'alice',
    createdAt: '2026-12-11T10:00:00.000Z',
    updatedAt: '2026-12-11T10:00:00.000Z',
    body: 'Tighten card padding to 12px',
    replies: [],
    anchor: {
      route: '/members',
      cssSelector: '[data-testid="member-card"]',
      xpath: '//div[1]',
      tagName: 'div',
      offsetRatio: { x: 0.5, y: 0.5 },
    },
    context: {
      url: 'https://pr-42.preview.example.com/members',
      route: '/members',
      viewport: { width: 1440, height: 900, dpr: 2 },
      colorScheme: 'dark',
      userAgent: 'Vitest',
    },
    isPending: true,
    ...overrides,
  };
}

describe('Pending Review Batch Mode', () => {
  beforeEach(async () => {
    await saveSettings({ ...DEFAULT_SETTINGS, githubToken: '', githubUser: undefined });
    await clearPendingPins(PR_42);
    await clearPendingPins(PR_43);
    await clearPendingPins(DEMO_PR_42);
    await saveDemoPins(DEMO_PR_42, []);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('Settings reviewMode default & persistence', () => {
    it('defaults reviewMode to batch and round-trips instant/batch via getSettings & saveSettings', async () => {
      expect(DEFAULT_SETTINGS.reviewMode).toBe('batch');

      const initial = await getSettings();
      expect(initial.reviewMode).toBe('batch');

      const updatedInstant = await saveSettings({ reviewMode: 'instant' });
      expect(updatedInstant.reviewMode).toBe('instant');
      expect((await getSettings()).reviewMode).toBe('instant');

      const updatedBatch = await saveSettings({ reviewMode: 'batch' });
      expect(updatedBatch.reviewMode).toBe('batch');
      expect((await getSettings()).reviewMode).toBe('batch');
    });

    it('falls back to DEFAULT_SETTINGS.reviewMode if stored value is invalid', async () => {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(
          'pinpr:settings',
          JSON.stringify({ ...DEFAULT_SETTINGS, reviewMode: 'bogus-mode' })
        );
      }
      const loaded = await getSettings();
      expect(loaded.reviewMode).toBe('batch');
    });
  });

  describe('Per-PR pending pin storage', () => {
    it('isolates pending drafts per PR and between demo and GitHub modes', async () => {
      const pin42 = makeDraftPin({ id: 'pin-42', pr: PR_42, isPending: undefined });
      const pin43 = makeDraftPin({ id: 'pin-43', pr: PR_43, body: 'PR 43 draft' });
      const demoPin42 = makeDraftPin({ id: 'demo-42', pr: DEMO_PR_42, body: 'Demo 42 draft' });

      await upsertPendingPin(PR_42, pin42);
      await upsertPendingPin(PR_43, pin43);
      await upsertPendingPin(DEMO_PR_42, demoPin42);

      const loaded42 = await loadPendingPins(PR_42);
      const loaded43 = await loadPendingPins(PR_43);
      const loadedDemo42 = await loadPendingPins(DEMO_PR_42);

      expect(loaded42).toHaveLength(1);
      expect(loaded42[0]?.id).toBe('pin-42');
      expect(loaded42[0]?.isPending).toBe(true);

      expect(loaded43.map((p) => p.id)).toEqual(['pin-43']);
      expect(loadedDemo42.map((p) => p.id)).toEqual(['demo-42']);
    });

    it('updates existing pending pin in place on upsert, removes by id, and clears cleanly', async () => {
      const p1 = makeDraftPin({ id: 'p1', body: 'First draft' });
      const p2 = makeDraftPin({ id: 'p2', body: 'Second draft' });

      await upsertPendingPin(PR_42, p1);
      await upsertPendingPin(PR_42, p2);

      const afterEdit = await upsertPendingPin(PR_42, { ...p1, body: 'Edited first draft' });
      expect(afterEdit.map((p) => [p.id, p.body])).toEqual([
        ['p1', 'Edited first draft'],
        ['p2', 'Second draft'],
      ]);
      expect(afterEdit.every((p) => p.isPending === true)).toBe(true);

      const afterRemove = await removePendingPin(PR_42, 'p1');
      expect(afterRemove.map((p) => p.id)).toEqual(['p2']);

      const afterClear = await clearPendingPins(PR_42);
      expect(afterClear).toEqual([]);
      expect(await loadPendingPins(PR_42)).toEqual([]);
    });
  });

  describe('Protocol serialization', () => {
    it('strips isPending when serializing a pin comment to GitHub Markdown', async () => {
      const pendingPin = makeDraftPin({ id: 'strip-pending-1', isPending: true });
      const md = await serializePinComment(pendingPin);

      expect(md).not.toContain('"isPending"');
      const parsed = await parsePinComment(md, { pr: PR_42 });
      expect(parsed).not.toBeNull();
      expect(parsed?.id).toBe('strip-pending-1');
      expect(parsed?.isPending).toBeUndefined();
    });

    it('formats a clean GitHub review summary comment without calque:v1 pin markers', async () => {
      const pins: PinThread[] = [
        makeDraftPin({
          id: 'p1',
          category: 'design',
          body: 'Align header icon with title baseline',
          githubCommentUrl: 'https://github.com/acme/web-app/pull/42#issuecomment-1001',
          isPending: undefined,
        }),
        makeDraftPin({
          id: 'p2',
          category: 'motion',
          body: 'A'.repeat(160),
          anchor: {
            ...makeDraftPin().anchor,
            route: '/roles',
          },
          githubCommentUrl: 'https://github.com/acme/web-app/pull/42#issuecomment-1002',
          isPending: undefined,
        }),
      ];

      const summary = serializeReviewSummaryComment({
        pr: PR_42,
        pins,
        summaryNote: 'Overall layout looks great — just 2 quick polish notes.',
        actor: 'alice',
      });

      expect(summary).toContain('### Calque Design Review Summary');
      expect(summary).toContain('Overall layout looks great — just 2 quick polish notes.');
      expect(summary).toContain('`Design` · `/members`');
      expect(summary).toContain('([comment](https://github.com/acme/web-app/pull/42#issuecomment-1001))');
      expect(summary).toContain('`Motion` · `/roles`');
      expect(summary).toContain('…');
      expect(summary).toContain('@alice');
      // Must not be parsed as a PinThread
      expect(await parsePinComment(summary, { pr: PR_42 })).toBeNull();
    });
  });

  describe('SyncEngine.submitReviewBatch', () => {
    it('submits all pending pins in Demo mode, clears pending storage, and broadcasts updates', async () => {
      const pin1 = makeDraftPin({ id: 'demo-p1', pr: DEMO_PR_42, body: 'Demo remark 1' });
      const pin2 = makeDraftPin({ id: 'demo-p2', pr: DEMO_PR_42, body: 'Demo remark 2' });
      await savePendingPins(DEMO_PR_42, [pin1, pin2]);

      const pinsBroadcasts: Array<Extract<RuntimeMessage, { type: 'BROADCAST_PINS_UPDATED' }>> = [];
      const pendingBroadcasts: Array<
        Extract<RuntimeMessage, { type: 'BROADCAST_PENDING_UPDATED' }>
      > = [];

      const engine = new SyncEngine({
        broadcaster: async (msg) => {
          pinsBroadcasts.push(msg);
        },
        pendingBroadcaster: async (msg) => {
          pendingBroadcasts.push(msg);
        },
      });

      const result = await engine.submitReviewBatch(DEMO_PR_42);

      expect(result.submittedIds).toEqual(['demo-p1', 'demo-p2']);
      expect(result.failed).toEqual([]);
      expect(result.pendingPins).toEqual([]);
      expect(result.state.status).toBe('synced');
      expect(result.state.pins.map((p) => p.id)).toEqual(['demo-p1', 'demo-p2']);
      expect(result.state.pins.every((p) => p.isPending === undefined)).toBe(true);

      expect(await loadPendingPins(DEMO_PR_42)).toEqual([]);
      expect((await getDemoPins(DEMO_PR_42)).map((p) => p.id)).toEqual(['demo-p1', 'demo-p2']);
      expect(pinsBroadcasts).toHaveLength(1);
      expect(pendingBroadcasts).toHaveLength(1);
      expect(pendingBroadcasts[0]?.pendingPins).toEqual([]);
    });

    it('submits multiple pins sequentially in GitHub mode, hydrates existing pins, and posts optional summaryNote', async () => {
      await saveSettings({
        githubToken: 'ghp_batch_token',
        githubUser: { login: 'alice', avatarUrl: 'https://avatars.githubusercontent.com/u/1' },
      });

      const existingPin = makeDraftPin({
        id: 'existing-pin',
        body: 'Already on GitHub',
        isPending: undefined,
        githubCommentId: 100,
        githubCommentUrl: 'https://github.com/acme/web-app/pull/42#issuecomment-100',
      });
      const existingMd = await serializePinComment(existingPin);

      const draft1 = makeDraftPin({ id: 'gh-draft-1', body: 'First staged remark' });
      const draft2 = makeDraftPin({ id: 'gh-draft-2', body: 'Second staged remark' });
      await savePendingPins(PR_42, [draft1, draft2]);

      const postedBodies: string[] = [];
      let nextCommentId = 200;

      const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();

        if (method === 'GET' && url.includes('/issues/42/comments')) {
          return new Response(
            JSON.stringify([
              {
                id: 100,
                html_url: 'https://github.com/acme/web-app/pull/42#issuecomment-100',
                body: existingMd,
                user: { login: 'bob' },
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }

        if (method === 'POST' && url.includes('/issues/42/comments')) {
          const parsed = JSON.parse(String(init?.body ?? '{}')) as { body: string };
          postedBodies.push(parsed.body);
          const id = nextCommentId++;
          return new Response(
            JSON.stringify({
              id,
              html_url: `https://github.com/acme/web-app/pull/42#issuecomment-${id}`,
              body: parsed.body,
              user: { login: 'alice' },
            }),
            { status: 201, headers: { 'Content-Type': 'application/json' } }
          );
        }

        return new Response('Not found', { status: 404 });
      });

      const engine = new SyncEngine({ fetchImpl: fetchMock });
      const result = await engine.submitReviewBatch(PR_42, {
        summaryNote: 'Ready once these 2 items are addressed!',
      });

      expect(result.submittedIds).toEqual(['gh-draft-1', 'gh-draft-2']);
      expect(result.failed).toEqual([]);
      expect(result.pendingPins).toEqual([]);
      expect(result.summaryPosted).toBe(true);
      expect(result.state.status).toBe('synced');
      // Cold-start hydration preserved existing-pin alongside newly published pins
      expect(result.state.pins.map((p) => p.id)).toEqual([
        'existing-pin',
        'gh-draft-1',
        'gh-draft-2',
      ]);
      expect(await loadPendingPins(PR_42)).toEqual([]);

      // 2 pin comments + 1 summary comment
      expect(postedBodies).toHaveLength(3);
      expect(postedBodies[0]).toContain('First staged remark');
      expect(postedBodies[0]).not.toContain('"isPending"');
      expect(postedBodies[1]).toContain('Second staged remark');
      expect(postedBodies[2]).toContain('### Calque Design Review Summary');
      expect(postedBodies[2]).toContain('Ready once these 2 items are addressed!');
      expect(postedBodies[2]).toContain('https://github.com/acme/web-app/pull/42#issuecomment-200');
      expect(postedBodies[2]).toContain('https://github.com/acme/web-app/pull/42#issuecomment-201');
    });

    it('preserves failed drafts on partial HTTP 500 failure while removing succeeded ones', async () => {
      await saveSettings({ githubToken: 'ghp_partial_token' });

      const draft1 = makeDraftPin({ id: 'partial-1', body: 'Will succeed' });
      const draft2 = makeDraftPin({ id: 'partial-2', body: 'Will fail with 500' });
      await savePendingPins(PR_42, [draft1, draft2]);

      let postAttempt = 0;
      const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();

        if (method === 'GET' && url.includes('/issues/42/comments')) {
          return new Response(JSON.stringify([]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        if (method === 'POST' && url.includes('/issues/42/comments')) {
          postAttempt += 1;
          const parsed = JSON.parse(String(init?.body ?? '{}')) as { body: string };
          if (postAttempt === 2) {
            return new Response(JSON.stringify({ message: 'Internal Server Error' }), {
              status: 500,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return new Response(
            JSON.stringify({
              id: 301,
              html_url: 'https://github.com/acme/web-app/pull/42#issuecomment-301',
              body: parsed.body,
              user: { login: 'alice' },
            }),
            { status: 201, headers: { 'Content-Type': 'application/json' } }
          );
        }

        return new Response('Not found', { status: 404 });
      });

      const engine = new SyncEngine({ fetchImpl: fetchMock });
      const result = await engine.submitReviewBatch(PR_42);

      expect(result.submittedIds).toEqual(['partial-1']);
      expect(result.failed).toHaveLength(1);
      expect(result.failed[0]?.pinId).toBe('partial-2');
      expect(result.failed[0]?.error).toContain('Internal Server Error');

      // partial-1 is removed from pending; partial-2 remains safely stored!
      expect(result.pendingPins.map((p) => p.id)).toEqual(['partial-2']);
      expect((await loadPendingPins(PR_42)).map((p) => p.id)).toEqual(['partial-2']);
      expect(result.state.pins.map((p) => p.id)).toEqual(['partial-1']);
    });

    it('supports single-pin subset submission ("Post now") leaving other drafts untouched', async () => {
      await saveSettings({ githubToken: 'ghp_subset_token' });

      const draft1 = makeDraftPin({ id: 'subset-1', body: 'Post this one now' });
      const draft2 = makeDraftPin({ id: 'subset-2', body: 'Keep this one staged' });
      await savePendingPins(PR_42, [draft1, draft2]);

      const postedBodies: string[] = [];
      const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();

        if (method === 'GET' && url.includes('/issues/42/comments')) {
          return new Response(JSON.stringify([]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        if (method === 'POST' && url.includes('/issues/42/comments')) {
          const parsed = JSON.parse(String(init?.body ?? '{}')) as { body: string };
          postedBodies.push(parsed.body);
          return new Response(
            JSON.stringify({
              id: 401,
              html_url: 'https://github.com/acme/web-app/pull/42#issuecomment-401',
              body: parsed.body,
              user: { login: 'alice' },
            }),
            { status: 201, headers: { 'Content-Type': 'application/json' } }
          );
        }

        return new Response('Not found', { status: 404 });
      });

      const engine = new SyncEngine({ fetchImpl: fetchMock });
      const result = await engine.submitReviewBatch(PR_42, { pinIds: ['subset-1'] });

      expect(result.submittedIds).toEqual(['subset-1']);
      expect(result.failed).toEqual([]);
      expect(postedBodies).toHaveLength(1);
      expect(postedBodies[0]).toContain('Post this one now');
      expect(result.pendingPins.map((p) => p.id)).toEqual(['subset-2']);
      expect((await loadPendingPins(PR_42)).map((p) => p.id)).toEqual(['subset-2']);
      expect(result.state.pins.map((p) => p.id)).toEqual(['subset-1']);
    });

    it('keeps all pending drafts intact when githubToken is missing', async () => {
      await saveSettings({ githubToken: '' });

      const draft1 = makeDraftPin({ id: 'no-auth-1' });
      const draft2 = makeDraftPin({ id: 'no-auth-2' });
      await savePendingPins(PR_42, [draft1, draft2]);

      const engine = new SyncEngine();
      const result = await engine.submitReviewBatch(PR_42);

      expect(result.submittedIds).toEqual([]);
      expect(result.failed.map((f) => f.pinId)).toEqual(['no-auth-1', 'no-auth-2']);
      expect(result.state.status).toBe('unauthenticated');
      expect(result.pendingPins.map((p) => p.id)).toEqual(['no-auth-1', 'no-auth-2']);
      expect((await loadPendingPins(PR_42)).map((p) => p.id)).toEqual(['no-auth-1', 'no-auth-2']);
    });

    it('sets summaryPosted: false without rolling back published pins if the summary comment fails', async () => {
      await saveSettings({ githubToken: 'ghp_summary_fail_token' });
      const draft1 = makeDraftPin({ id: 'sum-fail-1', body: 'Published pin' });
      await savePendingPins(PR_42, [draft1]);

      let postCount = 0;
      const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();

        if (method === 'GET' && url.includes('/issues/42/comments')) {
          return new Response(JSON.stringify([]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        if (method === 'POST' && url.includes('/issues/42/comments')) {
          postCount += 1;
          if (postCount === 2) {
            return new Response(JSON.stringify({ message: 'Summary post failed' }), {
              status: 503,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          const parsed = JSON.parse(String(init?.body ?? '{}')) as { body: string };
          return new Response(
            JSON.stringify({
              id: 501,
              html_url: 'https://github.com/acme/web-app/pull/42#issuecomment-501',
              body: parsed.body,
              user: { login: 'alice' },
            }),
            { status: 201, headers: { 'Content-Type': 'application/json' } }
          );
        }

        return new Response('Not found', { status: 404 });
      });

      const engine = new SyncEngine({ fetchImpl: fetchMock });
      const result = await engine.submitReviewBatch(PR_42, {
        summaryNote: 'Summary that fails to post',
      });

      expect(result.submittedIds).toEqual(['sum-fail-1']);
      expect(result.failed).toEqual([]);
      expect(result.pendingPins).toEqual([]);
      expect(result.summaryPosted).toBe(false);
      expect(result.state.pins.map((p) => p.id)).toEqual(['sum-fail-1']);
    });
  });

  describe('Background handleRuntimeMessage pending-review handlers', () => {
    const contentScriptSender = {
      tab: { id: 12 },
      url: 'https://pr-42.preview.example.com/members',
    } as chrome.runtime.MessageSender;

    it('handles GET_PENDING_PINS, SAVE_PENDING_PIN, DELETE_PENDING_PIN, CLEAR_PENDING_PINS, and SUBMIT_REVIEW_BATCH', async () => {
      // Initially empty
      const initialRes = await handleRuntimeMessage(
        { type: 'GET_PENDING_PINS', pr: DEMO_PR_42 },
        contentScriptSender
      );
      expect(initialRes.ok).toBe(true);
      if (initialRes.ok) {
        expect(initialRes.pendingPins).toEqual([]);
      }

      // Rejects invalid pin with empty id
      const invalidIdRes = await handleRuntimeMessage(
        {
          type: 'SAVE_PENDING_PIN',
          pr: DEMO_PR_42,
          pin: makeDraftPin({ id: '   ', pr: DEMO_PR_42 }),
        },
        contentScriptSender
      );
      expect(invalidIdRes.ok).toBe(false);

      // Saves valid pending pin and sanitizes drawing
      const pinWithDrawing = makeDraftPin({
        id: 'rt-pin-1',
        pr: DEMO_PR_42,
        anchor: {
          ...makeDraftPin().anchor,
          drawing: {
            shape: 'rect',
            color: '#fa520f',
            strokeWidth: 99,
            start: { x: 0.1, y: 0.2 },
            end: { x: 0.8, y: 0.9 },
          },
        },
      });
      const save1Res = await handleRuntimeMessage(
        { type: 'SAVE_PENDING_PIN', pr: DEMO_PR_42, pin: pinWithDrawing },
        contentScriptSender
      );
      expect(save1Res.ok).toBe(true);
      if (save1Res.ok) {
        const saved = save1Res.pendingPins as PinThread[];
        expect(saved).toHaveLength(1);
        expect(saved[0]?.isPending).toBe(true);
        expect(saved[0]?.anchor.drawing?.color).toBe('#FA520F');
        expect(saved[0]?.anchor.drawing?.strokeWidth).toBe(8);
      }

      // Save second pin
      const pin2 = makeDraftPin({ id: 'rt-pin-2', pr: DEMO_PR_42, body: 'Second runtime draft' });
      await handleRuntimeMessage(
        { type: 'SAVE_PENDING_PIN', pr: DEMO_PR_42, pin: pin2 },
        contentScriptSender
      );

      // Delete first pin
      const delRes = await handleRuntimeMessage(
        { type: 'DELETE_PENDING_PIN', pr: DEMO_PR_42, pinId: 'rt-pin-1' },
        contentScriptSender
      );
      expect(delRes.ok).toBe(true);
      if (delRes.ok) {
        expect((delRes.pendingPins as PinThread[]).map((p) => p.id)).toEqual(['rt-pin-2']);
      }

      // Submit batch in demo mode
      const submitRes = await handleRuntimeMessage(
        { type: 'SUBMIT_REVIEW_BATCH', pr: DEMO_PR_42 },
        contentScriptSender
      );
      expect(submitRes.ok).toBe(true);
      if (submitRes.ok) {
        const batchResult = submitRes as unknown as { ok: true } & SubmitReviewBatchResult;
        expect(batchResult.submittedIds).toEqual(['rt-pin-2']);
        expect(batchResult.pendingPins).toEqual([]);
        expect(batchResult.state.pins.map((p) => p.id)).toEqual(['rt-pin-2']);
      }

      // Save another pin then clear all
      await handleRuntimeMessage(
        { type: 'SAVE_PENDING_PIN', pr: DEMO_PR_42, pin: makeDraftPin({ id: 'rt-pin-3', pr: DEMO_PR_42 }) },
        contentScriptSender
      );
      const clearRes = await handleRuntimeMessage(
        { type: 'CLEAR_PENDING_PINS', pr: DEMO_PR_42 },
        contentScriptSender
      );
      expect(clearRes.ok).toBe(true);
      if (clearRes.ok) {
        expect(clearRes.pendingPins).toEqual([]);
      }
    });

    it('allows content scripts to update reviewMode via SAVE_SETTINGS', async () => {
      const saveRes = await handleRuntimeMessage(
        { type: 'SAVE_SETTINGS', settings: { reviewMode: 'instant' } },
        contentScriptSender
      );
      expect(saveRes.ok).toBe(true);
      expect((await getSettings()).reviewMode).toBe('instant');

      const backRes = await handleRuntimeMessage(
        { type: 'SAVE_SETTINGS', settings: { reviewMode: 'batch' } },
        contentScriptSender
      );
      expect(backRes.ok).toBe(true);
      expect((await getSettings()).reviewMode).toBe('batch');
    });
  });
});
