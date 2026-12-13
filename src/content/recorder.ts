import type { ActionStep } from '../shared/types';
import {
  buildResilientCssSelector,
  getAccessibleLabel,
  getCurrentRoute,
  getImplicitRole,
  getNormalizedTextSnippet,
  isElementVisible,
  isInsidePinPrUi,
  isStableId,
  normalizeRoute,
} from './anchor';

const SENSITIVE_AUTOCOMPLETE_EXACT = new Set([
  'current-password',
  'new-password',
  'one-time-code',
]);

const SENSITIVE_FIELD_RE =
  /(?:^|[\s_-])(?:pass(?:word|wd|code)?|secret|token|api[-_]?key|auth(?:orization)?|bearer|jwt|ssn|social[-_]?security|credit[-_]?card|card[-_]?num(?:ber)?|cvv|cvc|csc|otp|2fa|totp|private[-_]?key|pin[-_]?code)(?:$|[\s_-])|password|secret|apikey|api_key|creditcard|cardnumber|socialsecurity/i;

/**
 * Returns true if an element appears to hold sensitive data (passwords, tokens,
 * credit cards, secrets, OTPs, SSNs, etc.) that must never be recorded verbatim.
 */
export function isSensitiveElement(el: Element): boolean {
  const tag = el.tagName.toLowerCase();

  if (el.getAttribute('data-sensitive') === 'true' || el.hasAttribute('data-pinpr-redact')) {
    return true;
  }

  if (tag === 'input') {
    const type = (el.getAttribute('type') ?? 'text').toLowerCase();
    if (type === 'password' || type === 'hidden') {
      return true;
    }
  }

  const autocomplete = (el.getAttribute('autocomplete') ?? '').trim().toLowerCase();
  if (autocomplete) {
    for (const token of autocomplete.split(/\s+/)) {
      if (SENSITIVE_AUTOCOMPLETE_EXACT.has(token) || token.startsWith('cc-')) {
        return true;
      }
    }
  }

  const attrsToInspect = [
    el.getAttribute('name'),
    el.getAttribute('id'),
    el.getAttribute('aria-label'),
    el.getAttribute('placeholder'),
    el.getAttribute('data-testid'),
  ];

  for (const attr of attrsToInspect) {
    if (attr && SENSITIVE_FIELD_RE.test(attr)) {
      return true;
    }
  }

  return false;
}

const MAX_BUFFER_SIZE = 12;
const INPUT_DEBOUNCE_MS = 400;
export const RECORDED_KEYS = new Set(['Enter', ' ', 'Space', 'ArrowDown', 'ArrowUp', 'Tab']);

let syntheticReplayDepth = 0;

/**
 * Returns true while Calque is synthetically dispatching a replayed DOM action,
 * so ActionRecorder and MotionRecorder never record their own replay events.
 */
export function isReplayingSyntheticAction(): boolean {
  return syntheticReplayDepth > 0;
}

export function withSyntheticReplayGuard<T>(fn: () => T): T {
  syntheticReplayDepth += 1;
  try {
    return fn();
  } finally {
    syntheticReplayDepth = Math.max(0, syntheticReplayDepth - 1);
  }
}

const INTERACTIVE_SELECTOR = [
  'button',
  'a[href]',
  'a',
  '[role="button"]',
  '[role="menuitem"]',
  '[role="tab"]',
  '[role="option"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="switch"]',
  'summary',
  'label',
  'input[type="submit"]',
  'input[type="button"]',
  'input[type="checkbox"]',
  'input[type="radio"]',
].join(', ');

interface BufferedStep {
  ts: number;
  step: Omit<ActionStep, 't'>;
}

const routeSubscribers = new Set<(route: string) => void>();
let origHistoryPushState: History['pushState'] | null = null;
let origHistoryReplaceState: History['replaceState'] | null = null;
let patchedHistoryPushState: History['pushState'] | null = null;
let patchedHistoryReplaceState: History['replaceState'] | null = null;
let routeHooksInstalled = false;

