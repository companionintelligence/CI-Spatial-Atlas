import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (file: string) => readFileSync(new URL(`../../docs/store-listing/${file}.txt`, import.meta.url), 'utf8').trim();

describe('the store listing text', () => {
  it.each([
    ['apple/name', 30], ['apple/subtitle', 30], ['apple/promotional-text', 170], ['apple/keywords', 100],
    ['apple/description', 4000], ['apple/review-notes', 4000],
    ['apple/testflight-description', 4000], ['apple/testflight-what-to-test', 4000],
    ['mac/description', 4000], ['mac/review-notes', 4000],
    ['google-play/title', 30], ['google-play/short-description', 80], ['google-play/full-description', 4000],
    ['google-play/release-notes', 500],
    ['microsoft/short-description', 270], ['microsoft/description', 10_000],
    ['meta-horizon/name', 40], ['meta-horizon/short-description', 500], ['meta-horizon/long-description', 1500],
  ])('%s fits its field', (file, limit) => {
    const length = Buffer.byteLength(read(file));
    expect(length).toBeGreaterThan(0);
    expect(length).toBeLessThanOrEqual(limit);
  });

  it('keeps to the number of features and search terms Microsoft takes', () => {
    const features = read('microsoft/features').split('\n');
    const terms = read('microsoft/search-terms').split('\n');
    expect(features.length).toBeLessThanOrEqual(20);
    expect(Math.max(...features.map((line) => line.length))).toBeLessThanOrEqual(200);
    expect(terms.length).toBeLessThanOrEqual(7);
    expect(Math.max(...terms.map((line) => line.length))).toBeLessThanOrEqual(30);
  });

  it('describes each picture in the 140 characters that Google Play takes', () => {
    const pictures = read('google-play/picture-descriptions').split('\n');
    expect(pictures.length).toBeGreaterThanOrEqual(4);
    expect(pictures.length).toBeLessThanOrEqual(8);
    expect(Math.max(...pictures.map((line) => line.length))).toBeLessThanOrEqual(140);
  });

  it('names no other system in the text for Apple and Meta, which refuse it', () => {
    const apple = ['name', 'subtitle', 'promotional-text', 'keywords', 'description', 'review-notes'].map((file) => `apple/${file}`);
    for (const file of [...apple, 'mac/description', 'mac/review-notes']) {
      expect(read(file)).not.toMatch(/\b(android|google play|windows|linux|quest|galaxy)\b/i);
    }
    for (const file of ['name', 'short-description', 'long-description', 'keywords']) {
      expect(read(`meta-horizon/${file}`)).not.toMatch(/\b(android|iphone|ipad|apple|vision pro|windows|steam|pico|galaxy|vive)\b/i);
    }
  });
});
