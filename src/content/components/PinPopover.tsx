import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  ArrowUpRight,
  Bug,
  Check,
  CheckCircle2,
  ChevronRight,
  Circle,
  Clock,
  Code2,
  ExternalLink,
  GripVertical,
  HelpCircle,
  Layers,
  Link2,
  Loader2,
  Minus,
  Palette,
  Pencil,
  Play,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Trash2,
  Type,
  Wrench,
  X,
} from 'lucide-react';
import { GitHubIcon, LinearIcon } from '../../shared/BrandIcons';
import { buildIdeUrl } from '../../shared/protocol';
import {
  DRAW_COLORS,
  type ActionStep,
  type AiPolishPinResult,
  type AnchorDrawing,
  type DebugSourceInfo,
  type DrawShapeKind,
  type ElementAnchor,
  type IdeScheme,
  type MotionClip,
  type PinCategory,
  type PinContext,
  type PinStatus,
  type PinThread,
  type ReviewSubmissionMode,
} from '../../shared/types';
import type { SlowMoRate } from '../main-world';
import { MotionPlayer } from './MotionPlayer';

export interface CreatePinPayload {
  body: string;
  category: PinCategory;
  replaySteps?: ActionStep[];
  motionClip?: MotionClip;
}

export interface PinPopoverCreateProps {
  mode: 'create';
  anchor: ElementAnchor;
  context: PinContext;
  position: { x: number; y: number };
  recentSteps: ActionStep[];
  attachedMotionClip: MotionClip | null;
  author: string;
  ideScheme?: IdeScheme;
  reviewMode?: ReviewSubmissionMode;
  pendingCount?: number;
  pageTimeScale?: SlowMoRate;
  aiEnabled?: boolean;
  onPolishDraft?: (input: {
    draftBody: string;
    currentCategory: PinCategory;
    replayStepLabels?: string[];
    motionClip?: MotionClip | null;
  }) => Promise<AiPolishPinResult>;
  onUpdateDraftDrawing?: (drawing: AnchorDrawing) => void;
  onPreviewMoveDraftPin?: (point: { x: number; y: number } | null) => void;
  onMoveDraftPin?: (x: number, y: number) => void;
  onRecordMotion: () => void;
  onClearMotionClip?: () => void;
  onSubmit: (payload: CreatePinPayload, delivery: ReviewSubmissionMode) => void;
  onCancel: () => void;
}

export interface PinPopoverViewProps {
  mode: 'view';
  pin: PinThread;
  position: { x: number; y: number };
  isResolvedOnPage: boolean;
  isReplaying: boolean;
  ideScheme: IdeScheme;
  movingToLinear?: boolean;
  pendingCount?: number;
  submittingPending?: boolean;
  pageTimeScale?: SlowMoRate;
  onClose: () => void;
  onReply: (body: string) => void;
  onSetStatus: (status: PinStatus) => void;
  onUpdateDrawing?: (drawing: AnchorDrawing) => void;
  onUpdatePendingPin?: (updated: PinThread) => void;
  onPostPendingNow?: (pin: PinThread) => void;
  onOpenReviewSheet?: () => void;
  onCopyDeepLink: () => void;
  onMoveToLinear: () => void;
  onDelete: () => void;
  onReplay: (steps: ActionStep[]) => void;
  onCopyForAi: () => void;
}

export type PinPopoverProps = PinPopoverCreateProps | PinPopoverViewProps;

const CATEGORIES: Array<{ id: PinCategory; label: string; icon: React.ReactNode }> = [
  { id: 'design', label: 'Design', icon: <Palette size={11} /> },
  { id: 'motion', label: 'Motion', icon: <Activity size={11} /> },
  { id: 'copy', label: 'Copy', icon: <Type size={11} /> },
  { id: 'bug', label: 'Bug', icon: <Bug size={11} /> },
  { id: 'question', label: 'Question', icon: <HelpCircle size={11} /> },
];

const DRAWING_SHAPE_META: Record<DrawShapeKind, { label: string; icon: React.ReactNode }> = {
  rect: { label: 'Box', icon: <Square size={12} /> },
  ellipse: { label: 'Ellipse', icon: <Circle size={12} /> },
  arrow: { label: 'Arrow', icon: <ArrowUpRight size={13} /> },
  line: { label: 'Line', icon: <Minus size={13} /> },
  freehand: { label: 'Freehand', icon: <Pencil size={11} /> },
};

const POPOVER_STROKE_WIDTHS: Array<{ value: number; label: string }> = [
  { value: 2, label: 'Thin stroke (2px)' },
  { value: 3, label: 'Medium stroke (3px)' },
  { value: 5, label: 'Thick stroke (5px)' },
];

function matchStrokeOption(width: number | undefined): number {
  const w = width ?? 2.5;
  if (w < 2.5) return 2;
  if (w <= 4) return 3;
  return 5;
}

