/**
 * A journey in one step from a connected Memory (src/memory/client.ts `fetchTrips` and `fetchSpanStops`,
 * src/scrapbook/useJourneys.ts, src/ui/JourneyStarter.tsx): from a trip that Google Timeline recognized, or from a
 * range of days. The trip is a made-up week in Lisbon.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createElement, type ComponentProps } from 'react';
import { buildScrapbookStory, type JourneyStop, type Story } from '@companion-atlas/story';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchSpanStops, fetchTrips } from '../src/memory/client.js';
import { deriveModel, visitPicture, type AtlasMemory } from '../src/model/atlasModel.js';
import type { PhotoClock } from '../src/model/photoClock.js';
import { daysSpan } from '../src/memory/scope.js';
import { freshStops, liveSpans, readSpans, withSpans, type Book, type BookSpan } from '../src/scrapbook/book.js';
import { useJourneys, withMemories, type PhotoClocks } from '../src/scrapbook/useJourneys.js';
import { useScrapbook } from '../src/scrapbook/useScrapbook.js';
import { JourneyStarter, startedText, tripDays, tripTitle, type Started } from '../src/ui/JourneyStarter.js';
import { ScrapbookDrawer } from '../src/ui/ScrapbookDrawer.js';
import { all, click, mount, settle, use, words } from './mount.js';
import { startFakeMemory, type FakeEvent, type FakeMemoryServer } from './memory-server.js';

const approved = vi.hoisted(() => vi.fn());
vi.mock('../src/auth/historyGrant.js', async (original) => ({ ...await original<object>(), approvedHistoryMemory: approved }));

const HOTEL: [number, number] = [-9.1285, 38.711];

it('keeps the capture location separate from the visit on export and when the story opens again', () => {
  const photo = {
    id: 'photo', title: 'Lobby', timeMs: Date.parse('2026-06-02T10:00:00Z'), lat: HOTEL[1], lon: HOTEL[0],
    media: { kind: 'image', url: 'https://images.test/lobby.jpg' },
  } as AtlasMemory;
  const visit = { ...photo, id: 'visit', title: 'Hotel', lat: HOTEL[1] + .0001, media: visitPicture(photo) };
  const story = buildScrapbookStory([visit]);
  expect(story.scenes[0]!.camera?.location?.lat).toBe(visit.lat);
  expect(story.media![0]!.location).toEqual({ lat: photo.lat, lon: photo.lon });
  const reopened = deriveModel(story).memories[0]!;
  expect(reopened.media?.location).toEqual(story.media![0]!.location);
});

const MUSEUM: [number, number] = [-9.1136, 38.7246];
const STATION: [number, number] = [-9.1225, 38.7137];
const at = (coordinates: [number, number]) => ({ type: 'Point' as const, coordinates });

const visit = (id: string, title: string, where: [number, number], startTime: string, endTime: string): FakeEvent => ({
  id, title, startTime, endTime, locationCoordinates: at(where), locationName: title, eventType: 'visit', timeSource: 'source',
  sourceSystem: 'google_timeline', location: { id: `place-${title}`, name: title },
});
const photo = (id: string, where: [number, number], startTime: string): FakeEvent => ({
  id, startTime, locationCoordinates: at(where), mediaContentType: 'image/jpeg', previewUrl: `/companion/${id}-small`,
  mediaUrl: `/companion/${id}`, timeSource: 'source', eventType: 'photo',
});

/** As Memory answers: the newest first. */
const newestFirst = (events: FakeEvent[]) => [...events].sort((a, b) => (b.startTime ?? '').localeCompare(a.startTime ?? ''));

const LISBON: FakeEvent[] = newestFirst([
  {
    id: 'trip-lisbon', title: 'Trip to Lisbon', startTime: '2026-06-01T08:00:00Z', endTime: '2026-06-09T19:00:00Z',
    locationCoordinates: at(HOTEL), eventType: 'journey', timeSource: 'source', sourceSystem: 'google_timeline',
  },
  {
    id: 'trip-porto', title: '', startTime: '2026-03-14T08:00:00Z', endTime: '2026-03-16T20:00:00Z', locationName: 'Porto',
    locationCoordinates: at([-8.611, 41.1496]), eventType: 'journey', timeSource: 'source', sourceSystem: 'google_timeline',
  },
  visit('hotel-1', 'Casa do Rio', HOTEL, '2026-06-01T14:00:00Z', '2026-06-02T08:30:00Z'),
  visit('hotel-2', 'Casa do Rio', HOTEL, '2026-06-02T08:40:00Z', '2026-06-02T09:20:00Z'),
  {
    id: 'walk', title: 'Walking', startTime: '2026-06-02T09:20:00Z', endTime: '2026-06-02T09:50:00Z',
    locationCoordinates: at(MUSEUM), eventType: 'travel', timeSource: 'source', sourceSystem: 'google_timeline',
  },
  visit('museum', 'Museu do Azulejo', MUSEUM, '2026-06-02T10:00:00Z', '2026-06-02T12:30:00Z'),
  photo('tiles-1', MUSEUM, '2026-06-02T10:20:00Z'),
  photo('tiles-2', MUSEUM, '2026-06-02T11:05:00Z'),
  visit('station', 'Santa Apolónia', STATION, '2026-06-09T17:00:00Z', '2026-06-09T17:40:00Z'),
]);

