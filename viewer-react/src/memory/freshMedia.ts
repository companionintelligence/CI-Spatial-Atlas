/**
 * New links for private photos and videos.
 *
 * A Memory signs each link for five minutes, and Atlas gets them all when it opens. So an `<img>` or
 * a `<video>` that fails on such a link asks for a new one and tries again. This listens on the
 * document, before the element's own `onError`, so a component hears only of a file that really
 * cannot be shown.
 */
import { gatewayMediaPath, REFRESH_MEDIA_QUERY } from '@companion-atlas/story';
import { approvedHistoryMemory } from '../auth/historyGrant.js';
import { memoryGraphQL, memoryOrigin, type MemorySource } from './client.js';

/** The most links Memory signs in one request. */
const MOST = 100;
/** A gallery fails all at once, and one request can serve it. */
const GATHER_MS = 50;
/** A little less than the five minutes a link is good for. */
const GOOD_FOR_MS = 4 * 60_000;

type Media = HTMLImageElement | HTMLVideoElement;

let source: MemorySource | null = null;
let batch: { paths: Set<string>; links: Promise<Map<string, string>> } | null = null;
/** New links by path. One that fails while it is still good is broken for another reason. */
const known = new Map<string, { link: Promise<string | null>; until: number }>();
/** Errors sent on to the element's own `onError`. */
const passed = new WeakSet<Event>();

/** The address as an element's `src` gives it back. */
function absolute(url: string): string | null {
  try { return new URL(url, globalThis.location?.href).href; }
  catch { return null; }
}

/** `/bucket/file` of a signed link to the connected Memory, else null. */
function signedPath(url: string): string | null {
  const [address = '', query = ''] = (absolute(url) ?? '').split('?');
  const start = source && absolute(memoryOrigin(source) + '/static');
  return start && address.startsWith(start + '/') && new URLSearchParams(query).has('X-Amz-Signature')
    ? address.slice(start.length) : null;
}

/** The private story export may only copy photos from this connection. */
export function isConnectedMemoryPhoto(url: string): boolean {
  return !!signedPath(url);
}

async function sign(paths: string[]): Promise<Map<string, string>> {
  const links = new Map<string, string>();
  for (let at = 0; source && at < paths.length; at += MOST) {
    const urls = paths.slice(at, at + MOST);
    const ask = (memory: MemorySource) =>
      memoryGraphQL<{ refreshMediaUrls?: (string | null)[] }>(memory, REFRESH_MEDIA_QUERY, { urls });
    const answer = await ask(source).catch(async (error: unknown) => {
      // An approval outlasts its token, so this may only need a new one.
      if (!source?.historyScope) throw error;
      source = await approvedHistoryMemory();
      return ask(source);
    });
    const origin = memoryOrigin(source);
    answer?.refreshMediaUrls?.forEach((path, i) => {
      const link = path && absolute(origin + gatewayMediaPath(path));
      if (link) links.set(urls[i]!, link);
    });
  }
  return links;
}

function inNextRequest(path: string): Promise<string | null> {
  if (!batch) {
    const paths = new Set<string>();
    batch = {
      paths,
      links: new Promise((resolve) => setTimeout(resolve, GATHER_MS)).then(() => {
        batch = null;
        return sign([...paths]);
      }),
    };
  }
  batch.paths.add(path);
  return batch.links.then((links) => links.get(path) ?? null);
}

/** A link that works in place of one that failed, or null when a new one would not help. */
export async function newMediaUrl(failed: string): Promise<string | null> {
  const path = signedPath(failed);
  if (!path) return null;
  let entry = known.get(path);
  if (!entry || entry.until < Date.now()) {
    const asked = { link: inNextRequest(path), until: Infinity };
    known.set(path, asked);
    asked.link.then(() => { asked.until = Date.now() + GOOD_FOR_MS; }, () => { known.delete(path); });
    entry = asked;
  }
  const link = await entry.link.catch(() => null);
  return link === absolute(failed) ? null : link;
}

function showInstead(element: Media, link: string): void {
  if (element instanceof HTMLImageElement) { element.src = link; return; }
  const { currentTime, paused, poster } = element;
  element.src = link;
  element.addEventListener('loadedmetadata', () => { element.currentTime = currentTime; }, { once: true });
  if (!paused) void element.play().catch(() => undefined);
  // A still that fails here fires no event of its own.
  void newMediaUrl(poster).then((still) => { if (still && element.poster === poster) element.poster = still; });
}

function retry(event: Event): void {
  const element = event.target;
  if (passed.has(event) || !(element instanceof HTMLImageElement || element instanceof HTMLVideoElement)) return;
  const failed = element.src;
  if (!signedPath(failed)) return;
  event.stopImmediatePropagation();
  void newMediaUrl(failed).then((link) => {
    // It may show another picture by now.
    if (element.src !== failed) return;
    if (link) { showInstead(element, link); return; }
    const error = new Event('error');
    passed.add(error);
    element.dispatchEvent(error);
  });
}

/** Say which Memory the pictures on screen come from. */
export function keepMediaFresh(memory: MemorySource): void {
  if (!source && typeof document !== 'undefined') document.addEventListener('error', retry, true);
  source = memory;
}
