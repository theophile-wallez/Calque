import type {
  ImpactAttributeType,
  ImpactSignal,
  ImpactedRoute,
  PrChangedFile,
  PrImpactSummary,
  PrRef,
} from './types';

const MAX_SIGNALS = 250;
const MAX_SNIPPET_LINES = 8;
const MAX_SNIPPET_CHARS = 420;
const MIN_COPY_LENGTH = 3;
const MAX_COPY_LENGTH = 80;

const APP_ROUTER_CONVENTION_FILES = new Set([
  'page',
  'layout',
  'loading',
  'error',
  'not-found',
  'template',
  'default',
  'global-error',
]);

const APP_ROUTER_NON_UI_FILES = new Set([
  'route',
  'middleware',
  'robots',
  'sitemap',
  'manifest',
  'icon',
  'apple-icon',
  'opengraph-image',
  'twitter-image',
]);

const ROUTE_STOP_FOLDERS = new Set([
  '_components',
  '_shared',
  '_hooks',
  '_utils',
  '_lib',
  '_types',
  '_styles',
  'components',
  'hooks',
  'utils',
]);

const NON_ROUTE_SEGMENTS = new Set([
  '__tests__',
  '__mocks__',
  '__fixtures__',
  '__snapshots__',
  'e2e',
  'playwright',
]);

const ROUTE_FILE_EXTENSIONS = new Set(['.tsx', '.jsx', '.ts', '.js', '.mdx', '.css', '.scss']);
const PAGES_AND_ROUTES_EXTENSIONS = new Set(['.tsx', '.jsx', '.ts', '.js', '.mdx']);

const UI_CODE_EXTENSIONS = new Set(['.tsx', '.jsx', '.ts', '.js']);
const UI_MARKUP_EXTENSIONS = new Set(['.tsx', '.jsx', '.html']);
const UI_STYLE_EXTENSIONS = new Set(['.css', '.scss']);

const LOCKFILE_NAMES = new Set([
  'pnpm-lock.yaml',
  'package-lock.json',
  'yarn.lock',
  'bun.lockb',
  'bun.lock',
  'poetry.lock',
  'uv.lock',
  'cargo.lock',
  'gemfile.lock',
  'go.sum',
]);

const GENERIC_COMPONENT_NAMES = new Set([
  'Index',
  'Page',
  'Layout',
  'Error',
  'Loading',
  'NotFound',
  'Template',
  'Route',
  'App',
  'Main',
  'Types',
  'Utils',
  'Hooks',
  'Constants',
  'Styles',
]);

const GENERIC_DOM_IDS = new Set([
  'root',
  'app',
  'main',
  'form',
  'input',
  'button',
  'modal',
  'dialog',
  'menu',
  'list',
  'item',
  'header',
  'footer',
  'content',
  'container',
  'wrapper',
  'title',
  'label',
  'text',
  'name',
  'email',
  'password',
  'search',
  'select',
  'submit',
  'cancel',
  'close',
  'open',
  'table',
  'card',
  'panel',
  'sidebar',
  'topbar',
  'nav',
  'page',
  'body',
  'icon',
  'badge',
  'tooltip',
  'popover',
  'dropdown',
  'drawer',
  'tabs',
  'tab',
  'alert',
  'toast',
  'banner',
  'status',
  'value',
  'type',
]);

const GENERIC_CSS_CLASSES = new Set([
  'flex',
  'grid',
  'block',
  'inline',
  'hidden',
  'visible',
  'open',
  'show',
  'active',
  'hover',
  'focus',
  'disabled',
  'selected',
  'checked',
  'loading',
  'error',
  'success',
  'warning',
  'info',
  'primary',
  'secondary',
  'light',
  'dark',
  'root',
  'main',
  'page',
  'body',
  'text',
  'title',
  'label',
  'icon',
  'item',
  'list',
  'card',
  'menu',
  'modal',
  'table',
  'badge',
  'button',
  'input',
  'header',
  'footer',
  'content',
  'container',
  'wrapper',
  'section',
  'divider',
  'overlay',
  'backdrop',
]);

const NOISE_COPY_WORDS = new Set([
  'true',
  'false',
  'null',
  'undefined',
  'nan',
  'div',
  'span',
  'button',
  'input',
  'form',
  'label',
  'select',
  'option',
  'textarea',
  'table',
  'thead',
  'tbody',
  'section',
  'article',
  'header',
  'footer',
  'nav',
  'main',
  'aside',
  'img',
  'svg',
  'path',
  'class',
  'classname',
  'style',
  'type',
  'name',
  'value',
  'href',
  'src',
  'alt',
  'key',
  'ref',
  'return',
  'const',
  'let',
  'var',
  'function',
  'export',
  'import',
  'default',
  'async',
  'await',
  'void',
  'string',
  'number',
  'boolean',
  'object',
  'array',
  'never',
  'unknown',
  'any',
  'none',
  'auto',
  'inherit',
  'initial',
  'unset',
  'flex',
  'grid',
  'block',
  'inline',
  'relative',
  'absolute',
  'fixed',
  'sticky',
  'hidden',
  'visible',
  'pointer',
  'solid',
  'dashed',
  'center',
  'left',
  'right',
  'start',
  'end',
  'normal',
  'bold',
  'medium',
  'small',
  'large',
  'submit',
  'reset',
  'text',
  'email',
  'password',
  'checkbox',
  'radio',
  'menu',
  'menuitem',
  'dialog',
  'alert',
  'status',
  'switch',
  'banner',
  'light',
  'dark',
  'children',
  'props',
  'state',
  'data',
  'index',
  'item',
  'items',
]);

