import * as Cesium from 'cesium';
import { describe, expect, it } from 'vitest';
import { AMBIENT_FPS, DETAIL, frameRate, IDLE_FPS, tooSlow } from '../src/renderers/frameGovernor.js';
import { dropCount } from '../src/renderers/gpuPrecipitation.js';
import { weatherScenePreset } from '../src/renderers/historicalAtmosphere.js';
import { aboveHorizon, anchorAboveHorizon, horizonAnchor } from '../src/renderers/horizon.js';
import { lightning, strike } from '../src/renderers/lightning.js';
import { cloudDeck, orbitalClouds, skyQuality } from '../src/renderers/sky/model.js';
import type { MemoryWeather } from '../src/memory/weather.js';

const report = (code: number, extras: Partial<MemoryWeather> = {}) =>
  weatherScenePreset({ tempC: 12, code, label: 'Test', source: 'open-meteo-reanalysis', ...extras });

describe('cloud deck', () => {
  it('is empty without a report', () => {
    expect(cloudDeck(null)).toMatchObject({ cover: 0, fog: 0, dim: 1 });
  });

  it('builds a tall, low deck for a storm and fog only where it was reported', () => {
    const fair = cloudDeck(report(2, { cloudCoverPct: 40 }));
    const storm = cloudDeck(report(95, { cloudCoverPct: 90, precipitationMm: 6 }));
    const fog = cloudDeck(report(45, { cloudCoverPct: 80 }));
    expect(storm.top - storm.base).toBeGreaterThan(fair.top - fair.base);
    expect(storm.base).toBeLessThan(fair.base);
    expect(fair.fog).toBe(0);
    expect(fog.fog).toBeGreaterThan(storm.fog);
    for (const deck of [fair, storm, fog]) expect(deck.dim).toBeGreaterThan(0.6);
  });

  it('marks only WMO 95 to 99 as thunder', () => {
    expect([80, 94, 95, 96, 99].map(code => !!report(code)?.thunder)).toEqual([false, false, true, true, true]);
  });

  it('clears the illustrative global clouds before the map is close enough to read', () => {
    expect(orbitalClouds(900_000)).toBe(0);
    expect(orbitalClouds(17_000_000)).toBe(1);
    expect(orbitalClouds(Number.NaN)).toBe(0);
  });

  it('starts small devices at a lower quality', () => {
    expect(skyQuality({ deviceMemory: 2 })).toBe('low');
    expect(skyQuality({ deviceMemory: 8, hardwareConcurrency: 8, maxTouchPoints: 5 })).toBe('medium');
    expect(skyQuality({ deviceMemory: 8, hardwareConcurrency: 16 })).toBe('high');
  });
});

describe('lightning', () => {
  it('never flashes more than three times in any second', () => {
    for (const value of [0, 0.5, 0.999]) {
      const bolt = lightning(() => value);
      const rises: number[] = [];
      let last = 0, rising = false;
      for (let now = 0; now < 120_000; now += 4) {
        const { strength } = bolt(now);
        if (strength > last && !rising) { rises.push(now); rising = true; }
        else if (strength < last) rising = false;
        last = strength;
      }
      expect(rises.length).toBeGreaterThan(4);
      rises.forEach((at, i) => expect(rises.filter((other, j) => j >= i && other < at + 1000).length).toBeLessThanOrEqual(3));
    }
  });

  it('is dark before and after a strike', () => {
    expect([strike(-1), strike(901), strike(Infinity)]).toEqual([0, 0, 0]);
  });
});

describe('precipitation', () => {
  it('draws nothing in dry weather and more in heavier rain, within a bound', () => {
    const pixels = 1920 * 1080;
    expect(dropCount(0, pixels)).toBe(0);
    expect(dropCount(Number.NaN, pixels)).toBe(0);
    expect(dropCount(0.2, pixels)).toBeLessThan(dropCount(0.9, pixels));
    expect(dropCount(5, 1e9)).toBeLessThanOrEqual(21_000);
    expect(dropCount(0.7, pixels) % 3).toBe(0);
  });
});

describe('frame governor', () => {
  it('follows the display while active, then rests', () => {
    expect(frameRate({ now: 1000, lastActive: 500, ambient: false })).toBeUndefined();
    expect(frameRate({ now: 9000, lastActive: 500, ambient: true })).toBe(AMBIENT_FPS);
    expect(frameRate({ now: 9000, lastActive: 500, ambient: false })).toBe(IDLE_FPS);
  });

  it('ignores short runs and upload stalls, and catches a slow run', () => {
    expect(tooSlow(Array(20).fill(60))).toBe(false);
    expect(tooSlow([...Array(50).fill(16), ...Array(8).fill(300)])).toBe(false);
    expect(tooSlow(Array(50).fill(34))).toBe(true);
    expect(DETAIL.at(-1)!.scale).toBeGreaterThanOrEqual(0.7);
  });
});

it('agrees with the plain horizon test for stored anchors', () => {
  const stored = new Float64Array(4);
  let visible = 0;
  for (let lon = -180; lon < 180; lon += 7) for (let lat = -88; lat <= 88; lat += 11) {
    const anchor = Cesium.Cartesian3.fromDegrees(lon, lat, 30);
    horizonAnchor(anchor, stored, 0);
    for (const height of [2, 900_000, 2e7]) {
      const eye = Cesium.Cartesian3.fromDegrees(12, 40, height);
      expect(anchorAboveHorizon(eye, stored, 0)).toBe(aboveHorizon(eye, anchor));
      visible += +aboveHorizon(eye, anchor);
    }
  }
  expect(visible).toBeGreaterThan(50);
});
