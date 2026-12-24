import { useMemo, useSyncExternalStore } from 'react';
import { historyDraftScope } from '../auth/historyGrant.js';
import { resumeKey } from '../story/resume.js';

/** Explicit lookup only. Never send a timestamp, title, photo or account identifier. */
export interface NearbyPlace {
  title: string;
  /** What the article is about, in a few words. One in twenty does not say, and then this is empty. */
  excerpt: string;
  distanceM: number;
  url: string;
}

interface Page {
  pageid?: number; title?: string; description?: string;
  coordinates?: { lat: number; lon: number }[];
  pageprops?: { disambiguation?: string };
}

/** The most that Wikipedia sends at a time. */
const ARTICLES = '500';

export function nearbyUrl(lat: number, lon: number) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  // Two decimals are about a kilometre. `nearbyPages` measures from the real place, so ask for
  // enough articles to hold the nearest ones to it: over a hundred in a city center. One answer
  // has the short descriptions of all of them, but the first sentences of only twenty, and to
  // ask again for those of the nearest ones would give the real place away.
  const params = new URLSearchParams({
    action: 'query', format: 'json', formatversion: '2', origin: '*',
    generator: 'geosearch', ggscoord: lat.toFixed(2) + '|' + lon.toFixed(2),
    ggsradius: '10000', ggslimit: ARTICLES, colimit: ARTICLES, ggsnamespace: '0',
    prop: 'description|coordinates|pageprops', ppprop: 'disambiguation',
  });
  return 'https://en.wikipedia.org/w/api.php?' + params;
}

export function nearbyPages(pages: Page[], lat: number, lon: number): NearbyPlace[] {
  if (!Array.isArray(pages)) return [];
  const results: NearbyPlace[] = [];
  for (const page of pages) {
    const c = page?.coordinates?.[0];
    if (!page?.title || typeof page.title !== 'string' || !Number.isSafeInteger(page.pageid) || page.pageid! <= 0 ||
        !c || !Number.isFinite(c.lat) || !Number.isFinite(c.lon) ||
        page.pageprops?.disambiguation != null || /^\d{4}\s/.test(page.title)) continue;
    const dx = ((c.lon - lon + 540) % 360 - 180) * Math.cos(lat * Math.PI / 180);
    const distanceM = Math.round(111_195 * Math.hypot(c.lat - lat, dx));
    if (!Number.isFinite(distanceM) || distanceM > 10100) continue;
    const excerpt = String(page.description ?? '').slice(0, 420).replace(/\s+/g, ' ').trim();
    results.push({ title: page.title.slice(0, 180), distanceM, excerpt, url: 'https://en.wikipedia.org/?curid=' + page.pageid });
  }
  return results.sort((a, b) => a.distanceM - b.distanceM).slice(0, 3);
}

export async function findNearbyPlaces(lat: number, lon: number, signal: AbortSignal) {
  const url = nearbyUrl(lat, lon);
  if (!url) return [];
  const key = placeKey(lat, lon);
  const response = await fetch(url, {
    credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal,
    headers: { 'Api-User-Agent': 'CompanionAtlas/1.0 (https://atlas.ci.computer)' },
  });
  if (!response.ok) throw new Error('Lookup unavailable');
  const data = await response.json();
  if (data?.error) throw new Error('Invalid response');
  const results = nearbyPages(data?.query?.pages, lat, lon);
  // Ignore late results after switching account or navigating to another visit.
  if (!signal.aborted && key === placeKey(lat, lon) && results.length) remember(key, results);
  return results;
}

// Carry only public excerpts across the flat → XR transition. This opaque
// lookup key is scoped to one approval and has no role in authorization.
const cacheName = 'atlas.nearby.v1';
const limit = 16;
type ResultCache = Map<string, NearbyPlace[]>;
let cache: ResultCache | undefined;
const listeners = new Set<() => void>();
function placeKey(lat: number, lon: number) {
  return resumeKey(historyDraftScope() ?? 'local', lat.toFixed(5) + '|' + lon.toFixed(5));
}

function safeEntry(item: NearbyPlace) {
  return typeof item?.title === 'string' && item.title.length <= 180 &&
    typeof item.excerpt === 'string' && item.excerpt.length <= 500 &&
    Number.isFinite(item.distanceM) && item.distanceM >= 0 && item.distanceM <= 10100 &&
    typeof item.url === 'string' && /^https:\/\/en\.wikipedia\.org\/\?curid=\d+$/.test(item.url);
}

function places(): ResultCache {
  if (cache) return cache;
  const map: ResultCache = new Map();
  try {
    const entries = JSON.parse(sessionStorage.getItem(cacheName) ?? '[]');
    if (Array.isArray(entries)) for (const row of entries.slice(-limit)) {
      if (!Array.isArray(row)) continue;
      const [key, pages] = row;
      if (typeof key === 'string' && key.length < 64 && Array.isArray(pages) &&
          pages.length > 0 && pages.length <= 3 && pages.every(safeEntry)) map.set(key, pages);
    }
  } catch { /* Storage unavailable or malformed. In-memory lookups still work. */ }
  return cache = map;
}

function remember(key: string, entries: NearbyPlace[]) {
  const map = places();
  map.delete(key);
  map.set(key, entries);
  while (map.size > limit) map.delete(map.keys().next().value!);
  try { sessionStorage.setItem(cacheName, JSON.stringify([...map])); } catch { /* tab storage optional */ }
  listeners.forEach(update => update());
}

const subscribe = (update: () => void) => {
  listeners.add(update);
  return () => { listeners.delete(update); };
};

export function cachedNearbyPlaces(lat: number, lon: number) {
  return places().get(placeKey(lat, lon)) ?? null;
}

export function useNearbyPlaces(lat?: number, lon?: number): NearbyPlace[] | null {
  const read = useMemo(() => () => lat == null || lon == null ? null : cachedNearbyPlaces(lat, lon), [lat, lon]);
  return useSyncExternalStore(subscribe, read, () => null);
}
