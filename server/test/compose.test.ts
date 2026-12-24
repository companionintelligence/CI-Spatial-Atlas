import { describe, it, expect } from 'vitest';
import { composed, haversineMeters } from '../src/compose.js';
import type { MediaItem, Scene } from '../src/schema.js';

const photo = (id: string, rest: Partial<MediaItem> = {}): MediaItem =>
  ({ id, kind: 'image', uri: `https://example.test/${id}.jpg`, location: { lat: 64, lon: -21 }, ...rest });
const compose = (media: MediaItem[], scenes: Scene[] = []) => composed({ media, scenes });

describe('composed', () => {
  it('is a scene for each photo with a place, in the order of their dates and the undated ones last', () => {
    const { scenes, timeline } = compose([
      photo('undated'),
      photo('second', { capturedAt: '2026-03-12T09:00:00Z', caption: 'Geyser', location: { lat: 65, lon: -18, height: 12 } }),
      photo('nowhere', { location: undefined, capturedAt: '2026-03-01' }),
      photo('first', { capturedAt: '2026-03-11', caption: '' }),
    ]);
    expect(scenes).toMatchObject([
      { title: 'Stop 1', time: '2026-03-11', mediaIds: ['first'] },
      { title: 'Geyser', time: '2026-03-12T09:00:00Z', mediaIds: ['second'], camera: { location: { lat: 65, lon: -18 } } },
      { title: 'Stop 3', mediaIds: ['undated'] },
    ]);
    expect(timeline).toMatchObject({ start: '2026-03-11', stop: '2026-03-12T09:00:00Z' });
  });

  it('has the order and the estimated times of the map', () => {
    const { scenes, timeline } = compose([
      photo('no date', { capturedAt: '0001-01-01T00:00:00Z' }),
      photo('that day', { capturedAt: '2026-03-11' }),
      photo('that morning', { capturedAt: '2026-03-11T09:00:00Z' }),
      photo('imported', { capturedAt: '2026-03-12T09:00:00Z', timeEstimated: true }),
    ]);
    expect(scenes!.map(({ mediaIds, timeEstimated }) => [mediaIds![0], timeEstimated])).toEqual([
      ['that morning', undefined], ['that day', undefined], ['imported', true], ['no date', undefined],
    ]);
    expect(timeline).toMatchObject({ start: '2026-03-11T09:00:00Z', stop: '2026-03-12T09:00:00Z' });
  });

  it('leaves the clock alone for a single date, and everything when nothing has a place', () => {
    expect(compose([photo('a', { capturedAt: '2026-03-11' }), photo('b')])).not.toHaveProperty('timeline');
    expect(compose([photo('a', { location: undefined })], [{ id: 'mine', title: 'Mine' }])).toEqual({});
  });

  it('plays from the first scene to the end of the last one, the written ones among them', () => {
    const trip: Scene = { id: 'mine', title: 'The trip', time: { start: '2026-03', stop: '2026-04-02' } };
    expect(compose([photo('a', { capturedAt: '2026-03-11' })], [trip]).timeline)
      .toMatchObject({ start: '2026-03', stop: '2026-04-02' });
    const undated: Scene = { id: 'mine', title: 'The trip', time: '0001-01-01T00:00:00Z' };
    expect(compose([photo('a', { capturedAt: '2026-03-11' })], [undated])).not.toHaveProperty('timeline');
  });

  it('reads every way to write the time of a scene', () => {
    const photos = [photo('a', { capturedAt: '2026-01-05T09:00:00Z' }), photo('b', { capturedAt: '2026-01-06T09:00:00Z' })];
    const clock = (time: Scene['time']) => compose(photos, [{ id: 'mine', title: 'Mine', time }]).timeline;
    expect(clock({ at: '2026-01-01T09:00:00Z' })).toMatchObject({ start: '2026-01-01T09:00:00Z', stop: '2026-01-06T09:00:00Z' });
    expect(clock({ start: '2026-01-05T08:00:00Z', end: '2026-01-09T09:00:00Z' }))
      .toMatchObject({ start: '2026-01-05T08:00:00Z', stop: '2026-01-09T09:00:00Z' });
  });

  it('leaves the clock to the viewer when a time has no time zone', () => {
    const tokyo = { location: { lat: 35.68, lon: 139.77 } };
    const photos = [photo('a', { ...tokyo, capturedAt: '2026-07-01T01:00:00Z' }), photo('b', { ...tokyo, capturedAt: '2026-07-01T05:00:00Z' })];
    // Eight in the morning in Tokyo is before both, and eight in the evening in UTC after them.
    const breakfast: Scene = { id: 'mine', title: 'Breakfast', time: '2026-07-01T08:00:00', camera: tokyo };
    const story = { media: photos, scenes: [breakfast], timeline: { start: '2026-07-01T01:00:00Z', stop: '2026-07-01T05:00:00Z' } };
    const after = JSON.parse(JSON.stringify({ ...story, ...composed(story) }));
    expect(after).not.toHaveProperty('timeline');
    expect(after.scenes).toHaveLength(3);
  });

  it('gives no second scene to a photo that is in a written one', () => {
    const scenes = compose([photo('a'), photo('b'), photo('c'), photo('d')], [
      { id: 'one', title: 'One', mediaIds: ['a'] },
      { id: 'two', title: 'Two', mediaIds: ['b', 'c'] },
      { id: 'three', title: 'Three' },
    ]).scenes!;
    expect(scenes.map(({ id }) => id)).toEqual(['one', 'two', 'three', 'scene_auto_0']);
    expect(scenes[3]!.mediaIds).toEqual(['d']);
  });
});

it('haversineMeters is 0 for a point and ~111 km per degree of latitude', () => {
  expect(haversineMeters({ lat: 0, lon: 0 }, { lat: 0, lon: 0 })).toBe(0);
  const deg = haversineMeters({ lat: 0, lon: 0 }, { lat: 1, lon: 0 });
  expect(deg).toBeGreaterThan(110_000);
  expect(deg).toBeLessThan(112_000);
});
