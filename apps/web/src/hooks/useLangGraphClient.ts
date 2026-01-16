import { Client } from "@langchain/langgraph-sdk";
import { useMemo } from "react";
import { useAuth } from "@/contexts/AuthContext";

/**
 * Creates a LangGraph Client with authentication headers.
 * Automatically includes JWT token when Keycloak is enabled.
 * Client is recreated when token changes (e.g., after refresh).
 *
 * @param apiUrl - The LangGraph API URL
 * @returns Object containing the client and auth loading state
 */
export function useLangGraphClient(apiUrl: string): {
  client: Client;
  isAuthLoading: boolean;
} {
  const { token, isLoading } = useAuth();

  const client = useMemo(() => {
    const defaultHeaders = token ? { Authorization: `Bearer ${token}` } : {};

    return new Client({ apiUrl, defaultHeaders });
  }, [apiUrl, token]);

  return { client, isAuthLoading: isLoading };
}
