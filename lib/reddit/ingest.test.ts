import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));

import { UNLIMITED_WATCH_LIMIT } from "@/lib/constants";
import { formatWatchTriggeredRedditReply } from "@/lib/notifications/reddit";
import {
  formatRedditContextForPrompt,
  parseRedditThingFromInput,
  shouldFallbackRedditCommentToPm,
} from "./client";
import {
  formatClarificationCapReplyText,
  formatClarificationReplyText,
  formatQuotaReachedReplyText,
  formatWatchCreatedReplyText,
  isAffirmativeClarificationReply,
  isAutomatedBotReply,
  isRedditSummon,
  stripLeadingMentions,
} from "./ingest";

describe("lib/reddit/ingest helpers", () => {
  it("recognizes affirmative replies and summons", () => {
    expect(isAffirmativeClarificationReply("yes")).toBe(true);
    expect(isAffirmativeClarificationReply("u/PhraseAlertBot yes!")).toBe(true);
    expect(isAffirmativeClarificationReply("/u/PhraseAlertBot yep")).toBe(true);
    expect(isAffirmativeClarificationReply("do it")).toBe(true);
    expect(isAffirmativeClarificationReply("👍")).toBe(true);
    expect(
      isAffirmativeClarificationReply(
        "u/PhraseAlertBot no, tell me when the Senate passes it",
      ),
    ).toBe(false);
    expect(isRedditSummon("hey u/PhraseAlertBot wake me up when this passes")).toBe(
      true,
    );
    expect(isRedditSummon("!PhraseAlert when the visa fee changes")).toBe(true);
    expect(isRedditSummon("/u/phrasealertbot this bill")).toBe(true);
    expect(isRedditSummon("just talking about phrasealert")).toBe(false);
  });

  it("strips leading Reddit mentions", () => {
    expect(
      stripLeadingMentions(
        "u/PhraseAlertBot Notify me when Bitcoin passes $150,000",
      ),
    ).toBe("Notify me when Bitcoin passes $150,000");
  });

  it("formats clarification, quota, and created replies and fingerprints the bot", () => {
    const clarify = formatClarificationReplyText({
      proposedPhrase: "Notify me when the Federal Reserve cuts interest rates",
    });
    expect(clarify).toContain("Just to make sure I watch the right event");
    expect(clarify).toContain(
      '"Notify me when the Federal Reserve cuts interest rates"',
    );
    expect(clarify).toContain("Reply yes to confirm");

    const quota = formatQuotaReachedReplyText({
      limit: 3,
      appUrl: "https://phrasealert.com",
    });
    expect(quota).toContain("all 3 of your free active alerts on Reddit");
    expect(quota).toContain("https://phrasealert.com/billing");
    expect(quota).toContain("Plus (25)");
    expect(quota).toContain("Max (100)");

    const created = formatWatchCreatedReplyText({
      shareToken: "a".repeat(32),
      activeCount: 2,
      limit: 3,
      appUrl: "https://phrasealert.com",
    });
    expect(created).toContain("(2/3 free alerts active)");
    expect(created).toContain(`https://phrasealert.com/a/${"a".repeat(32)}`);
    expect(created).toContain("Others can click the link to get notified too.");

    const unlimited = formatWatchCreatedReplyText({
      shareToken: "b".repeat(32),
      activeCount: 14,
      limit: UNLIMITED_WATCH_LIMIT,
      appUrl: "https://phrasealert.com",
    });
    expect(unlimited).toContain("(14 active)");
    expect(unlimited).not.toContain("free alerts active");

    const cap = formatClarificationCapReplyText({
      lastPhrase: "interest rates drop",
      appUrl: "https://phrasealert.com",
    });
    expect(cap).toContain("Still needs one specific detail");
    expect(cap).toContain(
      "https://phrasealert.com/watches/new?input=interest%20rates%20drop",
    );

    const triggered = formatWatchTriggeredRedditReply({
      redditUsername: "alice",
      shareToken: "c".repeat(32),
      appUrl: "https://phrasealert.com",
      findings: {
        watchId: "w1",
        checkId: null,
        rawInput: "rates",
        clarified: "rates",
        decideReasoning: "",
        summary: "The Fed cut rates.",
        confidence: 0.9,
        triggeredAt: null,
        sources: [
          {
            url: "https://federalreserve.gov/x",
            title: "Fed",
            domain: "federalreserve.gov",
            snippet: "",
            confidence: null,
            reasoning: "",
            publishedAt: null,
          },
        ],
      },
    });
    expect(triggered).toContain("Alert triggered");
    expect(triggered).toContain("u/alice");

    for (const text of [clarify, quota, created, unlimited, cap, triggered]) {
      expect(isAutomatedBotReply(text)).toBe(true);
    }
    expect(
      isAutomatedBotReply(
        "u/PhraseAlertBot notify me when the Senate passes this bill",
      ),
    ).toBe(false);
  });
});

