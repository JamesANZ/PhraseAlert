import { describe, expect, it } from "vitest";
import type { MonitoringPlan, PlanRuntimeState, WatchSpec } from "@/types";
import {
  explicitNextAction,
  MonitoringPlanSchema,
  PlanRuntimeStateSchema,
  PrimaryFactSchema,
} from "@/types";
import {
  filterRevisitUrls,
  isWatchDue,
  planForSpec,
  planStateForSpec,
  recordRevisits,
  sanitizeMonitoringPlan,
} from "./monitoring-plan";

function spec(overrides: Partial<WatchSpec> = {}): WatchSpec {
  return {
    id: "w_test",
    raw_input: "Notify me if Auckland records rain on Saturday, 25 July 2026",
    clarified_statement:
      "Auckland records measurable rainfall on Saturday 25 July 2026",
    trigger_conditions: ["Official rainfall recorded in Auckland on 25 July"],
    non_triggers: ["Forecasts", "Rain in other cities"],
    entities: ["Auckland"],
    search_queries: ["Auckland rainfall recorded 25 July 2026"],
    authoritative_domains: ["metservice.com"],
    created_at: "2026-07-24T20:00:00+12:00",
    ...overrides,
  };
}

function plan(overrides: Partial<MonitoringPlan> = {}): MonitoringPlan {
  return {
    plan_version: 1,
    baseline_queries: ["Auckland rainfall recorded 25 July 2026"],
    follow_up_queries: ["MetService Auckland daily rainfall summary July 2026"],
    revisit: {
      mode: "allow",
      domains: ["metservice.com"],
      max_revisits_per_url: 2,
    },
    ...overrides,
  };
}

function state(overrides: Partial<PlanRuntimeState> = {}): PlanRuntimeState {
  return PlanRuntimeStateSchema.parse(overrides);
}

describe("sanitizeMonitoringPlan", () => {
  it("accepts valid model output", () => {
    const result = sanitizeMonitoringPlan({
      baseline_queries: ["Auckland rain recorded 25 July"],
      follow_up_queries: ["MetService rainfall summary"],
      revisit: { allowed: true, domains: ["metservice.com"] },
    });
    expect(result).not.toBeNull();
    expect(result?.revisit.mode).toBe("allow");
    if (result?.revisit.mode === "allow") {
      expect(result.revisit.max_revisits_per_url).toBe(2);
    }
  });

  it("trims over-budget queries instead of rejecting", () => {
    const result = sanitizeMonitoringPlan({
      baseline_queries: ["a query", "b query", "c query", "d query", "e query"],
      follow_up_queries: [`${"x".repeat(500)} long`],
    });
    expect(result?.baseline_queries).toHaveLength(4);
    expect(result?.follow_up_queries[0]!.length).toBeLessThanOrEqual(200);
  });

  it("clamps the per-URL re-check budget", () => {
    const result = sanitizeMonitoringPlan({
      baseline_queries: ["a query"],
      revisit: { allowed: true, domains: ["x.com"], max_revisits_per_url: 99 },
    });
    expect(result?.revisit).toMatchObject({
      mode: "allow",
      max_revisits_per_url: 3,
    });
  });

  it("collapses a legacy allowed flag into one revisit mode", () => {
    const blocked = MonitoringPlanSchema.parse({
      baseline_queries: ["Auckland rain recorded"],
      revisit: {
        allowed: false,
        domains: ["ignored.example"],
        max_revisits_per_url: 2,
      },
    });
    expect(blocked.revisit).toEqual({ mode: "never" });

    const allowed = MonitoringPlanSchema.parse({
      baseline_queries: ["Auckland rain recorded"],
      revisit: { allowed: true, domains: ["metservice.com"] },
    });
    expect(allowed.revisit).toEqual({
      mode: "allow",
      domains: ["metservice.com"],
      max_revisits_per_url: 2,
    });
  });

  it("drops non-string junk and returns null for unusable output", () => {
    expect(sanitizeMonitoringPlan(null)).toBeNull();
    expect(sanitizeMonitoringPlan("not an object")).toBeNull();
    expect(sanitizeMonitoringPlan({ baseline_queries: [42, {}] })).toBeNull();
  });
});

describe("planForSpec", () => {
  it("returns the AI-written plan when present", () => {
    const s = spec({ monitoring_plan: plan() });
    expect(planForSpec(s)).toEqual(plan());
  });

  it("gives legacy watches a confirmation query and bounded revisits", () => {
    const legacy = planForSpec(spec());
    expect(legacy.baseline_queries).toEqual(spec().search_queries);
    expect(legacy.follow_up_queries).toEqual([
      `${spec().clarified_statement} confirmed result`,
    ]);
    expect(legacy.revisit).toEqual({
      mode: "allow",
      domains: ["metservice.com"],
      max_revisits_per_url: 2,
    });
  });
});

