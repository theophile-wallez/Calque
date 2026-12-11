import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  Check,
  Clock,
  Gauge,
  Play,
  Snowflake,
  Square,
} from 'lucide-react';
import type { PinThread } from '../../shared/types';
import type { ProjectedDrawing, ResolvedAnchor } from '../anchor';
import type { SlowMoRate } from '../main-world';
import type { OverlayMode } from './Toolbar';

export interface ResolvedPinItem {
  pin: PinThread;
  resolved: ResolvedAnchor;
  index: number;
}

export interface HoveredTarget {
  rect: DOMRect;
  label: string;
}

export interface HighlightRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PinOverlayProps {
  pins: ResolvedPinItem[];
  pinsVisible: boolean;
  activePinId: string | null;
  hoveredPinId?: string | null;
  hoveredTarget: HoveredTarget | null;
  dragSelectionRect?: HighlightRect | null;
  liveDrawing?: ProjectedDrawing | null;
  draftDrawing?: ProjectedDrawing | null;
  mode: OverlayMode;
  frozen: boolean;
  timeScale?: SlowMoRate;
  recordingStartedAt?: number | null;
  replayHighlightRect: HighlightRect | null;
  onSelectPin: (id: string) => void;
  onHoverPin: (id: string | null) => void;
  onUnfreeze?: () => void;
  onStopRecording?: () => void;
  onSetTimeScale?: (rate: SlowMoRate) => void;
}

const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];
const BANNER_SPRING = { type: 'spring' as const, duration: 0.28, bounce: 0.08 };
const PIN_SPRING = { type: 'spring' as const, duration: 0.3, bounce: 0.16 };

const AVATAR_COLORS = [
  '#FA520F',
  '#6366F1',
  '#0EA5E9',
  '#10B981',
  '#EC4899',
  '#8B5CF6',
  '#D97706',
  '#14B8A6',
];

function getInitials(name: string): string {
  const clean = name.trim();
  if (!clean) return '?';
  const parts = clean.split(/[\s_-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

function getAvatarBg(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  const idx = Math.abs(hash) % AVATAR_COLORS.length;
  return AVATAR_COLORS[idx] ?? '#FA520F';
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

const RecordingTimer: React.FC<{ startTime: number | null }> = React.memo(({ startTime }) => {
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    if (startTime === null) {
      setElapsedMs(0);
      return;
    }
    setElapsedMs(Math.max(0, getRawPerfNow() - startTime));
    const id = window.setInterval(() => {
      setElapsedMs(Math.max(0, getRawPerfNow() - startTime));
    }, 100);
    return () => window.clearInterval(id);
  }, [startTime]);

  return (
    <span className="pinpr-banner-timer">
      {(elapsedMs / 1000).toFixed(1)}s
    </span>
  );
});
RecordingTimer.displayName = 'RecordingTimer';

const SLOW_RATES: SlowMoRate[] = [0.5, 0.25, 0.1];

interface RenderSvgShapeOptions {
  key: string;
  selected?: boolean;
  dim?: boolean;
  isPending?: boolean;
  interactive?: boolean;
  title?: string;
  onClick?: (e: React.MouseEvent) => void;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
}

function buildSmoothFreehandPath(
  points: Array<{ x: number; y: number }> | undefined,
  start: { x: number; y: number },
  end: { x: number; y: number }
): string {
  if (!points || points.length === 0) {
    return `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} L ${end.x.toFixed(1)} ${end.y.toFixed(1)}`;
  }
  const first = points[0]!;
  if (points.length === 1) {
    return `M ${first.x.toFixed(1)} ${first.y.toFixed(1)} L ${(first.x + 0.5).toFixed(1)} ${(first.y + 0.5).toFixed(1)}`;
  }
  if (points.length === 2) {
    const second = points[1]!;
    return `M ${first.x.toFixed(1)} ${first.y.toFixed(1)} L ${second.x.toFixed(1)} ${second.y.toFixed(1)}`;
  }
  let d = `M ${first.x.toFixed(1)} ${first.y.toFixed(1)}`;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i]!;
    const next = points[i + 1]!;
    const midX = (p.x + next.x) / 2;
    const midY = (p.y + next.y) / 2;
    d += ` Q ${p.x.toFixed(1)} ${p.y.toFixed(1)} ${midX.toFixed(1)} ${midY.toFixed(1)}`;
  }
  const last = points[points.length - 1]!;
  d += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
  return d;
}

