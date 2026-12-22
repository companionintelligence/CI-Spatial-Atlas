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
    expect(poly.outline).toBe(true);
    expect(poly.outlineWidth).toBe(2);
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
    expect(poly.outline).toBe(false);
  });

  it('rejects degenerate geometry at the schema boundary', () => {
    expect(() => loadStory({ ...base, items: [{ id: 'l', type: 'line', positions: [{ lat: 1, lon: 2 }] }] })).toThrow();
    expect(() =>
      loadStory({ ...base, items: [{ id: 'p', type: 'polygon', positions: [{ lat: 1, lon: 2 }, { lat: 3, lon: 4 }] }] }),
    ).toThrow();
  });
});
