import { describe, expect, it } from 'vitest';
import { nextAutoTileSource } from '../src/renderers/xr/tilePolicy.js';

describe('hybrid globe detail', () => {
  it('keeps complete orbit imagery and streams Google 3D tiles only near places', () => {
    expect(nextAutoTileSource('esri', 0.45)).toBe('esri');
    expect(nextAutoTileSource('esri', 7)).toBe('esri');
    expect(nextAutoTileSource('esri', 9)).toBe('google');
    expect(nextAutoTileSource('google', 6)).toBe('google');
    expect(nextAutoTileSource('google', 2)).toBe('esri');
  });
});
