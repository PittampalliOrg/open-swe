"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  type ReactNode,
} from "react";
import {
  initKeycloak,
  getKeycloak,
  login as keycloakLogin,
  logout as keycloakLogout,
  getToken,
  getUserInfo,
  onTokenRefresh,
} from "@/lib/keycloak";

interface User {
  username: string;
  email?: string;
  name?: string;
}

interface AuthContextType {
  isAuthenticated: boolean;
  isLoading: boolean;
  user: User | null;
  token: string | undefined;
  login: () => void;
  logout: () => void;
  refreshToken: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | null>(null);

interface AuthProviderProps {
  children: ReactNode;
}

export function AuthProvider({ children }: AuthProviderProps) {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | undefined>(undefined);

  useEffect(() => {
    // Only run on client side
    if (typeof window === "undefined") return;

    // Subscribe to token refresh notifications from the interval-based refresh
    const unsubscribe = onTokenRefresh((newToken) => {
      setToken(newToken);
    });

    initKeycloak()
      .then((authenticated) => {
        setIsAuthenticated(authenticated);
        if (authenticated) {
          setUser(getUserInfo());
          setToken(getToken());
          // Token refresh is handled by interval-based refresh in keycloak.ts
        }
        setIsLoading(false);
      })
      .catch((error) => {
        console.error("Auth initialization error:", error);
        setIsLoading(false);
      });

    // Cleanup subscription on unmount
    return () => {
      unsubscribe();
    };
  }, []);

  const login = useCallback(() => {
    keycloakLogin();
  }, []);

  const logout = useCallback(() => {
    keycloakLogout();
    setIsAuthenticated(false);
    setUser(null);
    setToken(undefined);
  }, []);

  const refreshToken = useCallback(async () => {
    const keycloak = getKeycloak();
    const refreshed = await keycloak.updateToken(30);
    if (refreshed) {
      setToken(getToken());
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        isAuthenticated,
        isLoading,
        user,
        token,
        login,
        logout,
        refreshToken,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

/**
 * Hook to access auth context.
 * Returns a "not authenticated" state when used outside AuthProvider
 * (e.g., when Keycloak is not enabled).
 */
export function useAuth(): AuthContextType {
  const context = useContext(AuthContext);
  // Return a default "not authenticated" state when used outside AuthProvider
  // This allows the hook to be used unconditionally without violating React hooks rules
  if (!context) {
    return {
      isAuthenticated: false,
      isLoading: false,
      user: null,
      token: undefined,
      login: () => {},
      logout: () => {},
      refreshToken: async () => {},
    };
  }
  return context;
}
