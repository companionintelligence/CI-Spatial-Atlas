import { byTouch } from './touch.js';

/**
 * On a phone the keyboard covers what a form answers: "Signing in…", a wrong password, the places
 * found. So a form that is sent closes it. One that the browser finds incomplete is not sent, and
 * its field keeps the keyboard.
 */
export function closeKeyboardWhenSent(): void {
  document.addEventListener('submit', () => {
    if (byTouch()) (document.activeElement as HTMLElement | null)?.blur();
  });
}