const DrawingControlsBar: React.FC<{
  drawing: AnchorDrawing;
  onChange: (next: AnchorDrawing) => void;
}> = ({ drawing, onChange }) => {
  const meta = DRAWING_SHAPE_META[drawing.shape] ?? DRAWING_SHAPE_META.arrow;
  const activeStroke = matchStrokeOption(drawing.strokeWidth);

  return (
    <div className="calque-drawing-bar" role="group" aria-label="Drawing annotation style">
      <span className="calque-drawing-bar-label">
        <span
          className="calque-drawing-bar-dot"
          style={{ backgroundColor: drawing.color }}
          aria-hidden="true"
        />
        {meta.icon}
        <span>{meta.label}</span>
      </span>

      <div className="calque-drawing-bar-controls">
        <div className="calque-draw-swatches" role="group" aria-label="Shape color">
          {DRAW_COLORS.map((c) => {
            const active = drawing.color.toLowerCase() === c.hex.toLowerCase();
            return (
              <button
                key={c.id}
                type="button"
                className={`calque-swatch ${active ? 'calque-swatch--active' : ''}`}
                style={{ backgroundColor: c.hex }}
                onClick={() => onChange({ ...drawing, color: c.hex })}
                aria-label={`Set drawing color to ${c.label}`}
                aria-pressed={active}
                title={c.label}
              />
            );
          })}
        </div>

        <div className="calque-draw-sep" />

        <div className="calque-draw-group" role="group" aria-label="Stroke width">
          {POPOVER_STROKE_WIDTHS.map((sw) => {
            const active = activeStroke === sw.value;
            return (
              <button
                key={sw.value}
                type="button"
                className={`calque-stroke-btn ${active ? 'calque-stroke-btn--active' : ''}`}
                onClick={() => onChange({ ...drawing, strokeWidth: sw.value })}
                aria-label={sw.label}
                aria-pressed={active}
                title={sw.label}
              >
                <span className="calque-stroke-bar" style={{ height: sw.value }} />
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};

function formatRelativeTime(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 15) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const days = Math.floor(hr / 24);
  return `${days}d ago`;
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

function elementBadgeLabel(anchor: ElementAnchor): string {
  if (anchor.reactComponent) return anchor.reactComponent;
  if (anchor.testId) return `[data-testid="${anchor.testId}"]`;
  if (anchor.ariaLabel) return `"${anchor.ariaLabel}"`;
  if (anchor.textSnippet) return `"${anchor.textSnippet.slice(0, 32)}"`;
  return anchor.cssSelector.slice(0, 40);
}

function formatDebugSourceLabel(source: DebugSourceInfo): string {
  const normalized = source.fileName.replace(/\\/g, '/');
  const base = normalized.split('/').pop() || source.fileName;
  return source.lineNumber ? `${base}:${source.lineNumber}` : base;
}

const POPOVER_EASE = [0.23, 1, 0.32, 1] as const;

interface PopoverRectState {
  left: number;
  top: number;
  width: number;
  height: number;
}

function clampPopoverToViewport(
  left: number,
  top: number,
  width: number,
  height: number
): PopoverRectState {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const margin = 12;
  const clampedLeft = Math.max(margin, Math.min(left, vw - width - margin));
  const clampedTop = Math.max(margin, Math.min(top, vh - height - margin));
  return { left: clampedLeft, top: clampedTop, width, height };
}

function computePopoverCoords(
  position: { x: number; y: number },
  width: number,
  height: number
): PopoverRectState {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const margin = 12;
  const bottomSafe = 72; // leave room for toolbar

  // Leave clear breathing room past the 32×32 teardrop pin marker so the marker & tether stay visible
  let left = position.x + 48;
  if (left + width > vw - margin) {
    left = position.x - width - 20;
  }
  left = Math.max(margin, Math.min(left, vw - width - margin));

  let top = position.y - 44;
  if (top + height > vh - bottomSafe) {
    top = vh - height - bottomSafe;
  }
  top = Math.max(margin, top);

  return { left, top, width, height };
}

export interface TetherGeometry {
  path: string;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
}

function rayRoundedRectBoundary(
  dx: number,
  dy: number,
  halfW: number,
  halfH: number,
  radius: number
): { hx: number; hy: number; nx: number; ny: number } {
  const r = Math.max(0.001, Math.min(radius, halfW, halfH));
  const iw = halfW - r;
  const ih = halfH - r;
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  const sx = dx < 0 ? -1 : 1;
  const sy = dy < 0 ? -1 : 1;

  if (ax === 0 && ay === 0) {
    return { hx: 0, hy: -halfH, nx: 0, ny: -1 };
  }

  // Right/left straight segment
  if (ax > 0) {
    const t = halfW / ax;
    const y = t * ay;
    if (y <= ih) {
      return { hx: sx * halfW, hy: sy * y, nx: sx, ny: 0 };
    }
  }

  // Top/bottom straight segment
  if (ay > 0) {
    const t = halfH / ay;
    const x = t * ax;
    if (x <= iw) {
      return { hx: sx * x, hy: sy * halfH, nx: 0, ny: sy };
    }
  }

  // Exact intersection with the rounded corner quarter-circle centered at (iw, ih)
  const a = ax * ax + ay * ay;
  const b = -2 * (ax * iw + ay * ih);
  const c = iw * iw + ih * ih - r * r;
  const disc = Math.max(0, b * b - 4 * a * c);
  const t = (-b + Math.sqrt(disc)) / (2 * a);
  const hx = t * ax;
  const hy = t * ay;
  const nLen = Math.hypot(hx - iw, hy - ih) || 1;
  return {
    hx: sx * hx,
    hy: sy * hy,
    nx: sx * ((hx - iw) / nLen),
    ny: sy * ((hy - ih) / nLen),
  };
}

/**
 * Computes a C1-continuous S-curve cubic Bezier tether from the 32×32 teardrop
 * pin marker (whose tip sits at `pinPos`) to the popover's `14px` rounded
 * border. Intersects the ray from card center to pin center with the rounded
 * rectangle so the anchor glides continuously around all four corners while
 * maintaining a graceful S-curve Bezier everywhere.
 */
export function computePinTetherGeometry(
  pinPos: { x: number; y: number },
  card: PopoverRectState
): TetherGeometry | null {
  // `.pinpr-pin-marker` is 32×32 with `transform: translate(0, -100%)`
  const pinCenterX = pinPos.x + 16;
  const pinCenterY = pinPos.y - 16;
  const pinRadius = 17;

  const halfW = card.width / 2;
  const halfH = card.height / 2;
  const cardCenterX = card.left + halfW;
  const cardCenterY = card.top + halfH;

  // Match `.pinpr-popover { border-radius: 14px }`
  const cornerRadius = Math.min(14, halfW, halfH);
  const innerLeft = card.left + cornerRadius;
  const innerRight = card.left + card.width - cornerRadius;
  const innerTop = card.top + cornerRadius;
  const innerBottom = card.top + card.height - cornerRadius;

  // Hide tether when the pin badge lies inside or right against the rounded popover card
  const coreX = Math.max(innerLeft, Math.min(innerRight, pinCenterX));
  const coreY = Math.max(innerTop, Math.min(innerBottom, pinCenterY));
  if (Math.hypot(pinCenterX - coreX, pinCenterY - coreY) <= cornerRadius + 4) {
    return null;
  }

  const dx = pinCenterX - cardCenterX;
  const dy = pinCenterY - cardCenterY;

  // Exact anchor on the 14px rounded border
  const borderHit = rayRoundedRectBoundary(dx, dy, halfW, halfH, cornerRadius);
  const endX = cardCenterX + borderHit.hx;
  const endY = cardCenterY + borderHit.hy;

  const chordX = endX - pinCenterX;
  const chordY = endY - pinCenterY;
  const dist = Math.hypot(chordX, chordY);
  if (dist <= pinRadius + 4) {
    return null;
  }

  // Smoothly rotating outward tangent normal (wider 56px blend radius makes corner S-curve transitions silky)
  const tangentRadius = Math.min(56, halfW * 0.45, halfH * 0.45);
  const tangentHit = rayRoundedRectBoundary(dx, dy, halfW, halfH, tangentRadius);
  const tnx = tangentHit.nx;
  const tny = tangentHit.ny;

  const ux = chordX / dist;
  const uy = chordY / dist;
  const startDirX = ux * 0.55 - tnx * 0.45;
  const startDirY = uy * 0.55 - tny * 0.45;
  const startDirLen = Math.hypot(startDirX, startDirY) || 1;
  const sdx = startDirX / startDirLen;
  const sdy = startDirY / startDirLen;

  const startX = pinCenterX + sdx * pinRadius;
  const startY = pinCenterY + sdy * pinRadius;

  const span = Math.hypot(endX - startX, endY - startY);
  const handleLen = Math.min(span * 0.46, 128);

  const cp1x = startX - tnx * handleLen;
  const cp1y = startY - tny * handleLen;
  const cp2x = endX + tnx * handleLen;
  const cp2y = endY + tny * handleLen;

  const path = `M ${startX.toFixed(1)} ${startY.toFixed(1)} C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${endX.toFixed(1)} ${endY.toFixed(1)}`;
  return { path, startX, startY, endX, endY };
}

function isInteractiveHeaderTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest('button, a, input, textarea, select, [role="button"]'));
}

interface MorphLabelProps {
  stateKey: string;
  children: React.ReactNode;
}

const MorphLabel: React.FC<MorphLabelProps> = ({ stateKey, children }) => (
  <span
    style={{
      display: 'inline-grid',
      alignItems: 'center',
      justifyItems: 'center',
      overflow: 'hidden',
    }}
  >
    <AnimatePresence mode="sync" initial={false}>
      <motion.span
        key={stateKey}
        initial={{ opacity: 0, y: -6 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 6 }}
        transition={{ type: 'spring', duration: 0.24, bounce: 0 }}
        style={{
          gridArea: '1 / 1',
          display: 'inline-flex',
          alignItems: 'center',
          gap: 5,
        }}
      >
        {children}
      </motion.span>
    </AnimatePresence>
  </span>
);

export const PinPopover: React.FC<PinPopoverProps> = (props) => {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [portalTarget, setPortalTarget] = useState<Element | null>(null);
  const [coords, setCoords] = useState<PopoverRectState>(() =>
    computePopoverCoords(props.position, 432, 390)
  );
  const [manualPos, setManualPos] = useState<{ left: number; top: number } | null>(null);
  const manualPosRef = useRef<{ left: number; top: number } | null>(null);
  manualPosRef.current = manualPos;
  const [isDragging, setIsDragging] = useState(false);
  const [isDraggingPin, setIsDraggingPin] = useState(false);
  const [draggingPinPos, setDraggingPinPos] = useState<{ x: number; y: number } | null>(null);
  const dragSessionRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startLeft: number;
    startTop: number;
    width: number;
    height: number;
  } | null>(null);
  const pinDragSessionRef = useRef<{
    pointerId: number;
    offsetX: number;
    offsetY: number;
    lastX: number;
    lastY: number;
  } | null>(null);
  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>(() => ({
    w: typeof window !== 'undefined' ? Math.max(1, window.innerWidth) : 1280,
    h: typeof window !== 'undefined' ? Math.max(1, window.innerHeight) : 800,
  }));

  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    setPortalTarget(el.closest('.pinpr-root') ?? document.body);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => {
      setViewportSize({
        w: Math.max(1, window.innerWidth),
        h: Math.max(1, window.innerHeight),
      });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const handleHeaderPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      if (isInteractiveHeaderTarget(e.target)) return;
      e.stopPropagation();

      const el = cardRef.current;
      const width = el?.offsetWidth || coords.width || 432;
      const height = el?.offsetHeight || coords.height || 390;

      dragSessionRef.current = {
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startLeft: coords.left,
        startTop: coords.top,
        width,
        height,
      };
      setIsDragging(true);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unavailable
      }
    },
    [coords.left, coords.top, coords.width, coords.height]
  );

  const handleHeaderPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const session = dragSessionRef.current;
    if (!session || e.pointerId !== session.pointerId) return;
    e.stopPropagation();
    const rawLeft = session.startLeft + (e.clientX - session.startClientX);
    const rawTop = session.startTop + (e.clientY - session.startClientY);
    const clamped = clampPopoverToViewport(rawLeft, rawTop, session.width, session.height);
    manualPosRef.current = { left: clamped.left, top: clamped.top };
    setManualPos({ left: clamped.left, top: clamped.top });
    setCoords(clamped);
  }, []);

  const finishHeaderDrag = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const session = dragSessionRef.current;
    if (!session || e.pointerId !== session.pointerId) return;
    dragSessionRef.current = null;
    setIsDragging(false);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
  }, []);

  const handleHeaderDoubleClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (isInteractiveHeaderTarget(e.target)) return;
    e.stopPropagation();
    manualPosRef.current = null;
    setManualPos(null);
  }, []);

  const canDragDraftPin =
    props.mode === 'create' &&
    Boolean(props.onMoveDraftPin) &&
    !props.anchor.drawing &&
    !props.anchor.region;

  const handlePinMarkerPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!canDragDraftPin || e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();

      // Lock the comment popover in place while dragging the pin marker so the card stays still
      if (!manualPosRef.current) {
        const locked = { left: coords.left, top: coords.top };
        manualPosRef.current = locked;
        setManualPos(locked);
      }

      const startX = props.position.x;
      const startY = props.position.y;
      pinDragSessionRef.current = {
        pointerId: e.pointerId,
        offsetX: e.clientX - startX,
        offsetY: e.clientY - startY,
        lastX: startX,
        lastY: startY,
      };
      setIsDraggingPin(true);
      setDraggingPinPos({ x: startX, y: startY });
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unavailable
      }
    },
    [canDragDraftPin, coords.left, coords.top, props.position.x, props.position.y]
  );

  const handlePinMarkerPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const session = pinDragSessionRef.current;
      if (!session || e.pointerId !== session.pointerId) return;
      e.stopPropagation();
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
      const nextX = Math.max(4, Math.min(vw - 4, e.clientX - session.offsetX));
      const nextY = Math.max(4, Math.min(vh - 4, e.clientY - session.offsetY));
      session.lastX = nextX;
      session.lastY = nextY;
      setDraggingPinPos({ x: nextX, y: nextY });
      if (props.mode === 'create') {
        props.onPreviewMoveDraftPin?.({ x: nextX, y: nextY });
      }
    },
    [props]
  );

  const handlePinMarkerPointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const session = pinDragSessionRef.current;
      if (!session || e.pointerId !== session.pointerId) return;
      e.stopPropagation();
      pinDragSessionRef.current = null;
      setIsDraggingPin(false);
      setDraggingPinPos(null);
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
      if (props.mode === 'create') {
        props.onPreviewMoveDraftPin?.(null);
        props.onMoveDraftPin?.(session.lastX, session.lastY);
      }
    },
    [props]
  );

  const handlePinMarkerPointerCancel = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const session = pinDragSessionRef.current;
      if (!session || e.pointerId !== session.pointerId) return;
      pinDragSessionRef.current = null;
      setIsDraggingPin(false);
      setDraggingPinPos(null);
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
      if (props.mode === 'create') {
        props.onPreviewMoveDraftPin?.(null);
      }
    },
    [props]
  );

  // Create-mode state
  const [category, setCategory] = useState<PinCategory>(
    props.mode === 'create' && props.attachedMotionClip ? 'motion' : 'design'
  );
  const [body, setBody] = useState('');
  const [includeSteps, setIncludeSteps] = useState(
    props.mode === 'create' ? props.recentSteps.length > 0 : false
  );
  const [stepsExpanded, setStepsExpanded] = useState(false);
  const [editableSteps, setEditableSteps] = useState<ActionStep[]>(
    props.mode === 'create' ? props.recentSteps : []
  );
  const [localMotionClip, setLocalMotionClip] = useState<MotionClip | null>(
    props.mode === 'create' ? props.attachedMotionClip : null
  );
  const [categoryTouched, setCategoryTouched] = useState(false);
  const categoryTouchedRef = useRef(false);
  categoryTouchedRef.current = categoryTouched;
  const [polishing, setPolishing] = useState(false);
  const [previousBody, setPreviousBody] = useState<string | null>(null);
  const [previousCategory, setPreviousCategory] = useState<PinCategory | null>(null);
  const [suggestedCategoryChip, setSuggestedCategoryChip] = useState<PinCategory | null>(null);
  const [polishError, setPolishError] = useState<string | null>(null);
  const shouldRefocusAfterPolishRef = useRef(false);

  useEffect(() => {
    if (!polishing && shouldRefocusAfterPolishRef.current) {
      shouldRefocusAfterPolishRef.current = false;
      textareaRef.current?.focus();
    }
  }, [polishing]);

  // View-mode state
  const [replyText, setReplyText] = useState('');
  const [copiedAi, setCopiedAi] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editingPending, setEditingPending] = useState(false);
  const [editBody, setEditBody] = useState(props.mode === 'view' ? props.pin.body : '');
  const [editCategory, setEditCategory] = useState<PinCategory>(
    props.mode === 'view' ? props.pin.category : 'design'
  );

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const editTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const copiedAiTimerRef = useRef<number | null>(null);
  const copiedLinkTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copiedAiTimerRef.current !== null) window.clearTimeout(copiedAiTimerRef.current);
      if (copiedLinkTimerRef.current !== null) window.clearTimeout(copiedLinkTimerRef.current);
    };
  }, []);

  // Sync attachedMotionClip in create mode when a new recording finishes
  useEffect(() => {
    if (props.mode === 'create') {
      setLocalMotionClip(props.attachedMotionClip);
      if (props.attachedMotionClip) {
        setCategory('motion');
      }
    }
  }, [props.mode, props.mode === 'create' ? props.attachedMotionClip : null]);

  // Reset view-mode transient states when switching pins
  const viewPinId = props.mode === 'view' ? props.pin.id : null;
  const viewPinBody = props.mode === 'view' ? props.pin.body : '';
  const viewPinCategory = props.mode === 'view' ? props.pin.category : 'design';
  useEffect(() => {
    setReplyText('');
    setCopiedAi(false);
    setCopiedLink(false);
    setConfirmDelete(false);
    setEditingPending(false);
    setEditBody(viewPinBody);
    setEditCategory(viewPinCategory);
  }, [viewPinId]);

  useEffect(() => {
    if (editingPending) {
      const id = window.setTimeout(() => {
        editTextareaRef.current?.focus();
      }, 20);
      return () => window.clearTimeout(id);
    }
    return undefined;
  }, [editingPending]);

  // Auto-focus textarea in create mode
  useEffect(() => {
    if (props.mode === 'create') {
      const id = window.setTimeout(() => {
        textareaRef.current?.focus();
      }, 20);
      return () => window.clearTimeout(id);
    }
    return undefined;
  }, [props.mode]);

  // Smart viewport clamping + ResizeObserver for dynamic height changes (e.g. expanding steps)
  useLayoutEffect(() => {
    const el = cardRef.current;
    const clampToViewport = () => {
      const width = el?.offsetWidth || 432;
      const height = el?.offsetHeight || 390;
      const dragged = manualPosRef.current;
      const next = dragged
        ? clampPopoverToViewport(dragged.left, dragged.top, width, height)
        : computePopoverCoords(props.position, width, height);
      setCoords((prev) =>
        prev.left === next.left &&
        prev.top === next.top &&
        prev.width === next.width &&
        prev.height === next.height
          ? prev
          : next
      );
    };

    clampToViewport();

    if (!el || typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const observer = new ResizeObserver(() => {
      clampToViewport();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [
    props.position.x,
    props.position.y,
    props.mode,
    manualPos?.left,
    manualPos?.top,
    viewportSize.w,
    viewportSize.h,
    viewPinId,
    stepsExpanded,
    editingPending,
    localMotionClip,
    props.mode === 'view' ? props.pin.replies.length : 0,
    props.mode === 'view' ? props.pin.status : null,
  ]);

  // Origin-aware transformOrigin pointing right back at the pin trigger
  const originX = Math.max(0, Math.min(coords.width, Math.round(props.position.x - coords.left)));
  const originY = Math.max(0, Math.min(coords.height, Math.round(props.position.y - coords.top)));
  const transformOrigin = `${originX}px ${originY}px`;

  const effectivePinPos = draggingPinPos ?? props.position;
  const showAnchorLink = props.mode === 'create' || props.isResolvedOnPage;
  const tetherColor =
    props.mode === 'create'
      ? (props.anchor.drawing?.color ?? '#FA520F')
      : props.pin.isPending
        ? '#F59E0B'
        : props.pin.status === 'fixed'
          ? '#A855F7'
          : props.pin.status === 'resolved'
            ? '#10B981'
            : (props.pin.anchor.drawing?.color ?? '#FA520F');
  const tetherGeometry = showAnchorLink ? computePinTetherGeometry(effectivePinPos, coords) : null;

  const anchorPortal =
    portalTarget && showAnchorLink
      ? createPortal(
          <div className="pinpr-popover-anchor-layer">
            {tetherGeometry && (
              <svg
                className="pinpr-popover-tether-svg"
                viewBox={`0 0 ${viewportSize.w} ${viewportSize.h}`}
                aria-hidden="true"
              >
                <path
                  d={tetherGeometry.path}
                  fill="none"
                  stroke="rgba(10, 11, 15, 0.5)"
                  strokeWidth="4"
                  strokeLinecap="round"
                />
                <path
                  d={tetherGeometry.path}
                  fill="none"
                  stroke={tetherColor}
                  strokeWidth={isDragging || isDraggingPin ? '2.1' : '1.75'}
                  strokeLinecap="round"
                  opacity={isDragging || isDraggingPin ? 0.96 : 0.8}
                />
                <circle
                  cx={tetherGeometry.endX}
                  cy={tetherGeometry.endY}
                  r="3.5"
                  fill={tetherColor}
                  stroke="#0f1014"
                  strokeWidth="1.4"
                />
              </svg>
            )}

            {props.mode === 'create' && (
              <div
                className="pinpr-pin-anchor pinpr-pin-anchor--draft"
                style={{ left: effectivePinPos.x, top: effectivePinPos.y }}
              >
                <span
                  className="pinpr-draft-pin-tip"
                  style={{ backgroundColor: tetherColor }}
                  aria-hidden="true"
                />
                <motion.div
                  className={`pinpr-pin-marker pinpr-pin-marker--draft ${
                    canDragDraftPin ? 'pinpr-pin-marker--draggable' : ''
                  } ${isDraggingPin ? 'pinpr-pin-marker--dragging' : ''}`}
                  style={{
                    backgroundColor: tetherColor,
                    borderColor: tetherColor,
                  }}
                  title={canDragDraftPin ? 'Drag to reposition pin' : undefined}
                  initial={{ opacity: 0, scale: 0.72 }}
                  animate={{ opacity: 1, scale: isDraggingPin ? 1.08 : 1 }}
                  exit={{ opacity: 0, scale: 0.8 }}
                  transition={{ type: 'spring', duration: 0.24, bounce: 0.16 }}
                  onPointerDown={handlePinMarkerPointerDown}
                  onPointerMove={handlePinMarkerPointerMove}
                  onPointerUp={handlePinMarkerPointerUp}
                  onPointerCancel={handlePinMarkerPointerCancel}
                  onClick={(e) => e.stopPropagation()}
                >
                  {!isDraggingPin && (
                    <span
                      className="pinpr-pin-pulse pinpr-pin-pulse--draft"
                      style={{ borderColor: tetherColor }}
                    />
                  )}
                  <span>{getInitials(props.author)}</span>
                </motion.div>
              </div>
            )}
          </div>,
          portalTarget
        )
      : null;

  if (props.mode === 'create') {
    const canSubmit = body.trim().length > 0 && !polishing;
    const createIdeScheme: IdeScheme = props.ideScheme ?? 'cursor';
    const reviewMode: ReviewSubmissionMode = props.reviewMode ?? 'batch';
    const isBatchDefault = reviewMode === 'batch';

    const handleSubmit = (delivery: ReviewSubmissionMode) => {
      if (!canSubmit) return;
      props.onSubmit(
        {
          body: body.trim(),
          category,
          replaySteps: includeSteps && editableSteps.length > 0 ? editableSteps : undefined,
          motionClip: localMotionClip ?? undefined,
        },
        delivery
      );
    };

    const removeStep = (idx: number) => {
      setEditableSteps((prev) => prev.filter((_, i) => i !== idx));
    };

    const handleClearMotion = () => {
      setLocalMotionClip(null);
      props.onClearMotionClip?.();
    };

    const handlePolishDraft = async () => {
      if (!props.onPolishDraft || polishing || !body.trim()) return;
      setPolishing(true);
      setPolishError(null);
      setSuggestedCategoryChip(null);
      const originalDraft = body;
      const originalCategory = category;
      try {
        const res = await props.onPolishDraft({
          draftBody: originalDraft,
          currentCategory: originalCategory,
          replayStepLabels:
            includeSteps && editableSteps.length > 0
              ? editableSteps.map((s) => s.label)
              : undefined,
          motionClip: localMotionClip,
        });
        setPreviousBody(originalDraft);
        setPreviousCategory(originalCategory);
        setBody(res.body);
        if (res.categoryChanged) {
          if (!categoryTouchedRef.current) {
            setCategory(res.suggestedCategory);
          } else {
            setSuggestedCategoryChip(res.suggestedCategory);
          }
        }
        shouldRefocusAfterPolishRef.current = true;
      } catch (err: unknown) {
        setPolishError(err instanceof Error ? err.message : 'Failed to polish note with AI.');
        shouldRefocusAfterPolishRef.current = true;
      } finally {
        setPolishing(false);
      }
    };

    const handleUndoPolish = () => {
      if (previousBody === null) return;
      setBody(previousBody);
      if (previousCategory !== null) {
        setCategory(previousCategory);
      }
      setPreviousBody(null);
      setPreviousCategory(null);
      setSuggestedCategoryChip(null);
      setPolishError(null);
      textareaRef.current?.focus();
    };

    const suggestedCategoryMeta = suggestedCategoryChip
      ? CATEGORIES.find((c) => c.id === suggestedCategoryChip)
      : null;

    return (
      <>
        {anchorPortal}
        <motion.div
          ref={cardRef}
          className={`pinpr-popover ${isDragging ? 'pinpr-popover--dragging' : ''}`}
          style={{
            left: coords.left,
            top: coords.top,
            transformOrigin,
          }}
          initial={{ opacity: 0, scale: 0.96, y: 4 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{
            opacity: 0,
            scale: 0.96,
            y: 2,
            transition: { duration: 0.13, ease: POPOVER_EASE },
          }}
          transition={{ duration: 0.2, ease: POPOVER_EASE }}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <div
            className={`pinpr-popover-header pinpr-popover-header--draggable ${
              isDragging ? 'pinpr-popover-header--dragging' : ''
            }`}
            title={manualPos ? 'Drag to move · Double-click to reset position' : 'Drag to move'}
            onPointerDown={handleHeaderPointerDown}
            onPointerMove={handleHeaderPointerMove}
            onPointerUp={finishHeaderDrag}
            onPointerCancel={finishHeaderDrag}
            onDoubleClick={handleHeaderDoubleClick}
          >
            <div className="pinpr-popover-header-left">
              <span className="pinpr-popover-drag-grip" aria-hidden="true">
                <GripVertical size={13} />
              </span>
              <span className="pinpr-pill pinpr-pill--open">
                {props.anchor.drawing
                  ? 'New Drawing'
                  : props.anchor.region
                    ? 'New Region Pin'
                    : 'New Pin'}
              </span>
              <span style={{ fontSize: 11.5, color: 'var(--pinpr-text-muted)' }}>
                as <strong style={{ color: 'var(--pinpr-text)' }}>{props.author}</strong>
              </span>
            </div>
          <div className="pinpr-popover-header-right">
            <button
              type="button"
              className="pinpr-icon-btn"
              onClick={props.onCancel}
              title="Cancel (Esc)"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="pinpr-popover-body pinpr-scroll">
          {/* Captured element + IDE link + viewport context */}
          <div className="pinpr-meta-strip">
            <span className="pinpr-el-badge" title={props.anchor.cssSelector}>
              <span className="pinpr-el-badge-tag">&lt;{props.anchor.tagName}&gt;</span>
              <span>· {elementBadgeLabel(props.anchor)}</span>
            </span>
            {props.anchor.debugSource && (
              <a
                href={buildIdeUrl(props.anchor.debugSource, createIdeScheme)}
                className="pinpr-ide-link"
                title={`Open ${props.anchor.debugSource.fileName} in ${createIdeScheme}`}
              >
                <Code2 size={10} />
                {formatDebugSourceLabel(props.anchor.debugSource)}
                <ArrowUpRight size={10} />
              </a>
            )}
            <span className="pinpr-ctx-badge">
              {props.context.viewport.width}×{props.context.viewport.height} ·{' '}
              {props.context.colorScheme === 'dark' ? 'Dark' : 'Light'}
            </span>
          </div>

          {/* Category pills with gliding active highlight */}
          <div className="pinpr-category-row">
            {CATEGORIES.map((cat) => {
              const isActive = category === cat.id;
              return (
                <motion.button
                  key={cat.id}
                  type="button"
                  disabled={polishing}
                  className={`pinpr-cat-btn ${isActive ? 'pinpr-cat-btn--active' : ''}`}
                  style={{
                    position: 'relative',
                    background: isActive ? 'transparent' : undefined,
                    borderColor: isActive ? 'transparent' : undefined,
                  }}
                  whileTap={{ scale: 0.96 }}
                  onClick={() => {
                    setCategory(cat.id);
                    setCategoryTouched(true);
                    if (suggestedCategoryChip === cat.id) {
                      setSuggestedCategoryChip(null);
                    }
                  }}
                >
                  {isActive && (
                    <motion.span
                      layoutId="pinpr-cat-active"
                      layoutDependency={category}
                      style={{
                        position: 'absolute',
                        inset: 0,
                        borderRadius: 9999,
                        background: 'var(--pinpr-accent-soft)',
                        border: '1px solid rgba(250, 82, 15, 0.55)',
                        pointerEvents: 'none',
                      }}
                      transition={{ type: 'spring', duration: 0.28, bounce: 0.12 }}
                    />
                  )}
                  <span
                    style={{
                      position: 'relative',
                      zIndex: 1,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                    }}
                  >
                    {cat.icon}
                    {cat.label}
                  </span>
                </motion.button>
              );
            })}
          </div>

          {/* Drawing color & stroke bar (live-updates shape on page) */}
          {props.anchor.drawing && props.onUpdateDraftDrawing && (
            <DrawingControlsBar
              drawing={props.anchor.drawing}
              onChange={props.onUpdateDraftDrawing}
            />
          )}

          {/* Comment body */}
          <textarea
            ref={textareaRef}
            className="pinpr-textarea"
            placeholder="Describe the design, motion, or copy tweak…"
            value={body}
            disabled={polishing}
            onChange={(e) => {
              setBody(e.target.value);
              if (polishError) setPolishError(null);
            }}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                handleSubmit(reviewMode);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                props.onCancel();
              }
            }}
          />

          {/* Optional BYOK AI Polish strip */}
          {props.aiEnabled &&
            props.onPolishDraft &&
            (body.trim().length > 0 ||
              previousBody !== null ||
              suggestedCategoryMeta !== null ||
              polishError !== null) && (
              <div className="pinpr-ai-strip">
                <div className="pinpr-ai-strip-row">
                  <button
                    type="button"
                    className="pinpr-ai-btn"
                    disabled={polishing || !body.trim()}
                    onClick={() => void handlePolishDraft()}
                    title="Refine draft with captured element styles & tokens"
                  >
                    {polishing ? (
                      <>
                        <Loader2 size={11} className="pinpr-spin" />
                        <span>Polishing…</span>
                      </>
                    ) : (
                      <>
                        <Sparkles size={11} />
                        <span>Polish</span>
                      </>
                    )}
                  </button>

                  {previousBody !== null && !polishing && (
                    <button
                      type="button"
                      className="pinpr-ai-chip"
                      onClick={handleUndoPolish}
                      title="Restore original draft"
                    >
                      <RotateCcw size={10} />
                      <span>Undo</span>
                    </button>
                  )}

                  {suggestedCategoryMeta && !polishing && (
                    <span className="pinpr-ai-cat-suggest">
                      <button
                        type="button"
                        className="pinpr-ai-chip pinpr-ai-chip--accent"
                        onClick={() => {
                          setCategory(suggestedCategoryMeta.id);
                          setCategoryTouched(true);
                          setSuggestedCategoryChip(null);
                        }}
                      >
                        Switch to {suggestedCategoryMeta.label}?
                      </button>
                      <button
                        type="button"
                        className="pinpr-ai-chip-dismiss"
                        aria-label="Dismiss category suggestion"
                        onClick={() => setSuggestedCategoryChip(null)}
                      >
                        <X size={10} />
                      </button>
                    </span>
                  )}
                </div>

                {polishError && (
                  <div className="pinpr-ai-error" role="alert">
                    {polishError}
                  </div>
                )}
              </div>
            )}

          {/* Recent Action Replay Steps */}
          {editableSteps.length > 0 && (
            <div className="pinpr-section-card">
              <div className="pinpr-section-row">
                <label className="pinpr-checkbox-label">
                  <input
                    type="checkbox"
                    checked={includeSteps}
                    onChange={(e) => setIncludeSteps(e.target.checked)}
                  />
                  <span>Include recent actions ({editableSteps.length})</span>
                </label>
                <button
                  type="button"
                  className="pinpr-icon-btn"
                  onClick={() => setStepsExpanded((v) => !v)}
                  title={stepsExpanded ? 'Hide steps' : 'Preview & trim steps'}
                >
                  <motion.span
                    animate={{ rotate: stepsExpanded ? 90 : 0 }}
                    transition={{ duration: 0.18, ease: POPOVER_EASE }}
                    style={{ display: 'inline-flex', alignItems: 'center' }}
                  >
                    <ChevronRight size={14} />
                  </motion.span>
                </button>
              </div>

              <AnimatePresence initial={false}>
                {stepsExpanded && includeSteps && (
                  <motion.div
                    key="pinpr-steps-collapse"
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.2, ease: POPOVER_EASE }}
                    style={{ overflow: 'hidden' }}
                  >
                    <div className="pinpr-step-chips">
                      {editableSteps.map((step, idx) => (
                        <span key={`${step.t}-${idx}`} className="pinpr-step-chip">
                          <span className="pinpr-step-chip-idx">{idx + 1}</span>
                          <span className="pinpr-step-chip-text" title={step.label}>
                            {step.label}
                          </span>
                          <button
                            type="button"
                            className="pinpr-step-chip-remove"
                            onClick={() => removeStep(idx)}
                            title="Remove step"
                          >
                            <X size={11} />
                          </button>
                        </span>
                      ))}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}

          {/* Attached Motion Clip */}
          {localMotionClip ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div className="pinpr-section-row">
                <span style={{ fontSize: 11.5, fontWeight: 600, color: '#fcd34d', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <Activity size={12} />
                  Attached Motion Clip
                </span>
                <button
                  type="button"
                  className="pinpr-btn pinpr-btn--secondary pinpr-btn--sm"
                  onClick={handleClearMotion}
                >
                  <X size={11} />
                  Remove
                </button>
              </div>
              <MotionPlayer
                clip={localMotionClip}
                compact
                pageTimeScale={props.pageTimeScale}
              />
            </div>
          ) : (
            <div className="pinpr-section-row">
              <button
                type="button"
                className="pinpr-btn pinpr-btn--secondary pinpr-btn--sm"
                onClick={props.onRecordMotion}
              >
                <Activity size={12} />
                Attach Motion Clip
              </button>
              <span style={{ fontSize: 11, color: 'var(--pinpr-text-subtle)' }}>
                {isBatchDefault ? '⌘/Ctrl + Enter to add' : '⌘/Ctrl + Enter to post'}
              </span>
            </div>
          )}
        </div>

        <div className="pinpr-popover-footer">
          <div className="pinpr-footer-actions">
            <button
              type="button"
              className="pinpr-btn pinpr-btn--secondary"
              onClick={props.onCancel}
            >
              Cancel
            </button>
            <div className="calque-popover-actions-split">
              {isBatchDefault ? (
                <>
                  <button
                    type="button"
                    className="calque-btn-ghost-send"
                    disabled={!canSubmit}
                    onClick={() => handleSubmit('instant')}
                    title="Post this comment directly to GitHub without waiting for review submit"
                  >
                    <Send size={11} />
                    Post now
                  </button>
                  <button
                    type="button"
                    className="pinpr-btn pinpr-btn--primary"
                    disabled={!canSubmit}
                    onClick={() => handleSubmit('batch')}
                  >
                    <Layers size={12} />
                    Add to review
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="calque-btn-ghost-send"
                    disabled={!canSubmit}
                    onClick={() => handleSubmit('batch')}
                    title="Stage this comment locally in your pending review batch"
                  >
                    <Layers size={11} />
                    Save to review
                  </button>
                  <button
                    type="button"
                    className="pinpr-btn pinpr-btn--primary"
                    disabled={!canSubmit}
                    onClick={() => handleSubmit('instant')}
                  >
                    <Send size={12} />
                    Post pin
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      </motion.div>
      </>
    );
  }

  // ==================== View Mode ====================
  const { pin } = props;
  const isPending = Boolean(pin.isPending);
  const isFixed = !isPending && pin.status === 'fixed';
  const isResolved = !isPending && pin.status === 'resolved';
  const shortFixedSha = pin.fixedCommitSha ? pin.fixedCommitSha.slice(0, 7) : undefined;
  const effectivePendingCount = Math.max(1, props.pendingCount ?? 1);

  const handleSavePendingEdit = () => {
    const trimmed = editBody.trim();
    if (!trimmed) return;
    props.onUpdatePendingPin?.({
      ...pin,
      body: trimmed,
      category: editCategory,
      isPending: true,
      updatedAt: new Date().toISOString(),
    });
    setEditingPending(false);
  };

  const handleDrawingChange = (nextDrawing: AnchorDrawing) => {
    if (isPending && props.onUpdatePendingPin) {
      props.onUpdatePendingPin({
        ...pin,
        anchor: { ...pin.anchor, drawing: nextDrawing },
        isPending: true,
        updatedAt: new Date().toISOString(),
      });
      return;
    }
    props.onUpdateDrawing?.(nextDrawing);
  };

  const handleReplySubmit = () => {
    const trimmed = replyText.trim();
    if (!trimmed) return;
    props.onReply(trimmed);
    setReplyText('');
  };

  const handleCopyAi = () => {
    props.onCopyForAi();
    setCopiedAi(true);
    if (copiedAiTimerRef.current !== null) window.clearTimeout(copiedAiTimerRef.current);
    copiedAiTimerRef.current = window.setTimeout(() => {
      setCopiedAi(false);
      copiedAiTimerRef.current = null;
    }, 1800);
  };

  const handleCopyLink = () => {
    props.onCopyDeepLink();
    setCopiedLink(true);
    if (copiedLinkTimerRef.current !== null) window.clearTimeout(copiedLinkTimerRef.current);
    copiedLinkTimerRef.current = window.setTimeout(() => {
      setCopiedLink(false);
      copiedLinkTimerRef.current = null;
    }, 1800);
  };

  const handleDeleteClick = () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    props.onDelete();
  };

  return (
    <>
      {anchorPortal}
      <motion.div
        ref={cardRef}
        className={`pinpr-popover ${isDragging ? 'pinpr-popover--dragging' : ''}`}
        style={{
          left: coords.left,
          top: coords.top,
          transformOrigin,
        }}
        initial={{ opacity: 0, scale: 0.96, y: 4 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{
          opacity: 0,
          scale: 0.96,
          y: 2,
          transition: { duration: 0.13, ease: POPOVER_EASE },
        }}
        transition={{ duration: 0.2, ease: POPOVER_EASE }}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className={`pinpr-popover-header pinpr-popover-header--draggable ${
            isDragging ? 'pinpr-popover-header--dragging' : ''
          }`}
          title={manualPos ? 'Drag to move · Double-click to reset position' : 'Drag to move'}
          onPointerDown={handleHeaderPointerDown}
          onPointerMove={handleHeaderPointerMove}
          onPointerUp={finishHeaderDrag}
          onPointerCancel={finishHeaderDrag}
          onDoubleClick={handleHeaderDoubleClick}
        >
          <div className="pinpr-popover-header-left" style={{ flexWrap: 'wrap' }}>
            <span className="pinpr-popover-drag-grip" aria-hidden="true">
              <GripVertical size={13} />
            </span>
          {isPending ? (
            <span className="calque-pending-badge">
              <Clock size={10} />
              Pending · unsent
            </span>
          ) : (
            <span
              className={`pinpr-pill ${
                isFixed
                  ? 'pinpr-pill--fixed'
                  : isResolved
                    ? 'pinpr-pill--resolved'
                    : 'pinpr-pill--open'
              }`}
            >
              {isResolved ? (
                <CheckCircle2 size={11} />
              ) : isFixed ? (
                <Wrench size={10} />
              ) : null}
              {isFixed
                ? shortFixedSha
                  ? `Fixed · to verify (${shortFixedSha})`
                  : 'Fixed · to verify'
                : isResolved
                  ? 'Resolved'
                  : 'Open'}
            </span>
          )}
          <span className={`pinpr-pill pinpr-cat-${pin.category}`}>{pin.category}</span>
          {!props.isResolvedOnPage && (
            <span
              className="pinpr-ctx-badge"
              style={{ color: '#fcd34d', borderColor: 'rgba(245, 158, 11, 0.35)' }}
            >
              Hidden / Detached
            </span>
          )}
        </div>
        <div className="pinpr-popover-header-right">
          {!isPending && pin.githubCommentUrl && (
            <a
              href={pin.githubCommentUrl}
              target="_blank"
              rel="noreferrer"
              className="pinpr-gh-link"
              title="Open comment in GitHub PR"
            >
              <GitHubIcon size={11} />
              Open in PR
              <ExternalLink size={10} />
            </a>
          )}
          <button
            type="button"
            className="pinpr-icon-btn"
            onClick={props.onClose}
            title="Close (Esc)"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      <div className="pinpr-popover-body pinpr-scroll">
        {/* Author + timestamp + Linear badge/action (or inline Edit for pending drafts) */}
        <div className="pinpr-author-row">
          <div className="pinpr-author-info">
            <span className="pinpr-avatar">
              {pin.authorAvatar ? (
                <img src={pin.authorAvatar} alt={pin.author} />
              ) : (
                getInitials(pin.author)
              )}
            </span>
            <span className="pinpr-author-name">{pin.author}</span>
            <span className="pinpr-time" title={pin.createdAt}>
              · {formatRelativeTime(pin.createdAt)}
            </span>
          </div>

          {isPending ? (
            !editingPending && props.onUpdatePendingPin && (
              <button
                type="button"
                className="pinpr-btn pinpr-btn--secondary pinpr-btn--sm"
                style={{ height: 22, padding: '0 7px', fontSize: 10.5 }}
                onClick={() => {
                  setEditBody(pin.body);
                  setEditCategory(pin.category);
                  setEditingPending(true);
                }}
                title="Edit draft comment"
              >
                <Pencil size={10} />
                Edit
              </button>
            )
          ) : pin.linearIssue ? (
            <a
              href={pin.linearIssue.url}
              target="_blank"
              rel="noreferrer"
              className="pinpr-linear-badge"
              title={`Open Linear issue ${pin.linearIssue.identifier}`}
            >
              <LinearIcon size={10} />
              {pin.linearIssue.identifier}
              <ArrowUpRight size={10} />
            </a>
          ) : (
            <button
              type="button"
              className="pinpr-btn pinpr-btn--linear pinpr-btn--sm"
              style={{ height: 22, padding: '0 7px', fontSize: 10.5 }}
              disabled={props.movingToLinear}
              onClick={props.onMoveToLinear}
              title="Create a follow-up Linear issue for this pin"
            >
              {props.movingToLinear ? (
                <Loader2 size={10} className="pinpr-spin" />
              ) : (
                <LinearIcon size={10.5} />
              )}
              Linear
            </button>
          )}
        </div>

        {/* Element + IDE link + context strip */}
        <div className="pinpr-meta-strip">
          <span className="pinpr-el-badge" title={pin.anchor.cssSelector}>
            <span className="pinpr-el-badge-tag">&lt;{pin.anchor.tagName}&gt;</span>
            <span>· {elementBadgeLabel(pin.anchor)}</span>
          </span>
          {pin.anchor.debugSource && (
            <a
              href={buildIdeUrl(pin.anchor.debugSource, props.ideScheme)}
              className="pinpr-ide-link"
              title={`Open ${pin.anchor.debugSource.fileName} in ${props.ideScheme}`}
            >
              <Code2 size={10} />
              {formatDebugSourceLabel(pin.anchor.debugSource)}
              <ArrowUpRight size={10} />
            </a>
          )}
          <span className="pinpr-ctx-badge">
            {pin.context.viewport.width}×{pin.context.viewport.height} ·{' '}
            {pin.context.colorScheme === 'dark' ? 'Dark' : 'Light'}
          </span>
        </div>

        {/* Drawing color & stroke bar for drawn annotations */}
        {pin.anchor.drawing && (props.onUpdateDrawing || (isPending && props.onUpdatePendingPin)) && (
          <DrawingControlsBar
            drawing={pin.anchor.drawing}
            onChange={handleDrawingChange}
          />
        )}

        {/* Pin comment body (or inline draft editor for pending pins) */}
        {isPending && editingPending ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="pinpr-category-row">
              {CATEGORIES.map((cat) => {
                const isActive = editCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    className={`pinpr-cat-btn ${isActive ? 'pinpr-cat-btn--active' : ''}`}
                    onClick={() => setEditCategory(cat.id)}
                  >
                    {cat.icon}
                    {cat.label}
                  </button>
                );
              })}
            </div>
            <textarea
              ref={editTextareaRef}
              className="pinpr-textarea"
              value={editBody}
              onChange={(e) => setEditBody(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  handleSavePendingEdit();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  setEditingPending(false);
                }
              }}
            />
            <div className="pinpr-footer-actions">
              <span style={{ fontSize: 10.5, color: 'var(--pinpr-text-subtle)' }}>
                ⌘/Ctrl + Enter to save
              </span>
              <div className="pinpr-footer-group">
                <button
                  type="button"
                  className="pinpr-btn pinpr-btn--secondary pinpr-btn--sm"
                  onClick={() => setEditingPending(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="pinpr-btn pinpr-btn--primary pinpr-btn--sm"
                  disabled={editBody.trim().length === 0}
                  onClick={handleSavePendingEdit}
                >
                  <Check size={11} />
                  Save draft
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="pinpr-comment-body">{pin.body}</div>
        )}

        {/* Action Replay steps */}
        {pin.replaySteps && pin.replaySteps.length > 0 && (
          <div className="pinpr-section-card">
            <div className="pinpr-section-row">
              <span style={{ fontSize: 11.5, fontWeight: 600, color: '#cbd5e1' }}>
                Recorded Steps ({pin.replaySteps.length})
              </span>
              <button
                type="button"
                className="pinpr-btn pinpr-btn--sky pinpr-btn--sm"
                disabled={props.isReplaying}
                onClick={() => props.onReplay(pin.replaySteps ?? [])}
              >
                {props.isReplaying ? (
                  <Loader2 size={11} className="pinpr-spin" />
                ) : (
                  <Play size={11} />
                )}
                {props.isReplaying ? 'Replaying…' : 'Replay to reveal'}
              </button>
            </div>
            <div className="pinpr-step-chips">
              {pin.replaySteps.map((step, idx) => (
                <span key={`${step.t}-${idx}`} className="pinpr-step-chip">
                  <span className="pinpr-step-chip-idx">{idx + 1}</span>
                  <span className="pinpr-step-chip-text" title={step.label}>
                    {step.label}
                  </span>
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Embedded Motion Player */}
        {pin.motionClip && (
          <MotionPlayer clip={pin.motionClip} pageTimeScale={props.pageTimeScale} />
        )}

        {/* Replies */}
        <AnimatePresence initial={false}>
          {pin.replies.length > 0 && (
            <motion.div
              key="pinpr-replies-list"
              className="pinpr-replies"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18, ease: POPOVER_EASE }}
            >
              <AnimatePresence initial={false}>
                {pin.replies.map((reply) => (
                  <motion.div
                    key={reply.id}
                    className="pinpr-reply-item"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.18, ease: POPOVER_EASE }}
                  >
                    <div className="pinpr-author-row">
                      <div className="pinpr-author-info">
                        <span className="pinpr-avatar">
                          {reply.authorAvatar ? (
                            <img src={reply.authorAvatar} alt={reply.author} />
                          ) : (
                            getInitials(reply.author)
                          )}
                        </span>
                        <span className="pinpr-author-name">{reply.author}</span>
                      </div>
                      <span className="pinpr-time" title={reply.createdAt}>
                        {formatRelativeTime(reply.createdAt)}
                      </span>
                    </div>
                    <div className="pinpr-comment-body" style={{ fontSize: 12.5 }}>
                      {reply.body}
                    </div>
                  </motion.div>
                ))}
              </AnimatePresence>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Footer: Pending Draft Actions OR Published Reply + 3-state Lifecycle */}
      {isPending ? (
        <div className="pinpr-popover-footer">
          <div className="calque-pending-hint-bar">
            <span>
              Part of your pending review ({effectivePendingCount} staged)
            </span>
            {props.onOpenReviewSheet && (
              <button
                type="button"
                className="calque-pending-hint-link"
                onClick={props.onOpenReviewSheet}
              >
                Review &amp; submit all
              </button>
            )}
          </div>
          <div className="pinpr-footer-actions">
            <button
              type="button"
              className="pinpr-btn pinpr-btn--danger pinpr-btn--sm"
              disabled={props.submittingPending}
              onClick={props.onDelete}
              title="Discard this pending draft"
            >
              <Trash2 size={11} />
              Discard
            </button>
            <button
              type="button"
              className="pinpr-btn pinpr-btn--primary"
              disabled={props.submittingPending}
              onClick={() => props.onPostPendingNow?.(pin)}
              title="Publish this single comment to GitHub right now"
            >
              {props.submittingPending ? (
                <Loader2 size={12} className="pinpr-spin" />
              ) : (
                <Send size={12} />
              )}
              Post now
            </button>
          </div>
        </div>
      ) : (
        <div className="pinpr-popover-footer">
          <div className="pinpr-reply-form">
            <input
              type="text"
              className="pinpr-input"
              placeholder="Write a reply… (⌘/Ctrl+Enter)"
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  handleReplySubmit();
                } else if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleReplySubmit();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  props.onClose();
                }
              }}
            />
            <button
              type="button"
              className="pinpr-btn pinpr-btn--primary pinpr-btn--sm"
              style={{ height: 32, padding: '0 10px' }}
              disabled={replyText.trim().length === 0}
              onClick={handleReplySubmit}
              title="Send reply"
            >
              <Send size={12} />
            </button>
          </div>

          <div className="pinpr-footer-actions" style={{ flexWrap: 'wrap' }}>
            <div className="pinpr-footer-group" style={{ flexWrap: 'wrap' }}>
              {pin.status === 'open' && (
                <>
                  <button
                    type="button"
                    className="pinpr-btn pinpr-btn--violet pinpr-btn--sm"
                    onClick={() => props.onSetStatus('fixed')}
                    title="Mark as fixed so the reviewer can verify on the next preview deploy"
                  >
                    <Wrench size={11} />
                    Mark Fixed
                  </button>
                  <button
                    type="button"
                    className="pinpr-btn pinpr-btn--emerald pinpr-btn--sm"
                    onClick={() => props.onSetStatus('resolved')}
                  >
                    <Check size={11} />
                    Resolve
                  </button>
                </>
              )}

              {pin.status === 'fixed' && (
                <>
                  <button
                    type="button"
                    className="pinpr-btn pinpr-btn--emerald pinpr-btn--sm"
                    onClick={() => props.onSetStatus('resolved')}
                  >
                    <Check size={11} />
                    Verify &amp; Resolve
                  </button>
                  <button
                    type="button"
                    className="pinpr-btn pinpr-btn--secondary pinpr-btn--sm"
                    onClick={() => props.onSetStatus('open')}
                  >
                    <RotateCcw size={11} />
                    Reopen
                  </button>
                </>
              )}

              {pin.status === 'resolved' && (
                <button
                  type="button"
                  className="pinpr-btn pinpr-btn--secondary pinpr-btn--sm"
                  onClick={() => props.onSetStatus('open')}
                >
                  <RotateCcw size={11} />
                  Reopen
                </button>
              )}

              <button
                type="button"
                className="pinpr-btn pinpr-btn--secondary pinpr-btn--sm"
                style={{ minWidth: 88 }}
                onClick={handleCopyLink}
                title="Copy deep link (#calque=...) to share this pin"
              >
                <MorphLabel stateKey={copiedLink ? 'copied' : 'idle'}>
                  {copiedLink ? (
                    <>
                      <Check size={11} style={{ color: 'var(--pinpr-emerald)' }} />
                      <span>Copied!</span>
                    </>
                  ) : (
                    <>
                      <Link2 size={11} />
                      <span>Copy link</span>
                    </>
                  )}
                </MorphLabel>
              </button>

              <button
                type="button"
                className="pinpr-btn pinpr-btn--secondary pinpr-btn--sm"
                style={{ minWidth: 98 }}
                onClick={handleCopyAi}
                title="Copy structured prompt for AI coding agent"
              >
                <MorphLabel stateKey={copiedAi ? 'copied' : 'idle'}>
                  {copiedAi ? (
                    <>
                      <Check size={11} style={{ color: 'var(--pinpr-emerald)' }} />
                      <span>Copied!</span>
                    </>
                  ) : (
                    <>
                      <Sparkles size={11} />
                      <span>Copy for AI</span>
                    </>
                  )}
                </MorphLabel>
              </button>
            </div>

            <motion.button
              type="button"
              layout
              layoutDependency={confirmDelete}
              style={{ borderRadius: confirmDelete ? 6 : 7 }}
              transition={{ type: 'spring', duration: 0.26, bounce: 0 }}
              className={
                confirmDelete
                  ? 'pinpr-btn pinpr-btn--danger pinpr-btn--sm pinpr-motion-btn'
                  : 'pinpr-icon-btn pinpr-icon-btn--danger pinpr-motion-btn'
              }
              onClick={handleDeleteClick}
              onBlur={() => setConfirmDelete(false)}
              title={confirmDelete ? 'Click again to confirm deletion' : 'Delete pin'}
            >
              <MorphLabel stateKey={confirmDelete ? 'confirm' : 'idle'}>
                {confirmDelete ? (
                  <span>Confirm?</span>
                ) : (
                  <Trash2 size={13} />
                )}
              </MorphLabel>
            </motion.button>
          </div>
        </div>
      )}
      </motion.div>
    </>
  );
};
