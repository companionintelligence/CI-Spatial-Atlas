import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AtlasMemory } from '../src/model/atlasModel.js';
import type { MemoryWeather } from '../src/memory/weather.js';
import { describePhoto } from '../src/scrapbook/photoCaption.js';
import { appendPhotoDescription, captionSeed, maxCaptionLength, polishCaption } from '../src/scrapbook/captions.js';
import { originToAllow } from '../src/scrapbook/ollamaCaption.js';

const visit: AtlasMemory = {
  id: 'visit', title: 'The bridge', place: 'New York', timeMs: 10000, gradient: '',
  whenDate: 'Mar 5, 2026', whenTime: '9:09 AM', tod: 'day',
  narrative: 'Morning. I heard footsteps on the bridge above the East River. A photo.',
};
const nearby = {
  title: 'City Hall Park', excerpt: 'Some article text.', distanceM: 432,
  url: 'https://en.wikipedia.org/?curid=123',
};
const weather: MemoryWeather = {
  code: 61, label: 'Rain', tempC: 5.6, source: 'meteostat', attribution: {
    text: 'Adapted from Meteostat', licence: 'CC BY 4.0', url: 'https://meteostat.net/docs/license',
  },
};
const model = { name: 'gemma3:1b', model: 'gemma3:1b', details: { format: 'gguf' }, size: 810_000_000 };
const attempt = (signal = new AbortController().signal) => polishCaption(
  captionSeed(visit, weather, [nearby]), signal, 'ollama',
);

afterEach(() => vi.unstubAllGlobals());

