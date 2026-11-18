"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

export function MobileNav({
  signedIn,
  signOutAction,
}: {
  signedIn: boolean;
  signOutAction?: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();

  function closeMenu() {
    setOpen(false);
  }

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  return (
    <div className="mobile-nav">
      <button
        className={`mobile-nav-toggle${open ? " is-open" : ""}`}
        type="button"
        aria-expanded={open}
        aria-controls="mobile-navigation"
        aria-label={open ? "Close navigation menu" : "Open navigation menu"}
        onClick={() => setOpen((current) => !current)}
      >
        <span />
        <span />
        <span />
      </button>
      {open && (
        <>
          <div
            className="mobile-nav-backdrop"
            aria-hidden="true"
            onClick={closeMenu}
          />
          <div id="mobile-navigation" className="mobile-nav-panel">
            <nav className="mobile-nav-links" aria-label="Mobile">
              <a href="/#examples" onClick={closeMenu}>
                Examples
              </a>
              <a href="/#features" onClick={closeMenu}>
                Features
              </a>
              <a href="/#how" onClick={closeMenu}>
                How it works
              </a>
              <a href="/#pricing" onClick={closeMenu}>
                Pricing
              </a>
              <Link
                href="/trending"
                className={
                  pathname.startsWith("/trending") ? "is-active" : undefined
                }
                onClick={closeMenu}
              >
                Trending
              </Link>
              {signedIn && (
                <>
                  <Link
                    href="/watches"
                    className={
                      pathname.startsWith("/watches") ? "is-active" : undefined
                    }
                    onClick={closeMenu}
                  >
                    My alerts
                  </Link>
                  <Link
                    href="/billing"
                    className={
                      pathname.startsWith("/billing") ? "is-active" : undefined
                    }
                    onClick={closeMenu}
                  >
                    Subscription
                  </Link>
                </>
              )}
            </nav>
            <div className="mobile-nav-actions">
              {signedIn ? (
                <>
                  <Link
                    className="btn btn-primary"
                    href="/watches/new"
                    onClick={closeMenu}
                  >
                    New alert
                  </Link>
                  {signOutAction && (
                    <form action={signOutAction}>
                      <button className="btn btn-ghost" type="submit">
                        Sign out
                      </button>
                    </form>
                  )}
                </>
              ) : (
                <Link
                  className="btn btn-primary"
                  href="/login"
                  onClick={closeMenu}
                >
                  Sign in
                </Link>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
