import { useEffect, useRef, useState } from 'react';
import * as Cesium from 'cesium';
import { pinVisible } from '../renderers/pinVisibility.js';
import { PinIcon, ImagesIcon, ClockIcon } from './icons.js';
import { mediaThumb, type AtlasModel, type AtlasMemory } from '../model/atlasModel.js';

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
export function ScrapbookFrames({ memories, hoveredId, onSelect, viewer }: {
  memories: AtlasMemory[];
  hoveredId?: string | null;
  onSelect: (m: AtlasMemory) => void;
  viewer?: Cesium.Viewer | null;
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

    const view = new Cesium.Matrix4(), lens = new Cesium.Matrix4();
    const anchors = new WeakMap<AtlasMemory, Cesium.Cartesian3>();
    let seen: AtlasMemory[] | null = null;
    let mode: Cesium.SceneMode | undefined, lastWidth = 0, lastHeight = 0;

    const project = () => {
      if (viewer.isDestroyed()) return;
      const { camera } = scene;
      const projection = camera.frustum.projectionMatrix;
      // This runs after every frame. A still view cannot move a card.
      if (seen === memoriesRef.current && mode === scene.mode && mode !== Cesium.SceneMode.MORPHING &&
        lastWidth === scene.canvas.clientWidth && lastHeight === scene.canvas.clientHeight &&
        Cesium.Matrix4.equals(view, camera.viewMatrix) && Cesium.Matrix4.equals(lens, projection)) return;
      seen = memoriesRef.current;
      mode = scene.mode;
      Cesium.Matrix4.clone(camera.viewMatrix, view);
      Cesium.Matrix4.clone(projection, lens);
      const next: { m: AtlasMemory; x: number; y: number; below: boolean }[] = [];
      const width = lastWidth = scene.canvas.clientWidth;
      const height = lastHeight = scene.canvas.clientHeight;
      const compact = width <= 760 || height <= 590;
      const cardW = compact ? 74 : 106;
      const cardH = compact ? 74 : 102;
      for (const m of seen) {
        if (m.lat == null || m.lon == null) continue;
        let carto = anchors.get(m);
        if (!carto) anchors.set(m, carto = Cesium.Cartesian3.fromDegrees(m.lon, m.lat));
        if (!pinVisible(scene, carto)) continue;
        const win = Cesium.SceneTransforms.worldToWindowCoordinates(scene, carto);
        if (!win || win.x < 0 || win.x > width || win.y < 0 || win.y > height) continue;

        // Compare final label rectangles. High-latitude labels flip below
        // the pin, so a pin-to-pin test misses overlaps on short screens.
        let below = win.y < (compact ? 238 : 214);
        const centreY = (y: number, flip: boolean) => y + (flip ? 1 : -1) * (cardH / 2 + 14);

        const centreX = (x: number) => Math.max(cardW/2 + 6, Math.min(x, width - cardW/2 - 6));
        const fits = (flip: boolean) => {
          const cy = centreY(win.y, flip);
          return cy - cardH / 2 >= (compact ? 66 : 79) && cy + cardH / 2 <= height - (compact ? 176 : 120) &&
            !next.some(p => Math.abs(centreX(p.x) - centreX(win.x)) < cardW + 6 &&
              Math.abs(centreY(p.y, p.below) - cy) < cardH + 6);
        };
        if (!fits(below)) {
          if (below || !fits(true)) continue;
          below = true;
        }
        next.push({ m, x: win.x, y: win.y, below });
        if (next.length >= (compact ? 3 : 6)) break;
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
    const remove = scene.postRender.addEventListener(project);
    return () => { remove(); };
  }, [viewer]);

  if (!viewer) return null;
  return (
    <>
      {placed.map(({ m, x, y, below }, i) => {
        const thumb = mediaThumb(m);
        return (
          <button
            key={m.id}
            className={`geo-print${below ? ' is-below' : ''}${m.id === hoveredId ? ' hover' : ''}`}
            onClick={() => onSelect(m)}
            style={{ left: x, top: y }}
            aria-label={`${m.place || m.title}, ${m.whenDate} ${m.whenTime}`}
          >
            <span className="print-paper" style={{
              left: `clamp(calc(var(--paper-w) / 2 + 6px - ${x}px), 0px, calc(100vw - ${x}px - var(--paper-w) / 2 - 6px))`,
              rotate: `${[-5, 4, -3][i % 3]}deg`,
            }}>
              {thumb && <img src={thumb} referrerPolicy="no-referrer" alt="" onError={e => { e.currentTarget.hidden = true; }}/>}
              <span>{m.place?.split(',')[0] || m.title}</span>
            </span>
          </button>
        );
      })}
    </>
  );
}
