import { describe, expect, it } from 'vitest';
import { buildScrapbookStory, type ScrapbookEntry } from '@companion-atlas/story';
import { deriveModel } from '../src/model/atlasModel.js';
import { advanceStoryTime, storyFraction } from '../src/model/storyClock.js';
import { estimatedPosition } from '../src/story/travelDisplay.js';
import {
  aimForLeg, journeyButtons, journeyFrame, journeyRoute, legIndex, locatedStops, openingMoment, playbackFor, playbackLabel, stepStop, streetButtons,
} from '../src/renderers/xr/journeyPlayback.js';
import { journeyHeight, storyPaths } from '../src/renderers/xr/pathData.js';

const MIN = 60_000;
const stop = (id: string, lon: number, minute: number, more: Partial<ScrapbookEntry> = {}): ScrapbookEntry =>
  ({ id, title: id, lat: 0, lon, timeMs: minute * MIN, ...more });
const a = stop('a', 0, 0, { durationMinutes: 5 });
const b = stop('b', 0.004, 11);
const c = stop('c', 0.7, 71, { travelFromPrevious: { fromId: 'b', mode: 'train' } });
const story = buildScrapbookStory([c, a, b]);
const model = deriveModel(story);
const journey = playbackFor(story, model.memories, false)!;

describe('scrapbook and Memory playback in XR', () => {
  it('keeps exact time at the web handoff, including the second half of a leg', () => {
    const { memories, timeline } = model;
    const t = 69 * MIN;
    expect(openingMoment(memories, timeline, t)).toEqual({ id: 'sb-b', timeMs: t });
    expect(openingMoment(memories, timeline, null)).toEqual({ id: 'sb-c', timeMs: 71 * MIN });
    expect(openingMoment(memories, timeline, -1)).toEqual({ id: 'sb-a', timeMs: 0 });
  });

  it('opens at a place that its story\'s own clock leaves out', () => {
    const { memories } = model;
    const short = { startMs: 0, stopMs: 11 * MIN };
    expect(openingMoment(memories, short, 71 * MIN)).toEqual({ id: 'sb-c', timeMs: 71 * MIN });
    // Any other moment after the end is the end.
    expect(openingMoment(memories, short, 70 * MIN)).toEqual({ id: 'sb-b', timeMs: 11 * MIN });
  });

  it('goes from dated stop to dated stop, not to the one without a date that comes last', () => {
    const entries = [a, b, c, stop('someday', -43, 0, { undated: true })];
    const mixed = buildScrapbookStory(entries);
    const { memories } = deriveModel(mixed);
    const stops = locatedStops(memories);
    expect(stops.at(-1)?.id).toBe('sb-someday');
    expect(journeyRoute(stops, playbackFor(mixed, memories, false)!.times).map((m) => m.id)).toEqual(['sb-a', 'sb-b', 'sb-c']);
    // It would shrink a walk through one city to a dot on the whole globe.
    expect(journeyFrame(stops)).toEqual(journeyFrame(locatedStops(model.memories)));
  });

  it('gives a walk and a train the same playback duration without distorting the estimates', () => {
    const t = advanceStoryTime(journey.times, 0, 0.5);
    expect(t).toBe(11 * MIN);
    expect(playbackLabel(journey, 2 * MIN)).toEqual([]); // still at the first place
    expect(playbackLabel(journey, 8 * MIN)).toEqual(['Possible walk', '445 m · 6 min · ≥4.4 km/h']);
    expect(playbackLabel(journey, t)[0]).toBe('Train · Selected');
    expect(playbackLabel(journey, 71 * MIN)).toEqual([]);
    expect(storyFraction(journey.times, 41 * MIN)).toBe(0.75);
    expect(estimatedPosition(journey.legs[1], 41 * MIN)?.lon).toBeCloseTo(0.352);
  });

  it('keeps the estimate on its short arc when the city comes into view', () => {
    const [arc] = storyPaths(story, model.memories, journey.legs);
    expect(arc.points[0].height).toBe(0);
    expect(arc.points.at(-1)?.height).toBeCloseTo(0);
    expect(arc.points[6].height).toBeCloseTo(journeyHeight(journey.legs[0], 0.5));
    expect(arc.points[6].height).toBeLessThan(20);
  });

  it('omits hidden links, missing positions and long gaps in a connected history', () => {
    const entries = [a, { ...b, travelFromPrevious: { fromId: 'a', mode: 'skip' } as const },
      stop('missing', 1, 20, { lat: undefined }), c, stop('d', 2, 1600)];
    const connected = { ...buildScrapbookStory(entries), provenance: undefined };
    const { memories } = deriveModel(connected);
    const history = playbackFor(connected, memories, true)!;
    expect(playbackFor(connected, memories, false)).toBeNull();
    expect(playbackLabel(history, 8 * MIN)).toEqual([]);
    expect(playbackLabel(history, 35 * MIN)).toEqual([]);
    expect(playbackLabel(history, 100 * MIN)[0]).toBe('Time gap');
    expect(storyPaths(connected, memories, history.legs)).toEqual([]);
  });

  it('steps by id through tied stops, wraps and skips stops without coordinates', () => {
    const { memories } = deriveModel(buildScrapbookStory([a, stop('tie', 0.1, 0), stop('missing', 1, 5, { lat: undefined }), b]));
    const stops = locatedStops(memories);
    expect(stepStop(stops, null, 1)?.id).toBe('sb-a');
    expect(stepStop(stops, 'sb-a', 1)?.id).toBe('sb-tie');
    expect(stepStop(stops, 'sb-tie', 1)?.id).toBe('sb-b');
    expect(stepStop(stops, 'sb-b', 1)?.id).toBe('sb-a');
    expect(stepStop(stops, null, -1)?.id).toBe('sb-b');
    expect(stepStop(stops, 'sb-a', -1)?.id).toBe('sb-b');
  });

  it('steps around a scrubbed gap instead of starting the story over', () => {
    const stops = locatedStops(model.memories);
    expect(stepStop(stops, null, 1, 30 * MIN)?.id).toBe('sb-c');
    expect(stepStop(stops, null, -1, 30 * MIN)?.id).toBe('sb-b');
  });

  it('keeps the fitted island-hopping view at the date line and bounds the zoom', () => {
    const { memories } = deriveModel(buildScrapbookStory([stop('a', 179.8, 0), stop('b', -179.8, 60)]));
    const frame = journeyFrame(memories);
    expect(Math.abs(frame.lon)).toBeCloseTo(180);
    expect(frame.radius).toBeGreaterThan(50);
    expect(frame.radius).toBeLessThan(120);
    expect(Number.isFinite(journeyFrame([memories[0]]).radius)).toBe(true);
  });

  describe('around the Earth, which has no side that shows all of it', () => {
    const at = (lat: number, lon: number) => ({ lat, lon });
    const [sanFrancisco, newYork, london, tokyo, sydney, madrid, wellington] =
      [at(37.8, -122.4), at(40.7, -74), at(51.5, -0.1), at(35.7, 139.7), at(-33.9, 151.2), at(40.4, -3.7), at(-41.3, 174.8)];

    it('begins with its first way in the middle, and not above the average of all places', () => {
      const world = deriveModel(buildScrapbookStory([sanFrancisco, newYork, london, tokyo, sydney].map((place, i) => stop(`w${i}`, 0, i * 600, place)))).memories;
      const frame = journeyFrame(world, sanFrancisco, newYork);
      expect(frame.radius).toBe(0.45);
      expect(frame.lon).toBeGreaterThan(-105);
      expect(frame.lon).toBeLessThan(-95);
      // One in a part of the world stays as it was.
      const europe = world.slice(1, 3);
      expect(journeyFrame(europe, newYork, london)).toEqual(journeyFrame(europe));
    });

    it('turns the globe only for a way that leaves the side one sees', () => {
      expect(aimForLeg(sanFrancisco, sanFrancisco, newYork)).toBeNull();
      const south = aimForLeg(tokyo, tokyo, sydney)!;
      expect(south.lat).toBeCloseTo(0.9, 0);
      expect(south.lon).toBeCloseTo(145.5, 0);
      // Then both ends are in view, so it does not turn again.
      expect(aimForLeg(south, tokyo, sydney)).toBeNull();
      // Almost opposite each other.
      const far = aimForLeg(madrid, madrid, wellington)!;
      expect([far.lat, far.lon]).toEqual([expect.closeTo(wellington.lat), expect.closeTo(wellington.lon)]);
    });

    it('knows the way at each moment', () => {
      const times = [0, 10, 40, 41];
      expect([-5, 0, 9, 10, 39, 40, 41, 99].map((ms) => legIndex(times, ms))).toEqual([0, 0, 0, 1, 1, 2, 2, 2]);
      const many = Array.from({ length: 3000 }, (_, i) => i * 7_777_777);
      expect(many.slice(0, -1).filter((ms, i) => legIndex(many, ms) !== i)).toEqual([]);
    });
  });
});

