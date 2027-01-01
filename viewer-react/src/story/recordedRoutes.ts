/**
 * The recorded ways between the stops of a journey that is being put together and what they change
 * in it. `useRecordedRoutes` asks Memory for them. See `readRecordedLegs` in the story package.
 */
import type { LegWindow, RecordedLeg, ScrapbookEntry } from '@companion-atlas/story';
import type { AtlasMemory } from '../model/atlasModel.js';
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
 * The stops with the mode that the location history recorded for the leg to each one. What the
 * person chose stays: a recorded mode goes only where no mode is chosen.
 */
export function withRecordedModes(
  ordered: AtlasMemory[], legs: readonly TravelLeg[], routes: ReadonlyMap<string, RecordedLeg>,
): AtlasMemory[] {
  const modes = new Map<string, NonNullable<AtlasMemory['travelFromPrevious']>>();
  for (const leg of legs) {
    const mode = routes.get(legKey(leg))?.mode;
    if (mode && !leg.to.travelFromPrevious) modes.set(leg.to.id, { fromId: leg.from.id, mode, source: 'recorded' });
  }
  if (!modes.size) return ordered;
  return ordered.map((memory) => {
    const travelFromPrevious = modes.get(memory.id);
    return travelFromPrevious ? { ...memory, travelFromPrevious } : memory;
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
