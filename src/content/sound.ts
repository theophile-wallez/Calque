/**
 * Subtle Web Audio notification chimes for incoming PinPR collaboration events.
 *
 * Synthesizes soft glass/marimba tones at low gain (<= 0.06) without bundling
 * external audio assets, and degrades silently if Web Audio is unavailable or
 * blocked by autoplay policy.
 */

export type NotificationSoundKind = 'new-pin' | 'reply' | 'fixed' | 'resolved';

interface ChimeNote {
  frequency: number;
  offsetSec: number;
  durationSec: number;
  peakGain: number;
}

const CHIME_SEQUENCES: Record<NotificationSoundKind, readonly ChimeNote[]> = {
  // C5 -> G5 (~110ms total)
  'new-pin': [
    { frequency: 523.25, offsetSec: 0, durationSec: 0.068, peakGain: 0.045 },
    { frequency: 783.99, offsetSec: 0.042, durationSec: 0.07, peakGain: 0.055 },
  ],
  // E5 -> A5 (~110ms total)
  reply: [
    { frequency: 659.25, offsetSec: 0, durationSec: 0.068, peakGain: 0.042 },
    { frequency: 880.0, offsetSec: 0.042, durationSec: 0.07, peakGain: 0.05 },
  ],
  // G5 -> C6 (~110ms total)
  fixed: [
    { frequency: 783.99, offsetSec: 0, durationSec: 0.068, peakGain: 0.045 },
    { frequency: 1046.5, offsetSec: 0.042, durationSec: 0.07, peakGain: 0.052 },
  ],
  // C5 -> E5 -> G5 (~130ms total)
  resolved: [
    { frequency: 523.25, offsetSec: 0, durationSec: 0.058, peakGain: 0.038 },
    { frequency: 659.25, offsetSec: 0.034, durationSec: 0.058, peakGain: 0.044 },
    { frequency: 783.99, offsetSec: 0.068, durationSec: 0.068, peakGain: 0.054 },
  ],
};

const IDLE_SUSPEND_DELAY_MS = 2000;

let sharedAudioContext: AudioContext | null = null;
let idleSuspendTimer: ReturnType<typeof setTimeout> | null = null;

function clearIdleSuspendTimer(): void {
  if (idleSuspendTimer !== null) {
    clearTimeout(idleSuspendTimer);
    idleSuspendTimer = null;
  }
}

function scheduleIdleSuspend(ctx: AudioContext, chimeDurationMs: number): void {
  clearIdleSuspendTimer();
  idleSuspendTimer = setTimeout(() => {
    idleSuspendTimer = null;
    if (
      sharedAudioContext === ctx &&
      ctx.state === 'running' &&
      typeof ctx.suspend === 'function'
    ) {
      void ctx.suspend().catch(() => undefined);
    }
  }, Math.max(0, Math.ceil(chimeDurationMs)) + IDLE_SUSPEND_DELAY_MS);
}

/**
 * Closes and releases the shared AudioContext (e.g. when the PinPR overlay unmounts).
 */
export function disposeAudioContext(): void {
  clearIdleSuspendTimer();
  const ctx = sharedAudioContext;
  sharedAudioContext = null;
  if (ctx && ctx.state !== 'closed' && typeof ctx.close === 'function') {
    try {
      void ctx.close().catch(() => undefined);
    } catch {
      // Ignore close errors
    }
  }
}

function getAudioContextConstructor(): (new () => AudioContext) | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    AudioContext?: new () => AudioContext;
    webkitAudioContext?: new () => AudioContext;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

function getSharedAudioContext(): AudioContext | null {
  const Ctor = getAudioContextConstructor();
  if (!Ctor) return null;

  if (!sharedAudioContext || sharedAudioContext.state === 'closed') {
    sharedAudioContext = new Ctor();
  }
  return sharedAudioContext;
}

function scheduleNotes(ctx: AudioContext, notes: readonly ChimeNote[]): void {
  const baseTime = ctx.currentTime + 0.004;
  let maxEndSec = 0;

  for (const note of notes) {
    const start = baseTime + note.offsetSec;
    const attackEnd = start + 0.006;
    const end = start + note.durationSec;
    const noteEndOffsetSec = note.offsetSec + note.durationSec + 0.009;
    if (noteEndOffsetSec > maxEndSec) {
      maxEndSec = noteEndOffsetSec;
    }

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(note.frequency, start);

    // Soft glass/marimba attack and exponential decay (capped <= 0.06)
    const clampedGain = Math.min(0.06, Math.max(0.001, note.peakGain));
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(clampedGain, attackEnd);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.onended = () => {
      try {
        osc.disconnect();
        gain.disconnect();
      } catch {
        // Ignore cleanup errors on closed contexts
      }
    };

    osc.start(start);
    osc.stop(end + 0.005);
  }

  scheduleIdleSuspend(ctx, maxEndSec * 1000);
}

/**
 * Plays a gentle, short synthesized chime for PinPR collaboration notifications.
 * Safe in headless browsers, restricted tabs, and prior to user gesture.
 */
export function playPinNotificationSound(
  kind: NotificationSoundKind = 'reply'
): void {
  try {
    const ctx = getSharedAudioContext();
    if (!ctx) return;

    clearIdleSuspendTimer();
    const notes = CHIME_SEQUENCES[kind] ?? CHIME_SEQUENCES.reply;

    if (ctx.state === 'suspended') {
      const resumeResult = ctx.resume();
      if (resumeResult && typeof resumeResult.then === 'function') {
        resumeResult
          .then(() => {
            if (sharedAudioContext === ctx && ctx.state === 'running') {
              scheduleNotes(ctx, notes);
            }
          })
          .catch(() => {
            // Autoplay policy blocked resume — fail silently
          });
      }
      return;
    }

    if (ctx.state === 'running') {
      scheduleNotes(ctx, notes);
    }
  } catch {
    // Never throw in headless, restricted, or unsupported environments
  }
}
