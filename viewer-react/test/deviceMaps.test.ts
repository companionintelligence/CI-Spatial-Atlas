import { describe, expect, it } from 'vitest';
import { network, type Road } from '../src/offline/deviceGraph';
import { hash, lookup, unpack, type Pack } from '../src/offline/devicePack';
import type { XY } from '../src/offline/itinerary';

const a: XY = [0, 0],
  b: XY = [0.001, 0],
  c: XY = [0.002, 0],
  d: XY = [0.001, 0.001],
  e: XY = [0.002, 0.001];
const bounds = [-0.01, -0.01, 0.01, 0.01];
const road = (id: number, points: XY[], restrictions: number[][] = [], speeds = [1000, 0, 140, 140]): Road => [
  id,
  'Street ' + id,
  'residential',
  false,
  speeds,
  points.flatMap((p) => p.map((n) => Math.round(n * 1e7))),
  [],
  restrictions,
];
const trip = (roads: Road[]) => network(roads, bounds, 'car');

describe('On-device graph', () => {
  it('cannot drive backwards on a one-way, even between points on the same edge', () => {
    const street = road(1, [a, b, c]);
    const drive = trip([street]);
    expect(drive(a, c)?.profile).toBe('car');
    expect(drive(c, a)).toBeNull();
    expect(drive([0.0008, 0], [0.0002, 0])).toBeNull();
    expect(drive([0.0002, 0], [0.0008, 0])?.meters).toBe(67);
    expect(network([street], bounds, 'pedestrian')(c, a)?.profile).toBe('pedestrian');
  });
  it('computes a legal alternate path when a turn is prohibited', () => {
    const route = trip([road(1, [a, b], [[2, 4, 0]]), road(2, [b, c]), road(3, [b, d, e, c])]);
    expect(route(a, c)?.points).toEqual([a, b, d, e, c]);
    expect(route(b, c)?.points).toEqual([b, c]);
  });
  it('honors only turns at their junction and restrictions through a via way', () => {
    const r = trip([road(1, [a, b], [[3, 6, 0]]), road(2, [b, c]), road(3, [b, d])]);
    expect(r(a, c)).toBeNull();
    expect(r(a, d)?.points).toEqual([a, b, d]);
    const via = trip([road(1, [a, b], [[3, 2, 2]]), road(2, [b, [0.001, 0.0005], d]), road(3, [d, e])]);
    expect(via(a, e)).toBeNull();
    expect(via(b, e)?.points.at(-1)).toEqual(e);
  });
  it('does not connect two roads just because their drawing crosses', () => {
    expect(trip([road(1, [a, c]), road(2, [[0.001, -0.001], d])])(a, d)).toBeNull();
  });
  it('rejects gaps, barriers, out-of-region and missing coverage', () => {
    const street = road(1, [a, b, c]);
    street[6] = [[1, -1, -1, 0, 0]];
    const route = trip([street]);
    for (const x of [d, c, [0.0101, 0.001] as XY, [NaN, 0] as XY]) expect(route(a, x)).toBeNull();
    expect(trip([road(2, [a, b, c], [], [0, 0, 120, 120])])(a, c)).toBeNull();
  });
  it('counts distinct exits, without treating split carriageways as extra turns', () => {
    const circle = road(2, [b, d, e]);
    circle[3] = true;
    const r = trip([road(1, [a, b]), circle, road(3, [d, [0, 0.001]]), road(4, [e, c])])(a, c);
    expect(r?.steps.map((s) => [s.action, s.exit])).toEqual([
      ['depart', 0],
      ['roundabout', 2],
      ['arrive', 0],
    ]);
  });
});

describe('Downloaded map integrity', () => {
  const data: Pack = {
    name: 'Tiny',
    source: 'b'.repeat(64),
    bounds,
    roads: [road(1, [a, b, c])],
    places: [
      ['Café', ...b],
      ['Cafe North', ...d],
    ],
    tiles: [[0, 0, 0, 3]],
  };
  async function archive(pack: Pack = data) {
    const body = await new Response(
      new Blob([JSON.stringify(pack)]).stream().pipeThrough(new CompressionStream('gzip')),
    ).arrayBuffer();
    const size = new ArrayBuffer(4);
    new DataView(size).setUint32(0, body.byteLength, true);
    return new Blob(['CIMAP01\n', size, body, 'png']);
  }
  it('reads local tiles and performs accent-insensitive place search', async () => {
    const blob = await archive(),
      p = await unpack(blob, await hash(blob));
    expect(await p.tile(0, 0, 0)?.text()).toBe('png');
    expect(p.tile(1, 0, 0)).toBeNull();
    expect(lookup(p.data, 'Cafe').features[0].geometry.coordinates).toEqual(b);
  });
  it('refuses digest mismatches and malformed tile or road indexes', async () => {
    const blob = await archive();
    await expect(unpack(blob, 'a'.repeat(64))).rejects.toThrow();
    for (const source of [
      { ...data, tiles: [[0, 0, 0, 5]] },
      { ...data, roads: [road(2, [c])] },
    ]) {
      const invalid = await archive(source);
      await expect(unpack(invalid, await hash(invalid))).rejects.toThrow();
    }
  });
});
