/**
 * Import and export panel — the surface that stops Atlas being a closed island.
 *
 * Import lands in the canonical `Story` model (see `importFile.ts`), so a
 * dropped KML is immediately exportable, collectable and visible on the WebXR
 * globe, not a Cesium-only overlay.
 *
 * Companion Memory is the *other* thing that goes in and out of here, and it is
 * a peer of files rather than a special case: the same panel, the same two
 * directions. Its sections live in `MemorySections.tsx` because they carry a
 * network's worth of state (progress, warnings, a lossiness report) that has
 * nothing to do with reading a dropped file.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { storyEntities, type Story } from '@companion-atlas/story';
import { INTEROP_ACCEPT } from './detectFormat.js';
import { importFiles, type ImportedFile } from './importFile.js';
import { downloadKml, downloadStoryJson, leftOutNote } from './exportFile.js';
import { summarise } from './useImported.js';
import type { MemorySource } from '../memory/client.js';
import type { MemoryImport } from '../memory/import.js';
import { nativePlatform } from '../native/bridge.js';
import { ownPageHref } from '../native/publicHref.js';
import { ShareIcon, UploadIcon, DownloadIcon } from '../ui/icons.js';
import { MemoryExportSection, MemoryImportSection } from './MemorySections.js';
import { MediaUploadSection } from './MediaUploadSection.js';
import { atlasApiFromEnv } from '../upload/index.js';
import { useMemoryTransfer } from './useMemoryTransfer.js';
import './interop.css';

/** The Atlas API to upload to, or null when this build has none. Read once at
 *  module scope: `import.meta.env` is frozen at build time, so re-reading it
 *  per render would only hand `useMediaUpload` a new object every time. The
 *  cast is the same one `AtlasApp` uses — this workspace's `tsconfig` does not
 *  pull in `vite/client`. */
const ATLAS_API = atlasApiFromEnv(
  (import.meta as unknown as { env: Record<string, string | undefined> }).env,
);

export interface InteropPanelProps {
  open: boolean;
  onClose: () => void;
  /** The story as currently rendered, including anything already imported. None while the files of a kept map load. */
  story: Story | null;
  /**
   * What Export KML and Export story JSON hand out: `story` without what is near home and work. Null while
   * Companion Memory has not said where those are. Without it, they hand out `story`.
   */
  shared?: Story | null;
  /** What the exported files go without near home and work and the way to put it back. */
  privacy?: ReactNode;
  files: ImportedFile[];
  /** The files belong to a map kept on this device, and are kept with it. */
  kept?: boolean;
  /** A journey is played, so `story` has its stops and nothing else. */
  inJourney?: boolean;
  onImported: (files: ImportedFile[]) => void;
  onRemoveFile: (file: ImportedFile) => void;
  onClearImported: () => void;
  /** An export has changed their Memory, which now has these files as a whole. */
  onExported?: (files: readonly ImportedFile[]) => void;
  /** Fly the globe to everything that just arrived. */
  onFrameImported?: () => void;
  /** The connected CI-Server, or null. Null disables the two Memory sections
   *  rather than hiding the import one — "you could do this if you connected"
   *  is information; a missing section is not. A build that cannot connect
   *  (no `onConnectMemory`) leaves them out. */
  memory: MemorySource | null;
  /**
   * A completed Companion Memory import. **Required**, because the whole point
   * of this panel is that it does something: a panel that runs a multi-minute
   * import and drops the result on the floor is the bug being fixed here.
   *
   * The result is a *replacement*, not a merge — do not route it through
   * `onImported`/`withImported`. Those add to `story.items`, and `deriveModel`
   * builds its memory list from `story.scenes` whenever there are any, so items
   * merged into a story that has scenes never become memories at all. The
   * imported story has no scenes by design (`memoryToStory`), which is exactly
   * what makes `deriveModel`'s entity fallback project every row.
   */
  onMemoryImported: (result: MemoryImport) => void;
  onConnectMemory?: () => void;
  /** Play a journey that Atlas saved to the Memory earlier. */
  onOpenStory?: (story: Story) => void;
  /** Link to store on an exported story event. Already scrubbed of `?memory=`
   *  and `?token=` — a share URL is a public artifact. */
  shareUrl?: () => string | undefined;
  /** Where an uploaded photo or video gets pinned — read at the moment the file
   *  is chosen, so it is the view the user is actually looking at. Media with no
   *  position is not renderable and not expressible in KML, so the upload
   *  section reports that rather than inventing coordinates. */
  uploadPosition?: () => { lat: number; lon: number } | null;
  /**
   * Open the share panel. Omitted when sharing is off for this session, which
   * is what keeps the button from opening a panel that will not render — the
   * two are separate chrome decisions and only the caller knows both.
   */
  onShare?: () => void;
}

