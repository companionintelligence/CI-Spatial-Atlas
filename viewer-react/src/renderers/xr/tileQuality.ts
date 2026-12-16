import { LoadRegionPlugin, SphereRegion } from '3d-tiles-renderer/plugins';
import { WGS84_ELLIPSOID, type TilesRenderer } from '3d-tiles-renderer/three';
import { LinearMipmapLinearFilter, Quaternion, Ray, Vector3, type Camera, type Material, type Texture } from 'three';

/** Preserve mipmaps for the distant horizon and sample along the long axis
 * of oblique roofs and streets. Don't regenerate precompressed mip chains. */
export function filterTileMap(material: Material, supported: number) {
  const map = (material as Material & { map?: Texture | null }).map;
  if (!map || 'isCompressedTexture' in map || map.isRenderTargetTexture) return;
  const anisotropy = Math.max(1, Math.min(4, supported));
  if (map.anisotropy === anisotropy && map.generateMipmaps && map.minFilter === LinearMipmapLinearFilter) return;
  map.anisotropy = anisotropy;
  map.minFilter = LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
}

/** The renderer's own camera frusta still cover both eyes. Add a small
 * higher-resolution region around the head direction, in Earth metres.
 * Region refinement shares the same queues, cache and visible tile credits. */
export class CityDetail extends LoadRegionPlugin {
  readonly focus = new SphereRegion();
  private readonly aim = new Ray();
  private readonly inverse = new Quaternion();
  private readonly hit = new Vector3();
  private fullSince: number | null = null;
  private limited = false;

  updateFocus(
    tiles: TilesRenderer, camera: Camera, eye: Vector3, earthRotation: Quaternion,
    now: number, moving: boolean, baseError: number,
  ) {
    // Keep ancestor coverage through the first visible frame. Once a surface
    // exists the renderer can keep a displayed parent until its visible
    // children are ready, without also downloading offscreen siblings.
    if (tiles.loadAncestors && tiles.visibleTiles.size > 0) {
      tiles.loadAncestors = false;
      tiles.loadSiblings = false;
    }
    // A full cache during a flight is normal. Sustained pressure at rest
    // disables the extra region until navigation resumes, avoiding oscillation.
    if (tiles.lruCache.isFull()) {
      this.fullSince ??= now;
      if (now - this.fullSince > 1000) this.limited = true;
    } else {
      this.fullSince = null;
      if (moving) this.limited = false;
    }
    tiles.errorTarget = moving ? 16 : baseError;
    if (moving || this.limited || tiles.loadAncestors) {
      this.clearRegions();
      return;
    }

    this.aim.origin.copy(eye);
    this.aim.direction.setFromMatrixColumn(camera.matrixWorld, 2).negate()
      .applyQuaternion(this.inverse.copy(earthRotation).invert()).normalize();
    if (!WGS84_ELLIPSOID.intersectRay(this.aim, this.hit)) {
      this.clearRegions();
      return;
    }
    const distance = eye.distanceTo(this.hit);
    if (distance > 14_000) {
      this.clearRegions();
      return;
    }

    tiles.errorTarget = Math.min(baseError, distance < 3200 ? 5 : 6);
    const sphere = this.focus.sphere;
    const radius = Math.min(1900, Math.max(26, distance * 0.30));
    // SphereRegion uses geometric error in metres, not screen pixels.
    const error = Math.max(0.65, distance * 0.003);
    // Keep the selection stable through head jitter. Re-evaluate under
    // deliberate turns, zoom changes and every new arrival.
    if (this.hit.distanceToSquared(sphere.center) > (radius * 0.18) ** 2
        || Math.abs(this.focus.errorTarget - error) > error * 0.1) {
      sphere.center.copy(this.hit);
      sphere.radius = radius;
      this.focus.errorTarget = error;
    }
    this.addRegion(this.focus);
  }
}
