import { Cartesian3, Color, Viewer } from 'cesium';
import { offlineImagery } from '../renderers/basemaps.js';
import type { Observation } from './review.js';

/** A transient layer. Never send room coordinates to a search, weather or remote tile provider. */
export async function roomGlobe(host: HTMLElement, point: NonNullable<Observation['earth']>, signal: AbortSignal) {
  if (signal.aborted) return;
  const viewer = new Viewer(host, {
    baseLayer: false, baseLayerPicker: false, geocoder: false, timeline: false,
    animation: false, infoBox: false, selectionIndicator: false, navigationHelpButton: false,
    fullscreenButton: false, sceneModePicker: false, homeButton: false, requestRenderMode: true,
  });
  signal.addEventListener('abort', () => viewer.destroy(), { once: true });
  viewer.entities.add({
    position: Cartesian3.fromDegrees(point.lng, point.lat),
    point: { pixelSize: 12, color: Color.AQUAMARINE, outlineColor: Color.BLACK, outlineWidth: 2, disableDepthTestDistance: Infinity },
  });
  viewer.camera.setView({ destination: Cartesian3.fromDegrees(point.lng, point.lat, 2_000_000) });
  const layer = await offlineImagery(viewer.scene.maximumCubeMapSize);
  if (signal.aborted) return;
  viewer.imageryLayers.addImageryProvider(layer);
  viewer.scene.requestRender();
}
