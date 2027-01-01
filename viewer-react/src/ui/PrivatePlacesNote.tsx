/**
 * What a copy that leaves Atlas goes without near home and work and the way to put it back.
 *
 * One line for each place: "2 stops at Home are left out." with Put back, or "2 stops at Home are put
 * back." with Leave out. While Memory is asked and when it does not answer it says so. The copy waits, until
 * the person says to hand it out without the check and confirms it.
 */
import { keysAt, leftOutLines, type LeftOut, type PrivateKind } from '@companion-atlas/story';

import type { PrivatePlacesState } from '../memory/privatePlaces.js';

/** What the person confirms before a copy leaves without the check. */
export const ANYWAY_CONFIRM =
  'Atlas could not check home and work with Companion Memory, so nothing near them is left out. What leaves Atlas may show where you live or work. Go ahead anyway?';

export function PrivatePlacesNote({
  state, leftOut, putBack, onPutBack, onLeaveOut, onRetry, onAnyway, anywayLabel = 'Download anyway', layers = '',
  lineClass, buttonClass, dimClass = 'dim', errClass = 'err',
}: {
  state: PrivatePlacesState;
  leftOut: readonly LeftOut[];
  putBack: readonly LeftOut[];
  /** Share these after all. */
  onPutBack: (keys: string[]) => void;
  /** Leave these out again. */
  onLeaveOut: (keys: string[]) => void;
  onRetry: () => void;
  /** Hand the copy out without the check. Called once the person confirmed it. */
  onAnyway: () => void;
  /** The button for `onAnyway`, such as "Export anyway". */
  anywayLabel?: string;
  /** What to say about the layers in the copy (`layersLine`). */
  layers?: string;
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
  const layersLine = layers ? <p className={lineClass} role="status">{layers}</p> : null;
  if (state.s === 'unknown') {
    return (
      <p className={`${lineClass} ${errClass}`.trim()} role="alert">
        {'Atlas leaves stops near home and work out of what you download. Companion Memory did not say where they are. '}
        {state.msg}{' '}
        <button type="button" className={buttonClass} onClick={onRetry}>Try again</button>{' '}
        <button type="button" className={buttonClass} onClick={() => { if (window.confirm(ANYWAY_CONFIRM)) onAnyway(); }}>{anywayLabel}</button>
      </p>
    );
  }
  if (state.s === 'unchecked') {
    return (
      <>
        <p className={`${lineClass} ${errClass}`.trim()} role="alert">
          {'Home and work are not checked, so nothing near them is left out. '}
          <button type="button" className={buttonClass} onClick={onRetry}>Check again</button>
        </p>
        {layersLine}
      </>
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
  return <>{line(leftOut, false)}{line(putBack, true)}{layersLine}</>;
}
