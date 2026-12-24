import { describe, it, expect } from 'vitest';
import { loadStory, storyToCzml } from '../src/index.js';
import atlas from './fixtures/atlas-story.json';
import scrapbook from './fixtures/earth2-scrapbook.json';

describe('storyToCzml', () => {
  it('emits a document/clock packet spanning the timeline', () => {
    const { czml } = storyToCzml(loadStory(scrapbook));
    expect(czml[0]?.id).toBe('document');
    expect((czml[0] as any).clock.interval).toBe(
      '2026-05-09T08:00:00.000Z/2026-05-10T20:00:00.000Z',
    );
  });

  it('emits typed entity packets and separates 3D tilesets', () => {
    const { czml, tilesets } = storyToCzml(loadStory(scrapbook));

    const track = czml.find((p) => p.id === 'trk_walk_day1');
    expect((track?.position as any).epoch).toBe('2026-05-09T09:20:00.000Z');

    const photo = czml.find((p) => p.id === 'ph_comercio');
    expect(photo?.billboard).toBeTruthy();

    // The Jerónimos splat is not expressible in CZML → returned as a tileset.
    const jer = tilesets.find((t) => t.id === 'splat_jeronimos');
    expect(jer?.kind).toBe('gaussian-splat');
    expect(czml.find((p) => p.id === 'splat_jeronimos')).toBeUndefined();
  });

  it('has something on the map until the end of its last day, and all day when it has only one', () => {
    const there = (time: object) => storyToCzml(loadStory({ ...base, timeline: undefined, items: [
      { id: 'l', type: 'line', positions: [{ lat: 1, lon: 2 }, { lat: 3, lon: 4 }], time },
      { id: 'later', type: 'marker', position: { lat: 1, lon: 2 }, time: '2026-05-09' },
    ] })).czml[1]!.availability;
    expect(there({ start: '2026-05-01', end: '2026-05-03' })).toBe('2026-05-01T00:00:00.000Z/2026-05-04T00:00:00.000Z');
    expect(there({ start: '2026-05-01', stop: '2026-05-01' })).toBe('2026-05-01T00:00:00.000Z/2026-05-02T00:00:00.000Z');
    expect(there({ start: '2026-05-01T10:00:00Z', end: '2026-05-01T12:00:00Z' })).toBe('2026-05-01T10:00:00.000Z/2026-05-01T12:00:00.000Z');
    // Without a length, or the wrong way around, it stays like something that has no end.
    expect(there({ start: '2026-05-01T10:00:00Z', end: '2026-05-01T10:00:00Z' })).toBe('2026-05-01T10:00:00.000Z/2026-05-09T11:00:00.000Z');
    expect(there({ start: '2026-05-03', end: '2026-05-01' })).toBe('2026-05-03T00:00:00.000Z/2026-05-09T11:00:00.000Z');
    expect(there({ start: '1890', end: '1910' })).toBe('1890-01-01T00:00:00.000Z/1911-01-01T00:00:00.000Z');
    expect(there({ start: '1890', end: '1910-12' })).toBe('1890-01-01T00:00:00.000Z/1911-01-01T00:00:00.000Z');
  });

  it('gives Cesium only times that it can read, whatever a story has', () => {
    const at = (time: string) => ({ lat: 46, lon: 7, time });
    const ends = ['12/31/9999', '9999-12-31', '0001-01-01', '-000043-03-15', '+012000-01-01'];
    for (const odd of ends) {
      const { czml, tilesets } = storyToCzml(loadStory({ ...base, timeline: { start: '2026-05-01', stop: '2026-05-02', current: odd },
        items: [
          { id: 't', type: 'track', path: [at('2026-05-01T10:00:00Z'), { ...at(odd), lat: 46.1 }] },
          { id: 'u', type: 'track', path: [at(odd), { ...at('2026-05-01T10:00:00Z'), lat: 46.1 }] },
          { id: 'm', type: 'marker', position: { lat: 1, lon: 2 }, time: { start: '2026-05-01', end: odd } },
        ],
        layers: [{ id: 'l', kind: '3d-tiles', uri: 'https://example.org/tileset.json', availability: { start: '2026-05-01', stop: odd } }] }));
      const spans = [...czml.map((packet) => packet.availability), ...tilesets.map((set) => set.availability)].filter((span) => span !== undefined);
      const clock = czml[0]!.clock as { interval: string; currentTime: string };
      for (const span of [...spans, clock.interval]) expect(span).toMatch(/^\d{4}-\S+Z\/\d{4}-\S+Z$/);
      expect(clock.currentTime).toMatch(/^\d{4}-/);
    }
  });

  it('projects Atlas media reconstructions + layers into tilesets', () => {
    const { tilesets } = storyToCzml(loadStory(atlas));
    const urls = tilesets.map((t) => t.url);
    expect(urls).toContain('https://tiles.example.com/accra/tileset.json');
    expect(urls).toContain('https://tiles.example.com/singapore/tileset.json');
  });
});

