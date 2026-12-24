import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Box } from '../src/ui/cardPlace.js';
import { boxesOver, freeRooms } from '../src/ui/mapRooms.js';

const box = (left: number, top: number, right: number, bottom: number): Box => ({ left, top, right, bottom });
const corners = (rooms: Box[]) => rooms.map((room) => [room.left, room.top, room.right, room.bottom].join(' ')).sort();

describe('what lies over the globe', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('is the header too when the map is embedded', () => {
    vi.stubGlobal('getComputedStyle', () => ({ visibility: 'visible' }));
    const rect = (b: Box) => ({ getBoundingClientRect: () => b });
    const header = box(14, 12, 786, 57);
    const app = { querySelectorAll: (parts: string) => (parts.split(', ').includes('.atlas-embedbar') ? [rect(header)] : []) };
    const globe = { ...rect(box(0, 0, 800, 600)), closest: () => app } as unknown as Element;
    expect(boxesOver(globe)).toEqual([header]);
  });
});

describe('the free parts of the map', () => {
  it('is the whole window where nothing lies over it', () => {
    expect(freeRooms(1280, 800, [], 100)).toEqual([box(0, 0, 1280, 800)]);
  });

  it('lies between the menu and the bars, and beside the title', () => {
    const menu = box(38, 22, 1242, 72), title = box(38, 475, 216, 656), bars = box(686, 626, 1242, 680), time = box(38, 694, 1242, 774);
    expect(corners(freeRooms(1280, 800, [menu, title, bars, time], 112))).toEqual([
      '0 72 1280 475',
      '216 72 1280 626',
      '216 72 686 694',
    ].sort());
  });

  it('leaves out what is too narrow, and says so where nothing is left', () => {
    expect(corners(freeRooms(400, 300, [box(100, 0, 400, 260)], 90))).toEqual(['0 0 100 300']);
    expect(freeRooms(400, 300, [box(100, 0, 400, 260)], 120)).toEqual([]);
  });

  it('takes what reaches over the edge of the window as it is', () => {
    expect(corners(freeRooms(400, 300, [box(-20, -40, 420, 60)], 90))).toEqual(['0 60 400 300']);
  });

  it('gives no room that a box covers or that lies inside another room', () => {
    // Boxes of every size, always the same ones.
    let seed = 7;
    const next = (most: number) => { seed = (seed * 48271) % 2147483647; return seed % most; };
    for (let round = 0; round < 60; round += 1) {
      const boxes = Array.from({ length: 1 + next(7) }, () => {
        const left = next(900), top = next(600);
        return box(left, top, left + 20 + next(300), top + 20 + next(200));
      });
      const rooms = freeRooms(1000, 700, boxes, 60);
      for (const room of rooms) {
        expect(boxes.some((b) => b.left < room.right && b.right > room.left && b.top < room.bottom && b.bottom > room.top)).toBe(false);
        expect(rooms.filter((other) => other.left <= room.left && other.right >= room.right &&
          other.top <= room.top && other.bottom >= room.bottom)).toEqual([room]);
      }
    }
  });
});
