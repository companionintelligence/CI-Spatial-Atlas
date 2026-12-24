import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { CaptionEditor } from '../src/ui/CaptionEditor.js';
import { MemoryInspector } from '../src/ui/MemoryInspector.js';
import { nearbyPages, nearbyUrl } from '../src/memory/nearbyPlaces.js';
import { captionSeed, maxCaptionLength, polishCaption, readCaptions } from '../src/scrapbook/captions.js';
import type { AtlasMemory } from '../src/model/atlasModel.js';
import type { MemoryWeather } from '../src/memory/weather.js';
import { all, mount, words } from './mount.js';

const visit: AtlasMemory = {
  id: 'sb-postcard-025', title: 'Brooklyn Bridge on foot', timeMs: Date.UTC(2026, 2, 5, 14, 5),
  gradient: '', place: 'New York, United States', lat: 40.70611, lon: -73.99688,
  whenDate: 'Mar 5, 2026', whenTime: '9:09 AM', tod: 'day', narrative: 'I heard footsteps.',
};
const weather: MemoryWeather = { tempC: 5.6, code: 61, label: 'Rain', source: 'meteostat' };

describe('a caption that is not saved yet', () => {
  it('is still there when the card opens again, until it is saved or given up', async () => {
    vi.stubGlobal('requestAnimationFrame', () => 0);
    const onSave = vi.fn();
    const bridge = { ...visit, id: 'bridge' };
    const card = (memory = bridge) => {
      const { page, unmount } = mount(createElement(CaptionEditor, { memory, onSave }));
      const press = (name: string) => all(page, 'button').find((button) => words(button) === name)!.props.onClick();
      const field = () => all(page, 'textarea')[0]?.props;
      return { press, field, unmount, type: async (value: string) => {
        press('Draft a scrapbook caption');
        await vi.waitFor(() => expect(field()).toBeDefined());
        expect(field()!.autoFocus).toBe(true);
        field()!.onChange({ target: { value } });
        await vi.waitFor(() => expect(field()!.value).toBe(value));
        unmount();
      } };
    };
    await card().type('The river was loud.');
    expect(card({ ...bridge, title: 'Another bridge' }).field()).toBeUndefined();
    for (const [button, saved] of [['Save caption', 'The river was loud.'], ['Cancel', undefined]] as const) {
      if (!saved) await card().type('The river was loud.');
      const again = card();
      expect(again.field()).toMatchObject({ value: 'The river was loud.', autoFocus: false });
      again.press(button);
      expect(onSave.mock.lastCall?.[0]).toBe(saved);
      await vi.waitFor(() => expect(again.field()).toBeUndefined());
      again.unmount();
      expect(card().field()).toBeUndefined();
      onSave.mockReset();
    }
    vi.unstubAllGlobals();
  });

  it('is nothing to keep when nobody typed', async () => {
    vi.stubGlobal('requestAnimationFrame', () => 0);
    const { page, unmount } = mount(createElement(CaptionEditor, { memory: { ...visit, id: 'untouched' }, onSave() {} }));
    all(page, 'button')[0]!.props.onClick();
    await vi.waitFor(() => expect(all(page, 'textarea')).toHaveLength(1));
    unmount();
    const again = mount(createElement(CaptionEditor, { memory: { ...visit, id: 'untouched' }, onSave() {} }));
    expect(all(again.page, 'textarea')).toHaveLength(0);
    vi.unstubAllGlobals();
  });
});

