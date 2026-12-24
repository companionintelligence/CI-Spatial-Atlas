import type { GeoPath, GeoPoint, Item, TimeSpec } from '@companion-atlas/story';
import {
  centroid,
  dedupePath,
  isFinitePoint,
  pathLengthMeters,
  pathSelfIntersects,
  ringAreaMeters,
  ringSelfIntersects,
  samePoint,
} from './geometry.js';
import { DEFAULT_STYLE, type AuthoringStyle } from './style.js';

/**
 * The drawing state machine.
 *
 * Pure: no Cesium, no DOM, no React, no ids generated from a global counter.
 * Everything the controller does to a shape while it is being drawn happens
 * here as a state → state function, which is what makes "click, click,
 * backspace, click, enter" a test rather than a thing you verify by hand in a
 * browser with terrain loaded.
 *
 * The controller's job on top of this is only the parts that genuinely need a
 * viewer: turning a pixel into a `GeoPoint`, drawing the preview, and deciding
 * that two clicks six pixels apart were one double-click.
 */

export type AuthoringMode = 'idle' | 'marker' | 'line' | 'polygon' | 'note' | 'measure';

/** The modes that actually place geometry, in toolbar order. */
export const DRAW_MODES: readonly AuthoringMode[] = ['marker', 'line', 'polygon', 'note'];

const SHAPE_WORD: Record<string, string> = { marker: 'marker', note: 'note', line: 'line', polygon: 'area' };

/** What people see for each kind of drawing: a polygon is an "area" everywhere. */
export const shapeWord = (type?: string): string => (type && SHAPE_WORD[type]) || 'shape';

/** A note's on-globe label is the pin's neighbourhood, not the place to read
 *  the whole thing — an unbounded label crowds out everything drawn near it,
 *  and a long one runs off past a dozen other pins. The full text is one
 *  click away (see `NoteCard`, docked the same way a place or a memory is). */
export const NOTE_LABEL_MAX_CHARS = 20;

/** Chinese, Japanese and Korean letters, which are as wide as two of the others. */
const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}]/u;

export function cropNoteLabel(text: string, most = NOTE_LABEL_MAX_CHARS): string {
  const letters = [...text]; // An emoji takes two places in a text, and must not be cut in half.
  let width = 0;
  const end = letters.findIndex((letter) => (width += WIDE.test(letter) ? 2 : 1) > most);
  return end < 0 ? text : `${letters.slice(0, end).join('').trimEnd()}…`;
}

/**
 * `measure` is a mode, and it is deliberately NOT in `DRAW_MODES`.
 *
 * It clicks like the line tool, rubber-bands like the line tool and finishes
 * like the line tool, so it earns a place in the same state machine — writing a
 * second, parallel click-accumulator for it would be the same code with a
 * different set of bugs. But `DRAW_MODES` means "modes that produce an `Item`",
 * and measuring produces none: it answers a question and leaves nothing behind
 * (see `measure.ts`). Every list that iterates `DRAW_MODES` — the commit path's
 * type mapping, the style row, the export — is asking that narrower question,
 * so measure must not be in it.
 */
export const isMeasureMode = (mode: AuthoringMode): boolean => mode === 'measure';

/** Every tool the toolbar offers, in toolbar order — including `idle` (the
 *  select arrow) and `measure`. Separate from `DRAW_MODES` for the reason
 *  directly above. */
export const TOOL_MODES: readonly AuthoringMode[] = ['idle', ...DRAW_MODES, 'measure'];

/** How many vertices each mode needs before it is a legal `Item`. These are the
 *  schema's own minimums (`GeoPath.min(2)`, `.min(3)`), restated so the tool can
 *  enable "Finish" without waiting for a Zod failure to find out.
 *
 *  `measure`'s 2 is not a schema minimum — nothing is validated — it is simply
 *  the least that answers "how far". */
export const MIN_VERTICES: Record<AuthoringMode, number> = {
  idle: 0,
  marker: 1,
  note: 1,
  line: 2,
  polygon: 3,
  measure: 2,
};

