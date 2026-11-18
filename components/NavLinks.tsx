"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function NavLinks({ signedIn }: { signedIn: boolean }) {
  const pathname = usePathname();

  return (
    <nav className="nav-links" aria-label="Main">
      <a href="/#examples">Examples</a>
      <a href="/#features">Features</a>
      <a href="/#how">How it works</a>
      <a href="/#pricing">Pricing</a>
      <Link
        href="/trending"
        className={pathname.startsWith("/trending") ? "is-active" : undefined}
        aria-current={pathname.startsWith("/trending") ? "page" : undefined}
      >
        Trending
      </Link>
      {signedIn && (
        <Link
          href="/watches"
          className={pathname.startsWith("/watches") ? "is-active" : undefined}
          aria-current={pathname.startsWith("/watches") ? "page" : undefined}
        >
          My alerts
        </Link>
      )}
      {signedIn && (
        <Link
          href="/billing"
          className={pathname.startsWith("/billing") ? "is-active" : undefined}
          aria-current={pathname.startsWith("/billing") ? "page" : undefined}
        >
          Subscription
        </Link>
      )}
    </nav>
  );
}
