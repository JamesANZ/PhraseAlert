import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  MonitoringPlan,
  NextAction,
  PlanRuntimeState,
  RetrievalCandidate,
  WatchSpec,
} from "@/types";

vi.mock("@/lib/billing/entitlements", () => ({
  getUser: vi.fn(async () => ({
    email: "user@example.com",
    plan: "free",
    billingMode: "none",
    planPeriodEnd: null,
    phoneE164: null,
    webhookUrl: null,
    webhookSecret: null,
  })),
  getEffectivePlan: vi.fn(() => "free"),
  getEffectivePlansForUsers: vi.fn(async () => new Map<string, "free">()),
  planAllowsSms: vi.fn(() => false),
  planAllowsWebhook: vi.fn(() => false),
  shouldDeliverWebhook: vi.fn(() => false),
}));
vi.mock("@/lib/checks", () => ({
  createCheck: vi.fn(async () => "chk_test"),
  createEvidence: vi.fn(async () => undefined),
  listEvidenceUrlsForSearchGroup: vi.fn(async () => new Set<string>()),
  updateCheckFindingsSummary: vi.fn(async () => undefined),
  updateCheckCostCents: vi.fn(async () => undefined),
  searchGroupHasTriggeredCheck: vi.fn(async () => false),
}));
vi.mock("@/lib/detector", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/detector")>();
  return {
    ...actual,
    detectEvent: vi.fn(),
    detectEvents: vi.fn(),
  };
});
vi.mock("@/lib/findings", () => ({
  buildFindingsForNotify: vi.fn(async () => ({ summary: "summary" })),
}));
vi.mock("@/lib/notifications/email", () => ({
  sendWatchTriggeredEmail: vi.fn(async () => undefined),
}));
vi.mock("@/lib/notifications/sms", () => ({
  sendWatchTriggeredSms: vi.fn(async () => undefined),
}));
vi.mock("@/lib/notifications/webhook", () => ({
  sendWatchTriggeredWebhook: vi.fn(async () => undefined),
}));
vi.mock("@/lib/retrieval", () => ({
  retrieveCandidates: vi.fn(async () => []),
  retrieveByUrls: vi.fn(async () => []),
  retrieveSameSite: vi.fn(async () => []),
}));
vi.mock("@/lib/claim", () => ({
  attachClaims: vi.fn(
    async (_spec: unknown, candidates: unknown) => candidates,
  ),
}));
vi.mock("@/lib/watches", () => ({
  updateWatchStatus: vi.fn(async () => null),
  updateWatchPlanState: vi.fn(async () => null),
  markWatchActivity: vi.fn(async () => null),
  resetWatchActivity: vi.fn(async () => null),
}));
vi.mock("@/lib/monitoring-plan", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/monitoring-plan")>();
  return { ...actual, decideNextAction: vi.fn() };
});

import { getCostMeter } from "@/lib/billing/check-cost";
import {
  getEffectivePlansForUsers,
  getUser,
  shouldDeliverWebhook,
} from "@/lib/billing/entitlements";
import { hashExtractContent } from "@/lib/change-gate";
import {
  CheckDeadlineError,
  runCheckForSearchGroup,
  runCheckForWatch,
  shouldConsultPlanner,
} from "@/lib/check";
import {
  createCheck,
  listEvidenceUrlsForSearchGroup,
  searchGroupHasTriggeredCheck,
} from "@/lib/checks";
import { detectEvent, detectEvents } from "@/lib/detector";
import { decideNextAction } from "@/lib/monitoring-plan";
import { sendWatchTriggeredEmail } from "@/lib/notifications/email";
import { sendWatchTriggeredWebhook } from "@/lib/notifications/webhook";
import {
  retrieveByUrls,
  retrieveCandidates,
  retrieveSameSite,
} from "@/lib/retrieval";
import {
  markWatchActivity,
  resetWatchActivity,
  updateWatchPlanState,
  updateWatchStatus,
} from "@/lib/watches";

const CREATED_AT = "2026-07-24T20:00:00+12:00";
const REVISIT_URL = "https://metservice.com/auckland-daily";

function plan(overrides: Partial<MonitoringPlan> = {}): MonitoringPlan {
  return {
    plan_version: 1,
    baseline_queries: ["Auckland rainfall recorded 25 July 2026"],
    follow_up_queries: ["MetService Auckland rainfall daily summary"],
    revisit: {
      allowed: true,
      domains: ["metservice.com"],
      max_revisits_per_url: 2,
    },
    ...overrides,
  };
}

function spec(overrides: Partial<WatchSpec> = {}): WatchSpec {
  return {
    id: "w_test",
    raw_input: "Notify me if Auckland records rain on Saturday, 25 July 2026",
    clarified_statement:
      "Auckland records measurable rainfall on Saturday 25 July 2026",
    trigger_conditions: ["Official rainfall recorded in Auckland on 25 July"],
    non_triggers: ["Forecasts"],
    entities: ["Auckland"],
    search_queries: ["Auckland rainfall recorded 25 July 2026"],
    authoritative_domains: ["metservice.com"],
    monitoring_plan: plan(),
    created_at: CREATED_AT,
    ...overrides,
  };
}

function watchRow(specOverrides: Partial<WatchSpec> = {}) {
  return {
    id: "w_test",
    userId: "u_test",
    rawInput: "Notify me if Auckland records rain on Saturday, 25 July 2026",
    spec: spec(specOverrides),
    status: "watching" as const,
    createdAt: CREATED_AT,
    triggeredAt: null,
    lastActivityAt: CREATED_AT,
    lastViewedAt: CREATED_AT,
    shareToken: null,
    searchGroupId: "w_test",
    starred: false,
  };
}

