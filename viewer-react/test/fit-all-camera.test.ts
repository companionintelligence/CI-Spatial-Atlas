import { describe, expect, it, vi } from 'vitest';
import * as Cesium from 'cesium';
import { fitAllCamera } from '../src/renderers/fitAllCamera.js';

function cameraIn(mode: Cesium.SceneMode, width = 450, height = 800) {
  const flyTo = vi.fn();
  const flyToBoundingSphere = vi.fn();
  const cancelFlight = vi.fn();
  const requestRender = vi.fn();
  const scene = {
    mode,
    globe: { ellipsoid: Cesium.Ellipsoid.WGS84 },
    canvas: { clientWidth: width, clientHeight: height },
    completeMorph: vi.fn(() => { scene.mode = Cesium.SceneMode.SCENE2D; }),
    requestRender,
  };
  const viewer = {
    camera: { flyTo, flyToBoundingSphere, cancelFlight, frustum: {} },
    scene,
    isDestroyed: () => false,
  } as unknown as Cesium.Viewer;
  return { viewer, scene, flyTo, flyToBoundingSphere, cancelFlight, requestRender };
}

describe('fit all located story points', () => {
  const places = [
    Cesium.Cartesian3.fromDegrees(-21.9426, 64.1466),
    Cesium.Cartesian3.fromDegrees(-0.187, 5.6037),
    Cesium.Cartesian3.fromDegrees(103.8198, 1.3521),
  ];

  it('uses a native rectangle for a flat map instead of a 3D sphere offset', () => {
    const { viewer, flyTo, flyToBoundingSphere, cancelFlight, requestRender } = cameraIn(Cesium.SceneMode.SCENE2D);
    fitAllCamera(viewer, places, false);
    expect(cancelFlight).toHaveBeenCalledOnce();
    expect(flyToBoundingSphere).not.toHaveBeenCalled();
    const bounds = flyTo.mock.lastCall?.[0].destination as Cesium.Rectangle;
    expect(bounds).toBeInstanceOf(Cesium.Rectangle);
    expect(Cesium.Math.toDegrees(Cesium.Rectangle.center(bounds).latitude)).toBeCloseTo(0);
    expect(Cesium.Math.toDegrees(bounds.north - bounds.south)).toBeGreaterThan(64.1466 - 1.3521);
    expect(Cesium.Math.toDegrees(Cesium.Rectangle.computeWidth(bounds))).toBeGreaterThan(103.8198 + 21.9426);
    expect(flyTo.mock.lastCall?.[0].duration).toBe(1.6);
    expect(requestRender).toHaveBeenCalledOnce();
  });

  it('uses it on the flat map with height too, where a sphere showed a part of the places only', () => {
    const flat = cameraIn(Cesium.SceneMode.SCENE2D), high = cameraIn(Cesium.SceneMode.COLUMBUS_VIEW);
    for (const { viewer } of [flat, high]) fitAllCamera(viewer, places, false);
    expect(high.flyToBoundingSphere).not.toHaveBeenCalled();
    expect(high.flyTo.mock.lastCall?.[0]).toEqual(flat.flyTo.mock.lastCall?.[0]);
  });

  it('keeps the shortest arc for places across the date line', () => {
    const { viewer, flyTo } = cameraIn(Cesium.SceneMode.SCENE2D);
    fitAllCamera(viewer, [Cesium.Cartesian3.fromDegrees(179, 10), Cesium.Cartesian3.fromDegrees(-179, 12)], true);
    const bounds = flyTo.mock.lastCall?.[0].destination as Cesium.Rectangle;
    expect(Cesium.Math.toDegrees(Cesium.Rectangle.computeWidth(bounds))).toBeCloseTo(2.16);
    expect(flyTo.mock.lastCall?.[0].duration).toBe(0);
  });

  it('opens a usable map around one located moment', () => {
    const { viewer, flyTo } = cameraIn(Cesium.SceneMode.SCENE2D);
    fitAllCamera(viewer, [Cesium.Cartesian3.fromDegrees(-0.187, 5.6037)], false);
    const bounds = flyTo.mock.lastCall?.[0].destination as Cesium.Rectangle;
    // About 14 km from side to side, not a whole region.
    expect(Cesium.Math.toDegrees(Cesium.Rectangle.computeWidth(bounds))).toBeCloseTo(0.13, 2);
    expect(bounds.north - bounds.south).toBeGreaterThan(0);
  });

  it('keeps a regional desktop route inside the viewport after adding margins', () => {
    const { viewer, flyTo } = cameraIn(Cesium.SceneMode.SCENE2D, 1600, 900);
    fitAllCamera(viewer, places, false);
    const bounds = flyTo.mock.lastCall?.[0].destination as Cesium.Rectangle;
    const centre = Cesium.Math.toDegrees(Cesium.Rectangle.center(bounds).latitude);
    expect(centre).toBeGreaterThan(25);
    expect(centre).toBeLessThan(36);
    expect(Cesium.Math.toDegrees(bounds.north)).toBeGreaterThan(73);
    const halfVisible = Cesium.Math.toDegrees(Cesium.Rectangle.computeWidth(bounds)) * 900 / 1600 / 2;
    expect(centre + halfVisible).toBeGreaterThan(64.1466);
    expect(centre - halfVisible).toBeLessThan(1.3521);
  });

  it('completes a morph before choosing the framing projection', () => {
    const { viewer, scene, flyTo, flyToBoundingSphere } = cameraIn(Cesium.SceneMode.MORPHING);
    fitAllCamera(viewer, places, false);
    expect(scene.completeMorph).toHaveBeenCalledOnce();
    expect(flyTo).toHaveBeenCalledOnce();
    expect(flyToBoundingSphere).not.toHaveBeenCalled();
  });

  /** Where a sphere of this size fills the shorter side of the stand-in's screen. */
  const filled = (sphere: Cesium.BoundingSphere) => sphere.radius / Math.tan(Math.PI / 6);

  it('fits all globe points to a portrait frustum from above', () => {
    const { viewer, flyTo, flyToBoundingSphere } = cameraIn(Cesium.SceneMode.SCENE3D);
    fitAllCamera(viewer, places, false);
    expect(flyTo).not.toHaveBeenCalled();
    expect(flyToBoundingSphere).toHaveBeenCalledOnce();
    const [sphere, options] = flyToBoundingSphere.mock.lastCall as [Cesium.BoundingSphere, {
      duration: number;
      offset: Cesium.HeadingPitchRange;
    }];
    expect(sphere).toBeInstanceOf(Cesium.BoundingSphere);
    expect(options.offset.pitch).toBe(-Math.PI / 2);
    expect(options.offset.range / filled(sphere)).toBeCloseTo(1.1);
    expect(options.duration).toBe(1.6);
  });

  it('keeps the angled globe view while fitting a desktop frustum', () => {
    const { viewer, flyToBoundingSphere } = cameraIn(Cesium.SceneMode.SCENE3D, 1440, 900);
    fitAllCamera(viewer, places, true);
    const [sphere, options] = flyToBoundingSphere.mock.lastCall as [Cesium.BoundingSphere, {
      duration: number;
      offset: Cesium.HeadingPitchRange;
    }];
    expect(options.offset.pitch).toBe(-Math.PI / 3);
    expect(options.offset.range / filled(sphere)).toBeCloseTo(1.1);
    expect(options.duration).toBe(0);
  });

  it('stays near a single place and a short walk, as far as the map has to be from a wide screen', () => {
    const range = (points: Cesium.Cartesian3[], width = 450) => {
      const { viewer, flyToBoundingSphere } = cameraIn(Cesium.SceneMode.SCENE3D, width, 800);
      fitAllCamera(viewer, points, false);
      return (flyToBoundingSphere.mock.lastCall as [Cesium.BoundingSphere, { offset: Cesium.HeadingPitchRange }])[1].offset.range;
    };
    const walk = [Cesium.Cartesian3.fromDegrees(7.7, 46), Cesium.Cartesian3.fromDegrees(7.75, 46.03)];
    expect(range([places[0]])).toBe(12_000);
    expect(range(walk)).toBe(12_000);
    expect(range(walk, 2560)).toBeCloseTo(16_384);
    expect(range([walk[0], Cesium.Cartesian3.fromDegrees(8.1, 46.2)])).toBeGreaterThan(30_000);
  });

  it.each([[1440, 900, 0.72], [390, 844, 0.84]])(
    'frames the Earth disc with room for playback at %i × %i', (width, height, fraction) => {
      const { viewer, flyTo } = cameraIn(Cesium.SceneMode.SCENE3D, width, height);
      const frustum = new Cesium.PerspectiveFrustum({ fov: Math.PI / 3, aspectRatio: width / height });
      viewer.camera.frustum = frustum;
      fitAllCamera(viewer, places, true);
      const eye = flyTo.mock.lastCall?.[0].destination;
      const angle = Math.asin(Cesium.Ellipsoid.WGS84.maximumRadius / Cesium.Cartesian3.magnitude(eye));
      const diameter = height * Math.tan(angle) / Math.tan(frustum.fovy / 2);
      expect(diameter).toBeCloseTo(Math.min(width, height) * fraction, 1);
      // All sample markers must be on the camera-facing side of the limb.
      for (const p of places) expect(Cesium.Cartesian3.dot(p, eye)).toBeGreaterThan(Cesium.Cartesian3.magnitudeSquared(p));
    },
  );
});
