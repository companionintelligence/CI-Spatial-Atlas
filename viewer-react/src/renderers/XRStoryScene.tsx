import { displayPlaceName } from '../model/browse.js';
import { useNearbyPlaces } from '../memory/nearbyPlaces.js';
import { useScrapbook } from '../scrapbook/useScrapbook.js';
import { samplePlaceContext } from '../story/samplePlaces.js';
import { VisitDetails } from './xr/VisitDetails.js';
import { captionExcerpt, visitNote } from './xr/visitNote.js';
import { ChapterPicker } from '../ui/ChapterPicker.js';
import { ConnectMemorySheet } from '../ui/ConnectMemorySheet.js';
import { coversPlace } from '../offline/maps.js';
import { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import { Canvas } from '@react-three/fiber';
import { XR, createXRStore, useXRSessionModeSupported } from '@react-three/xr';
import type { Place, Story } from '@companion-atlas/story';
import { deriveModel, type AtlasMemory } from '../model/atlasModel.js';
import { GlobeScene, type JourneyControls } from './xr/GlobeScene.js';
import { StreetViewDialog } from '../ui/StreetViewDialog.js';
import { InstallAtlas } from '../ui/InstallAtlas.js';
import { setXRVisit } from '../story/resume.js';
import { mapFromXR } from './rendererChoice.js';
import { streetViewAvailable, streetViewEmbedAvailable, streetViewPanoramaUrl } from '../memory/streetview.js';
import { GlobeIcon, CameraIcon, NextIcon, PauseIcon, PlayIcon, PrevIcon } from '../ui/icons.js';
import { cue, setSoundEnabled, soundEnabled, unlockSound } from '../story/sound.js';
import type { DetailState } from './xr/tileHealth.js';
import { storyPaths } from './xr/pathData.js';
import { storyFraction, storyTimeAt } from '../model/storyClock.js';
import { locatedStops, playbackFor, playbackLabel, stepStop } from './xr/journeyPlayback.js';
import './xr/preview.css';
import { localInputs } from './xr/localInputs.js';
import { initialTilePolicy } from './xr/ImageryGlobe.js';
import { failedTileSource, isSavedSource, type TileSource } from './xr/tilePolicy.js';

/**
 * Immersive WebXR renderer (R3F).
 *
 * Cesium has no WebXR (ADR-0001), so headsets get the same Story on a three.js
 * globe — but "the same Story" has to mean the same Earth, not a coloured
 * sphere. This renderer streams real imagery as 3D Tiles, is driven by
 * Google Earth VR's grab locomotion, and puts each memory's title and date on a
 * card you can read from where you are standing.
 *
 * The parts, in the order they matter:
 *
 *  - `xr/worldTransform.ts` — the player-space ↔ Earth-space transform, and the
 *    reason planet-scale coordinates survive float32 poses. Unit-tested.
 *  - `xr/useGlobeLocomotion.ts` — grip to grab, two grips to zoom; plus mouse
 *    fallbacks so the same state machine is usable in a flat browser window.
 *  - `xr/ImageryGlobe.tsx` — Esri World Imagery (keyless) or Google
 *    Photorealistic 3D Tiles, through NASA-AMMOS `3d-tiles-renderer`.
 *  - `xr/MemoryPins.tsx` — pins at real coordinates, sized by angle, with
 *    readable cards for the ones being looked at.
 *
 * URL switches: `?renderer=xr` forces this renderer, `?view=ar` makes it lead
 * with AR (see rendererChoice.ts), `?tiles=esri|google` chooses the imagery,
 * and `?xremu=quest3` runs the WebXR device emulator so a session can be entered
 * (and driven) without a headset. `?emulate=1` remains a legacy alias for the
 * default Quest 3 profile.
 */

const launchTiles = initialTilePolicy();
export const xrStore = createXRStore({
  ...(isSavedSource(launchTiles.source) ? localInputs(window.location.href) : {}),
  // Emulation is installed once, before the renderer is dynamically imported,
  // by `maybeInstallXREmulator()` in main.tsx. The store has an emulator of its
  // own, on by default when the host is `localhost`, as it is in every app
  // shell. It would be a second iwer runtime, with duplicate-three warnings and
  // an extra, misleading "Enter XR" control.
  emulate: false,
  // Foveation trades edge sharpness for fill rate. The globe's detail is where
  // the viewer is looking, so this is nearly free.
  foveation: 0.4,
});

/**
 * The session the scene leads with. `ar` is the entry from the flat viewer's
 * "View in AR" control: the same scene, with Enter AR as the action a phone
 * can take. Nothing starts on load. A browser opens an immersive session only
 * in response to a tap, so the entry is a button, not an automatic start.
 */
export type XREntry = 'vr' | 'ar';

export interface XRStorySceneProps {
  story: Story;
  /** Pre-derived memories, when the caller already has them. */
  memories?: AtlasMemory[];
  focusedId?: string | null;
  openingMs?: number | null;
  places?: Place[];
  sample?: boolean;
  draftScope?: string | null;
  localHandoff?: boolean;
  fromMemory?: boolean;
  onPick?: (memory: AtlasMemory) => void;
  /** The session the page leads with. VR is the route it has always been. */
  entry?: XREntry;
  /** Says whether this is the bundled demo or a connected data source. */
  dataLabel?: string;
}

export function XRStoryScene({
  story, memories, focusedId, openingMs = null, localHandoff = false, fromMemory = false,
  onPick, entry = 'vr', dataLabel, places, sample = false, draftScope = null,
}: XRStorySceneProps) {
  const derived = useMemo(() => deriveModel(story), [story]);
  const model = memories ?? derived.memories;
  const [focused, setFocused] = useState<string | null>(focusedId ?? null);
  const [tiles, setTiles] = useState(launchTiles);
  const offline = isSavedSource(tiles.source);
  const sourceLabel = offline ? [dataLabel, 'Saved map'].filter(Boolean).join(' · ') : dataLabel;
  const [credits, setCredits] = useState<string[]>([]);
  const [vrSupported, setVrSupported] = useState<boolean | null>(null);
  const [street, setStreet] = useState<{ memory: AtlasMemory; panorama: string; resume?: XREntry } | null>(null);
  const leaving = useRef(false);
  const requesting = useRef(false);
  const [pendingEntry, setPendingEntry] = useState<XREntry | null>(null);
  const [entryError, setEntryError] = useState<string | null>(null);
  const [connectOpen, setConnectOpen] = useState(false);
  const [panel, setPanel] = useState<'controls' | 'details' | null>(null);
  const detailsButton = useRef<HTMLButtonElement>(null);
  const scrapbook = useScrapbook(draftScope);
  const [sounds, setSounds] = useState(soundEnabled);
  const controls = useRef<JourneyControls | null>(null);
  const [controlsReady, setControlsReady] = useState(false);
  const [detail, setDetail] = useState<DetailState>('loading');
  const stops = useMemo(() => locatedStops(model), [model]);
  const journey = useMemo(() => playbackFor(story, model, fromMemory), [story, model, fromMemory]);
  const [instant, setInstant] = useState(openingMs);
  const [playing, setPlaying] = useState(false);
  const current = stops.find(m => m.id === focused);
  const context = useMemo(() => sample && current ? samplePlaceContext(current.id) : undefined, [sample, current]);
  const description = current?.placeId ? places?.find(p => p.id === current.placeId)?.description : undefined;
  const nearby = useNearbyPlaces(current?.lat, current?.lon);
  const note = useMemo(() => visitNote(context, description, nearby), [context, description, nearby]);
  // The map and the preview share the same base-story draft. Handed-off
  // scrapbooks already carry the reviewed caption in their scene narrative.
  const caption = draftScope && current ? scrapbook.draft.captions?.find(c => c.id === current.id)?.text : undefined;
  const saved = caption ?? (localHandoff ? current?.narrative : undefined);
  const displayedCaption = current && saved ? captionExcerpt(saved, current.title, current.whenDate) : undefined;
  const times = journey && journey.times.length > 1 ? journey.times : null;
  const position = times ? storyFraction(times, instant ?? times[0]) : 0;
  const action = playing ? 'Pause' : position >= 1 ? 'Replay' : 'Play';
  const labels = playbackLabel(journey, instant);
  const outside = isSavedSource(tiles.source) && current && !coversPlace(tiles.source, current.lat, current.lon);
  const first = current ?? stops[0];
  const hasRoute = useMemo(() => storyPaths(story).length > 0, [story]);
  const clearFocus = useCallback(() => {
    setFocused(null);
    setPanel(panel => panel === 'details' ? null : panel);
  }, []);
  const step = (direction: number) => {
    const memory = stepStop(stops, focused, direction, instant);
    if (memory) controls.current?.travel(memory);
  };
  const back = mapFromXR(window.location.href);
  if (localHandoff) back.searchParams.set('xrReturn', '1');
  else if (instant !== null || current) back.searchParams.set('xrReturn', 'map');
  if (instant !== null) back.searchParams.set('t', String(Math.round(instant)));
  else if (current) back.searchParams.set('t', String(current.timeMs));
  else back.searchParams.delete('t');
  setXRVisit(back.searchParams, stops, current?.id);
  const arSupported = useXRSessionModeSupported('immersive-ar');

  useEffect(() => {
    if (focusedId !== undefined) setFocused(focusedId);
  }, [focusedId]);

  useEffect(() => {
    let live = true;
    const xr = navigator.xr;
    if (!xr) {
      setVrSupported(false);
      return;
    }
    void xr
      .isSessionSupported('immersive-vr')
      .then((ok) => live && setVrSupported(ok))
      .catch(() => live && setVrSupported(false));
    return () => {
      live = false;
    };
  }, []);

  const focus = useCallback(
    (memory: AtlasMemory) => {
      setFocused(memory.id);
      onPick?.(memory);
    },
    [onPick],
  );

  const onSourceFailed = useCallback((failed: TileSource, allowIon?: boolean) => {
    setTiles(policy => failedTileSource(policy, failed, allowIon));
  }, []);
  const onSourceChange = useCallback((source: TileSource) => {
    setTiles(policy => !policy.hybrid || policy.source === source || (source !== 'esri' && source !== policy.near)
      ? policy : { ...policy, source });
  }, []);

  // A cross-origin panorama is a browser surface. Only leave the immersive
  // session when the user has selected the explicit exit action on the wrist.
  const openStreet = useCallback(async (memory: AtlasMemory) => {
    if (offline) return;
    const panorama = streetViewPanoramaUrl(memory.lat, memory.lon);
    if (leaving.current || !panorama || !streetViewEmbedAvailable()) return;
    controls.current?.pause();
    leaving.current = true;
    const { session, mode } = xrStore.getState();
    try {
      if (session) await session.end();
      setStreet({ memory, panorama, resume: session ? (mode === 'immersive-ar' ? 'ar' : 'vr') : undefined });
    } catch {
      setEntryError('Could not leave the session. Exit XR to open Street View.');
    } finally {
      leaving.current = false;
    }
  }, [offline]);

  const enter = useCallback(async (mode: XREntry) => {
    // Guardian can leave the browser request outstanding across a sleep/
    // wake cycle. A second request fails even if the first is still valid.
    if (requesting.current || xrStore.getState().session) return;
    requesting.current = true;
    setPendingEntry(mode);
    setEntryError(null);
    try {
      unlockSound();
      if (mode === 'vr') await xrStore.enterVR();
      else await xrStore.enterAR();
      cue('open');
    } catch {
      setEntryError(`Could not start ${mode.toUpperCase()}. Check headset permissions and try again.`);
    } finally {
      requesting.current = false;
      setPendingEntry(null);
    }
  }, []);

  return (
    <div className="xr-preview" onPointerDownCapture={unlockSound} onKeyDownCapture={unlockSound}>
      <Canvas
        style={{ position: 'absolute', inset: 0, touchAction: 'none' }}
        dpr={[1, 1.75]}
        // `alpha` must be on at context-creation time: a canvas made without
        // it can never composite over passthrough, and the AR session then
        // shows a black rectangle where the room should be. Harmless in VR,
        // where the scene fills the frame anyway.
        gl={{ antialias: true, powerPreference: 'high-performance', alpha: true }}
        // `rotation` is load-bearing: without it R3F aims the default camera at
        // the scene origin, which here is the floor between the viewer's feet —
        // the globe sits in front of them at eye height and never enters the
        // frustum, so the scene renders black with nothing to explain it.
        //
        // Near/far are re-derived every frame from where the viewer is
        // (`depthRange`); these are only what the first frame uses.
        camera={{ fov: 62, near: 0.02, far: 400, position: [0, 1.6, 0], rotation: [0, 0, 0] }}
      >
        <XR store={xrStore}>
          <GlobeScene
            story={story}
            memories={model}
            timeline={derived.timeline}
            journey={journey}
            openingMs={openingMs}
            onTime={setInstant}
            onPlaying={setPlaying}
            dataLabel={sourceLabel}
            focusedId={focused}
            caption={displayedCaption}
            note={note}
            onFocus={focus}
            controls={controls}
            onControlsReady={setControlsReady}
            onClearFocus={clearFocus}
            onOpenStreet={!offline && !streetViewAvailable() && streetViewEmbedAvailable() ? openStreet : undefined}
            onDetail={setDetail}
            source={tiles.source}
            onSourceFailed={onSourceFailed}
            onSourceChange={onSourceChange}
            autoGoogle={tiles.hybrid ? tiles.near : null}
            onAttributions={setCredits}
          />
        </XR>
      </Canvas>

      {connectOpen && <ConnectMemorySheet onClose={() => setConnectOpen(false)} />}
      {street && <StreetViewDialog memory={street.memory} panorama={street.panorama}
        dismiss={() => setStreet(null)} resume={street.resume && {
          label: street.resume === 'ar' ? 'Return to AR' : 'Return to VR',
          enter: () => { setStreet(null); if (street.resume) void enter(street.resume); },
        }} />}

      <header className="xr-preview-header">
        <a href={back.toString()} title="Back to the map" onClick={event => {
          if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
          controls.current?.leave();
        }}><GlobeIcon /> Atlas</a>
        <span>{sourceLabel}</span>
        {current && <button type="button" ref={detailsButton} aria-controls="xr-visit-details" aria-expanded={panel === 'details'}
          onClick={() => {
            controls.current?.pause();
            setPanel(panel === 'details' ? null : 'details');
          }}>Details</button>}
        <button type="button" aria-controls="atlas-xr-flat-controls" aria-expanded={panel === 'controls'}
          onClick={() => setPanel(panel === 'controls' ? null : 'controls')}>Controls</button>
        {vrSupported && <button type="button" className="xr-enter" disabled={!controlsReady || !!pendingEntry}
          aria-busy={pendingEntry === 'vr'} onClick={() => void enter('vr')}>
          {pendingEntry === 'vr' ? 'Opening…' : 'Enter VR'}
        </button>}
        {entry === 'ar' && arSupported && <button type="button" className="xr-enter" disabled={!controlsReady || !!pendingEntry}
          aria-busy={pendingEntry === 'ar'} onClick={() => void enter('ar')}>
          {pendingEntry === 'ar' ? 'Opening…' : 'Enter AR'}
        </button>}
      </header>
      {panel === 'details' && current && <VisitDetails key={current.id} memory={current} offline={offline}
        description={description} context={context} caption={caption} nearby={nearby}
        onSave={draftScope ? text => scrapbook.setCaption(current.id, text) : undefined}
        onDismiss={() => { setPanel(null); detailsButton.current?.focus(); }}/>}
      {panel === 'controls' && (
        <aside id="atlas-xr-flat-controls" aria-label="Globe controls" onKeyDown={event => {
          if (event.key === 'Escape') setPanel(null);
        }}>
          {!fromMemory && <button type="button" onClick={() => {
            setPanel(null); setConnectOpen(true);
          }}>Connect memories</button>}
          <strong>Explore Earth</strong>
          <p>Drag to turn Earth. Pinch or scroll to zoom. Pick a pin to fly closer. Select Atlas to return to the map.</p>
          <strong>In a headset</strong>
          <p>Grip to turn Earth. Spread both hands or move a thumbstick to zoom. Pull the trigger over a pin to visit, or look at your off hand to browse.</p>
          <p>{hasRoute && !(journey && stops.length > 1) ? 'B or Y frames your route.' : 'Y goes back one stop. B goes forward.'} A or X recenters the globe.</p>
          <p>{times ? 'Click the left stick to play or pause and the right stick for comfort settings. Drag the sky with the trigger to change the time.' : 'Click the stick for comfort settings.'}</p>
          {times && <p>The dashed path and moving blue dot estimate travel between observations. Gaps stay unconnected.</p>}
          {controlsReady && <ChapterPicker story={story} memories={stops} onSelect={m => {
            controls.current?.travel(m);
            setPanel(null);
          }}/>}
          <button type="button" aria-pressed={sounds} onClick={() => {
            setSoundEnabled(!sounds);
            setSounds(!sounds);
          }}>Sound effects {sounds ? 'on' : 'off'}</button>
          <InstallAtlas />
        </aside>
      )}
      {pendingEntry && <div className="xr-alert" role="status">Waiting for the headset. Check for a boundary or permission prompt.</div>}
      {entryError && <div className="xr-alert" role="alert">{entryError}</div>}
      <footer className="xr-preview-footer">
        {(outside || detail !== 'ready') && <div className="xr-detail" role="status">
          {outside ? 'Outside the saved area' : detail === 'loading' ? 'Loading imagery…' : detail === 'limited' ? 'Limited map detail' : 'Refining imagery…'}
        </div>}
        {times && <div className="xr-journey">
          <button type="button" disabled={!controlsReady} aria-label={action + ' journey'} title={action + ' journey'}
            onClick={() => controls.current?.togglePlayback()}>
            {playing ? <PauseIcon /> : <PlayIcon />}
          </button>
          <div>
            <div className="xr-journey-caption">
              <strong>{labels[0] ?? story.title}</strong>
              {labels[1] && <span>{labels[1]}</span>}
            </div>
            <input type="range" disabled={!controlsReady} min="0" max="1" step="any" aria-label="Journey progress"
              aria-valuetext={Math.round(position * 100) + '%'}
              value={position} onChange={e => controls.current?.seek(storyTimeAt(times, e.currentTarget.valueAsNumber))} />
          </div>
        </div>}
        <nav aria-label="Explore memories">
          <button type="button" disabled={!controlsReady} aria-label="All places" title="All places" onClick={() => controls.current?.reset()}>
            <GlobeIcon />
          </button>
          {hasRoute && <button type="button" disabled={!controlsReady} onClick={() => controls.current?.viewRoute()}>Route</button>}
          {first && <>
            <button type="button" disabled={!controlsReady} aria-label="Previous memory" onClick={() => step(-1)}><PrevIcon /></button>
            <button type="button" disabled={!controlsReady} className="xr-destination" title={first.title} onClick={() => controls.current?.travel(first)}>
              <strong>{current ? displayPlaceName(current.place) || current.title : 'Visit first memory'}</strong>
              <span>{current ? current.whenDate + ' · ' + (current.timeEstimated ? 'Time estimated' : current.whenTime + ' ' + (current.zoneLabel ?? 'solar')) : displayPlaceName(first.place) || first.title}</span>
            </button>
            <button type="button" disabled={!controlsReady} aria-label="Next memory" onClick={() => step(1)}><NextIcon /></button>
          </>}
          {!offline && current && streetViewEmbedAvailable() && streetViewPanoramaUrl(current.lat, current.lon) &&
            <button type="button" aria-label="Street View" title="Street View" aria-haspopup="dialog"
              onClick={() => void openStreet(current)}><CameraIcon /></button>}
        </nav>
        <small>{credits.join(' · ')}</small>
      </footer>
    </div>
  );
}
