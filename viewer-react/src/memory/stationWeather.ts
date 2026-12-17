import { embeddedFields, labelFor, weatherFromMetadata, type MemoryWeather, type WeatherDay } from './weather.js';
import type { AtlasMemory } from '../model/atlasModel.js';
import trip from './weatherTrip.json';

/** Compact Meteostat time series. See scripts/weather-stations.py for the
 * sample subset and https://meteostat.net/docs/formats for units and codes. */
type Station = [id: string, name: string, lat: number, lon: number, zone: string];
type Hour = [epochHour: number, temperature: number | null, condition: number | null,
  oktas: number | null, windKmh: number | null, precipitation: number | null];
type Series = { station: Station; providers: string[]; hours: Hour[] };
type IndexRow = [...Station, startYear: number, endYear: number | null];
type Point = Pick<AtlasMemory, 'id' | 'timeMs' | 'lat' | 'lon' | 'weather'>;
const HOUR = 3_600_000;
const samples = trip.series as unknown as Record<string, Series>;
const credit = {
  text: 'Hourly weather adapted from Meteostat and its data providers',
  url: 'https://meteostat.net/docs/license', licence: 'CC BY 4.0',
} as const;

// Meteostat condition number -> approximate WMO class for Atlas's visual
// effects. The values in the original archive use a different numbering.
const wmo = [-1, 0, 1, 2, 3, 45, 48, 61, 63, 65, 66, 67, 61, 65, 71, 73, 75,
  80, 82, 80, 82, 85, 86, 95, 96, 95, 99, 95];
const condition = (c: number | null) => c == null ? -1 : wmo[c] ?? -1;
const conditionLabel = (c: number | null) => {
  if (c === 12 || c === 13 || c === 19 || c === 20) return 'Sleet';
  if (c === 23) return 'Lightning';
  if (c === 24) return 'Hail';
  if (c === 27) return 'Storm';
  return labelFor(condition(c));
};

function distance(station: Station, lat: number, lon: number) {
  const rad = Math.PI / 180;
  const a = Math.sin((lat - station[2]) * rad / 2) ** 2 +
    Math.cos(lat * rad) * Math.cos(station[2] * rad) * Math.sin((lon - station[3]) * rad / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(a)));
}

const calendar = new Map<string, Intl.DateTimeFormat>();
function dayKey(time: number, zone: string) {
  let formatter = calendar.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' });
    calendar.set(zone, formatter);
  }
  return formatter.format(time);
}

/** UTC rows are instants. Match each to its station date instead of assuming
 * every calendar day starts at midnight UTC and contains 24 hours. */
function summarize(data: Series, instant: number, distanceKm: number, readings: Map<number, Hour>): WeatherDay {
  const [stationId, stationName, , , zone] = data.station;
  const date = dayKey(instant, zone);
  const selected = Math.floor(instant / HOUR);
  const hours: WeatherDay['hours'] = [];
  const temps: number[] = [];
  let precipitation: number | undefined = 0;
  for (let epochHour = selected - 26; epochHour <= selected + 26; epochHour++) {
    if (dayKey(epochHour * HOUR, zone) !== date) continue;
    const row = readings.get(epochHour);
    const tempC = row?.[1] ?? null;
    const precipitationMm = row?.[5] ?? null;
    if (tempC != null) temps.push(tempC);
    if (precipitationMm == null) precipitation = undefined;
    else if (precipitation !== undefined) precipitation += precipitationMm;
    hours.push({ epochHour, tempC, label: conditionLabel(row?.[2] ?? null), precipitationMm });
  }
  const complete = temps.length > 0 && temps.length === hours.length;
  return {
    stationId, stationName, distanceKm, zone, date, instant, hours, providers: data.providers,
    highC: complete ? Math.max(...temps) : undefined, lowC: complete ? Math.min(...temps) : undefined,
    precipitationMm: precipitation === undefined ? undefined : Math.round(precipitation * 10) / 10,
  };
}

const indexes = new WeakMap<Series, Map<number, Hour>>();
function reading(data: Series, instant: number, distanceKm: number, metadata?: unknown): MemoryWeather | null {
  let rows = indexes.get(data);
  if (!rows) {
    rows = new Map(data.hours.map(h => [h[0], h]));
    indexes.set(data, rows);
  }
  // A half-hour or quarter-hour zone can cross local midnight between two
  // UTC reports. Use the first report inside that day and show its own clock.
  let observedHour = Math.floor(instant / HOUR);
  const zone = data.station[4];
  if (dayKey(observedHour * HOUR, zone) !== dayKey(instant, zone)) observedHour++;
  const row = rows.get(observedHour);
  if (!row || row[1] == null) return null;
  const [, temp, coco, cloud, wind, rain] = row;
  const local = embeddedFields(metadata);
  const mixed = Object.values(local).some(v => v != null);
  return {
    code: local.code ?? condition(coco),
    label: local.code === undefined ? conditionLabel(coco) : labelFor(local.code),
    tempC: local.tempC ?? temp,
    windSpeedKmh: local.windSpeedKmh ?? wind ?? undefined,
    cloudCoverPct: local.cloudCoverPct ?? (cloud == null ? undefined : cloud * 12.5),
    precipitationMm: local.precipitationMm ?? rain ?? undefined,
    snowfallCm: local.snowfallCm,
    shortwaveRadiationWm2: local.shortwaveRadiationWm2,
    source: mixed ? 'mixed' : 'meteostat',
    attribution: credit,
    day: summarize(data, observedHour * HOUR, distanceKm, rows),
  };
}

