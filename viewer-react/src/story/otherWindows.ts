import { useEffect, useRef } from 'react';

/**
 * Reads again when another window of Atlas has written `key`. Each window writes its whole list, so
 * without this the next change here would undo what was made there.
 */
export function useOtherWindows(key: string, readAgain: () => void): void {
  const latest = useRef(readAgain);
  latest.current = readAgain;
  useEffect(() => {
    // The key is null when a window cleared everything.
    const written = (event: StorageEvent) => { if (event.key === key || event.key === null) latest.current(); };
    window.addEventListener('storage', written);
    return () => window.removeEventListener('storage', written);
  }, [key]);
}
