import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, animate, motion, useMotionValue } from 'motion/react';
import {
  AlertCircle,
  CheckCircle2,
  GitPullRequest,
  Info,
  MessageSquare,
  RefreshCw,
  Settings,
  Wrench,
  X,
} from 'lucide-react';
import { GitHubIcon } from '../../shared/BrandIcons';
import {
  buildLinearPrefillUrl,
  buildPinDeepLink,
  extractPinIdFromHash,
  formatAllPinsForAiAgent,
  formatPinForAiAgent,
} from '../../shared/protocol';
import { getDemoPins, getSettings, saveDemoPins, saveSettings } from '../../shared/storage';
import {
  DEFAULT_SETTINGS,
  type ActionStep,
  type AiDraftBatchSummaryResult,
  type AiPolishPinResult,
  type AnchorDrawing,
  type DebugSourceInfo,
  type DrawShapeKind,
  type ElementAnchor,
  type ElementStyleSnapshot,
  type ExtensionSettings,
  type LinearIssueLink,
  type MotionClip,
  type PinCategory,
  type PinContext,
  type PinReply,
  type PinStatus,
  type PinThread,
  type PrImpactSummary,
  type PrRef,
  type PrReviewGuide,
  type ReviewSubmissionMode,
  type RuntimeMessage,
  type SubmitReviewBatchResult,
  type SyncState,
} from '../../shared/types';
import { buildDemoPrImpact } from '../../shared/diff-analyzer';
import { normalizeRoute, parsePrInput } from '../../shared/url-matcher';
import {
  PINPR_HOST_ID,
  createAnchorForDrawing,
  createElementAnchor,
  isInsidePinPrUi,
  projectResolvedElement,
  queryReactComponentStack,
  resolveElementAnchor,
  type ProjectedDrawing,
  type ResolvedAnchor,
} from '../anchor';
import { FreezeController } from '../freeze';
import {
  projectImpactElements,
  scanPageForPrImpact,
  type MatchedImpactElement,
} from '../impact';
import {
  inspectElementStyles,
  measureElementDistances,
  type DistanceMeasurement,
} from '../inspector';
import { MotionRecorder } from '../motion';
import type { SlowMoRate } from '../main-world';
import {
  ActionRecorder,
  replayActionSteps,
  subscribeToRouteChanges,
  type ReplayProgress,
} from '../recorder';
import { playPinNotificationSound, type NotificationSoundKind } from '../sound';
import { ImpactOverlay } from './ImpactOverlay';
import { InboxDrawer } from './InboxDrawer';
import { InspectorTooltip } from './InspectorTooltip';
import {
  PinOverlay,
  type HighlightRect,
  type HoveredTarget,
  type ResolvedPinItem,
} from './PinOverlay';
import { PinPopover, type CreatePinPayload } from './PinPopover';
import { Toolbar, type OverlayMode } from './Toolbar';

declare const __PINPR_STANDALONE__: boolean | undefined;

export const DEFAULT_DEMO_PR: PrRef = {
  owner: 'acme',
  repo: 'design-system',
  prNumber: 42,
  isDemo: true,
};

export interface AppProps {
  initialPr: PrRef | null;
  initialMatchSource?: SyncState['matchSource'];
  standalone?: boolean;
}

interface DraftPinState {
  id: number;
  element: HTMLElement | null;
  anchor: ElementAnchor;
  context: PinContext;
  position: { x: number; y: number };
  recentSteps: ActionStep[];
  draftDrawing?: ProjectedDrawing;
}

type SonnerTone = 'info' | 'success' | 'error' | 'violet' | 'accent';

interface SonnerItem {
  id: number;
  title: string;
  description?: string;
  tone: SonnerTone;
  avatar?: string;
  avatarInitials?: string;
  actionLabel?: string;
  onAction?: () => void;
}

interface SonnerOptions {
  title: string;
  description?: string;
  tone?: SonnerTone;
  avatar?: string;
  avatarInitials?: string;
  actionLabel?: string;
  onAction?: () => void;
  ttlMs?: number;
}

interface FiberCacheEntry {
  reactComponent?: string;
  debugSource?: DebugSourceInfo;
}

type BroadcastSyncPayload =
  | {
      type: 'PINS_UPDATED';
      prKey: string;
      pins: PinThread[];
      lastSyncedAt: string;
    }
  | {
      type: 'PENDING_UPDATED';
      prKey: string;
      pendingPins: PinThread[];
    };

const STANDALONE_PENDING_PREFIX = 'calque:standalone-pending:';
const standalonePendingMemory = new Map<string, PinThread[]>();

function markAsPending(list: PinThread[]): PinThread[] {
  return list.map((p) => ({ ...p, isPending: true }));
}

function stripPendingFlag(pin: PinThread): PinThread {
  const { isPending: _ignored, ...rest } = pin;
  return rest;
}

function isStandaloneRuntime(propStandalone?: boolean): boolean {
  if (propStandalone) return true;
  if (typeof __PINPR_STANDALONE__ !== 'undefined' && __PINPR_STANDALONE__) return true;
  return typeof chrome === 'undefined' || !chrome.runtime?.sendMessage;
}

function prKey(pr: PrRef): string {
  return `${pr.isDemo ? 'demo:' : ''}${pr.owner}/${pr.repo}#${pr.prNumber}`;
}

function readStandalonePendingPins(targetPr: PrRef): PinThread[] {
  const key = `${STANDALONE_PENDING_PREFIX}${prKey(targetPr)}`;
  try {
    const raw = window.localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        return markAsPending(parsed as PinThread[]);
      }
    }
  } catch {
    // Ignore restricted/sandboxed localStorage errors
  }
  return markAsPending(standalonePendingMemory.get(key) ?? []);
}

function writeStandalonePendingPins(targetPr: PrRef, next: PinThread[]): void {
  const key = `${STANDALONE_PENDING_PREFIX}${prKey(targetPr)}`;
  const normalized = markAsPending(next);
  standalonePendingMemory.set(key, normalized);
  try {
    window.localStorage.setItem(key, JSON.stringify(normalized));
  } catch {
    // Ignore quota or sandboxed localStorage errors
  }
}

