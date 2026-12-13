import { compressJson, decompressJson } from './compression';
import type {
  ActionStep,
  ActionStepType,
  AnchorDrawing,
  AnchorRegion,
  DebugSourceInfo,
  DrawShapeKind,
  ElementAnchor,
  ElementStyleSnapshot,
  IdeScheme,
  LinearIssueLink,
  MotionBoxSample,
  MotionClip,
  MotionPointerSample,
  NormalizedPoint,
  PinCategory,
  PinContext,
  PinReply,
  PinStatus,
  PinThread,
  PrRef,
} from './types';

export const CALQUE_MARKER_START = '<!-- calque:v1';
export const CALQUE_MARKER_END = '-->';
export const CALQUE_REPLY_MARKER_PREFIX = '<!-- calque:reply-to:';
export const CALQUE_STATUS_MARKER_PREFIX = '<!-- calque:status-for:';
export const CALQUE_DRAWING_MARKER_PREFIX = '<!-- calque:drawing-for:';

export const PINPR_MARKER_START = CALQUE_MARKER_START;
export const PINPR_MARKER_END = CALQUE_MARKER_END;
export const PINPR_REPLY_MARKER_PREFIX = CALQUE_REPLY_MARKER_PREFIX;
export const PINPR_STATUS_MARKER_PREFIX = CALQUE_STATUS_MARKER_PREFIX;
export const PINPR_DRAWING_MARKER_PREFIX = CALQUE_DRAWING_MARKER_PREFIX;
export const MAX_GITHUB_COMMENT_LENGTH = 65_000;

const PARENT_MARKERS = [CALQUE_MARKER_START, '<!-- pinpr:v1'] as const;
const REPLY_MARKER_PREFIXES = [CALQUE_REPLY_MARKER_PREFIX, '<!-- pinpr:reply-to:'] as const;
const STATUS_MARKER_PREFIXES = [CALQUE_STATUS_MARKER_PREFIX, '<!-- pinpr:status-for:'] as const;
const DRAWING_MARKER_PREFIXES = [CALQUE_DRAWING_MARKER_PREFIX, '<!-- pinpr:drawing-for:'] as const;

function findLastMarker(
  markdown: string,
  markers: readonly string[]
): { index: number; length: number } | null {
  let bestIndex = -1;
  let bestLength = 0;
  for (const marker of markers) {
    const idx = markdown.lastIndexOf(marker);
    if (idx > bestIndex) {
      bestIndex = idx;
      bestLength = marker.length;
    }
  }
  return bestIndex === -1 ? null : { index: bestIndex, length: bestLength };
}

export interface PinStatusFallbackPatch {
  pinId: string;
  status?: PinStatus;
  actor: string;
  updatedAt: string;
  commitSha?: string;
  linearIssue?: LinearIssueLink;
}

export interface DrawingFallbackUpdate {
  pinId: string;
  drawing: AnchorDrawing;
  actor: string;
  updatedAt: string;
}

const CATEGORY_LABELS: Record<PinCategory, string> = {
  design: 'Design',
  motion: 'Motion',
  copy: 'Copy',
  bug: 'Bug',
  question: 'Question',
};

const DRAW_SHAPE_LABELS: Record<DrawShapeKind, string> = {
  rect: 'Rectangle',
  ellipse: 'Ellipse',
  arrow: 'Arrow',
  line: 'Line',
  freehand: 'Freehand',
};

const VALID_CATEGORIES = new Set<PinCategory>(['design', 'motion', 'copy', 'bug', 'question']);
const VALID_STATUSES = new Set<PinStatus>(['open', 'fixed', 'resolved']);
const VALID_ACTION_STEP_TYPES = new Set<ActionStepType>(['click', 'keydown', 'input', 'navigate']);
const VALID_DRAW_SHAPES = new Set<DrawShapeKind>(['rect', 'ellipse', 'arrow', 'line', 'freehand']);
const DRAW_HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const DEFAULT_DRAW_COLOR = '#FA520F';
const DEFAULT_DRAW_STROKE_WIDTH = 2.5;
const MAX_DRAW_POINTS = 80;
const MAX_LINEAR_PREFILL_URL_LENGTH = 1780;

/**
 * Validates that a URL is a well-formed `https:` URL and optionally matches an allowed host
 * (exact match or subdomain). Rejects `javascript:`, `file:`, `data:`, `http:`, etc.
 */
export function isSafeHttpsUrl(raw: unknown, allowedHosts?: readonly string[]): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') {
    return false;
  }
  if (allowedHosts && allowedHosts.length > 0) {
    const host = parsed.hostname.toLowerCase();
    const matchesHost = allowedHosts.some((domain) => {
      const normalized = domain.toLowerCase();
      return host === normalized || host.endsWith(`.${normalized}`);
    });
    if (!matchesHost) {
      return false;
    }
  }
  return true;
}

interface SerializedPinPayload
  extends Omit<PinThread, 'motionClip' | 'githubCommentId' | 'githubCommentUrl' | 'isPending'> {
  v: 1;
  motionClipGz?: string;
}

function sanitizeHtmlCommentBoundaries(text: string): string {
  return text.replace(/-->/g, '--›').replace(/<!--/g, '‹!--');
}

function escapeJsonForHtmlComment(json: string): string {
  // Valid JSON unicode escapes prevent `-->` or `<!--` from appearing literally inside the HTML comment.
  return json.replace(/-->/g, '--\\u003e').replace(/<!--/g, '\\u003c!--');
}

