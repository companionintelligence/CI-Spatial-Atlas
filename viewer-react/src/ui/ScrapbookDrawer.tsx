import { memo, type ReactNode } from 'react';
import type { Scene } from '@companion-atlas/story';
import { mediaThumb, type AtlasMemory } from '../model/atlasModel.js';
import type { Away } from '../scrapbook/book.js';
import { memoryLine } from '../story/filePlaces.js';
import type { TravelLeg } from '../story/travel.js';
import { canTrace, chosenMode, legMetrics, travelLabel, type TravelChoice } from '../story/travelDisplay.js';
import { UndoLine } from './UndoLine.js';
import { SparkIcon, PlayIcon, SaveIcon, DownloadIcon, TrashIcon } from './icons.js';
import './scrapbook-travel.css';

export type SaveState =
  | { s: 'idle' }
  | { s: 'saving' }
  | { s: 'done'; id: string; withoutPhotos?: boolean }
  | { s: 'error'; msg: string };

const MODE_LABELS: Record<TravelChoice, string> = {
  auto: 'Auto', walk: 'Walk', bike: 'Bike', car: 'Car', bus: 'Bus',
  train: 'Train', ferry: 'Ferry', flight: 'Flight', skip: 'Hide',
};
const MODE_OPTIONS = Object.entries(MODE_LABELS).map(([value, label]) => (
  <option key={value} value={value}>{label}</option>
));

interface TravelEditorProps {
  travel: readonly TravelLeg[];
  onTravelMode: (fromId: string, toId: string, mode: TravelChoice) => void;
}

// Advancing the story clock should not reconcile every transport selector.
const TravelEditor = memo(function TravelEditor({ travel, onTravelMode }: TravelEditorProps) {
  const edits = travel.filter(leg => chosenMode(leg) !== 'auto').length;
  return (
    <details className="sb-travel">
      <summary>
        Travel between stops
        <span>{edits ? `${edits} edited` : 'Auto'}</span>
      </summary>
      <p>Atlas estimates transport from direct distance and time between stops. Speeds are minimums. Choose a mode or hide a connection.</p>
      {travel.some(leg => leg.path) &&
        <p>Where your location history in Companion Memory has the way between two stops, the map follows it and shows the mode it recorded.</p>}
      <ol>
        {travel.map(leg => {
          const { from, to } = leg;
          const mode = chosenMode(leg);
          // A city name often repeats across an entire day of local stops.
          const origin = from.place && from.place !== to.place ? from.place : from.title;
          const destination = to.place && to.place !== from.place ? to.place : to.title;
          return (
            <li key={JSON.stringify([from.id, to.id])}>
              <div>
                <strong>{origin} → {destination}</strong>
                <span>{legMetrics(leg)}</span>
                <span className={mode === 'auto' ? undefined : 'edited'}>
                  {travelLabel(leg)}{mode !== 'skip' && !canTrace(leg) && ' · No path'}
                </span>
              </div>
              <select
                aria-label={`Travel mode from ${origin} to ${destination}`}
                value={mode}
                onChange={event => onTravelMode(from.id, to.id, event.currentTarget.value as TravelChoice)}
              >
                {MODE_OPTIONS}
              </select>
            </li>
          );
        })}
      </ol>
    </details>
  );
});

/**
 * The scrapbook drawer — collected memories become a journey: curate it with
 * the Companion, play it on the globe, and save it back into Companion Memory.
 *
 * A journey's stops are not only collected memories: the deck of scenes
 * written in the Scenes panel is right there, already telling a story, and
 * "collect the same places over again by hand to reuse them" was the only
 * route in. Checking one into the journey here weaves it into the same
 * chronological line curate/play/save already build, in the position its own
 * moment puts it — not tacked on after everything else the way every
 * authored scene is when it is left unchecked.
 */
const NO_SELECTION: ReadonlySet<string> = new Set();

/** What was taken out last, and what its button undoes. */
const TAKEN_OUT = {
  all: ['The scrapbook was cleared.', 'Undo clearing the scrapbook'],
  one: ['The memory was removed.', 'Undo removing the memory'],
  several: ['The memories were removed.', 'Undo removing the memories'],
} as const;

/** With the words, so that nobody thinks they are gone. */
function NotOnTheMap({ away, more, onRemove }: { away: readonly Away[]; more: boolean; onRemove?: () => void }) {
  const one = away.length === 1;
  return (
    <details className="sb-travel sb-away">
      <summary>{away.length}{more ? ' more' : ''} {one ? 'memory is' : 'memories are'} not on the map</summary>
      <p>{one ? 'Its file is not open, or has changed.' : 'Their files are not open, or have changed.'}</p>
      <ul>
        {away.map(({ id, title, words }) => (
          <li key={id}><div><strong>{title ?? 'No title'}</strong>{words && <span>{words}</span>}</div></li>
        ))}
      </ul>
      <button type="button" className="sb-browse" onClick={onRemove}>{`Remove ${one ? 'it' : 'them'} from the scrapbook`}</button>
    </details>
  );
}