export function InteropPanel({
  open, onClose, story, shared = story, privacy, files, kept = false, inJourney = false, onImported, onRemoveFile, onClearImported, onExported, onFrameImported,
  memory, onMemoryImported, onConnectMemory, onOpenStory, shareUrl, uploadPosition, onShare,
}: InteropPanelProps) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [compact, setCompact] = useState(false);
  const [askToRemove, setAskToRemove] = useState(false);
  useEffect(() => setAskToRemove(false), [files, open]);
  const compactTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seenFileCount = useRef(files.length);
  const wasOpen = useRef(open);

  const cancelCompactTimer = useCallback(() => {
    if (compactTimer.current) clearTimeout(compactTimer.current);
    compactTimer.current = null;
  }, []);

  useEffect(() => {
    if (open && !wasOpen.current) setCompact(false);
    wasOpen.current = open;
  }, [open]);

  useEffect(() => {
    const added = files.slice(seenFileCount.current);
    seenFileCount.current = files.length;
    if (!files.length) { cancelCompactTimer(); setCompact(false); return; }
    if (!open || !added.some((f) => !f.error && (f.items.length || f.layers?.length || f.story?.scenes.length))) return;
    if (!window.matchMedia('(max-width: 760px)').matches) return;
    cancelCompactTimer();
    // Show the result long enough to read, then give the map back. The compact
    // strip keeps the count and an Expand action in view.
    compactTimer.current = setTimeout(() => setCompact(true), 2500);
  }, [files, open, cancelCompactTimer]);

  useEffect(() => cancelCompactTimer, [cancelCompactTimer]);
  // Above the `!open` early return: a closed panel must still be allowed to
  // hold a running import, or closing the drawer would cancel one mid-page.
  const transfer = useMemoryTransfer(memory?.historyScope ? null : memory,
    { onImported: onMemoryImported, files, onExported, shareUrl });

  const take = useCallback(
    async (list: FileList | File[] | null) => {
      const picked = Array.from(list ?? []);
      if (!picked.length) return;
      setBusy(true);
      try {
        const result = await importFiles(picked);
        onImported(result.files);
        if (result.items.length) onFrameImported?.();
      } finally {
        setBusy(false);
        // Clear the input, or picking the same file twice in a row is a no-op
        // because `change` never fires for an unchanged value.
        if (input.current) input.current.value = '';
      }
    },
    [onImported, onFrameImported],
  );

  // An upload arrives as one already-parsed file, so it joins the same list a
  // dropped KML does — listed, removable, and merged into the story by the same
  // code. Framing on success for the same reason an import does: a pin that
  // lands off-screen looks like nothing happened.
  const took = useCallback(
    (file: ImportedFile) => {
      onImported([file]);
      if (file.items.length) onFrameImported?.();
    },
    [onImported, onFrameImported],
  );

  if (!open) return null;

  const imported = files.filter((f) => !f.error);
  const failed = files.filter((f) => f.error);
  // A journey, or a story written as scenes. Its KML would be a file without a single place.
  const onlyScenes = !!story?.scenes.length && storyEntities(story).length === 0;
  const without = leftOutNote(story?.layers);

  return (
    <aside
      className={`atlas-interop${compact ? ' is-compact' : ''}`}
      aria-label="Import and export"
      onPointerDown={cancelCompactTimer}
      onScroll={cancelCompactTimer}
    >
      <header className="io-head">
        <h2>Import &amp; export</h2>
        <button
          type="button"
          className="io-minimize"
          aria-expanded={!compact}
          onClick={() => { cancelCompactTimer(); setCompact((value) => !value); }}
        >{compact ? 'Expand' : 'Minimize'}</button>
        <button className="io-close" aria-label="Close import and export" onClick={onClose}>✕</button>
      </header>
      <div className="io-peek" role="status">
        <span>{summarise(files)}</span>
        <button type="button" onClick={() => setCompact(false)}>Show files</button>
      </div>

      {onShare && (
        // First, because it is the exit most people want and the only one that
        // costs nothing: no file, no account, no server. The three below all
        // produce something you then have to put somewhere.
        <section className="io-section">
          <h3>Share this view</h3>
          {/* The embed half is promised only when it can be delivered. A
              memory-backed view cannot be embedded — the credentials are
              stripped on the way out, so a reader would get the bundled sample
              — and `shareLink` refuses before it even parses the URL. Saying
              "or an <iframe>" here regardless would have made that promise in
              exactly the state this panel is most used in, and the control it
              replaced ("Copy link to this view") never did. */}
          {memory && <p className="io-hint">Recipients see the demo map at this position and time. Private memories are not included.</p>}
          <div className="io-actions">
            <button className="atlas-btn primary" onClick={onShare}>
              <ShareIcon />Share map position and time
            </button>
          </div>
        </section>
      )}

      <section className="io-section">
        <h3>Bring data in</h3>
        <a className="atlas-btn" href={ownPageHref('?roomReplay=1')} target="_blank" rel="noopener noreferrer">Explore two room visits from Memory ↗</a>
        <p className="io-hint">
          KML, KMZ, GPX, GeoJSON or an Atlas story.{kept && ' Files stay on this device until you remove them.'}
        </p>
        {/* The button below is the control: it opens this picker. The input is
            only the mechanism, so it is kept out of the tab order and the
            accessibility tree. Left in, it was a second tab stop with no name of
            its own (browsers read it as "Choose File") and (here) a focus ring
            drawn on the button instead of on itself. */}
        <input
          ref={input}
          type="file"
          className="io-file"
          tabIndex={-1}
          aria-hidden="true"
          // Android greys out map files whose type it does not know, so there the list is open and
          // the importer says which files it cannot read.
          accept={nativePlatform() === 'android' ? undefined : INTEROP_ACCEPT}
          multiple
          onChange={(e) => void take(e.target.files)}
        />
        <button className="atlas-btn primary" disabled={busy} onClick={() => input.current?.click()}>
          <UploadIcon />{busy ? 'Reading…' : 'Choose files'}
        </button>
      </section>

      {ATLAS_API && <MediaUploadSection api={ATLAS_API} onUploaded={took} position={uploadPosition} />}

      {files.length > 0 && (
        <section className="io-section">
          <div className="io-section-head">
            <h3>Imported</h3>
            <button className="io-link" onClick={() => {
              if (kept && imported.length > 1) setAskToRemove(true); else onClearImported();
            }}>Remove all</button>
          </div>
          {askToRemove && (
            <div className="io-section" role="group" aria-label="Remove all files">
              <p className="io-hint">Take {imported.length} files off your map? Your original files stay where they are.</p>
              <div className="io-actions">
                <button className="atlas-btn" onClick={onClearImported}>Remove all files</button>
                <button className="atlas-btn" autoFocus onClick={() => setAskToRemove(false)}>Keep them</button>
              </div>
            </div>
          )}
          <p className="io-summary">{summarise(files)}</p>
          <ul className="io-list">
            {files.map((f) => (
              <li key={f.key} className={f.error ? 'io-item bad' : 'io-item'}>
                <div className="io-item-main">
                  <span className="io-name" title={f.fileName}>{f.fileName}</span>
                  <span className="io-meta">
                    {f.notKept && 'Couldn’t be kept on this device: export your map before you close Atlas · '}
                    {f.error ?? (f.story?.scenes.length
                      ? `${f.story.scenes.length} ${f.story.scenes.length === 1 ? 'scene' : 'scenes'} · STORY`
                      : `${f.items.length} ${f.items.length === 1 ? 'feature' : 'features'} · ${f.format.toUpperCase()}`)}
                  </span>
                </div>
                <button
                  className="io-remove"
                  aria-label={`Remove ${f.fileName}`}
                  onClick={() => onRemoveFile(f)}
                >✕</button>
              </li>
            ))}
          </ul>
          {imported.length > 0 && failed.length > 0 && (
            <p className="io-hint">The files that worked are already on the globe.</p>
          )}
          {!kept && imported.some((f) => !f.saved) && (
            <p className="io-note warn">These files are not kept after you close or reload Atlas. {inJourney
              ? 'To export what they added to the map, go back to all memories first.'
              : 'Export story JSON below to keep what they added to the map.'}</p>
          )}
        </section>
      )}

      {memory?.historyScope ? (
        <p className="io-hint">Your approved connection shows located history on the globe. To import more from Memory or save to it, connect with a separate Memory account.</p>
      ) : (memory || onConnectMemory) && <MemoryImportSection transfer={transfer} onConnect={onConnectMemory} onOpenStory={onOpenStory} />}

      <section className="io-section">
        <h3>Take data out</h3>
        <p className="io-hint">
          {kept && 'This map is only on this device. Export it to share it or keep a copy. '}
          {kept && !story ? 'Loading your files…'
            : onlyScenes ? `This story is made of scenes, which KML can’t hold.${without ? '' : ' Story JSON has all of it.'}`
              : `KML for Google Earth, without scenes; story JSON for the ${without ? '' : 'full '}Atlas story.`}
        </p>
        <div className="io-actions">
          <button className="atlas-btn" disabled={!shared || onlyScenes} onClick={() => shared && downloadKml(shared)}>
            <DownloadIcon />Export KML
          </button>
          <button className="atlas-btn" disabled={!shared} onClick={() => shared && downloadStoryJson(shared)}>
            <DownloadIcon />Export story JSON
          </button>
        </div>
        {without && <p className="io-note">{without}</p>}
        {privacy}
      </section>

      {!memory?.historyScope && <MemoryExportSection transfer={transfer} story={story} />}
    </aside>
  );
}

/** Full-window overlay shown while a file is being dragged in. */
export function DropOverlay({ visible }: { visible: boolean }) {
  if (!visible) return null;
  return (
    <div className="atlas-dropzone" role="presentation">
      <div className="dz-card">
        <strong>Drop to import</strong>
        <span>KML, KMZ, GPX, GeoJSON or an Atlas story</span>
      </div>
    </div>
  );
}
