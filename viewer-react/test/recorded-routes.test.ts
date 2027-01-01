import * as Cesium from 'cesium';
import { describe, expect, it } from 'vitest';
import { buildScrapbookStory, type RecordedLeg } from '@companion-atlas/story';
import { planExport } from '../src/memory/export.js';
import { deriveModel, type AtlasMemory } from '../src/model/atlasModel.js';
import { addTravelLayer, scrapbookPlan } from '../src/renderers/journeyTravel.js';
import { playbackFor } from '../src/renderers/xr/journeyPlayback.js';
import { journeyHeight, storyPaths } from '../src/renderers/xr/pathData.js';
import {
  askable, legKey, savedRoutes, windowOf, withRecordedModes, withRecordedPaths, withRoutes,
} from '../src/story/recordedRoutes.js';
import { withRecordedRoutes } from '../src/story/recordedWays.js';
import { travelLegs, travelPoint } from '../src/story/travel.js';
import {
  applyTravelEdits, canTrace, chosenMode, travelExplanation, travelLabel, type TravelEdit,
} from '../src/story/travelDisplay.js';

// A made-up morning in Lisbon: the coast train from Cais do Sodré to Cascais, then a walk to a café.
const START = Date.parse('2026-06-03T10:00:00Z');
const at = (minutes: number) => START + minutes * 60_000;
const stop = (id: string, lat: number, lon: number, minutes: number, more: Partial<AtlasMemory> = {}): AtlasMemory => ({
  id, title: id, timeMs: at(minutes), lat, lon, whenDate: '', whenTime: '', tod: 'day', gradient: '',
  sourceKind: 'ci-memory', ...more,
});
const station = stop('cais', 38.7061, -9.1451, 0);
const cascais = stop('cascais', 38.7007, -9.4186, 40, { durationMinutes: 20 });
const cafe = stop('cafe', 38.6925, -9.4215, 80);
const stops = [station, cascais, cafe];
const path = ([
  [5, 38.7036, -9.1781], [9, 38.6966, -9.2037], [12, 38.6995, -9.2306], [15, 38.698, -9.246],
  [22, 38.6864, -9.311], [27, 38.6895, -9.3535], [33, 38.7053, -9.3976],
] as const).map(([m, lat, lon]) => ({ lat, lon, time: new Date(at(m)).toISOString() }));
const legs = travelLegs(stops);
const ride: RecordedLeg = { path, mode: 'train' };
const routes = new Map([[legKey(legs[0]!), ride]]);
const date = (ms: number) => Cesium.JulianDate.fromDate(new Date(ms));

describe('which legs Atlas asks Memory about', () => {
  it('asks for legs between two memories from Memory that take time', () => {
    expect(legs.map(leg => leg.mode)).toEqual(['motor', 'walk']);
    expect(legs.map(askable)).toEqual([true, true]);
    expect(askable(travelLegs([{ ...station, sourceKind: 'gpx' }, cascais])[0]!)).toBe(false);
    expect(askable(travelLegs([station, { ...cascais, timeMs: at(24 * 60) }])[0]!)).toBe(false);
    expect(askable(travelLegs([station, { ...station, id: 'again', timeMs: at(30) }])[0]!)).toBe(false);
  });

  it('keys a leg by its stops and times, whatever mode it has', () => {
    const chosen = travelLegs(applyTravelEdits(stops, [{ fromId: 'cais', toId: 'cascais', mode: 'bus' }]));
    expect(legKey(chosen[0]!)).toBe(legKey(legs[0]!));
    expect(legKey(travelLegs([station, { ...cascais, timeMs: at(41) }])[0]!)).not.toBe(legKey(legs[0]!));
    expect(windowOf(legs[1]!)).toEqual({
      from: { lat: 38.7007, lon: -9.4186 }, to: { lat: 38.6925, lon: -9.4215 }, startMs: at(60), endMs: at(80),
    });
  });
});

