import { describe, expect, it } from 'vitest';
import { deriveModel, mediaFull, mediaThumb, mediaVideo, withLocalScrapbookPhotos, type AtlasMemory } from '../src/model/atlasModel.js';
import { photoSource } from '../src/renderers/xr/memoryPhoto.js';
import { isInlinePhoto, loadablePhoto, safeHref, safeMediaUrl } from '../src/ui/safeUrl.js';
import { sceneBackground } from '../src/ui/sceneDeck.js';
import { buildScrapbookStory, createEventInputFromStory, loadStory, type Story } from '@companion-atlas/story';

const jpg = 'data:image/jpeg;base64,/9j/4AAQSkZJRgAB/9k=';
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const item: AtlasMemory = { id: 'p', title: 'Photo', whenDate: '', whenTime: '', gradient: '', tod: 'day', timeMs: 0, media: { kind: 'image', url: jpg } };

describe('local JPEG stills', () => {
  it('keeps a portable still in the globe, inspector, guided scene and XR card', () => {
    const story: Story = {
      schema: 'companion.atlas/story@1', id: 'local', title: '2019',
      media: [{ id: 'p', kind: 'image', uri: jpg }],
      scenes: [{ id: 's', title: 'Day', mediaIds: ['p'] }],
    };
    expect(mediaFull(item)).toBe(jpg);
    expect(mediaThumb(item)).toBe(jpg);
    expect(photoSource(item, 'https://example.com')).toBe(jpg);
    expect(sceneBackground(story, story.scenes[0]!)).toBe(jpg);
  });
  it('never enables data navigation, generic media or video', () => {
    expect(safeHref(jpg)).toBeNull();
    expect(safeMediaUrl(jpg)).toBeNull();
    expect(mediaVideo({ ...item, media: { kind: 'video', url: jpg } })).toBeUndefined();
  });
  it('rejects unrelated formats, non-JPEG bytes, malformed or oversized content', () => {
    for (const src of [jpg.replace('jpeg', 'svg+xml'), jpg.replace('/9j/', 'QUJD'),
      jpg + '<svg', jpg + 'AAA=', jpg + '\n', jpg.replace('jpeg', 'png'), jpg.slice(0, -1),
      'data:image/jpeg;base64,/9j/' + 'A'.repeat(12 * 1024 * 1024)]) {
      expect(isInlinePhoto(src)).toBe(false);
      expect(loadablePhoto(src)).toBeUndefined();
    }
  });
});

describe('portable scrapbook copies', () => {
  const visit = { id: 'first', lat: 20, lon: 10, title: 'First visit', timeMs: Date.UTC(2024, 0, 1) };
  const story = buildScrapbookStory([
    { ...visit, media: { url: jpg } },
    { ...visit, id: 'later', title: 'Return', timeMs: Date.UTC(2025, 0, 1, 11), timeEstimated: true, day: '2025-01-01', media: { thumbnailUrl: png } },
    { ...visit, id: 'note', title: 'Note', timeMs: Date.UTC(2026, 0, 1) },
  ]);

  it('copies only the selected stills for flat and XR readers, leaving the original untouched', () => {
    const photos = new Map([
      ['sb-first', { url: jpg }], ['sb-later', { thumbnailUrl: png }], ['sb-other', { url: jpg }],
    ]);
    const copy = withLocalScrapbookPhotos(story, photos);
    const reopened = loadStory(JSON.parse(JSON.stringify(copy)));
    const { memories } = deriveModel(reopened);
    expect(reopened.media?.map(m => [m.id, m.capturedAt])).toEqual(
      [['sb-media-first', '2024-01-01T00:00:00.000Z'], ['sb-media-later', '2025-01-01']]);
    expect(memories.map(mediaFull)).toEqual([jpg, png, undefined]);
    expect(memories.map(m => photoSource(m, 'https://example.test'))).toEqual([jpg, png, null]);
    expect(sceneBackground(reopened, reopened.scenes[1]!)).toBe(png);
    expect(withLocalScrapbookPhotos(copy, photos)).toBe(copy);
    expect(story.media).toEqual([]);
    expect(story.scenes.map(s => s.mediaIds)).toEqual([[], [], []]);
    expect(JSON.stringify(createEventInputFromStory(story))).not.toContain('data:image');
    expect(safeHref(png)).toBeNull();
    expect(safeMediaUrl(png)).toBeNull();
  });

  it('rejects non-portable URLs, video and malformed or oversized PNGs', () => {
    for (const url of ['file:///trip.png', 'blob:https://example.test/image',
      'https://example.test/beacon', 'data:image/svg+xml;base64,PHN2Zy8+',
      png.replace('png', 'jpeg'), png.replace('SUhEUg', 'AAAAAA'),
      png + '<svg', png.slice(0, -1), png + 'A'.repeat(12 * 1024 * 1024)]) {
      expect(withLocalScrapbookPhotos(story, new Map([['sb-first', { url }]]))).toBe(story);
    }
    expect(withLocalScrapbookPhotos(story, new Map([['sb-first', { kind: 'video', url: png }]]))).toBe(story);
  });
});