const TRIP = { start: '2026-06-01T08:00:00.000Z', end: '2026-06-09T19:00:00.000Z' };
/** The museum visit is cut off after ten: its photos come on their own. */
const MORNING = { start: '2026-06-02T10:10:00.000Z', end: '2026-06-02T12:00:00.000Z' };
/** Around the museum only. */
const NEAR_MUSEUM: [number, number, number, number] = [-9.12, 38.72, -9.11, 38.73];

const stop = (id: string, members: string[] = [id], picture?: string): JourneyStop =>
  ({ id, memberIds: members, ...(picture ? { pictureId: picture } : {}), start: '2026-06-02T10:00:00.000Z', lat: 0, lon: 0 });
const HOTEL_STOP = stop('mem:hotel-1', ['mem:hotel-1', 'mem:hotel-2']);
const MUSEUM_STOP = stop('mem:museum', ['mem:museum', 'mem:tiles-1', 'mem:tiles-2'], 'mem:tiles-1');
/** The trip as the scrapbook keeps it, with the museum only. */
const KEPT: BookSpan = { ...TRIP, stops: [{ id: 'mem:museum', members: MUSEUM_STOP.memberIds, picture: 'mem:tiles-1' }] };

let mem: FakeMemoryServer | undefined;
afterEach(async () => { await mem?.close(); mem = undefined; });

describe('the trips that Memory has', () => {
  it('asks for located journey events only and lists the newest first with their days', async () => {
    mem = await startFakeMemory({ events: LISBON });
    const trips = await fetchTrips({ url: mem.url });

    expect(mem.searches).toEqual([expect.objectContaining({ eventTypes: ['journey'] })]);
    expect(mem.searches[0]).not.toHaveProperty('startTime');
    expect(mem.searches[0]).not.toHaveProperty('bbox');
    expect(trips.map(({ id, title }) => [id, title])).toEqual([['mem:trip-lisbon', 'Trip to Lisbon'], ['mem:trip-porto', 'Porto']]);
    expect(trips[0]).toMatchObject({ ...TRIP, location: { lat: HOTEL[1], lon: HOTEL[0] } });
    expect(trips.map((trip) => tripDays(trip, 'UTC'))).toEqual(['Jun 1–9, 2026', 'Mar 14–16, 2026']);
  });

  it('asks with the question that a history sign-in may send', async () => {
    mem = await startFakeMemory({ events: LISBON });
    await expect(fetchTrips({ url: mem.url, token: 'approved', historyScope: true })).resolves.toHaveLength(2);
  });

  it('keeps to the dates, the area and the number of memories of the selection that a link opened', async () => {
    mem = await startFakeMemory({ events: LISBON });
    const within = { startTime: '2026-05-01T00:00:00Z', endTime: '2026-06-30T00:00:00Z', bbox: [-10, 38, -9, 39] as [number, number, number, number], maxItems: 1 };
    const trips = await fetchTrips({ url: mem.url }, { within });
    expect(mem.searches).toEqual([expect.objectContaining({ eventTypes: ['journey'], startTime: within.startTime, endTime: within.endTime, bbox: within.bbox, first: 1 })]);
    expect(trips.map(({ id }) => id)).toEqual(['mem:trip-lisbon']);
  });

  it('calls a trip that the import titled Trip after its place', async () => {
    mem = await startFakeMemory({ events: LISBON.map((one) => (one.id === 'trip-lisbon' ? { ...one, title: 'Trip', location: { id: 'place-casa', name: 'Casa do Rio' } } : one)) });
    const [lisbon, porto] = await fetchTrips({ url: mem.url });
    expect(lisbon).toMatchObject({ title: 'Casa do Rio', unnamed: true });
    expect(porto).toMatchObject({ title: 'Porto', unnamed: true });
    expect(tripTitle(lisbon!, 'UTC')).toBe('Casa do Rio, Jun 1–9, 2026');
    expect(tripTitle({ ...lisbon!, title: 'Trip to Lisbon', unnamed: undefined }, 'UTC')).toBe('Trip to Lisbon');
  });

  it('calls a trip without a name or a place after the visit that placed it', async () => {
    const trip = (title: string) => (one: FakeEvent) => (one.id === 'trip-lisbon' ? { ...one, title } : one);
    mem = await startFakeMemory({ events: LISBON.map(trip('Trip')) });
    const [lisbon] = await fetchTrips({ url: mem.url });
    expect(lisbon).toMatchObject({ title: 'Casa do Rio', place: 'Casa do Rio', unnamed: true });
    expect(mem.searches.at(-1)).toMatchObject({ eventTypes: ['visit'], endTime: TRIP.end, first: 1 });
    const [west, south, east, north] = mem.searches.at(-1)!.bbox as number[];
    expect(west! < HOTEL[0] && HOTEL[0] < east! && south! < HOTEL[1] && HOTEL[1] < north!).toBe(true);
    expect(tripTitle(lisbon!, 'UTC')).toBe('Casa do Rio, Jun 1–9, 2026');
    await mem.close();

    // A visit that Google did not name either is called after its place.
    mem = await startFakeMemory({ events: LISBON.map(trip('Trip')).map((one) => (one.id === 'hotel-2' ? { ...one, title: 'Visit', locationName: undefined, location: { id: 'place-casa', name: 'Rua do Rio 5' } } : one)) });
    await expect(fetchTrips({ url: mem.url })).resolves.toMatchObject([{ title: 'Rua do Rio 5' }, { title: 'Porto' }]);
    await mem.close();

    // With no visit there, the trip goes by its days.
    mem = await startFakeMemory({ events: LISBON.map(trip('Trip')).filter(({ eventType }) => eventType !== 'visit') });
    const [alone] = await fetchTrips({ url: mem.url });
    expect(alone).toMatchObject({ title: 'Trip', unnamed: true });
    expect(tripTitle(alone!, 'UTC')).toBe('Trip, Jun 1–9, 2026');
  });

  it('is an empty list for a Memory without trips', async () => {
    mem = await startFakeMemory({ events: LISBON.filter(({ eventType }) => eventType !== 'journey') });
    await expect(fetchTrips({ url: mem.url })).resolves.toEqual([]);
    await mem.close();
    mem = await startFakeMemory({ mode: 'empty' });
    await expect(fetchTrips({ url: mem.url })).resolves.toEqual([]);
  });
});

