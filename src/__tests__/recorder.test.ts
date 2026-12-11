import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PINPR_HOST_ID } from '../content/anchor';
import {
  ActionRecorder,
  isSensitiveElement,
  replayActionSteps,
  type ReplayProgress,
} from '../content/recorder';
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
});
