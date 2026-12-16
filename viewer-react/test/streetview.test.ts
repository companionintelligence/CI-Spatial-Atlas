import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * Street View lookup: billing, caching and dedupe.
 *
 * Most of what is asserted here is a request that must *not* happen. The Static
 * API bills per image and answers a location with no panorama with a grey
 * placeholder rather than an error, so "check metadata first" is both the cost
 * control and the only way to tell a real street from a stand-in. The cache and
 * the in-flight map keep explicit preview requests for repeated visits from
 * doing the same work twice.
 *
 * The module holds its cache in module scope, so each test imports a fresh copy
 * (`vi.resetModules`) rather than reaching in to clear it.
 */

const META = 'https://maps.googleapis.com/maps/api/streetview/metadata';
const IMAGE = '/maps/api/streetview?';

/**
 * A fresh copy of the module, with an empty cache.
 *
 * The API key comes from `import.meta.env`, which Vite freezes when it resolves
 * the config — neither `vi.stubEnv` nor writing to the test file's own
 * `import.meta.env` reaches the copy the source module sees. The suite supplies
 * a stand-in key from `vitest.config.ts` instead, before that resolution
 * happens, so every test here runs with the key configured.
 */
async function load() {
  vi.resetModules();
  return import('../src/memory/streetview.js');
}

/**
 * A stub Google. Records every URL asked for and answers metadata with `status`.
 * The answer is withheld until `open()` when `gated`, which is how the
 * concurrency tests observe two callers overlapping.
 */
function stubGoogle(status: string | null, { date, gated = false }: { date?: string; gated?: boolean } = {}) {
  const calls: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  if (!gated) release();

  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      calls.push(String(url));
      if (status === null) throw new Error('network down');
      await gate;
      return { ok: true, json: async () => ({ status, date }) } as Response;
    }),
  );
  return { calls, open: () => release() };
}

const asked = (calls: string[], fragment: string) => calls.filter((c) => c.includes(fragment)).length;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('metadata gating', () => {
  it('never requests a picture when there is no panorama', async () => {
    const { calls } = stubGoogle('ZERO_RESULTS');
    const { fetchStreetView } = await load();

    expect(await fetchStreetView(34.0568, -117.7504)).toBeNull();

    // Exactly one call, and it is the free one.
    expect(calls).toHaveLength(1);
    expect(calls[0]!.startsWith(META)).toBe(true);
    expect(asked(calls, IMAGE)).toBe(0);
  });

  it('returns a picture URL, at the size asked for, when there is one', async () => {
    const { calls } = stubGoogle('OK', { date: '2018-04' });
    const { fetchStreetView } = await load();

    const shot = await fetchStreetView(34.0568, -117.7504, { width: 640, height: 400 });

    expect(shot?.captured).toBe('2018-04');
    expect(shot?.url).toContain(IMAGE);
    expect(shot?.url).toContain('size=640x400');
    // Still only the metadata call: the picture is a URL handed to an <img>,
    // and is billed when the browser loads it, not here.
    expect(calls).toHaveLength(1);
  });

  it('reports itself available once a key is configured', async () => {
    stubGoogle('OK');
    const { streetViewAvailable } = await load();
    expect(streetViewAvailable()).toBe(true);
  });

  it('treats a metadata failure as no imagery rather than throwing', async () => {
    stubGoogle(null);
    const { fetchStreetView } = await load();

    await expect(fetchStreetView(34.0568, -117.7504)).resolves.toBeNull();
  });

  it('asks nothing for a memory with no usable coordinates', async () => {
    const { calls } = stubGoogle('OK');
    const { fetchStreetView } = await load();

    expect(await fetchStreetView(Number.NaN, -117.7504)).toBeNull();
    expect(await fetchStreetView(91, 0)).toBeNull();
    expect(await fetchStreetView(0, -181)).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it('allows a retry after a temporary service failure', async () => {
    stubGoogle(null);
    const { fetchStreetView } = await load();
    expect(await fetchStreetView(34, -118)).toBeNull();
    stubGoogle('OK');
    expect((await fetchStreetView(34, -118))?.url).toContain(IMAGE);
  });
});

describe('preview status', () => {
  it.each([
    ['ZERO_RESULTS', 200, 'none'],
    ['REQUEST_DENIED', 200, 'denied'],
    ['OVER_QUERY_LIMIT', 200, 'quota'],
    ['UNKNOWN_ERROR', 200, 'unavailable'],
    [undefined, 403, 'denied'],
    [undefined, 429, 'quota'],
    [undefined, 504, 'timeout'],
  ])('distinguishes %s / HTTP %s from other outcomes', async (status, http, expected) => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status }, { status: http })));
    const { streetViewResult } = await load();
    expect(await streetViewResult(0, 0)).toEqual({ status: expected, shot: null });
  });

  it('identifies billing denial without relaying provider diagnostics or caching the failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      status: 'REQUEST_DENIED', error_message: 'Please enable billing at this project-specific URL',
    })));
    const { streetViewResult } = await load();
    expect(await streetViewResult(35, 136)).toEqual({ status: 'billing', shot: null });
    stubGoogle('OK');
    expect((await streetViewResult(35, 136)).status).toBe('found');
  });

  it('never sends coordinates for an invalid location', async () => {
    const { calls } = stubGoogle('OK');
    const { streetViewResult } = await load();
    expect((await streetViewResult(-91, 0)).status).toBe('idle');
    expect(calls).toEqual([]);
  });

  it('limits the referrer to the Atlas origin and omits credentials', async () => {
    stubGoogle('OK');
    const { streetViewResult } = await load();
    await streetViewResult(0, 0);
    expect(vi.mocked(fetch).mock.calls[0]?.[1]).toMatchObject({
      credentials: 'omit', referrerPolicy: 'strict-origin',
    });
  });
});

