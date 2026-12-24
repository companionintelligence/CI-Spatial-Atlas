import { describe, it, expect } from 'vitest';
import { composed, haversineMeters } from '../src/compose.js';
import type { MediaItem } from '../src/schema.js';

const photo = (id: string, rest: Partial<MediaItem> = {}): MediaItem =>
  ({ id, kind: 'image', uri: `https://example.test/${id}.jpg`, location: { lat: 64, lon: -21 }, ...rest });

describe('composed', () => {
  it('is a scene for each photo with a place, in the order of their dates and the undated ones last', () => {
    const { scenes, timeline } = composed([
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
    const { scenes, timeline } = composed([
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
    expect(composed([photo('a', { capturedAt: '2026-03-11' }), photo('b')])).not.toHaveProperty('timeline');
    expect(composed([photo('a', { location: undefined })])).toEqual({});
  });
});

it('haversineMeters is 0 for a point and ~111 km per degree of latitude', () => {
  expect(haversineMeters({ lat: 0, lon: 0 }, { lat: 0, lon: 0 })).toBe(0);
  const deg = haversineMeters({ lat: 0, lon: 0 }, { lat: 1, lon: 0 });
  expect(deg).toBeGreaterThan(110_000);
  expect(deg).toBeLessThan(112_000);
});
