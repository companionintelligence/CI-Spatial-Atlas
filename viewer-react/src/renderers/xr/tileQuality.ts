import { LoadRegionPlugin, SphereRegion } from '3d-tiles-renderer/plugins';
import { WGS84_ELLIPSOID, type TilesRenderer } from '3d-tiles-renderer/three';
import { LinearMipmapLinearFilter, Quaternion, Ray, Vector3, type Camera, type Material, type Texture } from 'three';
import type { RooftopSurface } from './rooftop.js';

/** Keep the low-memory headset budget when the browser hides device RAM.
 * High-memory devices have space to retain more parents while roofs refine. */
export function photoTileBudget(memoryGiB?: number) {
  const roomy = Number.isFinite(memoryGiB) && (memoryGiB ?? 0) >= 8;
  return {
    maxBytes: (roomy ? 224 : 160) * 1024 * 1024,
    maxTiles: roomy ? 512 : 320,
    maxAnisotropy: roomy ? 8 : 4,
  };
}

/** Preserve mipmaps for the distant horizon and sample along the long axis
 * of oblique roofs and streets. Don't regenerate precompressed mip chains. */
export function filterTileMap(material: Material, supported: number, limit = 4) {
  const map = (material as Material & { map?: Texture | null }).map;
  if (!map || 'isCompressedTexture' in map || map.isRenderTargetTexture) return;
  const anisotropy = Math.max(1, Math.min(limit, supported));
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
  private retryAfter = Infinity;
  private compact = false;

  constructor(private readonly surface?: Pick<RooftopSurface, 'aim'>) {
    super();
  }

  updateFocus(
    tiles: TilesRenderer, camera: Camera, eye: Vector3, earthRotation: Quaternion,
    now: number, moving: boolean, baseError: number,
  ) {
    // Preserve parent and sibling coverage as the view tilts. A single frame
    // without a visible parent can expose sky between concentric detail levels.
    // After cache pressure, try a smaller area once the queue has been
    // quiet for several seconds. Never repeatedly refetch it at rest.
    if (tiles.lruCache.isFull()) {
      this.fullSince ??= now;
      if (now - this.fullSince > 1000) {
        this.limited = true;
        this.retryAfter = now + 3500;
      }
    } else {
      this.fullSince = null;
      if (moving) {
        this.limited = false;
        this.compact = false;
      } else if (this.limited && !this.compact && now >= this.retryAfter) {
        this.limited = false;
        this.compact = true;
      }
    }
    tiles.errorTarget = moving ? 16 : baseError;
    if (moving || !tiles.visibleTiles.size) {
      this.clearRegions();
      return;
    }

    this.aim.origin.copy(eye);
    this.aim.direction.setFromMatrixColumn(camera.matrixWorld, 2).negate()
      .applyQuaternion(this.inverse.copy(earthRotation).invert()).normalize();
    const ground = WGS84_ELLIPSOID.intersectRay(this.aim, this.hit);
    // A steep sightline can hit a rooftop or façade far ahead of the
    // ellipsoid. Refine the actual surface the zoom gesture will hold.
    const nearby = (ground && eye.distanceToSquared(ground) < 4000 ** 2)
      || WGS84_ELLIPSOID.getPositionElevation(eye) < 3200;
    const mesh = nearby && this.surface?.aim(this.aim, now, this.hit);
    if (!ground && !mesh) {
      this.clearRegions();
      return;
    }
    const distance = eye.distanceTo(this.hit);
    const inspecting = mesh && distance <= 350;
    if (distance > 14_000 || (this.limited && !inspecting)) {
      this.clearRegions();
      return;
    }

    // A zero geometric error target asks for the finest available children
    // only at a confirmed mesh hit. Under pressure narrow that region to a
    // single roof and let both eyes use the regular tolerance elsewhere.
    const close = distance < 3200;
    const constrained = this.compact || this.limited;
    tiles.errorTarget = Math.min(baseError, constrained || (close && !inspecting) ? 8 : 6);
    const sphere = this.focus.sphere;
    const width = this.compact ? 0.085 : close ? 0.16 : 0.22;
    const radius = inspecting
      ? constrained ? 12 : Math.min(56, Math.max(28, distance * 0.26))
      : Math.min(1400, Math.max(14, distance * width));
    const error = inspecting ? 0 : Math.max(0.3, distance * (close && !this.compact ? 0.0015 : 0.0035));
    // Keep the selection stable through head jitter. Re-evaluate under
    // deliberate turns, zoom changes and every new arrival.
    if (this.hit.distanceToSquared(sphere.center) > (radius * 0.18) ** 2
        || Math.abs(this.focus.errorTarget - error) > error * 0.1
        || Math.abs(sphere.radius - radius) > radius * 0.1) {
      sphere.center.copy(this.hit);
      sphere.radius = radius;
      this.focus.errorTarget = error;
    }
    this.addRegion(this.focus);
  }
}