const base = {
  schema: 'companion.atlas/story@1',
  id: 's',
  title: 'T',
  timeline: { start: '2026-01-01T00:00:00Z', stop: '2026-01-02T00:00:00Z' },
  scenes: [],
};

describe('storyToCzml — descriptions', () => {
  it('escapes the words, because CZML reads them as HTML', () => {
    const at = { lat: 1, lon: 2 };
    const { czml } = storyToCzml(loadStory({ ...base, items: [
      { id: 'pin', type: 'marker', position: at, description: 'a < b & <i>c</i>' },
      { id: 'photo', type: 'photo', position: at, description: '<b>', media: { url: 'https://example.com/a.jpg?b="' } },
    ] }));
    expect(czml[1]!.description).toBe('a &lt; b &amp; &lt;i&gt;c&lt;/i&gt;');
    expect(czml[2]!.description).toContain('src="https://example.com/a.jpg?b=&quot;"');
    expect(czml[2]!.description).toContain('<p>&lt;b&gt;</p>');
  });
});

describe('storyToCzml — recorded tracks', () => {
  type Line = { positions: { cartographicDegrees: number[] }; clampToGround: boolean; material: { polylineOutline: { color: { rgba: number[] } } } };
  const START = Date.parse('2026-01-01T09:00:00Z');
  /** Samples `step` degrees of latitude and `seconds` apart, about 111 m for each thousandth of a degree. */
  const walk = (count: number, step: number, seconds: number, height?: number) => Array.from({ length: count }, (_, i) => ({
    lat: 46 + i * step, lon: 7.7, height, time: new Date(START + i * seconds * 1000).toISOString(),
  }));
  const draw = (path: ReturnType<typeof walk>) => {
    const packets = storyToCzml(loadStory({ ...base, items: [{ id: 't', type: 'track', path }] })).czml.slice(1);
    const [dot, way, ...pieces] = packets;
    return { dot: dot!, way: way?.polyline as Line, pieces, packets };
  };
  const heights = (flat: number[], stride: number) => flat.filter((_, i) => i % stride === stride - 1);

  it('shows the whole way at once, and in full color what is behind the traveler', () => {
    const { packets, way, pieces } = draw(walk(5, 0.01, 600));
    // The soft line has no time of its own: a file shows where it goes as soon as it is open.
    expect(packets[1]!.availability).toBeUndefined();
    expect(way.material.polylineOutline.color.rgba[3]).toBe(140);
    expect(way.positions.cartographicDegrees.filter((_, i) => i % 3 === 1)).toEqual([46, 46.01, 46.02, 46.03, 46.04]);
    // Every piece appears when the traveler has passed it, and stays after the walk.
    expect(pieces.map((p) => p.availability)).toEqual([
      '2026-01-01T09:10:00.000Z', '2026-01-01T09:20:00.000Z', '2026-01-01T09:30:00.000Z', '2026-01-01T09:40:00.000Z',
    ].map((from) => `${from}/9999-12-31T24:00:00Z`));
    expect(pieces.map((p) => (p.polyline as Line).positions.cartographicDegrees[1])).toEqual([46, 46.01, 46.02, 46.03]);
    expect(pieces.every((p) => (p.polyline as Line).material.polylineOutline.color.rgba[3] === 255)).toBe(true);
  });

  it('draws a mountain walk on the ground, where its waypoints are', () => {
    const { dot, way, pieces } = draw(walk(5, 0.01, 600, 2500));
    expect(way.clampToGround).toBe(true);
    expect(pieces.every((p) => (p.polyline as Line).clampToGround)).toBe(true);
    expect(new Set(heights(way.positions.cartographicDegrees, 3))).toEqual(new Set([0]));
    expect(new Set(heights((dot.position as { cartographicDegrees: number[] }).cartographicDegrees, 4))).toEqual(new Set([0]));
    expect((dot.point as { heightReference?: string }).heightReference).toBe('CLAMP_TO_GROUND');
  });

  it('keeps a flight at its height', () => {
    // A tenth of a degree in 50 seconds is about 800 km/h.
    const { dot, way } = draw(walk(5, 0.1, 50, 11_000));
    expect(way.clampToGround).toBe(false);
    expect(new Set(heights(way.positions.cartographicDegrees, 3))).toEqual(new Set([11_000]));
    expect(dot.point).not.toHaveProperty('heightReference');
  });

  it('does not take off for a few wild samples', () => {
    const path = walk(200, 0.0001, 10, 2500);
    path[90] = { ...path[90]!, lat: 0, lon: 0 };
    expect(draw(path).way.clampToGround).toBe(true);
  });

  it('draws a day of samples with lines that a phone can hold', () => {
    const { way, pieces } = draw(walk(86_400, 0.00005, 1));
    expect(way.positions.cartographicDegrees.length / 3).toBeLessThanOrEqual(10_002);
    expect(pieces.length).toBeLessThanOrEqual(81);
    // To its very end.
    expect(way.positions.cartographicDegrees.at(-2)).toBeCloseTo(46 + 86_399 * 0.00005, 9);
    expect((pieces.at(-1)!.polyline as Line).positions.cartographicDegrees.at(-2)).toBeCloseTo(46 + 86_399 * 0.00005, 9);
  });

  it('draws a season of rides with lines that a phone can hold, and each where it went', () => {
    // A point every second, some metres to the left or the right of a winding road.
    const items = Array.from({ length: 30 }, (_, ride) => ({
      id: `ride${ride}`, type: 'track', path: Array.from({ length: 1_500 }, (_, i) => ({
        lat: 46 + ride / 10 + i * 0.00005 + Math.sin(i * 2.1) * 0.00002, lon: 7.7 + Math.sin(i / 60) * 0.002,
        time: new Date(START + i * 1000).toISOString(),
      })),
    }));
    const lines = storyToCzml(loadStory({ ...base, items })).czml.filter((p) => p.polyline)
      .map((p) => ({ id: p.id, flat: (p.polyline as Line).positions.cartographicDegrees }));
    expect(lines.reduce((n, { flat }) => n + flat.length / 3, 0)).toBeLessThan(65_000);
    // What lights up piece by piece is the same line, from its first point to its last.
    const [way, ...pieces] = lines.filter(({ id }) => id.startsWith('ride7#'));
    expect(pieces.flatMap(({ flat }, i) => (i ? flat.slice(3) : flat))).toEqual(way!.flat);
    const { path } = items[7]!;
    expect(way!.flat.slice(0, 2)).toEqual([path[0]!.lon, path[0]!.lat]);
    expect(way!.flat.slice(-3, -1)).toEqual([path.at(-1)!.lon, path.at(-1)!.lat]);
    // The road turns every three minutes, two hundred metres to either side.
    const across = way!.flat.filter((_, i) => i % 3 === 0);
    expect(Math.min(...across)).toBeCloseTo(7.698, 4);
    expect(Math.max(...across)).toBeCloseTo(7.702, 4);
  });

  it('draws a long ride where it went, also beside hundreds of short recordings', () => {
    // A phone that loses its satellites begins a new recording each time.
    const recording = (id: string, from: number, count: number) => ({
      id, type: 'track', path: Array.from({ length: count }, (_, i) => ({
        lat: from + i * 0.00005, lon: 7.7 + Math.sin(i / 60) * 0.002, time: new Date(START + i * 1000).toISOString(),
      })),
    });
    const ride = recording('ride', 46, 3_000);
    const short = Array.from({ length: 1_000 }, (_, i) => recording(`short${i}`, 47 + i / 100, 5));
    const { czml } = storyToCzml(loadStory({ ...base, items: [ride, ...short] }));
    const flat = (czml.find((p) => p.id === 'ride#way')!.polyline as Line).positions.cartographicDegrees;
    let corner = 0;
    const beside = ride.path.map(({ lat, lon }) => {
      while (flat[corner * 3 + 4]! < lat) corner += 1;
      const [west, south, , east, north] = flat.slice(corner * 3) as [number, number, number, number, number];
      return Math.abs(west + (east - west) * (lat - south) / (north - south) - lon);
    });
    // Four metres.
    expect(Math.max(...beside)).toBeLessThan(0.00005);
  });

  it('has no line for a recording that stayed in one place', () => {
    expect(draw(walk(20, 0, 60)).packets.map((p) => p.id)).toEqual(['t']);
  });
});

