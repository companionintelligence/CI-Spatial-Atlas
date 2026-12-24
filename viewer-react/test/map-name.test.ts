import { describe, expect, it } from 'vitest';
import { mapName } from '../src/renderers/CesiumStoryViewer.js';

describe('what a screen reader says about the map', () => {
  it('counts the memories and says where to read them', () => {
    expect(mapName(1234, '3d')).toBe('Globe with 1,234 memories. Open Memories for a list.');
    expect(mapName(1, '3d')).toBe('Globe with 1 memory. Open Memories for a list.');
  });

  it('counts the places that a file brought without a date', () => {
    expect(mapName(0, '3d', 12)).toBe('Globe with 12 places. Open Memories for a list.');
    expect(mapName(3, '2d', 1)).toBe('Map with 3 memories and 1 place. Open Memories for a list.');
  });

  it('does not send anyone to an empty list', () => {
    expect(mapName(0, '3d')).toBe('Globe with no memories yet');
  });

  it.each(['2d', 'columbus'] as const)('is not a globe in %s', (mode) => {
    expect(mapName(2, mode)).toBe('Map with 2 memories. Open Memories for a list.');
  });
});
