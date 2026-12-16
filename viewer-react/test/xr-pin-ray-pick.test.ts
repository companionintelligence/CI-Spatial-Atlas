import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { pinOnRay } from '../src/renderers/xr/pinRayPick.js';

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
