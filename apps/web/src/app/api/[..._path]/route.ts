import { initApiPassthrough } from "langgraph-nextjs-api-passthrough";
import {
  GITHUB_TOKEN_COOKIE,
  GITHUB_INSTALLATION_ID_COOKIE,
  GITHUB_INSTALLATION_TOKEN_COOKIE,
  GITHUB_INSTALLATION_NAME,
  GITHUB_INSTALLATION_ID,
  LOCAL_MODE_HEADER,
  GITHUB_USER_ID_HEADER,
  GITHUB_USER_LOGIN_HEADER,
} from "@openswe/shared/constants";
import {
  isKeycloakEnabled,
  isLocalModeEnabled,
} from "@openswe/shared/auth-config";
import {
  getGitHubInstallationTokenOrThrow,
  getInstallationNameFromReq,
} from "./utils";
import { encryptSecret } from "@openswe/shared/crypto";

// Cache for user info to avoid repeated API calls (for GitHub auth)
const userInfoCache = new Map<
  string,
  { login: string; id: number; expiresAt: number }
>();

async function getGitHubUserInfo(
  accessToken: string,
): Promise<{ login: string; id: number } | null> {
  const cached = userInfoCache.get(accessToken);
  if (cached && cached.expiresAt > Date.now()) {
    return { login: cached.login, id: cached.id };
  }

  try {
    const response = await fetch("https://api.github.com/user", {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/vnd.github.v3+json",
      },
    });

    if (!response.ok) return null;

    const user = await response.json();
    userInfoCache.set(accessToken, {
      login: user.login,
      id: user.id,
      expiresAt: Date.now() + 5 * 60 * 1000,
    });

    return { login: user.login, id: user.id };
  } catch {
    return null;
  }
}

// Helper to get cookies from request
function getCookies(req: Request): Map<string, string> {
  const cookies = new Map<string, string>();
  const cookieHeader = req.headers.get("cookie");
  if (cookieHeader) {
    cookieHeader.split(";").forEach((cookie) => {
      const [name, ...rest] = cookie.trim().split("=");
      if (name && rest.length > 0) {
        cookies.set(name, rest.join("="));
      }
    });
  }
  return cookies;
}

// Helper to get GitHub config for request body (legacy auth)
async function getGitHubConfigForBody(
  req: Request,
): Promise<Record<string, string> | null> {
  const encryptionKey = process.env.SECRETS_ENCRYPTION_KEY;
  if (!encryptionKey) return null;

  const cookies = getCookies(req);
  const installationIdCookie = cookies.get(GITHUB_INSTALLATION_ID_COOKIE);
  if (!installationIdCookie) return null;

  try {
    const rawAccessToken = cookies.get(GITHUB_TOKEN_COOKIE);

    const [installationToken, installationName, accessToken, userInfo] =
      await Promise.all([
        getGitHubInstallationTokenOrThrow(installationIdCookie, encryptionKey),
        getInstallationNameFromReq(
          new Request(req.url, { headers: req.headers }),
          installationIdCookie,
        ),
        rawAccessToken
          ? encryptSecret(rawAccessToken, encryptionKey)
          : Promise.resolve(""),
        rawAccessToken
          ? getGitHubUserInfo(rawAccessToken)
          : Promise.resolve(null),
      ]);

    const config: Record<string, string> = {
      [GITHUB_TOKEN_COOKIE]: accessToken,
      [GITHUB_INSTALLATION_TOKEN_COOKIE]: installationToken,
      [GITHUB_INSTALLATION_NAME]: installationName,
      [GITHUB_INSTALLATION_ID]: installationIdCookie,
    };

    if (userInfo) {
      config[GITHUB_USER_LOGIN_HEADER] = userInfo.login;
      config[GITHUB_USER_ID_HEADER] = String(userInfo.id);
    }

    return config;
  } catch {
    return null;
  }
}

// This file acts as a proxy for requests to the LangGraph server.
// It supports multiple auth methods:
// 1. Keycloak OIDC (preferred) - forwards Authorization: Bearer <JWT>
// 2. GitHub App OAuth (legacy) - extracts tokens from cookies
// 3. Local mode - bypasses auth entirely for development

export const { GET, POST, PUT, PATCH, DELETE, OPTIONS, runtime } =
  initApiPassthrough({
    apiUrl: process.env.LANGGRAPH_API_URL ?? "http://localhost:2024",
    runtime: "nodejs",
    disableWarningLog: true,

    headers: async (req): Promise<Record<string, string>> => {
      const authHeader = req.headers.get("authorization");

      // 1. Local mode - bypass all auth
      if (isLocalModeEnabled()) {
        return { [LOCAL_MODE_HEADER]: "true" };
      }

      // 2. Keycloak OIDC - explicitly forward the Authorization header
      //    IMPORTANT: Use lowercase 'authorization' to overwrite the original header
      //    that the passthrough library copies (it preserves original case from request).
      //    Using uppercase 'Authorization' would result in BOTH being sent (case-sensitive keys).
      if (isKeycloakEnabled() && authHeader) {
        // Extract just the first token if somehow duplicated
        const match = authHeader.match(/^Bearer\s+([^\s,]+)/);
        if (match) {
          return { authorization: `Bearer ${match[1]}` };
        }
      }

      // 3. Legacy GitHub auth - headers handled in bodyParameters
      return {};
    },

    bodyParameters: async (req, body) => {
      const encryptionKey = process.env.SECRETS_ENCRYPTION_KEY;

      // Ensure body.config.configurable exists
      if (!body.config) body.config = {};
      if (!body.config.configurable) body.config.configurable = {};

      // Handle local mode
      if (isLocalModeEnabled()) {
        body.config.configurable[LOCAL_MODE_HEADER] = "true";
        return body;
      }

      // Always try to add GitHub config (installation ID, tokens) to the body.
      // Even when using Keycloak for user authentication, the agent still needs
      // GitHub tokens to clone and work with repositories.
      // Keycloak handles WHO the user is; GitHub tokens handle REPO access.
      const githubConfig = await getGitHubConfigForBody(req);
      if (githubConfig) {
        Object.assign(body.config.configurable, githubConfig);
      }

      // Handle API keys encryption (common to all auth methods)
      if (body.config.configurable && "apiKeys" in body.config.configurable) {
        if (!encryptionKey) {
          throw new Error(
            "SECRETS_ENCRYPTION_KEY environment variable is required",
          );
        }

        const apiKeys = body.config.configurable.apiKeys;
        const encryptedApiKeys: Record<string, unknown> = {};

        for (const [key, value] of Object.entries(apiKeys)) {
          if (typeof value === "string" && value.trim() !== "") {
            encryptedApiKeys[key] = encryptSecret(value, encryptionKey);
          } else {
            encryptedApiKeys[key] = value;
          }
        }

        body.config.configurable.apiKeys = encryptedApiKeys;
      }

      return body;
    },
  });