describe('a leg that the location history recorded', () => {
  it('reads with the mode it recorded, which stays no choice of the person', () => {
    const recorded = withRecordedPaths(travelLegs(withRecordedModes(stops, legs, routes)), routes);
    expect(recorded.map(travelLabel)).toEqual(['Train · Recorded', 'Possible walk']);
    // Without its way the leg is an estimate again and reads like one.
    expect(travelLabel(travelLegs(withRecordedModes(stops, legs, routes))[0]!)).toBe('Possibly road or rail');
    expect(recorded.map(chosenMode)).toEqual(['auto', 'auto']);
    expect(recorded[0]!.to.travelFromPrevious).toEqual({ fromId: 'cais', mode: 'train', source: 'recorded' });
    expect(withRecordedModes(stops, legs, new Map())).toBe(stops);
    expect(withRecordedModes(stops, legs, new Map([[legKey(legs[0]!), { path }]]))).toBe(stops);
  });

  it('keeps what the person chose and goes back to the recorded mode on Auto', () => {
    const edit = { fromId: 'cais', toId: 'cascais', mode: 'bus' } as const;
    const chosen = applyTravelEdits(stops, [edit]);
    expect(travelLabel(travelLegs(withRecordedModes(chosen, travelLegs(chosen), routes))[0]!)).toBe('Bus · Selected');
    const hidden = applyTravelEdits(stops, [{ ...edit, mode: 'skip' }]);
    const skipped = withRecordedPaths(travelLegs(withRecordedModes(hidden, travelLegs(hidden), routes)), routes);
    expect(travelLabel(skipped[0]!)).toBe('Travel hidden');
    expect(canTrace(skipped[0]!)).toBe(false);
    const auto = applyTravelEdits(chosen, [{ ...edit, mode: 'auto' }]);
    expect(travelLabel(withRecordedPaths(travelLegs(withRecordedModes(auto, travelLegs(auto), routes)), routes)[0]!)).toBe('Train · Recorded');
  });

  it('follows the recorded way and says so', () => {
    const [train, walk] = withRecordedPaths(travelLegs(withRecordedModes(stops, legs, routes)), routes);
    expect(train!.path).toBe(path);
    expect(walk!.path).toBeUndefined();
    expect(travelExplanation(train!)).toBe('The line follows the way your location history recorded between these stops.'
      + ' The mode is the one it recorded for most of that time.');
    expect(travelExplanation(walk!)).not.toContain('recorded');
    expect(travelPoint(train!, at(15))).toEqual({ lat: 38.698, lon: -9.246 });
    const between = travelPoint(train!, at(18.5))!;
    expect(between.lat).toBeCloseTo((38.698 + 38.6864) / 2, 6);
    expect(between.lon).toBeCloseTo((-9.246 - 9.311) / 2, 6);
    expect(travelPoint(train!, at(0))).toEqual({ lat: 38.7061, lon: -9.1451 });
    expect(travelPoint(train!, at(2.5))!.lon).toBeCloseTo((-9.1451 - 9.1781) / 2, 6);
    expect(travelPoint(train!, at(41))).toBeUndefined();
  });

  it('goes the short way over the date line', () => {
    const [leg] = travelLegs([stop('west', 0, 179.9, 0), stop('east', 0, -179.9, 40)]);
    const over = { ...leg!, path: [[10, 179.95], [30, -179.95]].map(([m, lon]) => ({ lat: 0, lon: lon!, time: new Date(at(m!)).toISOString() })) };
    expect(travelPoint(over, at(25))!.lon).toBeCloseTo(-179.975, 6);
    expect(travelPoint(over, at(5))!.lon).toBeCloseTo(179.925, 6);
  });

  it('keeps a leg of many hours as a gap unless a way was recorded for it', () => {
    const night = travelLegs([station, { ...cascais, timeMs: at(14 * 60) }]);
    expect(canTrace(night[0]!)).toBe(false);
    expect(travelPoint(night[0]!, at(60))).toBeUndefined();
    const walked = { ...night[0]!, path };
    expect(canTrace(walked)).toBe(true);
    expect(travelPoint(walked, at(15))).toEqual({ lat: 38.698, lon: -9.246 });
  });
});

