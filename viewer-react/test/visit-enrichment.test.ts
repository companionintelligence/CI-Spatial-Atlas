import { afterEach, describe, expect, it, vi } from 'vitest';
import { displayPlaceName, mediaTitle } from '../src/model/browse.js';
import { cleanDescription } from '../src/scrapbook/photoCaption.js';
import { captionExcerpt, visitNote } from '../src/renderers/xr/visitNote.js';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.resetModules(); });

const page = {
  title: 'The waterside gardens', pageid: 183,
  extract: 'The waterside gardens span six islands.',
  coordinates: [{ lat: 25.0161, lon: 0.0011 }],
};

describe('a photo visit from Memory', () => {
  it('keeps the town in a readable heading and leaves genuine names intact', () => {
    const place = 'G2JV+22 Example Beach, US';
    expect(displayPlaceName(place)).toBe('Example Beach, US');
    expect(mediaTitle('IMG_4646.jpg', place, false)).toBe('Photo · Example Beach');
    expect(displayPlaceName('Studio 24 + 2')).toBe('Studio 24 + 2');
    expect(displayPlaceName('G2JV+22')).toBe('G2JV+22');
    expect(displayPlaceName(undefined)).toBeUndefined();
  });

  it('only carries requested articles into the same tab and approval, with no second request', async () => {
    const storage = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    });
    const grant = (draftScope: string) => storage.set('atlas.history.grant', JSON.stringify({
      draftScope, expiresAt: Date.now() + 100000, accessToken: 'test-only', refreshToken: 'test-only',
    }));
    grant('first');
    const fetch = vi.fn(async (_url: string, _options: RequestInit) => Response.json({ query: { pages: [page] } }));
    vi.stubGlobal('fetch', fetch);
    const { cachedNearbyPlaces, findNearbyPlaces } = await import('../src/memory/nearbyPlaces.js');
    const lat = 25.0001234, lon = 0.0006789;
    expect(cachedNearbyPlaces(lat, lon)).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    const matches = await findNearbyPlaces(lat, lon, new AbortController().signal);
    expect(matches[0]?.distanceM).toBeGreaterThan(1100);
    expect(matches[0]?.title).toBe(page.title);
    expect(fetch.mock.calls[0][1]).toMatchObject({ redirect: 'error', referrerPolicy: 'no-referrer', credentials: 'omit' });
    expect(new URL(fetch.mock.calls[0][0]).searchParams.get('ggscoord')).toBe('25.000|0.001');
    const stored = storage.get('atlas.nearby.v1')!;
    expect(stored).not.toMatch(/25\.0001234|0\.0006789|test-only|first/);
    vi.resetModules();
    const next = await import('../src/memory/nearbyPlaces.js');
    expect(next.cachedNearbyPlaces(lat, lon)).toEqual(matches);
    grant('second');
    expect(next.cachedNearbyPlaces(lat, lon)).toBeNull();
    expect(fetch).toHaveBeenCalledOnce();
    const tampered = stored.replace('https://en.wikipedia.org/?curid=183', 'javascript:void(0)');
    storage.set('atlas.nearby.v1', tampered);
    grant('first');
    vi.resetModules();
    expect((await import('../src/memory/nearbyPlaces.js')).cachedNearbyPlaces(lat, lon)).toBeNull();
  });

  it('keeps the visible scene ahead of repeated boilerplate in the headset', () => {
    const caption = 'A photo taken in Seaside.\nWaves break on the beach.\nJan 1, 2020 · 1:00 PM solar\nWeather · Meteostat';
    expect(captionExcerpt(caption, 'Photo · Seaside', 'Jan 1, 2020')).toBe('Waves break on the beach.');
    const note = visitNote(undefined, undefined, [{
      title: page.title, distanceM: 1800, excerpt: page.extract, url: 'https://en.wikipedia.org/?curid=183',
    }]);
    expect(note?.heading).toBe('Nearby · 1.8 km');
    expect(note?.lines.join(' ')).toContain(page.title);
  });

  it('rejects markup, links and unusable output from the local vision model', () => {
    expect(cleanDescription('  "Snow covers\nthe ridge." ')).toBe('Snow covers the ridge.');
    for (const value of [undefined, '', '<img src=x>', 'See https://example.org', 'Unable to see the image.', 'x'.repeat(402)]) {
      expect(() => cleanDescription(value)).toThrow('Unusable caption');
    }
  });
});
