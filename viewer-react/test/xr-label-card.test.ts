import { Quaternion, Vector3 } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AtlasMemory } from '../src/model/atlasModel.js';
import { drawInfoCard, drawLabelCard } from '../src/renderers/xr/labelCard.js';
import { behindSideCard, pinCard } from '../src/renderers/xr/MemoryPins.js';
import { PHOTO_CREDITS } from '../src/ui/photoCredits.js';

/** What was written on the cards, in order. */
let written: string[];

/** Enough of a canvas to lay words out on: every letter is as wide as an average one of Manrope. */
beforeEach(() => {
  written = [];
  const quiet = () => undefined;
  const context = {
    font: '',
    measureText(text: string) {
      return { width: Array.from(text).length * Number(/(\d+)px/.exec(this.font)![1]) * 0.56 };
    },
    fillText(text: string) { written.push(text); },
    beginPath: quiet, moveTo: quiet, arcTo: quiet, closePath: quiet, fill: quiet, stroke: quiet,
    clip: quiet, save: quiet, restore: quiet, scale: quiet, drawImage: quiet,
  };
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) });
});
afterEach(() => vi.unstubAllGlobals());

const photo = { width: 880, height: 587 } as ImageBitmap;
const stop = (url?: string): AtlasMemory => ({
  id: 'stop', title: 'The church on the hill', whenDate: 'Mar 7, 2026', whenTime: '9:10 AM', timeMs: 0,
  place: 'Reykjavík, Iceland', gradient: '', tod: 'day', media: url ? { url } : undefined,
});

describe('the card of a stop', () => {
  it('names who took a sample photo and its license, whole, with every photo', () => {
    for (const { photo: name, author, licence } of PHOTO_CREDITS) {
      written = [];
      drawLabelCard(pinCard(stop(`/stories/${name}.jpg`), true, 'A long caption that takes both of its lines. '.repeat(4), photo));
      const license = licence.replaceAll(' ', '\u00a0');
      expect(written.join(' ')).toContain(`Photo: ${author}, ${license}`);
      expect(written.some((line) => line.endsWith(license))).toBe(true);
    }
  });

  it('has room for the credit below the words, and is not wider for it', () => {
    const credited = drawLabelCard(pinCard(stop('/stories/ferry-building.jpg'), true, undefined, photo));
    const own = drawLabelCard(pinCard(stop('https://media.example.org/church.jpg'), true, undefined, photo));
    expect(credited.height).toBeGreaterThan(own.height);
    expect(credited.aspect * credited.height).toBeCloseTo(own.aspect * own.height);
  });

  it('says nothing about a photo that is not there yet, or that is the person’s own', () => {
    drawLabelCard(pinCard(stop('/stories/hallgrimskirkja.jpg'), true));
    drawLabelCard(pinCard(stop('https://media.example.org/church.jpg'), true, undefined, photo));
    expect(written.join(' ')).not.toContain('Photo:');
  });
});

it('fits the widest line of a card that has choices below it', () => {
  drawInfoCard('You’re offline', ['Connect the headset to Wi-Fi, then try again.', 'Try again'], 900, 0, ['none', 'select']);
  expect(written).toContain('Connect the headset to Wi-Fi, then try again.');
});

it('finds the pins whose name would be behind the cards beside the globe, whichever way the seat faces', () => {
  for (const turn of [0, 2]) {
    const seat = { position: new Vector3(0.4, 1.2, -0.3), quaternion: new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), turn) };
    const behind = (right: number, up: number) =>
      behindSideCard(seat, new Vector3(right, up, -1).applyQuaternion(seat.quaternion).add(seat.position), 0.4, 0.147);
    expect([behind(-0.19, 0.24), behind(0.19, 0.24)]).toEqual([true, true]);
    // In the middle, on the lower half of the globe, and above both cards.
    expect([behind(0, 0.24), behind(-0.3, -0.1), behind(-0.3, 0.42)]).toEqual([false, false, false]);
  }
});
