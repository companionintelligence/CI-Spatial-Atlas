import { FIELD } from './keyboardPlace.js';
import { byTouch } from './touch.js';

/**
 * On a phone the keyboard covers what a form answers: "Signing in…", a wrong password, the places
 * found. So a form that is sent closes it. One that the browser finds incomplete is not sent, and
 * its field keeps the keyboard. A button that has the focus by then keeps it.
 */
export function closeKeyboardWhenSent(): void {
  document.addEventListener('submit', () => {
    const field = document.activeElement as HTMLElement | null;
    if (byTouch() && field?.matches(FIELD)) field.blur();
  });
}
