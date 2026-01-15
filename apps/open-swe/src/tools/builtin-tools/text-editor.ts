import { join } from "path";
import { tool } from "@langchain/core/tools";
import { GraphState, GraphConfig } from "@openswe/shared/open-swe/types";
import { createLogger, LogLevel } from "../../utils/logger.js";
import { getRepoAbsolutePath } from "@openswe/shared/git";
import { createTextEditorToolFields } from "@openswe/shared/open-swe/tools";
import {
  isLocalMode,
  isKubernetesMode,
  getLocalWorkingDirectory,
} from "@openswe/shared/open-swe/local-mode";
import { TIMEOUT_SEC } from "@openswe/shared/constants";
import { createShellExecutor } from "../../utils/shell-executor/index.js";

const logger = createLogger(LogLevel.INFO, "TextEditorTool");

export function createTextEditorTool(
  state: Pick<GraphState, "sandboxSessionId" | "targetRepository">,
  config: GraphConfig,
) {
  const textEditorTool = tool(
    async (input): Promise<{ result: string; status: "success" | "error" }> => {
      try {
        const { command, path, old_str, new_str, file_text, insert_line } =
          input;

        const localMode = isLocalMode(config);
        const localAbsolutePath = getLocalWorkingDirectory();
        const sandboxAbsolutePath = getRepoAbsolutePath(state.targetRepository);
        const workDir = localMode ? localAbsolutePath : sandboxAbsolutePath;
        let result: string;

        // Use unified ShellExecutor for both local and Kubernetes modes
        const executor = createShellExecutor(config);

        // Convert sandbox path to appropriate path based on mode
        let filePath = path;
        if (localMode) {
          if (path.startsWith("/home/daytona/project/")) {
            filePath = join(
              workDir,
              path.replace("/home/daytona/project/", ""),
            );
          } else if (path.startsWith("/home/daytona/local/")) {
            filePath = join(workDir, path.replace("/home/daytona/local/", ""));
          } else if (path.startsWith("/workspace/")) {
            filePath = join(workDir, path.replace("/workspace/", ""));
          } else {
            filePath = join(workDir, path);
          }
        } else if (isKubernetesMode(config)) {
          // For Kubernetes, use /workspace prefix
          if (path.startsWith("/home/daytona/project/")) {
            filePath = path.replace("/home/daytona/project/", "/workspace/");
          } else if (!path.startsWith("/workspace/")) {
            filePath = `/workspace/${path}`;
          }
        }

        switch (command) {
          case "view": {
            const viewResponse = await executor.executeCommand({
              command: `cat "${filePath}"`,
              workdir: workDir,
              timeout: TIMEOUT_SEC,
              sandboxSessionId: state.sandboxSessionId,
            });
            if (viewResponse.exitCode !== 0) {
              throw new Error(`Failed to read file: ${viewResponse.result}`);
            }
            result = viewResponse.result;
            break;
          }
          case "str_replace": {
            if (!old_str || new_str === undefined) {
              throw new Error(
                "str_replace command requires both old_str and new_str parameters",
              );
            }
            // Use sed command for string replacement with proper escaping
            const escapedOldStr = old_str
              .replace(/\\/g, "\\\\")
              .replace(/\//g, "\\/")
              .replace(/'/g, "'\"'\"'");
            const escapedNewStr = new_str
              .replace(/\\/g, "\\\\")
              .replace(/\//g, "\\/")
              .replace(/'/g, "'\"'\"'");

            const sedResponse = await executor.executeCommand({
              command: `sed -i 's/${escapedOldStr}/${escapedNewStr}/g' "${filePath}"`,
              workdir: workDir,
              timeout: TIMEOUT_SEC,
              sandboxSessionId: state.sandboxSessionId,
            });
            if (sedResponse.exitCode !== 0) {
              throw new Error(
                `Failed to replace string: ${sedResponse.result}`,
              );
            }
            result = `Successfully replaced '${old_str}' with '${new_str}' in ${path}`;
            break;
          }
          case "create": {
            if (!file_text) {
              throw new Error("create command requires file_text parameter");
            }
            // Create file with content using heredoc for proper escaping
            const createResponse = await executor.executeCommand({
              command: `cat > "${filePath}" << 'OPENSWE_EOF'\n${file_text}\nOPENSWE_EOF`,
              workdir: workDir,
              timeout: TIMEOUT_SEC,
              sandboxSessionId: state.sandboxSessionId,
            });
            if (createResponse.exitCode !== 0) {
              throw new Error(
                `Failed to create file: ${createResponse.result}`,
              );
            }
            result = `Successfully created file ${path}`;
            break;
          }
          case "insert": {
            if (insert_line === undefined || new_str === undefined) {
              throw new Error(
                "insert command requires both insert_line and new_str parameters",
              );
            }
            // Insert line at specific position with proper escaping
            const escapedNewStr = new_str
              .replace(/\\/g, "\\\\")
              .replace(/\//g, "\\/")
              .replace(/'/g, "'\"'\"'");

            const insertResponse = await executor.executeCommand({
              command: `sed -i '${insert_line}i\\${escapedNewStr}' "${filePath}"`,
              workdir: workDir,
              timeout: TIMEOUT_SEC,
              sandboxSessionId: state.sandboxSessionId,
            });
            if (insertResponse.exitCode !== 0) {
              throw new Error(
                `Failed to insert line: ${insertResponse.result}`,
              );
            }
            result = `Successfully inserted line at position ${insert_line} in ${path}`;
            break;
          }
          default:
            throw new Error(`Unknown command: ${command}`);
        }

        logger.info(
          `Text editor command '${command}' executed successfully on ${path}`,
        );
        return { result, status: "success" };
      } catch (error) {
        const errorMessage =
          error instanceof Error ? error.message : String(error);
        logger.error(`Text editor command failed: ${errorMessage}`);
        return {
          result: `Error: ${errorMessage}`,
          status: "error",
        };
      }
    },
    createTextEditorToolFields(state.targetRepository, config),
  );

  return textEditorTool;
}
