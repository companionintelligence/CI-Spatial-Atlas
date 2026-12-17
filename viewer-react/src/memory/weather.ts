/**
 * Shared weather types and the Open-Meteo adapter for noncommercial clients.
 * Atlas uses the local data in stationWeather by default. Archive values are modeled reanalysis, not an observation of a
 * person's exact street or a photograph of that day's sky.
 *
 * Open-Meteo's free, noncommercial archive endpoint is keyless and allows
 * browser requests. A commercial deployment needs a paid server-side API key.
 *
 * Deliberately the *archive*, not a forecast. These memories are years old; what
 * helps recreate "9:52 AM, October 2016" from the best available estimate,
 * not today's forecast. Reanalysis data starts in 1940 and lags real time
 * by several days, so very recent memories legitimately return nothing — treated as
 * "unknown" rather than an error.
 */

export interface WeatherDay {
  stationId: string;
  stationName: string;
  distanceKm: number;
  providers: string[];
  zone: string;
  /** Calendar day and Unix instant at this station. */
  date: string;
  instant: number;
  highC?: number;
  lowC?: number;
  precipitationMm?: number;
  hours: { epochHour: number; tempC: number | null; label: string; precipitationMm: number | null }[];
}

export interface MemoryWeather {
  day?: WeatherDay;
  /** Station hour explicitly chosen for one photo. The visit timestamp is unchanged. */
  overrideClock?: string;
  illustrative?: boolean;
  /** Celsius at the memory's hour. */
  tempC: number;
  /** WMO weather code, or -1 when no condition was reported. */
  code: number;
  label: string;
  /** Open-Meteo's hourly cloud fraction, 0..100. */
  cloudCoverPct?: number;
  /** Precipitation during the preceding hour, in millimetres. */
  precipitationMm?: number;
  /** Snowfall during the preceding hour, in centimetres. */
  snowfallCm?: number;
  /** Modeled wind speed 10 metres above ground, in km/h. */
  windSpeedKmh?: number;
  /** Mean shortwave radiation during the preceding hour, in W/m². */
  shortwaveRadiationWm2?: number;
  /** Distinguish Story-supplied metadata from a modeled archive estimate. */
  source: 'embedded' | 'open-meteo-reanalysis' | 'mixed' | 'meteostat';
  /** Required for archived weather. */
  attribution?: { text: string; url: string; licence: 'CC BY 4.0' };
}

export const OPEN_METEO_ATTRIBUTION = {
  text: 'Historical weather: Open-Meteo (modeled reanalysis)',
  url: 'https://open-meteo.com/',
  licence: 'CC BY 4.0',
} as const;

/** WMO 4677 weather codes, grouped to the distinctions a person would notice. */
export function labelFor(code: number): string {
  if (code < 0) return 'Sky unknown';
  if (code === 0) return 'Clear';
  if (code <= 2) return 'Partly cloudy';
  if (code === 3) return 'Overcast';
  if (code <= 48) return 'Fog';
  if (code <= 57) return 'Drizzle';
  if (code <= 67) return 'Rain';
  if (code <= 77) return 'Snow';
  if (code <= 82) return 'Showers';
  if (code <= 86) return 'Snow showers';
  return 'Thunderstorm';
}

/**
 * The hours the archive returned, kept whole rather than reduced to one
 * memory's answer. The cache is keyed by (place, day) and a day holds memories
 * at different hours — collapsing it to a single reading handed a 9 PM dinner
 * the weather of that morning's 9 AM meeting at the same venue.
 */
interface DayHours {
  /** UTC epoch seconds. UTC avoids the archive's fixed-offset DST ambiguity. */
  time: number[];
  tempC: (number | null)[];
  code: (number | null)[];
  cloudCover: (number | null)[];
  precipitation: (number | null)[];
  snowfall: (number | null)[];
  windSpeed: (number | null)[];
  shortwaveRadiation: (number | null)[];
}

const cache = new Map<string, DayHours | null>();
const inFlight = new Map<string, Promise<DayHours | null>>();

/**
 * One archive lookup per (place, day) — memories cluster heavily on both, so a
 * person's 50 visits to one venue would otherwise be 50 identical requests.
 */
