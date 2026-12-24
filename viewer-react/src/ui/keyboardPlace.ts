import { flushSync } from 'react-dom';
import type { MouseEvent } from 'react';

/** What somebody types in. */
export const FIELD = 'textarea, select, [contenteditable="true"], input:not([type="checkbox"], [type="radio"], [type="range"])';

/**
 * Puts more rows into a list. For somebody with a keyboard the next one is the new row beside `last`:
 * the button that was pressed may be gone, or below all of them.
 */
export function showRows({ detail }: MouseEvent, show: () => void, last: Element | null | undefined,
  side: 'nextElementSibling' | 'previousElementSibling' = 'nextElementSibling'): void {
  flushSync(show);
  if (!detail) (last?.[side] as HTMLElement | null | undefined)?.focus();
}

// Whoever clicks goes on with the mouse, and would find the space bar pressing a button instead of playing.
let mouse = false;
/** Whether the mouse was used last, and neither the keyboard nor a finger. */
export const byMouse = () => mouse;

/**
 * Keeps the place of somebody who uses the keyboard or a screen reader. When what they were on leaves
 * the page, because a panel closed or a row was removed, the browser starts again at the top. This
 * goes back to the last control before it that is still there: mostly the one that opened the panel,
 * or the row above.
 */
export function keepKeyboardPlace(): () => void {
  /** Where the focus was, the latest last. */
  let been: HTMLElement[] = [];
  // Whoever taps looks at the spot under the finger, and must not be taken away from it.
  let touch = false;
  const pointer = (event: PointerEvent) => {
    mouse = event.pointerType === 'mouse';
    touch = event.pointerType === 'touch';
    // The next key is for the map, and not for what had the focus before the click.
    if (mouse) been = [];
  };
  const key = () => { mouse = touch = false; };
  const focus = ({ target }: FocusEvent) => {
    if (target instanceof HTMLElement) been = [...been.filter((el) => el !== target && el.isConnected), target].slice(-30);
  };
  const lost = () => !mouse && document.activeElement === document.body && been.length > 0 &&
    !been[been.length - 1].isConnected;
  const goBack = () => {
    if (!lost()) return;
    for (const el of [...been].reverse()) {
      // A field would open the keyboard of a phone.
      if (!el.isConnected || el.matches(FIELD)) continue;
      el.focus({ preventScroll: touch });
      if (document.activeElement === el) return;
    }
    been = [];
  };
  // What closes a panel may have another place for the focus, and says so in the next frame at the latest.
  const watch = new MutationObserver(() => { if (lost()) requestAnimationFrame(goBack); });
  watch.observe(document.body, { childList: true, subtree: true });
  document.addEventListener('pointerdown', pointer, true);
  document.addEventListener('keydown', key, true);
  document.addEventListener('focusin', focus);
  return () => {
    watch.disconnect();
    document.removeEventListener('pointerdown', pointer, true);
    document.removeEventListener('keydown', key, true);
    document.removeEventListener('focusin', focus);
  };
}
