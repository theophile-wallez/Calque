import type {
  ActionStep,
  MotionBoxSample,
  MotionClip,
  MotionPointerSample,
} from '../shared/types';
import {
  PINPR_HOST_ID,
  getAccessibleLabel,
  getCurrentRoute,
  getNormalizedTextSnippet,
  isInsidePinPrUi,
} from './anchor';
import {
  RECORDED_KEYS,
  buildStepTarget,
  describeElement,
  isEditableElement,
  isReplayingSyntheticAction,
  isSensitiveElement,
  resolveInteractiveTarget,
  subscribeToRouteChanges,
  truncateLabel,
} from './recorder';

const MAX_FRAMES = 600;
const MAX_CLIP_ACTIONS = 40;
const JANK_THRESHOLD_MS = 25;
const SAMPLE_INTERVAL_MS = 33;
const MUTATION_BUCKET_MS = 100;
const CLIP_INPUT_DEBOUNCE_MS = 250;

function getRawNow(): number {
  if (typeof window !== 'undefined') {
    const raw = (window as unknown as Record<string, unknown>).__PINPR_RAW_PERF_NOW__;
    if (typeof raw === 'function') {
      return (raw as () => number)();
    }
  }
  return performance.now();
}

function requestRawAnimationFrame(cb: FrameRequestCallback): number {
  if (typeof window !== 'undefined') {
    const raw = (window as unknown as Record<string, unknown>).__PINPR_RAW_RAF__;
    if (typeof raw === 'function') {
      return (raw as (fn: FrameRequestCallback) => number)(cb);
    }
  }
  return window.requestAnimationFrame(cb);
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

function buildTrackedLabel(el: HTMLElement): string {
  const tag = el.tagName.toLowerCase();
  const aria = getAccessibleLabel(el);
  if (aria) return `${tag} "${aria.slice(0, 32)}"`;

  const testId = el.getAttribute('data-testid')?.trim();
  if (testId) return `${tag}[data-testid="${testId.slice(0, 32)}"]`;

  const text = getNormalizedTextSnippet(el, 28);
  if (text) return `${tag} "${text}"`;

  const firstClass = el.classList[0];
  if (firstClass) return `${tag}.${firstClass.slice(0, 28)}`;

  return tag;
}

function isMeaningfulTrackedElement(el: EventTarget | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  if (el === document.body || el === document.documentElement) return false;
  if (isInsidePinPrUi(el)) return false;
  return true;
}

interface PendingClipInput {
  element: HTMLElement;
  value: string;
  sensitive: boolean;
  rawTs: number;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Captures frame-by-frame animation timing (rAF deltas), DOM mutation bursts,
 * normalized pointer trajectory, timestamped user DOM actions (clicks, keys,
 * inputs, navigations), and an optional tracked element's bounding box /
 * opacity timeline for MotionPlayer live replay.
 */
export class MotionRecorder {
  private recording = false;
  private startTime = 0;
  private lastFrameTime = 0;
  private lastPointerSampleTime = 0;
  private lastBoxSampleTime = 0;
  private rafId: number | null = null;

  private frameDeltas: number[] = [];
  private mutationBuckets = new Map<number, number>();
  private pointerSamples: MotionPointerSample[] = [];
  private trackedBoxes: MotionBoxSample[] = [];
  private actions: ActionStep[] = [];
  private lastRoute = '';
  private pendingInput: PendingClipInput | null = null;
  private unsubscribeRoute: (() => void) | null = null;
  private trackedEl: HTMLElement | null = null;
  private trackedLabel: string | undefined = undefined;
  private lockedExplicitly = false;
  private lockedByClick = false;
  private onAutoStop: ((clip: MotionClip) => void) | null = null;

  private observer: MutationObserver | null = null;
  private readonly onPointerMove: (event: PointerEvent) => void;
  private readonly onClick: (event: MouseEvent) => void;
  private readonly onKeyDown: (event: KeyboardEvent) => void;
  private readonly onInput: (event: Event) => void;

  constructor() {
    this.onPointerMove = (event: PointerEvent) => {
      if (!this.recording || isReplayingSyntheticAction()) return;
      if (event.target instanceof Node && isInsidePinPrUi(event.target)) return;

      const now = getRawNow();

      if (!this.trackedEl && isMeaningfulTrackedElement(event.target)) {
        this.lockTrackedElement(event.target);
      }

      if (now - this.lastPointerSampleTime < SAMPLE_INTERVAL_MS) return;
      this.lastPointerSampleTime = now;
      this.recordPointer(event.clientX, event.clientY, now, false);
    };

    this.onClick = (event: MouseEvent) => {
      if (!this.recording || isReplayingSyntheticAction()) return;
      if (event.target instanceof Node && isInsidePinPrUi(event.target)) return;

      const now = getRawNow();
      this.flushPendingInput();

      const interactiveEl = resolveInteractiveTarget(event.target);
      if (interactiveEl) {
        if (!this.lockedExplicitly && !this.lockedByClick && isMeaningfulTrackedElement(interactiveEl)) {
          this.lockedByClick = true;
          this.trackedBoxes = [];
          this.lockTrackedElement(interactiveEl);
          this.sampleTrackedBox(now);
        }

        const target = buildStepTarget(interactiveEl);
        const labelText = describeElement(interactiveEl, target);
        this.pushAction({
          t: Math.max(0, Math.round(now - this.startTime)),
          type: 'click',
          label: `Click "${labelText}"`,
          target,
        });
      } else if (!this.lockedExplicitly && !this.trackedEl && isMeaningfulTrackedElement(event.target)) {
        this.lockTrackedElement(event.target);
      }

      this.lastPointerSampleTime = now;
      this.recordPointer(event.clientX, event.clientY, now, true);
    };

    this.onKeyDown = (event: KeyboardEvent) => {
      if (!this.recording || isReplayingSyntheticAction()) return;
      if (!RECORDED_KEYS.has(event.key) && event.key !== 'Escape') return;
      if (isEditableElement(event.target)) return;
      if (event.target instanceof Node && isInsidePinPrUi(event.target)) return;

      const now = getRawNow();
      this.flushPendingInput();

      const normalizedKey = event.key === ' ' ? 'Space' : event.key;
      const targetEl =
        event.target instanceof HTMLElement &&
        event.target !== document.body &&
        event.target !== document.documentElement
          ? event.target
          : null;

      const target = targetEl ? buildStepTarget(targetEl) : undefined;
      const step: ActionStep = {
        t: Math.max(0, Math.round(now - this.startTime)),
        type: 'keydown',
        key: normalizedKey,
        label: targetEl
          ? `Press ${normalizedKey} on "${describeElement(targetEl, target)}"`
          : `Press ${normalizedKey}`,
      };
      if (target) {
        step.target = target;
      }
      this.pushAction(step);
    };

    this.onInput = (event: Event) => {
      if (!this.recording || isReplayingSyntheticAction()) return;
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (isInsidePinPrUi(target)) return;

      const sensitive = isSensitiveElement(target);
      let rawValue = '';
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement
      ) {
        rawValue = target.value;
      } else if (target.isContentEditable) {
        rawValue = target.textContent ?? '';
      } else {
        return;
      }

      const value = sensitive ? '[redacted]' : rawValue.slice(0, 80);

      if (this.pendingInput && this.pendingInput.element !== target) {
        this.flushPendingInput();
      } else if (this.pendingInput) {
        clearTimeout(this.pendingInput.timer);
      }

      const rawTs = getRawNow();
      const timer = setTimeout(() => {
        this.flushPendingInput();
      }, CLIP_INPUT_DEBOUNCE_MS);

      this.pendingInput = {
        element: target,
        value,
        sensitive,
        rawTs,
        timer,
      };
    };
  }

  isRecording(): boolean {
    return this.recording;
  }

  getElapsedMs(): number {
    if (!this.recording) return 0;
    return Math.max(0, Math.round(getRawNow() - this.startTime));
  }

  start(
    trackedElement?: HTMLElement | null,
    onAutoStop?: (clip: MotionClip) => void
  ): void {
    if (this.recording) {
      this.stop();
    }

    this.recording = true;
    this.startTime = getRawNow();
    this.lastFrameTime = 0;
    this.lastPointerSampleTime = 0;
    this.lastBoxSampleTime = 0;
    this.frameDeltas = [];
    this.mutationBuckets = new Map();
    this.pointerSamples = [];
    this.trackedBoxes = [];
    this.actions = [];
    this.lastRoute = getCurrentRoute();
    this.clearPendingInput();
    this.trackedEl = null;
    this.trackedLabel = undefined;
    this.lockedExplicitly = false;
    this.lockedByClick = false;
    this.onAutoStop = onAutoStop ?? null;

    if (trackedElement && !isInsidePinPrUi(trackedElement)) {
      this.lockedExplicitly = true;
      this.lockTrackedElement(trackedElement);
      this.sampleTrackedBox(this.startTime);
    }

    window.addEventListener('pointermove', this.onPointerMove, {
      capture: true,
      passive: true,
    });
    window.addEventListener('click', this.onClick, {
      capture: true,
      passive: true,
    });
    document.addEventListener('keydown', this.onKeyDown, { capture: true });
    document.addEventListener('input', this.onInput, { capture: true });
    this.unsubscribeRoute = subscribeToRouteChanges((nextRoute) => {
      if (!this.recording || isReplayingSyntheticAction()) {
        this.lastRoute = nextRoute;
        return;
      }
      if (nextRoute === this.lastRoute) return;
      this.flushPendingInput();
      this.lastRoute = nextRoute;
      this.pushAction({
        t: Math.max(0, Math.round(getRawNow() - this.startTime)),
        type: 'navigate',
        route: nextRoute,
        label: `Navigate to ${nextRoute}`,
      });
    });

    if (typeof MutationObserver !== 'undefined' && document.body) {
      this.observer = new MutationObserver((mutations) => {
        if (!this.recording) return;
        const host = document.getElementById(PINPR_HOST_ID);
        // When `#pinpr-extension-root` is mounted on `document.documentElement` (the standard mount),
        // mutations observed on `document.body` cannot originate inside PinPR's UI.
        const hostInsideBody = Boolean(
          host && host.parentNode !== document.documentElement
        );

        let relevantCount = 0;
        if (!hostInsideBody) {
          relevantCount = mutations.length;
        } else {
          for (let i = 0; i < mutations.length; i++) {
            const record = mutations[i];
            if (record && !isInsidePinPrUi(record.target)) {
              relevantCount += 1;
            }
          }
        }
        if (relevantCount === 0) return;

        const elapsed = Math.max(0, getRawNow() - this.startTime);
        const bucketT =
          Math.floor(elapsed / MUTATION_BUCKET_MS) * MUTATION_BUCKET_MS;
        this.mutationBuckets.set(
          bucketT,
          (this.mutationBuckets.get(bucketT) ?? 0) + relevantCount
        );
      });

      this.observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
      });
    }

    const tick = (now: number) => {
      if (!this.recording) return;

      if (this.lastFrameTime > 0 && this.frameDeltas.length < MAX_FRAMES) {
        const delta = Math.max(0.1, now - this.lastFrameTime);
        this.frameDeltas.push(round1(delta));
      }
      this.lastFrameTime = now;

      if (
        this.trackedEl &&
        now - this.lastBoxSampleTime >= SAMPLE_INTERVAL_MS
      ) {
        this.sampleTrackedBox(now);
      }

      if (this.frameDeltas.length < MAX_FRAMES) {
        this.rafId = requestRawAnimationFrame(tick);
      } else {
        this.rafId = null;
        const autoStopCb = this.onAutoStop;
        const clip = this.stop();
        if (autoStopCb) {
          try {
            autoStopCb(clip);
          } catch {
            // Isolate callback errors
          }
        }
      }
    };

    this.rafId = requestRawAnimationFrame(tick);
  }

  stop(): MotionClip {
    const endTime = getRawNow();
    const durationMs = this.recording
      ? Math.max(0, Math.round(endTime - this.startTime))
      : 0;

    if (this.recording) {
      this.flushPendingInput();
    } else {
      this.clearPendingInput();
    }

    this.recording = false;
    this.onAutoStop = null;

    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }

    window.removeEventListener('pointermove', this.onPointerMove, {
      capture: true,
    });
    window.removeEventListener('click', this.onClick, { capture: true });
    document.removeEventListener('keydown', this.onKeyDown, { capture: true });
    document.removeEventListener('input', this.onInput, { capture: true });
    if (this.unsubscribeRoute) {
      this.unsubscribeRoute();
      this.unsubscribeRoute = null;
    }

    let totalDelta = 0;
    let maxFrameMs = 0;
    let droppedFrames = 0;

    for (let i = 0; i < this.frameDeltas.length; i++) {
      const delta = this.frameDeltas[i]!;
      totalDelta += delta;
      if (delta > maxFrameMs) maxFrameMs = delta;
      if (delta > JANK_THRESHOLD_MS) droppedFrames += 1;
    }

    const frameCount = this.frameDeltas.length;
    const avgDelta = frameCount > 0 ? totalDelta / frameCount : 0;
    const avgFps = avgDelta > 0 ? round1(1000 / avgDelta) : 0;
    const minFps = maxFrameMs > 0 ? round1(1000 / maxFrameMs) : 0;

    const mutationBursts = Array.from(this.mutationBuckets.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([t, count]) => ({ t, count }));

    const clip: MotionClip = {
      durationMs,
      viewport: {
        width: window.innerWidth,
        height: window.innerHeight,
      },
      avgFps,
      minFps,
      droppedFrames,
      maxFrameMs: round1(maxFrameMs),
      frameDeltas: [...this.frameDeltas],
      mutationBursts,
      pointer: [...this.pointerSamples],
    };

    if (this.trackedLabel && this.trackedBoxes.length > 0) {
      clip.trackedLabel = this.trackedLabel;
      clip.trackedBoxes = [...this.trackedBoxes];
    }

    if (this.actions.length > 0) {
      clip.actions = [...this.actions];
    }

    // Release DOM references so detached subtrees are never retained after stopping
    this.trackedEl = null;
    this.trackedLabel = undefined;
    this.lockedExplicitly = false;
    this.lockedByClick = false;
    this.actions = [];

    return clip;
  }

  private pushAction(step: ActionStep): void {
    if (this.actions.length >= MAX_CLIP_ACTIONS) return;
    this.actions.push(step);
  }

  private clearPendingInput(): void {
    if (this.pendingInput) {
      clearTimeout(this.pendingInput.timer);
      this.pendingInput = null;
    }
  }

  private flushPendingInput(): void {
    const pending = this.pendingInput;
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pendingInput = null;

    const target = buildStepTarget(pending.element);
    const fieldName = describeElement(pending.element, target);
    const isSelect = pending.element instanceof HTMLSelectElement;
    const displayVal = pending.sensitive
      ? '[redacted]'
      : `"${truncateLabel(pending.value, 28)}"`;

    this.pushAction({
      t: Math.max(0, Math.round(pending.rawTs - this.startTime)),
      type: 'input',
      label: isSelect
        ? `Select ${displayVal} in "${fieldName}"`
        : `Type ${displayVal} in "${fieldName}"`,
      target,
      value: pending.sensitive ? '[redacted]' : pending.value,
    });
  }

  private lockTrackedElement(el: HTMLElement): void {
    this.trackedEl = el;
    this.trackedLabel = buildTrackedLabel(el);
  }

  private recordPointer(
    clientX: number,
    clientY: number,
    now: number,
    isClick: boolean
  ): void {
    const vw = window.innerWidth || 1;
    const vh = window.innerHeight || 1;
    const sample: MotionPointerSample = {
      t: Math.max(0, Math.round(now - this.startTime)),
      x: round4(clamp01(clientX / vw)),
      y: round4(clamp01(clientY / vh)),
    };
    if (isClick) {
      sample.click = true;
    }
    this.pointerSamples.push(sample);
  }

  private sampleTrackedBox(now: number): void {
    const el = this.trackedEl;
    if (!el) return;
    if (!el.isConnected) {
      this.trackedEl = null;
      return;
    }

    this.lastBoxSampleTime = now;
    const rect = el.getBoundingClientRect();
    const x = round1(rect.left);
    const y = round1(rect.top);
    const w = round1(rect.width);
    const h = round1(rect.height);

    let opacity = 1;
    const inlineOpacity = el.style.opacity;
    if (inlineOpacity !== '') {
      const parsed = Number.parseFloat(inlineOpacity);
      opacity = Number.isFinite(parsed) ? round4(clamp01(parsed)) : 1;
    } else if (w <= 0 && h <= 0) {
      opacity = 0;
    } else {
      const prev = this.trackedBoxes[this.trackedBoxes.length - 1];
      const hasActiveAnims =
        typeof el.getAnimations === 'function' ? el.getAnimations().length > 0 : true;
      if (
        prev &&
        !hasActiveAnims &&
        prev.x === x &&
        prev.y === y &&
        prev.w === w &&
        prev.h === h
      ) {
        opacity = prev.opacity;
      } else {
        const opacityRaw = Number.parseFloat(window.getComputedStyle(el).opacity);
        opacity = Number.isFinite(opacityRaw) ? round4(clamp01(opacityRaw)) : 1;
      }
    }

    this.trackedBoxes.push({
      t: Math.max(0, Math.round(now - this.startTime)),
      x,
      y,
      w,
      h,
      opacity,
    });
  }
}
