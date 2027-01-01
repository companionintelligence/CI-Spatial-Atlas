/** A journey from a Google Timeline trip or a range of days (src/journeys.ts), on a made-up week in Lisbon. */
import { describe, expect, it } from 'vitest';
import {
  journeyStops, mediaItemsFromMemory, memoryToStory, spanKey, spanSearchVariables, spanWithin, tripPlaceSearchVariables,
  tripSearchVariables, tripsFromMemory, withTripPlace, withoutMovement, SAME_STOP_GAP_MINUTES,
} from '../src/index.js';

interface Row {
  type?: string;
  title?: string;
  start: string;
  end?: string;
  /** [longitude, latitude] */
  at?: [number, number];
  photo?: boolean;
  place?: string;
  placeId?: string;
  ingest?: boolean;
}

const HOTEL: [number, number] = [-9.1285, 38.711];
const MUSEUM: [number, number] = [-9.1136, 38.7246];
const STATION: [number, number] = [-9.1225, 38.7137];
const VIEWPOINT: [number, number] = [-9.13, 38.7118];

const node = (id: string, { type, title, start, end, at, photo, place, placeId, ingest }: Row) => ({
  __typename: 'EventType', id, eventType: type ?? (photo ? 'photo' : 'event'), title, startTime: start, endTime: end ?? null,
  locationName: place, locationCoordinates: at ? { type: 'Point', coordinates: at } : null,
  ...(photo ? { mediaContentType: 'image/jpeg', previewUrl: `/p/${id}_thumb.jpg`, mediaUrl: `/p/${id}.jpg` } : {}),
  ...(placeId ? { location: { id: placeId, name: place } } : {}),
  ...(ingest ? { timeSource: 'ingest' } : {}),
});
/** Memory answers the newest first. */
const search = (rows: Record<string, Row>) => ({
  search: { edges: Object.entries(rows).map(([id, row]) => ({ node: node(id, row) })).reverse() },
});

describe('the search variables', () => {
  it('ask for trips by their event type', () => {
    expect(tripSearchVariables()).toEqual({ eventTypes: ['journey'] });
  });

  it('bound a span by both of its instants, in UTC', () => {
    expect(spanSearchVariables({ start: '2026-06-01T00:00:00+01:00', end: '2026-06-09T23:59:59.999+01:00' }))
      .toEqual({ startTime: '2026-05-31T23:00:00.000Z', endTime: '2026-06-09T22:59:59.999Z' });
    // Written either way, it is the same span.
    expect(spanKey({ start: '2026-06-01T00:00:00+01:00', end: '2026-06-09T12:00:00Z' }))
      .toBe(spanKey({ start: '2026-05-31T23:00:00.000Z', end: '2026-06-09T12:00:00.000Z' }));
  });

  it('refuse a span that would read everything', () => {
    expect(() => spanSearchVariables({ start: '2026-06-09T00:00:00Z', end: '2026-06-01T00:00:00Z' })).toThrow(RangeError);
    expect(() => spanSearchVariables({ start: '', end: '2026-06-01T00:00:00Z' })).toThrow(RangeError);
    expect(() => spanSearchVariables({ start: '2026-06-01T00:00:00Z' } as never)).toThrow(RangeError);
  });
});

