import { describe, expect, it } from "vitest";
import { groupWatchesByCategory } from "./category";
import {
  groupWatchesForDashboard,
  isWatchUnread,
  NEW_FINDINGS_GROUP,
  sortWatchesByAdded,
  sortWatchesByRecency,
  sortWatchesForDashboard,
} from "./watch-unread";

describe("isWatchUnread", () => {
  it("is false when no findings have been written", () => {
    expect(
      isWatchUnread({
        createdAt: "2026-08-01T00:00:00.000Z",
        lastActivityAt: null,
        lastViewedAt: null,
      }),
    ).toBe(false);
  });

  it("is true when findings exist and the alert has never been opened", () => {
    expect(
      isWatchUnread({
        createdAt: "2026-08-01T00:00:00.000Z",
        lastActivityAt: "2026-08-23T01:00:00.000Z",
        lastViewedAt: null,
      }),
    ).toBe(true);
  });

  it("is true when findings are newer than the last view", () => {
    expect(
      isWatchUnread({
        createdAt: "2026-08-01T00:00:00.000Z",
        lastActivityAt: "2026-08-23T03:00:00.000Z",
        lastViewedAt: "2026-08-23T02:00:00.000Z",
      }),
    ).toBe(true);
  });

  it("is false after the user opens the alert", () => {
    expect(
      isWatchUnread({
        createdAt: "2026-08-01T00:00:00.000Z",
        lastActivityAt: "2026-08-23T01:00:00.000Z",
        lastViewedAt: "2026-08-23T01:00:00.000Z",
      }),
    ).toBe(false);
  });
});

describe("sortWatchesByRecency", () => {
  it("puts the most recently updated alert first", () => {
    const sorted = sortWatchesByRecency([
      {
        id: "old",
        createdAt: "2026-08-01T00:00:00.000Z",
        lastActivityAt: null,
      },
      {
        id: "mid",
        createdAt: "2026-08-02T00:00:00.000Z",
        lastActivityAt: "2026-08-10T00:00:00.000Z",
      },
      {
        id: "new",
        createdAt: "2026-08-03T00:00:00.000Z",
        lastActivityAt: "2026-08-20T00:00:00.000Z",
      },
    ]);
    expect(sorted.map((watch) => watch.id)).toEqual(["new", "mid", "old"]);
  });
});

describe("sortWatchesByAdded", () => {
  const watches = [
    { id: "mid", createdAt: "2026-08-02T00:00:00.000Z" },
    { id: "newest", createdAt: "2026-08-09T00:00:00.000Z" },
    { id: "oldest", createdAt: "2026-07-01T00:00:00.000Z" },
  ];

  it("puts the most recently added alert first", () => {
    expect(sortWatchesByAdded(watches, "newest").map((watch) => watch.id)).toEqual([
      "newest",
      "mid",
      "oldest",
    ]);
  });

  it("puts the earliest added alert first", () => {
    expect(sortWatchesByAdded(watches, "oldest").map((watch) => watch.id)).toEqual([
      "oldest",
      "mid",
      "newest",
    ]);
  });

  it("breaks equal timestamps by id without mutating the input", () => {
    const tied = [
      { id: "b", createdAt: "2026-08-02T00:00:00.000Z" },
      { id: "a", createdAt: "2026-08-02T00:00:00.000Z" },
    ];
    expect(sortWatchesByAdded(tied, "newest").map((watch) => watch.id)).toEqual([
      "a",
      "b",
    ]);
    expect(tied.map((watch) => watch.id)).toEqual(["b", "a"]);
  });
});

describe("sortWatchesForDashboard", () => {
  it("puts starred alerts ahead of newer unstarred ones", () => {
    const sorted = sortWatchesForDashboard([
      {
        id: "new",
        createdAt: "2026-08-03T00:00:00.000Z",
        lastActivityAt: "2026-08-20T00:00:00.000Z",
        starred: false,
      },
      {
        id: "starred-old",
        createdAt: "2026-08-01T00:00:00.000Z",
        lastActivityAt: null,
        starred: true,
      },
    ]);
    expect(sorted.map((watch) => watch.id)).toEqual(["starred-old", "new"]);
  });
});

