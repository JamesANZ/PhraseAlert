import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));

import {
  FAMOUS_AUTOPOST_PER_DAY,
  FAMOUS_AUTOPOST_PER_RUN,
  selectCandidatesToAutopost,
  startOfUtcDay,
} from "./discover";

const row = (tweetId: string, status = "pending") => ({ tweetId, status });

describe("selectCandidatesToAutopost", () => {
  it("posts at most two new pending drafts when the day still has room", () => {
    const candidates = [
      row("1"),
      row("2"),
      row("3"),
      row("4", "posted"),
      row("manual_9"),
    ];

    const selection = selectCandidatesToAutopost(candidates, 0);

    expect(selection.toPost.map((candidate) => candidate.tweetId)).toEqual([
      "1",
      "2",
    ]);
    expect(selection.skippedForCap.map((candidate) => candidate.tweetId)).toEqual([
      "3",
    ]);
    expect(FAMOUS_AUTOPOST_PER_RUN).toBe(2);
    expect(FAMOUS_AUTOPOST_PER_DAY).toBe(8);
  });

  it("uses only the remaining daily allowance", () => {
    const candidates = [row("1"), row("2"), row("3")];

    const selection = selectCandidatesToAutopost(candidates, 7);

    expect(selection.toPost.map((candidate) => candidate.tweetId)).toEqual([
      "1",
    ]);
    expect(selection.skippedForCap.map((candidate) => candidate.tweetId)).toEqual([
      "2",
      "3",
    ]);
  });

  it("posts nothing once the UTC day is full", () => {
    const candidates = [row("1"), row("2")];

    const selection = selectCandidatesToAutopost(candidates, 8);

    expect(selection.toPost).toEqual([]);
    expect(selection.skippedForCap).toEqual(candidates);
  });

  it("starts the daily window at midnight UTC", () => {
    expect(startOfUtcDay(new Date("2026-11-16T10:47:00.000Z")).toISOString()).toBe(
      "2026-11-16T00:00:00.000Z",
    );
  });
});