function candidate(
  url: string,
  overrides: Partial<RetrievalCandidate> = {},
): RetrievalCandidate {
  return {
    url,
    domain: new URL(url).hostname.replace(/^www\./, ""),
    title: url,
    snippet: "snippet",
    published_at: "2026-07-25T10:00:00+12:00",
    retrieval_source: "tavily",
    ...overrides,
  };
}

function page(
  url: string,
  extractText: string,
  overrides: Partial<RetrievalCandidate> = {},
) {
  return {
    candidate: candidate(url, { snippet: extractText, ...overrides }),
    contentHash: hashExtractContent(extractText),
    text: extractText,
  };
}

function planState(
  overrides: Partial<PlanRuntimeState> = {},
): PlanRuntimeState {
  return {
    last_check_at: "2026-07-25T06:00:00Z",
    scheduled_follow_up: null,
    planner_note: null,
    url_revisits: {},
    url_fingerprints: {},
    ...overrides,
  };
}

function nextAction(overrides: Partial<NextAction> = {}): NextAction {
  return {
    action: "done",
    use_follow_up_queries: false,
    revisit_urls: [],
    recheck_after_hours: null,
    reasoning: "test",
    ...overrides,
  };
}

function mockDetect(
  fn: (candidate: RetrievalCandidate) => {
    verdict: "TRIGGERED" | "NOT_TRIGGERED" | "AMBIGUOUS";
    confidence: number;
    event_date_claimed?: string | null;
  },
) {
  const impl = async (
    _spec: WatchSpec,
    c: RetrievalCandidate,
  ): Promise<{
    verdict: "TRIGGERED" | "NOT_TRIGGERED" | "AMBIGUOUS";
    confidence: number;
    reasoning: string;
    event_date_claimed: string | null;
    model: string;
  }> => {
    const r = fn(c);
    return {
      verdict: r.verdict,
      confidence: r.confidence,
      reasoning: "mock",
      event_date_claimed: r.event_date_claimed ?? null,
      model: "mock-model",
    };
  };
  vi.mocked(detectEvent).mockImplementation(impl);
  vi.mocked(detectEvents).mockImplementation(async (spec, candidates) =>
    Promise.all(candidates.map((c) => impl(spec, c))),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(listEvidenceUrlsForSearchGroup).mockResolvedValue(new Set());
  vi.mocked(retrieveCandidates).mockResolvedValue([]);
  vi.mocked(retrieveByUrls).mockResolvedValue([]);
  vi.mocked(retrieveSameSite).mockResolvedValue([]);
  vi.mocked(getUser).mockResolvedValue({
    email: "user@example.com",
  } as Awaited<ReturnType<typeof getUser>>);
  vi.mocked(decideNextAction).mockResolvedValue(nextAction());
  vi.mocked(searchGroupHasTriggeredCheck).mockResolvedValue(false);
});

