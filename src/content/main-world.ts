/**
 * PinPR MAIN-world bridge.
 *
 * Runs inside the host page's MAIN execution world (or directly imported in
 * standalone playground mode) so it can inspect React Fiber internals attached
 * to DOM nodes (`__reactFiber$*` / `__reactInternalInstance$*`) and read page
 * globals like `window.__BUILD_SHA__`.
 */

import type { DebugSourceInfo } from '../shared/types';

export const PINPR_INSPECT_FIBER_EVENT = 'pinpr:inspect-fiber';
export const PINPR_INSPECT_FIBER_RESULT_EVENT = 'pinpr:inspect-fiber-result';
export const PINPR_SET_TIME_SCALE_EVENT = 'pinpr:set-time-scale';
export const PINPR_TIME_SCALE_CHANGED_EVENT = 'pinpr:time-scale-changed';
export const PINPR_SCAN_IMPACT_EVENT = 'pinpr:scan-impact';
export const PINPR_SCAN_IMPACT_RESULT_EVENT = 'pinpr:scan-impact-result';

export type SlowMoRate = 1 | 0.5 | 0.25 | 0.1;

export interface SetTimeScaleDetail {
  rate: SlowMoRate;
}

export interface InspectFiberRequestDetail {
  reqId: string;
}

export interface InspectFiberResultDetail {
  reqId: string;
  stack?: string;
  commitSha?: string;
  debugSource?: DebugSourceInfo;
}

export interface ScanImpactRequestDetail {
  reqId: string;
  componentNames: string[];
  sourceSuffixes: string[];
}

export interface ScanImpactHit {
  probeIndex: number;
  kind: 'source' | 'component';
  matchedValue: string;
  filename?: string;
  lineNumber?: number;
}

export interface ScanImpactResultDetail {
  reqId: string;
  hits: ScanImpactHit[];
}

interface ReactDebugSourceLike {
  fileName?: unknown;
  lineNumber?: unknown;
  columnNumber?: unknown;
}

interface ReactFiberLike {
  type?: unknown;
  elementType?: unknown;
  return?: ReactFiberLike | null;
  _debugSource?: ReactDebugSourceLike | null;
  _debugOwner?: ReactFiberLike | null;
}

const MAX_FIBER_WALK = 40;
const MAX_COMPONENTS = 4;

const IGNORED_COMPONENT_NAMES = new Set([
  'Fragment',
  'Suspense',
  'StrictMode',
  'Profiler',
  'Provider',
  'Consumer',
  'Context',
  'ContextProvider',
  'ContextConsumer',
  'Memo',
  'ForwardRef',
  'Anonymous',
  'Component',
  'Render',
  'Inner',
  'Outer',
  'Wrapper',
  'Portal',
  'Primitive',
  'Slot',
  'SlotClone',
  'Slottable',
  'Presence',
  'FocusScope',
  'DismissableLayer',
  'DismissableLayerBranch',
  'RovingFocusGroup',
  'Popper',
  'PopperAnchor',
  'PopperContent',
]);

const WRAPPER_SUFFIX_RE = /(?:Provider|Consumer|Context)$/;

function isMeaningfulComponentName(name: string | undefined): name is string {
  if (!name) return false;
  const trimmed = name.trim();
  // Skip minified 1-letter names or internal names
  if (trimmed.length <= 1) return false;
  if (trimmed.startsWith('_') || trimmed.startsWith('$')) return false;
  // Must start with an uppercase ASCII letter (React component convention)
  const firstCode = trimmed.charCodeAt(0);
  if (firstCode < 65 || firstCode > 90) return false;
  if (IGNORED_COMPONENT_NAMES.has(trimmed)) return false;
  if (WRAPPER_SUFFIX_RE.test(trimmed)) return false;
  if (trimmed.includes('.Provider') || trimmed.includes('.Consumer')) return false;
  return true;
}