describe('offline caption editing', () => {
  it('extracts an original sentence and appends nearby and weather credits without a network request', () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const short = captionSeed(visit, weather, [nearby], true);
    expect(short).toContain('I heard footsteps on the bridge above the East River.');
    expect(short).not.toContain('Morning.');
    expect(short).toContain('Nearby · City Hall Park (about 430 m)');
    expect(short).not.toContain(nearby.excerpt);
    expect(short).toContain('Wikipedia contributors · CC BY-SA 4.0 · ' + nearby.url);
    expect(short).toContain('approx. 6°C, rain');
    expect(short).toContain('Weather · Meteostat · CC BY 4.0');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('preserves attribution when trimming long notes, avoids untrusted links, and marks estimated dates', () => {
    const long = captionSeed({ ...visit, narrative: 'A'.repeat(1200), timeEstimated: true }, weather, [nearby]);
    expect(long.length).toBeLessThanOrEqual(maxCaptionLength);
    expect(long.endsWith(nearby.url)).toBe(true);
    expect(long).toContain('(estimated)');
    expect(captionSeed(visit, null, [{ ...nearby, url: 'https://evil.test/' }])).not.toContain('Nearby');
  });
});

describe('the date of a caption', () => {
  it('is no estimate where the source has the day, and only the hour is unknown', () => {
    const day = { ...visit, timeEstimated: true, day: '2026-03-05', whenTime: 'Time estimated' };
    expect(captionSeed(day).split('\n')).toContain('Mar 5, 2026');
    expect(captionSeed({ ...day, day: undefined }).split('\n')).toContain('Mar 5, 2026 (estimated)');
  });

  it('is never rewritten, in whatever way it is known', () => {
    for (const date of ['Mar 5, 2026 · 9:09 AM EST', 'Mar 5, 2026 (estimated)', 'Mar 5, 2026', 'Mar 2026', '2026', 'Aug 24, 79', 'Mar 15, 45 BC', '79', '45 BC']) {
      expect(appendPhotoDescription(`Day 2 · Kyoto\n${date}`, 'A boat.')).toBe(`Day 2 · Kyoto\nA boat.\n${date}`);
    }
  });
});

describe('explicit loopback inference', () => {
  it('names the page that Ollama has to allow, where it does not by default', () => {
    const from = (protocol: string, hostname: string, port = '') =>
      originToAllow({ protocol, hostname, origin: `${protocol}//${hostname}${port}` });
    expect(from('http:', 'tauri.localhost')).toBe('http://tauri.localhost'); // the Windows app
    expect(from('https:', 'atlas.ci.computer')).toBe('https://atlas.ci.computer');
    expect(from('tauri:', 'localhost')).toBeNull(); // the Mac and Linux apps
    expect(from('http:', 'localhost', ':4174')).toBeNull();
    expect(from('http:', '127.0.0.1', ':4174')).toBeNull();
  });

  it('uses only an installed local model, with the editable note and no URL, cookie, stored credential or redirect', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ models: [model] }))
      .mockResolvedValueOnce(Response.json({ model: model.name, done: true, response: JSON.stringify({ caption: 'The bridge, New York. I heard footsteps on the bridge above the East River.' }) }));
    vi.stubGlobal('fetch', fetch);
    const caption = await attempt();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      'http://127.0.0.1:11434/api/tags', 'http://127.0.0.1:11434/api/generate',
    ]);
    for (const [, opts] of fetch.mock.calls) expect(opts).toMatchObject({
      credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-store',
    });
    const body = JSON.parse(fetch.mock.calls[1][1].body);
    expect(body).toMatchObject({ model: 'gemma3:1b', stream: false });
    expect(body.prompt).toContain('East River');
    expect(body.prompt).not.toMatch(/City Hall|wikipedia|https?:\/\//i);
    expect(caption).toContain('I heard footsteps on the bridge above the East River.\nMar 5, 2026');
    expect(caption).toContain('Weather · Meteostat');
    expect(caption).toContain('Nearby · City Hall Park');
    expect(caption.endsWith(nearby.url)).toBe(true);
  });

  it('never sends the draft to an unrecognized, missing, remote or cloud alias', async () => {
    const badModels = [
      { ...model, name: 'gemma3:cloud' }, { ...model, model: 'gemma3:cloud' },
      { ...model, remote_model: 'gemma3:1b' }, { ...model, remote_host: 'example.com' },
      { ...model, name: 'localhost:1234' }, { ...model, size: 600 }, null,
    ];
    const fetch = vi.fn().mockResolvedValue(Response.json({ models: badModels }));
    vi.stubGlobal('fetch', fetch);
    await expect(attempt()).rejects.toThrow('No installed model');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('respects cancellation and rejects links before any request', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await expect(attempt(AbortSignal.abort())).rejects.toThrow();
    await expect(polishCaption('https://example.org/private', new AbortController().signal, 'ollama'))
      .rejects.toThrow('Remove links');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('discards incomplete output rather than proposing a truncated caption', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ models: [model] }))
      .mockResolvedValueOnce(Response.json({ model: model.name, done: true, done_reason: 'length', response: 'Partial' }));
    vi.stubGlobal('fetch', fetch);
    await expect(attempt()).rejects.toThrow('Incomplete generation');
  });
});

