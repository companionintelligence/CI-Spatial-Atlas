import { dayOnly, type Camera } from '@companion-atlas/story';
import type { AtlasMemory } from '../model/atlasModel.js';
import { byTime, happensAt } from '../model/storyClock.js';
import { decodeView, encodeView } from '../embed/embedUrl.js';
import { haversineMetres, validLatLon, type LatLon } from '../location/logic.js';

export interface ResumePoint {
  camera: Camera;
  timeMs: number;
  mode: '3d' | '2d' | 'columbus';
  context: 'overview' | 'memory' | 'free';
  focus: string | null;
  rate: number;
}
export const canLocate = (m: AtlasMemory) => m.lat != null && m.lon != null &&
  Number.isFinite(m.timeMs) && Math.abs(m.lat) <= 90 && Math.abs(m.lon) <= 180;

/** The newest one, and one without a date only where nothing has any. */
export function latestLocated(memories: AtlasMemory[]) {
  return memories.reduce<AtlasMemory | null>((best, m) =>
    canLocate(m) && (!best || (m.undated ? best.undated : best.undated || best.timeMs <= m.timeMs)) ? m : best, null);
}

/** Links from before 1.0 name a stop that has a date but no hour by the midnight in UTC that its day began with. */
export const linkedMoment = (memories: readonly AtlasMemory[], ms: number): number =>
  (ms % 86_400_000 || happensAt(memories, ms) ? undefined : memories.find((m) => m.timeEstimated && dayOnly(m.day)?.ms === ms)?.timeMs) ?? ms;

// Use a non-identifying lookup key instead of storing a server address or a
// story URL (which might itself contain credentials). Never use it for auth.
export function fingerprint(value: string) {
  let a = 0x811c9dc5, b = 5381;
  for (const ch of value) {
    a = Math.imul(a ^ ch.charCodeAt(0), 16777619);
    b = Math.imul(b, 33) ^ ch.charCodeAt(0);
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}
export function resumeKey(source: string, storyId: string) {
  return 'atlas.position.v1.' + fingerprint(JSON.stringify([source, storyId]));
}
function signature(m: AtlasMemory) {
  return fingerprint(JSON.stringify([m.id, m.undated ? null : m.timeMs, m.lat, m.lon]));
}

const AWAY_METRES = 50_000;

/**
 * Whether a view is well away from everywhere the map has shown this device. The device's position is
 * never stored, and a view from straight above it would say the same, however far it is zoomed out.
 */
export function awayFrom(view: Camera, shown: readonly LatLon[]): boolean {
  const at = validLatLon(view.lat, view.lon);
  return !at || shown.every((device) => haversineMetres(at, device) > AWAY_METRES);
}

export function rememberView(key: string, point: ResumePoint, anchor: AtlasMemory) {
  try {
    const pose = encodeView(point.camera);
    if (!pose || !canLocate(anchor)) return;
    localStorage.setItem(key, JSON.stringify({
      pose, anchor: signature(anchor), at: point.timeMs, mode: point.mode,
      context: point.context, detail: point.focus === anchor.id, rate: point.rate,
    }));
  } catch { /* A storage-denied browser can still explore the story. */ }
}

export function readView(key: string, memories: AtlasMemory[], start: number, stop: number): ResumePoint | null {
  try {
    const data = JSON.parse(localStorage.getItem(key) || 'null');
    if (!data || !Number.isFinite(data.at)) return null;
    const camera = decodeView(data.pose);
    if (!camera || camera.height == null || camera.height <= 0 || camera.height > 200_000_000) return null;
    // A new login, changed history scope or replaced file can have the same
    // story ID. Only resume after the anchor has been loaded again.
    const match = memories.find(m => canLocate(m) && signature(m) === data.anchor);
    if (!match || ((data.at < start || data.at > stop) && data.at !== match.timeMs)) return null;
    return {
      camera, timeMs: data.at, focus: data.detail ? match.id : null,
      context: data.context === 'memory' || data.context === 'overview' ? data.context : 'free',
      mode: data.mode === '2d' || data.mode === 'columbus' ? data.mode : '3d',
      rate: [-4,-2,-1,-.5,.5,1,2,4].includes(data.rate) ? data.rate : 1,
    };
  } catch { return null; }
}

// An explicit selection disambiguates memories sharing a timestamp. Between
// events, go to the neighbour on the requested side of the playhead. Choosing
// one without a date leaves the playhead where it is, so there the id is enough.
export function adjacentMemory(memories: AtlasMemory[], ms: number, id: string | null, dir: -1 | 1) {
  const ordered = memories.filter(canLocate).sort(byTime);
  const index = ordered.findIndex(m => m.id === id && (m.undated || m.timeMs === ms));
  if (index >= 0) return ordered[index + dir] ?? ordered[index];
  // What has no date comes after everything that has one.
  return dir === 1 ? ordered.find(m => m.timeMs > ms || m.undated) ?? ordered.at(-1)
    : ordered.reverse().find(m => m.timeMs < ms) ?? ordered.at(-1);
}

// The time alone can't identify a photo in a burst. Send only its ordinal,
// never a private record ID. API results may arrive in a different order.
function visitsAt(memories: readonly AtlasMemory[], ms: number) {
  return memories.filter(m => m.timeMs === ms && canLocate(m))
    .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export function setXRVisit(params: URLSearchParams, memories: readonly AtlasMemory[], id?: string | null) {
  params.delete('xrVisit');
  if (!id || !params.has('t')) return;
  const tied = visitsAt(memories, Number(params.get('t')));
  if (tied.length < 2 && !tied[0]?.offClock) return;
  const index = tied.findIndex(m => m.id === id);
  if (index >= 0) params.set('xrVisit', String(index));
}

export function xrVisit(memories: readonly AtlasMemory[], ms: number, ordinal?: string | null) {
  if (!ordinal || !/^(0|[1-9][0-9]*)$/.test(ordinal)) return;
  const tied = visitsAt(memories, ms);
  if (tied.length > 1 || tied[0]?.offClock) return tied[Number(ordinal)];
}
