/**
 * The recorded ways between the stops of a journey that is being put together and what they change
 * in it. `useRecordedRoutes` asks Memory for them. See `readRecordedLegs` in the story package.
 */
import { RECORDED_ROUTE_ID, type LegWindow, type RecordedLeg, type ScrapbookEntry, type Story } from '@companion-atlas/story';
import type { AtlasMemory } from '../model/atlasModel.js';
import { liesInLeg } from './recordedWays.js';
import type { TravelLeg } from './travel.js';

/** Which leg: its stops and the time between them. The mode chosen for it does not change it. */
export const legKey = ({ from, to, startMs, endMs }: Pick<TravelLeg, 'from' | 'to' | 'startMs' | 'endMs'>): string =>
  JSON.stringify([from.id, to.id, startMs, endMs]);

/**
 * Whether Memory is asked for the way of a leg: both stops are memories from it, so the person's
 * own location history is what happened between them. The leg also has a time that a way can take.
 * A gap of many hours, the same place and times that do not fit keep what they show today.
 */
export function askable(leg: TravelLeg): boolean {
  return leg.from.sourceKind === 'ci-memory' && leg.to.sourceKind === 'ci-memory'
    && leg.mode !== 'invalid' && leg.mode !== 'gap' && leg.mode !== 'stay';
}

/** What Memory is asked about a leg. `travelLegs` makes legs only between stops that have a place. */
export const windowOf = ({ from, to, startMs, endMs }: TravelLeg): LegWindow =>
  ({ from: { lat: from.lat!, lon: from.lon! }, to: { lat: to.lat!, lon: to.lon! }, startMs, endMs });

/**
 * The recorded ways that a saved journey keeps (`RECORDED_ROUTE_ID`), for the legs between its own
 * scenes when those are stops of the journey being put together. Memory is not asked for these legs,
 * because a scene is no memory from it. A way goes only to the leg between the two scenes that it
 * joined and in its time, with the mode that was recorded for it.
 */
export function savedRoutes(
  legs: readonly TravelLeg[], story: Pick<Story, 'items' | 'scenes'> | null | undefined,
): Map<string, RecordedLeg> {
  const found = new Map<string, RecordedLeg>();
  const scenes = story?.scenes ?? [];
  const ways = new Map((story?.items ?? []).flatMap((item) => (
    item.type === 'track' && item.id.startsWith(RECORDED_ROUTE_ID) ? [['sb-' + item.id.slice(RECORDED_ROUTE_ID.length), item.path] as const] : [])));
  if (!ways.size) return found;
  for (const leg of legs) {
    const at = scenes.findIndex((scene) => scene.id === leg.to.id);
    const way = ways.get(leg.to.id);
    if (at < 1 || !way || scenes[at - 1]!.id !== leg.from.id) continue;
    const path = [...way].sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
    if (!liesInLeg(leg, path)) continue;
    const saved = scenes[at]!.travelFromPrevious;
    const mode = saved?.source === 'recorded' && saved.fromId === leg.from.id && saved.mode !== 'skip' ? saved.mode : undefined;
    found.set(legKey(leg), mode ? { path, mode } : { path });
  }
  return found;
}

/**
 * The stops with the mode that the location history recorded for the leg to each one. What the
 * person chose stays: a recorded mode goes only where no mode is chosen. A recorded mode that came
 * back from a saved journey without its way goes: it would put "Recorded" on an estimate.
 */
export function withRecordedModes(
  ordered: AtlasMemory[], legs: readonly TravelLeg[], routes: ReadonlyMap<string, RecordedLeg>,
): AtlasMemory[] {
  const modes = new Map<string, AtlasMemory['travelFromPrevious']>();
  for (const leg of legs) {
    const route = routes.get(legKey(leg));
    const saved = leg.to.travelFromPrevious;
    if (route?.mode && !saved) modes.set(leg.to.id, { fromId: leg.from.id, mode: route.mode, source: 'recorded' });
    else if (saved?.source === 'recorded' && !route) modes.set(leg.to.id, undefined);
  }
  if (!modes.size) return ordered;
  return ordered.map((memory) => {
    if (!modes.has(memory.id)) return memory;
    const travelFromPrevious = modes.get(memory.id);
    if (travelFromPrevious) return { ...memory, travelFromPrevious };
    const { travelFromPrevious: _dropped, ...rest } = memory;
    return rest;
  });
}

/** The legs, each with the way that was recorded for it. */
export function withRecordedPaths(legs: readonly TravelLeg[], routes: ReadonlyMap<string, RecordedLeg>): TravelLeg[] {
  return legs.map((leg) => {
    const path = routes.get(legKey(leg))?.path;
    return path ? { ...leg, path } : leg;
  });
}

/** The entries of a journey, each with the way to it from the one before. `buildScrapbookStory` makes it a track. */
export function withRoutes(
  entries: ScrapbookEntry[], legs: readonly TravelLeg[], routes: ReadonlyMap<string, RecordedLeg>,
): ScrapbookEntry[] {
  const ways = new Map<string, NonNullable<ScrapbookEntry['routeFromPrevious']>>();
  for (const leg of legs) {
    const path = routes.get(legKey(leg))?.path;
    if (path) ways.set(leg.to.id, { fromId: leg.from.id, path });
  }
  if (!ways.size) return entries;
  return entries.map((entry) => {
    const routeFromPrevious = ways.get(entry.id);
    return routeFromPrevious ? { ...entry, routeFromPrevious } : entry;
  });
}
