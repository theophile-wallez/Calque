import { sanitizeDrawing } from '../shared/protocol';
import type {
  AnchorDrawing,
  AnchorRegion,
  DebugSourceInfo,
  DrawShapeKind,
  ElementAnchor,
  NormalizedPoint,
} from '../shared/types';
import type {
  InspectFiberRequestDetail,
  InspectFiberResultDetail,
} from './main-world';

const PINPR_INSPECT_FIBER_EVENT = 'pinpr:inspect-fiber';
const PINPR_INSPECT_FIBER_RESULT_EVENT = 'pinpr:inspect-fiber-result';

export const PINPR_HOST_ID = 'pinpr-extension-root';

export interface ProjectedDrawing {
  shape: DrawShapeKind;
  color: string;
  strokeWidth: number;
  start: { x: number; y: number };
  end: { x: number; y: number };
  points?: Array<{ x: number; y: number }>;
  badge: { x: number; y: number };
}

export interface ResolvedAnchor {
  element: HTMLElement | null;
  status: 'exact' | 'fuzzy' | 'detached';
  score: number;
  rect: DOMRect | null;
  pinPoint: { x: number; y: number } | null;
  regionRect: { x: number; y: number; width: number; height: number } | null;
  drawingGeometry?: ProjectedDrawing;
}

/**
 * Normalizes a route (`pathname + search`) by removing trailing slashes on the
 * pathname except for the root path `/`.
 */
export function normalizeRoute(rawRoute: string): string {
  const trimmed = rawRoute.trim();
  if (!trimmed) return '/';

  const hashIdx = trimmed.indexOf('#');
  const withoutHash = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;

  const queryIdx = withoutHash.indexOf('?');
  let pathname = queryIdx >= 0 ? withoutHash.slice(0, queryIdx) : withoutHash;
  const search = queryIdx >= 0 ? withoutHash.slice(queryIdx) : '';

  if (!pathname.startsWith('/')) {
    pathname = `/${pathname}`;
  }
  while (pathname.length > 1 && pathname.endsWith('/')) {
    pathname = pathname.slice(0, -1);
  }

  return `${pathname}${search}`;
}

export function getCurrentRoute(): string {
  return normalizeRoute(window.location.pathname + window.location.search);
}

/**
 * Returns true if the node is inside `#pinpr-extension-root` or its ShadowRoot.
 */
export function isInsidePinPrUi(node: Node | null): boolean {
  let current: Node | null = node;
  while (current) {
    if (current instanceof Element) {
      if (
        current.id === PINPR_HOST_ID ||
        current.hasAttribute('data-pinpr-ui') ||
        current.hasAttribute('data-pinpr-root')
      ) {
        return true;
      }
    }
    if (current.parentNode) {
      current = current.parentNode;
    } else if (
      typeof ShadowRoot !== 'undefined' &&
      current instanceof ShadowRoot
    ) {
      current = current.host;
    } else {
      // Fallback for DOM implementations where ShadowRoot check differs
      const maybeHost = (current as { host?: unknown }).host;
      if (maybeHost instanceof Node) {
        current = maybeHost;
      } else {
        current = null;
      }
    }
  }
  return false;
}

function readMetaCommitSha(): string | undefined {
  const meta =
    document.querySelector<HTMLMetaElement>('meta[name="git-sha"]') ??
    document.querySelector<HTMLMetaElement>('meta[name="build-sha"]');
  const content = meta?.getAttribute('content')?.trim();
  return content || undefined;
}

function normalizeSourceFileName(raw: string): string {
  let cleaned = raw.trim();
  if (!cleaned) return '';
  if (cleaned.startsWith('file://')) {
    cleaned = cleaned.slice('file://'.length);
    if (/^\/[A-Za-z]:\//.test(cleaned)) {
      cleaned = cleaned.slice(1);
    }
  }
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
  const candidate = raw as {
    fileName?: unknown;
    lineNumber?: unknown;
    columnNumber?: unknown;
  };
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

let probeCounter = 0;

/**
 * Queries the MAIN-world bridge for the React component stack, build SHA,
 * and `_debugSource` of an element by dispatching a composed bubbling event
 * directly on `element` (avoiding any host DOM attribute mutations).
 */
export function queryReactComponentStack(
  element: HTMLElement
): Promise<{
  reactComponent?: string;
  commitSha?: string;
  debugSource?: DebugSourceInfo;
}> {
  return new Promise((resolve) => {
    probeCounter += 1;
    const reqId = `pinpr_${Date.now().toString(36)}_${probeCounter}_${Math.random()
      .toString(36)
      .slice(2, 7)}`;

    let settled = false;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      window.removeEventListener(PINPR_INSPECT_FIBER_RESULT_EVENT, onResult);
      if (timerId !== undefined) {
        clearTimeout(timerId);
        timerId = undefined;
      }
    };

    const finish = (
      reactComponent?: string,
      commitSha?: string,
      debugSource?: DebugSourceInfo
    ) => {
      if (settled) return;
      settled = true;
      cleanup();
      const result: {
        reactComponent?: string;
        commitSha?: string;
        debugSource?: DebugSourceInfo;
      } = {};
      if (reactComponent) result.reactComponent = reactComponent;
      const sha = commitSha ?? readMetaCommitSha();
      if (sha) result.commitSha = sha;
      const resolvedDebugSource =
        normalizeDebugSource(debugSource) ?? readDebugSourceFromDom(element);
      if (resolvedDebugSource) result.debugSource = resolvedDebugSource;
      resolve(result);
    };

    const onResult = (event: Event) => {
      const custom = event as CustomEvent<InspectFiberResultDetail | undefined>;
      if (!custom.detail || custom.detail.reqId !== reqId) return;
      finish(
        custom.detail.stack,
        custom.detail.commitSha,
        custom.detail.debugSource
      );
    };

    window.addEventListener(PINPR_INSPECT_FIBER_RESULT_EVENT, onResult);

    timerId = setTimeout(() => {
      finish(undefined, undefined, undefined);
    }, 60);

    element.dispatchEvent(
      new CustomEvent<InspectFiberRequestDetail>(PINPR_INSPECT_FIBER_EVENT, {
        bubbles: true,
        composed: true,
        detail: { reqId },
      })
    );
  });
}

