"use client";

import { AuthProvider } from "@/contexts/AuthContext";
import { type ReactNode } from "react";
import { isKeycloakEnabled } from "@openswe/shared/auth-config";

interface ClientAuthProviderProps {
  children: ReactNode;
}

/**
 * Client-side auth provider that conditionally wraps children with AuthProvider
 * when Keycloak is enabled.
 */
export function ClientAuthProvider({ children }: ClientAuthProviderProps) {
  // Only wrap with AuthProvider if Keycloak is enabled
  if (isKeycloakEnabled()) {
    return <AuthProvider>{children}</AuthProvider>;
  }

  // When Keycloak is not enabled, just render children without auth wrapper
  return <>{children}</>;
}
