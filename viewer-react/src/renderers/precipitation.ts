import type { HistoricalAtmospherePreset } from './historicalAtmosphere.js';

export function particleField(preset: HistoricalAtmospherePreset, area: number) {
  const { kind, intensity } = preset.precipitation;
  if (kind === 'none' || intensity <= 0 || area <= 0) return [];
  const snow = kind === 'snow';
  const count = Math.round(Math.min(640, (120 + intensity * 440) * Math.min(1.5, Math.sqrt(area / 800_000))));
  // Seeded separately from the timeline. Reopening a memory retains its pattern.
  let seed = 137;
  const random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const wind = Math.min(1, Math.max(0, (preset.windSpeedKmh ?? 0) / 55));
  return Array.from({ length: count }, () => {
    const depth = random() ** 2;
    const speed = (snow ? 26 : 380) * (0.67 + 1.55 * depth + random() * 0.45);
    return {
      x: random(), y: random(), phase: random() * Math.PI * 2,
      speed, drift: wind * speed * (snow ? 1.35 : 0.42),
      width: (snow ? 0.85 : 0.55) + depth * (snow ? 2 : 0.9),
      opacity: (0.26 + depth * 0.74) * (snow ? 0.83 : 0.47),
    };
  });
}
