import type { HistoricalAtmospherePreset } from '../historicalAtmosphere.js';

/** The sky pass's decisions, kept apart from Cesium so they can be tested. */
export type SkyQuality = 'high' | 'medium' | 'low';

export interface CloudDeck {
  /** 0..1 of the local sky. */
  cover: number;
  /** Kilometres above the ground. */
  base: number;
  top: number;
  /** Fog extinction per kilometre at the ground. */
  fog: number;
  /** Multiplier on the ground's brightness under the deck. */
  dim: number;
  /** Kilometres per second. Quicker than life so that drift can be seen. */
  wind: number;
}

/** Turn a station report into a deck. Reports carry cloud amount and type of
 * weather only, so the heights are typical ones, not measurements. */
export function cloudDeck(preset: HistoricalAtmospherePreset | null): CloudDeck {
  if (!preset) return { cover: 0, base: 1.4, top: 2.6, fog: 0, dim: 1, wind: 0 };
  const { cloudCover: cover, precipitation: { kind, intensity }, thunder, foggy } = preset;
  const wet = kind !== 'none';
  return {
    cover,
    base: thunder ? 0.9 : wet ? 1.0 : 1.4,
    top: thunder ? 6.5 : wet ? 3.4 : 1.4 + 1.1 + cover * 0.5,
    fog: (foggy ? 0.3 : 0) + (kind === 'snow' ? 0.03 + 0.09 * intensity : kind === 'rain' ? 0.015 + 0.045 * intensity : 0),
    dim: 1 - 0.16 * cover - 0.1 * intensity,
    wind: 0.012 + Math.min(120, Math.max(0, preset.windSpeedKmh ?? 8)) / 3600 * 6,
  };
}

/** The illustrative global clouds belong to the view from orbit. They clear
 * before the map is close enough to read. */
export function orbitalClouds(height: number): number {
  if (!Number.isFinite(height)) return 0;
  const t = Math.min(1, Math.max(0, (height - 1_300_000) / 3_200_000));
  return t * t * (3 - 2 * t);
}

/** A starting point only. The frame governor lowers it if frames run long. */
export function skyQuality(device: { deviceMemory?: number; hardwareConcurrency?: number; maxTouchPoints?: number }): SkyQuality {
  const { deviceMemory = 8, hardwareConcurrency = 8, maxTouchPoints = 0 } = device;
  if (deviceMemory <= 3 || hardwareConcurrency <= 4) return 'low';
  return maxTouchPoints > 2 || deviceMemory <= 4 ? 'medium' : 'high';
}
