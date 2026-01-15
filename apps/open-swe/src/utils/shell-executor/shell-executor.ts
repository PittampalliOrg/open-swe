import { GraphConfig } from "@openswe/shared/open-swe/types";
import { TIMEOUT_SEC } from "@openswe/shared/constants";
import {
  isLocalMode,
  getLocalWorkingDirectory,
  getExecutionMode,
  isKubernetesMode,
} from "@openswe/shared/open-swe/local-mode";
import { getLocalShellExecutor } from "./local-shell-executor.js";
import {
  getKubernetesShellExecutor,
  K8sSandboxConfig,
} from "./kubernetes-shell-executor.js";
import {
  HttpShellExecutor,
  DEFAULT_SANDBOX_ROUTER_URL,
} from "./http-shell-executor.js";
import { createLogger, LogLevel } from "../logger.js";
import { getKubernetesSandboxManager } from "../kubernetes-sandbox.js";
import { ExecuteCommandOptions, LocalExecuteResponse } from "./types.js";

const logger = createLogger(LogLevel.INFO, "ShellExecutor");

const DEFAULT_ENV = {
  // Prevents corepack from showing a y/n download prompt which causes the command to hang
  COREPACK_ENABLE_DOWNLOAD_PROMPT: "0",
};

/**
 * Unified shell executor that handles both local and sandbox command execution
 * This eliminates the need for if/else blocks in every tool that runs shell commands
 */
export class ShellExecutor {
  private config?: GraphConfig;

  constructor(config?: GraphConfig) {
    this.config = config;
  }

  /**
   * Execute a command either locally or in the sandbox based on the current mode
   */
  async executeCommand(
    options: ExecuteCommandOptions,
  ): Promise<LocalExecuteResponse> {
    const {
      command,
      workdir,
      env = {},
      timeout = TIMEOUT_SEC,
      sandboxSessionId,
    } = options;

    const commandString = Array.isArray(command) ? command.join(" ") : command;
    const environment = { ...DEFAULT_ENV, ...env };

    const executionMode = getExecutionMode(this.config);

    logger.info("Executing command", {
      command: commandString,
      workdir,
      executionMode,
    });

    switch (executionMode) {
      case "local":
        return this.executeLocal(commandString, workdir, environment, timeout);
      case "kubernetes-http":
        return this.executeKubernetesHttp(
          commandString,
          workdir,
          environment,
          timeout,
          sandboxSessionId,
        );
      case "kubernetes":
      default:
        // Kubernetes WebSocket is the default mode for sandbox execution
        return this.executeKubernetes(
          commandString,
          workdir,
          environment,
          timeout,
          sandboxSessionId,
        );
    }
  }

  /**
   * Execute command locally using LocalShellExecutor
   */
  private async executeLocal(
    command: string,
    workdir?: string,
    env?: Record<string, string>,
    timeout?: number,
  ): Promise<LocalExecuteResponse> {
    const executor = getLocalShellExecutor(getLocalWorkingDirectory());
    const localWorkdir = workdir || getLocalWorkingDirectory();

    return await executor.executeCommand(command, {
      workdir: localWorkdir,
      env,
      timeout,
      localMode: true,
    });
  }

  /**
   * Execute command in Kubernetes pod via WebSocket
   */
  private async executeKubernetes(
    command: string,
    workdir?: string,
    env?: Record<string, string>,
    timeout?: number,
    sandboxSessionId?: string,
  ): Promise<LocalExecuteResponse> {
    if (!sandboxSessionId) {
      throw new Error(
        "Kubernetes execution requires sandboxSessionId to identify the pod",
      );
    }

    // Look up the actual pod name from the sandbox manager
    // This handles both SandboxClaim (warm pool) and direct pod creation
    const sandboxManager = getKubernetesSandboxManager();
    const sandbox = await sandboxManager.get(sandboxSessionId);

    const k8sConfig: K8sSandboxConfig = {
      namespace: sandbox.namespace,
      podName: sandbox.podName,
      containerName: "sandbox",
      workingDirectory: workdir || "/workspace",
    };

    const executor = getKubernetesShellExecutor(k8sConfig);

    return await executor.executeCommand(command, {
      workdir,
      env,
      timeout,
    });
  }

  /**
   * Execute command in Kubernetes pod via HTTP router API
   * This is more reliable than WebSocket for some environments
   */
  private async executeKubernetesHttp(
    command: string,
    workdir?: string,
    env?: Record<string, string>,
    timeout?: number,
    sandboxSessionId?: string,
  ): Promise<LocalExecuteResponse> {
    if (!sandboxSessionId) {
      throw new Error(
        "Kubernetes HTTP execution requires sandboxSessionId to identify the sandbox",
      );
    }

    const routerUrl = DEFAULT_SANDBOX_ROUTER_URL;

    logger.info("Using HTTP shell executor", {
      routerUrl,
      sandboxSessionId,
    });

    const executor = new HttpShellExecutor({
      routerUrl,
      sandboxId: sandboxSessionId,
    });

    return await executor.executeCommand(command, {
      workdir,
      env,
      timeout: timeout ? timeout * 1000 : undefined, // Convert to ms
    });
  }

  /**
   * Check if we're in local mode
   */
  checkLocalMode(): boolean {
    return isLocalMode(this.config);
  }

  /**
   * Check if we're in Kubernetes mode
   */
  checkKubernetesMode(): boolean {
    return isKubernetesMode(this.config);
  }

  /**
   * Get the current execution mode
   */
  getExecutionMode(): string {
    return getExecutionMode(this.config);
  }

  /**
   * Get the appropriate working directory for the current mode
   */
  getWorkingDirectory(): string {
    if (isLocalMode(this.config)) {
      return getLocalWorkingDirectory();
    }
    // For sandbox mode, this would need to be provided by the caller
    // since it depends on the specific sandbox context
    throw new Error(
      "Working directory for sandbox mode must be provided explicitly",
    );
  }
}

/**
 * Factory function to create a ShellExecutor instance
 */
export function createShellExecutor(config?: GraphConfig): ShellExecutor {
  return new ShellExecutor(config);
}

/**
 * Convenience function for one-off command execution
 */
export async function executeCommand(
  config: GraphConfig,
  options: ExecuteCommandOptions,
): Promise<LocalExecuteResponse> {
  const executor = createShellExecutor(config);
  return await executor.executeCommand(options);
}
