import * as Cesium from 'cesium';
import { offlineImagery } from './basemaps.js';

/** The bundled picture of the Earth: still on its way, not there (yet), or in place. */
export type Floor = 'waiting' | 'missing' | 'there';

/** How long the map waits for the picture, in milliseconds. */
const PATIENCE = 4_000;

/**
 * Put the bundled picture of the Earth under all other layers. After a while the map goes on
 * without it. It is laid all the same when it comes: a slow start must not leave the globe bare,
 * and "Use offline map" with nothing to show, until the next one.
 */
export async function layFloor(
  viewer: Cesium.Viewer, alive: () => boolean, set: (floor: Floor, layer?: Cesium.ImageryLayer) => void,
): Promise<void> {
  const late = setTimeout(() => { if (alive()) set('missing'); }, PATIENCE);
  try {
    const picture = await offlineImagery(viewer.scene.maximumCubeMapSize);
    if (!alive()) return;
    const layer = new Cesium.ImageryLayer(picture);
    if (picture instanceof Cesium.SingleTileImageryProvider) {
      layer.saturation = 1.08;
    } else {
      layer.contrast = 1.19;
      layer.saturation = 1.42;
      layer.gamma = 0.76;
    }
    viewer.imageryLayers.add(layer, 0);
    set('there', layer);
  } catch (error) {
    if (!alive()) return;
    console.error('[cesium] offline imagery failed', error);
    set('missing');
  } finally {
    clearTimeout(late);
  }
}
