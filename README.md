# PhraseAlert

**Write a phrase. Get alerted when it's true.**

PhraseAlert monitors the web and official primary sources for specific future events. Write or dictate a phrase like `"Tell me if Australian partner visa fees increase"` or `"Notify me when Bitcoin passes $100,000"`, or paste a link to watch a specific page or generate alert ideas from it. PhraseAlert checks for credible evidence that the phrase has become true and notifies you by email (plus SMS on Plus/Max, signed webhooks on Max, and a weekly digest). When a check finds relevant coverage that has not yet met the trigger threshold, it highlights those early findings on **My alerts**. You can also mention @PhraseAlert on X and get a reply on that post when the event is confirmed, then claim the alert by signing in with X. A public Trends page turns the day's Google searches into suggested alerts.

## The problem

Most alert tools are keyword matchers. Google Alerts, RSS filters, and social listening fire whenever a page mentions the right words. That means:

- A guide titled "Complete guide to partner visa fees in 2026" triggers an alert, even though nothing changed.
- A forum thread asking "how much did your visa cost?" triggers an alert.
- The article that actually matters ("Home Affairs confirms fee increase from 1 July") shows up buried in noise you stopped reading weeks ago.

You end up checking manually anyway, or turning alerts off.

## What PhraseAlert does differently

PhraseAlert watches for your phrase coming true, not every mention of the topic.

| Keyword alert                                   | PhraseAlert                                                      |
| ----------------------------------------------- | ---------------------------------------------------------------- |
| Fires on any page containing related terms      | Fires only when credible evidence shows the event happened       |
| Cannot distinguish a guide from an announcement | Compiles explicit trigger and non-trigger conditions at creation |
| Surfaces old articles that happen to match      | Timestamped at creation; only post-watch information counts      |
| No reasoning trail                              | Stores quoted passages, claimed dates/values, and why it matched |

Each watch is timestamped at creation. Only information with a confirmed event date on or after that point can trigger a notification.

## Key features

- **Plain-English & voice alerts** — Type or dictate (via Whisper ASR) any concrete future event, release, threshold, or policy change.
- **Interactive clarification** — Vague inputs (e.g. `"Bitcoin"`) are rejected; PhraseAlert suggests concrete, verifiable rewrites and will not save until the outcome is unambiguous.
- **Pinned-page watches & link suggestions** — Paste one public URL plus a condition to monitor that page and new pages on the same site. A condition the page already states is refused. If the page cannot be read, you can save the phrase as a normal web alert instead. Paste a bare URL to read the page and keep only alert ideas that pass the specificity check.
- **Source restrictions** — Optionally restrict any alert (at creation, or later on the detail page) to up to 10 domains (for example `sec.gov` or `fda.gov`). An Advanced option keeps a URL path prefix (for example `sec.gov/edgar`) instead of the whole domain.
- **Structured primary sources + web search** — Automatically queries up to two structured feeds when the phrase matches—CoinGecko for Bitcoin and Ethereum thresholds (a live price can veto stale news), ESPN for Formula 1 results, ClinicalTrials.gov, openFDA Drugs@FDA, the Federal Register, and Congress.gov when `CONGRESS_API_KEY` is set—alongside live web search and page extraction (TinyFish via Monid by default, or Tavily).
- **Verified claims & early findings** — Extracts the exact quote, claimed value, and event date before judging with TypeSafe Jev (`jev-latest`). Checks that surface relevant post-watch coverage without triggering still save findings and pin them as unread on **My alerts**. The alert page also lists matching public prediction-market odds from Polymarket, Kalshi, and Manifold, with a link to each market. Those reads use each site's public search and do not need an API key. Odds are context, not confirmation that the alert happened.
- **Smart dashboard & personalized suggestions** — Filter by **Active**, **Starred**, **Inactive** (paused), **Findings**, or **Triggered**, search by text, and filter by auto-assigned category. Unread findings stay pinned until you open the alert or choose **Mark all as read**. **Check now** runs one check on an active alert. Suggestions are personalized from your alerts (starred first); an empty account uses a shared live-news set. Only phrases that pass the specificity check are shown.
- **Ask on X** — Mention @PhraseAlert, or reply in a thread, with a future event. A cron reads the thread every 15 minutes, turns it into a specific alert, and replies on X with a share link. Vague phrases get up to two clarification replies; answer "yes" or with a clearer phrase. The alert is stored on a shadow account until you sign in with X or connect that account on Billing or My alerts, which merges it into your account and counts it toward your plan limit. When it triggers, PhraseAlert replies on the original post. Unclaimed accounts are notified on X, not by email. Every 2 hours a production cron searches a curated set of famous accounts and, when a post compiles into a specific alert, publishes it on the @PhraseAlert timeline with a link to the original. X's self-serve API rejects a reply unless that account mentioned @PhraseAlert. The cron posts at most 2 per run and 8 per UTC day. `/admin/twitter` is the log of those replies and can still paste a post URL to queue one by hand.
- **Daily trending** — `/trending` is one public board of suggested alerts. A cron at 06:00 UTC reads Google Trends, Google News, Reddit, X, Weibo, Baidu, and Zhihu, merges the biggest topics, and stores one board for every visitor. The page only reads that cache. Choosing a phrase opens the alert composer. `/trends` redirects here.
- **Unlisted share links & shared search groups** — Every alert has an unlisted link (`/a/[token]`) showing its status, category, pinned page or source limits, and findings. Viewing the link does not notify anyone. Signed-in visitors can copy it in one click. A watching copy counts toward that person's active-alert limit and sends that person's own email, SMS, or webhook. Copies of one alert share a single search and judgment, run on the fastest plan in the group, and keep the original event window. Copying a paused alert starts it as watching. Copying a triggered alert saves it as already triggered, does not send a new notification, and does not use an active slot.
- **Multi-channel notifications & weekly digest** — HTML email via Resend on every plan when a check triggers, Twilio SMS on Plus and Max when a phone number is saved, and HMAC-SHA256 signed outbound webhooks on Max. Alerts that started from an X post also get a reply on that post. A weekly digest is on by default and can be paused. It combines that person's weekly triggers and findings with anonymized, entity-matched public findings from other alerts (page-specific alerts stay out of the public section). Unsubscribe links follow RFC 8058.

