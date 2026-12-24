/**
 * Story + job persistence.
 *
 * The scaffold ships an in-memory implementation so the API and MCP server run
 * with zero infrastructure. Production swaps this for Postgres (stories,
 * scenes, media) + Redis/BullMQ (jobs) + S3 (media + generated tiles),
 * all wired in docker-compose.yml. Keep callers behind these interfaces.
 */

import { randomUUID } from 'node:crypto';
import type { Layer, MediaItem, Scene, Story } from './schema.js';

export type JobKind = 'ingest' | 'reconstruct' | 'tile' | 'compose' | 'publish';
export type JobState = 'queued' | 'running' | 'succeeded' | 'failed';

export interface Job {
  id: string;
  kind: JobKind;
  state: JobState;
  storyId?: string;
  progress: number; // 0..1
  detail?: string;
  result?: unknown;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

/** The most stories one list answers with. */
export const STORY_PAGE = 100;

export interface StoryListQuery {
  /** Whose own stories to list beside the public ones. Leave it out for everyone's. */
  reader?: string;
  /** The last story already listed. The answer starts with the one after it. */
  after?: { updatedAt: string; id: string };
}

/** What a list tells about one story. */
export interface StorySummary {
  id: string;
  title: string;
  scenes: number;
  updatedAt: string;
  visibility: NonNullable<Story['access']>['visibility'] | null;
  owner: string | null;
}

/**
 * What to change in a story. A function gets the story as it is when the change is made, and may be
 * called again when another change came first.
 */
export type StoryPatch = Partial<Story> | ((story: Story) => Partial<Story>);

export interface StoryStore {
  createStory(input: Partial<Story> & Pick<Story, 'title'>): Promise<Story>;
  getStory(id: string): Promise<Story | null>;
  /** One page of stories, the latest change first. */
  listStories(query?: StoryListQuery): Promise<StorySummary[]>;
  storiesOwnedBy(subject: string): Promise<Story[]>;
  updateStory(id: string, patch: StoryPatch): Promise<Story | null>;
  /** Deletes the story and its jobs. */
  deleteStory(id: string): Promise<boolean>;
  /** Deletes every row kept for one account. */
  deleteAccount(subject: string): Promise<void>;
  addMedia(storyId: string, media: MediaItem[]): Promise<MediaItem[] | null>;
  addScene(storyId: string, scene: Scene): Promise<Scene | null>;
  /** Adds a layer after the others, and answers with the story that has them all. */
  addLayer(storyId: string, layer: Layer): Promise<Story | null>;
}

export interface JobStore {
  /** Adds a job, and deletes those that nothing has touched since `jobCutoff()`. */
  enqueue(kind: JobKind, storyId?: string): Promise<Job>;
  get(id: string): Promise<Job | null>;
  update(id: string, patch: Partial<Job>): Promise<Job | null>;
}

const now = () => new Date().toISOString();

const JOB_DAYS = 30;

export const jobCutoff = () => new Date(Date.now() - JOB_DAYS * 24 * 60 * 60 * 1000).toISOString();

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const newestFirst = (a: Pick<Story, 'id' | 'updatedAt'>, b: Pick<Story, 'id' | 'updatedAt'>) =>
  compare(b.updatedAt ?? '', a.updatedAt ?? '') || compare(b.id, a.id);

export class InMemoryStore implements StoryStore, JobStore {
  private stories = new Map<string, Story>();
  private jobs = new Map<string, Job>();

  async createStory(input: Partial<Story> & Pick<Story, 'title'>): Promise<Story> {
    const id = input.id ?? `story_${randomUUID()}`;
    const story: Story = {
      schema: 'companion.atlas/story@1',
      id,
      title: input.title,
      description: input.description,
      author: input.author,
      createdAt: input.createdAt ?? now(),
      updatedAt: now(),
      basemap: input.basemap,
      timeline: input.timeline,
      media: input.media ?? [],
      layers: input.layers ?? [],
      scenes: input.scenes ?? [],
      access: input.access ?? { visibility: 'private' },
      provenance: input.provenance
    };
    this.stories.set(id, story);
    return story;
  }

  async getStory(id: string): Promise<Story | null> {
    return this.stories.get(id) ?? null;
  }

  async listStories({ reader, after }: StoryListQuery = {}): Promise<StorySummary[]> {
    return [...this.stories.values()]
      .filter((s) => reader === undefined || s.access?.visibility === 'public' || s.access?.oidcSubject === reader)
      .filter((s) => !after || newestFirst(s, after) > 0)
      .sort(newestFirst)
      .slice(0, STORY_PAGE)
      .map((s) => ({
        id: s.id,
        title: s.title,
        scenes: s.scenes.length,
        updatedAt: s.updatedAt ?? '',
        visibility: s.access?.visibility ?? null,
        owner: s.access?.oidcSubject ?? null,
      }));
  }

  async storiesOwnedBy(subject: string): Promise<Story[]> {
    return [...this.stories.values()].filter((s) => s.access?.oidcSubject === subject);
  }

  async updateStory(id: string, patch: StoryPatch): Promise<Story | null> {
    const story = this.stories.get(id);
    if (!story) return null;
    const next = { ...story, ...(typeof patch === 'function' ? patch(story) : patch), id, updatedAt: now() };
    this.stories.set(id, next);
    return next;
  }

  async deleteStory(id: string): Promise<boolean> {
    for (const job of this.jobs.values()) if (job.storyId === id) this.jobs.delete(job.id);
    return this.stories.delete(id);
  }

  async deleteAccount(subject: string): Promise<void> {
    for (const story of await this.storiesOwnedBy(subject)) await this.deleteStory(story.id);
  }

  async addMedia(storyId: string, media: MediaItem[]): Promise<MediaItem[] | null> {
    const story = this.stories.get(storyId);
    if (!story) return null;
    story.media = [...story.media, ...media];
    story.updatedAt = now();
    return media;
  }

  async addScene(storyId: string, scene: Scene): Promise<Scene | null> {
    const story = this.stories.get(storyId);
    if (!story) return null;
    story.scenes.push(scene);
    story.updatedAt = now();
    return scene;
  }

  async addLayer(storyId: string, layer: Layer): Promise<Story | null> {
    return this.updateStory(storyId, ({ layers = [] }) => ({ layers: [...layers, layer] }));
  }

  async enqueue(kind: JobKind, storyId?: string): Promise<Job> {
    for (const old of this.jobs.values()) if (old.updatedAt < jobCutoff()) this.jobs.delete(old.id);
    const id = `job_${randomUUID()}`;
    const job: Job = {
      id,
      kind,
      state: 'queued',
      storyId,
      progress: 0,
      createdAt: now(),
      updatedAt: now()
    };
    this.jobs.set(id, job);
    return job;
  }

  async get(id: string): Promise<Job | null> {
    return this.jobs.get(id) ?? null;
  }

  async update(id: string, patch: Partial<Job>): Promise<Job | null> {
    const job = this.jobs.get(id);
    if (!job) return null;
    const next = { ...job, ...patch, id, updatedAt: now() };
    this.jobs.set(id, next);
    return next;
  }
}