describe('the stops of a span', () => {
  it('reads only the span, whatever the map was opened with. Travel and trips stay out', async () => {
    mem = await startFakeMemory({ events: LISBON });
    const { story, stops, partial } = await fetchSpanStops(
      { url: mem.url, startTime: '2026-12-01T00:00:00Z', bbox: [0, 0, 1, 1], maxItems: 1 }, TRIP,
    );

    expect(mem.searches).toEqual([expect.objectContaining({ startTime: TRIP.start, endTime: TRIP.end })]);
    expect(mem.searches[0]).not.toHaveProperty('bbox');
    expect(mem.searches[0]).not.toHaveProperty('eventTypes');
    expect(partial).toBeUndefined();
    const ids = [...story.media ?? [], ...story.items ?? []].map(({ id }) => id);
    expect(ids).not.toContain('mem:walk');
    expect(ids).not.toContain('mem:trip-lisbon');
    expect(stops).toEqual([
      expect.objectContaining({ id: 'mem:hotel-1', memberIds: ['mem:hotel-1', 'mem:hotel-2'], title: 'Casa do Rio' }),
      expect.objectContaining({ id: 'mem:museum', memberIds: ['mem:museum', 'mem:tiles-1', 'mem:tiles-2'], pictureId: 'mem:tiles-1' }),
      expect.objectContaining({ id: 'mem:station', title: 'Santa Apolónia', start: '2026-06-09T17:00:00.000Z' }),
    ]);
  });

  it('keeps to the area and the number of memories of the selection that a link opened', async () => {
    mem = await startFakeMemory({ events: LISBON });
    const { stops } = await fetchSpanStops({ url: mem.url }, TRIP, { within: { bbox: NEAR_MUSEUM } });
    expect(mem.searches.at(-1)).toMatchObject({ startTime: TRIP.start, endTime: TRIP.end, bbox: NEAR_MUSEUM });
    expect(stops.map(({ id, memberIds }) => [id, memberIds])).toEqual([['mem:museum', ['mem:museum', 'mem:tiles-1', 'mem:tiles-2']]]);

    const few = await fetchSpanStops({ url: mem.url }, TRIP, { within: { bbox: NEAR_MUSEUM, maxItems: 2 } });
    expect(mem.searches.at(-1)).toMatchObject({ first: 2 });
    // Memory counts the walk to the museum as well, which is no stop.
    expect(few.partial).toEqual({ shown: 2, total: 4 });
  });

  it('works with a history sign-in', async () => {
    mem = await startFakeMemory({ events: LISBON });
    const { stops } = await fetchSpanStops({ url: mem.url, token: 'approved', historyScope: true }, TRIP);
    expect(stops.map(({ id }) => id)).toEqual(['mem:hotel-1', 'mem:museum', 'mem:station']);
  });

  it('has no stops in days without memories and never asks for a span that is none', async () => {
    mem = await startFakeMemory({ events: LISBON });
    await expect(fetchSpanStops({ url: mem.url }, { start: '2026-07-01T00:00:00Z', end: '2026-07-02T00:00:00Z' }))
      .resolves.toMatchObject({ stops: [] });
    await expect(fetchSpanStops({ url: mem.url }, { start: TRIP.end, end: TRIP.start })).rejects.toThrow(RangeError);
    await expect(fetchSpanStops({ url: mem.url }, { start: 'soon', end: TRIP.end })).rejects.toThrow(RangeError);
    expect(mem.searches).toHaveLength(1);
  });
});