const EPHEMERAL_ID_PREFIXES = [
  'radix-',
  'headlessui-',
  'react-aria',
  'mui-',
  'downshift-',
  'floating-ui-',
  'rc_select_',
  'select2-',
  'ember',
];

const REACT_USE_ID_RE = /^:[a-zA-Z0-9_-]+:$/;
const PURE_NUMERIC_RE = /^\d+$/;
const UUID_RE =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const LONG_HEX_RE = /^[0-9a-f]{10,}$/i;
const TRAILING_HASH_RE = /[-_][0-9a-f]{8,}$/i;

/**
 * Returns true if a DOM element `id` looks human-authored and stable across renders.
 * Rejects React `:r0:` IDs, Radix/HeadlessUI/React-Aria IDs, pure numbers, UUIDs, and hex hashes.
 */
export function isStableId(id: string): boolean {
  const trimmed = id.trim();
  if (!trimmed || trimmed.length > 80) return false;
  if (REACT_USE_ID_RE.test(trimmed) || trimmed.startsWith(':')) return false;
  if (PURE_NUMERIC_RE.test(trimmed)) return false;
  if (UUID_RE.test(trimmed)) return false;
  if (LONG_HEX_RE.test(trimmed)) return false;
  if (TRAILING_HASH_RE.test(trimmed)) return false;

  const lower = trimmed.toLowerCase();
  for (const prefix of EPHEMERAL_ID_PREFIXES) {
    if (lower.startsWith(prefix)) {
      // Allow e.g. `ember-app` only if not `ember123`, for others always reject
      if (prefix === 'ember') {
        if (/^ember\d+$/.test(lower)) return false;
      } else {
        return false;
      }
    }
  }

  return true;
}

function escapeCssIdentifier(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/([^\w-])/g, '\\$1');
}

function escapeAttrValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

const CSS_MODULE_HASH_RE = /__[a-zA-Z0-9_-]{4,}$|_[a-f0-9]{5,}$/i;
const CSS_IN_JS_RE = /^(?:css|sc|emotion|styled)-[a-zA-Z0-9]+$/;
const EPHEMERAL_CLASS_NAMES = new Set([
  'active',
  'open',
  'closed',
  'selected',
  'focused',
  'focus',
  'hover',
  'hovered',
  'pressed',
  'dragging',
  'is-open',
  'is-active',
  'is-selected',
  'is-focused',
  'is-hovered',
  'ng-valid',
  'ng-invalid',
  'ng-dirty',
  'ng-touched',
  'ng-pristine',
]);

function isSemanticClass(cls: string): boolean {
  if (!cls || cls.length < 2 || cls.length > 50) return false;
  // Filter Tailwind state/responsive variants (`hover:...`, `md:...`, `data-[...]:...`)
  if (cls.includes(':')) return false;
  // Filter Tailwind arbitrary values (`bg-[#fff]`, `w-[320px]`)
  if (cls.includes('[') || cls.includes(']')) return false;
  // Filter Tailwind important prefix or slash opacity modifiers
  if (cls.startsWith('!') || cls.includes('/')) return false;
  // Filter CSS-module hashes (`foo_bar__a1b2c`) & CSS-in-JS hashes
  if (CSS_MODULE_HASH_RE.test(cls)) return false;
  if (CSS_IN_JS_RE.test(cls)) return false;
  if (EPHEMERAL_CLASS_NAMES.has(cls.toLowerCase())) return false;
  // Filter classes that are mostly random hex/digits
  if (/^[a-f0-9]{6,}$/i.test(cls)) return false;
  return true;
}

