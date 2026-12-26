/// <reference types="vite/client" />
// The nginx image inserts the marker and a restrictive CSP before serving any document.
// A native bundle can set the same policy at build time.
export function localOnly(): boolean {
  return /^(1|true|on|yes|enabled)$/i.test(import.meta.env.VITE_CI_LOCAL_ONLY?.trim() ?? '') ||
    (typeof document !== 'undefined' && !!document.querySelector?.('meta[name="ci-local-only"]'));
}

// The map renderer enlarges the highest installed level on closer views.
export let localMaxZoom = 14;

export async function loadMapCoverage(): Promise<void> {
  if (!localOnly()) return;
  try {
    const response = await fetch('/offline-maps/coverage', {
      credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(2000),
    });
    if (response.ok) {
      const { maxZoom } = await response.json();
      if (Number.isInteger(maxZoom) && maxZoom >= 0 && maxZoom <= 22) localMaxZoom = maxZoom;
    }
  } catch {
    // A missing pack leaves the view usable with the local source and no public fallback.
  }
}
