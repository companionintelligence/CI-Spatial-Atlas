import type { TileSource } from './ImageryGlobe.js';

/** Switch from complete orbit imagery to 3D near a place, with hysteresis. */
export function nextAutoTileSource(current: TileSource, renderedRadius: number): TileSource {
  if (current === 'esri' && renderedRadius > 8) return 'google';
  if (current === 'google' && renderedRadius < 3) return 'esri';
  return current;
}
