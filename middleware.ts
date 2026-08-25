/**
 * @title Auth middleware
 * @notice Redirects unauthenticated users to /login for protected app routes.
 * @dev Matcher covers /watches/* and /billing. Public landing and API routes are excluded.
 */
import { NextResponse } from "next/server";
import { middlewareAuth } from "@/lib/auth/edge";

export default middlewareAuth((req) => {
  if (!req.auth) {
    const login = new URL("/login", req.nextUrl.origin);
    login.searchParams.set(
      "callbackUrl",
      `${req.nextUrl.pathname}${req.nextUrl.search}`,
    );
    return NextResponse.redirect(login);
  }
});

export const config = {
  matcher: ["/watches/:path*", "/billing"],
};
