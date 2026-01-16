"use client";

import { getToken } from "./keycloak";

// Check if Keycloak auth is enabled
const isKeycloakEnabled = !!process.env.NEXT_PUBLIC_KEYCLOAK_URL;

/**
 * Get authorization headers for API calls.
 * Returns Keycloak JWT if enabled, otherwise empty object for cookie-based auth.
 */
export function getAuthHeaders(): HeadersInit {
  if (isKeycloakEnabled) {
    const token = getToken();
    if (token) {
      // Debug: check token format
      console.log("[AUTH-FETCH DEBUG] Token length:", token.length);
      console.log("[AUTH-FETCH DEBUG] Token parts:", token.split(".").length);
      if (token.includes(", ") || token.includes("Bearer ")) {
        console.error(
          "[AUTH-FETCH DEBUG] Token appears malformed:",
          token.substring(0, 100),
        );
      }
      return {
        Authorization: `Bearer ${token}`,
      };
    }
  }
  return {};
}

/**
 * Fetch wrapper that automatically includes auth headers.
 */
export async function authFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const authHeaders = getAuthHeaders();

  const mergedInit: RequestInit = {
    ...init,
    headers: {
      ...authHeaders,
      ...init?.headers,
    },
  };

  return fetch(input, mergedInit);
}
