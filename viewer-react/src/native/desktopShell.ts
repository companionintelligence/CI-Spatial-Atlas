/** What the desktop app (viewer-react/desktop) adds to the viewer. */
import { isDesktopShell } from './bridge.js';

/** Tauri puts this on the page, so the web bundle never imports its package. */
interface TauriBridge {
  invoke<T>(command: string): Promise<T>;
}

/**
 * Receive the map files the system opens with Atlas. Returns the function that stops it.
 *
 * The app keeps them until the page asks, and says so when there are more. The other half is
 * viewer-react/desktop/src-tauri/src/opened_files.rs.
 */
export function onDesktopFileOpened(take: (file: File) => void): () => void {
  if (!isDesktopShell()) return () => {};
  const app = (window as unknown as { __TAURI_INTERNALS__: TauriBridge }).__TAURI_INTERNALS__;
  let live = true;
  const collect = async () => {
    while (live) {
      // A name, a line break, and the file. Nothing at all when there are no more.
      const sent = new Uint8Array(await app.invoke<ArrayBuffer>('take_opened_file'));
      const end = sent.indexOf(10);
      if (end < 0) return;
      take(new File([sent.subarray(end + 1)], new TextDecoder().decode(sent.subarray(0, end))));
    }
  };
  const start = () => { collect().catch(() => {}); };
  window.addEventListener('atlas-file-opened', start);
  start();
  return () => {
    live = false;
    window.removeEventListener('atlas-file-opened', start);
  };
}
