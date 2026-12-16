import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { advancePinTrigger, pinOnRay } from '../src/renderers/xr/pinRayPick.js';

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

  it('selects on release only if the ray still targets the same pin', () => {
    const empty = { held: false, armedId: null };
    const press = advancePinTrigger(empty, true, 'reykjavik', false);
    expect(press.selectedId).toBeNull();
    expect(advancePinTrigger(press.state, false, 'reykjavik', false).selectedId).toBe('reykjavik');
    expect(advancePinTrigger(press.state, false, 'tokyo', false).selectedId).toBeNull();
    expect(advancePinTrigger(press.state, false, null, false).selectedId).toBeNull();
  });

  it('does not steal a trigger press used by the wrist or comfort panel', () => {
    const empty = { held: false, armedId: null };
    const uiPress = advancePinTrigger(empty, true, 'reykjavik', true);
    expect(advancePinTrigger(uiPress.state, false, 'reykjavik', false).selectedId).toBeNull();
    const pinPress = advancePinTrigger(empty, true, 'reykjavik', false);
    expect(advancePinTrigger(pinPress.state, false, 'reykjavik', true).selectedId).toBeNull();
  });
});
