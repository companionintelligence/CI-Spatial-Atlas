import { useEffect } from 'react';

/** Imported files are held in memory only (see `useImported`), so ask before the
 * page holding them is reloaded, closed or navigated away from. That includes the
 * trip into VR or AR: it carries them there, but they do not come back. */
export function useUnloadWarning(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [active]);
}
