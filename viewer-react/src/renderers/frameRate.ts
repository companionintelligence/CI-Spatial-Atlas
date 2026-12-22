import * as Cesium from 'cesium';

const STILL_AFTER_MS = 3_000;
const STILL_FPS = 30;

/** Tiles arrive a few milliseconds of work per frame, so fewer frames would load them slower. */
function loading({ globe, primitives }: Cesium.Scene): boolean {
  if (globe.show && !globe.tilesLoaded) return true;
  for (let i = 0; i < primitives.length; i++) {
    const item = primitives.get(i);
    if (item instanceof Cesium.Cesium3DTileset && item.show && !item.tilesLoaded) return true;
  }
  return false;
}

/**
 * Spare the battery: draw 30 times a second once the map has stood still for a while.
 *
 * Each drawn frame looks for movement, so a flight or a story that starts by itself is
 * back at full speed one frame later. A touch, the wheel and a key do not wait for that.
 */
export function restWhenStill(viewer: Cesium.Viewer): () => void {
  const { scene, camera, clock } = viewer;
  const page = scene.canvas.ownerDocument;
  const seen = { view: new Cesium.Matrix4(), time: new Cesium.JulianDate() };
  let movedAt = performance.now();

  const draw = (fps?: number) => {
    // Without a target Cesium draws on every frame of the screen. Its types leave that out.
    if (viewer.targetFrameRate !== fps) viewer.targetFrameRate = fps as number;
  };
  const wake = () => {
    movedAt = performance.now();
    draw();
  };
  const moved = () => {
    const same = Cesium.Matrix4.equals(camera.viewMatrix, seen.view)
      && Cesium.JulianDate.equals(clock.currentTime, seen.time);
    Cesium.Matrix4.clone(camera.viewMatrix, seen.view);
    Cesium.JulianDate.clone(clock.currentTime, seen.time);
    return !same;
  };

  const stopWatching = scene.postRender.addEventListener(() => {
    if (moved() || scene.mode === Cesium.SceneMode.MORPHING || loading(scene)) wake();
    else if (performance.now() - movedAt > STILL_AFTER_MS) draw(STILL_FPS);
  });
  const gestures = ['pointerdown', 'wheel', 'keydown'];
  for (const name of gestures) page.addEventListener(name, wake, { capture: true, passive: true });

  return () => {
    stopWatching();
    for (const name of gestures) page.removeEventListener(name, wake, { capture: true });
    if (!viewer.isDestroyed()) draw();
  };
}