describe('place details and discovery', () => {
  const render = (sample: boolean) => renderToStaticMarkup(createElement(MemoryInspector, {
    memory: visit, related: [{ ...visit, id: 'next' }], sample,
    onFly() {}, onExpand() {}, onCaption() {}, onDismiss() {}, collected: false,
  }));

  it('separates the travel narrative, the cited description and optional caption', () => {
    const html = render(true);
    expect(html).toContain(visit.narrative);
    expect(html).toContain('NYC Department of Transportation');
    expect(html).toContain('1883');
    expect(html).toContain('Draft a scrapbook caption');
    expect(html).toContain('Close memory');
    expect(html).toContain('Around this time');
    expect(html).not.toContain('Find nearby places on Wikipedia');
  });

  it('does not name a place twice when a map file has only one name for it', () => {
    const card = (memory: AtlasMemory) => renderToStaticMarkup(createElement(MemoryInspector, {
      memory, related: [], sample: false, onFly() {}, onExpand() {}, onDismiss() {}, collected: false,
    }));
    expect(card(visit)).toContain('<div class="memory-city">');
    const bench = card({ ...visit, title: 'Bench', place: 'Bench' });
    expect(bench).not.toContain('<div class="memory-city">');
    expect(bench).toContain('Bench');
  });

  it('does not interpret personal IDs as sample locations or disclose them on render', () => {
    const html = render(false);
    expect(html).not.toContain('NYC Department of Transportation');
    expect(html).toContain('Find nearby places on Wikipedia');
    expect(html).not.toContain('en.wikipedia.org/w/api.php');
    expect(html).toContain('Look up weather');
  });

  it('bounds and rounds the optional search, including at zero longitude', () => {
    expect(nearbyUrl(91, 0)).toBeNull();
    expect(nearbyUrl(NaN, 0)).toBeNull();
    const url = new URL(nearbyUrl(40.70611, -73.99688)!);
    expect(url.searchParams.get('ggscoord')).toEqual('40.71|-74.00');
    expect(nearbyUrl(0, 0)).not.toBeNull();
  });

  it('orders nearby pages across the date line and excludes ambiguous or distant results', () => {
    const article = { pageid: 123, title: 'Harbour', description: 'Harbour  in Fiji',
      coordinates: [{ lat: 0, lon: -179.999 }] };
    const items = nearbyPages([
      article, { ...article, title: 'Pier', pageid: 23, coordinates: [{ lat: 0, lon: 179.999 }] },
      { ...article, pageprops: { disambiguation: '' } }, { ...article, coordinates: [{ lat: 0, lon: 0 }] },
    ], 0, 179.999);
    expect(items.map(item => item.title)).toEqual(['Pier', 'Harbour']);
    expect(items[1]).toMatchObject({ distanceM: 222, excerpt: 'Harbour in Fiji',
      url: 'https://en.wikipedia.org/?curid=123' });
  });

  it('names the nearest sight although its article does not say what it is', () => {
    const at = (lat: number) => ({ pageid: 1, coordinates: [{ lat, lon: 0 }] });
    const items = nearbyPages([
      { ...at(0.02), title: 'Museum', description: 'Museum in the old town' },
      { ...at(0.01), title: 'Parliament', description: '' }, { ...at(0), title: 'City gate' },
    ], 0, 0);
    expect(items.map(({ title, excerpt }) => [title, excerpt]))
      .toEqual([['City gate', ''], ['Parliament', ''], ['Museum', 'Museum in the old town']]);
  });
});

describe('personal scrapbook captions', () => {
  it('uses visit facts, excludes invented weather, and preserves estimated times', () => {
    expect(captionSeed(visit, weather)).toContain('6°C, rain');
    expect(captionSeed(visit, weather)).toContain(visit.title);
    expect(captionSeed(visit, { ...weather, illustrative: true })).not.toContain('rain');
    expect(captionSeed({ ...visit, timeEstimated: true })).not.toContain('9:09');
    expect(captionSeed(visit)).not.toContain('40.706');
  });

  it('only reads one caption per saved memory, with bounded plain text', () => {
    const saved = { id: visit.id, text: 'X'.repeat(maxCaptionLength + 90) };
    expect(readCaptions([null, { id: 'other', text: 'Private' }, saved, saved], [visit.id]))
      .toEqual([{ id: visit.id, text: 'X'.repeat(maxCaptionLength) }]);
  });

  it('refuses a model download and respects cancellation before creating a session', async () => {
    const controller = new AbortController();
    const create = vi.fn();
    await expect(polishCaption('note', controller.signal, { create, availability: async () => 'downloadable' }))
      .rejects.toThrow('No local model');
    controller.abort();
    await expect(polishCaption('note', controller.signal, { create, availability: async () => 'available' }))
      .rejects.toThrow();
    expect(create).not.toHaveBeenCalled();
  });

  it('only gives the reviewed text to the local model and cleans up on malformed output', async () => {
    const signal = new AbortController().signal;
    const destroy = vi.fn();
    const prompt = vi.fn(async (_text: string) => 'I heard footsteps.');
    const model = { availability: async () => 'available', create: async () => ({ prompt, destroy }) };
    expect(await polishCaption('footsteps', signal, model)).toBe('I heard footsteps.');
    expect(prompt.mock.calls[0]![0]).toContain('"footsteps"');
    expect(prompt.mock.calls[0]![0]).not.toContain(visit.place);
    prompt.mockResolvedValueOnce('Visit https://example.org/');
    await expect(polishCaption('footsteps', signal, model)).rejects.toThrow('Unusable caption');
    expect(destroy).toHaveBeenCalledTimes(2);
  });
});
