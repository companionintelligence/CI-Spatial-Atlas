import { useMemo, useSyncExternalStore } from 'react';
import type { MemoryWeather } from '../memory/weather.js';
import { subscribeWeather, weatherAt, weatherRevision } from '../memory/stationWeather.js';
import type { AtlasMemory } from '../model/atlasModel.js';

/** Reading or playing a memory never sends its position or date anywhere.
 * The inspector can explicitly retrieve a station archive for the open tab.
 * Re-check station calendar dates at quarter hours for fractional offsets. */
export function useWeather(memory: AtlasMemory | null, timeMs?: number | null): MemoryWeather | null {
  const revision = useSyncExternalStore(subscribeWeather, weatherRevision, weatherRevision);
  const ms = timeMs != null && Number.isFinite(timeMs) ? timeMs : memory?.timeMs;
  const stamp = ms != null ? Math.floor(ms / 900_000) * 900_000 : undefined;
  return useMemo(() => memory ? weatherAt(memory, stamp) : null, [memory, stamp, revision]);
}
