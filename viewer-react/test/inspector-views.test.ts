import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryInspector } from '../src/ui/MemoryInspector.js';
import type { AtlasMemory } from '../src/model/atlasModel.js';
import { all, mount, words } from './mount.js';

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

// The pressed button is hidden with its part of the card, and the focus would fall to the top of the page.
describe('the keyboard in a card that changes', () => {
  afterEach(() => vi.unstubAllGlobals());
  /** Lets React draw, then runs what waits for the next frame. */
  const frames: (() => void)[] = [];
  const next = async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); for (const then of frames.splice(0)) then(); };

  function open() {
    vi.stubGlobal('requestAnimationFrame', (then: () => void) => frames.push(then));
    vi.stubGlobal('HTMLTextAreaElement', class {});
    const { page } = mount(createElement(MemoryInspector, {
      memory: { ...visit, narrative: 'Morning. We saw a heron on the lake. A photo.' }, related: [{ ...visit, id: 'tea', title: 'Tea' }],
      onFly: () => {}, onExpand: () => {}, collected: false, onCaption: () => {},
    }));
    const button = (name: string) => all(page, 'button').find((b) => [b.props['aria-label'], words(b)].includes(name))!;
    const pane = all(page, 'div').find((div) => div.props.className === 'memory-scroll')!;
    return { page, button, pane };
  }

  it('goes on from what takes the place of the pressed button', async () => {
    const { page, button, pane } = open();
    const small = button('Expand details for A walk in the park');
    small.focus = vi.fn();
    pane.focus = vi.fn();
    small.props.onClick();
    await next();
    expect([pane.focus, small.focus].map((f) => vi.mocked(f).mock.calls.length)).toEqual([1, 0]);
    button('Collapse details').props.onClick();
    await next();
    expect([pane.focus, small.focus].map((f) => vi.mocked(f).mock.calls.length)).toEqual([1, 1]);
    small.props.onClick();
    await next();
    button('Around this time').props.onClick();
    await next();
    // The first Escape leaves the list, and the second one makes the card small.
    for (const calls of [[3, 1], [3, 2]]) {
      all(page, 'aside')[0]!.props.onKeyDown({ key: 'Escape', stopPropagation() {} });
      await next();
      expect([pane.focus, small.focus].map((f) => vi.mocked(f).mock.calls.length)).toEqual(calls);
    }
  });

  it('goes on in the caption, and returns to it when its editor closes', async () => {
    const { page, button } = open();
    button('Draft a scrapbook caption').props.onClick();
    await next();
    expect(all(page, 'textarea')).toHaveLength(1);
    for (const [pressed, inItsPlace] of [
      ['Use a short summary of this visit', 'Undo summary'],
      ['Undo summary', 'Use a short summary of this visit'],
      ['Cancel', 'Draft a scrapbook caption'],
    ] as const) {
      button(pressed).props.onClick();
      await new Promise((resolve) => { setTimeout(resolve, 20); });
      const there = button(inItsPlace);
      there.focus = vi.fn();
      await next();
      expect(there.focus).toHaveBeenCalledOnce();
    }
  });

  it('stays on the button that asked a local model while the model works', async () => {
    const asked = vi.fn((_url: string, { signal }: RequestInit) => new Promise((_, fail) => {
      signal!.addEventListener('abort', () => fail(signal!.reason));
    }));
    vi.stubGlobal('fetch', asked);
    const { button } = open();
    button('Draft a scrapbook caption').props.onClick();
    await next();
    const polish = button('Polish with local AI');
    polish.props.onClick();
    await next();
    expect(button('Editing…')).toBe(polish);
    expect(polish.props).toMatchObject({ disabled: false, 'aria-disabled': true });
    polish.props.onClick();
    expect(asked).toHaveBeenCalledOnce();
    button('Stop').props.onClick();
    await next();
    expect(button('Polish with local AI').props['aria-disabled']).toBe(false);
  });
});