describe('storyToCzml — drawn line and polygon', () => {
  it('puts a line in polyline.positions, not the packet position', () => {
    const { czml } = storyToCzml(
      loadStory({
        ...base,
        items: [
          {
            id: 'l',
            type: 'line',
            positions: [
              { lat: 1, lon: 2 },
              { lat: 3, lon: 4 },
            ],
            color: '#ffcc00',
            width: 6,
            time: { at: '2026-01-01T06:00:00Z' },
          },
        ],
      }),
    );
    const line = czml.find((p) => p.id === 'l')!;
    // A top-level `position` here would render nothing, silently.
    expect(line.position).toBeUndefined();
    expect(line.polyline).toEqual({
      positions: { cartographicDegrees: [2, 1, 0, 4, 3, 0] },
      material: { solidColor: { color: { rgba: [255, 204, 0, 255] } } },
      width: 6,
      clampToGround: true,
      arcType: 'GEODESIC',
    });
    expect(line.availability).toBe('2026-01-01T06:00:00.000Z/2026-01-02T00:00:00.000Z');
  });

  it('is always there without a time, and the same whatever comes to the map', () => {
    const line = { id: 'l', type: 'line', positions: [{ lat: 1, lon: 2 }, { lat: 3, lon: 4 }] };
    const drawn = (...others: object[]) =>
      storyToCzml(loadStory({ ...base, timeline: undefined, items: [line, ...others] })).czml.find((p) => p.id === 'l')!;
    expect(drawn().availability).toBeUndefined();
    expect(drawn({ ...line, id: 'later', time: '2031-05-01T00:00:00Z' })).toEqual(drawn());
  });

  it('draws a trail of hundreds of thousands of points with as many as a phone can hold', () => {
    const drawn = (count: number, step: number) => {
      const positions = Array.from({ length: count }, (_, i) => ({ lat: 40 + i * step, lon: 7 + (i * 7_919 % 1_000) / 2_000_000 }));
      const line = storyToCzml(loadStory({ ...base, items: [{ id: 'l', type: 'line', positions }] })).czml[1]!
        .polyline as { positions: { cartographicDegrees: number[] } };
      return { positions, flat: line.positions.cartographicDegrees };
    };
    const { positions, flat } = drawn(120_000, 0.0001);
    expect(flat.length / 3).toBeLessThanOrEqual(50_001);
    expect(flat.length / 3).toBeGreaterThan(10_000);
    expect(flat.slice(0, 3)).toEqual([7, 40, 0]);
    expect(flat.slice(-3)).toEqual([positions.at(-1)!.lon, positions.at(-1)!.lat, 0]);
    // The lines of a house or a path are short, and every corner counts.
    expect(drawn(20_000, 0.000001).flat).toHaveLength(60_000);
  });

  it('draws a map full of trails with as many points as a phone can hold, and every short street whole', () => {
    const points = (...items: object[]) => new Map(storyToCzml(loadStory({ ...base, items })).czml.slice(1)
      .map((p) => [p.id, (p.polyline as { positions: { cartographicDegrees: number[] } }).positions.cartographicDegrees.length / 3]));
    const trail = (n: number) => ({ id: `trail${n}`, type: 'line', positions: Array.from({ length: 4_000 }, (_, i) =>
      ({ lat: 30 + n + i * 0.0001, lon: 7 + (i * 7_919 % 1_000) / 2_000_000 })) });
    const street = (n: number) => ({ id: `street${n}`, type: 'line', positions: Array.from({ length: 5 }, (_, i) =>
      ({ lat: 46 + n / 1_000 + i * 0.0001, lon: 7 + (i % 2) * 0.0001 })) });

    const trails = points(...Array.from({ length: 30 }, (_, n) => trail(n)), street(0));
    expect([...trails.values()].reduce((a, b) => a + b)).toBeLessThanOrEqual(50_000);
    expect(trails.get('street0')).toBe(5);
    const town = points(...Array.from({ length: 12_000 }, (_, n) => street(n)));
    expect([...town.values()].every((n) => n === 5)).toBe(true);
  });

  it('honours per-vertex heights instead of draping when they are present', () => {
    const { czml } = storyToCzml(
      loadStory({
        ...base,
        items: [{ id: 'l', type: 'line', positions: [{ lat: 1, lon: 2, height: 500 }, { lat: 3, lon: 4, height: 700 }] }],
      }),
    );
    expect((czml.find((p) => p.id === 'l')!.polyline as { clampToGround: boolean }).clampToGround).toBe(false);
  });

  it('emits polygon holes as an array of position lists', () => {
    const { czml } = storyToCzml(
      loadStory({
        ...base,
        items: [
          {
            id: 'p',
            type: 'polygon',
            positions: [{ lat: 0, lon: 0 }, { lat: 0, lon: 1 }, { lat: 1, lon: 1 }],
            holes: [[{ lat: 0.2, lon: 0.2 }, { lat: 0.2, lon: 0.6 }, { lat: 0.6, lon: 0.6 }]],
            fillColor: '#39c0ff',
            fillOpacity: 0.25,
            outlineColor: '#ffffff',
            outlineWidth: 2,
          },
        ],
      }),
    );
    const poly = czml.find((p) => p.id === 'p')!.polygon as Record<string, unknown>;
    expect(poly.holes).toEqual({ cartographicDegrees: [[0.2, 0.2, 0, 0.6, 0.2, 0, 0.6, 0.6, 0]] });
    expect(poly.fill).toBe(true);
    expect(poly.material).toEqual({ solidColor: { color: { rgba: [57, 192, 255, 64] } } });
    expect(czml.filter((p) => p.polyline).map((p) => (p.polyline as { width: number }).width)).toEqual([2, 2]);
    // Draped, so per-vertex heights must be off or the shape sinks into terrain.
    expect(poly.perPositionHeight).toBe(false);
  });

  it('treats fillOpacity 0 / outlineWidth 0 as "off", not as unset', () => {
    const { czml } = storyToCzml(
      loadStory({
        ...base,
        items: [
          {
            id: 'p',
            type: 'polygon',
            positions: [{ lat: 0, lon: 0 }, { lat: 0, lon: 1 }, { lat: 1, lon: 1 }],
            fillOpacity: 0,
            outlineWidth: 0,
          },
        ],
      }),
    );
    const poly = czml.find((p) => p.id === 'p')!.polygon as Record<string, unknown>;
    expect(poly.fill).toBe(false);
    expect(poly).not.toHaveProperty('outline');
    expect(czml.some((p) => p.polyline)).toBe(false);
  });

  describe('the outline of an area', () => {
    const ring = [{ lat: 0, lon: 0 }, { lat: 0, lon: 1 }, { lat: 1, lon: 1 }];
    const area = { type: 'polygon', positions: ring, fillColor: '#39c0ff', outlineColor: '#ff2020', outlineWidth: 4 };
    const outlines = (...items: Record<string, unknown>[]) =>
      storyToCzml(loadStory({ ...base, items: items.map((item, i) => ({ id: `a${i}`, ...area, ...item })) })).czml
        .filter((p) => p.polyline) as { id: string; availability?: string; polyline: Record<string, any> }[];

    it('is a closed line, which Cesium can draw on the ground and as wide as it should be', () => {
      const hole = [{ lat: 0.2, lon: 0.4 }, { lat: 0.2, lon: 0.6 }, { lat: 0.4, lon: 0.6 }];
      const [outer, inner, ...more] = outlines({ holes: [hole], time: '2026-05-04' });
      expect(more).toEqual([]);
      expect([outer!.id, inner!.id]).toEqual(['a0', 'a0#hole0']);
      expect(outer!.polyline).toEqual({
        positions: { cartographicDegrees: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0] },
        material: { solidColor: { color: { rgba: [255, 32, 32, 255] } } },
        width: 4, clampToGround: true, arcType: 'GEODESIC',
      });
      expect(inner!.polyline.positions.cartographicDegrees).toHaveLength(12);
      expect(outer!.availability).toBeDefined();
      expect(inner!.availability).toBe(outer!.availability);
    });

    it('has the color of the area when it has none, and the heights of one that is in the air', () => {
      const [low, high] = outlines(
        { outlineColor: undefined, outlineWidth: undefined, clampToGround: true, positions: ring.map((p) => ({ ...p, height: 700 })) },
        { positions: ring.map((p) => ({ ...p, height: 700 })) });
      expect(low!.polyline).toMatchObject({ width: 1, clampToGround: true, material: { solidColor: { color: { rgba: [57, 192, 255, 255] } } } });
      expect(low!.polyline.positions.cartographicDegrees[2]).toBe(0);
      expect(high!.polyline.clampToGround).toBe(false);
      expect(high!.polyline.positions.cartographicDegrees[2]).toBe(700);
    });

    it('is not on the ground where that would be thousands of pieces, as for all countries of the world', () => {
      const country = { positions: ring.map((p) => ({ lat: p.lat * 20, lon: p.lon * 20, height: 5 })), clampToGround: true };
      expect(outlines(country, country).every((p) => p.polyline.clampToGround)).toBe(true);
      const many = outlines(...Array.from({ length: 20 }, () => country));
      expect(many).toHaveLength(20);
      expect(many.some((p) => p.polyline.clampToGround)).toBe(false);
      expect(many[0]!.polyline.positions.cartographicDegrees[2]).toBe(0);
    });

    it('is left to Cesium for the houses of a town, where thousands of lines more are too much for a phone', () => {
      const houses = (count: number) => storyToCzml(loadStory({ ...base, items: Array.from({ length: count }, (_, i) => {
        const lat = 46 + Math.floor(i / 100) * 0.0002, lon = 7 + (i % 100) * 0.0003;
        return { ...area, id: `house${i}`, positions: [{ lat, lon }, { lat, lon: lon + 0.0001 }, { lat: lat + 0.0001, lon: lon + 0.0001 }, { lat: lat + 0.0001, lon }] };
      }) })).czml.slice(1);
      const village = houses(5_000);
      expect(village[0]!.polygon).not.toHaveProperty('outline');
      const lines = village.filter((p) => p.polyline).map((p) => p.polyline as { positions: { cartographicDegrees: number[] } });
      expect(lines).toHaveLength(5_000);
      expect(lines.every((line) => line.positions.cartographicDegrees.length === 15)).toBe(true);

      const town = houses(5_001);
      expect(town.some((p) => p.polyline)).toBe(false);
      expect(town[0]!.polygon).toMatchObject({ outline: true, outlineColor: { rgba: [255, 32, 32, 255] } });
    });

    it('is still there for a small island beside a coast of a hundred thousand points', () => {
      const around = (lat: number, count: number, radius: (i: number) => number) => Array.from({ length: count }, (_, i) => {
        const angle = i / count * 2 * Math.PI;
        return { lat: lat + radius(i) * Math.sin(angle), lon: radius(i) * Math.cos(angle) };
      });
      const [coast, island] = outlines(
        { positions: around(0, 120_000, (i) => 20 + (Math.abs(Math.sin(i * 12.9898) * 43_758.5453) % 1) / 100) },
        { positions: around(40, 10, () => 0.001), fillOpacity: 0 });
      expect(coast!.polyline.positions.cartographicDegrees.length / 3).toBeLessThanOrEqual(50_000);
      const lats = island!.polyline.positions.cartographicDegrees.filter((_: number, i: number) => i % 3 === 1);
      expect(Math.max(...lats) - Math.min(...lats)).toBeGreaterThan(0.0015);
    });

    it('has fewer points in a giant file, and the area keeps its own', () => {
      const items = Array.from({ length: 60 }, (_, n) => ({ ...area, id: `island${n}`, positions: Array.from({ length: 2_000 }, (_, i) => {
        const angle = i / 1_000 * Math.PI, radius = 0.3 + 0.001 * Math.sin(i / 3);
        return { lat: n - 30 + radius * Math.sin(angle), lon: radius * Math.cos(angle) };
      }) }));
      const { czml } = storyToCzml(loadStory({ ...base, items }));
      const flat = (kind: 'polygon' | 'polyline') => czml.filter((p) => p[kind]).map((p) => (p[kind] as { positions: { cartographicDegrees: number[] } }).positions.cartographicDegrees);
      expect(flat('polygon').every((places) => places.length === 6_000)).toBe(true);
      const lines = flat('polyline');
      expect(lines).toHaveLength(60);
      expect(lines.reduce((n, places) => n + places.length / 3, 0)).toBeLessThan(50_000);
      for (const [n, places] of lines.entries()) {
        expect(places.slice(-3)).toEqual(places.slice(0, 3));
        const north = Math.max(...places.filter((_, i) => i % 3 === 1));
        expect(north).toBeCloseTo(n - 30 + 0.3, 2);
      }
    });
  });

  it('rejects degenerate geometry at the schema boundary', () => {
    expect(() => loadStory({ ...base, items: [{ id: 'l', type: 'line', positions: [{ lat: 1, lon: 2 }] }] })).toThrow();
    expect(() =>
      loadStory({ ...base, items: [{ id: 'p', type: 'polygon', positions: [{ lat: 1, lon: 2 }, { lat: 3, lon: 4 }] }] }),
    ).toThrow();
  });
});