describe("stored state shapes", () => {
  it("reads a legacy follow-up flag pair as one kind of work", () => {
    const parsed = PlanRuntimeStateSchema.parse({
      scheduled_follow_up: {
        eligible_at: "2026-07-25T11:00:00Z",
        use_follow_up_queries: false,
        revisit_urls: ["https://metservice.com/a"],
      },
    });
    expect(parsed.scheduled_follow_up).toEqual({
      eligible_at: "2026-07-25T11:00:00Z",
      work: { kind: "revisit", revisit_urls: ["https://metservice.com/a"] },
    });
  });

  it("keeps a done answer from also digging immediately", () => {
    const action = explicitNextAction({
      action: "done",
      use_follow_up_queries: true,
      revisit_urls: ["https://metservice.com/a"],
      recheck_after_hours: 6,
      reasoning: "Check again after the window closes.",
    });
    expect(action.immediate).toEqual({ kind: "baseline" });
    expect(action.schedule?.work).toEqual({
      kind: "queries_and_revisit",
      revisit_urls: ["https://metservice.com/a"],
    });
  });

  it("rejects a primary fact that neither confirms nor vetoes", () => {
    expect(
      PrimaryFactSchema.safeParse({
        confirmed: false,
        veto: false,
        event_date: "2026-07-25T00:00:00.000Z",
        quote: "no",
        value: "no",
      }).success,
    ).toBe(false);
    expect(
      PrimaryFactSchema.parse({
        confirmed: true,
        veto: true,
        event_date: "2026-07-25T00:00:00.000Z",
        quote: "yes",
        value: "yes",
      }).outcome,
    ).toBe("met");
  });
});

describe("planStateForSpec", () => {
  it("returns defaults for missing or malformed state", () => {
    expect(planStateForSpec(spec()).scheduled_follow_up).toBeNull();
    const malformed = spec({
      plan_state: { url_revisits: "junk" } as unknown as PlanRuntimeState,
    });
    expect(planStateForSpec(malformed).url_revisits).toEqual({});
  });
});

describe("filterRevisitUrls", () => {
  const url = "https://www.metservice.com/locations/auckland";
  const seen = new Set([url]);

  it("allows a seen URL on an allowed domain within budget", () => {
    expect(filterRevisitUrls(plan(), state(), [url], seen)).toEqual([url]);
  });

  it("returns nothing when the policy disallows re-checks", () => {
    const p = plan({
      revisit: { mode: "never" },
    });
    expect(filterRevisitUrls(p, state(), [url], seen)).toEqual([]);
  });

  it("rejects URLs never seen before or on unlisted domains", () => {
    expect(
      filterRevisitUrls(plan(), state(), ["https://metservice.com/new"], seen),
    ).toEqual([]);
    expect(
      filterRevisitUrls(
        plan(),
        state(),
        ["https://weather.example.com/auckland"],
        new Set(["https://weather.example.com/auckland"]),
      ),
    ).toEqual([]);
  });

  it("enforces the per-URL budget", () => {
    const used = state({
      url_revisits: { [url]: { count: 2, last_at: "2026-07-25T10:00:00Z" } },
    });
    expect(filterRevisitUrls(plan(), used, [url], seen)).toEqual([]);
  });

  it("caps the number of URLs per round and dedupes", () => {
    const urls = [1, 2, 3, 4, 5].map((i) => `https://metservice.com/page-${i}`);
    const allSeen = new Set(urls);
    const result = filterRevisitUrls(
      plan(),
      state(),
      [...urls, urls[0]!],
      allSeen,
    );
    expect(result).toHaveLength(3);
  });
});

describe("recordRevisits", () => {
  it("bumps per-URL counts", () => {
    const url = "https://metservice.com/auckland";
    const once = recordRevisits(state(), [url], "2026-07-25T10:00:00Z");
    const twice = recordRevisits(once, [url], "2026-07-25T14:00:00Z");
    expect(twice.url_revisits[url]?.count).toBe(2);
    expect(twice.url_revisits[url]?.last_at).toBe("2026-07-25T14:00:00Z");
  });
});

describe("isWatchDue (plan cadence)", () => {
  const now = new Date("2026-07-25T12:00:00Z");

  function watchWith(planState?: Partial<PlanRuntimeState>) {
    return {
      spec: spec(planState ? { plan_state: state(planState) } : {}),
    };
  }

  it("is due when it has never run", () => {
    expect(isWatchDue(watchWith(), now)).toBe(true);
  });

  it("is skipped after a recent run with nothing pending", () => {
    expect(
      isWatchDue(watchWith({ last_check_at: "2026-07-25T10:00:00Z" }), now),
    ).toBe(false);
  });

  it("is due again once the free daily cadence elapses", () => {
    expect(
      isWatchDue(watchWith({ last_check_at: "2026-07-24T11:00:00Z" }), now),
    ).toBe(true);
  });

  it("is due on Plus after the 6h baseline", () => {
    expect(
      isWatchDue(
        watchWith({ last_check_at: "2026-07-25T05:00:00Z" }),
        now,
        "plus",
      ),
    ).toBe(true);
  });

  it("is skipped on Plus before the 6h baseline", () => {
    expect(
      isWatchDue(
        watchWith({ last_check_at: "2026-07-25T08:00:00Z" }),
        now,
        "plus",
      ),
    ).toBe(false);
  });

  it("is due early when a pending follow-up's time has arrived", () => {
    expect(
      isWatchDue(
        watchWith({
          last_check_at: "2026-07-25T08:00:00Z",
          scheduled_follow_up: {
            eligible_at: "2026-07-25T11:00:00Z",
            work: { kind: "baseline" },
          },
        }),
        now,
      ),
    ).toBe(true);
  });

  it("is skipped while a pending follow-up is not yet eligible", () => {
    expect(
      isWatchDue(
        watchWith({
          last_check_at: "2026-07-25T08:00:00Z",
          scheduled_follow_up: {
            eligible_at: "2026-07-25T20:00:00Z",
            work: { kind: "baseline" },
          },
        }),
        now,
      ),
    ).toBe(false);
  });
});
