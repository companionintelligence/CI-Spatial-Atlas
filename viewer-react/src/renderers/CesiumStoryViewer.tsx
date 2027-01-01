import { bindPinVisibility, pinPosition, pinRoom, pinVisible, memoryLabelLayout, MEMORY_LABEL_FONT } from './pinVisibility.js';
import { addTravelLayer } from './journeyTravel.js';
import type { TravelLeg } from '../story/travel.js';
import { isScrapbook } from '../story/travelDisplay.js';
import { packImagery } from '../offline/imagery.js';
import type { MapPack } from '../offline/maps.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as Cesium from 'cesium';
import { Viewer, CzmlDataSource, Cesium3DTileset, type CesiumComponentRef } from 'resium';
import { storyToCzml, timelineBounds, type Story, type Place } from '@companion-atlas/story';
import { clockMs } from '../model/cesiumClock.js';
import type { AtlasMemory } from '../model/atlasModel.js';
import type { MemoryWeather } from '../memory/weather.js';
import { weatherScenePreset } from './historicalAtmosphere.js';
import { mountLocalWeather } from './localWeather.js';
import { AERIAL_TONE, DEFAULT_BASEMAP, gibsTimesForWindow, OPEN_SEA, resolveBasemap } from './basemaps.js';
import { layFloor, type Floor } from './offlineFloor.js';
import { cutFloorWhenDrawn, selectBasemapLayers, type MountedBasemapLayers } from './basemapSelection.js';
import { satelliteTiles, type SatelliteSource } from './openMaps.js';
import { mountSkyStage, type SkyStage } from './sky/skyStage.js';
import { skyQuality } from './sky/model.js';
import { governFrames } from './frameGovernor.js';
import { createTerrain, watchTerrainFailure } from './terrain.js';
import { watchImageryHealth } from './imageryHealth.js';
import { fitAllCamera, watchBars, type WholeMap } from './fitAllCamera.js';
import type { FilePlace } from '../story/filePlaces.js';
import { recordedWays } from '../story/recordedWays.js';
import { routeLines, wayThrough } from '../story/routeLines.js';
import { buildPinLayer, choosePin, pinNames } from './filePins.js';
import { buildVisitsLayer } from './visitsLayer.js';
import type { TimelineVisit } from '../memory/timelineVisits.js';
import { cropNoteLabel } from '../authoring/draft.js';
import { MEMORY_PREFIX, PIN_PREFIX, PLACE_PREFIX } from '../authoring/ids.js';
import { notePointer, pressedEntity, toCartesians } from '../authoring/pick.js';
import { GOOGLE_ION_ASSET_ID, requestGoogleTiles } from './googleTiles.js';
import { createStorySky } from './storySky.js';
import { markBuildingFailure, mountAltitudeDetail, registerBuildingSurface, registerPhotorealisticSurface } from './rooftop.js';
import { createLayerScene, type LayerScene } from '../layers/cesium.js';
import type { AtlasLayer } from '../layers/model.js';
import { itemOfPacket, keepForGlobe, redrawChanged, type CzmlLike } from './globeCzml.js';
import { AppStopped } from '../ui/AppStopped.js';

const PLACEHOLDER_TOKEN = 'your_cesium_ion_token_here';
type Located = AtlasMemory & { lat: number; lon: number };

// Distances are measured from Earth's centre. A city at ~6,380 km keeps
// about 60% of day/night shading so streets remain legible at dawn. Orbit
// gets the full terminator. The astronomical clock sets the sun direction.
const LIT_FADE_OUT = 4_500_000;
const LIT_FADE_IN = 7_600_000;

/**
 * Ask for one frame.
 *
 * Under `requestRenderMode` Cesium only draws when something tells it to. It
 * works that out for itself for the things it owns — camera moves, entity and
 * imagery-collection changes, tiles finishing, the clock moving — but a plain
 * property set on `globe` or `scene` is invisible to it. Every such mutation in
 * this file is followed by one of these; without it the change is real in the
 * scene graph and simply never appears, which looks exactly like a frozen app.
 */
function nudge(v: Cesium.Viewer | null | undefined): void {
  if (v && !v.isDestroyed()) v.scene.requestRender();
}

export { watchTerrainFailure } from './terrain.js';

function applySunLighting(globe: Cesium.Globe, on: boolean, stock: { out: number; in: number }): void {
  globe.enableLighting = on;
  globe.dynamicAtmosphereLighting = on;
  globe.dynamicAtmosphereLightingFromSun = on;
  globe.lightingFadeOutDistance = on ? LIT_FADE_OUT : stock.out;
  globe.lightingFadeInDistance = on ? LIT_FADE_IN : stock.in;
}

/** Never pass Google's URL or response body through to the UI or console. */
function buildingFailure(status?: number): string {
  if (status === 401 || status === 403) return 'Google denied 3D tiles. Check Map Tiles API access and billing.';
  if (status === 404) return 'Google 3D data is unavailable for this project.';
  if (status === 429) return 'Google’s 3D tile limit was reached. Try again later.';
  return 'Could not load 3D buildings. Check your connection and retry.';
}

/* OSM is a building-only layer. It never replaces terrain and imagery. */
export function attachOsmBuildings(viewer: Cesium.Viewer, tiles: Cesium.Cesium3DTileset, failed: () => void) {
  const { scene } = viewer;
  scene.primitives.add(tiles);
  const unregister = registerBuildingSurface(viewer, tiles, 'osm');
  let active = true;
  const stop = tiles.tileFailed.addEventListener(({ message }: { message?: string }) => {
    if (/status code:\s*(401|403|429)\b/i.test(message ?? '')) {
      queueMicrotask(() => { if (active) { detach(); failed(); } });
    }
  });
  function detach() {
    if (!active) return;
    active = false;
    stop();
    unregister();
    if (!viewer.isDestroyed()) {
      scene.primitives.remove(tiles);
      nudge(viewer);
    }
  }
  nudge(viewer);
  return detach;
}

// A globe-scale parent can return a height at every point while painting
// just a few flat pixels across a city. Require a loaded mesh of useful
// scale at each ground sample too. Sky at the edge of an orbital view is OK.
function meshCoversView(
  viewer: Cesium.Viewer, mesh: Cesium.Cesium3DTileset, loaded: Set<Cesium.Cesium3DTile>,
) {
  const { canvas, globe } = viewer.scene;
  if (!canvas?.clientWidth || !canvas.clientHeight || !loaded.size) return false;
  try {
    for (const [x, y] of [[0.5, 0.5], [0.15, 0.15], [0.85, 0.15], [0.85, 0.85], [0.15, 0.85]] as const) {
      const pixel = new Cesium.Cartesian2(canvas.clientWidth * x, canvas.clientHeight * y);
      const ray = viewer.camera.getPickRay(pixel);
      const hit = (ray && globe.pick(ray, viewer.scene)) ?? viewer.camera.pickEllipsoid(pixel, globe.ellipsoid);
      if (!hit) {
        if (x === 0.5) return false;
        continue;
      }
      const site = Cesium.Cartographic.fromCartesian(hit, globe.ellipsoid);
      const height = mesh.getHeight(site, viewer.scene);
      if (height == null || !Number.isFinite(height)) return false;
      site.height = height;
      const surface = Cesium.Cartographic.toCartesian(site, globe.ellipsoid);
      const range = Cesium.Cartesian3.distance(viewer.camera.positionWC, surface);
      const error = Math.max(4, range / 80);
      let covered = false;
      for (const tile of loaded) {
        if (tile.geometricError > error || !tile.content?.trianglesLength) continue;
        if (Cesium.BoundingSphere.distanceSquaredTo(tile.boundingSphere, surface) <= error * error) {
          covered = true;
          break;
        }
      }
      if (!covered) return false;
    }
    return true;
  } catch { return false; }
}

