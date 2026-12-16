/** GPX/KML/GeoJSON routes and outlines on the immersive globe. */
import { useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Color, DynamicDrawUsage, InstancedMesh, Matrix4, Quaternion, Vector3 } from 'three';
import type { Story } from '@companion-atlas/story';
import type { AtlasMemory } from '../../model/atlasModel.js';
import { earthToPlayer, geodeticToEarth } from './worldTransform.js';
import { journeyLinks, storyPaths } from './pathData.js';
import type { WorldHandle } from './useGlobeLocomotion.js';

interface Segment { start: Vector3; end: Vector3; normal: Vector3; color: Color; width: number }
const UP = new Vector3(0, 1, 0);
const _a = new Vector3();
const _b = new Vector3();
const _mid = new Vector3();
const _direction = new Vector3();
const _normal = new Vector3();
const _toHead = new Vector3();
const _quaternion = new Quaternion();
const _scale = new Vector3();
const _matrix = new Matrix4();

export function StoryPaths({ story, memories, world }: { story: Story; memories: AtlasMemory[]; world: WorldHandle }) {
  const mesh = useRef<InstancedMesh>(null);
  const recorded = useMemo(() => storyPaths(story), [story]);
  const segments = useMemo<Segment[]>(() => {
    const result: Segment[] = [];
    for (const path of recorded.length ? recorded : journeyLinks(memories)) {
      const color = new Color(path.color);
      const earth = path.points.map((p) => geodeticToEarth(p.lat, p.lon, (p.height ?? 0) + 30, new Vector3()));
      for (let i = 1; i < earth.length + Number(path.closed); i++) {
        if (path.inferred && i % 5 >= 4) continue;
        const start = earth[(i - 1) % earth.length]!;
        const end = earth[i % earth.length]!;
        result.push({ start, end, normal: start.clone().add(end).normalize(), color, width: path.width });
      }
    }
    return result;
  }, [recorded, memories]);

  useLayoutEffect(() => {
    const node = mesh.current;
    if (!node) return;
    node.instanceMatrix.setUsage(DynamicDrawUsage);
    segments.forEach((segment, i) => node.setColorAt(i, segment.color));
    if (node.instanceColor) node.instanceColor.needsUpdate = true;
  }, [segments]);

  useFrame(() => {
    const node = mesh.current;
    if (!node) return;
    const transform = world.transform;
    // Approximate arcs are drawn high above the surface. They belong on
    // the overview, while only real tracks should appear in a city.
    node.visible = recorded.length > 0 || transform.scale < 1 / 800_000;
    if (!node.visible) return;
    for (let i = 0; i < segments.length; i++) {
      const segment = segments[i]!;
      earthToPlayer(transform, segment.start, _a);
      earthToPlayer(transform, segment.end, _b);
      _mid.copy(_a).add(_b).multiplyScalar(0.5);
      _normal.copy(segment.normal).applyQuaternion(transform.quaternion);
      _toHead.copy(world.head).sub(_mid);
      _direction.copy(_b).sub(_a);
      const length = _direction.length();
      if (_normal.dot(_toHead) <= 0 || length < 1e-8) {
        _matrix.makeScale(0, 0, 0);
      } else {
        _quaternion.setFromUnitVectors(UP, _direction.divideScalar(length));
        // A constant angular width stays visible from orbit and remains a
        // narrow trail when the viewer zooms down beside it.
        const radius = Math.min(0.02, Math.max(0.0015, _toHead.length() * 0.002 * Math.min(3, segment.width / 2)));
        _matrix.compose(_mid, _quaternion, _scale.set(radius, length, radius));
      }
      node.setMatrixAt(i, _matrix);
    }
    node.instanceMatrix.needsUpdate = true;
  });

  if (segments.length === 0) return null;
  return (
    <instancedMesh ref={mesh} args={[undefined, undefined, segments.length]} frustumCulled={false} renderOrder={22}>
      <cylinderGeometry args={[1, 1, 1, 6]} />
      <meshBasicMaterial transparent depthTest={false} depthWrite={false} toneMapped={false} />
    </instancedMesh>
  );
}
