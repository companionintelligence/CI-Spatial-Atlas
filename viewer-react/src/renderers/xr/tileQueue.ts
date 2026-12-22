/** What the tile library has to be told to go on loading: that VR is open, and that the connection is back. */
import { Scheduler, type Tile } from '3d-tiles-renderer/core';
import type { TilesRenderer } from '3d-tiles-renderer/three';

/** `loadingState` of a tile that failed. The library exports it, but its types do not. */
const FAILED = -1;

/**
 * The library starts its downloads in the window's frames, and a browser may stop those while VR is open.
 * Returns how to go back to them.
 */
export function loadInSession(session: XRSession): () => void {
  // Null is the window, which the library's types leave out.
  const back = () => Scheduler.setXRSession(null!);
  Scheduler.setXRSession(session);
  // A session that has ended has no frames either.
  session.addEventListener('end', back);
  return () => {
    session.removeEventListener('end', back);
    back();
  };
}

/** The library keeps a picture that failed in its cache, and does not load again what is in there. */
export function retryFailedTiles(tiles: TilesRenderer): void {
  tiles.traverse((tile) => {
    if ((tile as Tile).internal.loadingState === FAILED) tiles.lruCache.remove(tile);
    return false;
  }, null);
  tiles.resetFailedTiles();
}
