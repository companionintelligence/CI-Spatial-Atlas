import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, it, expect, vi } from 'vitest';
import type { AtlasMemory } from '../src/model/atlasModel.js';
import { VisitDetails } from '../src/renderers/xr/VisitDetails.js';
import { captionExcerpt, clockWeather, visitNote } from '../src/renderers/xr/visitNote.js';
import { paintVisitPhoto } from '../src/renderers/xr/memoryPhoto.js';
import { all, mount } from './mount.js';

const memory: AtlasMemory = {
  id: 'item', title: 'First day', lat: 40.71, lon: -74, gradient: '', tod: 'day',
  whenDate: 'May 5, 2025', whenTime: '9:00 AM', timeMs: Date.UTC(2025, 4, 5, 14),
  place: 'PX4H+9G New York', narrative: 'Going for a walk.',
  media: { kind: 'image', thumbnailUrl: 'https://media.example.org/preview', url: 'https://media.example.org/still' },
};
const suggestion = {
  title: 'Riverside', excerpt: 'A park by the river.', distanceM: 67, url: 'https://en.wikipedia.org/?curid=123',
};
afterEach(() => vi.unstubAllGlobals());

describe('XR visit details', () => {
  it('offers weather, place and caption tools on the preview without starting a network lookup', () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const html = renderToStaticMarkup(createElement(VisitDetails, {
      memory, caption: 'First postcard.', description: 'On the East River.', offline: false, onDismiss() {}, onSave() {},
    }));
    expect(html).toContain('Look up weather');
    expect(html).toContain('Find nearby places on Wikipedia');
    expect(html).toContain('New York');
    expect(html).not.toContain('PX4H+9G');
    expect(html).toContain('On the East River.');
    expect(html).toContain('First postcard.');
    expect(html).toContain('Edit caption');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('keeps the offline handoff readable without external actions or editing the source story', () => {
    const html = renderToStaticMarkup(createElement(VisitDetails, {
      memory, offline: true, onDismiss() {},
    }));
    expect(html).toContain('Going for a walk.');
    expect(html).not.toContain('Look up weather');
    expect(html).not.toContain('Wikipedia');
    expect(html).not.toContain('Draft a scrapbook caption');
  });
  it('leaves the caption with one Escape, and closes with the next', () => {
    class TextArea {}
    vi.stubGlobal('HTMLTextAreaElement', TextArea);
    const onDismiss = vi.fn();
    const { page, unmount } = mount(createElement(VisitDetails, { memory, offline: true, onDismiss }));
    const panel = all(page, 'aside')[0]!;
    panel.focus = vi.fn();
    const escape = (target: unknown) => panel.props.onKeyDown({ key: 'Escape', target, currentTarget: panel, stopPropagation() {} });
    escape(new TextArea());
    // On the panel itself: the next Escape is heard there, and no other key closes it.
    expect(panel.focus).toHaveBeenCalledOnce();
    expect(panel.props.tabIndex).toBe(-1);
    expect(onDismiss).not.toHaveBeenCalled();
    escape(panel);
    expect(onDismiss).toHaveBeenCalledOnce();
    unmount();
  });
  it('credits a sample photo and links to the page it came from', () => {
    const details = (url: string) => renderToStaticMarkup(createElement(VisitDetails, {
      memory: { ...memory, media: { url } }, offline: true, onDismiss() {},
    }));
    const html = details('/stories/hallgrimskirkja.jpg');
    expect(html).toContain('Photo: Steinninn, CC\u00a0BY\u00a04.0');
    expect(html).toContain('href="https://commons.wikimedia.org/wiki/File:Hallgrimskirkja_mai_2026.jpg"');
    expect(details('https://media.example.org/still.jpg')).not.toContain('Photo:');
  });
  it('uses sourced place notes, labels nearby suggestions and limits the rows on the headset', () => {
    expect(visitNote(undefined, 'About the park.', [suggestion])?.lines).toEqual(['About the park.']);
    const note = visitNote(undefined, undefined, [{ ...suggestion, excerpt: 'An unusually long description of the city '.repeat(20) }]);
    expect(note?.heading).toBe('Nearby · Riverside');
    expect(note?.lines).toHaveLength(4);
    expect(note?.lines.at(-1)).toBe('Wikipedia · CC BY-SA 4.0');
    expect(note?.lines[2]).toMatch(/…$/);
    // A long name takes the line below, also where the article has no description.
    const long = { ...suggestion, title: 'Parliament of the United Kingdom', excerpt: '' };
    expect(visitNote(undefined, undefined, [long])).toEqual({ heading: 'Nearby', lines: ['Parliament of the United Kingdom', 'Wikipedia · CC BY-SA 4.0'] });
    expect(visitNote(undefined, undefined, [{ ...long, excerpt: 'Supreme legislative body' }])?.lines.slice(0, -1).join(' '))
      .toBe('Parliament of the United Kingdom: Supreme legislative body');
    const short = 'The first building opened in 1900.';
    expect(visitNote(undefined, short + ' The next year brought more visitors.'.repeat(4))?.lines.join(' ')).toBe(short);
    expect(visitNote()).toBeNull();
  });
  it('preserves the edited words without repeating the generated title, date or credit lines', () => {
    const caption = 'First day · New York\nMay 5, 2025 · 9 AM solar\nA postcard.\nWeather · Meteostat · CC BY 4.0';
    expect(captionExcerpt(caption, memory.title, memory.whenDate)).toBe('A postcard.');
    expect(captionExcerpt('First day · New York\nMay 5, 2025\nA postcard.', memory.title, memory.whenDate)).toBe('A postcard.');
    expect(captionExcerpt('I remember this walk.', memory.title, memory.whenDate)).toBe('I remember this walk.');
  });
  it('displays complete daily extrema with station attribution and omits unreported conditions', () => {
    expect(clockWeather({
      tempC: 7.4, code: -1, label: 'Unknown', source: 'meteostat',
      day: { stationName: 'Station', stationId: '12345', distanceKm: 2, date: '2024-05-12', zone: 'UTC',
        instant: 0, providers: [], hours: [], highC: 12.1, lowC: 1.2 },
    })).toEqual(['7°C', 'High 12° · Low 1°', 'Meteostat · CC BY 4.0']);
    expect(clockWeather({
      tempC: 10, code: 0, label: 'Clear', source: 'meteostat', overrideClock: 'Jan 5, 9 AM PST',
    })[0]).toBe('Chosen · Jan 5, 9 AM PST');
    expect(clockWeather(null)).toEqual([]);
  });
});

describe('immersive selected photo quality', () => {
  const still = () => new Response(new Blob(['image'], { type: 'image/jpeg' }));
  const origin = 'https://atlas.example.org';
  function prepare(second: Response) {
    const request = vi.fn().mockResolvedValueOnce(still()).mockResolvedValueOnce(second);
    const decode = vi.fn(async () => ({ width: 300, height: 200, close: vi.fn() }));
    vi.stubGlobal('fetch', request);
    vi.stubGlobal('createImageBitmap', decode);
    return { request, decode };
  }
  it('shows a quick preview while loading the higher-resolution still without credentials', async () => {
    const { request, decode } = prepare(still());
    const paint = vi.fn();
    await paintVisitPhoto(memory, origin, new AbortController().signal, paint);
    expect(request.mock.calls.map(args => args[0])).toEqual([memory.media!.thumbnailUrl, memory.media!.url]);
    expect(request.mock.calls[1]![1]).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' });
    expect(paint).toHaveBeenCalledTimes(2);
    expect(decode).toHaveBeenCalledTimes(2);
  });
  it('never decodes an oversized chunked original and leaves the small preview visible', async () => {
    const large = new Response(new Uint8Array(8 * 1024 * 1024 + 1), { headers: { 'content-type': 'image/jpeg' } });
    const { decode } = prepare(large);
    const paint = vi.fn();
    await paintVisitPhoto(memory, origin, new AbortController().signal, paint);
    expect(decode).toHaveBeenCalledOnce();
    expect(paint).toHaveBeenCalledOnce();
  });
  it('never follows a separate media host or requests the raw video', async () => {
    for (const media of [
      { ...memory.media, kind: 'video' as const },
      { ...memory.media, url: 'https://private.example.com/asset.jpg' },
    ]) {
      const { request } = prepare(still());
      await paintVisitPhoto({ ...memory, media }, origin, new AbortController().signal, vi.fn());
      expect(request).toHaveBeenCalledOnce();
    }
  });
});
