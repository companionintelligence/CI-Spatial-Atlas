import { describe, expect, it } from 'vitest';
import {
  LEG_PAD_MS, POSITION_TRACK_BATCH, POSITION_TRACK_QUERIES, positionTrackInput, readRecordedLegs, recordedLeg,
  recordedPointsFromMemory, travelModeOf, type LegWindow, type RecordedPoint,
} from '../src/index.js';

const MIN = 60_000;
const START = Date.parse('2026-06-03T10:00:00Z');
/** A made-up ride on the coast line, from Cais do Sodré to Cascais. */
const STATIONS: [number, number][] = [
  [38.7061, -9.1451], [38.7020, -9.1790], [38.6966, -9.2031], [38.6955, -9.2760],
  [38.6888, -9.3125], [38.6790, -9.3370], [38.7048, -9.3980], [38.7007, -9.4186],
];
const ride: LegWindow = { from: { lat: 38.7061, lon: -9.1451 }, to: { lat: 38.7007, lon: -9.4186 }, startMs: START, endMs: START + 35 * MIN };
/** A point at each station, five minutes apart, with `type` and the last one with `last`. */
const points = (type?: string, last = type): RecordedPoint[] => STATIONS.map(([lat, lon], i) => {
  const activityType = i === STATIONS.length - 1 ? last : type;
  return { ms: START + i * 5 * MIN, lat, lon, ...(activityType ? { activityType } : {}) };
});

/** What a history-scoped caller may select under positionTrack (CI-Memory historyScope.ts). */
const HISTORY_FIELDS = new Set(['points', 'hasNextPage', 'bucketSeconds', 'endCursor', 'totalCount',
  'latitude', 'longitude', 'startTime', 'endTime', 'fixCount', 'activityType', 'cursor']);

describe('travelModeOf', () => {
  it.each([
    ['WALKING', 'walk'], ['RUNNING', 'walk'], ['HIKING', 'walk'], ['walking', 'walk'], ['ON_FOOT', 'walk'],
    ['CYCLING', 'bike'], ['cycling', 'bike'], ['ON_BICYCLE', 'bike'],
    ['IN_PASSENGER_VEHICLE', 'car'], ['IN_VEHICLE', 'car'], ['IN_TAXI', 'car'], ['MOTORCYCLING', 'car'], ['in passenger vehicle', 'car'],
    ['IN_BUS', 'bus'], ['in bus', 'bus'],
    ['IN_TRAIN', 'train'], ['IN_SUBWAY', 'train'], ['IN_TRAM', 'train'], ['in train', 'train'],
    ['IN_FERRY', 'ferry'], ['BOATING', 'ferry'], ['SAILING', 'ferry'],
    ['FLYING', 'flight'], ['flying', 'flight'],
  ])('reads %s as %s', (type, mode) => expect(travelModeOf(type)).toBe(mode));

  it('has no mode for anything else', () => {
    for (const type of ['STILL', 'UNKNOWN_ACTIVITY_TYPE', 'unknown', 'in_vehicle_maybe', 'constructor', '', '  ', null, undefined]) {
      expect(travelModeOf(type)).toBeUndefined();
    }
  });
});

describe('POSITION_TRACK_QUERIES', () => {
  it('asks for each leg under its own alias and only for what a history token may read', () => {
    expect(POSITION_TRACK_QUERIES).toHaveLength(POSITION_TRACK_BATCH);
    POSITION_TRACK_QUERIES.forEach((query, i) => {
      expect(query.match(/\bleg\d+: positionTrack\(input: \$leg\d+\)/g)).toHaveLength(i + 1);
      expect(query).toContain(`$leg${i}: PositionTrackInput`);
      for (const [, selection] of query.matchAll(/positionTrack\(input: \$leg\d+\) \{(.*)\}$/gm)) {
        expect(selection!.replace(/[{}]/g, ' ').trim().split(/\s+/).every((field) => HISTORY_FIELDS.has(field))).toBe(true);
      }
    });
  });

  it('stays within what Memory counts as too complex: one for each field', () => {
    const largest = POSITION_TRACK_QUERIES.at(-1)!.split('\n').slice(2, -2).join(' ');
    expect(largest.replace(/\(input: \$leg\d+\)|\bleg\d+:/g, '').replace(/[{}]/g, ' ').trim().split(/\s+/)).toHaveLength(8 * POSITION_TRACK_BATCH);
    expect(8 * POSITION_TRACK_BATCH).toBeLessThanOrEqual(150);
  });
});