function getTestIdAttr(el: Element): { attr: string; value: string } | null {
  for (const attr of ['data-testid', 'data-test', 'data-cy']) {
    const val = el.getAttribute(attr)?.trim();
    if (val) return { attr, value: val };
  }
  return null;
}

function isUniqueSelector(selector: string, target: Element): boolean {
  try {
    const matches = document.querySelectorAll(selector);
    return matches.length === 1 && matches[0] === target;
  } catch {
    return false;
  }
}

function getNthOfTypeIndex(el: Element): number {
  let index = 1;
  let sibling = el.previousElementSibling;
  while (sibling) {
    if (sibling.tagName === el.tagName) {
      index += 1;
    }
    sibling = sibling.previousElementSibling;
  }
  return index;
}

function hasSameTagSibling(el: Element): boolean {
  const parent = el.parentElement;
  if (!parent) return false;
  let count = 0;
  for (let i = 0; i < parent.children.length; i++) {
    const child = parent.children[i];
    if (child && child.tagName === el.tagName) {
      count += 1;
      if (count > 1) return true;
    }
  }
  return false;
}

function buildSegmentForElement(el: Element): string {
  if (el.id && isStableId(el.id)) {
    return `#${escapeCssIdentifier(el.id)}`;
  }

  const testId = getTestIdAttr(el);
  if (testId) {
    return `[${testId.attr}="${escapeAttrValue(testId.value)}"]`;
  }

  const tag = el.tagName.toLowerCase();
  const ariaLabel = el.getAttribute('aria-label')?.trim();
  if (ariaLabel && ariaLabel.length <= 80) {
    return `${tag}[aria-label="${escapeAttrValue(ariaLabel)}"]`;
  }

  const semanticClasses: string[] = [];
  for (let i = 0; i < el.classList.length && semanticClasses.length < 2; i++) {
    const cls = el.classList[i];
    if (cls && isSemanticClass(cls)) {
      semanticClasses.push(`.${escapeCssIdentifier(cls)}`);
    }
  }

  if (semanticClasses.length > 0) {
    const withClasses = `${tag}${semanticClasses.join('')}`;
    // Check uniqueness within parent
    const parent = el.parentElement;
    if (parent) {
      try {
        const siblingMatches = parent.querySelectorAll(`:scope > ${withClasses}`);
        if (siblingMatches.length === 1 && siblingMatches[0] === el) {
          return withClasses;
        }
      } catch {
        // Fall through to nth-of-type
      }
    }
    if (hasSameTagSibling(el)) {
      return `${withClasses}:nth-of-type(${getNthOfTypeIndex(el)})`;
    }
    return withClasses;
  }

  if (hasSameTagSibling(el)) {
    return `${tag}:nth-of-type(${getNthOfTypeIndex(el)})`;
  }
  return tag;
}

/**
 * Builds the shortest unique CSS selector using stable `#id`, `[data-testid]`,
 * `[aria-label]`, or semantic classes, falling back to `tag:nth-of-type(n)`
 * up to 5 ancestors.
 */
export function buildResilientCssSelector(el: HTMLElement): string {
  // 1. Direct stable ID
  if (el.id && isStableId(el.id)) {
    const idSelector = `#${escapeCssIdentifier(el.id)}`;
    if (isUniqueSelector(idSelector, el)) return idSelector;
  }

  // 2. Direct test ID attribute
  const testId = getTestIdAttr(el);
  if (testId) {
    const testSelector = `[${testId.attr}="${escapeAttrValue(testId.value)}"]`;
    if (isUniqueSelector(testSelector, el)) return testSelector;
  }

  // 3. Direct tag + aria-label
  const ariaLabel = el.getAttribute('aria-label')?.trim();
  if (ariaLabel && ariaLabel.length <= 80) {
    const ariaSelector = `${el.tagName.toLowerCase()}[aria-label="${escapeAttrValue(
      ariaLabel
    )}"]`;
    if (isUniqueSelector(ariaSelector, el)) return ariaSelector;
  }

  // 4. Walk up at most 5 ancestors until unique
  const segments: string[] = [];
  let current: Element | null = el;
  let depth = 0;
  const maxDepth = 5;

  while (
    current &&
    depth <= maxDepth &&
    current !== document.documentElement &&
    current.tagName.toLowerCase() !== 'html'
  ) {
    const segment = buildSegmentForElement(current);
    segments.unshift(segment);

    const candidate = segments.join(' > ');
    if (isUniqueSelector(candidate, el)) {
      return candidate;
    }

    // If this ancestor had a stable ID or testId and still wasn't unique, keep going
    current = current.parentElement;
    depth += 1;
  }

  return segments.join(' > ') || el.tagName.toLowerCase();
}

/**
 * Builds a clean structural XPath for an element.
 */
