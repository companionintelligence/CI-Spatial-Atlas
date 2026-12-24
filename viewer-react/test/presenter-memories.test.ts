/**
 * The regression these exist for: Present was reachable only from the bundled
 * demo story.
 *
 * `memoryToStory` returns `scenes: []` — a Companion Memory archive is located
 * media and markers, not an authored narrative — and the rail gated the Present
 * button on `story.scenes.length > 0`. So the entire presentation layer, which
 * is complete and works, was invisible on every real story. `deriveModel`
 * already solves the same problem for the globe by projecting located entities
 * into memories when a story has no scenes; `buildDeck` now does the same.
 */
import { createElement, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadStory, type Story } from '@companion-atlas/story';
import { deriveModel } from '../src/model/atlasModel.js';
import { Presenter } from '../src/ui/Presenter.js';
import { buildDeck, type DeckMemory } from '../src/ui/sceneDeck.js';
import { mount, settle } from './mount.js';

const memoryStory = (): Story =>
  ({
    schema: 'companion.atlas/story@1',
    id: 'companion-memory',
    title: 'Companion Memory',
    scenes: [],
  }) as unknown as Story;

const authoredStory = (): Story =>
  ({
    schema: 'companion.atlas/story@1',
    id: 'authored',
    title: 'Authored',
    scenes: [
      { id: 'sc-2', title: 'Second', time: '2019-06-18T09:00:00Z' },
      { id: 'sc-1', title: 'First', time: '2019-06-17T09:00:00Z' },
    ],
  }) as unknown as Story;

const MEMORIES: DeckMemory[] = [
  { id: 'm-b', title: 'Harbour at dusk', timeMs: Date.parse('2019-06-18T19:00:00Z'), lat: 64.15, lon: -21.93, narrative: 'The light went orange.' },
  { id: 'm-a', title: 'Morning at the ridge', timeMs: Date.parse('2019-06-17T07:00:00Z'), lat: 64.1, lon: -21.8 },
  { id: 'm-c', title: 'Undated note', timeMs: Date.parse('2019-06-19T12:00:00Z') },
];

describe('where the slides start', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** The first slide after somebody opens the slides with this memory in focus. */
  async function opensOn(focused: string, autoAdvance: boolean) {
    vi.stubGlobal('window', { setTimeout: () => 0, clearTimeout: () => {} });
    vi.stubGlobal('document', { addEventListener: () => {}, removeEventListener: () => {}, activeElement: null });
    const entered: string[] = [];
    let show = () => {};
    const { unmount } = mount(createElement(() => {
      const [open, setOpen] = useState(false);
      show = () => setOpen(true);
      return createElement(Presenter, {
        story: memoryStory(), memories: MEMORIES, open, autoAdvance, initialSceneId: focused,
        onExit: () => {}, onSceneEnter: ({ id }) => entered.push(id),
      });
    }));
    show();
    await settle();
    unmount();
    return entered;
  }

  it('is the memory in focus, but a guided journey does not end where it starts', async () => {
    expect(await opensOn('m-b', true)).toEqual(['m-b']);
    // From the last one there is nowhere to go.
    expect(await opensOn('m-c', true)).toEqual(['m-a']);
    expect(await opensOn('m-c', false)).toEqual(['m-c']);
  });
});