describe('positionTrackInput', () => {
  it('asks for the time between the stops and ten minutes past each in a box well around both', () => {
    const input = positionTrackInput(ride);
    expect(LEG_PAD_MS).toBe(10 * MIN);
    expect(input).toMatchObject({ startTime: '2026-06-03T09:50:00.000Z', endTime: '2026-06-03T10:45:00.000Z', maxPoints: 200 });
    const [west, south, east, north] = input.bbox;
    for (const [lat, lon] of STATIONS) expect(lon > west && lon < east && lat > south && lat < north).toBe(true);
    expect(input.bbox).toEqual([-9.6921, 38.4272, -8.8716, 38.9796]);
  });

  it('goes the short way round across the date line', () => {
    const [west, , east] = positionTrackInput({ ...ride, from: { lat: -17.7, lon: 179.9 }, to: { lat: -17.8, lon: -179.9 } }).bbox;
    expect([west, east]).toEqual([179.7, 180.3]);
  });
});

describe('recordedPointsFromMemory', () => {
  const answer = {
    leg0: {
      hasNextPage: false,
      points: [
        { startTime: '2026-06-03T10:10:00Z', endTime: '2026-06-03T10:11:00Z', latitude: 38.69, longitude: -9.2, activityType: 'IN_TRAIN' },
        { startTime: '2026-06-03T10:05:00Z', endTime: '2026-06-03T10:05:00Z', latitude: 38.70, longitude: -9.17, activityType: null },
        { startTime: 'not a time', latitude: 38.7, longitude: -9.1 },
        { startTime: '2026-06-03T10:20:00Z', latitude: 0, longitude: 0 },
        { startTime: '2026-06-03T10:21:00Z', latitude: 91, longitude: -9.1 },
      ],
    },
    leg1: { hasNextPage: true, points: [] },
    leg2: null,
  };

  it('keeps points with a time and a place, in the order of their times', () => {
    expect(recordedPointsFromMemory(answer, 'leg0')).toEqual([
      { ms: Date.parse('2026-06-03T10:05:00Z'), lat: 38.70, lon: -9.17 },
      { ms: Date.parse('2026-06-03T10:10:00Z'), lat: 38.69, lon: -9.2, activityType: 'IN_TRAIN' },
    ]);
  });

  it('has nothing for part of a way, a missing alias or another shape', () => {
    for (const alias of ['leg1', 'leg2', 'leg3']) expect(recordedPointsFromMemory(answer, alias)).toBeNull();
    expect(recordedPointsFromMemory(null, 'leg0')).toBeNull();
    expect(recordedPointsFromMemory({ leg0: { points: 'x' } }, 'leg0')).toBeNull();
  });
});

