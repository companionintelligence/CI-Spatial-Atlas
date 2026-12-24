import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Cesium from 'cesium';
import { fitAllCamera, watchBars } from '../src/renderers/fitAllCamera.js';
import type { Box } from '../src/ui/cardPlace.js';

const { SCENE2D, SCENE3D, COLUMBUS_VIEW, MORPHING } = Cesium.SceneMode;
const at = (lon: number, lat: number) => Cesium.Cartesian3.fromDegrees(lon, lat);
const box = (left: number, top: number, right: number, bottom: number): Box => ({ left, top, right, bottom });
const fit = (viewer: Cesium.Viewer, places: Cesium.Cartesian3[], still: boolean, over?: readonly Box[], here?: Cesium.Cartesian3) =>
  fitAllCamera(viewer, { places, here }, still, over);

/** Cesium's own camera, in a window of this size without a map in it. */
function windowOf(mode: Cesium.SceneMode, width = 450, height = 800) {
  const scene = {
    mode,
    mapMode2D: Cesium.MapMode2D.INFINITE_SCROLL,
    mapProjection: new Cesium.GeographicProjection(),
    globe: { ellipsoid: Cesium.Ellipsoid.WGS84 },
    canvas: { clientWidth: width, clientHeight: height },
    drawingBufferWidth: width,
    drawingBufferHeight: height,
    tweens: new Cesium.TweenCollection(),
    screenSpaceCameraController: { minimumZoomDistance: 1, maximumZoomDistance: Infinity },
    completeMorph: vi.fn(() => { scene.mode = SCENE2D; }),
    requestRender: vi.fn(),
  };
  const camera = new Cesium.Camera(scene as unknown as Cesium.Scene);
  const frustum = camera.frustum as Cesium.PerspectiveFrustum;
  frustum.fov = Math.PI / 3;
  frustum.aspectRatio = width / height;
  if (mode === SCENE2D) {
    const flat = new Cesium.OrthographicOffCenterFrustum();
    Object.assign(flat, { near: 1, far: 5e8, right: 1e7, left: -1e7, top: 1e7 * height / width, bottom: -1e7 * height / width });
    camera.frustum = flat;
  }
  (camera as unknown as { update(mode: Cesium.SceneMode): void }).update(mode);
  const flyTo = vi.spyOn(camera, 'flyTo');
  const cancelFlight = vi.spyOn(camera, 'cancelFlight');
  const viewer = { camera, scene, canvas: scene.canvas, isDestroyed: () => false } as unknown as Cesium.Viewer;
  return { viewer, scene, camera, flyTo, cancelFlight };
}

/** Where the window shows a place, in pixels from its top left corner. */
function pixel({ scene, camera }: ReturnType<typeof windowOf>, place: Cesium.Cartesian3): [number, number] {
  const { clientWidth: width, clientHeight: height } = scene.canvas;
  const toWindow = (right: number, up: number): [number, number] => [(1 + right) * width / 2, (1 - up) * height / 2];
  if (scene.mode === SCENE3D) {
    const { fovy, aspectRatio } = camera.frustum as Cesium.PerspectiveFrustum;
    const from = Cesium.Cartesian3.subtract(place, camera.positionWC, new Cesium.Cartesian3());
    const far = Cesium.Cartesian3.dot(from, camera.directionWC) * Math.tan(fovy! / 2);
    return toWindow(Cesium.Cartesian3.dot(from, camera.rightWC) / far / aspectRatio!, Cesium.Cartesian3.dot(from, camera.upWC) / far);
  }
  const { x, y } = scene.mapProjection.project(Cesium.Cartographic.fromCartesian(place));
  const { x: centre, y: middle, z } = camera.position;
  const around = 2 * Math.PI * Cesium.Ellipsoid.WGS84.maximumRadius;
  const aside = Math.abs(x - centre) > around / 2 && scene.mode === SCENE2D ? x - centre - Math.sign(x - centre) * around : x - centre;
  const { right, top } = scene.mode === SCENE2D ? camera.frustum as Cesium.OrthographicOffCenterFrustum : {
    right: z * Math.tan((camera.frustum as Cesium.PerspectiveFrustum).fovy! / 2) * width / height,
    top: z * Math.tan((camera.frustum as Cesium.PerspectiveFrustum).fovy! / 2),
  };
  return toWindow(aside / right!, (y - middle) / top!);
}

