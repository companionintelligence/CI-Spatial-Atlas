type AttributionEvent = 'load-tileset' | 'tile-visibility-change';

export interface TileAttributionFeed {
  read(): readonly { type: string; value: unknown }[];
  listen(event: AttributionEvent, callback: () => void): () => void;
}

/** Collect visible-tile credits once per tile update, and only publish changes. */
export function watchTileAttributions(
  feed: TileAttributionFeed | null,
  extra: readonly string[],
  publish: (lines: string[]) => void,
): () => void {
  let live = true;
  let queued = false;
  let previous: string[] | null = null;
  const flush = () => {
    const lines = [...extra, ...(feed?.read() ?? [])
      .filter((attribution) => attribution.type === 'string' && attribution.value)
      .map((attribution) => String(attribution.value))];
    if (previous?.length === lines.length && previous.every((line, i) => line === lines[i])) return;
    previous = lines;
    publish(lines);
  };
  const schedule = () => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      if (live) flush();
    });
  };
  flush();
  const stopRoot = feed?.listen('load-tileset', schedule);
  const stopVisibility = feed?.listen('tile-visibility-change', schedule);
  return () => {
    live = false;
    stopRoot?.();
    stopVisibility?.();
  };
}
