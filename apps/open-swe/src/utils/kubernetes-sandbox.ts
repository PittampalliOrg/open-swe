import * as k8s from "@kubernetes/client-node";
import { createLogger, LogLevel } from "./logger.js";
import {
  K8sSandboxConfig,
  getKubernetesShellExecutor,
  clearKubernetesExecutorCache,
} from "./shell-executor/kubernetes-shell-executor.js";
import { KubernetesGitOperations } from "./kubernetes-git.js";
import { LocalExecuteResponse } from "./shell-executor/types.js";

const logger = createLogger(LogLevel.INFO, "KubernetesSandbox");

const SANDBOX_NAMESPACE =
  process.env.OPEN_SWE_SANDBOX_NAMESPACE || "agent-sandbox";
const WORKSPACE_PATH = "/workspace";
const CONTAINER_NAME = "sandbox";

export type K8sSandboxState =
  | "pending"
  | "started"
  | "stopped"
  | "failed"
  | "archived";

export interface K8sSandbox {
  id: string;
  namespace: string;
  podName: string;
  state: K8sSandboxState;

  // Process execution interface (matches Daytona)
  process: {
    executeCommand: (
      command: string,
      workdir?: string,
      env?: Record<string, string>,
      timeout?: number,
    ) => Promise<LocalExecuteResponse>;
  };

  // Git operations interface (matches Daytona)
  git: KubernetesGitOperations;

  // Lifecycle methods
  start: () => Promise<void>;
}

export class KubernetesSandboxManager {
  private kc: k8s.KubeConfig;
  private coreApi: k8s.CoreV1Api;

  constructor() {
    this.kc = new k8s.KubeConfig();
    this.kc.loadFromDefault();
    this.coreApi = this.kc.makeApiClient(k8s.CoreV1Api);
  }

  async create(
    params?: { autoDeleteInterval?: number },
    options?: { timeout?: number },
  ): Promise<K8sSandbox> {
    const sessionId = this.generateSessionId();
    const podName = `sandbox-${sessionId}`;
    const timeout = options?.timeout || 120;

    logger.info("Creating sandbox pod", {
      sessionId,
      podName,
      namespace: SANDBOX_NAMESPACE,
    });

    // Create the pod
    await this.createSandboxPod(podName, sessionId, params?.autoDeleteInterval);

    // Wait for pod to be ready
    await this.waitForPodReady(podName, timeout * 1000);

    logger.info("Sandbox pod created and ready", { podName, sessionId });

    return this.buildSandboxInterface(sessionId, podName, "started");
  }

  async get(sessionId: string): Promise<K8sSandbox> {
    const podName = `sandbox-${sessionId}`;

    try {
      const response = await this.coreApi.readNamespacedPod(
        podName,
        SANDBOX_NAMESPACE,
      );
      const state = this.mapPodPhase(response.body.status?.phase);

      return this.buildSandboxInterface(sessionId, podName, state);
    } catch (error) {
      if ((error as k8s.HttpError).statusCode === 404) {
        throw new Error(`Sandbox not found: ${sessionId}`);
      }
      throw error;
    }
  }

  async stop(sandbox: K8sSandbox): Promise<void> {
    logger.info("Stopping sandbox", {
      sandboxId: sandbox.id,
      podName: sandbox.podName,
    });

    // For K8s, we can either delete the pod or leave it for TTL cleanup
    // Here we just log - actual cleanup happens via delete or TTL
    clearKubernetesExecutorCache(sandbox.podName);
  }

  async delete(sandbox: K8sSandbox): Promise<void> {
    logger.info("Deleting sandbox pod", {
      sandboxId: sandbox.id,
      podName: sandbox.podName,
    });

    try {
      await this.coreApi.deleteNamespacedPod(
        sandbox.podName,
        sandbox.namespace,
        undefined,
        undefined,
        0, // Grace period
      );
      clearKubernetesExecutorCache(sandbox.podName);
      logger.info("Sandbox pod deleted", { podName: sandbox.podName });
    } catch (error) {
      if ((error as k8s.HttpError).statusCode === 404) {
        logger.warn("Sandbox pod already deleted", {
          podName: sandbox.podName,
        });
        return;
      }
      throw error;
    }
  }

  private buildSandboxInterface(
    sessionId: string,
    podName: string,
    state: K8sSandboxState,
  ): K8sSandbox {
    const config: K8sSandboxConfig = {
      namespace: SANDBOX_NAMESPACE,
      podName,
      containerName: CONTAINER_NAME,
      workingDirectory: WORKSPACE_PATH,
    };

    const executor = getKubernetesShellExecutor(config);
    const gitOps = new KubernetesGitOperations(config);

    return {
      id: sessionId,
      namespace: SANDBOX_NAMESPACE,
      podName,
      state,
      process: {
        executeCommand: async (
          command: string,
          workdir?: string,
          env?: Record<string, string>,
          timeout?: number,
        ) => {
          return executor.executeCommand(command, { workdir, env, timeout });
        },
      },
      git: gitOps,
      start: async () => {
        // Pod is already running in K8s model
        // This is a no-op for compatibility with Daytona interface
        logger.info("Sandbox start called (no-op for K8s)", { podName });
      },
    };
  }

