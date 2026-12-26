/** Earth in front of the page, whose camera never moves: where that is, and that it goes back there after every session. */
import { createElement, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STORY_SCHEMA_ID, type Story } from '@companion-atlas/story';
import { deriveModel } from '../src/model/atlasModel.js';
import { GlobeScene, type GlobeSceneProps, type JourneyControls } from '../src/renderers/xr/GlobeScene.js';
import { UP } from '../src/renderers/xr/headFrame.js';
import { CITY_RADIUS } from '../src/renderers/xr/journeyFlight.js';
import { framingForMemory, renderedRadius, viewAnchor, type GeoPoint } from '../src/renderers/xr/memoryIndex.js';
import { frameForPage, HOME } from '../src/renderers/xr/pageView.js';
import type { WorldHandle } from '../src/renderers/xr/useGlobeLocomotion.js';
import {
  copyWorldTransform, createWorldTransform, depthRange, earthToPlayer, geodeticToEarth, type WorldTransform,
} from '../src/renderers/xr/worldTransform.js';
import { all, mount, type Node } from './mount.js';

type Frame = (state: unknown, delta: number, frame?: unknown) => void;
const view = vi.hoisted(() => ({
  frames: new Map<number, unknown>(), three: {}, space: new EventTarget(), Nothing: () => null,
}));
vi.mock('@react-three/fiber', () => ({
  useFrame: (run: Frame, order = 0) => { view.frames.set(order, run); },
  useThree: (select = (state: unknown) => state) => select(view.three),
}));
vi.mock('@react-three/xr', () => ({
  useXR: (select: (state: unknown) => unknown) => select({ originReferenceSpace: view.space }),
  useXRStore: () => null,
}));
vi.mock('../src/story/useWeather.js', () => ({ useWeather: () => null }));
vi.mock('../src/renderers/xr/Celestials.js', () => ({ Celestials: view.Nothing }));
vi.mock('../src/renderers/xr/ComfortField.js', () => ({ ComfortField: view.Nothing }));
vi.mock('../src/renderers/xr/ImageryGlobe.js', () => ({ ImageryGlobe: view.Nothing }));
vi.mock('../src/renderers/xr/MemoryPins.js', () => ({ MemoryPins: view.Nothing }));
vi.mock('../src/renderers/xr/SceneFurniture.js', () => ({ Starfield: view.Nothing }));
vi.mock('../src/renderers/xr/SkyGrab.js', () => ({ SkyLight: view.Nothing, useSkyGrab: view.Nothing }));
vi.mock('../src/renderers/xr/StoryPaths.js', () => ({ StoryPaths: view.Nothing }));
vi.mock('../src/renderers/xr/StreetViewPlate.js', () => ({ StreetViewPlate: view.Nothing }));
vi.mock('../src/renderers/xr/WristMenu.js', () => ({ WristMenu: view.Nothing }));

const LISBON = { lat: 38.7, lon: -9.1 };
const TOKYO = { lat: 35.7, lon: 139.7 };
/** A seat that is not in the middle of the room, and lower than somebody stands. */
const SEAT = new Vector3(0.2, 1.2, 0.3);
/** Degrees to the left of the room's forward. */
const facing = (degrees: number) => new Quaternion().setFromAxisAngle(UP, degrees * Math.PI / 180);
const numbers = ({ position, quaternion, scale }: WorldTransform) =>
  [...position.toArray(), ...quaternion.toArray(), Math.log(scale)].map((n) => +n.toFixed(6));
/** Earth as a session leaves it: around somebody in that seat, over a place. */
const left = (degrees: number, radius: number, place: GeoPoint = LISBON, t = createWorldTransform()) => framingForMemory(t, {
  ...place, head: SEAT, forward: new Vector3(0, 0, -1).applyQuaternion(facing(degrees)), radius,
});