## Example

**Watch:** "Tell me if Australian partner visa fees increase."

| Source                                                        | Keyword alert                | PhraseAlert           |
| ------------------------------------------------------------- | ---------------------------- | --------------------- |
| "Complete guide to partner visa fees in 2026"                 | Alert sent                   | Checked, no change    |
| "Forum: how much did your partner visa cost?"                 | Alert sent                   | Checked, no change    |
| "Home Affairs confirms partner visa fee increase from 1 July" | Alert sent (buried in noise) | Notified: fee changed |

Three keyword alerts. One mattered. PhraseAlert sent that one.

## How it works

1. **Describe it or paste a link.** Write or dictate a specific future event, or paste a URL to watch a page or generate alert ideas from it.
2. **Clarify until clear.** If the phrase is vague, PhraseAlert proposes specific interpretations until there is one clear outcome to verify.
3. **Compile.** The compiler builds a structured watch spec: trigger conditions, non-triggers, entities, category, search queries, authoritative domains, optional source restrictions or pinned-page baseline, and a monitoring plan.
4. **Watch.** A 15-minute cron runs due checks. Cadence follows the owner's plan, or the fastest plan when several people share one alert. Each round queries matching primary sources and web search, filters out pre-watch and off-source results, extracts claims (quote, value, event date), judges candidates with TypeSafe Jev, and may dig deeper (follow-up queries or page revisits) when evidence is thin. Unchanged page extracts are skipped via a content-hash change gate.
5. **Notify.** A notification goes out only for evidence dated on or after the alert was created, and only when an authoritative source is confident, another source clears a higher bar, or two triggered sources come from different domains. PhraseAlert then sends email on every plan, SMS on Plus and Max when a phone number is saved, and a signed webhook on Max. Alerts created from an X post also get a reply on that post. Coverage that is relevant but does not clear that bar is saved under **Findings**. Shared copies of the same alert are searched once, on the fastest plan in the group, and each person is notified on their own channels.

## Billing (Free / Plus / Max)

Three tiers. The billing page checks out with Stripe only: a recurring monthly card subscription or a 30-day one-time card payment. `POST /api/billing/checkout` also accepts Helio crypto prepaid (`method: "helio"`), which is not shown as a button on the billing page. Plus and Max can save and test an SMS number. Max can save, test, and rotate a signed webhook. When a paid plan ends, the newest active alerts are paused until the free cap remains. Caps and cadences live in `lib/constants.ts`.

