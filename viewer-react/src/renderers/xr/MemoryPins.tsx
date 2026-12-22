/**
 * Memory pins on the immersive globe: a marker at the real coordinate, and a
 * readable card for the ones you are looking at.
 *
 * Two things make this different from dropping meshes into the world group.
 *
 * **Pins live in player space, not Earth space.** Their positions are computed
 * from ECEF every frame through the world transform, in float64, and what
 * reaches the GPU is always a few metres from the viewer. Parented under the
 * world group instead, a pin's model-view matrix would carry the full ~6.4e6 m
 * ECEF offset into float32 and the marker would visibly swim once you zoomed in
 * past a few kilometres.
 *
 * **They are sized by angle, not by distance.** A pin is scaled by its distance
 * from the head, so it subtends a constant angle: legible from orbit, and still
 * the same size when you are standing next to it. A fixed world size is either
 * invisible at one end of the zoom range or the size of a country at the other.
 *
 * Pins draw with depth testing off — the same call the Cesium renderer makes
 * with `disableDepthTestDistance` — so terrain never buries them. Correctness
 * comes from an explicit horizon test instead: a pin is drawn only when the
 * viewer is above its tangent plane, which is exactly "on this side of the
 * planet".
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Color, InstancedMesh, Matrix4, Mesh, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import { displayPlaceName } from '../../model/browse.js';
import type { AtlasMemory } from '../../model/atlasModel.js';
import { aboveHorizon } from '../horizon.js';
import { earthToPlayer, playerToEarth, geodeticToEarth, type WorldTransform } from './worldTransform.js';
import { drawLabelCard, labelFontReady, type LabelCard, type LabelContent } from './labelCard.js';
import { paintVisitPhoto, photoLine } from './memoryPhoto.js';
import type { Seat } from './headFrame.js';
import { boundless, pinOnRay, type RayPin } from './pinRayPick.js';
import { isOutsideLoop, loopReads, useRayTarget } from './rayInput.js';
import type { WorldHandle } from './useGlobeLocomotion.js';

const AMBER = new Color('#c5e8dc');
const IVORY = new Color('#e8f2f4');

/** Pin radius as a fraction of its distance from the head (≈1° across). */
const PIN_ANGLE = 0.011;
/** Card height as a fraction of its distance — about 5° tall, comfortably read. */
const CARD_ANGLE = 0.108;
/** The gap between a pin and its card, as a fraction of its distance. */
const CARD_GAP = 0.035;
/**
 * The status and the clock beside the globe, as `GlobeScene` hangs them and as fractions of their
 * distance from the seat: their inner edge, their lower edge, and their middle.
 */
const SIDE_CARDS = { inner: 0.27, bottom: 0.22, middle: 0.36 };

const _p = new Vector3();
const _n = new Vector3();
const _eye = new Vector3();
const _m = new Matrix4();
const _q = new Quaternion();
const _seat = new Vector3();
const _scale = new Vector3();
const _forward = new Vector3();
const _cameraQuat = new Quaternion();
const _screen = new Vector3();

interface PinPoint {
  memory: AtlasMemory;
  earth: Vector3;
  position: Vector3;
  visible: boolean;
}

/** A phone in a cardboard viewer: the pins have to answer the XR library's own ray. */
function hasUnreadInput(session: XRSession): boolean {
  for (const source of session.inputSources) if (!loopReads(source)) return true;
  return false;
}

/** Place a pin in player space; returns its distance from the head, or -1 if it
 *  is over the horizon. */
function locate(t: WorldTransform, head: Vector3, eye: Vector3, point: PinPoint, target: Vector3): number {
  if (!aboveHorizon(eye, point.earth)) return -1;
  earthToPlayer(t, point.earth, target);
  return head.distanceTo(target);
}

/**
 * Choose which memories get a card.
 *
 * Scoring alone is not enough. A real archive is dozens of visits to the same
 * few places, so the highest-scoring memories are usually the same street
 * corner over and over: six cards land on top of each other and none of them
 * can be read. Take them best-first and drop any that would sit within a card's
 * width of one already taken — the standard map-labelling greedy, in angle
 * rather than pixels so it holds at every zoom and in stereo.
 *
 * `directions` are unit vectors from the head to each candidate.
 */