/** "An area needs at least 3 points." */
export const needsPoints = (mode: AuthoringMode): string => {
  const min = MIN_VERTICES[mode];
  return `${mode === 'polygon' ? 'An' : 'A'} ${shapeWord(mode)} needs at least ${min} point${min === 1 ? '' : 's'}.`;
};

/**
 * Modes that hold exactly one vertex: a second click MOVES the point rather
 * than adding to a path. This is what "one pin at a time" is made of.
 *
 * Renamed from SINGLE_CLICK_MODES, which had come to mean two different things
 * — "holds one vertex" and "commits the moment you click" — and those parted
 * company when the marker grew a confirmation step. See COMMIT_ON_CLICK_MODES.
 */
export const SINGLE_VERTEX_MODES: readonly AuthoringMode[] = ['marker', 'note'];

/**
 * Modes where the click itself commits, with nothing to confirm.
 *
 * A note carries text typed before the click, so the click is the last act.
 * A marker is no longer here: it stages a pin the author can look at, read the
 * address of, move, and then Finish — which is also what makes the Finish
 * button mean something. While marker committed on click, the draft was reset
 * to zero vertices in the same tick, so `canFinish` was never once true and the
 * button sat permanently disabled.
 */
export const COMMIT_ON_CLICK_MODES: readonly AuthoringMode[] = ['note'];

export interface DraftState {
  mode: AuthoringMode;
  /** Committed vertices, in click order. Never contains the cursor. */
  vertices: GeoPath;
  /** Where the cursor is now — the rubber band's free end. Not a vertex. */
  hover: GeoPoint | null;
  /** Live validity note, or null. Shown by the toolbar as it is drawn, which is
   *  the only moment a self-intersection is cheap to fix. */
  warning: string | null;
}

/** What the toolbar needs to render, with no geometry in it. Deliberately flat
 *  and serialisable: the React layer should never hold a `GeoPath` it might
 *  mutate, and a primitive snapshot makes the toolbar's re-render cheap. */
export interface DraftSnapshot {
  mode: AuthoringMode;
  vertexCount: number;
  canFinish: boolean;
  warning: string | null;
  /** Metres, for a line (and for a polygon's perimeter). */
  lengthMeters: number;
  /** Square metres, for a polygon. Zero otherwise. */
  areaMeters: number;
  /**
   * The single staged point, for a mode that holds exactly one — so the panel
   * can show *where the pin is* beside the button that commits it. Null for a
   * path mode, and null before the first click.
   */
  point: { lat: number; lon: number } | null;
}

export const isDrawingMode = (mode: AuthoringMode): boolean => mode !== 'idle';

export function createDraft(mode: AuthoringMode = 'idle'): DraftState {
  return { mode, vertices: [], hover: null, warning: null };
}

/**
 * Switch tools.
 *
 * A half-drawn shape is ABANDONED, not committed. The alternative — auto-
 * finishing whatever was in progress — means clicking "polygon" while three
 * vertices of a line are down silently creates a line the user never asked to
 * keep, and they find it later with no idea where it came from. Cancelling is
 * recoverable (draw it again); a spurious item in a saved story is not.
 */
export function setMode(draft: DraftState, mode: AuthoringMode): DraftState {
  return draft.mode === mode && draft.vertices.length === 0 ? draft : createDraft(mode);
}

/** Escape: drop the shape, keep the tool. Matches every drawing app — you
 *  wanted to redo the polygon, not to stop drawing polygons. */
export function cancelDraft(draft: DraftState): DraftState {
  return draft.vertices.length === 0 && draft.hover === null && draft.warning === null
    ? draft
    : { mode: draft.mode, vertices: [], hover: null, warning: null };
}

/**
 * Add a vertex.
 *
 * Silently ignores three things, each for a reason that has bitten a drawing
 * tool before:
 *
 *  - `idle` mode: a stray click while no tool is armed is a selection, not a
 *    vertex.
 *  - A non-finite point: a click that missed the globe (pointing at space)
 *    picks nothing, and `undefined → NaN` would otherwise put a vertex at the
 *    centre of the Earth. The controller ignores those before they get here;
 *    this is the second gate, for imports and for tests.
 *  - An exact duplicate of the previous vertex: see `samePoint`. A
 *    double-click delivers CLICK, CLICK, DOUBLE_CLICK, so the finishing
 *    gesture would otherwise leave a zero-length final segment. (Screen-space
 *    de-duplication in the controller catches the near-duplicates; this
 *    catches the exact ones.)
 */
