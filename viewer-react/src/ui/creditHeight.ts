import type { Viewer } from 'cesium';

/**
 * Map credits are a licence term, and on a phone they wrap onto more lines. Measure them, so that
 * the time bar and the slideshow controls sit above every line (`--atlas-deck-bottom`).
 */
export function watchCreditHeight(viewer: Viewer | null): (() => void) | undefined {
  if (!viewer || viewer.isDestroyed() || typeof ResizeObserver === 'undefined') return undefined;
  const credits = viewer.creditDisplay.container;
  const app = credits.closest<HTMLElement>('.atlas-app');
  if (!app) return undefined;
  const observer = new ResizeObserver(([entry]) => {
    if (!entry) return;
    const height = Math.max(26, Math.ceil(entry.contentRect.height));
    app.style.setProperty('--atlas-credit-height', `${height}px`);
  });
  observer.observe(credits);
  return () => {
    observer.disconnect();
    app.style.removeProperty('--atlas-credit-height');
  };
}