const world = [at(-21.9426, 64.1466), at(-0.187, 5.6037), at(103.8198, 1.3521)];
const routes = {
  southward: [at(-122.5, 37.8), at(-121.9, 36.6), at(-120.8, 35.3), at(-118.3, 34)],
  eastward: [at(-9.1, 38.7), at(2.17, 41.4), at(12.5, 41.9), at(23.7, 38)],
  'from Norway to Kenya': [at(25.8, 71.2), at(12.5, 41.9), at(31.2, 30), at(36.8, -1.3)],
  'over the date line': [at(172.6, -43.5), at(178.4, -18.1), at(-171.8, -13.8), at(-149.6, -17.5)],
  'in one city': [at(2.2945, 48.8584), at(2.3431, 48.8867), at(2.3499, 48.853)],
};
/** The menu, the title and the bars of windows of three shapes, as measured in the app. */
const screens = {
  'a laptop': { width: 1280, height: 800, over: [
    box(38, 22, 1242, 72), box(38, 475, 216, 656), box(1091, 579, 1242, 622), box(686, 626, 1242, 680), box(38, 694, 1242, 774)] },
  'a phone': { width: 411, height: 731, over: [
    box(10, 10, 401, 60), box(18, 76, 185, 165), box(277, 79, 397, 123), box(307, 416, 367, 522), box(37, 529, 368, 579), box(18, 587, 393, 683)] },
  'a phone on its side': { width: 844, height: 390, over: [
    box(10, 10, 834, 60), box(18, 76, 215, 202), box(651, 164, 828, 220), box(558, 226, 828, 276), box(26, 284, 818, 364)] },
};