export function addVertex(draft: DraftState, point: GeoPoint): DraftState {
  if (!isDrawingMode(draft.mode) || !isFinitePoint(point)) return draft;
  const last = draft.vertices[draft.vertices.length - 1];
  if (last && samePoint(last, point)) return draft;
  // A single-click mode holds exactly one vertex: clicking again MOVES the
  // marker rather than accumulating a list the item type cannot represent.
  const vertices = SINGLE_VERTEX_MODES.includes(draft.mode) ? [point] : [...draft.vertices, point];
  return { ...draft, vertices, warning: warningFor(draft.mode, vertices) };
}

/** Backspace: take the last vertex back. Never removes the shape itself — an
 *  empty draft is what Escape is for, and a Backspace that silently ended the
 *  whole gesture would be a very expensive typo. */
export function undoVertex(draft: DraftState): DraftState {
  if (draft.vertices.length === 0) return draft;
  const vertices = draft.vertices.slice(0, -1);
  return { ...draft, vertices, warning: warningFor(draft.mode, vertices) };
}

/** Move the rubber band's free end. Cheap and called on every mouse move, so it
 *  returns the same object when nothing changed — this is what keeps a
 *  `useSyncExternalStore`-style subscription from re-rendering the toolbar at
 *  pointer-move frequency. */
export function setHover(draft: DraftState, point: GeoPoint | null): DraftState {
  if (!isDrawingMode(draft.mode)) return draft.hover === null ? draft : { ...draft, hover: null };
  const next = point && isFinitePoint(point) ? point : null;
  if (next === draft.hover) return draft;
  if (next && draft.hover && samePoint(next, draft.hover)) return draft;
  return { ...draft, hover: next };
}

export function canFinish(draft: DraftState): boolean {
  return isDrawingMode(draft.mode) && draft.vertices.length >= MIN_VERTICES[draft.mode];
}

/**
 * The polyline to draw right now: the committed vertices plus the cursor.
 *
 * The cursor is appended rather than being a separate "ghost segment" entity
 * because Cesium re-uploads a polyline's whole position buffer on any change
 * anyway — two entities would cost two uploads per frame and could disagree at
 * the join for one frame, which reads as a flicker at the pointer.
 */
export function previewPath(draft: DraftState): GeoPath {
  if (!isDrawingMode(draft.mode)) return [];
  return draft.hover ? [...draft.vertices, draft.hover] : [...draft.vertices];
}

/** The provisional ring for the polygon preview: the preview path, implicitly
 *  closed by Cesium. Kept UNCLOSED here, so the preview and the committed item
 *  are literally the same array shape — the canonical convention holds even for
 *  something that only ever exists for 400 ms. */
export function previewRing(draft: DraftState): GeoPath {
  const path = previewPath(draft);
  return path.length >= 3 ? path : [];
}

/** Modes whose preview closes into a filled ring. `measure` is here because
 *  once it reports an area, the shape on screen has to be the shape that area
 *  belongs to — a number for a ring the user cannot see is unverifiable. */
export const RING_PREVIEW_MODES: readonly AuthoringMode[] = ['polygon', 'measure'];

/**
 * A snapshot for the toolbar.
 *
 * `lengthMeters` means a different thing per mode, and it has to:
 *
 *  - `polygon` reports the **closed perimeter**, because that is the boundary
 *    of the thing being drawn and the closing segment is part of it.
 *  - `measure` reports the **open path as clicked**, because "how far from here
 *    to there" is a walk, not a lap, and silently adding a leg back to the
 *    start would overstate every route measurement.
 *
 * `areaMeters` is 0 for a ring that crosses itself. The spherical-excess sum
 * will happily return a number for a bow-tie — the lobes cancel — and that
 * number looks entirely plausible in a readout. Reporting nothing, with the
 * warning that is already on screen, beats reporting a confident wrong answer.
 */
