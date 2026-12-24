import { Color, DynamicDrawUsage, type InstancedMesh, Matrix4, Quaternion, Vector3 } from 'three';
import { aboveHorizon } from '../horizon.js';
import type { StoryPath } from './pathData.js';
import { copyWorldTransform, createWorldTransform, earthToPlayer, geodeticToEarth, playerToEarth, type WorldTransform } from './worldTransform.js';

interface Segment { mid: Vector3; direction: Vector3; length: number; color: Color; width: number }
const UP = new Vector3(0, 1, 0);
const _eye = new Vector3();
const _mid = new Vector3();
const _direction = new Vector3();
const _toHead = new Vector3();
const _quaternion = new Quaternion();
const _scale = new Vector3();
const _matrix = new Matrix4();
/** A head is never quite still, and a trail looks the same from a centimetre away. */
const HEAD_MOVED_M = 0.01;

/** Cache the fixed Earth-space geometry. Only the visible prefix of the
 * instance buffer is drawn, in original path order for transparent trails. */
export class PathInstances {
  private readonly segments: Segment[] = [];
  private readonly colors: Color[] = [];
  private readonly previous = createWorldTransform();
  private readonly previousHead = new Vector3();
  private previousMesh?: InstancedMesh;

  constructor(paths: readonly StoryPath[]) {
    for (const path of paths) {
      const color = new Color(path.color);
      const width = 0.002 * Math.min(3, path.width / 2);
      const earth = path.points.map(p => geodeticToEarth(p.lat, p.lon, (p.height ?? 0) + 30, new Vector3()));
      for (let i = 1; i < earth.length + Number(path.closed); i++) {
        if (path.inferred && i % 5 >= 4) continue;
        const start = earth[i - 1]!;
        const end = earth[i % earth.length]!;
        const mid = start.clone().add(end).multiplyScalar(0.5);
        const direction = end.clone().sub(start);
        const length = direction.length();
        if (length > 0) this.segments.push({ mid, direction: direction.divideScalar(length), length, color, width });
      }
    }
  }

  get capacity() { return this.segments.length; }

  update(mesh: InstancedMesh, transform: WorldTransform, head: Vector3) {
    // Head orientation alone does not affect trail positions or widths.
    if (mesh !== this.previousMesh) {
      this.previousMesh = mesh;
      this.colors.length = 0;
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    } else if (this.previous.scale === transform.scale && this.previous.position.equals(transform.position)
        && this.previous.quaternion.equals(transform.quaternion)
        && this.previousHead.distanceTo(head) < HEAD_MOVED_M) {
      return;
    }
    copyWorldTransform(transform, this.previous);
    this.previousHead.copy(head);

    playerToEarth(transform, head, _eye);
    let visible = 0;
    let changedColor = false;
    for (let i = 0; i < this.segments.length; i++) {
      const { mid, direction, length, width, color } = this.segments[i]!;
      const height = length * transform.scale;
      if (height < 1e-8 || !aboveHorizon(_eye, mid)) continue;
      _toHead.subVectors(_eye, mid);
      earthToPlayer(transform, mid, _mid);
      _direction.copy(direction).applyQuaternion(transform.quaternion);
      _quaternion.setFromUnitVectors(UP, _direction);
      // Keep the same angular width from orbit down to a walking route.
      const radius = Math.min(0.02, Math.max(0.0015, _toHead.length() * transform.scale * width));
      _matrix.compose(_mid, _quaternion, _scale.set(radius, height, radius));
      mesh.setMatrixAt(visible, _matrix);
      if (this.colors[visible] !== color) {
        this.colors[visible] = color;
        mesh.setColorAt(visible, color);
        changedColor = true;
      }
      visible++;
    }
    mesh.count = visible;
    if (!visible) return;
    if (changedColor && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.instanceMatrix.clearUpdateRanges();
    mesh.instanceMatrix.addUpdateRange(0, visible * 16);
    mesh.instanceMatrix.needsUpdate = true;
  }
}
