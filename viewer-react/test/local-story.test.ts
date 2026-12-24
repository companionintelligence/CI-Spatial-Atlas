import { describe, expect, it } from 'vitest';
import { storyEntities, timelineBounds, type Item, type Story } from '@companion-atlas/story';
import { framePoints, importedOverlayIds, localStoryBase } from '../src/story/localStory.js';
import { importFiles, importText, type ImportedFile } from '../src/interop/importFile.js';
import { resolveImportedStory, summarise, withImported } from '../src/interop/useImported.js';
import { deriveModel } from '../src/model/atlasModel.js';
import { buildDeck } from '../src/ui/sceneDeck.js';

const sample: Story = {
  schema: 'companion.atlas/story@1',
  id: 'demo',
  title: 'Demo',
  timeline: { start: '2026-03-14T08:00:00Z', stop: '2026-03-14T20:00:00Z' },
  items: [{ id: 'demo-pin', type: 'marker', title: 'Demo pin', position: { lat: 1, lon: 2 } }],
  scenes: [],
};

const album: Story = {
  schema: 'companion.atlas/story@1',
  id: 'book', title: 'A summer on the water',
  timeline: { start: '2018-06-01T12:00:00Z', stop: '2018-08-01T12:00:00Z' },
  items: [{ id: 'buoy', type: 'marker', position: { lat: 8, lon: 10 } }],
  media: [{
    id: 'print', kind: 'image', uri: 'https://example.test/lake.jpg', caption: 'Original file title',
    locationName: 'Glass Lake', location: { lat: 9, lon: 10 }, capturedAt: '2018-08-01T12:00:00Z',
  }],
  scenes: [
    { id: 'late', title: 'Last swim', caption: 'One more lap', mediaIds: ['print'],
      time: '2018-08-01T12:00:00Z', camera: { location: { lat: 9, lon: 10 } } },
    { id: 'early', title: 'Arrival', place: 'The landing', narrative: 'Tying up',
      time: '2018-06-01T12:00:00Z', camera: { location: { lat: 9, lon: 11 } } },
  ],
};

const resolve = (files: ImportedFile[], isSample = true, base = sample) => resolveImportedStory(base, isSample, files);
/** What the globe draws itself, because no pin stands for it. */
const drawn = ({ importedItems, baseStory }: ReturnType<typeof resolve>) =>
  importedOverlayIds(importedItems, deriveModel(baseStory!));
const ids = (things: readonly { id: string }[] | undefined) => things?.map(({ id }) => id);

