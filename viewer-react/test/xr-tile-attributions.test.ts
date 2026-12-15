import { describe, expect, it, vi } from 'vitest';
import { watchTileAttributions, type TileAttributionFeed } from '../src/renderers/xr/tileAttributions.js';

describe('XR visible imagery credits', () => {
  it('refreshes when visible tiles change, batches events, and stops after cleanup', async () => {
    const listeners = new Map<string, Set<() => void>>();
    let credits: { type: string; value: string }[] = [];
    const feed: TileAttributionFeed = {
      read: () => credits,
      listen: (event, callback) => {
        const callbacks = listeners.get(event) ?? new Set();
        callbacks.add(callback);
        listeners.set(event, callbacks);
        return () => callbacks.delete(callback);
      },
    };
    const publish = vi.fn();
    const stop = watchTileAttributions(feed, ['Imagery © Google'], publish);
    expect(publish).toHaveBeenCalledWith(['Imagery © Google']);

    credits = [{ type: 'string', value: 'Map data © provider' }];
    listeners.get('tile-visibility-change')?.forEach((callback) => callback());
    listeners.get('tile-visibility-change')?.forEach((callback) => callback());
    await Promise.resolve();
    expect(publish).toHaveBeenCalledTimes(2);
    expect(publish).toHaveBeenLastCalledWith(['Imagery © Google', 'Map data © provider']);

    listeners.get('load-tileset')?.forEach((callback) => callback());
    await Promise.resolve();
    expect(publish).toHaveBeenCalledTimes(2);
    stop();
    credits = [{ type: 'string', value: 'Another provider' }];
    listeners.get('tile-visibility-change')?.forEach((callback) => callback());
    await Promise.resolve();
    expect(publish).toHaveBeenCalledTimes(2);
  });
});
