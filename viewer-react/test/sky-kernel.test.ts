import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { volumeLevels } from '../src/renderers/sky/kernel.js';
import { KERNEL_SOURCE_SHA256 } from '../src/renderers/sky/kernelSource.js';

const file = (path: string) => readFileSync(new URL(path, import.meta.url));

interface Kernel {
  memory: WebAssembly.Memory;
  cloud_volume_bytes(size: number): number;
  bake_cloud_volume(size: number, seed: number): number;
  bake_transmittance(width: number, height: number): number;
  bake_multiscatter(size: number): number;
}
let kernel: Kernel;
const copy = (at: number, bytes: number) => new Uint8Array(kernel.memory.buffer, at, bytes).slice();
const decode = (byte: number) => (byte / 255) ** 2;

beforeAll(async () => {
  const { instance } = await WebAssembly.instantiate(file('../src/renderers/sky/sky_kernel.wasm'), {});
  kernel = instance.exports as unknown as Kernel;
});

describe('the committed sky kernel', () => {
  it('was built from the committed Rust source', () => {
    const source = file('../wasm/src/lib.rs').toString('utf8').replaceAll('\r', '');
    expect(createHash('sha256').update(source).digest('hex'), 'run viewer-react/wasm/build.sh').toBe(KERNEL_SOURCE_SHA256);
  });

  it('dims blue light most, and a high sun least', () => {
    const table = copy(kernel.bake_transmittance(256, 64), 256 * 64 * 4);
    const brightest = [0, 1, 2].map(channel => {
      let best = 0;
      for (let x = 0; x < 256; x++) best = Math.max(best, decode(table[x * 4 + channel]!));
      return best;
    });
    // Clear air passes most of an overhead sun: about 94, 87 and 77 percent.
    expect(brightest[0]).toBeGreaterThan(brightest[1]!);
    expect(brightest[1]).toBeGreaterThan(brightest[2]!);
    expect(brightest[2]).toBeGreaterThan(0.6);
    expect(brightest[0]).toBeLessThanOrEqual(1);
  });

  it('gives multiple scattering a day side and a dark night side', () => {
    const table = copy(kernel.bake_multiscatter(32), 32 * 32 * 4);
    const ends = [table[2]!, table[31 * 4 + 2]!];
    expect(Math.max(...ends)).toBeGreaterThan(20);
    expect(Math.min(...ends)).toBeLessThan(10);
  });

  it('bakes the same tiling cloud volume every time, with a full mip chain', () => {
    const size = 32, bytes = kernel.cloud_volume_bytes(size);
    const first = copy(kernel.bake_cloud_volume(size, 137), bytes);
    expect(copy(kernel.bake_cloud_volume(size, 137), bytes)).toEqual(first);
    expect(copy(kernel.bake_cloud_volume(size, 138), bytes)).not.toEqual(first);

    const levels = volumeLevels({ volume: first, size });
    expect(levels.map(level => level.length)).toEqual([32, 16, 8, 4, 2, 1].map(n => n ** 3 * 2));
    expect(levels.reduce((sum, level) => sum + level.length, 0)).toBe(bytes);

    // The step across the wrap must look like any other step, or a seam shows.
    const at = (x: number, y: number, z: number) => first[(z * size * size + y * size + x) * 2]!;
    let wrap = 0, inside = 0;
    for (let z = 0; z < size; z++) for (let y = 0; y < size; y++) {
      wrap += Math.abs(at(0, y, z) - at(size - 1, y, z));
      inside += Math.abs(at(16, y, z) - at(15, y, z));
    }
    expect(wrap).toBeLessThan(inside * 1.6);
  });
});
