/**
 * @title Watch category helpers
 * @notice Pure grouping, search, and label-normalization for dashboard lists.
 * @dev Safe to import from client components. HF classify lives in lib/categorize.ts.
 */

/** @notice Fallback bucket when the model omits or rejects a keyword. */
export const UNCATEGORIZED = "Other";

/**
 * @notice Normalize a model or stored category into a stable list heading.
 * @dev Empty values become Other. Caps 3 words / 40 chars. Preserves short acronyms.
 */
export function normalizeCategory(value?: string | null): string {
  const cleaned = (value ?? "")
    .replace(/["'`]/g, "")
    .replace(/[_/|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return UNCATEGORIZED;

  const words = cleaned
    .split(" ")
    .slice(0, 3)
    .map((word) => {
      if (
        word.length <= 4 &&
        word === word.toUpperCase() &&
        /[A-Z]/.test(word)
      ) {
        return word;
      }
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    });

  return words.join(" ").slice(0, 40) || UNCATEGORIZED;
}

/**
 * @notice Map model assignments onto the requested ids; missing ids become Other.
 */
export function applyCategoryAssignments(
  ids: string[],
  assignments: { id: string; category: string }[],
): Map<string, string> {
  const byId = new Map(
    assignments.map((row) => [row.id, normalizeCategory(row.category)]),
  );
  const result = new Map<string, string>();
  for (const id of ids) {
    result.set(id, byId.get(id) ?? UNCATEGORIZED);
  }
  return result;
}

/**
 * @notice True when no keyword is selected or the watch's category matches.
 */
export function watchMatchesKeyword(
  watch: { category?: string | null },
  keyword: string | null | undefined,
): boolean {
  if (!keyword) return true;
  return normalizeCategory(watch.category) === normalizeCategory(keyword);
}

/**
 * @notice Unique normalized keywords in a list. Other sorts last; otherwise A–Z.
 */
export function listWatchKeywords<T extends { category?: string | null }>(
  watches: T[],
): string[] {
  const unique = [
    ...new Set(watches.map((watch) => normalizeCategory(watch.category))),
  ];
  return unique.sort((a, b) => {
    if (a === UNCATEGORIZED) return 1;
    if (b === UNCATEGORIZED) return -1;
    return a.localeCompare(b);
  });
}

/**
 * @notice True when query is empty or matches phrase, clarification, or category.
 */
export function watchMatchesQuery(
  watch: {
    rawInput: string;
    clarifiedStatement: string;
    category?: string | null;
  },
  query: string,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const haystacks = [
    watch.rawInput,
    watch.clarifiedStatement,
    normalizeCategory(watch.category),
  ];
  return haystacks.some((text) => text.toLowerCase().includes(q));
}

export interface WatchCategoryGroup<T> {
  category: string;
  watches: T[];
}

/**
 * @notice Group watches by normalized category. Other sorts last; otherwise A–Z.
 * @dev Preserves input order inside each group.
 */
export function groupWatchesByCategory<T extends { category?: string | null }>(
  watches: T[],
): WatchCategoryGroup<T>[] {
  const groups = new Map<string, T[]>();
  for (const watch of watches) {
    const category = normalizeCategory(watch.category);
    const list = groups.get(category);
    if (list) list.push(watch);
    else groups.set(category, [watch]);
  }

  return [...groups.entries()]
    .sort(([a], [b]) => {
      if (a === UNCATEGORIZED) return 1;
      if (b === UNCATEGORIZED) return -1;
      return a.localeCompare(b);
    })
    .map(([category, grouped]) => ({ category, watches: grouped }));
}

/** @notice Stable DOM id for a category heading. */
export function categoryHeadingId(category: string): string {
  return `watch-group-${normalizeCategory(category)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")}`;
}