export function ScrapbookDrawer({
  open, loading = false, entries, away = [], notKept = false, title, canSave, canConnect = true, canClear, saveState, undo, leftOutNote,
  privacy, downloadBlocked = false,
  starter, readingStops = false, spanError, onRetryStops, spanNote, scenes = [], selectedSceneIds = NO_SELECTION, onToggleScene,
  travel, onTravelMode,
  onClose, onTitle, onRemove, onRemoveAway, onClear, onCurate, onPlay, onSave, onDownload,
}: Partial<TravelEditorProps> & {
  open: boolean;
  /** The files of a map that is kept on this device are on their way, and stops in them are not known yet. */
  loading?: boolean;
  entries: AtlasMemory[];
  /** What was collected as well, and is not on the map now. */
  away?: readonly Away[];
  /** A full or refused storage did not take the last change. */
  notKept?: boolean;
  title: string;
  canSave: boolean;
  /** This build can connect a Companion Memory. */
  canConnect?: boolean;
  /** Where a journey starts from a trip or from some days, with a Memory connected (`JourneyStarter`). */
  starter?: ReactNode;
  /** Memory is reading the stops of a trip or of some days that the scrapbook has. What is known stays usable. */
  readingStops?: boolean;
  /** Why Memory did not give the stops that came from a trip or from some days. */
  spanError?: string;
  /** Reads those stops again. */
  onRetryStops?: () => void;
  /** What to say of those stops besides, such as that a link's selection leaves some of them out. */
  spanNote?: string;
  /** The authored deck, offered as journey stops. Every scene here is savable
   *  content in its own right whether or not it is checked — checking one
   *  moves it INTO the journey; the rest still travel alongside it. */
  scenes?: Scene[];
  /** Which of `scenes`, by id, are checked in as journey stops. */
  selectedSceneIds?: ReadonlySet<string>;
  onToggleScene?: (id: string) => void;
  /** True when the raw draft holds anything — even ids this story can't resolve. */
  canClear: boolean;
  /** Brings back what was removed last. */
  undo?: { what: keyof typeof TAKEN_OUT; run: () => void };
  saveState: SaveState;
  /** Which layers of the map the downloaded file goes without, and why. */
  leftOutNote?: string | null;
  /** What the downloaded file goes without near home and work and the way to put it back. */
  privacy?: ReactNode;
  /** Companion Memory has not said yet where home and work are, so nothing is downloaded. */
  downloadBlocked?: boolean;
  onClose: () => void;
  onTitle: (t: string) => void;
  onRemove: (id: string) => void;
  onRemoveAway?: () => void;
  onClear: () => void;
  onCurate: () => void;
  onPlay: () => void;
  onSave: () => void;
  onDownload: () => void;
}) {
  if (!open) return null;
  // Authored scenes are savable content in their own right, so Save and
  // Download must not be dead just because nothing was collected. A user who
  // writes a five-scene story and collects no memories has still written a
  // story, and this drawer holds the only Save button they will look for.
  const empty = entries.length === 0;
  const nothingToSave = empty && scenes.length === 0;
  const hasDraft = !nothingToSave || canClear;
  // `selectedSceneIds.size` alone would count a checked id whose scene has
  // since been deleted — a stale selection nothing here can act on. Checking
  // it against the LIVE `scenes` list is what keeps this in sync with what
  // `AtlasApp`'s `journeySources` (built the same way, from the same two
  // inputs) will actually produce, so the button is never enabled for a click
  // that would visibly do nothing.
  const checkedInCount = scenes.filter((sc) => selectedSceneIds.has(sc.id)).length;
  const journeyEmpty = empty && checkedInCount === 0;
  return (
    <aside className="atlas-sbdrawer" aria-label="Scrapbook">
      <header className="sb-head">
        <b>Scrapbook</b>
        {!loading && <span className="sb-count">{entries.length}</span>}
        <button className="sb-close" aria-label="Close scrapbook" onClick={onClose}>✕</button>
      </header>

      {hasDraft && <input
        className="sb-title"
        value={title}
        placeholder="Name this journey…"
        aria-label="Journey title"
        onChange={(e) => onTitle(e.target.value)}
      />}
      {notKept && hasDraft && <p className="sb-status err" role="alert">
        Not everything could be kept on this device. {nothingToSave ? 'Open the file again, then download' : 'Download'} the story before you close Atlas.
      </p>}

      {loading ? <p className="sb-empty" role="status">Loading your files…</p> : empty && readingStops ? (
        <p className="sb-empty" role="status">Reading stops from Companion Memory…</p>
      ) : empty ? (
        <p className="sb-empty">
          Select a moment on the globe, then use <b><SaveIcon /> Save</b> on its card to add it here.
          <button type="button" className="sb-browse" onClick={onClose}>Explore moments</button>
        </p>
      ) : (
        <ul className="sb-list">
          {entries.map((m) => {
            const t = mediaThumb(m);
            return (
              <li key={m.id} className="sb-item">
                {t ? <img className="ph" src={t} alt="" loading="lazy" /> : <div className="ph" style={{ background: m.gradient }} aria-hidden="true" />}
                <div className="sb-item-body">
                  <b>{m.title}</b>
                  <span>{memoryLine(m)}</span>
                </div>
                <button className="sb-remove" aria-label={`Remove ${m.title}`} onClick={() => onRemove(m.id)}>✕</button>
              </li>
            );
          })}
        </ul>
      )}
      {!loading && away.length > 0 && <NotOnTheMap away={away} more={!empty} onRemove={onRemoveAway} />}
      {!loading && readingStops && !empty && <p className="sb-status dim" role="status">Reading more stops from Companion Memory…</p>}
      {spanError && <p className="sb-status err" role="alert">
        {`Some stops could not be read from Companion Memory. ${spanError} `}
        {onRetryStops && <button type="button" className="sb-browse" onClick={onRetryStops}>Try again</button>}
      </p>}
      {spanNote && <p className="sb-status dim">{spanNote}</p>}
      {!loading && starter}

      {scenes.length > 0 && (
        <div className="sb-scenes">
          <span className="sb-scenes-label">Scenes: check any to include as journey stops</span>
          <ul className="sb-scene-list">
            {scenes.map((sc) => {
              const on = selectedSceneIds.has(sc.id);
              return (
                <li key={sc.id} className="sb-scene-item">
                  <label>
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() => onToggleScene?.(sc.id)}
                    />
                    <span className="sb-scene-title">{sc.title || 'Untitled scene'}</span>
                  </label>
                </li>
              );
            })}
          </ul>
          {/* A scene left unchecked is not discarded — see `draftStory` — but an
              author who just checked five boxes and sees no change to "Curate"
              or "Play" below would reasonably conclude the checkbox did
              nothing. Both operate on the journey now, not on collected
              memories alone, so this says so exactly where the confusion would
              start. */}
          <p className="sb-scenes-note">
            {checkedInCount > 0
              ? `${checkedInCount} scene${checkedInCount === 1 ? '' : 's'} will play as part of this journey.`
              : 'Unchecked scenes still save with the story, but not as part of this journey.'}
          </p>
        </div>
      )}

      {!journeyEmpty && !!travel?.length && onTravelMode && (
        <TravelEditor travel={travel} onTravelMode={onTravelMode} />
      )}

      {/* "Clear" can stay, and keep the focus. */}
      <div role="status">
        {undo && <UndoLine key={`${entries.length} ${away.length}`} onUndo={undo.run} text={TAKEN_OUT[undo.what][0]} label={TAKEN_OUT[undo.what][1]} />}
      </div>

      {!loading && (!nothingToSave || canClear) && <div className="sb-actions">
        {!nothingToSave && <>
        <button className="atlas-btn primary" disabled={journeyEmpty} onClick={onCurate} aria-label="Draft story" title="Add a draft title and narration on this device">
          <SparkIcon /><span className="sb-action-full">Draft story</span><span className="sb-action-short" aria-hidden="true">Draft</span>
        </button>
        <button className="atlas-btn" disabled={journeyEmpty} title="Play journey" aria-label="Play journey" onClick={onPlay}><PlayIcon /><span className="sb-action-full">Play journey</span><span className="sb-action-short" aria-hidden="true">Play</span></button>
        {canSave && <button
          className="atlas-btn"
          disabled={saveState.s === 'saving'}
          onClick={onSave}
          aria-label={saveState.s === 'saving' ? 'Saving to Memory' : 'Save to Memory'}
          title="Save into Companion Memory"
        >
          <SaveIcon />
          <span className="sb-action-full">{saveState.s === 'saving' ? 'Saving…' : 'Save to Memory'}</span>
          <span className="sb-action-short" aria-hidden="true">{saveState.s === 'saving' ? 'Saving' : 'Save'}</span>
        </button>}
        <button className="atlas-btn" disabled={downloadBlocked} title="Download an Atlas story file" aria-label="Download story file" onClick={onDownload}><DownloadIcon /><span className="sb-action-full">Download story</span><span className="sb-action-short" aria-hidden="true">Export</span></button>
        </>}
        {/* Gate Clear on the raw draft, not on resolvable entries: a draft whose
            ids this story can't resolve renders zero rows, and disabling Clear
            there left the only reset affordance dead exactly when it was needed. */}
        {canClear && <button className="atlas-btn ghost" title="Clear" aria-label="Clear" onClick={onClear}><TrashIcon /><span className="sb-action-full">Clear</span><span className="sb-action-short" aria-hidden="true">Clear</span></button>}
      </div>}

      {leftOutNote && !nothingToSave && <p className="sb-status">{leftOutNote}</p>}
      {!nothingToSave && privacy}
      {saveState.s === 'done' && (
        <p className="sb-status ok" role="status">{saveState.withoutPhotos
          ? 'Saved to Companion Memory without its photos, which are too large to send. The downloaded story has them.'
          : 'Saved to Companion Memory.'}</p>
      )}
      {saveState.s === 'error' && <p className="sb-status err" role="alert">{saveState.msg}</p>}
      {!canSave && !empty && saveState.s === 'idle' && (
        <p className="sb-status dim">You can play and download this journey here.{canConnect && ' Connect a write-enabled Companion Memory to save it there.'}</p>
      )}
    </aside>
  );
}