describe('recordedLeg', () => {
  it('takes the way and the mode recorded for most of the time', () => {
    const leg = recordedLeg(points('IN_TRAIN', 'WALKING'), ride)!;
    expect(leg.mode).toBe('train');
    expect(leg.path).toHaveLength(STATIONS.length);
    expect(leg.path[0]).toEqual({ lat: 38.7061, lon: -9.1451, time: '2026-06-03T10:00:00.000Z' });
  });

  it('weighs each mode by the time until the next point, whatever the number of points', () => {
    const mixed: RecordedPoint[] = [
      ...[0, 1, 2, 3].map((i): RecordedPoint => ({ ms: START + i * MIN, lat: 38.7061, lon: -9.1451 - i * 0.001, activityType: 'WALKING' })),
      { ms: START + 4 * MIN, lat: 38.70, lon: -9.2, activityType: 'in bus' },
      { ms: START + 30 * MIN, lat: 38.7007, lon: -9.4186 },
    ];
    expect(recordedLeg(mixed, ride)?.mode).toBe('bus');
  });

  it('has a way without a mode when no point has one Atlas knows', () => {
    expect(recordedLeg(points(), ride)).toEqual({ path: expect.any(Array) });
    expect(recordedLeg(points('STILL'), ride)?.mode).toBeUndefined();
  });

  it('has nothing for too few points, points outside the leg, or points that do not reach the stops', () => {
    expect(recordedLeg(points('IN_TRAIN').slice(0, 2), ride)).toBeUndefined();
    expect(recordedLeg(points('IN_TRAIN').map((p) => ({ ...p, ms: p.ms + 3 * 3_600_000 })), ride)).toBeUndefined();
    // Only half of the ride: the last point is about 9 km from Cascais.
    expect(recordedLeg(points('IN_TRAIN').slice(0, 5), ride)).toBeUndefined();
    // The same times on another day's walk in Porto.
    expect(recordedLeg(points('WALKING').map((p) => ({ ...p, lat: p.lat + 2.45 })), ride)).toBeUndefined();
  });

  it('ignores distant interpolated endpoints and their modes when the real fixes reach the stops', () => {
    const fix = (min: number, lon: number, activityType = 'WALKING') =>
      ({ ms: START + min * MIN, lat: 0, lon, activityType });
    const walk = [fix(3, 1), fix(3.5, 1.005), fix(4, 1.01)];
    const leg = recordedLeg([fix(-1, 0.92, 'IN_TRAIN'), ...walk, fix(6, 1.09)], {
      from: { lat: 0, lon: 1 }, to: { lat: 0, lon: 1.01 }, startMs: START, endMs: START + 5 * MIN,
    });
    expect(leg?.path.map(p => p.lon)).toEqual(walk.map(p => p.lon));
    expect(leg?.mode).toBe('walk');
  });

  it('lets the recording begin a little way from the stop', () => {
    // The first point is 3 km down the line.
    expect(recordedLeg(points('IN_TRAIN').slice(1), ride)?.mode).toBe('train');
  });
});

describe('recordedLeg with a fix every four minutes, as a Google Timeline trip has', () => {
  // A made-up ride that leaves Cais do Sodré at 10:00, two minutes after the stop there ends. A photo
  // is taken on the train at 10:20, between the fixes of 10:16 and 10:20. Those are 5.6 km apart.
  const trip: RecordedPoint[] = ([
    [4, 38.7036, -9.1722], [8, 38.699, -9.199], [12, 38.6966, -9.225], [16, 38.6945, -9.248],
    [20, 38.6864, -9.311], [24, 38.68, -9.335], [28, 38.686, -9.359], [32, 38.705, -9.397], [36, 38.702, -9.415],
  ] as const).map(([m, lat, lon]) => ({ ms: START + m * MIN + 17_000, lat, lon, activityType: 'IN_TRAIN' }));
  const cais = { lat: 38.7061, lon: -9.1451 };
  const photo = { lat: 38.6864, lon: -9.311 };
  const cascais = { lat: 38.7007, lon: -9.4186 };
  const toPhoto: LegWindow = { from: cais, to: photo, startMs: START - 2 * MIN, endMs: START + 20 * MIN };
  const fromPhoto: LegWindow = { from: photo, to: cascais, startMs: START + 20 * MIN, endMs: START + 40 * MIN };
  const times = (leg: { path: { time: string }[] } | undefined) => leg?.path.map((p) => p.time.slice(11, 19));

  it('reaches a photo taken between two fixes from where the trail was at its time', () => {
    const leg = recordedLeg(trip, toPhoto);
    expect(leg?.mode).toBe('train');
    expect(times(leg)).toEqual(['10:04:17', '10:08:17', '10:12:17', '10:16:17', '10:20:00']);
    // 223 of the 240 seconds from the fix at 10:16 to the one at 10:20, about 400 m from the photo.
    expect(leg!.path.at(-1)!.lat).toBeCloseTo(38.687, 3);
    expect(leg!.path.at(-1)!.lon).toBeCloseTo(-9.3065, 3);
  });

  it('needs the fix past the stop for that', () => {
    // What Atlas asked for before: nothing after 10:20, so the last fix is the one 5.6 km back.
    expect(recordedLeg(trip.filter((p) => p.ms <= toPhoto.endMs), toPhoto)).toBeUndefined();
  });

  it('goes on from the photo the same way', () => {
    const leg = recordedLeg(trip, fromPhoto);
    expect(leg?.mode).toBe('train');
    expect(times(leg)).toEqual(['10:20:00', '10:20:17', '10:24:17', '10:28:17', '10:32:17', '10:36:17']);
    expect(leg!.path[0]).toEqual(recordedLeg(trip, toPhoto)!.path.at(-1));
  });

  it('still has nothing for a trail that does not pass the stops', () => {
    // The same times on another day's ride in Porto.
    const porto = trip.map((p) => ({ ...p, lat: p.lat + 2.45 }));
    expect(recordedLeg(porto, toPhoto)).toBeUndefined();
    expect(recordedLeg(porto, fromPhoto)).toBeUndefined();
    // A photo with a time from the ride and a place in Cascais: the trail was about 10 km away then.
    expect(recordedLeg(trip, { ...toPhoto, to: cascais })).toBeUndefined();
    // The phone stopped recording halfway and began again after the train came in. The two fixes
    // around the arrival are 32 minutes apart, too far to tell where the train was in between.
    const halfway = [...trip.slice(0, 4), { ...trip[8]!, ms: START + 48 * MIN + 17_000, ...cascais }];
    expect(recordedLeg(halfway, { ...toPhoto, to: cascais, endMs: START + 40 * MIN })).toBeUndefined();
  });

  it('leaves the fixes past the stop out of the way and out of its mode', () => {
    // A walk recorded after the photo would not count for the ride up to it.
    const walkAfter = trip.map((p) => (p.ms > toPhoto.endMs ? { ...p, activityType: 'WALKING' } : p));
    const leg = recordedLeg(walkAfter, toPhoto)!;
    expect(leg.mode).toBe('train');
    expect(leg.path.every((p) => Date.parse(p.time) <= toPhoto.endMs)).toBe(true);
  });
});