function escapeInlineCode(text: string): string {
  return sanitizeHtmlCommentBoundaries(text).replace(/`/g, "'").replace(/\r?\n/g, ' ');
}

function formatShortDate(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) {
    return iso;
  }
  const date = new Date(ts);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const month = months[date.getUTCMonth()] ?? 'Jan';
  const day = date.getUTCDate();
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  return `${month} ${day}, ${hh}:${mm} UTC`;
}

function formatStatusBadge(status: PinStatus, fixedCommitSha?: string): string {
  if (status === 'resolved') {
    return '✅ **Resolved**';
  }
  if (status === 'fixed') {
    const shortSha = fixedCommitSha?.trim().slice(0, 7);
    return shortSha
      ? `🟣 **Fixed · to verify** (\`${escapeInlineCode(shortSha)}\`)`
      : '🟣 **Fixed · to verify**';
  }
  return '🟠 **Open**';
}

function formatDebugSource(source: DebugSourceInfo): string {
  return source.lineNumber !== undefined
    ? `${source.fileName}:${source.lineNumber}`
    : source.fileName;
}

function getElementSummaryLabel(anchor: ElementAnchor): string | undefined {
  if (anchor.reactComponent) {
    return anchor.reactComponent;
  }
  if (anchor.testId) {
    return `[data-testid="${anchor.testId}"]`;
  }
  if (anchor.ariaLabel) {
    return anchor.ariaLabel;
  }
  if (anchor.textSnippet) {
    const trimmed = anchor.textSnippet.trim();
    return trimmed.length > 40 ? `${trimmed.slice(0, 37)}...` : trimmed;
  }
  return undefined;
}

function formatStepLine(step: ActionStep, index: number): string {
  const timeLabel = `+${Math.round(step.t)}ms`;
  const parts: string[] = [`${index + 1}. \`${timeLabel}\` ${sanitizeHtmlCommentBoundaries(step.label)}`];
  if (step.key) {
    parts.push(`(key \`${escapeInlineCode(step.key)}\`)`);
  }
  if (step.route) {
    parts.push(`→ \`${escapeInlineCode(step.route)}\``);
  }
  return parts.join(' ');
}

function formatMotionSummary(clip: MotionClip): string {
  const durationSec = (clip.durationMs / 1000).toFixed(2);
  const droppedLabel = clip.droppedFrames === 1 ? '1 dropped frame' : `${clip.droppedFrames} dropped frames`;
  const actionsSuffix =
    clip.actions && clip.actions.length > 0
      ? ` · ${clip.actions.length} ${clip.actions.length === 1 ? 'action' : 'actions'}`
      : '';
  return `> **Motion profile:** ${clip.avgFps} avg FPS · ${clip.minFps} min FPS · ${droppedLabel} · max frame ${clip.maxFrameMs}ms · ${durationSec}s${actionsSuffix}`;
}

interface VisibleMarkdownOptions {
  includeReplaySteps: boolean;
  maxReplies: number;
  maxBodyChars: number;
  includeFooter: boolean;
}

function buildVisibleMarkdown(pin: PinThread, opts: VisibleMarkdownOptions): string {
  const statusBadge = formatStatusBadge(pin.status, pin.fixedCommitSha);
  const categoryLabel = CATEGORY_LABELS[pin.category] ?? 'Design';
  const route = pin.anchor.route || pin.context.route || '/';
  const elementLabel = getElementSummaryLabel(pin.anchor);

  const headerParts = [
    statusBadge,
    `\`${categoryLabel}\``,
    `\`${escapeInlineCode(route)}\``,
  ];
  if (elementLabel) {
    headerParts.push(`\`${escapeInlineCode(elementLabel)}\``);
  }
  if (pin.anchor.region) {
    headerParts.push('`Area selection`');
  }
  if (pin.linearIssue && isSafeHttpsUrl(pin.linearIssue.url, ['linear.app'])) {
    const safeId = sanitizeHtmlCommentBoundaries(pin.linearIssue.identifier);
    const safeUrl = sanitizeHtmlCommentBoundaries(pin.linearIssue.url);
    headerParts.push(`[${safeId}](${safeUrl})`);
  }

  const sections: string[] = [];
  sections.push(headerParts.join(' · '));

  const rawBody = sanitizeHtmlCommentBoundaries(pin.body);
  const visibleBody =
    rawBody.length > opts.maxBodyChars
      ? `${rawBody.slice(0, Math.max(0, opts.maxBodyChars)).trimEnd()}…`
      : rawBody;
  if (visibleBody.length > 0 || opts.maxBodyChars > 0) {
    sections.push(visibleBody);
  }

  if (pin.anchor.drawing) {
    const shapeLabel = DRAW_SHAPE_LABELS[pin.anchor.drawing.shape] ?? 'Drawing';
    const safeColor = escapeInlineCode(pin.anchor.drawing.color);
    sections.push(`**Drawing:** ${shapeLabel} (\`${safeColor}\`)`);
  }

  if (opts.includeReplaySteps && pin.replaySteps && pin.replaySteps.length > 0) {
    const stepLines = pin.replaySteps.map((step, i) => formatStepLine(step, i)).join('\n');
    sections.push(
      `<details>\n<summary>🎬 Reproduction steps (${pin.replaySteps.length})</summary>\n\n${stepLines}\n</details>`
    );
  }

  if (pin.motionClip) {
    sections.push(formatMotionSummary(pin.motionClip));
  }

  if (pin.replies.length > 0 && opts.maxReplies >= 0) {
    if (opts.maxReplies === 0) {
      sections.push(
        `### Replies\n- _(${pin.replies.length} ${pin.replies.length === 1 ? 'reply' : 'replies'} stored in Calque data)_`
      );
    } else {
      const shownReplies =
        pin.replies.length > opts.maxReplies
          ? pin.replies.slice(pin.replies.length - opts.maxReplies)
          : pin.replies;
      const omitted = pin.replies.length - shownReplies.length;
      const replyLines: string[] = [];
      if (omitted > 0) {
        replyLines.push(
          `- _…${omitted} earlier ${omitted === 1 ? 'reply' : 'replies'} omitted from summary_`
        );
      }
      for (const reply of shownReplies) {
        const safeAuthor = sanitizeHtmlCommentBoundaries(reply.author);
        const safeDate = sanitizeHtmlCommentBoundaries(formatShortDate(reply.createdAt));
        const safeBody = sanitizeHtmlCommentBoundaries(reply.body).replace(/\r?\n/g, '\n  ');
        replyLines.push(`- **@${safeAuthor}** (${safeDate}): ${safeBody}`);
      }
      sections.push(`### Replies\n${replyLines.join('\n')}`);
    }
  }

  if (opts.includeFooter) {
    const { width, height } = pin.context.viewport;
    const tagPart = `<${escapeInlineCode(pin.anchor.tagName)}>`;
    const reactPart = pin.anchor.reactComponent
      ? ` [${escapeInlineCode(pin.anchor.reactComponent)}]`
      : '';
    const footerParts = [
      `Viewport: ${width}×${height}`,
      pin.context.colorScheme,
      `Element: \`${tagPart}${reactPart}\``,
    ];
    if (pin.anchor.debugSource) {
      footerParts.push(`Source: \`${escapeInlineCode(formatDebugSource(pin.anchor.debugSource))}\``);
    }
    if (pin.anchor.region) {
      footerParts.push('Area selection');
    }
    if (pin.linearIssue && isSafeHttpsUrl(pin.linearIssue.url, ['linear.app'])) {
      const safeId = sanitizeHtmlCommentBoundaries(pin.linearIssue.identifier);
      const safeUrl = sanitizeHtmlCommentBoundaries(pin.linearIssue.url);
      footerParts.push(`Linear: [${safeId}](${safeUrl})`);
    }
    sections.push(`---\n<sub>${sanitizeHtmlCommentBoundaries(footerParts.join(' · '))}</sub>`);
  }

  return sections.join('\n\n');
}

function buildHiddenBlock(payload: SerializedPinPayload): string {
  const encodedJson = escapeJsonForHtmlComment(JSON.stringify(payload));
  return `${PINPR_MARKER_START}\n${encodedJson}\n${PINPR_MARKER_END}`;
}

function tryComposeWithinLimit(pin: PinThread, hiddenBlock: string): string | null {
  const replyCount = pin.replies.length;
  const replySteps = Array.from(
    new Set([
      replyCount,
      Math.min(replyCount, 10),
      Math.min(replyCount, 5),
      Math.min(replyCount, 2),
      Math.min(replyCount, 1),
      0,
      -1,
    ])
  ).filter((n) => n <= replyCount);

  const candidates: VisibleMarkdownOptions[] = [
    { includeReplaySteps: true, maxReplies: replyCount, maxBodyChars: Infinity, includeFooter: true },
    { includeReplaySteps: false, maxReplies: replyCount, maxBodyChars: Infinity, includeFooter: true },
  ];

  for (const maxReplies of replySteps) {
    if (maxReplies === replyCount) continue;
    candidates.push({
      includeReplaySteps: false,
      maxReplies,
      maxBodyChars: Infinity,
      includeFooter: true,
    });
  }

  for (const maxBodyChars of [500, 160, 0]) {
    candidates.push({
      includeReplaySteps: false,
      maxReplies: -1,
      maxBodyChars,
      includeFooter: maxBodyChars > 0,
    });
  }

  for (const opts of candidates) {
    const markdown = `${buildVisibleMarkdown(pin, opts)}\n\n${hiddenBlock}`;
    if (markdown.length <= MAX_GITHUB_COMMENT_LENGTH) {
      return markdown;
    }
  }

  return null;
}

/**
 * Serializes a PinThread into a human-readable GitHub PR comment with a hidden machine-readable
 * `<!-- calque:v1 ... -->` payload at the bottom, staying safely under GitHub's 65,536-char limit.
 */
export async function serializePinComment(pin: PinThread): Promise<string> {
  const {
    motionClip,
    githubCommentId: _commentId,
    githubCommentUrl: _commentUrl,
    isPending: _isPending,
    ...rest
  } = pin;

  const payload: SerializedPinPayload = {
    v: 1,
    ...rest,
    context: { ...rest.context },
    replies: [...rest.replies],
  };

  if (motionClip) {
    payload.motionClipGz = await compressJson(motionClip);
  }

  const initialHidden = buildHiddenBlock(payload);
  const fullAttempt = tryComposeWithinLimit(pin, initialHidden);
  if (fullAttempt !== null) {
    return fullAttempt;
  }

  // Payload itself is large: gracefully strip optional heavy fields from the JSON payload
  // in order of least impact (`elementStyles` -> `replaySteps` -> `motionClipGz`).
  if (payload.context.elementStyles !== undefined) {
    delete payload.context.elementStyles;
    const withoutStyles = tryComposeWithinLimit(pin, buildHiddenBlock(payload));
    if (withoutStyles !== null) {
      return withoutStyles;
    }
  }

  if (payload.replaySteps !== undefined) {
    delete payload.replaySteps;
    const withoutSteps = tryComposeWithinLimit(pin, buildHiddenBlock(payload));
    if (withoutSteps !== null) {
      return withoutSteps;
    }
  }

  if (payload.motionClipGz !== undefined) {
    delete payload.motionClipGz;
    const withoutMotion = tryComposeWithinLimit(pin, buildHiddenBlock(payload));
    if (withoutMotion !== null) {
      return withoutMotion;
    }
  }

  // Trim oldest replies from payload only if replies alone push the JSON payload over the limit.
  while (payload.replies.length > 0) {
    payload.replies = payload.replies.slice(1);
    const trimmedReplies = tryComposeWithinLimit(pin, buildHiddenBlock(payload));
    if (trimmedReplies !== null) {
      return trimmedReplies;
    }
  }

  // Final backstop: truncate payload.body so the serialized comment never exceeds GitHub's cap.
  const minimalVisible = buildVisibleMarkdown(pin, {
    includeReplaySteps: false,
    maxReplies: -1,
    maxBodyChars: 0,
    includeFooter: false,
  });
  const overhead =
    minimalVisible.length +
    2 +
    buildHiddenBlock({ ...payload, body: '' }).length;
  const remaining = Math.max(0, MAX_GITHUB_COMMENT_LENGTH - overhead - 16);
  let low = 0;
  let high = Math.min(payload.body.length, remaining);
  let bestHidden = buildHiddenBlock({ ...payload, body: '' });
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidateBody = mid < payload.body.length ? `${payload.body.slice(0, mid)}…` : payload.body;
    const candidateHidden = buildHiddenBlock({ ...payload, body: candidateBody });
    if (minimalVisible.length + 2 + candidateHidden.length <= MAX_GITHUB_COMMENT_LENGTH) {
      bestHidden = candidateHidden;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  return `${minimalVisible}\n\n${bestHidden}`;
}

/**
 * Generates a readable GitHub PR review summary Markdown comment when a reviewer
 * includes a non-empty summary note while submitting a pending review batch.
 */
export function serializeReviewSummaryComment(params: {
  pr: PrRef;
  pins: PinThread[];
  summaryNote: string;
  actor: string;
}): string {
  const { pr, pins, summaryNote, actor } = params;
  const safeNote = sanitizeHtmlCommentBoundaries(summaryNote.trim());
  const safeActor = sanitizeHtmlCommentBoundaries(actor.trim() || 'calque');
  const prLabel = `${pr.owner}/${pr.repo}#${pr.prNumber}`;
  const countLabel = pins.length === 1 ? '1 comment' : `${pins.length} comments`;

  const lines: string[] = ['### Calque Design Review Summary'];

  if (safeNote) {
    lines.push('', safeNote);
  }

  if (pins.length > 0) {
    lines.push('', `**Submitted annotations (${pins.length}):**`);
    for (const pin of pins) {
      const categoryLabel = CATEGORY_LABELS[pin.category] ?? 'Design';
      const route = escapeInlineCode(pin.anchor.route || pin.context.route || '/');
      const compactBody = sanitizeHtmlCommentBoundaries(pin.body.replace(/\s+/g, ' ').trim());
      const truncatedBody =
        compactBody.length > 120
          ? `${compactBody.slice(0, 119).trimEnd()}…`
          : compactBody || (pin.anchor.drawing ? `${DRAW_SHAPE_LABELS[pin.anchor.drawing.shape] ?? 'Drawing'} annotation` : '(no note)');
      const linkSuffix =
        pin.githubCommentUrl && isSafeHttpsUrl(pin.githubCommentUrl, ['github.com'])
          ? ` ([comment](${pin.githubCommentUrl}))`
          : '';
      lines.push(`- \`${categoryLabel}\` · \`${route}\` — ${truncatedBody}${linkSuffix}`);
    }
  }

  lines.push(
    '',
    `---`,
    `<sub>Submitted by **@${safeActor}** · ${countLabel} · \`${escapeInlineCode(prLabel)}\`</sub>`
  );

  const output = lines.join('\n');
  if (output.length <= MAX_GITHUB_COMMENT_LENGTH) {
    return output;
  }
  return `${output.slice(0, MAX_GITHUB_COMMENT_LENGTH - 1).trimEnd()}…`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isValidPrRef(value: unknown): value is PrRef {
  if (!isRecord(value)) return false;
  return (
    typeof value['owner'] === 'string' &&
    value['owner'].length > 0 &&
    value['owner'] !== '.' &&
    value['owner'] !== '..' &&
    typeof value['repo'] === 'string' &&
    value['repo'].length > 0 &&
    value['repo'] !== '.' &&
    value['repo'] !== '..' &&
    typeof value['prNumber'] === 'number' &&
    Number.isInteger(value['prNumber']) &&
    value['prNumber'] > 0
  );
}

function sanitizeDebugSource(value: unknown): DebugSourceInfo | undefined {
  if (!isRecord(value)) return undefined;
  const rawFileName = value['fileName'];
  if (typeof rawFileName !== 'string') return undefined;
  const trimmed = rawFileName.trim();
  if (
    trimmed.length === 0 ||
    /[?#]/.test(trimmed) ||
    trimmed.includes('..') ||
    /[\u0000-\u001f\u007f]/.test(trimmed)
  ) {
    return undefined;
  }

  const lineNumber = value['lineNumber'];
  if (
    lineNumber !== undefined &&
    (typeof lineNumber !== 'number' || !Number.isInteger(lineNumber) || lineNumber <= 0)
  ) {
    return undefined;
  }

  const columnNumber = value['columnNumber'];
  if (
    columnNumber !== undefined &&
    (typeof columnNumber !== 'number' || !Number.isInteger(columnNumber) || columnNumber <= 0)
  ) {
    return undefined;
  }

  return {
    fileName: rawFileName,
    ...(lineNumber !== undefined ? { lineNumber } : {}),
    ...(columnNumber !== undefined ? { columnNumber } : {}),
  };
}

function sanitizeAnchorRegion(value: unknown): AnchorRegion | undefined {
  if (!isRecord(value)) return undefined;
  const { x, y, width, height } = value;
  if (
    !isFiniteNumber(x) ||
    !isFiniteNumber(y) ||
    !isFiniteNumber(width) ||
    !isFiniteNumber(height) ||
    width < 0 ||
    height < 0
  ) {
    return undefined;
  }
  return { x, y, width, height };
}

function sanitizeNormalizedPoint(value: unknown): NormalizedPoint | null {
  if (!isRecord(value)) return null;
  const { x, y } = value;
  if (!isFiniteNumber(x) || !isFiniteNumber(y)) {
    return null;
  }
  const rx = Math.round(Math.max(-20, Math.min(20, x)) * 10000) / 10000;
  const ry = Math.round(Math.max(-20, Math.min(20, y)) * 10000) / 10000;
  return {
    x: rx === 0 ? 0 : rx,
    y: ry === 0 ? 0 : ry,
  };
}

/**
 * Validates and normalizes an untrusted `AnchorDrawing` payload.
 * Returns `undefined` if `shape`, `start`, or `end` are missing/invalid.
 */
export function sanitizeDrawing(raw: unknown): AnchorDrawing | undefined {
  if (!isRecord(raw)) return undefined;

  const rawShape = raw['shape'];
  if (typeof rawShape !== 'string' || !VALID_DRAW_SHAPES.has(rawShape as DrawShapeKind)) {
    return undefined;
  }
  const shape = rawShape as DrawShapeKind;

  const start = sanitizeNormalizedPoint(raw['start']);
  const end = sanitizeNormalizedPoint(raw['end']);
  if (!start || !end) {
    return undefined;
  }

  const rawColor = raw['color'];
  const color =
    typeof rawColor === 'string' && DRAW_HEX_COLOR_RE.test(rawColor.trim())
      ? rawColor.trim().toUpperCase()
      : DEFAULT_DRAW_COLOR;

  const rawStrokeWidth = raw['strokeWidth'];
  const strokeWidth = isFiniteNumber(rawStrokeWidth)
    ? Math.round(Math.max(1, Math.min(8, rawStrokeWidth)) * 10) / 10
    : DEFAULT_DRAW_STROKE_WIDTH;

  const drawing: AnchorDrawing = {
    shape,
    color,
    strokeWidth,
    start,
    end,
  };

  if (Array.isArray(raw['points'])) {
    const validPoints: NormalizedPoint[] = [];
    for (const item of raw['points']) {
      if (validPoints.length >= MAX_DRAW_POINTS) break;
      const pt = sanitizeNormalizedPoint(item);
      if (pt) {
        validPoints.push(pt);
      }
    }
    if (shape === 'freehand') {
      drawing.points = validPoints.length >= 2 ? validPoints : [start, end];
    } else if (validPoints.length > 0) {
      drawing.points = validPoints;
    }
  } else if (shape === 'freehand') {
    drawing.points = [start, end];
  }

  return drawing;
}

function sanitizeAnchor(value: unknown): ElementAnchor | null {
  if (!isRecord(value)) return null;
  const offset = value['offsetRatio'];
  if (!isRecord(offset)) return null;
  if (
    typeof value['route'] !== 'string' ||
    typeof value['cssSelector'] !== 'string' ||
    typeof value['xpath'] !== 'string' ||
    typeof value['tagName'] !== 'string' ||
    !isFiniteNumber(offset['x']) ||
    !isFiniteNumber(offset['y'])
  ) {
    return null;
  }

  const anchor: ElementAnchor = {
    route: value['route'],
    cssSelector: value['cssSelector'],
    xpath: value['xpath'],
    tagName: value['tagName'],
    offsetRatio: { x: offset['x'], y: offset['y'] },
  };

  if (typeof value['testId'] === 'string') anchor.testId = value['testId'];
  if (typeof value['id'] === 'string') anchor.id = value['id'];
  if (typeof value['role'] === 'string') anchor.role = value['role'];
  if (typeof value['ariaLabel'] === 'string') anchor.ariaLabel = value['ariaLabel'];
  if (typeof value['textSnippet'] === 'string') anchor.textSnippet = value['textSnippet'];
  if (typeof value['reactComponent'] === 'string') anchor.reactComponent = value['reactComponent'];

  const debugSource = sanitizeDebugSource(value['debugSource']);
  if (debugSource) {
    anchor.debugSource = debugSource;
  }

  const region = sanitizeAnchorRegion(value['region']);
  if (region) {
    anchor.region = region;
  }

  const drawing = sanitizeDrawing(value['drawing']);
  if (drawing) {
    anchor.drawing = drawing;
  }

  const pageFallback = value['pageFallback'];
  if (isRecord(pageFallback) && isFiniteNumber(pageFallback['x']) && isFiniteNumber(pageFallback['y'])) {
    anchor.pageFallback = { x: pageFallback['x'], y: pageFallback['y'] };
  }

  return anchor;
}

function sanitizeElementStyles(value: unknown): ElementStyleSnapshot | undefined {
  if (!isRecord(value)) return undefined;
  if (
    !isFiniteNumber(value['width']) ||
    !isFiniteNumber(value['height']) ||
    typeof value['fontFamily'] !== 'string' ||
    typeof value['fontSize'] !== 'string' ||
    typeof value['fontWeight'] !== 'string' ||
    typeof value['lineHeight'] !== 'string' ||
    typeof value['color'] !== 'string' ||
    typeof value['backgroundColor'] !== 'string' ||
    typeof value['borderRadius'] !== 'string' ||
    typeof value['padding'] !== 'string' ||
    typeof value['margin'] !== 'string' ||
    typeof value['gap'] !== 'string' ||
    !Array.isArray(value['classes']) ||
    !isRecord(value['cssVariables'])
  ) {
    return undefined;
  }

  const classes = value['classes'].filter((c): c is string => typeof c === 'string');
  const cssVariables: Record<string, string> = {};
  for (const [k, v] of Object.entries(value['cssVariables'])) {
    if (typeof v === 'string') {
      cssVariables[k] = v;
    }
  }

  return {
    width: value['width'],
    height: value['height'],
    fontFamily: value['fontFamily'],
    fontSize: value['fontSize'],
    fontWeight: value['fontWeight'],
    lineHeight: value['lineHeight'],
    color: value['color'],
    backgroundColor: value['backgroundColor'],
    borderRadius: value['borderRadius'],
    padding: value['padding'],
    margin: value['margin'],
    gap: value['gap'],
    classes,
    cssVariables,
  };
}

function sanitizeContext(value: unknown): PinContext | null {
  if (!isRecord(value)) return null;
  const viewport = value['viewport'];
  if (!isRecord(viewport)) return null;
  if (
    typeof value['url'] !== 'string' ||
    typeof value['route'] !== 'string' ||
    !isFiniteNumber(viewport['width']) ||
    !isFiniteNumber(viewport['height']) ||
    !isFiniteNumber(viewport['dpr']) ||
    (value['colorScheme'] !== 'light' && value['colorScheme'] !== 'dark') ||
    typeof value['userAgent'] !== 'string'
  ) {
    return null;
  }

  const context: PinContext = {
    url: value['url'],
    route: value['route'],
    viewport: {
      width: viewport['width'],
      height: viewport['height'],
      dpr: viewport['dpr'],
    },
    colorScheme: value['colorScheme'],
    userAgent: value['userAgent'],
  };

  if (typeof value['commitSha'] === 'string') {
    context.commitSha = value['commitSha'];
  }

  const elementStyles = sanitizeElementStyles(value['elementStyles']);
  if (elementStyles) {
    context.elementStyles = elementStyles;
  }

  return context;
}

function sanitizeReply(value: unknown): PinReply | null {
  if (!isRecord(value)) return null;
  if (
    typeof value['id'] !== 'string' ||
    value['id'].length === 0 ||
    typeof value['author'] !== 'string' ||
    typeof value['body'] !== 'string' ||
    typeof value['createdAt'] !== 'string'
  ) {
    return null;
  }

  const reply: PinReply = {
    id: value['id'],
    author: value['author'],
    body: value['body'],
    createdAt: value['createdAt'],
  };
  if (isSafeHttpsUrl(value['authorAvatar'])) {
    reply.authorAvatar = value['authorAvatar'];
  }
  return reply;
}

function isValidLinearIssue(value: unknown): value is LinearIssueLink {
  if (!isRecord(value)) return false;
  return (
    typeof value['identifier'] === 'string' &&
    value['identifier'].length > 0 &&
    isSafeHttpsUrl(value['url'], ['linear.app']) &&
    (value['title'] === undefined || typeof value['title'] === 'string')
  );
}

function sanitizeActionStep(value: unknown): ActionStep | null {
  if (!isRecord(value)) return null;
  const t = value['t'];
  const type = value['type'];
  const label = value['label'];
  if (
    !isFiniteNumber(t) ||
    t < 0 ||
    typeof type !== 'string' ||
    !VALID_ACTION_STEP_TYPES.has(type as ActionStepType) ||
    typeof label !== 'string'
  ) {
    return null;
  }

  const step: ActionStep = {
    t,
    type: type as ActionStepType,
    label,
  };

  if (value['target'] !== undefined) {
    if (
      !isRecord(value['target']) ||
      typeof value['target']['cssSelector'] !== 'string' ||
      typeof value['target']['tagName'] !== 'string'
    ) {
      return null;
    }
    const rawTarget = value['target'];
    step.target = {
      cssSelector: rawTarget['cssSelector'] as string,
      tagName: rawTarget['tagName'] as string,
      ...(typeof rawTarget['testId'] === 'string' ? { testId: rawTarget['testId'] } : {}),
      ...(typeof rawTarget['id'] === 'string' ? { id: rawTarget['id'] } : {}),
      ...(typeof rawTarget['role'] === 'string' ? { role: rawTarget['role'] } : {}),
      ...(typeof rawTarget['ariaLabel'] === 'string' ? { ariaLabel: rawTarget['ariaLabel'] } : {}),
      ...(typeof rawTarget['textSnippet'] === 'string'
        ? { textSnippet: rawTarget['textSnippet'] }
        : {}),
    };
  }

  if (typeof value['key'] === 'string') step.key = value['key'];
  if (typeof value['value'] === 'string') step.value = value['value'];
  if (typeof value['route'] === 'string') step.route = value['route'];

  return step;
}

function sanitizeMotionClip(value: unknown): MotionClip | undefined {
  if (!isRecord(value)) return undefined;
  const viewport = value['viewport'];
  if (
    !isFiniteNumber(value['durationMs']) ||
    value['durationMs'] < 0 ||
    !isRecord(viewport) ||
    !isFiniteNumber(viewport['width']) ||
    viewport['width'] < 0 ||
    !isFiniteNumber(viewport['height']) ||
    viewport['height'] < 0 ||
    !isFiniteNumber(value['avgFps']) ||
    value['avgFps'] < 0 ||
    !isFiniteNumber(value['minFps']) ||
    value['minFps'] < 0 ||
    !isFiniteNumber(value['droppedFrames']) ||
    value['droppedFrames'] < 0 ||
    !isFiniteNumber(value['maxFrameMs']) ||
    value['maxFrameMs'] < 0 ||
    !Array.isArray(value['frameDeltas']) ||
    !Array.isArray(value['mutationBursts']) ||
    !Array.isArray(value['pointer'])
  ) {
    return undefined;
  }

  const frameDeltas = value['frameDeltas'].filter(isFiniteNumber);
  const mutationBursts: Array<{ t: number; count: number }> = [];
  for (const item of value['mutationBursts']) {
    if (isRecord(item) && isFiniteNumber(item['t']) && isFiniteNumber(item['count'])) {
      mutationBursts.push({ t: item['t'], count: item['count'] });
    }
  }

  const pointer: MotionPointerSample[] = [];
  for (const item of value['pointer']) {
    if (
      isRecord(item) &&
      isFiniteNumber(item['t']) &&
      isFiniteNumber(item['x']) &&
      isFiniteNumber(item['y'])
    ) {
      pointer.push({
        t: item['t'],
        x: item['x'],
        y: item['y'],
        ...(item['click'] === true ? { click: true } : {}),
      });
    }
  }

  const clip: MotionClip = {
    durationMs: value['durationMs'],
    viewport: { width: viewport['width'], height: viewport['height'] },
    avgFps: value['avgFps'],
    minFps: value['minFps'],
    droppedFrames: value['droppedFrames'],
    maxFrameMs: value['maxFrameMs'],
    frameDeltas,
    mutationBursts,
    pointer,
  };

  if (typeof value['trackedLabel'] === 'string') {
    clip.trackedLabel = value['trackedLabel'];
  }

  if (Array.isArray(value['trackedBoxes'])) {
    const trackedBoxes: MotionBoxSample[] = [];
    for (const box of value['trackedBoxes']) {
      if (
        isRecord(box) &&
        isFiniteNumber(box['t']) &&
        isFiniteNumber(box['x']) &&
        isFiniteNumber(box['y']) &&
        isFiniteNumber(box['w']) &&
        isFiniteNumber(box['h']) &&
        isFiniteNumber(box['opacity'])
      ) {
        trackedBoxes.push({
          t: box['t'],
          x: box['x'],
          y: box['y'],
          w: box['w'],
          h: box['h'],
          opacity: box['opacity'],
        });
      }
    }
    clip.trackedBoxes = trackedBoxes;
  }

  if (Array.isArray(value['actions'])) {
    const actions: ActionStep[] = [];
    for (const item of value['actions']) {
      if (actions.length >= 60) break;
      const sanitized = sanitizeActionStep(item);
      if (sanitized) {
        actions.push(sanitized);
      }
    }
    if (actions.length > 0) {
      clip.actions = actions;
    }
  }

  return clip;
}

/**
 * Extracts and validates a PinThread from a GitHub PR comment Markdown body.
 * Parses both `<!-- calque:v1` and legacy `<!-- pinpr:v1` payloads.
 * Returns `null` for non-Calque comments or malformed payloads.
 */
export async function parsePinComment(
  markdown: string,
  meta?: {
    githubCommentId?: number;
    githubCommentUrl?: string;
    pr?: PrRef;
    author?: string;
    authorAvatar?: string;
  }
): Promise<PinThread | null> {
  if (!markdown) {
    return null;
  }

  const startMatch = findLastMarker(markdown, PARENT_MARKERS);
  if (!startMatch) {
    return null;
  }

  const afterStart = startMatch.index + startMatch.length;
  const endIdx = markdown.indexOf(CALQUE_MARKER_END, afterStart);
  if (endIdx === -1) {
    return null;
  }

  const rawJson = markdown.slice(afterStart, endIdx).trim();
  if (!rawJson) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return null;
  }

  if (!isRecord(parsed)) {
    return null;
  }

  const id = parsed['id'];
  const status = parsed['status'];
  const body = parsed['body'];
  const anchor = sanitizeAnchor(parsed['anchor']);
  const context = sanitizeContext(parsed['context']);

  if (
    typeof id !== 'string' ||
    id.length === 0 ||
    typeof status !== 'string' ||
    !VALID_STATUSES.has(status as PinStatus) ||
    typeof body !== 'string' ||
    !anchor ||
    !context
  ) {
    return null;
  }

  const pr = meta?.pr ?? (isValidPrRef(parsed['pr']) ? parsed['pr'] : undefined);
  if (!pr) {
    return null;
  }

  const rawCategory = parsed['category'];
  const category: PinCategory =
    typeof rawCategory === 'string' && VALID_CATEGORIES.has(rawCategory as PinCategory)
      ? (rawCategory as PinCategory)
      : 'design';

  const metaAuthor =
    typeof meta?.author === 'string' && meta.author.trim().length > 0
      ? meta.author.trim()
      : undefined;
  const author = metaAuthor ?? (typeof parsed['author'] === 'string' ? parsed['author'] : 'unknown');
  const createdAt =
    typeof parsed['createdAt'] === 'string' ? parsed['createdAt'] : new Date().toISOString();
  const updatedAt = typeof parsed['updatedAt'] === 'string' ? parsed['updatedAt'] : createdAt;

  const rawReplies = Array.isArray(parsed['replies']) ? parsed['replies'] : [];
  const replies: PinReply[] = rawReplies
    .map(sanitizeReply)
    .filter((r): r is PinReply => r !== null);

  let motionClip: MotionClip | undefined;
  if (typeof parsed['motionClipGz'] === 'string') {
    try {
      const decompressed = await decompressJson<unknown>(parsed['motionClipGz']);
      motionClip = sanitizeMotionClip(decompressed);
    } catch {
      motionClip = undefined;
    }
  } else if (isRecord(parsed['motionClip'])) {
    motionClip = sanitizeMotionClip(parsed['motionClip']);
  }

  const pin: PinThread = {
    id,
    pr,
    status: status as PinStatus,
    category,
    author,
    createdAt,
    updatedAt,
    body,
    replies,
    anchor,
    context,
  };

  const githubCommentId =
    meta?.githubCommentId ??
    (typeof parsed['githubCommentId'] === 'number' && Number.isInteger(parsed['githubCommentId'])
      ? parsed['githubCommentId']
      : undefined);
  if (githubCommentId !== undefined) {
    pin.githubCommentId = githubCommentId;
  }

  const rawCommentUrl =
    meta?.githubCommentUrl ??
    (typeof parsed['githubCommentUrl'] === 'string' ? parsed['githubCommentUrl'] : undefined);
  if (isSafeHttpsUrl(rawCommentUrl, ['github.com'])) {
    pin.githubCommentUrl = rawCommentUrl;
  }

  const safeMetaAvatar = isSafeHttpsUrl(meta?.authorAvatar) ? meta.authorAvatar : undefined;
  const safePayloadAvatar = isSafeHttpsUrl(parsed['authorAvatar'])
    ? parsed['authorAvatar']
    : undefined;
  const authorAvatar = safeMetaAvatar ?? safePayloadAvatar;
  if (authorAvatar) {
    pin.authorAvatar = authorAvatar;
  }

  if (typeof parsed['statusUpdatedAt'] === 'string') {
    pin.statusUpdatedAt = parsed['statusUpdatedAt'];
  }
  if (typeof parsed['fixedBy'] === 'string') {
    pin.fixedBy = parsed['fixedBy'];
  }
  if (typeof parsed['fixedAt'] === 'string') {
    pin.fixedAt = parsed['fixedAt'];
  }
  if (typeof parsed['fixedCommitSha'] === 'string') {
    pin.fixedCommitSha = parsed['fixedCommitSha'];
  }
  if (typeof parsed['resolvedBy'] === 'string') {
    pin.resolvedBy = parsed['resolvedBy'];
  }
  if (typeof parsed['resolvedAt'] === 'string') {
    pin.resolvedAt = parsed['resolvedAt'];
  }
  if (Array.isArray(parsed['replaySteps'])) {
    const validSteps = parsed['replaySteps']
      .map(sanitizeActionStep)
      .filter((s): s is ActionStep => s !== null);
    if (validSteps.length > 0) {
      pin.replaySteps = validSteps;
    }
  }
  if (motionClip) {
    pin.motionClip = motionClip;
  }
  if (isValidLinearIssue(parsed['linearIssue'])) {
    pin.linearIssue = {
      identifier: parsed['linearIssue'].identifier,
      url: parsed['linearIssue'].url,
      ...(parsed['linearIssue'].title !== undefined ? { title: parsed['linearIssue'].title } : {}),
    };
  }

  return pin;
}

function sanitizeMarkerToken(token: string): string {
  return sanitizeHtmlCommentBoundaries(token).replace(/[\r\n]+/g, '').trim();
}

/**
 * Serializes a standalone fallback reply comment for collaborators who receive HTTP 403
 * when attempting to PATCH another author's Calque parent comment.
 */
export function serializeReplyFallbackComment(pinId: string, reply: PinReply): string {
  const safePinId = sanitizeMarkerToken(pinId);
  const safeAuthor = sanitizeHtmlCommentBoundaries(reply.author);
  const safeDate = sanitizeHtmlCommentBoundaries(formatShortDate(reply.createdAt));
  const quotedBody = sanitizeHtmlCommentBoundaries(reply.body)
    .split(/\r?\n/)
    .map((line) => `> ${line}`)
    .join('\n');

  const encodedJson = escapeJsonForHtmlComment(JSON.stringify(reply));
  return [
    `> **Calque reply** to \`${escapeInlineCode(safePinId)}\` · **@${safeAuthor}** (${safeDate})`,
    quotedBody,
    `${CALQUE_REPLY_MARKER_PREFIX}${safePinId}\n${encodedJson}\n${CALQUE_MARKER_END}`,
  ].join('\n\n');
}

/**
 * Serializes a standalone fallback status / metadata patch comment for collaborators
 * who cannot PATCH another author's Calque parent comment.
 */
export function serializeStatusFallbackComment(patch: PinStatusFallbackPatch): string {
  const safePinId = sanitizeMarkerToken(patch.pinId);
  const safeActor = sanitizeHtmlCommentBoundaries(patch.actor);
  const parts: string[] = [`**Calque update** for \`${escapeInlineCode(safePinId)}\``];

  if (patch.status) {
    parts.push(formatStatusBadge(patch.status, patch.commitSha));
  }
  if (patch.linearIssue) {
    const safeId = sanitizeHtmlCommentBoundaries(patch.linearIssue.identifier);
    const safeUrl = sanitizeHtmlCommentBoundaries(patch.linearIssue.url);
    parts.push(`Linear [${safeId}](${safeUrl})`);
  }
  parts.push(`by **@${safeActor}**`);

  const encodedJson = escapeJsonForHtmlComment(JSON.stringify(patch));
  return [
    `> ${parts.join(' · ')}`,
    `${CALQUE_STATUS_MARKER_PREFIX}${safePinId}\n${encodedJson}\n${CALQUE_MARKER_END}`,
  ].join('\n\n');
}

/**
 * Serializes a standalone fallback drawing update comment for collaborators
 * who cannot PATCH another author's Calque parent comment (HTTP 403).
 */
export function serializeDrawingFallbackComment(update: DrawingFallbackUpdate): string {
  const safePinId = sanitizeMarkerToken(update.pinId);
  const safeActor = sanitizeHtmlCommentBoundaries(update.actor);
  const cleanDrawing = sanitizeDrawing(update.drawing) ?? update.drawing;
  const shapeLabel = DRAW_SHAPE_LABELS[cleanDrawing.shape] ?? cleanDrawing.shape;
  const safeColor = escapeInlineCode(cleanDrawing.color);

  const normalizedUpdate: DrawingFallbackUpdate = {
    pinId: safePinId,
    drawing: cleanDrawing,
    actor: update.actor,
    updatedAt: update.updatedAt,
  };

  const encodedJson = escapeJsonForHtmlComment(JSON.stringify(normalizedUpdate));
  return [
    `> Updated drawing annotation on Calque thread \`${escapeInlineCode(safePinId)}\` · **${shapeLabel}** (\`${safeColor}\`) by **@${safeActor}**`,
    `${CALQUE_DRAWING_MARKER_PREFIX}${safePinId}\n${encodedJson}\n${CALQUE_MARKER_END}`,
  ].join('\n\n');
}

/**
 * Parses a standalone drawing update fallback comment.
 * Accepts both `<!-- calque:drawing-for:` and legacy `<!-- pinpr:drawing-for:` markers.
 */
export function parseDrawingFallbackComment(
  rawBody: string,
  meta?: { author?: string }
): DrawingFallbackUpdate | null {
  if (!rawBody) {
    return null;
  }

  const match = findLastMarker(rawBody, DRAWING_MARKER_PREFIXES);
  if (!match) {
    return null;
  }

  const afterPrefix = match.index + match.length;
  const endIdx = rawBody.indexOf(CALQUE_MARKER_END, afterPrefix);
  if (endIdx === -1) {
    return null;
  }

  const block = rawBody.slice(afterPrefix, endIdx);
  const newlineIdx = block.search(/\r?\n/);
  if (newlineIdx === -1) {
    return null;
  }

  const headerPinId = block.slice(0, newlineIdx).trim();
  const rawJson = block.slice(newlineIdx).trim();
  if (!rawJson) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return null;
  }

  if (!isRecord(parsed)) {
    return null;
  }

  const pinId =
    typeof parsed['pinId'] === 'string' && parsed['pinId'].trim().length > 0
      ? parsed['pinId'].trim()
      : headerPinId;
  const metaAuthor =
    typeof meta?.author === 'string' && meta.author.trim().length > 0
      ? meta.author.trim()
      : undefined;
  const payloadActor =
    typeof parsed['actor'] === 'string' && parsed['actor'].trim().length > 0
      ? parsed['actor'].trim()
      : undefined;
  const actor = metaAuthor ?? payloadActor;
  const updatedAt = parsed['updatedAt'];
  const drawing = sanitizeDrawing(parsed['drawing']);

  if (!pinId || !actor || typeof updatedAt !== 'string' || updatedAt.length === 0 || !drawing) {
    return null;
  }

  return {
    pinId,
    drawing,
    actor,
    updatedAt,
  };
}

/**
 * Parses a fallback reply or status/metadata patch comment.
 * Supports both `calque:` and legacy `pinpr:` markers.
 * Returns `null` for non-fallback comments or malformed payloads.
 */
export function parseFallbackComment(
  markdown: string
):
  | { kind: 'reply'; pinId: string; reply: PinReply }
  | { kind: 'status'; patch: PinStatusFallbackPatch }
  | null {
  if (!markdown) {
    return null;
  }

  const replyMatch = findLastMarker(markdown, REPLY_MARKER_PREFIXES);
  const statusMatch = findLastMarker(markdown, STATUS_MARKER_PREFIXES);

  if (!replyMatch && !statusMatch) {
    return null;
  }

  if (replyMatch && (!statusMatch || replyMatch.index > statusMatch.index)) {
    const afterPrefix = replyMatch.index + replyMatch.length;
    const endIdx = markdown.indexOf(CALQUE_MARKER_END, afterPrefix);
    if (endIdx === -1) return null;

    const block = markdown.slice(afterPrefix, endIdx);
    const newlineIdx = block.search(/\r?\n/);
    if (newlineIdx === -1) return null;

    const pinId = block.slice(0, newlineIdx).trim();
    const rawJson = block.slice(newlineIdx).trim();
    if (!pinId || !rawJson) return null;

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      return null;
    }

    const reply = sanitizeReply(parsed);
    if (!reply) {
      return null;
    }

    return { kind: 'reply', pinId, reply };
  }

  const afterPrefix = statusMatch!.index + statusMatch!.length;
  const endIdx = markdown.indexOf(CALQUE_MARKER_END, afterPrefix);
  if (endIdx === -1) return null;

  const block = markdown.slice(afterPrefix, endIdx);
  const newlineIdx = block.search(/\r?\n/);
  if (newlineIdx === -1) return null;

  const headerPinId = block.slice(0, newlineIdx).trim();
  const rawJson = block.slice(newlineIdx).trim();
  if (!rawJson) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return null;
  }

  if (!isRecord(parsed)) {
    return null;
  }

  const pinId =
    typeof parsed['pinId'] === 'string' && parsed['pinId'].trim().length > 0
      ? parsed['pinId'].trim()
      : headerPinId;
  const actor = parsed['actor'];
  const updatedAt = parsed['updatedAt'];

  if (!pinId || typeof actor !== 'string' || typeof updatedAt !== 'string') {
    return null;
  }

  const rawStatus = parsed['status'];
  let status: PinStatus | undefined;
  if (rawStatus !== undefined) {
    if (typeof rawStatus !== 'string' || !VALID_STATUSES.has(rawStatus as PinStatus)) {
      return null;
    }
    status = rawStatus as PinStatus;
  }

  const rawLinear = parsed['linearIssue'];
  let linearIssue: LinearIssueLink | undefined;
  if (rawLinear !== undefined) {
    if (isValidLinearIssue(rawLinear)) {
      linearIssue = {
        identifier: rawLinear.identifier,
        url: rawLinear.url,
        ...(rawLinear.title !== undefined ? { title: rawLinear.title } : {}),
      };
    } else if (status === undefined) {
      return null;
    }
  }

  const commitSha =
    typeof parsed['commitSha'] === 'string' && parsed['commitSha'].length > 0
      ? parsed['commitSha']
      : undefined;

  const patch: PinStatusFallbackPatch = {
    pinId,
    actor,
    updatedAt,
    ...(status !== undefined ? { status } : {}),
    ...(commitSha !== undefined ? { commitSha } : {}),
    ...(linearIssue !== undefined ? { linearIssue } : {}),
  };

  return { kind: 'status', patch };
}