describe('local files over the bundled demo', () => {
  it('opens a validated story with its authored order, captions, places and one copy of each photo', () => {
    const file = importText('album.json', JSON.stringify(album));
    const opened = resolve([file]);
    const { baseStory } = opened;
    expect(baseStory).toBe(file.story);
    expect(baseStory).toEqual(album);
    expect(buildDeck(baseStory!).map((slide) => [slide.id, slide.summary])).toEqual([
      ['late', 'One more lap'], ['early', 'Tying up'],
    ]);
    expect(deriveModel(baseStory!).memories).toMatchObject([
      { id: 'early', place: 'The landing', narrative: 'Tying up' },
      { id: 'late', place: 'Glass Lake', title: 'Last swim', narrative: 'One more lap',
        media: { url: 'https://example.test/lake.jpg' } },
    ]);
    expect(storyEntities(baseStory!).map((item) => item.id)).toEqual(['buoy', 'print']);
    expect(drawn(opened)).toEqual(['buoy']);
    expect(resolve([])).toMatchObject({ usingLocalStory: false, hasLocalFiles: false, stories: 0 });
    expect(resolve([]).baseStory).toBe(sample);
  });

  it('lays files over somebody else’s story, and leaves its name and scenes alone', () => {
    const file = importText('album.json', JSON.stringify(album));
    const connected = resolve([file], false);
    expect(connected.usingLocalStory).toBe(false);
    expect(connected.baseStory).toMatchObject({ id: sample.id, title: sample.title, scenes: [] });
    // The stop that shows the photo is there already. The other one is a pin.
    expect(ids(connected.baseStory!.items)).toEqual(['demo-pin', 'buoy', 'print', 'stop-early']);
    expect(connected.importedItems.at(-1)).toMatchObject({ title: 'Arrival', description: 'Tying up', position: { lat: 9, lon: 11 } });
    // The photo is a memory of that story, which has no scenes. The Images checkbox shows it as a picture too.
    expect(ids(deriveModel(connected.baseStory!).memories)).toEqual(['stop-early', 'print', 'demo-pin']);
    expect(drawn(connected)).toEqual(['buoy', 'print']);
    const told = { ...sample, scenes: [{ id: 'theirs', title: 'Theirs', camera: { location: { lat: 1, lon: 2 } } }] };
    const over = resolve([file], false, told);
    expect(ids(deriveModel(over.baseStory!).memories)).toEqual(['theirs']);
    expect(drawn(over)).toEqual(['buoy', 'print', 'stop-early']);
  });

  it('lets the clock of somebody else’s story reach what the files bring, and no further', () => {
    const walk = (day: string): Item => ({
      id: 'walk', type: 'track', path: [9, 11].map((hour) => ({ lat: 1, lon: 2, time: `${day}T${String(hour).padStart(2, '0')}:00:00Z` })),
    });
    const range = (items: Item[], base: Story = sample) => timelineBounds(withImported(base, items)!);
    const { start, stop } = sample.timeline!;
    expect(range([walk('2019-05-01')])).toEqual({ start: '2019-05-01T09:00:00.000Z', stop });
    expect(range([walk('2026-07-01')])).toEqual({ start, stop: '2026-07-01T11:00:00.000Z' });
    // Within it, or without a date that can be read, it stays the very same.
    const noted = { ...sample, timeline: { ...sample.timeline!, multiplier: 60 } };
    const bench: Item = { id: 'bench', type: 'marker', position: { lat: 1, lon: 2 } };
    for (const item of [walk('2026-03-14'), bench, { ...bench, time: 'last summer' }]) {
      expect(withImported(noted, [item])!.timeline).toBe(noted.timeline);
    }
    expect(withImported(noted, [walk('2019-05-01')])!.timeline).toMatchObject({ multiplier: 60 });
  });

  it('retains media metadata and unpinned features without authored scenes', () => {
    const file = importText('pictures.json', JSON.stringify({ ...album, scenes: [] }));
    const opened = resolve([file]);
    expect(deriveModel(opened.baseStory!).memories).toMatchObject([{ id: 'print', place: 'Glass Lake' }]);
    expect(drawn(opened)).toEqual(['buoy', 'print']);
  });

  it('allows scenes alone to replace the sample and frame their cameras', async () => {
    const text = JSON.stringify({ ...album, items: [], media: [], scenes: [album.scenes[1]] });
    const result = await importFiles([new File([text], 'scenes.json')]);
    expect(result.hadEmpty).toBe(false);
    expect(summarise(result.files)).toBe('1 scene from 1 file');
    const { baseStory, usingLocalStory } = resolve(result.files);
    expect(usingLocalStory).toBe(true);
    expect(framePoints(baseStory!)).toEqual([{ lat: 9, lon: 11 }]);
  });

  it('validates the root schema even beyond the header and rejects malformed documents', () => {
    const late = importText('late.json', JSON.stringify({ description: 'x'.repeat(5000), ...album }));
    expect(resolve([late]).baseStory?.title).toBe(album.title);
    const bad = importText('bad.json', JSON.stringify({ ...album, scenes: [{}] }));
    expect(bad.error).toBeTruthy();
    expect(bad.story).toBeUndefined();
    expect(resolve([bad]).baseStory).toBe(sample);
  });

  describe('several of them', () => {
    const walk = importText('walk.gpx', `<gpx><wpt lat="9.5" lon="10.5"><time>2019-02-03T10:00:00Z</time><name>Bench</name></wpt>
      <trk><trkseg><trkpt lat="9" lon="10"><time>2019-02-03T09:00:00Z</time></trkpt>
      <trkpt lat="9.5" lon="10.5"><time>2019-02-03T11:00:00Z</time></trkpt></trkseg></trk></gpx>`);
    const trip = importText('album.json', JSON.stringify(album));
    const broken = importText('notes.txt', 'nothing');

    it('leave a story its title and its scenes, and list the places of the other file beside them', () => {
      const both = resolve([trip, walk]);
      const map = both.baseStory!;
      expect(map).toMatchObject({ id: 'local-imports', title: album.title, scenes: album.scenes, media: album.media });
      expect(ids(map.items)).toEqual(['buoy', ...ids(walk.items)!]);
      const bench = walk.items.find((item) => item.title === 'Bench')!;
      const { memories, timeline } = deriveModel(map);
      expect(ids(memories)).toEqual(['early', 'late', bench.id]);
      expect(new Date(timeline.stopMs).toISOString()).toBe('2019-02-03T11:00:00.000Z');
      expect(drawn(both)).toEqual(ids([...trip.items, ...walk.items].filter((item) => item.id !== 'print' && item !== bench)));
      expect(both).toMatchObject({ stories: 1, usingLocalStory: true });

      expect(resolve([walk, trip]).baseStory).toMatchObject({ title: album.title, scenes: album.scenes });
      expect(resolve([trip]).baseStory).toBe(trip.story);
    });

    it('do not count one that could not be read', () => {
      expect(resolve([trip, broken]).baseStory).toBe(trip.story);
      expect(summarise([trip, broken])).toBe('2 scenes from 1 file · 1 failed');
      // As the list below it counts them.
      expect(summarise([trip, walk])).toBe('2 scenes and 2 features from 2 files');
    });

    it('put two people’s stories together, and both keep a note that has the same id', () => {
      const from = (name: string) => ({
        ...sample, id: 'local-imports', title: 'My map', timeline: undefined,
        items: [{ id: 'draw-note-1', type: 'note', text: `From ${name}`, position: { lat: 1, lon: 2 } }],
        scenes: [{ id: 'scene-1', title: `${name}’s view`, itemIds: ['draw-note-1'], camera: { lat: 1, lon: 2, height: 500 } }],
      });
      const files = ['Ada', 'Ben'].map((name) => importText(`${name}.json`, JSON.stringify(from(name))));
      const both = resolve(files);
      const { items, scenes, title } = both.baseStory!;
      expect(title).toBe('My map');
      expect(items!.map((item) => (item as { text?: string }).text)).toEqual(['From Ada', 'From Ben']);
      expect(scenes.map((scene) => scene.title)).toEqual(['Ada’s view', 'Ben’s view']);
      expect(scenes.map((scene) => scene.itemIds)).toEqual(items!.map((item) => [item.id]));
      expect(new Set([...ids(items)!, ...ids(scenes)!]).size).toBe(4);
      expect(both.stories).toBe(2);
      expect(ids(both.importedItems)).toEqual(ids(items));
      // Their ids do not depend on what else is there, so scrapbooks and scenes go on finding them.
      expect(resolve(files).baseStory!.scenes).toEqual(scenes);
    });

    it('show the same story once when it is there twice', () => {
      const copy = importText('copy.json', JSON.stringify(album));
      const { baseStory } = resolve([trip, copy]);
      expect(storyEntities(baseStory!)).toHaveLength(2);
      expect(ids(baseStory!.scenes)).toEqual(['late', 'early']);
    });

    it('do not take a note of somebody else’s story off the map either', () => {
      const note = (text: string) => ({ id: 'draw-note-1', type: 'note', text, position: { lat: 1, lon: 2 } });
      const theirs = { ...sample, items: [note('Theirs')] } as unknown as Story;
      const file = importText('mine.json', JSON.stringify({ ...sample, items: [note('Mine')] }));
      const { baseStory } = resolve([file], false, theirs);
      expect(baseStory!.items!.map((item) => (item as { text?: string }).text)).toEqual(['Theirs', 'Mine']);
      expect(new Set(ids(baseStory!.items)).size).toBe(2);
    });
  });

  it('lists every place of an own map that was exported with a saved view, and the view', () => {
    const exported = {
      ...album, id: 'local-imports', title: 'My map',
      scenes: [{ id: 'view', title: 'From the pier', camera: { lat: 9, lon: 10, height: 900 } }],
    };
    const { baseStory } = resolve([importText('my-map.json', JSON.stringify(exported))]);
    expect(ids(deriveModel(baseStory!).memories)!.sort()).toEqual(['print', 'view']);
    // Somebody's story is told by its scenes alone.
    expect(ids(deriveModel({ ...exported, id: 'book' } as Story).memories)).toEqual(['view']);
  });

  it('goes on listing a photo that a scene without a place shows', () => {
    const slide = { id: 'slide', title: 'A quiet evening', time: '2018-08-01T12:00:00Z', mediaIds: ['print'] };
    const memories = (scene: object) => ids(deriveModel({ ...album, id: 'local-imports', scenes: [scene] } as Story).memories)!.sort();
    expect(memories(slide)).toEqual(['print', 'slide']);
    const camera = { lat: 9, lon: 10, height: 900 };
    expect(memories({ ...slide, camera })).toEqual(['slide']);
    // A view over it that has no date would take the photo's date away.
    expect(memories({ ...slide, time: undefined, camera })).toEqual(['print', 'slide']);
  });

  it('uses the imported track as the story and clock, without demo items', () => {
    const base = localStoryBase(sample, new Date('2026-12-14T00:00:00Z'));
    const merged = withImported(base, [{
      id: 'my-walk', type: 'track',
      path: [
        { lat: 37.7, lon: -122.5, time: '2023-04-01T10:00:00Z' },
        { lat: 37.8, lon: -122.4, time: '2023-04-01T11:00:00Z' },
      ],
    }]);
    expect(merged?.items?.map((i) => i.id)).toEqual(['my-walk']);
    expect(merged?.scenes).toEqual([]);
    expect(timelineBounds(merged!)).toEqual({
      start: '2023-04-01T10:00:00.000Z',
      stop: '2023-04-01T11:00:00.000Z',
    });
    expect(framePoints(merged!)).toEqual([
      { lat: 37.7, lon: -122.5, time: '2023-04-01T10:00:00Z' },
      { lat: 37.8, lon: -122.4, time: '2023-04-01T11:00:00Z' },
    ]);
  });
});
