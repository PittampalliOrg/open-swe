import { NextRequest } from "next/server";

const getOriginFromUrl = (rawUrl: string | undefined): string | null => {
  if (!rawUrl) {
    return null;
  }

  try {
    return new URL(rawUrl).origin;
  } catch {
    return null;
  }
};

export const getPublicBaseUrl = (request: NextRequest): string => {
  const apiUrlOrigin = getOriginFromUrl(process.env.NEXT_PUBLIC_API_URL);
  if (apiUrlOrigin) {
    return apiUrlOrigin;
  }

  const redirectOrigin = getOriginFromUrl(process.env.GITHUB_APP_REDIRECT_URI);
  if (redirectOrigin) {
    return redirectOrigin;
  }

  const forwardedHost = request.headers.get("x-forwarded-host");
  if (forwardedHost) {
    const forwardedProto =
      request.headers.get("x-forwarded-proto") ??
      request.nextUrl.protocol.replace(":", "");
    return `${forwardedProto}://${forwardedHost}`;
  }

  return request.nextUrl.origin;
};
