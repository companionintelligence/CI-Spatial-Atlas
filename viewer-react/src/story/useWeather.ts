import { useEffect, useState } from 'react';
import { fetchMemoryWeather, weatherFromMetadata, type MemoryWeather } from '../memory/weather.js';
import type { AtlasMemory } from '../model/atlasModel.js';

/** Historical weather for the current place; null while unknown or unavailable. */
export function useWeather(memory: AtlasMemory | null): MemoryWeather | null {
  const key = memory ? `${memory.id}:${memory.timeMs}:${memory.lat}:${memory.lon}` : '';
  const [result, setResult] = useState<{ key: string; weather: MemoryWeather | null }>({ key: '', weather: null });

  useEffect(() => {
    setResult({ key, weather: weatherFromMetadata(memory?.weather) });
    if (!memory || memory.lat == null || memory.lon == null) return;
    const ac = new AbortController();
    let cancelled = false;
    void fetchMemoryWeather(memory.lat, memory.lon, memory.timeMs, ac.signal, memory.weather).then((w) => {
      if (!cancelled) setResult({ key, weather: w });
    });
    return () => { cancelled = true; ac.abort(); };
  }, [key, memory?.weather]);

  // Never paint the previous place's conditions on a newly selected location
  // while its archive request is still pending.
  return result.key === key ? result.weather : weatherFromMetadata(memory?.weather);
}
