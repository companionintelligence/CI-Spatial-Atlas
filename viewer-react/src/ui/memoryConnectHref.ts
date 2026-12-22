import { safeServiceUrl } from '../discovery/companion.js';

/**
 * Normalize a pasted Memory app page or API base. A copied hosted page may
 * contain its harmless view filter; no credential, fragment, or other query
 * reaches Atlas's shareable address bar.
 */
export function memoryAddressFromInput(currentHref: string, address: string): string | null {
  let memory: URL;
  let current: URL;
  try {
    if (address.length > 2048 || address.includes('#')) return null;
    const safe = safeServiceUrl(address);
    if (!safe) return null;
    memory = new URL(safe);
    current = new URL(currentHref);
  } catch {
    return null;
  }

  // Marketplace serves the Memory UI at the app root too. A standalone
  // GraphQL server still uses its original root without the /api prefix.
  const hostedRoot = memory.pathname === '/' && /^ci-memory(?:-[a-z0-9-]+)?\.ci0\.pw$/.test(memory.hostname);
  if (memory.origin !== current.origin && (hostedRoot || /^\/memory(?:\/|$)/.test(memory.pathname))) {
    if ([...memory.searchParams.keys()].some((key) => key !== 'view')) return null;
    memory.pathname = '/api';
    memory.search = '';
  } else if (memory.search) {
    return null;
  }
  return memory.href;
}

/** Connect to a sanitized address without carrying credentials from a prior Memory. */
export function memoryConnectHref(currentHref: string, address: string): string | null {
  const memory = memoryAddressFromInput(currentHref, address);
  if (!memory) return null;
  const next = new URL(currentHref);
  next.searchParams.set('memory', memory);
  for (const key of ['story', 'token', 'apiKey', 'code', 'state', 'xrVisit', 'xrReturn', 't']) next.searchParams.delete(key);
  next.hash = '';
  return next.href;
}

/** Only Portal can resolve a history grant. Do not carry over sample camera
 * positions, local XR handoffs, or authentication from another source. Keep
 * explicit history filters, including a person's date range and item limit. */
export function historyConnectHref(currentHref: string): string {
  const next = new URL(currentHref);
  for (const key of ['memory', 'story', 'token', 'apiKey', 'code', 'state', 'xrVisit', 'xrReturn', 't']) {
    next.searchParams.delete(key);
  }
  if (next.searchParams.get('view') !== 'ar') next.searchParams.delete('view');
  next.hash = '';
  return next.href;
}

/** Only the hostname is useful in a sign-in prompt. Never display credentials,
 * query strings or internal API paths that came from an address-bar link. */
export function memoryHost(address: string): string {
  try { return new URL(address, window.location.href).host; }
  catch { return 'your Memory server'; }
}

/** A settings page of the Memory itself, or null for an address without one, such as a dev proxy. */
export function memorySettingsHref(address: string, page: 'account' | 'api-keys'): string | null {
  try { return new URL(`/settings/${page}`, new URL(address)).href; }
  catch { return null; }
}