function isDrawingInViewport(geom: ProjectedDrawing): boolean {
  const pad = 80;
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 900;

  let minX = Math.min(geom.start.x, geom.end.x);
  let maxX = Math.max(geom.start.x, geom.end.x);
  let minY = Math.min(geom.start.y, geom.end.y);
  let maxY = Math.max(geom.start.y, geom.end.y);

  if (geom.points && geom.points.length > 0) {
    for (const pt of geom.points) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }
  }

  return maxX >= -pad && maxY >= -pad && minX <= vw + pad && minY <= vh + pad;
}

function renderSvgShape(
  geom: ProjectedDrawing,
  opts: RenderSvgShapeOptions
): React.ReactNode {
  const sw = Math.max(1, Math.min(8, Number.isFinite(geom.strokeWidth) ? geom.strokeWidth : 2.5));
  const mainSw = opts.selected ? sw + 0.75 : sw;
  const haloSw = mainSw + 2;
  const haloColor = 'rgba(0, 0, 0, 0.45)';
  const hitSw = Math.max(14, sw + 12);
  const fillOpacity = opts.selected ? 0.16 : 0.1;
  const groupOpacity = opts.dim ? 0.62 : 1;
  const dashArray = opts.isPending ? '6 4' : undefined;

  const hitHandlers = opts.interactive
    ? {
        className: 'calque-drawing-hit',
        onPointerDown: (e: React.PointerEvent) => e.stopPropagation(),
        onClick: (e: React.MouseEvent) => {
          e.stopPropagation();
          opts.onClick?.(e);
        },
        onMouseEnter: opts.onMouseEnter,
        onMouseLeave: opts.onMouseLeave,
      }
    : undefined;

  if (geom.shape === 'rect') {
    const x = Math.min(geom.start.x, geom.end.x);
    const y = Math.min(geom.start.y, geom.end.y);
    const w = Math.max(1, Math.abs(geom.end.x - geom.start.x));
    const h = Math.max(1, Math.abs(geom.end.y - geom.start.y));
    const rx = Math.min(4, w / 4, h / 4);

    return (
      <g key={opts.key} className="calque-drawing-group" opacity={groupOpacity}>
        {opts.title && <title>{opts.title}</title>}
        <rect
          x={x}
          y={y}
          width={w}
          height={h}
          rx={rx}
          fill={geom.color}
          fillOpacity={fillOpacity}
          stroke="none"
        />
        <rect
          x={x}
          y={y}
          width={w}
          height={h}
          rx={rx}
          fill="none"
          stroke={haloColor}
          strokeWidth={haloSw}
          strokeLinejoin="round"
          strokeDasharray={dashArray}
        />
        <rect
          x={x}
          y={y}
          width={w}
          height={h}
          rx={rx}
          fill="none"
          stroke={geom.color}
          strokeWidth={mainSw}
          strokeLinejoin="round"
          strokeDasharray={dashArray}
        />
        {hitHandlers && (
          <rect
            x={x}
            y={y}
            width={w}
            height={h}
            rx={rx}
            fill="none"
            stroke="transparent"
            strokeWidth={hitSw}
            {...hitHandlers}
          />
        )}
      </g>
    );
  }

  if (geom.shape === 'ellipse') {
    const cx = (geom.start.x + geom.end.x) / 2;
    const cy = (geom.start.y + geom.end.y) / 2;
    const rx = Math.max(1, Math.abs(geom.end.x - geom.start.x) / 2);
    const ry = Math.max(1, Math.abs(geom.end.y - geom.start.y) / 2);

    return (
      <g key={opts.key} className="calque-drawing-group" opacity={groupOpacity}>
        {opts.title && <title>{opts.title}</title>}
        <ellipse
          cx={cx}
          cy={cy}
          rx={rx}
          ry={ry}
          fill={geom.color}
          fillOpacity={fillOpacity}
          stroke="none"
        />
        <ellipse
          cx={cx}
          cy={cy}
          rx={rx}
          ry={ry}
          fill="none"
          stroke={haloColor}
          strokeWidth={haloSw}
          strokeDasharray={dashArray}
        />
        <ellipse
          cx={cx}
          cy={cy}
          rx={rx}
          ry={ry}
          fill="none"
          stroke={geom.color}
          strokeWidth={mainSw}
          strokeDasharray={dashArray}
        />
        {hitHandlers && (
          <ellipse
            cx={cx}
            cy={cy}
            rx={rx}
            ry={ry}
            fill="none"
            stroke="transparent"
            strokeWidth={hitSw}
            {...hitHandlers}
          />
        )}
      </g>
    );
  }

  if (geom.shape === 'line') {
    return (
      <g key={opts.key} className="calque-drawing-group" opacity={groupOpacity}>
        {opts.title && <title>{opts.title}</title>}
        <line
          x1={geom.start.x}
          y1={geom.start.y}
          x2={geom.end.x}
          y2={geom.end.y}
          stroke={haloColor}
          strokeWidth={haloSw}
          strokeLinecap="round"
          strokeDasharray={dashArray}
        />
        <line
          x1={geom.start.x}
          y1={geom.start.y}
          x2={geom.end.x}
          y2={geom.end.y}
          stroke={geom.color}
          strokeWidth={mainSw}
          strokeLinecap="round"
          strokeDasharray={dashArray}
        />
        {hitHandlers && (
          <line
            x1={geom.start.x}
            y1={geom.start.y}
            x2={geom.end.x}
            y2={geom.end.y}
            stroke="transparent"
            strokeWidth={hitSw}
            strokeLinecap="round"
            {...hitHandlers}
          />
        )}
      </g>
    );
  }

  if (geom.shape === 'arrow') {
    const dx = geom.end.x - geom.start.x;
    const dy = geom.end.y - geom.start.y;
    const len = Math.hypot(dx, dy);
    const angle = Math.atan2(dy, dx);
    const headLen = Math.min(Math.max(12, mainSw * 4.5), Math.max(9, len * 0.7));
    const spread = Math.PI / 6.5;

    const tipX = geom.end.x;
    const tipY = geom.end.y;
    const leftX = tipX - headLen * Math.cos(angle - spread);
    const leftY = tipY - headLen * Math.sin(angle - spread);
    const rightX = tipX - headLen * Math.cos(angle + spread);
    const rightY = tipY - headLen * Math.sin(angle + spread);
    const notchX = tipX - headLen * 0.74 * Math.cos(angle);
    const notchY = tipY - headLen * 0.74 * Math.sin(angle);

    const shaftShorten = len > headLen * 0.65 ? headLen * 0.65 : len * 0.35;
    const shaftEndX = tipX - shaftShorten * Math.cos(angle);
    const shaftEndY = tipY - shaftShorten * Math.sin(angle);

    const polyPoints = `${tipX.toFixed(1)},${tipY.toFixed(1)} ${leftX.toFixed(1)},${leftY.toFixed(1)} ${notchX.toFixed(1)},${notchY.toFixed(1)} ${rightX.toFixed(1)},${rightY.toFixed(1)}`;

    return (
      <g key={opts.key} className="calque-drawing-group" opacity={groupOpacity}>
        {opts.title && <title>{opts.title}</title>}
        {len > 2 && (
          <line
            x1={geom.start.x}
            y1={geom.start.y}
            x2={shaftEndX}
            y2={shaftEndY}
            stroke={haloColor}
            strokeWidth={haloSw}
            strokeLinecap="round"
            strokeDasharray={dashArray}
          />
        )}
        <polygon
          points={polyPoints}
          fill={haloColor}
          stroke={haloColor}
          strokeWidth={2}
          strokeLinejoin="round"
        />
        {len > 2 && (
          <line
            x1={geom.start.x}
            y1={geom.start.y}
            x2={shaftEndX}
            y2={shaftEndY}
            stroke={geom.color}
            strokeWidth={mainSw}
            strokeLinecap="round"
            strokeDasharray={dashArray}
          />
        )}
        <polygon
          points={polyPoints}
          fill={geom.color}
          stroke={geom.color}
          strokeWidth={0.75}
          strokeLinejoin="round"
        />
        {hitHandlers && (
          <>
            <line
              x1={geom.start.x}
              y1={geom.start.y}
              x2={tipX}
              y2={tipY}
              stroke="transparent"
              strokeWidth={hitSw}
              strokeLinecap="round"
              {...hitHandlers}
            />
            <polygon
              points={polyPoints}
              fill="transparent"
              stroke="transparent"
              strokeWidth={8}
              className="calque-drawing-hit--fill"
              onPointerDown={hitHandlers.onPointerDown}
              onClick={hitHandlers.onClick}
              onMouseEnter={hitHandlers.onMouseEnter}
              onMouseLeave={hitHandlers.onMouseLeave}
            />
          </>
        )}
      </g>
    );
  }

  // Freehand smooth quadratic Bezier path
  const pathD = buildSmoothFreehandPath(geom.points, geom.start, geom.end);
  return (
    <g key={opts.key} className="calque-drawing-group" opacity={groupOpacity}>
      {opts.title && <title>{opts.title}</title>}
      <path
        d={pathD}
        fill="none"
        stroke={haloColor}
        strokeWidth={haloSw}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={dashArray}
      />
      <path
        d={pathD}
        fill="none"
        stroke={geom.color}
        strokeWidth={mainSw}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={dashArray}
      />
      {hitHandlers && (
        <path
          d={pathD}
          fill="none"
          stroke="transparent"
          strokeWidth={hitSw}
          strokeLinecap="round"
          strokeLinejoin="round"
          {...hitHandlers}
        />
      )}
    </g>
  );
}