// An explicit lookup fetches the nearby station's whole UTC year. Reuse its
// rows for other stops in that area, with a small in-memory limit. Never
// persist memories, coordinates or permission to look up a different station.
const archive = new Map<string, Series>();
const pending = new Map<string, Promise<Series>>();
const watchers = new Set<() => void>();
let revision = 0;
export const weatherRevision = () => revision;
export function subscribeWeather(redraw: () => void) {
  watchers.add(redraw);
  return () => { watchers.delete(redraw); };
}

const located = (point: Point): point is Point & { lat: number; lon: number } =>
  point.lat != null && point.lon != null && Math.abs(point.lat) <= 90 && Math.abs(point.lon) <= 180;

export function weatherAt(point: Point, instant = point.timeMs): MemoryWeather | null {
  const sameHour = Math.floor(point.timeMs / HOUR) === Math.floor(instant / HOUR);
  const attached = weatherFromMetadata(point.weather);
  const local = sameHour ? attached : null;
  if (!located(point) || !Number.isFinite(instant)) return local;
  const number = /^sb-postcard-(\d{3})$/.exec(point.id)?.[1];
  if (number && attached?.illustrative) {
    const station = trip.chapters[Math.floor((Number(number) - 1) / 15)];
    const data = samples[station];
    const km = data && distance(data.station, point.lat, point.lon);
    if (data && km <= 80) return reading(data, instant, km) ?? local;
    return local;
  }
  let best: Series | undefined;
  let nearest = 50;
  for (const data of archive.values()) {
    const km = distance(data.station, point.lat, point.lon);
    if (km < nearest && data.hours[0]?.[0] <= instant / HOUR &&
        data.hours[data.hours.length - 1]?.[0] >= Math.floor(instant / HOUR)) {
      best = data;
      nearest = km;
    }
  }
  return best ? reading(best, instant, nearest, sameHour ? point.weather : undefined) ?? local : local;
}

let catalog: Promise<IndexRow[]> | undefined;
async function nearestStation(lat: number, lon: number, year: number): Promise<Station | undefined> {
  catalog ??= fetch('/weather-stations.json', {
    signal: AbortSignal.timeout(15_000), credentials: 'same-origin', referrerPolicy: 'no-referrer',
  })
    .then(response => {
      if (!response.ok) throw new Error('Weather station list unavailable');
      return response.json() as Promise<IndexRow[]>;
    })
    .catch(error => { catalog = undefined; throw error; });
  let nearest: Station | undefined;
  let radius = 50;
  for (const [id, name, y, x, zone, first, last] of await catalog) {
    if (year < first || (last != null && year > last) || !/^[A-Z0-9]{5}$/.test(id) || Math.abs(y - lat) > 0.5) continue;
    const station: Station = [id, name, y, x, zone];
    const km = distance(station, lat, lon);
    if (km < radius) { radius = km; nearest = station; }
  }
  return nearest;
}

/** Station time-series fields are numeric, with short provider codes. Select
 * by header, keep nulls as missing and reject values outside physical bounds. */
export function parseStationCsv(station: Station, year: number, csv: string): Series {
  const [line, ...data] = csv.trim().split(/\r?\n/);
  const columns = line.split(',');
  const fields = ['temp', 'coco', 'cldc', 'wspd', 'prcp'];
  const providers = new Set<string>();
  const hours: Hour[] = [];
  for (const row of data) {
    const values = row.split(',');
    const get = (name: string) => values[columns.indexOf(name)];
    const num = (name: string, min: number, max: number) => {
      const value = get(name);
      if (!value || !/^-?\d+(?:\.\d+)?$/.test(value)) return null;
      const n = Number(value);
      return n >= min && n <= max ? n : null;
    };
    const month = num('month', 1, 12), day = num('day', 1, 31), hour = num('hour', 0, 23);
    if (Number(get('year')) !== year || !month || !day || hour === null) continue;
    const time = new Date(Date.UTC(year, month - 1, day, hour));
    if (time.getUTCDate() !== day || time.getUTCHours() !== hour || time.getUTCMonth() !== month - 1) continue;
    for (const field of fields) {
      const source = get(field + '_source');
      if (source && /^[a-z0-9_-]{1,35}$/i.test(source)) providers.add(source);
    }
    hours.push([time.getTime() / HOUR, num('temp', -100, 70), num('coco', 1, 27),
      num('cldc', 0, 8), num('wspd', 0, 500), num('prcp', 0, 1000)]);
  }
  return { station, hours, providers: [...providers] };
}

async function stationYear(station: Station, year: number): Promise<Series> {
  const response = await fetch(`https://data.meteostat.net/hourly/${year}/${station[0]}.csv.gz`, {
    signal: AbortSignal.timeout(15_000), credentials: 'omit', referrerPolicy: 'no-referrer',
  });
  if (!response.ok || !response.body) throw new Error('Station year unavailable');
  const csv = await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).text();
  return parseStationCsv(station, year, csv);
}

export async function lookUpWeather(point: Point): Promise<boolean> {
  if (!located(point) || !Number.isFinite(point.timeMs) || point.timeMs > Date.now()) return false;
  const year = new Date(point.timeMs).getUTCFullYear();
  const station = await nearestStation(point.lat, point.lon, year);
  if (!station) return false;
  const key = station[0] + '-' + year;
  if (!archive.has(key)) {
    const task = pending.get(key) ?? stationYear(station, year);
    pending.set(key, task);
    try {
      const result = await task;
      if (!archive.has(key) && result.hours.length) {
        if (archive.size >= 4) archive.delete(archive.keys().next().value!);
        archive.set(key, result);
        revision++;
        for (const notify of watchers) notify();
      }
    } finally { pending.delete(key); }
  }
  return !!weatherAt(point)?.day;
}
