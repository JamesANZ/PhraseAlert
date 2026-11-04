import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));

import type { WatchRow } from "@/lib/watches";
import type { WatchSpec } from "@/types";
import {
  buildCollectiveCandidate,
  buildUserWeeklyActivitySummary,
  composeUserWeeklyDigest,
  extractEntityTokens,
  hasDigestContent,
  isUserDueForWeeklyDigest,
  matchCollectiveFindingsForUser,
  normalizeEntityKey,
  type DigestGroupCheck,
} from "./index";
import {
  buildWeeklyDigestSubject,
  formatWeeklyDigestEmailHtml,
  formatWeeklyDigestEmailText,
} from "@/lib/notifications/email";
import {
  buildUnsubscribeUrl,
  signUnsubscribeUserId,
  verifyUnsubscribeSignature,
} from "./unsubscribe";

const WINDOW_START = "2026-10-28T00:00:00.000Z";
const WINDOW_END = "2026-11-04T00:00:00.000Z";

function makeSpec(overrides: Partial<WatchSpec> = {}): WatchSpec {
  return {
    id: "w_default",
    user_id: "u1",
    raw_input: "Notify me when Australian partner visa fees change",
    clarified_statement:
      "The Australian Department of Home Affairs announces an increase in subclass 820/801 partner visa fees.",
    trigger_conditions: ["Fee increase announced"],
    non_triggers: ["Speculation"],
    entities: ["Australia", "Department of Home Affairs", "Partner Visa"],
    search_queries: ["Australia partner visa fee increase 2026"],
    authoritative_domains: ["homeaffairs.gov.au"],
    category: "Travel",
    created_at: "2026-10-01T00:00:00.000Z",
    check_frequency: "daily",
    status: "watching",
    ...overrides,
  };
}

function makeWatch(
  overrides: Partial<WatchRow> & { specOverrides?: Partial<WatchSpec> } = {},
): WatchRow {
  const { specOverrides, ...rest } = overrides;
  const id = rest.id ?? "w_1";
  const userId = rest.userId ?? "u1";
  const createdAt = rest.createdAt ?? "2026-10-01T00:00:00.000Z";
  return {
    id,
    userId,
    rawInput:
      rest.rawInput ?? "Notify me when Australian partner visa fees change",
    spec: makeSpec({
      id,
      user_id: userId,
      created_at: createdAt,
      ...specOverrides,
    }),
    status: "watching",
    createdAt,
    triggeredAt: null,
    lastActivityAt: createdAt,
    lastViewedAt: createdAt,
    shareToken: null,
    searchGroupId: rest.searchGroupId ?? id,
    starred: false,
    ...rest,
  };
}

function makeGroupCheck(
  overrides: Partial<DigestGroupCheck> = {},
): DigestGroupCheck {
  return {
    checkId: "chk_1",
    searchGroupId: "w_1",
    ranAt: "2026-11-02T12:00:00.000Z",
    verdict: "TRIGGERED",
    confidence: 0.92,
    escalated: false,
    decideReasoning:
      "Authoritative source homeaffairs.gov.au confirmed the change.",
    findingsSummary:
      "Home Affairs updated the visa pricing table on homeaffairs.gov.au.",
    sources: [
      {
        url: "https://immi.homeaffairs.gov.au/visas/fees-2026",
        domain: "homeaffairs.gov.au",
        title: "2026 Visa Application Charge Update",
        snippet:
          "The Department of Home Affairs has updated visa application charges effective November 2026 across family and skilled streams.",
        confidence: 0.92,
        reasoning: "Official fee schedule update.",
        publishedAt: "2026-11-02T08:00:00.000Z",
        quote:
          "The Department of Home Affairs has updated visa application charges effective November 2026.",
        claimedValue: "AUD 9,095",
        eventDate: "2026-11-02",
      },
    ],
    ...overrides,
  };
}

describe("normalizeEntityKey and extractEntityTokens", () => {
  it("normalizes punctuation and case", () => {
    expect(normalizeEntityKey("  Reserve Bank of Australia (RBA)! ")).toBe(
      "reserve bank of australia rba",
    );
  });

  it("extracts meaningful tokens and strips stopwords", () => {
    expect(
      extractEntityTokens("Australian Interest Rate Official Report"),
    ).toEqual(["australian", "interest"]);
  });
});

