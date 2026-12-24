/**
 * What a press is for, decided once.
 *
 * A trigger, a hand's pinch and a look-and-pinch are each a single button, and the list, a settings
 * card, a pin, the globe and the sky all want it. While each of them read it alone, pinching a row
 * also turned the globe, and a short press ran twice, because the XR library sends a click for those
 * too. So one loop reads every source ahead of all of them, finds what its ray is on, and says whose
 * the press is until the finger or the trigger is fully up again.
 *
 * It chooses on release, and only what the press began on: slide off and let go, and nothing happens.
 * Any held input also stops a flight (see `useGlobeLocomotion`), so a choice made on the way down
 * would be undone by the finger that made it.
 */
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Matrix4, Quaternion, Ray, Vector2, Vector3, type Object3D } from 'three';

/** One thing on a target that can be chosen: a row's number, or a memory's id. */
export type RayHit = string | number;

export interface RayTarget {
  /** Where two overlap, the ray is on the one with the higher order. */
  order: number;
  /** Keeps a press from the globe as well as the sky. A pin stands on the globe, so it does not. */
  solid: boolean;
  /** What the ray is on here, or null. */
  aim: (ray: Ray, source: XRInputSource) => RayHit | null;
  select: (hit: RayHit) => void;
  /** For drawing: what a ray is on. */
  hovered: RayHit | null;
  /** For drawing: what a press that is still down began on. */
  armed: RayHit | null;
}

interface Aim {
  target: RayTarget;
  hit: RayHit;
}

interface Press {
  down: boolean;
  /** What the press began on. */
  began: Aim | null;
  /** What the ray is on now. */
  over: Aim | null;
  /** Where the hand was when it began, and whether it has gone far enough to be a drag. */
  from: Vector3;
  dragged: boolean;
  /** It belongs to a panel, or has just chosen something: nothing else may act on it until it opens. */
  taken: boolean;
}

export interface RayInput {
  targets: Set<RayTarget>;
  presses: Map<XRInputSource, Press>;
}

export function createRayInput(): RayInput {
  return { targets: new Set(), presses: new Map() };
}

export interface RayPose {
  ray: Ray;
  /** Where the hand or the controller itself is. */
  hand: Vector3;
}

const PRESSED = 0.6;
/** Low enough that a trigger is up and the fingers of a pinch are apart. */
const OPEN = 0.1;
/** A pinch that also turns the globe picks a pin only if the hand stayed about where it was. */
const DRAG_M = 0.03;

/** A look-and-pinch or a touch on a phone's screen: a source that exists only while it is down. */
const isBrief = (source: XRInputSource) =>
  source.targetRayMode === 'transient-pointer' || source.targetRayMode === 'screen';

const trigger = (source: XRInputSource) => source.gamepad?.buttons[0];

/** Whether the loop can tell when this source is pressed. A phone in a cardboard viewer has one button, and nothing says when it is down. */
export function loopReads(source: XRInputSource): boolean {
  return isBrief(source) || !!trigger(source);
}

function isDown(source: XRInputSource): boolean {
  const button = trigger(source);
  return isBrief(source) || (!!button && (button.pressed || button.value > PRESSED));
}

/** Whether the press that chooses is also the one that takes hold of the globe: a hand, or a controller with no grip. */
export function pressGrabs(source: XRInputSource): boolean {
  return !!source.hand || (source.gamepad?.buttons.length ?? 0) < 2;
}

/** A system menu over the scene gets the input, while Atlas goes on drawing behind it. */
export function hearsInput(session: XRSession): boolean {
  return (session.visibilityState ?? 'visible') === 'visible';
}

function aimOf(input: RayInput, ray: Ray, source: XRInputSource): Aim | null {
  let front: Aim | null = null;
  for (const target of input.targets) {
    if (front && target.order <= front.target.order) continue;
    const hit = target.aim(ray, source);
    if (hit !== null) front = { target, hit };
  }
  return front;
}

function letGo(source: XRInputSource, press: Press): void {
  const { began, over } = press;
  press.down = false;
  if (!began || began.target !== over?.target || began.hit !== over.hit) return;
  if (press.dragged && !began.target.solid && pressGrabs(source)) return;
  press.taken = true;
  began.target.select(began.hit);
}

const _pose: RayPose = { ray: new Ray(), hand: new Vector3() };
const _present = new Set<XRInputSource>();

