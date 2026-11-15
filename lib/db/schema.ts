/**
 * @title Database schema (Drizzle Postgres / Neon)
 * @notice Table definitions for auth, billing, watches, checks, and evidence.
 * @dev WatchSpec stored as JSONB on watches.spec. NextAuth adapter tables follow Auth.js conventions.
 */
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type { AdapterAccount } from "next-auth/adapters";
import type { CheckTrace, WatchSpec } from "@/types";

/** @notice NextAuth user row extended with plan and Stripe/Helio billing fields. */
export const authUsers = pgTable("user", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  name: text("name"),
  email: text("email").notNull().unique(),
  emailVerified: timestamp("emailVerified", { mode: "date" }),
  image: text("image"),
  plan: text("plan", { enum: ["free", "plus", "max"] })
    .notNull()
    .default("free"),
  stripeCustomerId: text("stripe_customer_id"),
  planPeriodEnd: timestamp("plan_period_end", { mode: "date" }),
  billingMode: text("billing_mode", {
    enum: ["none", "subscription", "prepaid"],
  })
    .notNull()
    .default("none"),
  /** @dev E.164 phone for SMS alerts (Plus/Max). */
  phoneE164: text("phone_e164"),
  phoneVerifiedAt: timestamp("phone_verified_at", { mode: "date" }),
  /** @dev HTTPS URL for Max outbound trigger webhooks. */
  webhookUrl: text("webhook_url"),
  /** @dev HMAC secret shown once on save/rotate (`whsec_…`). */
  webhookSecret: text("webhook_secret"),
  /** @dev Opt-out flag for the weekly personal + collective digest email. */
  weeklyDigestEnabled: boolean("weekly_digest_enabled").notNull().default(true),
  /** @dev Timestamp of the last sent weekly digest (prevents duplicate sends). */
  weeklyDigestLastSentAt: timestamp("weekly_digest_last_sent_at", {
    mode: "date",
  }),
  /** @dev Numeric X (Twitter) user ID linked to or backing this user. */
  twitterId: text("twitter_id").unique(),
  /** @dev Normalized X handle without leading '@' (e.g. "naval"). */
  twitterHandle: text("twitter_handle"),
  /** @dev Timestamp when the user explicitly linked or signed in with X on the web. */
  twitterLinkedAt: timestamp("twitter_linked_at", { mode: "date" }),
  /** @dev Reddit account id (`/api/v1/me` id). Unique merge key for shadow users. */
  redditId: text("reddit_id").unique(),
  /** @dev Normalized Reddit username without a leading `u/`. */
  redditUsername: text("reddit_username"),
  /** @dev Timestamp when the user explicitly linked or signed in with Reddit on the web. */
  redditLinkedAt: timestamp("reddit_linked_at", { mode: "date" }),
});

/** @dev Stripe or Helio subscription/prepaid records linked to user. */
export const subscriptions = pgTable(
  "subscriptions",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => authUsers.id, { onDelete: "cascade" }),
    provider: text("provider", { enum: ["stripe", "helio"] }).notNull(),
    providerRef: text("provider_ref").notNull(),
    mode: text("mode", { enum: ["subscription", "prepaid"] }).notNull(),
    status: text("status").notNull(),
    currentPeriodEnd: timestamp("current_period_end", { mode: "date" }),
    amountCents: integer("amount_cents").notNull().default(900),
    currency: text("currency").notNull().default("usd"),
    createdAt: timestamp("created_at", { mode: "date" })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    providerRefUnique: uniqueIndex("subscriptions_provider_ref_unique").on(
      table.provider,
      table.providerRef,
    ),
  }),
);

