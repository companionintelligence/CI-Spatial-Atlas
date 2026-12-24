import type { MemoryWeather } from '../memory/weather.js';

/** A subtle, reversible suggestion for the focused place's historical sky.
 * The renderer owns the original Cesium values and restores them for `null`.
 * Open-Meteo's reanalysis is a regional estimate, so this must not pretend to
 * reproduce exact clouds at a particular street or obscure the map. */
export interface HistoricalAtmospherePreset {
  sky: {
    /** Add to the original SkyAtmosphere shift. */
    brightnessShift: number;
    /** Add to the original SkyAtmosphere shift. */
    saturationShift: number;
  };
  fog: {
    /** Multiply scene.fog.visualDensityScalar, never its tile-culling density. */
    visualDensityMultiplier: number;
    /** Suggested scene.fog.minimumBrightness, 0..1. */
    minimumBrightness: number;
  };
  /** 0..1; useful for a local cloud layer when one is available. */
  cloudCover: number;
  precipitation: { kind: 'none' | 'rain' | 'snow'; intensity: number };
  /** Multiplier for a directional sun light, not Cesium's astronomical position. */
  sunlightMultiplier: number;
  windSpeedKmh?: number;
  /** The report names a thunderstorm. */
  thunder: boolean;
  /** The report names fog. */
  foggy: boolean;
}

const clamp = (n: number, min: number, max: number): number => Math.min(max, Math.max(min, n));

function codeCloudCover(code: number): number {
  if (code < 0) return 0; // A temperature-only report has no cloud signal.
  if (code === 0) return 0.05;
  if (code === 1) return 0.25;
  if (code === 2) return 0.55;
  if (code === 3) return 0.90;
  if (code === 45 || code === 48) return 0.85;
  return 0.80;
}

export function weatherScenePreset(weather: MemoryWeather | null): HistoricalAtmospherePreset | null {
  if (!weather) return null;
  const cloud = weather.cloudCoverPct === undefined
    ? codeCloudCover(weather.code)
    : clamp(weather.cloudCoverPct / 100, 0, 1);
  const snowfall = Math.max(0, weather.snowfallCm ?? 0);
  const rain = Math.max(0, weather.precipitationMm ?? 0);
  const snowCode = (weather.code >= 71 && weather.code <= 77) || weather.code === 85 || weather.code === 86;
  const rainCode = (weather.code >= 51 && weather.code <= 67) || (weather.code >= 80 && weather.code <= 82) || weather.code >= 95;
  const kind = snowfall > 0 || snowCode ? 'snow' : rain > 0 || rainCode ? 'rain' : 'none';
  // The archive's precipitation and snowfall are preceding-hour totals, not
  // instantaneous particle counts. Keep simulated effects subdued.
  const precipitation = kind === 'snow'
    ? clamp(snowfall / 6 || (snowCode ? 0.2 : 0), 0, 1)
    : kind === 'rain' ? clamp(rain / 8 || (rainCode ? 0.2 : 0), 0, 1) : 0;
  const fog = weather.code === 45 || weather.code === 48 ? 1 : 0;
  return {
    sky: {
      brightnessShift: cloud || precipitation ? -0.10 * cloud - 0.03 * precipitation : 0,
      saturationShift: cloud ? -0.08 * cloud : 0,
    },
    fog: {
      visualDensityMultiplier: 1 + 0.65 * fog + 0.12 * cloud,
      minimumBrightness: 0.03 + 0.03 * fog,
    },
    cloudCover: cloud,
    precipitation: { kind, intensity: precipitation },
    sunlightMultiplier: clamp(1 - 0.30 * cloud - 0.15 * precipitation, 0.5, 1),
    windSpeedKmh: weather.windSpeedKmh,
    thunder: weather.code >= 95 && weather.code <= 99,
    foggy: fog > 0,
  };
}
