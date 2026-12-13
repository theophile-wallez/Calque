import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  AlertCircle,
  ArrowUpRight,
  Circle,
  Clock,
  Crosshair,
  Eye,
  EyeOff,
  Gauge,
  GitCompareArrows,
  GitPullRequest,
  GripVertical,
  Inbox,
  Layers,
  Loader2,
  MapPinPlus,
  Minus,
  Pencil,
  RotateCcw,
  Send,
  Snowflake,
  Sparkles,
  Square,
  Trash2,
  UserRound,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { GitHubIcon } from '../../shared/BrandIcons';
import {
  DRAW_COLORS,
  type DrawShapeKind,
  type PinThread,
  type PrRef,
  type SyncState,
} from '../../shared/types';
import type { SlowMoRate } from '../main-world';

export type OverlayMode = 'idle' | 'pin' | 'draw' | 'inspect' | 'recording' | 'impact';

export interface ToolbarProps {
  mode: OverlayMode;
  drawShape: DrawShapeKind;
  drawColor: string;
  drawStrokeWidth: number;
  frozen: boolean;
  timeScale: SlowMoRate;
  inboxOpen: boolean;
  pinsVisible: boolean;
  openPinsCount: number;
  fixedPinsCount?: number;
  impactCount?: number;
  soundNotifications: boolean;
  pr: PrRef | null;
  syncStatus: SyncState['status'];
  demoPersona: 'Designer' | 'Developer';
  pendingPins: PinThread[];
  submittingReview: boolean;
  reviewPopoverOpen: boolean;
  reviewError?: string | null;
  reviewItemErrors?: Record<string, string>;
  aiEnabled?: boolean;
  onDraftSummaryNote?: () => Promise<string>;
  onDismissReviewError?: () => void;
  onToggleReviewPopover: () => void;
  onSubmitReview: (summaryNote: string) => void;
  onPostSinglePending: (pin: PinThread) => void;
  onDiscardPending: (pinId: string) => void;
  onDiscardAllPending: () => void;
  onSelectPendingPin: (pin: PinThread) => void;
  onTogglePinMode: () => void;
  onToggleDrawMode: () => void;
  onSelectDrawShape: (shape: DrawShapeKind) => void;
  onSelectDrawColor: (color: string) => void;
  onSelectDrawStrokeWidth: (width: number) => void;
  onToggleFreeze: () => void;
  onToggleSlowMo: () => void;
  onToggleRecordMotion: () => void;
  onToggleInspect: () => void;
  onToggleImpact: () => void;
  onToggleInbox: () => void;
  onTogglePinsVisible: () => void;
  onToggleSound: () => void;
  onClickPrPill: () => void;
  onToggleDemoPersona: () => void;
}

type ActivePillTool = 'pin' | 'draw' | 'inspect' | 'recording' | 'impact';
type ToolTipId =
  | ActivePillTool
  | 'freeze'
  | 'slowmo'
  | 'inbox'
  | 'review'
  | 'visibility'
  | 'sound'
  | 'pr'
  | 'persona';

const DRAW_SHAPES: Array<{
  id: DrawShapeKind;
  label: string;
  title: string;
  icon: React.ReactNode;
}> = [
  { id: 'rect', label: 'Rectangle', title: 'Rectangle (Shift for square)', icon: <Square size={14} /> },
  { id: 'ellipse', label: 'Ellipse', title: 'Ellipse (Shift for circle)', icon: <Circle size={14} /> },
  { id: 'arrow', label: 'Arrow', title: 'Arrow (Shift to snap 15°)', icon: <ArrowUpRight size={15} /> },
  { id: 'line', label: 'Line', title: 'Line (Shift to snap 15°)', icon: <Minus size={15} /> },
  { id: 'freehand', label: 'Freehand', title: 'Freehand pen', icon: <Pencil size={13} /> },
];

const DRAW_STROKE_WIDTHS: Array<{ value: number; label: string }> = [
  { value: 2, label: 'Thin stroke (2px)' },
  { value: 3, label: 'Medium stroke (3px)' },
  { value: 5, label: 'Thick stroke (5px)' },
];

function activeStrokeOption(width: number): number {
  if (width < 2.5) return 2;
  if (width <= 4) return 3;
  return 5;
}

function renderCompactShapeIcon(shape: DrawShapeKind): React.ReactNode {
  switch (shape) {
    case 'rect':
      return <Square size={9} />;
    case 'ellipse':
      return <Circle size={9} />;
    case 'arrow':
      return <ArrowUpRight size={10} />;
    case 'line':
      return <Minus size={10} />;
    case 'freehand':
      return <Pencil size={9} />;
  }
}

const TOOLTIP_OPEN_DELAY_MS = 360;
const TOOLTIP_COOLDOWN_MS = 250;
const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];
const ACTIVE_PILL_TRANSITION = { type: 'spring' as const, duration: 0.3, bounce: 0.12 };
const INDEPENDENT_PILL_TRANSITION = { duration: 0.2, ease: EASE_OUT };
const BADGE_EXPAND_TRANSITION = { type: 'spring' as const, duration: 0.24, bounce: 0 };
const TAP_TRANSITION = { duration: 0.12, ease: EASE_OUT };
const ROLLING_SPRING = { type: 'spring' as const, duration: 0.28, bounce: 0 };
const LETTER_ROLL_Y = 10;
const DISCARD_LABELS = ['Discard all', 'Confirm?'] as const;
const PERSONA_LABELS = ['Designer', 'Dev'] as const;

interface RollingTextProps {
  text: string;
  direction?: 1 | -1;
  /** Candidate labels that share this slot — reserves the widest label's width to eliminate layout shift. */
  labels?: readonly string[];
}

/**
 * Shadow-DOM-safe staggered per-letter vertical reel transition.
 * Uses CSS `inline-grid` (`grid-area: 1 / 1`) with invisible sizers instead of `AnimatePresence mode="popLayout"`
 * (whose injected `<style>` rules target `document.head` and do not pierce Shadow DOM boundaries),
 * keeping the pill width and surrounding toolbar completely still during transitions.
 */