function compareIsoTimestamps(a: string, b: string): number {
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (!Number.isNaN(ta) && !Number.isNaN(tb) && ta !== tb) {
    return ta - tb;
  }
  return a.localeCompare(b);
}

/**
 * Idempotently appends a reply to a PinThread (skipping duplicates by `reply.id`),
 * sorts replies chronologically by `createdAt`, and updates `updatedAt`.
 */
export function mergePinReply(latest: PinThread, reply: PinReply): PinThread {
  const exists = latest.replies.some((existing) => existing.id === reply.id);
  const nextReplies = (exists ? [...latest.replies] : [...latest.replies, reply]).sort((a, b) =>
    compareIsoTimestamps(a.createdAt, b.createdAt)
  );

  if (exists) {
    return {
      ...latest,
      replies: nextReplies,
    };
  }

  const nextUpdatedAt =
    compareIsoTimestamps(reply.createdAt, latest.updatedAt) > 0
      ? reply.createdAt
      : latest.updatedAt;

  return {
    ...latest,
    replies: nextReplies,
    updatedAt: nextUpdatedAt,
  };
}

function applyStatusFallbackPatch(
  pin: PinThread,
  patch: PinStatusFallbackPatch,
  statusBaselineUpdatedAt: string
): { pin: PinThread; nextStatusBaseline: string } {
  let next: PinThread = { ...pin };
  let nextStatusBaseline = statusBaselineUpdatedAt;

  if (patch.status !== undefined && compareIsoTimestamps(patch.updatedAt, statusBaselineUpdatedAt) >= 0) {
    if (patch.status === 'fixed') {
      next = {
        ...next,
        status: 'fixed',
        fixedBy: patch.actor,
        fixedAt: patch.updatedAt,
        statusUpdatedAt: patch.updatedAt,
      };
      if (patch.commitSha) {
        next.fixedCommitSha = patch.commitSha;
      } else {
        delete next.fixedCommitSha;
      }
      delete next.resolvedBy;
      delete next.resolvedAt;
    } else if (patch.status === 'resolved') {
      next = {
        ...next,
        status: 'resolved',
        resolvedBy: patch.actor,
        resolvedAt: patch.updatedAt,
        statusUpdatedAt: patch.updatedAt,
      };
    } else {
      next = {
        ...next,
        status: 'open',
        statusUpdatedAt: patch.updatedAt,
      };
      delete next.fixedBy;
      delete next.fixedAt;
      delete next.fixedCommitSha;
      delete next.resolvedBy;
      delete next.resolvedAt;
    }

    nextStatusBaseline = patch.updatedAt;
    if (compareIsoTimestamps(patch.updatedAt, next.updatedAt) > 0) {
      next.updatedAt = patch.updatedAt;
    }
  }

  if (patch.linearIssue !== undefined) {
    next = {
      ...next,
      linearIssue: patch.linearIssue,
    };
    if (compareIsoTimestamps(patch.updatedAt, next.updatedAt) > 0) {
      next.updatedAt = patch.updatedAt;
    }
  }

  return { pin: next, nextStatusBaseline };
}

