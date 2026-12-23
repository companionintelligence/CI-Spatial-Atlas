import { memo } from 'react';
import type { Scene, Visibility } from '@companion-atlas/story';
import { mediaThumb, type AtlasMemory } from '../model/atlasModel.js';
import type { TravelLeg } from '../story/travel.js';
import { canTrace, chosenMode, legMetrics, travelLabel, type TravelChoice } from '../story/travelDisplay.js';
import { SparkIcon, PlayIcon, PlusIcon, LockIcon, HomeIcon, GlobeIcon, SaveIcon, DownloadIcon, TrashIcon } from './icons.js';
import './scrapbook-travel.css';

export type SaveState =
  | { s: 'idle' }
  | { s: 'saving' }
  /** `visibility` is snapshotted at save time — the banner must describe what was
   *  actually shared, not whatever the radio group says now. */
  | { s: 'done'; id: string; visibility: Visibility }
  | { s: 'error'; msg: string };

const VIS_LABEL: { v: Visibility; label: string }[] = [
  { v: 'private', label: 'Private' },
  { v: 'unlisted', label: 'Household' },
  { v: 'public', label: 'Public' },
];
/** A symbol for each visibility choice. The word stays in the DOM for screen readers. */
const VIS_ICON: Record<Visibility, typeof LockIcon> = { private: LockIcon, unlisted: HomeIcon, public: GlobeIcon };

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
 * the Companion, play it on the globe, and save it back into Companion Memory
 * (which is what shares it with the household).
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

export function ScrapbookDrawer({
  open, entries, title, visibility, canSave, canClear, saveState,
  scenes = [], selectedSceneIds = NO_SELECTION, onToggleScene,
  travel, onTravelMode,
  onClose, onTitle, onVisibility, onRemove, onClear, onCurate, onPlay, onSave, onDownload,
}: Partial<TravelEditorProps> & {
  open: boolean;
  entries: AtlasMemory[];
  title: string;
  visibility: Visibility;
  canSave: boolean;
  /** The authored deck, offered as journey stops. Every scene here is savable
   *  content in its own right whether or not it is checked — checking one
   *  moves it INTO the journey; the rest still travel alongside it. */
  scenes?: Scene[];
  /** Which of `scenes`, by id, are checked in as journey stops. */
  selectedSceneIds?: ReadonlySet<string>;
  onToggleScene?: (id: string) => void;
  /** True when the raw draft holds anything — even ids this story can't resolve. */
  canClear: boolean;
  saveState: SaveState;
  onClose: () => void;
  onTitle: (t: string) => void;
  onVisibility: (v: Visibility) => void;
  onRemove: (id: string) => void;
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
        <span className="sb-count">{entries.length}</span>
        <button className="sb-close" aria-label="Close scrapbook" onClick={onClose}>✕</button>
      </header>

      {hasDraft && <input
        className="sb-title"
        value={title}
        placeholder="Name this journey…"
        aria-label="Journey title"
        onChange={(e) => onTitle(e.target.value)}
      />}

      {hasDraft && <div className="sb-vis" role="group" aria-label="Sharing when saved">
        {VIS_LABEL.map(({ v, label }) => {
          const Icon = VIS_ICON[v];
          return (
            <button key={v} aria-pressed={visibility === v} title={label} className={visibility === v ? 'active' : ''} onClick={() => onVisibility(v)}>
              <Icon />
              <span className="lbl">{label}</span>
            </button>
          );
        })}
      </div>}

      {empty ? (
        <p className="sb-empty">
          Select a moment on the globe, then use <b><PlusIcon /> Save</b> on its card to add it here.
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
                  <span>{m.place ? `${m.place} · ` : ''}{m.whenDate}</span>
                </div>
                <button className="sb-remove" aria-label={`Remove ${m.title}`} onClick={() => onRemove(m.id)}>✕</button>
              </li>
            );
          })}
        </ul>
      )}

      {scenes.length > 0 && (
        <div className="sb-scenes">
          <span className="sb-scenes-label">Scenes — check any to include as journey stops</span>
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
            {selectedSceneIds.size > 0
              ? `${selectedSceneIds.size} scene${selectedSceneIds.size === 1 ? '' : 's'} will play as part of this journey.`
              : 'Unchecked scenes still save with the story — just not as part of this journey.'}
          </p>
        </div>
      )}

      {!journeyEmpty && !!travel?.length && onTravelMode && (
        <TravelEditor travel={travel} onTravelMode={onTravelMode} />
      )}

      {!journeyEmpty && entries.some((m) => m.undated) && (
        <p className="sb-scenes-note">Places with no date are left out when you play the journey.</p>
      )}

      {(!nothingToSave || canClear) && <div className="sb-actions">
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
          title="Save into Companion Memory (shares per visibility)"
        >
          <SaveIcon />
          <span className="sb-action-full">{saveState.s === 'saving' ? 'Saving…' : 'Save to Memory'}</span>
          <span className="sb-action-short" aria-hidden="true">{saveState.s === 'saving' ? 'Saving' : 'Save'}</span>
        </button>}
        <button className="atlas-btn" title="Download an Atlas story file" aria-label="Download story file" onClick={onDownload}><DownloadIcon /><span className="sb-action-full">Download story</span><span className="sb-action-short" aria-hidden="true">Export</span></button>
        </>}
        {/* Gate Clear on the raw draft, not on resolvable entries: a draft whose
            ids this story can't resolve renders zero rows, and disabling Clear
            there left the only reset affordance dead exactly when it was needed. */}
        {canClear && <button className="atlas-btn ghost" title="Clear" aria-label="Clear" onClick={onClear}><TrashIcon /><span className="sb-action-full">Clear</span><span className="sb-action-short" aria-hidden="true">Clear</span></button>}
      </div>}

      {saveState.s === 'done' && (
        <p className="sb-status ok" role="status">Saved to Companion Memory ({saveState.id}) — {saveState.visibility === 'private' ? 'visible only to you' : saveState.visibility === 'unlisted' ? 'your household can see it' : 'public'}.</p>
      )}
      {saveState.s === 'error' && <p className="sb-status err" role="alert">{saveState.msg}</p>}
      {!canSave && !empty && saveState.s === 'idle' && (
        <p className="sb-status dim">You can play and download this journey here. Connect a write-enabled Companion Memory to save it there.</p>
      )}
    </aside>
  );
}
