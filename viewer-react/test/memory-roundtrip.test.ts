/**
 * Story → Companion Memory → Story.
 *
 * The claim this suite has to keep honest is the one in `export.ts`'s header:
 * re-importing an exported story reconstructs an *equivalent* story. That only
 * holds because the canonical document rides in `metadata` — CI-Server has no
 * columns for scenes, cameras, narrative or media URLs — so the round-trip is
 * exactly as good as that metadata, and these tests pin both the parts that
 * survive and the parts that provably don't.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STORY_SCHEMA_ID, buildScrapbookStory, loadStory, resolveInstant, timelineBounds, type Item, type Story } from '@companion-atlas/story';
import { fetchMemoryStory, saveStoryToMemory } from '../src/memory/client.js';
import { exportStoryToMemory, planExport, placesFromStory } from '../src/memory/export.js';
import { importFromMemory, resetMemoryCapabilities } from '../src/memory/import.js';
import { withLocalScrapbookPhotos } from '../src/model/atlasModel.js';
import { startFakeMemory, type FakeMemoryServer } from './memory-server.js';

let mem: FakeMemoryServer;

/** A story with all four things the export has to carry: curated scenes and
 *  narrative, authored media, a place, and one entity borrowed from memory. */
function sampleStory(): Story {
  return loadStory({
    schema: STORY_SCHEMA_ID,
    id: 'pacific-journey',
    title: 'Pacific Journey',
    description: 'Four days along the coast.',
    visibility: 'unlisted',
    timeline: { start: '2019-06-01T00:00:00Z', stop: '2019-06-05T00:00:00Z' },
    media: [
      {
        id: 'photo-1',
        kind: 'image',
        uri: 'https://cdn.example/1.jpg',
        thumbnailUri: 'https://cdn.example/1-thumb.jpg',
        caption: 'Sunset at the pier',
        description: 'The light went orange all at once.',
        capturedAt: '2019-06-01T02:00:00Z',
        location: { lat: 37.8083, lon: -122.4098 },
        people: ['person-1', 'person-2'],
        exif: { width: 4032, height: 3024, iso: 100 },
      },
    ],
    items: [
      {
        id: 'note-1',
        type: 'note',
        text: 'We waited an hour for a table and it was worth it.',
        position: { lat: 37.7955, lon: -122.3937 },
        time: { at: '2019-06-02T01:30:00Z' },
        placeId: 'p-adler',
        placeName: 'Adler Theater',
      },
      {
        // Borrowed from the user's own Companion Memory — already a server row.
        id: 'mem:e42',
        type: 'marker',
        position: { lat: 37.7949, lon: -122.3941 },
        time: { at: '2019-06-02T03:00:00Z' },
        source: { kind: 'ci-memory', memoryId: 'e42' },
        placeId: 'p-adler',
        placeName: 'Adler Theater',
      },
    ],
    scenes: [
      {
        id: 'scene-1',
        title: 'Day one',
        narrative: 'We arrived just as the fog gave up.',
        time: { at: '2019-06-01T02:00:00Z' },
        camera: { location: { lat: 37.8083, lon: -122.4098 }, range: 800, heading: 12 },
        itemIds: ['photo-1'],
        layout: 'card-left',
      },
    ],
  });
}

const NOTE = 'We waited an hour for a table and it was worth it.';

/** The same story with other words in its note. */
const withNote = (story: Story, text: string): Story => ({
  ...story, items: story.items!.map((item) => (item.type === 'note' ? { ...item, text } : item)),
});

beforeEach(() => { resetMemoryCapabilities(); });
afterEach(async () => {
  vi.unstubAllGlobals();
  await mem?.close();
});