/**
 * Folds raw GitHub PR comments (parent `calque:v1` / legacy `pinpr:v1` threads plus
 * `reply-to` and `status-for` 403 fallback comments) into a unified list of PinThreads sorted by `createdAt`.
 */
export async function foldPinComments(
  comments: Array<{
    id?: number;
    html_url?: string;
    body?: string | null;
    user?: { login?: string; avatar_url?: string } | null;
  }>,
  pr?: PrRef
): Promise<PinThread[]> {
  const pinsById = new Map<string, PinThread>();
  const statusBaselineById = new Map<string, string>();
  const drawingBaselineById = new Map<string, string>();
  const replyFallbacks: Array<{ pinId: string; reply: PinReply }> = [];
  const statusFallbacks: PinStatusFallbackPatch[] = [];
  const drawingFallbacks: DrawingFallbackUpdate[] = [];

  for (const comment of comments) {
    const body = comment.body ?? '';
    if (!body) continue;

    const commentAuthor =
      typeof comment.user?.login === 'string' && comment.user.login.trim().length > 0
        ? comment.user.login.trim()
        : undefined;
    const rawAvatarUrl =
      typeof comment.user?.avatar_url === 'string' && comment.user.avatar_url.length > 0
        ? comment.user.avatar_url
        : undefined;
    const avatarUrl = isSafeHttpsUrl(rawAvatarUrl) ? rawAvatarUrl : undefined;

    const parsedPin = await parsePinComment(body, {
      ...(comment.id !== undefined ? { githubCommentId: comment.id } : {}),
      ...(comment.html_url !== undefined ? { githubCommentUrl: comment.html_url } : {}),
      ...(pr !== undefined ? { pr } : {}),
      ...(commentAuthor !== undefined ? { author: commentAuthor } : {}),
      ...(avatarUrl !== undefined ? { authorAvatar: avatarUrl } : {}),
    });

    if (parsedPin) {
      // Keep first-seen parent comment per pin.id so later comments cannot hijack an existing pin.
      if (!pinsById.has(parsedPin.id)) {
        pinsById.set(parsedPin.id, parsedPin);
        const statusBaseline =
          parsedPin.statusUpdatedAt ??
          parsedPin.resolvedAt ??
          parsedPin.fixedAt ??
          parsedPin.createdAt;
        statusBaselineById.set(parsedPin.id, statusBaseline);
        drawingBaselineById.set(parsedPin.id, parsedPin.updatedAt);
      }
      continue;
    }

    const drawingFallback = parseDrawingFallbackComment(body, {
      ...(commentAuthor !== undefined ? { author: commentAuthor } : {}),
    });
    if (drawingFallback) {
      drawingFallbacks.push(drawingFallback);
      continue;
    }

    const fallback = parseFallbackComment(body);
    if (!fallback) continue;

    if (fallback.kind === 'reply') {
      const reply: PinReply = {
        ...fallback.reply,
        ...(commentAuthor !== undefined ? { author: commentAuthor } : {}),
        ...(avatarUrl !== undefined ? { authorAvatar: avatarUrl } : {}),
      };
      replyFallbacks.push({ pinId: fallback.pinId, reply });
    } else {
      const patch: PinStatusFallbackPatch = {
        ...fallback.patch,
        ...(commentAuthor !== undefined ? { actor: commentAuthor } : {}),
      };
      statusFallbacks.push(patch);
    }
  }

  for (const item of replyFallbacks) {
    const parent = pinsById.get(item.pinId);
    if (!parent) continue;
    pinsById.set(item.pinId, mergePinReply(parent, item.reply));
  }

  const orderedStatusFallbacks = [...statusFallbacks].sort((a, b) =>
    compareIsoTimestamps(a.updatedAt, b.updatedAt)
  );

  for (const patch of orderedStatusFallbacks) {
    const parent = pinsById.get(patch.pinId);
    if (!parent) continue;
    const baseline =
      statusBaselineById.get(patch.pinId) ??
      parent.statusUpdatedAt ??
      parent.resolvedAt ??
      parent.fixedAt ??
      parent.createdAt;
    const { pin: updated, nextStatusBaseline } = applyStatusFallbackPatch(parent, patch, baseline);
    pinsById.set(patch.pinId, updated);
    statusBaselineById.set(patch.pinId, nextStatusBaseline);
  }

  const orderedDrawingFallbacks = [...drawingFallbacks].sort((a, b) =>
    compareIsoTimestamps(a.updatedAt, b.updatedAt)
  );

  for (const update of orderedDrawingFallbacks) {
    const parent = pinsById.get(update.pinId);
    if (!parent) continue;
    const baseline = drawingBaselineById.get(update.pinId) ?? parent.updatedAt;
    if (compareIsoTimestamps(update.updatedAt, baseline) >= 0) {
      const nextUpdatedAt =
        compareIsoTimestamps(update.updatedAt, parent.updatedAt) > 0
          ? update.updatedAt
          : parent.updatedAt;
      pinsById.set(update.pinId, {
        ...parent,
        anchor: {
          ...parent.anchor,
          drawing: update.drawing,
        },
        updatedAt: nextUpdatedAt,
      });
      drawingBaselineById.set(update.pinId, update.updatedAt);
    }
  }

  return Array.from(pinsById.values()).sort((a, b) =>
    compareIsoTimestamps(a.createdAt, b.createdAt)
  );
}