export function buildXPath(el: HTMLElement): string {
  const parts: string[] = [];
  let current: Element | null = el;

  while (current && current.nodeType === Node.ELEMENT_NODE) {
    if (current.id && isStableId(current.id) && !current.id.includes('"')) {
      try {
        if (
          document.querySelectorAll(`#${escapeCssIdentifier(current.id)}`)
            .length === 1
        ) {
          parts.unshift(`//*[@id="${current.id}"]`);
          return parts.join('/');
        }
      } catch {
        // Fall through to structural path
      }
    }

    const tag = current.tagName.toLowerCase();
    if (tag === 'html' || tag === 'body') {
      parts.unshift(tag);
    } else {
      const index = getNthOfTypeIndex(current);
      const needsIndex = hasSameTagSibling(current);
      parts.unshift(needsIndex ? `${tag}[${index}]` : tag);
    }

    current = current.parentElement;
  }

  return `/${parts.join('/')}`;
}

export function getImplicitRole(el: Element): string | undefined {
  const explicit = el.getAttribute('role')?.trim();
  if (explicit) return explicit;

  const tag = el.tagName.toLowerCase();
  switch (tag) {
    case 'button':
      return 'button';
    case 'a':
      return el.hasAttribute('href') ? 'link' : undefined;
    case 'input': {
      const type = (el.getAttribute('type') ?? 'text').toLowerCase();
      if (type === 'checkbox') return 'checkbox';
      if (type === 'radio') return 'radio';
      if (type === 'button' || type === 'submit' || type === 'reset') return 'button';
      if (type === 'search') return 'searchbox';
      return 'textbox';
    }
    case 'textarea':
      return 'textbox';
    case 'select':
      return 'combobox';
    case 'nav':
      return 'navigation';
    case 'main':
      return 'main';
    case 'dialog':
      return 'dialog';
    case 'table':
      return 'table';
    case 'tr':
      return 'row';
    case 'th':
      return 'columnheader';
    case 'td':
      return 'cell';
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4':
    case 'h5':
    case 'h6':
      return 'heading';
    default:
      return undefined;
  }
}

export function getAccessibleLabel(el: Element): string | undefined {
  const ariaLabel = el.getAttribute('aria-label')?.trim();
  if (ariaLabel) return ariaLabel.slice(0, 120);

  const labelledBy = el.getAttribute('aria-labelledby')?.trim();
  if (labelledBy) {
    const texts: string[] = [];
    for (const refId of labelledBy.split(/\s+/)) {
      if (!refId) continue;
      const refEl = document.getElementById(refId);
      const text = refEl?.textContent?.replace(/\s+/g, ' ').trim();
      if (text) texts.push(text);
    }
    if (texts.length > 0) {
      return texts.join(' ').slice(0, 120);
    }
  }

  return undefined;
}

const MAX_CANDIDATE_TEXT_LENGTH = 4000;
const MAX_TIER6_CHILD_ELEMENTS = 12;

export function getNormalizedTextSnippet(
  el: HTMLElement,
  maxLength = 80,
  allowOversized = false
): string | undefined {
  const rawText = el.textContent;
  if (!rawText) return undefined;
  if (!allowOversized && rawText.length > MAX_CANDIDATE_TEXT_LENGTH) {
    return undefined;
  }
  const bounded =
    rawText.length > MAX_CANDIDATE_TEXT_LENGTH
      ? rawText.slice(0, MAX_CANDIDATE_TEXT_LENGTH)
      : rawText;
  const raw = bounded.replace(/\s+/g, ' ').trim();
  if (!raw) return undefined;
  return raw.slice(0, maxLength);
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return Math.round(value * 10000) / 10000;
}

function clampRange(
  value: number,
  min: number,
  max: number,
  fallback: number
): number {
  if (!Number.isFinite(value)) return fallback;
  const clamped = Math.max(min, Math.min(max, value));
  const rounded = Math.round(clamped * 10000) / 10000;
  return rounded === 0 ? 0 : rounded;
}

function pointToSegmentDistance(
  p: { x: number; y: number },
  a: { x: number; y: number },
  b: { x: number; y: number }
): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    return Math.hypot(p.x - a.x, p.y - a.y);
  }
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  const projX = a.x + t * dx;
  const projY = a.y + t * dy;
  return Math.hypot(p.x - projX, p.y - projY);
}

/**
 * Simplifies a polyline using iterative Ramer-Douglas-Peucker while always preserving
 * start and end points. If the result still exceeds `maxPoints`, evenly downsamples
 * while preserving endpoints.
 */
