/**
 * @title GET /api/reddit/connect
 * @notice Starts a Reddit OAuth flow (scope `identity`) to link Reddit to the signed-in user.
 * @dev Separate from the bot refresh token. `redirect_uri` uses the request origin so www and apex match.
 */
import crypto from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";

export const REDDIT_OAUTH_COOKIE = "pa_reddit_oauth";

function base64Url(buf: Buffer): string {
  return buf
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

export async function GET(request: Request) {
  const reqUrl = new URL(request.url);
  const origin = reqUrl.origin;
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.redirect(
      new URL("/login?callbackUrl=/billing", origin),
    );
  }

  const clientId = process.env.REDDIT_CLIENT_ID;
  const clientSecret = process.env.REDDIT_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return NextResponse.redirect(
      new URL("/billing?reddit_error=unconfigured", origin),
    );
  }

  const returnTo = reqUrl.searchParams.get("returnTo")?.startsWith("/")
    ? reqUrl.searchParams.get("returnTo")!
    : "/billing";

  const state = base64Url(crypto.randomBytes(24));

  const redirectUri = `${origin}/api/reddit/connect/callback`;

  const cookieStore = await cookies();
  cookieStore.set(
    REDDIT_OAUTH_COOKIE,
    JSON.stringify({
      state,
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

  const authorizeUrl = new URL("https://www.reddit.com/api/v1/authorize");
  authorizeUrl.searchParams.set("response_type", "code");
  authorizeUrl.searchParams.set("client_id", clientId);
  authorizeUrl.searchParams.set("redirect_uri", redirectUri);
  authorizeUrl.searchParams.set("scope", "identity");
  authorizeUrl.searchParams.set("state", state);
  authorizeUrl.searchParams.set("duration", "temporary");

  return NextResponse.redirect(authorizeUrl.toString());
}
