import * as Cesium from 'cesium';
import { DEFAULT_BASEMAP, type Basemap } from './basemaps.js';
import { isAtlasManagedImagery } from '../layers/cesium.js';

export interface MountedBasemapLayers {
  offline: Cesium.ImageryLayer | null;
  ion: Cesium.ImageryLayer | null;
  /** True while ion is loading; false after it fails so Esri can take over. */
  ionExpected: boolean;
}

/** Keep the local floor and user layers while changing the visible basemap. */
export function selectBasemapLayers(
  collection: Cesium.ImageryLayerCollection,
  entry: Basemap,
  mounted: MountedBasemapLayers,
  clock?: Cesium.Clock,
  times?: Cesium.TimeIntervalCollection | null,
): void {
  const clearOverlay = () => {
    for (let i = collection.length - 1; i >= 0; i--) {
      const layer = collection.get(i);
      if (layer !== mounted.offline && layer !== mounted.ion && !isAtlasManagedImagery(layer)) {
        collection.remove(layer, true);
      }
    }
  };

  // The offline raster is always the floor. Ion is an optional satellite layer
  // above it, so selecting Natural Earth must hide ion as well as clear any
  // custom overlay; otherwise the picker changes while the ground stays Bing.
  if (!entry.create || (mounted.ionExpected && entry.id === DEFAULT_BASEMAP)) {
    clearOverlay();
    if (mounted.ion) mounted.ion.show = entry.id === DEFAULT_BASEMAP;
    return;
  }

  // Construct first so a bad provider leaves the current map on screen.
  const provider = entry.create(entry.id === 'gibs' && clock && times ? { clock, times } : undefined);
  clearOverlay();
  if (mounted.ion) mounted.ion.show = false;
  collection.add(new Cesium.ImageryLayer(provider));
}
