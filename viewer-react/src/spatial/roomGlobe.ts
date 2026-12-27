import { Cartesian3, Color, type EntityCollection, Viewer } from 'cesium';
import { offlineImagery } from '../renderers/basemaps.js';
import type { Observation } from './review.js';
import type { PublicLayer } from './publicLayer.js';

/** A local collection of public shapes. No labels or actions from file properties. */
export function addPublicContext(entities: EntityCollection, layer: PublicLayer) {
  for (const shape of layer.shapes) {
    if (shape.type === 'Point') {
      entities.add({
        position: Cartesian3.fromDegrees(...shape.coordinates, 1),
        point: { pixelSize: 10, color: Color.GOLD, outlineColor: Color.BLACK, outlineWidth: 2 },
      });
    } else {
      entities.add({
        polyline: {
          positions: shape.coordinates.map(([lng, lat]) => Cartesian3.fromDegrees(lng, lat, 1)),
          width: 3, material: Color.GOLD, clampToGround: true,
        },
      });
    }
  }
}

/** A transient layer. Never send room coordinates to a search, weather or remote tile provider. */
export async function roomGlobe(host: HTMLElement, point: NonNullable<Observation['earth']>, signal: AbortSignal, context?: PublicLayer) {
  if (signal.aborted) return;
  const viewer = new Viewer(host, {
    baseLayer: false, baseLayerPicker: false, geocoder: false, timeline: false,
    animation: false, infoBox: false, selectionIndicator: false, navigationHelpButton: false,
    fullscreenButton: false, sceneModePicker: false, homeButton: false, requestRenderMode: true,
  });
  signal.addEventListener('abort', () => viewer.destroy(), { once: true });
  if (context) addPublicContext(viewer.entities, context);
  viewer.entities.add({
    position: Cartesian3.fromDegrees(point.lng, point.lat),
    point: { pixelSize: 12, color: Color.AQUAMARINE, outlineColor: Color.BLACK, outlineWidth: 2, disableDepthTestDistance: Infinity },
  });
  viewer.camera.setView({ destination: Cartesian3.fromDegrees(point.lng, point.lat, context ? 650 : 2_000_000) });
  const layer = await offlineImagery(viewer.scene.maximumCubeMapSize);
  if (signal.aborted) return;
  viewer.imageryLayers.addImageryProvider(layer);
  viewer.scene.requestRender();
}
