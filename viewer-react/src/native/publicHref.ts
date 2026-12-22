/** Hosted Atlas: the same viewer, at an address anyone can open. */
export const HOSTED_ATLAS = 'https://atlas.ci.computer';

/**
 * The address to use in a link that leaves this device.
 *
 * The native shells serve the bundle from an address that exists only on the
 * device: `capacitor://localhost` (iOS), `https://localhost` (Android),
 * `tauri://localhost` (macOS and Linux) and `http://tauri.localhost` (Windows).
 * A link to one of those opens nothing for whoever receives it, so it is moved
 * to hosted Atlas with its path and query kept. Any other address is returned
 * as it is.
 */
export function publicHref(href: string): string {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return href;
  }
  if (!isShellAddress(url)) return href;
  return new URL(url.pathname + url.search + url.hash, HOSTED_ATLAS).toString();
}

/**
 * The href of one of Atlas's own pages that opens beside the app, such as the map credits. The
 * apps have no second window: the phones would open nothing or replace the app with the page. So
 * there it opens from hosted Atlas, in the browser.
 */
export function ownPageHref(path: string, base = globalThis.location?.href ?? ''): string {
  if (!base) return path;
  const href = new URL(path, base).href;
  const open = publicHref(href);
  return open === href ? path : open;
}

function isShellAddress(url: URL): boolean {
  if (url.protocol === 'capacitor:' || url.protocol === 'tauri:') return true;
  if (url.hostname === 'tauri.localhost') return true;
  return url.protocol === 'https:' && url.host === 'localhost';
}
