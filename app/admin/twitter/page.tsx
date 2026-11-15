/**
 * @title /admin/twitter — Famous Profile Discovery & 1-Click Outreach Queue
 * @notice Restricted to master account (`isMasterAccount`).
 */
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { TwitterAdminQueueClient } from "@/components/TwitterAdminQueueClient";
import { auth } from "@/lib/auth";
import { isMasterAccount } from "@/lib/constants";
import { initDb } from "@/lib/db";
import {
  DEFAULT_FAMOUS_HANDLES,
  listTwitterCandidates,
} from "@/lib/twitter/discover";

export const dynamic = "force-dynamic";

export default async function TwitterAdminPage() {
  const session = await auth();
  if (!session?.user?.id) {
    redirect("/login?callbackUrl=/admin/twitter");
  }
  if (!isMasterAccount(session.user.email)) {
    notFound();
  }

  await initDb();
  const candidates = await listTwitterCandidates();

  return (
    <main className="page-shell page-shell-app">
      <div className="app-page app-page-wide">
        <header className="app-page-head">
          <p className="eyebrow">Admin · @PhraseAlert</p>
          <h1>X (Twitter) Discovery &amp; 1-Click Reply Queue</h1>
          <p className="app-page-lede">
            Pre-compile shared alerts for famous profiles and post replies with
            live <code>/a/&lt;token&gt;</code> links.
          </p>
        </header>

        <TwitterAdminQueueClient
          initialCandidates={candidates}
          defaultHandles={DEFAULT_FAMOUS_HANDLES}
        />

        <p style={{ marginTop: 32 }}>
          <Link href="/watches">← Back to my alerts</Link>
        </p>
      </div>
    </main>
  );
}