describe('a journey with recorded ways', () => {
  const entries = withRoutes(withRecordedModes(stops, legs, routes).map(m => ({ ...m })), legs, routes);
  const story = buildScrapbookStory(entries);
  const { memories } = deriveModel(story);

  it('saves each way on its own and nothing for a journey without any', () => {
    expect(entries.map(e => e.routeFromPrevious)).toEqual([undefined, { fromId: 'cais', path }, undefined]);
    expect(story.items).toEqual([{ id: 'sb-route:cascais', type: 'track', title: 'Recorded route', path, source: { kind: 'ci-memory' } }]);
    expect(withRoutes(stops, legs, new Map())).toBe(stops);
    expect(buildScrapbookStory(withRoutes(stops, legs, new Map())).items).toBeUndefined();
  });

  it('draws the recorded leg from its track and estimates the others on the globe', () => {
    const plan = scrapbookPlan(story, memories, false)!;
    expect(plan.map(leg => !!leg.path)).toEqual([true, false]);
    expect(plan.map(travelLabel)).toEqual(['Train · Recorded', 'Possible walk']);
    const ds = new Cesium.CustomDataSource('journey');
    addTravelLayer(ds, plan);
    const lines = ds.entities.values.filter(e => e.polyline);
    expect(lines).toHaveLength(1);
    expect((lines[0]!.polyline!.positions!.getValue(date(0)) as Cesium.Cartesian3[]).length).toBe(2);
    const traveler = ds.entities.getById('atlas-traveler')!.position!;
    expect(traveler.getValue(date(at(20)))).toBeUndefined();
    expect(traveler.getValue(date(at(70)))).toBeDefined();
  });

  it('keeps a sub-minute recording on its own leg in both globe and XR playback', () => {
    const shortPath = [2, 20, 40].map(seconds => ({
      time: new Date(at(10) + seconds * 1000).toISOString(), lat: 38.7, lon: -9.2 - seconds / 10_000,
    }));
    const shortTrip = buildScrapbookStory([
      stop('a', 38.7, -9.15, 0),
      stop('b', 38.7, -9.2, 10),
      { ...stop('c', 38.7, -9.2045, 10.75),
        routeFromPrevious: { fromId: 'b', path: shortPath },
        travelFromPrevious: { fromId: 'b', mode: 'bike', source: 'recorded' } },
    ]);
    const opened = deriveModel(shortTrip).memories;
    for (const plan of [scrapbookPlan(shortTrip, opened, false)!, playbackFor(shortTrip, opened, false)!.legs]) {
      expect(plan.map(leg => leg.path)).toEqual([undefined, shortPath]);
      expect(travelLabel(plan[1]!)).toBe('Cycling · Recorded');
    }
    const renamed = opened.map(m => ({ ...m, id: 'copy-' + m.id }));
    expect(withRecordedRoutes(travelLegs(renamed), shortTrip)?.map(leg => leg.path)).toEqual([undefined, shortPath]);
  });

  it('shows a journey with any other track as before, with no estimates', () => {
    const day = [...path, { lat: 38.6925, lon: -9.4215, time: new Date(at(79)).toISOString() }];
    const track = (id: string, samples = path) => ({ ...story, items: [{ id, type: 'track' as const, path: samples }] });
    for (const other of [track('ride'), track('sb-route:cascais', day), { ...story, items: [...story.items!, track('ride').items[0]!] }]) {
      expect(withRecordedRoutes(legs, other)).toBeUndefined();
      expect(scrapbookPlan(other, memories, false)).toEqual([]);
      expect(playbackFor(other, memories, false)!.legs).toEqual([]);
    }
    expect(withRecordedRoutes(legs, { items: [] })).toEqual(legs);
    expect(withRecordedRoutes(legs, undefined)).toEqual(legs);
  });

  it('reads a leg as an estimate in an opened copy that kept the recorded mode but left out the way', () => {
    // A shared copy leaves out a way near home or work.
    const copy = { ...story, items: undefined };
    expect(copy.scenes[1]!.travelFromPrevious).toEqual({ fromId: 'sb-cais', mode: 'train', source: 'recorded' });
    const { memories: opened } = deriveModel(copy);
    const plan = scrapbookPlan(copy, opened, false)!;
    expect(plan.map(leg => [travelLabel(leg), !!leg.path])).toEqual([['Possibly road or rail', false], ['Possible walk', false]]);
    expect(travelExplanation(plan[0]!)).not.toContain('recorded');
    const journey = playbackFor(copy, opened, false)!;
    expect(journey.legs.map(travelLabel)).toEqual(['Possibly road or rail', 'Possible walk']);
    expect(storyPaths(copy, opened, journey.legs).map(line => line.title)).toEqual(['Possibly road or rail', 'Possible walk']);
  });

  it('puts the recorded way on the ground in XR and links the other stops', () => {
    const journey = playbackFor(story, memories, false)!;
    expect(journey.legs.map(leg => !!leg.path)).toEqual([true, false]);
    expect(journeyHeight(journey.legs[0]!, 0.5)).toBe(0);
    expect(journeyHeight(journey.legs[1]!, 0.5)).toBeGreaterThan(0);
    const lines = storyPaths(story, memories, journey.legs);
    expect(lines.map(line => [line.id, !!line.inferred])).toEqual([['sb-route:cascais', false], [expect.any(String), true]]);
  });

  // A walk along the coast with a stop every hour and 200 recorded points between two of them.
  const walk = (stops: number, recorded: number) => {
    const many = Array.from({ length: stops }, (_, i) => stop(`s${i}`, 38.7, -9.1 - i * 0.05, i * 60));
    const walked = new Map(travelLegs(many).slice(0, recorded).map((leg): [string, RecordedLeg] => [legKey(leg), {
      path: Array.from({ length: 200 }, (_, j) => ({
        lat: 38.7, lon: leg.from.lon! - (j + 1) * 0.05 / 201,
        time: new Date(leg.startMs + Math.round((j + 1) * (leg.endMs - leg.startMs) / 201)).toISOString(),
      })),
    }]));
    const long = buildScrapbookStory(withRoutes(many, travelLegs(many), walked));
    const { memories: all } = deriveModel(long);
    const journey = playbackFor(long, all, false)!;
    return { journey, lines: storyPaths(long, all, journey.legs) };
  };
  const segments = (lines: { points: unknown[] }[]) => lines.reduce((sum, line) => sum + line.points.length - 1, 0);

  it('keeps a line in XR for every recorded leg of a long journey', () => {
    const { journey, lines } = walk(41, 40);
    expect(journey.legs.filter(leg => leg.path)).toHaveLength(40);
    expect(lines.filter(line => line.id.startsWith('sb-route:'))).toHaveLength(40);
    expect(segments(lines)).toBeLessThanOrEqual(6000);
  });

  it('draws the links of the other legs within what is left in XR', () => {
    const { lines } = walk(401, 40);
    expect(lines.filter(line => line.id.startsWith('sb-route:'))).toHaveLength(40);
    expect(lines.filter(line => line.inferred).length).toBeGreaterThan(100);
    expect(segments(lines)).toBeLessThanOrEqual(6000);
  });

  it('leaves the recorded ways out of an export to Memory, which has their points already', () => {
    expect(planExport(story).media.map(event => (event.metadata!.item as { id: string }).id)).not.toContain('sb-route:cascais');
  });
});