describe('the trips', () => {
  it('are the journey events, the newest first, named by their title or their place', () => {
    const trips = tripsFromMemory(search({
      porto: { type: 'journey', title: 'Porto weekend', start: '2025-10-03T07:00:00Z', end: '2025-10-05T20:00:00Z', at: [-8.61, 41.15] },
      lisbon: { type: 'journey', start: '2026-06-01T08:10:00Z', end: '2026-06-09T18:40:00Z', at: MUSEUM, place: 'Lisbon' },
      visit: { type: 'visit', title: 'Casa do Rio', start: '2026-06-01T15:00:00Z', at: HOTEL },
      imported: { type: 'journey', title: 'No real date', start: '2026-12-01T00:00:00Z', ingest: true },
    }));
    expect(trips).toEqual([
      {
        id: 'mem:lisbon', title: 'Lisbon', unnamed: true, place: 'Lisbon', start: '2026-06-01T08:10:00.000Z', end: '2026-06-09T18:40:00.000Z',
        location: { lat: 38.7246, lon: -9.1136 },
      },
      {
        id: 'mem:porto', title: 'Porto weekend', start: '2025-10-03T07:00:00.000Z', end: '2025-10-05T20:00:00.000Z',
        location: { lat: 41.15, lon: -8.61 },
      },
    ]);
  });

  it('are none in a Memory without Google Timeline trips', () => {
    expect(tripsFromMemory(search({ a: { type: 'visit', start: '2026-06-01T15:00:00Z', at: HOTEL } }))).toEqual([]);
    expect(tripsFromMemory({ search: { edges: [] } })).toEqual([]);
    expect(tripsFromMemory(null)).toEqual([]);
  });

  it('are called after their place when the import titled them only "Trip"', () => {
    const trips = tripsFromMemory(search({
      lisbon: { type: 'journey', title: 'Trip', start: '2026-06-01T08:10:00Z', end: '2026-06-09T18:40:00Z', at: HOTEL, place: 'Casa do Rio', placeId: 'p1' },
      nowhere: { type: 'journey', title: 'Trip', start: '2026-03-01T08:10:00Z', end: '2026-03-02T18:40:00Z', at: MUSEUM },
    }));
    expect(trips.map(({ title, unnamed }) => [title, unnamed])).toEqual([['Casa do Rio', true], ['Trip', true]]);
  });

  it('end where they start when Memory has no end', () => {
    const [trip] = tripsFromMemory(search({ t: { type: 'journey', title: 'Day out', start: '2026-06-03T09:00:00Z', at: MUSEUM } }));
    expect(trip).toMatchObject({ start: '2026-06-03T09:00:00.000Z', end: '2026-06-03T09:00:00.000Z' });
  });
});

const week = {
  trip: { type: 'journey', title: 'Lisbon', start: '2026-06-01T08:10:00Z', end: '2026-06-09T18:40:00Z', at: MUSEUM },
  train: { type: 'travel', start: '2026-06-01T14:20:00Z', end: '2026-06-01T14:55:00Z' },
  hotel1: { type: 'visit', title: 'Casa do Rio', place: 'Casa do Rio', start: '2026-06-01T15:00:00Z', end: '2026-06-02T08:00:00Z', at: HOTEL },
  // Out for coffee and back: Timeline splits the stay in two.
  hotel2: { type: 'visit', title: 'Casa do Rio', place: 'Casa do Rio', start: '2026-06-02T08:12:00Z', end: '2026-06-02T09:00:00Z', at: HOTEL },
  walk: { type: 'travel', start: '2026-06-02T09:00:00Z', end: '2026-06-02T09:40:00Z', at: [-9.12, 38.72] },
  museum: { type: 'visit', title: 'Museu do Azulejo', start: '2026-06-02T09:40:00Z', end: '2026-06-02T11:30:00Z', at: MUSEUM },
  // Inside. The phone puts two of them 300 m off.
  tiles1: { photo: true, title: 'IMG_2041.jpg', start: '2026-06-02T10:05:00Z', at: [-9.1105, 38.7252] },
  tiles2: { photo: true, title: 'IMG_2042.jpg', start: '2026-06-02T10:06:00Z', at: [-9.1105, 38.7252] },
  tiles3: { photo: true, title: 'IMG_2043.jpg', start: '2026-06-02T11:10:00Z', at: MUSEUM },
  // A burst at the viewpoint, with no visit around it.
  view1: { photo: true, title: 'Rooftops', start: '2026-06-02T17:00:00Z', at: VIEWPOINT, place: 'Miradouro de Santa Luzia' },
  view2: { photo: true, title: 'Rooftops again', start: '2026-06-02T17:09:00Z', at: [-9.1302, 38.7119] },
  view3: { photo: true, title: 'Sunset', start: '2026-06-02T17:20:00Z', at: [-9.1301, 38.7117] },
  // A scan with no date of its own, only when it was imported.
  scan: { photo: true, title: 'Old ticket', start: '2026-06-05T12:00:00Z', at: STATION, ingest: true },
  station: { type: 'visit', title: 'Santa Apolónia', start: '2026-06-09T17:30:00Z', end: '2026-06-09T18:05:00Z', at: STATION },
} satisfies Record<string, Row>;