describe('the days that somebody picks', () => {
  it('are whole days in their time zone', () => {
    expect(daysSpan('2026-06-01', '2026-06-09', 'Europe/Lisbon')).toEqual({ start: '2026-05-31T23:00:00.000Z', end: '2026-06-09T22:59:59.999Z' });
    expect(daysSpan('2026-06-03', '2026-06-03', 'UTC')).toEqual({ start: '2026-06-03T00:00:00.000Z', end: '2026-06-03T23:59:59.999Z' });
    expect(() => daysSpan('2026-06-09', '2026-06-01', 'UTC')).toThrow('The first day must come before the last one.');
    expect(() => daysSpan('', '2026-06-01', 'UTC')).toThrow('Choose a first and a last day.');
  });

  it('name a trip over the end of a month or a year', () => {
    expect(tripDays({ start: '2026-05-30T10:00:00Z', end: '2026-06-02T10:00:00Z' }, 'UTC')).toBe('May 30–Jun 2, 2026');
    expect(tripDays({ start: '2025-12-30T10:00:00Z', end: '2026-01-02T10:00:00Z' }, 'UTC')).toBe('Dec 30, 2025–Jan 2, 2026');
    expect(tripDays({ start: '2026-06-03T10:00:00Z', end: '2026-06-03T12:00:00Z' }, 'UTC')).toBe('Jun 3, 2026');
  });

  it('say what came of them', () => {
    expect(startedText({ added: 3, stops: 3 })).toBe('Added 3 stops.');
    expect(startedText({ added: 2, stops: 2, clipped: true }))
      .toBe('Added 2 stops. Only the days inside the selection that this link opened are in it.');
    expect(startedText({ added: 0, stops: 0, clipped: true, outside: true }))
      .toBe('That time is outside the selection that this link opened, so Atlas read nothing.');
    expect(startedText({ added: 0, stops: 1 })).toBe('All 1 stop were in the scrapbook already.');
    expect(startedText({ added: 1, stops: 3 })).toBe('Added 1 stop. The other 2 were in the scrapbook already.');
    expect(startedText({ added: 0, stops: 0 })).toBe('Memory has nothing with a place and a date in that time.');
    expect(startedText({ added: 2, stops: 2, partial: { shown: 2000, total: 2400 } })).toContain('Memory has 2,400 memories');
  });
});

describe('the memories of the spans on the map', () => {
  const base = {
    schema: 'companion.atlas/story@1', id: 'memory', title: 'Companion Memory', scenes: [],
    timeline: { start: '2026-12-01T00:00:00Z', stop: '2026-12-31T00:00:00Z' },
    items: [{ id: 'mem:new', kind: 'point', position: { lat: 1, lon: 1 } }],
  } as unknown as Story;

  it('join the story once each and widen its clock', () => {
    const span = {
      ...base, timeline: { start: '2026-06-01T00:00:00Z', stop: '2026-06-09T00:00:00Z' },
      items: [{ id: 'mem:new', kind: 'point', position: { lat: 2, lon: 2 } }, { id: 'mem:museum', kind: 'point', position: { lat: 3, lon: 3 } }],
    } as unknown as Story;
    const joined = withMemories(base, [span, span]);
    expect(joined.items?.map(({ id }) => id)).toEqual(['mem:new', 'mem:museum']);
    expect(joined.items?.[0]).toBe(base.items![0]);
    expect(joined.timeline).toEqual({ start: '2026-06-01T00:00:00Z', stop: '2026-12-31T00:00:00Z' });
  });

  it('leave the story as it is when they add nothing', () => {
    expect(withMemories(base, [])).toBe(base);
    expect(withMemories(base, [base])).toBe(base);
  });
});

