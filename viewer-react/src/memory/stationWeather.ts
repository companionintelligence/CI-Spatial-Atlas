import { historyDraftScope } from '../auth/historyGrant.js';
import { resumeKey } from '../story/resume.js';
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
type Point = Pick<AtlasMemory, 'id' | 'timeMs' | 'lat' | 'lon' | 'weather' | 'timeEstimated' | 'media' | 'itemType' | 'weatherPhotoId' | 'timeZone'>;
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

/** Group UTC observations by the photo's local date. A nearby station can
 * sit across a zone boundary, and a day can contain 23 or 25 reports. */
function summarize(data: Series, instant: number, distanceKm: number, readings: Map<number, Hour>, zone: string): WeatherDay {
  const [stationId, stationName] = data.station;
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
function rowsByHour(data: Series) {
  let rows = indexes.get(data);
  if (!rows) {
    rows = new Map(data.hours.map(h => [h[0], h]));
    indexes.set(data, rows);
  }
  return rows;
}

function reading(data: Series, instant: number, distanceKm: number, metadata?: unknown, zone = data.station[4]): MemoryWeather | null {
  const rows = rowsByHour(data);
  // A half-hour or quarter-hour zone can cross local midnight between two
  // UTC reports. Use the first report inside that day and show its own clock.
  let observedHour = Math.floor(instant / HOUR);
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
    day: summarize(data, observedHour * HOUR, distanceKm, rows, zone),
  };
}

// An explicit lookup fetches the nearby station's whole UTC year. Reuse its
// rows for other stops in that area, with a small in-memory limit. Never
// persist memories, coordinates or permission to look up a different station.
const archive = new Map<string, Series>();
const pending = new Map<string, Promise<Series | null>>();
const watchers = new Set<() => void>();
function remember(key: string, data: Series) {
  if (archive.has(key)) return;
  if (archive.size >= 4) archive.delete(archive.keys().next().value!);
  archive.set(key, data);
  notifyObservers();
}

function notifyObservers() {
  revision++;
  for (const notify of watchers) notify();
}

let revision = 0;
let restored = false;
export const weatherRevision = () => revision;
export function subscribeWeather(redraw: () => void) {
  watchers.add(redraw);
  if (!restored) {
    restored = true;
    void restoreRequestedDays();
  }
  return () => { watchers.delete(redraw); };
}

const located = (point: Point): point is Point & { lat: number; lon: number } =>
  point.lat != null && point.lon != null && Math.abs(point.lat) <= 90 && Math.abs(point.lon) <= 180;

// An EXIF clock can be missing a timezone. Do not guess one. A photo can
// opt into a different station hour without changing its timestamp or any
// other visit. Use the same opaque approval scope as the scrapbook.
const photoHoursKey = 'atlas.photo-weather.v1';
type HourChoice = { station: string; index: number };
let choices: Map<string, HourChoice> | undefined;
function photoChoices() {
  if (choices) return choices;
  choices = new Map<string, HourChoice>();
  try {
    const rows = JSON.parse(sessionStorage.getItem(photoHoursKey) ?? '[]');
    if (Array.isArray(rows)) for (const row of rows.slice(-32)) {
      if (!Array.isArray(row)) continue;
      const [key, choice] = row;
      if (typeof key === 'string' && key.length < 64 && /^[A-Z0-9]{5}$/.test(choice?.station) &&
          Number.isInteger(choice.index) && choice.index >= 0 && choice.index < 25) choices.set(key, choice);
    }
  } catch { /* A malformed or unavailable session cache can be ignored. */ }
  return choices;
}

function isPhoto(point: Point) {
  return !point.timeEstimated && (point.media?.kind === 'image' || point.itemType === 'photo');
}