function unwrapReactTypeName(type: unknown, depth = 0): string | undefined {
  if (!type || depth > 4) return undefined;

  // Built-in host tags (e.g. 'div', 'button') or symbols (Fragment, Suspense)
  if (typeof type === 'string' || typeof type === 'symbol') {
    return undefined;
  }

  if (typeof type === 'function') {
    const fn = type as { displayName?: unknown; name?: unknown };
    if (typeof fn.displayName === 'string' && fn.displayName.trim()) {
      return cleanDisplayName(fn.displayName);
    }
    if (typeof fn.name === 'string' && fn.name.trim()) {
      return cleanDisplayName(fn.name);
    }
    return undefined;
  }

  if (typeof type === 'object') {
    const obj = type as {
      displayName?: unknown;
      type?: unknown;
      render?: unknown;
      _context?: unknown;
      _currentValue?: unknown;
      $$typeof?: unknown;
    };

    // Skip React Context / Provider / Consumer objects (React 18 & 19)
    if (
      obj._context !== undefined ||
      obj._currentValue !== undefined ||
      obj.$$typeof === Symbol.for('react.context') ||
      obj.$$typeof === Symbol.for('react.provider') ||
      obj.$$typeof === Symbol.for('react.consumer')
    ) {
      return undefined;
    }

    if (typeof obj.displayName === 'string' && obj.displayName.trim()) {
      const cleaned = cleanDisplayName(obj.displayName);
      if (isMeaningfulComponentName(cleaned)) {
        return cleaned;
      }
    }

    // React.memo wraps `type`, React.forwardRef wraps `render`
    if (obj.type !== undefined) {
      return unwrapReactTypeName(obj.type, depth + 1);
    }
    if (obj.render !== undefined) {
      return unwrapReactTypeName(obj.render, depth + 1);
    }
  }

  return undefined;
}

function cleanDisplayName(raw: string): string {
  // Unwrap HOC display names like `Memo(RoleDropdown)` or `ForwardRef(MenuItem)`
  let current = raw.trim();
  const wrapperRe = /^(?:Memo|ForwardRef|React\.memo|React\.forwardRef|with\w+)\((.+)\)$/;
  for (let i = 0; i < 3; i++) {
    const match = wrapperRe.exec(current);
    if (!match || !match[1]) break;
    current = match[1].trim();
  }
  return current;
}

function findFiberOnElement(element: Element): ReactFiberLike | null {
  const record = element as unknown as Record<string, unknown>;
  const keys = Object.keys(record);
  for (const key of keys) {
    if (
      key.startsWith('__reactFiber$') ||
      key.startsWith('__reactInternalInstance$')
    ) {
      const candidate = record[key];
      if (candidate && typeof candidate === 'object') {
        return candidate as ReactFiberLike;
      }
    }
  }
  return null;
}

function normalizeSourceFileName(raw: string): string {
  let cleaned = raw.trim();
  if (!cleaned) return '';

  // Strip `file://` URL prefix while preserving leading `/` on POSIX paths
  if (cleaned.startsWith('file://')) {
    cleaned = cleaned.slice('file://'.length);
    if (/^\/[A-Za-z]:\//.test(cleaned)) {
      cleaned = cleaned.slice(1);
    }
  }

  // Strip common bundler prefixes (e.g. `webpack-internal:///./src/...`)
  cleaned = cleaned.replace(/^webpack-internal:\/\/\/(?:\.\/)?/, '');
  cleaned = cleaned.replace(/^webpack:\/\/[^/]*\/(?:\.\/)?/, '');

  return cleaned.trim();
}

function normalizePositiveInt(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const intVal = Math.floor(value);
  return intVal > 0 ? intVal : undefined;
}

function normalizeDebugSource(raw: unknown): DebugSourceInfo | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const candidate = raw as ReactDebugSourceLike;
  if (typeof candidate.fileName !== 'string') return undefined;

  const fileName = normalizeSourceFileName(candidate.fileName);
  if (!fileName) return undefined;

  const lineNumber = normalizePositiveInt(candidate.lineNumber);
  const columnNumber = normalizePositiveInt(candidate.columnNumber);

  const normalized: DebugSourceInfo = { fileName };
  if (lineNumber !== undefined) normalized.lineNumber = lineNumber;
  if (columnNumber !== undefined) normalized.columnNumber = columnNumber;
  return normalized;
}

