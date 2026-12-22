import { afterEach, describe, expect, it, vi } from 'vitest';
import { TilesRenderer } from '3d-tiles-renderer/three';
import { tileAccessFailure, registerPhotorealAuth } from '../src/renderers/xr/tileAuth.js';

import { failedTileSource, tilePolicy } from '../src/renderers/xr/tilePolicy.js';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('XR Cesium ion Google adapter', () => {
  it('uses the official external provider, hides the root key in events, and collects visible credits', async () => {
    vi.stubGlobal('window', { location: { href: 'https://atlas.test/' } });
    const calls: URL[] = [];
    vi.stubGlobal('fetch', async (address: string | URL) => {
      const url = new URL(address);
      calls.push(url);
      if (url.hostname === 'api.cesium.com') {
        return Response.json({
          externalType: '3DTILES',
          options: { url: 'https://tile.googleapis.com/v1/3dtiles/root.json?key=example-provider' },
        });
      }
      return Response.json({
        asset: { version: '1.0' }, geometricError: 1,
        root: { boundingVolume: { sphere: [0, 0, 0, 5] }, geometricError: 0,
          content: { uri: 'model.glb?session=testing' } },
      });
    });
    const renderer = new TilesRenderer();
    registerPhotorealAuth(renderer, 'ion-google', 'example-ion');
    expect(calls).toHaveLength(0);
    const roots: string[] = [];
    renderer.addEventListener('load-root-tileset', event => roots.push(event.url));
    renderer.update();
    await vi.waitFor(() => expect(roots).toHaveLength(1));
    expect(calls.map(url => url.origin + url.pathname)).toEqual([
      'https://api.cesium.com/v1/assets/2275207/endpoint', 'https://tile.googleapis.com/v1/3dtiles/root.json',
    ]);
    expect(calls[0]!.searchParams.get('access_token')).toBe('example-ion');
    expect(calls[1]!.searchParams.get('key')).toBe('example-provider');
    expect(calls[1]!.searchParams.has('access_token')).toBe(false);
    expect(roots).toEqual(['https://tile.googleapis.com/v1/3dtiles/root.json']);
    const tile = renderer.root!;
    tile.engineData.metadata = { asset: { copyright: 'Ground;Photos' } };
    renderer.visibleTiles.add(tile);
    renderer.dispatchEvent({ type: 'tile-visibility-change', tile, visible: true });
    expect(renderer.getAttributions()).toContainEqual(expect.objectContaining({
      type: 'string', value: 'Ground; Photos',
    }));
    renderer.visibleTiles.delete(tile);
    renderer.dispatchEvent({ type: 'tile-visibility-change', tile, visible: false });
    expect(renderer.getAttributions()).toHaveLength(0);
    renderer.dispose();
  });

  it.each([401, 403, 404, 429, 503])('opens a direct root once on %i and never retries quota failures via ion', async status => {
    const fetch = vi.fn(async () => new Response('Unavailable', { status }));
    vi.stubGlobal('fetch', fetch);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const renderer = new TilesRenderer();
    registerPhotorealAuth(renderer, 'google', 'example-maps');
    let policy = tilePolicy('google', true, true);
    renderer.addEventListener('load-error', event => {
      policy = failedTileSource(policy, 'google', tileAccessFailure(event.error) === 'denied');
    });
    renderer.update();
    await vi.waitFor(() => expect(policy.source).toBe(status < 429 ? 'ion-google' : 'satellite'));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls)).not.toContain('example-maps');
    if (status === 429) expect(policy.near).toBeNull();
    renderer.dispose();
  });

  it('emits a root failure on an ion denial, without calling Google', async () => {
    const fetch = vi.fn(async () => new Response('Denied', { status: 403 }));
    vi.stubGlobal('fetch', fetch);
    const renderer = new TilesRenderer();
    registerPhotorealAuth(renderer, 'ion-google', 'example-ion');
    const failed: string[] = [];
    renderer.addEventListener('load-error', event => { if (!event.tile) failed.push(String(event.url)); });
    renderer.update();
    await vi.waitFor(() => expect(failed).toHaveLength(1));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(failed[0]).not.toContain('example-ion');
    renderer.dispose();
  });
});