function notifyRouteSubscribers(): void {
  const route = getCurrentRoute();
  for (const cb of Array.from(routeSubscribers)) {
    try {
      cb(route);
    } catch {
      // Isolate subscriber errors
    }
  }
}

function installRouteHooks(): void {
  if (routeHooksInstalled || typeof window === 'undefined') return;
  routeHooksInstalled = true;

  window.addEventListener('popstate', notifyRouteSubscribers);
  window.addEventListener('hashchange', notifyRouteSubscribers);

  if (window.history) {
    const rawPush = window.history.pushState;
    const rawReplace = window.history.replaceState;
    origHistoryPushState = rawPush;
    origHistoryReplaceState = rawReplace;

    const wrappedPush: History['pushState'] = function pushState(
      this: History,
      data,
      unused,
      url
    ) {
      const result = rawPush.call(this, data, unused, url);
      notifyRouteSubscribers();
      return result;
    };

    const wrappedReplace: History['replaceState'] = function replaceState(
      this: History,
      data,
      unused,
      url
    ) {
      const result = rawReplace.call(this, data, unused, url);
      notifyRouteSubscribers();
      return result;
    };

    patchedHistoryPushState = wrappedPush;
    patchedHistoryReplaceState = wrappedReplace;

    try {
      window.history.pushState = wrappedPush;
      window.history.replaceState = wrappedReplace;
    } catch {
      // Ignore read-only history environments
    }
  }
}

function uninstallRouteHooks(): void {
  if (!routeHooksInstalled || typeof window === 'undefined') return;
  routeHooksInstalled = false;

  window.removeEventListener('popstate', notifyRouteSubscribers);
  window.removeEventListener('hashchange', notifyRouteSubscribers);

  if (window.history) {
    try {
      if (
        origHistoryPushState &&
        window.history.pushState === patchedHistoryPushState
      ) {
        window.history.pushState = origHistoryPushState;
      }
      if (
        origHistoryReplaceState &&
        window.history.replaceState === patchedHistoryReplaceState
      ) {
        window.history.replaceState = origHistoryReplaceState;
      }
    } catch {
      // Ignore read-only history environments
    }
  }

  origHistoryPushState = null;
  origHistoryReplaceState = null;
  patchedHistoryPushState = null;
  patchedHistoryReplaceState = null;
}

/**
 * Shared ref-counted SPA route subscription. Patches `history.pushState` and
 * `history.replaceState` at most once across all subscribers and restores the
 * native methods cleanly when the last subscriber unsubscribes.
 */
export function subscribeToRouteChanges(
  cb: (route: string) => void
): () => void {
  routeSubscribers.add(cb);
  if (routeSubscribers.size === 1) {
    installRouteHooks();
  }

  let active = true;
  return () => {
    if (!active) return;
    active = false;
    routeSubscribers.delete(cb);
    if (routeSubscribers.size === 0) {
      uninstallRouteHooks();
    }
  };
}

export function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select';
}

export function buildStepTarget(el: HTMLElement): NonNullable<ActionStep['target']> {
  const testId =
    el.getAttribute('data-testid')?.trim() ||
    el.getAttribute('data-test')?.trim() ||
    el.getAttribute('data-cy')?.trim() ||
    undefined;
  const stableId = el.id && isStableId(el.id) ? el.id : undefined;
  const role = getImplicitRole(el);
  const ariaLabel = getAccessibleLabel(el);
  const textSnippet = getNormalizedTextSnippet(el, 80);

  const target: NonNullable<ActionStep['target']> = {
    cssSelector: buildResilientCssSelector(el),
    tagName: el.tagName.toLowerCase(),
  };

  if (testId) target.testId = testId;
  if (stableId) target.id = stableId;
  if (role) target.role = role;
  if (ariaLabel) target.ariaLabel = ariaLabel;
  if (textSnippet) target.textSnippet = textSnippet;

  return target;
}

