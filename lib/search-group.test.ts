import { describe, expect, it } from "vitest";
import {
  cloneWatchSpecForCopy,
  groupWatchingBySearchGroup,
  mostGenerousPlan,
  pickSearchGroupLeader,
  searchGroupIdOf,
  searchGroupIsDue,
} from "./search-group";
import type { WatchRow } from "./watches";
import type { WatchSpec } from "@/types";

function spec(overrides: Partial<WatchSpec> = {}): WatchSpec {
  return {
    id: "w_orig",
    user_id: "user_a",
    raw_input: "Notify me if Jim Cramer encourages people to buy Bitcoin",
    clarified_statement: "Jim Cramer encourages people to buy Bitcoin on CNBC",
    trigger_conditions: ["Cramer tells viewers to buy Bitcoin"],
    non_triggers: ["Old clips", "Jokes"],
    entities: ["Jim Cramer", "Bitcoin"],
    search_queries: ["Jim Cramer buy Bitcoin"],
    authoritative_domains: ["cnbc.com"],
    created_at: "2026-08-06T00:00:00.000Z",
    check_frequency: "daily",
    status: "watching",
    ...overrides,
  };
}

function watch(overrides: Partial<WatchRow> = {}): WatchRow {
  const baseSpec = spec();
  return {
    id: "w_orig",
    userId: "user_a",
    rawInput: baseSpec.raw_input,
    spec: baseSpec,
    status: "watching",
    createdAt: "2026-08-06T00:00:00.000Z",
    triggeredAt: null,
    lastActivityAt: "2026-08-06T00:00:00.000Z",
    lastViewedAt: "2026-08-06T00:00:00.000Z",
    shareToken: "573e9bf6fef44ad59ed38a65ec6f2065",
    searchGroupId: "w_orig",
    starred: false,
    ...overrides,
  };
}

describe("searchGroupIdOf", () => {
  it("falls back to the watch id when the column is empty", () => {
    expect(searchGroupIdOf({ id: "w_1", searchGroupId: null })).toBe("w_1");
    expect(searchGroupIdOf({ id: "w_1", searchGroupId: "w_orig" })).toBe(
      "w_orig",
    );
  });
});

describe("groupWatchingBySearchGroup", () => {
  it("puts copies of the same shared alert in one group", () => {
    const original = watch();
    const copy = watch({
      id: "w_copy",
      userId: "user_b",
      createdAt: "2026-08-25T00:00:00.000Z",
      searchGroupId: "w_orig",
    });
    const other = watch({
      id: "w_other",
      searchGroupId: "w_other",
    });

    const groups = groupWatchingBySearchGroup([original, copy, other]);
    expect(groups).toHaveLength(2);
    expect(groups[0]?.map((w) => w.id).sort()).toEqual(["w_copy", "w_orig"]);
    expect(groups[1]?.map((w) => w.id)).toEqual(["w_other"]);
  });
});

describe("searchGroupIsDue", () => {
  it("is due when any member is due so one search covers both accounts", () => {
    const members = [
      watch({ id: "w_orig" }),
      watch({ id: "w_copy", userId: "user_b" }),
    ];
    expect(searchGroupIsDue(members, (w) => w.id === "w_copy")).toBe(true);
    expect(searchGroupIsDue(members, () => false)).toBe(false);
  });
});

describe("pickSearchGroupLeader", () => {
  it("picks the oldest watch so the original spec drives retrieval", () => {
    const copy = watch({
      id: "w_copy",
      createdAt: "2026-08-25T00:00:00.000Z",
    });
    const original = watch();
    expect(pickSearchGroupLeader([copy, original]).id).toBe("w_orig");
  });
});

describe("mostGenerousPlan", () => {
  it("uses the fastest plan in the group", () => {
    expect(mostGenerousPlan(["free", "max", "plus"])).toBe("max");
    expect(mostGenerousPlan(["free", "plus"])).toBe("plus");
    expect(mostGenerousPlan(["free"])).toBe("free");
  });
});

describe("cloneWatchSpecForCopy", () => {
  it("keeps the original event window and compiled plan", () => {
    const cloned = cloneWatchSpecForCopy(spec(), {
      id: "w_copy",
      userId: "user_b",
      status: "watching",
    });
    expect(cloned.id).toBe("w_copy");
    expect(cloned.user_id).toBe("user_b");
    expect(cloned.created_at).toBe("2026-08-06T00:00:00.000Z");
    expect(cloned.search_queries).toEqual(["Jim Cramer buy Bitcoin"]);
    expect(cloned.raw_input).toBe(spec().raw_input);
  });
});
