import { getInstallationToken } from "@openswe/shared/github/auth";
import { App } from "@octokit/app";
import { GITHUB_TOKEN_COOKIE } from "@openswe/shared/constants";
import { encryptSecret } from "@openswe/shared/crypto";
import { NextRequest } from "next/server";

export function getGitHubAccessTokenOrThrow(
  req: NextRequest,
  encryptionKey: string,
): string {
  const token = req.cookies.get(GITHUB_TOKEN_COOKIE)?.value ?? "";

  if (!token) {
    throw new Error(
      "No GitHub access token found. User must authenticate first.",
    );
  }

  return encryptSecret(token, encryptionKey);
}

/**
 * Get the raw (unencrypted) GitHub access token from the request.
 */
export function getRawGitHubAccessToken(req: NextRequest): string {
  return req.cookies.get(GITHUB_TOKEN_COOKIE)?.value ?? "";
}

/**
 * Get the GitHub user login from the access token.
 * Uses fetch directly instead of Octokit for Edge runtime compatibility.
 */
export async function getGitHubUserLogin(req: NextRequest): Promise<string> {
  const token = getRawGitHubAccessToken(req);
  console.log(
    "[DEBUG] getGitHubUserLogin - token exists:",
    !!token,
    "token length:",
    token?.length ?? 0,
  );
  if (!token) {
    console.log(
      "[DEBUG] getGitHubUserLogin - No token found, returning empty string",
    );
    return "";
  }

  try {
    // Use fetch directly for Edge runtime compatibility (Octokit doesn't work in Edge)
    const response = await fetch("https://api.github.com/user", {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github.v3+json",
        "User-Agent": "open-swe-web",
      },
    });

    console.log(
      "[DEBUG] getGitHubUserLogin - GitHub API response status:",
      response.status,
    );
    if (!response.ok) {
      console.error("GitHub API error:", response.status, response.statusText);
      return "";
    }

    const user = await response.json();
    console.log("[DEBUG] getGitHubUserLogin - user login:", user?.login);
    return user?.login ?? "";
  } catch (error) {
    console.error("Failed to get GitHub user login:", error);
    return "";
  }
}

export async function getGitHubInstallationTokenOrThrow(
  installationIdCookie: string,
  encryptionKey: string,
): Promise<string> {
  const appId = process.env.GITHUB_APP_ID;
  const privateAppKey = process.env.GITHUB_APP_PRIVATE_KEY;

  if (!appId || !privateAppKey) {
    throw new Error("GitHub App ID or Private App Key is not configured.");
  }

  const token = await getInstallationToken(
    installationIdCookie,
    appId,
    privateAppKey,
  );
  return encryptSecret(token, encryptionKey);
}

async function getInstallationName(installationId: string) {
  if (!process.env.GITHUB_APP_ID || !process.env.GITHUB_APP_PRIVATE_KEY) {
    throw new Error("GitHub App ID or Private App Key is not configured.");
  }
  const app = new App({
    appId: process.env.GITHUB_APP_ID,
    privateKey: process.env.GITHUB_APP_PRIVATE_KEY,
  });

  // Get installation details
  const { data } = await app.octokit.request(
    "GET /app/installations/{installation_id}",
    {
      installation_id: Number(installationId),
    },
  );

  const installationName =
    data.account && "name" in data.account
      ? data.account.name
      : data.account?.login;

  return installationName ?? "";
}

export async function getInstallationNameFromReq(
  req: Request,
  installationId: string,
): Promise<string> {
  try {
    const reqCopy = req.clone();
    const requestJson = await reqCopy.json();
    const installationName = requestJson?.input?.targetRepository?.owner;
    if (installationName) {
      return installationName;
    }
  } catch {
    // no-op
  }

  try {
    return await getInstallationName(installationId);
  } catch (error) {
    console.error("Failed to get installation name:", error);
    return "";
  }
}

/**
 * Get installation name from an already-parsed body object.
 * Use this when the request body has already been consumed (e.g., in bodyParameters).
 */
export async function getInstallationNameFromBody(
  body: Record<string, unknown>,
  installationId: string,
): Promise<string> {
  // Try to get from body first
  const input = body?.input as Record<string, unknown> | undefined;
  const targetRepo = input?.targetRepository as
    | Record<string, unknown>
    | undefined;
  const owner = targetRepo?.owner;
  if (typeof owner === "string" && owner) {
    return owner;
  }

  // Fall back to GitHub API
  try {
    return await getInstallationName(installationId);
  } catch (error) {
    console.error("Failed to get installation name:", error);
    return "";
  }
}
