import type { Box } from './cardPlace.js';

/** The menu or the header of an embedded map, the title with its button on a phone, an open card, the bars of
 * the map and of the time. */
const OVER_THE_MAP = '.atlas-mast, .atlas-embedbar, .route-intro, .start-journey, .atlas-inspector, ' +
  '.atlas-globe-controls, .globe-views, .atlas-projection, .atlas-timemachine';

/** A part of the app, in pixels from the globe's top left corner. */
export function boxOf(part: Element, globe: Element): Box {
  const { left, top } = globe.getBoundingClientRect();
  const box = part.getBoundingClientRect();
  return { left: box.left - left, right: box.right - left, top: box.top - top, bottom: box.bottom - top };
}

/** What lies over the globe now. */
export function boxesOver(globe: Element): Box[] {
  const parts = globe.closest?.('.atlas-app')?.querySelectorAll(OVER_THE_MAP) ?? [];
  return [...parts].filter((part) => getComputedStyle(part).visibility !== 'hidden')
    .map((part) => boxOf(part, globe)).filter((box) => box.right > box.left && box.bottom > box.top);
}

const covers = (a: Box, b: Box) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
const holds = (a: Box, b: Box) => a.left <= b.left && a.right >= b.right && a.top <= b.top && a.bottom >= b.bottom;

/** The largest pieces of a window that no box covers, each at least `least` pixels wide and high. */
export function freeRooms(width: number, height: number, boxes: readonly Box[], least: number): Box[] {
  const from = (starts: number[]) => [...new Set([0, ...starts.filter((at) => at > 0)])];
  const to = (ends: number[], most: number) => [...new Set([most, ...ends.filter((at) => at < most)])];
  const lefts = from(boxes.map((box) => box.right)), rights = to(boxes.map((box) => box.left), width);
  const tops = from(boxes.map((box) => box.bottom)), bottoms = to(boxes.map((box) => box.top), height);
  const rooms: Box[] = [];
  for (const left of lefts) for (const right of rights) {
    if (right - left < least) continue;
    for (const top of tops) for (const bottom of bottoms) {
      const room = { left, right, top, bottom };
      if (bottom - top >= least && !boxes.some((box) => covers(box, room))) rooms.push(room);
    }
  }
  return rooms.filter((room) => !rooms.some((other) => other !== room && holds(other, room)));
}
