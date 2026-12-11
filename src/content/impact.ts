/**
 * PR Impact / Diff Lens DOM matching engine.
 *
 * Maps PR diff signals (`source`, `attribute`, `component`, `copy`) onto live
 * visible host DOM elements in a single fast pass, then refreshes bounding
 * rects on scroll/resize with zero DOM queries.
 */

import type {
  ImpactAttributeType,
  ImpactedRoute,
  ImpactSignal,
  ImpactSignalKind,
  PrChangedFile,
  PrImpactSummary,
} from '../shared/types';
import type {
  ScanImpactHit,
  ScanImpactRequestDetail,
  ScanImpactResultDetail,
} from './main-world';
import { getVisibleRect, isInsidePinPrUi, normalizeRoute } from './anchor';

const PINPR_SCAN_IMPACT_EVENT = 'pinpr:scan-impact';
const PINPR_SCAN_IMPACT_RESULT_EVENT = 'pinpr:scan-impact-result';
const CALQUE_IMPACT_HIT_ATTR = 'data-calque-impact-hit';

const MAIN_WORLD_SCAN_TIMEOUT_MS = 45;
const MAX_IMPACT_HIGHLIGHTS = 36;
const MAX_CSS_CLASS_MATCHES = 6;
const MAX_ATTRIBUTE_MATCHES = 20;
const MAX_COPY_MATCHES_PER_SIGNAL = 8;
const MAX_COPY_CHILD_ELEMENTS = 4;
const MAX_COPY_ELEMENT_RAW_TEXT = 600;
const MIN_EXACT_COPY_LENGTH = 2;
const MIN_SUBSTRING_COPY_LENGTH = 4;
const MAX_SUBSTRING_LENGTH_RATIO = 2.5;

const COPY_ELEMENT_SELECTOR =
  'button, a, h1, h2, h3, h4, h5, h6, label, th, td, span, p, li, [role="button"], [role="menuitem"], [role="tab"], [role="heading"]';

export interface MatchedImpactElement {
  id: string;
  element: HTMLElement;
  rect: DOMRect;
  file: PrChangedFile;
  kind: ImpactSignalKind;
  attrType?: ImpactAttributeType;
  matchedValue: string;
  hunkSnippet?: string;
  lineNumber?: number;
  confidence: 'high' | 'medium' | 'low';
}

type ImpactConfidence = MatchedImpactElement['confidence'];

interface CandidateMatch {
  element: HTMLElement;
  rect: DOMRect;
  file: PrChangedFile;
  kind: ImpactSignalKind;
  attrType?: ImpactAttributeType;
  matchedValue: string;
  hunkSnippet?: string;
  lineNumber?: number;
  confidence: ImpactConfidence;
}

const CONFIDENCE_RANK: Record<ImpactConfidence, number> = {
  high: 3,
  medium: 2,
  low: 1,
};

const KIND_RANK: Record<ImpactSignalKind, number> = {
  source: 4,
  attribute: 3,
  component: 2,
  copy: 1,
};

let impactScanCounter = 0;

function escapeCssIdentifier(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/([^\w-])/g, '\\$1');
}

function escapeAttrSelectorValue(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\a ')
    .replace(/\r/g, '\\d ')
    .replace(/\f/g, '\\c ');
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

function normalizePathForSuffixMatch(raw: string): string {
  return normalizeSourceFileName(raw)
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/)+/, '')
    .replace(/^\/+/, '')
    .toLowerCase();
}

