import { useEffect, useState } from 'react';
import { streetViewResult, streetViewAvailable, streetViewPanoramaUrl, type StreetViewResult } from '../memory/streetview.js';
import type { AtlasMemory } from '../model/atlasModel.js';

export type StreetViewPeek = StreetViewResult | { status: 'checking'; shot: null };
export type StreetViewStatus = StreetViewPeek['status'];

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
    void streetViewResult(lat, lon, { width, height }).then((result) => {
      if (!cancelled) setPeek({ request, ...result });
    });
    return () => {
      cancelled = true;
    };
  }, [request, lat, lon, width, height]);

  // A render for the next memory must never show the previous place.
  if (!request) return { shot: null, status: 'idle' };
  return peek?.request === request ? peek : { shot: null, status: 'checking' };
}