describe('Quest controller bindings', () => {
  function pad(handedness: XRHandedness, index: number) {
    const buttons = Array.from({ length: 6 }, (_, i) => ({ pressed: false, value: Number(i === index) }));
    return { handedness, gamepad: { buttons } };
  }
  it('reserves right stick for comfort and left stick for playback only when available', () => {
    expect(journeyButtons([pad('left', 3)], true)).toMatchObject({ play: true, comfort: false });
    expect(journeyButtons([pad('right', 3)], true)).toMatchObject({ play: false, comfort: true });
    expect(journeyButtons([pad('left', 3)], false)).toMatchObject({ play: false, comfort: true });
  });
  it('keeps B/Y for forward/backward and A/X for recentering', () => {
    expect(journeyButtons([pad('left', 5)], true).direction).toBe(-1);
    expect(journeyButtons([pad('right', 5)], true).direction).toBe(1);
    expect(journeyButtons([{ handedness: 'none' }], true).direction).toBe(0);
    for (const side of ['left', 'right'] as const) {
      expect(journeyButtons([pad(side, 4)], true).recenter).toBe(true);
    }
  });

  // Chrome on Android XR reports a closed fist as the button that is A or X on a controller.
  it('does not take a closed fist for a button', () => {
    const fist = { ...pad('right', 4), hand: new Map() };
    expect(journeyButtons([fist], true)).toEqual({ recenter: false, play: false, comfort: false, direction: 0 });
    const closed = { handedness: 'right' as const, hand: new Map(), gamepad: { buttons: Array.from({ length: 6 }, () => ({ pressed: true, value: 1 })) } };
    expect(streetButtons([closed])).toEqual({ close: false, step: 0, turn: 0 });
  });

  it('walks a street with B, Y and the stick, turns with the stick and leaves with A or X', () => {
    const street = (handedness: XRHandedness, pressed: number | null, axes: number[] = [0, 0, 0, 0]) =>
      streetButtons([{ handedness, gamepad: { axes, buttons: Array.from({ length: 6 }, (_, i) => ({ pressed: i === pressed, value: 0 })) } }]);
    expect(street('right', 4).close).toBe(true);
    expect(street('right', 5).step).toBe(1);
    expect(street('left', 5).step).toBe(-1);
    expect(street('left', null, [0, 0, 0.1, -0.9])).toEqual({ close: false, step: 1, turn: 0 });
    expect(street('left', null, [0, 0, -0.9, 0.1])).toEqual({ close: false, step: 0, turn: -1 });
    expect(street('left', null, [0, 0, 0.3, 0.3])).toEqual({ close: false, step: 0, turn: 0 });
  });
});
