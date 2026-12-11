import type { ElementStyleSnapshot } from '../shared/types';

const MAX_CLASSES = 12;
const MAX_CSS_VARIABLES = 32;

const RGB_RE =
  /^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*(\d*(?:\.\d+)?))?\s*\)$/i;

const MODERN_RGB_RE =
  /^rgba?\(\s*(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)(?:\s*\/\s*(\d*(?:\.\d+)?%?))?\s*\)$/i;

function byteToHex(value: number): string {
  const clamped = Math.max(0, Math.min(255, Math.round(value)));
  return clamped.toString(16).padStart(2, '0');
}

function parseAlpha(raw: string | undefined): number {
  if (raw === undefined || raw === '') return 1;
  if (raw.endsWith('%')) {
    const pct = Number.parseFloat(raw.slice(0, -1));
    return Number.isFinite(pct) ? pct / 100 : 1;
  }
  const num = Number.parseFloat(raw);
  return Number.isFinite(num) ? num : 1;
}

/**
 * Formats an opaque `rgb(...)` / `rgba(..., 1)` color as `#rrggbb`.
 * Transparent or translucent colors remain `rgba(...)` (or `transparent` for fully clear).
 */
function formatColor(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  const match = RGB_RE.exec(trimmed) ?? MODERN_RGB_RE.exec(trimmed);
  if (!match) return trimmed;

  const r = Number.parseFloat(match[1] ?? '0');
  const g = Number.parseFloat(match[2] ?? '0');
  const b = Number.parseFloat(match[3] ?? '0');
  const alpha = parseAlpha(match[4]);

  if (alpha >= 0.999) {
    return `#${byteToHex(r)}${byteToHex(g)}${byteToHex(b)}`;
  }

  if (alpha <= 0.001 && r === 0 && g === 0 && b === 0) {
    return 'transparent';
  }

  const roundedAlpha = Math.round(alpha * 100) / 100;
  return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${roundedAlpha})`;
}

function formatFontFamily(raw: string): string {
  const families = raw
    .split(',')
    .map((part) => part.trim().replace(/^["']|["']$/g, ''))
    .filter(Boolean)
    .slice(0, 2);

  return families.join(', ');
}

const VAR_REF_RE = /var\(\s*(--[a-zA-Z0-9_-]+)/g;
const VAR_DECL_RE = /(--[a-zA-Z0-9_-]+)\s*:/g;

function extractVariableNamesFromCssText(
  cssText: string,
  target: Set<string>
): void {
  if (!cssText || !cssText.includes('--')) return;

  VAR_REF_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = VAR_REF_RE.exec(cssText)) !== null) {
    if (match[1]) target.add(match[1]);
  }

  VAR_DECL_RE.lastIndex = 0;
  while ((match = VAR_DECL_RE.exec(cssText)) !== null) {
    if (match[1]) target.add(match[1]);
  }
}

function isStyleRule(rule: CSSRule): rule is CSSStyleRule {
  return (
    typeof (rule as CSSStyleRule).selectorText === 'string' &&
    Boolean((rule as CSSStyleRule).style)
  );
}

function hasNestedRules(rule: CSSRule): rule is CSSGroupingRule {
  return 'cssRules' in rule;
}

function getMediaConditionText(rule: CSSRule): string | null {
  if ('media' in rule) {
    const mediaText = (rule as CSSMediaRule).media?.mediaText?.trim();
    if (mediaText && mediaText !== 'all') {
      return mediaText;
    }
  }
  return null;
}

interface IndexedVarRule {
  selectorText: string;
  varNames: readonly string[];
  mediaConditions: readonly string[];
}

const SHEET_INDEX_TTL_MS = 2000;
let indexedVarRules: IndexedVarRule[] = [];
let indexedSheetCount = -1;
let indexedAtMs = 0;

function indexVariablesFromRules(
  rules: CSSRuleList,
  mediaConditions: readonly string[],
  out: IndexedVarRule[]
): void {
  for (let i = 0; i < rules.length; i++) {
    const rule = rules[i];
    if (!rule) continue;

    if (isStyleRule(rule)) {
      const selector = rule.selectorText;
      if (!selector) continue;

      const cssText = rule.style.cssText;
      let mentionsVar = cssText.includes('--') || cssText.includes('var(');
      if (!mentionsVar && !cssText && rule.style.length > 0) {
        for (let j = 0; j < rule.style.length; j++) {
          const prop = rule.style[j];
          if (prop && prop.startsWith('--')) {
            mentionsVar = true;
            break;
          }
        }
      }
      if (!mentionsVar) continue;

      const ruleVars = new Set<string>();
      if (cssText) {
        extractVariableNamesFromCssText(cssText, ruleVars);
      }
      for (let j = 0; j < rule.style.length; j++) {
        const prop = rule.style[j];
        if (prop && prop.startsWith('--')) {
          ruleVars.add(prop);
        }
      }
      if (ruleVars.size > 0) {
        out.push({
          selectorText: selector,
          varNames: Array.from(ruleVars),
          mediaConditions,
        });
      }
    } else if (hasNestedRules(rule)) {
      try {
        const mediaText = getMediaConditionText(rule);
        const nextMedia = mediaText
          ? [...mediaConditions, mediaText]
          : mediaConditions;
        indexVariablesFromRules(rule.cssRules, nextMedia, out);
      } catch {
        // Ignore SecurityError or inaccessible nested rules
      }
    }
  }
}

function getIndexedVarRules(): readonly IndexedVarRule[] {
  const sheets = document.styleSheets;
  const now = Date.now();
  if (
    indexedSheetCount === sheets.length &&
    now - indexedAtMs < SHEET_INDEX_TTL_MS
  ) {
    return indexedVarRules;
  }

  const nextIndex: IndexedVarRule[] = [];
  for (let i = 0; i < sheets.length; i++) {
    const sheet = sheets[i];
    if (!sheet || sheet.disabled) continue;

    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      // Cross-origin stylesheets throw SecurityError on `.cssRules`
      continue;
    }

    const sheetMedia = sheet.media?.mediaText?.trim();
    const initialMedia =
      sheetMedia && sheetMedia !== 'all' ? [sheetMedia] : [];
    indexVariablesFromRules(rules, initialMedia, nextIndex);
  }

  indexedVarRules = nextIndex;
  indexedSheetCount = sheets.length;
  indexedAtMs = now;
  return indexedVarRules;
}

function matchesAllMedia(
  conditions: readonly string[],
  mediaCache: Map<string, boolean>
): boolean {
  if (conditions.length === 0) return true;
  if (typeof window.matchMedia !== 'function') return true;

  for (let i = 0; i < conditions.length; i++) {
    const cond = conditions[i];
    if (!cond) continue;
    let matched = mediaCache.get(cond);
    if (matched === undefined) {
      try {
        matched = window.matchMedia(cond).matches;
      } catch {
        matched = true;
      }
      mediaCache.set(cond, matched);
    }
    if (!matched) return false;
  }
  return true;
}

function collectReferencedCssVariables(
  element: HTMLElement,
  computed: CSSStyleDeclaration
): Record<string, string> {
  const discovered = new Set<string>();

  // 1. Inline styles on the element
  if (element.style.cssText) {
    extractVariableNamesFromCssText(element.style.cssText, discovered);
  }
  for (let i = 0; i < element.style.length; i++) {
    const prop = element.style[i];
    if (prop && prop.startsWith('--')) {
      discovered.add(prop);
    }
  }

  // 2. Matching pre-indexed CSS variable rules across accessible stylesheets
  const varRules = getIndexedVarRules();
  const mediaCache = new Map<string, boolean>();
  for (let i = 0; i < varRules.length; i++) {
    const entry = varRules[i];
    if (!entry) continue;
    if (!matchesAllMedia(entry.mediaConditions, mediaCache)) continue;

    let matched = false;
    try {
      matched = element.matches(entry.selectorText);
    } catch {
      matched = false;
    }

    if (matched) {
      for (let j = 0; j < entry.varNames.length; j++) {
        const varName = entry.varNames[j];
        if (varName) discovered.add(varName);
      }
    }
  }

  // Prioritize design-token naming conventions first, then alphabetical
  const semanticPriority = (name: string): number => {
    if (
      name.startsWith('--bg-') ||
      name.startsWith('--text-') ||
      name.startsWith('--border-') ||
      name.startsWith('--icon-')
    ) {
      return 0;
    }
    if (
      name.startsWith('--color-') ||
      name.startsWith('--radius-') ||
      name.startsWith('--font-') ||
      name.startsWith('--space-')
    ) {
      return 1;
    }
    return 2;
  };

  const ordered = Array.from(discovered).sort((a, b) => {
    const pa = semanticPriority(a);
    const pb = semanticPriority(b);
    if (pa !== pb) return pa - pb;
    return a.localeCompare(b);
  });

  const resolved: Record<string, string> = {};
  let count = 0;

  for (const varName of ordered) {
    if (count >= MAX_CSS_VARIABLES) break;
    const rawVal = computed.getPropertyValue(varName).trim();
    if (!rawVal) continue;
    resolved[varName] = formatColor(rawVal);
    count += 1;
  }

  return resolved;
}

/**
 * Inspects an element's computed typography, colors, box geometry, classes,
 * and referenced CSS custom properties (safely skipping cross-origin sheets).
 */
export function inspectElementStyles(element: HTMLElement): ElementStyleSnapshot {
  const computed = window.getComputedStyle(element);
  const rect = element.getBoundingClientRect();

  const classes: string[] = [];
  for (let i = 0; i < element.classList.length && classes.length < MAX_CLASSES; i++) {
    const cls = element.classList[i]?.trim();
    if (cls) classes.push(cls);
  }

  return {
    width: Math.round(rect.width),
    height: Math.round(rect.height),
    fontFamily: formatFontFamily(computed.fontFamily),
    fontSize: computed.fontSize,
    fontWeight: computed.fontWeight,
    lineHeight: computed.lineHeight,
    color: formatColor(computed.color),
    backgroundColor: formatColor(computed.backgroundColor),
    borderRadius: computed.borderRadius,
    padding: computed.padding,
    margin: computed.margin,
    gap: computed.gap || 'normal',
    classes,
    cssVariables: collectReferencedCssVariables(element, computed),
  };
}

export interface DistanceLine {
  orientation: 'horizontal' | 'vertical';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  distance: number;
  labelX: number;
  labelY: number;
  /** Optional dashed guide line connecting misaligned edges */
  guide?: { x1: number; y1: number; x2: number; y2: number };
}

export interface DistanceMeasurement {
  primaryRect: DOMRect;
  targetRect: DOMRect;
  mode: 'element-to-element' | 'element-to-parent';
  lines: DistanceLine[];
}

const MIN_DISTANCE_PX = 1;
const CONTAINMENT_EPSILON_PX = 0.5;

function pushDistanceLine(
  lines: DistanceLine[],
  orientation: 'horizontal' | 'vertical',
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  rawDistance: number,
  guide?: { x1: number; y1: number; x2: number; y2: number }
): void {
  if (!Number.isFinite(rawDistance) || rawDistance < MIN_DISTANCE_PX) return;
  const distance = Math.round(rawDistance);
  if (distance < MIN_DISTANCE_PX) return;

  const line: DistanceLine = {
    orientation,
    x1,
    y1,
    x2,
    y2,
    distance,
    labelX: (x1 + x2) / 2,
    labelY: (y1 + y2) / 2,
  };
  if (guide) {
    line.guide = guide;
  }
  lines.push(line);
}

function containsRect(outer: DOMRect, inner: DOMRect): boolean {
  return (
    inner.left >= outer.left - CONTAINMENT_EPSILON_PX &&
    inner.right <= outer.right + CONTAINMENT_EPSILON_PX &&
    inner.top >= outer.top - CONTAINMENT_EPSILON_PX &&
    inner.bottom <= outer.bottom + CONTAINMENT_EPSILON_PX
  );
}

function measureEdgeToEdgePadding(inner: DOMRect, outer: DOMRect): DistanceLine[] {
  const lines: DistanceLine[] = [];
  const midX = inner.left + inner.width / 2;
  const midY = inner.top + inner.height / 2;

  // Top edge
  pushDistanceLine(
    lines,
    'vertical',
    midX,
    Math.min(outer.top, inner.top),
    midX,
    Math.max(outer.top, inner.top),
    Math.abs(inner.top - outer.top)
  );
  // Right edge
  pushDistanceLine(
    lines,
    'horizontal',
    Math.min(inner.right, outer.right),
    midY,
    Math.max(inner.right, outer.right),
    midY,
    Math.abs(outer.right - inner.right)
  );
  // Bottom edge
  pushDistanceLine(
    lines,
    'vertical',
    midX,
    Math.min(inner.bottom, outer.bottom),
    midX,
    Math.max(inner.bottom, outer.bottom),
    Math.abs(outer.bottom - inner.bottom)
  );
  // Left edge
  pushDistanceLine(
    lines,
    'horizontal',
    Math.min(outer.left, inner.left),
    midY,
    Math.max(outer.left, inner.left),
    midY,
    Math.abs(inner.left - outer.left)
  );

  return lines;
}

function findContainingParent(element: HTMLElement): HTMLElement | null {
  let parent = element.parentElement;
  while (parent) {
    const rect = parent.getBoundingClientRect();
    if (rect.width > 0 || rect.height > 0) {
      return parent;
    }
    parent = parent.parentElement;
  }
  return null;
}

/**
 * Figma-style Alt-hover distance measurement engine.
 *
 * - When `compareEl` is provided (and differs from `primaryEl`), measures
 *   either 4 inner edge-to-edge padding lines (if one box contains the other)
 *   or horizontal/vertical gaps plus overlapping-axis alignment offsets with
 *   dashed guide lines when edges don't overlap.
 * - When `compareEl` is omitted/null (or equal to `primaryEl`), measures top,
 *   right, bottom, and left distances from `primaryEl` to its containing parent.
 */
export function measureElementDistances(
  primaryEl: HTMLElement,
  compareEl?: HTMLElement | null
): DistanceMeasurement | null {
  const primaryRect = primaryEl.getBoundingClientRect();
  if (primaryRect.width <= 0 && primaryRect.height <= 0) {
    return null;
  }

  // Case 2: Measure to containing parent when no distinct compare element is provided
  if (!compareEl || compareEl === primaryEl) {
    const parentEl = findContainingParent(primaryEl);
    if (!parentEl) return null;
    const parentRect = parentEl.getBoundingClientRect();
    const lines = measureEdgeToEdgePadding(primaryRect, parentRect);
    return {
      primaryRect,
      targetRect: parentRect,
      mode: 'element-to-parent',
      lines,
    };
  }

  // Case 1: Element-to-element measurement
  const targetRect = compareEl.getBoundingClientRect();
  if (targetRect.width <= 0 && targetRect.height <= 0) {
    return null;
  }

  // Strict containment in either direction -> 4 inner edge-to-edge padding lines
  if (containsRect(targetRect, primaryRect)) {
    return {
      primaryRect,
      targetRect,
      mode: 'element-to-element',
      lines: measureEdgeToEdgePadding(primaryRect, targetRect),
    };
  }
  if (containsRect(primaryRect, targetRect)) {
    return {
      primaryRect,
      targetRect,
      mode: 'element-to-element',
      lines: measureEdgeToEdgePadding(targetRect, primaryRect),
    };
  }

  const lines: DistanceLine[] = [];
  const primaryMidX = primaryRect.left + primaryRect.width / 2;
  const primaryMidY = primaryRect.top + primaryRect.height / 2;

  const separatedHorizontally =
    primaryRect.right <= targetRect.left || targetRect.right <= primaryRect.left;
  const separatedVertically =
    primaryRect.bottom <= targetRect.top || targetRect.bottom <= primaryRect.top;

  // Horizontal axis: gap when separated, or left-to-left offset when overlapping
  if (separatedHorizontally) {
    const primaryIsLeft = primaryRect.right <= targetRect.left;
    const x1 = primaryIsLeft ? primaryRect.right : targetRect.right;
    const x2 = primaryIsLeft ? targetRect.left : primaryRect.left;
    const gap = x2 - x1;

    const overlapTop = Math.max(primaryRect.top, targetRect.top);
    const overlapBottom = Math.min(primaryRect.bottom, targetRect.bottom);
    let y: number;
    let guide: DistanceLine['guide'];

    if (overlapBottom > overlapTop) {
      y = (overlapTop + overlapBottom) / 2;
    } else {
      y = primaryMidY;
      const targetEdgeX = primaryIsLeft ? targetRect.left : targetRect.right;
      const targetCornerY =
        targetRect.top > y ? targetRect.top : targetRect.bottom;
      if (Math.abs(targetCornerY - y) >= MIN_DISTANCE_PX) {
        guide = {
          x1: targetEdgeX,
          y1: y,
          x2: targetEdgeX,
          y2: targetCornerY,
        };
      }
    }

    pushDistanceLine(lines, 'horizontal', x1, y, x2, y, gap, guide);
  } else {
    const leftDiff = Math.abs(primaryRect.left - targetRect.left);
    if (leftDiff >= MIN_DISTANCE_PX) {
      const x1 = Math.min(primaryRect.left, targetRect.left);
      const x2 = Math.max(primaryRect.left, targetRect.left);
      const y = primaryMidY;
      let guide: DistanceLine['guide'];
      if (y < targetRect.top) {
        guide = {
          x1: targetRect.left,
          y1: y,
          x2: targetRect.left,
          y2: targetRect.top,
        };
      } else if (y > targetRect.bottom) {
        guide = {
          x1: targetRect.left,
          y1: y,
          x2: targetRect.left,
          y2: targetRect.bottom,
        };
      }
      pushDistanceLine(lines, 'horizontal', x1, y, x2, y, leftDiff, guide);
    }
  }

  // Vertical axis: gap when separated, or top-to-top offset when overlapping
  if (separatedVertically) {
    const primaryIsAbove = primaryRect.bottom <= targetRect.top;
    const y1 = primaryIsAbove ? primaryRect.bottom : targetRect.bottom;
    const y2 = primaryIsAbove ? targetRect.top : primaryRect.top;
    const gap = y2 - y1;

    const overlapLeft = Math.max(primaryRect.left, targetRect.left);
    const overlapRight = Math.min(primaryRect.right, targetRect.right);
    let x: number;
    let guide: DistanceLine['guide'];

    if (overlapRight > overlapLeft) {
      x = (overlapLeft + overlapRight) / 2;
    } else {
      x = primaryMidX;
      const targetEdgeY = primaryIsAbove ? targetRect.top : targetRect.bottom;
      const targetCornerX =
        targetRect.left > x ? targetRect.left : targetRect.right;
      if (Math.abs(targetCornerX - x) >= MIN_DISTANCE_PX) {
        guide = {
          x1: x,
          y1: targetEdgeY,
          x2: targetCornerX,
          y2: targetEdgeY,
        };
      }
    }

    pushDistanceLine(lines, 'vertical', x, y1, x, y2, gap, guide);
  } else {
    const topDiff = Math.abs(primaryRect.top - targetRect.top);
    if (topDiff >= MIN_DISTANCE_PX) {
      const y1 = Math.min(primaryRect.top, targetRect.top);
      const y2 = Math.max(primaryRect.top, targetRect.top);
      const x = primaryMidX;
      let guide: DistanceLine['guide'];
      if (x < targetRect.left) {
        guide = {
          x1: x,
          y1: targetRect.top,
          x2: targetRect.left,
          y2: targetRect.top,
        };
      } else if (x > targetRect.right) {
        guide = {
          x1: x,
          y1: targetRect.top,
          x2: targetRect.right,
          y2: targetRect.top,
        };
      }
      pushDistanceLine(lines, 'vertical', x, y1, x, y2, topDiff, guide);
    }
  }

  return {
    primaryRect,
    targetRect,
    mode: 'element-to-element',
    lines,
  };
}
