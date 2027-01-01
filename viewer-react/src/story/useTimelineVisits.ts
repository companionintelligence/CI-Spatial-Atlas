import { useEffect, useState } from 'react';
import type * as Cesium from 'cesium';
import { leavesOutTimeline, type MemorySource } from '../memory/client.js';
import { memoryScopeFromSearch, type MemoryScope } from '../memory/scope.js';
import { fetchTimelineVisits, NO_VISITS, viewBbox, type TimelineVisits, type VisitsWindow } from '../memory/timelineVisits.js';

/** How long the camera stays still before the layer asks for the new area. */
export const SETTLE_MS = 400;

export interface TimelineVisitsState extends TimelineVisits {
  loading: boolean;
  error: string | null;
}

type Box = [number, number, number, number];

const IDLE: TimelineVisitsState = { ...NO_VISITS, loading: false, error: null };

/** The dates and area chosen for the Memory in the address. Choosing others opens a new address, so
 *  this is read once for each load. What is wrong with them is for `useStory` to say. */
function chosenScope(memory: MemorySource): MemoryScope {
  let chosen: MemoryScope = {};
  try {
    if (typeof window !== 'undefined') chosen = memoryScopeFromSearch(window.location.search);
  } catch { /* shown by useStory */ }
  return {
    startTime: memory.startTime ?? chosen.startTime,
    endTime: memory.endTime ?? chosen.endTime,
    bbox: memory.bbox ?? chosen.bbox,
  };
}

/** Where the area on screen and the chosen one overlap: either one alone, or null when they do not
 *  meet. A chosen area across the date line is taken as it is. */
export function overlap(shown: Box | undefined, chosen: Box | undefined): Box | undefined | null {
  if (!shown || !chosen) return shown ?? chosen;
  if (chosen[0] > chosen[2]) return chosen;
  const box: Box = [Math.max(shown[0], chosen[0]), Math.max(shown[1], chosen[1]), Math.min(shown[2], chosen[2]), Math.min(shown[3], chosen[3])];
  return box[0] < box[2] && box[1] < box[3] ? box : null;
}

const sameBox = (a: Box | undefined, b: Box | undefined) =>
  a === b || (!!a && !!b && a.every((value, i) => value === b[i]));

/**
 * Google Timeline visits for the area on screen, while `enabled`. Nothing without a Memory or a
 * globe. Nothing is asked for until the layer is turned on.
 *
 * The dates are the ones the person chose for the Memory (`memoryStart`, `memoryEnd`). The area is
 * what the camera sees once it stops moving, within the area they chose (`memoryBbox`) if they did.
 * While an import from the Import drawer is on the globe, `scope` is what that import asked for and
 * takes the place of both. The visits already drawn stay until the next ones are in, so a pan does
 * not blink.
 */
export function useTimelineVisits(
  memory: MemorySource | null,
  viewer: Pick<Cesium.Viewer, 'camera' | 'scene' | 'isDestroyed'> | null,
  enabled: boolean,
  scope?: VisitsWindow,
): TimelineVisitsState {
  // `null` until the camera has been read; `undefined` when it sees too much for one box.
  const [area, setArea] = useState<Box | undefined | null>(null);
  const [state, setState] = useState<TimelineVisitsState>(IDLE);

  useEffect(() => {
    if (!enabled || !viewer || viewer.isDestroyed()) {
      setArea(null);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = () => {
      if (viewer.isDestroyed()) return;
      const next = viewBbox(viewer.camera.computeViewRectangle(viewer.scene.globe.ellipsoid));
      setArea((shown) => (shown !== null && sameBox(shown, next) ? shown : next));
    };
    read();
    const remove = viewer.camera.moveEnd.addEventListener(() => {
      clearTimeout(timer);
      timer = setTimeout(read, SETTLE_MS);
    });
    return () => {
      clearTimeout(timer);
      remove();
    };
  }, [viewer, enabled]);

  useEffect(() => {
    if (!enabled || !memory || area === null) {
      setState(IDLE);
      return;
    }
    const { startTime, endTime, bbox: chosen } = scope ?? chosenScope(memory);
    const bbox = overlap(area, chosen);
    if (bbox === null) {
      setState(IDLE);
      return;
    }
    const ctl = new AbortController();
    setState((shown) => ({ ...shown, loading: true, error: null }));
    fetchTimelineVisits(memory, { bbox, startTime, endTime }, { signal: ctl.signal })
      .then((found) => { if (!ctl.signal.aborted) setState({ ...found, loading: false, error: null }); })
      .catch((e: unknown) => {
        if (!ctl.signal.aborted) setState({ ...IDLE, error: e instanceof Error ? e.message : String(e) });
      });
    return () => ctl.abort();
    // The source is read by its parts, as `usePlaces` does: `useStory` can make a new object for the same one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, area, memory?.url, memory?.token, memory?.apiKey, memory?.historyScope, memory?.startTime, memory?.endTime,
    memory?.bbox?.join(','), !scope, scope?.startTime, scope?.endTime, scope?.bbox?.join(',')]);

  return state;
}

/**
 * How many Timeline visits a Memory keeps apart in the chosen dates and area, while `asking`. Null
 * until known. Null too for a Memory that cannot keep them apart: its visits are among the memories.
 * One visit is asked for, for its count.
 */
export function useTimelineVisitCount(memory: MemorySource | null, asking: boolean): number | null {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    setCount(null);
    if (!asking || !memory || leavesOutTimeline(memory) !== true) return;
    const ctl = new AbortController();
    const { startTime, endTime, bbox } = chosenScope(memory);
    fetchTimelineVisits(memory, { startTime, endTime, bbox }, { cap: 1, signal: ctl.signal })
      .then((found) => { if (!ctl.signal.aborted && !found.unsupported) setCount(found.total); })
      .catch(() => { /* the intro then says what it says without visits */ });
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asking, memory?.url, memory?.token, memory?.apiKey, memory?.historyScope, memory?.startTime, memory?.endTime,
    memory?.bbox?.join(',')]);
  return count;
}

/** What the Display tab says under "Timeline visits". */
export function visitsNote(state: TimelineVisitsState): string {
  if (state.error) return `Timeline visits did not load. ${state.error}`;
  if (state.unsupported) return 'This Companion Memory does not keep Timeline visits apart yet, so any it has are shown with your memories.';
  const shown = state.visits.length;
  if (state.loading && !shown) return 'Loading Timeline visits…';
  if (!shown) return 'No Timeline visits in this area.';
  if (state.truncated) return `The newest ${shown.toLocaleString()} of ${state.total.toLocaleString()} visits in this area. Zoom in for the rest.`;
  return shown === 1 ? 'One visit in this area.' : `${shown.toLocaleString()} visits in this area.`;
}
