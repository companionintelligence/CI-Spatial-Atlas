import { coversPlace } from '../../offline/maps.js';
/**
 * The immersive scene: a real Earth you can pick up.
 *
 * Everything inside the `<Canvas>` lives here. The pieces are deliberately
 * separate — `worldTransform` owns the maths, `useGlobeLocomotion` owns the
 * input, `ImageryGlobe` owns the tiles, `MemoryPins` owns the memories — and
 * this file is what wires them into one scene and decides where the viewer
 * arrives.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Group, Quaternion, Vector3 } from 'three';
import { useXR, useXRStore } from '@react-three/xr';
import type { Story } from '@companion-atlas/story';
import { civilTime } from '../../model/civilTime.js';
import { activeMemoryAt, nearestMemory, solarLocal, type AtlasMemory } from '../../model/atlasModel.js';
import { advanceStoryTime } from '../../model/storyClock.js';
import {
  aimForLeg, centroid, journeyButtons, journeyFrame, journeyRoute, legIndex, locatedStops, playbackLabel, stepStop, type JourneyPlayback,
} from './journeyPlayback.js';
import { useWeather } from '../../story/useWeather.js';
import { cue } from '../../story/sound.js';
import { weatherScenePreset } from '../historicalAtmosphere.js';
import { aboveHorizon } from '../horizon.js';
import { ActionCard } from './ActionCard.js';
import { ComfortField } from './ComfortField.js';
import { ComfortPanel } from './ComfortPanel.js';
import { facing, UP } from './headFrame.js';
import { ImageryGlobe } from './ImageryGlobe.js';
import { helpLines, statusHints, useInputKind, type HintOptions } from './inputHints.js';
import { clockWeather, type PlaceNote } from './visitNote.js';
import { MemoryPins } from './MemoryPins.js';
import { Celestials } from './Celestials.js';
import { FacingViewer, InfoPanel, Starfield } from './SceneFurniture.js';
import { clearAlphaFor, leaveView, skyboxVisible, type XRMode } from './sessionMode.js';
import { NightShell, SkyLight, useSkyGrab } from './SkyGrab.js';
import { MEMORY_WINDOW_MS, memoriesInWindow } from './skyTime.js';
import { resetHistoricalTime, timeCountLabel, timeForMemory } from './timeSelection.js';
import { ImmersiveStreet } from './ImmersiveStreet.js';
import { hasStreetTiles } from './streetTiles.js';
import { StreetViewPlate } from './StreetViewPlate.js';
import { StoryPaths } from './StoryPaths.js';
import { pathCentre, pathViewRadius, storyPaths } from './pathData.js';
import { isPhotorealSource, isSavedSource, nextAutoTileSource, type TileSource, type PhotorealSource } from './tilePolicy.js';
import { WristMenu } from './WristMenu.js';
import { createWorldMotion, loadComfort, saveComfort, type ComfortSettings } from './comfort.js';
import { framingForMemory, renderedRadius, viewAnchor, type MenuAction } from './memoryIndex.js';
import { frameForPage, HOME } from './pageView.js';
import { createRayInput, hearsInput, useRayInput } from './rayInput.js';
import { CITY_RADIUS, CITY_TILT } from './journeyFlight.js';
import type { DetailState } from './tileHealth.js';
import {
  cancelFlight,
  flyTo,
  useFlatGlobeControls,
  useGlobeLocomotion,
  type WorldHandle,
} from './useGlobeLocomotion.js';
import {
  createWorldTransform,
  DEFAULT_LIMITS,
  frameGlobe,
  geodeticToEarth,
  playerToEarth,
} from './worldTransform.js';

/** Scratch for the travel framing; `travel` runs on a click, not per frame, but
 *  the file's habit of not allocating in the render path is worth keeping. */
const _forward = new Vector3();
const _arrivalForward = new Vector3();
const _arrivalCentre = new Vector3();
const _arrivalQuaternion = new Quaternion();
const _eye = new Vector3();
const _stop = new Vector3();

/**
 * The saved comfort settings. `?hand=left` in the address sets the hand that
 * points, for a headset that someone else is setting up: a left-hander pointing
 * with their off hand is the difference between a menu that works and one that
 * never gets used.
 */
function openingComfort(): ComfortSettings {
  const saved = loadComfort();
  const hand = new URLSearchParams(window.location.search).get('hand');
  return hand === 'left' || hand === 'right' ? { ...saved, rightHanded: hand === 'right' } : saved;
}

/** Earth's radius for a look at a city. A small saved map is shown from nearer. */
function cityRadius(source: TileSource): number {
  return isSavedSource(source) ? CITY_RADIUS * Math.max(1, 9 / source.radiusKm) : CITY_RADIUS;
}

export interface JourneyControls {
  travel: (memory: AtlasMemory) => void;
  reset: () => void;
  viewRoute: () => void;
  togglePlayback: () => void;
  pause: () => void;
  leave: () => void;
  seek: (ms: number) => void;
}

