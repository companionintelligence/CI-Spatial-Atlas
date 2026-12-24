import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { afterEach, describe, expect, it } from 'vitest';

import type { MediaItem, Scene } from '../src/schema.js';
import { InMemoryStore } from '../src/store.js';
import { apiStoreFromEnv, SqliteStore } from '../src/store-sqlite.js';

const open: SqliteStore[] = [];
const folders: string[] = [];

function database(): { path: string; store: SqliteStore } {
  const folder = mkdtempSync(join(tmpdir(), 'atlas-store-'));
  folders.push(folder);
  const path = join(folder, 'atlas.db');
  const store = new SqliteStore(path);
  open.push(store);
  return { path, store };
}

afterEach(() => {
  for (const store of open.splice(0)) store.close();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe('container SQLite store', () => {
  it('retains owned stories, media, scenes and jobs across process reopen', async () => {
    const { path, store } = database();
    const story = await store.createStory({ title: 'Trip', access: { visibility: 'private', oidcSubject: 'alice' } });
    const media = { id: 'photo-1', kind: 'image', uri: 'https://example.test/photo.jpg' } as MediaItem;
    const scene = { id: 'scene-1', title: 'Arrival' } as Scene;
    expect(await store.addMedia(story.id, [media])).toEqual([media]);
    expect(await store.addScene(story.id, scene)).toEqual(scene);
    const job = await store.enqueue('ingest', story.id);
    await store.update(job.id, { state: 'succeeded', progress: 1 });
    store.close();
    open.pop();

    const reopened = new SqliteStore(path);
    open.push(reopened);
    expect((await reopened.getStory(story.id))?.access?.oidcSubject).toBe('alice');
    expect((await reopened.getStory(story.id))?.media).toEqual([media]);
    expect((await reopened.getStory(story.id))?.scenes).toEqual([scene]);
    expect((await reopened.listStories()).map((item) => item.id)).toEqual([story.id]);
    expect(await reopened.get(job.id)).toMatchObject({ state: 'succeeded', progress: 1, storyId: story.id });

    expect((await reopened.updateStory(story.id, { title: 'Edited' }))?.title).toBe('Edited');
    expect(await reopened.deleteStory(story.id)).toBe(true);
    expect(await reopened.getStory(story.id)).toBeNull();
  });

  it('opens a new file while another server is still making it', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'atlas-store-'));
    folders.push(folder);
    const path = join(folder, 'atlas.db');
    const other = new Worker(
      `const { DatabaseSync } = require('node:sqlite');
       const { parentPort, workerData } = require('node:worker_threads');
       const db = new DatabaseSync(workerData);
       db.exec('PRAGMA busy_timeout = 5000'); // As the server itself does.
       db.exec('BEGIN IMMEDIATE');
       parentPort.postMessage('making it');
       setTimeout(() => { db.exec('COMMIT'); db.close(); }, 100);`,
      { eval: true, workerData: path },
    );
    await new Promise((resolve) => other.once('message', resolve));

    const store = new SqliteStore(path);
    open.push(store);
    expect((await store.createStory({ title: 'Trip' })).title).toBe('Trip');
  });

  it('says which file it cannot open', () => {
    const folder = mkdtempSync(join(tmpdir(), 'atlas-store-'));
    folders.push(folder);
    expect(() => apiStoreFromEnv({ ATLAS_DB_PATH: folder })).toThrow(folder);
  });

  it('fails closed in production without a durable path', () => {
    expect(() => apiStoreFromEnv({ NODE_ENV: 'production' })).toThrow(/ATLAS_DB_PATH/);
    expect(apiStoreFromEnv({ NODE_ENV: 'development' })).toBeInstanceOf(InMemoryStore);
    expect(() => new SqliteStore(':memory:')).toThrow(/durable SQLite file/);
  });
});
