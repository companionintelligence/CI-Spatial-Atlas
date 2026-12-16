/** Only self-hosted images ship the loopback map service. */
export const serverMaps = (import.meta as unknown as { env: Record<string, string> }).env.VITE_ATLAS_OFFLINE_MAPS === '1';
export const MAP_CREDIT = 'Mapterhorn · Copernicus Sentinel & GLO-30 · swisstopo · NASA Earth Observatory';
export const MAP_ENDPOINT = '/offline-maps/';
const storageKey = 'atlas.offline-map.v1';

interface Level { z: number; xMin: number; xMax: number; yMin: number; yMax: number }
export interface MapPack {
  id: string;
  lat: number;
  lon: number;
  radiusKm: number;
  createdAt: string;
  bytes: number;
  tiles: number;
  levels: Level[];
}

export function isMapPack(value: unknown): value is MapPack {
  if (!value || typeof value !== 'object') return false;
  const p = value as MapPack;
  return typeof p.id === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(p.id) &&
    Number.isFinite(p.lat) && Math.abs(p.lat) <= 85.05113 &&
    Number.isFinite(p.lon) && Math.abs(p.lon) <= 180 && [2, 5, 10].includes(p.radiusKm) &&
    Number.isSafeInteger(p.tiles) && p.tiles > 0 && Number.isSafeInteger(p.bytes) && p.bytes > 0 &&
    typeof p.createdAt === 'string' && Number.isFinite(Date.parse(p.createdAt)) &&
    Array.isArray(p.levels) && p.levels.length >= 11 && p.levels.length <= 14 && p.levels.every((l, z) =>
      l?.z === z && [l.xMin, l.xMax, l.yMin, l.yMax].every(v => Number.isInteger(v) && v >= 0 && v < 2 ** z)
      && l.xMin <= l.xMax && l.yMin <= l.yMax);
}

export function hasSavedTile(pack: MapPack, x: number, y: number, z: number): boolean {
  const l = pack.levels[z];
  return !!l && x >= l.xMin && x <= l.xMax && y >= l.yMin && y <= l.yMax;
}

export function coversPlace(pack: MapPack, lat?: number | null, lon?: number | null): boolean {
  if (lat == null || lon == null || Math.abs(lat) > 85.05113 || Math.abs(lon) > 180) return false;
  const z = pack.levels.length - 1;
  const scale = 2 ** z;
  const x = Math.floor((lon + 180) / 360 * scale);
  const y = Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) * scale / 2);
  return hasSavedTile(pack, x, y, z);
}

export function savedMapUrl(pack: MapPack): string {
  return MAP_ENDPOINT + pack.id + '/{z}/{x}/{y}.webp';
}

// Only the selected extent is remembered, never authorization or imagery.
// Restore synchronously so a cold launch does not start a remote tile session.
export function savedMap(): MapPack | null {
  if (!serverMaps) return null;
  try {
    const pack: unknown = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    return isMapPack(pack) ? pack : null;
  } catch { return null; }
}

export function rememberMap(pack: MapPack | null) {
  try {
    if (pack) localStorage.setItem(storageKey, JSON.stringify(pack));
    else localStorage.removeItem(storageKey);
  } catch { /* Private browsing can disable storage. The current view still works. */ }
}

export async function readMaps(signal?: AbortSignal) {
  const response = await fetch(MAP_ENDPOINT, { cache: 'no-store', signal });
  if (!response.ok) throw new Error('Could not reach the map server.');
  const result = await response.json();
  if (!Array.isArray(result?.packs) || !result.packs.every(isMapPack)) throw new Error('Invalid map inventory.');
  return { enabled: result.enabled === true, busy: result.busy === true, packs: result.packs as MapPack[] };
}

export async function changeMap(key: string, action: { lat: number; lon: number; radiusKm: number } | MapPack) {
  if (!window.isSecureContext) throw new Error('Use HTTPS or localhost to manage downloads.');
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(key)) throw new Error('Enter your map operator key.');
  const remove = 'id' in action;
  const response = await fetch(MAP_ENDPOINT + (remove ? action.id : ''), {
    method: remove ? 'DELETE' : 'POST', redirect: 'error',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: remove ? undefined : JSON.stringify(action),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || (remove ? result?.deleted !== true : !isMapPack(result))) {
    throw new Error(typeof result?.error === 'string' ? result.error : 'Map server unavailable. Refresh the list and try again.');
  }
  return remove ? null : result as MapPack;
}
