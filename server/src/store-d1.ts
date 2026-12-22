/**
 * D1-backed StoryStore + JobStore — the Cloudflare Worker deployment's
 * durable equivalent of `InMemoryStore` (store.ts).
 *
 * One JSON document per row (see migrations/0001_init.sql for why: a
 * relational model of a shape that is still changing would be premature).
 * `updated_at` is denormalized onto the row so `listStories` can sort without
 * deserializing every document first. The two fields queries do look into, the
 * owner and the visibility, are indexed in place (migrations/0002).
 *
 * Not a drop-in swap for `InMemoryStore` at the type level — D1 is
 * network I/O, so this satisfies the same `StoryStore`/`JobStore`
 * interfaces but is constructed with a `D1Database` binding rather than
 * being a bare class with no dependencies.
 */

import { randomUUID } from 'node:crypto';
import type { Layer, MediaItem, Scene, Story } from './schema.js';
import {
  jobCutoff, type Job, type JobKind, type JobStore, type StoryListQuery, type StoryPatch, type StoryStore, type StorySummary,
} from './store.js';
import { listStoriesSql, STORY_OWNER } from './story-sql.js';

const now = () => new Date().toISOString();

/** How often a change is tried when others change the same story at that moment. One of them gets through each time. */
const CHANGE_TRIES = 20;

export class D1Store implements StoryStore, JobStore {
  constructor(private readonly db: D1Database) {}

  async createStory(input: Partial<Story> & Pick<Story, 'title'>): Promise<Story> {
    const id = input.id ?? `story_${randomUUID()}`;
    const timestamp = now();
    const story: Story = {
      schema: 'companion.atlas/story@1',
      id,
      title: input.title,
      description: input.description,
      author: input.author,
      createdAt: input.createdAt ?? timestamp,
      updatedAt: timestamp,
      basemap: input.basemap,
      timeline: input.timeline,
      media: input.media ?? [],
      layers: input.layers ?? [],
      scenes: input.scenes ?? [],
      access: input.access ?? { visibility: 'private' },
      provenance: input.provenance,
    };
    await this.db
      .prepare('INSERT INTO stories (id, created_at, updated_at, doc) VALUES (?, ?, ?, ?)')
      .bind(id, story.createdAt, story.updatedAt, JSON.stringify(story))
      .run();
    return story;
  }

  async getStory(id: string): Promise<Story | null> {
    const row = await this.db.prepare('SELECT doc FROM stories WHERE id = ?').bind(id).first<{ doc: string }>();
    return row ? (JSON.parse(row.doc) as Story) : null;
  }

  async listStories(query?: StoryListQuery): Promise<StorySummary[]> {
    const { sql, values } = listStoriesSql(query);
    const { results } = await this.db.prepare(sql).bind(...values).all<StorySummary>();
    return results ?? [];
  }

  async storiesOwnedBy(subject: string): Promise<Story[]> {
    const { results } = await this.db
      .prepare(`SELECT doc FROM stories WHERE ${STORY_OWNER} = ?`)
      .bind(subject)
      .all<{ doc: string }>();
    return (results ?? []).map((r) => JSON.parse(r.doc) as Story);
  }

  /**
   * Change a story as it is at that moment. D1 has no transaction that spans a read and a write, so
   * the write goes through only while the story is still the one that was read, and otherwise starts
   * again from the new one.
   */
  private async change(id: string, edit: (story: Story) => Partial<Story>): Promise<Story | null> {
    for (let tries = 0; tries < CHANGE_TRIES; tries++) {
      const row = await this.db.prepare('SELECT doc FROM stories WHERE id = ?').bind(id).first<{ doc: string }>();
      if (!row) return null;
      const story = JSON.parse(row.doc) as Story;
      const next: Story = { ...story, ...edit(story), id, updatedAt: now() };
      const { meta } = await this.db
        .prepare('UPDATE stories SET updated_at = ?, doc = ? WHERE id = ? AND doc = ?')
        .bind(next.updatedAt, JSON.stringify(next), id, row.doc)
        .run();
      if (meta.changes) return next;
    }
    throw new Error(`Story ${id} did not hold still for a change`);
  }

