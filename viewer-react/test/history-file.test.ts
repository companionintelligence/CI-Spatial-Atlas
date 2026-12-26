import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadStory } from '@companion-atlas/story';
import { keepMediaFresh } from '../src/memory/freshMedia.js';
import { deriveModel, mediaFull, type AtlasMemory } from '../src/model/atlasModel.js';
import { historyFile } from '../src/scrapbook/historyFile.js';

const host = 'https://memory.example.test';
const path = '/photos/00000000-0000-4000-8000-000000000001';
const url = host + '/static' + path + '?X-Amz-Signature=temporary';
const thumb = host + '/static/photos/00000000-0000-4000-8000-000000000002?X-Amz-Signature=temporary';
const jpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRgAB/9k=';
const sample = '/stories/ferry-building.jpg';
const row: AtlasMemory = {
  id: 'photo', title: 'Morning', narrative: 'Edited here', timeMs: Date.UTC(2026, 2, 2),
  whenDate: '', whenTime: '', gradient: '', tod: 'day', lat: 45, lon: -122,
  media: { kind: 'image', url, thumbnailUrl: thumb },
};
const save = (rows: AtlasMemory[], signal = new AbortController().signal) =>
  historyFile(rows, 'Our day', signal, vi.fn());
const fetcher = vi.fn();
const encode = vi.fn(() => jpeg);

beforeEach(() => {
  fetcher.mockReset().mockImplementation(async () => new Response('uncopied EXIF', {headers:{'content-type':'image/jpeg'}}));
  vi.stubGlobal('fetch', fetcher);
  vi.stubGlobal('createImageBitmap', async () => ({width: 880, height: 670, close: vi.fn()}));
  vi.stubGlobal('document', {
    addEventListener: vi.fn(),
    createElement: () => ({getContext: () => ({drawImage: vi.fn()}), toDataURL: encode}),
  });
  keepMediaFresh({ url: host, token: 'private-grant' });
});
afterEach(() => vi.unstubAllGlobals());

describe('History Studio private story file', () => {
  it('reopens after links expire, preserves edits and cannot mutate playback', async () => {
    const file = await save([row, {...row, id: 'note', timeMs: row.timeMs + 1000, media: undefined}]);
    const json = await file.text();
    expect(json).not.toMatch(/memory\.example|X-Amz|temporary|EXIF|private-grant|thumbnailUri/);
    const story = loadStory(JSON.parse(json));
    expect(story.visibility).toBe('private');
    expect(story.scenes[0].narrative).toBe('Edited here');
    expect(deriveModel(story).memories.map(mediaFull)).toEqual([jpeg, undefined]);
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(url, expect.objectContaining({credentials:'omit', redirect:'error'}));
    expect(encode).toHaveBeenCalledWith('image/jpeg', expect.any(Number));
    expect(row.media).toEqual({kind:'image',url,thumbnailUrl:thumb});
  });

  it('renews a five-minute link once and leaves both signatures out of the download', async () => {
    fetcher.mockResolvedValueOnce(new Response('', {status:403}))
      .mockResolvedValueOnce(Response.json({data:{refreshMediaUrls:[path+'?X-Amz-Signature=renewed']}}));
    const json = await (await save([row])).text();
    expect(fetcher.mock.calls.map(call=>call[0])).toEqual([url,host+'/graphql',url.replace('temporary','renewed')]);
    expect(json).toContain(jpeg);
    expect(json).not.toMatch(/X-Amz|renewed|temporary|private-grant/);
  });

  it('falls back to a signed preview on oversized originals', async () => {
    fetcher.mockResolvedValueOnce(new Response('', {headers:{'content-type':'image/jpeg','content-length':'9000000'}}));
    expect(await (await save([row])).text()).toContain(jpeg);
    expect(fetcher.mock.calls.map(call=>call[0])).toEqual([url,thumb]);
  });

  it('keeps credited sample references without fetching or embedding third party photos', async () => {
    const result = await save([{ ...row, media:{kind:'image',url:sample} }]);
    expect(deriveModel(loadStory(JSON.parse(await result.text()))).memories.map(mediaFull)).toEqual([sample]);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('blocks external originals, videos and signed links pasted into notes', async () => {
    for (const media of [
      {kind:'image' as const, url:url.replace(host,'https://outside.example.test')},
      {kind:'video' as const, url}, {kind:'image' as const, url:host+'/static/unsigned'},
    ]) await expect(save([{...row,media}])).rejects.toThrow('Stop 1');
    await expect(save([{ ...row, narrative:url, media:undefined }])).rejects.toThrow('Remove temporary');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('never delivers an incomplete file on corrupt images or cancellation', async () => {
    fetcher.mockImplementation(async () => new Response('not a photo'));
    await expect(save([row])).rejects.toThrow('Stop 1');
    await expect(save([row], AbortSignal.abort())).rejects.toMatchObject({name:'AbortError'});
  });
});
