/**
 * Centralized auth mode configuration.
 *
 * This module provides a single source of truth for auth mode detection
 * across both frontend (Next.js) and backend (LangGraph server) code.
 *
 * Environment variables:
 * - Frontend (Next.js): NEXT_PUBLIC_KEYCLOAK_URL
 * - Backend (LangGraph): KEYCLOAK_ISSUER
 * - Both: OPEN_SWE_LOCAL_MODE
 */

/**
 * Check if Keycloak OIDC authentication is enabled.
 *
 * For Next.js apps (both SSR and client), uses NEXT_PUBLIC_KEYCLOAK_URL.
 * For pure Node.js backends (LangGraph server), uses KEYCLOAK_ISSUER.
 *
 * IMPORTANT: We check NEXT_PUBLIC_KEYCLOAK_URL first because it's available
 * on both server and client in Next.js, ensuring consistent hydration.
 * The browser check was causing hydration mismatches since SSR and client
 * would use different environment variables.
 */
export function isKeycloakEnabled(): boolean {
  // Check NEXT_PUBLIC_KEYCLOAK_URL first - available in Next.js on both SSR and client
  // This ensures consistent behavior and prevents hydration mismatches
  if (process.env.NEXT_PUBLIC_KEYCLOAK_URL) {
    return true;
  }
  // Fall back to KEYCLOAK_ISSUER for pure Node.js backends (LangGraph server)
  return !!process.env.KEYCLOAK_ISSUER;
}

/**
 * Check if local development mode is enabled.
 * When enabled, authentication is bypassed entirely.
 */
export function isLocalModeEnabled(): boolean {
  return process.env.OPEN_SWE_LOCAL_MODE === "true";
}

/**
 * Auth mode utilities bundled for convenience.
 */
export const AUTH_MODE = {
  isKeycloakEnabled,
  isLocalModeEnabled,
} as const;
