/** A journey from Companion Memory in one step: `atlas_list_trips`, then `atlas_add_journey`. A made-up week in Lisbon. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadStory } from '@companion-atlas/story';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { CiMemoryConnector, HermesConnector, OpenClawConnector } from '../src/connectors.js';
import { stopSceneId, withJourney } from '../src/journey.js';
import { createAtlasMcpServer } from '../src/mcp.js';
import type { MediaItem } from '../src/schema.js';
import { InMemoryStore } from '../src/store.js';
import { fakeMemory, type FakeEvent } from './fake-memory.js';

const HOTEL: [number, number] = [-9.1285, 38.711];
const MUSEUM: [number, number] = [-9.1136, 38.7246];
const STATION: [number, number] = [-9.1225, 38.7137];

const visit = (id: string, title: string, at: [number, number], startTime: string, endTime: string): FakeEvent =>
  ({ id, title, startTime, endTime, at, media: 'none', eventType: 'visit', place: { id: `place-${id.replace(/-\d$/, '')}`, name: title } });

const memory = fakeMemory([
  { id: 'trip', title: 'Trip to Lisbon', startTime: '2026-06-01T08:00:00.000Z', endTime: '2026-06-09T19:00:00.000Z', at: HOTEL, media: 'none', eventType: 'journey' },
  visit('hotel-1', 'Casa do Rio', HOTEL, '2026-06-01T14:00:00.000Z', '2026-06-02T08:30:00.000Z'),
  visit('hotel-2', 'Casa do Rio', HOTEL, '2026-06-02T08:40:00.000Z', '2026-06-02T09:20:00.000Z'),
  { id: 'walk', title: 'Walking', startTime: '2026-06-02T09:20:00.000Z', endTime: '2026-06-02T09:50:00.000Z', at: MUSEUM, media: 'none', eventType: 'travel' },
  visit('museum', 'Museu do Azulejo', MUSEUM, '2026-06-02T10:00:00.000Z', '2026-06-02T12:30:00.000Z'),
  { id: '7', title: 'Blue tiles', startTime: '2026-06-02T10:20:00.000Z', at: MUSEUM },
  { id: '8', title: 'More tiles', startTime: '2026-06-02T11:05:00.000Z', at: MUSEUM },
  visit('station', 'Santa Apolónia', STATION, '2026-06-09T17:00:00.000Z', '2026-06-09T17:40:00.000Z'),
]);
const TRIP = { start: '2026-06-01T08:00:00.000Z', stop: '2026-06-09T19:00:00.000Z' };

let store: InMemoryStore;
let close: () => Promise<void>;
let call: (name: string, args: Record<string, unknown>) => Promise<any>;

async function connect(memoryUrl: string) {
  const server = createAtlasMcpServer({
    store,
    connectors: {
      memory: new CiMemoryConnector(memoryUrl, '', 'operator-key'),
      openclaw: new OpenClawConnector(''),
      hermes: new HermesConnector(''),
    },
    viewerBaseUrl: 'http://viewer.test',
    apiBaseUrl: 'http://api.test/api',
    auth: { subject: 'user_alice', scopes: [], token: '' },
  });
  const client = new Client({ name: 'test', version: '0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  close = async () => {
    await client.close();
    await server.close();
  };
  call = async (name, args) => {
    const { isError, content } = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ text: string }> };
    return isError ? { refused: content[0]!.text } : JSON.parse(content[0]!.text);
  };
}

beforeEach(async () => {
  vi.stubGlobal('fetch', memory.fetch);
  memory.searches.length = 0;
  store = new InMemoryStore();
  await connect('https://memory.test');
});

afterEach(async () => {
  await close();
  vi.unstubAllGlobals();
});

it('lists the trips that Google Timeline recognized, with the timeRange to make a story of', async () => {
  const { trips, count, configured } = await call('atlas_list_trips', {});
  expect(memory.searches.map(({ variables }) => variables.eventTypes)).toEqual([['journey']]);
  expect({ count, configured }).toEqual({ count: 1, configured: true });
  expect(trips).toEqual([{ id: 'mem:trip', title: 'Trip to Lisbon', timeRange: TRIP, location: { lat: HOTEL[1], lon: HOTEL[0] } }]);
});

it('calls a trip that the import titled Trip after the visit that placed it', async () => {
  const unnamed = fakeMemory([
    { id: 'trip', title: 'Trip', startTime: TRIP.start, endTime: TRIP.stop, at: HOTEL, media: 'none', eventType: 'journey' },
    visit('hotel-1', 'Casa do Rio', HOTEL, '2026-06-01T14:00:00.000Z', '2026-06-02T08:30:00.000Z'),
    visit('station', 'Santa Apolónia', STATION, '2026-06-09T17:00:00.000Z', '2026-06-09T17:40:00.000Z'),
  ]);
  vi.stubGlobal('fetch', unnamed.fetch);
  const { trips } = await call('atlas_list_trips', {});
  expect(trips).toEqual([{ id: 'mem:trip', title: 'Casa do Rio', place: 'Casa do Rio', location: { lat: HOTEL[1], lon: HOTEL[0] }, timeRange: TRIP }]);
  expect(unnamed.searches.at(-1)!.variables).toMatchObject({ eventTypes: ['visit'], endTime: TRIP.stop, first: 1 });
});

it('adds one scene for each stop of a trip, in time order, with the photo taken during a visit', async () => {
  const { storyId } = await call('atlas_create_story', { title: 'Lisbon, June 2026' });
  const answer = await call('atlas_add_journey', { storyId, timeRange: TRIP });
  expect(answer).toEqual({ added: 3, stops: 3, partial: false, sceneCount: 3, configured: true });
  expect(memory.searches.at(-1)!.variables).toMatchObject({ startTime: TRIP.start, endTime: TRIP.stop });
  expect(memory.searches.at(-1)!.variables).not.toHaveProperty('eventTypes');

  const story = loadStory(await call('atlas_get_story', { storyId }));
  expect(story.scenes.map(({ id, title, time }) => [id, title, time])).toEqual([
    ['scene_stop_hotel-1', 'Casa do Rio', { start: '2026-06-01T14:00:00.000Z', stop: '2026-06-02T09:20:00.000Z' }],
    ['scene_stop_museum', 'Museu do Azulejo', { start: '2026-06-02T10:00:00.000Z', stop: '2026-06-02T12:30:00.000Z' }],
    ['scene_stop_station', 'Santa Apolónia', { start: '2026-06-09T17:00:00.000Z', stop: '2026-06-09T17:40:00.000Z' }],
  ]);
  expect(story.scenes[1]!.camera.location).toEqual({ lat: MUSEUM[1], lon: MUSEUM[0] });
  expect(story.media).toHaveLength(1);
  expect(story.media![0]).toMatchObject({ kind: 'image', sourceMemoryId: '7', caption: 'Blue tiles' });
  expect(story.scenes[1]!.mediaIds).toEqual([story.media![0]!.id]);
  expect(story.scenes.filter(({ mediaIds }) => mediaIds?.length)).toHaveLength(1);

  // A narrower search returning only the second part of the hotel stay must not add it again.
  const checkout = { start: '2026-06-02T08:35:00Z', stop: '2026-06-02T09:20:00Z' };
  expect(await call('atlas_add_journey', { storyId, timeRange: checkout })).toMatchObject({ added: 0, stops: 1 });

  // Asked again, nothing comes twice.
  expect(await call('atlas_add_journey', { storyId, timeRange: TRIP })).toMatchObject({ added: 0, stops: 3, sceneCount: 3 });
  expect(loadStory(await call('atlas_get_story', { storyId })).media).toHaveLength(1);
});

it('adds a stop once when a later read over other days makes another memory stand for it', async () => {
  const { storyId } = await call('atlas_create_story', { title: 'Lisbon, June 2026' });
  // After ten the museum visit is cut off: its two photos come as stops of their own.
  const morning = { start: '2026-06-02T10:10:00.000Z', stop: '2026-06-02T12:00:00.000Z' };
  expect(await call('atlas_add_journey', { storyId, timeRange: morning })).toMatchObject({ added: 2, stops: 2 });
  // The whole trip has the visit, with both photos in its stop.
  expect(await call('atlas_add_journey', { storyId, timeRange: TRIP })).toMatchObject({ added: 2, stops: 3, sceneCount: 4 });
  expect(loadStory(await call('atlas_get_story', { storyId })).scenes.map(({ id }) => id))
    .toEqual(['scene_stop_7', 'scene_stop_8', 'scene_stop_hotel-1', 'scene_stop_station']);

  const { storyId: other } = await call('atlas_create_story', { title: 'Lisbon again' });
  await call('atlas_add_journey', { storyId: other, timeRange: TRIP });
  expect(await call('atlas_add_journey', { storyId: other, timeRange: morning })).toMatchObject({ added: 0, stops: 2, sceneCount: 3 });
});

it('keeps the capture location of a visit photo and retains a distant photo on a later, narrower read', async () => {
  const visits = fakeMemory([
    visit('museum', 'Museum', MUSEUM, '2026-06-02T09:00:00.000Z', '2026-06-02T10:00:00.000Z'),
    { id: '7', title: 'Entrance', startTime: '2026-06-02T09:05:00.000Z', at: [MUSEUM[0], MUSEUM[1] + .0001] },
    { id: '8', title: 'Elsewhere', startTime: '2026-06-02T09:40:00.000Z', at: HOTEL },
  ]);
  vi.stubGlobal('fetch', visits.fetch);
  const { storyId } = await call('atlas_create_story', { title: 'Morning' });
  const add = (start: string, stop: string) => call('atlas_add_journey', { storyId, timeRange: { start, stop } });
  expect(await add('2026-06-02T09:00:00Z', '2026-06-02T09:20:00Z')).toMatchObject({ added: 1 });
  expect(await add('2026-06-02T09:30:00Z', '2026-06-02T10:00:00Z')).toMatchObject({ added: 1 });
  const story = loadStory(await call('atlas_get_story', { storyId }));
  expect(story.scenes.map((s) => s.id)).toEqual(['scene_stop_museum', 'scene_stop_8']);
  expect(story.media![0]!.location).toMatchObject({ lat: MUSEUM[1] + .0001, lon: MUSEUM[0] });
});

it('keeps visits to other places when adding overlapping or adjacent ranges', async () => {
  const visits = fakeMemory([
    visit('hotel', 'Hotel', HOTEL, '2026-06-02T09:00:00.000Z', '2026-06-02T10:00:00.000Z'),
    visit('cafe', 'Cafe next door', HOTEL, '2026-06-02T09:40:00.000Z', '2026-06-02T09:50:00.000Z'),
    visit('museum', 'Museum', MUSEUM, '2026-06-02T10:00:00.000Z', '2026-06-02T11:00:00.000Z'),
  ]);
  vi.stubGlobal('fetch', visits.fetch);
  const { storyId } = await call('atlas_create_story', { title: 'Morning' });
  const add = (start: string, stop: string) => call('atlas_add_journey', { storyId, timeRange: { start, stop } });
  expect(await add('2026-06-02T09:00:00Z', '2026-06-02T09:30:00Z')).toMatchObject({ added: 1 });
  expect(await add('2026-06-02T09:30:00Z', '2026-06-02T11:00:00Z')).toMatchObject({ added: 2 });
  expect(await add('2026-06-02T09:00:00Z', '2026-06-02T11:00:00Z')).toMatchObject({ added: 0 });
  expect(loadStory(await call('atlas_get_story', { storyId })).scenes.map(({ id }) => id))
    .toEqual(['scene_stop_hotel', 'scene_stop_cafe', 'scene_stop_museum']);
});

it('takes a range of days, each whole', async () => {
  const { storyId } = await call('atlas_create_story', { title: 'Last day' });
  expect(await call('atlas_add_journey', { storyId, timeRange: { start: '2026-06-09', stop: '2026-06-09' } }))
    .toMatchObject({ added: 1, stops: 1 });
  expect(await call('atlas_add_journey', { storyId, timeRange: { start: '2026-07-01', stop: '2026-07-31' } }))
    .toMatchObject({ added: 0, stops: 0 });
  expect((await call('atlas_add_journey', { storyId, timeRange: { start: '2026-06-09', stop: '2026-06-01' } })).refused)
    .toMatch(/first day must come before the last/);
});

it('has no trips and adds nothing without a Memory', async () => {
  await close();
  await connect('');
  expect(await call('atlas_list_trips', {})).toEqual({ count: 0, trips: [], configured: false });
  const { storyId } = await call('atlas_create_story', { title: 'Trip' });
  expect(await call('atlas_add_journey', { storyId, timeRange: TRIP })).toEqual({ added: 0, stops: 0, configured: false });
  expect(memory.searches).toEqual([]);
});

describe('the scenes of a journey', () => {
  const stop = { id: 'mem:museum', memberIds: ['mem:museum', 'mem:7'], pictureId: 'mem:7', start: '2026-06-02T10:00:00.000Z', lat: 38.72, lon: -9.11 };
  const picture: MediaItem = { id: 'media_new', kind: 'image', uri: 'https://memory.test/7.jpg', sourceMemoryId: '7' };

  it('show a picture the story has already and add none twice', () => {
    const had: MediaItem = { ...picture, id: 'media_had' };
    const { scenes, media } = withJourney({ scenes: [], media: [had] }, [stop], [picture]);
    expect(media).toEqual([had]);
    expect(scenes).toMatchObject([{ id: stopSceneId(stop), title: 'Stop 1', time: stop.start, mediaIds: ['media_had'] }]);
  });

  it('are there already for a stop that one of their memories stood for', () => {
    const photo = { ...stop, id: 'mem:7', memberIds: ['mem:7'], pictureId: undefined };
    const { scenes } = withJourney({ scenes: [{ id: stopSceneId(photo), title: 'Blue tiles' }], media: [] }, [stop], [picture]);
    expect(scenes.map(({ id }) => id)).toEqual(['scene_stop_7']);
  });

  it('are there already for a stop that begins while one of them lasts, or that shows its picture', () => {
    const museum = {
      id: stopSceneId(stop), title: 'Museu do Azulejo', mediaIds: ['media_had'],
      time: { start: '2026-06-02T10:00:00.000Z', stop: '2026-06-02T12:30:00.000Z' },
    };
    const story = { scenes: [museum], media: [{ ...picture, id: 'media_had' }] };
    const later = (id: string, start: string) => ({ ...stop, id, memberIds: [id], pictureId: undefined, start });
    const { scenes } = withJourney(story, [
      later('mem:7', '2026-06-02T10:20:00.000Z'),
      later('mem:8', '2026-06-02T11:05:00.000Z'),
      later('mem:cafe', '2026-06-02T13:00:00.000Z'),
    ], []);
    expect(scenes.map(({ id }) => id)).toEqual([museum.id, 'scene_stop_cafe']);
  });

  it('leave a stop without a picture without one', () => {
    const { scenes, media } = withJourney({ scenes: [], media: [] }, [{ ...stop, pictureId: undefined }], []);
    expect(media).toEqual([]);
    expect(scenes[0]).not.toHaveProperty('mediaIds');
  });
});
