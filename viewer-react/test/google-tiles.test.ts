import { describe, expect, it, vi } from 'vitest';
import { requestGoogleTiles } from '../src/renderers/googleTiles.js';

describe('Google Photorealistic 3D Tiles providers', () => {
  const live = () => true;
  it('opens only one session when direct access works', async () => {
    const ion = vi.fn();
    expect(await requestGoogleTiles(async () => 1, ion, live)).toEqual({ tiles: 1, source: 'direct' });
    expect(ion).not.toHaveBeenCalled();
  });
  it.each([401, 403, 404])('uses the ion entitlement on direct project failure %i', async statusCode => {
    const ion = vi.fn(async () => 2);
    expect(await requestGoogleTiles(async () => { throw { statusCode }; }, ion, live))
      .toEqual({ tiles: 2, source: 'ion' });
    expect(ion).toHaveBeenCalledOnce();
  });
  it('also supports a viewer with just ion', async () => {
    expect((await requestGoogleTiles(undefined, async () => 3, live)).tiles).toBe(3);
  });
  it.each([429, 503, undefined])('does not retry quota or network errors %s', async statusCode => {
    const error = { statusCode };
    const ion = vi.fn();
    await expect(requestGoogleTiles(async () => { throw error; }, ion, live)).rejects.toBe(error);
    expect(ion).not.toHaveBeenCalled();
  });
  it('drops a late denial after disabling buildings', async () => {
    const ion = vi.fn();
    await expect(requestGoogleTiles(async () => { throw { statusCode: 404 }; }, ion, () => false))
      .rejects.toMatchObject({ statusCode: 404 });
    expect(ion).not.toHaveBeenCalled();
  });
  it('passes the last denial to the modeled fallback', async () => {
    const deny = async () => { throw { statusCode: 403 }; };
    await expect(requestGoogleTiles(deny, undefined, live)).rejects.toMatchObject({ statusCode: 403 });
    await expect(requestGoogleTiles(deny, async () => { throw { statusCode: 401 }; }, live))
      .rejects.toMatchObject({ statusCode: 401 });
  });
});