const HUNK_HEADER_RE = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/;
const EXPORT_COMPONENT_RE =
  /\bexport\s+(?:default\s+)?(?:async\s+)?(?:function|const|class)\s+([A-Z][A-Za-z0-9_]*)\b/g;
const TESTID_RE =
  /\b(?:data-testid|data-test|data-cy)\s*=\s*(?:["']([^"'{}<>]+)["']|\{\s*["'`]([^"'`{}<>]+)["'`]\s*\})/g;
const ARIA_LABEL_RE =
  /\baria-label\s*=\s*(?:["']([^"'{}<>]+)["']|\{\s*["']([^"'{}<>]+)["']\s*\})/g;
const PLACEHOLDER_RE =
  /\bplaceholder\s*=\s*(?:["']([^"'{}<>]+)["']|\{\s*["']([^"'{}<>]+)["']\s*\})/g;
const HREF_RE =
  /\bhref\s*=\s*(?:["'](\/[^"'{}<>\s#]+)["']|\{\s*["'](\/[^"'{}<>\s#]+)["']\s*\})/g;
const ID_RE =
  /\bid\s*=\s*(?:["']([A-Za-z][A-Za-z0-9_-]{2,})["']|\{\s*["']([A-Za-z][A-Za-z0-9_-]{2,})["']\s*\})/g;
const CSS_CLASS_RE =
  /(?:^|[\s,>+~(])\.([a-zA-Z_-][a-zA-Z0-9_-]{3,})(?=[\s,{:.#>+~)\[]|$)/g;
const JSX_TEXT_RE = />([^<>{}]+)</g;
const UI_STRING_PROP_RE =
  /\b(?:label|title|heading|description|buttonText|emptyTitle|subtitle|ctaLabel|confirmText|cancelText|helperText|emptyDescription)\s*=\s*(?:["']([^"'{}]+)["']|\{\s*["']([^"'{}]+)["']\s*\})/g;
const JSON_STRING_VALUE_RE = /^\s*"[^"]+"\s*:\s*"((?:[^"\\]|\\.)+)"\s*,?\s*$/;

interface ParsedHunkLine {
  raw: string;
  kind: 'add' | 'del' | 'ctx';
  text: string;
  newLine?: number;
}

interface ParsedHunk {
  newStart: number;
  firstAddedLine?: number;
  snippet: string;
  lines: ParsedHunkLine[];
}

function normalizeFilePath(filename: string): string {
  return filename
    .trim()
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/|\/)+/, '');
}

function getFileExtension(normalizedPath: string): string {
  const base = normalizedPath.slice(normalizedPath.lastIndexOf('/') + 1);
  if (base.toLowerCase().endsWith('.d.ts')) {
    return '.d.ts';
  }
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx <= 0) return '';
  return base.slice(dotIdx).toLowerCase();
}

function getFileStem(normalizedPath: string): string {
  const base = normalizedPath.slice(normalizedPath.lastIndexOf('/') + 1);
  const dotIdx = base.indexOf('.');
  return dotIdx === -1 ? base : base.slice(0, dotIdx);
}

function isTestOrStoryOrLockfile(normalizedPath: string): boolean {
  const segments = normalizedPath.split('/');
  const base = (segments[segments.length - 1] ?? '').toLowerCase();
  if (!base) return true;
  if (LOCKFILE_NAMES.has(base)) return true;
  if (base.endsWith('.d.ts')) return true;
  if (/\.(?:test|spec|stories|story)\.[^.]+$/i.test(base)) return true;
  for (let i = 0; i < segments.length - 1; i += 1) {
    const seg = (segments[i] ?? '').toLowerCase();
    if (NON_ROUTE_SEGMENTS.has(seg)) {
      return true;
    }
  }
  return false;
}

function isI18nJsonFile(normalizedPath: string): boolean {
  if (getFileExtension(normalizedPath) !== '.json') return false;
  const lower = normalizedPath.toLowerCase();
  const base = lower.slice(lower.lastIndexOf('/') + 1);
  if (
    base === 'package.json' ||
    base === 'manifest.json' ||
    base === 'turbo.json' ||
    base === 'vercel.json' ||
    base.startsWith('tsconfig') ||
    base.startsWith('.eslintrc')
  ) {
    return false;
  }
  if (/(?:^|\/)(?:messages|locales?|i18n|translations?|lang)\//i.test(lower)) {
    return true;
  }
  return /(?:^|\/)[a-z]{2}(?:-[a-z]{2})?\.json$/i.test(lower);
}

function isUiRelevantFile(normalizedPath: string): boolean {
  if (isTestOrStoryOrLockfile(normalizedPath)) return false;
  const ext = getFileExtension(normalizedPath);
  if (
    UI_CODE_EXTENSIONS.has(ext) ||
    UI_STYLE_EXTENSIONS.has(ext) ||
    ext === '.html'
  ) {
    return true;
  }
  return isI18nJsonFile(normalizedPath);
}

function isDynamicSegment(segment: string): boolean {
  return /^\[.+\]$/.test(segment);
}

function isNextRouteGroup(segment: string): boolean {
  return /^\([^.]+\)$/.test(segment);
}

function isNextParallelSlot(segment: string): boolean {
  return segment.startsWith('@') && segment.length > 1;
}

function isStopFolder(segment: string): boolean {
  return segment.startsWith('_') || ROUTE_STOP_FOLDERS.has(segment.toLowerCase());
}

function extractFromAppRouter(
  afterApp: string[],
  ext: string
): { route: string; isDynamic: boolean } | null {
  if (!ROUTE_FILE_EXTENSIONS.has(ext) || afterApp.length === 0) {
    return null;
  }

  const fileSegment = afterApp[afterApp.length - 1] ?? '';
  const fileStem = fileSegment.replace(/\.[^.]+$/, '').toLowerCase();

  if (APP_ROUTER_NON_UI_FILES.has(fileStem)) {
    return null;
  }

  const firstSeg = afterApp[0]?.toLowerCase();
  if (firstSeg === 'api') {
    return null;
  }

  const dirSegments = afterApp.slice(0, -1);
  const routeSegments: string[] = [];
  let hitStopFolder = false;

  for (const seg of dirSegments) {
    if (!seg) continue;
    if (seg.toLowerCase() === 'api' && routeSegments.length === 0) {
      return null;
    }
    if (isStopFolder(seg)) {
      hitStopFolder = true;
      break;
    }
    if (isNextRouteGroup(seg) || isNextParallelSlot(seg)) {
      continue;
    }
    routeSegments.push(seg);
  }

  if (routeSegments.length === 0) {
    if (!hitStopFolder && APP_ROUTER_CONVENTION_FILES.has(fileStem)) {
      return { route: '/', isDynamic: false };
    }
    return null;
  }

  const isDynamic = routeSegments.some(isDynamicSegment);
  return {
    route: `/${routeSegments.join('/')}`,
    isDynamic,
  };
}

function extractFromPagesRouter(
  afterPages: string[],
  ext: string
): { route: string; isDynamic: boolean } | null {
  if (!PAGES_AND_ROUTES_EXTENSIONS.has(ext) || afterPages.length === 0) {
    return null;
  }

  if (afterPages[0]?.toLowerCase() === 'api') {
    return null;
  }

  const fileSegment = afterPages[afterPages.length - 1] ?? '';
  const fileStem = fileSegment.replace(/\.[^.]+$/, '');
  if (fileStem.startsWith('_') || fileStem === '404' || fileStem === '500') {
    return null;
  }

  const dirSegments = afterPages.slice(0, -1);
  const routeSegments: string[] = [];
  let hitStopFolder = false;

  for (const seg of dirSegments) {
    if (!seg) continue;
    if (isStopFolder(seg)) {
      hitStopFolder = true;
      break;
    }
    routeSegments.push(seg);
  }

  if (hitStopFolder) {
    if (routeSegments.length === 0) {
      return null;
    }
  } else if (fileStem.toLowerCase() !== 'index') {
    routeSegments.push(fileStem);
  }

  const isDynamic = routeSegments.some(isDynamicSegment);
  return {
    route: routeSegments.length === 0 ? '/' : `/${routeSegments.join('/')}`,
    isDynamic,
  };
}

function normalizeRemixOrRouterSegment(rawSeg: string): string | null {
  if (!rawSeg || rawSeg === 'index' || rawSeg === '_index') {
    return null;
  }
  if (rawSeg.startsWith('_')) {
    return null;
  }
  if (rawSeg === '$') {
    return '[...splat]';
  }
  if (rawSeg.startsWith('$') && rawSeg.length > 1) {
    return `[${rawSeg.slice(1)}]`;
  }
  if (rawSeg.startsWith(':') && rawSeg.length > 1) {
    return `[${rawSeg.slice(1)}]`;
  }
  return rawSeg;
}

function extractFromRoutesDir(
  afterRoutes: string[],
  ext: string
): { route: string; isDynamic: boolean } | null {
  if (!PAGES_AND_ROUTES_EXTENSIONS.has(ext) || afterRoutes.length === 0) {
    return null;
  }

  if (afterRoutes[0]?.toLowerCase() === 'api') {
    return null;
  }

  const fileSegment = afterRoutes[afterRoutes.length - 1] ?? '';
  const fileStem = fileSegment.replace(/\.[^.]+$/, '');
  const dirSegments = afterRoutes.slice(0, -1);
  const routeSegments: string[] = [];
  let hitStopFolder = false;

  for (const seg of dirSegments) {
    if (!seg) continue;
    if (isStopFolder(seg)) {
      hitStopFolder = true;
      break;
    }
    const normalized = normalizeRemixOrRouterSegment(seg);
    if (normalized) {
      routeSegments.push(normalized);
    }
  }

  if (hitStopFolder) {
    if (routeSegments.length === 0) {
      return null;
    }
  } else {
    // Support Remix flat-route dot notation (e.g. `groups.$id.tsx` -> `/groups/[id]`).
    const parts = fileStem.split('.');
    let sawIndex = false;
    for (const part of parts) {
      if (part === 'index' || part === '_index') {
        sawIndex = true;
        continue;
      }
      const normalized = normalizeRemixOrRouterSegment(part);
      if (normalized) {
        routeSegments.push(normalized);
      }
    }
    if (routeSegments.length === 0 && !sawIndex) {
      return null;
    }
  }

  const isDynamic = routeSegments.some(isDynamicSegment);
  return {
    route: routeSegments.length === 0 ? '/' : `/${routeSegments.join('/')}`,
    isDynamic,
  };
}

/**
 * Extracts a normalized application route from a PR file path when it maps to
 * Next.js App Router, Next.js Pages Router, or Vite / Remix / React Router routes.
 */
export function extractRouteFromFilePath(
  filename: string
): { route: string; isDynamic: boolean } | null {
  const normalized = normalizeFilePath(filename);
  if (!normalized || isTestOrStoryOrLockfile(normalized)) {
    return null;
  }

  const ext = getFileExtension(normalized);
  if (!ROUTE_FILE_EXTENSIONS.has(ext)) {
    return null;
  }

  const segments = normalized.split('/').filter(Boolean);
  if (segments.length < 2) {
    return null;
  }

  const fileSegment = segments[segments.length - 1] ?? '';
  const fileStem = fileSegment.replace(/\.[^.]+$/, '').toLowerCase();

  // Check `routes/` before `app/` so Remix/React Router `app/routes/members.tsx`
  // isn't misclassified as Next.js App Router `/routes`.
  const routesIdx = segments.indexOf('routes');
  if (routesIdx !== -1 && !APP_ROUTER_CONVENTION_FILES.has(fileStem)) {
    return extractFromRoutesDir(segments.slice(routesIdx + 1), ext);
  }

  const appIdx = segments.indexOf('app');
  if (appIdx !== -1) {
    return extractFromAppRouter(segments.slice(appIdx + 1), ext);
  }

  const pagesIdx = segments.indexOf('pages');
  if (pagesIdx !== -1) {
    return extractFromPagesRouter(segments.slice(pagesIdx + 1), ext);
  }

  return null;
}

function splitNormalizedRoute(rawRoute: string): string[] {
  let path = rawRoute.trim();
  if (!path) return [];

  if (/^https?:\/\//i.test(path)) {
    try {
      path = new URL(path).pathname;
    } catch {
      // Fall through to raw path cleanup.
    }
  }

  const hashIdx = path.indexOf('#');
  if (hashIdx !== -1) {
    path = path.slice(0, hashIdx);
  }
  const queryIdx = path.indexOf('?');
  if (queryIdx !== -1) {
    path = path.slice(0, queryIdx);
  }

  return path
    .replace(/\/+/g, '/')
    .replace(/^\/|\/$/g, '')
    .split('/')
    .filter(Boolean);
}

/**
 * Checks whether the current browser route matches a PR-impacted route,
 * supporting static exact matching and Next.js dynamic segments (`[id]`, `[...slug]`, `[[...slug]]`).
 */
export function matchesImpactedRoute(currentRoute: string, impactedRoute: string): boolean {
  const currentSegments = splitNormalizedRoute(currentRoute);
  const impactedSegments = splitNormalizedRoute(impactedRoute);

  for (let i = 0; i < impactedSegments.length; i += 1) {
    const pattern = impactedSegments[i];
    if (pattern === undefined) break;

    if (/^\[\[\.\.\.[^\]]+\]\]$/.test(pattern)) {
      // Optional catch-all matches 0 or more remaining segments.
      return true;
    }

    if (/^\[\.\.\.[^\]]+\]$/.test(pattern)) {
      // Catch-all matches 1 or more remaining segments.
      return i < currentSegments.length;
    }

    const actual = currentSegments[i];
    if (actual === undefined) {
      return false;
    }

    if (isDynamicSegment(pattern)) {
      continue;
    }

    if (actual !== pattern) {
      return false;
    }
  }

  return currentSegments.length === impactedSegments.length;
}

function buildCompactHunkSnippet(lines: ParsedHunkLine[]): string {
  if (lines.length === 0) return '';

  let focusStart = lines.findIndex((line) => line.kind === 'add');
  if (focusStart === -1) {
    focusStart = lines.findIndex((line) => line.kind === 'del');
  }
  if (focusStart === -1) {
    focusStart = 0;
  }

  const startIdx = Math.max(0, focusStart - 1);
  const selected: string[] = [];

  for (let i = startIdx; i < lines.length && selected.length < MAX_SNIPPET_LINES; i += 1) {
    const entry = lines[i];
    if (!entry) continue;
    selected.push(entry.raw);
  }

  const joined = selected.join('\n');
  if (joined.length <= MAX_SNIPPET_CHARS) {
    return joined;
  }
  return `${joined.slice(0, MAX_SNIPPET_CHARS - 1)}…`;
}

function parsePatchHunks(patch: string | undefined): ParsedHunk[] {
  if (!patch || patch.trim().length === 0) {
    return [];
  }

  const rawLines = patch.split(/\r?\n/);
  const hunks: ParsedHunk[] = [];
  let currentNewStart = 1;
  let currentNewLine = 1;
  let currentLines: ParsedHunkLine[] = [];
  let currentFirstAdded: number | undefined;
  let inHunk = false;

  const flush = () => {
    if (!inHunk) return;
    hunks.push({
      newStart: currentNewStart,
      ...(currentFirstAdded !== undefined ? { firstAddedLine: currentFirstAdded } : {}),
      snippet: buildCompactHunkSnippet(currentLines),
      lines: currentLines,
    });
    currentLines = [];
    currentFirstAdded = undefined;
  };

  for (const raw of rawLines) {
    const headerMatch = HUNK_HEADER_RE.exec(raw);
    if (headerMatch) {
      flush();
      inHunk = true;
      currentNewStart = Number.parseInt(headerMatch[1] ?? '1', 10) || 1;
      currentNewLine = currentNewStart;
      continue;
    }

    if (!inHunk) continue;
    if (raw.startsWith('\\ No newline at end of file')) continue;

    if (raw.startsWith('+') && !raw.startsWith('+++')) {
      if (currentFirstAdded === undefined) {
        currentFirstAdded = currentNewLine;
      }
      currentLines.push({
        raw,
        kind: 'add',
        text: raw.slice(1),
        newLine: currentNewLine,
      });
      currentNewLine += 1;
    } else if (raw.startsWith('-') && !raw.startsWith('---')) {
      currentLines.push({
        raw,
        kind: 'del',
        text: raw.slice(1),
      });
    } else {
      currentLines.push({
        raw,
        kind: 'ctx',
        text: raw.startsWith(' ') ? raw.slice(1) : raw,
        newLine: currentNewLine,
      });
      currentNewLine += 1;
    }
  }

  flush();
  return hunks;
}

function isValidComponentName(name: string): boolean {
  if (name.length < 3) return false;
  if (!/^[A-Z][A-Za-z0-9_]*$/.test(name)) return false;
  // Exclude ALL_CAPS constants like MAX_ITEMS or API_URL.
  if (!/[a-z]/.test(name)) return false;
  return !GENERIC_COMPONENT_NAMES.has(name);
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ');
}

function unescapeJsonString(input: string): string {
  return input
    .replace(/\\n/g, ' ')
    .replace(/\\t/g, ' ')
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\');
}

function normalizeAndFilterCopy(raw: string): string | null {
  const cleaned = decodeHtmlEntities(raw).replace(/\s+/g, ' ').trim();
  if (cleaned.length < MIN_COPY_LENGTH || cleaned.length > MAX_COPY_LENGTH) {
    return null;
  }

  // Reject expressions, URLs, JSX fragments, comments, and template syntax.
  if (
    /[{}]/.test(cleaned) ||
    cleaned.includes('=>') ||
    cleaned.includes('://') ||
    cleaned.includes('/*') ||
    cleaned.includes('*/') ||
    cleaned.includes('</') ||
    cleaned.includes('/>') ||
    cleaned.includes('${')
  ) {
    return null;
  }

  // Must contain at least two alphabetic letters.
  if (!/[A-Za-zÀ-ÖØ-öø-ÿ]{2}/.test(cleaned)) {
    return null;
  }

  // Reject pure numbers, dimensions, hex colors, and CSS functions/values.
  if (
    /^[\d.,%+\-/\s]+(?:px|rem|em|vh|vw|ms|s|deg)?$/i.test(cleaned) ||
    /^#[0-9a-f]{3,8}$/i.test(cleaned) ||
    /^(?:rgba?|hsla?|var|calc|cubic-bezier|linear-gradient|url)\s*\(/i.test(cleaned) ||
    /^\d+(?:\.\d+)?(?:px|rem|em)\s+(?:solid|dashed|dotted)\b/i.test(cleaned)
  ) {
    return null;
  }

  // Reject code-like single tokens (camelCase, snake_case, kebab-case CSS tokens, dot paths, slash paths).
  const isSingleToken = !/\s/.test(cleaned);
  if (isSingleToken) {
    const lower = cleaned.toLowerCase();
    if (NOISE_COPY_WORDS.has(lower)) {
      return null;
    }
    if (
      cleaned.includes('_') ||
      cleaned.includes('.') ||
      cleaned.includes('/') ||
      cleaned.startsWith('--') ||
      /^[a-z]+[A-Z]/.test(cleaned) ||
      /^[A-Z0-9_]+$/.test(cleaned) ||
      /^[a-z0-9]+(?:-[a-z0-9]+)+$/.test(cleaned)
    ) {
      return null;
    }
  } else if (NOISE_COPY_WORDS.has(cleaned.toLowerCase())) {
    return null;
  }

  return cleaned;
}

function isStandaloneJsxTextLine(lineText: string): boolean {
  const trimmed = lineText.trim();
  if (trimmed.length < MIN_COPY_LENGTH || trimmed.length > MAX_COPY_LENGTH) {
    return false;
  }
  // Reject code punctuation, comments, JSX tags, imports/exports, object properties.
  if (/[<>{}()[\]=;`\\]/.test(trimmed)) return false;
  if (/^(?:\/\/|\*|\/\*|import\b|export\b|return\b|const\b|let\b|var\b|case\b|default:)/i.test(trimmed)) {
    return false;
  }
  if (/[,:]$/.test(trimmed)) return false;
  // Require either multiple words or a capitalized single label.
  return /\s/.test(trimmed) || /^[A-Z][a-z]{2,}$/.test(trimmed);
}

