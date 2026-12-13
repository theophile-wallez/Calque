import type { ActionStep } from '../shared/types';
import { isInsidePinPrUi } from './anchor';
import type { SlowMoRate } from './main-world';

export const SMART_LEAD_IN_MS = 180;
export const SMART_MIN_HOLD_AFTER_MS = 260;
export const SMART_DEFAULT_ZONE_TAIL_MS = 420;
export const SMART_QUIET_SETTLE_MS = 220;
export const SMART_BURST_HOLD_MS = 220;
export const SMART_MAX_HOLD_AFTER_MS = 1400;

export interface SmartSlowMoZone {
  start: number;
  end: number;
}

export type SmartSpeedReason =
  | 'normal'
  | 'constant'
  | 'lead-in'
  | 'action-hold'
  | 'animating'
  | 'mutating'
  | 'burst'
  | 'cruise';

export interface SmartEffectiveRateResult {
  rate: SlowMoRate;
  reason: SmartSpeedReason;
}

/**
 * Computes visual slow-motion zones around recorded actions (and their nearby
 * recorded DOM mutation bursts) for rendering shaded regions on the timeline chart.
 */
export function computeSmartSlowMoZones(
  actions: readonly ActionStep[],
  mutationBursts: ReadonlyArray<{ t: number; count: number }>,
  totalMs: number
): SmartSlowMoZone[] {
  if (actions.length === 0 || totalMs <= 0) return [];

  const rawZones: SmartSlowMoZone[] = actions.map((action, idx) => {
    const nextActionT = actions[idx + 1]?.t ?? Infinity;
    const burstWindowEnd = Math.min(nextActionT, action.t + 900);
    let tailEnd = action.t + SMART_DEFAULT_ZONE_TAIL_MS;

    for (let i = 0; i < mutationBursts.length; i++) {
      const burst = mutationBursts[i];
      if (!burst) continue;
      if (burst.t >= action.t && burst.t <= burstWindowEnd) {
        const candidateEnd = burst.t + SMART_BURST_HOLD_MS;
        if (candidateEnd > tailEnd) {
          tailEnd = candidateEnd;
        }
      }
    }

    return {
      start: Math.max(0, action.t - SMART_LEAD_IN_MS),
      end: Math.min(totalMs, Math.min(tailEnd, action.t + SMART_MAX_HOLD_AFTER_MS)),
    };
  });

  rawZones.sort((a, b) => a.start - b.start);

  const merged: SmartSlowMoZone[] = [];
  for (const zone of rawZones) {
    const prev = merged[merged.length - 1];
    if (prev && zone.start <= prev.end + 80) {
      prev.end = Math.max(prev.end, zone.end);
    } else {
      merged.push({ ...zone });
    }
  }

  return merged;
}

/**
 * Checks whether any finite host-page CSS/WAAPI animation is currently running.
 * Ignores Calque's own Shadow DOM UI animations and infinite ambient animations
 * (loading spinners, pulsing indicators, blinking carets) so replay never hangs.
 */
export function hasActiveFinitePageAnimations(): boolean {
  if (typeof document === 'undefined' || typeof document.getAnimations !== 'function') {
    return false;
  }

  try {
    const anims = document.getAnimations();
    for (let i = 0; i < anims.length; i++) {
      const anim = anims[i];
      if (!anim || anim.playState !== 'running') continue;

      const effect = anim.effect;
      if (
        effect &&
        typeof KeyframeEffect !== 'undefined' &&
        effect instanceof KeyframeEffect &&
        effect.target instanceof Node &&
        isInsidePinPrUi(effect.target)
      ) {
        continue;
      }

      if (effect && typeof effect.getComputedTiming === 'function') {
        const timing = effect.getComputedTiming();
        if (
          timing.iterations === Infinity ||
          timing.activeDuration === Infinity ||
          timing.duration === Infinity
        ) {
          continue;
        }
      }

      return true;
    }
  } catch {
    // Ignore environments without full WAAPI support
  }

  return false;
}

export interface ResolveSmartRateInput {
  selectedSpeed: SlowMoRate;
  smartEnabled: boolean;
  currentTime: number;
  actions: readonly ActionStep[];
  mutationBursts: ReadonlyArray<{ t: number; count: number }>;
  lastFiredActionClipTime: number | null;
  hasLiveAnimations: boolean;
  msSinceLastLiveMutation: number;
}

/**
 * Resolves the effective playback & page time-dilation rate for the current tick.
 *
 * In Smart Slow-Mo mode (when `selectedSpeed < 1` and `smartEnabled` is true):
 * - Cruises at 1× during dead air between events.
 * - Drops to `selectedSpeed` shortly before (`SMART_LEAD_IN_MS`) each action.
 * - Holds `selectedSpeed` after an action until at least `SMART_MIN_HOLD_AFTER_MS`
 *   AND all finite live CSS/WAAPI animations, live DOM style/tree mutations, and
 *   recorded mutation bursts triggered by the action have settled (capped at
 *   `SMART_MAX_HOLD_AFTER_MS`).
 */
export function resolveSmartEffectiveRate(
  input: ResolveSmartRateInput
): SmartEffectiveRateResult {
  const {
    selectedSpeed,
    smartEnabled,
    currentTime,
    actions,
    mutationBursts,
    lastFiredActionClipTime,
    hasLiveAnimations,
    msSinceLastLiveMutation,
  } = input;

  if (selectedSpeed === 1) {
    return { rate: 1, reason: 'normal' };
  }

  if (!smartEnabled || actions.length === 0) {
    return { rate: selectedSpeed, reason: 'constant' };
  }

  // 1. Lead-in anticipation before any upcoming action
  for (let i = 0; i < actions.length; i++) {
    const action = actions[i];
    if (!action) continue;
    const untilAction = action.t - currentTime;
    if (untilAction >= 0 && untilAction <= SMART_LEAD_IN_MS) {
      return { rate: selectedSpeed, reason: 'lead-in' };
    }
  }

  // 2. Post-action settle window
  if (lastFiredActionClipTime !== null && currentTime >= lastFiredActionClipTime) {
    const elapsedAfterAction = currentTime - lastFiredActionClipTime;

    if (elapsedAfterAction < SMART_MIN_HOLD_AFTER_MS) {
      return { rate: selectedSpeed, reason: 'action-hold' };
    }

    if (elapsedAfterAction < SMART_MAX_HOLD_AFTER_MS) {
      if (hasLiveAnimations) {
        return { rate: selectedSpeed, reason: 'animating' };
      }
      if (msSinceLastLiveMutation < SMART_QUIET_SETTLE_MS) {
        return { rate: selectedSpeed, reason: 'mutating' };
      }
      for (let i = 0; i < mutationBursts.length; i++) {
        const burst = mutationBursts[i];
        if (!burst) continue;
        if (
          burst.t >= lastFiredActionClipTime &&
          currentTime >= burst.t &&
          currentTime - burst.t <= SMART_BURST_HOLD_MS
        ) {
          return { rate: selectedSpeed, reason: 'burst' };
        }
      }
    }
  }

  return { rate: 1, reason: 'cruise' };
}
