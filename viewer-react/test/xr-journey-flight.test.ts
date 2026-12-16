import { it, expect } from 'vitest';
import { Vector3 } from 'three';
import { CITY_RADIUS, CITY_TILT, planJourney, sampleJourney } from '../src/renderers/xr/journeyFlight.js';
import { framingForMemory } from '../src/renderers/xr/memoryIndex.js';
import { createWorldTransform, earthToPlayer, geodeticToEarth, playerHeight } from '../src/renderers/xr/worldTransform.js';
import { sceneDetailState } from '../src/renderers/xr/tileHealth.js';

it('turns at orbit scale then keeps the selected high-latitude stop still during the descent', () => {
  const head = new Vector3(2, 1.24, 3);
  const forward = new Vector3(1, 0, 0);
  const stop = { lat: 64.13, lon: -21.93 };
  const from = framingForMemory(createWorldTransform(), { lat: -45, lon: 90, head, forward, radius: 1500 });
  const to = framingForMemory(createWorldTransform(), { ...stop, head, forward, radius: CITY_RADIUS, tilt: CITY_TILT, distance: 1, drop: 0.1 });
  const ray = new Vector3(1, -0.1, 0);
  const legs = planJourney(from, to, head, 1, ray.clone().normalize());
  const target = createWorldTransform();
  const end = legs.reduce((t, leg) => t + leg.seconds, 0);
  const point = geodeticToEarth(stop.lat, stop.lon, 0, new Vector3());
  for (let t = 0; t < end; t += 0.02) {
    sampleJourney(legs, t, target);
    expect(playerHeight(target, head) * target.scale).toBeGreaterThan(0.45);
    if (t > end - legs.at(-1)!.seconds) {
      const actual = earthToPlayer(target, point, new Vector3());
      expect(actual.distanceTo(head.clone().add(ray))).toBeLessThan(1e-7);
    }
  }
  expect(sampleJourney(legs, end + 1, target)).toBe(true);
  expect(target.position.distanceTo(to.position)).toBeLessThan(1e-10);
});

it('distinguishes visible parent tiles, a settled view and a stalled feed', () => {
  expect(sceneDetailState(0, 1, false, false, 150)).toBe('loading');
  expect(sceneDetailState(3, 0.4, false, false, 250)).toBe('refining');
  expect(sceneDetailState(3, 1, true, false, 250)).toBe('refining');
  expect(sceneDetailState(3, 1, false, false, 250)).toBe('ready');
  expect(sceneDetailState(0, 0, false, false, 13000)).toBe('limited');
});
