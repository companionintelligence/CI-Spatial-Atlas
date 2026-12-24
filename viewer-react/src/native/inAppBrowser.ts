/**
 * A browser that opens over the phone app, for pages Atlas sends people to and gets them back from,
 * such as approving a connection. Sending them out to Safari or Chrome instead leaves them there.
 */
import { nativePlugin } from './bridge.js';

/** The slice of @capacitor/browser the viewer calls. */
interface CapBrowser {
  open(options: { url: string }): Promise<void>;
  close(): Promise<void>;
}

const browser = () => nativePlugin<CapBrowser>('Browser');

/** Open `url` over the app. False where there is no such browser, so the caller can use a link. */
export async function openInAppBrowser(url: string): Promise<boolean> {
  const plugin = browser();
  if (!plugin) return false;
  try {
    await plugin.open({ url });
    return true;
  } catch {
    return false;
  }
}

/** Close it again. Nothing happens where it is not open, or cannot be closed from the app. */
export async function closeInAppBrowser(): Promise<void> {
  try {
    await browser()?.close();
  } catch {
    // Already closed by the person, or a system that leaves closing to them.
  }
}
