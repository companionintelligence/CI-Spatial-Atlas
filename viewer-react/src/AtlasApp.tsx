import { advanceStoryTime, byTime, happensAt, momentIn, storyPlaybackDuration, storyStops } from './model/storyClock.js';
import { linkPhotoWeather, retainWeatherDay } from './memory/stationWeather.js';
import { isScrapbook } from './story/travelDisplay.js';
import { activeLeg, travelLegs } from './story/travel.js';
import { applyTravelEdits, canTrace } from './story/travelDisplay.js';
import { savedRoutes, withRecordedModes, withRecordedPaths, withRoutes } from './story/recordedRoutes.js';
import { useRecordedRoutes } from './story/useRecordedRoutes.js';
import { scrapbookPlan, showTravelPosition } from './renderers/journeyTravel.js';
import { TravelReadout } from './ui/TravelReadout.js';
import { reloadAtlas } from './ui/AppStopped.js';
import { coversPlace, savedMap, serverMaps, rememberMap, type MapPack } from './offline/maps.js';
import { BootScreen } from './ui/BootScreen.js';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as Cesium from 'cesium';
import { buildScrapbookStory, curateJourney, instantMs, layersLine, scrapbookId, storyEntities, withPictures, type Camera, type Item, type MemorySpan, type ScrapbookEntry, type Story, type Place } from '@companion-atlas/story';
import { useStory } from './story/useStory.js';
import { framePoints, importedOverlayIds, OWN_MAP, WHOLE_GLOBE } from './story/localStory.js';
import { usePlaces } from './story/usePlaces.js';
import { useTimelineVisitCount, useTimelineVisits, visitsNote } from './story/useTimelineVisits.js';
import { drawnByTools, filePlaces, isFilePlace, isHidden, withoutDrawn } from './story/filePlaces.js';
import { isPin } from './renderers/filePins.js';
import { northUp, tiltView } from './renderers/turnView.js';
import { CesiumStoryViewer, type GlobeStatus, type SceneModeName } from './renderers/CesiumStoryViewer.js';
import { fitAllCamera, type WholeMap } from './renderers/fitAllCamera.js';
import { clockMs } from './model/cesiumClock.js';
import { mediaThumb, mediaVideo, activeMemoryAt, deriveModel, visitPicture, withLocalScrapbookPhotos, memoriesAround, type AtlasMemory } from './model/atlasModel.js';
import { Rail, TopBar } from './ui/Shell.js';
import { MapLayers } from './ui/MapLayers.js';
import { VisibilityToggles, type AuthoredCategory } from './ui/VisibilityToggles.js';
import { NoteCard } from './ui/NoteCard.js';
import { DEFAULT_BASEMAP } from './renderers/basemaps.js';
import { satelliteTiles, type SatelliteSource } from './renderers/openMaps.js';
import { useViewInAR } from './renderers/useViewInAR.js';
import { probeXRSupport, type XRLike } from './renderers/rendererForDevice.js';
import { clearLocalHandoff, localHandoffScope, readLocalHandoff, writeLocalHandoff } from './story/localHandoff.js';

const buildEnv = (import.meta as unknown as { env: Record<string, string | undefined> }).env;
const buildingsAvailable = Boolean(
  buildEnv.VITE_GOOGLE_MAPS_API_KEY ||
  (buildEnv.VITE_CESIUM_ION_TOKEN && buildEnv.VITE_CESIUM_ION_TOKEN !== 'your_cesium_ion_token_here'),
);
// Same derivation `InteropPanel` uses for its own upload section, module-scope
// for the same reason: `import.meta.env` is frozen at build time, so reading it
// per render would hand `useMediaUpload` a new (but equal) object every time.
const ATLAS_API = atlasApiFromEnv(
  (import.meta as unknown as { env: Record<string, string | undefined> }).env,
);
import { Starfield } from './ui/Backdrop.js';
import { PlaceChip, ScrapbookFrames } from './ui/Overlays.js';
import { nameUnplacedMemories, placeSummaries } from './model/atlasModel.js';
import { useWeather } from './story/useWeather.js';
import { cue, unlockSound, soundEnabled, setSoundEnabled } from './story/sound.js';
import { centerSurface, clearDistance, flyToRooftop, type RooftopStatus } from './renderers/rooftop.js';
import { mountOrbitalLight } from './renderers/orbitalLight.js';
import { rememberSky, skyWanted } from './renderers/sky/preference.js';
import { ConnectMemorySheet } from './ui/ConnectMemorySheet.js';
import { MemoryInspector } from './ui/MemoryInspector.js';
import { GlobeControls } from './ui/GlobeControls.js';
import { AtlasJournal } from './ui/AtlasJournal.js';
import { PlayIcon, ImagesIcon, PencilIcon, UploadIcon } from './ui/icons.js';
import { PlaceCard } from './ui/PlaceCard.js';
import { TimeMachine } from './ui/TimeMachine.js';
import { CommandPalette } from './ui/CommandPalette.js';
import { NoLocatedMemories } from './ui/MemorySelection.js';
import { MemoryConnection } from './ui/MemoryConnection.js';
import { EarlierWork } from './ui/EarlierWork.js';
import { workScope } from './memory/account.js';
import { isNativeShell, nativePlatform } from './native/bridge.js';
import { escapePageLayer, onBack, onFileOpened, watchBack } from './native/atlasShell.js';
import { onDesktopFileOpened } from './native/desktopShell.js';
import { memoryConnectAvailable } from './memory/available.js';
import { opensOnMyMap, rememberMyMap } from './story/myMap.js';
import { reportStoryHref } from './story/reportStory.js';
import { AboutAtlas } from './ui/AboutAtlas.js';
import { publicHref } from './native/publicHref.js';
import { Lightbox } from './ui/Lightbox.js';
import { useScrapbook } from './scrapbook/useScrapbook.js';
import { usePutBack } from './scrapbook/putBack.js';
import { LeavingContext, leavingCopy, usePrivatePlaces, withJourneyTitle } from './memory/privatePlaces.js';
import { PrivatePlacesNote } from './ui/PrivatePlacesNote.js';
import { useJourneys, withMemories } from './scrapbook/useJourneys.js';
import { JourneyStarter, type Started } from './ui/JourneyStarter.js';
import { isUserLayer, useLayers } from './layers/index.js';
import { Presenter } from './ui/Presenter.js';
import type { DeckSlide } from './ui/sceneDeck.js';
import { InteropPanel, DropOverlay } from './interop/InteropPanel.js';
import { atlasApiFromEnv } from './upload/index.js';
import { downloadBlob, fileStem, leftOutNote, storyFileText } from './interop/exportFile.js';
import type { ImportedFile } from './interop/importFile.js';
import { idsOf, withOwnIds, withoutCopies } from './interop/ownIds.js';
import { resolveImportedStory, useImported } from './interop/useImported.js';
import { applyMemoryPlaces, type MemoryImport } from './memory/import.js';
import { placeView, type GeoPlace } from './memory/geocode.js';
import { useFileDrop } from './interop/useFileDrop.js';
import { onFileLaunched } from './interop/launchedFiles.js';
import { rememberShortcuts, shortcutsEnabled } from './ui/shortcuts.js';
import { watchCreditHeight } from './ui/creditHeight.js';
import { byMouse, FIELD, keepKeyboardPlace } from './ui/keyboardPlace.js';
import { PHONE } from './ui/touch.js';
import { useMediaQuery } from './ui/useMediaQuery.js';
import { atlasChrome, restoredView, SharePanel, EmbedBar, withoutCredentials } from './embed/index.js';
import { readItems } from './authoring/persist.js';
import { isUniqueId } from './authoring/store.js';
import { useAuthoring } from './authoring/useAuthoring.js';
import { adjacentMemory, awayFrom, canLocate, fingerprint, latestLocated, linkedMoment, readView, rememberView, resumeKey, setXRVisit, xrVisit } from './story/resume.js';
import { cameraFromPose, placeInView, poseFromCamera } from './authoring/camera.js';
import { showable, useScenes, withAuthoredScenes } from './scenes/index.js';
import { SceneList } from './scenes/SceneList.js';
import { SceneEditor, CAPTURE_UNSETTLED } from './scenes/SceneEditor.js';
import { AuthoringToolbar, mergeAuthoredItems } from './authoring/index.js';
import { importFiles } from './interop/importFile.js';
import { ScrapbookDrawer, type SaveState } from './ui/ScrapbookDrawer.js';
import { PeoplePanel, groupByPerson, type PersonGroup } from './ui/PeoplePanel.js';
import { saveStoryToMemory } from './memory/client.js';
import { memoryScopeFromSearch } from './memory/scope.js';
import { withoutStoredPictures } from './memory/export.js';
import { StoryLoadError } from './ui/StoryLoadError.js';
import { locationAvailable, nearbyAlertsAvailable } from './location/platform.js';
import { useDeviceLocation } from './location/useDeviceLocation.js';
import type { DevicePosition, LatLon } from './location/logic.js';

/** How long a journey should take to play back, whatever its real span. */
const PLAYBACK_SECONDS = 45;

/**
 * The current URL with credentials stripped. `?token=` is a bearer token,
 * `?apiKey=` is a server credential, and `?memory=` is a private server address
 * — none belongs on the clipboard or in the `metadata.shareUrl` of a saved
 * journey.
 */
function safeShareUrl(): string {
  try {
    const u = new URL(publicHref(window.location.href));
    u.searchParams.delete('token');
    u.searchParams.delete('memory');
    u.searchParams.delete('apiKey');
    u.hash = withoutCredentials(u.hash);
    return u.toString();
  } catch {
    return publicHref(window.location.origin);
  }
}

const toEntry = (m: AtlasMemory): ScrapbookEntry => ({
  id: m.id,
  title: m.title,
  narrative: m.narrative,
  place: m.place,
  timeMs: m.timeMs,
  durationMinutes: m.durationMinutes,
  timeEstimated: m.timeEstimated,
  undated: m.undated,
  day: m.day,
  travelFromPrevious: m.travelFromPrevious,
  lat: m.lat,
  lon: m.lon,
  people: m.people,
  media: m.media,
});

const NOT_KEPT = 'Not everything could be kept on this device. Export your map before you close Atlas.';
const SPAN_CLIPPED = 'Part of a trip or of the days in this scrapbook is outside the selection that this link opened. '
  + 'Only what is inside it is here.';

/** The set from before for as long as it holds the same ids, so that nothing is built again for it. */
function useSameSet(ids: ReadonlySet<string>): ReadonlySet<string> {
  const last = useRef(ids);
  if (ids.size !== last.current.size || [...ids].some((id) => !last.current.has(id))) last.current = ids;
  return last.current;
}

/** Takes the way back from XR out of the address, so that a reload opens the map as it was left. */
function dropXRReturn(): void {
  const url = new URL(location.href);
  for (const key of ['xrReturn', 'xrVisit', 't']) url.searchParams.delete(key);
  window.history.replaceState(window.history.state, '', url);
}
/** The browser's Back button opens this address again. With this it looks for what was open here, as the link back does. */
function expectXRReturn(): void {
  const url = new URL(location.href);
  url.searchParams.set('xrReturn', '1');
  window.history.replaceState(window.history.state, '', url);
}

/**
 * Companion Atlas — a social scrapbook and memory time machine. A CI-branded
 * frame around the Cesium memory globe: collect memories into a scrapbook, let
 * the Companion curate them into a journey, play it through time, and save it
 * back into Companion Memory. See docs/REDESIGN.md.
 */
