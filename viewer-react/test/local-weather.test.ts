import * as Cesium from 'cesium';
import { describe, expect, it, vi } from 'vitest';
import { boundedClouds } from '../src/renderers/localWeather.js';

type Command = { boundingVolume?: Cesium.BoundingSphere };

/** Stands in for Cesium's clouds, which add draw commands without bounds. */
function cesiumClouds(count: number) {
  return {
    update: (frame: { commandList: Command[] }) => {
      for (let i = 0; i < count; i++) frame.commandList.push({});
    },
    isDestroyed: () => false,
    destroy: vi.fn(),
  };
}

describe('clouds over a memory', () => {
  const bounds = new Cesium.BoundingSphere(new Cesium.Cartesian3(1, 2, 3), 40_000);

  it('get bounds, without which a phone cannot sort them and the map stops', () => {
    const other: Command = {};
    const frame = { commandList: [other] };
    boundedClouds(cesiumClouds(2) as unknown as Cesium.CloudCollection, bounds).update(frame);
    expect(frame.commandList.slice(1)).toEqual([{ boundingVolume: bounds }, { boundingVolume: bounds }]);
    // What was in the frame before them belongs to something else.
    expect(other).toEqual({});
  });

  it('are freed with their layer', () => {
    const clouds = cesiumClouds(0);
    boundedClouds(clouds as unknown as Cesium.CloudCollection, bounds).destroy();
    expect(clouds.destroy).toHaveBeenCalledOnce();
  });

  it('still come from Cesium without any, or this can go', async () => {
    const { readFile } = await import('node:fs/promises');
    const { createRequire } = await import('node:module');
    const engine = createRequire(createRequire(import.meta.url).resolve('cesium')).resolve('@cesium/engine/package.json');
    const source = await readFile(new URL('Source/Scene/CloudCollection.js', `file://${engine}`), 'utf8');
    expect(source).toContain('new DrawCommand()');
    expect(source).not.toMatch(/command\.boundingVolume/);
  });
});