export function simplifyPolyline(
  points: Array<{ x: number; y: number }>,
  epsilon = 2.5,
  maxPoints = 80
): Array<{ x: number; y: number }> {
  const cap = Math.max(0, Math.floor(maxPoints));
  if (cap === 0 || points.length === 0) {
    return [];
  }
  if (cap === 1) {
    const first = points[0]!;
    return [{ x: first.x, y: first.y }];
  }
  if (points.length <= 2) {
    return points.map((p) => ({ x: p.x, y: p.y }));
  }

  const eps = Number.isFinite(epsilon) && epsilon >= 0 ? epsilon : 2.5;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;

  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [startIdx, endIdx] = stack.pop()!;
    if (endIdx - startIdx <= 1) continue;

    const startPt = points[startIdx]!;
    const endPt = points[endIdx]!;
    let maxDist = -1;
    let maxIdx = -1;

    for (let i = startIdx + 1; i < endIdx; i++) {
      const dist = pointToSegmentDistance(points[i]!, startPt, endPt);
      if (dist > maxDist) {
        maxDist = dist;
        maxIdx = i;
      }
    }

    if (maxDist > eps && maxIdx !== -1) {
      keep[maxIdx] = 1;
      stack.push([startIdx, maxIdx], [maxIdx, endIdx]);
    }
  }

  const simplified: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < points.length; i++) {
    if (keep[i]) {
      const pt = points[i]!;
      simplified.push({ x: pt.x, y: pt.y });
    }
  }

  if (simplified.length <= cap) {
    return simplified;
  }

  const downsampled: Array<{ x: number; y: number }> = [];
  const lastIdx = simplified.length - 1;
  for (let i = 0; i < cap; i++) {
    const srcIdx = i === cap - 1 ? lastIdx : Math.round((i * lastIdx) / (cap - 1));
    const pt = simplified[srcIdx]!;
    downsampled.push({ x: pt.x, y: pt.y });
  }
  return downsampled;
}

/**
 * Projects a normalized `AnchorDrawing` into live viewport coordinates relative to `rect`,
 * computing the pin badge position for each shape kind.
 */
export function projectDrawingToViewport(
  drawing: AnchorDrawing,
  rect: DOMRect | { left: number; top: number; width: number; height: number }
): ProjectedDrawing {
  const width = Math.max(1, rect.width);
  const height = Math.max(1, rect.height);
  const projectPoint = (p: NormalizedPoint): { x: number; y: number } => ({
    x: rect.left + p.x * width,
    y: rect.top + p.y * height,
  });

  const start = projectPoint(drawing.start);
  const end = projectPoint(drawing.end);
  const points =
    drawing.points && drawing.points.length > 0
      ? drawing.points.map(projectPoint)
      : undefined;

  let badge: { x: number; y: number };
  if (drawing.shape === 'rect' || drawing.shape === 'ellipse') {
    badge = {
      x: Math.max(start.x, end.x),
      y: Math.min(start.y, end.y),
    };
  } else if (drawing.shape === 'freehand') {
    const lastPt = points && points.length > 0 ? points[points.length - 1]! : end;
    badge = { x: lastPt.x, y: lastPt.y };
  } else {
    badge = { x: end.x, y: end.y };
  }

  return {
    shape: drawing.shape,
    color: drawing.color,
    strokeWidth: drawing.strokeWidth ?? 2.5,
    start,
    end,
    ...(points ? { points } : {}),
    badge,
  };
}

function toPageHtmlElement(el: Element | null): HTMLElement | null {
  let current: Element | null = el;
  while (current) {
    if (isInsidePinPrUi(current)) {
      return null;
    }
    if (current === document.documentElement) {
      return null;
    }
    if (current instanceof HTMLElement) {
      return current;
    }
    current = current.parentElement;
  }
  return null;
}

function pickAnchorElementAtPoint(x: number, y: number): HTMLElement | null {
  if (typeof document.elementFromPoint === 'function') {
    const direct = toPageHtmlElement(document.elementFromPoint(x, y));
    if (direct) {
      return direct;
    }
  }

  if (typeof document.elementsFromPoint === 'function') {
    const stack = document.elementsFromPoint(x, y);
    for (const candidate of stack) {
      const resolved = toPageHtmlElement(candidate);
      if (resolved) {
        return resolved;
      }
    }
  }

  return document.body instanceof HTMLElement ? document.body : null;
}

function buildBaseElementAnchor(
  element: HTMLElement,
  clientX: number,
  clientY: number
): ElementAnchor {
  const rect = element.getBoundingClientRect();
  const offsetX = rect.width > 0 ? clamp01((clientX - rect.left) / rect.width) : 0.5;
  const offsetY = rect.height > 0 ? clamp01((clientY - rect.top) / rect.height) : 0.5;

  const testIdObj = getTestIdAttr(element);
  const stableId = element.id && isStableId(element.id) ? element.id : undefined;
  const role = getImplicitRole(element);
  const ariaLabel = getAccessibleLabel(element);
  const textSnippet = getNormalizedTextSnippet(element, 80, true);
  const domDebugSource = readDebugSourceFromDom(element);

  const anchor: ElementAnchor = {
    route: getCurrentRoute(),
    cssSelector: buildResilientCssSelector(element),
    xpath: buildXPath(element),
    tagName: element.tagName.toLowerCase(),
    offsetRatio: {
      x: offsetX,
      y: offsetY,
    },
    pageFallback: {
      x: Math.round(clientX + window.scrollX),
      y: Math.round(clientY + window.scrollY),
    },
  };

  if (testIdObj) anchor.testId = testIdObj.value;
  if (stableId) anchor.id = stableId;
  if (role) anchor.role = role;
  if (ariaLabel) anchor.ariaLabel = ariaLabel;
  if (textSnippet) anchor.textSnippet = textSnippet;
  if (domDebugSource) anchor.debugSource = domDebugSource;

  return anchor;
}