/**
 * Sets `#calque=<pinId>` cleanly on a page URL to produce a shareable deep link.
 */
export function buildPinDeepLink(pageUrl: string, pinId: string): string {
  const encodedId = encodeURIComponent(pinId);
  try {
    const parsed = new URL(pageUrl);
    parsed.hash = `calque=${encodedId}`;
    return parsed.toString();
  } catch {
    const withoutHash = pageUrl.split('#')[0] ?? pageUrl;
    return `${withoutHash}#calque=${encodedId}`;
  }
}

/**
 * Extracts `<pinId>` from a URL hash matching `#calque=<id>` (or legacy `#pinpr=<id>`).
 */
export function extractPinIdFromHash(hash: string): string | null {
  if (!hash) {
    return null;
  }
  const match = /^#?(?:calque|pinpr)=([^&]+)/.exec(hash.trim());
  const raw = match?.[1];
  if (!raw) {
    return null;
  }
  try {
    const decoded = decodeURIComponent(raw).trim();
    return decoded.length > 0 ? decoded : null;
  } catch {
    const fallback = raw.trim();
    return fallback.length > 0 ? fallback : null;
  }
}

/**
 * Builds an editor deep-link URL (`cursor://file/...`, `vscode://file/...`, `zed://file/...`)
 * from React Fiber `_debugSource` metadata.
 */
