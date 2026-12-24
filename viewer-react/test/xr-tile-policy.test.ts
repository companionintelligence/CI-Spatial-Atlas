import { describe, expect, it } from 'vitest';
import { failedTileSource, nextAutoTileSource, tilePolicy } from '../src/renderers/xr/tilePolicy.js';

describe('hybrid globe detail', () => {
  it('keeps complete orbit imagery and streams Google 3D tiles only near places', () => {
    expect(nextAutoTileSource('satellite', 0.45)).toBe('satellite');
    expect(nextAutoTileSource('satellite', 7)).toBe('satellite');
    expect(nextAutoTileSource('satellite', 9)).toBe('google');
    expect(nextAutoTileSource('google', 6)).toBe('google');
    expect(nextAutoTileSource('google', 2)).toBe('satellite');
  });
});

describe('XR tile provider selection', () => {
  it.each([null, 'auto', 'hybrid', 'unexpected'])('defers %s detail until a deliberate zoom or flight', wanted => {
    const policy = tilePolicy(wanted, true, true);
    expect(policy.source).toBe('satellite');
    expect(policy.hybrid).toBe(true);
    expect(policy.near).toBe('google');
    expect(policy.backup).toBe('ion-google');
  });

  it('tries direct then ion, and stops retrying if neither account can load imagery', () => {
    const direct = tilePolicy('google', true, true);
    expect(direct.source).toBe('google');
    const ion = failedTileSource(direct, 'google', true);
    expect(ion.source).toBe('ion-google');
    expect(failedTileSource(ion, 'google')).toBe(ion);
    const fallback = failedTileSource(ion, 'ion-google');
    expect(fallback).toMatchObject({ source: 'satellite', near: null, backup: null });
    expect(failedTileSource(fallback, 'ion-google')).toBe(fallback);
  });

  it('remembers the available near source when returning from orbit', () => {
    const policy = failedTileSource({ ...tilePolicy('hybrid', true, true), source: 'google' }, 'google', true);
    expect(policy.near).toBe('ion-google');
    expect(nextAutoTileSource(policy.source, 2, policy.near!)).toBe('satellite');
    expect(nextAutoTileSource('satellite', 9, policy.near!)).toBe('ion-google');
  });

  it('uses a configured ion token without requiring a Maps key', () => {
    expect(tilePolicy('ion-google', false, true).source).toBe('ion-google');
    expect(tilePolicy('google', false, true).source).toBe('ion-google');
    expect(tilePolicy(null, false, true)).toMatchObject({ source: 'satellite', near: 'ion-google' });
  });

  it('never substitutes a different paid route for an explicit ion or satellite request', () => {
    expect(tilePolicy('ion-google', true, false)).toMatchObject({ source: 'satellite', near: null });
    expect(tilePolicy('satellite', true, true)).toMatchObject({ source: 'satellite', near: null, hybrid: false });
    // How shared links ask for it. They must not turn into a paid tileset.
    expect(tilePolicy('esri', true, true)).toEqual(tilePolicy('satellite', true, true));
    expect(tilePolicy(null, false, false)).toMatchObject({ source: 'satellite', near: null });
    expect(failedTileSource(tilePolicy('google', true, false), 'google').source).toBe('satellite');
  });
});
