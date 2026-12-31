import { fingerprint } from '../story/fingerprint.js';

/** A sign-in that names nobody: an API key, or the session that a browser keeps for a server. */
export const UNNAMED = 'unnamed';

/**
 * The account that a token names, as storage keys have it. Atlas reads the name without checking it: it only says
 * where on this device to look, and opens nothing.
 */
export function accountIn(token: string): string {
  try {
    const { sub } = JSON.parse(atob(token.split('.')[1]!.replaceAll('-', '+').replaceAll('_', '/'))) as { sub?: unknown };
    return typeof sub === 'string' && sub ? fingerprint(sub) : UNNAMED;
  } catch {
    return UNNAMED;
  }
}
