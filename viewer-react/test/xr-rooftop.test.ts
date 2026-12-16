import { describe, expect, it, vi } from 'vitest';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { TilesRenderer, WGS84_ELLIPSOID } from '3d-tiles-renderer/three';
import type { Tile } from '3d-tiles-renderer/core';
import { RooftopSurface, zoomAtSurface } from '../src/renderers/xr/rooftop.js';
import { createWorldTransform, earthToPlayer, playerHeight } from '../src/renderers/xr/worldTransform.js';
import { CityDetail } from '../src/renderers/xr/tileQuality.js';

const polar = WGS84_ELLIPSOID.radius.z;
const head = new Vector3(0, 1.6, 0);
const forward = new Vector3(0, 0, -1);

// A local 200 m tower, in the same ECEF frame as a real rendered tileset.
// The group's raycast delegates to the active model, like TilesGroup.
function tower(height = 420, scale = 0.002) {
  const transform = createWorldTransform();
  transform.scale = scale;
  transform.position.copy(head).addScaledVector(forward, (polar + height) * scale);
  const tile = new Mesh(new BoxGeometry(50, 50, 200), new MeshBasicMaterial());
  tile.position.set(0, 0, polar + 100);
  const group = new Group();
  group.add(tile);
  group.position.copy(transform.position);
  group.scale.setScalar(scale);
  group.updateMatrixWorld(true);
  const raycast = vi.fn<Group['raycast']>((caster, hits) => {
    caster.intersectObject(tile, false, hits);
  });
  group.raycast = raycast;
  return { transform, raycast, surface: new RooftopSurface(group) };
}

describe('XR zoom against the visible city', () => {
  it('selects the roof instead of the ellipsoid and reuses the same hit for small changes', () => {
    const { surface, transform, raycast } = tower();
    const pivot = new Vector3();
    surface.pick(transform, head, forward, pivot, 0);
    expect(pivot.distanceTo(head) / transform.scale).toBeCloseTo(220, 4);
    surface.pick(transform, head, forward, pivot, 20);
    expect(raycast).toHaveBeenCalledTimes(1);
    // The scene may still carry the previous frame's transform.
    zoomAtSurface(transform, head, pivot, Math.log(2), surface);
    surface.pick(transform, head, forward, pivot, 120);
    expect(pivot.distanceTo(head) / transform.scale).toBeCloseTo(110, 4);
    expect(playerHeight(transform, head)).toBeCloseTo(310, 4);
  });

  it('brakes at a usable viewing distance even with stick held and backs off immediately', () => {
    const { surface, transform } = tower(360, 0.005);
    const pivot = new Vector3();
    surface.pick(transform, head, forward, pivot, 0);
    const before = transform.scale;
    zoomAtSurface(transform, head, pivot, 0.1, surface);
    expect(transform.scale).toBeGreaterThan(before);
    expect(transform.scale).toBeLessThan(before * Math.exp(0.1));
    zoomAtSurface(transform, head, pivot, 20, surface);
    expect(playerHeight(transform, head)).toBeCloseTo(310, 4);
    for (let frame = 1; frame <= 72; frame++) {
      surface.pick(transform, head, forward, pivot, frame * 14);
      zoomAtSurface(transform, head, pivot, 2.4 / 72, surface);
      surface.keepAbove(transform, head, frame * 14, 1 / 72);
    }
    expect(playerHeight(transform, head)).toBeCloseTo(310, 4);
    zoomAtSurface(transform, head, pivot, -Math.log(2), surface);
    expect(playerHeight(transform, head)).toBeCloseTo(420, 4);
  });

  it('stops a shallow approach before a nearer roof and avoids sideways drift', () => {
    const { surface, transform } = tower(280, 0.005);
    const pivot = head.clone().add(new Vector3(1, 0, -0.4));
    surface.keepAbove(transform, head, 0, 1 / 72);
    zoomAtSurface(transform, head, pivot, Math.log(2), surface);
    expect(playerHeight(transform, head)).toBeCloseTo(275, 3);
    const stopped = transform.position.clone();
    surface.keepAbove(transform, head, 120, 1 / 72);
    zoomAtSurface(transform, head, pivot, 0.1, surface);
    expect(transform.position.distanceTo(stopped)).toBeLessThan(1e-7);
  });

  it('leaves the ellipsoid fallback in place on a miss and avoids orbital raycasts', () => {
    const { surface, transform, raycast } = tower();
    const pivot = new Vector3(1, 2, 3);
    surface.pick(transform, head, new Vector3(0, 0, 1), pivot, 0);
    expect(pivot.toArray()).toEqual([1, 2, 3]);
    transform.scale = 1e-6;
    surface.pick(transform, head, forward, pivot, 500);
    expect(raycast).toHaveBeenCalledTimes(1);
    zoomAtSurface(transform, head, pivot, Math.log(3));
    expect(transform.scale).toBeCloseTo(3e-6, 12);
  });

  it('raises the view gradually if a late mesh intersects the camera, and releases off the roof', () => {
    const { surface, transform } = tower(197, 0.01);
    surface.keepAbove(transform, head, 0, 1);
    expect(playerHeight(transform, head)).toBeCloseTo(201, 4);
    const outside = head.clone().add(new Vector3(0.6, 0, 0));
    const position = transform.position.clone();
    surface.keepAbove(transform, outside, 20, 0.05);
    expect(transform.position).toEqual(position);
    for (let frame = 1; frame <= 24; frame++) {
      surface.keepAbove(transform, head, frame * 120, 0.05);
    }
    expect(playerHeight(transform, head)).toBeCloseTo(275, 4);
  });

  it('focuses detail on the actual rooftop, keeping the surrounding parent geometry', () => {
    const { surface, transform } = tower();
    const renderer = new TilesRenderer();
    const focus = new CityDetail(surface);
    renderer.registerPlugin(focus);
    renderer.visibleTiles.add({} as never);
    const eye = new Vector3(0, 0, polar + 420);
    focus.updateFocus(renderer, new PerspectiveCamera(), eye, new Quaternion(), 0, false, 8);
    const area = focus.focus.sphere;
    expect(area.center.z).toBeCloseTo(polar + 200, 4);
    expect(earthToPlayer(transform, area.center, new Vector3()).distanceTo(head)).toBeCloseTo(0.44, 4);
    expect(focus.focus.errorTarget).toBe(0);
    expect(area.radius).toBe(56);
    expect(renderer.errorTarget).toBe(6);
    expect(focus.focus.calculateError({ geometricError: 0.01 } as Tile, renderer)).toBeGreaterThan(renderer.errorTarget);
    expect(renderer.loadAncestors).toBe(true);
    expect(renderer.loadSiblings).toBe(true);
    vi.spyOn(renderer.lruCache, 'isFull').mockReturnValue(true);
    for (const time of [200, 1300]) {
      focus.updateFocus(renderer, new PerspectiveCamera(), eye, new Quaternion(), time, false, 8);
    }
    expect(focus.hasRegion(focus.focus)).toBe(true);
    expect(area.radius).toBe(12);
    expect(focus.focus.errorTarget).toBe(0);
    expect(renderer.errorTarget).toBe(8);
  });
});