export const PinOverlay: React.FC<PinOverlayProps> = React.memo(({
  pins,
  pinsVisible,
  activePinId,
  hoveredPinId = null,
  hoveredTarget,
  dragSelectionRect = null,
  liveDrawing = null,
  draftDrawing = null,
  mode,
  frozen,
  timeScale = 1,
  recordingStartedAt = null,
  replayHighlightRect,
  onSelectPin,
  onHoverPin,
  onUnfreeze,
  onStopRecording,
  onSetTimeScale,
}) => {
  const hasVisibleDrawings =
    Boolean(liveDrawing || draftDrawing) ||
    (pinsVisible &&
      pins.some(
        ({ resolved }) =>
          resolved.status !== 'detached' && Boolean(resolved.drawingGeometry)
      ));

  return (
    <div className="pinpr-overlay-layer">
      {/* Top status banners (Freeze, Slow Motion & Motion Recording) */}
      <div className="pinpr-banner-stack">
        <AnimatePresence mode="popLayout">
          {timeScale !== 1 && (
            <motion.div
              key="banner-slowmo"
              layout
              className="pinpr-banner pinpr-banner--slowmo"
              initial={{ opacity: 0, y: -14, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{
                opacity: 0,
                y: -10,
                scale: 0.96,
                transition: { duration: 0.16, ease: EASE_OUT },
              }}
              transition={BANNER_SPRING}
              style={{ borderRadius: 9999 }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
            >
              <Gauge size={14} className="pinpr-banner-icon" />
              <span>Slow-Mo</span>
              <div className="pinpr-slowmo-seg" role="group" aria-label="Page animation speed">
                {SLOW_RATES.map((rate) => {
                  const active = timeScale === rate;
                  return (
                    <button
                      key={rate}
                      type="button"
                      className={`pinpr-slowmo-btn ${active ? 'pinpr-slowmo-btn--active' : ''}`}
                      onClick={() => onSetTimeScale?.(rate)}
                    >
                      {active && (
                        <motion.span
                          layoutId="pinpr-slowmo-rate"
                          className="pinpr-slowmo-pill"
                          style={{ borderRadius: 9999 }}
                          transition={{ type: 'spring', duration: 0.28, bounce: 0.12 }}
                        />
                      )}
                      <span className="pinpr-slowmo-btn-label">{rate}×</span>
                    </button>
                  );
                })}
              </div>
              {onSetTimeScale && (
                <button
                  type="button"
                  className="pinpr-banner-btn pinpr-banner-btn--ghost"
                  onClick={() => onSetTimeScale(1)}
                >
                  1× Reset
                </button>
              )}
            </motion.div>
          )}

          {frozen && (
            <motion.div
              key="banner-freeze"
              layout
              className="pinpr-banner pinpr-banner--freeze"
              initial={{ opacity: 0, y: -14, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{
                opacity: 0,
                y: -10,
                scale: 0.96,
                transition: { duration: 0.16, ease: EASE_OUT },
              }}
              transition={BANNER_SPRING}
              style={{ borderRadius: 9999 }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
            >
              <Snowflake size={14} className="pinpr-banner-icon" />
              <span>
                UI Frozen — click menu/popover to pin ·{' '}
                <kbd className="pinpr-kbd">Esc</kbd> or{' '}
                <kbd className="pinpr-kbd">Alt+F</kbd>
              </span>
              {onUnfreeze && (
                <button
                  type="button"
                  className="pinpr-banner-btn pinpr-banner-btn--ghost"
                  onClick={onUnfreeze}
                >
                  Unfreeze
                </button>
              )}
            </motion.div>
          )}

          {mode === 'recording' && (
            <motion.div
              key="banner-recording"
              layout
              className="pinpr-banner pinpr-banner--recording"
              initial={{ opacity: 0, y: -14, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{
                opacity: 0,
                y: -10,
                scale: 0.96,
                transition: { duration: 0.16, ease: EASE_OUT },
              }}
              transition={BANNER_SPRING}
              style={{ borderRadius: 9999 }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
            >
              <span className="pinpr-banner-dot" />
              <span>Recording motion &amp; frames…</span>
              <RecordingTimer startTime={recordingStartedAt} />
              {onStopRecording && (
                <button
                  type="button"
                  className="pinpr-banner-btn"
                  onClick={onStopRecording}
                >
                  <Square size={10} fill="currentColor" />
                  Stop &amp; Attach
                </button>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Hover highlight box (1:1 immediate on pointer move — zero lag) */}
      {hoveredTarget && !dragSelectionRect && (
        <div
          className="pinpr-hover-box"
          style={{
            transform: `translate3d(${hoveredTarget.rect.left}px, ${hoveredTarget.rect.top}px, 0)`,
            width: Math.max(2, hoveredTarget.rect.width),
            height: Math.max(2, hoveredTarget.rect.height),
          }}
        >
          {hoveredTarget.label && (
            <div
              className={`pinpr-hover-label${
                hoveredTarget.rect.top < 28 ? ' pinpr-hover-label--inside' : ''
              }`}
            >
              {hoveredTarget.label}
            </div>
          )}
        </div>
      )}

      {/* Drag-to-Select Region Marquee */}
      {dragSelectionRect && (
        <div
          className="pinpr-drag-marquee"
          style={{
            transform: `translate3d(${dragSelectionRect.x}px, ${dragSelectionRect.y}px, 0)`,
            width: Math.max(2, dragSelectionRect.width),
            height: Math.max(2, dragSelectionRect.height),
          }}
        >
          <div
            className={`pinpr-drag-marquee-dims${
              dragSelectionRect.y + dragSelectionRect.height > window.innerHeight - 30
                ? ' pinpr-drag-marquee-dims--inside'
                : ''
            }`}
          >
            {Math.round(dragSelectionRect.width)} × {Math.round(dragSelectionRect.height)}
          </div>
        </div>
      )}

      {/* Animated Action Replay highlight box */}
      {replayHighlightRect && (
        <div
          className="pinpr-replay-box"
          style={{
            transform: `translate3d(${replayHighlightRect.x - 3}px, ${replayHighlightRect.y - 3}px, 0)`,
            width: Math.max(8, replayHighlightRect.width + 6),
            height: Math.max(8, replayHighlightRect.height + 6),
          }}
        />
      )}

      {/* Vector Drawing Annotations SVG Layer (resolved pins, active draft & live drag preview) */}
      {hasVisibleDrawings && (
        <svg
          className="calque-drawings-svg"
          width="100%"
          height="100%"
          aria-hidden="true"
        >
          {pinsVisible &&
            pins.map(({ pin, resolved, index }) => {
              if (resolved.status === 'detached' || !resolved.drawingGeometry) return null;
              if (!isDrawingInViewport(resolved.drawingGeometry)) return null;
              const isSelected = pin.id === activePinId || pin.id === hoveredPinId;
              const isDim = !pin.isPending && pin.status === 'resolved' && !isSelected;
              return renderSvgShape(resolved.drawingGeometry, {
                key: `drawing-${pin.id}`,
                selected: isSelected,
                dim: isDim,
                isPending: Boolean(pin.isPending),
                interactive: mode !== 'draw',
                title: pin.isPending
                  ? `Draft · ${pin.author} — ${pin.body.slice(0, 80)}`
                  : `#${index} · ${pin.author} — ${pin.body.slice(0, 80)}`,
                onClick: () => onSelectPin(pin.id),
                onMouseEnter: () => onHoverPin(pin.id),
                onMouseLeave: () => onHoverPin(null),
              });
            })}

          {draftDrawing &&
            renderSvgShape(draftDrawing, {
              key: 'drawing-draft',
              selected: true,
              interactive: false,
            })}

          {liveDrawing &&
            renderSvgShape(liveDrawing, {
              key: 'drawing-live',
              selected: false,
              interactive: false,
            })}
        </svg>
      )}

      {/* Region Highlight Boxes for Region Pins */}
      <AnimatePresence>
        {pinsVisible &&
          pins.map(({ pin, resolved }) => {
            if (resolved.status === 'detached' || !resolved.regionRect) return null;
            const r = resolved.regionRect;
            if (
              r.x + r.width < -40 ||
              r.y + r.height < -40 ||
              r.x > window.innerWidth + 40 ||
              r.y > window.innerHeight + 40
            ) {
              return null;
            }

            const isHighlighted = pin.id === activePinId || pin.id === hoveredPinId;
            const regionClasses = [
              'pinpr-region-box',
              pin.isPending ? 'pinpr-region-box--pending' : '',
              !pin.isPending && pin.status === 'fixed' ? 'pinpr-region-box--fixed' : '',
              !pin.isPending && pin.status === 'resolved' ? 'pinpr-region-box--resolved' : '',
              isHighlighted ? 'pinpr-region-box--active' : '',
            ]
              .filter(Boolean)
              .join(' ');

            return (
              <motion.div
                key={`region-${pin.id}`}
                className={regionClasses}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16, ease: EASE_OUT }}
                style={{
                  transform: `translate3d(${r.x}px, ${r.y}px, 0)`,
                  width: Math.max(6, r.width),
                  height: Math.max(6, r.height),
                }}
              />
            );
          })}
      </AnimatePresence>

      {/* Figma-Style Avatar Pin Markers */}
      <AnimatePresence>
        {pinsVisible &&
          pins.map(({ pin, resolved, index }) => {
            if (resolved.status === 'detached') return null;

            // Anchor marker to drawing badge, region top-right corner, or pin point
            const markerPoint = resolved.drawingGeometry
              ? resolved.drawingGeometry.badge
              : resolved.regionRect
                ? {
                    x: resolved.regionRect.x + resolved.regionRect.width,
                    y: resolved.regionRect.y,
                  }
                : resolved.pinPoint;

            if (!markerPoint) return null;

            const { x, y } = markerPoint;
            if (
              x < -40 ||
              y < -40 ||
              x > window.innerWidth + 40 ||
              y > window.innerHeight + 40
            ) {
              return null;
            }

            const isActive = pin.id === activePinId;
            const isPending = Boolean(pin.isPending);
            const isFixed = !isPending && pin.status === 'fixed';
            const isResolved = !isPending && pin.status === 'resolved';
            const hasMotion = Boolean(pin.motionClip);
            const hasReplay = Boolean(pin.replaySteps && pin.replaySteps.length > 0);
            const drawingColor = pin.anchor.drawing?.color;
            const replyCount = pin.replies.length;

            const classes = [
              'pinpr-pin-marker',
              isPending ? 'pinpr-pin-pending' : '',
              isFixed ? 'pinpr-pin-marker--fixed' : '',
              isResolved ? 'pinpr-pin-marker--resolved' : '',
              isActive ? 'pinpr-pin-marker--active' : '',
            ]
              .filter(Boolean)
              .join(' ');

            const statusText = isPending
              ? 'Draft · unsent'
              : isFixed
                ? 'Fixed · to verify'
                : isResolved
                  ? 'Resolved'
                  : 'Open';

            const markerStyle: React.CSSProperties = {
              transformOrigin: 'bottom left',
              ...(drawingColor && !isPending && !isFixed && !isResolved
                ? {
                    borderColor: drawingColor,
                    ...(isActive
                      ? {
                          boxShadow: `0 4px 14px rgba(0, 0, 0, 0.55), 0 0 0 2.5px ${drawingColor}66`,
                        }
                      : {}),
                  }
                : {}),
            };

            return (
              <div
                key={pin.id}
                className={`pinpr-pin-anchor ${isActive ? 'pinpr-pin-anchor--active' : ''}`}
                style={{ transform: `translate3d(${x}px, ${y}px, 0) translate(0, -100%)` }}
              >
                <motion.button
                  type="button"
                  className={classes}
                  style={markerStyle}
                  initial={{ opacity: 0, scale: 0.86 }}
                  animate={{
                    opacity: isResolved && !isActive ? 0.88 : 1,
                    scale: isActive ? 1.12 : 1,
                  }}
                  exit={{
                    opacity: 0,
                    scale: 0.88,
                    transition: { duration: 0.14, ease: EASE_OUT },
                  }}
                  whileHover={{ scale: 1.14, opacity: 1 }}
                  whileTap={{ scale: 0.94 }}
                  transition={PIN_SPRING}
                  title={
                    isPending
                      ? `Draft · ${pin.author} (${statusText} · ${pin.category}) — ${pin.body.slice(0, 80)}`
                      : `#${index} · ${pin.author} (${statusText} · ${pin.category}) — ${pin.body.slice(0, 80)}`
                  }
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectPin(pin.id);
                  }}
                  onMouseEnter={() => onHoverPin(pin.id)}
                  onMouseLeave={() => onHoverPin(null)}
                >
                  {isActive && (
                    <span
                      className="pinpr-pin-pulse"
                      style={
                        drawingColor && !isPending && !isFixed && !isResolved
                          ? { borderColor: drawingColor }
                          : undefined
                      }
                    />
                  )}

                  <span
                    className="pinpr-pin-avatar-wrap"
                    style={
                      pin.authorAvatar
                        ? undefined
                        : { backgroundColor: getAvatarBg(pin.author) }
                    }
                  >
                    {pin.authorAvatar ? (
                      <img
                        src={pin.authorAvatar}
                        alt={pin.author}
                        className="pinpr-pin-avatar-img"
                      />
                    ) : (
                      getInitials(pin.author)
                    )}
                  </span>

                  {/* Linked drawing color dot */}
                  {drawingColor && (
                    <span
                      className="calque-pin-draw-dot"
                      style={{ backgroundColor: drawingColor }}
                      aria-hidden="true"
                    />
                  )}

                  {/* Pending draft indicator */}
                  {isPending && (
                    <span
                      className="calque-pin-pending-badge"
                      title="Draft — staged in pending review"
                    >
                      <Clock size={8} strokeWidth={2.8} />
                    </span>
                  )}

                  {/* Reply count pill */}
                  {!isPending && replyCount > 0 && (
                    <span
                      className="pinpr-pin-reply-pill"
                      title={`${replyCount} ${replyCount === 1 ? 'reply' : 'replies'}`}
                    >
                      +{replyCount}
                    </span>
                  )}

                  {/* Status check badge for fixed / resolved */}
                  {(isFixed || isResolved) && (
                    <span
                      className={`pinpr-pin-status-badge ${
                        isFixed
                          ? 'pinpr-pin-status-badge--fixed'
                          : 'pinpr-pin-status-badge--resolved'
                      }`}
                      title={isFixed ? 'Fixed — awaiting verification' : 'Resolved'}
                    >
                      <Check size={9} strokeWidth={3.2} />
                    </span>
                  )}

                  {/* Motion / Replay micro-badge */}
                  {hasMotion ? (
                    <span className="pinpr-pin-subbadge" title="Includes Motion Clip">
                      <Activity size={8} />
                    </span>
                  ) : hasReplay ? (
                    <span
                      className="pinpr-pin-subbadge pinpr-pin-subbadge--replay"
                      title="Includes Action Replay"
                    >
                      <Play size={7} fill="currentColor" />
                    </span>
                  ) : null}
                </motion.button>
              </div>
            );
          })}
      </AnimatePresence>
    </div>
  );
});

PinOverlay.displayName = 'PinOverlay';
