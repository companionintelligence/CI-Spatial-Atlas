import { expect, it } from 'vitest';

import { ingest } from '../src/pipeline.js';

it.each([
  ['https://example.test/clip.mp4', 'video'],
  ['https://example.test/clip.WEBM', 'video'],
  ['https://example.test/clip.mov?X-Amz-Signature=s1', 'video'],
  ['https://example.test/clip.m4v#t=10', 'video'],
  ['https://example.test/download?file=clip.mp4', 'video'],
  ['https://example.test/photo.jpg?name=clip.mp4', 'image'],
  ['https://example.test/clip', 'image'],
  ['https://example.test/statue/', 'image-set'],
])('%s is %s', async (uri, kind) => {
  expect((await ingest({ sources: [uri] })).media).toMatchObject([{ uri, kind }]);
});