describe('storyToCzml — lines to the other side of the Earth', () => {
  type Spot = { lat: number; lon: number };
  const toRad = Math.PI / 180;
  const away = (a: Spot, b: Spot) => 2 * Math.asin(Math.min(1, Math.sqrt(
    Math.sin((b.lat - a.lat) * toRad / 2) ** 2 +
    Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * Math.sin((b.lon - a.lon) * toRad / 2) ** 2))) / toRad;
  const spots = (packet: { polyline?: unknown }): Spot[] => {
    const flat = (packet.polyline as { positions: { cartographicDegrees: number[] } }).positions.cartographicDegrees;
    return Array.from({ length: flat.length / 3 }, (_, i) => ({ lon: flat[i * 3]!, lat: flat[i * 3 + 1]! }));
  };
  const legs = (way: Spot[]) => way.slice(1).map((spot, i) => away(way[i]!, spot));
  const drawn = (item: object) => storyToCzml(loadStory({ ...base, items: [item] })).czml.slice(1);

  it('have no leg that is longer than a quarter of the way around, and take the shortest way', () => {
    for (const lat of [-90, -60, -36.7, 0, 20, 37.9, 60, 90]) {
      for (const [north, east] of [[0, 0], [0.1, -0.1], [0, 0.9], [0.5, 0], [-3, 4], [20, 30], [40, 100]] as const) {
        const from = { lat, lon: -5 }, to = { lat: Math.min(90, Math.max(-90, north - lat)), lon: 175 + east };
        const way = spots(drawn({ id: 'l', type: 'line', positions: [from, to] })[0]!);
        expect(Math.max(...legs(way)), `from ${lat}, off by ${north} and ${east}`).toBeLessThan(90.001);
        expect(legs(way).reduce((sum, leg) => sum + leg, 0)).toBeCloseTo(away(from, to), 4);
        expect([way[0], way.at(-1)]).toEqual([from, to]);
      }
    }
  });

  it('are drawn that way for a recording as well, whole and piece by piece', () => {
    const path = [[36.7, -5.2], [36.8, -5.1], [-36.8, 174.8], [-36.9, 174.7]]
      .map(([lat, lon], i) => ({ lat, lon, time: `2026-01-01T0${i}:00:00Z` }));
    const [, ...lines] = drawn({ id: 't', type: 'track', path });
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) expect(Math.max(...legs(spots(line)))).toBeLessThan(90.001);
  });

  it('have the dot of a flight on them, also where its recording has no position for hours', () => {
    const flight = [[49, 2.55, 0], [50, -10, 1], [48, -53, 5], [40.64, -73.78, 7]] as const;
    const path = flight.map(([lat, lon, hour]) => ({ lat, lon, height: 10_000, time: `2026-01-01T0${hour}:00:00Z` }));
    const flat = (drawn({ id: 't', type: 'track', path })[0]!.position as { cartographicDegrees: number[] }).cartographicDegrees;
    const dots = Array.from({ length: flat.length / 4 }, (_, i) =>
      ({ seconds: flat[i * 4]!, lon: flat[i * 4 + 1]!, lat: flat[i * 4 + 2]!, height: flat[i * 4 + 3]! }));
    // Cesium goes straight from one to the next, which is through the Earth when they are far apart.
    expect(Math.max(...legs(dots))).toBeLessThan(2.001);
    expect(dots.every((dot, i) => i === 0 || dot.seconds > dots[i - 1]!.seconds)).toBe(true);
    for (const [lat, lon, hour] of flight) expect(dots).toContainEqual({ seconds: hour * 3600, lon, lat, height: 10_000 });
    const middle = dots.find((dot) => dot.seconds === 3 * 3600)!;
    expect(away(middle, { lat: 50, lon: -10 })).toBeCloseTo(away(middle, { lat: 48, lon: -53 }), 6);
  });

  it('leave all other lines as they are, also over the date line', () => {
    const positions = [{ lat: 64, lon: 179.5 }, { lat: 65, lon: -179.5 }, { lat: 37.8, lon: -122.4 }, { lat: 51.5, lon: -0.1 }];
    expect(spots(drawn({ id: 'l', type: 'line', positions })[0]!)).toEqual(positions);
  });
});

