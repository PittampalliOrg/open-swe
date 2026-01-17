import { initApiPassthrough } from "langgraph-nextjs-api-passthrough";
import {
  GITHUB_TOKEN_COOKIE,
  GITHUB_INSTALLATION_ID_COOKIE,
  GITHUB_INSTALLATION_TOKEN_COOKIE,
  GITHUB_INSTALLATION_NAME,
  GITHUB_INSTALLATION_ID,
  GITHUB_USER_LOGIN_HEADER,
} from "@openswe/shared/constants";
import {
  getGitHubInstallationTokenOrThrow,
  getInstallationNameFromReq,
  getInstallationNameFromBody,
  getGitHubAccessTokenOrThrow,
  getGitHubUserLogin,
} from "./utils";
import { encryptSecret } from "@openswe/shared/crypto";

// This file acts as a proxy for requests to your LangGraph server.
// Read the [Going to Production](https://github.com/langchain-ai/agent-chat-ui?tab=readme-ov-file#going-to-production) section for more information.

export const { GET, POST, PUT, PATCH, DELETE, OPTIONS, runtime } =
  initApiPassthrough({
    apiUrl: process.env.LANGGRAPH_API_URL ?? "http://localhost:2024",
    runtime: "nodejs", // Changed from "edge" for self-hosted Kubernetes compatibility
    disableWarningLog: true,
    bodyParameters: async (req, body) => {
      const encryptionKey = process.env.SECRETS_ENCRYPTION_KEY;
      if (!encryptionKey) {
        throw new Error(
          "SECRETS_ENCRYPTION_KEY environment variable is required",
        );
      }

      console.log(
        "[DEBUG] bodyParameters - incoming body keys:",
        Object.keys(body || {}),
      );
      console.log(
        "[DEBUG] bodyParameters - body.config exists:",
        !!body?.config,
      );

      // Ensure body.config.configurable exists
      if (!body.config) {
        body.config = {};
      }
      if (!body.config.configurable) {
        body.config.configurable = {};
      }

      // Existing API key encryption logic
      if ("apiKeys" in body.config.configurable) {
        const apiKeys = body.config.configurable.apiKeys;
        const encryptedApiKeys: Record<string, unknown> = {};

        // Encrypt each field in the apiKeys object
        for (const [key, value] of Object.entries(apiKeys)) {
          if (typeof value === "string" && value.trim() !== "") {
            encryptedApiKeys[key] = encryptSecret(value, encryptionKey);
          } else {
            encryptedApiKeys[key] = value;
          }
        }

        // Update the body with encrypted apiKeys
        body.config.configurable.apiKeys = encryptedApiKeys;
      }

      // Inject GitHub headers into config.configurable
      // This bypasses the broken configurable_headers mechanism in langgraph.json
      const installationIdCookie = req.cookies.get(
        GITHUB_INSTALLATION_ID_COOKIE,
      )?.value;

      if (!installationIdCookie) {
        return body; // Skip injection, let auth handle validation
      }

      try {
        const [installationToken, installationName, userLogin] =
          await Promise.all([
            getGitHubInstallationTokenOrThrow(
              installationIdCookie,
              encryptionKey,
            ),
            getInstallationNameFromBody(body, installationIdCookie),
            getGitHubUserLogin(req),
          ]);

        body.config.configurable[GITHUB_TOKEN_COOKIE] =
          getGitHubAccessTokenOrThrow(req, encryptionKey);
        body.config.configurable[GITHUB_INSTALLATION_TOKEN_COOKIE] =
          installationToken;
        body.config.configurable[GITHUB_INSTALLATION_NAME] = installationName;
        body.config.configurable[GITHUB_INSTALLATION_ID] = installationIdCookie;
        body.config.configurable[GITHUB_USER_LOGIN_HEADER] = userLogin;
        // Set langgraph_auth_user for model-manager compatibility (normally set by auth middleware)
        body.config.configurable.langgraph_auth_user = {
          identity: userLogin,
          display_name: userLogin,
          is_authenticated: true,
        };
        console.log(
          "[DEBUG] bodyParameters - set langgraph_auth_user.display_name:",
          userLogin,
        );
      } catch (error) {
        console.warn(
          "Failed to inject GitHub tokens into configurable:",
          error,
        );
      }

      console.log(
        "[DEBUG] bodyParameters - final body.config.configurable.langgraph_auth_user:",
        JSON.stringify(body.config.configurable.langgraph_auth_user),
      );
      return body;
    },
    headers: async (req) => {
      const encryptionKey = process.env.SECRETS_ENCRYPTION_KEY;
      if (!encryptionKey) {
        throw new Error(
          "SECRETS_ENCRYPTION_KEY environment variable is required",
        );
      }
      const installationIdCookie = req.cookies.get(
        GITHUB_INSTALLATION_ID_COOKIE,
      )?.value;

      if (!installationIdCookie) {
        throw new Error(
          "No GitHub installation ID found. GitHub App must be installed first.",
        );
      }
      const [installationToken, installationName] = await Promise.all([
        getGitHubInstallationTokenOrThrow(installationIdCookie, encryptionKey),
        getInstallationNameFromReq(req.clone(), installationIdCookie),
      ]);

      return {
        [GITHUB_TOKEN_COOKIE]: getGitHubAccessTokenOrThrow(req, encryptionKey),
        [GITHUB_INSTALLATION_TOKEN_COOKIE]: installationToken,
        [GITHUB_INSTALLATION_NAME]: installationName,
        [GITHUB_INSTALLATION_ID]: installationIdCookie,
      };
    },
  });
