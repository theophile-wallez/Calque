import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  Check,
  Gauge,
  Play,
  Snowflake,
  Square,
} from 'lucide-react';
import type { PinThread } from '../../shared/types';
import type { ResolvedAnchor } from '../anchor';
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

export const PinOverlay: React.FC<PinOverlayProps> = React.memo(({
  pins,
  pinsVisible,
  activePinId,
  hoveredPinId = null,
  hoveredTarget,
  dragSelectionRect = null,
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
              pin.status === 'fixed' ? 'pinpr-region-box--fixed' : '',
              pin.status === 'resolved' ? 'pinpr-region-box--resolved' : '',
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

            // If a region highlight exists, anchor the marker to its top-right corner
            const markerPoint = resolved.regionRect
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
            const isFixed = pin.status === 'fixed';
            const isResolved = pin.status === 'resolved';
            const hasMotion = Boolean(pin.motionClip);
            const hasReplay = Boolean(pin.replaySteps && pin.replaySteps.length > 0);
            const replyCount = pin.replies.length;

            const classes = [
              'pinpr-pin-marker',
              isFixed ? 'pinpr-pin-marker--fixed' : '',
              isResolved ? 'pinpr-pin-marker--resolved' : '',
              isActive ? 'pinpr-pin-marker--active' : '',
            ]
              .filter(Boolean)
              .join(' ');

            const statusText = isFixed
              ? 'Fixed · to verify'
              : isResolved
                ? 'Resolved'
                : 'Open';

            return (
              <div
                key={pin.id}
                className={`pinpr-pin-anchor ${isActive ? 'pinpr-pin-anchor--active' : ''}`}
                style={{ transform: `translate3d(${x}px, ${y}px, 0) translate(0, -100%)` }}
              >
                <motion.button
                  type="button"
                  className={classes}
                  style={{ transformOrigin: 'bottom left' }}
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
                  title={`#${index} · ${pin.author} (${statusText} · ${pin.category}) — ${pin.body.slice(0, 80)}`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectPin(pin.id);
                  }}
                  onMouseEnter={() => onHoverPin(pin.id)}
                  onMouseLeave={() => onHoverPin(null)}
                >
                  {isActive && <span className="pinpr-pin-pulse" />}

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

                  {/* Reply count pill */}
                  {replyCount > 0 && (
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
