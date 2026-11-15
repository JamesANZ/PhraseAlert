/**
 * @title GET /api/reddit/connect/callback
 * @notice Completes the Reddit identity OAuth flow and merges any shadow alerts into the signed-in user.
 */
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { initDb } from "@/lib/db";
import { redditUserAgent } from "@/lib/reddit/format";
import { mergeRedditIntoUser } from "@/lib/reddit/users";
import { REDDIT_OAUTH_COOKIE } from "../route";

export async function GET(request: Request) {
  const reqUrl = new URL(request.url);
  const appUrl = reqUrl.origin;
  const code = reqUrl.searchParams.get("code");
  const state = reqUrl.searchParams.get("state");
  const error = reqUrl.searchParams.get("error");

  const cookieStore = await cookies();
  const rawCookie = cookieStore.get(REDDIT_OAUTH_COOKIE)?.value;
  cookieStore.delete(REDDIT_OAUTH_COOKIE);

  if (error || !code || !state || !rawCookie) {
    return NextResponse.redirect(
      new URL("/billing?reddit_error=cancelled", appUrl),
    );
  }

  let saved: {
    state: string;
    userId: string;
    returnTo?: string;
  };
  try {
    saved = JSON.parse(rawCookie);
  } catch {
    return NextResponse.redirect(
      new URL("/billing?reddit_error=invalid_state", appUrl),
    );
  }

  const session = await auth();
  const userId = session?.user?.id ?? saved.userId;
  if (!userId || saved.state !== state) {
    return NextResponse.redirect(
      new URL("/billing?reddit_error=invalid_state", appUrl),
    );
  }

  const clientId = process.env.REDDIT_CLIENT_ID;
  const clientSecret = process.env.REDDIT_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return NextResponse.redirect(
      new URL("/billing?reddit_error=unconfigured", appUrl),
    );
  }

  const redirectUri = `${appUrl}/api/reddit/connect/callback`;
  const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString(
    "base64",
  );

  try {
    const tokenRes = await fetch("https://www.reddit.com/api/v1/access_token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${basicAuth}`,
        "User-Agent": redditUserAgent(),
      },
      body: new URLSearchParams({
        code,
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
      }),
    });

    if (!tokenRes.ok) {
      return NextResponse.redirect(
        new URL("/billing?reddit_error=token_exchange_failed", appUrl),
      );
    }

    const tokenJson = (await tokenRes.json()) as { access_token?: string };
    if (!tokenJson.access_token) {
      return NextResponse.redirect(
        new URL("/billing?reddit_error=token_exchange_failed", appUrl),
      );
    }

    const meRes = await fetch("https://oauth.reddit.com/api/v1/me", {
      headers: {
        Authorization: `Bearer ${tokenJson.access_token}`,
        "User-Agent": redditUserAgent(),
      },
    });

    if (!meRes.ok) {
      return NextResponse.redirect(
        new URL("/billing?reddit_error=profile_failed", appUrl),
      );
    }

    const meJson = (await meRes.json()) as { id?: string; name?: string };
    const redditId = meJson.id?.replace(/^t2_/i, "");
    const redditUsername = meJson.name;
    if (!redditId || !redditUsername) {
      return NextResponse.redirect(
        new URL("/billing?reddit_error=profile_failed", appUrl),
      );
    }

    await initDb();
    const merged = await mergeRedditIntoUser({
      targetUserId: userId,
      redditId,
      redditUsername,
    });

    const baseReturn = saved.returnTo?.startsWith("/")
      ? saved.returnTo
      : "/billing";
    const dest = new URL(baseReturn, appUrl);
    dest.searchParams.set("reddit", "linked");
    dest.searchParams.set("synced", String(merged.movedWatches));
    return NextResponse.redirect(dest);
  } catch (err) {
    const msg =
      err instanceof Error && err.message.includes("already linked")
        ? "already_linked"
        : "link_failed";
    return NextResponse.redirect(
      new URL(`/billing?reddit_error=${msg}`, appUrl),
    );
  }
}