function parsePinPrSourceAttr(raw: string): DebugSourceInfo | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  // Match `path/to/File.tsx:42:10` first, then `path/to/File.tsx:42`
  const withCol = /^(.+):(\d+):(\d+)$/.exec(trimmed);
  if (withCol && withCol[1] && withCol[2] && withCol[3]) {
    const fileName = normalizeSourceFileName(withCol[1]);
    if (!fileName) return undefined;
    const lineNumber = normalizePositiveInt(Number(withCol[2]));
    const columnNumber = normalizePositiveInt(Number(withCol[3]));
    const result: DebugSourceInfo = { fileName };
    if (lineNumber !== undefined) result.lineNumber = lineNumber;
    if (columnNumber !== undefined) result.columnNumber = columnNumber;
    return result;
  }

  const withLine = /^(.+):(\d+)$/.exec(trimmed);
  if (withLine && withLine[1] && withLine[2]) {
    const fileName = normalizeSourceFileName(withLine[1]);
    if (!fileName) return undefined;
    const lineNumber = normalizePositiveInt(Number(withLine[2]));
    const result: DebugSourceInfo = { fileName };
    if (lineNumber !== undefined) result.lineNumber = lineNumber;
    return result;
  }

  const fileName = normalizeSourceFileName(trimmed);
  if (!fileName) return undefined;
  return { fileName };
}

function readDebugSourceFromDom(element: Element): DebugSourceInfo | undefined {
  let current: Element | null = element;
  while (current) {
    const attr =
      current.getAttribute('data-calque-source') ?? current.getAttribute('data-pinpr-source');
    if (attr) {
      const parsed = parsePinPrSourceAttr(attr);
      if (parsed) return parsed;
    }
    current = current.parentElement;
  }
  return undefined;
}

/**
 * Walks the React Fiber tree from a DOM element upward and returns both:
 * - up to 4 nearest meaningful app component names (`outer > inner`), and
 * - normalized `_debugSource` info (falling back to `data-pinpr-source`).
 */
export function inspectReactFiberDetailsForElement(element: Element): {
  stack?: string;
  debugSource?: DebugSourceInfo;
} {
  let fiber = findFiberOnElement(element);
  const collected: string[] = [];
  let debugSource: DebugSourceInfo | undefined;
  let steps = 0;

  while (
    fiber &&
    steps < MAX_FIBER_WALK &&
    (collected.length < MAX_COMPONENTS || !debugSource)
  ) {
    if (!debugSource) {
      debugSource =
        normalizeDebugSource(fiber._debugSource) ??
        normalizeDebugSource(fiber._debugOwner?._debugSource);
    }

    if (collected.length < MAX_COMPONENTS) {
      const rawType = fiber.type ?? fiber.elementType;
      const name = unwrapReactTypeName(rawType);
      if (isMeaningfulComponentName(name)) {
        if (collected[collected.length - 1] !== name) {
          collected.push(name);
        }
      }
    }

    fiber = fiber.return ?? null;
    steps += 1;
  }

  if (!debugSource) {
    debugSource = readDebugSourceFromDom(element);
  }

  const result: { stack?: string; debugSource?: DebugSourceInfo } = {};
  if (collected.length > 0) {
    result.stack = collected.reverse().join(' > ');
  }
  if (debugSource) {
    result.debugSource = debugSource;
  }
  return result;
}

/**
 * Walks the React Fiber tree from a DOM element upward and returns up to 4
 * nearest meaningful app component names formatted outermost -> innermost,
 * e.g. `WorkspaceTable > RoleDropdown > MenuItem`.
 */
export function inspectReactFiberForElement(element: Element): string | undefined {
  return inspectReactFiberDetailsForElement(element).stack;
}

/**
 * Extracts commit/build SHA from common preview meta tags or window globals.
 */
export function readBuildSha(): string | undefined {
  if (typeof document !== 'undefined') {
    const meta =
      document.querySelector<HTMLMetaElement>('meta[name="git-sha"]') ??
      document.querySelector<HTMLMetaElement>('meta[name="build-sha"]');
    const content = meta?.getAttribute('content')?.trim();
    if (content) return content;
  }

  if (typeof window !== 'undefined') {
    const win = window as unknown as Record<string, unknown>;
    const sha = win.__BUILD_SHA__;
    if (typeof sha === 'string' && sha.trim()) {
      return sha.trim();
    }
  }

  return undefined;
}

