import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WatchRow } from "@/lib/watches";

const completeJson = vi.hoisted(() => vi.fn());
const persistWatchCategories = vi.hoisted(() => vi.fn());

vi.mock("@/lib/inference", () => ({ completeJson }));
vi.mock("@/lib/watches", () => ({ persistWatchCategories }));

import { ensureWatchCategories } from "./categorize";

function makeWatch(category?: string): WatchRow {
  return {
    id: "watch-1",
    userId: "user-1",
    rawInput: "Tell me when the Fed cuts rates",
    spec: {
      clarified_statement: "The Federal Reserve cuts interest rates",
      category,
    } as WatchRow["spec"],
    status: "watching",
    createdAt: "2026-01-01T00:00:00.000Z",
    triggeredAt: null,
    lastActivityAt: null,
    lastViewedAt: null,
    shareToken: null,
    searchGroupId: "watch-1",
    starred: false,
  };
}

describe("ensureWatchCategories", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    persistWatchCategories.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("backs off a failed classification instead of retrying every render", async () => {
    vi.useFakeTimers();
    completeJson.mockRejectedValue(new Error("model unavailable"));

    await ensureWatchCategories([makeWatch()], "backoff-user");
    await ensureWatchCategories([makeWatch()], "backoff-user");
    expect(completeJson).toHaveBeenCalledTimes(1);
    expect(persistWatchCategories).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(15 * 60 * 1000);
    await ensureWatchCategories([makeWatch()], "backoff-user");
    expect(completeJson).toHaveBeenCalledTimes(2);
  });

  it("coalesces concurrent backfills for the same user", async () => {
    let resolveCompletion: ((value: { parsed: unknown }) => void) | undefined;
    completeJson.mockReturnValue(
      new Promise((resolve) => {
        resolveCompletion = resolve;
      }),
    );

    const first = ensureWatchCategories([makeWatch()], "concurrent-user");
    const second = ensureWatchCategories([makeWatch()], "concurrent-user");
    resolveCompletion?.({
      parsed: { assignments: [{ id: "watch-1", category: "finance" }] },
    });

    const [firstResult, secondResult] = await Promise.all([first, second]);
    expect(completeJson).toHaveBeenCalledTimes(1);
    expect(persistWatchCategories).toHaveBeenCalledTimes(1);
    expect(firstResult[0]?.spec.category).toBe("Finance");
    expect(secondResult[0]?.spec.category).toBe("Finance");
  });

  it("persists and returns successful category assignments", async () => {
    completeJson.mockResolvedValue({
      parsed: { assignments: [{ id: "watch-1", category: "finance" }] },
    });

    const result = await ensureWatchCategories([makeWatch()], "success-user");

    expect(persistWatchCategories).toHaveBeenCalledWith("success-user", [
      { id: "watch-1", category: "Finance" },
    ]);
    expect(result[0]?.spec.category).toBe("Finance");
  });
});
