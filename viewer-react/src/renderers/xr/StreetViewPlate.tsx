/** An explicit Street View control attached to the off hand on Google maps. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Group, Matrix4, Mesh, Quaternion, Raycaster, Vector3 } from 'three';
import type { AtlasMemory } from '../../model/atlasModel.js';
import { streetViewAvailable, streetViewMessage, streetViewPanoramaUrl } from '../../memory/streetview.js';
import { useStreetView } from '../../story/useStreetView.js';
import { cue } from '../../story/sound.js';
import { labelFontReady, type LabelCard } from './labelCard.js';
import { curvedPlateGeometry } from './curvedPlate.js';
import { drawPeekPlate } from './peekPlateTexture.js';
import { peekCredit, peekHand } from './streetViewPeek.js';
import { advancePinTrigger, type PinTriggerState } from './pinRayPick.js';
import type { WorldHandle } from './useGlobeLocomotion.js';

export const PLATE_NAME = 'atlas-street-view-plate';
const PLATE_WIDTH = 0.28;
const HAND_OFFSET = new Vector3(0, -0.115, 0.02);
const PARKED = new Vector3(0.46, 1.24, -0.92);
const UP = new Vector3(0, 1, 0);
const _handPos = new Vector3();
const _handQuat = new Quaternion();
const _offset = new Vector3();
const _look = new Matrix4();
const _ray = new Raycaster();

export interface StreetViewPlateProps {
  world: WorldHandle;
  memories: AtlasMemory[];
  focusedId: string | null;
  googleReady: boolean;
  immersive?: boolean;
  onOpenStreet?: (memory: AtlasMemory) => void;
  hand?: XRHandedness;
}

export function StreetViewPlate({ world, memories, focusedId, googleReady, onOpenStreet, immersive, hand = 'left' }: StreetViewPlateProps) {
  if (!googleReady || !focusedId || (!onOpenStreet && !streetViewAvailable())) return null;
  const memory = memories.find(m => m.id === focusedId);
  if (!memory || !streetViewPanoramaUrl(memory.lat, memory.lon)) return null;
  // Never transfer a request to the next stop or to a fallback globe.
  return <StreetControl key={JSON.stringify([memory.id, memory.lat, memory.lon])}
    memory={memory} immersive={immersive} world={world} hand={hand} onOpenStreet={onOpenStreet} />;
}

function StreetControl({ memory, world, hand, onOpenStreet, immersive }: {
  immersive?: boolean;
  onOpenStreet?: (memory: AtlasMemory) => void;
  memory: AtlasMemory; world: WorldHandle; hand: XRHandedness;
}) {
  const [open, setOpen] = useState(false);
  const { shot, status } = useStreetView(open ? memory : null, { width: 640, height: 400 });
  const [card, setCard] = useState<LabelCard | null>(null);
  const group = useRef<Group>(null);
  const target = useRef<Mesh>(null);
  const handedness = useRef<XRHandedness[]>([]);
  const triggers = useRef(new WeakMap<XRInputSource, PinTriggerState>());
  function toggle() {
    if (onOpenStreet) { onOpenStreet(memory); return; }
    cue(open ? 'return' : 'open');
    setOpen(value => !value);
  }

  // Selecting a pin only reveals the control. No coordinates leave the app
  // for Street View until the wearer deliberately selects that control.
  useEffect(() => {
    let live = true;
    let timer: number | undefined;
    let image: HTMLImageElement | undefined;
    const compose = (photo: HTMLImageElement | null, absence?: string) => {
      if (!live) return;
      window.clearTimeout(timer);
      setCard(drawPeekPlate({
        image: photo, title: memory.title, when: memory.whenDate,
        credit: photo ? peekCredit(shot?.captured) : null,
        absence, action: immersive ? 'Select to enter 360°' : onOpenStreet ? 'Select to exit XR' : open ? 'Select to close' : 'Select to preview',
      }));
    };

    void labelFontReady().then(() => {
      if (!live) return;
      if (!shot) {
        compose(null, immersive ? 'Street View · 360°' : onOpenStreet ? 'Street View in Atlas browser' : !open ? 'Open Street View' : status === 'checking' || status === 'idle'
          ? 'Checking nearby streets…' : streetViewMessage[status]);
        return;
      }
      image = new Image();
      image.crossOrigin = 'anonymous';
      image.referrerPolicy = 'strict-origin';
      image.onload = () => compose(image!);
      image.onerror = () => compose(null, streetViewMessage.unavailable);
      timer = window.setTimeout(() => {
        if (image) image.onload = image.onerror = null;
        compose(null, streetViewMessage.timeout);
      }, 12_000);
      image.src = shot.url;
    });
    return () => {
      live = false;
      window.clearTimeout(timer);
      if (image) image.onload = image.onerror = null;
    };
  }, [memory.title, memory.whenDate, open, status, shot, onOpenStreet, immersive]);

  useEffect(() => () => card?.texture.dispose(), [card]);
  const geometry = useMemo(() => card
    ? curvedPlateGeometry({ width: PLATE_WIDTH, height: PLATE_WIDTH / card.aspect }) : null, [card]);
  useEffect(() => () => geometry?.dispose(), [geometry]);

  useFrame((state, _delta, frame) => {
    const node = group.current;
    if (!node) return;
    node.visible = true;

    // Ride the off hand when there is one. Grip poses and the head are read in
    // the same reference space, so no XR-origin transform is needed here — the
    // same assumption `world.head` already makes.
    let held = false;
    const session = state.gl.xr.getSession?.();
    const space = state.gl.xr.getReferenceSpace?.();
    if (session && frame && space) {
      // `XRInputSourceArray` is iterable but not an Array, so no map/find here.
      const present = handedness.current;
      present.length = 0;
      for (const input of session.inputSources) present.push(input.handedness);
      const wanted = peekHand(present, hand);
      let source: XRInputSource | undefined;
      for (const input of session.inputSources) {
        if (input.handedness !== wanted) continue;
        source = input;
        break;
      }
      const grip = source?.gripSpace ? frame.getPose(source.gripSpace, space) : undefined;
      if (grip) {
        _handPos.set(grip.transform.position.x, grip.transform.position.y, grip.transform.position.z);
        _handQuat.set(
          grip.transform.orientation.x,
          grip.transform.orientation.y,
          grip.transform.orientation.z,
          grip.transform.orientation.w,
        );
        node.position.copy(_handPos).add(_offset.copy(HAND_OFFSET).applyQuaternion(_handQuat));
        held = true;
      }
    }
    if (!held) node.position.copy(PARKED);

    // Turn to face the head rather than inherit the wrist's roll. A plate that
    // rolls with the forearm is unreadable at exactly the moment you lift your
    // hand to read it.
    _look.lookAt(world.head, node.position, UP);
    node.quaternion.setFromRotationMatrix(_look);

    // Give the wrist menu and comfort panel priority. Claim a plate press
    // before sky scrubbing and pin picking, and require release on the plate.
    const mesh = target.current;
    if (!session || !space || !frame || !mesh) return;
    mesh.updateWorldMatrix(true, false);
    for (const input of session.inputSources) {
      const ray = frame.getPose(input.targetRaySpace, space);
      const prior = triggers.current.get(input);
      const button = input.gamepad?.buttons[0];
      const down = !!button && (button.pressed || button.value > 0.6);
      const blocked = world.uiHands.has(input.handedness);
      let hit = false;
      if (ray && !blocked) {
        const { position, orientation } = ray.transform;
        _ray.ray.origin.set(position.x, position.y, position.z);
        _ray.ray.direction.set(0, 0, -1).applyQuaternion(_handQuat.set(
          orientation.x, orientation.y, orientation.z, orientation.w));
        hit = _ray.intersectObject(mesh, false).length > 0;
      }
      if (hit || prior?.armedId) world.uiHands.add(input.handedness);
      // A trigger already down when the control appeared is not a selection.
      const result = advancePinTrigger(prior ?? { held: down, armedId: null }, down, hit ? memory.id : null, blocked);
      triggers.current.set(input, result.state);
      if (result.selectedId) toggle();
    }
  }, -94);

  if (!card || !geometry) return null;
  return (
    <group ref={group} name={PLATE_NAME} userData={{ memoryId: memory.id, status, open }}>
      <mesh ref={target} geometry={geometry} renderOrder={30} frustumCulled={false}
        onClick={event => { event.stopPropagation(); if (world.dragged <= 6) toggle(); }}>
        <meshBasicMaterial map={card.texture} transparent depthTest={false} depthWrite={false} toneMapped={false} />
      </mesh>
    </group>
  );
}
