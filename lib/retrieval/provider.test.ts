import { afterEach, describe, expect, it } from "vitest";
import {
  getRetrievalProvider,
  missingRetrievalApiKey,
} from "./provider";

describe("getRetrievalProvider", () => {
  afterEach(() => {
    delete process.env.RETRIEVAL_PROVIDER;
    delete process.env.TAVILY_API_KEY;
    delete process.env.MONID_API_KEY;
  });

  it("defaults to tinyfish", () => {
    delete process.env.RETRIEVAL_PROVIDER;
    expect(getRetrievalProvider()).toBe("tinyfish");
  });

  it("selects tavily when requested", () => {
    process.env.RETRIEVAL_PROVIDER = "tavily";
    expect(getRetrievalProvider()).toBe("tavily");
  });

  it("requires the active provider key", () => {
    delete process.env.RETRIEVAL_PROVIDER;
    expect(missingRetrievalApiKey()).toBe("MONID_API_KEY is not configured");
    process.env.MONID_API_KEY = "monid_live_test";
    expect(missingRetrievalApiKey()).toBeNull();
  });
});
