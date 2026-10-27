/**
 * @title Watch category inference
 * @notice Assigns grouping keywords with the Hugging Face chat model and persists them.
 * @dev Server-only. Dashboard backfill and compile both reuse normalizeCategory.
 */
import {
  applyCategoryAssignments,
  normalizeCategory,
  UNCATEGORIZED,
} from "@/lib/category";
import { completeJson } from "@/lib/inference";
import { persistWatchCategories, type WatchRow } from "@/lib/watches";
import { z } from "zod";

const CategoryAssignmentSchema = z.object({
  assignments: z.array(
    z.object({
      id: z.string().min(1),
      category: z.string().min(1).max(80),
    }),
  ),
});

/** @dev Preferred buckets so similar watches land on the same keyword. */
export const PREFERRED_CATEGORIES = [
  "Sports",
  "Finance",
  "Politics",
  "Weather",
  "Technology",
  "Law",
  "Health",
  "Travel",
  "Entertainment",
  "Science",
] as const;

const CATEGORY_SYSTEM = `You assign a short grouping keyword to event-watch phrases so they can be listed together.
Return ONLY valid JSON:
{
  "assignments": [
    { "id": "watch_id", "category": "Sports" }
  ]
}

Rules:
- category is 1-2 words, Title Case. Keep short acronyms (AFL, Fed, US) uppercase.
- Group similar topics under the SAME keyword. Do not invent a unique label per watch.
- Prefer these when they fit: ${PREFERRED_CATEGORIES.join(", ")}
- If none fit, invent a concise domain keyword (not a sentence, not the full phrase).
- Every input id must appear exactly once.`;

export interface CategorizeItem {
  id: string;
  rawInput: string;
  clarifiedStatement: string;
}

/**
 * @notice Classify watches with the HF chat model. One call for the whole batch.
 * @dev Reuses existingCategories so new labels stay consistent with saved ones.
 */
export async function categorizeWatches(
  items: CategorizeItem[],
  existingCategories: string[] = [],
): Promise<Map<string, string>> {
  if (items.length === 0) return new Map();

  const known = [
    ...new Set(
      [
        ...PREFERRED_CATEGORIES,
        ...existingCategories.map(normalizeCategory),
      ].filter((c) => c !== UNCATEGORIZED),
    ),
  ];

  const userPrompt = `Existing categories to reuse when they fit: ${
    known.length > 0 ? known.join(", ") : "(none yet)"
  }

Classify these watches:
${items
  .map(
    (item) =>
      `- id: ${item.id}\n  phrase: ${item.rawInput}\n  clarified: ${item.clarifiedStatement}`,
  )
  .join("\n")}`;

  try {
    const { parsed } = await completeJson<unknown>(CATEGORY_SYSTEM, userPrompt);
    const body = CategoryAssignmentSchema.parse(parsed);
    if (body.assignments.length === 0) return new Map();
    return applyCategoryAssignments(
      items.map((item) => item.id),
      body.assignments,
    );
  } catch (err) {
    console.warn("[category] HF classify failed; leaving uncategorized", err);
    return new Map();
  }
}

const CATEGORY_RETRY_COOLDOWN_MS = 15 * 60 * 1000;
const categoryRetryAfter = new Map<string, number>();
const categoryBackfills = new Map<string, Promise<WatchRow[]>>();

/**
 * @notice Backfill missing categories on a user's watches and persist them.
 * @dev Coalesces concurrent requests and backs off failed model or database calls.
 */
export async function ensureWatchCategories(
  watches: WatchRow[],
  userId: string,
): Promise<WatchRow[]> {
  const missing = watches.filter((watch) => !watch.spec.category?.trim());
  if (missing.length === 0) return watches;

  const running = categoryBackfills.get(userId);
  if (running) return running;
  if ((categoryRetryAfter.get(userId) ?? 0) > Date.now()) return watches;

  const backfill = (async () => {
    // Set the cooldown before the model call so overlapping requests cannot stampede it.
    categoryRetryAfter.set(userId, Date.now() + CATEGORY_RETRY_COOLDOWN_MS);
    const existing = [
      ...new Set(
        watches
          .map((watch) => watch.spec.category)
          .filter((category): category is string => Boolean(category?.trim()))
          .map(normalizeCategory),
      ),
    ];

    const assigned = await categorizeWatches(
      missing.map((watch) => ({
        id: watch.id,
        rawInput: watch.rawInput,
        clarifiedStatement: watch.spec.clarified_statement,
      })),
      existing,
    );

    if (assigned.size === 0) return watches;

    try {
      await persistWatchCategories(
        userId,
        [...assigned.entries()].map(([id, category]) => ({ id, category })),
      );
      categoryRetryAfter.delete(userId);
    } catch (err) {
      console.warn("[category] failed to persist categories", err);
    }

    return watches.map((watch) => {
      const category = assigned.get(watch.id);
      if (!category) return watch;
      return { ...watch, spec: { ...watch.spec, category } };
    });
  })();

  categoryBackfills.set(userId, backfill);
  try {
    return await backfill;
  } finally {
    if (categoryBackfills.get(userId) === backfill) {
      categoryBackfills.delete(userId);
    }
  }
}
