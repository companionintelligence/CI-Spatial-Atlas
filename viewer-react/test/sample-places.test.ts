import { readFileSync } from 'node:fs';
import { loadStory, storyEntities } from '@companion-atlas/story';
import { describe, expect, it } from 'vitest';
import { samplePlaceContext } from '../src/story/samplePlaces.js';

const storyText = readFileSync(new URL('../public/stories/world-postcards.json', import.meta.url), 'utf8');
const credits = readFileSync(new URL('../public/stories/credits.html', import.meta.url), 'utf8');
const story = loadStory(JSON.parse(storyText));
const entities = new Map(storyEntities(story).map(item => [item.id, item]));

describe('world postcard place notes', () => {
  it('matches each stop to a cited landmark or its own city, separate from the fictional journal', () => {
    const sources = new Set<string>();
    for (const scene of story.scenes) {
      const context = samplePlaceContext(scene.id)!;
      expect(context.title).toBeTruthy();
      expect(context.description).toBeTruthy();
      expect(context.description).not.toBe(scene.narrative);
      expect(context.source).toBeTruthy();
      const link = new URL(context.url);
      expect(link.protocol).toBe('https:');
      expect(link.username + link.password).toBe('');
      sources.add(link.hostname);
      if (context.scope === 'city') expect(context.title).toBe(scene.place?.split(',')[0]);
      if (scene.itemIds?.some(id => entities.get(id)?.type === 'photo')) expect(context.scope).toBe('landmark');
    }
    expect(sources.size).toBeGreaterThan(50);
  });

  it('explains each New York stop, including the bridge and the clock tower between City Hall and the Battery', () => {
    expect(story.scenes.slice(15, 30).every(scene => samplePlaceContext(scene.id)?.scope === 'landmark')).toBe(true);
    expect(samplePlaceContext('sb-postcard-025')).toMatchObject({
      title: 'Brooklyn Bridge', source: 'NYC Department of Transportation', description: expect.stringContaining('1883'),
    });
    const stop = story.scenes[26]!;
    expect(stop.title).toBe('Two clocks on Broadway');
    expect(samplePlaceContext(stop.id)?.title).toBe('Trinity Church');
    expect(entities.get(stop.itemIds![0]!)).toMatchObject({
      position: stop.camera!.location, media: { url: '/stories/trinity.jpg' },
    });
    expect(credits).toContain('Lerxst15');
    expect(storyText + credits).not.toMatch(/a pause at the pools|memorial\.jpg|9[-/]11 memorial/i);
  });

  it('does not infer a location from an unrelated or out-of-range memory id', () => {
    for (const id of ['sb-postcard-000', 'sb-postcard-301', 'sb-postcard-12', 'note-025', 'sb-postcard-025-old']) {
      expect(samplePlaceContext(id)).toBeUndefined();
    }
  });
});