describe('export: the plan (pure, no network)', () => {
  it('writes authored entities and leaves borrowed memories alone', () => {
    const plan = planExport(sampleStory());

    expect(plan.media.map((e) => e.sourceId)).toEqual([
      'pacific-journey:note-1',
      'pacific-journey:photo-1',
    ]);
    // Re-writing a row that came from Companion Memory would double every pin
    // on the next import.
    expect(plan.skipped.map((s) => s.id)).toContain('mem:e42');
    expect(plan.skipped.find((s) => s.id === 'mem:e42')?.reason).toMatch(/already a Companion Memory/i);

    const photo = plan.media.find((e) => e.sourceId === 'pacific-journey:photo-1')!;
    expect(photo.eventType).toBe('atlas-media');
    expect(photo.locationCoordinates).toEqual({ type: 'Point', coordinates: [-122.4098, 37.8083] });
    expect((photo.metadata as Record<string, unknown>).people).toEqual(['person-1', 'person-2']);
    expect((photo.metadata as Record<string, unknown>).exif).toMatchObject({ iso: 100 });
  });

  it('states its own losses rather than reporting a clean save', () => {
    const plan = planExport(sampleStory());
    const text = plan.lossy.join('\n');

    expect(text).toMatch(/saved as links to where they are now, not copied, except pictures stored inside a story file/i);
    expect(text).toMatch(/at one place/i);
    expect(text).toMatch(/not complete on its own/i);
    const pins = 'photos and recordings are pins on the map';
    expect(text).toContain(pins);
    // A note comes back with its words, as a pin or as what it is on this device.
    expect(planExport({ ...sampleStory(), media: [] }).lossy.join(' ')).not.toContain(pins);
  });

  it('gives a note its words, and a title from its first line', () => {
    const words = (over: Partial<Extract<Item, { type: 'note' }>>) => {
      const note = { id: 'n', type: 'note' as const, text: '', position: { lat: 1, lon: 2 }, ...over };
      const { title, description } = planExport({ ...sampleStory(), media: [], items: [note] }).media[0]!;
      return { title, description };
    };
    // Memory shows both, so words that fit in the title are not said twice.
    expect(words({ text: NOTE })).toEqual({ title: NOTE, description: undefined });
    expect(words({ text: 'Dinner\r\nWe waited an hour.\n' })).toEqual({ title: 'Dinner', description: 'Dinner\r\nWe waited an hour.' });
    expect(words({ title: 'Dinner', text: NOTE })).toEqual({ title: 'Dinner', description: NOTE });
    const long = words({ text: '🍜'.repeat(200) });
    expect(long).toEqual({ title: `${'🍜'.repeat(79)}…`, description: '🍜'.repeat(200) });
  });

  it('sends the instant that the map shows, never a time that Memory would read in its own time zone', () => {
    const pin = (time: Item['time']): Item => ({ id: 'a', type: 'marker', title: 'A', time, position: { lat: 37.8, lon: -122.4 } });
    const sent = (time: Item['time']) => {
      const [event] = planExport({ ...sampleStory(), media: [], scenes: [], items: [pin(time)] }).media;
      return [event!.startTime, event!.endTime];
    };
    const instant = new Date(resolveInstant('2026-03-11T06:30:00')).toISOString();
    expect(sent('2026-03-11T06:30:00')).toEqual([instant, undefined]);
    expect(sent({ start: '2026-03-11T06:30:00', end: '2026-03-11T06:30:00' })).toEqual([instant, instant]);
    expect(sent('2026-03-11T06:30-07:00')).toEqual(['2026-03-11T13:30:00.000Z', undefined]);
  });

  it('sends a day without an hour as that day at its place, and no date where nobody knows one', () => {
    const pin = (id: string, time: Item['time'], lon = -122.4): Item => ({ id, type: 'marker', title: id, time, position: { lat: 37.8, lon } });
    const { media } = planExport({ ...sampleStory(), media: [], scenes: [], items: [
      pin('bridge', '2024-05-01'), pin('tower', '2024-05-01', 139.7), pin('noon', '2024-05-01T12:00:00Z'),
      pin('one day', { start: '2024-05-01', end: '2024-05-01' }), pin('open end', { start: '2024-05-01T10:00:00Z', end: '9999-12-31T23:59:59Z' }),
      pin('zero', '0001-01-01T00:00:00Z'),
    ] });
    expect(media.map((event) => [event.title, event.startTime, event.endTime]).slice(0, 5)).toEqual([
      ['bridge', '2024-05-01T18:00:00.000Z', undefined], ['tower', '2024-05-01T04:00:00.000Z', undefined],
      ['noon', '2024-05-01T12:00:00.000Z', undefined], ['one day', '2024-05-01T18:00:00.000Z', '2024-05-01T18:00:00.000Z'],
      ['open end', '2024-05-01T10:00:00.000Z', undefined],
    ]);
    // Atlas itself reads the day from the item, and has no hour for it either.
    expect((media[0]!.metadata as { item: Item }).item.time).toBe('2024-05-01');
    expect(media.map((event) => event.eventType)).toEqual([...Array(5).fill('atlas-media'), 'atlas-place']);
  });

  it('is private to its owner, whatever the story itself says', () => {
    const plan = planExport({ ...sampleStory(), visibility: 'public', access: { visibility: 'public' } });
    expect([...plan.media, plan.story].map((event) => event.sharingLevel)).toEqual(['private', 'private', 'private']);
  });

  it('copies borrowed memories too when asked for a self-contained export', () => {
    const plan = planExport(sampleStory(), { media: 'all' });
    expect(plan.media.map((e) => e.sourceId)).toContain('pacific-journey:mem:e42');
  });

  it('writes only the story document when media is "none"', () => {
    expect(planExport(sampleStory(), { media: 'none' }).media).toEqual([]);
  });

  it('derives a place roster from the story when the caller has no live one', () => {
    const places = placesFromStory(sampleStory());
    expect(places).toHaveLength(1);
    expect(places[0]).toMatchObject({ id: 'p-adler', name: 'Adler Theater' });
    expect(places[0]!.visitStats.visitCount).toBe(2);
    expect(places[0]!.latitude).toBeCloseTo(37.7952, 3);
  });

  it('has a place on the date line there, and not on the other side of the Earth', () => {
    const middle = (...lons: number[]) => placesFromStory({ ...sampleStory(), scenes: [], items: lons.map((lon, i) => (
      { id: `f${i}`, type: 'marker' as const, placeName: 'Taveuni', position: { lat: -16.8, lon } })), media: [] })[0]!.longitude!;
    expect(Math.abs(middle(179.9, -179.9))).toBeCloseTo(180, 6);
    expect(middle(-179.9, -179.9, 179.8)).toBeCloseTo(-180, 6);
    expect(middle(8.5, 8.7)).toBeCloseTo(8.6, 6);
    expect(middle(-0.1, 0.3)).toBeCloseTo(0.1, 6);
  });
});