function declutter(
  scores: Map<string, number>,
  directions: Map<string, Vector3>,
  limit: number,
  focusedId: string | null,
): string[] {
  const order = [...scores.keys()].sort((a, b) => scores.get(b)! - scores.get(a)!);
  // The focused memory is the one thing the viewer explicitly asked to see, so
  // it claims its space first and everything else works around it.
  if (focusedId && scores.has(focusedId)) order.unshift(focusedId);

  const taken: Vector3[] = [];
  const chosen: string[] = [];
  // A card is roughly three times wider than it is tall, so the exclusion is
  // sized off its width, not its height.
  const minCos = Math.cos(CARD_ANGLE * 2.6);
  for (const id of order) {
    if (chosen.length >= limit) break;
    if (chosen.includes(id)) continue;
    const dir = directions.get(id);
    if (!dir) continue;
    if (taken.some((other) => other.dot(dir) > minCos)) continue;
    taken.push(dir);
    chosen.push(id);
  }
  return chosen;
}

export interface MemoryPinsProps {
  world: WorldHandle;
  memories: AtlasMemory[];
  focusedId: string | null;
  caption?: string;
  onPick?: (memory: AtlasMemory) => void;
  /** How many cards to show at once. More than a handful is unreadable. */
  maxLabels?: number;
}

