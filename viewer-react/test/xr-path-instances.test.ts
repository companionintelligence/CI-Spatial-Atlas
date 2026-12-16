import { describe, expect, it } from 'vitest';
import { Color, InstancedMesh, Matrix4, Vector3 } from 'three';
import type { StoryPath } from '../src/renderers/xr/pathData.js';
import { PathInstances } from '../src/renderers/xr/pathInstances.js';
import { createWorldTransform, earthToPlayer, geodeticToEarth } from '../src/renderers/xr/worldTransform.js';

function line(lon: number, color: string, span = 1): StoryPath {
  return {
    id: color, title: color, color, width: 3, closed: false,
    points: [{ lat: 0, lon: lon - span }, { lat: 0, lon: lon + span }],
  };
}

function setup(...routes: StoryPath[]) {
  const paths = new PathInstances(routes);
  const mesh = new InstancedMesh(undefined, undefined, paths.capacity);
  const transform = createWorldTransform();
  transform.position.set(0, 0, 0);
  const head = new Vector3(2, 0, 0);
  return { paths, mesh, transform, head };
}

describe('XR trail instance updates', () => {
  it('compacts the visible prefix and preserves path colors when the globe turns', () => {
    const { paths, mesh, transform, head } = setup(line(180, '#00f'), line(0, '#f00'), line(20, '#0f0'));
    paths.update(mesh, transform, head);
    expect(mesh.count).toBe(2);
    expect(mesh.instanceMatrix.updateRanges).toEqual([{ start: 0, count: 32 }]);
    const color = new Color();
    mesh.getColorAt(0, color);
    expect(color.getHexString()).toBe('ff0000');
    mesh.getColorAt(1, color);
    expect(color.getHexString()).toBe('00ff00');

    transform.quaternion.setFromAxisAngle(new Vector3(0, 0, 1), Math.PI);
    paths.update(mesh, transform, head);
    expect(mesh.count).toBe(1);
    expect(mesh.instanceMatrix.updateRanges).toEqual([{ start: 0, count: 16 }]);
    mesh.getColorAt(0, color);
    expect(color.getHexString()).toBe('0000ff');
  });

  it('avoids uploads while still or hidden and resumes after changes to head, position, scale or mesh', () => {
    const { paths, mesh, transform, head } = setup(line(0, '#fff'));
    paths.update(mesh, transform, head);
    const matrixVersion = mesh.instanceMatrix.version;
    const colorVersion = mesh.instanceColor!.version;
    paths.update(mesh, transform, head);
    expect(mesh.instanceMatrix.version).toBe(matrixVersion);
    head.x = -2;
    paths.update(mesh, transform, head);
    expect(mesh.count).toBe(0);
    expect(mesh.instanceMatrix.version).toBe(matrixVersion);
    transform.position.x = -4;
    paths.update(mesh, transform, head);
    expect(mesh.count).toBe(1);
    expect(mesh.instanceMatrix.version).toBe(matrixVersion + 1);
    transform.scale *= 2;
    paths.update(mesh, transform, head);
    expect(mesh.instanceMatrix.version).toBe(matrixVersion + 2);
    expect(mesh.instanceColor!.version).toBe(colorVersion);
    const replacement = new InstancedMesh(undefined, undefined, paths.capacity);
    paths.update(replacement, transform, head);
    expect(replacement.instanceMatrix.version).toBe(1);
    expect(replacement.instanceColor!.version).toBe(1);
  });

  it.each([1e-7, 1])('keeps the original endpoints and angular radius at scale %g', scale => {
    const span = scale === 1 ? 0.00001 : 1;
    const { paths, mesh, transform, head } = setup(line(0, '#eef', span));
    transform.scale = scale;
    transform.quaternion.setFromAxisAngle(new Vector3(1, 0, 0), 0.8);
    if (scale === 1) transform.position.x = -geodeticToEarth(0, 0, 30, new Vector3()).x;
    paths.update(mesh, transform, head);
    expect(mesh.count).toBe(1);
    const matrix = new Matrix4();
    mesh.getMatrixAt(0, matrix);
    for (const sign of [-1, 1]) {
      const endpoint = geodeticToEarth(0, span * sign, 30, new Vector3());
      earthToPlayer(transform, endpoint, endpoint);
      const rendered = new Vector3(0, sign * 0.5, 0).applyMatrix4(matrix);
      expect(rendered.distanceTo(endpoint)).toBeLessThan(1e-6);
    }
    const midpoint = new Vector3().setFromMatrixPosition(matrix);
    const radius = new Vector3().setFromMatrixColumn(matrix, 0).length();
    expect(radius).toBeCloseTo(head.distanceTo(midpoint) * 0.003, 7);
  });

  it('preserves closing edges and inferred gaps and discards duplicate points', () => {
    const points = [0, 1, 2, 3, 4, 5].map(lon => ({ lat: 0, lon }));
    const route = { ...line(0, '#fff'), points };
    expect(new PathInstances([{ ...route, closed: true }]).capacity).toBe(6);
    expect(new PathInstances([{ ...route, inferred: true }]).capacity).toBe(4);
    expect(new PathInstances([line(0, '#fff', 0)]).capacity).toBe(0);
  });
});