/**
 * Anchors a viewport-space vector drawing (`rect`, `ellipse`, `arrow`, `line`, `freehand`)
 * to the best underlying page element (falling back to `document.body`).
 */
export function createAnchorForDrawing(
  startViewport: { x: number; y: number },
  endViewport: { x: number; y: number },
  shape: DrawShapeKind,
  color: string,
  strokeWidth: number,
  rawPointsViewport?: Array<{ x: number; y: number }>
): { anchor: ElementAnchor; element: HTMLElement | null } {
  const simplifiedPoints =
    shape === 'freehand' && rawPointsViewport && rawPointsViewport.length >= 2
      ? simplifyPolyline(rawPointsViewport, 2.5, 80)
      : undefined;

  let minX: number;
  let maxX: number;
  let minY: number;
  let maxY: number;

  if (shape === 'freehand' && rawPointsViewport && rawPointsViewport.length > 0) {
    minX = Infinity;
    maxX = -Infinity;
    minY = Infinity;
    maxY = -Infinity;
    for (const pt of rawPointsViewport) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }
  } else {
    minX = Math.min(startViewport.x, endViewport.x);
    maxX = Math.max(startViewport.x, endViewport.x);
    minY = Math.min(startViewport.y, endViewport.y);
    maxY = Math.max(startViewport.y, endViewport.y);
  }

  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;

  let badgeX: number;
  let badgeY: number;
  if (shape === 'rect' || shape === 'ellipse') {
    badgeX = Math.max(startViewport.x, endViewport.x);
    badgeY = Math.min(startViewport.y, endViewport.y);
  } else if (shape === 'freehand') {
    const lastPt =
      simplifiedPoints && simplifiedPoints.length > 0
        ? simplifiedPoints[simplifiedPoints.length - 1]!
        : endViewport;
    badgeX = lastPt.x;
    badgeY = lastPt.y;
  } else {
    badgeX = endViewport.x;
    badgeY = endViewport.y;
  }

  const element = pickAnchorElementAtPoint(centerX, centerY);
  const rect = element
    ? element.getBoundingClientRect()
    : {
        left: 0,
        top: 0,
        width: window.innerWidth || 1,
        height: window.innerHeight || 1,
      };

  const anchor: ElementAnchor = element
    ? buildBaseElementAnchor(element, badgeX, badgeY)
    : {
        route: getCurrentRoute(),
        cssSelector: 'body',
        xpath: '/html/body',
        tagName: 'body',
        offsetRatio: {
          x: clamp01((badgeX - rect.left) / Math.max(1, rect.width)),
          y: clamp01((badgeY - rect.top) / Math.max(1, rect.height)),
        },
        pageFallback: {
          x: Math.round(badgeX + window.scrollX),
          y: Math.round(badgeY + window.scrollY),
        },
      };

  const width = Math.max(1, rect.width);
  const height = Math.max(1, rect.height);
  const normalizePoint = (pt: { x: number; y: number }): NormalizedPoint => ({
    x: clampRange((pt.x - rect.left) / width, -20, 20, 0),
    y: clampRange((pt.y - rect.top) / height, -20, 20, 0),
  });

  const normalizedStart = normalizePoint(startViewport);
  const normalizedEnd = normalizePoint(endViewport);
  const normalizedPoints = simplifiedPoints ? simplifiedPoints.map(normalizePoint) : undefined;

  const rawDrawing: AnchorDrawing = {
    shape,
    color,
    strokeWidth,
    start: normalizedStart,
    end: normalizedEnd,
    ...(normalizedPoints ? { points: normalizedPoints } : {}),
  };

  anchor.drawing = sanitizeDrawing(rawDrawing) ?? rawDrawing;

  return { anchor, element };
}

function computeNormalizedRegion(
  rect: DOMRect,
  regionRect: { left: number; top: number; width: number; height: number }
): AnchorRegion {
  if (rect.width <= 0 || rect.height <= 0) {
    return { x: 0, y: 0, width: 1, height: 1 };
  }

  return {
    x: clampRange((regionRect.left - rect.left) / rect.width, -2, 2, 0),
    y: clampRange((regionRect.top - rect.top) / rect.height, -2, 2, 0),
    width: clampRange(Math.max(0, regionRect.width) / rect.width, 0.01, 5, 1),
    height: clampRange(
      Math.max(0, regionRect.height) / rect.height,
      0.01,
      5,
      1
    ),
  };
}

/**
 * Creates a resilient multi-signal ElementAnchor for a DOM element at the given
 * viewport click coordinates, optionally storing a normalized region rectangle
 * for drag-to-select area pins.
 */