const INSTALLED_FLAG = '__PINPR_MAIN_WORLD_INSTALLED__';
const PINPR_HOST_ID = 'pinpr-extension-root';

function escapeAttrValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function isNodeInsidePinPrHost(node: EventTarget | null): boolean {
  if (!node || typeof Node === 'undefined' || !(node instanceof Node)) return false;
  let current: Node | null = node;
  while (current) {
    if (current instanceof Element && current.id === PINPR_HOST_ID) {
      return true;
    }
    if (current.parentNode) {
      current = current.parentNode;
    } else if (typeof ShadowRoot !== 'undefined' && current instanceof ShadowRoot) {
      current = current.host;
    } else {
      break;
    }
  }
  return false;
}

function clampSlowMoRate(rate: number): SlowMoRate {
  if (rate <= 0.15) return 0.1;
  if (rate <= 0.35) return 0.25;
  if (rate <= 0.75) return 0.5;
  return 1;
}

// ==================== Slow-Motion Time Dilation Controller ====================
// Scales both CSS/WAAPI animations (document.getAnimations, transitionrun,
// animationstart, Element.prototype.animate) AND JS/Motion/GSAP frameloops
// (requestAnimationFrame + performance.now) using a continuous virtual clock
// so switching speeds never causes backward or forward jumps.

interface TimeDilationController {
  getRate: () => SlowMoRate;
  setRate: (nextRate: SlowMoRate) => SlowMoRate;
  getVirtualNow: (realNow?: number) => number;
}

let timeController: TimeDilationController | null = null;