export function describeElement(
  el: HTMLElement,
  target?: NonNullable<ActionStep['target']>
): string {
  const aria = target ? target.ariaLabel : getAccessibleLabel(el);
  if (aria) return truncateLabel(aria, 36);

  const text = target ? target.textSnippet : getNormalizedTextSnippet(el, 36);
  if (text) return truncateLabel(text, 36);

  const placeholder = el.getAttribute('placeholder')?.trim();
  if (placeholder) return truncateLabel(placeholder, 36);

  const name = el.getAttribute('name')?.trim();
  if (name) return truncateLabel(name, 36);

  const testId = target?.testId ?? el.getAttribute('data-testid')?.trim();
  if (testId) return truncateLabel(testId, 36);

  return target?.tagName ?? el.tagName.toLowerCase();
}

export function truncateLabel(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

export function resolveInteractiveTarget(rawTarget: EventTarget | null): HTMLElement | null {
  if (!(rawTarget instanceof Element)) return null;
  if (isInsidePinPrUi(rawTarget)) return null;

  const interactive = rawTarget.closest(INTERACTIVE_SELECTOR);
  if (interactive instanceof HTMLElement && !isInsidePinPrUi(interactive)) {
    return interactive;
  }

  if (rawTarget instanceof HTMLElement) {
    return rawTarget;
  }

  return rawTarget.parentElement;
}

interface PendingInput {
  element: HTMLElement;
  value: string;
  sensitive: boolean;
  ts: number;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Passively records a rolling ring buffer of recent user interactions (clicks,
 * key presses, debounced non-sensitive inputs, and SPA navigations) so pins
 * can attach reproducible replay steps automatically.
 */
export class ActionRecorder {
  private running = false;
  private buffer: BufferedStep[] = [];
  private lastRoute = '';
  private pendingInput: PendingInput | null = null;
  private unsubscribeRoute: (() => void) | null = null;

  private readonly onClick: (event: MouseEvent) => void;
  private readonly onKeyDown: (event: KeyboardEvent) => void;
  private readonly onInput: (event: Event) => void;

  constructor() {
    this.onClick = (event: MouseEvent) => {
      if (!this.running || isReplayingSyntheticAction()) return;
      if (event.target instanceof Node && isInsidePinPrUi(event.target)) return;

      this.flushPendingInput();

      const el = resolveInteractiveTarget(event.target);
      if (!el) return;

      const target = buildStepTarget(el);
      const labelText = describeElement(el, target);
      this.pushStep({
        type: 'click',
        label: `Click "${labelText}"`,
        target,
      });
    };

    this.onKeyDown = (event: KeyboardEvent) => {
      if (!this.running || isReplayingSyntheticAction()) return;
      if (!RECORDED_KEYS.has(event.key)) return;
      // Avoid capture-phase DOM scans while typing inside editable fields
      if (isEditableElement(event.target)) return;
      if (event.target instanceof Node && isInsidePinPrUi(event.target)) return;

      this.flushPendingInput();

      const normalizedKey = event.key === ' ' ? 'Space' : event.key;
      const targetEl =
        event.target instanceof HTMLElement &&
        event.target !== document.body &&
        event.target !== document.documentElement
          ? event.target
          : null;

      const target = targetEl ? buildStepTarget(targetEl) : undefined;
      const step: Omit<ActionStep, 't'> = {
        type: 'keydown',
        key: normalizedKey,
        label: targetEl
          ? `Press ${normalizedKey} on "${describeElement(targetEl, target)}"`
          : `Press ${normalizedKey}`,
      };

      if (target) {
        step.target = target;
      }

      this.pushStep(step);
    };

    this.onInput = (event: Event) => {
      if (!this.running || isReplayingSyntheticAction()) return;
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (isInsidePinPrUi(target)) return;

      const sensitive = isSensitiveElement(target);
      let rawValue = '';
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement
      ) {
        rawValue = target.value;
      } else if (target.isContentEditable) {
        rawValue = target.textContent ?? '';
      } else {
        return;
      }

      const value = sensitive ? '[redacted]' : rawValue.slice(0, 80);

      if (this.pendingInput && this.pendingInput.element !== target) {
        this.flushPendingInput();
      } else if (this.pendingInput) {
        clearTimeout(this.pendingInput.timer);
      }

      const ts = Date.now();
      const timer = setTimeout(() => {
        this.flushPendingInput();
      }, INPUT_DEBOUNCE_MS);

      this.pendingInput = {
        element: target,
        value,
        sensitive,
        ts,
        timer,
      };
    };
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastRoute = getCurrentRoute();

    document.addEventListener('click', this.onClick, { capture: true });
    document.addEventListener('keydown', this.onKeyDown, { capture: true });
    document.addEventListener('input', this.onInput, { capture: true });
    this.unsubscribeRoute = subscribeToRouteChanges((nextRoute) => {
      if (!this.running) return;
      this.handleRouteChange(nextRoute);
    });
  }

  stop(): void {
    if (!this.running) return;
    this.flushPendingInput();
    this.running = false;

    document.removeEventListener('click', this.onClick, { capture: true });
    document.removeEventListener('keydown', this.onKeyDown, { capture: true });
    document.removeEventListener('input', this.onInput, { capture: true });

    if (this.unsubscribeRoute) {
      this.unsubscribeRoute();
      this.unsubscribeRoute = null;
    }
  }

  clear(): void {
    if (this.pendingInput) {
      clearTimeout(this.pendingInput.timer);
      this.pendingInput = null;
    }
    this.buffer = [];
  }

  getRecentSteps(maxSteps = 6): ActionStep[] {
    this.flushPendingInput();
    if (maxSteps <= 0 || this.buffer.length === 0) return [];

    const slice = this.buffer.slice(-maxSteps);
    const first = slice[0];
    if (!first) return [];

    const baseTs = first.ts;
    return slice.map((entry) => ({
      ...entry.step,
      t: Math.max(0, Math.round(entry.ts - baseTs)),
    }));
  }

  private pushStep(step: Omit<ActionStep, 't'>, ts = Date.now()): void {
    this.buffer.push({ ts, step });
    if (this.buffer.length > MAX_BUFFER_SIZE) {
      this.buffer.splice(0, this.buffer.length - MAX_BUFFER_SIZE);
    }
  }

  private flushPendingInput(): void {
    const pending = this.pendingInput;
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pendingInput = null;

    const target = buildStepTarget(pending.element);
    const fieldName = describeElement(pending.element, target);
    const isSelect = pending.element instanceof HTMLSelectElement;
    const displayVal = pending.sensitive
      ? '[redacted]'
      : `"${truncateLabel(pending.value, 28)}"`;

    const step: Omit<ActionStep, 't'> = {
      type: 'input',
      label: isSelect
        ? `Select ${displayVal} in "${fieldName}"`
        : `Type ${displayVal} in "${fieldName}"`,
      target,
      value: pending.sensitive ? '[redacted]' : pending.value,
    };

    this.pushStep(step, pending.ts);
  }

  private handleRouteChange(nextRoute: string): void {
    if (isReplayingSyntheticAction()) {
      this.lastRoute = nextRoute;
      return;
    }
    if (nextRoute === this.lastRoute) return;

    this.flushPendingInput();
    this.lastRoute = nextRoute;
    this.pushStep({
      type: 'navigate',
      route: nextRoute,
      label: `Navigate to ${nextRoute}`,
    });
  }
}

export interface ReplayProgress {
  stepIndex: number;
  total: number;
  label: string;
  status: 'running' | 'done' | 'failed';
  error?: string;
  rect?: { x: number; y: number; width: number; height: number };
}

function escapeAttrValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

export function findStepTarget(
  target: NonNullable<ActionStep['target']>
): HTMLElement | null {
  const expectedTag = target.tagName.toLowerCase();

  // 1. testId
  if (target.testId) {
    const escaped = escapeAttrValue(target.testId);
    try {
      const nodes = document.querySelectorAll<HTMLElement>(
        `[data-testid="${escaped}"], [data-test="${escaped}"], [data-cy="${escaped}"]`
      );
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        if (node && isElementVisible(node)) return node;
      }
    } catch {
      // ignore
    }
  }

  // 2. stable id
  if (target.id && isStableId(target.id)) {
    const el = document.getElementById(target.id);
    if (el && isElementVisible(el)) return el;
  }

  // 3. ariaLabel + role/tagName (check cheap label/tag before visibility)
  if (target.ariaLabel) {
    const expectedLabel = target.ariaLabel.toLowerCase();
    const escapedLabel = escapeAttrValue(target.ariaLabel);

    try {
      const direct = document.querySelector<HTMLElement>(
        `[aria-label="${escapedLabel}"]`
      );
      if (direct) {
        const roleMatch = target.role ? getImplicitRole(direct) === target.role : false;
        const tagMatch = direct.tagName.toLowerCase() === expectedTag;
        if ((roleMatch || tagMatch) && isElementVisible(direct)) {
          return direct;
        }
      }
    } catch {
      // ignore
    }

    const candidates = document.querySelectorAll<HTMLElement>(
      '[aria-label], [aria-labelledby]'
    );
    for (let i = 0; i < candidates.length; i++) {
      const candidate = candidates[i];
      if (!candidate) continue;
      const label = getAccessibleLabel(candidate)?.toLowerCase();
      if (label !== expectedLabel) continue;
      const roleMatch = target.role ? getImplicitRole(candidate) === target.role : false;
      const tagMatch = candidate.tagName.toLowerCase() === expectedTag;
      if ((roleMatch || tagMatch) && isElementVisible(candidate)) {
        return candidate;
      }
    }
  }

  // 4. cssSelector
  if (target.cssSelector) {
    try {
      const nodes = document.querySelectorAll<HTMLElement>(target.cssSelector);
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        if (
          node &&
          node.tagName.toLowerCase() === expectedTag &&
          isElementVisible(node)
        ) {
          return node;
        }
      }
    } catch {
      // ignore
    }
  }

  // 5. textSnippet + tagName (check cheap text match before visibility)
  if (target.textSnippet) {
    const wanted = target.textSnippet.toLowerCase().trim();
    const candidates = document.querySelectorAll<HTMLElement>(expectedTag);
    let partialMatch: HTMLElement | null = null;

    for (let i = 0; i < candidates.length; i++) {
      const candidate = candidates[i];
      if (!candidate || candidate.childElementCount > 12) continue;
      const text = getNormalizedTextSnippet(candidate, 120)?.toLowerCase().trim();
      if (!text) continue;
      if (text === wanted) {
        if (isElementVisible(candidate)) return candidate;
        continue;
      }
      if (!partialMatch && (text.includes(wanted) || wanted.includes(text))) {
        if (isElementVisible(candidate)) {
          partialMatch = candidate;
        }
      }
    }
    if (partialMatch) return partialMatch;
  }

  return null;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }

    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };

    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

