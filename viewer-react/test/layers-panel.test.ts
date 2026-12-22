/** What the Layers tab says about a layer, and what it sends when somebody adds one. */
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { AtlasLayer, LayerControl } from '../src/layers/index.js';
import { MapLayers } from '../src/ui/MapLayers.js';
import { all, mount, words, type Node } from './mount.js';

afterEach(() => vi.unstubAllGlobals());

const walks: AtlasLayer = {
  id: 'walks', name: 'Walks', format: 'geojson', url: 'https://example.test/walks.geojson',
  visible: true, opacity: 1, order: 0,
};

function open(layers: AtlasLayer[], failed: string[] = []) {
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', new EventTarget());
  const none = () => {};
  const addByUrl = vi.fn(async () => ({ ok: true as const, layer: walks, warnings: [], sniffed: true }));
  const { page } = mount(createElement(MapLayers, {
    open: true, basemap: 'imagery', sunLighting: false, buildings: false, buildingsAvailable: false,
    onBasemap: none, onToggleSun: none, onToggleBuildings: none, onToggle: none, onClose: none,
    layers: { layers, stack: layers, count: layers.length, outsideWindow: [], timeMs: null, busy: false, addByUrl } as unknown as LayerControl,
    failedLayers: new Set(failed),
  }));
  const settle = () => new Promise((resolve) => { setTimeout(resolve); });
  const tab = all(page, 'button').find((button) => button.props.role === 'tab' && words(button).startsWith('Layers'))!;
  return { page, addByUrl, settle, show: async () => { tab.props.onClick(); await settle(); } };
}
const field = (page: Node, label: string) => all(page, 'input').find((input) => input.props['aria-label'] === label)!;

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

it('sends the credit along with a new layer', async () => {
  const { page, addByUrl, settle, show } = open([]);
  await show();
  field(page, 'Layer URL').props.onChange({ target: { value: walks.url } });
  field(page, 'Credit').props.onChange({ target: { value: '© City of Vienna' } });
  await settle();
  all(page, 'form')[0]!.props.onSubmit({ preventDefault() {} });
  await settle();
  expect(addByUrl).toHaveBeenCalledWith(walks.url, { format: 'auto', credit: '© City of Vienna' });
  expect(field(page, 'Credit').props.value).toBe('');
});

it('makes no link of an address that would run a script', async () => {
  const { page, show } = open([{ ...walks, attribution: { text: 'Survey', url: 'javascript:alert(1)' } }]);
  await show();
  expect(words(page)).toContain('Survey');
  expect(all(page, 'a')).toEqual([]);
});