describe('fit all places', () => {
  const views = Object.entries(screens).flatMap(([screen, size]) => Object.entries(routes).flatMap(([route, places]) =>
    ([['3D', SCENE3D], ['2D', SCENE2D], ['2.5D', COLUMBUS_VIEW]] as const).map(([name, mode]) =>
      ({ screen, route, name, mode, places, ...size }))))
    // The map with height ends at the date line.
    .filter(({ mode, route }) => mode !== COLUMBUS_VIEW || route !== 'over the date line');

  it.each(views)('shows a route $route in $name on $screen, with no place under a bar', ({ mode, places, width, height, over }) => {
    const map = windowOf(mode, width, height);
    fit(map.viewer, places, true, over);
    const pixels = places.map((place) => pixel(map, place));
    for (const [x, y] of pixels) {
      expect(x).toBeGreaterThan(30);
      expect(x).toBeLessThan(width - 30);
      expect(over.filter((b) => x > b.left - 20 && x < b.right + 20 && y > b.top - 20 && y < b.bottom + 20)).toEqual([]);
    }
    // And not from farther away than it has to be: one direction is filled, but for the room around the pins.
    // A city has to be seen from where its map is clear.
    const spread = (axis: 0 | 1) => Math.max(...pixels.map((p) => p[axis])) - Math.min(...pixels.map((p) => p[axis]));
    expect(Math.max(spread(0) / width, spread(1) / height)).toBeGreaterThan(places === routes['in one city'] ? 0.2 : 0.4);
  });

  it.each([
    ['on both sides of the date line, where the map with height ends', COLUMBUS_VIEW, routes['over the date line']],
    ['at a pole, on the flat map', SCENE2D, [at(0, -90), at(166.7, -77.8)]],
    ['at a pole, on the map with height', COLUMBUS_VIEW, [at(0, -90), at(166.7, -77.8)]],
  ] as const)('keeps places in the window that lie %s', (_, mode, places) => {
    // A map with a long title has its room in the upper half of a wide window.
    const title = { ...screens['a laptop'], over: [...screens['a laptop'].over, box(38, 405, 403, 656)] };
    for (const { width, height, over } of [title, ...Object.values(screens)]) {
      const map = windowOf(mode, width, height);
      fit(map.viewer, [...places], true, over);
      for (const [x, y] of places.map((place) => pixel(map, place))) {
        expect(x > 0 && x < width && y > 0 && y < height, `${x}, ${y}`).toBe(true);
      }
    }
  });

  it('looks north, straight down on an upright screen and at an angle on a wide one', () => {
    const upright = windowOf(SCENE3D, 411, 731), wide = windowOf(SCENE3D, 1280, 800);
    for (const { viewer } of [upright, wide]) fit(viewer, routes.southward, true, []);
    expect(upright.camera.pitch).toBeCloseTo(-Math.PI / 2, 4);
    const up = Cesium.Cartesian3.normalize(
      Cesium.BoundingSphere.fromPoints(routes.southward).center, new Cesium.Cartesian3());
    expect(Cesium.Math.toDegrees(Math.asin(-Cesium.Cartesian3.dot(wide.camera.directionWC, up)))).toBeCloseTo(60, 0);
    // On the northern half of Earth, somebody who looks north has the pole at the upper side.
    for (const { camera } of [upright, wide]) expect(camera.upWC.z).toBeGreaterThan(0.5);
  });

  it('has both of two far places in the window, and none behind the Earth', () => {
    const reykjavik = at(-21.9, 64.1), tokyo = at(139.7, 35.7), anchorage = at(-149.9, 61.2), london = at(-0.1, 51.5), rome = at(12.5, 41.9);
    const windows = [
      { width: 1180, height: 820, over: [] }, { width: 620, height: 600, over: [] }, screens['a phone'],
      // Embedded maps, with the bars of the map and of the time.
      { width: 800, height: 600, over: [box(493, 430, 790, 480), box(26, 494, 774, 574)] },
      { width: 360, height: 640, over: [box(53, 470, 350, 520), box(12, 534, 348, 614)] },
    ];
    for (const { width, height, over } of windows) for (const places of [[reykjavik, tokyo], [anchorage, london], [anchorage, rome]]) {
      const map = windowOf(SCENE3D, width, height);
      fit(map.viewer, places, true, over);
      for (const place of places) {
        expect(Cesium.Cartesian3.dot(place, map.camera.positionWC)).toBeGreaterThan(Cesium.Cartesian3.magnitudeSquared(place));
        const [x, y] = pixel(map, place);
        expect(over.filter((b) => x > b.left && x < b.right && y > b.top && y < b.bottom)).toEqual([]);
        expect(x > 20 && x < width - 20 && y > 20 && y < height - 20, `${x}, ${y} in ${width} x ${height}`).toBe(true);
      }
    }
  });

  describe('around the Earth, which has no side that shows all of them', () => {
    const cities = {
      'San Francisco': at(-122.4, 37.8), 'New York': at(-74, 40.7), Reykjavik: at(-21.9, 64.1), Lisbon: at(-9.1, 38.7), Cairo: at(31.2, 30),
      Mumbai: at(72.8, 19.1), Singapore: at(103.8, 1.4), Tokyo: at(139.7, 35.7), Sydney: at(151.2, -33.9), Auckland: at(174.8, -36.8),
    };
    const places = Object.values(cities);
    /** The cities on the side that the camera sees, without its last ten degrees. */
    const seen = ({ camera }: ReturnType<typeof windowOf>) => {
      const eye = Cesium.Cartesian3.normalize(camera.positionWC, new Cesium.Cartesian3());
      return Object.entries(cities).filter(([, place]) => Cesium.Cartesian3.angleBetween(eye, place) < Cesium.Math.toRadians(58)).map(([name]) => name);
    };

    it('faces the stop on the time bar, and as many others with it as it can', () => {
      const map = windowOf(SCENE3D, 1280, 800);
      fit(map.viewer, places, true, [], cities['San Francisco']);
      expect(seen(map)).toEqual(['San Francisco', 'New York', 'Reykjavik', 'Lisbon']);
      fit(map.viewer, places, true, [], cities.Sydney);
      expect(seen(map)).toEqual(['Singapore', 'Tokyo', 'Sydney', 'Auckland']);
      // North is up, and neither pole in the middle.
      expect(Math.abs(Cesium.Math.toDegrees(map.camera.positionCartographic.latitude))).toBeLessThan(31);
      expect(map.camera.upWC.z).toBeGreaterThan(0.8);
    });

    it('shows both of two far places wherever one view can', () => {
      const pairs = [['Lisbon', 'Singapore'], ['Cairo', 'Tokyo'], ['New York', 'Tokyo'], ['San Francisco', 'Sydney'], ['Mumbai', 'Auckland']] as const;
      // The horizon is nearest in a square window.
      for (const [width, height] of [[1280, 800], [411, 731], [900, 900]] as const) {
        for (const pair of pairs) {
          for (const stop of pair) {
            const map = windowOf(SCENE3D, width, height);
            const both = pair.map((name) => cities[name]);
            fit(map.viewer, both, true, [], cities[stop]);
            const eye = map.camera.positionWC;
            // Before the horizon, seen from there.
            for (const place of both) expect(Cesium.Cartesian3.dot(place, eye), pair.join()).toBeGreaterThan(Cesium.Cartesian3.magnitudeSquared(place));
          }
        }
      }
    });

    it('stays near the stop where no view can show the other place', () => {
      const perth = at(115.9, -32), capeTown = at(18.4, -33.9);
      for (const [stop, other] of [[cities.Lisbon, cities.Sydney], [cities['New York'], perth], [cities['San Francisco'], capeTown]] as const) {
        const map = windowOf(SCENE3D, 1280, 800);
        fit(map.viewer, [stop, other], true, [], stop);
        expect(Cesium.Math.toDegrees(Cesium.Cartesian3.angleBetween(stop, map.camera.positionWC))).toBeLessThan(15);
      }
    });

    it('counts a town with a hundred photos once', () => {
      const map = windowOf(SCENE3D, 411, 731);
      const home = Array.from({ length: 100 }, (_, i) => at(-157.8 + i / 1000, 21.3));
      fit(map.viewer, [...home, ...places], true, [], cities['San Francisco']);
      expect(seen(map)).toContain('Lisbon');
    });
  });

  it('stays near a single place and a short walk, as far as the map has to be from a wide screen', () => {
    const range = (points: Cesium.Cartesian3[], width = 450) => {
      const map = windowOf(SCENE3D, width, 800);
      fit(map.viewer, points, true, []);
      const middle = Cesium.BoundingSphere.fromPoints(points).center;
      return Cesium.Cartesian3.distance(map.camera.positionWC, middle);
    };
    const walk = [at(7.7, 46), at(7.75, 46.03)];
    expect(range([world[0]!]) / 12_000).toBeCloseTo(1, 2);
    expect(range(walk) / 12_000).toBeCloseTo(1, 2);
    expect(range(walk, 2560) / 16_384).toBeCloseTo(1, 2);
    expect(range([walk[0]!, at(8.1, 46.2)])).toBeGreaterThan(30_000);
  });

  it('opens a usable flat map around one located moment', () => {
    const map = windowOf(SCENE2D);
    fit(map.viewer, [world[1]!], true, []);
    // About 14 km from side to side, not a whole region.
    expect((map.camera.frustum as Cesium.OrthographicOffCenterFrustum).right! * 2).toBeCloseTo(14_400, -2);
    expect(pixel(map, world[1]!)).toEqual([expect.closeTo(225, 0), expect.closeTo(400, 0)]);
  });

  it('takes the more central of two rooms that are as good, for a single place', () => {
    const { width, height, over } = screens['a phone'];
    const map = windowOf(SCENE3D, width, height);
    fit(map.viewer, [world[1]!], true, over);
    expect(pixel(map, world[1]!)[0]).toBeCloseTo(width / 2, 0);
  });

  it('shows the whole flat map at the most, with its middle in a tall window', () => {
    const tall = windowOf(SCENE2D, 411, 731), wide = windowOf(SCENE2D, 1600, 900);
    const { width, height, over } = screens['a phone'];
    for (const map of [tall, wide]) fit(map.viewer, [at(-170, 60), at(0, 10), at(170, -40)], true, []);
    const edge = Math.PI * Cesium.Ellipsoid.WGS84.maximumRadius;
    for (const { camera } of [tall, wide]) {
      expect((camera.frustum as Cesium.OrthographicOffCenterFrustum).right!).toBeLessThanOrEqual(edge * 1.0001);
    }
    // The whole map is lower than the tall window: no empty strip lies on one side only.
    expect(pixel(tall, at(0, 0))[1]).toBeCloseTo(731 / 2, 0);
    // The places come first.
    const phone = windowOf(SCENE2D, width, height);
    fit(phone.viewer, world, true, over);
    for (const place of world) expect(pixel(phone, place)[1]).toBeLessThan(416);
  });

  it('uses the whole window where the bars leave no room', () => {
    const map = windowOf(SCENE3D, 300, 200);
    fit(map.viewer, routes.southward, true, [box(0, 40, 300, 160)]);
    for (const place of routes.southward) {
      const [x, y] = pixel(map, place);
      expect(x > 0 && x < 300 && y > 0 && y < 200).toBe(true);
    }
  });

  it('flies there, or is there at once for somebody who asked for less motion', () => {
    for (const mode of [SCENE2D, SCENE3D, COLUMBUS_VIEW]) {
      for (const places of [routes.southward, world]) {
        const { viewer, scene, flyTo, cancelFlight } = windowOf(mode);
        flyTo.mockImplementation(() => {});
        fit(viewer, places, false, []);
        expect(flyTo.mock.lastCall?.[0].duration).toBe(1.6);
        fit(viewer, places, true, []);
        expect(flyTo.mock.lastCall?.[0].duration).toBe(0);
        expect(cancelFlight).toHaveBeenCalledTimes(2);
        expect(scene.requestRender).toHaveBeenCalledTimes(2);
      }
    }
  });

  it('completes a morph before choosing the framing projection', () => {
    const { viewer, scene, flyTo } = windowOf(SCENE3D);
    scene.mode = MORPHING;
    flyTo.mockImplementation(() => {});
    fit(viewer, world, false, []);
    expect(scene.completeMorph).toHaveBeenCalledOnce();
    expect(flyTo).toHaveBeenCalledOnce();
    // Straight down, as a flat map is seen.
    expect(flyTo.mock.lastCall?.[0].orientation).toBeUndefined();
  });

  it('leaves the camera alone without places, and after the map is gone', () => {
    const { viewer, flyTo } = windowOf(SCENE3D);
    fit(viewer, [], true);
    fit({ ...viewer, isDestroyed: () => true } as unknown as Cesium.Viewer, world, true);
    expect(flyTo).not.toHaveBeenCalled();
  });

  it.each([[1440, 900, 0.72], [390, 844, 0.84]])(
    'frames the Earth disc with room for playback at %i × %i', (width, height, fraction) => {
      const { viewer, camera } = windowOf(SCENE3D, width, height);
      fit(viewer, world, true, [], world[0]);
      const eye = camera.positionWC;
      const angle = Math.asin(Cesium.Ellipsoid.WGS84.maximumRadius / Cesium.Cartesian3.magnitude(eye));
      const diameter = height * Math.tan(angle) / Math.tan((camera.frustum as Cesium.PerspectiveFrustum).fovy! / 2);
      expect(diameter).toBeCloseTo(Math.min(width, height) * fraction, 1);
      // All sample markers must be on the camera-facing side of the limb.
      for (const p of world) expect(Cesium.Cartesian3.dot(p, eye)).toBeGreaterThan(Cesium.Cartesian3.magnitudeSquared(p));
    },
  );
});

