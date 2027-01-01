/**
 * What a copy that leaves Atlas goes without near home and work and the way to put it back.
 *
 * One line for each place: "2 stops at Home are left out." with Put back, or "2 stops at Home are put
 * back." with Leave out. While Memory is asked and when it does not answer it says so. The copy waits.
 */
import { keysAt, leftOutLines, type LeftOut, type PrivateKind } from '@companion-atlas/story';

import type { PrivatePlacesState } from '../memory/privatePlaces.js';

export function PrivatePlacesNote({
  state, leftOut, putBack, onPutBack, onLeaveOut, onRetry, lineClass, buttonClass, dimClass = 'dim', errClass = 'err',
}: {
  state: PrivatePlacesState;
  leftOut: readonly LeftOut[];
  putBack: readonly LeftOut[];
  /** Share these after all. */
  onPutBack: (keys: string[]) => void;
  /** Leave these out again. */
  onLeaveOut: (keys: string[]) => void;
  onRetry: () => void;
  /** The class of a status line where the note is shown, such as `sb-status`. */
  lineClass: string;
  buttonClass: string;
  /** Added to `lineClass` while Memory is asked and when it did not answer. */
  dimClass?: string;
  errClass?: string;
}) {
  if (state.s === 'off') return null;
  if (state.s === 'checking') {
    return <p className={`${lineClass} ${dimClass}`.trim()} role="status">Checking Companion Memory for home and work…</p>;
  }
  if (state.s === 'unknown') {
    return (
      <p className={`${lineClass} ${errClass}`.trim()} role="alert">
        {'Atlas leaves stops near home and work out of what you download. Companion Memory did not say where they are. '}
        {state.msg}{' '}
        <button type="button" className={buttonClass} onClick={onRetry}>Try again</button>
      </p>
    );
  }
  const line = (entries: readonly LeftOut[], kept: boolean) => leftOutLines(entries, kept).map(({ place, text }: { place: PrivateKind; text: string }) => (
    <p key={`${kept}-${place}`} className={lineClass} role="status">
      {text}{' '}
      <button
        type="button"
        className={buttonClass}
        onClick={() => (kept ? onLeaveOut : onPutBack)(keysAt(entries, place))}
      >
        {kept ? 'Leave out' : 'Put back'}
      </button>
    </p>
  ));
  return <>{line(leftOut, false)}{line(putBack, true)}</>;
}
