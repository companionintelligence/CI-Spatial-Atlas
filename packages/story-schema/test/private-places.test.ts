/** Home and work stay out of what leaves Atlas. All places here are made up. */
import { describe, expect, it } from 'vitest';
import {
  KNOWN_PLACES_QUERY, PRIVATE_VISITS_QUERY, PrivatePlacesUnknown, buildScrapbookStory, keysAt, leftOutLines, placesAnything,
  placesAround, privatePlacesFromMemory, sharedCopy, storyToKml, type Item, type PrivatePlace, type ScrapbookEntry, type Story,
} from '../src/index.js';

/** A made-up flat in Lisbon and a made-up office. */
const HOME: PrivatePlace = { kind: 'home', lat: 38.7211, lon: -9.1456 };
const WORK: PrivatePlace = { kind: 'work', lat: 38.7365, lon: -9.1423 };
/** Degrees of latitude for a number of metres. */
const north = (metres: number) => metres / 111_195;

const at = (place: { lat: number; lon: number }, metres = 0) => ({ lat: place.lat + north(metres), lon: place.lon });

const entry = (id: string, title: string, iso: string, where: { lat: number; lon: number }, extra: Partial<ScrapbookEntry> = {}): ScrapbookEntry => ({
  id, title, timeMs: Date.parse(iso), ...where, media: { url: `https://photos.test/${id}.jpg`, kind: 'image' }, ...extra,
});

/** A weekend in Lisbon that leaves from home and comes back there. */
const WEEKEND = [
  entry('leave', 'Leaving the flat', '2026-06-05T08:10:00Z', at(HOME, 40)),
  entry('castle', 'Castle walls', '2026-06-05T10:00:00Z', { lat: 38.7139, lon: -9.1335 }),
  entry('belem', 'Tower at Belém', '2026-06-06T11:30:00Z', { lat: 38.6916, lon: -9.216 }, {
    travelFromPrevious: { fromId: 'castle', mode: 'train' },
  }),
  entry('back', 'Back home', '2026-06-07T19:45:00Z', at(HOME, -60), { travelFromPrevious: { fromId: 'belem', mode: 'train' } }),
];

const journey = () => buildScrapbookStory(WEEKEND, { title: 'Lisbon weekend' });

const track = (id: string, points: { lat: number; lon: number }[]): Item => ({
  id, type: 'track', title: 'Walk',
  path: points.map((p, i) => ({ ...p, time: new Date(Date.parse('2026-06-05T08:00:00Z') + i * 60_000).toISOString() })),
});

/** A walk that starts at home, runs along a street to the north and away. */
const walkFromHome = (metresApart = 100, count = 12) =>
  Array.from({ length: count }, (_, i) => at(HOME, i * metresApart));

