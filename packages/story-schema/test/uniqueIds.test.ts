import { describe, expect, it } from 'vitest';
import { uniqueIds } from '../src/uniqueIds.js';

/** The rule itself, which counts from 2 every time. */
function counted(wanted: string[]): string[] {
  const used = new Set<string>();
  return wanted.map((want) => {
    let id = want;
    for (let n = 2; used.has(id); n += 1) id = `${want}__${n}`;
    used.add(id);
    return id;
  });
}

describe('uniqueIds', () => {
  it('numbers the repeated ones, and steps over numbers that the file has itself', () => {
    expect(['a', 'a__2', 'a', 'b', 'a', 'a__2', 'b'].map(uniqueIds())).toEqual(['a', 'a__2', 'a__3', 'b', 'a__4', 'a__2__2', 'b__2']);

    // Scenes and scrapbooks find an item again by its id, so no list may get other ids than before.
    const pool = ['a', 'a__2', 'a__3', 'a__2__2'];
    for (let list = 0; list < pool.length ** 6; list += 1) {
      const wanted = Array.from({ length: 6 }, (_, i) => pool[Math.floor(list / pool.length ** i) % pool.length]!);
      const ids = wanted.map(uniqueIds());
      if (ids.join() !== counted(wanted).join()) expect(ids).toEqual(counted(wanted));
    }
  });

  it('is quick when everything has the same id', () => {
    const uniqueId = uniqueIds();
    let last = '';
    for (let i = 0; i < 200_000; i += 1) last = uniqueId('a');
    expect(last).toBe('a__200000');
  });
});
