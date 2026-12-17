import { Ray, Vector3 } from 'three';
import { WGS84_ELLIPSOID } from '3d-tiles-renderer/three';
import {
  copyWorldTransform, createWorldTransform, EARTH_RADIUS_M, earthToPlayer, playerToEarth,
  setScaleAbout, type WorldTransform,
} from './worldTransform.js';

// Approximately a city across, with enough height for the relief of a
// mountain or a dense city. Users can lean in or continue with the stick.
export const CITY_RADIUS = EARTH_RADIUS_M / 8_000;
export const CITY_TILT = Math.PI / 6;
const ORBIT_RADIUS = 0.48;
const _ray = new Ray();
const _ground = new Vector3();
const _origin = new Vector3();

/** Match the actual WGS84 surface, including at high latitude where using
 * the equatorial radius puts the pivot up to 21 km above the ground. */
export function surfacePivot(t: WorldTransform, head: Vector3, direction: Vector3, target: Vector3): Vector3 {
  playerToEarth(t, head, _ray.origin);
  playerToEarth(t, _origin.copy(head).add(direction), _ray.direction).sub(_ray.origin).normalize();
  if (!WGS84_ELLIPSOID.intersectRay(_ray, _ground)) {
    WGS84_ELLIPSOID.getPositionToSurfacePoint(_ray.origin, _ground);
  }
  return earthToPlayer(t, _ground, target);
}

interface Leg {
  from: WorldTransform;
  to: WorldTransform;
  pivot?: Vector3;
  seconds: number;
}

// Back out before turning. Rotating a large planet around its centre while
// the viewer is close sweeps entire continents through their field of view.
function orbit(t: WorldTransform, head: Vector3, aim?: Vector3) {
  const radius = t.scale * EARTH_RADIUS_M;
  if (radius < 2) return { pose: t, seconds: 0 };
  const pivot = surfacePivot(t, head, aim ?? t.position.clone().sub(head).normalize(), new Vector3());
  const pose = copyWorldTransform(t, createWorldTransform());
  setScaleAbout(pose, ORBIT_RADIUS / EARTH_RADIUS_M, pivot);
  return { pose, pivot, seconds: Math.min(3.5, 0.35 + Math.log(radius / ORBIT_RADIUS) / 3.4) };
}

export function planJourney(
  from: WorldTransform, to: WorldTransform, head: Vector3, turnSeconds: number, aim?: Vector3,
): Leg[] {
  // At the same scale a short walk should stay on the map. Bound
  // translation plus the arc swept by any surface point in player metres.
  // Longer moves, a change of scale or a large head turn still use orbit.
  const radius = from.scale * EARTH_RADIUS_M;
  if (radius >= 2 && from.scale === to.scale) {
    const travel = from.position.distanceTo(to.position) + radius * from.quaternion.angleTo(to.quaternion);
    if (travel < 0.8) return [{ from, to, seconds: Math.min(turnSeconds, 0.45 + travel) }];
  }
  const first = orbit(from, head);
  const last = orbit(to, head, aim);
  const legs: Leg[] = [];
  if (first.seconds) legs.push({ from, to: first.pose, pivot: first.pivot, seconds: first.seconds });
  legs.push({ from: first.pose, to: last.pose, seconds: turnSeconds });
  if (last.seconds) legs.push({ from: last.pose, to, pivot: last.pivot, seconds: last.seconds });
  return legs;
}

export function sampleJourney(legs: readonly Leg[], elapsed: number, target: WorldTransform): boolean {
  for (const { from, to, seconds, pivot } of legs) {
    if (elapsed >= seconds) {
      elapsed -= seconds;
      continue;
    }
    const u = Math.max(0, elapsed / seconds);
    const k = u * u * (3 - 2 * u);
    const scale = from.scale * (to.scale / from.scale) ** k;
    if (pivot) {
      // Solve position from the same scale at every frame. A linear centre
      // tween plus logarithmic scale makes Earth recede and then rush back.
      copyWorldTransform(from, target);
      setScaleAbout(target, scale, pivot);
    } else {
      target.position.lerpVectors(from.position, to.position, k);
      target.quaternion.slerpQuaternions(from.quaternion, to.quaternion, k);
      target.scale = scale;
    }
    return false;
  }
  copyWorldTransform(legs[legs.length - 1]!.to, target);
  return true;
}
