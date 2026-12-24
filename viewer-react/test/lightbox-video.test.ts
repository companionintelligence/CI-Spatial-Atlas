import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Lightbox } from '../src/ui/Lightbox.js';
import { MemoryInspector } from '../src/ui/MemoryInspector.js';
import { mediaVideo, type AtlasMemory } from '../src/model/atlasModel.js';
import { mount } from './mount.js';

const memory: AtlasMemory = {
  id: 'video-1', title: 'A day by the sea', timeMs: 0,
  whenDate: 'Jan 1, 2026', whenTime: '1:00 PM', tod: 'day',
  gradient: '#123542', place: 'The coast',
  media: { kind: 'video', url: 'https://cdn.example.test/sea.mp4', thumbnailUrl: 'https://cdn.example.test/sea.jpg' },
};

describe('full media view', () => {
  it('plays the video source with controls instead of showing its thumbnail as the content', () => {
    const html = renderToStaticMarkup(createElement(Lightbox, { memory, onClose: () => {} }));
    expect(html).toContain('<video');
    expect(html).toContain('src="https://cdn.example.test/sea.mp4"');
    expect(html).toContain('poster="https://cdn.example.test/sea.jpg"');
    expect(html).toContain('controls=""');
    expect(html).not.toContain('<img');
  });

  it('offers navigation and a map target when opened from a gallery', () => {
    const html = renderToStaticMarkup(createElement(Lightbox, {
      memory, group: [memory, { ...memory, id: 'video-2' }], onSelect: () => {}, onMap: () => {}, onClose: () => {},
    }));
    expect(html).toContain('Previous media');
    expect(html).toContain('Next media');
    expect(html).toContain('1 / 2');
    expect(html).toContain('Show on map');
  });

  it('offers a video opener even when a playable memory has no thumbnail', () => {
    const withoutThumbnail = { ...memory, media: { kind: 'video' as const, url: memory.media!.url } };
    const html = renderToStaticMarkup(createElement(MemoryInspector, {
      memory: withoutThumbnail, related: [], onFly: () => {}, onExpand: () => {}, collected: false,
    }));
    expect(html).toContain('aria-label="Play full video"');
    expect(html).toContain('Play video');
  });

  it('closes with Escape, and keeps the key from the memory below it', () => {
    const page = new EventTarget();
    vi.stubGlobal('document', Object.assign(page, { activeElement: null }));
    try {
      const onClose = vi.fn();
      const { unmount } = mount(createElement(Lightbox, { memory, onClose }));
      const key = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' });
      page.dispatchEvent(key);
      expect(onClose).toHaveBeenCalledOnce();
      // The app leaves a key alone that somebody has answered already.
      expect(key.defaultPrevented).toBe(true);
      unmount();
    } finally { vi.unstubAllGlobals(); }
  });

  it('does not offer a non-web video URI to the browser player', () => {
    expect(mediaVideo({ ...memory, media: { kind: 'video', url: 'ci-memory://private/clip.mp4' } })).toBeUndefined();
  });
});
