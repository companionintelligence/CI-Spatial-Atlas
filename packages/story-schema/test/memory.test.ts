import { describe, it, expect } from 'vitest';
import {
  LOCATED_HISTORY_QUERY, LOCATED_HISTORY_QUERY_EXCLUDING, LOCATED_MEDIA_QUERY, LOCATED_MEDIA_QUERY_EXCLUDING, TIMELINE_EVENT_TYPES,
  lacksExcludeEventTypes, gatewayMediaPath, mediaItemsFromMemory, memoryToStory, readGeoJsonPoint,
  createEventInputFromStory, loadStory, storyEntities, timelineBounds, TooLargeForMemory, writeMemoryEvent,
} from '../src/index.js';
import atlas from './fixtures/atlas-story.json';

const sampleResult = {
  search: {
    edges: [
      {
        node: {
          __typename: 'EventType',
          id: 'evt_lisbon',
          title: 'Praça do Comércio',
          startTime: '2026-05-09T09:14:00Z',
          locationCoordinates: { type: 'Point', coordinates: [-9.1366, 38.7077] },
          previewUrl: '/companion/x_thumb.jpg?sig=1',
          mediaUrl: '/companion/x.jpg?sig=1',
          mediaContentType: 'image/jpeg',
          locationName: 'Lisbon',
          mediaWidth: 4032,
          mediaHeight: 3024,
        },
      },
      // null-island → rejected
      { node: { __typename: 'EventType', id: 'evt_bad', locationCoordinates: { type: 'Point', coordinates: [0, 0] }, previewUrl: 'x' } },
      // not an EventType → skipped
      { node: { __typename: 'FileType', id: 'file_1' } },
      // located video → kept
      {
        node: {
          __typename: 'EventType',
          id: 'evt_vid',
          startTime: '2026-05-09T10:00:00Z',
          locationCoordinates: { type: 'Point', coordinates: [-9.13, 38.71] },
          previewUrl: '/c/v_thumb.jpg',
          mediaUrl: '/c/v.mp4',
          mediaContentType: 'video/mp4',
        },
      },
    ],
  },
};

describe('mediaItemsFromMemory', () => {
  it('maps located events, drops the rest, and absolutizes relative presigned URLs', () => {
    const items = mediaItemsFromMemory(sampleResult, { origin: 'https://ci-server.localhost' });
    expect(items.length).toBe(2);

    const photo = items[0]!;
    expect(photo.id).toBe('mem:evt_lisbon');
    expect(photo.kind).toBe('image');
    expect(photo.location).toEqual({ lat: 38.7077, lon: -9.1366 });
    expect(photo.uri).toBe('https://ci-server.localhost/companion/x.jpg?sig=1');
    expect(photo.thumbnailUri).toBe('https://ci-server.localhost/companion/x_thumb.jpg?sig=1');
    expect(photo.capturedAt).toBe('2026-05-09T09:14:00Z');
    expect(photo.exif).toEqual({ width: 4032, height: 3024 });

    expect(items[1]!.kind).toBe('video');
  });

  it('leaves URLs relative when no origin is given', () => {
    const [photo] = mediaItemsFromMemory(sampleResult);
    expect(photo!.uri).toBe('/companion/x.jpg?sig=1');
  });

  it('puts the path that serves them before signed files, and leaves everything else alone', () => {
    const signed = '/companion/00000000-0000-4000-8000-000000000001?X-Amz-Expires=300&X-Amz-Signature=s1';
    expect(gatewayMediaPath(signed)).toBe(`/static${signed}`);
    for (const other of [`/static${signed}`, '/companion/x.jpg?sig=1', signed.split('?')[0]!, `https://files.example${signed}`]) {
      expect(gatewayMediaPath(other)).toBe(other);
    }
    const event = { __typename: 'EventType', id: 'e', locationCoordinates: { type: 'Point', coordinates: [-9.1, 38.7] },
      mediaUrl: signed, mediaContentType: 'image/jpeg' };
    const result = { search: { edges: [{ node: event }] } };
    expect(mediaItemsFromMemory(result)[0]!.uri).toBe(`/static${signed}`);
    expect(mediaItemsFromMemory(result, { origin: 'https://memory.example' })[0]!.uri).toBe(`https://memory.example/static${signed}`);
  });

  it('rejects null-island and malformed points', () => {
    expect(readGeoJsonPoint({ type: 'Point', coordinates: [0, 0] })).toBeNull();
    expect(readGeoJsonPoint({ coordinates: ['x', 1] })).toBeNull();
    expect(readGeoJsonPoint(null)).toBeNull();
    expect(readGeoJsonPoint({ type: 'Point', coordinates: [-9.1, 38.7] })).toEqual({ lat: 38.7, lon: -9.1 });
    // As in a map file: counted all the way around, and meters are no place.
    expect(readGeoJsonPoint({ type: 'Point', coordinates: [202, 21] })).toEqual({ lat: 21, lon: -158 });
    expect(readGeoJsonPoint({ type: 'Point', coordinates: [500_000, 4_649_776] })).toBeNull();
  });

  it('returns [] for a shapeless result', () => {
    expect(mediaItemsFromMemory({})).toEqual([]);
    expect(mediaItemsFromMemory(null)).toEqual([]);
  });
});

