import { createLogger, LogLevel } from "./logger.js";
import { GraphConfig, TargetRepository } from "@openswe/shared/open-swe/types";
import { getGitHubTokensFromConfig } from "./github-tokens.js";
import { FAILED_TO_GENERATE_TREE_MESSAGE } from "./tree.js";
import { getExecutionMode } from "@openswe/shared/open-swe/local-mode";
import {
  getKubernetesSandboxManager,
  K8sSandbox,
} from "./kubernetes-sandbox.js";

const logger = createLogger(LogLevel.INFO, "Sandbox");

/**
 * Stops the sandbox.
 * @param sandboxSessionId The ID of the sandbox to stop.
 * @param config The graph config to determine execution mode.
 * @returns The sandbox session ID.
 */
export async function stopSandbox(
  sandboxSessionId: string,
  config?: GraphConfig,
): Promise<string> {
  const executionMode = getExecutionMode(config);

  if (executionMode === "local") {
    logger.info("Skipping stop sandbox in local mode");
    return sandboxSessionId;
  }

  // Kubernetes mode
  try {
    const k8sManager = getKubernetesSandboxManager();
    const sandbox = await k8sManager.get(sandboxSessionId);

    if (sandbox.state === "stopped") {
      return sandboxSessionId;
    }

    if (sandbox.state === "started") {
      await k8sManager.stop(sandbox);
    }

    return sandbox.id;
  } catch (error) {
    logger.error("Failed to stop K8s sandbox", {
      sandboxSessionId,
      error: error instanceof Error ? error.message : String(error),
    });
    return sandboxSessionId;
  }
}

/**
 * Deletes the sandbox.
 * @param sandboxSessionId The ID of the sandbox to delete.
 * @param config The graph config to determine execution mode.
 * @returns True if the sandbox was deleted, false if it failed to delete.
 */
export async function deleteSandbox(
  sandboxSessionId: string,
  config?: GraphConfig,
): Promise<boolean> {
  const executionMode = getExecutionMode(config);

  if (executionMode === "local") {
    logger.info("Skipping delete sandbox in local mode");
    return true;
  }

  // Kubernetes mode
  try {
    const k8sManager = getKubernetesSandboxManager();
    const sandbox = await k8sManager.get(sandboxSessionId);
    await k8sManager.delete(sandbox);
    logger.info("K8s sandbox deleted successfully", { sandboxSessionId });
    return true;
  } catch (error) {
    logger.error("Failed to delete K8s sandbox", {
      sandboxSessionId,
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

export async function getSandboxWithErrorHandling(
  sandboxSessionId: string | undefined,
  targetRepository: TargetRepository,
  branchName: string,
  config: GraphConfig,
): Promise<{
  sandbox: K8sSandbox;
  codebaseTree: string | null;
  dependenciesInstalled: boolean | null;
}> {
  const executionMode = getExecutionMode(config);

  if (executionMode === "local") {
    // Return a mock sandbox for local mode
    const mockSandbox = {
      id: sandboxSessionId || "local-mock-sandbox",
      state: "started",
      podName: "local",
      namespace: "local",
    } as K8sSandbox;

    return {
      sandbox: mockSandbox,
      codebaseTree: null,
      dependenciesInstalled: null,
    };
  }

  // Kubernetes mode (default)
  return getSandboxWithErrorHandlingK8s(
    sandboxSessionId,
    targetRepository,
    branchName,
    config,
  );
}

/**
 * Kubernetes-specific sandbox handling
 */
async function getSandboxWithErrorHandlingK8s(
  sandboxSessionId: string | undefined,
  targetRepository: TargetRepository,
  branchName: string,
  config: GraphConfig,
): Promise<{
  sandbox: K8sSandbox;
  codebaseTree: string | null;
  dependenciesInstalled: boolean | null;
}> {
  const k8sManager = getKubernetesSandboxManager();

  // Get GitHub token if available
  let githubInstallationToken: string | undefined;
  try {
    const tokens = getGitHubTokensFromConfig(config);
    githubInstallationToken = tokens.githubInstallationToken;
  } catch {
    logger.info("GitHub tokens not available, will clone as public repo");
    githubInstallationToken = undefined;
  }

  try {
    if (sandboxSessionId) {
      // Try to get existing sandbox
      logger.info("Getting existing K8s sandbox", { sandboxSessionId });
      const sandbox = await k8sManager.get(sandboxSessionId);

      if (sandbox.state === "started") {
        return {
          sandbox,
          codebaseTree: null,
          dependenciesInstalled: null,
        };
      }

      if (sandbox.state === "stopped") {
        await sandbox.start();
        return {
          sandbox,
          codebaseTree: null,
          dependenciesInstalled: null,
        };
      }

      // For failed/pending state, create new sandbox
      logger.info("K8s sandbox in unrecoverable state, creating new one", {
        state: sandbox.state,
      });
    }
  } catch (error) {
    logger.info("Failed to get existing K8s sandbox, creating new one", {
      error: error instanceof Error ? error.message : String(error),
    });
  }

  // Create new Kubernetes sandbox
  logger.info("Creating new K8s sandbox", { targetRepository });
  const sandbox = await k8sManager.create(
    { autoDeleteInterval: 30 }, // 30 minutes
    { timeout: 120 },
  );

  // Clone repository into the sandbox
  const repoUrl = `https://github.com/${targetRepository.owner}/${targetRepository.repo}.git`;
  const repoDir = `/workspace/${targetRepository.repo}`;

  await sandbox.git.clone(
    repoUrl,
    repoDir,
    branchName || targetRepository.branch || "main",
    undefined,
    "git",
    githubInstallationToken || "",
  );

  // Get codebase tree
  const treeResult = await sandbox.process.executeCommand(
    `cd "${repoDir}" && git ls-files | head -500 | tree --fromfile -L 3 2>/dev/null || find . -type f | head -100`,
    repoDir,
    undefined,
    60,
  );

  const codebaseTree =
    treeResult.exitCode === 0
      ? treeResult.result
      : FAILED_TO_GENERATE_TREE_MESSAGE;
  const codebaseTreeToReturn =
    codebaseTree === FAILED_TO_GENERATE_TREE_MESSAGE ? null : codebaseTree;

  logger.info("K8s sandbox created and repo cloned", {
    sandboxId: sandbox.id,
    podName: sandbox.podName,
  });

  return {
    sandbox,
    codebaseTree: codebaseTreeToReturn,
    dependenciesInstalled: false,
  };
}
