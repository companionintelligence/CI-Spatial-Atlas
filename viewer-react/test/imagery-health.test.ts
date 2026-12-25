import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Cesium from 'cesium';
import { watchImageryHealth } from '../src/renderers/imageryHealth.js';
import { weatherWeight } from '../src/renderers/localWeather.js';
import { renderStarPeaks } from '../src/renderers/storySky.js';
import { offlineImagery } from '../src/renderers/basemaps.js';
import { layFloor } from '../src/renderers/offlineFloor.js';

describe('imagery arrival', () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('skips the 4K texture on small GPUs and falls back if the packaged photo stalls', async () => {
    vi.useFakeTimers();
    const nasa = vi.spyOn(Cesium.SingleTileImageryProvider, 'fromUrl').mockReturnValue(new Promise(() => {}));
    const bundled = {} as Cesium.TileMapServiceImageryProvider;
    const floor = vi.spyOn(Cesium.TileMapServiceImageryProvider, 'fromUrl').mockResolvedValue(bundled);
    await expect(offlineImagery(2048)).resolves.toBe(bundled);
    expect(nasa).not.toHaveBeenCalled();
    const stalled = offlineImagery(8192);
    await vi.advanceTimersByTimeAsync(2000);
    await expect(stalled).resolves.toBe(bundled);
    expect(nasa).toHaveBeenCalledOnce();
    expect(floor).toHaveBeenCalledTimes(2);
  });

  it('goes on without the bundled Earth when it is slow, and lays it when it comes', async () => {
    vi.useFakeTimers();
    let arrive!: (picture: Cesium.TileMapServiceImageryProvider) => void;
    vi.spyOn(Cesium.TileMapServiceImageryProvider, 'fromUrl').mockReturnValue(new Promise((resolve) => { arrive = resolve; }));
    const map = () => new Cesium.UrlTemplateImageryProvider({ url: 'https://example.test/{z}/{x}/{y}' });
    const imageryLayers = new Cesium.ImageryLayerCollection();
    imageryLayers.add(new Cesium.ImageryLayer(map()));
    const viewer = { scene: { maximumCubeMapSize: 2048 }, imageryLayers } as unknown as Cesium.Viewer;
    const states: string[] = [];
    let open = true;
    const laid = layFloor(viewer, () => open, (state) => { states.push(state); });
    await vi.advanceTimersByTimeAsync(3_900);
    expect(states).toEqual([]);
    await vi.advanceTimersByTimeAsync(200);
    expect(states).toEqual(['missing']);
    const picture = map() as Cesium.TileMapServiceImageryProvider;
    arrive(picture);
    await laid;
    expect(states).toEqual(['missing', 'there']);
    // Under what is already on the globe.
    expect(imageryLayers.get(0).imageryProvider).toBe(picture);
    expect(imageryLayers.length).toBe(2);

    // A globe that has been closed in the meantime gets nothing.
    const closed = layFloor(viewer, () => open, (state) => { states.push(state); });
    open = false;
    arrive(picture);
    await closed;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(states).toHaveLength(2);
    expect(imageryLayers.length).toBe(2);
  });

  it('waits for actual work and falls back once if the provider hangs', () => {
    vi.useFakeTimers();
    const provider = new Cesium.UrlTemplateImageryProvider({ url: 'https://example.test/{z}/{x}/{y}' });
    provider.requestImage = vi.fn().mockReturnValueOnce(undefined).mockReturnValue(new Promise(() => {}));
    const unavailable = vi.fn();
    watchImageryHealth(provider, unavailable, 100);
    expect(provider.requestImage(0, 0, 0)).toBeUndefined();
    vi.advanceTimersByTime(200);
    expect(unavailable).not.toHaveBeenCalled();
    provider.requestImage(0, 0, 0);
    provider.requestImage(1, 0, 0);
    vi.advanceTimersByTime(200);
    expect(unavailable).toHaveBeenCalledOnce();
    expect(provider.errorEvent.numberOfListeners).toBe(0);
  });

  it('does not count the time in which the page was too busy to take a picture', async () => {
    const provider = new Cesium.UrlTemplateImageryProvider({ url: 'https://example.test/{z}/{x}/{y}' });
    const wait = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });
    provider.requestImage = async () => { await wait(20); await wait(20); return {} as HTMLImageElement; };
    const unavailable = vi.fn();
    watchImageryHealth(provider, unavailable, 200);
    const picture = provider.requestImage(0, 0, 0);
    for (const start = performance.now(); performance.now() - start < 300;) { /* The first drawing. */ }
    await picture;
    await wait(250);
    expect(unavailable).not.toHaveBeenCalled();
  });

  it('ignores a late denial after a user switches basemaps', async () => {
    const provider = new Cesium.UrlTemplateImageryProvider({ url: 'https://example.test/{z}/{x}/{y}' });
    const unavailable = vi.fn();
    const dispose = watchImageryHealth(provider, unavailable);
    provider.errorEvent.raiseEvent({ error: { statusCode: 403 } });
    dispose();
    await Promise.resolve();
    expect(unavailable).not.toHaveBeenCalled();
  });

  it('keeps one place’s historical weather out of the globe overview', () => {
    expect(weatherWeight(2_000)).toBe(1);
    expect(weatherWeight(60_000)).toBeLessThan(1);
    expect(weatherWeight(60_000)).toBeGreaterThan(0);
    expect(weatherWeight(1_800_000)).toBe(0);
  });

  it('retains Tycho star positions and suppresses low-intensity compression noise', () => {
    const data = new Uint8ClampedArray(5 * 5 * 4).fill(11);
    data[12 * 4 + 1] = 170;
    data[13 * 4 + 1] = 105;
    renderStarPeaks(data, 5);
    expect(data[12 * 4 + 1]).toBeGreaterThan(160);
    expect(data[13 * 4 + 1]).toBe(data[0 * 4 + 1]);
  });
});
