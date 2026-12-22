import { afterEach, it, expect, vi } from 'vitest';
import { paintPhoto, photoSource } from '../src/renderers/xr/memoryPhoto.js';
import type { AtlasMemory } from '../src/model/atlasModel.js';

const origin = 'http://localhost:5173';
const memory: AtlasMemory = {
  id: 'm', title: 'Stop', whenDate: '', whenTime: '', timeMs: 0, gradient: '', tod: 'day',
};
const controller = () => new AbortController();
const jpeg = () => new Response(new Blob(['test'], { type: 'image/jpeg' }));
const bitmap = () => ({ width: 200, height: 100, close: vi.fn() });

const newMediaUrl = vi.hoisted(() => vi.fn<(url: string) => Promise<string | null>>(async () => null));
vi.mock('../src/memory/freshMedia.js', () => ({ newMediaUrl }));

afterEach(() => vi.unstubAllGlobals());

it('asks once for a new link when a Memory’s has run out', async () => {
  const [old, renewed] = ['https://memory.example/static/a.jpg?old', 'https://memory.example/static/a.jpg?new'];
  newMediaUrl.mockImplementation(async (url) => (url === old ? renewed : null));
  const request = vi.fn(async (url: string) => (url === renewed ? jpeg() : new Response('', { status: 403 })));
  const image = bitmap();
  const paint = vi.fn();
  vi.stubGlobal('fetch', request);
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(image));
  await paintPhoto(old, controller().signal, paint);
  expect(request.mock.calls.map(([url]) => url)).toEqual([old, renewed]);
  expect(paint).toHaveBeenCalledExactlyOnceWith(image);

  // Nor for ever, and not for a person who has gone on to another stop.
  newMediaUrl.mockImplementation(async () => old);
  request.mockClear();
  await paintPhoto(old, controller().signal, paint);
  expect(request).toHaveBeenCalledTimes(2);
  const gone = controller();
  newMediaUrl.mockImplementation(async () => { gone.abort(); return renewed; });
  request.mockClear();
  await paintPhoto(old, gone.signal, paint);
  expect(request).toHaveBeenCalledTimes(1);
  expect(paint).toHaveBeenCalledTimes(1);
  newMediaUrl.mockImplementation(async () => null);
});

it('asks for a new link too when the browser hides the refusal, as it does for a Memory on another site', async () => {
  const [old, renewed] = ['https://memory.example/static/a.jpg?old', 'https://memory.example/static/a.jpg?new'];
  newMediaUrl.mockClear();
  newMediaUrl.mockImplementation(async (url) => (url === old ? renewed : null));
  const request = vi.fn(async (url: string) => {
    if (url === renewed) return jpeg();
    throw new TypeError('Failed to fetch');
  });
  const image = bitmap();
  const paint = vi.fn();
  vi.stubGlobal('fetch', request);
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(image));
  await paintPhoto(old, controller().signal, paint);
  expect(request.mock.calls.map(([url]) => url)).toEqual([old, renewed]);
  expect(paint).toHaveBeenCalledExactlyOnceWith(image);

  // A card that was closed while it loaded has no use for a new link.
  const gone = controller();
  gone.abort();
  newMediaUrl.mockClear();
  await paintPhoto(old, gone.signal, paint);
  expect(newMediaUrl).not.toHaveBeenCalled();
  newMediaUrl.mockImplementation(async () => null);
});

it('prefers an explicit still, preserves signed parameters and accepts packaged demo photos', () => {
  const thumbnailUrl = 'https://media.example.com/photo.jpg?part=1&part=2';
  expect(photoSource({ ...memory, media: { kind: 'video', thumbnailUrl, url: 'https://media.example.com/file.mp4' } }, origin))
    .toBe(thumbnailUrl);
  expect(photoSource({ ...memory, media: { url: '/stories/reykjavik.jpg' } }, origin)).toBe(origin + '/stories/reykjavik.jpg');
});

it('never requests raw videos, missing, unsupported or credential-bearing URLs', () => {
  expect(photoSource(memory, origin)).toBeNull();
  expect(photoSource({ ...memory, media: { kind: 'video', url: 'https://media.example.com/file.mp4' } }, origin)).toBeNull();
  for (const url of ['data:image/png;base64,AAAA', 'javascript:foo', 'ci-memory://file.jpg', 'http://other.example.com/file', 'https://user@media.example.com/file']) {
    expect(photoSource({ ...memory, media: { url } }, origin)).toBeNull();
  }
});

it('decodes one CORS-readable still without cookies or a referrer and closes it after painting', async () => {
  const image = bitmap();
  const request = vi.fn().mockResolvedValue(jpeg());
  const paint = vi.fn();
  vi.stubGlobal('fetch', request);
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(image));
  const { signal } = controller();
  await paintPhoto('/stories/accra.jpg', signal, paint);
  expect(request).toHaveBeenCalledWith('/stories/accra.jpg', {
    signal, mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
  });
  expect(paint).toHaveBeenCalledWith(image);
  expect(image.close).toHaveBeenCalledOnce();
});

it('does not paint a previous stop when the user switches during decoding', async () => {
  const ac = controller();
  const image = bitmap();
  const paint = vi.fn();
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jpeg()));
  vi.stubGlobal('createImageBitmap', async () => {
    ac.abort();
    return image;
  });
  await paintPhoto('/stories/accra.jpg', ac.signal, paint);
  expect(paint).not.toHaveBeenCalled();
  expect(image.close).toHaveBeenCalledOnce();
});

it('keeps the text card for blocked, expired, non-image or oversize responses', async () => {
  const request = vi.fn()
    .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockResolvedValueOnce(new Response('', { status: 403 }))
    .mockResolvedValueOnce(new Response('<html>'))
    .mockResolvedValueOnce(new Response('image', { headers: { 'Content-Type': 'image/jpeg', 'Content-Length': '99999999' } }));
  const paint = vi.fn();
  const decode = vi.fn();
  vi.stubGlobal('fetch', request);
  vi.stubGlobal('createImageBitmap', decode);
  for (let i = 0; i < 4; i++) await paintPhoto('/stories/accra.jpg', controller().signal, paint);
  expect(request).toHaveBeenCalledTimes(4);
  expect(paint).not.toHaveBeenCalled();
  expect(decode).not.toHaveBeenCalled();
});
