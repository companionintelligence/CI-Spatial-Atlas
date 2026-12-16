import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AtlasMemory } from '../src/model/atlasModel.js';
import { travelLegs } from '../src/story/travel.js';
import { applyTravelEdits } from '../src/story/travelDisplay.js';
import { ScrapbookDrawer } from '../src/ui/ScrapbookDrawer.js';

const noop = () => {};
const a: AtlasMemory = {
  id: 'a', title: 'Pier', place: 'Wharf', lat: 0, lon: 0,
  timeMs: 0, whenDate: 'Jun 1', whenTime: '1 PM', tod: 'day', gradient: 'g',
};
const b: AtlasMemory = {
  ...a, id: 'b', title: 'Gallery', place: 'Museum', lon: 0.01, timeMs: 15 * 60_000,
};
const render = (entries: AtlasMemory[], props: Partial<ComponentProps<typeof ScrapbookDrawer>> = {}) =>
  renderToStaticMarkup(createElement(ScrapbookDrawer, {
    open: true, entries, travel: travelLegs(entries), onTravelMode: noop,
    title: '', visibility: 'private', canSave: true, canClear: true, saveState: { s: 'idle' },
    onClose: noop, onTitle: noop, onVisibility: noop, onRemove: noop, onClear: noop,
    onCurate: noop, onPlay: noop, onSave: noop, onDownload: noop, ...props,
  }));

describe('scrapbook travel controls', () => {
  it('keeps the compact editor folded and labels a guess with a minimum speed', () => {
    const html = render([b, a]);
    expect(html).toContain('<details class="sb-travel"><summary>Travel between stops');
    expect(html).toContain('Travel mode from Wharf to Museum');
    expect(html).toContain('1.1 km · 15 min · ≥4.4 km/h');
    expect(html).toContain('Possible walk');
    expect(html).toContain('<option value="auto" selected="">Auto</option>');
    expect(html).toContain('<option value="skip">Hide</option>');
  });

  it('shows an explicit choice only on the matching pair and supports hiding it', () => {
    const c = { ...b, id: 'c', title: 'Cafe', lon: 0.03, timeMs: 30 * 60_000 };
    const html = render(applyTravelEdits([a, b, c], [
      { fromId: 'a', toId: 'b', mode: 'bus' },
      { fromId: 'b', toId: 'c', mode: 'skip' },
    ]));
    expect(html).toContain('2 edited');
    expect(html).toContain('<option value="bus" selected="">Bus</option>');
    expect(html).toContain('Bus · Selected');
    expect(html).toContain('Travel mode from Gallery to Cafe');
    expect(html).toContain('<option value="skip" selected="">Hide</option>');
    expect(html).toContain('Travel hidden');
  });

  it('does not promise a trace when the timestamps are unusable', () => {
    const html = render([a, { ...b, timeMs: 0 }]);
    expect(html).toContain('Timing unclear · No path');
    expect(html).not.toContain('km/h');
  });

  it('omits the disclosure when no pairs can be edited', () => {
    expect(render([a])).not.toContain('Travel between stops');
    expect(render([a, b], { onTravelMode: undefined })).not.toContain('Travel between stops');
  });
});