export interface GlobeSceneProps {
  story: Story;
  memories: AtlasMemory[];
  timeline: { startMs: number; stopMs: number; undated?: boolean };
  journey: JourneyPlayback | null;
  openingMs: number | null;
  onTime: (ms: number | null) => void;
  onPlaying: (playing: boolean) => void;
  dataLabel?: string;
  caption?: string;
  note?: PlaceNote | null;
  focusedId: string | null;
  onFocus: (memory: AtlasMemory) => void;
  onClearFocus: () => void;
  onOpenStreet?: (memory: AtlasMemory) => void;
  onDetail?: (detail: DetailState) => void;
  controls?: { current: JourneyControls | null };
  onControlsReady?: (ready: boolean) => void;
  /** This is all there is: leaving it leaves Atlas. */
  standalone?: boolean;
  source: TileSource;
  onSourceFailed: (source: TileSource, allowIon?: boolean) => void;
  onSourceChange?: (source: TileSource) => void;
  autoGoogle?: PhotorealSource | null;
  onAttributions?: (lines: string[]) => void;
}

/**
 * Keep the renderer's clear alpha in step with the session mode.
 *
 * `clearAlphaFor` has existed since AR mode was added and was never called, so
 * the canvas was created with `alpha: true` and then cleared opaque anyway —
 * which is exactly the failure the flag was meant to prevent. In an
 * `immersive-ar` session the composite needs a transparent clear or the
 * passthrough never shows through.
 */
function AlphaForMode({ mode }: { mode: XRMode }) {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    const alpha = clearAlphaFor(mode);
    gl.setClearAlpha(alpha);
    return () => gl.setClearAlpha(1);
  }, [gl, mode]);
  return null;
}

