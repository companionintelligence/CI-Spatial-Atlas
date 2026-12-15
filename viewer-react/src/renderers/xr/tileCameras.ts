import type { Camera } from 'three';

export interface TileCameraRegistry {
  setCamera(camera: Camera): boolean;
  deleteCamera(camera: Camera): boolean;
  setResolution(camera: Camera, width: number, height: number): boolean;
}

type EyeCamera = Camera & { viewport?: { z: number; w: number } };

/**
 * Feed tile selection the cameras that actually draw the frame. R3F's default
 * camera remains at its flat-screen pose inside WebXR; the headset renders
 * through two eye cameras. Updating the tileset once after registering both
 * eyes prevents duplicated requests and makes SSE match the stereo image.
 */
export function syncTileCameras(
  tiles: TileCameraRegistry,
  registered: Set<Camera>,
  flatCamera: Camera,
  xrEyes: readonly EyeCamera[] | null,
  size: { width: number; height: number },
): number {
  const cameras = xrEyes?.length ? xrEyes : [flatCamera];
  for (const prior of registered) {
    if (!cameras.includes(prior)) {
      tiles.deleteCamera(prior);
      registered.delete(prior);
    }
  }
  for (const camera of cameras) {
    if (!registered.has(camera)) {
      tiles.setCamera(camera);
      registered.add(camera);
    }
    camera.updateMatrixWorld();
    const viewport = camera === flatCamera ? null : (camera as EyeCamera).viewport;
    const width = viewport?.z ?? size.width / cameras.length;
    const height = viewport?.w ?? size.height;
    tiles.setResolution(camera, Math.max(1, width), Math.max(1, height));
  }
  return cameras.length;
}
