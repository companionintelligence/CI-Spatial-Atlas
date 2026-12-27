import * as Cesium from 'cesium';
import { layFloor } from '../renderers/offlineFloor.js';
import { compareVisits, geoPosition, type RoomReplay } from './shared.js';

type Visit = 'earlier' | 'later';
type Mode = Visit | 'both';
interface Mark {
  side: Visit;
  thingId: string;
  label: string;
  stable: boolean;
  position: Cesium.Cartesian3;
}

/** One geodetic point per sighting. Keep the pair in a single 3D frame, including across ±180°.
 * The bundled globe has no terrain. Lift a below-ellipsoid floor as a whole for display only.
 * X and Z go through Scan's registered frame, Y is still relative to the measured floor. */
export function globeGeometry(pair: RoomReplay) {
  const changes = compareVisits(pair);
  const sides = ['earlier', 'later'] as const;
  const minHeight = Math.min(0, ...sides.flatMap(side => {
    const visit = pair[side];
    return visit.origin ? visit.objects.map(o => (visit.origin?.heightM ?? 0) + o.position[1]) : [];
  }));
  const marks: Mark[] = [];
  const moves: { thingId: string; positions: Cesium.Cartesian3[] }[] = [];
  for (const change of changes) {
    const positions: Cesium.Cartesian3[] = [];
    for (const side of sides) {
      const object = change[side];
      if (!object) continue;
      const visit = pair[side];
      const point = geoPosition(visit, object.position);
      if (!point) continue;
      const height = (visit.origin?.heightM ?? 0) + object.position[1] - minHeight;
      const position = Cesium.Cartesian3.fromDegrees(point.lon, point.lat, height);
      marks.push({ side, position, thingId: change.thingId, label: object.label, stable: change.status === 'stable' });
      positions.push(position);
    }
    if (change.status === 'moved' && positions.length === 2) moves.push({thingId: change.thingId, positions});
  }
  if (!marks.length) return null;
  const bounds = Cesium.BoundingSphere.fromPoints(marks.map(m => m.position));
  bounds.radius = Math.max(1.5, bounds.radius);
  return { marks, moves, bounds };
}

/** A local metric reference on top of the offline world image. These lines are a ruler,
 * never a guess at the shape of the room. */
function addGrid(viewer: Cesium.Viewer, bounds: Cesium.BoundingSphere) {
  const step = 10 ** Math.floor(Math.log10(bounds.radius / 2));
  const spacing = step * (bounds.radius > 6 * step ? 5 : bounds.radius > 3 * step ? 2 : 1);
  const extent = Math.ceil(bounds.radius * 1.25 / spacing);
  const transform = Cesium.Transforms.eastNorthUpToFixedFrame(bounds.center);
  const point = (x: number, y: number) => Cesium.Matrix4.multiplyByPoint(
    transform, new Cesium.Cartesian3(x * spacing, y * spacing, 0), new Cesium.Cartesian3(),
  );
  const grid = new Cesium.PolylineCollection();
  viewer.scene.primitives.add(grid);
  for (let i = -extent; i <= extent; i++) {
    for (const positions of [[point(-extent, i), point(extent, i)], [point(i, -extent), point(i, extent)]]) {
      grid.add({
        positions, width: 1,
        material: Cesium.Material.fromType('Color', { color: Cesium.Color.WHITE.withAlpha(.24) }),
      });
    }
  }
  return {grid, spacing};
}

/** Mount only after Atlas has loaded its Cesium runtime. No Ion, terrain, geocoder,
 * location lookup, tracking URL or third-party map tiles are used by this view. */
