import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it, expect, beforeEach, vi } from 'vitest';
import { InMemoryStore, STORY_PAGE, type JobStore, type StoryStore } from '../src/store.js';
import { D1Store } from '../src/store-d1.js';
import { SqliteStore } from '../src/store-sqlite.js';
import type { Layer, MediaItem, Scene } from '../src/schema.js';
import { fakeD1 } from './fake-worker-env.js';

describe('InMemoryStore', () => {
  let s: InMemoryStore;
  beforeEach(() => {
    s = new InMemoryStore();
  });

  it('creates, gets, lists, updates and deletes a story', async () => {
    const story = await s.createStory({ title: 'T' });
    expect(story.id).toMatch(/^story_/);
    expect(story.schema).toBe('companion.atlas/story@1');
    expect(story.access).toEqual({ visibility: 'private' });
    expect(await s.getStory(story.id)).toEqual(story);
    expect(await s.listStories()).toHaveLength(1);

    const up = await s.updateStory(story.id, { title: 'T2' });
    expect(up?.title).toBe('T2');
    expect(up?.id).toBe(story.id); // id is preserved across update

    expect(await s.deleteStory(story.id)).toBe(true);
    expect(await s.getStory(story.id)).toBeNull();
    expect(await s.updateStory(story.id, { title: 'x' })).toBeNull();
  });

  it('adds media + scenes, and returns null for a missing story', async () => {
    const story = await s.createStory({ title: 'T' });
    const media = { id: 'm', kind: 'image', uri: 'u' } as MediaItem;
    expect(await s.addMedia(story.id, [media])).toEqual([media]);
    expect((await s.getStory(story.id))!.media).toHaveLength(1);

    const scene = { id: 'sc', title: 'a' } as Scene;
    expect((await s.addScene(story.id, scene))?.id).toBe('sc');
    expect((await s.getStory(story.id))!.scenes).toHaveLength(1);

    expect(await s.addMedia('missing', [media])).toBeNull();
    expect(await s.addScene('missing', scene)).toBeNull();
  });

  it('enqueues and updates jobs', async () => {
    const job = await s.enqueue('ingest', 'story_x');
    expect(job.state).toBe('queued');
    expect(job.progress).toBe(0);
    const done = await s.update(job.id, { state: 'succeeded', progress: 1 });
    expect(done?.state).toBe('succeeded');
    expect(await s.get(job.id)).toEqual(done);
    expect(await s.update('missing', { state: 'failed' })).toBeNull();
  });
});

