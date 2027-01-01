import { describe, expect, it } from 'vitest';
import {
  POSITION_TRACK_BATCH, POSITION_TRACK_QUERIES, positionTrackInput, readRecordedLegs, recordedLeg,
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
  it('asks for the time between the stops in a box well around both', () => {
    const input = positionTrackInput(ride);
    expect(input).toMatchObject({ startTime: '2026-06-03T10:00:00.000Z', endTime: '2026-06-03T10:35:00.000Z', maxPoints: 200 });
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

  it('lets the recording begin a little way from the stop', () => {
    // The first point is 3 km down the line.
    expect(recordedLeg(points('IN_TRAIN').slice(1), ride)?.mode).toBe('train');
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