/** One frame of every source. `read` fills in where one is and says whether it is tracked. */
export function stepRays(
  input: RayInput, sources: Iterable<XRInputSource>, read: (source: XRInputSource, pose: RayPose) => boolean,
): void {
  for (const target of input.targets) target.hovered = target.armed = null;
  _present.clear();

  for (const source of sources) {
    _present.add(source);
    const tracked = read(source, _pose);
    const aimed = tracked ? aimOf(input, _pose.ray, source) : null;
    const down = isDown(source);
    let press = input.presses.get(source);
    if (!press) {
      // A trigger that is already down when a controller appears was pressed for something else.
      press = { down: down && !isBrief(source), began: null, over: null, from: new Vector3(), dragged: false, taken: false };
      input.presses.set(source, press);
    }
    // A look stays on what the eyes picked when the fingers closed, until the hand really moves: from
    // then on its ray only shakes with the hand.
    const look = source.targetRayMode === 'transient-pointer';
    const over = press.over = look && press.down && !press.dragged ? press.began : aimed;
    if (down && !press.down) {
      press.down = true;
      press.began = over;
      press.from.copy(_pose.hand);
      press.dragged = false;
      press.taken = !!over?.target.solid;
    } else if (!down && press.down) letGo(source, press);
    else if (down) press.dragged ||= tracked && press.from.distanceTo(_pose.hand) > DRAG_M;
    else if ((trigger(source)?.value ?? 0) <= OPEN) press.taken = false;

    if (over && (!press.down || press.began?.target === over.target)) over.target.hovered = over.hit;
    if (press.down && press.began) press.began.target.armed = press.began.hit;
  }

  for (const [source, press] of input.presses) {
    if (_present.has(source)) continue;
    input.presses.delete(source);
    // Letting go is how a brief source leaves. Any other one was lost, and chooses nothing.
    if (press.down && isBrief(source)) letGo(source, press);
  }
}

function dropPresses(input: RayInput): void {
  input.presses.clear();
  for (const target of input.targets) target.hovered = target.armed = null;
}

/** Whether this source's press belongs to a panel, or has just chosen something and is still opening. */
export function pressIsTaken(input: RayInput | undefined, source: XRInputSource): boolean {
  return !!input?.presses.get(source)?.taken;
}

/** Whether this source is pointing at a panel, so that a pinch about to close there is not for the globe. */
export function isOnPanel(input: RayInput | undefined, source: XRInputSource): boolean {
  const press = input?.presses.get(source);
  return !!press && (press.taken || (!press.down && !!press.over?.target.solid));
}

/** Whether this source's press began on something, so that it is not a reach for the sky. */
export function pressIsOnTarget(input: RayInput | undefined, source: XRInputSource): boolean {
  const press = input?.presses.get(source);
  return !!press && (press.taken || (press.down && !!press.began));
}

const _orientation = new Quaternion();

/** Runs the loop. Priority -103: ahead of the locomotion, the panels and the sky, which all ask it. */
export function useRayInput(input: RayInput): void {
  useFrame((state, _delta, frame) => {
    const session = state.gl.xr.getSession?.();
    const space = state.gl.xr.getReferenceSpace?.();
    if (!session || !frame || !space || !hearsInput(session)) {
      dropPresses(input);
      return;
    }
    stepRays(input, session.inputSources, (source, pose) => {
      const aim = frame.getPose(source.targetRaySpace, space)?.transform;
      if (!aim) return false;
      pose.ray.origin.copy(aim.position);
      pose.ray.direction.set(0, 0, -1).applyQuaternion(_orientation.copy(aim.orientation));
      const grip = source.gripSpace && frame.getPose(source.gripSpace, space)?.transform;
      pose.hand.copy((grip || aim).position);
      return true;
    });
  }, -103);
}

/** What the component that draws it can be pointed at, for as long as it is mounted. */
export function useRayTarget(
  input: RayInput | undefined, options: Pick<RayTarget, 'order' | 'solid' | 'aim' | 'select'>,
): RayTarget {
  const latest = useRef(options);
  useLayoutEffect(() => { latest.current = options; });
  const { order, solid } = options;
  const target = useMemo<RayTarget>(() => ({
    order, solid, hovered: null, armed: null,
    aim: (ray, source) => latest.current.aim(ray, source),
    select: (hit) => latest.current.select(hit),
  }), [order, solid]);
  useEffect(() => {
    input?.targets.add(target);
    return () => { input?.targets.delete(target); };
  }, [input, target]);
  return target;
}

const _toPanel = new Matrix4();
const _local = new Ray();
const _at = new Vector2();

/** Whether it is drawn. Neither three.js nor the XR library looks at `visible` when a ray is tested. */
export function isShown(object: Object3D): boolean {
  for (let node: Object3D | null = object; node; node = node.parent) if (!node.visible) return false;
  return true;
}

/** Where a ray meets a flat panel: across from the left and down from the top, 0 to 1. Null when it misses or cannot be seen. */
export function rayOnPanel(ray: Ray, panel: Object3D | null, width: number, height: number): Vector2 | null {
  if (!panel || !isShown(panel)) return null;
  panel.updateWorldMatrix(true, false);
  _local.copy(ray).applyMatrix4(_toPanel.copy(panel.matrixWorld).invert());
  const { origin, direction } = _local;
  const along = -origin.z / direction.z;
  if (!(along > 0) || !Number.isFinite(along)) return null;
  _at.set((origin.x + direction.x * along) / width + 0.5, 0.5 - (origin.y + direction.y * along) / height);
  return _at.x >= 0 && _at.x <= 1 && _at.y >= 0 && _at.y <= 1 ? _at : null;
}

/**
 * Whether a pointer event is news. The XR library sends a click for every short press, and the loop has
 * answered those already. That leaves the mouse, and what the loop cannot read.
 */
export function isOutsideLoop(event: object): boolean {
  const source = (event as { pointerState?: { inputSource?: XRInputSource } }).pointerState?.inputSource;
  return !source || !loopReads(source);
}