describe('story → memory → story', () => {
  it('reconstructs an equivalent story from what the server kept', async () => {
    mem = await startFakeMemory();
    const original = sampleStory();

    const saved = await exportStoryToMemory({ url: mem.url }, original, { shareUrl: 'https://atlas.example/s/pacific' });
    expect(saved.ok).toBe(true);
    expect(saved.storyEventId).toBeTruthy();
    expect(saved.mediaEventIds).toHaveLength(2);
    expect(saved.failed).toEqual([]);

    const back = await importFromMemory({ url: mem.url });

    expect(back.connected).toBe(true);
    expect(back.stories).toHaveLength(1);
    // The whole document, not an approximation of it: scenes, narrative,
    // camera, media references, visibility.
    expect(back.stories[0]).toEqual(original);

    // The authored entities come back as themselves — a photo with its URL, not
    // an anonymous pin at a coordinate.
    const ids = (back.story.items ?? []).map((i) => i.id).sort();
    expect(ids).toEqual(['note-1', 'photo-1']);
    const photo = back.story.items?.find((i) => i.id === 'photo-1');
    expect(photo?.type).toBe('photo');
    expect(photo && 'media' in photo ? photo.media.url : undefined).toBe('https://cdn.example/1.jpg');

    // Atlas's own rows must not ALSO surface through the generic mapping.
    expect(back.story.media ?? []).toEqual([]);
    expect(ids.some((id) => id.startsWith('mem:ev'))).toBe(false);

    // The place roster travelled with the story even though this server has no
    // Place rows of its own.
    expect(back.places.map((p) => p.id)).toContain('p-adler');
  });

  it('updates instead of duplicating when the same story is exported twice', async () => {
    mem = await startFakeMemory();
    const story = sampleStory();
    const edited = {
      ...withNote(story, 'The table was worth it.'),
      title: 'Pacific Journey (edited)',
      scenes: [...story.scenes, { ...story.scenes[0]!, id: 'scene-2', narrative: 'Day two was all wind.' }],
    };

    const first = await exportStoryToMemory({ url: mem.url }, story);
    const second = await exportStoryToMemory({ url: mem.url }, edited);

    // Idempotent on (sourceSystem, sourceId) — three rows, twice.
    expect(mem.created).toHaveLength(3);
    expect(second).toMatchObject({ ok: true, storyEventId: first.storyEventId, mediaEventIds: first.mediaEventIds });

    const back = await importFromMemory({ url: mem.url });
    expect(back.stories).toEqual([edited]);
    expect(back.story.items?.find((item) => item.id === 'note-1')).toMatchObject({ text: 'The table was worth it.' });
  });

  it('moves a pin that was moved in Atlas, also after Memory has linked it to a place', async () => {
    mem = await startFakeMemory();
    const story = sampleStory();
    await exportStoryToMemory({ url: mem.url }, story);
    const note = mem.events.find((row) => row.sourceId === 'pacific-journey:note-1')!;
    note.location = { id: 'pl1', name: 'Adler Theater' };
    note.metadata = { ...note.metadata, promote: { stage: 'promote.place' } };
    await exportStoryToMemory({ url: mem.url }, story);

    const position = { lat: 41.8757, lon: -87.6244 };
    const items = story.items!.map((item) => (item.type === 'note' ? { ...item, position, placeId: undefined } : item));
    await exportStoryToMemory({ url: mem.url }, { ...story, items });
    expect(note.locationCoordinates).toEqual({ type: 'Point', coordinates: [-87.6244, 41.8757] });
    // Memory's note is still there. What Atlas had written, and has no more, is not.
    expect(note.metadata).toMatchObject({ promote: { stage: 'promote.place' }, item: { position } });
    expect(note.metadata).not.toHaveProperty('placeId');
  });

  it('brings back what was deleted in Memory when the story is exported again', async () => {
    mem = await startFakeMemory();
    await exportStoryToMemory({ url: mem.url }, sampleStory());
    for (const row of mem.events) row.deleted = true;
    const edited = withNote(sampleStory(), 'Still worth it.');

    expect(await exportStoryToMemory({ url: mem.url }, edited)).toMatchObject({ ok: true, failed: [] });

    const back = await importFromMemory({ url: mem.url });
    expect(back.stories).toEqual([edited]);
    expect(back.story.items).toHaveLength(2);
    expect(mem.created).toHaveLength(3);
  });

  it('shows an exported note with its words at the next start, and no pin for the story', async () => {
    mem = await startFakeMemory();
    const story = withNote(sampleStory(), `Adler\n${NOTE}`);
    await exportStoryToMemory({ url: mem.url }, story);

    const next = async () => (await fetchMemoryStory({ url: mem.url })).items!
      .map((item) => ({ title: item.title, description: item.description }));
    expect(await next()).toEqual([
      { title: 'Sunset at the pier', description: 'The light went orange all at once.' },
      { title: 'Adler', description: `Adler\n${NOTE}` },
    ]);

    // Cut down to one line, it does not keep the words it had.
    await exportStoryToMemory({ url: mem.url }, withNote(story, 'Adler'));
    expect(await next()).toContainEqual({ title: 'Adler', description: undefined });

    // What the person writes about it in Memory stays, whatever Atlas saves later.
    mem.events.find((row) => row.sourceId === 'pacific-journey:note-1')!.description = 'With Anna.';
    await exportStoryToMemory({ url: mem.url }, withNote(story, `Adler\n${NOTE}`));
    expect(await next()).toContainEqual({ title: 'Adler', description: 'With Anna.' });
  });

  it('gives a note without a date the day it was drawn, and shows it as a place without one', async () => {
    mem = await startFakeMemory();
    const position = { lat: 37.8, lon: -122.4 };
    const note: Item = {
      id: 'draw-note-3f9a2c01', type: 'note', text: 'Meet here', position, source: { kind: 'manual', drawnAt: '2026-05-04T10:00:00.000Z' },
    };
    const old: Item = { id: 'draw-marker-1', type: 'marker', title: 'Blue door', position, source: { kind: 'manual' } };
    const story = { ...sampleStory(), media: [], items: [note, old] };
    const before = new Date().toISOString();
    const saved = await exportStoryToMemory({ url: mem.url }, story);

    const [first, second] = mem.events;
    expect([first!.eventType, second!.eventType]).toEqual(['atlas-place', 'atlas-place']);
    expect(first!.startTime).toBe('2026-05-04T10:00:00.000Z');
    expect(second!.startTime! >= before).toBe(true);
    expect(saved.lossy).toContainEqual(expect.stringContaining('on the day you drew or saved them'));

    const shown = (await fetchMemoryStory({ url: mem.url })).items!;
    expect(shown.map(({ title, time, source }) => [title, time, source?.sourceId]).sort()).toEqual([
      ['Blue door', undefined, 'pacific-journey:draw-marker-1'], ['Meet here', undefined, 'drawing:draw-note-3f9a2c01'],
    ]);
    // Imported, each is again what it was, whatever day Memory has for it.
    second!.startTime = '2026-05-09T10:00:00.000Z';
    expect((await importFromMemory({ url: mem.url })).story.items).toEqual([
      note, { ...old, source: { kind: 'manual', sourceId: 'pacific-journey:draw-marker-1' } },
    ]);

    // Up to 0.3.3 it was a memory of the day on which the story begins.
    first!.eventType = 'atlas-media';
    await exportStoryToMemory({ url: mem.url }, story);
    expect(first!.eventType).toBe('atlas-place');
  });

  it('has one event for a drawing that is in two stories', async () => {
    mem = await startFakeMemory();
    const note = (id: string): Item => ({ id, type: 'note', text: 'Meet here', position: { lat: 1, lon: 2 }, source: { kind: 'manual' } });
    for (const id of ['companion-memory', 'scrapbook-2-abc']) {
      const items = [note('draw-note-3f9a2c01'), note('draw-note-1'), note('blue-door')];
      await exportStoryToMemory({ url: mem.url }, { ...sampleStory(), id, media: [], items });
    }
    // The other ids can stand for another note in another story.
    expect(mem.events.filter((row) => row.eventType === 'atlas-place').map((row) => row.sourceId).sort()).toEqual([
      'companion-memory:blue-door', 'companion-memory:draw-note-1', 'drawing:draw-note-3f9a2c01',
      'scrapbook-2-abc:blue-door', 'scrapbook-2-abc:draw-note-1',
    ]);
  });

  it('imports two things that have one id, and changes the event of each when they are exported again', async () => {
    mem = await startFakeMemory();
    const cafe = (title: string, lat: number): Item => ({ id: 'cafe-1', type: 'marker', title, position: { lat, lon: 2 }, time: '2026-05-01T10:00:00Z' });
    for (const [id, item] of [['porto', cafe('Majestic', 41)], ['faro', cafe('Ria', 37)]] as const)
      await exportStoryToMemory({ url: mem.url }, { ...sampleStory(), id, media: [], scenes: [], items: [item] });
    const { story } = await importFromMemory({ url: mem.url });
    expect(story.items!.map(({ title }) => title)).toEqual(['Majestic', 'Ria']);
    expect(new Set(story.items!.map(({ id }) => id)).size).toBe(2);
    await exportStoryToMemory({ url: mem.url }, { ...story, items: story.items!.map((item) => ({ ...item, description: `At ${item.title}.` })) });
    expect(mem.events.filter((row) => row.eventType === 'atlas-media').map(({ sourceId, description }) => [sourceId, description]))
      .toEqual([['porto:cafe-1', 'At Majestic.'], ['faro:cafe-1', 'At Ria.']]);
  });

  it('imports what Atlas saved as somebody corrected it in Memory since', async () => {
    mem = await startFakeMemory();
    const pier: Item = {
      id: 'pier', type: 'photo', title: 'Pier', description: 'Fog.', time: { at: '2026-05-01T10:00:00Z' },
      position: { lat: 37.8, lon: -122.4, height: 30 }, media: { url: 'https://a.example/pier.jpg' },
    };
    const stay: Item = { id: 'stay', type: 'marker', title: 'Hotel', position: { lat: 37, lon: -122 }, time: { start: '2026-05-01T10:00:00Z', end: '2026-05-03T10:00:00Z' } };
    const day: Item = { id: 'day', type: 'marker', title: 'Market', position: { lat: 36, lon: -122 }, time: '2026-05-04' };
    const walk: Item = { id: 'walk', type: 'track', title: 'Walk', path: [
      { lat: 37.8, lon: -122.4, time: '2026-05-01T12:00:00Z' }, { lat: 37.9, lon: -122.4, time: '2026-05-01T13:00:00Z' }] };
    const note: Item = { id: 'draw-note-3f9a2c01', type: 'note', text: 'Meet here', position: { lat: 1, lon: 2 }, source: { kind: 'manual' } };
    await exportStoryToMemory({ url: mem.url }, { ...sampleStory(), items: [pier, stay, day, walk, note] });
    const imported = async () => Object.fromEntries((await importFromMemory({ url: mem.url })).story.items!.map((item) => {
      const { source, ...rest } = item;
      expect(source?.sourceId ?? `drawing:${item.id}`).toBe(mem.events.find((row) => row.sourceId!.endsWith(item.id))!.sourceId);
      return [item.id, rest];
    }));
    const { source: _, ...bare } = note;
    const sent = { pier, stay, day, walk, [note.id]: bare };
    expect(await imported()).toMatchObject(sent);

    const moved = { startTime: '2026-05-01T12:30:00.000Z', locationCoordinates: { type: 'Point' as const, coordinates: [-122.39, 37.81] as [number, number] } };
    const [position, at] = [{ lat: 37.81, lon: -122.39 }, moved.startTime];
    const change = (id: string, to: object) => Object.assign(mem.events.find((row) => row.sourceId!.endsWith(id))!, to);
    change('photo-1', { title: 'The old pier', description: 'No fog.' });
    change(':pier', { title: 'The old pier', description: 'No fog.', ...moved });
    change('stay', { ...moved, endTime: '2026-05-06T10:00:00.000Z' });
    change('day', moved);
    change('walk', { title: 'The long walk', ...moved });
    change(note.id, { description: 'Meet there', ...moved });
    const now = await imported();
    expect(now).toMatchObject({
      'photo-1': { title: 'The old pier', description: 'No fog.', media: { url: 'https://cdn.example/1.jpg' } },
      pier: { ...pier, title: 'The old pier', description: 'No fog.', position, time: { at } },
      stay: { ...stay, position, time: { start: at, end: '2026-05-06T10:00:00.000Z' } },
      day: { ...day, position, time: { at } },
      // Its path has the places and the times. And Memory needs a day for everything, so a note without one has none here.
      walk: { ...walk, title: 'The long walk' },
      [note.id]: { ...bare, title: 'Meet here', text: 'Meet there', position },
    });
    // That spot can be at another height.
    expect((now.pier as { position: object }).position).not.toHaveProperty('height');
    expect(now[note.id]).not.toHaveProperty('time');
  });

  it('imports the words that something got in Memory, also where it had none, or only one line', async () => {
    mem = await startFakeMemory();
    const [position, time] = [{ lat: 1, lon: 2 }, '2026-05-01T10:00:00Z'];
    const [line, lines] = ['Meet here', 'Dinner\nWe waited an hour.'].map((text, i): Item => ({ id: `n${i}`, type: 'note', text, position, time }));
    const pin: Item = { id: 'pin', type: 'marker', position, time };
    const imported = async (item: Item, to: object) => {
      mem.events = [];
      await exportStoryToMemory({ url: mem.url }, { ...sampleStory(), media: [], items: [item] });
      Object.assign(mem.events[0]!, to);
      const { id: _id, type: _type, position: _at, time: _time, source: _from, ...words } = (await importFromMemory({ url: mem.url })).story.items![0]!;
      return words;
    };
    expect(await imported(pin, { title: 'Blue door' })).toEqual({ title: 'Blue door' });
    expect(await imported(pin, { description: 'With Anna.' })).toEqual({ description: 'With Anna.' });
    expect(await imported(line!, { title: 'Meet there' })).toEqual({ text: 'Meet there' });
    expect(await imported(line!, { description: 'With Anna.' })).toEqual({ title: 'Meet here', text: 'With Anna.' });
    expect(await imported(lines!, { description: 'Dinner\nWe waited two hours.' })).toEqual({ text: 'Dinner\nWe waited two hours.' });
    expect(await imported(lines!, { title: 'Lunch' })).toEqual({ title: 'Lunch', text: 'Dinner\nWe waited an hour.' });
    // Up to version 0.3.4 a note went there without its words.
    expect(await imported(line!, { title: undefined })).toEqual({ text: 'Meet here' });
  });

  it('imports a time without a zone as the hour at its place, whatever time zone the Memory read it in', async () => {
    mem = await startFakeMemory();
    const pier: Item = { id: 'pier', type: 'marker', title: 'Pier', position: { lat: 37.8, lon: -122.5 }, time: '2026-04-03T10:00:00' };
    await exportStoryToMemory({ url: mem.url }, { ...sampleStory(), media: [], items: [pier] });
    const imported = async (startTime: string) => {
      mem.events[0]!.startTime = startTime;
      return (await importFromMemory({ url: mem.url })).story.items![0]!.time;
    };
    // In UTC, and in Berlin.
    for (const read of ['2026-04-03T10:00:00.000Z', '2026-04-03T08:00:00.000Z']) expect(await imported(read)).toBe('2026-04-03T17:00:00.000Z');
    // Somebody has corrected the day.
    expect(await imported('2026-04-02T10:00:00.000Z')).toEqual({ at: '2026-04-02T10:00:00.000Z' });
  });

  it('gives a scan the name back that only its photo in the story had', async () => {
    mem = await startFakeMemory();
    const scan = { id: 'pier-3d', kind: 'gaussian-splat', uri: 'https://a.example/pier.spz', caption: 'The pier in 3D', location: { lat: 37.8, lon: -122.5 } };
    await exportStoryToMemory({ url: mem.url }, { ...sampleStory(), media: [scan] as Story['media'], items: [] });
    expect((await importFromMemory({ url: mem.url })).story.items).toMatchObject([{ id: 'pier-3d', type: 'splat', title: 'The pier in 3D' }]);
  });

  it('goes on with the rest of a large map when that is exported again', async () => {
    mem = await startFakeMemory();
    const items = Array.from({ length: 8 }, (_, i): Item => ({ id: `p${i}`, type: 'marker', title: `Place ${i}`, position: { lat: i, lon: 2 }, time: '2026-05-01T10:00:00Z' }));
    const save = async (now: Item[]) => (await exportStoryToMemory({ url: mem.url }, { ...sampleStory(), id: 'large', media: [], scenes: [], items: now }, { maxWrites: 6 })).warnings;
    const there = () => mem.events.filter((row) => row.eventType === 'atlas-media').map(({ title }) => title);
    expect(await save(items)).toEqual(['Atlas saves 5 items at a time. Export again for the other 3.']);
    expect(there()).toHaveLength(5);
    expect(await save(items)).toEqual([]);
    expect(there()).toHaveLength(8);
    // What has changed since comes first.
    expect(await save(items.map((item, i) => (i === 7 ? { ...item, title: 'The last place' } : item)))).toEqual([]);
    expect(there()).toContain('The last place');
  });

  it('saves a journey with the photos that are stored in it, and beside them when all are too large at once', async () => {
    const stops = ['a', 'b'].map((id, i) => ({ id, title: id, lat: 37 + i, lon: -122, timeMs: Date.UTC(2024, 4, 1 + i) }));
    const save = async (photo: string) => {
      mem = await startFakeMemory();
      const url = `data:image/jpeg;base64,/9j/${photo}`;
      const journey = withLocalScrapbookPhotos(buildScrapbookStory(stops), new Map([['sb-a', { url }], ['sb-b', { url }]]));
      const { ok, failed, lossy } = await exportStoryToMemory({ url: mem.url }, journey);
      const { story, stories } = await importFromMemory({ url: mem.url });
      const places = story.items!.map((item) => item.type === 'photo' && item.media.url === url);
      return { ok, failed, first: lossy[0], places, stops: stories[0]!.scenes.map((scene) => scene.mediaIds), media: stories[0]!.media!.length };
    };
    expect(await save('AAAA')).toMatchObject({ ok: true, failed: [], places: [true, true], stops: [['sb-media-a'], ['sb-media-b']], media: 2 });
    // Each fits, but not both in the story. And none would fit twice in its own event.
    const large = await save('A'.repeat(6 * 1024 * 1024));
    expect(large).toMatchObject({ ok: true, failed: [], places: [true, true], stops: [[], []], media: 0 });
    expect(large.first).toBe('The photos inside this story are too large to send with it, so it was saved without them.');
  });

  it('does so for a map whose places hold their pictures, and saves those places only once', async () => {
    mem = await startFakeMemory();
    const url = `data:image/jpeg;base64,/9j/${'A'.repeat(6 * 1024 * 1024)}`;
    const photo = (title: string, lat: number) => ({ id: title, title, type: 'photo', time: '2024-05-01T10:00:00Z', position: { lat, lon: 2 }, media: { url } });
    const album = loadStory({ schema: STORY_SCHEMA_ID, id: 'album', title: 'Album', scenes: [], items: [photo('Pier', 1), photo('Mill', 2)] });
    const { ok, failed, lossy } = await exportStoryToMemory({ url: mem.url }, album);
    expect({ ok, failed, first: lossy[0] }).toEqual({ ok: true, failed: [], first: 'The photos inside this story are too large to send with it, so it was saved without them.' });
    const { story, stories } = await importFromMemory({ url: mem.url });
    expect(story.items!.map((item) => item.type === 'photo' && item.media.url === url)).toEqual([true, true]);
    expect(stories[0]!.items!.map(({ type, title }) => [type, title])).toEqual([['marker', 'Pier'], ['marker', 'Mill']]);
    // Saved again, they would replace the ones with a picture.
    expect(planExport(stories[0]!).media).toEqual([]);
  });

  it('does not copy the photos of a journey, which are memories already', () => {
    const photo = (id: string) => ({ id, title: 'Pier', timeMs: 0, lat: 1, lon: 2, media: { url: 'https://memory.test/static/1.jpg' } });
    const journey = buildScrapbookStory([photo('mem:e1'), photo('from-a-file')]);
    expect(planExport(journey).media.map((event) => event.sourceId)).toEqual([`${journey.id}:sb-media-from-a-file`]);
  });

  it('puts what Atlas saved on the time bar, also when the archive has other dates', async () => {
    mem = await startFakeMemory({
      events: [{ id: 'e1', title: 'Ferry', startTime: '2026-04-01T19:00:00.000Z', locationCoordinates: { type: 'Point', coordinates: [-122.4, 37.8] } }],
    });
    await exportStoryToMemory({ url: mem.url }, sampleStory());
    const { story } = await importFromMemory({ url: mem.url });
    expect(timelineBounds(story)).toEqual({ start: '2019-06-01T02:00:00.000Z', stop: '2026-04-01T19:00:00.000Z' });
  });

  it('says nothing about dates where everything has one', () => {
    expect(planExport(sampleStory()).lossy.join(' ')).not.toContain('needs a date');
  });

  it('round-trips a story whose entities all came from memory', async () => {
    mem = await startFakeMemory();
    const borrowed = loadStory({
      schema: STORY_SCHEMA_ID,
      id: 'borrowed',
      title: 'A day out',
      timeline: { start: '2019-06-02T00:00:00Z', stop: '2019-06-02T12:00:00Z' },
      items: [{
        id: 'mem:e7', type: 'marker', position: { lat: 37.7, lon: -122.4 },
        time: { at: '2019-06-02T01:00:00Z' }, source: { kind: 'ci-memory', memoryId: 'e7' },
      }],
      scenes: [{ id: 's1', narrative: 'Nothing much happened, which was the point.' }],
    });

    const saved = await exportStoryToMemory({ url: mem.url }, borrowed);
    expect(saved.ok).toBe(true);
    expect(saved.mediaEventIds).toEqual([]); // nothing authored to write

    const back = await importFromMemory({ url: mem.url });
    // The story document survives whole even when no media event was written —
    // its entities are expected to still be in the archive they came from.
    expect(back.stories[0]).toEqual(borrowed);
  });
});