// A local scrapbook assigns a fresh scene ID to each stop. Only link a
// generated scene back to a matching photo from the currently approved
// history. Never infer access from an imported scene's ID alone. This runs
// on a freshly derived view model, leaving the exportable Story untouched.
export function linkPhotoWeather(scenes: Point[], history: readonly Point[]) {
  const photos = new Map(history.filter(p => p.id.startsWith('mem:') && isPhoto(p))
    .map(p => ['sb-' + p.id, p]));
  for (const scene of scenes) {
    const photo = photos.get(scene.id);
    if (!photo || !isPhoto(scene) || !located(photo) || photo.timeMs !== scene.timeMs ||
        photo.lat !== scene.lat || photo.lon !== scene.lon) continue;
    scene.weatherPhotoId = photo.id;
    scene.weather ??= photo.weather;
  }
}

function photoKey(point: Point) {
  const id = point.weatherPhotoId ?? point.id;
  if (!id.startsWith('mem:') || !isPhoto(point)) return null;
  const scope = historyDraftScope();
  return scope ? resumeKey(scope, JSON.stringify([id, point.timeMs])) : null;
}

export function canChoosePhotoWeather(point: Point) {
  return !!photoKey(point);
}

/** Only accept hours already present in this photo's station day. No requests. */
export function choosePhotoWeather(point: Point, index: number | null) {
  const key = photoKey(point);
  if (!key) return false;
  const map = photoChoices();
  if (index == null) {
    map.delete(key);
  } else {
    const day = weatherAt(point)?.day;
    if (!day || !Number.isInteger(index) || day.hours[index]?.tempC == null) return false;
    const series = [...archive.values()].find(data => data.station[0] === day.stationId &&
      rowsByHour(data).has(day.hours[index]!.epochHour));
    if (!series) return false;
    // The day may have come from a previous lookup in the same UTC year.
    saveRequestedDay(series, day);
    map.delete(key);
    map.set(key, { station: day.stationId, index });
    if (map.size > 32) map.delete(map.keys().next().value!);
  }
  try { sessionStorage.setItem(photoHoursKey, JSON.stringify([...map])); } catch { /* In-memory only. */ }
  notifyObservers();
  return true;
}

function chosenWeather(data: Series, visit: number, km: number, choice: HourChoice, zone?: string): MemoryWeather | null {
  const day = reading(data, visit, km, undefined, zone)?.day;
  const hour = day?.hours[choice.index];
  if (!day || !hour || hour.tempC == null || hour.epochHour * HOUR === day.instant) return null;
  // The selected station reading must not inherit the original photo's
  // attached weather. Retain every recorded field for the reset action.
  const weather = reading(data, hour.epochHour * HOUR, km, undefined, zone);
  if (!weather) return null;
  weather.overrideClock = new Intl.DateTimeFormat('en-US', {
    timeZone: day.zone, month: 'short', day: 'numeric', hour: 'numeric',
    minute: '2-digit', timeZoneName: 'short',
  }).format(hour.epochHour * HOUR).replace(/\s+/g, ' ').replace(':00 ', ' ');
  return weather;
}

export function weatherAt(point: Point, instant = point.timeMs): MemoryWeather | null {
  const sameHour = Math.floor(point.timeMs / HOUR) === Math.floor(instant / HOUR);
  const attached = weatherFromMetadata(point.weather);
  const local = sameHour ? attached : null;
  if (!located(point) || point.timeEstimated || !Number.isFinite(instant)) return local;
  const number = /^sb-postcard-(\d{3})$/.exec(point.id)?.[1];
  if (number && attached?.illustrative) {
    const station = trip.chapters[Math.floor((Number(number) - 1) / 15)];
    const data = samples[station];
    const km = data && distance(data.station, point.lat, point.lon);
    if (data && km <= 80) return reading(data, instant, km, undefined, point.timeZone) ?? local;
    return local;
  }
  const key = sameHour && archive.size ? photoKey(point) : null;
  const choice = key ? photoChoices().get(key) : undefined;
  let best: MemoryWeather | null = null;
  let nearest = 50;
  for (const data of archive.values()) {
    const km = distance(data.station, point.lat, point.lon);
    if (choice && data.station[0] === choice.station && km < 50) {
      const chosen = chosenWeather(data, point.timeMs, km, choice, point.timeZone);
      if (chosen) return chosen;
    }
    if (km >= nearest) continue;
    // A nearby archive may cover the year but have a gap at this hour.
    // Don't let that mask a valid observation from a second station.
    const candidate = reading(data, instant, km, sameHour ? point.weather : undefined, point.timeZone);
    if (candidate) { best = candidate; nearest = km; }
  }
  return best ?? local;
}

