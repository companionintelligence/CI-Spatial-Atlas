/** A piece of the screen, in pixels from the globe's top left corner. */
export interface Box { left: number; right: number; top: number; bottom: number }

type Named = { title: string; place?: string };
const city = ({ place, title }: Named) => place?.split(',')[0] || title;

/** What a card says: its city, or its own title where other cards are of the same city. */
export function cardLabel<T extends Named>(card: T, cards: readonly T[]): string {
  const name = city(card);
  return cards.some(other => other !== card && city(other) === name) ? card.title : name;
}

/** The least distance between two cards, and from a card to the side of the screen. */
export const GAP = 6;
/** From the pin to its card. */
const TAIL = 14;

export const PIN_SIZE = 44;
const free = (box: Box, taken: Box[]) => !taken.some(t =>
  box.left < t.right + GAP && t.left < box.right + GAP &&
  box.top < t.bottom + GAP && t.top < box.bottom + GAP);

/** Reserve the control separately from the photo. Two cards above and below
 * nearby places can fit even when their buttons would steal each other's taps. */
export function pinTarget(pin: { x: number; y: number }, taken: Box[]) {
  const half = PIN_SIZE / 2;
  const box = { left: pin.x - half, right: pin.x + half, top: pin.y - half, bottom: pin.y + half };
  return free(box, taken) ? box : null;
}

export const isCompact = (width: number, height: number) => width <= 760 || height <= 590;
export const cardWidth = (width: number, height: number) => isCompact(width, height) ? 74 : 106;

/**
 * Where the photo card of a pin goes: above it, or below when it would hide the header or another
 * card. Null where neither side is free. `floor` is the top of the bars below the globe, once measured.
 */
export function cardPlace(pin: { x: number; y: number }, width: number, height: number, taken: Box[], floor?: number) {
  const compact = isCompact(width, height);
  const lowest = floor ?? height - (compact ? 176 : 120);
  const cardW = cardWidth(width, height);
  // With two lines of text.
  const cardH = compact ? 90 : 118;
  const centre = Math.max(cardW / 2 + GAP, Math.min(pin.x, width - cardW / 2 - GAP));
  const at = (below: boolean) => {
    const top = below ? pin.y + TAIL : pin.y - TAIL - cardH;
    const box: Box = { left: centre - cardW / 2, right: centre + cardW / 2, top, bottom: top + cardH };
    return box.top >= (compact ? 66 : 79) && box.bottom <= lowest && free(box, taken)
      ? { below, box } : null;
  };
  return at(pin.y < (compact ? 238 : 214)) ?? at(true);
}
