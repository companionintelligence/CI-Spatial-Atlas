import { mediaFull, type AtlasMemory } from '../model/atlasModel.js';
import { terms } from '../model/browse.js';
import { byTime } from '../model/storyClock.js';
import { canLocate } from '../story/resume.js';
import { travelLegs } from '../story/travel.js';

const ignore = new Set(terms('show me each every all my our memories memory of from the where when was were on at by did spent in i visit visits went take taken near with and find around along for'));
const coast = new Set(terms('ocean oceans beach beaches surf seaside bay coastline coastal coast shore seashore sea pacific atlantic'));
const months = 'january february march april may june july august september october november december'.split(' ');
const seasons = ['winter', 'spring', 'summer', 'autumn'];

export function calendarDay(m: AtlasMemory): string {
  if (m.undated) return '';
  if (m.day) return m.day;
  if (m.timeEstimated || !Number.isFinite(m.timeMs)) return '';
  if (m.timeZone) {
    try {
      const fields = new Intl.DateTimeFormat('en-CA', { timeZone: m.timeZone, year:'numeric', month:'2-digit', day:'2-digit' }).formatToParts(m.timeMs);
      return ['year','month','day'].map(k => fields.find(f => f.type === k)?.value).join('-');
    } catch { /* Imported zone unavailable on this device. */ }
  }
  return new Date(m.timeMs).toISOString().slice(0, 10);
}

/** Only search what was loaded. A coastal match requires words in the source,
 * not an inference from coordinates or a new reverse-geocoding request. */
export function askHistory(memories: readonly AtlasMemory[], query: string): AtlasMemory[] {
  const words = terms(query).filter(w => !ignore.has(w));
  if (query.trim() && !words.length) return [];
  return memories.filter(canLocate).filter(m => {
    if (!words.length) return true;
    const day = calendarDay(m);
    const month = Number(day.slice(5,7));
    const raw = terms([m.title, m.place, m.narrative, m.category, ...m.tags ?? [], ...m.people ?? []].join(' '));
    const text = raw.join(' ');
    return words.every(w => {
      if (/^\d{4}$/.test(w)) return day.slice(0,4) === w;
      if (months.includes(w)) return month === months.indexOf(w) + 1;
      if (seasons.includes(w) || w === 'fall') {
        const season = Math.floor((month % 12) / 3);
        return month > 0 && seasons[(season + ((m.lat ?? 0) < 0 ? 2 : 0)) % 4] === (w === 'fall' ? 'autumn' : w);
      }
      if (w === 'photo' || w === 'photos' || w === 'pictures') return !!mediaFull(m) && m.media?.kind !== 'video';
      if (w === 'ocean' || w === 'oceans') return raw.some(term => coast.has(term));
      if (w === 'dawn' || w === 'night' || w === 'dusk') return !m.timeEstimated && !m.undated && m.tod === w;
      return w.length <= 3 ? raw.includes(w) : text.includes(w);
    });
  }).sort(byTime);
}

export function placesByVisits(rows: AtlasMemory[]) {
  const buckets = new Map<string, AtlasMemory[]>();
  for (const row of rows) {
    const key = row.placeId || row.place?.trim().toLowerCase() || [row.lat?.toFixed(3), row.lon?.toFixed(3)].join(',');
    const group = buckets.get(key);
    if (group) group.push(row);
    else buckets.set(key, [row]);
  }
  return Array.from(buckets, ([key, group]) => ({
    key, name: group[0].place || group[0].title, rows: group,
    days: new Set(group.map(calendarDay).filter(d => d.length === 10)).size,
  })).sort((a,b) => b.days - a.days || b.rows.length - a.rows.length);
}

/** Chronological, keeping both ends. Prefer a photograph from each interval.
 * Long histories have a bounded preview, never an implicit deletion. */
export function highlights(rows: AtlasMemory[], size = 12) {
  const sorted = [...rows].sort(byTime);
  const cap = Math.max(2, Math.floor(size));
  if (sorted.length <= cap) return sorted;
  const result = [sorted[0]];
  for (let i=0; i<cap-2; i++) {
    const boundary = (n:number) => 1 + Math.floor(n * (sorted.length - 2) / (cap - 2));
    const options = sorted.slice(boundary(i), boundary(i+1));
    result.push(options.find(m => mediaFull(m)) ?? options[0]);
  }
  return [...result, sorted[sorted.length-1]];
}

export function chapters(rows: AtlasMemory[]) {
  const result: { name: string; rows: AtlasMemory[] }[] = [];
  for (const m of [...rows].sort(byTime)) {
    const prev = result.at(-1);
    const last = prev?.rows.at(-1);
    const name = m.place?.split(',')[0]?.trim() || m.whenDate || 'Undated';
    if (prev && last && prev.name === name && (calendarDay(m) === calendarDay(last) ||
      (!last.undated && !m.undated && m.timeMs - last.timeMs < 36 * 3600000))) prev.rows.push(m);
    else result.push({ name, rows: [m] });
  }
  return result;
}

export function historyTitle(rows: AtlasMemory[]) {
  const first = rows[0], last = rows.at(-1);
  const a = first?.place?.split(',')[0], b = last?.place?.split(',')[0];
  if (a && b && a !== b) return a + ' to ' + b;
  return [a,first?.whenDate].filter(Boolean).join(' · ') || first?.title || 'My journey';
}

/** A chapter can leave out stops. Never infer travel from the shortened cut. */
export function routeSummary(rows: AtlasMemory[]) {
  const legs = travelLegs(rows);
  const km = legs.filter(l => l.mode !== 'invalid' && l.mode !== 'gap')
    .reduce((value,l) => value + l.distanceKm, 0);
  const unknown = legs.filter(l => l.mode === 'unknown' || l.mode === 'gap' || l.mode === 'invalid').length;
  return { km, unknown, legs };
}

