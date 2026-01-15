import { createLogger, LogLevel } from "../logger.js";
import { LocalExecuteResponse } from "./types.js";

const logger = createLogger(LogLevel.INFO, "HttpShellExecutor");

export interface HttpShellExecutorConfig {
  routerUrl: string;
  sandboxId: string;
}

export interface HttpExecuteOptions {
  workdir?: string;
  env?: Record<string, string>;
  timeout?: number;
}

interface SandboxRouterResponse {
  exit_code: number;
  stdout: string;
  stderr: string;
  timeout?: boolean;
}

/**
 * HTTP-based shell executor that communicates with the sandbox-router service.
 * This provides a more reliable alternative to direct WebSocket execution.
 */
export class HttpShellExecutor {
  private routerUrl: string;
  private sandboxId: string;

  constructor(config: HttpShellExecutorConfig) {
    if (!config.routerUrl) {
      throw new Error("routerUrl is required");
    }
    if (!config.sandboxId) {
      throw new Error("sandboxId is required");
    }

    this.routerUrl = config.routerUrl;
    this.sandboxId = config.sandboxId;
  }

  /**
   * Execute a command in the sandbox via the HTTP router API
   */
  async executeCommand(
    command: string,
    options?: HttpExecuteOptions,
  ): Promise<LocalExecuteResponse> {
    const workdir = options?.workdir || "/workspace";
    const env = options?.env;
    const timeout = options?.timeout || 120000;

    const endpoint = this.getEndpointUrl();

    logger.info("Executing command via HTTP router", {
      sandboxId: this.sandboxId,
      command: command.substring(0, 100),
      workdir,
      timeout,
    });

    const requestBody = {
      command,
      workdir,
      env,
      timeout,
    };

    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(requestBody),
      });
    } catch (error) {
      logger.error("HTTP request failed", {
        sandboxId: this.sandboxId,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }

    if (!response.ok) {
      const errorText = await response.text();
      const errorMsg = `HTTP ${response.status}: ${errorText}`;
      logger.error("Router returned error", {
        sandboxId: this.sandboxId,
        status: response.status,
        error: errorText,
      });
      throw new Error(errorMsg);
    }

    const result = (await response.json()) as SandboxRouterResponse;

    logger.info("Command execution completed", {
      sandboxId: this.sandboxId,
      exitCode: result.exit_code,
      stdoutLength: result.stdout?.length || 0,
      stderrLength: result.stderr?.length || 0,
      timeout: result.timeout,
    });

    return {
      exitCode: result.exit_code,
      result: result.stdout || "",
      artifacts: {
        stdout: result.stdout || "",
        stderr: result.stderr || "",
      },
    };
  }

  /**
   * Get the endpoint URL for command execution
   */
  getEndpointUrl(): string {
    return `${this.routerUrl}/sandboxes/${this.sandboxId}/exec`;
  }
}

/**
 * Default router URL for in-cluster communication
 */
export const DEFAULT_SANDBOX_ROUTER_URL =
  process.env.SANDBOX_ROUTER_URL ||
  "http://sandbox-router.agent-sandbox.svc.cluster.local:8080";
