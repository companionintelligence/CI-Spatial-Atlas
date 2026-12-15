import { describe, expect, it } from 'vitest';
import { timelineBounds, type Story } from '@companion-atlas/story';
import { framePoints, localStoryBase } from '../src/story/localStory.js';
import { withImported } from '../src/interop/useImported.js';

const sample: Story = {
  schema: 'companion.atlas/story@1',
  id: 'demo',
  title: 'Demo',
  timeline: { start: '2026-03-14T08:00:00Z', stop: '2026-03-14T20:00:00Z' },
  items: [{ id: 'demo-pin', type: 'marker', title: 'Demo pin', position: { lat: 1, lon: 2 } }],
  scenes: [],
};

describe('local files over the bundled demo', () => {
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