/** @dev Idempotent webhook event log (provider + event id) for Stripe and Helio. */
export const billingEvents = pgTable("billing_events", {
  id: text("id").primaryKey(),
  provider: text("provider", { enum: ["stripe", "helio"] }).notNull(),
  eventType: text("event_type").notNull(),
  processedAt: timestamp("processed_at", { mode: "date" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** @dev OAuth provider accounts (NextAuth adapter). */
export const accounts = pgTable(
  "account",
  {
    userId: text("userId")
      .notNull()
      .references(() => authUsers.id, { onDelete: "cascade" }),
    type: text("type").$type<AdapterAccount["type"]>().notNull(),
    provider: text("provider").notNull(),
    providerAccountId: text("providerAccountId").notNull(),
    refresh_token: text("refresh_token"),
    access_token: text("access_token"),
    expires_at: integer("expires_at"),
    token_type: text("token_type"),
    scope: text("scope"),
    id_token: text("id_token"),
    session_state: text("session_state"),
  },
  (account) => ({
    compoundKey: primaryKey({
      columns: [account.provider, account.providerAccountId],
    }),
  }),
);

/** @dev Active login sessions (NextAuth adapter). */
export const sessions = pgTable("session", {
  sessionToken: text("sessionToken").primaryKey(),
  userId: text("userId")
    .notNull()
    .references(() => authUsers.id, { onDelete: "cascade" }),
  expires: timestamp("expires", { mode: "date" }).notNull(),
});

/** @dev Email magic-link tokens (NextAuth adapter). */
export const verificationTokens = pgTable(
  "verificationToken",
  {
    identifier: text("identifier").notNull(),
    token: text("token").notNull(),
    expires: timestamp("expires", { mode: "date" }).notNull(),
  },
  (vt) => ({
    compoundKey: primaryKey({ columns: [vt.identifier, vt.token] }),
  }),
);

/**
 * @title watches
 * @notice User-created event watches with embedded compiled WatchSpec JSON.
 */
export const watches = pgTable(
  "watches",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => authUsers.id),
    rawInput: text("raw_input").notNull(),
    spec: jsonb("spec").$type<WatchSpec>().notNull(),
    status: text("status", { enum: ["watching", "triggered", "paused"] })
      .notNull()
      .default("watching"),
    createdAt: text("created_at").notNull(),
    triggeredAt: text("triggered_at"),
    /** @dev ISO time of the last check that found post-watch confirming coverage. */
    lastActivityAt: text("last_activity_at"),
    /** @dev ISO time the owner last opened the findings page. */
    lastViewedAt: text("last_viewed_at"),
    /** @dev Owner marked this alert as one they care about more. */
    starred: boolean("starred").notNull().default(false),
    /** @dev Unguessable token for the public share page. Null until the owner shares. */
    shareToken: text("share_token"),
    /**
     * @dev Copies of the same shared alert share this id so cron searches once.
     *      Originals use the watch id; copies reuse the source group.
     */
    searchGroupId: text("search_group_id"),
    /** @dev Originating X (Twitter) tweet ID when created from a tweet/mention. */
    sourceTweetId: text("source_tweet_id"),
    /** @dev Canonical URL of the originating X tweet. */
    sourceTweetUrl: text("source_tweet_url"),
    /** @dev Normalized X handle that authored or requested this alert. */
    sourceTwitterHandle: text("source_twitter_handle"),
    /** @dev Originating Reddit fullname (`t1_…` or `t3_…`) when created from a summon. */
    sourceRedditCommentId: text("source_reddit_comment_id"),
    /** @dev Permalink of the originating Reddit comment or post. */
    sourceRedditUrl: text("source_reddit_url"),
    /** @dev Normalized Reddit username that requested this alert. */
    sourceRedditUsername: text("source_reddit_username"),
  },
  (table) => ({
    shareTokenUnique: uniqueIndex("watches_share_token_unique").on(
      table.shareToken,
    ),
    sourceTweetIdUnique: uniqueIndex("watches_source_tweet_id_unique").on(
      table.sourceTweetId,
    ),
    sourceRedditCommentIdUnique: uniqueIndex(
      "watches_source_reddit_comment_id_unique",
    ).on(table.sourceRedditCommentId),
    searchGroupIdx: index("watches_search_group_id_idx").on(
      table.searchGroupId,
    ),
    userSearchGroupUnique: uniqueIndex("watches_user_search_group_unique").on(
      table.userId,
      table.searchGroupId,
    ),
    userCreatedIdx: index("watches_user_created_idx").on(
      table.userId,
      table.createdAt,
    ),
    userStatusIdx: index("watches_user_status_idx").on(
      table.userId,
      table.status,
    ),
  }),
);

/** @dev One retrieval and judgment run shared by every copy in a search group. */
export const checks = pgTable(
  "checks",
  {
    id: text("id").primaryKey(),
    /** @dev Original writer only; cleared on delete so copies retain group history. */
    watchId: text("watch_id").references(() => watches.id, {
      onDelete: "set null",
    }),
    /** @dev Stable shared-alert identity used for history and evidence lookups. */
    searchGroupId: text("search_group_id"),
    ranAt: text("ran_at").notNull(),
    sourcesRetrieved: integer("sources_retrieved").notNull().default(0),
    sourcesEvaluated: integer("sources_evaluated").notNull().default(0),
    verdict: text("verdict"),
    confidence: integer("confidence"),
    modelUsed: text("model_used"),
    escalated: boolean("escalated").notNull().default(false),
    costCents: integer("cost_cents").notNull().default(0),
    /** @dev Human-readable decide-layer reasoning for this check. */
    decideReasoning: text("decide_reasoning"),
    /** @dev Model-written user-facing summary stored when a watch notifies. */
    findingsSummary: text("findings_summary"),
    /** @dev Provider, queries, dropped URLs, and why detection was skipped. */
    checkTrace: jsonb("check_trace").$type<CheckTrace>(),
  },
  (table) => ({
    watchRanIdx: index("checks_watch_ran_idx").on(table.watchId, table.ranAt),
    searchGroupRanIdx: index("checks_search_group_ran_idx").on(
      table.searchGroupId,
      table.ranAt,
    ),
  }),
);

/** @dev Per-URL judgment stored for a check (audit trail for notifications). */
export const evidence = pgTable(
  "evidence",
  {
    id: text("id").primaryKey(),
    checkId: text("check_id")
      .notNull()
      .references(() => checks.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    domain: text("domain").notNull(),
    title: text("title"),
    publishedAt: text("published_at"),
    snippet: text("snippet"),
    verdict: text("verdict"),
    /** @dev Detector confidence stored as 0–100 integer. */
    confidence: integer("confidence"),
    reasoning: text("reasoning"),
    /** @dev Cited passage judged for this source. */
    quote: text("quote"),
    /** @dev Figure or outcome named in the quote. */
    claimedValue: text("claimed_value"),
    /** @dev Event date the source claims, distinct from published_at. */
    eventDateClaimed: text("event_date_claimed"),
  },
  (table) => ({
    checkIdx: index("evidence_check_idx").on(table.checkId),
  }),
);

export type DbUser = typeof authUsers.$inferSelect;

/**
 * @title retrieval_cache
 * @notice Short-TTL Tavily search/extract payloads shared across cron ticks.
 */
export const retrievalCache = pgTable(
  "retrieval_cache",
  {
    cacheKey: text("cache_key").primaryKey(),
    kind: text("kind").notNull(),
    payload: jsonb("payload").$type<unknown>().notNull(),
    expiresAt: timestamp("expires_at", { mode: "date" }).notNull(),
  },
  (table) => ({
    expiresAtIdx: index("retrieval_cache_expires_at_idx").on(table.expiresAt),
  }),
);

/**
 * @title suggestion_cache
 * @notice Short-TTL alert phrases for My alerts. Separate from retrieval_cache.
 */
export const suggestionCache = pgTable(
  "suggestion_cache",
  {
    cacheKey: text("cache_key").primaryKey(),
    suggestions: jsonb("suggestions").$type<string[]>().notNull(),
    expiresAt: timestamp("expires_at", { mode: "date" }).notNull(),
  },
  (table) => ({
    expiresAtIdx: index("suggestion_cache_expires_at_idx").on(table.expiresAt),
  }),
);

/**
 * @title twitter_candidates
 * @notice Discovered famous-profile tweets with pre-created shared alerts for the 1-click reply queue.
 */
export const twitterCandidates = pgTable(
  "twitter_candidates",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    tweetId: text("tweet_id").notNull().unique(),
    tweetUrl: text("tweet_url").notNull(),
    authorTwitterId: text("author_twitter_id").notNull(),
    authorHandle: text("author_handle").notNull(),
    authorName: text("author_name"),
    tweetText: text("tweet_text").notNull(),
    threadContext: text("thread_context"),
    extractedPhrase: text("extracted_phrase").notNull(),
    watchId: text("watch_id").references(() => watches.id, {
      onDelete: "set null",
    }),
    shareToken: text("share_token"),
    draftReply: text("draft_reply").notNull(),
    status: text("status", { enum: ["pending", "posted", "dismissed"] })
      .notNull()
      .default("pending"),
    replyTweetId: text("reply_tweet_id"),
    createdAt: timestamp("created_at", { mode: "date" })
      .notNull()
      .$defaultFn(() => new Date()),
    postedAt: timestamp("posted_at", { mode: "date" }),
  },
  (table) => ({
    statusCreatedIdx: index("twitter_candidates_status_created_idx").on(
      table.status,
      table.createdAt,
    ),
  }),
);

/**
 * @title twitter_clarifications
 * @notice Multi-turn clarification threads for vague @PhraseAlert mentions on X.
 */
export const twitterClarifications = pgTable(
  "twitter_clarifications",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    conversationId: text("conversation_id").notNull(),
    triggerTweetId: text("trigger_tweet_id").notNull(),
    botReplyTweetId: text("bot_reply_tweet_id").notNull().unique(),
    userTwitterId: text("user_twitter_id").notNull(),
    userTwitterHandle: text("user_twitter_handle").notNull(),
    rootTweetId: text("root_tweet_id").notNull(),
    rootTweetUrl: text("root_tweet_url").notNull(),
    threadContext: text("thread_context").notNull(),
    proposedPhrase: text("proposed_phrase").notNull(),
    trail: jsonb("trail").$type<string[]>().notNull(),
    turnCount: integer("turn_count").notNull().default(1),
    status: text("status", {
      enum: ["awaiting_user", "resolved", "expired"],
    })
      .notNull()
      .default("awaiting_user"),
    resolvedWatchId: text("resolved_watch_id").references(() => watches.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { mode: "date" })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    botReplyIdx: uniqueIndex("twitter_clarifications_bot_reply_unique").on(
      table.botReplyTweetId,
    ),
    conversationUserIdx: index(
      "twitter_clarifications_conversation_user_idx",
    ).on(table.conversationId, table.userTwitterId),
  }),
);

