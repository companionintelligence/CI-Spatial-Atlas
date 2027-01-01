import { describe, expect, it } from 'vitest';
import { cardLabel, cardPlace, pinTarget, type Box } from '../src/ui/cardPlace.js';

describe('the photo cards on the globe', () => {
  it('stand above their pin, or below where the header would cover them', () => {
    expect(cardPlace({ x: 500, y: 400 }, 1024, 768, [])).toEqual({
      below: false, box: { left: 447, right: 553, top: 268, bottom: 386 },
    });
    expect(cardPlace({ x: 500, y: 200 }, 1024, 768, [])).toMatchObject({ below: true, box: { top: 214 } });
    // On a phone they are smaller, and stay on the screen at its edge.
    expect(cardPlace({ x: 2, y: 400 }, 402, 874, [])).toMatchObject({ below: false, box: { left: 6, right: 80 } });
  });

  it('reserves an independent finger-sized target even when adjacent photos can face opposite ways', () => {
    const center = { x: 500, y: 400 };
    const first = pinTarget(center, [])!;
    expect(first).toEqual({ left: 478, right: 522, top: 378, bottom: 422 });
    expect(pinTarget({ x: 540, y: 405 }, [first])).toBeNull();
    expect(pinTarget({ x: 550, y: 405 }, [first])).not.toBeNull();
    expect(pinTarget({ x: 500, y: 455 }, [first])).not.toBeNull();
    expect(pinTarget({ x: 500, y: 300 }, [cardPlace(center, 1024, 768, [])!.box])).toBeNull();
  });

  it('turn to the other side of the pin, or stay away, where something else is', () => {
    const first = cardPlace({ x: 500, y: 400 }, 1024, 768, [])!.box;
    expect(cardPlace({ x: 540, y: 405 }, 1024, 768, [first])?.below).toBe(true);
    const second = cardPlace({ x: 540, y: 405 }, 1024, 768, [first])!.box;
    expect(cardPlace({ x: 520, y: 410 }, 1024, 768, [first, second])).toBeNull();
    // Under the bottom bar there is no room either.
    expect(cardPlace({ x: 540, y: 640 }, 1024, 768, [{ ...first, top: 500, bottom: 602 }])).toBeNull();
  });

  // At 1024 × 768 the title of the sample ran across the card of its Kyoto stop.
  it('keep clear of the title of the journey', () => {
    const title: Box = { left: 24, right: 316, top: 430, bottom: 640 };
    expect(cardPlace({ x: 300, y: 560 }, 1024, 768, [title])).toBeNull();
    expect(cardPlace({ x: 300, y: 425 }, 1024, 768, [title])?.below).toBe(false);
    expect(cardPlace({ x: 380, y: 560 }, 1024, 768, [title])?.below).toBe(false);
  });

  it('end above the bar of the map, wherever it is', () => {
    // A small phone with a long map credit: the bar is higher there than on others.
    expect(cardPlace({ x: 160, y: 250 }, 320, 568, [])).toMatchObject({ below: false });
    expect(cardPlace({ x: 160, y: 200 }, 320, 568, [])).toMatchObject({ below: true, box: { bottom: 304 } });
    expect(cardPlace({ x: 160, y: 200 }, 320, 568, [], 304)).toMatchObject({ below: true });
    expect(cardPlace({ x: 160, y: 200 }, 320, 568, [], 303)).toBeNull();
    expect(cardPlace({ x: 160, y: 260 }, 320, 568, [{ left: 0, right: 320, top: 150, bottom: 240 }])).toMatchObject({ below: true });
    expect(cardPlace({ x: 160, y: 260 }, 320, 568, [{ left: 0, right: 320, top: 150, bottom: 240 }], 354)).toBeNull();
  });

  it('name their city, or what each one shows where several come from the same city', () => {
    const bell = { title: 'The bell on Hyde Street', place: 'San Francisco, United States' };
    const tower = { title: 'Coit Tower', place: 'San Francisco, United States' };
    const bath = { title: 'Steam in the snow', place: 'Reykjavík, Iceland' };
    const walk = { title: 'Morning walk' };
    expect([bell, bath, walk].map(card => cardLabel(card, [bell, bath, walk]))).toEqual(['San Francisco', 'Reykjavík', 'Morning walk']);
    expect([bell, tower, bath].map(card => cardLabel(card, [bell, tower, bath]))).toEqual(['The bell on Hyde Street', 'Coit Tower', 'Reykjavík']);
  });
});
