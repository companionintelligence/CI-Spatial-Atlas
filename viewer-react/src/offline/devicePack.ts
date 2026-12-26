import type { Road } from './deviceGraph';
import type { XY } from './itinerary';

export const maxPack = 256 * 1024 * 1024;
export type CatalogEntry = { name: string; sha256: string; bytes: number };
export type Pack = {
  name: string;
  source: string;
  bounds: number[];
  roads: Road[];
  places: [string, number, number][];
  tiles: number[][];
};
export function ensure(ok: unknown): asserts ok {
  if (!ok) throw Error('Invalid map');
}
export const validId = (s: string) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
export async function hash(blob: Blob) {
  const data = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(data), (b) => b.toString(16).padStart(2, '0')).join('');
}
const integer = Number.isSafeInteger;
const list = (v: unknown, max: number) => Array.isArray(v) && v.length <= max;
const text = (s: string, max: number) => typeof s === 'string' && s.length <= max;
export function validate(pack: Pack) {
  const { bounds, roads, places, tiles } = pack;
  ensure(
    validId(pack.source) &&
      text(pack.name, 80) &&
      pack.name.trim() &&
      list(bounds, 4) &&
      bounds.length === 4 &&
      bounds.every(Number.isFinite),
  );
  const [w, s, e, n] = bounds;
  ensure(-180 <= w && w < e && e <= 180 && -86 <= s && s < n && n <= 86);
  ensure(list(roads, 50000) && roads.length && list(places, 100000) && list(tiles, 100000) && tiles.length);
  let count = 0,
    car = false;
  const ids = new Set<number>();
  for (const road of roads) {
    ensure(list(road, 8) && road.length === 8);
    const [id, name, kind, circle, speeds, xy, stops, rules] = road;
    ensure(integer(id) && !ids.has(id) && text(name, 300) && text(kind, 80) && typeof circle === 'boolean');
    ids.add(id);
    ensure(list(speeds, 4) && speeds.length === 4 && speeds.every((v) => integer(v) && v >= 0 && v <= 10000));
    if (speeds[0] || speeds[1]) car = true;
    ensure(
      list(xy, 1000000) &&
        xy.length >= 4 &&
        xy.length % 2 === 0 &&
        xy.every((v, i) => integer(v) && Math.abs(v) <= (i % 2 ? 900000000 : 1800000000)),
    );
    count += xy.length / 2;
    ensure(count <= 500000);
    ensure(list(stops, xy.length / 2) && list(rules, 256));
    for (const stop of stops)
      ensure(
        list(stop, 5) &&
          stop.length === 5 &&
          stop.every(integer) &&
          stop[0] >= 0 &&
          stop[0] < xy.length / 2 &&
          stop.slice(1).every((v) => v >= -1 && v < 86400),
      );
    for (const rule of rules)
      ensure(list(rule, 3) && rule.length === 3 && rule.every(integer) && rule[1] >= 1 && rule[1] <= 7);
  }
  ensure(car);
  for (const p of places)
    ensure(
      list(p, 3) &&
        p.length === 3 &&
        text(p[0], 160) &&
        Number.isFinite(p[1]) &&
        Number.isFinite(p[2]) &&
        p[1] >= w &&
        p[1] <= e &&
        p[2] >= s &&
        p[2] <= n,
    );
}
export async function unpack(blob: Blob, expected: string) {
  ensure(blob.size > 12 && blob.size <= maxPack && validId(expected) && (await hash(blob)) === expected);
  const prefix = await blob.slice(0, 12).arrayBuffer();
  ensure(new TextDecoder().decode(prefix.slice(0, 8)) === 'CIMAP01\n');
  let offset = 12 + new DataView(prefix).getUint32(8, true);
  ensure(offset > 12 && offset < blob.size);
  const stream = blob.slice(12, offset).stream().pipeThrough(new DecompressionStream('gzip'));
  const reader = stream.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let bytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > 64 * 1024 * 1024) {
      await reader.cancel();
      throw Error('Index too large');
    }
    chunks.push(new Uint8Array(value));
  }
  const data: Pack = JSON.parse(await new Blob(chunks).text());
  validate(data);
  const images = new Map<string, number[]>();
  let maxZoom = 0;
  for (const row of data.tiles) {
    ensure(list(row, 4) && row.length === 4 && row.every(integer));
    const [z, x, y, size] = row;
    ensure(z >= 0 && z <= 20 && x >= 0 && x < 2 ** z && y >= 0 && y < 2 ** z && size > 0 && size <= 1048576);
    const key = [z, x, y].join('/');
    ensure(!images.has(key));
    images.set(key, [offset, offset + size]);
    offset += size;
    maxZoom = Math.max(maxZoom, z);
  }
  ensure(offset === blob.size);
  function tile(z: number, x: number, y: number) {
    const span = images.get([z, x, y].join('/'));
    return span ? blob.slice(span[0], span[1], 'image/png') : null;
  }
  return { data, tile, maxZoom };
}

function normalize(s: string) {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}
export function lookup(data: Pack, query: string) {
  const q = normalize(query);
  const features: { properties: { name: string }; geometry: { type: 'Point'; coordinates: XY } }[] = [];
  if (q) {
    const rows = data.places
      .map(([name, x, y]) => ({ name, x, y, key: normalize(name) }))
      .filter((p) => p.key.includes(q));
    rows.sort((a, b) => Number(b.key === q) - Number(a.key === q) || a.key.indexOf(q) - b.key.indexOf(q));
    for (const { name, x, y } of rows.slice(0, 6))
      features.push({ properties: { name }, geometry: { type: 'Point', coordinates: [x, y] } });
  }
  return { features };
}
