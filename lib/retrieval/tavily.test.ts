import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runWithCostMeter } from "@/lib/billing/check-cost";
import { runWithRetrievalCache } from "./cache";
import { tavilyExtract, tavilySearch } from "./tavily";

function jsonResponse(body: unknown) {
  return {
    ok: true,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as Response;
}

const fetchMock = vi.fn();

beforeEach(() => {
  process.env.TAVILY_API_KEY = "tvly-test";
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.TAVILY_API_KEY;
});

describe("tavilySearch", () => {
  it("asks Tavily for usage and not a generated answer", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        results: [{ url: "https://a.example.com", title: "t", content: "c" }],
        usage: { credits: 1 },
      }),
    );

    await tavilySearch("Auckland rain", {
      searchDepth: "basic",
      topic: "news",
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(body.include_usage).toBe(true);
    expect(body.include_answer).toBe(false);
    expect(body.query).toBe("Auckland rain");
  });

  it("reuses one HTTP search for the same query inside a request cache", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        results: [{ url: "https://a.example.com", title: "t", content: "c" }],
        usage: { credits: 1 },
      }),
    );

    await runWithRetrievalCache(async () => {
      await runWithCostMeter(async (meter) => {
        const a = await tavilySearch("Auckland rain", {
          searchDepth: "basic",
          topic: "news",
        });
        const b = await tavilySearch("Auckland rain", {
          searchDepth: "basic",
          topic: "news",
        });
        expect(a).toEqual(b);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(meter.tavilyCredits).toBe(1);
      });
    });
  });

  it("reuses punctuation-equivalent queries inside a request cache", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ results: [], usage: { credits: 1 } }),
    );

    await runWithRetrievalCache(async () => {
      await runWithCostMeter(async (meter) => {
        await tavilySearch("Auckland rain", { topic: "news" });
        await tavilySearch("auckland rain!", { topic: "news" });
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(meter.tavilyCredits).toBe(1);
      });
    });
  });

  it("does not pay Tavily when search is already persisted", async () => {
    const persist = {
      getSearch: async () => ({
        results: [{ url: "https://cached.example", title: "t", content: "c" }],
      }),
      setSearch: async () => {},
      getExtract: async () => undefined,
      setExtract: async () => {},
    };

    await runWithRetrievalCache(
      async () => {
        await runWithCostMeter(async (meter) => {
          const result = await tavilySearch("Auckland rain", { topic: "news" });
          expect(fetchMock).not.toHaveBeenCalled();
          expect(result.results[0]?.url).toBe("https://cached.example");
          expect(meter.tavilyCredits).toBe(0);
        });
      },
      { persist },
    );
  });

  it("does not share search results across different queries", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ results: [], usage: { credits: 1 } }),
    );

    await runWithRetrievalCache(async () => {
      await tavilySearch("Auckland rain", { topic: "news" });
      await tavilySearch("Wellington rain", { topic: "news" });
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("tavilyExtract", () => {
  it("extracts the same canonical URL once even when watches pass different queries", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        results: [
          {
            url: "https://news.example.com/story",
            raw_content: "14 mm of rain",
          },
        ],
        usage: { credits: 0.2 },
      }),
    );

    await runWithRetrievalCache(async () => {
      await runWithCostMeter(async (meter) => {
        const first = await tavilyExtract(["https://news.example.com/story"], {
          query: "watch A rainfall",
        });
        const second = await tavilyExtract(
          ["https://news.example.com/story?utm_source=twitter"],
          { query: "watch B rainfall" },
        );

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(first.results[0]?.raw_content).toBe("14 mm of rain");
        expect(second.results[0]?.raw_content).toBe("14 mm of rain");
        expect(meter.tavilyCredits).toBe(0.2);
      });
    });
  });

  it("does not pay Tavily when extract is already persisted", async () => {
    const persist = {
      getSearch: async () => undefined,
      setSearch: async () => {},
      getExtract: async () => ({
        url: "https://news.example.com/story",
        raw_content: "cached page",
      }),
      setExtract: async () => {},
    };

    await runWithRetrievalCache(
      async () => {
        await runWithCostMeter(async (meter) => {
          const result = await tavilyExtract(
            ["https://news.example.com/story"],
            { query: "watch A" },
          );
          expect(fetchMock).not.toHaveBeenCalled();
          expect(result.results[0]?.raw_content).toBe("cached page");
          expect(meter.tavilyCredits).toBe(0);
        });
      },
      { persist },
    );
  });

  it("primes persistent extract entries concurrently", async () => {
    const pending: Array<(value: undefined) => void> = [];
    const persist = {
      getSearch: async () => undefined,
      setSearch: async () => {},
      getExtract: vi.fn(
        () =>
          new Promise<undefined>((resolve) => {
            pending.push(resolve);
          }),
      ),
      setExtract: async () => {},
    };
    fetchMock.mockResolvedValue(jsonResponse({ results: [], usage: {} }));

    await runWithRetrievalCache(
      async () => {
        const running = tavilyExtract([
          "https://news.example.com/a",
          "https://news.example.com/b",
        ]);
        await vi.waitFor(() => expect(pending).toHaveLength(2));
        pending.forEach((resolve) => resolve(undefined));
        await running;
      },
      { persist },
    );

    expect(persist.getExtract).toHaveBeenCalledTimes(2);
  });

  it("pays again when there is no request cache", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        results: [
          { url: "https://news.example.com/story", raw_content: "page" },
        ],
        usage: { credits: 0.2 },
      }),
    );

    await tavilyExtract(["https://news.example.com/story"], {
      query: "watch A",
    });
    await tavilyExtract(["https://news.example.com/story"], {
      query: "watch B",
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