export function GlobeScene({
  story,
  memories,
  timeline,
  journey,
  openingMs,
  onTime,
  onPlaying,
  dataLabel,
  caption,
  note,
  focusedId,
  onFocus,
  onClearFocus,
  onOpenStreet,
  controls,
  onControlsReady,
  onDetail,
  standalone = false,
  source,
  onSourceFailed,
  onSourceChange,
  autoGoogle = null,
  onAttributions,
}: GlobeSceneProps) {
  const globe = useRef<Group>(null);
  const hud = useRef<Group>(null);
  const mode = useXR((state) => state.mode);
  const sky = skyboxVisible(mode);
  const session = useXR((state) => state.session);
  const origin = useXR((state) => state.origin);

  const rays = useMemo(createRayInput, []);
  useRayInput(rays);
  const world = useMemo<WorldHandle>(
    () => ({
      transform: createWorldTransform(),
      limits: DEFAULT_LIMITS,
      head: HOME.head.clone(),
      hands: 0,
      flight: null,
      dragged: 0,
      motion: createWorldMotion(),
      comfort: openingComfort(),
      rays,
      seat: { position: HOME.head.clone(), quaternion: new Quaternion() },
      recenterEpoch: 0,
    }),
    [rays],
  );

  // Comfort settings live in two places on purpose: React state, so the panel
  // redraws, and `world.comfort`, because everything that acts on them runs
  // inside `useFrame` and must see a toggle on the next *frame*, not the next
  // render.
  const [comfort, setComfort] = useState<ComfortSettings>(() => world.comfort);
  useEffect(() => {
    world.comfort = comfort;
    saveComfort(comfort);
  }, [comfort, world]);

  const toggleComfort = useCallback(
    (key: keyof ComfortSettings) => {
      // Reaching for a control counts as input, and input stops a fly-to.
      cancelFlight(world);
      cue('select');
      setComfort((prev) => ({ ...prev, [key]: !prev[key] }));
    },
    [world],
  );
  const pointingHand = comfort.rightHanded ? 'right' : 'left';
  const listHand = comfort.rightHanded ? 'left' : 'right';
  const kind = useInputKind(session);

  const paths = useMemo(() => storyPaths(story), [story]);
  const routeCentre = useMemo(() => pathCentre(paths), [paths]);
  const offline = isSavedSource(source);
  const home = useMemo(() => offline ? { lat: source.lat, lon: source.lon }
    : memories.length ? centroid(memories) : routeCentre ?? centroid([]), [offline, source, memories, routeCentre]);
  const stops = useMemo(() => locatedStops(memories), [memories]);
  const canPlay = !!journey && journey.times.length > 1;
  const route = useMemo(() => journeyRoute(stops, journey?.times ?? []), [journey, stops]);
  const routeShortcut = !!routeCentre && !(journey && stops.length > 1);
  const playing = useRef(false);
  const fitOnPlay = useRef(true);
  const pause = useCallback(() => {
    if (!playing.current) return;
    playing.current = false;
    onPlaying(false);
    if (cancelFlight(world)) fitOnPlay.current = true;
  }, [onPlaying, world]);
  const focusedStop = useMemo(() => stops.find(m => m.id === focusedId), [stops, focusedId]);
  const opening = useRef(focusedStop);

  const [street, setStreet] = useState<{ session: XRSession; memory: AtlasMemory } | null>(null);
  const activeStreet = session && street?.session === session && focusedStop?.id === street.memory.id &&
    focusedStop.lat === street.memory.lat && focusedStop.lon === street.memory.lon ? street : null;
  const enterStreet = useCallback((memory: AtlasMemory) => {
    if (!session || memory.lat == null || memory.lon == null) return;
    pause();
    cancelFlight(world);
    cue('open');
    setStreet({ session, memory });
  }, [session, world, pause]);
  const closeStreet = useCallback(() => {
    cue('return');
    setStreet(null);
  }, []);
  useLayoutEffect(() => {
    if (!activeStreet && street) setStreet(null);
    world.inStreet = !!activeStreet;
    if (!activeStreet) return;
    return () => {
      world.inStreet = false;
      world.recenterEpoch = (world.recenterEpoch ?? 0) + 1;
    };
  }, [activeStreet, street, world]);

  // ————— time, the second axis —————
  //
  // The immersive path used to show all 290 memories from all eight years at
  // once, which is the reason the pin layer needs a hard label cap: with no
  // notion of *when*, every visit to the same street corner is drawn on top of
  // every other. Grabbing the sky turns time on (see SkyGrab.tsx). Until it is
  // grabbed nothing changes — all pins, flat lighting — because arriving inside
  // a one-month window would look like an archive that had lost its data.
  const span = timeline;

  // The live instant is a ref, not state: the terminator has to move every
  // frame while a hand is dragging it, and re-rendering React at 90 Hz to
  // animate a shader uniform would be absurd. `activeMs` is the throttled
  // mirror — the value the pin window, the readout and the sky bodies are
  // allowed to change on.
  const liveMs = useRef(openingMs ?? opening.current?.timeMs ?? span.startMs);
  const lastPush = useRef(0);
  const [activeMs, setActiveMs] = useState(liveMs.current);
  // Beside a memory without a date, no moment is chosen.
  const openingTime = !!opening.current && !opening.current.undated;
  const [timeFiltered, setTimeFiltered] = useState(openingTime);
  useEffect(() => {
    liveMs.current = openingMs ?? opening.current?.timeMs ?? span.startMs;
    setActiveMs(liveMs.current);
    setTimeFiltered(openingTime);
  }, [span.startMs, openingMs, openingTime]);

  const getLiveMs = useCallback(() => liveMs.current, []);

  // Update React labels and pin filters every 80ms, and four times a second in
  // a headset, where each update takes from the time there is to draw a frame.
  // The celestial bodies, weather and sunlight all read the exact same live
  // instant every frame.
  const pushEvery = session ? 250 : 80;
  const takeTime = useCallback((ms: number, flush = false) => {
    liveMs.current = ms;
    const now = performance.now();
    if (!flush && now - lastPush.current < pushEvery) return;
    lastPush.current = now;
    setTimeFiltered(true);
    setActiveMs(ms);
    onTime(ms);
    if (span.undated) return;
    // Keep the pin, B/Y, Street View and return link on the same stop.
    const stop = journey ? activeMemoryAt(stops, ms) : nearestMemory(stops, ms);
    if (!stop || Math.abs(ms - stop.timeMs) > MEMORY_WINDOW_MS) {
      if (focusedStop) onClearFocus();
    } else if (stop !== focusedStop) onFocus(stop);
  }, [stops, journey, focusedStop, onFocus, onClearFocus, onTime, pushEvery, span.undated]);

  const selectMemoryTime = useCallback((memory: AtlasMemory) => {
    pause();
    const next = memory.undated ? resetHistoricalTime(span) : timeForMemory(memory.timeMs, span);
    onTime(next.filtered ? next.instantMs : null);
    liveMs.current = next.instantMs;
    setActiveMs(next.instantMs);
    setTimeFiltered(next.filtered);
  }, [span, onTime, pause]);

  const resetTime = useCallback(() => {
    pause();
    onTime(null);
    onClearFocus();
    const next = resetHistoricalTime(span);
    liveMs.current = next.instantMs;
    setActiveMs(next.instantMs);
    setTimeFiltered(next.filtered);
  }, [span, onClearFocus, onTime, pause]);

  // Flush on release, so letting go always lands the readout and the pin window
  // on the instant the hand actually stopped at, not a moment short of it.
  const takeHands = useCallback((hands: number) => {
    if (hands === 0) takeTime(liveMs.current, true);
    else pause();
  }, [takeTime, pause]);

  useSkyGrab(world, {
    currentMs: () => liveMs.current,
    startMs: span.startMs,
    stopMs: span.stopMs,
    onTime: takeTime,
    onHands: takeHands,
  });

  // What the pins show: everything, until time is switched on.
  const windowed = useMemo(
    () => (timeFiltered ? memoriesInWindow(memories, activeMs) : memories),
    [memories, activeMs, timeFiltered],
  );

  const activeMemory = useMemo(() => {
    if (!timeFiltered) return null;
    if (span.undated || focusedStop?.timeMs === activeMs) return focusedStop ?? null;
    return journey ? activeMemoryAt(windowed, activeMs) : nearestMemory(windowed, activeMs);
  }, [windowed, focusedStop, activeMs, timeFiltered, journey, span.undated]);
  const weather = useWeather(activeMemory, activeMs);
  const weatherPreset = useMemo(() => weatherScenePreset(weather), [weather]);

  const bringToPage = useCallback(() => {
    frameForPage(world.transform, {
      head: world.head,
      stop: focusedStop && { lat: focusedStop.lat!, lon: focusedStop.lon! },
      home,
      // The words on the page of /headset/ lie over the globe, and it has no button for the whole of it. The other
      // page comes as close as a look at a city: any closer, a place in the mountains would be above its camera.
      largest: standalone ? HOME.radius : cityRadius(source),
      portrait: window.innerWidth < 600 && window.innerHeight > window.innerWidth,
    });
  }, [world, focusedStop, home, source, standalone]);

  // Arrive looking at the person's own memories. Once, when they first land: a
  // later story swap must not yank the globe out of the viewer's hands. Before the
  // first frame, which puts it in front of somebody who is in a session already.
  const arrived = useRef(false);
  useLayoutEffect(() => {
    if (arrived.current || (!offline && memories.length === 0 && paths.length === 0)) return;
    arrived.current = true;
    bringToPage();
  }, [bringToPage, offline, memories.length, paths.length]);

  const recenter = useCallback((head: Vector3, orientation: Quaternion, stop?: AtlasMemory) => {
    // Keep the globe at eye level even when the viewer was looking up or down.
    const { seat } = world;
    seat.position.copy(head);
    seat.quaternion.setFromAxisAngle(UP, facing(orientation));
    _arrivalCentre.set(0, -0.08, -1.15).applyQuaternion(seat.quaternion).add(head);
    cancelFlight(world);
    const place = stop ? { lat: stop.lat!, lon: stop.lon! } : home;
    frameGlobe(world.transform, { ...place, centre: _arrivalCentre, facing: head, radius: HOME.radius });
    fitOnPlay.current = true;
    // The scene panels share the arrival frame instead of staying at the
    // local-floor origin, which may be a metre from a seated viewer.
    hud.current?.position.copy(seat.position);
    hud.current?.quaternion.copy(seat.quaternion);
    world.recenterEpoch = (world.recenterEpoch ?? 0) + 1;
  }, [home, world]);

  // A local-floor origin is a room anchor, not the viewer's head. On the Quest
  // used for this smoke the first tracked head was almost a metre left of that
  // origin and at sitting height. The flat preview's fixed HOME frame therefore
  // became a tiny globe off to the side in the actual headset. Rebuild arrival
  // from the first valid pose of *each* immersive session, including AR → VR,
  // and for the page again when it is over.
  const arrivedInSession = useRef<XRSession | 'moved' | null>(null);
  // The app's landing page frames the whole globe behind its title. Store
  // only the zoom of the current stop, never a room pose or a private URL.
  const lastVisit = useRef<{ id: string; radius: number } | null>(null);
  // The headset's own recentre button moves that origin under the scene. Start
  // over from where the person is then, as for a new session.
  const originSpace = useXR((state) => state.originReferenceSpace);
  useEffect(() => {
    // Not null, which is the page: the session may be over before its next frame.
    const again = () => { arrivedInSession.current = 'moved'; };
    originSpace?.addEventListener('reset', again);
    return () => originSpace?.removeEventListener('reset', again);
  }, [originSpace]);
  const recenterHeld = useRef(false);
  const routeHeld = useRef(0);
  const comfortHeld = useRef(false);
  const playHeld = useRef(false);
  const [showComfort, setShowComfort] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const viewOrientation = useRef(new Quaternion());
  const travel = useCallback((memory: AtlasMemory) => {
    if (memory.lat == null || memory.lon == null) return;
    fitOnPlay.current = true;
    onFocus(memory);
    selectMemoryTime(memory);
    const aim = _forward.set(0, 0, -1).applyQuaternion(viewOrientation.current);
    aim.y = 0;
    if (aim.lengthSq() < 1e-8) aim.set(0, 0, -1);
    aim.normalize();
    const local = isSavedSource(source);
    const nearby = local && coversPlace(source, memory.lat, memory.lon);
    // Frame a local stop at the scale of its pack. An unsaved city has
    // only the global texture, so keep the surrounding country in view.
    const radius = local && !nearby ? 1.3 : cityRadius(source);
    const to = framingForMemory(createWorldTransform(), {
      lat: memory.lat, lon: memory.lon, head: world.head, forward: aim,
      radius, tilt: local && !nearby ? 0 : CITY_TILT, distance: 1, drop: 0.1,
    });
    // The exact same ray is used to anchor the zoom and to place the pin.
    aim.y = -0.1;
    flyTo(world, to, 1.25, aim.normalize());
  }, [onFocus, selectMemoryTime, world, source]);

  const viewRoute = useCallback(() => {
    if (!routeCentre) return;
    resetTime();
    const target = framingForMemory(createWorldTransform(), {
      ...routeCentre, head: world.head,
      forward: _arrivalForward.set(0, 0, -1).applyQuaternion(viewOrientation.current),
      radius: pathViewRadius(paths, routeCentre),
    });
    flyTo(world, target, 1.6);
  }, [paths, resetTime, routeCentre, world]);

  // A/X brings the globe back in reach. Keep the selected photo and
  // instant, including a stop midway through a flight. All places and
  // the wrist menu still offer an explicit way to clear the date filter.
  const returnGlobe = useCallback((stop?: AtlasMemory) => {
    cue('return');
    pause();
    recenter(world.head, viewOrientation.current, stop);
    setShowHelp(false);
    setShowComfort(false);
  }, [world, recenter, pause]);
  const reset = useCallback(() => {
    resetTime();
    returnGlobe();
  }, [resetTime, returnGlobe]);

  const seek = useCallback((ms: number) => {
    pause();
    cancelFlight(world);
    takeTime(ms, true);
  }, [pause, takeTime, world]);

  // A journey plays on a stable, framed map, and only the dot and light move.
  // One around the Earth has no side that shows all of it: see `turnAlong`.
  const togglePlayback = useCallback(() => {
    if (!journey || !canPlay || activeStreet) return;
    if (playing.current) {
      pause();
      takeTime(liveMs.current, true);
      cue('pause');
      return;
    }
    const { times } = journey;
    const restart = liveMs.current >= times[times.length - 1] || !timeFiltered;
    takeTime(restart ? times[0] : Math.max(times[0], liveMs.current), true);
    playing.current = true;
    onPlaying(true);
    cue('play');
    if (restart || fitOnPlay.current) {
      fitOnPlay.current = false;
      const leg = legIndex(times, liveMs.current);
      const target = framingForMemory(createWorldTransform(), {
        ...journeyFrame(stops, route[leg], route[leg + 1]), head: world.head,
        forward: _arrivalForward.set(0, 0, -1).applyQuaternion(viewOrientation.current),
      });
      flyTo(world, target, 0.7);
    }
  }, [journey, canPlay, activeStreet, pause, takeTime, onPlaying, timeFiltered, stops, route, world]);

  /** Before the way ahead is out of sight, the globe turns to it once. It stays as it is for somebody who holds it, came
   * closer or looks at another side. */
  const legSeen = useRef(-1);
  const turnAlong = useCallback((leg: number) => {
    const radius = renderedRadius(world.transform);
    if (leg === legSeen.current || world.flight || world.hands || radius > 2) return;
    legSeen.current = leg;
    const from = route[leg]!;
    geodeticToEarth(from.lat!, from.lon!, 0, _stop);
    if (!aboveHorizon(playerToEarth(world.transform, world.head, _eye), _stop)) return;
    const aim = aimForLeg(viewAnchor(world.transform, world.head), from, route[leg + 1]!);
    if (aim) flyTo(world, frameGlobe(createWorldTransform(), { ...aim, centre: world.transform.position, facing: world.head, radius }), 1.6);
  }, [route, world]);

  const step = useCallback((direction: number) => {
    const stop = stepStop(stops, focusedId, direction, timeFiltered && !span.undated ? liveMs.current : null);
    if (stop) travel(stop);
  }, [stops, focusedId, timeFiltered, span.undated, travel]);
  const toggleComfortPanel = useCallback(() => {
    cue('open');
    setShowComfort((value) => !value);
  }, []);
  const leaveSession = useCallback(() => {
    pause();
    void leaveView(session, standalone);
  }, [pause, session, standalone]);
  const takeControl = useCallback((action: MenuAction) => {
    switch (action.kind) {
      case 'help': cue('select'); setShowHelp((value) => !value); break;
      case 'resetTime': cue('select'); resetTime(); break;
      case 'recenter': returnGlobe(focusedStop); break;
      case 'comfort': toggleComfortPanel(); break;
      case 'play': togglePlayback(); break;
      case 'step': step(action.direction); break;
      case 'route': viewRoute(); break;
      case 'leave': leaveSession(); break;
    }
  }, [resetTime, returnGlobe, focusedStop, toggleComfortPanel, togglePlayback, step, viewRoute, leaveSession]);

  useFrame((_state, delta) => {
    if (!playing.current || !journey || activeStreet) return;
    // A journey waits while the headset's own menu is in front of it.
    if (session ? !hearsInput(session) : document.hidden) return;
    const { times, duration } = journey;
    const ms = advanceStoryTime(times, liveMs.current, Math.min(delta, 0.25) * 1000 / duration);
    const ended = ms >= times[times.length - 1];
    takeTime(ms, ended);
    if (ended) {
      pause();
      cue('arrive');
    } else turnAlong(legIndex(times, ms));
  }, -102);

  // The HTML preview mounts before the R3F tree. Only enable actions
  // once the globe can handle them, independently of map tile loading.
  useLayoutEffect(() => {
    if (!controls) return;
    controls.current = {
      travel, reset, viewRoute, togglePlayback, pause, seek,
      leave: () => { pause(); world.releaseImagery?.(); },
    };
    return () => { controls.current = null; };
  }, [controls, travel, reset, viewRoute, togglePlayback, pause, seek, world]);

  // Handler closures change during playback. Readiness follows the lifetime
  // of the scene instead, so refreshing them never disables a focused input.
  useLayoutEffect(() => {
    onControlsReady?.(true);
    return () => onControlsReady?.(false);
  }, [onControlsReady]);

  useFrame((state, _delta, frame) => {
    const current = state.gl.xr.getSession?.() ?? null;
    if (!current) {
      recenterHeld.current = false;
      routeHeld.current = 0;
      playHeld.current = false;
      comfortHeld.current = false;
      if (!arrivedInSession.current) return;
      arrivedInSession.current = null;
      // Leave VR stops a journey first. A session that ended by itself has not.
      pause();
      cancelFlight(world);
      fitOnPlay.current = true;
      viewOrientation.current.identity();
      lastVisit.current = standalone && focusedStop
        ? { id: focusedStop.id, radius: renderedRadius(world.transform) } : null;
      bringToPage();
      return;
    }
    if (!frame) return;
    const space = state.gl.xr.getReferenceSpace?.();
    const pose = space ? frame.getViewerPose(space) : null;
    if (!pose) return;

    const p = pose.transform.position;
    const q = pose.transform.orientation;
    world.head.set(p.x, p.y, p.z);
    _arrivalQuaternion.set(q.x, q.y, q.z, q.w);
    viewOrientation.current.copy(_arrivalQuaternion);
    if (arrivedInSession.current !== current) {
      // A new seat changes where the selected photograph belongs, not how
      // much of its city we see. Keep the area that was open in the preview
      // or before a tracking reset. Leave A/X as an explicit way to orbit.
      const saved = lastVisit.current;
      lastVisit.current = null;
      const previous = saved && saved.id === focusedStop?.id ? saved.radius : renderedRadius(world.transform);
      const radius = Math.min(previous, cityRadius(source));
      recenter(world.head, _arrivalQuaternion, focusedStop);
      if (focusedStop && radius >= 2) {
        framingForMemory(world.transform, {
          lat: focusedStop.lat!, lon: focusedStop.lon!, head: world.head,
          forward: _arrivalForward.set(0, 0, -1).applyQuaternion(world.seat.quaternion),
          radius, tilt: CITY_TILT, distance: 1, drop: 0.1,
        });
      }
      arrivedInSession.current = current;
    }
    if (!hearsInput(current)) {
      // What is down under a system menu has to come up before it counts here.
      recenterHeld.current = comfortHeld.current = true;
      routeHeld.current = 0;
      playHeld.current = false;
      return;
    }
    // A/X is the primary headset recovery action. The globe can be carried
    // away with a grip, and the wearer may have moved since entering the app.
    const { recenter: down, play, comfort: comfortDown, direction } = journeyButtons(current.inputSources, canPlay);
    const pressed = down && !recenterHeld.current;
    recenterHeld.current = down;
    if (activeStreet || down) {
      routeHeld.current = 0;
      playHeld.current = false;
      if (!activeStreet && pressed) returnGlobe(focusedStop);
      return;
    }
    // Commit on release so the locomotion handler doesn't immediately
    // treat the initiating button press as a request to cancel the flight.
    if (routeHeld.current && !direction) {
      if (routeShortcut) viewRoute();
      else step(routeHeld.current);
    } else if (playHeld.current && !play && !direction) togglePlayback();
    routeHeld.current = direction;
    playHeld.current = play;
    if (comfortDown && !comfortHeld.current) toggleComfortPanel();
    comfortHeld.current = comfortDown;
  }, -101);

  // A dev-only handle on the live scene. There is no other way to drive this
  // renderer from a test: the interesting state is a mutable transform updated
  // per frame inside a canvas, and the emulated-headset path (`?emulate=1`)
  // needs something to poke at from outside React.
  const r3f = useThree();
  const store = useXRStore();
  useEffect(() => {
    const env = (import.meta as unknown as { env: Record<string, unknown> }).env;
    if (!env.DEV) return;
    const w = window as unknown as { __atlasXR?: unknown };
    w.__atlasXR = {
      world,
      three: r3f,
      store,
      memories,
      // The sky-grab's live instant and the window it selects, so a driven
      // emulator can assert on numbers rather than on a screenshot.
      time: () => liveMs.current,
      playing: () => playing.current,
      travelLabel: () => playbackLabel(journey, liveMs.current),
      windowed: () => windowed,
      recenter: reset,
      viewRoute,
    };
    return () => {
      delete w.__atlasXR;
    };
  }, [world, r3f, store, memories, windowed, reset, viewRoute, journey]);

  useGlobeLocomotion(world, globe, { origin: () => origin });
  // The globe overview needs gap-free global imagery; photorealistic 3D tiles
  // earn their cost once a route or place is near enough to inspect. Hysteresis
  // avoids source churn as a hand zooms around the threshold.
  useFrame(() => {
    if (activeStreet || !autoGoogle || !onSourceChange) return;
    const radius = renderedRadius(world.transform);
    const next = nextAutoTileSource(source, radius, autoGoogle);
    if (next !== source) onSourceChange(next);
  }, -40);
  // Mouse control is the flat-window fallback; inside a session the controllers
  // are the input and the canvas sees no pointer events anyway.
  useFlatGlobeControls(world, !session);

  const [credits, setCredits] = useState<string[]>([]);
  const [detail, setDetail] = useState<DetailState>('loading');
  const takeDetail = useCallback((value: DetailState) => {
    setDetail(value);
    onDetail?.(value);
  }, [onDetail]);
  const takeAttributions = useCallback(
    (lines: string[]) => {
      // Keep each HUD row inside the 900px label texture without ellipses.
      setCredits(lines.flatMap(line => line.match(/.{1,48}(?:\s+|$)|.{48}/gu)?.map(part => part.trim()) ?? []));
      onAttributions?.(lines);
    },
    [onAttributions],
  );

  const outside = offline && focusedStop && !coversPlace(source, focusedStop.lat, focusedStop.lon);
  const hints = useMemo<HintOptions>(() => ({ play: canPlay, route: routeShortcut, listHand }), [canPlay, routeShortcut, listHand]);
  const status = useMemo(() => [
    // The help below it says the same, and needs the room.
    ...(showHelp ? [] : statusHints(kind, hints)),
    ...(outside ? ['Outside the saved area']
      : detail === 'limited' ? ['The map didn’t fully load', ...(offline ? [] : ['Check the connection'])]
        : detail === 'ready' ? [] : [detail === 'loading' ? 'Loading imagery…' : 'Refining imagery…']),
  ], [outside, detail, offline, showHelp, kind, hints]);
  const help = useMemo(() => helpLines(kind, hints), [kind, hints]);

  // The date and time, in the scene, because there is nowhere else to put it.
  const clock = useMemo(() => {
    const sun = solarLocal(activeMs, activeMemory?.lon);
    const when = activeMemory?.timeZone ? civilTime(activeMs, activeMemory.timeZone)
      : { ...sun, zoneLabel: activeMemory ? 'solar' : 'UTC' };
    const days = Math.round(MEMORY_WINDOW_MS / 86_400_000);
    const count = memories.length > 0
      ? [timeCountLabel(timeFiltered && !span.undated, windowed.length, memories.length, days)] : [];
    // Until somebody turns the sky, a map without any date has no time to show.
    if (span.undated && !timeFiltered) return { heading: 'No dates', lines: count };
    const guess = activeMemory?.timeEstimated && !activeMemory.undated && activeMemory.timeMs === activeMs ? activeMemory : null;
    const time = guess ? guess.whenTime : activeMemory ? `${when.whenTime} ${when.zoneLabel} · ${sun.tod}` : `${when.whenTime} UTC`;
    return {
      heading: (guess ?? when).whenDate,
      lines: [...(time ? [time] : []), ...clockWeather(weather), ...count],
    };
  }, [activeMs, activeMemory, windowed, memories, timeFiltered, weather, span.undated]);
  const [legLabel, metrics] = playbackLabel(journey, timeFiltered ? activeMs : null);

  const menuTime = useMemo(() => ({
    date: clock.heading,
    filtered: timeFiltered && !span.undated,
    windowDays: Math.round(MEMORY_WINDOW_MS / 86_400_000),
  }), [clock.heading, timeFiltered, span.undated]);
  const menuControls = useMemo(() => ({
    play: canPlay,
    steps: stops.length > 1,
    route: !!routeCentre,
    leave: standalone ? 'Exit Atlas' : mode === 'immersive-ar' ? 'Leave AR' : 'Leave VR',
  }), [canPlay, stops.length, routeCentre, standalone, mode]);

  const immersive = !offline && mode === 'immersive-vr' && !!session && hasStreetTiles;
  return (
    <>
      {/* Space, not the page behind the canvas. Without an explicit clear
          colour the sky is transparent, and on a flat screen the globe floats
          on whatever the document's light-mode background happens to be.
          In AR there must be no background at all: an opaque clear paints over
          the passthrough feed, so the room the mode exists to show is replaced
          by a flat dark rectangle. `AlphaForMode` handles the clear alpha the
          same way — both halves are needed, since a null background still
          clears to alpha 1 by default. */}
      {sky && <color attach="background" args={['#020c14']} />}
      <AlphaForMode mode={mode} />
      {activeStreet && (
        <ImmersiveStreet lat={activeStreet.memory.lat!} lon={activeStreet.memory.lon!}
          session={activeStreet.session} leave={closeStreet} rays={rays} buttons={kind === 'controllers'}
          browser={onOpenStreet ? () => onOpenStreet(activeStreet.memory) : undefined} />
      )}
      {/* For the controllers and the hands. All tiles are unlit, also Google's photorealistic ones. */}
      <ambientLight intensity={1.25 * (weatherPreset?.sunlightMultiplier ?? 1)} />
      <SkyLight world={world} timeMs={getLiveMs} intensityMultiplier={weatherPreset?.sunlightMultiplier ?? 1} />
      {/* The sky is scenery in VR and an occluder in AR — see sessionMode.ts. */}
      {sky && !activeStreet && <Starfield world={world} />}
      {sky && !activeStreet && <Celestials world={world} timeMs={getLiveMs} />}

      {/* Keep the same tile session for the return flight. Freeze refinement
          and hide the whole map while the sphere owns the view. */}
      <group ref={globe} visible={!activeStreet}>
        <ImageryGlobe
          source={source}
          world={world}
          sky={sky}
          timeMs={getLiveMs}
          conditionsAt={activeMemory?.lat != null && activeMemory.lon != null
            ? { lat: activeMemory.lat, lon: activeMemory.lon } : null}
          weatherPreset={weatherPreset}
          onFailed={onSourceFailed}
          onAttributions={takeAttributions}
          onDetail={takeDetail}
        />
        {/* Inside the world group, so the terminator turns and scales with the
            planet instead of being re-derived from the transform every frame. */}
        {isPhotorealSource(source) && <NightShell world={world} timeMs={getLiveMs} />}
      </group>

      {!activeStreet && <>
        <MemoryPins
          world={world}
          memories={windowed}
          focusedId={focusedId}
          caption={caption}
          onPick={travel}
          maxLabels={!session && window.innerWidth < 600 && !focusedId ? 0 : 1}
        />
        <StoryPaths story={story} memories={memories} world={world} journey={journey}
          instant={timeFiltered ? getLiveMs : undefined} />

        {/* The reachability half of the experience. Pins show what is in front of
            you; this is how you get to the other 284. */}
        <WristMenu
          world={world}
          memories={memories}
          onTravel={travel}
          onControl={takeControl}
          dominant={pointingHand}
          time={menuTime}
          helpOpen={showHelp}
          controls={menuControls}
          voice={!standalone}
          covered={showComfort}
        />

        {/* The full sphere replaces the map so it can also open from orbit. */}
        {(immersive || (isPhotorealSource(source) && detail === 'ready' && (!onOpenStreet || session))) && (
          <StreetViewPlate
            googleReady
            immersive={immersive}
            onOpenStreet={immersive ? enterStreet : onOpenStreet}
            world={world}
            memories={memories}
            focusedId={focusedId}
            hand={listHand}
          />
        )}
      </>}

      {/* Just under the globe and inside a 60° field of view: the imagery
          credit has to be readable in the headset, where there is no DOM to
          put it in, without the wearer having to look at the floor. */}
      <group ref={hud} visible={!activeStreet} position={[0, 1.6, 0]}>
        {/* Keep the persistent cards outside the planet's silhouette. The
            centre stays available for routes, pins and the place itself. */}
        {session && (
          <FacingViewer world={world} position={[-0.56, 0.46, -1.22]}>
            {/* Always in view, so nobody has to find the list to get out. */}
            <ActionCard heading={dataLabel || 'Atlas'} lines={status}
              actions={[{ label: menuControls.leave, run: leaveSession }]} rays={rays} order={10} renderOrder={25} />
          </FacingViewer>
        )}
        {session && note && !showHelp && !showComfort &&
          <InfoPanel world={world} heading={note.heading} lines={note.lines} position={[-0.56, 0.12, -1.22]} />}
        {session && legLabel &&
          <InfoPanel world={world} heading={legLabel} lines={[metrics]} position={[0, -0.445, -1.24]} />}
        {/* The clock stays beside the globe in the same arrival frame. */}
        {clock && session ? (
          <InfoPanel world={world} heading={clock.heading} lines={clock.lines} position={[0.56, 0.46, -1.22]} />
        ) : null}
        {session && credits.length > 0 &&
          <InfoPanel world={world} heading="Imagery" lines={credits} position={[0, -0.68, -1.2]} />}
        {/* Beside the globe too: the rows that go with it move Earth and play the journey. */}
        {session && showHelp &&
          <InfoPanel world={world} heading="Explore Atlas" lines={help} position={[-0.56, 0.14, -1.22]} />}
        {session && !activeStreet && showComfort &&
          <ComfortPanel
            world={world}
            settings={comfort}
            onToggle={toggleComfort}
            onClose={toggleComfortPanel}
            position={[-0.74, -0.32, -0.98]}
          />}
      </group>

      {/* The tunnel and the room grid it opens onto. Last in the scene because
          it draws over everything, which is the point of it. */}
      {!activeStreet && <ComfortField world={world} />}
    </>
  );
}
