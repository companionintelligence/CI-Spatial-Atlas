import { Matrix4, Quaternion, Ray, Raycaster, Vector3, type Intersection, type Object3D } from 'three';
import { WGS84_ELLIPSOID } from '3d-tiles-renderer/three';
import { earthToPlayer, playerToEarth, setScaleAbout, type WorldTransform } from './worldTransform.js';

// Looking straight at an aerial mesh from a few metres away magnifies
// individual texels. Keep the block in view even with the stick held.
const VIEW_RANGE_M = 110;
const CLEARANCE_M = 75;
const CLOSE_SCALE = 1 / 3200;

/** Keep the point under the reticle still, with a gradual approach over
 * the last block. Pulling back and the original globe-scale zoom are unchanged. */
export function zoomAtSurface(
  transform: WorldTransform, head: Vector3, pivot: Vector3, logStep: number, surface?: RooftopSurface,
) {
  let step = logStep;
  if (surface && step > 0) {
    const range = head.distanceTo(pivot) / transform.scale;
    if (range <= VIEW_RANGE_M) return;
    const ease = Math.min(1, 0.2 + (range - VIEW_RANGE_M) / 135);
    step = Math.min(step * ease, Math.log(range / VIEW_RANGE_M), surface.floorLimit(transform, head, pivot));
    if (step <= 0) return;
  }
  setScaleAbout(transform, transform.scale * Math.exp(step), pivot);
}

/** Only the active tiles group is pickable here. Pins, controllers, clouds
 * and the bundled sphere must never become the target of a rooftop zoom. */
export class RooftopSurface {
  private readonly caster = Object.assign(new Raycaster(), { firstHitOnly: true });
  private readonly intersections: Intersection[] = [];
  private readonly inverse = new Matrix4();
  private readonly orientation = new Quaternion();
  private readonly ray = new Ray();
  private readonly sight = new Vector3();
  private readonly eye = new Vector3();
  private readonly normal = new Vector3();
  private readonly floor = new Vector3();
  private readonly down = new Ray();
  private sightTime = -Infinity;
  private floorTime = -Infinity;
  private hasSight = false;
  private hasFloor = false;

  constructor(private readonly group: Object3D) {}

  /** A controller gesture can run one frame ahead of the scene graph.
   * Raycast in the last rendered transform, then return to Earth coordinates. */
  private cast(earthRay: Ray, target: Vector3): boolean {
    const { group, caster, intersections } = this;
    caster.ray.copy(earthRay).applyMatrix4(group.matrixWorld);
    caster.intersectObject(group, false, intersections);
    const hit = intersections[0];
    intersections.length = 0;
    if (!hit || !Number.isFinite(hit.distance)) return false;
    target.copy(hit.point).applyMatrix4(this.inverse.copy(group.matrixWorld).invert());
    const distance = target.distanceTo(earthRay.origin);
    return Number.isFinite(distance) && distance > 0 && distance < 15_000;
  }

  /** Share the same transient hit between the zoom pivot and tile refinement.
   * A small head turn that leaves the selected point in view can reuse it. */
  aim(ray: Ray, now: number, target: Vector3): boolean {
    const current = this.hasSight && ray.distanceSqToPoint(this.sight) <=
      Math.max(0.04, ray.origin.distanceToSquared(this.sight) * 0.0001);
    if (now - this.sightTime >= 90 || (!current && now - this.sightTime >= 32)) {
      this.hasSight = this.cast(ray, this.sight);
      this.sightTime = now;
    } else if (!current) return false;
    if (this.hasSight) target.copy(this.sight);
    return this.hasSight;
  }

  /** The caller has already computed the fallback ellipsoid pivot. */
  pick(transform: WorldTransform, head: Vector3, direction: Vector3, target: Vector3, now: number) {
    if (transform.scale < CLOSE_SCALE) return;
    playerToEarth(transform, head, this.ray.origin);
    this.ray.direction.copy(direction).applyQuaternion(this.orientation.copy(transform.quaternion).invert()).normalize();
    if (this.aim(this.ray, now, this.eye)) earthToPlayer(transform, this.eye, target);
  }

  private setFloorRay(transform: WorldTransform, head: Vector3) {
    playerToEarth(transform, head, this.eye);
    WGS84_ELLIPSOID.getPositionToNormal(this.eye, this.normal);
    this.down.origin.copy(this.eye).addScaledVector(this.normal, 900);
    this.down.direction.copy(this.normal).negate();
  }

  /** An oblique zoom can reach a roof below the eye before reaching the
   * intended building. Stop at that plane instead of pushing down and
   * sliding sideways against keepAbove on every frame of a held zoom. */
  floorLimit(transform: WorldTransform, head: Vector3, pivot: Vector3) {
    if (!this.hasFloor || transform.scale < CLOSE_SCALE) return Infinity;
    this.setFloorRay(transform, head);
    if (this.down.distanceSqToPoint(this.floor) > 4) return Infinity;
    // Scaling around the pivot descends by drop * (1 - exp(-step)).
    const drop = playerToEarth(transform, pivot, this.ray.origin).sub(this.eye).dot(this.down.direction);
    const remaining = this.eye.sub(this.floor).dot(this.normal) - CLEARANCE_M;
    if (drop <= 0 || drop <= remaining) return Infinity;
    return -Math.log1p(-Math.max(0, remaining) / drop);
  }

  /** A more detailed roof can arrive above the earlier coarse model.
   * Check from above so we can recover even if the head is inside a mesh.
   * Limit the correction in player metres so a late tile cannot teleport the view. */
  keepAbove(transform: WorldTransform, head: Vector3, now: number, dt: number) {
    if (transform.scale < CLOSE_SCALE) return;
    this.setFloorRay(transform, head);
    if (now - this.floorTime >= 100) {
      this.hasFloor = this.cast(this.down, this.floor);
      this.floorTime = now;
    }
    // Never reuse a sample after crossing the edge of a roof.
    if (!this.hasFloor || this.down.distanceSqToPoint(this.floor) > 4) return;
    const gap = this.eye.sub(this.floor).dot(this.normal);
    if (gap >= CLEARANCE_M) return;
    const correction = Math.min((CLEARANCE_M - gap) * transform.scale, Math.min(dt, 0.05) * 0.8);
    transform.position.addScaledVector(this.normal.applyQuaternion(transform.quaternion), -correction);
  }
}