function isUsefulCssClass(className: string): boolean {
  if (className.length < 4) return false;
  const lower = className.toLowerCase();
  if (GENERIC_CSS_CLASSES.has(lower)) return false;
  // Skip common atomic utility patterns like `mt-4`, `px-2`, `w-full`, `bg-red-500`.
  if (/^(?:m|p|mx|my|mt|mr|mb|ml|px|py|pt|pr|pb|pl|w|h|gap|top|left|right|bottom|z)-/.test(lower)) {
    return false;
  }
  return true;
}

function extractRegexMatches(
  text: string,
  regex: RegExp,
  onMatch: (value: string) => void
): void {
  regex.lastIndex = 0;
  let match = regex.exec(text);
  while (match !== null) {
    const value = (match[1] ?? match[2] ?? '').trim();
    if (value) {
      onMatch(value);
    }
    match = regex.exec(text);
  }
}

/**
 * Analyzes changed PR files and unified diff patches into DOM-matchable signals
 * (source paths, component names, stable attributes, visible copy/i18n) and impacted routes.
 */
export function analyzePrFiles(
  pr: PrRef,
  files: PrChangedFile[],
  truncated?: boolean
): PrImpactSummary {
  const sourceSignals: ImpactSignal[] = [];
  const componentSignals: ImpactSignal[] = [];
  const attributeSignals: ImpactSignal[] = [];
  const copySignals: ImpactSignal[] = [];
  const seenSignals = new Set<string>();

  const pushSignal = (bucket: ImpactSignal[], signal: ImpactSignal): void => {
    const key = `${signal.kind}|${signal.attrType ?? ''}|${signal.filename}|${signal.value}`;
    if (seenSignals.has(key)) return;
    seenSignals.add(key);
    bucket.push(signal);
  };

  const routeMap = new Map<string, { files: string[]; fileSet: Set<string>; isDynamic: boolean }>();

  for (const file of files) {
    const normalizedPath = normalizeFilePath(file.filename);
    if (!normalizedPath) continue;

    // Map route-bearing files into ImpactedRoute groups.
    const routeInfo = extractRouteFromFilePath(normalizedPath);
    if (routeInfo) {
      let entry = routeMap.get(routeInfo.route);
      if (!entry) {
        entry = { files: [], fileSet: new Set(), isDynamic: routeInfo.isDynamic };
        routeMap.set(routeInfo.route, entry);
      } else if (routeInfo.isDynamic) {
        entry.isDynamic = true;
      }
      if (!entry.fileSet.has(normalizedPath)) {
        entry.fileSet.add(normalizedPath);
        entry.files.push(normalizedPath);
      }
    }

    // Skip removed files and non-UI/test/story/lockfile files for DOM signals.
    if (file.status === 'removed' || !isUiRelevantFile(normalizedPath)) {
      continue;
    }

    const ext = getFileExtension(normalizedPath);
    const hunks = parsePatchHunks(file.patch);
    const firstHunk = hunks[0];
    const defaultLine = firstHunk?.firstAddedLine ?? firstHunk?.newStart;
    const defaultSnippet = firstHunk?.snippet;

    // 1. Source path signal for `_debugSource` / `data-calque-source` suffix matching.
    pushSignal(sourceSignals, {
      kind: 'source',
      value: normalizedPath,
      filename: normalizedPath,
      ...(defaultLine !== undefined ? { lineNumber: defaultLine } : {}),
      ...(defaultSnippet ? { hunkSnippet: defaultSnippet } : {}),
    });

    // 2. File stem PascalCase component signal.
    if (UI_CODE_EXTENSIONS.has(ext)) {
      const stem = getFileStem(normalizedPath);
      if (isValidComponentName(stem)) {
        pushSignal(componentSignals, {
          kind: 'component',
          value: stem,
          filename: normalizedPath,
          ...(defaultLine !== undefined ? { lineNumber: defaultLine } : {}),
          ...(defaultSnippet ? { hunkSnippet: defaultSnippet } : {}),
        });
      }
    }

    const isMarkup = UI_MARKUP_EXTENSIONS.has(ext);
    const isCode = UI_CODE_EXTENSIONS.has(ext);
    const isStyle = UI_STYLE_EXTENSIONS.has(ext);
    const isI18n = isI18nJsonFile(normalizedPath);

    for (const hunk of hunks) {
      const hunkSnippet = hunk.snippet;

      for (const line of hunk.lines) {
        if (line.kind !== 'add') continue;
        const text = line.text;
        const lineMeta = {
          filename: normalizedPath,
          ...(line.newLine !== undefined ? { lineNumber: line.newLine } : {}),
          ...(hunkSnippet ? { hunkSnippet } : {}),
        };

        // 2b. Component declarations from `+` lines.
        if (isCode) {
          extractRegexMatches(text, EXPORT_COMPONENT_RE, (compName) => {
            if (isValidComponentName(compName)) {
              pushSignal(componentSignals, {
                kind: 'component',
                value: compName,
                ...lineMeta,
              });
            }
          });
        }

        // 3. Attribute signals from `+` lines.
        if (isCode || isMarkup) {
          const emitAttr = (attrType: ImpactAttributeType, rawVal: string) => {
            const val = rawVal.trim();
            if (!val || val.includes('${')) return;
            pushSignal(attributeSignals, {
              kind: 'attribute',
              attrType,
              value: val,
              ...lineMeta,
            });
          };

          extractRegexMatches(text, TESTID_RE, (val) => emitAttr('testid', val));
          extractRegexMatches(text, ARIA_LABEL_RE, (val) => emitAttr('aria-label', val));
          extractRegexMatches(text, PLACEHOLDER_RE, (val) => emitAttr('placeholder', val));
          extractRegexMatches(text, HREF_RE, (val) => emitAttr('href', val));
          extractRegexMatches(text, ID_RE, (val) => {
            if (!GENERIC_DOM_IDS.has(val.toLowerCase())) {
              emitAttr('id', val);
            }
          });
        }

        if (isStyle) {
          const trimmedStyle = text.trim();
          if (
            !trimmedStyle.startsWith('@import') &&
            !trimmedStyle.startsWith('@use') &&
            !trimmedStyle.startsWith('//') &&
            !trimmedStyle.startsWith('/*')
          ) {
            extractRegexMatches(text, CSS_CLASS_RE, (className) => {
              if (isUsefulCssClass(className)) {
                pushSignal(attributeSignals, {
                  kind: 'attribute',
                  attrType: 'css-class',
                  value: className,
                  ...lineMeta,
                });
              }
            });
          }
        }

        // 4. Copy / JSX & i18n signals from `+` lines.
        if (isMarkup) {
          extractRegexMatches(text, JSX_TEXT_RE, (rawCopy) => {
            const copy = normalizeAndFilterCopy(rawCopy);
            if (copy) {
              pushSignal(copySignals, {
                kind: 'copy',
                value: copy,
                ...lineMeta,
              });
            }
          });

          extractRegexMatches(text, UI_STRING_PROP_RE, (rawCopy) => {
            const copy = normalizeAndFilterCopy(rawCopy);
            if (copy) {
              pushSignal(copySignals, {
                kind: 'copy',
                value: copy,
                ...lineMeta,
              });
            }
          });

          if (isStandaloneJsxTextLine(text)) {
            const copy = normalizeAndFilterCopy(text);
            if (copy) {
              pushSignal(copySignals, {
                kind: 'copy',
                value: copy,
                ...lineMeta,
              });
            }
          }
        } else if (isI18n) {
          const jsonMatch = JSON_STRING_VALUE_RE.exec(text);
          const rawVal = jsonMatch?.[1];
          if (rawVal) {
            const copy = normalizeAndFilterCopy(unescapeJsonString(rawVal));
            if (copy) {
              pushSignal(copySignals, {
                kind: 'copy',
                value: copy,
                ...lineMeta,
              });
            }
          }
        }
      }
    }
  }

  // Prioritize high-confidence structural signals before copy signals when capping at MAX_SIGNALS.
  const signals: ImpactSignal[] = [
    ...sourceSignals,
    ...componentSignals,
    ...attributeSignals,
    ...copySignals,
  ].slice(0, MAX_SIGNALS);

  const routes: ImpactedRoute[] = Array.from(routeMap.entries())
    .map(([route, info]) => ({
      route,
      files: info.files,
      isDynamic: info.isDynamic,
    }))
    .sort((a, b) => {
      if (Boolean(a.isDynamic) !== Boolean(b.isDynamic)) {
        return a.isDynamic ? 1 : -1;
      }
      return a.route.localeCompare(b.route);
    });

  return {
    pr,
    files,
    signals,
    routes,
    fetchedAt: new Date().toISOString(),
    ...(truncated ? { truncated: true } : {}),
  };
}

