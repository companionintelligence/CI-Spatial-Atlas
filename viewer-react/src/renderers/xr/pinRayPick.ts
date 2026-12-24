import { Sphere, Vector3, type InstancedMesh } from 'three';

export interface RayPin<T> {
  value: T;
  position: Vector3;
  visible: boolean;
}

/** Find the visible pin closest to a controller ray, within a small aiming cone. */
export function pinOnRay<T>(
  pins: readonly RayPin<T>[],
  origin: Vector3,
  direction: Vector3,
  halfAngleRad = 0.035,
): T | null {
  const threshold = Math.cos(halfAngleRad);
  let chosen: T | null = null;
  let bestCosine = threshold;
  let bestDistance = Infinity;
  for (const pin of pins) {
    if (!pin.visible) continue;
    const dx = pin.position.x - origin.x;
    const dy = pin.position.y - origin.y;
    const dz = pin.position.z - origin.z;
    const along = dx * direction.x + dy * direction.y + dz * direction.z;
    if (along <= 0) continue;
    const distance = Math.hypot(dx, dy, dz);
    if (distance === 0) continue;
    const cosine = along / distance;
    if (cosine < bestCosine || (cosine === bestCosine && distance >= bestDistance)) continue;
    chosen = pin.value;
    bestCosine = cosine;
    bestDistance = distance;
  }
  return chosen;
}

/**
 * The pins move with the globe on every frame, while three.js measures an instanced mesh once, at its
 * first ray test, and from then on skips it for a mouse or a pinch outside those bounds.
 */
export function boundless(pins: InstancedMesh): void {
  pins.boundingSphere = new Sphere(new Vector3(), Infinity);
}
