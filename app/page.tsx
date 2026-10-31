/**
 * @title Landing page
 * @notice Marketing home with hero alert box, example alerts, and how-it-works sections.
 */
import Link from "next/link";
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
    label: "Everyday alerts",
    description: "Rates, sales, tours, company news.",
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
    label: "Specific events",
    description: "Visa fees, drug approvals, product launches.",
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
        tag: "A page you keep refreshing",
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
        <p className="hero-brand">You keep checking.</p>
        <h1>We&apos;ll email you when the thing you&apos;re waiting for happens.</h1>
        <p className="hero-sub">
          A fee, a course, a price, a flight. You search again, or you refresh
          the same page. Write it once. Paste the website if that&apos;s the
          one you keep opening.
        </p>
        <HeroWatchBox />
        <div className="hero-signal" aria-hidden="true">
          <svg viewBox="0 0 416 208" fill="none">
            <path
              d="M0 150.5C28 150.5 33.5 132.5 54 132.5C78 132.5 81 165 107 165C132.5 165 141.5 96 173 96C205 96 206.5 120 234 120C261 120 260 57 291 57C316.5 57 326.5 83.5 347.5 83.5C373 83.5 377 37 416 37"
              className="hero-signal-line"
            />
            <path
              d="M0 150.5C28 150.5 33.5 132.5 54 132.5C78 132.5 81 165 107 165C132.5 165 141.5 96 173 96C205 96 206.5 120 234 120C261 120 260 57 291 57C316.5 57 326.5 83.5 347.5 83.5C373 83.5 377 37 416 37V208H0V150.5Z"
              className="hero-signal-fill"
            />
            <circle cx="291" cy="57" r="5" className="hero-signal-node" />
            <circle cx="416" cy="37" r="5" className="hero-signal-node" />
          </svg>
        </div>
        <p className="hero-note">3 free alerts · No credit card</p>
      </section>

      <RevealOnScroll>
        <section className="section" id="difference">
          <p className="eyebrow">Why use it</p>
          <h2>Keyword alerts still leave you checking.</h2>
          <p className="section-sub">
            A guide, a forum post, and the real announcement all mention the
            same words. PhraseAlert waits for evidence the event happened after
            you started watching, then emails you that one.
          </p>
          <div className="compare">
            <p className="compare-watch">
              &quot;Tell me if Australian partner visa fees increase.&quot;
            </p>
            <div className="compare-cols">
              <div className="compare-col">
                <p className="compare-title">Keyword alert</p>
                <ul className="feed">
                  <li className="feed-item fired-noise">
                    <span className="feed-headline">
                      Complete guide to partner visa fees in 2026
                    </span>
                    <span className="feed-verdict">Alert sent</span>
                  </li>
                  <li className="feed-item fired-noise">
                    <span className="feed-headline">
                      Forum: how much did your partner visa cost?
                    </span>
                    <span className="feed-verdict">Alert sent</span>
                  </li>
                  <li className="feed-item fired-noise">
                    <span className="feed-headline">
                      Home Affairs confirms the fee increase from 1 July
                    </span>
                    <span className="feed-verdict">Buried in the noise</span>
                  </li>
                </ul>
                <p className="compare-tally">Three emails. You still check.</p>
              </div>
              <div className="compare-col compare-col-watch">
                <p className="compare-title">PhraseAlert</p>
                <ul className="feed">
                  <li className="feed-item skipped">
                    <span className="feed-headline">
                      Complete guide to partner visa fees in 2026
                    </span>
                    <span className="feed-verdict">No change</span>
                  </li>
                  <li className="feed-item skipped">
                    <span className="feed-headline">
                      Forum: how much did your partner visa cost?
                    </span>
                    <span className="feed-verdict">No change</span>
                  </li>
                  <li className="feed-item fired-signal">
                    <span className="feed-headline">
                      Home Affairs confirms the fee increase from 1 July
                    </span>
                    <span className="feed-verdict">Email sent</span>
                  </li>
                </ul>
                <p className="compare-tally compare-tally-signal">
                  One email, when the fee changes.
                </p>
              </div>
            </div>
            <p className="compare-footnote">
              Only evidence dated after you create the alert can trigger it. An
              old article stays quiet.
            </p>
          </div>
        </section>

        <section className="section" id="features">
          <p className="eyebrow">What you get</p>
          <h2>Write it, or paste the website.</h2>
          <p className="section-sub">
            One alert can watch the open web, or a site you already know. You
            get the findings either way, and a way to hear about them.
          </p>
          <div className="feature-grid">
            <article className="feature-card">
              <h3 className="feature-title">Watch a website</h3>
              <p className="feature-body">
                Paste a page address. We save what it says today, then watch
                that page and new pages on the same site, including subdomains.
                A course page on unsw.edu.au stays quiet when some other site
                mentions the course.
              </p>
            </article>
            <article className="feature-card">
              <h3 className="feature-title">Watch the open web</h3>
              <p className="feature-body">
                Leave the address out and we search the web for the event. A
                vague sentence gets a clearer suggestion before it is saved, so
                the alert is one specific thing.
              </p>
            </article>
            <article className="feature-card">
              <h3 className="feature-title">Findings while you wait</h3>
              <p className="feature-body">
                A check can turn up relevant sources before the event is true.
                They show on My alerts, unread, with the same detail as the
                email you will get later.
              </p>
            </article>
            <article className="feature-card">
              <h3 className="feature-title">Email, text, and webhook</h3>
              <p className="feature-body">
                Every plan sends email. Plus and Max can text your phone. Max
                can also POST a signed webhook to a URL you save, so your own
                system hears it too.
              </p>
            </article>
            <article className="feature-card">
              <h3 className="feature-title">Share a link</h3>
              <p className="feature-body">
                Anyone with the link can read the findings and see whether it
                has triggered. They get email or SMS after they copy the alert
                onto their own account.
              </p>
            </article>
            <article className="feature-card">
              <h3 className="feature-title">Yours to manage</h3>
              <p className="feature-body">
                Sign in with Google. Star an alert, pause it, resume it, or
                delete it. Pay monthly by card, or one month by card or crypto.
              </p>
            </article>
          </div>
        </section>

        <section className="section" id="examples">
          <p className="eyebrow">Examples</p>
          <h2>Things people are waiting on</h2>
          <p className="section-sub">
            One sentence each. Paste a page address when the update will show
            up on a site you already have open.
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
                    <article
                      key={item.sentence}
                      className={`example-item example-item-${group.tone}`}
                    >
                      <img
                        className="example-photo"
                        src={item.image}
                        alt={item.imageAlt}
                        width={960}
                        height={600}
                      />
                      <div className="example-copy">
                        <p className="example-tag">{item.tag}</p>
                        <p className="example-sentence">{item.sentence}</p>
                      </div>
                    </article>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="section" id="how">
          <p className="eyebrow">How it works</p>
          <h2>How it works</h2>
          <div className="steps">
            <div className="step reveal">
              <p className="step-num" aria-hidden="true">
                01
              </p>
              <p className="step-label">Write what you&apos;re waiting for</p>
              <p className="step-body">
                One sentence. Paste the page if the update will show up there.
                A vague sentence gets a clearer one before it is saved.
              </p>
            </div>
            <div className="step reveal">
              <p className="step-num" aria-hidden="true">
                02
              </p>
              <p className="step-label">We keep watch</p>
              <p className="step-body">
                A pasted page is checked, and so are new pages on that site.
                With no page, we search the web. You can close the tab.
              </p>
            </div>
            <div className="step reveal">
              <p className="step-num" aria-hidden="true">
                03
              </p>
              <p className="step-label">We tell you when it happens</p>
              <p className="step-body">
                Email on every plan. A text on Plus and Max. A webhook on Max.
                Findings stay on the alert before it triggers.
              </p>
            </div>
          </div>
        </section>

        <section className="section" id="pricing">
          <p className="eyebrow">Pricing</p>
          <h2>Free to start. Plus and Max when you need more.</h2>
          <p className="section-sub">
            Website watch, web search, findings, and share links are on every
            plan. Faster checks, texts, and webhooks are what you pay for.
          </p>
          <div className="pricing-grid">
            <div className="plan reveal">
              <h3 className="plan-name">Free</h3>
              <p className="plan-price">
                <span className="plan-amount">$0</span>
              </p>
              <ul className="plan-features">
                <li>3 active alerts</li>
                <li>Daily checks</li>
                <li>Email notifications</li>
              </ul>
              <Link className="btn btn-ghost" href="/watches/new">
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
                <li>Checks every 6 hours, up to hourly</li>
                <li>Email and SMS notifications</li>
              </ul>
              <Link className="btn btn-primary" href="/billing">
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
                <li>Hourly checks, up to every 15 minutes</li>
                <li>Email and SMS notifications</li>
                <li>Outbound webhooks</li>
              </ul>
              <Link className="btn btn-primary" href="/billing">
                Upgrade to Max
              </Link>
            </div>
          </div>
        </section>

        <section className="section final-cta">
          <p className="hero-brand reveal">PhraseAlert</p>
          <h2 className="reveal">
            Write it once, or paste the page you keep refreshing.
          </h2>
          <Link
            className="btn btn-primary btn-large reveal"
            href="/watches/new"
          >
            Create an alert
          </Link>
          <p className="hero-note">3 free alerts · No credit card</p>
        </section>
      </RevealOnScroll>
    </main>
  );
}