describe('memoryToStory (read path)', () => {
  it('uses the end of a dated visit when a marker or photo has no duration', () => {
    const visit = {
      __typename: 'EventType', startTime: '2026-06-10T23:45:00-04:00', endTime: '2026-06-11T04:40:30Z',
      locationCoordinates: { type: 'Point', coordinates: [-9.1366, 38.7077] },
    };
    const events = [
      { durationMinutes: null }, { durationMinutes: 0 }, { durationMinutes: 15 },
      { endTime: '2026-06-10T23:00:00-04:00' }, { endTime: 'not-a-date' }, { endTime: null },
    ];
    const edges = events.flatMap((fields, i) => [
      { node: { ...visit, ...fields, id: 'place-' + i } },
      { node: { ...visit, ...fields, id: 'photo-' + i, previewUrl: 'https://example.org/test.jpg' } },
    ]);
    const story = memoryToStory({ search: { edges } });
    const expected = [55.5, 0, 15, undefined, undefined, undefined];
    expect(story.media!.map(m => m.durationMinutes)).toEqual(expected);
    expect(story.items!.map(m => m.durationMinutes)).toEqual(expected);
  });

  it('builds a renderable Story from a search() result, absolutizing media and deriving the clock', () => {
    const story = memoryToStory(sampleResult, { origin: 'https://ci-server.localhost' });
    expect(story.schema).toBe('companion.atlas/story@1');
    expect(story.title).toBe('Companion Memory');
    // two located media survive (null-island + FileType dropped)
    expect(story.media!.length).toBe(2);
    // clock window spans the media capture times
    expect(story.timeline!.start).toBe('2026-05-09T09:14:00.000Z');
    expect(story.timeline!.stop).toBe('2026-05-09T10:00:00.000Z');
    // media URLs absolutized against the server origin
    expect(story.media![0]!.thumbnailUri).toBe('https://ci-server.localhost/companion/x_thumb.jpg?sig=1');

    // deriveModel's entity fallback turns these into renderable located memories
    const entities = storyEntities(story);
    expect(entities.filter((e) => 'position' in e && e.position).length).toBe(2);
  });

  it('leaves out a journey that Atlas saved, which has nothing to show as a memory', () => {
    const at = (id: string, eventType?: string) => ({ node: {
      __typename: 'EventType', id, eventType, title: id, startTime: '2026-05-09T09:14:00Z',
      locationCoordinates: { type: 'Point', coordinates: [-9.13, 38.71] },
    } });
    const story = memoryToStory({ search: { edges: [at('visit', 'trip'), at('journey', 'atlas-story'), at('note', 'atlas-media'), at('plain')] } });
    expect(story.items!.map((item) => item.id)).toEqual(['mem:visit', 'mem:note', 'mem:plain']);
    for (const query of [LOCATED_MEDIA_QUERY, LOCATED_HISTORY_QUERY]) expect(query).toMatch(/^\s*eventType$/m);
  });

  it('can search for words, but not with a token that reads the history only', () => {
    expect(LOCATED_MEDIA_QUERY).toMatch(/\$query: String = ""[\s\S]*\n\s+query: \$query\n/);
    // Memory refuses a search for words with such a token.
    expect(LOCATED_HISTORY_QUERY).not.toMatch(/\bquery:/);
  });

  it('leaves the Timeline kinds out only in queries of their own, the plain ones as they were', () => {
    expect(TIMELINE_EVENT_TYPES).toEqual(['visit', 'travel', 'journey']);
    // Trip lists, day ranges and the rest send the plain queries to any Memory.
    for (const query of [LOCATED_MEDIA_QUERY, LOCATED_HISTORY_QUERY]) expect(query).not.toContain('excludeEventTypes');
    const pairs = [[LOCATED_MEDIA_QUERY, LOCATED_MEDIA_QUERY_EXCLUDING], [LOCATED_HISTORY_QUERY, LOCATED_HISTORY_QUERY_EXCLUDING]];
    for (const [plain, excluding] of pairs) {
      expect(excluding).toContain('$eventTypes: [String!], $excludeEventTypes: [String!])');
      expect(excluding).toMatch(/\n\s+eventTypes: \$eventTypes\n\s+excludeEventTypes: \$excludeEventTypes\n/);
      // Nothing else differs: the same variables, filters and fields.
      const without = excluding!.split('\n')
        .filter((line) => !/^\s*excludeEventTypes: /.test(line))
        .map((line) => line.replace(', $excludeEventTypes: [String!]', ''));
      expect(plain!.split('\n')).toEqual(without);
    }
    expect(LOCATED_HISTORY_QUERY_EXCLUDING).not.toMatch(/\bquery:|\bdescription\b|\bparticipantEntityIds\b/);
  });

  it('tells a Memory without excludeEventTypes from any other refusal', () => {
    // What a Memory from before the filter answers (graphql-js 16), word for word.
    const older = 'Field "excludeEventTypes" is not defined by type "SearchInput". Did you mean "excludeTypes", "eventTypes", or "includeTypes"?';
    expect(lacksExcludeEventTypes(new Error(older))).toBe(true);
    expect(lacksExcludeEventTypes(`Companion Memory: ${older}`)).toBe(true);
    expect(lacksExcludeEventTypes(new Error('Unknown argument "bbox" on field "search".'))).toBe(false);
    expect(lacksExcludeEventTypes(new Error('Field "excludeTypes" is not defined by type "SearchInput".'))).toBe(false);
    expect(lacksExcludeEventTypes(undefined)).toBe(false);
  });

  it('produces an empty (but valid) Story from a shapeless result', () => {
    const before = new Date().toISOString();
    const story = memoryToStory({});
    // Its clock stands at today, not at the start of 1970.
    expect(timelineBounds(story).start >= before).toBe(true);
    expect(story.media).toEqual([]);
    expect(story.scenes).toEqual([]);
  });
});