describe("runCheckForWatch", () => {
  it("runs exactly one extra round when the AI says dig deeper", async () => {
    vi.mocked(retrieveCandidates)
      .mockResolvedValueOnce([candidate("https://news.example.com/a")])
      .mockResolvedValueOnce([candidate("https://other.example.com/b")]);
    mockDetect(() => ({ verdict: "AMBIGUOUS", confidence: 0.4 }));
    vi.mocked(decideNextAction).mockResolvedValue(
      nextAction({ action: "dig_deeper", use_follow_up_queries: true }),
    );

    const result = await runCheckForWatch(watchRow());

    expect(result.followUpRan).toBe(true);
    expect(vi.mocked(retrieveCandidates)).toHaveBeenCalledTimes(2);
    expect(vi.mocked(retrieveCandidates).mock.calls[0]![1]).toMatchObject({
      queries: plan().baseline_queries,
      mode: "baseline",
    });
    expect(vi.mocked(retrieveCandidates).mock.calls[1]![1]).toMatchObject({
      queries: plan().follow_up_queries,
      mode: "deep",
    });
    // One planner consultation, no third retrieval round.
    expect(vi.mocked(decideNextAction)).toHaveBeenCalledTimes(1);
    expect(result.triggered).toBe(false);
  });

  it("runs pending follow-up queries alone in deep mode (does not merge baseline)", async () => {
    vi.mocked(retrieveCandidates).mockResolvedValueOnce([
      candidate("https://news.example.com/follow"),
    ]);
    mockDetect(() => ({ verdict: "AMBIGUOUS", confidence: 0.4 }));

    await runCheckForWatch(
      watchRow({
        plan_state: planState({
          scheduled_follow_up: {
            eligible_at: "2026-07-25T10:00:00Z",
            use_follow_up_queries: true,
            revisit_urls: [],
          },
        }),
      }),
    );

    expect(vi.mocked(retrieveCandidates)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(retrieveCandidates).mock.calls[0]![1]).toMatchObject({
      queries: plan().follow_up_queries,
      mode: "deep",
    });
    // Follow-ups already spent in round 1 — planner must not offer them again.
    expect(vi.mocked(decideNextAction).mock.calls[0]![0]).toMatchObject({
      followUpQueriesAvailable: false,
    });
  });

  it("does not consult the planner or keep searching once it notifies", async () => {
    vi.mocked(retrieveCandidates).mockResolvedValueOnce([
      candidate("https://metservice.com/confirmed"),
    ]);
    mockDetect(() => ({
      verdict: "TRIGGERED",
      confidence: 0.9,
      event_date_claimed: "2026-07-25",
    }));

    const result = await runCheckForWatch(watchRow());

    expect(result.triggered).toBe(true);
    expect(result.followUpRan).toBe(false);
    expect(vi.mocked(decideNextAction)).not.toHaveBeenCalled();
    expect(vi.mocked(updateWatchStatus)).toHaveBeenCalledWith(
      "w_test",
      "u_test",
      "triggered",
    );
    expect(vi.mocked(markWatchActivity)).toHaveBeenCalledWith(
      "w_test",
      "u_test",
      expect.any(String),
    );
    expect(vi.mocked(retrieveCandidates)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sendWatchTriggeredEmail)).toHaveBeenCalledTimes(1);
  });

  it("notifies from a mixed batch when one authoritative source is TRIGGERED", async () => {
    vi.mocked(retrieveCandidates).mockResolvedValueOnce([
      candidate("https://news.example.com/forecast"),
      candidate("https://metservice.com/confirmed"),
    ]);
    mockDetect((c) =>
      c.url.includes("metservice.com")
        ? {
            verdict: "TRIGGERED",
            confidence: 0.9,
            event_date_claimed: "2026-07-25",
          }
        : { verdict: "NOT_TRIGGERED", confidence: 0.8 },
    );

    const result = await runCheckForWatch(watchRow());

    expect(result.triggered).toBe(true);
    expect(result.decision.should_notify).toBe(true);
    expect(vi.mocked(detectEvents)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(detectEvents).mock.calls[0]![1]).toHaveLength(2);
    expect(vi.mocked(decideNextAction)).not.toHaveBeenCalled();
    expect(vi.mocked(sendWatchTriggeredEmail)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(updateWatchStatus)).toHaveBeenCalledWith(
      "w_test",
      "u_test",
      "triggered",
    );
  });

  it("still consults the planner for a solo trigger below the notify threshold", async () => {
    vi.mocked(retrieveCandidates).mockResolvedValueOnce([
      candidate("https://news.example.com/maybe"),
    ]);
    mockDetect(() => ({
      verdict: "TRIGGERED",
      confidence: 0.8,
      event_date_claimed: "2026-07-25",
    }));

    const result = await runCheckForWatch(watchRow());

    expect(result.triggered).toBe(false);
    expect(result.decision.should_notify).toBe(false);
    expect(result.decision.needs_corroboration).toBe(true);
    expect(vi.mocked(markWatchActivity)).toHaveBeenCalledWith(
      "w_test",
      "u_test",
      expect.any(String),
    );
    expect(vi.mocked(decideNextAction)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sendWatchTriggeredEmail)).not.toHaveBeenCalled();
    expect(vi.mocked(sendWatchTriggeredWebhook)).not.toHaveBeenCalled();
  });

  it("POSTs a Max webhook once when url and secret are saved", async () => {
    vi.mocked(retrieveCandidates).mockResolvedValueOnce([
      candidate("https://metservice.com/confirmed"),
    ]);
    mockDetect(() => ({
      verdict: "TRIGGERED",
      confidence: 0.9,
      event_date_claimed: "2026-07-25",
    }));
    vi.mocked(getUser).mockResolvedValue({
      email: "user@example.com",
      webhookUrl: "https://hooks.example.com/pa",
      webhookSecret: "whsec_abc",
    } as Awaited<ReturnType<typeof getUser>>);
    vi.mocked(shouldDeliverWebhook).mockReturnValue(true);

    const result = await runCheckForWatch(watchRow());

    expect(result.triggered).toBe(true);
    expect(vi.mocked(sendWatchTriggeredWebhook)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sendWatchTriggeredWebhook)).toHaveBeenCalledWith(
      "https://hooks.example.com/pa",
      "whsec_abc",
      expect.objectContaining({ summary: "summary" }),
    );
  });

  it("starts webhook delivery while email is still in flight", async () => {
    vi.mocked(retrieveCandidates).mockResolvedValueOnce([
      candidate("https://metservice.com/confirmed"),
    ]);
    mockDetect(() => ({
      verdict: "TRIGGERED",
      confidence: 0.9,
      event_date_claimed: "2026-07-25",
    }));
    vi.mocked(getUser).mockResolvedValue({
      email: "user@example.com",
      webhookUrl: "https://hooks.example.com/pa",
      webhookSecret: "whsec_abc",
    } as Awaited<ReturnType<typeof getUser>>);
    vi.mocked(shouldDeliverWebhook).mockReturnValue(true);
    let finishEmail!: () => void;
    vi.mocked(sendWatchTriggeredEmail).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishEmail = resolve;
        }),
    );

    const running = runCheckForWatch(watchRow());
    await vi.waitFor(() => {
      expect(vi.mocked(sendWatchTriggeredEmail)).toHaveBeenCalledTimes(1);
      expect(vi.mocked(sendWatchTriggeredWebhook)).toHaveBeenCalledTimes(1);
    });
    finishEmail();
    await running;
  });

  it("does not POST a webhook for Plus even when a URL is stored", async () => {
    vi.mocked(retrieveCandidates).mockResolvedValueOnce([
      candidate("https://metservice.com/confirmed"),
    ]);
    mockDetect(() => ({
      verdict: "TRIGGERED",
      confidence: 0.9,
      event_date_claimed: "2026-07-25",
    }));
    vi.mocked(getUser).mockResolvedValue({
      email: "user@example.com",
      webhookUrl: "https://hooks.example.com/pa",
      webhookSecret: "whsec_abc",
    } as Awaited<ReturnType<typeof getUser>>);
    vi.mocked(shouldDeliverWebhook).mockReturnValue(false);

    await runCheckForWatch(watchRow());

    expect(vi.mocked(sendWatchTriggeredWebhook)).not.toHaveBeenCalled();
  });

  it("does not POST a webhook when Max has no URL", async () => {
    vi.mocked(retrieveCandidates).mockResolvedValueOnce([
      candidate("https://metservice.com/confirmed"),
    ]);
    mockDetect(() => ({
      verdict: "TRIGGERED",
      confidence: 0.9,
      event_date_claimed: "2026-07-25",
    }));
    vi.mocked(shouldDeliverWebhook).mockReturnValue(false);

    await runCheckForWatch(watchRow());

    expect(vi.mocked(sendWatchTriggeredWebhook)).not.toHaveBeenCalled();
  });

  it("still marks the watch triggered when the webhook throws", async () => {
    vi.mocked(retrieveCandidates).mockResolvedValueOnce([
      candidate("https://metservice.com/confirmed"),
    ]);
    mockDetect(() => ({
      verdict: "TRIGGERED",
      confidence: 0.9,
      event_date_claimed: "2026-07-25",
    }));
    vi.mocked(shouldDeliverWebhook).mockReturnValue(true);
    vi.mocked(getUser).mockResolvedValue({
      email: "user@example.com",
      webhookUrl: "https://hooks.example.com/pa",
      webhookSecret: "whsec_abc",
    } as Awaited<ReturnType<typeof getUser>>);
    vi.mocked(sendWatchTriggeredWebhook).mockRejectedValueOnce(
      new Error("Webhook POST failed: 500"),
    );

    const result = await runCheckForWatch(watchRow());

    expect(result.triggered).toBe(true);
    expect(vi.mocked(sendWatchTriggeredEmail)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(updateWatchStatus)).toHaveBeenCalledWith(
      "w_test",
      "u_test",
      "triggered",
    );
  });

  it("does not POST a webhook when the watch is already triggered", async () => {
    vi.mocked(retrieveCandidates).mockResolvedValueOnce([
      candidate("https://metservice.com/confirmed"),
    ]);
    mockDetect(() => ({
      verdict: "TRIGGERED",
      confidence: 0.9,
      event_date_claimed: "2026-07-25",
    }));
    vi.mocked(shouldDeliverWebhook).mockReturnValue(true);

    await runCheckForWatch({ ...watchRow(), status: "triggered" });

    expect(vi.mocked(sendWatchTriggeredWebhook)).not.toHaveBeenCalled();
    expect(vi.mocked(updateWatchStatus)).not.toHaveBeenCalled();
  });

  it("keeps already-seen URLs blocked by default", async () => {
    const seenUrl = "https://news.example.com/seen";
    vi.mocked(listEvidenceUrlsForSearchGroup).mockResolvedValue(
      new Set([seenUrl]),
    );
    vi.mocked(retrieveCandidates).mockResolvedValueOnce([
      candidate(seenUrl),
      candidate("https://news.example.com/new"),
    ]);
    mockDetect(() => ({ verdict: "NOT_TRIGGERED", confidence: 0.8 }));

    const result = await runCheckForWatch(watchRow());

    expect(result.sourcesEvaluated).toBe(1);
    expect(vi.mocked(markWatchActivity)).not.toHaveBeenCalled();
    expect(vi.mocked(detectEvents).mock.calls[0]![1][0]?.url).toBe(
      "https://news.example.com/new",
    );
  });

  it("treats a tracking-param URL as the same already-seen article", async () => {
    vi.mocked(listEvidenceUrlsForSearchGroup).mockResolvedValue(
      new Set(["https://news.example.com/seen"]),
    );
    vi.mocked(retrieveCandidates).mockResolvedValueOnce([
      candidate("https://news.example.com/seen?utm_source=twitter&fbclid=abc"),
      candidate("https://news.example.com/new"),
    ]);
    mockDetect(() => ({ verdict: "NOT_TRIGGERED", confidence: 0.8 }));

    const result = await runCheckForWatch(watchRow());

    expect(result.sourcesEvaluated).toBe(1);
    expect(vi.mocked(detectEvents).mock.calls[0]![1]).toHaveLength(1);
    expect(vi.mocked(detectEvents).mock.calls[0]![1][0]?.url).toBe(
      "https://news.example.com/new",
    );
  });

  it("re-checks an updated page the AI queued and can trigger from it (rain-alert shape)", async () => {
    // A previous run saw the page while it showed no rain; the AI queued a
    // re-check for after the day ends. This run re-fetches it, now updated.
    const extract = "14.2 mm of rain recorded in Auckland on Saturday 25 July";
    vi.mocked(listEvidenceUrlsForSearchGroup).mockResolvedValue(
      new Set([REVISIT_URL]),
    );
    vi.mocked(retrieveByUrls).mockResolvedValue([page(REVISIT_URL, extract)]);
    mockDetect((c) =>
      c.url === REVISIT_URL
        ? {
            verdict: "TRIGGERED",
            confidence: 0.9,
            event_date_claimed: "2026-07-25",
          }
        : { verdict: "NOT_TRIGGERED", confidence: 0.8 },
    );

    const result = await runCheckForWatch(
      watchRow({
        plan_state: planState({
          scheduled_follow_up: {
            eligible_at: "2026-07-25T10:00:00Z",
            use_follow_up_queries: false,
            revisit_urls: [REVISIT_URL],
          },
          url_fingerprints: {
            [REVISIT_URL]: {
              content_hash: hashExtractContent("no rain yet"),
              last_seen_at: "2026-07-25T06:00:00Z",
            },
          },
        }),
      }),
    );

    expect(vi.mocked(retrieveByUrls)).toHaveBeenCalledWith(
      expect.anything(),
      [REVISIT_URL],
      expect.anything(),
    );
    expect(result.triggered).toBe(true);
    // The re-check consumed budget in the saved state.
    const savedState = vi.mocked(updateWatchPlanState).mock.calls[0]![2];
    expect(savedState.url_revisits[REVISIT_URL]?.count).toBe(1);
    expect(savedState.scheduled_follow_up).toBeNull();
    expect(savedState.url_fingerprints[REVISIT_URL]?.content_hash).toBe(
      hashExtractContent(extract),
    );
  });

  it("skips detectEvent when a revisited page fingerprint is unchanged", async () => {
    const extract = "official page still shows no change";
    const hash = hashExtractContent(extract);
    vi.mocked(listEvidenceUrlsForSearchGroup).mockResolvedValue(
      new Set([REVISIT_URL]),
    );
    vi.mocked(retrieveByUrls).mockResolvedValue([page(REVISIT_URL, extract)]);

    const result = await runCheckForWatch(
      watchRow({
        plan_state: planState({
          scheduled_follow_up: {
            eligible_at: "2026-07-25T10:00:00Z",
            use_follow_up_queries: false,
            revisit_urls: [REVISIT_URL],
          },
          url_fingerprints: {
            [REVISIT_URL]: {
              content_hash: hash,
              last_seen_at: "2026-07-25T06:00:00Z",
            },
          },
        }),
      }),
    );

    expect(vi.mocked(detectEvent)).not.toHaveBeenCalled();
    expect(vi.mocked(detectEvents)).not.toHaveBeenCalled();
    expect(result.sourcesEvaluated).toBe(0);
    expect(result.triggered).toBe(false);
    expect(vi.mocked(decideNextAction)).not.toHaveBeenCalled();
    expect(vi.mocked(markWatchActivity)).not.toHaveBeenCalled();
    const savedState = vi.mocked(updateWatchPlanState).mock.calls[0]![2];
    expect(savedState.planner_note).toContain("change_gate");
    expect(savedState.url_fingerprints[REVISIT_URL]?.content_hash).toBe(hash);
  });

  it("does not mark findings activity when every source is NOT_TRIGGERED", async () => {
    vi.mocked(retrieveCandidates).mockResolvedValueOnce([
      candidate("https://news.example.com/forecast"),
    ]);
    mockDetect(() => ({ verdict: "NOT_TRIGGERED", confidence: 0.85 }));

    const result = await runCheckForWatch(watchRow());

    expect(result.triggered).toBe(false);
    expect(result.sourcesEvaluated).toBe(1);
    expect(vi.mocked(markWatchActivity)).not.toHaveBeenCalled();
    expect(vi.mocked(resetWatchActivity)).not.toHaveBeenCalled();
  });

  it("clears a leftover findings stamp when a negative check has no TRIGGERED history", async () => {
    vi.mocked(retrieveCandidates).mockResolvedValueOnce([
      candidate("https://news.example.com/forecast"),
    ]);
    mockDetect(() => ({ verdict: "NOT_TRIGGERED", confidence: 0.85 }));
    vi.mocked(searchGroupHasTriggeredCheck).mockResolvedValue(false);

    await runCheckForWatch({
      ...watchRow(),
      lastActivityAt: "2026-08-01T00:00:00.000Z",
    });

    expect(vi.mocked(markWatchActivity)).not.toHaveBeenCalled();
    expect(vi.mocked(resetWatchActivity)).toHaveBeenCalledWith(
      "w_test",
      "u_test",
    );
  });

  it("does not consult the dig-deeper planner when round 1 judges nothing", async () => {
    const result = await runCheckForWatch(watchRow());

    expect(result.sourcesEvaluated).toBe(0);
    expect(result.followUpRan).toBe(false);
    expect(vi.mocked(decideNextAction)).not.toHaveBeenCalled();
    expect(vi.mocked(markWatchActivity)).not.toHaveBeenCalled();
    const savedState = vi.mocked(updateWatchPlanState).mock.calls[0]![2];
    expect(savedState.planner_note).toBe(
      "change_gate: no new or changed candidates",
    );
  });

  it("refuses a queued re-check whose per-URL budget is exhausted", async () => {
    vi.mocked(listEvidenceUrlsForSearchGroup).mockResolvedValue(
      new Set([REVISIT_URL]),
    );
    mockDetect(() => ({ verdict: "NOT_TRIGGERED", confidence: 0.8 }));

    await runCheckForWatch(
      watchRow({
        plan_state: planState({
          scheduled_follow_up: {
            eligible_at: "2026-07-25T10:00:00Z",
            use_follow_up_queries: false,
            revisit_urls: [REVISIT_URL],
          },
          url_revisits: {
            [REVISIT_URL]: { count: 2, last_at: "2026-07-25T06:00:00Z" },
          },
        }),
      }),
    );

    expect(vi.mocked(retrieveByUrls)).toHaveBeenCalledWith(
      expect.anything(),
      [],
      expect.anything(),
    );
  });

  it("saves a pending follow-up when the AI schedules a recheck", async () => {
    vi.mocked(retrieveCandidates).mockResolvedValueOnce([
      candidate("https://news.example.com/early"),
    ]);
    mockDetect(() => ({ verdict: "AMBIGUOUS", confidence: 0.5 }));
    vi.mocked(decideNextAction).mockResolvedValue(
      nextAction({
        action: "done",
        recheck_after_hours: 6,
        reasoning: "Event window closes tonight; confirm after that.",
      }),
    );

    const result = await runCheckForWatch(watchRow());

    expect(result.triggered).toBe(false);
    const savedState = vi.mocked(updateWatchPlanState).mock.calls[0]![2];
    expect(savedState.scheduled_follow_up).not.toBeNull();
    expect(savedState.scheduled_follow_up?.eligible_at).toEqual(
      expect.any(String),
    );
    expect(savedState.planner_note).toContain("Event window closes");
  });

  it("legacy watches without a plan still run with today's behavior", async () => {
    vi.mocked(retrieveCandidates).mockResolvedValueOnce([
      candidate("https://news.example.com/x"),
    ]);
    mockDetect(() => ({ verdict: "NOT_TRIGGERED", confidence: 0.8 }));

    const result = await runCheckForWatch(
      watchRow({ monitoring_plan: undefined }),
    );

    expect(result.sourcesEvaluated).toBe(1);
    expect(vi.mocked(retrieveCandidates).mock.calls[0]![1]).toMatchObject({
      queries: spec().search_queries,
      mode: "baseline",
    });
  });

  it("reuses cron's preloaded plans instead of querying users again", async () => {
    await runCheckForSearchGroup([watchRow()], {
      plansByUser: new Map([["u_test", "max"]]),
    });

    expect(vi.mocked(getEffectivePlansForUsers)).not.toHaveBeenCalled();
  });

  it("defers an expired group before retrieval or persistence", async () => {
    await expect(
      runCheckForSearchGroup([watchRow()], { deadlineAt: Date.now() - 1 }),
    ).rejects.toBeInstanceOf(CheckDeadlineError);

    expect(vi.mocked(retrieveCandidates)).not.toHaveBeenCalled();
    expect(vi.mocked(retrieveByUrls)).not.toHaveBeenCalled();
    expect(vi.mocked(createCheck)).not.toHaveBeenCalled();
  });

  it("runs one search and stores one check for a search group", async () => {
    vi.mocked(retrieveCandidates).mockResolvedValueOnce([
      candidate("https://cnbc.com/cramer-bitcoin"),
    ]);
    mockDetect(() => ({ verdict: "NOT_TRIGGERED", confidence: 0.8 }));

    const original = watchRow();
    const copy = {
      ...original,
      id: "w_copy",
      userId: "u_copy",
      createdAt: "2026-08-25T00:00:00.000Z",
      searchGroupId: "w_test",
    };

    const results = await runCheckForSearchGroup([copy, original]);

    expect(vi.mocked(retrieveCandidates)).toHaveBeenCalledTimes(1);
    expect(results).toHaveLength(2);
    expect(results.map((row) => row.watchId).sort()).toEqual([
      "w_copy",
      "w_test",
    ]);
    expect(vi.mocked(createCheck)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(createCheck)).toHaveBeenCalledWith(
      expect.objectContaining({
        watchId: "w_test",
        searchGroupId: "w_test",
      }),
    );
    expect(new Set(results.map((row) => row.checkId))).toEqual(
      new Set(["chk_test"]),
    );
    expect(vi.mocked(updateWatchPlanState)).toHaveBeenCalledTimes(2);
    expect(results[0]?.decision.should_notify).toBe(
      results[1]?.decision.should_notify,
    );
    expect(
      results.every((row) => row.decision.top_verdict === "NOT_TRIGGERED"),
    ).toBe(true);
    expect(results.every((row) => row.triggered === false)).toBe(true);
  });

  it("notifies every watching copy from the shared search-group judgment", async () => {
    vi.mocked(retrieveCandidates).mockResolvedValueOnce([
      candidate("https://metservice.com/confirmed"),
    ]);
    mockDetect(() => ({
      verdict: "TRIGGERED",
      confidence: 0.9,
      event_date_claimed: "2026-07-25",
    }));

    const original = watchRow();
    const copy = {
      ...original,
      id: "w_copy",
      userId: "u_copy",
      createdAt: "2026-08-25T00:00:00.000Z",
      searchGroupId: "w_test",
    };

    const results = await runCheckForSearchGroup([copy, original]);

    expect(vi.mocked(retrieveCandidates)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(detectEvents)).toHaveBeenCalledTimes(1);
    expect(results.every((row) => row.triggered)).toBe(true);
    expect(results.every((row) => row.decision.should_notify)).toBe(true);
    expect(vi.mocked(createCheck)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sendWatchTriggeredEmail)).toHaveBeenCalledTimes(2);
    expect(
      vi
        .mocked(sendWatchTriggeredEmail)
        .mock.calls.map((call) => call[1].watchId)
        .sort(),
    ).toEqual(["w_copy", "w_test"]);
    expect(vi.mocked(updateWatchStatus)).toHaveBeenCalledWith(
      "w_copy",
      "u_copy",
      "triggered",
    );
    expect(vi.mocked(updateWatchStatus)).toHaveBeenCalledWith(
      "w_test",
      "u_test",
      "triggered",
    );
  });

  it("does not consult the planner when every judged source is NOT_TRIGGERED", async () => {
    vi.mocked(retrieveCandidates).mockResolvedValueOnce([
      candidate("https://news.example.com/a"),
      candidate("https://news.example.com/b"),
    ]);
    mockDetect(() => ({ verdict: "NOT_TRIGGERED", confidence: 0.8 }));

    const result = await runCheckForWatch(watchRow());

    expect(result.sourcesEvaluated).toBe(2);
    expect(vi.mocked(detectEvents)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(detectEvents).mock.calls[0]![1]).toHaveLength(2);
    expect(vi.mocked(decideNextAction)).not.toHaveBeenCalled();
    expect(vi.mocked(retrieveCandidates)).toHaveBeenCalledTimes(1);
    const savedState = vi.mocked(updateWatchPlanState).mock.calls[0]![2];
    expect(savedState.planner_note).toContain("planner_skip");
  });

  it("records 0 costCents when the check spent nothing", async () => {
    const result = await runCheckForWatch(watchRow());
    expect(result.sourcesEvaluated).toBe(0);
    expect(vi.mocked(createCheck)).toHaveBeenCalledWith(
      expect.objectContaining({ costCents: 0 }),
    );
  });

  it("records costCents from Tavily + HF usage accumulated during the check", async () => {
    vi.mocked(retrieveCandidates).mockResolvedValueOnce([
      candidate("https://news.example.com/a"),
    ]);
    vi.mocked(detectEvents).mockImplementation(async (_spec, candidates) => {
      getCostMeter()?.addTavilyCredits(2.6);
      getCostMeter()?.addHfUsage(5 * 2000, 5 * 250);
      return candidates.map((c) => ({
        verdict: "NOT_TRIGGERED" as const,
        confidence: 0.8,
        reasoning: "mock",
        event_date_claimed: null,
        model: "mock-model",
      }));
    });

    await runCheckForWatch(watchRow());

    expect(vi.mocked(createCheck)).toHaveBeenCalledWith(
      expect.objectContaining({ costCents: 2 }),
    );
  });

  it("enforces allowed_sources end-to-end: drops off-stem candidates and triggers on a matching stem", async () => {
    vi.mocked(retrieveCandidates).mockResolvedValueOnce([
      candidate("https://www.reuters.com/markets/sec-etf-approved"),
      candidate("https://www.sec.gov/edgar/filing-123"),
      candidate("https://www.sec.gov/news/press-release/2026-42"),
    ]);
    mockDetect(() => ({
      verdict: "TRIGGERED",
      confidence: 0.8,
      event_date_claimed: "2026-07-25",
    }));

    const result = await runCheckForWatch(
      watchRow({
        authoritative_domains: [],
        allowed_sources: ["sec.gov/news"],
      }),
    );

    expect(result.sourcesRetrieved).toBe(3);
    expect(result.sourcesEvaluated).toBe(1);
    expect(vi.mocked(detectEvents)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(detectEvents).mock.calls[0]![1].map((c) => c.url)).toEqual(
      ["https://www.sec.gov/news/press-release/2026-42"],
    );
    expect(result.triggered).toBe(true);
    expect(result.decision.should_notify).toBe(true);
    expect(vi.mocked(createCheck)).toHaveBeenCalledWith(
      expect.objectContaining({
        checkTrace: expect.objectContaining({
          dropped: [
            {
              url: "https://www.reuters.com/markets/sec-etf-approved",
              reason: "source_mismatch",
            },
            {
              url: "https://www.sec.gov/edgar/filing-123",
              reason: "source_mismatch",
            },
          ],
        }),
      }),
    );
  });
});