export function snapshot(draft: DraftState): DraftSnapshot {
  const v = draft.vertices;
  const closed = draft.mode === 'polygon';
  const ringMode = RING_PREVIEW_MODES.includes(draft.mode);
  return {
    mode: draft.mode,
    vertexCount: v.length,
    canFinish: canFinish(draft),
    warning: draft.warning,
    lengthMeters: closed ? pathLengthMeters([...v, ...(v[0] ? [v[0]] : [])]) : pathLengthMeters(v),
    areaMeters: ringMode && v.length >= 3 && !ringSelfIntersects(v) ? ringAreaMeters(v) : 0,
    point: SINGLE_VERTEX_MODES.includes(draft.mode) && v[0] ? { lat: v[0].lat, lon: v[0].lon } : null,
  };
}

/**
 * The live warning, recomputed on every vertex change.
 *
 * A polygon's warning is about the ring *as it will be closed*, not about the
 * open path — which is why it can appear the moment the third vertex lands even
 * though nothing visibly crosses yet. That is the useful moment to say it: one
 * Backspace away from fixed, rather than after the shape is committed and the
 * fill has already gone to pieces.
 */
export function warningFor(mode: AuthoringMode, vertices: GeoPath): string | null {
  if (mode === 'polygon' && vertices.length >= 4 && ringSelfIntersects(vertices)) {
    return 'This outline crosses itself, so the fill will not show.';
  }
  // Different consequence, so a different sentence. Nothing renders wrong when a
  // measured ring crosses itself; there is simply no area to report, and saying
  // "the fill will not render" would point at a fill the measure tool does not
  // have.
  if (mode === 'measure' && vertices.length >= 4 && ringSelfIntersects(vertices)) {
    return 'This outline crosses itself, so there is no area to report.';
  }
  if (mode === 'line' && vertices.length >= 4 && pathSelfIntersects(vertices)) {
    // Legal, and often intentional (a loop walk). Said once, not refused.
    return 'This line crosses itself.';
  }
  return null;
}

export interface FinishOptions {
  /** Required — ids are the caller's to allocate (see `store.ts`). */
  id: string;
  style?: AuthoringStyle;
  title?: string;
  description?: string;
  /** `note` only. A note with no text is refused. */
  text?: string;
  /** Stamped onto the item so a drawn shape sits on the story's timeline
   *  alongside imported memories rather than defaulting to the whole span. */
  time?: TimeSpec;
  /**
   * Commit a self-intersecting ring anyway.
   *
   * Present because "reject" and "warn" are both wrong on their own: refusing
   * outright loses work the user may have spent a minute on and can fix by
   * dragging one vertex, while committing silently produces the garbage fill
   * `ringSelfIntersects` documents. So the default refuses and explains, and
   * this is the escape hatch the toolbar offers alongside the explanation.
   */
  allowSelfIntersecting?: boolean;
}

export type DraftResult =
  | { ok: true; item: Item }
  | {
      ok: false;
      reason: 'idle' | 'too-few-vertices' | 'self-intersecting' | 'no-text' | 'measure';
      message: string;
    };

/**
 * Commit the draft to a canonical `Item`.
 *
 * The returned value is a plain object that `Item.parse` accepts — that is the
 * contract this whole module exists to keep, and the test suite parses every
 * shape it produces rather than asserting on field names.
 *
 * `source: { kind: 'manual' }` is stamped on everything drawn here. It is the
 * difference between "the user drew this boundary" and "an importer inferred
 * it", and it is the only way a later merge with a re-imported source can know
 * which shapes are safe to replace.
 */
