/**
 * What Atlas says in VR when there is no globe to look at yet: the wait for the story, and what can
 * be done when there is none. A page around the canvas cannot be seen from inside a session.
 */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useXR } from '@react-three/xr';
import { Quaternion, type Group } from 'three';
import { ActionCard, type CardAction } from './ActionCard.js';
import { facing, UP } from './headFrame.js';
import { createRayInput, useRayInput } from './rayInput.js';
import { leaveView } from './sessionMode.js';

export interface StatusCardProps {
  heading: string;
  lines: string[];
  actions?: CardAction[];
}

const _orientation = new Quaternion();

export function StatusCard({ heading, lines, actions }: StatusCardProps) {
  const place = useRef<Group>(null);
  /** The session it has been put in front of the person in: null is the page, undefined is nowhere yet. */
  const placedIn = useRef<XRSession | null>();
  const rays = useMemo(createRayInput, []);
  useRayInput(rays);

  // The headset's own recentre button brings it back in front of the person.
  const space = useXR((state) => state.originReferenceSpace);
  useEffect(() => {
    const again = () => { placedIn.current = undefined; };
    space?.addEventListener('reset', again);
    return () => space?.removeEventListener('reset', again);
  }, [space]);

  useFrame((state, _delta, frame) => {
    const node = place.current;
    const session = state.gl.xr.getSession?.() ?? null;
    if (!node || placedIn.current === session) return;
    if (session) {
      const base = state.gl.xr.getReferenceSpace?.();
      const head = frame && base ? frame.getViewerPose(base)?.transform : undefined;
      if (!head) return;
      node.position.copy(head.position);
      node.quaternion.setFromAxisAngle(UP, facing(_orientation.copy(head.orientation)));
    } else {
      node.position.copy(state.camera.position);
      node.quaternion.identity();
    }
    placedIn.current = session;
  }, -104);

  // Whatever it says, leaving is one of the choices. On the page there is nothing to leave.
  const session = useXR((state) => state.session);
  const exit = { label: 'Exit Atlas', run: () => void leaveView(session, true) };

  return (
    <group ref={place}>
      {/* For the controllers. The globe brings its own light. */}
      <hemisphereLight groundColor="#33454f" intensity={3} />
      <group position={[0, -0.05, -1.2]}>
        <ActionCard heading={heading} lines={lines} actions={session && actions ? [...actions, exit] : actions}
          rays={rays} order={50} renderOrder={30} />
      </group>
    </group>
  );
}