| Plan | Active alerts | Quiet baseline | Fastest AI follow-up | Notifications                         | Price       |
| ---- | ------------- | -------------- | -------------------- | ------------------------------------- | ----------- |
| Free | 3             | ~daily (23h)   | ~daily (23h)         | Email + weekly digest                 | $0          |
| Plus | 25            | Every 6h       | Hourly               | Email + SMS + weekly digest           | $3.99/month |
| Max  | 100           | Hourly         | Every 15 minutes     | Email + SMS + webhook + weekly digest | $8.99/month |

Only alerts with status `watching` count toward the limit. Triggered and paused alerts do not.

### Payment & account behavior

Checkout is `POST /api/billing/checkout` with `{ method, plan }` where `plan` is `plus` or `max`:

| Method           | Provider                 | Mode                     | Notes                                    |
| ---------------- | ------------------------ | ------------------------ | ---------------------------------------- |
| `stripe_sub`     | Stripe Checkout          | Recurring monthly        | Manage/cancel via Stripe Customer Portal |
| `stripe_prepaid` | Stripe Checkout          | One-time (30-day access) | Renewal reminders at 7, 3, and 1 days    |
| `helio`          | Helio / MoonPay Commerce | One-time crypto (30-day) | Optional dedicated Max pay link          |

When a paid plan expires unpaid (or a subscription is canceled), the account returns to Free and the newest active (`watching`) alerts are paused until at most 3 remain (oldest stay active). Downgrades apply the same rule.

### Webhooks (Max)

Max users can save an HTTPS URL on `/billing` (`PUT /api/billing/webhook`, with test POST and secret rotation). On trigger, PhraseAlert POSTs:

```json
{
  "event": "watch.triggered",
  "id": "<checkId, or watchId when the check id is missing>",
  "created_at": "<ISO>",
  "findings": {
    "watchId": "...",
    "checkId": "...",
    "rawInput": "...",
    "clarified": "...",
    "summary": "...",
    "decideReasoning": "...",
    "confidence": 0.9,
    "triggeredAt": "<ISO>",
    "sources": [
      {
        "url": "https://example.gov/notice",
        "domain": "example.gov",
        "title": "...",
        "snippet": "...",
        "quote": "...",
        "claimedValue": "...",
        "eventDate": "2026-07-01",
        "confidence": 0.9,
        "reasoning": "...",
        "publishedAt": "<ISO or null>"
      }
    ]
  }
}
```

Headers: `X-PhraseAlert-Signature: sha256=<hex>` (HMAC-SHA256 over `timestamp.rawBody` using the per-user `whsec_…` secret) and `X-PhraseAlert-Timestamp`. HTTP, localhost, and private hosts are rejected.

## App structure

