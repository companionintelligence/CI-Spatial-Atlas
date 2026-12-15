import { safeServiceUrl } from '../discovery/companion.js';

/** A safe API address from a pasted Memory app URL or an explicit API base. */
export function memoryAddressFromInput(currentHref: string, address: string): string | null {
  let memory: URL;
  let current: URL;

  try {
    if (address.includes('#')) return null;
    const safe = safeServiceUrl(address);
    if (!safe) return null;
    memory = new URL(safe);
    current = new URL(currentHref);
  } catch {
    return null;
  }

  // A person's copied URL is usually the Memory app's /memory?view=list page.
  // Its gateway exposes the API at /api/graphql. Drop the UI-only view filter;
  // reject every other query parameter so a credential is never copied into
  // Atlas's shareable ?memory= address.
  if (memory.origin !== current.origin && /^\/memory(?:\/|$)/.test(memory.pathname)) {
    if ([...memory.searchParams.keys()].some((key) => key !== 'view')) return null;
    memory.pathname = '/api';
    memory.search = '';
  } else if (memory.search) {
    return null;
  }

  return memory.href;
}

/** The current viewer page with a sanitized ?memory= address. */
export function memoryConnectHref(currentHref: string, address: string): string | null {
  const memory = memoryAddressFromInput(currentHref, address);
  if (!memory) return null;
  const next = new URL(currentHref);

  next.searchParams.set('memory', memory);

  return next.href;
}