export function showGlobe(
  host: HTMLElement, replay: RoomReplay, mode: Mode, thingId: string, select: (thingId: string) => void,
): { dispose(): void; update(mode: Mode, thingId: string): void } {
  const data = globeGeometry(replay);
  if (!data) throw new Error('These visits have no registered positions. Use the room view.');
  const shell = document.createElement('div');
  shell.style.cssText = 'position:relative;width:100%;height:100%;overflow:hidden;background:var(--atlas-bg)';
  const surface = document.createElement('div');
  surface.style.cssText = 'position:absolute;inset:0';
  const tools = document.createElement('div');
  tools.style.cssText = 'position:absolute;top:8px;left:8px;right:8px;display:flex;align-items:flex-start;gap:8px;justify-content:space-between;pointer-events:none';
  const key = document.createElement('div');
  key.style.cssText = 'padding:8px 10px;border-radius:10px;background:rgba(4,22,32,.9);font:600 12px/1.4 system-ui;color:white;max-width:62%;overflow-wrap:anywhere';
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.style.cssText = 'pointer-events:auto;min-height:44px;padding:8px 12px;border-radius:10px;background:var(--atlas-mint,#95dbbe);color:#041620;border:0;font:700 14px system-ui;cursor:pointer';
  tools.append(key, toggle);
  shell.append(surface, tools);
  host.append(shell);
  let viewer: Cesium.Viewer;
  try {
    viewer = new Cesium.Viewer(surface, {
      baseLayer: false, baseLayerPicker: false, geocoder: false, timeline: false, animation: false,
      homeButton: false, fullscreenButton: false, infoBox: false, navigationHelpButton: false,
      selectionIndicator: false, sceneModePicker: false, automaticallyTrackDataSourceClocks: false,
      skyBox: false, terrainProvider: new Cesium.EllipsoidTerrainProvider(), showRenderLoopErrors: false,
      requestRenderMode: true, maximumRenderTimeChange: Infinity, shouldAnimate: false,
    });
  } catch (error) {
    shell.remove();
    throw error;
  }
  let active = true;
  let orbit = false;
  let observer: ResizeObserver | undefined;
  function dispose() {
    if (!active) return;
    active = false;
    observer?.disconnect();
    toggle.onclick = null;
    if (!viewer.isDestroyed()) viewer.destroy();
    shell.remove();
  }
  try {
    const {scene, clock, camera} = viewer;
    const {bounds} = data;
    scene.globe.baseColor = Cesium.Color.fromCssColorString('#12324b');
    scene.screenSpaceCameraController.minimumZoomDistance = .5;
    scene.screenSpaceCameraController.enableTilt = false;
    viewer.canvas.setAttribute('aria-label', 'Georeferenced room observations. Choose a marker or use the object list.');
    clock.startTime = Cesium.JulianDate.fromIso8601(replay.earlier.capturedAt);
    clock.stopTime = Cesium.JulianDate.fromIso8601(replay.later.capturedAt);
    clock.clockRange = Cesium.ClockRange.CLAMPED;
    let noImage = false;
    void layFloor(viewer, () => active && !viewer.isDestroyed(), state => {
      noImage = state === 'missing';
      describe();
      scene.requestRender();
    });
    const {grid, spacing} = addGrid(viewer, bounds);
    const pins = new Cesium.PointPrimitiveCollection();
    const labels = new Cesium.LabelCollection();
    const traces = new Cesium.PolylineCollection();
    scene.primitives.add(traces);
    scene.primitives.add(pins);
    scene.primitives.add(labels);
    const colors = {
      earlier: Cesium.Color.fromCssColorString('#ffc078'),
      later: Cesium.Color.fromCssColorString('#73f5cc'),
      stable: Cesium.Color.fromCssColorString('#a9bcd1'),
    };
    const outline = Cesium.Color.fromCssColorString('#071c27');
    const short = (text: string, limit: number) => text.length > limit ? text.slice(0, limit - 1) + '…' : text;
    const later = new Set(data.marks.filter(m => m.side === 'later').map(m => m.thingId));
    const entries = data.marks.map(mark => {
      const pin = pins.add({
        id: mark, position: mark.position, color: colors[mark.side],
        disableDepthTestDistance: 1_000_000,
      });
      // Only small collections get secondary labels. Keep a single name for a paired sighting.
      const name = data.marks.length > 14 ? undefined : labels.add({
        id: mark, position: mark.position, text: short(mark.label, 16),
        horizontalOrigin: Cesium.HorizontalOrigin.CENTER, verticalOrigin: Cesium.VerticalOrigin.TOP,
        pixelOffset: new Cesium.Cartesian2(0, 13), font: '600 13px sans-serif',
        fillColor: Cesium.Color.WHITE, outlineColor: outline, outlineWidth: 3,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE, disableDepthTestDistance: 1_000_000,
      });
      return {mark, pin, name};
    });
    const moves = data.moves;
    const path = moves.map(move => traces.add({
      id: move, positions: move.positions, width: 7,
      material: Cesium.Material.fromType('PolylineArrow', { color: colors.earlier }),
    }));
    const label = labels.add({
      show: false, position: bounds.center, horizontalOrigin: Cesium.HorizontalOrigin.CENTER,
      verticalOrigin: Cesium.VerticalOrigin.BOTTOM, pixelOffset: new Cesium.Cartesian2(0, -14),
      font: 'bold 15px sans-serif', showBackground: true, backgroundColor: outline.withAlpha(.93),
      disableDepthTestDistance: 1_000_000,
    });
    function describe() {
      key.replaceChildren();
      for (const side of ['earlier','later'] as const) {
        if (mode !== 'both' && side !== mode) continue;
        const line = document.createElement('div');
        line.style.color = colors[side].toCssColorString();
        line.textContent = '● ' + replay[side].capturedAt.slice(0,10) +
          (entries.some(item => item.mark.side === side) ? '' : ' · No mapped sightings');
        key.append(line);
      }
      const detail = document.createElement('div');
      detail.textContent = (orbit ? 'Earth view' : Number(spacing.toPrecision(3)) + ' m grid') +
        (noImage ? ' · Image unavailable' : '');
      key.append(detail);
      toggle.textContent = orbit ? 'Room view' : 'Earth view';
    }

    function update(nextMode: Mode, nextId: string) {
      if (!active) return;
      mode = nextMode;
      thingId = nextId;
      clock.currentTime = Cesium.JulianDate.clone(mode === 'earlier' ? clock.startTime : clock.stopTime);
      const relevant = entries.filter(({mark}) => mode === 'both' || mark.side === mode);
      const paired = relevant.filter(({mark}) => mark.thingId === thingId);
      const chosen = paired[paired.length - 1]?.mark ?? (orbit ? relevant[0]?.mark : undefined);
      for (const {mark, pin, name} of entries) {
        const selected = mark.thingId === thingId;
        pin.show = orbit ? mark === chosen : mode === 'both' || mark.side === mode;
        if (name) name.show = !orbit && pin.show && !selected &&
          (mode !== 'both' || mark.side === 'later' || !later.has(mark.thingId));
        pin.color = mode === 'both' && mark.stable ? colors.stable : colors[mark.side];
        pin.pixelSize = (selected ? 19 : 12) + (mark.side === 'earlier' && mode === 'both' ? 5 : 0);
        pin.outlineColor = selected ? Cesium.Color.WHITE : outline;
        pin.outlineWidth = selected ? 3 : 2;
      }
      label.show = !!chosen;
      if (chosen) {
        label.id = chosen;
        label.position = chosen.position;
        label.text = short(orbit ? replay[chosen.side].room : chosen.label, 28);
      }
      path.forEach((trace, index) => {
        trace.show = mode === 'both' && !orbit;
        trace.width = moves[index].thingId === thingId ? 9 : 5;
      });
      grid.show = !orbit;
      describe();
      scene.requestRender();
    }

    function fit(animated: boolean) {
      viewer.resize();
      camera.cancelFlight();
      const aspect = Math.max(1, surface.clientWidth) / Math.max(1, surface.clientHeight);
      const longest = Math.max(aspect, 1 / aspect);
      const range = orbit ? 16_000_000 * Math.max(1, longest / 1.6) : bounds.radius * 3.25 * longest;
      const offset = new Cesium.HeadingPitchRange(0, -Math.PI / 2, range);
      if (animated && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        camera.flyToBoundingSphere(bounds, { offset, duration: 1.35 });
      } else {
        camera.viewBoundingSphere(bounds, offset);
        camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
      }
      scene.requestRender();
    }
    const handler = viewer.screenSpaceEventHandler;
    handler.removeInputAction(Cesium.ScreenSpaceEventType.LEFT_DOUBLE_CLICK);
    handler.setInputAction((event: {position: Cesium.Cartesian2}) => {
      const hit = scene.pick(event.position, 7, 7)?.id;
      if (hit && typeof hit.thingId === 'string') select(hit.thingId);
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);
    toggle.onclick = () => { orbit = !orbit; update(mode, thingId); fit(true); };
    viewer.scene.renderError.addEventListener(() => {
      if (!active) return;
      key.textContent = 'Globe rendering stopped. Return to the floor view.';
      toggle.disabled = true;
    });
    update(mode, thingId);
    fit(false);
    observer = new ResizeObserver(() => { if (active && surface.clientWidth && surface.clientHeight) fit(false); });
    observer.observe(surface);
    return {dispose, update};
  } catch (error) {
    dispose();
    throw error;
  }
}
