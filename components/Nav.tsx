import Link from "next/link";
import { auth, signOut } from "@/lib/auth";
import { BellIcon, BrandBellMark } from "@/components/BellIcons";
import { MobileNav } from "@/components/MobileNav";
import { NavLinks } from "@/components/NavLinks";

export async function Nav() {
  const session = await auth();
  const signedIn = Boolean(session?.user);

  async function handleSignOut() {
    "use server";
    await signOut({ redirectTo: "/" });
  }

  return (
    <header className="nav">
      <div className="nav-inner">
        <Link className="brand" href="/">
          <BrandBellMark />
          <span>PhraseAlert</span>
        </Link>
        <div className="nav-end">
          <NavLinks signedIn={signedIn} />
          {signedIn ? (
            <div className="nav-actions">
              <Link className="btn btn-small btn-primary" href="/watches/new">
                <BellIcon size={15} ringing />
                New alert
              </Link>
              <form className="nav-signout-form" action={handleSignOut}>
                <button className="btn btn-small btn-ghost" type="submit">
                  Sign out
                </button>
              </form>
            </div>
          ) : (
            <Link className="btn btn-small btn-primary" href="/login">
              <BellIcon size={15} ringing />
              Sign in
            </Link>
          )}
          <MobileNav signedIn={signedIn} signOutAction={handleSignOut} />
        </div>
      </div>
    </header>
  );
}
