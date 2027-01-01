import { useEffect, useRef, useState } from 'react';
import * as Cesium from 'cesium';
import { pinVisible, viewChanges } from '../renderers/pinVisibility.js';
import { cardLabel, cardPlace, GAP, isCompact, PIN_SIZE, pinTarget, type Box } from './cardPlace.js';
import { boxOf } from './mapRooms.js';
import { PinIcon, ImagesIcon, ClockIcon } from './icons.js';
import { mediaThumb, whenLine, type AtlasModel, type AtlasMemory } from '../model/atlasModel.js';

export function StatsRibbon({ stats }: { stats: AtlasModel['stats'] }) {
  const cells = [
    { v: stats.memories.toLocaleString(), l: stats.memories === 1 ? 'Memory' : 'Memories', Icon: ImagesIcon },
    { v: String(stats.places), l: stats.places === 1 ? 'Place' : 'Places', Icon: PinIcon },
    { v: String(stats.years), l: stats.years === 1 ? 'Year' : 'Years', Icon: ClockIcon },
  ];
  return (
    <div className="atlas-stats">
      {cells.map(({ v, l, Icon }) => (
        <div className="atlas-stat" key={l} title={l}><Icon aria-hidden="true" /><b>{v}</b><span className="lbl">{l}</span></div>
      ))}
    </div>
  );
}

export function Legend() {
  return (
    <div className="atlas-legend" aria-hidden="true">
      <div className="row"><span className="dot" style={{ color: 'var(--atlas-aqua-light)' }} /> Photo &amp; video</div>
      <div className="row"><span className="dot" style={{ color: 'var(--atlas-violet)' }} /> Place</div>
      <div className="row"><span className="dot" style={{ color: 'var(--atlas-coral)' }} /> Focused moment</div>
      <div className="row" style={{ marginTop: 2, color: 'var(--atlas-fg-dim)' }}>
        <span style={{ width: 16, borderTop: '1.5px dashed rgba(114,221,212,.6)' }} /> Journey (time-ordered)
      </div>
    </div>
  );
}

export function PlaceChip({ memory, searchedPlace, overview = false }: {
  memory: AtlasMemory | null;
  searchedPlace?: { label: string; lat: number; lon: number } | null;
  overview?: boolean;
}) {
  const place = searchedPlace ?? memory;
  if (overview && !searchedPlace) return <div className="atlas-place-chip"><PinIcon />All places</div>;
  if (!place) return null;
  const coord = place.lat != null && place.lon != null
    ? `${Math.abs(place.lat).toFixed(4)}°${place.lat >= 0 ? 'N' : 'S'} ${Math.abs(place.lon).toFixed(4)}°${place.lon >= 0 ? 'E' : 'W'}`
    : null;
  return (
    <div className="atlas-place-chip" title={searchedPlace ? `${searchedPlace.label}${coord ? ` · ${coord}` : ''}` : coord ?? undefined}>
      {/* With no known place the coordinate carries the chip on its own. The
          title used to stand in here, which read as though the event's name
          were the name of a location. */}
      <PinIcon />{searchedPlace?.label ?? memory?.place ?? (coord ? `Near ${coord}` : memory?.title)}
    </div>
  );
}

/**
 * Scrapbook cards anchored to where their memory actually is on the globe.
 *
 * These used to sit at three hardcoded screen positions, so Reykjavik and
 * Singapore — 10,000km apart — rendered as a tidy cluster mid-screen that
 * ignored the camera entirely. Cards now project their real lat/lon through
 * Cesium and hide when the globe rotates them out of view, so what you see is
 * the data's geography rather than a fixed decorative arrangement.
 */
