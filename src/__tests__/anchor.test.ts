import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildResilientCssSelector,
  createElementAnchor,
  isInsidePinPrUi,
  isStableId,
  PINPR_HOST_ID,
  resolveElementAnchor,
} from '../content/anchor';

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

describe('anchor', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    window.history.replaceState({}, '', '/members');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('isStableId', () => {
    it('accepts human-authored semantic IDs', () => {
      expect(isStableId('invite-member-btn')).toBe(true);
      expect(isStableId('workspace_header')).toBe(true);
      expect(isStableId('mainContent')).toBe(true);
    });

    it('rejects ephemeral framework, numeric, UUID, and hashed IDs', () => {
      expect(isStableId(':r0:')).toBe(false);
      expect(isStableId(':r1a:')).toBe(false);
      expect(isStableId('radix-12')).toBe(false);
      expect(isStableId('headlessui-menu-button-3')).toBe(false);
      expect(isStableId('react-aria-45')).toBe(false);
      expect(isStableId('123456')).toBe(false);
      expect(isStableId('550e8400-e29b-41d4-a716-446655440000')).toBe(false);
      expect(isStableId('item-a1b2c3d4e5')).toBe(false);
      expect(isStableId('')).toBe(false);
    });
  });

  describe('buildResilientCssSelector', () => {
    it('prefers stable ID, then data-testid, then aria-label, ignoring hashed/Tailwind classes', () => {
      document.body.innerHTML = `
        <main>
          <button id="stable-save" class="hover:bg-red-500 bg-[#fa520f] css-1x9ab2">Save</button>
          <button id=":r1:" data-testid="invite-btn" class="px-4 py-2">Invite</button>
          <button aria-label="Close modal" class="btn_hash__a9c2d hover:opacity-80">X</button>
          <div class="toolbar">
            <button class="action-pill hover:bg-gray-100 active">Export CSV</button>
          </div>
        </main>
      `;

      const saveBtn = document.getElementById('stable-save') as HTMLElement;
      expect(buildResilientCssSelector(saveBtn)).toBe('#stable-save');

      const inviteBtn = document.querySelector('[data-testid="invite-btn"]') as HTMLElement;
      expect(buildResilientCssSelector(inviteBtn)).toBe('[data-testid="invite-btn"]');

      const closeBtn = document.querySelector('[aria-label="Close modal"]') as HTMLElement;
      expect(buildResilientCssSelector(closeBtn)).toBe('button[aria-label="Close modal"]');

      const exportBtn = document.querySelector('.action-pill') as HTMLElement;
      const exportSelector = buildResilientCssSelector(exportBtn);
      expect(exportSelector).not.toContain('hover:');
      expect(exportSelector).not.toContain('.active');
      expect(document.querySelector(exportSelector)).toBe(exportBtn);
    });
  });

  describe('createElementAnchor & resolveElementAnchor', () => {
    it('resolves exact match by testId and computes accurate pinPoint coordinates', async () => {
      document.body.innerHTML = `<button data-testid="create-key-btn">Create API Key</button>`;
      const btn = document.querySelector<HTMLElement>('[data-testid="create-key-btn"]')!;
      mockVisibleRect(btn, { left: 100, top: 200, width: 120, height: 40 });

      const anchor = await createElementAnchor(btn, 160, 220);
      expect(anchor.testId).toBe('create-key-btn');
      expect(anchor.route).toBe('/members');
      expect(anchor.offsetRatio).toEqual({ x: 0.5, y: 0.5 });

      const resolved = resolveElementAnchor(anchor, '/members');
      expect(resolved.status).toBe('exact');
      expect(resolved.score).toBe(1.0);
      expect(resolved.element).toBe(btn);
      expect(resolved.pinPoint).toEqual({ x: 160, y: 220 });
    });

    it('resolves exact match by stable id and by cssSelector', async () => {
      document.body.innerHTML = `
        <section>
          <button id="rotate-key">Rotate</button>
          <div class="card-footer"><button class="secondary-action">Cancel</button></div>
        </section>
      `;
      const rotateBtn = document.getElementById('rotate-key') as HTMLElement;
      const cancelBtn = document.querySelector<HTMLElement>('.secondary-action')!;
      mockVisibleRect(rotateBtn, { left: 10, top: 10, width: 80, height: 32 });
      mockVisibleRect(cancelBtn, { left: 10, top: 60, width: 80, height: 32 });

      const idAnchor = await createElementAnchor(rotateBtn, 50, 26);
      const idResolved = resolveElementAnchor(idAnchor, '/members');
      expect(idResolved.status).toBe('exact');
      expect(idResolved.score).toBe(0.98);
      expect(idResolved.element).toBe(rotateBtn);

      const cssAnchor = await createElementAnchor(cancelBtn, 50, 76);
      const cssResolved = resolveElementAnchor(cssAnchor, '/members');
      expect(cssResolved.status).toBe('exact');
      expect(cssResolved.score).toBe(0.92);
      expect(cssResolved.element).toBe(cancelBtn);
    });

    it('falls back to fuzzy match via aria-label when DOM structure and classes change', async () => {
      document.body.innerHTML = `
        <div class="old-wrapper">
          <button class="old-btn" aria-label="Change role for Camille">Admin</button>
        </div>
      `;
      const oldBtn = document.querySelector<HTMLElement>('button')!;
      mockVisibleRect(oldBtn, { left: 20, top: 30, width: 100, height: 30 });

      const anchor = await createElementAnchor(oldBtn, 70, 45);

      // Simulate DOM refactor: wrapper, classes, and position completely changed, aria-label preserved
      document.body.innerHTML = `
        <section class="new-layout">
          <div class="new-inner">
            <span>Spacer</span>
            <button class="redesigned-trigger" aria-label="Change role for Camille">Workspace Admin</button>
          </div>
        </section>
      `;
      const newBtn = document.querySelector<HTMLElement>('button.redesigned-trigger')!;
      mockVisibleRect(newBtn, { left: 300, top: 120, width: 140, height: 36 });

      // Force cssSelector to not match so Tier 4 (ariaLabel) is exercised
      anchor.cssSelector = '.old-wrapper > button.old-btn';

      const resolved = resolveElementAnchor(anchor, '/members');
      expect(resolved.status).toBe('fuzzy');
      expect(resolved.score).toBe(0.85);
      expect(resolved.element).toBe(newBtn);
    });

    it('falls back to fuzzy match via textSnippet when selector, aria-label, and xpath break', async () => {
      document.body.innerHTML = `<div class="v1"><button class="v1-btn">Send Invitation</button></div>`;
      const v1Btn = document.querySelector<HTMLElement>('button')!;
      mockVisibleRect(v1Btn, { left: 0, top: 0, width: 120, height: 36 });

      const anchor = await createElementAnchor(v1Btn, 60, 18);

      document.body.innerHTML = `
        <article>
          <p>Different tree</p>
          <aside><div><button class="v2-primary">Send Invitation</button></div></aside>
        </article>
      `;
      const v2Btn = document.querySelector<HTMLElement>('button.v2-primary')!;
      mockVisibleRect(v2Btn, { left: 40, top: 80, width: 130, height: 38 });

      const resolved = resolveElementAnchor(
        {
          ...anchor,
          cssSelector: '.v1 > button.v1-btn',
          xpath: '/html/body/div/button',
        },
        '/members'
      );
      expect(resolved.status).toBe('fuzzy');
      expect(resolved.score).toBe(0.72);
      expect(resolved.element).toBe(v2Btn);
    });

    it('returns detached when currentRoute does not match anchor route', async () => {
      document.body.innerHTML = `<button data-testid="invite-btn">Invite</button>`;
      const btn = document.querySelector<HTMLElement>('[data-testid="invite-btn"]')!;
      mockVisibleRect(btn, { left: 10, top: 10, width: 100, height: 30 });

      const anchor = await createElementAnchor(btn, 50, 25);
      const resolved = resolveElementAnchor(anchor, '/api-keys');

      expect(resolved).toEqual({
        element: null,
        status: 'detached',
        score: 0,
        rect: null,
        pinPoint: null,
        regionRect: null,
      });
    });

    it('reads debugSource from both data-calque-source and legacy data-pinpr-source attributes', async () => {
      document.body.innerHTML = `
        <div data-calque-source="src/components/NewCard.tsx:18">
          <button id="calque-btn">New</button>
        </div>
        <div data-pinpr-source="src/components/LegacyCard.tsx:42">
          <button id="legacy-btn">Legacy</button>
        </div>
      `;
      const calqueBtn = document.getElementById('calque-btn') as HTMLElement;
      const legacyBtn = document.getElementById('legacy-btn') as HTMLElement;
      mockVisibleRect(calqueBtn, { left: 10, top: 10, width: 80, height: 32 });
      mockVisibleRect(legacyBtn, { left: 10, top: 60, width: 80, height: 32 });

      const calqueAnchor = await createElementAnchor(calqueBtn, 50, 26);
      expect(calqueAnchor.debugSource).toEqual({
        fileName: 'src/components/NewCard.tsx',
        lineNumber: 18,
      });

      const legacyAnchor = await createElementAnchor(legacyBtn, 50, 76);
      expect(legacyAnchor.debugSource).toEqual({
        fileName: 'src/components/LegacyCard.tsx',
        lineNumber: 42,
      });
    });
  });

  describe('isInsidePinPrUi', () => {
    it('detects host element, children, shadow DOM nodes, and data-pinpr-ui markers', () => {
      const host = document.createElement('div');
      host.id = PINPR_HOST_ID;
      document.body.appendChild(host);

      const shadow = host.attachShadow({ mode: 'open' });
      const innerBtn = document.createElement('button');
      shadow.appendChild(innerBtn);

      const tagged = document.createElement('div');
      tagged.setAttribute('data-pinpr-ui', 'true');
      const taggedChild = document.createElement('span');
      tagged.appendChild(taggedChild);
      document.body.appendChild(tagged);

      const pageBtn = document.createElement('button');
      document.body.appendChild(pageBtn);

      expect(isInsidePinPrUi(host)).toBe(true);
      expect(isInsidePinPrUi(innerBtn)).toBe(true);
      expect(isInsidePinPrUi(taggedChild)).toBe(true);
      expect(isInsidePinPrUi(pageBtn)).toBe(false);
      expect(isInsidePinPrUi(null)).toBe(false);
    });
  });
});
