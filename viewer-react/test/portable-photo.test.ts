import { describe, expect, it } from 'vitest';
import { mediaFull, mediaThumb, mediaVideo, type AtlasMemory } from '../src/model/atlasModel.js';
import { photoSource } from '../src/renderers/xr/memoryPhoto.js';
import { isInlinePhoto, loadablePhoto, safeHref, safeMediaUrl } from '../src/ui/safeUrl.js';
import { sceneBackground } from '../src/ui/sceneDeck.js';
import type { Story } from '@companion-atlas/story';

const jpg = 'data:image/jpeg;base64,/9j/4AAQSkZJRgAB/9k=';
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
