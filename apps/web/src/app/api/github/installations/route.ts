import { NextRequest, NextResponse } from "next/server";
import { getGitHubToken } from "@/lib/auth";
import { Endpoints } from "@octokit/types";
import { GITHUB_INSTALLATION_ID_COOKIE } from "@openswe/shared/constants";
import { getAppJwt } from "@openswe/shared/github/auth";

type GitHubInstallationsResponse =
  Endpoints["GET /user/installations"]["response"]["data"];

// Check if Keycloak auth is enabled
const isKeycloakEnabled = !!process.env.NEXT_PUBLIC_KEYCLOAK_URL;

/**
 * Fetch installation info using GitHub App credentials
 * Uses GET /app/installations/{installation_id} with App JWT
 */
async function getInstallationViaApp(
  installationId: string,
): Promise<GitHubInstallationsResponse | null> {
  const appId = process.env.GITHUB_APP_ID;
  const privateKey = process.env.GITHUB_APP_PRIVATE_KEY?.replace(/\\n/g, "\n");

  if (!appId || !privateKey) {
    console.error("GitHub App configuration missing");
    return null;
  }

  try {
    // Create a JWT for the GitHub App
    const appJwt = await getAppJwt(appId, privateKey);

    // Fetch the installation info
    const response = await fetch(
      `https://api.github.com/app/installations/${installationId}`,
      {
        headers: {
          Authorization: `Bearer ${appJwt}`,
          Accept: "application/vnd.github.v3+json",
          "User-Agent": "OpenSWE-Agent",
        },
      },
    );

    if (!response.ok) {
      console.error(
        `Failed to fetch installation: ${response.status} ${response.statusText}`,
      );
      return null;
    }

    const installation = await response.json();

    // Transform to the expected format
    return {
      total_count: 1,
      installations: [installation],
    };
  } catch (error) {
    console.error("Error fetching installation via App:", error);
    return null;
  }
}

/**
 * Fetches all GitHub App installations accessible to the current user
 * Uses the user's access token from GITHUB_TOKEN_COOKIE to call GET /user/installations
 * When Keycloak is enabled, uses the GitHub App API instead
 */
export async function GET(request: NextRequest) {
  try {
    // When Keycloak is enabled, try to get installation info via GitHub App API
    if (isKeycloakEnabled) {
      const installationId = request.cookies.get(
        GITHUB_INSTALLATION_ID_COOKIE,
      )?.value;

      if (installationId) {
        // Use GitHub App API to get installation info
        const data = await getInstallationViaApp(installationId);
        if (data) {
          return NextResponse.json(data);
        }
      }

      // No installation cookie or failed to fetch - return empty
      return NextResponse.json({
        total_count: 0,
        installations: [],
      });
    }

    // Get the user's access token from cookies
    const tokenData = getGitHubToken(request);

    if (!tokenData || !tokenData.access_token) {
      return NextResponse.json(
        {
          error: "GitHub access token not found. Please authenticate first.",
        },
        { status: 401 },
      );
    }

    // Fetch installations from GitHub API
    const response = await fetch("https://api.github.com/user/installations", {
      headers: {
        Authorization: `${tokenData.token_type} ${tokenData.access_token}`,
        Accept: "application/vnd.github.v3+json",
        "User-Agent": "OpenSWE-Agent",
      },
    });

    if (!response.ok) {
      const errorData = await response.json();
      return NextResponse.json(
        {
          error: `Failed to fetch installations: ${JSON.stringify(errorData)}`,
        },
        { status: response.status },
      );
    }

    const data: GitHubInstallationsResponse = await response.json();

    return NextResponse.json(data);
  } catch (error) {
    console.error("Error fetching GitHub installations:", error);
    return NextResponse.json(
      { error: "Failed to fetch installations" },
      { status: 500 },
    );
  }
}
