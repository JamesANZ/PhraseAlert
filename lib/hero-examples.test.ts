import { describe, expect, it } from "vitest";
import {
  DESKTOP_HERO_EXAMPLES,
  MOBILE_HERO_EXAMPLES,
  heroExamplesThatFit,
} from "./hero-examples";

describe("heroExamplesThatFit", () => {
  it("drops phrases that overflow the input", () => {
    expect(
      heroExamplesThatFit(
        ["short", "a much longer example phrase"],
        80,
        (text) => text.length * 8,
      ),
    ).toEqual(["short"]);
  });

  it("falls back to the shortest phrase when nothing fits", () => {
    expect(
      heroExamplesThatFit(
        ["longer one", "tiny"],
        1,
        (text) => text.length * 10,
      ),
    ).toEqual(["tiny"]);
  });
});

describe("MOBILE_HERO_EXAMPLES", () => {
  it("stays more concise than the desktop set", () => {
    const longestMobile = Math.max(
      ...MOBILE_HERO_EXAMPLES.map((text) => text.length),
    );
    const longestDesktop = Math.max(
      ...DESKTOP_HERO_EXAMPLES.map((text) => text.length),
    );
    expect(longestMobile).toBeLessThan(longestDesktop);
    expect(longestMobile).toBeLessThanOrEqual(31);
  });
});
