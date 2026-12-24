import { useEffect, useRef } from 'react';

/** What a finger can tap. Only these have a tap to lose. */
const TAPPABLE = 'button, a, summary, label, input, select, textarea, [role="button"]';

/**
 * Calls `close` when somebody presses outside a panel, and returns how to stop that.
 *
 * A mouse closes it with the press. So does a finger, except on a button: there the panel closes
 * with the tap. iPhones and iPads drop a tap when something new appears while the finger is down,
 * because they take it for a pointer passing over. Closing a panel brings the map's controls back,
 * so the button somebody tapped did nothing until they tapped it again.
 */
export function onPressOutside(inside: (target: Element) => boolean, close: () => void): () => void {
  let tap: AbortController | undefined;
  const press = (event: PointerEvent) => {
    // The last press may have slid off its button and never become a tap.
    tap?.abort();
    const target = event.target as Element;
    if (inside(target)) return;
    if (event.pointerType === 'mouse' || !target.closest?.(TAPPABLE)) return close();
    tap = new AbortController();
    window.addEventListener('click', close, { capture: true, once: true, signal: tap.signal });
  };
  window.addEventListener('pointerdown', press, { capture: true });
  return () => {
    tap?.abort();
    window.removeEventListener('pointerdown', press, { capture: true });
  };
}

/** The same for a panel that is there while `open`. */
export function usePressOutside(open: boolean, inside: (target: Element) => boolean, close: () => void): void {
  // The app may draw again between a press and its tap. That must not cancel the tap.
  const latest = useRef({ inside, close });
  latest.current = { inside, close };
  useEffect(() => {
    if (!open) return;
    return onPressOutside(target => latest.current.inside(target), () => latest.current.close());
  }, [open]);
}
