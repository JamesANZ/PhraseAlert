import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));

import {
  buildFamousDiscoveryQuery,
  famousAccountPostText,
  DEFAULT_FAMOUS_HANDLES,
  discoveryHandlesForRun,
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
    expect(
      selection.skippedForCap.map((candidate) => candidate.tweetId),
    ).toEqual(["3"]);
    expect(FAMOUS_AUTOPOST_PER_RUN).toBe(2);
    expect(FAMOUS_AUTOPOST_PER_DAY).toBe(8);
  });

  it("uses only the remaining daily allowance", () => {
    const candidates = [row("1"), row("2"), row("3")];

    const selection = selectCandidatesToAutopost(candidates, 7);

    expect(selection.toPost.map((candidate) => candidate.tweetId)).toEqual([
      "1",
    ]);
    expect(
      selection.skippedForCap.map((candidate) => candidate.tweetId),
    ).toEqual(["2", "3"]);
  });

  it("posts nothing once the UTC day is full", () => {
    const candidates = [row("1"), row("2")];

    const selection = selectCandidatesToAutopost(candidates, 8);

    expect(selection.toPost).toEqual([]);
    expect(selection.skippedForCap).toEqual(candidates);
  });

  it("starts the daily window at midnight UTC", () => {
    expect(
      startOfUtcDay(new Date("2026-11-16T10:47:00.000Z")).toISOString(),
    ).toBe("2026-11-16T00:00:00.000Z");
  });
});

describe("famous discovery search", () => {
  it("rotates five accounts every two hours", () => {
    const first = discoveryHandlesForRun(new Date("2026-11-16T00:30:00.000Z"));
    const next = discoveryHandlesForRun(new Date("2026-11-16T02:30:00.000Z"));

    expect(first).toEqual(DEFAULT_FAMOUS_HANDLES.slice(0, 5));
    expect(next).toEqual(DEFAULT_FAMOUS_HANDLES.slice(5, 10));
    expect(first.some((handle) => next.includes(handle))).toBe(false);
  });

  it("searches future-looking posts instead of rare wish phrases", () => {
    const query = buildFamousDiscoveryQuery(["elonmusk", "@sama"]);

    expect(query).toContain("from:elonmusk OR from:sama");
    expect(query).toContain("will");
    expect(query).toContain("-is:retweet -is:reply");
    expect(query).not.toContain("wonder when");
    expect(query).not.toContain("wake me up when");
  });

  it("posts on the PhraseAlert timeline without mentioning the author", () => {
    const text = famousAccountPostText({
      draftReply:
        "Set up a live alert for this (1/3 free alerts active for @balajis): https://phrasealert.com/a/abc\n\nI'll reply here when credible evidence confirms it happened.",
      tweetUrl: "https://x.com/balajis/status/123",
    });

    expect(text).not.toContain("@");
    expect(text).toContain("I'll post here");
    expect(text.endsWith("https://x.com/balajis/status/123")).toBe(true);
    expect(text.length).toBeLessThanOrEqual(280);
  });
});
