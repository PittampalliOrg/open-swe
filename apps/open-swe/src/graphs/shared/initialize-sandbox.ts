import { v4 as uuidv4 } from "uuid";
import * as crypto from "crypto";
import { getRepoAbsolutePath } from "@openswe/shared/git";
import { getGitHubTokensFromConfig } from "../../utils/github-tokens.js";
import {
  CustomRules,
  GraphConfig,
  TargetRepository,
} from "@openswe/shared/open-swe/types";
import { createLogger, LogLevel } from "../../utils/logger.js";
import { daytonaClient } from "../../utils/sandbox.js";
import { cloneRepo, pullLatestChanges } from "../../utils/github/git.js";
import {
  FAILED_TO_GENERATE_TREE_MESSAGE,
  getCodebaseTree,
} from "../../utils/tree.js";
import { DO_NOT_RENDER_ID_PREFIX } from "@openswe/shared/constants";
import {
  CustomNodeEvent,
  INITIALIZE_NODE_ID,
} from "@openswe/shared/open-swe/custom-node-events";
import { Sandbox } from "@daytonaio/sdk";
import { AIMessage, BaseMessage } from "@langchain/core/messages";
import { DEFAULT_SANDBOX_CREATE_PARAMS } from "../../constants.js";
import { getCustomRules } from "../../utils/custom-rules.js";
import { withRetry } from "../../utils/retry.js";
import {
  getLocalWorkingDirectory,
  getExecutionMode,
} from "@openswe/shared/open-swe/local-mode";
import {
  getKubernetesSandboxManager,
  K8sSandbox,
} from "../../utils/kubernetes-sandbox.js";

const logger = createLogger(LogLevel.INFO, "InitializeSandbox");

type InitializeSandboxState = {
  targetRepository: TargetRepository;
  branchName: string;
  sandboxSessionId?: string;
  codebaseTree?: string;
  messages?: BaseMessage[];
  dependenciesInstalled?: boolean;
  customRules?: CustomRules;
};

