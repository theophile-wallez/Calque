import { PINPR_HOST_ID, isInsidePinPrUi } from './anchor';

const TRANSIENT_EVENTS = [
  'blur',
  'focusout',
  'pointerout',
  'mouseleave',
  'mouseout',
  'pointerdown',
  'mousedown',
  'click',
  'keydown',
] as const;

function isEventInsidePinPr(event: Event): boolean {
  if (typeof event.composedPath === 'function') {
    const path = event.composedPath();
    if (path.length > 0) {
      for (let i = 0; i < path.length; i++) {
        const target = path[i];
        if (
          target instanceof Element &&
          (target.id === PINPR_HOST_ID || target.hasAttribute('data-pinpr-ui'))
        ) {
          return true;
        }
      }
      return false;
    }
  }

  if (event.target instanceof Node && isInsidePinPrUi(event.target)) {
    return true;
  }

  return false;
}

const POINTER_CLICK_EVENTS = new Set(['pointerdown', 'mousedown', 'click']);

/**
 * Intercepts transient-closing browser events (`blur`, `focusout`, `mouseleave`,
 * `mouseout`, `pointerout`, outside clicks, and `Escape`) in capture phase so
 * open dropdowns, Radix/HeadlessUI popovers, and tooltips remain frozen open
 * while the reviewer inspects or places pins.
 */
export class FreezeController {
  private frozen = false;
  private readonly listeners = new Set<(frozen: boolean) => void>();
  private readonly handleWindowCapture: (event: Event) => void;
  private readonly handleDocumentCapture: (event: Event) => void;

  constructor() {
    this.handleWindowCapture = (event: Event) => {
      if (!this.frozen) return;

      // Never interfere with PinPR's own UI inside `#pinpr-extension-root`.
      if (isEventInsidePinPr(event)) return;

      if (event.type === 'keydown') {
        const key = (event as KeyboardEvent).key;
        if (key !== 'Escape') return;
      }

      // For pointer/click events on window capture, use stopPropagation() so a
      // pin-picker listener on window capture can still observe the click while
      // preventing propagation to document, host targets, and bubble listeners.
      if (POINTER_CLICK_EVENTS.has(event.type)) {
        event.stopPropagation();
      } else {
        event.stopImmediatePropagation();
      }

      if (event.cancelable) {
        event.preventDefault();
      }
    };

    this.handleDocumentCapture = (event: Event) => {
      if (!this.frozen) return;

      // Never interfere with PinPR's own UI inside `#pinpr-extension-root`.
      if (isEventInsidePinPr(event)) return;

      if (event.type === 'keydown') {
        const key = (event as KeyboardEvent).key;
        if (key !== 'Escape') return;
      }

      event.stopImmediatePropagation();
      if (event.cancelable) {
        event.preventDefault();
      }
    };
  }

  isFrozen(): boolean {
    return this.frozen;
  }

  enable(): void {
    if (this.frozen) return;
    this.frozen = true;

    for (const type of TRANSIENT_EVENTS) {
      window.addEventListener(type, this.handleWindowCapture, { capture: true });
      document.addEventListener(type, this.handleDocumentCapture, { capture: true });
    }

    this.emitChange();
  }

  disable(): void {
    if (!this.frozen) return;
    this.frozen = false;

    for (const type of TRANSIENT_EVENTS) {
      window.removeEventListener(type, this.handleWindowCapture, { capture: true });
      document.removeEventListener(type, this.handleDocumentCapture, { capture: true });
    }

    this.emitChange();
  }

  toggle(): boolean {
    if (this.frozen) {
      this.disable();
    } else {
      this.enable();
    }
    return this.frozen;
  }

  onChange(cb: (frozen: boolean) => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  private emitChange(): void {
    for (const cb of this.listeners) {
      try {
        cb(this.frozen);
      } catch {
        // Isolate subscriber errors
      }
    }
  }
}