function installTimeDilation(): TimeDilationController {
  if (timeController) return timeController;

  const rawPerfNowOrig =
    typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now
      : null;
  const rawPerfNow = rawPerfNowOrig
    ? rawPerfNowOrig.bind(performance)
    : () => Date.now();

  const rawRafOrig =
    typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
      ? window.requestAnimationFrame
      : null;
  const rawRaf = rawRafOrig
    ? rawRafOrig.bind(window)
    : (cb: FrameRequestCallback) =>
        window.setTimeout(() => cb(rawPerfNow()), 16) as unknown as number;

  const rawAnimateOrig =
    typeof Element !== 'undefined' && typeof Element.prototype.animate === 'function'
      ? Element.prototype.animate
      : null;

  // Expose raw unscaled clocks so PinPR's own MotionRecorder always records true hardware FPS.
  if (typeof window !== 'undefined') {
    const win = window as unknown as Record<string, unknown>;
    if (!win.__PINPR_RAW_PERF_NOW__) win.__PINPR_RAW_PERF_NOW__ = rawPerfNow;
    if (!win.__PINPR_RAW_RAF__) win.__PINPR_RAW_RAF__ = rawRaf;
  }

  let currentRate: SlowMoRate = 1;
  let hasEverScaled = false;
  let patchesApplied = false;
  let sweepScheduled = false;
  let realAnchor = rawPerfNow();
  let virtualAnchor = realAnchor;
  let sweepTimer: number | null = null;
  const basePlaybackRates = new WeakMap<Animation, number>();

  const getVirtualNow = (realNow = rawPerfNow()): number => {
    if (!hasEverScaled) return realNow;
    return virtualAnchor + (realNow - realAnchor) * currentRate;
  };

  const applyRateToAnimation = (anim: Animation): void => {
    try {
      const effect = anim.effect;
      if (
        effect &&
        typeof KeyframeEffect !== 'undefined' &&
        effect instanceof KeyframeEffect &&
        isNodeInsidePinPrHost(effect.target)
      ) {
        return;
      }

      let baseRate = basePlaybackRates.get(anim);
      if (baseRate === undefined) {
        baseRate = Number.isFinite(anim.playbackRate) ? anim.playbackRate : 1;
        basePlaybackRates.set(anim, baseRate);
      }

      const targetRate = baseRate * currentRate;
      if (Math.abs(anim.playbackRate - targetRate) > 0.0001) {
        anim.playbackRate = targetRate;
      }
    } catch {
      // Ignore read-only or completed animations
    }
  };

  const syncDocumentAnimations = (): void => {
    if (typeof document === 'undefined' || typeof document.getAnimations !== 'function') return;
    try {
      const anims = document.getAnimations();
      for (let i = 0; i < anims.length; i++) {
        const anim = anims[i];
        if (anim) applyRateToAnimation(anim);
      }
    } catch {
      // Ignore environments without full WAAPI support
    }
  };

  const scheduleSyncAnimations = (): void => {
    if (sweepScheduled || currentRate === 1) return;
    sweepScheduled = true;
    queueMicrotask(() => {
      sweepScheduled = false;
      if (currentRate !== 1) {
        syncDocumentAnimations();
      }
    });
  };

  const onCssAnimEvent = (event: Event) => {
    if (currentRate === 1) return;
    const target = event.target;
    if (isNodeInsidePinPrHost(target)) return;
    if (target instanceof Element && typeof target.getAnimations === 'function') {
      for (const anim of target.getAnimations()) {
        applyRateToAnimation(anim);
      }
    }
    scheduleSyncAnimations();
  };

  const patchedAnimate: Element['animate'] | null = rawAnimateOrig
    ? function (
        this: Element,
        keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
        options?: number | KeyframeAnimationOptions
      ): Animation {
        const anim = rawAnimateOrig.call(this, keyframes, options);
        if (currentRate !== 1 && !isNodeInsidePinPrHost(this)) {
          applyRateToAnimation(anim);
        }
        return anim;
      }
    : null;

  const patchedPerfNow = () => getVirtualNow(rawPerfNow());

  const patchedRaf = (cb: FrameRequestCallback): number => {
    return rawRaf((realTimestamp: DOMHighResTimeStamp) => {
      cb(getVirtualNow(realTimestamp));
    });
  };

  const applyPatches = (): void => {
    if (patchesApplied) return;
    patchesApplied = true;

    if (typeof Element !== 'undefined' && patchedAnimate) {
      try {
        Element.prototype.animate = patchedAnimate;
      } catch {
        // Ignore if non-writable
      }
    }

    if (typeof performance !== 'undefined' && rawPerfNowOrig) {
      try {
        performance.now = patchedPerfNow;
      } catch {
        // Some strict environments lock performance.now
      }
    }

    if (typeof window !== 'undefined' && rawRafOrig) {
      try {
        window.requestAnimationFrame = patchedRaf;
      } catch {
        // Ignore if non-writable
      }
    }

    if (typeof document !== 'undefined') {
      document.addEventListener('transitionrun', onCssAnimEvent, { capture: true, passive: true });
      document.addEventListener('animationstart', onCssAnimEvent, { capture: true, passive: true });
    }
  };

  const restorePatches = (): void => {
    if (typeof window !== 'undefined' && sweepTimer !== null) {
      window.clearInterval(sweepTimer);
      sweepTimer = null;
    }
    sweepScheduled = false;
    hasEverScaled = false;

    if (!patchesApplied) return;
    patchesApplied = false;

    if (typeof Element !== 'undefined' && rawAnimateOrig) {
      try {
        if (Element.prototype.animate === patchedAnimate) {
          Element.prototype.animate = rawAnimateOrig;
        }
      } catch {
        // Ignore if non-writable
      }
    }

    if (typeof performance !== 'undefined' && rawPerfNowOrig) {
      try {
        if (performance.now === patchedPerfNow) {
          performance.now = rawPerfNowOrig;
        }
      } catch {
        // Ignore if non-writable
      }
    }

    if (typeof window !== 'undefined' && rawRafOrig) {
      try {
        if (window.requestAnimationFrame === patchedRaf) {
          window.requestAnimationFrame = rawRafOrig;
        }
      } catch {
        // Ignore if non-writable
      }
    }

    if (typeof document !== 'undefined') {
      document.removeEventListener('transitionrun', onCssAnimEvent, { capture: true });
      document.removeEventListener('animationstart', onCssAnimEvent, { capture: true });
    }
  };

  const setRate = (nextRawRate: SlowMoRate): SlowMoRate => {
    const nextRate = clampSlowMoRate(nextRawRate);
    if (nextRate === currentRate) return currentRate;

    const now = rawPerfNow();
    if (nextRate !== 1) {
      if (currentRate === 1) {
        realAnchor = now;
        virtualAnchor = now;
        hasEverScaled = true;
        currentRate = nextRate;
        applyPatches();
      } else {
        virtualAnchor = getVirtualNow(now);
        realAnchor = now;
        currentRate = nextRate;
      }

      syncDocumentAnimations();

      if (typeof window !== 'undefined') {
        if (sweepTimer !== null) {
          window.clearInterval(sweepTimer);
        }
        sweepTimer = window.setInterval(syncDocumentAnimations, 150);
      }
    } else {
      currentRate = 1;
      syncDocumentAnimations();
      restorePatches();
      realAnchor = now;
      virtualAnchor = now;
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent<SetTimeScaleDetail>(PINPR_TIME_SCALE_CHANGED_EVENT, {
          detail: { rate: currentRate },
        })
      );
    }

    return currentRate;
  };

  timeController = {
    getRate: () => currentRate,
    setRate,
    getVirtualNow,
  };

  return timeController;
}