// What the routes rely on, whichever store a deployment runs on.
describe.each([
  ['InMemoryStore', () => new InMemoryStore()],
  ['SqliteStore', (folder: string) => new SqliteStore(join(folder, 'atlas.db'))],
  ['D1Store', () => new D1Store(fakeD1())],
] as Array<[string, (folder: string) => StoryStore & JobStore]>)('%s', (_name, create) => {
  let folder: string;
  let store: StoryStore & JobStore;

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'atlas-store-'));
    store = create(folder);
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    if (store instanceof SqliteStore) store.close();
    rmSync(folder, { recursive: true, force: true });
  });

  const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
  const story = (visibility: 'private' | 'unlisted' | 'public', oidcSubject?: string) =>
    store.createStory({ title: 'Trip', access: { visibility, oidcSubject } });
  const ids = (stories: Array<{ id: string }>) => stories.map((s) => s.id);

  it('lists one page at a time, the latest change first, and no story twice', async () => {
    const made: string[] = [];
    // Two at a time in the same millisecond, so that a page can end between them.
    for (let i = 0; i <= STORY_PAGE; i++) {
      made.push((await story('public')).id);
      if (i % 2) later(1);
    }
    later(1);
    await store.updateStory(made[0], { title: 'Edited' });

    const first = await store.listStories();
    const { id, updatedAt } = first[STORY_PAGE - 1];
    const second = await store.listStories({ after: { id, updatedAt } });
    expect(first).toHaveLength(STORY_PAGE);
    expect(first[0].id).toBe(made[0]);
    expect(ids([...first, ...second]).sort()).toEqual([...made].sort());
  });

  it('keeps every change when several arrive at the same moment', async () => {
    const { id } = await story('public', 'alice');
    const photos = ['a', 'b', 'c'].map((name) => ({ id: name, kind: 'image', uri: name }) as MediaItem);
    await Promise.all([
      ...photos.map((photo) => store.addMedia(id, [photo])),
      store.addScene(id, { id: 'arrival', title: 'Arrival' } as Scene),
      store.updateStory(id, { access: { visibility: 'private', oidcSubject: 'alice' } }),
    ]);

    const kept = (await store.getStory(id))!;
    expect(ids(kept.media).sort()).toEqual(['a', 'b', 'c']);
    expect(ids(kept.scenes)).toEqual(['arrival']);
    expect(kept.access?.visibility).toBe('private');
  });

  it('adds a layer after the others, also when two arrive at the same moment', async () => {
    const [coast, route, harbors] = ['coast', 'route', 'harbors'].map((id) => ({ id, kind: 'geojson' }) as Layer);
    const { id, updatedAt } = await store.createStory({ title: 'Trip', layers: [coast] });
    later(1);
    const [, last] = await Promise.all([store.addLayer(id, route), store.addLayer(id, harbors)]);

    expect(last?.layers).toEqual([coast, route, harbors]);
    expect(await store.getStory(id)).toEqual(last);
    expect(Date.parse(last!.updatedAt!)).toBeGreaterThan(Date.parse(updatedAt!));
    expect(await store.addLayer('missing', route)).toBeNull();
  });

  it('works a change out from the story as it is when the change is made', async () => {
    const { id } = await store.createStory({ title: 'Trip', description: 'Day' });
    const append = (text: string) => store.updateStory(id, ({ description }) => ({ description: `${description} ${text}` }));
    await Promise.all([append('one'), append('two')]);
    expect(await store.getStory(id)).toMatchObject({ title: 'Trip', description: 'Day one two' });
  });

  it('lists the public stories and the reader’s own', async () => {
    const [mine, open] = [await story('private', 'alice'), await story('public', 'bob')];
    await story('unlisted', 'bob');
    await story('private');

    expect(ids(await store.listStories({ reader: 'alice' })).sort()).toEqual([mine.id, open.id].sort());
    expect(await store.listStories({ reader: 'anonymous' })).toEqual([
      { id: open.id, title: 'Trip', scenes: 0, updatedAt: open.updatedAt, visibility: 'public', owner: 'bob' },
    ]);
    expect(ids(await store.storiesOwnedBy('alice'))).toEqual([mine.id]);
  });

  it('deletes a story with its jobs, and an account with all of its stories', async () => {
    const [one, two, theirs] = [await story('public', 'alice'), await story('private', 'alice'), await story('private', 'bob')];
    const jobs = [];
    for (const { id } of [one, two, theirs]) jobs.push((await store.enqueue('reconstruct', id)).id);

    expect(await store.deleteStory(one.id)).toBe(true);
    expect(await store.get(jobs[0])).toBeNull();
    expect(await store.get(jobs[1])).not.toBeNull();

    await store.deleteAccount('alice');
    expect(await store.getStory(two.id)).toBeNull();
    expect(await store.get(jobs[1])).toBeNull();
    expect(await store.getStory(theirs.id)).not.toBeNull();
    expect(await store.get(jobs[2])).not.toBeNull();
  });

  it('forgets a job that nothing has touched for 30 days', async () => {
    const [idle, busy] = [await store.enqueue('ingest'), await store.enqueue('ingest')];
    later(29 * 24 * 60 * 60 * 1000);
    await store.update(busy.id, { state: 'running' });
    await store.enqueue('ingest');
    expect(await store.get(idle.id)).not.toBeNull();

    later(2 * 24 * 60 * 60 * 1000);
    await store.enqueue('ingest');
    expect(await store.get(idle.id)).toBeNull();
    expect(await store.get(busy.id)).not.toBeNull();
  });
});
