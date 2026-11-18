/**
 * @title Landing page
 * @notice Marketing home with hero alert box, example alerts, and how-it-works sections.
 */
import Link from "next/link";
import { BellIcon, HeroBellBackdrop } from "@/components/BellIcons";
import { HeroWatchBox } from "@/components/HeroWatchBox";
import { RevealOnScroll } from "@/components/RevealOnScroll";
import {
  MAX_MONTHLY_PRICE_CENTS,
  PLUS_MONTHLY_PRICE_CENTS,
} from "@/lib/constants";

function dollars(cents: number): string {
  return (cents / 100).toFixed(2).replace(/\.00$/, "");
}

const EXAMPLE_GROUPS = [
  {
    label: "Everyday updates",
    description: "Prices, interest rates, tour dates, and company news.",
    tone: "generic" as const,
    examples: [
      {
        sentence: "Notify me when mortgage rates drop below 5%.",
        tag: "Money & rates",
        image: "/examples/rates.jpg",
        imageAlt: "House keys beside a small model home",
      },
      {
        sentence: "Tell me if this product goes on sale.",
        tag: "Shopping",
        image: "/examples/shopping.jpg",
        imageAlt: "Clothing and bags on display in a shop",
      },
      {
        sentence: "Let me know when my favorite artist announces a tour.",
        tag: "Entertainment",
        image: "/examples/entertainment.jpg",
        imageAlt: "A crowd facing a concert stage",
      },
      {
        sentence: "Tell me when a company I follow gets acquired.",
        tag: "Business",
        image: "/examples/business.jpg",
        imageAlt: "Glass office towers seen from below",
      },
    ],
  },
  {
    label: "Specific announcements",
    description:
      "Policy changes, new flight routes, approvals, and product launches.",
    tone: "specific" as const,
    examples: [
      {
        sentence: "Tell me if Australian partner visa fees increase.",
        tag: "Immigration & visas",
        image: "/examples/visa.jpg",
        imageAlt: "A passport lying on a world map",
      },
      {
        sentence:
          "Notify me when a direct Sydney to Ulaanbaatar flight is announced.",
        tag: "Travel & routes",
        image: "/examples/travel.jpg",
        imageAlt: "A passenger jet parked at an airport gate",
      },
      {
        sentence:
          "Let me know when FDA approves donanemab for early Alzheimer’s.",
        tag: "Science & medicine",
        image: "/examples/medicine.jpg",
        imageAlt: "A doctor in a white coat",
      },
      {
        sentence: "Tell me when Raspberry Pi 6 is officially released.",
        tag: "Technology",
        image: "/examples/technology.jpg",
        imageAlt: "A close view of a computer circuit board",
      },
      {
        sentence:
          "Notify me if https://www.unsw.edu.au announces a new AI course.",
        tag: "Education & courses",
        image: "/examples/page.jpg",
        imageAlt: "A laptop open on a desk",
      },
    ],
  },
];