/** Keep the working globe visible until Google's initial view has loaded. */
export function attachPhotorealisticTiles(
  viewer: Cesium.Viewer,
  tileset: Cesium.Cesium3DTileset,
  onUnavailable: (reason: string) => void,
  timeoutMs = 20_000,
  onReady?: () => void,
): () => void {
  const { scene, creditDisplay } = viewer;
  const brand = new Cesium.Credit('Google Maps', true);
  let active = true;
  let ready = false;
  const loaded = new Set<Cesium.Cesium3DTile>();
  const partialAfter = performance.now() + 1_500;
  let probeAfter = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Preload performs traversal and height picking without drawing a Google
  // parent over the raster map. There is no tileVisible event in this pass.
  tileset.show = false;
  tileset.preloadWhenHidden = true;
  const stopLoad = tileset.tileLoad.addEventListener((tile: Cesium.Cesium3DTile) => { loaded.add(tile); });
  const stopUnload = tileset.tileUnload.addEventListener((tile: Cesium.Cesium3DTile) => { loaded.delete(tile); });
  const stopFrame = scene.postRender.addEventListener(() => {
    if (!active || ready || viewer.isDestroyed() || scene.mode !== Cesium.SceneMode.SCENE3D || !loaded.size) return;
    const now = performance.now();
    if (now < probeAfter || (!tileset.tilesLoaded && now < partialAfter)) return;
    probeAfter = now + 500;
    if (!meshCoversView(viewer, tileset, loaded)) return;
    ready = true;
    clearTimeout(timer);
    stopLoad();
    stopUnload();
    loaded.clear();
    stopFrame();
    creditDisplay.addStaticCredit(brand);
    // Both writes happen between frames. Never composite the two maps.
    scene.globe.show = false;
    tileset.preloadWhenHidden = false;
    tileset.show = true;
    onReady?.();
    nudge(viewer);
  });
  // Cesium otherwise logs failed child URLs including the query key. A
  // missing detail tile is local. A provider denial affects the whole globe.
  const stopFailure = tileset.tileFailed.addEventListener(({ message }: { message?: string }) => {
    const status = /status code:\s*(401|403|429)\b/i.exec(message ?? '')?.[1];
    if (status) queueMicrotask(() => fail(buildingFailure(Number(status))));
  });
  const unregister = registerPhotorealisticSurface(viewer, tileset);
  const detach = () => {
    if (!active) return;
    active = false;
    clearTimeout(timer);
    stopLoad();
    stopUnload();
    loaded.clear();
    stopFrame();
    stopFailure();
    unregister();
    if (viewer.isDestroyed()) return;
    if (ready) creditDisplay.removeStaticCredit(brand);
    scene.primitives.remove(tileset);
    scene.globe.show = true;
    nudge(viewer);
  };
  const fail = (message: string) => {
    if (!active) return;
    detach();
    onUnavailable(message);
  };
  try {
    scene.primitives.add(tileset);
    nudge(viewer);
  } catch (e) {
    detach();
    throw e;
  }
  if (!ready) timer = setTimeout(() => fail('3D buildings timed out. The base map is still active.'), timeoutMs);
  return detach;
}

/**
 * The globe. CesiumJS via Resium, framed inside the redesign shell (not
 * fullscreen; the shell owns the chrome, so Cesium's own widgets are off). The
 * Story → CZML drives the Cesium `Clock` (the Time Machine reads/writes it).
 *
 * On top of the CZML we lay the interactive *memory layer*: a pin per memory
 * (id `mem:<memoryId>` so a click maps back to the AtlasMemory), a dashed
 * journey arc through the time-ordered memories, and a traveler that glides
 * along it on the clock. Imagery degrades from ion to the build's own satellite
 * map and keeps a bundled raster beneath either source. `baseLayer={false}`
 * means no ion request fires until we decide to below.
 *
 * A second, optional layer renders named CI-Server Places (`place:<placeId>`
 * ids) — the room-to-planet geographic entities memories happen *in*, distinct
 * from the memory pins above. It's off by default (pass `places={[]}`, the
 * default) so it never competes with the memory layer for attention.
 */
const EMPTY_IDS: readonly string[] = [];
const NOTHING: ReadonlySet<string> = new Set();
const NO_PLACES: readonly FilePlace[] = [];
const NO_VISITS: readonly TimelineVisit[] = [];

/** What a screen reader says about a picture it cannot describe. */
export function mapName(memories: number, mode: SceneModeName, places = 0): string {
  const map = mode === '3d' ? 'Globe' : 'Map';
  const holds = [
    memories && `${memories.toLocaleString('en-US')} ${memories === 1 ? 'memory' : 'memories'}`,
    places && `${places.toLocaleString('en-US')} ${places === 1 ? 'place' : 'places'}`,
  ].filter(Boolean).join(' and ');
  return holds ? `${map} with ${holds}. Open Memories for a list.` : `${map} with no memories yet`;
}

/** The three projections Cesium can draw, named for the app rather than for
 *  Cesium's enum — `SCENE2D` is not a phrase anyone says out loud. */
export type SceneModeName = '3d' | '2d' | 'columbus';
export type GlobeStatus = 'loading' | 'ready' | 'offline' | 'slow' | 'off';

/** Who draws the satellite map without ion. */
const OWN_SATELLITE = satelliteTiles().provider;

const SCENE_MORPH_SECONDS = 1.2;
const MAP_MIN_SPAN_METRES = 300;
const MOBILE_MAP_MAX_SPAN_METRES = 3_000_000;
const DESKTOP_MAP_MAX_SPAN_METRES = 6_000_000;

export type ProjectionView = { lat: number; lon: number; spanMetres: number };

/** Capture the area the reader was exploring before Cesium changes projection.
 * A whole-world camera is narrowed around the current place; close views keep
 * their centre and scale so a selected memory survives every projection. */
export function captureProjectionView(
  viewer: Cesium.Viewer,
  focus: Pick<AtlasMemory, 'lat' | 'lon'> | null,
  mobile: boolean,
): ProjectionView {
  const { camera, scene } = viewer;
  const maxSpan = mobile ? MOBILE_MAP_MAX_SPAN_METRES : DESKTOP_MAP_MAX_SPAN_METRES;
  const radius = scene.globe.ellipsoid.maximumRadius;
  const rectangle = scene.mode !== Cesium.SceneMode.MORPHING
    ? camera.computeViewRectangle(scene.globe.ellipsoid) : undefined;
  const rectangleSpan = rectangle ? (rectangle.north - rectangle.south) * radius : NaN;
  const height = camera.positionCartographic.height;
  const span = Number.isFinite(rectangleSpan) && rectangleSpan > 0
    ? rectangleSpan : Number.isFinite(height) ? Math.abs(height) * 1.3 : maxSpan;
  const focusValid = focus?.lat != null && focus.lon != null &&
    Number.isFinite(focus.lat) && Number.isFinite(focus.lon);
  const centre = rectangle ? Cesium.Rectangle.center(rectangle) : null;
  // In Columbus view the visible rectangle is asymmetric around the camera's
  // tilted target. Its midpoint can be hundreds of kilometres north of the
  // actual screen centre, so prefer the ground point under the reticle.
  const picked = scene.mode !== Cesium.SceneMode.MORPHING
    ? camera.pickEllipsoid(
      new Cesium.Cartesian2(scene.canvas.clientWidth / 2, scene.canvas.clientHeight / 2),
      scene.globe.ellipsoid,
    ) : undefined;
  const pickedCentre = picked ? Cesium.Cartographic.fromCartesian(picked) : null;
  const useFocus = focusValid && (span > maxSpan || (!pickedCentre && !centre));
  const lat = useFocus ? focus!.lat! : Cesium.Math.toDegrees((pickedCentre ?? centre)?.latitude ?? 0);
  const lon = useFocus ? focus!.lon! : Cesium.Math.toDegrees((pickedCentre ?? centre)?.longitude ?? 0);
  return {
    lat, lon,
    spanMetres: Cesium.Math.clamp(span, MAP_MIN_SPAN_METRES, maxSpan),
  };
}

export function frameProjection(viewer: Cesium.Viewer, mode: Cesium.SceneMode, view: ProjectionView): void {
  const { camera, scene } = viewer;
  if (mode === Cesium.SceneMode.SCENE2D) {
    const radius = scene.globe.ellipsoid.maximumRadius;
    const halfLat = view.spanMetres / (2 * radius);
    const halfLon = halfLat * scene.canvas.clientWidth / Math.max(1, scene.canvas.clientHeight);
    const latitude = Cesium.Math.clamp(
      Cesium.Math.toRadians(view.lat), -Math.PI / 2 + halfLat, Math.PI / 2 - halfLat,
    );
    const longitude = Cesium.Math.toRadians(view.lon);
    camera.setView({ destination: new Cesium.Rectangle(
      Cesium.Math.negativePiToPi(longitude - halfLon), latitude - halfLat,
      Cesium.Math.negativePiToPi(longitude + halfLon), latitude + halfLat,
    ) });
  } else if (mode === Cesium.SceneMode.COLUMBUS_VIEW) {
    // A rectangular setView positions the Columbus *camera* over the place,
    // then pitch rotates its centre of view far north of it. lookAt keeps the
    // selected ground point at screen centre while still showing terrain.
    camera.lookAt(
      Cesium.Cartesian3.fromDegrees(view.lon, view.lat),
      new Cesium.HeadingPitchRange(0, -Math.PI / 3, view.spanMetres * 1.05),
    );
    camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
  } else if (mode === Cesium.SceneMode.SCENE3D) {
    camera.setView({
      destination: Cesium.Cartesian3.fromDegrees(view.lon, view.lat, view.spanMetres * 0.9),
      orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
    });
  }
  scene.requestRender();
}

