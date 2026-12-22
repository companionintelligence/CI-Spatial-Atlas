import * as Cesium from 'cesium';

const KEPT = new Set(['A', 'B', 'BR', 'DIV', 'EM', 'I', 'IMG', 'P', 'SMALL', 'SPAN', 'STRONG', 'SUB', 'SUP']);
const KEPT_ATTRIBUTES = new Set(['href', 'target', 'src', 'alt', 'title']);

/** Leaves words, links and logos. */
export function plainCredit(element: Element): void {
  // Their text is not for reading.
  for (const node of element.querySelectorAll('style,svg,math,select,textarea')) node.remove();
  for (const node of element.querySelectorAll<HTMLElement>('*')) {
    if (!KEPT.has(node.tagName)) { node.replaceWith(node.textContent ?? ''); continue; }
    // Cesium puts its own logo on the line with this.
    const align = node.style.verticalAlign;
    for (const name of node.getAttributeNames()) if (!KEPT_ATTRIBUTES.has(name)) node.removeAttribute(name);
    if (align) node.style.verticalAlign = align;
  }
}

/**
 * Credits come with the data: a 3D model, a terrain or a tile server names its own source.
 * Cesium takes scripts out of them but leaves styles, classes and forms, and with those a
 * credit can cover the app with a link, or tell its author what is typed into a password field.
 */
export function keepCreditsPlain(): void {
  const { get } = Object.getOwnPropertyDescriptor(Cesium.Credit.prototype, 'element')!;
  const plain = new WeakSet<Element>();
  Object.defineProperty(Cesium.Credit.prototype, 'element', {
    configurable: true,
    get(this: Cesium.Credit) {
      const element = get!.call(this) as Element;
      if (!plain.has(element)) {
        plainCredit(element);
        plain.add(element);
      }
      return element;
    },
  });
}
