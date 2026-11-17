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
    <main className="page-shell page-shell-app billing-page">
      <div className="app-page app-page-wide">
        <div className="page-header">
          <p className="eyebrow">Admin · @PhraseAlert</p>
          <h1>X (Twitter) Discovery &amp; 1-Click Reply Queue</h1>
          <p>
            A production cron searches the curated famous accounts every 2 hours
            and posts a specific alert on the @PhraseAlert timeline: at most 2
            per run and 8 per UTC day. X blocks an API reply unless that account
            mentioned @PhraseAlert, so the post links the original instead of
            replying under it. This queue is the log of those posts. Paste any X
            post URL to fetch its full thread and quoted post, pre-compile a
            shared alert, and post the <code>/a/&lt;token&gt;</code> reply
            yourself.
          </p>
        </div>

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
