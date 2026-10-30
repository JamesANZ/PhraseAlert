import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WatchSpec } from "@/types";

vi.mock("@/lib/retrieval", () => ({
  retrieveByUrls: vi.fn(),
}));
vi.mock("@/lib/inference", () => ({
  completeJson: vi.fn(),
}));

import { completeJson } from "@/lib/inference";
import { retrieveByUrls } from "@/lib/retrieval";
import { applyPageTarget, capturePage } from "./page-watch";

const URL = "https://www.unsw.edu.au/ai/courses/sydney";
const PHRASE = `Notify me if this page announces a new AI course ${URL}`;
const TEXT =
  "Faculty of Engineering course list. Data science and computer science are open for 2026. No new artificial intelligence intake is listed.";

function spec(): WatchSpec {
  return {
    id: "w_page",
    user_id: "u_test",
    raw_input: PHRASE,
    clarified_statement: "UNSW announces that a new AI course is opening",
    trigger_conditions: ["A new UNSW AI course is announced"],
    non_triggers: ["Existing courses"],
    entities: ["UNSW"],
    search_queries: ["UNSW new AI course opening"],
    authoritative_domains: ["example.com"],
    monitoring_plan: {
      plan_version: 1,
      baseline_queries: ["UNSW new AI course opening"],
      follow_up_queries: ["UNSW confirms new AI degree"],
      revisit: { allowed: false, domains: [], max_revisits_per_url: 2 },
    },
    created_at: "2026-07-24T20:00:00+12:00",
    check_frequency: "daily",
    status: "watching",
  };
}

beforeEach(() => {
  vi.mocked(retrieveByUrls).mockReset();
  vi.mocked(completeJson).mockReset();
});

describe("capturePage", () => {
  it("blocks a save when the page already states the condition", async () => {
    vi.mocked(retrieveByUrls).mockResolvedValue([
      {
        candidate: {
          url: URL,
          domain: "unsw.edu.au",
          title: URL,
          snippet: TEXT,
          published_at: "2026-07-24T20:00:00.000Z",
          retrieval_source: "tavily",
        },
        contentHash: "hash_1",
        text: TEXT,
      },
    ]);
    vi.mocked(completeJson).mockResolvedValue({
      parsed: {
        already_true: true,
        quote: "No new artificial intelligence intake is listed.",
      },
      raw: "{}",
      model: "llama",
    });

    const result = await capturePage(PHRASE);

    expect(result.status).toBe("already_true");
    if (result.status !== "already_true") return;
    expect(result.preview.quote).toContain("artificial intelligence");
    expect(result.preview.site_domain).toBe("unsw.edu.au");
    expect(result.preview.scope_line).toContain("unsw.edu.au");
  });

  it("reports an unreadable page without a baseline", async () => {
    vi.mocked(retrieveByUrls).mockResolvedValue([]);

    const result = await capturePage(PHRASE);

    expect(result.status).toBe("unreadable");
    if (result.status !== "unreadable") return;
    expect(result.preview.unreadable).toBe(true);
    expect(completeJson).not.toHaveBeenCalled();
  });

  it("stores a baseline when the condition is not yet true", async () => {
    vi.mocked(retrieveByUrls).mockResolvedValue([
      {
        candidate: {
          url: URL,
          domain: "unsw.edu.au",
          title: URL,
          snippet: TEXT,
          published_at: "2026-07-24T20:00:00.000Z",
          retrieval_source: "tavily",
        },
        contentHash: "hash_1",
        text: TEXT,
      },
    ]);
    vi.mocked(completeJson).mockResolvedValue({
      parsed: { already_true: false, quote: "" },
      raw: "{}",
      model: "llama",
    });

    const result = await capturePage(PHRASE);

    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.target.baseline_hash).toBe("hash_1");
    expect(result.target.site_domain).toBe("unsw.edu.au");
    expect(result.target.baseline_excerpt).toContain("Data science");
  });
});

describe("applyPageTarget", () => {
  it("replaces open-web queries with one site search", () => {
    const next = applyPageTarget(spec(), {
      url: URL,
      site_domain: "unsw.edu.au",
      baseline_hash: "hash_1",
      baseline_excerpt: TEXT,
      captured_at: "2026-07-24T08:00:00.000Z",
    });

    expect(next.authoritative_domains).toEqual(["unsw.edu.au"]);
    expect(next.search_queries).toEqual([
      "site:unsw.edu.au UNSW new AI course opening",
    ]);
    expect(next.monitoring_plan?.baseline_queries).toEqual(next.search_queries);
    expect(next.monitoring_plan?.follow_up_queries).toEqual([]);
    expect(next.page_target?.url).toBe(URL);
  });
});
