import { describe, expect, it, vi } from 'vitest';
import { TilesRenderer, WGS84_ELLIPSOID } from '3d-tiles-renderer/three';
import { CompressedTexture, LinearFilter, LinearMipmapLinearFilter, MeshBasicMaterial,
  PerspectiveCamera, Quaternion, Texture, Vector3 } from 'three';
import { CityDetail, filterTileMap, photoTileBudget } from '../src/renderers/xr/tileQuality.js';

function city() {
  const renderer = new TilesRenderer();
  const detail = new CityDetail();
  renderer.registerPlugin(detail);
  const camera = new PerspectiveCamera();
  const rotation = new Quaternion();
  const eye = new Vector3();
  const update = (height: number, now = 0, moving = false) => {
    eye.set(0, 0, WGS84_ELLIPSOID.radius.z + height);
    camera.updateMatrixWorld();
    detail.updateFocus(renderer, camera, eye, rotation, now, moving, 8);
  };
  renderer.visibleTiles.add({} as never);
  return { renderer, detail, camera, rotation, update };
}

describe('XR city quality', () => {
  it('uses existing eyes and cache, refining only the center on arrival', () => {
    const {renderer, detail, update} = city();
    const bytes = renderer.lruCache.maxBytesSize;
    const jobs = renderer.downloadQueue.maxJobs;
    update(8000);
    expect(renderer.loadAncestors).toBe(true);
    expect(renderer.loadSiblings).toBe(true);
    expect(renderer.errorTarget).toBe(6);
    expect(detail.hasRegion(detail.focus)).toBe(true);
    expect(detail.focus.sphere.radius).toBe(1400);
    expect(detail.focus.errorTarget).toBeCloseTo(28);
    update(13000);
    expect(detail.focus.errorTarget).toBeCloseTo(45.5);
    update(1000);
    expect(renderer.errorTarget).toBe(8);
    expect(detail.focus.sphere.radius).toBeCloseTo(160);
    expect(detail.focus.errorTarget).toBeCloseTo(1.5);
    expect(renderer.lruCache.maxBytesSize).toBe(bytes);
    expect(renderer.downloadQueue.maxJobs).toBe(jobs);
    expect(renderer.cameras.length).toBe(0);
  });

  it('keeps first-load coverage and ignores fast travel, orbit and the sky', () => {
    const {renderer, detail, camera, update} = city();
    renderer.visibleTiles.clear();
    update(1000);
    expect(renderer.loadAncestors).toBe(true);
    expect(detail.hasRegion(detail.focus)).toBe(false);
    renderer.visibleTiles.add({} as never);
    update(1000, 1, true);
    expect(renderer.errorTarget).toBe(16);
    expect(detail.hasRegion(detail.focus)).toBe(false);
    update(20000);
    expect(detail.hasRegion(detail.focus)).toBe(false);
    update(900);
    expect(detail.hasRegion(detail.focus)).toBe(true);
    camera.rotation.y = Math.PI;
    update(900);
    expect(detail.hasRegion(detail.focus)).toBe(false);
    expect(renderer.errorTarget).toBe(8);
    expect(renderer.loadAncestors).toBe(true);
    expect(renderer.loadSiblings).toBe(true);
  });

  it('keeps a stable region through small movements and tracks rotated Earth', () => {
    const {detail, camera, rotation, update} = city();
    update(1200);
    const anchor = detail.focus.sphere.center.clone();
    camera.rotation.x = 0.02;
    update(1200);
    expect(detail.focus.sphere.center.equals(anchor)).toBe(true);
    camera.rotation.x = 0.18;
    update(1200);
    expect(detail.focus.sphere.center.distanceTo(anchor)).toBeGreaterThan(100);
    rotation.copy(camera.quaternion);
    update(1200);
    expect(detail.focus.sphere.center.distanceTo(anchor)).toBeLessThan(0.1);
  });

  it('backs off for persistent pressure without repeatedly refetching at rest', () => {
    const {renderer, detail, update} = city();
    const full = vi.spyOn(renderer.lruCache, 'isFull').mockReturnValue(true);
    update(1000, 0);
    update(1000, 700);
    expect(detail.hasRegion(detail.focus)).toBe(true);
    update(1000, 1100);
    full.mockReturnValue(false);
    update(1000, 1500);
    expect(detail.hasRegion(detail.focus)).toBe(false);
    expect(renderer.errorTarget).toBe(8);
    update(1000, 1800, true);
    update(1000, 2300);
    expect(detail.hasRegion(detail.focus)).toBe(true);
  });

  it('tries one smaller region after pressure clears and does not oscillate at rest', () => {
    const {renderer, detail, update} = city();
    const full = vi.spyOn(renderer.lruCache, 'isFull').mockReturnValue(true);
    update(1000, 0);
    update(1000, 1200);
    full.mockReturnValue(false);
    update(1000, 4900);
    expect(detail.hasRegion(detail.focus)).toBe(true);
    expect(detail.focus.sphere.radius).toBeCloseTo(85);
    full.mockReturnValue(true);
    update(1000, 5000);
    update(1000, 6200);
    full.mockReturnValue(false);
    update(1000, 16000);
    expect(detail.hasRegion(detail.focus)).toBe(false);
  });

  it('bounds memory and sampling on unknown, low and high-memory devices', () => {
    const small = { maxBytes: 160 * 1024 ** 2, maxTiles: 320, maxAnisotropy: 4 };
    expect(photoTileBudget()).toEqual(small);
    expect(photoTileBudget(4)).toEqual(small);
    expect(photoTileBudget(NaN)).toEqual(small);
    expect(photoTileBudget(8)).toEqual({ maxBytes: 224 * 1024 ** 2, maxTiles: 512, maxAnisotropy: 8 });
    expect(photoTileBudget(128)).toEqual(photoTileBudget(8));
  });

  it('honors texture limits, does not re-upload a shared material or rewrite compressed maps', () => {
    const map = new Texture();
    map.generateMipmaps = false;
    map.minFilter = LinearFilter;
    const material = new MeshBasicMaterial({map});
    filterTileMap(material, 16);
    expect(map.generateMipmaps).toBe(true);
    expect(map.minFilter).toBe(LinearMipmapLinearFilter);
    expect(map.anisotropy).toBe(4);
    const version = map.version;
    filterTileMap(material, 16);
    expect(map.version).toBe(version);
    filterTileMap(material, 2);
    expect(map.anisotropy).toBe(2);
    const compressed = new CompressedTexture();
    filterTileMap(new MeshBasicMaterial({map:compressed}), 4);
    expect(compressed.generateMipmaps).toBe(false);
    expect(compressed.version).toBe(0);
  });
});