const RollingText: React.FC<RollingTextProps> = ({ text, direction = 1, labels }) => {
  const chars = Array.from(text);
  const sizerLabels = labels && labels.length > 0 ? labels : [text];

  return (
    <span className="calque-rolling-text">
      {sizerLabels.map((label) => (
        <span key={label} className="calque-rolling-sizer" aria-hidden="true">
          {label}
        </span>
      ))}
      <AnimatePresence initial={false} custom={direction}>
        <motion.span
          key={text}
          className="calque-rolling-word"
          custom={direction}
          initial="initial"
          animate="animate"
          exit="exit"
          variants={{
            initial: {},
            animate: {},
            exit: {},
          }}
          aria-hidden="true"
        >
          {chars.map((char, idx) => (
            <motion.span
              key={`${text}-${idx}`}
              className="calque-rolling-char"
              custom={direction}
              variants={{
                initial: (dir: number) => ({
                  y: dir * LETTER_ROLL_Y,
                  opacity: 0,
                  filter: 'blur(1.5px)',
                }),
                animate: {
                  y: 0,
                  opacity: 1,
                  filter: 'blur(0px)',
                  transition: {
                    ...ROLLING_SPRING,
                    delay: idx * 0.014,
                  },
                },
                exit: (dir: number) => ({
                  y: -dir * LETTER_ROLL_Y,
                  opacity: 0,
                  filter: 'blur(1.5px)',
                  transition: {
                    duration: 0.14,
                    ease: EASE_OUT,
                    delay: idx * 0.008,
                  },
                }),
              }}
            >
              {char === ' ' ? ' ' : char}
            </motion.span>
          ))}
        </motion.span>
      </AnimatePresence>
      <span className="calque-sr-only">{text}</span>
    </span>
  );
};

