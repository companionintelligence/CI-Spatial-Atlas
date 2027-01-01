/**
 * A journey in one step from a connected Memory (src/memory/client.ts `fetchTrips` and `fetchSpanStops`,
 * src/scrapbook/useJourneys.ts, src/ui/JourneyStarter.tsx): from a trip that Google Timeline recognized, or from a
 * range of days. The trip is a made-up week in Lisbon.
 */
import { createElement } from 'react';
import type { Story } from '@companion-atlas/story';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchSpanStops, fetchTrips } from '../src/memory/client.js';
import { daysSpan } from '../src/memory/scope.js';
import { readSpans, withSpans } from '../src/scrapbook/book.js';
import { useJourneys, withMemories } from '../src/scrapbook/useJourneys.js';
import { useScrapbook } from '../src/scrapbook/useScrapbook.js';
import { JourneyStarter, startedText, tripDays, type Started } from '../src/ui/JourneyStarter.js';
import { all, click, mount, settle, use, words } from './mount.js';
import { startFakeMemory, type FakeEvent, type FakeMemoryServer } from './memory-server.js';

const HOTEL: [number, number] = [-9.1285, 38.711];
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
  it('lists the trips when asked and keeps the memories of the spans that the scrapbook has on the map', async () => {
    mem = await startFakeMemory({ events: LISBON });
    const src = { url: mem.url };
    const journeys = use(() => useJourneys(src));
    await settle();
    expect(journeys.current().trips).toBeNull();
    expect(mem.searches).toEqual([]);

    journeys.current().wantTrips();
    await vi.waitFor(() => expect(journeys.current().trips).toMatchObject({ state: 'ready', trips: [{ title: 'Trip to Lisbon' }, { title: 'Porto' }] }));

    const found = await journeys.current().start(TRIP);
    expect(found.stops).toHaveLength(3);
    await vi.waitFor(() => expect(journeys.current().memories).toEqual([found.story]));
    expect(journeys.current().pictures.get('mem:museum')).toBe('mem:tiles-1');
    expect(journeys.current().pending).toBe(false);

    // The next start: the scrapbook says which spans it has. They are read again.
    journeys.unmount();
    const later = use(() => useJourneys(src));
    later.current().want([TRIP]);
    await vi.waitFor(() => expect(later.current().memories).toHaveLength(1));
    later.current().want([]);
    await vi.waitFor(() => expect(later.current().memories).toEqual([]));
    later.unmount();
  });

  it('has nothing to read without a Memory', async () => {
    const journeys = use(() => useJourneys(null));
    journeys.current().wantTrips();
    journeys.current().want([TRIP]);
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

  it('are read back each once, without what is no span', () => {
    expect(readSpans([TRIP, { start: '2026-06-01T09:00:00+01:00', end: TRIP.end }, { start: 'x', end: TRIP.end }, { start: TRIP.end, end: TRIP.start }, 'junk', null]))
      .toEqual([TRIP]);
    expect(readSpans(undefined)).toEqual([]);
    const spans = [TRIP];
    expect(withSpans(spans, [{ ...TRIP }])).toBe(spans);
  });

  it('come with their stops, stay after a start and go with the last stop', async () => {
    let book = use(() => useScrapbook('memory'));
    book.current().add('mem:pier');
    book.current().addSpan(TRIP, ['mem:hotel-1', 'mem:museum', 'mem:pier', 'mem:museum'], 'Trip to Lisbon');
    await vi.waitFor(() => expect(saved()).toMatchObject({
      title: 'Trip to Lisbon', spans: [TRIP], entries: [{ id: 'mem:pier' }, { id: 'mem:hotel-1' }, { id: 'mem:museum' }],
    }));

    // Nothing new: the scrapbook stays as it was, its title too.
    book.current().setTitle('Lisbon in June');
    book.current().addSpan(TRIP, ['mem:museum'], 'Another title');
    await settle();
    expect(book.current().draft.title).toBe('Lisbon in June');
    book.unmount();

    book = use(() => useScrapbook('memory'));
    expect(book.current().spans).toEqual([TRIP]);
    expect(book.current().draft.memoryIds).toEqual(['mem:pier', 'mem:hotel-1', 'mem:museum']);
    for (const id of ['mem:pier', 'mem:hotel-1']) {
      book.current().remove(id);
      await settle();
    }
    expect(book.current().spans).toEqual([TRIP]);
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
