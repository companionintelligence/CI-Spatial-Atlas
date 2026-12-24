/** Durable StoryStore + JobStore in one SQLite file, which the Atlas API and the stdio MCP server may share. */
import { randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import type { Layer, MediaItem, Scene, Story } from './schema.js';
import {
  InMemoryStore, jobCutoff, type Job, type JobKind, type JobStore, type StoryListQuery, type StoryPatch, type StoryStore,
  type StorySummary,
} from './store.js';
import { listStoriesSql, STORY_OWNER, STORY_VISIBILITY } from './story-sql.js';

const now = () => new Date().toISOString();

const JOB_STORY = `json_extract(doc, '$.storyId')`;

export class SqliteStore implements StoryStore, JobStore {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    if (!path || path === ':memory:') throw new Error('ATLAS_DB_PATH must name a durable SQLite file');
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path);
    chmodSync(path, 0o600);
    this.db.exec('PRAGMA busy_timeout = 5000');
    try {
      this.db.exec('PRAGMA journal_mode = WAL');
    } catch (error) {
      // Two servers may make the same new file at once, and here SQLite does not wait for the other
      // one. The file keeps its journal mode, so the switch that goes through counts for both.
      if (!/database is locked/.test(String(error))) throw error;
    }
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS stories (
        id TEXT PRIMARY KEY,
        updated_at TEXT NOT NULL,
        doc TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS stories_updated_at ON stories (updated_at);
      CREATE INDEX IF NOT EXISTS stories_owner ON stories (${STORY_OWNER}, updated_at);
      CREATE INDEX IF NOT EXISTS stories_visibility ON stories (${STORY_VISIBILITY}, updated_at);
      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY,
        updated_at TEXT NOT NULL,
        doc TEXT NOT NULL
      );
    `);
  }

  close(): void { this.db.close(); }

  private transact<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  private story(id: string): Story | null {
    const row = this.db.prepare('SELECT doc FROM stories WHERE id = ?').get(id) as { doc: string } | undefined;
    return row ? JSON.parse(row.doc) as Story : null;
  }

  async createStory(input: Partial<Story> & Pick<Story, 'title'>): Promise<Story> {
    const timestamp = now();
    const story: Story = {
      schema: 'companion.atlas/story@1',
      id: input.id ?? `story_${randomUUID()}`,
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
    this.db.prepare('INSERT INTO stories (id, updated_at, doc) VALUES (?, ?, ?)')
      .run(story.id, timestamp, JSON.stringify(story));
    return story;
  }

  async getStory(id: string): Promise<Story | null> { return this.story(id); }

  async listStories(query?: StoryListQuery): Promise<StorySummary[]> {
    const { sql, values } = listStoriesSql(query);
    return this.db.prepare(sql).all(...values) as unknown as StorySummary[];
  }

  async storiesOwnedBy(subject: string): Promise<Story[]> {
    const rows = this.db.prepare(`SELECT doc FROM stories WHERE ${STORY_OWNER} = ?`).all(subject) as Array<{ doc: string }>;
    return rows.map(({ doc }) => JSON.parse(doc) as Story);
  }

  async updateStory(id: string, patch: StoryPatch): Promise<Story | null> {
    return this.transact(() => {
      const current = this.story(id);
      if (!current) return null;
      const updatedAt = now();
      const next: Story = { ...current, ...(typeof patch === 'function' ? patch(current) : patch), id, updatedAt };
      this.db.prepare('UPDATE stories SET updated_at = ?, doc = ? WHERE id = ?')
        .run(updatedAt, JSON.stringify(next), id);
      return next;
    });
  }

  async deleteStory(id: string): Promise<boolean> {
    return this.transact(() => {
      this.db.prepare(`DELETE FROM jobs WHERE ${JOB_STORY} = ?`).run(id);
      return Number(this.db.prepare('DELETE FROM stories WHERE id = ?').run(id).changes) > 0;
    });
  }

  async deleteAccount(subject: string): Promise<void> {
    this.transact(() => {
      this.db.prepare(`DELETE FROM jobs WHERE ${JOB_STORY} IN (SELECT id FROM stories WHERE ${STORY_OWNER} = ?)`).run(subject);
      this.db.prepare(`DELETE FROM stories WHERE ${STORY_OWNER} = ?`).run(subject);
    });
  }

  async addMedia(storyId: string, media: MediaItem[]): Promise<MediaItem[] | null> {
    return this.transact(() => {
      const story = this.story(storyId);
      if (!story) return null;
      story.media = [...story.media, ...media];
      story.updatedAt = now();
      this.db.prepare('UPDATE stories SET updated_at = ?, doc = ? WHERE id = ?')
        .run(story.updatedAt, JSON.stringify(story), storyId);
      return media;
    });
  }

  async addScene(storyId: string, scene: Scene): Promise<Scene | null> {
    return this.transact(() => {
      const story = this.story(storyId);
      if (!story) return null;
      story.scenes.push(scene);
      story.updatedAt = now();
      this.db.prepare('UPDATE stories SET updated_at = ?, doc = ? WHERE id = ?')
        .run(story.updatedAt, JSON.stringify(story), storyId);
      return scene;
    });
  }

  async addLayer(storyId: string, layer: Layer): Promise<Story | null> {
    return this.updateStory(storyId, ({ layers = [] }) => ({ layers: [...layers, layer] }));
  }

  async enqueue(kind: JobKind, storyId?: string): Promise<Job> {
    const timestamp = now();
    const job: Job = {
      id: `job_${randomUUID()}`, kind, state: 'queued', storyId,
      progress: 0, createdAt: timestamp, updatedAt: timestamp,
    };
    this.db.prepare('DELETE FROM jobs WHERE updated_at < ?').run(jobCutoff());
    this.db.prepare('INSERT INTO jobs (id, updated_at, doc) VALUES (?, ?, ?)')
      .run(job.id, job.updatedAt, JSON.stringify(job));
    return job;
  }

  async get(id: string): Promise<Job | null> {
    const row = this.db.prepare('SELECT doc FROM jobs WHERE id = ?').get(id) as { doc: string } | undefined;
    return row ? JSON.parse(row.doc) as Job : null;
  }

  async update(id: string, patch: Partial<Job>): Promise<Job | null> {
    return this.transact(() => {
      const row = this.db.prepare('SELECT doc FROM jobs WHERE id = ?').get(id) as { doc: string } | undefined;
      if (!row) return null;
      const next: Job = { ...JSON.parse(row.doc) as Job, ...patch, id, updatedAt: now() };
      this.db.prepare('UPDATE jobs SET updated_at = ?, doc = ? WHERE id = ?')
        .run(next.updatedAt, JSON.stringify(next), id);
      return next;
    });
  }
}

/** Deployed containers fail closed if the durable path is not configured. */
export function apiStoreFromEnv(env: NodeJS.ProcessEnv = process.env): StoryStore & JobStore {
  if (env.ATLAS_DB_PATH) {
    try {
      return new SqliteStore(env.ATLAS_DB_PATH);
    } catch (cause) {
      // SQLite says "unable to open database file", and not which one.
      throw new Error(`Atlas cannot open ${env.ATLAS_DB_PATH}, the file that ATLAS_DB_PATH names: ${(cause as Error).message}`, { cause });
    }
  }
  if (env.NODE_ENV === 'production') {
    throw new Error('Atlas does not start in production without a file to keep stories in. Set ATLAS_DB_PATH to its path.');
  }
  return new InMemoryStore();
}