describe("buildUserWeeklyActivitySummary", () => {
  it("includes triggered watches and watching watches with findings, and completely omits quiet watches", () => {
    const triggeredWatch = makeWatch({
      id: "w_trig",
      rawInput: "Alert me when RBA cuts rates",
      status: "triggered",
      triggeredAt: "2026-11-01T04:00:00.000Z",
    });

    const findingsWatch = makeWatch({
      id: "w_find",
      rawInput: "Alert me when Sydney metro phase 2 opens",
      status: "watching",
      lastActivityAt: "2026-11-02T10:00:00.000Z",
    });

    const quietWatch = makeWatch({
      id: "w_quiet",
      rawInput: "Alert me when Qantas launches direct flights to Berlin",
      status: "watching",
      createdAt: "2026-10-01T00:00:00.000Z",
      lastActivityAt: "2026-10-01T00:00:00.000Z",
    });

    const oldTriggeredWatch = makeWatch({
      id: "w_old_trig",
      rawInput: "Old triggered alert from last month",
      status: "triggered",
      triggeredAt: "2026-10-10T00:00:00.000Z",
    });

    const checksByGroup = new Map<string, DigestGroupCheck>([
      [
        "w_trig",
        makeGroupCheck({
          searchGroupId: "w_trig",
          findingsSummary: "The RBA cut the cash rate by 25 bps.",
        }),
      ],
      [
        "w_find",
        makeGroupCheck({
          searchGroupId: "w_find",
          escalated: true,
          decideReasoning:
            "Single trigger below the solo-source confidence threshold; requires corroboration.",
          findingsSummary: null,
        }),
      ],
    ]);

    const summary = buildUserWeeklyActivitySummary({
      watches: [triggeredWatch, findingsWatch, quietWatch, oldTriggeredWatch],
      checksByGroup,
      windowStartIso: WINDOW_START,
    });

    expect(summary.triggered).toHaveLength(1);
    expect(summary.triggered[0]?.watchId).toBe("w_trig");
    expect(summary.triggered[0]?.summary).toContain("RBA cut the cash rate");

    expect(summary.findings).toHaveLength(1);
    expect(summary.findings[0]?.watchId).toBe("w_find");
    expect(summary.findings[0]?.statusNote).toContain(
      "waiting for corroboration",
    );
  });
});

describe("buildCollectiveCandidate privacy guardrails", () => {
  it("excludes page_target watches so personal monitored URLs never leak", () => {
    const pageWatch = makeWatch({
      id: "w_page",
      specOverrides: {
        page_target: {
          url: "https://private-portal.example.com/status",
          site_domain: "private-portal.example.com",
          baseline_hash: "abc123",
          baseline_excerpt: "Status: pending",
          captured_at: "2026-10-01T00:00:00.000Z",
        },
      },
    });

    const candidate = buildCollectiveCandidate({
      leaderWatch: pageWatch,
      triggeredCheck: makeGroupCheck({ searchGroupId: "w_page" }),
      windowStartIso: WINDOW_START,
    });

    expect(candidate).toBeNull();
  });

  it("never copies rawInput or clarified_statement onto the collective candidate", () => {
    const sensitiveWatch = makeWatch({
      id: "w_other",
      userId: "u2",
      rawInput:
        "Tell me when my personal subclass 820 visa for John Doe changes",
      specOverrides: {
        clarified_statement: "Private clarified statement for John Doe",
        entities: ["Australia", "Department of Home Affairs"],
        category: "Travel",
      },
    });

    const candidate = buildCollectiveCandidate({
      leaderWatch: sensitiveWatch,
      triggeredCheck: makeGroupCheck({ searchGroupId: "w_other" }),
      windowStartIso: WINDOW_START,
    });

    expect(candidate).not.toBeNull();
    const serialized = JSON.stringify(candidate);
    expect(serialized).not.toContain("John Doe");
    expect(serialized).not.toContain("subclass 820");
    expect(serialized).not.toContain("Private clarified statement");
  });
});