export function CesiumStoryViewer({
  story, memories, places = [], visits = NO_VISITS, focusedId, basemap = DEFAULT_BASEMAP, offlinePack = null, sunLighting = false,
  weather = null, weatherLocation = null, weatherEffects = true, atmosphere = true, onAtmosphere, mapFocus = null,
  buildings = false, overview = null, filePlaces = NO_PLACES, focusedPlaceId = null, leftOut = NOTHING,
  onViewer, onPick, onPickPlace, onHover, onInteract, onBuildingsUnavailable, onBuildingSource, onSatelliteSource,
  onGlobeStatus, onBasemapUnavailable, onFailedLayers,
  layers = [], claimedUrls, timeMs = null, lon, extraItemIds = EMPTY_IDS,
  sceneMode = '3d', reduceMotion = false, hideJourneyRoute = false, journeyLegs, showImages = false,
}: {
  story: Story;
  memories: AtlasMemory[];
  places?: Place[];
  /** Google Timeline visits, drawn under the memories. Empty unless the Timeline layer is on. */
  visits?: readonly TimelineVisit[];
  focusedId: string | null;
  /** Basemap id from BASEMAPS. */
  basemap?: string;
  offlinePack?: MapPack | null;
  /** Cast the real sun terminator across the globe. */
  sunLighting?: boolean;
  /** Historical conditions for the current place and timeline moment. */
  weather?: MemoryWeather | null;
  weatherEffects?: boolean;
  /** Draw the physical sky, clouds and night lights where the GPU can. */
  atmosphere?: boolean;
  /** Whether that sky is running, as opposed to Cesium's stock one. */
  onAtmosphere?: (running: boolean) => void;
  weatherLocation?: Pick<AtlasMemory, 'lat' | 'lon'> | null;
  /** The place to preserve when a phone switches between globe and map. */
  mapFocus?: Pick<AtlasMemory, 'lat' | 'lon'> | null;
  /** Google Photorealistic 3D Tiles — real buildings and terrain geometry. */
  buildings?: boolean;
  /** While the whole map is in view: what has to fit on the screen. Asked again when the screen changes
   *  its shape or the map its projection. Null leaves the camera where the reader put it. */
  overview?: (() => WholeMap) | null;
  /** What came from a file or a linked story and is no memory. Pins and notes are drawn from here; the
   *  lines, areas and tracks among them are in `story` and can be pressed as well. */
  filePlaces?: readonly FilePlace[];
  focusedPlaceId?: string | null;
  /** Ids of story items that are not to be drawn with the story: something else draws them, or they are
   *  switched off. Keep the same set while it holds the same ids, or the whole story is drawn again. */
  leftOut?: ReadonlySet<string>;
  onViewer?: (v: Cesium.Viewer | null) => void;
  /** Report which provider actually supplies the default Satellite basemap. */
  onSatelliteSource?: (source: SatelliteSource) => void;
  onGlobeStatus?: (status: GlobeStatus) => void;
  onBasemapUnavailable?: (reason: string) => void;
  /** The ids of the layers that have shown nothing because their source did not answer. */
  onFailedLayers?: (ids: ReadonlySet<string>) => void;
  onPick?: (m: AtlasMemory) => void;
  onPickPlace?: (p: Place) => void;
  onHover?: (id: string | null) => void;
  onInteract?: () => void;
  /** An optional alternate source must be named instead of looking like Google imagery. */
  onBuildingSource?: (label: string | null) => void;
  /** When no building service is available the globe remains usable. */
  onBuildingsUnavailable?: (reason: string) => void;
  /** User-added data sources (see src/layers/). Drawn above the basemap and
   *  below nothing — the story's own entities live in a CZML data source, which
   *  Cesium renders separately from the imagery stack. */
  layers?: readonly AtlasLayer[];
  /**
   * Source URLs the layer stack speaks for: the ones it is drawing, plus the
   * story-supplied ones the user removed.
   *
   * Deriving this from `layers` alone made removing a story's 3D tileset
   * impossible. The removal un-claimed the URL in the same commit that tore the
   * stack's own tileset down, so this path remounted it — a flicker, and then
   * the tileset was back on the globe with no panel row, no visibility toggle
   * and no opacity control. A removal has to claim the URL too.
   */
  claimedUrls?: ReadonlySet<string>;
  /** Clock position, so time-windowed layers hide themselves outside their
   *  availability and `{Time}`-dimensioned sources (GIBS) follow the scrub. */
  timeMs?: number | null;
  /** Where the story is at that time. A daily picture has the date of the place. */
  lon?: number;
  /**
   * Which projection the globe is drawn in. Google Earth offers 2D and 3D of
   * the same project and Atlas offered only 3D — `sceneModePicker` was disabled
   * and there was no other route, so a story that is really a map (a route, a
   * boundary, a set of places) could only ever be read at an angle.
   *
   * Columbus view is offered too because it is the honest middle: a flat map
   * that still has height, which is where a 3D tileset or a raised track still
   * reads correctly and a plain 2D projection flattens it away.
   */
  sceneMode?: SceneModeName;
  /** Morphs become cuts. A projection change is a large, whole-screen motion —
   *  exactly what someone who asked for less of it meant. */
  reduceMotion?: boolean;
  /** Ids of story items that have no scene, and therefore no memory pin
   *  standing in for them — imported KML/GeoJSON features, and anything drawn
   *  by hand. Their CZML packets are rendered rather than filtered away. */
  extraItemIds?: readonly string[];
  /** Hide the "journey (time-ordered)" route arc and its traveler dot — the
   *  glowing line `buildMemoryLayer` always draws between located memories.
   *  Meant for the moment a note is being placed: the route line often runs
   *  straight through wherever the next memory-worthy spot is, and unbroken it
   *  reads as something the note tool just drew rather than a pre-existing
   *  feature of the globe. */
  hideJourneyRoute?: boolean;
  journeyLegs?: TravelLeg[];
  /** A photo or video with no owning scene reaches the globe as a real image
   *  billboard (see `globeCzml.ts`) rather than the plain point every other
   *  sceneless passthrough gets. Off by default — an upload used to appear on
   *  the globe the instant it landed, with no way to turn it back off. */
  showImages?: boolean;
}) {
  // Read inside the mount effect without making it a dependency (remounting
  // the viewer to change basemap would tear down the whole scene).
  const basemapRef = useRef(basemap);
  basemapRef.current = basemap;

  const { czml, tilesets } = useMemo(() => storyToCzml(story), [story]);
  const gibsTimes = useMemo(() => {
    const window = timelineBounds(story);
    return gibsTimesForWindow(new Date(window.start), new Date(window.stop), undefined, memories.filter((m) => !m.undated));
  }, [story, memories]);
  // `storyToCzml` turns a story's 3d-tiles and gaussian-splat layers into
  // tilesets, and the layer stack now also adopts those same layers (AtlasApp
  // merges `story.layers` into it, so they are toggleable and get an opacity
  // control). Rendering both mounts every such tileset twice — two coincident
  // surfaces that z-fight, two sets of tile requests, two copies in memory.
  // The stack wins, because it is the one the user can operate; matching on URL
  // rather than id, since the layer model regenerates ids on the way in.
  const ownTilesets = useMemo(() => {
    // `claimedUrls` also holds the URLs of story layers the user removed, so a
    // removal keeps this path stood down instead of un-claiming the tileset and
    // letting it reappear uncontrollably. The fallback keeps this component
    // usable without a layer stack at all.
    const claimed = claimedUrls ?? new Set(layers.map((l) => l.url));
    if (!claimed.size) return tilesets;
    return tilesets.filter((t) => !claimed.has(t.url));
  }, [tilesets, layers, claimedUrls]);

  // See globeCzml.ts for why this filter is narrower than it looks.
  const passthroughIds = useMemo(() => new Set(extraItemIds), [extraItemIds]);
  const globeCzml = useMemo(
    () => czml.filter((p) => keepForGlobe(p as CzmlLike, passthroughIds, { showImages, leftOut })),
    [czml, passthroughIds, showImages, leftOut],
  );
  const drawnRef = useRef(globeCzml);

  const ref = useRef<CesiumComponentRef<Cesium.Viewer>>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const overviewRef = useRef(overview); overviewRef.current = overview;
  const [viewer, setViewerReady] = useState<Cesium.Viewer | null>(null);
  const [ionFailed, setIonFailed] = useState(false);
  const [floor, setFloor] = useState<Floor>('waiting');
  const [ionReady, setIonReady] = useState(false);
  /** Why there is no map. `off` once somebody carries on without it. */
  const [stopped, setStopped] = useState<'stopped' | 'no-graphics' | 'off' | null>(null);
  const mountedImageryRef = useRef<MountedBasemapLayers>({ offline: null, ion: null, ionExpected: false });

  // Latest callbacks / focus without re-running the mount + picking effect.
  const onViewerRef = useRef(onViewer); onViewerRef.current = onViewer;
  const onGlobeStatusRef = useRef(onGlobeStatus); onGlobeStatusRef.current = onGlobeStatus;
  const onBasemapUnavailableRef = useRef(onBasemapUnavailable); onBasemapUnavailableRef.current = onBasemapUnavailable;
  const onFailedLayersRef = useRef(onFailedLayers); onFailedLayersRef.current = onFailedLayers;
  const onSatelliteSourceRef = useRef(onSatelliteSource); onSatelliteSourceRef.current = onSatelliteSource;
  const onPickRef = useRef(onPick); onPickRef.current = onPick;
  const onPickPlaceRef = useRef(onPickPlace); onPickPlaceRef.current = onPickPlace;
  const onHoverRef = useRef(onHover); onHoverRef.current = onHover;
  const onInteractRef = useRef(onInteract); onInteractRef.current = onInteract;
  const onAtmosphereRef = useRef(onAtmosphere); onAtmosphereRef.current = onAtmosphere;
  const buildingSourceRef = useRef(onBuildingSource);
  buildingSourceRef.current = onBuildingSource;
  const onBuildingsUnavailableRef = useRef(onBuildingsUnavailable);
  onBuildingsUnavailableRef.current = onBuildingsUnavailable;
  const focusedIdRef = useRef(focusedId); focusedIdRef.current = focusedId;
  const sunLightingRef = useRef(sunLighting); sunLightingRef.current = sunLighting;
  // Cesium's own fade band, read off the globe before we ever narrow it, so
  // turning the sun back off restores exactly what it shipped with.
  const stockFadeRef = useRef<{ out: number; in: number } | null>(null);
  const memMapRef = useRef(new Map<string, AtlasMemory>());
  memMapRef.current = useMemo(() => new Map(memories.map((m) => [m.id, m])), [memories]);
  // The live memory layer, so a focus change can repaint its two affected
  // pins instead of every pin re-evaluating a closure every frame.
  const memLayerRef = useRef<Cesium.CustomDataSource | null>(null);
  const highlightedRef = useRef<string | null>(focusedId);
  /** By the ids that they have on the globe. */
  const placeMapRef = useRef(new Map<string, Place>());
  placeMapRef.current = useMemo(() => new Map<string, Place>([
    ...places.map((p) => [`${PLACE_PREFIX}${p.id}`, p] as const),
    ...filePlaces.map((p) => [`${PIN_PREFIX}${p.id}`, p] as const),
  ]), [places, filePlaces]);
  const pinLayerRef = useRef<Cesium.CustomDataSource | null>(null);
  const chosenPinRef = useRef(focusedPlaceId);

  // ---- mount: acquire the viewer, configure imagery, install picking ----
  useEffect(() => {
    let disposed = false;
    let raf = 0;
    let handler: Cesium.ScreenSpaceEventHandler | undefined;
    let cleanupInteract: (() => void) | undefined;

    const configure = (v: Cesium.Viewer) => {
      onGlobeStatusRef.current?.('loading');
      onViewerRef.current?.(v);
      if ((import.meta as unknown as { env: { DEV?: boolean } }).env.DEV) {
        (window as unknown as { __atlasViewer?: Cesium.Viewer }).__atlasViewer = v;
      }
      const alive = () => !disposed && !v.isDestroyed();
      // Cesium reports every drawing error here, in words for developers.
      v.cesiumWidget.showErrorPanel = (title, _message, error) => {
        console.error('[cesium]', title, error);
        if (alive()) setStopped((was) => was ?? 'stopped');
      };
      const token = Cesium.Ion.defaultAccessToken;
      const hasIon = basemapRef.current !== 'saved' && Boolean(token) && token !== PLACEHOLDER_TOKEN;
      setIonFailed(false);
      setFloor('waiting');
      setIonReady(false);
      mountedImageryRef.current = { offline: null, ion: null, ionExpected: hasIon };
      if (!hasIon) onSatelliteSourceRef.current?.(OWN_SATELLITE);
      const withTimeout = <T,>(p: Promise<T>, ms: number, label: string): Promise<T> =>
        Promise.race([p, new Promise<T>((_, r) => setTimeout(() => r(new Error(`${label} timed out`)), ms))]);

      // The bundled Earth raster stays underneath even when ion is configured.
      // Ion sits above it only for the satellite choice; the picker can then
      // hide ion for an offline selection without remounting or losing layers.
      // Insert the floor at index 0 even if ion resolves first.
      void layFloor(v, alive, (state, layer) => {
        if (layer) mountedImageryRef.current.offline = layer;
        setFloor(state);
        nudge(v);
      });

      void (async () => {
        if (hasIon) {
          try {
            const world = await withTimeout(Cesium.createWorldImageryAsync(), 8000, 'ion imagery');
            if (!alive()) return;
            const ionLayer = new Cesium.ImageryLayer(world);
            ionLayer.show = basemapRef.current === DEFAULT_BASEMAP;
            mountedImageryRef.current.ion = ionLayer;
            v.imageryLayers.add(ionLayer, mountedImageryRef.current.offline ? 1 : 0);
            onSatelliteSourceRef.current?.('ion');
            setIonReady(true);
          } catch {
            if (alive()) {
              mountedImageryRef.current.ionExpected = false;
              onSatelliteSourceRef.current?.(OWN_SATELLITE);
              setIonFailed(true);
            }
          }
        }
      })();

      // Apply the *current* lighting choice rather than a hard-coded `false`.
      // This runs a frame or more after mount (Resium hands the viewer over on a
      // later tick), so whether it lands before or after the sunLighting effect
      // below is a race — and hard-coding either answer here means one of the two
      // orders silently wins. Reading the prop makes both orders agree.
      stockFadeRef.current ??= {
        out: v.scene.globe.lightingFadeOutDistance,
        in: v.scene.globe.lightingFadeInDistance,
      };
      applySunLighting(v.scene.globe, sunLightingRef.current, stockFadeRef.current);
      const globe = v.scene.globe;
      // The default ground atmosphere multiplies the already shaded night
      // terrain by a second darkness term in orbit. Keep the first terminator
      // but preserve coastlines and texture on the unlit hemisphere.
      globe.nightFadeOutDistance = 6 * globe.ellipsoid.maximumRadius;
      globe.nightFadeInDistance = 9 * globe.ellipsoid.maximumRadius;
      globe.vertexShadowDarkness = 0.50;
      globe.baseColor = Cesium.Color.fromCssColorString(OPEN_SEA);
      globe.atmosphereLightIntensity = 8;
      globe.loadingDescendantLimit = 8;
      // Skip the default sky at Viewer construction so the same six images
      // are never downloaded twice. Celestial bodies still use viewer.clock.
      v.scene.backgroundColor = Cesium.Color.fromCssColorString('#040810');
      v.scene.sun = new Cesium.Sun();
      v.scene.sun.show = sunLightingRef.current;
      v.scene.moon = new Cesium.Moon();
      v.scene.moon.show = sunLightingRef.current;
      void createStorySky().then((sky) => {
        if (!alive()) { sky.destroy(); return; }
        v.scene.skyBox = sky;
        nudge(v);
      }).catch(() => { /* Retain deep space if the bundled stars are unavailable. */ });
      if (v.scene.skyAtmosphere) {
        v.scene.skyAtmosphere.atmosphereLightIntensity = 64;
        v.scene.skyAtmosphere.saturationShift = 0.08;
      }
      // Cesium draws either its fog or the haze of the air on a square of the map, and chooses
      // for each one: at a slant the land fell into darker and lighter squares. The haze is there
      // from orbit to the ground. Unseen, fog still saves downloads toward the horizon.
      v.scene.fog.enabled = true;
      v.scene.fog.renderable = false;
      if (v.scene.skyAtmosphere) v.scene.skyAtmosphere.show = true;
      nudge(v);
      // Render the globe at device resolution (crisp on HiDPI), capped for perf.
      //
      // `resolutionScale` is a MULTIPLIER on the device pixel ratio, not a
      // replacement for it: with `useBrowserRecommendedResolution` false Cesium
      // already renders at `devicePixelRatio`, and then multiplies by this. So
      // assigning `min(2, dpr)` asked for dpr * min(2, dpr) — on an ordinary 2x
      // display that is a pixel ratio of 4, i.e. sixteen times the CSS pixel
      // count. Measured on this machine: a 1380x846 canvas backed by a
      // 5520x3384 buffer, 18.7 megapixels, and with 4x MSAA on top of it about
      // 75 megapixels of samples every frame. The globe ran at 1.6 fps with the
      // camera sitting still.
      //
      // Dividing by the ratio Cesium is already applying leaves exactly the
      // cap the comment always claimed: pixelRatio = min(2, dpr).
      const dpr = window.devicePixelRatio || 1;
      v.useBrowserRecommendedResolution = false;
      v.resolutionScale = Math.min(2, dpr) / dpr;
      v.scene.msaaSamples = 2;

      // `requestRenderMode` stays off. Its failure mode is a mutation that
      // nobody followed with a `requestRender` never appearing, which reads as
      // a frozen app. `governFrames` below slows an idle globe down instead,
      // so a missed nudge costs an eighth of a second at worst.

      // Picking: click/hover a pin → map its id back to the AtlasMemory or Place
      // it came from, by the `mem:`/`place:` prefix each layer's entities carry.
      handler = new Cesium.ScreenSpaceEventHandler(v.scene.canvas);
      const targetOf = (pin: Cesium.Entity | null | undefined): { kind: 'mem' | 'place'; id: string } | null => {
        const id = pin?.id;
        if (typeof id !== 'string' || !pin?.isShowing) return null;
        // An input event can arrive between a camera move and the next tick. Lines and areas have no one position.
        const position = pinPosition(pin, v.scene, v.clock.currentTime, new Cesium.Cartesian3());
        if (position ? !pinVisible(v.scene, position) : !pin.polyline && !pin.polygon) return null;
        if (id.startsWith(MEMORY_PREFIX)) return { kind: 'mem', id: id.slice(MEMORY_PREFIX.length) };
        if (placeMapRef.current.has(id)) return { kind: 'place', id };
        const shape = `${PIN_PREFIX}${itemOfPacket(id)}`;
        return placeMapRef.current.has(shape) ? { kind: 'place', id: shape } : null;
      };
      handler.setInputAction((e: { position: Cesium.Cartesian2 }) => {
        const hit = targetOf(pressedEntity(v, e.position));
        if (hit?.kind === 'mem') {
          const m = memMapRef.current.get(hit.id);
          if (m) onPickRef.current?.(m);
        } else if (hit?.kind === 'place') {
          const p = placeMapRef.current.get(hit.id);
          if (p) onPickPlaceRef.current?.(p);
        }
      }, Cesium.ScreenSpaceEventType.LEFT_CLICK);
      handler.setInputAction((e: { endPosition: Cesium.Cartesian2 }) => {
        const hit = targetOf((v.scene.pick(e.endPosition) as { id?: Cesium.Entity } | undefined)?.id);
        // hoveredId only ever means a *memory* hover (it drives ScrapbookFrames'
        // highlight) — a hovered place still shows the pointer cursor, but
        // doesn't touch that memory-specific state.
        onHoverRef.current?.(hit?.kind === 'mem' ? hit.id : null);
        v.scene.canvas.style.cursor = hit ? 'pointer' : '';
      }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);

      // Manual globe interaction (drag/zoom) pauses the auto-tour, so a
      // clock-driven camera flight never fights the user.
      const canvas = v.scene.canvas;
      const interact = () => onInteractRef.current?.();
      const press = (event: PointerEvent) => { notePointer(canvas, event); interact(); };
      // Cesium only reports MOUSE_MOVE over the canvas, so leaving it would strand
      // the hover highlight (and a 'pointer' cursor) on forever.
      const leave = () => { onHoverRef.current?.(null); canvas.style.cursor = ''; };
      // Cesium cannot rebuild a lost graphics context. It also gives its own up when a viewer closes.
      const lost = () => {
        if (!alive()) return;
        v.useDefaultRenderLoop = false;
        setStopped((was) => was ?? 'stopped');
      };
      canvas.addEventListener('webglcontextlost', lost);
      canvas.addEventListener('pointerdown', press);
      canvas.addEventListener('wheel', interact, { passive: true });
      canvas.addEventListener('pointerleave', leave);

      // Cesium only re-sizes its drawing buffer on *window* resize. The stage can
      // change size on its own (chrome/drawers, a resized preview pane, an XR
      // handoff), which would leave a stale, letterboxed canvas — so watch the
      // container directly.
      const host = hostRef.current;
      let aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
      const ro = host ? new ResizeObserver(() => {
        if (!alive() || !canvas.clientWidth || !canvas.clientHeight) return;
        v.resize();
        const nextAspect = canvas.clientWidth / canvas.clientHeight;
        const changed = Math.abs(aspect - nextAspect) > 0.0001;
        aspect = nextAspect;
        const whole = overviewRef.current;
        if (!changed || !whole || v.scene.mode === Cesium.SceneMode.MORPHING) return;
        fitAllCamera(v, whole(), true);
      }) : null;
      if (host && ro) ro.observe(host);

      cleanupInteract = () => {
        canvas.removeEventListener('webglcontextlost', lost);
        canvas.removeEventListener('pointerdown', press);
        canvas.removeEventListener('wheel', interact);
        canvas.removeEventListener('pointerleave', leave);
        ro?.disconnect();
      };

      setViewerReady(v);
    };

    // Resium assigns cesiumElement a frame after this effect first runs — poll.
    const wait = () => {
      if (disposed) return;
      const v = ref.current?.cesiumElement;
      if (v && !v.isDestroyed()) { configure(v); return; }
      // Without WebGL there will never be a viewer, only Cesium's error panel.
      if (hostRef.current?.querySelector('.cesium-widget-errorPanel')) { setStopped('no-graphics'); return; }
      raf = requestAnimationFrame(wait);
    };
    wait();

    return () => {
      disposed = true;
      if (raf) cancelAnimationFrame(raf);
      cleanupInteract?.();
      handler?.destroy();
      mountedImageryRef.current = { offline: null, ion: null, ionExpected: false };
      setViewerReady(null);
      onViewerRef.current?.(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- memory layer: pins + journey arc + traveler (rebuilt on memory change) ----
  const scrapbook = isScrapbook(story);
  const recorded = useMemo(() => recordedWays(story), [story]);
  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return;
    const ds = buildMemoryLayer(memories, focusedIdRef.current, !hideJourneyRoute, journeyLegs, scrapbook, recorded);
    bindPinVisibility(ds, viewer.scene, true, memoryLabelLayout(ds, viewer.scene, () => focusedIdRef.current),
      pinRoom(viewer.scene, () => focusedIdRef.current && `mem:${focusedIdRef.current}`));
    memLayerRef.current = ds;
    // The layer is rebuilt from scratch, so the pin the highlight was last
    // applied to no longer exists. Forget it, or the next focus change would
    // try to un-highlight an entity from the previous layer.
    highlightedRef.current = focusedIdRef.current;
    // dataSources.add resolves on a microtask; remove() is synchronous. Remove
    // in the add promise's resolution so a fast rebuild/unmount can't leave an
    // orphaned layer that was pushed after cleanup ran.
    const added = viewer.dataSources.add(ds);
    return () => {
      if (memLayerRef.current === ds) memLayerRef.current = null;
      void added.then((d) => { if (!viewer.isDestroyed()) viewer.dataSources.remove(d ?? ds, true); });
    };
  }, [viewer, memories, hideJourneyRoute, journeyLegs, scrapbook, recorded]);

  // ---- focus highlight: repaint two pins, rather than all of them every frame ----
  useEffect(() => {
    applyFocusHighlight(memLayerRef.current, highlightedRef.current, focusedId);
    highlightedRef.current = focusedId;
    // A constant property does not mark the scene dirty by itself, so ask for
    // the one frame that shows the change. Harmless while requestRenderMode is
    // off, and required the moment it is turned on.
    if (viewer && !viewer.isDestroyed()) viewer.scene.requestRender();
  }, [viewer, focusedId, memories]);

  // ---- places layer: named CI-Server Places (opt-in, empty by default) ----
  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return;
    const ds = buildPlacesLayer(places);
    bindPinVisibility(ds, viewer.scene, true, undefined, pinRoom(viewer.scene));
    const added = viewer.dataSources.add(ds);
    return () => {
      void added.then((d) => { if (!viewer.isDestroyed()) viewer.dataSources.remove(d ?? ds, true); });
    };
  }, [viewer, places]);

  // ---- Google Timeline visits (opt-in, empty by default), under everything else ----
  useEffect(() => {
    if (!viewer || viewer.isDestroyed() || !visits.length) return;
    const ds = buildVisitsLayer(visits);
    bindPinVisibility(ds, viewer.scene, true, undefined, pinRoom(viewer.scene));
    const added = viewer.dataSources.add(ds);
    // A photo on the spot of a visit stays on top of it.
    void added.then((d) => { if (!viewer.isDestroyed() && viewer.dataSources.contains(d)) viewer.dataSources.lowerToBottom(d); });
    return () => {
      void added.then((d) => { if (!viewer.isDestroyed()) viewer.dataSources.remove(d ?? ds, true); });
    };
  }, [viewer, visits]);

  // ---- pins and notes of opened files ----
  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return;
    const ds = buildPinLayer(filePlaces, chosenPinRef.current);
    if (!ds.entities.values.length) return;
    bindPinVisibility(ds, viewer.scene, true, pinNames(ds, viewer.scene, () => chosenPinRef.current),
      pinRoom(viewer.scene, () => chosenPinRef.current && `${PIN_PREFIX}${chosenPinRef.current}`));
    pinLayerRef.current = ds;
    const added = viewer.dataSources.add(ds);
    return () => {
      if (pinLayerRef.current === ds) pinLayerRef.current = null;
      void added.then((d) => { if (!viewer.isDestroyed()) viewer.dataSources.remove(d ?? ds, true); });
    };
  }, [viewer, filePlaces]);

  useEffect(() => {
    const before = chosenPinRef.current;
    chosenPinRef.current = focusedPlaceId;
    if (pinLayerRef.current) choosePin(pinLayerRef.current, filePlaces, before, focusedPlaceId);
    nudge(viewer);
  }, [viewer, focusedPlaceId, filePlaces]);

  const localMap = basemap === 'saved';
  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return;
    let active = true;
    let stopWatching: (() => void) | undefined;
    const apply = (provider: Cesium.TerrainProvider) => {
      const scene = layerSceneRef.current;
      if (scene) scene.setBaseTerrain(provider);
      else viewer.terrainProvider = provider;
      nudge(viewer);
    };
    if (localMap) {
      if (!(viewer.terrainProvider instanceof Cesium.EllipsoidTerrainProvider)) {
        apply(new Cesium.EllipsoidTerrainProvider());
      }
    } else {
      void createTerrain().then(choice => {
        if (!active || viewer.isDestroyed() || choice.source === 'ellipsoid') return;
        apply(choice.provider);
        stopWatching = watchTerrainFailure(viewer, choice.provider);
      }).catch(e => console.warn('[cesium] terrain selection failed', e));
    }
    return () => { active = false; stopWatching?.(); };
  }, [viewer, localMap]);

  // ---- user layers ----
  // `createLayerScene` owns everything it adds and diffs on a
  // source fingerprint, so this effect can run on every clock tick without
  // rebuilding providers.
  const layerSceneRef = useRef<LayerScene | null>(null);
  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return;
    const scene = createLayerScene(viewer, (ids) => onFailedLayersRef.current?.(ids));
    layerSceneRef.current = scene;
    return () => {
      scene.destroy();
      layerSceneRef.current = null;
    };
  }, [viewer]);

  useEffect(() => {
    layerSceneRef.current?.sync(layers, timeMs, lon);
  }, [viewer, layers, timeMs, lon, basemap]);

  useEffect(() => {
    if (viewer && !viewer.isDestroyed()) return mountAltitudeDetail(viewer);
  }, [viewer]);

  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return;
    const { canvas } = viewer.scene;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', mapName(memories.length, sceneMode, filePlaces.length));
  }, [viewer, memories.length, filePlaces.length, sceneMode]);

  // Projection. Cesium morphs between the three rather than rebuilding, so the
  // camera, every data source and the clock survive the change — which is why
  // this is a scene call and not a remount.
  //
  // Guarded on the *current* mode: `morphTo*` restarts the animation even when
  // the scene is already there, and this effect re-runs for reasons that have
  // nothing to do with the projection.
  const requestedModeRef = useRef<{ viewer: Cesium.Viewer; mode: Cesium.SceneMode } | null>(null);
  const reduceMotionRef = useRef(reduceMotion);
  reduceMotionRef.current = reduceMotion;
  const mapFocusRef = useRef(mapFocus);
  mapFocusRef.current = mapFocus;
  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return;
    const scene = viewer.scene;
    const want =
      sceneMode === '2d' ? Cesium.SceneMode.SCENE2D
      : sceneMode === 'columbus' ? Cesium.SceneMode.COLUMBUS_VIEW
      : Cesium.SceneMode.SCENE3D;
    // Guard on the last mode we ASKED for, not on the scene's current mode.
    //
    // Those come apart, and when they do, guarding on `scene.mode` wedges the
    // control: a morph that is interrupted, or that Cesium does not finish,
    // leaves the scene in one projection while React holds another, and the
    // next press computes the mode the scene is *already* in — so the guard
    // returns and the button appears dead. Observed exactly that: the scene sat
    // in 2D while the control read "3D", and no number of presses moved it.
    //
    // Re-issuing a morph the scene is already in is harmless; failing to issue
    // one is not.
    // A replaced Viewer starts in 3D even if React still holds 2D/Columbus.
    if (requestedModeRef.current?.viewer === viewer && requestedModeRef.current.mode === want) return;
    requestedModeRef.current = { viewer, mode: want };
    if (scene.mode === want && want === Cesium.SceneMode.SCENE3D) return;
    const mobile = typeof window !== 'undefined' && window.matchMedia('(max-width: 760px)').matches;
    if (scene.mode === Cesium.SceneMode.MORPHING) scene.completeMorph();
    viewer.camera.cancelFlight();
    const view = captureProjectionView(viewer, mapFocusRef.current, mobile);
    let removeMorphListener: (() => void) | undefined;
    removeMorphListener = scene.morphComplete.addEventListener((_transitioner, _previous, next: Cesium.SceneMode) => {
      if (next !== want) return;
      removeMorphListener?.();
      if (viewer.isDestroyed()) return;
      if (overviewRef.current) fitAllCamera(viewer, overviewRef.current(), true);
      else frameProjection(viewer, next, view);
    });
    const seconds = reduceMotionRef.current ? 0 : SCENE_MORPH_SECONDS;
    if (want === Cesium.SceneMode.SCENE2D) scene.morphTo2D(seconds);
    else if (want === Cesium.SceneMode.COLUMBUS_VIEW) scene.morphToColumbusView(seconds);
    else scene.morphTo3D(seconds);
    return () => removeMorphListener?.();
  }, [viewer, sceneMode]);

  useEffect(() => viewer ? watchBars(viewer, () => {
    if (overviewRef.current) fitAllCamera(viewer, overviewRef.current(), reduceMotionRef.current);
  }) : undefined, [viewer]);

  // Camera, clock and user layers survive a basemap change. A local raster is
  // the mounted offline floor; ion is visible only for the satellite choice.
  useEffect(() => {
    if (!viewer || viewer.isDestroyed() || floor === 'waiting') return;
    const mounted = mountedImageryRef.current;
    const entry = offlinePack && basemap === 'saved' ? packImagery(offlinePack) : resolveBasemap(basemap);
    if (entry.id === DEFAULT_BASEMAP && mounted.ionExpected && !ionReady && !ionFailed) return;
    let active = true;
    let stopHealth: (() => void) | undefined;
    let stopCut: (() => void) | undefined;
    const unavailable = () => {
      if (!active || viewer.isDestroyed()) return;
      stopCut?.();
      if (entry.id === DEFAULT_BASEMAP && mounted.ion) {
        viewer.imageryLayers.remove(mounted.ion, true);
        mounted.ion = null;
        mounted.ionExpected = false;
        onSatelliteSourceRef.current?.(OWN_SATELLITE);
        setIonFailed(true);
        return;
      }
      selectBasemapLayers(viewer.imageryLayers, resolveBasemap('natural'), mounted);
      onBasemapUnavailableRef.current?.(mounted.offline
        ? `${entry.label} is unavailable. Showing the offline globe.`
        : 'The map imagery could not load. Check your connection.');
      onGlobeStatusRef.current?.('offline');
      nudge(viewer);
    };
    try {
      const layer = selectBasemapLayers(viewer.imageryLayers, entry, mounted, viewer.clock, gibsTimes);
      viewer.scene.globe.baseColor = Cesium.Color.fromCssColorString(entry.polarSea ?? OPEN_SEA);
      if (!layer && !entry.create) {
        unavailable();
        return;
      }
      if (layer && entry.create) {
        stopHealth = watchImageryHealth(layer.imageryProvider, unavailable);
        Object.assign(layer, layer === mounted.ion ? AERIAL_TONE : entry.tone);
        if (entry.polarSea && layer !== mounted.ion) stopCut = cutFloorWhenDrawn(viewer.scene, mounted);
      }
      nudge(viewer);
    } catch {
      unavailable();
    }
    return () => { active = false; stopHealth?.(); stopCut?.(); };
  }, [viewer, basemap, offlinePack, gibsTimes, ionFailed, ionReady, floor]);

  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return;
    const { scene } = viewer;
    const slow = setTimeout(() => onGlobeStatusRef.current?.('slow'), 4_000);
    const stop = scene.postRender.addEventListener(() => {
      if (scene.mode === Cesium.SceneMode.MORPHING) return;
      // Hidden imagery stops refining when the Google surface takes over.
      // Its pending requests must not leave "Still loading imagery" on top
      // of the working 3D view.
      if (scene.globe.show && (floor === 'waiting' || !scene.globe.tilesLoaded)) return;
      const m = mountedImageryRef.current;
      if (scene.globe.show) {
        if (basemap === DEFAULT_BASEMAP && m.ionExpected && !m.ion) return;
        const center = new Cesium.Cartesian2(scene.canvas.clientWidth / 2, scene.canvas.clientHeight / 2);
        const ray = viewer.camera.getPickRay(center);
        if (!ray || !scene.globe.pick(ray, scene)) return;
      }
      clearTimeout(slow);
      stop();
      const floorOnly = scene.globe.show && viewer.imageryLayers.length === 1 && m.offline;
      onGlobeStatusRef.current?.(floorOnly && basemap !== 'natural' ? 'offline' : 'ready');
    });
    return () => { clearTimeout(slow); stop(); };
  }, [viewer, basemap, floor, ionReady, ionFailed, buildings, sceneMode]);

  // ---- sun / day-night terminator ----
  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return;
    stockFadeRef.current ??= {
      out: viewer.scene.globe.lightingFadeOutDistance,
      in: viewer.scene.globe.lightingFadeInDistance,
    };
    applySunLighting(viewer.scene.globe, sunLighting, stockFadeRef.current);
    if (viewer.scene.sun) viewer.scene.sun.show = sunLighting;
    if (viewer.scene.moon) viewer.scene.moon.show = sunLighting;
    nudge(viewer); // plain property sets on `globe`; Cesium cannot see them
  }, [viewer, sunLighting]);

  // ---- physical sky ----
  // Mounted after the viewer and allowed to fail: until it resolves, and
  // wherever it cannot run, Cesium's own atmosphere stays on.
  const [sky, setSky] = useState<SkyStage | null>(null);
  useEffect(() => {
    if (!viewer || viewer.isDestroyed() || !atmosphere) return;
    const controller = new AbortController();
    let stage: SkyStage | null = null;
    void mountSkyStage(viewer, controller.signal).then((next) => {
      if (controller.signal.aborted) { next?.destroy(); return; }
      stage = next;
      setSky(next);
      if ((import.meta as unknown as { env: { DEV?: boolean } }).env.DEV) {
        (window as unknown as { __atlasSky?: SkyStage | null }).__atlasSky = next;
      }
      onAtmosphereRef.current?.(Boolean(next));
    }).catch(() => { /* The stock atmosphere is still in place. */ });
    return () => {
      controller.abort();
      stage?.destroy();
      setSky(null);
      onAtmosphereRef.current?.(false);
    };
  }, [viewer, atmosphere]);

  useEffect(() => { sky?.setSunLit(sunLighting); }, [sky, sunLighting]);

  const drifting = useRef(false);
  drifting.current = Boolean(sky && weather && weatherEffects && !reduceMotion && sceneMode === '3d');
  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return;
    return governFrames(viewer, {
      start: skyQuality(navigator),
      ambient: () => drifting.current,
      onQuality: quality => sky?.setQuality(quality),
    });
  }, [viewer, sky]);

  // ---- a memory's estimated historical atmosphere ----
  // The sun's astronomical direction is still owned by viewer.clock. Archive
  // weather only adjusts its strength and places a few translucent local clouds
  // near the current memory; it does not paint the entire planet with one
  // location's modeled weather. Every scene value is restored on change.
  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return;
    const lat = weatherLocation?.lat;
    const lon = weatherLocation?.lon;
    const preset = weatherScenePreset(weather);
    if (!weatherEffects || !preset || sceneMode !== '3d' ||
        lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)) return;
    return mountLocalWeather(viewer, preset, lat, lon, reduceMotion, sunLighting, sky);
  }, [viewer, weather, weatherLocation?.lat, weatherLocation?.lon, sceneMode, weatherEffects, reduceMotion, sunLighting, sky]);

  // ---- Google Photorealistic 3D Tiles (buildings) ----
  // Loaded on demand, not at mount: it is a metered Google service and a heavy
  // stream, so it should only bill and download when the user asks for it.
  useEffect(() => {
    if (!viewer || viewer.isDestroyed() || !buildings || sceneMode !== '3d') return;
    const ion = Boolean(Cesium.Ion.defaultAccessToken && Cesium.Ion.defaultAccessToken !== PLACEHOLDER_TOKEN);
    const unavailableBuildings = (reason: string) => {
      markBuildingFailure(viewer);
      onBuildingsUnavailableRef.current?.(reason);
    };
    if (!Cesium.GoogleMaps.defaultApiKey && !ion) {
      unavailableBuildings('3D buildings need Google Maps or Cesium ion access.');
      return;
    }
    let cancelled = false;
    let detach: (() => void) | undefined;
    const compact = viewer.scene.canvas.clientWidth < 720;
    buildingSourceRef.current?.('Loading 3D imagery…');
    let switched = false;
    let handshake: ReturnType<typeof setTimeout>;
    const fallback = async (reason: string) => {
      if (switched || cancelled || viewer.isDestroyed()) return;
      switched = true;
      clearTimeout(handshake);
      if (!ion) {
        unavailableBuildings(reason);
        return;
      }
      buildingSourceRef.current?.('Google unavailable · Loading OpenStreetMap…');
      const unavailable = () => {
        clearTimeout(handshake);
        if (!cancelled && !viewer.isDestroyed()) unavailableBuildings(reason);
        cancelled = true;
      };
      handshake = setTimeout(unavailable, 12_000);
      try {
        const ts = await Cesium.createOsmBuildingsAsync({
          defaultColor: Cesium.Color.fromCssColorString('#efebe4'),
          enableShowOutline: !compact, showOutline: !compact,
          ...buildingOptions,
        });
        clearTimeout(handshake);
        if (cancelled || viewer.isDestroyed()) { ts.destroy(); return; }
        detach = attachOsmBuildings(viewer, ts, unavailable);
        buildingSourceRef.current?.('OpenStreetMap · Google 3D unavailable');
      } catch { unavailable(); }
    };
    handshake = setTimeout(() => void fallback('3D buildings took too long to connect.'), 12_000);
    const buildingOptions = {
      enableCollision: true,
      enablePick: true,
      // Cesium updates the list of providers from the visible glTF assets.
      showCreditsOnScreen: true,
      preloadFlightDestinations: true,
      // Bound the default 1.5 GB photo cache, especially on mobile GPUs.
      cacheBytes: (compact ? 128 : 384) * 1024 * 1024,
      maximumCacheOverflowBytes: (compact ? 64 : 128) * 1024 * 1024,
    };
    void requestGoogleTiles(
      Cesium.GoogleMaps.defaultApiKey
        ? () => Cesium.createGooglePhotorealistic3DTileset(undefined, buildingOptions) : undefined,
      ion ? () => Cesium.Cesium3DTileset.fromIonAssetId(GOOGLE_ION_ASSET_ID, buildingOptions) : undefined,
      () => !switched && !cancelled && !viewer.isDestroyed(),
    )
      .then(({ tiles: ts, source }) => {
        if (switched || cancelled || viewer.isDestroyed()) { ts.destroy?.(); return; }
        clearTimeout(handshake);
        // The tileset object exists before it has visible ground. Keep the
        // regular globe in place until the first view has real coverage; a
        // stalled or rejected tile otherwise leaves a black planet.
        detach = attachPhotorealisticTiles(viewer, ts, fallback, undefined, () => {
          buildingSourceRef.current?.(source === 'ion' ? 'Google Maps · 3D via Cesium ion' : 'Google Photorealistic 3D Tiles');
        });
      })
      .catch((error: unknown) => {
        if (cancelled || switched) return;
        // The upstream request URL can contain an API key.
        const status = (error as { statusCode?: number } | null)?.statusCode;
        void fallback(buildingFailure(status));
      });
    return () => {
      cancelled = true;
      clearTimeout(handshake);
      detach?.();
    };
  }, [viewer, buildings, sceneMode]);

  /** The same as before the map is there: lists, search, the scrapbook and slides need none. */
  const goOn = () => {
    setStopped('off');
    setViewerReady(null);
    onViewerRef.current?.(null);
    onGlobeStatusRef.current?.('off');
  };

  return (
    <div className="atlas-globe" ref={hostRef} hidden={stopped === 'off'}>
      <Viewer
        ref={ref}
        full={false}
        baseLayer={false}
        skyBox={false}
        timeline={false}
        animation={false}
        baseLayerPicker={false}
        geocoder={false}
        homeButton={false}
        navigationHelpButton={false}
        sceneModePicker={false}
        fullscreenButton={false}
        infoBox={false}
        selectionIndicator={false}
        // Don't let Cesium adopt whichever data source happens to be tracked:
        // the memory layer permanently stole clockTrackedDataSource, so on a
        // story swap the viewer clock ran one story behind. AtlasApp applies the
        // story's clock explicitly instead.
        automaticallyTrackDataSourceClocks={false}
      >
        <CzmlDataSource
          data={globeCzml}
          onLoad={({ entities }) => {
            redrawChanged(entities, drawnRef.current, globeCzml);
            drawnRef.current = globeCzml;
          }}
        />
        {ownTilesets.map((t) => (
          <Cesium3DTileset key={t.id} url={t.url} />
        ))}
      </Viewer>
      {stopped && stopped !== 'off' && createPortal(<AppStopped what="The map" noGraphics={stopped === 'no-graphics'}
        withLayers={layers?.some((layer) => layer.visible)} goOn={goOn} />, document.body)}
    </div>
  );
}

