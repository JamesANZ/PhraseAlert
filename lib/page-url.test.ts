import { describe, expect, it } from "vitest";
import {
  addedPageText,
  barePublicPageUrl,
  extractPublicPageUrls,
  isSameSiteUrl,
  meaningfulAddedText,
  pageTextChange,
  pageUrlFromInputs,
  registrableSiteDomain,
  sentenceForSpecificity,
} from "./page-url";

const BASELINE =
  "Current courses include data science. No new AI intake is listed on this page.";

describe("registrableSiteDomain", () => {
  it("keeps the university site, including subdomains", () => {
    expect(registrableSiteDomain("www.unsw.edu.au")).toBe("unsw.edu.au");
    expect(registrableSiteDomain("news.unsw.edu.au")).toBe("unsw.edu.au");
    expect(registrableSiteDomain("example.com")).toBe("example.com");
    expect(registrableSiteDomain("blog.example.com")).toBe("example.com");
    expect(registrableSiteDomain("news.bbc.co.uk")).toBe("bbc.co.uk");
  });
});

describe("page URLs", () => {
  it("uses one public URL and ignores a second link", () => {
    const one =
      "Notify me if this page announces a course https://www.unsw.edu.au/ai/courses/sydney";
    expect(extractPublicPageUrls(one)).toEqual([
      "https://www.unsw.edu.au/ai/courses/sydney",
    ]);
    expect(
      pageUrlFromInputs(
        `${one} and https://example.com/other`,
        "Notify me if a new AI course opens",
      ),
    ).toBeNull();
  });

  it("keeps the original URL when a clarification drops it", () => {
    expect(
      pageUrlFromInputs(
        "Notify me https://www.unsw.edu.au/ai",
        "Notify me if a new AI course opens",
      ),
    ).toBe("https://www.unsw.edu.au/ai");
  });

  it("names the page in the specificity sentence", () => {
    expect(
      sentenceForSpecificity(
        "Notify me if this announces a new AI course https://news.unsw.edu.au/ai",
      ),
    ).toBe(
      "On the page https://news.unsw.edu.au/ai (unsw.edu.au), Notify me if this announces a new AI course",
    );
  });

  it("identifies a bare URL vs a sentence with a URL", () => {
    expect(
      barePublicPageUrl("  https://www.unsw.edu.au/ai/courses/sydney. "),
    ).toBe("https://www.unsw.edu.au/ai/courses/sydney");
    expect(
      barePublicPageUrl(
        "Notify me if they open up a new course date: https://www.unsw.edu.au/research/faic/industry-courses/ai-industry-training-hackathon",
      ),
    ).toBeNull();
    expect(barePublicPageUrl("Notify me when Bitcoin hits $100k")).toBeNull();
    expect(
      sentenceForSpecificity("https://www.unsw.edu.au/ai/courses/sydney"),
    ).toBe("https://www.unsw.edu.au/ai/courses/sydney");
  });
});

describe("added page text", () => {
  it("returns only the suffix when the page grows", () => {
    const added = addedPageText(
      BASELINE,
      `${BASELINE} UNSW has opened a new Master of Artificial Intelligence for the 2027 intake in Sydney.`,
    );
    expect(added).toContain("Master of Artificial Intelligence");
    expect(added).not.toContain("data science");
  });

  it("keeps a one-word addition", () => {
    expect(meaningfulAddedText(BASELINE, `${BASELINE} ok`)).toContain("ok");
  });

  it("shows a one-number edit as before and after", () => {
    const baseline =
      "Instagram Log In jamessangalli 256 followers 487 following James Sangalli This profile is private.";
    const current = baseline.replace("487 following", "488 following");
    const change = pageTextChange(baseline, current);
    expect(change).toContain("487 following");
    expect(change).toContain("488 following");
    expect(pageTextChange(baseline, baseline)).toBeNull();
    expect(pageTextChange(baseline, baseline.toUpperCase())).toBeNull();
  });

  it("rejects another website", () => {
    expect(isSameSiteUrl("https://www.bbc.com/news/unsw", "unsw.edu.au")).toBe(
      false,
    );
    expect(
      isSameSiteUrl("https://news.unsw.edu.au/ai-course", "unsw.edu.au"),
    ).toBe(true);
  });
});
