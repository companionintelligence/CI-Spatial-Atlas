import * as Cesium from 'cesium';
import { standsOnGround } from '@companion-atlas/story';
import { cropNoteLabel } from '../authoring/draft.js';
import { pinGraphics, pinLabel } from '../authoring/entities.js';
import { isGalleryIcon } from '../authoring/icons.js';
import { PIN_PREFIX } from '../authoring/ids.js';
import { toCartesian } from '../authoring/pick.js';
import type { FilePlace } from '../story/filePlaces.js';

/**
 * The pins and notes of opened files and of somebody's story (see `story/filePlaces.ts`). They look like
 * the ones that are drawn here. Lines, areas and tracks come with the story's own data source.
 */
type PinPlace = FilePlace & { item: { type: 'marker' | 'note' } };
export const isPin = (place: FilePlace): place is PinPlace => place.item.type === 'marker' || place.item.type === 'note';

/** With more pins than this, only the chosen one has its name beside it. */
const NAMED = 60;

function pinEntity(place: PinPlace, chosen: boolean, named: boolean): Cesium.Entity.ConstructorOptions {
  const { item } = place;
  // A file cannot make Atlas load a picture from an address of its choice.
  const icon = item.type === 'marker' && isGalleryIcon(item.icon) ? item.icon : null;
  const { point, billboard } = pinGraphics(item, chosen, icon);
  // The elevation in a file would leave a pin in the air wherever the map has no mountains.
  const heightReference = standsOnGround(item.position)
    ? Cesium.HeightReference.CLAMP_TO_GROUND : Cesium.HeightReference.NONE;
  return {
    id: `${PIN_PREFIX}${place.id}`,
    position: toCartesian(item.position),
    ...(billboard ? { billboard: { ...billboard, heightReference } } : { point: { ...point, heightReference } }),
    // `pinNames` shows it where there is room.
    ...(named || chosen ? { label: { ...pinLabel(cropNoteLabel(place.name, 28)), heightReference, show: false } } : {}),
  };
}

export function buildPinLayer(places: readonly FilePlace[], chosen: string | null): Cesium.CustomDataSource {
  const ds = new Cesium.CustomDataSource('atlas-pins');
  const pins = places.filter(isPin);
  for (const place of pins) ds.entities.add(pinEntity(place, place.id === chosen, pins.length <= NAMED));
  return ds;
}

/** Draw the pin that was chosen and the one that was before. All others stay as they are. */
export function choosePin(
  ds: Cesium.CustomDataSource, places: readonly FilePlace[], before: string | null, chosen: string | null,
): void {
  if (before === chosen) return;
  for (const place of places) {
    if ((place.id !== before && place.id !== chosen) || !isPin(place)) continue;
    const old = ds.entities.getById(`${PIN_PREFIX}${place.id}`);
    if (!old) continue;
    // Behind the globe it stays hidden: nobody looks again before the camera moves.
    const { show } = old;
    const named = ds.entities.values.length <= NAMED;
    ds.entities.remove(old);
    ds.entities.add({ ...pinEntity(place, place.id === chosen, named), show });
  }
}

interface Box { left: number; top: number; right: number; bottom: number }
const apart = (a: Box, b: Box) => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;

const LABEL_HEIGHT = 26;

/**
 * Shows the names of the pins wherever they cover neither another pin nor another name: the chosen one
 * first, then in the order of the file. The rest is a press away, in the card of the pin.
 */
export function pinNames(source: Cesium.CustomDataSource, scene: Cesium.Scene, chosen: () => string | null) {
  const view = new Cesium.Matrix4();
  const projection = new Cesium.Matrix4();
  const world = new Cesium.Cartesian3();
  const halves = new Map<string, number>();
  const placed = new WeakMap<Cesium.Entity, string>();
  let measure: CanvasRenderingContext2D | null = null;
  let last: string | null | undefined;
  let width = 0, height = 0;

  const halfWidth = (text: string): number => {
    let half = halves.get(text);
    if (half === undefined) {
      measure ??= document.createElement('canvas').getContext('2d');
      if (!measure) return Infinity;
      measure.font = '600 13px Manrope, sans-serif';
      half = Math.ceil(measure.measureText(text).width / 2) + 8;
      halves.set(text, half);
    }
    return half;
  };
  const put = (pin: Cesium.Entity, x: number, y: number | undefined) => {
    const where = y === undefined ? '' : `${x} ${y}`;
    if ((placed.get(pin) ?? '') === where) return;
    placed.set(pin, where);
    pin.label!.show = new Cesium.ConstantProperty(y !== undefined);
    if (y !== undefined) pin.label!.pixelOffset = new Cesium.ConstantProperty(new Cesium.Cartesian2(x, y));
  };

  return (time: Cesium.JulianDate) => {
    const { camera, canvas } = scene;
    const id = chosen();
    const matrix = camera.frustum.projectionMatrix;
    if (last === id && width === canvas.clientWidth && height === canvas.clientHeight &&
      Cesium.Matrix4.equals(view, camera.viewMatrix) && Cesium.Matrix4.equals(projection, matrix)) return;
    last = id;
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    Cesium.Matrix4.clone(camera.viewMatrix, view);
    Cesium.Matrix4.clone(matrix, projection);

    const spots: { pin: Cesium.Entity; x: number; y: number; body: Box }[] = [];
    for (const pin of source.entities.values) {
      if (!pin.label) continue;
      const at = pin.isShowing && pin.position?.getValue(time, world)
        && scene.cartesianToCanvasCoordinates(world, new Cesium.Cartesian2());
      if (!at || at.x < 0 || at.x > width || at.y < 0 || at.y > height) { put(pin, 0, undefined); continue; }
      const { x, y } = at;
      const body = pin.billboard
        ? { left: x - 14, top: y - 28, right: x + 14, bottom: y } : { left: x - 8, top: y - 8, right: x + 8, bottom: y + 8 };
      if (pin.id === `${PIN_PREFIX}${id}`) spots.unshift({ pin, x, y, body });
      else spots.push({ pin, x, y, body });
    }
    const names: Box[] = [];
    for (const spot of spots) {
      const { pin, x, y, body } = spot;
      const first = pin.id === `${PIN_PREFIX}${id}`;
      const half = halfWidth(pin.label!.text!.getValue(time));
      const dx = Math.round(Cesium.Math.clamp(x, Math.min(half + 4, width / 2), Math.max(width - half - 4, width / 2)) - x);
      const slots = [body.top - y - 8, body.bottom - y + 8 + LABEL_HEIGHT];
      const box = (dy: number): Box =>
        ({ left: x + dx - half, top: y + dy - LABEL_HEIGHT, right: x + dx + half, bottom: y + dy });
      const free = slots.find((dy) => {
        const label = box(dy);
        return label.top >= 0 && label.bottom <= height && names.every((name) => apart(label, name))
          && spots.every((other) => other === spot || apart(label, other.body));
      });
      const dy = free ?? (first ? slots[body.top < LABEL_HEIGHT + 8 ? 1 : 0] : undefined);
      put(pin, dx, dy);
      if (dy !== undefined) names.push(box(dy));
    }
  };
}
