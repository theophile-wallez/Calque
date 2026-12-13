import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'motion/react';
import {
  Activity,
  MousePointerClick,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Zap,
} from 'lucide-react';
import type {
  ActionStep,
  MotionBoxSample,
  MotionClip,
  MotionPointerSample,
} from '../../shared/types';
import { executeActionStepNow } from '../recorder';

export interface MotionPlayerProps {
  clip: MotionClip;
  compact?: boolean;
}

const SPEEDS = [0.25, 0.5, 1] as const;
type PlaybackSpeed = (typeof SPEEDS)[number];

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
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

function requestRawRaf(cb: FrameRequestCallback): number {
  if (typeof window !== 'undefined') {
    const raw = (window as unknown as Record<string, unknown>).__PINPR_RAW_RAF__;
    if (typeof raw === 'function') {
      return (raw as (fn: FrameRequestCallback) => number)(cb);
    }
  }
  return window.requestAnimationFrame(cb);
}

function cancelRawRaf(id: number): void {
  if (typeof window !== 'undefined') {
    const raw = (window as unknown as Record<string, unknown>).__PINPR_RAW_CANCEL_RAF__;
    if (typeof raw === 'function') {
      (raw as (rafId: number) => void)(id);
      return;
    }
  }
  window.cancelAnimationFrame(id);
}

interface FrameBarItem {
  start: number;
  end: number;
  delta: number;
}

interface FrameBarsLayerProps {
  items: FrameBarItem[];
  totalMs: number;
  mutationBursts: Array<{ t: number; count: number }>;
  actions: ActionStep[];
  chartW: number;
  chartH: number;
  maxMs: number;
  ref60Y: number;
}

const FrameBarsLayer: React.FC<FrameBarsLayerProps> = React.memo(
  ({ items, totalMs, mutationBursts, actions, chartW, chartH, maxMs, ref60Y }) => (
    <>
      {/* Mutation burst markers along top */}
      {mutationBursts.map((b, idx) => {
        const x = clamp((b.t / totalMs) * chartW, 1, chartW - 1);
        return (
          <line
            key={`mut-${idx}`}
            x1={x}
            y1={0}
            x2={x}
            y2={6}
            stroke="#F59E0B"
            strokeWidth="1.5"
            opacity="0.85"
          />
        );
      })}

      {/* Recorded DOM action markers along top */}
      {actions.map((a, idx) => {
        const x = clamp((a.t / totalMs) * chartW, 3, chartW - 3);
        return (
          <polygon
            key={`act-${a.t}-${idx}`}
            points={`${x},1 ${x + 3},4.5 ${x},8 ${x - 3},4.5`}
            fill="#FA520F"
            stroke="#ffffff"
            strokeWidth="0.6"
          />
        );
      })}

      {/* Static frame bars */}
      {items.map((item, idx) => {
        const x = (item.start / totalMs) * chartW;
        const w = Math.max(1.2, ((item.end - item.start) / totalMs) * chartW - 0.6);
        const barH = clamp((item.delta / maxMs) * (chartH - 8), 2, chartH - 6);
        const color =
          item.delta > 25 ? '#EF4444' : item.delta > 18 ? '#F59E0B' : '#10B981';
        return (
          <rect
            key={idx}
            x={x}
            y={chartH - barH}
            width={w}
            height={barH}
            rx="0.8"
            fill={color}
            opacity={0.72}
          />
        );
      })}

      {/* 16.6ms (60fps) dashed reference line */}
      <line
        x1={0}
        y1={ref60Y}
        x2={chartW}
        y2={ref60Y}
        stroke="rgba(255,255,255,0.35)"
        strokeWidth="1"
        strokeDasharray="3 3"
      />
    </>
  )
);
FrameBarsLayer.displayName = 'FrameBarsLayer';

function interpolatePointer(
  samples: MotionPointerSample[],
  t: number
): MotionPointerSample | null {
  if (samples.length === 0) return null;
  const first = samples[0];
  if (!first) return null;
  if (t <= first.t) return first;
  const last = samples[samples.length - 1];
  if (!last) return first;
  if (t >= last.t) return last;

  for (let i = 1; i < samples.length; i++) {
    const prev = samples[i - 1];
    const curr = samples[i];
    if (!prev || !curr) continue;
    if (t <= curr.t) {
      const span = curr.t - prev.t;
      const ratio = span > 0 ? clamp((t - prev.t) / span, 0, 1) : 0;
      return {
        t,
        x: prev.x + (curr.x - prev.x) * ratio,
        y: prev.y + (curr.y - prev.y) * ratio,
      };
    }
  }
  return last;
}