describe('saving a journey', () => {
  const stop = (id: string, day: number) => ({ id, title: id, timeMs: Date.UTC(2019, 5, day), lat: 37.8, lon: -122.4 });
  const journey = (over: Partial<Story> = {}) => ({ ...buildScrapbookStory([stop('pier', 1), stop('hills', 2)]), ...over });

  it('replaces the version that Memory has, and leaves the words that a person added there', async () => {
    mem = await startFakeMemory();
    const first = await saveStoryToMemory({ url: mem.url }, journey());
    mem.events[0]!.description = 'Our first trip together.';

    const edited = journey({ title: 'Two days by the sea', scenes: [...journey().scenes].reverse() });
    expect(await saveStoryToMemory({ url: mem.url }, edited)).toEqual({ id: first.id, title: 'Two days by the sea' });

    expect(mem.events).toHaveLength(1);
    expect(mem.events[0]!.description).toBe('Our first trip together.');
    expect((await importFromMemory({ url: mem.url })).stories).toEqual([edited]);
  });

  it('keeps the later of two versions when the first save is slow', async () => {
    mem = await startFakeMemory();
    const online = globalThis.fetch;
    let requests = 0;
    vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
      const slow = ++requests === 1;
      const answer = await online(input, init);
      if (slow) await new Promise((resolve) => setTimeout(resolve, 100));
      return answer;
    });
    await Promise.all(['First', 'Second'].map((title) => saveStoryToMemory({ url: mem.url }, journey({ title }))));
    expect((await importFromMemory({ url: mem.url })).stories.map((story) => story.title)).toEqual(['Second']);
  });

  it('goes on with the next save after a minute when one gets no answer', async () => {
    mem = await startFakeMemory();
    const online = globalThis.fetch;
    let requests = 0;
    vi.stubGlobal('fetch', (input: string, init: RequestInit) =>
      (++requests === 1 ? new Promise(() => {}) : online(input, init)));
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    void saveStoryToMemory({ url: mem.url }, journey({ title: 'First' }));
    const second = saveStoryToMemory({ url: mem.url }, journey({ title: 'Second' }));
    await vi.advanceTimersByTimeAsync(60_000);
    vi.useRealTimers();
    expect(await second).toMatchObject({ title: 'Second' });
  });

  it('brings a deleted journey back', async () => {
    mem = await startFakeMemory();
    await saveStoryToMemory({ url: mem.url }, journey());
    mem.events[0]!.deleted = true;
    await saveStoryToMemory({ url: mem.url }, journey({ title: 'Back again' }));
    expect((await importFromMemory({ url: mem.url })).stories.map((story) => story.title)).toEqual(['Back again']);
  });
});

