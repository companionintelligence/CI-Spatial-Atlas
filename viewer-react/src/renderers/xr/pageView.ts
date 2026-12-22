/** Where Earth goes for the page. Its camera never moves, so Earth has to be put in front of it. */
import { Vector3 } from 'three';
import { CITY_TILT } from './journeyFlight.js';
import { framingForMemory, renderedRadius, viewAnchor, type GeoPoint } from './memoryIndex.js';
import { frameGlobe, type WorldTransform } from './worldTransform.js';

/**
 * Where the globe sits when you arrive: an arm's length ahead, a little below
 * eye level, and small enough to see all of. Standing height is a guess until
 * the headset reports a pose, and a guess is fine — the framing is rebuilt from
 * the real head position on the first fly-to.
 */
export const HOME = {
  // Just below eye height and just over a metre out: close enough to reach and
  // grab, far enough that the whole planet is inside a 60°-ish field of view on
  // a flat screen as well as in a headset.
  centre: new Vector3(0, 1.52, -1.15),
  head: new Vector3(0, 1.6, 0),
  radius: 0.45,
};
/** An upright phone shows less to the sides, and its controls cover more of what is below. */
const PORTRAIT = { centre: new Vector3(0, 1.62, -1.15), radius: 0.38 };

/** From this radius on, a planet at arm's length fills the view. */
const CLOSE_M = 2;
const AHEAD = new Vector3(0, 0, -1);

/**
 * For the page as it opens, and again after a session, which leaves Earth wherever that person sat,
 * faced and pulled it. The whole globe goes back to where it was at first. What they had come close
 * to keeps its size, and with it the map that they saw.
 */
export function frameForPage(t: WorldTransform, { head, stop, home, largest, portrait }: {
  /** Where the person's head was. */
  head: Vector3;
  stop?: GeoPoint;
  home: GeoPoint;
  /** As much as Earth's radius may be here. */
  largest: number;
  portrait: boolean;
}): WorldTransform {
  const size = Math.min(renderedRadius(t), largest);
  if (size < CLOSE_M) {
    const { centre, radius } = portrait ? PORTRAIT : HOME;
    return frameGlobe(t, { ...(stop ?? home), centre, radius, facing: HOME.head });
  }
  return framingForMemory(t, {
    // A stop as `travel` shows it, and otherwise the ground they were over, from straight above.
    ...(stop ? { ...stop, distance: 1, drop: 0.1, tilt: CITY_TILT } : viewAnchor(t, head)),
    head: HOME.head,
    forward: AHEAD,
    radius: size,
  });
}
