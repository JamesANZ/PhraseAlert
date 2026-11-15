/**
 * @title GET /api/twitter/connect/callback
 * @notice Completes the X OAuth 2.0 PKCE flow and merges any shadow alerts into the signed-in user.
 */
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getPublicAppUrl } from "@/lib/billing/stripe";
import { initDb } from "@/lib/db";
import { mergeTwitterIntoUser } from "@/lib/twitter/users";
import { TWITTER_OAUTH_COOKIE } from "../route";

export async function GET(request: Request) {
  const appUrl = getPublicAppUrl();
  const reqUrl = new URL(request.url);
  const code = reqUrl.searchParams.get("code");
  const state = reqUrl.searchParams.get("state");
  const error = reqUrl.searchParams.get("error");

  const cookieStore = await cookies();
  const rawCookie = cookieStore.get(TWITTER_OAUTH_COOKIE)?.value;
  cookieStore.delete(TWITTER_OAUTH_COOKIE);

  if (error || !code || !state || !rawCookie) {
    return NextResponse.redirect(
      new URL("/billing?twitter_error=cancelled", appUrl),
    );
  }

  let saved: {
    state: string;
    codeVerifier: string;
    userId: string;
    returnTo?: string;
  };
  try {
    saved = JSON.parse(rawCookie);
  } catch {
    return NextResponse.redirect(
      new URL("/billing?twitter_error=invalid_state", appUrl),
    );
  }

  const session = await auth();
  const userId = session?.user?.id ?? saved.userId;
  if (!userId || saved.state !== state) {
    return NextResponse.redirect(
      new URL("/billing?twitter_error=invalid_state", appUrl),
    );
  }

  const clientId = process.env.TWITTER_CLIENT_ID;
  const clientSecret = process.env.TWITTER_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return NextResponse.redirect(
      new URL("/billing?twitter_error=unconfigured", appUrl),
    );
  }

  const redirectUri = `${appUrl}/api/twitter/connect/callback`;
  const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString(
    "base64",
  );

  try {
    const tokenRes = await fetch("https://api.twitter.com/2/oauth2/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${basicAuth}`,
      },
      body: new URLSearchParams({
        code,
        grant_type: "authorization_code",
        client_id: clientId,
        redirect_uri: redirectUri,
        code_verifier: saved.codeVerifier,
      }),
    });

    if (!tokenRes.ok) {
      return NextResponse.redirect(
        new URL("/billing?twitter_error=token_exchange_failed", appUrl),
      );
    }

    const tokenJson = (await tokenRes.json()) as { access_token?: string };
    if (!tokenJson.access_token) {
      return NextResponse.redirect(
        new URL("/billing?twitter_error=token_exchange_failed", appUrl),
      );
    }

    const meRes = await fetch("https://api.twitter.com/2/users/me", {
      headers: {
        Authorization: `Bearer ${tokenJson.access_token}`,
      },
    });

    if (!meRes.ok) {
      return NextResponse.redirect(
        new URL("/billing?twitter_error=profile_failed", appUrl),
      );
    }

    const meJson = (await meRes.json()) as {
      data?: { id?: string; username?: string };
    };
    const twitterId = meJson.data?.id;
    const twitterHandle = meJson.data?.username;
    if (!twitterId || !twitterHandle) {
      return NextResponse.redirect(
        new URL("/billing?twitter_error=profile_failed", appUrl),
      );
    }

    await initDb();
    const merged = await mergeTwitterIntoUser({
      targetUserId: userId,
      twitterId,
      twitterHandle,
    });

    const baseReturn = saved.returnTo?.startsWith("/")
      ? saved.returnTo
      : "/billing";
    const dest = new URL(baseReturn, appUrl);
    dest.searchParams.set("twitter", "linked");
    dest.searchParams.set("synced", String(merged.movedWatches));
    return NextResponse.redirect(dest);
  } catch (err) {
    const msg =
      err instanceof Error && err.message.includes("already linked")
        ? "already_linked"
        : "link_failed";
    return NextResponse.redirect(
      new URL(`/billing?twitter_error=${msg}`, appUrl),
    );
  }
}
