import { describe, expect, it } from "vitest";
import {
  domainsFromSourceStems,
  hasSourcePath,
  matchesAllowedSources,
  matchesSourceStem,
  normalizeSourceStem,
  parseSourceStems,
} from "./source-restriction";

describe("normalizeSourceStem", () => {
  it("normalizes bare domains and strips www", () => {
    expect(normalizeSourceStem("SEC.gov")).toBe("sec.gov");
    expect(normalizeSourceStem("www.sec.gov")).toBe("sec.gov");
    expect(normalizeSourceStem("https://www.sec.gov/")).toBe("sec.gov");
    expect(normalizeSourceStem("site:sec.gov")).toBe("sec.gov");
  });

  it("strips URL paths by default (keepPath: false)", () => {
    expect(
      normalizeSourceStem(
        "https://www.sec.gov/news/press-release/2026-10?foo=1#bar",
      ),
    ).toBe("sec.gov");
    expect(normalizeSourceStem("sec.gov/edgar/searchedgar")).toBe("sec.gov");
  });

  it("preserves clean path prefix when keepPath is true", () => {
    expect(
      normalizeSourceStem("https://www.sec.gov/news/press-release/?foo=1#bar", {
        keepPath: true,
      }),
    ).toBe("sec.gov/news/press-release");
    expect(normalizeSourceStem("sec.gov/edgar/", { keepPath: true })).toBe(
      "sec.gov/edgar",
    );
    expect(normalizeSourceStem("https://sec.gov/", { keepPath: true })).toBe(
      "sec.gov",
    );
  });

  it("rejects invalid, local, or private hosts", () => {
    expect(normalizeSourceStem("")).toBeNull();
    expect(normalizeSourceStem("not a domain")).toBeNull();
    expect(normalizeSourceStem("localhost")).toBeNull();
    expect(normalizeSourceStem("http://127.0.0.1/admin")).toBeNull();
    expect(normalizeSourceStem("https://192.168.1.1")).toBeNull();
    expect(normalizeSourceStem("justword")).toBeNull();
  });
});

describe("hasSourcePath", () => {
  it("detects when raw input or normalized stem contains a non-root path", () => {
    expect(hasSourcePath("sec.gov")).toBe(false);
    expect(hasSourcePath("https://www.sec.gov/")).toBe(false);
    expect(hasSourcePath("https://www.sec.gov/edgar")).toBe(true);
    expect(hasSourcePath("sec.gov/news/press-release")).toBe(true);
  });
});

describe("parseSourceStems", () => {
  it("parses comma and whitespace separated lists and deduplicates", () => {
    expect(
      parseSourceStems("sec.gov, www.sec.gov, fda.gov/drugs", {
        keepPath: true,
      }),
    ).toEqual(["sec.gov", "fda.gov/drugs"]);
    expect(
      parseSourceStems(["https://sec.gov/edgar", "reuters.com"], {
        keepPath: false,
      }),
    ).toEqual(["sec.gov", "reuters.com"]);
  });
});

describe("matchesSourceStem & matchesAllowedSources", () => {
  it("matches exact domain and subdomains", () => {
    expect(
      matchesSourceStem(
        "https://www.sec.gov/news/press-release/2026-1",
        "sec.gov",
      ),
    ).toBe(true);
    expect(
      matchesSourceStem("https://efts.sec.gov/LATEST/search-index", "sec.gov"),
    ).toBe(true);
    expect(matchesSourceStem("https://fake-sec.gov/news", "sec.gov")).toBe(
      false,
    );
  });

  it("enforces path boundary when stem has a path prefix", () => {
    expect(
      matchesSourceStem("https://www.sec.gov/edgar", "sec.gov/edgar"),
    ).toBe(true);
    expect(
      matchesSourceStem(
        "https://www.sec.gov/edgar/searchedgar/companysearch",
        "sec.gov/edgar",
      ),
    ).toBe(true);
    expect(
      matchesSourceStem("https://www.sec.gov/edgar-old/page", "sec.gov/edgar"),
    ).toBe(false);
    expect(
      matchesSourceStem(
        "https://www.sec.gov/news/press-release",
        "sec.gov/edgar",
      ),
    ).toBe(false);
  });

  it("allows everything when allowedSources is empty or undefined", () => {
    expect(matchesAllowedSources("https://example.com/a", undefined)).toBe(
      true,
    );
    expect(matchesAllowedSources("https://example.com/a", [])).toBe(true);
    expect(
      matchesAllowedSources("https://www.fda.gov/drugs/news", [
        "sec.gov",
        "fda.gov/drugs",
      ]),
    ).toBe(true);
    expect(
      matchesAllowedSources("https://www.bloomberg.com/news", [
        "sec.gov",
        "fda.gov/drugs",
      ]),
    ).toBe(false);
  });
});

describe("domainsFromSourceStems", () => {
  it("extracts unique domains from domain and path stems", () => {
    expect(
      domainsFromSourceStems(["sec.gov/edgar", "sec.gov/news", "fda.gov"]),
    ).toEqual(["sec.gov", "fda.gov"]);
  });
});