describe('createEventInputFromStory (write-back)', () => {
  it('builds an idempotent createEvent input anchored at the first located entity', () => {
    const input = createEventInputFromStory(loadStory(atlas), { shareUrl: 'https://atlas/?story=x' });
    expect(input.eventType).toBe('atlas-story');
    expect(input.sourceSystem).toBe('companion-atlas');
    expect(input.sourceId).toBe('story-pacific-journey');
    expect(input.startTime).toBe('2026-03-14T08:00:00Z');
    expect(input.endTime).toBe('2026-03-14T09:10:00Z');
    expect(input.sharingLevel).toBe('private'); // though the story is 'unlisted'
    // GeoJSON [lng, lat] of the first media (Reykjavik)
    expect(input.locationCoordinates).toEqual({ type: 'Point', coordinates: [-21.9426, 64.1466] });
    expect(input.metadata!.shareUrl).toBe('https://atlas/?story=x');
  });

  it('is where the story begins, and not at a picture that a later scene shows', () => {
    const scene = (id: string, lat: number) => ({ id, title: id, camera: { location: { lat, lon: 2 } } });
    const placeOf = (...scenes: object[]) => createEventInputFromStory(loadStory({
      schema: 'companion.atlas/story@1', id: 'trip', title: 'Trip', scenes,
      media: [{ id: 'pier', kind: 'image', uri: 'https://a.example/pier.jpg', location: { lat: 9, lon: 9 } }],
    })).locationCoordinates!.coordinates;
    expect(placeOf({ id: 'title', title: 'Our trip' }, scene('one', 1), scene('two', 3))).toEqual([2, 1]);
    expect(placeOf()).toEqual([9, 9]);
  });
});

