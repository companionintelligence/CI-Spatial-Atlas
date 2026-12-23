import { useCallback, useEffect, useRef } from 'react';

/**
 * Imported files are held in memory only (see `useImported`), so ask before the
 * page holding them is reloaded, closed or navigated away from.
 *
 * Returns a function to call just before a navigation of our own that carries
 * the data with it, such as the handoff into VR.
 */
export function useUnloadWarning(active: boolean): () => void {
  const carrying = useRef(false);
  useEffect(() => {
    if (!active) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (carrying.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [active]);
  return useCallback(() => {
    carrying.current = true;
    // A handoff that stays on this page must not leave the warning off.
    window.setTimeout(() => { carrying.current = false; }, 4000);
  }, []);
}
