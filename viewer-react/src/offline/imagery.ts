import * as Cesium from 'cesium';
import type { Basemap } from '../renderers/basemaps.js';
import { MAP_CREDIT, savedMapUrl, type MapPack } from './maps.js';
import { ownPageHref } from '../native/publicHref.js';

/** Reveal the bundled globe beyond the downloaded footprint. Restrict the
 * provider itself so Cesium won't try to refine unloaded neighbouring tiles. */
export function packImagery(pack: MapPack): Basemap {
  const attribution = '<a href="' + ownPageHref('/map-credits.html#saved-areas') + '" target="_blank" rel="noopener noreferrer">' + MAP_CREDIT + '</a>';
  return {
    id: 'saved', label: 'Saved area', hint: 'On this server',
    licence: 'Mapterhorn imagery · individual source licences', attribution,
    create: () => {
      const scheme = new Cesium.WebMercatorTilingScheme();
      const { xMin, xMax, yMin, yMax, z } = pack.levels[pack.levels.length - 1];
      const nw = scheme.tileXYToRectangle(xMin, yMin, z);
      const se = scheme.tileXYToRectangle(xMax, yMax, z);
      // Inset the boundary by a fraction of a pixel to avoid edge rounding
      // into unsaved neighbours in positionToTileXY at any parent level.
      const e = 1e-10;
      return new Cesium.UrlTemplateImageryProvider({
        url: savedMapUrl(pack), tilingScheme: scheme, tileWidth: 512, tileHeight: 512,
        rectangle: new Cesium.Rectangle(nw.west + e, se.south + e, se.east - e, nw.north - e),
        maximumLevel: z, credit: new Cesium.Credit(attribution, true),
      });
    },
  };
}