describe('the stops of a span', () => {
  it('leave out the trip and the travel between places', () => {
    const result = withoutMovement(search(week));
    const ids = result.search.edges.map(({ node }) => node.id);
    expect(ids).not.toContain('trip');
    expect(ids).not.toContain('train');
    expect(ids).not.toContain('walk');
    expect(ids).toContain('hotel1');
    expect(ids).toContain('tiles1');
    // What has nothing to leave out is the same object.
    const still = search({ a: week.museum });
    expect(withoutMovement(still)).toBe(still);
    // The rest projects as the globe does.
    expect(memoryToStory(result).items!.map(({ id }) => id).sort()).toEqual(['mem:hotel1', 'mem:hotel2', 'mem:museum', 'mem:station']);
  });

  it('are in time order, one for each place, with the pictures taken there', () => {
    expect(journeyStops(search(week))).toEqual([
      {
        id: 'mem:hotel1', visit: true, memberIds: ['mem:hotel1', 'mem:hotel2'], title: 'Casa do Rio', place: 'Casa do Rio',
        start: '2026-06-01T15:00:00.000Z', end: '2026-06-02T09:00:00.000Z', lat: 38.711, lon: -9.1285,
      },
      {
        id: 'mem:museum', visit: true, memberIds: ['mem:museum', 'mem:tiles1', 'mem:tiles2', 'mem:tiles3'], pictureId: 'mem:tiles1',
        title: 'Museu do Azulejo', start: '2026-06-02T09:40:00.000Z', end: '2026-06-02T11:30:00.000Z', lat: 38.7246, lon: -9.1136,
      },
      {
        id: 'mem:view1', memberIds: ['mem:view1', 'mem:view2', 'mem:view3'], title: 'Rooftops', place: 'Miradouro de Santa Luzia',
        start: '2026-06-02T17:00:00.000Z', end: '2026-06-02T17:20:00.000Z', lat: 38.7118, lon: -9.13,
      },
      {
        id: 'mem:station', visit: true, memberIds: ['mem:station'], title: 'Santa Apolónia',
        start: '2026-06-09T17:30:00.000Z', end: '2026-06-09T18:05:00.000Z', lat: 38.7137, lon: -9.1225,
      },
    ]);
  });

  it('keep two places apart that are close but have different names', () => {
    const stops = journeyStops(search({
      hotel: { type: 'visit', title: 'Casa do Rio', start: '2026-06-03T07:00:00Z', end: '2026-06-03T08:00:00Z', at: HOTEL },
      cafe: { type: 'visit', title: 'Cafe next door', start: '2026-06-03T08:02:00Z', end: '2026-06-03T08:30:00Z', at: [-9.1284, 38.7112] },
    }));
    expect(stops.map(({ id }) => id)).toEqual(['mem:hotel', 'mem:cafe']);
  });

  it('keeps a distant photo at its own stop even during a recorded visit', () => {
    const stops = journeyStops(search({
      visit: { type: 'visit', title: 'Cafe', start: '2026-06-04T09:00:00Z', end: '2026-06-04T10:00:00Z', at: MUSEUM },
      photo: { photo: true, title: 'Front door', start: '2026-06-04T09:30:00Z', at: [MUSEUM[0], MUSEUM[1] + .0036] },
    }));
    expect(stops.map(({ id, pictureId }) => [id, pictureId])).toEqual([['mem:visit', undefined], ['mem:photo', undefined]]);
  });

  it('go by the place that Memory linked, where it linked one', () => {
    const stops = journeyStops(search({
      a: { type: 'visit', start: '2026-06-04T09:00:00Z', end: '2026-06-04T10:00:00Z', at: MUSEUM, placeId: 'place_1', place: 'Museum' },
      // The same place, with its entrance 200 m from where the first visit put it.
      b: { type: 'visit', start: '2026-06-04T10:05:00Z', end: '2026-06-04T11:00:00Z', at: [-9.1115, 38.7246], placeId: 'place_1', place: 'Museum' },
      // Right beside it. Another place all the same.
      c: { type: 'visit', start: '2026-06-04T11:03:00Z', end: '2026-06-04T11:20:00Z', at: MUSEUM, placeId: 'place_2', place: 'Garden' },
    }));
    expect(stops.map(({ memberIds }) => memberIds)).toEqual([['mem:a', 'mem:b'], ['mem:c']]);
    // Without a title the place names it.
    expect(stops[0]).toMatchObject({ title: 'Museum', place: 'Museum' });
  });

  it(`start again after more than ${SAME_STOP_GAP_MINUTES} minutes at the same place`, () => {
    const stops = journeyStops(search({
      a: { photo: true, title: 'Morning', start: '2026-06-05T08:00:00Z', at: VIEWPOINT },
      b: { photo: true, title: 'Still there', start: '2026-06-05T08:15:00Z', at: VIEWPOINT },
      c: { photo: true, title: 'Back later', start: '2026-06-05T08:31:00Z', at: VIEWPOINT },
    }));
    expect(stops.map(({ memberIds }) => memberIds)).toEqual([['mem:a', 'mem:b'], ['mem:c']]);
  });

  it('do not drift along a walk, one photo a few minutes after the other', () => {
    const rows = Object.fromEntries(Array.from({ length: 4 }, (_, i) => [`p${i}`, {
      photo: true, title: `Along the river ${i}`, start: `2026-06-06T10:0${i * 3}:00Z`, at: [-9.14 + i * 0.0009, 38.705] as [number, number],
    }]));
    // Each is 78 m from the one before. The last is 235 m from the first.
    expect(journeyStops(search(rows)).map(({ memberIds }) => memberIds)).toEqual([['mem:p0', 'mem:p1'], ['mem:p2', 'mem:p3']]);
  });

  it('let only a visit make a stop last, so a booking for the week does not swallow its days', () => {
    const stops = journeyStops(search({
      booking: { title: 'Casa do Rio booking', start: '2026-06-01T14:00:00Z', end: '2026-06-09T10:00:00Z', at: HOTEL },
      hotel: { type: 'visit', title: 'Casa do Rio', start: '2026-06-01T14:10:00Z', end: '2026-06-02T08:00:00Z', at: HOTEL },
      beach: { photo: true, title: 'Beach', start: '2026-06-02T15:00:00Z', at: [-9.2, 38.69] },
    }));
    expect(stops.map(({ id, memberIds }) => [id, memberIds])).toEqual([
      ['mem:hotel', ['mem:booking', 'mem:hotel']],
      ['mem:beach', ['mem:beach']],
    ]);
    // The first photo is the picture of a stop that a visit stands for. A photo needs none.
    expect(stops.map(({ pictureId }) => pictureId)).toEqual([undefined, undefined]);
  });

  it('end when the last of them began, however long the memory that stands for them lasted', () => {
    const [stop] = journeyStops(search({
      booking: { title: 'Casa do Rio booking', start: '2026-06-01T14:00:00Z', end: '2026-06-09T10:00:00Z', at: HOTEL },
      lobby: { photo: true, title: 'Lobby', start: '2026-06-01T14:05:00Z', at: HOTEL },
    }));
    expect(stop).toMatchObject({ id: 'mem:booking', start: '2026-06-01T14:00:00.000Z', end: '2026-06-01T14:05:00.000Z' });
  });

  it('are called after their place when the import titled a visit only "Visit"', () => {
    const [stop] = journeyStops(search({
      cafe: { type: 'visit', title: 'Visit', place: 'Rua das Flores 12', start: '2026-06-03T10:00:00Z', end: '2026-06-03T10:40:00Z', at: MUSEUM },
    }));
    expect(stop).toMatchObject({ title: 'Rua das Flores 12', place: 'Rua das Flores 12' });
    const story = memoryToStory(search({ cafe: { type: 'visit', title: 'Visit', place: 'Rua das Flores 12', start: '2026-06-03T10:00:00Z', at: MUSEUM } }));
    expect(story.items?.[0]).toMatchObject({ title: 'Rua das Flores 12' });
    // Home keeps its name.
    const home = memoryToStory(search({ home: { type: 'visit', title: 'Home', place: 'Rua Nova 1', start: '2026-06-03T20:00:00Z', at: HOTEL } }));
    expect(home.items?.[0]).toMatchObject({ title: 'Home' });
  });

  it('take the time that somebody gave a camera clock', () => {
    const rows = search({
      museum: week.museum,
      // The camera wrote Lisbon's wall clock with a UTC suffix: taken at 10:20 there, an hour before it says.
      tiles: { photo: true, title: 'Blue tiles', start: '2026-06-02T11:50:00Z', at: MUSEUM },
    });
    expect(journeyStops(rows).map(({ memberIds }) => memberIds)).toEqual([['mem:museum'], ['mem:tiles']]);
    const corrected = mediaItemsFromMemory(rows).map((media) => ({ ...media, capturedAt: '2026-06-02T10:50:00.000Z' }));
    expect(journeyStops(rows, corrected).map(({ memberIds }) => memberIds)).toEqual([['mem:museum', 'mem:tiles']]);
  });

  it('are none for a span with nothing in it, or only travel', () => {
    expect(journeyStops({ search: { edges: [] } })).toEqual([]);
    expect(journeyStops(undefined)).toEqual([]);
    expect(journeyStops(search({ train: week.train, trip: week.trip }))).toEqual([]);
  });
});