```
app/
  page.tsx                        Landing page (composer, examples, features, pricing)
  login/page.tsx                  Google sign-in, and X when OAuth is configured
  billing/page.tsx                Plan, checkout, digest, SMS, Max webhook, Connect X
  trending/page.tsx               Public daily trending alert board
  admin/twitter/page.tsx          Famous-profile X reply log and manual queue
  watches/page.tsx                My alerts dashboard (filters, categories, search, suggestions)
  watches/new/page.tsx            Create, link-intent, page-suggestions, and clarify flow
  watches/[id]/page.tsx           Alert detail, findings, manual check-now, source editor
  a/[token]/page.tsx              Public share view, copy, and claim for X-origin alerts
  api/watch/create/               Specificity / vagueness check + pinned-page capture preview
  api/watch/confirm/              Compile + persist watch
  api/watch/page-suggestions/     Extract and verify alert ideas from a pasted URL
  api/watch/suggestions/          Personalized or live-news alert suggestions
  api/watch/transcribe/           Voice dictation transcription (Hugging Face Whisper)
  api/watch/copy/                 Copy a shared alert into the signed-in user's account
  api/watch/read-all/             Mark all unread findings as read
  api/watch/[id]/                 Get, pause, resume, star, edit allowed sources, delete
  api/watch/[id]/check/           Manual check-now
  api/watch/[id]/share/           Ensure/return unlisted share link token
  api/checks/run/                 Scheduled checks cron every 15m
  api/twitter/mentions/           Poll @PhraseAlert mentions and clarification replies (every 15 minutes)
  api/twitter/connect/            Start linking an X account
  api/twitter/connect/callback/   Finish the link and merge shadow alerts
  api/twitter/discover/           Famous-profile discovery queue
  api/twitter/discover/run/       Famous-account autopost cron (every 2 hours, 8/day)
  api/trends/refresh/             Rebuild the shared trending board (daily 06:00 UTC)
  api/digest/run/                 Weekly personal + collective digest cron (Mondays 08:00 UTC)
  api/digest/preferences/         GET|PUT weekly digest opt-in/out
  api/digest/unsubscribe/         One-click HMAC-signed unsubscribe / re-subscribe
  api/billing/checkout/           Stripe / Helio checkout (plan: plus|max)
  api/billing/portal/             Stripe Customer Portal
  api/billing/status/             Plan + limit for session user
  api/billing/phone/              Save / test SMS phone (Plus/Max)
  api/billing/webhook/            GET|PUT outbound Max URL; Stripe + Helio inbound webhooks
  api/billing/run/                Daily prepaid expiry reminders + downgrades (09:00 UTC)
components/                       UI components (HeroWatchBox, WatchCreator, WatchList, etc.)
lib/                              Compiler, claim, detector, decide, filter, findings,
                                  monitoring-plan, page-watch, page-suggestions, suggestions,
                                  source-restriction, retrieval (primary, tinyfish, tavily),
                                  digest, billing, notifications, twitter, trends, db
docs/                             Generated NatSpec user/dev docs (`npm run docs:extract`)
evals/                            Judgment-layer eval harness (events, dialogues, revisit, claims)
```

In the UI, saved items are called **alerts**. In code and APIs they are called **watches**.

## Getting started

Install dependencies:

```bash
npm install
```

Create a `.env` file (see `.env.example`):

```bash
HUGGINGFACE_API_KEY=hf_...
TYPESAFE_API_KEY=api...          # TypeSafe Jev specificity & detection decisions
AUTH_SECRET=generate-with-openssl-rand-base64-32
DATABASE_URL=postgresql://...    # Neon Postgres connection string
NEXT_PUBLIC_APP_URL=http://localhost:3000

# Google OAuth (add http://localhost:3000/api/auth/callback/google in Google Cloud Console)
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...

# X sign-in, Connect X, @PhraseAlert replies, and trigger replies (see .env.example)
# TWITTER_CLIENT_ID=...
# TWITTER_CLIENT_SECRET=...
# TWITTER_BEARER_TOKEN=...
# TWITTER_API_KEY=...
# TWITTER_API_SECRET=...
# TWITTER_ACCESS_TOKEN=...
# TWITTER_ACCESS_TOKEN_SECRET=...

# Live web retrieval (TinyFish via Monid by default; Tavily optional fallback)
MONID_API_KEY=monid_live_...
# RETRIEVAL_PROVIDER=tavily
# TAVILY_API_KEY=tvly-...
# CONGRESS_API_KEY=...           # Optional: enables Congress.gov primary source

# Email notifications & digests
RESEND_API_KEY=re_...
EMAIL_FROM="PhraseAlert <alerts@phrasealert.com>"
```

Optional model, cron, billing, and SMS variables (see `.env.example` for full list):

```bash
HF_MODEL=meta-llama/Llama-3.3-70B-Instruct
HF_ASR_MODEL=openai/whisper-large-v3-turbo
JEV_MODEL=jev-latest
CRON_SECRET=your-secret
```

Apply database migrations and start the development server:

```bash
npm run db:migrate
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Tests, evals & docs

Unit tests (Vitest):

```bash
npm test
```

Type check:

```bash
npm run typecheck
```

Evaluation suite (requires model and retrieval keys):

```bash
npm run eval:smoke       # Golden smoke gate
npm run eval:compiler    # Compiler specificity & spec generation
npm run eval:detector    # Detector & decision pipeline on historical fixtures
npm run eval:dialogues   # Multi-turn vagueness clarification
npm run eval:retrieval   # Live search on backdated historical events
npm run eval:revisit     # In-place page revisit policy
npm run eval:claims      # Source quote, value, and event-date extraction
```

Extract NatSpec documentation to `docs/`:

```bash
npm run docs:extract
```
