import { describe, expect, it } from 'vitest';
import { weatherScenePreset } from '../src/renderers/historicalAtmosphere.js';
import type { MemoryWeather } from '../src/memory/weather.js';

const weather = (code: number, extras: Partial<MemoryWeather> = {}): MemoryWeather => ({
  tempC: 12, code, label: 'Test', source: 'open-meteo-reanalysis', ...extras,
});

describe('weatherScenePreset', () => {
  it('leaves the renderer alone without weather', () => {
    expect(weatherScenePreset(null)).toBeNull();
  });

  it('keeps clear conditions neutral', () => {
    const clear = weatherScenePreset(weather(0, { cloudCoverPct: 0 }));
    expect(clear?.cloudCover).toBe(0);
    expect(clear?.precipitation).toEqual({ kind: 'none', intensity: 0 });
    expect(clear?.sky.brightnessShift).toBe(0);
    expect(clear?.sunlightMultiplier).toBe(1);
    expect(clear?.fog.visualDensityMultiplier).toBe(1);
  });

  it('darkens an overcast rainy sky gently without touching tile-culling density', () => {
    const rainy = weatherScenePreset(weather(61, {
      cloudCoverPct: 90, precipitationMm: 4, windSpeedKmh: 22,
    }));
    expect(rainy?.cloudCover).toBe(0.9);
    expect(rainy?.precipitation).toEqual({ kind: 'rain', intensity: 0.5 });
    expect(rainy?.sky.brightnessShift).toBeGreaterThan(-0.15);
    expect(rainy?.sunlightMultiplier).toBeGreaterThan(0.5);
    expect(rainy?.fog.visualDensityMultiplier).toBeLessThan(1.2);
    expect(rainy?.windSpeedKmh).toBe(22);
    expect(rainy?.fog).not.toHaveProperty('density');
  });

  it('infers cloud and snow from WMO code when optional archive fields are missing', () => {
    const snow = weatherScenePreset(weather(75));
    expect(snow?.cloudCover).toBe(0.8);
    expect(snow?.precipitation.kind).toBe('snow');
    expect(snow?.precipitation.intensity).toBeGreaterThan(0);
  });

  it.each([80, 81, 82])('models showers (code %i) as rain, not snowfall', (code) => {
    expect(weatherScenePreset(weather(code))?.precipitation.kind).toBe('rain');
  });
});