export async function createElementAnchor(
  element: HTMLElement,
  clientX: number,
  clientY: number,
  regionRect?: { left: number; top: number; width: number; height: number }
): Promise<ElementAnchor> {
  const rect = element.getBoundingClientRect();
  const anchor = buildBaseElementAnchor(element, clientX, clientY);
  const { reactComponent, debugSource } = await queryReactComponentStack(element);

  if (reactComponent) anchor.reactComponent = reactComponent;
  if (debugSource) anchor.debugSource = debugSource;
  if (regionRect) anchor.region = computeNormalizedRegion(rect, regionRect);

  return anchor;
}

export function getVisibleRect(el: Element): DOMRect | null {
  if (!el.isConnected) return null;
  if (isInsidePinPrUi(el)) return null;

  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 && rect.height <= 0) return null;

  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return null;

  return rect;
}

export function isElementVisible(el: HTMLElement): boolean {
  return getVisibleRect(el) !== null;
}

const DETACHED_ANCHOR: ResolvedAnchor = {
  element: null,
  status: 'detached',
  score: 0,
  rect: null,
  pinPoint: null,
  regionRect: null,
};

function buildResolved(
  element: HTMLElement,
  rect: DOMRect,
  status: 'exact' | 'fuzzy',
  score: number,
  offsetRatio: { x: number; y: number },
  region?: AnchorRegion,
  drawing?: AnchorDrawing
): ResolvedAnchor {
  if (drawing) {
    const drawingGeometry = projectDrawingToViewport(drawing, rect);
    const regionRect = region
      ? {
          x: rect.left + region.x * rect.width,
          y: rect.top + region.y * rect.height,
          width: region.width * rect.width,
          height: region.height * rect.height,
        }
      : null;
    return {
      element,
      status,
      score,
      rect,
      pinPoint: {
        x: drawingGeometry.badge.x,
        y: drawingGeometry.badge.y,
      },
      regionRect,
      drawingGeometry,
    };
  }

  if (region) {
    const regionRect = {
      x: rect.left + region.x * rect.width,
      y: rect.top + region.y * rect.height,
      width: region.width * rect.width,
      height: region.height * rect.height,
    };
    return {
      element,
      status,
      score,
      rect,
      pinPoint: {
        x: regionRect.x + regionRect.width,
        y: regionRect.y,
      },
      regionRect,
    };
  }

  return {
    element,
    status,
    score,
    rect,
    pinPoint: {
      x: rect.left + rect.width * offsetRatio.x,
      y: rect.top + rect.height * offsetRatio.y,
    },
    regionRect: null,
  };
}

/**
 * Repositions an already-resolved cached DOM element with a single
 * `getBoundingClientRect()` read and zero DOM queries.
 */
export function projectResolvedElement(
  element: HTMLElement,
  anchor: ElementAnchor,
  status: 'exact' | 'fuzzy',
  score: number
): ResolvedAnchor {
  if (!element.isConnected) {
    return { ...DETACHED_ANCHOR };
  }
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 && rect.height <= 0) {
    return { ...DETACHED_ANCHOR };
  }
  return buildResolved(
    element,
    rect,
    status,
    score,
    anchor.offsetRatio,
    anchor.region,
    anchor.drawing
  );
}

function computeTextSimilarity(a: string, b: string): number {
  const na = a.toLowerCase().replace(/\s+/g, ' ').trim();
  const nb = b.toLowerCase().replace(/\s+/g, ' ').trim();
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) {
    const shorter = Math.min(na.length, nb.length);
    const longer = Math.max(na.length, nb.length);
    return shorter / longer;
  }

  const tokensA = new Set(na.split(' ').filter(Boolean));
  const tokensB = new Set(nb.split(' ').filter(Boolean));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  let overlap = 0;
  for (const token of tokensA) {
    if (tokensB.has(token)) overlap += 1;
  }
  return (2 * overlap) / (tokensA.size + tokensB.size);
}

/**
 * Resolves an ElementAnchor against the current live DOM using a 6-tier fallback
 * hierarchy and computes viewport-relative `pinPoint` (and optional `regionRect`) coordinates.
 */
