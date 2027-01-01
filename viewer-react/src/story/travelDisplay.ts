import type { Story } from '@companion-atlas/story';
import type { AtlasMemory } from '../model/atlasModel.js';
import { travelPoint, type TravelLeg } from './travel.js';

export function isScrapbook(story: Story) {
  return story.provenance?.source === 'companion-atlas' && story.scenes.some(s => s.id.startsWith('sb-'));
}

const choices = {
  walk: 'Walking', bike: 'Cycling', car: 'Car', bus: 'Bus', train: 'Train',
  ferry: 'Ferry', flight: 'Flight', skip: 'Travel hidden',
};
export type TravelChoice = 'auto' | keyof typeof choices;
export type TravelEdit = { fromId: string; toId: string; mode: TravelChoice };

export function isTravelEdit(value: unknown): value is TravelEdit {
  const edit = value as TravelEdit;
  return !!edit && typeof edit.fromId === 'string' && typeof edit.toId === 'string' &&
    typeof edit.mode === 'string' && (edit.mode === 'auto' || Object.hasOwn(choices, edit.mode));
}

/** A correction belongs to the two endpoints in this order. Inserting a new
 * stop, dropping one or reversing the journey cannot reassign the choice. */
export function applyTravelEdits(ordered: AtlasMemory[], edits?: readonly TravelEdit[]): AtlasMemory[] {
  if (!edits?.length) return ordered;
  const byPair = new Map(edits.map(e => [JSON.stringify([e.fromId, e.toId]), e.mode]));
  return ordered.map((memory, i) => {
    const previous = ordered[i - 1];
    if (!previous) return memory;
    const mode = byPair.get(JSON.stringify([previous.id, memory.id]));
    if (!mode) return memory;
    return { ...memory, travelFromPrevious: mode === 'auto' ? undefined : { fromId: previous.id, mode } };
  });
}

/** What the person chose for a leg. A mode from their location history is no choice of theirs: see `recordedMode`. */
export function chosenMode(leg: TravelLeg): TravelChoice {
  const saved = leg.to.travelFromPrevious;
  return saved && saved.fromId === leg.from.id && !saved.source && Object.hasOwn(choices, saved.mode) ? saved.mode : 'auto';
}

/**
 * The mode that the person's location history recorded for a leg, if any. Only on a leg drawn along
 * its recorded way: a shared copy can leave the way out (near home, say) and keep the mode. That leg
 * is an estimate again and reads like one.
 */
export function recordedMode(leg: TravelLeg): Exclude<TravelChoice, 'auto' | 'skip'> | undefined {
  if ((leg.path?.length ?? 0) < 2) return undefined;
  const saved = leg.to.travelFromPrevious;
  return saved?.source === 'recorded' && saved.fromId === leg.from.id && saved.mode !== 'skip'
    && Object.hasOwn(choices, saved.mode) ? saved.mode : undefined;
}

const auto = {
  walk: 'Possible walk', bike: 'Possible bike ride', motor: 'Possibly road or rail',
  flight: 'Possible flight', unknown: 'Transport uncertain', gap: 'Time gap',
  invalid: 'Timing unclear', stay: 'Same area',
};
export function travelLabel(leg: TravelLeg): string {
  const mode = chosenMode(leg);
  const recorded = recordedMode(leg);
  if (mode === 'auto') return recorded ? choices[recorded] + ' · Recorded' : auto[leg.mode];
  return mode === 'skip' ? choices.skip : choices[mode] + ' · Selected';
}

export function legMetrics(leg: TravelLeg): string {
  const km = leg.distanceKm;
  const distance = km < 1 ? Math.round(km * 1000) + ' m' :
    (km < 10 ? km.toFixed(1) : Math.round(km).toLocaleString('en-US')) + ' km';
  if (leg.minimumKmh === null) return distance + ' · No reliable time';
  const minutes = Math.round((leg.endMs - leg.startMs) / 60_000);
  const hours = Math.floor(minutes / 60);
  const time = minutes < 1 ? '<1 min' : hours >= 48 ? Math.round(hours / 24) + ' days' :
    hours ? hours + ' h' + (minutes % 60 ? ' ' + minutes % 60 + ' min' : '') : minutes + ' min';
  const speed = leg.minimumKmh;
  const pace = leg.mode === 'stay' || leg.mode === 'gap' ? '' :
    ' · ≥' + (speed < 10 ? (Math.floor(speed * 10) / 10) : Math.floor(speed)) + ' km/h';
  return distance + ' · ' + time + pace;
}

export function travelExplanation(leg: TravelLeg): string {
  if (chosenMode(leg) === 'skip') return 'This connection is hidden in your scrapbook.';
  if (leg.path) return 'The line follows the way your location history recorded between these stops.' +
    (recordedMode(leg) && chosenMode(leg) === 'auto' ? ' The mode is the one it recorded for most of that time.' : '');
  if (leg.mode === 'stay') return 'These memories are close enough to be at the same place.';
  if (leg.mode === 'invalid') return leg.minimumKmh === null
    ? 'Missing or overlapping times leave no reliable travel window.'
    : 'The change in location is too fast for a reliable estimate. Check the original dates.';
  if (leg.mode === 'gap') return 'The gap leaves too much uncertainty about when you moved. Only the stops are shown.';
  return 'The dashed line follows the shortest path at a constant pace. Speed is a minimum based on the available time' +
    (leg.from.durationMinutes ? ' after the first stop ended' : '') +
    '. Stops and detours can make the real speed higher.';
}

export function canTrace(leg: TravelLeg) {
  return chosenMode(leg) !== 'skip' && leg.mode !== 'invalid' && (!!leg.path || (leg.mode !== 'gap' && leg.mode !== 'stay'));
}

export function estimatedPosition(leg: TravelLeg | undefined, ms: number) {
  return leg && canTrace(leg) ? travelPoint(leg, ms) : undefined;
}
