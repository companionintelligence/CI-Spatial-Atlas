/** GPX/KML/GeoJSON routes and outlines on the immersive globe. */
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type { InstancedMesh } from 'three';
import type { Story } from '@companion-atlas/story';
import type { AtlasMemory } from '../../model/atlasModel.js';
import { storyPaths } from './pathData.js';
import { PathInstances } from './pathInstances.js';
import type { WorldHandle } from './useGlobeLocomotion.js';

export function StoryPaths({ story, memories, world }: { story: Story; memories: AtlasMemory[]; world: WorldHandle }) {
  const mesh = useRef<InstancedMesh>(null);
  const lines = useMemo(() => storyPaths(story, memories), [story, memories]);
  const paths = useMemo(() => new PathInstances(lines), [lines]);

  useFrame(() => {
    const node = mesh.current;
    if (!node) return;
    // Approximate arcs are drawn high above the surface. They belong on
    // the overview, while only real tracks should appear in a city.
    node.visible = !lines[0]?.inferred || world.transform.scale < 1 / 800_000;
    if (node.visible) paths.update(node, world.transform, world.head);
  });

  if (paths.capacity === 0) return null;
  return (
    <instancedMesh ref={mesh} args={[undefined, undefined, paths.capacity]} frustumCulled={false} renderOrder={22}>
      <cylinderGeometry args={[1, 1, 1, 6]} />
      <meshBasicMaterial transparent depthTest={false} depthWrite={false} toneMapped={false} />
    </instancedMesh>
  );
}
