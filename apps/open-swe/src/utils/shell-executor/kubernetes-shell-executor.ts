import * as k8s from "@kubernetes/client-node";
import { Writable, Readable } from "stream";
import { LocalExecuteResponse } from "./types.js";
import { createLogger, LogLevel } from "../logger.js";

const logger = createLogger(LogLevel.INFO, "KubernetesShellExecutor");

export interface K8sSandboxConfig {
  namespace: string;
  podName: string;
  containerName: string;
  workingDirectory: string;
}

export class KubernetesShellExecutor {
  private kc: k8s.KubeConfig;
  private exec: k8s.Exec;
  private config: K8sSandboxConfig;

  constructor(config: K8sSandboxConfig) {
    this.kc = new k8s.KubeConfig();
    this.kc.loadFromDefault();
    this.exec = new k8s.Exec(this.kc);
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

    return new Promise((resolve, reject) => {
      let stdout = "";
      let stderr = "";
      let timedOut = false;

      const timeoutId = setTimeout(() => {
        timedOut = true;
        logger.warn("Command timed out", { timeout, command });
        resolve({
          exitCode: 124, // Standard timeout exit code
          result: `Command timed out after ${timeout}s`,
          artifacts: {
            stdout,
            stderr: `Command timed out after ${timeout}s\n${stderr}`,
          },
        });
      }, timeout * 1000);

      // Create writable streams to capture output
      const stdoutStream = new Writable({
        write(chunk, _encoding, callback) {
          stdout += chunk.toString();
          callback();
        },
      });

      const stderrStream = new Writable({
        write(chunk, _encoding, callback) {
          stderr += chunk.toString();
          callback();
        },
      });

      // Create a readable stream for stdin (empty for non-interactive commands)
      const stdinStream = new Readable({
        read() {
          this.push(null);
        },
      });

      this.exec
        .exec(
          this.config.namespace,
          this.config.podName,
          this.config.containerName,
          ["sh", "-c", fullCommand],
          stdoutStream,
          stderrStream,
          stdinStream,
          false, // tty
          (status: k8s.V1Status) => {
            clearTimeout(timeoutId);

            if (timedOut) {
              return; // Already resolved due to timeout
            }

            const exitCode =
              status.status === "Success"
                ? 0
                : parseInt(
                    (status.details?.causes?.[0]?.message as string) || "1",
                    10,
                  );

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
          },
        )
        .catch((error) => {
          clearTimeout(timeoutId);

          if (timedOut) {
            return; // Already resolved due to timeout
          }

          logger.error("Failed to execute command in K8s pod", {
            error: error instanceof Error ? error.message : String(error),
            podName: this.config.podName,
          });

          reject(error);
        });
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