describe('bars that grow after a fit', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('ask for another one, and bars that shrink do not', () => {
    let changed = () => {};
    const disconnect = vi.fn();
    vi.stubGlobal('MutationObserver', class {
      constructor(callback: () => void) { changed = callback; }
      observe() {}
      disconnect() { disconnect(); }
    });
    const heights: Record<string, string> = { '--atlas-credit-height': '26px', '--atlas-deck-height': '96px' };
    const app = { style: { getPropertyValue: (name: string) => heights[name] ?? '' }, querySelectorAll: () => [] };
    const { viewer, scene } = windowOf(SCENE3D);
    Object.assign(scene.canvas, { closest: () => app });
    const higher = vi.fn(() => fit(viewer, routes.southward, true));
    const credit = (pixels: number) => { heights['--atlas-credit-height'] = `${pixels}px`; changed(); };

    const stop = watchBars(viewer, higher);
    credit(48);
    // Nothing was fitted yet.
    expect(higher).not.toHaveBeenCalled();
    credit(26);
    fit(viewer, routes.southward, true);
    credit(48);
    expect(higher).toHaveBeenCalledTimes(1);
    for (const pixels of [26, 48, 26, 48]) credit(pixels);
    expect(higher).toHaveBeenCalledTimes(1);
    scene.mode = MORPHING;
    credit(70);
    expect(higher).toHaveBeenCalledTimes(1);
    scene.mode = SCENE3D;
    heights['--atlas-deck-height'] = '120px';
    changed();
    expect(higher).toHaveBeenCalledTimes(2);
    stop?.();
    expect(disconnect).toHaveBeenCalledOnce();
  });
});