describe('buildDeck with no authored scenes', () => {
  it('projects memories into a deck, so Present works on a Memory story', () => {
    const deck = buildDeck(memoryStory(), { memories: MEMORIES });
    expect(deck).toHaveLength(3);
    expect(deck.map((s) => s.title)).toEqual([
      'Morning at the ridge',
      'Harbour at dusk',
      'Undated note',
    ]);
  });

  it('orders projected slides by time', () => {
    const deck = buildDeck(memoryStory(), { memories: MEMORIES });
    const times = deck.map((s) => s.timeMs ?? 0);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it('gives a located memory a camera, because a slide that does not move is not a presentation', () => {
    const deck = buildDeck(memoryStory(), { memories: MEMORIES });
    const located = deck.find((s) => s.id === 'm-b');
    expect(located?.camera).toMatchObject({ lat: 64.15, lon: -21.93 });
  });

  it('still produces a slide for a memory with no position', () => {
    const deck = buildDeck(memoryStory(), { memories: MEMORIES });
    const unlocated = deck.find((s) => s.id === 'm-c');
    expect(unlocated).toBeDefined();
    expect(unlocated?.camera).toBeNull();
  });

  it('carries the narrative through as the slide body', () => {
    const deck = buildDeck(memoryStory(), { memories: MEMORIES });
    expect(deck.find((s) => s.id === 'm-b')?.summary).toContain('light went orange');
  });

  it('dates a slide like the card of its memory, without an hour that nobody knows', () => {
    const position = { lat: 37.77, lon: -122.42 };
    const map = loadStory({
      schema: 'companion.atlas/story@1', id: 'map', title: 'Map', scenes: [],
      items: ['0079-08-24', '2024-05-01', '2024-06', '2024-07-03T03:00:00Z'].map((time) => ({ id: time, title: time, type: 'marker', time, position })),
    });
    const { memories } = deriveModel(map);
    const deck = buildDeck(map, { memories });
    expect(deck.map((s) => s.when)).toEqual(memories.map((m) => ({ date: m.whenDate, time: m.whenTime })));
    expect(deck[1]!.when).toEqual({ date: 'May 1, 2024', time: '' });
    expect(deck.map((s) => s.timeMs)).toEqual(memories.map((m) => m.timeMs));
  });

  it('is empty when there is nothing to present at all', () => {
    expect(buildDeck(memoryStory(), { memories: [] })).toEqual([]);
    expect(buildDeck(memoryStory())).toEqual([]);
  });
});

describe('authored scenes always win', () => {
  it('does not let projected memories replace a deck someone wrote', () => {
    const deck = buildDeck(authoredStory(), { memories: MEMORIES });
    expect(deck.map((s) => s.id)).toEqual(['sc-2', 'sc-1']);
  });

  it('preserves authored order rather than sorting it by time', () => {
    // sc-2 is later than sc-1 but written first. Sorting would turn a
    // flashback into a prologue, which is why buildDeck does not sort.
    const deck = buildDeck(authoredStory(), { memories: MEMORIES });
    expect(deck[0]!.id).toBe('sc-2');
  });
});

describe('how near the camera goes to a memory nobody framed', () => {
  const at = (id: string, day: number, lat: number, lon: number): DeckMemory =>
    ({ id, title: id, timeMs: Date.parse('2026-05-01T09:00:00Z') + day * 86_400_000, lat, lon });
  const ranges = (memories: DeckMemory[]) => buildDeck(memoryStory(), { memories }).map((s) => Math.round(s.camera!.range! / 1000));

  it('tells the stops of a walk apart', () => {
    // Berlin: half a kilometre, then six kilometres.
    expect(ranges([at('a', 0, 52.5163, 13.3777), at('b', 1, 52.5206, 13.3777), at('c', 2, 52.5206, 13.466)]))
      .toEqual([12, 12, 24]);
  });

  it('shows the region around the stops of a long journey', () => {
    expect(ranges([at('a', 0, 37.77, -122.41), at('b', 1, 35.68, 139.69)])).toEqual([90, 90]);
  });

  it('looks past the memories of one place for the next one', () => {
    const hotel = [0, 1, 2].map((day) => at(`hotel-${day}`, day, 52.5163, 13.3777));
    expect(ranges([...hotel, at('museum', 3, 52.5206, 13.466)])).toEqual([24, 24, 24, 24]);
    expect(ranges(hotel)).toEqual([12, 12, 12]);
    expect(ranges([at('only', 0, 1, 2)])).toEqual([12]);
  });
});

describe('the words somebody wrote for a stop', () => {
  const words = (story: Story, opts: Parameters<typeof buildDeck>[1]) => buildDeck(story, opts).map((slide) => slide.summary);

  it('take the place of its own text, on any map', () => {
    const captions = new Map([['m-b', 'We ate far too much.'], ['sc-1', 'It rained all day.']]);
    expect(words(memoryStory(), { memories: MEMORIES, captions })).toEqual(['', 'We ate far too much.', '']);
    const story = authoredStory();
    story.scenes[0]!.narrative = 'The market.';
    expect(words(story, { captions })).toEqual(['The market.', 'It rained all day.']);
    // The stop itself, its view and its picture stay.
    expect(buildDeck(story, { captions }).map((slide) => slide.scene)).toEqual(story.scenes);
    expect(buildDeck(story, { captions }).every((slide) => slide.framed)).toBe(true);
  });

  it('do not replace what they are writing in a scene', () => {
    const authored = [{ id: 'sc-1', title: 'First', narrative: 'A better text.' }] as unknown as Story['scenes'];
    expect(words(authoredStory(), { authored, captions: new Map([['sc-1', 'It rained all day.']]) })).toEqual(['A better text.']);
  });
});

describe("the journey over someone's own map of several files", () => {
  const camera = { lon: 13.37, lat: 52.51, height: 4_000, pitch: -30 };
  const map = {
    schema: 'companion.atlas/story@1', id: 'local-imports', title: 'Ada’s map',
    items: [], scenes: [{ id: 'view', title: 'Ada’s view', time: '2026-05-02T12:00:00Z', camera }],
  } as unknown as Story;
  const memories: DeckMemory[] = [
    { id: 'bench', title: 'Bench', timeMs: Date.parse('2026-05-04T09:30:00Z'), lat: 52.52, lon: 13.4 },
    { id: 'view', title: 'Ada’s view', timeMs: Date.parse('2026-05-02T12:00:00Z'), lat: 52.51, lon: 13.37 },
    { id: 'cafe', title: 'Cafe', timeMs: Date.parse('2026-05-01T10:00:00Z'), lat: 52.53, lon: 13.39 },
  ];

  it('visits what no scene shows as well, and keeps the view somebody framed', () => {
    const deck = buildDeck(map, { memories, authored: [] });
    expect(deck.map((s) => s.id)).toEqual(['cafe', 'view', 'bench']);
    expect(deck.map((s) => s.framed)).toEqual([false, true, false]);
    expect(deck[1]!.camera).toMatchObject(camera);
  });

  it('leaves the scenes of anybody’s story as they are', () => {
    expect(buildDeck({ ...map, id: 'ada' }, { memories }).map((s) => s.id)).toEqual(['view']);
  });

  it('shows the scenes that somebody is writing on their own', () => {
    const authored = [{ id: 'mine', title: 'Mine' }] as unknown as Story['scenes'];
    const deck = buildDeck(map, { memories, authored });
    expect(deck.map((s) => [s.id, s.framed])).toEqual([['mine', true]]);
  });
});

describe('a map with very many places', () => {
  const COUNT = 3_000;

  it('is looked through once for the pictures, and not once for each slide', () => {
    let looks = 0;
    const media = Array.from({ length: COUNT }, (_, i) => ({
      get id() { looks++; return `p${i}`; }, kind: 'image', uri: `https://example.test/${i}.jpg`,
    }));
    const memories = media.map((_, i): DeckMemory =>
      ({ id: `p${i}`, title: `Place ${i}`, timeMs: i * 60_000, lat: 1, lon: i / 100, media: { url: 'x' } }));
    const deck = buildDeck({ ...memoryStory(), media } as unknown as Story, { memories });
    expect(deck[COUNT - 1]!.backgroundUrl).toBe(`https://example.test/${COUNT - 1}.jpg`);
    expect(looks).toBeLessThanOrEqual(COUNT * 2);
  });

  it('costs nothing while nobody presents it', () => {
    const untouched = new Proxy({} as Story, { get: (_, key) => { throw new Error(`read ${String(key)}`); } });
    expect(renderToStaticMarkup(createElement(Presenter, { story: untouched, open: false, onExit: () => {} }))).toBe('');
  });
});
