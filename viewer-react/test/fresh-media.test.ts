import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MemorySource } from '../src/memory/client.js';

const approved = vi.hoisted(() => vi.fn());
vi.mock('../src/auth/historyGrant.js', () => ({ approvedHistoryMemory: approved }));

const MEMORY = 'https://memory.example.test';
const connected: MemorySource = { url: MEMORY + '/api', token: 'login' };
const path = (n: number) => `/companion/00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const link = (n: number, signature = 'old') => `${MEMORY}/static${path(n)}?X-Amz-Expires=300&X-Amz-Signature=${signature}`;

class Media extends EventTarget {
  constructor(public src: string) { super(); }
}
class Img extends Media {}
class Video extends Media {
  poster = '';
  currentTime = 0;
  paused = true;
  play = vi.fn(async () => { this.paused = false; });
}

/** What the page's one listener does with an element that failed. */
let fail: (element: EventTarget) => { stopped: boolean };
/** The `urls` of every request, and the token it carried. */
let asked: { urls: string[]; token: string | null }[];
let signature: string;
let answer: (urls: string[]) => Response;

async function connect(memory: MemorySource = connected) {
  vi.resetModules();
  const listen = vi.fn();
  vi.stubGlobal('document', { addEventListener: listen });
  const fresh = await import('../src/memory/freshMedia.js');
  fresh.keepMediaFresh(memory);
  fresh.keepMediaFresh(memory);
  expect(listen).toHaveBeenCalledExactlyOnceWith('error', expect.any(Function), true);
  const heard = listen.mock.calls[0]![1] as (event: Event) => void;
  fail = (element) => {
    const event = { target: element, stopped: false, stopImmediatePropagation() { this.stopped = true; } };
    heard(event as unknown as Event);
    return event;
  };
  // An event sent to the element goes past the page's listener first.
  Media.prototype.dispatchEvent = function dispatch(event: Event) {
    let stopped = false;
    Object.defineProperty(event, 'target', { value: this, configurable: true });
    event.stopImmediatePropagation = () => { stopped = true; };
    if (event.type === 'error') heard(event);
    return stopped || EventTarget.prototype.dispatchEvent.call(this, event);
  };
  return fresh;
}

const settle = (ms = 60) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('HTMLImageElement', Img);
  vi.stubGlobal('HTMLVideoElement', Video);
  asked = [];
  signature = 'new';
  answer = (urls) => Response.json({ data: { refreshMediaUrls: urls.map((url) => `${url}?X-Amz-Expires=300&X-Amz-Signature=${signature}`) } });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe(MEMORY + '/api/graphql');
    const { urls } = (JSON.parse(String(init.body)) as { variables: { urls: string[] } }).variables;
    asked.push({ urls, token: new Headers(init.headers).get('authorization') });
    return answer(urls);
  }));
});

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); approved.mockReset(); });

describe('a private photo whose link has run out', () => {
  it('gets a new link before the component hears of it', async () => {
    await connect();
    const photo = new Img(link(1));
    const broken = vi.fn();
    photo.addEventListener('error', broken);

    expect(fail(photo).stopped).toBe(true);
    await settle();

    expect(photo.src).toBe(link(1, 'new'));
    expect(broken).not.toHaveBeenCalled();
    // The old signature stays here. Memory needs only the file's place.
    expect(asked).toEqual([{ urls: [path(1)], token: 'Bearer login' }]);
  });

  it('asks once for a whole gallery, at most a hundred at a time', async () => {
    await connect();
    const photos = Array.from({ length: 130 }, (_, n) => new Img(link(n)));
    photos.forEach(fail);
    fail(new Img(link(7)));
    await settle();

    expect(asked.map(({ urls }) => urls.length)).toEqual([100, 30]);
    expect(photos.map(({ src }) => src)).toEqual(photos.map((_, n) => link(n, 'new')));
  });

  it('uses the same new link for four minutes, then asks again', async () => {
    await connect();
    fail(new Img(link(1)));
    await settle();
    const again = new Img(link(1));
    fail(again);
    await settle();
    expect(again.src).toBe(link(1, 'new'));
    expect(asked).toHaveLength(1);

    signature = 'newer';
    await settle(5 * 60_000);
    fail(again);
    await settle();
    expect(again.src).toBe(link(1, 'newer'));
    expect(asked).toHaveLength(2);
  });

  it('tells the component when the file itself is broken', async () => {
    await connect();
    const photo = new Img(link(1));
    const broken = vi.fn();
    photo.addEventListener('error', broken);
    fail(photo);
    await settle();
    fail(photo);
    await settle();
    expect(broken).toHaveBeenCalledOnce();
    expect(asked).toHaveLength(1);
  });

  it('tells the component when Memory has no such file, or cannot be reached, and then asks again', async () => {
    await connect();
    const photo = new Img(link(1));
    const broken = vi.fn();
    photo.addEventListener('error', broken);
    answer = (urls) => Response.json({ data: { refreshMediaUrls: urls.map(() => null) } });
    fail(photo);
    await settle();
    expect(broken).toHaveBeenCalledOnce();

    const other = new Img(link(2));
    answer = () => { throw new TypeError('Failed to fetch'); };
    fail(other);
    await settle();
    expect(other.src).toBe(link(2));
    answer = (urls) => Response.json({ data: { refreshMediaUrls: urls.map((url) => `${url}?X-Amz-Expires=300&X-Amz-Signature=new`) } });
    fail(other);
    await settle();
    expect(other.src).toBe(link(2, 'new'));
  });

  it('leaves an element alone that shows something else by then', async () => {
    await connect();
    const photo = new Img(link(1));
    fail(photo);
    photo.src = link(2);
    await settle();
    expect(photo.src).toBe(link(2));
  });

  it.each([
    ['a map picture', 'https://tiles.maps.eox.at/wmts/1/2/3.jpg'],
    ['another server', link(1).replace('memory.example', 'elsewhere.example')],
    ['a server that only begins the same', link(1).replace('.test', '.test.elsewhere.test')],
    ['a link without a signature', `${MEMORY}/static${path(1)}`],
    ['no picture', ''],
  ])('does not ask for %s', async (_, src) => {
    await connect();
    expect(fail(new Img(src)).stopped).toBe(false);
    await settle();
    expect(asked).toEqual([]);
  });
});

describe('a video whose link runs out', () => {
  it('goes on where it was, and gets its still back too', async () => {
    await connect();
    const video = new Video(link(1));
    Object.assign(video, { poster: link(2), currentTime: 42, paused: false });
    fail(video);
    await settle();
    expect(video.src).toBe(link(1, 'new'));
    expect(video.play).toHaveBeenCalledOnce();
    video.currentTime = 0; // As a new `src` leaves it.
    video.dispatchEvent(new Event('loadedmetadata'));
    expect(video.currentTime).toBe(42);
    await settle();
    expect(video.poster).toBe(link(2, 'new'));
  });

  it('stays paused when it was paused', async () => {
    await connect();
    const video = new Video(link(1));
    fail(video);
    await settle();
    expect(video.src).toBe(link(1, 'new'));
    expect(video.play).not.toHaveBeenCalled();
  });
});

describe('a Memory approved in Companion', () => {
  const memory: MemorySource = { url: MEMORY + '/api', token: 'approved', historyScope: true };

  it('may ask, with nothing but its own token', async () => {
    await connect(memory);
    const photo = new Img(link(1));
    fail(photo);
    await settle();
    expect(photo.src).toBe(link(1, 'new'));
    expect(asked).toEqual([{ urls: [path(1)], token: 'Bearer approved' }]);
    expect(approved).not.toHaveBeenCalled();
  });

  it('gets a new token when the old one has run out', async () => {
    approved.mockResolvedValue({ ...memory, token: 'renewed' });
    await connect(memory);
    const good = answer;
    answer = (urls) => (asked.length === 1 ? new Response('', { status: 401 }) : good(urls));
    const photo = new Img(link(1));
    fail(photo);
    await settle();
    expect(photo.src).toBe(link(1, 'new'));
    expect(asked.map(({ token }) => token)).toEqual(['Bearer approved', 'Bearer renewed']);
  });
});