export function buildIdeUrl(source: DebugSourceInfo, scheme: IdeScheme): string {
  const normalizedPath = source.fileName.replace(/\\/g, '/').replace(/^\/+/, '');
  const linePart = source.lineNumber !== undefined ? `:${source.lineNumber}` : '';
  const colPart =
    source.lineNumber !== undefined && source.columnNumber !== undefined
      ? `:${source.columnNumber}`
      : '';
  return `${scheme}://file/${normalizedPath}${linePart}${colPart}`;
}

/**
 * Builds a pre-filled `https://linear.app/[<slug>/]new?title=...&description=...` URL
 * capped safely under 1800 characters for browser URL limits.
 */
export function buildLinearPrefillUrl(pin: PinThread, workspaceSlug?: string): string {
  const cleanSlug = workspaceSlug?.trim().replace(/^\/+|\/+$/g, '') ?? '';
  const baseUrl = `https://linear.app/${cleanSlug ? `${encodeURIComponent(cleanSlug)}/` : ''}new`;

  const categoryLabel = CATEGORY_LABELS[pin.category] ?? 'Design';
  const compactBody = pin.body.replace(/\s+/g, ' ').trim();
  const truncatedSummary =
    compactBody.length > 72 ? `${compactBody.slice(0, 72).trimEnd()}…` : compactBody;
  const title = `[${categoryLabel}] ${truncatedSummary || 'Design review feedback'}`;

  const route = pin.anchor.route || pin.context.route || '/';
  const deepLink = buildPinDeepLink(pin.context.url, pin.id);

  const descLines: string[] = [pin.body.trim(), ''];
  descLines.push(`- **Deep link:** ${deepLink}`);
  descLines.push(`- **Route:** \`${route}\``);
  if (!pin.pr.isDemo) {
    const prUrl = `https://github.com/${pin.pr.owner}/${pin.pr.repo}/pull/${pin.pr.prNumber}`;
    descLines.push(`- **PR:** [${pin.pr.owner}/${pin.pr.repo}#${pin.pr.prNumber}](${prUrl})`);
  }
  if (pin.anchor.reactComponent) {
    descLines.push(`- **React component:** \`${pin.anchor.reactComponent}\``);
  }
  if (pin.anchor.debugSource) {
    descLines.push(`- **Source:** \`${formatDebugSource(pin.anchor.debugSource)}\``);
  }
  if (pin.anchor.region) {
    descLines.push('- **Selection:** Area selection');
  }
  if (pin.anchor.drawing) {
    const shapeLabel = DRAW_SHAPE_LABELS[pin.anchor.drawing.shape] ?? pin.anchor.drawing.shape;
    descLines.push(`- **Drawing:** ${shapeLabel} (\`${pin.anchor.drawing.color}\`)`);
  }
  if (pin.replaySteps && pin.replaySteps.length > 0) {
    descLines.push('', '**Reproduction steps**');
    pin.replaySteps.forEach((step, idx) => {
      descLines.push(`${idx + 1}. \`+${Math.round(step.t)}ms\` ${step.label}`);
    });
  }

  const fullDescription = descLines.join('\n').trim();

  const compose = (description: string): string => {
    const params = new URLSearchParams();
    params.set('title', title);
    params.set('description', description);
    return `${baseUrl}?${params.toString()}`;
  };

  const fullUrl = compose(fullDescription);
  if (fullUrl.length <= MAX_LINEAR_PREFILL_URL_LENGTH) {
    return fullUrl;
  }

  let low = 0;
  let high = fullDescription.length;
  let best = compose('');

  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidateDesc = mid > 0 ? `${fullDescription.slice(0, mid).trimEnd()}\n…` : '';
    const candidateUrl = compose(candidateDesc);
    if (candidateUrl.length <= MAX_LINEAR_PREFILL_URL_LENGTH) {
      best = candidateUrl;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  return best;
}

function formatAiStatusLabel(pin: PinThread): string {
  if (pin.status === 'resolved') {
    return 'Resolved';
  }
  if (pin.status === 'fixed') {
    const shortSha = pin.fixedCommitSha?.trim().slice(0, 7);
    return shortSha ? `Fixed · to verify (${shortSha})` : 'Fixed · to verify';
  }
  return 'Open';
}

/**
 * Formats a single PinThread into a crisp Markdown prompt ready for Claude Code or another coding agent.
 */
export function formatPinForAiAgent(pin: PinThread): string {
  const lines: string[] = [];
  const categoryLabel = CATEGORY_LABELS[pin.category] ?? 'Design';
  const statusLabel = formatAiStatusLabel(pin);
  const headerRef = pin.githubCommentUrl
    ? `([GitHub comment](${pin.githubCommentUrl}))`
    : `(pin \`${pin.id}\`)`;

  lines.push(`### [${statusLabel} · ${categoryLabel}] \`${pin.anchor.route || pin.context.route}\` ${headerRef}`);
  lines.push('');

  lines.push('**Context**');
  lines.push(`- Route: \`${pin.anchor.route || pin.context.route}\` (${pin.context.url})`);
  lines.push(
    `- Viewport: ${pin.context.viewport.width}×${pin.context.viewport.height} @ ${pin.context.viewport.dpr}x (${pin.context.colorScheme} mode)`
  );
  if (pin.context.commitSha) {
    lines.push(`- Commit: \`${pin.context.commitSha}\``);
  }
  if (pin.linearIssue) {
    const titleSuffix = pin.linearIssue.title ? ` — ${pin.linearIssue.title}` : '';
    lines.push(`- Linear issue: [${pin.linearIssue.identifier}](${pin.linearIssue.url})${titleSuffix}`);
  }
  lines.push('');

  lines.push('**Target Element**');
  if (pin.anchor.reactComponent) {
    lines.push(`- React component stack: \`${pin.anchor.reactComponent}\``);
  }
  if (pin.anchor.debugSource) {
    lines.push(`- Source: \`${formatDebugSource(pin.anchor.debugSource)}\``);
  }
  if (pin.anchor.region) {
    const { x, y, width, height } = pin.anchor.region;
    lines.push(
      `- Selection: Area selection (${Math.round(x * 100)}%, ${Math.round(y * 100)}%, ${Math.round(width * 100)}%×${Math.round(height * 100)}%)`
    );
  }
  if (pin.anchor.drawing) {
    lines.push(`- Drawing: ${pin.anchor.drawing.shape} (${pin.anchor.drawing.color})`);
  }
  lines.push(`- Tag: \`<${pin.anchor.tagName}>\``);
  if (pin.anchor.testId) {
    lines.push(`- Test ID: \`${pin.anchor.testId}\``);
  }
  if (pin.anchor.id) {
    lines.push(`- DOM ID: \`#${pin.anchor.id}\``);
  }
  if (pin.anchor.role || pin.anchor.ariaLabel) {
    const roleStr = pin.anchor.role ? `role="${pin.anchor.role}"` : '';
    const ariaStr = pin.anchor.ariaLabel ? `aria-label="${pin.anchor.ariaLabel}"` : '';
    lines.push(`- Accessibility: \`${[roleStr, ariaStr].filter(Boolean).join(' ')}\``);
  }
  lines.push(`- CSS selector: \`${pin.anchor.cssSelector}\``);
  if (pin.anchor.textSnippet) {
    lines.push(`- Visible text: "${pin.anchor.textSnippet}"`);
  }

  const styles = pin.context.elementStyles;
  if (styles) {
    lines.push('');
    lines.push('**Computed Styles**');
    lines.push(`- Box: ${Math.round(styles.width)}×${Math.round(styles.height)}px · padding: \`${styles.padding}\` · margin: \`${styles.margin}\` · gap: \`${styles.gap}\` · radius: \`${styles.borderRadius}\``);
    lines.push(`- Typography: \`${styles.fontFamily}\` · ${styles.fontSize} / ${styles.lineHeight} · weight ${styles.fontWeight}`);
    lines.push(`- Colors: text \`${styles.color}\` · bg \`${styles.backgroundColor}\``);
    if (styles.classes.length > 0) {
      lines.push(`- Classes: \`${styles.classes.join(' ')}\``);
    }
    const varEntries = Object.entries(styles.cssVariables);
    if (varEntries.length > 0) {
      lines.push(
        `- CSS variables: ${varEntries.map(([k, v]) => `\`${k}: ${v}\``).join(', ')}`
      );
    }
  }

  lines.push('');
  lines.push('**Review Thread**');
  lines.push(`- **@${pin.author}** (${pin.createdAt}): ${pin.body}`);
  for (const reply of pin.replies) {
    lines.push(`- **@${reply.author}** (${reply.createdAt}): ${reply.body}`);
  }
  if (pin.fixedBy) {
    const shaSuffix = pin.fixedCommitSha ? ` (\`${pin.fixedCommitSha.slice(0, 7)}\`)` : '';
    lines.push(`- _Marked fixed by @${pin.fixedBy}${shaSuffix}${pin.fixedAt ? ` at ${pin.fixedAt}` : ''}_`);
  }
  if (pin.status === 'resolved' && pin.resolvedBy) {
    lines.push(`- _Resolved by @${pin.resolvedBy}${pin.resolvedAt ? ` at ${pin.resolvedAt}` : ''}_`);
  }

  if (pin.replaySteps && pin.replaySteps.length > 0) {
    lines.push('');
    lines.push('**Reproduction Steps**');
    pin.replaySteps.forEach((step, idx) => {
      const extras: string[] = [];
      if (step.target?.testId) extras.push(`testId=\`${step.target.testId}\``);
      else if (step.target?.cssSelector) extras.push(`selector=\`${step.target.cssSelector}\``);
      if (step.key) extras.push(`key=\`${step.key}\``);
      if (step.value !== undefined) extras.push(`value=\`${step.value}\``);
      if (step.route) extras.push(`route=\`${step.route}\``);
      const suffix = extras.length > 0 ? ` (${extras.join(', ')})` : '';
      lines.push(`${idx + 1}. \`+${Math.round(step.t)}ms\` [${step.type}] ${step.label}${suffix}`);
    });
  }

  if (pin.motionClip) {
    const clip = pin.motionClip;
    lines.push('');
    lines.push('**Motion / Frame-Drop Metrics**');
    lines.push(
      `- Duration: ${clip.durationMs}ms · Avg FPS: ${clip.avgFps} · Min FPS: ${clip.minFps} · Dropped frames (>25ms): ${clip.droppedFrames} · Worst frame: ${clip.maxFrameMs}ms`
    );
    if (clip.trackedLabel) {
      lines.push(`- Tracked element: \`${clip.trackedLabel}\``);
    }
    if (clip.mutationBursts.length > 0) {
      const bursts = clip.mutationBursts
        .slice(0, 8)
        .map((b) => `+${Math.round(b.t)}ms (${b.count} mutations)`)
        .join(', ');
      lines.push(`- DOM mutation bursts: ${bursts}`);
    }
  }

  return lines.join('\n');
}

const STATUS_SORT_ORDER: Record<PinStatus, number> = {
  open: 0,
  fixed: 1,
  resolved: 2,
};

/**
 * Formats all pins for a PR into a single consolidated prompt for an AI coding agent.
 */
export function formatAllPinsForAiAgent(pins: PinThread[], pr: PrRef): string {
  const openCount = pins.filter((p) => p.status === 'open').length;
  const fixedCount = pins.filter((p) => p.status === 'fixed').length;
  const resolvedCount = pins.filter((p) => p.status === 'resolved').length;
  const prLabel = `${pr.owner}/${pr.repo}#${pr.prNumber}${pr.isDemo ? ' (Demo)' : ''}`;

  const breakdown =
    fixedCount > 0
      ? `${openCount} open, ${fixedCount} fixed, ${resolvedCount} resolved`
      : `${openCount} open, ${resolvedCount} resolved`;

  const lines: string[] = [
    `# Calque Design Review Feedback — ${prLabel}`,
    '',
    `Total pins: ${pins.length} (${breakdown})`,
  ];

  if (pins.length === 0) {
    lines.push('', '_No pins recorded for this PR._');
    return lines.join('\n');
  }

  const ordered = [...pins].sort((a, b) => {
    const statusDiff = STATUS_SORT_ORDER[a.status] - STATUS_SORT_ORDER[b.status];
    if (statusDiff !== 0) {
      return statusDiff;
    }
    return compareIsoTimestamps(a.createdAt, b.createdAt);
  });

  lines.push('', 'Please address the open design/UI feedback below:', '');
  lines.push(ordered.map((pin) => formatPinForAiAgent(pin)).join('\n\n---\n\n'));

  return lines.join('\n');
}
