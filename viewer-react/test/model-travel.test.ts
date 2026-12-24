import { describe, expect, it } from 'vitest';
import { buildScrapbookStory, curateJourney, loadStory, memoryToStory, STORY_SCHEMA_ID } from '@companion-atlas/story';
import { activeMemoryAt, deriveModel } from '../src/model/atlasModel.js';
import { activeLeg, travelLegs } from '../src/story/travel.js';

const start = '2026-01-01T08:00:00Z';
const stop = '2026-01-01T08:45:00Z';
const base = { schema: STORY_SCHEMA_ID, id: 'test', title: 'Morning', timeline: { start, stop } };

describe('travel inputs in the Atlas model', () => {
  it('subtracts Memory event intervals before estimating travel through a scrapbook', () => {
    const event = (id: string, lon: number, startTime: string, endTime?: string) => ({
      node: {
        __typename: 'EventType', id, startTime, endTime, durationMinutes: null,
        locationCoordinates: { type: 'Point', coordinates: [lon, 27] },
      },
    });
    const history = memoryToStory({ search: { edges: [
      event('a', 70, start, '2026-01-01T08:40:00Z'), event('b', 70.04, stop),
    ] } });
    const memories = deriveModel(curateJourney(deriveModel(history).memories)).memories;
    const [leg] = travelLegs(memories);
    expect(leg).toMatchObject({ mode: 'motor', startMs: Date.parse(stop) - 5 * 60_000 });
    expect(leg!.minimumKmh).toBeCloseTo(47.56, 2);
  });

  it('uses the actual departing stop among simultaneous memories in both directions', () => {
    const entries = ['a', 'b', 'c', 'd'].map((id, i) => ({
      id, title: id, timeMs: Date.parse(i < 2 ? start : stop), lat: 27, lon: 70 + 0.04 * i,
    }));
    const { memories } = deriveModel(buildScrapbookStory(entries));
    const mid = (Date.parse(start) + Date.parse(stop)) / 2;
    const leg = activeLeg(travelLegs(memories), mid)!;
    expect(activeMemoryAt(memories, mid)).toBe(leg.from);
    expect(activeMemoryAt(memories, mid, true)).toBe(leg.to);
  });

  it('restores media by visit, including old scrapbooks and stops with only text', () => {
    const a = { id: 'a', title: 'Departure', lat: 27, lon: 70, timeMs: Date.parse(start),
      media: { url: 'https://example.org/depart.jpg' }, people: ['friend'] };
    const b = { id: 'b', title: 'Return', lat: 27, lon: 70, timeMs: Date.parse(stop) };
    for (const secondPhoto of [undefined, 'https://example.org/return.jpg']) {
      const story = buildScrapbookStory([a, { ...b, media: { url: secondPhoto } }]);
      for (const legacy of [false, true]) {
        if (legacy) for (const sc of story.scenes) delete sc.mediaIds;
        const { memories } = deriveModel(loadStory(JSON.parse(JSON.stringify(story))));
        expect(memories.map(m => m.media?.url)).toEqual([a.media.url, secondPhoto]);
        expect(memories.map(m => m.people)).toEqual([['friend'], undefined]);
      }
    }
  });

  it('distinguishes a fallback timeline position from an observation at the same instant', () => {
    const { memories } = deriveModel(loadStory({
      ...base, scenes: [{ id: 'untimed' }, { id: 'timed', time: start }],
    }));
    expect(memories[0]!.timeMs).toBe(Date.parse(start));
    expect(memories[0]!.timeEstimated).toBeFalsy();
    // It sits at the end of the clock, matching where it is listed.
    expect(memories[1]).toMatchObject({ id: 'untimed', timeMs: Date.parse(stop), undated: true, timeEstimated: true });
    for (const build of [buildScrapbookStory, curateJourney]) {
      expect(deriveModel(build(memories)).memories[1]).toMatchObject({ id: 'sb-untimed', undated: true, timeEstimated: true });
    }
  });

  it('retains only the correction linked to the previous stop in chronological order', () => {
    const story = loadStory({
      ...base,
      scenes: [
        { id: 'arrive', time: stop, travelFromPrevious: { fromId: 'depart', mode: 'bus' } },
        { id: 'depart', time: start, travelFromPrevious: { fromId: 'omitted', mode: 'car' } },
      ],
    });
    const { memories } = deriveModel(story);
    expect(memories[0]!.travelFromPrevious).toBeUndefined();
    expect(memories[1]!.travelFromPrevious).toEqual({ fromId: 'depart', mode: 'bus' });
    expect(story.scenes[1]!.travelFromPrevious?.fromId).toBe('omitted');
    const replay = deriveModel(curateJourney(memories));
    expect(replay.memories[1]!.travelFromPrevious).toEqual({ fromId: 'sb-depart', mode: 'bus' });
  });

  it('respects explicit dwell, both interval spellings, and rejects negative dwell', () => {
    const { memories } = deriveModel(loadStory({
      ...base,
      scenes: [
        { id: 'a', time: { start, stop } },
        { id: 'b', time: { start, end: stop } },
        { id: 'c', time: { start, stop }, durationMinutes: 0 },
        { id: 'd', time: { start: stop, stop: start } },
      ],
    }));
    expect(memories.map(m => m.durationMinutes)).toEqual([45, 45, 0, undefined]);
  });

  it('retains visible Memory pins while flagging ingest times through save and reopen', () => {
    const photo = {
      __typename: 'EventType', mediaContentType: 'image/jpeg', mediaUrl: 'https://example.org/photo.jpg',
      locationCoordinates: { type: 'Point', coordinates: [-9.1, 38.7] },
    };
    const story = memoryToStory({ search: { edges: [
      { node: { ...photo, id: 'a', startTime: start, timeSource: 'ingest', durationMinutes: -1 } },
      { node: { ...photo, id: 'b', startTime: stop, timeSource: 'exif', durationMinutes: 12 } },
    ] } });
    expect(story.media![0]).toMatchObject({ capturedAt: start, timeEstimated: true });
    const { memories } = deriveModel(loadStory(JSON.parse(JSON.stringify(story))));
    expect(memories).toHaveLength(2);
    expect(memories[0]).toMatchObject({ id: 'mem:a', timeMs: Date.parse(start), timeEstimated: true, lat: 38.7 });
    expect(memories[0]!.durationMinutes).toBeUndefined();
    expect(memories[1]!.timeEstimated).toBeFalsy();
    // An older authored scene may only link back to the source by id and time.
    const projected = deriveModel({ ...story, scenes: [
      { id: 'same', time: start, mediaIds: ['mem:a'] },
      { id: 'edited', time: stop, mediaIds: ['mem:a'] },
    ] });
    expect(projected.memories[0]!.timeEstimated).toBe(true);
    expect(projected.memories[1]!.timeEstimated).toBeFalsy();
    const replay = deriveModel(curateJourney(memories)).memories;
    expect(replay[0]!.timeEstimated).toBe(true);
    expect(replay[1]!.durationMinutes).toBe(12);
  });
});