/**
 * Builds a realistic mock PR impact summary matching `/playground/index.html`
 * for Demo / Sandbox mode.
 */
export function buildDemoPrImpact(pr: PrRef): PrImpactSummary {
  const repoUrl = `https://github.com/${encodeURIComponent(pr.owner)}/${encodeURIComponent(pr.repo)}/blob/HEAD`;

  const demoFiles: PrChangedFile[] = [
    {
      filename: 'src/components/MembersTable.tsx',
      status: 'modified',
      additions: 14,
      deletions: 4,
      changes: 18,
      blobUrl: `${repoUrl}/src/components/MembersTable.tsx`,
      patch: [
        '@@ -44,8 +44,14 @@ export function MembersTable({ members }: MembersTableProps) {',
        '   return (',
        '-    <div className="surface-card">',
        '+    <div className="surface-card" data-testid="member-row-m1">',
        '       <table className="data-table">',
        '         <thead>',
        '           <tr>',
        '+            <th>Member</th>',
        '+            <th>Last Active</th>',
        '           </tr>',
        '         </thead>',
        '+        <span className="badge badge-amber">Pending SSO</span>',
        '       </table>',
        '     </div>',
        '   );',
      ].join('\n'),
    },
    {
      filename: 'src/components/RoleDropdown.tsx',
      status: 'modified',
      additions: 12,
      deletions: 5,
      changes: 17,
      blobUrl: `${repoUrl}/src/components/RoleDropdown.tsx`,
      patch: [
        '@@ -88,9 +88,15 @@ export function RoleDropdown({ member, onSelect }: RoleDropdownProps) {',
        '   return (',
        '     <div className="dropdown-wrap">',
        '       <button',
        '         type="button"',
        '-        className="dropdown-trigger"',
        '+        className="dropdown-trigger"',
        '+        data-testid="role-trigger-m1"',
        '+        aria-label="Change role for Camille Laurent"',
        '       >',
        '+        <span>Workspace Admin</span>',
        '       </button>',
        '+      <div className="dropdown-menu" data-testid="role-menu-m1">',
        '+        <span className="dropdown-item-desc">Manage members, keys, and SSO</span>',
        '+      </div>',
        '     </div>',
      ].join('\n'),
    },
    {
      filename: 'src/components/InviteModal.tsx',
      status: 'modified',
      additions: 18,
      deletions: 6,
      changes: 24,
      blobUrl: `${repoUrl}/src/components/InviteModal.tsx`,
      patch: [
        '@@ -28,7 +28,13 @@ export function InviteModal({ open, onClose }: InviteModalProps) {',
        '   return (',
        '-    <div className="backdrop">',
        '+    <div className="backdrop" data-testid="invite-member-modal">',
        '+      <h2 className="modal-title">Invite workspace member</h2>',
        '+      <input placeholder="e.g. Claire Moreau" data-testid="invite-name-input" />',
        '+      <button data-testid="invite-member-btn">+ Invite member</button>',
        '@@ -92,6 +98,9 @@ export function InviteModal({ open, onClose }: InviteModalProps) {',
        '-      <button type="submit" className="btn btn-primary">Invite</button>',
        '+      <button type="submit" className="btn btn-primary" data-testid="invite-submit-btn">',
        '+        Send Invitation',
        '+      </button>',
      ].join('\n'),
    },
    {
      filename: 'src/components/ApiKeysDrawer.tsx',
      status: 'added',
      additions: 42,
      deletions: 0,
      changes: 42,
      blobUrl: `${repoUrl}/src/components/ApiKeysDrawer.tsx`,
      patch: [
        '@@ -60,0 +61,12 @@ export function ApiKeysDrawer({ open, onClose }: ApiKeysDrawerProps) {',
        '+  return (',
        '+    <div className="drawer-backdrop" data-testid="create-apikey-drawer">',
        '+      <h2 className="modal-title">Create API Key</h2>',
        '+      <label htmlFor="apikey-expiry">Expiration policy</label>',
        '+      <button data-testid="create-apikey-btn">+ Create API Key</button>',
        '+      <button type="submit" data-testid="apikey-submit-btn">Generate Key</button>',
        '+    </div>',
        '+  );',
      ].join('\n'),
    },
    {
      filename: 'src/components/RolePermissionCard.tsx',
      status: 'modified',
      additions: 9,
      deletions: 3,
      changes: 12,
      blobUrl: `${repoUrl}/src/components/RolePermissionCard.tsx`,
      patch: [
        '@@ -38,6 +38,10 @@ export function RolePermissionCard({ role }: RolePermissionCardProps) {',
        '   return (',
        '+    <section className="role-card" data-testid="role-card-r-admin">',
        '+      <span className="perm-sub">Export enterprise audit logs</span>',
        '+    </section>',
        '   );',
      ].join('\n'),
    },
    {
      filename: 'messages/en.json',
      status: 'modified',
      additions: 6,
      deletions: 2,
      changes: 8,
      blobUrl: `${repoUrl}/messages/en.json`,
      patch: [
        '@@ -14,4 +14,8 @@',
        '   "members.title": "Workspace Members",',
        '-  "members.inviteCta": "Invite",',
        '+  "members.inviteCta": "Send Invitation",',
        '+  "members.ssoRequirement": "Require SSO / SAML sign-in",',
        '+  "apiKeys.expiryWarning": "Expiration warning:",',
        '+  "apiKeys.rotateCta": "Rotate key",',
      ].join('\n'),
    },
    {
      filename: 'api/users/roles.py',
      status: 'modified',
      additions: 19,
      deletions: 7,
      changes: 26,
      blobUrl: `${repoUrl}/api/users/roles.py`,
      patch: [
        '@@ -102,7 +102,15 @@ def assign_workspace_role(actor_id: str, member_id: str, role: str) -> None:',
        '     if not check_permission(actor_id, "members:manage", workspace_id):',
        '         raise PermissionDenied("Missing members:manage grant")',
        '+    write_spicedb_relationship(',
        '+        resource=f"workspace:{workspace_id}",',
        '+        relation=role.lower().replace(" ", "_"),',
        '+        subject=f"user:{member_id}",',
        '+    )',
        '+    emit_audit_event("workspace.role.updated", actor_id=actor_id, member_id=member_id)',
      ].join('\n'),
    },
  ];

  const analyzed = analyzePrFiles(pr, demoFiles, false);

  const demoRoutes: ImpactedRoute[] = [
    {
      route: '/members',
      files: [
        'src/components/MembersTable.tsx',
        'src/components/RoleDropdown.tsx',
        'src/components/InviteModal.tsx',
        'messages/en.json',
      ],
      isDynamic: false,
    },
    {
      route: '/api-keys',
      files: ['src/components/ApiKeysDrawer.tsx', 'messages/en.json'],
      isDynamic: false,
    },
    {
      route: '/roles',
      files: ['src/components/RolePermissionCard.tsx'],
      isDynamic: false,
    },
  ];

  return {
    ...analyzed,
    routes: demoRoutes,
  };
}
