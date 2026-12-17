import { readFileSync } from 'node:fs';
import { loadStory, storyEntities } from '@companion-atlas/story';
import { describe, expect, it } from 'vitest';
import { weatherFromMetadata } from '../src/memory/weather.js';
import { deriveModel, mediaThumb } from '../src/model/atlasModel.js';
import { openingMoment, playbackFor } from '../src/renderers/xr/journeyPlayback.js';
import { chosenMode, travelLabel } from '../src/story/travelDisplay.js';
import { isBundledSampleStory, SAMPLE_STORY_URL } from '../src/story/useStory.js';
import { sceneBackground } from '../src/ui/sceneDeck.js';

const publicFile = (url: string) => new URL('../public' + url, import.meta.url);
const story = loadStory(JSON.parse(readFileSync(publicFile(SAMPLE_STORY_URL), 'utf8')));
const { memories, timeline } = deriveModel(story);

describe('the default round-the-world vacation', () => {
  it('is identified as demo data only on Atlas itself', () => {
    const origin = 'https://atlas.example';
    expect(story.id).toBe('world-postcards');
    expect(isBundledSampleStory(SAMPLE_STORY_URL, origin)).toBe(true);
    expect(isBundledSampleStory(origin + SAMPLE_STORY_URL, origin)).toBe(true);
    expect(isBundledSampleStory('https://elsewhere.example' + SAMPLE_STORY_URL, origin)).toBe(false);
    expect(story.description).toMatch(/fictional/i);
  });

  it('has 20 chapters of 15 distinct, narrated map stops each', () => {
    expect(storyEntities(story)).toHaveLength(300);
    expect(memories).toHaveLength(300);
    expect(new Set(memories.map(m => m.id)).size).toBe(300);
    expect(new Set(memories.map(m => [m.lat, m.lon].join())).size).toBe(300);
    expect(new Set(memories.map(m => m.narrative)).size).toBe(300);
    expect(memories.every(m => m.narrative && m.place && m.lat != null && m.lon != null)).toBe(true);
    const provenance = story.provenance;
    const chapters = provenance && 'chapters' in provenance ? provenance.chapters : null;
    expect(chapters).toHaveLength(20);
    expect(chapters).toEqual(memories.filter((_, i) => i % 15 === 0).map(m =>
      expect.objectContaining({ sceneId: m.id, place: m.place, title: expect.any(String) })));
    expect(memories[0].place).toBe(memories.at(-1)?.place);
  });

  it('plays every stop in chronological order in XR, even across the date line', () => {
    const journey = playbackFor(story, memories, false);
    expect(journey?.times).toEqual(memories.map(m => m.timeMs));
    expect(journey?.legs).toHaveLength(299);
    expect(journey?.legs.every(leg => leg.endMs > leg.startMs && leg.mode !== 'invalid')).toBe(true);
    expect(openingMoment(memories, timeline, timeline.startMs).id).toBe(memories[0].id);
    const crossing = journey?.legs.find(leg => leg.from.lon! > 170 && leg.to.lon! < -150);
    expect(crossing?.mode).toBe('flight');
  });

  it('uses the narrated transport for known legs and estimates the rest', () => {
    const { legs } = playbackFor(story, memories, false)!;
    expect(legs.filter(leg => chosenMode(leg) === 'flight')).toHaveLength(17);
    for (const leg of legs) {
      if (leg.to.travelFromPrevious) expect(chosenMode(leg)).toBe(leg.to.travelFromPrevious.mode);
    }
    expect(travelLabel(legs[32 - 2])).toMatch(/^Bus\b/); // Keflavík → BSÍ
    expect(travelLabel(legs[47 - 2])).toMatch(/^Train\b/); // Heathrow → Paddington
    expect(travelLabel(legs[117 - 2])).toMatch(/^Ferry\b/); // Karaköy → Kadıköy
    expect(travelLabel(legs[152 - 2])).toMatch(/^Car\b/); // Taxi from Mumbai airport
    expect(chosenMode(legs[0])).toBe('auto');
  });

  it('supplies illustrative weather for every stop without an archive lookup', () => {
    const weather = memories.map(m => weatherFromMetadata(m.weather));
    expect(weather.every(w => w?.illustrative && w.source === 'embedded')).toBe(true);
    expect(new Set(weather.map(w => w?.code)).size).toBeGreaterThan(5);
  });

  it('shows only the local, credited photograph that belongs at each stop', () => {
    const credits = readFileSync(publicFile('/stories/credits.html'), 'utf8');
    const photos = new Set<string>();
    memories.forEach((memory, i) => {
      const url = mediaThumb(memory);
      expect(sceneBackground(story, story.scenes![i])).toBe(url);
      if (!url) return;
      expect(url).toMatch(/^\/stories\/[a-z0-9_-]+\.jpg$/);
      expect(readFileSync(publicFile(url)).subarray(0, 3).toString('hex')).toBe('ffd8ff');
      expect(credits).toContain('src="' + url.slice('/stories/'.length) + '"');
      photos.add(url);
    });
    expect(photos.size).toBe(61);
  });
});