// Missing years sometimes arrive as a 404 without CORS headers. Fetch
// reports that as a TypeError indistinguishable from a network failure.
// Only mark failures before a response. A decode or parser error is different.
class UnreadableStation extends Error {}

// Keep the timeout on older mobile WebViews without AbortSignal.timeout().
async function timedFetch<T>(url: string, credentials: RequestCredentials, read: (response: Response) => Promise<T>) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(url, {
      signal: controller.signal, credentials, referrerPolicy: 'no-referrer',
      mode: credentials === 'same-origin' ? 'same-origin' : 'cors',
    }).catch((error: unknown) => {
      if (credentials === 'omit' && error instanceof TypeError && !controller.signal.aborted &&
          globalThis.navigator?.onLine !== false) {
        throw new UnreadableStation('Station archive unreachable');
      }
      throw error;
    });
    return await read(response);
  } finally {
    clearTimeout(timer);
  }
}

let catalog: Promise<IndexRow[]> | undefined;
function stationIndex() {
  catalog ??= timedFetch('/weather-stations.json', 'same-origin', async response => {
    if (!response.ok) throw new Error('Weather station list unavailable');
    const rows = await response.json() as IndexRow[];
    if (!Array.isArray(rows)) throw new Error('Invalid weather station list');
    return rows;
  }).catch(error => { catalog = undefined; throw error; });
  return catalog;
}

