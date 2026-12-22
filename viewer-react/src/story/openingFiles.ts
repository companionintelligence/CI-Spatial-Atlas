/**
 * A mark in storage, there while the files that someone added go on the map.
 *
 * A file can be too much for a device. A page that runs out of memory ends without a word: iOS
 * loads it again, which would end the same way over and over, and Android closes the app. The next
 * page finds the mark, and asks before it opens the files again (ui/AppStopped.tsx).
 */
import { isInstalledApp } from '../native/bridge.js';

const MARK = 'atlas.opening-files';

/** How long a page must last with the files on the map before the mark goes. */
const LASTS_SECONDS = 10;

/** Another tab of a browser must not take the mark for its own. An app starts with nothing in sessionStorage. */
const storage = (): Storage => (isInstalledApp() ? localStorage : sessionStorage);

let open = false;
let timer: ReturnType<typeof setInterval> | undefined;

/** Call before the files are read, and before one that was added is kept. */
export function openingFiles(): void {
  open = true;
  try {
    storage().setItem(MARK, '1');
  } catch {
    return;
  }
  // Counted in ticks, because a page that is busy with a large file stands still.
  let seconds = LASTS_SECONDS;
  clearInterval(timer);
  timer = setInterval(() => { if (!--seconds) filesOpened(); }, 1000);
  globalThis.document?.addEventListener('visibilitychange', left);
}

/** Somebody who leaves can end the page too. */
const left = () => { if (document.visibilityState === 'hidden') filesOpened(); };

/** Take the mark away. */
export function filesOpened(): void {
  clearInterval(timer);
  try {
    storage().removeItem(MARK);
  } catch {
    // Storage is refused, so there is no mark.
  }
}

/** Whether the last page ended while it opened the files. */
export function endedOpeningFiles(): boolean {
  try {
    return storage().getItem(MARK) !== null;
  } catch {
    return false;
  }
}

/** Whether the added files may be what stopped Atlas: they are on the map, or ended the last page. */
export const filesMayBeWhy = (): boolean => open || endedOpeningFiles();
