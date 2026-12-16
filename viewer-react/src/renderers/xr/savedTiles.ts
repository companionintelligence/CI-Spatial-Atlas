import { XYZTilesPlugin } from '3d-tiles-renderer/plugins';
import { hasSavedTile, savedMapUrl, type MapPack } from '../../offline/maps.js';

/** The pinned renderer exposes createChild at runtime but omits it from
 * the plugin declaration. Its root and refinement both skip null children. */
type XYZTree = XYZTilesPlugin & {
  getTileset(url: string): object;
  tiling: {
    getTileBounds(x: number, y: number, z: number): number[];
    getContentBounds(normalized?: boolean): number[];
    clampToBounds(range: number[], normalized?: boolean): number[];
    setContentBounds(west: number, south: number, east: number, north: number): void;
  };
  createChild(x: number, y: number, z: number): object | null;
};

export function savedTilesPlugin(pack: MapPack) {
  const plugin = new XYZTilesPlugin({
    url: savedMapUrl(pack), levels: pack.levels.length, tileDimension: 512,
    shape: 'ellipsoid', useRecommendedSettings: false,
  }) as XYZTree;
  // Restrict the parent geometry as well as its children. Otherwise an
  // entire low-zoom quadrant flashes over the globe during refinement.
  const build = plugin.getTileset.bind(plugin);
  plugin.getTileset = url => {
    const { xMin, xMax, yMin, yMax, z } = pack.levels[pack.levels.length - 1];
    const [west, south] = plugin.tiling.getTileBounds(xMin, yMax, z);
    const [, , east, north] = plugin.tiling.getTileBounds(xMax, yMin, z);
    plugin.tiling.setContentBounds(west, south, east, north);
    // 0.4.x only clamps to the projection. Preserve its unclamped UV
    // coordinates for texture sampling, crop just the displayed geometry.
    const bounds = plugin.tiling.getContentBounds();
    const uv = plugin.tiling.getContentBounds(true);
    plugin.tiling.clampToBounds = (range, normalized) => {
      const box = normalized ? uv : bounds;
      return [
        Math.max(box[0], range[0]), Math.max(box[1], range[1]),
        Math.min(box[2], range[2]), Math.min(box[3], range[3]),
      ];
    };
    return build(url);
  };
  const createChild = plugin.createChild.bind(plugin);
  // XYZImageSource already treats y=0 as north for {y} templates. Prune
  // before traversal can queue a request. Natural Earth covers the gaps.
  plugin.createChild = (x, y, z) => hasSavedTile(pack, x, y, z) ? createChild(x, y, z) : null;
  return plugin;
}
