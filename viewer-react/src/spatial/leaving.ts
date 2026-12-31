/** How long a private view stays while somebody chooses a file. */
const PICKING_MS = 60_000;
/** How long the page can take to show again after that. */
const RETURNING_MS = 5_000;

/**
 * Whether somebody has left a private view, which then clears itself: others may use the device next. A hidden page says
 * so, but Android shows its file picker over the app, and hides the page for that too. So a tap on a file field of this
 * view gives them a minute, until the page shows again. `clear` runs when they have left, `back` when the page shows again.
 *
 * Android can hand over the file before it shows the page. Whoever has just chosen one is there, however long they looked
 * for it, so it opens.
 */
export function watchLeaving(root: HTMLElement, clear: () => void, back: () => void = () => {}) {
  let until = 0;
  const left = () => document.hidden && Date.now() >= until;
  const onFileField = (run: () => void) => ({ target }: Event) => { if ((target as HTMLInputElement).type === 'file') run(); };
  const tapped = onFileField(() => { until = Date.now() + PICKING_MS; });
  const chosen = onFileField(() => {
    if (left()) clear();
    until = document.hidden ? Math.max(until, Date.now() + RETURNING_MS) : 0;
  });
  const visibility = () => {
    // A phone may stop the timers of a hidden page, so nothing has counted the minute.
    if (left() || (!document.hidden && until && Date.now() >= until)) clear();
    if (document.hidden) return;
    until = 0;
    back();
  };
  root.addEventListener('click', tapped, true);
  for (const event of ['change', 'cancel']) root.addEventListener(event, chosen, true);
  document.addEventListener('visibilitychange', visibility);
  return {
    left,
    stop: () => {
      root.removeEventListener('click', tapped, true);
      for (const event of ['change', 'cancel']) root.removeEventListener(event, chosen, true);
      document.removeEventListener('visibilitychange', visibility);
    },
  };
}