describe('writeMemoryEvent', () => {
  const input = createEventInputFromStory(loadStory(atlas));

  /** A Memory that has the event already, and what it was asked. */
  function memoryWith(event: { deleted: boolean }) {
    const asked: [string, unknown][] = [];
    const send = async (query: string, variables: Record<string, unknown>) => {
      const name = /\{\s*(\w+)\(/.exec(query)![1]!;
      asked.push([name, variables.input]);
      if (name === 'restoreEvent') event.deleted = false;
      return { [name]: name === 'updateEvent' && event.deleted ? null : { id: 'ev1', title: 'Pacific Journey' } };
    };
    return { asked, send };
  }

  it('writes what a repeated createEvent leaves as it was', async () => {
    const { asked, send } = memoryWith({ deleted: false });
    const metadata = { ...input.metadata, words: input.description };
    expect(await writeMemoryEvent(send, input)).toEqual({ id: 'ev1', title: 'Pacific Journey' });
    expect(asked).toEqual([
      ['createEvent', { ...input, metadata }],
      // No title, time or place: Memory would take them for the person's own, and keep them from then on.
      ['updateEvent', { id: 'ev1', description: input.description, metadata }],
    ]);
  });

  /** What Atlas sends as the description of an event that Memory has like this. */
  async function sentWords(there: { description: string | null; metadata: object }, words: string | undefined) {
    let update: Record<string, unknown> = {};
    await writeMemoryEvent(async (query, variables) => {
      if (query.includes('createEvent(')) return { createEvent: { id: 'ev1', ...there } };
      update = variables.input as Record<string, unknown>;
      return { updateEvent: { id: 'ev1' } };
    }, { ...input, description: words });
    expect(update.metadata).toMatchObject({ words: words ?? '' });
    return update.description;
  }

  it('brings its own words up to date', async () => {
    const eight = { description: 'Dinner at eight', metadata: { words: 'Dinner at eight' } };
    expect(await sentWords(eight, 'Dinner at nine')).toBe('Dinner at nine');
    // Memory takes an empty text for a wish to clear it.
    expect(await sentWords(eight, undefined)).toBe('');
    expect(await sentWords(eight, 'Dinner at eight')).toBeUndefined();
    expect(await sentWords({ description: null, metadata: { words: '' } }, 'Dinner at nine')).toBe('Dinner at nine');
  });

  it('leaves the words that the person wrote in Memory', async () => {
    const anna = 'With Anna at the harbor.';
    for (const metadata of [{ words: 'Dinner at eight' }, { words: '' }, { item: { id: 'n', type: 'note' } }, {}]) {
      expect(await sentWords({ description: anna, metadata }, 'Dinner at nine')).toBeUndefined();
      expect(await sentWords({ description: anna, metadata }, undefined)).toBeUndefined();
    }
  });

  it('knows what version 0.3.3 wrote, which did not note it', async () => {
    const description = 'Dinner at eight';
    for (const metadata of [{ story: { description } }, { item: { description } }, { item: {}, mediaItem: { description } }]) {
      expect(await sentWords({ description, metadata }, 'Dinner at nine')).toBe('Dinner at nine');
    }
  });

  it('changes the type of an event that is of another one now', async () => {
    const sent: Record<string, unknown>[] = [];
    const save = (eventType: string) => writeMemoryEvent(async (query, variables) => {
      sent.push(variables.input as Record<string, unknown>);
      return query.includes('createEvent(') ? { createEvent: { id: 'ev1', eventType: 'atlas-media' } } : { updateEvent: { id: 'ev1' } };
    }, { ...input, eventType });
    await save('atlas-place');
    await save('atlas-media');
    expect([sent[1]!.eventType, sent[3]!.eventType]).toEqual(['atlas-place', undefined]);
  });

  it('keeps what Memory has noted on the event, and nothing that Atlas wrote there earlier', async () => {
    const promote = { stage: 'promote.place' };
    const sent: Record<string, unknown>[] = [];
    await writeMemoryEvent(async (query, variables) => {
      sent.push(JSON.parse(JSON.stringify(variables.input)));
      const metadata = { promote, story: 'earlier', shareUrl: 'https://atlas/?story=earlier' };
      return query.includes('createEvent(') ? { createEvent: { id: 'ev1', metadata } } : { updateEvent: { id: 'ev1' } };
    }, input);
    expect(sent[1]!.metadata).toEqual({ ...sent[0]!.metadata as object, promote });
  });

  describe('keeps a picture that only Memory has', () => {
    const url = 'data:image/jpeg;base64,/9j/AAAA';
    const fog = { id: 'fog', type: 'photo', title: 'Fog', position: { lat: 1, lon: 2 }, media: { url } };
    const pier = { id: 'pier', kind: 'image', uri: url, location: { lat: 1, lon: 2 } };
    const journey = (things: object, shows: object = { itemIds: ['fog'], mediaIds: ['pier'] }) => loadStory({
      schema: 'companion.atlas/story@1', id: 'trip', title: 'Trip', scenes: [{ id: 'one', title: 'One', ...shows }], ...things,
    });
    const whole = journey({ items: [fog], media: [pier] });

    /** What Atlas writes over an event that has `noted`. A request can have as many letters as Memory takes. */
    async function written(noted: object, metadata: object, takes = Infinity) {
      let last: Record<string, unknown> = {};
      const answer = await writeMemoryEvent(async (query, variables) => {
        if (JSON.stringify(variables).length > takes) throw new TooLargeForMemory('Too much');
        if (query.includes('createEvent(')) return { createEvent: { id: 'ev1', metadata: noted } };
        last = variables.input as Record<string, unknown>;
        return { updateEvent: { id: 'ev1' } };
      }, { ...input, metadata: metadata as Record<string, unknown> });
      return { answer, ...last.metadata as { story?: unknown; item?: unknown; mediaItem?: unknown } };
    }

    it('and that a scene of the story still shows', async () => {
      const { story, answer } = await written({ story: whole }, { story: journey({}) });
      expect(story).toEqual(whole);
      expect(answer).toEqual({ id: 'ev1', title: undefined });
      // Nothing shows them any more.
      expect((await written({ story: whole }, { story: journey({}, {}) })).story).toEqual(journey({}, {}));
      // The story has a newer one.
      const newer = journey({ items: [{ ...fog, title: 'The fog' }], media: [pier] });
      expect((await written({ story: whole }, { story: newer })).story).toEqual(newer);
    });

    it('unless the story is too large with it, and says so then', async () => {
      const bare = journey({});
      const large = journey({ items: [{ ...fog, media: { url: url + 'A'.repeat(9000) } }] });
      const { story, answer } = await written({ story: large }, { story: bare }, 9000);
      expect(story).toEqual(bare);
      expect(answer).toEqual({ id: 'ev1', title: undefined, withoutPhotos: true });
      // The story itself is too large.
      await expect(written({}, { story: large }, 9000)).rejects.toBeInstanceOf(TooLargeForMemory);
      // Memory refuses it for another reason, and would refuse the rest too.
      let sent = 0;
      await expect(writeMemoryEvent(async (query) => {
        if (query.includes('createEvent(')) return { createEvent: { id: 'ev1', metadata: { story: whole } } };
        sent += 1;
        throw new Error('Sign in first');
      }, { ...input, metadata: { story: bare } })).rejects.toThrow('Sign in first');
      expect(sent).toBe(1);
    });

    it('of a place that another file has without it', async () => {
      const pin = { id: 'fog-1', type: 'marker', title: 'Fog', position: { lat: 1, lon: 2 } };
      expect(await written({ item: fog, mediaItem: pier }, { item: pin })).toMatchObject({ item: fog, mediaItem: pier });
      expect(await written({ item: pin }, { item: fog })).toMatchObject({ item: fog });
      const other = { ...fog, media: { url: 'https://a.example/other.jpg' } };
      expect(await written({ item: fog }, { item: other })).toMatchObject({ item: other });
    });

    it('and saves a story over one that cannot be read', async () => {
      const story = journey({});
      for (const damaged of ['earlier', 7, {}, { ...whole, items: null }, { ...whole, media: [null] }, { ...whole, scenes: 'none' }])
        expect((await written({ story: damaged }, { story })).story).toEqual(story);
    });
  });

  it('brings a deleted event back before it writes to it', async () => {
    const { asked, send } = memoryWith({ deleted: true });
    expect(await writeMemoryEvent(send, input)).toMatchObject({ id: 'ev1' });
    expect(asked.map(([name]) => name)).toEqual(['createEvent', 'updateEvent', 'restoreEvent', 'updateEvent']);
    expect(asked[3]).toEqual(asked[1]);
  });

  it('rejects when Memory did not take the event, or kept the earlier version of it', async () => {
    await expect(writeMemoryEvent(async () => null, input)).rejects.toThrow(/did not confirm/);
    const stuck = async (query: string) => (query.includes('createEvent(') ? { createEvent: { id: 'ev1' } } : { updateEvent: null });
    await expect(writeMemoryEvent(stuck, input)).rejects.toThrow(/did not confirm/);
  });
});
