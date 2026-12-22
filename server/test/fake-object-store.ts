/**
 * An in-memory `ObjectStore`, so the whole upload surface is testable without
 * a container.
 *
 * The alternative — a suite that only runs where a container runs — is a suite
 * that does not run, and the refusal paths (401, 403, 413, 415, 502, 503) are
 * exactly the ones nobody would exercise by hand. `failWith` exists because
 * "the object store is down" is a path with its own status code and its own
 * promise that nothing was stored, and it cannot be reached by unplugging a
 * network in CI.
 */
import { Readable } from 'node:stream';

import { NO_SUCH_RANGE, type ObjectStore, type StoredObject } from '../src/object-store.js';

/** Where the part that a `Range` header asks for begins and ends, or null when that is after the end of the file. */
export function partOf(size: number, range: string): { offset: number; length: number; contentRange: string } | null {
  const [offset, last] = range.replace('bytes=', '').split('-');
  const start = Number(offset);
  const end = Math.min(last ? Number(last) : Infinity, size - 1);
  return start > end ? null : { offset: start, length: end - start + 1, contentRange: `bytes ${start}-${end}/${size}` };
}

export interface FakeObjectStore extends ObjectStore {
  keys(): string[];
  body(key: string): Buffer | undefined;
  /** Make every subsequent call reject with this error. */
  failWith(err: Error | null): void;
}

export function fakeObjectStore(): FakeObjectStore {
  const objects = new Map<string, { body: Buffer; contentType: string }>();
  let failure: Error | null = null;

  return {
    describe: () => 'in-memory test object store',
    async put(key, body, contentType) {
      if (failure) throw failure;
      objects.set(key, { body: Buffer.from(body), contentType });
    },
    async get(key, range): Promise<StoredObject | typeof NO_SUCH_RANGE | null> {
      if (failure) throw failure;
      const found = objects.get(key);
      if (!found) return null;
      const part = range ? partOf(found.body.length, range) : { offset: 0, length: found.body.length, contentRange: undefined };
      if (!part) return NO_SUCH_RANGE;
      return {
        stream: Readable.from([found.body.subarray(part.offset, part.offset + part.length)]),
        size: part.length,
        contentType: found.contentType,
        contentRange: part.contentRange,
      };
    },
    async list(prefix) {
      if (failure) throw failure;
      return [...objects.keys()].filter((key) => key.startsWith(prefix));
    },
    async delete(keys) {
      if (failure) throw failure;
      for (const key of keys) objects.delete(key);
    },
    keys: () => [...objects.keys()],
    body: (key) => objects.get(key)?.body,
    failWith: (err) => {
      failure = err;
    },
  };
}