export async function initializeSandbox(
  state: InitializeSandboxState,
  config: GraphConfig,
): Promise<Partial<InitializeSandboxState>> {
  const { sandboxSessionId, targetRepository, branchName } = state;
  const absoluteRepoDir = getRepoAbsolutePath(targetRepository);
  const repoName = `${targetRepository.owner}/${targetRepository.repo}`;

  const events: CustomNodeEvent[] = [];
  const emitStepEvent = (
    base: CustomNodeEvent,
    status: "pending" | "success" | "error" | "skipped",
    error?: string,
  ) => {
    const event = {
      ...base,
      createdAt: new Date().toISOString(),
      data: {
        ...base.data,
        status,
        ...(error ? { error } : {}),
        runId: config.configurable?.run_id ?? "",
      },
    };
    events.push(event);
    try {
      config.writer?.(event);
    } catch (err) {
      logger.error("Failed to emit custom event", { event, err });
    }
  };
  const createEventsMessage = () => [
    new AIMessage({
      id: `${DO_NOT_RENDER_ID_PREFIX}${uuidv4()}`,
      content: "Initialize sandbox",
      additional_kwargs: {
        hidden: true,
        customNodeEvents: events,
      },
    }),
  ];

  const executionMode = getExecutionMode(config);

  // Check for local mode
  if (executionMode === "local") {
    return initializeSandboxLocal(
      state,
      config,
      emitStepEvent,
      createEventsMessage,
    );
  }

  // Check for Kubernetes mode
  if (executionMode === "kubernetes") {
    return initializeSandboxKubernetes(
      state,
      config,
      emitStepEvent,
      createEventsMessage,
    );
  }

  const { githubInstallationToken } = getGitHubTokensFromConfig(config);

  if (!sandboxSessionId) {
    emitStepEvent(
      {
        nodeId: INITIALIZE_NODE_ID,
        createdAt: new Date().toISOString(),
        actionId: uuidv4(),
        action: "Resuming sandbox",
        data: {
          status: "skipped",
          branch: branchName,
          repo: repoName,
        },
      },
      "skipped",
    );
    emitStepEvent(
      {
        nodeId: INITIALIZE_NODE_ID,
        createdAt: new Date().toISOString(),
        actionId: uuidv4(),
        action: "Pulling latest changes",
        data: {
          status: "skipped",
          branch: branchName,
          repo: repoName,
        },
      },
      "skipped",
    );
  }

  if (sandboxSessionId) {
    const resumeSandboxActionId = uuidv4();
    const baseResumeSandboxAction: CustomNodeEvent = {
      nodeId: INITIALIZE_NODE_ID,
      createdAt: new Date().toISOString(),
      actionId: resumeSandboxActionId,
      action: "Resuming sandbox",
      data: {
        status: "pending",
        sandboxSessionId,
        branch: branchName,
        repo: repoName,
      },
    };
    emitStepEvent(baseResumeSandboxAction, "pending");

    try {
      const existingSandbox = await daytonaClient().get(sandboxSessionId);
      emitStepEvent(baseResumeSandboxAction, "success");

      const pullLatestChangesActionId = uuidv4();
      const basePullLatestChangesAction: CustomNodeEvent = {
        nodeId: INITIALIZE_NODE_ID,
        createdAt: new Date().toISOString(),
        actionId: pullLatestChangesActionId,
        action: "Pulling latest changes",
        data: {
          status: "pending",
          sandboxSessionId,
          branch: branchName,
          repo: repoName,
        },
      };
      emitStepEvent(basePullLatestChangesAction, "pending");

      const pullChangesRes = await pullLatestChanges(
        absoluteRepoDir,
        existingSandbox,
        {
          githubInstallationToken,
        },
      );
      if (!pullChangesRes) {
        emitStepEvent(basePullLatestChangesAction, "skipped");
        throw new Error("Failed to pull latest changes.");
      }
      emitStepEvent(basePullLatestChangesAction, "success");

      const generateCodebaseTreeActionId = uuidv4();
      const baseGenerateCodebaseTreeAction: CustomNodeEvent = {
        nodeId: INITIALIZE_NODE_ID,
        createdAt: new Date().toISOString(),
        actionId: generateCodebaseTreeActionId,
        action: "Generating codebase tree",
        data: {
          status: "pending",
          sandboxSessionId,
          branch: branchName,
          repo: repoName,
        },
      };
      emitStepEvent(baseGenerateCodebaseTreeAction, "pending");
      try {
        const codebaseTree = await getCodebaseTree(config, existingSandbox.id);
        if (codebaseTree === FAILED_TO_GENERATE_TREE_MESSAGE) {
          emitStepEvent(
            baseGenerateCodebaseTreeAction,
            "error",
            FAILED_TO_GENERATE_TREE_MESSAGE,
          );
        } else {
          emitStepEvent(baseGenerateCodebaseTreeAction, "success");
        }

        return {
          sandboxSessionId: existingSandbox.id,
          codebaseTree,
          messages: createEventsMessage(),
          customRules: await getCustomRules(
            existingSandbox,
            absoluteRepoDir,
            config,
          ),
        };
      } catch {
        emitStepEvent(
          baseGenerateCodebaseTreeAction,
          "error",
          FAILED_TO_GENERATE_TREE_MESSAGE,
        );
        return {
          sandboxSessionId: existingSandbox.id,
          codebaseTree: FAILED_TO_GENERATE_TREE_MESSAGE,
          messages: createEventsMessage(),
          customRules: await getCustomRules(
            existingSandbox,
            absoluteRepoDir,
            config,
          ),
        };
      }
    } catch {
      emitStepEvent(
        baseResumeSandboxAction,
        "skipped",
        "Unable to resume sandbox. A new environment will be created.",
      );
    }
  }

  // Creating sandbox
  const createSandboxActionId = uuidv4();
  const baseCreateSandboxAction: CustomNodeEvent = {
    nodeId: INITIALIZE_NODE_ID,
    createdAt: new Date().toISOString(),
    actionId: createSandboxActionId,
    action: "Creating sandbox",
    data: {
      status: "pending",
      sandboxSessionId: null,
      branch: branchName,
      repo: repoName,
    },
  };

  emitStepEvent(baseCreateSandboxAction, "pending");
  let sandbox: Sandbox;
  try {
    sandbox = await daytonaClient().create(DEFAULT_SANDBOX_CREATE_PARAMS);
    emitStepEvent(baseCreateSandboxAction, "success");
  } catch (e) {
    logger.error("Failed to create sandbox environment", { e });
    emitStepEvent(
      baseCreateSandboxAction,
      "error",
      "Failed to create sandbox environment. Please try again later.",
    );
    throw new Error("Failed to create sandbox environment.");
  }

  // Cloning repository
  const cloneRepoActionId = uuidv4();
  const baseCloneRepoAction: CustomNodeEvent = {
    nodeId: INITIALIZE_NODE_ID,
    createdAt: new Date().toISOString(),
    actionId: cloneRepoActionId,
    action: "Cloning repository",
    data: {
      status: "pending",
      sandboxSessionId: sandbox.id,
      branch: branchName,
      repo: repoName,
    },
  };
  emitStepEvent(baseCloneRepoAction, "pending");

  // Retry the clone command up to 3 times. Sometimes, it can timeout if the repo is large.
  const cloneRepoRes = await withRetry(
    async () => {
      return await cloneRepo(sandbox, targetRepository, {
        githubInstallationToken,
        stateBranchName: branchName,
      });
    },
    { retries: 0, delay: 0 },
  );

  if (
    cloneRepoRes instanceof Error &&
    !cloneRepoRes.message.includes("repository already exists")
  ) {
    emitStepEvent(
      baseCloneRepoAction,
      "error",
      "Failed to clone repository. Please check your repo URL and permissions.",
    );
    const errorFields = {
      ...(cloneRepoRes instanceof Error
        ? {
            name: cloneRepoRes.name,
            message: cloneRepoRes.message,
            stack: cloneRepoRes.stack,
          }
        : cloneRepoRes),
    };
    logger.error("Cloning repository failed", errorFields);
    throw new Error("Failed to clone repository.");
  }
  const newBranchName =
    typeof cloneRepoRes === "string" ? cloneRepoRes : branchName;
  emitStepEvent(baseCloneRepoAction, "success");

  // Checking out branch
  const checkoutBranchActionId = uuidv4();
  const baseCheckoutBranchAction: CustomNodeEvent = {
    nodeId: INITIALIZE_NODE_ID,
    createdAt: new Date().toISOString(),
    actionId: checkoutBranchActionId,
    action: "Checking out branch",
    data: {
      status: "pending",
      sandboxSessionId: sandbox.id,
      branch: newBranchName,
      repo: repoName,
    },
  };
  emitStepEvent(baseCheckoutBranchAction, "success");

  // Generating codebase tree
  const generateCodebaseTreeActionId = uuidv4();
  const baseGenerateCodebaseTreeAction: CustomNodeEvent = {
    nodeId: INITIALIZE_NODE_ID,
    createdAt: new Date().toISOString(),
    actionId: generateCodebaseTreeActionId,
    action: "Generating codebase tree",
    data: {
      status: "pending",
      sandboxSessionId: sandbox.id,
      branch: newBranchName,
      repo: repoName,
    },
  };
  emitStepEvent(baseGenerateCodebaseTreeAction, "pending");
  let codebaseTree: string | undefined;
  try {
    codebaseTree = await getCodebaseTree(config, sandbox.id);
    emitStepEvent(baseGenerateCodebaseTreeAction, "success");
  } catch (_) {
    emitStepEvent(
      baseGenerateCodebaseTreeAction,
      "error",
      "Failed to generate codebase tree.",
    );
  }

  return {
    sandboxSessionId: sandbox.id,
    targetRepository,
    codebaseTree,
    messages: createEventsMessage(),
    dependenciesInstalled: false,
    customRules: await getCustomRules(sandbox, absoluteRepoDir, config),
    branchName: newBranchName,
  };
}