function parseSourceAttr(raw: string): { fileName: string; lineNumber?: number } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const withCol = /^(.+):(\d+):(\d+)$/.exec(trimmed);
  if (withCol && withCol[1] && withCol[2]) {
    const fileName = normalizeSourceFileName(withCol[1]);
    if (!fileName) return null;
    const lineNum = Math.floor(Number(withCol[2]));
    return lineNum > 0 ? { fileName, lineNumber: lineNum } : { fileName };
  }

  const withLine = /^(.+):(\d+)$/.exec(trimmed);
  if (withLine && withLine[1] && withLine[2]) {
    const fileName = normalizeSourceFileName(withLine[1]);
    if (!fileName) return null;
    const lineNum = Math.floor(Number(withLine[2]));
    return lineNum > 0 ? { fileName, lineNumber: lineNum } : { fileName };
  }

  const fileName = normalizeSourceFileName(trimmed);
  return fileName ? { fileName } : null;
}

function matchesSourceSuffix(normalizedPath: string, normalizedSuffix: string): boolean {
  if (!normalizedPath || !normalizedSuffix) return false;
  if (normalizedPath === normalizedSuffix) return true;
  if (normalizedPath.endsWith(`/${normalizedSuffix}`)) return true;
  if (normalizedPath.includes('/') && normalizedSuffix.endsWith(`/${normalizedPath}`)) {
    return true;
  }
  return false;
}

function isGiantContainer(rect: DOMRect): boolean {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  if (vw <= 0 || vh <= 0) return false;
  return rect.width > vw * 0.92 && rect.height > vh * 0.85;
}

function stripQueryFromRoute(normalizedRoute: string): string {
  const qIdx = normalizedRoute.indexOf('?');
  return qIdx >= 0 ? normalizedRoute.slice(0, qIdx) : normalizedRoute;
}

function doesImpactedRouteMatch(
  impactedRoute: ImpactedRoute,
  currentPathname: string
): boolean {
  const targetPathname = stripQueryFromRoute(normalizeRoute(impactedRoute.route));
  if (targetPathname === currentPathname) return true;
  if (!impactedRoute.isDynamic && !targetPathname.includes('[')) return false;

  const patternSegments = targetPathname.split('/').filter(Boolean);
  const currentSegments = currentPathname.split('/').filter(Boolean);

  for (let i = 0; i < patternSegments.length; i++) {
    const patternSeg = patternSegments[i];
    if (!patternSeg) return false;

    // Optional catch-all `[[...slug]]` or catch-all `[...slug]`
    if (patternSeg.startsWith('[[...') && patternSeg.endsWith(']]')) {
      return true;
    }
    if (patternSeg.startsWith('[...') && patternSeg.endsWith(']')) {
      return i < currentSegments.length;
    }

    const currentSeg = currentSegments[i];
    if (currentSeg === undefined) return false;

    if (patternSeg.startsWith('[') && patternSeg.endsWith(']')) {
      if (currentSeg.length === 0) return false;
      continue;
    }

    if (patternSeg !== currentSeg) return false;
  }

  return patternSegments.length === currentSegments.length;
}

function collectRoutePriorityFiles(
  routes: ImpactedRoute[],
  currentRoute: string
): Set<string> {
  const priority = new Set<string>();
  const currentPathname = stripQueryFromRoute(normalizeRoute(currentRoute));
  for (let i = 0; i < routes.length; i++) {
    const impacted = routes[i];
    if (!impacted) continue;
    if (!doesImpactedRouteMatch(impacted, currentPathname)) continue;
    for (let j = 0; j < impacted.files.length; j++) {
      const filename = impacted.files[j];
      if (filename) priority.add(filename);
    }
  }
  return priority;
}

function normalizeCopyText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().toLowerCase();
}

function collectAndStripMainWorldHits(reqId: string): Map<number, HTMLElement> {
  const elementsByIndex = new Map<number, HTMLElement>();
  const prefix = `${reqId}:`;
  const marked = document.querySelectorAll<HTMLElement>(`[${CALQUE_IMPACT_HIT_ATTR}]`);
  for (let i = 0; i < marked.length; i++) {
    const el = marked[i];
    if (!el) continue;
    const attr = el.getAttribute(CALQUE_IMPACT_HIT_ATTR);
    if (!attr || !attr.startsWith(prefix)) continue;
    el.removeAttribute(CALQUE_IMPACT_HIT_ATTR);
    const indexNum = Number(attr.slice(prefix.length));
    if (Number.isInteger(indexNum) && indexNum >= 0) {
      elementsByIndex.set(indexNum, el);
    }
  }
  return elementsByIndex;
}

