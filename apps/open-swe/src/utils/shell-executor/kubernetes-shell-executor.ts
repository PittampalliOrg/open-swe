import * as k8s from "@kubernetes/client-node";
import { LocalExecuteResponse } from "./types.js";
import { createLogger, LogLevel } from "../logger.js";
import * as fs from "fs";
import WebSocket from "isomorphic-ws";

const logger = createLogger(LogLevel.INFO, "KubernetesShellExecutor");

// K8s exec WebSocket channels (v4.channel.k8s.io subprotocol)
// Channel 0 is STDIN (not currently used as commands are one-shot)
const CHANNEL_STDOUT = 1;
const CHANNEL_STDERR = 2;
const CHANNEL_ERROR = 3;

export interface K8sSandboxConfig {
  namespace: string;
  podName: string;
  containerName: string;
  workingDirectory: string;
}

export class KubernetesShellExecutor {
  private kc: k8s.KubeConfig;
  private config: K8sSandboxConfig;

  constructor(config: K8sSandboxConfig) {
    this.kc = new k8s.KubeConfig();
    this.kc.loadFromDefault();
    this.config = config;
    logger.info("KubernetesShellExecutor created", {
      namespace: config.namespace,
      podName: config.podName,
    });
  }

  async executeCommand(
    command: string,
    args?: {
      workdir?: string;
      env?: Record<string, string>;
      timeout?: number;
    },
  ): Promise<LocalExecuteResponse> {
    const { workdir, env, timeout = 60 } = args || {};
    const cwd = workdir || this.config.workingDirectory;

    // Construct command with env vars and workdir
    const fullCommand = this.buildCommand(command, cwd, env);

    logger.info("Executing command in K8s pod", {
      podName: this.config.podName,
      namespace: this.config.namespace,
      command: command.substring(0, 100),
      workdir: cwd,
    });

    return this.executeWithWebSocket(fullCommand, timeout);
  }

  /**
   * Execute command using raw WebSocket connection to K8s API
   * This bypasses the @kubernetes/client-node Exec class which has issues
   */
  private async executeWithWebSocket(
    command: string,
    timeout: number,
  ): Promise<LocalExecuteResponse> {
    return new Promise((resolve, reject) => {
      let stdout = "";
      let stderr = "";
      let exitCode = 0;
      let timedOut = false;
      let ws: WebSocket | null = null;

      const timeoutId = setTimeout(() => {
        timedOut = true;
        logger.warn("Command timed out", {
          timeout,
          command: command.substring(0, 100),
        });
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.close();
        }
        resolve({
          exitCode: 124,
          result: `Command timed out after ${timeout}s`,
          artifacts: {
            stdout,
            stderr: `Command timed out after ${timeout}s\n${stderr}`,
          },
        });
      }, timeout * 1000);

      try {
        const cluster = this.kc.getCurrentCluster();
        if (!cluster) {
          throw new Error("No cluster configuration found");
        }

        // Read service account credentials
        const token = fs.readFileSync(
          "/var/run/secrets/kubernetes.io/serviceaccount/token",
          "utf8",
        );
        const ca = fs.readFileSync(
          "/var/run/secrets/kubernetes.io/serviceaccount/ca.crt",
        );

        // Build WebSocket URL for exec
        const baseUrl = cluster.server.replace("https://", "wss://");
        const cmdParts = ["sh", "-c", command];
        const queryParams = new URLSearchParams();
        cmdParts.forEach((part) => queryParams.append("command", part));
        queryParams.append("container", this.config.containerName);
        queryParams.append("stdout", "true");
        queryParams.append("stderr", "true");

        const execUrl = `${baseUrl}/api/v1/namespaces/${this.config.namespace}/pods/${this.config.podName}/exec?${queryParams.toString()}`;

        // Create WebSocket with K8s exec subprotocol
        ws = new WebSocket(execUrl, ["v4.channel.k8s.io"], {
          headers: { Authorization: `Bearer ${token}` },
          ca: ca,
          rejectUnauthorized: !cluster.skipTLSVerify,
        });

        ws.on("open", () => {
          logger.debug("WebSocket connected for exec", {
            podName: this.config.podName,
          });
        });

        ws.on("message", (data: Buffer) => {
          if (timedOut) return;

          // First byte is the channel number
          const channel = data[0];
          const content = data.slice(1).toString();

          switch (channel) {
            case CHANNEL_STDOUT:
              stdout += content;
              break;
            case CHANNEL_STDERR:
              stderr += content;
              break;
            case CHANNEL_ERROR:
              // Error channel contains JSON status
              try {
                const status = JSON.parse(content);
                if (status.status === "Success") {
                  exitCode = 0;
                } else if (status.status === "Failure") {
                  // Extract exit code from status message
                  const match = status.message?.match(/exit code (\d+)/);
                  exitCode = match ? parseInt(match[1], 10) : 1;
                }
              } catch {
                // If not JSON, treat as error text
                stderr += content;
              }
              break;
          }
        });

        ws.on("close", () => {
          clearTimeout(timeoutId);
          if (timedOut) return;

          logger.debug("Command completed", {
            exitCode,
            stdoutLength: stdout.length,
            stderrLength: stderr.length,
          });

          resolve({
            exitCode,
            result: stdout,
            artifacts: { stdout, stderr },
          });
        });

        ws.on("error", (error) => {
          clearTimeout(timeoutId);
          if (timedOut) return;

          logger.error("WebSocket error during exec", {
            error: error.message,
            podName: this.config.podName,
          });

          reject(error);
        });
      } catch (error) {
        clearTimeout(timeoutId);
        logger.error("Failed to execute command in K8s pod", {
          error: error instanceof Error ? error.message : String(error),
          podName: this.config.podName,
        });
        reject(error);
      }
    });
  }

  private buildCommand(
    command: string,
    cwd: string,
    env?: Record<string, string>,
  ): string {
    let envPrefix = "";
    if (env && Object.keys(env).length > 0) {
      envPrefix =
        Object.entries(env)
          .map(([k, v]) => `export ${k}="${this.escapeShellArg(v)}"`)
          .join(" && ") + " && ";
    }
    return `cd "${this.escapeShellArg(cwd)}" && ${envPrefix}${command}`;
  }

  private escapeShellArg(arg: string): string {
    // Escape special characters for shell
    return arg.replace(/([\\$"`])/g, "\\$1");
  }

  getWorkingDirectory(): string {
    return this.config.workingDirectory;
  }

  setWorkingDirectory(directory: string): void {
    this.config.workingDirectory = directory;
    logger.info("Working directory changed", { workingDirectory: directory });
  }
}

// Singleton instances per pod
const executorCache = new Map<string, KubernetesShellExecutor>();

export function getKubernetesShellExecutor(
  config: K8sSandboxConfig,
): KubernetesShellExecutor {
  const cacheKey = `${config.namespace}/${config.podName}`;

  const existing = executorCache.get(cacheKey);
  if (existing && existing.getWorkingDirectory() === config.workingDirectory) {
    return existing;
  }

  const executor = new KubernetesShellExecutor(config);
  executorCache.set(cacheKey, executor);
  return executor;
}

export function clearKubernetesExecutorCache(podName?: string): void {
  if (podName) {
    for (const key of executorCache.keys()) {
      if (key.includes(podName)) {
        executorCache.delete(key);
      }
    }
  } else {
    executorCache.clear();
  }
}