/** Pin radius in pixels: ordinary, and the one the app is focused on. */
const PIN_PIXEL_SIZE = 10;
const FOCUSED_PIXEL_SIZE = 15;

const PIN_IVORY = Cesium.Color.fromCssColorString('#fff8e9');
const PIN_AMBER = Cesium.Color.fromCssColorString('#ffbd65');

/**
 * Repaint only the pins whose focus state actually changed.
 *
 * This is the half of the job a `CallbackProperty` used to do every frame for
 * every pin. Touching two entities on a discrete focus change costs nothing and
 * leaves every property constant, which is what lets the scene go quiet.
 */
function applyFocusHighlight(
  ds: Cesium.CustomDataSource | null,
  previousId: string | null,
  nextId: string | null,
): void {
  if (!ds || previousId === nextId) return;
  for (const [id, focused] of [[previousId, false], [nextId, true]] as const) {
    if (!id) continue;
    const entity = ds.entities.getById(`mem:${id}`);
    const point = entity?.point;
    if (!point) continue; // filtered out, or the layer was rebuilt under us
    point.pixelSize = new Cesium.ConstantProperty(focused ? FOCUSED_PIXEL_SIZE : PIN_PIXEL_SIZE);
    point.color = new Cesium.ConstantProperty(focused ? PIN_AMBER : PIN_IVORY);
    const height = focused ? Cesium.HeightReference.CLAMP_TO_GROUND : Cesium.HeightReference.NONE;
    point.heightReference = new Cesium.ConstantProperty(height);
    if (entity?.label) {
      entity.label.show = new Cesium.ConstantProperty(focused);
      entity.label.heightReference = new Cesium.ConstantProperty(height);
    }
  }
}

