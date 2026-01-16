import { GraphConfig } from "@openswe/shared/open-swe/types";
import {
  GITHUB_INSTALLATION_TOKEN_COOKIE,
  GITHUB_TOKEN_COOKIE,
  GITHUB_USER_ID_HEADER,
  GITHUB_USER_LOGIN_HEADER,
  GITHUB_INSTALLATION_NAME,
  GITHUB_PAT,
  GITHUB_INSTALLATION_ID,
  KEYCLOAK_AUTH_TOKEN,
} from "@openswe/shared/constants";

// Type for LangGraph auth user injected at runtime
interface LangGraphAuthUser {
  identity: string;
  is_authenticated?: boolean;
  display_name?: string;
  metadata?: {
    installation_name?: string;
    auth_token?: string;
  };
  permissions?: string[];
}

/**
 * Get default headers for internal API calls (start-planner, start-programmer, etc.)
 * Supports both GitHub OAuth mode and Keycloak OIDC mode.
 */
export function getDefaultHeaders(config: GraphConfig): Record<string, string> {
  // Check if this is a Keycloak-authenticated request
  // The auth user metadata contains the auth mode and token
  // Note: langgraph_auth_user is injected by LangGraph SDK at runtime, not in our type definitions
  const configurable = config.configurable as typeof config.configurable & {
    langgraph_auth_user?: LangGraphAuthUser;
  };
  const authUser = configurable?.langgraph_auth_user;

  // Keycloak OIDC mode - use the stored JWT for internal API calls
  if (authUser?.metadata?.installation_name === "keycloak-oidc") {
    const authToken = authUser.metadata.auth_token;
    if (!authToken) {
      throw new Error("Keycloak auth token not found in user metadata");
    }

    // Get installation token for GitHub API calls (if available)
    const githubInstallationTokenCookie =
      config.configurable?.[GITHUB_INSTALLATION_TOKEN_COOKIE] ?? "";
    const githubInstallationName =
      config.configurable?.[GITHUB_INSTALLATION_NAME] ?? "";
    const githubInstallationId =
      config.configurable?.[GITHUB_INSTALLATION_ID] ?? "";

    return {
      // Keycloak JWT for API authentication
      Authorization: `Bearer ${authToken}`,
      [KEYCLOAK_AUTH_TOKEN]: authToken,
      // GitHub installation headers (for GitHub API calls within the graph)
      ...(githubInstallationTokenCookie && {
        [GITHUB_INSTALLATION_TOKEN_COOKIE]: githubInstallationTokenCookie,
      }),
      ...(githubInstallationName && {
        [GITHUB_INSTALLATION_NAME]: githubInstallationName,
      }),
      ...(githubInstallationId && {
        [GITHUB_INSTALLATION_ID]: githubInstallationId,
      }),
    };
  }

  // GitHub PAT mode (for evals, etc.)
  const githubPat = config.configurable?.[GITHUB_PAT];
  const isProd = process.env.NODE_ENV === "production";
  if (githubPat && !isProd) {
    return {
      [GITHUB_PAT]: githubPat,
    };
  }

  // GitHub OAuth mode - require installation token and user headers
  const githubInstallationTokenCookie =
    config.configurable?.[GITHUB_INSTALLATION_TOKEN_COOKIE];
  const githubInstallationName =
    config.configurable?.[GITHUB_INSTALLATION_NAME];
  const githubInstallationId = config.configurable?.[GITHUB_INSTALLATION_ID];

  if (
    !githubInstallationTokenCookie ||
    !githubInstallationName ||
    !githubInstallationId
  ) {
    throw new Error("Missing required headers");
  }

  const githubTokenCookie = config.configurable?.[GITHUB_TOKEN_COOKIE] ?? "";
  const githubUserIdHeader = config.configurable?.[GITHUB_USER_ID_HEADER] ?? "";
  const githubUserLoginHeader =
    config.configurable?.[GITHUB_USER_LOGIN_HEADER] ?? "";

  return {
    // Required headers
    [GITHUB_INSTALLATION_TOKEN_COOKIE]: githubInstallationTokenCookie,
    [GITHUB_INSTALLATION_NAME]: githubInstallationName,
    [GITHUB_INSTALLATION_ID]: githubInstallationId,

    // Optional headers
    [GITHUB_TOKEN_COOKIE]: githubTokenCookie,
    [GITHUB_USER_ID_HEADER]: githubUserIdHeader,
    [GITHUB_USER_LOGIN_HEADER]: githubUserLoginHeader,
  };
}