describe('readRecordedLegs', () => {
  const answerFor = (variables: Record<string, unknown>) => Object.fromEntries(Object.keys(variables).map((alias) => [alias, {
    hasNextPage: false,
    points: points('IN_TRAIN').map(({ ms, lat, lon, activityType }) =>
      ({ startTime: new Date(ms).toISOString(), endTime: new Date(ms).toISOString(), latitude: lat, longitude: lon, activityType })),
  }]));

  it('asks for ten legs a request, one request after another', async () => {
    const sent: { query: string; variables: Record<string, unknown> }[] = [];
    let open = 0;
    const legs = Array.from({ length: 23 }, () => ride);
    const { legs: found, error } = await readRecordedLegs(async (query, variables) => {
      expect(open++).toBe(0);
      sent.push({ query, variables });
      await Promise.resolve();
      open -= 1;
      return answerFor(variables);
    }, legs);
    expect(error).toBeUndefined();
    expect(sent.map(({ variables }) => Object.keys(variables).length)).toEqual([10, 10, 3]);
    expect(sent[2]!.query).toBe(POSITION_TRACK_QUERIES[2]);
    expect(sent[0]!.variables.leg0).toEqual(positionTrackInput(ride));
    expect(found.every((leg) => leg?.mode === 'train')).toBe(true);
  });

  it('keeps what it has and asks no more once a request fails', async () => {
    const legs = Array.from({ length: 25 }, () => ride);
    let calls = 0;
    const failure = new Error('Cannot query field "positionTrack" on type "Query".');
    const { legs: found, error } = await readRecordedLegs(async (_query, variables) => {
      if (++calls === 2) throw failure;
      return answerFor(variables);
    }, legs);
    expect(calls).toBe(2);
    expect(error).toBe(failure);
    expect(found.slice(0, 10).every((leg) => leg?.mode === 'train')).toBe(true);
    expect(found.slice(10).every((leg) => leg === undefined)).toBe(true);
  });

  it('answers null for a leg that Memory has nothing usable for', async () => {
    const { legs: found } = await readRecordedLegs(async () => ({ leg0: { hasNextPage: false, points: [] }, leg1: { hasNextPage: true, points: [] } }), [ride, ride]);
    expect(found).toEqual([null, null]);
  });

  it('sends nothing for a journey without legs', async () => {
    const { legs: found } = await readRecordedLegs(async () => { throw new Error('not asked'); }, []);
    expect(found).toEqual([]);
  });
});
