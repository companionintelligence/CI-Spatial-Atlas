import { useLayoutEffect, useRef, type ReactNode } from 'react';

/**
 * A button that fetches something for the section around it. While it waits it keeps the keyboard focus, which a
 * disabled button loses. When the answer takes its place, the section takes the focus, so that Tab and Escape go on
 * from there. The section needs `tabIndex={-1}`.
 */
export function FetchButton({ busy, onPress, className, children }: {
  busy: boolean;
  onPress: () => void;
  className?: string;
  children: ReactNode;
}) {
  const button = useRef<HTMLButtonElement>(null);
  // Layout effects clean up while the old elements are still on the page.
  useLayoutEffect(() => () => {
    const old = button.current;
    if (old && old === document.activeElement) old.closest<HTMLElement>('section')?.focus({ preventScroll: true });
  }, []);
  return <button ref={button} type="button" className={className} aria-disabled={busy} onClick={busy ? undefined : onPress}>
    {children}
  </button>;
}
