/**
 * What GeoJSON, KML and GPX files have in common: places, dates and letters.
 *
 * Programs write all three in more ways than the standards know. A pin in the
 * wrong ocean, or a journey in the year 1, is worse than none.
 */
import { heightOf } from './ground.js';
import { instantMs } from './normalize.js';
import type { GeoPoint } from './schema.js';

/** Degrees. What rounding adds at the edges of the globe: 180.00000000000014. */
const ROUNDING = 1e-9;
/** Degrees. A map that goes round and round counts on, for a few turns. The metres of a projected file are far more. */
const FARTHEST = 3 * 360;

const within = (value: number, limit: number): number => Math.max(-limit, Math.min(limit, value));

/** A place on the globe, or nothing when the numbers are no degrees. 202 degrees east is 158 west. */
export function pointAt(lat: number, lon: number, height?: number): GeoPoint | undefined {
  if (!(Math.abs(lat) <= 90 + ROUNDING && Math.abs(lon) <= FARTHEST)) return undefined;
  const east = Math.abs(lon) > 180 + ROUNDING ? lon - 360 * Math.round(lon / 360) : lon;
  const place: GeoPoint = { lat: within(lat, 90), lon: within(east, 180), height };
  // `heightOf` gives 0 for a height that no place has, and 0 is one.
  return height === 0 || heightOf(place) ? place : { lat: place.lat, lon: place.lon };
}

/**
 * `2024`, `2024-05` or `2024-05-01`, and a time behind it. `Date` writes a year before 1 or after 9999 with a sign
 * and six digits. Browsers agree on these, and on no other way to write a date.
 */
const ISO =
  /^(?!-0+(?!\d))(?:-?\d{4}|[+-]\d{6})(?:-(?:0[1-9]|1[0-2])(?:-(0[1-9]|[12]\d|3[01]))?)?(?:T(?:[01]\d|2[0-4]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/;
/** Of these, only years with a sign, the dates that mean none and an hour such as 24:30 can be no instant. */
const DOUBTFUL = /^(?:[+-]|000[01]|9999)|T24/;
/** Databases write `2024-05-01 10:00:00+02`. In XML a day can have a time zone. */
const NEARLY_ISO =
  /^(-?\d{4}(?:-\d\d){0,2})(?:Z|[+-]\d\d:\d\d|[T ](\d\d:\d\d(?::\d\d(?:\.\d+)?)?) ?(?:(Z|UTC)|([+-]\d\d):?(\d\d)?)?)$/i;
/**
 * Browsers read `1/1/0001` as 2001, and some even "Pier 39" as 2039 or `1975-00-00` as 1974. A year of two
 * digits is one in the `5/1/24` and `1-May-24` of spreadsheets.
 */
const YEAR = /(?:^|\D)(?!00)\d{4}(?!\d|(?:-\d\d)?-00)|^\d\d?\/\d\d?\/\d\d\b|\b\d\d?[- ][A-Za-z]{3,9}[- ]\d\d\b/;
/** The time says its zone: `10:00 PST`, `10:00:00 +0200`, `10:00 AM GMT+0530`. */
const ZONED = /\d:\d\d(?::\d\d(?:\.\d+)?)? ?(?:[ap]m ?)?(?:(?:GMT|UTC?|Z|[ECMP][SD]T)(?![a-z])|[+-]\d\d)/i;
/** The four digits of a time zone, `GMT+0530`, are no year. */
const ZONE = /(?:GMT|UTC| |:\d\d(?:\.\d+)?)[+-]\d{4}/g;

function toIso(text: string): string {
  const [, day = '', time, utc, hours, minutes = '00'] = NEARLY_ISO.exec(text) ?? [];
  // The zone of a day moves no hour, because there is none.
  return time ? `${day}T${time}${utc ? 'Z' : hours ? `${hours}:${minutes}` : ''}` : day;
}

/**
 * The date in a text, or nothing when there is none. ISO 8601 stays as it is written, because a day has no
 * hour. What else is a date depends on the browser, so everything else becomes ISO 8601 here.
 */
export function dateIn(text: string | undefined): string | undefined {
  if (!text) return undefined;
  const iso = ISO.exec(text) ?? ISO.exec(toIso(text));
  if (iso) {
    const [written, date] = iso;
    // `Date` wants six digits for a year before 1.
    const at = written.replace(/^-(?=\d{4}(?!\d))/, '-00');
    // Some browsers take 30 February for 1 March. The others cannot open a story with it.
    const exists = !date || date < '29' || new Date(at.split('T')[0]!).getUTCDate() === Number(date);
    return exists && !(DOUBTFUL.test(written) && Number.isNaN(instantMs(at))) ? at : undefined;
  }
  if (text.startsWith('-') || !YEAR.test(text.replace(ZONE, ''))) return undefined;
  // With dots, the day comes first. Browsers would take it for the month.
  const plain = text.replace(/^(\d\d?)\.(\d\d?)\.(\d{4})/, '$3/$2/$1');
  const at = new Date(plain);
  const year = at.getFullYear();
  // `12/31/9999` is one more way to write that there is no date.
  if (!(year > 0 && year < 9999)) return undefined;
  if (ZONED.test(text)) return at.toISOString();
  const digits = (value: number, length = 2): string => String(value).padStart(length, '0');
  const day = `${digits(year, 4)}-${digits(at.getMonth() + 1)}-${digits(at.getDate())}`;
  if (!text.includes(':')) return day;
  // Without a zone it stays without one. It is not the zone of whoever opens the file, whose clocks may
  // skip that hour in spring. Safari does not know every one of these spellings with a zone.
  const utc = new Date(`${plain} UTC`);
  return Number.isNaN(utc.getTime()) ? `${day}T${digits(at.getHours())}:${digits(at.getMinutes())}:${digits(at.getSeconds())}`
    : utc.toISOString().slice(0, 19);
}

/**
 * The text of a file in any encoding. What can be read as UTF-8 is UTF-8, whatever the file says. Of the
 * others, XML names its encoding, and a file of an old Windows program often has no name for it.
 */
export function decodeText(input: Uint8Array | ArrayBuffer): string {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const read = (encoding: string, fatal = false): string => new TextDecoder(encoding, { fatal }).decode(bytes);
  const [a, b] = bytes;
  // A byte order mark, or a first character that has two bytes.
  if ((a === 0xff && b === 0xfe) || (a && b === 0)) return read('utf-16le');
  if ((a === 0xfe && b === 0xff) || (a === 0 && b)) return read('utf-16be');
  try {
    return read('utf-8', true);
  } catch {
    // It has bytes that are no UTF-8.
  }
  const start = String.fromCharCode(...bytes.subarray(0, 200));
  const named = /^\s*<\?xml\s[^>]*?encoding\s*=\s*["']([\w.:-]+)/.exec(start)?.[1];
  if (named && !/^utf/i.test(named)) {
    try {
      return read(named);
    } catch {
      // Nobody knows this name.
    }
  }
  const text = read('utf-8');
  // Damaged UTF-8 still has more letters that can be read than ones that cannot.
  let more = 0;
  for (const letter of text) if (letter > '\u007f') more += letter === '\ufffd' ? -1 : 1;
  return more >= 0 ? text : read('windows-1252');
}
