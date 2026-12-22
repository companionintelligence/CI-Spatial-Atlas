import { describe, expect, it } from 'vitest';
import { InstancedMesh, Matrix4, MeshBasicMaterial, Raycaster, SphereGeometry, Vector3, type Intersection } from 'three';
import { boundless, pinOnRay } from '../src/renderers/xr/pinRayPick.js';

const origin = new Vector3(0, 0, 0);
const forward = new Vector3(0, 0, -1);
const pin = (value: string, x: number, z: number, visible = true) =>
  ({ value, position: new Vector3(x, 0, z), visible });

describe('XR controller pin selection', () => {
  it('chooses the closest aimed visible pin while ignoring the far side', () => {
    const pins = [pin('hidden', 0, -1, false), pin('off-axis', 0.2, -1), pin('near', 0.01, -1), pin('behind', 0, 1)];
    expect(pinOnRay(pins, origin, forward)).toBe('near');
  });

  it('rejects a miss rather than selecting a nearby unrelated memory', () => {
    expect(pinOnRay([pin('off-axis', 0.1, -1)], origin, forward)).toBeNull();
    expect(pinOnRay([pin('behind', 0, 1)], origin, forward)).toBeNull();
  });
});

describe('pins that have moved with the globe', () => {
  const ray = (mesh: InstancedMesh, x: number) => {
    const hits: Intersection[] = [];
    mesh.raycast(new Raycaster(new Vector3(x, 0, 5), new Vector3(0, 0, -1)), hits);
    return hits.map((hit) => hit.instanceId);
  };
  const place = (mesh: InstancedMesh, x: number) => mesh.setMatrixAt(0, new Matrix4().makeTranslation(x, 0, 0));

  it('still answer the mouse and a pinch', () => {
    const pins = new InstancedMesh(new SphereGeometry(0.1), new MeshBasicMaterial(), 1);
    boundless(pins);
    place(pins, 0);
    expect(ray(pins, 0)).toContain(0);
    place(pins, 40);
    expect(ray(pins, 40)).toContain(0);
    expect(ray(pins, 0)).toEqual([]);
  });
});
