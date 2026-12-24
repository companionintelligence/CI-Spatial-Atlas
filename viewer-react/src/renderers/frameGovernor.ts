import * as Cesium from 'cesium';
import type { SkyQuality } from './sky/model.js';

/** How long the view must hold still before it is worth drawing less often. */
const SETTLE_MS = 1_600;
/** Slow enough to rest a laptop fan. A change that nothing here noticed still
 * appears within an eighth of a second, which `requestRenderMode` cannot say:
 * there, a mutation without a `requestRender` never appears at all. */
export const IDLE_FPS = 8;
/** Drifting cloud and lightning need motion, but not at 120 Hz. */
export const AMBIENT_FPS = 30;

export interface Activity {
  now: number;
  /** Last camera move, input, clock tick or tile arrival. */
  lastActive: number;
  /** Something slow is animating in view. */
  ambient: boolean;
}

/** The frame rate to ask Cesium for. `undefined` follows the display. */
export function frameRate({ now, lastActive, ambient }: Activity): number | undefined {
  if (now - lastActive < SETTLE_MS) return undefined;
  return ambient ? AMBIENT_FPS : IDLE_FPS;
}

/** Judge a run of frame intervals, in milliseconds. The median ignores the
 * stalls of tile uploads, which no shader setting can help. */
export function tooSlow(intervals: readonly number[], budget = 27): boolean {
  if (intervals.length < 45) return false;
  const sorted = [...intervals].sort((a, b) => a - b);
  return sorted[sorted.length >> 1]! > budget;
}

export interface Detail { quality: SkyQuality; scale: number }

/** Cheapest visible loss first: cloud steps, then pixels. */
export const DETAIL: readonly Detail[] = [
  { quality: 'high', scale: 1 },
  { quality: 'medium', scale: 1 },
  { quality: 'low', scale: 0.85 },
  { quality: 'low', scale: 0.7 },
];

/** Cesium starts tile requests from a frame, so slow frames would also slow the
 * loading. A 3D layer streams on its own, on the globe or, as Google's cities, instead of it. */
function loading({ globe, primitives }: Cesium.Scene): boolean {
  if (globe.show && !globe.tilesLoaded) return true;
  for (let i = 0; i < primitives.length; i++) {
    const item: unknown = primitives.get(i);
    if (item instanceof Cesium.Cesium3DTileset && item.show && !item.tilesLoaded) return true;
  }
  return false;
}

/**
 * Pace the default render loop.
 *
 * Idle: the globe used to redraw an unchanged picture at the display's rate
 * for as long as the tab stayed open. Busy: if a moving view runs long, step
 * down `DETAIL`. A step that does not help is undone and the search ends, so a
 * browser capped at 30 Hz by a battery saver keeps its full resolution. Detail
 * comes back when the view runs easily again, until that proves too much once.
 */
export function governFrames(viewer: Cesium.Viewer, options: {
  start: SkyQuality;
  ambient: () => boolean;
  onQuality: (quality: SkyQuality) => void;
}): () => void {
  const { scene } = viewer;
  const view = new Cesium.Matrix4();
  const time = new Cesium.JulianDate();
  const fullScale = viewer.resolutionScale;
  let lastActive = performance.now(), previous = lastActive;
  let level = Math.max(0, DETAIL.findIndex(d => d.quality === options.start));
  const first = level;
  let settled = false, before = 0;
  let raised = false, enough = false;
  let intervals: number[] = [];

  const wake = () => {
    lastActive = performance.now();
    if (viewer.targetFrameRate !== undefined && !viewer.isDestroyed()) {
      viewer.targetFrameRate = undefined as unknown as number;
    }
  };
  const apply = () => {
    const detail = DETAIL[level]!;
    // A device that begins with the plainest sky still gets its whole resolution.
    viewer.resolutionScale = level > first ? fullScale * detail.scale : fullScale;
    options.onQuality(detail.quality);
  };
  const median = () => [...intervals].sort((a, b) => a - b)[intervals.length >> 1]!;

  const stop = scene.postRender.addEventListener(() => {
    const now = performance.now();
    const interval = now - previous;
    previous = now;
    const moved = !Cesium.Matrix4.equals(view, viewer.camera.viewMatrix);
    const ticked = !Cesium.JulianDate.equals(time, viewer.clock.currentTime);
    if (moved) Cesium.Matrix4.clone(viewer.camera.viewMatrix, view);
    if (ticked) Cesium.JulianDate.clone(viewer.clock.currentTime, time);
    if (moved || ticked || loading(scene) || scene.mode === Cesium.SceneMode.MORPHING) wake();
    else {
      const rate = frameRate({ now, lastActive, ambient: options.ambient() });
      if (rate !== viewer.targetFrameRate) viewer.targetFrameRate = rate as number;
    }

    // Sample only frames that ran at the display's own rate while moving.
    if (settled || !moved || document.hidden || viewer.targetFrameRate !== undefined || interval > 400) return;
    intervals.push(interval);
    if (intervals.length < 45) return;
    if (before && median() > before * 0.92) {
      level--;
      settled = true;
      apply();
    } else if (tooSlow(intervals) && level < DETAIL.length - 1) {
      enough = raised;
      before = median();
      level++;
      apply();
    } else {
      before = 0;
      // One comfortable run is not proof. Keep watching for a heavier view.
      // It is worth one try to give back what a slow stretch of loading took.
      if (level > first && !enough && median() < 20) {
        raised = true;
        level--;
        apply();
      }
    }
    intervals = [];
  });

  // Capture on the window: a press in the side panel can move the globe too.
  const events = ['pointerdown', 'pointermove', 'wheel', 'keydown', 'touchstart', 'resize', 'focus'] as const;
  events.forEach(name => window.addEventListener(name, wake, { capture: true, passive: true }));
  document.addEventListener('visibilitychange', wake);
  return () => {
    stop();
    events.forEach(name => window.removeEventListener(name, wake, { capture: true }));
    document.removeEventListener('visibilitychange', wake);
    if (viewer.isDestroyed()) return;
    viewer.targetFrameRate = undefined as unknown as number;
    viewer.resolutionScale = fullScale;
  };
}
