"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { GitHubSVG } from "@/components/icons/github";
import { ArrowRight, KeyRound } from "lucide-react";
import { LangGraphLogoSVG } from "../icons/langgraph";
import { useGitHubToken } from "@/hooks/useGitHubToken";
import { useGitHubAppProvider } from "@/providers/GitHubApp";
import { GitHubAppProvider } from "@/providers/GitHubApp";
import { useRouter } from "next/navigation";
import { useAuth } from "@/contexts/AuthContext";

// Check if Keycloak auth is enabled
const isKeycloakEnabled = !!process.env.NEXT_PUBLIC_KEYCLOAK_URL;

function AuthStatusContent() {
  const router = useRouter();
  const [isAuth, setIsAuth] = useState<boolean | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  // Always call useAuth - it returns a default "not authenticated" state
  // when used outside AuthProvider (when Keycloak is not enabled)
  const keycloakAuth = useAuth();

  const {
    token: githubToken,
    fetchToken: fetchGitHubToken,
    isLoading: isTokenLoading,
  } = useGitHubToken();

  const {
    isInstalled: hasGitHubAppInstalled,
    isLoading: isCheckingAppInstallation,
  } = useGitHubAppProvider();

  // Keycloak auth effect - redirect to chat when authenticated
  useEffect(() => {
    if (
      isKeycloakEnabled &&
      keycloakAuth.isAuthenticated &&
      !keycloakAuth.isLoading
    ) {
      router.push("/chat");
    }
  }, [keycloakAuth.isAuthenticated, keycloakAuth.isLoading, router]);

  useEffect(() => {
    // Skip GitHub auth check if Keycloak is enabled
    if (!isKeycloakEnabled) {
      checkAuthStatus();
    }
  }, []);

  useEffect(() => {
    if (
      !isKeycloakEnabled &&
      isAuth &&
      hasGitHubAppInstalled &&
      !githubToken &&
      !isTokenLoading
    ) {
      // Fetch token when app is installed but we don't have a token yet
      fetchGitHubToken();
    }
  }, [
    isAuth,
    hasGitHubAppInstalled,
    githubToken,
    isTokenLoading,
    fetchGitHubToken,
  ]);

  useEffect(() => {
    if (!isKeycloakEnabled && githubToken) {
      console.log("redirecting to chat");
      router.push("/chat");
    }
  }, [githubToken, router]);

  // GitHub OAuth flow (legacy) - computed values (must be before any returns)
  const showGetStarted = !isAuth;
  const showInstallApp =
    !showGetStarted && !hasGitHubAppInstalled && !isTokenLoading;
  const showLoading = !showGetStarted && !showInstallApp && !githubToken;

  // Redirect to chat when GitHub auth is complete
  useEffect(() => {
    if (
      !isKeycloakEnabled &&
      !showGetStarted &&
      !showInstallApp &&
      !showLoading
    ) {
      router.push("/chat");
    }
  }, [showGetStarted, showInstallApp, showLoading, router]);

  const checkAuthStatus = async () => {
    try {
      const response = await fetch("/api/auth/status");
      const data = await response.json();
      setIsAuth(data.authenticated);
    } catch (error) {
      console.error("Error checking auth status:", error);
      setIsAuth(false);
    }
  };

  const handleLogin = () => {
    setIsLoading(true);
    // Use Keycloak login when enabled
    if (isKeycloakEnabled) {
      keycloakAuth.login();
      return;
    }
    // Fall back to GitHub OAuth
    window.location.href = "/api/auth/github/login";
  };

  const handleInstallGitHubApp = () => {
    setIsLoading(true);
    window.location.href = "/api/github/installation";
  };

  // For Keycloak: show login if not authenticated, otherwise loading until redirect
  if (isKeycloakEnabled) {
    if (keycloakAuth.isLoading) {
      return (
        <div className="flex min-h-screen w-full items-center justify-center p-4">
          <div className="animate-in fade-in-0 zoom-in-95 flex w-full max-w-3xl flex-col rounded-lg border shadow-lg">
            <div className="flex flex-col gap-4 border-b p-6">
              <div className="flex flex-col items-start gap-2">
                <LangGraphLogoSVG className="h-7" />
                <h1 className="text-xl font-semibold tracking-tight">
                  Loading...
                </h1>
              </div>
              <p className="text-muted-foreground">
                Checking authentication status...
              </p>
            </div>
          </div>
        </div>
      );
    }

    if (!keycloakAuth.isAuthenticated) {
      return (
        <div className="flex min-h-screen w-full items-center justify-center p-4">
          <div className="animate-in fade-in-0 zoom-in-95 flex w-full max-w-3xl flex-col rounded-lg border shadow-lg">
            <div className="flex flex-col gap-4 border-b p-6">
              <div className="flex flex-col items-start gap-2">
                <LangGraphLogoSVG className="h-7" />
                <h1 className="text-xl font-semibold tracking-tight">
                  Get started
                </h1>
              </div>
              <p className="text-muted-foreground">
                Sign in to get started with Open SWE.
              </p>
              <Button
                onClick={handleLogin}
                disabled={isLoading}
              >
                <KeyRound className="mr-2 h-4 w-4" />
                {isLoading ? "Connecting..." : "Sign In"}
              </Button>
            </div>
          </div>
        </div>
      );
    }

    // Keycloak authenticated, redirect will happen via useEffect
    return null;
  }

  // GitHub OAuth flow (legacy) - variables computed above, before any returns
  if (showGetStarted) {
    return (
      <div className="flex min-h-screen w-full items-center justify-center p-4">
        <div className="animate-in fade-in-0 zoom-in-95 flex w-full max-w-3xl flex-col rounded-lg border shadow-lg">
          <div className="flex flex-col gap-4 border-b p-6">
            <div className="flex flex-col items-start gap-2">
              <LangGraphLogoSVG className="h-7" />
              <h1 className="text-xl font-semibold tracking-tight">
                Get started
              </h1>
            </div>
            <p className="text-muted-foreground">
              Connect your GitHub account to get started with Open SWE.
            </p>
            <Button
              onClick={handleLogin}
              disabled={isLoading}
            >
              <GitHubSVG
                width="16"
                height="16"
              />
              {isLoading ? "Connecting..." : "Connect GitHub"}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (showInstallApp) {
    return (
      <div className="flex min-h-screen w-full items-center justify-center p-4">
        <div className="animate-in fade-in-0 zoom-in-95 flex w-full max-w-3xl flex-col rounded-lg border shadow-lg">
          <div className="flex flex-col gap-4 border-b p-6">
            <div className="flex flex-col items-start gap-2">
              <LangGraphLogoSVG className="h-7" />
              <h1 className="text-xl font-semibold tracking-tight">
                One more step
              </h1>
            </div>
            <div className="text-muted-foreground flex items-center gap-2 text-sm">
              <span className="rounded-full bg-green-100 px-2 py-1 text-xs font-medium text-green-800">
                1. GitHub Login ✓
              </span>
              <ArrowRight className="h-3 w-3" />
              <span className="rounded-full bg-blue-100 px-2 py-1 text-xs font-medium text-blue-800">
                2. Repository Access
              </span>
            </div>
            <p className="text-muted-foreground">
              Great! Now we need access to your GitHub repositories. Install our
              GitHub App to grant access to specific repositories.
            </p>
            <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
              <p>
                You'll be redirected to GitHub where you can select which
                repositories to grant access to.
              </p>
            </div>
            <Button
              onClick={handleInstallGitHubApp}
              disabled={isLoading || isCheckingAppInstallation}
              className="bg-black hover:bg-gray-800 dark:bg-white dark:hover:bg-gray-200"
            >
              <GitHubSVG
                width="16"
                height="16"
              />
              {isLoading || isCheckingAppInstallation
                ? "Loading..."
                : "Install GitHub App"}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (showLoading) {
    return (
      <div className="flex min-h-screen w-full items-center justify-center p-4">
        <div className="animate-in fade-in-0 zoom-in-95 flex w-full max-w-3xl flex-col rounded-lg border shadow-lg">
          <div className="flex flex-col gap-4 border-b p-6">
            <div className="flex flex-col items-start gap-2">
              <LangGraphLogoSVG className="h-7" />
              <h1 className="text-xl font-semibold tracking-tight">
                Loading...
              </h1>
            </div>
            <p className="text-muted-foreground">
              Setting up your GitHub integration...
            </p>
          </div>
        </div>
      </div>
    );
  }

  return null;
}

export default function AuthStatus() {
  return (
    <GitHubAppProvider>
      <AuthStatusContent />
    </GitHubAppProvider>
  );
}
