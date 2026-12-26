// JavaScriptCore entry. All data is supplied by the native client. No browser bindings.
import { network } from '../../../src/offline/deviceGraph';
import { lookup, validate, type Pack } from '../../../src/offline/devicePack';
import { coordinates, instruction, itinerary, type Route, type XY } from '../../../src/offline/itinerary';
import { announcement, narration } from '../../../src/offline/voice';

let pack: Pack;
let car: ReturnType<typeof network>;
let destination: XY;
let route: Route;
let progress: ReturnType<typeof itinerary>;
let speak: ReturnType<typeof narration>;
let retry: number;
let lost: boolean;

export function load(index: string) {
  pack = JSON.parse(index);
  validate(pack);
  car = network(pack.roads, pack.bounds, 'car');
  return JSON.stringify({ name: pack.name, tiles: pack.tiles });
}

type Place = { name: string; latitude: number; longitude: number };
function resolve(text: string): XY | { choices: Place[] } {
  const point = coordinates(text);
  if (point) return [point.lon, point.lat];
  const candidates = lookup(pack, text).features;
  const exact = candidates.filter(p => p.properties.name.toLowerCase() === text.trim().toLowerCase());
  if (exact.length === 1) return exact[0].geometry.coordinates;
  if (candidates.length === 1) return candidates[0].geometry.coordinates;
  if (!candidates.length) throw Error('Place unavailable.');
  return { choices: candidates.map(p => ({
    name: p.properties.name, longitude: p.geometry.coordinates[0], latitude: p.geometry.coordinates[1],
  })) };
}

function install(next: Route) {
  route = next;
  progress = itinerary(route);
  speak = narration();
  lost = false;
  return { points: route.points, meters: route.meters, seconds: route.seconds };
}

export function preview(start: string, end: string) {
  const from = resolve(start);
  if ('choices' in from) return JSON.stringify({ state: 'origin', label: 'Choose your start', clips: [], ...from });
  const to = resolve(end);
  if ('choices' in to) return JSON.stringify({ state: 'destination', label: 'Choose your destination', clips: [], ...to });
  const plan = car(from, to);
  if (!plan) throw Error('No drive within this region.');
  destination = to;
  retry = -Infinity;
  return JSON.stringify({ state: 'preview', ...install(plan), clips: [],
    label: instruction(plan.steps[0], 'car').label });
}

export function fix(lat: number, lon: number, speed: number, now: number) {
  const position = { lat, lon };
  let guidance = progress.locate(position);
  const update: Partial<ReturnType<typeof install>> = {};
  const clips: string[] = [];
  if (guidance.state === 'off-route') {
    if (now >= retry) {
      retry = now + 8;
      const next = car([lon, lat], destination);
      if (next) {
        Object.assign(update, install(next));
        guidance = progress.locate(position);
        if (guidance.state !== 'off-route') clips.push('reroute');
      }
    }
    if (guidance.state === 'off-route') {
      if (!lost) clips.push('lost');
      lost = true;
      return JSON.stringify({ state: 'off-route', label: 'Off route · waiting for a road', clips });
    }
  }
  if (guidance.state === 'arrived')
    return JSON.stringify({ state: 'arrived', label: 'You have arrived', clips: ['arrive'] });
  const { index, next, remaining } = guidance;
  const step = route.steps[index];
  const cue = announcement(step, next, 'car', speed);
  if (speak(index, cue.phase) || lost) clips.push(...cue.clips);
  lost = false;
  return JSON.stringify({ state: 'guiding', ...update, clips, repeatClips: cue.clips,
    label: instruction(step, 'car').label, next: Math.round(next), remaining: Math.round(remaining) });
}
