import { GraphConfig } from "@openswe/shared/open-swe/types";

/**
 * Execution mode for the agent sandbox.
 * - 'local': Execute commands directly on the host filesystem
 * - 'daytona': Use Daytona cloud sandboxes (deprecated)
 * - 'kubernetes': Use Kubernetes pods with WebSocket exec
 * - 'kubernetes-http': Use Kubernetes pods via sandbox-router HTTP API
 */
export type ExecutionMode =
  | "local"
  | "daytona"
  | "kubernetes"
  | "kubernetes-http";

/**
 * Determines the execution mode based on environment and config.
 * Priority: explicit env var > in-cluster detection > local mode check > kubernetes
 */
export function getExecutionMode(config?: GraphConfig): ExecutionMode {
  // Check for explicit execution mode environment variable
  const explicitMode = process.env.OPEN_SWE_EXECUTION_MODE;
  if (
    explicitMode === "kubernetes" ||
    explicitMode === "kubernetes-http" ||
    explicitMode === "local" ||
    explicitMode === "daytona"
  ) {
    return explicitMode;
  }

  // Auto-detect Kubernetes in-cluster environment
  if (process.env.KUBERNETES_SERVICE_HOST && !isLocalModeFromEnv()) {
    // Use HTTP mode if sandbox router is available
    if (process.env.SANDBOX_ROUTER_URL) {
      return "kubernetes-http";
    }
    return "kubernetes";
  }

  // Check for local mode
  if (isLocalMode(config)) {
    return "local";
  }

  // Default to Kubernetes (replacing Daytona)
  return "kubernetes";
}

/**
 * Checks if we're in Kubernetes execution mode
 */
export function isKubernetesMode(config?: GraphConfig): boolean {
  return getExecutionMode(config) === "kubernetes";
}

/**
 * Checks if the current execution context is in local mode
 * (working on local files instead of sandbox/Daytona)
 */
export function isLocalMode(config?: GraphConfig): boolean {
  // Check environment variable first - if set, local mode is enabled regardless of config
  if (isLocalModeFromEnv()) {
    return true;
  }
  // Then check config header
  if (config?.configurable) {
    return (config.configurable as any)?.["x-local-mode"] === "true";
  }
  return false;
}

/**
 * Gets the local working directory for local mode operations
 * Defaults to a test folder on the desktop if not specified
 */
export function getLocalWorkingDirectory(): string {
  return (
    process.env.OPEN_SWE_LOCAL_PROJECT_PATH ||
    process.env.OPEN_SWE_PROJECT_PATH ||
    process.cwd()
  );
}

/**
 * Checks if we're in local mode based on environment variables
 * (useful for contexts where GraphConfig is not available)
 */
export function isLocalModeFromEnv(): boolean {
  return process.env.OPEN_SWE_LOCAL_MODE === "true";
}