/**
 * @title trend_boards
 * @notice One worldwide daily board of suggested alerts from Google Trends.
 */
export const trendBoards = pgTable("trend_boards", {
  cacheKey: text("cache_key").primaryKey(),
  payload: jsonb("payload").$type<unknown>().notNull(),
  fetchedAt: timestamp("fetched_at", { mode: "date" }).notNull(),
  expiresAt: timestamp("expires_at", { mode: "date" }).notNull(),
});

/**
 * @title reddit_candidates
 * @notice Discovered Reddit comments with pre-created shared alerts for the 1-click reply queue.
 */
export const redditCandidates = pgTable(
  "reddit_candidates",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    thingId: text("thing_id").notNull().unique(),
    permalink: text("permalink").notNull(),
    authorRedditId: text("author_reddit_id").notNull(),
    authorUsername: text("author_username").notNull(),
    body: text("body").notNull(),
    threadContext: text("thread_context"),
    extractedPhrase: text("extracted_phrase").notNull(),
    watchId: text("watch_id").references(() => watches.id, {
      onDelete: "set null",
    }),
    shareToken: text("share_token"),
    draftReply: text("draft_reply").notNull(),
    status: text("status", { enum: ["pending", "posted", "dismissed"] })
      .notNull()
      .default("pending"),
    replyId: text("reply_id"),
    createdAt: timestamp("created_at", { mode: "date" })
      .notNull()
      .$defaultFn(() => new Date()),
    postedAt: timestamp("posted_at", { mode: "date" }),
  },
  (table) => ({
    statusCreatedIdx: index("reddit_candidates_status_created_idx").on(
      table.status,
      table.createdAt,
    ),
  }),
);

