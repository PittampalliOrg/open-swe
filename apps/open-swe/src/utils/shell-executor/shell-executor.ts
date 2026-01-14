import { Sandbox } from "@daytonaio/sdk";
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
import { createLogger, LogLevel } from "../logger.js";
import {
  ExecuteCommandOptions,
  LocalExecuteResponse,
  AnySandbox,
} from "./types.js";
import { getSandboxSessionOrThrow } from "../../tools/utils/get-sandbox-id.js";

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
      sandbox,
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
      case "kubernetes":
        return this.executeKubernetes(
          commandString,
          workdir,
          environment,
          timeout,
          sandboxSessionId,
        );
      default:
        return this.executeSandbox(
          commandString,
          workdir,
          environment,
          timeout,
          sandbox,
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
   * Execute command in Kubernetes pod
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

    const namespace = process.env.OPEN_SWE_SANDBOX_NAMESPACE || "agent-sandbox";
    const podName = `sandbox-${sandboxSessionId}`;

    const k8sConfig: K8sSandboxConfig = {
      namespace,
      podName,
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
   * Execute command in sandbox
   */
  private async executeSandbox(
    command: string,
    workdir?: string,
    env?: Record<string, string>,
    timeout?: number,
    sandbox?: AnySandbox,
    sandboxSessionId?: string,
  ): Promise<LocalExecuteResponse> {
    // In Daytona mode, we expect a Daytona Sandbox
    // If no sandbox provided, get it from session
    const sandbox_ =
      (sandbox as Sandbox | undefined) ??
      (await getSandboxSessionOrThrow({
        xSandboxSessionId: sandboxSessionId,
      }));

    return await sandbox_.process.executeCommand(
      command,
      workdir,
      env,
      timeout,
    );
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
