/**
 * R2 object storage for the Cloudflare Worker deployment — the equivalent of
 * `s3ObjectStore` (object-store-s3.ts), reached through a Worker binding
 * instead of an S3 client over the network.
 *
 * Deliberately not an implementation of the `ObjectStore` interface in
 * object-store.ts: that interface's `get()` returns a Node `Readable`
 * (`StoredObject.stream`), which an R2 object's body — a Web
 * `ReadableStream` — cannot honestly satisfy without a fake. The Worker
 * route builds its `Response` straight from `R2ObjectBody.body` instead; this
 * module only wraps the calls to the binding. Every pure helper this
 * needs (key derivation, the content-type allowlist, the upload limits) is
 * reused unchanged from object-store.ts.
 */

import { NO_SUCH_RANGE } from './object-store.js';

export async function r2Put(bucket: R2Bucket, key: string, body: ArrayBuffer, contentType: string): Promise<void> {
  await bucket.put(key, body, { httpMetadata: { contentType } });
}

/** `range` comes from `oneRange`. The answer's own `range` then says which part it holds. */
export async function r2Get(bucket: R2Bucket, key: string, range?: string) {
  try {
    return await bucket.get(key, range ? { range: new Headers({ range }) } : undefined);
  } catch (err) {
    // R2's code for a part that begins after the end (developers.cloudflare.com/r2/api/error-codes).
    if (range && err instanceof Error && err.message.endsWith('(10039)')) return NO_SUCH_RANGE;
    throw err;
  }
}

export async function r2List(bucket: R2Bucket, prefix: string): Promise<string[]> {
  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix, cursor });
    keys.push(...page.objects.map((object) => object.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return keys;
}

/** The most keys R2 deletes in one call. */
const R2_DELETE_MAX = 1000;

export async function r2Delete(bucket: R2Bucket, keys: string[]): Promise<void> {
  for (let i = 0; i < keys.length; i += R2_DELETE_MAX) await bucket.delete(keys.slice(i, i + R2_DELETE_MAX));
}
