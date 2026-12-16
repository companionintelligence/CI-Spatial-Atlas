import { useEffect, useState } from 'react';
import { fetchStreetView, streetViewAvailable, streetViewPanoramaUrl, type StreetViewShot } from '../memory/streetview.js';
import type { AtlasMemory } from '../model/atlasModel.js';

/**
 * What the lookup knows about a memory's place.
 *
 * "There is no panorama here" and "we haven't looked yet" used to be the same
 * value — `null` — so a caller could only ever drop the imagery silently, and
 * the absence read as a hole in the panel rather than a fact about the place.
 * Plenty of real places have no coverage: indoors, private land, rural roads.
 * That is worth saying out loud, and saying it needs the two apart.
 */
export type StreetViewStatus =
  /** Nothing was asked: no API key, no memory, or no coordinates. */
  | 'idle'
  | 'checking'
  /** Google has imagery of this spot. */
  | 'found'
  /** Google has none. Not an error — the common case for indoor memories. */
  | 'none';

export interface StreetViewPeek {
  shot: StreetViewShot | null;
  status: StreetViewStatus;
}

export interface StreetViewOptions {
  /** Picture size in pixels; the Static API caps each side at 640. */
  width?: number;
  height?: number;
}

/** Pass a memory only while the person is actively requesting a preview. */
export function useStreetView(memory: AtlasMemory | null, opts: StreetViewOptions = {}): StreetViewPeek {
  const [peek, setPeek] = useState<(StreetViewPeek & { request: string }) | null>(null);
  const { width, height } = opts;
  const id = memory?.id;
  const lat = memory?.lat;
  const lon = memory?.lon;
  const request = streetViewAvailable() && streetViewPanoramaUrl(lat, lon)
    ? JSON.stringify([id, lat, lon, width, height]) : null;

  useEffect(() => {
    if (!request || lat == null || lon == null) { setPeek(null); return; }
    let cancelled = false;
    // Other consumers may still need this shared lookup.
    void fetchStreetView(lat, lon, { width, height }).then((shot) => {
      if (!cancelled) setPeek({ request, shot, status: shot ? 'found' : 'none' });
    });
    return () => {
      cancelled = true;
    };
  }, [request, lat, lon, width, height]);

  // A render for the next memory must never show the previous place.
  if (!request) return { shot: null, status: 'idle' };
  return peek?.request === request ? peek : { shot: null, status: 'checking' };
}