  private async createSandboxPod(
    podName: string,
    sessionId: string,
    autoDeleteInterval?: number,
  ): Promise<k8s.V1Pod> {
    const ttlSeconds = autoDeleteInterval ? autoDeleteInterval * 60 : 30 * 60; // Default 30 minutes

    const pod: k8s.V1Pod = {
      apiVersion: "v1",
      kind: "Pod",
      metadata: {
        name: podName,
        namespace: SANDBOX_NAMESPACE,
        labels: {
          "app.kubernetes.io/name": "open-swe-sandbox",
          "app.kubernetes.io/instance": sessionId,
          "app.kubernetes.io/managed-by": "open-swe-agent",
          "open-swe/session-id": sessionId,
        },
        annotations: {
          "open-swe/created-at": new Date().toISOString(),
          "open-swe/ttl-seconds": String(ttlSeconds),
        },
      },
      spec: {
        activeDeadlineSeconds: ttlSeconds,
        containers: [
          {
            name: CONTAINER_NAME,
            image: "python:3.11-slim-bookworm",
            command: [
              "/bin/sh",
              "-c",
              `
              # Install common development tools
              apt-get update && apt-get install -y --no-install-recommends \
                git \
                curl \
                wget \
                build-essential \
                && rm -rf /var/lib/apt/lists/*
              # Configure git
              git config --global user.email "open-swe@users.noreply.github.com"
              git config --global user.name "open-swe[bot]"
              git config --global init.defaultBranch main
              # Keep container running
              echo "Sandbox ready"
              tail -f /dev/null
            `,
            ],
            workingDir: WORKSPACE_PATH,
            resources: {
              requests: { cpu: "500m", memory: "1Gi" },
              limits: { cpu: "2", memory: "4Gi" },
            },
            securityContext: {
              runAsNonRoot: false, // Need root for apt-get
              allowPrivilegeEscalation: false,
            },
            volumeMounts: [
              { name: "workspace", mountPath: WORKSPACE_PATH },
              { name: "tmp", mountPath: "/tmp" },
            ],
          },
        ],
        volumes: [
          { name: "workspace", emptyDir: { sizeLimit: "10Gi" } },
          { name: "tmp", emptyDir: { sizeLimit: "1Gi" } },
        ],
        restartPolicy: "Never",
        terminationGracePeriodSeconds: 30,
      },
    };

    const response = await this.coreApi.createNamespacedPod(
      SANDBOX_NAMESPACE,
      pod,
    );
    return response.body;
  }

  private async waitForPodReady(
    podName: string,
    timeoutMs = 120000,
  ): Promise<void> {
    const startTime = Date.now();
    const pollInterval = 2000;

    while (Date.now() - startTime < timeoutMs) {
      try {
        const response = await this.coreApi.readNamespacedPod(
          podName,
          SANDBOX_NAMESPACE,
        );
        const phase = response.body.status?.phase;

        if (phase === "Running") {
          // Check container readiness
          const containerStatus = response.body.status?.containerStatuses?.[0];
          if (containerStatus?.ready) {
            return;
          }

          // Check if container is at least started (for our long-running command)
          if (containerStatus?.state?.running) {
            // Give it a moment for the setup script to run
            await new Promise((resolve) => setTimeout(resolve, 3000));
            return;
          }
        }

        if (phase === "Failed" || phase === "Succeeded") {
          const reason =
            response.body.status?.containerStatuses?.[0]?.state?.terminated
              ?.reason || "Unknown";
          throw new Error(`Pod ${podName} failed to start: ${reason}`);
        }
      } catch (error) {
        if ((error as k8s.HttpError).statusCode !== 404) {
          throw error;
        }
        // Pod not found yet, keep waiting
      }

      await new Promise((resolve) => setTimeout(resolve, pollInterval));
    }

    throw new Error(
      `Pod ${podName} did not become ready within ${timeoutMs}ms`,
    );
  }

  private mapPodPhase(phase?: string): K8sSandboxState {
    switch (phase) {
      case "Pending":
        return "pending";
      case "Running":
        return "started";
      case "Succeeded":
        return "stopped";
      case "Failed":
        return "failed";
      default:
        return "pending";
    }
  }

  private generateSessionId(): string {
    const timestamp = Date.now().toString(36);
    const random = Math.random().toString(36).substring(2, 10);
    return `${timestamp}-${random}`;
  }
}

// Singleton instance
let globalK8sSandboxManager: KubernetesSandboxManager | null = null;

export function getKubernetesSandboxManager(): KubernetesSandboxManager {
  if (!globalK8sSandboxManager) {
    globalK8sSandboxManager = new KubernetesSandboxManager();
  }
  return globalK8sSandboxManager;
}

export function resetKubernetesSandboxManager(): void {
  globalK8sSandboxManager = null;
}
