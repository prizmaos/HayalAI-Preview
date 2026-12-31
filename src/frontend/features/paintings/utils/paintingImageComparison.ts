type LocalImageCandidate = {
  fileEntryId: string;
  mediaType: string;
  uri: string;
};

const rasterTypes = new Set([
  'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif',
  'image/heic', 'image/heif', 'image/bmp', 'image/tiff',
]);

/** Images are already resolved by the managed file service. Never load URLs,
 * embedded SVG resources, externally owned content URIs, or arbitrary media. */
export function localComparisonImage(image: LocalImageCandidate): boolean {
  return (
    Boolean(image.fileEntryId) &&
    rasterTypes.has(image.mediaType.toLowerCase().trim()) &&
    /^file:\/\/\/[^\s\x00-\x1f\x7f]/.test(image.uri) &&
    !/[\x00-\x1f\x7f]/.test(image.uri)
  );
}

export function comparisonImageIds(
  nodes: Iterable<{ images: readonly LocalImageCandidate[] }>,
): string[] {
  const ids = new Set<string>();
  for (const node of nodes) {
    for (const image of node.images) {
      if (localComparisonImage(image)) ids.add(image.fileEntryId);
    }
  }
  return [...ids];
}

export function toggleComparisonSelection(
  current: ReadonlySet<string>,
  id: string,
  eligible: readonly string[],
): ReadonlySet<string> {
  const next = new Set([...current].filter((item) => eligible.includes(item)));
  if (next.has(id)) next.delete(id);
  else if (eligible.includes(id) && next.size < 2) next.add(id);
  return next;
}

export function comparisonPair(
  selected: ReadonlySet<string>,
  eligible: readonly string[],
): readonly [string, string] | null {
  if (selected.size !== 2) return null;
  const [first, second] = selected;
  if (!first || !second || !eligible.includes(first) || !eligible.includes(second)) return null;
  return [first, second];
}
