import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { NO_SUCH_RANGE, type StoredObject } from '../src/object-store.js';
import { s3ObjectStore } from '../src/object-store-s3.js';
import { partOf } from './fake-object-store.js';

/**
 * A stand-in for a path-style S3 endpoint that has just been started: it has no
 * bucket yet, and it lists two keys at a time. Just enough of the protocol to
 * show that the store sends a sized PUT, reads the object back with its type and
 * length, and maps a missing key to null. Signatures are not checked here; a
 * run against a real store is where the SDK's signing is proven.
 */
describe('s3ObjectStore against an S3-shaped endpoint', () => {
  const objects = new Map<string, { body: Buffer; contentType: string }>();
  let buckets: string[] = [];
  let server: Server;
  let endpoint: string;

  beforeAll(async () => {
    server = createServer((req, res) => {
      void handle(req, res);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    objects.clear();
    buckets = [];
  });

  function answer(res: ServerResponse, status: number, body: string): void {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>${body}`;
    res.writeHead(status, { 'Content-Type': 'application/xml', 'Content-Length': Buffer.byteLength(xml) }).end(xml);
  }
  const refuse = (res: ServerResponse, code: string) =>
    answer(res, 404, `<Error><Code>${code}</Code><Message>It does not exist.</Message></Error>`);

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // Path-style: /<bucket>/<key...>
    const url = new URL(req.url ?? '/', endpoint);
    const [, bucket, ...rest] = decodeURIComponent(url.pathname).split('/');
    const key = rest.join('/');
    if (req.method === 'PUT' && !key) {
      buckets.push(bucket);
      res.writeHead(200).end();
      return;
    }
    if (!buckets.includes(bucket)) {
      req.resume();
      refuse(res, 'NoSuchBucket');
      return;
    }
    if (req.method === 'DELETE') {
      objects.delete(key);
      res.writeHead(204).end();
      return;
    }
    if (req.method === 'GET' && !key) {
      const keys = [...objects.keys()].filter((k) => k.startsWith(url.searchParams.get('prefix') ?? '')).sort();
      const start = Number(url.searchParams.get('continuation-token') ?? 0);
      const next = start + 2;
      const more = next < keys.length;
      answer(
        res,
        200,
        `<ListBucketResult><IsTruncated>${more}</IsTruncated>` +
          (more ? `<NextContinuationToken>${next}</NextContinuationToken>` : '') +
          keys.slice(start, next).map((k) => `<Contents><Key>${k}</Key></Contents>`).join('') +
          '</ListBucketResult>',
      );
      return;
    }
    if (req.method === 'PUT') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      objects.set(key, { body: Buffer.concat(chunks), contentType: String(req.headers['content-type'] ?? '') });
      res.writeHead(200, { ETag: '"test"' }).end();
      return;
    }
    if (req.method === 'GET') {
      const object = objects.get(key);
      if (!object) {
        refuse(res, 'NoSuchKey');
        return;
      }
      const { range } = req.headers;
      const part = range ? partOf(object.body.length, range) : { offset: 0, length: object.body.length, contentRange: '' };
      if (!part) {
        answer(res, 416, '<Error><Code>InvalidRange</Code><Message>The requested range is not satisfiable</Message></Error>');
        return;
      }
      res
        .writeHead(range ? 206 : 200, {
          'Content-Type': object.contentType,
          'Content-Length': part.length,
          ...(part.contentRange && { 'Content-Range': part.contentRange }),
        })
        .end(object.body.subarray(part.offset, part.offset + part.length));
      return;
    }
    res.writeHead(405).end();
  }

  const store = () =>
    s3ObjectStore({
      endpoint,
      accessKey: 'test-access',
      secretKey: 'test-secret',
      bucket: 'atlas',
    });

  it('stores a sized object and reads it back with its type and length', async () => {
    const body = Buffer.from('a small test image, byte for byte');
    await store().put('media/test.png', body, 'image/png');

    const got = (await store().get('media/test.png')) as StoredObject;
    expect(got.size).toBe(body.length);
    expect(got.contentType).toBe('image/png');
    expect(got.contentRange).toBeUndefined();
    expect(Buffer.concat(await got.stream.toArray()).equals(body)).toBe(true);
  });

  it('reads back one part of a file, and says so when there is no such part', async () => {
    await store().put('u/a/1.mp4', Buffer.from('0123456789'), 'video/mp4');

    const part = (await store().get('u/a/1.mp4', 'bytes=2-4')) as StoredObject;
    expect(part).toMatchObject({ size: 3, contentRange: 'bytes 2-4/10' });
    expect((await part.stream.toArray()).join('')).toBe('234');
    expect(await store().get('u/a/1.mp4', 'bytes=10-')).toBe(NO_SUCH_RANGE);
  });

  it('makes the bucket on the first upload, and only then', async () => {
    await store().put('u/a/1.jpg', Buffer.from('1'), 'image/jpeg');
    await store().put('u/a/2.jpg', Buffer.from('2'), 'image/jpeg');
    expect(buckets).toEqual(['atlas']);
    expect([...objects.keys()]).toEqual(['u/a/1.jpg', 'u/a/2.jpg']);
  });

  it('lists every key in a folder, however many pages that takes, and deletes them', async () => {
    const mine = ['u/a/1.jpg', 'u/a/2.jpg', 'u/a/3.jpg'];
    for (const key of [...mine, 'u/b/1.jpg']) await store().put(key, Buffer.from(key), 'image/jpeg');

    expect(await store().list('u/a/')).toEqual(mine);
    await store().delete([...mine, 'u/a/already-gone.jpg']);
    expect([...objects.keys()]).toEqual(['u/b/1.jpg']);
  });

  it('answers null for a missing key, so the route can say 404 rather than 500', async () => {
    await store().put('media/there.png', Buffer.from('1'), 'image/png');
    expect(await store().get('media/absent.png')).toBeNull();
  });

  it('has nothing to list or read before the first upload', async () => {
    expect(await store().list('u/a/')).toEqual([]);
    expect(await store().get('u/a/1.jpg')).toBeNull();
    await store().delete(['u/a/1.jpg']);
  });

  it('describes the bucket without the secret', () => {
    const described = store().describe();
    expect(described).toContain('atlas');
    expect(described).not.toContain('test-secret');
  });
});
