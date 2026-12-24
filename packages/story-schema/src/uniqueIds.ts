/**
 * Ids are the join key that scenes reference, so they must be unique within a
 * Story, but a file is free to repeat one. The first keeps it, and the others
 * become `id__2`, `id__3` and so on.
 *
 * Kept XML NCName-safe (letters, digits, `.`, `-`, `_`) because `storyToKml`
 * writes an item id straight into a Placemark's `xsd:ID` attribute, which
 * rejects `#` and most punctuation.
 */
export function uniqueIds(): (want: string) => string {
  const used = new Set<string>();
  // Counting from 2 for every item took minutes for a file that gives thousands the same id.
  const next = new Map<string, number>();
  return (want) => {
    let id = want;
    let n = next.get(want) ?? 2;
    for (; used.has(id); n += 1) id = `${want}__${n}`;
    next.set(want, n);
    used.add(id);
    return id;
  };
}