export function MemoryPins({ world, memories, focusedId, caption, onPick, maxLabels = 6 }: MemoryPinsProps) {
  const points = useMemo<PinPoint[]>(
    () =>
      memories
        .filter((m) => m.lat != null && m.lon != null)
        .map((m) => ({ memory: m, earth: geodeticToEarth(m.lat!, m.lon!, 0, new Vector3()), position: new Vector3(), visible: false })),
    [memories],
  );
  const rayPins = useMemo<RayPin<AtlasMemory>[]>(
    () => points.map((point) => ({ value: point.memory, position: point.position, visible: false })),
    [points],
  );
  const rayTarget = useRayTarget(world.rays, {
    order: 0,
    // A pin stands on the globe: a pinch on one can still turn it.
    solid: false,
    aim: (ray) => onPick ? pinOnRay(rayPins, ray.origin, ray.direction)?.id ?? null : null,
    select: (id) => {
      const point = points.find((p) => p.memory.id === id);
      if (point) onPick?.(point.memory);
    },
  });

  const dots = useRef<InstancedMesh>(null);
  const [labelled, setLabelled] = useState<string[]>([]);
  const nextRank = useRef(0);
  const scores = useRef<Map<string, number>>(new Map());
  const visible = useRef<Map<string, Vector3>>(new Map());
  // One reusable direction vector per memory: the ranking pass runs four times
  // a second over every pin, and cloning there is a few thousand short-lived
  // Vector3s a second for the GC to sweep up mid-session.
  const bearings = useMemo(() => points.map(() => new Vector3()), [points]);

  useLayoutEffect(() => {
    if (dots.current) boundless(dots.current);
  }, [points]);

  // Colour is set on change rather than per frame: instanceColor uploads the
  // whole buffer, and the only thing that moves is which pin is focused.
  useLayoutEffect(() => {
    const mesh = dots.current;
    if (!mesh) return;
    points.forEach((p, i) => mesh.setColorAt(i, p.memory.id === focusedId ? IVORY : AMBER));
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [points, focusedId]);

  useFrame((state, _delta, frame) => {
    const mesh = dots.current;
    if (!mesh) return;
    // The ray loop finds the pins for every source it can read. Do not test each of them twice.
    const session = state.gl.xr.getSession?.();
    mesh.pointerEvents = session && !hasUnreadInput(session) ? 'none' : 'auto';
    const t = world.transform;
    const head = world.head;
    playerToEarth(t, head, _eye);

    const rank = state.clock.elapsedTime > nextRank.current;
    if (rank) {
      visible.current.clear();
      scores.current.clear();
      const space = state.gl.xr.getReferenceSpace?.();
      const pose = frame && space ? frame.getViewerPose(space) : null;
      const o = pose?.transform.orientation;
      if (o) _forward.set(0, 0, -1).applyQuaternion(_cameraQuat.set(o.x, o.y, o.z, o.w));
      else state.camera.getWorldDirection(_forward);
    }

    for (let i = 0; i < points.length; i++) {
      const point = points[i]!;
      const distance = locate(t, head, _eye, point, _p);
      if (distance >= 0) point.position.copy(_p);
      point.visible = distance >= 0;
      rayPins[i]!.visible = point.visible;
      if (distance < 0) {
        _m.makeScale(0, 0, 0);
      } else {
        // The one that a press would pick stands out.
        const angle = point.memory.id === rayTarget.hovered ? PIN_ANGLE * 1.5 : PIN_ANGLE;
        const size = Math.max(distance * angle, 1e-4);
        _m.compose(_p, _q.identity(), _scale.setScalar(size));
        if (rank) {
          // Score by how close the pin is to where the viewer is looking, so
          // the cards that appear are the ones being looked at.
          const bearing = bearings[i]!.copy(_p).sub(head).normalize();
          const towards = bearing.dot(_forward);
          if (towards > 0.88) {
            scores.current.set(point.memory.id, towards);
            visible.current.set(point.memory.id, bearing);
          }
        }
      }
      mesh.setMatrixAt(i, _m);
    }
    mesh.instanceMatrix.needsUpdate = true;

    if (rank) {
      nextRank.current = state.clock.elapsedTime + 0.25;
      const next = declutter(scores.current, visible.current, maxLabels, focusedId);
      if (next.length !== labelled.length || next.some((id, i) => labelled[i] !== id)) setLabelled(next);
    }
  });

  const pick = onPick
    ? (event: ThreeEvent<MouseEvent>) => {
        const index = event.instanceId;
        if (index == null || !points[index]?.visible || !isOutsideLoop(event)) return;
        event.stopPropagation();
        // A drag that happens to finish over a pin still fires a click; the
        // person was spinning the globe, not choosing this memory.
        if (world.dragged > 6) return;
        onPick(points[index]!.memory);
      }
    : undefined;

  if (points.length === 0) return null;

  return (
    <group>
      <instancedMesh
        ref={dots}
        args={[undefined, undefined, points.length]}
        frustumCulled={false}
        renderOrder={20}
        onClick={pick}
      >
        <sphereGeometry args={[1, 10, 8]} />
        {/* `transparent` is not about opacity here. The raster tiles ship with
            transparent materials, so they render in the transparency pass —
            after every opaque object, whatever its renderOrder. An opaque pin
            is therefore drawn first and then painted over by the ground it is
            standing on. Joining the same pass puts renderOrder back in charge. */}
        <meshBasicMaterial transparent depthTest={false} depthWrite={false} toneMapped={false} />
      </instancedMesh>
      {labelled.map((id) => {
        const point = points.find((p) => p.memory.id === id);
        return point ? (
          <PinLabel key={id} world={world} point={point} focused={id === focusedId}
            caption={id === focusedId ? caption : undefined} />
        ) : null;
      })}
    </group>
  );
}

/** Whether a card over this pin would be behind the status or the clock. Its size is in fractions of its distance. */
export function behindSideCard(seat: Seat, pin: Vector3, width: number, height: number): boolean {
  _seat.copy(pin).sub(seat.position).applyQuaternion(_q.copy(seat.quaternion).invert());
  const depth = -_seat.z;
  const y = _seat.y / depth;
  return depth > 0 && y < SIDE_CARDS.middle && y + CARD_GAP + height > SIDE_CARDS.bottom
    && Math.abs(_seat.x) / depth + width / 2 > SIDE_CARDS.inner;
}

/** What a memory's card says. Its photo comes later than its words. */
export function pinCard(memory: AtlasMemory, focused: boolean, caption?: string, photo?: ImageBitmap): LabelContent {
  const { title, whenDate, whenTime } = memory;
  const place = displayPlaceName(memory.place);
  return {
    title, photo, caption,
    when: [whenDate, memory.timeEstimated ? 'Time estimated' : whenTime].filter(Boolean).join(' · '),
    place: place && place !== title ? place : undefined,
    credit: photo && photoLine(memory),
    accent: focused ? '#e8f2f4' : '#c5e8dc',
  };
}

/**
 * One memory's card. Billboarded to the viewer and floated just above its pin,
 * far enough that the marker stays visible under it.
 */
function PinLabel({ world, point, focused, caption }: {
  world: WorldHandle; point: PinPoint; focused: boolean; caption?: string;
}) {
  const mesh = useRef<Mesh>(null);
  const [label, setLabel] = useState<{ memory: AtlasMemory; focused: boolean; card: LabelCard } | null>(null);
  const memory = point.memory;
  const card = label?.memory === memory && label.focused === focused ? label.card : null;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const made: LabelCard[] = [];
    // Manrope may not have reached the font set yet; drawing before it has
    // bakes the platform fallback into the texture for good.
    void labelFontReady().then(() => {
      if (signal.aborted) return;
      const display = (photo?: ImageBitmap) => {
        const card = drawLabelCard(pinCard(memory, focused, caption, photo));
        made.push(card);
        setLabel({ memory, focused, card });
      };
      display();
      if (focused) void paintVisitPhoto(memory, window.location.origin, signal, display);
    });
    return () => {
      controller.abort();
      for (const card of made) card.texture.dispose();
    };
  }, [memory, focused, caption]);

  useFrame((state, _delta, frame) => {
    const node = mesh.current;
    if (!node || !card) return;
    playerToEarth(world.transform, world.head, _eye);
    const distance = locate(world.transform, world.head, _eye, point, _p);
    node.visible = distance > 0;
    if (distance < 0) return;

    const space = state.gl.xr.getReferenceSpace?.();
    const pose = frame && space ? frame.getViewerPose(space) : null;
    const o = pose?.transform.orientation;
    if (o) _cameraQuat.set(o.x, o.y, o.z, o.w);
    else state.camera.getWorldQuaternion(_cameraQuat);
    node.quaternion.copy(_cameraQuat);
    const immersive = state.gl.xr.isPresenting;
    const height = card.hasPhoto || (focused && caption)
      ? distance * Math.min(immersive ? 0.53 : 0.42, (immersive ? 0.48 : 0.39) / card.aspect)
      : distance * CARD_ANGLE * (immersive ? 1.36 : 1);
    node.scale.set(height * card.aspect, height, 1);
    // Sit the card above the pin along the *screen's* up axis, so it never
    // overlaps the marker whichever way the viewer's head is tilted. A name
    // that the cards beside the globe would cover hangs below its pin. The
    // chosen stop is in the middle, and keeps its place.
    const size = height / distance;
    const below = immersive && !focused && behindSideCard(world.seat, _p, size * card.aspect, size);
    _n.set(0, below ? -1 : 1, 0).applyQuaternion(_cameraQuat);
    node.position.copy(_p).addScaledVector(_n, height * 0.5 + distance * CARD_GAP);
    // On a narrow flat preview the pin can sit at the globe's edge while the
    // card extends off-screen. Keep a selected card inside the visible area;
    // immersive labels keep their true world-space position.
    if (!state.gl.xr.isPresenting && state.size.width < 600) {
      const camera = state.camera as PerspectiveCamera;
      const tangent = Math.tan(camera.fov * Math.PI / 360) * camera.aspect;
      const halfWidthNdc = Math.min(0.9, (height * card.aspect * 0.5) / (distance * tangent));
      _screen.copy(node.position).project(camera);
      const edge = 1 - halfWidthNdc - 0.04;
      const clamped = Math.max(-edge, Math.min(edge, _screen.x));
      node.position.addScaledVector(_n.set(1, 0, 0).applyQuaternion(_cameraQuat), (clamped - _screen.x) * distance * tangent);
    }
  });

  if (!card) return null;
  return (
    <mesh name={card.hasPhoto ? 'memory-photo' : 'memory-label'} ref={mesh} renderOrder={23} frustumCulled={false}>
      <planeGeometry args={[1, 1]} />
      <meshBasicMaterial map={card.texture} transparent depthTest={false} depthWrite={false} toneMapped={false} />
    </mesh>
  );
}
