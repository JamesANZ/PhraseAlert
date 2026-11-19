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
        <p className="hero-brand">Future outcomes</p>
        <h1>Create an alert for any future outcome.</h1>
        <p className="hero-sub">
          A price, a release, a fee, a decision, a route — if it has not
          happened yet, you can alert on it. Describe it in a sentence. We
          watch the sources and email you when it does.
        </p>
        <HeroWatchBox />
        <p className="hero-note">
          <span className="hero-note-pill">3 free alerts</span>
          <span aria-hidden="true">·</span>
          <span>No credit card required</span>
          <span aria-hidden="true">·</span>
          <span>Email on every plan</span>
        </p>
      </section>

      <RevealOnScroll>
        <section className="section" id="examples">
          <p className="eyebrow">Examples</p>
          <h2>Any outcome you can name</h2>
          <p className="section-sub">
            These are future events, not keywords. Pick one to try, or write
            your own.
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
          <h2>One email, when the outcome is real.</h2>
          <p className="section-sub">
            Keyword alerts ping you for every mention. PhraseAlert waits until
            a credible source shows the outcome happened, then emails the quote
            and the link.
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
          <h2>A sentence is the whole setup</h2>
          <p className="section-sub">
            Write the outcome, paste a page, or start from the day&apos;s news.
            PhraseAlert does the checking.
          </p>
          <div className="feature-grid">
            <article className="feature-card">
              <div className="feature-card-top">
                <span className="feature-icon-badge" aria-hidden="true">
                  <BellIcon size={17} />
                </span>
                <h3 className="feature-title">Watch a page</h3>
              </div>
              <p className="feature-body">
                Paste a link and the change you want. We watch that site for
                it. Paste a link on its own and we&apos;ll suggest outcomes
                from the page.
              </p>
            </article>
            <article className="feature-card">
              <div className="feature-card-top">
                <span className="feature-icon-badge" aria-hidden="true">
                  <BellIcon size={17} ringing />
                </span>
                <h3 className="feature-title">Or just describe it</h3>
              </div>
              <p className="feature-body">
                Write or dictate the outcome. We search the news and, when it
                fits, live feeds for prices, results, trials, approvals, and
                bills. You can limit an alert to sites such as{" "}
                <span className="mono">sec.gov</span>.
              </p>
            </article>
            <article className="feature-card">
              <div className="feature-card-top">
                <span className="feature-icon-badge" aria-hidden="true">
                  <BellIcon size={17} />
                </span>
                <h3 className="feature-title">A quote and a source</h3>
              </div>
              <p className="feature-body">
                The email includes the passage, the date or figure, and a link.
                Related coverage shows on your dashboard before an alert fires.
              </p>
            </article>
            <article className="feature-card">
              <div className="feature-card-top">
                <span className="feature-icon-badge" aria-hidden="true">
                  <BellIcon size={17} ringing />
                </span>
                <h3 className="feature-title">Email when it happens</h3>
              </div>
              <p className="feature-body">
                Every plan emails you, and can send a weekly digest. Plus and
                Max can also text you. Max can send a signed webhook.
              </p>
            </article>
            <article className="feature-card">
              <div className="feature-card-top">
                <span className="feature-icon-badge" aria-hidden="true">
                  <BellIcon size={17} />
                </span>
                <h3 className="feature-title">Share the alert</h3>
              </div>
              <p className="feature-body">
                Send an unlisted link. Anyone can see the status. Copying it
                starts their own alert and counts toward their plan.
              </p>
            </article>
            <article className="feature-card">
              <div className="feature-card-top">
                <span className="feature-icon-badge" aria-hidden="true">
                  <BellIcon size={17} />
                </span>
                <h3 className="feature-title">Ask on X</h3>
              </div>
              <p className="feature-body">
                Mention @PhraseAlert with the outcome. We reply on X, ask if
                the phrase is vague, and reply again when it happens.
              </p>
            </article>
            <article className="feature-card">
              <div className="feature-card-top">
                <span className="feature-icon-badge" aria-hidden="true">
                  <BellIcon size={17} ringing />
                </span>
                <h3 className="feature-title">Start from today&apos;s news</h3>
              </div>
              <p className="feature-body">
                <Link href="/trending">Trending</Link> turns the day&apos;s
                stories into alerts you can set. Same board for everyone,
                refreshed once a day.
              </p>
            </article>
            <article className="feature-card">
              <div className="feature-card-top">
                <span className="feature-icon-badge" aria-hidden="true">
                  <BellIcon size={17} ringing />
                </span>
                <h3 className="feature-title">Pause, star, or pay monthly</h3>
              </div>
              <p className="feature-body">
                Check now, filter, pause, or edit which sources count. Pay
                monthly, or one month at a time.
              </p>
            </article>
          </div>
        </section>

        <section className="section" id="how">
          <p className="eyebrow">How it works</p>
          <h2>Name it. We watch. You get the email.</h2>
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
              <p className="step-label">Name the outcome</p>
              <p className="step-body">
                Write or dictate a sentence, paste a link, mention @PhraseAlert
                on X, or start from Trends. If it&apos;s vague, you pick one
                clear outcome before it is saved.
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
              <p className="step-label">We watch for it</p>
              <p className="step-body">
                Checks follow your plan. Page alerts stay on that site. Old
                articles and things that are already true do not trigger.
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
              <p className="step-label">You get the email</p>
              <p className="step-body">
                A short summary, the quote, and the source. Plus and Max can
                text you. Max can send a webhook. Alerts started on X get a
                reply on that post.
              </p>
            </div>
          </div>
        </section>

        <section className="section" id="pricing">
          <p className="eyebrow">Pricing</p>
          <h2>Three alerts free. Faster checks when you need them.</h2>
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
          <p className="hero-brand reveal">Future outcomes</p>
          <h2 className="reveal">Create an alert for any future outcome.</h2>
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