interface MainWorldImpactResult {
  hit: ScanImpactHit;
  element: HTMLElement;
}

function queryMainWorldImpactScan(
  componentNames: string[],
  sourceSuffixes: string[]
): Promise<MainWorldImpactResult[]> {
  if (componentNames.length === 0 && sourceSuffixes.length === 0) {
    return Promise.resolve([]);
  }

  return new Promise((resolve) => {
    impactScanCounter += 1;
    const reqId = `calque_impact_${Date.now().toString(36)}_${impactScanCounter}_${Math.random()
      .toString(36)
      .slice(2, 7)}`;

    let settled = false;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      window.removeEventListener(PINPR_SCAN_IMPACT_RESULT_EVENT, onResult);
      if (timerId !== undefined) {
        clearTimeout(timerId);
        timerId = undefined;
      }
    };

    const finish = (results: MainWorldImpactResult[]) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(results);
    };

    const onResult = (event: Event) => {
      const custom = event as CustomEvent<ScanImpactResultDetail | undefined>;
      const detail = custom.detail;
      if (!detail || detail.reqId !== reqId) return;

      const elementsByIndex = collectAndStripMainWorldHits(reqId);
      const paired: MainWorldImpactResult[] = [];
      if (Array.isArray(detail.hits)) {
        for (let i = 0; i < detail.hits.length; i++) {
          const hit = detail.hits[i];
          if (!hit) continue;
          const element = elementsByIndex.get(hit.probeIndex);
          if (!element) continue;
          paired.push({ hit, element });
        }
      }
      finish(paired);
    };

    window.addEventListener(PINPR_SCAN_IMPACT_RESULT_EVENT, onResult);

    timerId = setTimeout(() => {
      // Remove any stray temporary attributes if the MAIN-world listener lagged.
      collectAndStripMainWorldHits(reqId);
      finish([]);
    }, MAIN_WORLD_SCAN_TIMEOUT_MS);

    window.dispatchEvent(
      new CustomEvent<ScanImpactRequestDetail>(PINPR_SCAN_IMPACT_EVENT, {
        detail: {
          reqId,
          componentNames,
          sourceSuffixes,
        },
      })
    );
  });
}

function buildAttributeSelector(
  attrType: ImpactAttributeType,
  rawValue: string
): string | null {
  const value = rawValue.trim();
  if (!value) return null;

  switch (attrType) {
    case 'testid': {
      const escaped = escapeAttrSelectorValue(value);
      return `[data-testid="${escaped}"], [data-test="${escaped}"], [data-cy="${escaped}"]`;
    }
    case 'aria-label': {
      const escaped = escapeAttrSelectorValue(value);
      return `[aria-label="${escaped}"]`;
    }
    case 'placeholder': {
      const escaped = escapeAttrSelectorValue(value);
      return `[placeholder="${escaped}"]`;
    }
    case 'id':
      return `#${escapeCssIdentifier(value)}`;
    case 'href': {
      const escaped = escapeAttrSelectorValue(value);
      if (value.length >= 2 && value !== '/' && value !== '#') {
        return `a[href="${escaped}"], a[href$="${escaped}"]`;
      }
      return `a[href="${escaped}"]`;
    }
    case 'css-class':
      return `.${escapeCssIdentifier(value)}`;
    default:
      return null;
  }
}

