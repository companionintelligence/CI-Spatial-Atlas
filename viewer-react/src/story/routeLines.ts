import type { AtlasMemory } from '../model/atlasModel.js';
import { byTime } from '../model/storyClock.js';

/**
 * Which ways a map draws between the memories of a journey.
 *
 * Where somebody lives, there are hundreds of memories in one town. Lines between all of them
 * cover the town and say nothing, so such a town is one stop, and a way taken often is one line.
 */
export interface Stop { lat: number; lon: number }

type OnTheWay = Pick<AtlasMemory, 'offClock' | 'itemType' | 'timeEstimated' | 'day' | 'timeMs' | 'undated'>;

/**
 * The stops that the way through a story leads to, in their order. Nobody knows when something without a
 * date was on it. Where that is true for all scenes, they keep the order of their author.
 */
export function wayThrough<T extends OnTheWay>(stops: readonly T[]): T[] {
  const dated = stops.filter((m) => !m.offClock && !(m.itemType && m.timeEstimated && !m.day));
  return (dated.length ? dated : stops.filter((m) => !m.itemType)).sort(byTime);
}

/** More memories than this in one town, and it is one stop. */
const CROWD = 50;
/** How far a town reaches, in radians: 25 km. */
const TOWN = 25 / 6371;

type Vector = [x: number, y: number, z: number];
const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function direction({ lat, lon }: Stop): Vector {
  const phi = lat * Math.PI / 180, lambda = lon * Math.PI / 180;
  return [Math.cos(phi) * Math.cos(lambda), Math.cos(phi) * Math.sin(lambda), Math.sin(phi)];
}

/** The number of a cube as wide as a town reaches. A town near a place starts in its cube or in one beside it. */
const cube = ([x, y, z]: Vector, dx = 0, dy = 0, dz = 0) =>
  ((Math.floor(x / TOWN) + dx + 300) * 1000 + Math.floor(y / TOWN) + dy + 300) * 1000 + Math.floor(z / TOWN) + dz + 300;
const BESIDE = [-1, 0, 1];

/** The stop that stands for each one that lies in a crowded town: the one closest to its middle. */
export function crowdedTowns<T extends Stop>(stops: readonly T[]): Map<T, T> {
  const crowded = new Map<T, T>();
  if (stops.length <= CROWD) return crowded;
  const near = Math.cos(TOWN);
  const towns: { at: Vector; sum: Vector; stops: { stop: T; at: Vector }[] }[] = [];
  const cubes = new Map<number, typeof towns>();
  const townAt = (at: Vector) => {
    for (const dx of BESIDE) for (const dy of BESIDE) for (const dz of BESIDE) {
      const found = cubes.get(cube(at, dx, dy, dz))?.find((town) => dot(town.at, at) >= near);
      if (found) return found;
    }
    return undefined;
  };
  for (const stop of new Set(stops)) {
    const at = direction(stop);
    let town = townAt(at);
    if (!town) {
      towns.push(town = { at, sum: [0, 0, 0], stops: [] });
      const here = cubes.get(cube(at));
      if (here) here.push(town);
      else cubes.set(cube(at), [town]);
    }
    town.stops.push({ stop, at });
    for (let i = 0; i < 3; i += 1) town.sum[i]! += at[i]!;
  }
  for (const { sum, stops: members } of towns) {
    if (members.length <= CROWD) continue;
    const middle = members.reduce((best, one) => (dot(one.at, sum) > dot(best.at, sum) ? one : best)).stop;
    for (const { stop } of members) crowded.set(stop, middle);
  }
  return crowded;
}

/**
 * Goes from pair to pair and answers which line to draw for it, or nothing where there is one already.
 * With `everyStop` each stop counts, however many there are: somebody chose them for a journey.
 */
export function lineBetween<T extends Stop>(
  stops: readonly T[], everyStop = false,
): (from: T, to: T) => [from: T, to: T] | undefined {
  const towns = everyStop ? new Map<T, T>() : crowdedTowns(stops);
  const drawn = new Set<string>();
  const key = ({ lat, lon }: Stop) => `${lat} ${lon}`;
  return (a, b) => {
    const from = towns.get(a) ?? a, to = towns.get(b) ?? b;
    const one = key(from), other = key(to);
    const way = one < other ? `${one} ${other}` : `${other} ${one}`;
    if (one === other || drawn.has(way)) return undefined;
    drawn.add(way);
    return [from, to];
  };
}

/** The lines for these pairs, joined where one goes on where the last one ended. */
export function routeLines<T extends Stop>(pairs: readonly (readonly [from: T, to: T])[], everyStop = false): T[][] {
  const line = lineBetween(pairs.flat() as T[], everyStop);
  const runs: T[][] = [];
  for (const [a, b] of pairs) {
    const ends = line(a, b);
    if (!ends) continue;
    if (runs.at(-1)?.at(-1) !== ends[0]) runs.push([ends[0]]);
    runs.at(-1)!.push(ends[1]);
  }
  return runs;
}