/** Build the interactive memory layer as a CustomDataSource. `showRoute` is
 *  false while a note is being placed — see `hideJourneyRoute` above. */
export function buildMemoryLayer(
  memories: AtlasMemory[],
  focusedId: string | null,
  showRoute: boolean,
  journeyLegs?: TravelLeg[],
  /** The memories are the stops of a scrapbook, chosen one by one. */
  scrapbook = false,
  /** Whether a recording already shows the way between two stops. See `recordedWays`. */
  recorded: (from: Located, to: Located) => boolean = () => false,
): Cesium.CustomDataSource {
  const ds = new Cesium.CustomDataSource('atlas-memories');
  const dark = Cesium.Color.fromCssColorString('#141721');
  const onTop = Number.POSITIVE_INFINITY;

  // Dedupe by id — a duplicate upstream id would otherwise throw in
  // EntityCollection.add and blank the whole layer.
  const seen = new Set<string>();
  const located = memories.filter((m): m is Located =>
    m.lat != null && m.lon != null && !seen.has(m.id) && (seen.add(m.id), true));

  for (const m of located) {
    ds.entities.add({
      id: `mem:${m.id}`,
      position: Cesium.Cartesian3.fromDegrees(m.lon, m.lat),
      point: {
        // Plain values, not `CallbackProperty`. Focus is a discrete user action
        // — a click, a scrub — but a CallbackProperty constructed with
        // `isConstant = false` tells Cesium the value changes *every frame*, so
        // it re-evaluated two closures per pin, 580 of them here, on every
        // render and held the scene permanently dirty. That is also what made
        // `requestRenderMode` unusable: a scene that is always dirty never
        // stops rendering, so an idle globe cost a full frame forever.
        //
        // `applyFocusHighlight` repaints the two pins that actually changed.
        pixelSize: m.id === focusedId ? FOCUSED_PIXEL_SIZE : PIN_PIXEL_SIZE,
        scaleByDistance: new Cesium.NearFarScalar(100, 0.65, 900, 1),
        color: m.id === focusedId ? PIN_AMBER : PIN_IVORY,
        heightReference: m.id === focusedId ? Cesium.HeightReference.CLAMP_TO_GROUND : Cesium.HeightReference.NONE,
        outlineColor: dark,
        outlineWidth: 2,
        disableDepthTestDistance: onTop,
      },
      label: {
        // The card has the whole title. On a phone a longer one would run off both sides.
        text: cropNoteLabel(m.title, 40),
        show: m.id === focusedId,
        heightReference: m.id === focusedId ? Cesium.HeightReference.CLAMP_TO_GROUND : Cesium.HeightReference.NONE,
        font: MEMORY_LABEL_FONT,
        fillColor: PIN_IVORY,
        showBackground: true,
        backgroundColor: dark.withAlpha(0.86),
        backgroundPadding: new Cesium.Cartesian2(7, 4),
        pixelOffset: new Cesium.Cartesian2(0, -18),
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        disableDepthTestDistance: onTop,
        // Only label pins the camera is actually near. A real Companion Memory
        // has hundreds of located events (290 here), and with every label drawn
        // depth-test-disabled they overlap into unreadable horizontal bars
        // across the globe — it looked fine only because the demo story had
        // three. Below ~600km the pins are sparse enough on screen to name;
        // above it the point markers alone carry the distribution, and the
        // focused title is shown in the place chip and inspector regardless.
        // The name does not fade on the way there: the sky draws no haze behind a
        // name, so a clear box would stand around the last trace of the letters.
        distanceDisplayCondition: new Cesium.DistanceDisplayCondition(800, 6.0e5),
      },
    });
  }

  if (journeyLegs) {
    if (showRoute) addTravelLayer(ds, journeyLegs, scrapbook);
    return ds;
  }
  const route = wayThrough(located);
  if (showRoute && route.length > 1) {
    // Its lines are its children, so that they all come and go with it.
    const parent = ds.entities.add({ id: 'atlas-route' });
    const material = new Cesium.PolylineDashMaterialProperty({
      color: PIN_AMBER,
      gapColor: Cesium.Color.TRANSPARENT,
      dashLength: 18,
      dashPattern: 0b0000000000111111,
    });
    const ways = route.slice(1).map((to, i) => [route[i]!, to] as const);
    for (const line of routeLines(ways.filter(([from, to]) => !recorded(from, to)))) {
      ds.entities.add({
        parent,
        polyline: {
          // At orbital scale the ground-polyline shader breaks short dashes
          // across terrain tile boundaries. Lift the geodesic clear of the
          // ellipsoid's chord sag and use one continuous line strip.
          positions: toCartesians(line, 30),
          granularity: Cesium.Math.toRadians(0.25),
          width: 2.6,
          material,
          clampToGround: false,
        },
      });
    }
    // Without dates there is no moment at which somebody is on the way.
    if (route.at(-1)!.timeMs <= route[0]!.timeMs) return ds;
    const travel = routeSampler(route, recorded);
    ds.entities.add({
      id: 'atlas-traveler',
      position: new Cesium.CallbackPositionProperty((time, result) => {
        const ms = time ? clockMs(time) : route[0]!.timeMs;
        return travel(ms, result);
      }, false),
      point: { pixelSize: 7, color: PIN_AMBER, outlineColor: dark, outlineWidth: 1.5, disableDepthTestDistance: onTop },
    });
  }
  return ds;
}

