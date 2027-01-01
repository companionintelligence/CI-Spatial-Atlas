/** Home and work stay out of what leaves Atlas. All places here are made up. */
import { describe, expect, it } from 'vitest';
import {
  KNOWN_PLACE_CANDIDATES_QUERY, KNOWN_PLACES_QUERY, PRIVATE_VISITS_QUERY, PrivatePlacesUnknown, anythingNotChecked, buildScrapbookStory,
  checkedFor, keysAt, layersLine, leftOutLines, notCheckedLine, placesAnything, placesAround, privatePlacesChecked, privatePlacesFromMemory,
  sharedCopy, storyToKml, type Item, type PrivatePlace, type ScrapbookEntry, type Story,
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
    expect(sharedCopy(story, [])).toEqual({ story, leftOut: [], putBack: [], notChecked: [] });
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
      { key: 'stop:sb-media-leave', id: 'sb-leave', kind: 'stop', place: 'home', title: 'Leaving the flat' },
      { key: 'stop:sb-media-back', id: 'sb-back', kind: 'stop', place: 'home', title: 'Back home' },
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

  it('drops a cover that is the picture of a photo pin at home', () => {
    const story: Story = {
      schema: 'companion.atlas/story@1', id: 's', title: 'Pins', scenes: [],
      items: [{ id: 'sofa', type: 'photo', position: at(HOME, 10), media: { url: 'https://photos.test/sofa.jpg' } }],
      cover: 'https://photos.test/sofa.jpg',
    };
    const { story: copy } = sharedCopy(story, [HOME]);
    expect(copy.items).toEqual([]);
    expect(copy.cover).toBeUndefined();
  });

  it('keeps a stop that the person put back, with its photo', () => {
    const { story, leftOut, putBack } = sharedCopy(journey(), [HOME], ['stop:sb-media-back']);
    expect(story.scenes.map((s) => s.id)).toEqual(['sb-castle', 'sb-belem', 'sb-back']);
    expect(story.media?.map((m) => m.id)).toContain('sb-media-back');
    expect(leftOut.map((e) => e.id)).toEqual(['sb-leave']);
    expect(putBack).toEqual([{ key: 'stop:sb-media-back', id: 'sb-back', kind: 'stop', place: 'home', title: 'Back home' }]);
  });

  it('does not put back a picture at Work with a visit at Home', () => {
    const story = journey();
    story.media![0]!.location = at(WORK);
    const copy = sharedCopy(story, [HOME, WORK], ['stop:sb-media-leave']);
    expect(copy.story.scenes[0]).toMatchObject({ id: 'sb-leave', mediaIds: [] });
    expect(copy.story.media?.map((m) => m.id)).not.toContain('sb-media-leave');
    expect(keysAt(copy.leftOut, 'work')).toEqual(['sb-media-leave']);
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
    expect(leftOut).toContainEqual({ key: 'walk@home', id: 'walk', kind: 'route', place: 'home', title: 'Walk' });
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

  it('still splits at Work when a single edge crosses Home and Work and Home was restored', () => {
    const work: PrivatePlace = { kind: 'work', ...at(HOME, 1000) };
    const sparse = [-1000, -500, 1500, 2000].map((distance) => at(HOME, distance));
    const { story, leftOut } = sharedCopy({ ...journey(), items: [track('bus', sparse)] }, [HOME, work], ['bus@home']);
    expect(story.items?.map((item) => item.id)).toEqual(['bus', 'bus~2']);
    expect(keysAt(leftOut, 'work')).toEqual(['bus@work']);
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
    expect(sharedCopy(overview, [HOME])).toEqual({ story: { ...overview, view: {} }, leftOut: [], putBack: [], notChecked: [] });
  });
});

describe('sharedCopy: put back', () => {
  /** Stops made one for each photo, numbered in time order as Atlas composes them. */
  const composedAt = (photos: { id: string; iso: string; where: { lat: number; lon: number } }[]): Story => ({
    schema: 'companion.atlas/story@1', id: 's', title: 'Weekend',
    media: photos.map(({ id, iso, where }) => ({ id, kind: 'image', uri: `https://photos.test/${id}.jpg`, capturedAt: iso, location: where })),
    scenes: photos.map(({ id, iso }, i) => ({ id: `scene_auto_${i}`, title: `Stop ${i + 1}`, time: iso, mediaIds: [id] })),
  });
  const FRIDAY = { id: 'm-fri', iso: '2026-06-05T08:00:00Z', where: at(HOME, 20) };
  const SUNDAY = { id: 'm-sun', iso: '2026-06-07T19:00:00Z', where: at(HOME, -20) };
  const THURSDAY = { id: 'm-thu', iso: '2026-06-04T21:00:00Z', where: at(HOME, 5) };

  it('keeps the choice on the stop it was made for when the stops are numbered again', () => {
    const before = composedAt([FRIDAY, SUNDAY]);
    const friday = sharedCopy(before, [HOME]).leftOut.find((entry) => entry.id === 'scene_auto_0')!;
    expect(friday.key).toBe('stop:m-fri');
    expect(sharedCopy(before, [HOME], [friday.key]).story.scenes.map((scene) => scene.mediaIds)).toEqual([['m-fri']]);
    // A photo from Thursday night at home comes first now and takes the number the Friday stop had.
    const after = composedAt([THURSDAY, FRIDAY, SUNDAY]);
    const { story, leftOut, putBack } = sharedCopy(after, [HOME], [friday.key]);
    expect(story.scenes.map((scene) => [scene.id, scene.mediaIds])).toEqual([['scene_auto_1', ['m-fri']]]);
    expect(putBack.map((entry) => entry.id)).toEqual(['scene_auto_1']);
    expect(leftOut.map((entry) => entry.key)).toEqual(['stop:m-thu', 'stop:m-sun']);
  });

  it('keys a stop that shows nothing on where and when it is', () => {
    const story: Story = {
      schema: 'companion.atlas/story@1', id: 's', title: 'Stops',
      scenes: [{ id: 'a', title: 'Front door', time: '2026-06-05T08:00:00Z', camera: { location: at(HOME, 10) } }],
    };
    const [entry] = sharedCopy(story, [HOME]).leftOut;
    expect(entry!.key).toBe(`stop@${at(HOME, 10).lat.toFixed(4)},${HOME.lon.toFixed(4)}@2026-06-05T08:00:00.000Z`);
    expect(sharedCopy({ ...story, scenes: [{ ...story.scenes[0]!, id: 'b' }] }, [HOME], [entry!.key]).story.scenes).toHaveLength(1);
  });
});

describe('sharedCopy: the recorded way between two stops', () => {
  // A journey names the way to the stop `sb-castle` as `sb-route:castle`.
  const way = (points: { lat: number; lon: number }[], to = 'castle') => ({ ...track(`sb-route:${to}`, points), title: 'Recorded route' });
  const CASTLE = { lat: 38.7139, lon: -9.1335 };
  const BELEM = { lat: 38.6916, lon: -9.216 };
  /** The mode that a journey recorded for the leg to a stop (`source: 'recorded'`), or that the person chose. */
  const recorded = (story: Story, to: string, fromId: string, by: 'recorded' | 'person' = 'recorded'): Story => ({
    ...story,
    scenes: story.scenes.map((scene) => (scene.id === to
      ? { ...scene, travelFromPrevious: { fromId, mode: 'train', ...(by === 'recorded' ? { source: by } : {}) } as Story['scenes'][number]['travelFromPrevious'] }
      : scene)),
  });
  const modeTo = (story: Story, id: string) => story.scenes.find((scene) => scene.id === id)?.travelFromPrevious;

  it('goes whole when it comes near home, so the leg shows its estimate', () => {
    const story = { ...journey(), items: [way([...walkFromHome(), CASTLE])] };
    const { story: copy, leftOut } = sharedCopy(story, [HOME]);
    expect(copy.items).toEqual([]);
    expect(leftOut).toContainEqual({ key: 'sb-route:castle@home', id: 'sb-route:castle', kind: 'way', place: 'home', title: 'Recorded route' });
    expect(leftOutLines(leftOut)).toEqual([{ place: 'home', text: '2 stops and 1 recorded route at Home are left out.' }]);
  });

  it('stays whole when it was put back', () => {
    const story = { ...journey(), items: [way(walkFromHome())] };
    const { story: copy } = sharedCopy(story, [HOME], ['sb-route:castle@home']);
    expect(copy.items?.map((item) => [item.id, (item as Extract<Item, { type: 'track' }>).path.length])).toEqual([['sb-route:castle', 12]]);
  });

  it('takes the recorded mode of the leg with it, so the estimate is not labelled as recorded', () => {
    // Castle to Belém by way of work: both stops stay, the way goes.
    const story = recorded({ ...journey(), items: [way([CASTLE, WORK, BELEM], 'belem')] }, 'sb-belem', 'sb-castle');
    const { story: copy } = sharedCopy(story, [HOME, WORK]);
    expect(copy.scenes.map((scene) => scene.id)).toEqual(['sb-castle', 'sb-belem']);
    expect(copy.items).toEqual([]);
    expect(modeTo(copy, 'sb-belem')).toBeUndefined();
    // Put back, the way and its mode are both there.
    const kept = sharedCopy(story, [HOME, WORK], ['sb-route:belem@work']).story;
    expect(kept.items?.map((item) => item.id)).toEqual(['sb-route:belem']);
    expect(modeTo(kept, 'sb-belem')).toEqual({ fromId: 'sb-castle', mode: 'train', source: 'recorded' });
    // A mode the person chose is theirs and stays.
    const chosen = recorded({ ...journey(), items: [way([CASTLE, WORK, BELEM], 'belem')] }, 'sb-belem', 'sb-castle', 'person');
    expect(modeTo(sharedCopy(chosen, [HOME, WORK]).story, 'sb-belem')).toEqual({ fromId: 'sb-castle', mode: 'train' });
  });

  it('takes the recorded mode with a way that was never checked', () => {
    const story = recorded({ ...journey(), items: [way([CASTLE, { lat: 41.1496, lon: -8.6109 }, BELEM], 'belem')] }, 'sb-belem', 'sb-castle');
    const { story: copy, notChecked } = sharedCopy(story, [], [], { checked: checkedFor(journey()) });
    expect(notChecked).toEqual([{ id: 'sb-route:belem', kind: 'way', title: 'Recorded route' }]);
    expect(modeTo(copy, 'sb-belem')).toBeUndefined();
  });

  it('checks the edge next to a hidden endpoint in both directions before restoring a way and its mode', () => {
    const work: PrivatePlace = { kind: 'work', ...at(HOME, 1000) };
    for (const path of [[at(HOME), at(HOME, 2000)], [at(HOME, 2000), at(HOME)]]) {
      const story = recorded({ ...journey(), items: [way(path)] }, 'sb-castle', 'sb-leave');
      const home = keysAt(sharedCopy(story, [HOME, work]).leftOut, 'home');
      const copy = sharedCopy(story, [HOME, work], home);
      expect(copy.story.items).toEqual([]);
      expect(modeTo(copy.story, 'sb-castle')).toBeUndefined();
      expect(keysAt(copy.leftOut, 'work')).toEqual(['sb-route:castle@work']);
      expect(copy.putBack).toContainEqual(expect.objectContaining({ key: 'sb-route:castle@home', stillOutFor: ['work'] }));
    }
  });

  it('says that a way put back for home stays out while it also passes work', () => {
    // From the flat past the office to the castle, with a recorded mode.
    const story = recorded({ ...journey(), items: [way([...walkFromHome(150), WORK, CASTLE])] }, 'sb-castle', 'sb-leave');
    const first = sharedCopy(story, [HOME, WORK]);
    const home = keysAt(first.leftOut, 'home');
    expect(home).toEqual(['stop:sb-media-leave', 'stop:sb-media-back', 'sb-route:castle@home']);

    const { story: copy, leftOut, putBack } = sharedCopy(story, [HOME, WORK], home);
    expect(copy.scenes.map((scene) => scene.id)).toEqual(['sb-leave', 'sb-castle', 'sb-belem', 'sb-back']);
    expect(copy.items).toEqual([]);
    expect(modeTo(copy, 'sb-castle')).toBeUndefined();
    expect(leftOut).toEqual([{ key: 'sb-route:castle@work', id: 'sb-route:castle', kind: 'way', place: 'work', title: 'Recorded route' }]);
    expect(putBack).toContainEqual({
      key: 'sb-route:castle@home', id: 'sb-route:castle', kind: 'way', place: 'home', title: 'Recorded route', stillOutFor: ['work'],
    });
    expect(leftOutLines(putBack, true)).toEqual([{
      place: 'home',
      text: '2 stops at Home are put back. The recorded route at Home also passes Work. It stays out until Work is put back too.',
    }]);
    expect(leftOutLines(leftOut)).toEqual([{ place: 'work', text: '1 recorded route at Work is left out.' }]);

    // Work put back too: the way and its mode are in the copy and nothing is held back.
    const both = sharedCopy(story, [HOME, WORK], [...home, 'sb-route:castle@work']);
    expect(both.story.items?.map((item) => item.id)).toEqual(['sb-route:castle']);
    expect(modeTo(both.story, 'sb-castle')).toEqual({ fromId: 'sb-leave', mode: 'train', source: 'recorded' });
    expect(both.putBack.some((entry) => entry.stillOutFor)).toBe(false);
    expect(leftOutLines(both.putBack, true)).toEqual([
      { place: 'home', text: '2 stops and 1 recorded route at Home are put back.' },
      { place: 'work', text: '1 recorded route at Work is put back.' },
    ]);
  });

  it('speaks of several ways that another place keeps out', () => {
    const held = (id: string) => ({ key: `${id}@home`, id, kind: 'way' as const, place: 'home' as const, stillOutFor: ['work' as const] });
    expect(leftOutLines([held('a'), held('b')], true)).toEqual([{
      place: 'home', text: '2 recorded routes at Home also pass Work. They stay out until Work is put back too.',
    }]);
  });
});

describe('sharedCopy: what was checked', () => {
  const PORTO = { lat: 41.1496, lon: -8.6109 };
  const photo = (id: string, where: { lat: number; lon: number }, capturedAt = '2026-06-06T12:00:00Z') =>
    ({ id, kind: 'image' as const, uri: `https://photos.test/${id}.jpg`, capturedAt, location: where });

  it('leaves out what was added somewhere that was not checked, even when it is put back', () => {
    const story = journey();
    const checked = checkedFor(story);
    expect(anythingNotChecked(story, checked)).toBe(false);
    const later: Story = {
      ...story,
      media: [...story.media!, photo('porto', PORTO), photo('alfama', { lat: 38.7118, lon: -9.1300 })],
      scenes: [...story.scenes, { id: 'porto-stop', title: 'Ribeira', mediaIds: ['porto'] }],
    };
    expect(anythingNotChecked(later, checked)).toBe(true);
    const { story: copy, notChecked } = sharedCopy(later, [HOME], ['porto', 'stop:porto'], { checked });
    expect(copy.media?.map((m) => m.id)).toEqual(['sb-media-castle', 'sb-media-belem', 'alfama']);
    expect(copy.scenes.map((scene) => scene.id)).toEqual(['sb-castle', 'sb-belem']);
    expect(notChecked).toEqual([{ id: 'porto-stop', kind: 'stop', title: 'Ribeira' }]);
    expect(notCheckedLine(notChecked)).toBe('1 stop is not shared yet. Atlas has not checked it against home and work.');
    // Checked again, it is shared.
    expect(sharedCopy(later, [HOME], [], { checked: checkedFor(later) }).notChecked).toEqual([]);
  });

  it('leaves out a route that runs on into an area that was not checked and a camera that looks there', () => {
    const story: Story = { ...journey(), items: [track('ride', [{ lat: 38.7139, lon: -9.1335 }, PORTO])], view: { camera: { location: PORTO } } };
    const { story: copy, notChecked } = sharedCopy(story, [], [], { checked: checkedFor(journey()) });
    expect(copy.items).toEqual([]);
    expect(copy.view).toEqual({});
    expect(notChecked).toEqual([{ id: 'ride', kind: 'route', title: 'Walk' }]);
  });

  it('leaves out what is on a day that Memory was not asked about when only some days were', () => {
    const story = journey();
    const checked = checkedFor(story, [{ startTime: '2026-06-04T00:00:00Z', endTime: '2026-06-08T23:59:59Z' }]);
    const later = { ...story, media: [...story.media!, photo('june', { lat: 38.7118, lon: -9.13 }), photo('march', { lat: 38.7118, lon: -9.13 }, '2026-03-01T12:00:00Z')] };
    expect(sharedCopy(later, [], [], { checked }).notChecked.map((entry) => entry.id)).toEqual(['march']);
  });
});

describe('layersLine', () => {
  it('speaks of layers that put something on the map and not of map imagery', () => {
    expect(layersLine({ layers: [{ id: 'sat', kind: 'imagery' }] })).toBe('');
    expect(layersLine({ layers: [{ id: 'walk', kind: 'geojson', format: 'kml' }, { id: 'sat', kind: 'imagery' }] }))
      .toBe('The layer you added is shared as it is. Atlas does not check layers for home and work.');
    expect(layersLine({ layers: [{ id: 'a', kind: 'geojson' }, { id: 'b', kind: '3d-tiles' }] }))
      .toBe('The 2 layers you added are shared as they are. Atlas does not check layers for home and work.');
  });
});

describe('leftOutLines', () => {
  it('counts per place and says what happened to routes', () => {
    const { leftOut } = sharedCopy({ ...journey(), items: [track('walk', walkFromHome())] }, [HOME]);
    expect(leftOutLines(leftOut)).toEqual([{ place: 'home', text: '2 stops at Home are left out. A route stops short of Home.' }]);
    expect(leftOutLines([{ key: 'p', id: 'p', kind: 'photo', place: 'work' }])).toEqual([{ place: 'work', text: '1 photo at Work is left out.' }]);
    expect(leftOutLines([
      { key: 'a', id: 'a', kind: 'stop', place: 'home' }, { key: 'b', id: 'b', kind: 'photo', place: 'home' },
      { key: 'c', id: 'c', kind: 'pin', place: 'home' }, { key: 'd@home', id: 'd', kind: 'way', place: 'home' },
    ], true)).toEqual([{ place: 'home', text: '1 stop, 1 photo, 1 pin and 1 recorded route at Home are put back.' }]);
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

describe('placesAround', () => {
  it('keeps a place that a long straight stretch of a route runs past, far from both ends', () => {
    // Two samples 110 km apart, with home halfway between them.
    const story: Story = { schema: 'companion.atlas/story@1', id: 's', title: 'Drive', scenes: [], items: [track('drive', [at(HOME, -55_000), at(HOME, 55_000)])] };
    expect(placesAround([HOME], story)).toEqual([HOME]);
    expect(sharedCopy(story, placesAround([HOME], story)).leftOut.map((entry) => entry.key)).toEqual(['drive@home']);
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
        { id: 'k3', kind: 'gym', coordinates: null },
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

  it('counts a home that Memory knows without saying where it is as Memory not saying', async () => {
    const { send } = memory([{ id: 'k', kind: 'home', coordinates: null }], [[]]);
    await expect(privatePlacesFromMemory(send, journey())).rejects.toThrow('Companion Memory did not say where home and work are.');
  });

  it('takes the homes and workplaces Memory guessed when asked to and goes on without them when they do not come', async () => {
    const guessed = [{ kind: 'home', lat: HOME.lat, lng: HOME.lon }, { kind: 'other', lat: 38.7, lng: -9.2 }, { kind: 'work', lat: WORK.lat, lng: WORK.lon }];
    const asking = (answer: () => Promise<unknown>) => {
      const { send, sent } = memory([], [[]]);
      return { sent, send: (query: string, variables: Record<string, unknown>) => (query === KNOWN_PLACE_CANDIDATES_QUERY ? answer() : send(query, variables)) };
    };
    const one = asking(async () => ({ knownPlaceCandidates: guessed }));
    expect(await privatePlacesFromMemory(one.send, journey(), { candidates: true })).toEqual([HOME, WORK]);
    const without = asking(async () => ({ knownPlaceCandidates: guessed }));
    expect(await privatePlacesFromMemory(without.send, journey())).toEqual([]);
    const failing = asking(async () => { throw new Error('Companion Memory did not answer.'); });
    expect(await privatePlacesFromMemory(failing.send, journey(), { candidates: true })).toEqual([]);
    expect(KNOWN_PLACE_CANDIDATES_QUERY).not.toMatch(/sampleEvents|label|locationId/);
  });

  it('says which days it asked about when it could not read every visit', async () => {
    const all = memory([], [[visit('Home', HOME)]]);
    expect(await privatePlacesChecked(all.send, journey())).toEqual({ places: [HOME] });
    let pages = 0;
    const { send } = memory([], [[visit('Home', HOME)]], { more: true });
    const narrowed = await privatePlacesChecked(async (query, variables) => {
      // Endless without days, one page for them.
      if (query === PRIVATE_VISITS_QUERY && variables.startTime) return { search: { pageInfo: { hasNextPage: false }, edges: [visit('Work', WORK)] } };
      pages++;
      return send(query, variables);
    }, journey());
    expect(pages).toBe(21);
    expect(narrowed).toEqual({ places: [HOME, WORK], days: [{ startTime: '2026-06-04T08:10:00.000Z', endTime: '2026-06-08T19:45:00.000Z' }] });
  });

  it('says so when Memory does not answer with known places', async () => {
    await expect(privatePlacesFromMemory(async () => ({}), journey())).rejects.toThrow('did not say where home and work are');
    await expect(privatePlacesFromMemory(async () => { throw new Error('Companion Memory did not answer.'); }, journey()))
      .rejects.toThrow('Companion Memory did not answer.');
  });
});