export function finishDraft(draft: DraftState, opts: FinishOptions): DraftResult {
  const mode = draft.mode;
  if (!isDrawingMode(mode)) {
    return { ok: false, reason: 'idle', message: 'No drawing tool is active.' };
  }

  /*
   * The hard stop between measuring and authoring.
   *
   * `isDrawingMode` is true for `measure` — it clicks and rubber-bands like the
   * line tool — so without this the switch below would fall through to its
   * `default` and refuse with `reason: 'idle'`, a message that is not true and
   * that nobody would look at twice. Worse, a later hand adding a `measure` case
   * to that switch "for completeness" would quietly start writing measurements
   * into the story. So the refusal is stated here, at the top, with the reason
   * in it: a measurement is a question, and questions are not story content.
   */
  if (mode === 'measure') {
    return {
      ok: false,
      reason: 'measure',
      message: 'A measurement is a reading, not story content. It is never saved as an item.',
    };
  }

  // Dedupe first: the committed geometry, not the click log, is what has to be
  // valid. A path of five clicks two of which landed on the same pixel is a
  // four-vertex path, and the minimum has to be counted after that.
  const vertices = dedupePath(draft.vertices, { ring: mode === 'polygon' });
  const min = MIN_VERTICES[mode];
  if (vertices.length < min) {
    return {
      ok: false,
      reason: 'too-few-vertices',
      message: needsPoints(mode),
    };
  }

  const style = opts.style ?? DEFAULT_STYLE;
  const base = {
    id: opts.id,
    ...(opts.title ? { title: opts.title } : {}),
    ...(opts.description ? { description: opts.description } : {}),
    ...(opts.time ? { time: opts.time } : {}),
    source: { kind: 'manual' as const, drawnAt: new Date().toISOString() },
  };

  switch (mode) {
    case 'marker': {
      const item: Item = {
        ...base,
        type: 'marker',
        position: vertices[0]!,
        ...(style.color ? { color: style.color } : {}),
        ...(style.icon ? { icon: style.icon } : {}),
      };
      return { ok: true, item };
    }
    case 'note': {
      const text = opts.text?.trim();
      if (!text) {
        return { ok: false, reason: 'no-text', message: 'A note needs some text.' };
      }
      return { ok: true, item: { ...base, type: 'note', position: vertices[0]!, text } };
    }
    case 'line': {
      const item: Item = {
        ...base,
        type: 'line',
        positions: vertices,
        ...(style.color ? { color: style.color } : {}),
        ...(Number.isFinite(style.width) ? { width: style.width } : {}),
        ...(style.clampToGround == null ? {} : { clampToGround: style.clampToGround }),
      };
      return { ok: true, item };
    }
    case 'polygon': {
      if (!opts.allowSelfIntersecting && ringSelfIntersects(vertices)) {
        return {
          ok: false,
          reason: 'self-intersecting',
          message: 'This outline crosses itself. Move a point, or keep it anyway.',
        };
      }
      const item: Item = {
        ...base,
        type: 'polygon',
        positions: vertices,
        ...(style.color ? { fillColor: style.color } : {}),
        // `?? `, never `||`: 0 means outline-only and is a value someone
        // deliberately picks.
        ...(Number.isFinite(style.fillOpacity) ? { fillOpacity: style.fillOpacity } : {}),
        ...(style.outlineColor ? { outlineColor: style.outlineColor } : {}),
        ...(Number.isFinite(style.outlineWidth) ? { outlineWidth: style.outlineWidth } : {}),
        ...(style.clampToGround == null ? {} : { clampToGround: style.clampToGround }),
      };
      return { ok: true, item };
    }
    default:
      return { ok: false, reason: 'idle', message: 'No drawing tool is active.' };
  }
}

/** The vertices an existing item exposes for editing, in the order the handles
 *  are drawn. One entry for a placed item, the whole ring/path for geometry —
 *  so the controller has a single code path for "drag handle number 3". */
export function editableVertices(item: Item): GeoPath {
  switch (item.type) {
    case 'line':
    case 'polygon':
      return item.positions;
    case 'marker':
    case 'note':
    case 'photo':
    case 'video':
    case 'model':
      return [item.position];
    case 'splat':
    case 'tileset':
      return item.position ? [item.position] : [];
    default:
      return [];
  }
}

/** Where an item's "move the whole thing" handle sits. */
export function itemAnchor(item: Item): GeoPoint | null {
  const v = editableVertices(item);
  return v.length === 1 ? v[0]! : centroid(v);
}
