/**
 * What the weather was at a memory: the types, and the readings a story can
 * carry itself. `stationWeather` finds the rest.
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
  /** Cloud fraction, 0..100. */
  cloudCoverPct?: number;
  /** Precipitation during the preceding hour, in millimetres. */
  precipitationMm?: number;
  /** Snowfall during the preceding hour, in centimetres. */
  snowfallCm?: number;
  /** Wind speed 10 metres above ground, in km/h. */
  windSpeedKmh?: number;
  /** Mean shortwave radiation during the preceding hour, in W/m². */
  shortwaveRadiationWm2?: number;
  /** The story's own reading, a station's, or the story's with a station's filling the gaps. */
  source: 'embedded' | 'mixed' | 'meteostat';
  /** Required for archived weather. */
  attribution?: { text: string; url: string; licence: 'CC BY 4.0' };
}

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
