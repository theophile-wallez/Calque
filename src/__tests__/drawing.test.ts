import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleRuntimeMessage } from '../background/index';
import { SyncEngine } from '../background/sync-engine';
import {
  createAnchorForDrawing,
  PINPR_HOST_ID,
  projectDrawingToViewport,
  projectResolvedElement,
  resolveElementAnchor,
  simplifyPolyline,
} from '../content/anchor';
import {
  CALQUE_DRAWING_MARKER_PREFIX,
  foldPinComments,
  formatAllPinsForAiAgent,
  formatPinForAiAgent,
  parseDrawingFallbackComment,
  parsePinComment,
  sanitizeDrawing,
  serializeDrawingFallbackComment,
  serializePinComment,
} from '../shared/protocol';
import { getDemoPins, saveDemoPins, saveSettings } from '../shared/storage';
import type { AnchorDrawing, DrawShapeKind, PinThread, PrRef } from '../shared/types';

const PR: PrRef = { owner: 'mistralai', repo: 'dashboard', prNumber: 71013 };
const DEMO_PR: PrRef = { owner: 'calque', repo: 'sandbox', prNumber: 1, isDemo: true };

function makePin(overrides: Partial<PinThread> = {}): PinThread {
  return {
    id: 'pin-draw-001',
    pr: PR,
    status: 'open',
    category: 'design',
    author: 'alice',
    createdAt: '2026-12-11T10:00:00.000Z',
    updatedAt: '2026-12-11T10:00:00.000Z',
    body: 'Align this header badge with the icon',
    replies: [],
    anchor: {
      route: '/members',
      testId: 'members-header',
      cssSelector: '[data-testid="members-header"]',
      xpath: '//header[1]',
      tagName: 'header',
      offsetRatio: { x: 0.5, y: 0.5 },
    },
    context: {
      url: 'https://pr-71013.preview.mistral.ai/members',
      route: '/members',
      viewport: { width: 1440, height: 900, dpr: 2 },
      colorScheme: 'dark',
      userAgent: 'Vitest',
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

function mockVisibleRect(
  el: HTMLElement,
  rect: { left: number; top: number; width: number; height: number }
): void {
  const fullRect: DOMRect = {
    x: rect.left,
    y: rect.top,
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
    right: rect.left + rect.width,
    bottom: rect.top + rect.height,
    toJSON: () => ({}),
  };
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(fullRect);
}

describe('Drawing Annotations', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    window.history.replaceState({}, '', '/members');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('simplifyPolyline', () => {
    it('reduces collinear points to only start and end', () => {
      const line = Array.from({ length: 20 }, (_, i) => ({ x: i * 10, y: i * 5 }));
      const simplified = simplifyPolyline(line, 2.5, 80);

      expect(simplified).toEqual([
        { x: 0, y: 0 },
        { x: 190, y: 95 },
      ]);
    });

    it('preserves sharp corners and curves above epsilon', () => {
      const curve = [
        { x: 0, y: 0 },
        { x: 25, y: 0.5 },
        { x: 50, y: 40 },
        { x: 75, y: 20 },
        { x: 100, y: 0 },
      ];
      const simplified = simplifyPolyline(curve, 2.5, 80);

      expect(simplified[0]).toEqual({ x: 0, y: 0 });
      expect(simplified[simplified.length - 1]).toEqual({ x: 100, y: 0 });
      expect(simplified).toContainEqual({ x: 50, y: 40 });
      expect(simplified.length).toBeGreaterThanOrEqual(3);
    });

    it('caps output at maxPoints via even downsampling while preserving endpoints', () => {
      // Zig-zag where every interior vertex exceeds epsilon
      const zigzag = Array.from({ length: 150 }, (_, i) => ({
        x: i * 10,
        y: i % 2 === 0 ? 0 : 30,
      }));
      const simplified = simplifyPolyline(zigzag, 1, 80);

      expect(simplified).toHaveLength(80);
      expect(simplified[0]).toEqual(zigzag[0]);
      expect(simplified[simplified.length - 1]).toEqual(zigzag[zigzag.length - 1]);
    });

    it('handles empty, single, and two-point inputs safely', () => {
      expect(simplifyPolyline([])).toEqual([]);
      expect(simplifyPolyline([{ x: 4, y: 8 }])).toEqual([{ x: 4, y: 8 }]);
      expect(
        simplifyPolyline([
          { x: 1, y: 2 },
          { x: 3, y: 4 },
        ])
      ).toEqual([
        { x: 1, y: 2 },
        { x: 3, y: 4 },
      ]);
    });
  });

  describe('projectDrawingToViewport, createAnchorForDrawing & resolution', () => {
    it('projects all 5 shape kinds and computes shape-specific badge coordinates', () => {
      const rect = { left: 100, top: 200, width: 200, height: 100 };

      // Rect dragged bottom-right to top-left: badge must still be top-right corner
      const projectedRect = projectDrawingToViewport(
        {
          shape: 'rect',
          color: '#FA520F',
          strokeWidth: 3,
          start: { x: 0.8, y: 0.9 },
          end: { x: 0.2, y: 0.1 },
        },
        rect
      );
      expect(projectedRect.start).toEqual({ x: 260, y: 290 });
      expect(projectedRect.end).toEqual({ x: 140, y: 210 });
      expect(projectedRect.badge).toEqual({ x: 260, y: 210 });

      const projectedEllipse = projectDrawingToViewport(
        {
          shape: 'ellipse',
          color: '#38BDF8',
          strokeWidth: 2.5,
          start: { x: 0.1, y: 0.2 },
          end: { x: 0.6, y: 0.8 },
        },
        rect
      );
      expect(projectedEllipse.badge).toEqual({ x: 220, y: 220 });

      const projectedArrow = projectDrawingToViewport(
        {
          shape: 'arrow',
          color: '#EF4444',
          strokeWidth: 4,
          start: { x: 0.1, y: 0.1 },
          end: { x: 0.9, y: 0.7 },
        },
        rect
      );
      expect(projectedArrow.badge).toEqual({ x: 280, y: 270 });

      const projectedLine = projectDrawingToViewport(
        {
          shape: 'line',
          color: '#10B981',
          strokeWidth: 2,
          start: { x: 0, y: 0.5 },
          end: { x: 1, y: 0.5 },
        },
        rect
      );
      expect(projectedLine.badge).toEqual({ x: 300, y: 250 });

      const projectedFreehand = projectDrawingToViewport(
        {
          shape: 'freehand',
          color: '#A855F7',
          strokeWidth: 2.5,
          start: { x: 0.1, y: 0.1 },
          end: { x: 0.5, y: 0.5 },
          points: [
            { x: 0.1, y: 0.1 },
            { x: 0.3, y: 0.4 },
            { x: 0.75, y: 0.6 },
          ],
        },
        rect
      );
      expect(projectedFreehand.points).toEqual([
        { x: 120, y: 210 },
        { x: 160, y: 240 },
        { x: 250, y: 260 },
      ]);
      expect(projectedFreehand.badge).toEqual({ x: 250, y: 260 });
    });

    it('anchors drawing to element under bounding center, ignores Calque root, and resolves drawingGeometry', () => {
      document.body.innerHTML = `
        <div id="${PINPR_HOST_ID}" data-pinpr-root="true"></div>
        <section data-testid="hero-card">Hero Card</section>
      `;
      const host = document.getElementById(PINPR_HOST_ID)!;
      const card = document.querySelector<HTMLElement>('[data-testid="hero-card"]')!;
      mockVisibleRect(card, { left: 100, top: 100, width: 400, height: 200 });

      // Simulate overlay host returned by elementFromPoint, real card underneath in elementsFromPoint
      vi.spyOn(document, 'elementFromPoint').mockReturnValue(host);
      Object.defineProperty(document, 'elementsFromPoint', {
        configurable: true,
        value: vi.fn().mockReturnValue([host, card, document.body]),
      });

      const { anchor, element } = createAnchorForDrawing(
        { x: 150, y: 120 },
        { x: 350, y: 220 },
        'rect',
        '#38bdf8',
        3
      );

      expect(element).toBe(card);
      expect(anchor.testId).toBe('hero-card');
      expect(anchor.drawing).toEqual({
        shape: 'rect',
        color: '#38BDF8',
        strokeWidth: 3,
        start: { x: 0.125, y: 0.1 },
        end: { x: 0.625, y: 0.6 },
      });

      const resolved = resolveElementAnchor(anchor, '/members');
      expect(resolved.status).toBe('exact');
      expect(resolved.drawingGeometry).toBeDefined();
      expect(resolved.drawingGeometry?.start).toEqual({ x: 150, y: 120 });
      expect(resolved.drawingGeometry?.end).toEqual({ x: 350, y: 220 });
      expect(resolved.drawingGeometry?.badge).toEqual({ x: 350, y: 120 });
      expect(resolved.pinPoint).toEqual({ x: 350, y: 120 });

      // Move card and verify projectResolvedElement recomputes drawingGeometry & pinPoint
      mockVisibleRect(card, { left: 200, top: 300, width: 400, height: 200 });
      const reprojected = projectResolvedElement(card, anchor, 'exact', 1.0);
      expect(reprojected.drawingGeometry?.start).toEqual({ x: 250, y: 320 });
      expect(reprojected.drawingGeometry?.badge).toEqual({ x: 450, y: 320 });
      expect(reprojected.pinPoint).toEqual({ x: 450, y: 320 });
    });

    it('falls back to document.body when no element matches under drawing center', () => {
      mockVisibleRect(document.body, { left: 0, top: 0, width: 1000, height: 800 });
      vi.spyOn(document, 'elementFromPoint').mockReturnValue(null);
      Object.defineProperty(document, 'elementsFromPoint', {
        configurable: true,
        value: vi.fn().mockReturnValue([]),
      });

      const rawFreehand = Array.from({ length: 120 }, (_, i) => ({
        x: 100 + i * 5,
        y: 200 + (i % 2 === 0 ? 0 : 25),
      }));
      const { anchor, element } = createAnchorForDrawing(
        rawFreehand[0]!,
        rawFreehand[rawFreehand.length - 1]!,
        'freehand',
        '#fa520f',
        2.5,
        rawFreehand
      );

      expect(element).toBe(document.body);
      expect(anchor.tagName).toBe('body');
      expect(anchor.drawing?.shape).toBe('freehand');
      expect(anchor.drawing?.points?.length).toBeLessThanOrEqual(80);
      expect(anchor.drawing?.points?.length).toBeGreaterThanOrEqual(2);
    });
  });

  describe('sanitizeDrawing & parsePinComment validation', () => {
    it('rejects invalid shapes and missing or non-finite start/end coordinates', () => {
      expect(sanitizeDrawing(null)).toBeUndefined();
      expect(sanitizeDrawing('arrow')).toBeUndefined();
      expect(
        sanitizeDrawing({
          shape: 'polygon',
          color: '#FA520F',
          start: { x: 0, y: 0 },
          end: { x: 1, y: 1 },
        })
      ).toBeUndefined();
      expect(
        sanitizeDrawing({
          shape: 'arrow',
          color: '#FA520F',
          start: { x: Number.NaN, y: 0 },
          end: { x: 1, y: 1 },
        })
      ).toBeUndefined();
      expect(
        sanitizeDrawing({
          shape: 'line',
          color: '#FA520F',
          start: { x: 0, y: 0 },
          end: { x: Number.POSITIVE_INFINITY, y: 1 },
        })
      ).toBeUndefined();
      expect(
        sanitizeDrawing({
          shape: 'rect',
          color: '#FA520F',
          start: { x: 0, y: 0 },
        })
      ).toBeUndefined();
    });

    it('normalizes hex color, falls back on invalid color, clamps strokeWidth/coords, and caps points at 80', () => {
      const cleaned = sanitizeDrawing({
        shape: 'freehand',
        color: 'javascript:alert(1)',
        strokeWidth: 42.789,
        start: { x: -999, y: 0.123456 },
        end: { x: 500, y: -0.987654 },
        points: Array.from({ length: 120 }, (_, i) => ({ x: i, y: -i })),
      });

      expect(cleaned).toBeDefined();
      expect(cleaned?.color).toBe('#FA520F');
      expect(cleaned?.strokeWidth).toBe(8);
      expect(cleaned?.start).toEqual({ x: -20, y: 0.1235 });
      expect(cleaned?.end).toEqual({ x: 20, y: -0.9877 });
      expect(cleaned?.points).toHaveLength(80);
      expect(cleaned?.points?.[79]).toEqual({ x: 20, y: -20 });

      const lowercaseColor = sanitizeDrawing({
        shape: 'arrow',
        color: '#10b981',
        strokeWidth: 0.2,
        start: { x: 0.1, y: 0.2 },
        end: { x: 0.8, y: 0.9 },
      });
      expect(lowercaseColor?.color).toBe('#10B981');
      expect(lowercaseColor?.strokeWidth).toBe(1);

      const freehandFallbackPoints = sanitizeDrawing({
        shape: 'freehand',
        color: '#FFFFFF',
        start: { x: 0.2, y: 0.3 },
        end: { x: 0.7, y: 0.8 },
        points: [{ x: Number.NaN, y: 1 }],
      });
      expect(freehandFallbackPoints?.strokeWidth).toBe(2.5);
      expect(freehandFallbackPoints?.points).toEqual([
        { x: 0.2, y: 0.3 },
        { x: 0.7, y: 0.8 },
      ]);
    });

    it('sanitizes untrusted drawing payloads inside parsePinComment', async () => {
      const rawPin = makePin({
        anchor: {
          ...makePin().anchor,
          drawing: {
            shape: 'arrow',
            color: 'red; background:url(javascript:alert(1))',
            strokeWidth: 99,
            start: { x: 0.1, y: 0.2 },
            end: { x: 0.9, y: 0.8 },
          },
        },
      });
      const comment = `Untrusted\n\n<!-- calque:v1\n${JSON.stringify({ v: 1, ...rawPin })}\n-->`;
      const parsed = await parsePinComment(comment, { pr: PR });

      expect(parsed?.anchor.drawing).toEqual({
        shape: 'arrow',
        color: '#FA520F',
        strokeWidth: 8,
        start: { x: 0.1, y: 0.2 },
        end: { x: 0.9, y: 0.8 },
      });

      const invalidShapePin = {
        ...rawPin,
        anchor: {
          ...rawPin.anchor,
          drawing: {
            shape: 'script-tag',
            color: '#FA520F',
            start: { x: 0, y: 0 },
            end: { x: 1, y: 1 },
          },
        },
      };
      const invalidComment = `Bad shape\n\n<!-- calque:v1\n${JSON.stringify({ v: 1, ...invalidShapePin })}\n-->`;
      const parsedInvalid = await parsePinComment(invalidComment, { pr: PR });
      expect(parsedInvalid).not.toBeNull();
      expect(parsedInvalid?.anchor.drawing).toBeUndefined();
    });
  });

  describe('serializePinComment round-trip & AI agent export', () => {
    const shapes: Array<{ shape: DrawShapeKind; label: string; color: string }> = [
      { shape: 'rect', label: 'Rectangle', color: '#FA520F' },
      { shape: 'ellipse', label: 'Ellipse', color: '#38BDF8' },
      { shape: 'arrow', label: 'Arrow', color: '#EF4444' },
      { shape: 'line', label: 'Line', color: '#10B981' },
      { shape: 'freehand', label: 'Freehand', color: '#A855F7' },
    ];

    it.each(shapes)(
      'round-trips $shape drawing through serializePinComment and parsePinComment with readable Markdown',
      async ({ shape, label, color }) => {
        const drawing: AnchorDrawing = {
          shape,
          color,
          strokeWidth: 3,
          start: { x: 0.1, y: 0.2 },
          end: { x: 0.85, y: 0.75 },
          ...(shape === 'freehand'
            ? {
                points: [
                  { x: 0.1, y: 0.2 },
                  { x: 0.45, y: 0.55 },
                  { x: 0.85, y: 0.75 },
                ],
              }
            : {}),
        };

        const pin = makePin({
          id: `pin-shape-${shape}`,
          anchor: {
            ...makePin().anchor,
            drawing,
          },
        });

        const markdown = await serializePinComment(pin);
        expect(markdown).toContain(`**Drawing:** ${label} (\`${color}\`)`);

        const parsed = await parsePinComment(markdown, { pr: PR });
        expect(parsed).not.toBeNull();
        expect(parsed?.anchor.drawing).toEqual(drawing);

        const aiSingle = formatPinForAiAgent(pin);
        expect(aiSingle).toContain(`Drawing: ${shape} (${color})`);

        const aiAll = formatAllPinsForAiAgent([pin], PR);
        expect(aiAll).toContain(`Drawing: ${shape} (${color})`);
      }
    );
  });

  describe('Drawing 403 fallback comments & foldPinComments', () => {
    it('serializes and parses calque:drawing-for and legacy pinpr:drawing-for comments', () => {
      const drawing: AnchorDrawing = {
        shape: 'arrow',
        color: '#38BDF8',
        strokeWidth: 4,
        start: { x: 0.15, y: 0.25 },
        end: { x: 0.9, y: 0.6 },
      };

      const md = serializeDrawingFallbackComment({
        pinId: 'pin-draw-403',
        drawing,
        actor: 'bob',
        updatedAt: '2026-12-11T10:30:00.000Z',
      });

      expect(md).toContain(`${CALQUE_DRAWING_MARKER_PREFIX}pin-draw-403`);
      expect(md).toContain('Updated drawing annotation on Calque thread');
      expect(md).toContain('#38BDF8');

      const parsed = parseDrawingFallbackComment(md);
      expect(parsed).toEqual({
        pinId: 'pin-draw-403',
        drawing,
        actor: 'bob',
        updatedAt: '2026-12-11T10:30:00.000Z',
      });

      // Meta author overrides spoofed payload actor
      const withMeta = parseDrawingFallbackComment(md, { author: 'real-github-bob' });
      expect(withMeta?.actor).toBe('real-github-bob');

      // Legacy pinpr:drawing-for marker also parses and sanitizes drawing
      const legacyMd = `> Legacy drawing update\n\n<!-- pinpr:drawing-for:pin-legacy\n${JSON.stringify({
        pinId: 'pin-legacy',
        actor: 'claire',
        updatedAt: '2026-12-11T11:00:00.000Z',
        drawing: {
          shape: 'ellipse',
          color: '#f59e0b',
          strokeWidth: 2,
          start: { x: 0, y: 0 },
          end: { x: 1, y: 1 },
        },
      })}\n-->`;
      const parsedLegacy = parseDrawingFallbackComment(legacyMd);
      expect(parsedLegacy?.pinId).toBe('pin-legacy');
      expect(parsedLegacy?.drawing.color).toBe('#F59E0B');

      expect(parseDrawingFallbackComment('Regular PR comment')).toBeNull();
    });

    it('folds out-of-order drawing fallback updates chronologically and ignores stale fallbacks', async () => {
      const initialDrawing: AnchorDrawing = {
        shape: 'rect',
        color: '#FA520F',
        strokeWidth: 2.5,
        start: { x: 0.1, y: 0.1 },
        end: { x: 0.5, y: 0.5 },
      };
      const parentPin = makePin({
        id: 'pin-fold-draw',
        createdAt: '2026-12-11T10:00:00.000Z',
        updatedAt: '2026-12-11T10:05:00.000Z',
        anchor: {
          ...makePin().anchor,
          drawing: initialDrawing,
        },
      });
      const parentMd = await serializePinComment(parentPin);

      // Stale fallback (earlier than parent.updatedAt -> should NOT override)
      const staleFallbackMd = serializeDrawingFallbackComment({
        pinId: 'pin-fold-draw',
        actor: 'bob',
        updatedAt: '2026-12-11T10:02:00.000Z',
        drawing: { ...initialDrawing, color: '#EF4444' },
      });

      // Earlier valid fallback
      const midFallbackMd = serializeDrawingFallbackComment({
        pinId: 'pin-fold-draw',
        actor: 'bob',
        updatedAt: '2026-12-11T10:15:00.000Z',
        drawing: { ...initialDrawing, color: '#38BDF8', strokeWidth: 3 },
      });

      // Latest valid fallback (fed before midFallback to test chronological ordering)
      const latestDrawing: AnchorDrawing = {
        shape: 'arrow',
        color: '#A855F7',
        strokeWidth: 4.5,
        start: { x: 0.2, y: 0.2 },
        end: { x: 0.9, y: 0.8 },
      };
      const latestFallbackMd = serializeDrawingFallbackComment({
        pinId: 'pin-fold-draw',
        actor: 'claire',
        updatedAt: '2026-12-11T10:30:00.000Z',
        drawing: latestDrawing,
      });

      const folded = await foldPinComments(
        [
          {
            id: 303,
            html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-303',
            body: latestFallbackMd,
            user: { login: 'claire' },
          },
          {
            id: 301,
            html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-301',
            body: parentMd,
            user: { login: 'alice' },
          },
          {
            id: 302,
            html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-302',
            body: midFallbackMd,
            user: { login: 'bob' },
          },
          {
            id: 300,
            html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-300',
            body: staleFallbackMd,
            user: { login: 'bob' },
          },
        ],
        PR
      );

      expect(folded).toHaveLength(1);
      expect(folded[0]?.anchor.drawing).toEqual(latestDrawing);
      expect(folded[0]?.updatedAt).toBe('2026-12-11T10:30:00.000Z');

      // Verify stale fallback alone never overrides parent
      const foldedStaleOnly = await foldPinComments(
        [
          {
            id: 301,
            html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-301',
            body: parentMd,
            user: { login: 'alice' },
          },
          {
            id: 300,
            html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-300',
            body: staleFallbackMd,
            user: { login: 'bob' },
          },
        ],
        PR
      );
      expect(foldedStaleOnly[0]?.anchor.drawing).toEqual(initialDrawing);
    });
  });

  describe('SyncEngine.updatePinDrawing', () => {
    it('updates drawing in demo mode, saves to demo storage, and broadcasts', async () => {
      const demoPin = makePin({
        id: 'demo-draw-pin',
        pr: DEMO_PR,
        anchor: {
          ...makePin().anchor,
          drawing: {
            shape: 'rect',
            color: '#FA520F',
            strokeWidth: 2.5,
            start: { x: 0.1, y: 0.1 },
            end: { x: 0.5, y: 0.5 },
          },
        },
      });
      await saveDemoPins(DEMO_PR, [demoPin]);

      const broadcasts: PinThread[][] = [];
      const engine = new SyncEngine({
        broadcaster: async (msg) => {
          broadcasts.push(msg.pins);
        },
      });

      const nextDrawing: AnchorDrawing = {
        shape: 'ellipse',
        color: '#10b981',
        strokeWidth: 5,
        start: { x: 0.2, y: 0.3 },
        end: { x: 0.8, y: 0.9 },
      };

      const result = await engine.updatePinDrawing(
        DEMO_PR,
        'demo-draw-pin',
        undefined,
        nextDrawing,
        'Designer'
      );

      expect(result.pin.anchor.drawing).toEqual({
        ...nextDrawing,
        color: '#10B981',
      });
      expect(broadcasts).toHaveLength(1);
      expect(broadcasts[0]?.[0]?.anchor.drawing?.color).toBe('#10B981');

      const stored = await getDemoPins(DEMO_PR);
      expect(stored[0]?.anchor.drawing?.shape).toBe('ellipse');
      expect(stored[0]?.anchor.drawing?.color).toBe('#10B981');
    });

    it('updates drawing via GitHub PATCH in normal GitHub mode', async () => {
      await saveSettings({ githubToken: 'ghp_draw_test' });

      const originalPin = makePin({
        id: 'pin-gh-patch',
        githubCommentId: 601,
        anchor: {
          ...makePin().anchor,
          drawing: {
            shape: 'arrow',
            color: '#FA520F',
            strokeWidth: 2.5,
            start: { x: 0.1, y: 0.2 },
            end: { x: 0.7, y: 0.8 },
          },
        },
      });
      const serialized = await serializePinComment(originalPin);

      const fetchMock = vi
        .fn<typeof fetch>()
        // 0. Cold-start hydrate list comments
        .mockResolvedValueOnce(
          jsonResponse([
            {
              id: 601,
              html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-601',
              body: serialized,
              user: { login: 'alice' },
            },
          ])
        )
        // 1. GET single comment inside updatePinComment
        .mockResolvedValueOnce(
          jsonResponse({
            id: 601,
            html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-601',
            body: serialized,
            user: { login: 'alice' },
          })
        )
        // 2. PATCH single comment succeeds
        .mockResolvedValueOnce(
          jsonResponse({
            id: 601,
            html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-601',
            body: 'patched',
          })
        );

      const broadcasts: PinThread[][] = [];
      const engine = new SyncEngine({
        fetchImpl: fetchMock,
        broadcaster: async (msg) => {
          broadcasts.push(msg.pins);
        },
      });

      const updatedDrawing: AnchorDrawing = {
        shape: 'arrow',
        color: '#38BDF8',
        strokeWidth: 4,
        start: { x: 0.1, y: 0.2 },
        end: { x: 0.7, y: 0.8 },
      };

      const result = await engine.updatePinDrawing(
        PR,
        'pin-gh-patch',
        601,
        updatedDrawing,
        'alice'
      );

      expect(result.usedFallback).toBeUndefined();
      expect(result.pin.anchor.drawing).toEqual(updatedDrawing);
      expect(broadcasts.length).toBeGreaterThanOrEqual(1);

      expect(fetchMock).toHaveBeenCalledTimes(3);
      const [patchUrl, patchInit] = fetchMock.mock.calls[2]!;
      expect(patchUrl).toBe(
        'https://api.github.com/repos/mistralai/dashboard/issues/comments/601'
      );
      expect(patchInit?.method).toBe('PATCH');
      const patchBody = JSON.parse(String(patchInit?.body)) as { body: string };
      expect(patchBody.body).toContain('**Drawing:** Arrow (`#38BDF8`)');
    });

    it('falls back to posting a calque:drawing-for comment on HTTP 403 during PATCH', async () => {
      await saveSettings({ githubToken: 'ghp_draw_403' });

      const originalPin = makePin({
        id: 'pin-gh-403-draw',
        githubCommentId: 702,
        anchor: {
          ...makePin().anchor,
          drawing: {
            shape: 'rect',
            color: '#FA520F',
            strokeWidth: 2.5,
            start: { x: 0.1, y: 0.1 },
            end: { x: 0.6, y: 0.6 },
          },
        },
      });
      const serialized = await serializePinComment(originalPin);

      const fetchMock = vi
        .fn<typeof fetch>()
        // 0. Cold-start hydrate
        .mockResolvedValueOnce(
          jsonResponse([
            {
              id: 702,
              html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-702',
              body: serialized,
              user: { login: 'alice' },
            },
          ])
        )
        // 1. GET single comment
        .mockResolvedValueOnce(
          jsonResponse({
            id: 702,
            html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-702',
            body: serialized,
            user: { login: 'alice' },
          })
        )
        // 2. PATCH returns 403 Forbidden
        .mockResolvedValueOnce(
          jsonResponse({ message: 'Resource not accessible by integration' }, { status: 403 })
        )
        // 3. Fallback POST succeeds
        .mockResolvedValueOnce(
          jsonResponse(
            {
              id: 703,
              html_url: 'https://github.com/mistralai/dashboard/pull/71013#issuecomment-703',
              body: 'fallback',
            },
            { status: 201 }
          )
        );

      const broadcasts: PinThread[][] = [];
      const engine = new SyncEngine({
        fetchImpl: fetchMock,
        broadcaster: async (msg) => {
          broadcasts.push(msg.pins);
        },
      });

      const recolored: AnchorDrawing = {
        shape: 'rect',
        color: '#A855F7',
        strokeWidth: 3.5,
        start: { x: 0.1, y: 0.1 },
        end: { x: 0.6, y: 0.6 },
      };

      const result = await engine.updatePinDrawing(
        PR,
        'pin-gh-403-draw',
        702,
        recolored,
        'collaborator-bob'
      );

      expect(result.usedFallback).toBe(true);
      expect(result.pin.anchor.drawing).toEqual(recolored);
      expect(broadcasts.length).toBeGreaterThanOrEqual(1);

      expect(fetchMock).toHaveBeenCalledTimes(4);
      const [postUrl, postInit] = fetchMock.mock.calls[3]!;
      expect(postUrl).toBe(
        'https://api.github.com/repos/mistralai/dashboard/issues/71013/comments'
      );
      expect(postInit?.method).toBe('POST');
      const postBody = JSON.parse(String(postInit?.body)) as { body: string };
      expect(postBody.body).toContain(`${CALQUE_DRAWING_MARKER_PREFIX}pin-gh-403-draw`);
      expect(postBody.body).toContain('#A855F7');
    });
  });

  describe('handleRuntimeMessage UPDATE_PIN_DRAWING', () => {
    it('allows content-script senders, validates drawing payload, and updates demo pin', async () => {
      const demoPin = makePin({
        id: 'msg-draw-pin',
        pr: DEMO_PR,
      });
      await saveDemoPins(DEMO_PR, [demoPin]);

      const contentScriptSender = {
        tab: { id: 12 },
        url: 'https://pr-71013.preview.mistral.ai/members',
      } as chrome.runtime.MessageSender;

      // Invalid drawing payload is rejected cleanly
      const invalidRes = await handleRuntimeMessage(
        {
          type: 'UPDATE_PIN_DRAWING',
          pr: DEMO_PR,
          pinId: 'msg-draw-pin',
          drawing: {
            shape: 'bad-shape' as DrawShapeKind,
            color: '#FA520F',
            start: { x: 0, y: 0 },
            end: { x: 1, y: 1 },
          },
          actor: 'Designer',
        },
        contentScriptSender
      );
      expect(invalidRes).toEqual({ ok: false, error: 'Invalid drawing payload' });

      // Valid drawing payload succeeds from content script
      const validRes = await handleRuntimeMessage(
        {
          type: 'UPDATE_PIN_DRAWING',
          pr: DEMO_PR,
          pinId: 'msg-draw-pin',
          drawing: {
            shape: 'line',
            color: '#f59e0b',
            strokeWidth: 3,
            start: { x: 0.1, y: 0.4 },
            end: { x: 0.9, y: 0.4 },
          },
          actor: 'Designer',
        },
        contentScriptSender
      );

      expect(validRes.ok).toBe(true);
      if (validRes.ok) {
        const pin = validRes.pin as PinThread;
        const pins = validRes.pins as PinThread[];
        expect(pin.anchor.drawing).toEqual({
          shape: 'line',
          color: '#F59E0B',
          strokeWidth: 3,
          start: { x: 0.1, y: 0.4 },
          end: { x: 0.9, y: 0.4 },
        });
        expect(pins).toHaveLength(1);
        expect(typeof validRes.lastSyncedAt).toBe('string');
      }
    });
  });
});
