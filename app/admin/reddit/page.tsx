/**
 * @title /admin/reddit — Subreddit discovery and 1-click reply queue
 * @notice Restricted to the master account (`isMasterAccount`).
 */
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { RedditAdminQueueClient } from "@/components/RedditAdminQueueClient";
import { auth } from "@/lib/auth";
import { isMasterAccount } from "@/lib/constants";
import { initDb } from "@/lib/db";
import {
  DEFAULT_TARGET_SUBREDDITS,
  listRedditCandidates,
} from "@/lib/reddit/discover";

export const dynamic = "force-dynamic";

export default async function RedditAdminPage() {
  const session = await auth();
  if (!session?.user?.id) {
    redirect("/login?callbackUrl=/admin/reddit");
  }
  if (!isMasterAccount(session.user.email)) {
    notFound();
  }

  await initDb();
  const candidates = await listRedditCandidates();

  return (
    <main className="page-shell page-shell-app billing-page">
      <div className="app-page app-page-wide">
        <div className="page-header">
          <p className="eyebrow">Admin · u/PhraseAlertBot</p>
          <h1>Reddit Discovery &amp; 1-Click Reply Queue</h1>
          <p>
            Paste any Reddit post or comment URL to fetch its submission and
            parent comments (public <code>.json</code>, no API key), pre-compile
            a shared alert, and post the <code>/a/&lt;token&gt;</code> reply in
            one click.
          </p>
        </div>

        <RedditAdminQueueClient
          initialCandidates={candidates}
          defaultSubreddits={DEFAULT_TARGET_SUBREDDITS}
        />

        <p style={{ marginTop: 32 }}>
          <Link href="/watches">← Back to my alerts</Link>
        </p>
      </div>
    </main>
  );
}
