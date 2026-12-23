/**
 * Credit lines are HTML, and their text can come from a story or a map server.
 * The stand-in DOM below has only what the rebuild reads and writes.
 */
import { describe, expect, it } from 'vitest';
import { installSafeCredits, MAX_CREDIT_CHARS, rebuildCredit } from '../src/layers/safeCredits.js';

class Node_ {
  childNodes: Node_[] = [];
  attrs: Record<string, string> = {};
  nodeValue: string | null = null;
  constructor(readonly nodeType: number, readonly localName: string) {}
  get ownerDocument() { return doc; }
  appendChild(child: Node_) { this.childNodes.push(child); return child; }
  replaceChildren(...children: Node_[]) { this.childNodes = children; }
  getAttribute(name: string) { return this.attrs[name] ?? null; }
  setAttribute(name: string, value: string) { this.attrs[name] = value; }
}
const t = (text: string) => Object.assign(new Node_(3, '#text'), { nodeValue: text });
const h = (tag: string, attrs: Record<string, string> = {}, ...children: Node_[]) =>
  Object.assign(new Node_(1, tag), { attrs, childNodes: children });
const WEB = 'https://atlas.example/';
const doc = { baseURI: WEB, createElement: (tag: string) => h(tag), createTextNode: t };

const show = (node: Node_): string => node.nodeType === 3 ? node.nodeValue! :
  `<${node.localName}${Object.entries(node.attrs).map(([k, v]) => ` ${k}="${v}"`).join('')}>${node.childNodes.map(show).join('')}</${node.localName}>`;
const rebuilt = (...children: Node_[]) => {
  const root = h('div', {}, ...children);
  rebuildCredit(root as unknown as Element);
  return root.childNodes.map(show).join('');
};

describe('credit lines', () => {
  it('keeps no forms, controls, styles or scripts', () => {
    expect(rebuilt(
      h('style', {}, t('body{display:none}')),
      h('form', { action: 'https://elsewhere.example' }, t('Sign in '), h('input', { type: 'password' }), h('button', {}, t('Go'))),
      h('svg', {}, h('a', {}, t('x'))),
    )).toBe('Sign in ');
  });

  it('keeps text from other tags, and no class, id or style on any of them', () => {
    expect(rebuilt(h('div', { style: 'position:fixed', class: 'atlas-modal' }, h('b', { id: 'x', class: 'y', style: 'z' }, t('Map')))))
      .toBe('<b>Map</b>');
  });

  it('opens web links in a new tab and drops any other address', () => {
    expect(rebuilt(h('a', { href: 'https://osm.org/copyright' }, t('OSM'))))
      .toBe('<a href="https://osm.org/copyright" target="_blank" rel="noopener noreferrer">OSM</a>');
    for (const href of ['javascript:alert(1)', 'data:text/html,x']) {
      expect(rebuilt(h('a', { href }, t('x')))).toBe('<a target="_blank" rel="noopener noreferrer">x</a>');
    }
  });

  it('holds logos to the size of a logo, and keeps only two', () => {
    const logo = () => h('img', { src: 'https://atlas.example/ion.png', width: '4000', style: 'vertical-align: -7px; width: 100vw' });
    const out = rebuilt(logo(), logo(), logo());
    expect(out.match(/<img/g)).toHaveLength(2);
    // Sizes are the stylesheet's, so that the app can give one logo its own.
    expect(out).toContain('style="vertical-align:-7px"');
    expect(out).not.toMatch(/width="4000"|100vw/);
    expect(rebuilt(h('img', { src: 'data:image/png;base64,AAAA' }))).toContain('src="data:image/png;base64,AAAA"');
    expect(rebuilt(h('img', { src: 'data:text/html,x' }))).toBe('');
  });

  it('names a logo from its title when it has no alt text', () => {
    expect(rebuilt(h('img', { src: 'https://atlas.example/ion.png', title: 'Cesium ion' }))).toContain('alt="Cesium ion"');
  });

  it.each(['tauri://localhost/', 'capacitor://localhost/'])('keeps the app\'s own logo and pages under %s', (base) => {
    doc.baseURI = base;
    try {
      const out = rebuilt(h('a', { href: '/map-credits.html' }, h('img', { src: '/cesium/ion.png' })));
      expect(out).toContain(`href="${base}map-credits.html"`);
      expect(out).toContain(`src="${base}cesium/ion.png"`);
      expect(rebuilt(h('a', { href: 'file:///etc/passwd' }, t('x')))).not.toContain('href');
    } finally {
      doc.baseURI = WEB;
    }
  });

  it('flattens markup nested or repeated past anything a credit needs', () => {
    let deep: Node_ = t('end');
    for (let i = 0; i < 200; i++) deep = h('sup', {}, deep);
    const nested = rebuilt(deep);
    expect(nested.match(/<sup>/g)).toHaveLength(6);
    expect(nested).toContain('end');
    expect(rebuilt(...Array.from({ length: 500 }, () => h('b'))).match(/<b>/g)).toHaveLength(40);
  });

  it('stops a long credit from filling the screen', () => {
    const out = rebuilt(t('a'.repeat(5000)), h('b', {}, t('more')), ...Array.from({ length: 50 }, () => h('br')));
    expect(out.match(/a/g)).toHaveLength(MAX_CREDIT_CHARS);
    expect(out).not.toContain('more');
    expect(out.match(/<br>/g)).toHaveLength(3);
  });

  it('rebuilds each credit element once, however often it is read or installed', () => {
    let reads = 0;
    const element = h('div', {}, h('form', {}, t('Credit')));
    class Credit { get element() { reads += 1; return element; } }
    installSafeCredits(Credit as never);
    installSafeCredits(Credit as never);
    const credit = new Credit();
    expect((credit.element as unknown as Node_).childNodes.map(show).join('')).toBe('Credit');
    element.childNodes.push(t(' later'));
    expect((credit.element as unknown as Node_).childNodes).toHaveLength(2);
    expect(reads).toBe(2);
  });
});