function isBetterCandidate(
  next: CandidateMatch,
  existing: CandidateMatch,
  routePriorityFiles: Set<string>
): boolean {
  const nextConf = CONFIDENCE_RANK[next.confidence];
  const existingConf = CONFIDENCE_RANK[existing.confidence];
  if (nextConf !== existingConf) {
    return nextConf > existingConf;
  }

  const nextKind = KIND_RANK[next.kind];
  const existingKind = KIND_RANK[existing.kind];
  if (nextKind !== existingKind) {
    return nextKind > existingKind;
  }

  const nextInRoute = routePriorityFiles.has(next.file.filename);
  const existingInRoute = routePriorityFiles.has(existing.file.filename);
  if (nextInRoute !== existingInRoute) {
    return nextInRoute;
  }

  return false;
}

function isPreferredSignal(
  next: ImpactSignal,
  existing: ImpactSignal | undefined,
  routePriorityFiles: Set<string>
): boolean {
  if (!existing) return true;
  return (
    routePriorityFiles.has(next.filename) &&
    !routePriorityFiles.has(existing.filename)
  );
}

/**
 * Scans the live host DOM against PR diff signals and returns up to 36
 * deduplicated, confidence-ranked highlights sorted top-to-bottom.
 */
export async function scanPageForPrImpact(
  summary: PrImpactSummary,
  currentRoute: string
): Promise<MatchedImpactElement[]> {
  if (
    typeof document === 'undefined' ||
    summary.files.length === 0 ||
    summary.signals.length === 0
  ) {
    return [];
  }

  const filesByName = new Map<string, PrChangedFile>(
    summary.files.map((f) => [f.filename, f])
  );
  const routePriorityFiles = collectRoutePriorityFiles(summary.routes, currentRoute);

  const sourceSignals: ImpactSignal[] = [];
  const attributeSignals: ImpactSignal[] = [];
  const componentSignals: ImpactSignal[] = [];
  const copySignals: ImpactSignal[] = [];

  for (let i = 0; i < summary.signals.length; i++) {
    const signal = summary.signals[i];
    if (!signal || !filesByName.has(signal.filename)) continue;
    const value = signal.value.trim();
    if (!value) continue;

    switch (signal.kind) {
      case 'source':
        sourceSignals.push(signal);
        break;
      case 'attribute':
        attributeSignals.push(signal);
        break;
      case 'component':
        componentSignals.push(signal);
        break;
      case 'copy':
        copySignals.push(signal);
        break;
    }
  }

  const matchedByElement = new Map<HTMLElement, CandidateMatch>();

  const recordCandidate = (
    el: Element,
    rect: DOMRect | null,
    signal: ImpactSignal,
    confidence: ImpactConfidence,
    lineNumberOverride?: number
  ): boolean => {
    if (!(el instanceof HTMLElement)) return false;
    if (el === document.body || el === document.documentElement) return false;
    if (!rect || rect.width <= 0 || rect.height <= 0) return false;
    if (isGiantContainer(rect)) return false;

    const file = filesByName.get(signal.filename);
    if (!file) return false;

    const candidate: CandidateMatch = {
      element: el,
      rect,
      file,
      kind: signal.kind,
      matchedValue: signal.value,
      confidence,
    };
    if (signal.attrType) candidate.attrType = signal.attrType;
    if (signal.hunkSnippet) candidate.hunkSnippet = signal.hunkSnippet;
    const resolvedLine = lineNumberOverride ?? signal.lineNumber;
    if (resolvedLine !== undefined) candidate.lineNumber = resolvedLine;

    const existing = matchedByElement.get(el);
    if (!existing || isBetterCandidate(candidate, existing, routePriorityFiles)) {
      matchedByElement.set(el, candidate);
      return true;
    }
    return false;
  };

  // ==================== 1. Source Signals & Batched MAIN-World Scan ====================
  const sourceSignalByRawValue = new Map<string, ImpactSignal>();
  const sourceSignalByNormalized = new Map<string, ImpactSignal>();
  const normalizedSourceEntries: Array<{ normalized: string; signal: ImpactSignal }> = [];

  for (let i = 0; i < sourceSignals.length; i++) {
    const signal = sourceSignals[i];
    if (!signal) continue;
    const raw = signal.value.trim();
    const normalized = normalizePathForSuffixMatch(raw);
    if (!normalized) continue;

    if (isPreferredSignal(signal, sourceSignalByRawValue.get(raw), routePriorityFiles)) {
      sourceSignalByRawValue.set(raw, signal);
    }
    if (
      isPreferredSignal(signal, sourceSignalByNormalized.get(normalized), routePriorityFiles)
    ) {
      sourceSignalByNormalized.set(normalized, signal);
    }
  }

  for (const [normalized, signal] of sourceSignalByNormalized.entries()) {
    normalizedSourceEntries.push({ normalized, signal });
  }
  normalizedSourceEntries.sort((a, b) => b.normalized.length - a.normalized.length);

  // 1a. Direct DOM `[data-calque-source], [data-pinpr-source]` scan
  if (normalizedSourceEntries.length > 0) {
    const sourceElements = document.querySelectorAll<HTMLElement>(
      '[data-calque-source], [data-pinpr-source]'
    );
    for (let i = 0; i < sourceElements.length; i++) {
      const el = sourceElements[i];
      if (!el || isInsidePinPrUi(el)) continue;
      const rawAttr =
        el.getAttribute('data-calque-source') ?? el.getAttribute('data-pinpr-source');
      if (!rawAttr) continue;
      const parsed = parseSourceAttr(rawAttr);
      if (!parsed) continue;
      const normalizedAttrPath = normalizePathForSuffixMatch(parsed.fileName);
      if (!normalizedAttrPath) continue;

      let matchedSignal: ImpactSignal | undefined;
      for (let j = 0; j < normalizedSourceEntries.length; j++) {
        const entry = normalizedSourceEntries[j];
        if (entry && matchesSourceSuffix(normalizedAttrPath, entry.normalized)) {
          matchedSignal = entry.signal;
          break;
        }
      }
      if (!matchedSignal) continue;

      const rect = getVisibleRect(el);
      recordCandidate(el, rect, matchedSignal, 'high', parsed.lineNumber);
    }
  }

  // 1b + 3. Single batched MAIN-world React Fiber scan for `_debugSource` + `component`
  const componentSignalByName = new Map<string, ImpactSignal>();
  for (let i = 0; i < componentSignals.length; i++) {
    const signal = componentSignals[i];
    if (!signal) continue;
    const name = signal.value.trim();
    if (!name) continue;
    if (isPreferredSignal(signal, componentSignalByName.get(name), routePriorityFiles)) {
      componentSignalByName.set(name, signal);
    }
  }

  const componentNames = Array.from(componentSignalByName.keys());
  const sourceSuffixes = Array.from(sourceSignalByRawValue.keys());

  if (componentNames.length > 0 || sourceSuffixes.length > 0) {
    const mainWorldResults = await queryMainWorldImpactScan(
      componentNames,
      sourceSuffixes
    );
    for (let i = 0; i < mainWorldResults.length; i++) {
      const item = mainWorldResults[i];
      if (!item) continue;
      const { hit, element } = item;

      if (hit.kind === 'source') {
        const signal =
          sourceSignalByRawValue.get(hit.matchedValue) ??
          sourceSignalByNormalized.get(normalizePathForSuffixMatch(hit.matchedValue));
        if (!signal) continue;
        const rect = getVisibleRect(element);
        recordCandidate(element, rect, signal, 'high', hit.lineNumber);
      } else if (hit.kind === 'component') {
        const signal = componentSignalByName.get(hit.matchedValue);
        if (!signal) continue;
        const rect = getVisibleRect(element);
        recordCandidate(element, rect, signal, 'medium', hit.lineNumber);
      }
    }
  }

  // ==================== 2. Attribute Signals (`high` confidence) ====================
  for (let i = 0; i < attributeSignals.length; i++) {
    const signal = attributeSignals[i];
    if (!signal || !signal.attrType) continue;

    const selector = buildAttributeSelector(signal.attrType, signal.value);
    if (!selector) continue;

    let candidates: NodeListOf<HTMLElement>;
    try {
      candidates = document.querySelectorAll<HTMLElement>(selector);
    } catch {
      continue;
    }

    const cap =
      signal.attrType === 'css-class'
        ? MAX_CSS_CLASS_MATCHES
        : MAX_ATTRIBUTE_MATCHES;
    let matchedCount = 0;

    for (let j = 0; j < candidates.length && matchedCount < cap; j++) {
      const el = candidates[j];
      if (!el || isInsidePinPrUi(el)) continue;
      const rect = getVisibleRect(el);
      if (!rect || rect.width <= 0 || rect.height <= 0 || isGiantContainer(rect)) {
        continue;
      }
      recordCandidate(el, rect, signal, 'high');
      matchedCount += 1;
    }
  }

  // ==================== 4. Copy Signals (`medium` exact / `low` substring) ====================
  if (copySignals.length > 0) {
    const exactCopyMap = new Map<string, ImpactSignal>();
    for (let i = 0; i < copySignals.length; i++) {
      const signal = copySignals[i];
      if (!signal) continue;
      const normalized = normalizeCopyText(signal.value);
      if (normalized.length < MIN_EXACT_COPY_LENGTH) continue;
      if (isPreferredSignal(signal, exactCopyMap.get(normalized), routePriorityFiles)) {
        exactCopyMap.set(normalized, signal);
      }
    }

    const substringCopyList: Array<{ normalized: string; signal: ImpactSignal }> = [];
    for (const [normalized, signal] of exactCopyMap.entries()) {
      if (normalized.length >= MIN_SUBSTRING_COPY_LENGTH) {
        substringCopyList.push({ normalized, signal });
      }
    }
    // Longest phrase first so specific copy beats shorter overlapping tokens.
    substringCopyList.sort((a, b) => b.normalized.length - a.normalized.length);

    if (exactCopyMap.size > 0) {
      const copyHitCounts = new Map<string, number>();
      const textElements = document.querySelectorAll<HTMLElement>(COPY_ELEMENT_SELECTOR);

      for (let i = 0; i < textElements.length; i++) {
        const el = textElements[i];
        if (!el || el.childElementCount > MAX_COPY_CHILD_ELEMENTS) continue;
        if (isInsidePinPrUi(el)) continue;

        // Skip elements that already have a match that copy cannot outrank.
        const existing = matchedByElement.get(el);
        if (
          existing &&
          (existing.confidence === 'high' ||
            (existing.confidence === 'medium' && existing.kind !== 'copy'))
        ) {
          continue;
        }

        const rawText = el.textContent;
        if (!rawText || rawText.length > MAX_COPY_ELEMENT_RAW_TEXT) continue;

        const normalizedText = normalizeCopyText(rawText);
        if (normalizedText.length < MIN_EXACT_COPY_LENGTH) continue;

        // 4a. Exact match (`medium` confidence)
        const exactSignal = exactCopyMap.get(normalizedText);
        if (exactSignal) {
          const hitKey = `exact:${normalizedText}`;
          const count = copyHitCounts.get(hitKey) ?? 0;
          if (count < MAX_COPY_MATCHES_PER_SIGNAL) {
            const rect = getVisibleRect(el);
            if (rect && rect.width > 0 && rect.height > 0 && !isGiantContainer(rect)) {
              if (recordCandidate(el, rect, exactSignal, 'medium')) {
                copyHitCounts.set(hitKey, count + 1);
              }
            }
          }
          continue;
        }

        // Skip substring pass if element already has a medium-confidence match.
        if (existing && existing.confidence === 'medium') continue;

        // 4b. Clean substring match (`low` confidence)
        for (let j = 0; j < substringCopyList.length; j++) {
          const entry = substringCopyList[j];
          if (!entry) continue;
          if (normalizedText.length < entry.normalized.length) continue;
          if (normalizedText.length > entry.normalized.length * MAX_SUBSTRING_LENGTH_RATIO) {
            continue;
          }
          if (!normalizedText.includes(entry.normalized)) continue;

          const hitKey = `sub:${entry.normalized}`;
          const count = copyHitCounts.get(hitKey) ?? 0;
          if (count < MAX_COPY_MATCHES_PER_SIGNAL) {
            const rect = getVisibleRect(el);
            if (rect && rect.width > 0 && rect.height > 0 && !isGiantContainer(rect)) {
              if (recordCandidate(el, rect, entry.signal, 'low')) {
                copyHitCounts.set(hitKey, count + 1);
              }
            }
          }
          break;
        }
      }
    }
  }

  // ==================== Smart Deduplication, Sorting & Cap ====================
  // If an ancestor and its descendant matched the *same* file with equal or lower
  // confidence on the ancestor, drop the ancestor to avoid messy nested boxes.
  const ancestorsToDrop = new Set<HTMLElement>();
  for (const [el, childMatch] of matchedByElement.entries()) {
    const childConfRank = CONFIDENCE_RANK[childMatch.confidence];
    let ancestor: HTMLElement | null = el.parentElement;
    while (ancestor && ancestor !== document.body && ancestor !== document.documentElement) {
      const ancestorMatch = matchedByElement.get(ancestor);
      if (
        ancestorMatch &&
        ancestorMatch.file.filename === childMatch.file.filename &&
        CONFIDENCE_RANK[ancestorMatch.confidence] <= childConfRank
      ) {
        ancestorsToDrop.add(ancestor);
      }
      ancestor = ancestor.parentElement;
    }
  }

  const finalCandidates: CandidateMatch[] = [];
  for (const [el, candidate] of matchedByElement.entries()) {
    if (ancestorsToDrop.has(el)) continue;
    if (isGiantContainer(candidate.rect)) continue;
    finalCandidates.push(candidate);
  }

  // Sort top-to-bottom (`rect.top`, then `rect.left`).
  finalCandidates.sort((a, b) => {
    const topDiff = a.rect.top - b.rect.top;
    if (Math.abs(topDiff) > 0.5) return topDiff;
    return a.rect.left - b.rect.left;
  });

  const capped = finalCandidates.slice(0, MAX_IMPACT_HIGHLIGHTS);
  const results: MatchedImpactElement[] = [];

  for (let i = 0; i < capped.length; i++) {
    const item = capped[i];
    if (!item) continue;

    const matched: MatchedImpactElement = {
      id: `impact:${i}:${item.file.filename}:${item.kind}:${item.matchedValue}`,
      element: item.element,
      rect: item.rect,
      file: item.file,
      kind: item.kind,
      matchedValue: item.matchedValue,
      confidence: item.confidence,
    };
    if (item.attrType) matched.attrType = item.attrType;
    if (item.hunkSnippet) matched.hunkSnippet = item.hunkSnippet;
    if (item.lineNumber !== undefined) matched.lineNumber = item.lineNumber;

    results.push(matched);
  }

  return results;
}

/**
 * Fast scroll/resize refresh for already-matched impact elements:
 * filters to connected elements, re-reads `getBoundingClientRect()` once per
 * element, drops zero-area rects, and performs zero DOM queries.
 */
export function projectImpactElements(
  matches: MatchedImpactElement[]
): MatchedImpactElement[] {
  const projected: MatchedImpactElement[] = [];
  for (let i = 0; i < matches.length; i++) {
    const match = matches[i];
    if (!match || !match.element.isConnected) continue;
    const rect = match.element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    projected.push({
      ...match,
      rect,
    });
  }
  return projected;
}
