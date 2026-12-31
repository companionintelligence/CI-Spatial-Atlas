/** What the Layers tab says about a layer, and what it sends when somebody adds one. */
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { AtlasLayer, LayerControl } from '../src/layers/index.js';
import { MapLayers } from '../src/ui/MapLayers.js';
import { all, mount, settle, words, type Node } from './mount.js';

afterEach(() => vi.unstubAllGlobals());

const walks: AtlasLayer = {
  id: 'walks', name: 'Walks', format: 'geojson', url: 'https://example.test/walks.geojson',
  visible: true, opacity: 1, order: 0,
};

function open(layers: AtlasLayer[], failed: string[] = [], clock: Partial<LayerControl> = {}) {
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', new EventTarget());
  const none = () => {};
  const addByUrl = vi.fn(async () => ({ ok: true as const, layer: walks, warnings: [], sniffed: true }));
  const { page } = mount(createElement(MapLayers, {
    open: true, basemap: 'imagery', sunLighting: false, buildings: false, buildingsAvailable: false,
    onBasemap: none, onToggleSun: none, onToggleBuildings: none, onToggle: none, onClose: none,
    layers: { layers, stack: layers, count: layers.length, outsideWindow: [], timeMs: null, ...clock, busy: false, addByUrl } as unknown as LayerControl,
    failedLayers: new Set(failed),
  }));
  const tab = all(page, 'button').find((button) => button.props.role === 'tab' && words(button).startsWith('Layers'))!;
  return { page, addByUrl, show: async () => { tab.props.onClick(); await settle(); } };
}
const field = (page: Node, label: string) => all(page, 'input').find((input) => input.props['aria-label'] === label)!;

it('keeps text labels and selection available independently of the map icons', () => {
  const { page } = open([]);
  const buttons = all(page, 'button');
  const tabs = buttons.filter(b => b.props.role === 'tab');
  expect(tabs.map(words)).toEqual(['Basemap', 'Layers', 'Catalog']);
  const selected = buttons.find(b => words(b).startsWith('Satellite'));
  expect(selected?.props['aria-pressed']).toBe(true);
  const offline = buttons.find(b => words(b).startsWith('Offline globe'));
  expect(offline?.props['aria-pressed']).toBe(false);
  for (const button of [...tabs, selected!, offline!]) {
    expect(all(button, 'svg')[0]?.props['aria-hidden']).toBe('true');
  }
});

it('says why a layer that is switched on shows nothing', async () => {
  const quiet = open([walks]);
  await quiet.show();
  expect(words(quiet.page)).toContain('Walks');
  expect(words(quiet.page)).not.toContain('Nothing from this layer has loaded');
  const failed = open([walks], ['walks']);
  await failed.show();
  expect(words(failed.page)).toContain('Nothing from this layer has loaded. Check its address');
  const hidden = open([{ ...walks, visible: false }], ['walks']);
  await hidden.show();
  expect(words(hidden.page)).not.toContain('Nothing from this layer has loaded');
});

it('has the same day for a daily layer as the map', async () => {
  const daily: AtlasLayer = { ...walks, availability: { stop: '2026-11-30T23:59:59Z' }, options: { followsClock: true } };
  const evening = Date.UTC(2026, 11, 1, 6); // Still November 30 in Hawaii.
  for (const [lon, outside] of [[-157.9, false], [2.3, true]] as const) {
    const { page, show } = open([daily], [], { timeMs: evening, lon });
    await show();
    expect(words(page).includes('Outside the current time')).toBe(outside);
  }
});

it('sends the credit along with a new layer', async () => {
  const { page, addByUrl, show } = open([]);
  await show();
  field(page, 'Layer URL').props.onChange({ target: { value: walks.url } });
  field(page, 'Credit').props.onChange({ target: { value: '© City of Vienna' } });
  await settle();
  all(page, 'form')[0]!.props.onSubmit({ preventDefault() {} });
  await settle();
  expect(addByUrl).toHaveBeenCalledWith(walks.url, { format: 'auto', credit: '© City of Vienna' });
  expect(field(page, 'Credit').props.value).toBe('');
});

it('keeps what is typed for a layer while somebody looks at the catalog', async () => {
  const { page, show } = open([]);
  await show();
  field(page, 'Layer URL').props.onChange({ target: { value: walks.url } });
  await settle();
  field(page, 'Credit').props.onChange({ target: { value: '© City of Vienna' } });
  await settle();
  all(page, 'button').find((button) => words(button) === 'Catalog')!.props.onClick();
  await settle();
  expect(field(page, 'Layer URL')).toBeUndefined();
  await show();
  expect(['Layer URL', 'Credit'].map((label) => field(page, label).props.value)).toEqual([walks.url, '© City of Vienna']);
});

it('makes no link of an address that would run a script', async () => {
  const { page, show } = open([{ ...walks, attribution: { text: 'Survey', url: 'javascript:alert(1)' } }]);
  await show();
  expect(words(page)).toContain('Survey');
  expect(all(page, 'a')).toEqual([]);
});
