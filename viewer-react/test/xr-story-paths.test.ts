import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { gpxToStory } from '@companion-atlas/story';
import { journeyLinks, pathCentre, pathViewRadius, storyPaths } from '../src/renderers/xr/pathData.js';
import type { AtlasMemory } from '../src/model/atlasModel.js';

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
});