export function setPageTimeScale(rate: SlowMoRate): SlowMoRate {
  return installTimeDilation().setRate(rate);
}

export function getPageTimeScale(): SlowMoRate {
  return installTimeDilation().getRate();
}

const CALQUE_IMPACT_HIT_ATTR = 'data-calque-impact-hit';
const MAX_IMPACT_SCAN_ELEMENTS = 1800;
const MAX_IMPACT_SCAN_HITS = 40;
const MAX_IMPACT_FIBER_PARENT_DEPTH = 6;

const IMPACT_REJECT_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'SVG',
  'HEAD',
  'TEMPLATE',
]);

const IMPACT_SKIP_TAGS = new Set(['PATH', 'META', 'LINK', 'TITLE']);

function normalizePathForSuffixMatch(raw: string): string {
  const cleaned = normalizeSourceFileName(raw)
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/)+/, '')
    .replace(/^\/+/, '');
  return cleaned.toLowerCase();
}

interface NormalizedSourceSuffix {
  raw: string;
  normalized: string;
}

function matchSourceSuffix(
  rawFileName: string,
  suffixes: NormalizedSourceSuffix[]
): string | undefined {
  if (suffixes.length === 0) return undefined;
  const normalizedPath = normalizePathForSuffixMatch(rawFileName);
  if (!normalizedPath) return undefined;

  const pathHasSlash = normalizedPath.includes('/');
  for (let i = 0; i < suffixes.length; i++) {
    const entry = suffixes[i];
    if (!entry) continue;
    if (
      normalizedPath === entry.normalized ||
      normalizedPath.endsWith(`/${entry.normalized}`) ||
      (pathHasSlash && entry.normalized.endsWith(`/${normalizedPath}`))
    ) {
      return entry.raw;
    }
  }
  return undefined;
}

function findFiberKeyOnElement(element: Element): string | null {
  const record = element as unknown as Record<string, unknown>;
  const keys = Object.keys(record);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (
      key &&
      (key.startsWith('__reactFiber$') || key.startsWith('__reactInternalInstance$'))
    ) {
      const candidate = record[key];
      if (candidate && typeof candidate === 'object') {
        return key;
      }
    }
  }
  return null;
}

function isElementVisibleForImpact(el: HTMLElement): boolean {
  if (el.hidden) return false;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  if (vw > 0 && vh > 0 && rect.width > vw * 0.92 && rect.height > vh * 0.85) {
    return false;
  }

  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  return true;
}

/**
 * Walks up to 1,800 visible host DOM elements in a single batched pass,
 * inspecting each element's immediate React Fiber and up to 6 parent fibers
 * for `_debugSource` suffix or component name matches.
 */
