import { describe, expect, it } from 'vitest';
import { buildScrapbookStory, curateJourney, loadStory, memoryToStory, STORY_SCHEMA_ID } from '@companion-atlas/story';
import { deriveModel } from '../src/model/atlasModel.js';

const start = '2026-01-01T08:00:00Z';
const stop = '2026-01-01T08:45:00Z';
const base = { schema: STORY_SCHEMA_ID, id: 'test', title: 'Morning', timeline: { start, stop } };

describe('travel inputs in the Atlas model', () => {
  it('distinguishes a fallback timeline position from an observation at the same instant', () => {
    const { memories } = deriveModel(loadStory({
      ...base, scenes: [{ id: 'untimed' }, { id: 'timed', time: start }],
    }));
    expect(memories[0]!.timeMs).toBe(Date.parse(start));
    expect(memories[0]!.timeEstimated).toBeFalsy();
    expect(memories[1]).toMatchObject({ id: 'untimed', timeMs: Date.parse(start), timeEstimated: true });
    for (const build of [buildScrapbookStory, curateJourney]) {
      expect(deriveModel(build(memories)).memories[1]).toMatchObject({ id: 'sb-untimed', timeEstimated: true });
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
