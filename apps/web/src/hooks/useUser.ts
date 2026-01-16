"use client";

import useSWR from "swr";
import { useAuth } from "@/contexts/AuthContext";

interface UserData {
  login: string;
  avatar_url: string | null;
  html_url: string | null;
  name: string | null;
  email: string | null;
}

interface UserResponse {
  user: UserData;
}

interface UseUserResult {
  user: UserData | null;
  isLoading: boolean;
  error: Error | null;
  isAuthenticated: boolean;
  mutate: () => void;
}

// Check if Keycloak auth is enabled (client-side check)
const isKeycloakEnabled =
  typeof window !== "undefined" && !!process.env.NEXT_PUBLIC_KEYCLOAK_URL;

async function fetchGitHubUser(): Promise<UserData> {
  const response = await fetch("/api/auth/user");
  if (!response.ok) {
    throw new Error("Failed to fetch user data");
  }
  const data: UserResponse = await response.json();
  return data.user;
}

/**
 * Hook to get the current user.
 * Supports both Keycloak OIDC and legacy GitHub OAuth.
 */
export function useUser(): UseUserResult {
  // Always call useAuth - it returns a default "not authenticated" state
  // when used outside AuthProvider (when Keycloak is not enabled)
  const keycloakAuth = useAuth();

  // Use SWR for GitHub auth (only when Keycloak is not available or not authenticated)
  const shouldFetchGitHub = !isKeycloakEnabled || !keycloakAuth.isAuthenticated;
  const {
    data: githubUser,
    error: githubError,
    isLoading: githubLoading,
    mutate,
  } = useSWR<UserData>(shouldFetchGitHub ? "user" : null, fetchGitHubUser);

  // If Keycloak is enabled and authenticated, use Keycloak user
  if (isKeycloakEnabled && keycloakAuth.isAuthenticated && keycloakAuth.user) {
    return {
      user: {
        login: keycloakAuth.user.username,
        avatar_url: null, // Keycloak doesn't provide avatar by default
        html_url: null,
        name: keycloakAuth.user.name || null,
        email: keycloakAuth.user.email || null,
      },
      isLoading: keycloakAuth.isLoading,
      error: null,
      isAuthenticated: true,
      mutate: () => {},
    };
  }

  // Fall back to GitHub auth
  return {
    user: githubUser || null,
    isLoading: githubLoading,
    error: githubError || null,
    isAuthenticated: !!githubUser,
    mutate,
  };
}