function keyFor(lat: number, lon: number, day: string): string {
  return `${lat.toFixed(4)},${lon.toFixed(4)},${day}`;
}

/** The UTC calendar date of an instant, as the archive's `YYYY-MM-DD`. */
function utcDay(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

type EmbeddedFields = Partial<Pick<MemoryWeather,
  'tempC' | 'code' | 'cloudCoverPct' | 'precipitationMm' | 'snowfallCm' | 'windSpeedKmh' | 'shortwaveRadiationWm2'
>>;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

function numeric(value: unknown, min = -Infinity, max = Infinity): number | undefined {
  const n = typeof value === 'number' ? value
    : typeof value === 'string' && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim())
      ? Number(value.trim()) : undefined;
  return n !== undefined && Number.isFinite(n) && n >= min && n <= max ? n : undefined;
}

function weatherCode(value: unknown): number | undefined {
  const code = numeric(value, 0, 99);
  return code !== undefined && Number.isInteger(code) ? code : undefined;
}

/** Recognised fields in a Story's `media[].exif.weather` or item provenance.
 * Explicit units only: an unqualified "temperature" may be Fahrenheit. */
export function embeddedFields(raw: unknown): EmbeddedFields {
  const outer = record(raw);
  const data = record(outer?.weather) ?? outer;
  if (!data) return {};
  return {
    tempC: numeric(data.tempC ?? data.temperatureC ?? data.temperature_2m, -100, 70),
    code: weatherCode(data.code ?? data.weatherCode ?? data.weather_code),
    cloudCoverPct: numeric(data.cloudCoverPct ?? data.cloud_cover, 0, 100),
    precipitationMm: numeric(data.precipitationMm ?? data.precipitation, 0),
    snowfallCm: numeric(data.snowfallCm ?? data.snowfall, 0),
    windSpeedKmh: numeric(data.windSpeedKmh ?? data.wind_speed_10m, 0),
    shortwaveRadiationWm2: numeric(data.shortwaveRadiationWm2 ?? data.shortwave_radiation, 0),
  };
}

/** A complete local weather record can render immediately, even offline. */
export function weatherFromMetadata(raw: unknown): MemoryWeather | null {
  const fields = embeddedFields(raw);
  if (fields.tempC === undefined || fields.code === undefined) return null;
  const illustrated = !!raw && typeof raw === 'object' && 'illustrative' in raw && raw.illustrative === true;
  return { ...fields, ...(illustrated ? { illustrative: true } : {}), tempC: fields.tempC, code: fields.code, label: labelFor(fields.code), source: 'embedded' };
}

