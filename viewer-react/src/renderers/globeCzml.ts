/**
 * Which CZML packets the globe draws itself, and which the memory-pin layer
 * already stands in for.
 *
 * Extracted from `CesiumStoryViewer` so the rule is testable without a DOM or a
 * WebGL context. It is worth testing: the previous version of this filter was a
 * one-liner that silently dropped every drawn shape and every imported KML or
 * GeoJSON feature, and nothing caught it because the import path was correct at
 * every other layer — the features were parsed, merged into the story, and
 * exported back to KML faithfully. They were simply never rendered.
 */
import type * as Cesium from 'cesium';

/** The subset of a CZML packet this decision reads. */
export interface CzmlLike {
  id?: unknown;
  position?: unknown;
  model?: unknown;
  polyline?: unknown;
  polygon?: unknown;
  point?: unknown;
  billboard?: unknown;
}

/** The item that a packet belongs to. A track is drawn as `<id>#way` and in pieces, `<id>#piece0` and so on,
 * and the holes in an area have an outline of their own, `<id>#hole0`. Files have ids such as `trail#2`. */
export const itemOfPacket = (id: string): string => id.replace(/#(?:way|(?:piece|hole)\d+)$/, '');

/**
 * `leftOut` are items that something else on the globe draws, or that are switched
 * off under "What's shown".
 *
 * `passthroughIds` are story items with no scene of their own. `deriveModel`
 * builds the memory list from `story.scenes`, so an item that no scene
 * references has no pin representing it — dropping its packet here would mean
 * it never appears at all.
 *
 * `showImages` gates one further case within that: a passthrough photo or
 * video does not fall back to the plain point every other passthrough item
 * gets — `storyToCzml` gives it a real image billboard instead. That used to
 * reach the globe unconditionally the moment an upload had no scene, with no
 * way to turn it back off. Off by default; the caller opts back in.
 */
export function keepForGlobe(
  packet: CzmlLike,
  passthroughIds: ReadonlySet<string>,
  opts: { showImages?: boolean; leftOut?: ReadonlySet<string> } = {},
): boolean {
  // The document packet carries the clock. Without it the viewer has no
  // timeline to scrub.
  if (packet.id === 'document') return true;

  const id = String(packet.id);
  if (opts.leftOut?.has(id) || opts.leftOut?.has(itemOfPacket(id))) return false;

  // 3D models and the moving point of a track have never had a pin equivalent.
  if (packet.model !== undefined || (packet.position as { epoch?: unknown } | undefined)?.epoch !== undefined) return true;

  // Neither has any drawn geometry: the pin layer draws points and its own
  // journey route, never a story's tracks, polylines or polygons.
  if (packet.polyline !== undefined || packet.polygon !== undefined) return true;

  // A photo/video's image is opt-in — see the doc comment above.
  if (packet.billboard !== undefined && !opts.showImages) return false;

  // Anything else — points, billboards, labels — is a located memory the pin
  // layer redraws interactively, unless it is one of the sceneless items above.
  return packet.id !== undefined && passthroughIds.has(id);
}

/** Whether two parts of a document say the same. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((part, i) => same(part, b[i]));
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const parts = Object.entries(a);
  return parts.length === Object.keys(b).length && parts.every(([key, part]) => same(part, (b as Record<string, unknown>)[key]));
}

/**
 * Cesium makes all entities anew when it loads a document, but its visualizers only hear of the ids that came
 * or went. For an id that stayed they would go on with the old entity, in its old place and at its old time.
 * So whatever differs from the document before is taken away and put back.
 */
export function redrawChanged(
  entities: Cesium.EntityCollection, before: readonly CzmlLike[], now: readonly CzmlLike[],
): void {
  const old = new Map(before.map((packet) => [packet.id, packet]));
  const changed = new Set(now
    .filter((packet) => old.has(packet.id) && !same(old.get(packet.id), packet))
    .flatMap(({ id }) => entities.getById(String(id)) ?? []));
  const forAll = (change: (entity: Cesium.Entity) => void) => {
    entities.suspendEvents();
    changed.forEach(change);
    entities.resumeEvents();
  };
  forAll((entity) => entities.remove(entity));
  forAll((entity) => entities.add(entity));
}
