import { afterEach, describe, expect, it, vi } from 'vitest';
import { displayPlaceName, mediaTitle } from '../src/model/browse.js';
import { cleanDescription } from '../src/scrapbook/photoCaption.js';
import { captionExcerpt, visitNote } from '../src/renderers/xr/visitNote.js';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.resetModules(); });

const page = {
  title: 'The waterside gardens', pageid: 183,
  description: 'Park on six islands',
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
    expect(new URL(fetch.mock.calls[0][0]).searchParams.get('ggscoord')).toBe('25.00|0.00');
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

  it('finds the articles nearest to the real place in a busy city with one question', async () => {
    // In the order of their distance from the rounded place, which is all that Wikipedia is told.
    const articles = Array.from({ length: 200 }, (_, i) => ({
      title: `Article ${i}`, pageid: i + 1, description: `Number ${i}`, coordinates: [{ lat: 51.5 + i / 20_000, lon: -0.12 }],
    }));
    const fetch = vi.fn(async (url: string) => {
      const asked = new URL(url).searchParams;
      // Only ten of them come with their place unless the question says otherwise.
      const placed = Number(asked.get('colimit') ?? 10);
      const pages = articles.slice(0, Number(asked.get('ggslimit')))
        .map((article, i) => (i < placed ? article : { ...article, coordinates: undefined }));
      return Response.json({ query: { pages } });
    });
    vi.stubGlobal('fetch', fetch);
    const { findNearbyPlaces } = await import('../src/memory/nearbyPlaces.js');

    const found = await findNearbyPlaces(51.50492, -0.12, new AbortController().signal);
    expect(found.map(({ title, distanceM }) => [title, distanceM])).toEqual([['Article 98', 2], ['Article 99', 3], ['Article 97', 8]]);
    // Wikipedia refuses somebody who asks ten times within a few seconds.
    expect(fetch).toHaveBeenCalledOnce();
    expect(new URL(fetch.mock.calls[0][0]).searchParams.get('ggscoord')).toBe('51.50|-0.12');
  });

  it('keeps the visible scene ahead of repeated boilerplate in the headset', () => {
    const caption = 'A photo taken in Seaside.\nWaves break on the beach.\nJan 1, 2020 · 1:00 PM solar\nWeather · Meteostat';
    expect(captionExcerpt(caption, 'Photo · Seaside', 'Jan 1, 2020')).toBe('Waves break on the beach.');
    const note = visitNote(undefined, undefined, [{
      title: page.title, distanceM: 1800, excerpt: page.description, url: 'https://en.wikipedia.org/?curid=183',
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
