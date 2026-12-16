import { afterEach, describe, expect, it, vi } from 'vitest';
import { nearbyStreet, streetClient, streetGrid, parseStreetMeta, nextStreet } from '../src/renderers/xr/streetTiles.js';

const meta = {
  panoId: 'one', heading: 12, tilt: 89, roll: 1,
  tileWidth: 512, tileHeight: 512, imageWidth: 13312, imageHeight: 6656,
  reportProblemLink: 'https://cbks0.googleapis.com/cbk?output=report', copyright: '© Test',
  links: [{ panoId: 'two', heading: 359 }, { panoId: 'three', heading: 182 }],
};
const signal = new AbortController().signal;
afterEach(() => vi.unstubAllGlobals());

describe('immersive Google Street View', () => {
  it('crops padding and chooses a single bounded level for the device', () => {
    expect(streetGrid(meta, 8192)).toEqual({ width: 3328, height: 1664, cols: 7, rows: 4, z: 3 });
    expect(streetGrid(meta, 2048)).toEqual({ width: 1664, height: 832, cols: 4, rows: 2, z: 2 });
    expect(() => streetGrid(meta, 512)).toThrow();
  });
  it('walks through north and does not take a rear link by accident', () => {
    expect(nextStreet(meta.links, 2)?.panoId).toBe('two');
    expect(nextStreet(meta.links, -181)?.panoId).toBe('three');
    expect(nextStreet([meta.links[0]], 163)).toBeUndefined();
  });
  it('requires credible attribution, correct shape and safe problem-report URL', () => {
    for (const bad of [{ copyright: '' }, { imageWidth: 123 }, { tileHeight: 0 },
      { reportProblemLink: 'https://google.com.example.org/report' }, { reportProblemLink: 'javascript:alert(0)' }])
      expect(() => parseStreetMeta({ ...meta, ...bad })).toThrow();
    expect(parseStreetMeta({ ...meta, links: [null, { panoId: 'one', heading: 26 }, ...meta.links] }).links).toEqual(meta.links);
  });
  it('makes no request without a deliberate valid location and does not send coordinates to a disabled project', async () => {
    const request = vi.fn(async () => new Response(null, { status: 404 }));
    const load = streetClient('fixture', request);
    expect(request).not.toHaveBeenCalled();
    await expect(load({ lat: 200, lon: 2 }, signal, 2048)).rejects.toThrow('coverage');
    expect(request).not.toHaveBeenCalled();
    await expect(load({ lat: 40, lon: -73 }, signal, 2048)).rejects.toThrow('access');
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('cancels on exit, differentiates unavailable streets and quota failures', async () => {
    const request = vi.fn().mockResolvedValueOnce(Response.json({ session: 'test' }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 429 }));
    const load = streetClient('fixture', request);
    const place = { lat: 40, lon: -73 };
    await expect(load(place, AbortSignal.abort(), 2048)).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
    await expect(load(place, signal, 2048)).rejects.toThrow('coverage');
    await expect(load(place, signal, 2048)).rejects.toThrow('quota');
    expect(request).toHaveBeenCalledTimes(3);
  });
  it('only searches for connected roads by request, wrapping at the dateline', async () => {
    const point = { lat: 0, lon: 179.99999 };
    const probes = nearbyStreet(point, 90);
    expect(Number(probes[0].lng)).toBeCloseTo(-179.99967, 4);
    expect(probes).toHaveLength(4);
    const request = vi.fn().mockResolvedValueOnce(Response.json({session: 'test'}))
      .mockResolvedValueOnce(Response.json({ ...meta, links: [] }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(Response.json(meta))
      .mockResolvedValueOnce(Response.json({ ...meta, panoId: 'no-way-out', links: [] }));
    const load = streetClient('fixture', request);
    await expect(load({ ...point, findRoad: { heading: 90, exclude: 'one' } }, signal, 4096))
      .rejects.toThrow('coverage');
    expect(request).toHaveBeenCalledTimes(5);
    expect(request.mock.calls.slice(1).every(([url]) => url.pathname.endsWith('/metadata'))).toBe(true);
  });
  it('preserves one session, requests only the visible panorama and closes every bitmap', async () => {
    const close = vi.fn(), drawImage = vi.fn();
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ drawImage }) }) });
    vi.stubGlobal('createImageBitmap', async () => ({ close }));
    const request = vi.fn(async (url: URL, init: RequestInit) => {
      expect(url.origin).toBe('https://tile.googleapis.com');
      expect(init).toMatchObject({ cache: 'no-store', credentials: 'omit', referrerPolicy: 'strict-origin' });
      if (url.pathname.endsWith('/createSession')) return Response.json({ session: 'test' });
      if (url.pathname.endsWith('/metadata')) return Response.json({ ...meta, panoId: url.searchParams.get('panoId') || 'one' });
      return new Response('fixture');
    });
    const load = streetClient('fixture', request as unknown as typeof fetch);
    await load({ lat: 41, lon: -73 }, signal, 2048);
    expect(drawImage).toHaveBeenCalledTimes(8);
    await load({ panoId: 'two' }, signal, 2048);
    expect(close).toHaveBeenCalledTimes(16);
    const urls = request.mock.calls.map(([url]) => url);
    expect(urls.filter(u => u.pathname.endsWith('/createSession'))).toHaveLength(1);
    expect(urls.filter(u => u.searchParams.has('lat'))).toHaveLength(1);
    expect(urls.at(-1)?.searchParams.get('panoId')).toBe('two');
  });
});