export function resolveElementAnchor(
  anchor: ElementAnchor,
  currentRoute: string
): ResolvedAnchor {
  if (normalizeRoute(anchor.route) !== normalizeRoute(currentRoute)) {
    return { ...DETACHED_ANCHOR };
  }

  const expectedTag = anchor.tagName.toLowerCase();

  // Tier 1: data-testid / data-test / data-cy exact match (1.0)
  if (anchor.testId) {
    const escaped = escapeAttrValue(anchor.testId);
    const selector = `[data-testid="${escaped}"], [data-test="${escaped}"], [data-cy="${escaped}"]`;
    try {
      const candidates = document.querySelectorAll<HTMLElement>(selector);
      for (let i = 0; i < candidates.length; i++) {
        const candidate = candidates[i];
        if (!candidate) continue;
        const rect = getVisibleRect(candidate);
        if (rect) {
          return buildResolved(
            candidate,
            rect,
            'exact',
            1.0,
            anchor.offsetRatio,
            anchor.region,
            anchor.drawing
          );
        }
      }
    } catch {
      // ignore invalid selector
    }
  }

  // Tier 2: stable id exact match (0.98)
  if (anchor.id && isStableId(anchor.id)) {
    const el = document.getElementById(anchor.id);
    if (el) {
      const rect = getVisibleRect(el);
      if (rect) {
        return buildResolved(
          el,
          rect,
          'exact',
          0.98,
          anchor.offsetRatio,
          anchor.region,
          anchor.drawing
        );
      }
    }
  }

  // Tier 3: cssSelector exact match verifying tagName (0.92)
  if (anchor.cssSelector) {
    try {
      const candidates = document.querySelectorAll<HTMLElement>(anchor.cssSelector);
      for (let i = 0; i < candidates.length; i++) {
        const candidate = candidates[i];
        if (!candidate || candidate.tagName.toLowerCase() !== expectedTag) continue;
        const rect = getVisibleRect(candidate);
        if (rect) {
          return buildResolved(
            candidate,
            rect,
            'exact',
            0.92,
            anchor.offsetRatio,
            anchor.region,
            anchor.drawing
          );
        }
      }
    } catch {
      // ignore invalid selector
    }
  }

  // Tier 4: ariaLabel + role/tagName match (0.85)
  if (anchor.ariaLabel) {
    const targetLabel = anchor.ariaLabel.toLowerCase();
    const escapedLabel = escapeAttrValue(anchor.ariaLabel);

    // Fast path: direct attribute selector lookup before broad scan
    try {
      const direct = document.querySelector<HTMLElement>(
        `[aria-label="${escapedLabel}"]`
      );
      if (direct) {
        const candidateRole = getImplicitRole(direct);
        const roleMatch = anchor.role ? candidateRole === anchor.role : false;
        const tagMatch = direct.tagName.toLowerCase() === expectedTag;
        if (roleMatch || tagMatch) {
          const rect = getVisibleRect(direct);
          if (rect) {
            return buildResolved(
              direct,
              rect,
              'fuzzy',
              0.85,
              anchor.offsetRatio,
              anchor.region,
              anchor.drawing
            );
          }
        }
      }
    } catch {
      // ignore invalid selector
    }

    const candidates = document.querySelectorAll<HTMLElement>(
      '[aria-label], [aria-labelledby]'
    );
    for (let i = 0; i < candidates.length; i++) {
      const candidate = candidates[i];
      if (!candidate) continue;
      const label = getAccessibleLabel(candidate)?.toLowerCase();
      if (label !== targetLabel) continue;

      const candidateRole = getImplicitRole(candidate);
      const roleMatch = anchor.role ? candidateRole === anchor.role : false;
      const tagMatch = candidate.tagName.toLowerCase() === expectedTag;
      if (!roleMatch && !tagMatch) continue;

      const rect = getVisibleRect(candidate);
      if (rect) {
        return buildResolved(
          candidate,
          rect,
          'fuzzy',
          0.85,
          anchor.offsetRatio,
          anchor.region,
          anchor.drawing
        );
      }
    }
  }

  // Tier 5: XPath match (0.80)
  if (anchor.xpath && typeof document.evaluate === 'function') {
    try {
      const result = document.evaluate(
        anchor.xpath,
        document,
        null,
        XPathResult.FIRST_ORDERED_NODE_TYPE,
        null
      );
      const node = result.singleNodeValue;
      if (node instanceof HTMLElement) {
        const rect = getVisibleRect(node);
        if (rect) {
          return buildResolved(
            node,
            rect,
            'fuzzy',
            0.80,
            anchor.offsetRatio,
            anchor.region,
            anchor.drawing
          );
        }
      }
    } catch {
      // ignore invalid XPath
    }
  }

  // Tier 6: textSnippet + tagName fuzzy match across visible elements (0.72)
  if (anchor.textSnippet) {
    const candidates = document.querySelectorAll<HTMLElement>(expectedTag);
    let bestEl: HTMLElement | null = null;
    let bestRect: DOMRect | null = null;
    let bestSimilarity = 0;

    for (let i = 0; i < candidates.length; i++) {
      const candidate = candidates[i];
      if (!candidate || candidate.childElementCount > MAX_TIER6_CHILD_ELEMENTS) continue;
      const text = getNormalizedTextSnippet(candidate, 160);
      if (!text) continue;
      const similarity = computeTextSimilarity(anchor.textSnippet, text);
      if (similarity < 0.6 || similarity <= bestSimilarity) continue;

      const rect = getVisibleRect(candidate);
      if (!rect) continue;

      bestSimilarity = similarity;
      bestEl = candidate;
      bestRect = rect;
      if (similarity === 1) break;
    }

    if (bestEl && bestRect && bestSimilarity >= 0.6) {
      return buildResolved(
        bestEl,
        bestRect,
        'fuzzy',
        0.72,
        anchor.offsetRatio,
        anchor.region,
        anchor.drawing
      );
    }
  }

  return { ...DETACHED_ANCHOR };
}
