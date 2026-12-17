/** Explicit lookup only. Never send a timestamp, title, photo or account identifier. */
export interface NearbyPlace {
  title: string;
  excerpt: string;
  distanceM: number;
  url: string;
}

interface Page {
  pageid?: number; title?: string; extract?: string;
  coordinates?: { lat: number; lon: number }[];
  pageprops?: { disambiguation?: string };
}

export function nearbyUrl(lat: number, lon: number) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const params = new URLSearchParams({
    action: 'query', format: 'json', formatversion: '2', origin: '*',
    generator: 'geosearch', ggscoord: lat.toFixed(3) + '|' + lon.toFixed(3),
    ggsradius: '1000', ggslimit: '7', ggsnamespace: '0', prop: 'extracts|coordinates|pageprops',
    exintro: '1', explaintext: '1', exlimit: '7', exchars: '420', ppprop: 'disambiguation',
  });
  return 'https://en.wikipedia.org/w/api.php?' + params;
}

export function nearbyPages(pages: Page[], lat: number, lon: number): NearbyPlace[] {
  if (!Array.isArray(pages)) return [];
  const results: NearbyPlace[] = [];
  for (const page of pages) {
    const c = page?.coordinates?.[0];
    if (!page?.title || typeof page.title !== 'string' || !Number.isSafeInteger(page.pageid) ||
        !c || !Number.isFinite(c.lat) || !Number.isFinite(c.lon) || typeof page.extract !== 'string' ||
        page.pageprops?.disambiguation != null || /^\d{4}\s/.test(page.title)) continue;
    const dx = ((c.lon - lon + 540) % 360 - 180) * Math.cos(lat * Math.PI / 180);
    const distanceM = Math.round(111_195 * Math.hypot(c.lat - lat, dx));
    if (distanceM > 1100) continue;
    const intro = page.extract.replace(/\s+/g, ' ').trim();
    if (!intro) continue;
    const end = intro.search(/[.!?](?=\s|$)/);
    results.push({
      title: page.title, distanceM,
      excerpt: end >= 0 ? intro.slice(0, end + 1) : intro.slice(0, 420),
      url: 'https://en.wikipedia.org/?curid=' + page.pageid,
    });
  }
  return results.sort((a, b) => a.distanceM - b.distanceM).slice(0, 3);
}

export async function findNearbyPlaces(lat: number, lon: number, signal: AbortSignal) {
  const url = nearbyUrl(lat, lon);
  if (!url) return [];
  const response = await fetch(url, {
    credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal,
    headers: { 'Api-User-Agent': 'CompanionAtlas/1.0 (https://atlas.ci.computer)' },
  });
  if (!response.ok) throw new Error('Lookup unavailable');
  const data = await response.json();
  if (data?.error) throw new Error('Invalid response');
  return nearbyPages(data?.query?.pages, lat, lon);
}
