import { join } from "path";
import { tool } from "@langchain/core/tools";
import { GraphState, GraphConfig } from "@openswe/shared/open-swe/types";
import { createLogger, LogLevel } from "../../utils/logger.js";
import { getRepoAbsolutePath } from "@openswe/shared/git";
import { createViewToolFields } from "@openswe/shared/open-swe/tools";
import {
  isLocalMode,
  getLocalWorkingDirectory,
} from "@openswe/shared/open-swe/local-mode";
import { TIMEOUT_SEC } from "@openswe/shared/constants";
import { createShellExecutor } from "../../utils/shell-executor/index.js";

const logger = createLogger(LogLevel.INFO, "ViewTool");

export function createViewTool(
  state: Pick<GraphState, "sandboxSessionId" | "targetRepository">,
  config: GraphConfig,
) {
  // Log state at tool creation time
  logger.info("createViewTool called", {
    sandboxSessionId: state.sandboxSessionId,
    hasTargetRepository: !!state.targetRepository,
  });

  const viewTool = tool(
    async (input): Promise<{ result: string; status: "success" | "error" }> => {
      try {
        // Log state inside the tool callback
        logger.info("View tool callback executing", {
          sandboxSessionId: state.sandboxSessionId,
          inputCommand: (input as any)?.command,
        });

        const { command, path } = input as any;
        if (command !== "view") {
          throw new Error(`Unknown command: ${command}`);
        }

        const workDir = isLocalMode(config)
          ? getLocalWorkingDirectory()
          : getRepoAbsolutePath(state.targetRepository);

        // Use unified ShellExecutor for all modes (local and Kubernetes)
        const executor = createShellExecutor(config);

        // Convert sandbox path to appropriate path based on mode
        let filePath = path;
        if (isLocalMode(config)) {
          if (path.startsWith("/home/daytona/project/")) {
            filePath = join(
              workDir,
              path.replace("/home/daytona/project/", ""),
            );
          } else if (path.startsWith("/workspace/")) {
            filePath = join(workDir, path.replace("/workspace/", ""));
          } else {
            filePath = join(workDir, path);
          }
        } else {
          // For Kubernetes, use /workspace prefix
          if (path.startsWith("/home/daytona/project/")) {
            filePath = path.replace("/home/daytona/project/", "/workspace/");
          } else if (!path.startsWith("/workspace/")) {
            filePath = `/workspace/${path}`;
          }
        }

        // Use cat command to view file content
        const response = await executor.executeCommand({
          command: `cat "${filePath}"`,
          workdir: workDir,
          timeout: TIMEOUT_SEC,
          sandboxSessionId: state.sandboxSessionId,
        });

        if (response.exitCode !== 0) {
          throw new Error(`Failed to read file: ${response.result}`);
        }

        const result = response.result;

        logger.info(`View command executed successfully on ${path}`);
        return { result, status: "success" };
      } catch (error) {
        const errorMessage =
          error instanceof Error ? error.message : String(error);
        logger.error(`View command failed: ${errorMessage}`);
        return {
          result: `Error: ${errorMessage}`,
          status: "error",
        };
      }
    },
    createViewToolFields(state.targetRepository),
  );

  return viewTool;
}