describe('separating photo metadata from visual evidence', () => {
  const image: AtlasMemory = { ...visit, title: 'Photo · H6G4+66 Sample Beach', place: 'H6G4+66 Sample Beach, CA, USA',
    narrative: undefined, media: { kind: 'image', url: 'https://example.org/private.jpg' } };
  const area = { ...nearby, distanceM: 2244 };
  const photo = captionSeed(image, weather, [area]);
  const signal = new AbortController().signal;

  it('uses one display name without publishing the Plus Code, preserves source credit and rounds kilometers', () => {
    expect(photo.split('\n')[0]).toBe('Photo · Sample Beach, CA, USA');
    expect(photo).not.toContain('H6G4');
    expect(photo).toContain('Nearby · City Hall Park (about 2.2 km)');
    expect(photo.endsWith(nearby.url)).toBe(true);
  });

  it('distinguishes a manual weather hour from the solar time of the visit', () => {
    const result = captionSeed({ ...image, lon: -122 }, { ...weather, overrideClock: 'Mar 5, 5 AM PST' });
    expect(result).toContain('9:09 AM solar · weather at Mar 5, 5 AM PST');
  });

  it('limits the model to grounded phrases and refuses invented buildings when the only input is a place label', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ models: [model] }))
      .mockResolvedValueOnce(Response.json({ model: model.name, done: true,
        response: JSON.stringify({ caption: 'A photo of a building in Sample Beach.' }) }));
    vi.stubGlobal('fetch', fetch);
    await expect(polishCaption(photo, signal, 'ollama')).rejects.toThrow('Unusable caption');
    const request = JSON.parse(fetch.mock.calls[1][1].body);
    expect(request.format.properties.caption.enum.length).toBeGreaterThan(1);
    expect(request.prompt).not.toMatch(/H6G4|building|private\.jpg|Weather|City Hall|Mar 5, 2026/i);
  });

  it('keeps the supplied timestamp, weather, and nearby source during an approved rephrasing', async () => {
    const response = JSON.stringify({ caption: 'A photo from Sample Beach, CA, USA.' });
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ models: [model] }))
      .mockResolvedValueOnce(Response.json({ model: model.name, done: true, response }));
    vi.stubGlobal('fetch', fetch);
    const proposal = await polishCaption(photo, signal, 'ollama');
    expect(proposal.startsWith('A photo from Sample Beach, CA, USA.')).toBe(true);
    expect(proposal.split('\n').slice(1)).toEqual(photo.split('\n').slice(1));
  });

  it('appends visual evidence only when provided, preserving weather and location credits', () => {
    const result = appendPhotoDescription(photo, 'A path winds past a stand of trees.');
    expect(result).toContain('A path winds past a stand of trees.');
    expect(result).toContain('Weather · Meteostat');
    expect(result.endsWith(nearby.url)).toBe(true);
    expect(() => appendPhotoDescription(photo, 'https://example.org/')).toThrow('Unusable caption');
    expect(() => appendPhotoDescription(photo, 'A'.repeat(500))).toThrow('Not enough room');
  });
});

describe('explicit photo description', () => {
  const vision = { ...model, model: 'gemma4:e4b', name: 'gemma4:e4b' };
  const photo: AtlasMemory = { ...visit, media: { kind: 'image', url: 'https://example.org/photo.jpg?private=value' } };

  it('sends a scaled image without the source URL, journal, position or original metadata', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ models: [model, vision] }))
      .mockResolvedValueOnce(new Response('private original bytes', { headers: { 'content-type': 'image/jpeg' } }))
      .mockResolvedValueOnce(Response.json({ model: vision.name, done: true, response: 'A bridge over the water.' }));
    const image = { width: 880, height: 440, close: vi.fn() };
    const drawImage = vi.fn();
    const canvas = { width: 0, height: 0, getContext: () => ({ drawImage }), toDataURL: () => 'data:image/jpeg;base64,cGl4ZWxz' };
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('window', { location: { origin: 'https://atlas.ci.computer' } });
    vi.stubGlobal('createImageBitmap', async () => image);
    vi.stubGlobal('document', { createElement: () => canvas });
    expect(await describePhoto(photo, new AbortController().signal)).toBe('A bridge over the water.');
    expect(image.close).toHaveBeenCalled();
    expect(drawImage).toHaveBeenCalledWith(image, 0, 0, 640, 320);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      'http://127.0.0.1:11434/api/tags', photo.media!.url, 'http://127.0.0.1:11434/api/generate',
    ]);
    for (const [, opts] of fetch.mock.calls) expect(opts).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' });
    const { body } = fetch.mock.calls[2][1];
    expect(JSON.parse(body)).toMatchObject({ images: ['cGl4ZWxz'], model: vision.name, think: false });
    expect(body).not.toMatch(/private|example\.org|East River|New York/);
  });

  it('skips videos and avoids reading a still if there is no installed vision model', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ models: [model] }));
    vi.stubGlobal('fetch', fetch);
    const signal = new AbortController().signal;
    await expect(describePhoto({ ...photo, media: { kind: 'video' } }, signal)).rejects.toThrow('No still image');
    expect(fetch).not.toHaveBeenCalled();
    await expect(describePhoto(photo, signal)).rejects.toThrow('No installed model');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