describe('the journeys of a connected Memory', () => {
  afterEach(() => { vi.unstubAllGlobals(); approved.mockReset(); });

  it('lists the trips when asked and keeps the memories of the stops that the scrapbook has on the map', async () => {
    mem = await startFakeMemory({ events: LISBON });
    const src = { url: mem.url };
    const journeys = use(() => useJourneys(src));
    await settle();
    expect(journeys.current().trips).toBeNull();
    expect(mem.searches).toEqual([]);

    journeys.current().wantTrips();
    await vi.waitFor(() => expect(journeys.current().trips).toMatchObject({ state: 'ready', trips: [{ title: 'Trip to Lisbon' }, { title: 'Porto' }] }));

    const found = await journeys.current().start(TRIP);
    expect(found).toMatchObject({ clipped: false });
    expect(found.stops.map(({ id }) => id)).toEqual(['mem:hotel-1', 'mem:museum', 'mem:station']);
    // Only what the scrapbook kept goes on the map.
    await settle();
    expect(journeys.current().memories).toEqual([]);
    journeys.current().want([KEPT]);
    await vi.waitFor(() => expect(journeys.current().memories).toHaveLength(1));
    const [shown] = journeys.current().memories;
    expect([...shown!.media ?? [], ...shown!.items ?? []].map(({ id }) => id).sort()).toEqual(['mem:museum', 'mem:tiles-1', 'mem:tiles-2']);
    expect(journeys.current().pictures.get('mem:museum')).toBe('mem:tiles-1');
    expect(journeys.current()).toMatchObject({ pending: false, clipped: false });
    expect(mem.searches).toHaveLength(2);

    // The next start: the scrapbook says which spans it has. They are read again.
    journeys.unmount();
    const later = use(() => useJourneys(src));
    later.current().want([KEPT]);
    await vi.waitFor(() => expect(later.current().memories).toHaveLength(1));
    later.current().want([]);
    await vi.waitFor(() => expect(later.current().memories).toEqual([]));
    later.unmount();
  });

  it('keeps to the dates of the selection that a link opened and reads nothing outside them', async () => {
    mem = await startFakeMemory({ events: LISBON });
    const within = { startTime: '2026-06-02T00:00:00Z', endTime: '2026-06-05T00:00:00Z' };
    const journeys = use(() => useJourneys({ url: mem!.url }, { within }));
    const found = await journeys.current().start(TRIP);
    expect(mem.searches.at(-1)).toMatchObject({ startTime: '2026-06-02T00:00:00.000Z', endTime: '2026-06-05T00:00:00.000Z' });
    expect(found).toMatchObject({ clipped: true });
    expect(found.stops.map(({ id }) => id)).toEqual(['mem:hotel-2', 'mem:museum']);

    const july = await journeys.current().start({ start: '2026-07-01T00:00:00Z', end: '2026-07-02T00:00:00Z' });
    expect(july).toEqual({ stops: [], clipped: true, outside: true });
    expect(mem.searches).toHaveLength(1);

    journeys.current().want([KEPT]);
    await vi.waitFor(() => expect(journeys.current().clipped).toBe(true));
    journeys.unmount();
  });

  it('gives up on a read that takes too long and reads again when asked', async () => {
    const held: http.ServerResponse[] = [];
    let asked = 0;
    const server = http.createServer((_req, res) => { asked += 1; held.push(res); });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const journeys = use(() => useJourneys({ url }, { timeoutMs: 50 }));
      journeys.current().want([KEPT]);
      await vi.waitFor(() => expect(journeys.current().error).toBe('Companion Memory did not answer within 1 second.'));
      expect(journeys.current().pending).toBe(false);
      journeys.current().retry();
      await vi.waitFor(() => expect(asked).toBe(2));
      expect(journeys.current().error).toBeUndefined();
      await vi.waitFor(() => expect(journeys.current().error).toMatch(/did not answer/));
      journeys.unmount();
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => { server.close(() => resolve()); });
    }
  });

  it('asks Portal once for the current token when the approval outlasted the first', async () => {
    mem = await startFakeMemory({ events: LISBON });
    const real = globalThis.fetch;
    const tokens: string[] = [];
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      const token = new Headers(init?.headers).get('authorization') ?? '';
      tokens.push(token);
      return token === 'Bearer opened-with' ? Promise.resolve(new Response('{"errors":[]}', { status: 401 })) : real(input, init);
    });
    approved.mockResolvedValue({ url: mem.url, token: 'current', historyScope: true });
    const journeys = use(() => useJourneys({ url: mem!.url, token: 'opened-with', historyScope: true }));
    journeys.current().wantTrips();
    await vi.waitFor(() => expect(journeys.current().trips).toMatchObject({ state: 'ready', trips: [{}, {}] }));
    expect(tokens).toEqual(['Bearer opened-with', 'Bearer current']);

    await expect(journeys.current().start(TRIP)).resolves.toMatchObject({ stops: [{}, {}, {}] });
    expect(tokens.slice(2)).toEqual(['Bearer current']);
    expect(approved).toHaveBeenCalledOnce();
    journeys.unmount();

    // Not for another Memory than the one that opened.
    approved.mockResolvedValue({ url: 'https://other-memory.example.test/api', token: 'current', historyScope: true });
    const other = use(() => useJourneys({ url: mem!.url, token: 'opened-with', historyScope: true }));
    other.current().wantTrips();
    await vi.waitFor(() => expect(other.current().trips).toEqual({ state: 'error', message: 'Your Memory connection changed. Reload Atlas to continue.' }));
    // Asked again once the scrapbook opens again.
    approved.mockResolvedValue({ url: mem.url, token: 'current', historyScope: true });
    other.current().wantTrips();
    await vi.waitFor(() => expect(other.current().trips).toMatchObject({ state: 'ready' }));
    other.unmount();
  });

  it('puts the photos in order by the camera clocks that somebody corrected', async () => {
    mem = await startFakeMemory({ events: LISBON });
    const later: PhotoClock = { key: 'camera', day: '2026-06-02', zone: 'Europe/Lisbon', saved: 0, local: 0, corrected: true };
    const clock: PhotoClocks = (story) => ({
      story: { ...story, media: story.media?.map((one) => (one.id === 'mem:tiles-2' ? { ...one, capturedAt: '2026-06-02T14:00:00Z' } : one)) },
      clocks: new Map(story.media?.some(({ id }) => id === 'mem:tiles-2') ? [['mem:tiles-2', later]] : []),
    });
    const journeys = use(() => useJourneys({ url: mem!.url }, { clock }));
    const { stops } = await journeys.current().start(TRIP);
    expect(stops.map(({ id, memberIds }) => [id, memberIds])).toEqual([
      ['mem:hotel-1', ['mem:hotel-1', 'mem:hotel-2']],
      ['mem:museum', ['mem:museum', 'mem:tiles-1']],
      ['mem:tiles-2', ['mem:tiles-2']],
      ['mem:station', ['mem:station']],
    ]);
    journeys.current().want([{ ...TRIP, stops: [{ id: 'mem:tiles-2', members: ['mem:tiles-2'] }] }]);
    await vi.waitFor(() => expect(journeys.current().clocks.get('mem:tiles-2')).toBe(later));
    expect(journeys.current().memories[0]!.media).toMatchObject([{ id: 'mem:tiles-2', capturedAt: '2026-06-02T14:00:00Z' }]);
    journeys.unmount();
  });

  it('has nothing to read without a Memory', async () => {
    const journeys = use(() => useJourneys(null));
    journeys.current().wantTrips();
    journeys.current().want([KEPT]);
    await settle();
    expect(journeys.current()).toMatchObject({ trips: null, memories: [], pending: false });
    await expect(journeys.current().start(TRIP)).rejects.toThrow('Connect a Companion Memory');
    journeys.unmount();
  });
});

