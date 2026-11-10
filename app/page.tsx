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
        sentence: "Notify me if this page announces a new AI course.",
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
          Write or dictate any update, release, or price change in a single
          sentence, or paste a link to watch a specific page or get alert
          suggestions from it. We check for you and notify you as soon as it
          happens.
        </p>
        <HeroWatchBox />
        <p className="hero-note">
          <span className="hero-note-pill">
            <BellIcon size={13} /> 3 free alerts
          </span>
          <span aria-hidden="true">·</span>
          <span>No credit card required</span>
          <span aria-hidden="true">·</span>
          <span>Instant email &amp; SMS</span>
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
            mentions a topic. PhraseAlert waits until the event actually
            happens, then sends you one clear email with the source.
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
                Paste a link with the change you&apos;re waiting for to monitor
                that page and site, or paste just a link to get specific alert
                suggestions from what&apos;s on the page.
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
                Write or dictate a sentence to search news and official primary
                feeds, or restrict your alert to specific domains and URL paths
                like <span className="mono">sec.gov/edgar</span>.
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
                Get instant email alerts and a weekly digest on every plan, SMS
                texts on Plus and Max, and signed outbound webhooks on Max.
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
                findings, or copy the alert to their own account in one click.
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
                Run manual checks anytime, star or filter alerts by category,
                pause or resume at will, and subscribe monthly or pay one month
                at a time.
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
                Write or dictate a plain-English sentence, paste a link to watch
                a page or get alert ideas, and optionally restrict to specific
                sources.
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
                PhraseAlert checks official pages and news sources on a regular
                schedule and filters out false alarms.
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
                Receive an email with a clear summary and source link, plus SMS
                text messages or webhooks on paid plans.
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