/**
 * @title reddit_clarifications
 * @notice Multi-turn clarification threads for vague u/PhraseAlertBot summons.
 * @dev `delivery` is `comment` or `pm` so a private-message "yes" can be matched.
 */
export const redditClarifications = pgTable(
  "reddit_clarifications",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    conversationId: text("conversation_id").notNull(),
    triggerCommentId: text("trigger_comment_id").notNull(),
    botReplyId: text("bot_reply_id").notNull().unique(),
    userRedditId: text("user_reddit_id").notNull(),
    userRedditUsername: text("user_reddit_username").notNull(),
    rootThingId: text("root_thing_id").notNull(),
    permalink: text("permalink").notNull(),
    threadContext: text("thread_context").notNull(),
    proposedPhrase: text("proposed_phrase").notNull(),
    trail: jsonb("trail").$type<string[]>().notNull(),
    turnCount: integer("turn_count").notNull().default(1),
    delivery: text("delivery", { enum: ["comment", "pm"] })
      .notNull()
      .default("comment"),
    status: text("status", {
      enum: ["awaiting_user", "resolved", "expired"],
    })
      .notNull()
      .default("awaiting_user"),
    resolvedWatchId: text("resolved_watch_id").references(() => watches.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { mode: "date" })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (table) => ({
    botReplyIdx: uniqueIndex("reddit_clarifications_bot_reply_unique").on(
      table.botReplyId,
    ),
    conversationUserIdx: index(
      "reddit_clarifications_conversation_user_idx",
    ).on(table.conversationId, table.userRedditId),
  }),
);