export default function HomePage() {
  return (
    <main id="top">
      <section className="hero">
        <HeroBellBackdrop />
        <p className="hero-brand">
          <BellIcon size={16} ringing />
          <span>Get alerted for anything</span>
        </p>
        <h1>
          Tell us what you&apos;re waiting for. We&apos;ll email you when it
          happens.
        </h1>
        <p className="hero-sub">
          Write or dictate a future update, release, or price change, or paste a
          link to watch a page or get alert ideas from it. Vague phrases are
          rewritten into one clear outcome before they are saved. Checks follow
          your plan&apos;s schedule, then we email you when it happens.
        </p>
        <HeroWatchBox />
        <p className="hero-note">
          <span className="hero-note-pill">
            <BellIcon size={13} /> 3 free alerts
          </span>
          <span aria-hidden="true">·</span>
          <span>No credit card required</span>
          <span aria-hidden="true">·</span>
          <span>Email on every plan</span>
        </p>
      </section>

      <RevealOnScroll>
        <section className="section" id="examples">
          <p className="eyebrow">Examples</p>
          <h2>What you can track</h2>
          <p className="section-sub">
            Click any example below to try it, or write your own alert from
            scratch.
          </p>
          <div className="example-groups">
            {EXAMPLE_GROUPS.map((group) => (
              <div key={group.label} className="example-group reveal">
                <div className="example-group-header">
                  <h3 className="example-group-title">{group.label}</h3>
                  <p className="example-group-desc">{group.description}</p>
                </div>
                <div className="example-grid">
                  {group.examples.map((item) => (
                    <Link
                      key={item.sentence}
                      href={`/watches/new?input=${encodeURIComponent(item.sentence)}`}
                      className={`example-item example-item-${group.tone}`}
                    >
                      <div className="example-photo-wrap">
                        <img
                          className="example-photo"
                          src={item.image}
                          alt={item.imageAlt}
                          width={960}
                          height={600}
                          loading="lazy"
                        />
                        <span
                          className="example-bell-corner"
                          aria-hidden="true"
                        >
                          <BellIcon size={14} ringing />
                        </span>
                      </div>
                      <div className="example-copy">
                        <div className="example-copy-top">
                          <p className="example-tag">{item.tag}</p>
                          <span
                            className="example-try-badge"
                            aria-hidden="true"
                          >
                            <BellIcon size={13} ringing />
                            Set alert →
                          </span>
                        </div>
                        <p className="example-sentence">{item.sentence}</p>
                      </div>
                    </Link>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="section" id="difference">
          <p className="eyebrow">Why PhraseAlert</p>
          <h2>Stop refreshing pages and checking Google every week.</h2>
          <p className="section-sub">
            Traditional keyword alerts spam you every time a blog or forum
            mentions a topic. PhraseAlert waits for credible evidence that the
            event happened after you created the alert, then sends one email
            with the quoted source. Related coverage that is not enough to
            trigger still shows up under Findings.
          </p>
          <div className="inbox-preview reveal">
            <div className="inbox-preview-prompt">
              <div>
                <span className="inbox-preview-step">
                  <BellIcon size={14} /> Your alert
                </span>
                <p className="inbox-preview-phrase">
                  &quot;Tell me if Australian partner visa fees increase.&quot;
                </p>
              </div>
              <div className="inbox-preview-status">
                <span className="watch-status watching">Watching</span>
                <span className="inbox-preview-status-note">
                  Checked automatically in the background
                </span>
              </div>
            </div>

            <div className="inbox-preview-arrow" aria-hidden="true">
              <span className="inbox-preview-bell-trigger">
                <BellIcon size={20} ringing />
              </span>
            </div>

            <div className="inbox-preview-email">
              <div className="inbox-preview-email-head">
                <div className="inbox-preview-email-toprow">
                  <span className="inbox-preview-step">
                    <BellIcon size={14} ringing /> The email you receive
                  </span>
                  <span className="watch-status triggered">Triggered</span>
                </div>
                <div className="inbox-preview-headers">
                  <div>
                    <span className="inbox-header-label">From</span>
                    <span>PhraseAlert</span>
                  </div>
                  <div>
                    <span className="inbox-header-label">Subject</span>
                    <strong>
                      Alert triggered: Australian partner visa fees increase
                    </strong>
                  </div>
                </div>
              </div>
              <div className="inbox-preview-email-body">
                <p className="inbox-email-summary">
                  Home Affairs increased the Subclass 820/801 Partner visa
                  application fee from <strong>$8,850 to $9,095</strong> for the
                  new financial year.
                </p>
                <blockquote className="inbox-email-quote">
                  &ldquo;From 1 July, the base application charge for Partner
                  (Subclass 820/801) visas is AUD 9,095.&rdquo;
                </blockquote>
                <div className="inbox-email-source">
                  <span className="inbox-source-badge">Verified source</span>
                  <span className="inbox-source-domain mono">
                    immi.homeaffairs.gov.au
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="section" id="features">
          <p className="eyebrow">What you get</p>
          <h2>Everything you need to stay updated</h2>
          <p className="section-sub">
            Whether you are watching a specific web page or waiting on breaking
            news across the internet, PhraseAlert handles the checking for you.
          </p>
          <div className="feature-grid">
            <article className="feature-card">
              <div className="feature-card-top">
                <span className="feature-icon-badge" aria-hidden="true">
                  <BellIcon size={17} />
                </span>
                <h3 className="feature-title">Watch a page or get ideas</h3>
              </div>
              <p className="feature-body">
                Paste a link with the change you&apos;re waiting for to watch
                that page and new pages on the same site. We won&apos;t save a
                condition the page already states. Paste a link on its own to
                get specific alert ideas from the page.
              </p>
            </article>
            <article className="feature-card">
              <div className="feature-card-top">
                <span className="feature-icon-badge" aria-hidden="true">
                  <BellIcon size={17} ringing />
                </span>
                <h3 className="feature-title">
                  Web search &amp; source filters
                </h3>
              </div>
              <p className="feature-body">
                Write or dictate a sentence. We search the news and, when the
                phrase matches, live feeds for prices, race results, clinical
                trials, drug approvals, federal rules, and bills. You can also
                limit an alert to domains or paths such as{" "}
                <span className="mono">sec.gov/edgar</span>.
              </p>
            </article>
            <article className="feature-card">
              <div className="feature-card-top">
                <span className="feature-icon-badge" aria-hidden="true">
                  <BellIcon size={17} />
                </span>
                <h3 className="feature-title">Verified sources &amp; quotes</h3>
              </div>
              <p className="feature-body">
                Every alert includes the exact passage, claimed date or figure,
                and source link—plus early findings on your dashboard before an
                alert even fires.
              </p>
            </article>
            <article className="feature-card">
              <div className="feature-card-top">
                <span className="feature-icon-badge" aria-hidden="true">
                  <BellIcon size={17} ringing />
                </span>
                <h3 className="feature-title">
                  Email, SMS, webhooks &amp; digest
                </h3>
              </div>
              <p className="feature-body">
                Email when an alert triggers, on every plan, plus a weekly
                digest of your alerts and related public findings. SMS on Plus
                and Max after you save a phone number, and signed webhooks on
                Max.
              </p>
            </article>
            <article className="feature-card">
              <div className="feature-card-top">
                <span className="feature-icon-badge" aria-hidden="true">
                  <BellIcon size={17} />
                </span>
                <h3 className="feature-title">Shareable alert links</h3>
              </div>
              <p className="feature-body">
                Share an unlisted link so anyone can view the status and
                findings. Copying it starts your own notification and counts
                toward your active alerts. Everyone watching that shared alert
                is checked together.
              </p>
            </article>
            <article className="feature-card">
              <div className="feature-card-top">
                <span className="feature-icon-badge" aria-hidden="true">
                  <BellIcon size={17} />
                </span>
                <h3 className="feature-title">Ask @PhraseAlert on X</h3>
              </div>
              <p className="feature-body">
                Mention @PhraseAlert with what you&apos;re waiting for. We reply
                on X, ask a follow-up if the phrase is vague, and reply again
                when it happens. Sign in with X to manage those alerts here.
              </p>
            </article>
            <article className="feature-card">
              <div className="feature-card-top">
                <span className="feature-icon-badge" aria-hidden="true">
                  <BellIcon size={17} ringing />
                </span>
                <h3 className="feature-title">Daily trending</h3>
              </div>
              <p className="feature-body">
                Browse <Link href="/trending">today&apos;s suggested alerts</Link>{" "}
                from news, Reddit, X, and the Chinese internet. The same board
                for everyone, refreshed once a day. Pick one to start an alert.
              </p>
            </article>
            <article className="feature-card">
              <div className="feature-card-top">
                <span className="feature-icon-badge" aria-hidden="true">
                  <BellIcon size={17} ringing />
                </span>
                <h3 className="feature-title">
                  Full control &amp; flexible pay
                </h3>
              </div>
              <p className="feature-body">
                Run a check now, star alerts, filter by status or category,
                pause or resume, and edit source limits later. Pay monthly, or
                pay one month at a time by card.
              </p>
            </article>
          </div>
        </section>

        <section className="section" id="how">
          <p className="eyebrow">How it works</p>
          <h2>Set an alert in three simple steps</h2>
          <div className="steps">
            <div className="step reveal">
              <div className="step-head">
                <p className="step-num" aria-hidden="true">
                  01
                </p>
                <span className="step-bell-badge" aria-hidden="true">
                  <BellIcon size={16} />
                </span>
              </div>
              <p className="step-label">
                Describe what you&apos;re waiting for
              </p>
              <p className="step-body">
                Write or dictate a plain-English sentence, paste a link, mention
                @PhraseAlert on X, or start from a phrase on Trends. If the
                phrase is vague, pick one clear outcome before it is saved. You
                can also limit which sources count.
              </p>
            </div>
            <div className="step reveal">
              <div className="step-head">
                <p className="step-num" aria-hidden="true">
                  02
                </p>
                <span className="step-bell-badge" aria-hidden="true">
                  <BellIcon size={16} />
                </span>
              </div>
              <p className="step-label">We check for you</p>
              <p className="step-body">
                PhraseAlert checks official feeds and the news on your
                plan&apos;s schedule. Page alerts stay on that site. Guides, old
                articles, and conditions that are already true do not trigger.
              </p>
            </div>
            <div className="step reveal">
              <div className="step-head">
                <p className="step-num" aria-hidden="true">
                  03
                </p>
                <span
                  className="step-bell-badge step-bell-badge-ring"
                  aria-hidden="true"
                >
                  <BellIcon size={16} ringing />
                </span>
              </div>
              <p className="step-label">Get notified when it happens</p>
              <p className="step-body">
                Get an email with a summary and source link. Plus and Max can
                also text you, and Max can send a signed webhook. Alerts that
                started on X get a reply on that post. A weekly digest, which
                you can pause, sums up your alerts and related public findings.
              </p>
            </div>
          </div>
        </section>

        <section className="section" id="pricing">
          <p className="eyebrow">Pricing</p>
          <h2>Start for free. Upgrade when you need faster checks.</h2>
          <div className="pricing-grid">
            <div className="plan reveal">
              <h3 className="plan-name">Free</h3>
              <p className="plan-price">
                <span className="plan-amount">$0</span>
              </p>
              <ul className="plan-features">
                <li>3 active alerts</li>
                <li>Daily checks</li>
                <li>Email notifications &amp; weekly digest</li>
              </ul>
              <Link className="btn btn-ghost" href="/watches/new">
                <BellIcon size={15} />
                Create an alert
              </Link>
            </div>
            <div className="plan plan-featured reveal">
              <h3 className="plan-name">Plus</h3>
              <p className="plan-price">
                <span className="plan-amount">
                  ${dollars(PLUS_MONTHLY_PRICE_CENTS)}
                </span>
                <span className="plan-period">/month</span>
              </p>
              <ul className="plan-features">
                <li>25 active alerts</li>
                <li>Checks every 6 hours (up to hourly)</li>
                <li>Email, SMS &amp; weekly digest</li>
              </ul>
              <Link className="btn btn-primary" href="/billing">
                <BellIcon size={15} ringing />
                Upgrade to Plus
              </Link>
            </div>
            <div className="plan reveal">
              <h3 className="plan-name">Max</h3>
              <p className="plan-price">
                <span className="plan-amount">
                  ${dollars(MAX_MONTHLY_PRICE_CENTS)}
                </span>
                <span className="plan-period">/month</span>
              </p>
              <ul className="plan-features">
                <li>100 active alerts</li>
                <li>Hourly checks (up to every 15 minutes)</li>
                <li>Email, SMS &amp; weekly digest</li>
                <li>Signed outbound webhooks</li>
              </ul>
              <Link className="btn btn-primary" href="/billing">
                <BellIcon size={15} ringing />
                Upgrade to Max
              </Link>
            </div>
          </div>
          <p className="section-sub">
            Plus and Max can be a monthly card subscription or one prepaid
            month. If a paid plan ends, the account returns to Free: the 3
            oldest active alerts keep running and newer ones are paused. SMS
            sends only after you save a phone number. Webhooks are Max only.
          </p>
        </section>

        <section className="section final-cta">
          <div className="final-cta-bell reveal" aria-hidden="true">
            <BellIcon size={28} ringing />
          </div>
          <p className="hero-brand reveal">PhraseAlert</p>
          <h2 className="reveal">
            Tell us what you&apos;re waiting for. We&apos;ll email you when it
            happens.
          </h2>
          <Link
            className="btn btn-primary btn-large reveal"
            href="/watches/new"
          >
            <BellIcon size={18} ringing />
            Create your first alert
          </Link>
          <p className="hero-note">3 free alerts · No credit card required</p>
        </section>
      </RevealOnScroll>
    </main>
  );
}