describe("shouldConsultPlanner", () => {
  const notTriggered = {
    candidate: candidate("https://news.example.com/a"),
    detection: {
      verdict: "NOT_TRIGGERED" as const,
      confidence: 0.8,
      reasoning: "no",
      event_date_claimed: null,
    },
  };

  it("skips all-clear NOT_TRIGGERED rounds", () => {
    expect(
      shouldConsultPlanner(
        {
          should_notify: false,
          top_verdict: "NOT_TRIGGERED",
          top_confidence: 0.8,
          evidence: [notTriggered],
          needs_corroboration: false,
          reasoning: "No triggered evidence.",
        },
        [notTriggered],
      ),
    ).toBe(false);
  });

  it("runs when a solo trigger needs corroboration", () => {
    const weakTrigger = {
      candidate: candidate("https://news.example.com/a"),
      detection: {
        verdict: "TRIGGERED" as const,
        confidence: 0.8,
        reasoning: "single source",
        event_date_claimed: "2026-07-25",
      },
    };
    expect(
      shouldConsultPlanner(
        {
          should_notify: false,
          top_verdict: "TRIGGERED",
          top_confidence: 0.8,
          evidence: [weakTrigger],
          needs_corroboration: true,
          reasoning:
            "Single trigger below the solo-source confidence threshold; requires corroboration.",
        },
        [weakTrigger],
      ),
    ).toBe(true);
  });

  it("runs when a source is AMBIGUOUS or needs corroboration", () => {
    const ambiguous = {
      ...notTriggered,
      detection: {
        ...notTriggered.detection,
        verdict: "AMBIGUOUS" as const,
      },
    };
    expect(
      shouldConsultPlanner(
        {
          should_notify: false,
          top_verdict: "AMBIGUOUS",
          top_confidence: 0.4,
          evidence: [ambiguous],
          needs_corroboration: false,
          reasoning: "Best verdict ambiguous; no notification.",
        },
        [ambiguous],
      ),
    ).toBe(true);
  });
});