function scanReactImpactInDom(detail: ScanImpactRequestDetail): ScanImpactHit[] {
  if (typeof document === 'undefined') return [];
  const root = document.body ?? document.documentElement;
  if (!root) return [];

  const componentNameSet = new Set<string>();
  if (Array.isArray(detail.componentNames)) {
    for (let i = 0; i < detail.componentNames.length; i++) {
      const name = detail.componentNames[i]?.trim();
      if (name) componentNameSet.add(name);
    }
  }

  const seenSuffixes = new Set<string>();
  const normalizedSuffixes: NormalizedSourceSuffix[] = [];
  if (Array.isArray(detail.sourceSuffixes)) {
    for (let i = 0; i < detail.sourceSuffixes.length; i++) {
      const raw = detail.sourceSuffixes[i]?.trim();
      if (!raw) continue;
      const normalized = normalizePathForSuffixMatch(raw);
      if (!normalized || seenSuffixes.has(normalized)) continue;
      seenSuffixes.add(normalized);
      normalizedSuffixes.push({ raw, normalized });
    }
  }
  // Match longest/most specific source path suffix first.
  normalizedSuffixes.sort((a, b) => b.normalized.length - a.normalized.length);

  if (componentNameSet.size === 0 && normalizedSuffixes.length === 0) {
    return [];
  }

  const totalTargets = componentNameSet.size + normalizedSuffixes.length;
  const perValueCap = totalTargets > 1 ? 12 : MAX_IMPACT_SCAN_HITS;
  const hitsPerKey = new Map<string, number>();

  const hits: ScanImpactHit[] = [];
  let cachedFiberKey: string | null = null;
  let visited = 0;

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
    acceptNode(node: Node): number {
      const el = node as Element;
      if (el.id === PINPR_HOST_ID || el.hasAttribute('data-pinpr-ui')) {
        return NodeFilter.FILTER_REJECT;
      }
      const tag = el.tagName.toUpperCase();
      if (IMPACT_REJECT_TAGS.has(tag)) {
        return NodeFilter.FILTER_REJECT;
      }
      if (IMPACT_SKIP_TAGS.has(tag)) {
        return NodeFilter.FILTER_SKIP;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  let current = walker.nextNode();
  while (
    current &&
    visited < MAX_IMPACT_SCAN_ELEMENTS &&
    hits.length < MAX_IMPACT_SCAN_HITS
  ) {
    visited += 1;
    const el = current;
    current = walker.nextNode();

    if (!(el instanceof HTMLElement)) continue;
    if (el.hidden || el.style.display === 'none') continue;

    // Fast O(1) cached React Fiber lookup after the first React node is seen.
    let fiber: ReactFiberLike | null = null;
    const record = el as unknown as Record<string, unknown>;
    if (cachedFiberKey) {
      const cached = record[cachedFiberKey];
      if (cached && typeof cached === 'object') {
        fiber = cached as ReactFiberLike;
      }
    }
    if (!fiber) {
      const discoveredKey = findFiberKeyOnElement(el);
      if (discoveredKey) {
        cachedFiberKey = discoveredKey;
        const candidate = record[discoveredKey];
        if (candidate && typeof candidate === 'object') {
          fiber = candidate as ReactFiberLike;
        }
      }
    }
    if (!fiber) continue;

    let matchedKind: 'source' | 'component' | null = null;
    let matchedValue = '';
    let matchedFilename: string | undefined;
    let matchedLineNumber: number | undefined;

    let walkFiber: ReactFiberLike | null = fiber;
    let depth = 0;
    while (walkFiber && depth <= MAX_IMPACT_FIBER_PARENT_DEPTH) {
      // 1. Check `_debugSource` suffix match (highest priority -> stop early).
      if (normalizedSuffixes.length > 0) {
        const debugSource =
          normalizeDebugSource(walkFiber._debugSource) ??
          (depth === 0 ? normalizeDebugSource(walkFiber._debugOwner?._debugSource) : undefined);
        if (debugSource) {
          const matchedSuffix = matchSourceSuffix(
            debugSource.fileName,
            normalizedSuffixes
          );
          if (matchedSuffix) {
            matchedKind = 'source';
            matchedValue = matchedSuffix;
            matchedFilename = debugSource.fileName;
            matchedLineNumber = debugSource.lineNumber;
            break;
          }
        }
      }

      // 2. Check component name match (keep nearest match while continuing for possible source hit).
      if (matchedKind === null && componentNameSet.size > 0) {
        const rawType = walkFiber.type ?? walkFiber.elementType;
        const name = unwrapReactTypeName(rawType);
        if (name && componentNameSet.has(name)) {
          matchedKind = 'component';
          matchedValue = name;
          const compSource = normalizeDebugSource(walkFiber._debugSource);
          if (compSource) {
            matchedFilename = compSource.fileName;
            matchedLineNumber = compSource.lineNumber;
          }
        }
      }

      walkFiber = walkFiber.return ?? null;
      depth += 1;
    }

    if (!matchedKind || !matchedValue) continue;

    const dedupeKey = `${matchedKind}:${matchedValue}`;
    const existingCount = hitsPerKey.get(dedupeKey) ?? 0;
    if (existingCount >= perValueCap) continue;

    if (!isElementVisibleForImpact(el)) continue;

    const probeIndex = hits.length;
    el.setAttribute(CALQUE_IMPACT_HIT_ATTR, `${detail.reqId}:${probeIndex}`);

    const hit: ScanImpactHit = {
      probeIndex,
      kind: matchedKind,
      matchedValue,
    };
    if (matchedFilename) hit.filename = matchedFilename;
    if (matchedLineNumber !== undefined) hit.lineNumber = matchedLineNumber;

    hits.push(hit);
    hitsPerKey.set(dedupeKey, existingCount + 1);
  }

  return hits;
}

/**
 * Installs the `pinpr:inspect-fiber`, `pinpr:scan-impact`, and
 * `pinpr:set-time-scale` window bridges once per window.
 */
export function installMainWorldBridge(): void {
  if (typeof window === 'undefined') return;
  const win = window as unknown as Record<string, unknown>;
  if (win[INSTALLED_FLAG]) return;
  win[INSTALLED_FLAG] = true;

  const controller = installTimeDilation();

  window.addEventListener(PINPR_SET_TIME_SCALE_EVENT, (event: Event) => {
    const customEvent = event as CustomEvent<SetTimeScaleDetail | undefined>;
    const rate = customEvent.detail?.rate;
    if (typeof rate === 'number') {
      controller.setRate(clampSlowMoRate(rate));
    }
  });

  window.addEventListener(PINPR_SCAN_IMPACT_EVENT, (event: Event) => {
    const customEvent = event as CustomEvent<ScanImpactRequestDetail | undefined>;
    const detail = customEvent.detail;
    const reqId = detail?.reqId;
    if (!detail || !reqId || typeof reqId !== 'string') return;

    let hits: ScanImpactHit[] = [];
    try {
      hits = scanReactImpactInDom(detail);
    } catch {
      hits = [];
    }

    window.dispatchEvent(
      new CustomEvent<ScanImpactResultDetail>(PINPR_SCAN_IMPACT_RESULT_EVENT, {
        detail: { reqId, hits },
      })
    );
  });

  window.addEventListener(PINPR_INSPECT_FIBER_EVENT, (event: Event) => {
    const customEvent = event as CustomEvent<InspectFiberRequestDetail | undefined>;
    const reqId = customEvent.detail?.reqId;
    if (!reqId || typeof reqId !== 'string') return;

    let stack: string | undefined;
    let debugSource: DebugSourceInfo | undefined;
    try {
      const pathTarget =
        typeof event.composedPath === 'function' ? event.composedPath()[0] : null;
      let target: Element | null =
        event.target instanceof Element
          ? pathTarget instanceof Element
            ? pathTarget
            : event.target
          : pathTarget instanceof Element
            ? pathTarget
            : null;
      if (!target) {
        const selector = `[data-pinpr-probe="${escapeAttrValue(reqId)}"]`;
        target = document.querySelector(selector);
      }
      if (target) {
        const inspected = inspectReactFiberDetailsForElement(target);
        stack = inspected.stack;
        debugSource = inspected.debugSource;
      }
    } catch {
      stack = undefined;
      debugSource = undefined;
    }

    const commitSha = readBuildSha();
    const detail: InspectFiberResultDetail = { reqId };
    if (stack) detail.stack = stack;
    if (commitSha) detail.commitSha = commitSha;
    if (debugSource) detail.debugSource = debugSource;

    window.dispatchEvent(
      new CustomEvent<InspectFiberResultDetail>(PINPR_INSPECT_FIBER_RESULT_EVENT, {
        detail,
      })
    );
  });
}