/**
 * Local mode version of initializeSandbox
 * Skips sandbox creation and repository cloning, works directly with local filesystem
 */
async function initializeSandboxLocal(
  state: InitializeSandboxState,
  config: GraphConfig,
  emitStepEvent: (
    base: CustomNodeEvent,
    status: "pending" | "success" | "error" | "skipped",
    error?: string,
  ) => void,
  createEventsMessage: () => BaseMessage[],
): Promise<Partial<InitializeSandboxState>> {
  const { targetRepository, branchName } = state;
  const absoluteRepoDir = getLocalWorkingDirectory(); // Use local working directory in local mode
  const repoName = `${targetRepository.owner}/${targetRepository.repo}`;

  // Skip sandbox creation in local mode
  emitStepEvent(
    {
      nodeId: INITIALIZE_NODE_ID,
      createdAt: new Date().toISOString(),
      actionId: uuidv4(),
      action: "Creating sandbox",
      data: {
        status: "skipped",
        sandboxSessionId: null,
        branch: branchName,
        repo: repoName,
      },
    },
    "skipped",
  );

  // Skip repository cloning in local mode
  emitStepEvent(
    {
      nodeId: INITIALIZE_NODE_ID,
      createdAt: new Date().toISOString(),
      actionId: uuidv4(),
      action: "Cloning repository",
      data: {
        status: "skipped",
        sandboxSessionId: null,
        branch: branchName,
        repo: repoName,
      },
    },
    "skipped",
  );

  // Skip branch checkout in local mode
  emitStepEvent(
    {
      nodeId: INITIALIZE_NODE_ID,
      createdAt: new Date().toISOString(),
      actionId: uuidv4(),
      action: "Checking out branch",
      data: {
        status: "skipped",
        sandboxSessionId: null,
        branch: branchName,
        repo: repoName,
      },
    },
    "skipped",
  );

  // Generate codebase tree locally
  const generateCodebaseTreeActionId = uuidv4();
  const baseGenerateCodebaseTreeAction: CustomNodeEvent = {
    nodeId: INITIALIZE_NODE_ID,
    createdAt: new Date().toISOString(),
    actionId: generateCodebaseTreeActionId,
    action: "Generating codebase tree",
    data: {
      status: "pending",
      sandboxSessionId: null,
      branch: branchName,
      repo: repoName,
    },
  };
  emitStepEvent(baseGenerateCodebaseTreeAction, "pending");

  let codebaseTree = undefined;
  try {
    codebaseTree = await getCodebaseTree(config, undefined, targetRepository);
    emitStepEvent(baseGenerateCodebaseTreeAction, "success");
  } catch (_) {
    emitStepEvent(
      baseGenerateCodebaseTreeAction,
      "error",
      "Failed to generate codebase tree.",
    );
  }

  // Create a mock sandbox ID for consistency
  const mockSandboxId = `local-${Date.now()}-${crypto.randomBytes(16).toString("hex")}`;

  return {
    sandboxSessionId: mockSandboxId,
    targetRepository,
    codebaseTree,
    messages: [...(state.messages || []), ...createEventsMessage()],
    dependenciesInstalled: false,
    customRules: await getCustomRules(null as any, absoluteRepoDir, config),
    branchName: branchName,
  };
}