function interpolateBox(
  boxes: MotionBoxSample[] | undefined,
  t: number
): MotionBoxSample | null {
  if (!boxes || boxes.length === 0) return null;
  const first = boxes[0];
  if (!first) return null;
  if (t <= first.t) return first;
  const last = boxes[boxes.length - 1];
  if (!last) return first;
  if (t >= last.t) return last;

  for (let i = 1; i < boxes.length; i++) {
    const prev = boxes[i - 1];
    const curr = boxes[i];
    if (!prev || !curr) continue;
    if (t <= curr.t) {
      const span = curr.t - prev.t;
      const ratio = span > 0 ? clamp((t - prev.t) / span, 0, 1) : 0;
      return {
        t,
        x: prev.x + (curr.x - prev.x) * ratio,
        y: prev.y + (curr.y - prev.y) * ratio,
        w: prev.w + (curr.w - prev.w) * ratio,
        h: prev.h + (curr.h - prev.h) * ratio,
        opacity: prev.opacity + (curr.opacity - prev.opacity) * ratio,
      };
    }
  }
  return last;
}

export const MotionPlayer: React.FC<MotionPlayerProps> = ({ clip, compact = false }) => {
  const durationMs = Math.max(clip.durationMs, 1);
  const [playing, setPlaying] = useState(false);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [liveActionsEnabled, setLiveActionsEnabled] = useState(true);
  const [speedIdx, setSpeedIdx] = useState<number>(2); // 1x default
  const [currentTime, setCurrentTime] = useState(0);
  const [activeActionFeedback, setActiveActionFeedback] = useState<{
    label: string;
    t: number;
    ok: boolean;
    rect?: { x: number; y: number; width: number; height: number };
  } | null>(null);
  const currentTimeRef = useRef(0);
  const firedActionIndicesRef = useRef<Set<number>>(new Set());
  const rootRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<HTMLDivElement | null>(null);
  const scrubbingRef = useRef(false);
  const [portalTarget, setPortalTarget] = useState<Element | null>(null);
  const [liveViewport, setLiveViewport] = useState<{ w: number; h: number }>(() => ({
    w: typeof window !== 'undefined' ? Math.max(1, window.innerWidth) : Math.max(1, clip.viewport.width),
    h: typeof window !== 'undefined' ? Math.max(1, window.innerHeight) : Math.max(1, clip.viewport.height),
  }));
  const liveViewportRef = useRef(liveViewport);
  liveViewportRef.current = liveViewport;
  const clipActions = useMemo(() => clip.actions ?? [], [clip.actions]);
  const hasRecordedActions = clipActions.length > 0;
  const willReplayLiveActions = hasRecordedActions && liveActionsEnabled;
  const uniqueId = useId();
  const safeId = uniqueId.replace(/:/g, '');
  const speedLayoutId = `pinpr-motion-speed-${safeId}`;
  const gridPatternId = `pinpr-stage-grid-${safeId}`;

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const target = el.closest('.pinpr-root') ?? document.body;
    setPortalTarget(target);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => {
      setLiveViewport({
        w: Math.max(1, window.innerWidth),
        h: Math.max(1, window.innerHeight),
      });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const speed: PlaybackSpeed = SPEEDS[speedIdx] ?? 1;

  // Compute cumulative end-time of each frame for frame-accurate stepping & bar layout
  const frameTimeline = useMemo(() => {
    const deltas = clip.frameDeltas;
    const items: Array<{ start: number; end: number; delta: number }> = [];
    let acc = 0;
    for (const d of deltas) {
      const safe = Math.max(1, d);
      items.push({ start: acc, end: acc + safe, delta: safe });
      acc += safe;
    }
    return {
      items,
      totalMs: Math.max(acc, durationMs),
      maxDelta: Math.max(36, ...deltas, 16.6),
    };
  }, [clip.frameDeltas, durationMs]);

  const activeFrameIndex = useMemo(() => {
    const items = frameTimeline.items;
    if (items.length === 0) return 0;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item && currentTime <= item.end) return i;
    }
    return items.length - 1;
  }, [frameTimeline.items, currentTime]);

  const activeFrameDelta = frameTimeline.items[activeFrameIndex]?.delta ?? 0;

  const syncFiredActionsToTime = useCallback(
    (t: number) => {
      const nextSet = new Set<number>();
      for (let i = 0; i < clipActions.length; i++) {
        const action = clipActions[i];
        if (action && action.t <= t) {
          nextSet.add(i);
        }
      }
      firedActionIndicesRef.current = nextSet;
    },
    [clipActions]
  );

  // Reset when clip changes
  useEffect(() => {
    setPlaying(false);
    currentTimeRef.current = 0;
    setCurrentTime(0);
    firedActionIndicesRef.current = new Set();
    setActiveActionFeedback(null);
  }, [clip]);

  const handleTogglePlay = useCallback(() => {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (currentTimeRef.current >= frameTimeline.totalMs - 2) {
      currentTimeRef.current = 0;
      setCurrentTime(0);
      firedActionIndicesRef.current = new Set();
      setActiveActionFeedback(null);
    } else if (currentTimeRef.current <= 0) {
      firedActionIndicesRef.current = new Set();
      setActiveActionFeedback(null);
    }
    setPlaying(true);
  }, [playing, frameTimeline.totalMs]);

  // Playback loop (uses unscaled raw rAF & perf.now so Slow-Mo never slows MotionPlayer).
  // Dispatches recorded DOM actions outside React state updaters so StrictMode never double-fires clicks.
  useEffect(() => {
    if (!playing) return;
    let rafId = 0;
    let lastTs = getRawPerfNow();

    const findClickCoordsForAction = (actionT: number): { x: number; y: number } | undefined => {
      let best: MotionPointerSample | null = null;
      let bestDist = 90;
      for (const sample of clip.pointer) {
        if (!sample.click) continue;
        const dist = Math.abs(sample.t - actionT);
        if (dist <= bestDist) {
          bestDist = dist;
          best = sample;
        }
      }
      if (!best) return undefined;
      const vp = liveViewportRef.current;
      return { x: best.x * vp.w, y: best.y * vp.h };
    };

    const tick = () => {
      const now = getRawPerfNow();
      const dt = Math.max(0, now - lastTs) * speed;
      lastTs = now;

      const nextRaw = currentTimeRef.current + dt;
      const reachedEnd = nextRaw >= frameTimeline.totalMs;
      const dispatchUpTo = reachedEnd ? frameTimeline.totalMs : nextRaw;

      if (willReplayLiveActions) {
        for (let i = 0; i < clipActions.length; i++) {
          if (firedActionIndicesRef.current.has(i)) continue;
          const action = clipActions[i];
          if (!action || action.t > dispatchUpTo) continue;

          firedActionIndicesRef.current.add(i);
          const fallbackCoords =
            action.type === 'click' ? findClickCoordsForAction(action.t) : undefined;
          const result = executeActionStepNow(action, fallbackCoords);
          setActiveActionFeedback({
            label: action.label,
            t: action.t,
            ok: result.ok,
            rect: result.rect,
          });
        }
      }

      if (reachedEnd) {
        if (willReplayLiveActions) {
          currentTimeRef.current = frameTimeline.totalMs;
          setCurrentTime(frameTimeline.totalMs);
          setPlaying(false);
          return;
        }
        currentTimeRef.current = 0;
        setCurrentTime(0);
        firedActionIndicesRef.current = new Set();
        setActiveActionFeedback(null);
      } else {
        currentTimeRef.current = nextRaw;
        setCurrentTime(nextRaw);
      }

      rafId = requestRawRaf(tick);
    };

    rafId = requestRawRaf(tick);
    return () => cancelRawRaf(rafId);
  }, [playing, speed, frameTimeline.totalMs, willReplayLiveActions, clipActions, clip.pointer]);

  const seekFromClientX = useCallback(
    (clientX: number) => {
      const el = chartRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
      const nextTime = ratio * frameTimeline.totalMs;
      currentTimeRef.current = nextTime;
      syncFiredActionsToTime(nextTime);
      setActiveActionFeedback(null);
      setCurrentTime(nextTime);
    },
    [frameTimeline.totalMs, syncFiredActionsToTime]
  );

  const stepFrame = (dir: -1 | 1) => {
    setPlaying(false);
    const items = frameTimeline.items;
    if (items.length === 0) return;
    const nextIdx = clamp(activeFrameIndex + dir, 0, items.length - 1);
    const target = items[nextIdx];
    if (target) {
      const nextTime = (target.start + target.end) / 2;
      currentTimeRef.current = nextTime;
      syncFiredActionsToTime(nextTime);
      setActiveActionFeedback(null);
      setCurrentTime(nextTime);
    }
  };

  // Stage geometry
  const vpW = Math.max(1, clip.viewport.width);
  const vpH = Math.max(1, clip.viewport.height);
  const stageAspect = clamp(vpW / vpH, 1.1, 2.2);
  const stageW = 320;
  const stageH = Math.round(stageW / stageAspect);

  const currentPointer = useMemo(
    () => interpolatePointer(clip.pointer, currentTime),
    [clip.pointer, currentTime]
  );
  const currentBox = useMemo(
    () => interpolateBox(clip.trackedBoxes, currentTime),
    [clip.trackedBoxes, currentTime]
  );

  const activeClicks = useMemo(
    () =>
      clip.pointer.filter(
        (p) => p.click && currentTime >= p.t && currentTime - p.t <= 360
      ),
    [clip.pointer, currentTime]
  );

  const activeBurst = useMemo(() => {
    let best: { t: number; count: number; age: number } | null = null;
    for (const b of clip.mutationBursts) {
      const age = currentTime - b.t;
      if (age >= 0 && age <= 240) {
        if (!best || age < best.age) {
          best = { ...b, age };
        }
      }
    }
    return best;
  }, [clip.mutationBursts, currentTime]);

  const fullTrailPath = useMemo(() => {
    if (clip.pointer.length < 2) return '';
    return clip.pointer
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${(p.x * stageW).toFixed(1)} ${(p.y * stageH).toFixed(1)}`)
      .join(' ');
  }, [clip.pointer, stageW, stageH]);

  const activeTrailPath = useMemo(() => {
    const pts = clip.pointer.filter((p) => p.t <= currentTime);
    if (currentPointer) pts.push(currentPointer);
    if (pts.length < 2) return '';
    return pts
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${(p.x * stageW).toFixed(1)} ${(p.y * stageH).toFixed(1)}`)
      .join(' ');
  }, [clip.pointer, currentTime, currentPointer, stageW, stageH]);

  const fullViewportTrailPath = useMemo(() => {
    if (clip.pointer.length < 2) return '';
    return clip.pointer
      .map(
        (p, idx) =>
          `${idx === 0 ? 'M' : 'L'} ${(p.x * liveViewport.w).toFixed(1)} ${(p.y * liveViewport.h).toFixed(1)}`
      )
      .join(' ');
  }, [clip.pointer, liveViewport.w, liveViewport.h]);

  const activeViewportTrailPath = useMemo(() => {
    const pts = clip.pointer.filter((p) => p.t <= currentTime);
    if (currentPointer) pts.push(currentPointer);
    if (pts.length < 2) return '';
    return pts
      .map(
        (p, idx) =>
          `${idx === 0 ? 'M' : 'L'} ${(p.x * liveViewport.w).toFixed(1)} ${(p.y * liveViewport.h).toFixed(1)}`
      )
      .join(' ');
  }, [clip.pointer, currentTime, currentPointer, liveViewport.w, liveViewport.h]);

  const hasVisualTelemetry =
    clip.pointer.length > 0 || (clip.trackedBoxes?.length ?? 0) > 0 || hasRecordedActions;
  const showViewportReplay =
    hasVisualTelemetry &&
    Boolean(portalTarget) &&
    (playing || isScrubbing || (currentTime > 0 && currentTime < frameTimeline.totalMs));
  const visibleActionFeedback =
    activeActionFeedback &&
    currentTime >= activeActionFeedback.t &&
    currentTime - activeActionFeedback.t <= 650
      ? activeActionFeedback
      : null;

  // Chart calculations
  const chartW = 340;
  const chartH = 62;
  const maxMs = Math.min(Math.max(frameTimeline.maxDelta * 1.12, 34), 120);
  const ref60Y = chartH - clamp((16.67 / maxMs) * (chartH - 6), 2, chartH - 4);
  const playheadX = clamp((currentTime / frameTimeline.totalMs) * chartW, 0, chartW);

  const droppedClass =
    clip.droppedFrames === 0
      ? 'pinpr-metric-val--ok'
      : clip.droppedFrames <= 3
        ? 'pinpr-metric-val--warn'
        : 'pinpr-metric-val--bad';

  const avgFpsClass =
    clip.avgFps >= 55
      ? 'pinpr-metric-val--ok'
      : clip.avgFps >= 40
        ? 'pinpr-metric-val--warn'
        : 'pinpr-metric-val--bad';

  const deltaColor =
    activeFrameDelta > 25 ? '#EF4444' : activeFrameDelta > 18 ? '#F59E0B' : '#10B981';

  return (
    <div ref={rootRef} className="pinpr-motion">
      {/* Live full-viewport ghost replay overlay projected onto the actual page */}
      {showViewportReplay &&
        portalTarget &&
        createPortal(
          <div className="pinpr-motion-viewport-overlay" aria-hidden="true">
            <svg
              viewBox={`0 0 ${liveViewport.w} ${liveViewport.h}`}
              style={{ width: '100%', height: '100%', display: 'block' }}
            >
              {fullViewportTrailPath && (
                <path
                  d={fullViewportTrailPath}
                  fill="none"
                  stroke="rgba(250, 82, 15, 0.24)"
                  strokeWidth="2"
                  strokeDasharray="5 5"
                  strokeLinecap="round"
                />
              )}

              {currentBox && (
                <rect
                  x={(currentBox.x / vpW) * liveViewport.w}
                  y={(currentBox.y / vpH) * liveViewport.h}
                  width={Math.max(8, (currentBox.w / vpW) * liveViewport.w)}
                  height={Math.max(8, (currentBox.h / vpH) * liveViewport.h)}
                  rx="6"
                  fill="rgba(56, 189, 248, 0.12)"
                  stroke="#38BDF8"
                  strokeWidth="2"
                  opacity={clamp(currentBox.opacity, 0.18, 0.95)}
                />
              )}

              {activeViewportTrailPath && (
                <path
                  d={activeViewportTrailPath}
                  fill="none"
                  stroke="#FA520F"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity="0.88"
                />
              )}

              {activeClicks.map((c, idx) => {
                const progress = clamp((currentTime - c.t) / 360, 0, 1);
                return (
                  <circle
                    key={`vp-${c.t}-${idx}`}
                    cx={c.x * liveViewport.w}
                    cy={c.y * liveViewport.h}
                    r={8 + progress * 26}
                    fill="rgba(250, 82, 15, 0.12)"
                    stroke="#FA520F"
                    strokeWidth="2.4"
                    opacity={1 - progress}
                  />
                );
              })}

              {currentPointer && (
                <g>
                  <circle
                    cx={currentPointer.x * liveViewport.w}
                    cy={currentPointer.y * liveViewport.h}
                    r="13"
                    fill="rgba(250, 82, 15, 0.2)"
                  />
                  <circle
                    cx={currentPointer.x * liveViewport.w}
                    cy={currentPointer.y * liveViewport.h}
                    r="6.5"
                    fill="#FA520F"
                    stroke="#ffffff"
                    strokeWidth="2"
                  />
                </g>
              )}

              {visibleActionFeedback?.rect && (
                <rect
                  x={visibleActionFeedback.rect.x - 3}
                  y={visibleActionFeedback.rect.y - 3}
                  width={Math.max(12, visibleActionFeedback.rect.width + 6)}
                  height={Math.max(12, visibleActionFeedback.rect.height + 6)}
                  rx="7"
                  fill="rgba(250, 82, 15, 0.14)"
                  stroke="#FA520F"
                  strokeWidth="2.4"
                  opacity={clamp(1 - (currentTime - visibleActionFeedback.t) / 650, 0.15, 1)}
                />
              )}

              {activeBurst && (
                <rect
                  x="2"
                  y="2"
                  width={Math.max(0, liveViewport.w - 4)}
                  height={Math.max(0, liveViewport.h - 4)}
                  rx="8"
                  fill="none"
                  stroke="#F59E0B"
                  strokeWidth="3"
                  opacity={clamp(1 - activeBurst.age / 240, 0.12, 0.65)}
                />
              )}
            </svg>
            {visibleActionFeedback && (
              <div
                className={`pinpr-motion-viewport-action-pill ${
                  visibleActionFeedback.ok ? '' : 'pinpr-motion-viewport-action-pill--miss'
                }`}
              >
                <MousePointerClick size={12} />
                <span>{visibleActionFeedback.label}</span>
              </div>
            )}
          </div>,
          portalTarget
        )}

      {/* Metrics strip */}
      <div className="pinpr-motion-metrics">
        <div className="pinpr-metric-tile">
          <span className="pinpr-metric-label">Avg / Min</span>
          <span
            className={`pinpr-metric-val ${avgFpsClass}`}
            style={{ fontVariantNumeric: 'tabular-nums' }}
          >
            {Math.round(clip.avgFps)}/{Math.round(clip.minFps)} fps
          </span>
        </div>
        <div className="pinpr-metric-tile">
          <span className="pinpr-metric-label">Jank &gt;25ms</span>
          <span
            className={`pinpr-metric-val ${droppedClass}`}
            style={{ fontVariantNumeric: 'tabular-nums' }}
          >
            {clip.droppedFrames} {clip.droppedFrames === 1 ? 'fr' : 'frs'}
          </span>
        </div>
        <div className="pinpr-metric-tile">
          <span className="pinpr-metric-label">Worst Frame</span>
          <span
            className={`pinpr-metric-val ${
              clip.maxFrameMs > 25
                ? 'pinpr-metric-val--bad'
                : clip.maxFrameMs > 18
                  ? 'pinpr-metric-val--warn'
                  : 'pinpr-metric-val--ok'
            }`}
            style={{ fontVariantNumeric: 'tabular-nums' }}
          >
            {clip.maxFrameMs.toFixed(1)}ms
          </span>
        </div>
        <div className="pinpr-metric-tile">
          <span className="pinpr-metric-label">Duration</span>
          <span className="pinpr-metric-val" style={{ fontVariantNumeric: 'tabular-nums' }}>
            {(clip.durationMs / 1000).toFixed(2)}s
          </span>
        </div>
      </div>

      {/* Mini-Viewport Playback Stage (shown in both full and compact composer modes) */}
      <div
        className={`pinpr-motion-stage ${compact ? 'pinpr-motion-stage--compact' : ''}`}
        style={{ aspectRatio: `${stageW} / ${stageH}` }}
      >
        <svg
          viewBox={`0 0 ${stageW} ${stageH}`}
          preserveAspectRatio="xMidYMid meet"
          style={{ width: '100%', height: '100%', display: 'block' }}
        >
          {/* Subtle viewport grid */}
          <defs>
            <pattern id={gridPatternId} width="20" height="20" patternUnits="userSpaceOnUse">
              <path
                d="M 20 0 L 0 0 0 20"
                fill="none"
                stroke="rgba(255,255,255,0.035)"
                strokeWidth="1"
              />
            </pattern>
          </defs>
          <rect width={stageW} height={stageH} fill={`url(#${gridPatternId})`} />

          {/* Full faint pointer path */}
          {fullTrailPath && (
            <path
              d={fullTrailPath}
              fill="none"
              stroke="rgba(255,255,255,0.14)"
              strokeWidth="1.25"
              strokeDasharray="3 3"
            />
          )}

          {/* Tracked element bounding box */}
          {currentBox && (
            <g opacity={clamp(currentBox.opacity, 0.12, 1)}>
              <rect
                x={(currentBox.x / vpW) * stageW}
                y={(currentBox.y / vpH) * stageH}
                width={Math.max(4, (currentBox.w / vpW) * stageW)}
                height={Math.max(4, (currentBox.h / vpH) * stageH)}
                rx="3"
                fill="rgba(56, 189, 248, 0.16)"
                stroke="#38BDF8"
                strokeWidth="1.4"
              />
            </g>
          )}

          {/* Active played pointer trail */}
          {activeTrailPath && (
            <path
              d={activeTrailPath}
              fill="none"
              stroke="#FA520F"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {/* Click ripples */}
          {activeClicks.map((c, idx) => {
            const progress = clamp((currentTime - c.t) / 360, 0, 1);
            return (
              <circle
                key={`${c.t}-${idx}`}
                cx={c.x * stageW}
                cy={c.y * stageH}
                r={4 + progress * 14}
                fill="none"
                stroke="#FA520F"
                strokeWidth="1.8"
                opacity={1 - progress}
              />
            );
          })}

          {/* Live pointer dot */}
          {currentPointer && (
            <g>
              <circle
                cx={currentPointer.x * stageW}
                cy={currentPointer.y * stageH}
                r="4.5"
                fill="#FA520F"
                stroke="#ffffff"
                strokeWidth="1.5"
              />
            </g>
          )}

          {/* Mutation burst edge pulse */}
          {activeBurst && (
            <rect
              x="1"
              y="1"
              width={stageW - 2}
              height={stageH - 2}
              rx="6"
              fill="none"
              stroke="#F59E0B"
              strokeWidth="2"
              opacity={clamp(1 - activeBurst.age / 240, 0.15, 0.9)}
            />
          )}
        </svg>

        {!hasVisualTelemetry && (
          <span className="pinpr-motion-stage-empty">
            No pointer movement captured in this clip
          </span>
        )}

        <span className="pinpr-motion-stage-label">
          {clip.trackedLabel ? `Track: ${clip.trackedLabel}` : `${vpW}×${vpH}`}
        </span>

        {activeBurst && (
          <span className="pinpr-motion-burst-pill">
            <Zap size={9} style={{ display: 'inline', verticalAlign: '-1px', marginRight: 2 }} />
            {activeBurst.count} DOM mut
          </span>
        )}

        {hasRecordedActions && (
          <button
            type="button"
            className={`pinpr-motion-live-toggle ${
              liveActionsEnabled ? 'pinpr-motion-live-toggle--on' : ''
            }`}
            onClick={(e) => {
              e.stopPropagation();
              setLiveActionsEnabled((v) => !v);
            }}
            title={
              liveActionsEnabled
                ? 'Replaying real DOM actions on the page — click for cursor-only preview'
                : 'Cursor-only preview — click to replay real DOM actions on the page'
            }
          >
            <MousePointerClick size={10} />
            <span>
              {liveActionsEnabled ? `Live (${clipActions.length})` : 'Cursor only'}
            </span>
          </button>
        )}
      </div>

      {/* Interactive Frame-Time Bar Chart */}
      <div
        ref={chartRef}
        className="pinpr-motion-chart-wrap"
        style={{ touchAction: 'none' }}
        title="Click or drag to scrub frame-by-frame"
        onPointerDown={(e) => {
          e.stopPropagation();
          scrubbingRef.current = true;
          setIsScrubbing(true);
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Ignore if pointer capture is unavailable
          }
          setPlaying(false);
          seekFromClientX(e.clientX);
        }}
        onPointerMove={(e) => {
          if (!scrubbingRef.current) return;
          seekFromClientX(e.clientX);
        }}
        onPointerUp={(e) => {
          if (!scrubbingRef.current) return;
          scrubbingRef.current = false;
          setIsScrubbing(false);
          try {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
          } catch {
            // Ignore
          }
        }}
        onPointerCancel={(e) => {
          if (!scrubbingRef.current) return;
          scrubbingRef.current = false;
          setIsScrubbing(false);
          try {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
          } catch {
            // Ignore
          }
        }}
      >
        <svg
          className="pinpr-motion-chart-svg"
          viewBox={`0 0 ${chartW} ${chartH}`}
          preserveAspectRatio="none"
        >
          <FrameBarsLayer
            items={frameTimeline.items}
            totalMs={frameTimeline.totalMs}
            mutationBursts={clip.mutationBursts}
            actions={clipActions}
            chartW={chartW}
            chartH={chartH}
            maxMs={maxMs}
            ref60Y={ref60Y}
          />

          {/* Highlighted active frame bar */}
          {(() => {
            const activeItem = frameTimeline.items[activeFrameIndex];
            if (!activeItem) return null;
            const x = (activeItem.start / frameTimeline.totalMs) * chartW;
            const w = Math.max(
              1.2,
              ((activeItem.end - activeItem.start) / frameTimeline.totalMs) * chartW - 0.6
            );
            const barH = clamp((activeItem.delta / maxMs) * (chartH - 8), 2, chartH - 6);
            const color =
              activeItem.delta > 25 ? '#EF4444' : activeItem.delta > 18 ? '#F59E0B' : '#10B981';
            return (
              <rect
                x={x}
                y={chartH - barH}
                width={w}
                height={barH}
                rx="0.8"
                fill={color}
                opacity={1}
              />
            );
          })()}

          {/* Draggable playhead */}
          <line
            x1={playheadX}
            y1={0}
            x2={playheadX}
            y2={chartH}
            stroke="#ffffff"
            strokeWidth="1.6"
          />
          <polygon
            points={`${playheadX - 4},0 ${playheadX + 4},0 ${playheadX},6`}
            fill="#ffffff"
          />
        </svg>

        <span
          className="pinpr-motion-chart-ref-label"
          style={{ top: Math.max(2, ref60Y - 12) }}
        >
          16.6ms (60fps)
        </span>
      </div>

      {/* Transport controls */}
      <div className="pinpr-motion-controls" style={{ flexWrap: 'wrap' }}>
        <div className="pinpr-motion-transport">
          <motion.button
            type="button"
            className="pinpr-btn pinpr-btn--secondary pinpr-btn--sm pinpr-motion-btn"
            style={{ minWidth: 66 }}
            whileTap={{ scale: 0.96 }}
            onClick={handleTogglePlay}
            title={playing ? 'Pause' : 'Play'}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              {playing ? <Pause size={12} /> : <Play size={12} />}
              <span>{playing ? 'Pause' : 'Play'}</span>
            </span>
          </motion.button>
          <motion.button
            type="button"
            className="pinpr-icon-btn pinpr-motion-btn"
            style={{ width: 24, height: 24 }}
            whileTap={{ scale: 0.92 }}
            onClick={() => stepFrame(-1)}
            title="Previous frame"
          >
            <SkipBack size={13} />
          </motion.button>
          <motion.button
            type="button"
            className="pinpr-icon-btn pinpr-motion-btn"
            style={{ width: 24, height: 24 }}
            whileTap={{ scale: 0.92 }}
            onClick={() => stepFrame(1)}
            title="Next frame"
          >
            <SkipForward size={13} />
          </motion.button>

          {/* Segmented playback speed selector with shared layoutId pill */}
          <div
            role="group"
            aria-label="Playback speed"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 2,
              padding: 2,
              borderRadius: 8,
              background: 'var(--pinpr-surface)',
              border: '1px solid var(--pinpr-border)',
            }}
          >
            {SPEEDS.map((s, idx) => {
              const isSelected = idx === speedIdx;
              return (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSpeedIdx(idx)}
                  title={`Playback speed ${s}×`}
                  style={{
                    position: 'relative',
                    height: 20,
                    padding: '0 5px',
                    borderRadius: 6,
                    fontFamily: 'var(--pinpr-font-mono)',
                    fontSize: 10,
                    fontWeight: 600,
                    fontVariantNumeric: 'tabular-nums',
                    color: isSelected ? 'var(--pinpr-text)' : 'var(--pinpr-text-muted)',
                    transition: 'color 0.12s ease',
                  }}
                >
                  {isSelected && (
                    <motion.span
                      layoutId={speedLayoutId}
                      layoutDependency={speedIdx}
                      style={{
                        position: 'absolute',
                        inset: 0,
                        borderRadius: 6,
                        background: 'rgba(255, 255, 255, 0.13)',
                        boxShadow: '0 1px 3px rgba(0, 0, 0, 0.35)',
                        pointerEvents: 'none',
                      }}
                      transition={{ type: 'spring', duration: 0.24, bounce: 0.1 }}
                    />
                  )}
                  <span style={{ position: 'relative', zIndex: 1 }}>{s}×</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="pinpr-motion-readout" style={{ fontVariantNumeric: 'tabular-nums' }}>
          <span style={{ fontVariantNumeric: 'tabular-nums' }}>
            {Math.round(currentTime)}/{Math.round(frameTimeline.totalMs)}ms
          </span>
          <span
            style={{
              color: deltaColor,
              fontWeight: 700,
              fontVariantNumeric: 'tabular-nums',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 2,
              minWidth: 48,
              justifyContent: 'flex-end',
            }}
          >
            <Activity size={11} />
            {activeFrameDelta.toFixed(1)}ms
          </span>
        </div>
      </div>
    </div>
  );
};
