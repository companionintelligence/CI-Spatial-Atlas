/**
 * What somebody chose to share near their home and work after all, kept on this device with their
 * scrapbook, so that the same stops are not left out of every download again.
 *
 * The keys are those of `LeftOut`: a stop's scene id, a photo's or pin's id, or `<route id>@home`.
 */
import { useCallback, useEffect, useState } from 'react';

export const putBackKeyFor = (scope: string | null) => `atlas.putBack.v1:${scope}`;
/** Far more than anybody puts back. What is older goes first. */
const MOST = 1000;

export function readPutBack(scope: string | null): string[] {
  if (!scope) return [];
  try {
    const value: unknown = JSON.parse(localStorage.getItem(putBackKeyFor(scope)) ?? '[]');
    return Array.isArray(value) ? [...new Set(value.filter((key): key is string => typeof key === 'string'))] : [];
  } catch {
    return [];
  }
}

function write(scope: string | null, keys: readonly string[]): void {
  if (!scope) return;
  try {
    if (keys.length) localStorage.setItem(putBackKeyFor(scope), JSON.stringify(keys));
    else localStorage.removeItem(putBackKeyFor(scope));
  } catch { /* A full or refused storage: the choice holds until the page closes. */ }
}

/** The keys put back for this scrapbook and the ways to add and take away some. */
export function usePutBack(scope: string | null): {
  putBack: readonly string[];
  add: (keys: readonly string[]) => void;
  remove: (keys: readonly string[]) => void;
} {
  const [state, setState] = useState(() => ({ scope, keys: readPutBack(scope) }));
  useEffect(() => {
    if (state.scope !== scope) setState({ scope, keys: readPutBack(scope) });
  }, [scope, state.scope]);
  const keys = state.scope === scope ? state.keys : readPutBack(scope);

  const change = useCallback((next: (keys: readonly string[]) => string[]) => {
    setState((now) => {
      const mine = now.scope === scope ? now.keys : readPutBack(scope);
      const changed = next(mine).slice(-MOST);
      write(scope, changed);
      return { scope, keys: changed };
    });
  }, [scope]);

  return {
    putBack: keys,
    add: useCallback((more) => change((now) => [...now.filter((key) => !more.includes(key)), ...more]), [change]),
    remove: useCallback((less) => change((now) => now.filter((key) => !less.includes(key))), [change]),
  };
}