describe('the spans in the scrapbook', () => {
  let stored: Map<string, string>;
  beforeEach(() => {
    stored = new Map();
    vi.stubGlobal('window', Object.assign(new EventTarget(), { location: new URL('https://atlas.example.org/') }));
    vi.stubGlobal('location', new URL('https://atlas.example.org/'));
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => { stored.set(key, value); },
    });
  });
  afterEach(() => vi.unstubAllGlobals());
  const saved = () => JSON.parse(stored.get('atlas.scrapbook.v2:memory') ?? 'null');

  it('are read back each once with their stops, without what is no span or has no stop', () => {
    const museum = { id: 'mem:museum', members: ['mem:tiles-1', 7], picture: 'mem:tiles-1' };
    expect(readSpans([
      { ...TRIP, stops: [{ id: 'mem:hotel-1', members: ['mem:hotel-2'] }, 'junk', { members: ['mem:x'] }] },
      { start: '2026-06-01T09:00:00+01:00', end: TRIP.end, stops: [museum, { id: 'mem:hotel-1' }] },
      { ...MORNING }, { start: 'x', end: TRIP.end, stops: [museum] }, { start: TRIP.end, end: TRIP.start, stops: [museum] }, 'junk', null,
    ])).toEqual([{ ...TRIP, stops: [
      { id: 'mem:hotel-1', members: ['mem:hotel-1', 'mem:hotel-2'] },
      { id: 'mem:museum', members: ['mem:museum', 'mem:tiles-1'], picture: 'mem:tiles-1' },
    ] }]);
    expect(readSpans(undefined)).toEqual([]);
    const spans = [KEPT];
    expect(withSpans(spans, [{ ...KEPT }])).toBe(spans);
    expect(liveSpans(spans, [{ id: 'mem:museum' }] as Book['entries'])).toBe(spans);
    expect(liveSpans(spans, [])).toEqual([]);
  });

  it('count a stop as there when any of its memories is, in the scrapbook or in a stop that came before', () => {
    const book = { title: '', entries: [{ id: 'mem:pier' }, { id: 'mem:museum' }], travel: [], curated: false, spans: [KEPT] } as unknown as Book;
    const pier = stop('mem:pier-walk', ['mem:pier-walk', 'mem:pier']);
    // A narrower read cut the visit off: a photo of it stands for the stop now.
    const tiles = stop('mem:tiles-2');
    expect(freshStops(book, [pier, tiles, HOTEL_STOP, HOTEL_STOP]).map(({ id }) => id)).toEqual(['mem:hotel-1']);
    // A stop that is no entry any more counts for nothing.
    expect(freshStops({ ...book, entries: [{ id: 'mem:pier' }] } as unknown as Book, [tiles]).map(({ id }) => id)).toEqual(['mem:tiles-2']);
  });

  it('come with their stops, stay while one of those is there and go with the last', async () => {
    let book = use(() => useScrapbook('memory'));
    book.current().add('mem:pier');
    await settle();
    expect(book.current().addSpan(TRIP, [HOTEL_STOP, MUSEUM_STOP, stop('mem:pier')], 'Trip to Lisbon')).toBe(2);
    await vi.waitFor(() => expect(saved()).toMatchObject({
      title: 'Trip to Lisbon', entries: [{ id: 'mem:pier' }, { id: 'mem:hotel-1' }, { id: 'mem:museum' }],
      spans: [{ ...TRIP, stops: [
        { id: 'mem:hotel-1', members: ['mem:hotel-1', 'mem:hotel-2'] },
        { id: 'mem:museum', members: ['mem:museum', 'mem:tiles-1', 'mem:tiles-2'], picture: 'mem:tiles-1' },
      ] }],
    }));

    // Nothing new: the scrapbook stays as it was, its title too. Not even from a narrower read.
    book.current().setTitle('Lisbon in June');
    await settle();
    expect(book.current().addSpan(TRIP, [MUSEUM_STOP], 'Another title')).toBe(0);
    expect(book.current().addSpan(MORNING, [stop('mem:tiles-1'), stop('mem:tiles-2')], 'Another title')).toBe(0);
    await settle();
    expect(book.current().draft.title).toBe('Lisbon in June');
    expect(book.current().spans).toHaveLength(1);
    book.unmount();

    book = use(() => useScrapbook('memory'));
    expect(book.current().spans.map(({ stops }) => stops.map(({ id }) => id))).toEqual([['mem:hotel-1', 'mem:museum']]);
    expect(book.current().draft.memoryIds).toEqual(['mem:pier', 'mem:hotel-1', 'mem:museum']);
    book.current().remove('mem:pier');
    await settle();
    expect(book.current().spans.map(({ stops }) => stops.map(({ id }) => id))).toEqual([['mem:hotel-1', 'mem:museum']]);
    book.current().remove('mem:hotel-1');
    await vi.waitFor(() => expect(saved().spans).toEqual([{ ...TRIP, stops: [expect.objectContaining({ id: 'mem:museum' })] }]));
    book.current().remove('mem:museum');
    await vi.waitFor(() => expect(saved()).toMatchObject({ entries: [] }));
    expect(saved()).not.toHaveProperty('spans');
    expect(book.current().spans).toEqual([]);
    book.unmount();
  });
});