/** Build the named-Places layer as a CustomDataSource. Small dot for
 *  room/building/venue-scale places; a larger labeled pin for
 *  city/region/country/continent/planet, since a room-scale label at globe
 *  zoom is just noise. Uses `--atlas-violet` — the Legend's own "Place" swatch
 *  color, previously defined but drawn by nothing. */
function buildPlacesLayer(places: Place[]): Cesium.CustomDataSource {
  const ds = new Cesium.CustomDataSource('atlas-places');
  const violet = Cesium.Color.fromCssColorString('#b79cff');
  const dark = Cesium.Color.fromCssColorString('#041620');
  const fg = Cesium.Color.fromCssColorString('#d7e6e6');
  const onTop = Number.POSITIVE_INFINITY;
  const LABELED_KINDS = new Set(['city', 'region', 'country', 'continent', 'planet']);

  const isBig = (p: Place) => !!p.placeKind && LABELED_KINDS.has(p.placeKind);
  const seen = new Set<string>();
  // A town comes before the houses in it: where the screen has room for one pin only, the first one has it.
  for (const p of [...places.filter(isBig), ...places.filter((one) => !isBig(one))]) {
    if (p.latitude == null || p.longitude == null || seen.has(p.id)) continue;
    seen.add(p.id);
    const big = isBig(p);
    ds.entities.add({
      id: `place:${p.id}`,
      position: Cesium.Cartesian3.fromDegrees(p.longitude, p.latitude),
      point: {
        pixelSize: big ? 10 : 6,
        color: violet,
        outlineColor: dark,
        outlineWidth: 1.5,
        disableDepthTestDistance: onTop,
      },
      label: big ? {
        text: cropNoteLabel(p.name ?? p.placeKind ?? 'Place', 40),
        font: '600 12px Manrope, sans-serif',
        fillColor: fg,
        showBackground: true,
        backgroundColor: dark.withAlpha(0.66),
        backgroundPadding: new Cesium.Cartesian2(6, 3),
        pixelOffset: new Cesium.Cartesian2(0, -14),
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        disableDepthTestDistance: onTop,
        distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 7.0e6),
      } : undefined,
    });
  }
  return ds;
}