describe('a journey put together from the scenes of a saved one', () => {
  // The scenes of a saved journey come back with their recorded modes but as no memories from Memory,
  // so Memory is not asked for their legs. The saved journey has the ways.
  const saved = buildScrapbookStory(withRoutes(withRecordedModes(stops, legs, routes).map(m => ({ ...m })), legs, routes));
  const rebuild = (story = saved, ids = story.scenes.map(sc => sc.id), edits: TravelEdit[] = []) => {
    const chosen = applyTravelEdits(deriveModel({ ...story, scenes: story.scenes.filter(sc => ids.includes(sc.id)) }).memories, edits);
    const chosenLegs = travelLegs(chosen);
    const kept = savedRoutes(chosenLegs, story);
    const sources = withRecordedModes(chosen, chosenLegs, kept);
    const drawn = withRecordedPaths(travelLegs(sources), kept);
    return { kept, drawn, again: buildScrapbookStory(withRoutes(sources.map(m => ({ ...m })), drawn, kept)) };
  };

  it('keeps the way and the mode that the saved journey recorded', () => {
    const { drawn, again } = rebuild();
    expect(drawn.map(leg => [travelLabel(leg), leg.path])).toEqual([['Train · Recorded', path], ['Possible walk', undefined]]);
    expect(again.items).toEqual([{ id: 'sb-route:sb-cascais', type: 'track', title: 'Recorded route', path, source: { kind: 'ci-memory' } }]);
    expect(again.scenes[1]!.travelFromPrevious).toEqual({ fromId: 'sb-sb-cais', mode: 'train', source: 'recorded' });
    expect(rebuild(again).drawn[0]!.path).toEqual(path);
  });

  it('keeps the way under a chosen mode and goes back to the recorded one on Auto', () => {
    const bus = { fromId: 'sb-cais', toId: 'sb-cascais', mode: 'bus' } as const;
    const chosen = rebuild(saved, undefined, [bus]).drawn[0]!;
    expect([travelLabel(chosen), chosen.path]).toEqual(['Bus · Selected', path]);
    const auto = rebuild(saved, undefined, [{ ...bus, mode: 'auto' }]).drawn[0]!;
    expect([travelLabel(auto), auto.path]).toEqual(['Train · Recorded', path]);
  });

  it('gives a way only to the two scenes it joined', () => {
    const { kept, drawn } = rebuild(saved, ['sb-cais', 'sb-cafe']);
    expect(kept.size).toBe(0);
    expect(drawn[0]!.path).toBeUndefined();
  });

  it('drops a recorded mode whose way is not there, rather than label an estimate with it', () => {
    const { drawn, again } = rebuild({ ...saved, items: undefined });
    expect(drawn.map(travelLabel)).toEqual(['Possibly road or rail', 'Possible walk']);
    expect(JSON.stringify(again)).not.toContain('travelFromPrevious');
  });
});
