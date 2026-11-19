import { beforeEach, describe, expect, it, vi } from "vitest";
import { suggestAlertsFromPage } from "./page-suggestions";

const URL =
  "https://www.unsw.edu.au/research/faic/industry-courses/ai-industry-training-hackathon";
const PAGE_TEXT =
  "UNSW Foundations of Artificial Intelligence Consortium (FAIC) AI Industry Training Hackathon. Applications for the October cohort have closed. Future 2027 course dates and industry registration openings in Sydney will be announced soon.";

describe("suggestAlertsFromPage", () => {
  const retrieveByUrls = vi.fn();
  const completeJson = vi.fn();
  const checkSpecificity = vi.fn();

  beforeEach(() => {
    retrieveByUrls.mockReset();
    completeJson.mockReset();
    checkSpecificity.mockReset();
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("fetches page text, generates suggestions, and keeps only Jev-CLEAR phrases", async () => {
    retrieveByUrls.mockResolvedValue([
      {
        candidate: {
          url: URL,
          domain: "unsw.edu.au",
          title: "UNSW AI Hackathon",
          snippet: PAGE_TEXT,
          published_at: "2026-10-30T00:00:00.000Z",
          retrieval_source: "tavily",
        },
        contentHash: "hash_1",
        text: PAGE_TEXT,
      },
    ]);

    completeJson.mockResolvedValue({
      parsed: {
        suggestions: [
          "Notify me when UNSW FAIC announces 2027 course dates for the AI Industry Training Hackathon",
          "AI courses", // vague -> should be filtered out by Jev
          "Tell me when registrations open for the next UNSW AI Industry Training Hackathon in Sydney",
        ],
      },
    });

    checkSpecificity.mockImplementation(async (phrase: string) => {
      if (phrase.includes("UNSW")) {
        return { classification: "CLEAR" as const, gaps: [] };
      }
      return { classification: "VAGUE" as const, gaps: ["Too vague"] };
    });

    const result = await suggestAlertsFromPage(
      { url: URL },
      { retrieveByUrls, completeJson, checkSpecificity },
    );

    expect(result.status).toBe("readable");
    if (result.status !== "readable") return;
    expect(result.site_domain).toBe("unsw.edu.au");
    expect(result.excerpt).toContain("AI Industry Training Hackathon");
    expect(result.suggestions).toEqual([
      "Notify me when UNSW FAIC announces 2027 course dates for the AI Industry Training Hackathon",
      "Tell me when registrations open for the next UNSW AI Industry Training Hackathon in Sydney",
    ]);
  });

  it("marks the page unreadable when retrieval returns insufficient text", async () => {
    retrieveByUrls.mockResolvedValue([]);

    const result = await suggestAlertsFromPage(
      { url: URL },
      { retrieveByUrls, completeJson, checkSpecificity },
    );

    expect(result.status).toBe("unreadable");
    expect(completeJson).not.toHaveBeenCalled();
    expect(checkSpecificity).not.toHaveBeenCalled();
  });

  it("drops suggestions that duplicate existing user watches", async () => {
    retrieveByUrls.mockResolvedValue([
      {
        candidate: {
          url: URL,
          domain: "unsw.edu.au",
          title: "UNSW AI Hackathon",
          snippet: PAGE_TEXT,
          published_at: "2026-10-30T00:00:00.000Z",
          retrieval_source: "tavily",
        },
        contentHash: "hash_1",
        text: PAGE_TEXT,
      },
    ]);

    completeJson.mockResolvedValue({
      parsed: {
        suggestions: [
          "Notify me when UNSW FAIC announces 2027 course dates for the AI Industry Training Hackathon",
          "Tell me when registrations open for the next UNSW AI Industry Training Hackathon in Sydney",
        ],
      },
    });

    checkSpecificity.mockResolvedValue({
      classification: "CLEAR",
      gaps: [],
    });

    const result = await suggestAlertsFromPage(
      {
        url: URL,
        existingRawInputs: [
          "Notify me when UNSW FAIC announces 2027 course dates for the AI Industry Training Hackathon",
        ],
      },
      { retrieveByUrls, completeJson, checkSpecificity },
    );

    expect(result.status).toBe("readable");
    if (result.status !== "readable") return;
    expect(result.suggestions).toEqual([
      "Tell me when registrations open for the next UNSW AI Industry Training Hackathon in Sydney",
    ]);
  });
});