describe("groupWatchesForDashboard", () => {
  it("stacks unread alerts above category groups", () => {
    const groups = groupWatchesForDashboard(
      [
        {
          id: "read-sports",
          createdAt: "2026-08-01T00:00:00.000Z",
          lastActivityAt: "2026-08-10T00:00:00.000Z",
          lastViewedAt: "2026-08-10T00:00:00.000Z",
          category: "Sports",
        },
        {
          id: "unread-finance",
          createdAt: "2026-08-02T00:00:00.000Z",
          lastActivityAt: "2026-08-23T03:00:00.000Z",
          lastViewedAt: null,
          category: "Finance",
        },
        {
          id: "unread-sports",
          createdAt: "2026-08-03T00:00:00.000Z",
          lastActivityAt: "2026-08-23T04:00:00.000Z",
          lastViewedAt: "2026-08-20T00:00:00.000Z",
          category: "Sports",
        },
      ],
      groupWatchesByCategory,
    );

    expect(groups.map((group) => group.category)).toEqual([
      NEW_FINDINGS_GROUP,
      "Sports",
    ]);
    expect(groups[0]?.unread).toBe(true);
    expect(groups[0]?.watches.map((watch) => watch.id)).toEqual([
      "unread-sports",
      "unread-finance",
    ]);
    expect(groups[1]?.watches.map((watch) => watch.id)).toEqual([
      "read-sports",
    ]);
  });

  it("orders groups and alerts by when they were added", () => {
    const watches = [
      {
        id: "finance-new",
        createdAt: "2026-08-08T00:00:00.000Z",
        lastActivityAt: "2026-08-08T00:00:00.000Z",
        lastViewedAt: "2026-08-08T00:00:00.000Z",
        category: "Finance",
      },
      {
        id: "sports-old",
        createdAt: "2026-07-01T00:00:00.000Z",
        lastActivityAt: "2026-08-10T00:00:00.000Z",
        lastViewedAt: "2026-08-10T00:00:00.000Z",
        category: "Sports",
      },
      {
        id: "sports-new",
        createdAt: "2026-08-09T00:00:00.000Z",
        lastActivityAt: "2026-08-09T00:00:00.000Z",
        lastViewedAt: "2026-08-09T00:00:00.000Z",
        category: "Sports",
      },
      {
        id: "unread-old",
        createdAt: "2026-06-01T00:00:00.000Z",
        lastActivityAt: "2026-08-23T03:00:00.000Z",
        lastViewedAt: null,
        category: "Finance",
      },
      {
        id: "weather-old",
        createdAt: "2026-06-15T00:00:00.000Z",
        lastActivityAt: "2026-06-15T00:00:00.000Z",
        lastViewedAt: "2026-06-15T00:00:00.000Z",
        category: "Weather",
      },
    ];

    const newest = groupWatchesForDashboard(
      watches,
      groupWatchesByCategory,
      "newest",
    );
    expect(newest.map((group) => group.category)).toEqual([
      NEW_FINDINGS_GROUP,
      "Sports",
      "Finance",
      "Weather",
    ]);
    expect(newest[0]?.watches.map((watch) => watch.id)).toEqual(["unread-old"]);
    expect(newest[1]?.watches.map((watch) => watch.id)).toEqual([
      "sports-new",
      "sports-old",
    ]);

    const oldest = groupWatchesForDashboard(
      watches,
      groupWatchesByCategory,
      "oldest",
    );
    expect(oldest.map((group) => group.category)).toEqual([
      NEW_FINDINGS_GROUP,
      "Weather",
      "Sports",
      "Finance",
    ]);
    expect(oldest[1]?.watches.map((watch) => watch.id)).toEqual(["weather-old"]);
    expect(oldest[2]?.watches.map((watch) => watch.id)).toEqual([
      "sports-old",
      "sports-new",
    ]);
    expect(oldest[3]?.watches.map((watch) => watch.id)).toEqual(["finance-new"]);
  });
});
