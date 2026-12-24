import { useCallback, useSyncExternalStore } from 'react';

/** Whether a media query matches, and again when that changes. False where there is no screen. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback((changed: () => void) => {
    if (typeof matchMedia !== 'function') return () => {};
    const media = matchMedia(query);
    media.addEventListener('change', changed);
    return () => media.removeEventListener('change', changed);
  }, [query]);
  return useSyncExternalStore(
    subscribe,
    () => typeof matchMedia === 'function' && matchMedia(query).matches,
    () => false,
  );
}