// These spellings in the published station inventory aren't IANA identifiers.
const zoneAliases = new Map([
  ['Africa/PortoNovo', 'Africa/Porto-Novo'],
  ['America/PortauPrince', 'America/Port-au-Prince'],
  ['Asia/Ulaanbaator', 'Asia/Ulaanbaatar'],
]);
function stationInfo([id, name, lat, lon, rawZone]: IndexRow): Station | null {
  const zone = zoneAliases.get(rawZone) ?? rawZone;
  if (!/^[A-Z0-9]{5}$/.test(id) || !zone || !(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return null;
  try { dayKey(0, zone); } catch { return null; }
  return [id, name, lat, lon, zone];
}

async function nearbyStations(lat: number, lon: number, year: number) {
  const nearby: { station: Station; km: number }[] = [];
  for (const row of await stationIndex()) {
    const [, , y, , , first, last] = row;
    if (year < first || (last != null && year > last) || Math.abs(y - lat) > 0.5) continue;
    const station = stationInfo(row);
    if (!station) continue;
    const km = distance(station, lat, lon);
    if (km < 50) nearby.push({ station, km });
  }
  return nearby.sort((a, b) => a.km - b.km).slice(0, 2);
}

// Navigating to WebXR loads a new document. Only carry public rows from
// the requested day across that navigation. Keep the user's exact point,
// selected hour, memory identifiers and attached readings out of storage.
type SavedDay = { id: string; date: string; zone?: string; providers: string[]; hours: Hour[] };
const storageKey = 'atlas.station-days.v1';
function savedDays(): SavedDay[] {
  const raw = sessionStorage.getItem(storageKey);
  if (!raw || raw.length > 32_768) return [];
  const days = JSON.parse(raw);
  if (!Array.isArray(days)) return [];
  return days.slice(-4).filter(d =>
    typeof d?.id === 'string' && typeof d.date === 'string' &&
    Array.isArray(d.providers) && d.providers.every((s: unknown) => typeof s === 'string' && /^[a-z0-9_-]{1,35}$/i.test(s)) &&
    Array.isArray(d.hours) && d.hours.length > 0 && d.hours.length <= 25 &&
    d.hours.every((h: unknown) => Array.isArray(h) && h.length === 6 && Number.isSafeInteger(h[0]) &&
      Math.abs(h[0]) < 10_000_000 && h.slice(1).every(n => n === null || Number.isFinite(n))));
}

function saveRequestedDay(series: Series, day: WeatherDay) {
  const rows = rowsByHour(series);
  const hours = day.hours.map(h => rows.get(h.epochHour)).filter((row): row is Hour => !!row);
  const record: SavedDay = { id: day.stationId, date: day.date, providers: series.providers, hours };
  if (day.zone !== series.station[4]) record.zone = day.zone;
  try {
    const days = savedDays().filter(d => d.id !== record.id || d.date !== record.date || d.zone !== record.zone);
    sessionStorage.setItem(storageKey, JSON.stringify([...days.slice(-3), record]));
  } catch { /* A private tab can still use the in-memory result. */ }
}

// A camera correction can cross midnight after the station year has
// already loaded. Carry the displayed local day into XR without a request.
export function retainWeatherDay(day?: WeatherDay) {
  if (!day) return;
  const data = [...archive.values()].find(series => series.station[0] === day.stationId &&
    rowsByHour(series).has(Math.floor(day.instant / HOUR)));
  if (data) saveRequestedDay(data, day);
}

async function restoreRequestedDays() {
  try {
    const saved = savedDays();
    if (!saved.length) return;
    // Only the bundled index is needed to resolve public station locations.
    // No request to Meteostat, even if a record is missing.
    const rows = await stationIndex();
    for (const day of saved) {
      const row = rows.find(r => r[0] === day.id);
      const station = row && stationInfo(row);
      if (!station) continue;
      const zone = day.zone ?? station[4];
      try {
        if (typeof zone !== 'string' || !day.hours.every(h => dayKey(h[0] * HOUR, zone) === day.date)) continue;
      } catch { continue; }
      remember(day.id + '/' + day.date + '/' + zone, { station, providers: day.providers, hours: day.hours });
    }
  } catch { /* Session storage and the local station index are optional. */ }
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

async function stationYear(station: Station, year: number) {
  const url = `https://data.meteostat.net/hourly/${year}/${station[0]}.csv.gz`;
  return timedFetch(url, 'omit', async response => {
    if (response.status === 404) return null;
    if (!response.ok) throw new Error('Station year unavailable');
    const bytes = new Uint8Array(await response.arrayBuffer());
    // Some intermediaries send already-decoded CSV. A mobile browser may
    // also lack DecompressionStream, so load the Three.js decoder on demand.
    const gzip = bytes[0] === 0x1f && bytes[1] === 0x8b;
    let csv: string;
    if (gzip && typeof DecompressionStream === 'function') {
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
      csv = await new Response(stream).text();
    } else {
      const raw = gzip ? (await import('three/addons/libs/fflate.module.js')).gunzipSync(bytes) : bytes;
      csv = new TextDecoder().decode(raw);
    }
    return parseStationCsv(station, year, csv);
  });
}

export async function lookUpWeather(point: Point): Promise<boolean> {
  if (!located(point) || point.timeEstimated || !Number.isFinite(point.timeMs) || point.timeMs > Date.now()) return false;
  const year = new Date(point.timeMs).getUTCFullYear();
  const nearby = await nearbyStations(point.lat, point.lon, year);
  let unreadable: UnreadableStation | undefined;
  for (const { station, km } of nearby) {
    const key = station[0] + '-' + year;
    let data = archive.get(key);
    if (!data) {
      const task = pending.get(key) ?? stationYear(station, year);
      pending.set(key, task);
      try {
        const result = await task;
        if (!result?.hours.length) continue;
        data = result;
        remember(key, data);
      } catch (error) {
        if (!(error instanceof UnreadableStation)) throw error;
        unreadable = error;
        continue;
      } finally { pending.delete(key); }
    }
    const day = reading(data, point.timeMs, km, undefined, point.timeZone)?.day;
    if (!day) continue;
    saveRequestedDay(data, day);
    return true;
  }
  // Keep Retry available when we couldn't read one of the candidates.
  if (unreadable) throw unreadable;
  return false;
}
