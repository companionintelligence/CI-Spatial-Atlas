import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchMemoryStory } from '../src/memory/client.js';

const origin = 'https://memory.example.test';
const key = '373475ee-449b-49bf-8a27-748edE2AdaB7';
const path = '/companion/' + key;
const signed = '?response-content-type=image%2Fjpeg&X-Amz-Signature=abc123&part=x%2by+z&part=~';

async function load(mediaUrl: string, previewUrl: string, historyScope = true) {
  const node = {
    __typename: 'EventType', id: 'visit', mediaContentType: 'image/jpeg', mediaUrl, previewUrl,
    startTime: '2024-04-25T00:00:00Z', locationCoordinates: { type: 'Point', coordinates: [10, 20] },
  };
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({
    data: { search: { edges: [{ node }] } },
  }));
  const story = await fetchMemoryStory({ url: origin + '/api/graphql', historyScope });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0]![0]).toBe(origin + '/api/graphql');
  return story.media![0]!;
}

afterEach(() => { vi.restoreAllMocks(); });

describe('Memory gateway media paths', () => {
  it.each([true, false])('routes signed originals and previews without re-encoding the query (history %s)', async history => {
    const preview = '/photo-cache.1/' + key + '?X-Amz-Signature=def456&response-content-type=image%2fjpeg';
    const photo = await load(path + signed, preview, history);
    expect(photo.uri).toBe(origin + '/static' + path + signed);
    expect(photo.thumbnailUri).toBe(origin + '/static' + preview);
  });

  it.each([
    '/static' + path + signed, path, path + '?X-Amz-Date=20240101', path + '?X-Amz-Signature=',
    path + '?preview=yes#&X-Amz-Signature=abc', '/companion/photo.jpeg' + signed,
    '/companion/sub/' + key + signed, '/not_a_bucket/' + key + signed,
  ])('leaves paths outside the signed object route unchanged: %s', async unchanged => {
    const external = 'https://cdn.example.test' + path + signed;
    const photo = await load(external, unchanged);
    expect(photo.uri).toBe(external);
    expect(photo.thumbnailUri).toBe(origin + unchanged);
  });
});
