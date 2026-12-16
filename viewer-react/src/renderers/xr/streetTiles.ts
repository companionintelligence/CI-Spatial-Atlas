/** The iframe cannot become an XR texture. Use the documented Street View Tiles
 * API, with one active panorama and an ephemeral session for linked streets. */
import { streetViewPanoramaUrl } from '../../memory/streetview.js';

const env = (import.meta as unknown as { env: Record<string, string | undefined> }).env;
const key = env.VITE_GOOGLE_STREET_TILES_KEY?.trim() || env.VITE_GOOGLE_MAPS_API_KEY?.trim();
export const hasStreetTiles = !!key;
const root = 'https://tile.googleapis.com/v1/';
export type StreetLink = { panoId: string; heading: number };
type Point = { lat: number; lon: number };
export type StreetTarget = (Point & { findRoad?: { heading: number; exclude: string } }) | { panoId: string };
export interface StreetMeta extends StreetLink {
  tileWidth: number; tileHeight: number; imageWidth: number; imageHeight: number;
  tilt: number; roll: number; copyright: string; date?: string;
  links: StreetLink[]; reportProblemLink: string; position?: Point;
}
export type StreetFailure = 'access' | 'coverage' | 'quota' | 'network' | 'timeout';
export class StreetError extends Error {
  constructor(readonly kind: StreetFailure) { super(kind); }
}
const identifier = (s: unknown): s is string => typeof s === 'string' && s.length > 0 && s.length <= 512;
export function parseStreetMeta(raw: unknown): StreetMeta {
  const p = raw as Partial<StreetMeta> & { lat?: number; lng?: number };
  if (!p || !identifier(p.panoId)) throw new StreetError('coverage');
  const { imageWidth: w, imageHeight: h, tileWidth: tw, tileHeight: th } = p;
  if (![w, h, tw, th].every(n => Number.isSafeInteger(n) && n! > 0 && n! <= 32768)
      || Math.abs(w! / h! - 2) > 0.02 || tw !== 512 || th !== 512 ||
      !identifier(p.copyright) || !Number.isFinite(p.heading)) throw new StreetError('network');
  let report: URL;
  try { report = new URL(p.reportProblemLink!); } catch { throw new StreetError('network'); }
  if (report.protocol !== 'https:' || report.username || report.password || report.port ||
      !/(^|\.)(google\.com|googleapis\.com)$/.test(report.hostname)) throw new StreetError('network');
  return {
    position: streetViewPanoramaUrl(p.lat, p.lng) ? { lat: p.lat!, lon: p.lng! } : undefined,
    panoId: p.panoId, imageWidth: w!, imageHeight: h!, tileWidth: tw, tileHeight: th,
    heading: p.heading!, tilt: Number.isFinite(p.tilt) ? p.tilt! : 90, roll: Number.isFinite(p.roll) ? p.roll! : 0,
    reportProblemLink: report.href, copyright: p.copyright,
    date: typeof p.date === 'string' && /^\d{4}(-\d\d)?$/.test(p.date) ? p.date : undefined,
    links: Array.isArray(p.links) ? p.links.filter(l => l && identifier(l.panoId) && Number.isFinite(l.heading)
      && l.panoId !== p.panoId).map(({ panoId, heading }) => ({ panoId, heading })) : [],
  };
}

/** Crop the white padding at the right and bottom of partial edge tiles.
 * Bound downloads to a single zoom level, at most 32 tiles per deliberate step. */
export function streetGrid(meta: StreetMeta, maxTexture: number) {
  const widthLimit = Math.min(4096, maxTexture);
  if (!Number.isFinite(widthLimit) || widthLimit < 1024) throw new StreetError('network');
  const native = Math.min(5, Math.max(1, Math.ceil(Math.log2(meta.imageWidth / meta.tileWidth))));
  const z = Math.min(native, Math.floor(Math.log2(widthLimit / meta.tileWidth)));
  const width = Math.ceil(meta.imageWidth / (2 ** (native - z)));
  const height = Math.ceil(meta.imageHeight / (2 ** (native - z)));
  const cols = Math.ceil(width / meta.tileWidth), rows = Math.ceil(height / meta.tileHeight);
  if (cols * rows > 32 || width > widthLimit) throw new StreetError('network');
  return { width, height, cols, rows, z };
}

