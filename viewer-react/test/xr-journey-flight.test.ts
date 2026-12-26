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

it('stays at city scale between nearby photos, including across the date line', () => {
  const head = new Vector3(0.4, 1.4, 1);
  const frame = (lon: number, radius = CITY_RADIUS) => framingForMemory(createWorldTransform(), {
    lat: 10, lon, head, forward: new Vector3(0, 0, -1), radius, tilt: CITY_TILT, distance: 1, drop: 0.1,
  });
  const from = frame(179.99);
  const to = frame(-179.99);
  const legs = planJourney(from, to, head, 1.25);
  expect(legs).toHaveLength(1);
  expect(legs[0]!.seconds).toBeLessThan(1.25);
  const target = createWorldTransform();
  for (let t = 0; t < 1.25; t += 0.025) {
    sampleJourney(legs, t, target);
    expect(target.scale).toBeCloseTo(from.scale, 12);
    expect(playerHeight(target, head) * target.scale).toBeGreaterThan(0.5);
  }
  expect(target.position.distanceTo(to.position)).toBeLessThan(1e-10);
  expect(planJourney(from, frame(165), head, 1.25)).toHaveLength(3);
  expect(planJourney(from, frame(179.99, CITY_RADIUS * 2), head, 1.25)).toHaveLength(3);
});

it.each([[37.8, -122.48, -122.12], [45, 179.9, -179.9], [70, 18, 19]])(
  'keeps regional stops in context at latitude %i, and the camera above the ground',
  (lat, lon, next) => {
    const head = new Vector3(0.1, 1.5, 0.2), forward = new Vector3(0, 0, -1);
    const frame = (lon: number, radius: number) => framingForMemory(createWorldTransform(), {
      lat, lon, head, forward, radius, tilt: CITY_TILT, distance: 1, drop: 0.1,
    });
    const ray = new Vector3(0, -0.1, -1);
    const to = frame(next, CITY_RADIUS);
    for (const radius of [CITY_RADIUS, CITY_RADIUS * 2]) {
      const legs = planJourney(frame(lon, radius), to, head, 1.25, ray.clone().normalize());
      expect(legs.length).toBe(3);
      const turn = legs[1]!;
      const turnRadius = turn.from.scale * 6378137;
      expect(turnRadius).toBeGreaterThan(10);
      expect(turn.from.scale).toBeCloseTo(turn.to.scale, 12);
      const travel = turn.from.position.distanceTo(turn.to.position) + turnRadius * turn.from.quaternion.angleTo(turn.to.quaternion);
      expect(travel).toBeLessThan(0.71);
      const target = createWorldTransform();
      const end = legs.reduce((sum, leg) => sum + leg.seconds, 0);
      expect(end).toBeLessThan(5);
      const point = geodeticToEarth(lat, next, 0, new Vector3());
      for (let t = 0; t < end; t += 0.025) {
        sampleJourney(legs, t, target);
        expect(playerHeight(target, head) * target.scale).toBeGreaterThan(0.5);
        if (t > end - legs[2]!.seconds) {
          expect(earthToPlayer(target, point, new Vector3()).distanceTo(head.clone().add(ray))).toBeLessThan(1e-6);
        }
      }
      sampleJourney(legs, end + 0.01, target);
      expect(target.position).toEqual(to.position);
    }
  },
);

it('distinguishes visible parent tiles, a settled view and a stalled feed', () => {
  expect(sceneDetailState(0, 1, false, false, 150)).toBe('loading');
  expect(sceneDetailState(3, 0.4, false, false, 250)).toBe('refining');
  expect(sceneDetailState(3, 1, true, false, 250)).toBe('refining');
  expect(sceneDetailState(3, 1, false, false, 250)).toBe('ready');
  expect(sceneDetailState(0, 0, false, false, 13000)).toBe('limited');
});