export function ScrapbookFrames({ memories, hoveredId, onSelect, viewer, title, buttons, notice }: {
  memories: AtlasMemory[];
  hoveredId?: string | null;
  onSelect: (m: AtlasMemory) => void;
  viewer?: Cesium.Viewer | null;
  /** The journey's title and the buttons for a place, which no card may slip under. The buttons belong to the
   *  map's bar: on a phone they float over the globe, above it. */
  title?: HTMLElement | null;
  buttons?: HTMLElement | null;
  /** What Atlas says about the map, such as that the satellite picture is unavailable. */
  notice?: HTMLElement | null;
}) {
  const [placed, setPlaced] = useState<{ m: AtlasMemory; x: number; y: number; below: boolean }[]>([]);
  // `memories` is a fresh array on every render, so it must not be an effect
  // dependency: the effect would tear down and re-add its postRender listener
  // each frame, and the setState below would retrigger the render that caused
  // it — a feedback loop that starves Cesium's own render and blanks the globe.
  const memoriesRef = useRef(memories);
  memoriesRef.current = memories;

  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) { setPlaced([]); return; }
    const scene = viewer.scene;

    const viewChanged = viewChanges(scene);
    const anchors = new WeakMap<AtlasMemory, Cesium.Cartesian3>();
    let seen: AtlasMemory[] | null = null;

    // Read when one of them or the globe changes size, or the bars below move, because measuring in
    // every frame costs a layout.
    const parts = [title, buttons, notice, buttons?.closest('.atlas-app')?.querySelector('.atlas-projection')].filter((part) => part != null);
    let boxes: Box[] = [];
    let floor: number | undefined;
    const measure = () => {
      // On a phone the button of the title stands beside it.
      const start = title?.querySelector('.start-journey');
      // Cards keep a distance from each other, but may touch these: small phones have no room to spare.
      boxes = [...parts, ...(start ? [start] : [])].map((part) => {
        const { left, right, top, bottom } = boxOf(part, scene.canvas);
        return { left: left + GAP, right: right - GAP, top: top + GAP, bottom: bottom - GAP };
      });
      const bar = buttons?.parentElement;
      floor = bar ? boxOf(bar, scene.canvas).top : undefined;
      // Another place to keep clear of moves the cards of a still view as well.
      seen = null;
      project();
    };
    const measured = new ResizeObserver(measure);
    // The heights of the time bar and of the map's credit are written on the app.
    const moved = new MutationObserver(measure);

    const project = () => {
      if (viewer.isDestroyed()) return;
      // This runs after every frame. A still view cannot move a card.
      if (!viewChanged() && seen === memoriesRef.current) return;
      seen = memoriesRef.current;
      const next: { m: AtlasMemory; x: number; y: number; below: boolean }[] = [];
      const taken = [...boxes];
      const width = scene.canvas.clientWidth;
      const height = scene.canvas.clientHeight;
      const most = isCompact(width, height) ? 3 : 6;
      for (const m of seen) {
        if (m.lat == null || m.lon == null) continue;
        let carto = anchors.get(m);
        if (!carto) anchors.set(m, carto = Cesium.Cartesian3.fromDegrees(m.lon, m.lat));
        if (!pinVisible(scene, carto)) continue;
        const win = Cesium.SceneTransforms.worldToWindowCoordinates(scene, carto);
        if (!win || win.x < 0 || win.x > width || win.y < 0 || win.y > height) continue;
        const target = pinTarget(win, taken);
        if (!target || target.left < 0 || target.right > width || target.top < 0 || target.bottom > (floor ?? height)) continue;
        const place = cardPlace(win, width, height, taken, floor);
        if (!place) continue;
        taken.push(place.box, target);
        next.push({ m, x: win.x, y: win.y, below: place.below });
        if (next.length >= most) break;
      }
      // Only commit when something actually moved. Setting state unconditionally
      // every frame re-renders the overlay continuously even with a still camera.
      setPlaced((prev) => {
        if (prev.length === next.length && prev.every((p, i) => {
          const n = next[i]!;
          return p.m === n.m && p.below === n.below && Math.abs(p.x - n.x) < 0.5 && Math.abs(p.y - n.y) < 0.5;
        })) return prev;
        return next;
      });
    };

    project();
    if (parts.length) for (const part of [...parts, scene.canvas]) measured.observe(part);
    const app = buttons?.closest('.atlas-app');
    if (app) moved.observe(app, { attributes: true, attributeFilter: ['style'] });
    const remove = scene.postRender.addEventListener(project);
    return () => { remove(); measured.disconnect(); moved.disconnect(); };
  }, [viewer, title, buttons, notice]);

  if (!viewer) return null;
  return (
    <>
      {placed.map(({ m, x, y, below }, i) => {
        const thumb = mediaThumb(m);
        return (
          <button
            key={m.id}
            type="button"
            className={`geo-print${below ? ' is-below' : ''}${m.id === hoveredId ? ' hover' : ''}`}
            onClick={() => onSelect(m)}
            style={{ left: x, top: y, width: PIN_SIZE, height: PIN_SIZE }}
            aria-label={[m.title, m.place, whenLine(m).replace(' · ', ' ')].filter(Boolean).join(', ')}
          >
            <span className="print-paper" style={{
              left: `clamp(calc(var(--paper-w) / 2 + 6px - ${x}px), 0px, calc(100vw - ${x}px - var(--paper-w) / 2 - 6px))`,
              rotate: `${[-5, 4, -3][i % 3]}deg`,
            }}>
              {thumb && <img src={thumb} referrerPolicy="no-referrer" alt="" onError={e => { e.currentTarget.hidden = true; }}/>}
              <span>{cardLabel(m, memories)}</span>
            </span>
          </button>
        );
      })}
    </>
  );
}
