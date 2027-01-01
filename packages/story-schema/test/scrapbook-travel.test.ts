import { describe, expect, it } from 'vitest';
import generated from '../schema/story.schema.json';
import {
  buildScrapbookStory, createEventInputFromStory, curateJourney, loadStory, MediaItem, Scene,
  type ScrapbookEntry,
} from '../src/index.js';

const first: ScrapbookEntry = {
  id: 'start', title: 'Station', timeMs: Date.parse('2026-01-01T10:00Z'),
  durationMinutes: 12.5, timeEstimated: false, lat: 50, lon: 0,
};
const last: ScrapbookEntry = {
  id: 'end', title: 'Market', timeMs: first.timeMs + 3_600_000,
  durationMinutes: 0, lat: 50, lon: 0.5,
};

describe.each([
  { name: 'manual', build: buildScrapbookStory },
  { name: 'curated', build: curateJourney },
])('$name travel metadata', ({ build }) => {
  it.each(['walk', 'bike', 'car', 'bus', 'train', 'ferry', 'flight', 'skip'] as const)(
    'round-trips the explicit %s choice through a saved story in chronological order', mode => {
      const choice = { fromId: first.id, mode };
      const story = build([{ ...last, travelFromPrevious: choice }, first]);
      const saved = createEventInputFromStory(story).metadata!.story;
      const { scenes } = loadStory(JSON.parse(JSON.stringify(saved)));
      expect(scenes[0]).toMatchObject({ id: 'sb-start', durationMinutes: 12.5, timeEstimated: false });
      expect(scenes[1]).toMatchObject({
        id: 'sb-end', durationMinutes: 0, travelFromPrevious: { fromId: 'sb-start', mode },
      });
      expect(choice.fromId).toBe('start');
    },
  );

  it('never saves guesses or carries a correction to a different pair', () => {
    const corrected = { ...last, travelFromPrevious: { fromId: first.id, mode: 'train' as const } };
    const middle = { id: 'extra', title: 'Park', timeMs: first.timeMs + 60_000 };
    for (const selected of [[first, last], [corrected], [first, middle, corrected], [middle, corrected]]) {
      expect(JSON.stringify(build(selected))).not.toContain('travelFromPrevious');
    }
  });

  it('keeps a clock placeholder out of capture metadata, titles and narration', () => {
    const story = build([{ ...first, timeMs: 0, timeEstimated: true, media: { url: 'https://example.org/1.jpg' } }]);
    expect(story.scenes[0]).toMatchObject({ timeEstimated: true, time: '1970-01-01T00:00:00.000Z' });
    expect(story.media![0]!.capturedAt).toBeUndefined();
    expect(story.title).toBe('Station');
    expect(story.scenes[0]!.narrative ?? '').not.toMatch(/Night|Dawn|Daylight|Dusk/);
  });
});

it('rejects negative durations and unsupported or incomplete travel choices', () => {
  for (const fields of [
    { durationMinutes: -1 },
    { travelFromPrevious: { fromId: '', mode: 'walk' } },
    { travelFromPrevious: { fromId: 'a', mode: 'motor' } },
    { travelFromPrevious: { mode: 'flight' } },
  ]) {
    expect(Scene.safeParse({ id: 'b', ...fields }).success).toBe(false);
  }
});

it('publishes the same travel fields as the runtime schema', () => {
  const { media, scenes } = generated.definitions.CompanionAtlasStory.properties;
  const scene = Scene.toJSONSchema().properties!;
  const item = MediaItem.toJSONSchema().properties!;
  for (const key of ['durationMinutes', 'timeEstimated'] as const) {
    expect(media.items.properties[key]).toEqual(item[key]);
    expect(scenes.items.properties[key]).toEqual(scene[key]);
  }
  expect(scenes.items.properties.travelFromPrevious).toEqual(scene.travelFromPrevious);
});

describe('a leg recorded in the location history', () => {
  const path = [
    { lat: 50, lon: 0, time: '2026-01-01T10:13:00.000Z' },
    { lat: 50.02, lon: 0.25, time: '2026-01-01T10:40:00.000Z' },
    { lat: 50, lon: 0.5, time: '2026-01-01T10:59:00.000Z' },
  ];
  const recorded = { ...last, travelFromPrevious: { fromId: first.id, mode: 'train' as const, source: 'recorded' as const } };

  it.each([
    { name: 'manual', build: buildScrapbookStory },
    { name: 'curated', build: curateJourney },
  ])('saves its mode as recorded and its way as a track ($name)', ({ build }) => {
    const story = build([{ ...recorded, routeFromPrevious: { fromId: first.id, path } }, first]);
    const saved = loadStory(JSON.parse(JSON.stringify(createEventInputFromStory(story).metadata!.story)));
    expect(saved.scenes[1]!.travelFromPrevious).toEqual({ fromId: 'sb-start', mode: 'train', source: 'recorded' });
    expect(saved.items).toEqual([{ id: 'sb-route:end', type: 'track', title: 'Recorded route', path, source: { kind: 'ci-memory' } }]);
  });

  it('keeps neither for another pair of stops and no way for a hidden connection', () => {
    const middle = { id: 'extra', title: 'Park', timeMs: first.timeMs + 60_000, lat: 50, lon: 0.1 };
    const moved = buildScrapbookStory([first, middle, { ...recorded, routeFromPrevious: { fromId: first.id, path } }]);
    expect(moved.items).toBeUndefined();
    expect(JSON.stringify(moved)).not.toContain('travelFromPrevious');
    const hidden = buildScrapbookStory([first, {
      ...last, travelFromPrevious: { fromId: first.id, mode: 'skip' }, routeFromPrevious: { fromId: first.id, path },
    }]);
    expect(hidden.items).toBeUndefined();
    expect(hidden.scenes[1]!.travelFromPrevious).toEqual({ fromId: 'sb-start', mode: 'skip' });
  });

  it('writes a journey without any of it as before', () => {
    const story = buildScrapbookStory([first, last]);
    expect(Object.keys(story)).not.toContain('items');
    expect(story.scenes[1]).not.toHaveProperty('travelFromPrevious');
  });

  it('takes no other source for a mode', () => {
    expect(Scene.safeParse({ id: 'b', travelFromPrevious: { fromId: 'a', mode: 'train', source: 'recorded' } }).success).toBe(true);
    expect(Scene.safeParse({ id: 'b', travelFromPrevious: { fromId: 'a', mode: 'train', source: 'guess' } }).success).toBe(false);
  });
});
