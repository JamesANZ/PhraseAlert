import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runWithCostMeter } from "@/lib/billing/check-cost";
import { runWithRetrievalCache } from "./cache";
import { tinyfishExtract, tinyfishSearch } from "./tinyfish";

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as Response;
}

const fetchMock = vi.fn();

beforeEach(() => {
  process.env.MONID_API_KEY = "monid_live_test";
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.MONID_API_KEY;
});

describe("tinyfishSearch", () => {
  it("posts TinyFish search through Monid with a Bearer key", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        status: "COMPLETED",
        output: {
          results: [
            {
              position: 1,
              title: "Rain in Auckland",
              snippet: "14 mm overnight",
              url: "https://news.example.com/rain",
              date: "2026-08-01",
            },
          ],
        },
        providerResponse: { httpStatus: 200 },
      }),
    );

    const result = await tinyfishSearch("Auckland rain", {
      topic: "news",
      purpose: "confirm rainfall",
      includeDomains: ["metservice.com"],
      maxResults: 5,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.monid.ai/v1/run");
    expect(init.headers).toMatchObject({
      Authorization: "Bearer monid_live_test",
    });
    const body = JSON.parse(String(init.body));
    expect(body).toEqual({
      provider: "tinyfish",
      endpoint: "/free/search",
      input: {
        queryParams: {
          query: "Auckland rain",
          domain_type: "news",
          purpose: "confirm rainfall",
          include_domains: "metservice.com",
        },
      },
    });
    expect(result.results[0]).toMatchObject({
      url: "https://news.example.com/rain",
      title: "Rain in Auckland",
      content: "14 mm overnight",
      published_date: "2026-08-01",
      score: 1,
    });
  });

  it("maps general topic to web and scores by inverted rank", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        status: "COMPLETED",
        output: {
          results: [
            { position: 2, title: "b", snippet: "s", url: "https://b.example" },
          ],
        },
        providerResponse: { httpStatus: 200 },
      }),
    );

    const result = await tinyfishSearch("q", { topic: "general" });
    const body = JSON.parse(
      String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body),
    );
    expect(body.input.queryParams.domain_type).toBe("web");
    expect(result.results[0]?.score).toBe(0.5);
  });

  it("polls async Monid runs until completed", async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({ runId: "01HXYZ", status: "RUNNING" }, 202),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          status: "COMPLETED",
          output: {
            results: [
              {
                position: 1,
                title: "t",
                snippet: "c",
                url: "https://a.example",
              },
            ],
          },
          providerResponse: { httpStatus: 200 },
        }),
      );

    const result = await tinyfishSearch("Auckland rain", { topic: "news" });
    expect(result.results[0]?.url).toBe("https://a.example");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      "https://api.monid.ai/v1/runs/01HXYZ",
    );
  });

  it("does not add Tavily credits", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        status: "COMPLETED",
        output: { results: [] },
        providerResponse: { httpStatus: 200 },
      }),
    );

    await runWithCostMeter(async (meter) => {
      await tinyfishSearch("Auckland rain", { topic: "news" });
      expect(meter.tavilyCredits).toBe(0);
    });
  });
});

describe("tinyfishExtract", () => {
  it("returns empty results without calling Monid", async () => {
    const result = await tinyfishExtract([]);
    expect(result.results).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("maps TinyFish fetch text to raw_content", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        status: "COMPLETED",
        output: {
          results: [
            {
              url: "https://news.example.com/story",
              text: "14 mm of rain",
            },
          ],
          errors: [],
        },
        providerResponse: { httpStatus: 200 },
      }),
    );

    const result = await tinyfishExtract(["https://news.example.com/story"], {
      query: "watch A rainfall",
    });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(body).toEqual({
      provider: "tinyfish",
      endpoint: "/free/fetch",
      input: {
        body: {
          urls: ["https://news.example.com/story"],
          format: "markdown",
          ttl: 0,
          purpose: "watch A rainfall",
        },
      },
    });
    expect(result.results[0]?.raw_content).toBe("14 mm of rain");
  });

  it("extracts the same canonical URL once inside a request cache", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        status: "COMPLETED",
        output: {
          results: [
            {
              url: "https://news.example.com/story",
              text: "14 mm of rain",
            },
          ],
        },
        providerResponse: { httpStatus: 200 },
      }),
    );

    await runWithRetrievalCache(async () => {
      const first = await tinyfishExtract(["https://news.example.com/story"], {
        query: "watch A rainfall",
      });
      const second = await tinyfishExtract(
        ["https://news.example.com/story?utm_source=twitter"],
        { query: "watch B rainfall" },
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(first.results[0]?.raw_content).toBe("14 mm of rain");
      expect(second.results[0]?.raw_content).toBe("14 mm of rain");
    });
  });
});
