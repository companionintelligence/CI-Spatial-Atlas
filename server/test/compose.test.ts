import { describe, it, expect } from 'vitest';
import { composed, haversineMeters } from '../src/compose.js';
import type { MediaItem, Scene } from '../src/schema.js';

const photo = (id: string, rest: Partial<MediaItem> = {}): MediaItem =>
  ({ id, kind: 'image', uri: `https://example.test/${id}.jpg`, location: { lat: 64, lon: -21 }, ...rest });
const compose = (media: MediaItem[], scenes: Scene[] = []) => composed({ media, scenes });

describe('composed', () => {
  it('is a scene for each photo with a place, in the order of their dates and the undated ones last', () => {
    const { scenes } = compose([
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
  });

  it('has the order and the estimated times of the map', () => {
    const { scenes } = compose([
      photo('no date', { capturedAt: '0001-01-01T00:00:00Z' }),
      photo('that day', { capturedAt: '2026-03-11' }),
      photo('that morning', { capturedAt: '2026-03-11T09:00:00Z' }),
      photo('imported', { capturedAt: '2026-03-12T09:00:00Z', timeEstimated: true }),
    ]);
    expect(scenes!.map(({ mediaIds, timeEstimated }) => [mediaIds![0], timeEstimated])).toEqual([
      ['that morning', undefined], ['that day', undefined], ['imported', true], ['no date', undefined],
    ]);
  });

  it('changes nothing when nothing has a place', () => {
    expect(compose([photo('a', { location: undefined })], [{ id: 'mine', title: 'Mine' }])).toEqual({});
  });

  it('leaves the clock to its author, and to the viewer where there is none', () => {
    const photos = [photo('a', { capturedAt: '2026-03-11T09:00:00Z' }), photo('b', { capturedAt: '2026-03-14T09:00:00Z' })];
    const timeline = { start: '2026-03-01', stop: '2026-03-31', multiplier: 60, loop: false };
    const story = { media: photos, scenes: [], timeline };
    expect({ ...story, ...composed(story) }).toMatchObject({ timeline, scenes: [{ mediaIds: ['a'] }, { mediaIds: ['b'] }] });
    expect(compose(photos)).not.toHaveProperty('timeline');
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
