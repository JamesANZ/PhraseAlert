/**
 * @title GET|POST /api/digest/unsubscribe
 * @notice One-click RFC 8058 and browser unsubscribe / re-subscribe endpoint for the weekly digest.
 * @dev Validates the HMAC signature (`uid` + `sig`) without requiring an active login session.
 */
import { NextResponse } from "next/server";
import { setUserWeeklyDigest } from "@/lib/billing/entitlements";
import { getPublicAppUrl } from "@/lib/billing/stripe";
import { initDb } from "@/lib/db";
import {
  buildUnsubscribeUrl,
  verifyUnsubscribeSignature,
} from "@/lib/digest/unsubscribe";

function htmlPage(params: {
  title: string;
  body: string;
  actionUrl?: string;
  actionLabel?: string;
  appUrl: string;
}): string {
  const actionHtml =
    params.actionUrl && params.actionLabel
      ? `<p style="margin:20px 0 0;"><a href="${params.actionUrl}" style="display:inline-block;padding:10px 16px;background:#111827;color:#ffffff;text-decoration:none;border-radius:8px;font-size:14px;font-weight:600;">${params.actionLabel}</a></p>`
      : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${params.title} — PhraseAlert</title>
</head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">
  <div style="max-width:480px;margin:48px auto;padding:28px 24px;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;">
    <h1 style="margin:0 0 12px;font-size:20px;color:#111827;">${params.title}</h1>
    <p style="margin:0;color:#374151;font-size:15px;line-height:1.6;">${params.body}</p>
    ${actionHtml}
    <p style="margin:24px 0 0;font-size:13px;"><a href="${params.appUrl}/watches" style="color:#6b7280;text-decoration:underline;">Back to PhraseAlert</a></p>
  </div>
</body>
</html>`;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const uid = url.searchParams.get("uid") ?? "";
  const sig = url.searchParams.get("sig") ?? "";
  const resubscribe = url.searchParams.get("resubscribe") === "1";
  const appUrl = getPublicAppUrl();

  if (!verifyUnsubscribeSignature(uid, sig)) {
    return new NextResponse(
      htmlPage({
        title: "Invalid unsubscribe link",
        body: "This unsubscribe link is invalid or has expired. You can manage your weekly digest preference from your dashboard.",
        appUrl,
      }),
      { status: 400, headers: { "Content-Type": "text/html; charset=utf-8" } },
    );
  }

  await initDb();
  const baseTokenUrl = buildUnsubscribeUrl(uid, appUrl);

  if (resubscribe) {
    await setUserWeeklyDigest(uid, true);
    return new NextResponse(
      htmlPage({
        title: "Weekly digest re-enabled",
        body: "You are subscribed to the PhraseAlert weekly digest again.",
        actionUrl: baseTokenUrl,
        actionLabel: "Unsubscribe",
        appUrl,
      }),
      { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } },
    );
  }

  await setUserWeeklyDigest(uid, false);
  return new NextResponse(
    htmlPage({
      title: "Unsubscribed from weekly digest",
      body: "You will no longer receive the weekly digest email. Instant alert notifications for your active watches are unchanged.",
      actionUrl: `${baseTokenUrl}&resubscribe=1`,
      actionLabel: "Re-subscribe",
      appUrl,
    }),
    { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } },
  );
}

export async function POST(request: Request) {
  const url = new URL(request.url);
  const uid = url.searchParams.get("uid") ?? "";
  const sig = url.searchParams.get("sig") ?? "";

  if (!verifyUnsubscribeSignature(uid, sig)) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  await initDb();
  await setUserWeeklyDigest(uid, false);
  return NextResponse.json({ ok: true, weeklyDigestEnabled: false });
}
