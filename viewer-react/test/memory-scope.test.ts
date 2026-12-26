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

  it.each([
    ['2019-06-18', 'America/Los_Angeles', '2019-06-18T07:00:00.000Z', '2019-06-19T06:59:59.999Z'],
    ['2025-03-09', 'America/Los_Angeles', '2025-03-09T08:00:00.000Z', '2025-03-10T06:59:59.999Z'],
    ['2025-11-02', 'America/Los_Angeles', '2025-11-02T07:00:00.000Z', '2025-11-03T07:59:59.999Z'],
    ['2018-11-04', 'America/Sao_Paulo', '2018-11-04T03:00:00.000Z', '2018-11-05T01:59:59.999Z'],
    ['2024-12-01', 'Asia/Kathmandu', '2024-11-30T18:15:00.000Z', '2024-12-01T18:14:59.999Z'],
  ])('uses both edges of %s in %s, including a missing midnight', (date, zone, startTime, endTime) => {
    const params = new URLSearchParams({ memoryStart: date, memoryEnd: date, memoryZone: zone, memoryLimit: '80' });
    expect(memoryScopeFromSearch(params.toString())).toEqual({ startTime, endTime, maxItems: 80 });
  });

  it('does not apply the zone a second time to a precise bound', () => {
    expect(memoryScopeFromSearch('?memoryStart=2024-12-01&memoryZone=Asia/Kathmandu&memoryEnd=2024-12-01T17:55:30Z'))
      .toEqual({ startTime: '2024-11-30T18:15:00.000Z', endTime: '2024-12-01T17:55:30.000Z' });
  });

  it('rejects malformed filters instead of silently querying all history', () => {
    for (const search of [
      '?memoryStart=2025-02-30',
      '?memoryStart=2024-04-21&memoryZone=Bad/Region',
      '?memoryZone=UTC',
      '?memoryStart=2011-12-30&memoryZone=Pacific/Apia',
      '?memoryStart=2025-05-08&memoryEnd=2025-05-07',
      '?memoryBbox=-123,32,-116',
      '?memoryBbox=-123,38,-116,32',
      '?memoryBbox=-181,32,-116,38',
      '?memoryLimit=2001',
      '?memoryLimit=12.5',
    ]) expect(() => memoryScopeFromSearch(search)).toThrow();
  });
});