  async updateStory(id: string, patch: StoryPatch): Promise<Story | null> {
    return this.change(id, typeof patch === 'function' ? patch : () => patch);
  }

  async deleteStory(id: string): Promise<boolean> {
    const [, result] = await this.db.batch([
      this.db.prepare('DELETE FROM jobs WHERE story_id = ?').bind(id),
      this.db.prepare('DELETE FROM stories WHERE id = ?').bind(id),
    ]);
    return (result.meta.changes ?? 0) > 0;
  }

  async deleteAccount(subject: string): Promise<void> {
    await this.db.batch([
      this.db
        .prepare(`DELETE FROM jobs WHERE story_id IN (SELECT id FROM stories WHERE ${STORY_OWNER} = ?)`)
        .bind(subject),
      this.db.prepare(`DELETE FROM stories WHERE ${STORY_OWNER} = ?`).bind(subject),
      this.db.prepare('DELETE FROM uploads WHERE subject = ?').bind(subject),
    ]);
  }

  /** Count an upload towards its owner's total. False, with nothing counted, when it does not fit. */
  async reserveUpload(key: string, subject: string, bytes: number, maxTotal: number): Promise<boolean> {
    // One statement, so two uploads at once cannot both take the last of the space.
    const result = await this.db
      .prepare(
        `INSERT INTO uploads (key, subject, bytes, created_at)
         SELECT ?, ?, ?, ? WHERE (SELECT COALESCE(SUM(bytes), 0) FROM uploads WHERE subject = ?) + ? <= ?`,
      )
      .bind(key, subject, bytes, now(), subject, bytes, maxTotal)
      .run();
    return (result.meta.changes ?? 0) > 0;
  }

  async forgetUploads(keys: string[]): Promise<void> {
    // The keys go in as one JSON value, because D1 binds at most 100.
    await this.db
      .prepare('DELETE FROM uploads WHERE key IN (SELECT value FROM json_each(?))')
      .bind(JSON.stringify(keys))
      .run();
  }

  async addMedia(storyId: string, media: MediaItem[]): Promise<MediaItem[] | null> {
    return (await this.change(storyId, (story) => ({ media: [...story.media, ...media] }))) && media;
  }

  async addScene(storyId: string, scene: Scene): Promise<Scene | null> {
    return (await this.change(storyId, (story) => ({ scenes: [...story.scenes, scene] }))) && scene;
  }

  async addLayer(storyId: string, layer: Layer): Promise<Story | null> {
    return this.change(storyId, ({ layers = [] }) => ({ layers: [...layers, layer] }));
  }

  async enqueue(kind: JobKind, storyId?: string): Promise<Job> {
    const id = `job_${randomUUID()}`;
    const timestamp = now();
    const job: Job = {
      id,
      kind,
      state: 'queued',
      storyId,
      progress: 0,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    await this.db.batch([
      this.db.prepare('DELETE FROM jobs WHERE updated_at < ?').bind(jobCutoff()),
      this.db
        .prepare('INSERT INTO jobs (id, story_id, created_at, updated_at, doc) VALUES (?, ?, ?, ?, ?)')
        .bind(id, storyId ?? null, timestamp, timestamp, JSON.stringify(job)),
    ]);
    return job;
  }

  async get(id: string): Promise<Job | null> {
    const row = await this.db.prepare('SELECT doc FROM jobs WHERE id = ?').bind(id).first<{ doc: string }>();
    return row ? (JSON.parse(row.doc) as Job) : null;
  }

  async update(id: string, patch: Partial<Job>): Promise<Job | null> {
    const existing = await this.get(id);
    if (!existing) return null;
    const next: Job = { ...existing, ...patch, id, updatedAt: now() };
    await this.db
      .prepare('UPDATE jobs SET updated_at = ?, doc = ? WHERE id = ?')
      .bind(next.updatedAt, JSON.stringify(next), id)
      .run();
    return next;
  }
}
