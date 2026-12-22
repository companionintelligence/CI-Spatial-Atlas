/**
 * The Worker's bindings in memory, so its routes run in a test exactly as they
 * are deployed: the settings come from wrangler.toml, and the database is a real
 * SQLite built from the real migrations.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

import type { Env } from '../src/worker.js';
import { partOf } from './fake-object-store.js';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

const WRANGLER = read('../wrangler.toml');

/** The string settings in the [vars] table, without the ones that are commented out. */
export const DEPLOYED_VARS: Record<string, string> = Object.fromEntries(
  [...WRANGLER.slice(WRANGLER.indexOf('\n[vars]')).matchAll(/^(\w+) = "(.*)"$/gm)].map(([, name, value]) => [name, value]),
);

/** What Cloudflare does with an address that is no file. Only "none" leaves it to the Worker. */
export const NOT_FOUND_HANDLING = /^not_found_handling = "(.*)"$/m.exec(WRANGLER)?.[1];

/** The requests a minute that wrangler.toml allows, by the name of the binding. */
export const RATE_LIMITS: Record<string, number> = Object.fromEntries(
  [...WRANGLER.matchAll(/^\[\[ratelimits\]\]\nname = "(\w+)"\n.*\nsimple = \{ limit = (\d+), period = 60 \}$/gm)].map(
    ([, name, limit]) => [name, Number(limit)],
  ),
);

/** D1 over an in-memory SQLite with every migration applied. */
export function fakeD1(): D1Database {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync(new URL('../migrations/', import.meta.url)).sort()) db.exec(read(`../migrations/${file}`));

  const statement = (sql: string, values: SQLInputValue[] = []) => ({
    bind: (...next: SQLInputValue[]) => statement(sql, next),
    first: async () => db.prepare(sql).get(...values) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...values) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...values).changes) } }),
  });
  return {
    prepare: (sql: string) => statement(sql),
    batch: async (statements: Array<ReturnType<typeof statement>>) => {
      const results = [];
      for (const one of statements) results.push(await one.run());
      return results;
    },
  } as unknown as D1Database;
}

export interface FakeR2 {
  bucket: R2Bucket;
  keys(): string[];
  /** Make every subsequent call reject. */
  fail(): void;
}

/** R2 that lists two keys at a time, so that a caller has to ask for the rest. */
export function fakeR2(): FakeR2 {
  const objects = new Map<string, { bytes: ArrayBuffer; httpMetadata: { contentType: string } }>();
  let failing = false;
  const reach = () => {
    if (failing) throw new Error('R2 is not reachable');
  };
  return {
    keys: () => [...objects.keys()],
    fail: () => {
      failing = true;
    },
    bucket: {
      async put(key: string, bytes: ArrayBuffer, { httpMetadata }: { httpMetadata: { contentType: string } }) {
        reach();
        objects.set(key, { bytes, httpMetadata });
      },
      async get(key: string, options?: { range?: Headers }) {
        reach();
        const found = objects.get(key);
        if (!found) return null;
        const size = found.bytes.byteLength;
        const range = options?.range?.get('range');
        const part = range ? partOf(size, range) : { offset: 0, length: size };
        if (!part) throw new Error('get: The requested range is not satisfiable (10039)');
        const { offset, length } = part;
        return {
          body: new Response(found.bytes.slice(offset, offset + length)).body,
          size,
          range: { offset, length },
          httpMetadata: found.httpMetadata,
        };
      },
      async list({ prefix, cursor }: { prefix: string; cursor?: string }) {
        reach();
        const all = [...objects.keys()].filter((key) => key.startsWith(prefix)).sort();
        const start = Number(cursor ?? 0);
        const next = start + 2;
        return {
          objects: all.slice(start, next).map((key) => ({ key })),
          ...(next < all.length ? { truncated: true, cursor: String(next) } : { truncated: false }),
        };
      },
      async delete(keys: string[]) {
        reach();
        for (const key of keys) objects.delete(key);
      },
    } as unknown as R2Bucket,
  };
}

function rateLimit(limit: number): RateLimit {
  const counts = new Map<string, number>();
  return {
    async limit({ key }) {
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      return { success: count <= limit };
    },
  };
}

/** The viewer's files, of which only the not-found page matters here. */
const viewerFiles = {
  fetch: async (url: URL) =>
    url.pathname === '/404'
      ? new Response(read('../../viewer-react/public/404.html'), { headers: { 'content-type': 'text/html; charset=utf-8' } })
      : new Response(null, { status: 404 }),
} as unknown as Fetcher;

export function workerEnv(settings: Partial<Env> = {}): Env {
  return {
    ...DEPLOYED_VARS,
    ...Object.fromEntries(Object.entries(RATE_LIMITS).map(([name, limit]) => [name, rateLimit(limit)])),
    DB: fakeD1(),
    MEDIA: fakeR2().bucket,
    ASSETS: viewerFiles,
    ...settings,
  };
}
