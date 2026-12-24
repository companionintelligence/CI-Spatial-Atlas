import { JulianDate } from 'cesium';
import { expect, it } from 'vitest';
import { clockMs } from '../src/model/cesiumClock.js';

it('reads the clock of the globe in every year, also in the first hundred', () => {
  const times = ['-003000-06-01T00:00:00.000Z', '-000044-03-15T11:00:00.000Z', '0001-06-15T00:00:00.000Z', '0079-08-24T11:00:00.000Z',
    '0100-01-01T00:00:00.000Z', '1066-10-14T09:30:00.000Z', '1969-07-20T20:17:40.000Z', '2024-05-01T10:00:00.123Z', '9999-06-15T00:00:00.000Z'];
  for (const time of times) expect(new Date(clockMs(JulianDate.fromDate(new Date(time)))).toISOString()).toBe(time);
});