const WAIT_MUTATION_THROTTLE_MS = 120;
const WAIT_FALLBACK_POLL_MS = 250;

function waitForStepTarget(
  target: NonNullable<ActionStep['target']>,
  timeoutMs = 2500,
  signal?: AbortSignal
): Promise<HTMLElement | null> {
  const immediate = findStepTarget(target);
  if (immediate) return Promise.resolve(immediate);
  if (signal?.aborted) return Promise.resolve(null);

  return new Promise((resolve) => {
    let settled = false;
    let observer: MutationObserver | null = null;
    let throttleTimer: ReturnType<typeof setTimeout> | null = null;
    let fallbackTimer: ReturnType<typeof setInterval> | null = null;
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (observer) {
        observer.disconnect();
        observer = null;
      }
      if (throttleTimer !== null) {
        clearTimeout(throttleTimer);
        throttleTimer = null;
      }
      if (fallbackTimer !== null) {
        clearInterval(fallbackTimer);
        fallbackTimer = null;
      }
      if (timeoutTimer !== null) {
        clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
      signal?.removeEventListener('abort', onAbort);
    };

    const finish = (el: HTMLElement | null) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(el);
    };

    const check = () => {
      if (settled) return;
      if (signal?.aborted) {
        finish(null);
        return;
      }
      const found = findStepTarget(target);
      if (found) {
        finish(found);
      }
    };

    const onAbort = () => {
      finish(null);
    };

    signal?.addEventListener('abort', onAbort, { once: true });

    if (typeof MutationObserver !== 'undefined' && document.documentElement) {
      let lastCheckAt = 0;
      observer = new MutationObserver(() => {
        if (settled) return;
        const now = Date.now();
        const elapsed = now - lastCheckAt;
        if (elapsed >= WAIT_MUTATION_THROTTLE_MS) {
          lastCheckAt = now;
          check();
        } else if (throttleTimer === null) {
          throttleTimer = setTimeout(() => {
            throttleTimer = null;
            lastCheckAt = Date.now();
            check();
          }, WAIT_MUTATION_THROTTLE_MS - elapsed);
        }
      });

      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['style', 'class', 'hidden', 'aria-hidden', 'disabled'],
      });
    }

    fallbackTimer = setInterval(check, WAIT_FALLBACK_POLL_MS);
    timeoutTimer = setTimeout(() => {
      check();
      finish(null);
    }, timeoutMs);
  });
}

