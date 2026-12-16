import { describe, expect, it, vi } from 'vitest';
import * as Cesium from 'cesium';
import { captureProjectionView, frameProjection } from '../src/renderers/CesiumStoryViewer.js';

function viewerWithView(rectangle: Cesium.Rectangle, picked: Cesium.Cartesian3 | null = null) {
  const setView = vi.fn();
  const lookAt = vi.fn();
  const lookAtTransform = vi.fn();
  const requestRender = vi.fn();
  const camera = {
    computeViewRectangle: () => rectangle,
    pickEllipsoid: () => picked,
    positionCartographic: { height: 1_800_000 },
    setView,
    lookAt,
    lookAtTransform,
  };
  const scene = {
    mode: Cesium.SceneMode.SCENE3D,
    globe: { ellipsoid: Cesium.Ellipsoid.WGS84 },
    canvas: { clientWidth: 1200, clientHeight: 900 },
    requestRender,
  };
  return { viewer: { camera, scene } as unknown as Cesium.Viewer, setView, lookAt, lookAtTransform, requestRender };
}

describe('projection framing', () => {
  it('keeps the selected city when a desktop world view changes projection', () => {
    const { viewer } = viewerWithView(Cesium.Rectangle.fromDegrees(-180, -80, 180, 80));
    const view = captureProjectionView(viewer, { lat: 5.6037, lon: -0.187 }, false);
    expect(view.lat).toBeCloseTo(5.6037);
    expect(view.lon).toBeCloseTo(-0.187);
    expect(view.spanMetres).toBe(6_000_000);
  });

  it('keeps a close camera centre and scale instead of forcing the selected pin', () => {
    const { viewer } = viewerWithView(Cesium.Rectangle.fromDegrees(-1, 4.5, 1, 6.5));
    const view = captureProjectionView(viewer, { lat: 20, lon: 20 }, false);
    expect(view.lat).toBeCloseTo(5.5);
    expect(view.lon).toBeCloseTo(0);
    expect(view.spanMetres).toBeGreaterThan(200_000);
    expect(view.spanMetres).toBeLessThan(250_000);
  });

  it('uses the ground under the reticle in a tilted view, not the rectangle midpoint', () => {
    const { viewer } = viewerWithView(
      Cesium.Rectangle.fromDegrees(-12, -1, 12, 16),
      Cesium.Cartesian3.fromDegrees(-0.187, 5.6037),
    );
    const view = captureProjectionView(viewer, { lat: 20, lon: 20 }, false);
    expect(view.lat).toBeCloseTo(5.6037);
    expect(view.lon).toBeCloseTo(-0.187);
  });

  it('frames the same place in 2D, 2.5D, and 3D after each morph', () => {
    const { viewer, setView, lookAt, lookAtTransform, requestRender } = viewerWithView(Cesium.Rectangle.fromDegrees(-1, 4.5, 1, 6.5));
    const view = { lat: 5.6037, lon: -0.187, spanMetres: 1_500_000 };
    frameProjection(viewer, Cesium.SceneMode.SCENE2D, view);
    const rectangle = setView.mock.lastCall?.[0].destination as Cesium.Rectangle;
    const centre = Cesium.Rectangle.center(rectangle);
    expect(Cesium.Math.toDegrees(centre.latitude)).toBeCloseTo(view.lat);
    expect(Cesium.Math.toDegrees(centre.longitude)).toBeCloseTo(view.lon);
    expect(rectangle.north - rectangle.south).toBeLessThan(0.3);

    frameProjection(viewer, Cesium.SceneMode.COLUMBUS_VIEW, view);
    const target = Cesium.Cartographic.fromCartesian(lookAt.mock.lastCall?.[0] as Cesium.Cartesian3);
    const offset = lookAt.mock.lastCall?.[1] as Cesium.HeadingPitchRange;
    expect(Cesium.Math.toDegrees(target.latitude)).toBeCloseTo(view.lat);
    expect(Cesium.Math.toDegrees(target.longitude)).toBeCloseTo(view.lon);
    expect(offset.pitch).toBeCloseTo(-Math.PI / 3);
    expect(offset.range).toBeCloseTo(view.spanMetres * 1.05);
    expect(lookAtTransform).toHaveBeenCalledWith(Cesium.Matrix4.IDENTITY);

    frameProjection(viewer, Cesium.SceneMode.SCENE3D, view);
    const destination = setView.mock.lastCall?.[0].destination as Cesium.Cartesian3;
    const position = Cesium.Cartographic.fromCartesian(destination);
    expect(Cesium.Math.toDegrees(position.latitude)).toBeCloseTo(view.lat);
    expect(Cesium.Math.toDegrees(position.longitude)).toBeCloseTo(view.lon);
    expect(position.height).toBeCloseTo(view.spanMetres * 0.9, -3);
    expect(requestRender).toHaveBeenCalledTimes(3);
  });
});
