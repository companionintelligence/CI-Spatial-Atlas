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
    camera: { flyTo, flyToBoundingSphere, cancelFlight },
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
    expect(Cesium.Rectangle.computeWidth(bounds)).toBeGreaterThan(0);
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
    expect(options.offset.range).toBe(0);
    expect(options.duration).toBe(1.6);
  });

  it('keeps the angled globe view while fitting a desktop frustum', () => {
    const { viewer, flyToBoundingSphere } = cameraIn(Cesium.SceneMode.SCENE3D, 1440, 900);
    fitAllCamera(viewer, places, true);
    const [, options] = flyToBoundingSphere.mock.lastCall as [Cesium.BoundingSphere, {
      duration: number;
      offset: Cesium.HeadingPitchRange;
    }];
    expect(options.offset.pitch).toBe(-Math.PI / 3);
    expect(options.offset.range).toBe(0);
    expect(options.duration).toBe(0);
  });

  it('keeps a usable distance from a single 3D place', () => {
    const { viewer, flyToBoundingSphere } = cameraIn(Cesium.SceneMode.SCENE3D);
    fitAllCamera(viewer, [places[0]], false);
    const [, options] = flyToBoundingSphere.mock.lastCall as [Cesium.BoundingSphere, {
      offset: Cesium.HeadingPitchRange;
    }];
    expect(options.offset.range).toBe(35_000);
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