describe('export: degraded servers', () => {
  it('does not throw when the server refuses the write', async () => {
    mem = await startFakeMemory({ mode: 'unauth' });

    const r = await exportStoryToMemory({ url: mem.url }, sampleStory());

    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/sign in|token/i);
    // Each media row that failed is named, rather than a save that silently
    // dropped two photos and reported success.
    expect(r.failed).toHaveLength(2);
  });

  it('keeps the story when one media row fails', async () => {
    mem = await startFakeMemory();
    const original = sampleStory();
    // Refuse exactly one row: the note. (The server rejects any event whose
    // sourceId ends in `note-1`.)
    const url = mem.url;
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? init.body : '';
      if (body.includes('pacific-journey:note-1')) {
        return new Response(JSON.stringify({ errors: [{ message: 'Event validation failed' }] }), {
          status: 400, headers: { 'content-type': 'application/json' },
        });
      }
      return realFetch(input, init);
    }) as typeof fetch;
    try {
      const r = await exportStoryToMemory({ url }, original);
      expect(r.ok).toBe(true); // the story document still landed
      expect(r.failed.map((f) => f.id)).toEqual(['pacific-journey:note-1']);
      expect(r.mediaEventIds).toHaveLength(1);
    } finally {
      globalThis.fetch = realFetch;
    }

    // …and the round-trip still returns the whole story, because the document
    // never depended on the per-entity rows.
    const back = await importFromMemory({ url });
    expect(back.stories[0]).toEqual(original);
  });

  it('counts only what Memory has in full when the connection drops half way', async () => {
    mem = await startFakeMemory();
    const { url } = mem;
    const online = globalThis.fetch;
    /** Off after this many requests. Each item takes two, and so does the story. */
    const exportWith = (requests: number) => {
      vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
        if (requests-- > 0) return online(input, init);
        throw new TypeError('Failed to fetch');
      });
      return exportStoryToMemory({ url }, sampleStory());
    };

    // The second item was created, and its update was not confirmed.
    const early = await exportWith(3);
    expect(early).toMatchObject({ ok: false, mediaEventIds: ['ev1'], failed: [{ id: 'pacific-journey:photo-1' }] });
    expect(early.error).toMatch(/^Only 1 item was saved, not the story\. Couldn't reach Companion Memory/);

    const late = await exportWith(5);
    expect(late).toMatchObject({ ok: false, mediaEventIds: ['ev1', 'ev2'], failed: [] });
    expect(late.error).toMatch(/^Only 2 items were saved, not the story\./);

    const none = await exportWith(0);
    expect(none).toMatchObject({ ok: false, mediaEventIds: [] });
    expect(none.error).toMatch(/^Couldn't reach Companion Memory/);
  });

  it('stops at once when it is canceled, and does not call the item it was writing refused', async () => {
    mem = await startFakeMemory();
    const ctl = new AbortController();
    const online = globalThis.fetch;
    let requests = 0;
    vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
      if (++requests === 3) ctl.abort();
      return online(input, init);
    });
    const r = await exportStoryToMemory({ url: mem.url }, sampleStory(), { signal: ctl.signal });
    expect(r).toMatchObject({ ok: false, mediaEventIds: ['ev1'], failed: [], error: 'Only 1 item was saved, not the story. Export canceled.' });
    expect(requests).toBe(3);
  });

  it('warns, once, when the server has no createPlace mutation', async () => {
    mem = await startFakeMemory({ supportsCreatePlace: false });

    const r = await exportStoryToMemory({ url: mem.url }, sampleStory(), { createPlaces: true });

    expect(r.ok).toBe(true);
    expect(r.placeIds).toEqual([]);
    expect(r.warnings.filter((w) => /createPlace/.test(w))).toHaveLength(1);
    expect(r.lossy.join('\n')).toMatch(/kept inside the story/i);
  });

  it('creates Place rows on a server that does have the mutation', async () => {
    mem = await startFakeMemory({ supportsCreatePlace: true });

    const r = await exportStoryToMemory({ url: mem.url }, sampleStory(), { createPlaces: true });

    expect(r.ok).toBe(true);
    expect(r.placeIds).toHaveLength(1);
  });

  it('never puts the bearer token in an export error', async () => {
    const token = 'eyJhbGciOiJFZERTQSJ9.another-secret.sig';
    mem = await startFakeMemory({ mode: 'echoauth' });

    const r = await exportStoryToMemory({ url: mem.url, token }, sampleStory());

    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain(token);
    expect(r.error).toContain('<token>');
  });

  it('reports progress across places, media and the story event', async () => {
    mem = await startFakeMemory();
    const phases: string[] = [];

    await exportStoryToMemory({ url: mem.url }, sampleStory(), {
      onProgress: (p) => { phases.push(p.phase); throw new Error('a throwing setState must not stop the write'); },
    });

    expect(new Set(phases)).toEqual(new Set(['media', 'story']));
    expect(mem.created).toHaveLength(3);
  });
});