describe('sharedCopy', () => {
  it('gives the story back as it is when there is no home or work', () => {
    const story = journey();
    expect(sharedCopy(story, [])).toEqual({ story, leftOut: [], putBack: [] });
    expect(sharedCopy(story, []).story).toBe(story);
  });

  it('gives back the same story when nothing in it is near home or work', () => {
    const story = journey();
    const far: PrivatePlace = { kind: 'home', lat: 41.15, lon: -8.61 };
    expect(sharedCopy(story, [far]).story).toBe(story);
  });

  it('never lets the server’s notes about home and work out', () => {
    const story = { ...journey(), sharing: { places: [HOME], putBack: ['sb-leave'] } } as Story;
    expect('sharing' in sharedCopy(story, []).story).toBe(false);
    expect(JSON.stringify(sharedCopy(story, [HOME]).story)).not.toContain('sharing');
  });

  it('leaves out the first and last stops at home, with their photos and the leg to them', () => {
    const { story, leftOut } = sharedCopy(journey(), [HOME]);
    expect(story.scenes.map((s) => s.id)).toEqual(['sb-castle', 'sb-belem']);
    expect(story.media?.map((m) => m.id)).toEqual(['sb-media-castle', 'sb-media-belem']);
    expect(leftOut).toEqual([
      { key: 'sb-leave', kind: 'stop', place: 'home', title: 'Leaving the flat' },
      { key: 'sb-back', kind: 'stop', place: 'home', title: 'Back home' },
    ]);
    // Castle to Belém is still the leg it was.
    expect(story.scenes[1]!.travelFromPrevious).toEqual({ fromId: 'sb-castle', mode: 'train' });
  });

  it('keeps no trace of where home is, in the story or its KML', () => {
    const { story } = sharedCopy(journey(), [HOME]);
    for (const text of [JSON.stringify(story), storyToKml(story)]) {
      expect(text).not.toMatch(/38\.72[01]/);
      expect(text).not.toContain('-9.145');
      expect(text).not.toContain('Leaving the flat');
    }
  });

  it('drops a travel choice whose leg began at a stop that went', () => {
    const entries = [
      entry('cafe', 'Coffee', '2026-06-05T08:00:00Z', { lat: 38.7139, lon: -9.1335 }),
      entry('home', 'Lunch at home', '2026-06-05T12:00:00Z', at(HOME)),
      entry('river', 'River walk', '2026-06-05T16:00:00Z', { lat: 38.7075, lon: -9.1364 }, { travelFromPrevious: { fromId: 'home', mode: 'walk' } }),
    ];
    const { story } = sharedCopy(buildScrapbookStory(entries), [HOME]);
    expect(story.scenes.map((s) => s.id)).toEqual(['sb-cafe', 'sb-river']);
    expect(story.scenes[1]!.travelFromPrevious).toBeUndefined();
  });

  it('counts within 300 m as at home and farther as somewhere else', () => {
    const story = buildScrapbookStory([
      entry('near', 'Bakery on the corner', '2026-06-05T08:00:00Z', at(HOME, 250)),
      entry('away', 'Park', '2026-06-05T09:00:00Z', at(HOME, 450)),
    ]);
    expect(sharedCopy(story, [HOME]).story.scenes.map((s) => s.id)).toEqual(['sb-away']);
  });

  it('leaves out a photo taken at home whatever it came from', () => {
    const story: Story = {
      schema: 'companion.atlas/story@1', id: 's', title: 'Photos', scenes: [],
      media: [
        { id: 'sofa', kind: 'image', uri: 'https://photos.test/sofa.jpg', caption: 'The cat on the sofa', location: at(HOME, 10) },
        { id: 'tram', kind: 'image', uri: 'https://photos.test/tram.jpg', location: { lat: 38.7139, lon: -9.1335 } },
      ],
      items: [
        { id: 'pin', type: 'marker', title: 'Parking', position: at(WORK, 30) },
        { id: 'note', type: 'note', text: 'desk', position: at(WORK, -20) },
      ],
      cover: 'https://photos.test/sofa.jpg',
    };
    const { story: copy, leftOut } = sharedCopy(story, [HOME, WORK]);
    expect(copy.media?.map((m) => m.id)).toEqual(['tram']);
    expect(copy.items).toEqual([]);
    expect(copy.cover).toBeUndefined();
    expect(leftOut.map(({ key, kind, place }) => [key, kind, place])).toEqual([
      ['sofa', 'photo', 'home'], ['pin', 'pin', 'work'], ['note', 'note', 'work'],
    ]);
  });

  it('keeps a stop that the person put back, with its photo', () => {
    const { story, leftOut, putBack } = sharedCopy(journey(), [HOME], ['sb-back']);
    expect(story.scenes.map((s) => s.id)).toEqual(['sb-castle', 'sb-belem', 'sb-back']);
    expect(story.media?.map((m) => m.id)).toContain('sb-media-back');
    expect(leftOut.map((e) => e.key)).toEqual(['sb-leave']);
    expect(putBack).toEqual([{ key: 'sb-back', kind: 'stop', place: 'home', title: 'Back home' }]);
  });

  it('gives back the same story when everything near home was put back', () => {
    const story = journey();
    const copy = sharedCopy(story, [HOME], keysAt(sharedCopy(story, [HOME]).leftOut, 'home'));
    expect(copy.story).toBe(story);
    expect(copy.leftOut).toEqual([]);
    expect(copy.putBack).toHaveLength(2);
  });

  it('leaves out a stop whose camera is elsewhere when all it shows is at home', () => {
    const story: Story = {
      schema: 'companion.atlas/story@1', id: 's', title: 'Scenes',
      media: [{ id: 'm', kind: 'image', uri: 'https://photos.test/m.jpg', location: at(HOME) }],
      scenes: [{ id: 'overview', title: 'Over the city', mediaIds: ['m'], camera: { location: { lat: 38.75, lon: -9.2 } } }],
    };
    expect(sharedCopy(story, [HOME]).story.scenes).toEqual([]);
  });

  it('cuts a recorded route short of home at the end where it starts', () => {
    const story = { ...journey(), items: [track('walk', walkFromHome(110))] };
    const { story: copy, leftOut } = sharedCopy(story, [HOME]);
    const [walk] = copy.items as Extract<Item, { type: 'track' }>[];
    // 0 to 220 m are inside the circle; the rest, 330 to 1,210 m, is kept.
    expect(walk!.path).toHaveLength(9);
    expect(walk!.path[0]!.lat).toBeCloseTo(HOME.lat + north(330), 6);
    expect(leftOut).toContainEqual({ key: 'walk@home', kind: 'route', place: 'home', title: 'Walk' });
  });

  it('cuts where a route passes home, into two routes that the stops keep', () => {
    // From 880 m south of home to 880 m north of it, a sample every 110 m.
    const through = Array.from({ length: 17 }, (_, i) => at(HOME, -880 + i * 110));
    const story: Story = {
      schema: 'companion.atlas/story@1', id: 's', title: 'Through',
      items: [track('run', through)],
      scenes: [{ id: 'run', title: 'Morning run', itemIds: ['run'], camera: { location: { lat: 38.75, lon: -9.2 } } }],
    };
    const { story: copy } = sharedCopy(story, [HOME]);
    expect(copy.items?.map((item) => item.id)).toEqual(['run', 'run~2']);
    expect((copy.items as Extract<Item, { type: 'track' }>[]).map((piece) => piece.path.length)).toEqual([6, 6]);
    expect(copy.scenes[0]!.itemIds).toEqual(['run', 'run~2']);
    for (const piece of copy.items as Extract<Item, { type: 'track' }>[]) {
      for (const p of piece.path) expect(Math.abs(p.lat - HOME.lat)).toBeGreaterThan(north(300));
    }
  });

  it('cuts between two far-apart samples whose line runs past the door', () => {
    const sparse = [at(HOME, -1500), at(HOME, -500), at(HOME, 500), at(HOME, 1500)];
    const { story } = sharedCopy({ schema: 'companion.atlas/story@1', id: 's', title: 'Bus', scenes: [], items: [track('bus', sparse)] }, [HOME]);
    expect((story.items as Extract<Item, { type: 'track' }>[]).map((piece) => piece.path.length)).toEqual([2, 2]);
  });

  it('cuts a drawn line the same way and drops a route that is all near home', () => {
    const story: Story = {
      schema: 'companion.atlas/story@1', id: 's', title: 'Lines', scenes: [],
      items: [
        { id: 'line', type: 'line', positions: walkFromHome(110, 8) },
        track('garden', [at(HOME, 10), at(HOME, 20), at(HOME, 30)]),
      ],
    };
    const { story: copy, leftOut } = sharedCopy(story, [HOME]);
    expect(copy.items?.map((item) => item.id)).toEqual(['line']);
    expect((copy.items![0] as Extract<Item, { type: 'line' }>).positions).toHaveLength(5);
    expect(leftOut.map((e) => e.key)).toEqual(['line@home', 'garden@home']);
  });

  it('keeps a route whole once it is put back for that place and cuts it at the other', () => {
    const commute = [at(HOME), at(HOME, 500), at(HOME, 1000), at(WORK, -500), at(WORK)];
    const story: Story = { schema: 'companion.atlas/story@1', id: 's', title: 'Commute', scenes: [], items: [track('commute', commute)] };
    const { story: copy, leftOut, putBack } = sharedCopy(story, [HOME, WORK], ['commute@home']);
    const path = (copy.items![0] as Extract<Item, { type: 'track' }>).path;
    expect(path[0]).toMatchObject(at(HOME));
    expect(path[path.length - 1]!.lat).toBeLessThan(WORK.lat - north(300));
    expect(leftOut.map((e) => e.key)).toEqual(['commute@work']);
    expect(putBack.map((e) => e.key)).toEqual(['commute@home']);
  });

  it('drops the story’s own camera when it looks at home, also when nothing else is there', () => {
    const story: Story = { ...journey(), view: { camera: { location: at(HOME) }, basemap: 'satellite' } };
    expect(sharedCopy(story, [HOME]).story.view).toEqual({ basemap: 'satellite' });
    const overview: Story = { schema: 'companion.atlas/story@1', id: 'o', title: 'Overview', scenes: [], view: { camera: { location: at(HOME) } } };
    expect(sharedCopy(overview, [HOME])).toEqual({ story: { ...overview, view: {} }, leftOut: [], putBack: [] });
  });
});

