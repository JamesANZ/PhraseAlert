/**
 * @title GET /api/twitter/connect
 * @notice Starts an X (Twitter) OAuth 2.0 PKCE flow to link an X account to the signed-in user.
 */
import crypto from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getPublicAppUrl } from "@/lib/billing/stripe";

export const TWITTER_OAUTH_COOKIE = "pa_twitter_oauth";

function base64Url(buf: Buffer): string {
  return buf
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

export async function GET(request: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.redirect(
      new URL("/login?callbackUrl=/billing", getPublicAppUrl()),
    );
  }

  const clientId = process.env.TWITTER_CLIENT_ID;
  const clientSecret = process.env.TWITTER_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return NextResponse.redirect(
      new URL("/billing?twitter_error=unconfigured", getPublicAppUrl()),
    );
  }

  const reqUrl = new URL(request.url);
  const returnTo = reqUrl.searchParams.get("returnTo")?.startsWith("/")
    ? reqUrl.searchParams.get("returnTo")!
    : "/billing";

  const state = base64Url(crypto.randomBytes(24));
  const codeVerifier = base64Url(crypto.randomBytes(32));
  const codeChallenge = base64Url(
    crypto.createHash("sha256").update(codeVerifier).digest(),
  );

  const redirectUri = `${getPublicAppUrl()}/api/twitter/connect/callback`;

  const cookieStore = await cookies();
  cookieStore.set(
    TWITTER_OAUTH_COOKIE,
    JSON.stringify({
      state,
      codeVerifier,
      userId: session.user.id,
      returnTo,
    }),
    {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 600,
    },
  );

  const authorizeUrl = new URL("https://twitter.com/i/oauth2/authorize");
  authorizeUrl.searchParams.set("response_type", "code");
  authorizeUrl.searchParams.set("client_id", clientId);
  authorizeUrl.searchParams.set("redirect_uri", redirectUri);
  authorizeUrl.searchParams.set(
    "scope",
    "tweet.read users.read offline.access",
  );
  authorizeUrl.searchParams.set("state", state);
  authorizeUrl.searchParams.set("code_challenge", codeChallenge);
  authorizeUrl.searchParams.set("code_challenge_method", "S256");

  return NextResponse.redirect(authorizeUrl.toString());
}
