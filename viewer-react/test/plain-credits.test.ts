/**
 * A credit comes from whoever made the layer, the model or the terrain. Cesium draws it as HTML,
 * so everything that is not words, a link or a logo has to go.
 */
import { expect, it } from 'vitest';
import * as Cesium from 'cesium';
import { keepCreditsPlain, plainCredit } from '../src/renderers/plainCredits.js';

/** As much of an element as `plainCredit` uses. */
class Fake {
  style = { verticalAlign: '' };
  parent?: Fake;
  constructor(public tagName: string, public attributes: Record<string, string>, public children: (Fake | string)[]) {
    for (const child of children) if (child instanceof Fake) child.parent = this;
    if (attributes.style?.startsWith('vertical-align:')) this.style.verticalAlign = attributes.style.slice(15).trim();
  }
  get textContent(): string {
    return this.children.map((child) => (typeof child === 'string' ? child : child.textContent)).join('');
  }
  querySelectorAll(selector: string): Fake[] {
    const inside = this.children.filter((child): child is Fake => child instanceof Fake);
    return inside.flatMap((child) => [
      ...(selector === '*' || selector.split(',').includes(child.tagName.toLowerCase()) ? [child] : []),
      ...child.querySelectorAll(selector),
    ]);
  }
  getAttributeNames() { return Object.keys(this.attributes); }
  removeAttribute(name: string) { delete this.attributes[name]; }
  remove() { this.replaceWith(); }
  replaceWith(...nodes: string[]) { this.parent!.children.splice(this.parent!.children.indexOf(this), 1, ...nodes); }
  get html(): string {
    const attributes = Object.entries(this.attributes).map(([name, value]) => ` ${name}="${value}"`).join('');
    const style = this.style.verticalAlign ? ` style="vertical-align: ${this.style.verticalAlign}"` : '';
    return `<${this.tagName.toLowerCase()}${attributes}${style}>${this.inside}`;
  }
  get inside(): string { return this.children.map((child) => (typeof child === 'string' ? child : child.html)).join(''); }
}
const el = (tag: string, attributes: Record<string, string> = {}, ...children: (Fake | string)[]) =>
  new Fake(tag.toUpperCase(), attributes, children);
const cleaned = (...children: (Fake | string)[]) => {
  const credit = el('div', { class: 'cesium-credit-wrapper' }, ...children);
  plainCredit(credit as unknown as Element);
  return credit.inside;
};

it('takes away what could cover the app or read a field', () => {
  expect(cleaned(
    el('style', {}, 'input[value^=a] { background: url(https://sharer.example/a) }'),
    el('a', { href: 'https://sharer.example/', class: 'atlas-boot', id: 'x', style: 'position:fixed;inset:0' }, 'A map'),
    el('form', { action: 'https://sharer.example/' }, el('input', { type: 'password' }), el('button', {}, 'Sign in')),
  )).toBe('<a href="https://sharer.example/">A mapSign in');
});

it('keeps words, links and a logo on its line', () => {
  expect(cleaned(
    el('a', { href: 'https://cesium.com/', target: '_blank' }, el('img', { src: 'ion.png', title: 'Cesium ion', style: 'vertical-align: -5px' })),
    el('font', { color: 'red' }, '© ', el('b', {}, 'Survey')),
  )).toBe('<a href="https://cesium.com/" target="_blank"><img src="ion.png" title="Cesium ion" style="vertical-align: -5px">© Survey');
});

it('cleans every credit that Cesium draws, once', () => {
  const { prototype } = Cesium.Credit;
  const before = Object.getOwnPropertyDescriptor(prototype, 'element')!;
  const drawn = el('div', {}, el('p', { style: 'position:fixed' }, '© Survey'));
  try {
    // Cesium makes the element with a real document and keeps it.
    Object.defineProperty(prototype, 'element', { configurable: true, get: () => drawn });
    keepCreditsPlain();
    const credit = new Cesium.Credit('© Survey');
    expect(credit.element).toBe(drawn);
    expect(drawn.inside).toBe('<p>© Survey');
    // A link that Cesium changes afterwards stays as it is.
    drawn.children.push(el('p', { class: 'added-later' }));
    expect((credit.element as unknown as Fake).inside).toBe('<p>© Survey<p class="added-later">');
  } finally {
    Object.defineProperty(prototype, 'element', before);
  }
});
