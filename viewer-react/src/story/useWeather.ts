import { useEffect, useMemo, useState } from 'react';
import { fetchMemoryWeather, weatherFromMetadata, type MemoryWeather } from '../memory/weather.js';
import type { AtlasMemory } from '../model/atlasModel.js';

const hourOf = (ms: number) => Math.floor(ms / 3_600_000) * 3_600_000;

/** Estimate the sky at the playhead. Attached readings belong to the actual
 * memory hour only. Scrubbing across a year must not request every day. */
export function useWeather(memory: AtlasMemory | null, timeMs?: number | null): MemoryWeather | null {
  const lat = memory?.lat, lon = memory?.lon;
  const hour = memory ? hourOf(timeMs != null && Number.isFinite(timeMs) ? timeMs : memory.timeMs) : null;
  const attached = memory?.weather;
  const illustrative = !!attached && typeof attached === 'object' && 'illustrative' in attached && attached.illustrative === true;
  const metadata = memory && (illustrative || hour === hourOf(memory.timeMs)) ? attached : undefined;
  const local = useMemo(() => weatherFromMetadata(metadata), [metadata]);
  const key = memory ? `${memory.id}:${hour}:${lat}:${lon}` : '';
  const [result, setResult] = useState<{ key: string; weather: MemoryWeather | null; metadata: unknown }>();

  useEffect(() => {
    if (illustrative || hour == null || lat == null || lon == null) return;
    const ac = new AbortController();
    const timer = setTimeout(() => {
      void fetchMemoryWeather(lat, lon, hour, ac.signal, metadata).then((weather) => {
        if (!ac.signal.aborted) setResult({ key, weather, metadata });
      });
    }, 180);
    return () => { clearTimeout(timer); ac.abort(); };
  }, [key, lat, lon, hour, metadata, illustrative]);

  // Never paint the previous place's conditions on a newly selected location
  // while its archive request is still pending.
  return result?.key === key && result.metadata === metadata ? result.weather : local;
}