describe('where', () => {
  const framed = (t: WorldTransform, over: Partial<Parameters<typeof frameForPage>[1]> = {}) =>
    frameForPage(t, { head: SEAT, stop: LISBON, home: TOKYO, largest: CITY_RADIUS, portrait: false, ...over });
  const fromEye = (t: WorldTransform, { lat, lon }: GeoPoint) =>
    earthToPlayer(t, geodeticToEarth(lat, lon, 0, new Vector3()), new Vector3()).sub(HOME.head);

  it.each([0, 120, 180, -90])('is the first view again for the whole globe, for somebody who faced %i degrees', (degrees) => {
    const first = framed(createWorldTransform());
    expect(numbers(framed(left(degrees, 1.2)))).toEqual(numbers(first));
    expect(first.position).toEqual(HOME.centre);
    expect(renderedRadius(first)).toBeCloseTo(HOME.radius);
  });

  it('turns the whole globe to the stop, or else to the places of the story', () => {
    for (const [stop, shown] of [[LISBON, LISBON], [undefined, TOKYO]] as const) {
      const { lat, lon } = viewAnchor(framed(left(120, 0.45), { stop }), HOME.head);
      expect(lat).toBeCloseTo(shown.lat, 0);
      expect(lon).toBeCloseTo(shown.lon, 0);
    }
  });

  it.each([0, 120, 180, -90])('is straight ahead for a close look, as large as it was, after %i degrees', (degrees) => {
    const t = framed(left(degrees, 320, TOKYO));
    expect(renderedRadius(t)).toBeCloseTo(320);
    expect(fromEye(t, LISBON).distanceTo(new Vector3(0, -0.1, -1))).toBeLessThan(1e-6);
  });

  it('keeps the ground that they were over when there is no stop', () => {
    const at = fromEye(framed(left(120, 320, TOKYO), { stop: undefined }), TOKYO);
    expect(at.angleTo(new Vector3(0, 0, -1))).toBeLessThan(0.1);
    expect(at.length()).toBeLessThan(1.2);
  });

  it('is no larger than the page may show it, down to the whole globe', () => {
    expect(renderedRadius(framed(left(120, 60_000)))).toBeCloseTo(CITY_RADIUS);
    expect(renderedRadius(framed(left(120, 60_000), { largest: 3_500 }))).toBeCloseTo(3_500);
    expect(numbers(framed(left(120, 320), { largest: HOME.radius }))).toEqual(numbers(framed(createWorldTransform())));
  });

  it('is smaller and higher on an upright phone', () => {
    const t = framed(left(120, 0.45), { portrait: true });
    expect(renderedRadius(t)).toBeLessThan(HOME.radius);
    expect(t.position.y).toBeGreaterThan(HOME.centre.y);
  });
});

