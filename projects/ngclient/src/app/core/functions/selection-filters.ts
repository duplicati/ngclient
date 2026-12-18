/**
 * The file tree of the restore and purge pages selects folders and files, and marks what is left out
 * under a selected folder with a leading `-`. Servers that report this API extension take those as
 * filters applied inside the selected paths, in a field of their own.
 */
export const SELECTION_FILTERS_EXTENSION = 'v1:backup:selection-filters';

export type PathSelection = {
  /** The selected paths, a folder ending in `*` */
  paths: string[];
  /** The filters applied inside the paths, each with a leading `-` or `+`; the first match decides */
  filters: string[];
};

const isFilter = (entry: string) => entry.startsWith('-') || entry.startsWith('+');

/** A folder, which ends in a separator, selects everything in it */
const toExpression = (entry: string) => (entry.endsWith('/') || entry.endsWith('\\') ? `${entry}*` : entry);

/** True if the exclusion, `-` and an expression from {@link toExpression}, matches the path */
const excludes = (exclusion: string, path: string) => {
  const expression = exclusion.slice(1);
  return expression.endsWith('*') ? path.startsWith(expression.slice(0, -1)) : path === expression;
};

/**
 * Splits the entries of the file tree into the selected paths and the filters applied inside them.
 *
 * The filters apply to every selected entry, so a path selected inside a folder that is left out,
 * such as a file the restore needs, gets a `+` filter ahead of the exclusions to keep it.
 */
export function toPathSelection(entries: readonly string[]): PathSelection {
  const expressions = entries.filter((entry) => entry !== '').map(toExpression);
  const paths = expressions.filter((entry) => !isFilter(entry));
  const filters = expressions.filter(isFilter);
  const exclusions = filters.filter((filter) => filter.startsWith('-'));
  const kept = paths.filter((path) => exclusions.some((exclusion) => excludes(exclusion, path))).map((x) => `+${x}`);

  return { paths, filters: [...kept, ...filters] };
}

/**
 * The entries as the request sends them: as paths and filters when the server takes filters, or else as
 * paths only, the way they were always sent. An older server reads a filter as a path that matches
 * nothing, so what is left out is still included, as it was before.
 */
export function toRequestSelection(entries: readonly string[], serverTakesFilters: boolean): PathSelection {
  const selection = toPathSelection(entries);
  if (serverTakesFilters && selection.paths.length > 0 && selection.filters.length > 0) return selection;

  return { paths: entries.map(toExpression), filters: [] };
}
