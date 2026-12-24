import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildScrapbookStory, gpxToStory, type ScrapbookEntry } from '@companion-atlas/story';
import { journeyLinks, pathCentre, pathViewRadius, storyPaths } from '../src/renderers/xr/pathData.js';
import { deriveModel, type AtlasMemory } from '../src/model/atlasModel.js';

describe('a GPX route carried into WebXR', () => {
  const gpx = readFileSync(new URL('../public/stories/sample-golden-gate-walk.gpx', import.meta.url), 'utf8');
  const story = gpxToStory(gpx);

  it('keeps the track and its geographic centre', () => {
    const paths = storyPaths(story);
    expect(paths.some((path) => path.points.length > 2)).toBe(true);
    const centre = pathCentre(paths);
    expect(centre?.lat).toBeGreaterThan(37);
    expect(centre?.lat).toBeLessThan(38);
    expect(centre?.lon).toBeGreaterThan(-123);
    expect(centre?.lon).toBeLessThan(-122);
    expect(pathViewRadius(paths, centre!)).toBeGreaterThan(1_000);
    expect(pathViewRadius(paths, centre!)).toBeLessThan(2_000);
  });
});

describe('heights in WebXR', () => {
  const height = (step: number, metres: number) => {
    const path = [0, 1, 2].map((i) => ({ lat: 46 + i * step, lon: 7.7, height: metres, time: `2026-01-01T09:0${i}:00Z` }));
    return storyPaths({ schema: 'companion.atlas/story@1', id: 's', title: 'S', scenes: [], items: [{ id: 't', type: 'track', path }] })[0]!.points[1]!.height;
  };

  it('draws a mountain walk on the globe and a flight above it', () => {
    expect(height(0.001, 2500)).toBeUndefined();
    expect(height(0.1, 11_000)).toBe(11_000);
  });
});

describe('scrapbook journey links', () => {
  it('connects dated places with a clearly inferred raised arc', () => {
    const memories = [
      { lat: 64.1, lon: -21.9, timeMs: 1 },
      { lat: 5.6, lon: -0.2, timeMs: 2 },
    ] as AtlasMemory[];
    const [arc] = journeyLinks(memories);
    expect(arc?.inferred).toBe(true);
    expect(arc?.points.length).toBeGreaterThan(20);
    expect(arc?.points[0]?.lat).toBeCloseTo(64.1, 4);
    expect(arc?.points.at(-1)?.lat).toBeCloseTo(5.6, 4);
    expect(Math.max(...arc!.points.map((point) => point.height ?? 0))).toBeGreaterThan(400_000);
  });

  it('draws the newest arcs of a long history, in the order of the journey', () => {
    const memories = Array.from({ length: 2000 }, (_, i) => ({ lat: 0, lon: i * 0.05, timeMs: i })) as AtlasMemory[];
    const arcs = journeyLinks(memories);
    expect(arcs.length).toBeGreaterThan(400);
    expect(arcs.reduce((sum, arc) => sum + arc.points.length - 1, 0)).toBeLessThanOrEqual(6000);
    expect(arcs.at(-1)!.points.at(-1)!.lon).toBeCloseTo(memories.at(-1)!.lon!);
    expect(arcs[0]!.points.at(-1)!.lon).toBeCloseTo(arcs[1]!.points[0]!.lon);
  });

  it('draws one arc between a home with many memories and each place away from it, and keeps those of a scrapbook', () => {
    const memories = Array.from({ length: 200 }, (_, i) => (i % 20 === 19
      ? { lat: 48.85, lon: 2.35, timeMs: i * 3_600_000 }
      : { lat: 40 + (i % 7) * 0.01, lon: -73 + (i % 5) * 0.01, timeMs: i * 3_600_000 })) as AtlasMemory[];
    const arcs = journeyLinks(memories);
    expect(arcs).toHaveLength(1);
    expect(arcs[0]!.points[0]!.lat).toBeCloseTo(40.03, 1);
    expect(arcs[0]!.points.at(-1)!.lat).toBeCloseTo(48.85);
    expect(journeyLinks(memories.slice(0, 40), true).length).toBeGreaterThan(30);
  });
});

describe('saved scrapbook connections in XR', () => {
  const stop = (id: string, lon: number, minutes: number, fields?: Partial<ScrapbookEntry>): ScrapbookEntry => ({
    id, title: id, lat: 0, lon, timeMs: minutes * 60_000, ...fields,
  });
  const a = stop('a', 0, 0);

  it('shows short walks and uses the saved transport label only on the chosen pair', () => {
    const b = stop('b', 0.004, 6);
    const c = stop('c', 0.7, 66, { travelFromPrevious: { fromId: 'b', mode: 'train' } });
    const story = buildScrapbookStory([c, b, a]);
    const paths = storyPaths(story, deriveModel(story).memories);
    expect(paths.map(path => path.title)).toEqual(['Possible walk', 'Train · Selected']);
    expect(paths.every(p => p.inferred)).toBe(true);
    expect(paths[0]!.points.at(-1)!.lon).toBeCloseTo(b.lon!, 5);
    expect(storyPaths(story)).toEqual([]); // Route controls see only actual geometry.
  });

  it('does not connect across a hidden leg or an unlocated stop', () => {
    const story = buildScrapbookStory([
      a, stop('b', 0.1, 30, { travelFromPrevious: { fromId: 'a', mode: 'skip' } }),
      stop('c', 0.2, 60), stop('d', 0.3, 90, { lat: undefined }),
      stop('e', 0.4, 120), stop('f', 0.5, 150),
    ]);
    const lines = storyPaths(story, deriveModel(story).memories);
    expect(lines).toHaveLength(2);
    expect(lines[0]!.points[0]!.lon).toBeCloseTo(0.1);
    expect(lines[0]!.points.at(-1)!.lon).toBeCloseTo(0.2);
    expect(lines[1]!.points[0]!.lon).toBeCloseTo(0.4);
    expect(lines[1]!.points.at(-1)!.lon).toBeCloseTo(0.5);
  });

  it('omits stays, synthetic times, implausible travel and long gaps', () => {
    for (const b of [
      stop('b', 0.0001, 30), stop('b', 0.1, 30, { timeEstimated: true }),
      stop('b', 12, 1), stop('b', 10, 1440),
    ]) {
      const story = buildScrapbookStory([a, b]);
      expect(storyPaths(story, deriveModel(story).memories)).toEqual([]);
    }
  });

  it('prefers a recorded GPX track and keeps ordinary story arcs unchanged', () => {
    const gpx = readFileSync(new URL('../public/stories/sample-golden-gate-walk.gpx', import.meta.url), 'utf8');
    const story = buildScrapbookStory([a, stop('b', 0.1, 30)]);
    const memories = deriveModel(story).memories;
    const tracked = { ...story, items: gpxToStory(gpx).items };
    const paths = storyPaths(tracked, memories);
    expect(paths.length).toBeGreaterThan(0);
    expect(paths).toEqual(storyPaths(tracked));
    expect(paths.every(path => !path.inferred)).toBe(true);
    expect(storyPaths({ ...story, provenance: undefined }, memories)).toEqual(journeyLinks(memories));
  });
});
