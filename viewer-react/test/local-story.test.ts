import { describe, expect, it } from 'vitest';
import { storyEntities, timelineBounds, type Story } from '@companion-atlas/story';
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

const pinned = (story: Story | null) => story && deriveModel(story).pinnedItemIds;

function resolve(files: ImportedFile[], isSample = true) {
  return resolveImportedStory(sample, isSample, {
    files, items: files.flatMap((f) => f.items), layers: files.flatMap((f) => f.layers ?? []),
  });
}

describe('local files over the bundled demo', () => {
  it('opens a validated story with its authored order, captions, places and one copy of each photo', () => {
    const file = importText('album.json', JSON.stringify(album));
    const { baseStory, standaloneStory } = resolve([file]);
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
    expect(importedOverlayIds(file.items, pinned(standaloneStory))).toEqual(['buoy']);
    expect(resolve([])).toMatchObject({ usingLocalStory: false, hasLocalFiles: false, standaloneStory: null });
    expect(resolve([]).baseStory).toBe(sample);
  });

  it('keeps multi-file overlays and existing stories intact and reopens the remaining story after removal', () => {
    const file = importText('album.json', JSON.stringify(album));
    const copy = importText('copy.json', JSON.stringify(album));
    const mixed = resolve([file, copy]);
    expect(mixed.standaloneStory).toBeNull();
    expect(mixed.baseStory).toMatchObject({ id: 'local-imports', scenes: [], items: file.items });
    expect(resolve([file]).baseStory).toBe(file.story);
    const connected = resolve([file], false);
    expect(connected.standaloneStory).toBeNull();
    expect(connected.baseStory).toMatchObject({ id: sample.id, title: sample.title, timeline: sample.timeline });
    expect(connected.baseStory?.items?.map((item) => item.id)).toEqual(['demo-pin', 'buoy', 'print']);
    expect(importedOverlayIds(file.items, null)).toEqual(['buoy', 'print']);
  });

  it('retains media metadata and unpinned features without authored scenes', () => {
    const file = importText('pictures.json', JSON.stringify({ ...album, scenes: [] }));
    const { baseStory, standaloneStory } = resolve([file]);
    expect(deriveModel(baseStory!).memories).toMatchObject([{ id: 'print', place: 'Glass Lake' }]);
    expect(importedOverlayIds(file.items, pinned(standaloneStory))).toEqual(['buoy']);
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
    expect(resolve([late]).standaloneStory?.title).toBe(album.title);
    const bad = importText('bad.json', JSON.stringify({ ...album, scenes: [{}] }));
    expect(bad.error).toBeTruthy();
    expect(bad.story).toBeUndefined();
    expect(resolve([bad]).baseStory).toBe(sample);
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
