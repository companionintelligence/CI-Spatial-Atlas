/** Where the cards that are not on the planet hang: on a hand, or around the person, and never fixed to their eyes. */
import { Quaternion, Vector3, type Object3D } from 'three';
import { READING_DISTANCE } from './wristPanel.js';

/** Where someone sits or stands, and which way they face there. */
export interface Seat {
  position: Vector3;
  /** Around the vertical only. */
  quaternion: Quaternion;
}

export const UP = new Vector3(0, 1, 0);
const _forward = new Vector3();

/**
 * Which way a head faces around the vertical, in radians. Zero is along -Z, and looking up or down
 * changes nothing, except straight up or down, where there is no such way: then it is `otherwise`.
 */
export function facing(orientation: Quaternion, otherwise = 0): number {
  _forward.set(0, 0, -1).applyQuaternion(orientation);
  return Math.hypot(_forward.x, _forward.z) < 1e-2 ? otherwise : Math.atan2(-_forward.x, -_forward.z);
}

/** Hangs a card that no hand carries at `at` from the seat, enlarged to look as big as it does on a hand. */
export function park(card: Object3D, at: Vector3, seat: Seat, head: Vector3): void {
  card.position.copy(at).applyQuaternion(seat.quaternion).add(seat.position);
  card.scale.setScalar(card.position.distanceTo(head) / READING_DISTANCE);
}

/** Sessions in which both hands, or both controllers, have been seen. */
const twoHanded = new WeakSet<XRSession>();

/**
 * Whether `hand` can carry a card, and its grip when it can. The other one has to be there to point at
 * the card: someone with a single controller needs that one for pointing. A bare hand may be out of the
 * cameras' sight for a while, so that one only has to have been there.
 */
export function carriesCard(
  session: XRSession, frame: XRFrame, space: XRReferenceSpace, hand: XRHandedness, position: Vector3, quaternion: Quaternion,
): boolean {
  let carrier: XRInputSource | undefined;
  let pointer = false;
  for (const source of session.inputSources) {
    if (source.targetRayMode !== 'tracked-pointer' || source.handedness === 'none') continue;
    if (source.handedness === hand) carrier = source;
    else pointer = true;
  }
  if (carrier && pointer) twoHanded.add(session);
  if (!carrier || !(pointer || (carrier.hand && twoHanded.has(session)))) return false;
  const grip = frame.getPose(carrier.gripSpace ?? carrier.targetRaySpace, space)?.transform;
  if (!grip) return false;
  position.copy(grip.position);
  quaternion.copy(grip.orientation);
  return true;
}

/** Cards that come along when the head has turned away from them, and stay put for any smaller turn. */
export interface Follower {
  yaw: number | null;
  turning: boolean;
}

const LEFT_BEHIND = (25 * Math.PI) / 180;
const CAUGHT_UP = (1 * Math.PI) / 180;
/** About a third of a second to catch up: quick enough to be there, slow enough not to be a jump. */
const EASE_S = 0.1;

export function follow(follower: Follower, headYaw: number, delta: number): number {
  follower.yaw ??= headYaw;
  const away = Math.atan2(Math.sin(headYaw - follower.yaw), Math.cos(headYaw - follower.yaw));
  if (Math.abs(away) > LEFT_BEHIND) follower.turning = true;
  else if (Math.abs(away) < CAUGHT_UP) follower.turning = false;
  if (follower.turning) follower.yaw += away * (1 - Math.exp(-delta / EASE_S));
  return follower.yaw;
}