/**
 * Kubernetes mode version of initializeSandbox
 * Creates K8s pods for sandboxed execution
 */
async function initializeSandboxKubernetes(
  state: InitializeSandboxState,
  config: GraphConfig,
  emitStepEvent: (
    base: CustomNodeEvent,
    status: "pending" | "success" | "error" | "skipped",
    error?: string,
  ) => void,
  createEventsMessage: () => BaseMessage[],
): Promise<Partial<InitializeSandboxState>> {
  const { sandboxSessionId, targetRepository, branchName } = state;
  const repoName = `${targetRepository.owner}/${targetRepository.repo}`;

  // In K8s mode, GitHub tokens are optional (public repos can be cloned without auth)
  let githubInstallationToken: string | undefined;
  try {
    const tokens = getGitHubTokensFromConfig(config);
    githubInstallationToken = tokens.githubInstallationToken;
  } catch {
    logger.info("GitHub tokens not available, will clone as public repo");
    githubInstallationToken = undefined;
  }

  const k8sManager = getKubernetesSandboxManager();

  // Try to resume existing sandbox
  if (sandboxSessionId) {
    const resumeSandboxActionId = uuidv4();
    const baseResumeSandboxAction: CustomNodeEvent = {
      nodeId: INITIALIZE_NODE_ID,
      createdAt: new Date().toISOString(),
      actionId: resumeSandboxActionId,
      action: "Resuming K8s sandbox",
      data: {
        status: "pending",
        sandboxSessionId,
        branch: branchName,
        repo: repoName,
      },
    };
    emitStepEvent(baseResumeSandboxAction, "pending");

    try {
      const existingSandbox = await k8sManager.get(sandboxSessionId);

      if (existingSandbox.state === "started") {
        emitStepEvent(baseResumeSandboxAction, "success");

        // Pull latest changes
        const pullLatestChangesActionId = uuidv4();
        const basePullLatestChangesAction: CustomNodeEvent = {
          nodeId: INITIALIZE_NODE_ID,
          createdAt: new Date().toISOString(),
          actionId: pullLatestChangesActionId,
          action: "Pulling latest changes",
          data: {
            status: "pending",
            sandboxSessionId,
            branch: branchName,
            repo: repoName,
          },
        };
        emitStepEvent(basePullLatestChangesAction, "pending");

        try {
          const repoDir = `/workspace/${targetRepository.repo}`;
          await existingSandbox.git.pull(
            repoDir,
            "git",
            githubInstallationToken || "",
          );
          emitStepEvent(basePullLatestChangesAction, "success");
        } catch {
          emitStepEvent(basePullLatestChangesAction, "skipped");
        }

        // Generate codebase tree
        const generateCodebaseTreeActionId = uuidv4();
        const baseGenerateCodebaseTreeAction: CustomNodeEvent = {
          nodeId: INITIALIZE_NODE_ID,
          createdAt: new Date().toISOString(),
          actionId: generateCodebaseTreeActionId,
          action: "Generating codebase tree",
          data: {
            status: "pending",
            sandboxSessionId,
            branch: branchName,
            repo: repoName,
          },
        };
        emitStepEvent(baseGenerateCodebaseTreeAction, "pending");

        let codebaseTree: string | undefined;
        try {
          const repoDir = `/workspace/${targetRepository.repo}`;
          const treeResult = await existingSandbox.process.executeCommand(
            `git ls-files | head -500 | tree --fromfile -L 3 2>/dev/null || find . -type f | head -100`,
            repoDir,
            undefined,
            60,
          );
          codebaseTree =
            treeResult.exitCode === 0 ? treeResult.result : undefined;
          emitStepEvent(
            baseGenerateCodebaseTreeAction,
            codebaseTree ? "success" : "error",
          );
        } catch {
          emitStepEvent(
            baseGenerateCodebaseTreeAction,
            "error",
            "Failed to generate codebase tree",
          );
        }

        return {
          sandboxSessionId: existingSandbox.id,
          codebaseTree,
          messages: createEventsMessage(),
          customRules: await getCustomRules(
            null as any,
            `/workspace/${targetRepository.repo}`,
            config,
          ),
        };
      }
    } catch {
      emitStepEvent(
        baseResumeSandboxAction,
        "skipped",
        "Unable to resume K8s sandbox. A new environment will be created.",
      );
    }
  }

  // Create new K8s sandbox
  const createSandboxActionId = uuidv4();
  const baseCreateSandboxAction: CustomNodeEvent = {
    nodeId: INITIALIZE_NODE_ID,
    createdAt: new Date().toISOString(),
    actionId: createSandboxActionId,
    action: "Creating K8s sandbox",
    data: {
      status: "pending",
      sandboxSessionId: null,
      branch: branchName,
      repo: repoName,
    },
  };
  emitStepEvent(baseCreateSandboxAction, "pending");

  let sandbox: K8sSandbox;
  try {
    sandbox = await k8sManager.create(
      { autoDeleteInterval: 30 },
      { timeout: 120 },
    );
    emitStepEvent(baseCreateSandboxAction, "success");
  } catch (e) {
    logger.error("Failed to create K8s sandbox", { e });
    emitStepEvent(
      baseCreateSandboxAction,
      "error",
      "Failed to create K8s sandbox. Please try again later.",
    );
    throw new Error("Failed to create K8s sandbox.");
  }

  // Clone repository
  const cloneRepoActionId = uuidv4();
  const baseCloneRepoAction: CustomNodeEvent = {
    nodeId: INITIALIZE_NODE_ID,
    createdAt: new Date().toISOString(),
    actionId: cloneRepoActionId,
    action: "Cloning repository",
    data: {
      status: "pending",
      sandboxSessionId: sandbox.id,
      branch: branchName,
      repo: repoName,
    },
  };
  emitStepEvent(baseCloneRepoAction, "pending");

  try {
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
    emitStepEvent(baseCloneRepoAction, "success");
  } catch (e) {
    logger.error("Failed to clone repository in K8s sandbox", { e });
    emitStepEvent(baseCloneRepoAction, "error", "Failed to clone repository.");
    throw new Error("Failed to clone repository in K8s sandbox.");
  }

  // Generate codebase tree
  const generateCodebaseTreeActionId = uuidv4();
  const baseGenerateCodebaseTreeAction: CustomNodeEvent = {
    nodeId: INITIALIZE_NODE_ID,
    createdAt: new Date().toISOString(),
    actionId: generateCodebaseTreeActionId,
    action: "Generating codebase tree",
    data: {
      status: "pending",
      sandboxSessionId: sandbox.id,
      branch: branchName,
      repo: repoName,
    },
  };
  emitStepEvent(baseGenerateCodebaseTreeAction, "pending");

  let codebaseTree: string | undefined;
  try {
    const repoDir = `/workspace/${targetRepository.repo}`;
    const treeResult = await sandbox.process.executeCommand(
      `git ls-files | head -500 | tree --fromfile -L 3 2>/dev/null || find . -type f | head -100`,
      repoDir,
      undefined,
      60,
    );
    codebaseTree = treeResult.exitCode === 0 ? treeResult.result : undefined;
    emitStepEvent(
      baseGenerateCodebaseTreeAction,
      codebaseTree ? "success" : "error",
    );
  } catch {
    emitStepEvent(
      baseGenerateCodebaseTreeAction,
      "error",
      "Failed to generate codebase tree.",
    );
  }

  return {
    sandboxSessionId: sandbox.id,
    targetRepository,
    codebaseTree,
    messages: createEventsMessage(),
    dependenciesInstalled: false,
    customRules: await getCustomRules(
      null as any,
      `/workspace/${targetRepository.repo}`,
      config,
    ),
    branchName: branchName,
  };
}
