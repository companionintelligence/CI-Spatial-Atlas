/**
 * Android shows its file picker over the app, and the page counts as hidden meanwhile. A private comparison of two visits
 * clears itself on a hidden page, but not while somebody chooses a file for it. The page here is as much of one as it uses.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountExplorer, mountFileReview } from '../src/spatial/explorer.js';
import type { Comparison, Visit } from '../src/spatial/review.js';

const id = (digit: string) => digit.repeat(32);
const visit = (earlier: boolean): Visit => ({
  placeId: id('1'), placeName: 'Workshop', roomId: id('2'), roomName: 'Storage', visitId: earlier ? id('a') : id('b'), revision: 2,
  observedAt: earlier ? '2026-12-21T10:00:00Z' : '2026-12-25T10:00:00Z', frameId: id('3'), aligned: true,
  objects: [{ objectId: id('4'), label: 'Drill', confirmed: true, positionM: [earlier ? 0 : 2, 1, 2], accuracyM: 0.1, evidenceId: null,
    earth: { lat: 0, lng: 0, accuracyM: 5, approximate: false } }],
});
vi.mock('../src/spatial/review.js', async (original) => ({
  ...await original<object>(),
  openReview: async () => ({ host: 'memory.example.com', compare: async (): Promise<Comparison> => ({
    before: visit(true), after: visit(false), changes: [{ objectId: id('4'), label: 'Drill', distanceM: 2, status: 'moved' }],
  }) }),
}));

type Listener = (event: { type: string; target: Element }) => void;
class Element {
  childNodes: (Element | string)[] = [];
  parent?: Element;
  style = {};
  hidden = false;
  files: File[] = [];
  value = '';
  [property: string]: unknown;
  private hears = new Map<string, Set<Listener>>();
  constructor(readonly tag: string) {}
  addEventListener(type: string, listener: Listener) { this.hears.set(type, (this.hears.get(type) ?? new Set()).add(listener)); }
  removeEventListener(type: string, listener: Listener) { this.hears.get(type)?.delete(listener); }
  append(...nodes: (Element | string)[]) {
    for (const node of nodes) if (typeof node !== 'string') node.parent = this;
    this.childNodes.push(...nodes);
  }
  replaceChildren(...nodes: (Element | string)[]) { this.childNodes = []; this.append(...nodes); }
  setAttribute() {}
  querySelector() { return null; }
  get all(): Element[] { return this.childNodes.flatMap((node) => (typeof node === 'string' ? [] : [node, ...node.all])); }
  get textContent(): string { return this.childNodes.map((node) => (typeof node === 'string' ? node : node.hidden ? '' : node.textContent)).join(' '); }
  set textContent(text: string) { this.replaceChildren(text); }
  /** What a browser does with a click or a choice: whoever listens above hears of it first. */
  fire(type: string) {
    const above: Element[] = [];
    for (let node = this.parent; node; node = node.parent) above.unshift(node);
    for (const node of [...above, this]) node.hears.get(type)?.forEach((listener) => listener({ type, target: this }));
    (this[`on${type}`] as (() => void) | undefined)?.();
  }
}

let page: EventTarget & { hidden: boolean };
let root: Element;
const hide = (hidden: boolean) => { page.hidden = hidden; page.dispatchEvent(new Event('visibilitychange')); };
/** The file field that shows now, by the words beside it. */
const field = (label: string) => root.all.find(({ tag, textContent }) => tag === 'label' && textContent.includes(label))!.all[0]!;
const choose = (label: string, name: string, content: object) => {
  const input = field(label);
  input.files = [new File([JSON.stringify(content)], name)];
  input.fire('change');
};
const press = (name: string) => root.all.find(({ tag, textContent }) => tag === 'button' && textContent === name)!.fire('click');
const says = (words: string) => vi.waitFor(() => expect(root.textContent).toContain(words), 2000);
const quiet = () => new Promise((resolve) => { setImmediate(() => setImmediate(resolve)); });

