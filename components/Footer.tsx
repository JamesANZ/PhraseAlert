import Link from "next/link";

export function Footer() {
  return (
    <footer className="footer">
      <div className="footer-inner">
        <div className="footer-brand-group">
          <Link href="/" className="footer-brand">
            PhraseAlert
          </Link>
          <span className="footer-muted">
            Get notified when what you&apos;re waiting for happens.
          </span>
        </div>
        <nav className="footer-links" aria-label="Footer">
          <a href="/#examples">Examples</a>
          <a href="/#how">How it works</a>
          <a href="/#pricing">Pricing</a>
          <Link href="/watches">My alerts</Link>
          <Link href="/watches/new">Create alert</Link>
        </nav>
      </div>
    </footer>
  );
}