describe("matchCollectiveFindingsForUser", () => {
  it("matches another user's finding when canonical entities overlap (e.g. Australia)", () => {
    const userWatch = makeWatch({
      id: "w_user_aus",
      userId: "u1",
      rawInput: "Alert me when Australia changes working holiday visa rules",
      specOverrides: {
        entities: ["Australia", "Working Holiday Visa"],
        category: "Travel",
      },
    });

    const otherWatch = makeWatch({
      id: "w_other_aus",
      userId: "u2",
      rawInput: "Secret raw input from user 2",
      specOverrides: {
        entities: ["Australia", "Smartraveller"],
        category: "Travel",
      },
    });

    const candidate = buildCollectiveCandidate({
      leaderWatch: otherWatch,
      triggeredCheck: makeGroupCheck({
        searchGroupId: "w_other_aus",
        sources: [
          {
            url: "https://www.smartraveller.gov.au/news/2026-update",
            domain: "smartraveller.gov.au",
            title: "Australia updates international travel advisory",
            snippet:
              "The Australian Government has issued an updated travel advisory for multiple regions effective immediately.",
            confidence: 0.95,
            reasoning: "Official advisory published.",
            publishedAt: "2026-11-03T00:00:00.000Z",
            quote:
              "The Australian Government has issued an updated travel advisory effective November 3, 2026.",
            claimedValue: null,
            eventDate: "2026-11-03",
          },
        ],
      }),
      windowStartIso: WINDOW_START,
    })!;

    const matches = matchCollectiveFindingsForUser({
      userWatches: [userWatch],
      candidates: [candidate],
    });

    expect(matches).toHaveLength(1);
    expect(matches[0]?.headline).toBe(
      "Australia updates international travel advisory",
    );
    expect(matches[0]?.matchedEntities).toContain("Australia");
    expect(JSON.stringify(matches[0])).not.toContain("Secret raw input");
  });

  it("rejects candidates that only share a broad category without entity overlap", () => {
    const userWatch = makeWatch({
      id: "w_user_aus",
      userId: "u1",
      specOverrides: {
        entities: ["Australia", "Qantas"],
        category: "Travel",
      },
    });

    const unrelatedCandidate = buildCollectiveCandidate({
      leaderWatch: makeWatch({
        id: "w_other_eu",
        userId: "u2",
        specOverrides: {
          entities: ["Eurostar", "France"],
          category: "Travel",
        },
      }),
      triggeredCheck: makeGroupCheck({ searchGroupId: "w_other_eu" }),
      windowStartIso: WINDOW_START,
    })!;

    const matches = matchCollectiveFindingsForUser({
      userWatches: [userWatch],
      candidates: [unrelatedCandidate],
    });

    expect(matches).toHaveLength(0);
  });

  it("excludes search groups the user already owns", () => {
    const sharedGroupWatch = makeWatch({
      id: "w_copy",
      userId: "u1",
      searchGroupId: "grp_shared",
      specOverrides: {
        entities: ["Australia"],
        category: "Travel",
      },
    });

    const sameGroupCandidate = buildCollectiveCandidate({
      leaderWatch: makeWatch({
        id: "w_orig",
        userId: "u2",
        searchGroupId: "grp_shared",
        specOverrides: {
          entities: ["Australia"],
          category: "Travel",
        },
      }),
      triggeredCheck: makeGroupCheck({ searchGroupId: "grp_shared" }),
      windowStartIso: WINDOW_START,
    })!;

    const matches = matchCollectiveFindingsForUser({
      userWatches: [sharedGroupWatch],
      candidates: [sameGroupCandidate],
    });

    expect(matches).toHaveLength(0);
  });
});

describe("composeUserWeeklyDigest and eligibility", () => {
  it("reports hasDigestContent false when neither personal nor collective items exist", () => {
    const quietWatch = makeWatch({
      id: "w_quiet",
      status: "watching",
    });

    const digest = composeUserWeeklyDigest({
      userId: "u1",
      userWatches: [quietWatch],
      checksByGroup: new Map(),
      collectivePool: [],
      windowStartIso: WINDOW_START,
      windowEndIso: WINDOW_END,
    });

    expect(hasDigestContent(digest)).toBe(false);
  });

  it("enforces weeklyDigestEnabled and 6.5-day resend cooldown", () => {
    const now = Date.parse("2026-11-04T08:00:00.000Z");
    expect(
      isUserDueForWeeklyDigest(
        { weeklyDigestEnabled: false, weeklyDigestLastSentAt: null },
        now,
      ),
    ).toBe(false);
    expect(
      isUserDueForWeeklyDigest(
        { weeklyDigestEnabled: true, weeklyDigestLastSentAt: null },
        now,
      ),
    ).toBe(true);
    expect(
      isUserDueForWeeklyDigest(
        {
          weeklyDigestEnabled: true,
          weeklyDigestLastSentAt: new Date("2026-11-01T08:00:00.000Z"),
        },
        now,
      ),
    ).toBe(false);
    expect(
      isUserDueForWeeklyDigest(
        {
          weeklyDigestEnabled: true,
          weeklyDigestLastSentAt: new Date("2026-10-28T00:00:00.000Z"),
        },
        now,
      ),
    ).toBe(true);
  });
});

