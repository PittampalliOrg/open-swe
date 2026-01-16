import { NextRequest, NextResponse } from "next/server";
import {
  GITHUB_TOKEN_COOKIE,
  GITHUB_INSTALLATION_ID_COOKIE,
} from "@openswe/shared/constants";
import { isKeycloakEnabled } from "@openswe/shared/auth-config";
import { verifyGithubUser } from "@openswe/shared/github/verify-user";

export async function middleware(request: NextRequest) {
  // When Keycloak is enabled, skip middleware auth checks
  // Keycloak auth is handled client-side by keycloak-js
  if (isKeycloakEnabled()) {
    return NextResponse.next();
  }

  // GitHub OAuth flow (legacy) - uses cookies
  const token = request.cookies.get(GITHUB_TOKEN_COOKIE)?.value;
  const installationId = request.cookies.get(
    GITHUB_INSTALLATION_ID_COOKIE,
  )?.value;
  const user = token && installationId ? await verifyGithubUser(token) : null;

  if (request.nextUrl.pathname === "/") {
    if (user) {
      const url = request.nextUrl.clone();
      url.pathname = "/chat";
      return NextResponse.redirect(url);
    }
  }

  if (request.nextUrl.pathname.startsWith("/chat")) {
    if (!user) {
      const url = request.nextUrl.clone();
      url.pathname = "/";
      return NextResponse.redirect(url);
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/", "/chat/:path*"],
};
