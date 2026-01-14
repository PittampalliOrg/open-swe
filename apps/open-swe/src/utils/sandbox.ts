import { Daytona, Sandbox, SandboxState } from "@daytonaio/sdk";
import { createLogger, LogLevel } from "./logger.js";
import { GraphConfig, TargetRepository } from "@openswe/shared/open-swe/types";
import { DEFAULT_SANDBOX_CREATE_PARAMS } from "../constants.js";
import { getGitHubTokensFromConfig } from "./github-tokens.js";
import { cloneRepo } from "./github/git.js";
import { FAILED_TO_GENERATE_TREE_MESSAGE, getCodebaseTree } from "./tree.js";
import { getExecutionMode } from "@openswe/shared/open-swe/local-mode";
import {
  getKubernetesSandboxManager,
  K8sSandbox,
} from "./kubernetes-sandbox.js";

const logger = createLogger(LogLevel.INFO, "Sandbox");

// Singleton instance of Daytona
let daytonaInstance: Daytona | null = null;

/**
 * Returns a shared Daytona instance
 */
export function daytonaClient(): Daytona {
  if (!daytonaInstance) {
    daytonaInstance = new Daytona();
  }
  return daytonaInstance;
}

/**
 * Stops the sandbox. Either pass an existing sandbox client, or a sandbox session ID.
 * If no sandbox client is provided, the sandbox will be connected to.
 
 * @param sandboxSessionId The ID of the sandbox to stop.
 * @param sandbox The sandbox client to stop. If not provided, the sandbox will be connected to.
 * @returns The sandbox session ID.
 */
export async function stopSandbox(sandboxSessionId: string): Promise<string> {
  const sandbox = await daytonaClient().get(sandboxSessionId);
  if (
    sandbox.state === SandboxState.STOPPED ||
    sandbox.state === SandboxState.ARCHIVED
  ) {
    return sandboxSessionId;
  } else if (sandbox.state === "started") {
    await daytonaClient().stop(sandbox);
  }

  return sandbox.id;
}

/**
 * Deletes the sandbox.
 * @param sandboxSessionId The ID of the sandbox to delete.
 * @returns True if the sandbox was deleted, false if it failed to delete.
 */
export async function deleteSandbox(
  sandboxSessionId: string,
): Promise<boolean> {
  try {
    const sandbox = await daytonaClient().get(sandboxSessionId);
    await daytonaClient().delete(sandbox);
    return true;
  } catch (error) {
    logger.error("Failed to delete sandbox", {
      sandboxSessionId,
      error,
    });
    return false;
  }
}

async function createSandbox(attempt: number): Promise<Sandbox | null> {
  try {
    return await daytonaClient().create(DEFAULT_SANDBOX_CREATE_PARAMS, {
      timeout: 100, // 100s timeout on creation.
    });
  } catch (e) {
    logger.error("Failed to create sandbox", {
      attempt,
      ...(e instanceof Error
        ? {
            name: e.name,
            message: e.message,
            stack: e.stack,
          }
        : {
            error: e,
          }),
    });
    return null;
  }
}

export async function getSandboxWithErrorHandling(
  sandboxSessionId: string | undefined,
  targetRepository: TargetRepository,
  branchName: string,
  config: GraphConfig,
): Promise<{
  sandbox: Sandbox | K8sSandbox;
  codebaseTree: string | null;
  dependenciesInstalled: boolean | null;
}> {
  const executionMode = getExecutionMode(config);

  if (executionMode === "local") {
    const mockSandbox = {
      id: sandboxSessionId || "local-mock-sandbox",
      state: "started",
    } as Sandbox;

    return {
      sandbox: mockSandbox,
      codebaseTree: null,
      dependenciesInstalled: null,
    };
  }

  // Kubernetes mode
  if (executionMode === "kubernetes") {
    return getSandboxWithErrorHandlingK8s(
      sandboxSessionId,
      targetRepository,
      branchName,
      config,
    );
  }
  try {
    if (!sandboxSessionId) {
      throw new Error("No sandbox ID provided.");
    }

    logger.info("Getting sandbox.");
    // Try to get existing sandbox
    const sandbox = await daytonaClient().get(sandboxSessionId);

    // Check sandbox state
    const state = sandbox.state;

    if (state === "started") {
      return {
        sandbox,
        codebaseTree: null,
        dependenciesInstalled: null,
      };
    }

    if (state === "stopped" || state === "archived") {
      await sandbox.start();
      return {
        sandbox,
        codebaseTree: null,
        dependenciesInstalled: null,
      };
    }

    // For any other state, recreate sandbox
    throw new Error(`Sandbox in unrecoverable state: ${state}`);
  } catch (error) {
    // Recreate sandbox if any step fails
    logger.info("Recreating sandbox due to error or unrecoverable state", {
      error,
    });

    let sandbox: Sandbox | null = null;
    let numSandboxCreateAttempts = 0;
    while (!sandbox && numSandboxCreateAttempts < 3) {
      sandbox = await createSandbox(numSandboxCreateAttempts);
      if (!sandbox) {
        numSandboxCreateAttempts++;
      }
    }

    if (!sandbox) {
      throw new Error("Failed to create sandbox after 3 attempts");
    }

    const { githubInstallationToken } = getGitHubTokensFromConfig(config);

    // Clone repository
    await cloneRepo(sandbox, targetRepository, {
      githubInstallationToken,
      stateBranchName: branchName,
    });

    // Get codebase tree
    const codebaseTree = await getCodebaseTree(
      config,
      sandbox.id,
      targetRepository,
    );
    const codebaseTreeToReturn =
      codebaseTree === FAILED_TO_GENERATE_TREE_MESSAGE ? null : codebaseTree;

    logger.info("Sandbox created successfully", {
      sandboxId: sandbox.id,
    });
    return {
      sandbox,
      codebaseTree: codebaseTreeToReturn,
      dependenciesInstalled: false,
    };
  }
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
  const { githubInstallationToken } = getGitHubTokensFromConfig(config);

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
    githubInstallationToken,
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