describe('the starter', () => {
  const lisbon = { id: 'mem:trip-lisbon', title: 'Trip to Lisbon', ...TRIP, location: { lat: HOTEL[1], lon: HOTEL[0] } };
  const started: Started = { added: 3, stops: 3 };
  const button = (page: ReturnType<typeof mount>['page'], text: string) => all(page, 'button').find((one) => words(one) === text)!;

  it('lists the trips by their days and title and adds the one picked with its title', async () => {
    const onStart = vi.fn(async () => started);
    const { page, unmount } = mount(createElement(JourneyStarter, { trips: { state: 'ready', trips: [lisbon] }, open: true, zone: 'UTC', onStart }));
    const select = all(page, 'select')[0]!;
    expect(all(select, 'option').map(words)).toEqual(['Choose a trip', 'Jun 1–9, 2026 · Trip to Lisbon']);
    expect(button(page, 'Add trip').props.disabled).toBe(true);

    select.props.onChange({ target: { value: lisbon.id } });
    await settle();
    click(button(page, 'Add trip'));
    await settle();
    expect(onStart).toHaveBeenCalledWith(TRIP, 'Trip to Lisbon');
    expect(words(page)).toContain('Added 3 stops.');
    unmount();
  });

  it('names the scrapbook after the place and the days of a trip without a name', async () => {
    const onStart = vi.fn(async () => started);
    const porto = { id: 'mem:trip-porto', title: 'Porto', unnamed: true, start: '2026-03-14T08:00:00.000Z', end: '2026-03-16T20:00:00.000Z' };
    const { page, unmount } = mount(createElement(JourneyStarter, { trips: { state: 'ready', trips: [porto] }, open: true, zone: 'UTC', onStart }));
    const select = all(page, 'select')[0]!;
    expect(all(select, 'option').map(words)).toEqual(['Choose a trip', 'Mar 14–16, 2026 · Porto']);
    select.props.onChange({ target: { value: porto.id } });
    await settle();
    click(button(page, 'Add trip'));
    await settle();
    expect(onStart).toHaveBeenCalledWith({ start: porto.start, end: porto.end }, 'Porto, Mar 14–16, 2026');
    unmount();
  });

  it('says so when Memory has no trips but still adds a range of days', async () => {
    const onStart = vi.fn(async () => started);
    const { page, unmount } = mount(createElement(JourneyStarter, { trips: { state: 'ready', trips: [] }, open: true, zone: 'Europe/Lisbon', onStart }));
    expect(all(page, 'select')[0]!.props.disabled).toBe(true);
    expect(words(page)).toContain('Memory has no trips from Google Timeline.');

    const [from, to] = all(page, 'input');
    from!.props.onChange({ target: { value: '2026-06-01' } });
    to!.props.onChange({ target: { value: '2026-06-09' } });
    await settle();
    click(button(page, 'Add days'));
    await settle();
    expect(onStart).toHaveBeenCalledWith({ start: '2026-05-31T23:00:00.000Z', end: '2026-06-09T22:59:59.999Z' }, undefined);
    unmount();
  });

  it('shows why Memory did not answer', async () => {
    const onStart = vi.fn(async () => { throw new Error('Memory is not answering.'); });
    const { page, unmount } = mount(createElement(JourneyStarter, { trips: { state: 'error', message: 'Sign in again.' }, open: false, zone: 'UTC', onStart }));
    expect(words(page)).toContain('The trips could not be read. Sign in again.');
    const [from, to] = all(page, 'input');
    from!.props.onChange({ target: { value: '2026-06-01' } });
    to!.props.onChange({ target: { value: '2026-06-02' } });
    await settle();
    click(button(page, 'Add days'));
    await settle();
    expect(words(page)).toContain('Memory is not answering.');
    unmount();
  });
});

