import type { AtlasMemory } from './atlasModel.js';
import { wallClock } from './civilTime.js';
import type { GeoPlace } from '../memory/geocode.js';
import type { FilePlace } from '../story/filePlaces.js';

/** Search the same terms in the journal and the map. Keep names in their original script. */
export function terms(value: string): string[] {
  return value.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/ø/g, 'o')
    .replace(/ß/g, 'ss').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

const holds = (texts: (string | undefined)[], words: string[]): boolean => {
  const text = terms(texts.join(' ')).join(' ');
  return words.every(word => text.includes(word));
};

export function matchesMemory(m: AtlasMemory, words: string[]): boolean {
  if (!words.length) return true;
  const day = m.day ?? (!m.undated && Number.isFinite(m.timeMs) ? wallClock(m.timeMs).stamp.split('T')[0] : '');
  return holds([m.title, m.place, m.narrative, m.whenDate, day, m.category, m.tags?.join(' ')], words);
}

export const matchesPlace = (p: FilePlace, words: string[]): boolean =>
  !words.length || holds([p.name, p.description, p.item.placeName, p.item.category, p.item.tags?.join(' ')], words);

/** A pasted map position should never leave the browser for geocoding. */
export function coordinatePlace(query: string): GeoPlace | null {
  const match = /^\s*([+-]?\d{1,3}(?:\.\d+)?)\s*°?\s*([ns])?(?:\s*[,;]\s*|\s+)([+-]?\d{1,3}(?:\.\d+)?)\s*°?\s*([ew])?\s*$/i.exec(query);
  if (!match) return null;
  const [, y, ns, x, ew] = match;
  if ((ns && /^[+-]/.test(y!)) || (ew && /^[+-]/.test(x!))) return null;
  const lat = Number(y) * (ns?.toUpperCase() === 'S' ? -1 : 1);
  const lon = Number(x) * (ew?.toUpperCase() === 'W' ? -1 : 1);
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const label = [lat, lon].map(n => n.toFixed(5)).join(', ');
  return { id: 'location-' + label, source: 'coordinates', lat, lon, name: label, label, detail: 'Latitude, longitude' };
}

/** A reverse geocoder often prefixes the town with a short Plus Code.
 * Keep that code in the source for grouping and exact location details. */
export function displayPlaceName(name?: string): string | undefined {
  if (!name) return undefined;
  const plain = name.trim().replace(/^[23456789CFGHJMPQRVWX]{2,8}\+[23456789CFGHJMPQRVWX]{2,3}\s+/i, '').trim();
  return plain || name;
}

export function mediaTitle(title: string, place: string | undefined, video: boolean): string {
  // Keep authored captions and source files intact. Hide machine names in the viewer only.
  if (!/^(?:[a-f0-9-]{24,}|(?:img|dsc|pxl|vid|mov)[-_]?\d{4,}(?:[-_]\d+)*)(?:\.(?:jpe?g|heic|webp|png|avif|mov|mp4|webm))?$/i.test(title.trim())) return title;
  const site = displayPlaceName(place)?.split(',')[0]?.trim();
  const kind = video ? 'Video' : 'Photo';
  return site ? kind + ' · ' + site : kind;
}