const VISITS = { schema: 'companion.visits.v1', visits: [visit(true), visit(false)] };
const LAYER = { type: 'FeatureCollection', attribution: 'City of Example', features: [
  { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [0, 0] } },
] };
const map = { showMap: async () => {}, mapLabel: 'Show on globe', mapNote: '' };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  page = Object.assign(new EventTarget(), { hidden: false, createElement: (tag: string) => new Element(tag) });
  vi.stubGlobal('document', page);
  vi.stubGlobal('window', new EventTarget());
  root = new Element('div');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const views: [string, () => Promise<() => void>][] = [
  ['a file', async () => {
    const close = mountFileReview(root as never, map, () => () => true);
    choose('Reviewed visits file', 'visits.json', VISITS);
    return close;
  }],
  ['Memory', async () => mountExplorer(root as never, {
    ...map, peer: 'Compass', linked: { before: id('a'), after: id('b') },
    identity: async () => ({ api: 'https://memory.example.com/api', bearer: 'test-only', current: () => true }),
  })],
];
describe.each(views)('two visits from %s', (_, open) => {
  let close: () => void;
  beforeEach(async () => {
    close = await open();
    await says('Position gap');
  });
  afterEach(() => close());

  it('take a map layer that is chosen in a picker over the app', async () => {
    field('Local GeoJSON file').fire('click');
    hide(true);
    vi.advanceTimersByTime(20_000);
    choose('Local GeoJSON file', 'parks.geojson', LAYER);
    hide(false);
    press('Show public layer');
    await says('Public map layer · On');
    expect(root.textContent).toContain('Position gap');

    // From here on, hiding the page clears them as ever.
    hide(true);
    expect(root.textContent).not.toContain('Position gap');
  });

  it('are gone when the page is hidden after the picker was closed', async () => {
    field('Local GeoJSON file').fire('click');
    field('Local GeoJSON file').fire('cancel');
    hide(true);
    expect(root.textContent).not.toContain('Position gap');
  });

  it('are gone when nobody comes back from the picker within a minute', async () => {
    field('Local GeoJSON file').fire('click');
    hide(true);
    expect(root.textContent).toContain('Position gap');
    vi.advanceTimersByTime(62_000);
    expect(root.textContent).not.toContain('Position gap');
  });

  it.each([
    ['', () => {}], [', even with a file for them', () => choose('Local GeoJSON file', 'parks.geojson', LAYER)],
  ])('are gone when a phone had stopped the page for longer than that%s', async (_, comeBack) => {
    field('Local GeoJSON file').fire('click');
    hide(true);
    vi.setSystemTime(Date.now() + 61_000);
    comeBack();
    hide(false);
    expect(root.textContent).not.toContain('Position gap');
  });
});

it.each([
  ['at once', 0], ['after a long look for it', 90_000],
])('opens visits from a file that comes %s, while the page still counts as hidden', async (_, ms) => {
  const close = mountFileReview(root as never, map, () => () => true);
  field('Reviewed visits file').fire('click');
  hide(true);
  vi.advanceTimersByTime(ms);
  choose('Reviewed visits file', 'visits.json', VISITS);
  await quiet();
  hide(false);
  await says('Position gap');

  // And no longer than before, once somebody leaves.
  hide(true);
  expect(root.textContent).not.toContain('Position gap');
  close();
});

it('leaves no visits on a page that does not show again after the choice', async () => {
  const close = mountFileReview(root as never, map, () => () => true);
  field('Reviewed visits file').fire('click');
  hide(true);
  vi.advanceTimersByTime(90_000);
  choose('Reviewed visits file', 'visits.json', VISITS);
  await says('Position gap');
  vi.advanceTimersByTime(10_000);
  expect(root.textContent).not.toContain('Position gap');
  close();
});

/** The fields for a visits file and for a map layer beside the two visits. */
async function accepted() {
  const close = mountFileReview(root as never, map, () => () => true);
  const visits = field('Reviewed visits file').accept;
  choose('Reviewed visits file', 'visits.json', VISITS);
  await says('Position gap');
  const layer = field('Local GeoJSON file').accept;
  close();
  return { visits, layer };
}

it('offers every file on Android, which greys out a .geojson file when the field names types', async () => {
  vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'android' });
  expect(await accepted()).toEqual({ visits: undefined, layer: undefined });
});

it('offers only the files that fit everywhere else', async () => {
  const list = { visits: '.json,application/json', layer: '.geojson,.json,application/geo+json,application/json' };
  expect(await accepted()).toEqual(list);
  vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'ios' });
  expect(await accepted()).toEqual(list);
});