/** Follow the same geodesic as Cesium's route line, including crossings
 * of the date line. Cache one active way and seek by time on large imports.
 * A recording has a dot of its own, so there is no second one beside it. */
function routeSampler(route: Located[], recorded: (from: Located, to: Located) => boolean) {
  const position = new Cesium.Cartographic();
  let index = -1;
  let legs: Cesium.EllipsoidGeodesic[] = [];
  let hidden = false;
  return (ms: number, result?: Cesium.Cartesian3) => {
    let lo = 0, hi = route.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >>> 1;
      if (route[mid].timeMs <= ms) lo = mid; else hi = mid;
    }
    const a = route[lo], b = route[hi];
    const fraction = Cesium.Math.clamp((ms - a.timeMs) / Math.max(1, b.timeMs - a.timeMs), 0, 1);
    if (lo !== index) {
      index = lo;
      hidden = recorded(a, b);
      // Not straight from the degrees: with a longitude in the millions, Cesium looks for the way forever.
      const way = toCartesians([a, b]).map((p) => Cesium.Cartographic.fromCartesian(p));
      legs = way.slice(1).map((end, i) => new Cesium.EllipsoidGeodesic(way[i]!, end));
    }
    if (hidden) return undefined;
    const leg = Math.min(Math.floor(fraction * legs.length), legs.length - 1);
    legs[leg]!.interpolateUsingFraction(fraction * legs.length - leg, position);
    return Cesium.Cartographic.toCartesian(position, undefined, result);
  };
}
