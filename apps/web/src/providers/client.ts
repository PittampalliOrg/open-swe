import { Client } from "@langchain/langgraph-sdk";
import { getAuthHeaders } from "@/lib/auth-fetch";

/**
 * Creates a LangGraph client with authentication headers.
 * When Keycloak is enabled, automatically includes the JWT token.
 * Otherwise, relies on cookie-based auth handled by the API passthrough.
 *
 * @param apiUrl - The API URL
 * @param token - Optional JWT token to use instead of reading from Keycloak singleton
 */
export function createClient(apiUrl: string, token?: string) {
  // If token is provided directly, use it; otherwise read from Keycloak singleton
  const authHeaders = token
    ? { Authorization: `Bearer ${token}` }
    : getAuthHeaders();

  return new Client({
    apiUrl,
    defaultHeaders: authHeaders as Record<string, string>,
  });
}
