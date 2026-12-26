import { afterEach, expect, it, vi } from 'vitest';
import type { AtlasMemory } from '../src/model/atlasModel.js';
import { describePhoto, photoEngine } from '../src/scrapbook/photoCaption.js';
import { photoDrafts } from '../src/scrapbook/storyPhotos.js';

const photo: AtlasMemory = {
  id: 'photo', title: 'The bridge', timeMs: 10000, gradient: '',
  whenDate: 'Mar 5, 2026', whenTime: '9:09 AM', tod: 'day',
  media: { kind: 'image', url: 'https://example.org/image.jpg?private' },
};
const signal = () => new AbortController().signal;
afterEach(() => vi.unstubAllGlobals());

function mockImage() {
  const get = vi.fn(async () => new Response('private bytes', { headers: { 'content-type': 'image/jpeg' } }));
  vi.stubGlobal('window', { location: { origin: 'https://atlas.ci.computer' } });
  vi.stubGlobal('fetch', get);
  vi.stubGlobal('createImageBitmap', async () => ({ width: 880, height: 440, close() {} }));
  vi.stubGlobal('document', { createElement: () => ({
    getContext: () => ({ drawImage() {} }), toDataURL: () => 'data:image/jpeg;base64,cGl4ZWxz',
  }) });
  return get;
}
function ios(classifyPhoto: unknown) {
  vi.stubGlobal('Capacitor', {
    isNativePlatform: () => true, getPlatform: () => 'ios', Plugins: { AtlasShell: { classifyPhoto } },
  });
}

it('uses an available multimodal session and provides only the freshly encoded pixels and a fixed prompt', async () => {
  const fetch = mockImage();
  const destroy = vi.fn();
  const prompt = vi.fn(async (_messages: { content: { value: Blob }[] }[]) => 'A bridge over water.');
  const availability = vi.fn(async () => 'available');
  vi.stubGlobal('LanguageModel', { availability, create: async () => ({ prompt, destroy }) });
  expect(await photoEngine()).toBe('browser');
  expect(availability).toHaveBeenCalledWith(expect.objectContaining({
    expectedInputs: expect.arrayContaining([{ type: 'image' }]),
  }));
  expect(fetch).not.toHaveBeenCalled();
  expect(await describePhoto(photo, signal())).toBe('A bridge over water.');
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(prompt.mock.calls)).not.toMatch(/private|example.org|2026/);
  expect(await prompt.mock.calls[0][0][0].content[1].value.text()).toBe('pixels');
  expect(destroy).toHaveBeenCalledOnce();
});

it('never silently downloads a browser model or probes a phone for Ollama', async () => {
  const fetch = mockImage();
  const create = vi.fn();
  vi.stubGlobal('LanguageModel', { availability: async () => 'downloadable', create });
  for (const userAgent of ['Android', 'OculusBrowser', 'iPhone']) {
    vi.stubGlobal('navigator', { userAgent });
    expect(await photoEngine()).toBeUndefined();
    await expect(describePhoto(photo, signal())).rejects.toThrow('No installed model');
  }
  expect(create).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it('keeps handwritten drafts intact and skips uncertain scenes in iOS without external inference', async () => {
  const fetch = mockImage();
  const classify = vi.fn().mockResolvedValueOnce({ labels: ['bridge', '<unsafe>'] }).mockResolvedValue({ labels: [] });
  ios(classify);
  expect(await photoEngine()).toBe('ios');
  const text = 'My day.\nMar 5, 2026\nA walk  ';
  const notes = new Map([['photo', text]]);
  const { edits, failure } = await photoDrafts([photo, { ...photo, id: 'next' }], notes, 'ios', signal(), vi.fn());
  expect(edits.size).toBe(1);
  expect(edits.get('photo')).toEqual({ before: text, after: text + '\nIn the photo · bridge' });
  expect(notes.get('photo')).toBe(text);
  expect(failure).toContain('No clear');
  expect(classify).toHaveBeenCalledWith({ jpeg: 'cGl4ZWxz' });
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('distinguishes scene tags, pixel colors and an unavailable Vision runtime without inventing a label', async () => {
  const fetch = mockImage();
  ios(vi.fn()
    .mockResolvedValueOnce({ labels: ['bridge'], palette: ['green'] })
    .mockResolvedValueOnce({ labels: [], palette: ['sky blue', 'gray', 'gray', 'bridge', '<link>'] })
    .mockResolvedValueOnce({ labels: [], palette: ['navy'], visionUnavailable: true })
    .mockResolvedValueOnce({ labels: [], visionUnavailable: true }));
  const notes = new Map([['a', 'a'], ['b', 'b  '], ['c', 'c']]);
  const { edits, palettes, visionUnavailable, failure } = await photoDrafts(
    ['a', 'b', 'c', 'd'].map(id => ({ ...photo, id })), notes, 'ios', signal(), vi.fn(),
  );
  expect(edits.get('a')?.after).toBe('a\nIn the photo · bridge');
  expect(edits.get('b')).toEqual({ before: 'b  ', after: 'b  \nPhoto colors · sky blue, gray' });
  expect(edits.get('c')?.after).toBe('c\nPhoto colors · navy');
  expect(edits.has('d')).toBe(false);
  expect(palettes).toBe(2);
  expect(visionUnavailable).toBe(true);
  expect(failure).toContain('Apple Vision');
  expect(fetch).toHaveBeenCalledTimes(4);
});

it('drops late replies on cancel, stopping before the next image', async () => {
  const fetch = mockImage();
  const control = new AbortController();
  ios(async () => { control.abort(); return { labels: ['bridge'] }; });
  await expect(photoDrafts([photo, photo], new Map(), 'ios', control.signal, vi.fn())).rejects.toMatchObject({ name: 'AbortError' });
  expect(fetch).toHaveBeenCalledOnce();
});

it('stops after the first failed local connection and never sends the photo', async () => {
  vi.stubGlobal('location', { protocol: 'https:', hostname: 'atlas.ci.computer', origin: 'https://atlas.ci.computer' });
  const fetch = vi.fn().mockRejectedValue(new TypeError('unreachable'));
  vi.stubGlobal('fetch', fetch);
  const { edits, failure } = await photoDrafts([photo, photo], new Map(), 'ollama', signal(), vi.fn());
  expect(edits.size).toBe(0);
  expect(failure).toContain('https://atlas.ci.computer');
  expect(failure).toContain('local network access');
  expect(fetch).toHaveBeenCalledTimes(1);
});