function toRectBox(el: HTMLElement): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const r = el.getBoundingClientRect();
  return {
    x: r.left,
    y: r.top,
    width: r.width,
    height: r.height,
  };
}

function setNativeControlValue(el: HTMLElement, value: string): void {
  if (el instanceof HTMLInputElement) {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value'
    )?.set;
    if (setter) {
      setter.call(el, value);
    } else {
      el.value = value;
    }
    return;
  }

  if (el instanceof HTMLTextAreaElement) {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value'
    )?.set;
    if (setter) {
      setter.call(el, value);
    } else {
      el.value = value;
    }
    return;
  }

  if (el instanceof HTMLSelectElement) {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLSelectElement.prototype,
      'value'
    )?.set;
    if (setter) {
      setter.call(el, value);
    } else {
      el.value = value;
    }
    return;
  }

  if (el.isContentEditable) {
    el.textContent = value;
  }
}

function dispatchRealisticClick(el: HTMLElement): void {
  const rect = el.getBoundingClientRect();
  const clientX = rect.left + rect.width / 2;
  const clientY = rect.top + rect.height / 2;
  const ownerWin = el.ownerDocument?.defaultView ?? undefined;
  const safeView =
    ownerWin && typeof Window !== 'undefined' && ownerWin instanceof Window
      ? ownerWin
      : undefined;

  const commonInit: MouseEventInit = {
    bubbles: true,
    cancelable: true,
    composed: true,
    clientX,
    clientY,
    button: 0,
    buttons: 1,
    detail: 1,
    ...(safeView ? { view: safeView } : {}),
  };

  withSyntheticReplayGuard(() => {
    if (typeof PointerEvent !== 'undefined') {
      el.dispatchEvent(
        new PointerEvent('pointerover', {
          ...commonInit,
          buttons: 0,
          pointerId: 1,
          pointerType: 'mouse',
          isPrimary: true,
        })
      );
      el.dispatchEvent(
        new PointerEvent('pointerdown', {
          ...commonInit,
          pointerId: 1,
          pointerType: 'mouse',
          isPrimary: true,
        })
      );
    }
    el.dispatchEvent(new MouseEvent('mouseover', { ...commonInit, buttons: 0 }));
    el.dispatchEvent(new MouseEvent('mousedown', commonInit));

    if (typeof el.focus === 'function') {
      try {
        el.focus({ preventScroll: true });
      } catch {
        el.focus();
      }
    }

    if (typeof PointerEvent !== 'undefined') {
      el.dispatchEvent(
        new PointerEvent('pointerup', {
          ...commonInit,
          buttons: 0,
          pointerId: 1,
          pointerType: 'mouse',
          isPrimary: true,
        })
      );
    }
    el.dispatchEvent(new MouseEvent('mouseup', { ...commonInit, buttons: 0 }));
    el.dispatchEvent(new MouseEvent('click', { ...commonInit, buttons: 0 }));
  });
}