describe('storyToCzml — heights that no place has', () => {
  const at = (height: number, lat = 46) => ({ lat, lon: 7.7, height });
  const packet = (item: object) => storyToCzml(loadStory({ ...base, items: [item] })).czml[1]!;

  it.each([1e15, 1e99, 99_999_999, -32_768, -99_999_999])('%d counts as none', (height) => {
    const line = packet({ id: 'l', type: 'line', positions: [at(height), at(height, 46.1)] })
      .polyline as { positions: { cartographicDegrees: number[] }; clampToGround: boolean };
    expect(line.positions.cartographicDegrees).toEqual([7.7, 46, 0, 7.7, 46.1, 0]);
    expect(line.clampToGround).toBe(true);
    const pin = packet({ id: 'm', type: 'marker', position: at(height) });
    expect(pin.position).toEqual({ cartographicDegrees: [7.7, 46, 0] });
    expect(pin.point).not.toHaveProperty('heightReference');
  });

  it('are not those of a dive, an airliner or a satellite', () => {
    for (const height of [-10_900, 12_000, 408_000, 35_786_000]) {
      expect(packet({ id: 'm', type: 'marker', position: at(height) }).position).toEqual({ cartographicDegrees: [7.7, 46, height] });
    }
  });

  it('are left out one by one, and the rest of a flight stays up', () => {
    const path = [0, 1, 2, 3].map((i) => ({ ...at(i === 1 ? -99_999_999 : 11_000, 46 + i / 10), time: `2026-01-01T09:0${i}:00Z` }));
    const dot = packet({ id: 't', type: 'track', path }).position as { cartographicDegrees: number[] };
    expect(dot.cartographicDegrees.filter((_, i) => i % 4 === 3)).toEqual([11_000, 0, 11_000, 11_000]);
  });
});
