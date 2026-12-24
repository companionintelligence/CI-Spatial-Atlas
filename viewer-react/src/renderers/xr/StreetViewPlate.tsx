/** An explicit Street View control attached to the off hand on Google maps. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Group, Matrix4, Mesh, Quaternion, Vector3 } from 'three';
import type { AtlasMemory } from '../../model/atlasModel.js';
import { streetViewAvailable, streetViewMessage, streetViewPanoramaUrl } from '../../memory/streetview.js';
import { useStreetView } from '../../story/useStreetView.js';
import { cue } from '../../story/sound.js';
import { labelFontReady, type LabelCard } from './labelCard.js';
import { curvedPlateGeometry } from './curvedPlate.js';
import { carriesCard, park, UP } from './headFrame.js';
import { drawPeekPlate } from './peekPlateTexture.js';
import { peekCredit } from './streetViewPeek.js';
import { hearsInput, isOutsideLoop, rayOnPanel, useRayTarget } from './rayInput.js';
import type { WorldHandle } from './useGlobeLocomotion.js';

export const PLATE_NAME = 'atlas-street-view-plate';
const PLATE_WIDTH = 0.28;
const HAND_OFFSET = new Vector3(0, -0.115, 0.02);
/** Right of the globe and low, across from the list, when no hand carries it. */
const PARKED = new Vector3(0.7, -0.34, -0.87);
/** Where a flat window shows it. */
const IN_WINDOW = new Vector3(0.46, 1.24, -0.92);
const _hand = new Quaternion();
const _offset = new Vector3();
const _look = new Matrix4();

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
  const face = useRef<Mesh>(null);
  function toggle() {
    if (onOpenStreet) { onOpenStreet(memory); return; }
    cue(open ? 'return' : 'open');
    setOpen(value => !value);
  }
  useRayTarget(world.rays, {
    order: 20,
    solid: true,
    // It bows by less than a pointing hand shakes, so a flat face will do.
    aim: ray => card && rayOnPanel(ray, face.current, PLATE_WIDTH, PLATE_WIDTH / card.aspect) ? memory.id : null,
    select: toggle,
  });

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

    // Grip poses and the head are read in the same reference space, so no
    // XR-origin transform is needed here: the same assumption `world.head`
    // already makes.
    const session = state.gl.xr.getSession?.();
    // As for the list: a system menu takes the hands away, and it stays where it was.
    if (session && !hearsInput(session)) return;
    const space = state.gl.xr.getReferenceSpace?.();
    if (session && frame && space && carriesCard(session, frame, space, hand, node.position, _hand)) {
      node.position.add(_offset.copy(HAND_OFFSET).applyQuaternion(_hand));
      node.scale.setScalar(1);
    } else if (session) park(node, PARKED, world.seat, world.head);
    else node.position.copy(IN_WINDOW);

    // Turn to face the head rather than inherit the wrist's roll. A plate that
    // rolls with the forearm is unreadable at exactly the moment you lift your
    // hand to read it.
    _look.lookAt(world.head, node.position, UP);
    node.quaternion.setFromRotationMatrix(_look);
  }, -94);

  if (!card || !geometry) return null;
  return (
    <group ref={group} name={PLATE_NAME} userData={{ memoryId: memory.id, status, open }}>
      <mesh ref={face} geometry={geometry} renderOrder={30} frustumCulled={false}
        onClick={event => { event.stopPropagation(); if (world.dragged <= 6 && isOutsideLoop(event)) toggle(); }}>
        <meshBasicMaterial map={card.texture} transparent depthTest={false} depthWrite={false} toneMapped={false} />
      </mesh>
    </group>
  );
}