describe("unsubscribe HMAC signing", () => {
  it("signs and verifies userId tokens and rejects tampering", () => {
    const secret = "unit-test-secret";
    const sig = signUnsubscribeUserId("user_123", secret);
    expect(verifyUnsubscribeSignature("user_123", sig, secret)).toBe(true);
    expect(verifyUnsubscribeSignature("user_456", sig, secret)).toBe(false);
    expect(verifyUnsubscribeSignature("user_123", "0".repeat(64), secret)).toBe(
      false,
    );

    const url = buildUnsubscribeUrl(
      "user_123",
      "https://phrasealert.com",
      secret,
    );
    expect(url).toBe(
      `https://phrasealert.com/api/digest/unsubscribe?uid=user_123&sig=${sig}`,
    );
  });
});

describe("weekly digest email formatting", () => {
  it("renders personal and collective sections and omits empty sections", () => {
    const userWatch = makeWatch({
      id: "w_user",
      userId: "u1",
      rawInput: "Alert me when RBA cuts rates",
      status: "triggered",
      triggeredAt: "2026-11-02T00:00:00.000Z",
      specOverrides: {
        entities: ["Australia", "RBA"],
        category: "Finance",
      },
    });

    const otherCandidate = buildCollectiveCandidate({
      leaderWatch: makeWatch({
        id: "w_other",
        userId: "u2",
        rawInput: "Private user 2 prompt",
        specOverrides: {
          entities: ["Australia", "ABS"],
          category: "Finance",
        },
      }),
      triggeredCheck: makeGroupCheck({
        searchGroupId: "w_other",
        sources: [
          {
            url: "https://www.abs.gov.au/statistics/cpi-q3-2026",
            domain: "abs.gov.au",
            title: "Consumer Price Index, Australia, September Quarter 2026",
            snippet:
              "Annual CPI inflation eased to 2.6 percent in the September quarter according to the Australian Bureau of Statistics.",
            confidence: 0.94,
            reasoning: "Official ABS release.",
            publishedAt: "2026-11-01T00:00:00.000Z",
            quote:
              "Annual CPI inflation eased to 2.6 percent in the September quarter.",
            claimedValue: "2.6%",
            eventDate: "2026-11-01",
          },
        ],
      }),
      windowStartIso: WINDOW_START,
    })!;

    const digest = composeUserWeeklyDigest({
      userId: "u1",
      userWatches: [userWatch],
      checksByGroup: new Map([
        [
          "w_user",
          makeGroupCheck({
            searchGroupId: "w_user",
            findingsSummary: "RBA lowered the cash rate target.",
          }),
        ],
      ]),
      collectivePool: [otherCandidate],
      windowStartIso: WINDOW_START,
      windowEndIso: WINDOW_END,
    });

    const unsubUrl =
      "https://phrasealert.com/api/digest/unsubscribe?uid=u1&sig=abc";
    const text = formatWeeklyDigestEmailText(
      digest,
      unsubUrl,
      "https://phrasealert.com",
    );
    const html = formatWeeklyDigestEmailHtml(
      digest,
      unsubUrl,
      "https://phrasealert.com",
    );
    const subject = buildWeeklyDigestSubject(digest);

    expect(subject).toBe("Weekly digest: 1 triggered alert + 1 related update");
    expect(text).toContain("YOUR ALERTS THIS WEEK");
    expect(text).toContain("RELATED FINDINGS ACROSS PHRASEALERT");
    expect(text).toContain(
      "Consumer Price Index, Australia, September Quarter 2026",
    );
    expect(text).not.toContain("Private user 2 prompt");

    expect(html).toContain("Your Alerts This Week");
    expect(html).toContain("Related Findings Across PhraseAlert");
    expect(html).toContain("abs.gov.au");
    expect(html).not.toContain("Private user 2 prompt");
  });
});
