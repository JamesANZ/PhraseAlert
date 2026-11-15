import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  EMPTY_SUGGESTION_CACHE_KEY,
  fallbackHeroSuggestions,
  suggestAlerts,
  type SuggestionCache,
  type SuggestionDeps,
  type SuggestionSource,
} from "./suggestions";

function source(
  partial: Partial<SuggestionSource> &
    Pick<SuggestionSource, "id" | "rawInput">,
): SuggestionSource {
  return {
    clarifiedStatement: partial.clarifiedStatement ?? partial.rawInput,
    entities: [],
    starred: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    ...partial,
  };
}

function memoryCache() {
  const store = new Map<string, { value: string[]; expiresAt: number }>();
  const cache: SuggestionCache = {
    async get(key) {
      const row = store.get(key);
      if (!row || row.expiresAt <= Date.now()) return null;
      return row.value;
    },
    async set(key, value, ttlMs) {
      store.set(key, { value, expiresAt: Date.now() + ttlMs });
    },
  };
  return { cache, store };
}

function headlines() {
  return {
    results: [
      {
        title: "Home Affairs reviews partner visa fees",
        url: "https://example.com/visa",
        content: "A review of application charges is underway.",
      },
    ],
  };
}

describe("suggestAlerts", () => {
  const searchWeb = vi.fn();
  const completeJson = vi.fn();
  const checkSpecificity = vi.fn();

  beforeEach(() => {
    searchWeb.mockReset();
    completeJson.mockReset();
    checkSpecificity.mockReset();
    checkSpecificity.mockResolvedValue({ classification: "CLEAR", gaps: [] });
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  function deps(cache?: SuggestionCache): SuggestionDeps {
    return { searchWeb, completeJson, checkSpecificity, cache };
  }

  it("asks for ideas next to the user's existing alerts", async () => {
    searchWeb.mockResolvedValue(headlines());
    completeJson.mockResolvedValue({
      parsed: {
        suggestions: [
          "Tell me if the Reserve Bank of Australia cuts the cash rate below 3%",
        ],
      },
    });

    const phrases = await suggestAlerts(
      {
        userId: "user-a",
        watches: [
          source({
            id: "w1",
            rawInput: "Tell me if Australian partner visa fees increase",
            clarifiedStatement:
              "Home Affairs raises the partner visa application charge",
            category: "Travel",
            entities: ["Home Affairs", "partner visa"],
          }),
        ],
      },
      deps(),
    );

    expect(phrases).toEqual([
      "Tell me if the Reserve Bank of Australia cuts the cash rate below 3%",
    ]);
    expect(searchWeb).toHaveBeenCalledWith(
      expect.stringContaining("Home Affairs"),
      expect.objectContaining({ topic: "news" }),
    );
    const userPrompt = completeJson.mock.calls[0]?.[1] as string;
    expect(userPrompt).toContain(
      "Tell me if Australian partner visa fees increase",
    );
    expect(userPrompt).toContain(
      "Home Affairs raises the partner visa application charge",
    );
    expect(userPrompt).toContain("Home Affairs reviews partner visa fees");
  });

  it("drops suggestions that repeat an existing alert", async () => {
    searchWeb.mockResolvedValue(headlines());
    completeJson.mockResolvedValue({
      parsed: {
        suggestions: [
          "  TELL ME IF Australian partner visa fees increase. ",
          "Notify me when the Reserve Bank of Australia cuts the cash rate below 3%",
          "Notify me when the Reserve Bank of Australia cuts the cash rate below 3%",
        ],
      },
    });

    const phrases = await suggestAlerts(
      {
        userId: "user-a",
        watches: [
          source({
            id: "w1",
            rawInput: "Tell me if Australian partner visa fees increase",
          }),
        ],
      },
      deps(),
    );

    expect(phrases).toEqual([
      "Notify me when the Reserve Bank of Australia cuts the cash rate below 3%",
    ]);
  });

  it("drops a personal suggestion that fails the specificity check", async () => {
    searchWeb.mockResolvedValue(headlines());
    completeJson.mockResolvedValue({
      parsed: {
        suggestions: [
          "Notify me when the economy improves",
          "Tell me if the Reserve Bank of Australia cuts the cash rate below 3%",
        ],
      },
    });
    checkSpecificity.mockImplementation(async (phrase: string) => ({
      classification: phrase.includes("cash rate") ? "CLEAR" : "VAGUE",
      gaps: phrase.includes("cash rate") ? [] : ["missing threshold"],
    }));

    const phrases = await suggestAlerts(
      {
        userId: "user-a",
        watches: [
          source({
            id: "w1",
            rawInput: "Tell me if Australian partner visa fees increase",
          }),
        ],
      },
      deps(),
    );

    expect(phrases).toEqual([
      "Tell me if the Reserve Bank of Australia cuts the cash rate below 3%",
    ]);
  });

  it("reuses one live news search for every empty account", async () => {
    const { cache, store } = memoryCache();
    searchWeb.mockResolvedValue(headlines());
    completeJson.mockResolvedValue({
      parsed: {
        suggestions: [
          "Tell me if the US Federal Reserve cuts interest rates",
          "Notify me when NASA launches Artemis III",
        ],
      },
    });

    const first = await suggestAlerts(
      { userId: "user-a", watches: [] },
      deps(cache),
    );
    const second = await suggestAlerts(
      { userId: "user-b", watches: [] },
      deps(cache),
    );

    expect(second).toEqual(first);
    expect(searchWeb).toHaveBeenCalledTimes(1);
    expect(completeJson).toHaveBeenCalledTimes(1);
    expect(searchWeb.mock.calls[0]?.[0]).toBe("major world news today");
    expect([...store.keys()]).toEqual([EMPTY_SUGGESTION_CACHE_KEY]);
  });

  it("returns an empty list when a user's suggestions cannot be generated", async () => {
    searchWeb.mockRejectedValue(new Error("search down"));
    completeJson.mockRejectedValue(new Error("model down"));

    const phrases = await suggestAlerts(
      {
        userId: "user-a",
        watches: [
          source({
            id: "w1",
            rawInput: "Tell me if Australian partner visa fees increase",
          }),
        ],
      },
      deps(),
    );

    expect(phrases).toEqual([]);
    expect(completeJson).toHaveBeenCalledTimes(1);
    expect(completeJson.mock.calls[0]?.[1]).toContain(
      "Recent headlines:\n(none)",
    );
  });

  it("uses hero phrases when an empty account cannot read the news", async () => {
    const { cache, store } = memoryCache();
    searchWeb.mockRejectedValue(new Error("search down"));

    const first = await suggestAlerts(
      { userId: "user-a", watches: [] },
      deps(cache),
    );
    const second = await suggestAlerts(
      { userId: "user-b", watches: [] },
      deps(cache),
    );

    expect(first).toEqual(fallbackHeroSuggestions());
    expect(second).toEqual(fallbackHeroSuggestions());
    expect(completeJson).not.toHaveBeenCalled();
    expect(searchWeb).toHaveBeenCalledTimes(2);
    expect(store.size).toBe(0);
  });
});