describe('when', () => {
  const story: Story = {
    schema: STORY_SCHEMA_ID, id: 'trip', title: 'Two places', scenes: [], items: [
      { id: 'lisbon', type: 'marker', time: '2026-05-01T10:00:00Z', position: LISBON },
      { id: 'tokyo', type: 'marker', time: '2026-05-03T10:00:00Z', position: TOKYO },
    ],
  };
  const { memories, timeline } = deriveModel(story);
  const onPlaying = vi.fn();
  const controls: { current: JourneyControls | null } = { current: null };
  const props: Omit<GlobeSceneProps, 'focusedId'> = {
    story, memories, timeline, journey: { times: memories.map((m) => m.timeMs), duration: 20, legs: [] },
    openingMs: memories[0]!.timeMs, source: 'satellite', controls, onPlaying,
    onTime: () => {}, onFocus: () => {}, onClearFocus: () => {}, onSourceFailed: () => {},
  };
  let session: object | null;
  let head: { position: Vector3; orientation: Quaternion } | null;
  let world: WorldHandle;
  let time: () => number;
  let unmount: () => void;
  let choose: (id: string) => void;
  let chosen: string;
  let standalone: boolean;
  /** The page keeps the stop. */
  function Page() {
    const page = useRef<Node>(null);
    const [focusedId, setFocusedId] = useState(memories[0]!.id);
    choose = setFocusedId;
    useLayoutEffect(() => {
      // What three has on them.
      for (const group of all(page.current!, 'group')) Object.assign(group, { position: new Vector3(), quaternion: new Quaternion(), scale: new Vector3() });
      // As in the browser, where a frame is drawn before React comes to the effects.
      draw();
    }, []);
    useEffect(() => { chosen = focusedId; });
    return createElement('page', { ref: page }, createElement(GlobeScene, { ...props, standalone, focusedId }));
  }

  const deaf = { addEventListener: () => {}, removeEventListener: () => {} };
  const gl = {
    xr: { getSession: () => session, getReferenceSpace: () => view.space },
    domElement: { ...deaf, style: {} }, setClearAlpha: () => {},
  };
  /** One frame of the scene's arrival, or of another part of it, with what the headset says in a session. */
  const draw = (order = -101, camera?: PerspectiveCamera) => (view.frames.get(order) as Frame)(
    { gl, camera }, 0.016, session ? { getViewerPose: () => head && { transform: head } } : undefined);
  const now = () => numbers(world.transform);
  const wear = (degrees: number) => {
    session = { visibilityState: 'visible', inputSources: [] };
    head = { position: SEAT, orientation: facing(degrees) };
  };
  const putOn = (degrees: number) => { wear(degrees); draw(); };
  const takeOff = () => { session = null; draw(); };
  const ahead = (degrees: number) => new Vector3(0, -0.08, -1.15).applyQuaternion(facing(degrees)).add(SEAT);
  const open = () => {
    ({ unmount } = mount(createElement(Page)));
    ({ world, time } = (window as unknown as { __atlasXR: { world: WorldHandle; time: () => number } }).__atlasXR);
  };

  beforeEach(() => {
    session = head = null;
    standalone = false;
    onPlaying.mockClear();
    vi.stubGlobal('window', { ...deaf, innerWidth: 1280, innerHeight: 720, location: { search: '' } });
    Object.assign(view.three, { gl, camera: {}, size: { width: 1280, height: 720 } });
    open();
  });
  afterEach(() => { unmount(); vi.unstubAllGlobals(); });

  it('at first, before anything can be pressed, so that a journey sets off from there', () => {
    controls.current!.togglePlayback();
    expect(world.flight!.legs[0]!.from.position).toEqual(HOME.centre);
    draw();
    expect(world.flight).not.toBeNull();
    expect(onPlaying.mock.calls).toEqual([[true]]);
  });

  it('once at first, turned to the stop, and then it is in the hands of the page', () => {
    expect(world.transform.position).toEqual(HOME.centre);
    expect(viewAnchor(world.transform, HOME.head).lon).toBeCloseTo(LISBON.lon, 0);
    world.transform.position.x += 0.2;
    const pulled = now();
    draw();
    expect(now()).toEqual(pulled);
  });

  it('not for another stop that is chosen there, which the next session then leaves in front', async () => {
    world.transform.position.x += 0.2;
    const pulled = now();
    choose(memories[1]!.id);
    await vi.waitFor(() => expect(chosen).toBe(memories[1]!.id));
    expect(now()).toEqual(pulled);
    putOn(120);
    takeOff();
    expect(world.transform.position).toEqual(HOME.centre);
    expect(viewAnchor(world.transform, HOME.head).lon).toBeCloseTo(TOKYO.lon, 0);
  });

  it.each([0, 120, 180, -90])('after a session that faced %i degrees, in which it stayed where the person first was', (degrees) => {
    const first = now();
    putOn(degrees);
    expect(world.transform.position.distanceTo(ahead(degrees))).toBeLessThan(1e-9);
    const theirs = now();
    head!.orientation = facing(degrees + 50);
    draw();
    expect(now()).toEqual(theirs);
    takeOff();
    expect(now()).toEqual(first);
  });

  it('not for somebody who is in a session already when the page opens', () => {
    const first = now();
    unmount();
    wear(120);
    open();
    expect(world.transform.position.distanceTo(ahead(120))).toBeLessThan(1e-9);
    takeOff();
    expect(now()).toEqual(first);
  });

  it('keeps the selected city and instant in view on entry, a room reset and re-entry', () => {
    const then = time();
    controls.current!.travel(memories[0]!);
    copyWorldTransform(world.flight!.legs.at(-1)!.to, world.transform);
    world.flight = null;
    const point = geodeticToEarth(LISBON.lat, LISBON.lon, 0, new Vector3());
    const centred = (degrees: number) => {
      const pin = earthToPlayer(world.transform, point, new Vector3());
      const expected = new Vector3(0, -0.1, -1).applyQuaternion(facing(degrees)).add(SEAT);
      expect(pin.distanceTo(expected)).toBeLessThan(1e-6);
      expect(renderedRadius(world.transform)).toBeCloseTo(CITY_RADIUS);
      expect(time()).toBe(then);
    };
    putOn(120);
    centred(120);
    head!.orientation = facing(-45);
    view.space.dispatchEvent(new Event('reset'));
    draw();
    centred(-45);
    takeOff();
    putOn(32);
    centred(32);
    takeOff();
  });

  it('after each of several, and after one that ends as the headset moves the room', () => {
    const first = now();
    for (const degrees of [60, 200]) { putOn(degrees); takeOff(); expect(now()).toEqual(first); }
    putOn(120);
    const before = now();
    head!.orientation = facing(30);
    view.space.dispatchEvent(new Event('reset'));
    draw();
    expect(now()).not.toEqual(before);
    view.space.dispatchEvent(new Event('reset'));
    takeOff();
    expect(now()).toEqual(first);
  });

  it('not after a session that never knew where the head was', () => {
    world.transform.position.x += 0.2;
    const pulled = now();
    session = { visibilityState: 'visible', inputSources: [] };
    draw();
    takeOff();
    expect(now()).toEqual(pulled);
  });

  it('with a journey stopped where the end of the session found it', () => {
    putOn(120);
    controls.current!.togglePlayback();
    expect(onPlaying).toHaveBeenLastCalledWith(true);
    // It has arrived where all of the journey can be seen.
    world.flight = null;
    const then = time();
    takeOff();
    expect(onPlaying).toHaveBeenLastCalledWith(false);
    expect(time()).toBe(then);
    expect(world.transform.position).toEqual(HOME.centre);
    // And goes there again when it is played on the page.
    controls.current!.togglePlayback();
    expect(world.flight).not.toBeNull();
  });

  it.each([
    ['as close as the person came', false, 320],
    ['as the whole globe on the page of /headset/, which has words over it', true, HOME.radius],
  ])('%s', (_what, alone, radius) => {
    unmount();
    standalone = alone;
    open();
    putOn(120);
    left(120, 320, TOKYO, world.transform);
    takeOff();
    expect(renderedRadius(world.transform)).toBeCloseTo(radius);
    putOn(-90);
    expect(renderedRadius(world.transform)).toBeCloseTo(320);
  });

  it('within the range of the page’s own camera, which a session does not change', () => {
    const page = new PerspectiveCamera();
    page.position.copy(HOME.head);
    page.updateMatrixWorld();
    draw(-100, page);
    putOn(120);
    controls.current!.travel(memories[0]!);
    copyWorldTransform(world.flight!.legs.at(-1)!.to, world.transform);
    world.flight = null;
    draw(-100, new PerspectiveCamera());
    takeOff();
    draw(-100, page);
    expect(page.far).toBeCloseTo(depthRange(world.transform, HOME.head).far);
  });

  it('without the rest of a flight that was for the person in VR', () => {
    const first = now();
    putOn(120);
    controls.current!.travel(memories[1]!);
    takeOff();
    expect(world.flight).toBeNull();
    expect(now()).toEqual(first);
  });

  it('and what is chosen on the page then comes to the page', () => {
    putOn(120);
    takeOff();
    // From the page's own camera, as the next frame reads it.
    world.head.copy(HOME.head);
    controls.current!.travel(memories[1]!);
    const { to } = world.flight!.legs.at(-1)!;
    const at = earthToPlayer(to, geodeticToEarth(TOKYO.lat, TOKYO.lon, 0, new Vector3()), new Vector3());
    expect(at.distanceTo(new Vector3(0, 1.5, -1))).toBeLessThan(1e-6);
    controls.current!.reset();
    expect(world.transform.position.distanceTo(HOME.centre)).toBeLessThan(1e-9);
  });
});
