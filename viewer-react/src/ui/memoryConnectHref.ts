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

  if (memory.origin !== current.origin && /^\/memory(?:\/|$)/.test(memory.pathname)) {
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
  next.searchParams.delete('token');
  next.searchParams.delete('apiKey');
  next.searchParams.delete('story');
  return next.href;
}