/** Compass headings increase clockwise. Preserve world north when walking. */
export function nextStreet(links: StreetLink[], heading: number): StreetLink | undefined {
  let best: StreetLink | undefined;
  let score = -Infinity;
  for (const link of links) {
    const current = Math.cos((link.heading - heading) * Math.PI / 180);
    if (current > score) { best = link; score = current; }
  }
  return score > -0.01 ? best : undefined;
}

// An isolated photo has no outbound links. On an explicit "Find street"
// action only, look for a walkable panorama near this position. Each probe
// excludes the starting point. No images are loaded for rejected locations.
export function nearbyStreet(point: Point, heading: number) {
  const lat = point.lat * Math.PI / 180;
  const step = 38 / 6371000;
  return [0, 90, -90, 180].map(turn => {
    const angle = (heading + turn) * Math.PI / 180;
    const phi = Math.asin(Math.sin(lat) * Math.cos(step) + Math.cos(lat) * Math.sin(step) * Math.cos(angle));
    const dl = Math.atan2(Math.sin(angle) * Math.sin(step) * Math.cos(lat), Math.cos(step) - Math.sin(lat) * Math.sin(phi));
    return { lat: (phi * 180 / Math.PI).toFixed(5),
      lng: ((point.lon + dl * 180 / Math.PI + 540) % 360 - 180).toFixed(5), radius: '34' };
  });
}

export function streetClient(apiKey = key, request = fetch) {
  let session = '';
  async function get(path: string, signal: AbortSignal, params: Record<string, string> = {}) {
    if (!apiKey) throw new StreetError('access');
    signal.throwIfAborted();
    const url = new URL(path, root);
    url.search = new URLSearchParams({ ...params, ...(session ? { session } : {}), key: apiKey }).toString();
    const response = await request(url, {
      signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'strict-origin', redirect: 'error',
      ...(path === 'createSession' ? {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mapType: 'streetview', language: 'en-US', region: 'US' }),
      } : {}),
    });
    if (!response.ok) {
      if (response.status === 429) throw new StreetError('quota');
      if (response.status === 404 && path === 'streetview/metadata') throw new StreetError('coverage');
      if (response.status >= 400 && response.status < 500) throw new StreetError('access');
      throw new StreetError('network');
    }
    return response;
  }
  return async (target: StreetTarget, signal: AbortSignal, maxTexture: number) => {
    let query: Record<string, string>;
    if ('panoId' in target) {
      if (!session || !identifier(target.panoId)) throw new StreetError('coverage');
      query = { panoId: target.panoId };
    } else {
      if (!streetViewPanoramaUrl(target.lat, target.lon)) throw new StreetError('coverage');
      query = { lat: target.lat.toFixed(5), lng: target.lon.toFixed(5), radius: '120' };
    }
    if (!session) {
      const data = await (await get('createSession', signal)).json();
      if (typeof data?.session !== 'string' || !data.session) throw new StreetError('access');
      session = data.session;
    }
    const find = 'findRoad' in target ? target.findRoad : undefined;
    const points = find && 'lat' in target ? nearbyStreet(target, find.heading) : [query];
    let meta: StreetMeta | undefined;
    for (const point of points) {
      try {
        const candidate = parseStreetMeta(await (await get('streetview/metadata', signal, point)).json());
        if (find && (!candidate.links.length || candidate.panoId === find.exclude)) continue;
        meta = candidate;
        break;
      } catch (error) {
        if (!(find && error instanceof StreetError && error.kind === 'coverage')) throw error;
      }
    }
    if (!meta) throw new StreetError('coverage');
    const { panoId, tileWidth, tileHeight } = meta;
    const { width, height, cols, rows, z } = streetGrid(meta, maxTexture);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new StreetError('network');
    const controller = new AbortController();
    const stop = () => controller.abort();
    signal.throwIfAborted();
    signal.addEventListener('abort', stop, { once: true });
    let index = 0;
    try {
      const worker = async () => {
        while (index < rows * cols) {
          const n = index++, x = n % cols, y = Math.floor(n / cols);
          const response = await get(`streetview/tiles/${z}/${x}/${y}`, controller.signal, { panoId });
          const bitmap = await createImageBitmap(await response.blob());
          try {
            controller.signal.throwIfAborted();
            ctx.drawImage(bitmap, x * tileWidth, y * tileHeight);
          } finally { bitmap.close(); }
        }
      };
      await Promise.all(Array.from({ length: 4 }, worker));
      return { canvas, meta };
    } catch (e) {
      stop();
      canvas.width = 0;
      throw e;
    } finally { signal.removeEventListener('abort', stop); }
  };
}
