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

/** The item that a packet belongs to: a track is drawn in pieces, `<id>#way` and `<id>#<first point>`. */
export const itemOfPacket = (id: string): string => id.replace(/#(?:way|\d+)$/, '');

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