export const Toolbar: React.FC<ToolbarProps> = React.memo(({
  mode,
  drawShape,
  drawColor,
  drawStrokeWidth,
  frozen,
  timeScale,
  inboxOpen,
  pinsVisible,
  openPinsCount,
  fixedPinsCount = 0,
  impactCount = 0,
  soundNotifications,
  pr,
  syncStatus,
  demoPersona,
  pendingPins,
  submittingReview,
  reviewPopoverOpen,
  reviewError,
  reviewItemErrors,
  aiEnabled,
  onDraftSummaryNote,
  onDismissReviewError,
  onToggleReviewPopover,
  onSubmitReview,
  onPostSinglePending,
  onDiscardPending,
  onDiscardAllPending,
  onSelectPendingPin,
  onTogglePinMode,
  onToggleDrawMode,
  onSelectDrawShape,
  onSelectDrawColor,
  onSelectDrawStrokeWidth,
  onToggleFreeze,
  onToggleSlowMo,
  onToggleRecordMotion,
  onToggleInspect,
  onToggleImpact,
  onToggleInbox,
  onTogglePinsVisible,
  onToggleSound,
  onClickPrPill,
  onToggleDemoPersona,
}) => {
  const barRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragStateRef = useRef<{
    dragging: boolean;
    offsetX: number;
    offsetY: number;
  }>({ dragging: false, offsetX: 0, offsetY: 0 });

  // Emil Kowalski instant-subsequent tooltip state
  const [hoveredToolId, setHoveredToolId] = useState<ToolTipId | null>(null);
  const [openTooltipId, setOpenTooltipId] = useState<ToolTipId | null>(null);
  const [tooltipWarm, setTooltipWarm] = useState(false);
  const [instantSwitch, setInstantSwitch] = useState(false);
  const tooltipWarmRef = useRef(false);
  const openTimerRef = useRef<number | null>(null);
  const cooldownTimerRef = useRef<number | null>(null);

  // Submit Review sheet state
  const [summaryNote, setSummaryNote] = useState('');
  const [previousSummaryNote, setPreviousSummaryNote] = useState<string | null>(null);
  const [draftingSummary, setDraftingSummary] = useState(false);
  const [summaryAiError, setSummaryAiError] = useState<string | null>(null);
  const summaryDraftSeqRef = useRef(0);
  const [confirmDiscardAll, setConfirmDiscardAll] = useState(false);
  const discardConfirmTimerRef = useRef<number | null>(null);

  const prIdentity = pr ? `${pr.isDemo ? 'demo:' : ''}${pr.owner}/${pr.repo}#${pr.prNumber}` : '';

  useEffect(() => {
    summaryDraftSeqRef.current += 1;
    setDraftingSummary(false);
    setSummaryNote('');
    setPreviousSummaryNote(null);
    setSummaryAiError(null);
  }, [prIdentity]);

  useEffect(() => {
    return () => {
      if (openTimerRef.current !== null) window.clearTimeout(openTimerRef.current);
      if (cooldownTimerRef.current !== null) window.clearTimeout(cooldownTimerRef.current);
      if (discardConfirmTimerRef.current !== null) {
        window.clearTimeout(discardConfirmTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!reviewPopoverOpen || pendingPins.length === 0) {
      setConfirmDiscardAll(false);
      if (discardConfirmTimerRef.current !== null) {
        window.clearTimeout(discardConfirmTimerRef.current);
        discardConfirmTimerRef.current = null;
      }
    }
    if (pendingPins.length === 0) {
      summaryDraftSeqRef.current += 1;
      setDraftingSummary(false);
      setSummaryNote('');
      setPreviousSummaryNote(null);
      setSummaryAiError(null);
    }
  }, [reviewPopoverOpen, pendingPins.length]);

  const handleDraftSummaryClick = async () => {
    if (!onDraftSummaryNote || draftingSummary || submittingReview || pendingPins.length === 0) {
      return;
    }
    const seq = ++summaryDraftSeqRef.current;
    setDraftingSummary(true);
    setSummaryAiError(null);
    const prev = summaryNote;
    try {
      const drafted = await onDraftSummaryNote();
      if (summaryDraftSeqRef.current !== seq) return;
      setPreviousSummaryNote(prev);
      setSummaryNote(drafted);
    } catch (err: unknown) {
      if (summaryDraftSeqRef.current !== seq) return;
      setSummaryAiError(err instanceof Error ? err.message : 'Failed to draft summary with AI.');
    } finally {
      if (summaryDraftSeqRef.current === seq) {
        setDraftingSummary(false);
      }
    }
  };

  const handleDiscardAllClick = () => {
    if (submittingReview || draftingSummary) return;
    if (!confirmDiscardAll) {
      setConfirmDiscardAll(true);
      if (discardConfirmTimerRef.current !== null) {
        window.clearTimeout(discardConfirmTimerRef.current);
      }
      discardConfirmTimerRef.current = window.setTimeout(() => {
        setConfirmDiscardAll(false);
        discardConfirmTimerRef.current = null;
      }, 3000);
      return;
    }
    if (discardConfirmTimerRef.current !== null) {
      window.clearTimeout(discardConfirmTimerRef.current);
      discardConfirmTimerRef.current = null;
    }
    setConfirmDiscardAll(false);
    onDiscardAllPending();
  };

  const handleSubmitReviewClick = () => {
    if (submittingReview || draftingSummary || pendingPins.length === 0) return;
    summaryDraftSeqRef.current += 1;
    onSubmitReview(summaryNote);
  };

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!dragStateRef.current.dragging) return;
      const el = barRef.current;
      const w = el?.offsetWidth ?? 460;
      const h = el?.offsetHeight ?? 44;
      const margin = 8;
      const nextX = Math.max(
        margin,
        Math.min(e.clientX - dragStateRef.current.offsetX, window.innerWidth - w - margin)
      );
      const nextY = Math.max(
        margin,
        Math.min(e.clientY - dragStateRef.current.offsetY, window.innerHeight - h - margin)
      );
      setPos({ x: nextX, y: nextY });
    };

    const onUp = () => {
      if (!dragStateRef.current.dragging) return;
      dragStateRef.current.dragging = false;
      setDragging(false);
    };

    const onResize = () => {
      setPos((prev) => {
        if (!prev) return null;
        const el = barRef.current;
        const w = el?.offsetWidth ?? 460;
        const h = el?.offsetHeight ?? 44;
        return {
          x: Math.max(8, Math.min(prev.x, window.innerWidth - w - 8)),
          y: Math.max(8, Math.min(prev.y, window.innerHeight - h - 8)),
        };
      });
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  const clearOpenTimer = () => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
  };

  const clearCooldownTimer = () => {
    if (cooldownTimerRef.current !== null) {
      window.clearTimeout(cooldownTimerRef.current);
      cooldownTimerRef.current = null;
    }
  };

  const handleToolEnter = (id: ToolTipId) => {
    if (dragStateRef.current.dragging) return;
    clearCooldownTimer();
    clearOpenTimer();
    setHoveredToolId(id);

    if (tooltipWarmRef.current) {
      setInstantSwitch(true);
      setOpenTooltipId(id);
      return;
    }

    setInstantSwitch(false);
    openTimerRef.current = window.setTimeout(() => {
      openTimerRef.current = null;
      tooltipWarmRef.current = true;
      setTooltipWarm(true);
      setInstantSwitch(false);
      setOpenTooltipId(id);
    }, TOOLTIP_OPEN_DELAY_MS);
  };

  const handleToolLeave = (id: ToolTipId) => {
    clearOpenTimer();
    setHoveredToolId((prev) => (prev === id ? null : prev));
    setOpenTooltipId((prev) => (prev === id ? null : prev));
  };

  const handleToolbarMouseLeave = () => {
    clearOpenTimer();
    setHoveredToolId(null);
    setOpenTooltipId(null);
    clearCooldownTimer();
    cooldownTimerRef.current = window.setTimeout(() => {
      cooldownTimerRef.current = null;
      tooltipWarmRef.current = false;
      setTooltipWarm(false);
      setInstantSwitch(false);
    }, TOOLTIP_COOLDOWN_MS);
  };

  const handleGripPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const el = barRef.current;
    if (!el) return;
    clearOpenTimer();
    setHoveredToolId(null);
    setOpenTooltipId(null);

    const rect = el.getBoundingClientRect();
    dragStateRef.current = {
      dragging: true,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
    };
    setPos({ x: rect.left, y: rect.top });
    setDragging(true);
  };

  const shellStyle: React.CSSProperties = pos
    ? { left: 0, top: 0, transform: `translate3d(${pos.x}px, ${pos.y}px, 0)` }
    : { left: '50%', bottom: 16, transform: 'translateX(-50%)' };

  const tooltipBelow = Boolean(pos && pos.y < 56);
  const subbarBelow = Boolean(pos && pos.y < 104);
  const sheetBelow = Boolean(pos && pos.y < 360);
  const selectedStrokeOpt = activeStrokeOption(drawStrokeWidth);

  const prLabel = pr
    ? pr.isDemo
      ? `Demo #${pr.prNumber}`
      : `#${pr.prNumber}`
    : 'Link PR';

  const statusDotClass = `pinpr-status-dot pinpr-status-dot--${syncStatus}`;

  const isSlowMo = timeScale !== 1;

  // Shared layoutId is strictly scoped to the mutually exclusive overlay modes
  const activeModeTool: ActivePillTool | null =
    mode === 'recording'
      ? 'recording'
      : mode === 'pin'
        ? 'pin'
        : mode === 'draw'
          ? 'draw'
          : mode === 'inspect'
            ? 'inspect'
            : mode === 'impact'
              ? 'impact'
              : null;

  const renderModeActivePill = (
    tool: ActivePillTool,
    variant: 'accent' | 'sky' | 'recording' | 'emerald'
  ) => {
    if (activeModeTool !== tool) return null;
    return (
      <motion.span
        layoutId="pinpr-toolbar-active"
        layoutDependency={activeModeTool}
        className={`pinpr-tool-active-bg pinpr-tool-active-bg--${variant}`}
        style={{ borderRadius: 10 }}
        transition={ACTIVE_PILL_TRANSITION}
      />
    );
  };

  const renderIndependentPill = (
    keyName: string,
    active: boolean,
    variant: 'accent' | 'sky' | 'amber'
  ) => (
    <AnimatePresence initial={false}>
      {active && (
        <motion.span
          key={keyName}
          className={`pinpr-tool-active-bg pinpr-tool-active-bg--${variant}`}
          style={{ borderRadius: 10 }}
          initial={{ opacity: 0, scale: 0.92 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.92 }}
          transition={INDEPENDENT_PILL_TRANSITION}
        />
      )}
    </AnimatePresence>
  );

  const renderTooltip = (id: ToolTipId, label: string, shortcut?: string) => {
    const isVisible = !dragging && openTooltipId === id && hoveredToolId === id;
    return (
      <AnimatePresence>
        {isVisible && (
          <div
            key={id}
            className={`pinpr-tooltip-anchor${tooltipBelow ? ' pinpr-tooltip-anchor--below' : ''}`}
            role="tooltip"
          >
            <motion.div
              className="pinpr-tooltip-pop"
              initial={
                instantSwitch
                  ? { opacity: 1, y: 0, scale: 1 }
                  : { opacity: 0, y: tooltipBelow ? -4 : 4, scale: 0.96 }
              }
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={
                tooltipWarm
                  ? { opacity: 0, transition: { duration: 0 } }
                  : {
                      opacity: 0,
                      y: tooltipBelow ? -3 : 3,
                      scale: 0.97,
                      transition: { duration: 0.09, ease: EASE_OUT },
                    }
              }
              transition={
                instantSwitch
                  ? { duration: 0 }
                  : { duration: 0.125, ease: EASE_OUT }
              }
              style={{ transformOrigin: tooltipBelow ? 'top center' : 'bottom center' }}
            >
              <span>{label}</span>
              {shortcut && <kbd className="pinpr-kbd">{shortcut}</kbd>}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    );
  };

  const inboxAriaLabel =
    openPinsCount > 0 || fixedPinsCount > 0
      ? `PR Inbox (${openPinsCount} open, ${fixedPinsCount} fixed)`
      : 'PR Inbox';

  const prTooltipLabel = pr
    ? `${pr.owner}/${pr.repo}#${pr.prNumber} · ${
        syncStatus === 'unauthenticated' ? 'sign in required' : syncStatus
      }`
    : 'Link a GitHub PR';

  return (
    <div className="pinpr-toolbar-shell" style={shellStyle}>
      {/* Animated Draw Sub-Bar floating cleanly above the toolbar when Draw mode is active */}
      <AnimatePresence>
        {mode === 'draw' && !reviewPopoverOpen && (
          <div
            className={`calque-draw-subbar-anchor${
              subbarBelow ? ' calque-draw-subbar-anchor--below' : ''
            }`}
          >
            <motion.div
              key="calque-draw-subbar"
              className="calque-draw-subbar"
              role="toolbar"
              aria-label="Drawing annotation tools"
              initial={{ opacity: 0, scale: 0.96, y: subbarBelow ? -6 : 6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{
                opacity: 0,
                scale: 0.96,
                y: subbarBelow ? -4 : 4,
                transition: { duration: 0.13, ease: EASE_OUT },
              }}
              transition={{ duration: 0.18, ease: EASE_OUT }}
              style={{ transformOrigin: subbarBelow ? 'top center' : 'bottom center' }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
            >
              {/* 5 Shape Selector Buttons */}
              <div className="calque-draw-group" role="group" aria-label="Shape">
                {DRAW_SHAPES.map((item) => {
                  const active = drawShape === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`calque-shape-btn ${active ? 'calque-shape-btn--active' : ''}`}
                      onClick={() => onSelectDrawShape(item.id)}
                      aria-label={item.label}
                      aria-pressed={active}
                      title={item.title}
                    >
                      {item.icon}
                    </button>
                  );
                })}
              </div>

              <div className="calque-draw-sep" />

              {/* 7 Color Swatches */}
              <div className="calque-draw-swatches" role="group" aria-label="Stroke color">
                {DRAW_COLORS.map((c) => {
                  const active = drawColor.toLowerCase() === c.hex.toLowerCase();
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className={`calque-swatch ${active ? 'calque-swatch--active' : ''}`}
                      style={{ backgroundColor: c.hex }}
                      onClick={() => onSelectDrawColor(c.hex)}
                      aria-label={c.label}
                      aria-pressed={active}
                      title={c.label}
                    />
                  );
                })}
              </div>

              <div className="calque-draw-sep" />

              {/* 3 Stroke Width Buttons */}
              <div className="calque-draw-group" role="group" aria-label="Stroke width">
                {DRAW_STROKE_WIDTHS.map((sw) => {
                  const active = selectedStrokeOpt === sw.value;
                  return (
                    <button
                      key={sw.value}
                      type="button"
                      className={`calque-stroke-btn ${active ? 'calque-stroke-btn--active' : ''}`}
                      onClick={() => onSelectDrawStrokeWidth(sw.value)}
                      aria-label={sw.label}
                      aria-pressed={active}
                      title={sw.label}
                    >
                      <span
                        className="calque-stroke-bar"
                        style={{ height: sw.value }}
                      />
                    </button>
                  );
                })}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Floating Submit Review Sheet */}
      <AnimatePresence>
        {reviewPopoverOpen && pendingPins.length > 0 && (
          <div
            className={`calque-review-sheet-anchor${
              sheetBelow ? ' calque-review-sheet-anchor--below' : ''
            }`}
          >
            <motion.div
              key="calque-review-sheet"
              className="calque-review-sheet"
              role="dialog"
              aria-label="Pending review batch"
              initial={{ opacity: 0, scale: 0.96, y: sheetBelow ? -8 : 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{
                opacity: 0,
                scale: 0.96,
                y: sheetBelow ? -6 : 6,
                transition: { duration: 0.14, ease: EASE_OUT },
              }}
              transition={{ duration: 0.2, ease: EASE_OUT }}
              style={{ transformOrigin: sheetBelow ? 'top center' : 'bottom center' }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="calque-review-sheet-header">
                <div className="calque-review-sheet-title-wrap">
                  <Clock size={13} style={{ color: 'var(--pinpr-amber)', flexShrink: 0 }} />
                  <span className="calque-review-sheet-title">Pending review</span>
                  <span className="calque-review-count-pill">
                    {pendingPins.length} unsent
                  </span>
                </div>
                <button
                  type="button"
                  className="pinpr-icon-btn"
                  onClick={onToggleReviewPopover}
                  title="Close (Esc)"
                  aria-label="Close pending review sheet"
                >
                  <X size={14} />
                </button>
              </div>

              <div className="calque-review-list pinpr-scroll">
                {pendingPins.map((pin) => {
                  const routeLabel = pin.anchor.route || pin.context.route || '/';
                  const drawing = pin.anchor.drawing;
                  const itemError = reviewItemErrors?.[pin.id];
                  return (
                    <div
                      key={pin.id}
                      role="button"
                      tabIndex={0}
                      className={`calque-review-item ${itemError ? 'calque-review-item--error' : ''}`}
                      onClick={() => onSelectPendingPin(pin)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelectPendingPin(pin);
                        }
                      }}
                    >
                      <div className="calque-review-item-main">
                        <div className="calque-review-item-meta">
                          <span
                            className={`calque-cat-dot calque-cat-dot--${pin.category}`}
                            title={pin.category}
                          />
                          <span className="calque-review-route" title={routeLabel}>
                            {routeLabel}
                          </span>
                          {drawing && (
                            <span
                              className="calque-review-shape-chip"
                              title={`Drawing (${drawing.shape})`}
                            >
                              <span
                                style={{
                                  width: 6,
                                  height: 6,
                                  borderRadius: 999,
                                  backgroundColor: drawing.color,
                                }}
                              />
                              {renderCompactShapeIcon(drawing.shape)}
                            </span>
                          )}
                        </div>
                        <div className="calque-review-snippet">{pin.body}</div>
                        {itemError && (
                          <div className="calque-review-item-error" role="alert">
                            <AlertCircle size={11} style={{ flexShrink: 0 }} />
                            <span>{itemError}</span>
                          </div>
                        )}
                      </div>

                      <div className="calque-review-row-actions">
                        <button
                          type="button"
                          className="calque-review-row-btn"
                          disabled={submittingReview || draftingSummary}
                          title="Post now"
                          aria-label="Post this comment now"
                          onClick={(e) => {
                            e.stopPropagation();
                            onPostSinglePending(pin);
                          }}
                        >
                          <Send size={11} />
                        </button>
                        <button
                          type="button"
                          className="calque-review-row-btn calque-review-row-btn--danger"
                          disabled={submittingReview || draftingSummary}
                          title="Discard draft"
                          aria-label="Discard this draft"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDiscardPending(pin.id);
                          }}
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="calque-review-summary-wrap">
                {reviewError && (
                  <div className="calque-review-error-banner" role="alert">
                    <AlertCircle size={13} style={{ flexShrink: 0, marginTop: 1 }} />
                    <span className="calque-review-error-text">{reviewError}</span>
                    {onDismissReviewError && (
                      <button
                        type="button"
                        className="calque-review-error-close"
                        onClick={onDismissReviewError}
                        aria-label="Dismiss error"
                        title="Dismiss"
                      >
                        <X size={12} />
                      </button>
                    )}
                  </div>
                )}
                {aiEnabled && onDraftSummaryNote && pendingPins.length > 0 && (
                  <div className="pinpr-ai-strip-row" style={{ marginBottom: 6 }}>
                    <button
                      type="button"
                      className="pinpr-ai-btn"
                      disabled={draftingSummary || submittingReview}
                      onClick={() => void handleDraftSummaryClick()}
                      title="Draft a concise PR review summary from your staged pins"
                    >
                      {draftingSummary ? (
                        <>
                          <Loader2 size={11} className="pinpr-spin" />
                          <span>Drafting summary…</span>
                        </>
                      ) : (
                        <>
                          <Sparkles size={11} />
                          <span>Draft summary</span>
                        </>
                      )}
                    </button>
                    {previousSummaryNote !== null && !draftingSummary && (
                      <button
                        type="button"
                        className="pinpr-ai-chip"
                        onClick={() => {
                          setSummaryNote(previousSummaryNote);
                          setPreviousSummaryNote(null);
                          setSummaryAiError(null);
                        }}
                        title="Restore previous summary note"
                      >
                        <RotateCcw size={10} />
                        <span>Undo</span>
                      </button>
                    )}
                  </div>
                )}
                {summaryAiError && (
                  <div className="pinpr-ai-error" role="alert" style={{ marginBottom: 6 }}>
                    {summaryAiError}
                  </div>
                )}
                <textarea
                  rows={2}
                  className="calque-review-textarea"
                  placeholder="Add an optional summary note for this review..."
                  value={summaryNote}
                  disabled={submittingReview || draftingSummary}
                  onChange={(e) => {
                    setSummaryNote(e.target.value);
                    if (summaryAiError) setSummaryAiError(null);
                  }}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                      e.preventDefault();
                      handleSubmitReviewClick();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      onToggleReviewPopover();
                    }
                  }}
                />
              </div>

              <div className="calque-review-sheet-footer">
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.96 }}
                  transition={TAP_TRANSITION}
                  className={`calque-review-discard-btn ${
                    confirmDiscardAll ? 'calque-review-discard-btn--confirm' : ''
                  }`}
                  disabled={submittingReview || draftingSummary}
                  onClick={handleDiscardAllClick}
                  title={
                    confirmDiscardAll
                      ? 'Click again to discard all staged drafts'
                      : 'Discard all staged drafts'
                  }
                >
                  <motion.span
                    className="calque-rolling-icon"
                    animate={confirmDiscardAll ? { rotate: [0, -10, 8, -4, 0] } : { rotate: 0 }}
                    transition={{ duration: 0.28, ease: EASE_OUT }}
                  >
                    <Trash2 size={11} />
                  </motion.span>
                  <RollingText
                    text={confirmDiscardAll ? 'Confirm?' : 'Discard all'}
                    direction={confirmDiscardAll ? 1 : -1}
                    labels={DISCARD_LABELS}
                  />
                </motion.button>

                <button
                  type="button"
                  className="calque-submit-review-btn"
                  disabled={submittingReview || draftingSummary || pendingPins.length === 0}
                  onClick={handleSubmitReviewClick}
                >
                  {submittingReview ? (
                    <>
                      <Loader2 size={12} className="pinpr-spin" />
                      <span>Submitting…</span>
                    </>
                  ) : (
                    <>
                      <Send size={11} />
                      <span>Submit review ({pendingPins.length})</span>
                    </>
                  )}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <motion.div
        ref={barRef}
        className={`pinpr-toolbar ${dragging ? 'pinpr-toolbar--dragging' : ''} ${reviewPopoverOpen ? 'pinpr-toolbar--engaged' : ''}`}
        initial={{ opacity: 0, y: 14, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: dragging ? 1.018 : 1 }}
        transition={{ type: 'spring', duration: 0.42, bounce: 0.14 }}
        style={{ borderRadius: 9999 }}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        onMouseLeave={handleToolbarMouseLeave}
      >
        {/* Drag grip handle */}
        <div
          className="pinpr-toolbar-grip"
          onPointerDown={handleGripPointerDown}
          role="presentation"
          aria-label="Drag toolbar"
        >
          <GripVertical size={14} />
        </div>

        {/* Pin Mode (C) */}
        <motion.button
          type="button"
          className={`pinpr-tool-btn ${
            mode === 'pin' ? 'pinpr-tool-btn--active pinpr-tool-btn--has-pill' : ''
          }`}
          whileTap={{ scale: 0.94 }}
          transition={TAP_TRANSITION}
          onClick={onTogglePinMode}
          onMouseEnter={() => handleToolEnter('pin')}
          onMouseLeave={() => handleToolLeave('pin')}
          onFocus={() => handleToolEnter('pin')}
          onBlur={() => handleToolLeave('pin')}
          aria-label="Pin element (C)"
          aria-pressed={mode === 'pin'}
        >
          {renderModeActivePill('pin', 'accent')}
          <span className="pinpr-tool-btn-inner">
            <MapPinPlus size={15} />
          </span>
          {renderTooltip('pin', 'Pin element', 'C')}
        </motion.button>

        {/* Draw Mode (A) */}
        <motion.button
          type="button"
          className={`pinpr-tool-btn ${
            mode === 'draw' ? 'pinpr-tool-btn--active pinpr-tool-btn--has-pill' : ''
          }`}
          whileTap={{ scale: 0.94 }}
          transition={TAP_TRANSITION}
          onClick={onToggleDrawMode}
          onMouseEnter={() => handleToolEnter('draw')}
          onMouseLeave={() => handleToolLeave('draw')}
          onFocus={() => handleToolEnter('draw')}
          onBlur={() => handleToolLeave('draw')}
          aria-label="Draw annotation (A)"
          aria-pressed={mode === 'draw'}
        >
          {renderModeActivePill('draw', 'accent')}
          <span className="pinpr-tool-btn-inner">
            <Pencil size={15} />
          </span>
          {renderTooltip('draw', 'Draw', 'A')}
        </motion.button>

        {/* Freeze UI (Alt+F) */}
        <motion.button
          type="button"
          className={`pinpr-tool-btn ${
            frozen ? 'pinpr-tool-btn--sky pinpr-tool-btn--has-pill' : ''
          }`}
          whileTap={{ scale: 0.94 }}
          transition={TAP_TRANSITION}
          onClick={onToggleFreeze}
          onMouseEnter={() => handleToolEnter('freeze')}
          onMouseLeave={() => handleToolLeave('freeze')}
          onFocus={() => handleToolEnter('freeze')}
          onBlur={() => handleToolLeave('freeze')}
          aria-label={frozen ? 'Unfreeze UI (Alt+F)' : 'Freeze hover and menus (Alt+F)'}
          aria-pressed={frozen}
        >
          {renderIndependentPill('pill-freeze', frozen, 'sky')}
          <span className="pinpr-tool-btn-inner">
            <Snowflake size={15} />
          </span>
          {renderTooltip('freeze', frozen ? 'Unfreeze UI' : 'Freeze hover / menus', 'Alt+F')}
        </motion.button>

        {/* Slow Motion Time Dilation (S) */}
        <motion.button
          type="button"
          className={`pinpr-tool-btn ${
            isSlowMo ? 'pinpr-tool-btn--amber pinpr-tool-btn--has-pill' : ''
          }`}
          whileTap={{ scale: 0.94 }}
          transition={TAP_TRANSITION}
          onClick={onToggleSlowMo}
          onMouseEnter={() => handleToolEnter('slowmo')}
          onMouseLeave={() => handleToolLeave('slowmo')}
          onFocus={() => handleToolEnter('slowmo')}
          onBlur={() => handleToolLeave('slowmo')}
          aria-label={
            isSlowMo
              ? `Slow motion active (${timeScale}x) — press S to reset`
              : 'Slow down page animations (S)'
          }
          aria-pressed={isSlowMo}
        >
          {renderIndependentPill('pill-slowmo', isSlowMo, 'amber')}
          <span className="pinpr-tool-btn-inner pinpr-tool-btn-inner--expandable">
            <Gauge size={15} />
            <AnimatePresence initial={false}>
              {isSlowMo && (
                <motion.span
                  key="slowmo-badge-slot"
                  className="calque-tool-badge-expand"
                  initial={{ width: 0, opacity: 0 }}
                  animate={{ width: 'auto', opacity: 1 }}
                  exit={{
                    width: 0,
                    opacity: 0,
                    transition: { duration: 0.18, ease: EASE_OUT },
                  }}
                  transition={BADGE_EXPAND_TRANSITION}
                >
                  <motion.span
                    className="pinpr-tool-badge pinpr-tool-badge--amber"
                    style={{ transformOrigin: 'left center' }}
                    initial={{ scale: 0.85 }}
                    animate={{ scale: 1 }}
                    exit={{ scale: 0.85, transition: { duration: 0.14, ease: EASE_OUT } }}
                    transition={BADGE_EXPAND_TRANSITION}
                  >
                    {timeScale}×
                  </motion.span>
                </motion.span>
              )}
            </AnimatePresence>
          </span>
          {renderTooltip(
            'slowmo',
            isSlowMo ? `Slow motion (${timeScale}×) · Shift+S cycle` : 'Slow-mo animations',
            'S'
          )}
        </motion.button>

        {/* Record Motion (R) */}
        <motion.button
          type="button"
          className={`pinpr-tool-btn ${
            mode === 'recording' ? 'pinpr-tool-btn--recording pinpr-tool-btn--has-pill' : ''
          }`}
          whileTap={{ scale: 0.94 }}
          transition={TAP_TRANSITION}
          onClick={onToggleRecordMotion}
          onMouseEnter={() => handleToolEnter('recording')}
          onMouseLeave={() => handleToolLeave('recording')}
          onFocus={() => handleToolEnter('recording')}
          onBlur={() => handleToolLeave('recording')}
          aria-label={
            mode === 'recording' ? 'Stop motion capture (R)' : 'Record motion clip (R)'
          }
          aria-pressed={mode === 'recording'}
        >
          {renderModeActivePill('recording', 'recording')}
          <span className="pinpr-tool-btn-inner">
            <Activity size={15} />
          </span>
          {renderTooltip(
            'recording',
            mode === 'recording' ? 'Stop motion capture' : 'Record motion clip',
            'R'
          )}
        </motion.button>

        {/* Inspect Styles (I) */}
        <motion.button
          type="button"
          className={`pinpr-tool-btn ${
            mode === 'inspect' ? 'pinpr-tool-btn--sky pinpr-tool-btn--has-pill' : ''
          }`}
          whileTap={{ scale: 0.94 }}
          transition={TAP_TRANSITION}
          onClick={onToggleInspect}
          onMouseEnter={() => handleToolEnter('inspect')}
          onMouseLeave={() => handleToolLeave('inspect')}
          onFocus={() => handleToolEnter('inspect')}
          onBlur={() => handleToolLeave('inspect')}
          aria-label="Design inspector (I)"
          aria-pressed={mode === 'inspect'}
        >
          {renderModeActivePill('inspect', 'sky')}
          <span className="pinpr-tool-btn-inner">
            <Crosshair size={15} />
          </span>
          {renderTooltip('inspect', 'Design inspector', 'I')}
        </motion.button>

        {/* PR Impact / Diff Lens (D) */}
        <motion.button
          type="button"
          className={`pinpr-tool-btn ${
            mode === 'impact' ? 'pinpr-tool-btn--emerald pinpr-tool-btn--has-pill' : ''
          }`}
          whileTap={{ scale: 0.94 }}
          transition={TAP_TRANSITION}
          onClick={onToggleImpact}
          onMouseEnter={() => handleToolEnter('impact')}
          onMouseLeave={() => handleToolLeave('impact')}
          onFocus={() => handleToolEnter('impact')}
          onBlur={() => handleToolLeave('impact')}
          aria-label={
            mode === 'impact' && impactCount > 0
              ? `PR Impact Lens (${impactCount} highlighted)`
              : 'PR Impact Lens (D)'
          }
          aria-pressed={mode === 'impact'}
        >
          {renderModeActivePill('impact', 'emerald')}
          <span className="pinpr-tool-btn-inner pinpr-tool-btn-inner--expandable">
            <GitCompareArrows size={15} />
            <AnimatePresence initial={false}>
              {mode === 'impact' && impactCount > 0 && (
                <motion.span
                  key="impact-badge-slot"
                  className="calque-tool-badge-expand"
                  initial={{ width: 0, opacity: 0 }}
                  animate={{ width: 'auto', opacity: 1 }}
                  exit={{
                    width: 0,
                    opacity: 0,
                    transition: { duration: 0.18, ease: EASE_OUT },
                  }}
                  transition={BADGE_EXPAND_TRANSITION}
                >
                  <motion.span
                    className="pinpr-tool-badge pinpr-tool-badge--emerald"
                    style={{ transformOrigin: 'left center' }}
                    initial={{ scale: 0.85 }}
                    animate={{ scale: 1 }}
                    exit={{ scale: 0.85, transition: { duration: 0.14, ease: EASE_OUT } }}
                    transition={BADGE_EXPAND_TRANSITION}
                  >
                    {impactCount}
                  </motion.span>
                </motion.span>
              )}
            </AnimatePresence>
          </span>
          {renderTooltip('impact', 'PR Impact Lens', 'D')}
        </motion.button>

        {/* Inbox Drawer (B) */}
        <motion.button
          type="button"
          className={`pinpr-tool-btn ${
            inboxOpen ? 'pinpr-tool-btn--active pinpr-tool-btn--has-pill' : ''
          }`}
          whileTap={{ scale: 0.94 }}
          transition={TAP_TRANSITION}
          onClick={onToggleInbox}
          onMouseEnter={() => handleToolEnter('inbox')}
          onMouseLeave={() => handleToolLeave('inbox')}
          onFocus={() => handleToolEnter('inbox')}
          onBlur={() => handleToolLeave('inbox')}
          aria-label={inboxAriaLabel}
          aria-pressed={inboxOpen}
        >
          {renderIndependentPill('pill-inbox', inboxOpen, 'accent')}
          <span className="pinpr-tool-btn-inner">
            <Inbox size={15} />
            {openPinsCount > 0 && (
              <span className="pinpr-tool-badge">{openPinsCount}</span>
            )}
            {fixedPinsCount > 0 && (
              <span className="pinpr-tool-badge pinpr-tool-badge--violet">
                {fixedPinsCount}
              </span>
            )}
          </span>
          {renderTooltip('inbox', 'PR Inbox', 'B')}
        </motion.button>

        {/* Hide/Show Markers (H) */}
        <motion.button
          type="button"
          className="pinpr-tool-btn"
          whileTap={{ scale: 0.94 }}
          transition={TAP_TRANSITION}
          onClick={onTogglePinsVisible}
          onMouseEnter={() => handleToolEnter('visibility')}
          onMouseLeave={() => handleToolLeave('visibility')}
          onFocus={() => handleToolEnter('visibility')}
          onBlur={() => handleToolLeave('visibility')}
          aria-label={pinsVisible ? 'Hide pins (H)' : 'Show pins (H)'}
          aria-pressed={!pinsVisible}
        >
          <span className="pinpr-tool-btn-inner">
            {pinsVisible ? <Eye size={15} /> : <EyeOff size={15} />}
          </span>
          {renderTooltip('visibility', pinsVisible ? 'Hide pins' : 'Show pins', 'H')}
        </motion.button>

        {/* Sound Notifications Mute/Unmute */}
        <motion.button
          type="button"
          className={`pinpr-tool-btn ${!soundNotifications ? 'pinpr-tool-btn--muted' : ''}`}
          whileTap={{ scale: 0.94 }}
          transition={TAP_TRANSITION}
          onClick={onToggleSound}
          onMouseEnter={() => handleToolEnter('sound')}
          onMouseLeave={() => handleToolLeave('sound')}
          onFocus={() => handleToolEnter('sound')}
          onBlur={() => handleToolLeave('sound')}
          aria-label={soundNotifications ? 'Mute sound alerts' : 'Enable sound alerts'}
          aria-pressed={soundNotifications}
        >
          <span className="pinpr-tool-btn-inner">
            {soundNotifications ? <Volume2 size={14} /> : <VolumeX size={14} />}
          </span>
          {renderTooltip(
            'sound',
            soundNotifications ? 'Sound alerts on' : 'Sound alerts muted'
          )}
        </motion.button>

        {/* Pending Review Batch Pill (visible whenever drafts are staged) */}
        <AnimatePresence>
          {pendingPins.length > 0 && (
            <motion.button
              key="calque-review-trigger"
              type="button"
              className={`calque-review-btn ${
                reviewPopoverOpen ? 'calque-review-btn--open' : ''
              }`}
              initial={{ opacity: 0, scale: 0.88 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{
                opacity: 0,
                scale: 0.88,
                transition: { duration: 0.14, ease: EASE_OUT },
              }}
              transition={{ duration: 0.18, ease: EASE_OUT }}
              whileTap={{ scale: 0.96 }}
              onClick={onToggleReviewPopover}
              onMouseEnter={() => handleToolEnter('review')}
              onMouseLeave={() => handleToolLeave('review')}
              onFocus={() => handleToolEnter('review')}
              onBlur={() => handleToolLeave('review')}
              aria-label={`Pending review (${pendingPins.length} unsent)`}
              aria-expanded={reviewPopoverOpen}
            >
              <Layers size={12} />
              <span>Review</span>
              <span className="calque-review-badge">{pendingPins.length}</span>
              {!reviewPopoverOpen &&
                renderTooltip(
                  'review',
                  `${pendingPins.length} pending ${
                    pendingPins.length === 1 ? 'comment' : 'comments'
                  } to submit`
                )}
            </motion.button>
          )}
        </AnimatePresence>

        <div className="pinpr-toolbar-divider" />

        {/* PR Sync Pill */}
        <button
          type="button"
          className="pinpr-pr-pill"
          onClick={onClickPrPill}
          onMouseEnter={() => handleToolEnter('pr')}
          onMouseLeave={() => handleToolLeave('pr')}
          onFocus={() => handleToolEnter('pr')}
          onBlur={() => handleToolLeave('pr')}
          aria-label={prTooltipLabel}
        >
          <span className={statusDotClass} />
          {!pr || !pr.isDemo ? (
            <GitHubIcon size={12.5} style={{ color: 'var(--pinpr-text-muted)' }} />
          ) : (
            <GitPullRequest size={13} style={{ color: 'var(--pinpr-text-muted)' }} />
          )}
          <span>{prLabel}</span>
          {renderTooltip('pr', prTooltipLabel)}
        </button>

        {/* Demo Persona Switcher */}
        {pr?.isDemo && (
          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            transition={TAP_TRANSITION}
            className="pinpr-persona-pill"
            onClick={onToggleDemoPersona}
            onMouseEnter={() => handleToolEnter('persona')}
            onMouseLeave={() => handleToolLeave('persona')}
            onFocus={() => handleToolEnter('persona')}
            onBlur={() => handleToolLeave('persona')}
            aria-label={`Switch demo persona (currently ${demoPersona})`}
          >
            <span className="calque-rolling-icon">
              <UserRound size={12} />
            </span>
            <RollingText
              text={demoPersona === 'Designer' ? 'Designer' : 'Dev'}
              direction={demoPersona === 'Designer' ? -1 : 1}
              labels={PERSONA_LABELS}
            />
            {renderTooltip('persona', 'Switch persona · Designer ↔ Dev')}
          </motion.button>
        )}
      </motion.div>
    </div>
  );
});

Toolbar.displayName = 'Toolbar';
