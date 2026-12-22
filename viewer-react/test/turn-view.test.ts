import * as Cesium from 'cesium';
import { describe, expect, it, vi } from 'vitest';
import { northUp, tiltView } from '../src/renderers/turnView.js';

/** The camera of Cesium itself, over a globe that is not drawn. */
function viewerIn(mode: Cesium.SceneMode, lat: number, lon: number, view: Cesium.HeadingPitchRange) {
  const scene = {
    mode,
    canvas: { clientWidth: 1200, clientHeight: 800 },
    drawingBufferWidth: 1200,
    drawingBufferHeight: 800,
    ellipsoid: Cesium.Ellipsoid.WGS84,
    mapProjection: new Cesium.GeographicProjection(),
    globe: { show: true, ellipsoid: Cesium.Ellipsoid.WGS84, pick: () => undefined },
    requestRender: vi.fn(),
  };
  const camera = new Cesium.Camera(scene as unknown as Cesium.Scene);
  (camera.frustum as Cesium.PerspectiveFrustum).aspectRatio = 1.5;
  (camera as unknown as { update(mode: Cesium.SceneMode): void }).update(mode);
  camera.lookAt(Cesium.Cartesian3.fromDegrees(lon, lat), view);
  camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
  const viewer = { isDestroyed: () => false, camera, scene } as unknown as Cesium.Viewer;
  /** What the middle of the screen shows, and from where. */
  const look = () => {
    const middle = camera.pickEllipsoid(new Cesium.Cartesian2(600, 400), Cesium.Ellipsoid.WGS84);
    const at = middle && Cesium.Cartographic.fromCartesian(middle);
    return {
      lat: at && Cesium.Math.toDegrees(at.latitude), lon: at && Cesium.Math.toDegrees(at.longitude),
      height: camera.positionCartographic.height,
      heading: Cesium.Math.toDegrees(Cesium.Math.negativePiToPi(camera.heading)), pitch: Cesium.Math.toDegrees(camera.pitch),
    };
  };
  return { viewer, look };
}
const { SCENE3D, COLUMBUS_VIEW } = Cesium.SceneMode;
const from = (heading: number, pitch: number, range: number) =>
  new Cesium.HeadingPitchRange(Cesium.Math.toRadians(heading), Cesium.Math.toRadians(pitch), range);

describe.each([['the globe', SCENE3D], ['the flat map with height', COLUMBUS_VIEW]])('on %s', (_name, mode) => {
  it('north goes up around the place in the middle', () => {
    const { viewer, look } = viewerIn(mode, 37.8106, -122.4771, from(130, -40, 5_000));
    const before = look();
    expect(before).toMatchObject({ lat: expect.closeTo(37.8106, 3), lon: expect.closeTo(-122.4771, 3), heading: expect.closeTo(130, 0) });
    northUp(viewer);
    expect(look()).toMatchObject({
      lat: expect.closeTo(37.8106, 3), lon: expect.closeTo(-122.4771, 3),
      height: expect.closeTo(before.height, -1), heading: expect.closeTo(0, 1), pitch: expect.closeTo(-40, 0),
    });
  });

  it('a view from above tilts around the place in the middle, and back', () => {
    const { viewer, look } = viewerIn(mode, 37.8106, -122.4771, from(0, -90, 5_000));
    tiltView(viewer, true);
    expect(look()).toMatchObject({
      lat: expect.closeTo(37.8106, 3), lon: expect.closeTo(-122.4771, 3),
      height: expect.closeTo(5_000 * Math.SQRT1_2, -1), pitch: expect.closeTo(-45, 0),
    });
    tiltView(viewer, false);
    expect(look()).toMatchObject({
      lat: expect.closeTo(37.8106, 3), lon: expect.closeTo(-122.4771, 3),
      height: expect.closeTo(5_000, -1), pitch: expect.closeTo(-90, 0),
    });
  });
});

it('looks north from where it is when the middle of the flat map is the sky', () => {
  const { viewer, look } = viewerIn(COLUMBUS_VIEW, 37.8106, -122.4771, from(130, -40, 5_000));
  viewer.camera.setView({
    destination: Cesium.Cartesian3.fromDegrees(-122.4771, 37.8106, 3_000),
    orientation: { heading: 2, pitch: Cesium.Math.toRadians(10), roll: 0 },
  });
  northUp(viewer);
  const { longitude, latitude, height } = viewer.camera.positionCartographic;
  expect(Cesium.Math.toDegrees(longitude)).toBeCloseTo(-122.4771, 3);
  expect(Cesium.Math.toDegrees(latitude)).toBeCloseTo(37.8106, 3);
  expect(height).toBeCloseTo(3_000, -1);
  expect(look()).toMatchObject({ heading: expect.closeTo(0, 1), pitch: expect.closeTo(10, 0) });
});
