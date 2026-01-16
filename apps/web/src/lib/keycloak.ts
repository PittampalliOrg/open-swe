import Keycloak from "keycloak-js";

// Keycloak configuration from environment variables
const keycloakConfig = {
  url:
    process.env.NEXT_PUBLIC_KEYCLOAK_URL ||
    "https://keycloak.cnoe.localtest.me:8443",
  realm: process.env.NEXT_PUBLIC_KEYCLOAK_REALM || "cnoe",
  clientId: process.env.NEXT_PUBLIC_KEYCLOAK_CLIENT_ID || "open-swe",
};

// Singleton instance
let keycloakInstance: Keycloak | null = null;

// Callback for token refresh notifications
let tokenRefreshCallback: ((token: string) => void) | null = null;

/**
 * Register a callback to be notified when the token is refreshed.
 * This allows React state to stay in sync with the Keycloak token.
 */
export function onTokenRefresh(callback: (token: string) => void): () => void {
  tokenRefreshCallback = callback;
  // Return cleanup function
  return () => {
    tokenRefreshCallback = null;
  };
}

/**
 * Get or create the Keycloak instance.
 * Must be called client-side only.
 */
export function getKeycloak(): Keycloak {
  if (typeof window === "undefined") {
    throw new Error("Keycloak can only be initialized on the client side");
  }

  if (!keycloakInstance) {
    keycloakInstance = new Keycloak(keycloakConfig);
  }
  return keycloakInstance;
}

/**
 * Initialize Keycloak and check for existing SSO session.
 *
 * @returns true if user is authenticated, false otherwise
 */
export async function initKeycloak(): Promise<boolean> {
  const keycloak = getKeycloak();

  try {
    const authenticated = await keycloak.init({
      onLoad: "login-required", // Force login if not authenticated
      pkceMethod: "S256",
      checkLoginIframe: false, // Disable iframe check for better compatibility
    });

    // Set up automatic token refresh
    if (authenticated) {
      setupTokenRefresh(keycloak);
    }

    return authenticated;
  } catch (error) {
    console.error("Keycloak initialization failed:", error);
    return false;
  }
}

/**
 * Set up automatic token refresh before expiry.
 */
function setupTokenRefresh(keycloak: Keycloak): void {
  // Refresh token when it's about to expire (30 seconds before)
  setInterval(async () => {
    if (keycloak.token) {
      try {
        const refreshed = await keycloak.updateToken(30);
        if (refreshed && keycloak.token) {
          // Notify subscribers (e.g., AuthContext) of the new token
          if (tokenRefreshCallback) {
            tokenRefreshCallback(keycloak.token);
          }
        }
      } catch (error) {
        console.error("Token refresh failed:", error);
        // Token refresh failed, user needs to re-login
        keycloak.login();
      }
    }
  }, 10000); // Check every 10 seconds
}

/**
 * Get the current access token.
 */
export function getToken(): string | undefined {
  return keycloakInstance?.token;
}

/**
 * Get the parsed token (contains user claims).
 */
export function getTokenParsed(): Keycloak.KeycloakTokenParsed | undefined {
  return keycloakInstance?.tokenParsed;
}

/**
 * Check if user is authenticated.
 */
export function isAuthenticated(): boolean {
  return keycloakInstance?.authenticated ?? false;
}

/**
 * Redirect to Keycloak login page.
 */
export function login(): void {
  getKeycloak().login();
}

/**
 * Logout and redirect to Keycloak logout page.
 */
export function logout(): void {
  getKeycloak().logout({
    redirectUri: window.location.origin,
  });
}

/**
 * Get user information from the token.
 */
export function getUserInfo(): {
  username: string;
  email?: string;
  name?: string;
} | null {
  const tokenParsed = getTokenParsed();
  if (!tokenParsed) return null;

  return {
    username: tokenParsed.preferred_username || "",
    email: tokenParsed.email,
    name: tokenParsed.name,
  };
}