function dispatchRealisticKey(el: HTMLElement, keyName: string): void {
  const key = keyName === 'Space' ? ' ' : keyName;
  const code =
    keyName === 'Space'
      ? 'Space'
      : keyName === 'Enter'
        ? 'Enter'
        : keyName === 'Tab'
          ? 'Tab'
          : keyName;

  withSyntheticReplayGuard(() => {
    if (typeof el.focus === 'function') {
      try {
        el.focus({ preventScroll: true });
      } catch {
        el.focus();
      }
    }

    const init: KeyboardEventInit = {
      key,
      code,
      bubbles: true,
      cancelable: true,
      composed: true,
    };

    el.dispatchEvent(new KeyboardEvent('keydown', init));
    el.dispatchEvent(new KeyboardEvent('keyup', init));
  });
}

function findElementAtViewportPoint(x: number, y: number): HTMLElement | null {
  if (typeof document === 'undefined' || typeof document.elementsFromPoint !== 'function') {
    return null;
  }
  try {
    const stack = document.elementsFromPoint(x, y);
    for (const node of stack) {
      if (!node || isInsidePinPrUi(node)) continue;
      const target = resolveInteractiveTarget(node);
      if (target && !isInsidePinPrUi(target) && isElementVisible(target)) {
        return target;
      }
    }
  } catch {
    // Ignore environments without elementsFromPoint
  }
  return null;
}

