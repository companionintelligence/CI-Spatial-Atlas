/** GPX/KML/GeoJSON routes and outlines on the immersive globe. */
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Vector3, type Group, type InstancedMesh } from 'three';
import type { Story } from '@companion-atlas/story';
import type { AtlasMemory } from '../../model/atlasModel.js';
import { activeLeg } from '../../story/travel.js';
import { estimatedPosition } from '../../story/travelDisplay.js';
import type { JourneyPlayback } from './journeyPlayback.js';
import { journeyHeight, storyPaths } from './pathData.js';
import { aboveHorizon } from '../horizon.js';
import { earthToPlayer, geodeticToEarth, playerToEarth } from './worldTransform.js';
import { PathInstances } from './pathInstances.js';
import type { WorldHandle } from './useGlobeLocomotion.js';

interface StoryPathsProps {
  story: Story;
  memories: AtlasMemory[];
  world: WorldHandle;
  journey: JourneyPlayback | null;
  instant?: () => number;
}

export function StoryPaths({ story, memories, world, journey, instant }: StoryPathsProps) {
  const mesh = useRef<InstancedMesh>(null);
  const lines = useMemo(() => storyPaths(story, memories, journey?.legs), [story, memories, journey]);
  const paths = useMemo(() => new PathInstances(lines), [lines]);

  useFrame(() => {
    const node = mesh.current;
    if (!node) return;
    // Legacy overview arcs sit high in the sky. Estimated journeys use a
    // local path with ground-level endpoints and remain useful at city scale.
    node.visible = !!journey || !lines[0]?.inferred || world.transform.scale < 1 / 800_000;
    if (node.visible) paths.update(node, world.transform, world.head);
  });

  if (paths.capacity === 0) return null;
  return <>
    {/* All of these materials skip the depth buffer. Render paths (19) behind
        pins (20), then the moving traveler (21–22), then the memory card (23). */}
    <instancedMesh ref={mesh} name="story-paths" args={[undefined, undefined, paths.capacity]} frustumCulled={false} renderOrder={19}>
      <cylinderGeometry args={[1, 1, 1, 6]} />
      <meshBasicMaterial transparent depthTest={false} depthWrite={false} toneMapped={false} />
    </instancedMesh>
    {journey && instant && (lines[0]?.inferred || journey.legs.some((leg) => leg.path)) &&
      <Traveler world={world} journey={journey} instant={instant} />}
  </>;
}

const earth = new Vector3();
const eye = new Vector3();

/** Use the same instant and inferred arc as the clock and line. A gap,
 * hidden connection or stop has no moving point, even during a seek. */
function Traveler({ world, journey, instant }: Pick<StoryPathsProps, 'world'> & {
  journey: JourneyPlayback; instant: () => number;
}) {
  const marker = useRef<Group>(null);
  useFrame(() => {
    const node = marker.current;
    if (!node) return;
    node.visible = false;
    const ms = instant();
    const leg = activeLeg(journey.legs, ms);
    const point = estimatedPosition(leg, ms);
    if (!leg || !point) return;
    const fraction = (ms - leg.startMs) / (leg.endMs - leg.startMs);
    geodeticToEarth(point.lat, point.lon, 30 + journeyHeight(leg, fraction), earth);
    playerToEarth(world.transform, world.head, eye);
    if (!aboveHorizon(eye, earth)) return;
    earthToPlayer(world.transform, earth, node.position);
    node.scale.setScalar(world.head.distanceTo(node.position) * 0.011);
    node.visible = true;
  });

  return <group ref={marker} name="estimated-position" visible={false}>
    <mesh renderOrder={21}>
      <sphereGeometry args={[1.5, 16, 12]} />
      <meshBasicMaterial transparent color="#18273a" depthTest={false} depthWrite={false} toneMapped={false} />
    </mesh>
    <mesh renderOrder={22}>
      <sphereGeometry args={[1, 16, 12]} />
      <meshBasicMaterial transparent color="#74efff" depthTest={false} depthWrite={false} toneMapped={false} />
    </mesh>
  </group>;
}