export async function fetchMemoryWeather(
  lat: number,
  lon: number,
  timeMs: number,
  signal?: AbortSignal,
  metadata?: unknown,
): Promise<MemoryWeather | null> {
  const local = weatherFromMetadata(metadata);
  // A complete attached reading needs no network at all.
  if (local && local.cloudCoverPct !== undefined && local.precipitationMm !== undefined &&
      local.snowfallCm !== undefined && local.windSpeedKmh !== undefined &&
      local.shortwaveRadiationWm2 !== undefined) return local;
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 ||
      !Number.isFinite(lon) || lon < -180 || lon > 180 ||
      !Number.isFinite(timeMs) || timeMs < Date.UTC(1940, 0, 1) ||
      timeMs > Date.now() || signal?.aborted) return local;

  const key = keyFor(lat, lon, utcDay(timeMs));

  // Ask for UTC epoch hours. The archive's timezone=auto response applies one
  // fixed offset across the whole requested range, even when DST changed in
  // between. Epoch hours identify the exact instant and need one day of rows.
  const day = utcDay(timeMs);
  const url =
    `https://archive-api.open-meteo.com/v1/archive?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}` +
    `&start_date=${day}&end_date=${day}` +
    `&hourly=temperature_2m,weather_code,cloud_cover,precipitation,snowfall,wind_speed_10m,shortwave_radiation` +
    `&timezone=GMT&timeformat=unixtime`;

  const hours = await loadDayHours(key, url);
  if (!hours || signal?.aborted) return local;

  // The row at HH:00 covers that UTC hour. Precipitation is the preceding
  // hour's sum, as documented by Open-Meteo; the other fields are instantaneous
  // or a preceding-hour mean.
  const hourEpoch = Math.floor(timeMs / 3_600_000) * 3_600;
  const i = hours.time.indexOf(hourEpoch);
  if (i < 0) return local;

  const tempC = numeric(hours.tempC[i], -100, 70);
  const code = weatherCode(hours.code[i]);
  if (tempC === undefined || code === undefined) return local;
  const archive: MemoryWeather = {
    tempC, code, label: labelFor(code),
    cloudCoverPct: numeric(hours.cloudCover[i], 0, 100),
    precipitationMm: numeric(hours.precipitation[i], 0),
    snowfallCm: numeric(hours.snowfall[i], 0),
    windSpeedKmh: numeric(hours.windSpeed[i], 0),
    shortwaveRadiationWm2: numeric(hours.shortwaveRadiation[i], 0),
    source: 'open-meteo-reanalysis',
    attribution: OPEN_METEO_ATTRIBUTION,
  };
  const embedded = embeddedFields(metadata);
  if (Object.values(embedded).every((value) => value === undefined)) return archive;
  const selectedCode = embedded.code ?? code;
  return {
    ...archive,
    ...(embedded.tempC !== undefined ? { tempC: embedded.tempC } : {}),
    ...(embedded.code !== undefined ? { code: embedded.code } : {}),
    ...(embedded.cloudCoverPct !== undefined ? { cloudCoverPct: embedded.cloudCoverPct } : {}),
    ...(embedded.precipitationMm !== undefined ? { precipitationMm: embedded.precipitationMm } : {}),
    ...(embedded.snowfallCm !== undefined ? { snowfallCm: embedded.snowfallCm } : {}),
    ...(embedded.windSpeedKmh !== undefined ? { windSpeedKmh: embedded.windSpeedKmh } : {}),
    ...(embedded.shortwaveRadiationWm2 !== undefined ? { shortwaveRadiationWm2: embedded.shortwaveRadiationWm2 } : {}),
    label: labelFor(selectedCode),
    source: 'mixed',
  };
}

/** Fetch (or reuse) one place-day's hourly series. */
async function loadDayHours(key: string, url: string): Promise<DayHours | null> {
  if (cache.has(key)) return cache.get(key) ?? null;
  const pending = inFlight.get(key);
  if (pending) return pending;

  const req = (async (): Promise<DayHours | null> => {
    try {
      // Do not abort a shared place-day request when one inspector focus leaves:
      // another focus can already be awaiting the same in-flight request.
      const res = await fetch(url, { signal: AbortSignal.timeout(8_000) });
      if (!res.ok) return null;
      const json = (await res.json()) as {
        hourly?: {
          time?: number[];
          temperature_2m?: (number | null)[];
          weather_code?: (number | null)[];
          cloud_cover?: (number | null)[];
          precipitation?: (number | null)[];
          snowfall?: (number | null)[];
          wind_speed_10m?: (number | null)[];
          shortwave_radiation?: (number | null)[];
        };
      };
      const time = json.hourly?.time;
      const tempC = json.hourly?.temperature_2m;
      const code = json.hourly?.weather_code;
      if (!Array.isArray(time) || !Array.isArray(tempC) || !Array.isArray(code)) return null;
      return {
        time,
        tempC,
        code,
        cloudCover: json.hourly?.cloud_cover ?? [],
        precipitation: json.hourly?.precipitation ?? [],
        snowfall: json.hourly?.snowfall ?? [],
        windSpeed: json.hourly?.wind_speed_10m ?? [],
        shortwaveRadiation: json.hourly?.shortwave_radiation ?? [],
      };
    } catch {
      return null; // offline, or a date the archive doesn't cover yet
    } finally {
      inFlight.delete(key);
    }
  })();

  inFlight.set(key, req);
  const result = await req;
  // A network failure or a recent date that has not entered the archive yet
  // can recover on retry; do not cache null for the entire session.
  if (result) {
    if (cache.size >= 256) cache.delete(cache.keys().next().value!);
    cache.set(key, result);
  }
  return result;
}