describe('interactive panorama links', () => {
  it('only includes the public Maps action and a rounded location', async () => {
    const { calls } = stubGoogle('OK');
    const { streetViewPanoramaUrl } = await load();
    const destination = new URL(streetViewPanoramaUrl(34.056812345, -117.750439999)!);
    expect(destination.origin + destination.pathname).toBe('https://www.google.com/maps/@');
    expect(Object.fromEntries(destination.searchParams)).toEqual({
      api: '1', map_action: 'pano', viewpoint: '34.05681,-117.75044',
    });
    expect(calls).toEqual([]);
  });

  it('supports zero coordinates and rejects incomplete or invalid locations', async () => {
    const { streetViewPanoramaUrl } = await load();
    expect(streetViewPanoramaUrl(0, 0)).toContain('map_action=pano');
    expect(streetViewPanoramaUrl(0, undefined)).toBeNull();
    expect(streetViewPanoramaUrl(91, 0)).toBeNull();
    expect(streetViewPanoramaUrl(0, Infinity)).toBeNull();
    expect(streetViewPanoramaUrl(NaN, 0)).toBeNull();
  });
});

describe('cache key', () => {
  it('shares coverage while sizing each preview independently and suppressing blank placeholders', async () => {
    const { calls } = stubGoogle('OK');
    const { fetchStreetView } = await load();
    const inspector = await fetchStreetView(34, -118);
    const immersive = await fetchStreetView(34, -118, { width: 900, height: 400 });
    expect(calls).toHaveLength(1);
    expect(inspector?.url).toContain('size=640x320');
    expect(immersive?.url).toContain('size=640x400');
    expect(immersive?.url).toContain('return_error_code=true');
  });

  it('buckets coordinates within a cell into one lookup', async () => {
    const { calls } = stubGoogle('OK', { date: '2018-04' });
    const { fetchStreetView } = await load();

    // Four decimal places is ~11 m: the same building entrance, reached by
    // memories geocoded a few metres apart.
    const a = await fetchStreetView(34.05681, -117.75042);
    const b = await fetchStreetView(34.05684, -117.75038);

    expect(calls).toHaveLength(1);
    expect(b).toEqual(a);
  });

  it('keeps genuinely different places apart', async () => {
    const { calls } = stubGoogle('OK', { date: '2018-04' });
    const { fetchStreetView } = await load();

    await fetchStreetView(34.0568, -117.7504);
    await fetchStreetView(34.0578, -117.7504); // ~110 m up the street

    expect(calls).toHaveLength(2);
  });

  it('remembers that a place had no panorama, and stops asking', async () => {
    const { calls } = stubGoogle('ZERO_RESULTS');
    const { fetchStreetView } = await load();

    expect(await fetchStreetView(37.7749, -122.4194)).toBeNull();
    expect(await fetchStreetView(37.7749, -122.4194)).toBeNull();

    expect(calls).toHaveLength(1);
  });
});

describe('in-flight dedupe', () => {
  it('shares one request between concurrent callers at one place', async () => {
    const { calls, open } = stubGoogle('OK', { date: '2018-04', gated: true });
    const { fetchStreetView } = await load();

    // The desktop inspector and the immersive plate can want the same venue in
    // the same tick; without the in-flight map that is two metadata calls for
    // one place, and two textures built from the answer.
    const both = Promise.all([
      fetchStreetView(34.05681, -117.75042),
      fetchStreetView(34.05683, -117.75041),
    ]);
    expect(calls).toHaveLength(1);

    open();
    const [first, second] = await both;
    expect(first).toEqual(second);
    expect(calls).toHaveLength(1);
  });

  it('does not merge concurrent callers at different places', async () => {
    const { calls, open } = stubGoogle('OK', { gated: true });
    const { fetchStreetView } = await load();

    const both = Promise.all([
      fetchStreetView(34.0568, -117.7504),
      fetchStreetView(51.5074, -0.1278),
    ]);
    expect(calls).toHaveLength(2);

    open();
    await both;
    expect(calls).toHaveLength(2);
  });
});

describe('Street View panorama inside Atlas', () => {
  it('uses the Embed location syntax with a bounded search and no story identifiers', async () => {
    const { streetViewEmbedUrl } = await load();
    const url = new URL(streetViewEmbedUrl(40.760003, -73.980004, 'test/browser')!);
    expect(url.origin + url.pathname).toBe('https://www.google.com/maps/embed/v1/streetview');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      location: '40.76000,-73.98000', key: 'test/browser', radius: '120', fov: '85',
    });
  });

  it('does not build an unusable frame for missing credentials or invalid coordinates', async () => {
    const { streetViewEmbedUrl } = await load();
    expect(streetViewEmbedUrl(40, 10, '  ')).toBeNull();
    expect(streetViewEmbedUrl(0, 181, 'example')).toBeNull();
    expect(streetViewEmbedUrl(91, 0, 'example')).toBeNull();
    expect(streetViewEmbedUrl(0, undefined, 'example')).toBeNull();
    expect(streetViewEmbedUrl(NaN, -120, 'example')).toBeNull();
    expect(streetViewEmbedUrl(0, 0, 'example')).toContain('location=0.00000%2C0.00000');
  });
});
