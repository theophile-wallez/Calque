import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PINPR_HOST_ID } from '../content/anchor';
import { MotionRecorder } from '../content/motion';
import {
  ActionRecorder,
  executeActionStepNow,
  isSensitiveElement,
  replayActionSteps,
  type ReplayProgress,
} from '../content/recorder';
import { computePinTetherGeometry } from '../content/components/PinPopover';
import {
  SMART_LEAD_IN_MS,
  SMART_MAX_HOLD_AFTER_MS,
  SMART_MIN_HOLD_AFTER_MS,
  computeSmartSlowMoZones,
  hasActiveFinitePageAnimations,
  resolveSmartEffectiveRate,
} from '../content/smart-slowmo';
import type { ActionStep } from '../shared/types';

function mockVisibleRect(
  el: HTMLElement,
  rect = { left: 10, top: 10, width: 100, height: 32 }
): void {
  const domRect: DOMRect = {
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
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(domRect);
}

describe('recorder', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    window.history.replaceState({}, '', '/members');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('isSensitiveElement', () => {
    it('flags password, credit card, api-key, token, and data-sensitive inputs', () => {
      document.body.innerHTML = `
        <input id="pw" type="password" />
        <input id="cc" type="text" autocomplete="cc-number" />
        <input id="apikey" type="text" name="github_api_key" />
        <input id="secret" type="text" placeholder="Enter client secret" />
        <input id="custom" type="text" data-sensitive="true" />
        <input id="normal" type="email" name="work_email" placeholder="alice@acme.dev" />
        <input id="search" type="search" aria-label="Search members" />
      `;

      expect(isSensitiveElement(document.getElementById('pw')!)).toBe(true);
      expect(isSensitiveElement(document.getElementById('cc')!)).toBe(true);
      expect(isSensitiveElement(document.getElementById('apikey')!)).toBe(true);
      expect(isSensitiveElement(document.getElementById('secret')!)).toBe(true);
      expect(isSensitiveElement(document.getElementById('custom')!)).toBe(true);

      expect(isSensitiveElement(document.getElementById('normal')!)).toBe(false);
      expect(isSensitiveElement(document.getElementById('search')!)).toBe(false);
    });
  });

  describe('ActionRecorder', () => {
    it('maintains a rolling ring buffer, ignores PinPR UI, and redacts sensitive input values', () => {
      document.body.innerHTML = `
        <div id="${PINPR_HOST_ID}"><button id="pinpr-btn">PinPR Internal</button></div>
        <button data-testid="btn-a">Button A</button>
        <input id="search-box" type="text" aria-label="Search members" />
        <input id="api-key-box" type="password" aria-label="API Key" />
      `;

      const recorder = new ActionRecorder();
      recorder.start();

      try {
        // Click inside PinPR UI should be ignored
        document.getElementById('pinpr-btn')!.dispatchEvent(
          new MouseEvent('click', { bubbles: true })
        );
        expect(recorder.getRecentSteps(12)).toHaveLength(0);

        // Emit 15 clicks to verify ring buffer caps at 12
        const btnA = document.querySelector<HTMLElement>('[data-testid="btn-a"]')!;
        for (let i = 0; i < 15; i++) {
          btnA.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        }
        const capped = recorder.getRecentSteps(20);
        expect(capped).toHaveLength(12);
        expect(capped[0]?.t).toBe(0);

        recorder.clear();

        // Non-sensitive input is recorded verbatim
        const searchBox = document.getElementById('search-box') as HTMLInputElement;
        searchBox.value = 'Camille';
        searchBox.dispatchEvent(new Event('input', { bubbles: true }));

        // Sensitive input is redacted (also flushes previous pending input)
        const apiKeyBox = document.getElementById('api-key-box') as HTMLInputElement;
        apiKeyBox.value = 'ghp_superSecretToken12345';
        apiKeyBox.dispatchEvent(new Event('input', { bubbles: true }));

        const steps = recorder.getRecentSteps(10);
        expect(steps).toHaveLength(2);
        expect(steps[0]?.type).toBe('input');
        expect(steps[0]?.value).toBe('Camille');
        expect(steps[1]?.type).toBe('input');
        expect(steps[1]?.value).toBe('[redacted]');
        expect(steps[1]?.label).not.toContain('ghp_superSecretToken12345');
      } finally {
        recorder.stop();
      }
    });
  });

  describe('replayActionSteps', () => {
    it('clicks a button that reveals a hidden menu and then clicks an item inside that menu', async () => {
      document.body.innerHTML = `
        <button data-testid="open-role-menu">Assign Role</button>
        <div id="role-menu" role="menu" style="display: none;">
          <button data-testid="role-admin-item" role="menuitem">Workspace Admin</button>
        </div>
      `;

      const openBtn = document.querySelector<HTMLElement>('[data-testid="open-role-menu"]')!;
      const menu = document.getElementById('role-menu') as HTMLElement;
      const adminItem = document.querySelector<HTMLElement>('[data-testid="role-admin-item"]')!;

      mockVisibleRect(openBtn, { left: 20, top: 20, width: 120, height: 34 });
      mockVisibleRect(adminItem, { left: 20, top: 60, width: 160, height: 30 });

      let selectedRole = '';
      openBtn.addEventListener('click', () => {
        menu.style.display = 'block';
        adminItem.style.display = 'block';
      });
      adminItem.addEventListener('click', () => {
        selectedRole = 'Workspace Admin';
      });

      // Initially hide adminItem directly so isElementVisible sees display: none
      adminItem.style.display = 'none';

      const steps: ActionStep[] = [
        {
          t: 0,
          type: 'click',
          label: 'Click "Assign Role"',
          target: {
            testId: 'open-role-menu',
            cssSelector: '[data-testid="open-role-menu"]',
            tagName: 'button',
          },
        },
        {
          t: 200,
          type: 'click',
          label: 'Click "Workspace Admin"',
          target: {
            testId: 'role-admin-item',
            cssSelector: '[data-testid="role-admin-item"]',
            tagName: 'button',
          },
        },
      ];

      const progressEvents: ReplayProgress[] = [];
      const result = await replayActionSteps(steps, (p) => progressEvents.push(p));

      expect(result).toEqual({ ok: true });
      expect(menu.style.display).toBe('block');
      expect(selectedRole).toBe('Workspace Admin');
      expect(progressEvents.filter((p) => p.status === 'done')).toHaveLength(2);
    });

    it('returns failure details when a step is aborted before finding a missing target', async () => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), 30);

      const steps: ActionStep[] = [
        {
          t: 0,
          type: 'click',
          label: 'Click "Missing Button"',
          target: {
            testId: 'does-not-exist',
            cssSelector: '[data-testid="does-not-exist"]',
            tagName: 'button',
          },
        },
      ];

      const result = await replayActionSteps(steps, undefined, controller.signal);
      expect(result.ok).toBe(false);
      expect(result.failedStepIndex).toBe(0);
      expect(result.error).toMatch(/aborted/i);
    });
  });

  describe('MotionRecorder actions & executeActionStepNow', () => {
    it('captures timestamped DOM actions during motion recording and replays them live without polluting ActionRecorder', () => {
      let activeTab = 'members';
      const workspacesTab = document.createElement('button');
      workspacesTab.setAttribute('role', 'tab');
      workspacesTab.setAttribute('data-testid', 'tab-workspaces');
      workspacesTab.textContent = 'Workspaces';
      mockVisibleRect(workspacesTab, { left: 140, top: 120, width: 96, height: 32 });
      workspacesTab.addEventListener('mousedown', () => {
        activeTab = 'workspaces';
      });

      const membersTab = document.createElement('button');
      membersTab.setAttribute('role', 'tab');
      membersTab.setAttribute('data-testid', 'tab-members');
      membersTab.textContent = 'Members';
      mockVisibleRect(membersTab, { left: 40, top: 120, width: 88, height: 32 });
      membersTab.addEventListener('mousedown', () => {
        activeTab = 'members';
      });

      const searchInput = document.createElement('input');
      searchInput.setAttribute('aria-label', 'Filter members');
      mockVisibleRect(searchInput, { left: 40, top: 170, width: 200, height: 32 });

      document.body.append(membersTab, workspacesTab, searchInput);

      const motionRecorder = new MotionRecorder();
      motionRecorder.start();

      workspacesTab.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 180, clientY: 136 }));
      membersTab.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 80, clientY: 136 }));
      searchInput.value = 'audrey';
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));

      const clip = motionRecorder.stop();

      expect(clip.actions).toBeDefined();
      expect(clip.actions?.map((a) => a.label)).toEqual([
        'Click "Workspaces"',
        'Click "Members"',
        'Type "audrey" in "Filter members"',
      ]);
      expect(clip.trackedLabel).toContain('tab-workspaces');

      // Reset DOM state & start ActionRecorder to ensure synthetic live replay doesn't record itself
      activeTab = 'members';
      searchInput.value = '';
      const actionRecorder = new ActionRecorder();
      actionRecorder.start();

      const firstRes = executeActionStepNow(clip.actions![0]!);
      expect(firstRes.ok).toBe(true);
      expect(activeTab).toBe('workspaces');

      const secondRes = executeActionStepNow(clip.actions![1]!);
      expect(secondRes.ok).toBe(true);
      expect(activeTab).toBe('members');

      const thirdRes = executeActionStepNow(clip.actions![2]!);
      expect(thirdRes.ok).toBe(true);
      expect(searchInput.value).toBe('audrey');

      expect(actionRecorder.getRecentSteps(10)).toHaveLength(0);
      actionRecorder.stop();
    });
  });

  describe('smart-slowmo', () => {
    const sampleActions: ActionStep[] = [
      { t: 1000, type: 'click', label: 'Click "Workspaces"' },
      { t: 2600, type: 'click', label: 'Click "Members"' },
    ];

    it('computes and merges smart slow-mo timeline zones around actions and nearby mutation bursts', () => {
      const zones = computeSmartSlowMoZones(
        sampleActions,
        [
          { t: 1100, count: 14 },
          { t: 1450, count: 8 },
          { t: 2650, count: 12 },
        ],
        3400
      );

      expect(zones).toEqual([
        { start: 1000 - SMART_LEAD_IN_MS, end: 1450 + 220 },
        { start: 2600 - SMART_LEAD_IN_MS, end: 2600 + 420 },
      ]);

      // Close actions merge into one continuous zone
      const merged = computeSmartSlowMoZones(
        [
          { t: 500, type: 'click', label: 'A' },
          { t: 900, type: 'click', label: 'B' },
        ],
        [],
        2000
      );
      expect(merged).toHaveLength(1);
      expect(merged[0]).toEqual({ start: 500 - SMART_LEAD_IN_MS, end: 900 + 420 });
    });

    it('cruises at 1x between events, slows before actions, waits for animations/mutations to settle, and enforces max hold cap', () => {
      // Dead air before first event -> 1x cruise
      expect(
        resolveSmartEffectiveRate({
          selectedSpeed: 0.25,
          smartEnabled: true,
          currentTime: 400,
          actions: sampleActions,
          mutationBursts: [],
          lastFiredActionClipTime: null,
          hasLiveAnimations: false,
          msSinceLastLiveMutation: Infinity,
        })
      ).toEqual({ rate: 1, reason: 'cruise' });

      // Lead-in before first event -> 0.25x
      expect(
        resolveSmartEffectiveRate({
          selectedSpeed: 0.25,
          smartEnabled: true,
          currentTime: 1000 - SMART_LEAD_IN_MS + 20,
          actions: sampleActions,
          mutationBursts: [],
          lastFiredActionClipTime: null,
          hasLiveAnimations: false,
          msSinceLastLiveMutation: Infinity,
        })
      ).toEqual({ rate: 0.25, reason: 'lead-in' });

      // Immediately after click (within min hold) -> 0.25x
      expect(
        resolveSmartEffectiveRate({
          selectedSpeed: 0.25,
          smartEnabled: true,
          currentTime: 1000 + SMART_MIN_HOLD_AFTER_MS - 50,
          actions: sampleActions,
          mutationBursts: [],
          lastFiredActionClipTime: 1000,
          hasLiveAnimations: false,
          msSinceLastLiveMutation: Infinity,
        })
      ).toEqual({ rate: 0.25, reason: 'action-hold' });

      // Past min hold while page animation is still running -> stays 0.25x
      expect(
        resolveSmartEffectiveRate({
          selectedSpeed: 0.25,
          smartEnabled: true,
          currentTime: 1000 + SMART_MIN_HOLD_AFTER_MS + 200,
          actions: sampleActions,
          mutationBursts: [],
          lastFiredActionClipTime: 1000,
          hasLiveAnimations: true,
          msSinceLastLiveMutation: Infinity,
        })
      ).toEqual({ rate: 0.25, reason: 'animating' });

      // Past min hold while JS/Motion style mutations are still active -> stays 0.25x
      expect(
        resolveSmartEffectiveRate({
          selectedSpeed: 0.25,
          smartEnabled: true,
          currentTime: 1000 + SMART_MIN_HOLD_AFTER_MS + 200,
          actions: sampleActions,
          mutationBursts: [],
          lastFiredActionClipTime: 1000,
          hasLiveAnimations: false,
          msSinceLastLiveMutation: 80,
        })
      ).toEqual({ rate: 0.25, reason: 'mutating' });

      // Everything settled between events -> returns to 1x cruise
      expect(
        resolveSmartEffectiveRate({
          selectedSpeed: 0.25,
          smartEnabled: true,
          currentTime: 1000 + SMART_MIN_HOLD_AFTER_MS + 250,
          actions: sampleActions,
          mutationBursts: [],
          lastFiredActionClipTime: 1000,
          hasLiveAnimations: false,
          msSinceLastLiveMutation: 500,
        })
      ).toEqual({ rate: 1, reason: 'cruise' });

      // Hard max hold cap releases even if live animations keep reporting true
      expect(
        resolveSmartEffectiveRate({
          selectedSpeed: 0.25,
          smartEnabled: true,
          currentTime: 1000 + SMART_MAX_HOLD_AFTER_MS + 10,
          actions: sampleActions,
          mutationBursts: [],
          lastFiredActionClipTime: 1000,
          hasLiveAnimations: true,
          msSinceLastLiveMutation: 10,
        })
      ).toEqual({ rate: 1, reason: 'cruise' });

      // Smart disabled -> constant slow-mo everywhere
      expect(
        resolveSmartEffectiveRate({
          selectedSpeed: 0.5,
          smartEnabled: false,
          currentTime: 400,
          actions: sampleActions,
          mutationBursts: [],
          lastFiredActionClipTime: null,
          hasLiveAnimations: false,
          msSinceLastLiveMutation: Infinity,
        })
      ).toEqual({ rate: 0.5, reason: 'constant' });
    });

    it('detects finite running host animations and ignores infinite spinners', () => {
      const origGetAnimations = document.getAnimations;
      const finiteAnim = {
        playState: 'running',
        effect: {
          getComputedTiming: () => ({ iterations: 1, duration: 250, activeDuration: 250 }),
        },
      } as unknown as Animation;
      const infiniteSpinner = {
        playState: 'running',
        effect: {
          getComputedTiming: () => ({
            iterations: Infinity,
            duration: 1000,
            activeDuration: Infinity,
          }),
        },
      } as unknown as Animation;

      try {
        document.getAnimations = vi.fn(() => [infiniteSpinner]);
        expect(hasActiveFinitePageAnimations()).toBe(false);

        document.getAnimations = vi.fn(() => [infiniteSpinner, finiteAnim]);
        expect(hasActiveFinitePageAnimations()).toBe(true);
      } finally {
        document.getAnimations = origGetAnimations;
      }
    });
  });

  describe('computePinTetherGeometry', () => {
    const card = { left: 400, top: 200, width: 432, height: 360 };

    it('connects to the left edge when the pin sits to the left of the popover', () => {
      const tether = computePinTetherGeometry({ x: 300, y: 396 }, card);
      expect(tether).not.toBeNull();
      expect(tether?.endX).toBe(400);
      expect(tether?.endY).toBeCloseTo(380, 1);
      expect(tether?.path).toMatch(/^M .+ C .+/);
    });

    it('connects to the top edge when the popover is dragged below the pin', () => {
      const tether = computePinTetherGeometry({ x: 600, y: 120 }, card);
      expect(tether).not.toBeNull();
      expect(tether?.endY).toBe(200);
      expect(tether?.endX).toBeCloseTo(616, 1);
    });

    it('returns null when the popover is dragged directly over the pin marker', () => {
      const tether = computePinTetherGeometry({ x: 500, y: 340 }, card);
      expect(tether).toBeNull();
    });

    it('glides continuously around the rounded corner with zero teleport jump and preserves S-curve Bezier curvature', () => {
      let prev = computePinTetherGeometry({ x: 300, y: 660 }, card);
      expect(prev).not.toBeNull();
      for (let x = 301; x <= 460; x += 2) {
        const curr = computePinTetherGeometry({ x, y: 660 }, card);
        expect(curr).not.toBeNull();
        const jump = Math.hypot(curr!.endX - prev!.endX, curr!.endY - prev!.endY);
        expect(jump).toBeLessThan(3);
        prev = curr;
      }

      // Off-axis diagonal pin should produce a genuine curved S-curve (control points bow off straight chord)
      const diag = computePinTetherGeometry({ x: 240, y: 540 }, card);
      expect(diag).not.toBeNull();
      const match = diag!.path.match(/^M ([\d.-]+) ([\d.-]+) C ([\d.-]+) ([\d.-]+), ([\d.-]+) ([\d.-]+), ([\d.-]+) ([\d.-]+)$/);
      expect(match).not.toBeNull();
      const [, sx, sy, c1x, c1y, , , ex, ey] = match!.map(Number);
      const chordLen = Math.hypot(ex! - sx!, ey! - sy!);
      const cross = Math.abs((c1x! - sx!) * (ey! - sy!) - (c1y! - sy!) * (ex! - sx!));
      const perpDist = cross / chordLen;
      expect(perpDist).toBeGreaterThan(10);
    });
  });
});
