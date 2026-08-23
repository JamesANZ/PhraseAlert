import { describe, expect, it } from "vitest";
import {
  applyCategoryAssignments,
  categoryHeadingId,
  groupWatchesByCategory,
  listWatchKeywords,
  normalizeCategory,
  watchMatchesKeyword,
  watchMatchesQuery,
} from "./category";

describe("normalizeCategory", () => {
  it("title-cases ordinary words and drops extra ones", () => {
    expect(normalizeCategory("  sports betting news  ")).toBe(
      "Sports Betting News",
    );
    expect(normalizeCategory("finance / rates")).toBe("Finance Rates");
  });

  it("keeps short acronyms uppercase", () => {
    expect(normalizeCategory("AFL")).toBe("AFL");
    expect(normalizeCategory("fed")).toBe("Fed");
  });

  it("falls back to Other for empty or punctuation-only values", () => {
    expect(normalizeCategory("")).toBe("Other");
    expect(normalizeCategory("   ")).toBe("Other");
    expect(normalizeCategory(null)).toBe("Other");
    expect(normalizeCategory('""')).toBe("Other");
  });
});

describe("applyCategoryAssignments", () => {
  it("normalizes matches and fills missing ids with Other", () => {
    const mapped = applyCategoryAssignments(
      ["a", "b", "c"],
      [
        { id: "a", category: "sports" },
        { id: "c", category: "FINANCE" },
      ],
    );
    expect(mapped.get("a")).toBe("Sports");
    expect(mapped.get("b")).toBe("Other");
    expect(mapped.get("c")).toBe("Finance");
  });
});

describe("watchMatchesQuery", () => {
  const watch = {
    rawInput: "Notify me when the USTA names the 2026 US Open champion",
    clarifiedStatement: "USTA declares the 2026 women's singles champion",
    category: "Sports",
  };

  it("matches phrase, clarification, and category", () => {
    expect(watchMatchesQuery(watch, "")).toBe(true);
    expect(watchMatchesQuery(watch, "  usta  ")).toBe(true);
    expect(watchMatchesQuery(watch, "women's")).toBe(true);
    expect(watchMatchesQuery(watch, "SPORTS")).toBe(true);
  });

  it("rejects unrelated queries", () => {
    expect(watchMatchesQuery(watch, "federal reserve")).toBe(false);
  });
});

describe("groupWatchesByCategory", () => {
  it("groups in original order and sorts headings A–Z with Other last", () => {
    const groups = groupWatchesByCategory([
      { id: "1", category: "sports" },
      { id: "2", category: "" },
      { id: "3", category: "Finance" },
      { id: "4", category: "Sports" },
    ]);
    expect(groups.map((group) => group.category)).toEqual([
      "Finance",
      "Sports",
      "Other",
    ]);
    expect(groups[1]?.watches.map((watch) => watch.id)).toEqual(["1", "4"]);
  });
});

describe("watchMatchesKeyword", () => {
  it("treats empty selection as all and matches normalized labels", () => {
    expect(watchMatchesKeyword({ category: "sports" }, null)).toBe(true);
    expect(watchMatchesKeyword({ category: "sports" }, "Sports")).toBe(true);
    expect(watchMatchesKeyword({ category: "Finance" }, "Sports")).toBe(false);
  });
});

describe("listWatchKeywords", () => {
  it("returns unique labels A–Z with Other last", () => {
    expect(
      listWatchKeywords([
        { category: "sports" },
        { category: "Finance" },
        { category: "Sports" },
        { category: "" },
      ]),
    ).toEqual(["Finance", "Sports", "Other"]);
  });
});

describe("categoryHeadingId", () => {
  it("slugifies the normalized label", () => {
    expect(categoryHeadingId("Federal Reserve")).toBe(
      "watch-group-federal-reserve",
    );
  });
});