describe('a span inside a selection', () => {
  const span = { start: '2026-06-01T00:00:00Z', end: '2026-06-09T23:59:59Z' };

  it('is the part of it that the selection has', () => {
    expect(spanWithin(span, {})).toEqual({ span: { start: '2026-06-01T00:00:00.000Z', end: '2026-06-09T23:59:59.000Z' }, clipped: false });
    expect(spanWithin(span, { startTime: '2026-06-03T00:00:00Z' }))
      .toEqual({ span: { start: '2026-06-03T00:00:00.000Z', end: '2026-06-09T23:59:59.000Z' }, clipped: true });
    expect(spanWithin(span, { startTime: '2026-05-01T00:00:00Z', endTime: '2026-06-05T00:00:00Z' }))
      .toEqual({ span: { start: '2026-06-01T00:00:00.000Z', end: '2026-06-05T00:00:00.000Z' }, clipped: true });
  });

  it('is nothing outside the selection and refuses a span that is none', () => {
    expect(spanWithin(span, { startTime: '2026-07-01T00:00:00Z' })).toBeNull();
    expect(() => spanWithin({ start: span.end, end: span.start }, {})).toThrow(RangeError);
  });
});

describe('the place of a trip without a name', () => {
  const trip = { id: 'mem:trip', title: 'Trip', unnamed: true, start: '2026-06-01T08:00:00.000Z', end: '2026-06-09T19:00:00.000Z', location: { lat: HOTEL[1], lon: HOTEL[0] } };

  it('is asked of the visits right there before the trip ended, within the selection', () => {
    const asked = tripPlaceSearchVariables(trip)!;
    expect(asked).toMatchObject({ eventTypes: ['visit'], endTime: trip.end });
    expect(asked).not.toHaveProperty('startTime');
    const [west, south, east, north] = asked.bbox;
    expect(east - west).toBeCloseTo(0.001);
    expect(north - south).toBeCloseTo(0.001);
    expect(tripPlaceSearchVariables(trip, { startTime: '2026-05-01T00:00:00Z', endTime: '2026-06-05T00:00:00Z', bbox: [HOTEL[0], 38, -9, 39] }))
      .toMatchObject({ startTime: '2026-05-01T00:00:00.000Z', endTime: '2026-06-05T00:00:00.000Z', bbox: [HOTEL[0], south, east, north] });
    expect(tripPlaceSearchVariables(trip, { bbox: [0, 0, 1, 1] })).toBeUndefined();
  });

  it('is not asked for a trip with a name, a place or no position', () => {
    expect(tripPlaceSearchVariables({ ...trip, title: 'Trip to Lisbon', unnamed: undefined })).toBeUndefined();
    expect(tripPlaceSearchVariables({ ...trip, place: 'Lisbon' })).toBeUndefined();
    expect(tripPlaceSearchVariables({ ...trip, location: undefined })).toBeUndefined();
  });

  it('is the name of the visit found, or its place when Google gave it none', () => {
    expect(withTripPlace(trip, search({ h: { type: 'visit', title: 'Casa do Rio', start: '2026-06-02T08:40:00Z', at: HOTEL } })))
      .toMatchObject({ title: 'Casa do Rio', place: 'Casa do Rio' });
    expect(withTripPlace(trip, search({ h: { type: 'visit', title: 'Visit', start: '2026-06-02T08:40:00Z', at: HOTEL, place: 'Rua do Rio 5', placeId: 'p1' } })))
      .toMatchObject({ title: 'Rua do Rio 5', place: 'Rua do Rio 5' });
    expect(withTripPlace(trip, search({ h: { type: 'visit', title: 'Visit', start: '2026-06-02T08:40:00Z', at: HOTEL } }))).toBe(trip);
    expect(withTripPlace(trip, search({}))).toBe(trip);
  });
});
