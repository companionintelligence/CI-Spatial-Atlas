import { describe, expect, it, vi } from 'vitest';
import { orbitalExposure } from '../src/renderers/orbitalLight';
import { scheduleCue, type SoundCue } from '../src/story/sound';

describe('orbital atmosphere', () => {
  it('keeps extra scattering above the camera at surface scale', () => {
    for (const altitude of [NaN, -120, 0, 145, 18000, 160000]) expect(orbitalExposure(altitude)).toBe(0);
    expect(orbitalExposure(510000)).toBeCloseTo(.5);
    expect(orbitalExposure(26000000)).toBe(1);
  });
});
describe('audio cues', () => {
  it('schedules finite voices and a final fade without reusing a stopped node', () => {
    const names: SoundCue[] = ['fly','zoom','return','pause','open','arrive','save','select','play'];
    for (const name of names) {
      const starts: number[] = [], stops: number[] = [];
      const param = { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() };
      const node = () => ({
        frequency: param, gain: param, Q: {value: 0}, connect: (other: unknown) => other,
        start: (t: number) => starts.push(t), stop: (t: number) => stops.push(t),
      });
      const fake = {
        createBiquadFilter: node, createGain: node, createOscillator: node,
        sampleRate: 1000, createBuffer: () => ({getChannelData: () => new Float32Array(1000)}),
        createBufferSource: () => ({ ...node(), start: vi.fn() }),
      };
      scheduleCue(fake as unknown as BaseAudioContext, name, 4);
      expect(starts.length).toBeGreaterThan(0);
      expect(starts.length).toBe(stops.length);
      expect(starts[0]).toBe(4);
      for (const [i, end] of stops.entries()) expect(end).toBeGreaterThan(starts[i]!);
      expect(param.exponentialRampToValueAtTime).toHaveBeenCalled();
    }
  });
});
