import { describe, expect, it } from 'vitest';
import { crowdedTowns, lineBetween, routeLines, type Stop } from '../src/story/routeLines.js';

interface Named extends Stop { name: string }
const at = (name: string, lat: number, lon: number): Named => ({ name, lat, lon });
/** So many different places within about five kilometers. */
const town = (name: string, count: number, lat = 37.77, lon = -122.43): Named[] =>
  Array.from({ length: count }, (_, i) => at(`${name}${i}`, lat + 0.04 * Math.sin(i * 2.4) * (i / count), lon + 0.04 * Math.cos(i * 2.4) * (i / count)));
const names = (runs: Named[][]) => runs.map((run) => run.map((stop) => stop.name).join(' '));
/** Every stop with the next one. */
const chain = (stops: Named[]) => stops.slice(1).map((to, i) => [stops[i]!, to] as const);

describe('the lines between memories', () => {
  it('join all stops of a journey in one line', () => {
    const stops = [at('a', 0, 0), at('b', 1, 1), at('c', 2, 0)];
    expect(names(routeLines(chain(stops)))).toEqual(['a b c']);
  });

  it('are one line for a way there and back, and none for two memories at one place', () => {
    const home = at('home', 0, 0), work = at('work', 0, 1), sea = at('sea', 3, 0);
    expect(names(routeLines(chain([home, work, { ...home }, { ...home }, sea, work])))).toEqual(['home work', 'home sea work']);
  });

  it('start anew where a connection is missing', () => {
    const [a, b, c, d] = [at('a', 0, 0), at('b', 1, 0), at('c', 2, 0), at('d', 3, 0)] as const;
    expect(names(routeLines([[a, b], [c, d]]))).toEqual(['a b', 'c d']);
  });

  it('leave out a town with hundreds of memories, and start and end at its middle', () => {
    const home = town('home', 400), paris = at('paris', 48.85, 2.35), tokyo = at('tokyo', 35.68, 139.7);
    const days = home.flatMap((day, i) => (i % 40 === 0 ? [day, paris] : i % 40 === 20 ? [day, tokyo] : [day]));
    const runs = routeLines(chain(days));
    expect(runs.map((run) => run.length)).toEqual([2, 2]);
    expect(runs.map((run) => run[1]!.name)).toEqual(['paris', 'tokyo']);
    // `town` spirals out from its middle.
    const middle = runs[0]![0]!;
    expect(runs[1]![0]).toBe(middle);
    expect(Math.hypot(middle.lat - 37.77, middle.lon + 122.43)).toBeLessThan(0.005);
  });

  it('keep every stop of a town that has only some memories, and of a scrapbook', () => {
    expect(routeLines(chain(town('weekend', 50)))).toHaveLength(1);
    expect(routeLines(chain(town('weekend', 50))).flat()).toHaveLength(50);
    expect(routeLines(chain(town('home', 51)))).toEqual([]);
    expect(routeLines(chain(town('book', 51)), true).flat()).toHaveLength(51);
  });

  it('know a town on both sides of the date line, and two towns next to each other', () => {
    const taveuni = town('fiji', 60, -16.8, 180).map((stop) => ({ ...stop, lon: stop.lon > 180 ? stop.lon - 360 : stop.lon }));
    expect(new Set(crowdedTowns(taveuni).values()).size).toBe(1);
    expect(new Set(crowdedTowns([...town('a', 60, 0, 0), ...town('b', 60, 0, 1)]).values()).size).toBe(2);
  });

  it('find the same towns as a look at every pair', () => {
    // Around the globe, along the cubes' edges and at the poles.
    const stops = Array.from({ length: 700 }, (_, i) => at(`m${i}`,
      i % 7 ? 0.35 * Math.sin(i * 1.7) : 89.9 * Math.sign(Math.sin(i)), i % 7 ? 0.6 * Math.sin(i * 0.37) : i * 13 % 360 - 180));
    const rad = Math.PI / 180;
    const kilometers = (a: Stop, b: Stop) => 6371 * Math.acos(Math.min(1, Math.sin(a.lat * rad) * Math.sin(b.lat * rad) +
      Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos((a.lon - b.lon) * rad)));
    const crowded = crowdedTowns(stops);
    expect(crowded.size).toBeGreaterThan(300);
    // Every town reaches 25 km from its first memory, so no memory is farther than twice that from its middle.
    for (const [stop, middle] of crowded) expect(kilometers(stop, middle)).toBeLessThan(50.1);
    // And whoever has more than fifty others close by is in one.
    for (const stop of stops) {
      if (stops.filter((other) => kilometers(stop, other) < 2).length > 50) expect(crowded.has(stop)).toBe(true);
    }
  });

  it('take little time for forty thousand places all over the world', () => {
    const stops = Array.from({ length: 40_000 }, (_, i) => at(`m${i}`, 60 * Math.sin(i * 1.7), 179 * Math.sin(i * 0.37)));
    const start = performance.now();
    const line = lineBetween(stops);
    for (const [a, b] of chain(stops)) line(a, b);
    expect(performance.now() - start).toBeLessThan(5_000);
  });
});
