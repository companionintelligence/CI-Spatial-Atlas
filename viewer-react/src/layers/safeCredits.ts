/**
 * A credit line is a little text, a few links and a logo. Cesium draws it as
 * HTML, and its text can come from a layer, a tileset or a map server, so every
 * credit element is rebuilt from just those things before it reaches the page.
 *
 * The patch is on `Cesium.Credit` itself, so it covers the credits Cesium creates
 * from a server's metadata as well as the ones Atlas passes in. How large a logo
 * or the whole credit box may be is set in theme/clarity.css.
 */
import * as Cesium from 'cesium';

const KEEP = new Set(['a', 'b', 'br', 'em', 'i', 'img', 'small', 'span', 'strong', 'sub', 'sup', 'u']);
/** Removed along with what is inside. Any other tag is replaced by its contents. */
const DROP = new Set([
  'audio', 'base', 'button', 'canvas', 'dialog', 'embed', 'frame', 'iframe', 'input', 'link', 'math',
  'meta', 'noscript', 'object', 'option', 'script', 'select', 'style', 'svg', 'template', 'textarea', 'video',
]);

/** Well past any real attribution line, and short of a page of text. */
export const MAX_CREDIT_CHARS = 600;
const MAX_IMAGES = 2;
const MAX_BREAKS = 3;
const MAX_ELEMENTS = 40;
const MAX_DEPTH = 6;

function webAddress(value: string | null, base: string, images = false): string | null {
  if (!value) return null;
  try {
    const url = new URL(value, base);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.href;
    // The desktop and iOS shells serve the app, Cesium's logo included, from a
    // scheme of their own.
    const own = new URL(base);
    if (url.host && url.protocol === own.protocol && url.host === own.host) return url.href;
    return images && url.protocol === 'data:' && /^data:image\//i.test(url.href) ? url.href : null;
  } catch {
    return null;
  }
}

/** Replace `root`'s contents with a copy holding only text, links and small logos. */
export function rebuildCredit(root: Element): void {
  const doc = root.ownerDocument;
  const base = doc.baseURI;
  let chars = MAX_CREDIT_CHARS;
  let images = MAX_IMAGES;
  let breaks = MAX_BREAKS;
  let elements = MAX_ELEMENTS;

  const copy = (from: Node, into: Node, depth: number): void => {
    for (const node of Array.from(from.childNodes)) {
      if (node.nodeType === 3) {
        const text = (node.nodeValue ?? '').slice(0, chars);
        chars -= text.length;
        if (text) into.appendChild(doc.createTextNode(text));
        continue;
      }
      if (node.nodeType !== 1) continue;
      const element = node as Element;
      const tag = element.localName;
      if (DROP.has(tag)) continue;
      if (!KEEP.has(tag) || depth >= MAX_DEPTH || elements <= 0) { copy(element, into, depth); continue; }
      if (tag === 'br' && breaks-- <= 0) continue;
      elements -= 1;
      const next = doc.createElement(tag);
      const title = element.getAttribute('title');
      if (title) next.setAttribute('title', title.slice(0, 200));
      if (tag === 'a') {
        const href = webAddress(element.getAttribute('href'), base);
        if (href) next.setAttribute('href', href);
        next.setAttribute('target', '_blank');
        next.setAttribute('rel', 'noopener noreferrer');
      }
      if (tag === 'img') {
        const src = webAddress(element.getAttribute('src'), base, true);
        if (!src || images-- <= 0) continue;
        next.setAttribute('src', src);
        next.setAttribute('alt', (element.getAttribute('alt') ?? title ?? '').slice(0, 200));
        // The one authored style kept: Cesium uses it to sit its logo on the text.
        const align = /vertical-align:\s*(-?\d{1,2}px|middle|bottom|top|baseline)/i.exec(element.getAttribute('style') ?? '')?.[1];
        if (align) next.setAttribute('style', `vertical-align:${align}`);
      }
      copy(element, next, depth + 1);
      into.appendChild(next);
    }
  };

  const clean = doc.createElement('span');
  copy(root, clean, 0);
  root.replaceChildren(...Array.from(clean.childNodes));
}

const installed = new WeakSet<object>();

/** Route every `Credit.element` through `rebuildCredit`. Safe to call again. */
export function installSafeCredits(credit: typeof Cesium.Credit = Cesium.Credit): void {
  const prototype = credit?.prototype;
  if (!prototype || installed.has(prototype)) return;
  const original = Object.getOwnPropertyDescriptor(prototype, 'element')?.get;
  if (!original) return;
  installed.add(prototype);
  const rebuilt = new WeakSet<Element>();
  Object.defineProperty(prototype, 'element', {
    configurable: true,
    get(this: Cesium.Credit) {
      const element = original.call(this) as HTMLElement;
      if (!rebuilt.has(element)) {
        rebuildCredit(element);
        rebuilt.add(element);
      }
      return element;
    },
  });
}
