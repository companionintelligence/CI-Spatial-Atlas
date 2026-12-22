import type { MediaItem, Story } from '@companion-atlas/story';
import { resumeKey } from '../story/resume.js';
import { cameraInstant, civilTime, photoZone } from './civilTime.js';

export interface PhotoClock {
  key: string;
  day: string;
  zone: string;
  saved: number;
  local: number;
  corrected: boolean;
}

// Memory may encode a camera wall clock with a UTC suffix. A suffix alone
// cannot distinguish it from a real UTC instant. Offer a reversible choice
// only for located photo records, scoped to the same source and camera day.
export function photoClock(item: MediaItem, scope: string, choices: ReadonlySet<string>): PhotoClock | undefined {
  if (!item.sourceMemoryId || !item.location || item.kind !== 'image' || item.timeEstimated ||
      !item.capturedAt || !/(?:Z|\+00:00)$/i.test(item.capturedAt)) return;
  const exif = item.exif;
  if (exif?.OffsetTimeOriginal || exif?.offsetTimeOriginal || exif?.GPSDateStamp || exif?.GPSDateTime) return;
  const saved = Date.parse(item.capturedAt);
  const zone = photoZone(item.location.lat, item.location.lon);
  if (!zone || !Number.isFinite(saved)) return;
  const local = cameraInstant(saved, zone);
  if (local === null || local === saved) return;
  const stamp = new Date(saved).toISOString().slice(0, 10);
  const key = resumeKey(scope, JSON.stringify([item.id, saved, zone]));
  return { key, day: stamp, zone, saved, local, corrected: choices.has(key) };
}

export function photoTimeLabel(time: number, zone: string) {
  const civil = civilTime(time, zone);
  return civil.whenDate + ' · ' + civil.whenTime + ' ' + civil.zoneLabel;
}

export function applyPhotoClocks(source: Story, scope: string, choices: ReadonlySet<string>) {
  const clocks = new Map<string, PhotoClock>();
  // Authored scenes have their own independent narrative clocks. A
  // scrapbook created from this corrected view already uses absolute times.
  if (source.scenes.length || !source.media?.length) return { story: source, clocks };
  let changed = false;
  const media = source.media.map(item => {
    const info = photoClock(item, scope, choices);
    if (!info) return item;
    clocks.set(item.id, info);
    if (!info.corrected) return item;
    changed = true;
    return { ...item, capturedAt: new Date(info.local).toISOString() };
  });
  if (!changed) return { story: source, clocks };
  // Include unmodified visits when rebuilding both bounds of the raw history.
  const times = [
    ...media.map(item => item.capturedAt),
    ...(source.items ?? []).map(item => typeof item.time === 'string' ? item.time : item.time?.at ?? item.time?.start),
  ].map(time => Date.parse(time ?? '')).filter(Number.isFinite);
  const timeline = { ...source.timeline,
    start: new Date(times.reduce((a, b) => Math.min(a, b))).toISOString(),
    stop: new Date(times.reduce((a, b) => Math.max(a, b))).toISOString() };
  return { story: { ...source, media, timeline }, clocks };
}

export function changePhotoClocks(clocks: Map<string, PhotoClock>, id: string, day: boolean, previous: ReadonlySet<string>) {
  const selected = clocks.get(id);
  const choices = new Set(previous);
  if (selected) for (const shot of clocks.values()) {
    if (shot !== selected && !(day && shot.zone === selected.zone && shot.day === selected.day)) continue;
    if (selected.corrected) choices.delete(shot.key);
    else choices.add(shot.key);
  }
  return choices;
}

const storageKey = 'atlas.camera-times.v1';
export function readPhotoChoices(): Set<string> {
  try {
    const rows = JSON.parse(sessionStorage.getItem(storageKey) ?? '[]');
    if (Array.isArray(rows)) return new Set(rows.filter(x => typeof x === 'string'));
  } catch { /* Storage may be unavailable. */ }
  return new Set();
}

export function savePhotoChoices(choices: Set<string>) {
  // Only opaque references for selected records, never dates or coordinates.
  try {
    sessionStorage.setItem(storageKey, JSON.stringify([...choices]));
    return true;
  } catch { return false; }
}
