import { expect, it } from 'vitest';

import { Iso8601 } from '../src/schema.js';

it.each([
  '2026', '2026-03', '2026-03-11', '2024-02-29', '2026-03-11T09:00', '2026-03-11 09:00:00', '2026-03-11T09:00:00Z',
  '2026-03-11T09:00:00.123456Z', '2026-03-11T09:00:00+01:00', '2026-03-11T09:00:00+0100', '-000044-03-15',
])('%s is a time', (time) => {
  expect(Iso8601.safeParse(time).success).toBe(true);
});

// Chrome and Node.js find a date in most of these. Safari finds none, or another one.
it.each([
  'Day 3', 'March 10', '11.03.2026', '5', '2026 March 11', '2026-3-1', '2026-03-11 9:00', '2026-03-11 09:00 UTC',
  '2026-06-31', '2026-02-30T09:00:00Z', '2026-13-01', '2026-03-11 morning', 'noon', '',
])('%j is not', (time) => {
  expect(Iso8601.safeParse(time).success).toBe(false);
});
