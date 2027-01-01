/**
 * The Timeline visits layer: what it asks Memory for, what it makes of the answer, what it does with
 * a Memory from before `excludeEventTypes` and how it follows the camera. All against the fake
 * Memory on 127.0.0.1, with made-up visits in Lisbon.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchMemoryStory } from '../src/memory/client.js';
import { resetMemoryCapabilities } from '../src/memory/import.js';
import {
  fetchTimelineVisits, NO_VISITS, TIMELINE_VISITS_CAP, viewBbox, visitsFromEdges,
} from '../src/memory/timelineVisits.js';
import {
  overlap, SETTLE_MS, useTimelineVisitCount, useTimelineVisits, visitsNote, type TimelineVisitsState,
} from '../src/story/useTimelineVisits.js';
import { use } from './mount.js';
import { markerEvent, photoEvent, startFakeMemory, visitEvent, type FakeMemoryServer } from './memory-server.js';

let mem: FakeMemoryServer;
const hooks: { unmount: () => void }[] = [];

beforeEach(() => { resetMemoryCapabilities(); });
afterEach(async () => {
  for (const hook of hooks.splice(0)) hook.unmount();
  await mem?.close();
});

const LISBON: [number, number, number, number] = [-9.2, 38.68, -9.08, 38.76];
const rad = (deg: number) => (deg * Math.PI) / 180;
const rectOf = ([west, south, east, north]: number[]) => ({ west: rad(west!), south: rad(south!), east: rad(east!), north: rad(north!) });

describe('loading the visits', () => {
  it('asks for visits alone, in the area and the dates, with no other kind left out', async () => {
    mem = await startFakeMemory({ events: [visitEvent(1), visitEvent(2), photoEvent(3), markerEvent(4)] });

    const found = await fetchTimelineVisits({ url: mem.url }, {
      bbox: LISBON, startTime: '2019-06-01T00:00:00.000Z', endTime: '2019-06-30T23:59:59.999Z',
    });

    expect(mem.searches).toHaveLength(1);
    expect(mem.searches[0]).toMatchObject({
      eventTypes: ['visit'], bbox: LISBON, startTime: '2019-06-01T00:00:00.000Z', endTime: '2019-06-30T23:59:59.999Z',
    });
    expect(mem.searches[0]).not.toHaveProperty('excludeEventTypes');
    expect(found.visits.map((v) => v.id).sort()).toEqual(['v1', 'v2']);
    expect(found).toMatchObject({ total: 2, truncated: false, unsupported: false });
    expect(found.visits[0]).toMatchObject({ title: expect.stringMatching(/^Cafe /), start: expect.any(String), end: expect.any(String) });
  });

  it('stops at its own cap and says there are more', async () => {
    mem = await startFakeMemory({ events: Array.from({ length: 250 }, (_, i) => visitEvent(i)) });

    const found = await fetchTimelineVisits({ url: mem.url }, {}, { cap: 150 });

    expect(found.visits).toHaveLength(150);
    expect(found).toMatchObject({ total: 250, truncated: true });
    expect(mem.searches.map((v) => v.first)).toEqual([100, 100]);
    expect(TIMELINE_VISITS_CAP).toBe(1000);
  });

  it('works with a token that may read the located history only', async () => {
    mem = await startFakeMemory({ events: [visitEvent(1)] });

    const found = await fetchTimelineVisits({ url: mem.url, historyScope: true, token: 'history' }, { bbox: LISBON });

    expect(found.visits.map((v) => v.id)).toEqual(['v1']);
  });

  it('loads nothing from a Memory from before the filter, which has its visits among the memories already', async () => {
    mem = await startFakeMemory({ supportsExcludeEventTypes: false, events: [visitEvent(1), photoEvent(2)] });

    expect(await fetchTimelineVisits({ url: mem.url })).toEqual({ ...NO_VISITS, unsupported: true });
    expect(mem.searches).toHaveLength(1);

    // Learnt once. Then it is asked nothing more.
    expect(await fetchTimelineVisits({ url: mem.url }, { bbox: LISBON })).toEqual({ ...NO_VISITS, unsupported: true });
    expect(mem.searches).toHaveLength(1);
  });

  it('asks nothing when the globe\'s own load found that Memory older', async () => {
    mem = await startFakeMemory({ supportsExcludeEventTypes: false, events: [visitEvent(1), photoEvent(2)] });

    const story = await fetchMemoryStory({ url: mem.url });
    // That Memory cannot leave them out, so they stay with the memories as before.
    expect(story.items?.map((item) => item.id)).toEqual(['mem:v1']);
    expect(story.media).toHaveLength(1);

    mem.searches.length = 0;
    expect((await fetchTimelineVisits({ url: mem.url })).unsupported).toBe(true);
    expect(mem.searches).toEqual([]);
  });

  it('keeps visits with a place, once each', () => {
    const node = (id: string, more: Record<string, unknown> = {}) => ({ node: {
      __typename: 'EventType', id, eventType: 'visit', startTime: '2026-05-09T09:00:00Z',
      locationCoordinates: { type: 'Point', coordinates: [-9.14, 38.71] }, ...more,
    } });
    const visits = visitsFromEdges([
      node('a', { title: 'Home' }),
      node('a'),
      node('b', { title: null, location: { name: 'Mercado' } }),
      node('c', { locationCoordinates: null }),
      node('d', { eventType: 'photo' }),
      node('e', { __typename: 'PersonType' }),
      null,
    ]);
    expect(visits.map(({ id, title }) => [id, title])).toEqual([['a', 'Home'], ['b', 'Mercado']]);
    expect(visits[0]!.position).toMatchObject({ lat: 38.71, lon: -9.14 });
  });
});

describe('the area on screen', () => {
  it('is the camera\'s view in degrees, or nothing when one box cannot say it', () => {
    expect(viewBbox(rectOf(LISBON))).toEqual(LISBON);
    expect(viewBbox(undefined)).toBeUndefined();
    expect(viewBbox(rectOf([-180, -90, 180, 90]))).toBeUndefined();
    // Across the date line west is east of east.
    expect(viewBbox(rectOf([170, -10, -170, 10]))).toBeUndefined();
  });

  it('holds all of a street seen from close by, to the thousandth of a degree', () => {
    // 40 m by 30 m. Rounded to the nearest thousandth south and north were one line, which asked for everywhere.
    expect(viewBbox(rectOf([-9.1391, 38.7101, -9.1387, 38.7104]))).toEqual([-9.14, 38.71, -9.138, 38.711]);
    // Edges on a thousandth stay where they are, and the box never leaves the globe.
    expect(viewBbox(rectOf([-9.2, 38.68, -9.08, 38.76]))).toEqual([-9.2, 38.68, -9.08, 38.76]);
    expect(viewBbox(rectOf([-180, -89.9999, -170, 90]))).toEqual([-180, -90, -170, 90]);
  });

  it('stays inside an area chosen for the Memory', () => {
    expect(overlap(LISBON, undefined)).toEqual(LISBON);
    expect(overlap(undefined, LISBON)).toEqual(LISBON);
    expect(overlap([-10, 38, -9, 39], LISBON)).toEqual([-9.2, 38.68, -9.08, 38.76]);
    expect(overlap([-10, 38, -9.5, 39], LISBON)).toBeNull();
  });
});

describe('what the Display tab says', () => {
  const state = (more: Partial<TimelineVisitsState>): TimelineVisitsState => ({ ...NO_VISITS, loading: false, error: null, ...more });
  const visits = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `v${i}`, position: { lat: 38.7, lon: -9.1 } }));

  it('counts the visits and says when there are more', () => {
    expect(visitsNote(state({ visits: visits(1), total: 1 }))).toBe('One visit in this area.');
    expect(visitsNote(state({ visits: visits(12), total: 12 }))).toBe('12 visits in this area.');
    expect(visitsNote(state({ visits: visits(1000), total: 2500, truncated: true })))
      .toBe(`The newest ${(1000).toLocaleString()} of ${(2500).toLocaleString()} visits in this area. Zoom in for the rest.`);
    expect(visitsNote(state({}))).toBe('No Timeline visits in this area.');
    expect(visitsNote(state({ loading: true }))).toBe('Loading Timeline visits…');
    expect(visitsNote(state({ unsupported: true }))).toMatch(/does not keep Timeline visits apart yet/);
    expect(visitsNote(state({ error: 'Companion Memory returned HTTP 502.' }))).toBe('Timeline visits did not load. Companion Memory returned HTTP 502.');
  });
});

describe('the layer as the globe uses it', () => {
  /** A camera that looks at `view` and says when it stops moving. */
  function globe(view: number[]) {
    const stops = new Set<() => void>();
    let rect = rectOf(view);
    return {
      viewer: {
        isDestroyed: () => false,
        scene: { globe: { ellipsoid: {} } },
        camera: {
          computeViewRectangle: () => rect,
          moveEnd: { addEventListener: (stop: () => void) => { stops.add(stop); return () => stops.delete(stop); } },
        },
      } as unknown as Parameters<typeof useTimelineVisits>[1],
      move(next: number[]) { rect = rectOf(next); for (const stop of stops) stop(); },
      listening: () => stops.size,
    };
  }

  it('asks for nothing while it is off', async () => {
    mem = await startFakeMemory({ events: [visitEvent(1)] });
    const { viewer, listening } = globe(LISBON);
    const hook = use(() => useTimelineVisits({ url: mem.url }, viewer, false));
    hooks.push(hook);

    await new Promise((resolve) => { setTimeout(resolve, 50); });
    expect(mem.searches).toEqual([]);
    expect(hook.current().visits).toEqual([]);
    expect(listening()).toBe(0);
  });

  it('loads the visits on screen, then those of the next area once the camera stops', async () => {
    const porto = [-8.7, 41.1, -8.5, 41.2];
    mem = await startFakeMemory({
      events: [visitEvent(1), visitEvent(2), visitEvent(3, { locationCoordinates: { type: 'Point', coordinates: [-8.61, 41.15] } })],
    });
    const camera = globe(LISBON);
    const hook = use(() => useTimelineVisits({ url: mem.url }, camera.viewer, true));
    hooks.push(hook);

    await vi.waitFor(() => expect(hook.current().visits.map((v) => v.id).sort()).toEqual(['v1', 'v2']));
    expect(mem.searches.at(-1)).toMatchObject({ eventTypes: ['visit'], bbox: LISBON });

    camera.move(porto);
    await vi.waitFor(() => expect(hook.current().visits.map((v) => v.id)).toEqual(['v3']), { timeout: SETTLE_MS * 5 });
    expect(mem.searches.at(-1)).toMatchObject({ bbox: porto });
    expect(hook.current()).toMatchObject({ loading: false, error: null, total: 1 });
  });

  it('keeps to the dates and area of an import on the globe', async () => {
    mem = await startFakeMemory({ events: [visitEvent(1), visitEvent(2)] });
    const camera = globe([-10, 38, -9, 39]);
    const imported = { startTime: '2019-06-01T00:00:00.000Z', endTime: '2019-06-30T23:59:59.999Z', bbox: LISBON };
    const hook = use(() => useTimelineVisits({ url: mem.url, startTime: '2001-01-01T00:00:00.000Z' }, camera.viewer, true, imported));
    hooks.push(hook);

    await vi.waitFor(() => expect(hook.current().visits).toHaveLength(2));
    expect(mem.searches.at(-1)).toMatchObject({ eventTypes: ['visit'], ...imported });
  });

  it('draws nothing without a Memory', async () => {
    const { viewer } = globe(LISBON);
    const hook = use(() => useTimelineVisits(null, viewer, true));
    hooks.push(hook);
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    expect(hook.current()).toMatchObject({ visits: [], loading: false, error: null });
  });
});