function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `pin-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

function getInitials(name: string): string {
  const clean = name.trim();
  if (!clean) return '?';
  const parts = clean.split(/[\s_-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

function readPageCommitSha(): string | undefined {
  const meta =
    document.querySelector<HTMLMetaElement>('meta[name="git-sha"]') ??
    document.querySelector<HTMLMetaElement>('meta[name="build-sha"]');
  const content = meta?.getAttribute('content')?.trim();
  return content || undefined;
}

function detectColorScheme(): 'light' | 'dark' {
  const docEl = document.documentElement;
  const themeAttr = (docEl.getAttribute('data-theme') ?? '').toLowerCase();
  if (themeAttr === 'dark' || docEl.classList.contains('dark')) return 'dark';
  if (themeAttr === 'light' || docEl.classList.contains('light')) return 'light';
  if (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  ) {
    return 'dark';
  }
  return 'light';
}

function isEditableTarget(event: KeyboardEvent): boolean {
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
  for (const node of path) {
    if (!(node instanceof HTMLElement)) continue;
    const tag = node.tagName.toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || node.isContentEditable) {
      return true;
    }
  }
  return false;
}

function isEventInsidePinPr(event: Event): boolean {
  if (typeof event.composedPath === 'function') {
    for (const node of event.composedPath()) {
      if (node instanceof Element && node.id === PINPR_HOST_ID) {
        return true;
      }
    }
  }
  return event.target instanceof Node && isInsidePinPrUi(event.target);
}

function findCommonAncestor(a: HTMLElement | null, b: HTMLElement | null): HTMLElement | null {
  if (!a) return b;
  if (!b) return a;
  if (a === b) return a;
  const ancestors = new Set<Node>();
  let cur: Node | null = a;
  while (cur) {
    ancestors.add(cur);
    cur = cur.parentNode;
  }
  cur = b;
  while (cur) {
    if (ancestors.has(cur) && cur instanceof HTMLElement) {
      return cur;
    }
    cur = cur.parentNode;
  }
  return document.body;
}

function findEnclosingContainerForMarquee(
  marquee: { left: number; top: number; width: number; height: number },
  resolvePoint: (x: number, y: number) => HTMLElement | null,
  fallback: HTMLElement | null
): HTMLElement {
  const right = marquee.left + marquee.width;
  const bottom = marquee.top + marquee.height;
  const topLeftEl = resolvePoint(marquee.left + 2, marquee.top + 2);
  const bottomRightEl = resolvePoint(right - 2, bottom - 2);
  const centerEl = resolvePoint(marquee.left + marquee.width / 2, marquee.top + marquee.height / 2);

  let candidate =
    findCommonAncestor(topLeftEl, bottomRightEl) ??
    centerEl ??
    fallback ??
    document.body;

  // Walk up until the element covers at least a reasonable portion of the marquee (stop at body)
  let current: HTMLElement | null = candidate;
  while (current && current !== document.body && current !== document.documentElement) {
    const r = current.getBoundingClientRect();
    if (
      r.left <= marquee.left + 8 &&
      r.top <= marquee.top + 8 &&
      r.right >= right - 8 &&
      r.bottom >= bottom - 8
    ) {
      return current;
    }
    current = current.parentElement;
  }

  if (candidate && candidate !== document.documentElement) {
    return candidate;
  }
  return document.body;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.pointerEvents = 'none';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function isUnauthenticatedError(error: string, status?: number): boolean {
  if (status === 401) return true;
  const lower = error.toLowerCase();
  return (
    lower.includes('bad credentials') ||
    lower.includes('token') ||
    lower.includes('auth')
  );
}

function formatRuntimeError(raw: string): string {
  const msg = raw.trim();
  if (/extension context invalidated/i.test(msg)) {
    return 'Calque was updated or reloaded — refresh this tab to reconnect.';
  }
  return msg || 'Unexpected extension error';
}

async function sendRuntimeMessage<T extends object>(
  msg: RuntimeMessage
): Promise<({ ok: true } & T) | { ok: false; error: string; status?: number }> {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(msg, (response: unknown) => {
        const lastErr = chrome.runtime.lastError;
        if (lastErr) {
          resolve({
            ok: false,
            error: formatRuntimeError(lastErr.message ?? 'Extension communication error'),
          });
          return;
        }
        if (response && typeof response === 'object' && 'ok' in response) {
          const typed = response as
            | ({ ok: true } & T)
            | { ok: false; error: string; status?: number };
          if (!typed.ok) {
            resolve({ ...typed, error: formatRuntimeError(typed.error) });
            return;
          }
          resolve(typed);
          return;
        }
        resolve({ ok: false, error: 'Empty response from background service worker' });
      });
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      resolve({ ok: false, error: formatRuntimeError(raw) });
    }
  });
}

function getRawPerfNow(): number {
  if (typeof window !== 'undefined') {
    const raw = (window as unknown as Record<string, unknown>).__PINPR_RAW_PERF_NOW__;
    if (typeof raw === 'function') {
      return (raw as () => number)();
    }
  }
  return performance.now();
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

const SONNER_EASE: [number, number, number, number] = [0.23, 1, 0.32, 1];

interface SonnerCardProps {
  item: SonnerItem;
  onDismiss: (id: number) => void;
}

const SonnerCard: React.FC<SonnerCardProps> = React.memo(({ item, onDismiss }) => {
  const x = useMotionValue(0);
  const swipedRef = useRef(false);

  const toneClass =
    item.tone === 'success'
      ? 'pinpr-sonner-card--success'
      : item.tone === 'error'
        ? 'pinpr-sonner-card--error'
        : item.tone === 'violet'
          ? 'pinpr-sonner-card--violet'
          : item.tone === 'accent'
            ? 'pinpr-sonner-card--accent'
            : '';

  const hasDescription = Boolean(item.description);

  return (
    <motion.div
      layout
      className={`pinpr-sonner-card ${toneClass}${hasDescription ? ' pinpr-sonner-card--multiline' : ''}`}
      style={{
        x,
        borderRadius: 12,
        touchAction: 'pan-y',
        cursor: 'grab',
      }}
      variants={{
        initial: { opacity: 0, y: 18, scale: 0.96 },
        animate: { opacity: 1, y: 0, scale: 1 },
        exit: () => ({
          opacity: 0,
          scale: 0.95,
          x: swipedRef.current ? 240 : 24,
          transition: { duration: 0.2, ease: SONNER_EASE },
        }),
      }}
      initial="initial"
      animate="animate"
      exit="exit"
      transition={{
        duration: 0.36,
        ease: [0.21, 1.02, 0.73, 1],
        layout: { type: 'spring', duration: 0.32, bounce: 0 },
      }}
      drag="x"
      dragConstraints={{ left: 0, right: 240 }}
      dragElastic={{ left: 0.06, right: 0.4 }}
      dragMomentum={false}
      whileDrag={{ cursor: 'grabbing' }}
      onDragEnd={(_, info) => {
        if (info.offset.x > 64 || info.velocity.x > 300) {
          swipedRef.current = true;
          onDismiss(item.id);
        } else {
          void animate(x, 0, { type: 'spring', stiffness: 500, damping: 35 });
        }
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="pinpr-sonner-leading">
        {item.avatar || item.avatarInitials ? (
          <span className="pinpr-avatar" style={{ width: 22, height: 22, fontSize: 10 }}>
            {item.avatar ? (
              <img src={item.avatar} alt={item.title} />
            ) : (
              item.avatarInitials
            )}
          </span>
        ) : item.tone === 'success' ? (
          <CheckCircle2 size={15} style={{ color: 'var(--pinpr-emerald)' }} />
        ) : item.tone === 'error' ? (
          <AlertCircle size={15} style={{ color: 'var(--pinpr-red)' }} />
        ) : item.tone === 'violet' ? (
          <Wrench size={14} style={{ color: 'var(--pinpr-violet)' }} />
        ) : item.tone === 'accent' ? (
          <MessageSquare size={14} style={{ color: 'var(--pinpr-accent)' }} />
        ) : (
          <Info size={15} style={{ color: 'var(--pinpr-sky)' }} />
        )}
      </div>

      <div className="pinpr-sonner-content">
        <div className="pinpr-sonner-title">{item.title}</div>
        {item.description && (
          <div className="pinpr-sonner-desc">{item.description}</div>
        )}
      </div>

      <div className="pinpr-sonner-actions">
        {item.actionLabel && item.onAction && (
          <button
            type="button"
            className="pinpr-sonner-action-btn"
            onClick={() => {
              item.onAction?.();
              onDismiss(item.id);
            }}
          >
            {item.actionLabel}
          </button>
        )}
        <button
          type="button"
          className="pinpr-sonner-close"
          onClick={() => onDismiss(item.id)}
          title="Dismiss"
          aria-label="Dismiss notification"
        >
          <X size={12} />
        </button>
      </div>
    </motion.div>
  );
});
SonnerCard.displayName = 'SonnerCard';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class PinPrErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : String(error),
    };
  }

  override componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[Calque] Overlay render error:', error, info);
  }

  override render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div className="pinpr-root" data-pinpr-ui="true">
          <div className="pinpr-error-fallback" role="alert">
            <AlertCircle size={15} style={{ color: 'var(--pinpr-red)', flexShrink: 0 }} />
            <span>Calque encountered an error</span>
            <button
              type="button"
              className="pinpr-btn pinpr-btn--secondary pinpr-btn--sm"
              onClick={() => this.setState({ hasError: false, message: '' })}
            >
              Retry
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const DRAG_PIN_THRESHOLD_PX = 10;
const DRAW_MIN_DISTANCE_PX = 8;
const DRAW_FREEHAND_STEP_PX = 3;
const DRAW_FREEHAND_MIN_POINTS = 3;
const DEMO_BROADCAST_CHANNEL = 'pinpr-demo-sync';

function constrainDrawPoint(
  shape: DrawShapeKind,
  start: { x: number; y: number },
  current: { x: number; y: number },
  shiftKey: boolean
): { x: number; y: number } {
  if (!shiftKey) return current;
  const dx = current.x - start.x;
  const dy = current.y - start.y;

  if (shape === 'rect' || shape === 'ellipse') {
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    return {
      x: start.x + (dx >= 0 ? side : -side),
      y: start.y + (dy >= 0 ? side : -side),
    };
  }

  if (shape === 'arrow' || shape === 'line') {
    const len = Math.hypot(dx, dy);
    if (len < 0.001) return current;
    const step = Math.PI / 12; // 15° increments
    const snapped = Math.round(Math.atan2(dy, dx) / step) * step;
    return {
      x: start.x + Math.cos(snapped) * len,
      y: start.y + Math.sin(snapped) * len,
    };
  }

  return current;
}

function computeDrawBadgePoint(
  shape: DrawShapeKind,
  start: { x: number; y: number },
  end: { x: number; y: number },
  points?: Array<{ x: number; y: number }>
): { x: number; y: number } {
  if (shape === 'rect' || shape === 'ellipse') {
    return {
      x: Math.max(start.x, end.x),
      y: Math.min(start.y, end.y),
    };
  }
  if (shape === 'freehand' && points && points.length > 0) {
    const last = points[points.length - 1]!;
    return { x: last.x, y: last.y };
  }
  return { x: end.x, y: end.y };
}

function suppressTrailingHostClick(): void {
  let cleaned = false;
  let timerId: number | null = null;

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    window.removeEventListener('click', blocker, { capture: true });
    if (timerId !== null) {
      window.clearTimeout(timerId);
      timerId = null;
    }
  };

  const blocker = (e: MouseEvent) => {
    if (isEventInsidePinPr(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    cleanup();
  };

  window.addEventListener('click', blocker, { capture: true });
  timerId = window.setTimeout(cleanup, 300);
}

const DETACHED_ANCHOR: ResolvedAnchor = {
  element: null,
  status: 'detached',
  score: 0,
  rect: null,
  pinPoint: null,
  regionRect: null,
};

const AppInner: React.FC<AppProps> = ({
  initialPr,
  initialMatchSource = 'none',
  standalone: standaloneProp,
}) => {
  const standalone = isStandaloneRuntime(standaloneProp);

  // Controllers (stable instances)
  const freezeRef = useRef<FreezeController | null>(null);
  const recorderRef = useRef<ActionRecorder | null>(null);
  const motionRef = useRef<MotionRecorder | null>(null);
  const replayAbortRef = useRef<AbortController | null>(null);
  const replayHighlightTimerRef = useRef<number | null>(null);
  const broadcastRef = useRef<BroadcastChannel | null>(null);
  const fiberCacheRef = useRef<WeakMap<HTMLElement, FiberCacheEntry>>(new WeakMap());
  const resolvedElementCacheRef = useRef<
    Map<string, { el: HTMLElement; status: 'exact' | 'fuzzy'; score: number }>
  >(new Map());
  const fullResolveSigRef = useRef<{
    pins: PinThread[];
    route: string;
    tick: number;
    visible: boolean;
  } | null>(null);
  const lastHoveredElRef = useRef<HTMLElement | null>(null);

  if (!freezeRef.current) freezeRef.current = new FreezeController();
  if (!recorderRef.current) recorderRef.current = new ActionRecorder();
  if (!motionRef.current) motionRef.current = new MotionRecorder();

  // Core state
  const [settings, setSettings] = useState<ExtensionSettings>(DEFAULT_SETTINGS);
  const settingsRef = useRef<ExtensionSettings>(DEFAULT_SETTINGS);
  settingsRef.current = settings;

  const [pr, setPr] = useState<PrRef | null>(
    initialPr ?? (standalone ? DEFAULT_DEMO_PR : null)
  );
  const [pins, setPins] = useState<PinThread[]>([]);
  const [pendingPins, setPendingPins] = useState<PinThread[]>([]);
  const pendingPinsRef = useRef<PinThread[]>([]);
  pendingPinsRef.current = pendingPins;
  const [submittingReview, setSubmittingReview] = useState(false);
  const [reviewPopoverOpen, setReviewPopoverOpen] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewItemErrors, setReviewItemErrors] = useState<Record<string, string>>({});
  const prevPinsRef = useRef<PinThread[] | null>(null);
  const initializedPrKeyRef = useRef<string | null>(null);

  const [syncStatus, setSyncStatus] = useState<SyncState['status']>('idle');
  const [lastSyncedAt, setLastSyncedAt] = useState<string | undefined>(undefined);
  const [syncError, setSyncError] = useState<string | undefined>(undefined);
  const [matchSource, setMatchSource] = useState<SyncState['matchSource']>(initialMatchSource);

  // UI & interaction state
  const [mode, setMode] = useState<OverlayMode>('idle');
  const [frozen, setFrozen] = useState(false);
  const [timeScale, setTimeScaleState] = useState<SlowMoRate>(1);
  const lastSlowRateRef = useRef<SlowMoRate>(0.25);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [pinsVisible, setPinsVisible] = useState(true);
  const [activePinId, setActivePinId] = useState<string | null>(null);
  const [hoveredPinId, setHoveredPinId] = useState<string | null>(null);
  const [draftPin, setDraftPin] = useState<DraftPinState | null>(null);
  const draftIdRef = useRef(0);
  const [pendingMotionClip, setPendingMotionClip] = useState<MotionClip | null>(null);
  const [recordingForDraft, setRecordingForDraft] = useState(false);
  const [recordingStartedAt, setRecordingStartedAt] = useState<number | null>(null);
  const [movingLinearPinId, setMovingLinearPinId] = useState<string | null>(null);

  // Drawing annotations state
  const [drawShape, setDrawShape] = useState<DrawShapeKind>('arrow');
  const [drawColor, setDrawColor] = useState<string>('#FA520F');
  const [drawStrokeWidth, setDrawStrokeWidth] = useState<number>(2.5);
  const [liveDrawing, setLiveDrawing] = useState<ProjectedDrawing | null>(null);
  const drawConfigRef = useRef({
    shape: drawShape,
    color: drawColor,
    strokeWidth: drawStrokeWidth,
  });
  drawConfigRef.current = {
    shape: drawShape,
    color: drawColor,
    strokeWidth: drawStrokeWidth,
  };

  // Drag-to-select region marquee state
  const [dragSelectionRect, setDragSelectionRect] = useState<HighlightRect | null>(null);

  // Hover & Inspector state
  const [pinHoverTarget, setPinHoverTarget] = useState<HoveredTarget | null>(null);
  const [inspectorState, setInspectorState] = useState<{
    element: HTMLElement | null;
    rect: DOMRect | null;
    styles: ElementStyleSnapshot | null;
    reactComponent?: string;
    debugSource?: DebugSourceInfo;
  }>({ element: null, rect: null, styles: null });
  const [lockedInspectEl, setLockedInspectEl] = useState<HTMLElement | null>(null);
  const [altPressed, setAltPressed] = useState(false);

  // Replay state
  const [isReplaying, setIsReplaying] = useState(false);
  const [replayHighlightRect, setReplayHighlightRect] = useState<HighlightRect | null>(null);

  // PR Impact / Diff Lens state
  const [impactSummary, setImpactSummary] = useState<PrImpactSummary | null>(null);
  const [impactMatches, setImpactMatches] = useState<MatchedImpactElement[]>([]);
  const [impactLoading, setImpactLoading] = useState(false);
  const [impactError, setImpactError] = useState<string | undefined>(undefined);
  const [reviewGuide, setReviewGuide] = useState<PrReviewGuide | null>(null);
  const [reviewGuideLoading, setReviewGuideLoading] = useState(false);
  const [reviewGuideError, setReviewGuideError] = useState<string | undefined>(undefined);
  const reviewGuideSeqRef = useRef(0);
  const impactPrKeyRef = useRef<string | null>(null);
  const impactSummaryRef = useRef<PrImpactSummary | null>(null);
  impactSummaryRef.current = impactSummary;
  const impactMatchesRef = useRef<MatchedImpactElement[]>([]);
  impactMatchesRef.current = impactMatches;
  const impactFetchSeqRef = useRef(0);
  const impactScanSeqRef = useRef(0);

  // Route, hash & geometry refresh tick
  const [currentRoute, setCurrentRoute] = useState<string>(() =>
    normalizeRoute(window.location.pathname + window.location.search)
  );
  const [hashTick, setHashTick] = useState(0);
  const handledHashPinIdRef = useRef<string | null>(null);
  const [resolveTick, setResolveTick] = useState(0);
  const [layoutTick, setLayoutTick] = useState(0);

  // PR quick-config card
  const [prConfigOpen, setPrConfigOpen] = useState(false);
  const [prInputText, setPrInputText] = useState('');
  const [prInputError, setPrInputError] = useState<string | null>(null);

  // Sonner-style stacked notifications with hover-to-pause timers
  const [sonners, setSonners] = useState<SonnerItem[]>([]);
  const sonnerIdRef = useRef(0);
  const sonnerPausedRef = useRef(false);
  const sonnerTimersRef = useRef<
    Map<number, { timeoutId: number | null; remainingMs: number; startedAt: number | null }>
  >(new Map());

  const clearSonnerTimer = useCallback((id: number) => {
    const entry = sonnerTimersRef.current.get(id);
    if (entry && entry.timeoutId !== null) {
      window.clearTimeout(entry.timeoutId);
    }
    sonnerTimersRef.current.delete(id);
  }, []);

  const dismissSonner = useCallback(
    (id: number) => {
      clearSonnerTimer(id);
      setSonners((prev) => prev.filter((item) => item.id !== id));
    },
    [clearSonnerTimer]
  );

  const scheduleSonnerTimer = useCallback(
    (id: number, durationMs: number) => {
      const existing = sonnerTimersRef.current.get(id);
      if (existing && existing.timeoutId !== null) {
        window.clearTimeout(existing.timeoutId);
      }
      const timeoutId = window.setTimeout(() => {
        dismissSonner(id);
      }, durationMs);
      sonnerTimersRef.current.set(id, {
        timeoutId,
        remainingMs: durationMs,
        startedAt: getRawPerfNow(),
      });
    },
    [dismissSonner]
  );

  const pauseSonnerTimers = useCallback(() => {
    sonnerPausedRef.current = true;
    const now = getRawPerfNow();
    for (const entry of sonnerTimersRef.current.values()) {
      if (entry.timeoutId !== null) {
        window.clearTimeout(entry.timeoutId);
        entry.timeoutId = null;
      }
      if (entry.startedAt !== null) {
        const elapsed = now - entry.startedAt;
        entry.remainingMs = Math.max(400, entry.remainingMs - elapsed);
        entry.startedAt = null;
      }
    }
  }, []);

  const resumeSonnerTimers = useCallback(() => {
    sonnerPausedRef.current = false;
    for (const [id, entry] of sonnerTimersRef.current.entries()) {
      if (entry.timeoutId === null) {
        scheduleSonnerTimer(id, entry.remainingMs);
      }
    }
  }, [scheduleSonnerTimer]);

  // Reset paused flag if the stack becomes empty while pointer was over it
  useEffect(() => {
    if (sonners.length === 0) {
      sonnerPausedRef.current = false;
    }
  }, [sonners.length]);

  // Clear all pending toast timers on unmount
  useEffect(() => {
    const timers = sonnerTimersRef.current;
    return () => {
      for (const entry of timers.values()) {
        if (entry.timeoutId !== null) {
          window.clearTimeout(entry.timeoutId);
        }
      }
      timers.clear();
    };
  }, []);

  const pushSonner = useCallback(
    (opts: SonnerOptions) => {
      sonnerIdRef.current += 1;
      const id = sonnerIdRef.current;
      const ttlMs = opts.ttlMs ?? 4200;
      const item: SonnerItem = {
        id,
        title: opts.title,
        tone: opts.tone ?? 'info',
        ...(opts.description !== undefined ? { description: opts.description } : {}),
        ...(opts.avatar !== undefined ? { avatar: opts.avatar } : {}),
        ...(opts.avatarInitials !== undefined ? { avatarInitials: opts.avatarInitials } : {}),
        ...(opts.actionLabel !== undefined ? { actionLabel: opts.actionLabel } : {}),
        ...(opts.onAction !== undefined ? { onAction: opts.onAction } : {}),
      };
      setSonners((prev) => {
        if (prev.length >= 4) {
          const evicted = prev.slice(0, prev.length - 3);
          for (const old of evicted) {
            clearSonnerTimer(old.id);
          }
        }
        return [...prev.slice(-3), item];
      });
      if (sonnerPausedRef.current) {
        sonnerTimersRef.current.set(id, {
          timeoutId: null,
          remainingMs: ttlMs,
          startedAt: null,
        });
      } else {
        scheduleSonnerTimer(id, ttlMs);
      }
    },
    [clearSonnerTimer, scheduleSonnerTimer]
  );

  const pushToast = useCallback(
    (message: string, tone: SonnerTone = 'info', ttlMs = 3400) => {
      pushSonner({ title: message, tone, ttlMs });
    },
    [pushSonner]
  );

  // Derive active author name & avatar
  const currentAuthor = useMemo(() => {
    if (pr?.isDemo) return settings.demoPersona;
    return settings.githubUser?.login || settings.demoPersona || 'Reviewer';
  }, [pr?.isDemo, settings.demoPersona, settings.githubUser?.login]);

  const currentAuthorAvatar = useMemo(() => {
    if (pr?.isDemo) return undefined;
    return settings.githubUser?.avatarUrl;
  }, [pr?.isDemo, settings.githubUser?.avatarUrl]);

  // Ref for navigating/opening a pin from notification action buttons without stale closures
  const openPinFromNotificationRef = useRef<(pin: PinThread) => void>(() => {});

  // Apply remote pin updates and emit Sonner notifications + sound chimes for incoming events
  const applyRemotePins = useCallback(
    (targetPr: PrRef, nextPins: PinThread[]) => {
      const key = prKey(targetPr);
      const isInitialForPr = initializedPrKeyRef.current !== key || prevPinsRef.current === null;
      const previous = prevPinsRef.current;

      prevPinsRef.current = nextPins;
      initializedPrKeyRef.current = key;
      setPins(nextPins);

      if (isInitialForPr || !previous) {
        return;
      }

      const prevMap = new Map<string, PinThread>();
      for (const p of previous) {
        prevMap.set(p.id, p);
      }

      const incomingEvents: Array<{
        soundKind: NotificationSoundKind;
        sonner: SonnerOptions;
      }> = [];

      for (const pin of nextPins) {
        const old = prevMap.get(pin.id);
        if (!old) {
          incomingEvents.push({
            soundKind: 'new-pin',
            sonner: {
              title: `New pin by ${pin.author}`,
              description: pin.body.slice(0, 100),
              tone: 'accent',
              avatar: pin.authorAvatar,
              avatarInitials: getInitials(pin.author),
              actionLabel: 'View',
              onAction: () => openPinFromNotificationRef.current(pin),
              ttlMs: 5500,
            },
          });
          continue;
        }

        if (pin.replies.length > old.replies.length) {
          const oldReplyIds = new Set(old.replies.map((r) => r.id));
          const newestReply =
            [...pin.replies].reverse().find((r) => !oldReplyIds.has(r.id)) ??
            pin.replies[pin.replies.length - 1];
          if (newestReply) {
            incomingEvents.push({
              soundKind: 'reply',
              sonner: {
                title: `${newestReply.author} replied`,
                description: newestReply.body.slice(0, 100),
                tone: 'info',
                avatar: newestReply.authorAvatar,
                avatarInitials: getInitials(newestReply.author),
                actionLabel: 'View',
                onAction: () => openPinFromNotificationRef.current(pin),
                ttlMs: 5500,
              },
            });
          }
        }

        if (pin.status !== old.status) {
          if (pin.status === 'fixed') {
            incomingEvents.push({
              soundKind: 'fixed',
              sonner: {
                title: `${pin.fixedBy || 'Collaborator'} marked pin fixed`,
                description: pin.body.slice(0, 90),
                tone: 'violet',
                actionLabel: 'Verify',
                onAction: () => openPinFromNotificationRef.current(pin),
                ttlMs: 5500,
              },
            });
          } else if (pin.status === 'resolved') {
            incomingEvents.push({
              soundKind: 'resolved',
              sonner: {
                title: `${pin.resolvedBy || 'Collaborator'} resolved pin`,
                description: pin.body.slice(0, 90),
                tone: 'success',
                actionLabel: 'View',
                onAction: () => openPinFromNotificationRef.current(pin),
                ttlMs: 5000,
              },
            });
          } else {
            incomingEvents.push({
              soundKind: 'new-pin',
              sonner: {
                title: 'Pin reopened',
                description: pin.body.slice(0, 90),
                tone: 'accent',
                actionLabel: 'View',
                onAction: () => openPinFromNotificationRef.current(pin),
                ttlMs: 5000,
              },
            });
          }
        }
      }

      if (incomingEvents.length > 0) {
        for (const ev of incomingEvents.slice(0, 3)) {
          pushSonner(ev.sonner);
        }
        if (settingsRef.current.soundNotifications && incomingEvents[0]) {
          playPinNotificationSound(incomingEvents[0].soundKind);
        }
      }
    },
    [pushSonner]
  );

  // Load initial settings
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (standalone) {
        const s = await getSettings();
        if (!cancelled) setSettings(s);
      } else {
        const res = await sendRuntimeMessage<{ settings: ExtensionSettings }>({
          type: 'GET_SETTINGS',
        });
        if (!cancelled && res.ok) {
          setSettings(res.settings);
        }
      }
    };
    void load();
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void load();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [standalone]);

  // Initialize ActionRecorder & FreezeController subscriptions
  useEffect(() => {
    const freeze = freezeRef.current!;
    const recorder = recorderRef.current!;
    const unsubFreeze = freeze.onChange((isFrozen) => setFrozen(isFrozen));
    recorder.start();

    return () => {
      unsubFreeze();
      freeze.disable();
      recorder.stop();
      if (motionRef.current?.isRecording()) {
        motionRef.current.stop();
      }
      replayAbortRef.current?.abort();
      if (replayHighlightTimerRef.current !== null) {
        window.clearTimeout(replayHighlightTimerRef.current);
        replayHighlightTimerRef.current = null;
      }
    };
  }, []);

  // Sync transport: BroadcastChannel only for standalone / demo mode
  useEffect(() => {
    if (!(standalone || pr?.isDemo)) return;
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel(DEMO_BROADCAST_CHANNEL);
    broadcastRef.current = channel;

    const onMessage = (event: MessageEvent<BroadcastSyncPayload>) => {
      const data = event.data;
      if (!data || !pr || data.prKey !== prKey(pr)) return;
      if (data.type === 'PINS_UPDATED') {
        applyRemotePins(pr, data.pins);
        setLastSyncedAt(data.lastSyncedAt);
        setSyncStatus('synced');
      } else if (data.type === 'PENDING_UPDATED') {
        setPendingPins(markAsPending(data.pendingPins));
      }
    };

    channel.addEventListener('message', onMessage);
    return () => {
      channel.removeEventListener('message', onMessage);
      channel.close();
      broadcastRef.current = null;
    };
  }, [standalone, pr, applyRemotePins]);

  const broadcastDemoPins = useCallback((targetPr: PrRef, nextPins: PinThread[], syncedAt: string) => {
    try {
      broadcastRef.current?.postMessage({
        type: 'PINS_UPDATED',
        prKey: prKey(targetPr),
        pins: nextPins,
        lastSyncedAt: syncedAt,
      } satisfies BroadcastSyncPayload);
    } catch {
      // Ignore closed channel
    }
  }, []);

  const broadcastDemoPending = useCallback((targetPr: PrRef, nextPending: PinThread[]) => {
    try {
      broadcastRef.current?.postMessage({
        type: 'PENDING_UPDATED',
        prKey: prKey(targetPr),
        pendingPins: markAsPending(nextPending),
      } satisfies BroadcastSyncPayload);
    } catch {
      // Ignore closed channel
    }
  }, []);

  // Sync function (works for both extension background & standalone demo storage)
  const syncNow = useCallback(
    async (targetPr: PrRef | null, opts?: { force?: boolean; silent?: boolean }) => {
      if (!targetPr) {
        prevPinsRef.current = null;
        initializedPrKeyRef.current = null;
        setPins([]);
        setSyncStatus('idle');
        return;
      }

      if (!opts?.silent) {
        setSyncStatus('syncing');
      }
      setSyncError(undefined);

      if (standalone) {
        try {
          const loaded = await getDemoPins(targetPr);
          const now = new Date().toISOString();
          applyRemotePins(targetPr, loaded);
          setLastSyncedAt(now);
          setSyncStatus('synced');
          if (!opts?.silent) {
            pushToast(
              `Synced ${loaded.length} ${loaded.length === 1 ? 'pin' : 'pins'} from Demo PR #${targetPr.prNumber}`,
              'success'
            );
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          setSyncStatus('error');
          setSyncError(msg);
        }
        return;
      }

      const res = await sendRuntimeMessage<{
        pins: PinThread[];
        lastSyncedAt: string;
        notModified?: boolean;
      }>({
        type: 'SYNC_NOW',
        pr: targetPr,
        force: opts?.force,
      });

      if (res.ok) {
        applyRemotePins(targetPr, res.pins);
        setLastSyncedAt(res.lastSyncedAt);
        setSyncStatus('synced');
        if (!opts?.silent) {
          pushToast(
            `Synced ${res.pins.length} ${res.pins.length === 1 ? 'pin' : 'pins'} from PR #${targetPr.prNumber}`,
            'success'
          );
        }
      } else {
        const unauth = isUnauthenticatedError(res.error, res.status);
        setSyncStatus(unauth ? 'unauthenticated' : 'error');
        setSyncError(res.error);
        if (!opts?.silent) {
          const hadCreds = Boolean(
            settingsRef.current.hasGithubToken || settingsRef.current.githubUser
          );
          pushToast(
            unauth
              ? hadCreds
                ? 'GitHub session expired — re-authenticate in Calque Settings'
                : 'GitHub not connected — sign in via Calque Settings'
              : res.error,
            'error',
            4500
          );
        }
      }
    },
    [standalone, applyRemotePins, pushToast]
  );

  // Initial sync + periodic polling while tab is visible
  useEffect(() => {
    if (!pr) return;
    // Reset baseline when switching PRs so initial fetch doesn't spam notifications
    if (initializedPrKeyRef.current !== prKey(pr)) {
      prevPinsRef.current = null;
    }
    void syncNow(pr, { force: true, silent: true });

    if (standalone || pr.isDemo) return;

    const intervalMs = Math.max(4000, settings.pollIntervalMs || 8000);
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void syncNow(pr, { silent: true });
      }
    }, intervalMs);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void syncNow(pr, { silent: true });
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [pr, standalone, settings.pollIntervalMs, syncNow]);

  // Load pending review drafts whenever the active PR changes
  useEffect(() => {
    setReviewPopoverOpen(false);
    if (!pr) {
      setPendingPins([]);
      return;
    }

    if (standalone) {
      setPendingPins(readStandalonePendingPins(pr));
      return;
    }

    let cancelled = false;
    void sendRuntimeMessage<{ pendingPins: PinThread[] }>({
      type: 'GET_PENDING_PINS',
      pr,
    }).then((res) => {
      if (!cancelled && res.ok) {
        setPendingPins(markAsPending(res.pendingPins));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [pr, standalone]);

  // Auto-close the Submit Review sheet if all drafts are cleared/submitted
  useEffect(() => {
    if (pendingPins.length === 0) {
      setReviewPopoverOpen(false);
      setReviewError(null);
      setReviewItemErrors({});
    }
  }, [pendingPins.length]);

  // Listen for Chrome extension background broadcasts & manual PR updates
  useEffect(() => {
    if (standalone || typeof chrome === 'undefined' || !chrome.runtime?.onMessage) return;

    const listener = (message: RuntimeMessage) => {
      if (!message || typeof message !== 'object') return;
      if (message.type === 'BROADCAST_PINS_UPDATED' && pr && prKey(message.pr) === prKey(pr)) {
        applyRemotePins(pr, message.pins);
        setLastSyncedAt(message.lastSyncedAt);
        setSyncStatus('synced');
      } else if (
        message.type === 'BROADCAST_PENDING_UPDATED' &&
        pr &&
        prKey(message.pr) === prKey(pr)
      ) {
        setPendingPins(markAsPending(message.pendingPins));
      } else if (message.type === 'SET_MANUAL_PR' && message.origin === window.location.origin) {
        setPr(message.pr);
        setMatchSource(message.pr ? (message.pr.isDemo ? 'demo' : 'manual') : 'none');
      } else if (
        message.type === 'CONFIRM_LEARNED_REPO' &&
        (!message.origin || message.origin === window.location.origin)
      ) {
        setPr(message.pr);
        setMatchSource('learned');
      }
    };

    chrome.runtime.onMessage.addListener(listener);
    return () => {
      chrome.runtime.onMessage.removeListener(listener);
    };
  }, [standalone, pr, applyRemotePins]);

  // Track SPA route & hash changes via shared recorder subscription
  useEffect(() => {
    const unsubscribe = subscribeToRouteChanges((nextRoute) => {
      setCurrentRoute((prev) => (prev === nextRoute ? prev : nextRoute));
    });

    const onHashChange = () => {
      setHashTick((t) => t + 1);
    };

    window.addEventListener('popstate', onHashChange);
    window.addEventListener('hashchange', onHashChange);

    return () => {
      unsubscribe();
      window.removeEventListener('popstate', onHashChange);
      window.removeEventListener('hashchange', onHashChange);
    };
  }, []);

  // Merge published pins and local pending review drafts for unified DOM resolution & rendering
  const allVisiblePins = useMemo(() => [...pins, ...pendingPins], [pins, pendingPins]);

  // rAF-throttled geometry projection on scroll/resize + debounced structural MutationObserver
  // Disconnected completely when there are no pins (and no active draft drawing) or pins are hidden.
  const shouldTrackPins =
    (allVisiblePins.length > 0 && pinsVisible) || Boolean(draftPin?.anchor.drawing);
  useEffect(() => {
    if (!shouldTrackPins) return;

    let rafId: number | null = null;
    let mutationTimerId: number | null = null;

    const scheduleProject = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        setLayoutTick((t) => t + 1);
      });
    };

    const scheduleFullResolve = () => {
      if (mutationTimerId !== null) {
        window.clearTimeout(mutationTimerId);
      }
      mutationTimerId = window.setTimeout(() => {
        mutationTimerId = null;
        setResolveTick((t) => t + 1);
      }, 300);
    };

    window.addEventListener('scroll', scheduleProject, { capture: true, passive: true });
    window.addEventListener('resize', scheduleProject, { passive: true });

    let observer: MutationObserver | null = null;
    if (typeof MutationObserver !== 'undefined' && document.body) {
      observer = new MutationObserver((mutations) => {
        for (const m of mutations) {
          if (m.type === 'childList' && !isInsidePinPrUi(m.target)) {
            scheduleFullResolve();
            break;
          }
        }
      });
      observer.observe(document.body, {
        childList: true,
        subtree: true,
      });
    }

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (mutationTimerId !== null) window.clearTimeout(mutationTimerId);
      window.removeEventListener('scroll', scheduleProject, { capture: true });
      window.removeEventListener('resize', scheduleProject);
      observer?.disconnect();
    };
  }, [shouldTrackPins]);

  // Resolve pins against live DOM: full 6-tier resolution on pins/route/structural changes,
  // fast geometry-only projection via cached HTMLElements on scroll/resize ticks.
  const { resolvedPins, resolvedMap } = useMemo(() => {
    void layoutTick;
    const prevSig = fullResolveSigRef.current;
    const needsFullResolve =
      !prevSig ||
      prevSig.pins !== allVisiblePins ||
      prevSig.route !== currentRoute ||
      prevSig.tick !== resolveTick ||
      (pinsVisible && !prevSig.visible);

    const map = new Map<string, ResolvedAnchor>();

    if (needsFullResolve) {
      fullResolveSigRef.current = {
        pins: allVisiblePins,
        route: currentRoute,
        tick: resolveTick,
        visible: pinsVisible,
      };
      const nextCache = new Map<
        string,
        { el: HTMLElement; status: 'exact' | 'fuzzy'; score: number }
      >();
      const items: ResolvedPinItem[] = allVisiblePins.map((pin, idx) => {
        const resolved = resolveElementAnchor(pin.anchor, currentRoute);
        if (resolved.element && resolved.status !== 'detached') {
          nextCache.set(pin.id, {
            el: resolved.element,
            status: resolved.status,
            score: resolved.score,
          });
        }
        map.set(pin.id, resolved);
        return { pin, resolved, index: idx + 1 };
      });
      resolvedElementCacheRef.current = nextCache;
      return { resolvedPins: items, resolvedMap: map };
    }

    const cache = resolvedElementCacheRef.current;
    const items: ResolvedPinItem[] = allVisiblePins.map((pin, idx) => {
      const cached = cache.get(pin.id);
      let resolved: ResolvedAnchor;
      if (cached && cached.el.isConnected) {
        resolved = projectResolvedElement(cached.el, pin.anchor, cached.status, cached.score);
      } else {
        if (cached) cache.delete(pin.id);
        resolved = DETACHED_ANCHOR;
      }
      map.set(pin.id, resolved);
      return { pin, resolved, index: idx + 1 };
    });
    return { resolvedPins: items, resolvedMap: map };
  }, [allVisiblePins, currentRoute, resolveTick, layoutTick, pinsVisible]);

  const { openPinsCount, fixedPinsCount } = useMemo(() => {
    let open = 0;
    let fixed = 0;
    for (const p of pins) {
      if (p.status === 'open') open += 1;
      else if (p.status === 'fixed') fixed += 1;
    }
    return { openPinsCount: open, fixedPinsCount: fixed };
  }, [pins]);

  // Compute active hover target (either hovering in pin mode OR hovering an existing pin without region/drawing)
  const effectiveHoverTarget = useMemo<HoveredTarget | null>(() => {
    if (mode === 'pin' && pinHoverTarget) return pinHoverTarget;
    if (hoveredPinId) {
      const res = resolvedMap.get(hoveredPinId);
      const pin = allVisiblePins.find((p) => p.id === hoveredPinId);
      // Region & drawing pins highlight their own region box / SVG shape on hover
      if (res?.rect && pin && !res.regionRect && !res.drawingGeometry) {
        return {
          rect: res.rect,
          label: pin.anchor.reactComponent
            ? `<${pin.anchor.tagName}> · ${pin.anchor.reactComponent}`
            : `<${pin.anchor.tagName}>`,
        };
      }
    }
    return null;
  }, [mode, pinHoverTarget, hoveredPinId, resolvedMap, allVisiblePins]);

  // Project live geometry for an open draft drawing (re-projects on scroll/resize & reflects live color/stroke edits)
  const activeDraftDrawing = useMemo<ProjectedDrawing | null>(() => {
    void layoutTick;
    if (!draftPin?.anchor.drawing) return null;
    if (draftPin.element && draftPin.element.isConnected) {
      const projected = projectResolvedElement(draftPin.element, draftPin.anchor, 'exact', 1);
      if (projected.drawingGeometry) {
        return projected.drawingGeometry;
      }
    }
    if (draftPin.draftDrawing) {
      return {
        ...draftPin.draftDrawing,
        color: draftPin.anchor.drawing.color,
        strokeWidth: draftPin.anchor.drawing.strokeWidth ?? draftPin.draftDrawing.strokeWidth,
      };
    }
    return null;
  }, [draftPin, layoutTick]);

  // Project live viewport position for an open draft pin (tracks scroll/resize)
  const activeDraftPosition = useMemo<{ x: number; y: number }>(() => {
    void layoutTick;
    if (!draftPin) return { x: 0, y: 0 };
    if (draftPin.element && draftPin.element.isConnected) {
      const projected = projectResolvedElement(draftPin.element, draftPin.anchor, 'exact', 1);
      if (projected.drawingGeometry) {
        return projected.drawingGeometry.badge;
      }
      if (projected.regionRect) {
        return {
          x: projected.regionRect.x + projected.regionRect.width,
          y: projected.regionRect.y,
        };
      }
      if (projected.pinPoint) {
        return projected.pinPoint;
      }
    }
    return draftPin.position;
  }, [draftPin, layoutTick]);

  const resolvePageElementAtPoint = useCallback((x: number, y: number): HTMLElement | null => {
    if (typeof document === 'undefined') return null;
    if (typeof document.elementsFromPoint === 'function') {
      try {
        const stack = document.elementsFromPoint(x, y);
        for (const node of stack) {
          if (node instanceof HTMLElement && !isInsidePinPrUi(node)) {
            return node;
          }
          if (node instanceof Element && !isInsidePinPrUi(node) && node.parentElement && !isInsidePinPrUi(node.parentElement)) {
            return node.parentElement;
          }
        }
      } catch {
        // Fallback below
      }
    }
    return document.body;
  }, []);

  const handlePreviewMoveDraftPin = useCallback(
    (point: { x: number; y: number } | null) => {
      if (!point) {
        setPinHoverTarget(null);
        return;
      }
      const el = resolvePageElementAtPoint(point.x, point.y);
      if (!el || el === document.body || el === document.documentElement) {
        setPinHoverTarget(null);
        return;
      }
      const rect = el.getBoundingClientRect();
      const tag = el.tagName.toLowerCase();
      const testId = el.getAttribute('data-testid');
      const cached = fiberCacheRef.current.get(el);
      const label = cached?.reactComponent
        ? `<${tag}> · ${cached.reactComponent}`
        : testId
          ? `<${tag}> [${testId}]`
          : `<${tag}>`;
      setPinHoverTarget({ rect, label });

      if (!fiberCacheRef.current.has(el)) {
        fiberCacheRef.current.set(el, {});
        void queryReactComponentStack(el).then(({ reactComponent, debugSource }) => {
          fiberCacheRef.current.set(el, { reactComponent, debugSource });
        });
      }
    },
    [resolvePageElementAtPoint]
  );

  const handleMoveDraftPin = useCallback(
    (nextX: number, nextY: number) => {
      setPinHoverTarget(null);
      if (!draftPin) return;
      const targetDraftId = draftPin.id;
      const targetEl = resolvePageElementAtPoint(nextX, nextY) ?? draftPin.element;
      if (!targetEl) return;

      // Optimistically update the draft pin position & offsetRatio immediately so there is zero snap-back frame
      const targetRect = targetEl.getBoundingClientRect();
      const optimisticOffsetRatio = {
        x:
          targetRect.width > 0
            ? Math.max(0, Math.min(1, (nextX - targetRect.left) / targetRect.width))
            : 0.5,
        y:
          targetRect.height > 0
            ? Math.max(0, Math.min(1, (nextY - targetRect.top) / targetRect.height))
            : 0.5,
      };
      setDraftPin((prev) =>
        prev && prev.id === targetDraftId
          ? {
              ...prev,
              element: targetEl,
              anchor: { ...prev.anchor, offsetRatio: optimisticOffsetRatio },
              position: { x: nextX, y: nextY },
            }
          : prev
      );

      void (async () => {
        const anchor = await createElementAnchor(targetEl, nextX, nextY);
        const cachedFiber = fiberCacheRef.current.get(targetEl);
        if (cachedFiber?.reactComponent && !anchor.reactComponent) {
          anchor.reactComponent = cachedFiber.reactComponent;
        }
        if (cachedFiber?.debugSource && !anchor.debugSource) {
          anchor.debugSource = cachedFiber.debugSource;
        }
        if (anchor.reactComponent || anchor.debugSource) {
          fiberCacheRef.current.set(targetEl, {
            reactComponent: anchor.reactComponent,
            debugSource: anchor.debugSource,
          });
        }
        const elementStyles = inspectElementStyles(targetEl);
        setDraftPin((prev) => {
          if (!prev || prev.id !== targetDraftId) return prev;
          return {
            ...prev,
            element: targetEl,
            anchor,
            position: { x: nextX, y: nextY },
            context: {
              ...prev.context,
              elementStyles,
            },
          };
        });
      })();
    },
    [draftPin, resolvePageElementAtPoint]
  );

  // Finalize a captured motion clip (used by both manual stop and MotionRecorder onAutoStop)
  const finishMotionRecording = useCallback(
    (clip: MotionClip) => {
      setRecordingStartedAt(null);
      if (recordingForDraft && draftPin) {
        setMode('idle');
        setPendingMotionClip(clip);
        setRecordingForDraft(false);
        pushToast(
          `Attached motion clip (${(clip.durationMs / 1000).toFixed(1)}s · ${clip.droppedFrames} dropped)`,
          'success'
        );
      } else {
        setPendingMotionClip(clip);
        setRecordingForDraft(false);
        setMode('pin');
        pushToast(
          `Captured ${(clip.durationMs / 1000).toFixed(1)}s (${Math.round(clip.avgFps)} fps, ${clip.droppedFrames} jank) — click an element to pin`,
          'success',
          4500
        );
      }
    },
    [recordingForDraft, draftPin, pushToast]
  );

  const finishMotionRecordingRef = useRef(finishMotionRecording);
  finishMotionRecordingRef.current = finishMotionRecording;

  // Stop Motion Recording helper
  const stopMotionRecording = useCallback(() => {
    const recorder = motionRef.current;
    if (!recorder || !recorder.isRecording()) return;

    const clip = recorder.stop();
    finishMotionRecording(clip);
  }, [finishMotionRecording]);

  const startMotionRecording = useCallback(
    (forDraft = false) => {
      const recorder = motionRef.current;
      if (!recorder) return;

      if (freezeRef.current?.isFrozen()) {
        freezeRef.current.disable();
      }
      setActivePinId(null);
      setPrConfigOpen(false);
      setReviewPopoverOpen(false);
      setPinHoverTarget(null);
      setDragSelectionRect(null);
      setLiveDrawing(null);
      setInspectorState({ element: null, rect: null, styles: null });

      const trackedEl = forDraft && draftPin ? draftPin.element : null;
      setRecordingForDraft(forDraft);
      setRecordingStartedAt(getRawPerfNow());
      setMode('recording');
      recorder.start(trackedEl, (clip) => {
        finishMotionRecordingRef.current(clip);
      });
      pushToast('Recording motion & frame timing… interact with the UI, then press R or Stop.', 'info');
    },
    [draftPin, pushToast]
  );

  // Track Alt key & scroll/resize geometry updates while in inspect mode
  useEffect(() => {
    if (mode !== 'inspect') {
      setAltPressed(false);
      setLockedInspectEl(null);
      return;
    }

    let inspectRaf: number | null = null;
    const scheduleInspectLayout = () => {
      if (inspectRaf !== null) return;
      inspectRaf = window.requestAnimationFrame(() => {
        inspectRaf = null;
        setLayoutTick((t) => t + 1);
      });
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Alt') setAltPressed(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Alt') setAltPressed(false);
    };
    const onBlur = () => {
      setAltPressed(false);
    };

    window.addEventListener('keydown', onKeyDown, { capture: true });
    window.addEventListener('keyup', onKeyUp, { capture: true });
    window.addEventListener('blur', onBlur);
    window.addEventListener('scroll', scheduleInspectLayout, { capture: true, passive: true });
    window.addEventListener('resize', scheduleInspectLayout, { passive: true });
    return () => {
      if (inspectRaf !== null) window.cancelAnimationFrame(inspectRaf);
      window.removeEventListener('keydown', onKeyDown, { capture: true });
      window.removeEventListener('keyup', onKeyUp, { capture: true });
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('scroll', scheduleInspectLayout, { capture: true });
      window.removeEventListener('resize', scheduleInspectLayout);
    };
  }, [mode]);

  // Clear lockedInspectEl if its DOM node disconnects
  useEffect(() => {
    if (lockedInspectEl && !lockedInspectEl.isConnected) {
      setLockedInspectEl(null);
    }
  }, [lockedInspectEl, layoutTick, resolveTick, currentRoute]);

  // Shared pin anchor capture pipeline (used by both Pin mode click/drag and PR Impact "Pin this change")
  const capturePinForElement = useCallback(
    (
      targetEl: HTMLElement,
      anchorX: number,
      anchorY: number,
      regionRect?: { left: number; top: number; width: number; height: number }
    ) => {
      const recentSteps = recorderRef.current?.getRecentSteps(6) ?? [];

      void (async () => {
        const anchor = await createElementAnchor(targetEl, anchorX, anchorY, regionRect);
        const cachedFiber = fiberCacheRef.current.get(targetEl);
        if (cachedFiber?.reactComponent && !anchor.reactComponent) {
          anchor.reactComponent = cachedFiber.reactComponent;
        }
        if (cachedFiber?.debugSource && !anchor.debugSource) {
          anchor.debugSource = cachedFiber.debugSource;
        }
        if (anchor.reactComponent || anchor.debugSource) {
          fiberCacheRef.current.set(targetEl, {
            reactComponent: anchor.reactComponent,
            debugSource: anchor.debugSource,
          });
        }

        const elementStyles = inspectElementStyles(targetEl);
        const commitSha = readPageCommitSha();
        const context: PinContext = {
          url: window.location.href,
          route: normalizeRoute(window.location.pathname + window.location.search),
          viewport: {
            width: window.innerWidth,
            height: window.innerHeight,
            dpr: window.devicePixelRatio || 1,
          },
          colorScheme: detectColorScheme(),
          userAgent: navigator.userAgent,
          elementStyles,
        };
        if (commitSha) {
          context.commitSha = commitSha;
        }

        if (freezeRef.current?.isFrozen()) {
          freezeRef.current.disable();
        }

        setPinHoverTarget(null);
        setDragSelectionRect(null);
        setActivePinId(null);
        setPrConfigOpen(false);
        setReviewPopoverOpen(false);
        setMode('idle');
        draftIdRef.current += 1;
        setDraftPin({
          id: draftIdRef.current,
          element: targetEl,
          anchor,
          context,
          position: { x: anchorX, y: anchorY },
          recentSteps,
        });
      })();
    },
    []
  );

  // Invalidate cached PR impact summary when the active PR changes
  useEffect(() => {
    const nextKey = pr ? prKey(pr) : null;
    if (impactPrKeyRef.current !== null && impactPrKeyRef.current !== nextKey) {
      impactPrKeyRef.current = null;
      reviewGuideSeqRef.current += 1;
      setImpactSummary(null);
      setImpactMatches([]);
      setImpactError(undefined);
      setReviewGuide(null);
      setReviewGuideError(undefined);
      setReviewGuideLoading(false);
    }
  }, [pr]);

  // Fetch PR impact summary (demo mock in standalone/demo mode, GitHub PR files via background worker otherwise)
  const fetchPrImpact = useCallback(
    async (targetPr: PrRef | null, force = false) => {
      const effectivePr = targetPr ?? (standalone ? DEFAULT_DEMO_PR : null);
      if (!effectivePr) {
        impactPrKeyRef.current = null;
        setImpactSummary(null);
        setImpactMatches([]);
        setImpactLoading(false);
        setImpactError(
          'No PR linked to this page. Click "Link PR" in the toolbar to inspect changed files.'
        );
        return;
      }

      const key = prKey(effectivePr);
      if (!force && impactSummaryRef.current && impactPrKeyRef.current === key) {
        return;
      }

      impactFetchSeqRef.current += 1;
      const seq = impactFetchSeqRef.current;

      if (standalone || effectivePr.isDemo) {
        const demoSummary = buildDemoPrImpact(effectivePr);
        if (impactFetchSeqRef.current !== seq) return;
        impactPrKeyRef.current = key;
        setImpactSummary(demoSummary);
        setImpactError(undefined);
        setImpactLoading(false);
        return;
      }

      setImpactLoading(true);
      setImpactError(undefined);

      const res = await sendRuntimeMessage<{ impact: PrImpactSummary }>({
        type: 'FETCH_PR_FILES',
        pr: effectivePr,
        ...(force ? { force: true } : {}),
      });

      if (impactFetchSeqRef.current !== seq) return;

      setImpactLoading(false);
      if (res.ok && res.impact) {
        impactPrKeyRef.current = key;
        setImpactSummary(res.impact);
        setImpactError(undefined);
        if (force) {
          reviewGuideSeqRef.current += 1;
          setReviewGuide(null);
          setReviewGuideError(undefined);
          setReviewGuideLoading(false);
        }
      } else {
        setImpactError(res.ok ? 'Empty PR impact response.' : res.error);
      }
    },
    [standalone]
  );

  // Trigger PR impact fetch when entering impact mode
  useEffect(() => {
    if (mode !== 'impact') return;
    void fetchPrImpact(pr, false);
  }, [mode, pr, fetchPrImpact]);

  // Scan page for PR impact signals on route / structural DOM mutations + fast rAF scroll/resize projection
  useEffect(() => {
    if (mode !== 'impact' || !impactSummary) {
      return;
    }

    let cancelled = false;
    let mutationTimerId: number | null = null;
    let rafId: number | null = null;

    const runScan = () => {
      impactScanSeqRef.current += 1;
      const seq = impactScanSeqRef.current;
      void scanPageForPrImpact(impactSummary, currentRoute).then((nextMatches) => {
        if (cancelled || impactScanSeqRef.current !== seq) return;
        impactMatchesRef.current = nextMatches;
        setImpactMatches(nextMatches);
      });
    };

    const scheduleScan = () => {
      if (mutationTimerId !== null) {
        window.clearTimeout(mutationTimerId);
      }
      mutationTimerId = window.setTimeout(() => {
        mutationTimerId = null;
        runScan();
      }, 260);
    };

    const scheduleProject = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        if (cancelled) return;
        const current = impactMatchesRef.current;
        if (current.length === 0) return;
        const projected = projectImpactElements(current);
        impactMatchesRef.current = projected;
        setImpactMatches(projected);
      });
    };

    runScan();

    window.addEventListener('scroll', scheduleProject, { capture: true, passive: true });
    window.addEventListener('resize', scheduleProject, { passive: true });

    let observer: MutationObserver | null = null;
    if (typeof MutationObserver !== 'undefined' && document.body) {
      observer = new MutationObserver((mutations) => {
        for (const m of mutations) {
          if (m.type === 'childList' && !isInsidePinPrUi(m.target)) {
            scheduleScan();
            break;
          }
        }
      });
      observer.observe(document.body, {
        childList: true,
        subtree: true,
      });
    }

    return () => {
      cancelled = true;
      if (mutationTimerId !== null) window.clearTimeout(mutationTimerId);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', scheduleProject, { capture: true });
      window.removeEventListener('resize', scheduleProject);
      observer?.disconnect();
    };
  }, [mode, impactSummary, currentRoute]);

  // Pin mode (click & drag-to-select region) & Inspector mode (hover, Alt ruler, click-to-lock)
  useEffect(() => {
    lastHoveredElRef.current = null;
    if (mode !== 'pin' && mode !== 'inspect') {
      setPinHoverTarget(null);
      setDragSelectionRect(null);
      setInspectorState({ element: null, rect: null, styles: null });
      return;
    }

    let hoverRaf: number | null = null;
    let dragRaf: number | null = null;
    let pendingDragRect: HighlightRect | null = null;
    let lastClientX = 0;
    let lastClientY = 0;

    let dragState: {
      active: boolean;
      startX: number;
      startY: number;
      startTarget: HTMLElement | null;
      isMarquee: boolean;
    } | null = null;

    const resolveTargetUnderCursor = (x: number, y: number): HTMLElement | null => {
      const el = document.elementFromPoint(x, y);
      if (!(el instanceof HTMLElement)) return null;
      if (isInsidePinPrUi(el) || el.id === PINPR_HOST_ID) return null;
      return el;
    };

    const finalizePinCapture = capturePinForElement;

    const scheduleDragSelectionRect = (rect: HighlightRect | null) => {
      pendingDragRect = rect;
      if (dragRaf !== null) return;
      dragRaf = window.requestAnimationFrame(() => {
        dragRaf = null;
        setDragSelectionRect(pendingDragRect);
      });
    };

    const onPointerDown = (e: PointerEvent) => {
      if (mode !== 'pin') return;
      if (e.button !== 0) return;
      if (isEventInsidePinPr(e)) return;

      e.preventDefault();
      e.stopPropagation();

      const startTarget =
        (e.target instanceof HTMLElement && !isInsidePinPrUi(e.target)
          ? e.target
          : resolveTargetUnderCursor(e.clientX, e.clientY)) ?? null;

      dragState = {
        active: true,
        startX: e.clientX,
        startY: e.clientY,
        startTarget,
        isMarquee: false,
      };
    };

    const onPointerMove = (e: PointerEvent) => {
      if (mode === 'inspect') {
        setAltPressed(e.altKey);
      }

      if (mode === 'pin' && dragState?.active) {
        const dx = e.clientX - dragState.startX;
        const dy = e.clientY - dragState.startY;
        if (Math.hypot(dx, dy) >= DRAG_PIN_THRESHOLD_PX) {
          if (!dragState.isMarquee) {
            dragState.isMarquee = true;
            lastHoveredElRef.current = null;
            setPinHoverTarget(null);
          }
          scheduleDragSelectionRect({
            x: Math.min(dragState.startX, e.clientX),
            y: Math.min(dragState.startY, e.clientY),
            width: Math.abs(dx),
            height: Math.abs(dy),
          });
        } else if (dragState.isMarquee) {
          dragState.isMarquee = false;
          scheduleDragSelectionRect(null);
        }
        return;
      }

      if (isEventInsidePinPr(e)) {
        if (lastHoveredElRef.current !== null) {
          lastHoveredElRef.current = null;
          setPinHoverTarget(null);
          setInspectorState({ element: null, rect: null, styles: null });
        }
        return;
      }

      lastClientX = e.clientX;
      lastClientY = e.clientY;
      if (hoverRaf !== null) return;
      hoverRaf = window.requestAnimationFrame(() => {
        hoverRaf = null;
        const el = resolveTargetUnderCursor(lastClientX, lastClientY);
        if (!el) {
          if (lastHoveredElRef.current !== null) {
            lastHoveredElRef.current = null;
            setPinHoverTarget(null);
            setInspectorState({ element: null, rect: null, styles: null });
          }
          return;
        }
        if (el === lastHoveredElRef.current) {
          return;
        }
        lastHoveredElRef.current = el;

        const rect = el.getBoundingClientRect();
        const tag = el.tagName.toLowerCase();

        if (mode === 'pin') {
          const testId = el.getAttribute('data-testid');
          const cached = fiberCacheRef.current.get(el);
          const label = cached?.reactComponent
            ? `<${tag}> · ${cached.reactComponent}`
            : testId
              ? `<${tag}> [${testId}]`
              : `<${tag}>`;
          setPinHoverTarget({ rect, label });

          if (!fiberCacheRef.current.has(el)) {
            fiberCacheRef.current.set(el, {});
            void queryReactComponentStack(el).then(({ reactComponent, debugSource }) => {
              fiberCacheRef.current.set(el, { reactComponent, debugSource });
            });
          }
        } else if (mode === 'inspect') {
          const styles = inspectElementStyles(el);
          const cached = fiberCacheRef.current.get(el);
          setInspectorState({
            element: el,
            rect,
            styles,
            reactComponent: cached?.reactComponent,
            debugSource: cached?.debugSource,
          });

          if (!fiberCacheRef.current.has(el)) {
            fiberCacheRef.current.set(el, {});
            void queryReactComponentStack(el).then(({ reactComponent, debugSource }) => {
              fiberCacheRef.current.set(el, { reactComponent, debugSource });
              setInspectorState((prev) =>
                prev.element === el ? { ...prev, reactComponent, debugSource } : prev
              );
            });
          }
        }
      });
    };

    const onPointerUp = (e: PointerEvent) => {
      if (mode !== 'pin' || !dragState?.active) return;
      const finished = dragState;
      dragState = null;

      e.preventDefault();
      e.stopPropagation();

      if (dragRaf !== null) {
        window.cancelAnimationFrame(dragRaf);
        dragRaf = null;
      }
      pendingDragRect = null;

      const dx = e.clientX - finished.startX;
      const dy = e.clientY - finished.startY;
      const dist = Math.hypot(dx, dy);

      setDragSelectionRect(null);

      if (dist >= DRAG_PIN_THRESHOLD_PX) {
        const marqueeRect = {
          left: Math.min(finished.startX, e.clientX),
          top: Math.min(finished.startY, e.clientY),
          width: Math.abs(dx),
          height: Math.abs(dy),
        };
        const containerEl = findEnclosingContainerForMarquee(
          marqueeRect,
          resolveTargetUnderCursor,
          finished.startTarget
        );
        finalizePinCapture(
          containerEl,
          marqueeRect.left + marqueeRect.width,
          marqueeRect.top,
          marqueeRect
        );
      } else {
        const targetEl =
          finished.startTarget ?? resolveTargetUnderCursor(e.clientX, e.clientY);
        if (targetEl) {
          finalizePinCapture(targetEl, e.clientX, e.clientY);
        }
      }
    };

    const onPointerCancel = () => {
      if (dragRaf !== null) {
        window.cancelAnimationFrame(dragRaf);
        dragRaf = null;
      }
      pendingDragRect = null;
      if (dragState?.active) {
        dragState = null;
        setDragSelectionRect(null);
      }
    };

    const onWindowClickCapture = (e: MouseEvent) => {
      if (isEventInsidePinPr(e)) return;

      if (mode === 'pin') {
        // Pointerdown/pointerup already captured the pin — always block page clicks in pin mode
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        return;
      }

      if (mode === 'inspect') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();

        const targetEl =
          (e.target instanceof HTMLElement && !isInsidePinPrUi(e.target)
            ? e.target
            : resolveTargetUnderCursor(e.clientX, e.clientY)) ?? null;
        if (!targetEl) return;

        setLockedInspectEl((prev) => (prev === targetEl ? null : targetEl));
      }
    };

    window.addEventListener('pointerdown', onPointerDown, { capture: true });
    window.addEventListener('pointermove', onPointerMove, { capture: true, passive: true });
    window.addEventListener('pointerup', onPointerUp, { capture: true });
    window.addEventListener('pointercancel', onPointerCancel, { capture: true });
    window.addEventListener('click', onWindowClickCapture, { capture: true });

    const prevCursor = document.body?.style.cursor ?? '';
    if (document.body) {
      document.body.style.cursor = mode === 'pin' ? 'crosshair' : 'default';
    }

    return () => {
      lastHoveredElRef.current = null;
      if (hoverRaf !== null) window.cancelAnimationFrame(hoverRaf);
      if (dragRaf !== null) window.cancelAnimationFrame(dragRaf);
      window.removeEventListener('pointerdown', onPointerDown, { capture: true });
      window.removeEventListener('pointermove', onPointerMove, { capture: true });
      window.removeEventListener('pointerup', onPointerUp, { capture: true });
      window.removeEventListener('pointercancel', onPointerCancel, { capture: true });
      window.removeEventListener('click', onWindowClickCapture, { capture: true });
      if (document.body) {
        document.body.style.cursor = prevCursor;
      }
    };
  }, [mode, capturePinForElement]);

  // Interactive Drawing Capture mode (rect, ellipse, arrow, line, freehand)
  useEffect(() => {
    if (mode !== 'draw') {
      setLiveDrawing(null);
      return;
    }

    let drawRaf: number | null = null;
    let pendingLive: ProjectedDrawing | null = null;

    let activeDrag: {
      shape: DrawShapeKind;
      color: string;
      strokeWidth: number;
      start: { x: number; y: number };
      points: Array<{ x: number; y: number }>;
    } | null = null;

    const scheduleLiveDrawing = (geom: ProjectedDrawing | null) => {
      pendingLive = geom;
      if (drawRaf !== null) return;
      drawRaf = window.requestAnimationFrame(() => {
        drawRaf = null;
        setLiveDrawing(pendingLive);
      });
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      if (isEventInsidePinPr(e)) return;

      e.preventDefault();
      e.stopPropagation();

      const { shape, color, strokeWidth } = drawConfigRef.current;
      const start = { x: e.clientX, y: e.clientY };
      activeDrag = {
        shape,
        color,
        strokeWidth,
        start,
        points: [start],
      };

      setActivePinId(null);
      setPrConfigOpen(false);
      setDraftPin(null);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!activeDrag) return;
      const raw = { x: e.clientX, y: e.clientY };
      const end = constrainDrawPoint(activeDrag.shape, activeDrag.start, raw, e.shiftKey);

      if (activeDrag.shape === 'freehand') {
        const last = activeDrag.points[activeDrag.points.length - 1];
        if (!last || Math.hypot(end.x - last.x, end.y - last.y) >= DRAW_FREEHAND_STEP_PX) {
          activeDrag.points.push(end);
        }
      }

      const dist = Math.hypot(end.x - activeDrag.start.x, end.y - activeDrag.start.y);
      if (dist >= 4 || activeDrag.points.length >= 2) {
        const pointsCopy =
          activeDrag.shape === 'freehand' ? [...activeDrag.points] : undefined;
        scheduleLiveDrawing({
          shape: activeDrag.shape,
          color: activeDrag.color,
          strokeWidth: activeDrag.strokeWidth,
          start: activeDrag.start,
          end,
          ...(pointsCopy ? { points: pointsCopy } : {}),
          badge: computeDrawBadgePoint(activeDrag.shape, activeDrag.start, end, pointsCopy),
        });
      }
    };

    const cancelActiveDrag = () => {
      if (drawRaf !== null) {
        window.cancelAnimationFrame(drawRaf);
        drawRaf = null;
      }
      pendingLive = null;
      activeDrag = null;
      setLiveDrawing(null);
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!activeDrag) return;
      const finished = activeDrag;
      activeDrag = null;

      e.preventDefault();
      e.stopPropagation();
      suppressTrailingHostClick();

      if (drawRaf !== null) {
        window.cancelAnimationFrame(drawRaf);
        drawRaf = null;
      }
      pendingLive = null;
      setLiveDrawing(null);

      const rawEnd = { x: e.clientX, y: e.clientY };
      const end = constrainDrawPoint(finished.shape, finished.start, rawEnd, e.shiftKey);

      if (finished.shape === 'freehand') {
        const last = finished.points[finished.points.length - 1];
        if (!last || Math.hypot(end.x - last.x, end.y - last.y) >= 1) {
          finished.points.push(end);
        }
      }

      const dist = Math.hypot(end.x - finished.start.x, end.y - finished.start.y);
      const meetsMinSize =
        finished.shape === 'freehand'
          ? finished.points.length >= DRAW_FREEHAND_MIN_POINTS
          : dist >= DRAW_MIN_DISTANCE_PX;

      if (!meetsMinSize) return;

      const rawPoints = finished.shape === 'freehand' ? [...finished.points] : undefined;
      const { anchor, element } = createAnchorForDrawing(
        finished.start,
        end,
        finished.shape,
        finished.color,
        finished.strokeWidth,
        rawPoints
      );

      if (element) {
        const cachedFiber = fiberCacheRef.current.get(element);
        if (cachedFiber?.reactComponent && !anchor.reactComponent) {
          anchor.reactComponent = cachedFiber.reactComponent;
        }
        if (cachedFiber?.debugSource && !anchor.debugSource) {
          anchor.debugSource = cachedFiber.debugSource;
        }
      }

      const recentSteps = recorderRef.current?.getRecentSteps(6) ?? [];
      const elementStyles = element ? inspectElementStyles(element) : undefined;
      const commitSha = readPageCommitSha();
      const context: PinContext = {
        url: window.location.href,
        route: normalizeRoute(window.location.pathname + window.location.search),
        viewport: {
          width: window.innerWidth,
          height: window.innerHeight,
          dpr: window.devicePixelRatio || 1,
        },
        colorScheme: detectColorScheme(),
        userAgent: navigator.userAgent,
        ...(elementStyles ? { elementStyles } : {}),
        ...(commitSha ? { commitSha } : {}),
      };

      const projectedGeom =
        element && element.isConnected
          ? projectResolvedElement(element, anchor, 'exact', 1).drawingGeometry
          : undefined;
      const fallbackBadge = computeDrawBadgePoint(
        finished.shape,
        finished.start,
        end,
        rawPoints
      );
      const draftDrawing: ProjectedDrawing = projectedGeom ?? {
        shape: finished.shape,
        color: finished.color,
        strokeWidth: finished.strokeWidth,
        start: finished.start,
        end,
        ...(rawPoints ? { points: rawPoints } : {}),
        badge: fallbackBadge,
      };

      if (freezeRef.current?.isFrozen()) {
        freezeRef.current.disable();
      }

      draftIdRef.current += 1;
      const createdDraftId = draftIdRef.current;

      setActivePinId(null);
      setPrConfigOpen(false);
      setReviewPopoverOpen(false);
      setMode('idle');
      setDraftPin({
        id: createdDraftId,
        element,
        anchor,
        context,
        position: draftDrawing.badge,
        recentSteps,
        draftDrawing,
      });

      // Async React Fiber enrichment for drawn anchor element if not yet cached
      if (element && (!anchor.reactComponent || !anchor.debugSource)) {
        void queryReactComponentStack(element).then(({ reactComponent, debugSource }) => {
          if (!reactComponent && !debugSource) return;
          fiberCacheRef.current.set(element, { reactComponent, debugSource });
          setDraftPin((prev) => {
            if (!prev || prev.id !== createdDraftId) return prev;
            return {
              ...prev,
              anchor: {
                ...prev.anchor,
                ...(reactComponent && !prev.anchor.reactComponent ? { reactComponent } : {}),
                ...(debugSource && !prev.anchor.debugSource ? { debugSource } : {}),
              },
            };
          });
        });
      }
    };

    const onWindowClickCapture = (e: MouseEvent) => {
      if (isEventInsidePinPr(e)) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
    };

    window.addEventListener('pointerdown', onPointerDown, { capture: true });
    window.addEventListener('pointermove', onPointerMove, { capture: true, passive: true });
    window.addEventListener('pointerup', onPointerUp, { capture: true });
    window.addEventListener('pointercancel', cancelActiveDrag, { capture: true });
    window.addEventListener('click', onWindowClickCapture, { capture: true });

    const prevCursor = document.body?.style.cursor ?? '';
    const prevUserSelect = document.body?.style.userSelect ?? '';
    if (document.body) {
      document.body.style.cursor = 'crosshair';
      document.body.style.userSelect = 'none';
    }

    return () => {
      if (drawRaf !== null) window.cancelAnimationFrame(drawRaf);
      window.removeEventListener('pointerdown', onPointerDown, { capture: true });
      window.removeEventListener('pointermove', onPointerMove, { capture: true });
      window.removeEventListener('pointerup', onPointerUp, { capture: true });
      window.removeEventListener('pointercancel', cancelActiveDrag, { capture: true });
      window.removeEventListener('click', onWindowClickCapture, { capture: true });
      if (document.body) {
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevUserSelect;
      }
    };
  }, [mode]);

  // Compute live Inspector locked rect & Alt distance measurements
  const {
    effectiveInspectorEl,
    effectiveInspectorRect,
    effectiveInspectorStyles,
    effectiveInspectorComponent,
    effectiveInspectorDebugSource,
    lockedInspectorRect,
    distanceMeasurement,
  } = useMemo(() => {
    void layoutTick;
    if (mode !== 'inspect') {
      return {
        effectiveInspectorEl: null as HTMLElement | null,
        effectiveInspectorRect: null as DOMRect | null,
        effectiveInspectorStyles: null as ElementStyleSnapshot | null,
        effectiveInspectorComponent: undefined as string | undefined,
        effectiveInspectorDebugSource: undefined as DebugSourceInfo | undefined,
        lockedInspectorRect: null as DOMRect | null,
        distanceMeasurement: null as DistanceMeasurement | null,
      };
    }

    const validLocked =
      lockedInspectEl && lockedInspectEl.isConnected ? lockedInspectEl : null;
    const lockedRect = validLocked ? validLocked.getBoundingClientRect() : null;

    const hoveredEl =
      inspectorState.element && inspectorState.element.isConnected
        ? inspectorState.element
        : null;

    let hudEl = hoveredEl;
    let hudRect = hoveredEl ? hoveredEl.getBoundingClientRect() : null;
    let hudStyles = hoveredEl ? inspectorState.styles : null;
    let hudComp = hoveredEl ? inspectorState.reactComponent : undefined;
    let hudSource = hoveredEl ? inspectorState.debugSource : undefined;

    // If cursor moved off page (e.g. towards the HUD IDE link) while an element is locked, keep showing the locked HUD
    if (!hudEl && validLocked && lockedRect) {
      const cached = fiberCacheRef.current.get(validLocked);
      hudEl = validLocked;
      hudRect = lockedRect;
      hudStyles = inspectElementStyles(validLocked);
      hudComp = cached?.reactComponent;
      hudSource = cached?.debugSource;
    }

    let measurement: DistanceMeasurement | null = null;
    if (altPressed) {
      const primary = validLocked ?? hoveredEl;
      const compare = validLocked ? hoveredEl : null;
      if (primary) {
        measurement = measureElementDistances(primary, compare);
      }
    }

    return {
      effectiveInspectorEl: hudEl,
      effectiveInspectorRect: hudRect,
      effectiveInspectorStyles: hudStyles,
      effectiveInspectorComponent: hudComp,
      effectiveInspectorDebugSource: hudSource,
      lockedInspectorRect: lockedRect,
      distanceMeasurement: measurement,
    };
  }, [mode, layoutTick, lockedInspectEl, inspectorState, altPressed]);

  // Global keyboard shortcuts (registered once on mount so it runs before FreezeController on Escape)
  const keydownHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keydownHandlerRef.current = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      if (mode === 'recording') {
        e.preventDefault();
        stopMotionRecording();
        return;
      }
      if (frozen) {
        e.preventDefault();
        e.stopPropagation();
        freezeRef.current?.disable();
        return;
      }
      if (lockedInspectEl) {
        e.preventDefault();
        setLockedInspectEl(null);
        return;
      }
      if (draftPin) {
        e.preventDefault();
        setDraftPin(null);
        setPendingMotionClip(null);
        return;
      }
      if (activePinId) {
        e.preventDefault();
        setActivePinId(null);
        return;
      }
      if (reviewPopoverOpen) {
        e.preventDefault();
        setReviewPopoverOpen(false);
        return;
      }
      if (prConfigOpen) {
        e.preventDefault();
        setPrConfigOpen(false);
        return;
      }
      if (mode !== 'idle') {
        e.preventDefault();
        setMode('idle');
        return;
      }
      if (inboxOpen) {
        e.preventDefault();
        setInboxOpen(false);
        return;
      }
      return;
    }

    if (isEditableTarget(e)) return;

    // Alt+F -> Toggle Freeze Mode (works on macOS where Option+F yields 'ƒ')
    if (e.altKey && !e.metaKey && !e.ctrlKey && (e.code === 'KeyF' || e.key.toLowerCase() === 'f')) {
      e.preventDefault();
      const nextFrozen = freezeRef.current?.toggle() ?? false;
      if (nextFrozen) {
        setMode('pin');
        pushToast('UI frozen — click any open menu or hover state to pin', 'info');
      }
      return;
    }

    if (e.metaKey || e.ctrlKey || e.altKey) return;

    const key = e.key.toLowerCase();
    if (key === 'c') {
      e.preventDefault();
      setMode((m) => (m === 'pin' ? 'idle' : 'pin'));
    } else if (key === 'a') {
      e.preventDefault();
      setMode((m) => (m === 'draw' ? 'idle' : 'draw'));
    } else if (key === 's') {
      e.preventDefault();
      if (e.shiftKey) {
        const order: SlowMoRate[] = [1, 0.5, 0.25, 0.1];
        const nextIdx = (order.indexOf(timeScale) + 1) % order.length;
        applyTimeScale(order[nextIdx] ?? 1);
      } else {
        toggleSlowMo();
      }
    } else if (key === 'r') {
      e.preventDefault();
      if (mode === 'recording') {
        stopMotionRecording();
      } else {
        startMotionRecording(false);
      }
    } else if (key === 'i') {
      e.preventDefault();
      setMode((m) => (m === 'inspect' ? 'idle' : 'inspect'));
    } else if (key === 'd') {
      e.preventDefault();
      setMode((m) => (m === 'impact' ? 'idle' : 'impact'));
    } else if (key === 'b') {
      e.preventDefault();
      setInboxOpen((o) => !o);
    } else if (key === 'h') {
      e.preventDefault();
      setPinsVisible((v) => !v);
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => keydownHandlerRef.current(e);
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, []);

  // ==================== Pin CRUD & Pending Review Batch handlers ====================

  const handleCreatePin = useCallback(
    async (payload: CreatePinPayload, delivery: ReviewSubmissionMode = 'batch') => {
      if (!draftPin) return;
      const targetPr = pr ?? DEFAULT_DEMO_PR;
      if (!pr) {
        setPr(targetPr);
      }

      const now = new Date().toISOString();
      const newPin: PinThread = {
        id: generateId(),
        pr: targetPr,
        status: 'open',
        category: payload.category,
        author: currentAuthor,
        ...(currentAuthorAvatar ? { authorAvatar: currentAuthorAvatar } : {}),
        createdAt: now,
        updatedAt: now,
        body: payload.body,
        replies: [],
        anchor: draftPin.anchor,
        context: draftPin.context,
        ...(payload.replaySteps ? { replaySteps: payload.replaySteps } : {}),
        ...(payload.motionClip ? { motionClip: payload.motionClip } : {}),
      };

      setDraftPin(null);
      setPendingMotionClip(null);

      // Pending Review Batch Mode: stage locally with zero GitHub API calls
      if (delivery === 'batch') {
        const stagedPin: PinThread = { ...newPin, isPending: true };
        const optimisticCount = pendingPinsRef.current.length + 1;
        setPendingPins((prev) => [...prev, stagedPin]);

        if (standalone) {
          const current = readStandalonePendingPins(targetPr);
          const nextPending = [...current, stagedPin];
          writeStandalonePendingPins(targetPr, nextPending);
          setPendingPins(nextPending);
          broadcastDemoPending(targetPr, nextPending);
          pushSonner({
            title: `Added to review (${nextPending.length} pending)`,
            tone: 'accent',
            actionLabel: 'Review',
            onAction: () => {
              setActivePinId(null);
              setPrConfigOpen(false);
              setMode((m) => (m === 'draw' ? 'idle' : m));
              setReviewPopoverOpen(true);
            },
            ttlMs: 3600,
          });
          return;
        }

        const res = await sendRuntimeMessage<{ pendingPins: PinThread[] }>({
          type: 'SAVE_PENDING_PIN',
          pr: targetPr,
          pin: stagedPin,
        });

        if (res.ok) {
          const syncedPending = markAsPending(res.pendingPins);
          setPendingPins(syncedPending);
          pushSonner({
            title: `Added to review (${syncedPending.length} pending)`,
            tone: 'accent',
            actionLabel: 'Review',
            onAction: () => {
              setActivePinId(null);
              setPrConfigOpen(false);
              setMode((m) => (m === 'draw' ? 'idle' : m));
              setReviewPopoverOpen(true);
            },
            ttlMs: 3600,
          });
        } else {
          setPendingPins((prev) => prev.filter((p) => p.id !== stagedPin.id));
          pushToast(
            `Failed to save draft (${optimisticCount}): ${res.error}`,
            'error',
            4500
          );
        }
        return;
      }

      // Instant publish flow
      setPins((prev) => {
        const next = [...prev, newPin];
        prevPinsRef.current = next;
        return next;
      });
      setActivePinId(newPin.id);

      if (standalone) {
        try {
          const current = await getDemoPins(targetPr);
          const nextPins = [...current, newPin];
          await saveDemoPins(targetPr, nextPins);
          prevPinsRef.current = nextPins;
          initializedPrKeyRef.current = prKey(targetPr);
          setPins(nextPins);
          setLastSyncedAt(now);
          setSyncStatus('synced');
          broadcastDemoPins(targetPr, nextPins, now);
          pushToast('Pin saved & synced across tabs', 'success');
        } catch (err) {
          const msg = formatRuntimeError(err instanceof Error ? err.message : String(err));
          setPins((prev) => {
            const reverted = prev.filter((p) => p.id !== newPin.id);
            prevPinsRef.current = reverted;
            return reverted;
          });
          setActivePinId(null);
          setSyncStatus('error');
          setSyncError(msg);
          pushToast(`Failed to save pin: ${msg}`, 'error', 5000);
        }
        return;
      }

      setSyncStatus('syncing');
      const res = await sendRuntimeMessage<{
        pin: PinThread;
        pins: PinThread[];
        lastSyncedAt: string;
      }>({
        type: 'CREATE_PIN',
        pr: targetPr,
        pin: newPin,
      });

      if (res.ok) {
        prevPinsRef.current = res.pins;
        initializedPrKeyRef.current = prKey(targetPr);
        setPins(res.pins);
        setLastSyncedAt(res.lastSyncedAt);
        setSyncStatus('synced');
        pushToast(`Posted pin to PR #${targetPr.prNumber}`, 'success');
      } else {
        setPins((prev) => {
          const reverted = prev.filter((p) => p.id !== newPin.id);
          prevPinsRef.current = reverted;
          return reverted;
        });
        setActivePinId(null);
        setSyncStatus(isUnauthenticatedError(res.error, res.status) ? 'unauthenticated' : 'error');
        setSyncError(res.error);
        pushToast(`Failed to post pin: ${res.error}`, 'error', 4500);
      }
    },
    [
      draftPin,
      pr,
      currentAuthor,
      currentAuthorAvatar,
      standalone,
      broadcastDemoPins,
      broadcastDemoPending,
      pushSonner,
      pushToast,
    ]
  );

  const handleUpdatePendingPin = useCallback(
    async (updatedPin: PinThread) => {
      const targetPr = pr ?? updatedPin.pr;
      const normalized: PinThread = {
        ...updatedPin,
        isPending: true,
        updatedAt: new Date().toISOString(),
      };

      setPendingPins((prev) => prev.map((p) => (p.id === normalized.id ? normalized : p)));

      if (standalone) {
        const current = readStandalonePendingPins(targetPr);
        const nextPending = current.some((p) => p.id === normalized.id)
          ? current.map((p) => (p.id === normalized.id ? normalized : p))
          : [...current, normalized];
        writeStandalonePendingPins(targetPr, nextPending);
        setPendingPins(nextPending);
        broadcastDemoPending(targetPr, nextPending);
        return;
      }

      const res = await sendRuntimeMessage<{ pendingPins: PinThread[] }>({
        type: 'SAVE_PENDING_PIN',
        pr: targetPr,
        pin: normalized,
      });

      if (res.ok) {
        setPendingPins(markAsPending(res.pendingPins));
      } else {
        pushToast(`Failed to update draft: ${res.error}`, 'error', 4000);
      }
    },
    [pr, standalone, broadcastDemoPending, pushToast]
  );

  const handleDiscardPendingPin = useCallback(
    async (pinId: string) => {
      const targetPr =
        pr ?? pendingPinsRef.current.find((p) => p.id === pinId)?.pr ?? DEFAULT_DEMO_PR;

      const prevPending = pendingPinsRef.current;
      setActivePinId((prev) => (prev === pinId ? null : prev));
      setPendingPins((prev) => prev.filter((p) => p.id !== pinId));
      setReviewError(null);
      setReviewItemErrors((prev) => {
        if (!(pinId in prev)) return prev;
        const next = { ...prev };
        delete next[pinId];
        return next;
      });

      try {
        if (standalone) {
          const current = readStandalonePendingPins(targetPr);
          const nextPending = current.filter((p) => p.id !== pinId);
          writeStandalonePendingPins(targetPr, nextPending);
          setPendingPins(nextPending);
          broadcastDemoPending(targetPr, nextPending);
          pushToast('Draft discarded', 'info', 2400);
          return;
        }

        const res = await sendRuntimeMessage<{ pendingPins: PinThread[] }>({
          type: 'DELETE_PENDING_PIN',
          pr: targetPr,
          pinId,
        });

        if (res.ok) {
          setPendingPins(markAsPending(res.pendingPins));
          pushToast('Draft discarded', 'info', 2400);
        } else {
          setPendingPins(prevPending);
          setReviewError(res.error);
          pushToast(`Failed to discard draft: ${res.error}`, 'error', 4500);
        }
      } catch (err) {
        const msg = formatRuntimeError(err instanceof Error ? err.message : String(err));
        setPendingPins(prevPending);
        setReviewError(msg);
        pushToast(`Failed to discard draft: ${msg}`, 'error', 4500);
      }
    },
    [pr, standalone, broadcastDemoPending, pushToast]
  );

  const handleDiscardAllPending = useCallback(async () => {
    const targetPr = pr ?? pendingPinsRef.current[0]?.pr;
    if (!targetPr) return;

    const prevPending = pendingPinsRef.current;
    const pendingIds = new Set(prevPending.map((p) => p.id));
    setActivePinId((prev) => (prev && pendingIds.has(prev) ? null : prev));
    setReviewError(null);
    setReviewItemErrors({});

    try {
      if (standalone) {
        writeStandalonePendingPins(targetPr, []);
        setPendingPins([]);
        setReviewPopoverOpen(false);
        broadcastDemoPending(targetPr, []);
        pushToast('Discarded all pending drafts', 'info', 2600);
        return;
      }

      const res = await sendRuntimeMessage<{ pendingPins: PinThread[] }>({
        type: 'CLEAR_PENDING_PINS',
        pr: targetPr,
      });

      if (res.ok) {
        setPendingPins(markAsPending(res.pendingPins));
        setReviewPopoverOpen(false);
        pushToast('Discarded all pending drafts', 'info', 2600);
      } else {
        setPendingPins(prevPending);
        setReviewError(res.error);
        pushToast(`Failed to clear drafts: ${res.error}`, 'error', 4500);
      }
    } catch (err) {
      const msg = formatRuntimeError(err instanceof Error ? err.message : String(err));
      setPendingPins(prevPending);
      setReviewError(msg);
      pushToast(`Failed to clear drafts: ${msg}`, 'error', 4500);
    }
  }, [pr, standalone, broadcastDemoPending, pushToast]);

  const handlePostSinglePending = useCallback(
    async (pin: PinThread) => {
      if (submittingReview) return;
      const targetPr = pr ?? pin.pr;
      setSubmittingReview(true);
      setReviewError(null);
      setReviewItemErrors((prev) => {
        if (!(pin.id in prev)) return prev;
        const next = { ...prev };
        delete next[pin.id];
        return next;
      });

      try {
        if (standalone) {
          const now = new Date().toISOString();
          const publishedPin: PinThread = { ...stripPendingFlag(pin), updatedAt: now };
          const currentPublished = await getDemoPins(targetPr);
          const nextPublished = [...currentPublished, publishedPin];
          await saveDemoPins(targetPr, nextPublished);
          prevPinsRef.current = nextPublished;
          initializedPrKeyRef.current = prKey(targetPr);
          setPins(nextPublished);
          setLastSyncedAt(now);
          setSyncStatus('synced');
          broadcastDemoPins(targetPr, nextPublished, now);

          const nextPending = readStandalonePendingPins(targetPr).filter((p) => p.id !== pin.id);
          writeStandalonePendingPins(targetPr, nextPending);
          setPendingPins(nextPending);
          broadcastDemoPending(targetPr, nextPending);

          pushToast('Posted comment to PR', 'success');
          if (settingsRef.current.soundNotifications) {
            playPinNotificationSound('new-pin');
          }
          return;
        }

        setSyncStatus('syncing');
        const res = await sendRuntimeMessage<SubmitReviewBatchResult>({
          type: 'SUBMIT_REVIEW_BATCH',
          pr: targetPr,
          pinIds: [pin.id],
        });

        if (res.ok) {
          prevPinsRef.current = res.state.pins;
          initializedPrKeyRef.current = prKey(targetPr);
          setPins(res.state.pins);
          setLastSyncedAt(res.state.lastSyncedAt);
          setSyncStatus(res.state.status);
          setPendingPins(markAsPending(res.pendingPins));

          if (res.failed.length > 0) {
            const errMsg = formatRuntimeError(res.failed[0]?.error ?? 'Unknown error');
            setReviewError(errMsg);
            setReviewItemErrors((prev) => ({ ...prev, [pin.id]: errMsg }));
            pushToast(`Failed to post comment: ${errMsg}`, 'error', 5000);
          } else {
            pushToast('Posted comment to PR', 'success');
            if (settingsRef.current.soundNotifications) {
              playPinNotificationSound('new-pin');
            }
          }
        } else {
          setSyncStatus(
            isUnauthenticatedError(res.error, res.status) ? 'unauthenticated' : 'error'
          );
          setSyncError(res.error);
          setReviewError(res.error);
          setReviewItemErrors((prev) => ({ ...prev, [pin.id]: res.error }));
          pushToast(`Failed to post comment: ${res.error}`, 'error', 5000);
        }
      } catch (err) {
        const msg = formatRuntimeError(err instanceof Error ? err.message : String(err));
        setSyncStatus('error');
        setSyncError(msg);
        setReviewError(msg);
        setReviewItemErrors((prev) => ({ ...prev, [pin.id]: msg }));
        pushToast(`Failed to post comment: ${msg}`, 'error', 5000);
      } finally {
        setSubmittingReview(false);
      }
    },
    [
      pr,
      submittingReview,
      standalone,
      broadcastDemoPins,
      broadcastDemoPending,
      pushToast,
    ]
  );

  const handleSubmitReviewBatch = useCallback(
    async (summaryNote: string) => {
      const staged = pendingPinsRef.current;
      const targetPr = pr ?? staged[0]?.pr;
      if (!targetPr || staged.length === 0 || submittingReview) return;

      const trimmedNote = summaryNote.trim();
      setSubmittingReview(true);
      setReviewError(null);
      setReviewItemErrors({});

      try {
        if (standalone) {
          const now = new Date().toISOString();
          const publishedBatch = staged.map((p) => ({ ...stripPendingFlag(p), updatedAt: now }));
          const currentPublished = await getDemoPins(targetPr);
          const nextPublished = [...currentPublished, ...publishedBatch];
          await saveDemoPins(targetPr, nextPublished);
          prevPinsRef.current = nextPublished;
          initializedPrKeyRef.current = prKey(targetPr);
          setPins(nextPublished);
          setLastSyncedAt(now);
          setSyncStatus('synced');
          broadcastDemoPins(targetPr, nextPublished, now);

          writeStandalonePendingPins(targetPr, []);
          setPendingPins([]);
          broadcastDemoPending(targetPr, []);
          setReviewPopoverOpen(false);

          const count = publishedBatch.length;
          pushSonner({
            title: `Submitted ${count} review ${count === 1 ? 'comment' : 'comments'}`,
            ...(trimmedNote ? { description: trimmedNote.slice(0, 100) } : {}),
            tone: 'success',
            ttlMs: 4200,
          });
          if (settingsRef.current.soundNotifications) {
            playPinNotificationSound('resolved');
          }
          return;
        }

        setSyncStatus('syncing');
        const res = await sendRuntimeMessage<SubmitReviewBatchResult>({
          type: 'SUBMIT_REVIEW_BATCH',
          pr: targetPr,
          ...(trimmedNote ? { summaryNote: trimmedNote } : {}),
        });

        if (res.ok) {
          prevPinsRef.current = res.state.pins;
          initializedPrKeyRef.current = prKey(targetPr);
          setPins(res.state.pins);
          setLastSyncedAt(res.state.lastSyncedAt);
          setSyncStatus(res.state.status);
          setPendingPins(markAsPending(res.pendingPins));

          const submittedCount = res.submittedIds.length;
          const failedCount = res.failed.length;

          if (failedCount === 0) {
            setReviewPopoverOpen(false);
            pushSonner({
              title: `Submitted ${submittedCount} review ${
                submittedCount === 1 ? 'comment' : 'comments'
              }`,
              ...(res.summaryPosted ? { description: 'Review summary posted to PR.' } : {}),
              tone: 'success',
              ttlMs: 4200,
            });
            if (settingsRef.current.soundNotifications) {
              playPinNotificationSound('resolved');
            }
          } else {
            const perItemErrors: Record<string, string> = {};
            for (const f of res.failed) {
              perItemErrors[f.pinId] = formatRuntimeError(f.error);
            }
            const firstErr = formatRuntimeError(res.failed[0]?.error ?? 'Failed to post review.');
            setReviewItemErrors(perItemErrors);
            setReviewError(
              submittedCount > 0
                ? `${submittedCount} posted, ${failedCount} failed: ${firstErr}`
                : firstErr
            );
            if (submittedCount > 0) {
              pushSonner({
                title: `Submitted ${submittedCount} ${
                  submittedCount === 1 ? 'comment' : 'comments'
                } — ${failedCount} failed and stayed in drafts`,
                description: firstErr,
                tone: 'accent',
                ttlMs: 6000,
              });
            } else {
              pushSonner({
                title: 'Failed to submit review',
                description: firstErr,
                tone: 'error',
                ttlMs: 5500,
              });
            }
          }
        } else {
          setSyncStatus(
            isUnauthenticatedError(res.error, res.status) ? 'unauthenticated' : 'error'
          );
          setSyncError(res.error);
          setReviewError(res.error);
          pushToast(`Failed to submit review: ${res.error}`, 'error', 5500);
        }
      } catch (err) {
        const msg = formatRuntimeError(err instanceof Error ? err.message : String(err));
        setSyncStatus('error');
        setSyncError(msg);
        setReviewError(msg);
        pushToast(`Failed to submit review: ${msg}`, 'error', 5500);
      } finally {
        setSubmittingReview(false);
      }
    },
    [
      pr,
      submittingReview,
      standalone,
      broadcastDemoPins,
      broadcastDemoPending,
      pushSonner,
      pushToast,
    ]
  );

  const handleReplyPin = useCallback(
    async (pin: PinThread, body: string) => {
      const targetPr = pr ?? pin.pr;
      const now = new Date().toISOString();
      const reply: PinReply = {
        id: generateId(),
        author: currentAuthor,
        ...(currentAuthorAvatar ? { authorAvatar: currentAuthorAvatar } : {}),
        body,
        createdAt: now,
      };

      // Optimistic update
      setPins((prev) => {
        const next = prev.map((p) =>
          p.id === pin.id ? { ...p, replies: [...p.replies, reply], updatedAt: now } : p
        );
        prevPinsRef.current = next;
        return next;
      });

      if (standalone) {
        try {
          const current = await getDemoPins(targetPr);
          const nextPins = current.map((p) =>
            p.id === pin.id ? { ...p, replies: [...p.replies, reply], updatedAt: now } : p
          );
          await saveDemoPins(targetPr, nextPins);
          prevPinsRef.current = nextPins;
          setPins(nextPins);
          setLastSyncedAt(now);
          setSyncStatus('synced');
          broadcastDemoPins(targetPr, nextPins, now);
        } catch (err) {
          const msg = formatRuntimeError(err instanceof Error ? err.message : String(err));
          pushToast(`Failed to save reply: ${msg}`, 'error', 5000);
        }
        return;
      }

      const res = await sendRuntimeMessage<{
        pin: PinThread;
        pins: PinThread[];
        lastSyncedAt: string;
        usedFallback?: boolean;
      }>({
        type: 'REPLY_PIN',
        pr: targetPr,
        pinId: pin.id,
        githubCommentId: pin.githubCommentId,
        reply,
      });

      if (res.ok) {
        prevPinsRef.current = res.pins;
        setPins(res.pins);
        setLastSyncedAt(res.lastSyncedAt);
        setSyncStatus('synced');
        if (res.usedFallback) {
          pushSonner({
            title: 'Posted via fallback comment',
            description: 'Read-only PR permissions — reply was linked as a new PR comment.',
            tone: 'info',
            ttlMs: 4200,
          });
        }
      } else {
        pushToast(`Failed to reply: ${res.error}`, 'error', 4000);
        void syncNow(targetPr, { force: true, silent: true });
      }
    },
    [
      pr,
      currentAuthor,
      currentAuthorAvatar,
      standalone,
      broadcastDemoPins,
      pushToast,
      pushSonner,
      syncNow,
    ]
  );

  const handleSetPinStatus = useCallback(
    async (pin: PinThread, nextStatus: PinStatus) => {
      const targetPr = pr ?? pin.pr;
      const now = new Date().toISOString();
      const commitSha =
        nextStatus === 'fixed'
          ? readPageCommitSha() ?? pin.context.commitSha
          : undefined;

      const applyStatus = (p: PinThread): PinThread => {
        if (nextStatus === 'fixed') {
          const fixedPin: PinThread = {
            ...p,
            status: 'fixed',
            fixedBy: currentAuthor,
            fixedAt: now,
            updatedAt: now,
          };
          if (commitSha) {
            fixedPin.fixedCommitSha = commitSha;
          } else {
            delete fixedPin.fixedCommitSha;
          }
          delete fixedPin.resolvedBy;
          delete fixedPin.resolvedAt;
          return fixedPin;
        }
        if (nextStatus === 'resolved') {
          return {
            ...p,
            status: 'resolved',
            resolvedBy: currentAuthor,
            resolvedAt: now,
            updatedAt: now,
          };
        }
        const reopened: PinThread = { ...p, status: 'open', updatedAt: now };
        delete reopened.fixedBy;
        delete reopened.fixedAt;
        delete reopened.fixedCommitSha;
        delete reopened.resolvedBy;
        delete reopened.resolvedAt;
        return reopened;
      };

      const statusToastLabel =
        nextStatus === 'fixed'
          ? 'Marked as fixed · ready to verify'
          : nextStatus === 'resolved'
            ? 'Pin verified & resolved'
            : 'Pin reopened';
      const statusToastTone: SonnerTone =
        nextStatus === 'fixed' ? 'violet' : nextStatus === 'resolved' ? 'success' : 'accent';

      setPins((prev) => {
        const next = prev.map((p) => (p.id === pin.id ? applyStatus(p) : p));
        prevPinsRef.current = next;
        return next;
      });

      if (standalone) {
        try {
          const current = await getDemoPins(targetPr);
          const nextPins = current.map((p) => (p.id === pin.id ? applyStatus(p) : p));
          await saveDemoPins(targetPr, nextPins);
          prevPinsRef.current = nextPins;
          setPins(nextPins);
          setLastSyncedAt(now);
          setSyncStatus('synced');
          broadcastDemoPins(targetPr, nextPins, now);
          pushToast(statusToastLabel, statusToastTone);
        } catch (err) {
          const msg = formatRuntimeError(err instanceof Error ? err.message : String(err));
          pushToast(`Failed to update status: ${msg}`, 'error', 5000);
        }
        return;
      }

      const res = await sendRuntimeMessage<{
        pin: PinThread;
        pins: PinThread[];
        lastSyncedAt: string;
        usedFallback?: boolean;
      }>({
        type: 'SET_PIN_STATUS',
        pr: targetPr,
        pinId: pin.id,
        githubCommentId: pin.githubCommentId,
        status: nextStatus,
        actor: currentAuthor,
        ...(commitSha ? { commitSha } : {}),
      });

      if (res.ok) {
        prevPinsRef.current = res.pins;
        setPins(res.pins);
        setLastSyncedAt(res.lastSyncedAt);
        setSyncStatus('synced');
        if (res.usedFallback) {
          pushSonner({
            title: statusToastLabel,
            description: 'Posted via fallback comment (read-only PR permissions).',
            tone: statusToastTone,
            ttlMs: 4200,
          });
        } else {
          pushToast(statusToastLabel, statusToastTone);
        }
      } else {
        pushToast(`Failed to update status: ${res.error}`, 'error', 4000);
        void syncNow(targetPr, { force: true, silent: true });
      }
    },
    [pr, currentAuthor, standalone, broadcastDemoPins, pushToast, pushSonner, syncNow]
  );

  const handleUpdateDraftDrawing = useCallback((nextDrawing: AnchorDrawing) => {
    setDrawColor(nextDrawing.color);
    if (nextDrawing.strokeWidth !== undefined) {
      setDrawStrokeWidth(nextDrawing.strokeWidth);
    }
    setDraftPin((prev) => {
      if (!prev) return null;
      return {
        ...prev,
        anchor: {
          ...prev.anchor,
          drawing: nextDrawing,
        },
        ...(prev.draftDrawing
          ? {
              draftDrawing: {
                ...prev.draftDrawing,
                color: nextDrawing.color,
                strokeWidth: nextDrawing.strokeWidth ?? prev.draftDrawing.strokeWidth,
              },
            }
          : {}),
      };
    });
  }, []);

  const handleUpdatePinDrawing = useCallback(
    async (pin: PinThread, nextDrawing: AnchorDrawing) => {
      const targetPr = pr ?? pin.pr;
      const now = new Date().toISOString();

      const applyDrawing = (p: PinThread): PinThread => ({
        ...p,
        anchor: {
          ...p.anchor,
          drawing: nextDrawing,
        },
        updatedAt: now,
      });

      // Optimistic local update so the SVG recolors instantaneously
      setPins((prev) => {
        const next = prev.map((p) => (p.id === pin.id ? applyDrawing(p) : p));
        prevPinsRef.current = next;
        return next;
      });

      if (standalone) {
        try {
          const current = await getDemoPins(targetPr);
          const nextPins = current.map((p) => (p.id === pin.id ? applyDrawing(p) : p));
          await saveDemoPins(targetPr, nextPins);
          prevPinsRef.current = nextPins;
          setPins(nextPins);
          setLastSyncedAt(now);
          setSyncStatus('synced');
          broadcastDemoPins(targetPr, nextPins, now);
        } catch (err) {
          const msg = formatRuntimeError(err instanceof Error ? err.message : String(err));
          pushToast(`Failed to update drawing: ${msg}`, 'error', 5000);
        }
        return;
      }

      const res = await sendRuntimeMessage<{
        pin: PinThread;
        pins: PinThread[];
        lastSyncedAt: string;
        usedFallback?: boolean;
      }>({
        type: 'UPDATE_PIN_DRAWING',
        pr: targetPr,
        pinId: pin.id,
        githubCommentId: pin.githubCommentId,
        drawing: nextDrawing,
        actor: currentAuthor,
      });

      if (res.ok) {
        prevPinsRef.current = res.pins;
        setPins(res.pins);
        setLastSyncedAt(res.lastSyncedAt);
        setSyncStatus('synced');
      } else {
        pushToast(`Failed to update drawing: ${res.error}`, 'error', 4000);
        void syncNow(targetPr, { force: true, silent: true });
      }
    },
    [pr, currentAuthor, standalone, broadcastDemoPins, pushToast, syncNow]
  );

  const handleDeletePin = useCallback(
    async (pin: PinThread) => {
      const targetPr = pr ?? pin.pr;
      const now = new Date().toISOString();

      setActivePinId(null);
      setPins((prev) => {
        const next = prev.filter((p) => p.id !== pin.id);
        prevPinsRef.current = next;
        return next;
      });

      if (standalone) {
        try {
          const current = await getDemoPins(targetPr);
          const nextPins = current.filter((p) => p.id !== pin.id);
          await saveDemoPins(targetPr, nextPins);
          prevPinsRef.current = nextPins;
          setPins(nextPins);
          setLastSyncedAt(now);
          setSyncStatus('synced');
          broadcastDemoPins(targetPr, nextPins, now);
          pushToast('Pin deleted', 'info');
        } catch (err) {
          const msg = formatRuntimeError(err instanceof Error ? err.message : String(err));
          pushToast(`Failed to delete pin: ${msg}`, 'error', 5000);
        }
        return;
      }

      const res = await sendRuntimeMessage<{ pins: PinThread[]; lastSyncedAt: string }>({
        type: 'DELETE_PIN',
        pr: targetPr,
        pinId: pin.id,
        githubCommentId: pin.githubCommentId,
      });

      if (res.ok) {
        prevPinsRef.current = res.pins;
        setPins(res.pins);
        setLastSyncedAt(res.lastSyncedAt);
        setSyncStatus('synced');
        pushToast('Pin deleted from GitHub PR', 'info');
      } else {
        pushToast(`Failed to delete pin: ${res.error}`, 'error', 4000);
        void syncNow(targetPr, { force: true, silent: true });
      }
    },
    [pr, standalone, broadcastDemoPins, pushToast, syncNow]
  );

  // ==================== Move to Linear & Deep Links ====================

  const handleMoveToLinear = useCallback(
    async (pin: PinThread) => {
      const targetPr = pr ?? pin.pr;
      const hasLinearApiConfig =
        !standalone &&
        !targetPr.isDemo &&
        Boolean(settings.hasLinearApiKey || settings.linearApiKey.trim()) &&
        settings.linearTeamId.trim().length > 0;

      if (!hasLinearApiConfig) {
        const prefillUrl = buildLinearPrefillUrl(pin, settings.linearWorkspaceSlug);
        window.open(prefillUrl, '_blank', 'noopener,noreferrer');
        pushSonner({
          title: 'Opened Linear issue draft',
          description: 'Add a Linear API key in Settings for 1-click issue creation & linking.',
          tone: 'info',
          ttlMs: 4200,
        });
        return;
      }

      setMovingLinearPinId(pin.id);
      const res = await sendRuntimeMessage<{
        linearIssue: LinearIssueLink;
        pin: PinThread;
        pins: PinThread[];
        lastSyncedAt: string;
        usedFallback?: boolean;
        linkError?: string;
      }>({
        type: 'CREATE_LINEAR_ISSUE',
        pr: targetPr,
        pin,
      });
      setMovingLinearPinId(null);

      if (res.ok) {
        prevPinsRef.current = res.pins;
        setPins(res.pins);
        setLastSyncedAt(res.lastSyncedAt);
        setSyncStatus('synced');
        if (res.linkError) {
          pushSonner({
            title: `Created ${res.linearIssue.identifier} (PR link failed)`,
            description: res.linkError,
            tone: 'accent',
            actionLabel: 'Open ↗',
            onAction: () => window.open(res.linearIssue.url, '_blank', 'noopener,noreferrer'),
            ttlMs: 7000,
          });
        } else {
          pushSonner({
            title: `Created Linear issue ${res.linearIssue.identifier}`,
            description: res.usedFallback
              ? 'Linked via fallback comment (read-only PR permissions).'
              : res.linearIssue.title || pin.body.slice(0, 80),
            tone: 'success',
            actionLabel: 'Open ↗',
            onAction: () => window.open(res.linearIssue.url, '_blank', 'noopener,noreferrer'),
            ttlMs: 6000,
          });
        }
      } else {
        pushSonner({
          title: 'Could not create Linear issue',
          description: res.error,
          tone: 'error',
          ttlMs: 5000,
        });
      }
    },
    [
      pr,
      standalone,
      settings.hasLinearApiKey,
      settings.linearApiKey,
      settings.linearTeamId,
      settings.linearWorkspaceSlug,
      pushSonner,
    ]
  );

  const handleCopyDeepLink = useCallback(
    async (pin: PinThread) => {
      const pinRoute = normalizeRoute(pin.anchor.route || pin.context.route || '/');
      let targetUrl = window.location.href;
      try {
        targetUrl = new URL(pinRoute, window.location.origin).toString();
      } catch {
        // Fallback to current href
      }
      const deepLink = buildPinDeepLink(targetUrl, pin.id);
      const ok = await copyTextToClipboard(deepLink);
      pushSonner({
        title: ok ? 'Deep link copied' : 'Could not access clipboard',
        description: ok ? `#calque=${pin.id}` : undefined,
        tone: ok ? 'success' : 'error',
        ttlMs: 3000,
      });
    },
    [pushSonner]
  );

  // ==================== Action Replay & Navigation ====================

  const handleReplaySteps = useCallback(
    async (steps: ActionStep[], focusPinId?: string) => {
      if (steps.length === 0) return;

      replayAbortRef.current?.abort();
      if (replayHighlightTimerRef.current !== null) {
        window.clearTimeout(replayHighlightTimerRef.current);
        replayHighlightTimerRef.current = null;
      }
      const controller = new AbortController();
      replayAbortRef.current = controller;

      if (freezeRef.current?.isFrozen()) {
        freezeRef.current.disable();
      }

      setInboxOpen(false);
      setIsReplaying(true);
      setReplayHighlightRect(null);

      const result = await replayActionSteps(
        steps,
        (progress: ReplayProgress) => {
          if (progress.status === 'running') {
            pushToast(
              `Replaying step ${progress.stepIndex + 1}/${progress.total}: ${progress.label}`,
              'info',
              2200
            );
          }
          if (progress.rect) {
            setReplayHighlightRect(progress.rect);
          }
        },
        controller.signal
      );

      setIsReplaying(false);
      if (replayHighlightTimerRef.current !== null) {
        window.clearTimeout(replayHighlightTimerRef.current);
      }
      replayHighlightTimerRef.current = window.setTimeout(() => {
        replayHighlightTimerRef.current = null;
        setReplayHighlightRect(null);
      }, 650);
      setResolveTick((t) => t + 1);

      if (result.ok) {
        pushToast('Replay complete — element revealed!', 'success');
        if (focusPinId) {
          setActivePinId(focusPinId);
        }
      } else if (result.error && result.error !== 'Replay aborted') {
        pushToast(result.error, 'error', 4200);
      }
    },
    [pushToast]
  );

  const handleSelectPin = useCallback(
    (pin: PinThread) => {
      setInboxOpen(false);
      setDraftPin(null);
      setPrConfigOpen(false);
      setPinsVisible(true);
      setActivePinId(pin.id);
      const resolved = resolvedMap.get(pin.id);
      if (resolved?.element) {
        try {
          resolved.element.scrollIntoView({
            behavior: prefersReducedMotion() ? 'auto' : 'smooth',
            block: 'center',
            inline: 'nearest',
          });
        } catch {
          // Ignore
        }
      } else {
        const targetRoute = normalizeRoute(pin.anchor.route || pin.context.route || '/');
        if (targetRoute !== currentRoute) {
          pushToast(
            `Pinned on ${targetRoute} — element not present on ${currentRoute}`,
            'info',
            3800
          );
        } else if (pin.replaySteps && pin.replaySteps.length > 0) {
          pushToast(
            'Anchored element is hidden — use Replay inside the comment to reveal it',
            'info',
            4000
          );
        } else {
          pushToast(
            'Could not find the anchored element on this page — opened comment anyway',
            'error',
            4000
          );
        }
      }
    },
    [resolvedMap, currentRoute, pushToast]
  );

  const handleNavigateAndSelect = useCallback(
    (pin: PinThread) => {
      setInboxOpen(false);
      const targetRoute = normalizeRoute(pin.anchor.route || pin.context.route || '/');
      if (targetRoute !== currentRoute) {
        let navigated = false;
        try {
          const prevPathname = window.location.pathname + window.location.search;
          window.history.pushState({}, '', targetRoute);
          window.dispatchEvent(new PopStateEvent('popstate'));
          setCurrentRoute(targetRoute);
          navigated = true;

          // Verify the host app actually rendered the route/anchor; if not, offer a full reload jump.
          window.setTimeout(() => {
            const actualRoute = normalizeRoute(window.location.pathname + window.location.search);
            const resolved = resolveElementAnchor(pin.anchor, targetRoute);
            if (actualRoute !== targetRoute || (!resolved.element && prevPathname !== targetRoute)) {
              pushSonner({
                title: `Couldn't switch view to ${targetRoute}`,
                description:
                  actualRoute !== targetRoute
                    ? 'The app reverted the route change.'
                    : 'This app may require a full page load for that route.',
                tone: 'error',
                actionLabel: 'Open route',
                onAction: () => {
                  window.location.href = targetRoute;
                },
                ttlMs: 6500,
              });
            }
          }, 420);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          pushToast(`Failed to navigate to ${targetRoute}: ${msg}`, 'error', 4500);
          return;
        }
        if (navigated) {
          pushToast(`Navigated to ${targetRoute}`, 'info', 2400);
        }
      }
      setDraftPin(null);
      setPrConfigOpen(false);
      setPinsVisible(true);
      setActivePinId(pin.id);
    },
    [currentRoute, pushSonner, pushToast]
  );

  openPinFromNotificationRef.current = (pin: PinThread) => {
    const targetRoute = normalizeRoute(pin.anchor.route || pin.context.route || '/');
    if (targetRoute !== currentRoute) {
      handleNavigateAndSelect(pin);
      return;
    }
    const resolved = resolvedMap.get(pin.id);
    if ((!resolved || resolved.status === 'detached') && pin.replaySteps && pin.replaySteps.length > 0) {
      void handleReplaySteps(pin.replaySteps, pin.id);
      return;
    }
    handleSelectPin(pin);
  };

  // ==================== Deep Link (#calque=<id>) Auto-Open ====================

  useEffect(() => {
    const hashPinId = extractPinIdFromHash(window.location.hash);
    if (!hashPinId) {
      handledHashPinIdRef.current = null;
      return;
    }
    if (handledHashPinIdRef.current === hashPinId) {
      return;
    }

    const targetPin = allVisiblePins.find((p) => p.id === hashPinId);
    if (!targetPin) {
      return;
    }

    handledHashPinIdRef.current = hashPinId;
    setInboxOpen(false);
    setPinsVisible(true);
    setDraftPin(null);
    setPrConfigOpen(false);

    const targetRoute = normalizeRoute(targetPin.anchor.route || targetPin.context.route || '/');
    if (targetRoute !== currentRoute) {
      try {
        window.history.pushState({}, '', `${targetRoute}#calque=${encodeURIComponent(hashPinId)}`);
        window.dispatchEvent(new PopStateEvent('popstate'));
        setCurrentRoute(targetRoute);
      } catch {
        // Ignore navigation errors
      }
    }

    const timerId = window.setTimeout(() => {
      const resolved = resolveElementAnchor(targetPin.anchor, targetRoute);
      if (resolved.element) {
        try {
          resolved.element.scrollIntoView({
            behavior: prefersReducedMotion() ? 'auto' : 'smooth',
            block: 'center',
            inline: 'nearest',
          });
        } catch {
          // Ignore
        }
        setActivePinId(targetPin.id);
      } else if (targetPin.replaySteps && targetPin.replaySteps.length > 0) {
        void handleReplaySteps(targetPin.replaySteps, targetPin.id);
      } else {
        setActivePinId(targetPin.id);
      }
    }, targetRoute !== currentRoute ? 180 : 30);

    return () => window.clearTimeout(timerId);
  }, [allVisiblePins, hashTick, currentRoute, handleReplaySteps]);

  // ==================== AI Prompt Export ====================

  const handleCopyPinForAi = useCallback(
    async (pin: PinThread) => {
      const markdown = formatPinForAiAgent(pin);
      const ok = await copyTextToClipboard(markdown);
      pushToast(
        ok ? 'Copied AI prompt to clipboard' : 'Could not access clipboard',
        ok ? 'success' : 'error'
      );
    },
    [pushToast]
  );

  const handleCopyAllForAi = useCallback(async () => {
    const targetPr = pr ?? DEFAULT_DEMO_PR;
    const openPins = pins.filter((p) => p.status === 'open');
    const markdown = formatAllPinsForAiAgent(openPins, targetPr);
    const ok = await copyTextToClipboard(markdown);
    pushToast(
      ok
        ? `Copied ${openPins.length} open ${openPins.length === 1 ? 'pin' : 'pins'} for AI`
        : 'Could not access clipboard',
      ok ? 'success' : 'error'
    );
  }, [pr, pins, pushToast]);

  // ==================== Sound, Slow-Mo, Demo Persona & PR Switcher ====================

  const applyTimeScale = useCallback(
    (nextRate: SlowMoRate) => {
      if (nextRate !== 1) {
        lastSlowRateRef.current = nextRate;
      }
      setTimeScaleState(nextRate);
      window.dispatchEvent(
        new CustomEvent('pinpr:set-time-scale', { detail: { rate: nextRate } })
      );
      pushToast(
        nextRate === 1
          ? 'Page animation speed restored (1×)'
          : `Slow-motion active (${nextRate}×) — CSS & JS/Motion animations slowed`,
        'info',
        2600
      );
    },
    [pushToast]
  );

  const toggleSlowMo = useCallback(() => {
    const nextRate: SlowMoRate = timeScale === 1 ? lastSlowRateRef.current : 1;
    applyTimeScale(nextRate);
  }, [timeScale, applyTimeScale]);

  // Always restore 1x page speed if the PinPR overlay unmounts
  useEffect(() => {
    return () => {
      window.dispatchEvent(
        new CustomEvent('pinpr:set-time-scale', { detail: { rate: 1 } })
      );
    };
  }, []);

  const handleToggleSound = useCallback(async () => {
    const next = !settings.soundNotifications;
    setSettings((prev) => ({ ...prev, soundNotifications: next }));
    if (standalone) {
      await saveSettings({ soundNotifications: next });
    } else {
      await sendRuntimeMessage({
        type: 'SAVE_SETTINGS',
        settings: { soundNotifications: next },
      });
    }
    if (next) {
      playPinNotificationSound('reply');
    }
    pushToast(next ? 'Sound alerts enabled' : 'Sound alerts muted', 'info', 2200);
  }, [settings.soundNotifications, standalone, pushToast]);

  const handleToggleDemoPersona = useCallback(async () => {
    const nextPersona: 'Designer' | 'Developer' =
      settings.demoPersona === 'Designer' ? 'Developer' : 'Designer';
    setSettings((prev) => ({ ...prev, demoPersona: nextPersona }));
    if (standalone) {
      await saveSettings({ demoPersona: nextPersona });
    } else {
      await sendRuntimeMessage({
        type: 'SAVE_SETTINGS',
        settings: { demoPersona: nextPersona },
      });
    }
    pushToast(`Switched demo persona to ${nextPersona}`, 'info');
  }, [settings.demoPersona, standalone, pushToast]);

  const handleApplyPrInput = useCallback(async () => {
    const parsed = parsePrInput(prInputText);
    if (!parsed) {
      setPrInputError('Use owner/repo#123 or a GitHub PR URL');
      return;
    }
    setPrInputError(null);
    const nextPr: PrRef = standalone ? { ...parsed, isDemo: true } : parsed;

    if (!standalone) {
      const res = await sendRuntimeMessage({
        type: 'SET_MANUAL_PR',
        origin: window.location.origin,
        pr: nextPr,
        url: window.location.href,
      });
      if (!res.ok) {
        setPrInputError(res.error);
        pushToast(`Failed to link PR: ${res.error}`, 'error', 4500);
        return;
      }
    }

    prevPinsRef.current = null;
    initializedPrKeyRef.current = null;
    setPr(nextPr);
    setMatchSource(standalone ? 'demo' : 'manual');
    setPrConfigOpen(false);
    setPrInputText('');
    void syncNow(nextPr, { force: true });
  }, [prInputText, standalone, syncNow, pushToast]);

  const handleSwitchToDemoPr = useCallback(async () => {
    if (!standalone) {
      const res = await sendRuntimeMessage({
        type: 'SET_MANUAL_PR',
        origin: window.location.origin,
        pr: DEFAULT_DEMO_PR,
      });
      if (!res.ok) {
        pushToast(`Failed to switch to Demo PR: ${res.error}`, 'error', 4500);
        return;
      }
    }
    prevPinsRef.current = null;
    initializedPrKeyRef.current = null;
    setPr(DEFAULT_DEMO_PR);
    setMatchSource('demo');
    setPrConfigOpen(false);
    void syncNow(DEFAULT_DEMO_PR, { force: true });
  }, [standalone, syncNow, pushToast]);

  // ==================== Active Pin Popover Coordinates ====================

  const activePin = useMemo(
    () => (activePinId ? allVisiblePins.find((p) => p.id === activePinId) ?? null : null),
    [activePinId, allVisiblePins]
  );

  const activePinResolved = activePin ? resolvedMap.get(activePin.id) : undefined;
  const activePinPosition = useMemo(() => {
    if (activePinResolved?.drawingGeometry) {
      return activePinResolved.drawingGeometry.badge;
    }
    if (activePinResolved?.regionRect) {
      return {
        x: activePinResolved.regionRect.x + activePinResolved.regionRect.width,
        y: activePinResolved.regionRect.y,
      };
    }
    if (activePinResolved?.pinPoint) return activePinResolved.pinPoint;
    return {
      x: Math.max(24, window.innerWidth - (inboxOpen ? 790 : 420)),
      y: 96,
    };
  }, [activePinResolved, inboxOpen]);

  // Stable callbacks for React.memo children
  const handleSelectPinById = useCallback(
    (id: string) => {
      const target = allVisiblePins.find((p) => p.id === id);
      if (target) handleSelectPin(target);
    },
    [allVisiblePins, handleSelectPin]
  );

  const handleSelectPendingPin = useCallback(
    (pin: PinThread) => {
      setReviewPopoverOpen(false);
      const targetRoute = normalizeRoute(pin.anchor.route || pin.context.route || '/');
      if (targetRoute !== currentRoute) {
        handleNavigateAndSelect(pin);
        return;
      }
      handleSelectPin(pin);
    },
    [currentRoute, handleNavigateAndSelect, handleSelectPin]
  );

  const handleDismissReviewError = useCallback(() => {
    setReviewError(null);
    setReviewItemErrors({});
  }, []);

  const handleToggleReviewPopover = useCallback(() => {
    setReviewPopoverOpen((open) => {
      const next = !open;
      if (next) {
        setActivePinId(null);
        setDraftPin(null);
        setPrConfigOpen(false);
        setMode((m) => (m === 'draw' ? 'idle' : m));
      }
      return next;
    });
  }, []);

  const handleSubmitReviewClick = useCallback(
    (summaryNote: string) => {
      void handleSubmitReviewBatch(summaryNote);
    },
    [handleSubmitReviewBatch]
  );

  const handleSubmitAllFromInbox = useCallback(() => {
    void handleSubmitReviewBatch('');
  }, [handleSubmitReviewBatch]);

  const handlePostSinglePendingClick = useCallback(
    (pin: PinThread) => {
      void handlePostSinglePending(pin);
    },
    [handlePostSinglePending]
  );

  const handleDiscardPendingClick = useCallback(
    (pinId: string) => {
      void handleDiscardPendingPin(pinId);
    },
    [handleDiscardPendingPin]
  );

  const handleDiscardAllPendingClick = useCallback(() => {
    void handleDiscardAllPending();
  }, [handleDiscardAllPending]);

  const handleUnfreeze = useCallback(() => {
    freezeRef.current?.disable();
  }, []);

  const handleCloseInbox = useCallback(() => {
    setInboxOpen(false);
  }, []);

  const handleReplayPinFromInbox = useCallback(
    (pin: PinThread) => {
      if (pin.replaySteps?.length) {
        void handleReplaySteps(pin.replaySteps, pin.id);
      }
    },
    [handleReplaySteps]
  );

  const handleCopyAllForAiClick = useCallback(() => {
    void handleCopyAllForAi();
  }, [handleCopyAllForAi]);

  const handleRefreshInbox = useCallback(() => {
    void syncNow(pr, { force: true });
  }, [syncNow, pr]);

  const handleTogglePinMode = useCallback(() => {
    setMode((m) => (m === 'pin' ? 'idle' : 'pin'));
  }, []);

  const handleToggleDrawMode = useCallback(() => {
    setMode((m) => {
      const next = m === 'draw' ? 'idle' : 'draw';
      if (next === 'draw') {
        setReviewPopoverOpen(false);
      }
      return next;
    });
  }, []);

  const handleToggleFreeze = useCallback(() => {
    const nextFrozen = freezeRef.current?.toggle() ?? false;
    if (nextFrozen) {
      setMode('pin');
      pushToast('UI frozen — click any open menu or hover state to pin', 'info');
    }
  }, [pushToast]);

  const handleToggleRecordMotion = useCallback(() => {
    if (mode === 'recording') {
      stopMotionRecording();
    } else {
      startMotionRecording(false);
    }
  }, [mode, stopMotionRecording, startMotionRecording]);

  const handleToggleInspect = useCallback(() => {
    setMode((m) => (m === 'inspect' ? 'idle' : 'inspect'));
  }, []);

  const handleToggleImpact = useCallback(() => {
    setMode((m) => (m === 'impact' ? 'idle' : 'impact'));
  }, []);

  const handleCloseImpact = useCallback(() => {
    setMode((m) => (m === 'impact' ? 'idle' : m));
  }, []);

  const handleRefreshImpact = useCallback(() => {
    void fetchPrImpact(pr, true);
  }, [fetchPrImpact, pr]);

  const handleNavigateImpactRoute = useCallback(
    (route: string) => {
      const targetRoute = normalizeRoute(route);
      if (targetRoute === currentRoute) return;
      try {
        window.history.pushState({}, '', targetRoute);
        window.dispatchEvent(new PopStateEvent('popstate'));
        setCurrentRoute(targetRoute);
        pushToast(`Navigated to ${targetRoute}`, 'info', 2200);
      } catch {
        window.location.href = targetRoute;
      }
    },
    [currentRoute, pushToast]
  );

  const handlePinImpactElement = useCallback(
    (match: MatchedImpactElement) => {
      if (!match.element.isConnected) {
        pushToast('Element is no longer on the page — try refreshing PR Impact', 'error');
        return;
      }
      const rect = match.element.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      capturePinForElement(match.element, centerX, centerY);
    },
    [capturePinForElement, pushToast]
  );

  const handleToggleInbox = useCallback(() => {
    setInboxOpen((o) => !o);
  }, []);

  const handleTogglePinsVisible = useCallback(() => {
    setPinsVisible((v) => !v);
  }, []);

  const handleToggleSoundClick = useCallback(() => {
    void handleToggleSound();
  }, [handleToggleSound]);

  const handleClickPrPill = useCallback(() => {
    setPrConfigOpen((o) => {
      const next = !o;
      if (next) setReviewPopoverOpen(false);
      return next;
    });
  }, []);

  const handleToggleDemoPersonaClick = useCallback(() => {
    void handleToggleDemoPersona();
  }, [handleToggleDemoPersona]);

  // Optional BYOK AI capability & handlers
  const aiEnabled =
    !standalone &&
    Boolean(settings.aiEnabled && (settings.hasAiApiKey || settings.aiApiKey.trim()));

  const handlePolishDraftPin = useCallback(
    async (input: {
      draftBody: string;
      currentCategory: PinCategory;
      replayStepLabels?: string[];
      motionClip?: MotionClip | null;
    }): Promise<AiPolishPinResult> => {
      if (!draftPin) {
        throw new Error('No active draft pin.');
      }
      const res = await sendRuntimeMessage<{ result: AiPolishPinResult }>({
        type: 'AI_POLISH_PIN',
        draftBody: input.draftBody,
        currentCategory: input.currentCategory,
        anchor: draftPin.anchor,
        context: draftPin.context,
        ...(input.motionClip
          ? {
              motionClip: {
                durationMs: input.motionClip.durationMs,
                avgFps: input.motionClip.avgFps,
                minFps: input.motionClip.minFps,
                droppedFrames: input.motionClip.droppedFrames,
                maxFrameMs: input.motionClip.maxFrameMs,
              },
            }
          : {}),
        ...(input.replayStepLabels && input.replayStepLabels.length > 0
          ? { replayStepLabels: input.replayStepLabels }
          : {}),
      });
      if (!res.ok || !res.result) {
        throw new Error(res.ok ? 'Empty AI response.' : res.error);
      }
      return res.result;
    },
    [draftPin]
  );

  const handleGenerateReviewGuide = useCallback(
    (force = false) => {
      const targetPr = pr ?? (standalone ? DEFAULT_DEMO_PR : null);
      const summary = impactSummaryRef.current;
      if (!targetPr || !summary) return;

      reviewGuideSeqRef.current += 1;
      const seq = reviewGuideSeqRef.current;
      setReviewGuideLoading(true);
      setReviewGuideError(undefined);

      void sendRuntimeMessage<{ guide: PrReviewGuide }>({
        type: 'AI_GENERATE_REVIEW_GUIDE',
        pr: targetPr,
        impact: summary,
        ...(force ? { force: true } : {}),
      }).then((res) => {
        if (reviewGuideSeqRef.current !== seq) return;
        setReviewGuideLoading(false);
        if (res.ok && res.guide) {
          setReviewGuide(res.guide);
          setReviewGuideError(undefined);
        } else {
          setReviewGuideError(res.ok ? 'Empty review guide response.' : res.error);
        }
      });
    },
    [pr, standalone]
  );

  const handleDraftBatchSummary = useCallback(async (): Promise<string> => {
    const targetPr = pr ?? (standalone ? DEFAULT_DEMO_PR : null);
    if (!targetPr || pendingPins.length === 0) {
      throw new Error('No pending pins to summarize.');
    }
    const res = await sendRuntimeMessage<{ result: AiDraftBatchSummaryResult }>({
      type: 'AI_DRAFT_BATCH_SUMMARY',
      pr: targetPr,
      pendingPins,
    });
    if (!res.ok || !res.result) {
      throw new Error(res.ok ? 'Empty AI summary response.' : res.error);
    }
    return res.result.summaryNote;
  }, [pr, standalone, pendingPins]);

  return (
    <MotionConfig reducedMotion="user">
      <div className="pinpr-root" data-pinpr-ui="true">
        {/* Avatar Pin Markers, Vector Drawings, Region Boxes, Drag Marquee, Freeze/Motion Banners & Replay Highlight */}
        <PinOverlay
          pins={resolvedPins}
          pinsVisible={pinsVisible}
          activePinId={activePinId}
          hoveredPinId={hoveredPinId}
          hoveredTarget={effectiveHoverTarget}
          dragSelectionRect={dragSelectionRect}
          liveDrawing={liveDrawing}
          draftDrawing={activeDraftDrawing}
          mode={mode}
          frozen={frozen}
          timeScale={timeScale}
          recordingStartedAt={recordingStartedAt}
          replayHighlightRect={replayHighlightRect}
          onSelectPin={handleSelectPinById}
          onHoverPin={setHoveredPinId}
          onUnfreeze={handleUnfreeze}
          onStopRecording={stopMotionRecording}
          onSetTimeScale={applyTimeScale}
        />

        {/* Design Inspector HUD + Alt Distance Measurement Redlines (always mounted for exit animations) */}
        <InspectorTooltip
          active={mode === 'inspect'}
          element={effectiveInspectorEl}
          rect={effectiveInspectorRect}
          styles={effectiveInspectorStyles}
          reactComponent={effectiveInspectorComponent}
          lockedElement={lockedInspectEl}
          lockedRect={lockedInspectorRect}
          distanceMeasurement={distanceMeasurement}
          debugSource={effectiveInspectorDebugSource}
          ideScheme={settings.ideScheme}
        />

        {/* PR Impact / Diff Lens Overlay (always mounted so AnimatePresence exit animations play) */}
        <ImpactOverlay
          active={mode === 'impact'}
          loading={impactLoading}
          error={impactError}
          summary={impactSummary}
          matches={impactMatches}
          currentRoute={currentRoute}
          aiEnabled={aiEnabled}
          reviewGuide={reviewGuide}
          reviewGuideLoading={reviewGuideLoading}
          reviewGuideError={reviewGuideError}
          onGenerateReviewGuide={handleGenerateReviewGuide}
          onClose={handleCloseImpact}
          onRefresh={handleRefreshImpact}
          onNavigateRoute={handleNavigateImpactRoute}
          onPinElement={handlePinImpactElement}
        />

        {/* Create / View Pin Popover with Origin-Aware Transitions (instant pin switching) */}
        <AnimatePresence>
          {draftPin && mode !== 'recording' ? (
            <PinPopover
              key={`draft-${draftPin.id}`}
              mode="create"
              anchor={draftPin.anchor}
              context={draftPin.context}
              position={activeDraftPosition}
              recentSteps={draftPin.recentSteps}
              attachedMotionClip={pendingMotionClip}
              author={currentAuthor}
              pageTimeScale={timeScale}
              ideScheme={settings.ideScheme}
              reviewMode={settings.reviewMode ?? 'batch'}
              pendingCount={pendingPins.length}
              aiEnabled={aiEnabled}
              onPolishDraft={handlePolishDraftPin}
              onUpdateDraftDrawing={handleUpdateDraftDrawing}
              onPreviewMoveDraftPin={handlePreviewMoveDraftPin}
              onMoveDraftPin={handleMoveDraftPin}
              onRecordMotion={() => startMotionRecording(true)}
              onClearMotionClip={() => setPendingMotionClip(null)}
              onSubmit={(payload, delivery) => void handleCreatePin(payload, delivery)}
              onCancel={() => {
                setDraftPin(null);
                setPendingMotionClip(null);
              }}
            />
          ) : activePin && !draftPin ? (
            <PinPopover
              key={`view-${activePin.id}`}
              mode="view"
              pin={activePin}
              position={activePinPosition}
              isResolvedOnPage={Boolean(
                activePinResolved && activePinResolved.status !== 'detached' && activePinResolved.element
              )}
              isReplaying={isReplaying}
              pageTimeScale={timeScale}
              ideScheme={settings.ideScheme}
              movingToLinear={movingLinearPinId === activePin.id}
              pendingCount={pendingPins.length}
              submittingPending={submittingReview}
              onClose={() => setActivePinId(null)}
              onReply={(body) => void handleReplyPin(activePin, body)}
              onSetStatus={(status) => void handleSetPinStatus(activePin, status)}
              onUpdateDrawing={(drawing) =>
                activePin.isPending
                  ? void handleUpdatePendingPin({
                      ...activePin,
                      anchor: { ...activePin.anchor, drawing },
                    })
                  : void handleUpdatePinDrawing(activePin, drawing)
              }
              onUpdatePendingPin={(updated) => void handleUpdatePendingPin(updated)}
              onPostPendingNow={(p) => void handlePostSinglePending(p)}
              onOpenReviewSheet={() => {
                setActivePinId(null);
                setPrConfigOpen(false);
                setMode((m) => (m === 'draw' ? 'idle' : m));
                setReviewPopoverOpen(true);
              }}
              onCopyDeepLink={() => void handleCopyDeepLink(activePin)}
              onMoveToLinear={() => void handleMoveToLinear(activePin)}
              onDelete={() =>
                activePin.isPending
                  ? void handleDiscardPendingPin(activePin.id)
                  : void handleDeletePin(activePin)
              }
              onReplay={(steps) => void handleReplaySteps(steps, activePin.id)}
              onCopyForAi={() => void handleCopyPinForAi(activePin)}
            />
          ) : null}
        </AnimatePresence>

        {/* PR Inbox Drawer (always mounted; manages AnimatePresence internally) */}
        <InboxDrawer
          open={inboxOpen}
          pr={pr}
          pins={allVisiblePins}
          currentRoute={currentRoute}
          resolvedMap={resolvedMap}
          activePinId={activePinId}
          syncStatus={syncStatus}
          lastSyncedAt={lastSyncedAt}
          pendingCount={pendingPins.length}
          onClose={handleCloseInbox}
          onSelectPin={handleSelectPin}
          onNavigateAndSelect={handleNavigateAndSelect}
          onReplayPin={handleReplayPinFromInbox}
          onSubmitAllPending={handleSubmitAllFromInbox}
          onPostPendingNow={handlePostSinglePendingClick}
          onDiscardPending={handleDiscardPendingClick}
          onCopyAllForAi={handleCopyAllForAiClick}
          onRefresh={handleRefreshInbox}
        />

        {/* PR Quick Config Popover */}
        <AnimatePresence>
          {prConfigOpen && (
            <motion.div
              key="pr-config-card"
              className="pinpr-config-card"
              style={{
                left: '50%',
                bottom: 72,
                x: '-50%',
                transformOrigin: 'bottom center',
              }}
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{
                opacity: 0,
                scale: 0.96,
                y: 6,
                transition: { duration: 0.13, ease: [0.23, 1, 0.32, 1] },
              }}
              transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="pinpr-section-row">
                <span className="pinpr-config-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  {!pr || !pr.isDemo ? (
                    <GitHubIcon size={14} style={{ color: 'var(--pinpr-accent)' }} />
                  ) : (
                    <GitPullRequest size={14} style={{ color: 'var(--pinpr-accent)' }} />
                  )}
                  {pr
                    ? pr.isDemo
                      ? `Demo PR #${pr.prNumber}`
                      : `${pr.owner}/${pr.repo}#${pr.prNumber}`
                    : 'Link GitHub Pull Request'}
                  {pr &&
                    !pr.isDemo &&
                    (matchSource === 'learned' ||
                      matchSource === 'discovered' ||
                      matchSource === 'rule' ||
                      matchSource === 'manual') && (
                      <span
                        style={{
                          fontSize: 10,
                          fontWeight: 500,
                          padding: '1px 6px',
                          borderRadius: 5,
                          backgroundColor:
                            matchSource === 'learned' || matchSource === 'discovered'
                              ? 'var(--pinpr-sky-soft)'
                              : 'var(--pinpr-surface-2)',
                          color:
                            matchSource === 'learned' || matchSource === 'discovered'
                              ? 'var(--pinpr-sky)'
                              : 'var(--pinpr-text-muted)',
                          border: '1px solid var(--pinpr-border)',
                        }}
                      >
                        {matchSource === 'learned'
                          ? 'Auto-cached'
                          : matchSource === 'discovered'
                            ? 'Auto-found'
                            : matchSource === 'rule'
                              ? 'Rule'
                              : 'Manual'}
                      </span>
                    )}
                </span>
                <button
                  type="button"
                  className="pinpr-icon-btn"
                  onClick={() => setPrConfigOpen(false)}
                  title="Close"
                >
                  <X size={14} />
                </button>
              </div>

              {syncStatus === 'unauthenticated' && !pr?.isDemo ? (
                <div className="pinpr-config-alert" role="alert">
                  <AlertCircle size={14} style={{ flexShrink: 0, marginTop: 1, color: '#f87171' }} />
                  <div className="pinpr-config-alert-body">
                    <div className="pinpr-config-alert-title">
                      {settings.hasGithubToken || settings.githubUser
                        ? 'GitHub session expired'
                        : 'GitHub not connected'}
                    </div>
                    <div className="pinpr-config-alert-desc">
                      {settings.hasGithubToken || settings.githubUser
                        ? `GitHub rejected your stored token${
                            syncError ? ` (${syncError})` : ''
                          }. Re-authenticate in Settings to resume syncing.`
                        : 'Sign in with GitHub in Calque Settings to sync comments on this PR.'}
                    </div>
                    {!standalone && (
                      <div>
                        <button
                          type="button"
                          className="pinpr-btn pinpr-btn--primary pinpr-btn--sm"
                          onClick={() => {
                            setPrConfigOpen(false);
                            void sendRuntimeMessage({ type: 'OPEN_OPTIONS' });
                          }}
                        >
                          <GitHubIcon size={12} />
                          {settings.hasGithubToken || settings.githubUser
                            ? 'Re-authenticate'
                            : 'Connect GitHub'}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ) : syncError ? (
                <div className="pinpr-config-alert" role="alert">
                  <AlertCircle size={14} style={{ flexShrink: 0, marginTop: 1, color: '#f87171' }} />
                  <div className="pinpr-config-alert-body">
                    <div className="pinpr-config-alert-desc">{syncError}</div>
                  </div>
                </div>
              ) : null}

              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  type="text"
                  className="pinpr-input"
                  placeholder="owner/repo#123 or PR URL"
                  value={prInputText}
                  onChange={(e) => {
                    setPrInputText(e.target.value);
                    setPrInputError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleApplyPrInput();
                    }
                  }}
                />
                <button
                  type="button"
                  className="pinpr-btn pinpr-btn--primary"
                  onClick={() => void handleApplyPrInput()}
                >
                  Link
                </button>
              </div>

              {prInputError && (
                <span style={{ fontSize: 11, color: '#fca5a5' }}>{prInputError}</span>
              )}

              <div className="pinpr-footer-actions">
                <div className="pinpr-footer-group">
                  <button
                    type="button"
                    className="pinpr-btn pinpr-btn--secondary pinpr-btn--sm"
                    onClick={() => {
                      setPrConfigOpen(false);
                      void syncNow(pr, { force: true });
                    }}
                  >
                    <RefreshCw size={11} />
                    Sync Now
                  </button>
                  {!pr?.isDemo && (
                    <button
                      type="button"
                      className="pinpr-btn pinpr-btn--secondary pinpr-btn--sm"
                      onClick={() => void handleSwitchToDemoPr()}
                    >
                      Demo #42
                    </button>
                  )}
                </div>

                {!standalone && (
                  <button
                    type="button"
                    className="pinpr-btn pinpr-btn--secondary pinpr-btn--sm"
                    onClick={() => {
                      setPrConfigOpen(false);
                      void sendRuntimeMessage({ type: 'OPEN_OPTIONS' });
                    }}
                  >
                    <Settings size={11} />
                    Settings
                  </button>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Draggable Floating Toolbar */}
        <Toolbar
          mode={mode}
          drawShape={drawShape}
          drawColor={drawColor}
          drawStrokeWidth={drawStrokeWidth}
          frozen={frozen}
          timeScale={timeScale}
          inboxOpen={inboxOpen}
          pinsVisible={pinsVisible}
          openPinsCount={openPinsCount}
          fixedPinsCount={fixedPinsCount}
          impactCount={impactMatches.length}
          soundNotifications={settings.soundNotifications}
          pr={pr}
          syncStatus={syncStatus}
          demoPersona={settings.demoPersona}
          pendingPins={pendingPins}
          submittingReview={submittingReview}
          reviewPopoverOpen={reviewPopoverOpen}
          reviewError={reviewError}
          reviewItemErrors={reviewItemErrors}
          aiEnabled={aiEnabled}
          onDraftSummaryNote={handleDraftBatchSummary}
          onDismissReviewError={handleDismissReviewError}
          onToggleReviewPopover={handleToggleReviewPopover}
          onSubmitReview={handleSubmitReviewClick}
          onPostSinglePending={handlePostSinglePendingClick}
          onDiscardPending={handleDiscardPendingClick}
          onDiscardAllPending={handleDiscardAllPendingClick}
          onSelectPendingPin={handleSelectPendingPin}
          onTogglePinMode={handleTogglePinMode}
          onToggleDrawMode={handleToggleDrawMode}
          onSelectDrawShape={setDrawShape}
          onSelectDrawColor={setDrawColor}
          onSelectDrawStrokeWidth={setDrawStrokeWidth}
          onToggleFreeze={handleToggleFreeze}
          onToggleSlowMo={toggleSlowMo}
          onToggleRecordMotion={handleToggleRecordMotion}
          onToggleInspect={handleToggleInspect}
          onToggleImpact={handleToggleImpact}
          onToggleInbox={handleToggleInbox}
          onTogglePinsVisible={handleTogglePinsVisible}
          onToggleSound={handleToggleSoundClick}
          onClickPrPill={handleClickPrPill}
          onToggleDemoPersona={handleToggleDemoPersonaClick}
        />

        {/* Sonner-Style Stacked Notifications with Swipe-to-Dismiss & Hover-to-Pause */}
        <div
          className="pinpr-sonner-stack"
          aria-live="polite"
          style={{ pointerEvents: sonners.length > 0 ? 'auto' : 'none' }}
          onMouseEnter={pauseSonnerTimers}
          onMouseLeave={resumeSonnerTimers}
        >
          <AnimatePresence mode="popLayout" initial={false}>
            {sonners.map((item) => (
              <SonnerCard key={item.id} item={item} onDismiss={dismissSonner} />
            ))}
          </AnimatePresence>
        </div>
      </div>
    </MotionConfig>
  );
};

export const App: React.FC<AppProps> = (props) => (
  <PinPrErrorBoundary>
    <AppInner {...props} />
  </PinPrErrorBoundary>
);
