import { readFileSync } from 'node:fs';
import { XRControllerLayoutLoader, updateXRControllerGamepadState } from '@pmndrs/xr/internals';
import { afterEach, expect, it, vi } from 'vitest';
import { localInputs } from '../src/renderers/xr/localInputs.js';

afterEach(() => vi.unstubAllGlobals());

it('loads Atlas controls from the map server even for an unknown XR device without CDN models', async () => {
  const requests: string[] = [];
  const origin = 'https://my-server.test';
  vi.stubGlobal('fetch', async (url: string) => {
    requests.push(url);
    const resource = new URL(url);
    expect(resource.origin).toBe(origin);
    return new Response(readFileSync(new URL('../public' + resource.pathname, import.meta.url)));
  });
  const options = localInputs(origin + '/?renderer=xr');
  expect(options.controller.model).toBe(false);
  expect(options.hand.model).toBe(false);
  const loader = new XRControllerLayoutLoader(options);
  const gamepad = { buttons: [{ pressed: true, value: 1 }], axes: [0, 0, 0.5, -0.75] };
  for (const side of ['left', 'right', 'none'] as const) {
    const layout = await loader.load(['unknown-device'], side);
    const state = {};
    updateXRControllerGamepadState(state, { gamepad } as XRInputSource, layout);
    expect(state).toMatchObject({ 'xr-standard-trigger': { state: 'pressed' } });
    if (side !== 'none') expect(state).toMatchObject({ 'xr-standard-thumbstick': { xAxis: 0.5, yAxis: -0.75 } });
  }
  expect(requests).toEqual([origin + '/xr/profilesList.json', origin + '/xr/atlas-local.json']);
});
