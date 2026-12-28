import { visitTiming } from './reviewTime.js';
import { analyzeAlignment } from './visitAlignment.js';
import type { Comparison, Observation, Visit } from './review.js';
import type { RoomObject } from '../room-replay/shared.js';
import type { RoomPoint } from '../room-replay/spatial.js';

// Both renderers use the same transform. Keep raw measurements, frame IDs
// and the validated comparison untouched, including for a one-sided sighting.
export function reviewGeometry({ before, after }: Comparison) {
  const alignment = analyzeAlignment(before, after);
  const { toA } = alignment;
  const projected: Visit = alignment.mode === 'automatic' && toA ? {
    ...after,
    objects: after.objects.map(o => ({ ...o, positionM: o.positionM && toA(o.positionM) })),
  } : after;
  return { alignment, projected };
}

// A review has a local +Y up frame, with no guaranteed compass bearing.
// Use only verified positions and the measurement-aware verdict from verifyComparison.
// Neither Earth coordinates nor source references enter the WebGL renderer.
export function reviewPoints(result: Comparison, geometry = reviewGeometry(result)): RoomPoint[] {
  if (!geometry.alignment.toA) return [];
  const { before, changes } = result;
  const after = geometry.projected;
  function point(observation: Observation | undefined): RoomObject | undefined {
    if (!observation?.confirmed || !observation.positionM) return;
    const { objectId, label, positionM } = observation;
    return { thingId: objectId, observationId: objectId, label, position: positionM };
  }
  // The renderer draws an arrow only for 'moved'. Upload order never determines direction.
  const movement = visitTiming(before, after).ordered ? 'moved' : 'separated';
  const left = new Map(before.objects.map(o => [o.objectId, point(o)]));
  const right = new Map(after.objects.map(o => [o.objectId, point(o)]));
  const points: RoomPoint[] = [];
  for (const { objectId: thingId, label, distanceM, status } of changes) {
    const earlier = left.get(thingId), later = right.get(thingId);
    // Positions alone do not imply movement or stability. No arrow or distance for unknown accuracy.
    if (status === 'unverified' && earlier && later) points.push({ thingId, label, earlier, later, status });
    if (status === 'only_before' && earlier) points.push({ thingId, label, earlier, status: 'earlier-only' });
    if (status === 'only_after' && later) points.push({ thingId, label, later, status: 'later-only' });
    if (earlier && later && distanceM !== null) {
      points.push({ thingId, label, earlier, later, distanceM, status: status === 'moved' ? movement : 'stable' });
    }
  }
  return points;
}