describe('the drawer while stops are read', () => {
  const none = () => {};
  const drawer = (more: Partial<ComponentProps<typeof ScrapbookDrawer>>) => mount(createElement(ScrapbookDrawer, {
    open: true, entries: [], title: '', canSave: true, canClear: true, saveState: { s: 'idle' }, onClose: none, onTitle: none,
    onRemove: none, onClear: none, onCurate: none, onPlay: none, onSave: none, onDownload: none, ...more,
  }));
  const pier = { id: 'mem:pier', title: 'Pier', timeMs: 0, whenDate: '', whenTime: '', tod: 'day', gradient: '' } as AtlasMemory;

  it('keeps what it has with its actions and says that more is on its way', () => {
    const { page, unmount } = drawer({ entries: [pier], readingStops: true });
    expect(words(page)).toContain('Pier');
    expect(words(page)).toContain('Reading more stops from Companion Memory…');
    expect(all(page, 'button').map(words)).toEqual(expect.arrayContaining([expect.stringContaining('Save'), expect.stringContaining('Download')]));
    unmount();
    const empty = drawer({ readingStops: true });
    expect(words(empty.page)).toContain('Reading stops from Companion Memory…');
    expect(words(empty.page)).not.toContain('Select a moment on the globe');
    empty.unmount();
  });

  it('reads again when asked after a failure and says what the selection of a link left out', () => {
    const retry = vi.fn();
    const { page, unmount } = drawer({ entries: [pier], spanError: 'Companion Memory did not answer within 60 seconds.', onRetryStops: retry, spanNote: 'Part of a trip is outside.' });
    expect(words(page)).toContain('Some stops could not be read from Companion Memory. Companion Memory did not answer within 60 seconds.');
    expect(words(page)).toContain('Part of a trip is outside.');
    click(all(page, 'button').find((one) => words(one) === 'Try again')!);
    expect(retry).toHaveBeenCalledOnce();
    unmount();
  });
});