/**
 * Synchronously resolves and dispatches a single recorded ActionStep on the live page.
 * Used by MotionPlayer to replay real DOM interactions in lockstep with the clip playhead.
 */
export function executeActionStepNow(
  step: ActionStep,
  fallbackCoords?: { x: number; y: number }
): { ok: boolean; rect?: { x: number; y: number; width: number; height: number } } {
  if (step.type === 'navigate') {
    const targetRoute = step.route ? normalizeRoute(step.route) : undefined;
    if (targetRoute && targetRoute !== getCurrentRoute()) {
      withSyntheticReplayGuard(() => {
        try {
          window.history.pushState({}, '', targetRoute);
          window.dispatchEvent(new PopStateEvent('popstate'));
        } catch {
          // Ignore navigation errors inside restricted contexts
        }
      });
    }
    return { ok: true };
  }

  let targetEl: HTMLElement | null = step.target ? findStepTarget(step.target) : null;

  if (!targetEl && step.type === 'click' && fallbackCoords) {
    targetEl = findElementAtViewportPoint(fallbackCoords.x, fallbackCoords.y);
  }

  if (!targetEl && step.type === 'keydown') {
    targetEl =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : document.body;
  }

  if (!targetEl) {
    return { ok: false };
  }

  const rect = toRectBox(targetEl);

  if (step.type === 'click') {
    dispatchRealisticClick(targetEl);
  } else if (step.type === 'keydown') {
    dispatchRealisticKey(targetEl, step.key ?? 'Enter');
  } else if (step.type === 'input') {
    withSyntheticReplayGuard(() => {
      if (typeof targetEl.focus === 'function') {
        try {
          targetEl.focus({ preventScroll: true });
        } catch {
          targetEl.focus();
        }
      }
      if (
        step.value !== undefined &&
        step.value !== '[redacted]' &&
        !isSensitiveElement(targetEl)
      ) {
        setNativeControlValue(targetEl, step.value);
        targetEl.dispatchEvent(new Event('input', { bubbles: true }));
        targetEl.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
  }

  return { ok: true, rect };
}

const STEP_PACING_MS = 220;

/**
 * Sequentially replays a list of recorded ActionSteps with realistic DOM events
 * and progress callbacks (including target bounding rects for visual highlighting).
 */
export async function replayActionSteps(
  steps: ActionStep[],
  onProgress?: (p: ReplayProgress) => void,
  signal?: AbortSignal
): Promise<{ ok: boolean; failedStepIndex?: number; error?: string }> {
  const total = steps.length;

  for (let i = 0; i < total; i++) {
    const step = steps[i];
    if (!step) continue;

    if (signal?.aborted) {
      const error = 'Replay aborted';
      onProgress?.({
        stepIndex: i,
        total,
        label: step.label,
        status: 'failed',
        error,
      });
      return { ok: false, failedStepIndex: i, error };
    }

    if (step.type === 'navigate') {
      onProgress?.({
        stepIndex: i,
        total,
        label: step.label,
        status: 'running',
      });

      const targetRoute = step.route ? normalizeRoute(step.route) : undefined;
      if (targetRoute && targetRoute !== getCurrentRoute()) {
        withSyntheticReplayGuard(() => {
          try {
            window.history.pushState({}, '', targetRoute);
            window.dispatchEvent(new PopStateEvent('popstate'));
          } catch {
            window.location.href = targetRoute;
          }
        });
      }

      onProgress?.({
        stepIndex: i,
        total,
        label: step.label,
        status: 'done',
      });

      if (i < total - 1) {
        try {
          await sleep(STEP_PACING_MS, signal);
        } catch {
          return { ok: false, failedStepIndex: i, error: 'Replay aborted' };
        }
      }
      continue;
    }

    // Resolve target element for click / keydown / input
    let targetEl: HTMLElement | null = null;
    if (step.target) {
      targetEl = await waitForStepTarget(step.target, 2500, signal);
      if (!targetEl) {
        const error = signal?.aborted
          ? 'Replay aborted'
          : `Could not find target element for step: ${step.label}`;
        onProgress?.({
          stepIndex: i,
          total,
          label: step.label,
          status: 'failed',
          error,
        });
        return { ok: false, failedStepIndex: i, error };
      }
    } else if (step.type === 'keydown') {
      targetEl =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : document.body;
    } else {
      const error = `Missing target locator for step: ${step.label}`;
      onProgress?.({
        stepIndex: i,
        total,
        label: step.label,
        status: 'failed',
        error,
      });
      return { ok: false, failedStepIndex: i, error };
    }

    try {
      targetEl.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
        inline: 'nearest',
      });
    } catch {
      // Ignore in environments without scrollIntoView options support
    }

    const rect = toRectBox(targetEl);
    onProgress?.({
      stepIndex: i,
      total,
      label: step.label,
      status: 'running',
      rect,
    });

    if (step.type === 'click') {
      dispatchRealisticClick(targetEl);
    } else if (step.type === 'keydown') {
      dispatchRealisticKey(targetEl, step.key ?? 'Enter');
    } else if (step.type === 'input') {
      withSyntheticReplayGuard(() => {
        if (typeof targetEl.focus === 'function') {
          try {
            targetEl.focus({ preventScroll: true });
          } catch {
            targetEl.focus();
          }
        }
        if (
          step.value !== undefined &&
          step.value !== '[redacted]' &&
          !isSensitiveElement(targetEl)
        ) {
          setNativeControlValue(targetEl, step.value);
          targetEl.dispatchEvent(new Event('input', { bubbles: true }));
          targetEl.dispatchEvent(new Event('change', { bubbles: true }));
        }
      });
    }

    onProgress?.({
      stepIndex: i,
      total,
      label: step.label,
      status: 'done',
      rect: toRectBox(targetEl),
    });

    if (i < total - 1) {
      try {
        await sleep(STEP_PACING_MS, signal);
      } catch {
        return { ok: false, failedStepIndex: i, error: 'Replay aborted' };
      }
    }
  }

  return { ok: true };
}