describe('leftOutLines', () => {
  it('counts per place and says what happened to routes', () => {
    const { leftOut } = sharedCopy({ ...journey(), items: [track('walk', walkFromHome())] }, [HOME]);
    expect(leftOutLines(leftOut)).toEqual([{ place: 'home', text: '2 stops at Home are left out. A route stops short of Home.' }]);
    expect(leftOutLines([{ key: 'p', kind: 'photo', place: 'work' }])).toEqual([{ place: 'work', text: '1 photo at Work is left out.' }]);
    expect(leftOutLines([
      { key: 'a', kind: 'stop', place: 'home' }, { key: 'b', kind: 'photo', place: 'home' }, { key: 'c', kind: 'pin', place: 'home' },
    ], true)).toEqual([{ place: 'home', text: '1 stop, 1 photo and 1 pin at Home are put back.' }]);
  });
});

describe('placesAround / placesAnything', () => {
  it('keeps the places near what the story shows and none far from it', () => {
    const porto: PrivatePlace = { kind: 'home', lat: 41.15, lon: -8.61 };
    expect(placesAround([HOME, WORK, porto], journey())).toEqual([HOME, WORK]);
    expect(placesAnything(journey())).toBe(true);
    expect(placesAnything({ schema: 'companion.atlas/story@1', id: 'x', title: 'Words', scenes: [{ id: 'a', narrative: 'no place' }] })).toBe(false);
  });
});

