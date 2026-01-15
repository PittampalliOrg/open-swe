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

// Agent-Sandbox CRD API details
const SANDBOX_GROUP = "extensions.agents.x-k8s.io";
const SANDBOX_VERSION = "v1alpha1";
const SANDBOX_CLAIM_PLURAL = "sandboxclaims";
const SANDBOX_TEMPLATE_NAME =
  process.env.OPEN_SWE_SANDBOX_TEMPLATE || "open-swe-dev";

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
  private customObjectsApi: k8s.CustomObjectsApi;

  constructor() {
    this.kc = new k8s.KubeConfig();
    this.kc.loadFromDefault();
    this.coreApi = this.kc.makeApiClient(k8s.CoreV1Api);
    this.customObjectsApi = this.kc.makeApiClient(k8s.CustomObjectsApi);
  }

  async create(
    params?: {
      autoDeleteInterval?: number;
      envVars?: Record<string, string>;
    },
    options?: { timeout?: number },
  ): Promise<K8sSandbox> {
    const sessionId = this.generateSessionId();
    const claimName = `sandbox-${sessionId}`;
    const timeout = options?.timeout || 120;

    logger.info("Creating SandboxClaim", {
      sessionId,
      claimName,
      namespace: SANDBOX_NAMESPACE,
      template: SANDBOX_TEMPLATE_NAME,
      hasEnvVars: !!params?.envVars && Object.keys(params.envVars).length > 0,
    });

    // Create a SandboxClaim CR - the controller will bind it to a warm pool pod
    await this.createSandboxClaim(
      claimName,
      sessionId,
      params?.autoDeleteInterval,
      params?.envVars,
    );

    // Wait for the claim to be bound to a pod
    const podName = await this.waitForClaimBound(claimName, timeout * 1000);

    // Wait for the bound pod to be ready
    await this.waitForPodReady(podName, timeout * 1000);

    logger.info("Sandbox ready via SandboxClaim", {
      claimName,
      podName,
      sessionId,
    });

    return this.buildSandboxInterface(sessionId, podName, "started", claimName);
  }

  async get(sessionId: string): Promise<K8sSandbox> {
    const claimName = `sandbox-${sessionId}`;

    try {
      // First try to get the SandboxClaim
      const claimResponse =
        await this.customObjectsApi.getNamespacedCustomObject(
          SANDBOX_GROUP,
          SANDBOX_VERSION,
          SANDBOX_NAMESPACE,
          SANDBOX_CLAIM_PLURAL,
          claimName,
        );

      const claim = claimResponse.body as Record<string, unknown>;
      const claimStatus = claim.status as Record<string, unknown> | undefined;

      // Check for Ready condition
      const conditions = claimStatus?.conditions as
        | Array<Record<string, unknown>>
        | undefined;
      const readyCondition = conditions?.find((c) => c.type === "Ready");

      if (readyCondition?.status === "False") {
        const message = readyCondition.message as string;
        throw new Error(`Sandbox claim failed: ${message || "Unknown"}`);
      }

      // Get the Sandbox CR name from status.sandbox.Name
      const sandboxInfo = claimStatus?.sandbox as
        | Record<string, unknown>
        | undefined;
      const sandboxName = (sandboxInfo?.Name as string) || claimName;

      // Get the Sandbox CR to find the pod selector
      const sandboxResponse =
        await this.customObjectsApi.getNamespacedCustomObject(
          "agents.x-k8s.io",
          SANDBOX_VERSION,
          SANDBOX_NAMESPACE,
          "sandboxes",
          sandboxName,
        );

      const sandbox = sandboxResponse.body as Record<string, unknown>;
      const sandboxStatus = sandbox.status as
        | Record<string, unknown>
        | undefined;
      const selector = sandboxStatus?.selector as string;

      if (!selector) {
        throw new Error(`Sandbox ${sandboxName} has no pod selector`);
      }

      // Find the pod with this selector
      const [key, value] = selector.split("=");
      const podsResponse = await this.coreApi.listNamespacedPod(
        SANDBOX_NAMESPACE,
        undefined,
        undefined,
        undefined,
        undefined,
        `${key}=${value}`,
      );

      const pods = podsResponse.body.items;
      if (pods.length === 0) {
        throw new Error(`No pod found for sandbox ${sandboxName}`);
      }

      const podName = pods[0].metadata?.name;
      if (!podName) {
        throw new Error(`Pod for sandbox ${sandboxName} has no name`);
      }

      const state = this.mapPodPhase(pods[0].status?.phase);
      return this.buildSandboxInterface(sessionId, podName, state, claimName);
    } catch (error) {
      if ((error as k8s.HttpError).statusCode === 404) {
        // Fall back to direct pod lookup for backward compatibility
        const podName = `sandbox-${sessionId}`;
        try {
          const response = await this.coreApi.readNamespacedPod(
            podName,
            SANDBOX_NAMESPACE,
          );
          const state = this.mapPodPhase(response.body.status?.phase);
          return this.buildSandboxInterface(sessionId, podName, state);
        } catch (podError) {
          if ((podError as k8s.HttpError).statusCode === 404) {
            throw new Error(`Sandbox not found: ${sessionId}`);
          }
          throw podError;
        }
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
    const claimName = (sandbox as K8sSandbox & { claimName?: string })
      .claimName;
    logger.info("Deleting sandbox", {
      sandboxId: sandbox.id,
      podName: sandbox.podName,
      claimName,
    });

    // Clear executor cache first
    clearKubernetesExecutorCache(sandbox.podName);

    // If we have a claim name, delete the SandboxClaim (controller handles pod cleanup)
    if (claimName) {
      try {
        await this.customObjectsApi.deleteNamespacedCustomObject(
          SANDBOX_GROUP,
          SANDBOX_VERSION,
          sandbox.namespace,
          SANDBOX_CLAIM_PLURAL,
          claimName,
        );
        logger.info("SandboxClaim deleted", { claimName });
        return;
      } catch (error) {
        if ((error as k8s.HttpError).statusCode === 404) {
          logger.warn("SandboxClaim already deleted", { claimName });
        } else {
          throw error;
        }
      }
    }

    // Fall back to direct pod deletion for backward compatibility
    try {
      await this.coreApi.deleteNamespacedPod(
        sandbox.podName,
        sandbox.namespace,
        undefined,
        undefined,
        0, // Grace period
      );
      logger.info("Sandbox pod deleted directly", { podName: sandbox.podName });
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
    claimName?: string,
  ): K8sSandbox {
    const config: K8sSandboxConfig = {
      namespace: SANDBOX_NAMESPACE,
      podName,
      containerName: CONTAINER_NAME,
      workingDirectory: WORKSPACE_PATH,
    };

    const executor = getKubernetesShellExecutor(config);
    const gitOps = new KubernetesGitOperations(config);

    const sandbox: K8sSandbox & { claimName?: string } = {
      id: sessionId,
      namespace: SANDBOX_NAMESPACE,
      podName,
      state,
      claimName, // Store for deletion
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

    return sandbox;
  }

  private async createSandboxClaim(
    claimName: string,
    sessionId: string,
    autoDeleteInterval?: number,
    envVars?: Record<string, string>,
  ): Promise<void> {
    const timeoutOverride = autoDeleteInterval
      ? `${autoDeleteInterval}m`
      : undefined;

    // Build environment variable overrides if provided
    const hasEnvVars = envVars && Object.keys(envVars).length > 0;
    const overrides = hasEnvVars
      ? {
          spec: {
            containers: [
              {
                name: CONTAINER_NAME,
                env: Object.entries(envVars).map(([name, value]) => ({
                  name,
                  value,
                })),
              },
            ],
          },
        }
      : undefined;

    const sandboxClaim = {
      apiVersion: `${SANDBOX_GROUP}/${SANDBOX_VERSION}`,
      kind: "SandboxClaim",
      metadata: {
        name: claimName,
        namespace: SANDBOX_NAMESPACE,
        labels: {
          "app.kubernetes.io/name": "open-swe-sandbox",
          "app.kubernetes.io/instance": sessionId,
          "app.kubernetes.io/managed-by": "open-swe-agent",
          "open-swe/session-id": sessionId,
        },
        annotations: {
          "open-swe/created-at": new Date().toISOString(),
        },
      },
      spec: {
        sandboxTemplateRef: {
          name: SANDBOX_TEMPLATE_NAME,
          namespace: SANDBOX_NAMESPACE,
        },
        ...(timeoutOverride && { timeout: timeoutOverride }),
        ...(overrides && { overrides }),
      },
    };

    await this.customObjectsApi.createNamespacedCustomObject(
      SANDBOX_GROUP,
      SANDBOX_VERSION,
      SANDBOX_NAMESPACE,
      SANDBOX_CLAIM_PLURAL,
      sandboxClaim,
    );

    logger.info("SandboxClaim created", {
      claimName,
      template: SANDBOX_TEMPLATE_NAME,
    });
  }

  private async waitForClaimBound(
    claimName: string,
    timeoutMs = 120000,
  ): Promise<string> {
    const startTime = Date.now();
    const pollInterval = 1000;

    while (Date.now() - startTime < timeoutMs) {
      try {
        // Check the SandboxClaim status
        const claimResponse =
          await this.customObjectsApi.getNamespacedCustomObject(
            SANDBOX_GROUP,
            SANDBOX_VERSION,
            SANDBOX_NAMESPACE,
            SANDBOX_CLAIM_PLURAL,
            claimName,
          );

        const claim = claimResponse.body as Record<string, unknown>;
        const claimStatus = claim.status as Record<string, unknown> | undefined;

        // Check for Ready condition
        const conditions = claimStatus?.conditions as
          | Array<Record<string, unknown>>
          | undefined;
        const readyCondition = conditions?.find((c) => c.type === "Ready");
        const isReady = readyCondition?.status === "True";

        logger.debug("SandboxClaim status", {
          claimName,
          isReady,
          sandbox: claimStatus?.sandbox,
        });

        if (isReady) {
          // Get the Sandbox CR name from status.sandbox.Name
          const sandboxInfo = claimStatus?.sandbox as
            | Record<string, unknown>
            | undefined;
          const sandboxName = (sandboxInfo?.Name as string) || claimName;

          // Get the Sandbox CR to find the pod selector
          const sandboxResponse =
            await this.customObjectsApi.getNamespacedCustomObject(
              "agents.x-k8s.io", // Sandbox uses different group
              SANDBOX_VERSION,
              SANDBOX_NAMESPACE,
              "sandboxes",
              sandboxName,
            );

          const sandbox = sandboxResponse.body as Record<string, unknown>;
          const sandboxStatus = sandbox.status as
            | Record<string, unknown>
            | undefined;
          const selector = sandboxStatus?.selector as string;

          if (selector) {
            // Find the pod with this selector
            const [key, value] = selector.split("=");
            const podsResponse = await this.coreApi.listNamespacedPod(
              SANDBOX_NAMESPACE,
              undefined,
              undefined,
              undefined,
              undefined,
              `${key}=${value}`,
            );

            const pods = podsResponse.body.items;
            if (pods.length > 0) {
              const podName = pods[0].metadata?.name;
              if (podName) {
                logger.info("SandboxClaim bound to pod", {
                  claimName,
                  sandboxName,
                  podName,
                });
                return podName;
              }
            }
          }
        }

        // Check for permanent failures (not transitional "not ready" states)
        // The controller sets status=False with various messages:
        // - "Sandbox is not ready" = transitional, keep waiting
        // - Other reasons = permanent failure, throw error
        const failedCondition = conditions?.find(
          (c) => c.type === "Ready" && c.status === "False",
        );
        if (failedCondition) {
          const message = failedCondition.message as string;
          const reason = failedCondition.reason as string;
          // Only fail on permanent errors, not transitional states
          const isTransitional =
            message === "Sandbox is not ready" ||
            reason === "SandboxNotReady" ||
            reason === "WaitingForWarmPool";
          if (!isTransitional) {
            throw new Error(
              `SandboxClaim failed: ${message || "Unknown error"}`,
            );
          }
        }
      } catch (error) {
        if ((error as k8s.HttpError).statusCode !== 404) {
          throw error;
        }
        // Resources not found yet, keep waiting
      }

      await new Promise((resolve) => setTimeout(resolve, pollInterval));
    }

    throw new Error(
      `SandboxClaim ${claimName} did not become bound within ${timeoutMs}ms`,
    );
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
