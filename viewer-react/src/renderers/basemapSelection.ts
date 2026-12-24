import * as Cesium from 'cesium';
import { DEFAULT_BASEMAP, type Basemap } from './basemaps.js';
import { isAtlasManagedImagery } from '../layers/cesium.js';

export interface MountedBasemapLayers {
  offline: Cesium.ImageryLayer | null;
  ion: Cesium.ImageryLayer | null;
  /** True while ion is loading; false after it fails so the build's own satellite map can take over. */
  ionExpected: boolean;
}

/** The floor is credited on the map while it is the map. Under another one nobody sees it. */
function creditFloor({ offline }: MountedBasemapLayers, visible: boolean): void {
  const credit = offline?.imageryProvider.credit;
  if (credit) credit.showOnScreen = visible;
}

/** Where a Web Mercator map has nothing to show. */
const NORTH_POLE = Cesium.Rectangle.fromDegrees(-180, 85.0511, 180, 90);

/** Take the floor away there, so that the globe's own color shows (`polarSea`). */
function cutFloor({ offline }: MountedBasemapLayers, cut: boolean): void {
  // Cesium reads this in every frame. Its types don't say that it may be missing.
  if (offline) (offline as { cutoutRectangle?: Cesium.Rectangle }).cutoutRectangle = cut ? NORTH_POLE : undefined;
}

/** Do that as soon as the map above is drawn. Until then the floor is the map, with a hole in it. */
export function cutFloorWhenDrawn(scene: Cesium.Scene, mounted: MountedBasemapLayers): () => void {
  const stop = scene.postRender.addEventListener(() => {
    if (!scene.globe.tilesLoaded) return;
    stop();
    cutFloor(mounted, true);
    scene.requestRender();
  });
  return stop;
}

/** Keep the local floor and user layers while changing the visible basemap. */
export function selectBasemapLayers(
  collection: Cesium.ImageryLayerCollection,
  entry: Basemap,
  mounted: MountedBasemapLayers,
  clock?: Cesium.Clock,
  times?: Cesium.TimeIntervalCollection | null,
): Cesium.ImageryLayer | null {
  cutFloor(mounted, false);
  const clearOverlay = () => {
    for (let i = collection.length - 1; i >= 0; i--) {
      const layer = collection.get(i);
      if (layer !== mounted.offline && layer !== mounted.ion && !isAtlasManagedImagery(layer)) {
        collection.remove(layer, true);
      }
    }
  };

  // The offline raster is always the floor. Ion is an optional satellite layer
  // above it, so selecting the offline map must hide ion as well as clear any
  // custom overlay; otherwise the picker changes while the ground stays Bing.
  if (!entry.create || (mounted.ionExpected && entry.id === DEFAULT_BASEMAP)) {
    clearOverlay();
    creditFloor(mounted, entry.id !== DEFAULT_BASEMAP);
    if (mounted.ion) mounted.ion.show = entry.id === DEFAULT_BASEMAP;
    return entry.id === DEFAULT_BASEMAP ? mounted.ion : mounted.offline;
  }

  // Construct first so a bad provider leaves the current map on screen.
  const provider = entry.create(entry.id === 'gibs' && clock && times ? { clock, times } : undefined);
  const overlay = new Cesium.ImageryLayer(provider);
  clearOverlay();
  creditFloor(mounted, false);
  if (mounted.ion) mounted.ion.show = false;
  // The layer synchronizer may already have run this tick. A late basemap
  // must not cover selected weather, imported tiles or annotations.
  const baseCount = Number(Boolean(mounted.offline)) + Number(Boolean(mounted.ion));
  collection.add(overlay, baseCount);
  return overlay;
}