const PAGE_URL = "https://www.unsw.edu.au/ai/courses/sydney";
const PAGE_BASELINE =
  "Current courses include data science. No new AI intake is listed on this page.";

function pageWatch() {
  return watchRow({
    raw_input: `Notify me if this page announces a new AI course ${PAGE_URL}`,
    clarified_statement: "UNSW announces that a new AI course is opening",
    trigger_conditions: ["A new UNSW AI course is announced"],
    non_triggers: ["Existing courses", "Guides"],
    entities: ["UNSW"],
    search_queries: ["site:unsw.edu.au new AI course opening"],
    authoritative_domains: ["unsw.edu.au"],
    monitoring_plan: plan({
      baseline_queries: ["site:unsw.edu.au new AI course opening"],
      follow_up_queries: [],
      revisit: {
        allowed: true,
        domains: ["unsw.edu.au"],
        max_revisits_per_url: 3,
      },
    }),
    page_target: {
      url: PAGE_URL,
      site_domain: "unsw.edu.au",
      baseline_hash: hashExtractContent(PAGE_BASELINE),
      baseline_excerpt: PAGE_BASELINE,
      captured_at: CREATED_AT,
    },
  });
}

describe("pinned page checks", () => {
  it("stays quiet when the pinned page hash is unchanged", async () => {
    vi.mocked(retrieveByUrls).mockResolvedValue([
      page(PAGE_URL, PAGE_BASELINE),
    ]);

    const result = await runCheckForWatch(pageWatch());

    expect(result.triggered).toBe(false);
    expect(vi.mocked(detectEvents)).not.toHaveBeenCalled();
    expect(vi.mocked(retrieveCandidates)).not.toHaveBeenCalled();
    expect(vi.mocked(decideNextAction)).not.toHaveBeenCalled();
  });

  it("notifies when added page text matches, even if the model dates it earlier", async () => {
    const next = `${PAGE_BASELINE} UNSW has opened a new Master of Artificial Intelligence for the 2027 intake in Sydney.`;
    vi.mocked(retrieveByUrls).mockResolvedValue([page(PAGE_URL, next)]);
    mockDetect(() => ({
      verdict: "TRIGGERED",
      confidence: 0.86,
      event_date_claimed: "2020-01-01",
    }));

    const result = await runCheckForWatch(pageWatch());

    expect(result.triggered).toBe(true);
    expect(vi.mocked(retrieveCandidates)).not.toHaveBeenCalled();
    expect(vi.mocked(decideNextAction)).not.toHaveBeenCalled();
    const judged = vi.mocked(detectEvents).mock.calls[0]![1][0]!;
    expect(judged.snippet).toContain("Master of Artificial Intelligence");
    expect(judged.snippet).not.toContain("data science");
  });

  it("stays quiet when the new text does not match the condition", async () => {
    const next = `${PAGE_BASELINE} The footer copyright year is now 2027 and the cookie banner text was updated.`;
    vi.mocked(retrieveByUrls).mockResolvedValue([page(PAGE_URL, next)]);
    mockDetect(() => ({ verdict: "NOT_TRIGGERED", confidence: 0.9 }));

    const result = await runCheckForWatch(pageWatch());

    expect(result.triggered).toBe(false);
    expect(vi.mocked(detectEvents)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(updateWatchStatus)).not.toHaveBeenCalled();
    expect(vi.mocked(retrieveCandidates)).not.toHaveBeenCalled();
  });

  it("notifies when the pinned profile's following count rises by one", async () => {
    const url = "https://www.instagram.com/jamessangalli/";
    const baseline =
      "Instagram Log In jamessangalli 256 followers 487 following James Sangalli This profile is private.";
    const current = baseline.replace("487 following", "488 following");
    vi.mocked(retrieveByUrls).mockResolvedValue([page(url, current)]);

    const result = await runCheckForWatch(
      watchRow({
        raw_input:
          "Notify me if this instagram account follows a new account: https://www.instagram.com/jamessangalli/",
        clarified_statement:
          "Notify me if this instagram account follows a new account: https://www.instagram.com/jamessangalli/",
        trigger_conditions: ["new account follow"],
        non_triggers: ["account unfollow", "existing follows"],
        entities: ["James Sangalli"],
        authoritative_domains: ["instagram.com"],
        page_target: {
          url,
          site_domain: "instagram.com",
          baseline_hash: hashExtractContent(baseline),
          baseline_excerpt: baseline,
          captured_at: CREATED_AT,
        },
      }),
    );

    expect(result.triggered).toBe(true);
    expect(vi.mocked(detectEvents)).not.toHaveBeenCalled();
    expect(vi.mocked(updateWatchStatus)).toHaveBeenCalledWith(
      "w_test",
      "u_test",
      "triggered",
    );
  });

  it("stays quiet when the pinned profile's following count falls", async () => {
    const url = "https://www.instagram.com/jamessangalli/";
    const baseline =
      "Instagram Log In jamessangalli 256 followers 487 following James Sangalli This profile is private.";
    const current = baseline.replace("487 following", "486 following");
    vi.mocked(retrieveByUrls).mockResolvedValue([page(url, current)]);

    const result = await runCheckForWatch(
      watchRow({
        clarified_statement:
          "Notify me if this instagram account follows a new account",
        trigger_conditions: ["new account follow"],
        authoritative_domains: ["instagram.com"],
        page_target: {
          url,
          site_domain: "instagram.com",
          baseline_hash: hashExtractContent(baseline),
          baseline_excerpt: baseline,
          captured_at: CREATED_AT,
        },
      }),
    );

    expect(result.triggered).toBe(false);
    expect(vi.mocked(detectEvents)).not.toHaveBeenCalled();
  });

  it("does not judge an edit that only repeats the baseline", async () => {
    vi.mocked(retrieveByUrls).mockResolvedValue([
      page(PAGE_URL, `${PAGE_BASELINE} ok`),
    ]);

    const result = await runCheckForWatch(pageWatch());

    expect(result.triggered).toBe(false);
    expect(vi.mocked(detectEvents)).not.toHaveBeenCalled();
  });

  it("notifies from a new page on the same site", async () => {
    vi.mocked(retrieveByUrls).mockResolvedValue([]);
    vi.mocked(retrieveSameSite).mockResolvedValue([
      candidate("https://news.unsw.edu.au/2026/07/25/ai-course", {
        published_at: "2026-07-25T10:00:00+12:00",
        snippet: "UNSW opened a new AI course.",
      }),
    ]);
    mockDetect(() => ({
      verdict: "TRIGGERED",
      confidence: 0.9,
      event_date_claimed: "2026-07-25",
    }));

    const result = await runCheckForWatch(pageWatch());

    expect(result.triggered).toBe(true);
    expect(vi.mocked(retrieveCandidates)).not.toHaveBeenCalled();
    expect(vi.mocked(detectEvents).mock.calls[0]![1][0]!.url).toContain(
      "news.unsw.edu.au",
    );
  });

  it("does not notify from a page on another domain", async () => {
    vi.mocked(retrieveByUrls).mockResolvedValue([
      page(PAGE_URL, PAGE_BASELINE),
    ]);
    vi.mocked(retrieveSameSite).mockResolvedValue([
      candidate("https://www.bbc.com/news/unsw-ai", {
        published_at: "2026-07-25T10:00:00+12:00",
        snippet: "UNSW announced a new AI course today.",
      }),
    ]);
    mockDetect(() => ({
      verdict: "TRIGGERED",
      confidence: 0.99,
      event_date_claimed: "2026-07-25",
    }));

    const result = await runCheckForWatch(pageWatch());

    expect(result.triggered).toBe(false);
    expect(vi.mocked(detectEvents)).not.toHaveBeenCalled();
    expect(vi.mocked(retrieveCandidates)).not.toHaveBeenCalled();
  });
});
