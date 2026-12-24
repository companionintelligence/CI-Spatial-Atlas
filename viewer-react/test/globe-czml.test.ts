/**
 * The regression these exist for: an imported KML placemark was parsed, merged
 * into the story, and exported back to KML correctly — and never drawn, because
 * the globe's CZML filter dropped every packet the memory-pin layer was assumed
 * to redraw. The pin layer only draws entities derived from `story.scenes`, so
 * that assumption was wrong for everything that arrives as a sceneless item.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as Cesium from 'cesium';
import { storyToCzml, type Item, type Story } from '@companion-atlas/story';
import { itemOfPacket, keepForGlobe, redrawChanged } from '../src/renderers/globeCzml.js';

const NONE: ReadonlySet<string> = new Set();

describe('what is left out', () => {
  const track = {
    id: 'walk', type: 'track', title: 'Walk',
    path: Array.from({ length: 5 }, (_, i) => ({ lat: 46 + i / 100, lon: 7, time: `2026-05-04T08:0${i}:00Z` })),
  };
  const line = { id: 'ferry#2', type: 'line', positions: [{ lat: 0, lon: 0 }, { lat: 1, lon: 1 }] };
  const area = {
    id: 'park', type: 'polygon', positions: [{ lat: 0, lon: 0 }, { lat: 0, lon: 1 }, { lat: 1, lon: 1 }],
    holes: [[{ lat: 0.2, lon: 0.4 }, { lat: 0.2, lon: 0.6 }, { lat: 0.4, lon: 0.6 }]],
  };
  const packets = storyToCzml({ id: 's', title: 'S', items: [track, line, area], media: [], scenes: [], layers: [] } as unknown as Story).czml as { id: string }[];
  const kept = (...leftOut: string[]) => packets.filter((p) => keepForGlobe(p, NONE, { leftOut: new Set(leftOut) })).map((p) => p.id);

  it('is every piece of a track, and nothing else', () => {
    expect(kept().filter((id) => id.startsWith('walk')).length).toBeGreaterThan(2);
    expect(kept('walk')).toEqual(['document', 'ferry#2', 'park', 'park#hole0']);
  });

  it('is an area with the outline of the hole in it', () => {
    expect(kept('park', 'walk')).toEqual(['document', 'ferry#2']);
  });

  it('is found by an id that looks like a piece of a track', () => {
    expect(kept('ferry#2').some((id) => id.startsWith('ferry'))).toBe(false);
    expect(kept('ferry#2')).toContain('walk');
    // A press on any of them opens the card of its item.
    expect(new Set(packets.slice(1).map(({ id }) => itemOfPacket(id)))).toEqual(new Set(['walk', 'ferry#2', 'park']));
  });
});

describe('keepForGlobe', () => {
  it('keeps the document packet, which carries the clock', () => {
    expect(keepForGlobe({ id: 'document' }, NONE)).toBe(true);
  });

  it('keeps tracks and 3D models, as it always did', () => {
    expect(keepForGlobe({ id: 't', position: { epoch: '2026-01-01T00:00:00Z', cartographicDegrees: [0, 7, 46, 0] }, point: {} }, NONE)).toBe(true);
    expect(keepForGlobe({ id: 'm', model: {} }, NONE)).toBe(true);
  });

  it('keeps drawn geometry — no pin has ever stood in for a shape', () => {
    expect(keepForGlobe({ id: 'l', polyline: {} }, NONE)).toBe(true);
    expect(keepForGlobe({ id: 'p', polygon: {} }, NONE)).toBe(true);
  });

  it('still drops a located memory the pin layer redraws', () => {
    expect(keepForGlobe({ id: 'photo-1', billboard: {} }, NONE)).toBe(false);
    expect(keepForGlobe({ id: 'photo-2', point: {} }, NONE)).toBe(false);
  });

  it('keeps a sceneless point once it is named as a passthrough', () => {
    const ids = new Set(['imported-1']);
    expect(keepForGlobe({ id: 'imported-1', point: {} }, ids)).toBe(true);
    expect(keepForGlobe({ id: 'other', point: {} }, ids)).toBe(false);
  });

  describe('a passthrough billboard — a photo or video with no scene', () => {
    const ids = new Set(['photo-1']);

    it('is dropped by default, even once named as a passthrough', () => {
      // An upload used to reach the globe the instant it had no scene, with no
      // way to turn it back off. Omitting `opts` entirely must be as safe as
      // passing `{ showImages: false }` explicitly.
      expect(keepForGlobe({ id: 'photo-1', billboard: {} }, ids)).toBe(false);
      expect(keepForGlobe({ id: 'photo-1', billboard: {} }, ids, { showImages: false })).toBe(false);
    });

    it('is kept once the caller opts in, but only when it is also a named passthrough', () => {
      expect(keepForGlobe({ id: 'photo-1', billboard: {} }, ids, { showImages: true })).toBe(true);
      expect(keepForGlobe({ id: 'other', billboard: {} }, ids, { showImages: true })).toBe(false);
    });

    it('does not gate anything else on showImages — a plain point ignores it', () => {
      expect(keepForGlobe({ id: 'imported-1', point: {} }, new Set(['imported-1']), { showImages: false })).toBe(true);
    });
  });
});

describe('an imported KML story survives the filter', () => {
  // Exactly the shape the interop path produces: sceneless items, no scenes.
  const items: Item[] = [
    { id: 'kml-1', type: 'marker', position: { lat: 64.15, lon: -21.93 } },
    {
      id: 'kml-2',
      type: 'line',
      positions: [{ lat: 64.14, lon: -21.99 }, { lat: 64.17, lon: -21.9 }],
    },
    {
      id: 'kml-3',
      type: 'polygon',
      positions: [
        { lat: 64.13, lon: -21.97 },
        { lat: 64.13, lon: -21.89 },
        { lat: 64.17, lon: -21.89 },
      ],
    },
  ] as Item[];

  const story = {
    schema: 'companion.atlas/story@1',
    id: 'imported',
    title: 'Imported',
    scenes: [],
    items,
  } as unknown as Story;

  it('renders every imported feature', () => {
    const { czml } = storyToCzml(story);
    const ids = new Set(items.map((i) => i.id));
    const kept = czml.filter((p) => keepForGlobe(p, ids)).map((p) => String(p.id));

    for (const item of items) {
      expect(kept, `${item.type} ${item.id} must reach the globe`).toContain(item.id);
    }
  });

  it('draws all of a track: its moving point, its whole way and every piece of it', () => {
    const path = [0, 1, 2, 3].map((i) => ({ lat: 64.1 + i / 100, lon: -21.9, time: `2026-01-01T09:0${i}:00Z` }));
    const { czml } = storyToCzml({ ...story, items: [{ id: 't', type: 'track', path }] } as Story);
    expect(czml.filter((p) => keepForGlobe(p, NONE)).map((p) => p.id)).toEqual(['document', 't', 't#way', 't#piece0', 't#piece1', 't#piece2']);
  });

  it('renders the shapes even when nothing is declared a passthrough', () => {
    // Drawn geometry must not depend on the caller remembering to pass ids —
    // an authored story with a polygon and no import has the same need.
    const { czml } = storyToCzml(story);
    const kept = czml.filter((p) => keepForGlobe(p, NONE)).map((p) => String(p.id));
    expect(kept).toContain('kml-2');
    expect(kept).toContain('kml-3');
  });
});

describe('a second file on the map', () => {
  // Cesium asks of every value it reads whether it is one.
  beforeAll(() => { vi.stubGlobal('Image', class {}); });
  afterAll(() => { vi.unstubAllGlobals(); });

  const line = (id: string, over: object = {}): Item =>
    ({ id, type: 'line', positions: [{ lat: 46, lon: 7 }, { lat: 47, lon: 8 }], ...over }) as Item;
  const czmlOf = (...items: Item[]) => storyToCzml({ id: 's', title: 'S', items, media: [], scenes: [], layers: [] } as unknown as Story).czml;

  /** The globe with one story and then another, and what its lines are drawn from. */
  const show = async (first: ReturnType<typeof czmlOf>, second: ReturnType<typeof czmlOf>) => {
    const source = new Cesium.CzmlDataSource();
    const drawn = new Map<string, Cesium.Entity>();
    let drawnAnew: string[] = [];
    // The same as in Cesium's visualizers: they know no more than what this event tells.
    source.entities.collectionChanged.addEventListener((_, added, removed) => {
      for (const { id } of removed) drawn.delete(id);
      for (const entity of added) drawn.set(entity.id, entity);
      drawnAnew.push(...added.map(({ id }) => id));
    });
    await source.load(first);
    drawnAnew = [];
    await source.load(second);
    redrawChanged(source.entities, first, second);
    return { source, drawn, drawnAnew };
  };
  const at = (time: string) => Cesium.JulianDate.fromIso8601(time);

  it('leaves the lines of the first one for as long as the map goes on', async () => {
    const walk = line('walk', { time: '2020-05-01T10:00:00Z' });
    const { source, drawn } = await show(czmlOf(walk), czmlOf(walk, line('ride', { time: '2024-05-01T10:00:00Z' })));
    expect(drawn.get('walk')!.isAvailable(at('2023-01-01T00:00:00Z'))).toBe(true);
    expect(drawn.get('walk')).toBe(source.entities.getById('walk'));
    expect([...drawn.keys()].sort()).toEqual(['ride', 'walk']);
  });

  it('draws a line where it is now', async () => {
    const { drawn } = await show(czmlOf(line('walk')), czmlOf(line('walk', { positions: [{ lat: 10, lon: 7 }, { lat: 11, lon: 8 }] })));
    const [first] = drawn.get('walk')!.polyline!.positions!.getValue(at('2020-01-01T00:00:00Z')) as Cesium.Cartesian3[];
    expect(Cesium.Math.toDegrees(Cesium.Cartographic.fromCartesian(first!).latitude)).toBeCloseTo(10);
  });

  it('does not draw again what is the same as before', async () => {
    const { drawnAnew } = await show(czmlOf(line('walk'), line('swim')), czmlOf(line('walk'), line('swim', { title: 'Swim' }), line('ride')));
    expect(drawnAnew.sort()).toEqual(['ride', 'swim']);
  });

  it('can have two things of one name', async () => {
    const twice = [line('walk'), line('walk', { title: 'Walk' })];
    const { source, drawn } = await show(czmlOf(...twice), czmlOf(...twice, line('ride')));
    expect(drawn.get('walk')).toBe(source.entities.getById('walk'));
  });
});
