import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MemoryInspector } from '../src/ui/MemoryInspector.js';
import type { AtlasMemory } from '../src/model/atlasModel.js';

const visit: AtlasMemory = {
  id: 'visit', title: 'A walk in the park', timeMs: 0, gradient: '',
  lat: 35, lon: 139, whenDate: 'Jan 1, 2024', whenTime: '9:30 AM', tod: 'day',
};
const render = (memory: AtlasMemory, rooftopBusy = false, rooftop3D = false) =>
  renderToStaticMarkup(createElement(MemoryInspector, {
    memory, related: [], onFly: () => {}, onExpand: () => {}, collected: false,
    onRooftop: () => {}, rooftopBusy, rooftop3D,
  }));

describe('exploring the place around a memory', () => {
  it('offers an aerial view and a private panorama launch without requesting imagery on render', () => {
    const html = render(visit);
    expect(html).toContain('Fly closer');
    expect(html).toContain('map_action=pano');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('Google Maps · Current coverage');
    expect(html).not.toContain('maps.googleapis.com');
    expect(html).not.toContain('<img');
  });

  it('offers a single explicit 3D action on a mapped visit, without loading a provider on render', () => {
    const html = render(visit, false, true);
    expect(html).toContain('3D rooftop');
    expect(html).toContain('Load 3D buildings');
    expect(html).not.toContain('Fly closer');
    expect(html).not.toMatch(/tile\.googleapis|api\.cesium|<iframe/);
    expect(render({ ...visit, lon: undefined }, false, true)).not.toContain('3D rooftop');
    expect(render(visit, true, true)).toContain('disabled="" aria-busy="true"');
  });

  it('uses a separate modal on request and leaves the panorama shortcut available', () => {
    const html = render(visit);
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toMatch(/<button [^>]*aria-haspopup="dialog"[^>]*>.*?Street View<\/button>/);
    expect(html).toMatch(/<a class="street-external"[^>]+map_action=pano[^>]*>Open Maps /);
    expect(html).not.toContain('<iframe');
    expect(html).not.toContain('maps/embed');
    expect(html).toContain('Explore 360° in Google Maps');
    expect(html).toContain('referrerPolicy="no-referrer"');
    expect(html).not.toContain('<dialog');
  });

  it('keeps the original photo opener alongside both views', () => {
    const html = render({ ...visit, media: { kind: 'image', url: 'https://example.test/photo.jpg' } });
    expect(html).toContain('Open full image');
    expect(html).toContain('Fly closer');
    expect(html).toContain('map_action=pano');
  });

  it('hides location actions when coordinates are unusable', () => {
    const html = render({ ...visit, lat: undefined });
    expect(html).not.toContain('Fly closer');
    expect(html).not.toContain('Street View');
  });

  it('prevents repeating an in-progress aerial flight', () => {
    const html = render(visit, true);
    expect(html).toContain('disabled="" aria-busy="true"');
    expect(html).toContain('Flying…');
  });
});
