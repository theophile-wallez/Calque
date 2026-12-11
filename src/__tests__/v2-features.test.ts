import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pollGithubDeviceFlow, startGithubDeviceFlow } from '../background/device-flow';
import { createLinearIssueFromPin, listLinearTeams } from '../background/linear-client';
import { createElementAnchor, resolveElementAnchor } from '../content/anchor';
import { measureElementDistances } from '../content/inspector';
import {
  PINPR_SET_TIME_SCALE_EVENT,
  getPageTimeScale,
  installMainWorldBridge,
  setPageTimeScale,
} from '../content/main-world';
import type { PinThread } from '../shared/types';

function mockRect(
  el: HTMLElement,
  rect: { left: number; top: number; width: number; height: number }
): DOMRect {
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
  return fullRect;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeSamplePin(): PinThread {
  return {
    id: 'pin-v2-001',
    githubCommentId: 321,
    githubCommentUrl: 'https://github.com/mistralai/dashboard/pull/42#issuecomment-321',
    pr: { owner: 'mistralai', repo: 'dashboard', prNumber: 42 },
    status: 'open',
    category: 'design',
    author: 'camille',
    createdAt: '2026-12-11T09:00:00.000Z',
    updatedAt: '2026-12-11T09:00:00.000Z',
    body: 'Increase spacing between role badge and dropdown arrow to 8px',
    replies: [
      {
        id: 'r1',
        author: 'lucas',
        body: 'Should we move this to a follow-up ticket?',
        createdAt: '2026-12-11T09:10:00.000Z',
      },
    ],
    anchor: {
      route: '/members',
      testId: 'role-trigger-m1',
      cssSelector: '[data-testid="role-trigger-m1"]',
      xpath: '//*[@data-testid="role-trigger-m1"]',
      tagName: 'button',
      reactComponent: 'MembersTable > RoleDropdown',
      debugSource: { fileName: 'src/components/RoleDropdown.tsx', lineNumber: 92 },
      offsetRatio: { x: 0.5, y: 0.5 },
      region: { x: 0.1, y: 0.2, width: 0.6, height: 0.5 },
    },
    context: {
      url: 'https://pr-42.preview.mistral.ai/members',
      route: '/members',
      viewport: { width: 1440, height: 900, dpr: 2 },
      colorScheme: 'dark',
      userAgent: 'Chrome/130',
    },
    replaySteps: [
      {
        t: 0,
        type: 'click',
        label: 'Click "Workspace Admin"',
        target: {
          testId: 'role-trigger-m1',
          cssSelector: '[data-testid="role-trigger-m1"]',
          tagName: 'button',
        },
      },
    ],
  };
}

describe('v0.2 features', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    window.history.replaceState({}, '', '/members');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('measureElementDistances', () => {
    it('measures top, right, bottom, and left inner spacing to containing parent', () => {
      const parent = document.createElement('div');
      const child = document.createElement('button');
      parent.appendChild(child);
      document.body.appendChild(parent);

      mockRect(parent, { left: 100, top: 50, width: 300, height: 120 });
      mockRect(child, { left: 124, top: 66, width: 100, height: 40 });

      const measurement = measureElementDistances(child);
      expect(measurement).not.toBeNull();
      expect(measurement?.mode).toBe('element-to-parent');

      // Top = 16, Right = 176 (400 - 224), Bottom = 64 (170 - 106), Left = 24
      const distances = measurement?.lines.map((l) => ({
        orientation: l.orientation,
        distance: l.distance,
      }));
      expect(distances).toEqual([
        { orientation: 'vertical', distance: 16 },
        { orientation: 'horizontal', distance: 176 },
        { orientation: 'vertical', distance: 64 },
        { orientation: 'horizontal', distance: 24 },
      ]);
    });

    it('measures horizontal and vertical gaps between separate elements (with guide when misaligned)', () => {
      const boxA = document.createElement('div');
      const boxB = document.createElement('div');
      const boxC = document.createElement('div');
      document.body.append(boxA, boxB, boxC);

      // Horizontal siblings aligned vertically
      mockRect(boxA, { left: 100, top: 100, width: 80, height: 40 });
      mockRect(boxB, { left: 204, top: 100, width: 80, height: 40 });

      const horiz = measureElementDistances(boxA, boxB);
      expect(horiz?.mode).toBe('element-to-element');
      expect(horiz?.lines).toHaveLength(1);
      expect(horiz?.lines[0]).toMatchObject({
        orientation: 'horizontal',
        distance: 24,
        x1: 180,
        x2: 204,
      });
      expect(horiz?.lines[0]?.guide).toBeUndefined();

      // Diagonally offset box -> both horizontal gap (40px) and vertical gap (30px) with dashed guides
      mockRect(boxC, { left: 220, top: 170, width: 60, height: 40 });
      const diag = measureElementDistances(boxA, boxC);
      expect(diag?.mode).toBe('element-to-element');
      const hLine = diag?.lines.find((l) => l.orientation === 'horizontal');
      const vLine = diag?.lines.find((l) => l.orientation === 'vertical');
      expect(hLine?.distance).toBe(40);
      expect(hLine?.guide).toBeDefined();
      expect(vLine?.distance).toBe(30);
      expect(vLine?.guide).toBeDefined();
    });

    it('measures 4 inner edge-to-edge padding lines when one element contains the other', () => {
      const container = document.createElement('section');
      const inner = document.createElement('div');
      container.appendChild(inner);
      document.body.appendChild(container);

      mockRect(container, { left: 50, top: 40, width: 400, height: 200 });
      mockRect(inner, { left: 70, top: 60, width: 350, height: 150 });

      const innerToOuter = measureElementDistances(inner, container);
      expect(innerToOuter?.mode).toBe('element-to-element');
      expect(innerToOuter?.lines.map((l) => l.distance)).toEqual([20, 30, 30, 20]);

      const outerToInner = measureElementDistances(container, inner);
      expect(outerToInner?.mode).toBe('element-to-element');
      expect(outerToInner?.lines.map((l) => l.distance)).toEqual([20, 30, 30, 20]);
    });
  });

  describe('GitHub Device Flow', () => {
    it('starts Device Flow and returns deviceCode, userCode, verificationUri, expiresIn, and interval', async () => {
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
        jsonResponse({
          device_code: 'dev_code_xyz',
          user_code: 'ABCD-1234',
          verification_uri: 'https://github.com/login/device',
          expires_in: 900,
          interval: 5,
        })
      );

      const started = await startGithubDeviceFlow('Ov23liTestClient', fetchMock);
      expect(started).toEqual({
        deviceCode: 'dev_code_xyz',
        userCode: 'ABCD-1234',
        verificationUri: 'https://github.com/login/device',
        expiresIn: 900,
        interval: 5,
      });

      const [url, init] = fetchMock.mock.calls[0]!;
      expect(url).toBe('https://github.com/login/device/code');
      expect(init?.method).toBe('POST');
      expect(String(init?.body)).toContain('client_id=Ov23liTestClient');
      expect(String(init?.body)).toContain('scope=repo');
    });

    it('handles pending, slow_down, authorized, expired, and denied poll states', async () => {
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(jsonResponse({ error: 'authorization_pending' }))
        .mockResolvedValueOnce(jsonResponse({ error: 'slow_down', interval: 10 }))
        .mockResolvedValueOnce(
          jsonResponse({ access_token: 'gho_fresh_token', token_type: 'bearer', scope: 'repo' })
        )
        .mockResolvedValueOnce(
          jsonResponse({ error: 'expired_token', error_description: 'Code expired' })
        )
        .mockResolvedValueOnce(
          jsonResponse({ error: 'access_denied', error_description: 'User cancelled' })
        );

      const pending = await pollGithubDeviceFlow('cid', 'dcode', fetchMock);
      expect(pending).toEqual({ status: 'pending' });

      const slowDown = await pollGithubDeviceFlow('cid', 'dcode', fetchMock);
      expect(slowDown).toEqual({ status: 'slow_down', interval: 10 });

      const authorized = await pollGithubDeviceFlow('cid', 'dcode', fetchMock);
      expect(authorized).toEqual({ status: 'authorized', accessToken: 'gho_fresh_token' });

      const expired = await pollGithubDeviceFlow('cid', 'dcode', fetchMock);
      expect(expired).toEqual({ status: 'expired', error: 'Code expired' });

      const denied = await pollGithubDeviceFlow('cid', 'dcode', fetchMock);
      expect(denied).toEqual({ status: 'denied', error: 'User cancelled' });
    });

    it('rejects empty client IDs or API errors', async () => {
      await expect(startGithubDeviceFlow('   ')).rejects.toThrow(/Client ID is required/i);

      const errFetch = vi.fn<typeof fetch>().mockResolvedValue(
        jsonResponse({ error: 'incorrect_client_credentials', error_description: 'Bad client_id' }, 400)
      );
      await expect(startGithubDeviceFlow('bad-id', errFetch)).rejects.toThrow('Bad client_id');
    });
  });

  describe('Linear GraphQL client', () => {
    it('listLinearTeams queries teams and maps id, key, and name', async () => {
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
        jsonResponse({
          data: {
            teams: {
              nodes: [
                { id: 'team-1', key: 'IAM', name: 'Identity Access Management' },
                { id: 'team-2', key: 'DES', name: 'Design Systems' },
              ],
            },
          },
        })
      );

      const teams = await listLinearTeams('lin_api_secret_123', fetchMock);
      expect(teams).toEqual([
        { id: 'team-1', key: 'IAM', name: 'Identity Access Management' },
        { id: 'team-2', key: 'DES', name: 'Design Systems' },
      ]);

      const [url, init] = fetchMock.mock.calls[0]!;
      expect(url).toBe('https://api.linear.app/graphql');
      expect((init?.headers as Record<string, string>)['Authorization']).toBe('lin_api_secret_123');
    });

    it('createLinearIssueFromPin sends GraphQL mutation and returns identifier, url, and title', async () => {
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
        jsonResponse({
          data: {
            issueCreate: {
              success: true,
              issue: {
                identifier: 'IAM-4999',
                url: 'https://linear.app/mistral-ai/issue/IAM-4999',
                title: '[Design] Increase spacing between role badge and dropdown arrow to 8px',
              },
            },
          },
        })
      );

      const pin = makeSamplePin();
      const created = await createLinearIssueFromPin('lin_oauth_tok_99', 'team-1', pin, fetchMock);

      expect(created).toEqual({
        identifier: 'IAM-4999',
        url: 'https://linear.app/mistral-ai/issue/IAM-4999',
        title: '[Design] Increase spacing between role badge and dropdown arrow to 8px',
      });

      const [, init] = fetchMock.mock.calls[0]!;
      expect((init?.headers as Record<string, string>)['Authorization']).toBe(
        'Bearer lin_oauth_tok_99'
      );
      const parsedBody = JSON.parse(String(init?.body)) as {
        variables: { input: { teamId: string; title: string; description: string } };
      };
      expect(parsedBody.variables.input.teamId).toBe('team-1');
      expect(parsedBody.variables.input.title).toContain('[Design]');
      expect(parsedBody.variables.input.description).toContain('src/components/RoleDropdown.tsx:92');
      expect(parsedBody.variables.input.description).toContain('#calque=pin-v2-001');
      expect(parsedBody.variables.input.description).toContain('Area selection');
    });

    it('throws descriptive error when Linear returns GraphQL errors', async () => {
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
        jsonResponse({ errors: [{ message: 'Authentication required' }] }, 401)
      );

      await expect(listLinearTeams('bad_key', fetchMock)).rejects.toThrow(
        'Authentication required'
      );
    });
  });

  describe('Region anchor creation and projection', () => {
    it('stores normalized region coordinates and projects regionRect + top-right pinPoint after resize/move', async () => {
      document.body.innerHTML = `<section data-testid="members-card">Members Card</section>`;
      const card = document.querySelector('[data-testid="members-card"]') as HTMLElement;

      // Initial element box: (100, 200) 400x200
      const rectSpy = vi.spyOn(card, 'getBoundingClientRect').mockReturnValue({
        x: 100,
        y: 200,
        left: 100,
        top: 200,
        width: 400,
        height: 200,
        right: 500,
        bottom: 400,
        toJSON: () => ({}),
      });

      // Dragged region: (140, 250) 200x100 -> normalized { x: 0.1, y: 0.25, width: 0.5, height: 0.5 }
      const anchor = await createElementAnchor(card, 340, 250, {
        left: 140,
        top: 250,
        width: 200,
        height: 100,
      });

      expect(anchor.region).toEqual({
        x: 0.1,
        y: 0.25,
        width: 0.5,
        height: 0.5,
      });

      // Resolve at original size
      const resolvedInitial = resolveElementAnchor(anchor, '/members');
      expect(resolvedInitial.status).toBe('exact');
      expect(resolvedInitial.regionRect).toEqual({
        x: 140,
        y: 250,
        width: 200,
        height: 100,
      });
      // Pin badge sits at top-right corner of the region rectangle
      expect(resolvedInitial.pinPoint).toEqual({
        x: 340,
        y: 250,
      });

      // Element shifts & resizes to (200, 100) 600x300 -> region projects proportionally!
      rectSpy.mockReturnValue({
        x: 200,
        y: 100,
        left: 200,
        top: 100,
        width: 600,
        height: 300,
        right: 800,
        bottom: 400,
        toJSON: () => ({}),
      });

      const resolvedShifted = resolveElementAnchor(anchor, '/members');
      expect(resolvedShifted.regionRect).toEqual({
        x: 260,
        y: 175,
        width: 300,
        height: 150,
      });
      expect(resolvedShifted.pinPoint).toEqual({
        x: 560,
        y: 175,
      });
    });
  });

  describe('Slow-Motion Time Dilation (CSS/WAAPI + JS/Motion rAF clock)', () => {
    afterEach(() => {
      setPageTimeScale(1);
    });

    it('keeps virtual performance.now() continuous & slowed across rate changes and responds to pinpr:set-time-scale', async () => {
      installMainWorldBridge();
      expect(getPageTimeScale()).toBe(1);

      const t0 = performance.now();
      window.dispatchEvent(
        new CustomEvent(PINPR_SET_TIME_SCALE_EVENT, { detail: { rate: 0.25 } })
      );
      expect(getPageTimeScale()).toBe(0.25);

      const tAfterSwitch = performance.now();
      // Continuous clock: switching rates never jumps backwards or leaps ahead
      expect(tAfterSwitch).toBeGreaterThanOrEqual(t0);
      expect(tAfterSwitch - t0).toBeLessThan(30);

      await new Promise((r) => setTimeout(r, 80));
      const tSlow = performance.now();
      const slowElapsed = tSlow - tAfterSwitch;
      // 80ms wall-clock at 0.25x should advance ~20ms (well below 55ms)
      expect(slowElapsed).toBeGreaterThan(2);
      expect(slowElapsed).toBeLessThan(55);

      // Restore back to 1x smoothly
      setPageTimeScale(1);
      expect(getPageTimeScale()).toBe(1);
      const tRestored = performance.now();
      expect(tRestored).toBeGreaterThanOrEqual(tSlow);
    });

    it('scales playbackRate on document.getAnimations() for host elements while skipping PinPR host animations', () => {
      installMainWorldBridge();
      document.body.innerHTML = `
        <div id="host-menu">Menu</div>
        <div id="pinpr-extension-root"><div id="pinpr-inner">PinPR</div></div>
      `;
      const hostEl = document.getElementById('host-menu')!;
      const pinprInner = document.getElementById('pinpr-inner')!;

      const hostAnim = {
        playbackRate: 1,
        effect: { target: hostEl },
      } as unknown as Animation;
      const pinprAnim = {
        playbackRate: 1,
        effect: { target: pinprInner },
      } as unknown as Animation;

      // Make instanceof KeyframeEffect work in happy-dom if unavailable
      const origKeyframeEffect = (globalThis as Record<string, unknown>).KeyframeEffect;
      class MockKeyframeEffect {
        target: Element;
        constructor(target: Element) {
          this.target = target;
        }
      }
      (globalThis as Record<string, unknown>).KeyframeEffect = MockKeyframeEffect;
      (hostAnim as unknown as { effect: unknown }).effect = new MockKeyframeEffect(hostEl);
      (pinprAnim as unknown as { effect: unknown }).effect = new MockKeyframeEffect(pinprInner);

      const origGetAnims = document.getAnimations;
      document.getAnimations = () => [hostAnim, pinprAnim];

      try {
        setPageTimeScale(0.25);
        expect(hostAnim.playbackRate).toBeCloseTo(0.25, 4);
        // PinPR's own UI animations remain untouched at 1x!
        expect(pinprAnim.playbackRate).toBe(1);

        setPageTimeScale(0.1);
        expect(hostAnim.playbackRate).toBeCloseTo(0.1, 4);
        expect(pinprAnim.playbackRate).toBe(1);

        setPageTimeScale(1);
        expect(hostAnim.playbackRate).toBeCloseTo(1, 4);
      } finally {
        document.getAnimations = origGetAnims;
        (globalThis as Record<string, unknown>).KeyframeEffect = origKeyframeEffect;
      }
    });
  });
});