describe("lib/reddit/client helpers", () => {
  it("falls back to a private message when a comment is blocked", () => {
    expect(shouldFallbackRedditCommentToPm("TOO_OLD")).toBe(true);
    expect(
      shouldFallbackRedditCommentToPm(
        'HTTP 200 [["THREAD_LOCKED","thread is locked","thing_id"]]',
      ),
    ).toBe(true);
    expect(
      shouldFallbackRedditCommentToPm(
        "HTTP 403 that subreddit is archived",
      ),
    ).toBe(true);
    expect(shouldFallbackRedditCommentToPm("RATELIMIT you are doing that too much")).toBe(
      false,
    );
    expect(shouldFallbackRedditCommentToPm("")).toBe(false);
  });

  it("parses comment URLs and fullnames", () => {
    expect(parseRedditThingFromInput("t1_abc123")).toEqual({
      fullname: "t1_abc123",
      kind: "t1",
      id: "abc123",
      permalink: null,
    });
    expect(parseRedditThingFromInput("t3_post99")).toMatchObject({
      fullname: "t3_post99",
      kind: "t3",
    });
    expect(
      parseRedditThingFromInput(
        "https://www.reddit.com/r/law/comments/post99/clarity_act/abc123/",
      ),
    ).toMatchObject({
      fullname: "t1_abc123",
      kind: "t1",
      id: "abc123",
    });
    expect(
      parseRedditThingFromInput(
        "https://old.reddit.com/r/SpaceX/comments/post99/starship/",
      ),
    ).toMatchObject({
      fullname: "t3_post99",
      kind: "t3",
    });
  });

  it("formats submission and parent context for the phrase extractor", () => {
    const formatted = formatRedditContextForPrompt({
      submission: {
        fullname: "t3_post99",
        kind: "t3",
        id: "post99",
        author: "senator",
        authorId: "s1",
        body: "Text of the bill.",
        title: "The CLARITY Act just cleared committee.",
        selftext: "Text of the bill.",
        externalUrl: "https://congress.gov/bill/1",
        subreddit: "law",
      },
      parentChain: [
        {
          fullname: "t1_p1",
          kind: "t1",
          id: "p1",
          author: "mod",
          authorId: "m1",
          body: "This bill still needs a Senate vote.",
        },
      ],
      target: {
        fullname: "t1_abc",
        kind: "t1",
        id: "abc",
        author: "vitalik",
        authorId: "v1",
        body: "u/PhraseAlertBot wake me up when they pass this",
      },
    });
    expect(formatted).toContain("SUBMISSION in r/law");
    expect(formatted).toContain("The CLARITY Act just cleared committee.");
    expect(formatted).toContain("https://congress.gov/bill/1");
    expect(formatted).toContain("This bill still needs a Senate vote.");
    expect(formatted).toContain(
      'CURRENT COMMENT by u/vitalik: "u/PhraseAlertBot wake me up when they pass this"',
    );
  });
});
