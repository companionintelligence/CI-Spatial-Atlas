import { describe, expect, it } from 'vitest';
import { memoryScopeFromSearch } from '../src/memory/scope.js';

describe('Memory URL scope', () => {
  it('converts a day range and bounding box to server filters', () => {
    expect(memoryScopeFromSearch('?memoryStart=2025-05-01&memoryEnd=2025-05-07&memoryBbox=-123,32,-116,38&memoryLimit=120'))
      .toEqual({
        startTime: '2025-05-01T00:00:00.000Z',
        endTime: '2025-05-07T23:59:59.999Z',
        bbox: [-123, 32, -116, 38],
        maxItems: 120,
      });
  });

  it('rejects malformed filters instead of silently querying all history', () => {
    for (const search of [
      '?memoryStart=2025-02-30',
      '?memoryStart=2025-05-08&memoryEnd=2025-05-07',
      '?memoryBbox=-123,32,-116',
      '?memoryBbox=-123,38,-116,32',
      '?memoryBbox=-181,32,-116,38',
      '?memoryLimit=2001',
      '?memoryLimit=12.5',
    ]) expect(() => memoryScopeFromSearch(search)).toThrow();
  });
});
