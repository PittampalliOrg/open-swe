import * as jose from "jose";
import https from "https";

// Keycloak configuration from environment variables
const KEYCLOAK_ISSUER =
  process.env.KEYCLOAK_ISSUER ||
  "https://keycloak.cnoe.localtest.me:8443/realms/cnoe";

const KEYCLOAK_JWKS_URL = `${KEYCLOAK_ISSUER}/protocol/openid-connect/certs`;

// Allow self-signed certificates in development
// This is needed for local Keycloak instances with self-signed certs
const ALLOW_INSECURE_TLS =
  process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0" ||
  process.env.KEYCLOAK_INSECURE_TLS === "true";

// Create an https agent that allows self-signed certificates
const insecureAgent = ALLOW_INSECURE_TLS
  ? new https.Agent({ rejectUnauthorized: false })
  : undefined;

// Cache JWKS for performance - avoids fetching on every request
let jwksCache: jose.JWTVerifyGetKey | null = null;

export interface KeycloakUser {
  sub: string; // User ID (unique identifier)
  preferred_username: string; // Username/login
  email?: string;
  groups?: string[];
  name?: string;
}

/**
 * Verify a Keycloak JWT token and extract user information.
 *
 * @param token - The JWT token string (without "Bearer " prefix)
 * @returns The decoded user information from the token
 * @throws If the token is invalid, expired, or doesn't match the expected issuer
 */
export async function verifyKeycloakToken(
  token: string,
): Promise<KeycloakUser> {
  // Initialize JWKS cache if not already done
  if (!jwksCache) {
    // Pass the insecure agent for self-signed certificate support
    jwksCache = jose.createRemoteJWKSet(new URL(KEYCLOAK_JWKS_URL), {
      agent: insecureAgent,
    });
  }

  const { payload } = await jose.jwtVerify(token, jwksCache, {
    issuer: KEYCLOAK_ISSUER,
    // Note: audience validation is optional for public clients
    // If needed, uncomment: audience: "open-swe",
  });

  // Validate required claims
  if (!payload.sub) {
    throw new Error("Token missing required 'sub' claim");
  }
  if (!payload.preferred_username) {
    throw new Error("Token missing required 'preferred_username' claim");
  }

  return {
    sub: payload.sub as string,
    preferred_username: payload.preferred_username as string,
    email: payload.email as string | undefined,
    groups: payload.groups as string[] | undefined,
    name: payload.name as string | undefined,
  };
}

/**
 * Clear the JWKS cache. Useful for testing or when keys are rotated.
 */
export function clearJwksCache(): void {
  jwksCache = null;
}
