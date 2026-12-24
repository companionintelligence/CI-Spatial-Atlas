import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { keepKeyboardPlace } from '../src/ui/keyboardPlace.js';

// The keyboard and a screen reader go on where they were when a panel closes or a row is removed.

class HTMLElement {
  isConnected = true;
  hidden = false;
  constructor(readonly name: string, readonly field = false) {}
  matches() { return this.field; }
  scrolled?: boolean;
  focus(options?: { preventScroll?: boolean }) {
    if (!this.isConnected || this.hidden) return;
    this.scrolled = !options?.preventScroll;
    page.activeElement = this;
    page.tell('focusin', { target: this });
  }
}
class Page {
  body = new HTMLElement('body');
  activeElement = this.body;
  heard = new Map<string, (event: object) => void>();
  addEventListener(type: string, hear: (event: object) => void) { this.heard.set(type, hear); }
  removeEventListener(type: string) { this.heard.delete(type); }
  tell(type: string, event: object = {}) { this.heard.get(type)?.(event); }
}
let page: Page;
let changed: () => void;
let frames: (() => void)[];
let stop: () => void;

/** The browser takes the focus away from what leaves the page. */
function leave(...elements: HTMLElement[]) {
  for (const element of elements) element.isConnected = false;
  if (!page.activeElement.isConnected) page.activeElement = page.body;
  changed();
}
const nextFrame = () => { for (const run of frames.splice(0)) run(); };

beforeEach(() => {
  page = new Page();
  frames = [];
  vi.stubGlobal('document', page);
  vi.stubGlobal('HTMLElement', HTMLElement);
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => frames.push(run));
  vi.stubGlobal('MutationObserver', class {
    constructor(run: () => void) { changed = run; }
    observe() {}
    disconnect() { changed = () => {}; }
  });
  stop = keepKeyboardPlace();
});
afterEach(() => { stop(); vi.unstubAllGlobals(); });

it('goes back to the button that opened the panel', () => {
  const [open, title, cross] = [new HTMLElement('open'), new HTMLElement('title', true), new HTMLElement('cross')];
  for (const element of [open, title, cross]) element.focus();
  leave(title, cross);
  nextFrame();
  expect(page.activeElement.name).toBe('open');
});

it('leaves the space bar and the arrows to the map after a click that closed something', () => {
  const [open, cross] = [new HTMLElement('open'), new HTMLElement('cross')];
  for (const element of [open, cross]) element.focus();
  page.tell('pointerdown', { pointerType: 'mouse' });
  leave(cross);
  nextFrame();
  expect(page.activeElement).toBe(page.body);
  // The arrow opens the card of the next place, and with it the page changes.
  page.tell('keydown');
  changed();
  nextFrame();
  expect(page.activeElement).toBe(page.body);
  // A key on a control is the keyboard again.
  open.focus();
  const row = new HTMLElement('row');
  row.focus();
  page.tell('keydown');
  leave(row);
  nextFrame();
  expect(page.activeElement.name).toBe('open');
});

it('leaves them to the map also after a search that was opened by its key and closed with Escape', () => {
  const [open, cross, field] = [new HTMLElement('open'), new HTMLElement('cross'), new HTMLElement('field', true)];
  page.tell('pointerdown', { pointerType: 'mouse' });
  open.focus();
  page.tell('pointerdown', { pointerType: 'mouse' });
  cross.focus();
  leave(cross);
  nextFrame();
  page.tell('keydown');
  field.focus();
  page.tell('keydown');
  leave(field);
  nextFrame();
  expect(page.activeElement).toBe(page.body);
});

it('does not scroll away from the finger that removed a row', () => {
  const [tab, more] = [new HTMLElement('tab'), new HTMLElement('show more')];
  for (const type of ['touch', 'keys']) {
    [tab.isConnected, more.isConnected] = [true, true];
    for (const element of [tab, more]) element.focus();
    if (type === 'touch') page.tell('pointerdown', { pointerType: 'touch' }); else page.tell('keydown');
    leave(more);
    nextFrame();
    expect([page.activeElement.name, tab.scrolled]).toEqual(['tab', type === 'keys']);
  }
});

it('goes back step by step when one thing is closed after the other', () => {
  const [open, list, row, cross] = ['open', 'list', 'row', 'cross'].map((name) => new HTMLElement(name));
  for (const element of [open!, list!, row!, cross!]) element.focus();
  leave(cross!);
  nextFrame();
  expect(page.activeElement.name).toBe('row');
  leave(row!, list!);
  nextFrame();
  expect(page.activeElement.name).toBe('open');
});

it('goes to the row above when a row is removed, and past a field, which would open the keyboard of a phone', () => {
  const [above, field, bin] = [new HTMLElement('above'), new HTMLElement('field', true), new HTMLElement('bin')];
  for (const element of [above, field, bin]) element.focus();
  leave(bin);
  nextFrame();
  expect(page.activeElement.name).toBe('above');
});

it('passes over what cannot take the focus, such as an entry of a closed menu', () => {
  const [summary, entry, cross] = [new HTMLElement('More'), new HTMLElement('Scrapbook'), new HTMLElement('cross')];
  for (const element of [summary, entry, cross]) element.focus();
  entry.hidden = true;
  leave(cross);
  nextFrame();
  expect(page.activeElement.name).toBe('More');
});

it('leaves the focus where the page has put it', () => {
  const [open, row, card] = [new HTMLElement('open'), new HTMLElement('row'), new HTMLElement('card')];
  open.focus();
  row.focus();
  leave(row);
  card.focus();
  nextFrame();
  expect(page.activeElement.name).toBe('card');
});

it('does nothing for a mouse, or when somebody left the control themselves', () => {
  const [open, cross] = [new HTMLElement('open'), new HTMLElement('cross')];
  open.focus();
  cross.focus();
  page.tell('pointerdown', { pointerType: 'mouse' });
  leave(cross);
  nextFrame();
  expect(page.activeElement).toBe(page.body);

  page.tell('keydown');
  open.focus();
  page.activeElement = page.body;
  changed();
  nextFrame();
  expect(page.activeElement).toBe(page.body);
});

it('does the same for a finger as for the keyboard', () => {
  const [open, cross] = [new HTMLElement('open'), new HTMLElement('cross')];
  open.focus();
  cross.focus();
  page.tell('pointerdown', { pointerType: 'touch' });
  leave(cross);
  nextFrame();
  expect(page.activeElement.name).toBe('open');
});