describe('a Memory whose only memories with a place are visits', () => {
  it('counts them once the globe\'s own load came back empty', async () => {
    mem = await startFakeMemory({ events: [visitEvent(1), visitEvent(2), visitEvent(3)] });
    const story = await fetchMemoryStory({ url: mem.url });
    expect(story.media ?? []).toEqual([]);
    expect(story.items ?? []).toEqual([]);
    mem.searches.length = 0;

    const hook = use(() => useTimelineVisitCount({ url: mem.url }, true));
    hooks.push(hook);

    await vi.waitFor(() => expect(hook.current()).toBe(3));
    // One visit is enough for the count.
    expect(mem.searches).toEqual([expect.objectContaining({ eventTypes: ['visit'], first: 1 })]);
  });

  it('asks nothing of a Memory that has its visits among the memories, or before the load is in', async () => {
    mem = await startFakeMemory({ supportsExcludeEventTypes: false, events: [visitEvent(1)] });
    const waiting = use(() => useTimelineVisitCount({ url: mem.url }, true));
    hooks.push(waiting);
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    expect(waiting.current()).toBeNull();
    expect(mem.searches).toEqual([]);

    await fetchMemoryStory({ url: mem.url });
    mem.searches.length = 0;
    const older = use(() => useTimelineVisitCount({ url: mem.url }, true));
    hooks.push(older);
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    expect(older.current()).toBeNull();
    expect(mem.searches).toEqual([]);
  });
});
