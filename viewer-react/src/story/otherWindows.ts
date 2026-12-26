import { useEffect, useRef } from 'react';

/**
 * Reads again when another window of Atlas has written one of `keys`. Each window writes its whole list, so
 * without this the next change here would undo what was made there.
 */
export function useOtherWindows(keys: readonly string[], readAgain: () => void): void {
  const latest = useRef({ keys, readAgain });
  latest.current = { keys, readAgain };
  useEffect(() => {
    // The key is null when a window cleared everything.
    const written = ({ key }: StorageEvent) => {
      if (key === null || latest.current.keys.includes(key)) latest.current.readAgain();
    };
    window.addEventListener('storage', written);
    return () => window.removeEventListener('storage', written);
  }, []);
}
