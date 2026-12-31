/**
 * Runs a component's effects and handlers without a browser: `renderToStaticMarkup` runs neither.
 * The nodes are plain objects with the few methods that Atlas calls on a ref.
 */
import Reconciler from 'react-reconciler';
import { DefaultEventPriority } from 'react-reconciler/constants';
import { createElement, StrictMode, type ReactElement } from 'react';

export interface Node {
  type: string;
  props: Record<string, any>;
  children: Node[];
  open?: boolean;
  contains(node: unknown): boolean;
  querySelector(type: string): Node | null;
  getBoundingClientRect(): { left: number; width: number; height: number };
  focus(): void;
  /** Of a dialog. */
  showModal(): void;
  close(): void;
}

/** What a test's page answers in place of the plain objects, for each type of node. */
type More = (type: string) => object;
type Page = Node & { more?: More };

function create(type: string, props: Record<string, unknown>): Node {
  const node: Node = {
    type, props, children: [],
    contains: (other) => other === node || node.children.some((child) => child.contains(other)),
    querySelector: (wanted) => all(node, wanted)[0] ?? null,
    getBoundingClientRect: () => ({ left: 0, width: 0, height: 0 }),
    focus() { if (typeof document !== 'undefined') Object.assign(document, { activeElement: node }); },
    showModal() {},
    close() {},
  };
  return node;
}
const append = (parent: Node, child: Node) => { parent.children.push(child); };
const remove = (parent: Node, child: Node) => { parent.children = parent.children.filter((other) => other !== child); };
const insert = (parent: Node, child: Node, before: Node) => {
  remove(parent, child);
  parent.children.splice(parent.children.indexOf(before), 0, child);
};
const nothing = () => {};

const renderer = Reconciler({
  supportsMutation: true, supportsPersistence: false, supportsHydration: false, isPrimaryRenderer: true,
  noTimeout: -1, scheduleTimeout: setTimeout, cancelTimeout: clearTimeout,
  createInstance: (type: string, props: Record<string, unknown>, page: Page) => Object.assign(create(type, props), page.more?.(type)),
  createTextInstance: (text: string) => create('#text', { text }),
  appendInitialChild: append, appendChild: append, appendChildToContainer: append,
  insertBefore: insert, insertInContainerBefore: insert,
  removeChild: remove, removeChildFromContainer: remove,
  clearContainer: (page: Node) => { page.children = []; },
  prepareUpdate: () => true,
  commitUpdate: (node: Node, _payload: unknown, _type: string, _old: unknown, props: Record<string, unknown>) => { node.props = props; },
  commitTextUpdate: (node: Node, _old: string, text: string) => { node.props = { text }; },
  finalizeInitialChildren: () => false, shouldSetTextContent: () => false,
  getRootHostContext: () => null, getChildHostContext: (context: unknown) => context,
  getPublicInstance: (node: Node) => node, prepareForCommit: () => null, resetAfterCommit: nothing,
  getCurrentEventPriority: () => DefaultEventPriority, getInstanceFromNode: () => null,
  hideInstance: nothing, unhideInstance: nothing, hideTextInstance: nothing, unhideTextInstance: nothing,
  preparePortalMount: nothing, beforeActiveInstanceBlur: nothing, afterActiveInstanceBlur: nothing,
  prepareScopeUpdate: nothing, getInstanceFromScope: () => null, detachDeletedInstance: nothing,
} as never);

/** Every node of a type on the page, in order. */
export const all = (node: Node, type: string): Node[] =>
  node.children.flatMap((child) => [...(child.type === type ? [child] : []), ...all(child, type)]);

/** The words on the page. */
export const words = (node: Node): string =>
  node.type === '#text' ? String(node.props.text) : node.children.map(words).filter(Boolean).join(' ');

/** Mounts a component. `unmount` runs its clean-up. */
export function mount(element: ReactElement, more?: More): { page: Node; unmount: () => void } {
  const page: Page = Object.assign(create('page', {}), { more });
  const root = renderer.createContainer(page, 1, null, false, null, '', (error) => { throw error; }, null);
  const show = (what: ReactElement | null) => {
    renderer.flushSync(() => { renderer.updateContainer(what, root, null, null); });
    renderer.flushPassiveEffects();
  };
  show(element);
  return { page, unmount: () => show(null) };
}

/** Clicks a button. As in a browser, React has drawn what comes of it when this returns. */
export const click = (button: Node): void => { renderer.flushSync(() => { button.props.onClick({}); }); };

/** Waits until React has drawn a change. On a busy computer one timer can come before it. */
export async function settle(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => { setTimeout(() => setImmediate(resolve)); });
}

/** Runs a hook alone. As on the development server, where React runs every effect of a new page twice. */
export function use<T>(hook: () => T): { current: () => T; unmount: () => void } {
  let latest: T;
  const { unmount } = mount(createElement(StrictMode, null, createElement(() => { latest = hook(); return null; })));
  return { current: () => latest, unmount };
}