describe('privatePlacesFromMemory', () => {
  const visit = (title: string, where: { lat: number; lon: number }, more: Record<string, unknown> = {}) => ({
    node: {
      __typename: 'EventType', eventType: 'visit', title, sourceSystem: 'google_timeline',
      locationCoordinates: { type: 'Point', coordinates: [where.lon, where.lat] }, ...more,
    },
  });

  /** A Memory that answers the two queries, one page of visits at a time. */
  function memory(known: unknown[], pages: unknown[][], { more = false } = {}) {
    const sent: { query: string; variables: Record<string, unknown> }[] = [];
    const send = async (query: string, variables: Record<string, unknown>) => {
      sent.push({ query, variables });
      if (query === KNOWN_PLACES_QUERY) return { knownPlaces: known };
      if (query !== PRIVATE_VISITS_QUERY) throw new Error('unexpected query');
      const index = Number(variables.after ?? 0);
      const last = index >= pages.length - 1;
      // With `more`, a Memory whose visits never end.
      const edges = more ? pages[0] : pages[index] ?? [];
      return { search: { pageInfo: { hasNextPage: more || !last, endCursor: String(index + 1) }, edges } };
    };
    return { send, sent };
  }

  it('takes known homes and workplaces and Timeline visits titled exactly Home or Work', async () => {
    const { send, sent } = memory(
      [
        { id: 'k1', kind: 'home', coordinates: { lat: HOME.lat, lng: HOME.lon } },
        { id: 'k2', kind: 'school', coordinates: { lat: 38.75, lng: -9.15 } },
        { id: 'k3', kind: 'work', coordinates: null },
      ],
      [[
        visit('Work', WORK),
        visit('Work', at(WORK, 5)),
        visit('Home Depot', { lat: 38.7, lon: -9.3 }),
        visit('Home', { lat: 38.8, lon: -9.3 }, { sourceSystem: 'calendar' }),
        visit('Home', { lat: 38.8, lon: -9.4 }, { eventType: 'travel' }),
      ]],
    );
    expect(await privatePlacesFromMemory(send, journey())).toEqual([HOME, WORK]);
    expect(sent.map((s) => s.query)).toEqual([KNOWN_PLACES_QUERY, PRIVATE_VISITS_QUERY]);
  });

  it('asks only what a history sign-in may ask', () => {
    for (const query of [KNOWN_PLACES_QUERY, PRIVATE_VISITS_QUERY]) {
      expect(query).not.toMatch(/\bquery:\s|description|metadata|participant|activeFrom|activeTo|bbox/);
    }
    expect(PRIVATE_VISITS_QUERY).toContain('hasLocation: true');
  });

  it('reads every page of visits', async () => {
    const { send, sent } = memory([], [[visit('Home', HOME)], [], [visit('Work', WORK)]]);
    // An empty page ends it: a server that says there is more and gives nothing is not asked again.
    expect(await privatePlacesFromMemory(send, journey())).toEqual([HOME]);
    expect(sent).toHaveLength(3);
  });

  it('asks for the days of the story as well when the newest visits run past twenty pages', async () => {
    const { send, sent } = memory([], [[visit('Home', HOME)]], { more: true });
    await expect(privatePlacesFromMemory(send, journey())).rejects.toBeInstanceOf(PrivatePlacesUnknown);
    const windows = sent.filter((s) => s.variables.startTime).map((s) => [s.variables.startTime, s.variables.endTime]);
    expect(windows[0]).toEqual(['2026-06-04T08:10:00.000Z', '2026-06-08T19:45:00.000Z']);
  });

  it('says so when Memory does not answer with known places', async () => {
    await expect(privatePlacesFromMemory(async () => ({}), journey())).rejects.toThrow('did not say where home and work are');
    await expect(privatePlacesFromMemory(async () => { throw new Error('Companion Memory did not answer.'); }, journey()))
      .rejects.toThrow('Companion Memory did not answer.');
  });
});