export function AtlasApp() {
  const { story: loadedStory, photoClocks: storyClocks, setPhotoClock, clockPhotos, error, loading, source, isSample, memory, partial, historyGrantActive, reload } = useStory();
  // Reading mode. One decision for the whole shell rather than a `&&` per
  // surface — the surface list is an exhaustive union, so adding a panel forces
  // a decision about whether an embed shows it. See embed/embedMode.ts.
  const chrome = useMemo(() => atlasChrome(window.location.search), []);
  /** The camera and moment a shared or embedded link asked to open at. */
  const opened = useMemo(() => restoredView(window.location.search), []);
  const returnedVisit = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    return params.has('xrReturn') ? params.get('xrVisit') : null;
  }, []);
  // XR's back link is a one-time seek. An explicit shared link still owns
  // its camera and time, but a VR return must let the next visit resume.
  const xrReturn = useMemo(() => chrome.embedded || opened.camera ? null
    : new URLSearchParams(window.location.search).get('xrReturn'), [chrome.embedded, opened]);
  const fromXR = xrReturn === 'map';
  // Offered only where the device can start AR, and never in embeds, which have
  // no top bar. See renderers/useViewInAR.ts.
  const directViewInAR = useViewInAR(chrome.topBar);
  const [vrAvailable, setVrAvailable] = useState(false);
  const [handoffError, setHandoffError] = useState<string | null>(null);
  useEffect(() => {
    if (!chrome.topBar) return;
    let live = true;
    void probeXRSupport((navigator as Navigator & { xr?: XRLike }).xr).then(({ immersiveVR }) => {
      if (live) setVrAvailable(immersiveVR);
    });
    return () => { live = false; };
  }, [chrome.topBar]);
  // A Companion Memory import REPLACES the loaded story rather than merging
  // into it. `deriveModel` reads its memory list from `story.scenes` whenever
  // there are any, so an archive merged into a scened story renders as nothing;
  // the imported document has no scenes by design (`memoryToStory`), which is
  // exactly what makes the entity fallback project every row.
  const [memImport, setMemImport] = useState<MemoryImport | null>(null);

  // The importer's roster beats a second places() query — it also covers
  // places the events reference but that query never returned.
  const { places } = usePlaces(memory, memImport?.places ?? null);
  /**
   * The selection of Memory that the link opened (`memoryStart`, `memoryEnd`, `memoryBbox`, `memoryLimit`). A new
   * selection opens the page again, so it stays one for the page. Null when the link has a selection that is none.
   */
  const selection = useMemo(() => {
    try { return memoryScopeFromSearch(window.location.search); } catch { return null; }
  }, []);
  /** The stops of trips and days that the scrapbook has, which the globe need not have loaded. */
  const journeys = useJourneys(source === 'memory' ? memory : null, { clock: clockPhotos, within: selection ?? undefined });
  /** The camera clocks of the globe's photos and of those that the scrapbook's stops brought in. */
  const photoClocks = useMemo(() => (journeys.clocks.size ? new Map([...journeys.clocks, ...storyClocks]) : storyClocks),
    [journeys.clocks, storyClocks]);

  // A curated scrapbook journey temporarily takes over the globe; the loaded
  // story stays the base the scrapbook collects against.
  const [journey, setJourney] = useState<Story | null>(null);
  // Without a Memory or a linked story, Atlas opens the sample journey or the
  // person's own map, which is kept on this device. A link to a place in the
  // sample opens the sample, whichever of the two they last chose.
  const [mine, setMine] = useState(() => chrome.topBar && !opened.camera && (opened.timeMs == null || !!xrReturn) && opensOnMyMap());
  const onMyMap = isSample && !memImport && mine;
  /** Which of the two the address is about, with its camera and its time. */
  const addressed = useRef(mine);
  // Files dropped on the globe are merged into the rendered story rather than
  // kept as a side-channel, so an imported placemark is exportable, collectable,
  // and visible in a headset — the reason import lands in the model at all (see
  // interop/). They belong to their own map, so the sample shows only the ones
  // that could not be read.
  const files = useImported(isSample && chrome.interop);
  const imported = useMemo(() => isSample && !mine
    ? { ...files, items: [], layers: [], files: files.files.filter((file) => file.error) } : files, [files, isSample, mine]);
  /** Where the work of whoever is signed in to the connected Memory is kept. */
  const accountWork = workScope(memory);
  /** What came from their Memory. Their drawings are saved there too, and are on the globe already. */
  const memoryStory = useMemo(() => {
    const found = memImport?.story ?? (source === 'memory' ? loadedStory : null);
    return found && withoutDrawn(withMemories(found, journeys.memories), readItems(accountWork));
  }, [memImport, source, loadedStory, accountWork, journeys.memories]);
  const { baseStory, importedItems, names, stories, hasLocalFiles, unsavedFiles, usingLocalStory } = useMemo(
    () => resolveImportedStory(memoryStory ?? loadedStory, isSample && !memImport, imported.files, onMyMap),
    [memoryStory, loadedStory, isSample, memImport, imported, onMyMap],
  );
  const displaySample = isSample && !memImport && !onMyMap;
  /** Somebody else's story, opened from a link. */
  const sharedStory = !isSample && !memImport && source === 'story' ? new URLSearchParams(window.location.search).get('story') : null;
  /** It opens at its beginning, all in view and under its title. One's own history opens at the newest memory. */
  const told = displaySample || !!sharedStory;
  const sharedTitle = sharedStory ? loadedStory?.title : undefined;
  useEffect(() => { if (sharedTitle) document.title = `${sharedTitle} · Companion Atlas`; }, [sharedTitle]);
  /** Where drawings and scenes are kept: with their account on the connected Memory,
   *  or on this device. A shared story has a place of its own, so that its author's
   *  work and theirs stay apart. So has the sample, which stays empty: their work
   *  would show there with no way to edit it. */
  const ownWork = displaySample ? 'sample' : sharedStory ? `story:${fingerprint(sharedStory)}` : accountWork;
  // The scrapbook collects against the *base* story. If that stayed
  // `loadedStory` after an import, every collected id would resolve against a
  // story no longer on screen and the draft would silently empty.
  const baseModel = useMemo(() => baseStory ? deriveModel(baseStory) : null, [baseStory]);

  // A journey contains just its selected stops. Do not reattach unselected
  // local tracks, photos or waypoints to a private scrapbook or XR handoff.
  const story = journey ?? baseStory;
  const journeyMedia = useRef(new Map<string, AtlasMemory['media']>());
  const model = useMemo(() => {
    if (!story) return null;
    const model = deriveModel(story);
    if (journey) for (const memory of model.memories) {
      memory.media ??= journeyMedia.current.get(memory.id);
    }
    if (journey && baseModel && historyGrantActive && !memImport) {
      linkPhotoWeather(model.memories, baseModel.memories);
    }
    return model;
  }, [story, journey, baseModel, historyGrantActive, memImport]);
  const travel = useMemo(() => scrapbookPlan(story, model?.memories ?? [], !!journey), [model, story, journey]);
  // Compress long diary gaps only in a scrapbook. Preserve the normal
  // linear clock for archives, recorded tracks and authored timelines. The
  // recorded way of one leg is no such track: it plays in that leg's beat.
  const beats = useMemo(() => {
    if (!model || !travel || story?.timeline?.multiplier) return;
    if (story?.items?.some(i => i.type === 'track') && !travel.some(leg => leg.path)) return;
    const { startMs, stopMs } = model.timeline;
    const times = storyStops([startMs, ...model.memories.map(m => m.timeMs)
      .filter(ms => ms > startMs && ms < stopMs), stopMs]);
    return times.length > 1 ? times : undefined;
  }, [model, story, travel]);

  // Reduced-motion gates the app's dominant motion (time autoplay + camera
  // flights), not just the starfield.
  const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)');

  const [viewer, setViewer] = useState<Cesium.Viewer | null>(null);
  useEffect(() => watchCreditHeight(viewer), [viewer]);
  useEffect(keepKeyboardPlace, []);
  const [tilted, setTilted] = useState(false);
  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return;
    const sync = () => {
      const { camera, scene } = viewer;
      if (scene.mode === Cesium.SceneMode.SCENE2D) { setTilted(false); return; }
      if (scene.mode === Cesium.SceneMode.SCENE3D) {
        const center = new Cesium.Cartesian2(scene.canvas.clientWidth / 2, scene.canvas.clientHeight / 2);
        const ray = camera.getPickRay(center);
        const target = (ray && scene.globe.pick(ray, scene))
          || camera.pickEllipsoid(center, scene.globe.ellipsoid);
        if (target) {
          // camera.pitch is relative to the camera's own tangent plane. At
          // whole-globe height it can still read near -90 after lookAt tilted
          // around a distant target. Measure the actual target-relative angle.
          const fromTarget = Cesium.Cartesian3.subtract(camera.positionWC, target, new Cesium.Cartesian3());
          setTilted(Cesium.Cartesian3.angleBetween(fromTarget, target) > Cesium.Math.toRadians(15));
          return;
        }
      }
      setTilted(camera.pitch > Cesium.Math.toRadians(-75));
    };
    sync();
    const removeChanged = viewer.camera.changed.addEventListener(sync);
    const removeMorph = viewer.scene.morphComplete.addEventListener(sync);
    return () => { removeChanged(); removeMorph(); };
  }, [viewer]);
  // "Show my location" and "Nearby memories": in memory only, foreground only.
  // See location/useDeviceLocation.ts.
  const showDevice = useRef<(at: DevicePosition) => void>(() => {});
  const openAlert = useRef<(memoryId: string) => void>(() => {});
  const device = useDeviceLocation({
    viewer,
    memories: model?.memories,
    onFirstFix: useCallback((at: DevicePosition) => showDevice.current(at), []),
    onAlertOpened: useCallback((memoryId: string) => openAlert.current(memoryId), []),
  });
  /** Where the map went for "Show my location", and the last position after that. */
  const wentToDevice = useRef<LatLon[]>([]);
  const lastFix = useRef<DevicePosition | null>(null);
  lastFix.current = device.position ?? lastFix.current;
  /** The viewer that is on its way there. */
  const goingToDevice = useRef<Cesium.Viewer | null>(null);
  /** Where they are, for a map that cannot go there yet. */
  const deviceWaits = useRef<DevicePosition | null>(null);
  const [offlinePack, setOfflinePack] = useState(savedMap);
  const [basemap, setBasemap] = useState<string>(() => offlinePack ? 'saved' : DEFAULT_BASEMAP);
  const [satelliteSource, setSatelliteSource] = useState<SatelliteSource>(() => satelliteTiles().provider);
  // Projection. Starts on the globe because that is what Atlas is for; a story
  // that is really a map is one click from being read as one.
  const [sceneMode, setSceneMode] = useState<SceneModeName>('3d');
  const [sunLighting, setSunLighting] = useState(true);
  const [buildings, setBuildings] = useState(false);
  const [buildingsError, setBuildingsError] = useState<string | null>(null);
  const [layersOpen, setLayersOpen] = useState(false);
  // Images are off by default: an uploaded photo used to land on the globe
  // the instant it had no scene, with no way to turn it back off.
  const [hiddenCategories, setHiddenCategories] = useState<ReadonlySet<AuthoredCategory>>(
    () => new Set(['photo']),
  );
  const toggleVisibilityCategory = useCallback((category: AuthoredCategory) => {
    setHiddenCategories((current) => {
      const next = new Set(current);
      if (next.has(category)) next.delete(category); else next.add(category);
      return next;
    });
  }, []);

  // "What was this place to me": the other memories sharing the focused
  // memory's place, which is how a real archive is actually structured — a
  // handful of venues returned to dozens of times.
  // Name the memories the server could not place, from the Places already
  // loaded for the places layer — no extra request. Without this a delivery
  // renders as "Unnamed location" even when a known venue sits metres away.
  // Two passes, in this order and not the other. `applyMemoryPlaces` is the
  // *exact* join — CI-Server told us which place each memory belongs to — and
  // `MediaItem` has no `placeId` field to carry it, so without this a photo's
  // real place is structurally lost and it falls into "no place" even though
  // the server knew. `nameUnplacedMemories` is the 150m proximity guess, and a
  // guess must only ever fill what the exact join left empty.
  const memoriesNamed = useMemo(
    () => (model
      ? nameUnplacedMemories(
          applyMemoryPlaces(model.memories, memImport?.placeOfMemory ?? new Map()),
          places,
        )
      : []),
    [model, places, memImport],
  );

  const placeIndex = useMemo(() => {
    const summaries = placeSummaries(memoriesNamed);
    // The local tally only counts memories currently loaded (the client pages a
    // bounded window), so it under-reports: a venue visited 50 times shows 37.
    // CI-Server's Places API carries the true lifetime count, so prefer it and
    // keep the local figure only as the offline fallback.
    const byId = new Map(places.map((p) => [p.id, p]));
    for (const s of summaries) {
      const server = byId.get(s.id);
      if (!server) continue;
      if (server.visitStats?.visitCount) s.visits = server.visitStats.visitCount;
      const first = instantMs(server.visitStats?.firstVisitAt ?? '');
      const last = instantMs(server.visitStats?.lastVisitAt ?? '');
      if (Number.isFinite(first)) s.firstMs = Math.min(s.firstMs, first);
      if (Number.isFinite(last)) s.lastMs = Math.max(s.lastMs, last);
      if (server.name) s.name = server.name;
    }
    return new Map(summaries.map((p) => [p.id, p]));
  }, [memoriesNamed, places]);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  // Named-places layer: opt-in (the memory layer is the primary surface), and
  // its own focus state — independent of `focusedId`/`focused`, which are memory-only.
  const [showPlaces, setShowPlaces] = useState(false);
  // Off by default. A Google Timeline import has thousands of visits. They load only when asked for.
  const [showVisits, setShowVisits] = useState(false);
  // An import from the Import drawer keeps the layer to its own dates and area.
  const timelineVisits = useTimelineVisits(memory, viewer, showVisits && !displaySample, memImport ? memImport.asked ?? {} : undefined);
  // The globe's own load leaves Timeline visits out. Come back empty, it may be that they are all there is.
  const visitsOnly = useTimelineVisitCount(memory, source === 'memory' && !loading && !memImport && model?.memories.length === 0);
  const [focusedPlace, setFocusedPlace] = useState<Place | null>(null);
  const [searchedPlace, setSearchedPlace] = useState<GeoPlace | null>(null);
  // The camera can show the whole journey or a freely explored area while the
  // clock still has an active memory. Do not label those views as that memory.
  const [viewContext, setViewContext] = useState<'memory' | 'overview' | 'free'>('overview');
  // The connect sheet, opened from the demo badge or the welcome card.
  const [connectOpen, setConnectOpen] = useState(false);
  // A clicked note's full text, docked in the same slot as `focusedPlace` —
  // its label on the globe is cropped (see `cropNoteLabel`), so this is where
  // the rest of it goes. `Item` rather than a plain string: `NoteCard` also
  // wants the title, if the note has one.
  const [focusedNote, setFocusedNote] = useState<(Item & { type: 'note' }) | null>(null);
  const [currentMs, setCurrentMs] = useState<number>(NaN);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [globeStatus, setGlobeStatus] = useState<GlobeStatus>('loading');
  /** They carry on without the map, so nothing waits for it any more. */
  const noMap = globeStatus === 'off';
  const [mapWarning, setMapWarning] = useState<string | null>(null);
  const [failedLayers, setFailedLayers] = useState<ReadonlySet<string>>(new Set());
  const [weatherEffects, setWeatherEffects] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [showTrail, setShowTrail] = useState(true);
  const [followTravel, setFollowTravel] = useState(!reduceMotion);
  const leg = travel && showTrail ? activeLeg(travel, currentMs) : undefined;

  const [journalOpen, setJournalOpen] = useState(false);
  const [cleanView, setCleanView] = useState(false);
  const reachedEnd = useRef(false);
  /** The globe has been on the screen. Taking it off again would start another one from nothing. */
  const shown = useRef(false);
  const mapKey = baseStory && !chrome.embedded && !hasLocalFiles && !memImport
    ? resumeKey(memory?.url ?? (displaySample ? 'demo' : 'story'), baseStory.id) : null;
  const positionKey = journey ? null : mapKey;
  /** The viewer that changes its projection before it flies on, and the flight that waits for that. */
  const restoring = useRef<Cesium.Viewer | null>(null);
  const laterFlight = useRef<(() => void) | null>(null);
  // A demo starts still: the visitor chooses the moment, and the globe does not fly off
  // on its own before anyone has read what they are looking at.
  const [playing, setPlaying] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [gallery, setGallery] = useState<AtlasMemory[]>([]);
  const [lightbox, setLightbox] = useState<AtlasMemory | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  /**
   * Which of the four right-anchored drawers is open, or none.
   *
   * One state rather than four independent booleans, because all four render
   * at the identical spot (`top:14px; right:14px`, same z-index) — that is
   * what "the left nav buttons do not work cleanly" was: People and Collections
   * closed each other by hand-written pairs of setters, but Scenes and Import &
   * export did not, so opening Scenes over an open Import panel left the import
   * panel state-open and invisible underneath it, and closing Scenes again
   * brought it back looking like it had appeared from nowhere. A single value
   * makes "more than one open" impossible to represent, so that class of bug
   * cannot come back by someone forgetting to add a `setXOpen(false)` at a new
   * call site.
   */
  const [openDrawer, setOpenDrawer] = useState<'scrapbook' | 'people' | 'scenes' | 'interop' | null>(null);
  const sbOpen = openDrawer === 'scrapbook';
  const peopleOpen = openDrawer === 'people';
  const scenesOpen = openDrawer === 'scenes';
  const interopOpen = openDrawer === 'interop';
  /** Toggle: clicking the button for the open drawer closes it; clicking any
   *  other one switches to it. */
  const toggleDrawer = useCallback(
    (id: 'scrapbook' | 'people' | 'scenes' | 'interop') => { setJournalOpen(false); setOpenDrawer((cur) => (cur === id ? null : id)); },
    [],
  );
  /** Close one specific drawer — a no-op if a different one is open (or none),
   *  so an X button never reopens something else by accident. */
  const closeDrawer = useCallback(
    (id: 'scrapbook' | 'people' | 'scenes' | 'interop') => setOpenDrawer((cur) => (cur === id ? null : cur)),
    [],
  );
  const [shareOpen, setShareOpen] = useState(false);
  const [shareCamera, setShareCamera] = useState<Camera | null>(null);
  const [presenting, setPresenting] = useState(false);
  const [guided, setGuided] = useState(false);
  const follow = followTravel && showTrail && !reduceMotion && sceneMode === '3d' && !presenting;

  const [drawing, setDrawing] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>({ s: 'idle' });
  /** Counts the edits: the journey can change while it is being saved. */
  const edits = useRef(0);
  const lastSync = useRef(0);
  const flownToRef = useRef<string | null>(null);
  /** What somebody has chosen: the memory they opened, the time, the projection and the speed. Atlas sets others by itself. */
  const chosen = useRef<{ id?: string | null; ms?: number; mode?: SceneModeName; rate?: number }>({});
  /** Where a guided journey is. */
  const slideRef = useRef<DeckSlide | null>(null);
  const introDone = useRef(false);
  /** Whether the URL's `?view=` has been honoured. Deliberately separate from
   *  `introDone`, which is reset every time a journey is played so the new
   *  story gets its own opening flight: a restored view is a fact about *this
   *  page load*, and re-applying it on every journey would fight the journey. */
  const openedDone = useRef(false);
  const lightboxRef = useRef<AtlasMemory | null>(null);
  lightboxRef.current = lightbox;
  /** journey scene id → base memory id, for the currently playing journey. */
  const journeyMapRef = useRef(new Map<string, string>());
  /** A journey that was saved has its own words, whatever the scrapbook says by now. */
  const savedJourney = useRef(false);

  // Scope the draft to the story it collects from — memory ids only mean
  // something within one story, so a global draft counted memories the current
  // story can't resolve. Their own map has one draft, whatever files are on it.
  // A map that somebody saved as a story file has the id of every own map, and
  // the draft under that id is of the one on this device.
  const linkedId = sharedStory && baseStory?.id !== OWN_MAP ? baseStory?.id : undefined;
  const onMap = useMemo(() => baseModel ? {
    memories: baseModel.memories, covered: baseModel.covered, names,
    drafts: usingLocalStory ? names.stories : linkedId ? [linkedId] : [],
  } : undefined, [baseModel, names, usingLocalStory, linkedId]);
  const sbScope = baseStory && source === 'memory' ? localHandoffScope(baseStory, source, memory)
    : usingLocalStory ? OWN_MAP : sharedStory ? ownWork : baseStory?.id ?? null;
  const sb = useScrapbook(sbScope, onMap);
  // What they chose to share near home and work after all, for every copy that leaves this map.
  const keptBack = usePutBack(sbScope);
  const leaving = useMemo(() => ({ memory, putBack: keptBack.putBack, add: keptBack.add, remove: keptBack.remove }),
    [memory, keptBack.putBack, keptBack.add, keptBack.remove]);
  useEffect(() => { journeys.want(sb.spans); }, [journeys.want, sb.spans]);

  // Detail opens only for a memory the reader chooses. An implicit featured
  // memory left a stale inspector over the map after Explore or a time scrub.
  const focused: AtlasMemory | null = useMemo(() => {
    if (!model) return null;
    return memoriesNamed.find((m) => m.id === focusedId) ?? null;
  }, [model, focusedId, memoriesNamed]);

  const related = useMemo(
    () => (focused && !focused.undated
      ? memoriesAround(memoriesNamed.filter(m => m.id !== focused.id && !m.undated), focused.timeMs, 4) : []),
    [memoriesNamed, focused],
  );

  const [sound, setSound] = useState(soundEnabled);
  const [rooftop, setRooftop] = useState<RooftopStatus | null>(null);
  /** Nobody has gone to a place or opened anything, so the map's title is on the screen. */
  const titled = !presenting && chrome.topBar && !focused && !openDrawer && !journalOpen && !drawing &&
    !journey && !searchedPlace && !focusedPlace && !focusedNote && viewContext === 'overview';
  const [routeIntro, setRouteIntro] = useState<HTMLElement | null>(null);
  const [exploreButtons, setExploreButtons] = useState<HTMLElement | null>(null);
  const [mapNotice, setMapNotice] = useState<HTMLElement | null>(null);
  const cancelRooftop = useRef<() => void>(() => {});
  const approach = rooftop?.phase === 'sampling' || rooftop?.phase === 'flying';
  useEffect(() => {
    if (!rooftop || approach) return;
    const timer = window.setTimeout(() => setRooftop(null), 4200);
    return () => clearTimeout(timer);
  }, [rooftop, approach]);
  useEffect(() => {
    setRooftop(null);
    return () => { cancelRooftop.current(); };
  }, [viewer, positionKey, story?.id, focusedId, focused?.lat, focused?.lon, sceneMode, presenting]);
  const [gpu, setGpu] = useState(false);
  const [enhanced, setEnhanced] = useState(skyWanted);
  const [physicalSky, setPhysicalSky] = useState(false);
  useEffect(() => {
    setGpu(false);
    if (!viewer || viewer.isDestroyed() || !enhanced || chrome.embedded) return;
    return mountOrbitalLight(viewer, setGpu, physicalSky);
  }, [viewer, enhanced, chrome.embedded, physicalSky]);
  const toggleSound = () => {
    setSoundEnabled(!sound);
    setSound(!sound);
  };
  const canConnect = memoryConnectAvailable();
  const [shortcuts, setShortcuts] = useState(shortcutsEnabled);
  const toggleShortcuts = () => {
    rememberShortcuts(!shortcuts);
    setShortcuts(!shortcuts);
  };
  const phone = useMediaQuery(PHONE);

  // The scrapbook always collects against the *base* story, so a draft survives
  // playing a journey built from it.
  const captions = useMemo(() => new Map(sb.draft.captions.map(c => [c.id, c.text])), [sb.draft.captions]);
  const sbEntries = useMemo(() => {
    if (!baseModel) return [];
    const originals = new Map(baseModel.memories.map(m => [m.id, m]));
    return sb.draft.memoryIds
      .map(id => {
        const original = originals.get(id);
        const narrative = captions.get(id);
        // A visit has no picture of its own. The first photo taken during it is the picture of its stop.
        const media = original && !original.media ? visitPicture(originals.get(journeys.pictures.get(id) ?? '')) : undefined;
        return original && (narrative || media) ? { ...original, ...(narrative ? { narrative } : {}), ...(media ? { media } : {}) } : original;
      })
      .filter((m): m is AtlasMemory => !!m);
  }, [baseModel, sb.draft.memoryIds, captions, journeys.pictures]);

  const peopleGroups = useMemo(() => (baseModel ? groupByPerson(baseModel.memories) : []), [baseModel]);

  /**
   * Which authored scenes are included as journey stops, alongside collected
   * memories. A working choice like `selectedSceneId`, which does not survive a
   * reload, as what somebody collected does (`scrapbook/book.ts`). Deliberate:
   * unlike collecting a memory (one click, from anywhere, meant to stick), this
   * is made from inside the drawer you are about to act from, and checking a
   * few boxes again is little work.
   */
  const [journeySceneIds, setJourneySceneIds] = useState<ReadonlySet<string>>(() => new Set());
  /** The scenes that were chosen when the scrapbook was cleared. */
  const cleared = useRef<ReadonlySet<string>>(new Set());
  const toggleJourneyScene = useCallback((id: string) => {
    setJourneySceneIds((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);

  // Overlays that follow the clock: the scrapbook shows the memories nearest the
  // playhead and the place chip names the current place, so scrubbing/playing
  // repopulates them.
  const photographs = useMemo(() => memoriesNamed.filter(m => mediaThumb(m) && canLocate(m)), [memoriesNamed]);
  const scrapbook = useMemo(() => {
    // In the world view spread postcards over cities. Nearby, show the
    // actual photos around this part of the story, including repeat visits.
    if (viewContext !== 'overview') return memoriesAround(photographs, currentMs, 12);
    const sites = new Map<string, AtlasMemory>();
    for (const m of photographs) {
      const key = m.place || m.placeId || m.id;
      const previous = sites.get(key);
      if (!previous || (previous.undated ? !m.undated
        : !m.undated && Math.abs(m.timeMs - currentMs) < Math.abs(previous.timeMs - currentMs))) sites.set(key, m);
    }
    return memoriesAround([...sites.values()], currentMs, 36);
  }, [photographs, currentMs, viewContext]);
  // The chip names the place the user is actually looking at. It used to track
  // only the clock playhead, so clicking a pin left it naming a different
  // memory than the inspector — two competing "current" labels on screen at
  // once. An explicit selection wins; with none, it follows playback.
  const currentPlace = useMemo(
    () => (focusedId && focused ? focused : model ? activeMemoryAt(model.memories, currentMs) : null),
    [model, currentMs, focusedId, focused],
  );
  // The sky follows the playhead even when the detail card is closed.
  const weather = useWeather(searchedPlace || viewContext !== 'memory' ? null : currentPlace, Number.isFinite(currentMs) ? currentMs : undefined);
  // The card describes the stop's timestamp, even while the sky follows
  // a playhead that is travelling towards the next memory.
  const visitWeather = useWeather(focused);

  // A new globe has a clock of its own, which begins at the time that somebody has chosen by then.
  useEffect(() => {
    const { ms } = chosen.current;
    if (viewer && !viewer.isDestroyed() && ms != null) viewer.clock.currentTime = Cesium.JulianDate.fromDate(new Date(ms));
  }, [viewer]);

  // Sync React state from the Cesium clock (throttled) so the Time Machine + the
  // "sky follows the moment" readout track playback.
  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return;
    const clock = viewer.clock;
    if (reduceMotion) clock.shouldAnimate = false;
    setCurrentMs(clockMs(clock.currentTime));
    setPlaying(clock.shouldAnimate);
    let previousTick = performance.now();
    const onTick = () => {
      const now = performance.now();
      if (beats && clock.shouldAnimate && clock.canAnimate) {
        // Don't race across stops after a suspended tab or a stalled tile load.
        const elapsed = Math.max(0, Math.min(250, now - previousTick));
        const ms = clockMs(clock.currentTime);
        const next = advanceStoryTime(beats, ms, playbackRate * elapsed / storyPlaybackDuration(beats.length));
        clock.currentTime = Cesium.JulianDate.fromDate(new Date(Math.round(next)));
      }
      previousTick = now;
      // Publish the final tick even when it lands inside the throttle window.
      const boundary = playbackRate < 0
        ? Cesium.JulianDate.lessThanOrEquals(clock.currentTime, clock.startTime)
        : Cesium.JulianDate.greaterThanOrEquals(clock.currentTime, clock.stopTime);
      if (clock.shouldAnimate && boundary) {
        if (clock.clockRange === Cesium.ClockRange.LOOP_STOP) {
          clock.currentTime = Cesium.JulianDate.clone(playbackRate < 0 ? clock.stopTime : clock.startTime);
        } else {
          clock.shouldAnimate = false;
          reachedEnd.current = true;
        }
      }
      if (!reachedEnd.current && now - lastSync.current < 100) return;
      lastSync.current = now;
      setCurrentMs(clockMs(clock.currentTime));
      setPlaying(clock.shouldAnimate);
    };
    clock.onTick.addEventListener(onTick);
    return () => {
      clock.onTick.removeEventListener(onTick);
    };
  }, [viewer, reduceMotion, beats, playbackRate]);

  // Apply the *current story's* clock explicitly. Cesium's automatic
  // data-source clock tracking is off (the memory layer was stealing it, which
  // left the viewer one story behind on every swap), so the app is the single
  // owner of range/pacing/bounds — and it re-applies on each story change.
  useEffect(() => {
    if (!model || !story) return;
    const { startMs, stopMs } = model.timeline;
    if (!Number.isFinite(startMs) || !Number.isFinite(stopMs)) return;
    // A place can have a date that its story's own clock leaves out. There the playhead may stand too.
    const outside = (ms: number) => (ms < startMs || ms > stopMs) && !happensAt(model.memories, ms);
    // Without the map there is only the time bar to set.
    if (noMap) setCurrentMs((ms) => (outside(ms) ? startMs : ms));
    if (!viewer || viewer.isDestroyed()) return;
    const clock = viewer.clock;
    const start = Cesium.JulianDate.fromDate(new Date(startMs));
    const stop = Cesium.JulianDate.fromDate(new Date(Math.max(stopMs, startMs + 1000)));
    const spanSec = Math.max(1, (stopMs - startMs) / 1000);
    clock.startTime = start;
    clock.stopTime = stop;
    // Only loop when the story asks to; otherwise play once and stop.
    clock.clockRange = story.timeline?.loop === true ? Cesium.ClockRange.LOOP_STOP : Cesium.ClockRange.CLAMPED;
    // The scrapbook clock above owns time when stops have equal screen space.
    clock.multiplier = beats ? 0 : (Math.abs(story.timeline?.multiplier ?? 0) || spanSec / PLAYBACK_SECONDS) * playbackRate;
    // Bring the playhead into the new story's window.
    if (outside(clockMs(clock.currentTime))) {
      clock.currentTime = Cesium.JulianDate.clone(start);
      setCurrentMs(startMs);
    }
  }, [viewer, noMap, model, story, playbackRate, beats]);

  // A tab can close during a long transfer. Resume at the chosen place,
  // never at an arbitrary point on the arc between memories.
  const arrival = useRef<{ id: string; pose: Camera } | null>(null);
  const flyTo = useCallback((m: Pick<AtlasMemory, 'id' | 'lat' | 'lon'>) => {
    if (!viewer || viewer.isDestroyed() || m.lat == null || m.lon == null) return;
    // Preserve a reader's close-up when choosing another nearby moment. From
    // orbit, arrive at regional scale rather than the old 1,800 km altitude,
    // which made every selected memory look like a continent-wide overview.
    cancelRooftop.current();
    const currentHeight = viewer.camera.positionCartographic.height;
    const maxHeight = usingLocalStory ? 12_000 : 18_000;
    const height = offlinePack
      ? (coversPlace(offlinePack, m.lat, m.lon) ? offlinePack.radiusKm * 1400 : 5_000_000)
      : Math.max(clearDistance(viewer),
        Number.isFinite(currentHeight) ? Cesium.Math.clamp(currentHeight, 3_000, maxHeight) : maxHeight);
    const from = viewer.camera.positionCartographic;
    const angular = Cesium.Cartesian3.angleBetween(
      Cesium.Cartesian3.fromRadians(from.longitude, from.latitude),
      Cesium.Cartesian3.fromDegrees(m.lon, m.lat),
    );
    const zoomChange = Number.isFinite(currentHeight) && currentHeight > 0
      ? Math.abs(Math.log10(currentHeight / height)) : 0;
    const duration = Cesium.Math.clamp(0.7 + angular / Math.PI * 1.3 + Math.min(3, zoomChange) * .28, .7, 2.4);
    cue('fly');
    const target = { id: m.id, pose: { lon: m.lon, lat: m.lat, height, pitch: -90, heading: 0 } };
    arrival.current = target;
    const end = () => { if (arrival.current === target) arrival.current = null; };
    void viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(m.lon, m.lat, height),
      complete: () => { end(); if (!reduceMotion) cue('arrive'); }, cancel: end,
      duration: reduceMotion ? 0 : duration,
    });
  }, [viewer, reduceMotion, usingLocalStory, offlinePack]);

  // The palette can now find a place that is in no story at all — the first
  // time the camera can be asked somewhere nothing is pinned. A place with an
  // extent gets framed by its box; a point (an address, a POI) gets the same
  // fixed altitude a memory does, because flying to the 20m "box" around a
  // house puts the camera inside the roof. A degenerate box, or one crossing
  // the antimeridian (east < west), falls back to the point rather than handing
  // Cesium a rectangle it will read the long way round.
  /** What to fit into the free part of the screen, or the whole map without points. The camera waits until
   *  the title or the card that belongs to it is on the screen, because the places go beside it. */
  const [framing, setFraming] = useState<{ points?: Cesium.Cartesian3[] } | null>(null);

  // "Show Timeline visits" on a globe with nothing else: the camera goes to them once they are in.
  // From far away a town's visits are one ring.
  const frameVisits = useRef(false);
  const showOnlyVisits = useCallback(() => { frameVisits.current = true; setShowVisits(true); }, []);
  useEffect(() => {
    if (!frameVisits.current || timelineVisits.loading) return;
    if (timelineVisits.error || timelineVisits.unsupported) { frameVisits.current = false; return; }
    if (!timelineVisits.visits.length) return;
    frameVisits.current = false;
    setFraming({ points: timelineVisits.visits.map((v) => Cesium.Cartesian3.fromDegrees(v.position.lon, v.position.lat)) });
  }, [timelineVisits]);

  const flyToGeoPlace = useCallback((gp: GeoPlace) => {
    if (!viewer || viewer.isDestroyed()) return;
    const terrain = viewer.scene.globe.getHeight(Cesium.Cartographic.fromDegrees(gp.lon, gp.lat)) ?? 0;
    // On a map without much detail, a small box is a point as well.
    const clear = clearDistance(viewer);
    const view = placeView(gp, clear / 111_000);
    void viewer.camera.flyTo({
      destination: typeof view === 'object'
        ? Cesium.Rectangle.fromDegrees(view.west, view.south, view.east, view.north)
        : Cesium.Cartesian3.fromDegrees(gp.lon, gp.lat, view ?? Math.max(2_400, clear) + Math.max(0, terrain)),
      duration: reduceMotion ? 0 : 1.6,
    });
  }, [viewer, reduceMotion]);

  const flyToPlace = useCallback((p: Place) => {
    if (!viewer || viewer.isDestroyed() || !story || p.latitude == null || p.longitude == null) return;
    if (isFilePlace(p)) {
      if (isPin(p)) { flyTo({ id: p.id, lat: p.latitude, lon: p.longitude }); return; }
      const points = framePoints({ ...story, items: [p.item], media: [], scenes: [] });
      setFraming({ points: points.map((at) => Cesium.Cartesian3.fromDegrees(at.lon, at.lat)) });
      return;
    }
    void viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(p.longitude, p.latitude, 120_000),
      duration: reduceMotion ? 0 : 1.6,
    });
  }, [viewer, story, reduceMotion, flyTo]);

  // One switch, two places to reach it: the layers menu (where map layers
  // live) and the time bar (where the moment lives). Same state, so they can
  // never disagree about whether the globe is lit for the moment on screen.
  const toggleSun = useCallback(() => setSunLighting((v) => !v), []);

  const closePlace = useCallback(() => setFocusedPlace(null), []);
  const openPlace = useCallback((place: Place) => {
    setSearchedPlace(null);
    setViewContext('free');
    setFocusedId(null);
    setFocusedNote(null);
    setFocusedPlace(place);
  }, []);
  const togglePlaces = useCallback(() => setShowPlaces((v) => !v), []);
  const toggleVisits = useCallback(() => setShowVisits((v) => !v), []);

  const scrub = useCallback((ms: number) => {
    if (!Number.isFinite(ms)) return;
    setSearchedPlace(null);
    setViewContext('memory');
    setCurrentMs(ms);
    // Scrubbing moves the timeline, so the card follows the time. A memory picked earlier
    // stayed on screen after the clock had moved past it.
    setFocusedId(null);
    if (viewer && !viewer.isDestroyed()) viewer.clock.currentTime = Cesium.JulianDate.fromDate(new Date(ms));
  }, [viewer]);

  // Selecting a memory jumps the clock to its instant (so the terminator follows
  // the moment) and flies the camera. `flownToRef` keeps the playback fly-through
  // from immediately re-flying the same memory.
  const select = useCallback((m: AtlasMemory) => {
    flownToRef.current = m.id;
    chosen.current = { ...chosen.current, id: m.id, ms: m.offClock ? chosen.current.ms : m.timeMs };
    setJournalOpen(false);
    setOpenDrawer(null);
    setFocusedPlace(null);
    setFocusedNote(null);
    if (m.offClock) {
      // Nobody knows when this was, so the clock stays where it is.
      setSearchedPlace(null);
      setViewContext('memory');
    } else {
      // Scrubbing clears the card, so the memory is focused after the scrub. Set first,
      // the card was cleared straight away and picking a memory never opened it.
      scrub(m.timeMs);
    }
    setFocusedId(m.id);
    flyTo(m);
  }, [flyTo, scrub]);

  const pause = useCallback(() => {
    if (viewer && !viewer.isDestroyed()) viewer.clock.shouldAnimate = false;
    setPlaying(false);
  }, [viewer]);

  // A pointer drag or wheel gesture must take the camera immediately. Pausing
  // the clock alone left Cesium's current flight running for up to 1.6 seconds,
  // so the globe kept moving against the reader's hand.
  const stopMotion = useCallback(() => {
    pause();
    cancelRooftop.current();
    if (viewer && !viewer.isDestroyed()) viewer.camera.cancelFlight();
  }, [pause, viewer]);

  const chooseMap = (map: string, pack: MapPack | null = null) => {
    setMapWarning(null);
    if (serverMaps) rememberMap(pack);
    setOfflinePack(pack);
    setBasemap(map);
  };
  const selectArea = (pack: MapPack | null) => {
    stopMotion();
    setRooftop(null);
    setBuildings(false);
    setBuildingsError(null);
    chooseMap(pack ? 'saved' : 'natural', pack);
    if (!pack || !viewer || viewer.isDestroyed()) return;
    setLayersOpen(false);
    setSearchedPlace(null);
    setViewContext('free');
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(pack.lon, pack.lat, pack.radiusKm * 1400),
      orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
      duration: reduceMotion ? 0 : 1.15,
    });
  };

  // Only offer to enable the layer where the reader can also switch it off.
  const rooftop3D = !offlinePack && buildingsAvailable && chrome.topBar && !chrome.embedded;
  const approachPlace = (location: { id?: string; lat?: number; lon?: number }) => {
    if (!viewer || viewer.isDestroyed()) return;
    stopMotion();
    reachedEnd.current = false;
    if (location.id) {
      flownToRef.current = location.id;
      setViewContext('memory');
    }
    cue('fly');
    // The explicit 3D action starts both operations. The flight waits for
    // the mesh, even if the layer was off at the time of the click. Cancel
    // on a manual toggle or failure below, never on our own enable.
    if (rooftop3D && !buildings) {
      setBuildingsError(null);
      setBuildings(true);
    }
    cancelRooftop.current = flyToRooftop(viewer, location, {
      buildings: buildings || rooftop3D, reduceMotion, onStatus: event => {
        setRooftop(event.phase === 'cancelled' ? null : event);
        if (event.phase === 'arrived') cue('arrive');
      },
    });
  };

  const play = useCallback(() => {
    if (viewer && !viewer.isDestroyed()) viewer.clock.shouldAnimate = true;
    setSearchedPlace(null);
    setViewContext('memory');
    setPlaying(true);
  }, [viewer]);

  // A user-initiated jump: select + pause, so the camera settles on the memory
  // instead of the playback fly-through carrying on.
  const inspect = useCallback((m: AtlasMemory) => { select(m); pause(); }, [select, pause]);
  /** The list closes and takes the pressed row with it, so the keyboard goes on in the card. After a click it goes on with the map. */
  const inspectFromList = useCallback((m: AtlasMemory) => {
    inspect(m);
    if (byMouse()) return;
    requestAnimationFrame(() => {
      for (const part of document.querySelectorAll<HTMLElement>('.atlas-insp-peek, .memory-scroll')) part.focus({ preventScroll: true });
    });
  }, [inspect]);

  const goToPlace = useCallback((place: Place) => {
    stopMotion();
    setJournalOpen(false);
    setOpenDrawer(null);
    openPlace(place);
    flyToPlace(place);
    requestAnimationFrame(() => document.querySelector<HTMLElement>('.place-card')?.focus({ preventScroll: true }));
  }, [stopMotion, openPlace, flyToPlace]);

  // Turning on "Show my location" takes the map there once. After that only the dot moves.
  showDevice.current = (at) => {
    if (!viewer || viewer.isDestroyed() || !openedDone.current || restoring.current === viewer) { deviceWaits.current = at; return; }
    const { lat, lon } = at;
    stopMotion();
    setSearchedPlace(null);
    setViewContext('free');
    if (phone) setLayersOpen(false);
    // Opened up on a phone, the card of a memory lies over the middle of the map.
    escapePageLayer('.memory-detail.mobile-expanded');
    cue('fly');
    wentToDevice.current.push({ lat, lon });
    goingToDevice.current = viewer;
    const there = () => { goingToDevice.current = null; };
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(lon, lat, Math.max(5_000, clearDistance(viewer))),
      duration: reduceMotion ? 0 : 1.6,
      complete: there,
      cancel: there,
    });
  };
  openAlert.current = (memoryId) => {
    const memory = memoriesNamed.find((m) => m.id === memoryId);
    if (!memory) return;
    setLayersOpen(false);
    setOpenDrawer(null);
    setPresenting(false);
    inspect(memory);
  };

  /**
   * Where the globe is pointed, in degrees, or null if it is pointed at space.
   *
   * `pickEllipsoid` on the centre of the canvas rather than the camera's own
   * ground track: at an oblique pitch those are different places, and the one a
   * person means by "here" is the one in the middle of their screen. Falls back
   * to the camera's own position when the centre ray misses the globe entirely
   * (a horizon-grazing view), and returns null only when even that is
   * unreadable — which the caller reports rather than papering over with 0,0,
   * a spot in the Gulf of Guinea.
   */
  const viewCentre = useCallback((): { lat: number; lon: number } | null => {
    if (!viewer || viewer.isDestroyed()) return null;
    const { scene, camera } = viewer;
    const canvas = scene.canvas;
    const centre = new Cesium.Cartesian2(canvas.clientWidth / 2, canvas.clientHeight / 2);
    const hit = camera.pickEllipsoid(centre, scene.globe.ellipsoid);
    const carto = hit
      ? Cesium.Cartographic.fromCartesian(hit)
      : camera.positionCartographic;
    if (!carto || !Number.isFinite(carto.latitude) || !Number.isFinite(carto.longitude)) return null;
    return {
      lat: Cesium.Math.toDegrees(carto.latitude),
      lon: Cesium.Math.toDegrees(carto.longitude),
    };
  }, [viewer]);

  // "Fit all places": frame the camera on every located memory at once.
  /** What they have drawn, for framing. `draw` itself is created further down. */
  const drawn = useRef<Item[]>([]);
  /** The stop on the time bar: the side that a globe shows of places all around it. */
  const here = useRef(currentPlace); here.current = currentPlace;
  const wholeMap = useCallback((): WholeMap => {
    const points = story ? framePoints(drawn.current.length ? mergeAuthoredItems(story, drawn.current) : story) : [];
    const on = (p: { lat: number; lon: number }) => Cesium.Cartesian3.fromDegrees(p.lon, p.lat);
    // An empty map is the whole globe.
    if (!points.length) return { places: WHOLE_GLOBE.map(on) };
    const { lat, lon } = here.current ?? {};
    return { places: points.map(on), here: on(lat != null && lon != null ? { lat, lon } : points[0]!) };
  }, [story]);
  const closePanels = useCallback(() => { setOpenDrawer(null); setJournalOpen(false); setLightbox(null); }, []);
  const closeCard = useCallback(() => {
    setSearchedPlace(null);
    setFocusedId(null);
    setFocusedPlace(null);
    setFocusedNote(null);
  }, []);
  /** The whole map in view. A panel stays open: Atlas does this by itself, too, once there is a globe. */
  const showAll = useCallback(() => {
    if (!story || !noMap && (!viewer || viewer.isDestroyed())) return;
    cancelRooftop.current();
    laterFlight.current = deviceWaits.current = null;
    pause();
    closeCard();
    setViewContext('overview');
    cue('return');
    setFraming({});
  }, [viewer, noMap, story, pause, closeCard]);
  const [frameImportVersion, setFrameImportVersion] = useState(0);
  /** Why the whole map comes into view: somebody asked for it, or files came, or the kept files did after all. */
  const toFrame = useRef<'asked' | 'files' | 'late' | null>(null);
  /** What is open closes now, and the map follows as soon as there is a globe. */
  const requestFrameImported = useCallback(() => {
    closePanels();
    closeCard();
    pause();
    deviceWaits.current = null;
    toFrame.current = 'asked';
    setFrameImportVersion((v) => v + 1);
  }, [closePanels, closeCard, pause]);
  /** "Fit all": the whole map in place of what is open. */
  const frameAll = useCallback(() => {
    if (!openedDone.current) { requestFrameImported(); return; }
    closePanels();
    showAll();
  }, [requestFrameImported, closePanels, showAll]);
  useEffect(() => {
    if (!framing || !viewer) return;
    const { points: places } = framing;
    fitAllCamera(viewer, places ? { places, here: places[0] } : wholeMap(), reduceMotion);
    // Once for each request, not again when the map or a setting changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [framing]);

  const zoomGlobe = useCallback((direction: 1 | -1) => {
    if (!viewer || viewer.isDestroyed()) return;
    if (viewer.scene.mode === Cesium.SceneMode.MORPHING) return;
    stopMotion();
    cue('zoom');
    setViewContext(c => c === 'overview' ? 'free' : c);
    const { scene, camera } = viewer;
    // Moving along the camera's forward vector on an angled globe shifts the
    // ground point under the centre of the screen. Move toward that point
    // instead, keeping it centered through repeated taps.
    if (scene.mode === Cesium.SceneMode.SCENE3D) {
      const target = centerSurface(viewer);
      if (target) {
        const fromTarget = Cesium.Cartesian3.subtract(camera.positionWC, target, new Cesium.Cartesian3());
        const range = Cesium.Cartesian3.magnitude(fromTarget);
        if (Number.isFinite(range) && range > 0) {
          const nextRange = Math.max(Math.min(range, 4), range * (direction === 1 ? 0.72 : 1.38));
          const nextPosition = Cesium.Cartesian3.add(
            target, Cesium.Cartesian3.multiplyByScalar(fromTarget, nextRange / range, new Cesium.Cartesian3()),
            new Cesium.Cartesian3(),
          );
          const nextDirection = Cesium.Cartesian3.normalize(
            Cesium.Cartesian3.subtract(target, nextPosition, new Cesium.Cartesian3()),
            new Cesium.Cartesian3(),
          );
          void camera.flyTo({
            destination: nextPosition,
            orientation: { direction: nextDirection, up: camera.upWC },
            duration: reduceMotion ? 0 : .28,
          });
          scene.requestRender();
          return;
        }
      }
    }
    const height = camera.positionCartographic.height;
    if (!Number.isFinite(height)) return;
    const distance = Math.max(25, Math.abs(height) * 0.35);
    if (direction === 1) camera.zoomIn(distance);
    else camera.zoomOut(distance);
    scene.requestRender();
  }, [viewer, reduceMotion, stopMotion]);

  const tiltGlobe = useCallback(() => {
    if (!viewer || viewer.isDestroyed() || sceneMode === '2d') return;
    if (viewer.scene.mode === Cesium.SceneMode.MORPHING) return;
    stopMotion();
    cue('zoom');
    setViewContext(c => c === 'overview' ? 'free' : c);
    tiltView(viewer, !tilted);
    setTilted(!tilted);
  }, [viewer, sceneMode, stopMotion, tilted]);

  const pointNorth = useCallback(() => {
    if (!viewer || viewer.isDestroyed() || sceneMode === '2d') return;
    if (viewer.scene.mode === Cesium.SceneMode.MORPHING) return;
    stopMotion();
    cue('zoom');
    setViewContext(c => c === 'overview' ? 'free' : c);
    northUp(viewer);
  }, [viewer, sceneMode, stopMotion]);

  const chooseMode = useCallback((mode: SceneModeName) => { chosen.current.mode = mode; setSceneMode(mode); }, []);
  /** A memory and a time belong to the map on which they were chosen. */
  const forgetMoment = useCallback(() => { chosen.current = { mode: chosen.current.mode, rate: chosen.current.rate }; }, []);

  /** The way to what somebody opened before the map did, which is not where Atlas would open it. What shows no
   *  place leaves the whole map in view. */
  const goOn = useRef<() => (() => void) | null>(() => null);
  goOn.current = () => {
    // Whatever comes now, where they are has had its chance.
    const at = viewer && !journey && device.locating ? deviceWaits.current : null;
    deviceWaits.current = null;
    // The map flies to the stop that has been passed once more.
    if (playing) return () => { flownToRef.current = null; };
    if (presenting) return () => {
      const slide = slideRef.current;
      if (slide) presentScene(slide);
      if (!slide?.camera) setFraming({});
    };
    if (focused && focused.id === chosen.current.id) return () => { if (focused.lat == null) setFraming({}); else flyTo(focused); };
    if (focusedPlace) return () => flyToPlace(focusedPlace);
    if (searchedPlace) return () => flyToGeoPlace(searchedPlace);
    return at ? () => showDevice.current(at) : null;
  };
  /** Flies in a projection. While it changes the map flies nowhere, and somebody may open or close something. */
  const flyIn = useCallback((mode: SceneModeName, fly: () => void) => {
    if (!viewer || viewer.isDestroyed()) { fly(); return; }
    const { scene } = viewer;
    const target = mode === '2d' ? Cesium.SceneMode.SCENE2D : mode === 'columbus'
      ? Cesium.SceneMode.COLUMBUS_VIEW : Cesium.SceneMode.SCENE3D;
    if (scene.mode === target) { fly(); return; }
    laterFlight.current = fly;
    setSceneMode(mode);
    if (restoring.current === viewer) return;
    restoring.current = viewer;
    const remove = scene.morphComplete.addEventListener(() => {
      // The renderer preserves the old centre in its own morph listener.
      queueMicrotask(() => {
        // Whoever chooses another projection in the meantime ends the change to this one.
        if (restoring.current !== viewer || viewer.isDestroyed() || scene.mode === Cesium.SceneMode.MORPHING) return;
        remove();
        const go = goOn.current() ?? laterFlight.current;
        restoring.current = laterFlight.current = null;
        go?.();
      });
    });
  }, [viewer]);

  const previousLocal = useRef({ local: false, stories: 0, kept: false });
  /** A map that is to open or to be framed, and whose effects have run. */
  const [settled, setSettled] = useState<{ viewer: Cesium.Viewer | null; model: typeof model } | null>(null);
  useEffect(() => {
    if (!story || !noMap && (!viewer || viewer.isDestroyed())) return;
    const previous = previousLocal.current;
    previousLocal.current = { local: usingLocalStory, stories, kept: files.ready };
    // Nobody asks for the files that are kept on this device, which can be back later than their map was opened.
    const late = files.ready && !previous.kept;
    const arrived = usingLocalStory && (late ? hasLocalFiles : stories > previous.stories);
    if (previous.local && displaySample) {
      // Removing the final file should also restore the sample camera and clock.
      introDone.current = false;
      toFrame.current = null;
    // Atlas starts at the newest memory, whatever their files hold.
    } else if (arrived && introDone.current && toFrame.current !== 'asked') toFrame.current = late ? 'late' : 'files';
    if (toFrame.current || !introDone.current) setSettled({ viewer, model });
  }, [viewer, noMap, story, model, frameImportVersion, usingLocalStory, stories, hasLocalFiles, files.ready, displaySample]);

  const playSlides = useRef(() => {});
  const togglePlay = useCallback(() => {
    if (!model || model.timeline.stopMs <= model.timeline.startMs) return;
    // The clock belongs to the map. Without one, the journey goes from slide to slide.
    if (!viewer || viewer.isDestroyed()) { playSlides.current(); return; }
    const clock = viewer.clock;
    if (!clock.shouldAnimate) {
      cancelRooftop.current();
      const way = playbackRate < 0 ? -1 : 1;
      const [from, to] = way < 0 ? [clock.stopTime, clock.startTime] : [clock.startTime, clock.stopTime];
      const past = (time: Cesium.JulianDate) => way * Cesium.JulianDate.compare(clock.currentTime, time);
      // A place can be dated outside the clock of its story. From there, one that repeats would begin at the wrong end.
      if (past(to) >= 0 || past(from) < 0) {
        clock.currentTime = Cesium.JulianDate.clone(from);
        setCurrentMs(clockMs(clock.currentTime));
      }
      setJournalOpen(false);
      setOpenDrawer(null);
      setFocusedNote(null);
      setFocusedPlace(null);
      flownToRef.current = null;
    }
    cue(clock.shouldAnimate ? 'pause' : 'play');
    clock.shouldAnimate = !clock.shouldAnimate;
    if (clock.shouldAnimate) { setSearchedPlace(null); setViewContext('memory'); }
    if (!clock.shouldAnimate) viewer.camera.cancelFlight();
    setPlaying(clock.shouldAnimate);
  }, [viewer, playbackRate, model]);

  // Prev/Next move to the memory bracketing the playhead: Next → first memory
  // strictly after now, Prev → last strictly before it (so neither skips one
  // while the clock sits between memories during playback).
  const step = useCallback((dir: -1 | 1) => {
    if (!model || model.memories.length === 0) return;
    // Before the map has opened there is no time yet, and the time bar stands at the start.
    const from = Number.isFinite(currentMs) ? currentMs : model.timeline.startMs;
    const next = adjacentMemory(model.memories, from, focusedId, dir);
    if (next) inspect(next);
  }, [model, currentMs, focusedId, inspect]);

  // Read Cesium's full-resolution clock for movement. React's throttled
  // playhead is reserved for labels, never for frame-by-frame navigation.
  useEffect(() => {
    if (!follow || !viewer || viewer.isDestroyed() || !travel?.length) return;
    let moving = false;
    return viewer.clock.onTick.addEventListener((clock: Cesium.Clock) => {
      if (!clock.shouldAnimate || viewer.isDestroyed()) { moving = false; return; }
      const ms = clockMs(clock.currentTime);
      const current = activeLeg(travel, ms);
      if (!current || !canTrace(current)) { moving = false; return; }
      if (!moving) viewer.camera.cancelFlight();
      moving = showTravelPosition(viewer, travel, ms);
    });
  }, [viewer, travel, follow]);

  const settleScrub = useCallback((ms: number, visit?: string | null) => {
    if (!model) return;
    const active = xrVisit(model.memories, ms, visit) ?? activeMemoryAt(model.memories, ms, playbackRate < 0);
    if (!active) return;
    setFocusedPlace(null);
    setFocusedNote(null);
    setFocusedId(active.id);
    flownToRef.current = active.id;
    if (follow && viewer && !viewer.isDestroyed() && travel?.length) {
      viewer.camera.cancelFlight();
      if (showTravelPosition(viewer, travel, ms)) return;
    }
    flyTo(active);
  }, [model, flyTo, viewer, travel, follow, playbackRate]);

  // The scrubber flies the camera *along the route*: while playing, as the clock
  // crosses each memory, fly to it and focus it (the inspector follows too).
  const followed = useRef(model);
  useEffect(() => {
    const replaced = followed.current !== model;
    followed.current = model;
    if (!viewer || viewer.isDestroyed() || !model || (!playing && !reachedEnd.current) || !introDone.current) return;
    reachedEnd.current = false;
    // The playhead still stands where it was in the story before.
    if (replaced) return;
    const passed = activeMemoryAt(model.memories, currentMs, playbackRate < 0);
    if (passed && passed.id !== flownToRef.current) {
      flownToRef.current = passed.id;
      setFocusedId(passed.id);
      if (!follow || !leg || !canTrace(leg)) flyIn(sceneMode, () => flyTo(passed));
    }
  }, [currentMs, playing, viewer, model, flyTo, flyIn, sceneMode, playbackRate, leg, follow]);

  // Restore the opened files and a selected local scrapbook when the XR viewer returns to its
  // base URL. Leave the original collection in place for Exit journey.
  const returnTime = useRef<number | null>(null);
  const addOpened = files.add;
  useEffect(() => {
    if (!loadedStory || new URLSearchParams(location.search).get('xrReturn') !== '1') return;
    let live = true;
    void readLocalHandoff(loadedStory, source, memory).then(handed => {
      if (!live) return;
      dropXRReturn();
      if (!handed) return;
      const { story: saved } = handed;
      if (handed.files?.length) {
        addOpened(handed.files);
        // The place they come back from can be in one of the files. Look for it again.
        introDone.current = openedDone.current = false;
      }
      if (!isScrapbook(saved)) return;
      returnTime.current = opened.timeMs ?? Date.parse(saved.timeline?.start ?? '');
      introDone.current = false;
      forgetMoment();
      journeyMapRef.current = new Map(saved.scenes.map(sc => [sc.id, sc.id.replace(/^sb-/, '')]));
      savedJourney.current = handed.saved === true;
      setJourney(withoutDrawn(saved, drawn.current));
      layerControl.mergeStoryLayers(saved.layers, saved.id);
    }).catch(() => {
      if (!live) return;
      dropXRReturn();
      setHandoffError('Could not bring back what was open before VR.');
    });
    return () => { live = false; };
  }, [loadedStory, source, opened.timeMs, memory, addOpened, forgetMoment]);

  // A map opens with the drawing that follows its effects. On a phone, a tap can come between the moment that a globe
  // is drawn and its effects, and what was open before VR can come back. Here all of that is known, and nothing can
  // come in between.
  //
  // Explicit links take precedence. Resume only after this story is loaded,
  // including its current history scope. Never persist imported or embedded views.
  useLayoutEffect(() => {
    // It has changed again, and opens once the effects of that have run.
    if (!settled || settled.viewer !== viewer || settled.model !== model) return;
    const map = viewer && !viewer.isDestroyed() ? viewer : null;
    if (!map && !noMap || !model) return;
    setSettled(null);
    const first = !openedDone.current;
    const frame = toFrame.current;
    toFrame.current = null;
    const restored = returnTime.current;
    returnTime.current = null;
    // Files that come with a map that is still to open are part of that. Whoever is busy when the kept files come keeps their view.
    if (frame === 'asked' ? !first : frame && introDone.current && (frame === 'files' || titled && !playing)) {
      // The whole map is in view, so no opening flight follows.
      introDone.current = true;
      // What was open closed when they asked. Whoever has opened something since then goes on with it.
      const go = frame === 'asked' ? goOn.current() : null;
      if (go) {
        if (!playing) pause();
        flyIn(sceneMode, go);
        return;
      }
      if (frame === 'files') closePanels();
      showAll();
      return;
    }
    if (introDone.current) return;
    const { startMs, stopMs } = model.timeline;
    if (!Number.isFinite(startMs) || !Number.isFinite(stopMs)) return;
    introDone.current = openedDone.current = true;
    if (fromXR) dropXRReturn();
    // What somebody has chosen by now comes before what the address says, and that before how the map was left.
    const wish = first ? chosen.current : {};
    const explicit = first && !journey && mine === addressed.current && (opened.camera || opened.timeMs != null);
    const left = !explicit && mapKey && baseModel && (first || !journey)
      ? readView(mapKey, baseModel.memories, baseModel.timeline.startMs, baseModel.timeline.stopMs) : null;
    // A journey has only the projection of the map that it is made from.
    const saved = journey ? null : left;
    const mode = wish.mode ?? left?.mode ?? sceneMode;
    const rate = wish.rate ?? saved?.rate;
    const go = first ? goOn.current() : null;
    if (go) {
      if (!playing) {
        if (rate != null) setPlaybackRate(rate);
        pause();
      }
      flyIn(mode, go);
      return;
    }
    // Whoever asked for the whole map, or closed what they had opened, sees all of it, at the time that they chose.
    // A link to a view still shows that view, unless they asked.
    const whole = frame === 'asked' || !(explicit && opened.camera) && (!!wish.id || wish.ms != null);
    const last = latestLocated(model.memories);
    // Where nothing has a date, no place is the newest.
    const newest = last?.undated ? null : last;
    const linked = opened.timeMs == null ? startMs : linkedMoment(model.memories, opened.timeMs);
    const ms = momentIn(model.memories, model.timeline, wish.ms
      ?? (journey ? (restored != null && Number.isFinite(restored) ? restored : startMs)
        : explicit ? linked
          : saved?.timeMs ?? (told || whole ? startMs : newest?.timeMs ?? startMs)));
    scrub(ms);
    if (journey && !whole) {
      const dated = model.memories.filter(m => !m.undated);
      if (!map || restored != null || stopMs <= startMs || dated.length < model.memories.length || storyStops(dated.map(m => m.timeMs)).length <= 1) {
        pause();
        // The clock belongs to the map, needs two moments, and never comes to a stop without a date. Such a journey goes from slide to slide.
        if (restored != null || model.memories.length < 2 || !startPresent(true)) {
          flyIn(mode, () => settleScrub(ms, restored != null ? returnedVisit : null));
          return;
        }
      } else {
        if (follow && travel?.length) showTravelPosition(map, travel, ms);
        play();
      }
      // A map that still changes its projection goes to the stop after that.
      flyIn(mode, () => {});
      return;
    }
    pause();
    setPlaybackRate(rate ?? (ms >= stopMs && ms > startMs ? -1 : 1));
    const active = (explicit && ms === linked ? xrVisit(model.memories, ms, returnedVisit) : null)
      ?? activeMemoryAt(model.memories, ms);
    flownToRef.current = active?.id ?? null;
    const pose = poseFromCamera(explicit ? opened.camera : saved?.camera);
    if (whole || saved?.context === 'overview') {
      setSceneMode(mode);
      showAll();
    } else if (map && !explicit && offlinePack && !saved) {
      setViewContext('free');
      flyIn(mode, () => map.camera.setView({
        destination: Cesium.Cartesian3.fromDegrees(offlinePack.lon, offlinePack.lat, offlinePack.radiusKm * 1400),
        orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
      }));
    } else if (map && pose) {
      setFocusedId(saved?.focus ?? null);
      setViewContext(saved?.context ?? 'free');
      flyIn(mode, () => {
        map.camera.setView({
          destination: Cesium.Cartesian3.fromRadians(pose.longitude, pose.latitude, pose.height),
          orientation: { heading: pose.heading, pitch: pose.pitch, roll: pose.roll },
        });
        map.scene.requestRender();
      });
    } else if (!explicit && told) {
      showAll();
    } else {
      const destination = explicit || saved ? active : newest;
      if (destination) {
        setFocusedId(destination.id);
        flyIn(mode, () => flyTo(destination));
      } else showAll();
    }
  }, [settled]);

  useEffect(() => {
    if (!viewer || viewer.isDestroyed() || !model || !positionKey || presenting || !introDone.current ||
      opened.camera || (!fromXR && opened.timeMs != null) || !Number.isFinite(currentMs)) return;
    const anchor = focused ?? activeMemoryAt(model.memories, currentMs);
    if (!anchor) return;
    const save = () => {
      if (restoring.current === viewer || viewer.isDestroyed() || viewer.scene.mode === Cesium.SceneMode.MORPHING) return;
      const { camera } = viewer;
      const { longitude, latitude, height } = camera.positionCartographic;
      const target = arrival.current;
      const arriving = target?.id === anchor.id && viewContext === 'memory' ? target.pose : null;
      const pose = arriving ?? cameraFromPose({ longitude, latitude, height,
        heading: camera.heading, pitch: camera.pitch, roll: camera.roll });
      if (pose && !arriving) {
        const shown = lastFix.current ? [...wentToDevice.current, lastFix.current] : wentToDevice.current;
        if (goingToDevice.current === viewer || !awayFrom(pose, shown)) return;
      }
      if (pose) rememberView(positionKey, { camera: pose, mode: sceneMode, timeMs: currentMs,
        context: viewContext, focus: focusedId, rate: playbackRate }, anchor);
    };
    const remove = viewer.camera.moveEnd.addEventListener(save);
    window.addEventListener('pagehide', save);
    const timer = window.setTimeout(save, 950);
    return () => { clearTimeout(timer); remove(); window.removeEventListener('pagehide', save); };
  }, [viewer, model, settled, positionKey, currentMs, sceneMode, focused, focusedId, playbackRate, presenting, viewContext, opened, fromXR]);

  // ————— the scrapbook loop: collect → curate → play → save —————

  // While a journey plays, its scenes are re-ids of base memories. Map back by
  // membership (built when the journey is constructed) rather than by stripping
  // an `sb-` prefix — the exporter names every scene `sb-<id>`, so a downloaded
  // journey re-opened as the base story would have had its own ids mangled.
  const toBaseId = useCallback((id: string) => journeyMapRef.current.get(id) ?? id, []);
  /** The captions, under the ids that the stops have in an open journey. */
  const slideCaptions = useMemo(() => (journey ? new Map(journey.scenes.flatMap(({ id }) => {
    const text = !savedJourney.current && captions.get(toBaseId(id));
    return text ? [[id, text] as const] : [];
  })) : captions), [journey, captions, toBaseId]);
  const collected = useCallback((m: AtlasMemory) => sb.has(toBaseId(m.id)), [sb, toBaseId]);
  /** Whether a journey stop can be collected at all — it can only if its base
   *  id names something the scrapbook could ever resolve back to. A stop built
   *  from a scene checked into the journey (see `journeySceneMemories`) maps
   *  back to that SCENE's own id, which the base story need not contain — the
   *  scene lives in the editable deck, not necessarily in any saved document.
   *  Without this, collecting one would write an id `sbEntries` can never
   *  resolve into the persisted draft: not a crash, just a dead entry that
   *  accumulates in local storage forever with nothing on screen to explain
   *  it. */
  const canCollect = useCallback(
    (m: AtlasMemory) => !!baseModel?.memories.some((bm) => bm.id === toBaseId(m.id)),
    [baseModel, toBaseId],
  );
  const toggleCollect = useCallback((m: AtlasMemory) => {
    const id = toBaseId(m.id);
    if (sb.has(id)) { sb.remove(id); return; }
    if (!baseModel?.memories.some((bm) => bm.id === id)) return;
    sb.add(id);
    cue('save');
  }, [sb, toBaseId, baseModel]);

  // Layers the user has added, scoped per account so two people on one browser
  // don't inherit each other's stack. `timeMs` drives the
  // availability window — a layer that only applies to part of the timeline
  // hides itself as the clock leaves its range.
  const layerControl = useLayers(accountWork, {
    timeMs: Number.isFinite(currentMs) ? currentMs : null, lon: currentPlace?.lon,
  });
  /** The layers that an opened journey brought are its own. */
  const dropJourneyLayers = useCallback(() => {
    if (journey) layerControl.dropStoryLayers(journey.id);
  }, [journey, layerControl.dropStoryLayers]);

  /** Hand the globe a story to fly through, and re-run the intro on it. Resumes
   *  the clock: every route to collecting a memory pauses it (inspect = select +
   *  pause), so without this the chip reads "Playing journey" while the globe
   *  sits frozen on the first memory. */
  const playStory = useCallback((s: Story, sources: AtlasMemory[], saved = false) => {
    savedJourney.current = saved;
    // Remember which base memory each journey scene came from.
    const byScene = new Map(sources.map(m => ['sb-' + m.id, m]));
    journeyMapRef.current = new Map(s.scenes.map(sc => [sc.id, byScene.get(sc.id)?.id ?? sc.id]));
    journeyMedia.current = new Map(s.scenes.map(sc => [sc.id, byScene.get(sc.id)?.media]));
    introDone.current = false;
    toFrame.current = null;
    // It begins at its own start, and at its own speed.
    chosen.current = { mode: chosen.current.mode };
    flownToRef.current = null;
    closeCard();
    setLightbox(null);
    // Commit forward speed in the same render as the story. Otherwise the
    // first clock tick can run backwards from the first stop and end playback.
    stopMotion();
    reachedEnd.current = false;
    setPlaybackRate(1);
    dropJourneyLayers();
    // The drawing tools show what they have here, also while a journey plays. One that plays already begins again.
    setJourney({ ...withoutDrawn(s, drawn.current) });
    // Only one drawer can be open at once now, so "close whichever of these
    // sent us here" is just "close whatever is open".
    setOpenDrawer(null);
  }, [closeCard, stopMotion, dropJourneyLayers]);

  const exitJourney = useCallback(() => {
    journeyMapRef.current = new Map();
    journeyMedia.current.clear();
    introDone.current = false;
    forgetMoment();
    flownToRef.current = null;
    closeCard();
    setLightbox(null);
    stopMotion();
    reachedEnd.current = false;
    setJourney(null);
    dropJourneyLayers();
  }, [forgetMoment, closeCard, stopMotion, dropJourneyLayers]);

  // Authored scenes. Same account bucket as the layer stack and the drawing
  // tools, so two accounts on one browser never inherit each other's narration.
  const pictures = useMemo(() => baseStory ? showable(baseStory, names) : undefined, [baseStory, names]);
  const sceneControl = useScenes(ownWork, { map: pictures });

  /**
   * The selected scenes, converted to the same `AtlasMemory` shape a collected
   * memory already has — by actually running them through `deriveModel`,
   * rather than a second, hand-rolled version of its scene→memory mapping
   * (dates, local clock time, gradient, and the by-location join against real
   * media all live there once). Spreading the *base* story rather than
   * building a bare stand-in keeps that join meaningful — a scene camera that
   * happens to sit at a real photo's coordinates picks it up the same way a
   * memory-derived scene already does elsewhere.
   */
  const journeySceneMemories = useMemo(() => {
    if (journeySceneIds.size === 0 || !baseModel) return [];
    // `baseStory` has the imported files: a photo uploaded straight into
    // a scene (`onScenePhotoUploaded`) lands there, exactly like
    // one uploaded from Import & export, and `deriveModel`'s media join below
    // is by location against `entities` — it has to see that item or an
    // uploaded photo silently would not survive a scene becoming a journey
    // stop, while the same photo shows up everywhere else the story is
    // rendered. Not `story` itself: that also layers the currently-PLAYING
    // journey on top when one is active, and deriving this scene's OWN journey
    // membership from the journey already in progress would be circular.
    if (!baseStory) return [];
    const selected = sceneControl.scenes.filter((sc) => journeySceneIds.has(sc.id));
    if (selected.length === 0) return [];
    // Their own map lists its places as well.
    return deriveModel({ ...baseStory, scenes: selected }).memories.filter((m) => journeySceneIds.has(m.id));
  }, [journeySceneIds, sceneControl.scenes, baseModel, baseStory]);

  /**
   * Everything a journey is built from, in the one order that has to match
   * `curateJourney`/`buildScrapbookStory`'s own internal sort — see
   * `playStory`, which builds `journeyMapRef` by pairing `s.scenes[i]` with
   * `journeySources[i]` and silently mispairs the two the moment they disagree
   * about order.
   */
  const chosenSources = useMemo(() => {
    // A collected memory and a checked-in scene can name the SAME id: when a
    // story already has scenes, `deriveModel` renders each one as an ordinary
    // pin (this is the primary "scenes become memories" path, unrelated to
    // this feature), so an author can Collect one of those pins from the
    // globe like any other memory — and, separately, check that identical
    // scene into the journey here. Neither route knows about the other, and
    // without de-duplication `curateJourney`/`buildScrapbookStory` would
    // receive the same id twice and write two scenes sharing one id in the
    // saved document. The checked-in scene wins: it is the more deliberate of
    // the two signals, carrying the scene's OWN narrative and camera rather
    // than whatever the pin happened to resolve to.
    const checkedIn = new Set(journeySceneMemories.map((m) => m.id));
    const memories = sbEntries.filter((m) => !checkedIn.has(m.id));
    return applyTravelEdits([...memories, ...journeySceneMemories].sort(byTime), sb.draft.travel);
  }, [sbEntries, journeySceneMemories, sb.draft.travel]);
  // The way between two stops as Memory's location history recorded it. Its recorded mode goes
  // where the person chose none. `legKey` leaves the mode out, so a choice asks nothing again.
  // Between two scenes of a saved journey the way is the one that journey kept.
  const chosenLegs = useMemo(() => travelLegs(chosenSources), [chosenSources]);
  const routeSource = useMemo(() => memory && selection ? { ...memory, ...selection } : null, [memory, selection]);
  const askedRoutes = useRecordedRoutes(routeSource, chosenLegs);
  const recordedRoutes = useMemo(() => {
    const kept = savedRoutes(chosenLegs, baseStory);
    return kept.size ? new Map([...kept, ...askedRoutes]) : askedRoutes;
  }, [chosenLegs, baseStory, askedRoutes]);
  const journeySources = useMemo(
    () => withRecordedModes(chosenSources, chosenLegs, recordedRoutes), [chosenSources, chosenLegs, recordedRoutes]);
  const draftLegs = useMemo(() => withRecordedPaths(travelLegs(journeySources), recordedRoutes), [journeySources, recordedRoutes]);

  // The document actually on screen — not just `loadedStory`, which is only the
  // `?story=` and bundled-demo path. On a Companion Memory session the story on
  // screen is `memoryToStory` output or an imported archive, so gating the merge
  // on `loadedStory` is why the layers `draftStory` correctly writes were
  // write-only: saved, and never read back.
  // Not a playing journey: it carries the layers of the map that it was made from, and taking those over
  // again would switch every hidden one on.
  const openStory = memImport?.story ?? loadedStory;

  // A story that arrives carrying layers must put them in the stack, or it
  // renders none of them and says nothing — a layer nobody draws logs nothing.
  // The story id travels with them: those rows belong to the document, so they
  // stay out of the user's own account-scoped stack, and one the user removes
  // stays removed instead of being re-adopted on the next render.
  useEffect(() => {
    layerControl.mergeStoryLayers(openStory?.layers, openStory?.id);
  }, [openStory, layerControl.mergeStoryLayers]);

  // Drawing. The controller owns rendering for what it draws (its own
  // CustomDataSource), which is why `draw.items` are merged into the story for
  // *export* only — feeding them through the story's CZML as well would draw
  // every shape twice, z-fighting two coincident surfaces and giving each two
  // pick targets.
  const draw = useAuthoring(viewer, {
    // Sample waypoints already have a selectable scene pin. Adopting them as
    // drawings creates a second hit target and leaks sample pins into exports.
    story: isSample ? null : loadedStory,
    enabled: drawing,
    allowGeocoding: !buildings,
    // Drawn shapes now survive a reload. Same bucket rule as the layer stack —
    // per account, so two people on one browser never inherit each other's
    // annotations.
    scope: ownWork,
    // The top-nav visibility popover's "off" checkboxes. `hiddenCategories`
    // also carries 'photo' (the Images checkbox), which no drawn item is ever
    // typed as — harmless to pass through unfiltered.
    hiddenCategories,
    onItemsChange: (items) => { drawn.current = items; },
    onSelect: (sel) => {
      if (sel?.kind === 'memory' || sel?.kind === 'place') setSearchedPlace(null);
      if (sel?.kind === 'memory') setViewContext('memory');
      else if (sel?.kind === 'place') setViewContext('free');
      if (sel?.kind === 'memory') { setFocusedPlace(null); setFocusedId(sel.id); }
      else if (sel?.kind === 'place') { setFocusedId(null); setFocusedPlace(places.find((p) => p.id === sel.id) ?? null); }
      // A note's on-globe label is cropped (see `cropNoteLabel`) — clicking it
      // is how the rest of the text is read. Any other selection (including
      // none) closes the card, the same way picking a different memory or
      // place replaces whichever one of those was showing.
      setFocusedNote(sel?.kind === 'item' && sel.item?.type === 'note' ? (sel.item as Item & { type: 'note' }) : null);
    },
    onReadNote: setFocusedNote,
  });
  drawn.current = draw.items;
  /** Something on their own map that a full or refused storage did not take. */
  const notKept = draw.notKept || sceneControl.notKept || files.files.some((file) => file.notKept);
  // The tools arm only once the globe is ready and they are switched on, so choose this one then.
  const startNote = useRef(false);
  useEffect(() => {
    if (!drawing || !draw.ready || !startNote.current) return;
    startNote.current = false;
    draw.setMode('note');
  }, [drawing, draw]);

  // Also deselects in the authoring controller, not just the card's own React
  // state — otherwise `selection` stays pointed at the note (still drawn with
  // its "selected" mint styling, still a Delete-key target) and clicking the
  // SAME note again is a no-op: `onSelect` only fires on a kind/id change, and
  // neither would have changed, so the card could never reopen.
  const closeNote = useCallback(() => {
    setFocusedNote(null);
    draw.select(null);
  }, [draw]);

  /**
   * The document built from `journeySources` alone: collected memories and
   * checked-in scenes, chronologically — with layers and drawn shapes folded
   * in exactly as `draftStory` below always has. This is what gets PLAYED.
   *
   * It is deliberately narrower than `draftStory`, which also appends every
   * OTHER authored scene — right for Save, since nothing an author wrote
   * should be silently left out of what gets kept, and wrong for Play: this
   * function used to be the same one `draftStory` is now, so "Play journey"
   * played every authored scene whether it was checked into the journey or
   * not, which is what made checking a box accomplish nothing visible.
   */
  const journeyBase = useCallback(
    (curated: boolean): Story => {
      const entries = withRoutes(journeySources.map(toEntry), draftLegs, recordedRoutes);
      // Two opened files can use the same ids, and a newer version of one has others. The ids of their events stay.
      const events = new Map(importedItems.map((item) => [item.id, item.source?.sourceId]));
      const opts = { title: sb.draft.title || undefined, nameOf: (id: string) => events.get(id) ?? id };
      const base = curated ? curateJourney(entries, opts) : buildScrapbookStory(entries, opts);
      const withItems = draw.items.length ? mergeAuthoredItems(base, draw.items) : base;
      // Non-null: `withStoryLayers` (what this wraps) returns null only for a
      // null input, and `base`/`withItems` are never null here.
      return layerControl.toStory(withItems)!;
    },
    [journeySources, draftLegs, recordedRoutes, importedItems, sb.draft.title, draw.items, layerControl.toStory],
  );

  const draftStory = useCallback(
    (curated: boolean): Story | null => {
      // Authored scenes alone are enough to have something worth saving. This
      // used to be `sbEntries.length === 0`, so a user who wrote a five-scene
      // story and collected nothing got a disabled Save button — in the drawer
      // that holds the only Save button they would look for. A scene picked
      // into the journey is still one of `sceneControl.scenes`, so this already
      // covers "nothing collected, but some scenes are journey stops" too.
      if (sbEntries.length === 0 && sceneControl.count === 0) return null;
      // Everything that leaves the app carries everything on the globe.
      //
      // Layers and drawn shapes: see `journeyBase` above, which already folds
      // both in — because "localStorage is a convenience, not custody" applies
      // to a save exactly as much as to a play.
      //
      // And the authored deck — the scenes NOT already woven into the journey
      // as one of `journeySources`. Every scene used to be appended here
      // unconditionally, which is what a scene chosen for the journey would
      // still need if this stayed unfiltered: `buildScrapbookStory` re-ids a
      // journey entry as `sb-<id>`, so the same scene would then appear twice
      // — once in its rightful chronological place, once more tacked on the
      // end under its own id. Filtering by `journeySceneIds` is what keeps
      // each scene appearing exactly once, in the position the author
      // actually chose for it — and is the one place Save still legitimately
      // differs from Play: an unchecked scene is not a journey stop, but it
      // is still the author's work, and Save must not drop it.
      const remainingScenes = sceneControl.scenes.filter((sc) => !journeySceneIds.has(sc.id));
      const base = journeyBase(curated);
      // With no stop in it, every journey would have the same id and replace the last one in Memory.
      // Sorted, because the same scenes in another order are still the same journey.
      const own = journeySources.length ? base
        : { ...base, id: scrapbookId([...remainingScenes].sort((a, b) => (a.id < b.id ? -1 : 1))) };
      return withAuthoredScenes(own, remainingScenes, {
        adoptedFrom: sceneControl.adoptedFrom,
      });
    },
    [
      journeyBase, journeySources.length, sbEntries.length, sceneControl.scenes, sceneControl.count,
      sceneControl.adoptedFrom, journeySceneIds,
    ],
  );

  const curate = useCallback(() => {
    // Nothing chosen for the journey — no collected memory, no scene checked
    // in — is nothing to curate, even if there are OTHER authored scenes that
    // would still make `draftStory` (Save) return something.
    if (journeySources.length === 0) return;
    const s = journeyBase(true);
    sb.setTitle(s.title);   // the Companion names the journey
    sb.setCurated(true);    // …and save/download must keep its work
    playStory(s, journeySources);
  }, [journeyBase, journeySources, sb, playStory]);

  const playScrapbook = useCallback(() => {
    if (journeySources.length === 0) return;
    playStory(journeyBase(sb.draft.curated), journeySources);
  }, [journeyBase, journeySources, sb.draft.curated, playStory]);

  /** The journey with the pictures that are stored inside an opened file, and with those of the scenes that are no stops in it. */
  const withPhotos = useCallback((s: Story) =>
    withLocalScrapbookPhotos(withPictures(s, baseStory), new Map(journeySources.map(m => ['sb-' + m.id, m.media]))), [journeySources, baseStory]);

  const saveScrapbook = useCallback(async () => {
    // Honour the curation: saving after "Curate with Companion" used to rebuild
    // the raw story, throwing away the generated narratives *and* the agent
    // provenance the curator stamped.
    const s = draftStory(sb.draft.curated);
    if (!s || !memory || memory.historyScope) return;
    const saved = edits.current;
    setSaveState({ s: 'saving' });
    try {
      const whole = withPhotos(s);
      const { id, withoutPhotos } = await saveStoryToMemory(memory, whole, { shareUrl: safeShareUrl(), withoutPhotos: withoutStoredPictures(whole) });
      if (edits.current === saved) setSaveState({ s: 'done', id, withoutPhotos });
    } catch (e) {
      setSaveState({ s: 'error', msg: e instanceof Error ? e.message : String(e) });
    }
  }, [draftStory, withPhotos, memory, sb.draft.curated]);

  // The journey as a downloaded file has it, while the scrapbook is open. Home and work are asked for
  // then, so the drawer can say what the file goes without before anybody downloads it.
  const sbLeaving = useMemo(() => {
    if (!sbOpen) return null;
    const s = draftStory(sb.draft.curated);
    return s && withPhotos(s);
  }, [sbOpen, draftStory, withPhotos, sb.draft.curated]);
  const sbPrivate = usePrivatePlaces(memory, sbLeaving);
  const sbCopy = useMemo(() => sbLeaving
    && withJourneyTitle(leavingCopy(sbLeaving, sbPrivate.state, keptBack.putBack), sbLeaving, journeySources.map(toEntry)),
  [sbLeaving, sbPrivate.state, keptBack.putBack, journeySources]);

  const downloadScrapbook = useCallback(() => {
    const s = sbCopy?.story;
    if (!s) return;
    const blob = new Blob([storyFileText(s)], { type: 'application/json' });
    downloadBlob(blob, `${fileStem(s.title, 'journey')}.story.json`);
  }, [sbCopy]);

  // ⌘K / Ctrl-K toggles the command palette (never behind the lightbox or a
  // dialog, which sit above it — an invisible focused palette would steal
  // keystrokes).
  //
  // Not bound at all in embed mode, and `preventDefault` is why: an iframe that
  // swallows ⌘K takes the shortcut away from the *host page* whenever the
  // pointer happens to be over the map. Whether Atlas would then show a palette
  // is beside the point — the key never reaches the page the reader is on.
  useEffect(() => {
    if (!chrome.commandPalette) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (lightboxRef.current || document.querySelector('dialog[open]')) return;
        setPaletteOpen((o) => !o);
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [chrome.commandPalette]);

  // Map shortcuts match the controls a reader can see. Give every dialog,
  // editor, drawer and focused button its own keys; Space should stop a flight
  // only when the reader is exploring the globe, never while editing a story.
  // Escape closes one thing at a time, also on an embedded map, which has no keys.
  useEffect(() => {
    if (presenting || paletteOpen || connectOpen || memoryOpen || aboutOpen ||
        shareOpen || lightbox || layersOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key === 'Escape') {
        if (cleanView) { setCleanView(false); return; }
        if (openDrawer) {
          // What is being typed is kept when the field loses the focus.
          if (!(e.target instanceof HTMLElement && e.target.matches(FIELD))) setOpenDrawer(null);
          return;
        }
        if (journalOpen) { setJournalOpen(false); return; }
        if (document.querySelector('.time-jump, .atlas-more[open]')) return;
        if (focusedNote) { closeNote(); return; }
        if (focusedPlace) { closePlace(); return; }
        if (focusedId) pause();
        setFocusedId(null);
        return;
      }
      if (!shortcuts || !chrome.topBar || openDrawer) return;
      const target = e.target;
      if (target instanceof HTMLElement && target.closest('input, textarea, select, button, a, summary, .memory-detail, [contenteditable="true"], [role="dialog"], [role="menu"]')) return;
      switch (e.key.toLowerCase()) {
        case '/': e.preventDefault(); setPaletteOpen(true); break;
        case 'o': e.preventDefault(); chooseMode(sceneMode === '3d' ? '2d' : '3d'); break;
        case 'n': if (sceneMode !== '2d') { e.preventDefault(); pointNorth(); } break;
        case 'r': e.preventDefault(); frameAll(); break;
        case ' ': e.preventDefault(); togglePlay(); break;
        case 'arrowleft': e.preventDefault(); step(-1); break;
        case 'arrowright': e.preventDefault(); step(1); break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [chrome.topBar, presenting, paletteOpen, connectOpen, memoryOpen, aboutOpen, shortcuts,
      shareOpen, lightbox, openDrawer, layersOpen, journalOpen, cleanView, sceneMode,
      pointNorth, chooseMode, frameAll, togglePlay, step, pause, focusedId, focusedNote, closeNote, focusedPlace, closePlace]);

  // Opens the share panel rather than copying straight to the clipboard. The
  // old handler copied `location.href`, which does not contain the view its
  // label promised, and swallowed every clipboard failure — a button that
  // silently does nothing. The pose is captured at the moment the panel opens,
  // because the camera keeps moving while the panel is up.
  const share = useCallback(() => {
    setShareCamera(draw.captureCamera());
    // Close the drawer the sheet is about to cover. Now that the share button
    // lives *inside* Import & export, the two are anchored to the same
    // top-right corner and the sheet is the wider of the pair — so it hid that
    // panel whole, including the button just pressed, while every control
    // underneath stayed in the tab order and reachable by keyboard. Same
    // one-drawer-at-a-time rule the rail follows for all four right-anchored
    // drawers — see `openDrawer`.
    closeDrawer('interop');
    setShareOpen(true);
  }, [draw, closeDrawer]);
  const closeShare = useCallback(() => {
    setShareOpen(false);
    if (!byMouse()) requestAnimationFrame(() => document.querySelector<HTMLElement>('.atlas-more summary')?.focus());
  }, []);

  // A "Saved" banner must not outlive the thing it described: editing the draft
  // (or clearing it) invalidates the confirmation.
  useEffect(() => {
    edits.current += 1;
    setSaveState({ s: 'idle' });
  }, [
    sb.draft.memoryIds, sb.draft.title, sb.draft.captions, sb.draft.travel, sb.draft.curated,
    sceneControl.scenes, journeySceneIds, draw.items, layerControl.toStory,
  ]);

  const playPersonJourney = useCallback((g: PersonGroup) => {
    const s = curateJourney(g.memories.map(toEntry), { title: `Memories with ${g.label}`, visibility: 'private' });
    playStory(s, g.memories);
  }, [playStory]);

  // Stable close handlers so overlay effects (e.g. Lightbox's Escape listener)
  // don't re-subscribe on every ~240ms clock-driven re-render.
  const closeLightbox = useCallback(() => { setLightbox(null); setGallery([]); }, []);
  const closePalette = useCallback(() => setPaletteOpen(false), []);
  const closeScrapbook = useCallback(() => closeDrawer('scrapbook'), [closeDrawer]);
  const canStartJourney = chrome.collect && source === 'memory' && !!memory && selection !== null;
  useEffect(() => { if (sbOpen && canStartJourney) journeys.wantTrips(); }, [sbOpen, canStartJourney, journeys.wantTrips]);
  /** A trip or some days that somebody picked: every stop in it goes into the scrapbook, after what is there. */
  const startJourney = useCallback(async (span: MemorySpan, title?: string): Promise<Started> => {
    const { stops, partial, clipped, outside } = await journeys.start(span);
    const added = sb.addSpan(span, stops, title);
    return {
      added, stops: stops.length,
      ...(partial ? { partial } : {}), ...(clipped ? { clipped } : {}), ...(outside ? { outside } : {}),
    };
  }, [journeys.start, sb.addSpan]);
  const closePeople = useCallback(() => closeDrawer('people'), [closeDrawer]);
  const closeInterop = useCallback(() => closeDrawer('interop'), [closeDrawer]);

  // The way back out of an empty or unwanted import, without a page reload.
  const clearImport = useCallback(() => {
    setMemImport(null);
    introDone.current = false;
    forgetMoment();
  }, [forgetMoment]);

  const onMemoryImported = useCallback((r: MemoryImport) => {
    // Behind a journey, nothing of it would be seen.
    if (journey) exitJourney();
    setMemImport(r);
    // The intro flight ("frame the first memory, set the clock to its moment")
    // is one-shot per session. A freshly imported archive is a new set of
    // memories and deserves it again, or the camera stays parked over the old
    // story's coordinates with nothing under it.
    introDone.current = false;
    forgetMoment();
  }, [journey, exitJourney, forgetMoment]);
  const exitPresent = useCallback(() => setPresenting(false), []);

  /** Back from a journey to a whole map, which is framed and has no opening flight. */
  const leaveJourney = useCallback(() => {
    if (!journey) return;
    exitJourney();
    requestFrameImported();
  }, [journey, exitJourney, requestFrameImported]);

  /** Switch between the sample journey and their own map. */
  const showMyMap = useCallback((open: boolean) => {
    draw.settle();
    leaveJourney();
    rememberMyMap(open);
    setMine(open);
    setDrawing(false);
    forgetMoment();
    requestFrameImported();
  }, [draw.settle, leaveJourney, forgetMoment, requestFrameImported]);
  /** Close the Draw panel, and keep a shape that is complete. One that is not keeps the panel open. */
  const stopDrawing = (): boolean => {
    const settled = draw.settle();
    if (settled) setDrawing(false);
    return settled;
  };
  // A presentation takes the stage: every panel closes, so that none is left over the slides.
  const startPresent = (advance = false): boolean => {
    if (drawing && !stopDrawing()) return false;
    setGuided(advance);
    setSearchedPlace(null);
    setOpenDrawer(null);
    setJournalOpen(false);
    setPresenting(true);
    return true;
  };
  playSlides.current = () => { startPresent(true); };

  const addFiles = useCallback((added: ImportedFile[]) => {
    if (added.some((file) => !file.error)) {
      // A journey shows its own stops only, so nothing of the file could be seen.
      if (displaySample) showMyMap(true); else leaveJourney();
    }
    files.add(added);
    // The layers of an Atlas story join their own stack. Only now and not again when the kept file
    // comes back at the next start, or a layer they removed would come back with it.
    layerControl.mergeStoryLayers(added.flatMap((file) => file.layers ?? []));
  }, [displaySample, files, showMyMap, leaveJourney, layerControl.mergeStoryLayers]);

  // A file that could not be read or kept has to be heard of, so the panel opens and names it.
  const reported = useRef(new WeakSet<ImportedFile>());
  useEffect(() => {
    const failed = files.files.filter((file) => file.error || file.notKept);
    if (failed.some((file) => !reported.current.has(file))) setOpenDrawer('interop');
    for (const file of failed) reported.current.add(file);
  }, [files.files]);

  // Dropping files anywhere on the globe imports them. Reported per file so one
  // bad file in a multi-file drop doesn't lose the rest.
  const takeFiles = useCallback(
    async (picked: File[]) => {
      const result = await importFiles(picked);
      // Neither the new places nor a file's fault can be seen behind the slides.
      setPresenting(false);
      setCleanView(false);
      addFiles(result.files);
      setOpenDrawer('interop');
      if (result.items.length || result.files.some((file) => file.story?.scenes.length)) requestFrameImported();
    },
    [addFiles, requestFrameImported],
  );
  const { dragging } = useFileDrop((files) => void takeFiles(files), chrome.interop);
  // A map file opened from another app arrives like a dropped one.
  const takeOpened = useRef(takeFiles);
  takeOpened.current = takeFiles;
  // The app holds on to a file until someone asks for it, so ask once there is a map to put it on.
  const takesFiles = chrome.interop && !loading && !error && files.ready;
  useEffect(() => {
    if (!takesFiles) return undefined;
    const take = (file: File) => void takeOpened.current([file]);
    const stops = [onFileOpened(take), onDesktopFileOpened(take), onFileLaunched(take)];
    return () => stops.forEach((stop) => stop());
  }, [takesFiles]);

  // Android's back gesture closes what is on top, in the order the layers cover each other. With
  // nothing left to close, it is Android's own again and leaves the app.
  const closeTop = useRef<() => (() => void) | undefined>(() => undefined);
  closeTop.current = () => {
    const onPage = (selector: string): [open: boolean, close: () => void] =>
      [document.querySelector(selector) !== null, () => { escapePageLayer(selector); }];
    const layers: [open: boolean, close: () => void][] = [
      onPage('dialog[open]'),
      [paletteOpen, closePalette],
      [lightbox !== null, closeLightbox],
      [shareOpen, closeShare],
      onPage('.pr-contents'),
      [presenting, exitPresent],
      onPage('.atlas-more[open]'),
      onPage('.time-jump, .memory-detail.mobile-expanded'),
      [layersOpen, () => setLayersOpen(false)],
      [openDrawer !== null, () => setOpenDrawer(null)],
      [journalOpen, () => setJournalOpen(false)],
      [drawing, stopDrawing],
      [cleanView, () => setCleanView(false)],
      [focusedNote !== null, closeNote],
      [focusedPlace !== null, closePlace],
      [focusedId !== null, () => { pause(); setFocusedId(null); }],
      [journey !== null, exitJourney],
    ];
    return layers.find(([open]) => open)?.[1];
  };
  useEffect(() => {
    const stops = [
      onBack(() => {
        const close = closeTop.current();
        close?.();
        return close !== undefined;
      }),
      watchBack(() => closeTop.current() !== undefined),
    ];
    return () => stops.forEach((stop) => stop());
  }, []);
  const importedIds = useMemo(() => {
    if (journey) return importedOverlayIds(journey.items ?? [], model);
    // What the author of a linked story drew is with the drawing tools.
    const shared = sharedStory && loadedStory
      ? storyEntities(loadedStory).filter((item) => item.source?.kind !== 'manual') : [];
    return importedOverlayIds([...memoryStory?.items ?? [], ...shared, ...importedItems], baseModel);
  }, [journey, model, sharedStory, loadedStory, memoryStory, importedItems, baseModel]);
  const drawnTwice = useSameSet(useMemo(
    () => story ? drawnByTools(story, draw.items, journey || isSample ? null : loadedStory) : new Set<string>(),
    [story, draw.items, journey, isSample, loadedStory]));
  /** The places of a file that have no date are memories, and keep the pin that the file has for them. */
  const undatedPins = useSameSet(useMemo(
    () => new Set(model?.memories.flatMap((m) => m.undated && m.itemType === 'marker' ? m.id : [])), [model]));
  const allPlaces = useMemo(
    () => story ? filePlaces(story, [...importedIds.filter((id) => !drawnTwice.has(id)), ...undatedPins]) : [],
    [story, importedIds, drawnTwice, undatedPins]);
  /** What came from files, a Memory, a linked story or a saved journey and is no memory. */
  const otherPlaces = useMemo(() => allPlaces.filter((place) => !undatedPins.has(place.id)), [allPlaces, undatedPins]);
  /** The ones that are not switched off. */
  const shownPlaces = useMemo(
    () => allPlaces.filter((place) => !isHidden(place.item, hiddenCategories)), [allPlaces, hiddenCategories]);
  /** The memories that the globe marks in its own way. */
  const markedMemories = useMemo(() => {
    const memories = model?.memories ?? [];
    return undatedPins.size ? memories.filter((m) => !undatedPins.has(m.id)) : memories;
  }, [model, undatedPins]);
  const pickPlace = useCallback((place: Place) => {
    const memory = undatedPins.has(place.id) && memoriesNamed.find((m) => m.id === place.id);
    if (memory) inspect(memory); else openPlace(place);
  }, [undatedPins, memoriesNamed, inspect, openPlace]);
  const leftOut = useSameSet(useMemo(() => new Set([
    ...drawnTwice,
    ...shownPlaces.filter(isPin).map((place) => place.id),
    ...(story ? storyEntities(story) : []).filter((item) => isHidden(item, hiddenCategories)).map((item) => item.id),
  ]), [drawnTwice, shownPlaces, story, hiddenCategories]));
  // Its file can be taken off the map while the card is open.
  useEffect(() => {
    setFocusedPlace((place) => isFilePlace(place) && !otherPlaces.some((other) => other.id === place.id) ? null : place);
  }, [otherPlaces]);

  // `scenesOpen` lives in `openDrawer`, declared with its three siblings above.
  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(null);
  /** Feedback for the draw toolbar's own capture button — the created scene's
   *  title, or why nothing was created. Replaces the raw camera-pose readout
   *  that button used to print, which described a value nothing else read. */
  const [sceneCaptureNote, setSceneCaptureNote] = useState<string | null>(null);
  const selectedScene = sceneControl.scenes.find((sc) => sc.id === selectedSceneId) ?? null;
  const selectedSceneIndex = sceneControl.scenes.findIndex((sc) => sc.id === selectedSceneId);

  /**
   * A photo uploaded from inside the Scene editor still has to travel the same
   * road as any other upload — into `imported.items`, merged into the rendered
   * story — or `sceneMediaPool` (built from that story) would have nothing to
   * resolve the new attachment against. Unlike the Import & export panel's own
   * upload, this one does not `frameAll()` afterward: the point of uploading
   * from a scene is to keep working on that scene, not to be flown away from
   * it to survey everything on the globe.
   */
  const onScenePhotoUploaded = useCallback((file: ImportedFile) => { imported.add([file]); }, [imported]);

  /** Where a scene-context upload gets pinned: what the scene's own declared view
   *  shows when it has one — a photo uploaded while writing a scene belongs to that
   *  scene's place even if the live camera has drifted elsewhere — and the
   *  live view centre otherwise, the same fallback the Import panel uses. */
  const sceneUploadPosition = useCallback((): { lat: number; lon: number } | null =>
    placeInView(selectedScene?.camera) ?? viewCentre(), [selectedScene, viewCentre]);

  const addScene = useCallback(() => {
    setSelectedSceneId(sceneControl.create().id);
  }, [sceneControl.create]);

  // "Capture this view" finally has somewhere to put the pose it has been
  // producing and discarding. `createFromCamera` returns null for a pose that
  // cannot be flown to — mid-flight, or the first frame — and adds nothing, so
  // the deck never gains a slide that goes nowhere.
  const addSceneFromView = useCallback(() => {
    const scene = sceneControl.createFromCamera(draw.captureCamera());
    if (scene) setSelectedSceneId(scene.id);
    return scene;
  }, [sceneControl.createFromCamera, draw.captureCamera]);

  /**
   * The draw toolbar's OWN "Capture this view" button — a second entry point
   * to the same act, for someone who is drawing rather than sitting in the
   * Scenes panel already.
   *
   * This used to call `useAuthoring`'s internal `captureCamera`, which stored
   * the pose in local state and printed it back as a read-only line nobody
   * consumed — `createFromCamera`'s own doc comment already named the intended
   * destination ("'Capture this view' → a new scene at the end of the deck")
   * for the *other* caller; this button just never reached it. Wired to the
   * same `addSceneFromView` the Scenes panel uses, so a captured view is a
   * scene whichever panel it was captured from, and the Scenes drawer opens
   * (rather than merely toggling) so the result is somewhere to look, not a
   * change that happened off-screen.
   */
  const captureSceneFromDraw = useCallback(() => {
    const scene = addSceneFromView();
    if (scene) {
      // Not reachable today — the two chrome profiles turn `drawing` and
      // `sceneAuthoring` on and off together — but this button is gated only
      // on the former, so it stays correct if a future profile ever lets them
      // diverge: opening a surface the chrome policy hides would wedge it
      // partway visible with no rail button left to close it.
      if (chrome.sceneAuthoring) setOpenDrawer('scenes');
      setSceneCaptureNote(`"${scene.title || 'Untitled scene'}" added to the deck.`);
    } else {
      setSceneCaptureNote(CAPTURE_UNSETTLED);
    }
  }, [addSceneFromView, chrome.sceneAuthoring]);

  const removeScene = useCallback((id: string) => {
    sceneControl.remove(id);
    setSelectedSceneId((cur) => (cur === id ? null : cur));
  }, [sceneControl.remove]);

  /**
   * The deck Present steps through: the authored scenes reconciled with the
   * open document by the same merge the export uses, so a preview and a
   * download cannot disagree about what the story is.
   *
   * Only the scene *array* leaves this memo. The merged `Story` exists for the
   * length of one expression and is never bound to anything the globe can
   * reach: `deriveModel` makes a memory of every scene, so each view somebody
   * saved would stand on the globe as one more memory.
   */
  const presentedScenes = useMemo(() => {
    // A journey has the scenes that were chosen for it.
    if (journey) return [];
    const merged = sceneControl.toStory(story);
    // Nothing of their own: the presenter takes what the story holds.
    return merged && merged !== story ? merged.scenes : [];
  }, [sceneControl.toStory, story, journey]);

  /** The story with the drawn shapes and layers. */
  const drawnStory = useMemo(() => {
    // Their own work replaces what has the same id, and a file can use that id for something else.
    // What they took over from somebody's story takes its place there, and a drawing that of an older copy of it.
    const theirs = new Set(loadedStory?.items?.map((item) => item.id));
    const own = usingLocalStory ? idsOf(draw.items, sceneControl.scenes) : idsOf(draw.items.filter(({ id }) => !theirs.has(id) && !isUniqueId(id)));
    const base = story && !journey ? withOwnIds(story, own, 'file') : story;
    // With two older copies open, the drawing in the second one has another id here than in its file.
    const mine = new Set(usingLocalStory ? [] : draw.items.map(({ id }) => id).filter(isUniqueId));
    const copies = new Map(base?.items?.flatMap(({ id }) => {
      const inFile = names.of.get(id)?.inStory ?? '';
      return mine.has(inFile) ? [[id, inFile] as const] : [];
    }));
    const once = base && withoutCopies(base, copies);
    // `story` is still nullable here — the loading/error guards sit below.
    // `toStory` returns its argument unchanged when the stack is empty, so a
    // user with no layers keeps today's object identity and the viewer does not
    // rebuild its CZML data source for nothing.
    return layerControl.toStory(once && draw.items.length ? mergeAuthoredItems(once, draw.items) : once);
  }, [story, journey, usingLocalStory, loadedStory, names, draw.items, sceneControl.scenes, layerControl.toStory]);
  /** What leaves the app: everything on the globe, and the authored deck. The
   *  scrapbook's own Save is a different artifact with its own scenes, so it
   *  deliberately does not absorb these (see draftStory). */
  const exportStory = useMemo(() => {
    // In a journey a scene of theirs is a stop with an id of its own.
    const stops = new Set(journey?.scenes.map((scene) => scene.id));
    const shown = journey && drawnStory ? withLocalScrapbookPhotos(drawnStory, journeyMedia.current) : drawnStory;
    const whole = withAuthoredScenes(shown, sceneControl.scenes.filter((scene) => !stops.has('sb-' + scene.id)),
      { adoptedFrom: sceneControl.adoptedFrom });
    return journey && whole ? withPictures(whole, baseStory) : whole;
  }, [drawnStory, journey, baseStory, sceneControl.scenes, sceneControl.adoptedFrom]);
  /** The addresses that the layer panel answers for. The layers of a file were given to it when the file was opened. */
  const claimedUrls = useMemo(() => imported.layers.length
    ? new Set([...layerControl.claimedUrls, ...imported.layers.flatMap((layer) => layer.uri ?? [])]) : layerControl.claimedUrls,
  [imported.layers, layerControl.claimedUrls]);
  const hasUnsavedLocalView = usingLocalStory || hasLocalFiles || draw.items.length > 0 ||
    layerControl.layers.some(isUserLayer) || sceneControl.count > 0 ||
    memImport !== null || journey !== null;

  const handoffToXR = useCallback(async (navigate: () => void) => {
    setHandoffError(null);
    try {
      if (hasUnsavedLocalView && loadedStory && drawnStory && exportStory) {
        // The editor export also contains unchecked scenes. In a running
        // journey, hand off only what the reader chose.
        const selected = journey ? withLocalScrapbookPhotos(drawnStory, journeyMedia.current) : exportStory;
        await writeLocalHandoff(loadedStory, source, selected, memory, {
          saved: !!journey && savedJourney.current,
          // Their own map keeps its files.
          files: isSample ? [] : files.files,
        });
        expectXRReturn();
      } else {
        clearLocalHandoff();
      }
      retainWeatherDay(visitWeather?.day);
      navigate();
    } catch (e) {
      setHandoffError(e instanceof Error ? e.message : 'Could not move local data into VR.');
    }
  }, [hasUnsavedLocalView, loadedStory, drawnStory, exportStory, source, journey, memory, isSample, files.files, visitWeather]);

  /** What there is to say about the map, over its middle. */
  const notice: { says: string; button?: string; press?: () => void } | null =
    globeStatus === 'off' ? { says: 'The map is off.', button: 'Reload Atlas', press: reloadAtlas }
      : mapWarning ? { says: mapWarning, button: 'Retry satellite', press: () => chooseMap(DEFAULT_BASEMAP) }
        : globeStatus === 'slow' ? { says: 'Still loading imagery', button: 'Use offline map', press: () => chooseMap('natural') }
          : globeStatus === 'loading' ? { says: 'Preparing Earth…' } : null;

  /** Without the files that are still on their way, their map would leave Atlas incomplete. */
  const complete = !onMyMap || files.ready;
  // What Export KML and Export story JSON hand out, without what is near home and work. During a journey
  // its title, which Atlas made from the first and last stop, is made again from the stops that are left.
  const ioLeaving = interopOpen && complete ? exportStory : null;
  const ioPrivate = usePrivatePlaces(memory, ioLeaving);
  const ioCopy = useMemo(() => ioLeaving
    && withJourneyTitle(leavingCopy(ioLeaving, ioPrivate.state, keptBack.putBack), ioLeaving, journeySources.map(toEntry)),
  [ioLeaving, ioPrivate.state, keptBack.putBack, journeySources]);
  const viewInAR = directViewInAR && complete
    ? () => { void handoffToXR(directViewInAR); }
    : undefined;
  const viewInVR = vrAvailable && complete
    ? () => { void handoffToXR(() => {
        const url = new URL(window.location.href);
        url.searchParams.delete('xrReturn');
        url.searchParams.set('renderer', 'xr');
        // Without a date, the memory that is open can only be found at the end of the clock.
        const at = focused?.undated ? focused.timeMs : currentMs;
        if (Number.isFinite(at)) url.searchParams.set('t', String(Math.round(at)));
        setXRVisit(url.searchParams, memoriesNamed, focusedId);
        if (url.searchParams.get('view') === 'ar') url.searchParams.delete('view');
        window.location.assign(url.toString());
      }); }
    : undefined;

  // Stepping through authored scenes. The presenter owns the deck and the
  // keyboard; the camera and the clock stay here, because they belong to the
  // renderer this component owns.
  const presentScene = useCallback(
    (slide: DeckSlide) => {
      slideRef.current = slide;
      pause(); // The presenter owns the clock between chapters.
      if (slide.timeMs != null) scrub(slide.timeMs);
      setFocusedId(slide.id);
      // Claim the fly so the playback fly-through doesn't re-fly this scene
      // from under the presenter a frame later.
      flownToRef.current = slide.id;
      chosen.current = { ...chosen.current, id: slide.id, ms: slide.timeMs ?? chosen.current.ms };
      if (!viewer || viewer.isDestroyed() || !slide.camera) return;
      const { lon, lat, height, heading, pitch, roll, range } = slide.camera;
      const duration = reduceMotion ? 0 : slide.transition.durationMs / 1000; // already 0 for a cut
      // The sample was framed on a sharper map. What somebody framed themselves stays as it is.
      const clear = displaySample || !slide.framed ? clearDistance(viewer) : 0;
      if (range != null) {
        void viewer.camera.flyToBoundingSphere(
          new Cesium.BoundingSphere(Cesium.Cartesian3.fromDegrees(lon, lat, height ?? 0), 1),
          {
            duration,
            offset: new Cesium.HeadingPitchRange(
              Cesium.Math.toRadians(heading ?? 0),
              Cesium.Math.toRadians(pitch ?? -35),
              Math.max(range, clear),
            ),
          },
        );
        return;
      }
      void viewer.camera.flyTo({
        destination: Cesium.Cartesian3.fromDegrees(lon, lat, height ?? 1_800_000),
        orientation: {
          heading: Cesium.Math.toRadians(heading ?? 0),
          pitch: Cesium.Math.toRadians(pitch ?? -90),
          roll: Cesium.Math.toRadians(roll ?? 0),
        },
        duration,
      });
    },
    [viewer, pause, scrub, reduceMotion, displaySample],
  );

  // Their map waits for the files that are kept on this device, but not in place of a globe that is there already.
  if (loading || (onMyMap && !files.ready && !shown.current)) return <BootScreen />;
  if (error || !model || !story) {
    return <StoryLoadError error={error} memoryUrl={memory?.url} historyScope={historyGrantActive} />;
  }
  shown.current = true;
  const placeCount = model.stats.places + otherPlaces.length;
  return (
    <div onPointerDownCapture={chrome.embedded ? undefined : unlockSound} onKeyDownCapture={chrome.embedded ? undefined : unlockSound}
      data-android-webview={nativePlatform() === 'android' || undefined}
      data-atmosphere={gpu ? 'webgpu' : 'webgl'} data-sky={physicalSky ? 'physical' : 'stock'} className={`atlas-app${chrome.embedded ? ' is-embed' : ''}${cleanView ? ' is-quiet' : ''}`}>
      <Starfield />
      {chrome.topBar && (
      <TopBar
        sound={sound} onSound={toggleSound}
        onFrameAll={frameAll}
        journalOpen={journalOpen}
        onJournal={() => { cue('open'); setOpenDrawer(null); setJournalOpen(v => !v); pause(); }}
        tools={chrome.rail && (
      <Rail
        onFrameAll={frameAll}
        onDraw={noMap ? undefined : () => (drawing ? stopDrawing() : setDrawing(true))}
        drawing={drawing}
        onPeople={peopleGroups.length ? () => toggleDrawer('people') : undefined}
        peopleOpen={peopleOpen}
        onCollections={() => toggleDrawer('scrapbook')}
        collectionsOpen={sbOpen}
        // Count what the drawer can actually show, so the badge can never claim
        // memories this story can't resolve.
        scrapbookCount={sbEntries.length}
        onPresent={() => startPresent()}
        onScenes={() => toggleDrawer('scenes')}
        scenesOpen={scenesOpen}
        sceneCount={sceneControl.count}
        onInterop={() => toggleDrawer('interop')}
        interopOpen={interopOpen}
        onMemory={memory && (isNativeShell() || memory.historyScope) ? () => setMemoryOpen((open) => !open)
          : canConnect ? () => setConnectOpen(true) : undefined}
        memoryConnected={source === 'memory'}
        memoryOpen={memoryOpen}
        // `memoryToStory` returns `scenes: []`, so gating on scenes hid Present
        // from every real story and left it reachable only from the bundled
        // demo. `buildDeck` now projects memories when a story has no authored
        // scenes, so the honest question is whether there is anything to show.
        canPresent={presentedScenes.length > 0 || model.memories.length > 0}
        importedCount={imported.items.length}
        authoring={!displaySample}
        interopEnabled={chrome.interop}
        myMap={isSample && !memImport && chrome.interop ? { open: mine, show: showMyMap } : undefined}
        onAbout={() => setAboutOpen(true)}
        reportHref={sharedStory ? reportStoryHref(sharedStory) : undefined}
      />
        )}
        onSearch={() => { pause(); setJournalOpen(false); setOpenDrawer(null); setPaletteOpen(true); }}
        onViewInAR={viewInAR}
        onViewInVR={viewInVR}
        handoffError={handoffError}
        live={source === 'memory'}
        sample={displaySample}
        localData={unsavedFiles || onMyMap}
        kept={onMyMap}
        onConnect={canConnect ? () => setConnectOpen(true) : undefined}
        // On a phone the panel with the location switches covers this place, so it shows the note itself.
        deviceNote={layersOpen ? null : device.note}
        sceneMode={sceneMode}
        onSceneMode={chooseMode}
        layers={(
          <MapLayers
            open={layersOpen}
            basemap={basemap}
            satelliteSource={satelliteSource}
            sunLighting={sunLighting}
            buildings={buildings}
            sceneMode={sceneMode}
            offline={serverMaps ? { viewer, active: offlinePack, select: selectArea } : undefined}
            buildingsAvailable={!offlinePack && buildingsAvailable}
            buildingsError={offlinePack ? 'Select an online basemap first' : buildingsError}
            onBasemap={map => {
              cancelRooftop.current();
              setRooftop(null);
              setBuildingsError(null);
              setBuildings(false);
              chooseMap(map);
            }}
            weatherEffects={weatherEffects}
            onWeather={offlinePack ? undefined : () => setWeatherEffects(v => !v)}
            display={<>
              <div className="lay-head">Journey</div>
              <label className="vis-row"><input type="checkbox" checked={showLabels} onChange={() => setShowLabels(v => !v)} />Photo labels</label>
              <label className="vis-row"><input type="checkbox" checked={showTrail} onChange={() => setShowTrail(v => !v)} />Route between memories</label>
              {!displaySample && <>
                <label className="vis-row"><input type="checkbox" checked={showPlaces} onChange={togglePlaces}/>Named places</label>
                {memory && <label className="vis-row"><input type="checkbox" checked={showVisits} onChange={toggleVisits}/>Timeline visits</label>}
                {memory && showVisits && <p className="vis-note" role="status">{visitsNote(timelineVisits)}</p>}
                <div className="lay-head">Drawings & media</div>
                <VisibilityToggles inline open hidden={hiddenCategories} onToggleCategory={toggleVisibilityCategory}
                  onToggle={() => {}} onClose={() => {}}/>
              </>}
              <div className="lay-head">This device</div>
              <label className="vis-row"><input type="checkbox" checked={sound} onChange={toggleSound}/>Sound effects</label>
              <label className="vis-row"><input type="checkbox" checked={enhanced}
                onChange={() => { rememberSky(!enhanced); setEnhanced(!enhanced); }}/>Realistic sky and clouds</label>
              {locationAvailable() && <label className="vis-row"><input type="checkbox" checked={device.locating}
                aria-describedby="where-you-are" onChange={device.toggleLocating}/>Show my location</label>}
              {locationAvailable() && <p className="vis-note" id="where-you-are">Atlas does not save your location. The map loads pictures of the area around you from its map service.</p>}
              {nearbyAlertsAvailable() && <label className="vis-row"><input type="checkbox" checked={device.nearby}
                onChange={device.toggleNearby}/>Nearby memory alerts</label>}
              {device.note && <p className="vis-note" role="status">{device.note}</p>}
              {!phone && <label className="vis-row"><input type="checkbox" checked={shortcuts} onChange={toggleShortcuts}/>Keyboard shortcuts</label>}
            </>}
            onToggleSun={toggleSun}
            onToggleBuildings={() => {
              cancelRooftop.current();
              setRooftop(null);
              setBuildingsError(null);
              setBuildings((v) => !v);
            }}
            onToggle={() => { cue('open'); setJournalOpen(false); setOpenDrawer(null); setLayersOpen((o) => !o); }}
            onClose={() => setLayersOpen(false)}
            layers={layerControl}
            failedLayers={failedLayers}
          />
        )}
      />
      )}
      <main className="atlas-stage">
        {/* First in the page, so that a keyboard is not led through the whole map to "Play journey". */}
        {titled && (
          <section ref={setRouteIntro} className={`route-intro${displaySample ? " sample" : ""}`} aria-label="Current journey">
            <span>{displaySample ? 'Sample journey' : onMyMap ? 'On this device' : sharedStory ? 'Shared story' : 'My history'}</span>
            {source === 'memory' && !memImport && model.memories.length === 0 && <>
              <NoLocatedMemories change={() => setMemoryOpen(true)}
                visits={visitsOnly === null ? null : { count: visitsOnly, shown: showVisits, show: showOnlyVisits }}/>
              {chrome.interop && <button className="start-journey" onClick={() => toggleDrawer('interop')}>Import memories</button>}
            </>}
            <h1>{story.title}</h1>
            {onMyMap && notKept && <p>{NOT_KEPT}</p>}
            {unsavedFiles && !onMyMap && <p>Not saved: the files you opened go when you close Atlas. Export the map in Import &amp; export.</p>}
            {partial && !memImport && <p>
              The newest {partial.shown.toLocaleString()} of {partial.total.toLocaleString()} memories with a place.
            </p>}
            {onMyMap && model.memories.length === 0 ? <>
              {!notKept && <p>{!files.ready ? 'Loading your files…' : draw.items.length || sceneControl.count || hasLocalFiles ? 'Your drawings and files are kept on this device.'
                : noMap ? 'Open a KML, KMZ, GPX or GeoJSON file.' : 'Add notes and drawings, or open a KML, KMZ, GPX or GeoJSON file.'}</p>}
              {otherPlaces.length > 0 && <button className="browse-moments" onClick={() => setJournalOpen(true)}><ImagesIcon/>
                {otherPlaces.length.toLocaleString()} {otherPlaces.length === 1 ? 'place' : 'places'} <b>›</b>
              </button>}
              <button className="browse-moments" onClick={() => toggleDrawer('interop')}><UploadIcon/>Open a file <b>›</b></button>
              {chrome.drawing && !noMap && <button className="start-journey" onClick={() => { startNote.current = true; setDrawing(true); }}><PencilIcon/>Add a note</button>}
            </> : <>
              <button className="browse-moments" onClick={() => setJournalOpen(true)}><ImagesIcon/>
                {model.stats.memories.toLocaleString()} {model.stats.memories === 1 ? 'memory' : 'memories'} · {placeCount.toLocaleString()} {placeCount === 1 ? 'place' : 'places'} <b>›</b>
              </button>
              {displaySample && chrome.interop && <button className="browse-moments" onClick={() => showMyMap(true)}><PencilIcon/>Start my own map <b>›</b></button>}
              {model.memories.length > 0 && <button className="start-journey" onClick={() => startPresent(true)}><PlayIcon/>Play journey</button>}
            </>}
          </section>
        )}
        <CesiumStoryViewer
          overview={viewContext === 'overview' && !journey && !presenting ? wholeMap : null}
          story={story}
          memories={markedMemories}
          places={showPlaces ? places : []}
          visits={timelineVisits.visits}
          focusedId={focused?.id ?? null}
          basemap={basemap}
          offlinePack={offlinePack}
          onSatelliteSource={setSatelliteSource}
          onGlobeStatus={(status) => {
            setGlobeStatus(status);
            // Nobody can draw without the map. A shape that is complete is kept.
            if (status === 'off') { draw.settle(); setDrawing(false); }
          }}
          onBasemapUnavailable={(reason) => { chooseMap('natural'); setMapWarning(reason); }}
          onFailedLayers={setFailedLayers}
          weatherEffects={weatherEffects}
          atmosphere={enhanced && !chrome.embedded}
          onAtmosphere={setPhysicalSky}
          sunLighting={sunLighting}
          weather={weather}
          weatherLocation={searchedPlace ?? (viewContext === 'memory' ? currentPlace : null)}
          mapFocus={searchedPlace ?? (viewContext === 'memory' ? currentPlace : null)}
          buildings={buildings}
          onBuildingSource={setBuildingsError}
          onBuildingsUnavailable={(reason) => {
            if (!approach) setRooftop({ phase: 'unavailable', surface: 'aerial', message: reason });
            setBuildings(false);
            setBuildingsError(reason);
          }}
          onViewer={(next) => { setViewer(next); if (!next) setPlaying(false); }}
          onPick={draw.mode === 'idle' ? inspect : undefined}
          onPickPlace={draw.mode === 'idle' ? pickPlace : undefined}
          onHover={setHoveredId}
          onInteract={() => { stopMotion(); setSearchedPlace(null); setViewContext('free'); }}
          layers={offlinePack ? undefined : layerControl.layers}
          claimedUrls={claimedUrls}
          sceneMode={sceneMode}
          reduceMotion={reduceMotion}
          timeMs={Number.isFinite(currentMs) ? currentMs : model.timeline.startMs}
          lon={currentPlace?.lon}
          extraItemIds={importedIds}
          filePlaces={shownPlaces}
          focusedPlaceId={isFilePlace(focusedPlace) ? focusedPlace.id : focused && undatedPins.has(focused.id) ? focused.id : null}
          leftOut={leftOut}
          journeyLegs={travel}
          hideJourneyRoute={!showTrail || draw.mode === 'note'}
          showImages={!hiddenCategories.has('photo')}
        />
        <GlobeControls
          explore={chrome.topBar && !chrome.embedded && !drawing ? {
            viewer, memory: viewContext === 'memory' ? (focused ?? currentPlace) : null,
            search: searchedPlace, place: focusedPlace, onPause: stopMotion,
            onRooftop: sceneMode === '3d' ? approachPlace : undefined,
            busy: approach, model3D: rooftop3D, offline: !!offlinePack, panel: setExploreButtons,
          } : undefined}
          onZoomIn={() => zoomGlobe(1)}
          onZoomOut={() => zoomGlobe(-1)}
          onTilt={tiltGlobe}
          onNorth={pointNorth}
          onFit={frameAll}
          onQuiet={chrome.topBar ? () => setCleanView(v => !v) : undefined}
          quiet={cleanView}
          disabled={!viewer}
          tiltDisabled={sceneMode === '2d'}
          tilted={tilted}
        />
        <div className="atlas-overlay">
          {!presenting && !focused && viewContext !== 'overview' && <PlaceChip
            memory={viewContext === 'memory' ? currentPlace : null} searchedPlace={searchedPlace} />}
          {!presenting && chrome.scrapbook && showLabels && !focused && !searchedPlace && (
            <ScrapbookFrames memories={scrapbook} hoveredId={hoveredId} onSelect={inspect} viewer={viewer}
              title={routeIntro} buttons={exploreButtons} notice={mapNotice} />
          )}
        </div>
        {rooftop && <div className="rooftop-status" role="status">{rooftop.message}
          {approach && <button onClick={stopMotion}>Cancel</button>}</div>}
        {!rooftop && notice &&
          <div ref={setMapNotice} className="atlas-load" role="status">
            {notice.says}
            {notice.press && <><span className="gap"> </span><button onClick={notice.press}>{notice.button}</button></>}
          </div>}
        {(journey || (leg && !chrome.embedded && (playing || viewContext === 'memory'))) && (
          <TravelReadout title={story.title || 'Scrapbook'} leg={leg} ms={currentMs} playing={playing}
            exit={journey ? exitJourney : undefined}
            following={follow}
            toggleFollow={!reduceMotion && sceneMode === '3d' ? () => {
              if (!followTravel && viewer && travel) showTravelPosition(viewer, travel, currentMs);
              setFollowTravel(v => !v);
            } : undefined} />
        )}
        {!journey && memImport && !storyEntities(memImport.story).length && (
          <div className="atlas-journey-chip" role="status">
            <span>That import matched nothing with coordinates. Widen the range or the area.</span>
            <button onClick={clearImport}>Clear import</button>
          </div>
        )}
      </main>
      {(
        focusedNote ? (
          <NoteCard note={focusedNote} onClose={closeNote} />
        ) : focusedPlace ? (
          <PlaceCard place={focusedPlace} onFly={flyToPlace} onClose={closePlace} />
        ) : (
          <MemoryInspector
            photoClock={!journey && !memImport && focused ? photoClocks.get(focused.id) : undefined}
            onClockChange={(day) => {
              if (!focused) return false;
              const option = photoClocks.get(focused.id);
              if (!option || !setPhotoClock(focused.id, day, photoClocks)) return false;
              pause();
              scrub(option.corrected ? option.saved : option.local);
              setFocusedId(focused.id);
              return true;
            }}
            serverMap={offlinePack}
            memory={focused}
            sample={displaySample && story.id === 'world-postcards'}
            placeDescription={focused?.placeId ? places.find(p => p.id === focused.placeId)?.description : undefined}
            onRead={playing ? pause : undefined}
            caption={focused ? captions.get(toBaseId(focused.id)) : undefined}
            notKept={sb.notKept && sb.count > 0 && !sbOpen}
            onCaption={chrome.collect && chrome.scrapbook && focused && canCollect(focused)
              ? text => sb.setCaption(toBaseId(focused.id), text) : undefined}
            onDismiss={() => { pause(); setFocusedId(null); }}
            onRooftop={sceneMode === '3d' ? approachPlace : undefined}
            rooftop3D={rooftop3D}
            rooftopBusy={approach}
            related={related}
            place={focused ? placeIndex.get(focused.placeId ?? `name:${focused.place ?? ''}`) ?? null : null}
            weather={visitWeather}
            onFly={inspect}
            onExpand={() => {
              if (!focused) return;
              const media = memoriesNamed.filter(m => mediaThumb(m) || mediaVideo(m));
              const nearby = media.filter(m => m.id === focused.id || (focused.placeId ? m.placeId === focused.placeId :
                !!focused.place && m.place === focused.place));
              setGallery(nearby.length > 1 ? nearby : media);
              setLightbox(focused);
            }}
            collected={focused ? collected(focused) : false}
            // Offered when the embed policy allows collecting at all, AND
            // (it is already collected — so un-collecting always works — or
            // it could newly become collectible). A stop that resolves to
            // neither gets no button rather than one that silently does
            // nothing when pressed.
            onCollect={
              chrome.collect && focused && (collected(focused) || canCollect(focused))
                ? () => toggleCollect(focused)
                : undefined
            }
          />
        )
      )}
      <TimeMachine
        onPlayDay={journey ? undefined : (memories, title) =>
          playStory(buildScrapbookStory(memories.map(toEntry), { title, visibility: 'private' }), memories)}
        beats={beats}
        model={model}
        activeMemory={viewContext === 'memory' ? currentPlace : null}
        searchedPlace={searchedPlace}
        currentMs={Number.isFinite(currentMs) ? currentMs : model.timeline.startMs}
        playing={playing}
        playbackRate={playbackRate}
        onPlaybackRate={(rate) => { chosen.current.rate = rate; setPlaybackRate(rate); }}
        onInspect={inspect}
        sunLighting={sunLighting}
        onTogglePlay={togglePlay}
        onToggleSun={toggleSun}
        onScrub={scrub}
        onScrubEnd={(ms) => { closePanels(); settleScrub(ms); chosen.current = { ...chosen.current, id: flownToRef.current, ms }; }}
        onStep={step}
      />
      {chrome.scrapbook && (
      <ScrapbookDrawer
        open={sbOpen}
        loading={!complete}
        readingStops={journeys.pending}
        starter={canStartJourney ? <JourneyStarter trips={journeys.trips} open={sbEntries.length === 0} onStart={startJourney} /> : undefined}
        spanError={journeys.error}
        onRetryStops={journeys.retry}
        spanNote={journeys.clipped ? SPAN_CLIPPED : undefined}
        entries={sbEntries}
        away={sb.away}
        notKept={sb.notKept}
        travel={draftLegs}
        onTravelMode={sb.setTravel}
        title={sb.draft.title}
        canSave={!!memory && !memory.historyScope}
        canConnect={canConnect}
        scenes={sceneControl.scenes}
        selectedSceneIds={journeySceneIds}
        onToggleScene={toggleJourneyScene}
        canClear={sb.count > 0}
        undo={sb.undo && {
          ...sb.undo,
          run: () => {
            if (sb.undo?.what === 'all') setJourneySceneIds((now) => new Set([...cleared.current, ...now]));
            sb.undo?.run();
          },
        }}
        saveState={saveState}
        leftOutNote={leftOutNote(layerControl.storyLayers)}
        downloadBlocked={!sbCopy?.story}
        privacy={sbCopy && <PrivatePlacesNote
          state={sbPrivate.state} leftOut={sbCopy.leftOut} putBack={sbCopy.putBack}
          onPutBack={keptBack.add} onLeaveOut={keptBack.remove} onRetry={sbPrivate.retry} onAnyway={sbPrivate.anyway}
          lineClass="sb-status" buttonClass="sb-browse"
        />}
        onClose={closeScrapbook}
        onTitle={sb.setTitle}
        onRemove={sb.remove}
        onRemoveAway={sb.removeAway}
        // Clearing the scrapbook draft while leaving scenes checked into a
        // journey that no longer has a scrapbook draft to go with it would
        // leave the drawer half-reset. Clear resets both.
        onClear={() => { cleared.current = journeySceneIds; sb.clear(journeySceneMemories.length > 0); setJourneySceneIds(new Set()); }}
        onCurate={curate}
        onPlay={playScrapbook}
        onSave={() => void saveScrapbook()}
        onDownload={downloadScrapbook}
      />
      )}
      {chrome.people && (
        <PeoplePanel open={peopleOpen} groups={peopleGroups} onClose={closePeople} onPlayPerson={playPersonJourney} />
      )}
      {journalOpen && !presenting && chrome.topBar && <LeavingContext.Provider value={leaving}>
        <AtlasJournal story={story} memories={memoriesNamed} selected={focusedId} onClose={() => setJournalOpen(false)}
          places={otherPlaces} onPlace={goToPlace}
          onMakeStory={journey ? undefined : (rows, title) => {
            const selection = buildScrapbookStory(rows.map(toEntry), { title, visibility: 'private' });
            setJournalOpen(false);
            playStory(selection, rows);
          }}
          loading={!complete} sample={displaySample} onSelect={inspectFromList} onPlay={() => startPresent(true)}
          onMedia={(m, group) => { setGallery(group); setLightbox(m); }} />
      </LeavingContext.Provider>}
      {connectOpen && <ConnectMemorySheet connectedUrl={memory?.url} onClose={() => setConnectOpen(false)} />}
      {memory && source === 'memory' && !chrome.embedded && <EarlierWork memory={memory} />}
      {aboutOpen && <AboutAtlas onClose={() => setAboutOpen(false)} />}
      {memoryOpen && memory && (
        <MemoryConnection url={memory.url} historyScope={memory.historyScope} onClose={() => setMemoryOpen(false)} />
      )}
      {chrome.commandPalette && (
      <CommandPalette
        open={paletteOpen}
        memories={memoriesNamed}
        ownPlaces={otherPlaces}
        onClose={closePalette}
        onSelect={(m) => { inspectFromList(m); closePalette(); }}
        onSelectOwnPlace={(place) => { goToPlace(place); closePalette(); }}
        // pause() first, for the same reason `inspect` does: the playback
        // fly-through would otherwise yank the camera straight back off the
        // place the user just picked.
        onSelectPlace={(gp) => {
          stopMotion();
          setBuildings(false);
          setBuildingsError(null);
          setFocusedId(null);
          setFocusedPlace(null);
          setFocusedNote(null);
          setLightbox(null);
          setSearchedPlace(gp);
          setViewContext('free');
          flyToGeoPlace(gp);
          closePalette();
        }}
        // The palette offers this area as an opt-in for nearby results.
        near={focused?.lat != null && focused?.lon != null
          ? { lat: focused.lat, lon: focused.lon }
          : undefined}
      />
      )}
      <Lightbox memory={lightbox} memoryEndpoint={displaySample || sharedStory ? undefined : memory?.url} group={gallery} onSelect={setLightbox} onClose={closeLightbox}
        onMap={m => { closeLightbox(); inspect(m); }} />
      {chrome.drawing && (
        <AuthoringToolbar
          {...draw.toolbarProps}
          // Overrides the pass-through pair from `useAuthoring`: see
          // `captureSceneFromDraw`.
          onCaptureCamera={captureSceneFromDraw}
          capturedCamera={sceneCaptureNote}
          onDone={stopDrawing}
          notice={notKept ? NOT_KEPT : undefined}
        />
      )}
      {chrome.sceneAuthoring && scenesOpen && (
        <aside className="atlas-scenes" aria-label="Scene authoring">
          <SceneList
            scenes={sceneControl.scenes}
            selectedId={selectedSceneId}
            onSelect={setSelectedSceneId}
            onCreate={addScene}
            // Only offered once a controller is mounted on a live viewer:
            // before that there is no pose to capture and the control would be
            // a lie.
            onCaptureScene={draw.ready ? addSceneFromView : undefined}
            onRemove={removeScene}
            removed={sceneControl.removed}
            onPutBack={sceneControl.putBack}
            onMove={sceneControl.move}
            onMoveTo={sceneControl.moveTo}
            problems={sceneControl.problems}
            onClose={() => closeDrawer('scenes')}
            notice={notKept ? NOT_KEPT : undefined}
          />
          <SceneEditor
            scene={selectedScene}
            index={selectedSceneIndex < 0 ? 0 : selectedSceneIndex}
            count={sceneControl.count}
            onPatch={(patch) => { if (selectedSceneId) sceneControl.update(selectedSceneId, patch); }}
            onRemove={() => { if (selectedSceneId) removeScene(selectedSceneId); }}
            onCaptureCamera={draw.captureCamera}
            problems={sceneControl.problems}
            // The *rendered* story, deliberately — the same object Presenter
            // builds its deck from. `sceneBackground` resolves an attached id
            // against this document's `items`/`media`, so offering candidates
            // from `exportStory` would let the author attach an entity the
            // presenter cannot see, and the slide would come back blank.
            story={story}
            uploadApi={ATLAS_API}
            onUploadPhoto={onScenePhotoUploaded}
            uploadPosition={sceneUploadPosition}
          />
        </aside>
      )}
      {chrome.interop && (
      <InteropPanel
        open={interopOpen}
        onClose={closeInterop}
        story={complete ? exportStory : null}
        shared={ioCopy?.story ?? null}
        privacy={ioCopy && <PrivatePlacesNote
          state={ioPrivate.state} leftOut={ioCopy.leftOut} putBack={ioCopy.putBack}
          onPutBack={keptBack.add} onLeaveOut={keptBack.remove} onRetry={ioPrivate.retry}
          onAnyway={ioPrivate.anyway} anywayLabel="Export anyway" layers={ioCopy.story ? layersLine(ioCopy.story) : ''}
          lineClass="io-note" buttonClass="io-link" dimClass="" errClass="warn"
        />}
        files={imported.files}
        kept={onMyMap}
        inJourney={journey !== null}
        onImported={addFiles}
        onRemoveFile={files.removeFile}
        onClearImported={() => imported.files.forEach(files.removeFile)}
        onExported={(saved) => { files.markSaved(saved); reload(); }}
        onFrameImported={requestFrameImported}
        memory={memory}
        onMemoryImported={onMemoryImported}
        onConnectMemory={canConnect ? () => setConnectOpen(true) : undefined}
        onOpenStory={(saved) => {
          // Its layers come last: the journey that played before may have had the same ones.
          playStory(saved, baseModel?.memories ?? [], true);
          layerControl.mergeStoryLayers(saved.layers, saved.id);
        }}
        // Sharing moved here from the top bar: a link and an iframe snippet are
        // ways of getting a view *out*, which is what this panel is. Passed
        // only when sharing is on, so the button cannot open a panel that the
        // chrome policy has already decided not to mount.
        onShare={chrome.share && !hasUnsavedLocalView ? share : undefined}
        shareUrl={safeShareUrl}
        // Where an upload gets pinned: the middle of the view, read at the
        // moment the file is chosen.
        //
        // This was the focused memory, and the panel said "pinned where the
        // camera is looking" beside it — which was not true and diverged on the
        // very first load, with no user error required: the opening flight
        // frames `memories[0]` while `model.focused` defaults to
        // `memories[length - 1]`, so a photo added to a freshly opened story
        // landed on a different memory than the one on screen. Flying somewhere
        // else did not help, because a focused memory does not move with the
        // camera. A getter rather than a value because the camera moves between
        // renders and the answer must be the view at the moment of the pick.
        uploadPosition={viewCentre}
      />
      )}
      <Presenter
        story={story}
        open={presenting}
        autoAdvance={guided}
        onExit={exitPresent}
        onSceneEnter={presentScene}
        // The authored deck, reconciled for export. Kept out of `story` on
        // purpose — see `presentedScenes`.
        authoredScenes={presentedScenes}
        // Without these the presenter opens empty on any Memory story: the deck
        // is built from scenes, and a Memory archive has none.
        memories={model.memories}
        captions={slideCaptions}
        initialSceneId={guided ? focusedId : null}
        reduceMotion={reduceMotion}
      />
      {chrome.interop && <DropOverlay visible={dragging} />}
      {chrome.share && !hasUnsavedLocalView && (
        <SharePanel
          open={shareOpen}
          onClose={closeShare}
          href={window.location.href}
          camera={shareCamera}
          // The moment on screen, not `model.timeline.startMs` — a link that
          // reopened at the start of the archive would not be a link to "this
          // view" in any sense the button's label claims.
          timeMs={Number.isFinite(currentMs) ? currentMs : null}
          // A memory-backed view cannot honestly be embedded: the credentials
          // are stripped on the way out (they have to be) and the reader would
          // get the bundled sample instead. The panel says so rather than
          // producing a snippet that renders somebody else's demo.
          privateSource={source === 'memory'}
          storyTitle={story.title}
          // The deck lives in local storage until it is saved or downloaded, and
          // a link carries neither. Saying so is the difference between sharing
          // a view and appearing to share a story.
          unsavedScenes={sceneControl.count}
        />
      )}
      {chrome.embedBar && (
        <EmbedBar
          title={story.title}
          // The same data question the rail asks — kept identical on purpose,
          // because a Present button that opens an empty deck is the failure
          // this bar exists to avoid.
          canPresent={presentedScenes.length > 0 || model.memories.length > 0}
          onPresent={() => startPresent()}
          presenting={presenting}
          href={window.location.href}
        />
      )}
    </div>
  );
}
