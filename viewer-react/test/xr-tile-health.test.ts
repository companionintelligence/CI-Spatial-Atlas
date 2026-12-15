import { describe, expect, it } from 'vitest';
import { createTileHealth, recordTileError, recordTileModel } from '../src/renderers/xr/tileHealth.js';

describe('XR tile source fallback', () => {
  it('falls back immediately when the root tileset fails', () => {
    const health = createTileHealth();
    expect(recordTileError(health, true, 100)).toBe(true);
    expect(recordTileError(health, true, 101)).toBe(false);
  });

  it('falls back when detail tiles fail after a coarse model succeeded', () => {
    const health = createTileHealth();
    expect(recordTileModel(health)).toBe(true);
    expect(recordTileError(health, false, 100)).toBe(false);
    expect(recordTileError(health, false, 200)).toBe(false);
    expect(recordTileError(health, false, 300)).toBe(true);
    expect(recordTileError(health, false, 400)).toBe(false);
  });

  it('keeps isolated errors from triggering fallback', () => {
    const health = createTileHealth();
    expect(recordTileError(health, false, 100)).toBe(false);
    expect(recordTileModel(health)).toBe(true);
    expect(recordTileError(health, false, 200)).toBe(false);
    expect(recordTileError(health, false, 10_301)).toBe(false);
    expect(recordTileError(health, false, 10_302)).toBe(false);
  });
});
