import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));

import {
  formatClarificationCapReplyText,
  formatClarificationReplyText,
  formatQuotaReachedReplyText,
  formatWatchCreatedReplyText,
  isAffirmativeClarificationReply,
  isAutomatedBotReplyTweet,
  stripLeadingMentions,
} from "./ingest";
import { UNLIMITED_WATCH_LIMIT } from "@/lib/constants";
import {
  buildOAuth1Header,
  formatThreadContextForPrompt,
  parseTweetIdFromInput,
} from "./client";

describe("lib/twitter/ingest helpers", () => {
  it("recognizes affirmative replies to clarification tweets", () => {
    expect(isAffirmativeClarificationReply("yes")).toBe(true);
    expect(isAffirmativeClarificationReply("@PhraseAlert yes!")).toBe(true);
    expect(isAffirmativeClarificationReply("@PhraseAlert @someone yep")).toBe(
      true,
    );
    expect(isAffirmativeClarificationReply("do it")).toBe(true);
    expect(isAffirmativeClarificationReply("👍")).toBe(true);
    expect(
      isAffirmativeClarificationReply(
        "@PhraseAlert no, tell me when the Senate passes it",
      ),
    ).toBe(false);
    expect(
      isAffirmativeClarificationReply(
        "Tell me if Australian onshore partner visa fees increase",
      ),
    ).toBe(false);
  });

  it("strips leading @mentions cleanly", () => {
    expect(
      stripLeadingMentions(
        "@PhraseAlert @naval Notify me when Bitcoin passes $150,000",
      ),
    ).toBe("Notify me when Bitcoin passes $150,000");
  });

  it("formats clarification and quota replies clearly", () => {
    const clarify = formatClarificationReplyText({
      authorHandle: "@Alice",
      proposedPhrase: "Notify me when the Federal Reserve cuts interest rates",
    });
    expect(clarify).toContain("@alice");
    expect(clarify).toContain(
      '"Notify me when the Federal Reserve cuts interest rates"',
    );
    expect(clarify).toContain("Reply YES to confirm");
    expect(clarify.length).toBeLessThanOrEqual(280);

    const quota = formatQuotaReachedReplyText({
      authorHandle: "bob",
      limit: 3,
      appUrl: "https://phrasealert.com",
    });
    expect(quota).toContain("@bob");
    expect(quota).toContain("3 of your free active alerts");
    expect(quota).toContain("https://phrasealert.com/billing");

    const created = formatWatchCreatedReplyText({
      authorHandle: "carol",
      shareToken: "a".repeat(32),
      activeCount: 2,
      limit: 3,
      appUrl: "https://phrasealert.com",
    });
    expect(created).toContain("(2/3 free alerts active)");
    expect(created).toContain(`https://phrasealert.com/a/${"a".repeat(32)}`);

    const selfCreated = formatWatchCreatedReplyText({
      authorHandle: "PhraseAlert",
      shareToken: "b".repeat(32),
      activeCount: 14,
      limit: UNLIMITED_WATCH_LIMIT,
      appUrl: "https://phrasealert.com",
    });
    expect(selfCreated).toContain("(14 active)");
    expect(selfCreated).not.toContain("free alerts active");

    expect(isAutomatedBotReplyTweet(created)).toBe(true);
    expect(isAutomatedBotReplyTweet(selfCreated)).toBe(true);
    expect(isAutomatedBotReplyTweet(clarify)).toBe(true);
    expect(isAutomatedBotReplyTweet(quota)).toBe(true);
    expect(
      isAutomatedBotReplyTweet(
        "@PhraseAlert notify me when the Senate passes this bill",
      ),
    ).toBe(false);

    const cap = formatClarificationCapReplyText({
      authorHandle: "dave",
      lastPhrase: "interest rates drop",
      appUrl: "https://phrasealert.com",
    });
    expect(cap).toContain(
      "https://phrasealert.com/watches/new?input=interest%20rates%20drop",
    );
  });
});

describe("lib/twitter/client helpers", () => {
  it("parses tweet IDs and handles from URLs or raw IDs", () => {
    expect(
      parseTweetIdFromInput(
        "https://x.com/elonmusk/status/1899999999999999999",
      ),
    ).toEqual({
      handle: "elonmusk",
      tweetId: "1899999999999999999",
    });
    expect(
      parseTweetIdFromInput(
        "https://twitter.com/i/web/status/1899999999999999999",
      ),
    ).toEqual({
      handle: null,
      tweetId: null,
    });
    expect(parseTweetIdFromInput("1899999999999999999")).toEqual({
      handle: null,
      tweetId: "1899999999999999999",
    });
  });

  it("formats thread + quoted tweet + link context for LLM synthesis", () => {
    const formatted = formatThreadContextForPrompt({
      rootTweet: {
        id: "1",
        text: "The CLARITY Act just cleared committee.",
        authorId: "u1",
        authorHandle: "senator",
        conversationId: "1",
        expandedUrls: [
          { url: "https://congress.gov/bill/1", title: "CLARITY Act" },
        ],
      },
      parentChain: [
        {
          id: "1",
          text: "The CLARITY Act just cleared committee.",
          authorId: "u1",
          authorHandle: "senator",
          conversationId: "1",
          expandedUrls: [
            { url: "https://congress.gov/bill/1", title: "CLARITY Act" },
          ],
        },
      ],
      targetTweet: {
        id: "2",
        text: "@PhraseAlert wake me up when the full Senate passes this",
        authorId: "u2",
        authorHandle: "vitalik",
        conversationId: "1",
        expandedUrls: [],
      },
      quotedTweet: null,
    });

    expect(formatted).toContain("THREAD HISTORY");
    expect(formatted).toContain(
      '@senator: "The CLARITY Act just cleared committee."',
    );
    expect(formatted).toContain(
      'CURRENT TWEET by @vitalik: "@PhraseAlert wake me up when the full Senate passes this"',
    );
  });

  it("builds a valid OAuth 1.0a header", () => {
    const header = buildOAuth1Header({
      method: "POST",
      url: "https://api.twitter.com/2/tweets",
      apiKey: "key",
      apiSecret: "secret",
      accessToken: "token",
      accessTokenSecret: "tokensecret",
    });
    expect(header.startsWith("OAuth ")).toBe(true);
    expect(header).toContain("oauth_signature=");
    expect(header).toContain('oauth_consumer_key="key"');
  });
});
