export const PINPR_STYLES = /* css */ `
:host {
  all: initial;
  position: fixed;
  inset: 0;
  z-index: 2147483640;
  pointer-events: none;
  font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}

.pinpr-root,
.pinpr-root *,
.pinpr-root *::before,
.pinpr-root *::after {
  box-sizing: border-box;
}

.pinpr-root {
  all: initial;
  position: fixed;
  inset: 0;
  z-index: 2147483640;
  pointer-events: none;
  font-family: var(--pinpr-font-sans);
  font-size: 13px;
  line-height: 1.45;
  color: var(--pinpr-text);
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}

:host,
.pinpr-root {
  --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
  --pinpr-ease-out: var(--ease-out);
  --pinpr-ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);
  --pinpr-ease-drawer: cubic-bezier(0.32, 0.72, 0, 1);

  --bg-surface: rgba(17, 17, 17, 0.94);
  --bg-card: #111111;
  --bg-elevated: #181818;
  --bg-input: #0a0a0a;
  --border-subtle: rgba(255, 255, 255, 0.09);
  --border-strong: rgba(255, 255, 255, 0.16);
  --text-primary: #f5f5f5;
  --text-secondary: #a3a3a3;
  --text-muted: #818181;

  --pinpr-bg: var(--bg-surface);
  --pinpr-bg-solid: var(--bg-card);
  --pinpr-surface: #141414;
  --pinpr-surface-elevated: var(--bg-elevated);
  --pinpr-surface-2: #191919;
  --pinpr-surface-hover: rgba(255, 255, 255, 0.06);
  --pinpr-border: var(--border-subtle);
  --pinpr-border-strong: var(--border-strong);
  --pinpr-inner-highlight: inset 0 1px 0 rgba(255, 255, 255, 0.045);

  --pinpr-shadow-floating: 0 0 0 1px rgba(255, 255, 255, 0.06), 0 12px 32px -8px rgba(0, 0, 0, 0.65), 0 2px 6px rgba(0, 0, 0, 0.4);
  --pinpr-shadow-card: 0 0 0 1px rgba(255, 255, 255, 0.07), 0 16px 40px -10px rgba(0, 0, 0, 0.7), 0 4px 12px -2px rgba(0, 0, 0, 0.45);
  --pinpr-shadow-sm: 0 0 0 1px rgba(255, 255, 255, 0.06), 0 4px 12px -2px rgba(0, 0, 0, 0.5);
  --pinpr-shadow-lg: var(--pinpr-shadow-card);

  --pinpr-text: var(--text-primary);
  --pinpr-text-muted: var(--text-secondary);
  --pinpr-text-subtle: var(--text-muted);
  --pinpr-accent: #FA520F;
  --pinpr-accent-hover: #FF6B2C;
  --pinpr-accent-soft: rgba(250, 82, 15, 0.16);
  --pinpr-emerald: #10B981;
  --pinpr-emerald-soft: rgba(16, 185, 129, 0.16);
  --pinpr-amber: #F59E0B;
  --pinpr-amber-soft: rgba(245, 158, 11, 0.16);
  --pinpr-sky: #38BDF8;
  --pinpr-sky-soft: rgba(56, 189, 248, 0.16);
  --pinpr-red: #EF4444;
  --pinpr-red-soft: rgba(239, 68, 68, 0.16);
  --pinpr-purple: #A78BFA;
  --pinpr-purple-soft: rgba(167, 139, 250, 0.16);
  --pinpr-violet: #A855F7;
  --pinpr-violet-hover: #C084FC;
  --pinpr-violet-soft: rgba(168, 85, 247, 0.18);
  --pinpr-linear: #5E6AD2;
  --pinpr-linear-soft: rgba(94, 106, 210, 0.18);
  --pinpr-font-sans: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  --pinpr-font-mono: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}

:where(.pinpr-root button, .pinpr-root input, .pinpr-root textarea) {
  font-family: inherit;
  color: inherit;
}

:where(.pinpr-root button) {
  cursor: pointer;
  border: none;
  background: transparent;
  padding: 0;
}

:where(.pinpr-root button:disabled) {
  cursor: not-allowed;
  opacity: 0.45;
}

.pinpr-root :is(button, a, [role="button"], input[type="checkbox"]):focus-visible {
  outline: 2px solid var(--pinpr-accent);
  outline-offset: 2px;
}

.pinpr-scroll::-webkit-scrollbar {
  width: 6px;
  height: 6px;
}

.pinpr-scroll::-webkit-scrollbar-track {
  background: transparent;
}

.pinpr-scroll::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.14);
  border-radius: 999px;
}

@media (hover: hover) and (pointer: fine) {
  .pinpr-scroll::-webkit-scrollbar-thumb:hover {
    background: rgba(255, 255, 255, 0.24);
  }
}

/* ==================== Shared Motion & Utility Slots ==================== */

.pinpr-morph-slot {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}

.calque-rolling-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.calque-rolling-text {
  position: relative;
  display: inline-grid;
  align-items: center;
  justify-items: center;
  overflow: hidden;
  padding: 2px 0;
  margin: -2px 0;
  line-height: 1.2;
}

.calque-rolling-sizer {
  grid-area: 1 / 1;
  visibility: hidden;
  pointer-events: none;
  user-select: none;
  white-space: pre;
}

.calque-rolling-word {
  grid-area: 1 / 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  white-space: pre;
}

.calque-rolling-char {
  display: inline-block;
  will-change: transform, opacity;
}

.calque-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

/* ==================== Animations ==================== */

@keyframes pinpr-pulse-ring {
  0% {
    transform: scale(1);
    opacity: 0.72;
  }
  100% {
    transform: scale(1.85);
    opacity: 0;
  }
}

@keyframes pinpr-rec-pulse {
  0%, 100% {
    opacity: 1;
    transform: scale(1);
  }
  50% {
    opacity: 0.42;
    transform: scale(0.84);
  }
}

@keyframes pinpr-replay-pulse {
  0% {
    transform: scale(1);
    opacity: 0.78;
  }
  70% {
    transform: scale(1.08);
    opacity: 0;
  }
  100% {
    transform: scale(1.08);
    opacity: 0;
  }
}

@keyframes pinpr-spin {
  to {
    transform: rotate(360deg);
  }
}

.pinpr-spin {
  animation: pinpr-spin 0.9s linear infinite;
}

/* ==================== Top Status Banners ==================== */

.pinpr-banner-stack {
  position: fixed;
  top: 14px;
  left: 50%;
  transform: translateX(-50%);
  max-width: calc(100vw - 24px);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  z-index: 2147483645;
  pointer-events: none;
}

.pinpr-banner {
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  max-width: 100%;
  gap: 10px;
  padding: 7px 14px;
  border-radius: 9999px;
  background: var(--pinpr-bg);
  backdrop-filter: blur(20px);
  -webkit-backdrop-filter: blur(20px);
  border: 1px solid var(--pinpr-border-strong);
  box-shadow: var(--pinpr-shadow-floating);
  font-size: 12px;
  font-weight: 500;
  color: var(--pinpr-text);
}

.pinpr-banner--freeze {
  border-color: rgba(56, 189, 248, 0.42);
  box-shadow: 0 0 0 1px rgba(56, 189, 248, 0.18), 0 16px 38px -10px rgba(0, 0, 0, 0.72), inset 0 1px 0 rgba(125, 211, 252, 0.14);
}

.pinpr-banner--freeze .pinpr-banner-icon {
  color: var(--pinpr-sky);
  flex-shrink: 0;
}

.pinpr-banner--recording {
  border-color: rgba(239, 68, 68, 0.45);
  box-shadow: 0 0 0 1px rgba(239, 68, 68, 0.2), 0 16px 38px -10px rgba(0, 0, 0, 0.72), inset 0 1px 0 rgba(252, 165, 165, 0.14);
}

.pinpr-banner--slowmo {
  border-color: rgba(245, 158, 11, 0.45);
  box-shadow: 0 0 0 1px rgba(245, 158, 11, 0.2), 0 16px 38px -10px rgba(0, 0, 0, 0.72), inset 0 1px 0 rgba(253, 224, 71, 0.14);
}

.pinpr-banner--slowmo .pinpr-banner-icon {
  color: var(--pinpr-amber);
  flex-shrink: 0;
}

.pinpr-slowmo-seg {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: 9999px;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.08);
  isolation: isolate;
}

.pinpr-slowmo-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 22px;
  padding: 0 8px;
  border-radius: 9999px;
  font-family: var(--pinpr-font-mono);
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--pinpr-text-muted);
  transition: color 140ms var(--pinpr-ease-out), transform 140ms var(--pinpr-ease-out);
}

.pinpr-slowmo-btn:active {
  transform: scale(0.96);
}

@media (hover: hover) and (pointer: fine) {
  .pinpr-slowmo-btn:hover {
    color: var(--pinpr-text);
  }
}

.pinpr-slowmo-btn--active {
  color: #fef3c7;
}

.pinpr-slowmo-pill {
  position: absolute;
  inset: 0;
  z-index: 0;
  background: rgba(245, 158, 11, 0.28);
  border: 1px solid rgba(245, 158, 11, 0.52);
  box-shadow: inset 0 1px 0 rgba(254, 243, 199, 0.16);
}

.pinpr-slowmo-btn-label {
  position: relative;
  z-index: 1;
}

.pinpr-tool-btn--amber {
  background: rgba(245, 158, 11, 0.16);
  color: #fcd34d;
}

.pinpr-tool-active-bg--amber {
  background: rgba(245, 158, 11, 0.22);
  border: 1px solid rgba(245, 158, 11, 0.48);
  box-shadow: inset 0 1px 0 rgba(254, 243, 199, 0.14);
}

.pinpr-tool-badge--amber {
  background: var(--pinpr-amber);
  color: #141007;
  font-family: var(--pinpr-font-mono);
  font-size: 8.5px;
  font-weight: 800;
  padding: 0 3.5px;
  min-width: 24px;
}

.pinpr-banner-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: var(--pinpr-red);
  box-shadow: 0 0 8px rgba(239, 68, 68, 0.65);
  flex-shrink: 0;
  animation: pinpr-rec-pulse 1s ease-in-out infinite;
}

.pinpr-banner-timer {
  font-family: var(--pinpr-font-mono);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: #fca5a5;
}

.pinpr-banner-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--pinpr-accent);
  color: #fff;
  font-size: 11px;
  font-weight: 600;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.2);
  transition: background-color 140ms var(--pinpr-ease-out), transform 140ms var(--pinpr-ease-out);
}

.pinpr-banner-btn:active:not(:disabled) {
  transform: scale(0.97);
}

.pinpr-banner-btn--ghost {
  background: rgba(255, 255, 255, 0.08);
  color: var(--pinpr-text);
  box-shadow: var(--pinpr-inner-highlight);
}

@media (hover: hover) and (pointer: fine) {
  .pinpr-banner-btn:hover {
    background: var(--pinpr-accent-hover);
  }

  .pinpr-banner-btn--ghost:hover {
    background: rgba(255, 255, 255, 0.14);
  }
}

/* ==================== Pin Markers & Highlights ==================== */

.pinpr-overlay-layer {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 2147483641;
}

.pinpr-pin-anchor {
  position: fixed;
  left: 0;
  top: 0;
  transform: translate(0, -100%);
  pointer-events: none;
  z-index: 2;
}

.pinpr-pin-anchor--active {
  z-index: 4;
}

@media (hover: hover) and (pointer: fine) {
  .pinpr-pin-anchor:hover {
    z-index: 3;
  }

  .pinpr-pin-anchor--active:hover {
    z-index: 5;
  }
}

.pinpr-pin-marker {
  position: relative;
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 50% 50% 50% 4px;
  background: var(--pinpr-bg-solid);
  color: #ffffff;
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  border: 2.5px solid var(--pinpr-accent);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.52), 0 0 0 1.5px rgba(255, 255, 255, 0.9);
  transition: border-color 150ms var(--pinpr-ease-out), box-shadow 150ms var(--pinpr-ease-out);
  user-select: none;
}

.pinpr-pin-marker--fixed {
  border-color: var(--pinpr-violet);
}

.pinpr-pin-marker--resolved {
  border-color: var(--pinpr-emerald);
}

.pinpr-pin-marker--active {
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.55), 0 0 0 2.5px rgba(250, 82, 15, 0.4);
}

.pinpr-pin-marker--fixed.pinpr-pin-marker--active {
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.55), 0 0 0 2.5px rgba(168, 85, 247, 0.4);
}

.pinpr-pin-marker--resolved.pinpr-pin-marker--active {
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.55), 0 0 0 2.5px rgba(16, 185, 129, 0.36);
}

.pinpr-pin-pending {
  border: 1.5px dashed var(--pinpr-amber);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.52), 0 0 0 1.5px rgba(245, 158, 11, 0.32);
}

.pinpr-pin-pending.pinpr-pin-marker--active {
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.55), 0 0 0 2.5px rgba(245, 158, 11, 0.45);
}

.pinpr-pin-pending .pinpr-pin-pulse {
  border-color: var(--pinpr-amber);
  border-style: dashed;
}

.calque-pin-pending-badge {
  position: absolute;
  bottom: -4px;
  right: -4px;
  width: 14px;
  height: 14px;
  border-radius: 999px;
  background: var(--pinpr-amber);
  border: 1.5px solid var(--bg-card);
  color: #141007;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.5);
  pointer-events: none;
}

.calque-pin-draw-dot {
  position: absolute;
  bottom: -4px;
  left: -4px;
  width: 10px;
  height: 10px;
  border-radius: 999px;
  border: 1.5px solid var(--bg-card);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.55);
  pointer-events: none;
}

.pinpr-pin-avatar-wrap {
  width: 100%;
  height: 100%;
  border-radius: 50% 50% 50% 2px;
  overflow: hidden;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: #ffffff;
}

.pinpr-pin-avatar-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.pinpr-pin-pulse {
  position: absolute;
  inset: -5px;
  border-radius: 50% 50% 50% 4px;
  border: 2px solid var(--pinpr-accent);
  pointer-events: none;
  animation: pinpr-pulse-ring 1.5s cubic-bezier(0.2, 0.6, 0.4, 1) infinite;
}

.pinpr-pin-marker--fixed .pinpr-pin-pulse {
  border-color: var(--pinpr-violet);
}

.pinpr-pin-marker--resolved .pinpr-pin-pulse {
  border-color: var(--pinpr-emerald);
}

.pinpr-pin-status-badge {
  position: absolute;
  bottom: -5px;
  right: -5px;
  width: 15px;
  height: 15px;
  border-radius: 999px;
  border: 1.5px solid #ffffff;
  color: #ffffff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.45);
}

.pinpr-pin-status-badge--fixed {
  background: var(--pinpr-violet);
}

.pinpr-pin-status-badge--resolved {
  background: var(--pinpr-emerald);
}

.pinpr-pin-reply-pill {
  position: absolute;
  top: -7px;
  right: -10px;
  min-width: 17px;
  height: 15px;
  padding: 0 4px;
  border-radius: 999px;
  background: var(--pinpr-bg-solid);
  border: 1.5px solid rgba(255, 255, 255, 0.88);
  color: #f8fafc;
  font-family: var(--pinpr-font-mono);
  font-size: 9px;
  font-weight: 700;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.45);
}

.pinpr-pin-subbadge {
  position: absolute;
  top: -5px;
  left: -6px;
  width: 14px;
  height: 14px;
  border-radius: 999px;
  background: var(--pinpr-bg-solid);
  border: 1.5px solid rgba(255, 255, 255, 0.88);
  color: var(--pinpr-amber);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.4);
  opacity: 0;
  transform: scale(0.8);
  pointer-events: none;
  transition: opacity 140ms var(--pinpr-ease-out), transform 140ms var(--pinpr-ease-out);
}

.pinpr-pin-marker--active .pinpr-pin-subbadge,
.pinpr-pin-marker:focus-visible .pinpr-pin-subbadge {
  opacity: 1;
  transform: scale(1);
}

@media (hover: hover) and (pointer: fine) {
  .pinpr-pin-marker:hover .pinpr-pin-subbadge {
    opacity: 1;
    transform: scale(1);
  }
}

.pinpr-pin-subbadge--replay {
  color: var(--pinpr-sky);
}

.pinpr-region-box {
  position: fixed;
  left: 0;
  top: 0;
  pointer-events: none;
  border: 1.5px dashed rgba(250, 82, 15, 0.72);
  background: rgba(250, 82, 15, 0.06);
  border-radius: 6px;
  transition: border-color 150ms var(--pinpr-ease-out), background-color 150ms var(--pinpr-ease-out), box-shadow 150ms var(--pinpr-ease-out);
  z-index: 2147483640;
}

.pinpr-region-box--fixed {
  border-color: rgba(168, 85, 247, 0.72);
  background: rgba(168, 85, 247, 0.06);
}

.pinpr-region-box--resolved {
  border-color: rgba(16, 185, 129, 0.58);
  background: rgba(16, 185, 129, 0.04);
}

.pinpr-region-box--active {
  border-style: solid;
  border-color: var(--pinpr-accent);
  background: rgba(250, 82, 15, 0.13);
  box-shadow: 0 0 0 2px rgba(250, 82, 15, 0.22);
}

.pinpr-region-box--fixed.pinpr-region-box--active {
  border-color: var(--pinpr-violet);
  background: rgba(168, 85, 247, 0.13);
  box-shadow: 0 0 0 2px rgba(168, 85, 247, 0.22);
}

.pinpr-region-box--resolved.pinpr-region-box--active {
  border-color: var(--pinpr-emerald);
  background: rgba(16, 185, 129, 0.11);
  box-shadow: 0 0 0 2px rgba(16, 185, 129, 0.2);
}

.pinpr-region-box--pending {
  border-style: dashed;
  border-color: rgba(245, 158, 11, 0.85);
  background: rgba(245, 158, 11, 0.08);
}

.pinpr-region-box--pending.pinpr-region-box--active {
  border-style: dashed;
  border-color: var(--pinpr-amber);
  background: rgba(245, 158, 11, 0.15);
  box-shadow: 0 0 0 2px rgba(245, 158, 11, 0.28);
}

.pinpr-drag-marquee {
  position: fixed;
  left: 0;
  top: 0;
  pointer-events: none;
  border: 1.5px solid var(--pinpr-accent);
  background: rgba(250, 82, 15, 0.13);
  border-radius: 5px;
  z-index: 2147483643;
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.35), 0 8px 24px rgba(0, 0, 0, 0.25);
}

.pinpr-drag-marquee-dims {
  position: absolute;
  bottom: -24px;
  right: 0;
  padding: 2px 7px;
  border-radius: 5px;
  background: var(--pinpr-accent);
  color: #ffffff;
  font-family: var(--pinpr-font-mono);
  font-size: 10.5px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.4);
}

.pinpr-drag-marquee-dims--inside {
  bottom: 4px;
  right: 4px;
}

.pinpr-hover-box {
  position: fixed;
  left: 0;
  top: 0;
  pointer-events: none;
  border: 1.5px solid var(--pinpr-accent);
  background: rgba(250, 82, 15, 0.08);
  border-radius: 4px;
  z-index: 2147483640;
}

.pinpr-hover-label {
  position: absolute;
  top: -24px;
  left: -1.5px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 7px;
  border-radius: 5px;
  background: var(--pinpr-accent);
  color: #ffffff;
  font-family: var(--pinpr-font-mono);
  font-size: 10.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  max-width: 320px;
  overflow: hidden;
  text-overflow: ellipsis;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35);
}

.pinpr-hover-label--inside {
  top: 4px;
  left: 4px;
}

.pinpr-replay-box {
  position: fixed;
  left: 0;
  top: 0;
  pointer-events: none;
  border-radius: 6px;
  background: rgba(250, 82, 15, 0.14);
  border: 2px solid var(--pinpr-accent);
  z-index: 2147483644;
}

.pinpr-replay-box::after {
  content: '';
  position: absolute;
  inset: -3px;
  border-radius: 8px;
  border: 2px solid var(--pinpr-accent);
  pointer-events: none;
  animation: pinpr-replay-pulse 0.85s ease-out infinite;
}

/* ==================== Floating Toolbar ==================== */

.pinpr-toolbar-shell {
  position: fixed;
  z-index: 2147483645;
  pointer-events: none;
}

.pinpr-toolbar {
  position: relative;
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 6px 8px;
  border-radius: 9999px;
  background: linear-gradient(180deg, rgba(24, 24, 28, 0.7) 0%, rgba(14, 14, 17, 0.64) 100%);
  backdrop-filter: blur(22px) saturate(185%);
  -webkit-backdrop-filter: blur(22px) saturate(185%);
  border: 1px solid rgba(255, 255, 255, 0.24);
  box-shadow:
    0 12px 32px -10px rgba(0, 0, 0, 0.44),
    0 2px 8px rgba(0, 0, 0, 0.22),
    inset 0 1px 0 rgba(255, 255, 255, 0.28),
    inset 0 -1px 0 rgba(255, 255, 255, 0.06);
  user-select: none;
  transition:
    background 200ms var(--pinpr-ease-out),
    border-color 200ms var(--pinpr-ease-out),
    box-shadow 200ms var(--pinpr-ease-out),
    backdrop-filter 200ms var(--pinpr-ease-out),
    -webkit-backdrop-filter 200ms var(--pinpr-ease-out);
}

@media (hover: hover) and (pointer: fine) {
  .pinpr-toolbar:hover {
    background: linear-gradient(180deg, rgba(22, 22, 25, 0.94) 0%, rgba(14, 14, 16, 0.96) 100%);
    backdrop-filter: blur(14px) saturate(125%);
    -webkit-backdrop-filter: blur(14px) saturate(125%);
    border-color: rgba(255, 255, 255, 0.16);
    box-shadow:
      0 0 0 1px rgba(255, 255, 255, 0.06),
      0 14px 36px -8px rgba(0, 0, 0, 0.68),
      0 2px 6px rgba(0, 0, 0, 0.42),
      inset 0 1px 0 rgba(255, 255, 255, 0.1);
  }
}

.pinpr-toolbar:focus-within,
.pinpr-toolbar--engaged {
  background: linear-gradient(180deg, rgba(22, 22, 25, 0.94) 0%, rgba(14, 14, 16, 0.96) 100%);
  backdrop-filter: blur(14px) saturate(125%);
  -webkit-backdrop-filter: blur(14px) saturate(125%);
  border-color: rgba(255, 255, 255, 0.16);
  box-shadow:
    0 0 0 1px rgba(255, 255, 255, 0.06),
    0 14px 36px -8px rgba(0, 0, 0, 0.68),
    0 2px 6px rgba(0, 0, 0, 0.42),
    inset 0 1px 0 rgba(255, 255, 255, 0.1);
}

.pinpr-toolbar--dragging {
  background: linear-gradient(180deg, rgba(22, 22, 24, 0.94) 0%, rgba(16, 16, 18, 0.96) 100%);
  backdrop-filter: blur(16px) saturate(130%);
  -webkit-backdrop-filter: blur(16px) saturate(130%);
  border-color: rgba(255, 255, 255, 0.18);
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.12), 0 26px 58px -12px rgba(0, 0, 0, 0.82), 0 8px 20px -4px rgba(0, 0, 0, 0.52), inset 0 1px 0 rgba(255, 255, 255, 0.1);
}

.pinpr-toolbar-grip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 30px;
  color: rgba(255, 255, 255, 0.52);
  cursor: grab;
  border-radius: 999px;
  transition: color 140ms var(--pinpr-ease-out);
}

@media (hover: hover) and (pointer: fine) {
  .pinpr-toolbar-grip:hover {
    color: rgba(255, 255, 255, 0.85);
  }
}

.pinpr-toolbar-grip:active {
  cursor: grabbing;
}

.pinpr-tool-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 34px;
  min-width: 34px;
  padding: 0 10px;
  border-radius: 10px;
  color: rgba(255, 255, 255, 0.84);
  font-size: 12px;
  font-weight: 500;
  transition: background-color 150ms var(--pinpr-ease-out), color 150ms var(--pinpr-ease-out), box-shadow 150ms var(--pinpr-ease-out);
}

.pinpr-tool-btn-inner {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
}

.pinpr-tool-btn-inner--expandable {
  gap: 0;
}

.calque-tool-badge-expand {
  display: inline-flex;
  align-items: center;
  overflow: hidden;
  white-space: nowrap;
  flex-shrink: 0;
}

.calque-tool-badge-expand > .pinpr-tool-badge {
  margin-left: 5px;
}

.pinpr-tool-active-bg {
  position: absolute;
  inset: 0;
  border-radius: 10px;
  z-index: 0;
  pointer-events: none;
  background: var(--pinpr-accent);
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35), inset 0 1px 0 rgba(255, 255, 255, 0.16);
}

.pinpr-tool-active-bg--accent {
  background: var(--pinpr-accent);
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35), inset 0 1px 0 rgba(255, 255, 255, 0.16);
}

.pinpr-tool-active-bg--sky {
  background: rgba(56, 189, 248, 0.16);
  box-shadow: inset 0 0 0 1px rgba(56, 189, 248, 0.38);
}

.pinpr-tool-active-bg--recording {
  background: rgba(239, 68, 68, 0.18);
  box-shadow: inset 0 0 0 1px rgba(239, 68, 68, 0.44);
}

.pinpr-tool-active-bg--emerald {
  background: rgba(16, 185, 129, 0.16);
  box-shadow: inset 0 0 0 1px rgba(16, 185, 129, 0.4);
}

.pinpr-tool-btn--active {
  background: var(--pinpr-accent);
  color: #ffffff;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
}

.pinpr-tool-btn--sky {
  background: var(--pinpr-sky-soft);
  color: var(--pinpr-sky);
  box-shadow: inset 0 0 0 1px rgba(56, 189, 248, 0.35);
}

.pinpr-tool-btn--emerald {
  background: var(--pinpr-emerald-soft);
  color: #6ee7b7;
  box-shadow: inset 0 0 0 1px rgba(16, 185, 129, 0.4);
}

.pinpr-tool-btn--recording {
  background: var(--pinpr-red-soft);
  color: #fca5a5;
  box-shadow: inset 0 0 0 1px rgba(239, 68, 68, 0.45);
}

.pinpr-tool-btn--has-pill,
.pinpr-tool-btn--has-pill.pinpr-tool-btn--active,
.pinpr-tool-btn--has-pill.pinpr-tool-btn--sky,
.pinpr-tool-btn--has-pill.pinpr-tool-btn--amber,
.pinpr-tool-btn--has-pill.pinpr-tool-btn--emerald,
.pinpr-tool-btn--has-pill.pinpr-tool-btn--recording {
  background: transparent;
  box-shadow: none;
}

@media (hover: hover) and (pointer: fine) {
  .pinpr-tool-btn:hover {
    background: var(--pinpr-surface-hover);
    color: var(--pinpr-text);
  }

  .pinpr-tool-btn--active:hover {
    background: var(--pinpr-accent-hover);
    color: #ffffff;
  }

  .pinpr-tool-btn--sky:hover {
    background: rgba(56, 189, 248, 0.24);
    color: #7dd3fc;
  }

  .pinpr-tool-btn--amber:hover {
    background: rgba(245, 158, 11, 0.24);
    color: #fde68a;
  }

  .pinpr-tool-btn--emerald:hover {
    background: rgba(16, 185, 129, 0.24);
    color: #a7f3d0;
  }

  .pinpr-tool-btn--recording:hover {
    background: rgba(239, 68, 68, 0.26);
    color: #ffffff;
  }

  .pinpr-tool-btn--has-pill:hover {
    background: transparent;
  }
}

.pinpr-tool-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 17px;
  height: 17px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--pinpr-accent);
  color: #ffffff;
  font-size: 10px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.pinpr-tool-badge--violet {
  background: var(--pinpr-violet);
}

.pinpr-tool-badge--emerald {
  background: var(--pinpr-emerald);
  color: #052e23;
  font-family: var(--pinpr-font-mono);
  font-weight: 800;
}

.pinpr-tool-btn--active .pinpr-tool-badge {
  background: rgba(0, 0, 0, 0.28);
}

.pinpr-tool-btn--active .pinpr-tool-badge--violet {
  background: rgba(168, 85, 247, 0.88);
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.4);
}

.pinpr-tool-btn--muted {
  color: var(--pinpr-text-subtle);
}

.pinpr-tooltip-anchor {
  position: absolute;
  bottom: calc(100% + 10px);
  left: 50%;
  transform: translateX(-50%);
  pointer-events: none;
  z-index: 20;
}

.pinpr-tooltip-anchor--below {
  top: calc(100% + 10px);
  bottom: auto;
}

.pinpr-tooltip-pop {
  padding: 5px 8px;
  border-radius: 7px;
  background: rgba(10, 10, 10, 0.96);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  border: 1px solid var(--pinpr-border-strong);
  box-shadow: var(--pinpr-shadow-floating);
  color: var(--pinpr-text);
  font-size: 11px;
  font-weight: 500;
  line-height: 1.2;
  letter-spacing: -0.005em;
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  pointer-events: none;
}

.pinpr-tooltip {
  position: absolute;
  bottom: calc(100% + 10px);
  left: 50%;
  transform: translateX(-50%) translateY(4px);
  padding: 5px 8px;
  border-radius: 7px;
  background: rgba(10, 10, 10, 0.96);
  border: 1px solid var(--pinpr-border-strong);
  box-shadow: var(--pinpr-shadow-sm);
  color: var(--pinpr-text);
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  opacity: 0;
  pointer-events: none;
  transition: opacity 125ms var(--pinpr-ease-out), transform 125ms var(--pinpr-ease-out);
}

@media (hover: hover) and (pointer: fine) {
  .pinpr-tool-btn:hover .pinpr-tooltip {
    opacity: 1;
    transform: translateX(-50%) translateY(0);
  }
}

.pinpr-kbd {
  display: inline-flex;
  align-items: center;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.12);
  box-shadow: inset 0 -1px 0 rgba(0, 0, 0, 0.35);
  font-family: var(--pinpr-font-mono);
  font-size: 9.5px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  line-height: 1.3;
  color: var(--pinpr-text-muted);
}

.pinpr-toolbar-divider {
  width: 1px;
  height: 18px;
  background: rgba(255, 255, 255, 0.16);
  margin: 0 4px;
}

.pinpr-pr-pill {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 11px;
  border-radius: 999px;
  background: rgba(15, 15, 18, 0.42);
  border: 1px solid rgba(255, 255, 255, 0.2);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14);
  font-size: 11.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  flex-shrink: 0;
  color: #ffffff;
  transition: background-color 150ms var(--pinpr-ease-out), border-color 150ms var(--pinpr-ease-out), transform 140ms var(--pinpr-ease-out);
}

.pinpr-pr-pill:active:not(:disabled) {
  transform: scale(0.97);
}

@media (hover: hover) and (pointer: fine) {
  .pinpr-pr-pill:hover {
    background: rgba(255, 255, 255, 0.095);
    border-color: var(--pinpr-border-strong);
  }
}

.pinpr-status-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  flex-shrink: 0;
}

.pinpr-status-dot--synced {
  background: var(--pinpr-emerald);
  box-shadow: 0 0 8px rgba(16, 185, 129, 0.6);
}

.pinpr-status-dot--syncing {
  background: var(--pinpr-amber);
  animation: pinpr-rec-pulse 1s ease-in-out infinite;
}

.pinpr-status-dot--error,
.pinpr-status-dot--unauthenticated {
  background: var(--pinpr-red);
}

.pinpr-status-dot--idle {
  background: var(--pinpr-text-subtle);
}

.pinpr-persona-pill,
.pinpr-persona-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 11px;
  border-radius: 999px;
  background: rgba(139, 92, 246, 0.32);
  border: 1px solid rgba(196, 181, 253, 0.48);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.18);
  color: #f5f3ff;
  font-size: 11.5px;
  font-weight: 600;
  white-space: nowrap;
  flex-shrink: 0;
  transition: background-color 150ms var(--pinpr-ease-out), border-color 150ms var(--pinpr-ease-out), transform 140ms var(--pinpr-ease-out);
}

.pinpr-persona-pill:active:not(:disabled),
.pinpr-persona-btn:active:not(:disabled) {
  transform: scale(0.97);
}

@media (hover: hover) and (pointer: fine) {
  .pinpr-persona-pill:hover,
  .pinpr-persona-btn:hover {
    background: rgba(167, 139, 250, 0.25);
    border-color: rgba(167, 139, 250, 0.48);
  }
}

/* ==================== Pin Popover Card ==================== */

.pinpr-popover {
  position: fixed;
  pointer-events: auto;
  z-index: 2147483646;
  width: 432px;
  max-width: calc(100vw - 24px);
  max-height: calc(100vh - 96px);
  display: flex;
  flex-direction: column;
  border-radius: 14px;
  background: var(--pinpr-bg);
  backdrop-filter: blur(22px);
  -webkit-backdrop-filter: blur(22px);
  border: 1px solid var(--pinpr-border-strong);
  box-shadow: var(--pinpr-shadow-card);
  overflow: hidden;
  transition: box-shadow 140ms ease, border-color 140ms ease;
}

.pinpr-popover--dragging {
  border-color: rgba(250, 82, 15, 0.42);
  box-shadow: 0 26px 64px rgba(0, 0, 0, 0.62), 0 0 0 1px rgba(250, 82, 15, 0.2);
}

.pinpr-popover-anchor-layer {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 2147483645;
}

.pinpr-popover-tether-svg {
  position: fixed;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  pointer-events: none;
}

.pinpr-pin-anchor--draft {
  z-index: 2147483646;
}

.pinpr-draft-pin-tip {
  position: absolute;
  left: -3px;
  bottom: -3px;
  width: 6px;
  height: 6px;
  border-radius: 999px;
  box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.95), 0 2px 6px rgba(0, 0, 0, 0.55);
  pointer-events: none;
}

.pinpr-pin-marker--draft {
  pointer-events: none;
  color: #ffffff;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.52), 0 0 0 2px rgba(255, 255, 255, 0.95);
}

.pinpr-pin-marker--draggable {
  pointer-events: auto;
  cursor: grab;
  touch-action: none;
}

.pinpr-pin-marker--dragging {
  cursor: grabbing;
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.62), 0 0 0 2.5px rgba(255, 255, 255, 0.98);
}

@media (hover: hover) and (pointer: fine) {
  .pinpr-pin-marker--draggable:hover {
    box-shadow: 0 8px 22px rgba(0, 0, 0, 0.58), 0 0 0 2.5px rgba(255, 255, 255, 0.98);
  }
}

.pinpr-pin-pulse--draft {
  animation-duration: 1.8s;
}

.pinpr-popover-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 14px 18px;
  border-bottom: 1px solid var(--pinpr-border);
  background: rgba(255, 255, 255, 0.02);
}

.pinpr-popover-header--draggable {
  cursor: grab;
  user-select: none;
  touch-action: none;
}

.pinpr-popover-header--dragging {
  cursor: grabbing;
}

.pinpr-popover-drag-grip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--pinpr-text-subtle);
  margin-left: -6px;
  margin-right: -2px;
  opacity: 0.65;
  transition: opacity 140ms ease, color 140ms ease;
}

.pinpr-popover-header--draggable:hover .pinpr-popover-drag-grip,
.pinpr-popover-header--dragging .pinpr-popover-drag-grip {
  opacity: 1;
  color: var(--pinpr-text);
}

.pinpr-popover-header-left {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
}

.pinpr-popover-header-right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.pinpr-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 8px;
  color: var(--pinpr-text-muted);
  transition: background-color 140ms var(--pinpr-ease-out), color 140ms var(--pinpr-ease-out), transform 140ms var(--pinpr-ease-out);
}

.pinpr-icon-btn:not(.pinpr-motion-btn):active:not(:disabled) {
  transform: scale(0.97);
}

@media (hover: hover) and (pointer: fine) {
  .pinpr-icon-btn:hover {
    background: var(--pinpr-surface-hover);
    color: var(--pinpr-text);
  }

  .pinpr-icon-btn--danger:hover {
    background: var(--pinpr-red-soft);
    color: #fca5a5;
  }
}

.pinpr-popover-body {
  padding: 16px 18px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.pinpr-meta-strip {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.pinpr-el-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px;
  border-radius: 7px;
  background: var(--pinpr-surface-elevated);
  border: 1px solid var(--pinpr-border);
  box-shadow: var(--pinpr-inner-highlight);
  font-family: var(--pinpr-font-mono);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: #cbd5e1;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pinpr-el-badge-tag {
  color: var(--pinpr-sky);
  font-weight: 600;
}

.pinpr-ctx-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 5px 9px;
  border-radius: 7px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid var(--pinpr-border);
  font-family: var(--pinpr-font-mono);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  color: var(--pinpr-text-muted);
}

.pinpr-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.25;
  font-variant-numeric: tabular-nums;
  text-transform: capitalize;
  border: 1px solid transparent;
}

.pinpr-pill--open {
  background: var(--pinpr-accent-soft);
  color: #fdba74;
  border-color: rgba(250, 82, 15, 0.32);
}

.pinpr-pill--fixed {
  background: var(--pinpr-violet-soft);
  color: #e9d5ff;
  border-color: rgba(168, 85, 247, 0.4);
  text-transform: none;
}

.pinpr-pill--resolved {
  background: var(--pinpr-emerald-soft);
  color: #6ee7b7;
  border-color: rgba(16, 185, 129, 0.32);
}

.pinpr-ide-link {
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 9px;
  border-radius: 7px;
  background: rgba(56, 189, 248, 0.12);
  border: 1px solid rgba(56, 189, 248, 0.3);
  color: #7dd3fc;
  font-family: var(--pinpr-font-mono);
  font-size: 10.5px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  text-decoration: none;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: background-color 140ms var(--pinpr-ease-out), border-color 140ms var(--pinpr-ease-out), color 140ms var(--pinpr-ease-out), transform 140ms var(--pinpr-ease-out);
}

.pinpr-ide-link:active {
  transform: scale(0.97);
}

@media (hover: hover) and (pointer: fine) {
  .pinpr-ide-link:hover {
    background: rgba(56, 189, 248, 0.22);
    border-color: rgba(56, 189, 248, 0.52);
    color: #bae6fd;
    text-decoration: none;
  }
}

.pinpr-linear-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 6px;
  background: var(--pinpr-linear-soft);
  border: 1px solid rgba(94, 106, 210, 0.42);
  color: #c7d2fe;
  font-family: var(--pinpr-font-mono);
  font-size: 10.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  text-decoration: none;
  transition: background-color 140ms var(--pinpr-ease-out), border-color 140ms var(--pinpr-ease-out), color 140ms var(--pinpr-ease-out), transform 140ms var(--pinpr-ease-out);
}

.pinpr-linear-badge:active {
  transform: scale(0.97);
}

@media (hover: hover) and (pointer: fine) {
  .pinpr-linear-badge:hover {
    background: rgba(94, 106, 210, 0.28);
    border-color: rgba(129, 140, 248, 0.65);
    color: #e0e7ff;
  }
}

.pinpr-cat-design {
  background: var(--pinpr-purple-soft);
  color: #ddd6fe;
  border-color: rgba(167, 139, 250, 0.32);
}

.pinpr-cat-motion {
  background: var(--pinpr-amber-soft);
  color: #fcd34d;
  border-color: rgba(245, 158, 11, 0.32);
}

.pinpr-cat-copy {
  background: var(--pinpr-sky-soft);
  color: #7dd3fc;
  border-color: rgba(56, 189, 248, 0.32);
}

.pinpr-cat-bug {
  background: var(--pinpr-red-soft);
  color: #fca5a5;
  border-color: rgba(239, 68, 68, 0.32);
}

.pinpr-cat-question {
  background: rgba(255, 255, 255, 0.08);
  color: #e5e7eb;
  border-color: rgba(255, 255, 255, 0.16);
}

.pinpr-category-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.pinpr-cat-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 6px 10.5px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.25;
  color: var(--pinpr-text-muted);
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid var(--pinpr-border);
  transition: background-color 140ms var(--pinpr-ease-out), border-color 140ms var(--pinpr-ease-out), color 140ms var(--pinpr-ease-out);
}

@media (hover: hover) and (pointer: fine) {
  .pinpr-cat-btn:hover {
    background: rgba(255, 255, 255, 0.085);
    color: var(--pinpr-text);
  }
}

.pinpr-cat-btn--active {
  background: var(--pinpr-accent-soft);
  border-color: rgba(250, 82, 15, 0.55);
  color: #ffffff;
}

.pinpr-textarea {
  width: 100%;
  min-height: 92px;
  resize: vertical;
  padding: 12px 14px;
  border-radius: 10px;
  background: var(--bg-input);
  border: 1px solid var(--pinpr-border);
  color: var(--pinpr-text);
  font-size: 13px;
  line-height: 1.5;
  outline: none;
  transition: border-color 150ms var(--pinpr-ease-out), box-shadow 150ms var(--pinpr-ease-out);
}

.pinpr-textarea:focus {
  border-color: var(--pinpr-accent);
  box-shadow: 0 0 0 2px rgba(250, 82, 15, 0.22);
}

.pinpr-textarea::placeholder {
  color: var(--pinpr-text-subtle);
}

.pinpr-input {
  width: 100%;
  height: 36px;
  padding: 0 12px;
  border-radius: 9px;
  background: var(--bg-input);
  border: 1px solid var(--pinpr-border);
  color: var(--pinpr-text);
  font-size: 12.5px;
  outline: none;
  transition: border-color 150ms var(--pinpr-ease-out), box-shadow 150ms var(--pinpr-ease-out);
}

.pinpr-input:focus {
  border-color: var(--pinpr-accent);
  box-shadow: 0 0 0 2px rgba(250, 82, 15, 0.22);
}

.pinpr-input::placeholder {
  color: var(--pinpr-text-subtle);
}

.pinpr-section-card {
  border-radius: 10px;
  background: var(--pinpr-surface);
  border: 1px solid var(--pinpr-border);
  box-shadow: var(--pinpr-inner-highlight);
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.pinpr-section-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.pinpr-checkbox-label {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 12px;
  font-weight: 500;
  color: var(--pinpr-text);
  cursor: pointer;
}

.pinpr-checkbox-label input {
  accent-color: var(--pinpr-accent);
  width: 14px;
  height: 14px;
  cursor: pointer;
}

.pinpr-step-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.pinpr-step-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 7px;
  border-radius: 6px;
  background: var(--pinpr-surface-elevated);
  border: 1px solid var(--pinpr-border);
  font-size: 11px;
  color: var(--pinpr-text-muted);
  max-width: 100%;
}

.pinpr-step-chip-idx {
  font-family: var(--pinpr-font-mono);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  color: var(--pinpr-sky);
  font-weight: 600;
}

.pinpr-step-chip-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 220px;
}

.pinpr-step-chip-remove {
  color: var(--pinpr-text-subtle);
  display: inline-flex;
  align-items: center;
  margin-left: 2px;
  transition: color 140ms var(--pinpr-ease-out);
}

@media (hover: hover) and (pointer: fine) {
  .pinpr-step-chip-remove:hover {
    color: var(--pinpr-red);
  }
}

.pinpr-author-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}

.pinpr-author-info {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.pinpr-avatar {
  width: 20px;
  height: 20px;
  border-radius: 999px;
  background: var(--pinpr-accent-soft);
  border: 1px solid rgba(250, 82, 15, 0.35);
  color: #fdba74;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 10px;
  font-weight: 700;
  overflow: hidden;
  flex-shrink: 0;
}

.pinpr-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.pinpr-author-name {
  font-weight: 600;
  color: var(--pinpr-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pinpr-time {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--pinpr-text-subtle);
  flex-shrink: 0;
}

.pinpr-gh-link {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 11px;
  color: var(--pinpr-sky);
  text-decoration: none;
  transition: color 140ms var(--pinpr-ease-out);
}

@media (hover: hover) and (pointer: fine) {
  .pinpr-gh-link:hover {
    text-decoration: underline;
  }
}

.pinpr-comment-body {
  font-size: 13px;
  line-height: 1.52;
  color: var(--pinpr-text);
  white-space: pre-wrap;
  word-break: break-word;
}

.pinpr-replies {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--pinpr-border);
}

.pinpr-reply-item {
  padding: 10px 13px;
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.03);
  border: 1px solid var(--pinpr-border);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.pinpr-popover-footer {
  padding: 13px 18px;
  border-top: 1px solid var(--pinpr-border);
  background: rgba(255, 255, 255, 0.02);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.pinpr-footer-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.pinpr-footer-group {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.pinpr-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 34px;
  padding: 0 14px;
  border-radius: 9px;
  font-size: 12.5px;
  font-weight: 600;
  transition: background-color 140ms var(--pinpr-ease-out), border-color 140ms var(--pinpr-ease-out), color 140ms var(--pinpr-ease-out), transform 140ms var(--pinpr-ease-out);
  white-space: nowrap;
}

.pinpr-btn:not(.pinpr-motion-btn):active:not(:disabled) {
  transform: scale(0.97);
}

.pinpr-motion-btn {
  transition-property: background-color, border-color, color, box-shadow, opacity;
}

.pinpr-btn--primary {
  background: var(--pinpr-accent);
  color: #ffffff;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.18);
}

.pinpr-btn--secondary {
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid var(--pinpr-border);
  box-shadow: var(--pinpr-inner-highlight);
  color: var(--pinpr-text);
}

.pinpr-btn--emerald {
  background: var(--pinpr-emerald-soft);
  border: 1px solid rgba(16, 185, 129, 0.35);
  color: #6ee7b7;
}

.pinpr-btn--violet {
  background: var(--pinpr-violet-soft);
  border: 1px solid rgba(168, 85, 247, 0.4);
  color: #e9d5ff;
}

.pinpr-btn--linear {
  background: var(--pinpr-linear-soft);
  border: 1px solid rgba(94, 106, 210, 0.42);
  color: #c7d2fe;
}

.pinpr-btn--sky {
  background: var(--pinpr-sky-soft);
  border: 1px solid rgba(56, 189, 248, 0.35);
  color: #7dd3fc;
}

.pinpr-btn--danger {
  background: var(--pinpr-red-soft);
  border: 1px solid rgba(239, 68, 68, 0.4);
  color: #fca5a5;
}

@media (hover: hover) and (pointer: fine) {
  .pinpr-btn--primary:hover:not(:disabled) {
    background: var(--pinpr-accent-hover);
  }

  .pinpr-btn--secondary:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.11);
    border-color: var(--pinpr-border-strong);
  }

  .pinpr-btn--emerald:hover:not(:disabled) {
    background: rgba(16, 185, 129, 0.24);
  }

  .pinpr-btn--violet:hover:not(:disabled) {
    background: rgba(168, 85, 247, 0.28);
  }

  .pinpr-btn--linear:hover:not(:disabled) {
    background: rgba(94, 106, 210, 0.28);
    color: #e0e7ff;
  }

  .pinpr-btn--sky:hover:not(:disabled) {
    background: rgba(56, 189, 248, 0.25);
  }

  .pinpr-btn--danger:hover:not(:disabled) {
    background: rgba(239, 68, 68, 0.28);
    color: #ffffff;
  }
}

.pinpr-btn--sm {
  height: 26px;
  padding: 0 8px;
  font-size: 11px;
  border-radius: 6px;
}

.pinpr-reply-form {
  display: flex;
  align-items: center;
  gap: 6px;
}

/* ==================== Motion Player ==================== */

.pinpr-motion {
  border-radius: 10px;
  background: var(--pinpr-bg-solid);
  border: 1px solid var(--pinpr-border);
  box-shadow: var(--pinpr-inner-highlight);
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.pinpr-motion-metrics {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 5px;
}

.pinpr-metric-tile {
  padding: 5px 6px;
  border-radius: 7px;
  background: var(--pinpr-surface);
  border: 1px solid var(--pinpr-border);
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.pinpr-metric-label {
  font-size: 9.5px;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--pinpr-text-subtle);
}

.pinpr-metric-val {
  font-family: var(--pinpr-font-mono);
  font-size: 11.5px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--pinpr-text);
}

.pinpr-metric-val--ok {
  color: var(--pinpr-emerald);
}

.pinpr-metric-val--warn {
  color: var(--pinpr-amber);
}

.pinpr-metric-val--bad {
  color: var(--pinpr-red);
}

.pinpr-motion-stage {
  position: relative;
  width: 100%;
  border-radius: 7px;
  background: var(--bg-input);
  border: 1px solid var(--pinpr-border);
  overflow: hidden;
}

.pinpr-motion-stage--compact {
  max-height: 118px;
}

.pinpr-motion-stage-empty {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  color: var(--pinpr-text-subtle);
  pointer-events: none;
}

.pinpr-motion-viewport-overlay {
  position: fixed;
  inset: 0;
  z-index: 2147483645;
  pointer-events: none;
}

.pinpr-motion-viewport-action-pill {
  position: fixed;
  top: 16px;
  left: 50%;
  transform: translateX(-50%);
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 11px;
  border-radius: 999px;
  background: rgba(15, 16, 20, 0.92);
  border: 1px solid rgba(250, 82, 15, 0.55);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
  color: #ffffff;
  font-family: var(--pinpr-font);
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  pointer-events: none;
}

.pinpr-motion-viewport-action-pill svg {
  color: #FA520F;
  flex-shrink: 0;
}

.pinpr-motion-viewport-action-pill--miss {
  border-color: rgba(245, 158, 11, 0.55);
  color: #fde68a;
}

.pinpr-motion-viewport-action-pill--miss svg {
  color: #F59E0B;
}

.pinpr-motion-viewport-speed-pill {
  position: fixed;
  top: 16px;
  right: 18px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px;
  border-radius: 999px;
  background: rgba(15, 16, 20, 0.9);
  border: 1px solid rgba(250, 82, 15, 0.5);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.32);
  color: #fdba74;
  font-family: var(--pinpr-font-mono);
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  pointer-events: none;
}

.pinpr-motion-viewport-speed-pill svg {
  color: #FA520F;
  flex-shrink: 0;
}

.pinpr-motion-stage-controls {
  position: absolute;
  bottom: 6px;
  right: 7px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  pointer-events: none;
}

.pinpr-motion-live-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(10, 11, 15, 0.82);
  color: var(--pinpr-text-subtle);
  font-family: var(--pinpr-font-mono);
  font-size: 9.5px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  pointer-events: auto;
  transition: background 140ms ease, border-color 140ms ease, color 140ms ease, box-shadow 140ms ease;
}

.pinpr-motion-live-toggle:hover {
  border-color: rgba(255, 255, 255, 0.28);
  color: var(--pinpr-text);
}

.pinpr-motion-live-toggle--ready {
  border-color: rgba(250, 82, 15, 0.26);
  background: rgba(250, 82, 15, 0.09);
  color: rgba(253, 186, 116, 0.78);
}

.pinpr-motion-live-toggle--on {
  border-color: rgba(250, 82, 15, 0.45);
  background: rgba(250, 82, 15, 0.18);
  color: #fdba74;
}

.pinpr-motion-live-toggle--on:hover {
  border-color: rgba(250, 82, 15, 0.72);
  background: rgba(250, 82, 15, 0.26);
  color: #ffedd5;
}

.pinpr-motion-live-toggle--active-slow {
  border-color: #FA520F;
  background: rgba(250, 82, 15, 0.3);
  color: #ffffff;
  box-shadow: 0 0 0 2px rgba(250, 82, 15, 0.22);
}

.pinpr-motion-stage-label {
  position: absolute;
  top: 6px;
  left: 7px;
  font-family: var(--pinpr-font-mono);
  font-size: 9.5px;
  font-variant-numeric: tabular-nums;
  color: var(--pinpr-text-subtle);
  background: rgba(10, 11, 15, 0.76);
  padding: 1px 5px;
  border-radius: 4px;
  pointer-events: none;
}

.pinpr-motion-burst-pill {
  position: absolute;
  top: 6px;
  right: 7px;
  font-family: var(--pinpr-font-mono);
  font-size: 9.5px;
  font-variant-numeric: tabular-nums;
  color: #fcd34d;
  background: rgba(245, 158, 11, 0.18);
  border: 1px solid rgba(245, 158, 11, 0.4);
  padding: 1px 6px;
  border-radius: 999px;
  pointer-events: none;
}

.pinpr-motion-chart-wrap {
  position: relative;
  width: 100%;
  height: 62px;
  border-radius: 7px;
  background: var(--pinpr-surface);
  border: 1px solid var(--pinpr-border);
  cursor: ew-resize;
  user-select: none;
  overflow: hidden;
}

.pinpr-motion-chart-svg {
  display: block;
  width: 100%;
  height: 100%;
}

.pinpr-motion-chart-ref-label {
  position: absolute;
  left: 5px;
  font-family: var(--pinpr-font-mono);
  font-size: 9px;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  color: rgba(255, 255, 255, 0.65);
  pointer-events: none;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.7);
}

.pinpr-motion-controls {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.pinpr-motion-transport {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.pinpr-motion-readout {
  font-family: var(--pinpr-font-mono);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  color: var(--pinpr-text-muted);
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

/* ==================== Inspector HUD ==================== */

.pinpr-inspector-box {
  position: fixed;
  pointer-events: none;
  z-index: 2147483643;
  border: 1.5px solid var(--pinpr-sky);
  background: rgba(56, 189, 248, 0.10);
  border-radius: 3px;
}

.pinpr-inspector-dims {
  position: absolute;
  bottom: -22px;
  left: 50%;
  transform: translateX(-50%);
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--pinpr-sky);
  color: #082f49;
  font-family: var(--pinpr-font-mono);
  font-size: 10px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.38);
}

.pinpr-inspector-dims--inside {
  bottom: 4px;
}

.pinpr-inspector-hud {
  position: fixed;
  pointer-events: none;
  z-index: 2147483644;
  width: 316px;
  padding: 14px 16px;
  border-radius: 12px;
  background: var(--pinpr-bg);
  backdrop-filter: blur(20px);
  -webkit-backdrop-filter: blur(20px);
  border: 1px solid rgba(56, 189, 248, 0.3);
  box-shadow: var(--pinpr-shadow-floating);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.pinpr-inspector-hud--locked {
  pointer-events: auto;
}

.pinpr-inspector-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-family: var(--pinpr-font-mono);
  font-size: 11.5px;
  font-weight: 600;
  color: var(--pinpr-text);
  overflow: hidden;
}

.pinpr-inspector-tag {
  color: var(--pinpr-sky);
  flex-shrink: 0;
}

.pinpr-inspector-comp {
  color: #ddd6fe;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pinpr-inspector-grid {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 4px 10px;
  font-size: 11px;
  align-items: center;
}

.pinpr-inspector-key {
  color: var(--pinpr-text-subtle);
  font-size: 10.5px;
}

.pinpr-inspector-val {
  font-family: var(--pinpr-font-mono);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  color: var(--pinpr-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.pinpr-swatch {
  width: 11px;
  height: 11px;
  border-radius: 3px;
  border: 1px solid rgba(255, 255, 255, 0.26);
  box-shadow: inset 0 0 0 0.5px rgba(0, 0, 0, 0.35), 0 1px 2px rgba(0, 0, 0, 0.45);
  flex-shrink: 0;
}

.pinpr-inspector-locked {
  position: fixed;
  pointer-events: none;
  z-index: 2147483642;
  border: 2px solid var(--pinpr-violet);
  background: rgba(168, 85, 247, 0.09);
  border-radius: 3px;
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.28);
}

.pinpr-inspector-locked-tag {
  position: absolute;
  top: -21px;
  left: -2px;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--pinpr-violet);
  color: #ffffff;
  font-family: var(--pinpr-font-mono);
  font-size: 9.5px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.38);
}

.pinpr-inspector-locked-tag--inside {
  top: 4px;
  left: 4px;
}

.pinpr-ruler-svg {
  position: fixed;
  inset: 0;
  width: 100vw;
  height: 100vh;
  pointer-events: none;
  z-index: 2147483644;
  overflow: visible;
}

.pinpr-ruler-pill {
  position: fixed;
  pointer-events: none;
  z-index: 2147483645;
  transform: translate(-50%, -50%);
  padding: 1px 5px;
  border-radius: 4px;
  background: #ef4444;
  color: #ffffff;
  font-family: var(--pinpr-font-mono);
  font-size: 10px;
  font-weight: 700;
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.45);
}

.pinpr-inspector-footer {
  padding-top: 6px;
  border-top: 1px solid var(--pinpr-border);
  font-size: 10px;
  color: var(--pinpr-text-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.pinpr-token-list {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding-top: 6px;
  border-top: 1px solid var(--pinpr-border);
}

.pinpr-token-chip {
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--pinpr-surface-elevated);
  border: 1px solid var(--pinpr-border);
  font-family: var(--pinpr-font-mono);
  font-size: 10px;
  color: #93c5fd;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ==================== Inbox Drawer ==================== */

.pinpr-drawer-backdrop {
  position: fixed;
  inset: 0;
  z-index: 2147483645;
  background: rgba(0, 0, 0, 0.36);
  backdrop-filter: blur(2px);
  -webkit-backdrop-filter: blur(2px);
  pointer-events: auto;
}

.pinpr-drawer {
  position: fixed;
  top: 12px;
  right: 12px;
  bottom: 12px;
  width: 392px;
  max-width: calc(100vw - 24px);
  pointer-events: auto;
  z-index: 2147483646;
  display: flex;
  flex-direction: column;
  border-radius: 14px;
  background: var(--pinpr-bg);
  backdrop-filter: blur(22px);
  -webkit-backdrop-filter: blur(22px);
  border: 1px solid var(--pinpr-border-strong);
  box-shadow: var(--pinpr-shadow-card);
  overflow: hidden;
}

.pinpr-drawer-header {
  padding: 16px 18px;
  border-bottom: 1px solid var(--pinpr-border);
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.pinpr-drawer-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.pinpr-drawer-pr {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 13px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--pinpr-text);
  min-width: 0;
}

.pinpr-drawer-pr-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pinpr-drawer-tabs {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
  padding: 4px;
  border-radius: 10px;
  background: var(--pinpr-surface);
  border: 1px solid var(--pinpr-border);
}

.pinpr-drawer-tab {
  position: relative;
  isolation: isolate;
  height: 30px;
  padding: 0 8px;
  border-radius: 7px;
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--pinpr-text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: background-color 140ms var(--pinpr-ease-out), color 140ms var(--pinpr-ease-out);
}

.pinpr-inbox-tab-pill {
  position: absolute;
  inset: 0;
  border-radius: 6px;
  background: var(--pinpr-surface-elevated);
  border: 1px solid rgba(255, 255, 255, 0.08);
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.4), inset 0 1px 0 rgba(255, 255, 255, 0.07);
  z-index: -1;
  pointer-events: none;
}

@media (hover: hover) and (pointer: fine) {
  .pinpr-drawer-tab:hover {
    color: var(--pinpr-text);
  }
}

.pinpr-drawer-tab--active {
  background: var(--pinpr-surface-elevated);
  color: var(--pinpr-text);
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35), var(--pinpr-inner-highlight);
}

.pinpr-drawer-tab--active:has(.pinpr-inbox-tab-pill) {
  background: transparent;
  box-shadow: none;
}

.pinpr-search-wrap {
  position: relative;
  display: flex;
  align-items: center;
}

.pinpr-search-icon {
  position: absolute;
  left: 9px;
  color: var(--pinpr-text-subtle);
  pointer-events: none;
}

.pinpr-search-input {
  padding-left: 28px;
}

.pinpr-drawer-list {
  flex: 1;
  overflow-y: auto;
  padding: 14px 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.pinpr-drawer-group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.pinpr-drawer-group-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 10.5px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--pinpr-text-subtle);
  padding: 0 4px;
}

.pinpr-drawer-item,
.pinpr-inbox-item {
  width: 100%;
  text-align: left;
  padding: 12px 14px;
  border-radius: 10px;
  background: var(--pinpr-surface);
  border: 1px solid var(--pinpr-border);
  box-shadow: var(--pinpr-inner-highlight);
  display: flex;
  flex-direction: column;
  gap: 8px;
  transition: background-color 150ms var(--pinpr-ease-out), border-color 150ms var(--pinpr-ease-out);
}

@media (hover: hover) and (pointer: fine) {
  .pinpr-drawer-item:hover,
  .pinpr-inbox-item:hover {
    background: var(--pinpr-surface-elevated);
    border-color: var(--pinpr-border-strong);
  }
}

.pinpr-drawer-item--active,
.pinpr-inbox-item--active {
  border-color: rgba(250, 82, 15, 0.55);
  background: rgba(250, 82, 15, 0.08);
}

.pinpr-drawer-item-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.pinpr-drawer-item-num {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 20px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--pinpr-accent);
  color: #ffffff;
  font-size: 10.5px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.pinpr-drawer-item-num--fixed {
  background: var(--pinpr-violet);
}

.pinpr-drawer-item-num--resolved {
  background: var(--pinpr-emerald);
}

.pinpr-drawer-status-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  flex-shrink: 0;
}

.pinpr-drawer-status-dot--open {
  background: var(--pinpr-accent);
  box-shadow: 0 0 6px rgba(250, 82, 15, 0.55);
}

.pinpr-drawer-status-dot--fixed {
  background: var(--pinpr-violet);
  box-shadow: 0 0 6px rgba(168, 85, 247, 0.55);
}

.pinpr-drawer-status-dot--resolved {
  background: var(--pinpr-emerald);
  box-shadow: 0 0 6px rgba(16, 185, 129, 0.5);
}

.pinpr-drawer-item-body {
  font-size: 12.5px;
  line-height: 1.42;
  color: var(--pinpr-text);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.pinpr-drawer-item-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--pinpr-text-subtle);
}

.pinpr-drawer-empty {
  padding: 28px 16px;
  text-align: center;
  color: var(--pinpr-text-subtle);
  font-size: 12.5px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

/* ==================== PR Quick Config Card ==================== */

.pinpr-config-card {
  position: fixed;
  pointer-events: auto;
  z-index: 2147483646;
  width: 320px;
  padding: 12px 14px;
  border-radius: 12px;
  background: var(--pinpr-bg);
  backdrop-filter: blur(22px);
  -webkit-backdrop-filter: blur(22px);
  border: 1px solid var(--pinpr-border-strong);
  box-shadow: var(--pinpr-shadow-card);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.pinpr-config-title {
  font-size: 12.5px;
  font-weight: 700;
  color: var(--pinpr-text);
}

.pinpr-config-hint {
  font-size: 11.5px;
  color: var(--pinpr-text-muted);
}

.pinpr-config-alert {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 9px 10px;
  border-radius: 9px;
  background: rgba(239, 68, 68, 0.12);
  border: 1px solid rgba(248, 113, 113, 0.28);
  color: #fecaca;
  font-size: 11.5px;
  line-height: 1.4;
}

.pinpr-config-alert-body {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  flex: 1;
}

.pinpr-config-alert-title {
  font-weight: 600;
  color: #fee2e2;
  font-size: 11.5px;
}

.pinpr-config-alert-desc {
  color: #fca5a5;
  font-size: 11px;
  line-height: 1.4;
  word-break: break-word;
}

/* ==================== Sonner-Style Stacked Notifications ==================== */

.pinpr-sonner-stack {
  position: fixed;
  right: 16px;
  bottom: 72px;
  z-index: 2147483647;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  width: 344px;
  max-width: calc(100vw - 32px);
  pointer-events: none;
}

.pinpr-sonner-card {
  position: relative;
  pointer-events: auto;
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 11px 13px;
  border-radius: 12px;
  background: rgba(17, 17, 17, 0.95);
  backdrop-filter: blur(20px);
  -webkit-backdrop-filter: blur(20px);
  border: 1px solid var(--pinpr-border-strong);
  box-shadow: var(--pinpr-shadow-floating);
  color: var(--pinpr-text);
  cursor: grab;
  touch-action: pan-y;
  user-select: none;
  transition: border-color 150ms var(--pinpr-ease-out), box-shadow 150ms var(--pinpr-ease-out);
}

.pinpr-sonner-card--multiline {
  align-items: flex-start;
}

.pinpr-sonner-card:active {
  cursor: grabbing;
}

.pinpr-sonner-card--success {
  border-color: rgba(16, 185, 129, 0.42);
}

.pinpr-sonner-card--error {
  border-color: rgba(239, 68, 68, 0.46);
}

.pinpr-sonner-card--violet {
  border-color: rgba(168, 85, 247, 0.45);
}

.pinpr-sonner-card--accent {
  border-color: rgba(250, 82, 15, 0.45);
}

.pinpr-sonner-leading {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.pinpr-sonner-card--multiline .pinpr-sonner-leading {
  margin-top: 1px;
}

.pinpr-sonner-content {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
}

.pinpr-sonner-title {
  font-size: 12.5px;
  font-weight: 600;
  letter-spacing: -0.008em;
  color: var(--pinpr-text);
  line-height: 1.35;
  white-space: normal;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}

.pinpr-sonner-desc {
  font-size: 11.5px;
  color: var(--pinpr-text-muted);
  line-height: 1.4;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}

.pinpr-sonner-actions {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.pinpr-sonner-card--multiline .pinpr-sonner-actions {
  align-self: center;
}

.pinpr-sonner-action-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 26px;
  padding: 0 9px;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.085);
  border: 1px solid var(--pinpr-border-strong);
  box-shadow: var(--pinpr-inner-highlight);
  color: #ffffff;
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
  transition: background-color 140ms var(--pinpr-ease-out), border-color 140ms var(--pinpr-ease-out), transform 140ms var(--pinpr-ease-out);
}

.pinpr-sonner-action-btn:active:not(:disabled) {
  transform: scale(0.97);
}

.pinpr-sonner-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 6px;
  color: var(--pinpr-text-subtle);
  opacity: 0.62;
  transition: background-color 140ms var(--pinpr-ease-out), color 140ms var(--pinpr-ease-out), opacity 140ms var(--pinpr-ease-out), transform 140ms var(--pinpr-ease-out);
}

.pinpr-sonner-close:active:not(:disabled) {
  transform: scale(0.97);
}

@media (hover: hover) and (pointer: fine) {
  .pinpr-sonner-action-btn:hover {
    background: rgba(255, 255, 255, 0.16);
    border-color: rgba(255, 255, 255, 0.24);
  }

  .pinpr-sonner-card:hover .pinpr-sonner-close {
    opacity: 1;
  }

  .pinpr-sonner-close:hover {
    background: var(--pinpr-surface-hover);
    color: var(--pinpr-text);
    opacity: 1;
  }
}

/* ==================== PR Impact / Diff Lens ==================== */

@keyframes pinpr-impact-shimmer {
  0%, 100% {
    opacity: 0.42;
  }
  50% {
    opacity: 0.78;
  }
}

.pinpr-impact-layer {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 2147483642;
}

.pinpr-impact-box {
  position: fixed;
  left: 0;
  top: 0;
  pointer-events: none;
  border-radius: 6px;
  border: 1.5px dashed rgba(245, 158, 11, 0.78);
  background: rgba(245, 158, 11, 0.08);
  z-index: 1;
  transition: border-color 150ms var(--pinpr-ease-out), background-color 150ms var(--pinpr-ease-out), box-shadow 150ms var(--pinpr-ease-out);
}

.pinpr-impact-box--added {
  border-color: rgba(16, 185, 129, 0.82);
  background: rgba(16, 185, 129, 0.09);
}

.pinpr-impact-box--modified {
  border-color: rgba(245, 158, 11, 0.82);
  background: rgba(245, 158, 11, 0.08);
}

.pinpr-impact-box--selected {
  z-index: 4;
  border-style: solid;
}

.pinpr-impact-box--added.pinpr-impact-box--selected {
  border-color: var(--pinpr-emerald);
  background: rgba(16, 185, 129, 0.16);
  box-shadow: 0 0 0 2px rgba(16, 185, 129, 0.28), 0 6px 20px -4px rgba(16, 185, 129, 0.32);
}

.pinpr-impact-box--modified.pinpr-impact-box--selected {
  border-color: var(--pinpr-amber);
  background: rgba(245, 158, 11, 0.15);
  box-shadow: 0 0 0 2px rgba(245, 158, 11, 0.28), 0 6px 20px -4px rgba(245, 158, 11, 0.3);
}

.pinpr-impact-pill {
  position: absolute;
  top: -23px;
  left: -1.5px;
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 220px;
  height: 20px;
  padding: 0 7px;
  border-radius: 5px;
  background: var(--bg-surface);
  border: 1px solid rgba(245, 158, 11, 0.55);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.45);
  color: #fef3c7;
  font-family: var(--pinpr-font-mono);
  font-size: 10px;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
  user-select: none;
  transition: background-color 140ms var(--pinpr-ease-out), border-color 140ms var(--pinpr-ease-out), color 140ms var(--pinpr-ease-out), transform 140ms var(--pinpr-ease-out);
}

.pinpr-impact-pill:active {
  transform: scale(0.97);
}

.pinpr-impact-pill--inside {
  top: 4px;
  left: 4px;
}

.pinpr-impact-pill--added {
  border-color: rgba(16, 185, 129, 0.58);
  color: #d1fae5;
}

.pinpr-impact-pill--modified {
  border-color: rgba(245, 158, 11, 0.58);
  color: #fef3c7;
}

.pinpr-impact-pill--added.pinpr-impact-pill--selected {
  background: var(--pinpr-emerald);
  border-color: var(--pinpr-emerald);
  color: #03221a;
}

.pinpr-impact-pill--modified.pinpr-impact-pill--selected {
  background: var(--pinpr-amber);
  border-color: var(--pinpr-amber);
  color: #1c1303;
}

@media (hover: hover) and (pointer: fine) {
  .pinpr-impact-pill--added:hover {
    background: var(--pinpr-emerald);
    border-color: var(--pinpr-emerald);
    color: #03221a;
  }

  .pinpr-impact-pill--modified:hover {
    background: var(--pinpr-amber);
    border-color: var(--pinpr-amber);
    color: #1c1303;
  }
}

.pinpr-impact-pill-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  flex-shrink: 0;
  background: currentColor;
}

.pinpr-impact-pill-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Top-Left Collapsible PR Impact Panel */

.pinpr-impact-panel {
  position: fixed;
  top: 14px;
  left: 14px;
  width: 320px;
  max-width: calc(100vw - 28px);
  max-height: calc(100vh - 110px);
  pointer-events: auto;
  z-index: 6;
  display: flex;
  flex-direction: column;
  border-radius: 14px;
  background: var(--pinpr-bg);
  backdrop-filter: blur(22px);
  -webkit-backdrop-filter: blur(22px);
  border: 1px solid rgba(16, 185, 129, 0.3);
  box-shadow: var(--pinpr-shadow-card);
  overflow: hidden;
}

.pinpr-impact-panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--pinpr-border);
  background: rgba(255, 255, 255, 0.02);
  flex-shrink: 0;
}

.pinpr-impact-panel-title-group {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.pinpr-impact-panel-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 6px;
  background: var(--pinpr-emerald-soft);
  border: 1px solid rgba(16, 185, 129, 0.35);
  color: #6ee7b7;
  flex-shrink: 0;
}

.pinpr-impact-panel-title {
  font-size: 12.5px;
  font-weight: 700;
  letter-spacing: -0.01em;
  font-variant-numeric: tabular-nums;
  color: var(--pinpr-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pinpr-impact-count-pill {
  display: inline-flex;
  align-items: center;
  height: 19px;
  padding: 0 6px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.07);
  border: 1px solid var(--pinpr-border);
  color: var(--pinpr-text-muted);
  font-family: var(--pinpr-font-mono);
  font-size: 10px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.pinpr-impact-panel-actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

.pinpr-impact-panel-body {
  padding: 10px 12px 12px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.pinpr-impact-skeleton-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.pinpr-impact-skeleton {
  height: 16px;
  border-radius: 7px;
  background: rgba(255, 255, 255, 0.08);
  animation: pinpr-impact-shimmer 1.3s ease-in-out infinite;
}

.pinpr-impact-error {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 9px 10px;
  border-radius: 9px;
  background: var(--pinpr-red-soft);
  border: 1px solid rgba(239, 68, 68, 0.38);
  color: #fecaca;
  font-size: 11.5px;
  line-height: 1.42;
}

.pinpr-impact-error-content {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 7px;
  min-width: 0;
}

.pinpr-impact-empty {
  padding: 10px 8px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.025);
  border: 1px dashed var(--pinpr-border);
  color: var(--pinpr-text-muted);
  font-size: 11.5px;
  line-height: 1.45;
  text-align: center;
}

.pinpr-impact-truncation-note {
  padding: 6px 8px;
  border-radius: 7px;
  background: rgba(245, 158, 11, 0.12);
  border: 1px solid rgba(245, 158, 11, 0.3);
  color: #fde68a;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.pinpr-impact-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.pinpr-impact-section-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 0 2px;
  font-size: 10.5px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.055em;
  color: var(--pinpr-text-subtle);
}

.pinpr-impact-section-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.pinpr-impact-section-count {
  font-family: var(--pinpr-font-mono);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  color: var(--pinpr-text-muted);
}

.pinpr-impact-routes {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.pinpr-impact-route-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  height: 25px;
  padding: 0 7px;
  border-radius: 7px;
  background: var(--pinpr-surface);
  border: 1px solid var(--pinpr-border);
  box-shadow: var(--pinpr-inner-highlight);
  color: var(--pinpr-text);
  font-family: var(--pinpr-font-mono);
  font-size: 10.5px;
  font-weight: 500;
  transition: background-color 140ms var(--pinpr-ease-out), border-color 140ms var(--pinpr-ease-out), color 140ms var(--pinpr-ease-out), transform 140ms var(--pinpr-ease-out);
}

.pinpr-impact-route-chip:active:not(:disabled) {
  transform: scale(0.97);
}

.pinpr-impact-route-chip--current {
  background: rgba(16, 185, 129, 0.14);
  border-color: rgba(16, 185, 129, 0.44);
  color: #a7f3d0;
  cursor: default;
}

.pinpr-impact-route-chip--dynamic {
  opacity: 0.76;
}

@media (hover: hover) and (pointer: fine) {
  .pinpr-impact-route-chip:hover:not(:disabled):not(.pinpr-impact-route-chip--current) {
    background: var(--pinpr-surface-elevated);
    border-color: var(--pinpr-border-strong);
    color: #ffffff;
  }
}

.pinpr-impact-route-path {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pinpr-impact-route-current-tag {
  font-family: var(--pinpr-font-sans);
  font-size: 10px;
  font-weight: 600;
  color: #6ee7b7;
  flex-shrink: 0;
}

.pinpr-impact-route-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 16px;
  height: 15px;
  padding: 0 4px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
  color: var(--pinpr-text-muted);
  font-family: var(--pinpr-font-mono);
  font-size: 9.5px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.pinpr-impact-route-chip--current .pinpr-impact-route-badge {
  background: rgba(16, 185, 129, 0.24);
  color: #d1fae5;
}

.pinpr-impact-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.pinpr-impact-row {
  width: 100%;
  text-align: left;
  padding: 8px 9px;
  border-radius: 9px;
  background: var(--pinpr-surface);
  border: 1px solid var(--pinpr-border);
  box-shadow: var(--pinpr-inner-highlight);
  display: flex;
  flex-direction: column;
  gap: 4px;
  transition: background-color 140ms var(--pinpr-ease-out), border-color 140ms var(--pinpr-ease-out), transform 140ms var(--pinpr-ease-out);
}

.pinpr-impact-row:active {
  transform: scale(0.99);
}

.pinpr-impact-row--active {
  background: rgba(16, 185, 129, 0.11);
  border-color: rgba(16, 185, 129, 0.5);
}

@media (hover: hover) and (pointer: fine) {
  .pinpr-impact-row:hover {
    background: var(--pinpr-surface-elevated);
    border-color: var(--pinpr-border-strong);
  }

  .pinpr-impact-row--active:hover {
    background: rgba(16, 185, 129, 0.15);
    border-color: rgba(16, 185, 129, 0.62);
  }
}

.pinpr-impact-row-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.pinpr-impact-row-file {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.pinpr-impact-status-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  flex-shrink: 0;
}

.pinpr-impact-status-dot--added {
  background: var(--pinpr-emerald);
  box-shadow: 0 0 6px rgba(16, 185, 129, 0.55);
}

.pinpr-impact-status-dot--modified {
  background: var(--pinpr-amber);
  box-shadow: 0 0 6px rgba(245, 158, 11, 0.5);
}

.pinpr-impact-row-filename {
  font-family: var(--pinpr-font-mono);
  font-size: 11.5px;
  font-weight: 600;
  color: var(--pinpr-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pinpr-impact-row-bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.pinpr-impact-row-token {
  font-family: var(--pinpr-font-mono);
  font-size: 10.5px;
  color: var(--pinpr-text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.pinpr-impact-kind-chip {
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 6px;
  border-radius: 5px;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.01em;
  flex-shrink: 0;
  border: 1px solid transparent;
}

.pinpr-impact-kind-chip--source {
  background: rgba(16, 185, 129, 0.16);
  border-color: rgba(16, 185, 129, 0.36);
  color: #6ee7b7;
}

.pinpr-impact-kind-chip--attribute {
  background: rgba(56, 189, 248, 0.16);
  border-color: rgba(56, 189, 248, 0.36);
  color: #7dd3fc;
}

.pinpr-impact-kind-chip--component {
  background: rgba(167, 139, 250, 0.16);
  border-color: rgba(167, 139, 250, 0.36);
  color: #ddd6fe;
}

.pinpr-impact-kind-chip--copy {
  background: rgba(245, 158, 11, 0.16);
  border-color: rgba(245, 158, 11, 0.36);
  color: #fcd34d;
}

.pinpr-impact-stats {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-family: var(--pinpr-font-mono);
  font-size: 10.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.pinpr-impact-stat-add {
  color: #6ee7b7;
}

.pinpr-impact-stat-del {
  color: #fca5a5;
}

.pinpr-impact-collapsible-btn {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 4px 4px;
  border-radius: 6px;
  font-size: 10.5px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.055em;
  color: var(--pinpr-text-subtle);
  transition: background-color 140ms var(--pinpr-ease-out), color 140ms var(--pinpr-ease-out);
}

@media (hover: hover) and (pointer: fine) {
  .pinpr-impact-collapsible-btn:hover {
    background: var(--pinpr-surface-hover);
    color: var(--pinpr-text-muted);
  }
}

.pinpr-impact-unmapped-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.pinpr-impact-unmapped-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 7px;
  background: rgba(255, 255, 255, 0.025);
  border: 1px solid var(--pinpr-border);
}

.pinpr-impact-unmapped-left {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.pinpr-impact-file-icon--added {
  color: var(--pinpr-emerald);
  flex-shrink: 0;
}

.pinpr-impact-file-icon--modified {
  color: var(--pinpr-amber);
  flex-shrink: 0;
}

.pinpr-impact-unmapped-name {
  font-family: var(--pinpr-font-mono);
  font-size: 11px;
  color: var(--pinpr-text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pinpr-impact-unmapped-right {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.pinpr-impact-unmapped-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 5px;
  color: var(--pinpr-text-subtle);
  text-decoration: none;
  transition: background-color 140ms var(--pinpr-ease-out), color 140ms var(--pinpr-ease-out);
}

@media (hover: hover) and (pointer: fine) {
  .pinpr-impact-unmapped-link:hover {
    background: var(--pinpr-surface-hover);
    color: var(--pinpr-text);
  }
}

/* Interactive Diff Hunk Popover Card */

.pinpr-impact-diff-card {
  position: fixed;
  pointer-events: auto;
  z-index: 8;
  width: 364px;
  max-width: calc(100vw - 24px);
  border-radius: 13px;
  background: var(--pinpr-bg);
  backdrop-filter: blur(22px);
  -webkit-backdrop-filter: blur(22px);
  border: 1px solid var(--pinpr-border-strong);
  box-shadow: var(--pinpr-shadow-card);
  padding: 11px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.pinpr-impact-diff-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.pinpr-impact-diff-title-wrap {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.pinpr-impact-diff-filename {
  font-family: var(--pinpr-font-mono);
  font-size: 12px;
  font-weight: 700;
  color: var(--pinpr-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pinpr-impact-diff-line-num {
  font-family: var(--pinpr-font-mono);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--pinpr-text-subtle);
  flex-shrink: 0;
}

.pinpr-impact-diff-header-right {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.pinpr-impact-diff-path {
  font-family: var(--pinpr-font-mono);
  font-size: 10px;
  color: var(--pinpr-text-subtle);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  margin-top: -4px;
}

.pinpr-impact-signal-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
}

.pinpr-impact-token-chip {
  display: inline-flex;
  align-items: center;
  max-width: 190px;
  height: 18px;
  padding: 0 6px;
  border-radius: 5px;
  background: var(--pinpr-surface-elevated);
  border: 1px solid var(--pinpr-border);
  color: #e2e8f0;
  font-family: var(--pinpr-font-mono);
  font-size: 10px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pinpr-impact-conf-chip {
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 5px;
  border-radius: 5px;
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid var(--pinpr-border);
  color: var(--pinpr-text-muted);
  font-size: 9.5px;
  font-weight: 600;
}

.pinpr-diff-pre {
  margin: 0;
  padding: 6px 0;
  max-height: 210px;
  overflow: auto;
  border-radius: 8px;
  background: var(--bg-input);
  border: 1px solid var(--pinpr-border);
  font-family: var(--pinpr-font-mono);
  font-size: 10.5px;
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
  display: flex;
  flex-direction: column;
}

.pinpr-diff-line {
  display: block;
  padding: 0 9px;
  white-space: pre;
  min-width: max-content;
}

.pinpr-diff-line--add {
  background: rgba(16, 185, 129, 0.16);
  color: #a7f3d0;
}

.pinpr-diff-line--del {
  background: rgba(239, 68, 68, 0.16);
  color: #fecaca;
}

.pinpr-diff-line--hunk {
  background: rgba(56, 189, 248, 0.1);
  color: #93c5fd;
  padding-top: 2px;
  padding-bottom: 2px;
}

.pinpr-diff-line--ctx {
  color: var(--pinpr-text-muted);
}

.pinpr-impact-diff-empty {
  padding: 10px;
  border-radius: 8px;
  background: var(--bg-input);
  border: 1px solid var(--pinpr-border);
  color: var(--pinpr-text-subtle);
  font-size: 11px;
  text-align: center;
}

.pinpr-impact-diff-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 2px;
}

.pinpr-impact-diff-link {
  text-decoration: none;
}

/* ==================== Drawing Annotations Overlay & Controls ==================== */

.calque-drawings-svg {
  position: fixed;
  inset: 0;
  width: 100vw;
  height: 100vh;
  pointer-events: none;
  z-index: 1;
  overflow: visible;
}

.calque-drawing-group {
  transition: opacity 150ms var(--ease-out);
}

.calque-drawing-hit {
  pointer-events: stroke;
  cursor: pointer;
}

.calque-drawing-hit--fill {
  pointer-events: all;
  cursor: pointer;
}

.calque-draw-subbar-anchor {
  position: absolute;
  bottom: calc(100% + 10px);
  left: 50%;
  transform: translateX(-50%);
  pointer-events: none;
  z-index: 15;
}

.calque-draw-subbar-anchor--below {
  top: calc(100% + 10px);
  bottom: auto;
}

.calque-draw-subbar {
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border-radius: 9999px;
  background: linear-gradient(180deg, rgba(24, 24, 28, 0.7) 0%, rgba(14, 14, 17, 0.64) 100%);
  backdrop-filter: blur(22px) saturate(185%);
  -webkit-backdrop-filter: blur(22px) saturate(185%);
  border: 1px solid rgba(255, 255, 255, 0.24);
  box-shadow:
    0 12px 32px -10px rgba(0, 0, 0, 0.44),
    0 2px 8px rgba(0, 0, 0, 0.22),
    inset 0 1px 0 rgba(255, 255, 255, 0.28),
    inset 0 -1px 0 rgba(255, 255, 255, 0.06);
  user-select: none;
  white-space: nowrap;
  transition:
    background 200ms var(--pinpr-ease-out),
    border-color 200ms var(--pinpr-ease-out),
    box-shadow 200ms var(--pinpr-ease-out),
    backdrop-filter 200ms var(--pinpr-ease-out),
    -webkit-backdrop-filter 200ms var(--pinpr-ease-out);
}

@media (hover: hover) and (pointer: fine) {
  .calque-draw-subbar:hover {
    background: linear-gradient(180deg, rgba(22, 22, 25, 0.94) 0%, rgba(14, 14, 16, 0.96) 100%);
    backdrop-filter: blur(14px) saturate(125%);
    -webkit-backdrop-filter: blur(14px) saturate(125%);
    border-color: rgba(255, 255, 255, 0.16);
    box-shadow: var(--pinpr-shadow-floating);
  }
}

.calque-draw-group {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.calque-draw-swatches {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 0 4px;
}

.calque-draw-sep {
  width: 1px;
  height: 18px;
  background: var(--border-subtle);
  margin: 0 4px;
  flex-shrink: 0;
}

.calque-shape-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 8px;
  color: var(--text-secondary);
  transition: background-color 140ms var(--ease-out), color 140ms var(--ease-out), transform 120ms var(--ease-out);
}

.calque-shape-btn:active {
  transform: scale(0.97);
}

@media (hover: hover) and (pointer: fine) {
  .calque-shape-btn:hover {
    background: var(--pinpr-surface-hover);
    color: var(--text-primary);
  }
}

.calque-shape-btn--active {
  background: rgba(255, 255, 255, 0.12);
  color: var(--text-primary);
  box-shadow: inset 0 0 0 1px var(--border-strong);
}

.calque-swatch {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border-radius: 9999px;
  border: 1px solid rgba(255, 255, 255, 0.24);
  box-shadow: inset 0 0 0 0.5px rgba(0, 0, 0, 0.35);
  flex-shrink: 0;
  transition: transform 130ms var(--ease-out), box-shadow 130ms var(--ease-out), border-color 130ms var(--ease-out);
}

.calque-swatch:active {
  transform: scale(0.97);
}

@media (hover: hover) and (pointer: fine) {
  .calque-swatch:hover {
    transform: scale(1.12);
  }
}

.calque-swatch--active {
  border-color: #ffffff;
  box-shadow: 0 0 0 2px var(--bg-card), 0 0 0 3.5px #ffffff;
}

.calque-stroke-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 6px;
  color: var(--text-secondary);
  transition: background-color 140ms var(--ease-out), color 140ms var(--ease-out), transform 120ms var(--ease-out);
}

.calque-stroke-btn:active {
  transform: scale(0.97);
}

@media (hover: hover) and (pointer: fine) {
  .calque-stroke-btn:hover {
    background: var(--pinpr-surface-hover);
    color: var(--text-primary);
  }
}

.calque-stroke-btn--active {
  background: rgba(255, 255, 255, 0.12);
  color: var(--text-primary);
  box-shadow: inset 0 0 0 1px var(--border-strong);
}

.calque-stroke-bar {
  display: block;
  width: 13px;
  border-radius: 9999px;
  background: currentColor;
}

.calque-drawing-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--bg-input);
  border: 1px solid var(--border-subtle);
}

.calque-drawing-bar-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  font-weight: 600;
  color: var(--text-primary);
  flex-shrink: 0;
}

.calque-drawing-bar-dot {
  width: 7px;
  height: 7px;
  border-radius: 9999px;
  flex-shrink: 0;
  border: 1px solid rgba(255, 255, 255, 0.25);
}

.calque-drawing-bar-controls {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

/* ==================== Pending Review Batch Mode UI ==================== */

.calque-pending-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border-radius: 999px;
  background: rgba(245, 158, 11, 0.16);
  border: 1px dashed rgba(245, 158, 11, 0.55);
  color: #fcd34d;
  font-size: 11.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.calque-pending-badge--sm {
  padding: 2px 8px;
  font-size: 10.5px;
}

.calque-popover-actions-split {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.calque-btn-ghost-send {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 34px;
  padding: 0 13px;
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid var(--border-subtle);
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  transition: background-color 140ms var(--ease-out), border-color 140ms var(--ease-out), color 140ms var(--ease-out), transform 120ms var(--ease-out);
}

.calque-btn-ghost-send:active:not(:disabled) {
  transform: scale(0.97);
}

@media (hover: hover) and (pointer: fine) {
  .calque-btn-ghost-send:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.1);
    border-color: var(--border-strong);
    color: var(--text-primary);
  }
}

.calque-pending-hint-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 12px;
  border-radius: 9px;
  background: rgba(245, 158, 11, 0.08);
  border: 1px solid rgba(245, 158, 11, 0.22);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  color: var(--text-secondary);
}

.calque-pending-hint-link {
  color: #fcd34d;
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
  transition: color 140ms var(--ease-out), transform 120ms var(--ease-out);
}

.calque-pending-hint-link:active {
  transform: scale(0.97);
}

@media (hover: hover) and (pointer: fine) {
  .calque-pending-hint-link:hover {
    color: #fef3c7;
    text-decoration: underline;
  }
}

/* Toolbar Review Batch Trigger Button */

.calque-review-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  border-radius: 999px;
  background: rgba(245, 158, 11, 0.24);
  border: 1px solid rgba(251, 191, 36, 0.5);
  box-shadow: inset 0 1px 0 rgba(254, 243, 199, 0.2);
  color: #fef3c7;
  font-size: 11.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  transition: background-color 140ms var(--ease-out), border-color 140ms var(--ease-out), color 140ms var(--ease-out), transform 120ms var(--ease-out);
}

.calque-review-btn:active:not(:disabled) {
  transform: scale(0.97);
}

.calque-review-btn--open {
  background: rgba(245, 158, 11, 0.26);
  border-color: rgba(245, 158, 11, 0.65);
  color: #fef3c7;
}

@media (hover: hover) and (pointer: fine) {
  .calque-review-btn:hover {
    background: rgba(245, 158, 11, 0.25);
    border-color: rgba(245, 158, 11, 0.62);
    color: #fef3c7;
  }
}

.calque-review-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 17px;
  height: 17px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--pinpr-amber);
  color: #141007;
  font-family: var(--pinpr-font-mono);
  font-size: 10px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  line-height: 1;
}

/* Floating Submit Review Sheet */

.calque-review-sheet-anchor {
  position: absolute;
  bottom: calc(100% + 10px);
  left: 50%;
  transform: translateX(-50%);
  pointer-events: none;
  z-index: 16;
}

.calque-review-sheet-anchor--below {
  top: calc(100% + 10px);
  bottom: auto;
}

.calque-review-sheet {
  pointer-events: auto;
  width: 392px;
  max-width: calc(100vw - 24px);
  border-radius: 13px;
  background: #111111;
  border: 1px solid rgba(255, 255, 255, 0.12);
  box-shadow: var(--pinpr-shadow-card);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  user-select: none;
}

.calque-review-sheet-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 13px 16px;
  border-bottom: 1px solid var(--border-subtle);
  background: rgba(255, 255, 255, 0.02);
}

.calque-review-sheet-title-wrap {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.calque-review-sheet-title {
  font-size: 12.5px;
  font-weight: 700;
  letter-spacing: -0.01em;
  color: var(--text-primary);
}

.calque-review-count-pill {
  display: inline-flex;
  align-items: center;
  height: 19px;
  padding: 0 7px;
  border-radius: 999px;
  background: rgba(245, 158, 11, 0.16);
  border: 1px solid rgba(245, 158, 11, 0.36);
  color: #fcd34d;
  font-family: var(--pinpr-font-mono);
  font-size: 10px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.calque-review-list {
  max-height: 240px;
  overflow-y: auto;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.calque-review-item {
  position: relative;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.025);
  border: 1px solid transparent;
  cursor: pointer;
  transition: background-color 140ms var(--ease-out), border-color 140ms var(--ease-out);
}

@media (hover: hover) and (pointer: fine) {
  .calque-review-item:hover {
    background: rgba(255, 255, 255, 0.06);
    border-color: var(--border-subtle);
  }
}

.calque-review-item-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.calque-review-item-meta {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}

.calque-cat-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  flex-shrink: 0;
}

.calque-cat-dot--design {
  background: var(--pinpr-purple);
}

.calque-cat-dot--motion {
  background: var(--pinpr-amber);
}

.calque-cat-dot--copy {
  background: var(--pinpr-sky);
}

.calque-cat-dot--bug {
  background: var(--pinpr-red);
}

.calque-cat-dot--question {
  background: #d4d4d8;
}

.calque-review-route {
  display: inline-flex;
  align-items: center;
  max-width: 150px;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid var(--border-subtle);
  font-family: var(--pinpr-font-mono);
  font-size: 9.5px;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.calque-review-shape-chip {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid var(--border-subtle);
  font-size: 9.5px;
  color: var(--text-secondary);
  flex-shrink: 0;
}

.calque-review-snippet {
  font-size: 12px;
  line-height: 1.38;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.calque-review-row-actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
  opacity: 0.45;
  transition: opacity 140ms var(--ease-out);
}

.calque-review-item:focus-within .calque-review-row-actions {
  opacity: 1;
}

@media (hover: hover) and (pointer: fine) {
  .calque-review-item:hover .calque-review-row-actions {
    opacity: 1;
  }
}

.calque-review-row-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 6px;
  color: var(--text-secondary);
  transition: background-color 140ms var(--ease-out), color 140ms var(--ease-out), transform 120ms var(--ease-out);
}

.calque-review-row-btn:active:not(:disabled) {
  transform: scale(0.97);
}

@media (hover: hover) and (pointer: fine) {
  .calque-review-row-btn:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.1);
    color: var(--text-primary);
  }

  .calque-review-row-btn--danger:hover:not(:disabled) {
    background: var(--pinpr-red-soft);
    color: #fca5a5;
  }
}

.calque-review-item--error {
  border-color: rgba(239, 68, 68, 0.42);
  background: rgba(239, 68, 68, 0.08);
}

.calque-review-item-error {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-top: 2px;
  font-size: 11px;
  line-height: 1.35;
  color: #fca5a5;
}

.calque-review-error-banner {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 9px 11px;
  margin-bottom: 10px;
  border-radius: 9px;
  background: rgba(239, 68, 68, 0.13);
  border: 1px solid rgba(239, 68, 68, 0.42);
  color: #fecaca;
  font-size: 11.5px;
  line-height: 1.4;
}

.calque-review-error-text {
  flex: 1;
  min-width: 0;
  word-break: break-word;
}

.calque-review-error-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 5px;
  color: #fca5a5;
  flex-shrink: 0;
  transition: background-color 140ms var(--ease-out), color 140ms var(--ease-out);
}

@media (hover: hover) and (pointer: fine) {
  .calque-review-error-close:hover {
    background: rgba(239, 68, 68, 0.24);
    color: #ffffff;
  }
}

.calque-review-summary-wrap {
  padding: 10px 14px;
  border-top: 1px solid var(--border-subtle);
}

.calque-review-textarea {
  width: 100%;
  min-height: 58px;
  max-height: 120px;
  resize: vertical;
  padding: 10px 12px;
  border-radius: 9px;
  background: var(--bg-input);
  border: 1px solid var(--border-subtle);
  color: var(--text-primary);
  font-size: 12.5px;
  line-height: 1.45;
  outline: none;
  user-select: text;
  transition: border-color 150ms var(--ease-out), box-shadow 150ms var(--ease-out);
}

.calque-review-textarea:focus {
  border-color: var(--border-strong);
  box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.08);
}

.calque-review-textarea::placeholder {
  color: var(--text-muted);
}

.calque-review-sheet-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 14px;
  border-top: 1px solid var(--border-subtle);
  background: rgba(255, 255, 255, 0.015);
}

.calque-review-discard-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 32px;
  padding: 0 11px;
  border-radius: 8px;
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 600;
  transition: background-color 140ms var(--ease-out), color 140ms var(--ease-out), border-color 140ms var(--ease-out), transform 120ms var(--ease-out);
}

.calque-review-discard-btn:active:not(:disabled) {
  transform: scale(0.97);
}

.calque-review-discard-btn--confirm {
  background: var(--pinpr-red-soft);
  border: 1px solid rgba(239, 68, 68, 0.45);
  color: #fca5a5;
}

@media (hover: hover) and (pointer: fine) {
  .calque-review-discard-btn:hover:not(:disabled) {
    background: var(--pinpr-red-soft);
    color: #fca5a5;
  }

  .calque-review-discard-btn--confirm:hover:not(:disabled) {
    background: rgba(239, 68, 68, 0.3);
    color: #ffffff;
  }
}

.calque-submit-review-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 34px;
  padding: 0 14px;
  border-radius: 9px;
  background: #f5f5f5;
  color: #0a0a0a;
  font-size: 12.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.4);
  transition: background-color 140ms var(--ease-out), transform 120ms var(--ease-out);
}

.calque-submit-review-btn:active:not(:disabled) {
  transform: scale(0.97);
}

@media (hover: hover) and (pointer: fine) {
  .calque-submit-review-btn:hover:not(:disabled) {
    background: #ffffff;
  }
}

/* Inbox Drawer Pending Batch Extensions */

.pinpr-drawer-tabs--5 {
  display: flex;
  align-items: center;
  gap: 2px;
}

.pinpr-drawer-tabs--5 .pinpr-drawer-tab {
  flex: 1 1 auto;
  min-width: 0;
  padding: 0 4px;
  font-size: 10px;
}

.calque-pending-tab-dot {
  display: inline-block;
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--pinpr-amber);
  flex-shrink: 0;
  margin-right: 3px;
  vertical-align: middle;
}

.calque-drawer-pending-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 9px;
  background: rgba(245, 158, 11, 0.1);
  border: 1px solid rgba(245, 158, 11, 0.3);
}

.calque-drawer-pending-bar-text {
  font-size: 11.5px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  color: #fde68a;
  min-width: 0;
}

.pinpr-drawer-item--pending {
  border-style: dashed;
  border-color: rgba(245, 158, 11, 0.38);
  background: rgba(245, 158, 11, 0.045);
}

.pinpr-drawer-status-dot--pending {
  background: var(--pinpr-amber);
  box-shadow: 0 0 6px rgba(245, 158, 11, 0.6);
}

.calque-drawer-pending-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

/* ==================== Optional BYOK AI Helpers ==================== */

.pinpr-ai-strip {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-top: -2px;
}

.pinpr-ai-strip-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.pinpr-ai-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 9px;
  border-radius: 7px;
  border: 1px solid var(--pinpr-border-strong);
  background: rgba(255, 255, 255, 0.04);
  color: var(--pinpr-text);
  font-size: 11px;
  font-weight: 550;
  cursor: pointer;
  transition: background 140ms var(--pinpr-ease-out), border-color 140ms var(--pinpr-ease-out), color 140ms var(--pinpr-ease-out);
}

.pinpr-ai-btn:hover:not(:disabled) {
  background: var(--pinpr-accent-soft);
  border-color: rgba(250, 82, 15, 0.45);
  color: #fff;
}

.pinpr-ai-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.pinpr-ai-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border-radius: 6px;
  border: 1px solid var(--pinpr-border);
  background: transparent;
  color: var(--pinpr-text-muted);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  transition: background 140ms var(--pinpr-ease-out), color 140ms var(--pinpr-ease-out), border-color 140ms var(--pinpr-ease-out);
}

.pinpr-ai-chip:hover {
  background: var(--pinpr-surface-hover);
  color: var(--pinpr-text);
  border-color: var(--pinpr-border-strong);
}

.pinpr-ai-chip--accent {
  border-color: rgba(250, 82, 15, 0.4);
  background: rgba(250, 82, 15, 0.1);
  color: #ffd3c2;
}

.pinpr-ai-chip--accent:hover {
  background: rgba(250, 82, 15, 0.18);
  color: #fff;
}

.pinpr-ai-cat-suggest {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.pinpr-ai-chip-dismiss {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--pinpr-text-subtle);
  cursor: pointer;
}

.pinpr-ai-chip-dismiss:hover {
  background: var(--pinpr-surface-hover);
  color: var(--pinpr-text);
}

.pinpr-ai-error {
  font-size: 11px;
  line-height: 1.4;
  color: #fca5a5;
  background: rgba(239, 68, 68, 0.1);
  border: 1px solid rgba(239, 68, 68, 0.28);
  border-radius: 7px;
  padding: 5px 8px;
}

/* ==================== AI PR Review Guide (Diff Lens) ==================== */

.pinpr-guide-section {
  padding-bottom: 10px;
  border-bottom: 1px solid var(--pinpr-border);
}

.pinpr-guide-generate-btn {
  width: 100%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 7px 10px;
  border-radius: 8px;
  border: 1px solid var(--pinpr-border-strong);
  background: rgba(255, 255, 255, 0.04);
  color: var(--pinpr-text);
  font-size: 11.5px;
  font-weight: 550;
  cursor: pointer;
  transition: background 140ms var(--pinpr-ease-out), border-color 140ms var(--pinpr-ease-out);
}

.pinpr-guide-generate-btn:hover {
  background: var(--pinpr-accent-soft);
  border-color: rgba(250, 82, 15, 0.48);
}

.pinpr-guide-loading {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 8px 10px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.03);
  border: 1px solid var(--pinpr-border);
  color: var(--pinpr-text-muted);
  font-size: 11.5px;
}

.pinpr-guide-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 9px;
  border-radius: 8px;
  background: rgba(239, 68, 68, 0.1);
  border: 1px solid rgba(239, 68, 68, 0.3);
  color: #fca5a5;
  font-size: 11px;
}

.pinpr-guide-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.pinpr-guide-summary {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.45;
  color: var(--pinpr-text-muted);
}

.pinpr-guide-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.pinpr-guide-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 7px 8px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.025);
  border: 1px solid var(--pinpr-border);
  transition: opacity 150ms var(--pinpr-ease-out), border-color 150ms var(--pinpr-ease-out);
}

.pinpr-guide-item--checked {
  opacity: 0.52;
}

.pinpr-guide-item--checked .pinpr-guide-item-title {
  text-decoration: line-through;
}

.pinpr-guide-check {
  flex-shrink: 0;
  margin-top: 2px;
  width: 14px;
  height: 14px;
  border-radius: 4px;
  border: 1px solid var(--pinpr-border-strong);
  background: transparent;
  color: #fff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  cursor: pointer;
}

.pinpr-guide-item--checked .pinpr-guide-check {
  background: var(--pinpr-accent);
  border-color: var(--pinpr-accent);
}

.pinpr-guide-item-content {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.pinpr-guide-item-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 6px;
}

.pinpr-guide-item-title {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--pinpr-text);
  line-height: 1.35;
}

.pinpr-guide-focus {
  flex-shrink: 0;
  font-size: 9.5px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  padding: 1px 5px;
  border-radius: 4px;
  border: 1px solid var(--pinpr-border);
  color: var(--pinpr-text-muted);
  background: rgba(255, 255, 255, 0.03);
}

.pinpr-guide-focus--motion {
  color: #fcd34d;
  border-color: rgba(245, 158, 11, 0.35);
}

.pinpr-guide-focus--a11y {
  color: #93c5fd;
  border-color: rgba(59, 130, 246, 0.35);
}

.pinpr-guide-focus--copy {
  color: #c4b5fd;
  border-color: rgba(168, 85, 247, 0.35);
}

.pinpr-guide-item-detail {
  font-size: 11px;
  line-height: 1.4;
  color: var(--pinpr-text-muted);
}

.pinpr-guide-item-links {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 2px;
}

.pinpr-guide-link-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px;
  border-radius: 5px;
  border: 1px solid var(--pinpr-border);
  background: rgba(255, 255, 255, 0.03);
  color: var(--pinpr-text-muted);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10px;
  cursor: pointer;
}

.pinpr-guide-link-chip:hover:not(:disabled) {
  background: var(--pinpr-surface-hover);
  color: var(--pinpr-text);
  border-color: var(--pinpr-border-strong);
}

.pinpr-guide-link-chip:disabled {
  opacity: 0.65;
  cursor: default;
}

.pinpr-guide-link-chip--focus {
  border-color: rgba(250, 82, 15, 0.38);
  color: #ffd3c2;
}

/* ==================== Error Boundary Fallback ==================== */

.pinpr-error-fallback {
  position: fixed;
  right: 16px;
  bottom: 16px;
  z-index: 2147483647;
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 9px 12px;
  border-radius: 10px;
  background: var(--pinpr-bg);
  border: 1px solid rgba(239, 68, 68, 0.45);
  box-shadow: var(--pinpr-shadow-floating);
  color: var(--pinpr-text);
  font-size: 12px;
}

@media (prefers-reduced-motion: reduce) {
  .pinpr-root *,
  .pinpr-root *::before,
  .pinpr-root *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
  }

  .pinpr-pin-pulse,
  .pinpr-banner-dot,
  .pinpr-status-dot--syncing,
  .pinpr-replay-box::after,
  .pinpr-impact-skeleton {
    animation: none !important;
  }

  .pinpr-root .pinpr-spin {
    animation: pinpr-spin 2.4s linear infinite !important;
  }
}
`;
