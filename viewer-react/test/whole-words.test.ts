/** Names on the globe in scripts that Cesium would take apart, cut with the package that Cesium cuts them with. */
import { createRequire } from 'node:module';
import * as Cesium from 'cesium';
import { describe, expect, it } from 'vitest';
import '../src/layers/cesium.js';
import { wholeWords } from '../src/renderers/wholeWords.js';

const require = createRequire(import.meta.url);
const Splitter = createRequire(require.resolve('@cesium/engine'))('grapheme-splitter') as new () => { splitGraphemes(text: string): string[] };
const splitter = new Splitter();
const FROM_RIGHT = '\u202B';
/** The words as they stand on the globe from left to right. */
const drawn = (text: string) => splitter.splitGraphemes(wholeWords(text)).filter((piece) => piece !== ' ').map((piece) => piece.replace(FROM_RIGHT, ''));

describe('a name on the globe', () => {
  it('stays as it is in a script that is written letter by letter', () => {
    for (const name of ['Zürich', '東京 タワー', '한국 서울', 'Αθήνα', '🏖 Beach day', '']) expect(wholeWords(name)).toBe(name);
  });

  it('is drawn word by word where letters join, and from right to left where people read so', () => {
    expect(drawn('ភ្នំពេញ')).toEqual(['ភ្នំពេញ']);
    expect(drawn('क्षेत्र हिन्दी')).toEqual(['क्षेत्र', 'हिन्दी']);
    expect(drawn('תל אביב')).toEqual(['אביב', 'תל']);
    expect(splitter.splitGraphemes(wholeWords('القاهرة'))).toEqual([`${FROM_RIGHT}القاهرة`]);
  });

  it('keeps words and numbers of two directions in the order that a browser gives them', () => {
    expect(drawn('Hotel שלום 12')).toEqual(['Hotel', '12', 'שלום']);
    expect(drawn('شارع 26 يوليو')).toEqual(['يوليو', '26', 'شارع']);
    expect(drawn('مطعم Blue Nile القاهرة')).toEqual(['القاهرة', 'Blue', 'Nile', 'مطعم']);
    expect(drawn('  قهوة\n12 ')).toEqual(['12', 'قهوة']);
  });

  it('reaches Cesium, which keeps the text itself', () => {
    // Its constructor needs a page.
    const label = Object.assign(Object.create(Cesium.Label.prototype) as { text: string; _renderedText?: string }, { _rebindAllGlyphs: true });
    label.text = 'תל אביב';
    expect(label.text).toBe('תל אביב');
    expect(`${label._renderedText}`).toBe(`${FROM_RIGHT}אביב ${FROM_RIGHT}תל`);
  });

  it('takes no more room than there is', () => {
    const long = 'ก'.repeat(41);
    expect(wholeWords(long)).toBe(long);
    const many = Array.from({ length: 900 }, (_, i) => `שוק${i}`);
    const whole = many.filter((name) => typeof wholeWords(name) !== 'string');
    expect(whole.length).toBeGreaterThan(550);
    expect(whole.length).toBeLessThanOrEqual(600);
    // The first ones are there already.
    expect(typeof wholeWords(many[0]!)).not.toBe('string');
  });
});
